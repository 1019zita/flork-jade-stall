import { describe, expect, it } from "vitest";
import { Brain, type Senses } from "../../src/living/behavior/brain";
import { StallRoutine } from "../../src/living/behavior/stall-routine";
import { StallAntics } from "../../src/living/behavior/stall-antics";
import { Actor } from "../../src/living/cast/actor";
import { Director } from "../../src/living/cast/director";
import { buyerVisit } from "../../src/living/cast/stall-visits";
import { Rng } from "../../src/living/core/random";
import type { ProductKind } from "../../src/living/jade/catalog";
import type { JadePiece } from "../../src/living/jade/piece";
import { actorContext } from "../../src/living/motion/action-library";
import type { StallContext } from "../../src/living/motion/jade-actions";
import { CharacterMotor } from "../../src/living/motion/motor";
import { GROUND_OFFSET } from "../../src/living/rig/flork-model";
import { Effects } from "../../src/living/scene/effects";
import { FRONT_FLOOR_Y, LAYOUT, StallScene, dealSpots } from "../../src/living/scene/stall-scene";

const DT = 1 / 120;
/** 1920×1032 工作区、摊位在右下角时的可见世界（与 living-app 的换算一致）。 */
const SCREEN = { left: -441.8, right: 296.6, top: -161.3, floor: FRONT_FLOOR_Y };
/** 摊位在屏幕上的左右边（世界坐标）、拖摊位时留在屏幕里的边距（与应用的 STAGE_MARGIN 一致）。 */
const STALL_LEFT = 22;
const STALL_RIGHT = 292;
const STAGE_MARGIN = 12 / 2.6;
/** 同一块屏幕、摊位贴着屏幕左边：左头外面没地方站，买主只能从右边来。 */
const STALL_AT_LEFT = { ...SCREEN, left: STALL_LEFT - STAGE_MARGIN, right: STALL_LEFT - STAGE_MARGIN + (SCREEN.right - SCREEN.left) };
/** 摊位两头：从左边来（摊位在屏幕右下角）、从右边来（摊位贴着屏幕左边）。 */
const ENDS = [
  { side: "left", end: -1 as const, screen: SCREEN },
  { side: "right", end: 1 as const, screen: STALL_AT_LEFT },
];
const QUIET: Senses = { cursor: null, cursorIdle: 99, cursorSpeed: 0, overHead: false };

/** 无渲染的完整世界：主角（大脑 + 摊位营业）+ 导演（买主来访），与应用同一步进顺序。 */
function makeWorld(seed = 5, screen = SCREEN) {
  const scene = new StallScene(seed);
  scene.screen = { ...screen };
  const motor = new CharacterMotor(scene.environment(), { x: LAYOUT.homeX, y: LAYOUT.floorY - GROUND_OFFSET }, { facing: -1, seed });
  motor.seatAt(scene.seat());
  const rng = new Rng(seed);
  const effects = new Effects(rng);
  const ctx: StallContext = actorContext(new Actor("host", motor), scene, effects, rng);
  const brain = new Brain(ctx, new StallRoutine(ctx), (host) => new StallAntics(ctx, host));
  const director = new Director(ctx, brain, [buyerVisit(scene)], seed * 7919 + 13);
  motor.events.landed = (impact) => brain.landed(impact);
  let senses: Senses = QUIET;
  /** 每步检查：拿着东西的只能是台上的人（主角或还在场的来人）。 */
  const check = (): void => {
    for (const prop of scene.allProps()) {
      const h = prop.holder;
      if (!h || h.motor === motor) continue;
      if (!director.visitors.some((v) => v.motor === h.motor)) throw new Error(`${prop.spec.id} is held by someone who left`);
    }
  };
  const step = (seconds: number): void => {
    for (let t = 0; t < seconds - 1e-9; t += DT) {
      brain.update(DT, senses);
      director.update(DT);
      ctx.actor.step(DT);
      for (const visitor of director.visitors) visitor.step(DT);
      scene.update(DT, motor);
      effects.update(DT, scene.bounds());
      check();
    }
  };
  /** 和应用的拖摊位一样：世界整体平移，走在屏幕地面上的人、被扔出家的主角留在屏幕原地。 */
  const dragStall = (dWorld: number): void => {
    const s = scene.screen!;
    scene.screen = { ...s, left: s.left - dWorld, right: s.right - dWorld };
    effects.shiftX(-dWorld);
    director.shiftX(-dWorld);
    if (!scene.carriesHost(motor)) motor.shiftX(-dWorld);
  };
  return {
    scene,
    motor,
    ctx,
    brain,
    director,
    step,
    dragStall,
    setSenses: (s: Senses) => (senses = s),
  };
}

