import type { Actor } from "../cast/actor";
import type { Vec2 } from "../core/math";
import { SIDES, type Side } from "../rig/flork-model";
import {
  chairGeometry,
  deskTopYAtFloor,
  INK,
  OFFICE_SET,
  type ChairGeometry,
  type MugGeometry,
  type Segment,
  type Solid,
} from "../scene/office-set";
import { OFFICE_HOME_FLOOR_Y, type OfficeScene } from "../scene/office-scene";
import type { Box } from "../scene/props";
import type { Frame, View } from "./compositor";
import type { PaintKit, SignatureSink, StageGuides, StagePainter } from "./stage-painter";

/** 屏幕光的颜色（以后按屏幕上的状态换：报错红、修好了绿）。 */
const GLOW_RGB = "150, 205, 255";
const SHADOW = "rgba(26, 26, 26, 0.07)";
/** 杯子上方热气的高度（世界单位）：范围里要留出来。 */
const STEAM_HEIGHT = 15;
/** 切开主角那一遍用的裁剪框：横向、往上往下都远远超出画面。 */
const FAR = 1e4;

/**
 * 工位的画法：平涂 + 墨线，和定稿草图一样（布景的几何见 scene/office-set.ts）。
 *
 * 层序（后 → 前）：桌子的影子 → 转椅（总在他身后）→ 主角 → 桌子那一层（桌子、显示器、线、便利贴、键盘、鼠标、杯子、笔、眼镜）
 *                  → 屏幕漏出来的光 → 来访的人（之后由合成器画粒子、漫画标记、气泡）。
 * 主角坐在家那一排时，他的那一遍按桌面分界线（OfficeScene.splitY）切成两半：线以下画在桌子那一层之前（被桌沿、桌上的东西挡住），
 * 线以上画在之后（挡住桌子后半和显示器）。他在前排或桌子前面的半空时，整个人画在布景之后。
 */
export class OfficePainter implements StagePainter<OfficeScene> {
  paint(ctx: CanvasRenderingContext2D, _view: View, frame: Frame<OfficeScene>, kit: PaintKit): void {
    const { host, stage: scene, time } = frame;
    const armOf =
      (actor: Actor) =>
      (side: Side): void =>
        kit.character.arm(ctx, actor.motor.geometry, side, time);
    const drawArm = armOf(host);

    this.deskShadow(ctx, scene.shake);
    if (scene.hostInFront) {
      this.chair(ctx, chairGeometry(scene.chair));
      this.deskLayer(ctx, scene, kit, time);
      this.glow(ctx, scene.shake);
      kit.shadow(host);
      kit.actor(host, drawArm, () => false);
    } else {
      // 影子落在地上，转椅的脚压在影子上面。
      kit.shadow(host);
      this.chair(ctx, chairGeometry(scene.chair));
      const split = scene.splitY();
      const skip = (side: Side): boolean => scene.handOver[side];
      // 分界线以下（多画 0.4 个单位，两半的接缝不露白）：先画他，桌子那一层再盖上去。
      ctx.save();
      ctx.beginPath();
      ctx.rect(-FAR, split - 0.4, 2 * FAR, FAR);
      ctx.clip();
      kit.actor(host, drawArm, skip);
      ctx.restore();
      this.deskLayer(ctx, scene, kit, time);
      // 分界线以上：他挡住桌子后半和显示器。
      ctx.save();
      ctx.beginPath();
      ctx.rect(-FAR, split - FAR, 2 * FAR, FAR);
      ctx.clip();
      kit.actor(host, drawArm, skip);
      ctx.restore();
      // 伸到桌面上的手（以后敲键盘、拿杯子）压在桌子那一层上面。
      for (const side of SIDES) if (skip(side)) drawArm(side);
      this.glow(ctx, scene.shake);
    }

    // 来访的人：站在屏幕地面上，整个人在布景前面。
    for (const visitor of frame.visitors) {
      kit.shadow(visitor);
      kit.actor(visitor, armOf(visitor), () => false);
    }
  }

