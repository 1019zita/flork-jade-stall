import { clamp, normalize, rotate, wrapAngle, type Vec2 } from "../core/math";
import { GRAVITY } from "../motion/motor";
import { BODY_HEIGHT, EYES } from "../rig/flork-model";
import { offHead, onHead, type HeadFrame } from "../rig/solve";
import { WORN_GLASSES } from "./desk-items";
import type { Box } from "./props";

/**
 * 穿戴在身上的东西（领带、耳机、工牌、眼镜、毛线帽、头顶的小苗）：同一个身体，靠这些认得出是谁（谁戴什么见 cast/colleagues.ts）。
 *
 * 都挂在头上那块刚体上（颈部以上，rig/solve.ts 的 HeadFrame.basis），所以弯腰、歪头、转身、被拎着甩都不会滑开。
 * 四种：
 * - 固定的（耳机、眼镜、帽子）：整张贴图跟着头的变换画；
 * - 挂着的（领带）：只有挂点跟着头，下面那截自己往下垂。走起来、停下来、被拎起来甩，它跟着惯性荡（一个单摆）；
 * - 立着的（小苗、帽顶的毛球）：根扎在头上，往上那截有弹性。头一动它慢半拍，停下来还要来回晃几下（{@link Hang.springy}）；
 * - 套在脖子上的（工牌）：带子绕着脖子兜一圈，两股从身体两侧绕到胸前合到一起，底下挂着牌子（{@link Strap}）。
 *   合到一起的那一点荡，牌子在它底下再自己荡。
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
  /** 有带子的：贴图是底下挂的那一件（`hang` 是它自己怎么荡），定位点 `at` 是带子两股合到一起的地方。 */
  readonly strap?: Strap;
}

/** 一头钉在身上的东西，另一头怎么荡。 */
export interface Hang {
  /** 钉住的那头到重心（母版单位）：越长荡得越慢。 */
  readonly length: number;
  /** 阻尼（每秒）：越大停得越快。 */
  readonly damping: number;
  /** 最多偏离身体这么多（弧度）：带子套在脖子上，只能滑到身侧；不给就随便荡（领带）。 */
  readonly limit?: number;
  /** 立着的：不往下垂，像一根弹簧，总想弹回根的正上方，一秒晃这么多下。不给就是挂着的。 */
  readonly springy?: number;
}

/**
 * 套在脖子上的带子。身体当成一个圆桶：带子贴在桶面上，把桶面摊平了看，两股都是直的（底下坠着东西，绷直了）；
 * 卷回去以后，越靠近身体两侧横向压得越扁，看着就是绕到身后去了。带子不会伸长：两股合到一起的那一点往左滑，
 * 左边那股就短、右边那股就长，这一点也跟着往上抬。
 */
export interface Strap {
  /** 一条平放的直带子（没有两头的收口）。 */
  readonly sprite: string;
  /** 带子多宽（母版单位）。 */
  readonly width: number;
  /** 两股从身后绕出来的地方：身体轮廓线上的两点（母版静止坐标，在颈部以上）。 */
  readonly from: readonly [left: Vec2, right: Vec2];
  readonly hang: Hang;
}

/** 手绘贴图统一是每个世界单位 10 像素：图里的像素坐标换成母版单位。 */
const px = (x: number, y: number): Vec2 => ({ x: x / 10, y: y / 10 });

/**
 * 领带结打在嘴底下、身体中线上（用户要求：别太靠边，不然看不出来是什么）；
 * 整条垂在肚子正中，随身体荡。
 */
const KNOT: Vec2 = { x: 4, y: -52.4 };
const TIE_HANG: Hang = { length: 17, damping: 2.4 };
/** 工牌的带子：从嘴底下、身体两侧的轮廓线后面绕出来（两头收在轮廓线里），在胸前合到一起。 */
const LANYARD: Strap = {
  sprite: "wearLanyard",
  width: 3.6,
  from: [
    { x: -22.3, y: -53 },
    { x: 25.5, y: -50.6 },
  ],
  hang: { length: 24, damping: 3.2, limit: 0.9 },
};

