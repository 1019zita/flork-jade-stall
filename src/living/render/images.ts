/**
 * 场景贴图与 alpha 命中掩码。
 *
 * 手绘道具、桌子、气泡仍沿用用户的 PNG 资产；角色本体则完全由 rig 现算。
 * 每张图在加载时下采样出一张 alpha 掩码，用于“只有点到不透明像素才可交互”的鼠标穿透判定。
 */

export interface Sprite {
  readonly url: string;
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  /** 1/MASK_STEP 分辨率的 alpha 掩码（0–255）。 */
  readonly mask: Uint8Array;
  readonly maskWidth: number;
  readonly maskHeight: number;
  /** 不透明像素的包围盒（图像像素）：道具连同手越过桌沿时按它判断有没有完全露出来。 */
  readonly bbox: { x0: number; y0: number; x1: number; y1: number };
}

const MASK_STEP = 4;

export async function loadSprite(url: string): Promise<Sprite> {
  const image = new Image();
  // 只等加载完成（onload），不等 image.decode()：页面隐藏/窗口最小化时 Chromium 会推迟解码，
  // decode() 的 promise 可能一直不返回，整个应用就卡在启动。drawImage 会按需同步解码。
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error(`sprite failed to load: ${url}`));
    image.src = url;
  });
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const maskWidth = Math.max(1, Math.ceil(width / MASK_STEP));
  const maskHeight = Math.max(1, Math.ceil(height / MASK_STEP));
  const canvas = document.createElement("canvas");
  canvas.width = maskWidth;
  canvas.height = maskHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const mask = new Uint8Array(maskWidth * maskHeight);
  if (ctx) {
    ctx.drawImage(image, 0, 0, maskWidth, maskHeight);
    const data = ctx.getImageData(0, 0, maskWidth, maskHeight).data;
    for (let i = 0; i < mask.length; i += 1) mask[i] = data[i * 4 + 3];
  }
  let x0 = maskWidth;
  let y0 = maskHeight;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < maskHeight; y += 1) {
    for (let x = 0; x < maskWidth; x += 1) {
      if (mask[y * maskWidth + x] < 90) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const bbox = x1 < 0 ? { x0: 0, y0: 0, x1: width, y1: height } : { x0: x0 * MASK_STEP, y0: y0 * MASK_STEP, x1: Math.min(width, (x1 + 1) * MASK_STEP), y1: Math.min(height, (y1 + 1) * MASK_STEP) };
  return { url, image, width, height, mask, maskWidth, maskHeight, bbox };
}

/** 图像像素坐标处的不透明度（0–1）。 */
export function spriteAlpha(sprite: Sprite, x: number, y: number): number {
  const mx = Math.floor(x / MASK_STEP);
  const my = Math.floor(y / MASK_STEP);
  if (mx < 0 || my < 0 || mx >= sprite.maskWidth || my >= sprite.maskHeight) return 0;
  return sprite.mask[my * sprite.maskWidth + mx] / 255;
}

/** 带外扩半径的命中：中心或四邻域任一点不透明即算命中。 */
export function spriteHit(sprite: Sprite, x: number, y: number, padPx: number, threshold = 0.35): boolean {
  if (spriteAlpha(sprite, x, y) >= threshold) return true;
  if (padPx <= 0) return false;
  return (
    spriteAlpha(sprite, x + padPx, y) >= threshold ||
    spriteAlpha(sprite, x - padPx, y) >= threshold ||
    spriteAlpha(sprite, x, y + padPx) >= threshold ||
    spriteAlpha(sprite, x, y - padPx) >= threshold
  );
}

export class SpriteStore {
  private readonly sprites = new Map<string, Sprite>();

  /** 一组图一起加载。`onProgress` 一开始报一次 0，之后每张图落地（成功或失败）报一次：网页版翻面时控制台用它说“还在准备”。 */
  async loadAll(urls: Readonly<Record<string, string>>, onProgress?: (done: number, total: number) => void): Promise<void> {
    const entries = Object.entries(urls);
    let done = 0;
    onProgress?.(0, entries.length);
    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          this.sprites.set(key, await loadSprite(url));
        } catch (error) {
          console.warn(`[living] sprite ${key} failed to load`, error);
        }
        done += 1;
        onProgress?.(done, entries.length);
      }),
    );
  }

  get(key: string): Sprite | null {
    return this.sprites.get(key) ?? null;
  }
}
