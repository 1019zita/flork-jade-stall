import { describe, expect, it } from "vitest";
import { Rng } from "../../src/living/core/random";
import { RECIPE_IDS, RECIPES, RESULT_IDS, RESULTS, type RecipeId, type ResultId } from "../../src/living/jade/catalog";
import { area, splitPolygon, type Polygon } from "../../src/living/jade/geometry";
import { appraise, createStone, interiorAt, readWindow } from "../../src/living/jade/material";
import { ActionRunner, type Script } from "../../src/living/motion/actions";
import { Actor } from "../../src/living/cast/actor";
import { actorContext } from "../../src/living/motion/action-library";
import { businessScript, craftStep, cutStone, grindWindow, nextBusinessStep, restock, type StallContext } from "../../src/living/motion/jade-actions";
import { CharacterMotor } from "../../src/living/motion/motor";
import { GROUND_OFFSET } from "../../src/living/rig/flork-model";
import { Effects } from "../../src/living/scene/effects";
import { LAYOUT, StallScene, WORLD } from "../../src/living/scene/stall-scene";

const DT = 1 / 120;

/** 无渲染的完整世界：与应用里同一套 motor / scene / 动作代码。 */
function makeShop(result: ResultId, seed = 11) {
  const scene = new StallScene(seed);
  scene.forced = result;
  scene.clearPieces();
  scene.newStone(LAYOUT.stoneHome);
  const motor = new CharacterMotor(scene.environment(), { x: LAYOUT.homeX, y: LAYOUT.floorY - GROUND_OFFSET }, { facing: 1, seed });
  const rng = new Rng(seed);
  const effects = new Effects(rng);
  const ctx: StallContext = actorContext(new Actor("host", motor), scene, effects, rng);
  const runner = new ActionRunner();
  /** 单步时检查的不变量：工件不离开世界；返回违例描述（无则 null）。 */
  const violation = (): string | null => {
    for (const p of scene.pieces) {
      if (p.gone) continue;
      if (!(p.pos.x > -20 && p.pos.x < WORLD.width + 20 && p.pos.y > -20 && p.pos.y < WORLD.height + 20)) {
        return `${p.form} left the world at (${p.pos.x.toFixed(1)}, ${p.pos.y.toFixed(1)})`;
      }
    }
    return null;
  };
  /** 跑一个动作直到结束（或超时），返回用时。 */
  const run = (name: string, script: Script, limit = 120): number => {
    runner.play(name, script, 0);
    let t = 0;
    while (runner.busy && t < limit) {
      runner.step(DT);
      ctx.actor.step(DT);
      scene.update(DT, motor);
      effects.update(DT, scene.bounds());
      t += DT;
      const v = violation();
      if (v) throw new Error(`${name}: ${v}`);
    }
    return t;
  };
  return { scene, motor, ctx, run };
}

describe("jade material: one sampling decides everything", () => {
  it("the same seed and branch always give the same stone", () => {
    for (const id of RESULT_IDS) {
      const a = createStone(4242, id);
      const b = createStone(4242, id);
      expect(appraise(a)).toEqual(appraise(b));
      for (const [u, v] of [[0, 0], [0.4, -0.3], [-0.6, 0.2]]) {
        expect(interiorAt(a, u, v)).toEqual(interiorAt(b, u, v));
      }
    }
  });

  it("every branch lists recipes that exist, and dud/cracked branches never get premium products", () => {
    for (const id of RESULT_IDS) {
      const def = RESULTS[id];
      expect(def.recipes.length).toBeGreaterThan(0);
      for (const r of def.recipes) {
        expect(RECIPES[r]).toBeDefined();
        if (def.tier === "common") expect(RECIPES[r].premium).toBe(false);
      }
    }
    // 每个配方至少被一个分支用到。
    const used = new Set(RESULT_IDS.flatMap((id) => RESULTS[id].recipes));
    for (const r of RECIPE_IDS) expect(used.has(r)).toBe(true);
  });

  it("appraisal ranks a plain dud below imperial green on average", () => {
    const mean = (id: ResultId): number => {
      let sum = 0;
      for (let s = 1; s <= 24; s += 1) sum += appraise(createStone(s * 7919, id)).optimism;
      return sum / 24;
    };
    expect(mean("dud_plain")).toBeLessThan(mean("imperial_round") - 0.3);
  });

  it("window reads follow the interior: imperial reads green, a dud never does", () => {
    let green = 0;
    let dudGreen = 0;
    for (let s = 1; s <= 24; s += 1) {
      const deep = { u: 0.2, v: -0.2, radius: 0.28, depth: 0.25 };
      if (readWindow(createStone(s * 104729, "imperial_round"), deep).verdict === "green") green += 1;
      if (readWindow(createStone(s * 104729, "dud_plain"), deep).verdict === "green") dudGreen += 1;
    }
    expect(green).toBeGreaterThan(18);
    expect(dudGreen).toBe(0);
  });

  it("cutting a stone outline conserves its area", () => {
    const stone = createStone(99, "imperial_round");
    const outline: Polygon = stone.shape.outline;
    for (const [ax, nx, ny] of [[0, 1, 0], [3, 0.9, 0.3], [-4, 0.6, -0.8]]) {
      const n = Math.hypot(nx, ny);
      const split = splitPolygon(outline, { x: ax, y: -8 }, { x: nx / n, y: ny / n });
      expect(Math.abs(area(split.front)) + Math.abs(area(split.back))).toBeCloseTo(Math.abs(area(outline)), 6);
      expect(split.cut).not.toBeNull();
    }
  });
});

