import { SPRING, type SpringSpec } from "../../core/dynamics";
import { lerp, mix, type Vec2 } from "../../core/math";
import * as lib from "../../motion/action-library";
import { until, type Script } from "../../motion/actions";
import { handsOnKeys, settleDown, TYPE_FPS, type OfficeContext, type Typist } from "../../motion/office-actions";
import { SIDES } from "../../rig/flork-model";
import { Kernel, Popcorn, SPILT_POPCORN, type FlightPose } from "../../scene/guest-props";
import type { OfficeScene } from "../../scene/office-scene";
import { COLLEAGUES } from "../colleagues";
import { arrive, duet, giveUp, watch } from "../duet";
import { behindX, bounce, crash, headOf, nod, pose, receiving, turnBack, turnToVisitor, type OfficeDirector, type OfficeVisit } from "./common";

/**
 * 一起看片子：他正靠着椅子偷偷看片子，身后来了脚步声——“!!!”，屏幕啪地切回代码，坐直了一通狂敲。
 * 来的是戴毛线帽的朋友，瞅瞅屏幕、瞅瞅他，把怀里的爆米花递过来：“carry on”。
 *
 * 于是两个人接着看：朋友把桶一颠，蹦一颗进自己嘴里；再一颠，越过他的脑袋，他仰着脖子接住。
 * 演到要出事的地方，屏幕一暗，两个人都凑上去……满屏一闪，爆米花撒了一地，笑成一团。
 */

const { beanie } = COLLEAGUES;
/** 来人离站位还有这么远时，他听见脚步声。 */
const HEARD = 74;
/** 慢悠悠地走过来。 */
const STROLL = 0.92;
/** 他看着屏幕的哪儿：靠着看，比写代码时看得高一点。 */
const PICTURE: Vec2 = { x: 200, y: 118 };

/** 抱着桶、递过去、看得紧张时往怀里一搂、吓得往上一扬（右手，身体局部；远侧的手托着桶，太远了够不着）。 */
const HUG: Vec2 = { x: 37, y: -29 };
const OFFER: Vec2 = { x: 45, y: -34 };
const CLUTCH: Vec2 = { x: 33, y: -34 };
const FLING: Vec2 = { x: 49, y: -51 };
/** 颠一下：先往下沉，再往上一送（世界单位）。 */
const DIP = 4;
const TOSS = 10;
/** 一颗爆米花飞多久（秒），比起落两头高出多少（世界单位）：进自己嘴里的，越过他脑袋的。 */
const OWN = { seconds: 0.6, rise: 25 } as const;
const SHARED = { seconds: 0.85, rise: 47 } as const;
/** 弧线往脸前头鼓出去这么多（世界单位）：不贴着鼻梁滑下来。 */
const FRONTAL = 9;
/** 撒出来多少颗。 */
const SPILL = 13;
/** 他屏着气看的时候，两只手在胸前攥在一起；笑得直不起腰，两只手捧着肚子（身体局部）。 */
const WRUNG = { L: { x: 41, y: -34 }, R: { x: 43, y: -38 } } as const;
const SIDES_ACHE = { L: { x: -5, y: -28 }, R: { x: 11, y: -33 } } as const;

/** 演到哪儿了：两个人照着它互相等。 */
interface Show {
  /** 来人离站位还有多远。 */
  readonly distance: () => number;
  /** 来人看清屏幕上是什么了；人走了（被拎走了）。 */
  seen: boolean;
  gone: boolean;
  /** 爆米花递到跟前了；他看见是爆米花，松了口气。 */
  offered: boolean;
  relieved: boolean;
  /** 片子：没放、放着、暗下来要出事了、吓完了。 */
  film: "off" | "on" | "tense" | "over";
  /** 扔给他的那一颗：还没扔、要扔了、他张好嘴了、吃到了。 */
  treat: "none" | "coming" | "ready" | "eaten";
  /** 正飞着的那一颗：两个人都盯着它。 */
  kernel: Kernel | null;
}

export function filmVisit(scene: OfficeScene): OfficeVisit {
  return {
    name: "film",
    possible: receiving,
    due: () => true,
    weight: () => 0.9,
    begin(director) {
      const spot = (): number => behindX(scene, beanie.scale);
      director.enter(-1, beanie.id, (ctx) => dropBy(ctx, director, spot), beanie);
    },
  };
}

// ---------------------------------------------------------------------------
// 端着爆米花来的朋友
// ---------------------------------------------------------------------------

