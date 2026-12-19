import { clamp, lerp, mix, normalize, sampleCubic, sampleLine, smoothstep, sub, type Vec2 } from "../core/math";
import { BODY, BODY_HEIGHT, MOUTH, NECK_HEIGHT } from "./flork-model";

/** 身体形变参数（均为局部空间：+x 指向吻部一侧）。 */
export interface BodyShape {
  /** >0 压扁，<0 拉长。 */
  squash: number;
  /** 身体弯曲：头顶相对底边的总转角（弧度，+ 向吻部一侧）。 */
  lean: number;
  /** 头部额外转角（弧度），只作用在颈部以上的刚体头。 */
  headTilt: number;
  /** 0 闭嘴（一条线）→ 1 张嘴（头部轮廓上的 C 形缺口）。 */
  mouthOpen: number;
  /** 0 说话深度 → 1 大喊深度。 */
  mouthWide: number;
  /** -1 撇嘴 → +1 微笑。 */
  smile: number;
}

export const NEUTRAL_SHAPE: BodyShape = {
  squash: 0,
  lean: 0,
  headTilt: 0,
  mouthOpen: 0,
  mouthWide: 0,
  smile: 0,
};

const STEPS = 64;
/** 表格覆盖到头顶以上一点，用于手绘抖动和头顶标记。 */
const H_MAX = 1.25;
/** 头部承受的压扁比例：身体软，头更稳（用户在姿态修正轮确认过“身体弯、头稳定”）。 */
const HEAD_SQUASH_SHARE = 0.45;

/**
 * 袜子形身体的弯曲 + 压扁形变器。
 *
 * 脊柱是一条从底边向上的曲线：弯曲角沿高度平滑累积到颈部，颈部以上整体刚体转动；
 * 压扁量沿高度积分，所以头部比腰部压得少，且处处连续。每帧只需重建一张 64 格的表。
 */
export class BodyDeformer {
  private readonly theta = new Float64Array(STEPS + 1);
  private readonly cx = new Float64Array(STEPS + 1);
  private readonly cy = new Float64Array(STEPS + 1);
  private readonly sxTable = new Float64Array(STEPS + 1);
  private squash = 0;

  constructor(shape: BodyShape = NEUTRAL_SHAPE) {
    this.setup(shape);
  }

  setup(shape: BodyShape): void {
    this.squash = clamp(shape.squash, -0.45, 0.6);
    const lean = clamp(shape.lean, -1.2, 1.2);
    const tilt = clamp(shape.headTilt, -0.9, 0.9);
    const dh = H_MAX / STEPS;
    let x = 0;
    let y = 0;
    for (let i = 0; i <= STEPS; i += 1) {
      const h = i * dh;
      const theta = lean * smoothstep(0, NECK_HEIGHT, h) + tilt * smoothstep(NECK_HEIGHT - 0.12, NECK_HEIGHT + 0.02, h);
      const sy = this.syAt(h);
      this.theta[i] = theta;
      this.sxTable[i] = 1 / Math.sqrt(sy);
      this.cx[i] = x;
      this.cy[i] = y;
      // 中点法积分下一格的脊柱位置。
      const hm = h + dh / 2;
      const thetaM = lean * smoothstep(0, NECK_HEIGHT, hm) + tilt * smoothstep(NECK_HEIGHT - 0.12, NECK_HEIGHT + 0.02, hm);
      const step = BODY_HEIGHT * this.syAt(hm) * dh;
      x += Math.sin(thetaM) * step;
      y -= Math.cos(thetaM) * step;
    }
  }

  private syAt(h: number): number {
    const share = 1 - (1 - HEAD_SQUASH_SHARE) * smoothstep(NECK_HEIGHT - 0.15, NECK_HEIGHT + 0.05, h);
    return 1 - this.squash * share;
  }

  /** 把母版静止坐标映射到形变后的局部坐标。 */
  map(p: Vec2): Vec2 {
    const h = -p.y / BODY_HEIGHT;
    if (h <= 0) {
      // 底边以下（髋部）只受压扁影响，不弯曲。
      return { x: p.x * this.sxTable[0], y: p.y * (1 - this.squash) };
    }
    const f = Math.min(h, H_MAX) / (H_MAX / STEPS);
    const i = Math.min(Math.floor(f), STEPS - 1);
    const t = f - i;
    const theta = lerp(this.theta[i], this.theta[i + 1], t);
    const sx = lerp(this.sxTable[i], this.sxTable[i + 1], t);
    let cx = lerp(this.cx[i], this.cx[i + 1], t);
    let cy = lerp(this.cy[i], this.cy[i + 1], t);
    if (h > H_MAX) {
      // 表外按头部刚体外推。
      const extra = (h - H_MAX) * BODY_HEIGHT * this.syAt(H_MAX);
      cx += Math.sin(theta) * extra;
      cy -= Math.cos(theta) * extra;
    }
    const ox = p.x * sx;
    return { x: cx + Math.cos(theta) * ox, y: cy + Math.sin(theta) * ox };
  }

  /** 某个静止点所在高度的局部转角（眼睛、手绘标记随头转动时使用）。 */
  angleAt(p: Vec2): number {
    const h = clamp(-p.y / BODY_HEIGHT, 0, H_MAX);
    const f = h / (H_MAX / STEPS);
    const i = Math.min(Math.floor(f), STEPS - 1);
    return lerp(this.theta[i], this.theta[i + 1], f - i);
  }
}

// ---------------------------------------------------------------------------
// 嘴：头部轮廓上的缺口（Mouth = Head Opening）
// ---------------------------------------------------------------------------

