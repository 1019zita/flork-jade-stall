/**
 * 玉料贴图栅格化（纯函数，不依赖 DOM，可在测试里直接跑）。
 *
 * 每块石头只栅格化 5 张归一化材质贴图（外皮、背面皮、切面、浅层、深层），
 * 之后的所有表现——转动、开窗、切开、取料、成品——都只是用不同的仿射映射和裁剪路径去“贴”这几张图。
 */
import { clamp, smoothstep } from "../core/math";
import { noise2 } from "../core/random";
import { fbm, interiorAt, mixRGB, skinAt, type JadeStone } from "./material";
import type { RGB } from "./catalog";

export type TextureKind = "skin" | "skinBack" | "face" | "under" | "underDeep";

/** 贴图覆盖的归一化范围：[-TEX_EXTENT, TEX_EXTENT]²。 */
export const TEX_EXTENT = 1.15;
export const TEX_SIZE = 160;

export interface Raster {
  kind: TextureKind;
  size: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

const darker = (c: RGB, k: number): RGB => [c[0] * (1 - k), c[1] * (1 - k * 0.85), c[2] * (1 - k)];
const lighter = (c: RGB, k: number): RGB => mixRGB(c, [255, 255, 255], k);

/**
 * 水彩处理：大块晕染的深浅两层、色块边缘的积色、纸纹。
 * 与手绘贴图（灰石、抛光玉）的笔触一致，而不是平滑的程序化噪声。
 */
export function watercolor(c: RGB, u: number, v: number, seed: number, strength: number): RGB {
  const blot = fbm(u * 2.1 + 3.1, v * 2.1 - 1.7, seed + 401);
  const t = smoothstep(-0.02, 0.16, blot);
  let out = mixRGB(c, darker(c, 0.12), t * strength);
  out = mixRGB(out, lighter(out, 0.12), (1 - t) * strength * 0.5);
  // 色块边缘的积色：只有一条细而淡的深边，像水彩干透后留下的水渍线。
  const edge = 1 - smoothstep(0, 0.03, Math.abs(blot - 0.07));
  out = mixRGB(out, darker(out, 0.2), edge * strength * 0.4);
  const grain = noise2(u * 70, v * 70, seed + 9) * 4 + noise2(u * 23, v * 23, seed + 13) * 3;
  return [out[0] + grain, out[1] + grain, out[2] + grain];
}

export function sampleTexture(stone: JadeStone, kind: TextureKind, u: number, v: number): RGB {
  switch (kind) {
    case "skin":
      return watercolor(skinAt(stone, u, v).rgb, u, v, stone.noise, 1);
    case "skinBack":
      // 背面：同一块皮的另一处（噪声场平移），松花、蟒带、皮裂都随之不同。
      return watercolor(skinAt(stone, -u + 2.7, v + 1.9).rgb, u + 5, v, stone.noise, 1);
    case "face":
      return watercolor(interiorAt(stone, u, v).rgb, u, v, stone.noise + 7, 0.75);
    case "under":
      return watercolor(interiorAt(stone, u, v, { radius: 0.96 }).rgb, u, v, stone.noise + 7, 0.6);
    case "underDeep":
      return watercolor(interiorAt(stone, u, v, { radius: 0.72 }).rgb, u, v, stone.noise + 7, 0.6);
  }
}

export function rasterize(stone: JadeStone, kind: TextureKind, size = TEX_SIZE): Raster {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let j = 0; j < size; j += 1) {
    const v = ((j + 0.5) / size) * 2 * TEX_EXTENT - TEX_EXTENT;
    for (let i = 0; i < size; i += 1) {
      const u = ((i + 0.5) / size) * 2 * TEX_EXTENT - TEX_EXTENT;
      const c = sampleTexture(stone, kind, u, v);
      const k = (j * size + i) * 4;
      data[k] = clamp(c[0], 0, 255);
      data[k + 1] = clamp(c[1], 0, 255);
      data[k + 2] = clamp(c[2], 0, 255);
      data[k + 3] = 255;
    }
  }
  return { kind, size, data };
}
