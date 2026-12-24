import { describe, expect, it } from "vitest";
import { Dyn1, SPRING } from "../../src/living/core/dynamics";
import { distance, pointInPolygon, polygonArea, polylineLength } from "../../src/living/core/math";
import { Rng } from "../../src/living/core/random";
import { ActionRunner, Coroutine, all, until, type Script } from "../../src/living/motion/actions";
import { EXPRESSIONS, GESTURES, type ExpressionId } from "../../src/living/motion/expressions";
import { Actor } from "../../src/living/cast/actor";
import { actorContext } from "../../src/living/motion/action-library";
import { examineWithMagnifier, inspectWithFlashlight, type StallContext } from "../../src/living/motion/jade-actions";
import { CharacterMotor } from "../../src/living/motion/motor";
import { ARMS, BODY, EYES, GROUND_OFFSET, SIDES } from "../../src/living/rig/flork-model";
import { solveHose } from "../../src/living/rig/limbs";
import { restPose } from "../../src/living/rig/pose";
import { solveCharacter } from "../../src/living/rig/solve";
import { Effects } from "../../src/living/scene/effects";
import { LAYOUT, StallScene } from "../../src/living/scene/stall-scene";

const DT = 1 / 120;

function makeWorld(seed = 7) {
  const scene = new StallScene();
  const motor = new CharacterMotor(scene.environment(), { x: LAYOUT.homeX, y: LAYOUT.floorY - GROUND_OFFSET }, { facing: 1, seed });
  const rng = new Rng(seed);
  const effects = new Effects(rng);
  const ctx: StallContext = actorContext(new Actor("host", motor), scene, effects, rng);
  const runner = new ActionRunner();
  const step = (): void => {
    runner.step(DT);
    ctx.actor.step(DT);
    scene.update(DT, motor);
    effects.update(DT, scene.bounds());
  };
  return { scene, motor, effects, ctx, runner, step };
}

describe("second-order dynamics", () => {
  it("converges to the target and keeps anticipation/overshoot as parameters", () => {
    const d = new Dyn1(SPRING.face, 0);
    let peak = 0;
    for (let i = 0; i < 360; i += 1) peak = Math.max(peak, d.step(DT, 1));
    expect(Math.abs(d.y - 1)).toBeLessThan(1e-3);
    expect(peak).toBeGreaterThan(1); // z < 1：有过冲

    const reach = new Dyn1(SPRING.reach, 0);
    reach.step(DT, 0);
    reach.step(DT, 1);
    expect(reach.v).toBeLessThan(0); // r < 0：先往反方向预备
  });

  it("stays stable at very large time steps", () => {
    const d = new Dyn1({ f: 9, z: 0.2, r: 2 }, 0);
    for (let i = 0; i < 200; i += 1) d.step(0.1, i % 20 < 10 ? 1 : -1);
    expect(Number.isFinite(d.y)).toBe(true);
    expect(Math.abs(d.y)).toBeLessThan(10);
  });
});