/** 嘴坐标系原点：母版下巴点。x 轴指向头内（嘴角方向），y 轴向下。 */
const MOUTH_ORIGIN = BODY.P6;
const MOUTH_U = normalize(sub(MOUTH.corner, BODY.P6));
const MOUTH_W: Vec2 = { x: MOUTH_U.y, y: -MOUTH_U.x };
const MOUTH_LEN = Math.hypot(MOUTH.corner.x - BODY.P6.x, MOUTH.corner.y - BODY.P6.y);

const toBody = (m: Vec2): Vec2 => ({
  x: MOUTH_ORIGIN.x + MOUTH_U.x * m.x + MOUTH_W.x * m.y,
  y: MOUTH_ORIGIN.y + MOUTH_U.y * m.x + MOUTH_W.y * m.y,
});

export interface MouthCurves {
  /** 上颚：下巴点 → 嘴角。 */
  roof: [Vec2, Vec2, Vec2, Vec2];
  /** 下颚：嘴角 → 下唇前端。 */
  floor: [Vec2, Vec2, Vec2, Vec2];
}

/**
 * 张嘴量连续地把“嘴线”变成“C 形缺口”：
 * 闭嘴时上下两条曲线完全重合（零面积尖刺 = 一条线），张开时下颚下落、嘴角变圆。
 * 因为嘴就是轮廓本身，嘴永远不可能浮在脸外——母版规则“嘴 = 头部开口”由构造保证。
 */
export function mouthCurves(open: number, wide: number, smile: number): MouthCurves {
  const o = clamp(open, 0, 1.25);
  const w = clamp(wide, 0, 1);
  const s = clamp(smile, -1.2, 1.2);
  const k = smoothstep(0, 0.55, o);

  // 闭嘴构型：一条从下巴伸入头内的线，微笑时末端上扬、中段微沉。
  const m0: Vec2 = { x: MOUTH_LEN, y: -s * 2.4 };
  const a0: Vec2 = { x: MOUTH_LEN * 0.34, y: s * 0.9 };
  const b0: Vec2 = { x: MOUTH_LEN * 0.7, y: s * 0.55 };

  // 张嘴构型：C 形缺口。
  const depth = lerp(17, 31, w);
  const gap = o * (8 + 8 * w);
  const lift = o * 1.4;
  const mo: Vec2 = { x: depth, y: gap * 0.38 - lift * 0.5 - s * 1.6 };
  const round = Math.min(gap * 0.5 + 1.2, depth * 0.45);
  const ar: Vec2 = { x: depth * 0.32, y: -lift - gap * 0.08 };
  const br: Vec2 = { x: depth + round * 0.05, y: mo.y - round };
  const bf: Vec2 = { x: depth + round * 0.05, y: mo.y + round };
  const af: Vec2 = { x: depth * 0.42, y: gap * 1.28 + 0.6 * o };
  const jaw: Vec2 = { x: -o * 1.6, y: gap };

  const corner = mix(m0, mo, k);
  return {
    roof: [toBody({ x: 0, y: 0 }), toBody(mix(a0, ar, k)), toBody(mix(b0, br, k)), toBody(corner)],
    floor: [toBody(corner), toBody(mix(b0, bf, k)), toBody(mix(a0, af, k)), toBody(jaw)],
  };
}

export interface BodyContour {
  /** 形变后的闭合轮廓（局部坐标，不重复首点）。 */
  points: Vec2[];
  /** 每个点在形变前的母版坐标：手绘抖动按它取噪声，重合点抖动一致，闭嘴线不会裂开。 */
  rest: Vec2[];
  /** 嘴角点下标。 */
  cornerIndex: number;
  /** 上下唇在闭合轮廓中的起止位置。 */
  lipStart: number;
  lipEnd: number;
  /** 下唇前端（形变后）。 */
  jaw: Vec2;
  /** 上唇前端（形变后）。 */
  upperLip: Vec2;
}

/** 生成整条身体轮廓（含嘴缺口）。 */
export function buildBodyContour(deformer: BodyDeformer, shape: BodyShape): BodyContour {
  const rest: Vec2[] = [BODY.P0];
  sampleCubic(BODY.P0, BODY.c01a, BODY.c01b, BODY.P1, 14, rest);
  sampleCubic(BODY.P1, BODY.c12a, BODY.c12b, BODY.P2, 10, rest);
  sampleCubic(BODY.P2, BODY.c23a, BODY.c23b, BODY.P3, 12, rest);
  sampleCubic(BODY.P3, BODY.c34a, BODY.c34b, BODY.P4, 6, rest);
  sampleCubic(BODY.P4, BODY.c45a, BODY.c45b, BODY.P5, 6, rest);
  const lipStart = rest.length - 1;
  sampleLine(BODY.P5, BODY.P6, 3, rest);

  const mouth = mouthCurves(shape.mouthOpen, shape.mouthWide, shape.smile);
  sampleCubic(mouth.roof[0], mouth.roof[1], mouth.roof[2], mouth.roof[3], 14, rest);
  const cornerIndex = rest.length - 1;
  sampleCubic(mouth.floor[0], mouth.floor[1], mouth.floor[2], mouth.floor[3], 14, rest);
  const jawRest = mouth.floor[3];
  const lipEnd = rest.length - 1;
  sampleLine(jawRest, BODY.P7, 16, rest);
  sampleLine(BODY.P7, BODY.P0, 12, rest);
  rest.pop(); // 闭合路径不重复首点。

  const points = rest.map((p) => deformer.map(p));
  return {
    points,
    rest,
    cornerIndex,
    lipStart,
    lipEnd,
    jaw: points[lipEnd],
    upperLip: points[lipStart],
  };
}
