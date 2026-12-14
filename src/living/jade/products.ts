/**
 * 成品的矢量形状（世界单位，中心为原点，y 向下）。
 *
 * 如果每个成品都是一张固定贴图，颜色就和切开的那块料对不上；
 * 这里成品只是“形状 + 工序状态”，颜色、种水、花纹都从切面那块料里取，所以 13 种料 × 15 种器型天然自洽。
 */
import type { Vec2 } from "../core/math";
import type { ProductKind } from "./catalog";
import { bounds, superellipse, type Polygon } from "./geometry";

export interface Bead {
  at: Vec2;
  r: number;
}

export interface ProductShape {
  kind: ProductKind;
  outer: Polygon;
  /** 外轮廓是否棱角分明（棱面料）。 */
  faceted: boolean;
  /** 通孔（镯芯、平安扣孔、玉璧孔）。 */
  holes: Polygon[];
  /** 雕刻线（折线）。 */
  carve: Vec2[][];
  /** 棱面线（抛光后的刻面分界）。 */
  facets: Vec2[][];
  /** 穿绳孔。 */
  bore: Bead | null;
  /** 绳子：从孔往上的终点。 */
  cordTo: Vec2 | null;
  /** 珠子（珠串、散珠）：每颗单独绘制。 */
  beads: Bead[];
  /** 珠串的穿绳（闭合椭圆）。 */
  strand: { rx: number; ry: number } | null;
  setting: "ring" | null;
  stand: boolean;
  /** 巧色：上下分色（白菜的绿叶白帮）。 */
  qiaose: boolean;
  /** 特征尺寸（高光比例）。 */
  size: number;
}

function base(kind: ProductKind, outer: Polygon, extra: Partial<ProductShape> = {}): ProductShape {
  const b = bounds(outer);
  return {
    kind,
    outer,
    faceted: false,
    holes: [],
    carve: [],
    facets: [],
    bore: null,
    cordTo: null,
    beads: [],
    strand: null,
    setting: null,
    stand: false,
    qiaose: false,
    size: Math.max(b.x1 - b.x0, b.y1 - b.y0),
    ...extra,
  };
}

const circle = (r: number, n = 32, at: Vec2 = { x: 0, y: 0 }): Polygon =>
  superellipse(r, r, 2, n).map((p) => ({ x: p.x + at.x, y: p.y + at.y }));
const ellipse = (rx: number, ry: number, at: Vec2 = { x: 0, y: 0 }, n = 36): Polygon =>
  superellipse(rx, ry, 2, n).map((p) => ({ x: p.x + at.x, y: p.y + at.y }));

function parametric(n: number, f: (t: number) => Vec2): Polygon {
  const out: Polygon = [];
  for (let i = 0; i < n; i += 1) out.push(f((i / n) * Math.PI * 2));
  return out;
}

function rotateAll(poly: Polygon, a: number): Polygon {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return poly.map((p) => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c }));
}

function roundedRect(w: number, h: number, r: number, perCorner = 5): Polygon {
  const out: Polygon = [];
  const corners = [
    { cx: w / 2 - r, cy: -h / 2 + r, a0: -Math.PI / 2 },
    { cx: w / 2 - r, cy: h / 2 - r, a0: 0 },
    { cx: -w / 2 + r, cy: h / 2 - r, a0: Math.PI / 2 },
    { cx: -w / 2 + r, cy: -h / 2 + r, a0: Math.PI },
  ];
  for (const c of corners) {
    for (let i = 0; i <= perCorner; i += 1) {
      const a = c.a0 + (i / perCorner) * (Math.PI / 2);
      out.push({ x: c.cx + Math.cos(a) * r, y: c.cy + Math.sin(a) * r });
    }
  }
  return out;
}

