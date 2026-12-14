/**
 * 参数化玉料模型：一块原石的“真相”在买进时抽样一次，之后所有表现都由它推出。
 *
 * - 看石：皮壳线索（松花、蟒带、皮裂）与打灯透光色都来自同一块料；
 * - 磨石：窗口里看到的是玉肉函数在窗口位置的取值（可能只看到雾、看到裂，甚至看走眼）；
 * - 切石：切面就是玉肉函数在截面上的取值；
 * - 加工：成品的颜色、种水、花纹仍然是这块料。
 *
 * 这与旧仓库 J1 的“单次抽样不变式”同源：动画、发料与结果不可能互相矛盾。
 */
import { clamp, smoothstep, type Vec2 } from "../core/math";
import { Rng, noise1, noise2 } from "../core/random";
import {
  RECIPES,
  RESULTS,
  RESULT_IDS,
  type RecipeDef,
  type ResultDef,
  type ResultId,
  type RGB,
  type Span,
  type StoneShapeKind,
  type VeinPattern,
} from "./catalog";

// ---------------------------------------------------------------------------
// 颜色小工具
// ---------------------------------------------------------------------------

export function mixRGB(a: RGB, b: RGB, t: number): RGB {
  const k = clamp(t, 0, 1);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

export function rgbString(c: RGB, alpha = 1): string {
  return `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${alpha})`;
}

const lighten = (c: RGB, k: number): RGB => mixRGB(c, [255, 255, 255], k);

/** 颜色有多“绿”（0–1）。 */
export function greenness(c: RGB): number {
  return clamp((c[1] - Math.max(c[0], c[2])) / 90, 0, 1);
}

// ---------------------------------------------------------------------------
// 噪声
// ---------------------------------------------------------------------------

export function fbm(x: number, y: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * noise2(x * freq, y * freq, seed + o * 101);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

/** 细线状的脊（裂、皮纹）：值越接近 1 越在线上。 */
function ridge(x: number, y: number, seed: number): number {
  return 1 - Math.abs(fbm(x, y, seed, 2));
}

// ---------------------------------------------------------------------------
// 原石外形
// ---------------------------------------------------------------------------

export interface StoneShape {
  kind: StoneShapeKind;
  width: number;
  height: number;
  /** 局部坐标：原点在底部中心，y 向下为正（石头在 y < 0 一侧）。 */
  outline: Vec2[];
  /** 是否棱角分明（多边形折线）还是圆润。 */
  angular: boolean;
}

const SHAPES: Record<StoneShapeKind, { w: Span; h: Span; n: number; bump: number; crest: number; points: number }> = {
  round_egg: { w: [22, 25], h: [16, 18.5], n: 2.1, bump: 0.045, crest: 0, points: 40 },
  flat_elongated: { w: [26, 29.5], h: [11.5, 13.5], n: 2.7, bump: 0.05, crest: 0, points: 40 },
  medium_block: { w: [22, 25], h: [17, 19.5], n: 3.6, bump: 0.05, crest: 0, points: 40 },
  angular_crest: { w: [23, 26.5], h: [18.5, 21], n: 2.2, bump: 0.1, crest: 0.16, points: 15 },
};

function makeShape(kind: StoneShapeKind, rng: Rng): StoneShape {
  const spec = SHAPES[kind];
  const width = rng.range(spec.w[0], spec.w[1]);
  const height = rng.range(spec.h[0], spec.h[1]);
  const seed = Math.floor(rng.range(1, 1e6));
  const crestAt = rng.range(-2.3, -1.2); // 冠峰在左上到正上之间
  const outline: Vec2[] = [];
  for (let i = 0; i < spec.points; i += 1) {
    const t = (i / spec.points) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    let x = Math.sign(c) * Math.abs(c) ** (2 / spec.n) * (width / 2);
    let y = Math.sign(s) * Math.abs(s) ** (2 / spec.n) * (height / 2);
    let k = 1 + spec.bump * noise1(t * 2.2, seed) + spec.bump * 0.6 * noise1(t * 5.1, seed + 7);
    if (spec.crest > 0) {
      const d = Math.atan2(Math.sin(t - crestAt), Math.cos(t - crestAt));
      k += spec.crest * Math.exp(-d * d * 4);
    }
    x *= k;
    y *= k;
    // 底部压平：石头稳稳放在桌上。
    outline.push({ x, y: Math.min(y - height / 2, 0) });
  }
  return { kind, width, height, outline, angular: kind === "angular_crest" };
}

// ---------------------------------------------------------------------------
// 抽样后的参数
// ---------------------------------------------------------------------------

export interface SkinParams {
  name: string;
  base: RGB;
  dark: RGB;
  light: RGB;
  thickness: number;
  sand: number;
  songhua: number;
  mangdai: number;
  cracks: number;
  bandAngle: number;
  bandOffset: number;
  songhuaThreshold: number;
  crackThreshold: number;
}

export interface InteriorParams {
  base: RGB;
  vein: RGB;
  veinDark: RGB;
  pattern: VeinPattern;
  coverage: number;
  translucency: number;
  mist: { color: RGB; thickness: number } | null;
  accent: { color: RGB; coverage: number; half: boolean } | null;
  cracks: number;
  moss: number;
  grain: number;
  flowAngle: number;
  bandAngle: number;
  bandOffset: number;
  /** 由分位数校准出的阈值：保证实际覆盖率等于设计覆盖率。 */
  veinThreshold: number;
  accentThreshold: number;
  mossThreshold: number;
  crackThreshold: number;
}

export interface JadeStone {
  readonly seed: number;
  readonly result: ResultDef;
  readonly shape: StoneShape;
  readonly skin: SkinParams;
  readonly interior: InteriorParams;
  readonly noise: number;
}

const pickSpan = (rng: Rng, span: Span): number => rng.range(span[0], span[1]);

/** 在单位圆里取一组规则采样点（用于校准与读数）。 */
function diskSamples(n: number): Vec2[] {
  const out: Vec2[] = [];
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const u = ((i + 0.5) / n) * 2 - 1;
      const v = ((j + 0.5) / n) * 2 - 1;
      if (u * u + v * v <= 1) out.push({ x: u, y: v });
    }
  }
  return out;
}
const CALIBRATION = diskSamples(26);

