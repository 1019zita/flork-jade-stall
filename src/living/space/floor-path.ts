import { clamp01, lerp, type Vec2 } from "../core/math";
import type { ObliqueCamera, Vec3 } from "./camera";

/** 地面上的一点（世界坐标，高度为 0）。 */
export interface FloorPoint {
  x: number;
  z: number;
}

/**
 * 走道：世界地面上的一条折线（B 形态里访客走进来的路线）。
 *
 * 运动层只沿屏幕 x 走，脚底高度由 floorAt(x) 给出，摊位的坡道也是这样。所以走道投影到屏幕后 x 必须严格单调，
 * 每个屏幕 x 才能恰好对应走道上的一个点：它的屏幕 y 是脚底高度，地面纵深用来和桌子之类的方块排前后。
 * 投影是线性的，所以在一段直走道上按屏幕 x 线性插值得到的就是精确值。
 */
export class FloorPath {
  /** 投影后的屏幕点，x 从左到右。 */
  private readonly screen: Vec2[];
  private readonly world: FloorPoint[];
  private readonly depths: number[];

  constructor(camera: ObliqueCamera, points: readonly FloorPoint[]) {
    if (points.length < 2) throw new Error("FloorPath: need at least two points");
    const world = points.map((p) => ({ x: p.x, z: p.z }));
    let screen = world.map((p) => camera.project({ x: p.x, y: 0, z: p.z }));
    if (screen[screen.length - 1].x < screen[0].x) {
      world.reverse();
      screen = screen.reverse();
    }
    for (let i = 1; i < screen.length; i++) {
      if (!(screen[i].x - screen[i - 1].x > 1e-9)) throw new Error("FloorPath: the path must run strictly left-to-right on screen");
    }
    this.world = world;
    this.screen = screen;
    this.depths = world.map((p) => camera.depth(p.x, p.z));
  }

  /** 走道在屏幕上的左右两端。 */
  get left(): number {
    return this.screen[0].x;
  }

  get right(): number {
    return this.screen[this.screen.length - 1].x;
  }

  /** 屏幕 x 处脚底的屏幕 y。超出两端时取端点的值。 */
  floorAt(x: number): number {
    const { i, t } = this.locate(x);
    return lerp(this.screen[i].y, this.screen[i + 1].y, t);
  }

  /** 屏幕 x 处的地面纵深（越大越远）。 */
  depthAt(x: number): number {
    const { i, t } = this.locate(x);
    return lerp(this.depths[i], this.depths[i + 1], t);
  }

  /** 屏幕 x 处走道上的世界点。 */
  pointAt(x: number): Vec3 {
    const { i, t } = this.locate(x);
    const a = this.world[i];
    const b = this.world[i + 1];
    return { x: lerp(a.x, b.x, t), y: 0, z: lerp(a.z, b.z, t) };
  }

  private locate(x: number): { i: number; t: number } {
    const s = this.screen;
    let i = 0;
    while (i < s.length - 2 && x > s[i + 1].x) i++;
    const t = (x - s[i].x) / (s[i + 1].x - s[i].x);
    return { i, t: clamp01(t) };
  }
}
