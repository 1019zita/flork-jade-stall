/**
 * 跟随内容的画布范围。
 *
 * 全屏透明窗口里真正有东西的只是摊位和角色那一小块：画布如果铺满整个屏幕，
 * 每帧的清屏、绘制、Chromium 合成和 DWM 合成都按整屏面积付费。这里让画布只盖住内容，
 * 角色被拎到远处时画布跟着长大，回到摊位后再缩回去。
 *
 * 改画布的宽高会重新分配显存并清空画布，所以：
 * - 扩张时一次多留一截（按尺寸比例），拖着角色跑也不会每帧重分配；
 * - 收缩要等“明显偏大”持续一会儿才做（滞回），避免来回抖；
 * - 位置和尺寸都对齐到设备像素网格，画布不会被亚像素重采样而发虚。
 */

/** 画布在窗口里的矩形（设备像素，整数）。 */
export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 需要覆盖的范围（设备像素，可为小数）。 */
export interface PixelBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface FollowPolicy {
  /** 对齐网格（设备像素）。 */
  grid: number;
  /** 内容四周留的边（设备像素）。 */
  margin: number;
  /** 内容越界时，往越界那一侧多扩这么多（按内容尺寸的比例；内容多半还会继续往那边走）。 */
  growth: number;
  /** 往越界那一侧至少多扩这么多（设备像素）。 */
  minGrowth: number;
  /** 画布面积超过需要的这么多倍…… */
  shrinkRatio: number;
  /** ……并且持续这么多秒，才收缩。 */
  shrinkAfter: number;
}

export const DEFAULT_FOLLOW: FollowPolicy = { grid: 32, margin: 40, growth: 0.5, minGrowth: 160, shrinkRatio: 1.6, shrinkAfter: 0.8 };

const area = (r: PixelRect): number => r.w * r.h;

function contains(r: PixelRect, b: PixelBox): boolean {
  return b.x0 >= r.x && b.y0 >= r.y && b.x1 <= r.x + r.w && b.y1 <= r.y + r.h;
}

export class FollowRect {
  rect: PixelRect | null = null;
  private oversized = 0;

  constructor(readonly policy: FollowPolicy = DEFAULT_FOLLOW) {}

  /**
   * 按本帧内容更新画布范围。`limitW/limitH` 是窗口大小（设备像素）：画布不超出窗口。
   * `settled`：内容安定下来了（角色站在地上）才允许收缩——拎着甩来甩去的时候只扩不缩，
   * 免得他每次经过摊位画布都缩一次、离开又扩一次。
   * 返回当前范围（没变时返回同一个对象，调用方据此跳过 DOM 更新）。
   */
  update(want: PixelBox, limitW: number, limitH: number, dt: number, settled = true): PixelRect {
    const clipped: PixelBox = {
      x0: Math.max(0, want.x0),
      y0: Math.max(0, want.y0),
      x1: Math.min(limitW, want.x1),
      y1: Math.min(limitH, want.y1),
    };
    const cur = this.rect;
    const m = this.policy.margin;
    const tight = this.snap({ x0: clipped.x0 - m, y0: clipped.y0 - m, x1: clipped.x1 + m, y1: clipped.y1 + m }, limitW, limitH);
    if (!cur || cur.x + cur.w > limitW || cur.y + cur.h > limitH) {
      this.rect = tight;
      this.oversized = 0;
      return tight;
    }
    if (!contains(cur, clipped)) {
      // 内容越界：只往越界的那几侧扩，并多扩一截（不缩另一侧，免得来回抖）。
      const { growth, minGrowth } = this.policy;
      const gw = m + Math.max(minGrowth, (clipped.x1 - clipped.x0) * growth);
      const gh = m + Math.max(minGrowth, (clipped.y1 - clipped.y0) * growth);
      const box: PixelBox = {
        x0: clipped.x0 < cur.x ? clipped.x0 - gw : cur.x,
        y0: clipped.y0 < cur.y ? clipped.y0 - gh : cur.y,
        x1: clipped.x1 > cur.x + cur.w ? clipped.x1 + gw : cur.x + cur.w,
        y1: clipped.y1 > cur.y + cur.h ? clipped.y1 + gh : cur.y + cur.h,
      };
      this.rect = this.snap(box, limitW, limitH);
      this.oversized = 0;
      return this.rect;
    }
    if (settled && area(cur) > area(tight) * this.policy.shrinkRatio) {
      this.oversized += dt;
      if (this.oversized >= this.policy.shrinkAfter) {
        this.rect = tight;
        this.oversized = 0;
      }
    } else {
      this.oversized = 0;
    }
    return this.rect ?? tight;
  }

  /** 强制下次重新计算（窗口尺寸、DPR 变化后）。 */
  reset(): void {
    this.rect = null;
    this.oversized = 0;
  }

  /** 对齐到网格并裁到窗口内。 */
  private snap(b: PixelBox, limitW: number, limitH: number): PixelRect {
    const { grid } = this.policy;
    const x0 = Math.max(0, Math.floor(b.x0 / grid) * grid);
    const y0 = Math.max(0, Math.floor(b.y0 / grid) * grid);
    const x1 = Math.min(Math.floor(limitW), Math.ceil(b.x1 / grid) * grid);
    const y1 = Math.min(Math.floor(limitH), Math.ceil(b.y1 / grid) * grid);
    return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  }
}
