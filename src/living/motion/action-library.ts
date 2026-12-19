import { SPRING, type SpringSpec } from "../core/dynamics";
import { add, type Vec2 } from "../core/math";
import type { Rng } from "../core/random";
import type { Side } from "../rig/flork-model";
import type { Effects } from "../scene/effects";
import { appraise } from "../jade/material";
import type { Prop } from "../scene/props";
import { LAYOUT, type StallScene } from "../scene/stall-scene";
import { until, type Script, type Wait } from "./actions";
import type { ExpressionId } from "./expressions";
import type { Channel, CharacterMotor, HandLayer } from "./motor";

/** 动作脚本能接触到的一切。脚本只“下目标、等条件”，从不逐帧写坐标。 */
export interface ActorContext {
  motor: CharacterMotor;
  scene: StallScene;
  effects: Effects;
  rng: Rng;
}

type Point = Vec2 | (() => Vec2);

const gripOf = (side: Side): Channel => (side === "L" ? "gripL" : "gripR");
const spreadOf = (side: Side): Channel => (side === "L" ? "spreadL" : "spreadR");

// ---------------------------------------------------------------------------
// 原语
// ---------------------------------------------------------------------------

export function* wait(seconds: number): Script {
  yield seconds;
}

/** 手伸向目标，真正到达（距离与速度都足够小）才返回。返回是否到达。 */
export function* reach(
  ctx: ActorContext,
  side: Side,
  target: Point,
  options: { spring?: SpringSpec; tolerance?: number; speed?: number; timeout?: number; layer?: HandLayer } = {},
): Generator<Wait, boolean, number> {
  const pinned = typeof target !== "function";
  const at = typeof target === "function" ? target : () => target;
  ctx.motor.setHandGoal(side, { kind: "world", at, pinned, layer: options.layer }, options.spring ?? SPRING.reach);
  yield null;
  const tolerance = options.tolerance ?? 1.5;
  const speed = options.speed ?? 25;
  return yield* until(() => {
    const e = ctx.motor.handError(side);
    return e.distance < tolerance && e.speed < speed;
  }, options.timeout ?? 3);
}

/**
 * 拿着放大镜走路时的手位（局部坐标）：举在肩前、离肩约 0.8 臂长，
 * 手臂是放松的弧线；离肩太近会逼软管弯成 U 形。
 */
const MAGNIFIER_CARRY: Vec2 = { x: 52, y: -44 };

/** 手保持在身体局部的某个位置（随身体移动），不等待。`layer` 见 {@link HandLayer}。 */
export function holdLocal(ctx: ActorContext, side: Side, local: Vec2, spring: SpringSpec = SPRING.hold, layer?: HandLayer): void {
  ctx.motor.setHandGoal(side, { kind: "local", at: local, layer }, spring);
}

/** 抓起道具：手先张开伸到握点，到达后握紧并附着。没够到就返回 false（动作据此放弃，而不是让道具瞬移到手上）。 */
export function* grab(ctx: ActorContext, side: Side, prop: Prop): Generator<Wait, boolean, number> {
  const { motor } = ctx;
  motor.override(spreadOf(side), 0.8);
  // 收在桌下的东西：手从桌布后面伸下去拿（不会先翻到桌面前面再“穿”下去）。
  const layer = prop.stowed ? "under" : undefined;
  const arrived = yield* reach(ctx, side, () => prop.pos, { tolerance: 0.7, speed: 14, timeout: 3.5, layer });
  motor.override(spreadOf(side), null);
  if (!arrived) return false;
  motor.override(gripOf(side), 1);
  prop.attach(side);
  motor.kick(gripOf(side), 4);
  yield 0.14;
  return true;
}

/** 放回道具：转回平放的朝向、放到原位、松手，再把手从桌面抬开一点。 */
export function* place(ctx: ActorContext, side: Side, prop: Prop): Script {
  const { motor } = ctx;
  prop.aimAt = null;
  prop.aim = prop.restForward(Math.sign(prop.fx) || 1);
  yield* reach(ctx, side, prop.rest, { tolerance: 0.8, speed: 14, timeout: 3.5 });
  motor.override(gripOf(side), 0);
  prop.detach();
  yield 0.12;
  yield* reach(ctx, side, add(prop.rest, { x: 6 * motor.mirror, y: -11 }), { tolerance: 3, timeout: 0.7 });
  motor.override(gripOf(side), null);
  // 手抬离后自然垂回（不然手一直钉在桌面上方的世界点，接下来一走路身体就被拽弯）。
  motor.releaseHand(side);
}

