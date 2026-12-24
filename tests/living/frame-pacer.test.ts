import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_PACER, EPSILON_MAX, EPSILON_MIN, FramePacer, pacingEpsilon, type PacerSample } from "../../src/living/app/frame-pacer";
import { Brain } from "../../src/living/behavior/brain";
import { StallRoutine } from "../../src/living/behavior/stall-routine";
import { StallAntics } from "../../src/living/behavior/stall-antics";
import { Rng } from "../../src/living/core/random";
import type { ResultId } from "../../src/living/jade/catalog";
import { ActionRunner } from "../../src/living/motion/actions";
import { Actor } from "../../src/living/cast/actor";
import { actorContext } from "../../src/living/motion/action-library";
import { businessScript, nextBusinessStep, type StallContext } from "../../src/living/motion/jade-actions";
import { CharacterMotor } from "../../src/living/motion/motor";
import { SLEEP_FPS, TYPE_FPS } from "../../src/living/motion/office-actions";
import { Compositor, type Frame, type View } from "../../src/living/render/compositor";
import { SpriteStore, type Sprite } from "../../src/living/render/images";
import { OfficePainter } from "../../src/living/render/office-painter";
import { StallPainter } from "../../src/living/render/stall-painter";
import { VisualSampler } from "../../src/living/render/visual-signature";
import { GROUND_OFFSET } from "../../src/living/rig/flork-model";
import { LIVING_SPRITES } from "../../src/living/scene/assets";
import { Effects } from "../../src/living/scene/effects";
import { LAYOUT, StallScene } from "../../src/living/scene/stall-scene";
import { makeWorld as makeOffice } from "./support/office-world";
import { explainDistance, RecordingCanvas, recordDistance, type FrameRecord } from "./support/recording-canvas";

const DT = 1 / 120;
const BOIL = 0.16;
const BOIL_FPS = 9;

// ---------------------------------------------------------------------------
// 节拍器本身（纯逻辑）
// ---------------------------------------------------------------------------

function sample(now: number, values: number[], extra: Partial<PacerSample> = {}): PacerSample {
  return { now, boilFrame: 0, urgent: null, key: "k", values, count: values.length, epsilon: 0.75, ...extra };
}

