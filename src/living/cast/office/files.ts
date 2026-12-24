import { SPRING } from "../../core/dynamics";
import * as lib from "../../motion/action-library";
import { until, type Script } from "../../motion/actions";
import { settleDown, type OfficeContext } from "../../motion/office-actions";
import { Files } from "../../scene/guest-props";
import type { OfficeScene } from "../../scene/office-scene";
import { COLLEAGUES } from "../colleagues";
import { arrive, duet, giveUp, watch } from "../duet";
import { FRONT_X, headOf, receiving, type OfficeDirector, type OfficeVisit } from "./common";

/**
 * 交工单：头顶小苗的实习生把大家求助的工单抱过来，“one more…”，咚地撂在桌上，他手头的活又长了一截。
 * 那一摞一直摆到他交掉手头这张，一把扬了。
 */

const { sprout } = COLLEAGUES;
/** 站在桌子右边，伸手正好把工单搁到显示器前面。 */
const DROP_X = FRONT_X + 16;
/** 抱在怀里走（右手在哪儿，身体局部）。 */
const HUG = { x: 41, y: -26 };
/** 撂下去之前先举高这么多（世界单位）。 */
const LIFT = 9;
/** 手头的工单多出几行。 */
const MORE_LINES: readonly [number, number] = [8, 14];

export function filesVisit(scene: OfficeScene): OfficeVisit {
  return {
    name: "files",
    possible: (director) => receiving(director) && scene.pile === null,
    due: () => true,
    weight: () => 0.9,
    begin: (director) => void director.enter(1, sprout.id, (ctx) => dropFiles(ctx, director), sprout),
  };
}

function* dropFiles(ctx: OfficeContext, director: OfficeDirector): Script {
  const { motor, speech, stage, effects, rng } = ctx;
  const { host } = director;
  const files = stage.bring(new Files());
  lib.bringAlong(ctx, files, HUG);
  const landed = { yet: false };
  try {
    lib.expr(ctx, "neutral");
    if (!(yield* arrive(ctx, () => DROP_X, -1))) return;
    const done = yield* duet(ctx, director, {
      name: "files",
      spot: () => DROP_X,
      facing: -1,
      settled: () => stage.pile === files,
      host: () => sighAt(host, ctx, landed),
      *guest() {
        lib.expr(ctx, "happy");
        motor.lookAt(headOf(host)());
        speech.say({ text: "one more…" }, 2.2);
        motor.kick("squash", 1.2);
        yield 1.1;
        // 端过去，举高一点，撒手。
        files.landOnDesk();
        const over = { x: files.rest.x, y: files.rest.y - LIFT };
        motor.lookAt(over);
        if (!(yield* lib.reach(ctx, "R", () => over, { tolerance: 2.5, speed: 30, timeout: 2.2 }))) return;
        yield 0.12;
        lib.expr(ctx, "smug");
        motor.clearOverrides();
        files.landOnDesk();
        files.detach();
        // 一撒手就是他的了（下一刻来人被拎走了也一样）。
        stage.pile = files;
        stage.work.pileOn(Math.round(rng.range(MORE_LINES[0], MORE_LINES[1])));
        motor.releaseHand("L");
        motor.releaseHand("R");
        yield* until(() => files.resting, 0.8);
        // 咚。
        landed.yet = true;
        stage.jolt(files.rest.x, 0.55);
        effects.puff({ x: files.rest.x, y: files.rest.y + 1 }, 0.35);
        motor.kick("squash", 1.4);
        yield 0.9;
      },
    });
    if (!done) {
      yield* giveUp(ctx);
      return;
    }
    // 拍拍手上的灰，走人。
    lib.expr(ctx, "happy");
    motor.lookAt(headOf(host)());
    for (let i = 0; i < 4; i += 1) {
      const apart = i % 2 === 0 ? 5 : 0;
      lib.holdLocal(ctx, "R", { x: 6 + apart, y: -31 }, SPRING.gesture);
      lib.holdLocal(ctx, "L", { x: 0 - apart, y: -31 }, SPRING.gesture);
      yield 0.15;
    }
    motor.releaseHand("L");
    motor.releaseHand("R");
    speech.say({ text: "bye!" }, 1.5);
    yield 0.6;
  } finally {
    lib.settle(ctx);
  }
}

/** 主角那一半：眼看着那一摞搁到自己桌上，被震得一蹦，肩膀垮下来。 */
function* sighAt(host: OfficeContext, guest: OfficeContext, landed: { yet: boolean }): Script {
  if (!(yield* settleDown(host))) return;
  const { motor, speech, stage } = host;
  try {
    motor.lockFacing(1);
    lib.expr(host, "curious");
    yield* watch(host, headOf(guest), () => landed.yet, 1.6);
    lib.expr(host, "worried");
    if (!(yield* watch(host, () => stage.pile?.point("center") ?? headOf(guest)(), () => landed.yet, 7))) return;
    lib.expr(host, "shocked");
    motor.kick("squash", -3.4);
    motor.lookAt(Files.desk);
    yield 0.85;
    lib.expr(host, "weary");
    motor.kick("squash", 2);
    speech.say({ text: "…sigh" }, 1.9);
    yield 2.1;
  } finally {
    lib.cleanup(host);
  }
}
