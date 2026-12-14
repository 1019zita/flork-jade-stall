/**
 * 连点手势：在一段时间窗口内点满 N 下算一次（例如“连点招牌 5 下”打开控制台）。
 * 纯逻辑，时间由调用方给（秒），方便测试。
 */
export class TapCounter {
  private taps: number[] = [];

  constructor(
    readonly count: number,
    readonly windowSeconds: number,
  ) {}

  /** 记一下点击；凑满一次返回 true 并清零。 */
  tap(at: number): boolean {
    this.taps = this.taps.filter((t) => at - t <= this.windowSeconds);
    this.taps.push(at);
    if (this.taps.length < this.count) return false;
    this.taps = [];
    return true;
  }

  reset(): void {
    this.taps = [];
  }
}
