import { Brain, type Senses } from "../../../src/living/behavior/brain";
import { OfficeAntics } from "../../../src/living/behavior/office-antics";
import { OfficeRoutine } from "../../../src/living/behavior/office-routine";
import { Actor } from "../../../src/living/cast/actor";
import { Director } from "../../../src/living/cast/director";
import { officeVisits } from "../../../src/living/cast/office-visits";
import { distanceToPolyline, pointInPolygon, type Vec2 } from "../../../src/living/core/math";
import { Rng } from "../../../src/living/core/random";
import { actorContext } from "../../../src/living/motion/action-library";
import { CharacterMotor } from "../../../src/living/motion/motor";
import type { Frame } from "../../../src/living/render/compositor";
import { GROUND_OFFSET, SIDES } from "../../../src/living/rig/flork-model";
import { Effects } from "../../../src/living/scene/effects";
import { OFFICE_FRONT_FLOOR_Y, OfficeScene } from "../../../src/living/scene/office-scene";
import type { ActorHit, ScreenBounds } from "../../../src/living/scene/stage";

/** 没有画面的工位：场景、主角、大脑、来访的导演、特效照应用里的顺序一步步推进。 */

export const DT = 1 / 120;
/** 全屏：屏幕比工位宽得多，屏幕地面就是前排。 */
export const SCREEN: ScreenBounds = { left: -300, right: 520, top: -160, floor: OFFICE_FRONT_FLOOR_Y };

/** `screen`：全屏（true 是 {@link SCREEN}，也可以给一块别的）。导演缺省歇着（不自己安排来访），要演哪场用 `director.stageVisit`。 */
export function makeWorld(seed = 7, o: { screen?: boolean | ScreenBounds; autonomy?: boolean; seated?: boolean } = {}) {
  const scene = new OfficeScene(seed);
  if (o.screen) scene.screen = { ...(o.screen === true ? SCREEN : o.screen) };
  const home = scene.home;
  const motor = new CharacterMotor(scene.environment(), { x: home.x, y: home.floorY - GROUND_OFFSET }, { facing: home.facing, seed });
  if (o.seated ?? true) motor.seatAt(scene.seat());
  const rng = new Rng(seed);
  const effects = new Effects(rng);
  const host = new Actor("host", motor);
  const ctx = actorContext(host, scene, effects, rng);
  const brain = new Brain(ctx, new OfficeRoutine(ctx), (host) => new OfficeAntics(ctx, host));
  brain.autonomy = o.autonomy ?? true;
  const director = new Director(ctx, brain, officeVisits(scene), seed * 7919 + 13);
  director.enabled = false;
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
  /** 大脑看到的光标：缺省没有（没人理他）。 */
  const senses: Senses = { cursor: null, cursorIdle: 99, cursorSpeed: 0, overHead: false };
  let time = 0;
  /** 推进 `seconds` 秒；`each` 在每一步之后调用。 */
  const step = (seconds: number, each?: () => void): void => {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i += 1) {
      time += DT;
      scene.viewer.cursor = senses.cursor;
      scene.viewer.idle = senses.cursorIdle;
      brain.update(DT, senses);
      director.update(DT);
      host.step(DT);
      for (const visitor of director.visitors) visitor.step(DT);
      scene.update(DT, motor);
      effects.update(DT, scene.bounds());
      each?.();
    }
  };
  const frame = (): Frame<OfficeScene> => ({ host, visitors: director.visitors, stage: scene, effects, time, debug: false });
  /** 和应用里拖工位一样：世界整体平移，站在屏幕地面上的人（来访的、被扔到前排的主角）留在屏幕原地。 */
  const dragSet = (dWorld: number): void => {
    const s = scene.screen!;
    scene.screen = { ...s, left: s.left - dWorld, right: s.right - dWorld };
    effects.shiftX(-dWorld);
    director.shiftX(-dWorld);
    if (!scene.carriesHost(motor)) motor.shiftX(-dWorld);
  };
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
  /**
   * 拎着头甩：抓点先提到 (x, y)，再左右来回甩（振幅 `amp`、周期 `period` 秒），甩到 `until()` 为真或者 `seconds` 秒。
   * 返回甩了多久。
   */
  const swing = (o: { x: number; y: number; amp?: number; period?: number; seconds: number; until?: () => boolean }): number => {
    const head = { ...motor.geometry.head.top };
    brain.grabbed(head);
    const amp = o.amp ?? 60;
    const period = o.period ?? 0.9;
    let t = 0;
    for (let i = 1; i <= 40; i += 1) {
      motor.dragTo({ x: head.x + (o.x - head.x) * (i / 40), y: head.y + (o.y - head.y) * (i / 40) });
      step(DT);
      t += DT;
    }
    let phase = 0;
    while (t < o.seconds && !(o.until?.() ?? false)) {
      phase += DT;
      motor.dragTo({ x: o.x + amp * Math.sin((phase / period) * Math.PI * 2), y: o.y });
      step(DT);
      t += DT;
    }
    return t;
  };
  return { scene, motor, host, brain, director, effects, ctx, senses, hit, step, frame, throwTo, swing, dragSet };
}
