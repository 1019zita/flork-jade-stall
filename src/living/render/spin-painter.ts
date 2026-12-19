import { clamp01, mix, smoothstep, TAU, type Vec2 } from "../core/math";
import { rainbowFlow } from "../motion/spin-recovery";
import type { CharacterGeometry, HeadFrame } from "../rig/solve";
import type { SpinRecovery } from "../scene/stall-scene";

const COLORS = ["#ff6475", "#ffac50", "#ffe663", "#73dc97", "#56d9ee", "#6c9eff", "#b895fa"];
const TRAVEL = 0.22;
// 从竖直方向朝面前偏 15°，朝左时由头部坐标系镜像到左下。
const RAINBOW_SLOPE = Math.tan(15 * Math.PI / 180);

function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  for (let i = 1; i < 8; i++) {
    const a = (i - 2) * Math.PI / 4;
    const d = i % 2 ? r * 0.35 : r;
    ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

/** 彩虹在身体背后起笔，由真实的嘴部缺口裁出喷口。彩带的每一截保留喷出那一刻的粗细。 */
function rainbow(ctx: CanvasRenderingContext2D, t: number, height: number): void {
  const crossSections: { points: Vec2[]; flow: number }[] = [];
  const reach = height * RAINBOW_SLOPE;
  const normalLength = Math.hypot(1, RAINBOW_SLOPE);
  for (let i = -12; i <= 28; i++) {
    const u = i / 28;
    const age = t - Math.max(0, u) * TRAVEL;
    const flow = rainbowFlow(age) * smoothstep(-0.43, -0.19, u);
    const y = u < 0 ? 26 * u : height * (0.43 * u + 0.57 * u * u);
    // 保留彩带中段的轻微波动，嘴和落点始终对齐。
    const x = y * RAINBOW_SLOPE + Math.sin(12 * u - t * 19) * Math.max(0, u) * (1 - u) * 1.8;
    const width = (4.7 + u * 2.7 + 0.45 * Math.sin(age * 26)) * Math.sqrt(flow);
    const k = width / normalLength;
    const row: Vec2[] = [];
    for (let j = 0; j <= COLORS.length; j++) {
      const d = k * (1 - (2 * j) / COLORS.length);
      row.push({ x: x + d, y: Math.min(height, y - d * RAINBOW_SLOPE) });
    }
    crossSections.push({ points: row, flow });
  }

  // 分开画断流处，避免两股彩虹之间留下一条墨线。
  const strip = (a: number, b: number, start: number, end: number): void => {
    ctx.beginPath();
    for (let i = start; i <= end; i++) {
      const p = crossSections[i].points[a];
      if (i === start) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    for (let i = end; i >= start; i--) {
      const p = crossSections[i].points[b];
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
  };
  for (let i = 0; i < crossSections.length; i++) {
    if (crossSections[i].flow <= 0) continue;
    const start = Math.max(0, i - 1);
    while (i < crossSections.length && crossSections[i].flow > 0) i++;
    const end = Math.min(i, crossSections.length - 1);
    // 从外到内叠色，边界不会透出透明画布的底色。
    for (let j = 0; j < COLORS.length; j++) {
      strip(j, COLORS.length, start, end);
      ctx.fillStyle = COLORS[j];
      ctx.fill();
    }
    strip(0, COLORS.length, start, end);
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }
  // 两道流动反光，带出向下的速度。
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 2; i++) {
    const n = 14 + Math.floor(((t * 3 + i * 0.58) % 1) * 22);
    if (crossSections[n].flow < 0.65) continue;
    ctx.beginPath();
    for (let j = 0; j <= 3; j++) {
      const point = crossSections[n + j].points[1 + 4 * i];
      if (!j) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();
  }
  ctx.restore();

  const splash = smoothstep(TRAVEL, TRAVEL + 0.12, t) * (1 - smoothstep(1.47, 1.68, t));
  if (splash <= 0) return;
  ctx.globalAlpha = splash;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.ellipse(reach, height, 13 * splash, 3, 0, 0, TAU);
  ctx.fillStyle = "#98e5fa";
  ctx.fill();
  ctx.stroke();
  for (let i = 0; i < 10; i++) {
    const u = (t * (2.5 + (i % 3) * 0.26) + i * 0.37) % 1;
    const dx = (i % 2 ? 1 : -1) * (4 + (9 + i * 0.6) * u);
    const dy = (7 + (i % 4) * 2) * 4 * u * (1 - u);
    ctx.fillStyle = COLORS[i % COLORS.length];
    ctx.beginPath();
    ctx.ellipse(reach + dx, height - dy, 1.35, 2.1, dx * 0.07, 0, TAU);
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = "#fffbe2";
  star(ctx, reach + 9, height - 18, 3 + Math.sin(24 * t));
  star(ctx, reach - 16, height - 7, 2.5 - Math.sin(24 * t));
}

export function paintSpin(ctx: CanvasRenderingContext2D, state: SpinRecovery, geo: CharacterGeometry, floor: number, ink: string): void {
  const head = geo.head;
  const t = state.age;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.95;
  if (state.phase === "brace" || state.phase === "rainbow" || state.phase === "wipe") {
    ctx.beginPath();
    ctx.moveTo(head.upperLip.x, head.upperLip.y);
    for (let i = head.lipStart + 1; i <= head.lipEnd; i++) ctx.lineTo(geo.contour[i].x, geo.contour[i].y);
    ctx.closePath();
    ctx.fillStyle = "#422d42";
    ctx.fill();
  }
  if (state.phase === "dizzy" || state.phase === "brace") {
    ctx.translate(head.top.x, head.top.y - head.scale * 9);
    ctx.scale(head.scale, head.scale);
    const clock = state.phase === "brace" ? t + 0.56 : t;
    ctx.globalAlpha = smoothstep(0.09, 0.28, clock) * (1 - smoothstep(0.74, 1.04, clock));
    ctx.beginPath();
    ctx.ellipse(0, 0, 21, 4.2, -0.1, 0.4, 5.95);
    ctx.stroke();
    for (let i = 0; i < 3; i++) {
      const a = clock * 9 + (i * TAU) / 3;
      ctx.fillStyle = i === 1 ? "#ffb55e" : "#ffe568";
      star(ctx, Math.cos(a) * 21, Math.sin(a) * 4.2 - Math.cos(a) * 2, 3.8 + Math.sin(a));
    }
  } else if (state.phase === "rainbow") {
    const lip = mix(head.mouth, head.upperLip, 0.5);
    ctx.translate(lip.x, lip.y);
    ctx.scale(head.mirror * head.scale, head.scale);
    rainbow(ctx, t, Math.max(4, (floor - lip.y) / head.scale - 4));
  }
  ctx.restore();
}

/** 最后一点彩虹挂在嘴角，随着手指掠过消失。 */
export function paintLipDrop(ctx: CanvasRenderingContext2D, head: HeadFrame, t: number): void {
  const k = clamp01(1 - smoothstep(0.53, 0.7, t));
  if (!k) return;
  ctx.save();
  ctx.translate(head.mouth.x, head.mouth.y);
  ctx.scale(head.mirror * head.scale * k, head.scale * k);
  for (let i = 0; i < 3; i++) {
    ctx.strokeStyle = COLORS[i * 2];
    ctx.lineWidth = 1.65;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-4 + i * 1.6, 0);
    ctx.lineTo(-4 + i * 1.6, i === 1 ? 4 : 2);
    ctx.stroke();
  }
  ctx.restore();
}
