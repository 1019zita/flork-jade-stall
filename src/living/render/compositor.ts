import type { Vec2 } from "../core/math";
import { JadePainter } from "../jade/jade-painter";
import { JadePiece } from "../jade/piece";
import type { CharacterMotor } from "../motion/motor";
import { SIDES, type Side } from "../rig/flork-model";
import type { Effects, Pebble } from "../scene/effects";
import type { Box, Prop } from "../scene/props";
import { FRONT_FLOOR_Y, LAYOUT, STALL_SPAN, TABLE, type ScreenBounds, type StallScene } from "../scene/stall-scene";
import { CharacterPainter } from "./character-painter";
import type { Sprite, SpriteStore } from "./images";
import { MarksPainter } from "./marks-painter";
import { paintLipDrop, paintSpin } from "./spin-painter";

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

export interface Frame {
  motor: CharacterMotor;
  scene: StallScene;
  effects: Effects;
  time: number;
  debug: boolean;
}

const LENS_ZOOM = 1.75;
const BUBBLE_FONT = '"Segoe Print", "Comic Sans MS", "Bradley Hand", cursive';

/** 碰撞沿用外接圆，贴边时按旋转、压扁和淡出后的真实轮廓补齐间隙。 */
function boulderCenter(p: Pebble, screen: ScreenBounds | null, sx: number, sy: number): Vec2 {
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
    x: x - gap(x - (screen?.left ?? 0), left) + gap((screen?.right ?? 292) - x, right),
    y: y - gap(y - (screen?.top ?? 0), up) + gap((screen?.floor ?? FRONT_FLOOR_Y) - y, down),
  };
}

function drawSprite(
  ctx: CanvasRenderingContext2D,
  sprite: Sprite | null,
  at: Vec2,
  anchor: Vec2,
  scale: number,
  angle = 0,
  fx = 1,
  alpha = 1,
): void {
  if (!sprite) return;
  ctx.save();
  ctx.translate(at.x, at.y);
  if (angle) ctx.rotate(angle);
  ctx.scale(scale * fx, scale);
  if (alpha < 1) ctx.globalAlpha *= alpha;
  ctx.drawImage(sprite.image, -anchor.x, -anchor.y);
  ctx.restore();
}

/**
 * 场景合成：角色各层与桌子、道具、光束、镜片按深度穿插。
 *
 * 层序（后 → 前）：影子 → 腿 → 身后手臂 → 身体 → 身前手臂 → 桌子/招牌 → 桌上道具 → 光束
 *                  → 伸到桌面上的手臂与手持道具 → 放大镜镜片 → 粒子/漫画标记/气泡 → 调试。
 * 手臂是否“在桌子前”由场景的层级状态决定（手抬过桌沿才切换），所以不会出现手穿过桌面的错误。
 */
export class Compositor {
  readonly painter = new CharacterPainter();
  readonly marks = new MarksPainter();
  readonly jade = new JadePainter(() => this.painter.style);
  style: RenderStyle = "ink";
  pixelSize = 3;

