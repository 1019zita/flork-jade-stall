import { SPRING } from "../core/dynamics";
import { add, clamp01, mix, type Vec2 } from "../core/math";
import type { Side } from "../rig/flork-model";
import { Glasses, type Drink, type Mug } from "../scene/desk-items";
import { ArmHoodie } from "../scene/night-kit";
import { chairGeometry, KEYBOARD } from "../scene/office-set";
import type { OfficeScene } from "../scene/office-scene";
import { OFFICE_SUPPLIES } from "../scene/office-supplies";
import * as lib from "./action-library";
import type { ActorContext } from "./action-library";
import { until, type Script, type Wait } from "./actions";

/**
 * 工位上的动作：敲键盘、报错、改 bug、戴眼镜凑近看、靠着喝咖啡、去续杯、趴桌上睡、交工单。
 *
 * 和摊位的动作一样，只下目标、等条件：手伸到哪个键由键盘的几何算，杯口贴嘴由杯子反推手的位置，
 * 趴下去停在哪儿由下巴碰着桌面决定，滑椅子只说要滑到哪儿（人和椅子一起走由场景保证）。
 * 写了几行、有没有 bug、改对没有都在 scene/office-work.ts 里，这里只管演。
 */

export type OfficeContext = ActorContext<OfficeScene>;

/** 敲键盘时画面按每秒这么多格画（Actor.cadence）；睡着了更慢。 */
export const TYPE_FPS = 12;
export const SLEEP_FPS = 9;

/** 他看着屏幕的哪儿（屏幕朝着他，镜头里只看得见一条边）。 */
export const SCREEN: Vec2 = { x: 196, y: 124 };

// ---------------------------------------------------------------------------
// 坐好、敲键盘
// ---------------------------------------------------------------------------

/**
 * 坐到转椅上（已经坐着就接着干），手里还端着杯子先放好（`keepMug`：这道活就是要用杯子）。
 * 坐不上去返回 false，这道活就先不干了。
 */
export function* settleDown(ctx: OfficeContext, keepMug = false): Generator<Wait, boolean, number> {
  if (!ctx.motor.seated) yield* lib.goSit(ctx);
  if (!ctx.motor.seated) return false;
  if (!keepMug) yield* returnMug(ctx);
  return true;
}

/** 手指朝下点的方向（身体局部弧度）；这样伸着时，指尖比手腕靠前、靠下这么多。 */
const TYPE_FINGERS = 1.1;
const FINGERTIP: Vec2 = { x: 2.4, y: 5.8 };
/** 没按下去的那只手，指尖离键帽多高。 */
const HOVER = 2.2;
/**
 * 两只手各管键盘的哪一段（从打字的人自己这一头往外数；他坐在左边，就是屏幕上从左到右）：
 * 远侧手（L）从胸后面伸出来，肩膀靠后，管近的那半；近侧手（R）管远的那半。
 * 这样两条胳膊是平行的，肘弯得一样舒服；反过来就一条折得死紧、一条绷得笔直，还叠在一起。
 */
const KEY_SPAN: Record<Side, readonly [number, number]> = { L: [0.14, 0.4], R: [0.6, 0.86] };
/** 回车键：在键盘右头。 */
const ENTER = { t: 0.93, k: 0.5 };
/** 手换键要快、不能冲过头：画面在换键之后 1/24 秒换格，那时指尖得已经停在键上。 */
const KEY_SPRING = { f: 15, z: 0.7, r: 0 };

const other = (side: Side): Side => (side === "L" ? "R" : "L");

/** 伸手够杯子时，椅子往桌边滑这么多。 */
export const SCOOT = 17;
/** 敲键盘时平常的前倾。 */
const TYPE_LEAN = 0.08;
/** 再多往前倾一弧度，肩膀就往键盘挪这么多：椅子退后同样的距离，手臂伸着的样子不变。 */
const LEAN_ROLL = 30;

/**
 * 搭在键盘上的两只手：各自停在哪个键上、按下去没有。手的目标一直从这里读。
 * 键盘在哪儿手就跟到哪儿（scene/desk-gear.ts）；站在桌子右边、朝左打字的人（趁他睡着来帮忙的同事）左右反过来。
 */
export class Typist {
  private readonly keys: Record<Side, { t: number; k: number; lift: number }> = {
    L: { t: 0.27, k: 0.5, lift: HOVER },
    R: { t: 0.73, k: 0.5, lift: HOVER },
  };
  private last: Side = "L";

  constructor(private readonly ctx: OfficeContext) {}

  /** 手腕该在哪儿：指尖正好点在键上（抬着时悬在键上面一点），桌子震的时候跟着键盘走。 */
  wrist(side: Side): Vec2 {
    const { motor, stage } = this.ctx;
    const { t, k, lift } = this.keys[side];
    const { mirror, scale } = motor;
    const key = add(stage.keyboard.keyAt(mirror > 0 ? t : 1 - t, k), stage.shake);
    return { x: key.x - FINGERTIP.x * mirror * scale, y: key.y - FINGERTIP.y * scale - lift };
  }

