import type { Vec2 } from "../core/math";
import type { ObliqueCamera, Vec3 } from "./camera";

/**
 * 方块道具（B 形态的桌子、转椅、显示器……）：在一个局部坐标系里按范围描述，
 * 画的时候只取朝镜头的面，再按法线分成顶面、左侧面、右侧面三种深浅。
 *
 * 局部坐标：u 沿道具的朝向，y 朝上，v 沿朝向的左手侧。
 */

/** 局部坐标 → 世界坐标。 */
export type Basis = (u: number, y: number, v: number) => Vec3;

/** 世界坐标本身：u = X，v = Z。 */
export const WORLD_BASIS: Basis = (u, y, v) => ({ x: u, y, z: v });

/** 立在地面 (x, z)、朝向 yaw 的局部坐标系。yaw 以 +X 为 0，+Z 为 90°。 */
export function yawBasis(x: number, z: number, yaw: number): Basis {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return (u, y, v) => ({ x: x + u * c - v * s, y, z: z + u * s + v * c });
}

/** 盒子在局部坐标里的范围。某一维厚度为 0 时就是一块薄板，只画朝镜头的那一面。 */
export type Extent = readonly [u0: number, u1: number, y0: number, y1: number, v0: number, v1: number];

export type Tone = "top" | "left" | "right";

export interface Face {
  /** 屏幕上的四个角，沿面的边依次排列。 */
  points: Vec2[];
  /** 世界坐标里的外法线（单位长）。 */
  normal: Vec3;
  tone: Tone;
}

/** 六个面：四个角的编号（第 0/1/2 位分别选 u/y/v 的上界）和局部的朝外方向。 */
const FACES: ReadonlyArray<{ corners: readonly [number, number, number, number]; out: readonly [number, number, number] }> = [
  { corners: [2, 3, 7, 6], out: [0, 1, 0] },
  { corners: [0, 1, 5, 4], out: [0, -1, 0] },
  { corners: [0, 1, 3, 2], out: [0, 0, -1] },
  { corners: [4, 5, 7, 6], out: [0, 0, 1] },
  { corners: [0, 4, 6, 2], out: [-1, 0, 0] },
  { corners: [1, 5, 7, 3], out: [1, 0, 0] },
];

/**
 * 盒子朝镜头的面。凸体朝镜头的面在屏幕上互不重叠，正好拼成它的外轮廓，所以先画哪个都一样。
 *
 * 法线用面上两条边的叉积，所以 basis 带俯仰（比如后仰的椅背）也照样对。
 */
export function boxFaces(camera: ObliqueCamera, basis: Basis, extent: Extent): Face[] {
  const [u0, u1, y0, y1, v0, v1] = extent;
  if (u1 < u0 || y1 < y0 || v1 < v0) throw new Error("boxFaces: extent must be [min, max] on every axis");
  const corners: Vec3[] = [];
  for (let i = 0; i < 8; i++) corners.push(basis(i & 1 ? u1 : u0, i & 2 ? y1 : y0, i & 4 ? v1 : v0));
  const cu = (u0 + u1) / 2;
  const cy = (y0 + y1) / 2;
  const cv = (v0 + v1) / 2;
  const center = basis(cu, cy, cv);

  const faces: Face[] = [];
  for (const { corners: idx, out } of FACES) {
    const w = idx.map((i) => corners[i]);
    let n = cross(sub(w[1], w[0]), sub(w[3], w[0]));
    const len = Math.hypot(n.x, n.y, n.z);
    if (len < 1e-12) continue; // 薄板的侧边：面积为 0，不画。
    // 叉积的正负取决于角的顺序：按局部的朝外方向把它翻到外侧。
    const hint = sub(basis(cu + out[0], cy + out[1], cv + out[2]), center);
    const sign = dot(n, hint) < 0 ? -1 : 1;
    n = { x: (n.x / len) * sign, y: (n.y / len) * sign, z: (n.z / len) * sign };
    if (!camera.faces(n)) continue;
    faces.push({
      points: w.map((p) => camera.project(p)),
      normal: n,
      tone: n.y > 0.7 ? "top" : camera.screenSide(n) < 0 ? "left" : "right",
    });
  }
  return faces;
}

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
