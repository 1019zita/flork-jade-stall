import { describe, expect, it, vi } from "vitest";
import { Brain } from "../../src/living/behavior/brain";
import { StallRoutine } from "../../src/living/behavior/stall-routine";
import { StallAntics } from "../../src/living/behavior/stall-antics";
import { distance, pointInPolygon } from "../../src/living/core/math";
import { Actor } from "../../src/living/cast/actor";
import { Rng } from "../../src/living/core/random";
import { actorContext, landed } from "../../src/living/motion/action-library";
import { ActionRunner } from "../../src/living/motion/actions";
import { EXPRESSIONS } from "../../src/living/motion/expressions";
import type { StallContext } from "../../src/living/motion/jade-actions";
import { CharacterMotor } from "../../src/living/motion/motor";
import { rainbowFlow } from "../../src/living/motion/spin-recovery";
import { Compositor, type Frame, type View } from "../../src/living/render/compositor";
import { SpriteStore } from "../../src/living/render/images";
import { MarksPainter } from "../../src/living/render/marks-painter";
import { StallPainter } from "../../src/living/render/stall-painter";
import { VisualSampler } from "../../src/living/render/visual-signature";
import { GROUND_OFFSET } from "../../src/living/rig/flork-model";
import { restPose } from "../../src/living/rig/pose";
import { solveCharacter } from "../../src/living/rig/solve";
import { DETAIL_BUBBLES, ICON_BUBBLES, placeBubble, WORD_BUBBLES } from "../../src/living/scene/bubble-art";
import { Effects } from "../../src/living/scene/effects";
import type { ScreenBounds } from "../../src/living/scene/stage";
import { FRONT_FLOOR_Y, LAYOUT, StallScene } from "../../src/living/scene/stall-scene";
import { RecordingCanvas, type OpRecord } from "./support/recording-canvas";

const DT = 1 / 120;
const SCREEN: ScreenBounds = { left: -440, right: 300, top: -160, floor: FRONT_FLOOR_Y };

function makeWorld(seed = 9) {
  const scene = new StallScene(seed);
  scene.screen = { ...SCREEN };
  const motor = new CharacterMotor(scene.environment(), { x: LAYOUT.homeX, y: LAYOUT.floorY - GROUND_OFFSET }, { facing: 1, seed });
  const rng = new Rng(seed);
  const effects = new Effects(rng);
  const ctx: StallContext = actorContext(new Actor("host", motor), scene, effects, rng);
  const brain = new Brain(ctx, new StallRoutine(ctx), (host) => new StallAntics(ctx, host));
  const step = (seconds = DT): void => {
    const n = Math.max(1, Math.round(seconds / DT));
    for (let i = 0; i < n; i += 1) {
      brain.update(DT, { cursor: null, cursorIdle: 99, cursorSpeed: 0, overHead: false });
      ctx.actor.step(DT);
      scene.update(DT, motor);
      effects.update(DT, scene.bounds());
    }
  };
  return { scene, stage: scene, motor, host: ctx.actor, visitors: [], effects, ctx, brain, step };
}

