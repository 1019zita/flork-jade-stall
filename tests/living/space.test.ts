import { describe, expect, it } from "vitest";
import type { Vec2 } from "../../src/living/core/math";
import { Rng } from "../../src/living/core/random";
import { ObliqueCamera, OFFICE_CAMERA_ANGLES, type Vec3 } from "../../src/living/space/camera";
import { FloorPath } from "../../src/living/space/floor-path";
import { boxFaces, WORLD_BASIS, yawBasis, type Basis, type Extent } from "../../src/living/space/solids";

const office = () => new ObliqueCamera(OFFICE_CAMERA_ANGLES.yaw, OFFICE_CAMERA_ANGLES.pitch, { x: 120, y: 200 });

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
const expectVec = (a: Vec2 | Vec3, b: Vec2 | Vec3, eps = 1e-9) => {
  for (const k of Object.keys(b) as (keyof typeof b)[]) expect(near(a[k] as number, b[k] as number, eps), `${String(k)}: ${a[k]} vs ${b[k]}`).toBe(true);
};

/** 多边形面积（顶点按顺序，正负都取绝对值）。 */
function area(pts: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a.x * b.y - a.y * b.x;
  }
  return Math.abs(s) / 2;
}

/** 凸包（单调链）。 */
function hull(points: Vec2[]): Vec2[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const turn = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Vec2[]) => {
    const out: Vec2[] = [];
    for (const q of list) {
      while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half([...p].reverse())];
}

/** 绕 (u, y) = (pu, py) 的水平轴转 a（测试里模拟后仰的椅背）。 */
const tilted = (basis: Basis, pu: number, py: number, a: number): Basis => (u, y, v) => {
  const du = u - pu;
  const dy = y - py;
  return basis(pu + du * Math.cos(a) - dy * Math.sin(a), py + du * Math.sin(a) + dy * Math.cos(a), v);
};

describe("ObliqueCamera", () => {
  it("projects every point on a line of sight to the same screen point", () => {
    const cam = office();
    const rng = new Rng(3);
    for (let k = 0; k < 50; k++) {
      const p = { x: rng.range(-200, 200), y: rng.range(0, 120), z: rng.range(-200, 200) };
      const t = rng.range(-300, 300);
      const q = { x: p.x + cam.view.x * t, y: p.y + cam.view.y * t, z: p.z + cam.view.z * t };
      expectVec(cam.project(q), cam.project(p));
    }
    expect(near(Math.hypot(cam.view.x, cam.view.y, cam.view.z), 1)).toBe(true);
  });

  it("unprojects onto any horizontal plane and back", () => {
    const cam = office();
    const rng = new Rng(4);
    for (let k = 0; k < 50; k++) {
      const p = { x: rng.range(-200, 200), y: rng.range(0, 120), z: rng.range(-200, 200) };
      expectVec(cam.unproject(cam.project(p), p.y), p);
      const s = { x: rng.range(-300, 300), y: rng.range(-300, 300) };
      const h = rng.range(0, 80);
      expectVec(cam.project(cam.unproject(s, h)), s);
    }
  });

  it("puts farther floor points higher on screen, so feet still sort by their y", () => {
    const cam = office();
    const rng = new Rng(5);
    for (let k = 0; k < 50; k++) {
      const x = rng.range(-200, 200);
      const z = rng.range(-200, 200);
      const y = rng.range(0, 60);
      const s = cam.project({ x, y, z });
      expect(near(s.y, cam.origin.y - Math.sin(cam.pitch) * cam.depth(x, z) - Math.cos(cam.pitch) * y)).toBe(true);
    }
    // 沿视线往里走，纵深变大。
    expect(cam.depth(cam.view.x, cam.view.z)).toBeGreaterThan(0);
  });

  it("sees tops and the near sides of the desk, and tells left faces from right ones", () => {
    const cam = office();
    expect(cam.faces({ x: 0, y: 1, z: 0 })).toBe(true);
    expect(cam.faces({ x: 0, y: -1, z: 0 })).toBe(false);
    expect(cam.faces({ x: 1, y: 0, z: 0 })).toBe(true);
    expect(cam.faces({ x: -1, y: 0, z: 0 })).toBe(false);
    expect(cam.faces({ x: 0, y: 0, z: -1 })).toBe(true);
    expect(cam.faces({ x: 0, y: 0, z: 1 })).toBe(false);
    expect(cam.screenSide({ x: 1, y: 0, z: 0 })).toBe(1);
    expect(cam.screenSide({ x: 0, y: 0, z: -1 })).toBe(-1);
  });

  it("rejects a pitch that is not looking down", () => {
    expect(() => new ObliqueCamera(0.5, 0)).toThrow();
    expect(() => new ObliqueCamera(0.5, Math.PI / 2)).toThrow();
  });
});

