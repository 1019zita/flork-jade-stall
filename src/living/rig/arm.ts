import { angleOf, mix, rotate, smoothstep, sub, type Vec2 } from "../core/math";

/**
 * 手臂：上臂和前臂两段骨头，中间一个肘。
 *
 * 以前手臂和腿一样是一根定长软管（./limbs.ts）：弯曲均匀摊在整条线上，手离肩近了只能卷成半圆、再压短，
 * 弯向哪边是二选一，一帧就翻过去。人的手臂不是这样弯的：
 * - 弯的只有肘，骨头不会变短；
 * - 肘折到底也留着一个角，伸到头也不会绷成一根棍；
 * - 肘可以绕着“肩—手”这根轴转。画面是平的，转到一半时肘冲着镜头，看上去手臂短了一截——换边靠的就是这个，
 *   不是翻过去。
 *
 * 所以这里按三维的手臂算（x、y 是画面，z 朝着镜头），再投影回画面。
 */

/** 三维方向：x、y 是画面上的（世界坐标，y 向下），z 朝着镜头。 */
export interface Dir3 {
  x: number;
  y: number;
  z: number;
}

const dot3 = (a: Dir3, b: Dir3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross3 = (a: Dir3, b: Dir3): Dir3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });

/** `v` 去掉沿 `axis` 的那部分再归一：绕着轴的圆上最靠近 `v` 的方向。`v` 顺着轴时没有这样的方向，用 `fallback`。 */
function around(axis: Dir3, v: Dir3, fallback: Dir3): Dir3 {
  const along = dot3(v, axis);
  const p = { x: v.x - along * axis.x, y: v.y - along * axis.y, z: v.z - along * axis.z };
  const n = Math.hypot(p.x, p.y, p.z);
  return n > 1e-6 ? { x: p.x / n, y: p.y / n, z: p.z / n } : fallback;
}

// ---------------------------------------------------------------------------
// 骨头
// ---------------------------------------------------------------------------

/** 折到底时肩到手的距离（臂长的几成）：上臂和前臂夹着约 35°，人的肘也就能折到这样。 */
const FOLDED = 0.3;
/** 够远处的东西时最多拉长这么多（卡通的拉伸）。 */
const MAX_STRETCH = 1.06;
/** 伸到臂长的这个比例起，骨头跟着一点点变长：肘总留着一点弯，也不会在伸直的那一下“弹”一下。 */
const EASE_FROM = 0.9;
const STRAIGHTEST = 0.985;
/** 肘的圆角从离肘多远处开始（骨头长的几成）。 */
const ROUND = 0.62;
/** 采样几节：上臂的直段、圆角、前臂的直段。 */
const SEGMENTS = [2, 10, 2] as const;

/** 肩到手的距离是臂长的 `ratio` 倍时，骨头要伸长到几倍。 */
function stretchFor(ratio: number): number {
  if (ratio <= EASE_FROM) return 1;
  // EASE_FROM 处和“不伸长”相切，到 MAX_STRETCH 处正好还剩 STRAIGHTEST 那点弯。
  const t = (Math.min(ratio, MAX_STRETCH) - EASE_FROM) / (MAX_STRETCH - EASE_FROM);
  return 1 + (MAX_STRETCH / STRAIGHTEST - 1) * t * t;
}

/** “肩—手”那根轴：画面上的方向和距离、真实的长度（手离肩近时往镜头这边伸，比画面上看到的长）、三维方向。 */
interface Reach {
  dir: Vec2;
  /** 手的目标离肩多远（画面上）。 */
  wanted: number;
  /** 实际伸到多远（够不着就停在最远处）。 */
  d: number;
  reach: number;
  axis: Dir3;
}

function reachOf(shoulder: Vec2, hand: Vec2, length: number): Reach {
  const v = sub(hand, shoulder);
  const wanted = Math.hypot(v.x, v.y);
  const dir: Vec2 = wanted > 1e-6 ? { x: v.x / wanted, y: v.y / wanted } : { x: 0, y: 1 };
  const d = Math.min(wanted, length * MAX_STRETCH);
  // 手离肩近了：不把肘折死，而是手往镜头这边伸。两段在 2·fold 处光滑相接。
  const fold = length * FOLDED;
  const reach = d < 2 * fold ? fold + (d * d) / (4 * fold) : d;
  const flat = d / reach;
  return { dir, wanted, d, reach, axis: { x: dir.x * flat, y: dir.y * flat, z: Math.sqrt(Math.max(0, 1 - flat * flat)) } };
}

