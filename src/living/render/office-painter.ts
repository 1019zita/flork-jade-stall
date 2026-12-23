import type { Actor } from "../cast/actor";
import type { Vec2 } from "../core/math";
import { SIDES, type Side } from "../rig/flork-model";
import { chairBase, chairGeometry, deskTopYAtFloor, OFFICE_SET, type ChairPose } from "../scene/office-set";
import { OFFICE_HOME_FLOOR_Y, type OfficeScene } from "../scene/office-scene";
import { OFFICE_CURSOR, type GrabbedCursor } from "../scene/office-supplies";
import type { Box } from "../scene/props";
import type { Frame, View } from "./compositor";
import type { SpriteStore } from "./images";
import { artRect, drawArt, OFFICE_ART, type OfficeArtKey } from "./office-art";
import * as sketch from "./office-sketch";
import type { PaintKit, SignatureSink, StageGuides, StagePainter } from "./stage-painter";

/** 切开主角那一遍用的裁剪框：横向、往上往下都远远超出画面。 */
const FAR = 1e4;

/** 桌子那一层由远到近的几件东西（有贴图画贴图，没有画草图）。线和热气一直是画出来的，插在中间。 */
const DESK_PIECES: ReadonlyArray<readonly [OfficeArtKey, (ctx: CanvasRenderingContext2D) => void]> = [
  ["desk", sketch.desk],
  ["monitor", sketch.monitor],
  ["keyboard", sketch.keyboard],
  ["mouse", sketch.mouse],
  ["glasses", sketch.glasses],
  ["mug", sketch.mug],
  ["notePad", sketch.notePad],
];

/**
 * 工位的画法：布景是手绘贴图（render/office-art.ts），对在 scene/office-set.ts 的几何上；贴图缺了画草图（render/office-sketch.ts）。
 *
 * 层序（后 → 前）：桌子的影子 → 转椅（总在他身后）→ 他攥住的光标（彩蛋）→ 主角
 *                  → 桌子那一层（桌子、显示器、垂下来的线、键盘、鼠标、眼镜、杯子和热气、便利贴）
 *                  → 屏幕漏出来的光 → 来访的人（之后由合成器画石子、文具、粒子、漫画标记、气泡）。
 * 主角和桌子那一层的前后看 OfficeScene.hostLayer：
 * - 坐在转椅上：他的那一遍按桌面分界线（OfficeScene.splitY）切成两半，线以下画在桌子那一层之前（被桌子挡住），
 *   线以上画在之后（挡住桌子后半和显示器）；
 * - 站在家那一排：整个人画在桌子那一层之前（走到桌子后面就整个被桌子、显示器和桌上的东西挡住）；
 * - 在前排或桌子前面的半空：整个人画在布景之后。
 * 伸到桌面上的手（以后敲键盘、拿杯子）不在前排时总压在桌子那一层上面。
 */
export class OfficePainter implements StagePainter<OfficeScene> {
  paint(ctx: CanvasRenderingContext2D, _view: View, frame: Frame<OfficeScene>, kit: PaintKit): void {
    const { host, stage: scene, time } = frame;
    const armOf =
      (actor: Actor) =>
      (side: Side): void =>
        kit.character.arm(ctx, actor.motor.geometry, side, time);
    const drawArm = armOf(host);

    ctx.save();
    ctx.translate(scene.shake.x * 0.3, 0);
    sketch.deskShadow(ctx);
    ctx.restore();
    const layer = scene.hostLayer;
    if (layer === "front") {
      this.chair(ctx, scene.chair, kit.sprites);
      this.deskLayer(ctx, scene, kit, time);
      this.glow(ctx, scene.shake);
      kit.shadow(host);
      this.cursor(ctx, scene.cursor, kit.sprites);
      kit.actor(host, drawArm, () => false, union({ ...FURNITURE_BOUNDS }, chairBounds(scene.chair)));
    } else {
      // 影子落在地上，转椅的脚压在影子上面。
      kit.shadow(host);
      this.chair(ctx, scene.chair, kit.sprites);
      this.cursor(ctx, scene.cursor, kit.sprites);
      const skip = (side: Side): boolean => scene.handOver[side];
      // 这时他身后只画了转椅：腿的衬边只垫在转椅上，不画到桌子底下的影子上。
      const backing = chairBounds(scene.chair);
      if (layer === "split") {
        const split = scene.splitY();
        // 分界线以下（多画 0.4 个单位，两半的接缝不露白）：先画他，桌子那一层再盖上去。
        ctx.save();
        ctx.beginPath();
        ctx.rect(-FAR, split - 0.4, 2 * FAR, FAR);
        ctx.clip();
        kit.actor(host, drawArm, skip, backing);
        ctx.restore();
        this.deskLayer(ctx, scene, kit, time);
        // 分界线以上：他挡住桌子后半和显示器。
        ctx.save();
        ctx.beginPath();
        ctx.rect(-FAR, split - FAR, 2 * FAR, FAR);
        ctx.clip();
        kit.actor(host, drawArm, skip, backing);
        ctx.restore();
      } else {
        // 站在家那一排：桌子那一层整个盖在他身上（从桌子后面走过去时，只有高出桌面、没被显示器挡住的地方看得见）。
        kit.actor(host, drawArm, skip, backing);
        this.deskLayer(ctx, scene, kit, time);
      }
      // 伸到桌面上的手（以后敲键盘、拿杯子）压在桌子那一层上面。
      for (const side of SIDES) if (skip(side)) drawArm(side);
      this.glow(ctx, scene.shake);
    }

    // 来访的人：站在屏幕地面上，整个人在布景前面。
    for (const visitor of frame.visitors) {
      kit.shadow(visitor);
      kit.actor(visitor, armOf(visitor), () => false);
    }
  }

