/** 窗口客户区坐标系下的 CSS 像素位置（左上角为原点）。 */
export interface CursorPosition {
  x: number;
  y: number;
}

export interface WindowShell {
  close(): Promise<void>;
  /**
   * 切换整窗鼠标穿透。`ignore = true` 时鼠标事件穿透到下层窗口。
   *
   * 注意：穿透态下窗口收不到任何鼠标消息，因此不能用页面内的 pointer 事件
   * 判断何时切回可交互；位置必须来自 {@link WindowShell.onCursorMoved}。
   */
  setPassthrough(ignore: boolean): Promise<void>;
  /** 订阅后端全局光标位置；返回取消订阅函数。 */
  onCursorMoved(handler: (position: CursorPosition) => void): Promise<() => void>;
}
