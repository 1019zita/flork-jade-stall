import type { Actor } from "../cast/actor";
import { EYES, SIDES, type Side } from "../rig/flork-model";
import { WORN_GLASSES } from "../scene/desk-items";
import { chairGeometry, deskTopYAtFloor, OFFICE_SET, type ChairPose } from "../scene/office-set";
import { OFFICE_HOME_FLOOR_Y, type OfficeScene } from "../scene/office-scene";
import { OFFICE_CURSOR, type GrabbedCursor } from "../scene/office-supplies";
import type { Box, Prop } from "../scene/props";
import { popLook, TYPING_CELLS } from "../scene/typing-pops";
import type { Frame, View } from "./compositor";
import type { SpriteStore } from "./images";
import { artRect, chairRect, drawArt, drawChair, OFFICE_ART, type OfficeArtKey } from "./office-art";
import * as sketch from "./office-sketch";
import { drawSprite } from "./sprite-draw";
import type { ActorLayers, PaintKit, SignatureSink, StageGuides, StagePainter } from "./stage-painter";

/** 切开主角那一遍用的裁剪框：横向、往上往下都远远超出画面。 */
const FAR = 1e4;

/** 桌子那一层由远到近的几件东西（有贴图画贴图，没有画草图）。线一直是画出来的；杯子不在手里时插在便利贴前面。 */
const DESK_PIECES: ReadonlyArray<readonly [OfficeArtKey, (ctx: CanvasRenderingContext2D) => void]> = [
  ["desk", sketch.desk],
  ["monitor", sketch.monitor],
  ["keyboard", sketch.keyboard],
  ["mouse", sketch.mouse],
  ["notePad", sketch.notePad],
];

/**
 * 工位的画法：布景是手绘贴图（render/office-art.ts），对在 scene/office-set.ts 的几何上；贴图缺了画草图（render/office-sketch.ts）。
 *
 * 层序（后 → 前）：桌子的影子 → 转椅（总在他身后）→ 他攥住的光标（彩蛋）→ 主角（戴着的眼镜画在身体和身前的手臂之间，手里的杯子最后）
 *                  → 桌子那一层（桌子、显示器、垂下来的线、键盘、鼠标、便利贴、放在桌上的杯子）
 *                  → 搁在近端桌边的眼镜 → 屏幕漏出来的光 → 飞回桌上的杯子、眼镜 → 敲键盘蹦出来的小字
 *                  → 来访的人（之后由合成器画石子、文具、粒子、漫画标记、气泡）。
 * 主角和桌子那一层的前后看 OfficeScene.hostLayer：
 * - 坐在转椅上：他的那一遍按桌面分界线（OfficeScene.splitY）切成两半，线以下画在桌子那一层之前（被桌子挡住），
 *   线以上画在之后（挡住桌子后半和显示器）；敲键盘、拿杯子的手都在线以上，自然在桌上的东西前面；
 *   眼镜搁在他和镜头之间的桌边，等他画完了再画；拿起、放下眼镜的那只手也整个画在桌子前面（OfficeScene.handOver）；
 * - 站在家那一排：整个人画在桌子那一层之前（走到桌子后面就整个被桌子、显示器和桌上的东西挡住）；
 * - 在前排或桌子前面的半空：整个人画在布景之后。
 */
