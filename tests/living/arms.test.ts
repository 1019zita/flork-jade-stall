import { describe, expect, it } from "vitest";
import { Brain, type Senses } from "../../src/living/behavior/brain";
import { StallAntics } from "../../src/living/behavior/stall-antics";
import { StallRoutine } from "../../src/living/behavior/stall-routine";
import { Actor } from "../../src/living/cast/actor";
import { distance, mix, pointInPolygon, wrapAngle, type Vec2 } from "../../src/living/core/math";
import { Rng } from "../../src/living/core/random";
import { actorContext } from "../../src/living/motion/action-library";
import { LimpArm } from "../../src/living/motion/limp-arm";
import { CharacterMotor } from "../../src/living/motion/motor";
import { elbowDirection, naturalElbow, solveArm, turnElbow, type Dir3 } from "../../src/living/rig/arm";
import { ARMS, GROUND_OFFSET, SIDES, type Side } from "../../src/living/rig/flork-model";
import { Effects } from "../../src/living/scene/effects";
import { LAYOUT, StallScene } from "../../src/living/scene/stall-scene";
import { DT, makeWorld } from "./support/office-world";

const LENGTH = 32;
const BONE = LENGTH / 2;
const DEG = Math.PI / 180;
const O: Vec2 = { x: 0, y: 0 };
const at = (deg: number, d: number): Vec2 => ({ x: Math.sin(deg * DEG) * d, y: Math.cos(deg * DEG) * d });
const angleBetween = (a: Dir3, b: Dir3): number => Math.acos(Math.min(1, Math.max(-1, a.x * b.x + a.y * b.y + a.z * b.z))) / DEG;

/** 肘往身体前方折了多少度（负数是反关节）：上臂和前臂在画面上的夹角。 */
function flex(shoulder: Vec2, elbow: Vec2, hand: Vec2, forward: number): number {
  const upper = Math.atan2(elbow.y - shoulder.y, elbow.x - shoulder.x);
  const fore = Math.atan2(hand.y - elbow.y, hand.x - elbow.x);
  return wrapAngle((upper - fore) * forward) / DEG;
}

/** 无渲染的摊位：和办公室的 makeWorld 同一套步进，没有来访的人，只演叫他演的。 */
function makeStall(seed: number) {
  const scene = new StallScene(seed);
  const motor = new CharacterMotor(scene.environment(), { x: LAYOUT.homeX, y: LAYOUT.floorY - GROUND_OFFSET }, { facing: -1, seed });
  motor.seatAt(scene.seat());
  const rng = new Rng(seed);
  const effects = new Effects(rng);
  const host = new Actor("host", motor);
  const ctx = actorContext(host, scene, effects, rng);
  const brain = new Brain(ctx, new StallRoutine(ctx), (body) => new StallAntics(ctx, body));
  brain.autonomy = false;
  motor.events.landed = (impact) => brain.landed(impact);
  const quiet: Senses = { cursor: null, cursorIdle: 99, cursorSpeed: 0, overHead: false };
  const step = (seconds: number, each?: () => void): void => {
    for (let n = Math.round(seconds / DT); n > 0; n -= 1) {
      brain.update(DT, quiet);
      host.step(DT);
      scene.update(DT, motor);
      effects.update(DT, scene.bounds());
      each?.();
    }
  };
  return { scene, motor, brain, step };
}

/** 逐步盯着两只手臂：肘相对肩和手，一步（1/120 秒）最多挪了多远。 */
function elbowWatch(motor: CharacterMotor) {
  const last: Partial<Record<Side, { shoulder: Vec2; hand: Vec2; elbow: Vec2 }>> = {};
  const worst = { jump: 0 };
  const see = (): void => {
    for (const side of SIDES) {
      const { root: shoulder, end: hand, points } = motor.geometry.arms[side];
      // 画出来的那条线正中间的一点（肘是圆的）。
      const elbow = points[points.length >> 1];
      const was = last[side];
      if (was) {
        const carried = mix({ x: shoulder.x - was.shoulder.x, y: shoulder.y - was.shoulder.y }, { x: hand.x - was.hand.x, y: hand.y - was.hand.y }, 0.5);
        worst.jump = Math.max(worst.jump, Math.hypot(elbow.x - was.elbow.x - carried.x, elbow.y - was.elbow.y - carried.y));
      }
      last[side] = { shoulder, hand, elbow };
    }
  };
  return { worst, see };
}

const reachOf = (motor: CharacterMotor, side: Side): number =>
  distance(motor.geometry.shoulders[side], motor.handEnd(side)) / (ARMS[side].length * motor.scale);