export const WEAR = {
  tieRed: { sprite: "wearTieRed", w: 10.8, h: 29, origin: px(54, -1.7), at: KNOT, hang: TIE_HANG },
  /** 头戴式耳机：耳罩扣在后脑勺那一侧（压住镜腿），头带翻过头顶。照着头的轮廓画的，定位点就是母版原点。 */
  headphones: { sprite: "wearHeadphones", w: 28, h: 31.5, origin: px(198, 820.8), at: { x: -1.2, y: 0 } },
  badge: { sprite: "wearBadge", w: 15.5, h: 22.1, origin: px(77.5, 10.1), at: { x: 3, y: -33 }, hang: { length: 9, damping: 3.4 }, strap: LANYARD },
  glasses: {
    sprite: WORN_GLASSES.sprite,
    w: WORN_GLASSES.w,
    h: WORN_GLASSES.h,
    origin: WORN_GLASSES.mid,
    at: { x: (EYES.far.x + EYES.near.x) / 2, y: (EYES.far.y + EYES.near.y) / 2 },
  },
  /** 头顶冒出来的一棵小苗：两片叶子，一动就晃。 */
  sprout: { sprite: "wearSprout", w: 22.7, h: 17.9, origin: px(108, 150), at: { x: 6.5, y: -75.4 }, hang: { length: 9, damping: 5.2, limit: 0.75, springy: 3.1 } },
  /** 毛线帽：往后仰着戴，帽檐露出额头。照着头的轮廓画的，定位点就是母版原点。 */
  beanie: { sprite: "wearBeanie", w: 46.2, h: 27.6, origin: px(201, 903), at: { x: 0, y: 0 } },
  /** 帽顶的毛球：缝在帽子上，另一头自己晃。 */
  pompom: { sprite: "wearPompom", w: 12.5, h: 12.1, origin: px(63, 107), at: { x: -3.6, y: -88.2 }, hang: { length: 5, damping: 7, limit: 0.55, springy: 3.8 } },
} as const satisfies Record<string, WearSpec>;

/** 一张贴图怎么摆：定位点在 `o`，图的横轴、纵轴（世界 / 母版单位）。 */
export interface WearFrame {
  o: Vec2;
  x: Vec2;
  y: Vec2;
}

/** 钉住一头、另一头自己荡的一截（世界坐标，有阻尼）：挂着的是单摆，立着的是一根弹簧。钉住的那头由外面带着走。 */
class Pendulum {
  /** 重心现在在哪儿、多快；还没推进过是 null。 */
  private bob: Vec2 | null = null;
  private vel: Vec2 = { x: 0, y: 0 };
  /** 上一步钉在哪儿。 */
  private anchor: Vec2 = { x: 0, y: 0 };

  constructor(private readonly hang: Hang) {}

  /**
   * 推进一步：钉住的那头到了 `anchor`；`along` 是它顺着身体该朝哪边（挂着的是身体的“下”，立着的是“上”）。
   * 阻尼按相对钉住那头的速度算：匀速走着时不荡。
   */
  step(dt: number, anchor: Vec2, along: Vec2, scale: number): void {
    const { hang } = this;
    const length = hang.length * scale;
    const body = normalize(along, { x: 0, y: 1 });
    if (!this.bob) {
      const rest = hang.springy ? body : { x: 0, y: 1 };
      this.bob = { x: anchor.x + rest.x * length, y: anchor.y + rest.y * length };
      this.anchor = anchor;
      return;
    }
    const pull = hang.springy ? spring(hang.springy, this.bob, { x: anchor.x + body.x * length, y: anchor.y + body.y * length }) : { x: 0, y: GRAVITY };
    const move = { x: (anchor.x - this.anchor.x) / dt, y: (anchor.y - this.anchor.y) / dt };
    const keep = Math.exp(-hang.damping * dt);
    const vx = move.x + (this.vel.x + pull.x * dt - move.x) * keep;
    const vy = move.y + (this.vel.y + pull.y * dt - move.y) * keep;
    const toward = { x: this.bob.x + vx * dt - anchor.x, y: this.bob.y + vy * dt - anchor.y };
    const dir = this.held(body, normalize(toward, body));
    const next = { x: anchor.x + dir.x * length, y: anchor.y + dir.y * length };
    this.vel = { x: (next.x - this.bob.x) / dt, y: (next.y - this.bob.y) / dt };
    this.bob = next;
    this.anchor = anchor;
  }