export class OfficePainter implements StagePainter<OfficeScene> {
  paint(ctx: CanvasRenderingContext2D, view: View, frame: Frame<OfficeScene>, kit: PaintKit): void {
    const { host, stage: scene, time } = frame;
    const style = kit.character.style;
    // 热气跟着线条抖动的节拍换形（抖动的帧本来就会重画，不用另外逐帧画）；抖动关掉时不动。
    const beat = style.boil > 0 ? Math.floor(time * style.boilFps) : null;
    const { mug, glasses } = scene;
    const armOf =
      (actor: Actor) =>
      (side: Side): void => {
        // 眼镜捏在指头里：画在手后面。杯子盖在手上（手指从杯柄里穿过去），见 paintHost。
        if (glasses.heldBy(actor.motor, side)) this.glasses(ctx, scene, kit.sprites);
        kit.character.arm(ctx, actor.motor.geometry, side, time);
      };
    const drawArm = armOf(host);
    const paintHost = (layers: ActorLayers): void => {
      kit.actor(host, drawArm, { ...layers, worn: glasses.worn ? () => this.glasses(ctx, scene, kit.sprites) : undefined });
      if (mug.heldBy(host.motor) && !scene.spinRecovery) this.mug(ctx, scene, beat);
    };

    ctx.save();
    ctx.translate(scene.shake.x * 0.3, 0);
    sketch.deskShadow(ctx);
    ctx.restore();
    const layer = scene.hostLayer;
    if (layer === "front") {
      this.chair(ctx, scene.chair, kit.sprites);
      this.deskLayer(ctx, scene, kit.sprites, beat);
      this.nearSide(ctx, scene, kit.sprites);
      this.glow(ctx, scene);
      kit.shadow(host);
      this.cursor(ctx, scene.cursor, kit.sprites);
      paintHost({ backing: union({ ...FURNITURE_BOUNDS }, chairBounds(scene.chair)) });
    } else {
      // 影子落在地上，转椅的脚压在影子上面。
      kit.shadow(host);
      this.chair(ctx, scene.chair, kit.sprites);
      this.cursor(ctx, scene.cursor, kit.sprites);
      const skip = (side: Side): boolean => scene.handOver[side];
      // 这时他身后只画了转椅：腿的衬边只垫在转椅上，不画到桌子底下的影子上。
      const backing = chairBounds(scene.chair);
      if (layer === "split") {
        // 分界线对齐到整行设备像素：半行像素会让两半都只盖住一部分，藏在身体后面的手臂就从接缝里透出一道灰线。
        const split = wholePixel(view, scene.splitY());
        // 分界线以下：先画他，桌子那一层再盖上去。
        ctx.save();
        ctx.beginPath();
        ctx.rect(-FAR, split, 2 * FAR, FAR);
        ctx.clip();
        paintHost({ skip, backing });
        ctx.restore();
        this.deskLayer(ctx, scene, kit.sprites, beat);
        // 分界线以上：他挡住桌子后半和显示器。
        ctx.save();
        ctx.beginPath();
        ctx.rect(-FAR, split - FAR, 2 * FAR, FAR);
        ctx.clip();
        paintHost({ skip, backing });
        ctx.restore();
      } else {
        // 站在家那一排：桌子那一层整个盖在他身上（从桌子后面走过去时，只有高出桌面、没被显示器挡住的地方看得见）。
        paintHost({ skip, backing });
        this.deskLayer(ctx, scene, kit.sprites, beat);
      }
      this.nearSide(ctx, scene, kit.sprites);
      for (const side of SIDES) if (skip(side)) drawArm(side);
      this.glow(ctx, scene);
    }

    // 从他手里飞回桌上的杯子、眼镜：路上在最前面，落稳了才归进桌子那一层。
    if (scene.onDesk(mug) && !mug.resting) this.mug(ctx, scene, beat);
    if (scene.onDesk(glasses) && !glasses.resting) this.glasses(ctx, scene, kit.sprites);
    this.pops(ctx, scene, kit.sprites);

    // 来访的人：站在屏幕地面上，整个人在布景前面。
    for (const visitor of frame.visitors) {
      kit.shadow(visitor);
      kit.actor(visitor, armOf(visitor));
    }
  }

