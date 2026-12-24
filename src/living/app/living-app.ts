import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Brain } from "../behavior/brain";
import type { Actor } from "../cast/actor";
import type { Director } from "../cast/director";
import { clamp, distance, distanceToPolyline, pointInPolygon, type Vec2 } from "../core/math";
import { ContactSheet } from "../devtools/contact-sheet";
import { ControlPanel, type PanelHooks, type PanelPlacement } from "../devtools/dev-panel";
import type { CharacterMotor } from "../motion/motor";
import { Compositor, type Frame, type View } from "../render/compositor";
import { FollowRect, type PixelRect } from "../render/follow-canvas";
import { VisualSampler } from "../render/visual-signature";
import { SpriteStore, spriteHit } from "../render/images";
import { SIDES } from "../rig/flork-model";
import { SHARED_SPRITES } from "../scene/assets";
import type { Effects } from "../scene/effects";
import type { ActorHit, ScreenBounds, Stage, StageHit } from "../scene/stage";
import { JadePiece } from "../jade/piece";
import { BrowserWindowShell } from "../../shell/window/browser-window-shell";
import { PassthroughController } from "../../shell/window/passthrough-controller";
import { TauriWindowShell } from "../../shell/window/tauri-window-shell";
import type { WindowShell } from "../../shell/window/window-shell";
import type { Form, FormId } from "./form";
import { firstForm, FORM_IDS, FORMS } from "./forms";
import { FramePacer, pacingEpsilon } from "./frame-pacer";
import { placePanel } from "./panel-placement";
import { Session } from "./session";
import { flipNote } from "./side-note";
import { TapCounter } from "./tap-counter";
import { Turntable } from "./turntable";

/** 固定步长：120 Hz。渲染频率与模拟解耦，慢放/掉帧都不改变运动结果。 */
const STEP = 1 / 120;
const CLICK_SLOP_PX = 5;
/** 世界单位 → CSS 像素：与原来 760×700 小窗里看到的大小一致。 */
const BASE_SCALE = 2.6;
/** 场景离屏幕左右边的最小距离（CSS 像素）。 */
const STAGE_MARGIN = 12;
/** 上次停在哪一面，跨会话记住。 */
const FORM_KEY = "florkpet.living.form";
/** 场景在屏幕上的位置（0 最左 → 1 最右），跨会话记住（摊位：florkpet.living.stall）。翻面的时候位置跟着过去。 */
const stageKey = (id: FormId): string => `florkpet.living.${id}`;
/** 来访的节奏选了哪一档，按形态分别跨会话记住。 */
const paceKey = (id: FormId): string => `${stageKey(id)}.visits`;
/** 翻面时镜头离布景多远（CSS 像素）；台上最远的人离转轴更远的话，跟着退后到这么多倍，免得从镜头跟前甩过去。 */
const TURN_CAMERA = 1500;
const TURN_ROOM = 1.8;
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
 * 这两个形态是同一个 Flork 的两面，各是一个 {@link Session}：外壳只推进、只画朝着你的那一面，
 * 控制台里一按就翻过去（{@link flip}），另一面停在那一刻等你翻回来。
 */
