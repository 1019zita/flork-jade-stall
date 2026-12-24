import type { Actor } from "../cast/actor";
import type { Vec2 } from "../core/math";
import { JadePiece } from "../jade/piece";
import type { CharacterMotor } from "../motion/motor";
import { SIDES, type Side } from "../rig/flork-model";
import type { Box, Prop } from "../scene/props";
import { FRONT_FLOOR_Y, LAYOUT, STALL_SPAN, TABLE, type StallScene } from "../scene/stall-scene";
import type { Frame, View } from "./compositor";
import { drawSprite } from "./sprite-draw";
import type { PaintKit, SignatureSink, StageGuides, StagePainter } from "./stage-painter";

const LENS_ZOOM = 1.75;
/** 腿压在凳子上时的衬边：凳面自己的浅木色（贴图里亮的那一成）。 */
const STOOL_RIM = "#dac3b5";

/**
 * 赌石摊的画法：角色各层与桌子、道具、光束、镜片按深度穿插。
 *
 * 层序（后 → 前）：收在桌下的工具 → 影子 → 凳子 → 腿 → 身后手臂 → 身体 → 身前手臂 → 桌子/招牌 → 桌上道具
 *                  → 光束 → 伸到桌面上的手臂与手持道具 → 放大镜镜片 → 来访的人（之后由合成器画粒子、漫画标记、气泡）。
 * 手臂是否“在桌子前”由场景的层级状态决定（手抬过桌沿才切换），所以不会出现手穿过桌面的错误。
 * 来访的人走在屏幕地面（前排）上，站在摊位前面，所以整个人画在摊位之后。
 */
export class StallPainter implements StagePainter<StallScene> {
  private lensCanvas: HTMLCanvasElement | null = null;
  private glowCanvas: HTMLCanvasElement | null = null;
  /** 正在画的这一帧的场景（工件“坐”在哪件道具上要查它）。 */
  private scene: StallScene | null = null;

  paint(ctx: CanvasRenderingContext2D, view: View, frame: Frame<StallScene>, kit: PaintKit): void {
    const { host, stage: scene, time } = frame;
    const { motor } = host;
    const geo = motor.geometry;
    this.scene = scene;
    const props = scene.allProps();
    const magnifier = scene.props.magnifier;
    const magnifierHand = magnifier.heldBy(motor) ? (magnifier.holder?.side ?? null) : null;

    // 一只手臂连同这只手里的东西（手套只有老板戴）。
    const armOf =
      (actor: Actor) =>
      (side: Side): void => {
        for (const prop of props) if (prop.heldBy(actor.motor, side)) this.drawProp(ctx, kit, prop, time);
        kit.character.arm(ctx, actor.motor.geometry, side, time);
        if (actor === host && scene.gloved[side]) this.drawMitten(ctx, kit, motor, side);
      };
    const drawArm = armOf(host);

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
    for (const prop of props) if (!prop.holder && prop.stowed) this.drawProp(ctx, kit, prop, time);
    if (shaking) ctx.restore();

    // 影子：落在他正下方的地面上（摊位后排或屏幕地面）。
    kit.shadow(host);

    // 桌子后面右端的小板凳（在角色身后、桌子后面）。腿压在凳子上的地方先垫一道浅木色的衬边。
    const stool = LAYOUT.stool;
    drawSprite(ctx, kit.sprites.get("stool"), { x: stool.at.x + shk.x * 1.2, y: stool.at.y + shk.y * 1.2 }, stool.base, stool.scale, shkA);
    // 伸到桌面上的手、举着放大镜的手不在这一层。
    kit.actor(host, drawArm, { skip: (side) => scene.handOver[side] || side === magnifierHand, rim: STOOL_RIM });

    // 桌子与招牌。
    if (shaking) {
      ctx.save();
      tableTransform();
    }
    drawSprite(ctx, kit.sprites.get(TABLE.sprite), TABLE.origin, { x: 0, y: 0 }, TABLE.scale);
    if (shaking) ctx.restore();
    drawSprite(
      ctx,
      kit.sprites.get("sign"),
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
      if (prop instanceof JadePiece && prop.resting) kit.jade.shadow(ctx, prop.toWorld({ x: 0, y: 0 }), prop.size.w);
      this.drawProp(ctx, kit, prop, time);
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
      this.drawProp(ctx, kit, magnifier, time);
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
      kit.character.arm(ctx, geo, magnifierHand, time);
    }

    // 来访的人：站在桌前的屏幕地面上，整个人在摊位前面。
    for (const visitor of frame.visitors) {
      kit.shadow(visitor);
      kit.actor(visitor, armOf(visitor));
    }
  }