  private readonly lensCanvas = document.createElement("canvas");
  private readonly glowCanvas = document.createElement("canvas");
  private pixelCanvas: HTMLCanvasElement | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly sprites: SpriteStore,
  ) {}

  render(view: View, frame: Frame): void {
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

  private draw(ctx: CanvasRenderingContext2D, view: View, frame: Frame): void {
    const { motor, scene, effects, time } = frame;
    const geo = motor.geometry;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(view.dpr * view.scale, 0, 0, view.dpr * view.scale, view.dpr * view.ox, view.dpr * view.oy);

    this.seatedFrame = scene;
    const held: Record<Side, Prop[]> = { L: [], R: [] };
    const props = scene.allProps();
    for (const prop of props) if (prop.holder) held[prop.holder].push(prop);
    const magnifierHand = scene.props.magnifier.holder;

    const drawArm = (side: Side): void => {
      for (const prop of held[side]) this.drawProp(ctx, prop, time);
      this.painter.arm(ctx, geo, side, time);
      if (scene.gloved[side]) this.drawMitten(ctx, motor, side);
    };

    const shk = scene.shake;
    const shkA = scene.shakeAngle;
    const shaking = scene.isShaking;
    const tableTransform = (): void => {
      ctx.translate(TABLE.centerX + shk.x, FRONT_FLOOR_Y + shk.y);
      ctx.rotate(shkA);
      ctx.translate(-TABLE.centerX, -FRONT_FLOOR_Y);
    };

    // 收在桌下的工具：画在桌布后面（伸手去拿时手也在桌布后面）。
    if (shaking) {
      ctx.save();
      tableTransform();
    }
    for (const prop of props) if (!prop.holder && prop.stowed) this.drawProp(ctx, prop, time);
    if (shaking) ctx.restore();

    // 影子：落在他正下方的地面上（摊位后排或屏幕地面），离地越高越小越淡。
    const floorY = scene.floorAt(motor.root.x);
    const lift = Math.max(0, floorY - (motor.root.y + 26.3 * motor.scale));
    const shadowK = Math.max(0, 1 - lift / 160);
    ctx.save();
    ctx.globalAlpha = 0.13 * shadowK;
    ctx.fillStyle = "#1a1a1a";
    ctx.beginPath();
    ctx.ellipse(motor.root.x, floorY + 1, 24 * (0.5 + 0.5 * shadowK), 3.2 * (0.5 + 0.5 * shadowK), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 桌子后面右端的小板凳（在角色身后、桌子后面）。腿压在凳子上的地方先垫一道纸色衬边。
    const stool = LAYOUT.stool;
    drawSprite(ctx, this.sprites.get("stool"), { x: stool.at.x + shk.x * 1.2, y: stool.at.y + shk.y * 1.2 }, stool.base, stool.scale, shkA);
    const spin = scene.spinRecovery;
    const drawActor = (): void => {
      ctx.save();
      ctx.globalCompositeOperation = "source-atop";
      this.painter.legHalo(ctx, geo, time);
      ctx.restore();
      this.painter.legs(ctx, geo, time);
      const inFront = (side: Side) => geo.arms[side].front || (side === "R" && spin?.phase === "wipe");
      for (const side of SIDES) if (!scene.handOver[side] && !inFront(side) && side !== magnifierHand) drawArm(side);
      this.painter.body(ctx, geo, time);
      if (spin?.phase === "wipe") paintLipDrop(ctx, geo.head, spin.age);
      for (const side of SIDES) if (!scene.handOver[side] && inFront(side) && side !== magnifierHand) drawArm(side);
    };
    if (!spin) drawActor();

    // 桌子与招牌。
    if (shaking) {
      ctx.save();
      tableTransform();
    }
    drawSprite(ctx, this.sprites.get(TABLE.sprite), TABLE.origin, { x: 0, y: 0 }, TABLE.scale);
    if (shaking) ctx.restore();
    drawSprite(
      ctx,
      this.sprites.get("sign"),
      { x: LAYOUT.sign.at.x + shk.x * 1.35, y: LAYOUT.sign.at.y + shk.y * 1.35 },
      LAYOUT.sign.base,
      LAYOUT.sign.scale,
      shkA * 1.5,
    );

    // 桌上的道具：按与桌面的接触点由后往前画；玉料带一点软影子。
    // 放在切石机托槽里的石头夹在机身与托槽前沿之间（托槽前沿重画一遍压在石头上）。
    const resting = props.filter((p) => !p.holder && !p.stowed).sort((a, b) => a.baseY() - b.baseY());
    if (shaking) {
      ctx.save();
      tableTransform();
    }
    for (const prop of resting) {
      if (prop instanceof JadePiece && prop.seated) continue;
      if (prop instanceof JadePiece && prop.resting) this.jade.shadow(ctx, prop.toWorld({ x: 0, y: 0 }), prop.size.w);
      this.drawProp(ctx, prop, time);
    }
    if (shaking) ctx.restore();

    // 手电光束。
    const beam = scene.beam();
    if (beam) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const grad = ctx.createRadialGradient(beam.origin.x, beam.origin.y, 1, beam.origin.x, beam.origin.y, beam.length);
      grad.addColorStop(0, "rgba(255, 246, 196, 0.55)");
      grad.addColorStop(1, "rgba(255, 246, 196, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(beam.origin.x, beam.origin.y);
      ctx.arc(beam.origin.x, beam.origin.y, beam.length, beam.angle - beam.halfAngle, beam.angle + beam.halfAngle);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 伸到桌面上的手臂（以及手里的道具）。
    for (const side of SIDES) if (scene.handOver[side] && side !== magnifierHand) drawArm(side);

    // 放大镜：先截取镜片后面的画面，再画镜子，再把放大的画面嵌进镜片，最后画握着它的手。
    if (magnifierHand) {
      const magnifier = scene.props.magnifier;
      const lens = magnifier.point("lens");
      const radius = (magnifier.spec.lensRadius ?? 60) * magnifier.spec.scale;
      const snapshot = this.captureLens(ctx, view, lens, radius / LENS_ZOOM);
      this.drawProp(ctx, magnifier, time);
      if (snapshot) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(lens.x, lens.y, radius * 0.86, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = "#fbfdf8";
        ctx.fill();
        ctx.drawImage(snapshot, lens.x - radius, lens.y - radius, radius * 2, radius * 2);
        // 玻璃高光。
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = "#ffffff";
        ctx.lineCap = "round";
        ctx.lineWidth = radius * 0.12;
        ctx.beginPath();
        ctx.arc(lens.x, lens.y, radius * 0.62, Math.PI * 1.08, Math.PI * 1.38);
        ctx.stroke();
        ctx.restore();
      }
      this.painter.arm(ctx, geo, magnifierHand, time);
    }

    // 粒子、小石子、漫画标记、气泡。
    this.drawPebbles(ctx, frame);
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
    // 彩蛋震飞到前排后，桌布、巨石与碎屑都不能遮住扶膝和擦嘴。
    if (spin) {
      paintSpin(ctx, spin, geo, floorY, this.painter.style.ink);
      drawActor();
    }
    this.marks.paint(ctx, geo, motor.markValues(), time);
    this.drawBubble(ctx, frame);

    if (frame.debug) this.drawDebug(ctx, frame);
  }

  /**
   * 这一帧会画到的世界范围（摊位 + 角色及手里的东西 + 气泡/漫画标记 + 粒子 + 光束）。
   * 全屏时画布只铺在这个范围上：GPU 填充和窗口合成的代价跟内容大小成正比，而不是跟屏幕大小。
   */
  contentBounds(frame: Frame): Box {
    const { motor, scene, effects } = frame;
    const box: Box = { x0: STALL_SPAN.x0, y0: LAYOUT.backEdgeY - 16, x1: STALL_SPAN.x1, y1: FRONT_FLOOR_Y + 3 };
    if (scene.isShaking) {
      const pad = Math.ceil(Math.hypot(scene.shake.x, scene.shake.y) * 1.5) + 6;
      box.x0 -= pad;
      box.y0 -= pad;
      box.x1 += pad;
      box.y1 += pad;
    }
    const add = (x0: number, y0: number, x1: number, y1: number): void => {
      box.x0 = Math.min(box.x0, x0);
      box.y0 = Math.min(box.y0, y0);
      box.x1 = Math.max(box.x1, x1);
      box.y1 = Math.max(box.y1, y1);
    };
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
    // 头顶右上方的气泡：没有气泡也预留着，免得每冒一个气泡画布就要重新分配一次。
    const top = geo.head.top;
    add(top.x - 8, top.y - 64, top.x + 70, top.y + 6);
    // 影子。
    const floorY = scene.floorAt(motor.root.x);
    add(motor.root.x - 26, floorY - 4, motor.root.x + 26, floorY + 5);
    if (scene.spinRecovery) {
      const { mouth, mirror, scale } = geo.head;
      const splashX = mouth.x + mirror * 48 * scale;
      add(splashX - 30 * scale, mouth.y - 26 * scale, splashX + 30 * scale, floorY + 6 * scale);
    }
    for (const prop of scene.allProps()) {
      if (prop.gone) continue;
      const b = prop.worldBox();
      add(b.x0 - 4, b.y0 - 4, b.x1 + 4, b.y1 + 4);
    }
    for (const p of effects.particles) {
      const r = Math.max(4, p.size) + 2;
      add(p.pos.x - r, p.pos.y - r, p.pos.x + r, p.pos.y + r);
    }
    const pebbleFloor = scene.screen?.floor ?? FRONT_FLOOR_Y;
    for (const p of effects.pebbles) {
      const r = p.radius * (p.isBoulder ? 1.2 : 1) + 4;
      add(p.pos.x - r, p.pos.y - r, p.pos.x + r, Math.max(p.pos.y + r, pebbleFloor + 3));
    }
    const beam = scene.beam();
    if (beam) add(beam.origin.x - beam.length, beam.origin.y - beam.length, beam.origin.x + beam.length, beam.origin.y + beam.length);
    return box;
  }

  private drawProp(ctx: CanvasRenderingContext2D, prop: Prop, time: number): void {
    if (prop.gone) return;
    if (prop instanceof JadePiece) {
      this.jade.draw(ctx, prop, time);
      // 刚从切面上取下的成品坯：先画在切面上。
      for (const q of this.seatedOn(prop)) this.jade.draw(ctx, q, time);
      return;
    }
    this.drawTool(ctx, prop, time);
    // 放在它上面的工件紧跟着画（托槽里的石头再压一层托槽前沿）。
    const seated = this.seatedOn(prop);
    if (seated.length > 0) {
      for (const q of seated) this.jade.draw(ctx, q, time);
      if (prop.spec.id === "cutter") this.drawTrayFront(ctx, prop);
    }
  }

  private seatedFrame: StallScene | null = null;

  private seatedOn(prop: Prop): JadePiece[] {
    const scene = this.seatedFrame;
    if (!scene) return [];
    return scene.pieces.filter((q) => q.seated?.on === prop && !q.holder && !q.gone);
  }

  private drawTool(ctx: CanvasRenderingContext2D, prop: Prop, time: number): void {
    if (prop.spec.id === "grinder") {
      this.jade.grinder(ctx, prop, time, prop.on);
      return;
    }
    if (prop.spec.id === "tray") {
      this.jade.tray(ctx, prop, time);
      return;
    }
    const sprite = prop.sprite;
    if (!sprite) return;
    // 机器开着会轻微震动。
    const buzz = prop.spec.id === "cutter" && prop.on ? { x: Math.sin(time * 173) * 0.12, y: Math.cos(time * 211) * 0.1 } : { x: 0, y: 0 };
    drawSprite(ctx, sprite, { x: prop.pos.x + buzz.x, y: prop.pos.y + buzz.y }, prop.grip, prop.spec.scale, prop.angle, prop.fx);
    if (prop.spec.id === "cutter" && prop.on) this.drawBladeSpin(ctx, prop, time);
    const glow = prop.glow.y;
    if (glow > 0.02) {
      // 光透进石头：用石头自身的 alpha 做遮罩，叠一层翠绿的径向光。
      const c = this.glowCanvas;
      const w = Math.ceil(sprite.width / 2);
      const h = Math.ceil(sprite.height / 2);
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      const g = c.getContext("2d");
      if (!g) return;
      g.globalCompositeOperation = "source-over";
      g.clearRect(0, 0, w, h);
      g.drawImage(sprite.image, 0, 0, w, h);
      g.globalCompositeOperation = "source-in";
      const center = prop.spec.points.center ?? prop.grip;
      const grad = g.createRadialGradient(center.x / 2, center.y / 2, 2, center.x / 2, center.y / 2, w * 0.55);
      grad.addColorStop(0, "rgba(120, 255, 170, 0.95)");
      grad.addColorStop(0.55, "rgba(60, 200, 120, 0.55)");
      grad.addColorStop(1, "rgba(40, 150, 90, 0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = Math.min(1, glow) * 0.8;
      ctx.translate(prop.pos.x, prop.pos.y);
      ctx.rotate(prop.angle);
      ctx.scale(prop.spec.scale * prop.fx * 2, prop.spec.scale * 2);
      ctx.drawImage(c, -prop.grip.x / 2, -prop.grip.y / 2);
      ctx.restore();
    }
  }

  /** 切石机托槽前沿（贴图局部重画）：压住放在槽里的石头底部。 */
  private drawTrayFront(ctx: CanvasRenderingContext2D, cutter: Prop): void {
    const sprite = cutter.sprite;
    if (!sprite) return;
    const s = cutter.spec.scale;
    const g = cutter.grip;
    ctx.save();
    ctx.translate(cutter.pos.x, cutter.pos.y);
    ctx.rotate(cutter.angle);
    ctx.scale(s * cutter.fx, s);
    ctx.beginPath();
    ctx.rect(110 - g.x, 196 - g.y, 285, 70);
    ctx.clip();
    ctx.drawImage(sprite.image, -g.x, -g.y);
    ctx.restore();
  }

  private drawPebbles(ctx: CanvasRenderingContext2D, frame: Frame): void {
    const { effects, scene } = frame;
    if (effects.pebbles.length === 0) return;
    const floorY = scene.screen?.floor ?? FRONT_FLOOR_Y;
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
      const center = p.isBoulder ? boulderCenter(p, scene.screen, sx, sy) : p.pos;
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
    } else {
      ctx.fillStyle = p.color ?? "#999";
      ctx.translate(p.pos.x, p.pos.y);
      ctx.rotate(p.angle);
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.8);
    }
    ctx.restore();
  }

  /** 手套：在手的末端套一只白色手绢（清扫台面时）。 */
  private drawMitten(ctx: CanvasRenderingContext2D, motor: CharacterMotor, side: Side): void {
    const end = motor.handEnd(side);
    const a = motor.handAngle(side);
    ctx.save();
    ctx.translate(end.x, end.y);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.ellipse(0.6, 0, 2.6, 2.1, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#f6f1e4";
    ctx.fill();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = this.painter.style.ink;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-1.6, -1.9);
    ctx.lineTo(-1.6, 1.9);
    ctx.lineWidth = 0.7;
    ctx.strokeStyle = "rgba(120, 186, 140, 0.95)";
    ctx.stroke();
    ctx.restore();
  }

  /** 切石机开机：刀片上的转动弧线。 */
  private drawBladeSpin(ctx: CanvasRenderingContext2D, prop: Prop, time: number): void {
    const c = prop.point("blade");
    const r = 100 * prop.spec.scale;
    ctx.save();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineCap = "round";
    ctx.lineWidth = 0.5;
    for (let k = 0; k < 3; k += 1) {
      const a0 = time * 26 + (k * Math.PI * 2) / 3;
      ctx.beginPath();
      ctx.arc(c.x, c.y, r * (0.55 + k * 0.12), a0, a0 + 0.9);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 从当前画布截取以 `center` 为圆心、半径 `radius`（世界单位）的区域。 */
  private captureLens(ctx: CanvasRenderingContext2D, view: View, center: Vec2, radius: number): HTMLCanvasElement | null {
    const k = view.scale * view.dpr;
    const sx = (center.x * view.scale + view.ox) * view.dpr - radius * k;
    const sy = (center.y * view.scale + view.oy) * view.dpr - radius * k;
    const size = Math.max(2, Math.round(radius * 2 * k));
    const c = this.lensCanvas;
    if (c.width !== size || c.height !== size) {
      c.width = size;
      c.height = size;
    }
    const g = c.getContext("2d");
    if (!g) return null;
    g.clearRect(0, 0, size, size);
    g.drawImage(ctx.canvas, sx, sy, size, size, 0, 0, size, size);
    return c;
  }

  private drawBubble(ctx: CanvasRenderingContext2D, frame: Frame): void {
    const bubble = frame.effects.bubble;
    if (!bubble) return;
    const pop = Math.max(0, bubble.pop.y);
    if (pop < 0.02) return;
    const head = frame.motor.geometry.head.top;
    const tip = { x: head.x + 12, y: head.y - 4 };
    if (bubble.piece) {
      this.drawPieceBubble(ctx, bubble.piece, tip, pop, frame.time);
      return;
    }
    if (bubble.sprite) {
      const sprite = this.sprites.get(bubble.sprite);
      if (!sprite) return;
      // 贴图气泡的尾巴在左下角：把尾尖对准头顶右上方，从尾尖处弹出。
      const anchor = { x: sprite.width * 0.22, y: sprite.height * 0.92 };
      drawSprite(ctx, sprite, tip, anchor, 0.12 * pop);
      return;
    }
    if (!bubble.text) return;
    ctx.save();
    ctx.translate(tip.x, tip.y);
    ctx.scale(pop, pop);
    ctx.font = `9px ${BUBBLE_FONT}`;
    const w = Math.max(18, ctx.measureText(bubble.text).width + 10);
    const h = 15;
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = "#17171a";
    ctx.fillStyle = "#fffdf6";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(4, -6);
    ctx.lineTo(10, -6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(-2, -6 - h, w, h, 7);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fffdf6";
    ctx.fillRect(3, -7.4, 7.5, 2.2);
    ctx.fillStyle = "#17171a";
    ctx.textBaseline = "middle";
    ctx.fillText(bubble.text, 3, -6 - h / 2 + 0.5);
    ctx.restore();
  }

  /** 展示气泡：把切面或成品放大三倍画在气泡里（“你看这块！”）。 */
  private drawPieceBubble(ctx: CanvasRenderingContext2D, piece: Prop, tip: Vec2, pop: number, time: number): void {
    if (!(piece instanceof JadePiece)) return;
    const R = 17;
    const c = { x: tip.x + R + 2, y: tip.y - R - 4 };
    ctx.save();
    ctx.translate(tip.x, tip.y);
    ctx.scale(pop, pop);
    ctx.translate(-tip.x, -tip.y);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = this.painter.style.ink;
    ctx.fillStyle = "#fffdf6";
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(tip.x + 9, tip.y - 9);
    ctx.lineTo(tip.x + 3, tip.y - 12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, R, R * 0.86, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, R - 0.8, R * 0.86 - 0.8, 0, 0, Math.PI * 2);
    ctx.clip();
    // 以工件中心为原点放大重画（不改工件本身的状态）。
    const center = piece.face && piece.turn.y > 0.5 ? piece.toWorld(piece.face.mid) : piece.point("center");
    const k = Math.min(2.6, (R * 1.35) / Math.max(8, piece.form === "product" ? piece.size.w : piece.size.w * 1.4));
    ctx.translate(c.x, c.y);
    ctx.scale(k, k);
    ctx.translate(-center.x, -center.y);
    this.jade.draw(ctx, piece, time);
    ctx.restore();
  }

  private drawDebug(ctx: CanvasRenderingContext2D, frame: Frame): void {
    const { motor, scene } = frame;
    const geo = motor.geometry;
    ctx.save();
    ctx.lineWidth = 0.5;
    ctx.strokeStyle = "rgba(220, 40, 60, 0.8)";
    ctx.beginPath();
    geo.contour.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.strokeStyle = "rgba(40, 120, 220, 0.8)";
    ctx.beginPath();
    LAYOUT.tabletop.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(0, LAYOUT.backEdgeY);
    ctx.lineTo(400, LAYOUT.backEdgeY);
    // 地面（全屏时摊位两头有坡下到屏幕地面）。
    const x0 = scene.screen?.left ?? 0;
    const x1 = scene.screen?.right ?? 400;
    for (let x = x0; x <= x1; x += 2) {
      if (x === x0) ctx.moveTo(x, scene.floorAt(x));
      else ctx.lineTo(x, scene.floorAt(x));
    }
    ctx.stroke();
    ctx.setLineDash([]);
    for (const side of SIDES) {
      const goal = motor.handTarget(side);
      const track = motor.handTrackPoint(side);
      ctx.strokeStyle = scene.handOver[side] ? "rgba(20, 160, 80, 0.9)" : "rgba(160, 80, 20, 0.9)";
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
    for (const prop of scene.allProps()) {
      ctx.beginPath();
      ctx.arc(prop.pos.x, prop.pos.y, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
