import { angleOf, clamp, dot, lerp, mix, perp, sub, wrapAngle, type Vec2 } from "../core/math";

/** 软管（rubber hose）的解。腿用它；手臂是有肘的两段骨头，见 ./arm.ts。 */
export interface HoseSolution {
  /** 从根（髋）到末端（脚）的采样点，世界坐标。 */
  points: Vec2[];
  /** 实际末端。目标可达时与目标完全重合（脚踩在哪就是哪）。 */
  end: Vec2;
  /** 末端行进方向（弧度）。 */
  endAngle: number;
  /** 目标是否在可达范围内。 */
  reached: boolean;
  /** 圆弧总转角：0 = 伸直。 */
  arc: number;
}

/**
 * 最大弯曲：半圆。再弯就会卷成圈、看起来像打结，所以更近的目标改为压缩软管
 * （橡皮管卡通的挤压），而不是继续卷曲。
 */
const MAX_ARC = Math.PI;
const MIN_RATIO = Math.sin(MAX_ARC / 2) / (MAX_ARC / 2); // 2/π ≈ 0.637
/** 软管最多压缩到原长的这个比例。 */
const MIN_SQUASH = 0.45;

/**
 * 定长圆弧软管求解：给定根点、目标、长度和弯曲侧，返回长度恒定的圆弧。
 *
 * 腿短，一段圆弧就够像：没有折角，弧长等于肢体长度（不会忽长忽短），目标可达时末端严格等于目标。
 * 唯一例外：目标近到半圆都嫌长时，软管按需压缩而不是卷成圈。
 */
export function solveHose(
  root: Vec2,
  target: Vec2,
  length: number,
  bendSign: number,
  segments = 14,
  maxStretch = 1.06,
): HoseSolution {
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  const d0 = Math.hypot(dx, dy);
  const dir: Vec2 = d0 > 1e-6 ? { x: dx / d0, y: dy / d0 } : { x: 0, y: 1 };
  const points: Vec2[] = [];

  if (d0 >= length * 0.9995) {
    // 伸直：允许极少量卡通拉伸，超出则末端停在最远可达点。
    const reach = Math.min(d0, length * maxStretch);
    const end = { x: root.x + dir.x * reach, y: root.y + dir.y * reach };
    for (let i = 0; i <= segments; i += 1) points.push(mix(root, end, i / segments));
    return { points, end, endAngle: angleOf(dir), reached: d0 <= length * maxStretch + 1e-6, arc: 0 };
  }

  let ratio = d0 / length;
  let reached = true;
  let arcLength = length;
  if (ratio < MIN_RATIO) {
    // 比半圆还近：保持半圆形状，按需压缩长度，末端仍精确落在目标上；压到最短仍太近才算够不着。
    arcLength = Math.max(d0 / MIN_RATIO, length * MIN_SQUASH);
    reached = d0 >= arcLength * MIN_RATIO - 1e-9;
    ratio = MIN_RATIO;
  }
  const d = ratio * arcLength;

  // 解 sin(φ)/φ = ratio，φ 为半弧角。
  let phi = Math.min(Math.sqrt(6 * (1 - ratio)), 2.9);
  for (let it = 0; it < 16; it += 1) {
    const s = Math.sin(phi);
    const c = Math.cos(phi);
    const g = s / phi - ratio;
    if (Math.abs(g) < 1e-10) break;
    const dg = (c * phi - s) / (phi * phi);
    if (Math.abs(dg) < 1e-12) break;
    phi = clamp(phi - g / dg, 1e-5, Math.PI - 1e-4);
  }

  const theta = 2 * phi;
  const radius = arcLength / theta;
  const end = { x: root.x + dir.x * d, y: root.y + dir.y * d };
  const mid = mix(root, end, 0.5);
  const side = bendSign >= 0 ? 1 : -1;
  const bulge = { x: -dir.y * side, y: dir.x * side };
  const center = { x: mid.x - bulge.x * radius * Math.cos(phi), y: mid.y - bulge.y * radius * Math.cos(phi) };
  const a0 = angleOf(sub(root, center));
  const aMid = angleOf(bulge);
  const sweep = wrapAngle(aMid - a0) >= 0 ? 1 : -1;

  for (let i = 0; i <= segments; i += 1) {
    const a = a0 + sweep * theta * (i / segments);
    points.push({ x: center.x + Math.cos(a) * radius, y: center.y + Math.sin(a) * radius });
  }
  points[0] = { x: root.x, y: root.y };
  points[segments] = end;
  const aEnd = a0 + sweep * theta;
  const endAngle = Math.atan2(Math.cos(aEnd) * sweep, -Math.sin(aEnd) * sweep);
  return { points, end, endAngle, reached, arc: theta };
}

/**
 * 弯曲侧选择（带滞回）：让软管向 `preferred` 方向鼓起，只有明显偏向另一侧时才翻转，
 * 避免脚绕过髋部时弯曲方向来回跳。
 */
export function chooseBend(previous: number, root: Vec2, target: Vec2, preferred: Vec2): number {
  const dir = sub(target, root);
  const side = dot(perp(dir), preferred) / (Math.hypot(dir.x, dir.y) * Math.hypot(preferred.x, preferred.y) + 1e-9);
  if (previous === 0) return side >= 0 ? 1 : -1;
  if (previous > 0 && side < -0.3) return -1;
  if (previous < 0 && side > 0.3) return 1;
  return previous;
}

export type Segment = [Vec2, Vec2];

/**
 * Flork 的三指手：三根从手腕放射的短线。`grip` 0 张开 → 1 握紧，`spread` 额外张开（惊讶/挥手），
 * `point` 0 → 1 只竖着中间那根，另外两根蜷起来（“嘘”）。
 */
export function handProngs(end: Vec2, angle: number, grip: number, spread: number, scale: number, mirror: number, point = 0): Segment[] {
  const fan = lerp(0.72, 0.34, clamp(grip, 0, 1)) * (0.75 + 0.5 * clamp(spread, 0, 1.5));
  const shrink = lerp(1, 0.62, clamp(grip, 0, 1));
  const alone = clamp(point, 0, 1);
  const curled = lerp(1, 0.3, alone);
  // 母版手指长度约 6、6.4、4.1；外侧手指稍长。
  const prongs: Array<[number, number]> = [
    [-fan * mirror, 5.6 * curled],
    [0.08 * mirror, lerp(6.3, 8.2, alone)],
    [fan * 1.05 * mirror, 4.6 * curled],
  ];
  return prongs.map(([offset, len]) => {
    const a = angle + offset;
    const l = len * shrink * scale;
    return [end, { x: end.x + Math.cos(a) * l, y: end.y + Math.sin(a) * l }];
  });
}

/** 脚掌：一根短横线，指向面朝方向。 */
export function footStroke(end: Vec2, angle: number, len: number): Segment {
  return [end, { x: end.x + Math.cos(angle) * len, y: end.y + Math.sin(angle) * len }];
}
