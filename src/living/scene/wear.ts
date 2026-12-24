import { clamp, normalize, rotate, wrapAngle, type Vec2 } from "../core/math";
import { GRAVITY } from "../motion/motor";
import { EYES } from "../rig/flork-model";
import { onHead, type HeadFrame } from "../rig/solve";
import { WORN_GLASSES } from "./desk-items";
import type { Box } from "./props";

/**
 * 穿戴在身上的东西（领带、耳机、工牌、眼镜、胡子……）：同一个身体，靠这些认得出是谁（谁戴什么见 cast/colleagues.ts）。
 *
 * 都挂在头上那块刚体上（颈部以上，rig/solve.ts 的 HeadFrame.basis），所以弯腰、歪头、转身、被拎着甩都不会滑开。
 * 两种：
 * - 固定的（耳机、眼镜、胡子、发卡）：整张贴图跟着头的变换画；
 * - 挂着的（领带、工牌）：只有挂点跟着头，下面那截自己往下垂。走起来、停下来、被拎起来甩，它跟着惯性荡（一个单摆）。
 */
export interface WearSpec {
  /** 贴图（SpriteStore 里的键；assets/office/wear_*.png）。 */
  readonly sprite: string;
  /** 贴图画多大（母版单位，角色缩放是 1 的时候就是世界单位）。 */
  readonly w: number;
  readonly h: number;
  /** 图里的定位点离左上角多远（母版单位）：领带结、镜框正中。 */
  readonly origin: Vec2;
  /** 定位点戴在头上的哪儿（母版静止坐标，要在颈部以上）。 */
  readonly at: Vec2;
  /** 戴着就歪这么多（弧度）。 */
  readonly tilt?: number;
  readonly hang?: Hang;
}

/** 挂着的东西怎么荡。 */
export interface Hang {
  /** 挂点到重心（母版单位）：越长荡得越慢。 */
  readonly length: number;
  /** 阻尼（每秒）：越大停得越快。 */
  readonly damping: number;
  /** 最多偏离身体这么多（弧度）：工牌的带子套在脖子上，只能歪一点；不给就随便荡（领带）。 */
  readonly limit?: number;
}

/** 手绘贴图统一是每个世界单位 10 像素：图里的像素坐标换成母版单位。 */
const px = (x: number, y: number): Vec2 => ({ x: x / 10, y: y / 10 });

/**
 * 领带结打在嘴底下、身体中线上（用户要求：别太靠边，不然看不出来是什么）；
 * 整条垂在肚子正中，随身体荡。
 */
const KNOT: Vec2 = { x: 4, y: -52.4 };
/** 老板留着小胡子：领带结再低一点，两样东西不挤在一起。 */
const BOSS_KNOT: Vec2 = { x: 3.4, y: -49.9 };
const TIE_HANG: Hang = { length: 17, damping: 2.4 };
/** 工牌的带子从两边肩膀绕到脖子后面：绕着这里歪。图的定位点是母版原点。 */
const NECK_POINT: Vec2 = { x: 2.5, y: -54.5 };

const tie = (sprite: string, w: number, h: number, origin: Vec2, at: Vec2): WearSpec => ({ sprite, w, h, origin, at, hang: TIE_HANG });

export const WEAR = {
  tieRed: tie("wearTieRed", 10.8, 29, px(54, -1.7), KNOT),
  tieNavy: tie("wearTieNavy", 11.8, 29.3, px(59, -0.2), BOSS_KNOT),
  /** 头戴式耳机：耳罩扣在后脑勺那一侧（压住镜腿），头带翻过头顶。照着头的轮廓画的，定位点就是母版原点。 */
  headphones: { sprite: "wearHeadphones", w: 28, h: 31.5, origin: px(198, 820.8), at: { x: -1.2, y: 0 } },
  badge: {
    sprite: "wearBadge",
    w: 39.3,
    h: 41.4,
    origin: { x: 17.15 + NECK_POINT.x, y: 56.73 + NECK_POINT.y },
    at: NECK_POINT,
    hang: { length: 28, damping: 3.2, limit: 0.26 },
  },
  glasses: {
    sprite: WORN_GLASSES.sprite,
    w: WORN_GLASSES.w,
    h: WORN_GLASSES.h,
    origin: WORN_GLASSES.mid,
    at: { x: (EYES.far.x + EYES.near.x) / 2, y: (EYES.far.y + EYES.near.y) / 2 },
  },
  moustache: { sprite: "wearMoustache", w: 23.1, h: 8.2, origin: px(115.2, 42.3), at: { x: 12, y: -54.4 } },
  /** 头顶稀疏的三根头发。 */
  combover: { sprite: "wearCombover", w: 22.9, h: 10.4, origin: px(114.5, 50), at: { x: 6, y: -69.8 }, tilt: 0.04 },
  bow: { sprite: "wearBow", w: 18.6, h: 11.6, origin: px(93, 61.3), at: { x: -9, y: -71.5 }, tilt: -0.6 },
} as const satisfies Record<string, WearSpec>;