function* dropBy(ctx: OfficeContext, director: OfficeDirector, spot: () => number): Script {
  const { motor, speech, stage } = ctx;
  const { host, cue } = director;
  const tub = stage.bring(new Popcorn());
  lib.bringAlong(ctx, tub, HUG);
  const distance = (): number => Math.abs(motor.root.x - spot());
  const show: Show = { distance, seen: false, gone: false, offered: false, relieved: false, film: "off", treat: "none", kernel: null };
  try {
    // 人还没走近，他先偷偷看上了。
    cue.cue("slack", sneakPeek(host, show));
    lib.expr(ctx, "happy");
    const far = distance();
    if (far > 210 && !(yield* arrive(ctx, () => spot() - 150, 1))) return;
    motor.pace = STROLL;
    if (!(yield* lib.walkToSpot(ctx, spot, { timeout: far / 30 + 12 }))) return;
    motor.pace = 1;
    motor.face(1);
    // 瞅瞅屏幕，再瞅瞅他。
    lib.expr(ctx, "skeptical");
    motor.lookAt(PICTURE);
    pose(ctx, { lean: 0.1 });
    speech.say({ text: "hmm…" }, 1.6);
    yield 1.3;
    yield* watch(ctx, headOf(host), () => false, 0.7);
    pose(ctx, { lean: null });
    show.seen = true;
    const done = yield* duet(ctx, director, {
      name: "film",
      spot,
      facing: 1,
      settled: () => show.film === "over",
      host: () => {
        show.film = "off";
        show.treat = "none";
        return enjoy(host, ctx, show);
      },
      guest: () => share(ctx, host, tub, show),
    });
    if (!done) {
      yield* giveUp(ctx);
      return;
    }
    lib.expr(ctx, "happy");
    motor.lookAt(headOf(host)());
    speech.say({ text: "bye!" }, 1.6);
    // 腾出远侧的手挥一挥，桶夹在另一只手里。
    motor.override("tuck", null);
    yield* lib.waveHand(ctx, 4, "L");
  } finally {
    motor.pace = 1;
    show.gone = true;
    lib.settle(ctx);
  }
}

/** 桶抱到身体局部的 `at`：手和桶一起过去。 */
function hold(ctx: OfficeContext, tub: Popcorn, at: Vec2, spring: SpringSpec = SPRING.reach): void {
  tub.carriedAt = { ...at };
  lib.carry(ctx, tub, spring);
}

/** 朋友那一半：递爆米花，一起看，一颗自己吃、一颗扔给他，然后一起被吓一跳。 */
function* share(ctx: OfficeContext, host: OfficeContext, tub: Popcorn, show: Show): Script {
  const { motor, speech } = ctx;
  if (!show.relieved) {
    lib.expr(ctx, "happy");
    motor.lookAt(headOf(host)());
    hold(ctx, tub, OFFER);
    yield 0.45;
    show.offered = true;
    speech.say({ text: "carry on" }, 1.5);
    if (!(yield* until(() => show.relieved, 9))) return;
    hold(ctx, tub, HUG);
  }
  if (!(yield* until(() => show.film === "on", 6))) return;
  lib.expr(ctx, "smug");
  motor.lookAt(PICTURE);
  yield 0.8;
  yield* flip(ctx, tub, ctx, OWN, show);
  yield* munch(ctx);
  // 看你也来一颗。
  lib.expr(ctx, "happy");
  motor.lookAt(headOf(host)());
  show.treat = "coming";
  if (yield* until(() => show.treat === "ready", 3)) {
    yield* flip(ctx, tub, host, SHARED, show);
    show.treat = "eaten";
  }
  lib.expr(ctx, "smug");
  motor.lookAt(PICTURE);
  if (!(yield* until(() => show.film === "tense", 6))) return;
  // 气都不敢出，把桶搂紧。
  lib.expr(ctx, "worried");
  pose(ctx, { lean: 0.14 });
  hold(ctx, tub, CLUTCH);
  if (!(yield* until(() => show.film === "over", 6))) return;
  pose(ctx, { lean: null });
  lib.expr(ctx, "shocked");
  motor.kick("squash", -5);
  hold(ctx, tub, FLING, SPRING.gesture);
  spill(ctx, tub);
  yield 0.8;
  hold(ctx, tub, HUG);
  motor.lookAt(headOf(host)());
  lib.expr(ctx, "laughing");
  yield* bounce(ctx, 5);
}