describe("an arm is two bones and an elbow", () => {
  it("puts the hand exactly where it is asked and never stretches its bones", () => {
    const rng = new Rng(5);
    for (let i = 0; i < 3000; i += 1) {
      const hand = at(rng.range(-180, 180), rng.range(0, LENGTH * 1.06));
      const dir = elbowDirection(O, hand, LENGTH, rng.chance(0.5) ? 1 : -1, rng.range(-3, 3));
      const arm = solveArm(O, hand, LENGTH, dir);
      expect(arm.reached).toBe(true);
      expect(distance(arm.end, hand)).toBeLessThan(1e-9);
      expect(distance(arm.points[arm.points.length - 1], hand)).toBeLessThan(1e-9);
      // 骨头冲着镜头时看上去短一截，但绝不会比本来长（伸到头时允许长一点点）。
      const upper = distance(O, arm.elbow);
      const fore = distance(arm.elbow, hand);
      const most = distance(O, hand) < LENGTH * 0.9 ? BONE : BONE * 1.08;
      expect(Math.max(upper, fore)).toBeLessThan(most + 1e-6);
    }
    const far = solveArm(O, { x: 60, y: 0 }, LENGTH, { x: 0, y: 1, z: 0 });
    expect(far.reached).toBe(false);
    expect(far.end.x).toBeCloseTo(LENGTH * 1.06);
  });

  it("keeps a bend at full reach and does not fold shut close to the shoulder", () => {
    for (let ratio = 0.6; ratio <= 1.0601; ratio += 0.02) {
      const hand = at(90, LENGTH * ratio);
      const { elbow } = solveArm(O, hand, LENGTH, { x: 0, y: 1, z: 0 });
      const bend = Math.abs(flex(O, elbow, hand, -1));
      expect(bend, `reach ${ratio.toFixed(2)}`).toBeGreaterThan(12);
      expect(bend, `reach ${ratio.toFixed(2)}`).toBeLessThan(110);
    }
    // 手就在肩膀跟前：前臂往镜头这边伸，画面上的手臂变短，不是两段叠成一条缝。
    const { elbow } = solveArm(O, { x: 1, y: 0 }, LENGTH, elbowDirection(O, { x: 1, y: 0 }, LENGTH, 1, 0));
    expect(distance(O, elbow)).toBeLessThan(BONE);
  });

  it.each([
    ["resting at his side", { x: 15, y: 31 }, (e: Dir3) => e.x < -0.7],
    ["on the hip", { x: 2.4, y: 27 }, (e: Dir3) => e.x > 0.9],
    ["on the belly", { x: -15, y: 13 }, (e: Dir3) => e.x > 0.4 && e.y > 0.6],
    ["reaching out over a desk", { x: 24, y: 4 }, (e: Dir3) => e.y > 0.9],
    ["lifting a cup to his mouth", { x: 14, y: -9 }, (e: Dir3) => e.y > 0.6 && e.x > 0.3],
    ["waving", { x: 14, y: -24 }, (e: Dir3) => e.x > 0.7],
    ["on top of his head", { x: -10, y: -26 }, (e: Dir3) => e.x > 0.8],
  ])("bends the elbow to the natural side: hand %s", (_, hand, natural) => {
    const e = naturalElbow(hand, LENGTH);
    expect(natural(e), JSON.stringify(e)).toBe(true);
    expect(Math.hypot(e.x, e.y, e.z)).toBeCloseTo(1);
  });

  it("turns the elbow smoothly while the hand circles the shoulder, passing in front of him when it changes sides", () => {
    // 手离肩 9 上下、正下方的那一点是例外（见 naturalElbow 的说明），那里靠 turnElbow 限速。
    for (const d of [2, 4, 14, 20, 26, 31]) {
      let was = naturalElbow(at(0, d), LENGTH);
      let front = 0;
      for (let deg = 0.5; deg <= 360; deg += 0.5) {
        const now = naturalElbow(at(deg, d), LENGTH);
        expect(angleBetween(was, now), `radius ${d}, ${deg}°`).toBeLessThan(6.5);
        front = Math.max(front, now.z);
        if (d > 10) expect(now.z, `radius ${d}, ${deg}°: never behind his back`).toBeGreaterThan(-1e-6);
        was = now;
      }
      if (d > 10) expect(front).toBeGreaterThan(0.9);
    }
  });

  it("limits how fast the elbow turns and always gets there", () => {
    const hand = { x: 20, y: 0 };
    const goal: Dir3 = { x: 0, y: 1, z: 0 };
    let dir: Dir3 = { x: 0, y: -1, z: 0 };
    let front = 0;
    for (let i = 0; i < 40; i += 1) {
      const next = turnElbow(dir, goal, O, hand, LENGTH, 0.1);
      expect(angleBetween(dir, next) * DEG).toBeLessThan(0.1 + 1e-6);
      front = Math.max(front, next.z);
      dir = next;
    }
    expect(dir.y).toBeCloseTo(1);
    // 正好相反时从身前转过去。
    expect(front).toBeGreaterThan(0.95);
  });
});

