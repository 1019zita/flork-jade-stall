import { SPRING } from "../../core/dynamics";
import { clamp, lerp, type Vec2 } from "../../core/math";
import * as lib from "../../motion/action-library";
import { until, type Script } from "../../motion/actions";
import { settleDown, type OfficeContext } from "../../motion/office-actions";
import { onHead } from "../../rig/solve";
import { PaperPlane, type FlightPose } from "../../scene/guest-props";
import type { OfficeScene } from "../../scene/office-scene";
import { COLLEAGUES } from "../colleagues";
import { arrive, giveUp, keepSpot, watch } from "../duet";
import { bounce, FRONT_X, headOf, receiving, roomySide, take, type OfficeDirector, type OfficeVisit } from "./common";
import { hourIn } from "./hours";

/**
 * 纸飞机约饭：同事远远地站住，“psst!”，一架纸飞机划一道弧线正中他脑袋；他捡起来一看——“lunch?”“yes!!”，
 * 丢下手里的活跟着就走了，过一会儿才“so full~”地回来。
 *
 * 飞机飞着的时候，两头都是活的：从扔的人手里出来，追着他的脑袋去（他正探身、正往后靠都打得中）。
 * 打中的时候他腾不出手（刚好被拎起来了），飞机就掉在地上。
 */

const { buddy } = COLLEAGUES;
/** 站多远扔（世界单位，离他坐的地方）；左边、右边（要越过整张桌子）不一样。地方不够就站近点，近过 MIN_THROW 就不演。 */
const THROW_FROM = { left: 172, right: 200 } as const;
const MIN_THROW = 100;
/** 出屏幕边留这么多：整个人站在屏幕里。 */
const MARGIN = 32;
/** 捏着飞机走、往后一引、甩出去（右手，身体局部）。 */
const PINCH: Vec2 = { x: 40, y: -50 };
const WIND_UP: Vec2 = { x: 16, y: -78 };
const FOLLOW: Vec2 = { x: 57, y: -68 };
/** 机头比握点靠前这么多（世界单位）。 */
const NOSE = 11;
/** 打在脑袋的哪儿（母版静止坐标）：后脑勺、脑门。 */
const BACK_OF_HEAD: Vec2 = { x: -19, y: -61 };
const FOREHEAD: Vec2 = { x: 26, y: -70 };
/** 弹起来翻着跟头落进他手里（右手，身体局部），端到眼前看。 */
const CATCH: Vec2 = { x: 39, y: -52 };
const READ: Vec2 = { x: 44, y: -49 };
/** 两个人走在一起时隔多远。 */
const ABREAST = 62;
/** 吃一顿饭多久（秒）：在画面外面。吃饱了缓过来这么多。 */
const EATING: readonly [number, number] = [7, 11];
const RESTED = 0.25;
/** 饭点（点钟）：这时候来约饭的机会大得多。刚吃过就先不约（秒）。 */
const NOON: readonly [number, number] = [11.4, 13.2];
const FULL_FOR = 25 * 60;

/** 两个人对到哪儿了。 */
interface Invitation {
  /** 他看完了飞机、约他的人开口了、他答应了、约他的人不约了。 */
  read: boolean;
  asked: boolean;
  coming: boolean;
  off: boolean;
}

/** 站在哪儿扔。 */
function throwFrom(scene: OfficeScene, side: -1 | 1): number {
  const b = scene.bounds();
  const { x } = scene.home;
  return side < 0 ? Math.max(b.left + MARGIN, x - THROW_FROM.left) : Math.min(b.right - MARGIN, x + THROW_FROM.right);
}

export function lunchVisit(scene: OfficeScene): OfficeVisit {
  /** 从桌子右边扔，人要整个站到桌子外面去。 */
  const roomy = (): boolean => {
    const side = roomySide(scene);
    const x = throwFrom(scene, side);
    return Math.abs(x - scene.home.x) > MIN_THROW && (side < 0 || x > FRONT_X + 50);
  };
  /** 上一回约他是什么时候（场景时钟）。 */
  let last = Number.NEGATIVE_INFINITY;
  return {
    name: "lunch",
    possible: (director) => receiving(director) && roomy(),
    due: () => scene.time - last > FULL_FOR,
    weight: () => (hourIn(NOON) ? 5 : 0.4),
    begin(director) {
      last = scene.time;
      const side = roomySide(scene);
      director.enter(side, buddy.id, (ctx) => invite(ctx, director, side), buddy);
    },
  };
}

// ---------------------------------------------------------------------------
// 约他的人
// ---------------------------------------------------------------------------