  /** 摊位（桌子、招牌、凳子）+ 晃动余量 + 道具 + 光束。 */
  bounds(frame: Frame<StallScene>): Box {
    const scene = frame.stage;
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
    for (const prop of scene.allProps()) {
      if (prop.gone) continue;
      const b = prop.worldBox();
      add(b.x0 - 4, b.y0 - 4, b.x1 + 4, b.y1 + 4);
    }
    const beam = scene.beam();
    if (beam) add(beam.origin.x - beam.length, beam.origin.y - beam.length, beam.origin.x + beam.length, beam.origin.y + beam.length);
    return box;
  }

  /** 手在桌前/桌后、手套、道具与工件、光束、桌子的晃动。 */
  sign(frame: Frame<StallScene>, out: SignatureSink): void {
    const scene = frame.stage;
    for (const side of SIDES) {
      out.key(scene.handOver[side] ? "o" : "u");
      out.key(scene.gloved[side] ? "g" : "");
    }
    for (const prop of scene.allProps()) out.prop(prop);
    const beam = scene.beam();
    if (beam) {
      // 光束扇形的三个顶点（原点和两条边的远端）：平移、转动、张角的合成位移都落在它们上面。
      out.point(beam.origin);
      for (const a of [beam.angle - beam.halfAngle, beam.angle + beam.halfAngle]) {
        out.length(beam.origin.x + Math.cos(a) * beam.length);
        out.length(beam.origin.y + Math.sin(a) * beam.length);
      }
      out.key("beam");
    }
    out.length(scene.shake.x);
    out.length(scene.shake.y);
    out.length(scene.shakeAngle * 80);
    if (scene.isShaking) out.urgent("stallShake");
  }

  /** 桌面四边形与桌面后沿。 */
  guides(): StageGuides {
    return {
      outlines: [LAYOUT.tabletop],
      lines: [[{ x: 0, y: LAYOUT.backEdgeY }, { x: 400, y: LAYOUT.backEdgeY }]],
    };
  }

  private drawProp(ctx: CanvasRenderingContext2D, kit: PaintKit, prop: Prop, time: number): void {
    if (prop.gone) return;
    if (prop instanceof JadePiece) {
      kit.jade.draw(ctx, prop, time);
      // 刚从切面上取下的成品坯：先画在切面上。
      for (const q of this.seatedOn(prop)) kit.jade.draw(ctx, q, time);
      return;
    }
    this.drawTool(ctx, kit, prop, time);
    // 放在它上面的工件紧跟着画（托槽里的石头再压一层托槽前沿）。
    const seated = this.seatedOn(prop);
    if (seated.length > 0) {
      for (const q of seated) kit.jade.draw(ctx, q, time);
      if (prop.spec.id === "cutter") this.drawTrayFront(ctx, prop);
    }
  }

  private seatedOn(prop: Prop): JadePiece[] {
    const scene = this.scene;
    if (!scene) return [];
    return scene.pieces.filter((q) => q.seated?.on === prop && !q.holder && !q.gone);
  }

  private drawTool(ctx: CanvasRenderingContext2D, kit: PaintKit, prop: Prop, time: number): void {
    if (prop.spec.id === "grinder") {
      kit.jade.grinder(ctx, prop, time, prop.on);
      return;
    }
    if (prop.spec.id === "tray") {
      kit.jade.tray(ctx, prop, time);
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
      const c = (this.glowCanvas ??= document.createElement("canvas"));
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

  /** 手套：在手的末端套一只白色手绢（清扫台面时）。 */
  private drawMitten(ctx: CanvasRenderingContext2D, kit: PaintKit, motor: CharacterMotor, side: Side): void {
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
    ctx.strokeStyle = kit.character.style.ink;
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
    const c = (this.lensCanvas ??= document.createElement("canvas"));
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
}