describe("a limp arm", () => {
  it("swings like bones on a hinge: they keep their length, the elbow never bends backwards or past its stop", () => {
    const rng = new Rng(9);
    for (let trial = 0; trial < 12; trial += 1) {
      const arm = new LimpArm();
      const forward = trial % 2 ? 1 : -1;
      const amp = rng.range(20, 110);
      const period = rng.range(0.35, 1.3);
      let shoulder: Vec2 = { x: 0, y: 0 };
      const hand = at(rng.range(-180, 180), rng.range(14, 30));
      const natural = elbowDirection(shoulder, hand, LENGTH, trial % 4 < 2 ? 1 : -1, 0);
      arm.start(shoulder, BONE, forward, hand, { x: rng.range(-300, 300), y: rng.range(-300, 300) }, natural);
      for (let t = 0; t < 8; t += DT) {
        if (t < 4) shoulder = { x: amp * Math.sin((t / period) * 6.283), y: 0.4 * amp * Math.sin((t / period) * 9.1) };
        arm.step(DT, shoulder, BONE, forward, { x: 0, y: 620 });
        expect(distance(shoulder, arm.elbow)).toBeCloseTo(BONE, 6);
        expect(distance(arm.elbow, arm.hand)).toBeCloseTo(BONE, 6);
        const bend = flex(shoulder, arm.elbow, arm.hand, forward);
        expect(bend, `trial ${trial}, ${t.toFixed(2)} s`).toBeGreaterThan(0);
        expect(bend, `trial ${trial}, ${t.toFixed(2)} s`).toBeLessThan(140);
        // 画出来的肘从原来的朝向转过去（最多转半圈）；转完以后甩得再快也在骨头的肘那一侧，不会看着像反了。
        const drawn = solveArm(shoulder, arm.hand, LENGTH, arm.elbowDir);
        if (t > 0.25) expect(flex(shoulder, drawn.elbow, drawn.end, forward), `trial ${trial}, ${t.toFixed(2)} s`).toBeGreaterThan(0);
      }
      // 停下来四秒：松松地弯着一点、垂在肩膀底下略靠前，不再晃。
      const ahead = (arm.hand.x - shoulder.x) * forward;
      expect(ahead).toBeGreaterThan(1);
      expect(ahead).toBeLessThan(11);
      expect(arm.hand.y - shoulder.y).toBeGreaterThan(LENGTH * 0.92);
      expect(Math.hypot(arm.velocity.x, arm.velocity.y)).toBeLessThan(25);
    }
  });

  it.each([
    ["at the desk", () => makeWorld(4, { screen: true, autonomy: false })],
    ["at the stall", () => makeStall(4)],
  ])("never bends backwards on the character either while he is swung about %s", (_, make) => {
    const w = make();
    const { motor } = w;
    w.step(1);
    let held = 0;
    let wrong = 0;
    const { worst, see } = elbowWatch(motor);
    const watch = (): void => {
      held = motor.mode === "ground" ? 0 : held + DT;
      see();
      // 刚被拎起来的头一下，肘还在从原来的姿势转过去。
      if (held < 0.3) return;
      for (const side of SIDES) {
        const { root, joint, end } = motor.geometry.arms[side];
        if (flex(root, joint, end, motor.mirror) < 0) wrong += 1;
      }
    };
    const head = { ...motor.geometry.head.top };
    w.brain.grabbed(head);
    for (let t = 0; t < 4; t += DT) {
      const k = Math.min(1, t / 0.4);
      motor.dragTo({ x: head.x + k * 45 * Math.sin(t * 6.5), y: head.y - k * 60 });
      w.step(DT, watch);
    }
    w.brain.released();
    w.step(1, watch);
    expect(wrong).toBe(0);
    expect(worst.jump).toBeLessThan(6);
  });
});