function* invite(ctx: OfficeContext, director: OfficeDirector, side: -1 | 1): Script {
  const { motor, speech, stage, effects } = ctx;
  const { host, cue } = director;
  const plane = stage.bring(new PaperPlane());
  lib.bringAlong(ctx, plane, PINCH);
  const talk: Invitation = { read: false, asked: false, coming: false, off: false };
  const spot = (): number => throwFrom(stage, side);
  const toward = side < 0 ? 1 : -1;
  try {
    lib.expr(ctx, "smug");
    if (!(yield* arrive(ctx, spot, toward))) return;
    motor.lookAt(headOf(host)());
    speech.say({ text: "psst!" }, 1.5);
    yield 1;
    // 等他腾得出手：正端着杯子、被人摸着头的时候扔过去没人接。
    const free = (): boolean => cue.available && !stage.mug.held && !stage.glasses.held;
    let ready = 0;
    for (let waited = 0; ready < 0.25; ) {
      if (waited > 20) {
        yield* giveUp(ctx);
        return;
      }
      ready = keepSpot(motor, spot(), toward) && free() ? ready + (yield null) : 0;
      if (ready === 0) waited += yield null;
    }
    // 往后一引，瞄一瞄，甩出去。
    lib.expr(ctx, "focus");
    plane.carriedAt = { ...WIND_UP };
    lib.carry(ctx, plane, SPRING.reach);
    motor.override("lean", -0.16 * toward);
    yield 0.62;
    motor.override("lean", 0.14 * toward);
    motor.kick("squash", 1.6);
    lib.holdLocal(ctx, "R", FOLLOW, SPRING.gesture);
    yield 0.1;
    plane.fly(flightTo(ctx, plane, host, side), 1.2);
    motor.override("gripR", null);
    motor.override("spreadR", 1);
    motor.lookAt(null);
    yield* watch(ctx, () => plane.pos, () => !plane.flying, 2);
    motor.override("spreadR", null);
    motor.releaseHand("R");
    motor.override("lean", null);
    // 正中脑袋。
    effects.clap(plane.point("tip"), 6);
    if (!cue.cue("lunch", called(host, ctx, plane, side, talk))) {
      crash(ctx, plane, { x: 30 * toward, y: -40 });
      yield* giveUp(ctx);
      return;
    }
    lib.expr(ctx, "happy");
    if (!(yield* watch(ctx, headOf(host), () => talk.read || talk.off, 6)) || talk.off) {
      yield* giveUp(ctx);
      return;
    }
    speech.say({ text: "lunch?" }, 2);
    talk.asked = true;
    yield* lib.waveHand(ctx, 4);
    // 等他走到跟前，一起走。
    yield* until(() => talk.coming || talk.off, 4);
    if (!talk.coming) {
      yield* giveUp(ctx);
      return;
    }
    motor.kick("squash", -2);
    yield* watch(ctx, headOf(host), () => talk.off || Math.abs(host.motor.root.x - motor.root.x) < ABREAST, 14);
  } finally {
    talk.off = true;
    if (!plane.held && stage.allProps().includes(plane) && host.actor.runner.name !== "lunch") crash(ctx, plane, { x: 20 * toward, y: -20 });
    lib.settle(ctx);
  }
}

/** 从手里飞到他脑袋上的那道弧线：起点跟着扔的人、终点追着他的脑袋，航向是弧线的切线。 */
function flightTo(ctx: OfficeContext, plane: PaperPlane, host: OfficeContext, side: -1 | 1): (t: number) => FlightPose {
  const { motor } = ctx;
  const start = { x: plane.pos.x - motor.root.x, y: plane.pos.y };
  const dir = -side;
  const hit = side < 0 ? BACK_OF_HEAD : FOREHEAD;
  return (t) => {
    const from = { x: motor.root.x + start.x, y: start.y };
    const head = onHead(host.motor.geometry.head, hit);
    // 俯冲下来扎在他头上：落点往回退一个机头的长度。
    const to = { x: head.x - dir * NOSE * 0.86, y: head.y - NOSE * 0.5 };
    const far = Math.abs(to.x - from.x);
    const lift = 26 + far * 0.2;
    const a = { x: from.x + dir * far * 0.32, y: from.y - lift };
    const b = { x: to.x - dir * far * 0.26, y: to.y - lift * 0.9 };
    // 出手快，半空里慢下来滑一段，再扎下去。
    const u = t + 0.09 * Math.sin(t * Math.PI * 2);
    return { at: bezier(from, a, b, to, u), heading: tangent(from, a, b, to, u) + 0.05 * Math.sin(t * 17) };
  };
}

function bezier(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const s = 1 - t;
  const w = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
  return { x: p0.x * w[0] + p1.x * w[1] + p2.x * w[2] + p3.x * w[3], y: p0.y * w[0] + p1.y * w[1] + p2.y * w[2] + p3.y * w[3] };
}