function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const i = clamp(Math.floor(q * (sorted.length - 1)), 0, sorted.length - 1);
  return sorted[i];
}

/**
 * 买进一块原石：一次抽样定终身。`forced` 只用于调试与图鉴（相当于旧仓库的 Debug 固定分支）。
 */
export function createStone(seed: number, forced?: ResultId): JadeStone {
  const rng = new Rng(seed);
  const result = forced ? RESULTS[forced] : (rng.weighted(RESULT_IDS, (id) => RESULTS[id].weight) ?? "dud_plain");
  const def = typeof result === "string" ? RESULTS[result] : result;
  const noise = Math.floor(rng.range(1, 1e6));
  const shape = makeShape(def.shape, rng);

  const S = def.skin;
  const skin: SkinParams = {
    name: S.name,
    base: S.base,
    dark: S.dark,
    light: S.light,
    thickness: pickSpan(rng, S.thickness),
    sand: S.sand,
    songhua: pickSpan(rng, S.songhua),
    mangdai: pickSpan(rng, S.mangdai),
    cracks: pickSpan(rng, S.cracks),
    bandAngle: rng.range(-1.2, 1.2),
    bandOffset: rng.range(-0.35, 0.35),
    songhuaThreshold: 0,
    crackThreshold: 2,
  };

  const I = def.interior;
  const interior: InteriorParams = {
    base: I.base,
    vein: I.vein,
    veinDark: I.veinDark,
    pattern: I.pattern,
    coverage: pickSpan(rng, I.coverage),
    translucency: pickSpan(rng, I.translucency),
    mist: I.mist ? { color: I.mist.color, thickness: pickSpan(rng, I.mist.thickness) } : null,
    accent: I.accent ? { color: I.accent.color, coverage: pickSpan(rng, I.accent.coverage), half: I.accent.half ?? false } : null,
    cracks: pickSpan(rng, I.cracks),
    moss: pickSpan(rng, I.moss),
    grain: I.grain,
    flowAngle: rng.range(-0.9, 0.9),
    bandAngle: rng.range(-1, 1),
    bandOffset: rng.range(-0.25, 0.25),
    veinThreshold: 2,
    accentThreshold: 2,
    mossThreshold: 2,
    crackThreshold: 2,
  };

  const stone = { seed, result: def, shape, skin, interior, noise } as JadeStone;
  // 分位数校准：花纹统计各不相同，直接按“前 coverage 比例的点为主色”定阈值。
  interior.veinThreshold = interior.coverage > 0 ? quantile(CALIBRATION.map((p) => veinField(stone, p.x, p.y)), 1 - interior.coverage) : 2;
  if (interior.accent) interior.accentThreshold = quantile(CALIBRATION.map((p) => accentField(stone, p.x, p.y)), 1 - interior.accent.coverage);
  interior.mossThreshold = interior.moss > 0 ? quantile(CALIBRATION.map((p) => mossField(stone, p.x, p.y)), 1 - interior.moss) : 2;
  skin.songhuaThreshold = quantile(CALIBRATION.map((p) => songhuaField(stone, p.x, p.y)), 1 - skin.songhua * 0.35);
  // 裂的“密度”决定裂出现在多大范围里：几乎无裂的好料只有零星一两道，裂料满布。
  interior.crackThreshold = interior.cracks > 0.005 ? quantile(CALIBRATION.map((p) => crackMaskField(stone, p.x, p.y, 37)), 1 - Math.min(1, interior.cracks * 1.15)) : 2;
  skin.crackThreshold = skin.cracks > 0.005 ? quantile(CALIBRATION.map((p) => crackMaskField(stone, p.x, p.y, 1037)), 1 - Math.min(1, skin.cracks * 1.15)) : 2;
  return stone;
}