/**
 * 走到 x（到达或超时返回）。超时至少够按步速走完这段路：全屏时人可能在屏幕另一头，
 * 各个动作给的超时是按摊位里的距离定的。
 */
export function* walkTo(ctx: ActorContext, x: number, timeout = 8): Script {
  timeout = Math.max(timeout, Math.abs(x - ctx.motor.root.x) / 38 + 1.5);
  // 空手钉在固定世界点上就不能走路：先放开。跟随道具的目标（如扶着另一只手拿的机器）保留。
  for (const side of ["L", "R"] as const) {
    const goal = ctx.motor.handGoal(side);
    if (goal.kind !== "world" || !goal.pinned) continue;
    if (ctx.scene.allProps().some((p) => p.holder === side)) continue;
    ctx.motor.releaseHand(side);
  }
  ctx.motor.walkTo(x);
  yield null;
  yield* until(() => !ctx.motor.walking, timeout);
  ctx.motor.stopWalking();
}

export function expr(ctx: ActorContext, id: ExpressionId): void {
  ctx.motor.setExpression(id);
}

/** 所有动作共用的收尾：松手、道具归位、表情复原。被打断时同样执行。 */
export function cleanup(ctx: ActorContext): void {
  const { motor, scene } = ctx;
  for (const prop of scene.allProps()) {
    prop.on = false;
    prop.aim = null;
    prop.aimAt = null;
    if (prop.holder) prop.detach();
  }
  for (const piece of scene.pieces) {
    piece.squeeze = 1;
    piece.grinding = null;
    piece.cutting = null;
  }
  scene.gloved.L = false;
  scene.gloved.R = false;
  motor.releaseHand("L");
  motor.releaseHand("R");
  motor.lockFacing(null);
  motor.lookAt(null);
  motor.stopWalking();
  motor.talk(0);
  motor.clearOverrides();
  motor.setExpression("neutral");
}

// ---------------------------------------------------------------------------
// 动作库
// ---------------------------------------------------------------------------

/** 打灯看石：拿起手电，贴着石头打光，石头透出翠色或没有，给出反应，再放回去。 */
export function* inspectWithFlashlight(ctx: ActorContext): Script {
  const { motor, scene, effects, rng } = ctx;
  const light = scene.props.flashlight;
  const stone = scene.stone;
  if (!light.resting || !stone || stone.held) return;
  try {
    motor.lockFacing(1);
    expr(ctx, "curious");
    motor.lookAt(stone.point("center"));
    // 站到能舒展手臂打光的位置（离石头约一个半身位），而不是固定坐标。
    yield* walkTo(ctx, stone.rest.x - 78);
    yield 0.3;
    motor.lookAt(light.pos);
    yield 0.3;
    if (!(yield* grab(ctx, "R", light))) return;
    // 握点由“灯头贴住石头左上表面、光轴指向石心”反算：换布局、换道具尺寸都自动成立。
    const lensReach = Math.hypot(light.point("lens").x - light.pos.x, light.point("lens").y - light.pos.y);
    const sweep = { x: 0 };
    const aimPoint = (): Vec2 => add(stone.point("center"), { x: sweep.x, y: 0 });
    const holdPoint = (): Vec2 => {
      const c = aimPoint();
      const lensGoal = add(stone.point("center"), { x: -11, y: -9 });
      const dx = c.x - lensGoal.x;
      const dy = c.y - lensGoal.y;
      const len = Math.hypot(dx, dy) || 1;
      return { x: lensGoal.x - (dx / len) * lensReach, y: lensGoal.y - (dy / len) * lensReach };
    };
    motor.setHandGoal("R", { kind: "world", at: holdPoint }, SPRING.hold);
    light.aimAt = aimPoint;
    motor.lookAt(stone.point("center"));
    yield* until(() => motor.handError("R").distance < 2.5, 1.6);
    light.on = true;
    motor.kick("squash", 0.8);
    expr(ctx, "focus");
    yield 0.9;
    // 手电在石头上慢慢扫：瞄准点沿石头移动，握点、光束和透光一起变化。
    for (const x of [-8, 7, 0]) {
      sweep.x = x;
      yield 0.55;
    }
    // 反应来自这块料本身的透光（种水、颜色），不是掷骰子。
    const lucky = appraise(stone.stone).optimism + rng.range(-0.15, 0.15) > 0.15;
    if (lucky) {
      effects.sparkle(stone.point("center"), 4);
      expr(ctx, "happy");
      motor.kick("squash", -2.6);
      effects.say({ sprite: "bubbleGood" }, 2.2);
    } else {
      expr(ctx, "worried");
      motor.kick("squash", 1.4);
      effects.say({ sprite: "bubbleOops" }, 2);
    }
    yield 1.7;
    light.on = false;
    expr(ctx, "neutral");
    yield* place(ctx, "R", light);
    motor.releaseHand("R");
    yield* walkTo(ctx, LAYOUT.homeX);
  } finally {
    cleanup(ctx);
  }
}