  /** 整套布景（转椅、桌子、显示器和光、桌上的东西、热气）+ 他攥住的光标 + 晃动余量。贴图和草图的范围都算上（贴图没加载时画草图）。 */
  bounds(frame: Frame<OfficeScene>): Box {
    const scene = frame.stage;
    const box = { ...SET_BOUNDS };
    union(box, chairBounds(scene.chair));
    if (scene.cursor) union(box, cursorBounds(scene.cursor));
    if (scene.isShaking) {
      const s = scene.shake;
      const pad = Math.ceil(Math.hypot(s.x, s.y) * 1.5) + 4;
      box.x0 -= pad;
      box.y0 -= pad;
      box.x1 += pad;
      box.y1 += pad;
    }
    return box;
  }

  /** 主角和桌子那一层的前后、桌面分界线、转椅的姿态、桌子的晃动、他攥住的光标（淡出时逐帧画）。 */
  sign(frame: Frame<OfficeScene>, out: SignatureSink): void {
    const scene = frame.stage;
    out.key(`office:${scene.hostLayer}`);
    const cursor = scene.cursor;
    if (cursor) {
      out.key(cursor.fading ? "cursor:fading" : "cursor:held");
      out.point(cursor.tip);
      if (cursor.fading) out.urgent("cursorFade");
    }
    for (const side of SIDES) out.key(scene.handOver[side] ? "o" : "u");
    out.length(scene.splitY());
    const c = scene.chair;
    out.length(c.x);
    out.length(c.z);
    out.length(c.psi * 40);
    out.length(c.recline * 40);
    out.length(scene.shake.x);
    out.length(scene.shake.y);
    if (scene.isShaking) out.urgent("officeShake");
  }

  /** 桌面的四边形，和家那一排的桌面分界线。 */
  guides(): StageGuides {
    const split = deskTopYAtFloor(OFFICE_HOME_FLOOR_Y);
    return { outlines: [OFFICE_SET.desk.top], lines: [[{ x: 0, y: split }, { x: 400, y: split }]] };
  }

  // ------------------------------------------------------------------
  // 布景
  // ------------------------------------------------------------------

  /** 转椅：影子总是画出来的，椅子本身有贴图画贴图。整把椅子在他身后。 */
  private chair(ctx: CanvasRenderingContext2D, pose: ChairPose, sprites: SpriteStore): void {
    const g = chairGeometry(pose);
    sketch.chairShadow(ctx, g);
    const art = OFFICE_ART.chair;
    const sprite = art ? sprites.get(art.sprite) : null;
    if (art && sprite) drawArt(ctx, sprite, art, chairBase(pose));
    else sketch.chair(ctx, g);
  }