describe("rig geometry", () => {
  it("rest pose reproduces the master landmarks exactly", () => {
    const root = { x: 50, y: 80 };
    const geo = solveCharacter(restPose(root));
    expect(distance(geo.contour[0], { x: root.x + BODY.P0.x, y: root.y + BODY.P0.y })).toBeLessThan(1e-9);
    const eyeMid = (i: number) => geo.eyes[i].points[1];
    expect(distance(eyeMid(0), { x: root.x + EYES.far.x, y: root.y + EYES.far.y })).toBeLessThan(1e-6);
    expect(distance(eyeMid(1), { x: root.x + EYES.near.x, y: root.y + EYES.near.y })).toBeLessThan(1e-6);
    for (const side of SIDES) {
      expect(distance(geo.shoulders[side], { x: root.x + ARMS[side].shoulder.x, y: root.y + ARMS[side].shoulder.y })).toBeLessThan(1e-6);
      expect(distance(geo.arms[side].end, { x: root.x + ARMS[side].restHand.x, y: root.y + ARMS[side].restHand.y })).toBeLessThan(1e-6);
    }
  });

  it("mouth is a notch in the head: opening only removes area, continuously", () => {
    const areas = [0, 0.25, 0.5, 0.75, 1].map((open) => {
      const pose = restPose();
      pose.mouthOpen = open;
      pose.mouthWide = 0.6;
      return Math.abs(polygonArea(solveCharacter(pose).contour));
    });
    for (let i = 1; i < areas.length; i += 1) expect(areas[i]).toBeLessThan(areas[i - 1]);
    // 闭嘴时嘴就是一条线：面积与“完全没有嘴”的身体只差采样误差。
    expect(areas[0] - areas[1]).toBeGreaterThan(5);
  });

  it("head stays rigid while the body bends", () => {
    const eyeGap = (lean: number, tilt: number) => {
      const pose = restPose();
      pose.lean = lean;
      pose.headTilt = tilt;
      const geo = solveCharacter(pose);
      return distance(geo.eyes[0].points[1], geo.eyes[1].points[1]);
    };
    const base = eyeGap(0, 0);
    for (const [lean, tilt] of [[0.4, 0], [-0.3, 0.2], [0.2, -0.5]]) expect(eyeGap(lean, tilt)).toBeCloseTo(base, 6);
  });

  it("rubber-hose limbs hit targets exactly, keep their length, and never curl past a semicircle", () => {
    const rng = new Rng(3);
    const semicircleRatio = 2 / Math.PI;
    for (let i = 0; i < 400; i += 1) {
      const root = { x: 0, y: 0 };
      const angle = rng.range(-Math.PI, Math.PI);
      const d = rng.range(10, 31);
      const target = { x: Math.cos(angle) * d, y: Math.sin(angle) * d };
      const hose = solveHose(root, target, 32, rng.chance(0.5) ? 1 : -1, 64);
      expect(hose.reached).toBe(true);
      expect(distance(hose.end, target)).toBeLessThan(1e-9);
      expect(hose.arc).toBeLessThanOrEqual(Math.PI + 1e-9); // 不打结
      const length = polylineLength(hose.points);
      if (d >= 32 * semicircleRatio) {
        expect(Math.abs(length - 32) / 32).toBeLessThan(0.002); // 肢长守恒
      } else {
        // 太近：保持半圆并压缩，长度刚好让末端落在目标上。
        expect(Math.abs(length - (d * Math.PI) / 2) / length).toBeLessThan(0.002);
        expect(length).toBeLessThan(32);
      }
    }
    // 近到压缩极限之内才算够不着。
    expect(solveHose({ x: 0, y: 0 }, { x: 4, y: 0 }, 32, 1).reached).toBe(false);
  });
});

