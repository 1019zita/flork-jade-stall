import { SPRING, type SpringSpec } from "../core/dynamics";
import { add, clamp, type Vec2 } from "../core/math";
import type { Rng } from "../core/random";
import type { Actor } from "../cast/actor";
import { SIDES, type Side } from "../rig/flork-model";
import type { Effects } from "../scene/effects";
import type { Prop } from "../scene/props";
import type { Speech } from "../scene/speech";
import type { Stage } from "../scene/stage";
import { until, type Script, type Wait } from "./actions";
import type { ExpressionId } from "./expressions";
import type { Channel, CharacterMotor, HandLayer } from "./motor";

/**
 * 动作脚本能接触到的一切。脚本只“下目标、等条件”，从不逐帧写坐标。
 * 通用动作只认 Stage 接口；某个形态自己的动作（摊位的看石、切石……）用 `ActorContext<StallScene>`。
 * 用 {@link actorContext} 搭：`motor`、`speech` 就是 `actor` 自己的。
 */
export interface ActorContext<S extends Stage = Stage> {
  /** 演这个动作的角色。 */
  actor: Actor;
  /** 他的身体（= actor.motor）。 */
  motor: CharacterMotor;
  /** 他的气泡（= actor.speech）。 */
  speech: Speech;
  stage: S;
  /** 全场共用的粒子、石子。 */
  effects: Effects;
  rng: Rng;
}

