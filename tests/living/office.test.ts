import { describe, expect, it } from "vitest";
import { Brain } from "../../src/living/behavior/brain";
import { OfficeRoutine } from "../../src/living/behavior/office-routine";
import { Actor } from "../../src/living/cast/actor";
import { distanceToPolyline, pointInPolygon, type Vec2 } from "../../src/living/core/math";
import { Rng } from "../../src/living/core/random";
import { actorContext } from "../../src/living/motion/action-library";
import { CharacterMotor } from "../../src/living/motion/motor";
import type { Frame } from "../../src/living/render/compositor";
import { artRect, OFFICE_ART, OFFICE_SPRITES, type OfficeArtKey } from "../../src/living/render/office-art";
import { OfficePainter } from "../../src/living/render/office-painter";
import { sketchBounds } from "../../src/living/render/office-sketch";
import { GROUND_OFFSET, SIDES } from "../../src/living/rig/flork-model";
import { Effects } from "../../src/living/scene/effects";
import { OFFICE_FRONT_FLOOR_Y, OFFICE_HOME_FLOOR_Y, OFFICE_RAMP, OfficeScene } from "../../src/living/scene/office-scene";
import { CHAIR_HOME, chairBase, chairGeometry, DESK, OFFICE_SET, pj } from "../../src/living/scene/office-set";
import type { Box } from "../../src/living/scene/props";
import type { ActorHit, ScreenBounds } from "../../src/living/scene/stage";

const DT = 1 / 120;
/** 全屏：屏幕比工位宽得多，屏幕地面就是前排。 */
const SCREEN: ScreenBounds = { left: -300, right: 520, top: -160, floor: OFFICE_FRONT_FLOOR_Y };

function makeWorld(seed = 7, o: { screen?: boolean; autonomy?: boolean } = {}) {
  const scene = new OfficeScene();
  if (o.screen) scene.screen = { ...SCREEN };
  const home = scene.home;
  const motor = new CharacterMotor(scene.environment(), { x: home.x, y: home.floorY - GROUND_OFFSET }, { facing: home.facing, seed });
  motor.seatAt(scene.seat());
  const rng = new Rng(seed);
  const effects = new Effects(rng);
  const host = new Actor("host", motor);
  const ctx = actorContext(host, scene, effects, rng);
  const brain = new Brain(ctx, new OfficeRoutine(ctx));
  brain.autonomy = o.autonomy ?? true;
  motor.events.landed = (impact) => brain.landed(impact);
  // 和应用里一样：身体轮廓 + 四肢。
  const hit: ActorHit = {
    body: (p, pad) => {
      const geo = motor.geometry;
      if (pointInPolygon(p, geo.contour)) return true;
      if (pad > 0 && distanceToPolyline(p, geo.contour, true) < pad) return true;
      const limbPad = geo.lineWidth * 0.5 + pad + 2;
      return SIDES.some((side) => distanceToPolyline(p, geo.arms[side].points) < limbPad || distanceToPolyline(p, geo.legs[side].points) < limbPad);
    },
    arm: (side, p, pad) => distanceToPolyline(p, motor.geometry.arms[side].points) < motor.geometry.lineWidth * 0.5 + pad + 2,
    holds: () => false,
  };
  let time = 0;
  /** 推进 `seconds` 秒；`each` 在每一步之后调用。 */
  const step = (seconds: number, each?: () => void): void => {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i += 1) {
      time += DT;
      brain.update(DT, { cursor: null, cursorIdle: 99, cursorSpeed: 0, overHead: false });
      host.step(DT);
      scene.update(DT, motor);
      effects.update(DT, scene.bounds());
      each?.();
    }
  };
  const frame = (): Frame<OfficeScene> => ({ host, visitors: [], stage: scene, effects, time, debug: false });
  /** 拎着头拖到 `to`（分 `steps` 步），然后松手。 */
  const throwTo = (to: Vec2, steps = 90): void => {
    const head = { ...motor.geometry.head.top };
    brain.grabbed(head);
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      motor.dragTo({ x: head.x + (to.x - head.x) * t, y: head.y + (to.y - head.y) * t });
      step(DT);
    }
    brain.released();
  };
  return { scene, motor, brain, hit, step, frame, throwTo };
}

const centroid = (pts: readonly Vec2[]): Vec2 => ({
  x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
  y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
});