  /** 两只手伸到键盘上，手指朝下。 */
  *settle(): Script {
    const { motor } = this.ctx;
    motor.override("tuck", 1);
    for (const side of ["L", "R"] as const) {
      motor.aimFingers(side, TYPE_FINGERS);
      motor.setHandGoal(side, { kind: "world", at: () => this.wrist(side) }, SPRING.reach);
    }
    yield null;
    yield* until(() => (["L", "R"] as const).every((side) => motor.handError(side).distance < 2.5), 1.6);
    for (const side of ["L", "R"] as const) motor.setHandGoal(side, { kind: "world", at: () => this.wrist(side) }, KEY_SPRING);
  }

  /** 按一个键：多半两只手轮着来。按下去的那只贴着键，另一只抬起来。 */
  press(): void {
    const { rng } = this.ctx;
    const side = rng.chance(0.86) ? other(this.last) : this.last;
    const [t0, t1] = KEY_SPAN[side];
    this.keys[side] = { t: rng.range(t0, t1), k: rng.range(0.2, 0.8), lift: 0 };
    this.keys[other(side)].lift = HOVER;
    this.last = side;
  }

  /** 右手挪到回车上：`lift` 抬多高（0 是按下去）。 */
  enter(lift: number): void {
    this.keys.R = { ...ENTER, lift };
    this.keys.L.lift = HOVER;
    this.last = "R";
  }

  rest(): void {
    this.keys.L.lift = this.keys.R.lift = 0.6;
  }
}

/** 等 `n` 个节拍。画面按节拍换格，手在两格正中间换姿势，换格时已经到位：每一格都看得清哪只手按着键。 */
export function* beats(ctx: OfficeContext, n: number): Script {
  const { stage } = ctx;
  const now = (): number => Math.floor(stage.time * TYPE_FPS - 0.5);
  const target = now() + n;
  yield* until(() => now() >= target);
}

/** 按一下回车：右手抬起来、重重敲下去。 */
function* hitEnter(ctx: OfficeContext, typist: Typist, lift = 7): Script {
  const { motor, stage, rng } = ctx;
  typist.enter(lift);
  yield* beats(ctx, 2);
  typist.enter(0);
  motor.kick("squash", 0.9);
  if (rng.chance(0.6)) stage.pops.word(rng, true);
  yield* beats(ctx, 2);
}

/** 坐着敲键盘的架势：身子微微前倾、盯着屏幕，两只手搭在键盘上。 */
export function* handsOnKeys(ctx: OfficeContext, lean = TYPE_LEAN): Generator<Wait, Typist, number> {
  const { motor, stage } = ctx;
  stage.chairRoll = (TYPE_LEAN - lean) * LEAN_ROLL;
  motor.lockFacing(1);
  motor.legSwing = 0.12;
  lib.expr(ctx, stage.work.fatigue > 0.7 ? "weary" : "focus");
  motor.override("lean", lean);
  motor.lookAt(SCREEN);
  const typist = new Typist(ctx);
  yield* typist.settle();
  return typist;
}

/** 眼睛扫过屏幕上的几行。 */
function glance(ctx: OfficeContext): void {
  const { motor, rng } = ctx;
  motor.lookAt({ x: SCREEN.x + rng.range(-16, 14), y: SCREEN.y + rng.range(-16, 18) });
}

/** 敲够一行（或者敲出一个 bug、写完了）。 */
function* typeLine(ctx: OfficeContext, typist: Typist): Generator<Wait, "line" | "bug" | "full", number> {
  const { stage, rng } = ctx;
  const { work, pops } = stage;
  let untilWord = Math.round(rng.range(5, 14));
  for (;;) {
    if (work.written >= work.ticket.lines) return "full";
    typist.press();
    const event = work.stroke();
    untilWord -= 1;
    if (untilWord <= 0) {
      if (rng.chance(0.55)) pops.word(rng);
      else pops.symbol(rng);
      untilWord = Math.round(rng.range(9, 20));
    }
    yield* beats(ctx, rng.chance(0.18) ? 1 : rng.chance(0.1) ? 3 : 2);
    if (rng.chance(0.12)) glance(ctx);
    if (event) return event;
  }
}

/** 随便敲几下（改 bug 的时候，写的行数不算）。 */
export function* typeSome(ctx: OfficeContext, typist: Typist, strokes: number): Script {
  const { stage, rng } = ctx;
  for (let i = 0; i < strokes; i += 1) {
    typist.press();
    if (i % 8 === 5) stage.pops[rng.chance(0.5) ? "word" : "symbol"](rng);
    yield* beats(ctx, rng.chance(0.2) ? 1 : 2);
  }
}

/** 停下来想一想：手搭在键上不动，眼睛在屏幕上找。 */
export function* ponder(ctx: OfficeContext, typist: Typist, seconds: number): Script {
  const { motor, speech, rng } = ctx;
  typist.rest();
  motor.override("headTilt", 0.04);
  if (rng.chance(0.25)) speech.say({ text: "hmm…" }, seconds + 0.4);
  for (let t = 0; t < seconds; ) {
    glance(ctx);
    const d = Math.min(seconds - t, rng.range(0.35, 0.8));
    yield d;
    t += d;
  }
  motor.override("headTilt", null);
  motor.lookAt(SCREEN);
}