export function actorContext<S extends Stage>(actor: Actor, stage: S, effects: Effects, rng: Rng): ActorContext<S> {
  return { actor, motor: actor.motor, speech: actor.speech, stage, effects, rng };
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
  prop.attach(motor, side);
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

/** 空手钉在固定世界点上就不能走路：先放开。跟随道具的目标（如扶着另一只手拿的机器）保留。 */
function freeHandsToWalk(ctx: ActorContext): void {
  for (const side of SIDES) {
    const goal = ctx.motor.handGoal(side);
    if (goal.kind !== "world" || !goal.pinned) continue;
    if (ctx.stage.allProps().some((p) => p.heldBy(ctx.motor, side))) continue;
    ctx.motor.releaseHand(side);
  }
}

/**
 * 走到 x（到达或超时返回）。超时至少够按步速走完这段路：全屏时人可能在屏幕另一头，
 * 各个动作给的超时是按摊位里的距离定的。
 */
export function* walkTo(ctx: ActorContext, x: number, timeout = 8): Script {
  timeout = Math.max(timeout, Math.abs(x - ctx.motor.root.x) / 38 + 1.5);
  freeHandsToWalk(ctx);
  ctx.motor.walkTo(x);
  yield null;
  yield* until(() => !ctx.motor.walking, timeout);
  ctx.motor.stopWalking();
}

/**
 * 走到一个会挪动的地方（`x()` 每帧重读）：到了返回 true；超时、或者 `each()`（每帧问一次）说不走了，
 * 就停下返回 false。
 * 全屏时场景可以被拖走：走在屏幕地面上的人留在屏幕原地，他要去的地方（摊位的一头）却跟着场景走了，
 * 所以每帧对一下，目标挪了就改道。
 */
export function* walkToSpot(
  ctx: ActorContext,
  x: () => number,
  options: { timeout?: number; each?: () => boolean } = {},
): Generator<Wait, boolean, number> {
  const { motor } = ctx;
  const timeout = options.timeout ?? 30;
  freeHandsToWalk(ctx);
  let t = 0;
  for (;;) {
    const goal = clamp(x(), motor.env.minX, motor.env.maxX);
    const heading = motor.walkGoal;
    if (heading === null && Math.abs(motor.root.x - goal) < 1.5) return true;
    if (t >= timeout || (options.each && !options.each())) {
      motor.stopWalking();
      return false;
    }
    if (heading === null || Math.abs(heading - goal) > 0.5) motor.walkTo(goal);
    t += yield null;
  }
}

export function expr(ctx: ActorContext, id: ExpressionId): void {
  ctx.motor.setExpression(id);
}

/** 被拎着的脸：刚拎起来吓一跳，甩得快了发晕，不然就是担心。 */
export function heldFace(motor: CharacterMotor): ExpressionId {
  if (motor.heldSeconds < 0.55) return "shocked";
  return motor.pivotSpeed > 420 ? "dizzy" : "worried";
}

/**
 * 主角的动作共用的收尾：松手、道具归位、表情复原（场景那边要复原的由场景自己管）。被打断时同样执行。
 * 别人手里的东西不碰：老板的动作被打断，买主手里的成品照样拿着。
 * 自己端着走的东西（Prop.carriedAt：去续杯的杯子）也不撒手：那只手收回身前接着端着，之后再放回去。
 * 来访的人不用这个（场景是按主角的动作复原的），用 {@link settle}。
 */
export function cleanup(ctx: ActorContext): void {
  const { motor, stage } = ctx;
  const carried: Prop[] = [];
  for (const prop of stage.allProps()) {
    if (prop.holder && !prop.heldBy(motor)) continue;
    prop.on = false;
    prop.aim = null;
    prop.aimAt = null;
    if (!prop.holder) continue;
    if (prop.carriedAt) carried.push(prop);
    else prop.detach();
  }
  stage.resetAfterAction();
  ctx.actor.cadence = null;
  motor.releaseHand("L");
  motor.releaseHand("R");
  motor.lockFacing(null);
  motor.lookAt(null);
  motor.stopWalking();
  motor.talk(0);
  motor.clearOverrides();
  motor.setExpression("neutral");
  for (const prop of carried) carry(ctx, prop);
}

/**
 * 端着：握紧，手停在身体局部的 `prop.carriedAt`（拿在手里、标了要端着走的东西；别的不管）。
 * 大件（PropSpec.support）另一只手也托上去：远侧的手从胸前伸出来，跟着东西走。
 */
export function carry(ctx: ActorContext, prop: Prop, spring: SpringSpec = SPRING.hold): void {
  const { motor, stage } = ctx;
  const side = prop.holder?.side;
  if (!side || !prop.carriedAt || !prop.heldBy(motor)) return;
  motor.override(gripOf(side), 1);
  holdLocal(ctx, side, prop.carriedAt, spring);
  const { support } = prop.spec;
  const free: Side = side === "L" ? "R" : "L";
  if (!support || stage.allProps().some((p) => p.heldBy(motor, free))) return;
  if (free === "L") motor.override("tuck", 1);
  motor.override(gripOf(free), 1);
  motor.setHandGoal(free, { kind: "world", at: () => prop.toWorld(support) }, SPRING.reach);
}

/** 拿上一件带来的东西（出场时就在手里）：端在身体局部的 `at`，之后走到哪儿端到哪儿。 */
export function bringAlong(ctx: ActorContext, prop: Prop, at: Vec2, side: Side = "R", flip: 1 | -1 = 1): void {
  prop.attach(ctx.motor, side, flip);
  prop.carriedAt = { ...at };
  carry(ctx, prop);
}

/**
 * 收尾但不撒手：表情、视线、朝向复原，空着的手放下；拿着东西的那只手接着拿着——标了怎么端着走的
 * （Prop.carriedAt）收回身前端好，别的握紧、手位不变。
 * 来访的人演完一段、要带着东西走出画面，就用这个代替 {@link cleanup}。
 */
export function settle(ctx: ActorContext): void {
  const { motor, stage } = ctx;
  ctx.actor.cadence = null;
  motor.lockFacing(null);
  motor.lookAt(null);
  motor.stopWalking();
  motor.talk(0);
  motor.clearOverrides();
  motor.setExpression("neutral");
  const props = stage.allProps();
  for (const side of SIDES) {
    if (props.some((p) => p.heldBy(motor, side))) motor.override(gripOf(side), 1);
    else motor.releaseHand(side);
  }
  for (const prop of props) carry(ctx, prop);
}

// ---------------------------------------------------------------------------
// 动作库
// ---------------------------------------------------------------------------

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

/** 挥几下手（缺省近侧的），再放下来（只管手；说什么、朝哪边、收尾由外面管）。 */
export function* waveHand(ctx: ActorContext, times = 5, side: Side = "R"): Script {
  const { motor } = ctx;
  // 上臂抬着，前臂绕着肘左右摆。
  const [out, back] = side === "R" ? [{ x: 49, y: -66 }, { x: 39, y: -71 }] : [{ x: -48, y: -67 }, { x: -38, y: -73 }];
  motor.override(spreadOf(side), 1);
  for (let i = 0; i < times; i += 1) {
    holdLocal(ctx, side, i % 2 === 0 ? out : back, SPRING.gesture);
    yield 0.22;
  }
  motor.releaseHand(side);
  yield 0.4;
}

/** “嘘”的时候手腕在哪儿：食指正好竖在嘴前（身体局部）。 */
const SHUSH: Vec2 = { x: 36.5, y: -51 };

/** 食指竖在嘴前面，“shh…”，停 `seconds` 秒再放下（只管手和气泡；什么表情、看哪儿、收尾由外面管）。 */
export function* shush(ctx: ActorContext, seconds = 1.45): Script {
  const { motor, speech } = ctx;
  motor.override("pointR", 1);
  motor.aimFingers("R", -1.5);
  holdLocal(ctx, "R", SHUSH, SPRING.gesture);
  speech.say({ text: "shh…" }, seconds + 0.25);
  yield seconds;
  motor.override("pointR", null);
  motor.aimFingers("R", null);
  motor.releaseHand("R");
}

/** 挥手打招呼。 */
export function* wave(ctx: ActorContext, toward: Point): Script {
  const { motor, speech } = ctx;
  const at = typeof toward === "function" ? toward : () => toward;
  try {
    motor.lockFacing(at().x >= motor.root.x ? 1 : -1);
    motor.lookAt(at());
    expr(ctx, "happy");
    speech.say({ text: "hi!" }, 1.6);
    yield* waveHand(ctx);
  } finally {
    cleanup(ctx);
  }
}

/** 在家的范围里溜达一圈（摊位上就是桌子后面那一排）。 */
export function* stroll(ctx: ActorContext): Script {
  const { motor, rng } = ctx;
  const home = ctx.stage.home;
  try {
    const x = rng.chance(0.5) ? rng.range(home.minX, home.x - 30) : rng.range(home.x + 40, home.maxX);
    motor.lookAt(null);
    yield* walkTo(ctx, x);
    expr(ctx, "curious");
    yield rng.range(0.8, 1.6);
    expr(ctx, "neutral");
    yield* walkTo(ctx, home.x);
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
  const { motor, speech } = ctx;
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
      speech.say({ text: level > 4 ? "!!!" : "hey!" }, 1.3);
      yield 1.5;
    }
  } finally {
    cleanup(ctx);
  }
}