/** 拿放大镜看石头，最后把镜子举到眼前——镜片里是放大的眼睛。 */
export function* examineWithMagnifier(ctx: ActorContext): Script {
  const { motor, scene, effects } = ctx;
  const lens = scene.props.magnifier;
  const stone = scene.stone;
  if (!lens.resting || !stone || stone.held) return;
  const lensOffset = (): Vec2 => {
    const l = lens.point("lens");
    return { x: l.x - lens.pos.x, y: l.y - lens.pos.y };
  };
  try {
    motor.lockFacing(1);
    expr(ctx, "curious");
    motor.lookAt(lens.pos);
    yield* walkTo(ctx, lens.spec.home.x - 25);
    if (!(yield* grab(ctx, "R", lens))) return;
    holdLocal(ctx, "R", MAGNIFIER_CARRY);
    motor.lookAt(stone.point("center"));
    yield* walkTo(ctx, stone.rest.x - 46);
    // 镜片中心对准石头：手的目标 = 镜片目标 − 镜片相对握点的偏移。
    lens.aim = -0.95;
    const overStone = (): Vec2 => {
      const goal = add(stone.point("center"), { x: -3, y: -5 });
      const off = lensOffset();
      return { x: goal.x - off.x, y: goal.y - off.y };
    };
    yield* reach(ctx, "R", overStone, { spring: SPRING.hold, tolerance: 2, timeout: 2.2 });
    expr(ctx, "focus");
    motor.lookAt(lens.point("lens"));
    yield 1.3;
    // 举到眼前。
    lens.aim = -0.3;
    const eye = (): Vec2 => {
      const near = motor.geometry.eyes[1].points[1];
      const off = lensOffset();
      return { x: near.x + 1 - off.x, y: near.y - off.y };
    };
    expr(ctx, "curious");
    motor.override("eyeSize", 1.25);
    yield* reach(ctx, "R", eye, { spring: SPRING.hold, tolerance: 2, timeout: 2 });
    motor.lookAt(null);
    motor.setBias("lookX", 0.6);
    yield 1.4;
    motor.override("eyeSize", null);
    motor.setBias("lookX", null);
    expr(ctx, "smug");
    effects.say({ text: "hmm…" }, 1.4);
    yield 1;
    expr(ctx, "neutral");
    holdLocal(ctx, "R", MAGNIFIER_CARRY);
    yield* walkTo(ctx, lens.spec.home.x - 25);
    yield* place(ctx, "R", lens);
    motor.releaseHand("R");
    yield* walkTo(ctx, LAYOUT.homeX);
  } finally {
    cleanup(ctx);
  }
}

/** 吹口哨：望向别处、跟着节拍轻轻弹。 */
export function* whistle(ctx: ActorContext): Script {
  const { motor, rng } = ctx;
  try {
    expr(ctx, "whistle");
    motor.lookAt(add(motor.geometry.head.center, { x: rng.range(-60, 60), y: -50 }));
    for (let beat = 0; beat < 7; beat += 1) {
      motor.kick("squash", beat % 2 === 0 ? 0.9 : -0.7);
      motor.kick("headTilt", beat % 2 === 0 ? 0.35 : -0.35);
      yield 0.46;
    }
  } finally {
    cleanup(ctx);
  }
}

/** 东张西望：转身看身后，再转回来。 */
export function* lookAround(ctx: ActorContext): Script {
  const { motor } = ctx;
  try {
    expr(ctx, "curious");
    const head = motor.geometry.head.center;
    motor.lookAt(add(head, { x: 70 * motor.facing, y: 10 }));
    yield 0.9;
    motor.lockFacing(-motor.facing);
    motor.lookAt(add(head, { x: -80 * -motor.facing, y: -10 }));
    yield 1.2;
    motor.setMark("question", 1);
    yield 0.8;
    motor.setMark("question", null);
    motor.lockFacing(null);
    motor.face(1);
    motor.lookAt(null);
    yield 0.5;
  } finally {
    cleanup(ctx);
  }
}

