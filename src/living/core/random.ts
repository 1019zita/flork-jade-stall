/**
 * 可复现随机数与平滑噪声。行为调度、眨眼间隔、视线漂移和手绘线抖动都从这里取值，
 * 固定种子即可在测试里逐帧复现同一段“即兴表演”。
 */

export class Rng {
  private state: number;

  constructor(seed = 0x9e3779b9) {
    this.state = seed >>> 0;
  }

  /** mulberry32：[0, 1) 均匀分布。 */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length) % items.length];
  }

  /** 按权重抽取；全部权重为 0 时返回 null。 */
  weighted<T>(items: readonly T[], weight: (item: T) => number): T | null {
    let total = 0;
    for (const item of items) total += Math.max(0, weight(item));
    if (total <= 0) return null;
    let roll = this.next() * total;
    for (const item of items) {
      roll -= Math.max(0, weight(item));
      if (roll <= 0) return item;
    }
    return items[items.length - 1];
  }
}

function hash1(i: number, seed: number): number {
  let h = Math.imul(i ^ seed, 0x27d4eb2d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x165667b1);
  h ^= h >>> 13;
  return ((h >>> 0) / 4294967296) * 2 - 1;
}

function hash2(ix: number, iy: number, seed: number): number {
  return hash1(ix * 73856093 ^ Math.imul(iy, 19349663), seed);
}

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** 一维值噪声，输出约在 [-1, 1]，处处平滑。 */
export function noise1(t: number, seed = 1): number {
  const i = Math.floor(t);
  const f = t - i;
  const a = hash1(i, seed);
  const b = hash1(i + 1, seed);
  return a + (b - a) * fade(f);
}

/** 二维值噪声，输出约在 [-1, 1]。 */
export function noise2(x: number, y: number, seed = 1): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fy;
}
