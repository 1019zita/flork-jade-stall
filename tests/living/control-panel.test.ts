import { describe, expect, it } from "vitest";
import { FAILED_NOTE_MS, flipNote, NOTE_DELAY_MS } from "../../src/living/app/side-note";
import { TapCounter } from "../../src/living/app/tap-counter";
import { Rng } from "../../src/living/core/random";
import { RECIPES, RESULT_IDS, RESULTS, type RecipeId, type ResultId } from "../../src/living/jade/catalog";
import { nextFlowSteps, sideNoteText } from "../../src/living/devtools/dev-panel";
import { sampleBranch } from "../../src/living/devtools/jade-gallery";
import { ActionRunner, type Script } from "../../src/living/motion/actions";
import { Actor } from "../../src/living/cast/actor";
import { actorContext } from "../../src/living/motion/action-library";
import { craftStep, cutStone, type StallContext } from "../../src/living/motion/jade-actions";
import { CharacterMotor } from "../../src/living/motion/motor";
import { GROUND_OFFSET } from "../../src/living/rig/flork-model";
import { Effects } from "../../src/living/scene/effects";
import { LAYOUT, StallScene } from "../../src/living/scene/stall-scene";

const DT = 1 / 120;

describe("hidden entrance: tapping the sign five times", () => {
  it("five quick taps open it, and the count starts over afterwards", () => {
    const taps = new TapCounter(5, 3);
    const results = [0, 0.3, 0.6, 0.9, 1.2].map((t) => taps.tap(t));
    expect(results).toEqual([false, false, false, false, true]);
    expect([2, 2.2, 2.4, 2.6].map((t) => taps.tap(t))).toEqual([false, false, false, false]);
    expect(taps.tap(2.8)).toBe(true);
  });

  it("slow taps never add up", () => {
    const taps = new TapCounter(5, 3);
    for (let i = 0; i < 20; i += 1) expect(taps.tap(i * 0.9)).toBe(false);
  });
});

describe("control panel: business flow hints", () => {
  it("highlights the next step for every stage", () => {
    expect(nextFlowSteps("raw")).toEqual(["jadeInspect"]);
    expect(nextFlowSteps("inspected")).toEqual(["jadeWindow", "jadeCut"]);
    expect(nextFlowSteps("windowed")).toEqual(["jadeCut"]);
    expect(nextFlowSteps("cut")).toEqual(["jadeCraft", "jadeCraftAll"]);
    expect(nextFlowSteps("shown")).toEqual(["jadeRestock"]);
  });
});

describe("control panel: waiting for the other side", () => {
  const idle = { askedAt: null, progress: null, failedAt: null };

  it("says nothing when nobody is waiting", () => {
    expect(flipNote(idle, 5000)).toBeNull();
  });

  it("stays quiet for a quick turn, so the desktop app (pictures on disk) never flashes the line", () => {
    expect(flipNote({ ...idle, askedAt: 1000, progress: { done: 3, total: 47 } }, 1000 + NOTE_DELAY_MS - 1)).toBeNull();
  });

  it("after a moment, shows how many pictures of the other side have come in", () => {
    const note = flipNote({ ...idle, askedAt: 1000, progress: { done: 23, total: 47 } }, 1000 + NOTE_DELAY_MS + 1);
    expect(note).toEqual({ kind: "loading", done: 23, total: 47 });
    expect(sideNoteText(note!)).toBe("那一面还在准备… 23/47");
  });

  it("before the count is known, still says it is getting ready", () => {
    const note = flipNote({ ...idle, askedAt: 0 }, 2000);
    expect(note).toEqual({ kind: "loading", done: 0, total: 0 });
    expect(sideNoteText(note!)).toBe("那一面还在准备…");
  });

  it("if the turn failed, says so for a while and then lets it go", () => {
    const failed = { ...idle, failedAt: 10_000 };
    expect(flipNote(failed, 10_000 + FAILED_NOTE_MS - 1)).toEqual({ kind: "failed" });
    expect(sideNoteText({ kind: "failed" })).toBe("没翻过去，再按一次试试");
    expect(flipNote(failed, 10_000 + FAILED_NOTE_MS)).toBeNull();
  });

  it("pressing again after a failure shows the waiting line, not the old failure", () => {
    expect(flipNote({ askedAt: 20_000, progress: { done: 0, total: 47 }, failedAt: 19_000 }, 21_000)).toEqual({ kind: "loading", done: 0, total: 47 });
  });
});

