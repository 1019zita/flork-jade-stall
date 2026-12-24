import { afterEach, describe, expect, it } from "vitest";
import { officeForm } from "../../src/living/app/office-form";
import type { Actor } from "../../src/living/cast/actor";
import { distance } from "../../src/living/core/math";
import { Rng } from "../../src/living/core/random";
import { CODE_ROWS } from "../../src/living/scene/desk-gear";
import { ArmHoodie, NOTE_IDS, NOTE_SLOTS, NoteBoard, StickyNote } from "../../src/living/scene/night-kit";
import { OFFICE_FRONT_FLOOR_Y } from "../../src/living/scene/office-scene";
import { OfficeWork } from "../../src/living/scene/office-work";
import type { ScreenBounds } from "../../src/living/scene/stage";
import { DT, makeWorld } from "./support/office-world";

/**
 * 隐藏剧情：他趴着睡着了，同事溜进来给他盖上外套，把显示器、键盘挪过去替他改完 bug，都归位，贴张便利贴溜走
 * （cast/office/nightshift.ts）；他醒来发现（motion/office-discover.ts）。中途怎么打断都收得了尾，便利贴攒得住。
 */

type World = ReturnType<typeof makeWorld>;

/** 1920×1032 的工作区（每个世界单位 2.6 像素），工位摆在右下角（缺省）、中间、贴着左边。 */
const at = (left: number): ScreenBounds => ({ left, right: left + 738.5, top: -190, floor: OFFICE_FRONT_FLOOR_Y });
const PLACES = [
  { place: "bottom right", screen: at(-454) },
  { place: "middle", screen: at(-220) },
  { place: "far left", screen: at(27.4) },
];
const MIDDLE = PLACES[1].screen;

/** 一直走到 `done` 为真（或者超过 `limit` 秒，那就是没等到）。`each` 每一步之后调用。返回走了多久。 */
function until(w: World, what: string, done: () => boolean, limit = 100, each: () => void = () => undefined): number {
  let t = 0;
  while (!done()) {
    if (t > limit) throw new Error(`waited ${limit}s for: ${what}`);
    w.step(DT, each);
    t += DT;
  }
  return t;
}

/** 困得睁不开眼、手头还有活；从控制台叫同事来帮忙：他先趴下睡着，人才进来。屏幕前有人看着。 */
function start(seed: number, screen = MIDDLE): World {
  const w = makeWorld(seed, { screen });
  w.senses.cursorIdle = 5;
  w.scene.work.fatigue = 1;
  w.step(0.5);
  expect(w.director.stageVisit("nightshift")).toBe(true);
  return w;
}

const guestOf = (w: World): Actor => w.director.visitors[0];
const noteOf = (w: World): StickyNote | undefined => w.scene.allProps().find((p): p is StickyNote => p instanceof StickyNote);
/** 桌上、手里除了他自己的，还剩什么。 */
const leftovers = (w: World): string[] => w.scene.allProps().filter((p) => p !== w.scene.mug && p !== w.scene.glasses).map((p) => p.spec.id);
/** 这件事了结了：同事走了，他也看明白了、收拾好了。 */
const settled = (w: World): boolean => !w.director.busy && w.scene.surprise === null && w.brain.state !== "caught";

/** 演到哪一段了。 */
const MOMENTS: ReadonlyArray<{ moment: string; now: (w: World) => boolean }> = [
  { moment: "sneaking in", now: (w) => w.scene.work.asleep && guestOf(w).motor.root.x > w.scene.bounds().left + 40 },
  { moment: "holding up the coat", now: (w) => w.scene.hoodie?.place === "hands" },
  { moment: "turning the monitor", now: (w) => w.scene.monitor.facesOut && Math.abs(w.scene.monitor.turn) < 0.5 },
  { moment: "tugging at the keyboard", now: (w) => guestOf(w).speech.bubble?.text === "stuck…" },
  { moment: "pulling the keyboard over", now: (w) => w.scene.keyboard.held && w.scene.keyboard.pull > 0.4 },
  { moment: "typing", now: (w) => w.scene.code.fixed > 2.4 },
  { moment: "writing the note", now: (w) => w.scene.allProps().some((p) => p.spec.id === "pen") },
  { moment: "sticking on the note", now: (w) => noteOf(w)?.stuckTo === w.motor },
  { moment: "tiptoeing away", now: (w) => noteOf(w)?.stuckTo === w.motor && guestOf(w).speech.bubble?.text === "nighty~" },
];

