import type { Vec2 } from "../core/math";
import type { HeadFrame } from "../rig/solve";
import type { Outfit, StrandEdge } from "../scene/wear";
import type { Sprite, SpriteStore } from "./images";

/** 带子绕到身后去的那一头补的一道边线：占带子宽度的几成（和贴图上下两道边一样粗）。 */
const STRAND_EDGE = 0.16;

/** 画一身穿戴（scene/wear.ts）：每件一张贴图，按它现在怎么摆的变换画；有带子的先画带子。贴图没加载的不画。 */
export function paintOutfit(ctx: CanvasRenderingContext2D, outfit: Outfit, head: HeadFrame, sprites: SpriteStore, ink: string): void {
  for (const item of outfit.items) {
    const { sprite: key, w, h, origin, strap } = item.spec;
    const ribbon = strap && sprites.get(strap.sprite);
    if (ribbon) for (const strand of item.strands(head)) paintStrand(ctx, ribbon, strand, strap.width * STRAND_EDGE * head.scale, ink);
    const sprite = sprites.get(key);
    if (!sprite) continue;
    const { o, x, y } = item.frame(head);
    ctx.save();
    ctx.transform(x.x, x.y, y.x, y.y, o.x, o.y);
    ctx.drawImage(sprite.image, -origin.x, -origin.y, w, h);
    ctx.restore();
  }
}

/**
 * 一股带子：把平放的那条贴图横着切成一截一截，每截贴到自己那一小块平行四边形上。
 * 每截往后多画一点，压在下一截底下，接缝不露白。
 */
function paintStrand(ctx: CanvasRenderingContext2D, ribbon: Sprite, edges: readonly StrandEdge[], line: number, ink: string): void {
  const cuts = edges.length - 1;
  const step = ribbon.width / cuts;
  for (let i = 0; i < cuts; i += 1) {
    const [a, b] = edges[i];
    const [c, d] = edges[i + 1];
    const along = { x: (c.x - a.x) / step, y: (c.y - a.y) / step };
    const down = across(a, b, c, d, ribbon.height);
    const from = i * step;
    const wide = Math.min(ribbon.width - from, step * 1.35);
    ctx.save();
    ctx.transform(along.x, along.y, down.x, down.y, a.x, a.y);
    ctx.drawImage(ribbon.image, from, 0, wide, ribbon.height, 0, 0, wide, ribbon.height);
    ctx.restore();
  }
  const [[top, bottom]] = edges;
  ctx.beginPath();
  ctx.moveTo(top.x, top.y);
  ctx.lineTo(bottom.x, bottom.y);
  ctx.lineCap = "round";
  ctx.lineWidth = line;
  ctx.strokeStyle = ink;
  ctx.stroke();
}

/** 这一截从上沿到下沿（每个贴图像素）：两头的平均。 */
const across = (a: Vec2, b: Vec2, c: Vec2, d: Vec2, height: number): Vec2 => ({
  x: (b.x - a.x + d.x - c.x) / 2 / height,
  y: (b.y - a.y + d.y - c.y) / 2 / height,
});
