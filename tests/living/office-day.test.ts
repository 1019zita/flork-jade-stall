import { describe, expect, it } from "vitest";
import { distance, mix, pointInPolygon, type Vec2 } from "../../src/living/core/math";
import { Rng } from "../../src/living/core/random";
import { SLEEP_FPS, TYPE_FPS } from "../../src/living/motion/office-actions";
import type { View } from "../../src/living/render/compositor";
import { OFFICE_SPRITES } from "../../src/living/render/office-art";
import { OfficePainter } from "../../src/living/render/office-painter";
import type { ActorLayers, PaintKit } from "../../src/living/render/stage-painter";
import { BODY_HEIGHT, EYES, NECK_HEIGHT, SIDES, type Side } from "../../src/living/rig/flork-model";
import { onHead } from "../../src/living/rig/solve";
import { keyAt } from "../../src/living/scene/desk-gear";
import { MUG_SIPS, MUG_SPRITES, WORN_GLASSES } from "../../src/living/scene/desk-items";
import { OFFICE_HOME_FLOOR_Y } from "../../src/living/scene/office-scene";
import { deskTopYAtFloor, KEYBOARD, OFFICE_CAMERA, seatPoint } from "../../src/living/scene/office-set";
import { OfficeWork } from "../../src/living/scene/office-work";
import { popLook, TYPING_CELLS, TypingPops, type TypingCell } from "../../src/living/scene/typing-pops";
import { DT, makeWorld, SCREEN } from "./support/office-world";

type World = ReturnType<typeof makeWorld>;

/** 从控制台点一个动作，一步步跑到它演完（或者 `until` 为真、或者超过 `limit` 秒）。返回跑了多久。 */
function perform(w: World, name: string, o: { each?: () => void; until?: () => boolean; limit?: number } = {}): number {
  w.brain.perform(name);
  return run(w, o);
}

function run(w: World, o: { each?: () => void; until?: () => boolean; limit?: number } = {}): number {
  let t = 0;
  while (t < (o.limit ?? 60)) {
    w.step(DT, o.each);
    t += DT;
    if (o.until ? o.until() : !w.brain.runner.busy) return t;
  }
  throw new Error(`still ${w.brain.runner.name ?? "idle"} after ${t.toFixed(0)} s`);
}

/** 坐在工位上、不自己找事干。 */
const atDesk = (seed = 3): World => {
  const w = makeWorld(seed, { autonomy: false, screen: true });
  w.step(1);
  return w;
};

/** 眼睛离自己那片镜片的中心有多远（世界单位），两只眼里取远的。 */
function eyeOffLens(w: World): number {
  const { o, x } = w.scene.glasses.frame();
  const half = (EYES.near.x - EYES.far.x) / 2;
  return Math.max(
    ...w.motor.geometry.eyes.map((eye, i) => {
      const u = i === 0 ? -half : half;
      return distance(mix(eye.points[0], eye.points[2], 0.5), { x: o.x + x.x * u, y: o.y + x.y * u });
    }),
  );
}

/** 桌上他要用的两件东西都在原位、没人拿着。 */
function expectTidy({ scene, host }: World): void {
  for (const item of [scene.mug, scene.glasses]) {
    expect(item.held, item.spec.id).toBe(false);
    expect(distance(item.pos, item.spec.home), item.spec.id).toBeLessThan(0.8);
  }
  expect(scene.glasses.worn).toBe(false);
  expect(host.cadence).toBeNull();
  expect(scene.chairRoll).toBe(0);
}