describe("the night shift: the whole story", () => {
  it.each(PLACES)("with the desk at the $place", ({ screen }) => {
    const w = start(3, screen);
    const { scene, motor, director } = w;
    const { work, monitor, keyboard, code } = scene;
    const seen: string[] = [];
    const said = new Set<string>();
    const mark = (what: string, now: boolean): void => {
      if (now && !seen.includes(what)) seen.push(what);
    };
    let last = { pull: 0, turn: 1, fixed: 0 };
    const took = until(w, "the whole story", () => seen.includes("asleep") && settled(w), 130, () => {
      const guest = director.visitors[0];
      const rows = seen.includes("all green");
      mark("asleep", work.asleep);
      mark("coat on", scene.hoodie?.on === true);
      mark("screen turned", monitor.facesOut && monitor.settled);
      mark("keyboard over", keyboard.pull === 1);
      mark("all green", code.fixed === CODE_ROWS.length && work.gift);
      mark("screen back", rows && !monitor.facesOut && monitor.settled);
      mark("keyboard back", rows && keyboard.pull === 0);
      mark("note on his forehead", noteOf(w)?.stuckTo === motor);
      mark("gone", noteOf(w) !== undefined && !director.busy);
      mark("awake", seen.includes("asleep") && !work.asleep);
      for (const actor of guest ? [guest, w.host] : [w.host]) if (actor.speech.bubble?.text) said.add(actor.speech.bubble.text);
      // 东西一点点挪，不跳；没人攥着，键盘就不动。
      expect(Math.abs(keyboard.pull - last.pull)).toBeLessThan(keyboard.held || last.pull === keyboard.pull ? 0.03 : 0.0201);
      expect(Math.abs(monitor.turn - last.turn)).toBeLessThan(0.12);
      expect(code.fixed).toBeGreaterThanOrEqual(last.fixed);
      last = { pull: keyboard.pull, turn: monitor.turn, fixed: code.fixed };
      // 干活的时候整个人站在屏幕里。
      if (guest && seen.includes("coat on") && !seen.includes("note on his forehead")) {
        const b = scene.bounds();
        expect(guest.motor.root.x).toBeGreaterThan(b.left + 20);
        expect(guest.motor.root.x).toBeLessThan(b.right - 20);
      }
    });
    // 从头到尾他都没醒，等人走了才醒。
    expect(seen).toEqual(["asleep", "coat on", "screen turned", "keyboard over", "all green", "screen back", "keyboard back", "note on his forehead", "gone", "awake"]);
    for (const line of ["aww~", "shh…", "hmm…", "stuck…", "mmh…", "hehe", "nighty~", "all green?!", "who?"]) expect(said, line).toContain(line);
    expect(took).toBeLessThan(110);
    expect(director.overstays).toBe(0);
    expect(scene.helping).toBe(false);
    // 他看过了：便利贴攒下来了，外套搭在椅背上，别的什么也没落下。
    expect(work.gift).toBe(false);
    expect(scene.notes.count).toBe(1);
    expect(scene.hoodie?.place).toBe("chair");
    expect(leftovers(w)).toEqual([]);
    // 活真的干完了：他接着就交工单。
    expect(work.done).toBe(true);
    until(w, "he ships it", () => work.shipped === 1, 40);
  }, 60_000);

  it("the helper's hands are really on the keys while the rows turn green", () => {
    const w = start(5, PLACES[0].screen);
    until(w, "typing", () => w.scene.code.fixed > 0.2);
    const { motor } = guestOf(w);
    let far = 0;
    let steps = 0;
    until(w, "half of it", () => w.scene.code.fixed > 3, 20, () => {
      steps += 1;
      for (const side of ["L", "R"] as const) {
        const over = w.scene.keyboard.keyAt(side === "L" ? 0.68 : 0.3, 0.5);
        if (distance(motor.handEnd(side), over) > 12) far += 1;
      }
    });
    expect(far / steps).toBeLessThan(0.02);
    expect(w.scene.keyboard.pull).toBe(1);
  }, 30_000);
});