/** 把桶一颠，蹦出来一颗，落进 `eater` 张着的嘴里。半路上演不下去了，那一颗就掉在地上。 */
function* flip(ctx: OfficeContext, tub: Popcorn, eater: OfficeContext, arc: { seconds: number; rise: number }, show: Show): Script {
  const { motor, stage, rng } = ctx;
  hold(ctx, tub, { x: HUG.x, y: HUG.y + DIP }, SPRING.gesture);
  motor.kick("squash", 1);
  yield 0.18;
  hold(ctx, tub, { x: HUG.x, y: HUG.y - TOSS }, SPRING.gesture);
  motor.kick("squash", -1.6);
  yield 0.11;
  const kernel = stage.bring(new Kernel(rng.next()));
  kernel.teleport(tub.point("top"));
  kernel.fly(arcInto(eater, kernel.pos, arc.rise, (rng.chance(0.5) ? 1 : -1) * rng.range(5, 9)), arc.seconds);
  show.kernel = kernel;
  let eaten = false;
  try {
    hold(ctx, tub, HUG);
    if (eater === ctx) openWide(ctx);
    yield* watch(ctx, () => kernel.pos, () => !kernel.flying, arc.seconds + 0.5);
    eaten = true;
  } finally {
    show.kernel = null;
    if (eaten) stage.remove(kernel);
    else crash(ctx, kernel, { x: rng.range(-20, 20), y: 0 });
  }
}

/** 从 `from` 抛出去、落进 `eater` 嘴里的那道弧线：终点一直追着他的嘴，往他脸前头鼓出去一点，从嘴的正前方掉进去。 */
function arcInto(eater: OfficeContext, from: Vec2, rise: number, spin: number): (t: number) => FlightPose {
  const { motor } = eater;
  const start = { ...from };
  return (t) => {
    const { mouth, upperLip } = motor.geometry.head;
    const to = mix(upperLip, mouth, 0.6);
    const bow = 4 * t * (1 - t);
    return { at: { x: lerp(start.x, to.x, t) + FRONTAL * motor.mirror * bow, y: lerp(start.y, to.y, t) - rise * bow }, tumble: spin * t };
  };
}

/** 仰起脸，张大嘴等着。 */
function openWide(ctx: OfficeContext): void {
  const { motor } = ctx;
  pose(ctx, { tilt: -0.2 });
  motor.override("eyeOpen", 1);
  motor.override("eyeCurve", 0);
  motor.override("mouthOpen", 0.9);
  motor.override("mouthWide", 0.35);
}

/** 嗷呜一口，嘎嘣嘎嘣嚼两下。 */
function* munch(ctx: OfficeContext, times = 3): Script {
  const { motor } = ctx;
  pose(ctx, { tilt: null });
  motor.override("mouthWide", null);
  motor.override("eyeOpen", 0);
  motor.override("eyeCurve", 1.1);
  for (let i = 0; i < times; i += 1) {
    motor.override("mouthOpen", 0);
    motor.kick("squash", 0.9);
    yield 0.15;
    motor.override("mouthOpen", 0.2);
    yield 0.1;
  }
  for (const channel of ["mouthOpen", "eyeOpen", "eyeCurve"] as const) motor.override(channel, null);
}

/** 吓得一哆嗦，爆米花蹦得到处都是。 */
function spill(ctx: OfficeContext, tub: Popcorn): void {
  const { effects, rng } = ctx;
  const { x, y } = tub.point("top");
  for (let i = 0; i < SPILL; i += 1) {
    effects.spawnLitter(rng.pick(SPILT_POPCORN), { x: x + rng.range(-6, 6), y: y + rng.range(-3, 3) }, { x: rng.range(-80, 110), y: -rng.range(140, 330) });
  }
}

// ---------------------------------------------------------------------------
// 他
// ---------------------------------------------------------------------------

/** 往椅背上一靠，一只手抱着后脑勺，片子放起来。 */
function layBack(host: OfficeContext): void {
  const { motor, stage } = host;
  stage.work.play("easy");
  motor.legSwing = 0.6;
  stage.chairRoll = -5;
  pose(host, { lean: -0.22 });
  motor.setHandGoal("L", { kind: "local", at: { x: -24, y: -63 }, behind: true }, SPRING.reach);
  lib.expr(host, "smug");
  motor.lookAt(PICTURE);
}