export interface ArmSolution {
  /** 从肩到手的采样点（世界坐标）：肘是圆的。 */
  points: Vec2[];
  /** 实际末端。够得着时与目标完全重合（道具接触由此保证）。 */
  end: Vec2;
  /** 前臂的朝向（弧度），手指据此朝向。 */
  endAngle: number;
  reached: boolean;
  /** 肘（两段骨头的交点；画出来的线在它里面一点转弯）。 */
  elbow: Vec2;
}

/**
 * 给定肩、手的目标、臂长和肘的朝向，解出整条手臂。肘落在绕着“肩—手”那根轴的圆上朝 `elbowDir` 的地方
 * （见 {@link naturalElbow}、{@link turnElbow}）。
 */
export function solveArm(shoulder: Vec2, target: Vec2, length: number, elbowDir: Dir3): ArmSolution {
  const { dir, wanted, d, reach, axis } = reachOf(shoulder, target, length);
  const reached = wanted <= length * MAX_STRETCH + 1e-6;
  const end = reached ? { x: target.x, y: target.y } : { x: shoulder.x + dir.x * d, y: shoulder.y + dir.y * d };
  const bone = (length * stretchFor(d / length)) / 2;
  const e = around(axis, elbowDir, { x: -dir.y, y: dir.x, z: 0 });
  const out = Math.sqrt(Math.max(0, bone * bone - (reach * reach) / 4));
  const elbow = { x: (shoulder.x + end.x) / 2 + e.x * out, y: (shoulder.y + end.y) / 2 + e.y * out };
  return { points: rounded(shoulder, elbow, end), end, endAngle: angleOf(sub(end, elbow)), reached, elbow };
}

/** 肩 → 肘 → 手，肘那里是一段抛物线圆角。 */
function rounded(shoulder: Vec2, elbow: Vec2, hand: Vec2): Vec2[] {
  const a = mix(elbow, shoulder, ROUND);
  const b = mix(elbow, hand, ROUND);
  const [n0, n1, n2] = SEGMENTS;
  const points: Vec2[] = [];
  for (let i = 0; i < n0; i += 1) points.push(mix(shoulder, a, i / n0));
  for (let i = 0; i <= n1; i += 1) {
    const t = i / n1;
    points.push(mix(mix(a, elbow, t), mix(elbow, b, t), t));
  }
  for (let i = 1; i <= n2; i += 1) points.push(i === n2 ? { ...hand } : mix(b, hand, i / n2));
  return points;
}

// ---------------------------------------------------------------------------
// 肘朝哪边
// ---------------------------------------------------------------------------

const DEG = Math.PI / 180;
/** 手垂在肩的正下方往外这么多度：再往外（自然下垂、伸向前、举起来）肘在里侧、下面；往里（叉腰、搭在肚子上、抱臂）肘朝外撑。 */
const HANG_SWITCH = 16 * DEG;
/** 手举过头顶再往里（越过头）这么多度：肘从朝外撑换成横在胸前。 */
const OVERHEAD_SWITCH = 232 * DEG;
/** 换边在多宽的角度里转完（一半）。 */
const SWITCH_WIDTH = 12 * DEG;
/** 手离肩很近（几乎冲着镜头）时，肘就是往下垂、略往外。 */
const NEAR: Dir3 = { x: 0.32, y: 0.947, z: 0 };

/**
 * 人的肘自然朝哪边。`hand` 是手相对肩膀的位置（x 往身体外侧、y 往下），返回同一个坐标系里的单位向量，垂直于手臂的轴。
 *
 * 只看手和肩，没有记忆：手绕着肩转一圈，肘跟着连续地转。换边只有两处，都从身前（冲着镜头）转过去。
 *
 * 两处都从身前换边，里头就必有一点是定不下来的（手在肩正下方、离肩 9 上下）：手从那儿擦过去时肘会一下转半圈，
 * 所以画出来的肘还要经过 {@link turnElbow} 限速。姿势别把手停在那一点上。
 */