// ---------------------------------------------------------------------------
// 玉肉
// ---------------------------------------------------------------------------

function veinField(stone: JadeStone, u: number, v: number, radius?: number): number {
  const P = stone.interior;
  const S = stone.noise;
  const r = radius ?? Math.hypot(u, v);
  switch (P.pattern) {
    case "full":
      return fbm(u * 1.5, v * 1.5, S);
    case "flower": {
      const c = Math.cos(P.flowAngle);
      const s = Math.sin(P.flowAngle);
      const x = (u * c + v * s) * 1.1;
      const y = (-u * s + v * c) * 3.2;
      return ridge(x + 3, y - 2, S) ** 2 + 0.25 * fbm(u * 2, v * 2, S + 3);
    }
    case "band": {
      const c = Math.cos(P.bandAngle);
      const s = Math.sin(P.bandAngle);
      return -Math.abs(u * c + v * s - P.bandOffset) + 0.22 * fbm(u * 2.4, v * 2.4, S);
    }
    case "spots":
      return fbm(u * 3.8, v * 3.8, S);
    case "core":
      return -r + 0.32 * fbm(u * 1.8, v * 1.8, S);
    case "none":
      return -10;
  }
}

function accentField(stone: JadeStone, u: number, v: number): number {
  const A = stone.interior.accent;
  if (!A) return -10;
  const n = fbm(u * 2.2 + 11, v * 2.2 - 5, stone.noise + 41);
  // 巧色：按左右分区，分界线略带起伏。
  return A.half ? -u + 0.3 * n : n;
}

function mossField(stone: JadeStone, u: number, v: number): number {
  return fbm(u * 3 - 4, v * 3 + 9, stone.noise + 77);
}

/** 裂可以出现的区域（低频场，按分位数阈值截取）。 */
function crackMaskField(stone: JadeStone, u: number, v: number, salt: number): number {
  return fbm(u * 1.4 + 5, v * 1.4 - 2, stone.noise + salt);
}

function crackLine(stone: JadeStone, u: number, v: number, density: number, threshold: number, salt: number): number {
  if (threshold > 1.5) return 0;
  const mask = smoothstep(threshold - 0.04, threshold + 0.06, crackMaskField(stone, u, v, salt));
  if (mask <= 0) return 0;
  const k = 1.6 + density * 2.4;
  const line = ridge(u * k, v * k, stone.noise + salt - 6);
  return mask * smoothstep(1 - 0.035 * (0.5 + density), 1 - 0.008, line);
}

export interface JadeSample {
  rgb: RGB;
  vein: number;
  accent: number;
  moss: number;
  crack: number;
  mist: number;
}

const MOSS: RGB = [44, 56, 44];
const CRACK: RGB = [62, 58, 50];

/**
 * 玉肉在截面归一化坐标 (u, v)（单位圆内，0 为中心、1 为贴皮处）的样子。
 * 所有切面、窗口、成品都只调用这一个函数。
 *
 * `radius` 是该点离石心的“深度半径”：切面上就是 hypot(u, v)；
 * 开窗时看到的是皮下浅层，深度半径接近 1（雾层最厚、内核色最弱）——窗口会“骗人”，正是赌石的戏剧性。
 */
