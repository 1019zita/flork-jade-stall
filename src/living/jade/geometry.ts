import { sub, type Vec2 } from "../core/math";

export type Polygon = Vec2[];

/** 多边形面积（带符号的绝对值）。 */
export function area(poly: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

export function centroid(poly: readonly Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  let a = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const c = p.x * q.y - q.x * p.y;
    a += c;
    x += (p.x + q.x) * c;
    y += (p.y + q.y) * c;
  }
  if (Math.abs(a) < 1e-9) {
    const n = Math.max(1, poly.length);
    return { x: poly.reduce((s, p) => s + p.x, 0) / n, y: poly.reduce((s, p) => s + p.y, 0) / n };
  }
  return { x: x / (3 * a), y: y / (3 * a) };
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function bounds(poly: readonly Vec2[]): Box {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of poly) {
    b.x0 = Math.min(b.x0, p.x);
    b.y0 = Math.min(b.y0, p.y);
    b.x1 = Math.max(b.x1, p.x);
    b.y1 = Math.max(b.y1, p.y);
  }
  return b;
}

/**
 * 半平面裁剪：保留 `dot(p - a, n) >= 0` 的部分（Sutherland–Hodgman）。
 * 切石只是“用一条直线裁两次”：同一块料的两半在几何上严丝合缝。
 */
export function clipHalfPlane(poly: readonly Vec2[], a: Vec2, n: Vec2): Polygon {
  const out: Polygon = [];
  const side = (p: Vec2): number => (p.x - a.x) * n.x + (p.y - a.y) * n.y;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const sp = side(p);
    const sq = side(q);
    if (sp >= 0) out.push({ ...p });
    if ((sp >= 0) !== (sq >= 0)) {
      const t = sp / (sp - sq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return out;
}

export interface Split {
  /** 法向 n 一侧（dot(p - a, n) ≥ 0）。 */
  front: Polygon;
  back: Polygon;
  /** 切口线段（落在原轮廓上的两个交点）。 */
  cut: [Vec2, Vec2] | null;
}

/** 用过点 `a`、法向 `n` 的直线把多边形一分为二。 */
export function splitPolygon(poly: readonly Vec2[], a: Vec2, n: Vec2): Split {
  const front = clipHalfPlane(poly, a, n);
  const back = clipHalfPlane(poly, a, { x: -n.x, y: -n.y });
  const hits: Vec2[] = [];
  const side = (p: Vec2): number => (p.x - a.x) * n.x + (p.y - a.y) * n.y;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const sp = side(p);
    const sq = side(q);
    if ((sp >= 0) !== (sq >= 0)) {
      const t = sp / (sp - sq);
      hits.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  let cut: [Vec2, Vec2] | null = null;
  if (hits.length >= 2) {
    // 取沿切线方向相距最远的两个交点（凹轮廓可能有多于两个交点）。
    const d = { x: -n.y, y: n.x };
    hits.sort((p, q) => p.x * d.x + p.y * d.y - (q.x * d.x + q.y * d.y));
    cut = [hits[0], hits[hits.length - 1]];
  }
  return { front, back, cut };
}

/** 绕质心缩放（近似内缩：用于切面上的“皮壳一圈”）。 */
export function scaleAbout(poly: readonly Vec2[], c: Vec2, kx: number, ky = kx): Polygon {
  return poly.map((p) => ({ x: c.x + (p.x - c.x) * kx, y: c.y + (p.y - c.y) * ky }));
}

/** 到多边形边界的最近距离。 */
export function distanceToEdge(p: Vec2, poly: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ab = sub(b, a);
    const len2 = ab.x * ab.x + ab.y * ab.y;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / len2)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + ab.x * t), p.y - (a.y + ab.y * t)));
  }
  return best;
}

/** 椭圆 / 超椭圆（局部坐标，中心为原点）。 */
export function superellipse(rx: number, ry: number, n = 2, points = 36, phase = 0): Polygon {
  const out: Polygon = [];
  for (let i = 0; i < points; i += 1) {
    const t = phase + (i / points) * Math.PI * 2;
    const c = Math.cos(t);
    const s = Math.sin(t);
    out.push({ x: Math.sign(c) * Math.abs(c) ** (2 / n) * rx, y: Math.sign(s) * Math.abs(s) ** (2 / n) * ry });
  }
  return out;
}

export const translate = (poly: readonly Vec2[], d: Vec2): Polygon => poly.map((p) => ({ x: p.x + d.x, y: p.y + d.y }));

/**
 * 画路径：软顶点用二次曲线过相邻边中点（圆润的手绘轮廓），硬顶点直接折线（切口、棱角）。
 */
export function tracePath(ctx: CanvasRenderingContext2D | Path2D, pts: readonly Vec2[], hard?: (i: number) => boolean): void {
  const n = pts.length;
  if (n < 3) return;
  const isHard = hard ?? ((): boolean => false);
  const mid = (i: number): Vec2 => {
    const a = pts[i % n];
    const b = pts[(i + 1) % n];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  if (isHard(0)) ctx.moveTo(pts[0].x, pts[0].y);
  else {
    const m = mid(n - 1);
    ctx.moveTo(m.x, m.y);
  }
  for (let k = 0; k <= n; k += 1) {
    const i = k % n;
    if (k === 0 && isHard(0)) continue;
    if (k === n && !isHard(0)) {
      // 回到起点（软起点的中点）。
      const m = mid(n - 1);
      if (isHard(n - 1)) ctx.lineTo(m.x, m.y);
      break;
    }
    if (isHard(i)) ctx.lineTo(pts[i].x, pts[i].y);
    else {
      const m = mid(i);
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, m.x, m.y);
    }
  }
  ctx.closePath();
}

/** 点到直线的有向距离（直线过 a、法向 n 单位化）。 */
export function signedDistance(p: Vec2, a: Vec2, n: Vec2): number {
  return (p.x - a.x) * n.x + (p.y - a.y) * n.y;
}