export function naturalElbow(hand: Vec2, length: number): Dir3 {
  const { dir, d, axis } = reachOf({ x: 0, y: 0 }, hand, length);
  // 手的方向：正下方为 0，往外侧水平为 90°，正上方 180°，往里水平 270°。
  let a = Math.atan2(dir.x, dir.y);
  if (a < (HANG_SWITCH + OVERHEAD_SWITCH) / 2 - Math.PI) a += 2 * Math.PI;
  const under = smoothstep(-SWITCH_WIDTH, SWITCH_WIDTH, a - HANG_SWITCH) * (1 - smoothstep(-SWITCH_WIDTH, SWITCH_WIDTH, a - OVERHEAD_SWITCH));
  const swivel = (under - 0.5) * Math.PI;
  // 圆上的两个方向：画面里垂直于手臂的（手往外伸平时朝下），和冲着镜头的。
  const side = Math.sin(swivel);
  const front = Math.cos(swivel);
  const far = { x: -dir.y * side - dir.x * axis.z * front, y: dir.x * side - dir.y * axis.z * front, z: (d > 0 ? Math.hypot(axis.x, axis.y) : 1) * front };
  const near = around(axis, NEAR, far);
  const k = smoothstep(0.1, 0.4, d / length);
  return around(axis, { x: near.x + (far.x - near.x) * k, y: near.y + (far.y - near.y) * k, z: near.z + (far.z - near.z) * k }, far);
}

/** 世界坐标里的 {@link naturalElbow}。`outward` 是这只手臂的外侧在画面的哪边（±1，身体没转时），`rot` 是身体整个转了多少。 */
export function elbowDirection(shoulder: Vec2, hand: Vec2, length: number, outward: number, rot: number): Dir3 {
  const local = rotate(sub(hand, shoulder), -rot);
  const e = naturalElbow({ x: local.x * outward, y: local.y }, length);
  return { ...rotate({ x: e.x * outward, y: e.y }, rot), z: e.z };
}

/** 肘绕着“肩—手”的轴最快转多快（弧度每秒）：手飞快地绕过肩膀、动作突然换了，肘也是转过去的，不是跳过去的。 */
export const ELBOW_TURN = 16;

/** 肘的朝向 `dir` 绕着“肩—手”那根轴再转 `angle` 弧度。 */
export function twistElbow(dir: Dir3, shoulder: Vec2, hand: Vec2, length: number, angle: number): Dir3 {
  const { axis } = reachOf(shoulder, hand, length);
  const now = around(axis, dir, dir);
  const side = cross3(axis, now);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: now.x * c + side.x * s, y: now.y * c + side.y * s, z: now.z * c + side.z * s };
}

/** 肘从 `from` 到 `to` 要绕着“肩—手”那根轴转多少（弧度，见 {@link twistElbow}）。几乎正好相反时走身前（冲着镜头那边）。 */
export function elbowTwist(from: Dir3, to: Dir3, shoulder: Vec2, hand: Vec2, length: number): number {
  const { axis } = reachOf(shoulder, hand, length);
  const goal = around(axis, to, to);
  const now = around(axis, from, goal);
  const side = cross3(axis, now);
  const angle = Math.atan2(dot3(goal, side), dot3(goal, now));
  if (Math.abs(angle) > Math.PI - 0.35 && side.z * angle < 0) return angle - Math.sign(angle) * 2 * Math.PI;
  return angle;
}

/** 肘从 `from` 朝 `to` 转，最多转 `most` 弧度。 */
export function turnElbow(from: Dir3, to: Dir3, shoulder: Vec2, hand: Vec2, length: number, most: number): Dir3 {
  const angle = elbowTwist(from, to, shoulder, hand, length);
  if (Math.abs(angle) <= most) return twistElbow(to, shoulder, hand, length, 0);
  return twistElbow(from, shoulder, hand, length, Math.sign(angle) * most);
}