/** 给已有世界造一个“跑完一个动作”的函数（打断测试用）。 */
function makeShopRunner(scene: StallScene, ctx: StallContext) {
  const runner = new ActionRunner();
  return (name: string, script: Script, limit = 120): number => {
    runner.play(name, script, 0);
    let t = 0;
    while (runner.busy && t < limit) {
      runner.step(DT);
      ctx.motor.step(DT);
      scene.update(DT, ctx.motor);
      ctx.effects.update(DT, scene.bounds());
      t += DT;
    }
    return t;
  };
}

/** 每个配方都找一个会出它的分支，切开后强制这个配方，整单做完。 */
function recipeCases(): Array<[RecipeId, ResultId]> {
  return RECIPE_IDS.map((r) => [r, RESULT_IDS.find((id) => RESULTS[id].recipes.includes(r)) as ResultId]);
}

describe("business actions run headless with the real motor and props", () => {
  it("sprays from the green tip toward the ground window and the finished bangle", () => {
    const { scene, ctx, run } = makeShop("deep_oldmine");
    const bottle = scene.props.spray;
    const spray = ctx.effects.spray.bind(ctx.effects);
    let bursts = 0;
    ctx.effects.spray = (at, dir, count) => {
      spray(at, dir, count);
      if (!bottle.held) return; // 磨头和切割机也会溅出水珠。
      const stone = scene.stone!;
      const target = scene.work.product?.point("center") ?? stone.toWorld(stone.windows[0]!.at);
      // 独立核对原图上的绿色喷嘴，防止贴图和出水点一起翻反。
      expect(at).toEqual(bottle.toWorld({ x: 178, y: 54 }));
      expect(at.x).toBeGreaterThan(bottle.pos.x);
      expect(Math.cos(dir)).toBeGreaterThan(0.95);
      const flight = (target.x - at.x) / (70 * Math.cos(dir));
      expect(flight).toBeGreaterThan(0);
      expect(flight).toBeLessThan(0.3);
      const landingY = at.y + 70 * Math.sin(dir) * flight + 0.5 * 160 * flight ** 2;
      expect(Math.abs(landingY - target.y)).toBeLessThan(1.6);
      bursts++;
    };
    run("grindWindow", grindWindow(ctx));
    expect(bursts).toBe(2);
    run("cutStone", cutStone(ctx));
    scene.work.recipe = "rcp_bangle_deep_round";
    for (const stage of RECIPES.rcp_bangle_deep_round.stages) {
      run("craftStep", craftStep(ctx));
      if (stage === "wash_clean") break;
    }
    expect(bursts).toBe(5);
    expect(bottle.resting).toBe(true);
    expect(bottle.angle).toBeCloseTo(0);
  });

  it.each(recipeCases())("%s (from %s): cut, craft every stage, show, restock", { timeout: 20_000 }, (recipe, result) => {
    const shop = makeShop(result);
    const { scene, ctx, run } = shop;

    run("cutStone", cutStone(ctx));
    expect(scene.work.stage).toBe("cut");
    expect(scene.props.cutter.stowed).toBe(true);

    scene.work.recipe = recipe;
    const stages = RECIPES[recipe].stages;
    for (let i = 0; i < stages.length; i += 1) {
      const t = run("craftStep", craftStep(ctx), 90);
      expect(t, `${stages[i]} should finish`).toBeLessThan(90);
      expect(scene.work.stageIndex).toBe(i + 1);
    }
    expect(scene.work.stage).toBe("shown");

    const def = RECIPES[recipe];
    if (def.product) {
      const product = scene.work.product ?? scene.stone;
      expect(product, "something is on show").toBeTruthy();
      // 成品摆在托盘上（托盘在台面上）。
      expect(product?.seated?.on).toBe(scene.props.tray);
      expect(scene.props.tray.stowed).toBe(false);
      // 取料的配方：原料上留下成品形状的洞。
      const carves = def.stages.some((s) => ["core_bangle", "contour_cut", "round_cabochon", "carve_rough"].includes(s));
      if (carves) {
        const sources = scene.pieces.filter((p) => !p.gone && p.holes.length > 0);
        expect(sources.length).toBe(1);
      }
    } else {
      // 废料 / 裂料：桌面清空。
      expect(scene.pieces.filter((p) => !p.gone).length).toBe(0);
    }

    run("restock", restock(ctx));
    const left = scene.pieces.filter((p) => !p.gone);
    expect(left.length).toBe(1);
    expect(left[0].form).toBe("raw");
    expect(scene.work.stage).toBe("raw");
    expect(scene.props.tray.stowed).toBe(true);
    // 托盘握点复原（展示时挪到了中心）。
    expect(scene.props.tray.grip).toEqual({ x: 0, y: 0 });
  });

  it("the cutter comes out from behind the tablecloth and goes back behind it: it never changes layer while overlapping the table", () => {
    const { scene, ctx, motor } = makeShop("imperial_round", 7);
    const cutter = scene.props.cutter;
    const runner = new ActionRunner();
    let prevOver = scene.handOver.R;
    let prevHolder = cutter.holder;
    let switches = 0;
    let grabs = 0;
    runner.play("cutStone", cutStone(ctx), 0);
    let t = 0;
    while (runner.busy && t < 90) {
      runner.step(DT);
      motor.step(DT);
      scene.update(DT, motor);
      ctx.effects.update(DT, scene.bounds());
      t += DT;
      if (cutter.holder?.side === "R" && prevHolder === null && cutter.stowed) {
        grabs += 1;
        expect(scene.handOver.R, "reached under the table for the stowed machine").toBe(false);
      }
      if (cutter.holder?.side === "R" && scene.handOver.R !== prevOver) {
        switches += 1;
        const b = cutter.worldBox();
        const overlapsTable = b.x1 > LAYOUT.spanX[0] && b.x0 < LAYOUT.spanX[1];
        expect(!overlapsTable || b.y1 < LAYOUT.backEdgeY + 3, `layer switched with the machine bottom at ${b.y1.toFixed(1)}`).toBe(true);
      }
      prevOver = scene.handOver.R;
      prevHolder = cutter.holder;
    }
    expect(grabs).toBe(1);
    // 掏出来换到桌前一次，收回去换到桌后一次。
    expect(switches).toBeGreaterThanOrEqual(2);
    expect(cutter.stowed).toBe(true);
  }, 30_000);

  it("a cut interrupted right after the split is tidied up before crafting (parts out of the cutter, cutter stowed)", () => {
    for (const cancelAt of [23, 30]) {
      const { scene, ctx, motor } = makeShop("imperial_round", 5);
      const runner = new ActionRunner();
      const effects = ctx.effects;
      let t = 0;
      runner.play("cutStone", cutStone(ctx), 0);
      while (runner.busy && t < cancelAt) {
        runner.step(DT);
        motor.step(DT);
        scene.update(DT, motor);
        effects.update(DT, scene.bounds());
        t += DT;
      }
      expect(scene.work.stage, "the split happened before the interruption").toBe("cut");
      runner.cancel();
      makeShopRunner(scene, ctx)("craftStep", craftStep(ctx), 90);
      expect(scene.props.cutter.stowed).toBe(true);
      expect(scene.pieces.some((p) => !p.gone && p.seated?.on === scene.props.cutter)).toBe(false);
      expect(scene.work.stageIndex).toBe(1);
    }
  }, 30_000);

  it("the scheduler always has a next step and a full order ends back at a raw stone", () => {
    for (const result of ["imperial_round", "dud_plain", "cracked_mixed", "white_mist_jade"] as const) {
      const shop = makeShop(result, 23);
      const { scene, ctx, run } = shop;
      const seen: string[] = [];
      let guard = 0;
      let restocked = false;
      while (!restocked && guard < 40) {
        guard += 1;
        const step = nextBusinessStep(ctx, Number.POSITIVE_INFINITY);
        expect(step, `${result} at ${scene.work.stage}`).not.toBeNull();
        if (!step) break;
        seen.push(step);
        run(step, businessScript(ctx, step));
        if (step === "restock") restocked = true;
      }
      expect(restocked, `${result}: ${seen.join(" → ")}`).toBe(true);
      expect(seen[0]).toBe("inspectStone");
      expect(seen).toContain("cutStone");
      expect(scene.work.stage).toBe("raw");
    }
  }, 60_000);

  it("the shown product rides the tray: lifting the tray to show it or jolting the table never leaves it behind or unturned", () => {
    const { scene, ctx } = makeShop("imperial_round", 17);
    const tray = scene.props.tray;
    const tick = (): void => {
      ctx.actor.step(DT);
      scene.update(DT, ctx.motor);
      ctx.effects.update(DT, scene.bounds());
    };
    const watch = (name: string, script: Script, each: () => void): void => {
      const runner = new ActionRunner();
      runner.play(name, script, 0);
      for (let t = 0; runner.busy && t < 120; t += DT) {
        runner.step(DT);
        tick();
        each();
      }
    };
    /** 托盘上那件（没被拿着的）离座位多远、转角和托盘的倾斜差多少。 */
    const gap = (): { off: number; turn: number } | null => {
      const p = scene.pieces.find((q) => !q.gone && !q.held && q.seated?.on === tray);
      if (!p) return null;
      const base = p.toWorld({ x: 0, y: 0 });
      const seat = tray.point("seat");
      return { off: Math.hypot(base.x - seat.x, base.y - seat.y), turn: Math.abs(p.tilt - tray.tilt) };
    };

    // 1) 加工到最后一步展示：老板单手把托盘端起来给人看（托盘一下子举得很快），成品一直坐在座位上。
    watch("cutStone", cutStone(ctx), () => undefined);
    scene.work.recipe = "rcp_cabochon_imperial";
    let lifted = 0;
    let worst = 0;
    for (let i = 0; i < RECIPES.rcp_cabochon_imperial.stages.length; i += 1) {
      watch(`craft-${i}`, craftStep(ctx), () => {
        const g = gap();
        if (!g || !tray.held) return;
        lifted += 1;
        worst = Math.max(worst, g.off);
      });
    }
    expect(scene.work.stage).toBe("shown");
    expect(lifted, "the tray was lifted with the product on it").toBeGreaterThan(60);
    expect(worst, "product off its seat while the tray is lifted").toBeLessThan(0.05);

    // 2) 桌子被震：托盘跳起来、转起来，成品跟着一起跳、一起转。
    for (let t = 0; t < 1; t += DT) tick();
    const home = { ...tray.pos };
    scene.jolt(LAYOUT.trayShow.x + 40, 1.4);
    let trayMoved = 0;
    let trayTurned = 0;
    let off = 0;
    let turn = 0;
    for (let t = 0; t < 2.5; t += DT) {
      tick();
      const g = gap();
      expect(g, "the product stays seated on the tray").not.toBeNull();
      trayMoved = Math.max(trayMoved, Math.hypot(tray.pos.x - home.x, tray.pos.y - home.y));
      trayTurned = Math.max(trayTurned, Math.abs(tray.tilt));
      off = Math.max(off, g!.off);
      turn = Math.max(turn, g!.turn);
    }
    expect(trayMoved, "the jolt moved the tray").toBeGreaterThan(1);
    expect(trayTurned, "the jolt turned the tray").toBeGreaterThan(0.05);
    expect(off, "product off its seat while the tray bounces").toBeLessThan(0.05);
    expect(turn, "product turned differently from the tray").toBeLessThan(0.01);
  }, 60_000);

  it("stowing cutter, tray/product, and scrap under the table never flashes in front of the tablecloth", () => {
    const checkNoFlash = (scene: StallScene, ctx: StallContext, name: string, script: Script): void => {
      const runner = new ActionRunner();
      runner.play(name, script, 0);
      let t = 0;
      while (runner.busy && t < 120) {
        runner.step(DT);
        ctx.motor.step(DT);
        scene.update(DT, ctx.motor);
        ctx.effects.update(DT, scene.bounds());
        t += DT;
        for (const p of scene.allProps()) {
          const flashed = !p.holder && !p.stowed && !p.gone && p.rest.y > LAYOUT.frontEdgeY;
          expect(flashed, `${name} t=${t.toFixed(2)} prop=${p.spec.id}`).toBe(false);
        }
      }
    };

    // 1) 切石（含收切石机）+ 加工至展示 + 收摊换料（收托盘成品及剩余半块料）
    const shop1 = makeShop("imperial_round", 17);
    checkNoFlash(shop1.scene, shop1.ctx, "cutStone", cutStone(shop1.ctx));
    shop1.scene.work.recipe = "rcp_cabochon_imperial";
    for (let i = 0; i < RECIPES.rcp_cabochon_imperial.stages.length; i += 1) {
      checkNoFlash(shop1.scene, shop1.ctx, `craft-${i}`, craftStep(shop1.ctx));
    }
    expect(shop1.scene.work.stage).toBe("shown");
    checkNoFlash(shop1.scene, shop1.ctx, "restock", restock(shop1.ctx));

    // 2) 废石清扫入桌下料筐（sweepStall）
    const shop2 = makeShop("dud_plain", 19);
    checkNoFlash(shop2.scene, shop2.ctx, "dudCut", cutStone(shop2.ctx));
    checkNoFlash(shop2.scene, shop2.ctx, "sweepStall", craftStep(shop2.ctx));
    expect(shop2.scene.work.stage).toBe("shown");
  }, 60_000);
});
