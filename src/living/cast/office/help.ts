import { SPRING } from "../../core/dynamics";
import type { Vec2 } from "../../core/math";
import * as lib from "../../motion/action-library";
import { until, type Script } from "../../motion/actions";
import type { OfficeContext } from "../../motion/office-actions";
import { Laptop } from "../../scene/guest-props";
import type { OfficeScene } from "../../scene/office-scene";
import { COLLEAGUES } from "../colleagues";
import { arrive, duet, giveUp } from "../duet";
import { behindX, bounce, headOf, receiving, turnBack, turnToVisitor, type OfficeDirector, type OfficeVisit } from "./common";

/** 抱着笔记本来求助：实习生的屏幕一片红，端到他跟前；他转过来敲几下，绿了。 */

const { intern } = COLLEAGUES;
/** 抱在怀里走，和端到他跟前（右手在哪儿，身体局部）。 */
const HUG: Vec2 = { x: 41, y: -27 };
const PRESENT: Vec2 = { x: 52, y: -44 };

export function helpVisit(scene: OfficeScene): OfficeVisit {
  return {
    name: "help",
    possible: receiving,
    due: () => true,
    begin: (director) => void director.enter(-1, intern.id, (ctx) => askForHelp(ctx, director, () => behindX(scene, intern.scale)), intern),
  };
}

function* askForHelp(ctx: OfficeContext, director: OfficeDirector, spot: () => number): Script {
  const { motor, speech, stage } = ctx;
  const { host } = director;
  const laptop = stage.bring(new Laptop());
  lib.bringAlong(ctx, laptop, HUG);
  const desk = { presented: false };
  try {
    lib.expr(ctx, "worried");
    if (!(yield* arrive(ctx, spot, 1))) return;
    const done = yield* duet(ctx, director, {
      name: "help",
      spot,
      facing: 1,
      settled: () => laptop.fixed,
      host: () => fixIt(host, ctx, laptop, desk),
      *guest() {
        desk.presented = false;
        lib.expr(ctx, "worried");
        motor.lookAt(headOf(host)());
        motor.kick("squash", 1.4);
        speech.say({ text: "help…" }, 2);
        yield 0.5;
        // 端到他跟前。
        laptop.carriedAt = { ...PRESENT };
        lib.carry(ctx, laptop, SPRING.reach);
        yield 0.75;
        desk.presented = true;
        yield* until(() => laptop.fixed, 12);
      },
    });
    if (!done) {
      laptop.carriedAt = { ...HUG };
      yield* giveUp(ctx);
      return;
    }
    // 绿了！
    lib.expr(ctx, "shocked");
    motor.lookAt(laptop.point("center"));
    speech.say({ text: "WOW!!" }, 1.5);
    yield* bounce(ctx, 2);
    yield 0.35;
    laptop.carriedAt = { ...HUG };
    lib.carry(ctx, laptop, SPRING.reach);
    lib.expr(ctx, "happy");
    motor.lookAt(headOf(host)());
    speech.say({ text: "thx!" }, 1.6);
    yield 1.4;
  } finally {
    laptop.carriedAt = laptop.heldBy(motor) ? { ...HUG } : null;
    lib.settle(ctx);
  }
}

/** 主角那一半：转过来瞅一眼，伸手在他的键盘上敲几下，靠回去得意一下。 */
function* fixIt(host: OfficeContext, guest: OfficeContext, laptop: Laptop, desk: { presented: boolean }): Script {
  const { motor, speech, rng } = host;
  try {
    if (!(yield* turnToVisitor(host, guest, 16))) return;
    lib.expr(host, "curious");
    if (!(yield* until(() => desk.presented, 5))) return;
    speech.say({ text: "one sec…" }, 1.8);
    lib.expr(host, "focus");
    motor.lookAt(laptop.point("center"));
    // 指尖在键盘上一下一下地敲：抬起来、按下去。
    const tap = { x: 0, lift: 5 };
    const key = (): Vec2 => {
      const at = laptop.point("seat");
      return { x: at.x + tap.x + FINGERS.x, y: at.y - tap.lift - FINGERS.y };
    };
    motor.aimFingers("R", TAP_FINGERS);
    if (!(yield* lib.reach(host, "R", key, { tolerance: 2.5, speed: 30, timeout: 2 }))) return;
    motor.setHandGoal("R", { kind: "world", at: key }, { f: 11, z: 0.8, r: 0 });
    for (let i = 0; i < 9; i += 1) {
      tap.x = rng.range(-3.5, 3.5);
      tap.lift = 0;
      yield 0.085;
      laptop.blink = 0.7;
      yield 0.05;
      tap.lift = 2.6;
      yield rng.range(0.08, 0.16);
    }
    // 最后重重一下。
    tap.x = 2.5;
    tap.lift = 7;
    yield 0.22;
    tap.lift = 0;
    motor.kick("squash", 1.4);
    yield 0.12;
    laptop.fixed = true;
    laptop.blink = 1;
    motor.aimFingers("R", null);
    motor.releaseHand("R");
    yield 0.35;
    lib.expr(host, "smug");
    // 得意的那两颗闪光正好在实习生的气泡后面，只会露出个尖：不要了。
    motor.setMark("sparkle", 0);
    motor.lookAt(headOf(guest)());
    speech.say({ text: "easy~" }, 1.7);
    yield 1.9;
    yield* turnBack(host);
  } finally {
    lib.cleanup(host);
  }
}

/** 敲别人的键盘时手指朝下点（身体局部弧度）；这样伸着时，手腕比指尖靠后、靠上这么多（他朝左，所以手腕在右边）。 */
const TAP_FINGERS = 1.1;
const FINGERS: Vec2 = { x: 2.4, y: 5.8 };