describe("boxFaces", () => {
  it("shows the top, the +X side and the -Z side of a world-aligned box", () => {
    const faces = boxFaces(office(), WORLD_BASIS, [0, 70, 0, 72, 0, 75]);
    expect(faces.map((f) => f.tone)).toEqual(["top", "left", "right"]);
    expectVec(faces[0].normal, { x: 0, y: 1, z: 0 });
    expectVec(faces[1].normal, { x: 0, y: 0, z: -1 });
    expectVec(faces[2].normal, { x: 1, y: 0, z: 0 });
  });

  it("covers exactly the box outline with its visible faces, at any yaw and tilt", () => {
    const cam = office();
    const rng = new Rng(9);
    for (let k = 0; k < 300; k++) {
      const yawed = yawBasis(rng.range(-80, 80), rng.range(-80, 80), rng.range(-Math.PI, Math.PI));
      const basis = k % 2 ? tilted(yawed, rng.range(-20, 20), rng.range(0, 40), rng.range(-0.6, 0.6)) : yawed;
      const u0 = rng.range(-30, 30);
      const y0 = rng.range(0, 40);
      const v0 = rng.range(-30, 30);
      const extent: Extent = [u0, u0 + rng.range(1, 40), y0, y0 + rng.range(1, 40), v0, v0 + rng.range(1, 40)];
      const faces = boxFaces(cam, basis, extent);
      expect(faces.length).toBeGreaterThanOrEqual(1);
      expect(faces.length).toBeLessThanOrEqual(3);
      const corners: Vec2[] = [];
      for (let i = 0; i < 8; i++) corners.push(cam.project(basis(extent[i & 1], extent[2 + ((i >> 1) & 1)], extent[4 + ((i >> 2) & 1)])));
      const covered = faces.reduce((s, f) => s + area(f.points), 0);
      expect(near(covered, area(hull(corners)), 1e-7), `box ${k}: ${covered} vs ${area(hull(corners))}`).toBe(true);
      for (const f of faces) expect(cam.faces(f.normal)).toBe(true);
    }
  });

  it("draws a zero-thickness panel once, on the side facing the camera", () => {
    const cam = office();
    for (const yaw of [0.3, 1.9, -2.4]) {
      const faces = boxFaces(cam, yawBasis(10, 20, yaw), [0, 0, 0, 30, -15, 15]);
      expect(faces).toHaveLength(1);
      expect(cam.faces(faces[0].normal)).toBe(true);
    }
  });
});

describe("FloorPath", () => {
  const cam = office();
  // 从左边进来，拐个弯走到桌子右前方：投影后 x 一路向右。
  const lane = [
    { x: -120, z: 60 },
    { x: -40, z: 20 },
    { x: 60, z: -10 },
    { x: 110, z: 30 },
  ];

  it("matches the projected corners and is exact in between", () => {
    const path = new FloorPath(cam, lane);
    for (const p of lane) {
      const s = cam.project({ x: p.x, y: 0, z: p.z });
      expect(near(path.floorAt(s.x), s.y)).toBe(true);
      expect(near(path.depthAt(s.x), cam.depth(p.x, p.z))).toBe(true);
      expectVec(path.pointAt(s.x), { x: p.x, y: 0, z: p.z });
    }
    for (let i = 0; i < lane.length - 1; i++) {
      const mid = { x: (lane[i].x + lane[i + 1].x) / 2, y: 0, z: (lane[i].z + lane[i + 1].z) / 2 };
      const s = cam.project(mid);
      expectVec(path.pointAt(s.x), mid);
      expect(near(path.floorAt(s.x), s.y)).toBe(true);
    }
  });

  it("keeps feet height and depth in step, holds the end values past either end", () => {
    const path = new FloorPath(cam, lane);
    for (let x = path.left - 30; x <= path.right + 30; x += 7) {
      expect(near(path.floorAt(x), cam.origin.y - Math.sin(cam.pitch) * path.depthAt(x))).toBe(true);
    }
    expect(path.floorAt(path.left - 50)).toBe(path.floorAt(path.left));
    expect(path.floorAt(path.right + 50)).toBe(path.floorAt(path.right));
  });

  it("accepts the points right-to-left and rejects a path that doubles back on screen", () => {
    const forward = new FloorPath(cam, lane);
    const backward = new FloorPath(cam, [...lane].reverse());
    for (let x = forward.left; x <= forward.right; x += 11) expect(backward.floorAt(x)).toBeCloseTo(forward.floorAt(x), 9);
    expect(() => new FloorPath(cam, [lane[0]])).toThrow();
    expect(() => new FloorPath(cam, [lane[0], lane[2], lane[1]])).toThrow();
  });
});
