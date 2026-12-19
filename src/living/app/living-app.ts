import { invoke, isTauri } from "@tauri-apps/api/core";
import { Brain } from "../behavior/brain";
import { clamp, distance, distanceToPolyline, pointInPolygon, type Vec2 } from "../core/math";
import { Rng } from "../core/random";
import { ContactSheet } from "../devtools/contact-sheet";
import { ControlPanel, type BusinessInfo, type PanelPlacement } from "../devtools/dev-panel";
import type { ActorContext } from "../motion/action-library";
import { CharacterMotor } from "../motion/motor";
import { Compositor, type Frame, type View } from "../render/compositor";
import { FollowRect, type PixelRect } from "../render/follow-canvas";
import { VisualSampler } from "../render/visual-signature";
import { SpriteStore, spriteHit } from "../render/images";
import { GROUND_OFFSET, SIDES } from "../rig/flork-model";
import { LIVING_SPRITES } from "../scene/assets";
import { Effects } from "../scene/effects";
import { FRONT_FLOOR_Y, LAYOUT, STALL_SPAN, StallScene } from "../scene/stall-scene";
import { RECIPES, RESULT_IDS, type RecipeId, type ResultId } from "../jade/catalog";
import { JadePiece } from "../jade/piece";
import { BrowserWindowShell } from "../../shell/window/browser-window-shell";
import { PassthroughController } from "../../shell/window/passthrough-controller";
import { TauriWindowShell } from "../../shell/window/tauri-window-shell";
import type { WindowShell } from "../../shell/window/window-shell";
import { FramePacer, pacingEpsilon } from "./frame-pacer";
import { TapCounter } from "./tap-counter";

/** 固定步长：120 Hz。渲染频率与模拟解耦，慢放/掉帧都不改变运动结果。 */
const STEP = 1 / 120;
const CLICK_SLOP_PX = 5;
/** 世界单位 → CSS 像素：与原来 760×700 小窗里看到的大小一致。 */
const BASE_SCALE = 2.6;
/** 摊位离屏幕左右边的最小距离（CSS 像素）。 */
const STALL_MARGIN = 12;
/** 摊位在屏幕上的位置（0 最左 → 1 最右），跨会话记住。 */
const STALL_KEY = "florkpet.living.stall";
/** 控制台宽度（CSS 像素，和 living.css 一致）。 */
const PANEL_WIDTH = 360;
/** 每隔多久核对一次窗口是否还铺满工作区（分辨率、缩放、任务栏变化）。 */
const REFIT_MS = 2000;
/** 省电节拍（画面静止或只在慢慢漂移时）：用定时器推进模拟，不订阅显示器刷新。 */
const CALM_TICK_MS = 1000 / 60;

type PointerTarget = "flork" | "table" | "none";