describe("the night shift: who comes when", () => {
  /** 自己睡着的，没人从控制台叫。`idle`：鼠标多久没动了。过 `seconds` 秒，返回有没有人来。 */
  const waitFor = (w: World, idle: number, seconds: number): boolean => {
    w.senses.cursorIdle = idle;
    let came = false;
    for (let t = 0; t < seconds && !came; t += 0.25) {
      w.step(0.25);
      came = w.director.busy;
    }
    return came;
  };
  const napping = (seed: number): World => {
    const w = makeWorld(seed, { screen: MIDDLE });
    w.director.enabled = true;
    // 平常的串门都不排，来的只会是赶着他睡着来的这一位。
    w.director.repace({ first: 1e9, between: [1e9, 1e9] });
    w.scene.work.fatigue = 1;
    w.brain.perform("nap");
    w.step(8);
    expect(w.scene.work.asleep).toBe(true);
    return w;
  };

  it("somebody sneaks in once he is fast asleep, nobody is watching and there is work left", () => {
    expect(waitFor(napping(5), 5, 40), "you are right there").toBe(false);
    const finished = napping(5);
    finished.scene.work.written = finished.scene.work.ticket.lines;
    finished.scene.work.solved = finished.scene.work.ticket.bugs.length;
    expect(finished.scene.work.done).toBe(true);
    expect(waitFor(finished, 400, 40), "nothing left to fix").toBe(false);
    const w = napping(5);
    expect(waitFor(w, 400, 20)).toBe(true);
    expect(w.scene.work.slept).toBeGreaterThan(10);
    expect(guestOf(w).outfit).toBeDefined();
  }, 60_000);

  it("he sleeps on until you are back, and it does not happen again right away", () => {
    const w = napping(6);
    expect(waitFor(w, 400, 20)).toBe(true);
    until(w, "the helper is gone", () => !w.director.busy, 110);
    w.step(100);
    expect(w.scene.work.asleep, "still asleep: nobody to see him wake up").toBe(true);
    w.senses.cursorIdle = 0.1;
    expect(until(w, "he wakes up", () => !w.scene.work.asleep, 6)).toBeGreaterThan(1);
    w.senses.cursorIdle = 5;
    until(w, "he found everything", () => settled(w), 40);
    expect(w.scene.notes.count).toBe(1);
    // 又趴下了，你又走了：半小时以内不会再来一回。
    const again = (): boolean => {
      w.scene.work.raise();
      w.scene.work.fatigue = 1;
      w.brain.perform("nap");
      return waitFor(w, 400, 40);
    };
    expect(again()).toBe(false);
    w.senses.cursorIdle = 5;
    until(w, "he slept enough", () => !w.scene.work.asleep && w.brain.state !== "nap", 90);
    w.scene.time += 1800;
    expect(again()).toBe(true);
  }, 90_000);

  it("is on the menu while he is awake too, but not with a pile of files on the desk", () => {
    const w = makeWorld(5, { screen: MIDDLE });
    w.step(0.5);
    expect(w.scene.work.asleep).toBe(false);
    expect(w.director.stageVisit("nightshift")).toBe(true);
    const busy = makeWorld(5, { screen: MIDDLE });
    busy.step(0.5);
    expect(busy.director.stageVisit("files")).toBe(true);
    until(busy, "the pile is on the desk", () => busy.scene.pile !== null && !busy.director.busy, 60);
    busy.step(3);
    expect(busy.director.stageVisit("nightshift")).toBe(false);
  }, 30_000);
});