type World = ReturnType<typeof makeWorld>;

/**
 * 直接摆出“成品上托盘展示”的样子（不必把整单做一遍）：托盘摆到展示位，成品坐在托盘上，营业停在 shown。
 */
function showProduct(w: World, kind: ProductKind = "waterdrop"): JadePiece {
  const { scene } = w;
  const stone = scene.stone!;
  const product = stone.carveProduct(kind);
  product.product!.frosted = 0;
  scene.removePiece(stone);
  scene.addPiece(product);
  const tray = scene.props.tray;
  tray.stowed = false;
  tray.teleport({ ...LAYOUT.trayShow });
  product.teleport(product.restFor(tray.point("seat"), 0));
  product.seated = { on: tray, at: { ...tray.spec.points.seat! } };
  scene.work.stage = "shown";
  scene.work.product = product;
  scene.work.shownAt = scene.time;
  return product;
}

/** 推进直到条件成立（或超时）；返回用时。 */
function stepUntil(w: World, done: () => boolean, limit: number): number {
  let t = 0;
  while (!done() && t < limit) {
    w.step(0.1);
    t += 0.1;
  }
  return t;
}

describe("visitors: the buyer scene at the stall", () => {
  it.each(ENDS)("a buyer walks in from the open side ($side), takes the product from the host's hand and carries it off; the stall restocks", ({ end, screen }) => {
    const w = makeWorld(5, screen);
    const product = showProduct(w);
    w.step(0.5);
    expect(w.director.stageVisit("buyer")).toBe(true);
    const buyer = w.director.visitors[0];
    // 只有一头有地方站：买主从那一边的屏幕外面进来，站在摊位那一头外面。
    if (end < 0) expect(buyer.motor.root.x).toBeLessThan(screen.left);
    else expect(buyer.motor.root.x).toBeGreaterThan(screen.right);
    expect(w.scene.work.deal?.end).toBe(end);

    let served = false;
    let handedOver = false;
    let t = 0;
    while (w.director.busy && t < 120) {
      w.step(0.05);
      t += 0.05;
      if (w.brain.state === "serve") served = true;
      if (product.heldBy(buyer.motor)) {
        if (!handedOver) {
          // 接手的那一刻：老板站在摊位靠他那一头、面朝着他，买主站在他的位置上、面朝摊子。
          expect(Math.abs(w.motor.root.x - dealSpots(end).counterX)).toBeLessThan(4);
          expect(Math.abs(buyer.motor.root.x - dealSpots(end).buyerX)).toBeLessThan(4);
          expect(w.motor.facing).toBe(end);
          expect(buyer.motor.facing).toBe(-end);
        }
        handedOver = true;
      }
    }
    expect(served, "the host came over to serve").toBe(true);
    expect(handedOver, "the product changed hands").toBe(true);
    expect(w.director.busy, "the buyer left").toBe(false);
    expect(w.director.overstays).toBe(0);
    expect(t).toBeLessThan(80);
    expect(product.gone, "the sold product left with the buyer").toBe(true);
    expect(w.scene.pieces.includes(product)).toBe(false);
    expect(w.scene.work.deal).toBeNull();

    // 卖掉了：老板收摊、进下一块原石。
    stepUntil(w, () => w.scene.work.stage === "raw" && w.brain.state !== "restock", 90);
    expect(w.scene.work.stage).toBe("raw");
    expect(w.scene.props.tray.stowed).toBe(true);
    expect(w.scene.pieces.filter((p) => !p.gone).map((p) => p.form)).toEqual(["raw"]);
  }, 30_000);

  it.each(ENDS)("the product never jumps or flips when it changes hands ($side)", ({ screen }) => {
    const w = makeWorld(9, screen);
    const product = showProduct(w, "leaf");
    w.step(0.5);
    expect(w.director.stageVisit("buyer")).toBe(true);
    const buyer = w.director.visitors[0];
    let handed = false;
    let t = 0;
    while (w.director.busy && t < 90) {
      const wasHost = product.heldBy(w.motor);
      // 成品自己身上的点（握点会换成接手那只手底下的点，所以看中心和顶点）。
      const snap = { center: product.point("center"), top: product.point("top"), fx: product.fx };
      w.step(DT);
      t += DT;
      if (wasHost && product.heldBy(buyer.motor)) {
        handed = true;
        // 接手那一帧前后：成品在画面上的位置、镜像都连续（两只手这一帧各自还在动，留一点余量）。
        const center = product.point("center");
        const top = product.point("top");
        expect(Math.hypot(center.x - snap.center.x, center.y - snap.center.y)).toBeLessThan(1);
        expect(Math.hypot(top.x - snap.top.x, top.y - snap.top.y)).toBeLessThan(1);
        expect(Math.sign(product.fx)).toBe(Math.sign(snap.fx));
        expect(Math.abs(product.fx - snap.fx)).toBeLessThan(0.1);
      }
    }
    expect(handed, "the product was handed over").toBe(true);
  }, 30_000);

  it("called by name, the buyer is served even while the host's own business is switched off", () => {
    const w = makeWorld(5);
    const product = showProduct(w);
    w.step(0.5);
    // 控制台关掉“自己忙”再点“买主来了”：点名叫来的照演，不让买主干等。
    w.brain.autonomy = false;
    expect(w.director.stageVisit("buyer")).toBe(true);
    expect(stepUntil(w, () => !w.director.busy, 120)).toBeLessThan(80);
    expect(product.gone, "sold").toBe(true);
  }, 30_000);

  it("with no room on either side (the old stall window) nobody comes", () => {
    const w = makeWorld(5);
    w.scene.screen = null;
    showProduct(w);
    expect(w.director.stageVisit("buyer")).toBe(false);
    w.step(40);
    expect(w.director.visitors.length).toBe(0);
  }, 30_000);
});