const sameRect = (a: PixelRect, b: PixelRect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

interface PointerState {
  id: number;
  target: PointerTarget;
  startClient: Vec2;
  startWorld: Vec2;
  dragging: boolean;
  /** 拖摊位：按下时摊位的水平偏移（CSS 像素）。 */
  startOx: number;
  lastAt: number;
  /** 摊位水平速度（世界单位/秒）：人在摊位上会被晃得往后仰。 */
  stallVel: number;
  /** 按在摊位前的小招牌上（连点 5 下是控制台的隐藏入口）。 */
  onSign: boolean;
}

/**
 * Living Rig 桌宠应用：固定步长模拟 + 画布渲染 + 窗口外壳（整窗穿透、光标流、托盘）。
 *
 * 全屏透明（docs/HOW-IT-WORKS.md §3）：窗口铺满显示器工作区，摊位立在屏幕底边（任务栏上沿）上，可以按住桌子左右拖；
 * 角色可以被拎到屏幕任何地方甩、扔，落到屏幕地面上再自己走回摊位。画布只铺在有内容的地方。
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
  private stallFrac = 1;
  private readonly sprites = new SpriteStore();
  private scene!: StallScene;
  private motor!: CharacterMotor;
  private effects!: Effects;
  private brain!: Brain;
  private compositor!: Compositor;
  private shell!: WindowShell;
  private passthrough: PassthroughController | null = null;
  private panel: ControlPanel | null = null;
  /** 控制台的隐藏入口：3 秒内连点招牌 5 下。 */
  private readonly signTaps = new TapCounter(5, 3);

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
  private readonly visual = new VisualSampler();
  /** 关掉即回到旧行为（每拍都画、始终跟显示器刷新），用于对比观感与实测占用。 */
  pacingEnabled = true;
  /** 省电节拍的间隔（毫秒）。 */
  calmTickMs = CALM_TICK_MS;
  private live = true;
  private pending: { kind: "raf" | "timer"; id: number } | null = null;
  private readonly pace = { since: 0, ticks: 0, presents: 0, tps: 0, pps: 0 };

  constructor(private readonly host: HTMLElement) {}

  async start(): Promise<void> {
    const params = new URLSearchParams(location.search);
    const tauri = isTauri();
    if (!tauri) document.body.classList.add("browser-preview");
    this.zoom = Number(params.get("zoom") ?? "1") || 1;
    this.debug = params.has("debug");

    this.canvas = document.createElement("canvas");
    this.canvas.className = "stage";
    this.host.appendChild(this.canvas);
    this.stallFrac = clamp(Number(localStorage.getItem(STALL_KEY) ?? "1") || 0, 0, 1);
    if (tauri) {
      // 先把窗口铺满工作区再开始画（窗口透明、还没画东西，所以看不到跳变）。
      await this.fitWorkArea();
      window.setInterval(() => void this.fitWorkArea(), REFIT_MS);
    }
    this.resize();
    window.addEventListener("resize", () => this.resize());

    await this.sprites.loadAll(LIVING_SPRITES);

    const seed = Number(params.get("seed") ?? "20261213") || 20261213;
    const rng = new Rng(seed);
    this.scene = new StallScene(seed);
    const forced = params.get("stone");
    if (forced && (RESULT_IDS as readonly string[]).includes(forced)) {
      this.scene.forced = forced as ResultId;
      this.scene.clearPieces();
      this.scene.newStone(LAYOUT.stoneHome);
    }
    this.scene.attachSprites(this.sprites);
    this.applyScreen();
    this.motor = new CharacterMotor(
      this.scene.environment(),
      { x: LAYOUT.homeX, y: LAYOUT.floorY - GROUND_OFFSET },
      { facing: -1, seed },
    );
    // 开张时坐在桌子后面的凳子上等客（营业流程开始时再跳下来干活）。
    this.motor.seatAt(this.scene.stoolSeat());
    this.effects = new Effects(rng);
    const ctx: ActorContext = { motor: this.motor, scene: this.scene, effects: this.effects, rng };
    this.brain = new Brain(ctx);
    this.brain.autonomy = !params.has("still");
    this.brain.onForceRelease = () => this.forceReleasePointer();
    this.motor.events.landed = (impact, at) => {
      this.effects.puff({ x: at.x, y: this.scene.floorAt(at.x) }, Math.min(1.5, impact / 600));
      this.brain.landed(impact);
    };
    this.compositor = new Compositor(this.canvas, this.sprites);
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

    // 控制台：发布版默认不显示，入口是隐藏的（连点摊位前的小招牌 5 下）；开发模式或网址带 `?dev` 时一开始就打开。
    const panelRoot = document.querySelector<HTMLElement>("#living-dev");
    if (panelRoot && !params.has("nodev")) {
      this.panel = new ControlPanel(panelRoot, {
        onExpression: (id) => {
          this.brain.runner.cancel();
          this.motor.clearOverrides();
          this.motor.setExpression(id);
        },
        onAction: (name) => this.brain.perform(name),
        onBranch: (id) => this.chooseBranch(id),
        onRecipe: (id) => this.chooseRecipe(id),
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
        business: () => this.businessInfo(),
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
    const real = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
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
      : { kind: "timer", id: window.setTimeout(this.onTimer, this.calmTickMs) };
  }

  /** 采样画面签名，问节拍器这一拍要不要画；要画就画。返回是否画了。 */
  private present(dt: number, nowMs: number): boolean {
    const frame = this.frameState();
    const rect = this.layoutRect(frame, dt);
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
    const decision = this.pacer.decide(
      {
        now: nowMs / 1000,
        boilFrame: Math.floor(this.time * style.boilFps),
        urgent: this.focusView ? "focus" : this.visual.urgent,
        key: this.visual.key,
        values: this.visual.values,
        count: this.visual.count,
        epsilon: pacingEpsilon(boilPx),
      },
      // 画布要挪位置或改尺寸：改尺寸会清空画布，挪位置不重画会错位，都必须这一拍画。
      !sameRect(rect, this.canvasRect),
    );
    this.live = decision.live;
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

  private frameState(): Frame {
    return { motor: this.motor, scene: this.scene, effects: this.effects, time: this.time, debug: this.debug };
  }

  /** 本拍画布该铺在哪里（设备像素）：只铺在有内容的地方（摊位 + 角色 + 特效），跟着内容长大、回落。 */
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
      this.motor.mode === "ground" && this.effects.pebbles.length === 0 && !this.scene.isShaking,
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
    return `${this.time.toFixed(2)} ${this.brain.state} ${this.motor.expression.id} x=${this.motor.root.x.toFixed(1)} lean=${this.motor.channel("lean").toFixed(2)} eR=${r.distance.toFixed(1)} | ${this.scene.work.stage}`;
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
      this.compositor.render(view, { motor: this.motor, scene: this.scene, effects: this.effects, time: this.time, debug: false });
      this.pacer.reset();
    },
  });

  /** 推进一个固定步长（也供测试/调试直接调用）。 */
  step(dt: number): void {
    this.time += dt;
    const cursorIdle = this.time - this.cursorMovedAt;
    if (cursorIdle > 0.08) this.cursorSpeed *= Math.exp(-dt * 10);
    const head = this.motor.geometry.head;
    const overHead =
      this.pointer === null &&
      this.cursor !== null &&
      distance(this.cursor, head.center) < 22 &&
      this.cursor.y < head.center.y + 10;
    this.brain.update(dt, { cursor: this.cursor, cursorIdle, cursorSpeed: this.cursorSpeed, overHead });
    this.motor.step(dt);
    this.scene.update(dt, this.motor);
    this.effects.update(dt, this.scene.screen);
  }

  // ------------------------------------------------------------------
  // 视图与坐标
  // ------------------------------------------------------------------

  /**
   * 窗口（= 屏幕工作区）尺寸变化：摊位立在底边上，大小与原来小窗里一致；屏幕太小时才缩小到放得下。
   */
  private resize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    const span = STALL_SPAN.x1 - STALL_SPAN.x0;
    const fit = Math.min((width - 2 * STALL_MARGIN) / span, height / 190);
    const scale = Math.max(0.5, Math.min(BASE_SCALE * this.zoom, fit));
    // 前排地面（桌腿着地处）贴着窗口底边：在 Tauri 里就是任务栏上沿。
    const oy = height - 1 - FRONT_FLOOR_Y * scale;
    this.view = { scale, ox: this.stallOx(width, scale), oy, dpr, width, height };
    this.follow.reset();
    this.canvasRect = { x: -1, y: -1, w: 0, h: 0 };
    if (this.focusView) this.focusView = { ...this.focusView, dpr, width, height };
    this.applyScreen();
    if (this.panel?.visible) this.panel.place(this.panelPlacement());
  }

  /** 摊位在屏幕上的水平位置 → 世界原点的水平偏移（CSS 像素）。 */
  private stallOx(width: number, scale: number): number {
    const span = (STALL_SPAN.x1 - STALL_SPAN.x0) * scale;
    const free = Math.max(0, width - 2 * STALL_MARGIN - span);
    return STALL_MARGIN + this.stallFrac * free - STALL_SPAN.x0 * scale;
  }

  /** 把窗口可见范围告诉场景（活动范围、空中的墙、天花板、屏幕地面）。 */
  private applyScreen(): void {
    if (!this.scene) return;
    const v = this.view;
    this.scene.screen = {
      left: -v.ox / v.scale,
      right: (v.width - v.ox) / v.scale,
      top: -v.oy / v.scale,
      floor: FRONT_FLOOR_Y,
    };
  }

  /**
   * 拖动摊位：沿屏幕底边左右挪。人在摊位上就跟着摊位走（被晃得往后仰）；
   * 人不在摊位上（被扔到别处了），他留在屏幕原地。
   */
  private moveStall(pointer: PointerState, clientX: number, now: number): void {
    const v = this.view;
    const span = (STALL_SPAN.x1 - STALL_SPAN.x0) * v.scale;
    const minOx = STALL_MARGIN - STALL_SPAN.x0 * v.scale;
    const maxOx = Math.max(minOx, v.width - STALL_MARGIN - span - STALL_SPAN.x0 * v.scale);
    const ox = clamp(pointer.startOx + (clientX - pointer.startClient.x), minOx, maxOx);
    const dPx = ox - v.ox;
    if (dPx === 0) return;
    this.view = { ...v, ox };
    const free = maxOx - minOx;
    this.stallFrac = free > 0 ? (ox - minOx) / free : 1;
    this.applyScreen();
    const dWorld = dPx / v.scale;
    this.effects.shiftX(-dWorld);
    if (this.scene.spinRecovery || !this.scene.atStall(this.motor.root.x) || this.motor.mode !== "ground") {
      this.motor.shiftX(-dWorld);
    } else {
      // 脚下的摊位突然动了：身体因惯性往反方向一晃。
      const dt = Math.max(1 / 240, (now - pointer.lastAt) / 1000);
      const vel = dWorld / dt;
      this.motor.kick("lean", clamp(-(vel - pointer.stallVel) * 0.006, -2.4, 2.4));
      pointer.stallVel = vel;
    }
    pointer.lastAt = now;
  }

  private toWorld(clientX: number, clientY: number): Vec2 {
    return { x: (clientX - this.view.ox) / this.view.scale, y: (clientY - this.view.oy) / this.view.scale };
  }

  // ------------------------------------------------------------------
  // 命中测试（鼠标穿透只在角色/桌子/道具的真实轮廓上关闭）
  // ------------------------------------------------------------------

  private hitFlork(p: Vec2, pad: number): boolean {
    const geo = this.motor.geometry;
    if (pointInPolygon(p, geo.contour)) return true;
    if (pad > 0 && distanceToPolyline(p, geo.contour, true) < pad) return true;
    const limbPad = geo.lineWidth * 0.5 + pad + 2;
    for (const side of SIDES) {
      if (distanceToPolyline(p, geo.arms[side].points) < limbPad) return true;
      if (distanceToPolyline(p, geo.legs[side].points) < limbPad) return true;
    }
    for (const prop of this.scene.allProps()) {
      if (!prop.holder) continue;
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

  /** 按深度从前往后判定点中了什么。 */
  private pick(p: Vec2, pad: number): PointerTarget {
    if (this.scene.spinRecovery && this.hitFlork(p, pad)) return "flork";
    const geo = this.motor.geometry;
    const limbPad = geo.lineWidth * 0.5 + pad + 2;
    for (const side of SIDES) {
      if (this.scene.handOver[side] && distanceToPolyline(p, geo.arms[side].points) < limbPad) return "flork";
    }
    if (this.scene.hitProp(p, pad) || this.scene.hitTable(p, pad) || this.scene.hitSign(p, pad)) return "table";
    if (this.hitFlork(p, pad)) return "flork";
    if (this.scene.hitStool(p, pad)) return "table";
    return "none";
  }

  private isInteractive(clientX: number, clientY: number, padPx: number): boolean {
    const rect = this.panel?.rect();
    if (rect && clientX >= rect.left - padPx && clientX <= rect.right + padPx && clientY >= rect.top - padPx && clientY <= rect.bottom + padPx) {
      return true;
    }
    if (!this.motor) return false;
    return this.pick(this.toWorld(clientX, clientY), padPx / this.view.scale) !== "none";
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
   * 按住角色：拎起来甩、松手扔出去；按住桌子/招牌/凳子/桌上的东西：左右拖动整个摊位。
   */
  private bindPointer(): void {
    const host = this.host;
    host.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const world = this.toWorld(event.clientX, event.clientY);
      const target = this.pick(world, 0);
      if (target === "none") return;
      host.setPointerCapture(event.pointerId);
      this.pointer = {
        id: event.pointerId,
        target,
        startClient: { x: event.clientX, y: event.clientY },
        startWorld: world,
        dragging: false,
        startOx: this.view.ox,
        lastAt: event.timeStamp,
        stallVel: 0,
        onSign: target === "table" && this.scene.hitSign(world, 0),
      };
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
        if (pointer.target === "flork") this.brain.grabbed(pointer.startWorld);
      }
      if (pointer.target === "table") {
        this.moveStall(pointer, event.clientX, event.timeStamp);
        return;
      }
      // 指针捕获后坐标可以越出窗口；抓点限制在屏幕内，角色不会被拖出视野。
      const world = this.toWorld(event.clientX, event.clientY);
      const s = this.scene.screen;
      this.motor.dragTo({
        x: s ? clamp(world.x, s.left + 2, s.right - 2) : world.x,
        y: s ? clamp(world.y, s.top + 2, s.floor + 1) : world.y,
      });
    });

    const finish = (event: PointerEvent, cancelled: boolean): void => {
      const pointer = this.pointer;
      if (!pointer || pointer.id !== event.pointerId) return;
      this.pointer = null;
      this.passthrough?.setDragging(false);
      if (pointer.target === "table") {
        if (!pointer.dragging && !cancelled && pointer.onSign && this.signTaps.tap(event.timeStamp / 1000)) this.togglePanel();
        if (pointer.dragging) {
          localStorage.setItem(STALL_KEY, this.stallFrac.toFixed(4));
          // 松手：摊位停下，人往前一冲。
          if (this.scene.atStall(this.motor.root.x)) this.motor.kick("lean", clamp(pointer.stallVel * 0.006, -2.4, 2.4));
        }
        return;
      }
      if (pointer.dragging) this.brain.released();
      else if (!cancelled) this.brain.poke(this.toWorld(event.clientX, event.clientY));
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
    if (!pointer || pointer.target !== "flork") return;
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

  private togglePanel(): void {
    this.panel?.toggle(this.panelPlacement());
  }

  /**
   * 控制台放在摊位旁边：左边有地方就贴着摊位左侧、底边齐地面；
   * 摊位被拖到最左边时放到摊位上方，右边和摊位对齐。
   */
  private panelPlacement(): PanelPlacement {
    const v = this.view;
    const width = PANEL_WIDTH;
    const x = (wx: number): number => wx * v.scale + v.ox;
    const y = (wy: number): number => wy * v.scale + v.oy;
    const stallLeft = x(STALL_SPAN.x0);
    const stallRight = x(STALL_SPAN.x1);
    if (stallLeft - 16 - width >= 8) {
      const bottom = Math.max(8, v.height - y(FRONT_FLOOR_Y) + 8);
      return { left: stallLeft - 16 - width, bottom, maxHeight: v.height - bottom - 8 };
    }
    // 摊位上方：留出 Flork 站着时头顶的空间。
    const bottom = Math.max(8, v.height - y(LAYOUT.backEdgeY - 80) + 8);
    return { left: clamp(stallRight - width, 8, v.width - width - 8), bottom, maxHeight: Math.max(160, v.height - bottom - 8) };
  }

  private businessInfo(): BusinessInfo {
    const scene = this.scene;
    const stone = scene.stone ?? scene.pieces.find((p) => !p.gone) ?? null;
    return {
      stone: stone ? stone.stone.result.id : null,
      stage: scene.work.stage,
      recipe: scene.work.recipe,
      stageIndex: scene.work.stageIndex,
      forced: scene.forced,
      forcedRecipe: scene.forcedRecipe,
    };
  }

  /** 换一块料：之后进货固定成这个结果分支（null = 随机），Flork 立刻去换。 */
  private chooseBranch(id: ResultId | null): void {
    this.scene.forced = id;
    this.scene.forcedRecipe = null;
    this.brain.perform("jadeRestock");
  }

  /** 指定做成什么：桌上这块还没开始加工就按新的来，否则从下一块开始。 */
  private chooseRecipe(id: RecipeId | null): void {
    const scene = this.scene;
    scene.forcedRecipe = id;
    if (scene.work.stage === "cut" && scene.work.stageIndex === 0) scene.work.recipe = null;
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
      `hand L ${l.distance.toFixed(1)}${this.scene.handOver.L ? " ▲桌前" : ""}  R ${r.distance.toFixed(1)}${this.scene.handOver.R ? " ▲桌前" : ""}`,
      `cursor ${this.cursor ? `${this.cursor.x.toFixed(0)}, ${this.cursor.y.toFixed(0)}` : "—"}  v ${this.cursorSpeed.toFixed(0)}`,
      this.workLine(),
    ].join("\n");
  }

  /** 营业状态：这块料是什么、走到哪一步、按哪个配方做到第几道。 */
  private workLine(): string {
    const w = this.scene.work;
    const stone = this.scene.stone ?? this.scene.pieces.find((p) => !p.gone) ?? null;
    const result = stone ? `${stone.stone.result.name}(${stone.stone.result.id})` : "—";
    const recipe = w.recipe ? `  ${RECIPES[w.recipe].name} ${w.stageIndex}/${RECIPES[w.recipe].stages.length}` : "";
    return `料 ${result}\n营业 ${w.stage}  把握 ${w.hunch.toFixed(2)}${w.windows.length ? `  窗 ${w.windows.join(",")}` : ""}${recipe}`;
  }
}