/** 写代码：一行一行敲，行间偶尔停下来想想。写够 `seconds` 秒、写完了、或者跑出 bug 就停。 */
export function* code(ctx: OfficeContext, seconds = ctx.rng.range(14, 26)): Script {
  const { actor, stage, rng } = ctx;
  if (!(yield* settleDown(ctx))) return;
  try {
    const typist = yield* handsOnKeys(ctx);
    actor.cadence = TYPE_FPS;
    const end = stage.time + seconds;
    while (stage.time < end) {
      const event = yield* typeLine(ctx, typist);
      if (event === "bug") {
        yield* alarm(ctx);
        return;
      }
      yield* hitEnter(ctx, typist);
      if (event === "full") return;
      if (rng.chance(0.3)) yield* ponder(ctx, typist, rng.range(0.7, 1.6));
    }
    typist.rest();
    yield 0.4;
  } finally {
    lib.cleanup(ctx);
  }
}

// ---------------------------------------------------------------------------
// 报错、改 bug
// ---------------------------------------------------------------------------

/** 屏幕红了：手一缩、往后一仰。 */
function* alarm(ctx: OfficeContext): Script {
  const { actor, motor, speech, stage } = ctx;
  actor.cadence = null;
  yield 0.12;
  motor.clearOverrides();
  motor.releaseHand("L");
  motor.releaseHand("R");
  lib.expr(ctx, "shocked");
  motor.kick("squash", -3.2);
  motor.setBias("lean", -0.1);
  stage.chairRoll = -4;
  speech.say({ text: "bug!?" }, 2);
  yield 1.2;
  lib.expr(ctx, "worried");
  yield 0.9;
}

/** 控制台的“来个 bug”：屏幕当场变红，他吓一跳。 */
export function* bug(ctx: OfficeContext, hard?: boolean): Script {
  if (!(yield* settleDown(ctx))) return;
  try {
    const typist = yield* handsOnKeys(ctx);
    ctx.actor.cadence = TYPE_FPS;
    yield* typeSome(ctx, typist, 8);
    ctx.stage.work.raise(hard);
    yield* alarm(ctx);
  } finally {
    lib.cleanup(ctx);
  }
}

/** 改完跑一遍：绿了就乐，还红着就……。返回改对没有。 */
export function* runIt(ctx: OfficeContext, typist: Typist): Generator<Wait, boolean, number> {
  const { actor, motor, speech, stage, rng } = ctx;
  const { work } = stage;
  yield* hitEnter(ctx, typist, 9);
  typist.rest();
  actor.cadence = null;
  yield rng.range(0.4, 0.8);
  if (work.attempt()) {
    motor.clearOverrides();
    motor.releaseHand("L");
    motor.releaseHand("R");
    lib.expr(ctx, "happy");
    motor.kick("squash", -2.6);
    speech.say({ text: "it works!" }, 2);
    // 握拳往上一举。
    motor.override("gripR", 1);
    lib.holdLocal(ctx, "R", { x: 40, y: -74 }, SPRING.gesture);
    yield 0.7;
    motor.kick("squash", 2);
    motor.releaseHand("R");
    yield 1.1;
    return true;
  }
  motor.kick("headTilt", 0.8);
  motor.kick("squash", 1.6);
  motor.releaseHand("L");
  motor.releaseHand("R");
  motor.override("tuck", null);
  motor.override("lean", null);
  lib.expr(ctx, "annoyed");
  speech.say({ text: work.tries > 1 ? "not again…" : "…?" }, 1.7);
  yield 1.5;
  return false;
}

/** 改一个一眼看得出来的 bug：扫两眼屏幕、敲几下、跑一遍；没改对就再来。 */
export function* fix(ctx: OfficeContext): Script {
  const { actor, motor, stage, rng } = ctx;
  if (!stage.work.bug || !(yield* settleDown(ctx))) return;
  try {
    for (let round = 0; round < 2 && stage.work.bug; round += 1) {
      motor.clearOverrides();
      const typist = yield* handsOnKeys(ctx, 0.15);
      actor.cadence = TYPE_FPS;
      yield* ponder(ctx, typist, rng.range(1, 1.8));
      yield* typeSome(ctx, typist, Math.round(rng.range(9, 18)));
      if (yield* runIt(ctx, typist)) return;
    }
  } finally {
    lib.cleanup(ctx);
  }
}

// ---------------------------------------------------------------------------
// 眼镜
// ---------------------------------------------------------------------------

/** 拎着眼镜时它从指头上垂下来的方向（世界方向：朝下，略往他那边歪）。 */
const DANGLE = 1.72;

/** 伸手拿桌上的眼镜，撑开戴上。没够着返回 false。 */
function* wearGlasses(ctx: OfficeContext): Generator<Wait, boolean, number> {
  const { motor, stage } = ctx;
  const { glasses } = stage;
  if (glasses.worn) return true;
  motor.override("lean", null);
  motor.lookAt(glasses.rest);
  if (!(yield* lib.grab(ctx, "R", glasses))) return false;
  glasses.aim = DANGLE;
  lib.holdLocal(ctx, "R", { x: 46, y: -48 }, SPRING.reach);
  yield 0.45;
  // 举到脸边，折页对上折页，松手就戴好了。
  stage.chairRoll = 12;
  const hinge = (): Vec2 => Glasses.hinge(motor.geometry.head);
  motor.lookAt(null);
  motor.override("eyeOpen", 0);
  yield* aimAtFace(ctx, lib.reach(ctx, "R", hinge, { tolerance: 1.1, speed: 40, timeout: 1.8 }));
  glasses.putOn(motor);
  motor.override("gripR", 0);
  motor.kick("headTilt", 0.5);
  yield 0.28;
  motor.override("eyeOpen", null);
  glasses.glint = 1;
  motor.override("gripR", null);
  motor.releaseHand("R");
  yield 0.3;
  return true;
}

