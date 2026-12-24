import { SPRING } from "../../core/dynamics";
import * as lib from "../../motion/action-library";
import { until, type Script } from "../../motion/actions";
import { handsOnKeys, settleDown, TYPE_FPS, typeSome, type OfficeContext } from "../../motion/office-actions";
import { Briefcase } from "../../scene/guest-props";
import type { OfficeScene } from "../../scene/office-scene";
import { COLLEAGUES } from "../colleagues";
import { arrive, duet, giveUp } from "../duet";
import { FRONT_X, headOf, receiving, type OfficeDirector, type OfficeVisit } from "./common";
import { hourIn } from "./hours";

/** 到点喊下班：同事提着包过来招呼一声，他头也不抬“one sec…”，同事挥挥手先走了，留他一个人叹气。 */

const { buddy } = COLLEAGUES;
/** 提着包走，手垂在身前这么低（身体局部）。 */
const CARRY_BAG = { x: 38, y: -22 };
/** 平常什么时候有人喊下班（点钟）。喊过一回，这么久（秒）之内不再喊。 */
const EVENING: readonly [number, number] = [17.5, 21];
const AGAIN = 40 * 60;

export function homeVisit(scene: OfficeScene): OfficeVisit {
  let last = Number.NEGATIVE_INFINITY;
  return {
    name: "home",
    possible: receiving,
    due: () => hourIn(EVENING) && scene.time - last > AGAIN,
    weight: () => 2.4,
    begin(director) {
      last = scene.time;
      director.enter(1, buddy.id, (ctx) => callItADay(ctx, director), buddy);
    },
  };
}

function* callItADay(ctx: OfficeContext, director: OfficeDirector): Script {
  const { motor, speech, stage } = ctx;
  const { host } = director;
  const bag = stage.bring(new Briefcase());
  // 包提在近侧的手里：远侧的手空着，往门口比划、挥手都在桌子外面，看得清。
  lib.bringAlong(ctx, bag, CARRY_BAG);
  const talk = { answered: false, over: false };
  try {
    lib.expr(ctx, "happy");
    if (!(yield* arrive(ctx, () => FRONT_X, -1))) return;
    const done = yield* duet(ctx, director, {
      name: "home",
      spot: () => FRONT_X,
      facing: -1,
      settled: () => talk.answered,
      host: () => stayLate(host, ctx, talk),
      *guest() {
        lib.expr(ctx, "happy");
        motor.lookAt(headOf(host)());
        speech.say({ text: "home!" }, 2);
        // 拇指往门口一比划。
        for (let i = 0; i < 4; i += 1) {
          lib.holdLocal(ctx, "L", i % 2 === 0 ? { x: -53, y: -58 } : { x: -45, y: -65 }, SPRING.gesture);
          yield 0.22;
        }
        yield* until(() => talk.answered, 7);
        motor.releaseHand("L");
      },
    });
    if (!done) {
      yield* giveUp(ctx);
      return;
    }
    // 等了一会儿，他还在敲：耸耸肩，先走了。
    lib.expr(ctx, "skeptical");
    motor.lookAt(headOf(host)());
    yield 1.5;
    lib.expr(ctx, "happy");
    speech.say({ text: "bye!" }, 1.8);
    yield* lib.waveHand(ctx, 4, "L");
    talk.over = true;
  } finally {
    talk.over = true;
    lib.settle(ctx);
  }
}

/** 主角那一半：看他一眼，接着敲；人走了，叹口气。 */
function* stayLate(host: OfficeContext, guest: OfficeContext, talk: { answered: boolean; over: boolean }): Script {
  if (!(yield* settleDown(host))) return;
  const { actor, motor, speech } = host;
  try {
    motor.lockFacing(1);
    lib.expr(host, "curious");
    motor.lookAt(headOf(guest)());
    yield 1;
    const typist = yield* handsOnKeys(host);
    speech.say({ text: "one sec…" }, 2);
    talk.answered = true;
    actor.cadence = TYPE_FPS;
    for (let i = 0; !talk.over && i < 10; i += 1) yield* typeSome(host, typist, 5);
    actor.cadence = null;
    yield 0.5;
    motor.clearOverrides();
    motor.releaseHand("L");
    motor.releaseHand("R");
    lib.expr(host, "weary");
    motor.lookAt(headOf(guest)());
    yield 0.5;
    motor.kick("squash", 2);
    speech.say({ text: "…sigh" }, 1.9);
    yield 2;
  } finally {
    lib.cleanup(host);
  }
}