describe("office: the set and the seated host", () => {
  it("sits on the swivel chair breathing, the body on the seat and both feet flat on the floor", () => {
    const { scene, motor, step } = makeWorld(3, { autonomy: false });
    step(1);
    expect(motor.seated).toBe(true);
    const seat = scene.seat();
    let lo = Infinity;
    let hi = -Infinity;
    step(4, () => {
      expect(Math.abs(motor.root.x - seat.x)).toBeLessThan(0.01);
      expect(Math.abs(motor.root.y - seat.y)).toBeLessThan(0.6);
      for (const side of SIDES) {
        // 座位矮，脚够得着地：踩在地上，不悬空也不踩进地里。
        expect(motor.pose.feet[side].y).toBeLessThanOrEqual(OFFICE_HOME_FLOOR_Y + 1e-6);
        expect(motor.pose.feet[side].y).toBeGreaterThan(OFFICE_HOME_FLOOR_Y - 1.5);
      }
      const y = motor.geometry.head.center.y;
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    });
    // 呼吸：头随身体一起微微起伏，但不抖。
    expect(hi - lo).toBeGreaterThan(0.2);
    expect(hi - lo).toBeLessThan(4);
    // 面朝桌子。
    expect(motor.facing).toBe(1);
  });

  it("covers the whole set with the stage frame, above the taskbar, with the foot of the ramp on screen", () => {
    const { scene, frame } = makeWorld();
    const b = new OfficePainter().bounds(frame());
    expect(scene.frame.x0).toBeLessThanOrEqual(b.x0);
    expect(scene.frame.x1).toBeGreaterThanOrEqual(b.x1);
    // 整套布景立在屏幕地面（任务栏上沿）之上。
    expect(b.y1).toBeLessThanOrEqual(scene.frame.floor);
    // 从桌子前面绕回家要走到坡脚：坡脚在场景的画面里。
    expect(scene.frame.x0).toBeLessThanOrEqual(scene.home.minX - OFFICE_RAMP - 4);
    // 转椅、桌子都在画面里。
    const chair = chairGeometry(scene.chair);
    for (const p of [...chair.backrest.faces.flatMap((f) => f.points), ...OFFICE_SET.desk.top]) {
      expect(p.x).toBeGreaterThanOrEqual(b.x0);
      expect(p.x).toBeLessThanOrEqual(b.x1);
    }
  });

  it("lays every hand-drawn piece right over its geometry, so the art follows the set", () => {
    // 贴图是对着几何的草图对位的，框和草图的范围几乎重合（最小的鼠标也有 0.84）。
    // 几何挪了位置、改了尺寸而贴图没重新对位，这里就过不去。
    const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
    const overlap = (a: Box, b: Box) => {
      const inter = area({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
      return inter / (area(a) + area(b) - inter);
    };
    const keys = Object.keys(OFFICE_ART) as OfficeArtKey[];
    expect(keys).toHaveLength(8);
    for (const key of keys) {
      const art = OFFICE_ART[key]!;
      expect(OFFICE_SPRITES[art.sprite], key).toBeTruthy();
      const rect = artRect(art, key === "chair" ? chairBase(CHAIR_HOME) : art.anchor);
      expect(overlap(rect, sketchBounds(key)), key).toBeGreaterThan(0.75);
    }
  });
});

describe("office: what a click lands on", () => {
  it("picks the desk, the chair, the host and empty space in depth order", () => {
    const { scene, motor, hit, step } = makeWorld(3, { autonomy: false });
    step(1);
    // 桌子的近端挡板（在他前面）。
    expect(scene.pick(pj(DESK.w / 2, 20, 3), 0, hit)).toBe("stage");
    // 头。
    expect(scene.pick(motor.geometry.head.center, 0, hit)).toBe("actor");
    // 靠背露在他身后的那部分（被他挡住的地方点中的是他）。
    const faces = chairGeometry(scene.chair).backrest.faces.map((f) => f.points);
    let shown = 0;
    let hidden = 0;
    for (let x = 90; x <= 140; x += 1) {
      for (let y = 60; y <= 200; y += 1) {
        const p = { x, y };
        if (!faces.some((f) => pointInPolygon(p, f))) continue;
        const covered = hit.body(p, 0);
        expect(scene.pick(p, 0, hit)).toBe(covered ? "actor" : "stage");
        if (covered) hidden += 1;
        else shown += 1;
      }
    }
    // 靠背在他身后（像 🪑）：身体挡住大半，从背后露出一截。
    expect(hidden).toBeGreaterThan(0);
    expect(shown).toBeGreaterThan((shown + hidden) * 0.2);
    // 空白处。
    expect(scene.pick({ x: 60, y: 40 }, 0, hit)).toBe("none");
    // 那叠便利贴（平视时看得见的是侧面）：点中布景，也是控制台的隐藏入口。
    const note = centroid(OFFICE_SET.notePad.pad.faces.find((f) => f.tone !== "top")!.points);
    expect(scene.pick(note, 0, hit)).toBe("stage");
    expect(scene.hitPanelEntry(note)).toBe(true);
    expect(scene.hitPanelEntry(pj(DESK.w / 2, 20, 3))).toBe(false);
  });

  it("lets the desk edge cover his lap and his upper body cover what is behind him", () => {
    const { scene, hit, step } = makeWorld(3, { autonomy: false });
    step(1);
    const split = scene.splitY();
    let covered = 0;
    for (let x = 90; x <= 200; x += 1) {
      for (let y = 60; y <= 200; y += 1) {
        const p = { x, y };
        if (!hit.body(p, 0) || !scene.hitDesk(p, 0)) continue;
        // 桌面分界线以下桌子在前，以上他在前。
        expect(scene.pick(p, 0, hit)).toBe(y < split ? "actor" : "stage");
        if (y >= split) covered += 1;
      }
    }
    // 桌角确实挡住了他的一部分（肚子、腿）。
    expect(covered).toBeGreaterThan(20);
  });
});

describe("office: thrown off the chair, he finds his way back", () => {
  it("dropped over the desk lands in front of it, walks around by the ramp on the left and sits down again", () => {
    const w = makeWorld(5, { screen: true });
    w.step(2);
    w.throwTo({ x: 255, y: 40 });
    let landedInFront = false;
    let leftmost = Infinity;
    let last: number | null = null;
    let worstJump = 0;
    let seatedAt = -1;
    let t = 0;
    w.step(40, () => {
      t += DT;
      const { motor, scene } = w;
      if (motor.mode !== "ground") {
        last = null;
        return;
      }
      if (scene.hostInFront) {
        landedInFront = true;
        leftmost = Math.min(leftmost, motor.root.x);
        // 前排就是屏幕地面。
        if (!motor.sitting) expect(Math.abs(scene.floorAt(motor.root.x) - OFFICE_FRONT_FLOOR_Y)).toBeLessThan(1.2);
      } else if (!motor.sitting) {
        // 在家那一排：从不走进桌子里。
        expect(motor.root.x).toBeLessThanOrEqual(scene.home.maxX + 2);
      }
      // 脚下的地面连续（坡、两排之间的交接都不跳）。
      const floor = scene.floorAt(motor.root.x);
      if (last !== null && !motor.sitting) worstJump = Math.max(worstJump, Math.abs(floor - last));
      last = motor.sitting ? null : floor;
      if (seatedAt < 0 && motor.seated) seatedAt = t;
    });
    expect(landedInFront).toBe(true);
    expect(leftmost).toBeLessThanOrEqual(w.scene.home.minX - OFFICE_RAMP + 2);
    expect(worstJump).toBeLessThan(1.5);
    expect(seatedAt).toBeGreaterThan(0);
    expect(w.motor.seated).toBe(true);
    expect(w.scene.hostInFront).toBe(false);
    expect(Math.abs(w.motor.root.x - w.scene.seat().x)).toBeLessThan(0.01);
  });

  it("dropped beyond the ramp on the left walks straight back up and sits down", () => {
    const w = makeWorld(9, { screen: true });
    w.step(2);
    w.throwTo({ x: 20, y: 60 });
    let inFront = false;
    w.step(30, () => {
      if (w.motor.mode === "ground" && w.scene.hostInFront) inFront = true;
    });
    // 落在坡脚外面（家那一排的延长线上），不算到桌子前面去。
    expect(inFront).toBe(false);
    expect(w.motor.seated).toBe(true);
    expect(w.scene.atHome(w.motor.root.x)).toBe(true);
  });

  it("knocked flying, recovers in front of the set and still makes it back to the chair", () => {
    const w = makeWorld(17, { screen: true });
    w.step(1);
    w.scene.spinRecovery = { phase: "air", age: 0 };
    w.motor.knockLoose({ x: 220, y: -350 }, -6.5);
    let sawRecovery = false;
    w.step(45, () => {
      if (w.scene.spinRecovery && w.scene.spinRecovery.phase !== "air") sawRecovery = true;
      // 恢复期间整个人在布景前面。
      if (w.scene.spinRecovery) expect(w.scene.hostInFront).toBe(true);
    });
    expect(sawRecovery).toBe(true);
    expect(w.scene.spinRecovery).toBeNull();
    expect(w.motor.seated).toBe(true);
    expect(w.scene.atHome(w.motor.root.x)).toBe(true);
  });
});
