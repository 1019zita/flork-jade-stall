import type { Actor } from "../cast/actor";
import type { Vec2 } from "../core/math";
import { JadePiece } from "../jade/piece";
import { MARK_IDS, type MarkId } from "../motion/expressions";
import { SIDES } from "../rig/flork-model";
import { LITTER_FADE } from "../scene/effects";
import type { Prop } from "../scene/props";
import type { Stage } from "../scene/stage";
import type { Frame, View } from "./compositor";
import type { SignatureSink, StagePainter } from "./stage-painter";

/**
 * 画面签名（docs/HOW-IT-WORKS.md §4）：把合成器会画出来的东西压成一串“屏幕像素量”，外加一个离散键，
 * 供呈现节拍器判断“和上次呈现相比，画面变了多少”。
 *
 * - `values`：位置直接换成 CSS 像素；转角取道具包围盒两个对角点的位置（转动多少就是角点走了多少像素）；
 *   0–1 的量（透明度、进度、表情标记强度）按 `AMOUNT_PX` 换算——变 3% 左右才算变了 0.75 像素。
 * - `key`：层序与离散状态（谁拿着什么、收没收、开没开、有几块料几个洞……），变了必须重画。
 * - `urgent`：靠时间驱动、签名表达不了的动画，以及拖拽、空中：逐帧画。
 * - `cadence`：台上的人这会儿都在做重复的小动作（敲键盘、睡着了，Actor.cadence），
 *   又没有必须逐帧画的东西：整个画面按这个帧率画，像一格一格的手绘动画。
 *
 * 新增画面元素时要在这里登记（场景自己画的东西由场景画家的 `sign` 登记）；
 * 漏掉的东西最多晚一个线条沸腾节拍（1/9 秒）出现——沸腾换帧时总会整帧重画。
 */

/** 0–1 的量变化 1 相当于多少 CSS 像素。 */
export const AMOUNT_PX = 24;

/** 合成器的“画不画”门槛（漫画标记强度、气泡弹出量、透光量都按它判断）。 */
const DRAWN = 0.02;

/** 气泡随弹出量缩放：按气泡的大致宽度（世界单位）换算成像素。 */
const BUBBLE_LEVER = 64;

/** 不随时间抖动的漫画标记（只有强度变化，按普通的量比较）。其余标记会随时间摆动、漂移，出现时逐帧画。 */
const STILL_MARKS: ReadonlySet<MarkId> = new Set<MarkId>(["blush"]);

/** 开着会随时间震动/转动的机器。 */
const ANIMATED_TOOLS: ReadonlySet<string> = new Set(["cutter", "grinder"]);

export interface SampleContext {
  /** 正在拖角色或摊位。 */
  pointer: boolean;
  /** 调试镜头 / 调试叠加 / 画风：变了要重画。 */
  focus: boolean;
  style: string;
  boil: number;
}

/** 台上每个人都在按节拍做重复的小动作时，取最快的那个节拍；有一个人在正常动就没有节拍。 */
function cadenceOf(frame: Frame): number | null {
  let fps = 0;
  for (const actor of [frame.host, ...frame.visitors]) {
    if (actor.cadence === null) return null;
    fps = Math.max(fps, actor.cadence);
  }
  return fps;
}

export class VisualSampler<S extends Stage = Stage> {
  values = new Float64Array(1024);
  count = 0;
  key = "";
  urgent: string | null = null;
  /** 按这个帧率画就够了；null = 照常（见 frame-pacer.ts）。 */
  cadence: number | null = null;

  private k = 1;
  /** 慢半拍也看不出来的动画（漫画标记、蹦出来的字）：没有呈现节拍时它也逐帧画。 */
  private soft: string | null = null;
  private readonly keyParts: string[] = [];
  /** 正在采样的这一帧（道具登记时要认出是谁拿着）。 */
  private frame: Frame<S> | null = null;
  /** 场景画家登记它那部分的入口。 */
  private readonly sink: SignatureSink = {
    length: (v) => this.push(v * this.k),
    point: (p) => this.point(p),
    amount: (v) => this.push(v * AMOUNT_PX),
    key: (part) => {
      this.keyParts.push(part);
    },
    urgent: (reason) => {
      if (this.urgent === null) this.urgent = reason;
    },
    animated: (reason) => {
      if (this.soft === null) this.soft = reason;
    },
    prop: (prop) => this.prop(prop),
  };

  /** `stagePainter`：这个形态的画家（只用它的 `sign`）；翻到另一面时换掉。 */
  constructor(public stagePainter: Pick<StagePainter<S>, "sign">) {}