  /**
   * 他攥住的那支光标：箭头尖钉在半空（真光标被他截住的地方），他的手压在箭尾的柄上（所以画在他之前）。
   * 贴图没加载时画一支白箭头。
   */
  private cursor(ctx: CanvasRenderingContext2D, cursor: GrabbedCursor | null, sprites: SpriteStore): void {
    if (!cursor || cursor.fade <= 0.01) return;
    const c = OFFICE_CURSOR;
    const x = cursor.tip.x - c.tip.x;
    const y = cursor.tip.y - c.tip.y;
    ctx.save();
    ctx.globalAlpha *= Math.min(1, cursor.fade);
    const sprite = sprites.get(c.sprite);
    if (sprite) {
      ctx.drawImage(sprite.image, x, y, c.w, c.h);
    } else {
      const t = cursor.tip;
      ctx.beginPath();
      ctx.moveTo(t.x, t.y);
      for (const [dx, dy] of CURSOR_ARROW) ctx.lineTo(t.x + dx, t.y + dy);
      ctx.closePath();
      ctx.fillStyle = "#fbfbfb";
      ctx.fill();
      ctx.lineWidth = 0.8;
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#1a1a1a";
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 桌子那一层（由远到近）。晃的时候一起平移。 */
  private deskLayer(ctx: CanvasRenderingContext2D, scene: OfficeScene, kit: PaintKit, time: number): void {
    const s = scene.shake;
    ctx.save();
    ctx.translate(s.x, s.y);
    for (const [key, fallback] of DESK_PIECES) {
      const art = OFFICE_ART[key];
      const sprite = art ? kit.sprites.get(art.sprite) : null;
      if (art && sprite) drawArt(ctx, sprite, art);
      else fallback(ctx);
      // 线从显示器后面出来、翻过桌子右侧垂下去：压在显示器上，被它前面的小东西挡住。
      if (key === "monitor") sketch.cables(ctx);
      // 热气跟着线条抖动的节拍换形（抖动的帧本来就会重画，不用另外逐帧画）；抖动关掉时不动。
      if (key === "mug") {
        const style = kit.character.style;
        sketch.steam(ctx, style.boil > 0 ? Math.floor(time * style.boilFps) : null);
      }
    }
    ctx.restore();
  }

  private glow(ctx: CanvasRenderingContext2D, shake: Vec2): void {
    ctx.save();
    ctx.translate(shake.x, shake.y);
    sketch.glow(ctx);
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// 范围
// ---------------------------------------------------------------------------

function union(into: Box, b: Box): Box {
  into.x0 = Math.min(into.x0, b.x0);
  into.y0 = Math.min(into.y0, b.y0);
  into.x1 = Math.max(into.x1, b.x1);
  into.y1 = Math.max(into.y1, b.y1);
  return into;
}

/** 桌子和桌上的东西（不含影子、屏幕光、热气）静止时的范围。 */
const FURNITURE_BOUNDS: Box = (() => {
  const box = sketch.sketchBounds("cables");
  for (const [key] of DESK_PIECES) {
    union(box, sketch.sketchBounds(key));
    const art = OFFICE_ART[key];
    if (art) union(box, artRect(art));
  }
  return box;
})();

/** 桌子那一层（含影子、屏幕光、热气）静止时的范围。 */
const SET_BOUNDS: Box = (() => {
  const set = OFFICE_SET;
  const box = union(sketch.boxOf(set.desk.shadow, 1), FURNITURE_BOUNDS);
  const { c, r } = set.monitor.glow;
  union(box, { x0: c.x - r - 1, y0: c.y - r - 1, x1: c.x + r + 1, y1: c.y + r + 1 });
  const m = set.mug;
  union(box, { x0: m.top.x - m.r1 - 4, y0: m.top.y - sketch.STEAM_HEIGHT - 5, x1: m.top.x + m.r1 + 8, y1: m.top.y });
  return box;
})();

/** 光标贴图缺了时画的白箭头（相对箭头尖，世界单位）。 */
const CURSOR_ARROW: ReadonlyArray<readonly [number, number]> = [
  [0, 8.6],
  [2.1, 6.6],
  [3.7, 10],
  [5.2, 9.3],
  [3.6, 6],
  [6.2, 6],
];

function cursorBounds(cursor: GrabbedCursor): Box {
  const c = OFFICE_CURSOR;
  const x0 = cursor.tip.x - c.tip.x - 1;
  const y0 = cursor.tip.y - c.tip.y - 1;
  return { x0, y0, x1: x0 + c.w + 2, y1: y0 + c.h + 2 };
}

function chairBounds(pose: ChairPose): Box {
  const box = sketch.chairBounds(chairGeometry(pose));
  const art = OFFICE_ART.chair;
  return art ? union(box, artRect(art, chairBase(pose))) : box;
}
