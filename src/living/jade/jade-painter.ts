/**
 * 玉料与加工工具的绘制：水彩贴图 + 墨线（与角色同一套“线条沸腾”）。
 */
import { clamp, type Vec2 } from "../core/math";
import { noise2 } from "../core/random";
import type { InkStyle } from "../render/character-painter";
import type { Prop } from "../scene/props";
import type { RGB } from "./catalog";
import { bounds, tracePath, type Polygon } from "./geometry";
import { appraise, mixRGB, rgbString, type Appraisal, type JadeStone } from "./material";
import type { Affine, GroundWindow, JadePiece } from "./piece";
import { rasterize, TEX_EXTENT, type TextureKind } from "./texture";

const INK_W = 0.92;
const MARKER = "rgba(28, 96, 58, 0.92)";
/** 画线的浅色衬底：深色料（满绿、墨翠）上也看得清，浅色料上像笔迹的反光。 */
const MARKER_HALO = "rgba(250, 247, 232, 0.85)";

/** 记号笔的一笔：先浅色宽衬底，再深绿细线。 */
function strokeMarker(ctx: CanvasRenderingContext2D, width: number): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = width * 1.9;
  ctx.strokeStyle = MARKER_HALO;
  ctx.stroke();
  ctx.lineWidth = width;
  ctx.strokeStyle = MARKER;
  ctx.stroke();
}

const apply = (m: Affine, p: Vec2): Vec2 => ({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f });

function wobble(points: readonly Vec2[], amp: number, frame: number, salt: number): Vec2[] {
  if (amp <= 0) return points as Vec2[];
  return points.map((p, i) => ({
    x: p.x + noise2(i * 0.37 + frame * 7.13, salt, 11 + salt) * amp,
    y: p.y + noise2(i * 0.37, salt + frame * 5.71, 23 + salt) * amp,
  }));
}

function polyline(ctx: CanvasRenderingContext2D, pts: readonly Vec2[], progress = 1): void {
  if (pts.length < 2 || progress <= 0) return;
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  let left = total * clamp(progress, 0, 1);
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length && left > 0; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d <= left) {
      ctx.lineTo(b.x, b.y);
      left -= d;
    } else {
      const t = left / d;
      ctx.lineTo(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
      left = 0;
    }
  }
}

function irregularCircle(at: Vec2, r: number, seed: number, n = 18): Polygon {
  const out: Polygon = [];
  for (let i = 0; i < n; i += 1) {
    const t = (i / n) * Math.PI * 2;
    const k = 1 + 0.13 * noise2(Math.cos(t) * 1.3 + seed, Math.sin(t) * 1.3, 71) + 0.06 * noise2(t * 3, seed, 73);
    out.push({ x: at.x + Math.cos(t) * r * k, y: at.y + Math.sin(t) * r * k * 0.9 });
  }
  return out;
}

export class JadePainter {
  private readonly textures = new WeakMap<JadeStone, Partial<Record<TextureKind, HTMLCanvasElement>>>();
  private readonly appraisals = new WeakMap<JadeStone, Appraisal>();

  constructor(private readonly style: () => InkStyle) {}

  /** 懒生成贴图（每块石头每种贴图只栅格化一次）。 */
  texture(stone: JadeStone, kind: TextureKind): HTMLCanvasElement {
    let set = this.textures.get(stone);
    if (!set) {
      set = {};
      this.textures.set(stone, set);
    }
    const cached = set[kind];
    if (cached) return cached;
    const raster = rasterize(stone, kind);
    const canvas = document.createElement("canvas");
    canvas.width = raster.size;
    canvas.height = raster.size;
    const g = canvas.getContext("2d");
    if (g) g.putImageData(new ImageData(raster.data, raster.size, raster.size), 0, 0);
    set[kind] = canvas;
    return canvas;
  }

  appraisal(stone: JadeStone): Appraisal {
    let a = this.appraisals.get(stone);
    if (!a) {
      a = appraise(stone);
      this.appraisals.set(stone, a);
    }
    return a;
  }

  private frame(time: number): number {
    return Math.floor(time * this.style().boilFps);
  }

  private ink(ctx: CanvasRenderingContext2D, pts: readonly Vec2[], hard: ((i: number) => boolean) | undefined, width: number, time: number, salt: number, color?: string): void {
    const style = this.style();
    const w = wobble(pts, style.boil * 0.8, this.frame(time), salt);
    ctx.beginPath();
    tracePath(ctx, w, hard);
    ctx.lineWidth = width;
    ctx.lineJoin = "round";
    ctx.strokeStyle = color ?? style.ink;
    ctx.stroke();
  }

