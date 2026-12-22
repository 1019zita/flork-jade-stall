/**
 * 玉料工件：原石、切开后的半块/薄片、成品坯、碎屑。
 *
 * 工件继承 `Prop`：拿在手里时同样“握点 = 手的末端”，与工具共用一套持握/放置逻辑。
 * 所有贴图都在同一个归一化材质空间 (u, v) ∈ [-1.15, 1.15]² 里栅格化一次；
 * 每个工件只记录一个“材质空间 → 工件局部坐标”的仿射映射，所以切开、开窗、取料加工都不需要重新画图。
 */
import { Dyn1, SPRING } from "../core/dynamics";
import { distanceToPolyline, pointInPolygon, wrapAngle, type Vec2 } from "../core/math";
import { boxOf, Prop, type Box } from "../scene/props";
import type { ProductKind } from "./catalog";
import { bounds, centroid, splitPolygon, type Polygon } from "./geometry";
import type { JadeStone } from "./material";
import { productBottom, productShape, type ProductShape } from "./products";

export type PieceForm = "raw" | "part" | "product" | "chip";

/** 画布仿射变换：局部 = (a·u + c·v + e, b·u + d·v + f)。 */
export interface Affine {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export interface GroundWindow {
  /** 中心（工件局部坐标）。 */
  at: Vec2;
  /** 最终半径（世界单位）。 */
  radius: number;
  /** 磨开程度 0–1。 */
  open: number;
  /** 磨进去的深度（相对半径）：越深雾越薄、越接近内部真实颜色。 */
  depth: number;
  seed: number;
}

export interface CutFace {
  /** 切口中点（局部）。 */
  mid: Vec2;
  /** 切口方向（单位向量，朝下）。 */
  e: Vec2;
  /** 切面外法向（指离本体）。 */
  n: Vec2;
  halfLen: number;
  halfDepth: number;
  /** 切面轮廓（归一化：u 沿 n、v 沿 e）。 */
  outline: Polygon;
  /** 两半的切面互为镜像。 */
  mirror: boolean;
}

export interface Mark {
  /** 折线（工件局部坐标；`onFace` 时为切面归一化坐标）。 */
  points: Vec2[];
  progress: number;
  onFace: boolean;
}

export interface ProductState {
  kind: ProductKind;
  shape: ProductShape;
  /** 刚切出来的毛坯：哑光、边缘粗糙。 */
  frosted: number;
  carve: number;
  drilled: number;
  cord: number;
  setting: number;
  stand: number;
}

/** 放在哪件道具上、放在它图像上的哪一点。 */
export interface Seat {
  on: Prop;
  at: Vec2;
}

let pieceCounter = 0;

export class JadePiece extends Prop {
  readonly stone: JadeStone;
  form: PieceForm;
  outline: Polygon;
  /** 硬顶点（切口端点、棱角）。 */
  hard: boolean[];
  /** 外皮 / 成品材质的映射：归一化材质坐标 → 局部坐标。 */
  surface: Affine;
  windows: GroundWindow[] = [];
  face: CutFace | null = null;
  /** 0 = 外皮朝观众，1 = 切面朝观众。 */
  readonly turn = new Dyn1(SPRING.propTurn, 0);
  turnGoal = 0;
  /** 喷水后的湿润光泽。 */
  readonly wet = new Dyn1({ f: 0.35, z: 1, r: 0 }, 0);
  wetGoal = 0;
  /** 抛光程度。 */
  polish = 0;
  marks: Mark[] = [];
  /**
   * 切面上已经取走的料（切面归一化坐标，与 `onFace` 画线同一坐标系）：
   * 成品从哪儿取下来，原料上就留下那个形状的洞——不会出现“镯子取走了、原料还是完整一块”。
   */
  holes: Polygon[] = [];
  /** 正在切：切线从 a 推向 b。 */
  cutting: { a: Vec2; b: Vec2; progress: number } | null = null;
  product: ProductState | null = null;
  /** 正在被磨的点（局部），用于火花与粉尘。 */
  grinding: Vec2 | null = null;
  /** 显示背面皮壳（翻面看石）。 */
  back = false;
  /** 已有的切口直线（局部坐标）：切口上的顶点画成硬角。 */
  cuts: Array<{ a: Vec2; n: Vec2 }> = [];
  /** 翻面动画的水平压缩（1 = 正常；穿过 0 时换面）。 */
  squeeze = 1;
  /**
   * 放在别的道具上（切石机托槽、展示托盘、还嵌在料里的成品）：被它带着动（见 {@link ride}），画在它之后。
   * `at` 为那个道具上的图像坐标。换座位就换一个新对象（不原地改），被带着走的记录据此重来。
   */
  seated: Seat | null = null;
  /** 上一步被带着走时的座位：哪一个座位、座位的世界坐标、底下那件的倾斜（算这一步被带着挪了多少）。 */
  private rode: { seated: Seat; at: Vec2; tilt: number } | null = null;
  /** 举起来对着光看（透光）。 */
  backlit = false;
  /** 去皮进度：切面上的皮壳一圈逐渐磨掉。 */
  decrust = 0;