describe("control panel: every branch can be looked at on its own", () => {
  it("each of the 13 branches has a sample from rough stone to every product it can become", () => {
    expect(RESULT_IDS.length).toBe(13);
    for (const id of RESULT_IDS) {
      const sample = sampleBranch(id);
      expect(sample.stages.map((c) => c.label)).toEqual(["原石", "打灯", "擦窗", "切开"]);
      for (const cell of sample.stages) expect(cell.pieces.length).toBeGreaterThan(0);
      expect(sample.products.map((c) => c.recipe)).toEqual([...RESULTS[id].recipes]);
      for (const cell of sample.products) {
        expect(cell.pieces.length).toBeGreaterThan(0);
        expect(cell.label).toBe(RECIPES[cell.recipe!].name);
        const product = RECIPES[cell.recipe!].product;
        if (product) expect(cell.pieces[0].product?.kind).toBe(product);
      }
    }
  });

  it("the sample is the same every time (cards don't flicker between redraws)", () => {
    const a = sampleBranch("imperial_round");
    const b = sampleBranch("imperial_round");
    expect(a.stages[3].pieces.map((p) => [p.pos.x, p.pos.y])).toEqual(b.stages[3].pieces.map((p) => [p.pos.x, p.pos.y]));
    expect(a.products.map((c) => c.pieces[0].pos)).toEqual(b.products.map((c) => c.pieces[0].pos));
  });
});

/** 无渲染的摊位：与应用里同一套 motor / scene / 动作代码。 */
function makeShop(result: ResultId, seed = 5) {
  const scene = new StallScene(seed);
  scene.forced = result;
  scene.clearPieces();
  scene.newStone(LAYOUT.stoneHome);
  const motor = new CharacterMotor(scene.environment(), { x: LAYOUT.homeX, y: LAYOUT.floorY - GROUND_OFFSET }, { facing: 1, seed });
  const rng = new Rng(seed);
  const effects = new Effects(rng);
  const ctx: StallContext = actorContext(new Actor("host", motor), scene, effects, rng);
  const runner = new ActionRunner();
  const run = (script: Script, limit = 120): void => {
    runner.play("test", script, 0);
    for (let t = 0; runner.busy && t < limit; t += DT) {
      runner.step(DT);
      ctx.actor.step(DT);
      scene.update(DT, motor);
      effects.update(DT, scene.bounds());
    }
  };
  return { scene, ctx, run };
}

describe("control panel: choosing what to make", () => {
  it("a chosen product is what gets made from that stone", { timeout: 30_000 }, () => {
    const wanted: RecipeId = "rcp_ring_inlaid";
    expect(RESULTS.imperial_round.recipes).toContain(wanted);
    const { scene, ctx, run } = makeShop("imperial_round");
    scene.forcedRecipe = wanted;
    run(cutStone(ctx));
    expect(scene.work.stage).toBe("cut");
    run(craftStep(ctx));
    expect(scene.work.recipe).toBe(wanted);
  });

  it("a product the stone can't become is ignored (falls back to one it can)", { timeout: 30_000 }, () => {
    const { scene, ctx, run } = makeShop("dud_plain");
    scene.forcedRecipe = "rcp_ring_inlaid";
    run(cutStone(ctx));
    run(craftStep(ctx));
    expect(RESULTS.dud_plain.recipes).toContain(scene.work.recipe);
  });
});
