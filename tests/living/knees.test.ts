import { describe, expect, it } from "vitest";
import type { Vec2 } from "../../src/living/core/math";
import { CharacterMotor } from "../../src/living/motion/motor";
import { GROUND_OFFSET, SIDES } from "../../src/living/rig/flork-model";
import { LAYOUT, StallScene } from "../../src/living/scene/stall-scene";

const DT = 1 / 120;
/** 弧线中点偏离弦中点超过这么多（世界单位）才算“明显弯曲”，直腿不参与判断。 */
const BENT = 0.4;

function makeWorld(facing: 1 | -1) {
  const scene = new StallScene(3);
  const motor = new CharacterMotor(scene.environment(), { x: LAYOUT.homeX, y: LAYOUT.floorY - GROUND_OFFSET }, { facing, seed: 3 });
  const step = (seconds: number, each?: () => void): void => {
    for (let t = 0; t < seconds; t += DT) {
      motor.step(DT);
      scene.update(DT, motor);
      each?.();
    }
  };
  return { scene, motor, step };
}

const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;

/**
 * 每条腿的膝盖（弧线中点相对弦中点的偏移）在身体中轴（根点 → 头顶）的哪一侧，和嘴在哪一侧比较。
 * 用身体中轴而不是世界坐标：倒拎、侧飞时同样成立。
 */
function knees(motor: CharacterMotor): Array<{ bend: number; towardMouth: boolean }> {
  const g = motor.geometry;
  const axis = { x: g.head.top.x - motor.root.x, y: g.head.top.y - motor.root.y };
  const mouthSide = Math.sign(cross(axis, { x: g.head.mouth.x - motor.root.x, y: g.head.mouth.y - motor.root.y }));
  return SIDES.map((side) => {
    const pts = g.legs[side].points;
    const a = pts[0];
    const b = pts[pts.length - 1];
    const m = pts[Math.floor(pts.length / 2)];
    const off = { x: m.x - (a.x + b.x) / 2, y: m.y - (a.y + b.y) / 2 };
    return { bend: Math.hypot(off.x, off.y), towardMouth: mouthSide !== 0 && Math.sign(cross(axis, off)) === mouthSide };
  });
}

/** 检查当前帧所有明显弯曲的腿，返回其中膝盖朝嘴的条数与总条数。 */
function tally(motor: CharacterMotor, counts: { bent: number; good: number }): void {
  for (const k of knees(motor)) {
    if (k.bend < BENT) continue;
    counts.bent += 1;
    if (k.towardMouth) counts.good += 1;
  }
}

describe("knees bend toward the mouth, like a person's", () => {
  for (const facing of [1, -1] as const) {
    it(`walking, turning round and standing (facing ${facing})`, () => {
      const { motor, step } = makeWorld(facing);
      step(1);
      const counts = { bent: 0, good: 0 };
      const each = (): void => tally(motor, counts);
      // 往前走、掉头往回走、停下站着。
      motor.walkTo(LAYOUT.homeX + 70 * facing);
      step(3, each);
      motor.walkTo(LAYOUT.homeX - 50 * facing);
      step(4, each);
      step(1, each);
      expect(counts.bent).toBeGreaterThan(200);
      expect(counts.good).toBe(counts.bent);
    });

    it(`hopping onto the stool and sitting (facing ${facing})`, () => {
      const { scene, motor, step } = makeWorld(facing);
      const seat = scene.stoolSeat();
      motor.walkTo(seat.x - 13);
      step(4);
      const counts = { bent: 0, good: 0 };
      motor.sitOn(seat);
      step(2, () => tally(motor, counts));
      expect(motor.seated).toBe(true);
      expect(counts.bent).toBeGreaterThan(100);
      expect(counts.good).toBe(counts.bent);
    });

    it(`hanging still when held by the head, and upside down when held by the bottom (facing ${facing})`, () => {
      const { motor, step } = makeWorld(facing);
      step(1);
      const counts = { bent: 0, good: 0 };
      // 拎着头顶提起来，等摆停：腿自然下垂、微微弯着。
      motor.grab(motor.geometry.head.top);
      motor.dragTo({ x: LAYOUT.homeX, y: 60 });
      step(2.5);
      step(0.5, () => tally(motor, counts));
      const upright = counts.bent;
      expect(upright).toBeGreaterThan(50);
      motor.release();
      step(2);
      // 拎着身体底部提起来：整个人倒挂过来，腿搭在身上。
      motor.grab({ x: motor.root.x, y: motor.root.y + 2 });
      motor.dragTo({ x: LAYOUT.homeX, y: 60 });
      step(4);
      expect(Math.abs(Math.cos(motor.rot))).toBeGreaterThan(0.8);
      expect(Math.cos(motor.rot)).toBeLessThan(0);
      step(0.5, () => tally(motor, counts));
      expect(counts.bent - upright).toBeGreaterThan(50);
      expect(counts.good).toBe(counts.bent);
    });
  }
});