/** 眼镜捏在手里往脸上送的时候，跟着头的朝向转正。 */
function* aimAtFace(ctx: OfficeContext, move: Generator<Wait, unknown, number>): Script {
  const { glasses } = ctx.stage;
  let next = move.next(0);
  while (!next.done) {
    glasses.aim = Glasses.faceAim(ctx.motor.geometry.head);
    const wait = next.value;
    let t = 0;
    do t += yield null;
    while (typeof wait === "number" ? t < wait : typeof wait === "function" && !wait());
    next = move.next(t);
  }
}

/** 摘下眼镜，折好放回桌上。 */
function* removeGlasses(ctx: OfficeContext): Script {
  const { motor, stage } = ctx;
  const { glasses } = stage;
  if (!glasses.worn) return;
  motor.override("lean", null);
  yield* lib.reach(ctx, "R", () => Glasses.hinge(motor.geometry.head), { tolerance: 1, speed: 30, timeout: 2 });
  motor.override("gripR", 1);
  motor.override("eyeOpen", 0);
  yield 0.12;
  glasses.takeOff(motor, "R");
  glasses.aim = Glasses.faceAim(motor.geometry.head);
  lib.holdLocal(ctx, "R", { x: 46, y: -50 }, SPRING.reach);
  yield 0.2;
  glasses.aim = DANGLE;
  motor.override("eyeOpen", null);
  yield 0.3;
  motor.lookAt(glasses.rest);
  yield* lib.place(ctx, "R", glasses);
}

/** 摘眼镜（单独一道活：看完了忘了摘、摘到一半被打断）。 */
export function* takeGlassesOff(ctx: OfficeContext): Script {
  if (!(yield* settleDown(ctx))) return;
  try {
    ctx.motor.lockFacing(1);
    yield* removeGlasses(ctx);
  } finally {
    lib.cleanup(ctx);
  }
}

/** 凑近看的时候握着拳支着下巴：拳头顶在嘴尖底下（不挡镜片），前臂竖着，胳膊肘正好支在桌面上。 */
function propChin(ctx: OfficeContext): void {
  const { motor } = ctx;
  const at = (): Vec2 => {
    const { snout, upperLip } = motor.geometry.head;
    return { x: snout.x + 1.2, y: upperLip.y + 1.8 };
  };
  motor.override("gripR", 1);
  motor.setHandGoal("R", { kind: "world", at }, SPRING.hold);
}

/** 戴着眼镜凑到屏幕跟前、皱着眉一行行找；眼镜滑下来就顶回去。 */
function* peer(ctx: OfficeContext, seconds: number): Script {
  const { motor, stage, speech, rng } = ctx;
  const { glasses } = stage;
  stage.chairRoll = 13;
  lib.expr(ctx, "focus");
  motor.override("lean", 0.36);
  motor.override("headTilt", -0.12);
  motor.override("lidSlant", 0.3);
  motor.override("lid", 0.8);
  motor.override("eyeSize", 0.82);
  motor.override("smile", -0.55);
  propChin(ctx);
  const start = stage.time;
  const end = start + seconds;
  let pushAt = start + seconds * rng.range(0.45, 0.6);
  while (stage.time < end) {
    // 低着头，眼镜一点点往下滑。
    if (Number.isFinite(pushAt)) glasses.slipGoal = Math.min(1, (stage.time - start) / (pushAt - start));
    // 从左往右扫一行，再跳回下一行。
    const y = SCREEN.y + rng.range(-16, 20);
    motor.lookAt({ x: SCREEN.x - 18, y });
    yield 0.32;
    motor.lookAt({ x: SCREEN.x + 20, y: y + 1 });
    yield 0.5;
    if (stage.time >= pushAt) {
      pushAt = Number.POSITIVE_INFINITY;
      motor.override("gripR", null);
      yield* lib.reach(ctx, "R", () => glasses.bridge(motor.geometry.head), { spring: SPRING.gesture, tolerance: 1.6, speed: 40, timeout: 0.9 });
      glasses.pushUp();
      glasses.glint = 1;
      motor.kick("headTilt", -0.5);
      yield 0.22;
      propChin(ctx);
      if (rng.chance(0.7)) speech.say({ text: rng.chance(0.5) ? "…?" : "hmm…" }, 1.6);
    }
  }
}