export class LivingApp {
  private canvas!: HTMLCanvasElement;
  /** 装画布的那张卡片：铺满窗口，翻面时整张绕竖轴转（living.css）。 */
  private card!: HTMLElement;
  private readonly turntable = new Turntable();
  /** 这一次翻面的竖轴立在窗口哪儿、镜头离多远（CSS 像素）。 */
  private readonly pivot = { x: 0, y: 0, camera: TURN_CAMERA };
  /** 正要翻过去的那一面（从按下按钮到转稳）；没在翻是 null。 */
  private turningTo: FormId | null = null;
  /** 按下翻面、还在等那一面搭好的那一刻；上一次没翻过去的那一刻（控制台按钮旁边的小字，见 side-note.ts）。 */
  private flipAskedAt: number | null = null;
  private flipFailedAt: number | null = null;
  /** 每一面的图落地了几张、一共几张（网页版头一回翻要先下载）。 */
  private readonly loading = new Map<FormId, { done: number; total: number }>();
  /** 这次打开以后，他已经冲你“嘘”过了（头一回被翻过来撞见）。 */
  private hushed = false;
  /** 世界 → 窗口 CSS 像素（命中测试、光标换算都用它）。 */
  private view: View = { scale: BASE_SCALE, ox: 0, oy: 0, dpr: 1, width: 0, height: 0 };
  /** 画布在窗口里的位置（设备像素）。 */
  private canvasRect: PixelRect = { x: 0, y: 0, w: 0, h: 0 };
  private readonly follow = new FollowRect();
  /** 调试镜头（`focus()`）：画布铺满窗口，按这个视图渲染。 */
  private focusView: View | null = null;
  private stageFrac = 1;
  private readonly sprites = new SpriteStore();
  /** 朝着你的这一面。 */
  private session!: Session;
  /** 搭好的几面：第一次要用到时才搭，之后一直留着。 */
  private readonly sessions = new Map<FormId, Promise<Session>>();
  private params = new URLSearchParams();
  private seed = 1;
  private compositor!: Compositor;
  private shell!: WindowShell;
  private passthrough: PassthroughController | null = null;
  private panel: ControlPanel | null = null;
  /** 控制台现在开在哪儿（翻面以后尽量不挪，见 {@link placePanel}）。 */
  private panelAt: PanelPlacement | null = null;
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

  // 朝着你的这一面台上的人和东西（换一面，它们一起换）。
  private get form(): Form {
    return this.session.form;
  }
  private get stage(): Stage {
    return this.session.stage;
  }
  /** 主角的身体。 */
  private get motor(): CharacterMotor {
    return this.session.motor;
  }
  private get effects(): Effects {
    return this.session.effects;
  }
  private get brain(): Brain {
    return this.session.brain;
  }
  private get director(): Director {
    return this.session.director;
  }

  async start(): Promise<void> {
    const params = new URLSearchParams(location.search);
    const tauri = isTauri();
    if (!tauri) document.body.classList.add("browser-preview");
    this.params = params;
    this.zoom = Number(params.get("zoom") ?? "1") || 1;
    this.debug = params.has("debug");
    // 每次打开都是新的一天：进什么石头、先来哪位客人都不一样。`?seed=数字` 固定下来，能一模一样地重来一遍。
    this.seed = Number(params.get("seed")) || Math.floor(Math.random() * 0x7fffffff) + 1;

    this.card = document.createElement("div");
    this.card.className = "card";
    this.canvas = document.createElement("canvas");
    this.canvas.className = "stage";
    this.card.appendChild(this.canvas);
    this.host.appendChild(this.card);

    // 上次停在哪一面、摆在屏幕哪儿，就从哪儿接着来。
    const first = firstForm(params.get("form"), localStorage.getItem(FORM_KEY));
    this.stageFrac = clamp(Number(localStorage.getItem(stageKey(first)) ?? "1") || 0, 0, 1);
    if (tauri) {
      // 先把窗口铺满工作区再开始画（窗口透明、还没画东西，所以看不到跳变）。
      await this.fitWorkArea();
      window.setInterval(() => void this.fitWorkArea(), REFIT_MS);
    }
    const shared = this.sprites.loadAll(SHARED_SPRITES);
    this.session = await this.raise(first);
    await shared;
    this.resize();
    window.addEventListener("resize", () => this.resize());
    document.title = FORMS[first].title;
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
    this.buildPanel();
    if (import.meta.env.DEV || params.has("dev")) this.showPanel(null);

    if (import.meta.env.DEV) (window as unknown as { __living: LivingApp }).__living = this;

    this.last = performance.now();
    this.pace.since = this.last;
    this.schedule();
  }

  // ------------------------------------------------------------------
  // 两面
  // ------------------------------------------------------------------

  /** 要用到哪一面就搭哪一面：贴图加载好，场景摆好，人坐好。搭过的一直留着。 */
  private raise(id: FormId): Promise<Session> {
    let session = this.sessions.get(id);
    if (!session) {
      session = this.build(id);
      this.sessions.set(id, session);
    }
    return session;
  }