  /** 最多偏离身体 `limit`：再荡就被拉住。 */
  private held(body: Vec2, dir: Vec2): Vec2 {
    const { limit } = this.hang;
    if (limit === undefined) return dir;
    const off = angleFrom(body, dir);
    return off === clamp(off, -limit, limit) ? dir : rotate(body, clamp(off, -limit, limit));
  }

  shiftX(dx: number): void {
    this.anchor.x += dx;
    if (this.bob) this.bob.x += dx;
  }

  /** 从钉住的那头往外，现在朝哪边（世界方向，单位向量）；还没推进过是 null。 */
  get toward(): Vec2 | null {
    return this.bob && normalize({ x: this.bob.x - this.anchor.x, y: this.bob.y - this.anchor.y }, { x: 0, y: 1 });
  }
}

/** 弹簧往回拽的加速度：偏离 `rest` 越远拽得越狠，一秒来回 `hz` 下。 */
const spring = (hz: number, at: Vec2, rest: Vec2): Vec2 => {
  const k = (2 * Math.PI * hz) ** 2;
  return { x: (rest.x - at.x) * k, y: (rest.y - at.y) * k };
};

const opposite = (v: Vec2): Vec2 => ({ x: -v.x, y: -v.y });

/** 从 `down` 转到 `dir` 的角（世界方向，−π…π）。 */
const angleFrom = (down: Vec2, dir: Vec2): number => wrapAngle(Math.atan2(dir.y, dir.x) - Math.atan2(down.y, down.x));

/** 带子的一道横截：上沿、下沿两点（世界坐标）。一股带子从身后绕出来的那头，一道一道排到合到一起的地方。 */
export type StrandEdge = readonly [upper: Vec2, lower: Vec2];
/** 一股带子切成几截画：越细，绕到侧面那段弯得越圆。 */
const STRAND_CUTS = 14;
/** 看得见的桶面往两边各转过去多少（弧度）：再多，带子贴着身体的边只剩一条细缝，像冒出来的一根刺。 */
const WRAP = 1.05;
/** 合到一起的那一点滑多远：单摆偏一弧度（正弦）在桶面上挪这么多（母版单位）。 */
const STRAP_SLIDE = 20;
/** 张大嘴时下巴掉下来，带子从下巴底下这么远的地方绕出来（母版单位）。 */
const UNDER_JAW = 4;

/** 套在脖子上的带子现在怎么摆（母版静止坐标，左右就是身体的左右）。桶面上的点记成（离中线多远，多高）。 */
class Loop {
  /** 圆桶的中线、半径，身体侧面离中线多远（都在桶面上量）。 */
  private readonly middle: number;
  private readonly radius: number;
  private readonly side: number;
  /** 不动的时候合在哪儿。 */
  private readonly home: number;
  /** 两股加起来多长。 */
  private readonly length: number;

  constructor(
    private readonly strap: Strap,
    rest: Vec2,
  ) {
    const [left, right] = strap.from;
    this.middle = (left.x + right.x) / 2;
    this.radius = (right.x - left.x) / 2 / Math.sin(WRAP);
    this.side = this.radius * WRAP;
    this.home = this.radius * Math.asin((rest.x - this.middle) / this.radius);
    this.length = this.around({ x: this.home, y: rest.y }, left.y, right.y);
  }

  /** 桶面上的一点，正面看过去在哪儿。 */
  private wrap(along: number, y: number): Vec2 {
    return { x: this.middle + this.radius * Math.sin(along / this.radius), y };
  }

