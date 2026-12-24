import type { HeadFrame } from "../rig/solve";
import type { Outfit } from "../scene/wear";
import type { SpriteStore } from "./images";

/** 画一身穿戴（scene/wear.ts）：每件一张贴图，按它现在怎么摆的变换画。贴图没加载的不画。 */
export function paintOutfit(ctx: CanvasRenderingContext2D, outfit: Outfit, head: HeadFrame, sprites: SpriteStore): void {
  for (const item of outfit.items) {
    const { sprite: key, w, h, origin } = item.spec;
    const sprite = sprites.get(key);
    if (!sprite) continue;
    const { o, x, y } = item.frame(head);
    ctx.save();
    ctx.transform(x.x, x.y, y.x, y.y, o.x, o.y);
    ctx.drawImage(sprite.image, -origin.x, -origin.y, w, h);
    ctx.restore();
  }
}
