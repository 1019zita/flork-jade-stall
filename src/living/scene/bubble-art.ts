import type { Vec2 } from "../core/math";
import type { Box } from "./props";
import type { ScreenBounds } from "./stall-scene";

/** bubble_atlas.png 上的源矩形、尾尖（均为像素）和弹出稳定后的显示宽度（世界单位）。 */
function cell(x: number, y: number, right: number, bottom: number, tipX: number, tipY: number, width: number) {
  return { x, y, w: right - x, h: bottom - y, anchorX: tipX - x, anchorY: tipY - y, width };
}

// 手绘的行距、列宽和尾尖各不相同，保留透明边距，避免缩小时采到邻格。
export const ICON_BUBBLES = {
  bubbleWaiting: cell(7, 6, 260, 232, 34, 225, 46),
  bubbleGood: cell(261, 22, 501, 230, 285, 222, 43),
  bubbleOops: cell(510, 24, 742, 230, 527, 223, 42),
  bubbleCutting: cell(745, 28, 996, 229, 769, 221, 46),
  bubbleOpenedGreen: cell(998, 19, 1253, 235, 1037, 226, 48),
} as const;

export const WORD_BUBBLES = {
  "♪": cell(7, 246, 250, 433, 31, 425, 29),
  "hi!": cell(255, 243, 500, 434, 280, 426, 34),
  "hey!": cell(503, 246, 746, 433, 523, 425, 34),
  "!!!": cell(750, 245, 994, 433, 772, 425, 34),
  hmph: cell(998, 244, 1245, 433, 1020, 425, 36),
  "...": cell(6, 444, 251, 629, 27, 621, 28),
  "hmm…": cell(256, 447, 501, 629, 278, 621, 35),
  "promising~": cell(503, 447, 749, 630, 526, 622, 46),
  "…?": cell(752, 443, 995, 631, 774, 623, 32),
  "violet~": cell(999, 448, 1249, 627, 1020, 619, 40),
  "golden~": cell(4, 638, 257, 825, 27, 817, 41),
  "glassy!!": cell(258, 640, 505, 825, 279, 817, 41),
  "just mist…": cell(506, 639, 748, 827, 526, 819, 40),
  "dry…": cell(750, 640, 992, 825, 770, 817, 36),
  "IMPERIAL!!": cell(993, 639, 1254, 825, 1016, 817, 48),
  "nice cut~": cell(4, 841, 255, 1026, 29, 1018, 43),
  "no luck…": cell(256, 842, 503, 1024, 281, 1016, 43),
  "hmm… nice": cell(504, 841, 748, 1025, 527, 1017, 41),
  "WOW!!": cell(750, 842, 997, 1025, 772, 1017, 40),
  "glass!!": cell(998, 844, 1250, 1023, 1020, 1015, 39),
  "violet~!": cell(4, 1043, 255, 1231, 28, 1223, 41),
  "two-tone!!": cell(256, 1046, 505, 1231, 276, 1223, 46),
  "…sigh": cell(506, 1045, 748, 1230, 528, 1222, 38),
} as const;

export const DETAIL_BUBBLES = {
  cut: cell(750, 1046, 997, 1230, 773, 1222, 46),
  product: cell(999, 1046, 1247, 1230, 1022, 1222, 46),
} as const;

export type BubbleSprite = keyof typeof ICON_BUBBLES;
export type BubbleText = keyof typeof WORD_BUBBLES;
export type BubbleCell = ReturnType<typeof cell>;

/** 从尾尖弹出，贴近屏幕边缘时只平移，保持字迹正向、整格可见。 */
export function placeBubble(tile: BubbleCell, head: Vec2, pop: number, screen: ScreenBounds | null, heldStone?: Box) {
  const scale = (tile.width * pop) / tile.w;
  const w = tile.w * scale;
  const h = tile.h * scale;
  let x = head.x + 12 - tile.anchorX * scale;
  let y = head.y - 4 - tile.anchorY * scale;
  // 切出好料时，老板会把石头举过头顶，先让出带边距的展示位置。
  if (heldStone) y = Math.min(y, heldStone.y0 - 3 - h);
  if (screen) {
    x = Math.max(screen.left, Math.min(x, screen.right - w));
    y = Math.max(screen.top, Math.min(y, screen.floor - h));
  }
  return { x, y, w, h };
}