/** 一张贴图怎么摆：定位点在 `o`，图的横轴、纵轴（世界 / 母版单位）。 */
export interface WearFrame {
  o: Vec2;
  x: Vec2;
  y: Vec2;
}

/** 戴着的一件：挂着的那种记着自己荡到哪儿了。 */
export class WornItem {
  /** 重心现在在哪儿、多快（世界坐标）；还没推进过是 null。 */
  private bob: Vec2 | null = null;
  private vel: Vec2 = { x: 0, y: 0 };
  /** 上一步的挂点。 */
  private anchor: Vec2 = { x: 0, y: 0 };

  constructor(readonly spec: WearSpec) {}

  /** 推进一步（挂着的才有事做）：一个有阻尼的单摆，挂点跟着头走。阻尼按相对挂点的速度算：匀速走着时它竖直垂着。 */
  step(dt: number, head: HeadFrame): void {
    const { hang, at } = this.spec;
    if (!hang || dt <= 0) return;
    const anchor = onHead(head, at);
    const length = hang.length * head.scale;
    if (!this.bob) {
      this.bob = { x: anchor.x, y: anchor.y + length };
      this.anchor = anchor;
      return;
    }
    const move = { x: (anchor.x - this.anchor.x) / dt, y: (anchor.y - this.anchor.y) / dt };
    const keep = Math.exp(-hang.damping * dt);
    const vx = move.x + (this.vel.x - move.x) * keep;
    const vy = move.y + (this.vel.y + GRAVITY * dt - move.y) * keep;
    const toward = { x: this.bob.x + vx * dt - anchor.x, y: this.bob.y + vy * dt - anchor.y };
    const dir = this.held(head, normalize(toward, { x: 0, y: 1 }));
    const next = { x: anchor.x + dir.x * length, y: anchor.y + dir.y * length };
    this.vel = { x: (next.x - this.bob.x) / dt, y: (next.y - this.bob.y) / dt };
    this.bob = next;
    this.anchor = anchor;
  }

  /** 带子套在脖子上的只能歪到 `limit`：再荡就被拉住。 */
  private held(head: HeadFrame, dir: Vec2): Vec2 {
    const limit = this.spec.hang?.limit;
    if (limit === undefined) return dir;
    const down = head.basis.y;
    const off = wrapAngle(Math.atan2(dir.y, dir.x) - Math.atan2(down.y, down.x));
    return off === clamp(off, -limit, limit) ? dir : rotate(normalize(down), clamp(off, -limit, limit));
  }

  /** 场景被拖动、世界整体平移：荡着的这一截跟着人走。 */
  shiftX(dx: number): void {
    this.anchor.x += dx;
    if (this.bob) this.bob.x += dx;
  }

  /** 现在朝哪边垂（世界方向，单位向量）；固定的那种是 null。 */
  private get drop(): Vec2 | null {
    return this.bob ? normalize({ x: this.bob.x - this.anchor.x, y: this.bob.y - this.anchor.y }, { x: 0, y: 1 }) : null;
  }

  /** 这张贴图现在怎么摆。 */
  frame(head: HeadFrame): WearFrame {
    const { at, tilt = 0, hang } = this.spec;
    const { x, y } = head.basis;
    const o = onHead(head, at);
    const drop = hang ? this.drop : null;
    if (drop) {
      // 朝垂下来的方向画；转身时跟着头左右压扁、翻面。
      const wide = Math.hypot(x.x, x.y) * head.mirror;
      const tall = Math.hypot(y.x, y.y);
      return { o, x: { x: drop.y * wide, y: -drop.x * wide }, y: { x: drop.x * tall, y: drop.y * tall } };
    }
    const c = Math.cos(tilt);
    const s = Math.sin(tilt);
    return { o, x: { x: x.x * c + y.x * s, y: x.y * c + y.y * s }, y: { x: y.x * c - x.x * s, y: y.y * c - x.y * s } };
  }

  /** 贴图占的范围。 */
  box(head: HeadFrame): Box {
    const { o, x, y } = this.frame(head);
    const { w, h, origin } = this.spec;
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const u of [-origin.x, w - origin.x]) {
      for (const v of [-origin.y, h - origin.y]) {
        const px = o.x + x.x * u + y.x * v;
        const py = o.y + x.y * u + y.y * v;
        box.x0 = Math.min(box.x0, px);
        box.y0 = Math.min(box.y0, py);
        box.x1 = Math.max(box.x1, px);
        box.y1 = Math.max(box.y1, py);
      }
    }
    return box;
  }
}

/** 一个人穿戴的一身，按画的先后排（后面的盖住前面的）。 */
export class Outfit {
  readonly items: readonly WornItem[];

  constructor(specs: readonly WearSpec[]) {
    this.items = specs.map((spec) => new WornItem(spec));
  }

  step(dt: number, head: HeadFrame): void {
    for (const item of this.items) item.step(dt, head);
  }

  shiftX(dx: number): void {
    for (const item of this.items) item.shiftX(dx);
  }
}