/** 改一个要凑近了才看得出来的 bug：戴眼镜、凑近、皱眉、改、跑；改对了摘眼镜。 */
export function* debug(ctx: OfficeContext): Script {
  const { actor, motor, stage, rng } = ctx;
  const { work } = stage;
  if (!work.bug || !(yield* settleDown(ctx))) return;
  try {
    motor.lockFacing(1);
    motor.legSwing = 0.1;
    lib.expr(ctx, "focus");
    if (!(yield* wearGlasses(ctx))) return;
    for (let round = 0; round < 2 && work.bug; round += 1) {
      yield* peer(ctx, rng.range(4, 6.5));
      motor.clearOverrides();
      const typist = yield* handsOnKeys(ctx, 0.2);
      actor.cadence = TYPE_FPS;
      yield* typeSome(ctx, typist, Math.round(rng.range(8, 16)));
      if (yield* runIt(ctx, typist)) break;
    }
    if (work.bug) return;
    motor.clearOverrides();
    lib.expr(ctx, "neutral");
    yield* removeGlasses(ctx);
  } finally {
    lib.cleanup(ctx);
  }
}

// ---------------------------------------------------------------------------
// 喝咖啡、续杯
// ---------------------------------------------------------------------------

/** 端着杯子走路时，拿杯子的手停在身前哪儿（身体局部）。 */
export const CARRY: Vec2 = { x: 41, y: -33 };
/** 靠在椅背上、两口之间歇着的时候：端在胸前，不碰桌边的东西。 */
export const CRADLE: Vec2 = { x: 45, y: -42 };

/**
 * 伸手拿起桌上的杯子（滑近一点才够得着）。从这时起杯子就归这只手：中途被戳、被拎起来也一直端着，
 * 放回桌上（{@link returnMug}）才松手，或者被猛甩时脱手飞出去（behavior/office-antics.ts）。
 */
export function* takeMug(ctx: OfficeContext): Generator<Wait, boolean, number> {
  const { motor, stage } = ctx;
  const { mug } = stage;
  if (mug.heldBy(motor)) return true;
  stage.chairRoll = SCOOT;
  motor.lookAt(mug.rest);
  // 椅子先滑过去再伸手，不然人还在半路就先弯下腰去够。
  yield 0.22;
  if (!(yield* lib.grab(ctx, "R", mug))) return false;
  mug.carriedAt = CARRY;
  mug.aim = 0;
  return true;
}

/** 手里有杯子就放回桌上原来的地方。同事送来新的以后，旧的那只要是还没人收走，就拿新的把它顶下去。 */
export function* returnMug(ctx: OfficeContext): Script {
  const { motor, stage } = ctx;
  const { mug } = stage;
  const side = mug.holder?.side;
  if (!side || !mug.heldBy(motor)) return;
  motor.lockFacing(1);
  motor.override("lean", null);
  motor.override("headTilt", null);
  stage.chairRoll = SCOOT;
  motor.lookAt(mug.rest);
  if (stage.spareMug) yield* lib.reach(ctx, side, add(mug.rest, { x: -7, y: -3 }), { tolerance: 2, timeout: 2 });
  shoveOff(ctx, stage.spareMug);
  yield* lib.place(ctx, side, mug);
}

/** 占着地方的旧杯子：往右一顶，滚下桌去。 */
function shoveOff(ctx: OfficeContext, old: Mug | undefined): void {
  if (!old) return;
  const { effects, stage } = ctx;
  const at = old.point("center");
  effects.spawnLitter(old.fly(), at, { x: 95, y: -95 }).angle = 0;
  stage.remove(old);
}

/** 杯子歪多少（正的朝外、负的朝自己这边，弧度），按他朝哪边换成世界角度（{@link Mug} 的 aim）。 */
export const tilted = (ctx: OfficeContext, angle: number): number => (ctx.motor.mirror > 0 ? angle : Math.PI - angle);

/** 喝一口手里的（右手握着杯柄）：杯沿贴着嘴，仰着头往里倒。同事喝自己那杯也是这么喝。 */
export function* gulp(ctx: OfficeContext, mug: Mug): Script {
  const { motor } = ctx;
  const lips = (): Vec2 => {
    const { mouth, upperLip } = motor.geometry.head;
    return mix(upperLip, mouth, 0.5);
  };
  motor.override("eyeOpen", 0);
  motor.override("mouthOpen", 0.16);
  mug.aim = tilted(ctx, -0.12);
  yield* lib.reach(ctx, "R", () => mug.handForSip(lips()), { tolerance: 1, speed: 30, timeout: 2 });
  mug.aim = tilted(ctx, -0.6);
  motor.override("headTilt", -0.16 * motor.mirror);
  yield 0.55;
  for (let i = 0; i < 2; i += 1) {
    motor.kick("squash", 0.7);
    yield 0.4;
  }
  mug.sip();
  mug.aim = tilted(ctx, 0);
  motor.override("headTilt", -0.05 * motor.mirror);
  motor.override("mouthOpen", null);
}

/** 手里端着杯子，脚一蹬往后滑，靠到椅背上喝 `sips` 口，闭着眼回味。 */
export function* savour(ctx: OfficeContext, sips: number): Script {
  const { motor, speech, stage, rng } = ctx;
  const { mug } = stage;
  lib.holdLocal(ctx, "R", CRADLE, SPRING.reach);
  motor.lookAt(null);
  yield 0.35;
  stage.chairRoll = -6;
  motor.override("lean", -0.28);
  motor.override("headTilt", -0.05);
  motor.override("smile", 0.35);
  yield 0.8;
  for (let i = 0; i < sips; i += 1) {
    yield* gulp(ctx, mug);
    stage.work.sipped();
    lib.holdLocal(ctx, "R", CRADLE, SPRING.hold);
    motor.override("eyeCurve", 0.9);
    if (i === 0) speech.say({ text: "ahh~" }, 1.7);
    yield rng.range(1.3, 2.1);
  }
  motor.override("eyeOpen", null);
  motor.override("eyeCurve", null);
  motor.lookAt(SCREEN);
  yield 0.5;
}

