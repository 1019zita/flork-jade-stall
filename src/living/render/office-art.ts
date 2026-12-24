import deskUrl from "../../../assets/office/desk_wood.png";
import chairUrl from "../../../assets/office/swivel_chair.png";
import monitorUrl from "../../../assets/office/monitor_back.png";
import keyboardUrl from "../../../assets/office/keyboard.png";
import mouseUrl from "../../../assets/office/mouse.png";
import glassesUrl from "../../../assets/office/glasses_folded.png";
import glassesWornUrl from "../../../assets/office/glasses_worn.png";
import mugUrl from "../../../assets/office/mug_coffee.png";
import mugTeaUrl from "../../../assets/office/mug_tea.png";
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
import bubblesUrl from "../../../assets/office/office_bubbles.png";
import typingUrl from "../../../assets/office/typing_words.png";
import mugStarUrl from "../../../assets/office/mug_star.png";
import tieRedUrl from "../../../assets/office/wear_tie_red.png";
import headphonesUrl from "../../../assets/office/wear_headphones.png";
import badgeUrl from "../../../assets/office/wear_badge.png";
import lanyardUrl from "../../../assets/office/wear_lanyard.png";
import sproutUrl from "../../../assets/office/wear_sprout.png";
import beanieUrl from "../../../assets/office/wear_beanie.png";
import pompomUrl from "../../../assets/office/wear_pompom.png";
import laptopUrl from "../../../assets/office/guest_laptop.png";
import filesUrl from "../../../assets/office/guest_files.png";
import planeUrl from "../../../assets/office/guest_plane.png";
import popperUrl from "../../../assets/office/guest_popper.png";
import bagUrl from "../../../assets/office/guest_bag.png";
import tubUrl from "../../../assets/office/guest_popcorn.png";
import popcorn1Url from "../../../assets/office/popcorn_1.png";
import popcorn2Url from "../../../assets/office/popcorn_2.png";
import popcorn3Url from "../../../assets/office/popcorn_3.png";
import monitorFrontUrl from "../../../assets/office/monitor_front.png";
import coatArmUrl from "../../../assets/office/coat_arm.png";
import coatBackUrl from "../../../assets/office/coat_back.png";
import coatChairUrl from "../../../assets/office/coat_chair.png";
import nightNotesUrl from "../../../assets/office/night_notes.png";
import nightBubblesUrl from "../../../assets/office/night_bubbles.png";
import visitorBubblesUrl from "../../../assets/office/visitor_bubbles.png";
import type { Vec2 } from "../core/math";
import { CHAIR_HOME, chairBase, chairFlip, DESK, GLASSES, KEYBOARD, MONITOR, NOTE_PAD, OFFICE_SET, pj, ROLL_ACROSS, type ChairPose } from "../scene/office-set";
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

/**
 * 转过来正对镜头的显示器（隐藏剧情里同事把它转向自己，见 scene/desk-gear.ts）：和背面那张同一个锚点。
 * `screen` 是屏幕的四个角（贴图像素，左上起顺时针），代码画在这里面。
 */
export const MONITOR_FRONT: ArtPlacement & { readonly screen: readonly Vec2[] } = {
  sprite: "officeMonitorFront",
  anchor: pj(MONITOR.x, H, MONITOR.z),
  box: { x: -21.38, y: -42.28, w: 42.8, h: 43.6 },
  screen: [
    { x: 48, y: 53 },
    { x: 391, y: 41 },
    { x: 392, y: 298 },
    { x: 48, y: 310 },
  ],
};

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
 * 贴图要加载的文件：布景（键和 {@link OFFICE_ART} 里的 `sprite` 对应）、戴在脸上的眼镜和茶杯（scene/desk-items.ts）、
 * 甩他时掉出来的文具（scene/office-supplies.ts 的清单）、彩蛋里他攥住的那支手绘光标，
 * 工位的气泡（scene/bubble-art.ts，两张图集）和敲键盘蹦出来的小字（scene/typing-pops.ts），
 * 来串门的同事戴的（scene/wear.ts）、带来的东西（scene/guest-props.ts），
 * 还有隐藏剧情里的：转过来的显示器（{@link MONITOR_FRONT}）、外套和便利贴（scene/night-kit.ts）、说的话。
 */
