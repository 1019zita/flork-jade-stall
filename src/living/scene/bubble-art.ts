import type { Vec2 } from "../core/math";
import type { Box } from "./props";
import type { ScreenBounds } from "./stage";

/**
 * 气泡图集在 SpriteStore 里的键：两个形态共用的（bubble_atlas.png）、工位自己的（office_bubbles.png）、
 * 同事来串门时说的（visitor_bubbles.png）、隐藏剧情里说的（night_bubbles.png）。
 */
const SHARED_ATLAS = "bubbleAtlas";
const OFFICE_ATLAS = "officeBubbles";
const VISITOR_ATLAS = "visitorBubbles";
const NIGHT_ATLAS = "nightBubbles";

/** 图集上的源矩形、尾尖（均为像素）和弹出稳定后的显示宽度（世界单位）。 */
function cell(x: number, y: number, right: number, bottom: number, tipX: number, tipY: number, width: number, atlas: string = SHARED_ATLAS) {
  return { atlas, x, y, w: right - x, h: bottom - y, anchorX: tipX - x, anchorY: tipY - y, width };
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
  // 工位的气泡：字下面带一个小图案。
  "bug!?": cell(6, 6, 248, 200, 16, 198, 38, OFFICE_ATLAS),
  "it works!": cell(267, 6, 510, 201, 278, 200, 44, OFFICE_ATLAS),
  "ship it!": cell(528, 6, 769, 199, 536, 197, 42, OFFICE_ATLAS),
  "aha!": cell(789, 6, 1030, 200, 799, 198, 38, OFFICE_ATLAS),
  "not again…": cell(1050, 6, 1297, 200, 1061, 198, 46, OFFICE_ATLAS),
  "coffee…": cell(6, 215, 249, 408, 17, 406, 42, OFFICE_ATLAS),
  "tea time~": cell(267, 215, 512, 409, 279, 407, 44, OFFICE_ATLAS),
  "ahh~": cell(528, 215, 768, 408, 540, 406, 38, OFFICE_ATLAS),
  "empty…": cell(789, 215, 1035, 408, 803, 406, 42, OFFICE_ATLAS),
  "done!": cell(1050, 215, 1295, 408, 1061, 407, 40, OFFICE_ATLAS),
  "coffee?": cell(6, 424, 255, 619, 18, 616, 42, OFFICE_ATLAS),
  "lunch?": cell(267, 424, 513, 620, 281, 618, 40, OFFICE_ATLAS),
  "thx!": cell(528, 424, 769, 618, 540, 616, 36, OFFICE_ATLAS),
  "shh…": cell(789, 424, 1031, 618, 800, 615, 38, OFFICE_ATLAS),
  "home!": cell(1050, 424, 1297, 619, 1061, 617, 40, OFFICE_ATLAS),
  "LGTM!": cell(6, 633, 254, 830, 19, 828, 40, OFFICE_ATLAS),
  "meeting?": cell(267, 633, 513, 828, 278, 826, 44, OFFICE_ATLAS),
  "deadline!": cell(528, 633, 773, 829, 540, 827, 46, OFFICE_ATLAS),
  "one sec…": cell(789, 633, 1036, 827, 803, 825, 44, OFFICE_ATLAS),
  "bye!": cell(1050, 633, 1295, 829, 1061, 827, 36, OFFICE_ATLAS),
  // 同事来串门时说的。
  "cheers!": cell(6, 6, 232, 191, 21, 190, 40, VISITOR_ATLAS),
  "help…": cell(248, 6, 474, 191, 264, 190, 38, VISITOR_ATLAS),
  "easy~": cell(490, 6, 717, 192, 506, 190, 38, VISITOR_ATLAS),
  "yes!!": cell(732, 6, 959, 191, 748, 190, 38, VISITOR_ATLAS),
  "yay!": cell(6, 207, 232, 393, 21, 391, 38, VISITOR_ATLAS),
  "one more…": cell(248, 207, 476, 393, 265, 392, 46, VISITOR_ATLAS),
  "high five!": cell(490, 207, 720, 394, 508, 392, 46, VISITOR_ATLAS),
  "psst!": cell(732, 207, 959, 393, 748, 391, 38, VISITOR_ATLAS),
  "so full~": cell(6, 408, 233, 597, 21, 595, 42, VISITOR_ATLAS),
  "carry on": cell(248, 408, 476, 597, 264, 595, 44, VISITOR_ATLAS),
  "let go!": cell(490, 408, 718, 597, 505, 595, 42, VISITOR_ATLAS),
  "typo!": cell(732, 408, 959, 597, 748, 595, 38, VISITOR_ATLAS),
  // 趁他睡着来帮忙的同事，和他醒来以后说的。
  "aww~": cell(6, 6, 235, 192, 16, 190, 40, NIGHT_ATLAS),
  "all green?!": cell(249, 6, 480, 193, 260, 191, 48, NIGHT_ATLAS),
  "oops…": cell(492, 6, 721, 193, 503, 191, 40, NIGHT_ATLAS),
  "who?": cell(735, 6, 964, 193, 746, 191, 40, NIGHT_ATLAS),
  "mmh…": cell(6, 205, 235, 392, 17, 390, 40, NIGHT_ATLAS),
  "hehe": cell(249, 205, 478, 392, 259, 390, 38, NIGHT_ATLAS),
  "nighty~": cell(492, 205, 721, 392, 503, 390, 42, NIGHT_ATLAS),
  "stuck…": cell(735, 205, 965, 392, 746, 390, 42, NIGHT_ATLAS),
} as const;

/** 只有外框的气泡：里面画正在展示的东西（切面；成品、便利贴共用一个框）。 */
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