describe("the night shift: interruptions", () => {
  it("puts a finger to his lips when you come close, then goes on typing", () => {
    const w = start(4);
    until(w, "typing", () => w.scene.code.fixed > 1.3);
    const guest = guestOf(w);
    const near = (): void => {
      const { x, y } = guest.motor.geometry.head.center;
      w.senses.cursor = { x: x + 24, y: y - 20 };
      w.senses.cursorIdle = 0.05;
    };
    let finger = 0;
    let hushes = 0;
    let was: string | null = null;
    const fixed = w.scene.code.fixed;
    // 一直凑在跟前晃：嘘一次，接着干活；隔一会儿才会再嘘。
    w.step(6, () => {
      near();
      const text = guest.speech.bubble?.text ?? null;
      if (text === "shh…" && was !== "shh…") hushes += 1;
      was = text;
      finger = Math.max(finger, guest.motor.channel("pointR"));
    });
    expect(hushes).toBe(1);
    expect(finger).toBeGreaterThan(0.9);
    expect(w.scene.code.fixed).toBeGreaterThan(fixed + 1);
    expect(w.scene.work.asleep).toBe(true);
    expect(guest.motor.channel("pointR")).toBeLessThan(0.05);
  }, 30_000);

  it("poking him only gets you hushed", () => {
    const w = start(4);
    until(w, "typing", () => w.scene.code.fixed > 0.5);
    const guest = guestOf(w);
    w.director.poke(guest, guest.motor.geometry.head.center);
    w.step(0.3);
    expect(guest.speech.bubble?.text).toBe("shh…");
    expect(w.scene.work.asleep).toBe(true);
  }, 30_000);

  it("he sleeps through having his head rubbed as long as the helper is there", () => {
    // 自己困了趴下睡的（从控制台叫出来的那种睡得更沉，什么都打不断）。
    const w = makeWorld(4, { screen: MIDDLE });
    w.scene.work.fatigue = 1;
    until(w, "asleep on his own", () => w.scene.work.asleep, 60);
    expect(w.director.stageVisit("nightshift")).toBe(true);
    until(w, "typing", () => w.scene.code.fixed > 0.5);
    const { fixed } = w.scene.code;
    let t = 0;
    w.step(6, () => {
      t += DT;
      const { x, y } = w.motor.geometry.head.center;
      Object.assign(w.senses, { cursor: { x: x + 10 * Math.sin(t * 14), y: y - 4 }, cursorIdle: 0, cursorSpeed: 90, overHead: true });
    });
    expect(w.scene.work.asleep).toBe(true);
    expect(w.brain.state).toBe("nap");
    // 同事停下来嘘你一次，接着敲。
    expect(w.scene.code.fixed).toBeGreaterThan(fixed + 1);
  }, 60_000);

  it.each(MOMENTS)("waking him while the helper is $moment", ({ moment, now }) => {
    const w = start(3);
    until(w, moment, () => now(w));
    const guest = guestOf(w);
    const coat = w.scene.hoodie !== null;
    w.brain.poke(w.motor.geometry.head.center);
    let oops = false;
    until(w, "everything settled", () => settled(w), 60, () => {
      if (guest.speech.bubble?.text === "oops…") oops = true;
    });
    if (moment !== "tiptoeing away") expect(oops).toBe(true);
    expect(w.director.overstays).toBe(0);
    expect(w.scene.helping).toBe(false);
    expect(w.scene.monitor.turn).toBeCloseTo(1, 2);
    expect(w.scene.keyboard.pull).toBe(0);
    expect(w.scene.hoodie?.place ?? "none").toBe(coat ? "chair" : "none");
    expect(leftovers(w)).toEqual([]);
    expect(w.scene.atHome(w.motor.root.x)).toBe(true);
  }, 60_000);

  it.each(MOMENTS)("throwing the helper out while he is $moment", ({ moment, now }) => {
    const w = start(3);
    until(w, moment, () => now(w));
    const guest = guestOf(w);
    const head = { ...guest.motor.geometry.head.top };
    w.director.grabbed(guest, head);
    for (let i = 1; i <= 60; i += 1) {
      guest.motor.dragTo({ x: head.x - i * 2, y: head.y - i * 1.2 });
      w.step(DT);
    }
    w.director.released(guest);
    // 他接着睡，等人走了才醒，自己把东西归位。
    expect(w.scene.work.asleep).toBe(true);
    const { surprise } = w.scene;
    until(w, "everything settled", () => settled(w) && !(surprise && w.scene.work.asleep), 60);
    expect(w.director.overstays).toBe(0);
    expect(w.scene.helping).toBe(false);
    if (surprise) {
      expect(w.scene.monitor.turn).toBeCloseTo(1, 2);
      expect(w.scene.keyboard.pull).toBe(0);
      expect(w.scene.hoodie?.place).toBe("chair");
    }
    expect(leftovers(w)).toEqual([]);
  }, 60_000);

  it("lifting him out of bed: the coat stays behind on the chair, and he still finds the rest when he is back", () => {
    const w = start(3);
    until(w, "tiptoeing away", () => MOMENTS[8].now(w));
    w.throwTo({ x: w.motor.root.x - 90, y: 60 });
    expect(w.scene.hoodie?.place).toBe("chair");
    expect(noteOf(w)?.stuckTo).toBe(w.motor);
    until(w, "everything settled", () => settled(w), 80);
    expect(w.scene.notes.count).toBe(1);
    expect(w.scene.work.gift).toBe(false);
    expect(leftovers(w)).toEqual([]);
  }, 60_000);

  it("dragging the desk along the screen: the helper follows it", () => {
    const w = start(3, PLACES[0].screen);
    let t = 0;
    let dragged = 0;
    until(w, "everything settled", () => w.scene.code.fixed > 0 && settled(w), 140, () => {
      t += DT;
      // 隔一阵往左拖一大段，过几秒再拖回来。
      const want = t % 17 > 13 ? -120 : 0;
      const step = Math.max(-1.5, Math.min(1.5, want - dragged));
      if (step !== 0) w.dragSet(step);
      dragged += step;
    });
    expect(w.director.overstays).toBe(0);
    expect(w.scene.notes.count).toBe(1);
    expect(w.scene.monitor.turn).toBeCloseTo(1, 2);
    expect(w.scene.keyboard.pull).toBe(0);
  }, 60_000);
});