  sample(frame: Frame<S>, view: View, ctx: SampleContext): void {
    const { host, stage, effects } = frame;
    const motor = host.motor;
    this.count = 0;
    this.keyParts.length = 0;
    this.urgent = null;
    this.soft = null;
    this.k = view.scale;
    this.frame = frame;

    // 拖拽、空中：逐帧（被甩着的时候什么都在快速变）。
    if (ctx.pointer) this.urgent = "pointer";
    else if (motor.mode !== "ground") this.urgent = motor.mode;
    else if (stage.spinRecovery) this.urgent = "spinRecovery";
    else if (frame.debug) this.urgent = "debug";
    if (stage.spinRecovery) this.keyParts.push(`spin:${stage.spinRecovery.phase}`);

    this.keyParts.push(
      `v${view.scale.toFixed(4)},${view.ox.toFixed(2)},${view.oy.toFixed(2)},${view.dpr},${view.width},${view.height}`,
      ctx.style,
      ctx.boil.toFixed(3),
      ctx.focus ? "F" : "",
    );

    // 主角。
    this.body(host);

    // 场景：手在前景前后、道具与工件、光效、晃动……（场景画家登记）。
    this.stagePainter.sign(frame, this.sink);

    this.voice(host, "");

    // 来访的人：同样的身体、影子、标记和气泡；谁来了、谁走了进离散键。
    for (const visitor of frame.visitors) {
      this.keyParts.push(`a:${visitor.id}`);
      if (visitor.motor.mode !== "ground" && this.urgent === null) this.urgent = `${visitor.id}:${visitor.motor.mode}`;
      this.body(visitor);
      this.voice(visitor, `${visitor.id}:`);
    }

    // 粒子有寿命，飞着时逐帧；数量进键：最后一粒消失的那一拍也要画（否则会在屏幕上多留一会儿）。
    if (effects.particles.length > 0 && this.urgent === null) this.urgent = "particles";
    this.keyParts.push(`p:${effects.particles.length}`);
    if (effects.pebbles.length > 0 && this.urgent === null) this.urgent = "pebbles";
    this.keyParts.push(`pb:${effects.pebbles.length}`);
    // 甩出来的小东西：飞着的时候逐帧；落地躺平以后按位置、转角、压扁和淡出比较（躺着不动就不用重画）。
    for (const p of effects.litter) {
      if (!p.resting && this.urgent === null) this.urgent = "litter";
      this.point(p.pos);
      this.push(p.angle * Math.max(p.spec.w, p.spec.h) * 0.5 * this.k);
      this.push(p.flat * AMOUNT_PX);
      this.push(Math.max(0, Math.min(1, (p.life - p.age) / LITTER_FADE)) * AMOUNT_PX);
    }
    this.keyParts.push(`lt:${effects.litter.length}`);

    this.cadence = this.urgent === null ? cadenceOf(frame) : null;
    if (this.cadence === null && this.urgent === null) this.urgent = this.soft;

    this.key = this.keyParts.join("|");
    this.frame = null;
  }

  /** 一个角色：轮廓、四肢（含手指脚掌）、眼睛、眼皮、头部锚点（气泡和漫画标记挂在头上），以及影子。 */
  private body(actor: Actor): void {
    const k = this.k;
    const { motor } = actor;
    const geo = motor.geometry;
    this.points(geo.contour);
    for (const side of SIDES) {
      for (const limb of [geo.arms[side], geo.legs[side]]) {
        this.points(limb.points);
        for (const [a, b] of limb.tips) {
          this.point(a);
          this.point(b);
        }
      }
      this.keyParts.push(geo.arms[side].front ? "f" : "b");
    }
    // 眼睛、眼皮是粗笔画：线宽（睁眼程度、眼睛大小）也是画面的一部分。
    for (const stroke of [...geo.eyes, ...geo.lids]) {
      this.points(stroke.points);
      this.push(stroke.width * k);
    }
    this.push(geo.lineWidth * k);
    this.point(geo.head.center);
    this.point(geo.head.top);
    this.keyParts.push(`${geo.contour.length}/${geo.eyes.length}/${geo.lids.length}`);
    // 穿戴：固定的跟着头走（头已经登记了），这里记戴着什么、荡着的那截荡到哪儿了（量它的下端）。
    for (const item of actor.outfit?.items ?? []) {
      const { sprite, h, origin, hang, strap } = item.spec;
      this.keyParts.push(sprite);
      if (!hang) continue;
      const { o, y } = item.frame(geo.head);
      // 带子两股合到一起的地方滑到哪儿，两股就是什么样子。
      if (strap) this.point(o);
      this.point({ x: o.x + y.x * (h - origin.y), y: o.y + y.y * (h - origin.y) });
    }

    // 影子（与合成器同一算法）：位置与大小。
    const floorY = actor.groundY();
    const lift = Math.max(0, floorY - (motor.root.y + 26.3 * motor.scale));
    const shadowK = Math.max(0, 1 - lift / 160);
    this.push(motor.root.x * k);
    this.push(floorY * k);
    this.push(24 * (0.5 + 0.5 * shadowK) * k);
  }

