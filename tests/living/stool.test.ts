import { describe, expect, it } from "vitest";
import { Rng } from "../../src/living/core/random";
import { Brain } from "../../src/living/behavior/brain";
import { StallRoutine } from "../../src/living/behavior/stall-routine";
import { StallAntics } from "../../src/living/behavior/stall-antics";
import { Actor } from "../../src/living/cast/actor";
import { actorContext } from "../../src/living/motion/action-library";
import type { StallContext } from "../../src/living/motion/jade-actions";
import { CharacterMotor } from "../../src/living/motion/motor";
import { GROUND_OFFSET, SIDES } from "../../src/living/rig/flork-model";
import { Effects } from "../../src/living/scene/effects";
import { LAYOUT, StallScene } from "../../src/living/scene/stall-scene";

const DT = 1 / 120;

function makeWorld(seed = 5) {
  const scene = new StallScene(seed);
  const motor = new CharacterMotor(scene.environment(), { x: LAYOUT.homeX, y: LAYOUT.floorY - GROUND_OFFSET }, { facing: 1, seed });
  const rng = new Rng(seed);
  const effects = new Effects(rng);
  const ctx: StallContext = actorContext(new Actor("host", motor), scene, effects, rng);
  const step = (seconds: number, brain?: Brain): void => {
    for (let t = 0; t < seconds; t += DT) {
      brain?.update(DT, { cursor: null, cursorIdle: 99, cursorSpeed: 0, overHead: false });
      ctx.actor.step(DT);
      scene.update(DT, motor);
      effects.update(DT, scene.bounds());
    }
  };
  return { scene, motor, ctx, step };
}

describe("stool: sitting and waiting for customers", () => {
  it("hops onto the seat, sits with the body bottom on the seat and the feet off the floor", () => {
    const { scene, motor, step } = makeWorld();
    const seat = scene.seat();
    motor.walkTo(seat.x - 13);
    step(4);
    motor.sitOn(seat);
    expect(motor.sitting).toBe(true);
    expect(motor.seated).toBe(false);
    step(0.6);
    expect(motor.seated).toBe(true);
    step(1);
    expect(Math.abs(motor.root.x - seat.x)).toBeLessThan(0.01);
    expect(Math.abs(motor.root.y - seat.y)).toBeLessThan(0.6);
    for (const side of SIDES) {
      // 悬空：脚尖离地，而且不比站着时的脚更低。
      expect(motor.geometry.legs[side].end.y).toBeLessThan(LAYOUT.floorY - 3);
    }
  });

  it("walking from the stool first hops down, then walks there", () => {
    const { scene, motor, step } = makeWorld();
    motor.seatAt(scene.seat());
    step(0.5);
    motor.walkTo(LAYOUT.homeX);
    expect(motor.walking).toBe(true);
    step(0.2);
    expect(motor.seated).toBe(false);
    step(6);
    expect(motor.walking).toBe(false);
    expect(motor.sitting).toBe(false);
    expect(Math.abs(motor.root.x - LAYOUT.homeX)).toBeLessThan(1);
    expect(Math.abs(motor.root.y - (LAYOUT.floorY - GROUND_OFFSET))).toBeLessThan(3);
  });

  it("being picked up lifts it off the stool", () => {
    const { scene, motor, step } = makeWorld();
    motor.seatAt(scene.seat());
    step(0.3);
    motor.grab(motor.geometry.head.top);
    expect(motor.sitting).toBe(false);
    motor.dragTo({ x: motor.geometry.head.top.x - 30, y: 60 });
    step(1);
    motor.release();
    step(3);
    expect(motor.mode).toBe("ground");
    expect(motor.sitting).toBe(false);
  });

  it("the brain opens the stall sitting, gets up to work, and goes back to the stool to wait after restocking", () => {
    const { scene, motor, ctx, step } = makeWorld(9);
    motor.seatAt(scene.seat());
    const brain = new Brain(ctx, new StallRoutine(ctx), (host) => new StallAntics(ctx, host));
    let firstWork = -1;
    let t = 0;
    const tick = 0.25;
    while (t < 60 && firstWork < 0) {
      step(tick, brain);
      t += tick;
      if (brain.state === "inspectStone") firstWork = t;
    }
    expect(firstWork, "starts inspecting after the opening wait").toBeGreaterThan(5);
    // 跑到换完料，然后应该回凳子上坐着等客。
    let restocked = -1;
    let seatedAfter = -1;
    while (t < 900 && seatedAfter < 0) {
      step(tick, brain);
      t += tick;
      if (restocked < 0 && brain.state === "restock") restocked = t;
      if (restocked > 0 && brain.state !== "restock" && motor.seated) seatedAfter = t;
    }
    expect(restocked).toBeGreaterThan(0);
    expect(seatedAfter - restocked, "sits down soon after restocking").toBeLessThan(40);
    expect(scene.work.stage).toBe("raw");
  }, 60_000);
});