describe("the night shift: the coat", () => {
  /** 醒来以后外套搭在椅背上。 */
  const after = (seed: number): World => {
    const w = start(seed);
    until(w, "the coat is on him", () => w.scene.hoodie?.on === true);
    w.brain.poke(w.motor.geometry.head.center);
    until(w, "everything settled", () => settled(w), 60);
    expect(w.scene.hoodie?.place).toBe("chair");
    return w;
  };

  it("goes back to its owner with him on the next trip for coffee", () => {
    const w = after(3);
    w.scene.mug.sips = 0;
    w.brain.perform("coffee");
    until(w, "the coat is over his arm", () => w.scene.coatOn(w.motor) !== undefined, 20);
    expect(w.scene.hoodie).toBeNull();
    until(w, "he is back at his desk", () => !w.scene.outing && w.brain.state !== "coffee" && w.brain.state !== "refill", 60);
    expect(w.scene.coatOn(w.motor)).toBeUndefined();
    expect(leftovers(w)).toEqual([]);
  }, 60_000);

  it("flies off his arm when he is shaken on the way", () => {
    const w = after(3);
    w.scene.mug.sips = 0;
    w.brain.perform("coffee");
    until(w, "the coat is over his arm", () => w.scene.coatOn(w.motor) !== undefined, 20);
    w.swing({ x: w.motor.root.x, y: 70, seconds: 2.5 });
    expect(w.scene.coatOn(w.motor)).toBeUndefined();
    expect(w.effects.litter.some((item) => item.spec === ArmHoodie.dropped)).toBe(true);
    w.brain.released();
    until(w, "he is home again", () => w.motor.mode === "ground" && w.scene.atHome(w.motor.root.x), 40);
    expect(leftovers(w)).toEqual([]);
  }, 60_000);

  it("is used again when it still hangs on the chair", () => {
    const w = after(3);
    w.step(20);
    w.scene.work.raise();
    w.scene.work.fatigue = 1;
    until(w, "he can be called", () => w.director.stageVisit("nightshift"), 20);
    until(w, "somebody is coming", () => w.director.visitors.length > 0 && w.scene.helping, 40);
    expect(w.scene.allProps().some((p) => p instanceof ArmHoodie), "no second coat").toBe(false);
    until(w, "covered up", () => w.scene.hoodie?.on === true, 40);
    expect(w.scene.work.asleep).toBe(true);
  }, 60_000);
});