// ---------------------------------------------------------------------------
// 随机打断：戳、拎起来甩出去、摸头、拖摊位（拖到买主那头没地方站）、震飞、开发面板换料、关自主
// ---------------------------------------------------------------------------

const KINDS: readonly ProductKind[] = ["waterdrop", "leaf", "bangle_round", "safety_buckle", "cabochon", "pixiu"];

/** 正在进行的一次打断（拎着甩、摸头、拖摊位、关自主都要持续一会儿）。 */
interface Ongoing {
  until: number;
  tick(t: number): void;
  end(): void;
}

/** 摊位在屏幕上能拖到的范围：整个摊位留在屏幕里（与应用的 STAGE_MARGIN 一致）。 */
function stallDragRoom(w: World): { min: number; max: number } {
  const s = w.scene.screen!;
  // dragStall(d) 让屏幕左右边各减 d：摊位左缘要在 left + margin 右边，右缘要在 right - margin 左边。
  return { min: s.left + STAGE_MARGIN - STALL_LEFT, max: s.right - STAGE_MARGIN - STALL_RIGHT };
}

/**
 * 第几次试用哪块屏幕（同样 1920 宽）：摊位在右下角（宽屏买主走得远；窄一点的摊位左边只有一小块地方）——买主从左边来；
 * 摊位贴着屏幕左边——从右边来；摊位在中间——两头都有地方，随便哪头。
 */