/** 伸懒腰 + 打哈欠。 */
export function* stretch(ctx: ActorContext): Script {
  const { motor } = ctx;
  try {
    motor.lookAt(add(motor.geometry.head.center, { x: 20 * motor.facing, y: -80 }));
    holdLocal(ctx, "L", { x: -30, y: -96 }, { f: 1.2, z: 0.8, r: -0.2 });
    holdLocal(ctx, "R", { x: 34, y: -94 }, { f: 1.2, z: 0.8, r: -0.2 });
    motor.override("squash", -0.16);
    motor.override("eyeOpen", 0);
    motor.override("eyeCurve", -0.3);
    yield 0.7;
    motor.override("mouthOpen", 0.95);
    motor.override("mouthWide", 0.75);
    yield 1.3;
    motor.override("mouthOpen", null);
    motor.override("mouthWide", null);
    motor.override("squash", null);
    motor.releaseHand("L");
    motor.releaseHand("R");
    motor.kick("squash", 2.4);
    yield 0.5;
    motor.override("eyeOpen", null);
    motor.override("eyeCurve", null);
    yield 0.4;
  } finally {
    cleanup(ctx);
  }
}

/** 打瞌睡：越来越困，偶尔点头惊醒，直到被打断或睡够。 */
export function* doze(ctx: ActorContext): Script {
  const { motor, rng } = ctx;
  try {
    expr(ctx, "sleepy");
    for (let i = 0; i < 14; i += 1) {
      yield rng.range(1.8, 3.2);
      if (rng.chance(0.3)) {
        // 点头：头一沉，再猛地抬起。
        motor.kick("headTilt", 1.6 * motor.mirror);
        yield 0.5;
        motor.kick("squash", -1.8);
        motor.override("eyeOpen", 0.8);
        yield 0.35;
        motor.override("eyeOpen", null);
      }
    }
    expr(ctx, "neutral");
    motor.kick("squash", -2);
    yield 0.6;
  } finally {
    cleanup(ctx);
  }
}

/** 挥手打招呼。 */
export function* wave(ctx: ActorContext, toward: Point): Script {
  const { motor, effects } = ctx;
  const at = typeof toward === "function" ? toward : () => toward;
  try {
    motor.lockFacing(at().x >= motor.root.x ? 1 : -1);
    motor.lookAt(at());
    expr(ctx, "happy");
    motor.override("spreadR", 1);
    effects.say({ text: "hi!" }, 1.6);
    for (let i = 0; i < 5; i += 1) {
      holdLocal(ctx, "R", { x: i % 2 === 0 ? 46 : 32, y: -84 }, SPRING.gesture);
      yield 0.22;
    }
    motor.releaseHand("R");
    yield 0.4;
  } finally {
    cleanup(ctx);
  }
}

/** 在桌子后面溜达一圈。 */
export function* stroll(ctx: ActorContext): Script {
  const { motor, rng } = ctx;
  try {
    const x = rng.chance(0.5) ? rng.range(LAYOUT.minX, LAYOUT.homeX - 30) : rng.range(LAYOUT.homeX + 40, LAYOUT.maxX);
    motor.lookAt(null);
    yield* walkTo(ctx, x);
    expr(ctx, "curious");
    yield rng.range(0.8, 1.6);
    expr(ctx, "neutral");
    yield* walkTo(ctx, LAYOUT.homeX);
    motor.face(1);
    yield 0.3;
  } finally {
    cleanup(ctx);
  }
}

/** 打瞌睡被惊醒。 */
export function* startled(ctx: ActorContext): Script {
  const { motor } = ctx;
  try {
    expr(ctx, "shocked");
    motor.kick("squash", -3);
    yield 0.8;
  } finally {
    cleanup(ctx);
  }
}

/** 被戳：按次数升级反应——疑惑 → 吓一跳 → 生气。 */
export function* poked(ctx: ActorContext, level: number, at: Vec2): Script {
  const { motor, effects } = ctx;
  try {
    motor.lookAt(at);
    motor.kick("squash", 3.2);
    if (level <= 1) {
      expr(ctx, "curious");
      motor.setMark("question", 1);
      yield 1.1;
    } else if (level === 2) {
      expr(ctx, "shocked");
      motor.kick("squash", -3);
      yield 1;
    } else {
      expr(ctx, "annoyed");
      effects.say({ text: level > 4 ? "!!!" : "hey!" }, 1.3);
      yield 1.5;
    }
  } finally {
    cleanup(ctx);
  }
}