/** 靠在椅背上喝一口（或者两口），闭着眼回味一下，再把杯子放回去接着干活。 */
export function* sip(ctx: OfficeContext): Script {
  const { motor, stage, rng } = ctx;
  const { mug } = stage;
  if (mug.gone || !(yield* settleDown(ctx, true))) return;
  try {
    motor.lockFacing(1);
    motor.legSwing = 0.2;
    if (!(yield* takeMug(ctx))) return;
    yield* savour(ctx, mug.sips > 1 && rng.chance(0.45) ? 2 : 1);
    yield* returnMug(ctx);
  } finally {
    lib.cleanup(ctx);
  }
}

/** 手里还端着杯子（喝到一半、续杯的路上被打断了）：坐好，放回桌上。 */
export function* putMugBack(ctx: OfficeContext): Script {
  try {
    yield* settleDown(ctx);
  } finally {
    lib.cleanup(ctx);
  }
}

/** 他在画面外倒水要多久（秒）。 */
const POURING: readonly [number, number] = [3.5, 6];
/** 外套搭在远侧的胳膊上，手停在身后哪儿（身体局部）。 */
const COAT_ARM: Vec2 = { x: -37, y: -31 };

/**
 * 椅背上搭着同事盖给他的外套：正好要出去，搭在胳膊上带去还。
 * 先从椅子上下来，站到椅子跟前，反手从椅背上拎起来——这时候椅背整个在他身后，看不见衣服换了一张图。
 */
function* takeCoat(ctx: OfficeContext): Script {
  const { motor, stage } = ctx;
  if (stage.hoodie?.place !== "chair") return;
  yield* lib.walkTo(ctx, stage.home.x);
  motor.face(1);
  yield* lib.reach(ctx, "L", () => chairGeometry(stage.chair).backTop, { tolerance: 3, speed: 60, timeout: 1.1 });
  if (stage.hoodie?.place !== "chair") return;
  stage.hoodie = null;
  lib.bringAlong(ctx, stage.bring(new ArmHoodie()), COAT_ARM, "L", -1);
  yield 0.35;
}

/** 杯子空了（或者被甩飞了）：起身走出画面，倒一杯热的回来，坐下放好。椅背上搭着同事的外套就顺路带去还。 */
export function* refill(ctx: OfficeContext, drink?: Drink): Script {
  const { motor, speech, stage, rng } = ctx;
  const { mug } = stage;
  try {
    if (!mug.gone && !mug.heldBy(motor)) {
      if (!(yield* settleDown(ctx, true))) return;
      motor.lockFacing(1);
      if (!(yield* takeMug(ctx))) return;
      // 端到眼前，歪过来往里瞅：空的。
      lib.holdLocal(ctx, "R", { x: 43, y: -47 }, SPRING.reach);
      mug.aim = -0.5;
      motor.lookAt(mug.point("top"));
      yield 0.8;
      lib.expr(ctx, "weary");
      speech.say({ text: "empty…" }, 1.6);
      yield 1.3;
      mug.aim = 0;
    } else if (mug.gone) {
      motor.lookAt(mug.rest);
      speech.say({ text: "…?" }, 1.2);
      yield 1;
    }
    lib.expr(ctx, "neutral");
    motor.lockFacing(null);
    motor.lookAt(null);
    lib.carry(ctx, mug);
    yield* takeCoat(ctx);

    // 沿着家那一排走出画面（往右就从桌子后面走过去），走近的那一头。
    stage.outing = true;
    const side = stage.exitSide();
    const outside = (): number => stage.exitX(side);
    motor.pace = 1.15;
    const out = yield* lib.walkToSpot(ctx, outside, { timeout: Math.abs(outside() - motor.root.x) / 44 + 10 });
    if (!out) return;
    // 在画面外：外套还给人家，倒水。工位这时候被拖动了，就再往外站站，别露出来。
    const coat = stage.coatOn(motor);
    if (coat) stage.remove(coat);
    motor.releaseHand("L");
    const ready = stage.time + rng.range(POURING[0], POURING[1]);
    while (stage.time < ready) {
      if (Math.abs(motor.root.x - outside()) > 3 && !motor.walking) motor.walkTo(outside());
      yield 0.25;
    }
    mug.fillUp(drink ?? (rng.chance(0.62) ? "coffee" : "tea"));
    if (!mug.heldBy(motor)) mug.attach(motor, "R");
    mug.carriedAt = CARRY;
    lib.carry(ctx, mug);

    // 端着热的走回来，小心别洒了。
    motor.pace = 0.95;
    motor.setExpression("happy");
    for (const x of stage.homeRoute(motor.root.x)) {
      motor.face(x >= motor.root.x ? 1 : -1);
      yield* lib.walkTo(ctx, x);
    }
    speech.say({ text: mug.drink === "tea" ? "tea time~" : "coffee…" }, 1.8);
    motor.pace = 1;
    yield* settleDown(ctx);
  } finally {
    motor.pace = 1;
    lib.cleanup(ctx);
  }
}