describe("motor", () => {
  it("every expression gesture puts the hands where it says (straight-arm poses excepted)", () => {
    const STRAIGHT_BY_DESIGN = new Set(["up", "limp"]); // 举手、垂手：故意伸直，目标只给方向
    let checked = 0;
    for (const [id, expression] of Object.entries(EXPRESSIONS)) {
      const gesture = expression.gesture;
      if (!gesture || STRAIGHT_BY_DESIGN.has(gesture)) continue;
      const w = makeWorld();
      w.motor.setExpression(id as ExpressionId);
      for (let i = 0; i < 360; i += 1) w.step();
      for (const side of SIDES) {
        const target = GESTURES[gesture][side];
        if (!target) continue;
        expect(distance(w.motor.geometry.arms[side].end, w.motor.handTarget(side)), `${id} ${gesture}.${side}`).toBeLessThan(1.5);
        // 表情带着身子弯腰、压扁，手跟着肩膀或身上那一点走：离手势表里写的地方不会太远。
        expect(distance(w.motor.handTarget(side), w.motor.localToWorld(target)), `${id} ${gesture}.${side}`).toBeLessThan(9);
        expect(w.motor.geometry.arms[side].reached, `${id} ${gesture}.${side}`).toBe(true);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(8);
  });

  it("is deterministic for a fixed seed", () => {
    const a = makeWorld(11);
    const b = makeWorld(11);
    for (const w of [a, b]) {
      w.motor.walkTo(180);
      w.motor.setExpression("talking");
    }
    for (let i = 0; i < 600; i += 1) {
      a.step();
      b.step();
    }
    expect(a.motor.geometry.contour).toEqual(b.motor.geometry.contour);
    expect(a.motor.geometry.arms.R.points).toEqual(b.motor.geometry.arms.R.points);
  });

  it("planted feet never slide while walking", () => {
    const w = makeWorld();
    w.motor.walkTo(LAYOUT.minX);
    const planted: Record<string, { x: number; y: number } | null> = { L: null, R: null };
    let steps = 0;
    w.motor.events.step = () => (steps += 1);
    for (let i = 0; i < 480; i += 1) {
      w.step();
      for (const side of SIDES) {
        const foot = w.motor.pose.feet[side];
        const stepping = (w.motor as unknown as { feet: Record<string, { stepping: boolean }> }).feet[side].stepping;
        if (stepping) {
          planted[side] = null;
        } else {
          if (planted[side]) expect(distance(foot, planted[side]!)).toBeLessThan(1e-9);
          planted[side] = { ...foot };
          expect(foot.y).toBeCloseTo(LAYOUT.floorY, 9);
        }
      }
    }
    expect(steps).toBeGreaterThan(4);
    expect(w.motor.root.x).toBeLessThan(LAYOUT.minX + 1);
  });

  it("a thrown character lands on the floor and settles upright", () => {
    const w = makeWorld();
    const head = w.motor.geometry.head.center;
    w.motor.grab(head);
    for (let i = 0; i < 40; i += 1) {
      w.motor.dragTo({ x: head.x + i * 1.5, y: head.y - i * 2 });
      w.step();
    }
    w.motor.release();
    let landed = 0;
    w.motor.events.landed = (impact) => (landed = impact);
    for (let i = 0; i < 600; i += 1) w.step();
    expect(landed).toBeGreaterThan(0);
    expect(w.motor.mode).toBe("ground");
    expect(Math.abs(w.motor.rot)).toBeLessThan(0.01);
    for (const side of SIDES) expect(w.motor.pose.feet[side].y).toBeCloseTo(LAYOUT.floorY, 6);
  });

  it("a hard upward throw is speed-capped and bounces off the ceiling instead of leaving the window", () => {
    const w = makeWorld();
    const head = w.motor.geometry.head.center;
    w.motor.grab(head);
    let p = { ...head };
    for (let i = 0; i < 12; i += 1) {
      p = { x: p.x + 2, y: p.y - 6 }; // 约 720 单位/秒向上甩
      w.motor.dragTo(p);
      w.step();
    }
    w.motor.release();
    expect(Math.hypot(w.motor.vel.x, w.motor.vel.y)).toBeLessThanOrEqual(460 + 1e-6);
    let minTop = Infinity;
    for (let i = 0; i < 900; i += 1) {
      w.step();
      minTop = Math.min(minTop, w.motor.geometry.head.top.y);
    }
    expect(minTop).toBeGreaterThan(0);
    expect(minTop).toBeLessThan(12); // 确实撞到了天花板，而不是没扔到那么高
    expect(w.motor.mode).toBe("ground");
  });
});

describe("actions are arrival-driven and keep contact by construction", () => {
  function run(script: (ctx: StallContext) => Script, seconds: number) {
    const w = makeWorld();
    const log = { attachGap: [] as number[], maxHeldGap: 0, glowed: false, layerSwitchY: [] as number[], done: false };
    const holders = new Map<string, string | null>();
    const over = { ...w.scene.handOver };
    w.runner.onFinish = (_, cancelled) => (log.done = !cancelled);
    w.runner.play("test", script(w.ctx));
    for (let i = 0; i < seconds * 120 && !log.done; i += 1) {
      w.step();
      for (const prop of Object.values(w.scene.props)) {
        const before = holders.get(prop.spec.id) ?? null;
        if (prop.holder) {
          const gap = distance(prop.pos, w.motor.handEnd(prop.holder.side));
          log.maxHeldGap = Math.max(log.maxHeldGap, gap);
          if (before === null) log.attachGap.push(gap);
        }
        holders.set(prop.spec.id, prop.holder?.side ?? null);
      }
      if (w.scene.stone!.glow.y > 0.5) log.glowed = true;
      for (const side of SIDES) {
        if (w.scene.handOver[side] !== over[side]) {
          log.layerSwitchY.push(w.motor.handEnd(side).y);
          over[side] = w.scene.handOver[side];
        }
      }
    }
    return { w, log };
  }

  it("flashlight inspection: grab at the grip, light the stone, put it back exactly", () => {
    const { w, log } = run(inspectWithFlashlight, 30);
    expect(log.done).toBe(true);
    expect(log.attachGap.length).toBe(1);
    expect(log.maxHeldGap).toBe(0);
    expect(log.glowed).toBe(true);
    const light = w.scene.props.flashlight;
    expect(light.holder).toBeNull();
    for (let i = 0; i < 240; i += 1) w.step();
    expect(distance(light.pos, light.spec.home)).toBeLessThan(0.05);
    // 手只在高过桌沿时换层：永远不会穿过桌面。
    expect(log.layerSwitchY.length).toBeGreaterThan(0);
    for (const y of log.layerSwitchY) expect(y).toBeLessThan(LAYOUT.backEdgeY);
  });

  it("magnifier examination completes and returns the tool", () => {
    const { w, log } = run(examineWithMagnifier, 40);
    expect(log.done).toBe(true);
    expect(log.maxHeldGap).toBe(0);
    for (const y of log.layerSwitchY) expect(y).toBeLessThan(LAYOUT.backEdgeY);
    for (let i = 0; i < 240; i += 1) w.step();
    expect(distance(w.scene.props.magnifier.pos, w.scene.props.magnifier.spec.home)).toBeLessThan(0.05);
  });

  it("cancelling mid-action runs cleanup: hands released, tool flies home", () => {
    const w = makeWorld();
    w.runner.play("inspect", inspectWithFlashlight(w.ctx));
    let i = 0;
    while (!w.scene.props.flashlight.holder && i < 1200) {
      w.step();
      i += 1;
    }
    expect(w.scene.props.flashlight.holder?.side).toBe("R");
    w.runner.cancel();
    expect(w.scene.props.flashlight.holder).toBeNull();
    expect(w.motor.handGoal("R").kind).toBe("auto");
    for (let k = 0; k < 360; k += 1) w.step();
    expect(distance(w.scene.props.flashlight.pos, w.scene.props.flashlight.spec.home)).toBeLessThan(0.05);
  });
});

describe("coroutines", () => {
  it("wait on conditions, run in parallel and clean up on cancel", () => {
    const flags = { a: false, cleaned: false, order: [] as string[] };
    function* child(name: string, seconds: number): Script {
      yield seconds;
      flags.order.push(name);
    }
    function* main(): Script {
      try {
        yield* until(() => flags.a);
        yield* all(child("slow", 0.3), child("fast", 0.1));
        yield 10;
      } finally {
        flags.cleaned = true;
      }
    }
    const co = new Coroutine(main());
    for (let i = 0; i < 10; i += 1) co.step(DT);
    expect(flags.order).toEqual([]);
    flags.a = true;
    for (let i = 0; i < 60; i += 1) co.step(DT);
    expect(flags.order).toEqual(["fast", "slow"]);
    co.cancel();
    expect(flags.cleaned).toBe(true);
  });
});

describe("hit geometry", () => {
  it("silhouette contains the head and excludes empty space", () => {
    const w = makeWorld();
    const geo = w.motor.geometry;
    expect(pointInPolygon(geo.head.center, geo.contour)).toBe(true);
    expect(pointInPolygon({ x: geo.head.center.x, y: geo.head.top.y - 10 }, geo.contour)).toBe(false);
  });
});