  constructor(stone: JadeStone, form: PieceForm, outline: Polygon, surface: Affine, rest: Vec2, hard?: boolean[]) {
    pieceCounter += 1;
    const b = bounds(outline);
    const c = centroid(outline);
    super({
      id: `jade-${pieceCounter}`,
      scale: 1,
      grip: { x: 0, y: 0 },
      axis: 0,
      home: rest,
      homeAngle: 0,
      holdAim: 0,
      points: { center: c, top: { x: c.x, y: b.y0 }, handle2: { x: b.x0 + 1.5, y: c.y }, base: { x: 0, y: 0 } },
    });
    this.stone = stone;
    this.form = form;
    this.outline = outline;
    this.hard = hard ?? outline.map(() => stone.shape.angular);
    this.surface = surface;
  }

  /** 买进的原石：握点在底部中心。 */
  static raw(stone: JadeStone, rest: Vec2): JadePiece {
    const { width: w, height: h } = stone.shape;
    return new JadePiece(stone, "raw", stone.shape.outline.map((p) => ({ ...p })), { a: w / 2, b: 0, c: 0, d: h / 2, e: 0, f: -h / 2 }, rest);
  }

  /** 自己放着或拿在手里时每步更新：不再被谁带着走。 */
  override update(dt: number, hand: Vec2 | null, facing: number): void {
    this.rode = null;
    this.restTilt = 0;
    this.advance(dt, hand, facing);
  }

  /**
   * 放在别的道具上（`seated`、没被拿着）时代替 {@link update}，要在底下那件这一步动完之后调用：
   * 底下那件挪了多少、转了多少，这件就原样跟着（刚体，托盘举得再快也不落后）；
   * 刚放上去还没落稳、换了座位的那点偏差照常由弹簧收回。
   */
  ride(dt: number): void {
    const seated = this.seated;
    if (!seated) {
      this.update(dt, null, 0);
      return;
    }
    const at = seated.on.toWorld(seated.at);
    const tilt = seated.on.tilt;
    if (this.rode?.seated === seated) this.carry(this.rode.at, at, wrapAngle(tilt - this.rode.tilt));
    this.rode = { seated, at, tilt };
    this.restTilt = tilt;
    this.rest = this.restFor(at, (this.fx >= 0 ? this.restAngle : -this.restAngle) + tilt);
    this.advance(dt, null, 0);
  }

  private advance(dt: number, hand: Vec2 | null, facing: number): void {
    super.update(dt, hand, facing);
    this.turn.step(dt, this.turnGoal);
    this.wet.step(dt, this.wetGoal);
  }

  get size(): { w: number; h: number } {
    const b = bounds(this.outline);
    return { w: b.x1 - b.x0, h: b.y1 - b.y0 };
  }

