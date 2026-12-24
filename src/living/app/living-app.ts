import { invoke, isTauri } from "@tauri-apps/api/core";
import { Brain } from "../behavior/brain";
import { Actor } from "../cast/actor";
import { Director } from "../cast/director";
import { clamp, distance, distanceToPolyline, pointInPolygon, type Vec2 } from "../core/math";
import { Rng } from "../core/random";
import { ContactSheet } from "../devtools/contact-sheet";
import { ControlPanel, type PanelPlacement } from "../devtools/dev-panel";
import { actorContext } from "../motion/action-library";
import { CharacterMotor } from "../motion/motor";
import { Compositor, type Frame, type View } from "../render/compositor";
import { FollowRect, type PixelRect } from "../render/follow-canvas";
import { VisualSampler } from "../render/visual-signature";
import { SpriteStore, spriteHit } from "../render/images";
import { GROUND_OFFSET, SIDES } from "../rig/flork-model";
import { SHARED_SPRITES } from "../scene/assets";
import { Effects } from "../scene/effects";
import type { ActorHit, Stage, StageHit } from "../scene/stage";
import { JadePiece } from "../jade/piece";
import { BrowserWindowShell } from "../../shell/window/browser-window-shell";
import { PassthroughController } from "../../shell/window/passthrough-controller";
import { TauriWindowShell } from "../../shell/window/tauri-window-shell";
import type { WindowShell } from "../../shell/window/window-shell";
import type { Form, Visiting } from "./form";
import { FramePacer, pacingEpsilon } from "./frame-pacer";
import { officeForm } from "./office-form";
import { stallForm } from "./stall-form";
import { TapCounter } from "./tap-counter";

/** 固定步长：120 Hz。渲染频率与模拟解耦，慢放/掉帧都不改变运动结果。 */
const STEP = 1 / 120;
const CLICK_SLOP_PX = 5;
/** 世界单位 → CSS 像素：与原来 760×700 小窗里看到的大小一致。 */
const BASE_SCALE = 2.6;
/** 场景离屏幕左右边的最小距离（CSS 像素）。 */
const STAGE_MARGIN = 12;
/** 场景在屏幕上的位置（0 最左 → 1 最右），按形态分别跨会话记住（摊位：florkpet.living.stall）。 */
const stageKey = (form: Form): string => `florkpet.living.${form.id}`;
/** 来访的节奏选了哪一档，按形态分别跨会话记住。 */
const paceKey = (form: Form): string => `${stageKey(form)}.visits`;
/** 控制台宽度（CSS 像素，和 living.css 一致）。 */
const PANEL_WIDTH = 360;
/** 每隔多久核对一次窗口是否还铺满工作区（分辨率、缩放、任务栏变化）。 */
const REFIT_MS = 2000;
/** 省电节拍（画面静止或只在慢慢漂移时）：用定时器推进模拟，不订阅显示器刷新。 */
const CALM_TICK_MS = 1000 / 60;
/** 一拍最多补这么多秒的模拟（卡了一下、切回来时不追赶）。要比最慢的呈现节拍（睡着时每秒 9 格）的间隔长。 */
const MAX_CATCH_UP = 0.15;

