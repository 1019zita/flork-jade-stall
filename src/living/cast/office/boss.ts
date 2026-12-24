import { SPRING } from "../../core/dynamics";
import * as lib from "../../motion/action-library";
import { until, type Script } from "../../motion/actions";
import { handsOnKeys, settleDown, TYPE_FPS, Typist, typeSome, type OfficeContext } from "../../motion/office-actions";
import type { OfficeScene } from "../../scene/office-scene";
import { COLLEAGUES } from "../colleagues";
import { arrive, watch } from "../duet";
import { behindX, headOf, nod, pose, receiving, type OfficeDirector, type OfficeVisit } from "./common";

/**
 * 老板巡视：他正靠着椅子看片子，老板从身后踱过来——“!!!”，屏幕啪地切回代码，坐直了一通狂敲；
 * 老板背着手在他身后站一会儿，撂下一句走了，他长出一口气。
 *
 * 老板那边是主线，他演他的：主角被戳、被拎走了，老板照样看一眼、说一句、走人。
 */

const { boss } = COLLEAGUES;
/** 老板离他身后还有这么远时，他听见脚步声。 */
const HEARD = 74;
/** 老板走出去这么远，他才敢喘气。 */
const COAST_CLEAR = 96;
/** 踱着方步。 */
const STROLL = 0.92;

/** 老板走到哪一步了。 */
interface Patrol {
  /** 离他身后的站位还有多远（来的时候）、走出去多远（走的时候）。 */
  distance: () => number;
  verdict: boolean;
  gone: boolean;
}

export function bossVisit(scene: OfficeScene): OfficeVisit {
  return {
    name: "boss",
    possible: receiving,
    due: () => true,
    weight: () => 0.8,
    begin(director) {
      const spot = (): number => behindX(scene, boss.scale);
      director.enter(-1, boss.id, (ctx) => inspect(ctx, director, spot), boss);
    },
  };
}

function* inspect(ctx: OfficeContext, director: OfficeDirector, spot: () => number): Script {
  const { motor, speech, rng } = ctx;
  const { host, cue } = director;
  const patrol: Patrol = { distance: () => Math.abs(motor.root.x - spot()), verdict: false, gone: false };
  try {
    // 老板还没走近，他先摸上鱼了。
    cue.cue("slack", slackOff(host, patrol));
    lib.expr(ctx, "neutral");
    // 背着手。
    motor.setHandGoal("L", { kind: "local", at: { x: -12, y: -30 }, behind: true }, SPRING.hold);
    const far = patrol.distance();
    if (far > 210) {
      if (!(yield* arrive(ctx, () => spot() - 150, 1))) return;
    }
    motor.pace = STROLL;
    if (!(yield* lib.walkToSpot(ctx, spot, { timeout: far / 30 + 12 }))) return;
    motor.pace = 1;
    motor.face(1);
    // 往他屏幕上瞅瞅，再瞅瞅他。
    lib.expr(ctx, "skeptical");
    motor.override("lidSlant", 0.1);
    motor.lookAt({ x: 190, y: 122 });
    pose(ctx, { lean: 0.1 });
    speech.say({ text: "hmm…" }, 1.7);
    yield 1.9;
    pose(ctx, { lean: null });
    // 他老老实实在敲键盘就“接着干”；人没在位子上（被拎走了、正发愣）就催一句。
    const busy = host.motor.seated && host.stage.atHome(host.motor.root.x);
    if (busy && rng.chance(0.55)) {
      lib.expr(ctx, "neutral");
      yield* watch(ctx, headOf(host), () => false, 0.3);
      yield* nod(ctx);
      speech.say({ text: "carry on" }, 1.9);
      yield 1.3;
    } else {
      lib.expr(ctx, "annoyed");
      motor.lookAt(headOf(host)());
      motor.setHandGoal("R", { kind: "local", at: { x: 50, y: -58 } }, SPRING.gesture);
      motor.kick("squash", -2);
      speech.say({ text: "deadline!" }, 2);
      yield 0.35;
      motor.setHandGoal("R", { kind: "local", at: { x: 53, y: -50 } }, SPRING.gesture);
      yield 1.2;
      motor.releaseHand("R");
    }
    patrol.verdict = true;
  } finally {
    motor.pace = 1;
    patrol.verdict = true;
    patrol.gone = true;
    lib.settle(ctx);
  }
}

/** 主角那一半：靠着看片子 → 听见脚步声，慌忙切屏、坐直狂敲 → 等老板走远了，长出一口气。 */
function* slackOff(host: OfficeContext, patrol: Patrol): Script {
  if (!(yield* settleDown(host))) return;
  const { actor, motor, speech, stage, rng } = host;
  const { work } = stage;
  try {
    motor.lockFacing(1);
    // 离得还远：往后一靠，看片子看得直乐。
    if (patrol.distance() > HEARD + 20) {
      work.slack(true);
      motor.legSwing = 0.6;
      stage.chairRoll = -5;
      motor.override("lean", -0.22);
      motor.setHandGoal("L", { kind: "local", at: { x: -24, y: -63 }, behind: true }, SPRING.reach);
      lib.expr(host, "smug");
      motor.lookAt({ x: 200, y: 118 });
      yield 0.8;
      speech.say({ text: "♪" }, 1.4);
      for (let i = 0; patrol.distance() > HEARD && !patrol.gone && i < 60; i += 1) {
        motor.kick("squash", i % 2 === 0 ? 0.8 : -0.6);
        if (i % 9 === 8) lib.expr(host, rng.chance(0.5) ? "happy" : "smug");
        yield* until(() => patrol.distance() <= HEARD || patrol.gone, 0.42);
      }
    }
    // 脚步声！
    motor.clearOverrides();
    motor.releaseHand("L");
    lib.expr(host, "shocked");
    motor.kick("squash", -4);
    stage.chairRoll = 0;
    work.slack(false);
    speech.say({ text: "!!!" }, 1);
    yield 0.42;
    // 坐得笔直，一通狂敲，汗都下来了。
    const typist = yield* handsOnKeys(host, 0.02);
    lib.expr(host, "worried");
    motor.override("smile", -0.2);
    motor.lookAt({ x: 196, y: 124 });
    actor.cadence = TYPE_FPS;
    let said = false;
    for (let i = 0; !patrol.verdict && i < 60; i += 1) {
      yield* hammer(host, typist, 6);
      if (!said && patrol.distance() < 6) {
        said = true;
        speech.say({ text: "one sec…" }, 1.6);
      }
    }
    // 走远了没有？接着敲几下，竖着耳朵听。
    yield* typeSome(host, typist, 6);
    for (let i = 0; patrol.distance() < COAST_CLEAR && i < 14; i += 1) yield* typeSome(host, typist, 4);
    actor.cadence = null;
    motor.clearOverrides();
    motor.releaseHand("L");
    motor.releaseHand("R");
    lib.expr(host, "weary");
    motor.kick("squash", 2.2);
    speech.say({ text: "…sigh" }, 1.8);
    yield 2;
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