function screenFor(trial: number, rng: Rng): typeof SCREEN {
  const width = SCREEN.right - SCREEN.left;
  const at = (left: number): typeof SCREEN => ({ ...SCREEN, left, right: left + width });
  switch (trial % 4) {
    case 0:
      return SCREEN;
    case 1:
      return { ...SCREEN, left: rng.range(-200, -110) };
    case 2:
      return at(rng.range(-60, STALL_AT_LEFT.left));
    default:
      return at(rng.range(-360, -90));
  }
}

/** 每批至少试这么多次、打断这么多次（四批合起来上千次）。 */
const TRIALS = 30;
const INTERRUPTIONS = 260;

function interrupt(w: World, rng: Rng, now: number): Ongoing | null {
  const { motor, brain, scene } = w;
  const head = (): { x: number; y: number } => motor.geometry.head.center;
  const onGround = motor.mode === "ground";
  const kind = rng.weighted(["poke", "grab", "pet", "drag", "dragFar", "knock", "restock", "still"] as const, (k) => {
    if (k === "poke") return onGround ? 3 : 0;
    if (k === "knock") return onGround && !scene.spinRecovery ? 0.6 : 0;
    if (k === "restock") return onGround ? 0.35 : 0;
    if (k === "grab") return 2.4;
    if (k === "pet") return onGround ? 1.2 : 0;
    if (k === "drag" || k === "dragFar") return 1.6;
    return 0.7;
  });
  switch (kind) {
    case "poke":
      brain.poke(head());
      return null;
    case "knock": {
      // 和彩蛋巨石的冲击一样：震飞，落地后走震飞恢复。
      const dir = rng.chance(0.5) ? 1 : -1;
      scene.spinRecovery = { phase: "air", age: 0 };
      motor.knockLoose({ x: dir * 220, y: -350 }, -dir * 6.5);
      motor.setExpression("shocked");
      return null;
    }
    case "restock":
      brain.perform("jadeRestock");
      return null;
    case "grab": {
      const from = motor.geometry.head.top;
      brain.grabbed(from);
      const s = scene.screen!;
      const to = { x: rng.range(s.left + 30, s.right - 30), y: rng.range(s.top + 60, s.floor - 30) };
      const start = now;
      const span = rng.range(0.25, 1.4);
      return {
        until: now + span,
        tick: (t) => {
          const k = Math.min(1, (t - start) / span);
          motor.dragTo({ x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k });
        },
        end: () => brain.released(),
      };
    }
    case "pet": {
      let phase = 0;
      return {
        until: now + rng.range(1, 3.5),
        tick: () => {
          phase += 1;
          const h = head();
          w.setSenses({ cursor: { x: h.x + (phase % 2 === 0 ? 6 : -6), y: h.y - 8 }, cursorIdle: 0, cursorSpeed: 90, overHead: true });
        },
        end: () => w.setSenses(QUIET),
      };
    }
    case "drag":
    case "dragFar": {
      const room = stallDragRoom(w);
      const total = kind === "drag" ? rng.range(-90, 90) : rng.chance(0.5) ? room.min : room.max;
      const goal = Math.max(room.min, Math.min(room.max, total));
      const span = rng.range(0.2, 1.2);
      let moved = 0;
      const start = now;
      return {
        until: now + span,
        tick: (t) => {
          const want = goal * Math.min(1, (t - start) / span);
          w.dragStall(want - moved);
          moved = want;
        },
        end: () => {
          w.dragStall(goal - moved);
          moved = goal;
        },
      };
    }
    case "still":
      brain.autonomy = false;
      return { until: now + rng.range(2, 9), tick: () => undefined, end: () => (brain.autonomy = true) };
    default:
      return null;
  }
}