describe("office work: one ticket drives the screen, the code and how he feels", () => {
  it("runs a ticket from the first line to shipping: code grows by strokes, a bug turns the screen red until it is fixed", () => {
    const work = new OfficeWork(new Rng(11));
    // 开张第一张：第 6 行就有一个要戴眼镜看的 bug。
    expect(work.ticket.bugs[0]).toMatchObject({ line: 6, hard: true, stubborn: false });
    let bugs = 0;
    let lines = 0;
    for (let i = 0; i < 5000 && !work.done; i += 1) {
      const event = work.stroke();
      if (event === "line") lines += 1;
      if (event !== "bug") continue;
      lines += 1;
      bugs += 1;
      expect(work.mood).toBe("error");
      expect(work.bug).toBe(work.ticket.bugs[work.solved]);
      expect(work.written).toBe(work.bug!.line);
      // 报着错的时候敲键盘不长代码。
      const { written } = work;
      for (let k = 0; k < 60; k += 1) expect(work.stroke()).toBeNull();
      expect(work.written).toBe(written);
      for (let k = 0; k < 200; k += 1) work.tick(0.02, true);
      const [r, g] = work.glow.rgb;
      expect(r).toBeGreaterThan(g + 80);
      let tries = 0;
      while (!work.attempt()) tries += 1;
      expect(tries).toBeLessThanOrEqual(5);
      expect(work.mood).toBe("fixed");
      for (let k = 0; k < 100; k += 1) work.tick(0.02, true);
      expect(work.glow.rgb[1]).toBeGreaterThan(work.glow.rgb[0] + 60);
    }
    expect(work.done).toBe(true);
    expect(bugs).toBe(work.ticket.bugs.length);
    expect(lines).toBe(work.ticket.lines);
    const done = work.ticket;
    work.ship();
    expect(work.shipped).toBe(1);
    expect(work.ticket).not.toBe(done);
    expect(work.written).toBe(0);
  });

  it("spaces the bugs out and never blows up before the third line, on hundreds of tickets", () => {
    const rng = new Rng(5);
    for (let i = 0; i < 300; i += 1) {
      const work = new OfficeWork(rng);
      work.ship();
      const { lines, bugs } = work.ticket;
      expect(bugs.length).toBeGreaterThanOrEqual(1);
      let last = 2;
      for (const bug of bugs) {
        expect(bug.line).toBeGreaterThan(last);
        expect(bug.line).toBeLessThan(lines);
        last = bug.line;
        // 他自己改不对的，一定是要凑近看的那种。
        if (bug.stubborn) expect(bug.hard).toBe(true);
      }
    }
  });

  it("gets sleepy at work, perks up on coffee, and sleep clears his head for the bug he could not crack", () => {
    const work = new OfficeWork(new Rng(2));
    const start = work.fatigue;
    for (let t = 0; t < 60; t += 0.1) work.tick(0.1, true);
    expect(work.fatigue).toBeGreaterThan(start + 0.08);
    expect(work.thirsty).toBe(true);
    const before = work.fatigue;
    work.sipped();
    expect(work.fatigue).toBeLessThan(before);
    expect(work.thirsty).toBe(false);
    for (let t = 0; t < 900 && !work.exhausted; t += 0.1) work.tick(0.1, true);
    expect(work.exhausted).toBe(true);
    // 卡在 bug 上：试几次改不对；睡够了醒来有了思路，一次改对。
    work.raise(true);
    const stuck = work.ticket.bugs[work.solved];
    (stuck as { stubborn: boolean }).stubborn = true;
    expect(work.attempt()).toBe(false);
    expect(work.attempt()).toBe(false);
    expect(work.wake()).toBe(false);
    work.asleep = true;
    for (let t = 0; t < 70; t += 0.1) work.tick(0.1, false);
    expect(work.fatigue).toBeLessThan(0.2);
    expect(work.wake()).toBe(true);
    expect(work.attempt()).toBe(true);
  });
});