export const OFFICE_SPRITES: Readonly<Record<string, string>> = {
  officeDesk: deskUrl,
  officeChair: chairUrl,
  officeMonitor: monitorUrl,
  officeKeyboard: keyboardUrl,
  officeMouse: mouseUrl,
  officeGlasses: glassesUrl,
  officeGlassesWorn: glassesWornUrl,
  officeMug: mugUrl,
  officeMugTea: mugTeaUrl,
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
  officeBubbles: bubblesUrl,
  officeTypingWords: typingUrl,
  officeMugStar: mugStarUrl,
  visitorBubbles: visitorBubblesUrl,
  wearTieRed: tieRedUrl,
  wearHeadphones: headphonesUrl,
  wearBadge: badgeUrl,
  wearLanyard: lanyardUrl,
  wearSprout: sproutUrl,
  wearBeanie: beanieUrl,
  wearPompom: pompomUrl,
  guestLaptop: laptopUrl,
  guestFiles: filesUrl,
  guestPlane: planeUrl,
  guestPopper: popperUrl,
  guestBag: bagUrl,
  guestPopcorn: tubUrl,
  popcorn1: popcorn1Url,
  popcorn2: popcorn2Url,
  popcorn3: popcorn3Url,
  officeMonitorFront: monitorFrontUrl,
  coatArm: coatArmUrl,
  coatBack: coatBackUrl,
  coatChair: coatChairUrl,
  nightNotes: nightNotesUrl,
  nightBubbles: nightBubblesUrl,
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

// ---------------------------------------------------------------------------
// 转椅：靠背后仰、整把转向
// ---------------------------------------------------------------------------

/** 靠背从贴图的这条线（相对底座中心的 y，座面后沿那道缝）以上算起，后仰时绕着它倒。 */
const CHAIR_HINGE = -23.34;

/**
 * 靠背相对贴图（按 CHAIR_HOME 的后仰画的）又往后倒了多少。靠背是竖着的一块板，绕座面后沿倒下去：
 * 屏幕上每往上一截就往后（左）挪一截、矮一点，正好是一次斜切。
 */
function chairShear(pose: ChairPose): { x: number; y: number } {
  const extra = pose.recline - CHAIR_HOME.recline;
  return { x: ROLL_ACROSS * Math.sin(extra), y: Math.cos(extra) };
}

/** 把画布绕底座中心翻到椅子转向的那一面：之后照朝着桌子的样子画。调用方负责 save / restore。 */
export function turnChair(ctx: CanvasRenderingContext2D, pose: ChairPose): void {
  if (pose.turn === 1) return;
  const { x } = chairBase(pose);
  const f = chairFlip(pose.turn);
  ctx.transform(f, 0, 0, 1, x * (1 - f), 0);
}

/** 屏幕上的一点，对应椅子朝着桌子时的哪一点。 */
export function unturnedChairPoint(pose: ChairPose, p: Vec2): Vec2 {
  const { x } = chairBase(pose);
  return pose.turn === 1 ? p : { x: x + (p.x - x) / chairFlip(pose.turn), y: p.y };
}

/** 朝着桌子时占的范围，转过去以后占哪儿。 */
export function turnedChairBox(pose: ChairPose, box: Box): Box {
  if (pose.turn === 1) return box;
  const { x } = chairBase(pose);
  const f = chairFlip(pose.turn);
  const a = x + (box.x0 - x) * f;
  const b = x + (box.x1 - x) * f;
  return { x0: Math.min(a, b), y0: box.y0, x1: Math.max(a, b), y1: box.y1 };
}

/** 画转椅：先画斜切过的靠背，再把座面和底座盖上去（接缝多画一点，不露白）。 */
export function drawChair(ctx: CanvasRenderingContext2D, sprite: Sprite, art: ArtPlacement, pose: ChairPose): void {
  const at = chairBase(pose);
  const shear = chairShear(pose);
  ctx.save();
  turnChair(ctx, pose);
  if (Math.abs(shear.x) < 1e-3) {
    drawArt(ctx, sprite, art, at);
    ctx.restore();
    return;
  }
  const { box } = art;
  const perPx = box.h / sprite.height;
  const cut = Math.round((CHAIR_HINGE - box.y) / perPx);
  ctx.save();
  // x' = x + shear.x·(y − 铰链)，y' = 铰链 + shear.y·(y − 铰链)（相对底座中心）。
  ctx.transform(1, 0, shear.x, shear.y, at.x - shear.x * CHAIR_HINGE, at.y + CHAIR_HINGE * (1 - shear.y));
  const upper = Math.min(sprite.height, cut + 4);
  ctx.drawImage(sprite.image, 0, 0, sprite.width, upper, box.x, box.y, box.w, upper * perPx);
  ctx.restore();
  ctx.drawImage(sprite.image, 0, cut, sprite.width, sprite.height - cut, at.x + box.x, at.y + box.y + cut * perPx, box.w, (sprite.height - cut) * perPx);
  ctx.restore();
}

/** 屏幕上的一点对应椅子朝着桌子、靠背没往后倒时贴图上的哪一点（命中测试用）。 */
export function chairArtPoint(pose: ChairPose, p: Vec2): Vec2 {
  const at = chairBase(pose);
  const shear = chairShear(pose);
  const q = unturnedChairPoint(pose, p);
  const dy = (q.y - at.y - CHAIR_HINGE) / shear.y;
  return dy >= 0 ? q : { x: q.x - shear.x * dy, y: at.y + CHAIR_HINGE + dy };
}

/** 转椅贴图占的范围（靠背倒过去、椅子转过去以后）。 */
export function chairRect(art: ArtPlacement, pose: ChairPose): Box {
  const at = chairBase(pose);
  const rect = artRect(art, at);
  const lean = chairShear(pose).x * (art.box.y - CHAIR_HINGE);
  return turnedChairBox(pose, { x0: rect.x0 + Math.min(0, lean), y0: rect.y0, x1: rect.x1 + Math.max(0, lean), y1: rect.y1 });
}

/** 点中贴图上不透明的地方了吗（`pad` 是世界单位的外扩）。 */
export function hitArt(sprite: Sprite, art: ArtPlacement, p: Vec2, pad: number, at: Vec2 = art.anchor): boolean {
  const sx = sprite.width / art.box.w;
  const sy = sprite.height / art.box.h;
  return spriteHit(sprite, (p.x - at.x - art.box.x) * sx, (p.y - at.y - art.box.y) * sy, pad * Math.min(sx, sy));
}