describe("visitors survive random interruptions", () => {
  it.each([0, 1, 2, 3])("batch %i: every buyer leaves in time and the product ends up sold, back on the tray, or restocked", (batch) => {
    let interruptions = 0;
    const outcomes = { sold: 0, back: 0, restocked: 0 };
    const sides = { left: 0, right: 0 };
    // 试满 TRIALS 次；打断还不够 INTERRUPTIONS 次就接着试（上限防止死循环）。
    for (let trial = 0; trial < TRIALS || (interruptions < INTERRUPTIONS && trial < TRIALS * 2); trial += 1) {
      const seed = 4000 + batch * 100 + trial;
      const rng = new Rng(seed * 2654435761);
      const w = makeWorld(seed, screenFor(trial, rng));
      const product = showProduct(w, KINDS[trial % KINDS.length]);
      w.step(rng.range(0.1, 2));
      expect(w.director.stageVisit("buyer"), `trial ${seed}: the buyer comes`).toBe(true);
      const buyer = w.director.visitors[0];
      sides[w.scene.work.deal!.end < 0 ? "left" : "right"] += 1;
      let took = false;
      let t = 0;
      let next = rng.range(0.2, 3);
      let ongoing: Ongoing | null = null;
      while (w.director.busy && t < 140) {
        w.step(0.05);
        t += 0.05;
        if (product.heldBy(buyer.motor)) took = true;
        if (ongoing) {
          if (t < ongoing.until) {
            ongoing.tick(t);
            continue;
          }
          ongoing.end();
          ongoing = null;
          next = t + rng.range(0.2, 3);
        } else if (t >= next) {
          interruptions += 1;
          ongoing = interrupt(w, rng, t);
          if (!ongoing) next = t + rng.range(0.2, 3);
        }
      }
      const where = `trial ${seed} (t=${t.toFixed(1)}, host ${w.brain.state})`;
      expect(w.director.busy, `${where}: the buyer left`).toBe(false);
      expect(t, where).toBeLessThan(140);
      expect(w.director.overstays, where).toBe(0);
      // 收尾：放下手里的事，等主角落地、把手里的事做完。
      if (ongoing) ongoing.end();
      w.brain.autonomy = true;
      w.setSenses(QUIET);
      stepUntil(w, () => w.motor.mode === "ground" && w.brain.state !== "serve", 15);
      // 没有谁拿着离场的人的东西（每步都查过）；买卖记录清掉了；主角不会卡在招呼里。
      expect(w.scene.work.deal, where).toBeNull();
      expect(w.brain.state, where).not.toBe("serve");
      // 成品要么卖掉（买主拿走了）、要么回到托盘上（或在老板手里正往回放）、要么换料时收走了。
      const tray = w.scene.props.tray;
      const fine = product.gone || product.heldBy(w.motor) || product.seated?.on === tray;
      expect(fine, `${where}: product ${product.held ? "held" : "loose"} at ${product.pos.x.toFixed(1)},${product.pos.y.toFixed(1)}`).toBe(true);
      if (took) {
        expect(product.gone, `${where}: what the buyer took left with him`).toBe(true);
        outcomes.sold += 1;
      } else if (product.gone) {
        outcomes.restocked += 1;
      } else {
        outcomes.back += 1;
      }
    }
    // 打断够多，两头都来过买主，几种结局都出现过（不是每次都卖掉、也不是每次都黄了）。
    expect(interruptions).toBeGreaterThanOrEqual(INTERRUPTIONS);
    expect(sides.left).toBeGreaterThan(0);
    expect(sides.right).toBeGreaterThan(0);
    expect(outcomes.sold).toBeGreaterThan(0);
    expect(outcomes.back + outcomes.restocked).toBeGreaterThan(0);
    console.log(`batch ${batch}: ${interruptions} interruptions, buyers ${JSON.stringify(sides)}, outcomes ${JSON.stringify(outcomes)}`);
  }, 240_000);
});