  /** 合在 `at` 的话，两股加起来多长（两头各高 `left`、`right`）。 */
  private around(at: Vec2, left: number, right: number): number {
    return Math.hypot(at.x + this.side, at.y - left) + Math.hypot(this.side - at.x, at.y - right);
  }

  /** 右边那头绕出来的高度：嘴张大了就让到下巴底下。 */
  private under(jaw: number): number {
    return Math.max(this.strap.from[1].y, jaw + UNDER_JAW);
  }

  /** 两股合到一起的地方：偏了 `swing`（弧度，朝身体的右为正）。带子不会伸长，所以往边上滑就往上抬。 */
  private meet(swing: number, jaw: number): Vec2 {
    const left = this.strap.from[0].y;
    const right = this.under(jaw);
    const x = this.home + STRAP_SLIDE * Math.sin(swing);
    let y = Math.max(left, right) + this.side / 2;
    for (let i = 0; i < 6; i += 1) {
      const slope = (y - left) / Math.hypot(x + this.side, y - left) + (y - right) / Math.hypot(this.side - x, y - right);
      y -= (this.around({ x, y }, left, right) - this.length) / slope;
    }
    return { x, y };
  }

  clip(swing: number, jaw: number): Vec2 {
    const { x, y } = this.meet(swing, jaw);
    return this.wrap(x, y);
  }

  /** 左右两股。横截都是竖着切的：两头正好齐着身体的边，合到一起的地方正好对上。 */
  strands(swing: number, jaw: number): [StrandEdge[], StrandEdge[]] {
    const to = this.meet(swing, jaw);
    return [this.strand({ x: -this.side, y: this.strap.from[0].y }, to), this.strand({ x: this.side, y: this.under(jaw) }, to)];
  }

  private strand(from: Vec2, to: Vec2): StrandEdge[] {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const half = (this.strap.width / 2) * (Math.hypot(dx, dy) / Math.abs(dx));
    return Array.from({ length: STRAND_CUTS + 1 }, (_, i): StrandEdge => {
      const x = from.x + (dx * i) / STRAND_CUTS;
      const y = from.y + (dy * i) / STRAND_CUTS;
      return [this.wrap(x, y - half), this.wrap(x, y + half)];
    });
  }
}

/** 戴着的一件：挂着的那种记着自己荡到哪儿了。 */
export class WornItem {
  /** 贴图自己怎么荡；固定的没有。 */
  private readonly swing: Pendulum | null;
  /** 套在脖子上的带子，和两股合到一起的那一点怎么荡。 */
  private readonly loop: Loop | null;
  private readonly slide: Pendulum | null;

  constructor(readonly spec: WearSpec) {
    this.swing = spec.hang ? new Pendulum(spec.hang) : null;
    this.loop = spec.strap ? new Loop(spec.strap, spec.at) : null;
    this.slide = spec.strap ? new Pendulum(spec.strap.hang) : null;
  }

  /** 推进一步（挂着的才有事做）：挂点跟着头走；有带子的先荡带子，牌子再挂在它底下荡。 */
  step(dt: number, head: HeadFrame): void {
    if (dt <= 0) return;
    const down = head.basis.y;
    if (this.slide && this.spec.strap) {
      const [left, right] = this.spec.strap.from;
      this.slide.step(dt, onHead(head, { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 }), down, head.scale);
    }
    this.swing?.step(dt, this.hook(head), this.spec.hang?.springy ? opposite(down) : down, head.scale);
  }

  /** 场景被拖动、世界整体平移：荡着的这一截跟着人走。 */
  shiftX(dx: number): void {
    this.slide?.shiftX(dx);
    this.swing?.shiftX(dx);
  }

  /** 带子荡到哪边了（弧度，朝身体的右为正：转身时跟着翻面）。 */
  private tug(head: HeadFrame): number {
    const toward = this.slide?.toward;
    return toward ? -angleFrom(head.basis.y, toward) * head.mirror : 0;
  }

