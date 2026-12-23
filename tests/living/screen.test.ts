import { describe, expect, it } from "vitest";
import { Brain } from "../../src/living/behavior/brain";
import { StallRoutine } from "../../src/living/behavior/stall-routine";
import { StallAntics } from "../../src/living/behavior/stall-antics";
import { Rng } from "../../src/living/core/random";
import { Actor } from "../../src/living/cast/actor";
import { actorContext } from "../../src/living/motion/action-library";
import type { StallContext } from "../../src/living/motion/jade-actions";
import { CharacterMotor } from "../../src/living/motion/motor";
import { GROUND_OFFSET, SIDES } from "../../src/living/rig/flork-model";
import { Effects } from "../../src/living/scene/effects";
import { FRONT_FLOOR_Y, LAYOUT, StallScene } from "../../src/living/scene/stall-scene";

const DT = 1 / 120;
/** 1920×1032 工作区、摊位在右下角时的可见世界（与 living-app 的换算一致）。 */
const SCREEN = { left: -441.8, right: 296.6, top: -161.3, floor: FRONT_FLOOR_Y };

function makeWorld(seed = 3, screen = true) {
  const scene = new StallScene(seed);
  if (screen) scene.screen = { ...SCREEN };
  const motor = new CharacterMotor(scene.environment(), { x: LAYOUT.homeX, y: LAYOUT.floorY - GROUND_OFFSET }, { facing: 1, seed });
  const rng = new Rng(seed);
  const effects = new Effects(rng);
  const ctx: StallContext = actorContext(new Actor("host", motor), scene, effects, rng);
  const brain = new Brain(ctx, new StallRoutine(ctx), (host) => new StallAntics(ctx, host));
  motor.events.landed = (impact) => brain.landed(impact);
  const step = (seconds: number, withBrain = true): void => {
    for (let t = 0; t < seconds; t += DT) {
      if (withBrain) brain.update(DT, { cursor: null, cursorIdle: 99, cursorSpeed: 0, overHead: false });
      ctx.actor.step(DT);
      scene.update(DT, motor);
      effects.update(DT, scene.bounds());
    }
  };
  return { scene, motor, brain, step };
}

/** 整个身体（轮廓 + 腿）都在屏幕里（允许 `slack` 个单位的一帧滞后）。 */
function expectOnScreen(motor: CharacterMotor, slack = 3): void {
  const g = motor.geometry;
  for (const p of [...g.contour, ...g.legs.L.points, ...g.legs.R.points]) {
    expect(p.y).toBeGreaterThan(SCREEN.top - slack);
    expect(p.x).toBeGreaterThan(SCREEN.left - slack);
    expect(p.x).toBeLessThan(SCREEN.right + slack);
  }
}

/** 抓住头顶，慢慢拎到 `to`，等摆停了再松手（不带初速度地放下）。 */
function dropAt(w: ReturnType<typeof makeWorld>, to: { x: number; y: number }): void {
  const head = w.motor.geometry.head.top;
  w.brain.grabbed(head);
  for (let i = 1; i <= 240; i += 1) {
    const t = i / 240;
    w.motor.dragTo({ x: head.x + (to.x - head.x) * t, y: head.y + (to.y - head.y) * t });
    w.step(DT);
  }
  w.step(2.5);
  w.brain.released();
}

