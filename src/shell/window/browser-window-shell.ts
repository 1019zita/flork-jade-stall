import type { CursorPosition, WindowShell } from "./window-shell";

/** 浏览器里（网页试玩、`pnpm dev`）没有原生窗口：不穿透，光标位置直接取页面的 pointermove。 */
export class BrowserWindowShell implements WindowShell {
  async close(): Promise<void> {
    window.close();
  }

  async setPassthrough(_ignore: boolean): Promise<void> {
    // 浏览器里没有可以穿透的原生窗口。
  }

  async onCursorMoved(handler: (position: CursorPosition) => void): Promise<() => void> {
    const listener = (event: PointerEvent): void => {
      handler({ x: event.clientX, y: event.clientY });
    };
    window.addEventListener("pointermove", listener);
    return () => window.removeEventListener("pointermove", listener);
  }
}
