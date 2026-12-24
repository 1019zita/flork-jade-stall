import { describe, expect, it } from "vitest";
import { Brain } from "../../src/living/behavior/brain";
import { OfficeRoutine } from "../../src/living/behavior/office-routine";
import { OfficeAntics, WEARY_ACTION, WEARY_AFTER } from "../../src/living/behavior/office-antics";
import { Actor } from "../../src/living/cast/actor";
import { distance, distanceToPolyline, pointInPolygon, wrapAngle, type Vec2 } from "../../src/living/core/math";
import { Rng } from "../../src/living/core/random";
import { actorContext } from "../../src/living/motion/action-library";
import { CharacterMotor } from "../../src/living/motion/motor";
import type { Frame, View } from "../../src/living/render/compositor";
import { artRect, OFFICE_ART, OFFICE_SPRITES, type OfficeArtKey } from "../../src/living/render/office-art";
import { OfficePainter } from "../../src/living/render/office-painter";
import { sketchBounds } from "../../src/living/render/office-sketch";
import type { PaintKit } from "../../src/living/render/stage-painter";
import { GROUND_OFFSET, SIDES } from "../../src/living/rig/flork-model";
import { Effects } from "../../src/living/scene/effects";
import { OFFICE_CURSOR, OFFICE_SUPPLIES } from "../../src/living/scene/office-supplies";
import { BACK_MAX_X, OFFICE_FRONT_FLOOR_Y, OFFICE_HOME_FLOOR_Y, OFFICE_RAMP, OfficeScene, type HostLayer } from "../../src/living/scene/office-scene";
import { CHAIR_HOME, chairBase, chairGeometry, DESK, OFFICE_SET, pj } from "../../src/living/scene/office-set";
import type { Box } from "../../src/living/scene/props";
import type { ActorHit, ScreenBounds } from "../../src/living/scene/stage";

const DT = 1 / 120;
/** 全屏：屏幕比工位宽得多，屏幕地面就是前排。 */
const SCREEN: ScreenBounds = { left: -300, right: 520, top: -160, floor: OFFICE_FRONT_FLOOR_Y };

