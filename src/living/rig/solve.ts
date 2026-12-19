import { clamp01, emptyBounds, extendBounds, mix, pointInPolygon, type Bounds, type Vec2 } from "../core/math";
import { BodyDeformer, buildBodyContour } from "./body";
import { ARMS, BODY_HEIGHT, EYES, LEGS, SIDES, type Side } from "./flork-model";
import { footStroke, handProngs, solveHose, type Segment } from "./limbs";
import type { Pose } from "./pose";

export interface Stroke {
  points: Vec2[];
  width: number;
}

export interface LimbGeometry {
  /** 肢体中心线（世界坐标）。 */
  points: Vec2[];
  root: Vec2;
  end: Vec2;
  endAngle: number;
  reached: boolean;
  /** 手指或脚掌线段。 */
  tips: Segment[];
  /** 肢体是否压在身体前面（手伸到胸前、抱臂、托腮时为真）。 */
  front: boolean;
}

export interface HeadFrame {
  /** 头部中心（世界）。 */
  center: Vec2;
  /** 头顶（世界）。 */
  top: Vec2;
  /** 嘴前端（下唇，世界）。 */
  mouth: Vec2;
  /** 形变后的上唇，与下唇一起确定嘴的实际开口。 */
  upperLip: Vec2;
  lipStart: number;
  lipEnd: number;
  /** 吻部前端（世界）。 */
  snout: Vec2;
  /** 头部局部 → 世界：x 轴方向角。 */
  angle: number;
  /** ±1：局部 x 轴是否被镜像。 */
  mirror: number;
  scale: number;
}

/** `solveCharacter` 的输出：一帧完整、可直接绘制与命中测试的几何。 */
export interface CharacterGeometry {
  /** 身体闭合轮廓（世界坐标，含嘴缺口）。 */
  contour: Vec2[];
  /** 轮廓点的母版静止坐标（手绘抖动的噪声种子）。 */
  contourRest: Vec2[];
  eyes: Stroke[];
  lids: Stroke[];
  arms: Record<Side, LimbGeometry>;
  legs: Record<Side, LimbGeometry>;
  head: HeadFrame;
  shoulders: Record<Side, Vec2>;
  hips: Record<Side, Vec2>;
  bounds: Bounds;
  /** 母版线宽乘以缩放后的世界线宽。 */
  lineWidth: number;
}

const EYE_DOT_HALF = 0.22;
const EYE_LINE_HALF = 2.3;
const HEAD_CENTER_REST: Vec2 = { x: 10, y: -58 };
const HEAD_TOP_REST: Vec2 = { x: 9, y: -BODY_HEIGHT };
const SNOUT_REST: Vec2 = { x: 31.7, y: -61 };
const BRACED_SHOULDERS = { L: { x: -26, y: -30 }, R: { x: 12, y: -30 } };

const sign = (v: number): number => (v >= 0 ? 1 : -1);

/**
 * 纯函数：姿态向量 → 世界几何。没有任何隐藏状态，同一姿态永远得到同一几何，
 * 因此可以在测试里对成千上万个随机姿态检查不变量（手与道具接触、肢长守恒、嘴在头上……）。
 */