// ---------------------------------------------------------------------------
// 趴桌上睡
// ---------------------------------------------------------------------------

const SLEEP_TILT = 0.12;
const SLEEP_SQUASH = 0.05;
/** 往前趴的劲儿（弯腰角）：过了下巴碰着桌面的地方，头就实实在在搁在上面，后背起伏时也一直贴着。 */
const SLUMP = 0.8;
/** 睡着时的呼吸比平常深这么多，也跟着慢下来。 */
const SLEEP_BREATH = 1.6;
/** 趴着时远侧的手软塌塌摊在键盘上（手腕的世界坐标、手指耷拉的方向）；近侧的手不使劲，从肩膀垂到桌沿底下。 */
const SPRAWL = { wrist: { x: 188.5, y: 143.8 }, fingers: 0.75 } as const;

/** 有人来过、又没人看着，他最多接着睡这么久（秒）。 */
const SLEEP_IN = 12 * 3600;

/**
 * 睡到什么时候：睡够了（困意退光了），或者睡了 `seconds` 秒。
 * 有同事正趁他睡着替他干活（cast/office/nightshift.ts），就一直睡到人家走了；那时候屏幕前要是没人，
 * 就接着睡到你回来：你一动鼠标，过一两秒他才醒，正好让你看见。
 */
function* sleep(ctx: OfficeContext, seconds: number): Script {
  const { stage, rng } = ctx;
  const { work, viewer } = stage;
  const end = stage.time + seconds;
  yield* until(() => !stage.helping && (stage.surprise !== null || work.fatigue <= 0.04 || stage.time >= end));
  if (!stage.surprise) return;
  yield* until(() => !(stage.company?.busy ?? false), 20);
  yield rng.range(2, 3.4);
  if (!stage.surprise.unseen) return;
  yield* until(() => viewer.idle < 1.5, SLEEP_IN);
  yield rng.range(1.2, 2.4);
}

/** 困得不行：打哈欠、点头，往前一趴睡着了。睡够了（或者睡了 `seconds` 秒）醒来，卡住的 bug 说不定有了思路。 */
export function* nap(ctx: OfficeContext, seconds = 180): Script {
  const { actor, motor, speech, stage, rng } = ctx;
  const { work } = stage;
  if (!(yield* settleDown(ctx))) return;
  try {
    motor.lockFacing(1);
    motor.legSwing = 0.08;
    lib.expr(ctx, "weary");
    yield* removeGlasses(ctx);
    motor.lookAt(SCREEN);
    yield 0.7;
    // 打个大哈欠。
    motor.override("eyeOpen", 0);
    motor.override("mouthOpen", 0.95);
    motor.override("mouthWide", 0.7);
    motor.override("headTilt", -0.16);
    yield 1.25;
    motor.override("mouthOpen", null);
    motor.override("mouthWide", null);
    motor.override("headTilt", null);
    motor.override("eyeOpen", 0.35);
    yield 0.5;
    // 点头：一沉、又撑住。
    for (let i = 0; i < 2; i += 1) {
      motor.override("eyeOpen", 0);
      motor.override("lean", 0.16 + i * 0.07);
      motor.override("headTilt", 0.12);
      yield 0.65;
      motor.override("eyeOpen", 0.45);
      motor.override("lean", 0.05);
      motor.override("headTilt", 0);
      motor.kick("squash", -1.2);
      yield 0.5;
    }
    // 撑不住了，往前一趴：脸搁在键盘上，下巴的描边正好挨着桌面。
    stage.chairRoll = 7;
    motor.override("eyeOpen", 0);
    motor.override("eyeCurve", -0.25);
    motor.override("tuck", 1);
    motor.aimFingers("L", SPRAWL.fingers);
    // 键盘要是被人从手底下抽走了，手就落到桌面上。
    const dropped = (): number => KEYBOARD.height * clamp01(stage.keyboard.pull * 4);
    motor.setHandGoal("L", { kind: "world", at: () => add(SPRAWL.wrist, { x: stage.shake.x, y: stage.shake.y + dropped() }) }, SPRING.reach);
    motor.releaseHand("R");
    motor.override("headTilt", SLEEP_TILT);
    motor.override("squash", SLEEP_SQUASH);
    motor.lookAt({ x: 190, y: 150 });
    motor.restHead(() => stage.splitY() - motor.geometry.lineWidth / 2);
    motor.override("lean", SLUMP);
    yield* until(() => motor.headResting, 1);
    // 脸砸在键盘上：桌子一震，蹦出一串乱码。
    stage.jolt(SPRAWL.wrist.x, 0.4);
    stage.pops.burst(rng);
    motor.kick("squash", 1.4);
    motor.override("breath", SLEEP_BREATH);
    yield 0.9;
    lib.expr(ctx, "sleepy");
    motor.setMark("zzz", 1);
    work.asleep = true;
    yield 1.2;
    actor.cadence = SLEEP_FPS;
    yield* sleep(ctx, seconds);

    // 醒了。
    actor.cadence = null;
    work.asleep = false;
    motor.setMark("zzz", 0);
    const idea = work.wake();
    if (stage.surprise) {
      // 睡着的时候有人来过：迷迷糊糊睁开眼，接下来就看见了（motion/office-discover.ts）。
      motor.override("eyeOpen", 0.3);
      yield 0.8;
    } else if (idea) {
      motor.clearOverrides();
      motor.releaseHand("L");
      motor.releaseHand("R");
      motor.kick("squash", -3.4);
      lib.expr(ctx, "shocked");
      speech.say({ text: "aha!" }, 1.8);
      yield 1.3;
    } else {
      motor.override("eyeOpen", 0.3);
      yield 0.6;
      motor.clearOverrides();
      motor.releaseHand("L");
      motor.releaseHand("R");
      lib.expr(ctx, "weary");
      yield 0.6;
      yield* lib.stretch(ctx);
    }
  } finally {
    lib.cleanup(ctx);
  }
}