  /** 整套布景（转椅、桌子、显示器和光、桌上的东西、热气）+ 晃动余量。 */
  bounds(frame: Frame<OfficeScene>): Box {
    const scene = frame.stage;
    const box = { ...SET_BOUNDS };
    const chair = chairBounds(chairGeometry(scene.chair));
    box.x0 = Math.min(box.x0, chair.x0);
    box.y0 = Math.min(box.y0, chair.y0);
    box.x1 = Math.max(box.x1, chair.x1);
    box.y1 = Math.max(box.y1, chair.y1);
    if (scene.isShaking) {
      const s = scene.shake;
      const pad = Math.ceil(Math.hypot(s.x, s.y) * 1.5) + 4;
      box.x0 -= pad;
      box.y0 -= pad;
      box.x1 += pad;
      box.y1 += pad;
    }
    return box;
  }

  /** 主角在布景前面还是夹在桌子中间、桌面分界线、桌子的晃动。 */
  sign(frame: Frame<OfficeScene>, out: SignatureSink): void {
    const scene = frame.stage;
    out.key(scene.hostInFront ? "office:front" : "office:home");
    for (const side of SIDES) out.key(scene.handOver[side] ? "o" : "u");
    out.length(scene.splitY());
    const c = scene.chair;
    out.length(c.x);
    out.length(c.z);
    out.length(c.psi * 40);
    out.length(c.recline * 40);
    out.length(scene.shake.x);
    out.length(scene.shake.y);
    if (scene.isShaking) out.urgent("officeShake");
  }

  /** 桌面的四边形，和家那一排的桌面分界线。 */
  guides(): StageGuides {
    const split = deskTopYAtFloor(OFFICE_HOME_FLOOR_Y);
    return { outlines: [OFFICE_SET.desk.top], lines: [[{ x: 0, y: split }, { x: 400, y: split }]] };
  }

  // ------------------------------------------------------------------
  // 布景
  // ------------------------------------------------------------------

  private deskShadow(ctx: CanvasRenderingContext2D, shake: Vec2): void {
    ctx.save();
    ctx.translate(shake.x * 0.3, 0);
    polygon(ctx, OFFICE_SET.desk.shadow, SHADOW, null, 0);
    ctx.restore();
  }