describe("office day: typing", () => {
  it("lands a fingertip of one hand on a key at every beat, both hands taking turns, the far arm behind his body", () => {
    const w = atDesk();
    const { motor, scene, host } = w;
    const quad = ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([t, k]) => keyAt(t, k));
    // 键盘顶面在 x 处的屏幕高度（右头比左头高一点点）。
    const keysY = (x: number): number => quad[0].y + ((quad[1].y - quad[0].y) * (x - quad[0].x)) / (quad[1].x - quad[0].x);
    w.brain.perform("code");
    run(w, { until: () => host.cadence === TYPE_FPS, limit: 6 });
    let frame = -1;
    const pressed: Record<Side, number> = { L: 0, R: 0 };
    let frames = 0;
    let both = 0;
    w.step(12, () => {
      expect(motor.seated).toBe(true);
      const k = Math.floor(scene.time * TYPE_FPS + 1e-6);
      if (k === frame || host.cadence === null) return;
      // 只看画出来的那几格：每一格换格的时候。
      frame = k;
      frames += 1;
      const down = SIDES.filter((side) => {
        const tip = lowestTip(w, side);
        // 手指尖总在键盘上方，不伸到键盘外面、不插进键盘里。
        expect(tip.x).toBeGreaterThan(quad[0].x - 3);
        expect(tip.x).toBeLessThan(quad[1].x + 6);
        expect(tip.y).toBeLessThan(Math.max(...quad.map((p) => p.y)) + 1.2);
        return tip.y > keysY(tip.x) - 1.4;
      });
      for (const side of down) pressed[side] += 1;
      if (down.length === 2) both += 1;
      expect(motor.geometry.arms.L.front).toBe(false);
    });
    expect(frames).toBeGreaterThan(130);
    // 每一格几乎都有手按着键，左右手都用上了，多半只有一只按着（另一只抬起来）。
    expect(pressed.L + pressed.R).toBeGreaterThan(frames * 0.9);
    expect(Math.min(pressed.L, pressed.R)).toBeGreaterThan(frames * 0.25);
    expect(both).toBeLessThan(frames * 0.6);
    expect(scene.work.written).toBeGreaterThan(1.5);
  });

  it("stops the code the moment he is interrupted, and goes back to a normal frame rate", () => {
    const w = atDesk();
    const { scene, host, brain, motor } = w;
    brain.perform("code");
    w.step(4);
    expect(host.cadence).toBe(TYPE_FPS);
    const { written } = scene.work;
    expect(written).toBeGreaterThan(0);
    // 控制台触发的动作戳不断，拎起来才断。
    brain.grabbed(motor.geometry.head.top);
    expect(host.cadence).toBeNull();
    w.step(1);
    brain.released();
    w.step(3);
    expect(scene.work.written).toBe(written);
  });

  it("types until a bug turns up, then jumps back from the red screen", () => {
    const w = atDesk();
    const { scene, motor } = w;
    let back = 0;
    perform(w, "hardBug", { each: () => (back = Math.min(back, motor.root.x - scene.seat().x)) });
    expect(scene.work.bug).toMatchObject({ hard: true });
    expect(back).toBeLessThan(-2.5);
    expectTidy(w);
  });

  it("pops words big enough to read from the first drawn frame, a handful at a time, and clears them", () => {
    const rng = new Rng(4);
    const pops = new TypingPops();
    for (let i = 0; i < 12; i += 1) pops[i % 2 ? "word" : "symbol"](rng, i > 8);
    expect(pops.items.length).toBeLessThanOrEqual(5);
    for (const pop of pops.items) expect(popLook(pop).scale).toBeGreaterThanOrEqual(pop.size * 0.45);
    for (let t = 0; t < 2.5; t += DT) pops.update(DT);
    expect(pops.items).toHaveLength(0);
  });

  it("bursts apart when his face hits the keys: four different symbols, none on top of another", () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const pops = new TypingPops();
      pops.burst(new Rng(seed));
      expect(pops.items).toHaveLength(5);
      const symbols = pops.items.slice(1);
      expect(new Set(symbols.map((pop) => pop.cell)).size).toBe(4);
      for (let t = 0; t < 0.4; t += DT) pops.update(DT);
      const reach = (cell: TypingCell, size: number): Vec2 => ({ x: (TYPING_CELLS[cell].w * size) / 20, y: (TYPING_CELLS[cell].h * size) / 20 });
      for (const [i, a] of symbols.entries()) {
        for (const b of symbols.slice(i + 1)) {
          const ra = reach(a.cell, a.size);
          const rb = reach(b.cell, b.size);
          const gap = Math.max(Math.abs(a.pos.x - b.pos.x) - ra.x - rb.x, Math.abs(a.pos.y - b.pos.y) - ra.y - rb.y);
          expect(gap, `seed ${seed}: ${a.cell} / ${b.cell}`).toBeGreaterThan(-1.2);
        }
      }
    }
  });
});

