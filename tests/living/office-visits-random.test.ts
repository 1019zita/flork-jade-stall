import { describe, expect, it } from "vitest";
import type { Actor } from "../../src/living/cast/actor";
import { officeVisits } from "../../src/living/cast/office-visits";
import type { Vec2 } from "../../src/living/core/math";
import { Rng } from "../../src/living/core/random";
import { OFFICE_FRONT_FLOOR_Y, OfficeScene } from "../../src/living/scene/office-scene";
import type { ScreenBounds } from "../../src/living/scene/stage";
import { DT, makeWorld } from "./support/office-world";

/**
 * 来访的戏经得起随便折腾：演到任何一刻戳他、拎他、甩他、摸他的头，戳来的人、把来的人拎起来扔掉，拖工位，
 * 从控制台叫主角干别的、关掉“自己忙”。每场都要收得了尾：人都走光、没有谁超时被撤、同事带来的东西不落在场上、
 * 主角接着上班。
 */

type World = ReturnType<typeof makeWorld>;

/** 1920 宽的工作区；工位在屏幕上能拖到的范围（世界坐标的屏幕左边缘）：贴右下角 … 贴左边。 */
const WIDTH = 738.5;
const LEFTMOST = 27.4;
const RIGHTMOST = -454;
const at = (left: number): ScreenBounds => ({ left, right: left + WIDTH, top: -190, floor: OFFICE_FRONT_FLOOR_Y });
const NAMES = officeVisits(new OfficeScene(1)).map((v) => v.name);
/** 主角在这些戏里的那一半叫什么。 */
const CUES = new Set([...NAMES, "takeCoffee", "slack"]);

/** 每批折腾这么多场（十场戏轮着来）。 */
const TRIALS = 20;

interface Ongoing {
  until: number;
  tick(t: number): void;
  end(): void;
}

/** 拎起来拖到屏幕里随便哪儿再松手（甩出去）。 */
function lift(w: World, rng: Rng, now: number, who: { grab(at: Vec2): void; drag(at: Vec2): void; drop(): void }, from: Vec2): Ongoing {
  const s = w.scene.screen!;
  who.grab(from);
  const to = { x: rng.range(s.left + 30, s.right - 30), y: rng.range(s.top + 60, s.floor - 30) };
  const span = rng.range(0.25, 1.6);
  return {
    until: now + span,
    tick: (t) => {
      const k = Math.min(1, 1 - (now + span - t) / span);
      who.drag({ x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k });
    },
    end: () => who.drop(),
  };
}

function interrupt(w: World, rng: Rng, now: number): Ongoing | null {
  const { motor, brain, director, senses } = w;
  const grounded = motor.mode === "ground";
  const guests = director.visitors.filter((v) => v.motor.mode === "ground");
  const guest: Actor | null = guests.length > 0 ? rng.pick(guests) : null;
  const kind = rng.weighted(["poke", "grab", "pet", "drag", "pokeGuest", "grabGuest", "perform", "still"] as const, (k) => {
    if (k === "poke" || k === "pet") return grounded ? 1.6 : 0;
    if (k === "perform") return grounded ? 0.7 : 0;
    if (k === "grab") return 1.8;
    if (k === "drag") return 1.6;
    if (k === "pokeGuest") return guest ? 2.4 : 0;
    if (k === "grabGuest") return guest ? 2 : 0;
    return 0.5;
  });
  switch (kind) {
    case "poke":
      brain.poke(motor.geometry.head.center);
      return null;
    case "perform":
      brain.perform(rng.pick(["ship", "code", "bug", "sip", "coffee", "nap", "kickBack", "stretch"] as const));
      return null;
    case "pokeGuest": {
      // 有时候一下，有时候戳到他翻脸。
      const times = rng.chance(0.7) ? 1 : 6;
      for (let i = 0; i < times; i += 1) director.poke(guest!, guest!.motor.geometry.head.center);
      return null;
    }
    case "grab":
      return lift(w, rng, now, { grab: (p) => brain.grabbed(p), drag: (p) => motor.dragTo(p), drop: () => brain.released() }, { ...motor.geometry.head.top });
    case "grabGuest": {
      const g = guest!;
      return lift(w, rng, now, { grab: (p) => director.grabbed(g, p), drag: (p) => g.motor.dragTo(p), drop: () => director.released(g) }, { ...g.motor.geometry.head.top });
    }
    case "pet": {
      let phase = 0;
      return {
        until: now + rng.range(1, 3.5),
        tick: () => {
          phase += 1;
          const h = motor.geometry.head.center;
          Object.assign(senses, { cursor: { x: h.x + (phase % 2 === 0 ? 6 : -6), y: h.y - 8 }, cursorIdle: 0, cursorSpeed: 90, overHead: true });
        },
        end: () => void Object.assign(senses, { cursor: null, cursorIdle: 99, cursorSpeed: 0, overHead: false }),
      };
    }
    case "drag": {
      const { left } = w.scene.screen!;
      // dragSet(d) 让屏幕左边缘减 d。
      const goal = left - rng.range(RIGHTMOST, LEFTMOST);
      const span = rng.range(0.2, 1.4);
      let moved = 0;
      const to = (want: number): void => {
        w.dragSet(want - moved);
        moved = want;
      };
      return { until: now + span, tick: (t) => to(goal * Math.min(1, 1 - (now + span - t) / span)), end: () => to(goal) };
    }
    default:
      brain.autonomy = false;
      return { until: now + rng.range(1, 6), tick: () => undefined, end: () => (brain.autonomy = true) };
  }
}

