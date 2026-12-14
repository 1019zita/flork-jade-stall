import type { Vec2 } from "../core/math";
import { EXPRESSIONS, GESTURES, MARK_IDS, SHEET_EXPRESSIONS, type ExpressionId, type MarkId } from "../motion/expressions";
import { CharacterPainter } from "../render/character-painter";
import { MarksPainter } from "../render/marks-painter";
import { restPose, type Pose } from "../rig/pose";
import { solveCharacter } from "../rig/solve";

/** 不经过弹簧，直接把表情目标写进姿态（用于静态对照表与测试）。 */
export function poseForExpression(id: ExpressionId, root: Vec2, facing = 1): Pose {
  const expr = EXPRESSIONS[id];
  const pose = restPose(root, facing);
  Object.assign(pose, expr.face);
  pose.squash = expr.posture?.squash ?? 0;
  pose.lean = (expr.posture?.lean ?? 0) * facing;
  pose.headTilt = (expr.posture?.headTilt ?? 0) * facing;
  pose.lookX = (expr.gaze?.x ?? 0) * facing;
  pose.lookY = expr.gaze?.y ?? 0;
  const gesture = GESTURES[expr.gesture ?? "rest"];
  for (const side of ["L", "R"] as const) {
    const local = gesture[side];
    if (local) pose.hands[side] = { x: root.x + local.x * facing, y: root.y + local.y };
    pose.spread[side] = expr.spread ?? 0;
  }
  return pose;
}

export function marksForExpression(id: ExpressionId): Record<MarkId, number> {
  const marks = Object.fromEntries(MARK_IDS.map((m) => [m, 0])) as Record<MarkId, number>;
  Object.assign(marks, EXPRESSIONS[id].marks ?? {});
  return marks;
}

/**
 * 用 rig 重新生成母版《expression logic》对照表：12 个表情全部来自同一组参数。
 * 地址：`living.html?gallery`。
 */
export function mountExpressionGallery(host: HTMLElement): void {
  const params = new URLSearchParams(location.search);
  const only = params.get("only") as ExpressionId | null;
  const list: readonly ExpressionId[] = only && only in EXPRESSIONS ? [only] : SHEET_EXPRESSIONS;
  const cols = Math.min(4, list.length);
  const rows = Math.ceil(list.length / cols);
  const cellW = 150;
  const cellH = 170;
  const zoom = Number(params.get("zoom") ?? "0");
  const scale = zoom > 0 ? zoom : Math.min(1.9, (window.innerWidth - 16) / (cols * cellW), (window.innerHeight - 8) / (rows * cellH));
  const canvas = document.createElement("canvas");
  const dpr = window.devicePixelRatio || 1;
  canvas.width = cols * cellW * scale * dpr;
  canvas.height = rows * cellH * scale * dpr;
  canvas.style.width = `${cols * cellW * scale}px`;
  canvas.style.height = `${rows * cellH * scale}px`;
  canvas.style.background = "#fbfaf6";
  host.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const painter = new CharacterPainter();
  const marks = new MarksPainter();
  const facing = new URLSearchParams(location.search).get("facing") === "left" ? -1 : 1;

  const draw = (time: number): void => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    list.forEach((id, index) => {
      const cx = (index % cols) * cellW + cellW / 2;
      const cy = Math.floor(index / cols) * cellH + 132;
      const pose = poseForExpression(id, { x: cx - 4 * facing, y: cy - 26 }, facing);
      const geo = solveCharacter(pose);
      painter.whole(ctx, geo, time);
      marks.paint(ctx, geo, marksForExpression(id), time);
      ctx.fillStyle = "#555";
      ctx.font = '12px "Segoe Print", "Comic Sans MS", cursive';
      ctx.textAlign = "center";
      ctx.fillText(`${id} · ${EXPRESSIONS[id].label}`, cx, cy + 26);
    });
  };
  const loop = (now: number): void => {
    draw(now / 1000);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