describe("full-screen world: screen floor, ramp and walls", () => {
  it("the floor is the stall's back row at the stall and the screen floor elsewhere, joined by a smooth ramp", () => {
    const { scene } = makeWorld();
    for (const x of [LAYOUT.minX, LAYOUT.homeX, 200, LAYOUT.maxX]) expect(scene.floorAt(x)).toBe(LAYOUT.floorY);
    for (const x of [-300, LAYOUT.minX - 30, LAYOUT.maxX + 30]) expect(scene.floorAt(x)).toBeCloseTo(FRONT_FLOOR_Y, 6);
    let prev = scene.floorAt(LAYOUT.minX);
    for (let x = LAYOUT.minX; x > LAYOUT.minX - 30; x -= 0.5) {
      const y = scene.floorAt(x);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(y - prev).toBeLessThan(1);
      prev = y;
    }
    // 没有全屏（旧的摊位小窗）：地面处处是后排。
    expect(makeWorld(3, false).scene.floorAt(-300)).toBe(LAYOUT.floorY);
  });

  it("the motor's range follows the screen live", () => {
    const { scene, motor } = makeWorld();
    expect(motor.env.minX).toBeCloseTo(SCREEN.left + 16, 6);
    expect(motor.env.edges).toEqual({ left: SCREEN.left, right: SCREEN.right, top: SCREEN.top });
    scene.screen = { ...SCREEN, left: -100 };
    expect(motor.env.minX).toBeCloseTo(-84, 6);
    scene.screen = null;
    expect(motor.env.minX).toBe(LAYOUT.minX);
    expect(motor.env.maxThrow).toBeUndefined();
  });

  it("dropped far from the stall: lands on the screen floor, then walks back and climbs into the back row", () => {
    const w = makeWorld();
    const { motor, scene } = w;
    dropAt(w, { x: -320, y: 40 });
    let landedX = Number.NaN;
    for (let t = 0; t < 4 && motor.mode !== "ground"; t += DT) w.step(DT);
    expect(motor.mode).toBe("ground");
    landedX = motor.root.x;
    expect(scene.atHome(landedX)).toBe(false);
    expect(motor.root.y).toBeCloseTo(FRONT_FLOOR_Y - GROUND_OFFSET, 0);
    // 走回去：脚始终踩在脚下的地面上（屏幕地面 → 坡 → 后排）。
    let home = -1;
    for (let t = 0; t < 30; t += 0.05) {
      w.step(0.05);
      for (const side of SIDES) {
        const foot = motor.pose.feet[side];
        expect(foot.y).toBeLessThanOrEqual(scene.floorAt(foot.x) + 0.01);
      }
      if (scene.atHome(motor.root.x)) {
        home = t;
        break;
      }
    }
    expect(home, "walks back to the stall").toBeGreaterThan(0);
    // 超过 300 个单位的路，小跑着回来：比按步速走要快。
    expect(home).toBeLessThan(Math.abs(LAYOUT.minX - landedX) / 44);
    w.step(3);
    expect(motor.root.y).toBeCloseTo(LAYOUT.floorY - GROUND_OFFSET, 0);
    expect(motor.pace).toBe(1);
  }, 30_000);

  it("skimming low along the screen floor into the stall never teleports up onto the back row", () => {
    // 不同速度贴地横着飞向摊位：慢的落在坡上，快的撞上桌子侧面弹回去；都不能从屏幕地面一下子“瞬移”到后排。
    let bounces = 0;
    for (const speed of [250, 450, 700, 950]) {
      for (const lift of [1, 4, 9]) {
        const w = makeWorld();
        const { motor, scene } = w;
        motor.mode = "air";
        motor.root = { x: -10, y: FRONT_FLOOR_Y - lift - GROUND_OFFSET };
        motor.vel = { x: speed, y: -30 };
        motor.rot = 0;
        motor.rotVel = 0;
        let feetBefore = 0;
        let bounced = false;
        for (let t = 0; t < 4 && motor.mode === "air"; t += DT) {
          feetBefore = motor.root.y + GROUND_OFFSET * Math.cos(motor.rot);
          w.step(DT, false);
          if (motor.vel.x < 0) bounced = true;
        }
        if (bounced) bounces += 1;
        expect(motor.mode, `speed ${speed} lift ${lift}`).toBe("ground");
        expect(feetBefore - scene.floorAt(motor.root.x), `speed ${speed} lift ${lift}`).toBeLessThan(6);
      }
    }
    expect(bounces, "the fast ones hit the side of the stall").toBeGreaterThan(0);
  });

  it("shiftX moves the whole character rigidly", () => {
    const { motor, step } = makeWorld();
    step(1, false);
    const before = { root: { ...motor.root }, footL: { ...motor.pose.feet.L }, hand: motor.handEnd("R"), head: { ...motor.geometry.head.top } };
    motor.shiftX(37);
    expect(motor.root.x - before.root.x).toBeCloseTo(37, 9);
    expect(motor.pose.feet.L.x - before.footL.x).toBeCloseTo(37, 9);
    expect(motor.handEnd("R").x - before.hand.x).toBeCloseTo(37, 6);
    expect(motor.geometry.head.top.x - before.head.x).toBeCloseTo(37, 6);
    step(0.5, false);
    // 平移后接着站得稳（没有被弹簧拽回原处）。
    expect(motor.root.x - before.root.x).toBeCloseTo(37, 1);
  });

  it("throws may be harder on a full screen, but the walls and ceiling still keep it on screen", () => {
    const w = makeWorld();
    const { motor } = w;
    const head = motor.geometry.head.top;
    w.brain.grabbed(head);
    // 一甩：抓点 0.1 秒内往左上方甩出 360×240（与应用一致，抓点在屏幕内），甩到一半松手。
    for (let i = 1; i <= 12; i += 1) {
      motor.dragTo({ x: Math.max(SCREEN.left + 2, head.x - i * 30), y: Math.max(SCREEN.top + 2, head.y - i * 20) });
      w.step(DT, false);
    }
    w.brain.released();
    expect(Math.hypot(motor.vel.x, motor.vel.y)).toBeLessThanOrEqual(980 + 1e-6);
    expect(Math.hypot(motor.vel.x, motor.vel.y)).toBeGreaterThan(460);
    for (let t = 0; t < 8; t += DT) {
      w.step(DT, false);
      expectOnScreen(motor);
    }
    expect(motor.mode).toBe("ground");
  });

  it("spinning upside down against the ceiling or sideways into a wall keeps the whole body on screen", () => {
    for (const [vx, vy, spin] of [
      [0, -900, 9],
      [0, -900, -9],
      [-900, -200, 7],
      [900, -250, -7],
    ]) {
      const w = makeWorld();
      const { motor } = w;
      motor.mode = "air";
      motor.root = { x: vx < 0 ? SCREEN.left + 60 : vx > 0 ? SCREEN.right - 60 : 0, y: SCREEN.top + 120 };
      motor.vel = { x: vx, y: vy };
      motor.rot = Math.PI * 0.9;
      motor.rotVel = spin;
      for (let t = 0; t < 3 && motor.mode === "air"; t += DT) {
        w.step(DT, false);
        expectOnScreen(motor, 3);
      }
    }
  });
});