  /** 转椅：影子、五星脚和轮子、气杆、连杆（藏在靠背后面）、靠背、座面。整把椅子在他身后。 */
  private chair(ctx: CanvasRenderingContext2D, g: ChairGeometry): void {
    ctx.save();
    ctx.globalAlpha = 0.1;
    ctx.fillStyle = "#1a1a1a";
    ctx.beginPath();
    ctx.ellipse(g.shadow.c.x, g.shadow.c.y, g.shadow.rx, g.shadow.ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    for (const leg of g.legs) segment(ctx, { a: g.hub, b: leg }, 2.6, INK);
    for (const wheel of g.wheels) circle(ctx, wheel, 2.3, "#2b2b2b", INK, 0.8);
    segment(ctx, g.lift, 4.2, INK);
    segment(ctx, shrink(g.lift, 0.6), 2.1, "#9aa0a8");
    segment(ctx, g.bar, 3.4, INK);
    solid(ctx, g.backrest);
    solid(ctx, g.seat);
  }

  /** 桌子那一层：桌子、显示器、线、便利贴、键盘、鼠标、杯子、笔、眼镜（由远到近）。晃的时候一起平移。 */
  private deskLayer(ctx: CanvasRenderingContext2D, scene: OfficeScene, kit: PaintKit, time: number): void {
    const set = OFFICE_SET;
    const s = scene.shake;
    ctx.save();
    ctx.translate(s.x, s.y);
    const desk = set.desk;
    for (let i = 0; i < desk.boxes.length - 1; i += 1) solid(ctx, desk.boxes[i]);
    for (const l of desk.lines) segment(ctx, l, 0.9, l.color);
    solid(ctx, desk.boxes[desk.boxes.length - 1]);

    const monitor = set.monitor;
    for (const part of monitor.parts) solid(ctx, part);
    for (const vent of monitor.vents) segment(ctx, vent, 0.75, "#8d929a");
    polygon(ctx, monitor.plate, "#4a4f56", INK, 0.9);
    for (const cable of monitor.cables) curve(ctx, cable, 1.7, INK);

    for (const note of set.notes) polygon(ctx, note.quad, note.color, INK, 0.9);

    const kb = set.keyboard;
    solid(ctx, kb.body);
    for (const seam of kb.seams) segment(ctx, seam, 0.45, "#717880");

    curve(ctx, set.mouse.cable, 0.8, INK);
    ctx.save();
    ctx.translate(set.mouse.body.x, set.mouse.body.y);
    ctx.rotate((-27 * Math.PI) / 180);
    ctx.beginPath();
    ctx.ellipse(0, 0, 3.8, 2.2, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#3a3d42";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.restore();

    // 热气跟着线条抖动的节拍换形（抖动的帧本来就会重画，不用另外逐帧画）；抖动关掉时不动。
    const style = kit.character.style;
    mug(ctx, set.mug, style.boil > 0 ? Math.floor(time * style.boilFps) : null);

    segment(ctx, set.pen.body, 2.2, INK);
    segment(ctx, set.pen.tip, 2.2, "#c94c4c");

    const g = set.glasses;
    for (const side of [0, 1]) segment(ctx, g.temples[side], 0.9, INK);
    for (const lens of g.lenses) {
      ctx.beginPath();
      ctx.ellipse(lens.x, lens.y, g.rx, g.ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(210, 235, 255, 0.35)";
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }
    segment(ctx, g.bridge, 1, INK);
    ctx.restore();
  }

  /** 屏幕的光从朝着主角的那条边漏出来。 */
  private glow(ctx: CanvasRenderingContext2D, shake: Vec2): void {
    const { c, r } = OFFICE_SET.monitor.glow;
    const x = c.x + shake.x;
    const y = c.y + shake.y;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgba(${GLOW_RGB}, 0.55)`);
    grad.addColorStop(1, `rgba(${GLOW_RGB}, 0)`);
    ctx.save();
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// 范围
// ---------------------------------------------------------------------------

function boxOf(points: readonly Vec2[], pad: number, into?: Box): Box {
  const box = into ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of points) {
    box.x0 = Math.min(box.x0, p.x - pad);
    box.y0 = Math.min(box.y0, p.y - pad);
    box.x1 = Math.max(box.x1, p.x + pad);
    box.y1 = Math.max(box.y1, p.y + pad);
  }
  return box;
}

const solidPoints = (s: Solid): Vec2[] => s.faces.flatMap((f) => f.points);

/** 桌子那一层（含屏幕光、热气）静止时的范围。 */
const SET_BOUNDS: Box = (() => {
  const set = OFFICE_SET;
  const box = boxOf(set.desk.shadow, 1);
  for (const s of [...set.desk.boxes, ...set.monitor.parts, set.keyboard.body]) boxOf(solidPoints(s), 2, box);
  for (const cable of set.monitor.cables) boxOf(cable, 2, box);
  const { c, r } = set.monitor.glow;
  boxOf([{ x: c.x - r, y: c.y - r }, { x: c.x + r, y: c.y + r }], 1, box);
  const m = set.mug;
  boxOf([{ x: m.top.x - m.r1 - 2, y: m.top.y - STEAM_HEIGHT - 3 }, { x: m.top.x + m.r1 + 6, y: m.bottom.y + m.r0 }], 2, box);
  return box;
})();

function chairBounds(g: ChairGeometry): Box {
  const box = boxOf([...solidPoints(g.backrest), ...solidPoints(g.seat), ...g.legs], 3);
  boxOf(g.wheels, 3.5, box);
  boxOf([{ x: g.shadow.c.x - g.shadow.rx, y: g.shadow.c.y - g.shadow.ry }, { x: g.shadow.c.x + g.shadow.rx, y: g.shadow.c.y + g.shadow.ry }], 1, box);
  return box;
}

// ---------------------------------------------------------------------------
// 画笔
// ---------------------------------------------------------------------------

function polygon(ctx: CanvasRenderingContext2D, pts: readonly Vec2[], fill: string | null, stroke: string | null, width: number): void {
  ctx.beginPath();
  pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke && width > 0) {
    ctx.lineJoin = "round";
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

/** 方块：朝镜头的几个面，按朝向上色，描墨线。 */
function solid(ctx: CanvasRenderingContext2D, s: Solid): void {
  for (const face of s.faces) polygon(ctx, face.points, s.tones[face.tone], INK, s.width);
}

function segment(ctx: CanvasRenderingContext2D, s: Segment, width: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(s.a.x, s.a.y);
  ctx.lineTo(s.b.x, s.b.y);
  ctx.lineCap = "round";
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

/** 线段两头各缩进一截（气杆上的高光）。 */
function shrink(s: Segment, by: number): Segment {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  const len = Math.hypot(dx, dy) || 1;
  const k = by / len;
  return { a: { x: s.a.x + dx * k, y: s.a.y + dy * k }, b: { x: s.b.x - dx * k, y: s.b.y - dy * k } };
}

function circle(ctx: CanvasRenderingContext2D, c: Vec2, r: number, fill: string, stroke: string, width: number): void {
  ctx.beginPath();
  ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = width;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

/** 过所有控制点的平滑曲线（Catmull-Rom 换成三次贝塞尔）。 */
function curve(ctx: CanvasRenderingContext2D, pts: readonly Vec2[], width: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i - 1] ?? pts[i];
    const b = pts[i];
    const c = pts[i + 1];
    const d = pts[i + 2] ?? c;
    ctx.bezierCurveTo(b.x + (c.x - a.x) / 6, b.y + (c.y - a.y) / 6, c.x - (d.x - b.x) / 6, c.y - (d.y - b.y) / 6, c.x, c.y);
  }
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

/** 杯子：杯身（两条竖边和杯底前沿）、杯口、咖啡、杯柄、两缕热气。 */
function mug(ctx: CanvasRenderingContext2D, g: MugGeometry, beat: number | null): void {
  const { top: t, bottom: b, r0, r1, flat } = g;
  ctx.beginPath();
  ctx.moveTo(t.x - r1, t.y);
  ctx.lineTo(b.x - r0, b.y);
  ctx.ellipse(b.x, b.y, r0, r0 * flat, 0, Math.PI, 0, true);
  ctx.lineTo(t.x + r1, t.y);
  ctx.fillStyle = "#fbfbf8";
  ctx.fill();
  ctx.lineJoin = "round";
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(t.x, t.y, r1, r1 * flat, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(t.x, t.y, g.coffee, g.coffee * flat, 0, 0, Math.PI * 2);
  ctx.fillStyle = "#6b4a32";
  ctx.fill();
  // 杯柄：杯口右下方一段向右鼓的圆弧。
  ctx.beginPath();
  ctx.arc(t.x + r1 - 1.55, t.y + 5.25, 3.6, -1.1255, 1.1255, false);
  ctx.lineCap = "round";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // 热气：两缕 S 形（和草图一样）；线条抖动开着时，每个节拍换一次弯法，像在往上飘。
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.lineCap = "round";
  ctx.lineWidth = 0.85;
  ctx.strokeStyle = "#909090";
  const strands = [-1.8, 1.8];
  for (let i = 0; i < strands.length; i += 1) {
    const sway = beat === null ? 2 : 2 * Math.cos(beat * 0.7 + i * 2.1);
    const x = t.x + strands[i];
    const y = t.y - 3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + sway, y - 3, x, y - 6);
    ctx.quadraticCurveTo(x - sway, y - 9, x, y - 12);
    ctx.stroke();
  }
  ctx.restore();
}