/** 被扔下落地：根据冲击力决定是晕乎乎还是拍拍灰，然后走回摊位。 */
export function* landed(ctx: ActorContext, impact: number): Script {
  const { motor, effects } = ctx;
  try {
    if (impact > 520) {
      expr(ctx, "dizzy");
      motor.setMark("sweat", 1);
      yield 1.6;
      motor.setMark("sweat", null);
      expr(ctx, "annoyed");
      effects.say({ text: "hmph" }, 1.2);
      yield 1;
    } else {
      expr(ctx, "shocked");
      yield 0.6;
      expr(ctx, "neutral");
    }
    motor.setMark("sweat", null);
    if (!ctx.scene.atStall(motor.root.x)) {
      // 被扔到了摊位外面（全屏）：嘟囔一句，走回摊位。
      yield* returnToStall(ctx);
    } else {
      yield* walkTo(ctx, LAYOUT.homeX);
      motor.face(1);
    }
  } finally {
    cleanup(ctx);
  }
}

/**
 * 从屏幕别处走回摊位（全屏时被扔远了）：沿屏幕地面走到摊位一头，再沿坡走进桌子后面。
 * 走得远就小跑着赶回去，回到摊位再接着干活或回凳子上坐着。
 */
export function* returnToStall(ctx: ActorContext): Script {
  const { motor, scene, effects } = ctx;
  if (scene.atStall(motor.root.x)) return;
  try {
    const fromLeft = motor.root.x < LAYOUT.minX;
    const target = fromLeft ? LAYOUT.minX + 14 : LAYOUT.maxX - 14;
    motor.lookAt(null);
    motor.face(fromLeft ? 1 : -1);
    const far = Math.abs(target - motor.root.x) > 120;
    if (far) {
      expr(ctx, "annoyed");
      effects.say({ text: "..." }, 1.1);
      yield 0.5;
      motor.pace = 1.7;
    }
    expr(ctx, "neutral");
    yield* walkTo(ctx, target);
    motor.pace = 1;
    motor.face(fromLeft ? 1 : -1);
    yield 0.2;
  } finally {
    motor.pace = 1;
    cleanup(ctx);
  }
}

// ---------------------------------------------------------------------------
// 凳子：坐着等客
// ---------------------------------------------------------------------------

/**
 * 走到桌子后面的小板凳边，蓄力一跳坐上去，坐稳了再转过来朝着摊子（等客）。
 * 坐着本身是运动层的状态（不是一段动画）：之后的小动作照常做，要干活时一走路就会先跳下来。
 */
export function* goSit(ctx: ActorContext): Script {
  const { motor, scene } = ctx;
  if (motor.sitting) return;
  try {
    const seat = scene.stoolSeat();
    const dir = Math.sign(seat.x - motor.root.x) || 1;
    const stand = seat.x - 13 * dir;
    motor.lookAt({ x: seat.x, y: seat.y + 8 });
    yield* walkTo(ctx, stand, 12);
    if (Math.abs(motor.root.x - stand) > 4) return;
    motor.face(dir);
    yield 0.2;
    motor.kick("squash", 2.2);
    yield 0.14;
    motor.sitOn(seat);
    yield* until(() => motor.seated, 1.2);
    motor.lookAt(null);
    yield 0.35;
    // 坐稳了转过来：朝着摊子和来往的客人。
    motor.face(-1);
    motor.legSwing = 0.3;
    yield 0.4;
  } finally {
    cleanup(ctx);
  }
}

/** 坐在凳子上晃腿、哼小曲。 */
export function* swingLegs(ctx: ActorContext): Script {
  const { motor, rng } = ctx;
  if (!motor.seated) return;
  try {
    expr(ctx, rng.chance(0.5) ? "whistle" : "happy");
    motor.legSwing = 1;
    motor.lookAt(add(motor.geometry.head.center, { x: rng.range(-50, 50), y: -40 }));
    for (let beat = 0; beat < 6; beat += 1) {
      motor.kick("headTilt", beat % 2 === 0 ? 0.3 : -0.3);
      motor.kick("squash", beat % 2 === 0 ? 0.6 : -0.4);
      yield 0.48;
    }
  } finally {
    motor.legSwing = 0.3;
    cleanup(ctx);
  }
}

/** 等客：望望摊子前面、冒个“等客中…”的气泡，再望望另一边。 */
export function* waitForCustomers(ctx: ActorContext): Script {
  const { motor, effects, rng } = ctx;
  if (!motor.seated) return;
  try {
    const head = motor.geometry.head.center;
    motor.lookAt({ x: head.x - rng.range(50, 130), y: head.y + 24 });
    yield 0.9;
    effects.say({ sprite: "bubbleWaiting" }, 2.6);
    motor.legSwing = 0.6;
    yield 1.6;
    motor.lookAt({ x: head.x + rng.range(40, 120), y: head.y + 12 });
    yield 1.1;
    motor.lookAt(null);
    yield 0.5;
  } finally {
    motor.legSwing = 0.3;
    cleanup(ctx);
  }
}