function makeWorld(seed = 7, o: { screen?: boolean; autonomy?: boolean; seated?: boolean } = {}) {
  const scene = new OfficeScene();
  if (o.screen) scene.screen = { ...SCREEN };
  const home = scene.home;
  const motor = new CharacterMotor(scene.environment(), { x: home.x, y: home.floorY - GROUND_OFFSET }, { facing: home.facing, seed });
  if (o.seated ?? true) motor.seatAt(scene.seat());
  const rng = new Rng(seed);
  const effects = new Effects(rng);
  const host = new Actor("host", motor);
  const ctx = actorContext(host, scene, effects, rng);
  const brain = new Brain(ctx, new OfficeRoutine(ctx), (host) => new OfficeAntics(ctx, host));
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
  return { scene, motor, host, brain, effects, hit, step, frame, throwTo, swing };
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
    expect(scene.hostLayer).toBe("split");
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

describe("office: standing in the row behind the desk", () => {
  it("is covered whole by the desk, the monitor and everything on it, not cut in half at the desk top", () => {
    const { scene, motor, hit, step } = makeWorld(3, { autonomy: false, seated: false });
    // 站在转椅右边、桌子后面（家那一排往右就是桌子后面）。
    motor.shiftX(200 - motor.root.x);
    step(0.5);
    expect(motor.mode).toBe("ground");
    expect(scene.hostInFront).toBe(false);
    expect(scene.hostLayer).toBe("behind");
    let behind = 0;
    let above = 0;
    for (let x = 150; x <= 260; x += 1) {
      for (let y = 60; y <= 200; y += 1) {
        const p = { x, y };
        if (!hit.body(p, 0)) continue;
        if (scene.hitDesk(p, 0)) {
          // 和桌子那一层重叠的地方：不管在桌面分界线以上还是以下，点中的都是桌子（他整个在后面）。
          expect(scene.pick(p, 0, hit)).toBe("stage");
          behind += 1;
          if (y < scene.splitY()) above += 1;
        } else {
          expect(scene.pick(p, 0, hit)).toBe("actor");
        }
      }
    }
    // 桌面以上的显示器、杯子也挡着他（以前这一截会画到桌子上面来）。
    expect(behind).toBeGreaterThan(200);
    expect(above).toBeGreaterThan(50);
  });

  it("rides with the set when it is dragged, anywhere on his row from one ramp to the other, but not off it", () => {
    const { scene, motor, step } = makeWorld(3, { autonomy: false, seated: false, screen: true });
    step(0.3);
    for (const x of [scene.home.minX - OFFICE_RAMP + 1, 80, 120, scene.home.maxX + 6, 220, BACK_MAX_X + 10, BACK_MAX_X + OFFICE_RAMP - 1]) {
      motor.shiftX(x - motor.root.x);
      step(0.05);
      expect(scene.carriesHost(motor), `x=${x}`).toBe(true);
    }
    // 两头的坡脚再往外是屏幕地面：拖工位时他留在屏幕原地。
    for (const x of [scene.home.minX - OFFICE_RAMP - 30, BACK_MAX_X + OFFICE_RAMP + 30]) {
      motor.shiftX(x - motor.root.x);
      step(0.05);
      expect(scene.carriesHost(motor), `x=${x}`).toBe(false);
    }
    // 坐着当然跟着走；被拎在半空不跟。
    const seated = makeWorld(3, { autonomy: false, screen: true });
    seated.step(0.3);
    expect(seated.scene.carriesHost(seated.motor)).toBe(true);
    seated.brain.grabbed({ ...seated.motor.geometry.head.top });
    seated.step(0.05);
    expect(seated.scene.carriesHost(seated.motor)).toBe(false);
  });

  it("edges his legs with paper only where furniture stands behind them, never on the shadows under the desk", () => {
    const { scene, motor, frame, step } = makeWorld(3, { autonomy: false, seated: false });
    const painter = new OfficePainter();
    // 只看画家把衬边的范围交代成什么：落笔全部忽略。
    const ctx = new Proxy({} as Record<string | symbol, unknown>, {
      get: (target, key) => (key in target ? target[key] : () => ({ addColorStop: () => {} })),
      set: (target, key, value) => ((target[key] = value), true),
    }) as unknown as CanvasRenderingContext2D;
    const backingAt = (x: number): Box => {
      motor.shiftX(x - motor.root.x);
      step(0.3);
      let backing: Box | undefined;
      const actor: PaintKit["actor"] = (_actor, _arm, layers) => {
        backing = layers?.backing;
      };
      const character = { arm: () => {}, style: { boil: 0, boilFps: 0 } };
      painter.paint(ctx, {} as View, frame(), { character, sprites: { get: () => null }, shadow: () => {}, actor } as unknown as PaintKit);
      return backing!;
    };
    const legsX = (): number[] => SIDES.flatMap((side) => motor.geometry.legs[side].points.map((p) => p.x));
    // 桌子后面：腿后面只有影子，衬边的范围碰不到他的腿。
    const behind = backingAt(225);
    expect(scene.hostLayer).toBe("behind");
    expect(Math.min(...legsX())).toBeGreaterThan(behind.x1);
    // 站在转椅跟前：腿压着转椅，衬边照画。
    const beside = backingAt(130);
    expect(Math.min(...legsX())).toBeGreaterThan(beside.x0);
    expect(Math.max(...legsX())).toBeLessThan(beside.x1);
  });

  it("coming back to the chair from its right side stops beside it and hops on, never stepping into the desk", () => {
    const { scene, motor, step } = makeWorld(4, { seated: false });
    motor.shiftX(scene.home.maxX - 0.3 - motor.root.x);
    let rightmost = motor.root.x;
    step(8, () => {
      if (!motor.sitting) rightmost = Math.max(rightmost, motor.root.x);
      if (motor.mode === "ground" && !motor.sitting) expect(scene.hostLayer).toBe("behind");
    });
    expect(motor.seated).toBe(true);
    expect(rightmost).toBeLessThanOrEqual(scene.home.maxX + 0.5);
  });
});

describe("office: thrown off the chair, he finds his way back", () => {
  type World = ReturnType<typeof makeWorld>;
  /** 桌子在屏幕上从哪儿到哪儿。 */
  const DESK_LEFT = Math.min(...OFFICE_SET.desk.top.map((p) => p.x));
  const DESK_RIGHT = Math.max(...OFFICE_SET.desk.top.map((p) => p.x));
  /**
   * 松手以后一路跟到他坐好：站着走的时候在每个 x 上各画在哪一层、最左最右走到哪；
   * 顺便查脚下的地面一路连续（坡、两排之间的交接都不跳），前排就是屏幕地面。
   */
  const followHome = (w: World, each?: () => void, seconds = 40) => {
    const { motor, scene } = w;
    const layers = new Map<HostLayer, Set<number>>([["front", new Set()], ["split", new Set()], ["behind", new Set()]]);
    const path = { layers, first: null as HostLayer | null, landedAt: NaN, leftmost: Infinity, rightmost: -Infinity, worstJump: 0, seatedAfter: -1 };
    let last: number | null = null;
    let t = 0;
    w.step(seconds, () => {
      t += DT;
      if (path.seatedAfter < 0 && motor.seated) path.seatedAfter = t;
      if (motor.mode !== "ground" || motor.sitting) {
        last = null;
        return;
      }
      const { x } = motor.root;
      const layer = scene.hostLayer;
      if (path.first === null) {
        path.first = layer;
        path.landedAt = x;
      }
      layers.get(layer)!.add(Math.round(x));
      path.leftmost = Math.min(path.leftmost, x);
      path.rightmost = Math.max(path.rightmost, x);
      const floor = scene.floorAt(x);
      if (layer === "front") expect(Math.abs(floor - OFFICE_FRONT_FLOOR_Y)).toBeLessThan(1.2);
      if (last !== null) path.worstJump = Math.max(path.worstJump, Math.abs(floor - last));
      last = floor;
      each?.();
    });
    return path;
  };
  const expectSettled = (w: World, path: ReturnType<typeof followHome>): void => {
    expect(path.worstJump).toBeLessThan(1.5);
    expect(path.seatedAfter).toBeGreaterThan(0);
    // 站着、走着的时候从不把桌子那一层从中间切开（那只属于坐着）。
    expect(path.layers.get("split")!.size).toBe(0);
    expect(w.motor.seated).toBe(true);
    expect(w.scene.hostInFront).toBe(false);
    expect(Math.abs(w.motor.root.x - w.scene.seat().x)).toBeLessThan(0.01);
  };
  /** 他这一刻和桌子那一层重叠的地方，点中的都是桌子（整个在后面）。返回重叠了多少个采样点。 */
  const coveredByDesk = (w: World): number => {
    let covered = 0;
    const { x } = w.motor.root;
    for (let px = x - 34; px <= x + 34; px += 2) {
      for (let py = 90; py <= 200; py += 2) {
        const p = { x: px, y: py };
        if (!w.hit.body(p, 0) || !w.scene.hitDesk(p, 0)) continue;
        expect(w.scene.pick(p, 0, w.hit), `x=${x.toFixed(0)} at ${px.toFixed(0)},${py}`).toBe("stage");
        covered += 1;
      }
    }
    return covered;
  };

  it("dropped to the right of the desk, he walks back behind it, covered whole by the desk, the monitor and everything on it", () => {
    const w = makeWorld(5, { screen: true });
    w.step(2);
    w.throwTo({ x: 400, y: 40 });
    const checked = new Set<number>();
    let covered = 0;
    const path = followHome(w, () => {
      // 从桌子后面走过去的路上每隔一段查一次遮挡。
      const { x } = w.motor.root;
      const mark = Math.round(x / 15) * 15;
      if (x < DESK_LEFT || x > DESK_RIGHT || checked.has(mark)) return;
      checked.add(mark);
      const n = coveredByDesk(w);
      expect(n, `x=${x.toFixed(0)}`).toBeGreaterThan(40);
      covered += n;
    });
    // 落在桌子外面，从头到尾没到桌子前面来过，也没绕到左头去。
    expect(path.first).toBe("behind");
    expect(path.layers.get("front")!.size).toBe(0);
    expect(path.rightmost).toBeGreaterThan(BACK_MAX_X);
    expect(path.leftmost).toBeGreaterThan(w.scene.home.minX);
    // 桌子后面的每一段都走到了。
    const behind = path.layers.get("behind")!;
    for (let x = Math.ceil(DESK_LEFT); x <= DESK_RIGHT; x += 1) expect(behind.has(x), `x=${x}`).toBe(true);
    expect(checked.size).toBeGreaterThan(6);
    expect(covered).toBeGreaterThan(1000);
    expectSettled(w, path);
  });

  it("dropped in front of the right half of the desk, he goes around its right end and comes back behind it", () => {
    const w = makeWorld(5, { screen: true });
    w.step(2);
    w.throwTo({ x: 240, y: 40 }, 300);
    const path = followHome(w);
    expect(path.first).toBe("front");
    expect(path.landedAt).toBeGreaterThan(w.scene.frontBlock.mid);
    expect(path.landedAt).toBeLessThan(DESK_RIGHT);
    // 走到右边的坡脚才换到后面那一排；桌子跨着的那一段，前面只走右半边，后面整段都走。
    expect(path.rightmost).toBeGreaterThanOrEqual(BACK_MAX_X + OFFICE_RAMP - 2);
    expect(path.leftmost).toBeGreaterThan(w.scene.home.minX);
    const behind = path.layers.get("behind")!;
    for (let x = Math.ceil(DESK_LEFT); x <= DESK_RIGHT; x += 1) expect(behind.has(x), `x=${x}`).toBe(true);
    expectSettled(w, path);
  });

  it("dropped in front of the left half of the desk, he goes around by the ramp on the left", () => {
    const w = makeWorld(5, { screen: true });
    w.step(2);
    w.throwTo({ x: 185, y: 40 }, 300);
    const path = followHome(w);
    expect(path.first).toBe("front");
    expect(path.landedAt).toBeGreaterThan(DESK_LEFT);
    expect(path.landedAt).toBeLessThan(w.scene.frontBlock.mid);
    expect(path.leftmost).toBeLessThanOrEqual(w.scene.home.minX - OFFICE_RAMP + 2);
    expect(path.rightmost).toBeLessThan(BACK_MAX_X);
    // 家那一排只走转椅左边这一段，没有走进桌子后面。
    for (const x of path.layers.get("behind")!) expect(x).toBeLessThanOrEqual(w.scene.home.maxX + 2);
    expectSettled(w, path);
  });

  it("with the set against the right edge of the screen there is no way around the right end: he always goes left", () => {
    const w = makeWorld(5, { screen: true });
    w.scene.screen = { ...SCREEN, right: DESK_RIGHT + 12 };
    w.step(2);
    w.throwTo({ x: 280, y: 40 });
    const path = followHome(w);
    expect(path.first).toBe("front");
    expect(path.leftmost).toBeLessThanOrEqual(w.scene.home.minX - OFFICE_RAMP + 2);
    for (const x of path.layers.get("behind")!) expect(x).toBeLessThanOrEqual(w.scene.home.maxX + 2);
    expectSettled(w, path);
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

  it("stays home behind the desk in his own row: never inside the desk after a fling", () => {
    const w = makeWorld(17, { screen: true });
    w.step(1);
    w.throwTo({ x: 145, y: 90 });
    w.step(20, () => {
      const { motor, scene } = w;
      if (motor.mode === "ground" && !scene.hostInFront && !motor.sitting) expect(motor.root.x).toBeLessThanOrEqual(scene.home.maxX + 5);
    });
    expect(w.motor.seated).toBe(true);
  });
});

describe("office: swung around", () => {
  it("throws office supplies, not pebbles, that flutter, bounce and come to rest on the floor before fading", () => {
    const w = makeWorld(11, { screen: true });
    w.step(1);
    w.swing({ x: 150, y: 30, seconds: 2.5 });
    w.brain.released();
    const { effects } = w;
    expect(effects.pebbles).toHaveLength(0);
    expect(effects.litter.length).toBeGreaterThan(4);
    const sprites = new Set(OFFICE_SUPPLIES.map((s) => s.sprite));
    for (const p of effects.litter) expect(sprites.has(p.spec.sprite)).toBe(true);
    w.step(3.2);
    // 落下来的都躺在屏幕地面上、在屏幕里。
    const floor = w.scene.bounds().floor;
    const resting = effects.litter.filter((p) => p.resting);
    expect(resting.length).toBeGreaterThan(0);
    for (const p of resting) {
      expect(p.pos.y).toBeLessThanOrEqual(floor);
      expect(floor - p.pos.y).toBeLessThan(Math.max(p.spec.w, p.spec.h));
      expect(p.pos.x).toBeGreaterThanOrEqual(SCREEN.left);
      expect(p.pos.x).toBeLessThanOrEqual(SCREEN.right);
      // 便利贴躺平成一条。
      if (p.spec.kind === "sheet") expect(p.flat).toBeLessThan(0.4);
    }
    w.step(5);
    expect(effects.litter).toHaveLength(0);
  });

  it("held still, he only dangles: no supplies and no tantrum however long", () => {
    const w = makeWorld(12, { screen: true });
    w.step(1);
    w.swing({ x: 150, y: 40, amp: 0, seconds: WEARY_AFTER + 3 });
    expect(w.effects.litter).toHaveLength(0);
    expect(w.brain.runner.name).toBeNull();
    expect(w.scene.cursor).toBeNull();
  });

  it("swung for five seconds, grabs the cursor, hangs from it like a commuter, hops down, straightens up and trudges back to his chair", () => {
    const w = makeWorld(13, { screen: true });
    w.step(1);
    const swung = w.swing({ x: 150, y: 30, seconds: 9, until: () => w.brain.runner.name === WEARY_ACTION });
    expect(w.brain.runner.name).toBe(WEARY_ACTION);
    expect(swung).toBeGreaterThan(WEARY_AFTER);
    expect(swung).toBeLessThan(WEARY_AFTER + 0.8);
    const { motor, scene } = w;
    // 一支手绘的光标钉在半空：箭头尖在真光标那儿，他攥着箭尾的柄。
    const cursor = scene.cursor!;
    expect(cursor).not.toBeNull();
    const grip = { x: cursor.tip.x + OFFICE_CURSOR.stem.x, y: cursor.tip.y + OFFICE_CURSOR.stem.y };
    let sawWeary = false;
    let sawDots = false;
    w.step(0.9, () => {
      if (motor.expression.id === "weary") sawWeary = true;
    });
    // 吊在前面那只手上：手在柄上，身子在手底下、半挺着，晃两下就停（光标没在动）。
    expect(motor.mode).toBe("held");
    expect(distance(motor.grip, grip)).toBeLessThan(1);
    expect(motor.handError("R").distance).toBeLessThan(2.5);
    expect(motor.geometry.head.center.y).toBeGreaterThan(grip.y);
    // 肘部往外撑：攥着光标的那只手臂从身子外侧折上去，不横过吻部和脸。
    expect(motor.geometry.arms.R.front).toBe(false);
    w.step(1, () => {
      if (w.brain.runner.name !== WEARY_ACTION) return;
      if (w.host.speech.bubble?.text === "...") sawDots = true;
    });
    // 甩的时候可能转了好几圈：看的是离最近的竖直有多斜。
    expect(Math.abs(wrapAngle(motor.rot))).toBeLessThan(0.35);
    expect(Math.abs(motor.rotVel)).toBeLessThan(1.2);
    expect(sawWeary).toBe(true);
    expect(sawDots).toBe(true);
    // 松手跳下来，落地回正，叹气，走回去坐下；一路上戳他没用。
    let landed = false;
    let sighed = false;
    let poked = false;
    w.step(30, () => {
      if (motor.mode === "ground") landed = true;
      if (w.brain.runner.name === WEARY_ACTION && w.host.speech.bubble?.text === "…sigh") sighed = true;
      if (landed && !poked && w.brain.runner.name === WEARY_ACTION) {
        poked = true;
        w.brain.poke(motor.geometry.head.center);
        expect(w.brain.runner.name).toBe(WEARY_ACTION);
      }
      if (motor.mode === "ground" && !scene.hostInFront && !motor.sitting) expect(motor.root.x).toBeLessThanOrEqual(scene.home.maxX + 2);
    });
    expect(landed).toBe(true);
    expect(sighed).toBe(true);
    expect(w.brain.runner.name === WEARY_ACTION).toBe(false);
    expect(motor.seated).toBe(true);
    expect(scene.atHome(motor.root.x)).toBe(true);
    // 那支光标早就淡掉了。
    expect(scene.cursor).toBeNull();
  });

  it("swung low over the floor, he hangs from the cursor with his dangling feet clear of the floor and his hand still on it", () => {
    const w = makeWorld(15, { screen: true });
    w.step(1);
    w.swing({ x: 40, y: 150, amp: 40, seconds: 9, until: () => w.brain.runner.name === WEARY_ACTION });
    expect(w.brain.runner.name).toBe(WEARY_ACTION);
    const { motor, scene } = w;
    const cursor = scene.cursor!;
    const grip = { x: cursor.tip.x + OFFICE_CURSOR.stem.x, y: cursor.tip.y + OFFICE_CURSOR.stem.y };
    // 光标贴着地：吊点被挪高了，高到他身子斜着吊稳以后两只脚还离地（地面没把他往上顶，手也就还在柄上）。
    w.step(1.2);
    let checked = 0;
    w.step(1.2, () => {
      if (motor.mode !== "held") return;
      checked += 1;
      // 画出来的脚（腿的末端；悬空时脚往下荡的目标可能比腿还长，够不着）。
      for (const side of SIDES) {
        const foot = motor.geometry.legs[side].end;
        expect(foot.y).toBeLessThan(scene.floorAt(foot.x));
      }
      expect(distance(motor.grip, grip)).toBeLessThan(1);
    });
    expect(checked).toBeGreaterThan(60);
  });

  it("grabbed again while hanging from the cursor: the act is off, the cursor fades and the count starts over", () => {
    const w = makeWorld(14, { screen: true });
    w.step(1);
    w.swing({ x: 150, y: 30, seconds: 9, until: () => w.brain.runner.name === WEARY_ACTION });
    w.step(0.8);
    expect(w.motor.mode).toBe("held");
    w.brain.grabbed({ ...w.motor.geometry.head.top });
    expect(w.brain.runner.name).toBeNull();
    expect(w.scene.cursor?.fading).toBe(true);
    w.step(1);
    expect(w.scene.cursor).toBeNull();
    // 还被拎着（新的一次抓取），没有自己掉下去。
    expect(w.motor.mode).toBe("held");
    w.brain.released();
    w.step(12);
    expect(w.motor.mode).toBe("ground");
  });
});