/** 最靠下的那个手指尖。 */
function lowestTip({ motor }: World, side: Side): Vec2 {
  return motor.geometry.arms[side].tips.map(([, tip]) => tip).reduce((a, b) => (b.y > a.y ? b : a));
}

describe("office day: the chair, the glasses and the mug", () => {
  it("keeps him on the seat wherever the chair rolls, with the backrest following his back", () => {
    const w = atDesk();
    const { scene, motor } = w;
    const upright = scene.chair.recline;
    let nearest = 0;
    let farthest = 0;
    let recline = 0;
    const locked = (): void => {
      if (!motor.seated) return;
      const seat = OFFICE_CAMERA.project(seatPoint(scene.chair));
      expect(Math.abs(seat.x - motor.root.x)).toBeLessThan(0.02);
      expect(Math.abs(seat.y - motor.root.y)).toBeLessThan(0.7);
      nearest = Math.max(nearest, motor.root.x - scene.seat().x);
      farthest = Math.min(farthest, motor.root.x - scene.seat().x);
      recline = Math.max(recline, scene.chair.recline);
    };
    for (const name of ["sip", "kickBack", "hardBug"]) perform(w, name, { each: locked });
    perform(w, "solve", { each: locked, limit: 90 });
    expect(nearest).toBeGreaterThan(5);
    expect(farthest).toBeLessThan(-4.5);
    expect(recline).toBeGreaterThan(upright + 0.15);
    // 演完滑回原位，靠背弹回来。
    w.step(2);
    expect(Math.abs(motor.root.x - scene.seat().x)).toBeLessThan(0.05);
    expect(Math.abs(scene.chair.recline - upright)).toBeLessThan(0.03);
  });

  it("puts the glasses on, keeps a lens over each eye in any pose, and folds them back in their place", () => {
    const w = atDesk(6);
    const { scene, motor } = w;
    const { glasses } = scene;
    perform(w, "hardBug");
    let worn = 0;
    let last: Vec2 | null = null;
    let lastRoot = { ...motor.root };
    let jump = 0;
    let leaned = 0;
    const watch = (): void => {
      const { o } = glasses.frame();
      // 从桌上、手里到脸上再回来，一路没有跳过去的（扣掉他整个人的移动）。
      if (last && glasses.open) jump = Math.max(jump, distance(o, last) - distance(motor.root, lastRoot));
      last = glasses.open ? o : null;
      lastRoot = { ...motor.root };
      if (!glasses.worn || glasses.fit.y < 0.98 || glasses.fit.y > 1.02) return;
      worn += DT;
      leaned = Math.max(leaned, motor.channel("lean"));
      expect(eyeOffLens(w)).toBeLessThan(WORN_GLASSES.lens);
    };
    perform(w, "solve", { each: watch, limit: 120 });
    while (scene.work.bug) perform(w, "solve", { each: watch, limit: 120 });
    expect(worn).toBeGreaterThan(5);
    expect(leaned).toBeGreaterThan(0.3);
    expect(jump).toBeLessThan(3);
    w.step(1.5);
    expectTidy(w);

    // 戴着的时候转身、低头、抬头、被拎起来甩，镜片都不离开眼睛。
    perform(w, "hardBug");
    w.brain.perform("solve");
    run(w, { until: () => glasses.worn && glasses.fit.y > 0.99, limit: 12 });
    for (const name of ["lookAround", "stretch", "whistle"]) perform(w, name, { each: () => glasses.worn && expect(eyeOffLens(w)).toBeLessThan(WORN_GLASSES.lens) });
    w.swing({ x: 60, y: 60, seconds: 1.4 });
    expect(eyeOffLens(w)).toBeLessThan(WORN_GLASSES.lens);
    w.brain.released();
    w.step(3, () => expect(eyeOffLens(w)).toBeLessThan(WORN_GLASSES.lens));
    expect(glasses.worn).toBe(true);
    // 用完了自己摘掉。
    perform(w, "glassesOff");
    w.step(1.5);
    expectTidy(w);
  });

  it("drinks leaning back with the rim of the mug at his mouth, then puts the mug back in its place", () => {
    const w = atDesk();
    const { scene, motor } = w;
    const { mug } = scene;
    let touching = 0;
    let lean = 0;
    const full = mug.sips;
    let sips = full;
    perform(w, "sip", {
      each: () => {
        const { head } = motor.geometry;
        const gap = distance(mug.point("tip"), mix(head.upperLip, head.mouth, 0.5));
        if (gap < 1.2) touching += DT;
        // 咽下去的那一刻杯沿就在嘴边。
        if (mug.sips < sips) expect(gap).toBeLessThan(1.5);
        sips = mug.sips;
        if (gap < 1.2) lean = Math.min(lean, motor.channel("lean"));
        if (mug.held) expect(distance(mug.pos, motor.handEnd("R"))).toBeLessThan(1e-6);
      },
    });
    expect(touching).toBeGreaterThan(1);
    expect(lean).toBeLessThan(-0.25);
    expect(sips).toBeLessThan(full);
    w.step(1.5);
    expectTidy(w);
  });

  it("walks out of the picture for a refill and comes back with a full, hot mug", () => {
    const w = atDesk();
    const { scene, motor } = w;
    const { mug } = scene;
    while (!mug.empty) mug.sip();
    let left = Infinity;
    let outWithMug = false;
    perform(w, "tea", {
      each: () => {
        left = Math.min(left, motor.root.x - SCREEN.left, SCREEN.right - motor.root.x);
        if (left < -40 && mug.held) outWithMug = true;
      },
    });
    // 走出去的地方看不见人。
    expect(left).toBeLessThan(-40);
    expect(outWithMug).toBe(true);
    expect(motor.seated).toBe(true);
    expect(mug.drink).toBe("tea");
    expect(mug.sips).toBe(MUG_SIPS);
    expect(mug.steam).toBeGreaterThan(0.9);
    w.step(1.5);
    expectTidy(w);
  });

  it("keeps hold of the mug when interrupted, and puts it back himself afterwards", () => {
    const w = makeWorld(8, { screen: true });
    const { scene, motor, brain } = w;
    const { mug } = scene;
    w.step(1);
    brain.perform("sip");
    run(w, { until: () => mug.held, limit: 8 });
    w.step(0.6);
    // 拎起来慢慢挪、放下：杯子一直在手里。
    w.throwTo({ x: motor.geometry.head.top.x - 30, y: motor.geometry.head.top.y - 25 }, 160);
    expect(mug.heldBy(motor)).toBe(true);
    let let_go = -1;
    let t = 0;
    w.step(35, () => {
      t += DT;
      if (let_go < 0 && !mug.held) let_go = t;
      if (let_go < 0) expect(distance(mug.pos, motor.handEnd("R"))).toBeLessThan(1e-6);
    });
    expect(let_go).toBeGreaterThan(0);
    expect(mug.gone).toBe(false);
    expect(distance(mug.rest, mug.spec.home)).toBeLessThan(1e-9);
  });

  it("swung hard, the mug flies off spilling coffee, and he fetches a new one", () => {
    const w = atDesk();
    const { scene, effects, brain, motor } = w;
    const { mug } = scene;
    brain.perform("sip");
    run(w, { until: () => mug.held, limit: 8 });
    w.step(0.6);
    let drops = 0;
    const t = w.swing({ x: 90, y: 60, seconds: 4, until: () => (drops = Math.max(drops, effects.particles.filter((p) => p.shape === "drop").length)) > 0 && mug.gone });
    expect(t).toBeLessThan(3);
    expect(drops).toBeGreaterThan(8);
    expect(mug.held).toBe(false);
    const flying = effects.litter.filter((l) => l.spec.sprite === MUG_SPRITES.coffee);
    expect(flying).toHaveLength(1);
    expect(OFFICE_SPRITES[flying[0].spec.sprite]).toBeTruthy();
    brain.released();
    w.step(6);
    // 新的一杯：空着手出去，端着回来，放在原来的地方。
    perform(w, "coffee", { limit: 90 });
    w.step(1.5);
    expect(motor.seated).toBe(true);
    expect(mug.gone).toBe(false);
    expect(mug.sips).toBe(MUG_SIPS);
    expectTidy(w);
  });
});

