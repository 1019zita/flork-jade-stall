import type { Vec2 } from "../core/math";
import {
  CHAIR_HOME,
  chairGeometry,
  INK,
  monitorCables,
  OFFICE_SET,
  type ChairGeometry,
  type MugGeometry,
  type Segment,
  type Solid,
} from "../scene/office-set";
import type { Box } from "../scene/props";

/**
 * 工位布景的草图：按 scene/office-set.ts 的几何直接画，平涂 + 墨线。
 *
 * 三个用处：贴图缺了（还没加载、加载失败）时顶上；出图时给生图模型当结构参考（每件东西单独画在一张图上）；
 * 屏幕的光、杯子的热气、显示器垂下来的线不做贴图，一直用这里画。
 */

/** 草图里单独成件的东西（出图时一件一张）。 */
export type SketchItem = "desk" | "chair" | "monitor" | "cables" | "keyboard" | "mouse" | "glasses" | "mug" | "notePad";

const SHADOW = "rgba(26, 26, 26, 0.07)";
/** 杯子上方热气的高度（世界单位）：范围里要留出来。 */
export const STEAM_HEIGHT = 15;
/** 鼠标的半宽、高（平视时是趴在桌上的一个小圆包）。 */
const MOUSE_RX = 3.8;
const MOUSE_H = 2.4;

export function deskShadow(ctx: CanvasRenderingContext2D): void {
  polygon(ctx, OFFICE_SET.desk.shadow, SHADOW, null, 0);
}

/** 转椅（不含影子）：五星脚和轮子、气杆、连杆（藏在靠背后面）、靠背、座面。 */
export function chair(ctx: CanvasRenderingContext2D, g: ChairGeometry): void {
  for (const leg of g.legs) segment(ctx, { a: g.hub, b: leg }, 2.6, INK);
  for (const wheel of g.wheels) circle(ctx, wheel, 2.3, "#2b2b2b", INK, 0.8);
  segment(ctx, g.lift, 4.2, INK);
  segment(ctx, shrink(g.lift, 0.6), 2.1, "#9aa0a8");
  segment(ctx, g.bar, 3.4, INK);
  solid(ctx, g.backrest);
  solid(ctx, g.seat);
}