  private async build(id: FormId): Promise<Session> {
    const { params, seed, sprites } = this;
    const form = FORMS[id].make(seed, params);
    const { stage } = form;
    await sprites.loadAll(form.sprites, (done, total) => this.loading.set(id, { done, total }));
    stage.attachSprites(sprites);
    stage.screen = this.screenOf(this.viewFor(stage), stage);
    // `?novisits` 关掉来访，`?still` 让他别自己动。
    const session = new Session(form, seed, params.has("novisits") ? "off" : localStorage.getItem(paceKey(id)));
    session.brain.autonomy = !params.has("still");
    session.brain.onForceRelease = () => this.forceReleasePointer();
    return session;
  }

  /**
   * 翻到另一面（控制台最底下那一行）：整块布景像一张卡片绕竖轴转过去，转到侧面、看不见的那一下换成另一面。
   * 这一面就停在这一刻，翻回来接着演。
   */
  async flip(id: FormId): Promise<void> {
    if (this.turningTo !== null || id === this.form.id) return;
    this.turningTo = id;
    this.flipAskedAt = performance.now();
    this.flipFailedAt = null;
    try {
      const next = await this.raise(id);
      this.flipAskedAt = null;
      this.dropPointer();
      // 往哪边翻过去，就从哪边翻回来。竖轴立在两面正中，底边钉在任务栏上沿：转的时候地面不动。
      const way = FORM_IDS.indexOf(id) > FORM_IDS.indexOf(this.form.id) ? 1 : -1;
      const middle = (session: Session): number => {
        const { scale, ox } = this.viewFor(session.stage);
        const { x0, x1 } = session.stage.frame;
        return ((x0 + x1) / 2) * scale + ox;
      };
      this.pivot.x = (middle(this.session) + middle(next)) / 2;
      this.pivot.y = this.view.height - 1;
      this.standBack();
      this.turntable.turn(way, {
        edge: () => this.show(next),
        square: () => {
          if (this.session.arrive(way, !this.hushed)) this.hushed = true;
        },
      });
      this.wake();
    } catch (error) {
      console.error("[living] the other side failed to load", error);
      this.sessions.delete(id);
      this.turningTo = null;
      this.flipAskedAt = null;
      this.flipFailedAt = performance.now();
    }
  }

  /** 换上另一面（转到侧面、什么都看不见的那一下）。人调过的那些——自己忙不忙、画风、快慢、摆在屏幕哪儿——都跟着过去。 */
  private show(next: Session): void {
    const { autonomy } = this.brain;
    const cursor = this.cursor && { x: this.cursor.x * this.view.scale + this.view.ox, y: this.cursor.y * this.view.scale + this.view.oy };
    this.session = next;
    next.brain.autonomy = autonomy;
    this.compositor.stagePainter = next.form.painter;
    this.visual.stagePainter = next.form.painter;
    this.layout();
    this.standBack();
    if (cursor) this.cursor = this.toWorld(cursor.x, cursor.y);

    const { id } = next.form;
    localStorage.setItem(FORM_KEY, id);
    localStorage.setItem(stageKey(id), this.stageFrac.toFixed(4));
    document.title = FORMS[id].title;
    // 网址里点了名的跟着改：刷新以后还是这一面。
    if (this.params.has("form")) {
      this.params.set("form", id);
      history.replaceState(history.state, "", `${location.pathname}?${this.params}${location.hash}`);
    }

    const open = this.panel?.visible ?? false;
    this.buildPanel();
    if (open) this.showPanel(this.panelAt);
  }

  /** 镜头离布景多远：台上的人离竖轴越远（来访的刚走进画面），就退得越后。 */
  private standBack(): void {
    const { scale, ox } = this.view;
    const { x0, x1 } = this.compositor.contentBounds(this.frameState());
    const reach = Math.max(this.pivot.x - (x0 * scale + ox), x1 * scale + ox - this.pivot.x);
    this.pivot.camera = Math.max(TURN_CAMERA, TURN_ROOM * reach);
  }

