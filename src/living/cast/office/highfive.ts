import { SPRING } from "../../core/dynamics";
import type { Vec2 } from "../../core/math";
import * as lib from "../../motion/action-library";
import { until, type Script } from "../../motion/actions";
import type { OfficeContext } from "../../motion/office-actions";
import type { OfficeScene } from "../../scene/office-scene";
import { COLLEAGUES, type Colleague } from "../colleagues";
import { arrive, duet, giveUp } from "../duet";
import { behindX, headOf, receiving, turnBack, turnToVisitor, type OfficeDirector, type OfficeVisit } from "./common";

/** 路过击掌：同事从他身后走过来，手一举“high five!”；他连人带椅转过来，啪地一下，同事接着往前走，从另一边出去。 */

/** 谁会路过来这么一下。 */
const PASSERS: readonly Colleague[] = [COLLEAGUES.tie, COLLEAGUES.phones, COLLEAGUES.sprout, COLLEAGUES.beanie];
/** 举着手等的样子（身体局部）；拍过去时从两个人肩膀中间抬高这么多的地方碰上。 */
const WIND_UP: Vec2 = { x: 37, y: -76 };
const PALM_LIFT = 13;
/** 抡过去要快，不能软绵绵地贴上去。 */
const SLAP = { f: 5.2, z: 0.8, r: 0.5 };

export function highfiveVisit(scene: OfficeScene): OfficeVisit {
  return {
    name: "highfive",
    possible: receiving,
    due: () => true,
    begin(director) {
      const who = director.rng.pick(PASSERS);
      director.enter(-1, who.id, (ctx) => passBy(ctx, director, () => behindX(scene, who.scale)), who);
    },
  };
}

function* passBy(ctx: OfficeContext, director: OfficeDirector, spot: () => number): Script {
  const { motor, speech, effects, actor } = ctx;
  const { host } = director;
  const hands = { host: false, clapped: false };
  /** 两只手在哪儿碰上：两个人近侧的肩膀正中间，再抬高一点。 */
  const meet = (): Vec2 => {
    const a = motor.geometry.shoulders.R;
    const b = host.motor.geometry.shoulders.R;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - PALM_LIFT };
  };
  const swing = (who: OfficeContext): void => who.motor.setHandGoal("R", { kind: "world", at: meet }, SLAP);
  try {
    lib.expr(ctx, "happy");
    if (!(yield* arrive(ctx, spot, 1))) return;
    const done = yield* duet(ctx, director, {
      name: "highfive",
      spot,
      facing: 1,
      settled: () => hands.clapped,
      *host() {
        try {
          if (!(yield* turnToVisitor(host, ctx))) return;
          lib.expr(host, "happy");
          host.motor.override("spreadR", 1);
          lib.holdLocal(host, "R", WIND_UP, SPRING.gesture);
          yield 0.34;
          hands.host = true;
          if (!(yield* until(() => hands.clapped, 3))) return;
          host.motor.kick("squash", 2);
          yield 0.14;
          lib.holdLocal(host, "R", { x: 42, y: -70 }, SPRING.gesture);
          yield 0.45;
          host.motor.releaseHand("R");
          host.speech.say({ text: "♪" }, 1.2);
          yield 0.7;
          yield* turnBack(host);
        } finally {
          lib.cleanup(host);
        }
      },
      *guest() {
        hands.host = false;
        lib.expr(ctx, "happy");
        motor.lookAt(headOf(host)());
        motor.override("spreadR", 1);
        lib.holdLocal(ctx, "R", WIND_UP, SPRING.gesture);
        motor.kick("squash", -2);
        speech.say({ text: "high five!" }, 2.2);
        if (!(yield* until(() => hands.host, 5))) return;
        // 气泡别挡着碰到一起的手。
        speech.hush();
        swing(ctx);
        swing(host);
        yield null;
        const palm = (): number => {
          const a = motor.handEnd("R");
          const b = host.motor.handEnd("R");
          return Math.hypot(a.x - b.x, a.y - b.y);
        };
        if (!(yield* until(() => palm() < 2.6, 1.2))) return;
        hands.clapped = true;
        effects.clap(meet(), 10);
        motor.kick("squash", 2);
        yield 0.14;
        lib.holdLocal(ctx, "R", { x: 42, y: -70 }, SPRING.gesture);
        yield 0.4;
        motor.override("spreadR", null);
        motor.releaseHand("R");
      },
    });
    if (!done) {
      yield* giveUp(ctx);
      return;
    }
    // 接着往前走，从另一边出去。
    director.leaveBy(actor, 1);
    speech.say({ text: "bye!" }, 1.5);
    yield 0.35;
  } finally {
    lib.settle(ctx);
  }
}
