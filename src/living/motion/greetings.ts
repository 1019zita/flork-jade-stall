import { add } from "../core/math";
import * as lib from "./action-library";
import type { ActorContext } from "./action-library";
import type { Script } from "./actions";

/**
 * 你把布景翻到他这一面来了（app/session.ts 的 arrive），他闲着的话冲你打个招呼。
 * 坐着、站着都能演，不走动。
 */

/** 头一回被你翻过来撞见：一愣，左右瞄瞄没别人，食指竖在嘴前——“嘘”，另一面的事可别说出去；然后偷着乐。 */
export function* secret(ctx: ActorContext): Script {
  const { motor, speech } = ctx;
  const { facing } = motor;
  /** 只转眼珠，头跟着偏一点，身子（和椅子）不动。 */
  const glance = (x: number): void => {
    motor.lookAt(add(motor.geometry.head.center, { x, y: 4 }));
    if (x !== 0) motor.kick("headTilt", 0.9 * Math.sign(x));
  };
  try {
    motor.lockFacing(facing);
    glance(0);
    lib.expr(ctx, "shocked");
    motor.kick("squash", -2.4);
    yield 0.6;
    lib.expr(ctx, "neutral");
    glance(-90 * facing);
    yield 0.4;
    glance(90 * facing);
    yield 0.4;
    glance(0);
    motor.kick("squash", 1.2);
    yield* lib.shush(ctx, 1.6);
    lib.expr(ctx, "happy");
    speech.say({ text: "hehe" }, 1.3);
    motor.kick("squash", -1.4);
    yield 0.24;
    motor.kick("squash", 1.2);
    yield 1;
  } finally {
    lib.cleanup(ctx);
  }
}

/** 工位那一面：又上班了。肩膀一塌，长叹一口气，歪歪脖子，认命。 */
export function* backToWork(ctx: ActorContext): Script {
  const { motor, speech } = ctx;
  try {
    motor.lookAt(motor.geometry.head.center);
    yield 0.25;
    lib.expr(ctx, "weary");
    speech.say({ text: "…sigh" }, 1.6);
    motor.kick("squash", 1.6);
    yield 1.3;
    motor.kick("headTilt", 1);
    yield 0.32;
    motor.kick("headTilt", -1);
    yield 0.45;
  } finally {
    lib.cleanup(ctx);
  }
}

/** 摊位那一面：又能摆摊了。冲你一乐，晃着脑袋哼两句。 */
export function* backToStall(ctx: ActorContext): Script {
  const { motor, speech } = ctx;
  try {
    motor.lookAt(motor.geometry.head.center);
    yield 0.25;
    lib.expr(ctx, "happy");
    speech.say({ text: "♪" }, 1.7);
    for (let beat = 0; beat < 4; beat += 1) {
      motor.kick("squash", beat % 2 === 0 ? 0.9 : -0.7);
      motor.kick("headTilt", beat % 2 === 0 ? 0.45 : -0.45);
      yield 0.42;
    }
  } finally {
    lib.cleanup(ctx);
  }
}

/** 挥挥手：“hi!”。不转身。 */
export function* hello(ctx: ActorContext): Script {
  const { motor } = ctx;
  yield* lib.wave(ctx, () => add(motor.geometry.head.center, { x: 40 * motor.facing, y: 0 }));
}