/** 脸上最低的那一点（下巴）连同描边的下缘。 */
function chin({ motor }: World): number {
  const { contour, contourRest, head, lineWidth } = motor.geometry;
  return Math.max(...contour.slice(0, head.lipEnd + 1).filter((_, i) => -contourRest[i].y >= NECK_HEIGHT * BODY_HEIGHT).map((p) => p.y)) + lineWidth / 2;
}

describe("office day: asleep on the desk", () => {
  it("lays his chin right on the desk, neither floating nor sinking in, breathing at 9 frames a second", () => {
    const w = atDesk();
    const { scene, host, motor } = w;
    scene.work.fatigue = 0.8;
    w.brain.perform("nap");
    run(w, { until: () => host.cadence === SLEEP_FPS, limit: 15 });
    w.step(1);
    const deskY = deskTopYAtFloor(OFFICE_HOME_FLOOR_Y);
    let lo = Infinity;
    let hi = -Infinity;
    let backLo = Infinity;
    let backHi = -Infinity;
    w.step(9, () => {
      const y = chin(w);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
      const top = motor.geometry.bounds.minY;
      backLo = Math.min(backLo, top);
      backHi = Math.max(backHi, top);
      expect(scene.work.asleep).toBe(true);
      for (const side of SIDES) expect(motor.handError(side).distance).toBeLessThan(1);
    });
    // 下巴贴着桌面，稳稳的不起不落；起伏的是后背。
    expect(hi).toBeLessThan(deskY + 0.3);
    expect(lo).toBeGreaterThan(deskY - 0.3);
    expect(backHi - backLo).toBeGreaterThan(0.6);
    expect(motor.pose.eyeOpen).toBeLessThan(0.1);
  });

  it("sleeps through a cursor working nearby, but wakes with a start when it comes right up to his face", () => {
    const w = makeWorld(9, { screen: true });
    const { scene, senses, brain, motor } = w;
    w.step(1);
    // 控制台触发的睡叫不醒（级别最高），这里让他自己睡着：困、没人理。
    scene.work.fatigue = 0.95;
    scene.work.caffeine = 0;
    run(w, { until: () => scene.work.asleep, limit: 120 });
    w.step(2);
    const head = motor.geometry.head.center;
    senses.cursorIdle = 0;
    senses.cursor = { x: head.x + 100, y: head.y - 40 };
    w.step(5);
    expect(scene.work.asleep).toBe(true);
    senses.cursor = { x: head.x + 20, y: head.y - 10 };
    w.step(0.1);
    expect(brain.runner.name).toBe("startled");
    expect(scene.work.asleep).toBe(false);
  });

  it("wakes up rested", () => {
    const w = atDesk();
    w.scene.work.fatigue = 0.5;
    perform(w, "nap", { limit: 90 });
    expect(w.scene.work.fatigue).toBeLessThan(0.1);
    w.step(2);
    expectTidy(w);
  });
});

