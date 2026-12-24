/**
 * 呈现节拍器（docs/HOW-IT-WORKS.md §4）：模拟始终是 120 Hz 固定步长，这里只决定“这一拍要不要把画面重新画出来”。
 *
 * 实测（1080p 全屏透明窗口）：每呈现一帧，WebView2 的 GPU 进程和渲染进程要付约 0.4% 单核的固定开销，
 * 与画了什么、画布多大、窗口多大都无关（只改 1 个像素也一样贵）；矢量线条本身只占一小部分。
 * 所以省电只有一条路：少呈现。但动作的样子不能变，规则是：
 *
 * 1. `urgent`（被拎着/在空中、拖动、粒子、机器开着、随时间抖动的漫画标记）：逐帧画。
 * 2. 线条沸腾换帧（每秒 9 次）：必画。手绘抖线本来就是 9 fps。
 * 3. 画面上任何一个量相对上次呈现偏离超过 ε：画。ε 取线条沸腾抖动的量级（默认 0.75 CSS 像素）——
 *    沸腾每 1/9 秒就让每根线随机跳动这么多，比它小的位移淹没在抖动里看不出来。
 * 4. 任何一个量的速度超过 `fastSpeed`（默认 24 px/s，即 60 Hz 下每帧 0.4 像素）：逐帧画。
 *    中速以上的运动保持原来 60 fps 的顺滑，只有很慢的漂移（呼吸、晃腿）才降到“每偏离 ε 画一次”。
 * 5. 有节拍 `cadence`（台上的人都在做重复的小动作：敲键盘每秒 12 格，睡着了 9 格）、又没有 1 时：
 *    2–4 都不看，只在节拍换格时画。小幅度的快动作一格一格地跳，正是手绘动画的样子，画一格管 1/12 秒。
 *
 * `live`：最近 `liveHold` 秒内出现过 1 或 4 时为真，调用方据此跟着显示器刷新（rAF）推进；
 * 否则改用低成本定时器推进模拟、只在需要时画，不再每帧订阅 vsync。有节拍时一定不是 live。
 */

export interface PacerOptions {
  /** 速度超过它（CSS 像素/秒）就逐帧画。 */
  fastSpeed: number;
  /** 最后一次 urgent / 快速运动之后，继续跟着显示器刷新走多久（秒）。 */
  liveHold: number;
}

export const DEFAULT_PACER: PacerOptions = { fastSpeed: 24, liveHold: 0.25 };

/** ε 的上下限（CSS 像素）。 */
export const EPSILON_MIN = 0.35;
export const EPSILON_MAX = 0.75;

/**
 * 由线条沸腾的抖动幅度（CSS 像素）定 ε：抖动越大，越小的位移越看不出来。
 * 关掉沸腾（像素风、调试开关）时退回亚像素级的 0.35。
 */
export function pacingEpsilon(boilAmplitudePx: number): number {
  return Math.min(EPSILON_MAX, Math.max(EPSILON_MIN, 1.8 * boilAmplitudePx));
}

/** 一拍的画面状态（`VisualSampler` 产出）。 */
export interface PacerSample {
  /** 实时时间（秒）：速度和 `liveHold` 都按真实时间算。 */
  now: number;
  /** 线条沸腾帧号。 */
  boilFrame: number;
  /** 必须逐帧画的理由；没有时为 null。 */
  urgent: string | null;
  /** 离散状态（层序、谁拿着什么、开关、数量……）：变了就画。 */
  key: string;
  /** 连续量（CSS 像素或换算成像素的量）。只读前 `count` 个。 */
  values: ArrayLike<number>;
  count: number;
  /** 本拍的 ε（CSS 像素）。 */
  epsilon: number;
  /** 呈现节拍现在是第几格；没有节拍时为 null。 */
  cadenceFrame?: number | null;
}

export type PresentReason = "first" | "forced" | "urgent" | "key" | "boil" | "drift" | "fast" | "cadence";

export interface PacerDecision {
  present: boolean;
  reason: PresentReason | null;
  live: boolean;
  /** 本拍最快的量的速度（CSS 像素/秒）。 */
  speed: number;
  /** 呈现之前，屏幕上的画面与当前真实状态的最大偏差（CSS 像素）。 */
  drift: number;
}

function maxAbsDiff(a: ArrayLike<number>, b: ArrayLike<number>, count: number): number {
  let m = 0;
  for (let i = 0; i < count; i += 1) {
    const d = Math.abs(a[i] - b[i]);
    if (d > m) m = d;
  }
  return m;
}

export class FramePacer {
  private shown: Float64Array<ArrayBuffer> = new Float64Array(0);
  private shownCount = -1;
  private shownKey = "";
  private shownBoil = Number.NaN;
  private shownCadence: number | null = null;
  private prev: Float64Array<ArrayBuffer> = new Float64Array(0);
  private prevCount = -1;
  private prevAt = Number.NaN;
  private liveUntil = Number.NEGATIVE_INFINITY;

  constructor(readonly options: PacerOptions = DEFAULT_PACER) {}

  /** 屏幕上的画面不再可信（被调试代码直接画过、画布被清空）：下一拍必画。 */
  reset(): void {
    this.shownCount = -1;
  }

  /**
   * 评估一拍。`forced`：调用方必须画的理由（例如画布范围变了，改尺寸会清空画布）。
   */
  decide(sample: PacerSample, forced = false): PacerDecision {
    const { now, count, values } = sample;

    // 速度：与上一拍（不论画没画）比较。
    let speed = 0;
    const dt = now - this.prevAt;
    if (this.prevCount === count && dt > 1e-4) speed = maxAbsDiff(values, this.prev, count) / dt;
    else if (this.prevCount !== count && this.prevCount >= 0) speed = Number.POSITIVE_INFINITY;
    this.prev = copyInto(this.prev, values, count);
    this.prevCount = count;
    this.prevAt = now;

    const beat = sample.urgent === null ? (sample.cadenceFrame ?? null) : null;
    const fast = speed > this.options.fastSpeed;
    if (beat !== null) this.liveUntil = Number.NEGATIVE_INFINITY;
    else if (sample.urgent !== null || fast) this.liveUntil = now + this.options.liveHold;
    const live = now < this.liveUntil;

    const comparable = this.shownCount === count && this.shownKey === sample.key;
    const drift = comparable ? maxAbsDiff(values, this.shown, count) : Number.POSITIVE_INFINITY;

    let reason: PresentReason | null = null;
    if (this.shownCount < 0) reason = "first";
    else if (forced) reason = "forced";
    else if (sample.urgent !== null) reason = "urgent";
    else if (beat !== null) reason = beat !== this.shownCadence ? "cadence" : null;
    else if (!comparable) reason = "key";
    else if (sample.boilFrame !== this.shownBoil) reason = "boil";
    else if (fast) reason = "fast";
    else if (drift > sample.epsilon) reason = "drift";

    if (reason !== null) {
      this.shown = copyInto(this.shown, values, count);
      this.shownCount = count;
      this.shownKey = sample.key;
      this.shownBoil = sample.boilFrame;
      this.shownCadence = beat;
    }
    return { present: reason !== null, reason, live, speed, drift };
  }
}

function copyInto(target: Float64Array<ArrayBuffer>, values: ArrayLike<number>, count: number): Float64Array<ArrayBuffer> {
  const out = target.length >= count ? target : new Float64Array(Math.max(count, target.length * 2, 64));
  for (let i = 0; i < count; i += 1) out[i] = values[i];
  return out;
}
