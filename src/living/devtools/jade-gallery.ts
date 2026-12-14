/**
 * 玉料图鉴：13 个切石分支 × 各加工阶段，全部来自同一套参数化模型。
 * 地址：`?jade`（可选 `&from=0&count=5` 分页、`&seed=3` 换一批石头、`&zoom=4`）。
 * 控制台里的“这块料长这样”卡片也用这里的 {@link sampleBranch}。
 */
import { RECIPES, RESULTS, RESULT_IDS, TIER_VALUE, type RecipeId, type ResultId } from "../jade/catalog";
import { JadePainter } from "../jade/jade-painter";
import { createStone } from "../jade/material";
import { JadePiece } from "../jade/piece";
import { DEFAULT_INK } from "../render/character-painter";

const COLS = ["原石", "背面·打灯", "擦窗", "切开", "成品", "成品 2"] as const;
/** 一格的大小（世界单位）；样张里每块料的底部中心放在格子的 {@link CELL_BASE}。 */
export const CELL = { w: 50, h: 40 } as const;
export const CELL_BASE = { x: CELL.w / 2, y: CELL.h - 7 } as const;
const LABEL_W = 30;

export interface BranchCell {
  label: string;
  pieces: JadePiece[];
  /** 成品格：对应的配方。 */
  recipe?: RecipeId;
}

export interface BranchSample {
  /** 原石、背面打灯、擦窗、切开。 */
  stages: BranchCell[];
  /** 每道配方的成品（废料配方是一堆碎屑）。 */
  products: BranchCell[];
}

/** 一个结果分支的样张：同一块料从原石到每种成品，格子坐标见 {@link CELL}。 */
export function sampleBranch(id: ResultId, seed = 1): BranchSample {
  const def = RESULTS[id];
  const stone = createStone(seed * 7919 + RESULT_IDS.indexOf(id) * 104729 + TIER_VALUE[def.tier], id);
  const base = CELL_BASE;
  const { width: w, height: h } = stone.shape;

  const raw = JadePiece.raw(stone, { ...base });

  const back = JadePiece.raw(stone, { ...base });
  back.back = true;
  back.glow.reset(1);

  // 擦窗：浅窗 + 深窗，喷了水。
  const win = JadePiece.raw(stone, { ...base });
  win.addWindow({ x: w * 0.12, y: -h * 0.62 }, Math.min(w, h) * 0.26, 3).open = 1;
  const deep = win.addWindow({ x: -w * 0.24, y: -h * 0.36 }, Math.min(w, h) * 0.2, 7);
  deep.open = 1;
  deep.depth = 0.3;
  win.wet.reset(0.8);

  // 切开：两半转正露出切面（互为镜像）。成品各自从一份新切开的料上取，互不影响。
  const halves = (): [JadePiece, JadePiece] => {
    const whole = JadePiece.raw(stone, { ...base });
    const [left, right] = whole.split({ x: 0.6, y: -h / 2 }, { x: -1, y: 0.06 });
    left.teleport({ x: base.x - 15, y: base.y });
    right.teleport({ x: base.x + 15, y: base.y });
    left.turn.reset(1);
    right.turn.reset(1);
    return [left, right];
  };

  const products = def.recipes.map((rid): BranchCell => {
    const recipe = RECIPES[rid];
    if (!recipe.product) {
      // 废料：只剩碎屑。
      const chips = Array.from({ length: 5 }, (_, i) =>
        JadePiece.chip(stone, { x: base.x - 10 + i * 5, y: base.y - (i % 2) * 3 }, 2.2 + (i % 3) * 0.6, i + 1),
      );
      return { label: recipe.name, pieces: chips, recipe: rid };
    }
    const [left] = halves();
    const product = left.carveProduct(recipe.product);
    product.teleport(base);
    const P = product.product!;
    P.frosted = 0;
    P.carve = 1;
    P.drilled = 1;
    P.cord = 1;
    P.setting = 1;
    P.stand = 1;
    product.polish = 1;
    return { label: recipe.name, pieces: [product], recipe: rid };
  });

  return {
    stages: [
      { label: "原石", pieces: [raw] },
      { label: "打灯", pieces: [back] },
      { label: "擦窗", pieces: [win] },
      { label: "切开", pieces: halves() },
    ],
    products,
  };
}

/** 不带线条抖动的玉料画家（样张是静态的）。 */
export function stillJadePainter(): JadePainter {
  return new JadePainter(() => ({ ...DEFAULT_INK, boil: 0 }));
}

export function mountJadeGallery(host: HTMLElement): void {
  const params = new URLSearchParams(location.search);
  const from = Number(params.get("from") ?? "0");
  const count = Number(params.get("count") ?? String(RESULT_IDS.length));
  const seed = Number(params.get("seed") ?? "1");
  const only = params.get("only") as ResultId | null;
  const ids = only && only in RESULTS ? [only] : RESULT_IDS.slice(from, from + count);
  const zoom = Number(params.get("zoom") ?? "0");
  // `&cols=3-5`：只看某几列（放大检查细节时用）。
  const [c0, c1] = (params.get("cols") ?? `0-${COLS.length - 1}`).split("-").map(Number);
  const shown = (col: number): boolean => col >= c0 && col <= c1;
  const colX = (col: number): number => LABEL_W + (col - c0) * CELL.w;
  const worldW = LABEL_W + (c1 - c0 + 1) * CELL.w;
  const worldH = 8 + ids.length * CELL.h;
  const scale = zoom > 0 ? zoom : Math.min(4, (window.innerWidth - 16) / worldW, (window.innerHeight - 8) / worldH);
  const dpr = window.devicePixelRatio || 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(worldW * scale * dpr);
  canvas.height = Math.round(worldH * scale * dpr);
  canvas.style.width = `${worldW * scale}px`;
  canvas.style.height = `${worldH * scale}px`;
  canvas.style.background = "#fbfaf6";
  host.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const painter = stillJadePainter();
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  ctx.font = "3px sans-serif";
  ctx.fillStyle = "#555";
  COLS.forEach((c, i) => {
    if (shown(i)) ctx.fillText(c, colX(i) + 2, 5);
  });

  ids.forEach((id, row) => {
    const def = RESULTS[id];
    const sample = sampleBranch(id, seed);
    const y0 = 8 + row * CELL.h;
    ctx.fillStyle = "#222";
    ctx.font = "3.2px sans-serif";
    ctx.fillText(def.name, 1, y0 + 12);
    ctx.font = "2.6px sans-serif";
    ctx.fillStyle = "#777";
    ctx.fillText(`${def.tier} · ${def.skin.name}`, 1, y0 + 16);
    ctx.fillText(id, 1, y0 + 20);

    const cells = [...sample.stages, ...sample.products.slice(0, 2)];
    cells.forEach((cell, col) => {
      if (!shown(col)) return;
      ctx.save();
      ctx.translate(colX(col), y0);
      for (const piece of cell.pieces) painter.draw(ctx, piece, 0);
      if (cell.recipe) {
        ctx.fillStyle = "#777";
        ctx.font = "2.6px sans-serif";
        ctx.fillText(cell.label, CELL_BASE.x - 12, CELL_BASE.y + 5);
      }
      ctx.restore();
    });
  });
}
