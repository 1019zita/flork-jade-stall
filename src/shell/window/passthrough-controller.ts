import type { WindowShell } from "./window-shell";

/**
 * 命中判定：客户端 CSS 像素坐标是否落在可交互区域内，`padding` 为外扩像素。
 */
export type InteractiveHitTest = (clientX: number, clientY: number, padding: number) => boolean;

export interface PassthroughControllerOptions {
  shell: Pick<WindowShell, "setPassthrough" | "onCursorMoved">;
  isInteractive: InteractiveHitTest;
  /** 进入可交互时命中区的外扩像素。 */
  enterPadding?: number;
  /** 离开可交互时命中区的外扩像素；比 `enterPadding` 大形成滞回。 */
  leavePadding?: number;
  /** 两次切换之间的最小间隔毫秒。 */
  settleMs?: number;
  /** 可注入时钟，便于确定性测试。 */
  now?: () => number;
  /** 可注入定时器，便于确定性测试。 */
  schedule?: (callback: () => void, delayMs: number) => number;
}

/**
 * 用后端全局光标位置驱动整窗穿透切换。
 *
 * 穿透态下窗口收不到任何鼠标消息，所以这里唯一的位置来源是 `onCursorMoved`。
 * 滞回区间与最小切换间隔用于压低 `WS_EX_LAYERED` 的切换频率，见 docs/HOW-IT-WORKS.md §3。
 */
export class PassthroughController {
  private readonly shell: PassthroughControllerOptions["shell"];
  private readonly isInteractive: InteractiveHitTest;
  private readonly enterPadding: number;
  private readonly leavePadding: number;
  private readonly settleMs: number;
  private readonly now: () => number;
  private readonly schedule: (callback: () => void, delayMs: number) => number;

  /** 已应用的穿透状态；`null` 表示尚未应用过任何状态。 */
  private applied: boolean | null = null;
  private lastToggleAt = Number.NEGATIVE_INFINITY;
  private scheduled: number | null = null;
  private dragging = false;
  private pointer: { x: number; y: number } | null = null;

  constructor(options: PassthroughControllerOptions) {
    this.shell = options.shell;
    this.isInteractive = options.isInteractive;
    this.enterPadding = options.enterPadding ?? 4;
    this.leavePadding = options.leavePadding ?? 10;
    this.settleMs = options.settleMs ?? 30;
    this.now = options.now ?? (() => performance.now());
    this.schedule = options.schedule ?? ((callback, delayMs) => window.setTimeout(callback, delayMs));
  }

  /**
   * 订阅光标位置并立即应用初始状态。初始状态为穿透：前端就绪前不应吞掉桌面点击，
   * 光标进入命中区后由第一次光标事件切回可交互。
   */
  async start(): Promise<void> {
    this.evaluate();
    await this.shell.onCursorMoved((position) => {
      this.pointer = position;
      this.evaluate();
    });
  }

  /** 拖拽期间强制可交互，避免指针移出命中区后穿透导致 pointer capture 丢失。 */
  setDragging(dragging: boolean): void {
    if (this.dragging === dragging) return;
    this.dragging = dragging;
    this.evaluate();
  }

  private evaluate(): void {
    const desired = this.desiredPassthrough();
    if (desired === this.applied) return;

    if (this.applied === null) {
      // 初始状态只是把窗口置为穿透，不计入切换节流。
      this.applied = desired;
      this.send(desired);
      return;
    }

    const now = this.now();
    const elapsed = now - this.lastToggleAt;
    if (elapsed >= this.settleMs) {
      this.applied = desired;
      this.lastToggleAt = now;
      this.send(desired);
      return;
    }
    if (this.scheduled !== null) return;
    this.scheduled = this.schedule(() => {
      this.scheduled = null;
      this.evaluate();
    }, this.settleMs - elapsed);
  }

  private desiredPassthrough(): boolean {
    if (this.dragging) return false;
    if (this.pointer === null) return true;
    const padding = this.applied === false ? this.leavePadding : this.enterPadding;
    return !this.isInteractive(this.pointer.x, this.pointer.y, padding);
  }

  private send(ignore: boolean): void {
    this.shell.setPassthrough(ignore).catch((error: unknown) => {
      console.error("[passthrough] setIgnoreCursorEvents failed", error);
    });
  }
}