  /** 局部点 → 石头归一化材质坐标（外皮映射的逆）。 */
  toMaterial(local: Vec2): Vec2 {
    const m = this.surface;
    const det = m.a * m.d - m.b * m.c;
    const x = local.x - m.e;
    const y = local.y - m.f;
    return { x: (m.d * x - m.c * y) / det, y: (-m.b * x + m.a * y) / det };
  }

  /** 世界 → 局部。 */
  toLocal(world: Vec2): Vec2 {
    return this.toImage(world);
  }

  override worldBox(): Box {
    return boxOf(this.outline.map((p) => this.toWorld(p)));
  }

  hit(world: Vec2, pad: number): boolean {
    if (this.gone) return false;
    const p = this.toLocal(world);
    return pointInPolygon(p, this.outline) || distanceToPolyline(p, this.outline, true) < pad;
  }

  /** 开一个窗（初始未磨开）。 */
  addWindow(at: Vec2, radius: number, seed: number): GroundWindow {
    const w: GroundWindow = { at, radius, open: 0, depth: 0.04, seed };
    this.windows.push(w);
    return w;
  }

  /**
   * 沿直线（过局部点 `a`、法向 `n`）切成两块。返回 [n 一侧, 另一侧]。
   * 两块的轮廓来自同一次裁剪，材质映射来自同一块料：切面两侧严丝合缝、颜色互为镜像。
   */
  split(a: Vec2, n: Vec2): [JadePiece, JadePiece] {
    const parts = splitPolygon(this.outline, a, n);
    const cut = parts.cut ?? [a, a];
    const make = (poly: Polygon, normal: Vec2, mirror: boolean): JadePiece => {
      const b = bounds(poly);
      // 新握点：这一块的底部中心（放在桌上时它着地）。
      const grip = { x: (b.x0 + b.x1) / 2, y: b.y1 };
      const local = poly.map((p) => ({ x: p.x - grip.x, y: p.y - grip.y }));
      const lines = [...this.cuts, { a, n }];
      const onCut = (p: Vec2): boolean => lines.some((l) => Math.abs((p.x - l.a.x) * l.n.x + (p.y - l.a.y) * l.n.y) < 1e-4);
      const hard = poly.map((p) => onCut(p) || this.stone.shape.angular);
      const surface = { ...this.surface, e: this.surface.e - grip.x, f: this.surface.f - grip.y };
      const world = this.toWorld(grip);
      const piece = new JadePiece(this.stone, "part", local, surface, world, hard);
      piece.teleport(world, this.angle);
      piece.fx = this.fx;
      piece.back = this.back;
      piece.polish = this.polish;
      piece.cuts = lines.map((l) => ({ a: { x: l.a.x - grip.x, y: l.a.y - grip.y }, n: l.n }));
      for (const w of this.windows) {
        const at = { x: w.at.x - grip.x, y: w.at.y - grip.y };
        if (pointInPolygon(at, local)) piece.windows.push({ ...w, at });
      }
      const e0 = cut[0].y <= cut[1].y ? cut[0] : cut[1];
      const e1 = e0 === cut[0] ? cut[1] : cut[0];
      const len = Math.hypot(e1.x - e0.x, e1.y - e0.y) || 1;
      const e = { x: (e1.x - e0.x) / len, y: (e1.y - e0.y) / len };
      const mid = { x: (e0.x + e1.x) / 2 - grip.x, y: (e0.y + e1.y) / 2 - grip.y };
      const { width: w, height: h } = this.stone.shape;
      piece.face = {
        mid,
        e,
        n: normal,
        halfLen: len / 2,
        halfDepth: Math.min(w * 0.42, Math.max(len * 0.55, h * 0.45)),
        outline: this.stone.shape.outline.map((p) => ({ x: p.x / (w / 2), y: (p.y + h / 2) / (h / 2) })),
        mirror,
      };
      return piece;
    };
    const front = make(parts.front, { x: -n.x, y: -n.y }, false);
    const back = make(parts.back, { x: n.x, y: n.y }, true);
    return [front, back];
  }