  /** 贴图的“下”现在朝哪边（世界方向，单位向量）：挂着的朝垂下去的那头，立着的朝根。不荡的是 null。 */
  private get drop(): Vec2 | null {
    if (!this.swing) return null;
    const toward = this.swing.toward ?? { x: 0, y: this.spec.hang?.springy ? -1 : 1 };
    return this.spec.hang?.springy ? opposite(toward) : toward;
  }

  /** 贴图的定位点现在在哪儿：有带子的在两股合到一起的地方，别的钉在头上。 */
  private hook(head: HeadFrame): Vec2 {
    return onHead(head, this.loop ? this.loop.clip(this.tug(head), offHead(head, head.mouth).y) : this.spec.at);
  }

  /** 套在脖子上的带子现在的样子（左右两股，世界坐标）；没有带子是空的。 */
  strands(head: HeadFrame): StrandEdge[][] {
    if (!this.loop) return [];
    const strands = this.loop.strands(this.tug(head), offHead(head, head.mouth).y);
    return strands.map((edges) => edges.map(([a, b]): StrandEdge => [onHead(head, a), onHead(head, b)]));
  }

  /** 这张贴图现在怎么摆。 */
  frame(head: HeadFrame): WearFrame {
    const { tilt = 0 } = this.spec;
    const { x, y } = head.basis;
    const o = this.hook(head);
    const { drop } = this;
    if (drop) {
      // 顺着荡到的方向画；转身时跟着头左右压扁、翻面。
      const wide = Math.hypot(x.x, x.y) * head.mirror;
      const tall = Math.hypot(y.x, y.y);
      return { o, x: { x: drop.y * wide, y: -drop.x * wide }, y: { x: drop.x * tall, y: drop.y * tall } };
    }
    const c = Math.cos(tilt);
    const s = Math.sin(tilt);
    return { o, x: { x: x.x * c + y.x * s, y: x.y * c + y.y * s }, y: { x: y.x * c - x.x * s, y: y.y * c - x.y * s } };
  }

  /** 占的范围：贴图，连同带子。 */
  box(head: HeadFrame): Box {
    const { o, x, y } = this.frame(head);
    const { w, h, origin } = this.spec;
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const add = (px: number, py: number): void => {
      box.x0 = Math.min(box.x0, px);
      box.y0 = Math.min(box.y0, py);
      box.x1 = Math.max(box.x1, px);
      box.y1 = Math.max(box.y1, py);
    };
    for (const u of [-origin.x, w - origin.x]) {
      for (const v of [-origin.y, h - origin.y]) add(o.x + x.x * u + y.x * v, o.y + x.y * u + y.y * v);
    }
    for (const strand of this.strands(head)) for (const edge of strand) for (const p of edge) add(p.x, p.y);
    return box;
  }
}

/** 头顶最高的那一点（母版静止坐标）。 */
const CROWN_X = 9;

/** 一个人穿戴的一身，按画的先后排（后面的盖住前面的）。 */
export class Outfit {
  readonly items: readonly WornItem[];
  /**
   * 头上戴的比头顶高出多少（母版单位）：气泡从这上面冒出来，不压在帽子、小苗上。气泡总在头顶的右边，
   * 所以分两头：他朝右时是脸那一头（`face`），朝左时是后脑勺那一头（`back`）。
   */
  readonly rise: { readonly face: number; readonly back: number };

  constructor(specs: readonly WearSpec[]) {
    this.items = specs.map((spec) => new WornItem(spec));
    const over = (from: number, to: number): number =>
      Math.max(0, ...specs.filter(({ at, origin, w }) => at.x - origin.x < to && at.x - origin.x + w > from).map(({ at, origin }) => origin.y - at.y - BODY_HEIGHT));
    this.rise = { face: over(CROWN_X + 6, CROWN_X + 30), back: over(CROWN_X - 30, CROWN_X - 6) };
  }

  step(dt: number, head: HeadFrame): void {
    for (const item of this.items) item.step(dt, head);
  }

  shiftX(dx: number): void {
    for (const item of this.items) item.shiftX(dx);
  }
}