/** 被扔下落地：根据冲击力决定是晕乎乎还是拍拍灰，然后走回家。 */
export function* landed(ctx: ActorContext, impact: number): Script {
  const { motor, speech } = ctx;
  try {
    if (impact > 520) {
      expr(ctx, "dizzy");
      motor.setMark("sweat", 1);
      yield 1.6;
      motor.setMark("sweat", null);
      expr(ctx, "annoyed");
      speech.say({ text: "hmph" }, 1.2);
      yield 1;
    } else {
      expr(ctx, "shocked");
      yield 0.6;
      expr(ctx, "neutral");
    }
    motor.setMark("sweat", null);
    if (!ctx.stage.atHome(motor.root.x)) {
      // 被扔到了家外面（全屏）：嘟囔一句，走回去。
      yield* returnHome(ctx);
    } else {
      yield* walkTo(ctx, ctx.stage.home.x);
      motor.face(1);
    }
  } finally {
    cleanup(ctx);
  }
}

/**
 * 从屏幕别处走回家（全屏时被扔远了）：按场景给的路线走（摊位上沿屏幕地面走到近的那头、再沿坡走进桌子后面；
 * 工位上从桌子前面走到近的那头再上坡，从右头上来的从桌子后面走到转椅）。走得远就小跑着赶回去，回到家再接着干活或坐回去。
 */
export function* returnHome(ctx: ActorContext): Script {
  const { motor, speech, stage } = ctx;
  if (stage.atHome(motor.root.x)) return;
  try {
    const route = stage.homeRoute(motor.root.x);
    let length = 0;
    let from = motor.root.x;
    for (const x of route) {
      length += Math.abs(x - from);
      from = x;
    }
    motor.lookAt(null);
    if (route.length > 0) motor.face(route[0] >= motor.root.x ? 1 : -1);
    if (length > 120) {
      expr(ctx, "annoyed");
      speech.say({ text: "..." }, 1.1);
      yield 0.5;
      motor.pace = 1.7;
    }
    expr(ctx, "neutral");
    let heading = motor.facing;
    for (const target of route) {
      heading = target >= motor.root.x ? 1 : -1;
      motor.face(heading);
      yield* walkTo(ctx, target);
    }
    motor.pace = 1;
    motor.face(heading);
    yield 0.2;
  } finally {
    motor.pace = 1;
    cleanup(ctx);
  }
}

// ---------------------------------------------------------------------------
// 坐着：等客、晃腿
// ---------------------------------------------------------------------------

/**
 * 走到场景的座位边（摊位上是桌子后面的小板凳，工位上是转椅），蓄力一跳坐上去，坐稳了再转过来朝着家的方向。
 * 坐着本身是运动层的状态（不是一段动画）：之后的小动作照常做，要干活时一走路就会先跳下来。
 */
export function* goSit(ctx: ActorContext): Script {
  const { motor, stage } = ctx;
  if (motor.sitting) return;
  try {
    const seat = stage.seat();
    const dir = Math.sign(seat.x - motor.root.x) || 1;
    // 站到座位旁边再跳上去，但不出家的范围：工位的转椅在家的右头，再往右就站进桌子里了。
    const stand = clamp(seat.x - 13 * dir, stage.home.minX, stage.home.maxX);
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
    // 坐稳了转过来朝着家的方向（摊位上朝着摊子和来往的客人，工位上朝着桌子）。
    motor.face(stage.home.facing);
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
  const { motor, speech, rng } = ctx;
  if (!motor.seated) return;
  try {
    const head = motor.geometry.head.center;
    motor.lookAt({ x: head.x - rng.range(50, 130), y: head.y + 24 });
    yield 0.9;
    speech.say({ sprite: "bubbleWaiting" }, 2.6);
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
