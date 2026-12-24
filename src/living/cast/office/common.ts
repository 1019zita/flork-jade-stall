import type { Vec2 } from "../../core/math";
import * as lib from "../../motion/action-library";
import { until, type Script, type Wait } from "../../motion/actions";
import { settleDown, type OfficeContext } from "../../motion/office-actions";
import type { Flyer } from "../../scene/guest-props";
import type { OfficeScene } from "../../scene/office-scene";
import type { Prop } from "../../scene/props";
import type { Side } from "../../rig/flork-model";
import type { Director, Visit } from "../director";

/** 工位上几场来访戏共用的：站位、他眼下能不能见客、两个人都用得上的小动作。 */

export type OfficeDirector = Director<OfficeScene>;
export type OfficeVisit = Visit<OfficeScene>;

/** 站位 A：桌子右前方，隔着桌角把东西递过来（人在布景前面，朝左）。 */
export const FRONT_X = 242;
/** 站位 B：他身后（朝右），他连人带椅转过来。 */
const BEHIND_X = 50;
/** 身体半宽（个头是 1 时），再离屏幕边留一点。 */
const HALF_BODY = 29;

/** 站位 B 的位置：工位拖到屏幕最左边时往右让一让，整个人还站在屏幕里。 */
export function behindX(scene: OfficeScene, scale: number, x = BEHIND_X): number {
  return Math.max(x, scene.bounds().left + HALF_BODY * scale + 2);
}

/** 这些时候不去打扰他：趴着睡、出去倒水、正累得不行往回走。 */
const DO_NOT_DISTURB: ReadonlySet<string> = new Set(["nap", "refill", "coffee", "tea", "weary"]);

/** 他眼下能见客：全屏（有地方让人走进来）、在工位上、醒着、没有睡醒了还没弄明白的事、手上没有放不下的事。 */
export function receiving(director: OfficeDirector): boolean {
  const { stage, actor, motor } = director.host;
  if (!stage.screen || stage.work.asleep || stage.outing || stage.surprise || stage.coatOn(motor)) return false;
  return director.cue.available && !DO_NOT_DISTURB.has(actor.runner.name ?? "");
}

/** 工位哪一边地方大（-1 左、1 右）：要走远一点的戏在那边演。 */
export function roomySide(scene: OfficeScene): -1 | 1 {
  const b = scene.bounds();
  return scene.home.x - b.left > b.right - FRONT_X ? -1 : 1;
}

export const headOf = (ctx: OfficeContext): (() => Vec2) => () => ctx.motor.geometry.head.center;

/** 坐在椅子上连人带椅转过来朝着站位 B 的人（滑近桌子一点，两个人中间留出地方）。坐不下去返回 false。 */
export function* turnToVisitor(host: OfficeContext, visitor: OfficeContext, roll = 15): Generator<Wait, boolean, number> {
  if (!(yield* settleDown(host))) return false;
  const { motor, stage } = host;
  motor.legSwing = 0.15;
  stage.chairRoll = roll;
  motor.lockFacing(-1);
  motor.lookAt(headOf(visitor)());
  yield* until(() => motor.channel("facing") < -0.9, 1.2);
  return true;
}

/** 转回去朝着桌子。 */
export function* turnBack(host: OfficeContext): Script {
  const { motor, stage } = host;
  motor.lookAt(null);
  motor.lockFacing(1);
  stage.chairRoll = 0;
  yield* until(() => motor.channel("facing") > 0.9, 1.2);
}

/** 拿起搁着的一件东西：手够到它的握点就攥住，画面上不翻面、不跳。没够着返回 false。 */
export function* pickUp(ctx: OfficeContext, side: Side, prop: Prop, at: () => Vec2 = () => prop.pos): Generator<Wait, boolean, number> {
  const { motor } = ctx;
  const [spread, grip] = side === "L" ? (["spreadL", "gripL"] as const) : (["spreadR", "gripR"] as const);
  motor.override(spread, 0.8);
  const arrived = yield* lib.reach(ctx, side, at, { tolerance: 1.2, speed: 18, timeout: 3 });
  motor.override(spread, null);
  if (!arrived) return false;
  take(ctx, side, prop);
  motor.kick(grip, 4);
  return true;
}

/** 攥住：这件东西归这只手了（从桌上、从别人手里都一样）。 */
export function take(ctx: OfficeContext, side: Side, prop: Prop): void {
  prop.handTo(ctx.motor, side);
  ctx.motor.override(side === "L" ? "gripL" : "gripR", 1);
}

/** 飞着的东西没人接、不要了：从半空掉下来，躺在地上。 */
export function crash(ctx: OfficeContext, thing: Flyer, vel: Vec2): void {
  thing.land();
  ctx.stage.remove(thing);
  ctx.effects.spawnLitter(thing.dropped, thing.pos, vel);
}

/** 高兴得蹦两下（脚不离地，身子一伸一缩）。 */
export function* bounce(ctx: OfficeContext, times = 3): Script {
  for (let i = 0; i < times; i += 1) {
    ctx.motor.kick("squash", -3.4);
    yield 0.2;
    ctx.motor.kick("squash", 2.2);
    yield 0.18;
  }
}

/** 点两下头。 */
export function* nod(ctx: OfficeContext, times = 2): Script {
  for (let i = 0; i < times; i += 1) {
    ctx.motor.kick("headTilt", 1.5 * ctx.motor.mirror);
    yield 0.26;
  }
}

/** 往前倾（负的是往后仰）、低头（负的是抬头），弧度：按他朝哪边换算（姿态通道是世界方向的）。null 恢复。 */
export function pose(ctx: OfficeContext, { lean, tilt }: { lean?: number | null; tilt?: number | null }): void {
  const { motor } = ctx;
  if (lean !== undefined) motor.override("lean", lean === null ? null : lean * motor.mirror);
  if (tilt !== undefined) motor.override("headTilt", tilt === null ? null : tilt * motor.mirror);
}
