import { SPRING } from "../../core/dynamics";
import * as lib from "../../motion/action-library";
import { until, type Script } from "../../motion/actions";
import { handsOnKeys, ponder, runIt, SCREEN, settleDown, TYPE_FPS, typeSome, type OfficeContext } from "../../motion/office-actions";
import type { OfficeScene } from "../../scene/office-scene";
import { COLLEAGUES } from "../colleagues";
import { arrive, duet, giveUp } from "../duet";
import { behindX, headOf, nod, pose, receiving, turnBack, turnToVisitor, type OfficeDirector, type OfficeVisit } from "./common";

/** 探头看屏幕：戴耳机的那位站到他身后，看两眼就指出哪儿写错了；他一改就好。 */

const { phones } = COLLEAGUES;
/** 站得比平常靠前一点：要探着头看屏幕。 */
const PEEK_X = 60;

export function hintVisit(scene: OfficeScene): OfficeVisit {
  const { work } = scene;
  return {
    name: "hint",
    possible: receiving,
    // 自己改过一次还没改对，才有人看不下去。
    due: () => work.bug !== null && work.tries > 0,
    weight: () => 2.4,
    begin(director) {
      work.stump();
      director.enter(-1, phones.id, (ctx) => pointOut(ctx, director, () => behindX(scene, phones.scale, PEEK_X)), phones);
    },
  };
}

function* pointOut(ctx: OfficeContext, director: OfficeDirector, spot: () => number): Script {
  const { motor, speech, stage } = ctx;
  const { host } = director;
  const { work } = stage;
  const talk = { pointed: false, solved: false, thanked: false };
  try {
    if (!(yield* arrive(ctx, spot, 1))) return;
    const done = yield* duet(ctx, director, {
      name: "hint",
      spot,
      facing: 1,
      settled: () => talk.solved,
      host: () => takeHint(host, ctx, talk),
      *guest() {
        // 探过身子，托着下巴，顺着他的肩膀往屏幕上瞅。
        lib.expr(ctx, "curious");
        motor.lookAt(SCREEN);
        pose(ctx, { lean: 0.2 });
        lib.holdLocal(ctx, "R", { x: 35, y: -53 }, SPRING.reach);
        yield 0.7;
        speech.say({ text: "hmm…" }, 1.5);
        yield 1.7;
        // 看出来了：手越过他的肩膀，往屏幕上一指。
        lib.expr(ctx, "happy");
        motor.override("eyeOpen", 1);
        motor.override("eyeCurve", 0);
        motor.kick("squash", -2.4);
        lib.holdLocal(ctx, "R", { x: 52, y: -70 }, SPRING.gesture);
        speech.say({ text: "typo!" }, 2);
        yield 0.35;
        talk.pointed = true;
        yield 1.1;
        motor.releaseHand("R");
        pose(ctx, { lean: 0.08 });
        yield* until(() => talk.solved, 12);
      },
    });
    if (!done) {
      yield* giveUp(ctx);
      return;
    }
    // 屏幕绿了：竖个大拇指。
    pose(ctx, { lean: null });
    lib.expr(ctx, "smug");
    motor.lookAt(headOf(host)());
    motor.override("gripR", 1);
    lib.holdLocal(ctx, "R", { x: 39, y: -70 }, SPRING.gesture);
    yield* until(() => talk.thanked, 4);
    speech.say({ text: "LGTM!" }, 1.8);
    motor.kick("squash", -1.8);
    yield 1.5;
  } finally {
    // 他还没改对就走了（被拎走、叫不动人）：卡住的那个 bug 还是归他自己慢慢改。
    if (work.bug && talk.pointed) work.idea = true;
    lib.settle(ctx);
  }
}

/** 主角那一半：对着屏幕发愁；被人一指，照着改，一跑就过，转过来道谢。 */
function* takeHint(host: OfficeContext, guest: OfficeContext, talk: { pointed: boolean; solved: boolean; thanked: boolean }): Script {
  if (!(yield* settleDown(host))) return;
  const { actor, motor, speech, stage } = host;
  const { work } = stage;
  try {
    let typist = yield* handsOnKeys(host, 0.12);
    lib.expr(host, "worried");
    motor.releaseHand("R");
    motor.setHandGoal("R", { kind: "local", at: { x: 35, y: -54 } }, SPRING.reach);
    if (!(yield* until(() => talk.pointed, 6))) return;
    // “哪儿？”——顺着他指的看过去，看见了。
    motor.clearOverrides();
    lib.expr(host, "shocked");
    motor.setMark("exclaim", 1);
    motor.kick("squash", -2.6);
    motor.lookAt(SCREEN);
    yield 0.8;
    motor.setMark("exclaim", null);
    work.idea = true;
    typist = yield* handsOnKeys(host, 0.16);
    actor.cadence = TYPE_FPS;
    yield* ponder(host, typist, 0.4);
    yield* typeSome(host, typist, 9);
    if (work.bug && !(yield* runIt(host, typist))) return;
    talk.solved = true;
    if (yield* turnToVisitor(host, guest, 12)) {
      lib.expr(host, "happy");
      speech.say({ text: "thx!" }, 1.6);
      yield* nod(host);
      talk.thanked = true;
      yield 1.1;
      yield* turnBack(host);
    }
  } finally {
    lib.cleanup(host);
  }
}