const SHAPES: Record<ProductKind, () => ProductShape> = {
  bangle_round: () => base("bangle_round", ellipse(9, 6.2), { holes: [ellipse(6.5, 4, { x: 0, y: -0.9 })] }),
  bangle_flat: () => base("bangle_flat", ellipse(9.4, 5.4), { holes: [ellipse(7.5, 3.7, { x: 0, y: -0.6 })] }),
  plaque: () =>
    base("plaque", roundedRect(9, 12.4, 1.8), {
      carve: [roundedRect(6.6, 9.4, 1.2).concat([roundedRect(6.6, 9.4, 1.2)[0]]).map((p) => ({ x: p.x, y: p.y + 0.8 }))],
      bore: { at: { x: 0, y: -4.7 }, r: 0.7 },
      cordTo: { x: 0, y: -11.5 },
    }),
  safety_buckle: () =>
    base("safety_buckle", circle(6.2, 40), {
      holes: [circle(2.1, 24)],
      cordTo: { x: 0, y: -11.5 },
      bore: { at: { x: 0, y: -2.1 }, r: 0 },
    }),
  waterdrop: () =>
    base(
      "waterdrop",
      parametric(40, (t) => ({ x: 4.6 * Math.sin(t) * ((1 - Math.cos(t)) / 2) ** 0.6, y: -6.4 * Math.cos(t) })),
      { bore: { at: { x: 0, y: -4.3 }, r: 0.55 }, cordTo: { x: 0, y: -11.5 } },
    ),
  leaf: () => {
    const tilt = -0.3;
    const outer = rotateAll(
      parametric(40, (t) => ({ x: 4.1 * Math.sin(t) * Math.abs(Math.sin(t)) ** 0.35, y: -6.9 * Math.cos(t) })),
      tilt,
    );
    const rib: Vec2[] = rotateAll([{ x: 0, y: -6.2 }, { x: 0.3, y: 0 }, { x: 0, y: 6.4 }], tilt);
    const veins: Vec2[][] = [-3.2, -0.4, 2.4].flatMap((y) => [
      rotateAll([{ x: 0.1, y }, { x: 2.6, y: y - 1.6 }], tilt),
      rotateAll([{ x: 0.1, y }, { x: -2.5, y: y - 1.5 }], tilt),
    ]);
    return base("leaf", outer, { carve: [rib, ...veins], bore: { at: rotateAll([{ x: 0, y: -4.6 }], tilt)[0], r: 0.5 }, cordTo: { x: -2, y: -11.5 } });
  },
  bean: () =>
    base(
      "bean",
      parametric(40, (t) => {
        const waist = 1 - 0.24 * (1 - Math.abs(Math.cos(t))) ** 2;
        return { x: 4.3 * Math.sin(t) * waist, y: -6.3 * Math.cos(t) };
      }),
      {
        carve: [
          [{ x: -2.6, y: -0.3 }, { x: 0, y: 0.5 }, { x: 2.6, y: -0.3 }],
          [{ x: 0, y: -5.8 }, { x: 1.6, y: -7.4 }, { x: 3.2, y: -7 }],
        ],
        bore: { at: { x: 0, y: -4.4 }, r: 0.55 },
        cordTo: { x: 0, y: -11.5 },
      },
    ),
  cabochon: () => base("cabochon", ellipse(6.2, 4.6)),
  ring: () => base("ring", ellipse(4.4, 3.4), { setting: "ring" }),
  beads_set: () => {
    const beads: Bead[] = [
      { at: { x: -4.6, y: 1.2 }, r: 2.3 },
      { at: { x: 0, y: 1.8 }, r: 2.3 },
      { at: { x: 4.6, y: 1.2 }, r: 2.3 },
      { at: { x: -2.3, y: -2.5 }, r: 2.3 },
      { at: { x: 2.3, y: -2.5 }, r: 2.3 },
    ];
    return base("beads_set", ellipse(7.2, 5), { beads });
  },
  bead_bracelet: () => {
    const beads: Bead[] = [];
    const n = 14;
    for (let i = 0; i < n; i += 1) {
      const t = (i / n) * Math.PI * 2;
      beads.push({ at: { x: Math.cos(t) * 8.4, y: Math.sin(t) * 5.4 }, r: 1.8 });
    }
    return base("bead_bracelet", ellipse(10.4, 7.4), { beads, strand: { rx: 8.4, ry: 5.4 } });
  },
  pixiu: () => {
    // 蹲坐的瑞兽：身体椭圆 + 头、耳、尾、足的局部隆起。
    const bumps = [
      { at: -2.45, w: 0.55, h: 0.5 }, // 头
      { at: -2.05, w: 0.12, h: 0.28 }, // 耳
      { at: -2.75, w: 0.12, h: 0.22 }, // 角
      { at: -0.35, w: 0.32, h: 0.34 }, // 尾
      { at: 1.15, w: 0.2, h: 0.16 }, // 后足
      { at: 2.15, w: 0.2, h: 0.16 }, // 前足
    ];
    const outer = parametric(64, (t) => {
      let k = 1;
      for (const b of bumps) {
        const d = Math.atan2(Math.sin(t - b.at), Math.cos(t - b.at));
        k += b.h * Math.exp(-(d * d) / (2 * b.w * b.w));
      }
      return { x: 6.4 * Math.cos(t) * k, y: 4.3 * Math.sin(t) * k + 0.6 };
    });
    return base("pixiu", outer, {
      carve: [
        [{ x: -6.2, y: -4.4 }, { x: -5.6, y: -4.8 }], // 眼
        [{ x: -8.2, y: -2.6 }, { x: -6.9, y: -2.2 }, { x: -6.2, y: -2.8 }], // 嘴
        [{ x: -3.4, y: -4.2 }, { x: -2.2, y: -3.2 }, { x: -2.8, y: -2.2 }], // 鬃卷
        [{ x: -1.4, y: -4.4 }, { x: -0.2, y: -3.4 }, { x: -0.8, y: -2.4 }],
        [{ x: 4.4, y: -3.2 }, { x: 5.8, y: -4.2 }, { x: 6.6, y: -3.4 }], // 尾卷
        [{ x: -3.4, y: 2.6 }, { x: 0.6, y: 3.4 }, { x: 3.8, y: 2.6 }], // 腿线
      ],
    });
  },
  cabbage: () => {
    const outer = parametric(64, (t) => {
      // 上半部分叶缘起伏，下半部分收窄成白帮。
      const top = Math.sin(t) < 0 ? 1 : 0;
      const ripple = top * 0.09 * Math.sin(t * 9);
      const narrow = 1 - 0.32 * Math.max(0, Math.sin(t)) ** 2;
      return { x: 5.4 * Math.cos(t) * narrow * (1 + ripple), y: 7 * Math.sin(t) * (1 + ripple * 0.6) };
    });
    return base("cabbage", outer, {
      qiaose: true,
      carve: [
        [{ x: 0, y: 6.2 }, { x: -0.2, y: 1 }, { x: -1.4, y: -4.2 }],
        [{ x: -2.6, y: 5.6 }, { x: -2.4, y: 1.2 }, { x: -3.8, y: -3 }],
        [{ x: 2.6, y: 5.6 }, { x: 2.2, y: 1.4 }, { x: 3.2, y: -3.4 }],
        [{ x: -0.6, y: -1.4 }, { x: 1.8, y: -3.4 }],
      ],
    });
  },
  display_disc: () =>
    base("display_disc", circle(7, 44), {
      holes: [circle(2.3, 24)],
      carve: [circle(4.6, 28).concat([circle(4.6, 28)[0]]), ...Array.from({ length: 10 }, (_, i) => {
        const a = (i / 10) * Math.PI * 2;
        const p = { x: Math.cos(a) * 5.8, y: Math.sin(a) * 5.8 };
        return [p, { x: p.x + 0.01, y: p.y }];
      })],
      stand: true,
    }),
  prism: () => {
    const outer = superellipse(6.6, 5, 2, 8, Math.PI / 8);
    const inner = superellipse(3.4, 2.4, 2, 8, Math.PI / 8).map((p) => ({ x: p.x, y: p.y - 0.6 }));
    const facets = outer.map((p, i) => [p, inner[i]]);
    facets.push(inner.concat([inner[0]]));
    return base("prism", outer, { faceted: true, facets });
  },
};

export function productShape(kind: ProductKind): ProductShape {
  return SHAPES[kind]();
}

/** 成品的底部（放在桌上/托盘上时的接触点 y）。 */
export function productBottom(shape: ProductShape): number {
  let y = bounds(shape.outer).y1;
  for (const b of shape.beads) y = Math.max(y, b.at.y + b.r);
  if (shape.stand) y += 3.2;
  if (shape.setting === "ring") y += 2.4;
  return y;
}