// ---------------------------------------------------------------------------
// 交工单
// ---------------------------------------------------------------------------

/** 写完了：手高高扬起来，重重敲下最后一个回车，往椅背上一靠。 */
export function* ship(ctx: OfficeContext): Script {
  const { motor, speech, stage, rng, effects } = ctx;
  if (!(yield* settleDown(ctx))) return;
  try {
    const typist = yield* handsOnKeys(ctx);
    typist.rest();
    yield 0.35;
    lib.expr(ctx, "smug");
    motor.override("lean", -0.04);
    motor.aimFingers("R", -0.6);
    lib.holdLocal(ctx, "R", { x: 41, y: -74 }, SPRING.gesture);
    yield 0.55;
    motor.override("lean", 0.12);
    motor.aimFingers("R", TYPE_FINGERS);
    typist.enter(0);
    motor.setHandGoal("R", { kind: "world", at: () => typist.wrist("R") }, { f: 6, z: 0.8, r: 1 });
    yield 0.13;
    motor.kick("squash", 2.6);
    stage.pops.word(rng, true);
    stage.jolt(typist.wrist("R").x, 0.3);
    yield 0.4;
    stage.work.ship();
    tossFiles(ctx);
    motor.clearOverrides();
    motor.releaseHand("L");
    motor.releaseHand("R");
    lib.expr(ctx, "happy");
    speech.say({ text: rng.chance(0.6) ? "ship it!" : "done!" }, 2.2);
    effects.sparkle({ x: 188, y: 104 }, 4);
    stage.chairRoll = -4;
    motor.override("lean", -0.2);
    lib.holdLocal(ctx, "L", { x: -38, y: -76 }, SPRING.gesture);
    lib.holdLocal(ctx, "R", { x: 42, y: -73 }, SPRING.gesture);
    yield 1;
    motor.releaseHand("L");
    motor.releaseHand("R");
    yield 1.1;
  } finally {
    lib.cleanup(ctx);
  }
}

/** 交掉了：同事撂在桌上的那摞文件一把扬了，纸片满天飞。 */
function tossFiles(ctx: OfficeContext): void {
  const { stage, effects, rng } = ctx;
  const { pile } = stage;
  if (!pile) return;
  const at = pile.point("top");
  stage.remove(pile);
  const sheets = OFFICE_SUPPLIES.filter((s) => s.kind === "sheet");
  for (let i = 0; i < 10; i += 1) {
    effects.spawnLitter(rng.pick(sheets), { x: at.x + rng.range(-7, 7), y: at.y + rng.range(0, 9) }, { x: rng.range(-190, 190), y: -rng.range(190, 360) });
  }
}

/** 靠着歇的时候右手搭在肚子上哪儿（身体局部）。 */
export const BELLY: Vec2 = { x: 12, y: -34 };

/** 往椅背上一靠，一只手抱着后脑勺、一只手在肚子上打拍子，望着天花板晃一晃椅子。 */
export function* kickBack(ctx: OfficeContext): Script {
  const { motor, stage, rng } = ctx;
  if (!(yield* settleDown(ctx))) return;
  try {
    motor.lockFacing(1);
    motor.legSwing = 0.5;
    stage.chairRoll = -5;
    motor.override("lean", -0.24);
    motor.override("headTilt", -0.08);
    motor.setHandGoal("L", { kind: "local", at: { x: -24, y: -63 }, behind: true }, SPRING.reach);
    // 近侧的手举过头顶就得横穿过脸，搭在肚子上。
    lib.holdLocal(ctx, "R", BELLY, SPRING.reach);
    motor.lookAt({ x: motor.root.x + 40, y: motor.root.y - 150 });
    lib.expr(ctx, rng.chance(0.5) ? "whistle" : "smug");
    yield 1;
    for (let beat = 0; beat < 10; beat += 1) {
      if (beat % 2 === 0) stage.chairRoll = beat % 4 === 0 ? -2.5 : -5.5;
      lib.holdLocal(ctx, "R", beat % 2 === 0 ? { x: BELLY.x, y: BELLY.y - 4 } : BELLY, SPRING.gesture);
      yield 0.38;
    }
  } finally {
    lib.cleanup(ctx);
  }
}