  /** 切面归一化坐标 → 局部坐标（切面完全转向观众时）。 */
  faceLocal(p: Vec2): Vec2 {
    const f = this.face;
    if (!f) return { ...p };
    const mir = f.mirror ? -1 : 1;
    return {
      x: f.mid.x + f.n.x * p.x * f.halfDepth * mir + f.e.x * p.y * f.halfLen,
      y: f.mid.y + f.n.y * p.x * f.halfDepth * mir + f.e.y * p.y * f.halfLen,
    };
  }

  /** 切面转正后 u 轴在画面上朝右（+1）还是朝左（-1）。 */
  faceHandedness(): number {
    const f = this.face;
    if (!f) return 1;
    return Math.sign(f.n.x * (f.mirror ? -1 : 1)) || 1;
  }

  /** 切面在完全转正时的局部轮廓（用于取料定位、点击）。 */
  faceOutline(): Polygon | null {
    const f = this.face;
    if (!f) return null;
    const mir = f.mirror ? -1 : 1;
    return f.outline.map((p) => ({
      x: f.mid.x + f.n.x * p.x * f.halfDepth * mir + f.e.x * p.y * f.halfLen,
      y: f.mid.y + f.n.y * p.x * f.halfDepth * mir + f.e.y * p.y * f.halfLen,
    }));
  }

  /**
   * 从切面取料，变成成品坯：成品的颜色取自切面那块料的对应区域。
   * `center` 为切面归一化坐标中的取料中心，`span` 为成品半径对应的归一化跨度。
   */
  carveProduct(kind: ProductKind, center: Vec2 = { x: 0, y: 0 }, spanOverride?: number): JadePiece {
    const shape = productShape(kind);
    const bottom = productBottom(shape);
    const half = shape.size / 2;
    // 成品在切面上占的范围 ↔ 归一化材质跨度：成品颜色就是它在切面上那一块的颜色。
    const f = this.face;
    const span = spanOverride ?? (f ? half / ((f.halfDepth + f.halfLen) / 2) : 0.6);
    const k = half / span; // 世界单位 / 归一化单位
    // 与切面同一手性：切面上 u 朝哪边，成品上的颜色就朝哪边（不会左右颠倒）。
    const sx = this.faceHandedness();
    const outline = shape.outer.map((p) => ({ x: p.x, y: p.y - bottom }));
    const surface: Affine = { a: k * sx, b: 0, c: 0, d: k, e: -center.x * k * sx, f: -center.y * k - bottom };
    const centerWorld = this.toWorld(f ? this.faceLocal(center) : { x: 0, y: 0 });
    const world = { x: centerWorld.x, y: centerWorld.y + bottom };
    const piece = new JadePiece(this.stone, "product", outline, surface, world, outline.map(() => shape.faceted));
    piece.teleport(world, 0);
    piece.fx = 1;
    piece.product = { kind, shape, frosted: 1, carve: 0, drilled: 0, cord: 0, setting: 0, stand: 0 };
    piece.spec.points.center = { x: 0, y: -bottom };
    piece.spec.points.top = { x: 0, y: bounds(outline).y0 };
    return piece;
  }

  /** 碎屑：一小片带皮的边角料。 */
  static chip(stone: JadeStone, at: Vec2, size: number, seed: number): JadePiece {
    const n = 6;
    const outline: Polygon = [];
    for (let i = 0; i < n; i += 1) {
      const t = (i / n) * Math.PI * 2 + seed;
      const r = size * (0.65 + 0.35 * Math.abs(Math.sin(seed * 7.1 + i * 2.3)));
      outline.push({ x: Math.cos(t) * r, y: Math.sin(t) * r * 0.75 - size * 0.7 });
    }
    const u = Math.sin(seed * 3.7) * 0.6;
    const v = Math.cos(seed * 5.3) * 0.6;
    const piece = new JadePiece(stone, "chip", outline, { a: size * 2.5, b: 0, c: 0, d: size * 2.5, e: -u * size * 2.5, f: -v * size * 2.5 - size * 0.7 }, at, outline.map(() => true));
    piece.teleport(at, 0);
    return piece;
  }
}