describe("visits at the office survive random interruptions", () => {
  it.each([0, 1, 2, 3])("batch %i", (batch) => {
    let interruptions = 0;
    for (let trial = 0; trial < TRIALS; trial += 1) {
      const seed = 7000 + batch * 100 + trial;
      const rng = new Rng(seed * 2654435761);
      const name = NAMES[trial % NAMES.length];
      const w = makeWorld(seed, { screen: at(rng.pick([RIGHTMOST, -220, LEFTMOST, rng.range(RIGHTMOST, LEFTMOST)])) });
      const { scene, director, brain } = w;
      if (name === "coffee") scene.mug.sips = 0;
      if (name === "hint") scene.work.raise(true);
      w.step(rng.range(0.1, 1));
      const where0 = `trial ${seed} ${name}`;
      if (!director.stageVisit(name)) {
        // 只有约饭挑地方（两边都站不远就不来）。
        expect(name, where0).toBe("lunch");
        continue;
      }
      let t = 0;
      let next = rng.range(0.2, 4);
      let ongoing: Ongoing | null = null;
      const check = (): void => {
        for (const prop of scene.allProps()) {
          const h = prop.holder;
          if (h && h.motor !== w.motor && !director.visitors.some((v) => v.motor === h.motor)) throw new Error(`${where0} t=${t.toFixed(2)}: ${prop.spec.id} is held by someone who left`);
        }
      };
      while (director.busy && t < 170) {
        w.step(DT * 4, check);
        t += DT * 4;
        if (ongoing) {
          if (t < ongoing.until) {
            ongoing.tick(t);
            continue;
          }
          ongoing.end();
          ongoing = null;
          next = t + rng.range(0.2, 4);
        } else if (t >= next) {
          interruptions += 1;
          ongoing = interrupt(w, rng, t);
          if (!ongoing) next = t + rng.range(0.2, 4);
        }
      }
      ongoing?.end();
      const where = `${where0} t=${t.toFixed(1)} host ${brain.state}`;
      expect(director.busy, `${where}: everyone left`).toBe(false);
      expect(director.overstays, where).toBe(0);
      // 主角收得了尾：那一半戏停了，回到工位上接着干活。
      brain.autonomy = true;
      let rest = 0;
      while (rest < 60 && (CUES.has(brain.state) || w.motor.mode !== "ground" || !scene.atHome(w.motor.root.x))) {
        w.step(0.1);
        rest += 0.1;
      }
      const after = `${where} → ${brain.state} at ${w.motor.root.x.toFixed(0)}`;
      expect(CUES.has(brain.state), after).toBe(false);
      expect(scene.atHome(w.motor.root.x), after).toBe(true);
      // 同事带来的东西都收走了：场上只剩他自己的杯子、眼镜，和撂下的那摞文件。
      // 刚接过新杯子就被折腾了：空的那只还占着老地方，等他把新的放回去时挤开——两只不会叠在一起。
      const spare = scene.onDesk(scene.mug) ? undefined : scene.spareMug;
      const extra = scene.allProps().filter((p) => p !== scene.mug && p !== scene.glasses && p !== scene.pile && p !== spare);
      expect(extra.map((p) => p.spec.id), after).toEqual([]);
      expect(scene.work.slacking, after).toBe(false);
    }
    expect(interruptions).toBeGreaterThan(TRIALS * 3);
  }, 240_000);
});
