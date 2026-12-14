import { describe, expect, it } from "vitest";
import { DEFAULT_FOLLOW, FollowRect, type PixelBox, type PixelRect } from "../../src/living/render/follow-canvas";

const W = 2400;
const H = 1290;
const covers = (r: PixelRect, b: PixelBox): boolean => b.x0 >= r.x && b.y0 >= r.y && b.x1 <= r.x + r.w && b.y1 <= r.y + r.h;

describe("content-following canvas", () => {
  it("covers the content plus a margin, aligned to the pixel grid and clipped to the window", () => {
    const f = new FollowRect();
    const want = { x0: 1500.4, y0: 700.2, x1: 2390.7, y1: 1289.5 };
    const r = f.update(want, W, H, 1 / 60);
    expect(covers(r, want)).toBe(true);
    const g = DEFAULT_FOLLOW.grid;
    expect(r.x % g).toBe(0);
    expect(r.y % g).toBe(0);
    expect(r.x + r.w).toBeLessThanOrEqual(W);
    expect(r.y + r.h).toBeLessThanOrEqual(H);
    expect(r.x).toBeLessThanOrEqual(want.x0 - DEFAULT_FOLLOW.margin);
  });

  it("a steady scene never reallocates the canvas", () => {
    const f = new FollowRect();
    const want = { x0: 1500, y0: 700, x1: 2300, y1: 1250 };
    const first = f.update(want, W, H, 1 / 60);
    for (let i = 0; i < 600; i += 1) {
      // 角色在摊位里走动、呼吸：内容范围小幅变化。
      const wobble = Math.sin(i * 0.1) * 12;
      expect(f.update({ ...want, x0: want.x0 + wobble, y0: want.y0 - Math.abs(wobble) }, W, H, 1 / 60)).toBe(first);
    }
  });

  it("grows toward the side the content left through, without creeping on the other sides", () => {
    const f = new FollowRect();
    const stall = { x0: 1500, y0: 700, x1: 2300, y1: 1250 };
    const r0 = f.update(stall, W, H, 1 / 60);
    let allocations = 0;
    let last = r0;
    // 角色被拎着往左上方拖：内容 = 摊位 ∪ 角色。
    for (let i = 0; i <= 120; i += 1) {
      const fx = 1500 - i * 10;
      const fy = 700 - i * 4;
      const want = { x0: Math.min(stall.x0, fx), y0: Math.min(stall.y0, fy), x1: stall.x1, y1: stall.y1 };
      const r = f.update(want, W, H, 1 / 60);
      expect(covers(r, want)).toBe(true);
      // 右边、下边不因为往左上扩而变化。
      expect(r.x + r.w).toBe(r0.x + r0.w);
      expect(r.y + r.h).toBe(r0.y + r0.h);
      if (r !== last) allocations += 1;
      last = r;
    }
    // 一次多扩一截：拖着跑也只重新分配寥寥几次，不是每帧都分配。
    expect(allocations).toBeLessThan(10);
  });

  it("shrinks back only after being clearly oversized for a while", () => {
    const f = new FollowRect();
    const stall = { x0: 1500, y0: 700, x1: 2300, y1: 1250 };
    f.update(stall, W, H, 1 / 60);
    const big = f.update({ x0: 100, y0: 100, x1: 2300, y1: 1250 }, W, H, 1 / 60);
    // 角色回到摊位：短时间内不收缩（避免来回抖）……
    for (let t = 0; t < DEFAULT_FOLLOW.shrinkAfter - 0.1; t += 1 / 60) expect(f.update(stall, W, H, 1 / 60)).toBe(big);
    // ……持续偏大之后收缩到贴着内容。
    let r = big;
    for (let t = 0; t < 0.3; t += 1 / 60) r = f.update(stall, W, H, 1 / 60);
    expect(r).not.toBe(big);
    expect(covers(r, stall)).toBe(true);
    expect(r.w * r.h).toBeLessThan(big.w * big.h / 2);
  });

  it("never shrinks while the character is being swung around (only grows), shrinks once settled", () => {
    const f = new FollowRect();
    const stall = { x0: 1500, y0: 700, x1: 2300, y1: 1250 };
    f.update(stall, W, H, 1 / 60);
    const big = f.update({ x0: 100, y0: 100, x1: 2300, y1: 1250 }, W, H, 1 / 60, false);
    // 拎着从摊位上方掠过：内容一时又变小了，但还拎着，不收缩。
    for (let t = 0; t < 3; t += 1 / 60) expect(f.update(stall, W, H, 1 / 60, false)).toBe(big);
    let r = big;
    for (let t = 0; t < DEFAULT_FOLLOW.shrinkAfter + 0.1; t += 1 / 60) r = f.update(stall, W, H, 1 / 60, true);
    expect(r).not.toBe(big);
  });
});
