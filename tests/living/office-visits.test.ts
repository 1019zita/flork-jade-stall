import { afterEach, describe, expect, it } from "vitest";
import type { Actor } from "../../src/living/cast/actor";
import { distanceToPolyline } from "../../src/living/core/math";
import { officeVisits } from "../../src/living/cast/office-visits";
import { wallClock } from "../../src/living/cast/office/hours";
import { Mug } from "../../src/living/scene/desk-items";
import { Briefcase, Files, Kernel, Laptop, PaperPlane, Popper, SPILT_POPCORN } from "../../src/living/scene/guest-props";
import { OFFICE_FRONT_FLOOR_Y, OfficeScene } from "../../src/living/scene/office-scene";
import type { Prop } from "../../src/living/scene/props";
import type { ScreenBounds } from "../../src/living/scene/stage";
import { DT, makeWorld } from "./support/office-world";

/** 1920×1032 的工作区（每个世界单位 2.6 像素），工位摆在右下角（缺省）、中间、贴着左边。 */
const at = (left: number): ScreenBounds => ({ left, right: left + 738.5, top: -190, floor: OFFICE_FRONT_FLOOR_Y });
const PLACES = [
  { place: "bottom right", screen: at(-454) },
  { place: "middle", screen: at(-220) },
  { place: "far left", screen: at(27.4) },
];

type World = ReturnType<typeof makeWorld>;

/** 趁他睡着来的那一场（nightshift）和别的都反着来，另有一套测试：office-nightshift.test.ts。 */
const NAMES = officeVisits(new OfficeScene(1))
  .map((v) => v.name)
  .filter((name) => name !== "nightshift");
const clock = wallClock.hour;
afterEach(() => {
  wallClock.hour = clock;
});

/** 坐稳了、开演前先把这一场要的东西准备好。 */
function ready(seed: number, screen: ScreenBounds, name = ""): World {
  const w = makeWorld(seed, { screen });
  if (name === "coffee") w.scene.mug.sips = 0;
  if (name === "hint") w.scene.work.raise(true);
  w.step(0.6);
  return w;
}

/** 演到底；`each` 每一步都调用。返回演了多久（秒）。每一步都查：手里拿着东西的都是台上的人。 */
function play(w: World, name: string, each: (guests: readonly Actor[]) => void = () => undefined, limit = 90): number {
  expect(w.director.stageVisit(name), `${name} starts`).toBe(true);
  let t = 0;
  while (w.director.busy && t < limit) {
    const guests = [...w.director.visitors];
    w.step(DT, () => {
      each(guests);
      for (const prop of w.scene.allProps()) {
        const h = prop.holder;
        if (h && h.motor !== w.motor && !w.director.visitors.some((v) => v.motor === h.motor)) throw new Error(`${prop.spec.id} is held by someone who left`);
      }
    });
    t += DT;
  }
  return t;
}

/** 桌上、手里只剩他自己的东西（外加那摞文件）。 */
function belongings(w: World): Prop[] {
  return w.scene.allProps().filter((p) => p !== w.scene.mug && p !== w.scene.glasses && p !== w.scene.pile);
}

const gap = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

describe("visits at the office: every scene plays to the end", () => {
  describe.each(PLACES)("with the desk at the $place", ({ screen }) => {
    it.each(NAMES)("%s", (name) => {
      for (const seed of [3]) {
        const w = ready(seed, screen, name);
        const before = w.brain.runner.name;
        let hostPlayed = false;
        const cues = new Set([name, "takeCoffee", "slack"]);
        const t = play(w, name, () => {
          if (w.brain.runner.name !== before && cues.has(w.brain.runner.name ?? "")) hostPlayed = true;
        });
        const where = `${name} seed ${seed} t=${t.toFixed(1)}`;
        expect(w.director.busy, `${where}: everyone left`).toBe(false);
        expect(w.director.overstays, where).toBe(0);
        expect(hostPlayed, `${where}: the host played along`).toBe(true);
        expect(t, where).toBeLessThan(60);
        // 主角那一半也演完了，东西都收走了，他接着上班。
        let rest = 0;
        while (cues.has(w.brain.runner.name ?? "") && rest < 40) {
          w.step(0.1);
          rest += 0.1;
        }
        expect(cues.has(w.brain.runner.name ?? ""), `${where}: the host finished`).toBe(false);
        expect(belongings(w), where).toEqual([]);
        expect(w.scene.outing, where).toBe(false);
        expect(w.scene.work.film, where).toBeNull();
      }
    }, 60_000);
  });
});