  private drawTex(ctx: CanvasRenderingContext2D, tex: HTMLCanvasElement, m: Affine, alpha = 1): void {
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.drawImage(tex, -TEX_EXTENT, -TEX_EXTENT, TEX_EXTENT * 2, TEX_EXTENT * 2);
    ctx.restore();
  }

  /** 静置时的软影子。 */
  shadow(ctx: CanvasRenderingContext2D, base: Vec2, width: number): void {
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = "#1a1a1a";
    ctx.beginPath();
    ctx.ellipse(base.x, base.y + 0.6, width * 0.5, 1.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  draw(ctx: CanvasRenderingContext2D, piece: JadePiece, time: number): void {
    if (piece.gone) return;
    ctx.save();
    ctx.translate(piece.pos.x, piece.pos.y);
    ctx.rotate(piece.angle);
    ctx.scale(piece.fx * piece.squeeze, 1);
    ctx.translate(-piece.grip.x, -piece.grip.y);
    if (piece.form === "product") this.product(ctx, piece, time);
    else {
      const theta = piece.face ? clamp(piece.turn.y, 0, 1) * (Math.PI / 2) : 0;
      if (theta < Math.PI / 2 - 0.02) this.exterior(ctx, piece, time, theta);
      if (piece.face && theta > 0.02) this.face(ctx, piece, time, theta);
    }
    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // 外皮（原石、半块、碎屑）
  // -------------------------------------------------------------------------

  private exterior(ctx: CanvasRenderingContext2D, piece: JadePiece, time: number, theta: number): void {
    ctx.save();
    if (theta > 0 && piece.face) {
      // 绕切口轴转身：外皮沿法向压扁，切面随之转向观众。
      const { e, n, mid } = piece.face;
      const c = Math.cos(theta);
      const m00 = e.x * e.x + c * n.x * n.x;
      const m01 = e.x * e.y + c * n.x * n.y;
      const m11 = e.y * e.y + c * n.y * n.y;
      ctx.transform(m00, m01, m01, m11, mid.x - (m00 * mid.x + m01 * mid.y), mid.y - (m01 * mid.x + m11 * mid.y));
    }
    const hard = (i: number): boolean => piece.hard[i] ?? false;
    const stone = piece.stone;
    const b = bounds(piece.outline);
    ctx.save();
    ctx.beginPath();
    tracePath(ctx, piece.outline, hard);
    ctx.clip();
    this.drawTex(ctx, this.texture(stone, piece.back ? "skinBack" : "skin"), piece.surface);
    // 体积：左上受光、右下背光。
    const g = ctx.createLinearGradient(b.x0, b.y0, b.x1, b.y1);
    g.addColorStop(0, "rgba(255, 255, 255, 0.24)");
    g.addColorStop(0.42, "rgba(255, 255, 255, 0)");
    g.addColorStop(1, "rgba(28, 24, 20, 0.32)");
    ctx.fillStyle = g;
    ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    for (const w of piece.windows) this.window(ctx, piece, w);
    this.wetSheen(ctx, b, piece.wet.y);
    this.glow(ctx, piece, b);
    ctx.restore();

    // 画线与切槽。
    for (const m of piece.marks) {
      if (m.onFace) continue;
      ctx.beginPath();
      polyline(ctx, m.points, m.progress);
      strokeMarker(ctx, 0.55);
    }
    if (piece.cutting && piece.cutting.progress > 0) {
      const { a, b: z, progress } = piece.cutting;
      const end = { x: a.x + (z.x - a.x) * progress, y: a.y + (z.y - a.y) * progress };
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(end.x, end.y);
      ctx.lineCap = "round";
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(240, 236, 226, 0.75)";
      ctx.stroke();
      ctx.lineWidth = 0.5;
      ctx.strokeStyle = this.style().ink;
      ctx.stroke();
    }
    this.ink(ctx, piece.outline, hard, piece.form === "chip" ? INK_W * 0.6 : INK_W, time, 3);
    ctx.restore();
  }

  private window(ctx: CanvasRenderingContext2D, piece: JadePiece, w: GroundWindow): void {
    const r = w.radius * Math.min(1, w.open) ** 0.7;
    if (r < 0.25) return;
    const pts = irregularCircle(w.at, r, w.seed);
    ctx.save();
    ctx.beginPath();
    tracePath(ctx, pts);
    ctx.clip();
    this.drawTex(ctx, this.texture(piece.stone, "under"), piece.surface);
    const deep = clamp((w.depth - 0.05) / 0.25, 0, 1);
    if (deep > 0.01) this.drawTex(ctx, this.texture(piece.stone, "underDeep"), piece.surface, deep);
    // 磨面：细密的划痕与一点亮光。
    ctx.globalAlpha = 0.3;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 0.35;
    ctx.beginPath();
    ctx.arc(w.at.x - r * 0.15, w.at.y - r * 0.15, r * 0.62, Math.PI * 1.05, Math.PI * 1.45);
    ctx.stroke();
    ctx.restore();
    // 窗沿：磨开的皮边发白，再压一道细墨线。
    ctx.save();
    ctx.beginPath();
    tracePath(ctx, pts);
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = rgbString(piece.stone.skin.light, 0.95);
    ctx.stroke();
    ctx.lineWidth = 0.38;
    ctx.strokeStyle = "rgba(23, 23, 26, 0.75)";
    ctx.stroke();
    ctx.restore();
  }

  private wetSheen(ctx: CanvasRenderingContext2D, b: { x0: number; y0: number; x1: number; y1: number }, wet: number): void {
    if (wet < 0.02) return;
    ctx.save();
    ctx.globalAlpha = wet;
    ctx.fillStyle = "rgba(20, 36, 30, 0.14)";
    ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(0.6, (b.x1 - b.x0) * 0.035);
    ctx.beginPath();
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    ctx.ellipse(cx, cy, (b.x1 - b.x0) * 0.36, (b.y1 - b.y0) * 0.32, 0, Math.PI * 1.08, Math.PI * 1.42);
    ctx.stroke();
    ctx.restore();
  }

  /** 打灯透光：光的颜色与强度取自这块料的浅层玉肉（不读“真相”）。 */
  private glow(ctx: CanvasRenderingContext2D, piece: JadePiece, b: { x0: number; y0: number; x1: number; y1: number }): void {
    const glow = piece.glow.y;
    if (glow < 0.02) return;
    const a = this.appraisal(piece.stone);
    const rgb: RGB = mixRGB(a.glow.rgb, [255, 255, 240], 0.15);
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    const r = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.6;
    const grad = ctx.createRadialGradient(cx, cy, 0.5, cx, cy, r);
    const k = Math.min(1, glow) * (0.25 + a.glow.strength * 0.75);
    grad.addColorStop(0, rgbString(rgb, 0.95 * k));
    grad.addColorStop(0.55, rgbString(rgb, 0.5 * k));
    grad.addColorStop(1, rgbString(rgb, 0));
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = grad;
    ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // 切面
  // -------------------------------------------------------------------------

  private face(ctx: CanvasRenderingContext2D, piece: JadePiece, time: number, theta: number): void {
    const f = piece.face;
    if (!f) return;
    const s = Math.sin(theta);
    const mir = f.mirror ? -1 : 1;
    const A: Affine = { a: f.n.x * f.halfDepth * s * mir, b: f.n.y * f.halfDepth * s * mir, c: f.e.x * f.halfLen, d: f.e.y * f.halfLen, e: f.mid.x, f: f.mid.y };
    const outer = f.outline.map((p) => apply(A, p));
    const t = clamp(piece.stone.skin.thickness / Math.max(2, Math.min(f.halfDepth, f.halfLen)), 0.07, 0.3) * (1 - clamp(piece.decrust, 0, 1));
    const innerN = f.outline.map((p) => ({ x: p.x * (1 - t), y: p.y * (1 - t) }));
    const inner = innerN.map((p) => apply(A, p));
    const holes = piece.holes.map((h) => h.map((p) => apply(A, p)));
    const b = bounds(outer);
    ctx.save();
    ctx.beginPath();
    tracePath(ctx, outer);
    // 取走料的地方不画（奇偶规则挖洞），透出后面的桌面。
    for (const h of holes) tracePath(ctx, h);
    ctx.clip("evenodd");
    this.drawTex(ctx, this.texture(piece.stone, "skin"), A);
    ctx.beginPath();
    tracePath(ctx, inner);
    ctx.clip();
    this.drawTex(ctx, this.texture(piece.stone, "face"), A);
    // 锯痕：未抛光的切面上有一道道平行的细纹。
    const rough = 1 - piece.polish;
    if (rough > 0.05) {
      ctx.globalAlpha = 0.07 * rough;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 0.25;
      ctx.beginPath();
      for (let k = -3; k <= 3; k += 1) {
        const p0 = apply(A, { x: -1.2, y: k * 0.3 + 0.08 });
        const p1 = apply(A, { x: 1.2, y: k * 0.3 - 0.08 });
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // 种水好的料透光（被照到时更亮）。
    const tr = piece.stone.interior.translucency;
    const glow = Math.max(piece.glow.y, 0) * tr;
    if (glow > 0.02) {
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = Math.min(1, glow) * 0.55;
      const c = apply(A, { x: 0, y: 0 });
      const grad = ctx.createRadialGradient(c.x, c.y, 0.5, c.x, c.y, Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.6);
      grad.addColorStop(0, "rgba(235, 255, 235, 1)");
      grad.addColorStop(1, "rgba(235, 255, 235, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    }
    this.wetSheen(ctx, b, Math.max(piece.wet.y, piece.polish * 0.8));
    ctx.restore();
    // 洞壁：料有厚度，洞口上沿内侧露出一道暗壁；再描一圈洞口。
    holes.forEach((h, i) => {
      const hb = bounds(h);
      ctx.save();
      ctx.beginPath();
      tracePath(ctx, h);
      ctx.clip();
      const wall = ctx.createLinearGradient(0, hb.y0, 0, hb.y0 + (hb.y1 - hb.y0) * 0.5);
      wall.addColorStop(0, "rgba(24, 34, 28, 0.5)");
      wall.addColorStop(1, "rgba(24, 34, 28, 0)");
      ctx.fillStyle = wall;
      ctx.fillRect(hb.x0, hb.y0, hb.x1 - hb.x0, hb.y1 - hb.y0);
      ctx.restore();
      this.ink(ctx, h, undefined, INK_W * 0.7, time, 21 + i);
    });
    // 切面上的画线（取料轮廓）。
    for (const m of piece.marks) {
      if (!m.onFace) continue;
      ctx.beginPath();
      polyline(ctx, m.points.map((p) => apply(A, p)), m.progress);
      strokeMarker(ctx, 0.5);
    }
    // 皮与肉的分界：一道淡墨。
    if (t > 0.01) {
      ctx.save();
      ctx.globalAlpha = 0.45;
      this.ink(ctx, inner, undefined, 0.35, time, 9);
      ctx.restore();
    }
    this.ink(ctx, outer, undefined, INK_W, time, 5);
  }

  // -------------------------------------------------------------------------
  // 成品
  // -------------------------------------------------------------------------

  private product(ctx: CanvasRenderingContext2D, piece: JadePiece, time: number): void {
    const P = piece.product;
    if (!P) return;
    const S = P.shape;
    const dy = piece.outline[0].y - S.outer[0].y;
    const shift = (p: Vec2): Vec2 => ({ x: p.x, y: p.y + dy });
    const faceTex = this.texture(piece.stone, "face");
    const style = this.style();
    const b = bounds(piece.outline);
    const size = S.size;

    if (S.stand && P.stand > 0.01) {
      // 红木座：托在玉璧下方。
      ctx.save();
      ctx.globalAlpha = Math.min(1, P.stand);
      const by = b.y1;
      const base: Polygon = [
        { x: -5.6, y: by + 3.2 },
        { x: 5.6, y: by + 3.2 },
        { x: 4.4, y: by + 0.6 },
        { x: 2.6, y: by - 1.4 },
        { x: -2.6, y: by - 1.4 },
        { x: -4.4, y: by + 0.6 },
      ];
      ctx.beginPath();
      tracePath(ctx, base, () => true);
      ctx.fillStyle = "#8a4f33";
      ctx.fill();
      ctx.restore();
      this.ink(ctx, base, () => true, 0.7, time, 21);
    }
    if (S.setting === "ring" && P.setting > 0.01) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, P.setting);
      ctx.beginPath();
      ctx.ellipse(0, b.y1 + 0.6, 5.4, 2.6, 0, 0, Math.PI * 2);
      ctx.ellipse(0, b.y1 + 0.2, 4.1, 1.5, 0, 0, Math.PI * 2, true);
      ctx.fillStyle = "#e4b84a";
      ctx.fill("evenodd");
      ctx.lineWidth = 0.55;
      ctx.strokeStyle = style.ink;
      ctx.stroke();
      // 爪镶。
      ctx.fillStyle = "#e4b84a";
      for (const x of [-3.6, -1.2, 1.2, 3.6]) {
        ctx.beginPath();
        ctx.ellipse(x, b.y1 - 0.4 - (Math.abs(x) < 2 ? 0.4 : 0), 0.6, 0.9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    if (S.beads.length > 0) {
      if (S.strand && (P.cord > 0.01 || P.kind === "bead_bracelet")) {
        ctx.save();
        ctx.globalAlpha = Math.max(0.2, Math.min(1, P.cord));
        ctx.beginPath();
        ctx.ellipse(0, dy, S.strand.rx, S.strand.ry, 0, 0, Math.PI * 2);
        ctx.lineWidth = 0.45;
        ctx.strokeStyle = "#2f6b44";
        ctx.stroke();
        ctx.restore();
      }
      S.beads.forEach((bead, i) => {
        const at = shift(bead.at);
        const pts = superBead(at, bead.r);
        ctx.save();
        ctx.beginPath();
        tracePath(ctx, pts);
        ctx.clip();
        const m: Affine = { ...piece.surface, e: piece.surface.e + bead.at.x * 0.6, f: piece.surface.f + bead.at.y * 0.6 + i * 0.3 };
        this.drawTex(ctx, faceTex, m);
        this.frost(ctx, bounds(pts), P.frosted);
        this.gloss(ctx, at, bead.r, bead.r, piece.polish);
        ctx.restore();
        this.ink(ctx, pts, undefined, 0.6, time, 31 + i);
      });
      return;
    }

    const outer = piece.outline;
    const holes = S.holes.map((h) => h.map(shift));
    const hard = (): boolean => S.faceted;
    ctx.save();
    ctx.beginPath();
    tracePath(ctx, outer, hard);
    for (const h of holes) tracePath(ctx, h);
    ctx.clip("evenodd");
    this.drawTex(ctx, faceTex, piece.surface);
    if (S.qiaose) {
      // 巧色：上半叶片取绿、下半白帮取雾白。
      const g = ctx.createLinearGradient(0, b.y0, 0, b.y1);
      g.addColorStop(0, rgbString(piece.stone.interior.vein, 0.62));
      g.addColorStop(0.5, rgbString(piece.stone.interior.vein, 0.25));
      g.addColorStop(0.62, "rgba(250, 249, 240, 0.55)");
      g.addColorStop(1, "rgba(250, 249, 240, 0.8)");
      ctx.fillStyle = g;
      ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    }
    if (S.faceted) {
      // 棱面：明暗交替的刻面。
      S.facets.forEach((seg, i) => {
        if (seg.length !== 2) return;
        const next = S.facets[(i + 1) % (S.facets.length - 1)];
        if (!next || next.length !== 2) return;
        ctx.beginPath();
        const p = [seg[0], next[0], next[1], seg[1]].map(shift);
        ctx.moveTo(p[0].x, p[0].y);
        for (const q of p.slice(1)) ctx.lineTo(q.x, q.y);
        ctx.closePath();
        ctx.fillStyle = i % 2 === 0 ? "rgba(255, 255, 255, 0.16)" : "rgba(10, 40, 20, 0.14)";
        ctx.fill();
      });
    }
    const vol = ctx.createRadialGradient(b.x0 + (b.x1 - b.x0) * 0.35, b.y0 + (b.y1 - b.y0) * 0.3, 0.5, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, size * 0.75);
    vol.addColorStop(0, "rgba(255, 255, 255, 0.2)");
    vol.addColorStop(0.6, "rgba(255, 255, 255, 0)");
    vol.addColorStop(1, "rgba(10, 30, 20, 0.22)");
    ctx.fillStyle = vol;
    ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    this.frost(ctx, b, P.frosted);
    // 雕刻线。
    if (P.carve > 0.01 && S.carve.length > 0) {
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = 0.42;
      ctx.strokeStyle = rgbString(mixRGB(piece.stone.interior.veinDark, [20, 24, 22], 0.45), 0.85);
      const per = 1 / S.carve.length;
      S.carve.forEach((line, i) => {
        const local = clamp((P.carve - i * per * 0.6) / (per * 1.6), 0, 1);
        ctx.beginPath();
        polyline(ctx, line.map(shift), local);
        ctx.stroke();
      });
    }
    if (S.faceted && piece.polish > 0.05) {
      ctx.globalAlpha = piece.polish * 0.7;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
      ctx.lineWidth = 0.3;
      for (const seg of S.facets) {
        ctx.beginPath();
        polyline(ctx, seg.map(shift));
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    this.gloss(ctx, { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }, (b.x1 - b.x0) / 2, (b.y1 - b.y0) / 2, piece.polish);
    this.wetSheen(ctx, b, piece.wet.y * 0.6);
    ctx.restore();

    // 穿绳孔与绳。
    if (S.bore && P.drilled > 0.01 && S.bore.r > 0) {
      const at = shift(S.bore.at);
      ctx.beginPath();
      ctx.arc(at.x, at.y, S.bore.r * Math.min(1, P.drilled), 0, Math.PI * 2);
      ctx.fillStyle = "#fbfaf4";
      ctx.fill();
      ctx.lineWidth = 0.35;
      ctx.strokeStyle = style.ink;
      ctx.stroke();
    }
    if (S.cordTo && S.bore && P.cord > 0.01) {
      const from = shift(S.bore.at);
      const to = shift(S.cordTo);
      const k = Math.min(1, P.cord);
      const end = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
      ctx.save();
      ctx.lineCap = "round";
      ctx.strokeStyle = "#2f6b44";
      ctx.lineWidth = 0.55;
      ctx.beginPath();
      ctx.moveTo(from.x - 0.5, from.y);
      ctx.quadraticCurveTo(from.x - 2.2, (from.y + end.y) / 2, end.x - 0.4, end.y);
      ctx.moveTo(from.x + 0.5, from.y);
      ctx.quadraticCurveTo(from.x + 2.2, (from.y + end.y) / 2, end.x + 0.4, end.y);
      ctx.stroke();
      if (k > 0.6) {
        ctx.beginPath();
        ctx.arc(from.x + (to.x - from.x) * 0.55, from.y + (to.y - from.y) * 0.55, 0.9, 0, Math.PI * 2);
        ctx.fillStyle = rgbString(mixRGB(piece.stone.interior.vein, [255, 255, 255], 0.3));
        ctx.fill();
        ctx.lineWidth = 0.35;
        ctx.strokeStyle = style.ink;
        ctx.stroke();
      }
      ctx.restore();
    }
    this.ink(ctx, outer, hard, S.size > 14 ? INK_W : INK_W * 0.85, time, 41);
    holes.forEach((h, i) => this.ink(ctx, h, undefined, INK_W * 0.75, time, 43 + i));
  }

  private frost(ctx: CanvasRenderingContext2D, b: { x0: number; y0: number; x1: number; y1: number }, frosted: number): void {
    if (frosted < 0.02) return;
    ctx.save();
    ctx.globalAlpha = 0.3 * frosted;
    ctx.fillStyle = "#f4f2ea";
    ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    ctx.restore();
  }

  /** 抛光高光：左上一道弧光、一个亮点、右下一点反光。 */
  private gloss(ctx: CanvasRenderingContext2D, c: Vec2, rx: number, ry: number, polish: number): void {
    if (polish < 0.03) return;
    ctx.save();
    ctx.globalAlpha = Math.min(1, polish) * 0.9;
    ctx.strokeStyle = "#ffffff";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(0.45, Math.min(rx, ry) * 0.16);
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, rx * 0.66, ry * 0.62, 0, Math.PI * 1.08, Math.PI * 1.42);
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(c.x - rx * 0.12, c.y - ry * 0.62, Math.max(0.3, Math.min(rx, ry) * 0.1), 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = Math.min(1, polish) * 0.45;
    ctx.lineWidth = Math.max(0.3, Math.min(rx, ry) * 0.08);
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, rx * 0.7, ry * 0.68, 0, Math.PI * 0.15, Math.PI * 0.35);
    ctx.stroke();
    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // 程序化工具：磨头笔、红绒托盘
  // -------------------------------------------------------------------------

  /** 磨头笔：局部 +x 为笔尖方向，握点为原点。`spin` 开机时笔尖的转动模糊。 */
  grinder(ctx: CanvasRenderingContext2D, prop: Prop, time: number, on: boolean): void {
    const style = this.style();
    ctx.save();
    ctx.translate(prop.pos.x, prop.pos.y);
    ctx.rotate(prop.angle);
    ctx.scale(prop.fx, 1);
    if (on) ctx.translate(Math.sin(time * 190) * 0.15, Math.cos(time * 230) * 0.12);
    const body: Polygon = [
      { x: -7.6, y: -1.1 },
      { x: 2.6, y: -1.35 },
      { x: 3.4, y: -0.9 },
      { x: 3.4, y: 0.9 },
      { x: 2.6, y: 1.35 },
      { x: -7.6, y: 1.1 },
      { x: -8.2, y: 0 },
    ];
    ctx.beginPath();
    tracePath(ctx, body, (i) => i !== 6);
    ctx.fillStyle = "#f3efe2";
    ctx.fill();
    ctx.fillStyle = "rgba(120, 186, 140, 0.9)";
    ctx.fillRect(-4.6, -1.22, 1.6, 2.44);
    ctx.fillStyle = "#b9bcc0";
    ctx.fillRect(3.4, -0.7, 1.5, 1.4);
    ctx.fillStyle = "#8d9196";
    ctx.fillRect(4.9, -0.22, 1.5, 0.44);
    ctx.beginPath();
    ctx.arc(6.9, 0, 0.85, 0, Math.PI * 2);
    ctx.fillStyle = "#6f7378";
    ctx.fill();
    ctx.lineWidth = 0.45;
    ctx.strokeStyle = style.ink;
    ctx.stroke();
    if (on) {
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.ellipse(6.9, 0, 1.6, 1.25, time * 40, 0, Math.PI * 2);
      ctx.lineWidth = 0.3;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    tracePath(ctx, body, (i) => i !== 6);
    ctx.stroke();
    ctx.lineWidth = 0.45;
    ctx.strokeRect(3.4, -0.7, 1.5, 1.4);
    ctx.restore();
  }

  /** 红绒托盘：握点在左端，局部 +x 向右。 */
  tray(ctx: CanvasRenderingContext2D, prop: Prop, time: number): void {
    // 与 Prop.toWorld 同一套变换（填色和描线两遍都用它）：握点可能被挪到托盘中心（单手端起时）。
    const frame = (): void => {
      ctx.translate(prop.pos.x, prop.pos.y);
      ctx.rotate(prop.angle);
      ctx.scale(prop.fx * prop.spec.scale, prop.spec.scale);
      ctx.translate(-prop.grip.x, -prop.grip.y);
    };
    ctx.save();
    frame();
    const top: Polygon = [
      { x: 1.5, y: -5.2 },
      { x: 26.5, y: -5.2 },
      { x: 28.2, y: -0.8 },
      { x: -0.2, y: -0.8 },
    ];
    const side: Polygon = [
      { x: -0.2, y: -0.8 },
      { x: 28.2, y: -0.8 },
      { x: 27.6, y: 1.6 },
      { x: 0.4, y: 1.6 },
    ];
    const velvet: Polygon = [
      { x: 3.2, y: -4.4 },
      { x: 24.8, y: -4.4 },
      { x: 25.9, y: -1.7 },
      { x: 2.1, y: -1.7 },
    ];
    const fill = (poly: Polygon, color: string): void => {
      ctx.beginPath();
      tracePath(ctx, poly, () => true);
      ctx.fillStyle = color;
      ctx.fill();
    };
    fill(side, "#7c4a2e");
    fill(top, "#a26a43");
    fill(velvet, "#b8423d");
    ctx.save();
    ctx.beginPath();
    tracePath(ctx, velvet, () => true);
    ctx.clip();
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = "#6e1f22";
    for (let i = 0; i < 6; i += 1) {
      ctx.beginPath();
      ctx.ellipse(4 + i * 4.2, -2.8 + Math.sin(i * 1.7) * 0.8, 2.4, 0.9, 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.restore();
    ctx.save();
    frame();
    this.ink(ctx, top, () => true, 0.8, time, 61);
    this.ink(ctx, side, () => true, 0.8, time, 62);
    this.ink(ctx, velvet, () => true, 0.4, time, 63);
    ctx.restore();
  }
}

function superBead(at: Vec2, r: number): Polygon {
  const out: Polygon = [];
  for (let i = 0; i < 16; i += 1) {
    const t = (i / 16) * Math.PI * 2;
    out.push({ x: at.x + Math.cos(t) * r, y: at.y + Math.sin(t) * r * 0.94 });
  }
  return out;
}