export function solveCharacter(pose: Pose, deformer = new BodyDeformer()): CharacterGeometry {
  const mirror = sign(pose.facing);
  const fx = Math.abs(pose.facing) < 0.08 ? 0.08 * mirror : pose.facing;
  const s = pose.scale;
  const cosR = Math.cos(pose.rot);
  const sinR = Math.sin(pose.rot);

  const toWorld = (p: Vec2): Vec2 => {
    const x = p.x * fx * s;
    const y = p.y * s;
    return { x: pose.root.x + x * cosR - y * sinR, y: pose.root.y + x * sinR + y * cosR };
  };
  /** 局部角度 → 世界角度（考虑镜像与整体旋转）。 */
  const angleToWorld = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a) * mirror) + pose.rot;

  deformer.setup({
    squash: pose.squash,
    lean: pose.lean * mirror,
    headTilt: pose.headTilt * mirror,
    mouthOpen: pose.mouthOpen,
    mouthWide: pose.mouthWide,
    smile: pose.smile,
  });

  const body = buildBodyContour(deformer, pose);
  const contour = body.points.map(toWorld);
  const bounds = emptyBounds();
  for (const p of contour) extendBounds(bounds, p);

  // --- 眼睛：随头转动的三点短线；圆点、闭眼线、^、> < 都是同一组参数的连续取值。
  const headAngle = deformer.angleAt(EYES.near);
  const lookLocal = { x: pose.lookX * mirror * 2.4, y: pose.lookY * 1.9 };
  const eyes: Stroke[] = [];
  const lids: Stroke[] = [];
  const open = Math.max(0, Math.min(1.2, pose.eyeOpen));
  const half = EYE_DOT_HALF * pose.eyeSize + (EYE_LINE_HALF - EYE_DOT_HALF * pose.eyeSize) * (1 - Math.min(open, 1));
  const width = (1.45 + (3.15 * pose.eyeSize - 1.45) * Math.min(open, 1)) * s;
  const midOffset = -pose.eyeCurve * 1.9 * (1 - Math.min(open, 1));
  ([EYES.far, EYES.near] as const).forEach((rest, index) => {
    const slant = (index === 0 ? 1 : -1) * pose.eyeSlant + headAngle;
    const center = deformer.map({ x: rest.x + lookLocal.x, y: rest.y + lookLocal.y });
    const cos = Math.cos(slant);
    const sin = Math.sin(slant);
    const local = (u: number, v: number): Vec2 => ({ x: center.x + u * cos - v * sin, y: center.y + u * sin + v * cos });
    eyes.push({ points: [local(-half, 0), local(0, midOffset), local(half, 0)].map(toWorld), width });
    if (pose.lid > 0.04) {
      const lidSlant = (index === 0 ? 1 : -1) * pose.lidSlant + headAngle;
      const lc = Math.cos(lidSlant);
      const ls = Math.sin(lidSlant);
      const lift = -2.1 + (1 - pose.lid) * -1.4;
      const lidHalf = 2.7 * Math.min(1, pose.lid * 1.6);
      const lidPoint = (u: number): Vec2 =>
        toWorld({ x: center.x + u * lc - lift * ls, y: center.y + u * ls + lift * lc });
      lids.push({ points: [lidPoint(-lidHalf), lidPoint(lidHalf)], width: 1.3 * s });
    }
  });

  // --- 四肢：肩/髋锚点随身体形变移动，末端由软管求解器精确到达。
  const shoulders = {} as Record<Side, Vec2>;
  const hips = {} as Record<Side, Vec2>;
  const arms = {} as Record<Side, LimbGeometry>;
  const legs = {} as Record<Side, LimbGeometry>;
  for (const side of SIDES) {
    const anchor = pose.brace > 0.001
      ? mix(ARMS[side].shoulder, BRACED_SHOULDERS[side], clamp01(pose.brace))
      : ARMS[side].shoulder;
    const shoulder = toWorld(deformer.map(anchor));
    shoulders[side] = shoulder;
    const arm = solveHose(shoulder, pose.hands[side], ARMS[side].length * s, pose.armBend[side]);
    let inside = 0;
    for (let i = 3; i < arm.points.length; i += 1) if (pointInPolygon(arm.points[i], contour)) inside += 1;
    arms[side] = {
      points: arm.points,
      root: shoulder,
      end: arm.end,
      endAngle: arm.endAngle,
      reached: arm.reached,
      tips: handProngs(arm.end, arm.endAngle, pose.grip[side], pose.spread[side], s, mirror),
      front: inside >= 3,
    };

    const hip = toWorld(deformer.map(LEGS[side].hip));
    hips[side] = hip;
    const leg = solveHose(hip, pose.feet[side], LEGS[side].length * s, pose.legBend[side], 10, 1.02);
    legs[side] = {
      points: leg.points,
      root: hip,
      end: leg.end,
      endAngle: leg.endAngle,
      reached: leg.reached,
      tips: [footStroke(leg.end, pose.footAngle[side], LEGS[side].footLength * s)],
      front: false,
    };
    for (const p of arm.points) extendBounds(bounds, p, 1.5 * s);
    for (const p of leg.points) extendBounds(bounds, p, 1.5 * s);
    for (const [, tip] of arms[side].tips) extendBounds(bounds, tip, 1 * s);
    for (const [, tip] of legs[side].tips) extendBounds(bounds, tip, 1 * s);
  }

  const head: HeadFrame = {
    center: toWorld(deformer.map(HEAD_CENTER_REST)),
    top: toWorld(deformer.map(HEAD_TOP_REST)),
    mouth: contour[body.lipEnd],
    upperLip: contour[body.lipStart],
    lipStart: body.lipStart,
    lipEnd: body.lipEnd,
    snout: toWorld(deformer.map(SNOUT_REST)),
    angle: angleToWorld(headAngle),
    mirror,
    scale: s,
  };

  return {
    contour,
    contourRest: body.rest,
    eyes,
    lids,
    arms,
    legs,
    head,
    shoulders,
    hips,
    bounds,
    lineWidth: 1.6 * s,
  };
}