export function interiorAt(stone: JadeStone, u: number, v: number, options: { mist?: boolean; radius?: number } = {}): JadeSample {
  const P = stone.interior;
  const S = stone.noise;
  const r = Math.min(1.25, options.radius ?? Math.hypot(u, v));

  const vein = P.coverage > 0 ? smoothstep(P.veinThreshold - 0.05, P.veinThreshold + 0.05, veinField(stone, u, v, r)) : 0;
  const shade = 0.5 + 0.5 * fbm(u * 3.1 + 7, v * 3.1 - 3, S + 17);
  let c = mixRGB(P.base, mixRGB(P.vein, P.veinDark, shade), vein);

  let accent = 0;
  if (P.accent) {
    accent = smoothstep(P.accentThreshold - 0.06, P.accentThreshold + 0.06, accentField(stone, u, v));
    c = mixRGB(c, mixRGB(P.accent.color, lighten(P.accent.color, 0.25), shade), accent);
  }

  const moss = P.moss > 0 ? smoothstep(P.mossThreshold - 0.04, P.mossThreshold + 0.06, mossField(stone, u, v)) : 0;
  c = mixRGB(c, MOSS, moss * 0.8);

  // 裂：密度越大，越多越粗的细线。
  const crack = crackLine(stone, u, v, P.cracks, P.crackThreshold, 37);
  if (crack > 0) c = mixRGB(c, CRACK, crack * 0.9);

  // 颗粒（干料粗糙）。
  if (P.grain > 0) {
    const g = noise2(u * 38, v * 38, S + 53) * P.grain * 26;
    c = [c[0] + g, c[1] + g, c[2] + g];
  }

  // 种水越好，中心越“润”（偏亮、偏透）。
  c = mixRGB(c, lighten(c, 0.35), P.translucency * 0.5 * Math.max(0, 1 - r));

  let mist = 0;
  if (P.mist && options.mist !== false) {
    mist = smoothstep(1 - P.mist.thickness, 1 - P.mist.thickness * 0.3, r);
    c = mixRGB(c, P.mist.color, mist * 0.88);
  }
  return { rgb: [clamp(c[0], 0, 255), clamp(c[1], 0, 255), clamp(c[2], 0, 255)], vein, accent, moss, crack, mist };
}

// ---------------------------------------------------------------------------
// 皮壳
// ---------------------------------------------------------------------------

function songhuaField(stone: JadeStone, u: number, v: number): number {
  return fbm(u * 3.3 + 2, v * 3.3 - 6, stone.noise + 1009);
}

export interface SkinSample {
  rgb: RGB;
  songhua: number;
  mangdai: number;
  crack: number;
}

const SONGHUA: RGB = [104, 132, 86];

/** 皮壳在外形包围盒归一化坐标 (u, v ∈ [-1, 1]) 处的样子。 */
export function skinAt(stone: JadeStone, u: number, v: number): SkinSample {
  const K = stone.skin;
  const S = stone.noise + 1000;
  const n = fbm(u * 1.8, v * 1.8, S);
  let c = mixRGB(K.base, n > 0 ? K.light : K.dark, Math.min(0.55, Math.abs(n) * 1.1));
  // 砂粒。
  const grit = noise2(u * 24, v * 24, S + 5);
  if (grit > 1 - K.sand * 0.55) c = mixRGB(c, K.dark, 0.55);
  if (grit < -1 + K.sand * 0.3) c = mixRGB(c, K.light, 0.5);

  const songhua = K.songhua > 0.02 ? smoothstep(K.songhuaThreshold - 0.06, K.songhuaThreshold + 0.1, songhuaField(stone, u, v)) : 0;
  c = mixRGB(c, SONGHUA, songhua * 0.6);

  const bc = Math.cos(K.bandAngle);
  const bs = Math.sin(K.bandAngle);
  const d = (u * bs - v * bc - K.bandOffset) / 0.17;
  const mangdai = K.mangdai * Math.exp(-d * d) * (0.75 + 0.25 * fbm(u * 4, v * 4, S + 3));
  c = mixRGB(c, K.light, mangdai * 0.8);

  const crack = crackLine(stone, u, v, K.cracks, K.crackThreshold, 1037);
  if (crack > 0) c = mixRGB(c, [38, 36, 34], crack * 0.85);
  return { rgb: c, songhua, mangdai, crack };
}