  /** 翻面的一拍：转过一点，把角度交给 CSS；转稳了就撤掉。 */
  private turn(dt: number): void {
    this.turntable.step(dt);
    const { style } = this.card;
    if (!this.turntable.turning) {
      style.transform = "";
      this.turningTo = null;
      return;
    }
    const { x, y, camera } = this.pivot;
    style.transformOrigin = `${x}px ${y}px`;
    style.transform = `perspective(${camera}px) rotateY(${this.turntable.angle}deg)`;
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
    if (this.turntable.turning) this.turn(real);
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
    // 翻面时画面本身可以不重画，转动要跟着显示器刷新走。
    this.live = decision.live || this.turntable.turning;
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
    return this.session.frame(this.time, debug);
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
    this.session.step(dt, { cursor: this.cursor, cursorIdle, cursorSpeed: this.cursorSpeed, overHead });
  }

  // ------------------------------------------------------------------
  // 视图与坐标
  // ------------------------------------------------------------------

  /** 窗口（= 屏幕工作区）尺寸变化。 */
  private resize(): void {
    this.layout();
    if (this.panel?.visible) this.placePanelAt(null);
  }

  /** 按窗口大小、这一面的场景重算视图，画布重新铺。 */
  private layout(): void {
    this.view = this.viewFor(this.stage);
    const { width, height, dpr } = this.view;
    this.follow.reset();
    this.canvasRect = { x: -1, y: -1, w: 0, h: 0 };
    if (this.focusView) this.focusView = { ...this.focusView, dpr, width, height };
    this.applyScreen();
  }

  /** 场景在这个窗口里怎么摆：立在底边上，大小与原来小窗里一致；屏幕太小时才缩小到放得下。 */
  private viewFor(stage: Stage): View {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    const { frame } = stage;
    const span = frame.x1 - frame.x0;
    const fit = Math.min((width - 2 * STAGE_MARGIN) / span, height / frame.fitHeight);
    const scale = Math.max(0.5, Math.min(BASE_SCALE * this.zoom, fit));
    const free = Math.max(0, width - 2 * STAGE_MARGIN - span * scale);
    // 前排地面（摊位的桌腿着地处）贴着窗口底边：在 Tauri 里就是任务栏上沿。
    return { scale, ox: STAGE_MARGIN + this.stageFrac * free - frame.x0 * scale, oy: height - 1 - frame.floor * scale, dpr, width, height };
  }

  /** 窗口可见范围在世界里的位置（活动范围、空中的墙、天花板、屏幕地面）。 */
  private screenOf(v: View, stage: Stage): ScreenBounds {
    return { left: -v.ox / v.scale, right: (v.width - v.ox) / v.scale, top: -v.oy / v.scale, floor: stage.frame.floor };
  }