  /** 漫画标记和气泡。`tag` 区分是谁的（主角为空）。 */
  private voice(actor: Actor, tag: string): void {
    const k = this.k;
    // 漫画标记：强度按量比较；画不画（强度过 0.02）进离散键；会随时间摆动的标记出现时逐帧画。
    const marks = actor.motor.markValues();
    let shownMarks = `${tag}m:`;
    for (const id of MARK_IDS) {
      const v = marks[id];
      this.push(v * AMOUNT_PX);
      if (v <= DRAWN) continue;
      shownMarks += `${id},`;
      if (!STILL_MARKS.has(id) && this.soft === null) this.soft = `mark:${id}`;
    }
    this.keyParts.push(shownMarks);

    const bubble = actor.speech.bubble;
    if (bubble) {
      this.push(Math.max(0, bubble.pop.y) * BUBBLE_LEVER * k);
      this.keyParts.push(`${tag}b:${bubble.sprite ?? ""}:${bubble.text ?? ""}:${bubble.piece?.spec.id ?? ""}:${bubble.pop.y >= DRAWN ? "shown" : ""}`);
    }
  }

  /** 谁的哪只手拿着它：主角只写哪只手，访客前面加上名字；没人拿着是 "-"。 */
  private holderName(prop: Prop): string {
    const h = prop.holder;
    const frame = this.frame;
    if (!h) return "-";
    if (!frame || h.motor === frame.host.motor) return h.side;
    const visitor = frame.visitors.find((v) => v.motor === h.motor);
    return `${visitor?.id ?? "?"}.${h.side}`;
  }

  private prop(prop: Prop): void {
    const k = this.k;
    if (prop.gone) return;
    const parts = this.keyParts;
    parts.push(`${prop.spec.id}:${this.holderName(prop)}:${prop.stowed ? "s" : ""}${prop.on ? "on" : ""}`);
    if (prop.on && ANIMATED_TOOLS.has(prop.spec.id) && this.urgent === null) this.urgent = `tool:${prop.spec.id}`;
    this.push(prop.glow.y * AMOUNT_PX);
    if (prop.glow.y > DRAWN) parts.push("glow");

    if (!(prop instanceof JadePiece)) {
      const b = prop.sprite?.bbox ?? { x0: prop.grip.x - 10, y0: prop.grip.y - 10, x1: prop.grip.x + 10, y1: prop.grip.y + 10 };
      this.corners(prop, b.x0, b.y0, b.x1, b.y1);
      return;
    }

    // 工件：两个对角点 + 各种加工进度（按工件尺寸换算成像素）+ 离散的形态与数量。
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of prop.outline) {
      if (p.x < x0) x0 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.x > x1) x1 = p.x;
      if (p.y > y1) y1 = p.y;
    }
    // 与玉料画家同一个变换（含翻面时的水平压缩 squeeze）。
    const c = Math.cos(prop.angle);
    const s = Math.sin(prop.angle);
    const sx = prop.fx * prop.squeeze;
    for (const [x, y] of [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ]) {
      const lx = (x - prop.grip.x) * sx;
      const ly = y - prop.grip.y;
      this.push((prop.pos.x + lx * c - ly * s) * k);
      this.push((prop.pos.y + lx * s + ly * c) * k);
    }
    const lever = Math.max(x1 - x0, y1 - y0, 1) * k;
    this.push(prop.turn.y * lever);
    this.push(prop.wet.y * AMOUNT_PX);
    this.push(prop.polish * AMOUNT_PX);
    this.push(prop.decrust * lever);
    this.push((prop.cutting?.progress ?? 0) * lever);
    for (const w of prop.windows) {
      this.push(w.open * w.radius * k);
      this.push(w.depth * AMOUNT_PX);
    }
    for (const m of prop.marks) this.push(m.progress * lever);
    const pr = prop.product;
    if (pr) {
      this.push(pr.frosted * AMOUNT_PX);
      for (const v of [pr.carve, pr.drilled, pr.cord, pr.setting, pr.stand]) this.push(v * lever);
    }
    parts.push(
      `${prop.form}:${prop.outline.length}:${prop.holes.length}:${prop.cuts.length}:${prop.marks.length}:${prop.windows.length}` +
        `:${prop.face ? "F" : ""}${prop.back ? "B" : ""}${prop.backlit ? "L" : ""}${prop.grinding ? "G" : ""}${prop.cutting ? "C" : ""}` +
        `:${prop.seated?.on.spec.id ?? ""}:${pr ? `${pr.kind}/${pr.shape.kind}` : ""}`,
    );
  }

  /**
   * 包围盒四个角的世界位置：道具的平移、转动、翻面、缩放都是仿射变换，
   * 盒内任何一点的位移都不超过四个角里最大的那个（凸性），所以四个角就够了。
   */
  private corners(prop: Prop, x0: number, y0: number, x1: number, y1: number): void {
    this.point(prop.toWorld({ x: x0, y: y0 }));
    this.point(prop.toWorld({ x: x1, y: y0 }));
    this.point(prop.toWorld({ x: x1, y: y1 }));
    this.point(prop.toWorld({ x: x0, y: y1 }));
  }

  private points(pts: readonly Vec2[]): void {
    for (const p of pts) this.point(p);
  }

  private point(p: Vec2): void {
    this.push(p.x * this.k);
    this.push(p.y * this.k);
  }

  private push(v: number): void {
    if (this.count === this.values.length) {
      const grown = new Float64Array(this.values.length * 2);
      grown.set(this.values);
      this.values = grown;
    }
    this.values[this.count] = v;
    this.count += 1;
  }
}