describe("office day: who is drawn in front of whom", () => {
  /** 记下画的先后：主角（连同他脸上的眼镜）、桌子那一层、手里的杯子……画成一串名字。 */
  function order(w: World): string[] {
    const out: string[] = [];
    const image = (name: string) => ({ width: 10, height: 10, name }) as unknown as CanvasImageSource;
    const sprites = {
      get: (key: string) => ({ image: image(key), width: 10, height: 10, bbox: { x0: 0, y0: 0, x1: 10, y1: 10 } }),
    } as unknown as PaintKit["sprites"];
    w.scene.attachSprites(sprites);
    const known: Record<string, unknown> = {
      drawImage: (img: { name: string }) => out.push(img.name),
      createRadialGradient: () => ({ addColorStop: () => undefined }),
    };
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, key: string) => known[key] ?? target[key] ?? ((): undefined => undefined),
      set: (target, key: string, value) => {
        target[key] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const kit = {
      sprites,
      character: { style: { boil: 0, boilFps: 9 }, arm: (_c: unknown, _g: unknown, side: Side) => out.push(`arm${side}`) },
      actor: (_a: unknown, arm: (side: Side) => void, layers?: ActorLayers) => {
        out.push("body");
        layers?.worn?.();
        for (const side of SIDES) if (!layers?.skip?.(side)) arm(side);
      },
      shadow: () => undefined,
    } as unknown as PaintKit;
    const view: View = { scale: 2, ox: 0, oy: 0, width: 600, height: 400, dpr: 1 };
    new OfficePainter().paint(ctx, view, w.frame(), kit);
    return out;
  }

  it("shows the glasses on the near edge in front of him, the desk between his two halves", () => {
    const w = atDesk();
    const seq = order(w);
    const bodies = seq.flatMap((name, i) => (name === "body" ? [i] : []));
    expect(bodies).toHaveLength(2);
    const at = (name: string): number => seq.indexOf(name);
    for (const piece of ["officeDesk", "officeMonitor", "officeKeyboard", "officeMug"]) {
      expect(at(piece), piece).toBeGreaterThan(bodies[0]);
      expect(at(piece), piece).toBeLessThan(bodies[1]);
    }
    expect(at("officeGlasses")).toBeGreaterThan(seq.lastIndexOf("armR"));
  });

  it("draws the worn glasses on his face under the near arm, and the mug over the hand that holds it", () => {
    const w = atDesk();
    const { glasses, mug } = w.scene;
    perform(w, "hardBug");
    w.brain.perform("solve");
    run(w, { until: () => glasses.worn, limit: 12 });
    w.step(0.5);
    const seq = order(w);
    expect(seq).not.toContain("officeGlasses");
    seq.forEach((name, i) => {
      if (name !== WORN_GLASSES.sprite) return;
      expect(seq[i - 1]).toBe("body");
      expect(seq.slice(i + 1)).toContain("armR");
    });
    expect(seq.filter((name) => name === WORN_GLASSES.sprite)).toHaveLength(2);

    w.brain.perform("sip");
    run(w, { until: () => mug.held, limit: 12 });
    w.step(0.4);
    const sipping = order(w);
    expect(sipping.filter((name) => name === "officeMug")).toHaveLength(2);
    sipping.forEach((name, i) => {
      if (name === "officeMug") expect(sipping[i - 1]).toMatch(/^arm/);
    });
  });
});