/** 转椅落在地上的影子（贴图不带影子，影子总是这里画）。 */
export function chairShadow(ctx: CanvasRenderingContext2D, g: ChairGeometry): void {
  ctx.save();
  ctx.globalAlpha = 0.1;
  ctx.fillStyle = "#1a1a1a";
  ctx.beginPath();
  ctx.ellipse(g.shadow.c.x, g.shadow.c.y, g.shadow.rx, g.shadow.ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 桌子：远端挡板、右侧挡板、近端挡板、装饰线、桌面。 */
export function desk(ctx: CanvasRenderingContext2D): void {
  const d = OFFICE_SET.desk;
  for (let i = 0; i < d.boxes.length - 1; i += 1) solid(ctx, d.boxes[i]);
  for (const l of d.lines) segment(ctx, l, 0.9, l.color);
  solid(ctx, d.boxes[d.boxes.length - 1]);
}

/** 显示器（背对镜头）：底座、屏幕、立柱、后壳，后壳上的散热条和挂板。 */
export function monitor(ctx: CanvasRenderingContext2D): void {
  const m = OFFICE_SET.monitor;
  for (const part of m.parts) solid(ctx, part);
  for (const vent of m.vents) segment(ctx, vent, 0.75, "#8d929a");
  polygon(ctx, m.plate, "#4a4f56", INK, 0.9);
}

/** 显示器后面垂到地上的两根线（`turn`：显示器转到哪边了）。 */
export function cables(ctx: CanvasRenderingContext2D, turn = 1): void {
  for (const cable of turn === 1 ? OFFICE_SET.monitor.cables : monitorCables(turn)) curve(ctx, cable, 1.7, INK);
}

export function keyboard(ctx: CanvasRenderingContext2D): void {
  const kb = OFFICE_SET.keyboard;
  solid(ctx, kb.body);
  for (const seam of kb.seams) segment(ctx, seam, 0.45, "#717880");
}

/** 鼠标：趴在桌面上的小圆包（平视看是半个椭圆）。 */
export function mouse(ctx: CanvasRenderingContext2D): void {
  const { body } = OFFICE_SET.mouse;
  ctx.beginPath();
  ctx.ellipse(body.x, body.y, MOUSE_RX, MOUSE_H, 0, Math.PI, 0);
  ctx.closePath();
  ctx.fillStyle = "#3a3d42";
  ctx.fill();
  ctx.lineJoin = "round";
  ctx.lineWidth = 1;
  ctx.strokeStyle = INK;
  ctx.stroke();
}

/** 叠好放在桌上的眼镜。 */
export function glasses(ctx: CanvasRenderingContext2D): void {
  const g = OFFICE_SET.glasses;
  for (const side of [0, 1]) segment(ctx, g.temples[side], 0.9, INK);
  for (const lens of g.lenses) {
    ctx.beginPath();
    ctx.ellipse(lens.x, lens.y, g.rx, Math.max(g.ry, 0.6), 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(210, 235, 255, 0.35)";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = INK;
    ctx.stroke();
  }
  segment(ctx, g.bridge, 1, INK);
}

/** 撑开戴着的眼镜（原点在两片镜片正中，镜片中心在 ±half）。 */
export function wornGlasses(ctx: CanvasRenderingContext2D, half: number, lens: number): void {
  ctx.lineWidth = 1.5;
  ctx.lineCap = "round";
  ctx.strokeStyle = INK;
  for (const u of [-half, half]) {
    ctx.beginPath();
    ctx.arc(u, 0, lens + 0.7, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(-half + lens + 0.6, -1);
  ctx.quadraticCurveTo(0, -3, half - lens - 0.6, -1);
  ctx.moveTo(-half - lens - 0.6, -1);
  ctx.lineTo(-half - lens - 9, 0.6);
  ctx.stroke();
}

/** 镜片反光：两道斜着的白条扫过去（坐标系同 {@link wornGlasses}）。 */
export function glint(ctx: CanvasRenderingContext2D, half: number, lens: number, amount: number): void {
  ctx.save();
  ctx.globalAlpha *= Math.min(1, amount);
  ctx.strokeStyle = "#ffffff";
  ctx.lineCap = "round";
  for (const u of [-half, half]) {
    ctx.lineWidth = 1.7;
    segmentPath(ctx, u - lens * 0.62, lens * 0.3, u + lens * 0.3, -lens * 0.68);
    ctx.lineWidth = 0.8;
    segmentPath(ctx, u - lens * 0.15, lens * 0.62, u + lens * 0.62, -lens * 0.25);
  }
  ctx.restore();
}

function segmentPath(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

/** 杯子（在桌上原来的位置）：杯身（两条竖边和杯底前沿）、杯口、咖啡、杯柄（热气另画，见 {@link steam}）。 */
export function mug(ctx: CanvasRenderingContext2D): void {
  const g: MugGeometry = OFFICE_SET.mug;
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
}

/**
 * 杯口 `t` 上方的两缕热气（S 形），`amount`（0–1）越凉越淡。`beat` 是线条抖动的节拍：
 * 抖动开着时每个节拍换一次弯法，像在往上飘；关掉时（null）不动。
 */
export function steam(ctx: CanvasRenderingContext2D, t: Vec2, beat: number | null, amount: number): void {
  if (amount <= 0.02) return;
  ctx.save();
  ctx.globalAlpha *= 0.85 * amount;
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

/** 一叠便利贴：方块、侧面的纸页缝、压在上面的笔。 */
export function notePad(ctx: CanvasRenderingContext2D): void {
  const n = OFFICE_SET.notePad;
  solid(ctx, n.pad);
  for (const s of n.sheets) segment(ctx, s, 0.45, "#c9a63a");
  segment(ctx, n.pen.body, 2.2, INK);
  segment(ctx, n.pen.tip, 2.2, "#c94c4c");
}

/**
 * 屏幕的光从朝着主角的那条边漏出来：颜色是屏幕上的状态（写着是蓝的、报错红、修好了绿），`level` 是亮度（0–1）。
 * 显示器转过来的时候光从别处来（`c`）。
 */
export function glow(ctx: CanvasRenderingContext2D, rgb: readonly [number, number, number], level: number, c: Vec2 = OFFICE_SET.monitor.glow.c): void {
  const { r } = OFFICE_SET.monitor.glow;
  const grad = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
  const color = rgb.map((v) => Math.round(v)).join(", ");
  grad.addColorStop(0, `rgba(${color}, ${level.toFixed(3)})`);
  grad.addColorStop(1, `rgba(${color}, 0)`);
  ctx.save();
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 单独画一件东西（出图时的结构参考；转椅按家里的姿态）。 */
export function sketchItem(ctx: CanvasRenderingContext2D, item: SketchItem): void {
  switch (item) {
    case "desk":
      return desk(ctx);
    case "chair":
      return chair(ctx, chairGeometry(CHAIR_HOME));
    case "monitor":
      return monitor(ctx);
    case "cables":
      return cables(ctx);
    case "keyboard":
      return keyboard(ctx);
    case "mouse":
      return mouse(ctx);
    case "glasses":
      return glasses(ctx);
    case "mug":
      return mug(ctx);
    case "notePad":
      return notePad(ctx);
  }
}

// ---------------------------------------------------------------------------
// 范围
// ---------------------------------------------------------------------------

export function boxOf(points: readonly Vec2[], pad: number, into?: Box): Box {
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

/** 草图里一件东西画到的范围（世界坐标，含墨线）：出图时按它裁结构参考，贴图按它对位。 */
export function sketchBounds(item: SketchItem): Box {
  const set = OFFICE_SET;
  switch (item) {
    case "desk":
      return boxOf(set.desk.boxes.flatMap(solidPoints), 0.7);
    case "chair":
      return chairBounds(chairGeometry(CHAIR_HOME), false);
    case "monitor":
      return boxOf(set.monitor.parts.flatMap(solidPoints), 0.7);
    case "cables":
      return boxOf(set.monitor.cables.flat(), 1);
    case "keyboard":
      return boxOf(solidPoints(set.keyboard.body), 0.6);
    case "mouse": {
      const b = set.mouse.body;
      return { x0: b.x - MOUSE_RX - 0.5, y0: b.y - MOUSE_H - 0.5, x1: b.x + MOUSE_RX + 0.5, y1: b.y + 0.5 };
    }
    case "glasses": {
      const g = set.glasses;
      const box = boxOf(g.lenses, 0, undefined);
      box.x0 -= g.rx + 0.5;
      box.x1 += g.rx + 0.5;
      box.y0 -= Math.max(g.ry, 0.6) + 0.5;
      box.y1 += Math.max(g.ry, 0.6) + 0.5;
      return boxOf([...g.temples.flatMap((s) => [s.a, s.b]), g.bridge.a, g.bridge.b], 0.5, box);
    }
    case "mug": {
      const m = set.mug;
      return { x0: m.top.x - m.r1 - 0.6, y0: m.top.y - m.r1 * m.flat - 0.6, x1: m.top.x + m.r1 + 3.6, y1: m.bottom.y + m.r0 * m.flat + 0.6 };
    }
    case "notePad":
      return boxOf([...solidPoints(set.notePad.pad), set.notePad.pen.body.a, set.notePad.pen.body.b], 1.1);
  }
}

/** 转椅画到的范围；`shadow` 连影子一起算。 */
export function chairBounds(g: ChairGeometry, shadow = true): Box {
  const box = boxOf([...solidPoints(g.backrest), ...solidPoints(g.seat), ...g.legs], 3);
  boxOf(g.wheels, 3.5, box);
  if (shadow) boxOf([{ x: g.shadow.c.x - g.shadow.rx, y: g.shadow.c.y - g.shadow.ry }, { x: g.shadow.c.x + g.shadow.rx, y: g.shadow.c.y + g.shadow.ry }], 1, box);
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
