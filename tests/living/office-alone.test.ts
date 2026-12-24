import { describe, expect, it } from "vitest";
import { distance } from "../../src/living/core/math";
import { Rng } from "../../src/living/core/random";
import { DT, makeWorld } from "./support/office-world";

describe("office day: left to himself, and with someone bothering him", () => {
  it("codes, debugs with glasses, drinks and naps on his own, and never leaves things lying around", { timeout: 40_000 }, () => {
    const w = makeWorld(1, { screen: true, seated: false });
    const { scene, brain, motor } = w;
    const seen = new Set<string>();
    let idleWithMug = 0;
    const day = ["code", "debug", "sip", "nap", "ship"];
    // 一天过完要多久看他的运气：都干过一遍就行，最多等 10 分钟。
    for (let minutes = 0; minutes < 5 || (minutes < 10 && !day.every((step) => seen.has(step))); minutes += 1) {
      w.step(60, () => {
        const name = brain.runner.name;
        if (name) seen.add(name);
        else if (scene.mug.held) idleWithMug += DT;
        expect(Number.isFinite(motor.root.x + scene.mug.pos.x + scene.glasses.pos.x)).toBe(true);
      });
    }
    for (const step of day) expect(seen, step).toContain(step);
    expect(idleWithMug).toBeLessThan(0.1);
    expect(scene.work.shipped).toBeGreaterThanOrEqual(1);
  });

  it.each([1, 2, 3])("bothered at random (seed %i), he always gets back to work with everything in its place", { timeout: 40_000 }, (seed) => {
    const w = makeWorld(seed, { screen: true });
    const { scene, brain, motor } = w;
    const { mug, glasses } = scene;
    const rng = new Rng(seed * 31 + 7);
    const acts = ["code", "hardBug", "solve", "sip", "coffee", "nap", "ship", "kickBack", "stretch"] as const;
    const sane = (): void => {
      expect(glasses.worn && glasses.held).toBe(false);
      expect(distance(mug.rest, mug.spec.home) + distance(glasses.rest, glasses.spec.home)).toBeLessThan(1e-6);
    };
    for (let i = 0; i < 14; i += 1) {
      const what = rng.pick(["poke", "lift", "swing", "act", "act", "act"] as const);
      if (what === "act") brain.perform(rng.pick(acts));
      else if (what === "poke") brain.poke(motor.geometry.head.center);
      else if (what === "lift") w.throwTo({ x: motor.root.x + rng.range(-50, 50), y: 80 }, 60);
      else {
        w.swing({ x: motor.root.x + rng.range(-30, 30), y: 50, seconds: rng.range(1, 2) });
        brain.released();
      }
      w.step(rng.range(0.4, 6), sane);
    }
    // 不理他了：一分多钟以后坐在工位上，该在桌上的都在桌上（正好在用的那件除外）。
    w.step(70, sane);
    const busy = brain.runner.name;
    if (busy !== "refill" && busy !== "sip") expect(mug.held).toBe(false);
    if (busy !== "glassesOff" && !scene.work.bug?.hard) expect(glasses.worn).toBe(false);
    if (busy !== "refill") expect(motor.sitting).toBe(true);
  });
});