const sameRect = (a: PixelRect, b: PixelRect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** 鼠标按在谁身上：主角、场景（见 {@link StageHit}），或者一位来人。 */
type PointerTarget = StageHit | "visitor";

interface PointerState {
  id: number;
  target: PointerTarget;
  /** 按在来人身上时是哪一位。 */
  visitor: Actor | null;
  startClient: Vec2;
  startWorld: Vec2;
  dragging: boolean;
  /** 拖场景：按下时场景的水平偏移（CSS 像素）。 */
  startOx: number;
  lastAt: number;
  /** 场景水平速度（世界单位/秒）：人在场景里会被晃得往后仰。 */
  stageVel: number;
  /** 按在控制台的隐藏入口上（摊位前的小招牌，连点 5 下）。 */
  onPanelEntry: boolean;
}

/**
 * Living Rig 桌宠应用：固定步长模拟 + 画布渲染 + 窗口外壳（整窗穿透、光标流、托盘）。
 *
 * 全屏透明（docs/HOW-IT-WORKS.md §3）：窗口铺满显示器工作区，场景（摊位）立在屏幕底边（任务栏上沿）上，可以按住桌子左右拖；
 * 角色可以被拎到屏幕任何地方甩、扔，落到屏幕地面上再自己走回去。画布只铺在有内容的地方。
 *
 * 外壳和形态无关：场景、画法、本职工作、来访的戏都来自 {@link Form}（A 形态赌石摊、B 形态程序员工位）。
 * 每一步：主角的大脑 → 导演（来访的人的戏）→ 各人的身体 → 场景 → 特效。
 */
export class LivingApp {
  private canvas!: HTMLCanvasElement;
  /** 世界 → 窗口 CSS 像素（命中测试、光标换算都用它）。 */
  private view: View = { scale: BASE_SCALE, ox: 0, oy: 0, dpr: 1, width: 0, height: 0 };
  /** 画布在窗口里的位置（设备像素）。 */
  private canvasRect: PixelRect = { x: 0, y: 0, w: 0, h: 0 };
  private readonly follow = new FollowRect();
  /** 调试镜头（`focus()`）：画布铺满窗口，按这个视图渲染。 */
  private focusView: View | null = null;
  private stageFrac = 1;
  private readonly sprites = new SpriteStore();
  private form!: Form;
  private stage!: Stage;
  /** 主角和他的身体（= actor.motor）。 */
  private actor!: Actor;
  private motor!: CharacterMotor;
  private effects!: Effects;
  private brain!: Brain;
  /** 安排别的 Flork 来访（形态给的戏）。 */
  private director!: Director;
  private visiting!: Visiting;
  /** 来访的节奏现在是哪一档（VisitPace.id）。 */
  private visitPace = "";
  private compositor!: Compositor;
  private shell!: WindowShell;
  private passthrough: PassthroughController | null = null;
  private panel: ControlPanel | null = null;
  /** 控制台的隐藏入口：3 秒内连点 5 下（摊位上是招牌）。 */
  private readonly panelTaps = new TapCounter(5, 3);

  private time = 0;
  private acc = 0;
  private last = 0;
  private slowmo = 1;
  private debug = false;
  private zoom = 1;

  private cursor: Vec2 | null = null;
  private cursorMovedAt = Number.NEGATIVE_INFINITY;
  private cursorSampleAt = 0;
  private cursorSpeed = 0;
  private pointer: PointerState | null = null;

  /** 呈现节拍（docs/HOW-IT-WORKS.md §4）：模拟照常 120 Hz，画面只在看得出变化时才重画。 */
  private readonly pacer = new FramePacer();
  private visual!: VisualSampler;
  /** 关掉即回到旧行为（每拍都画、始终跟显示器刷新），用于对比观感与实测占用。 */
  pacingEnabled = true;
  /** 省电节拍的间隔（毫秒）。 */
  calmTickMs = CALM_TICK_MS;
  private live = true;
  /** 离下一次非算不可还有多久（毫秒）：有呈现节拍时睡到换格为止，不用一直醒着。 */
  private napMs = CALM_TICK_MS;
  private pending: { kind: "raf" | "timer"; id: number } | null = null;
  private readonly pace = { since: 0, ticks: 0, presents: 0, tps: 0, pps: 0 };

  constructor(private readonly host: HTMLElement) {}

  async start(): Promise<void> {
    const params = new URLSearchParams(location.search);
    const tauri = isTauri();
    if (!tauri) document.body.classList.add("browser-preview");
    this.zoom = Number(params.get("zoom") ?? "1") || 1;
    this.debug = params.has("debug");

    // 每次打开都是新的一天：进什么石头、先来哪位客人都不一样。`?seed=数字` 固定下来，能一模一样地重来一遍。
    const seed = Number(params.get("seed")) || Math.floor(Math.random() * 0x7fffffff) + 1;
    const rng = new Rng(seed);
    // 形态：默认是赌石摊；`?form=office` 是程序员工位（B 形态，还在搭）。
    this.form = params.get("form") === "office" ? officeForm(seed) : stallForm(seed, params);
    this.stage = this.form.stage;

    this.canvas = document.createElement("canvas");
    this.canvas.className = "stage";
    this.host.appendChild(this.canvas);
    this.stageFrac = clamp(Number(localStorage.getItem(stageKey(this.form)) ?? "1") || 0, 0, 1);
    if (tauri) {
      // 先把窗口铺满工作区再开始画（窗口透明、还没画东西，所以看不到跳变）。
      await this.fitWorkArea();
      window.setInterval(() => void this.fitWorkArea(), REFIT_MS);
    }
    this.resize();
    window.addEventListener("resize", () => this.resize());

    await this.sprites.loadAll({ ...SHARED_SPRITES, ...this.form.sprites });

    const stage = this.stage;
    stage.attachSprites(this.sprites);
    this.applyScreen();
    const home = stage.home;
    this.motor = new CharacterMotor(stage.environment(), { x: home.x, y: home.floorY - GROUND_OFFSET }, { facing: home.facing, seed });
    // 开张时坐着（摊位上是桌子后面的凳子，等客；工位上是转椅。开始干活时再跳下来）。
    this.motor.seatAt(stage.seat());
    this.actor = new Actor("host", this.motor);
    this.effects = new Effects(rng);
    const ctx = actorContext(this.actor, stage, this.effects, rng);
    this.brain = new Brain(ctx, this.form.routine(ctx), (host) => this.form.antics(ctx, host));
    this.brain.autonomy = !params.has("still");
    // 导演用自己的随机数（种子由主种子派生）：没有来访时主角的表演和以前一模一样。`?novisits` 关掉来访。
    this.visiting = this.form.visiting(ctx);
    const { visits, paces, usualPace, style } = this.visiting;
    const saved = localStorage.getItem(paceKey(this.form));
    this.visitPace = params.has("novisits") ? "off" : paces.some((p) => p.id === saved) ? saved! : usualPace;
    const timing = paces.find((p) => p.id === this.visitPace)?.timing;
    this.director = new Director(ctx, this.brain, visits, Math.imul(seed, 0x9e3779b1) ^ 0x5bd1e995, { ...style, ...timing });
    this.director.enabled = timing != null;
    this.brain.onForceRelease = () => this.forceReleasePointer();
    this.motor.events.landed = (impact, at) => {
      this.effects.puff({ x: at.x, y: stage.floorAt(at.x) }, Math.min(1.5, impact / 600));
      this.brain.landed(impact);
    };
    this.compositor = new Compositor(this.canvas, this.sprites, this.form.painter);
    this.visual = new VisualSampler(this.form.painter);
    if (params.get("style") === "pixel") this.compositor.style = "pixel";

    this.bindPointer();

    this.shell = tauri ? new TauriWindowShell() : new BrowserWindowShell();
    await this.shell.onCursorMoved((p) => this.onCursor(p.x, p.y));
    if (tauri) {
      this.passthrough = new PassthroughController({
        shell: this.shell,
        isInteractive: (x, y, pad) => this.isInteractive(x, y, pad),
      });
      await this.passthrough.start();
    }

    // 控制台：发布版默认不显示，入口是隐藏的（连点摊位前的小招牌 / 工位桌上的便利贴 5 下）；开发模式或网址带 `?dev` 时一开始就打开。
    const panelRoot = document.querySelector<HTMLElement>("#living-dev");
    if (panelRoot && !params.has("nodev")) {
      this.panel = new ControlPanel(panelRoot, {
        ...this.form.panel(this.brain),
        onExpression: (id) => {
          this.brain.runner.cancel();
          this.motor.clearOverrides();
          this.motor.setExpression(id);
        },
        onAction: (name) => this.brain.perform(name),
        visit: (name) => this.director.stageVisit(name),
        visiting: {
          paces: paces.map((p) => [p.id, p.label] as const),
          pace: { get: () => this.visitPace, set: (id) => this.setVisitPace(id) },
          menu: this.visiting.menu,
          whyNot: this.visiting.whyNot,
        },
        autonomy: { label: "自己忙", get: () => this.brain.autonomy, set: (v) => (this.brain.autonomy = v) },
        speed: { get: () => this.slowmo, set: (v) => (this.slowmo = v) },
        toggles: [
          {
            label: "像素风",
            get: () => this.compositor.style === "pixel",
            set: (v) => (this.compositor.style = v ? "pixel" : "ink"),
          },
          {
            label: "线条抖动",
            get: () => this.compositor.painter.style.boil > 0,
            set: (v) => (this.compositor.painter.style.boil = v ? 0.16 : 0),
          },
          { label: "调试叠加", get: () => this.debug, set: (v) => (this.debug = v) },
          { label: "省电节拍", get: () => this.pacingEnabled, set: (v) => (this.pacingEnabled = v) },
        ],
        readout: () => this.readout(),
      });
      if (import.meta.env.DEV || params.has("dev")) this.panel.show(this.panelPlacement());
    }

    if (import.meta.env.DEV) (window as unknown as { __living: LivingApp }).__living = this;

    this.last = performance.now();
    this.pace.since = this.last;
    this.schedule();
  }

  // ------------------------------------------------------------------
  // 主循环
  // ------------------------------------------------------------------

  /**
   * 一拍：按真实时间推进固定步长模拟，再由节拍器决定画不画。
   * 有动静时由显示器刷新驱动（rAF，和以前一样逐帧顺滑）；画面静止或只在慢慢漂移时改由定时器驱动，
   * 不再每帧订阅 vsync——实测每呈现一帧的固定开销才是常驻 CPU 的大头（docs/HOW-IT-WORKS.md §4）。
   */
  private tick(now: number): void {
    const real = Math.min(MAX_CATCH_UP, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.acc += real * this.slowmo;
    while (this.acc >= STEP) {
      this.step(STEP);
      this.acc -= STEP;
    }
    const presented = this.present(real, now);
    this.countPace(now, presented);
    this.panel?.update(now);
    this.schedule();
  }

  private readonly onAnimationFrame = (now: number): void => {
    this.pending = null;
    this.tick(now);
  };

  private readonly onTimer = (): void => {
    this.pending = null;
    this.tick(performance.now());
  };

  /** 预约下一拍：任何时刻只挂一个回调（rAF 或定时器二选一）。 */
  private schedule(): void {
    if (this.pending) return;
    this.pending = this.live
      ? { kind: "raf", id: requestAnimationFrame(this.onAnimationFrame) }
      : { kind: "timer", id: window.setTimeout(this.onTimer, this.napMs) };
  }

  /** 按下鼠标这类马上要有反应的事：别等定时器，下一次刷新就算。 */
  private wake(): void {
    if (this.pending?.kind !== "timer") return;
    window.clearTimeout(this.pending.id);
    this.pending = { kind: "raf", id: requestAnimationFrame(this.onAnimationFrame) };
  }

  /** 采样画面签名，问节拍器这一拍要不要画；要画就画。返回是否画了。 */
  private present(dt: number, nowMs: number): boolean {
    const frame = this.frameState();
    const rect = this.layoutRect(frame, dt);
    this.napMs = this.calmTickMs;
    if (!this.pacingEnabled) {
      this.live = true;
      this.placeCanvas(rect);
      this.compositor.render(this.focusView ?? this.canvasView(), frame);
      this.pacer.reset();
      return true;
    }
    const view = this.focusView ?? this.view;
    const style = this.compositor.painter.style;
    const pixel = this.compositor.style === "pixel";
    this.visual.sample(frame, view, { pointer: this.pointer !== null, focus: this.focusView !== null, style: this.compositor.style, boil: style.boil });
    const boilPx = pixel ? 0 : style.boil * this.motor.geometry.head.scale * view.scale;
    // 呈现节拍跟着模拟时钟走（和线条抖动一样），慢放时一起慢下来。
    const { cadence } = this.visual;
    const cadenceFrame = cadence !== null && !this.focusView ? Math.floor(this.time * cadence + 1e-6) : null;
    const decision = this.pacer.decide(
      {
        now: nowMs / 1000,
        boilFrame: Math.floor(this.time * style.boilFps),
        urgent: this.focusView ? "focus" : this.visual.urgent,
        key: this.visual.key,
        values: this.visual.values,
        count: this.visual.count,
        epsilon: pacingEpsilon(boilPx),
        cadenceFrame,
      },
      // 画布要挪位置或改尺寸：改尺寸会清空画布，挪位置不重画会错位，都必须这一拍画。
      !sameRect(rect, this.canvasRect),
    );
    this.live = decision.live;
    if (cadence !== null && cadenceFrame !== null && !this.live) {
      const left = ((cadenceFrame + 1) / cadence - this.time) / Math.max(0.05, this.slowmo);
      this.napMs = clamp(left * 1000 + 1, 4, 1000 / cadence + 1);
    }
    if (!decision.present) return false;
    this.placeCanvas(rect);
    this.compositor.render(this.focusView ?? this.canvasView(), frame);
    return true;
  }

  private countPace(nowMs: number, presented: boolean): void {
    const p = this.pace;
    p.ticks += 1;
    if (presented) p.presents += 1;
    const span = nowMs - p.since;
    if (span < 1000) return;
    p.tps = (p.ticks * 1000) / span;
    p.pps = (p.presents * 1000) / span;
    p.ticks = 0;
    p.presents = 0;
    p.since = nowMs;
  }

  /** 节拍状态（调试/实测用）：是否跟着显示器刷新、每秒拍数、每秒呈现数。 */
  get pacing(): { live: boolean; ticksPerSecond: number; presentsPerSecond: number } {
    return { live: this.live, ticksPerSecond: this.pace.tps, presentsPerSecond: this.pace.pps };
  }

  private frameState(debug = this.debug): Frame {
    return { host: this.actor, visitors: this.director.visitors, stage: this.stage, effects: this.effects, time: this.time, debug };
  }

  /** 本拍画布该铺在哪里（设备像素）：只铺在有内容的地方（场景 + 角色 + 特效），跟着内容长大、回落。 */
  private layoutRect(frame: Frame, dt: number): PixelRect {
    if (this.focusView) return this.fullRect();
    const v = this.view;
    const b = this.compositor.contentBounds(frame);
    const k = v.scale * v.dpr;
    return this.follow.update(
      { x0: b.x0 * k + v.ox * v.dpr, y0: b.y0 * k + v.oy * v.dpr, x1: b.x1 * k + v.ox * v.dpr, y1: b.y1 * k + v.oy * v.dpr },
      v.width * v.dpr,
      v.height * v.dpr,
      dt,
      [frame.host, ...frame.visitors].every((actor) => actor.motor.mode === "ground") &&
        this.effects.pebbles.length === 0 &&
        this.effects.litter.length === 0 &&
        !this.stage.isShaking,
    );
  }

  /**
   * 立刻渲染一帧（调试时可在控制台直接调用；实时循环走 `tick`，由节拍器决定画不画）。
   * `dt` 只用于画布范围的收缩滞回。
   */
  renderFrame(dt: number): void {
    const frame = this.frameState();
    this.placeCanvas(this.layoutRect(frame, dt));
    this.compositor.render(this.focusView ?? this.canvasView(), frame);
    this.pacer.reset();
  }

  /** 画布所在位置上的渲染视图（世界 → 画布 CSS 像素）。 */
  private canvasView(): View {
    const v = this.view;
    const r = this.canvasRect;
    return { ...v, ox: v.ox - r.x / v.dpr, oy: v.oy - r.y / v.dpr, width: r.w / v.dpr, height: r.h / v.dpr };
  }

  private fullRect(): PixelRect {
    const v = this.view;
    return { x: 0, y: 0, w: Math.round(v.width * v.dpr), h: Math.round(v.height * v.dpr) };
  }

  /** 把画布摆到窗口里的 `rect`（设备像素）。尺寸变了才重新分配画布。 */
  private placeCanvas(rect: PixelRect): void {
    const cur = this.canvasRect;
    if (rect.x === cur.x && rect.y === cur.y && rect.w === cur.w && rect.h === cur.h) return;
    const dpr = this.view.dpr;
    const canvas = this.canvas;
    if (rect.w !== cur.w || rect.h !== cur.h) {
      canvas.width = rect.w;
      canvas.height = rect.h;
      canvas.style.width = `${rect.w / dpr}px`;
      canvas.style.height = `${rect.h / dpr}px`;
    }
    canvas.style.transform = `translate(${rect.x / dpr}px, ${rect.y / dpr}px)`;
    this.canvasRect = { ...rect };
  }

  /** Tauri：让窗口铺满所在显示器的工作区（已经铺好时什么都不做）。 */
  private async fitWorkArea(): Promise<void> {
    try {
      await invoke<boolean>("fit_to_work_area");
    } catch (error) {
      console.warn("[living] fit_to_work_area failed", error);
    }
  }

  /**
   * 调试（控制台 `__living.advance(2)`）：冻结实时循环，按固定步长推进若干秒，返回一行状态。
   * 动作是“等条件”而不是“等时间点”，所以逐段推进看到的就是实际运行时的样子。
   */
  advance(seconds: number): string {
    this.slowmo = 0;
    const n = Math.round(seconds / STEP);
    for (let i = 0; i < n; i += 1) this.step(STEP);
    const r = this.motor.handError("R");
    return `${this.time.toFixed(2)} ${this.brain.state} ${this.motor.expression.id} x=${this.motor.root.x.toFixed(1)} lean=${this.motor.channel("lean").toFixed(2)} eR=${r.distance.toFixed(1)} | ${this.form.phase()}`;
  }

  /** 调试（控制台 `__living.visit("buyer")`）：现在就安排这一场来访（没人在台上、它也能演时）。返回是否开演。 */
  visit(name: string): boolean {
    return this.director.stageVisit(name);
  }

  /** 调试（控制台 `__living.focus(170, 160, 6)`）：镜头对准世界点放大（画布铺满窗口）；`unfocus()` 恢复。 */
  focus(cx: number, cy: number, scale: number): void {
    const v = this.view;
    this.focusView = { ...v, scale, ox: v.width / 2 - cx * scale, oy: v.height / 2 - cy * scale };
  }

  unfocus(): void {
    this.focusView = null;
  }

  /** 调试：接触印样（见 devtools/contact-sheet.ts）。 */
  readonly sheet = new ContactSheet({
    canvas: () => this.canvas,
    renderFocused: (cx, cy, scale) => {
      this.focus(cx, cy, scale);
      this.placeCanvas(this.fullRect());
      const view = this.focusView ?? this.view;
      this.compositor.render(view, this.frameState(false));
      this.pacer.reset();
    },
  });

  /** 推进一个固定步长（也供测试/调试直接调用）。 */
  step(dt: number): void {
    this.time += dt;
    const cursorIdle = this.time - this.cursorMovedAt;
    if (cursorIdle > 0.08) this.cursorSpeed *= Math.exp(-dt * 10);
    this.stage.viewer.cursor = this.cursor;
    // 打开以后还没动过鼠标的，从打开那一刻算起：刚打开桌宠的人多半就在跟前。
    this.stage.viewer.idle = Math.min(cursorIdle, this.time);
    const head = this.motor.geometry.head;
    const overHead =
      this.pointer === null &&
      this.cursor !== null &&
      distance(this.cursor, head.center) < 22 &&
      this.cursor.y < head.center.y + 10;
    this.brain.update(dt, { cursor: this.cursor, cursorIdle, cursorSpeed: this.cursorSpeed, overHead });
    this.director.update(dt);
    this.actor.step(dt);
    for (const visitor of this.director.visitors) visitor.step(dt);
    this.stage.update(dt, this.motor);
    this.effects.update(dt, this.stage.bounds());
  }

  // ------------------------------------------------------------------
  // 视图与坐标
  // ------------------------------------------------------------------

  /**
   * 窗口（= 屏幕工作区）尺寸变化：场景立在底边上，大小与原来小窗里一致；屏幕太小时才缩小到放得下。
   */
  private resize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    const frame = this.stage.frame;
    const span = frame.x1 - frame.x0;
    const fit = Math.min((width - 2 * STAGE_MARGIN) / span, height / frame.fitHeight);
    const scale = Math.max(0.5, Math.min(BASE_SCALE * this.zoom, fit));
    // 前排地面（摊位的桌腿着地处）贴着窗口底边：在 Tauri 里就是任务栏上沿。
    const oy = height - 1 - frame.floor * scale;
    this.view = { scale, ox: this.stageOx(width, scale), oy, dpr, width, height };
    this.follow.reset();
    this.canvasRect = { x: -1, y: -1, w: 0, h: 0 };
    if (this.focusView) this.focusView = { ...this.focusView, dpr, width, height };
    this.applyScreen();
    if (this.panel?.visible) this.panel.place(this.panelPlacement());
  }

  /** 场景在屏幕上的水平位置 → 世界原点的水平偏移（CSS 像素）。 */
  private stageOx(width: number, scale: number): number {
    const frame = this.stage.frame;
    const span = (frame.x1 - frame.x0) * scale;
    const free = Math.max(0, width - 2 * STAGE_MARGIN - span);
    return STAGE_MARGIN + this.stageFrac * free - frame.x0 * scale;
  }

  /** 把窗口可见范围告诉场景（活动范围、空中的墙、天花板、屏幕地面）。 */
  private applyScreen(): void {
    if (!this.stage) return;
    const v = this.view;
    this.stage.screen = {
      left: -v.ox / v.scale,
      right: (v.width - v.ox) / v.scale,
      top: -v.oy / v.scale,
      floor: this.stage.frame.floor,
    };
  }

  /**
   * 拖动场景：沿屏幕底边左右挪。人站在场景自己的地面上就跟着走（被晃得往后仰）；
   * 不在（被扔到别处了、在半空），他留在屏幕原地（见 Stage.carriesHost）。
   */
  private moveStage(pointer: PointerState, clientX: number, now: number): void {
    const v = this.view;
    const frame = this.stage.frame;
    const span = (frame.x1 - frame.x0) * v.scale;
    const minOx = STAGE_MARGIN - frame.x0 * v.scale;
    const maxOx = Math.max(minOx, v.width - STAGE_MARGIN - span - frame.x0 * v.scale);
    const ox = clamp(pointer.startOx + (clientX - pointer.startClient.x), minOx, maxOx);
    const dPx = ox - v.ox;
    if (dPx === 0) return;
    this.view = { ...v, ox };
    const free = maxOx - minOx;
    this.stageFrac = free > 0 ? (ox - minOx) / free : 1;
    this.applyScreen();
    const dWorld = dPx / v.scale;
    this.effects.shiftX(-dWorld);
    // 来访的人走在屏幕地面上：留在屏幕原地（他们要去的摊位一头跟着场景走，脚本每帧改道）。
    this.director.shiftX(-dWorld);
    if (!this.stage.carriesHost(this.motor)) {
      this.motor.shiftX(-dWorld);
    } else {
      // 脚下的场景突然动了：身体因惯性往反方向一晃。
      const dt = Math.max(1 / 240, (now - pointer.lastAt) / 1000);
      const vel = dWorld / dt;
      this.motor.kick("lean", clamp(-(vel - pointer.stageVel) * 0.006, -2.4, 2.4));
      pointer.stageVel = vel;
    }
    pointer.lastAt = now;
  }

  private toWorld(clientX: number, clientY: number): Vec2 {
    return { x: (clientX - this.view.ox) / this.view.scale, y: (clientY - this.view.oy) / this.view.scale };
  }

  // ------------------------------------------------------------------
  // 命中测试（鼠标穿透只在角色/场景/道具的真实轮廓上关闭）
  // ------------------------------------------------------------------

  /** 角色自身的轮廓（前后顺序由场景决定，见 Stage.pick）。 */
  private readonly actorHit: ActorHit = {
    body: (p, pad) => this.hitFlork(this.motor, p, pad),
    arm: (side, p, pad) => {
      const geo = this.motor.geometry;
      return distanceToPolyline(p, geo.arms[side].points) < geo.lineWidth * 0.5 + pad + 2;
    },
    holds: (prop) => prop.heldBy(this.motor),
  };

  /** 点中了这个角色：身体、四肢、手里的东西。 */
  private hitFlork(motor: CharacterMotor, p: Vec2, pad: number): boolean {
    const geo = motor.geometry;
    if (pointInPolygon(p, geo.contour)) return true;
    if (pad > 0 && distanceToPolyline(p, geo.contour, true) < pad) return true;
    const limbPad = geo.lineWidth * 0.5 + pad + 2;
    for (const side of SIDES) {
      if (distanceToPolyline(p, geo.arms[side].points) < limbPad) return true;
      if (distanceToPolyline(p, geo.legs[side].points) < limbPad) return true;
    }
    for (const prop of this.stage.allProps()) {
      if (!prop.heldBy(motor)) continue;
      if (prop instanceof JadePiece) {
        if (prop.hit(p, pad)) return true;
        continue;
      }
      if (!prop.sprite) continue;
      const local = prop.toImage(p);
      if (spriteHit(prop.sprite, local.x, local.y, pad / prop.spec.scale)) return true;
    }
    return false;
  }

  /**
   * 按深度从前往后判定点中了什么：来人站在最前面（后来的压着先来的），然后是场景和主角。
   * 彩蛋恢复时主角压在一切之上，先看他。
   */
  private pick(p: Vec2, pad: number): { target: PointerTarget; visitor: Actor | null } {
    if (!(this.stage.spinRecovery && this.actorHit.body(p, pad))) {
      const { visitors } = this.director;
      for (let i = visitors.length - 1; i >= 0; i -= 1) {
        if (this.hitFlork(visitors[i].motor, p, pad)) return { target: "visitor", visitor: visitors[i] };
      }
    }
    return { target: this.stage.pick(p, pad, this.actorHit), visitor: null };
  }

  private isInteractive(clientX: number, clientY: number, padPx: number): boolean {
    const rect = this.panel?.rect();
    if (rect && clientX >= rect.left - padPx && clientX <= rect.right + padPx && clientY >= rect.top - padPx && clientY <= rect.bottom + padPx) {
      return true;
    }
    if (!this.motor) return false;
    return this.pick(this.toWorld(clientX, clientY), padPx / this.view.scale).target !== "none";
  }

  // ------------------------------------------------------------------
  // 输入
  // ------------------------------------------------------------------

  private onCursor(clientX: number, clientY: number): void {
    const world = this.toWorld(clientX, clientY);
    const now = this.time;
    if (this.cursor) {
      const moved = distance(world, this.cursor);
      const dt = Math.max(1 / 240, now - this.cursorSampleAt);
      if (moved > 0.15) {
        this.cursorSpeed += (moved / dt - this.cursorSpeed) * 0.35;
        this.cursorMovedAt = now;
      }
    } else {
      this.cursorMovedAt = now;
    }
    this.cursorSampleAt = now;
    this.cursor = world;
  }

  /**
   * 指针事件挂在铺满窗口的宿主元素上（画布只盖住内容，拖到远处时指针可能不在画布上）。
   * 按住角色（主角、来人都行）：拎起来甩、松手扔出去；按住场景（摊位的桌子/招牌/凳子/桌上的东西）：左右拖动整个场景。
   */
  private bindPointer(): void {
    const host = this.host;
    host.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const world = this.toWorld(event.clientX, event.clientY);
      const { target, visitor } = this.pick(world, 0);
      if (target === "none") return;
      host.setPointerCapture(event.pointerId);
      this.pointer = {
        id: event.pointerId,
        target,
        visitor,
        startClient: { x: event.clientX, y: event.clientY },
        startWorld: world,
        dragging: false,
        startOx: this.view.ox,
        lastAt: event.timeStamp,
        stageVel: 0,
        onPanelEntry: target === "stage" && this.stage.hitPanelEntry(world),
      };
      this.wake();
      this.passthrough?.setDragging(true);
    });

    host.addEventListener("pointermove", (event) => {
      this.onCursor(event.clientX, event.clientY);
      const pointer = this.pointer;
      if (!pointer || pointer.id !== event.pointerId) return;
      if (!pointer.dragging) {
        const moved = Math.hypot(event.clientX - pointer.startClient.x, event.clientY - pointer.startClient.y);
        if (moved < CLICK_SLOP_PX) return;
        pointer.dragging = true;
        if (pointer.target === "actor") this.brain.grabbed(pointer.startWorld);
        else if (pointer.visitor) this.director.grabbed(pointer.visitor, pointer.startWorld);
      }
      if (pointer.target === "stage") {
        this.moveStage(pointer, event.clientX, event.timeStamp);
        return;
      }
      // 指针捕获后坐标可以越出窗口；抓点限制在屏幕内，角色不会被拖出视野。
      const world = this.toWorld(event.clientX, event.clientY);
      const s = this.stage.screen;
      (pointer.visitor?.motor ?? this.motor).dragTo({
        x: s ? clamp(world.x, s.left + 2, s.right - 2) : world.x,
        y: s ? clamp(world.y, s.top + 2, s.floor + 1) : world.y,
      });
    });

    const finish = (event: PointerEvent, cancelled: boolean): void => {
      const pointer = this.pointer;
      if (!pointer || pointer.id !== event.pointerId) return;
      this.pointer = null;
      this.passthrough?.setDragging(false);
      if (pointer.target === "stage") {
        if (!pointer.dragging && !cancelled && pointer.onPanelEntry && this.panelTaps.tap(event.timeStamp / 1000)) this.togglePanel();
        if (pointer.dragging) {
          localStorage.setItem(stageKey(this.form), this.stageFrac.toFixed(4));
          // 松手：场景停下，人往前一冲。
          if (this.stage.carriesHost(this.motor)) this.motor.kick("lean", clamp(pointer.stageVel * 0.006, -2.4, 2.4));
        }
        return;
      }
      const { visitor } = pointer;
      const at = this.toWorld(event.clientX, event.clientY);
      if (visitor) {
        if (pointer.dragging) this.director.released(visitor);
        else if (!cancelled) this.director.poke(visitor, at);
        return;
      }
      if (pointer.dragging) this.brain.released();
      else if (!cancelled) this.brain.poke(at);
    };
    host.addEventListener("pointerup", (event) => finish(event, false));
    host.addEventListener("pointercancel", (event) => finish(event, true));
    // 指针捕获意外丢失（切窗口、系统弹窗等）也要结束拖拽：否则拖拽锁一直开着，全屏窗口会挡住整个桌面的点击。
    // 正常松手时 pointerup 先到并已清空 this.pointer，这里什么也不做。
    host.addEventListener("lostpointercapture", (event) => finish(event, true));
  }

  /** 巨石撞框冲击波强行震脱鼠标拖拽，并同步解除穿透锁定。 */
  private forceReleasePointer(): void {
    const pointer = this.pointer;
    if (!pointer || pointer.target !== "actor") return;
    this.pointer = null;
    this.passthrough?.setDragging(false);
    try {
      this.host.releasePointerCapture(pointer.id);
    } catch {
      // 无头测试或浏览器已释放捕获时忽略。
    }
  }

  // ------------------------------------------------------------------
  // 控制台
  // ------------------------------------------------------------------

  /** 换一档来访的节奏（记住，下次打开还是这一档）。勿扰：不再安排新的，正在演的照常演完。 */
  private setVisitPace(id: string): void {
    const pace = this.visiting.paces.find((p) => p.id === id);
    if (!pace) return;
    this.visitPace = id;
    localStorage.setItem(paceKey(this.form), id);
    this.director.enabled = pace.timing !== null;
    if (pace.timing) this.director.repace(pace.timing);
  }

  private togglePanel(): void {
    this.panel?.toggle(this.panelPlacement());
  }

  /**
   * 控制台放在场景旁边：左边有地方就贴着场景左侧、底边齐地面；
   * 场景被拖到最左边时放到场景上方，右边和场景对齐。
   */
  private panelPlacement(): PanelPlacement {
    const v = this.view;
    const frame = this.stage.frame;
    const width = PANEL_WIDTH;
    const x = (wx: number): number => wx * v.scale + v.ox;
    const y = (wy: number): number => wy * v.scale + v.oy;
    const stageLeft = x(frame.x0);
    const stageRight = x(frame.x1);
    if (stageLeft - 16 - width >= 8) {
      const bottom = Math.max(8, v.height - y(frame.floor) + 8);
      return { left: stageLeft - 16 - width, bottom, maxHeight: v.height - bottom - 8 };
    }
    // 场景上方：留出 Flork 站着时头顶的空间。
    const bottom = Math.max(8, v.height - y(frame.headroom) + 8);
    return { left: clamp(stageRight - width, 8, v.width - width - 8), bottom, maxHeight: Math.max(160, v.height - bottom - 8) };
  }

  private readout(): string {
    const m = this.motor;
    const r = m.handError("R");
    const l = m.handError("L");
    return [
      `画 ${this.pace.pps.toFixed(0)}/s  拍 ${this.pace.tps.toFixed(0)}/s  ${this.live ? "实时" : "省电"}  step 120Hz ×${this.slowmo}`,
      `state ${this.brain.state}  mode ${m.mode}`,
      `expr ${m.expression.id}  facing ${m.channel("facing").toFixed(2)}`,
      `root ${m.root.x.toFixed(1)}, ${m.root.y.toFixed(1)}  rot ${m.rot.toFixed(2)}`,
      `hand L ${l.distance.toFixed(1)}${this.stage.handOver.L ? " ▲桌前" : ""}  R ${r.distance.toFixed(1)}${this.stage.handOver.R ? " ▲桌前" : ""}`,
      `cursor ${this.cursor ? `${this.cursor.x.toFixed(0)}, ${this.cursor.y.toFixed(0)}` : "—"}  v ${this.cursorSpeed.toFixed(0)}`,
      this.form.status(),
    ].join("\n");
  }
}
