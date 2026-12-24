import { clamp01, cross, emptyBounds, extendBounds, mix, sub, wrapAngle, type Bounds, type Vec2 } from "../core/math";
import { BodyDeformer, buildBodyContour } from "./body";
import { ARMS, BODY_HEIGHT, EYES, LEGS, SIDES, TUCKED_SHOULDER_L, type Side } from "./flork-model";
import { solveArm } from "./arm";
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
  /** 肘、膝：骨头的交点。 */
  joint: Vec2;
  end: Vec2;
  endAngle: number;
  reached: boolean;
  /** 手指或脚掌线段。 */
  tips: Segment[];
  /**
   * 肢体是否画在身体前面。手臂平常都在前面，和身体叠着多少都一样（以前叠得够多才换到前面，
   * 手臂在身体边上晃的时候就一会儿露、一会儿藏）；从胸前伸出来的远侧手臂（Pose.tuck）、
   * 抱着后脑勺的手臂（Pose.behind）在身体后面，腿也在后面。
   */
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
  /** 头上一点的母版静止坐标 → 世界（见 {@link onHead}）。 */
  basis: { o: Vec2; x: Vec2; y: Vec2 };
}

/**
 * 头上一点（母版静止坐标，见 flork-model.ts）现在在世界里的位置。颈部以上是刚体（转动、压扁都是仿射的），
 * 所以眼镜这类戴在头上的东西按同一个变换画，怎么弯腰、歪头、转身都不会滑开。只对颈部以上的点成立。
 */
export function onHead(head: HeadFrame, p: Vec2): Vec2 {
  const { o, x, y } = head.basis;
  return { x: o.x + x.x * p.x + y.x * p.y, y: o.y + x.y * p.x + y.y * p.y };
}

/** 反过来：世界里的一点落在头上的哪儿（母版静止坐标）。 */
export function offHead(head: HeadFrame, p: Vec2): Vec2 {
  const { o, x, y } = head.basis;
  const d = sub(p, o);
  const det = cross(x, y);
  return { x: cross(d, y) / det, y: cross(x, d) / det };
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
/** 头部仿射变换取样的三个点：都在颈部以上的刚体里。 */
const BASIS_REST: readonly [Vec2, Vec2, Vec2] = [{ x: 0, y: -60 }, { x: 10, y: -60 }, { x: 0, y: -70 }];
/** 远侧肩膀往胸前挪得比这还少就当没挪。 */
export const TUCK_MIN = 0.02;
const BRACED_SHOULDERS = { L: { x: -26, y: -30 }, R: { x: 12, y: -30 } };

const sign = (v: number): number => (v >= 0 ? 1 : -1);

/** 肩膀现在长在身体的哪儿（母版静止坐标）：扶着膝盖弯腰时、从胸前伸手时会挪地方。 */
export function shoulderAnchor(side: Side, pose: Pose): Vec2 {
  const { shoulder } = ARMS[side];
  const at = pose.brace > 0.001 ? mix(shoulder, BRACED_SHOULDERS[side], clamp01(pose.brace)) : shoulder;
  return side === "L" && pose.tuck > TUCK_MIN ? mix(at, TUCKED_SHOULDER_L, clamp01(pose.tuck)) : at;
}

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

  // --- 四肢：肩/髋锚点随身体形变移动，手（solveArm）和脚（solveHose）精确落在各自的目标上。
  const shoulders = {} as Record<Side, Vec2>;
  const hips = {} as Record<Side, Vec2>;
  const arms = {} as Record<Side, LimbGeometry>;
  const legs = {} as Record<Side, LimbGeometry>;
  for (const side of SIDES) {
    const tucked = side === "L" && pose.tuck > TUCK_MIN;
    const shoulder = toWorld(deformer.map(shoulderAnchor(side, pose)));
    shoulders[side] = shoulder;
    const arm = solveArm(shoulder, pose.hands[side], ARMS[side].length * s, pose.elbow[side]);
    const turn = clamp01(pose.fingers[side]) * wrapAngle(pose.fingerAngle[side] - arm.endAngle);
    arms[side] = {
      points: arm.points,
      root: shoulder,
      joint: arm.elbow,
      end: arm.end,
      endAngle: arm.endAngle,
      reached: arm.reached,
      tips: handProngs(arm.end, arm.endAngle + turn, pose.grip[side], pose.spread[side], s, mirror, pose.point[side]),
      front: !tucked && !pose.behind[side],
    };

    const hip = toWorld(deformer.map(LEGS[side].hip));
    hips[side] = hip;
    const leg = solveHose(hip, pose.feet[side], LEGS[side].length * s, pose.legBend[side], 10, 1.02);
    legs[side] = {
      points: leg.points,
      root: hip,
      joint: leg.points[leg.points.length >> 1],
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

  const [b0, bx, by] = BASIS_REST.map((p) => toWorld(deformer.map(p)));
  const axisX = { x: (bx.x - b0.x) / 10, y: (bx.y - b0.y) / 10 };
  const axisY = { x: (b0.x - by.x) / 10, y: (b0.y - by.y) / 10 };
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
    basis: { o: { x: b0.x + axisY.x * 60, y: b0.y + axisY.y * 60 }, x: axisX, y: axisY },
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
