import type { Actor } from "../cast/actor";
import { lerp, type Vec2 } from "../core/math";
import { JadePainter } from "../jade/jade-painter";
import { JadePiece } from "../jade/piece";
import { SIDES, type Side } from "../rig/flork-model";
import { LITTER_FADE, litterSize, type Effects, type Pebble } from "../scene/effects";
import { DETAIL_BUBBLES, ICON_BUBBLES, placeBubble, WORD_BUBBLES } from "../scene/bubble-art";
import { NOTE_SIZE, noteCell, StickyNote } from "../scene/night-kit";
import type { Box } from "../scene/props";
import type { ScreenBounds, Stage } from "../scene/stage";
import { CharacterPainter } from "./character-painter";
import type { SpriteStore } from "./images";
import { MarksPainter } from "./marks-painter";
import { paintLipDrop, paintSpin } from "./spin-painter";
import { drawCell, drawSprite } from "./sprite-draw";
import type { ActorLayers, PaintKit, StagePainter } from "./stage-painter";
import { paintOutfit } from "./wear-painter";

/** 世界 → CSS 像素：css = world * scale + offset；设备像素再乘 dpr。 */
export interface View {
  scale: number;
  ox: number;
  oy: number;
  dpr: number;
  /** 画布 CSS 尺寸。 */
  width: number;
  height: number;
}

export type RenderStyle = "ink" | "pixel";

export interface Frame<S extends Stage = Stage> {
  /** 主角：形态的本职工作由他做，前景层级和彩蛋恢复都跟着他。 */
  host: Actor;
  /** 来访的角色，按出场顺序（常常没有）。 */
  visitors: readonly Actor[];
  stage: S;
  effects: Effects;
  time: number;
  debug: boolean;
}

/** 场景没有要放到别的层里的手臂。 */
const drawAll = (): boolean => false;

/** 便利贴放进气泡里给人看时放大几倍。 */
const NOTE_CLOSE_UP = 2.3;

/** 甩出来的小东西离地面这么近（世界单位）时，脚下画一小片影子。 */
const LITTER_SHADOW_LIFT = 20;

/** 气泡从哪儿冒出来：头顶；戴着帽子、顶着小苗的从那上面。 */
function bubbleFoot({ motor, outfit }: Actor): Vec2 {
  const { top } = motor.geometry.head;
  if (!outfit) return top;
  const { face, back } = outfit.rise;
  return { x: top.x, y: top.y - lerp(back, face, (motor.channel("facing") + 1) / 2) * motor.scale };
}

/** 碰撞沿用外接圆，贴边时按旋转、压扁和淡出后的真实轮廓补齐间隙。 */
function boulderCenter(p: Pebble, bounds: ScreenBounds, sx: number, sy: number): Vec2 {
  const c = Math.cos(p.angle);
  const s = Math.sin(p.angle);
  let left = 0, right = 0, up = 0, down = 0;
  for (const pt of p.outline) {
    const x = (pt.x * c - pt.y * s) * sx;
    const y = (pt.x * s + pt.y * c) * sy;
    left = Math.max(left, -x);
    right = Math.max(right, x);
    up = Math.max(up, -y);
    down = Math.max(down, y);
  }
  const gap = (distance: number, extent: number): number =>
    (p.radius - extent) * Math.max(0, Math.min(1, 2 - distance / p.radius));
  const { x, y } = p.pos;
  return {
    x: x - gap(x - bounds.left, left) + gap(bounds.right - x, right),
    y: y - gap(y - bounds.top, up) + gap(bounds.floor - y, down),
  };
}

/**
 * 合成：场景画家先按场景的深度规则画好场景和角色，再在上面画石子、粒子、漫画标记、气泡、调试叠加。
 *
 * 层序（后 → 前）：场景与角色（{@link StagePainter}，摊位见 stall-painter）→ 石子/巨石 → 甩出来的小东西（工位的文具）
 *                  → 粒子 → 彩蛋恢复时的主角（压在一切之上）→ 漫画标记 → 气泡 → 调试。
 * 漫画标记和气泡每个角色各一份，先主角、再按出场顺序画访客。
 */
export class Compositor<S extends Stage = Stage> {
  readonly painter = new CharacterPainter();
  readonly marks = new MarksPainter();
  readonly jade = new JadePainter(() => this.painter.style);
  style: RenderStyle = "ink";
  pixelSize = 3;