  private applyScreen(): void {
    this.stage.screen = this.screenOf(this.view, this.stage);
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
    // 正在翻面：谁也点不中。
    if (this.turntable.turning) return false;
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
      if (event.button !== 0 || this.turntable.turning) return;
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
      if (this.pointer?.id === event.pointerId) this.endPointer(cancelled ? null : { x: event.clientX, y: event.clientY }, event.timeStamp);
    };
    host.addEventListener("pointerup", (event) => finish(event, false));
    host.addEventListener("pointercancel", (event) => finish(event, true));
    // 指针捕获意外丢失（切窗口、系统弹窗等）也要结束拖拽：否则拖拽锁一直开着，全屏窗口会挡住整个桌面的点击。
    // 正常松手时 pointerup 先到并已清空 this.pointer，这里什么也不做。
    host.addEventListener("lostpointercapture", (event) => finish(event, true));
  }

  /** 松手。`at`：在窗口哪儿松开的；null 是被打断的（不算点击，拖着的照样放下）。 */
  private endPointer(at: Vec2 | null, now: number): void {
    const { pointer } = this;
    if (!pointer) return;
    this.pointer = null;
    this.passthrough?.setDragging(false);
    if (pointer.target === "stage") {
      if (!pointer.dragging && at && pointer.onPanelEntry && this.panelTaps.tap(now / 1000)) this.togglePanel();
      if (pointer.dragging) {
        localStorage.setItem(stageKey(this.form.id), this.stageFrac.toFixed(4));
        // 松手：场景停下，人往前一冲。
        if (this.stage.carriesHost(this.motor)) this.motor.kick("lean", clamp(pointer.stageVel * 0.006, -2.4, 2.4));
      }
      return;
    }
    const { visitor } = pointer;
    if (pointer.dragging) {
      if (visitor) this.director.released(visitor);
      else this.brain.released();
      return;
    }
    if (!at) return;
    const world = this.toWorld(at.x, at.y);
    if (visitor) this.director.poke(visitor, world);
    else this.brain.poke(world);
  }

  /** 要翻面了：正按着、拎着、拖着的都放下。 */
  private dropPointer(): void {
    const id = this.pointer?.id;
    if (id === undefined) return;
    this.endPointer(null, performance.now());
    this.releaseCapture(id);
  }

  /** 巨石撞框冲击波强行震脱鼠标拖拽，并同步解除穿透锁定。 */
  private forceReleasePointer(): void {
    const pointer = this.pointer;
    if (!pointer || pointer.target !== "actor") return;
    this.pointer = null;
    this.passthrough?.setDragging(false);
    this.releaseCapture(pointer.id);
  }

  private releaseCapture(id: number): void {
    try {
      this.host.releasePointerCapture(id);
    } catch {
      // 无头测试或浏览器已释放捕获时忽略。
    }
  }

  // ------------------------------------------------------------------
  // 控制台
  // ------------------------------------------------------------------

  /** 按朝着你的这一面搭控制台（先关着）；翻面以后重搭一次。 */
  private buildPanel(): void {
    const root = document.querySelector<HTMLElement>("#living-dev");
    if (root && !this.params.has("nodev")) this.panel = new ControlPanel(root, this.panelHooks());
  }

  private panelHooks(): PanelHooks {
    const { session } = this;
    const { form, brain, director, visiting } = session;
    return {
      ...form.panel(brain),
      sides: {
        list: FORM_IDS.map((id) => FORMS[id]),
        current: () => this.turningTo ?? this.form.id,
        turnTo: (id) => void this.flip(id as FormId),
        note: () =>
          flipNote(
            { askedAt: this.flipAskedAt, progress: (this.turningTo && this.loading.get(this.turningTo)) ?? null, failedAt: this.flipFailedAt },
            performance.now(),
          ),
      },
      onExpression: (id) => {
        brain.runner.cancel();
        session.motor.clearOverrides();
        session.motor.setExpression(id);
      },
      onAction: (name) => brain.perform(name),
      visit: (name) => director.stageVisit(name),
      visiting: {
        paces: visiting.paces.map((p) => [p.id, p.label] as const),
        // 换一档就记住，下次打开还是这一档。
        pace: { get: () => session.visitPace, set: (id) => void (session.setVisitPace(id) && localStorage.setItem(paceKey(form.id), id)) },
        menu: visiting.menu,
        whyNot: visiting.whyNot,
      },
      autonomy: { label: "自己忙", get: () => brain.autonomy, set: (v) => (brain.autonomy = v) },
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
    };
  }

  private togglePanel(): void {
    if (this.panel?.visible) this.panel.hide();
    else this.showPanel(null);
  }

  /** 打开控制台。人多半会想翻面看看：另一面趁这会儿先搭好，按下去就转。`was` 见 {@link placePanel}。 */
  private showPanel(was: PanelPlacement | null): void {
    if (!this.panel) return;
    this.placePanelAt(was);
    this.panel.show();
    for (const id of FORM_IDS) void this.raise(id).catch(() => this.sessions.delete(id));
  }

  private placePanelAt(was: PanelPlacement | null): void {
    this.panelAt = placePanel(this.view, this.stage.frame, was);
    this.panel?.place(this.panelAt);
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