describe("arms on the character", () => {
  it("types with both elbows comfortably bent, side by side", () => {
    const w = makeWorld(3, { screen: true, autonomy: false });
    const { motor } = w;
    w.brain.perform("code");
    w.step(3);
    const sum: Record<Side, number> = { L: 0, R: 0 };
    let n = 0;
    w.step(6, () => {
      n += 1;
      for (const side of SIDES) {
        const reach = reachOf(motor, side);
        sum[side] += reach;
        expect(reach, side).toBeGreaterThan(0.5);
        expect(reach, side).toBeLessThan(0.98);
        // 肘在胳膊底下，不翻到上面去。
        const { root, joint, end } = motor.geometry.arms[side];
        expect(joint.y, side).toBeGreaterThan((root.y + end.y) / 2);
      }
    });
    for (const side of SIDES) {
      expect(sum[side] / n, side).toBeGreaterThan(0.65);
      expect(sum[side] / n, side).toBeLessThan(0.9);
    }
  });

  it("carries what he holds along with his shoulder: leaning changes neither the reach nor the bend", () => {
    const shape = (lean: number, at: Vec2): { offset: Vec2; onBody: boolean } => {
      const w = makeWorld(6, { autonomy: false });
      const { motor } = w;
      motor.setHandGoal("R", { kind: "local", at });
      motor.override("lean", lean);
      motor.override("lookX", 0);
      w.step(3);
      const hand = motor.handEnd("R");
      const shoulder = motor.geometry.shoulders.R;
      return { offset: { x: hand.x - shoulder.x, y: hand.y - shoulder.y }, onBody: pointInPolygon(hand, motor.geometry.contour) };
    };
    const cup = { x: 45, y: -42 };
    const upright = shape(0, cup);
    for (const lean of [-0.3, 0.35]) expect(distance(shape(lean, cup).offset, upright.offset), `lean ${lean}`).toBeLessThan(1);
    // 手捂在肚子上就跟着肚子走，弯腰、后仰都不会从身上滑开。
    for (const lean of [-0.3, 0, 0.35]) expect(shape(lean, { x: 12, y: -34 }).onBody, `lean ${lean}`).toBe(true);
  });

  it("hangs his arms from the shoulders, however he leans", () => {
    for (const lean of [-0.25, 0, 0.3]) {
      const w = makeWorld(6, { autonomy: false });
      const { motor } = w;
      motor.override("lean", lean);
      w.step(3);
      for (const side of SIDES) {
        const { shoulder, restHand } = ARMS[side];
        const hand = motor.handEnd(side);
        const from = motor.geometry.shoulders[side];
        const rest = { x: restHand.x - shoulder.x, y: restHand.y - shoulder.y };
        expect(distance({ x: hand.x - from.x, y: hand.y - from.y }, rest), `${side}, lean ${lean}`).toBeLessThan(3);
      }
    }
  });

  it("never snaps an elbow across, or slips an arm behind him, while he minds the stall", () => {
    const { motor, brain, step } = makeStall(2);
    const { worst, see } = elbowWatch(motor);
    let hidden = 0;
    const watch = (): void => {
      see();
      for (const side of SIDES) if (!motor.geometry.arms[side].front) hidden += 1;
    };
    for (const act of ["jadeInspect", "jadeWindow", "magnifier", "stroll", "wave", "stretch"]) {
      brain.perform(act);
      step(0.5, watch);
      for (let t = 0; brain.runner.busy && t < 9; t += 0.1) step(0.1, watch);
      expect(worst.jump, act).toBeLessThan(5);
    }
    // 手臂在身体边上晃的时候不会一会儿露、一会儿藏。
    expect(hidden).toBe(0);
  });

  it("moves an arm in front of him or behind him only while it hangs clear of his body", () => {
    const w = makeWorld(1, { screen: true, autonomy: false });
    const { motor, brain } = w;
    let front = motor.geometry.arms.L.front;
    let changes = 0;
    const watch = (): void => {
      const { arms, contour } = motor.geometry;
      expect(arms.R.front).toBe(true);
      if (arms.L.front === front) return;
      front = arms.L.front;
      changes += 1;
      // 叠着的时候换，那一截手臂就凭空冒出来、或者凭空不见。
      expect(arms.L.points.filter((p) => pointInPolygon(p, contour)).length, brain.runner.name ?? "").toBeLessThan(3);
    };
    // 改 bug 时两只手在肚子前面合拢，又伸回键盘；靠着椅背时一只手抱着后脑勺。
    for (const act of ["code", "hardBug", "kickBack"]) {
      brain.perform(act);
      w.step(0.5, watch);
      for (let t = 0; brain.runner.busy && t < 20; t += 0.1) w.step(0.1, watch);
      w.step(1, watch);
    }
    expect(changes).toBeGreaterThan(5);
  });

  it("never snaps an elbow across while he works at the desk", () => {
    const w = makeWorld(2, { screen: true, autonomy: false });
    const { motor, brain, scene } = w;
    const { worst, see } = elbowWatch(motor);
    for (const act of ["code", "hardBug", "solve", "sip", "kickBack", "stretch", "wave"]) {
      if (act === "stretch") Object.assign(scene.work.ticket, { bugs: [] });
      brain.perform(act);
      w.step(0.5, see);
      for (let t = 0; brain.runner.busy && t < 9; t += 0.1) w.step(0.1, see);
      expect(worst.jump, act).toBeLessThan(5);
    }
  });
});