function opBounds(ops: OpRecord[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const op of ops) {
    const coordCount = op.nums.length - (op.key.startsWith("stroke:") ? 2 : 1);
    for (let i = 0; i + 1 < coordCount; i += 2) {
      const x = op.nums[i];
      const y = op.nums[i + 1];
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  return { x0, y0, x1, y1 };
}

describe("pebbles when picked up and swung", () => {
  it("holding still emits no pebbles, while violent swinging shakes pebbles out of Flork", () => {
    const w = makeWorld(12);
    const head = { ...w.motor.geometry.head.top };
    w.brain.grabbed(head);
    for (let i = 0; i < 180; i += 1) {
      w.motor.dragTo(head);
      w.step(DT);
    }
    expect(w.effects.pebbles.length).toBe(0);

    for (let i = 0; i < 240; i += 1) {
      const t = i * DT;
      w.motor.dragTo({ x: head.x + Math.sin(t * 16) * 140, y: head.y + Math.cos(t * 11) * 55 });
      w.step(DT);
    }
    expect(w.effects.pebbles.length).toBeGreaterThan(0);
  });

  it("pebbles collide with all four screen edges with bounce, squash, spin, chips/sparks, then settle and expire", () => {
    const cases = [
      { name: "left", at: { x: SCREEN.left + 30, y: 20 }, vel: { x: -720, y: -40 } },
      { name: "right", at: { x: SCREEN.right - 30, y: 20 }, vel: { x: 720, y: -40 } },
      { name: "top", at: { x: 0, y: SCREEN.top + 30 }, vel: { x: 80, y: -760 } },
      { name: "bottom", at: { x: 0, y: SCREEN.floor - 40 }, vel: { x: 140, y: 680 } },
    ] as const;

    for (const c of cases) {
      const rng = new Rng(5);
      const effects = new Effects(rng);
      const pebble = effects.spawnPebble(c.at, c.vel, { radius: 3.2, life: 3.5 });
      const initialSpin = pebble.spin;
      let maxSquash = 0;
      let spinChanged = false;
      let sawGrit = false;
      let sawSpark = false;
      for (let i = 0; i < 120; i += 1) {
        effects.update(DT, SCREEN);
        maxSquash = Math.max(maxSquash, pebble.squash);
        if (Math.abs(pebble.spin - initialSpin) > 0.5) spinChanged = true;
        if (effects.particles.some((pt) => pt.shape === "grit")) sawGrit = true;
        if (effects.particles.some((pt) => pt.shape === "spark")) sawSpark = true;
        for (const p of effects.pebbles) {
          expect(p.pos.x - p.radius, `${c.name} left`).toBeGreaterThanOrEqual(SCREEN.left - 1e-6);
          expect(p.pos.x + p.radius, `${c.name} right`).toBeLessThanOrEqual(SCREEN.right + 1e-6);
          expect(p.pos.y - p.radius, `${c.name} top`).toBeGreaterThanOrEqual(SCREEN.top - 1e-6);
          expect(p.pos.y + p.radius, `${c.name} floor`).toBeLessThanOrEqual(SCREEN.floor + 1e-6);
        }
      }
      expect(pebble.bounces, `${c.name} bounces`).toBeGreaterThan(0);
      expect(maxSquash, `${c.name} squash`).toBeGreaterThan(0.1);
      expect(spinChanged, `${c.name} spin changed`).toBe(true);
      expect(sawGrit, `${c.name} grit`).toBe(true);
      expect(sawSpark, `${c.name} spark`).toBe(true);
      expect(pebble.chipped, `${c.name} chipped`).toBe(true);
      expect(effects.pebbles.length, `${c.name} spawned chip pebble`).toBeGreaterThanOrEqual(2);

      // 等足够久后滚停并自然消逝。
      for (let i = 0; i < 420; i += 1) effects.update(DT, SCREEN);
      expect(effects.pebbles.length).toBe(0);
    }
  });

  it("VisualSampler marks pebbles urgent and Compositor.contentBounds covers distant pebbles", () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = { createElement: () => new RecordingCanvas() };
    try {
      const w = makeWorld(4);
      const canvas = new RecordingCanvas();
      const compositor = new Compositor(canvas as unknown as HTMLCanvasElement, new SpriteStore(), new StallPainter());
      const sampler = new VisualSampler(new StallPainter());
      const view: View = { scale: 2.6, ox: 480, oy: 420, dpr: 1, width: 1200, height: 700 };
      const frame = (): Frame<StallScene> => ({ host: w.ctx.actor, visitors: [], stage: w.scene, effects: w.effects, time: 1, debug: false });
      const ctx = { pointer: false, focus: false, style: "ink", boil: 0.16 };

      sampler.sample(frame(), view, ctx);
      expect(sampler.urgent).toBeNull();

      w.effects.spawnPebble({ x: -380, y: -120 }, { x: -50, y: 0 }, { radius: 3, life: 0.2 });
      sampler.sample(frame(), view, ctx);
      expect(sampler.urgent).toBe("pebbles");
      const bounds = compositor.contentBounds(frame());
      expect(bounds.x0).toBeLessThanOrEqual(-380);
      expect(bounds.y0).toBeLessThanOrEqual(-120);

      for (let i = 0; i < 40; i += 1) w.effects.update(DT, SCREEN);
      expect(w.effects.pebbles.length).toBe(0);
      sampler.sample(frame(), view, ctx);
      expect(sampler.urgent).toBeNull();
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  it("wild-spinning at the lower stall border pours pebbles at increasing rate over 10s", () => {
    const w = makeWorld(19);
    const head = { ...w.motor.geometry.head.top };
    w.brain.grabbed(head);
    const seenEarly = new Set<object>();
    const seenLate = new Set<object>();
    let sawWildSpin = false;

    for (let i = 0; i < Math.round(9.8 / DT); i += 1) {
      const t = i * DT;
      w.motor.dragTo({ x: 150, y: FRONT_FLOOR_Y });
      w.step(DT);
      if (w.motor.isWildSpinning) sawWildSpin = true;
      for (const p of w.effects.pebbles) {
        if (t >= 0.5 && t <= 3.0) seenEarly.add(p);
        else if (t >= 7.0 && t <= 9.5) seenLate.add(p);
      }
    }
    expect(sawWildSpin).toBe(true);
    expect(seenEarly.size).toBeGreaterThan(2);
    expect(seenLate.size).toBeGreaterThan(seenEarly.size * 3);
  });

  it.each([
    { path: "wall then floor", left: -440, right: 300, wallFirst: true },
    { path: "straight to floor", left: -212, right: 526, wallFirst: false },
  ])("10s boulder releases once, then shakes the stall and bounces tools on landing ($path)", ({ left, right, wallFirst }) => {
    const w = makeWorld(21);
    w.scene.screen = { ...SCREEN, left, right };
    let actorLandings = 0;
    w.motor.events.landed = (impact) => {
      expect(w.scene.spinRecovery?.phase).toBe("air");
      w.brain.landed(impact);
      expect(w.brain.state).toBe("spinRecovery");
      actorLandings++;
    };
    const land = vi.fn(w.effects.onBoulderLand!);
    w.effects.onBoulderLand = land;
    let forceReleased = 0;
    w.brain.onForceRelease = () => {
      forceReleased += 1;
    };

    const head = { ...w.motor.geometry.head.top };
    w.brain.grabbed(head);

    let boulderSpawnAt = -1;
    let impactAt = -1;
    let floorAt = -1;
    let peakShake = 0;
    let minTilt = 0;
    let maxTilt = 0;
    let secondHop = false;
    let touchedDown = false;
    let maxFlashlightLift = 0;
    let maxStoneLift = 0;
    const flashlight = w.scene.props.flashlight;
    const stone = w.scene.stone!;

    for (let i = 0; i < Math.round(12 / DT); i += 1) {
      const t = i * DT;
      if (w.motor.mode === "held") w.motor.dragTo({ x: 150, y: FRONT_FLOOR_Y });
      w.step(DT);
      const boulder = w.effects.pebbles.find((p) => p.isBoulder === true);
      if (boulder && boulderSpawnAt < 0) {
        boulderSpawnAt = t;
        expect(boulder.radius).toBeGreaterThanOrEqual(28);
        expect(boulder.piece.stone).toBe(stone.stone);
        expect(boulder.piece).not.toBe(stone);
        expect(w.scene.pieces).not.toContain(boulder.piece);
      }
      if (boulder?.shocked && impactAt < 0) {
        impactAt = t;
        expect(Math.abs(w.motor.rot)).toBeLessThanOrEqual(Math.PI);
      }
      // 从实际触底帧开始量，不能拿之前撞墙时的位移充数。
      if (boulder && floorAt < 0 && boulder.pos.y + boulder.radius >= SCREEN.floor - 1e-6) {
        floorAt = t;
        expect(land).toHaveBeenCalledTimes(1);
        expect(boulder.landed).toBe(true);
      }
      if (floorAt < 0 || t - floorAt > 0.65) continue;
      peakShake = Math.max(peakShake, Math.hypot(w.scene.shake.x, w.scene.shake.y));
      minTilt = Math.min(minTilt, w.scene.shakeAngle);
      maxTilt = Math.max(maxTilt, w.scene.shakeAngle);
      const lift = flashlight.rest.y - flashlight.pos.y;
      maxFlashlightLift = Math.max(maxFlashlightLift, lift);
      maxStoneLift = Math.max(maxStoneLift, stone.rest.y - stone.pos.y);
      if (maxFlashlightLift > 5 && lift < 0.01) touchedDown = true;
      if (touchedDown && lift > 1) secondHop = true;
      expect(w.scene.props.cutter.resting).toBe(true);
      expect(w.scene.props.tray.resting).toBe(true);
    }

    expect(boulderSpawnAt).toBeGreaterThanOrEqual(9.5);
    expect(boulderSpawnAt).toBeLessThanOrEqual(11);
    expect(impactAt).toBeGreaterThan(boulderSpawnAt);
    expect(impactAt - boulderSpawnAt).toBeLessThan(0.3);
    if (wallFirst) expect(floorAt - impactAt).toBeGreaterThan(0.4);
    else expect(floorAt).toBe(impactAt);
    expect(land).toHaveBeenCalledTimes(1);
    expect(forceReleased).toBe(1);
    expect(actorLandings).toBe(1);
    expect(w.motor.mode).not.toBe("held");
    expect(peakShake).toBeGreaterThan(6);
    expect(minTilt).toBeLessThan(-0.01);
    expect(maxTilt).toBeGreaterThan(0.01);
    expect(maxFlashlightLift).toBeGreaterThan(12);
    expect(maxStoneLift).toBeGreaterThan(8);
    expect(maxStoneLift).toBeLessThan(maxFlashlightLift);
    expect(secondHop).toBe(true);

    // 继续推进 8 秒，让角色落回摊位、摊位震动归零、道具归位且石子与巨石自然消散。
    w.step(8);
    expect(w.scene.spinRecovery).toBeNull();
    expect(w.motor.mode).toBe("ground");
    expect(w.scene.atHome(w.motor.root.x)).toBe(true);
    expect(w.scene.isShaking).toBe(false);
    expect(flashlight.resting).toBe(true);
    expect(stone.resting).toBe(true);
    expect(w.effects.pebbles.length).toBe(0);
  }, 20_000);

  it("keeps the original watercolor skin and lands a rotating flat boulder flush with the floor even during squash and fade", () => {
    const w = makeWorld();
    w.scene.clearPieces();
    const stone = w.scene.newStone(LAYOUT.stoneHome, "icy_slice");
    w.brain.grabbed({ ...w.motor.geometry.head.top });
    w.motor.dragTo({ x: 150, y: FRONT_FLOOR_Y });
    w.step(0.5);
    w.effects.wildSpinTime = 10;
    w.step();
    const b = w.effects.pebbles.find((p) => p.isBoulder === true)!;
    expect(b.piece.stone).toBe(stone.stone);
    expect(b.outline).toHaveLength(stone.outline.length);
    expect(Math.max(...b.outline.map((v) => Math.hypot(v.x, v.y)))).toBeCloseTo(b.radius);
    w.step(3);
    expect(b.landed).toBe(true);
    expect(Math.abs(Math.sin(b.angle))).toBeLessThan(0.35);
    expect(Math.abs(b.spin)).toBeLessThan(0.01);
    // 换料不应改掉已经飞出去的原石。移走桌上的玉料后，唯一的皮壳贴图应来自巨石。
    w.scene.clearPieces();
    w.effects.pebbles.splice(0, w.effects.pebbles.length, b);
    b.pos = { x: -170, y: SCREEN.floor - b.radius };
    b.impactAngle = -Math.PI / 2;
    vi.stubGlobal("document", { createElement: () => new RecordingCanvas() });
    vi.stubGlobal("ImageData", class {});
    try {
      const canvas = new RecordingCanvas();
      const compositor = new Compositor(canvas as unknown as HTMLCanvasElement, new SpriteStore(), new StallPainter());
      const view = { scale: 1, ox: 400, oy: 0, dpr: 1, width: 800, height: 400 };
      const texture = vi.spyOn(compositor.jade, "texture");
      for (const [angle, squash, remaining] of [[0, 0.72, 3], [1.32, 0, 2], [2.6, 0, 0.25]]) {
        b.angle = angle;
        b.squash = squash;
        b.age = b.life - remaining;
        compositor.render(view, { ...w, time: b.age, debug: false });
        const ops = canvas.getContext().take().ops;
        const skin = ops.findIndex((op) => op.key.startsWith("img(canvas)"));
        expect(skin).toBeGreaterThan(0);
        const clip = ops[skin - 1];
        expect(clip.key).toMatch(/^clip:/);
        expect(opBounds([clip]).y1).toBeCloseTo(SCREEN.floor);
      }
      expect(texture).toHaveBeenCalledWith(stone.stone, "skin");
      expect(texture.mock.results[0].value).toBe(texture.mock.results[2].value);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("spin-only recovery", () => {
  function touchdown(dir = 1) {
    const w = makeWorld(17);
    w.brain.autonomy = false;
    w.motor.face(dir);
    w.step(0.6);
    w.scene.spinRecovery = { phase: "air", age: 0 };
    w.brain.landed(700);
    return w;
  }

  it.each([1, -1])("braces on the knee, heaves twice and wipes across the lip before idling (facing %i)", (dir) => {
    const w = touchdown(dir);
    const phases: string[] = [];
    let pulses = 0, flowing = false;
    let minWipe = Infinity, maxWipe = -Infinity, closest = Infinity;
    for (let i = 0; i < 8 / DT && w.scene.spinRecovery; i++) {
      const { phase, age } = w.scene.spinRecovery;
      if (phases[phases.length - 1] !== phase) phases.push(phase);
      expect(w.brain.state).toBe("spinRecovery");
      const g = w.motor.geometry;
      if (phase === "rainbow") {
        const flow = rainbowFlow(age) > 0.7;
        if (flow && !flowing) pulses++;
        flowing = flow;
        if (flow) {
          expect(w.motor.expression.id).toBe("queasy");
          expect(w.motor.channel("lean") * dir).toBeGreaterThan(0.5);
          expect(w.motor.channel("mouthOpen")).toBeGreaterThan(0.48);
          expect(distance(g.arms.R.end, g.legs.R.points[5])).toBeLessThan(2);
          // 另一只手一直捂着肚子上的同一点。
          expect(distance(g.arms.L.end, w.motor.handTarget("L"))).toBeLessThan(2);
          expect(distance(g.arms.L.end, w.motor.localToWorld({ x: 1, y: -15 }))).toBeLessThan(4);
        }
      }
      if (phase === "wipe" && age > 0.3 && age < 0.73) {
        const dx = (g.arms.R.end.x - g.head.mouth.x) * dir;
        minWipe = Math.min(minWipe, dx);
        maxWipe = Math.max(maxWipe, dx);
        closest = Math.min(closest, distance(g.arms.R.end, g.head.mouth));
      }
      w.step();
    }
    expect(phases).toEqual(["dizzy", "brace", "rainbow", "wipe", "recover", "return"]);
    expect(pulses).toBe(2);
    expect(minWipe).toBeLessThan(-14);
    expect(maxWipe).toBeGreaterThan(5);
    expect(closest).toBeLessThan(2);
    expect(w.brain.state).toBe("idle");
    expect(w.motor.expression.id).toBe("neutral");
    expect(w.motor.handGoal("R").kind).toBe("auto");
    expect(w.motor.handGoal("L").kind).toBe("auto");
  });

  it.each([1, -1])("aims the rainbow 15° from vertical and clears it on re-grab (facing %i)", (dir) => {
    const w = touchdown(dir);
    w.step(1.55);
    expect(w.scene.spinRecovery?.phase).toBe("rainbow");
    w.brain.landed(540);
    expect(w.scene.spinRecovery?.phase).toBe("rainbow");
    vi.stubGlobal("document", { createElement: () => new RecordingCanvas() });
    vi.stubGlobal("ImageData", class {});
    try {
      const canvas = new RecordingCanvas();
      const compositor = new Compositor(canvas as unknown as HTMLCanvasElement, new SpriteStore(), new StallPainter());
      const sampler = new VisualSampler(new StallPainter());
      const view = { scale: 1, ox: 0, oy: 0, dpr: 1, width: 800, height: 400 };
      const frame = { ...w, time: 1.55, debug: false };
      sampler.sample(frame, view, { pointer: false, focus: false, style: "ink", boil: 0.16 });
      expect(sampler.urgent).toBe("spinRecovery");
      const draw = () => {
        compositor.render(view, frame);
        return canvas.getContext().take().ops;
      };
      const ops = draw();
      const { mouth, upperLip } = w.motor.geometry.head;
      const lipX = (mouth.x + upperLip.x) / 2;
      const lipY = (mouth.y + upperLip.y) / 2;
      const bounds = opBounds(ops.filter((op) => op.key.includes("#ff6475")));
      expect(bounds.x0).toBeLessThan(lipX);
      expect(bounds.x1).toBeGreaterThan(lipX);
      expect(bounds.y0).toBeLessThan(lipY);
      expect(bounds.y1).toBeGreaterThan(SCREEN.floor - 7);
      const splash = opBounds(ops.filter((op) => op.key.includes("#98e5fa")));
      const dx = (splash.x0 + splash.x1) / 2 - lipX;
      const dy = (splash.y0 + splash.y1) / 2 - lipY;
      expect(Math.atan2(dx, dy) * 180 / Math.PI).toBeCloseTo(dir * 15, 1);
      expect(compositor.contentBounds(frame).x1).toBeGreaterThanOrEqual(bounds.x1);
      w.brain.grabbed(w.motor.geometry.head.center);
      expect(w.scene.spinRecovery).toBeNull();
      expect(w.motor.handGoal("R").kind).toBe("auto");
      expect(draw().some((op) => op.key.includes("#ff6475") || op.key.includes("#98e5fa"))).toBe(false);
      w.brain.released();
      w.brain.landed(700);
      expect(w.brain.runner.name).toBe("landed");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("turns inward by the screen edge and walks back without clipping or snapping to the rear floor", () => {
    const w = touchdown();
    w.motor.shiftX(252 - w.motor.root.x);
    let prevFloor = SCREEN.floor;
    let sawReturn = false;
    for (let i = 0; i < 8 / DT && w.scene.spinRecovery; i++) {
      const phase = w.scene.spinRecovery.phase;
      w.step();
      if (phase === "rainbow") expect(w.motor.mirror).toBe(-1);
      if (phase === "return") {
        sawReturn = true;
        expect(Math.max(...w.motor.geometry.contour.map((p) => p.x))).toBeLessThan(SCREEN.right);
      }
      const floor = w.scene.floorAt(w.motor.root.x);
      expect(Math.abs(floor - prevFloor)).toBeLessThan(1.5);
      prevFloor = floor;
    }
    expect(sawReturn).toBe(true);
    expect(w.brain.state).toBe("idle");
    expect(prevFloor).toBeCloseTo(LAYOUT.floorY);
  });
});

describe("anger (💢) and sweat (💧) marks never overlap", () => {
  it("landed(impact > 520) transitions dizzy -> annoyed without overlapping anger and sweat", () => {
    const w = makeWorld(7);
    const runner = new ActionRunner();
    runner.play("landed", landed(w.ctx, 700), 6);
    let maxOverlap = 0;
    for (let i = 0; i < 480 && runner.busy; i += 1) {
      runner.step(DT);
      w.ctx.actor.step(DT);
      w.scene.update(DT, w.motor);
      w.effects.update(DT, w.scene.bounds());
      const m = w.motor.markValues();
      if (m.anger > 0.05 && m.sweat > 0.05) {
        maxOverlap = Math.max(maxOverlap, Math.min(m.anger, m.sweat));
      }
      expect(m.anger > 0.05 && m.sweat > 0.05).toBe(false);
    }
    expect(maxOverlap).toBe(0);
  });

  it("switching between worried and annoyed decays the outgoing mark monotonically without spring rebound", () => {
    const w = makeWorld(8);
    w.motor.setExpression("worried");
    w.step(0.6);
    expect(w.motor.markValues().sweat).toBeGreaterThan(0.8);

    w.motor.setExpression("annoyed");
    for (let i = 0; i < 120; i += 1) {
      w.ctx.actor.step(DT);
      const m = w.motor.markValues();
      expect(m.anger > 0.05 && m.sweat > 0.05).toBe(false);
    }
    expect(w.motor.markValues().sweat).toBe(0);
    expect(w.motor.markValues().anger).toBeGreaterThan(0.8);

    w.motor.setExpression("worried");
    for (let i = 0; i < 120; i += 1) {
      w.ctx.actor.step(DT);
      const m = w.motor.markValues();
      expect(m.anger > 0.05 && m.sweat > 0.05).toBe(false);
    }
    expect(w.motor.markValues().anger).toBe(0);

    // 切到中性表情后彻底归零，不得因欠阻尼再回弹超过 0.02。
    w.motor.setExpression("neutral");
    let settled = false;
    for (let i = 0; i < 180; i += 1) {
      w.ctx.actor.step(DT);
      const s = w.motor.markValues().sweat;
      if (s === 0) settled = true;
      if (settled) expect(s).toBeLessThanOrEqual(0.02);
    }
    expect(settled).toBe(true);
  });

  it("renders anger and sweat in separated head slots in both left and right facings", () => {
    for (const facing of [1, -1] as const) {
      const canvas = new RecordingCanvas();
      const ctx = canvas.getContext();
      const painter = new MarksPainter();
      const geo = solveCharacter(restPose({ x: 100, y: 120 }, facing));
      painter.paint(
        ctx as unknown as CanvasRenderingContext2D,
        geo,
        {
          question: 0,
          exclaim: 0,
          zzz: 0,
          sweat: 1,
          anger: 1,
          sparkle: 0,
          tears: 0,
          laugh: 0,
          talk: 0,
          blush: 0,
          music: 0,
        },
        0.5,
      );
      const rec = ctx.take();
      const sweatOps = rec.ops.filter((o) => o.key.includes("#cfe9ff"));
      const angerOps = rec.ops.filter((o) => o.key.includes("#d23c3c"));
      expect(sweatOps.length).toBeGreaterThan(0);
      expect(angerOps.length).toBe(4);
      const sb = opBounds(sweatOps);
      const ab = opBounds(angerOps);
      const disjoint = sb.x1 < ab.x0 - 1 || ab.x1 < sb.x0 - 1 || sb.y1 < ab.y0 - 1 || ab.y1 < sb.y0 - 1;
      expect(disjoint, `facing=${facing} sweat=${JSON.stringify(sb)} anger=${JSON.stringify(ab)}`).toBe(true);
    }
  });

  it("places the anger mark beside the head and clear of every speech balloon in both facings", () => {
    const tiles = [...Object.values(ICON_BUBBLES), ...Object.values(WORD_BUBBLES), ...Object.values(DETAIL_BUBBLES)];
    for (const facing of [-1, 1] as const) {
      for (const x of [134, SCREEN.right - 34]) {
        const pose = { ...restPose({ x, y: LAYOUT.floorY - GROUND_OFFSET }, facing), ...EXPRESSIONS.annoyed.posture };
        const geo = solveCharacter(pose);
        for (const time of [0, Math.PI / 18]) {
          const canvas = new RecordingCanvas();
          const ctx = canvas.getContext();
          const painter = new MarksPainter();
          painter.paint(
            ctx as unknown as CanvasRenderingContext2D,
            geo,
            {
              question: 0,
              exclaim: 0,
              zzz: 0,
              sweat: 0,
              anger: 1,
              sparkle: 0,
              tears: 0,
              laugh: 0,
              talk: 0,
              blush: 0,
              music: 0,
            },
            time,
          );
          const angerOps = ctx.take().ops.filter((o) => o.key.includes("#d23c3c"));
          expect(angerOps.length).toBe(4);
          const ab = opBounds(angerOps);
          for (const op of angerOps) {
            const coordCount = op.nums.length - (op.key.startsWith("stroke:") ? 2 : 1);
            for (let i = 0; i + 1 < coordCount; i += 2) {
              expect(pointInPolygon({ x: op.nums[i], y: op.nums[i + 1] }, geo.contour)).toBe(false);
            }
          }
          if (facing === -1) expect(ab.x0).toBeGreaterThan(geo.head.center.x + 15);
          else expect(ab.x1).toBeLessThan(geo.head.center.x - 15);

          for (const tile of tiles) {
            for (const pop of [0.2, 1, 1.22]) {
              const { x: bx, y: by, w: bw, h: bh } = placeBubble(tile, geo.head.top, pop, SCREEN);
              const clear = by + bh <= ab.y0 - 2 || bx + bw <= ab.x0 - 2 || ab.x1 <= bx - 2;
              expect(
                clear,
                `facing=${facing} x=${x} time=${time} pop=${pop} anger=${JSON.stringify(ab)} bubble=${JSON.stringify({ bx, by, bw, bh })}`,
              ).toBe(true);
            }
          }
        }
      }
    }
  });
});