describe("visits at the office: what happens in each scene", () => {
  const [{ screen }] = PLACES;

  it("coffee: the new mug goes from hand to hand without a jump, the empty one leaves with the guest", () => {
    const w = ready(5, screen, "coffee");
    const old = w.scene.mug;
    let cup: Mug | null = null;
    let last: { center: { x: number; y: number }; fx: number; by: unknown } | null = null;
    let handed = false;
    let oldTaken = false;
    play(w, "coffee", ([guest]) => {
      cup ??= (w.scene.allProps().find((p) => p instanceof Mug && p !== old) as Mug | undefined) ?? null;
      if (!cup) return;
      const now = { center: cup.point("center"), fx: cup.fx, by: cup.holder?.motor };
      if (last && last.by === guest.motor && now.by === w.motor) {
        handed = true;
        expect(gap(now.center, last.center)).toBeLessThan(1);
        expect(Math.sign(now.fx)).toBe(Math.sign(last.fx));
      }
      last = now;
      if (old.heldBy(guest.motor)) oldTaken = true;
    });
    expect(handed, "handed over").toBe(true);
    expect(oldTaken, "the guest cleared the empty one").toBe(true);
    expect(w.scene.mug).toBe(cup);
    expect(w.scene.allProps()).not.toContain(old);
    w.step(12);
    // 喝过一口，放在桌上杯子的老地方。
    expect(w.scene.mug.held).toBe(false);
    expect(w.scene.mug.resting).toBe(true);
    expect(Math.abs(w.scene.mug.point("base").x - 202)).toBeLessThan(4);
  }, 60_000);

  it("cheers: the two rims really touch", () => {
    const w = ready(5, screen);
    let closest = Infinity;
    play(w, "cheers", ([guest]) => {
      const theirs = w.scene.allProps().find((p) => p.heldBy(guest.motor));
      const { mug } = w.scene;
      if (theirs && mug.heldBy(w.motor)) closest = Math.min(closest, gap(theirs.toWorld({ x: 97, y: 9 }), mug.toWorld({ x: 97, y: 9 })));
    });
    expect(closest).toBeLessThan(1.4);
  }, 60_000);

  it("high five: palms meet above the shoulders, then the guest walks on past the desk", () => {
    const w = ready(5, screen);
    let closest = Infinity;
    let lastX = 0;
    play(w, "highfive", ([guest]) => {
      const a = guest.motor.handEnd("R");
      const b = w.motor.handEnd("R");
      const up = a.y < guest.motor.geometry.shoulders.R.y - 6 && b.y < w.motor.geometry.shoulders.R.y - 6;
      if (up) closest = Math.min(closest, gap(a, b));
      lastX = guest.motor.root.x;
    });
    expect(closest).toBeLessThan(2.6);
    expect(lastX, "left on the far side").toBeGreaterThan(screen.right);
  }, 60_000);

  it("hint: the bug nobody could crack is gone before the guest leaves", () => {
    const w = ready(5, screen, "hint");
    const { solved } = w.scene.work;
    let fixedWith = 0;
    play(w, "hint", (guests) => {
      if (w.scene.work.solved > solved) fixedWith = Math.max(fixedWith, guests.length);
    });
    expect(w.scene.work.solved).toBe(solved + 1);
    expect(fixedWith).toBe(1);
  }, 60_000);

  it("help: the host's fingers are on the laptop's keyboard, and its screen turns green", () => {
    const w = ready(5, screen);
    let closest = Infinity;
    let laptop: Laptop | null = null;
    play(w, "help", () => {
      laptop ??= (w.scene.allProps().find((p) => p instanceof Laptop) as Laptop | undefined) ?? null;
      if (laptop && !laptop.fixed) closest = Math.min(closest, gap(w.motor.handEnd("R"), laptop.point("seat")));
    });
    expect(laptop!.fixed).toBe(true);
    expect(closest).toBeLessThan(8);
  }, 60_000);

  it("film: he hides it when he hears steps, but the friend brought popcorn: one for each of them, then a fright and it is everywhere", () => {
    const w = ready(5, screen);
    const story: string[] = [];
    const tell = (what: string): void => {
      if (story[story.length - 1] !== what) story.push(what);
    };
    let clacks = 0;
    let spilt = 0;
    let kernel: Kernel | null = null;
    /** 每一颗飞完的时候，离谁的嘴最近、有多近。 */
    const bites: Array<{ who: string; off: number }> = [];
    play(w, "film", ([friend]) => {
      const { film } = w.scene.work;
      const beside = Math.abs(friend.motor.root.x - 50) < 6;
      if (film) tell(beside ? `${film} together` : `${film} alone`);
      else if (story.length > 0 && w.brain.state === "slack") {
        tell("typing");
        clacks = Math.max(clacks, w.scene.pops.items.length);
      }
      const now = (w.scene.allProps().find((p) => p instanceof Kernel) as Kernel | undefined) ?? null;
      if (kernel && !now) {
        const last = kernel;
        const near = [w.host, friend].map((who) => {
          const { upperLip, mouth } = who.motor.geometry.head;
          return { who: who === friend ? "friend" : "host", off: distanceToPolyline(last.pos, [upperLip, mouth]) };
        });
        bites.push(near[0].off < near[1].off ? near[0] : near[1]);
      }
      kernel = now;
      spilt = Math.max(spilt, w.effects.litter.filter((item) => SPILT_POPCORN.includes(item.spec)).length);
    });
    expect(story).toEqual(["easy alone", "typing", "easy together", "tense together", "easy together"]);
    expect(clacks, "clack clack").toBeGreaterThan(1);
    expect(bites.map((b) => b.who)).toEqual(["friend", "host"]);
    for (const bite of bites) expect(bite.off, "right between the lips").toBeLessThan(2);
    expect(spilt).toBeGreaterThan(9);
  }, 60_000);

  it("film: dragged away while a kernel is in the air, the friend keeps the tub and the kernel drops to the floor", () => {
    const w = ready(5, screen);
    expect(w.director.stageVisit("film")).toBe(true);
    const [friend] = w.director.visitors;
    const kernel = (): Prop | undefined => w.scene.allProps().find((p) => p instanceof Kernel);
    for (let t = 0; t < 40 && !kernel(); t += DT) w.step(DT);
    expect(kernel()).toBeDefined();
    w.director.grabbed(friend, { ...friend.motor.geometry.head.top });
    w.step(DT);
    expect(kernel()).toBeUndefined();
    expect(w.effects.litter.some((item) => SPILT_POPCORN.includes(item.spec))).toBe(true);
    expect(w.scene.allProps().some((p) => p.spec.id === "popcorn" && p.heldBy(friend.motor))).toBe(true);
    w.step(0.5);
    expect(w.scene.work.film, "he is not watching on his own").toBeNull();
    w.director.released(friend);
    for (let t = 0; t < 30 && w.director.busy; t += 0.1) w.step(0.1);
    expect(belongings(w)).toEqual([]);
  }, 60_000);

  it.each([PLACES[0], PLACES[2]])("lunch from the $place: the plane hits his head, lands in his hand, and both walk off", ({ screen: s }) => {
    const w = ready(5, s);
    let hit = Infinity;
    let caught = false;
    let gone = false;
    let flew = false;
    play(w, "lunch", () => {
      const plane = w.scene.allProps().find((p) => p instanceof PaperPlane) as PaperPlane | undefined;
      if (plane?.flying) {
        flew = true;
        // 还没打中（他还没反应过来）的那一段：机头扎到他身体轮廓上。
        if (w.brain.state !== "lunch") hit = Math.min(hit, distanceToPolyline(plane.point("tip"), w.motor.geometry.contour, true));
      }
      if (plane?.heldBy(w.motor)) caught = true;
      const b = w.scene.bounds();
      if (w.motor.root.x < b.left - 30 || w.motor.root.x > b.right + 30) gone = true;
    });
    expect(flew).toBe(true);
    expect(hit, "nose on the head").toBeLessThan(2);
    expect(caught).toBe(true);
    // 吃完了自己走回来坐下。
    for (let t = 0; t < 60 && (w.brain.state === "lunch" || !gone); t += 0.1) {
      w.step(0.1);
      const b = w.scene.bounds();
      if (w.motor.root.x < b.left - 30 || w.motor.root.x > b.right + 30) gone = true;
    }
    expect(gone, "out for lunch").toBe(true);
    expect(w.motor.seated).toBe(true);
  }, 60_000);

  it("files: the pile lands on the desk, adds work, and flies apart when the ticket ships", () => {
    const w = ready(5, screen);
    const { lines } = w.scene.work.ticket;
    play(w, "files");
    const { pile, work } = w.scene;
    expect(pile).toBeInstanceOf(Files);
    expect(pile!.resting).toBe(true);
    expect(gap(pile!.point("base"), Files.desk)).toBeLessThan(1);
    expect(work.ticket.lines).toBeGreaterThan(lines + 5);
    // 已经有一摞了：不再抱第二摞来。
    expect(w.director.stageVisit("files")).toBe(false);
    w.brain.perform("ship");
    let sheets = 0;
    for (let t = 0; t < 6; t += 0.1) {
      w.step(0.1);
      sheets = Math.max(sheets, w.effects.litter.length);
    }
    expect(w.scene.pile).toBeNull();
    expect(w.scene.allProps()).not.toContain(pile);
    expect(sheets).toBeGreaterThan(7);
  }, 60_000);

  it("home: the guest leaves with the briefcase, the host stays at the keyboard", () => {
    const w = ready(5, screen);
    let bag = false;
    play(w, "home", ([guest]) => {
      if (w.scene.allProps().some((p) => p instanceof Briefcase && p.heldBy(guest.motor))) bag = true;
      expect(w.motor.seated).toBe(true);
    });
    expect(bag).toBe(true);
  }, 60_000);

  it("party: comes by itself right after the first ticket ships, everyone pops one", () => {
    const w = ready(5, screen);
    w.director.enabled = true;
    w.director.repace({ first: 1e6, between: [1e6, 1e6] });
    (w.director as unknown as { nextVisit: number }).nextVisit = 1e9;
    w.step(20);
    expect(w.director.busy, "nothing to celebrate yet").toBe(false);
    w.scene.work.ship();
    w.step(3);
    const names = w.director.visitors.map((v) => v.id.split("-")[0]);
    expect(names).toHaveLength(3);
    expect(names).toEqual(expect.arrayContaining(["tie", "phones"]));
    const poppers = new Set<Prop>();
    let cheered = false;
    let paper = 0;
    for (let t = 0; t < 60 && w.director.busy; t += DT) {
      w.step(DT);
      for (const p of w.scene.allProps()) if (p instanceof Popper) poppers.add(p);
      if (w.brain.state === "party") cheered = true;
      paper = Math.max(paper, w.effects.particles.filter((p) => p.shape === "paper").length);
    }
    expect(w.director.busy).toBe(false);
    expect(poppers.size).toBe(3);
    expect(cheered).toBe(true);
    expect(paper).toBeGreaterThan(30);
    // 没有交新的工单，就不再来第二回。
    w.step(30);
    expect(w.director.busy).toBe(false);
  }, 60_000);

  it("party: everybody gets to come, one time or another", () => {
    const came = new Set<string>();
    for (let seed = 1; seed <= 8; seed += 1) {
      const w = ready(seed, screen);
      expect(w.director.stageVisit("party")).toBe(true);
      for (const v of w.director.visitors) came.add(v.id.split("-")[0]);
    }
    expect([...came].sort()).toEqual(["badge", "beanie", "phones", "sprout", "tie"]);
  });
});