describe("frame pacer: present only what the eye can see", () => {
  it("ε follows the line-boil jitter and stays within [0.35, 0.75] px", () => {
    expect(pacingEpsilon(0)).toBe(EPSILON_MIN);
    expect(pacingEpsilon(0.416)).toBeCloseTo(0.75, 2);
    expect(pacingEpsilon(5)).toBe(EPSILON_MAX);
  });

  it("presents the first frame, then nothing while the picture is identical", () => {
    const p = new FramePacer();
    expect(p.decide(sample(0, [1, 2, 3])).reason).toBe("first");
    for (let i = 1; i < 30; i += 1) expect(p.decide(sample(i / 60, [1, 2, 3])).present).toBe(false);
  });

  it("every line-boil frame is presented (the hand-drawn jitter keeps its 9 fps)", () => {
    const p = new FramePacer();
    p.decide(sample(0, [0]));
    const d = p.decide(sample(1 / 60, [0], { boilFrame: 1 }));
    expect(d).toMatchObject({ present: true, reason: "boil" });
  });

  it("a slow drift is presented each time it has moved ε, never later", () => {
    const p = new FramePacer();
    const speed = 6; // px/s：坐着晃腿的量级
    let shown = 0;
    let presents = 0;
    for (let i = 0; i <= 600; i += 1) {
      const t = i / 60;
      const x = speed * t;
      const d = p.decide(sample(t, [x]));
      if (d.present) {
        shown = x;
        presents += 1;
      }
      // 屏幕上的画面与真实状态的偏差永远不超过 ε。
      expect(Math.abs(x - shown)).toBeLessThanOrEqual(0.75 + 1e-9);
      expect(d.live).toBe(false);
    }
    // 10 秒漂移 60 px：大约每 0.75 px 画一次，而不是 600 次。
    expect(presents).toBeGreaterThan(60);
    expect(presents).toBeLessThan(90);
  });

  it("anything faster than fastSpeed is presented every tick and switches to display-synced ticks", () => {
    const p = new FramePacer();
    p.decide(sample(0, [0]));
    for (let i = 1; i <= 30; i += 1) {
      const d = p.decide(sample(i / 60, [i * 0.5])); // 30 px/s
      expect(d.present).toBe(true);
      expect(d.live).toBe(true);
    }
    // 停下之后再保持 liveHold 秒，然后退回省电节拍。
    let t = 30 / 60;
    let liveFor = 0;
    for (let i = 1; i <= 120; i += 1) {
      t += 1 / 60;
      const d = p.decide(sample(t, [15]));
      if (d.live) liveFor += 1 / 60;
    }
    expect(liveFor).toBeGreaterThan(DEFAULT_PACER.liveHold - 0.05);
    expect(liveFor).toBeLessThan(DEFAULT_PACER.liveHold + 0.05);
  });

  it("urgent animation, a structural change and a forced relayout are always presented", () => {
    const p = new FramePacer();
    p.decide(sample(0, [0, 0]));
    expect(p.decide(sample(0.02, [0, 0], { urgent: "mark:zzz" }))).toMatchObject({ present: true, reason: "urgent", live: true });
    expect(p.decide(sample(0.04, [0, 0], { key: "k2" })).reason).toBe("key");
    expect(p.decide(sample(0.06, [0, 0, 0], { key: "k2" })).reason).toBe("key");
    expect(p.decide(sample(0.08, [0, 0, 0], { key: "k2" }), true).reason).toBe("forced");
    p.reset();
    expect(p.decide(sample(0.1, [0, 0, 0], { key: "k2" })).reason).toBe("first");
  });

  it("on a cadence, draws once per cadence frame no matter what moves in between, and never ties itself to the display", () => {
    const p = new FramePacer();
    p.decide(sample(0, [0]));
    const reasons: Array<string | null> = [];
    for (let i = 0; i < 120; i += 1) {
      const now = 0.02 + i / 120;
      // 手在飞快地动，线条在抖，手里的东西也换了：都等下一格。
      const d = p.decide(sample(now, [Math.sin(i) * 40], { boilFrame: Math.floor(now * BOIL_FPS), key: `k${i % 7}`, cadenceFrame: Math.floor(now * 12) }));
      expect(d.live).toBe(false);
      reasons.push(d.reason);
    }
    expect(reasons.filter((r) => r === "cadence")).toHaveLength(13);
    expect(reasons.every((r) => r === null || r === "cadence")).toBe(true);
  });

  it("anything urgent breaks the cadence at once, and the cadence is picked up again afterwards", () => {
    const p = new FramePacer();
    p.decide(sample(0, [0], { cadenceFrame: 0 }));
    expect(p.decide(sample(0.01, [5], { cadenceFrame: 0 })).present).toBe(false);
    // 同一格里被拎起来：立刻逐帧。
    expect(p.decide(sample(0.02, [6], { cadenceFrame: 0, urgent: "held" }))).toMatchObject({ reason: "urgent", live: true });
    expect(p.decide(sample(0.03, [7], { cadenceFrame: 0, urgent: "held" })).reason).toBe("urgent");
    // 放回去接着敲：屏幕上那一格是按急事画的，马上补画一格，之后又按节拍来。
    expect(p.decide(sample(0.04, [8], { cadenceFrame: 0 }))).toMatchObject({ reason: "cadence", live: false });
    expect(p.decide(sample(0.05, [9], { cadenceFrame: 0 })).present).toBe(false);
    // 不敲了（没有节拍了）：动过的东西照常规则补上。
    expect(p.decide(sample(0.06, [10], {})).present).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 真实场景：签名覆盖面 + “跳过的帧与 60 fps 画出来的一样”
// ---------------------------------------------------------------------------

const realGlobals: Record<string, unknown> = {};

beforeAll(() => {
  // 合成器在构造和画玉料贴图时会建离屏画布：换成录制画布（node 环境没有 DOM）。
  const g = globalThis as Record<string, unknown>;
  realGlobals.document = g.document;
  realGlobals.ImageData = g.ImageData;
  g.document = { createElement: () => new RecordingCanvas() };
  g.ImageData = class {
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {}
  };
});

afterAll(() => {
  const g = globalThis as Record<string, unknown>;
  g.document = realGlobals.document;
  g.ImageData = realGlobals.ImageData;
});

/** 道具 PNG（内联成 data URL，只读文件头里的宽高）。 */
const PNGS = import.meta.glob("../../assets/props/*.png", { query: "?inline", import: "default", eager: true }) as Record<string, string>;

function pngSize(url: string): { width: number; height: number } {
  const name = decodeURIComponent(url).split("/").pop() ?? "";
  const entry = Object.entries(PNGS).find(([path]) => path.endsWith(`/${name}`));
  if (!entry) throw new Error(`no png for ${url}`);
  const head = atob(entry[1].split(",")[1].slice(0, 64));
  const u32 = (i: number): number => ((head.charCodeAt(i) << 24) | (head.charCodeAt(i + 1) << 16) | (head.charCodeAt(i + 2) << 8) | head.charCodeAt(i + 3)) >>> 0;
  return { width: u32(16), height: u32(20) };
}

/** 用道具 PNG 的真实尺寸造假贴图（不解码像素：包围盒取整张图）。 */
function fakeSprites(): SpriteStore {
  const store = new SpriteStore();
  const map = (store as unknown as { sprites: Map<string, Sprite> }).sprites;
  for (const [key, url] of Object.entries(LIVING_SPRITES)) {
    const { width, height } = pngSize(String(url));
    const maskWidth = Math.ceil(width / 4);
    const maskHeight = Math.ceil(height / 4);
    map.set(key, {
      url: String(url),
      image: { width, height, tag: key } as unknown as CanvasImageSource,
      width,
      height,
      mask: new Uint8Array(maskWidth * maskHeight).fill(255),
      maskWidth,
      maskHeight,
      bbox: { x0: 0, y0: 0, x1: width, y1: height },
    });
  }
  return store;
}

function makeWorld(seed: number, result?: ResultId) {
  const scene = new StallScene(seed);
  if (result) {
    scene.forced = result;
    scene.clearPieces();
    scene.newStone(LAYOUT.stoneHome);
  }
  const sprites = fakeSprites();
  scene.attachSprites(sprites);
  const motor = new CharacterMotor(scene.environment(), { x: LAYOUT.homeX, y: LAYOUT.floorY - GROUND_OFFSET }, { facing: -1, seed });
  const rng = new Rng(seed);
  const effects = new Effects(rng);
  const ctx: StallContext = actorContext(new Actor("host", motor), scene, effects, rng);
  return { scene, motor, effects, ctx, sprites };
}

const VIEW: View = { scale: 2.6, ox: 60, oy: 60, dpr: 1, width: 1100, height: 700 };

interface PacedRun {
  ticks: number;
  presents: number;
  /** 跳过的拍里，“该画出的画面”与屏幕上留着的画面的最大差（设备像素）。 */
  worst: number;
  worstWhere: string;
  violations: string[];
  byReason: Record<string, number>;
}

/**
 * 以 60 Hz 拍子跑世界：每拍都让合成器画进录制画布（= 60 fps 下这一拍该显示的画面），
 * 节拍器决定的“呈现”才更新屏幕上的画面。跳过的拍里两者必须看不出区别（≤ ε）。
 */
function runPaced(world: ReturnType<typeof makeWorld>, seconds: number, drive: (dt: number) => void, time0 = 0): PacedRun {
  const canvas = new RecordingCanvas();
  canvas.width = VIEW.width;
  canvas.height = VIEW.height;
  const painter = new StallPainter();
  const compositor = new Compositor(canvas as unknown as HTMLCanvasElement, world.sprites, painter);
  const sampler = new VisualSampler(painter);
  const pacer = new FramePacer();
  const out: PacedRun = { ticks: 0, presents: 0, worst: 0, worstWhere: "", violations: [], byReason: {} };
  let shown: FrameRecord | null = null;
  let time = time0;
  // 预热一帧：画布状态（线帽等）会从上一帧带过来，第一帧之后才是稳定状态。
  compositor.render(VIEW, { host: world.ctx.actor, visitors: [], stage: world.scene, effects: world.effects, time, debug: false });
  canvas.context.take();
  for (let tick = 0; tick < seconds * 60; tick += 1) {
    drive(DT);
    drive(DT);
    time += 2 * DT;
    const frame: Frame<StallScene> = { host: world.ctx.actor, visitors: [], stage: world.scene, effects: world.effects, time, debug: false };
    sampler.sample(frame, VIEW, { pointer: false, focus: false, style: "ink", boil: BOIL });
    const epsilon = pacingEpsilon(BOIL * world.motor.geometry.head.scale * VIEW.scale);
    const d = pacer.decide({
      now: time,
      boilFrame: Math.floor(time * BOIL_FPS),
      urgent: sampler.urgent,
      key: sampler.key,
      values: sampler.values,
      count: sampler.count,
      epsilon,
    });
    compositor.render(VIEW, frame);
    const truth = canvas.context.take();
    out.ticks += 1;
    if (d.present || !shown) {
      shown = truth;
      out.presents += 1;
      out.byReason[d.reason ?? "?"] = (out.byReason[d.reason ?? "?"] ?? 0) + 1;
      continue;
    }
    const dist = recordDistance(truth, shown);
    if (dist > out.worst) {
      out.worst = dist;
      out.worstWhere = `t=${time.toFixed(2)} ${explainDistance(truth, shown)}`;
    }
    // 允许 0.05 px 的数值余量（录像里有少量由签名量导出的量，例如线宽）。
    if (dist > epsilon + 0.05 && out.violations.length < 5) out.violations.push(`t=${time.toFixed(2)} ${explainDistance(truth, shown)}`);
  }
  return out;
}

describe("visual signature: what the compositor draws is what the pacer sees", () => {
  it("is stable for an unchanged world and reacts to props, machines, particles and comic marks", () => {
    const world = makeWorld(3);
    const frame = (): Frame<StallScene> => ({ host: world.ctx.actor, visitors: [], stage: world.scene, effects: world.effects, time: 1, debug: false });
    const a = new VisualSampler(new StallPainter());
    const b = new VisualSampler(new StallPainter());
    const ctx = { pointer: false, focus: false, style: "ink", boil: BOIL };
    a.sample(frame(), VIEW, ctx);
    b.sample(frame(), VIEW, ctx);
    expect(b.key).toBe(a.key);
    expect(Array.from(b.values.subarray(0, b.count))).toEqual(Array.from(a.values.subarray(0, a.count)));
    expect(a.urgent).toBeNull();

    // 道具挪 1 个世界单位 = 2.6 个像素。
    const marker = world.scene.props.marker;
    marker.pos = { x: marker.pos.x + 1, y: marker.pos.y };
    b.sample(frame(), VIEW, ctx);
    let m = 0;
    for (let i = 0; i < a.count; i += 1) m = Math.max(m, Math.abs(a.values[i] - b.values[i]));
    expect(m).toBeCloseTo(2.6, 5);

    // 拿起来：层序变了。
    marker.attach(world.motor, "R");
    b.sample(frame(), VIEW, ctx);
    expect(b.key).not.toBe(a.key);
    marker.detach();

    // 机器开着会震动：逐帧。
    world.scene.props.cutter.on = true;
    b.sample(frame(), VIEW, ctx);
    expect(b.urgent).toBe("tool:cutter");
    world.scene.props.cutter.on = false;

    // 粒子：逐帧。
    world.effects.puff({ x: 100, y: 120 }, 1);
    b.sample(frame(), VIEW, ctx);
    expect(b.urgent).toBe("particles");
  });

  it("a comic mark that wobbles with time is urgent; a blush is not", () => {
    const world = makeWorld(4);
    const step = (s: number): void => {
      for (let t = 0; t < s; t += DT) world.ctx.actor.step(DT);
    };
    const sampler = new VisualSampler(new StallPainter());
    const frame = (): Frame<StallScene> => ({ host: world.ctx.actor, visitors: [], stage: world.scene, effects: world.effects, time: 1, debug: false });
    const ctx = { pointer: false, focus: false, style: "ink", boil: BOIL };
    world.motor.setExpression("happy");
    step(1);
    sampler.sample(frame(), VIEW, ctx);
    expect(world.motor.markValues().blush).toBeGreaterThan(0.5);
    expect(sampler.urgent).toBeNull();
    world.motor.setExpression("confused");
    step(1);
    sampler.sample(frame(), VIEW, ctx);
    expect(sampler.urgent).toMatch(/^mark:/);
  });
});

describe("cadence: typing and sleeping are drawn like hand-drawn animation, a few frames a second", () => {
  const ctx = { pointer: false, focus: false, style: "ink", boil: BOIL };

  it("holds only while everyone on stage is on a cadence and nothing needs every frame", () => {
    const w = makeOffice(3, { autonomy: false, screen: true });
    const { host, scene, effects } = w;
    const visual = new VisualSampler(new OfficePainter());
    const other = new Actor("coworker", new CharacterMotor(scene.visitorEnvironment(), { x: 300, y: 160 }, { seed: 9 }));
    const look = (o: { pointer?: boolean; visitors?: Actor[] } = {}): { cadence: number | null; urgent: string | null } => {
      visual.sample({ ...w.frame(), visitors: o.visitors ?? [] }, VIEW, { ...ctx, pointer: o.pointer ?? false });
      return { cadence: visual.cadence, urgent: visual.urgent };
    };
    w.step(1);
    expect(look().cadence).toBeNull();
    w.brain.perform("code");
    w.step(4);
    expect(host.cadence).toBe(TYPE_FPS);
    // 蹦出来的小字、头上的漫画标记自己会动，但慢半拍看不出来，不打断节拍。
    scene.pops.word(new Rng(1), true);
    host.motor.setMark("sweat", 1);
    w.step(0.2);
    expect(look()).toEqual({ cadence: TYPE_FPS, urgent: null });
    // 来了一个人在正常地走，全都照常画；那个人也按节拍动，就取快的那个。
    expect(look({ visitors: [other] }).cadence).toBeNull();
    other.cadence = SLEEP_FPS;
    expect(look({ visitors: [other] }).cadence).toBe(TYPE_FPS);
    // 按下鼠标、飞着粒子：逐帧。
    expect(look({ pointer: true })).toEqual({ cadence: null, urgent: "pointer" });
    effects.puff({ x: 180, y: 120 }, 1);
    expect(look()).toEqual({ cadence: null, urgent: "particles" });
  });

  it.each([
    { name: "code", fps: TYPE_FPS },
    { name: "nap", fps: SLEEP_FPS },
  ])("$name: about $fps frames a second in all, down from 60", ({ name, fps }) => {
    const w = makeOffice(3, { autonomy: false, screen: true });
    w.scene.work.fatigue = 0.8;
    // 一直敲下去：不出 bug、写不完。
    Object.assign(w.scene.work.ticket, { lines: 400, bugs: [] });
    w.brain.perform(name);
    for (let t = 0; w.host.cadence !== fps; t += DT) {
      expect(t).toBeLessThan(20);
      w.step(DT);
    }
    const visual = new VisualSampler(new OfficePainter());
    const pacer = new FramePacer();
    const seconds = 8;
    let time = 100;
    let presents = 0;
    for (let i = 0; i < seconds * 60; i += 1) {
      w.step(2 * DT);
      time += 2 * DT;
      const frame = { ...w.frame(), time };
      visual.sample(frame, VIEW, ctx);
      const { cadence } = visual;
      const d = pacer.decide({
        now: time,
        boilFrame: Math.floor(time * BOIL_FPS),
        urgent: visual.urgent,
        key: visual.key,
        values: visual.values,
        count: visual.count,
        epsilon: 0.75,
        cadenceFrame: cadence === null ? null : Math.floor(time * cadence + 1e-6),
      });
      if (d.present) presents += 1;
    }
    expect(w.host.cadence).toBe(fps);
    expect(presents / seconds).toBeGreaterThan(fps - 0.6);
    expect(presents / seconds).toBeLessThan(fps + 1.5);
  });
});

describe("paced presentation looks the same as 60 fps", () => {
  it("sitting still on the stool: far fewer presents, and every skipped frame is within ε of what 60 fps would show", { timeout: 60_000 }, () => {
    const world = makeWorld(20261213);
    world.motor.seatAt(world.scene.seat());
    const brain = new Brain(world.ctx, new StallRoutine(world.ctx), (host) => new StallAntics(world.ctx, host));
    brain.autonomy = false;
    const drive = (dt: number): void => {
      brain.update(dt, { cursor: null, cursorIdle: 99, cursorSpeed: 0, overHead: false });
      world.ctx.actor.step(dt);
      world.scene.update(dt, world.motor);
      world.effects.update(dt, world.scene.bounds());
    };
    for (let t = 0; t < 1; t += DT) drive(DT);
    // 坐稳后看 20 秒：呼吸、晃腿、眨眼。
    const run = runPaced(world, 20, drive, 1);
    expect(run.violations, run.worstWhere).toEqual([]);
    const pps = run.presents / 20;
    // 60 fps 时是每秒 60 次；坐着时降到 9 次（线条沸腾）出头（实机数据见 docs/HOW-IT-WORKS.md §4）。
    expect(pps).toBeLessThan(25);
    expect(pps).toBeGreaterThanOrEqual(BOIL_FPS - 0.5);
  });

  it("autonomous life from the stool (fidgets, bubbles, getting up for business): skipped frames are within ε", { timeout: 60_000 }, () => {
    const world = makeWorld(7);
    world.motor.seatAt(world.scene.seat());
    const brain = new Brain(world.ctx, new StallRoutine(world.ctx), (host) => new StallAntics(world.ctx, host));
    brain.autonomy = true;
    const drive = (dt: number): void => {
      brain.update(dt, { cursor: null, cursorIdle: 99, cursorSpeed: 0, overHead: false });
      world.ctx.actor.step(dt);
      world.scene.update(dt, world.motor);
      world.effects.update(dt, world.scene.bounds());
    };
    const run = runPaced(world, 60, drive);
    expect(run.violations, run.worstWhere).toEqual([]);
    expect(run.presents).toBeLessThan(run.ticks);
  });

  it("a whole business order (inspect → cut → craft → show → restock): skipped frames are within ε", { timeout: 120_000 }, () => {
    const world = makeWorld(23, "imperial_round");
    const runner = new ActionRunner();
    let pending = true;
    let restocked = false;
    let steps = 0;
    const drive = (dt: number): void => {
      if (!runner.busy && pending) {
        const step = nextBusinessStep(world.ctx, Number.POSITIVE_INFINITY);
        steps += 1;
        if (!step || steps > 40) pending = false;
        else {
          runner.play(step, businessScript(world.ctx, step), 0);
          if (step === "restock") pending = false;
        }
      }
      runner.step(dt);
      world.ctx.actor.step(dt);
      world.scene.update(dt, world.motor);
      world.effects.update(dt, world.scene.bounds());
      if (!pending && !runner.busy) restocked = true;
    };
    let total: PacedRun = { ticks: 0, presents: 0, worst: 0, worstWhere: "", violations: [], byReason: {} };
    let time = 0;
    while (!restocked && time < 600) {
      const run = runPaced(world, 20, drive, time);
      time += 20;
      total = {
        ticks: total.ticks + run.ticks,
        presents: total.presents + run.presents,
        worst: Math.max(total.worst, run.worst),
        worstWhere: run.worst > total.worst ? run.worstWhere : total.worstWhere,
        violations: [...total.violations, ...run.violations].slice(0, 5),
        byReason: total.byReason,
      };
    }
    expect(restocked).toBe(true);
    expect(total.violations, total.worstWhere).toEqual([]);
    // 营业时大部分时间在动：节拍器不该把动作画卡（这里只要求“确实跳过了一些”，比例见 docs/HOW-IT-WORKS.md §4 实测）。
    expect(total.presents).toBeLessThan(total.ticks);
  });
});
