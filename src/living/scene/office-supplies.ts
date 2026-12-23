import type { Vec2 } from "../core/math";
import type { LitterSpec } from "./effects";

/**
 * 甩工位上的他会掉出来的文具（贴图是 assets/office/supply_*.png，键在 render/office-art.ts 的 OFFICE_SPRITES 里）。
 * 大小是世界单位，和贴图的长宽比一致；比照桌上的东西放大了三成，甩得满天飞的时候一眼认得出是什么。
 * 权重：笔和便利贴最多，纸团其次，曲别针、长尾夹偶尔，订书机难得掉一个。
 * 落在地上时便利贴压成一条、曲别针压扁一半（几乎平视的镜头里，平躺的纸只剩一条边）。
 */
export const OFFICE_SUPPLIES: readonly LitterSpec[] = [
  { sprite: "officePenBlack", kind: "stick", w: 17.2, h: 3.6, lies: 1, weight: 1.4 },
  { sprite: "officePenBlue", kind: "stick", w: 17.2, h: 3.4, lies: 1, weight: 1.2 },
  { sprite: "officePencil", kind: "stick", w: 14.6, h: 3.3, lies: 1, weight: 1 },
  { sprite: "officeNoteYellow", kind: "sheet", w: 11.4, h: 11.4, lies: 0.22, weight: 1.4 },
  { sprite: "officeNotePink", kind: "sheet", w: 11.4, h: 11.3, lies: 0.22, weight: 1.1 },
  { sprite: "officeNoteBlue", kind: "sheet", w: 11.4, h: 11.4, lies: 0.22, weight: 1.1 },
  { sprite: "officePaperBall", kind: "ball", w: 8.6, h: 8.7, lies: 1, weight: 1.2 },
  { sprite: "officePaperBallLined", kind: "ball", w: 8.7, h: 8.3, lies: 1, weight: 0.9 },
  { sprite: "officeStapler", kind: "block", w: 16.3, h: 7.2, lies: 1, weight: 0.45 },
  { sprite: "officePaperClip", kind: "clip", w: 7.4, h: 3.1, lies: 0.5, weight: 1 },
  { sprite: "officeBinderClip", kind: "clip", w: 6.5, h: 6.8, lies: 1, weight: 0.7 },
];

/**
 * 彩蛋里他攥住的那支光标（手绘的白箭头，assets/office/cursor_arrow.png）：世界大小、箭头尖和箭尾握柄在图里的位置。
 * 箭头尖就是真光标的热点；他攥着的是箭尾那根柄。比真光标画得大一些（卡通化），攥在手里还看得清是个箭头。
 */
export const OFFICE_CURSOR = {
  sprite: "officeCursor",
  w: 8.97,
  h: 14,
  /** 箭头尖离图左上角多远（世界单位）。 */
  tip: { x: 0.54, y: 0.41 } as Vec2,
  /** 握柄离箭头尖多远（世界单位）。 */
  stem: { x: 5.16, y: 11.28 } as Vec2,
} as const;

/** 他攥住的那支光标：钉在半空，箭头尖在 `tip`；松手之后（或者又被拎起来）淡出。 */
export interface GrabbedCursor {
  tip: Vec2;
  /** 1 → 0。 */
  fade: number;
  fading: boolean;
}