describe("the night shift: the notes", () => {
  const board = (seed = 1): NoteBoard => new NoteBoard(new Rng(seed));

  it("a new one every time until he has them all; the newest sits closest to him", () => {
    const b = board();
    const got: string[] = [];
    for (let i = 0; i < NOTE_IDS.length; i += 1) {
      const id = b.next();
      expect(got).not.toContain(id);
      b.makeRoom();
      expect(b.shown.every(({ slot }) => slot > 0), "the first slot is free").toBe(true);
      b.leave(id);
      expect(b.count).toBe(i);
      b.stick(id);
      got.push(id);
      expect(b.shown[0]).toEqual({ id, slot: 0 });
      expect(b.shown.length).toBe(Math.min(i + 1, NOTE_SLOTS.length));
    }
    expect(b.count).toBe(NOTE_IDS.length);
    // 都收齐了：挑一张眼下没贴着的，数目不变。
    const again = b.next();
    expect(b.shown.map(({ id }) => id)).not.toContain(again);
    b.stick(again);
    expect(b.count).toBe(NOTE_IDS.length);
    expect(b.shown[0].id).toBe(again);
  });

  it("survives a restart, even one he has not read yet, and shrugs off whatever nonsense was saved", () => {
    const b = board();
    b.stick("cat");
    b.leave("moon");
    const next = board();
    next.load(JSON.parse(JSON.stringify(b.kept)));
    expect(next.kept).toEqual(["cat", "moon"]);
    for (const junk of [null, 7, "cat", {}, [null, 3, "nope", "cat", "cat", ["moon"]]]) {
      const c = board();
      c.load(junk);
      expect(c.count).toBe(Array.isArray(junk) ? 1 : 0);
    }
  });

  describe("kept in the browser", () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    afterEach(() => {
      if (real) Object.defineProperty(globalThis, "localStorage", real);
      else delete (globalThis as { localStorage?: Storage }).localStorage;
    });
    const store = (data: Map<string, string>, broken = false): void => {
      const fail = (): never => {
        throw new Error("no storage");
      };
      const value = { getItem: (k: string) => (broken ? fail() : (data.get(k) ?? null)), setItem: (k: string, v: string) => (broken ? fail() : void data.set(k, v)) };
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value });
    };

    it("loads and saves, and does without when it cannot", () => {
      const data = new Map<string, string>();
      store(data);
      const first = officeForm(1).stage.notes;
      expect(first.count).toBe(0);
      first.leave("star");
      first.stick("star");
      expect(officeForm(2).stage.notes.kept).toEqual(["star"]);
      for (const key of data.keys()) data.set(key, "{broken");
      expect(officeForm(3).stage.notes.count).toBe(0);
      store(data, true);
      const without = officeForm(4).stage.notes;
      without.stick("sun");
      expect(without.count).toBe(1);
    });
  });
});

describe("the night shift: the work itself", () => {
  it("moves the ticket along step by step, and stays unfinished when it stops half way", () => {
    const work = new OfficeWork(new Rng(4));
    const { lines } = work.ticket;
    expect(work.bug).toBeNull();
    let written = 0;
    for (let i = 1; i <= 6; i += 1) {
      work.assist(i, 6);
      expect(work.written).toBeGreaterThanOrEqual(written);
      written = work.written;
      expect(work.done).toBe(i === 6);
      expect(work.gift).toBe(i === 6);
      if (i < 6) expect(work.bug, "something is still red").not.toBeNull();
    }
    expect(work.written).toBe(lines);
    // 他看见以前一直绿着。
    for (let i = 0; i < 120 * 30; i += 1) work.tick(DT, false);
    expect(work.mood).toBe("fixed");
    work.seen();
    for (let i = 0; i < 120 * 30; i += 1) work.tick(DT, true);
    expect(work.mood).toBe("code");
    expect(work.done).toBe(true);
  });
});
