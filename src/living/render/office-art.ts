import deskUrl from "../../../assets/office/desk_wood.png";
import chairUrl from "../../../assets/office/swivel_chair.png";
import monitorUrl from "../../../assets/office/monitor_back.png";
import keyboardUrl from "../../../assets/office/keyboard.png";
import mouseUrl from "../../../assets/office/mouse.png";
import glassesUrl from "../../../assets/office/glasses_folded.png";
import mugUrl from "../../../assets/office/mug_coffee.png";
import notePadUrl from "../../../assets/office/sticky_note_pad.png";
import penBlackUrl from "../../../assets/office/supply_pen_black.png";
import penBlueUrl from "../../../assets/office/supply_pen_blue.png";
import pencilUrl from "../../../assets/office/supply_pencil.png";
import noteYellowUrl from "../../../assets/office/supply_note_yellow.png";
import notePinkUrl from "../../../assets/office/supply_note_pink.png";
import noteBlueUrl from "../../../assets/office/supply_note_blue.png";
import paperBallUrl from "../../../assets/office/supply_paper_ball.png";
import paperBallLinedUrl from "../../../assets/office/supply_paper_ball_lined.png";
import staplerUrl from "../../../assets/office/supply_stapler.png";
import paperClipUrl from "../../../assets/office/supply_paper_clip.png";
import binderClipUrl from "../../../assets/office/supply_binder_clip.png";
import cursorUrl from "../../../assets/office/cursor_arrow.png";
import type { Vec2 } from "../core/math";
import { DESK, GLASSES, KEYBOARD, MONITOR, NOTE_PAD, OFFICE_SET, pj } from "../scene/office-set";
import type { Box } from "../scene/props";
import { spriteHit, type Sprite } from "./images";

/**
 * 工位布景的手绘贴图（`assets/office/`）：生图模型照赌石摊那几张道具图的画风出的图，抠成透明底，
 * 再对到 scene/office-set.ts 的几何上（出图和对位的做法见 assets/office/PROMPTS.md）。
 *
 * 每张图贴在一个锚点周围的框里：锚点是几何上的一个点（桌子左前脚、杯底中心……），框是相对锚点的世界坐标，
 * 整张图拉伸进去（图已经裁到只剩不透明的部分，四边留一点余量）。框是让贴图的轮廓和几何的草图重合得最好的那个
 * （重合度：桌子 0.99、显示器 0.99、便利贴 0.98、鼠标 0.97、键盘 0.96、杯子 0.93；转椅 0.82，因为画成了圆鼓鼓的软垫，
 * 比草图的方块厚一点）。几何挪了，贴图跟着锚点走。
 */

export type OfficeArtKey = "desk" | "chair" | "monitor" | "keyboard" | "mouse" | "glasses" | "mug" | "notePad";

export interface ArtPlacement {
  /** SpriteStore 里的键。 */
  readonly sprite: string;
  /** 锚点（世界坐标）。转椅的锚点是底座中心，跟着椅子的姿态现算（{@link chairBase}），这里放 (0, 0)。 */
  readonly anchor: Vec2;
  /** 相对锚点的框（世界单位）。 */
  readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

const H = DESK.h;

export const OFFICE_ART: Partial<Record<OfficeArtKey, ArtPlacement>> = {
  /** 锚点：桌子左前脚着地处（三维原点）。 */
  desk: { sprite: "officeDesk", anchor: pj(0, 0, 0), box: { x: -0.59, y: -57.71, w: 124.92, h: 61.58 } },
  /** 锚点：底座中心着地处（随椅子走）。 */
  chair: { sprite: "officeChair", anchor: { x: 0, y: 0 }, box: { x: -35.1, y: -68.01, w: 64.98, h: 70.76 } },
  /** 锚点：显示器底座中心（桌面上）。 */
  monitor: { sprite: "officeMonitor", anchor: pj(MONITOR.x, H, MONITOR.z), box: { x: -21.96, y: -42.74, w: 43.71, h: 44.61 } },
  /** 锚点：键盘靠他那头的近角（桌面上）。 */
  keyboard: { sprite: "officeKeyboard", anchor: pj(KEYBOARD.x, H, KEYBOARD.z), box: { x: -0.76, y: -4.69, w: 26.41, h: 5.88 } },
  mouse: { sprite: "officeMouse", anchor: OFFICE_SET.mouse.body, box: { x: -4.57, y: -2.99, w: 9.16, h: 3.79 } },
  glasses: { sprite: "officeGlasses", anchor: pj(GLASSES.x, H, GLASSES.z), box: { x: -8.11, y: -6.69, w: 16.22, h: 7.27 } },
  /** 锚点：杯底中心。 */
  mug: { sprite: "officeMug", anchor: OFFICE_SET.mug.bottom, box: { x: -5.06, y: -10.29, w: 12.87, h: 11.52 } },
  notePad: { sprite: "officeNotePad", anchor: pj(NOTE_PAD.x, H, NOTE_PAD.z), box: { x: -8.16, y: -8.29, w: 16.13, h: 9.46 } },
};

/**
 * 贴图要加载的文件：布景（键和 {@link OFFICE_ART} 里的 `sprite` 对应）、甩他时掉出来的文具（scene/office-supplies.ts 的清单），
 * 还有彩蛋里他攥住的那支手绘光标。
 */
export const OFFICE_SPRITES: Readonly<Record<string, string>> = {
  officeDesk: deskUrl,
  officeChair: chairUrl,
  officeMonitor: monitorUrl,
  officeKeyboard: keyboardUrl,
  officeMouse: mouseUrl,
  officeGlasses: glassesUrl,
  officeMug: mugUrl,
  officeNotePad: notePadUrl,
  officePenBlack: penBlackUrl,
  officePenBlue: penBlueUrl,
  officePencil: pencilUrl,
  officeNoteYellow: noteYellowUrl,
  officeNotePink: notePinkUrl,
  officeNoteBlue: noteBlueUrl,
  officePaperBall: paperBallUrl,
  officePaperBallLined: paperBallLinedUrl,
  officeStapler: staplerUrl,
  officePaperClip: paperClipUrl,
  officeBinderClip: binderClipUrl,
  officeCursor: cursorUrl,
};

/** 贴图在世界里占的框（锚点放在 `at`）。 */
export function artRect(art: ArtPlacement, at: Vec2 = art.anchor): Box {
  const x0 = at.x + art.box.x;
  const y0 = at.y + art.box.y;
  return { x0, y0, x1: x0 + art.box.w, y1: y0 + art.box.h };
}

export function drawArt(ctx: CanvasRenderingContext2D, sprite: Sprite, art: ArtPlacement, at: Vec2 = art.anchor): void {
  ctx.drawImage(sprite.image, at.x + art.box.x, at.y + art.box.y, art.box.w, art.box.h);
}

/** 点中贴图上不透明的地方了吗（`pad` 是世界单位的外扩）。 */
export function hitArt(sprite: Sprite, art: ArtPlacement, p: Vec2, pad: number, at: Vec2 = art.anchor): boolean {
  const sx = sprite.width / art.box.w;
  const sy = sprite.height / art.box.h;
  return spriteHit(sprite, (p.x - at.x - art.box.x) * sx, (p.y - at.y - art.box.y) * sy, pad * Math.min(sx, sy));
}