  private pixelCanvas: HTMLCanvasElement | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly sprites: SpriteStore,
    /** 这个形态的画家；翻到另一面时换掉。 */
    public stagePainter: StagePainter<S>,
  ) {}

  render(view: View, frame: Frame<S>): void {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    if (this.style === "pixel") {
      const px = this.pixelSize;
      const w = Math.max(1, Math.ceil(view.width / px));
      const h = Math.max(1, Math.ceil(view.height / px));
      if (!this.pixelCanvas) this.pixelCanvas = document.createElement("canvas");
      const buffer = this.pixelCanvas;
      if (buffer.width !== w || buffer.height !== h) {
        buffer.width = w;
        buffer.height = h;
      }
      const bctx = buffer.getContext("2d");
      if (!bctx) return;
      // 像素风：线条抖动关掉（低分辨率下抖动只会变成噪点）。
      const boil = this.painter.style.boil;
      this.painter.style.boil = 0;
      this.draw(bctx, { scale: view.scale / px, ox: view.ox / px, oy: view.oy / px, dpr: 1, width: w, height: h }, frame);
      this.painter.style.boil = boil;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(buffer, 0, 0, w * px * view.dpr, h * px * view.dpr);
      ctx.imageSmoothingEnabled = true;
      return;
    }
    this.draw(ctx, view, frame);
  }

  private draw(ctx: CanvasRenderingContext2D, view: View, frame: Frame<S>): void {
    const { host, stage, effects } = frame;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(view.dpr * view.scale, 0, 0, view.dpr * view.scale, view.dpr * view.ox, view.dpr * view.oy);

    // 彩蛋震飞到前排后，前景、巨石与碎屑都不能遮住扶膝和擦嘴：主角这一遍挪到最后。
    const spin = stage.spinRecovery;
    const late: { actor: (() => void) | null } = { actor: null };
    const kit: PaintKit = {
      character: this.painter,
      jade: this.jade,
      sprites: this.sprites,
      shadow: (actor) => this.drawShadow(ctx, actor),
      actor: (actor, arm, layers) => {
        const pass = (): void => this.drawActor(ctx, frame, actor, arm, layers);
        if (spin && actor === host) late.actor = pass;
        else pass();
      },
    };
    this.stagePainter.paint(ctx, view, frame, kit);

    // 小石子与巨石、甩出来的小东西、粒子、漫画标记、气泡。
    this.drawPebbles(ctx, frame);
    this.drawLitter(ctx, frame);
    for (const p of effects.particles) {
      if (p.age < 0) continue;
      const fade = 1 - p.age / p.life;
      if (p.shape) {
        this.drawParticle(ctx, p, fade);
        continue;
      }
      const sprite = p.sprite ? this.sprites.get(p.sprite) : null;
      if (!sprite) continue;
      drawSprite(ctx, sprite, p.pos, { x: sprite.width / 2, y: sprite.height / 2 }, p.size / sprite.width, p.angle, 1, Math.min(1, fade * 2.5));
    }
    if (spin) {
      paintSpin(ctx, spin, host.motor.geometry, stage.floorAt(host.motor.root.x), this.painter.style.ink);
      late.actor?.();
    }
    for (const actor of [host, ...frame.visitors]) this.marks.paint(ctx, actor.motor.geometry, actor.motor.markValues(), frame.time);
    for (const actor of [host, ...frame.visitors]) this.drawBubble(ctx, frame, actor);

    if (frame.debug) this.drawDebug(ctx, frame);
  }

  /** 影子：落在角色正下方的地面上，离地越高越小越淡。 */
  private drawShadow(ctx: CanvasRenderingContext2D, actor: Actor): void {
    const { motor } = actor;
    const floorY = actor.groundY();
    const lift = Math.max(0, floorY - (motor.root.y + 26.3 * motor.scale));
    const shadowK = Math.max(0, 1 - lift / 160);
    ctx.save();
    ctx.globalAlpha = 0.13 * shadowK;
    ctx.fillStyle = "#1a1a1a";
    ctx.beginPath();
    ctx.ellipse(motor.root.x, floorY + 1, 24 * (0.5 + 0.5 * shadowK), 3.2 * (0.5 + 0.5 * shadowK), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * 角色：腿 → 身后的手臂 → 身体（和身上穿戴的、场景要戴在他头上的）→ 身前的手臂。场景插手的地方见 {@link ActorLayers}。
   * 擦嘴时右手在脸前，嘴角那滴彩虹画在身体和手之间。
   */
  private drawActor(
    ctx: CanvasRenderingContext2D,
    frame: Frame<S>,
    actor: Actor,
    arm: (side: Side) => void,
    { skip = drawAll, backing, rim, worn }: ActorLayers = {},
  ): void {
    const { time } = frame;
    const geo = actor.motor.geometry;
    const spin = actor === frame.host ? frame.stage.spinRecovery : null;
    ctx.save();
    if (backing) {
      ctx.beginPath();
      ctx.rect(backing.x0, backing.y0, backing.x1 - backing.x0, backing.y1 - backing.y0);
      ctx.clip();
    }
    ctx.globalCompositeOperation = "source-atop";
    this.painter.legHalo(ctx, geo, time, rim);
    ctx.restore();
    this.painter.legs(ctx, geo, time);
    const inFront = (side: Side) => geo.arms[side].front || (side === "R" && spin?.phase === "wipe");
    for (const side of SIDES) if (!skip(side) && !inFront(side)) arm(side);
    this.painter.body(ctx, geo, time);
    if (actor.outfit) paintOutfit(ctx, actor.outfit, geo.head, this.sprites, this.painter.style.ink);
    worn?.();
    if (spin?.phase === "wipe") paintLipDrop(ctx, geo.head, spin.age);
    for (const side of SIDES) if (!skip(side) && inFront(side)) arm(side);
  }

  /**
   * 这一帧会画到的世界范围（场景 + 角色及手里的东西 + 气泡/漫画标记 + 粒子 + 石子 + 甩出来的小东西）。
   * 全屏时画布只铺在这个范围上：GPU 填充和窗口合成的代价跟内容大小成正比，而不是跟屏幕大小。
   */
  contentBounds(frame: Frame<S>): Box {
    const { stage, effects } = frame;
    const box: Box = { ...this.stagePainter.bounds(frame) };
    const add = (x0: number, y0: number, x1: number, y1: number): void => {
      box.x0 = Math.min(box.x0, x0);
      box.y0 = Math.min(box.y0, y0);
      box.x1 = Math.max(box.x1, x1);
      box.y1 = Math.max(box.y1, y1);
    };
    for (const actor of [frame.host, ...frame.visitors]) this.addActorBounds(frame, actor, add);
    for (const p of effects.particles) {
      const r = Math.max(4, p.size) + 2;
      add(p.pos.x - r, p.pos.y - r, p.pos.x + r, p.pos.y + r);
    }
    const pebbleFloor = stage.bounds().floor;
    for (const p of effects.pebbles) {
      const r = p.radius * (p.isBoulder ? 1.2 : 1) + 4;
      add(p.pos.x - r, p.pos.y - r, p.pos.x + r, Math.max(p.pos.y + r, pebbleFloor + 3));
    }
    for (const p of effects.litter) {
      const r = 0.5 * Math.hypot(p.spec.w, p.spec.h) + 3;
      // 挨着地面时脚下有影子。
      const bottom = p.pos.y + r > pebbleFloor - LITTER_SHADOW_LIFT ? Math.max(p.pos.y + r, pebbleFloor + 3) : p.pos.y + r;
      add(p.pos.x - r, p.pos.y - r, p.pos.x + r, bottom);
    }
    return box;
  }

  /** 一个角色占的范围：身体和四肢、周围的漫画标记、头顶的气泡（预留着）、影子、彩蛋恢复时的嘴边彩虹。 */
  private addActorBounds(frame: Frame<S>, actor: Actor, add: (x0: number, y0: number, x1: number, y1: number) => void): void {
    const { stage } = frame;
    const { motor } = actor;
    const host = actor === frame.host;
    const geo = motor.geometry;
    const pts = [...geo.contour, ...geo.arms.L.points, ...geo.arms.R.points, ...geo.legs.L.points, ...geo.legs.R.points];
    let fx0 = Infinity;
    let fy0 = Infinity;
    let fx1 = -Infinity;
    let fy1 = -Infinity;
    for (const p of pts) {
      fx0 = Math.min(fx0, p.x);
      fy0 = Math.min(fy0, p.y);
      fx1 = Math.max(fx1, p.x);
      fy1 = Math.max(fy1, p.y);
    }
    // 线宽、抖线、漫画标记（问号、汗滴、怒气、Zzz）都在身体周围一圈。
    add(fx0 - 26, fy0 - 30, fx1 + 26, fy1 + 6);
    // 荡起来的领带会甩到身体外面。
    for (const item of actor.outfit?.items ?? []) {
      const b = item.box(geo.head);
      add(b.x0 - 1, b.y0 - 1, b.x1 + 1, b.y1 + 1);
    }
    // 头顶右上方的气泡：没有气泡也预留着，免得每冒一个气泡画布就要重新分配一次。
    const top = bubbleFoot(actor);
    // 气泡靠右时往左移，主角举石时上移，还要留出弹簧过冲的空间。
    const obstacle = host ? stage.bubbleObstacle() : undefined;
    const ceiling = obstacle ? Math.min(top.y, obstacle.y0) : top.y;
    add(Math.min(top.x - 8, (stage.screen?.right ?? Infinity) - 68), ceiling - 64, top.x + 76, top.y + 6);
    // 影子。
    const floorY = actor.groundY();
    add(motor.root.x - 26, floorY - 4, motor.root.x + 26, floorY + 5);
    if (host && stage.spinRecovery) {
      const { mouth, mirror, scale } = geo.head;
      const splashX = mouth.x + mirror * 48 * scale;
      add(splashX - 30 * scale, mouth.y - 26 * scale, splashX + 30 * scale, floorY + 6 * scale);
    }
  }

  private drawPebbles(ctx: CanvasRenderingContext2D, frame: Frame<S>): void {
    const { effects, stage } = frame;
    if (effects.pebbles.length === 0) return;
    const bounds = stage.bounds();
    const floorY = bounds.floor;
    for (const p of effects.pebbles) {
      if (p.outline.length < 3) continue;
      const fadeWindow = p.isBoulder ? 0.65 : 0.45;
      const fade = Math.max(0, Math.min(1, (p.life - p.age) / fadeWindow));
      if (fade <= 0.01) continue;
      const shrink = 0.72 + 0.28 * fade;
      const squash = p.squash > 0.01 ? p.squash : 0;
      const horizontal = Math.abs(Math.cos(p.impactAngle)) > 0.5;
      const sx = shrink * (1 + squash * (horizontal ? -0.28 : 0.22));
      const sy = shrink * (1 + squash * (horizontal ? 0.22 : -0.28));
      const center = p.isBoulder ? boulderCenter(p, bounds, sx, sy) : p.pos;
      const lift = Math.max(0, floorY - (p.pos.y + p.radius));
      if (lift < (p.isBoulder ? 56 : 24)) {
        const k = 1 - lift / (p.isBoulder ? 56 : 24);
        ctx.save();
        ctx.globalAlpha = (p.isBoulder ? 0.2 : 0.16) * k * fade;
        ctx.fillStyle = "#1a1a1a";
        ctx.beginPath();
        ctx.ellipse(
          center.x,
          floorY + 0.4,
          p.radius * ((p.isBoulder ? 0.75 : 0.65) + (p.isBoulder ? 0.25 : 0.35) * k),
          Math.max(p.isBoulder ? 1.8 : 0.7, p.radius * (p.isBoulder ? 0.2 : 0.28) * k),
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        ctx.restore();
      }
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(center.x, center.y);
      ctx.scale(sx, sy);
      ctx.rotate(p.angle);
      if (p.isBoulder) {
        ctx.scale(p.scale, p.scale);
        this.jade.draw(ctx, p.piece, frame.time);
        ctx.restore();
        continue;
      }
      ctx.beginPath();
      p.outline.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.closePath();
      ctx.fillStyle = p.fill;
      ctx.fill();

      // 亮面刻面
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(p.outline[0].x, p.outline[0].y);
      ctx.lineTo(p.outline[1].x, p.outline[1].y);
      ctx.lineTo(p.outline[2].x, p.outline[2].y);
      ctx.closePath();
      ctx.fillStyle = p.highlight;
      ctx.fill();

      // 暗部刻面
      if (p.outline.length >= 6) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(p.outline[3].x, p.outline[3].y);
        ctx.lineTo(p.outline[4].x, p.outline[4].y);
        ctx.lineTo(p.outline[5].x, p.outline[5].y);
        ctx.closePath();
        ctx.fillStyle = p.shade;
        ctx.fill();
      }

      ctx.beginPath();
      p.outline.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.closePath();
      ctx.lineWidth = 0.8;
      ctx.lineJoin = "round";
      ctx.strokeStyle = this.painter.style.ink;
      ctx.stroke();
      ctx.restore();
    }
  }

  /** 甩出来的小东西（工位的文具）：贴图拉伸进各自的框（纸片翻面时横向压扁），挨着地面时脚下一小片影子，最后淡出。 */
  private drawLitter(ctx: CanvasRenderingContext2D, frame: Frame<S>): void {
    const { effects, stage } = frame;
    if (effects.litter.length === 0) return;
    const floorY = stage.bounds().floor;
    for (const p of effects.litter) {
      const fade = Math.max(0, Math.min(1, (p.life - p.age) / LITTER_FADE));
      if (fade <= 0.01) continue;
      const { w, h, mirror } = litterSize(p);
      const lift = Math.max(0, floorY - p.pos.y - h * 0.5);
      if (lift < LITTER_SHADOW_LIFT) {
        const k = 1 - lift / LITTER_SHADOW_LIFT;
        ctx.save();
        ctx.globalAlpha = 0.14 * k * fade;
        ctx.fillStyle = "#1a1a1a";
        ctx.beginPath();
        ctx.ellipse(p.pos.x, floorY + 0.4, Math.max(1.5, Math.max(w, h) * (0.28 + 0.18 * k)), 0.5 + 0.8 * k, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      const sprite = this.sprites.get(p.spec.sprite);
      if (!sprite) continue;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(p.pos.x, p.pos.y);
      ctx.rotate(p.angle);
      if (mirror) ctx.scale(-1, 1);
      ctx.drawImage(sprite.image, -w / 2, -h / 2, w, h);
      ctx.restore();
    }
  }

  private drawParticle(ctx: CanvasRenderingContext2D, p: Effects["particles"][number], fade: number): void {
    ctx.save();
    ctx.globalAlpha = Math.min(1, fade * 1.8);
    if (p.shape === "spark") {
      const len = Math.min(3.2, Math.hypot(p.vel.x, p.vel.y) * 0.03);
      const a = Math.atan2(p.vel.y, p.vel.x);
      ctx.strokeStyle = p.color ?? "#fff";
      ctx.lineWidth = p.size;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(p.pos.x, p.pos.y);
      ctx.lineTo(p.pos.x - Math.cos(a) * len, p.pos.y - Math.sin(a) * len);
      ctx.stroke();
    } else if (p.shape === "drop") {
      ctx.fillStyle = p.color ?? "#9cf";
      ctx.beginPath();
      ctx.ellipse(p.pos.x, p.pos.y, p.size * 0.55, p.size * 0.8, Math.atan2(p.vel.y, p.vel.x) + Math.PI / 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.shape === "paper") {
      // 彩纸屑：翻着个儿飘，转到侧面时只剩一条。
      const w = p.size * Math.max(0.18, Math.abs(Math.cos(p.angle * 1.7 + p.life * 9)));
      ctx.translate(p.pos.x, p.pos.y);
      ctx.rotate(p.angle);
      ctx.beginPath();
      ctx.rect(-w / 2, -p.size * 0.36, w, p.size * 0.72);
      ctx.fillStyle = p.color ?? "#f2c14b";
      ctx.fill();
      ctx.lineWidth = 0.28;
      ctx.strokeStyle = "rgba(23, 23, 26, 0.75)";
      ctx.stroke();
    } else {
      ctx.fillStyle = p.color ?? "#999";
      ctx.translate(p.pos.x, p.pos.y);
      ctx.rotate(p.angle);
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.8);
    }
    ctx.restore();
  }

  private drawBubble(ctx: CanvasRenderingContext2D, frame: Frame<S>, actor: Actor): void {
    const bubble = actor.speech.bubble;
    if (!bubble || bubble.pop.y < 0.02) return;
    const piece = bubble.piece instanceof JadePiece ? bubble.piece : null;
    const note = bubble.piece instanceof StickyNote ? bubble.piece : null;
    const tile = piece || note
      ? DETAIL_BUBBLES[piece && piece.form !== "product" ? "cut" : "product"]
      : bubble.sprite ? ICON_BUBBLES[bubble.sprite] : bubble.text ? WORD_BUBBLES[bubble.text] : null;
    const atlas = tile ? this.sprites.get(tile.atlas) : null;
    if (!tile || !atlas) return;

    const { stage } = frame;
    const obstacle = actor === frame.host ? stage.bubbleObstacle() : undefined;
    const { x, y, w, h } = placeBubble(tile, bubbleFoot(actor), bubble.pop.y, stage.screen, obstacle);
    ctx.drawImage(atlas.image, tile.x, tile.y, tile.w, tile.h, x, y, w, h);
    const cx = x + w * 0.5;
    const cy = y + h * 0.47;
    if (note) {
      // 便利贴放大了给人看清上面画的是什么，微微歪着。
      const cell = noteCell(note.note);
      if (note.sprite) drawCell(ctx, note.sprite, cell, { x: cx, y: cy }, (NOTE_SIZE * NOTE_CLOSE_UP * bubble.pop.y) / cell.size, -0.06);
      return;
    }
    if (!piece) return;

    // 两个特写格只有手绘外框，里面重画正在展示的那件玉料。留出黑色轮廓和左下尾尖。
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, w * 0.425, h * 0.375, 0, 0, Math.PI * 2);
    ctx.clip();
    const center = piece.face && piece.turn.y > 0.5 ? piece.toWorld(piece.face.mid) : piece.point("center");
    const size = piece.size;
    const k = Math.min(2.6 * bubble.pop.y, w * 0.66 / Math.max(8, size.w), h * 0.66 / Math.max(8, size.h));
    ctx.translate(cx, cy);
    ctx.scale(k, k);
    ctx.translate(-center.x, -center.y);
    this.jade.draw(ctx, piece, frame.time);
    ctx.restore();
  }

  private drawDebug(ctx: CanvasRenderingContext2D, frame: Frame<S>): void {
    const { stage } = frame;
    const { motor } = frame.host;
    const geo = motor.geometry;
    const guides = this.stagePainter.guides();
    const path = (pts: readonly Vec2[]): void => pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.save();
    ctx.lineWidth = 0.5;
    ctx.strokeStyle = "rgba(220, 40, 60, 0.8)";
    ctx.beginPath();
    path(geo.contour);
    ctx.closePath();
    ctx.stroke();
    // 场景的辅助线：闭合轮廓（摊位的桌面），再和地面线一起画虚线（桌面后沿）。
    ctx.strokeStyle = "rgba(40, 120, 220, 0.8)";
    for (const outline of guides.outlines) {
      ctx.beginPath();
      path(outline);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    for (const line of guides.lines) path(line);
    // 地面（全屏时摊位两头有坡下到屏幕地面）。
    const x0 = stage.screen?.left ?? 0;
    const x1 = stage.screen?.right ?? 400;
    for (let x = x0; x <= x1; x += 2) {
      if (x === x0) ctx.moveTo(x, stage.floorAt(x));
      else ctx.lineTo(x, stage.floorAt(x));
    }
    ctx.stroke();
    ctx.setLineDash([]);
    for (const side of SIDES) {
      const goal = motor.handTarget(side);
      const track = motor.handTrackPoint(side);
      ctx.strokeStyle = stage.handOver[side] ? "rgba(20, 160, 80, 0.9)" : "rgba(160, 80, 20, 0.9)";
      ctx.beginPath();
      ctx.moveTo(goal.x - 2, goal.y - 2);
      ctx.lineTo(goal.x + 2, goal.y + 2);
      ctx.moveTo(goal.x + 2, goal.y - 2);
      ctx.lineTo(goal.x - 2, goal.y + 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(track.x, track.y, 1.4, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(220, 40, 60, 0.9)";
    for (const prop of stage.allProps()) {
      ctx.beginPath();
      ctx.arc(prop.pos.x, prop.pos.y, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
