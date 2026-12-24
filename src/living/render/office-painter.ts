import type { Actor } from "../cast/actor";
import { lerp, type Vec2 } from "../core/math";
import { EYES, SIDES, type Side } from "../rig/flork-model";
import { CODE_ROWS } from "../scene/desk-gear";
import { Mug, WORN_GLASSES } from "../scene/desk-items";
import { Flyer, Laptop, LAPTOP_SCREEN } from "../scene/guest-props";
import { ArmHoodie, coatBox, NOTE_IDS, NOTE_SIZE, NOTE_SLOTS, NOTE_SPRITE, noteCell, StickyNote, type CoatPlacement } from "../scene/night-kit";
import { chairGeometry, deskTopYAtFloor, INK, OFFICE_SET, type ChairPose } from "../scene/office-set";
import { OFFICE_HOME_FLOOR_Y, type OfficeScene } from "../scene/office-scene";
import { OFFICE_CURSOR, type GrabbedCursor } from "../scene/office-supplies";
import type { Box, Prop } from "../scene/props";
import { popLook, TYPING_CELLS } from "../scene/typing-pops";
import type { Frame, View } from "./compositor";
import type { SpriteStore } from "./images";
import { artRect, chairRect, drawArt, drawChair, MONITOR_FRONT, OFFICE_ART, turnChair, turnedChairBox, type OfficeArtKey } from "./office-art";
import * as sketch from "./office-sketch";
import { drawCell, drawSprite } from "./sprite-draw";
import type { ActorLayers, PaintKit, SignatureSink, StageGuides, StagePainter } from "./stage-painter";

/** 切开主角那一遍用的裁剪框：横向、往上往下都远远超出画面。 */
const FAR = 1e4;

/** 桌子那一层的东西：除了转椅都是。 */
type DeskPiece = Exclude<OfficeArtKey, "chair">;

