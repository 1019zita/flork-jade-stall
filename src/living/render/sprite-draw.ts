import type { Vec2 } from "../core/math";
import type { Sprite } from "./images";

/** 把贴图的 `anchor`（图像像素）放到世界点 `at`，按 `scale` 缩放、`angle` 旋转；`fx` = -1 水平翻转。 */
export function drawSprite(
  ctx: CanvasRenderingContext2D,
  sprite: Sprite | null,
  at: Vec2,
  anchor: Vec2,
  scale: number,
  angle = 0,
  fx = 1,
  alpha = 1,
): void {
  if (!sprite) return;
  ctx.save();
  ctx.translate(at.x, at.y);
  if (angle) ctx.rotate(angle);
  ctx.scale(scale * fx, scale);
  if (alpha < 1) ctx.globalAlpha *= alpha;
  ctx.drawImage(sprite.image, -anchor.x, -anchor.y);
  ctx.restore();
}

/** 把图集里的一格（像素：左上角、边长）的正中放到世界点 `at`，按 `scale` 缩放、`angle` 旋转。 */
export function drawCell(ctx: CanvasRenderingContext2D, sprite: Sprite, cell: { x: number; y: number; size: number }, at: Vec2, scale: number, angle = 0): void {
  const { x, y, size } = cell;
  ctx.save();
  ctx.translate(at.x, at.y);
  if (angle) ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.drawImage(sprite.image, x, y, size, size, -size / 2, -size / 2, size, size);
  ctx.restore();
}
