import { getCurrentWindow } from "@tauri-apps/api/window";
import type { CursorPosition, WindowShell } from "./window-shell";

/** 后端 `cursor-moved` 事件的负载：客户区物理像素。 */
interface PhysicalCursorPosition {
  x: number;
  y: number;
}

export class TauriWindowShell implements WindowShell {
  async close(): Promise<void> {
    await getCurrentWindow().close();
  }

  async setPassthrough(ignore: boolean): Promise<void> {
    await getCurrentWindow().setIgnoreCursorEvents(ignore);
  }

  async onCursorMoved(handler: (position: CursorPosition) => void): Promise<() => void> {
    return getCurrentWindow().listen<PhysicalCursorPosition>("cursor-moved", (event) => {
      const scale = window.devicePixelRatio || 1;
      handler({ x: event.payload.x / scale, y: event.payload.y / scale });
    });
  }
}