/** 桌子那一层由远到近的几件东西（有贴图画贴图，没有画草图）。线一直是画出来的；放在桌上的杯子、文件画在便利贴前面。 */
const DESK_PIECES: ReadonlyArray<readonly [DeskPiece, (ctx: CanvasRenderingContext2D) => void]> = [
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
 *                  → 桌子那一层（桌子、显示器、垂下来的线、键盘、鼠标、便利贴、放在桌上的杯子和工单；键盘被拉走了就画在最后）
 *                  → 搁在近端桌边的眼镜 → 屏幕漏出来的光 → 飞回桌上的杯子、眼镜 → 敲键盘蹦出来的小字
 *                  → 来访的人和他们手里的东西 → 扔在半空的纸飞机、爆米花（之后由合成器画石子、文具、粒子、漫画标记、气泡）。
 * 主角和桌子那一层的前后看 OfficeScene.hostLayer：
 * - 坐在转椅上：他的那一遍按桌面分界线（OfficeScene.splitY）切成两半，线以下画在桌子那一层之前（被桌子挡住），
 *   线以上画在之后（挡住桌子后半和显示器）；敲键盘、拿杯子的手都在线以上，自然在桌上的东西前面；
 *   眼镜搁在他和镜头之间的桌边，等他画完了再画；拿起、放下眼镜的那只手也整个画在桌子前面（OfficeScene.handOver）；
 * - 站在家那一排：整个人画在桌子那一层之前（走到桌子后面就整个被桌子、显示器和桌上的东西挡住）；
 * - 在前排或桌子前面的半空：整个人画在布景之后。
 *
 * 隐藏剧情里还有几样（scene/desk-gear.ts、scene/night-kit.ts）：显示器会转过来、键盘会被拉走；盖在他背上的外套、
 * 贴在他额头上的便利贴跟着他画（压在身体上、身前的手臂底下），滑到椅背上的外套跟着椅子画；攒下来的便利贴贴在显示器背后。
 */
export class OfficePainter implements StagePainter<OfficeScene> {
  paint(ctx: CanvasRenderingContext2D, view: View, frame: Frame<OfficeScene>, kit: PaintKit): void {
    const { host, stage: scene, time } = frame;
    const style = kit.character.style;
    // 热气跟着线条抖动的节拍换形（抖动的帧本来就会重画，不用另外逐帧画）；抖动关掉时不动。
    const beat = style.boil > 0 ? Math.floor(time * style.boilFps) : null;
    const { glasses } = scene;
    const items = scene.allProps();
    const draw = (item: Prop): void => this.item(ctx, scene, item, kit.sprites, beat);
    const armOf =
      (actor: Actor, before?: (side: Side) => void) =>
      (side: Side): void => {
        before?.(side);
        // 两只手提着的外套：在身子前面、右手后面。
        const { hoodie } = scene;
        if (side === "R" && hoodie?.heldBy(actor.motor)) drawCoat(ctx, kit.sprites, hoodie.onBack(host.motor));
        // 眼镜捏在指头里，工单、公文包、礼炮攥在手里：画在手后面。杯子盖在手上（手指从杯柄里穿过去），见 paintCups。
        for (const item of items) if (item.heldBy(actor.motor, side) && !(item instanceof Mug || item instanceof ArmHoodie)) draw(item);
        kit.character.arm(ctx, actor.motor.geometry, side, time);
        // 外套搭在小臂上。
        for (const item of items) if (item instanceof ArmHoodie && item.heldBy(actor.motor, side)) draw(item);
      };
    const paintCups = (actor: Actor): void => {
      for (const item of items) if (item instanceof Mug && item.heldBy(actor.motor)) draw(item);
    };
    const drawArm = armOf(host);
    const layer = scene.hostLayer;
    // 他身上的：披在背上的外套、戴着的眼镜、贴在额头上的便利贴。
    // 坐在桌前的时候便利贴等屏幕的光画完再画，见下面。
    const stuck = (): void => {
      for (const item of items) if (item instanceof StickyNote && item.stuckTo === host.motor) draw(item);
    };
    const worn = (): void => {
      const { hoodie } = scene;
      if (hoodie?.place === "back") drawCoat(ctx, kit.sprites, hoodie.onBack(host.motor));
      if (glasses.worn) draw(glasses);
      if (layer !== "split") stuck();
    };
    const paintHost = (layers: ActorLayers): void => {
      kit.actor(host, drawArm, { ...layers, worn });
      if (!scene.spinRecovery) paintCups(host);
    };

    ctx.save();
    ctx.translate(scene.shake.x * 0.3, 0);
    sketch.deskShadow(ctx);
    ctx.restore();
    if (layer === "front") {
      this.chair(ctx, scene, kit.sprites);
      this.deskLayer(ctx, scene, kit.sprites, beat);
      this.nearSide(ctx, scene, kit.sprites);
      this.glow(ctx, scene);
      kit.shadow(host);
      this.cursor(ctx, scene.cursor, kit.sprites);
      paintHost({ backing: union({ ...FURNITURE_BOUNDS }, chairBounds(scene.chair)) });
    } else {
      // 影子落在地上，转椅的脚压在影子上面。
      kit.shadow(host);
      this.chair(ctx, scene, kit.sprites);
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
      this.glow(ctx, scene);
      // 额头上的便利贴、伸到桌面上来的手（和手里的东西）比屏幕离镜头近：在光的前面，不染上屏幕的颜色。
      if (layer === "split") stuck();
      for (const side of SIDES) if (skip(side)) drawArm(side);
    }

    // 从他手里飞回桌上的杯子、眼镜：路上在最前面，落稳了才归进桌子那一层。
    for (const item of items) if (scene.onDesk(item) && !item.resting && !(item instanceof Flyer)) draw(item);
    this.pops(ctx, scene, kit.sprites);

    // 来访的人：站在屏幕地面上，整个人在布景前面。手伸到显示器前面时垫一圈白边，黑线才不会糊在黑屏幕上。
    const backing = union({ ...FURNITURE_BOUNDS }, chairBounds(scene.chair));
    for (const visitor of frame.visitors) {
      const overMonitor = (side: Side): void => {
        ctx.save();
        ctx.beginPath();
        const m = MONITOR_BOUNDS;
        ctx.rect(m.x0, m.y0, m.x1 - m.x0, m.y1 - m.y0);
        ctx.clip();
        ctx.globalCompositeOperation = "source-atop";
        kit.character.armHalo(ctx, visitor.motor.geometry, side, time);
        ctx.restore();
      };
      kit.shadow(visitor);
      kit.actor(visitor, armOf(visitor, overMonitor), { backing });
      paintCups(visitor);
    }
    // 扔在半空的东西：谁都挡不住它（爆米花要看得见它进了谁的嘴）。
    for (const item of items) if (item instanceof Flyer && !item.held) draw(item);
  }

  /**
   * 整套布景（转椅、桌子、显示器和光、桌上的东西、热气）+ 拿起来的、同事带来的东西 + 蹦出来的小字 + 他攥住的光标
   * + 攒下来的便利贴、外套 + 晃动余量。贴图和草图的范围都算上（贴图没加载时画草图）。
   */
  bounds(frame: Frame<OfficeScene>): Box {
    const scene = frame.stage;
    const box = { ...SET_BOUNDS };
    union(box, chairBounds(scene.chair));
    if (scene.cursor) union(box, cursorBounds(scene.cursor));
    if (scene.notes.count > 0) union(box, NOTES_BOUNDS);
    if (scene.monitor.turn !== 1) union(box, lightBounds(screenLight(scene).c));
    const { hoodie } = scene;
    if (hoodie?.place === "chair") union(box, turnedChairBox(scene.chair, coatBox(hoodie.onChair(chairGeometry(scene.chair).backTop))));
    else if (hoodie) union(box, coatBox(hoodie.onBack(frame.host.motor)));
    for (const item of scene.allProps()) {
      if (item.gone || (item === scene.glasses && scene.glasses.worn)) continue;
      // 他桌上的杯子、眼镜放着的时候已经算在布景里了。
      if ((item === scene.mug || item === scene.glasses) && item.resting) continue;
      const b = item.worldBox();
      // 正在戴上、摘下时镜框撑开着，比叠起来大；杯子上面冒着热气。
      const pad = item === scene.glasses && scene.glasses.open ? WORN_GLASSES.w * 0.5 : 4;
      union(box, { x0: b.x0 - pad, y0: b.y0 - pad - (item instanceof Mug ? sketch.STEAM_HEIGHT : 0), x1: b.x1 + pad, y1: b.y1 + pad });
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

  /**
   * 主角和桌子那一层的前后、桌面分界线、转椅的姿态、杯子和眼镜、同事带来的东西、屏幕光、蹦出来的小字、桌子的晃动、
   * 他攥住的光标（淡出时逐帧画）、转过来的显示器和屏幕上的代码、拉走的键盘、攒下来的便利贴、外套。
   */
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
    out.length(c.turn * 24);

    const { glasses } = scene;
    for (const item of scene.allProps()) {
      out.prop(item);
      if (item instanceof Mug) {
        out.key(item.gone ? "noMug" : `${item.drink}${item.empty ? ":empty" : ""}`);
        out.amount(item.gone ? 0 : item.steam);
      } else if (item instanceof Laptop) {
        out.amount(item.tint.y);
        out.amount(item.blink);
      }
    }
    out.key(glasses.worn ? "worn" : glasses.open ? "open" : "folded");
    if (glasses.open) {
      const f = glasses.frame();
      const { mid, w } = WORN_GLASSES;
      for (const u of [-mid.x, w - mid.x]) out.point({ x: f.o.x + f.x.x * u, y: f.o.y + f.x.y * u });
      out.amount(glasses.glint);
    }

    const glow = scene.work.glow;
    out.amount(glow.level);
    for (const v of glow.rgb) out.amount(v / 255);

    const { monitor, keyboard, code, notes, hoodie } = scene;
    out.length(monitor.edge(1).x);
    out.key(monitor.turn > 0 ? "back" : "screen");
    if (monitor.turn <= 0) out.length(code.fixed * CODE_WIDTH);
    out.length(keyboard.offset.x);
    out.key(`notes:${notes.shown.map(({ id, slot }) => `${slot}${id}`).join(",")}`);
    out.key(`coat:${hoodie?.place ?? ""}`);
    if (hoodie) {
      const coat = hoodie.place === "chair" ? hoodie.onChair(chairGeometry(c).backTop) : hoodie.onBack(frame.host.motor);
      const b = coatBox(coat);
      out.point({ x: b.x0, y: b.y0 });
      out.point({ x: b.x1, y: b.y1 });
    }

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

  /** 转椅：影子总是画出来的，椅子本身有贴图画贴图（靠背按后仰的角度斜切，转过去就左右翻面），椅背上可能搭着外套。整把椅子在他身后。 */
  private chair(ctx: CanvasRenderingContext2D, scene: OfficeScene, sprites: SpriteStore): void {
    const pose = scene.chair;
    const g = chairGeometry(pose);
    const art = OFFICE_ART.chair;
    const sprite = art ? sprites.get(art.sprite) : null;
    ctx.save();
    turnChair(ctx, pose);
    sketch.chairShadow(ctx, g);
    if (!(art && sprite)) sketch.chair(ctx, g);
    ctx.restore();
    if (art && sprite) drawChair(ctx, sprite, art, pose);
    const { hoodie } = scene;
    if (hoodie?.place !== "chair") return;
    ctx.save();
    turnChair(ctx, pose);
    drawCoat(ctx, sprites, hoodie.onChair(g.backTop));
    ctx.restore();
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
    const { keyboard } = scene;
    ctx.save();
    ctx.translate(s.x, s.y);
    for (const [key, fallback] of DESK_PIECES) {
      if (key === "monitor") this.monitor(ctx, scene, sprites);
      else if (key !== "keyboard" || !keyboard.moved) drawPiece(ctx, sprites, key, fallback);
    }
    for (const item of scene.allProps()) {
      if (item !== scene.glasses && scene.onDesk(item) && item.resting) this.item(ctx, scene, item, sprites, beat);
    }
    if (keyboard.moved) {
      // 是从桌子近的这一边拉过去的：在鼠标、杯子前面。
      ctx.translate(keyboard.offset.x, keyboard.offset.y);
      drawPiece(ctx, sprites, "keyboard", sketch.keyboard);
    }
    ctx.restore();
  }

  /**
   * 显示器、它垂下去的线、贴在背板上的便利贴。平常背对镜头；趁他睡着来帮忙的同事会把它转过来（scene/desk-gear.ts）：
   * 整个绕竖轴左右压扁，侧过来只剩一条窄边，再转就是正面那张贴图，屏幕上是代码——这时线和便利贴都在它背后。
   */
  private monitor(ctx: CanvasRenderingContext2D, scene: OfficeScene, sprites: SpriteStore): void {
    const { turn } = scene.monitor;
    const squash = Math.max(Math.abs(turn), MONITOR_EDGE);
    const back = turn > 0;
    if (!back) {
      sketch.cables(ctx, turn);
      this.notes(ctx, scene, sprites, -squash);
    }
    ctx.save();
    squeeze(ctx, squash);
    if (back) drawPiece(ctx, sprites, "monitor", sketch.monitor);
    else this.screen(ctx, scene, sprites);
    ctx.restore();
    if (back) {
      // 线从显示器后面出来、翻过桌子右侧垂下去：压在显示器上，被它前面的小东西挡住。
      sketch.cables(ctx, turn);
      this.notes(ctx, scene, sprites, squash);
    }
  }

  /** 攒下来的便利贴。`squash`：显示器左右压扁多少；负的是转到背后去了，只看得见探出边来的那一点纸背面。 */
  private notes(ctx: CanvasRenderingContext2D, scene: OfficeScene, sprites: SpriteStore, squash: number): void {
    const sprite = sprites.get(NOTE_SPRITE);
    if (!sprite) return;
    ctx.save();
    squeeze(ctx, squash);
    for (const { id, slot } of scene.notes.shown) {
      const { at, tilt } = NOTE_SLOTS[slot];
      if (squash > 0) {
        const cell = noteCell(id);
        drawCell(ctx, sprite, cell, at, NOTE_SIZE / cell.size, tilt);
        continue;
      }
      ctx.save();
      ctx.translate(at.x, at.y);
      ctx.rotate(tilt);
      ctx.beginPath();
      ctx.rect(-NOTE_PAPER / 2, -NOTE_PAPER / 2, NOTE_PAPER, NOTE_PAPER);
      ctx.fillStyle = PAPERS[NOTE_IDS.indexOf(id) % PAPERS.length];
      ctx.fill();
      ctx.lineWidth = 0.7;
      ctx.lineJoin = "round";
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  /** 显示器的正面：黑屏幕上几行代码，没改的红、改好的绿，正改着的那行从左往右变过来，行首打勾打叉。 */
  private screen(ctx: CanvasRenderingContext2D, scene: OfficeScene, sprites: SpriteStore): void {
    const sprite = sprites.get(MONITOR_FRONT.sprite);
    if (!sprite) {
      sketch.monitor(ctx);
      return;
    }
    drawArt(ctx, sprite, MONITOR_FRONT);
    const { code } = scene;
    // 屏幕上的一点：u 从左到右、v 从上到下（0–1）。
    const { box, anchor, screen } = MONITOR_FRONT;
    const [tl, tr, , bl] = screen.map((p) => ({ x: anchor.x + box.x + (p.x / sprite.width) * box.w, y: anchor.y + box.y + (p.y / sprite.height) * box.h }));
    const at = (u: number, v: number): Vec2 => ({ x: tl.x + (tr.x - tl.x) * u + (bl.x - tl.x) * v, y: tl.y + (tr.y - tl.y) * u + (bl.y - tl.y) * v });
    const line = (u0: number, u1: number, v: number, color: string): void => {
      const a = at(u0, v);
      const b = at(u1, v);
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    };
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    CODE_ROWS.forEach((row, i) => {
      const v = 0.12 + i * 0.152;
      const done = code.done(i);
      const from = row[0][0];
      const upTo = lerp(from, row[row.length - 1][1], done);
      ctx.lineWidth = 1.7;
      for (const [u0, u1] of row) {
        if (upTo < u1) line(Math.max(u0, upTo), u1, v, CODE_RED);
        if (done > 0 && upTo > u0) line(u0, Math.min(u1, upTo), v, CODE_GREEN);
      }
      const { x, y } = at(0.075, v);
      ctx.lineWidth = 0.75;
      ctx.strokeStyle = done >= 1 ? CODE_GREEN : CODE_RED;
      ctx.beginPath();
      if (done >= 1) {
        ctx.moveTo(x - 1.1, y + 0.1);
        ctx.lineTo(x - 0.3, y + 0.9);
        ctx.lineTo(x + 1.2, y - 1);
      } else {
        ctx.moveTo(x - 0.8, y - 0.8);
        ctx.lineTo(x + 0.8, y + 0.8);
        ctx.moveTo(x + 0.8, y - 0.8);
        ctx.lineTo(x - 0.8, y + 0.8);
      }
      ctx.stroke();
      // 光标停在正改着的地方。
      if (i === code.row && done < 1) {
        const c = at(upTo, v);
        ctx.fillStyle = "#f4f6f8";
        ctx.fillRect(c.x + 0.4, c.y - 1.5, 0.75, 3);
      }
    });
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
    const { c, level } = screenLight(scene);
    if (level <= 0.01) return;
    ctx.save();
    ctx.translate(scene.shake.x, scene.shake.y);
    sketch.glow(ctx, scene.work.glow.rgb, level, c);
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // 会被拿起来的东西
  // ------------------------------------------------------------------

  /** 会被拿起来的一件东西（在桌上、在谁手里、飞在半空都是同一画法）。同事带来的东西贴图没加载就不画。 */
  private item(ctx: CanvasRenderingContext2D, scene: OfficeScene, item: Prop, sprites: SpriteStore, beat: number | null): void {
    if (item.gone) return;
    if (item === scene.glasses) this.glasses(ctx, scene, sprites);
    else if (item instanceof Mug) this.mug(ctx, item, beat);
    else if (item instanceof StickyNote) {
      if (item.sprite) drawCell(ctx, item.sprite, noteCell(item.note), item.point("center"), item.spec.scale, item.angle);
    } else if (item.sprite) {
      drawSprite(ctx, item.sprite, item.pos, item.grip, item.spec.scale, item.angle, item.fx);
      if (item instanceof Laptop) this.laptopScreen(ctx, item);
    }
  }

  /** 杯子和它冒的热气。热气总是往上飘，不跟着杯子歪。 */
  private mug(ctx: CanvasRenderingContext2D, mug: Mug, beat: number | null): void {
    drawItem(ctx, mug, sketch.mug);
    sketch.steam(ctx, mug.point("top"), beat, mug.steam);
  }

  /** 笔记本屏幕上的颜色：报错的红慢慢变成改好的绿；几行字的影子（一短一长），敲一下亮一下。 */
  private laptopScreen(ctx: CanvasRenderingContext2D, laptop: Laptop): void {
    const [tl, tr, br, bl] = LAPTOP_SCREEN.map((p) => laptop.toWorld(p));
    const t = Math.max(0, Math.min(1, laptop.tint.y));
    const mixed = LAPTOP_RED.map((v, i) => Math.round(v + (LAPTOP_GREEN[i] - v) * t)).join(", ");
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(tl.x, tl.y);
    for (const p of [tr, br, bl]) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    ctx.fillStyle = `rgba(${mixed}, ${(0.5 + 0.25 * laptop.blink).toFixed(3)})`;
    ctx.fill();
    // 屏幕上的一点：u 从左到右、v 从上到下（0–1）。
    const at = (u: number, v: number): Vec2 => {
      const top = { x: tl.x + (tr.x - tl.x) * u, y: tl.y + (tr.y - tl.y) * u };
      const bottom = { x: bl.x + (br.x - bl.x) * u, y: bl.y + (br.y - bl.y) * u };
      return { x: top.x + (bottom.x - top.x) * v, y: top.y + (bottom.y - top.y) * v };
    };
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineWidth = 0.75;
    ctx.lineCap = "round";
    ctx.beginPath();
    LAPTOP_LINES.forEach(([u0, u1], i) => {
      const v = 0.2 + i * 0.2;
      const a = at(u0, v);
      const b = at(u1, v);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    });
    ctx.stroke();
    ctx.restore();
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

// ---------------------------------------------------------------------------
// 隐藏剧情里的几样
// ---------------------------------------------------------------------------

/** 显示器正好侧过来时剩下的宽度（占平常的几成）：一条窄边，不是一条线。 */
const MONITOR_EDGE = 0.1;
/** 屏幕上一行代码大约这么长（世界单位）：改了几成换算成动了多少。 */
const CODE_WIDTH = 25;
const CODE_RED = "#ff6b62";
const CODE_GREEN = "#58d68a";
/** 便利贴的背面：几种纸色（按图集里的列），比画着画的那一格小一圈（那一格四周留了边）。 */
const PAPERS = ["#fce08a", "#fcc0cc", "#a8d2f0", "#c6e4ae"] as const;
const NOTE_PAPER = NOTE_SIZE * 0.92;

/** 把画布绕显示器的竖轴左右压扁（负的是翻到背面）。调用方负责 save / restore。 */
function squeeze(ctx: CanvasRenderingContext2D, k: number): void {
  if (k !== 1) ctx.transform(k, 0, 0, 1, MONITOR_FRONT.anchor.x * (1 - k), 0);
}

function drawCoat(ctx: CanvasRenderingContext2D, sprites: SpriteStore, p: CoatPlacement): void {
  drawSprite(ctx, sprites.get(p.sprite) ?? null, p.at, p.anchor, p.scale, p.angle, p.fx);
}

/** 屏幕的正中（显示器转过来以后）。 */
const SCREEN_MIDDLE: Vec2 = { x: MONITOR_FRONT.anchor.x, y: 122.5 };

/** 屏幕的光从哪儿来、多亮：背对镜头时从朝着他的那条边漏出来；转过来以后就在屏幕正中，看得见屏幕了，光圈淡一点。 */
function screenLight(scene: OfficeScene): { c: Vec2; level: number } {
  const { level } = scene.work.glow;
  const { c } = OFFICE_SET.monitor.glow;
  const out = (1 - scene.monitor.turn) / 2;
  return out === 0 ? { c, level } : { c: { x: lerp(c.x, SCREEN_MIDDLE.x, out), y: lerp(c.y, SCREEN_MIDDLE.y, out) }, level: level * lerp(1, 0.4, out) };
}

/** 笔记本屏幕的颜色：报错、改好了；屏幕上几行代码从哪儿到哪儿（占屏幕宽的几成）。 */
const LAPTOP_RED = [255, 92, 84] as const;
const LAPTOP_GREEN = [96, 214, 128] as const;
const LAPTOP_LINES: ReadonlyArray<readonly [number, number]> = [
  [0.14, 0.62],
  [0.24, 0.8],
  [0.24, 0.56],
  [0.14, 0.42],
];

/** 桌子那一层的一件东西：有贴图画贴图，没有画草图。 */
function drawPiece(ctx: CanvasRenderingContext2D, sprites: SpriteStore, key: DeskPiece, fallback: (ctx: CanvasRenderingContext2D) => void): void {
  const art = OFFICE_ART[key];
  const sprite = art ? sprites.get(art.sprite) : null;
  if (art && sprite) drawArt(ctx, sprite, art);
  else fallback(ctx);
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

/** 桌子那一层的一件东西静止时的范围：贴图和草图都算上。 */
function pieceBounds(key: DeskPiece): Box {
  const art = OFFICE_ART[key];
  const box = { ...sketch.sketchBounds(key) };
  return art ? union(box, artRect(art)) : box;
}

const MONITOR_BOUNDS = pieceBounds("monitor");

/** 桌子和桌上的东西（不含影子、屏幕光、热气）静止时的范围。 */
const FURNITURE_BOUNDS: Box = (() => {
  const box = { ...sketch.sketchBounds("cables") };
  for (const key of [...DESK_PIECES.map(([piece]) => piece), "glasses", "mug"] as const) union(box, pieceBounds(key));
  return box;
})();

/** 桌子那一层（含影子、屏幕光、热气、蹦出来的小字）静止时的范围。 */
const SET_BOUNDS: Box = (() => {
  const set = OFFICE_SET;
  const box = union(sketch.boxOf(set.desk.shadow, 1), FURNITURE_BOUNDS);
  union(box, lightBounds(set.monitor.glow.c));
  const m = set.mug;
  return union(box, { x0: m.top.x - m.r1 - 4, y0: m.top.y - sketch.STEAM_HEIGHT - 5, x1: m.top.x + m.r1 + 8, y1: m.top.y });
})();

/** 贴在显示器背后的便利贴占的范围：背对镜头时、转过来（左右反过来）时都算上。 */
const NOTES_BOUNDS: Box = (() => {
  const r = NOTE_SIZE * 0.6;
  const axis = MONITOR_FRONT.anchor.x;
  const both = NOTE_SLOTS.flatMap(({ at }) => [at, { x: 2 * axis - at.x, y: at.y }]);
  return sketch.boxOf(both, r);
})();

/** 屏幕光圈占的范围。 */
function lightBounds(c: Vec2): Box {
  const r = OFFICE_SET.monitor.glow.r + 1;
  return { x0: c.x - r, y0: c.y - r, x1: c.x + r, y1: c.y + r };
}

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
  const box = { ...turnedChairBox(pose, sketch.chairBounds(chairGeometry(pose))) };
  const art = OFFICE_ART.chair;
  return art ? union(box, chairRect(art, pose)) : box;
}
