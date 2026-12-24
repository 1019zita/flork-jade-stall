import type { Vec2 } from "../core/math";
import { elbowDirection, type Dir3 } from "./arm";
import { ARMS, GROUND_OFFSET, LEGS, SIDES, type Side } from "./flork-model";

/**
 * 姿态向量：Flork 在某一瞬间的全部自由度（约 40 个数）。
 *
 * 这是新架构的核心数据结构。逐帧方案存的是“结果”（一张 480×280 的图），
 * 这里存的是“原因”（几十个连续参数）；任何一帧都由纯函数 `solveCharacter(pose)` 现算出来。
 * 所有通道都是连续的，所以任意两个姿态之间都能平滑过渡，不再需要专门的 *_return 过渡动画。
 */
export interface Pose {
  /** 身体底边中点的世界坐标。 */
  root: Vec2;
  /** 整体旋转（被拎起、空中翻转时使用），绕 root。 */
  rot: number;
  /** 面朝：+1 朝右（母版方向），-1 朝左；中间值即转身过程。 */
  facing: number;
  /** 角色整体缩放（母版单位 → 世界单位）。 */
  scale: number;

  /** >0 压扁，<0 拉长。 */
  squash: number;
  /** 身体弯曲（世界方向：+ 向右）。 */
  lean: number;
  /** 深弯腰时双肩向下、向内收，手臂随躯干一起下沉。 */
  brace: number;
  /** 远侧（L）手臂伸到身前：0 肩根在背后（母版），1 肩根滑到胸口、整条手臂画在身体后面（见 TUCKED_SHOULDER_L）。 */
  tuck: number;
  /** 头部额外转角（世界方向：+ 顺时针）。 */
  headTilt: number;

  /** 视线（世界方向，-1..1）。 */
  lookX: number;
  lookY: number;
  /** 1 圆点眼 → 0 闭眼线。 */
  eyeOpen: number;
  /** 闭眼时的弧度：+ 为 ^（开心），- 为 ᵕ（难过）。 */
  eyeCurve: number;
  /** 眼睛对称倾斜（弧度）：+ 内低外高（生气）；±π/2 配合 curve 得到 > <。 */
  eyeSlant: number;
  /** 圆点眼大小倍数。 */
  eyeSize: number;
  /** 0 无眼皮线 → 1 半闭眼皮线（斜眼、得意、困）。 */
  lid: number;
  /** 眼皮线对称倾斜。 */
  lidSlant: number;

  mouthOpen: number;
  mouthWide: number;
  smile: number;

  /** 手/脚末端目标（世界坐标）。可达时几何末端与目标严格重合。 */
  hands: Record<Side, Vec2>;
  grip: Record<Side, number>;
  spread: Record<Side, number>;
  /** 只竖着一根手指的程度（“嘘”）。 */
  point: Record<Side, number>;
  /** 手指转向 {@link fingerAngle} 的程度：0 顺着手臂末端，1 完全转过去（敲键盘时手腕抬着、手指朝下）。 */
  fingers: Record<Side, number>;
  /** 手指要朝的方向（世界弧度）。 */
  fingerAngle: Record<Side, number>;
  /** 肘想朝的方向（世界坐标，z 朝着镜头）：运动层按 {@link elbowDirection} 逐帧给出。 */
  elbow: Record<Side, Dir3>;
  /** 手臂画在身体后面（抱着后脑勺、从胸口伸手敲键盘）：运动层等手臂让开了身体再换。 */
  behind: Record<Side, boolean>;
  feet: Record<Side, Vec2>;
  /** 脚掌朝向（世界弧度）。 */
  footAngle: Record<Side, number>;
  legBend: Record<Side, number>;
}

export function restHandWorld(side: Side, root: Vec2, facing = 1, scale = 1): Vec2 {
  const hand = ARMS[side].restHand;
  return { x: root.x + hand.x * facing * scale, y: root.y + hand.y * scale };
}

export function restFootWorld(side: Side, root: Vec2, facing = 1, scale = 1): Vec2 {
  const foot = LEGS[side].restFoot;
  return { x: root.x + foot.x * facing * scale, y: root.y + GROUND_OFFSET * scale };
}

/** 手臂的外侧在画面的哪边（面朝 `mirror`）：R 在胸前那侧，L 在背后那侧。 */
export const outwardOf = (side: Side, mirror: number): number => (side === "R" ? mirror : -mirror);

/** 与母版完全一致的静止姿态。 */
export function restPose(root: Vec2 = { x: 0, y: 0 }, facing = 1, scale = 1): Pose {
  const hands = { L: restHandWorld("L", root, facing, scale), R: restHandWorld("R", root, facing, scale) };
  const elbow = {} as Record<Side, Dir3>;
  for (const side of SIDES) {
    const { shoulder, length } = ARMS[side];
    const at = { x: root.x + shoulder.x * facing * scale, y: root.y + shoulder.y * scale };
    elbow[side] = elbowDirection(at, hands[side], length * scale, outwardOf(side, facing >= 0 ? 1 : -1), 0);
  }
  return {
    root: { ...root },
    rot: 0,
    facing,
    scale,
    squash: 0,
    lean: 0,
    brace: 0,
    tuck: 0,
    headTilt: 0,
    lookX: 0,
    lookY: 0,
    eyeOpen: 1,
    eyeCurve: 0,
    eyeSlant: 0,
    eyeSize: 1,
    lid: 0,
    lidSlant: 0,
    mouthOpen: 0,
    mouthWide: 0,
    smile: 0,
    hands,
    grip: { L: 0, R: 0 },
    spread: { L: 0, R: 0 },
    point: { L: 0, R: 0 },
    fingers: { L: 0, R: 0 },
    fingerAngle: { L: 0, R: 0 },
    elbow,
    behind: { L: false, R: false },
    feet: { L: restFootWorld("L", root, facing, scale), R: restFootWorld("R", root, facing, scale) },
    footAngle: { L: facing >= 0 ? 0 : Math.PI, R: facing >= 0 ? 0 : Math.PI },
    legBend: { L: kneeBend(facing), R: kneeBend(facing) },
  };
}

/**
 * 直立、腿朝下时的弯曲侧：膝盖朝嘴所在的一侧（面朝方向）鼓起，像人的膝盖。
 * `solveHose` 让弧线鼓向 perp(髋→脚)·sign(bend)；腿朝下时 perp 指向身后，所以取 `-mirror`。
 * 运动层（`CharacterMotor.kneeSide`）按身体实际的前方逐帧选择，这里只给静止姿态用。
 */
export function kneeBend(mirror: number): number {
  return mirror < 0 ? 1 : -1;
}

export function clonePose(p: Pose): Pose {
  return {
    ...p,
    root: { ...p.root },
    hands: { L: { ...p.hands.L }, R: { ...p.hands.R } },
    grip: { ...p.grip },
    spread: { ...p.spread },
    point: { ...p.point },
    fingers: { ...p.fingers },
    fingerAngle: { ...p.fingerAngle },
    elbow: { L: { ...p.elbow.L }, R: { ...p.elbow.R } },
    behind: { ...p.behind },
    feet: { L: { ...p.feet.L }, R: { ...p.feet.R } },
    footAngle: { ...p.footAngle },
    legBend: { ...p.legBend },
  };
}