describe("visits at the office: who comes when", () => {
  it("lunch is likely at noon, going home only in the evening", () => {
    const odds = (hour: number, name: string): { due: boolean; weight: number } => {
      wallClock.hour = () => hour;
      const w = makeWorld(3, { screen: PLACES[0].screen });
      const visit = officeVisits(w.scene).find((v) => v.name === name)!;
      return { due: visit.due(w.director), weight: visit.weight?.(w.director) ?? 1 };
    };
    expect(odds(12, "lunch").weight).toBeGreaterThan(5 * odds(16, "lunch").weight);
    expect(odds(18.5, "home").due).toBe(true);
    expect(odds(10, "home").due).toBe(false);
  });

  it("nobody comes without a full screen, while he sleeps, or while he is out", () => {
    const w = makeWorld(3);
    w.step(0.5);
    for (const name of NAMES) expect(w.director.stageVisit(name), name).toBe(false);
    const v = makeWorld(3, { screen: PLACES[0].screen });
    v.brain.perform("nap");
    v.step(12);
    expect(v.scene.work.asleep).toBe(true);
    for (const name of NAMES) expect(v.director.stageVisit(name), name).toBe(false);
    const u = makeWorld(3, { screen: PLACES[0].screen });
    u.brain.perform("coffee");
    u.step(8);
    for (const name of NAMES) expect(u.director.stageVisit(name), name).toBe(false);
  }, 30_000);

  it("with his own business switched off nobody comes by themselves, but whoever is called gets a proper scene", () => {
    const w = makeWorld(5, { screen: PLACES[0].screen, autonomy: false });
    w.director.enabled = true;
    w.director.repace({ first: 1, between: [1, 1] });
    w.step(20);
    expect(w.director.busy).toBe(false);
    w.scene.mug.sips = 0;
    const empty = w.scene.mug;
    play(w, "coffee");
    expect(w.scene.mug, "he took the new cup").not.toBe(empty);
  }, 30_000);

  it("nobody proposes a toast to an empty cup", () => {
    const w = ready(5, PLACES[0].screen);
    w.scene.mug.sips = 0;
    expect(w.director.stageVisit("cheers")).toBe(false);
    expect(w.director.stageVisit("coffee")).toBe(true);
  });

  it("with someone around he does not lie down to sleep or walk off for a refill", () => {
    const w = ready(5, PLACES[0].screen);
    w.scene.work.fatigue = 0.99;
    w.scene.work.caffeine = 0;
    w.scene.mug.sips = 0;
    const seen = new Set<string>();
    play(w, "help", () => void seen.add(w.brain.state));
    expect(seen.has("nap")).toBe(false);
    expect(seen.has("refill")).toBe(false);
  }, 30_000);
});