describe("office day: rig additions", () => {
  it("maps points onto the head with one affine frame: an eye at rest sits exactly where the frame says", () => {
    const w = atDesk();
    const { motor } = w;
    motor.lookAt(null);
    for (const lean of [-0.28, 0, 0.36]) {
      motor.override("lean", lean);
      motor.override("headTilt", lean / 2);
      motor.override("lookX", 0);
      motor.override("lookY", 0);
      w.step(2);
      const { eyes, head } = motor.geometry;
      ([EYES.far, EYES.near] as const).forEach((rest, i) => {
        expect(distance(eyes[i].points[1], onHead(head, rest))).toBeLessThan(0.35);
      });
    }
  });

  it("falls forward exactly until the chin touches, however squashed he is, however his head is turned, and rides along when the desk shakes", () => {
    const w = atDesk();
    const { motor } = w;
    motor.lockFacing(1);
    motor.lookAt({ x: 190, y: 150 });
    for (const y of [138, 146]) {
      for (const tilt of [-0.1, 0.12, 0.3]) {
        for (const squash of [0, 0.14]) {
          motor.clearOverrides();
          w.step(0.6);
          expect(motor.headResting).toBe(false);
          motor.override("headTilt", tilt);
          motor.override("squash", squash);
          motor.override("lean", 1.1);
          let shelf = y;
          motor.restHead(() => shelf);
          let deepest = -Infinity;
          w.step(2.5, () => (deepest = Math.max(deepest, chin(w))));
          const line = motor.geometry.lineWidth / 2;
          expect(motor.headResting).toBe(true);
          // 停在接触的地方：落下去那一下不陷，停稳了贴着，呼吸也不离开。
          expect(deepest - line - y, `y ${y} tilt ${tilt} squash ${squash}`).toBeLessThan(0.05);
          w.step(4, () => expect(Math.abs(chin(w) - line - y)).toBeLessThan(0.1));
          // 桌子上下震，头跟着一起震：一点都不穿进去；桌面往下掉时头有惯性，最多慢一丁点。
          let t = 0;
          w.step(1, () => {
            const sunk = chin(w) - line - shelf;
            expect(sunk).toBeLessThan(0.05);
            expect(sunk).toBeGreaterThan(-0.9);
            t += DT;
            shelf = y + 1.4 * Math.sin(t * 38);
          });
        }
      }
    }
  });

  it("keeps the desk solid until his head has left it: a poke while he slumps or sleeps never presses his chin into it", () => {
    const y = 142;
    for (const poked of [0.12, 0.2, 0.28, 0.4, 2]) {
      const w = atDesk();
      const { motor } = w;
      motor.lockFacing(1);
      motor.lookAt({ x: 190, y: 150 });
      motor.override("lean", 1.1);
      motor.restHead(() => y);
      w.step(poked);
      // 被戳：动作收尾清掉所有姿势，身子猛地一压。
      motor.clearOverrides();
      motor.kick("squash", 3.2);
      expect(motor.headResting).toBe(false);
      let deepest = -Infinity;
      w.step(1.5, () => (deepest = Math.max(deepest, chin(w) - motor.geometry.lineWidth / 2 - y)));
      expect(deepest, `poked after ${poked} s`).toBeLessThan(0.1);
      // 头抬起来以后桌面不再拦着他弯腰。
      motor.override("lean", 1.1);
      w.step(1);
      expect(chin(w), `poked after ${poked} s`).toBeGreaterThan(y + 5);
    }
  });

  it("keeps the arm that reaches behind his head behind him all the way there and back", () => {
    const w = atDesk();
    const { motor } = w;
    let behind = 0;
    const watch = (): void => {
      const { arms, contour } = motor.geometry;
      if (motor.pose.behind.L) behind += DT;
      // 画在身前的时候，手臂只能是垂在身体外侧。
      if (arms.L.front) expect(arms.L.points.filter((p) => pointInPolygon(p, contour)).length).toBeLessThan(3);
    };
    perform(w, "kickBack", { each: watch });
    w.step(1.5, watch);
    expect(behind).toBeGreaterThan(3);
    expect(motor.pose.behind.L).toBe(false);
  });

  it("keeps the keyboard under both hands: every key they use is on the board", () => {
    const quad = ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([t, k]) => keyAt(t, k));
    for (const t of [0.1, 0.2, 0.46, 0.64, 0.88]) for (const k of [0.2, 0.8]) expect(pointInPolygon(keyAt(t, k), quad)).toBe(true);
    expect(KEYBOARD.length).toBeGreaterThan(20);
  });
});
