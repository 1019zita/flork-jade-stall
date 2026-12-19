import { SPRING } from "../core/dynamics";
import { add, clamp, fromAngle, smoothstep } from "../core/math";
import { LAYOUT, RAMP, TABLE, type SpinRecovery } from "../scene/stall-scene";
import { cleanup, holdLocal, type ActorContext } from "./action-library";
import { until, type Script } from "./actions";

/** 两次干呕共用一条时间曲线。画家按彩虹沿途的飞行时间反查喷出时的流量。 */
export function rainbowFlow(t: number): number {
  const pulse = (start: number, stop: number) =>
    smoothstep(start, start + 0.1, t) * (1 - smoothstep(stop - 0.12, stop, t));
  return pulse(0, 0.81) + 0.86 * pulse(0.93, 1.42);
}

/** 每段动作在模拟时钟上推进，慢放、暂停和取消都跟随同一个协程。 */
function* beat(state: SpinRecovery, phase: SpinRecovery["phase"], seconds: number, pose: (t: number) => void): Script {
  state.phase = phase;
  state.age = 0;
  while (state.age < seconds) {
    pose(state.age);
    state.age += yield null;
  }
}

export function* recoverFromSpin(ctx: ActorContext, state: SpinRecovery): Script {
  const { motor, scene } = ctx;
  const { x } = motor.root;
  const room = 105 * motor.scale;
  const margin = 40 * motor.scale;
  // 紧靠屏幕边缘时向内转，给弯腰和抛物线留够空间。
  const dir = scene.screen && x - scene.screen.left < room ? 1
    : scene.screen && scene.screen.right - x < room ? -1 : motor.mirror;
  const bend = (lean: number, nod: number, crouch: number): void => {
    motor.override("lean", lean * dir);
    motor.override("headTilt", nod * dir);
    motor.override("crouch", crouch * motor.scale);
  };
  try {
    motor.stopWalking();
    motor.lookAt(null);
    motor.lockFacing(dir);
    motor.setExpression("dizzy");
    if (scene.screen) {
      const safeX = clamp(x, scene.screen.left + margin, scene.screen.right - margin);
      if (Math.abs(x - safeX) > 1) motor.walkTo(safeX);
    }
    yield* beat(state, "dizzy", 0.56, (t) => {
      bend(0.09 + 0.12 * Math.sin(t * 12), 0.14 * Math.cos(t * 11), 2.5);
    });

    motor.stopWalking();
    // R 始终是面朝方向的那只手。膝盖取弯腿的弧中点，随呼吸、屈膝和转身移动。
    motor.setExpression("queasy");
    motor.setHandGoal("R", {
      kind: "world", layer: "under",
      at: () => {
        const leg = motor.geometry.legs.R.points;
        return leg[Math.floor(leg.length / 2)];
      },
    }, SPRING.hold);
    holdLocal(ctx, "L", { x: 1, y: -15 }, SPRING.hold, "under");
    motor.override("brace", 1);
    motor.override("spreadR", 0.65);
    yield* beat(state, "brace", 0.55, (t) => {
      const k = smoothstep(0, 0.4, t);
      bend(0.12 + 0.55 * k, 0.12 + 0.04 * k, 2.5 + 4.5 * k);
      motor.override("mouthOpen", 0.8 * smoothstep(0.36, 0.52, t));
    });
    yield* beat(state, "rainbow", 1.68, (t) => {
      const heave = rainbowFlow(t + 0.07);
      bend(0.64 + heave * 0.07, 0.12 + 0.055 * heave, 6.4 + 1.2 * heave);
      motor.override("squash", 0.055 + heave * 0.048);
      // 嘴先张开，等这一股彩虹离开嘴唇再合上。
      motor.override("mouthOpen", 0.31 + 0.56 * Math.max(heave, rainbowFlow(t)));
    });

    // 先抬头，再沿实际嘴线从内侧擦到唇尖，最后把手甩开。
    motor.override("mouthOpen", 0);
    motor.override("brace", 0);
    motor.override("squash", 0.035);
    motor.override("spreadR", 0);
    motor.override("gripR", 0.7);
    motor.setExpression("dizzy");
    let sweep = 0;
    motor.setHandGoal("R", {
      kind: "world", layer: "under",
      at: () => {
        const head = motor.geometry.head;
        return add(head.mouth, fromAngle(head.angle, (-22 + 34 * sweep) * head.scale));
      },
    }, SPRING.gesture);
    yield* beat(state, "wipe", 0.9, (t) => {
      sweep = smoothstep(0.34, 0.72, t);
      bend(0.18, 0.08 - 0.12 * sweep, 2);
      if (t > 0.72 && motor.handGoal("R").kind !== "auto") motor.releaseHand("R");
    });
    motor.releaseHand("L");
    motor.setExpression("neutral");
    motor.override("gripR", 0);
    yield* beat(state, "recover", 0.45, () => bend(0, 0, 0));
    motor.clearOverrides();
    motor.lockFacing(null);

    // 落在桌前时先绕到离自己近的桌角，避免刚擦完嘴就穿过桌布。
    const left = LAYOUT.minX - RAMP;
    const right = LAYOUT.maxX + RAMP;
    if (scene.screen && motor.root.x > left && motor.root.x < right) {
      state.phase = "return";
      state.age = 0;
      const exit = clamp(motor.root.x < TABLE.centerX ? left : right, scene.screen.left + margin, scene.screen.right - margin);
      motor.pace = 1.7;
      motor.walkTo(exit);
      yield* until(() => !motor.walking || Math.abs(motor.root.x - exit) < 4, 3);
      // 摊位贴边时没有空间绕完整段坡，在可见的桌角走回后排。
      yield* beat(state, "return", 0.34, (t) => { state.back = smoothstep(0, 0.34, t); });
    }
  } finally {
    scene.spinRecovery = null;
    motor.pace = 1;
    cleanup(ctx);
  }
}