/** 弧线在 `t` 处的走向（弧度）。 */
function tangent(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): number {
  const s = clamp(t, 0.02, 0.98);
  const a = bezier(p0, p1, p2, p3, s - 0.01);
  const b = bezier(p0, p1, p2, p3, s + 0.01);
  return Math.atan2(b.y - a.y, b.x - a.x);
}

/** 没人接、扔掉了：飘下来躺在地上。 */
function crash(ctx: OfficeContext, plane: PaperPlane, vel: Vec2): void {
  plane.land();
  ctx.stage.remove(plane);
  ctx.effects.spawnLitter(PaperPlane.dropped, plane.pos, vel);
}

// ---------------------------------------------------------------------------
// 他
// ---------------------------------------------------------------------------

/** 主角那一半：脑袋挨了一下，转过来接住弹起来的飞机，看一眼，答应了就跟着走，吃饱了回来。 */
function* called(host: OfficeContext, guest: OfficeContext, plane: PaperPlane, side: -1 | 1, talk: Invitation): Script {
  const { motor, speech, stage, rng } = host;
  try {
    // 咚：脑袋一歪。
    lib.expr(host, "shocked");
    motor.setMark("exclaim", 1);
    motor.kick("headTilt", -side * 2.2);
    motor.kick("squash", 2.4);
    motor.lockFacing(side);
    motor.legSwing = 0.15;
    motor.override("spreadR", 0.9);
    lib.holdLocal(host, "R", CATCH, SPRING.gesture);
    plane.fly(tumbleTo(host, plane), 0.85);
    if (!(yield* until(() => !plane.flying, 1.5))) return;
    take(host, "R", plane);
    motor.override("spreadR", null);
    motor.setMark("exclaim", null);
    // 端到眼前看看写了什么。
    lib.expr(host, "curious");
    lib.holdLocal(host, "R", READ, SPRING.reach);
    motor.lookAt(plane.point("center"));
    yield 1.05;
    talk.read = true;
    motor.lookAt(headOf(guest)());
    if (!(yield* until(() => talk.asked, 3)) || talk.off) return;
    yield 0.75;
    // 当然去！
    lib.expr(host, "happy");
    talk.coming = true;
    speech.say({ text: "yes!!" }, 1.8);
    crash(host, plane, { x: -side * rng.range(60, 110), y: -rng.range(120, 170) });
    motor.override("gripR", null);
    motor.releaseHand("R");
    yield* bounce(host, 2);
    yield* outForLunch(host, side);
  } finally {
    if (stage.allProps().includes(plane)) crash(host, plane, { x: -side * 30, y: -60 });
    motor.pace = 1;
    lib.cleanup(host);
  }
}

/** 脑袋上弹起来，翻一个跟头，落进他伸出来的手里。 */
function tumbleTo(host: OfficeContext, plane: PaperPlane): (t: number) => FlightPose {
  const from = { ...plane.pos };
  const heading = plane.fx < 0 ? plane.angle + Math.PI : plane.angle;
  const spin = -Math.sign(plane.fx) * Math.PI * 2;
  return (t) => {
    const hand = host.motor.handEnd("R");
    const rise = 4 * t * (1 - t);
    return { at: { x: lerp(from.x, hand.x, t), y: lerp(from.y, hand.y, t * t) - 17 * rise }, heading, tumble: spin * t };
  };
}

/** 跟着走出画面，过一阵子吃饱了回来坐下。 */
function* outForLunch(host: OfficeContext, side: -1 | 1): Script {
  const { motor, speech, stage, rng } = host;
  const { work } = stage;
  motor.lockFacing(null);
  motor.lookAt(null);
  stage.outing = true;
  const outside = (): number => stage.exitX(side);
  motor.pace = 1.35;
  const out = yield* lib.walkToSpot(host, outside, { timeout: Math.abs(outside() - motor.root.x) / 44 + 10 });
  if (!out) return;
  const back = stage.time + rng.range(EATING[0], EATING[1]);
  while (stage.time < back) {
    if (Math.abs(motor.root.x - outside()) > 3 && !motor.walking) motor.walkTo(outside());
    yield 0.25;
  }
  work.fatigue = Math.max(0, work.fatigue - RESTED);
  // 吃撑了，慢慢走回来。
  motor.pace = 0.95;
  lib.expr(host, "happy");
  for (const x of stage.homeRoute(motor.root.x)) {
    motor.face(x >= motor.root.x ? 1 : -1);
    yield* lib.walkTo(host, x);
  }
  speech.say({ text: "so full~" }, 2);
  motor.pace = 1;
  yield* settleDown(host);
}