  /** 整套布景（转椅、桌子、显示器和光、桌上的东西、热气）+ 拿起来的杯子、眼镜 + 蹦出来的小字 + 他攥住的光标 + 晃动余量。贴图和草图的范围都算上（贴图没加载时画草图）。 */
  bounds(frame: Frame<OfficeScene>): Box {
    const scene = frame.stage;
    const box = { ...SET_BOUNDS };
    union(box, chairBounds(scene.chair));
    if (scene.cursor) union(box, cursorBounds(scene.cursor));
    if (!scene.mug.gone && !scene.mug.resting) {
      const b = scene.mug.worldBox();
      union(box, { x0: b.x0 - 4, y0: b.y0 - sketch.STEAM_HEIGHT - 4, x1: b.x1 + 4, y1: b.y1 + 2 });
    }
    if (!scene.glasses.worn && !scene.glasses.resting) {
      const b = scene.glasses.worldBox();
      // 正在戴上、摘下时镜框撑开着，比叠起来大。
      const pad = scene.glasses.open ? WORN_GLASSES.w * 0.5 : 2;
      union(box, { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad });
    }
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

  /** 主角和桌子那一层的前后、桌面分界线、转椅的姿态、杯子和眼镜、屏幕光、蹦出来的小字、桌子的晃动、他攥住的光标（淡出时逐帧画）。 */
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

    const { mug, glasses } = scene;
    out.key(mug.gone ? "noMug" : `${mug.drink}${mug.empty ? ":empty" : ""}`);
    out.prop(mug);
    out.amount(mug.gone ? 0 : mug.steam);
    out.key(glasses.worn ? "worn" : glasses.open ? "open" : "folded");
    out.prop(glasses);
    if (glasses.open) {
      const f = glasses.frame();
      const { mid, w } = WORN_GLASSES;
      for (const u of [-mid.x, w - mid.x]) out.point({ x: f.o.x + f.x.x * u, y: f.o.y + f.x.y * u });
      out.amount(glasses.glint);
    }

    const glow = scene.work.glow;
    out.amount(glow.level);
    for (const v of glow.rgb) out.amount(v / 255);

    const { items } = scene.pops;
    out.key(`pops:${items.length}`);
    if (items.length > 0) out.animated("typingPops");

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

  /** 转椅：影子总是画出来的，椅子本身有贴图画贴图（靠背按后仰的角度斜切）。整把椅子在他身后。 */
  private chair(ctx: CanvasRenderingContext2D, pose: ChairPose, sprites: SpriteStore): void {
    const g = chairGeometry(pose);
    sketch.chairShadow(ctx, g);
    const art = OFFICE_ART.chair;
    const sprite = art ? sprites.get(art.sprite) : null;
    if (art && sprite) drawChair(ctx, sprite, art, pose);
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
  private deskLayer(ctx: CanvasRenderingContext2D, scene: OfficeScene, sprites: SpriteStore, beat: number | null): void {
    const s = scene.shake;
    ctx.save();
    ctx.translate(s.x, s.y);
    for (const [key, fallback] of DESK_PIECES) {
      const art = OFFICE_ART[key];
      const sprite = art ? sprites.get(art.sprite) : null;
      if (art && sprite) drawArt(ctx, sprite, art);
      else fallback(ctx);
      // 线从显示器后面出来、翻过桌子右侧垂下去：压在显示器上，被它前面的小东西挡住。
      if (key === "monitor") sketch.cables(ctx);
    }
    if (scene.onDesk(scene.mug) && scene.mug.resting) this.mug(ctx, scene, beat);
    ctx.restore();
  }

  /** 搁在近端桌边的眼镜（和桌子一起晃）：离镜头比坐着的他还近，整个画在他前面，不能按桌面分界线切开。 */
  private nearSide(ctx: CanvasRenderingContext2D, scene: OfficeScene, sprites: SpriteStore): void {
    if (!scene.onDesk(scene.glasses) || !scene.glasses.resting) return;
    ctx.save();
    ctx.translate(scene.shake.x, scene.shake.y);
    this.glasses(ctx, scene, sprites);
    ctx.restore();
  }

  /** 屏幕漏出来的光：颜色和亮度跟着屏幕上的状态。 */
  private glow(ctx: CanvasRenderingContext2D, scene: OfficeScene): void {
    const { rgb, level } = scene.work.glow;
    if (level <= 0.01) return;
    ctx.save();
    ctx.translate(scene.shake.x, scene.shake.y);
    sketch.glow(ctx, rgb, level);
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // 会被拿起来的东西
  // ------------------------------------------------------------------

  /** 杯子和它冒的热气（在桌上、在手里、飞在半空都是同一画法）。热气总是往上飘，不跟着杯子歪。 */
  private mug(ctx: CanvasRenderingContext2D, scene: OfficeScene, beat: number | null): void {
    const { mug } = scene;
    if (mug.gone) return;
    drawItem(ctx, mug, sketch.mug);
    sketch.steam(ctx, mug.point("top"), beat, mug.steam);
  }

  /** 眼镜：叠着的贴图；在脸上（或者正在戴上、摘下）画撑开的那副，镜片上带一点屏幕的颜色。 */
  private glasses(ctx: CanvasRenderingContext2D, scene: OfficeScene, sprites: SpriteStore): void {
    const { glasses } = scene;
    const sprite = glasses.open ? sprites.get(WORN_GLASSES.sprite) : null;
    if (!glasses.open) {
      drawItem(ctx, glasses, sketch.glasses);
      return;
    }
    const { o, x, y } = glasses.frame();
    const { w, h, mid, lens } = WORN_GLASSES;
    const half = (EYES.near.x - EYES.far.x) / 2;
    const { rgb, level } = scene.work.glow;
    ctx.save();
    ctx.transform(x.x, x.y, y.x, y.y, o.x, o.y);
    ctx.fillStyle = `rgba(${rgb.map((v) => Math.round(v)).join(", ")}, ${(0.3 * level).toFixed(3)})`;
    for (const u of [-half, half]) {
      ctx.beginPath();
      ctx.arc(u, 0, lens, 0, Math.PI * 2);
      ctx.fill();
    }
    if (sprite) ctx.drawImage(sprite.image, -mid.x, -mid.y, w, h);
    else sketch.wornGlasses(ctx, half, lens);
    if (glasses.glint > 0.02) sketch.glint(ctx, half, lens, glasses.glint);
    ctx.restore();
  }

  /** 敲键盘蹦出来的小字（贴图没加载就不画）。 */
  private pops(ctx: CanvasRenderingContext2D, scene: OfficeScene, sprites: SpriteStore): void {
    const atlas = scene.pops.items.length > 0 ? sprites.get("officeTypingWords") : null;
    if (!atlas) return;
    for (const pop of scene.pops.items) {
      const cell = TYPING_CELLS[pop.cell];
      const { scale, alpha } = popLook(pop);
      const k = scale * 0.1;
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.translate(pop.pos.x, pop.pos.y);
      ctx.rotate(pop.angle);
      ctx.drawImage(atlas.image, cell.x, cell.y, cell.w, cell.h, (-cell.w * k) / 2, (-cell.h * k) / 2, cell.w * k, cell.h * k);
      ctx.restore();
    }
  }
}

/** 会被拿起来的东西：贴图按握点、转角画；贴图缺了把它在桌上的草图挪过来画。 */
function drawItem(ctx: CanvasRenderingContext2D, item: Prop, fallback: (ctx: CanvasRenderingContext2D) => void): void {
  if (item.sprite) {
    drawSprite(ctx, item.sprite, item.pos, item.grip, item.spec.scale, item.angle, item.fx);
    return;
  }
  const { home } = item.spec;
  ctx.save();
  ctx.translate(item.pos.x, item.pos.y);
  ctx.rotate(item.angle);
  ctx.scale(item.fx, 1);
  ctx.translate(-home.x, -home.y);
  fallback(ctx);
  ctx.restore();
}

/** 世界坐标的一条水平线挪到最近的一行整设备像素上。 */
function wholePixel(view: View, y: number): number {
  const k = view.scale * view.dpr;
  const offset = view.oy * view.dpr;
  return (Math.round(y * k + offset) - offset) / k;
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
  for (const key of [...DESK_PIECES.map(([piece]) => piece), "glasses", "mug"] as const) {
    union(box, sketch.sketchBounds(key));
    const art = OFFICE_ART[key];
    if (art) union(box, artRect(art));
  }
  return box;
})();

/** 桌子那一层（含影子、屏幕光、热气、蹦出来的小字）静止时的范围。 */
const SET_BOUNDS: Box = (() => {
  const set = OFFICE_SET;
  const box = union(sketch.boxOf(set.desk.shadow, 1), FURNITURE_BOUNDS);
  const { c, r } = set.monitor.glow;
  union(box, { x0: c.x - r - 1, y0: c.y - r - 1, x1: c.x + r + 1, y1: c.y + r + 1 });
  const m = set.mug;
  return union(box, { x0: m.top.x - m.r1 - 4, y0: m.top.y - sketch.STEAM_HEIGHT - 5, x1: m.top.x + m.r1 + 8, y1: m.top.y });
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
  return art ? union(box, chairRect(art, pose)) : box;
}