// ---------------------------------------------------------------------------
// 读数：看石线索、窗口所见
// ---------------------------------------------------------------------------

export interface Appraisal {
  songhua: number;
  mangdai: number;
  cracks: number;
  /** 打灯透光：颜色与强度。 */
  glow: { rgb: RGB; strength: number };
  /** 老板的乐观程度（−1 很不看好 … 1 很看好）。线索有噪声：会看走眼。 */
  optimism: number;
}

/** 看石：只读皮与透光，不读真相。 */
export function appraise(stone: JadeStone): Appraisal {
  let songhua = 0;
  let mangdai = 0;
  let cracks = 0;
  const samples = diskSamples(14);
  for (const p of samples) {
    const s = skinAt(stone, p.x, p.y);
    songhua += s.songhua;
    mangdai += s.mangdai;
    cracks += s.crack;
  }
  songhua /= samples.length;
  mangdai /= samples.length;
  cracks /= samples.length;

  // 透光：光打进去看到的是皮下浅层的玉肉（有雾就先看到雾）。
  let r = 0;
  let g = 0;
  let b = 0;
  const ring = samples.filter((p) => Math.hypot(p.x, p.y) > 0.45);
  for (const p of ring) {
    const s = interiorAt(stone, p.x * 0.85, p.y * 0.85, { radius: 0.85 });
    r += s.rgb[0];
    g += s.rgb[1];
    b += s.rgb[2];
  }
  const rgb: RGB = [r / ring.length, g / ring.length, b / ring.length];
  const strength = clamp(0.15 + stone.interior.translucency * 0.85 - (stone.interior.mist ? 0.15 : 0), 0, 1);
  const hunch = noise1(stone.noise * 0.001, 9) * 0.25;
  const optimism = clamp(songhua * 2.2 + mangdai * 1.6 - cracks * 6 + (strength - 0.4) * 0.9 + greenness(rgb) * 0.5 + hunch - 0.15, -1, 1);
  return { songhua, mangdai, cracks, glow: { rgb, strength }, optimism };
}

export type WindowVerdict = "green" | "violet" | "yellow" | "icy" | "mist" | "crack" | "dry";

export interface WindowReading {
  green: number;
  vein: number;
  accent: number;
  mist: number;
  crack: number;
  moss: number;
  verdict: WindowVerdict;
}

/** 擦窗：窗口（截面归一化坐标的圆）里看到什么。`depth` 为磨进去的深度（0–1，相对半径）。 */
export function readWindow(stone: JadeStone, window: { u: number; v: number; radius: number; depth: number }): WindowReading {
  let vein = 0;
  let accent = 0;
  let mist = 0;
  let crack = 0;
  let moss = 0;
  let green = 0;
  let n = 0;
  for (const p of diskSamples(9)) {
    const s = interiorAt(stone, window.u + p.x * window.radius, window.v + p.y * window.radius, { radius: 1 - window.depth });
    vein += s.vein;
    accent += s.accent;
    mist += s.mist;
    crack += s.crack;
    moss += s.moss;
    green += greenness(s.rgb);
    n += 1;
  }
  vein /= n;
  accent /= n;
  mist /= n;
  moss /= n;
  green /= n;
  crack /= n;
  const P = stone.interior;
  let verdict: WindowVerdict;
  if (crack > 0.06 || moss > 0.3) verdict = "crack";
  else if (mist > 0.55) verdict = "mist";
  else if (P.accent && accent > 0.3) verdict = P.accent.half ? "yellow" : greenness(P.accent.color) > 0.3 ? "green" : "violet";
  else if (vein > 0.3 && greenness(P.vein) > 0.25) verdict = "green";
  else if (vein > 0.3 && P.vein[2] > P.vein[1]) verdict = "violet";
  else if (P.translucency > 0.8) verdict = "icy";
  else verdict = "dry";
  return { green, vein, accent, mist, crack, moss, verdict };
}

/** 这块料能做什么：按权重从分支允许的配方里选一个。 */
export function chooseRecipe(stone: JadeStone, rng: Rng): RecipeDef {
  const id = rng.weighted(stone.result.recipes, (r) => RECIPES[r].weight) ?? stone.result.recipes[0];
  return RECIPES[id];
}

/** 切开后的“涨 / 垮”：良品以上算涨。 */
export function isWin(stone: JadeStone): boolean {
  return stone.result.tier !== "common";
}

