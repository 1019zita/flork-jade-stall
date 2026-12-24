import { noise2 } from "../core/random";
import type { Vec2 } from "../core/math";
import type { Side } from "../rig/flork-model";
import type { CharacterGeometry, LimbGeometry, Stroke } from "../rig/solve";

export interface InkStyle {
  ink: string;
  paper: string;
  /** 手绘抖动幅度（世界单位），0 关闭。 */
  boil: number;
  /** 抖动换帧频率（Hz）。手绘动画常用 8–12 fps 的“线条沸腾”。 */
  boilFps: number;
}

export const DEFAULT_INK: InkStyle = {
  ink: "#17171a",
  paper: "#ffffff",
  boil: 0.16,
  boilFps: 9,
};

function wobblePoints(points: readonly Vec2[], seeds: readonly Vec2[] | null, amp: number, frame: number, salt: number): Vec2[] {
  if (amp <= 0) return points as Vec2[];
  return points.map((p, i) => {
    const sx = seeds ? seeds[i].x * 0.31 : i * 0.37;
    const sy = seeds ? seeds[i].y * 0.31 : salt;
    return {
      x: p.x + noise2(sx + frame * 7.13, sy, 11 + salt) * amp,
      y: p.y + noise2(sx, sy + frame * 5.71, 23 + salt) * amp,
    };
  });
}

function strokePolyline(ctx: CanvasRenderingContext2D, points: readonly Vec2[], width: number, color: string): void {
  if (points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
  if (points.length === 1) ctx.lineTo(points[0].x + 0.001, points[0].y);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function strokeStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, color: string): void {
  strokePolyline(ctx, stroke.points, stroke.width, color);
}

/** 两只手臂的抖动各用各的噪声。 */
const ARM_SALT: Readonly<Record<Side, number>> = { L: 211, R: 223 };

/** 绘制 Flork 的各个层；场景合成器决定层之间夹哪些道具（桌子、手持物）。 */
export class CharacterPainter {
  style: InkStyle = { ...DEFAULT_INK };

  private frame(time: number): number {
    return Math.floor(time * this.style.boilFps);
  }

  legs(ctx: CanvasRenderingContext2D, geo: CharacterGeometry, time: number): void {
    this.limb(ctx, geo, geo.legs.L, 101, time);
    this.limb(ctx, geo, geo.legs.R, 103, time);
  }

  /**
   * 腿的浅色衬边（比墨线粗）。合成器只把它画在凳子上（source-atop）：
   * 坐着时腿线压在凳子的轮廓线上，有了衬边两套线才分得开；画在别处会在桌面背景上露白边，所以不画。
   */
  legHalo(ctx: CanvasRenderingContext2D, geo: CharacterGeometry, time: number, color = this.style.paper): void {
    this.halo(ctx, geo, geo.legs.L, 101, time, color);
    this.halo(ctx, geo, geo.legs.R, 103, time, color);
  }

  /** 手臂的纸色衬边：黑线伸到深色的东西（显示器）前面时垫上它，才看得清手在比划什么。由场景画在那件东西的范围里。 */
  armHalo(ctx: CanvasRenderingContext2D, geo: CharacterGeometry, side: Side, time: number): void {
    this.halo(ctx, geo, geo.arms[side], ARM_SALT[side], time, this.style.paper);
  }

  /** 顺着手、腿的线（连同抖动）描一遍粗一圈的浅色。 */
  private halo(ctx: CanvasRenderingContext2D, geo: CharacterGeometry, limb: LimbGeometry, salt: number, time: number, color: string): void {
    const frame = this.frame(time);
    const amp = this.style.boil * geo.head.scale;
    prepare(ctx);
    strokePolyline(ctx, wobblePoints(limb.points, null, amp, frame, salt), geo.lineWidth * 2.7, color);
    for (const [a, b] of limb.tips) strokePolyline(ctx, wobblePoints([a, b], null, amp * 0.6, frame, salt + 5), geo.lineWidth * 2.6, color);
  }

  arm(ctx: CanvasRenderingContext2D, geo: CharacterGeometry, side: Side, time: number): void {
    this.limb(ctx, geo, geo.arms[side], ARM_SALT[side], time);
  }

  private limb(ctx: CanvasRenderingContext2D, geo: CharacterGeometry, limb: LimbGeometry, salt: number, time: number): void {
    const frame = this.frame(time);
    const amp = this.style.boil * geo.head.scale;
    prepare(ctx);
    strokePolyline(ctx, wobblePoints(limb.points, null, amp, frame, salt), geo.lineWidth, this.style.ink);
    for (const [a, b] of limb.tips) {
      strokePolyline(ctx, wobblePoints([a, b], null, amp * 0.6, frame, salt + 5), geo.lineWidth * 0.95, this.style.ink);
    }
  }

  body(ctx: CanvasRenderingContext2D, geo: CharacterGeometry, time: number): void {
    const frame = this.frame(time);
    const amp = this.style.boil * geo.head.scale;
    const outline = wobblePoints(geo.contour, geo.contourRest, amp, frame, 0);
    prepare(ctx);
    ctx.beginPath();
    ctx.moveTo(outline[0].x, outline[0].y);
    for (let i = 1; i < outline.length; i += 1) ctx.lineTo(outline[i].x, outline[i].y);
    ctx.closePath();
    ctx.fillStyle = this.style.paper;
    ctx.fill();
    ctx.lineWidth = geo.lineWidth;
    ctx.strokeStyle = this.style.ink;
    ctx.stroke();

    for (const eye of geo.eyes) strokeStroke(ctx, eye, this.style.ink);
    for (const lid of geo.lids) strokeStroke(ctx, lid, this.style.ink);
  }

  /** 完整角色（无场景时的默认层序：腿 → 身后的手臂 → 身体 → 压在身前的手臂）。 */
  whole(ctx: CanvasRenderingContext2D, geo: CharacterGeometry, time: number): void {
    this.legs(ctx, geo, time);
    for (const side of ["L", "R"] as const) if (!geo.arms[side].front) this.arm(ctx, geo, side, time);
    this.body(ctx, geo, time);
    for (const side of ["L", "R"] as const) if (geo.arms[side].front) this.arm(ctx, geo, side, time);
  }
}

function prepare(ctx: CanvasRenderingContext2D): void {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
}