/** 他一个人偷偷看：靠着看得直乐 → 听见脚步声，慌忙切屏，坐直了一通狂敲，敲到来人看清了为止。 */
function* sneakPeek(host: OfficeContext, show: Show): Script {
  if (!(yield* settleDown(host))) return;
  const { actor, motor, speech, stage, rng } = host;
  try {
    motor.lockFacing(1);
    // 离得还远。
    if (show.distance() > HEARD + 20) {
      layBack(host);
      yield 0.8;
      speech.say({ text: "♪" }, 1.4);
      for (let i = 0; show.distance() > HEARD && !show.gone && i < 60; i += 1) {
        motor.kick("squash", i % 2 === 0 ? 0.8 : -0.6);
        if (i % 9 === 8) lib.expr(host, rng.chance(0.5) ? "happy" : "smug");
        yield* until(() => show.distance() <= HEARD || show.gone, 0.42);
      }
    }
    // 脚步声！
    motor.clearOverrides();
    motor.releaseHand("L");
    lib.expr(host, "shocked");
    motor.kick("squash", -4);
    stage.chairRoll = 0;
    stage.work.play(null);
    speech.say({ text: "!!!" }, 1);
    yield 0.42;
    // 坐得笔直，一通狂敲，汗都下来了。
    const typist = yield* handsOnKeys(host, 0.02);
    lib.expr(host, "worried");
    motor.override("smile", -0.2);
    motor.lookAt({ x: 196, y: 124 });
    actor.cadence = TYPE_FPS;
    let said = false;
    for (let i = 0; !show.seen && !show.gone && i < 60; i += 1) {
      yield* hammer(host, typist, 6);
      if (!said && show.distance() < 6) {
        said = true;
        speech.say({ text: "one sec…" }, 1.6);
      }
    }
    if (!show.gone) return;
    // 没走到跟前就没影了：白紧张一场。
    actor.cadence = null;
    motor.clearOverrides();
    motor.releaseHand("L");
    motor.releaseHand("R");
    lib.expr(host, "weary");
    speech.say({ text: "…sigh" }, 1.8);
    yield 1.6;
  } finally {
    lib.cleanup(host);
  }
}

/** 狂敲：一格一下，不停。 */
function* hammer(host: OfficeContext, typist: Typist, strokes: number): Script {
  const { stage, rng } = host;
  for (let i = 0; i < strokes; i += 1) {
    typist.press();
    if (rng.chance(0.22)) stage.pops[rng.chance(0.4) ? "word" : "symbol"](rng);
    const now = Math.floor(stage.time * TYPE_FPS - 0.5);
    yield* until(() => Math.floor(stage.time * TYPE_FPS - 0.5) > now);
  }
}

/** 他那一半：战战兢兢转过来——是爆米花；转回去接着看，接住扔过来的那一颗，被片子吓得往后一蹦，回头和朋友笑成一团。 */
function* enjoy(host: OfficeContext, guest: OfficeContext, show: Show): Script {
  if (!(yield* settleDown(host))) return;
  const { motor, speech, stage } = host;
  const { work } = stage;
  try {
    if (!show.relieved) {
      lib.expr(host, "worried");
      if (!(yield* turnToVisitor(host, guest))) return;
      if (!(yield* until(() => show.offered, 4))) return;
      yield 0.6;
      // 愣一下：不是来催的？
      lib.expr(host, "curious");
      yield 0.85;
      lib.expr(host, "happy");
      speech.say({ text: "aww~" }, 1.7);
      yield* nod(host);
      yield 0.5;
      show.relieved = true;
      yield* turnBack(host);
    }
    motor.lockFacing(1);
    layBack(host);
    show.film = "on";
    if (yield* until(() => show.treat === "coming", 9)) {
      // 头也不回，往后一仰，张着嘴等。
      pose(host, { lean: -0.3 });
      openWide(host);
      yield 0.5;
      show.treat = "ready";
      if (yield* watch(host, () => show.kernel?.pos ?? PICTURE, () => show.treat === "eaten", 2.5)) {
        motor.kick("headTilt", 1.4 * motor.mirror);
        speech.say({ text: "yes!!" }, 1.5);
      }
      motor.lookAt(PICTURE);
      yield* munch(host);
      layBack(host);
    }
    yield 1.1;
    // 屏幕一暗：两个人都屏住气，凑上去看。
    work.play("tense");
    show.film = "tense";
    motor.legSwing = 0;
    stage.chairRoll = 9;
    lib.expr(host, "worried");
    pose(host, { lean: 0.16 });
    motor.override("tuck", 1);
    for (const side of SIDES) lib.holdLocal(host, side, WRUNG[side], SPRING.reach);
    yield 2.1;
    // 有东西蹦出来了！
    work.play("easy");
    show.film = "over";
    motor.clearOverrides();
    for (const side of SIDES) motor.releaseHand(side);
    lib.expr(host, "shocked");
    motor.kick("squash", -5);
    stage.chairRoll = -13;
    speech.say({ text: "!!!" }, 1);
    yield 0.8;
    // 你看我，我看你，笑成一团。
    if (!(yield* turnToVisitor(host, guest))) return;
    lib.expr(host, "laughing");
    for (const side of SIDES) lib.holdLocal(host, side, SIDES_ACHE[side], SPRING.reach);
    yield* bounce(host, 5);
    for (const side of SIDES) motor.releaseHand(side);
    lib.expr(host, "happy");
    yield 0.9;
    yield* turnBack(host);
  } finally {
    lib.cleanup(host);
  }
}
