import { Dyn1, Dyn2, SPRING, type SpringSpec } from "../core/dynamics";
import { add, approach, clamp, cross, distance, lerp, mix, pointInPolygon, rotate, smoothstep, sub, wrapAngle, type Vec2 } from "../core/math";
import { noise1, Rng } from "../core/random";
import { BodyDeformer, buildBodyContour, NEUTRAL_SHAPE } from "../rig/body";
import { ARMS, BODY_HEIGHT, GROUND_OFFSET, LEGS, NECK_HEIGHT, SIDES, TUCKED_SHOULDER_L, type Side } from "../rig/flork-model";
import { ELBOW_TURN, elbowDirection, turnElbow } from "../rig/arm";
import { chooseBend } from "../rig/limbs";
import { outwardOf, restPose, type Pose } from "../rig/pose";
import { shoulderAnchor, solveCharacter, TUCK_MIN, type CharacterGeometry } from "../rig/solve";
import { EXPRESSIONS, GESTURES, MARK_IDS, type Expression, type ExpressionId, type MarkId } from "./expressions";
import { LimpArm } from "./limp-arm";

/** 由弹簧驱动的标量通道。 */
export type Channel =
  | "squash"
  | "lean"
  | "brace"
  | "tuck"
  | "headTilt"
  | "lookX"
  | "lookY"
  | "eyeOpen"
  | "eyeCurve"
  | "eyeSlant"
  | "eyeSize"
  | "lid"
  | "lidSlant"
  | "mouthOpen"
  | "mouthWide"
  | "smile"
  | "facing"
  | "gripL"
  | "gripR"
  | "spreadL"
  | "spreadR"
  | "pointL"
  | "pointR"
  | "fingersL"
  | "fingersR"
  | "breath"
  | "crouch";

const CHANNEL_SPRING: Record<Channel, SpringSpec> = {
  squash: SPRING.squash,
  lean: SPRING.body,
  brace: SPRING.hold,
  // 肩膀在胸口和背后之间滑的时候，手臂画在身体后面（见 settleLayer）。
  tuck: { f: 1.8, z: 1, r: 0 },
  headTilt: { f: 2.2, z: 0.5, r: 0 },
  lookX: SPRING.eyes,
  lookY: SPRING.eyes,
  eyeOpen: SPRING.blink,
  eyeCurve: SPRING.face,
  eyeSlant: SPRING.face,
  eyeSize: SPRING.face,
  lid: SPRING.face,
  lidSlant: SPRING.face,
  mouthOpen: SPRING.mouth,
  mouthWide: SPRING.face,
  smile: SPRING.face,
  facing: SPRING.turn,
  gripL: SPRING.face,
  gripR: SPRING.face,
  spreadL: SPRING.face,
  spreadR: SPRING.face,
  pointL: SPRING.face,
  pointR: SPRING.face,
  fingersL: SPRING.face,
  fingersR: SPRING.face,
  breath: { f: 0.45, z: 1, r: 0 },
  crouch: { f: 2.4, z: 0.5, r: 0 },
};

/**
 * 手要在桌子哪一层：`over` 桌面上/桌子前面，`under` 桌布后面（桌下货架）。
 * 平面上看不出深度：桌下货架的把手在屏幕上正好落在桌面那一条里，光凭坐标会被当成“桌面上”。
 * 所以深度由目标显式声明，缺省才按位置推断。
 */
export type HandLayer = "over" | "under";

/** 手的目标：自动（表情手势或休息位）、世界点（可随时间变化）、或相对身体的局部点（见 CharacterMotor.holdPoint）。 */
export type HandGoal =
  | { kind: "auto" }
  /** `pinned`：目标是固定的世界点（不随任何道具移动）。走路前空手的钉点目标会被放开。 */
  | { kind: "world"; at: () => Vec2; pinned?: boolean; layer?: HandLayer }
  /** `behind`：手在身后（抱着后脑勺）：胳膊肘往外撑，手臂画在身体后面。 */
  | { kind: "local"; at: Vec2; layer?: HandLayer; behind?: boolean };

export type MotorMode = "ground" | "held" | "air";

/** 怎么走路：平常走；踮着脚走（怕吵醒人）。 */
export type Gait = "walk" | "tiptoe";

export interface MotorEnvironment {
  /** 脚底所在的地面高度（世界 y）。 */
  floorY: number;
  /** 地面高度随位置变化时（全屏：摊位后排与屏幕底边不在同一高度）。缺省处处为 `floorY`。 */
  floorAt?: (x: number) => number;
  /** 空中（被抛出时）的左右墙；缺省与行走范围相同。 */
  airMinX?: number;
  airMaxX?: number;
  /** 天花板（世界 y）：头顶碰到就弹回。缺省 0。 */
  ceilingY?: number;
  /** 抛出速度上限（世界单位/秒）。缺省按小窗口限速。 */
  maxThrow?: number;
  /**
   * 屏幕边缘（全屏）：飞在空中时整个身体（翻转、侧倒时的腿也算）都不出这个范围，撞上就弹回。
   * 设置后取代按根点算的 `airMinX/airMaxX/ceilingY`。
   */
  edges?: { left: number; right: number; top: number };
  minX: number;
  maxX: number;
  /** 休息时手放在哪里（例如摊位桌面）；返回 null 则自然下垂。 */
  restHand?: (side: Side, motor: CharacterMotor) => Vec2 | null;
  /**
   * 手部路径规划：给出最终目标，返回本帧实际追踪的点（例如先抬过桌沿再落到桌面）。
   * 到达判定始终针对最终目标，路径点只影响轨迹。
   */
  routeHand?: (side: Side, goal: Vec2, motor: CharacterMotor) => Vec2;
}

export interface MotorEvents {
  landed?: (impact: number, at: Vec2) => void;
  step?: (side: Side, at: Vec2) => void;
}

interface FootState {
  planted: Vec2;
  stepping: boolean;
  from: Vec2;
  to: Vec2;
  t: number;
  duration: number;
  air: Dyn2;
}

export const GRAVITY = 620;

/**
 * 弯腰查表：身体弯曲角 → 肩点（局部坐标，面朝 +x）。
 * 身体是沿脊柱分布的弯曲（不是绕某一点的刚体转动），所以直接用同一个形变器离线算出来，
 * 运行时只查表插值——“要弯多少腰手才够得着”变成一次一维搜索，而不是慢慢积分出来。
 */
const LEAN_MIN = -0.7;
const LEAN_STEP = 0.02;
const LEAN_SHOULDERS: Record<Side | "tucked", Vec2[]> = (() => {
  const deformer = new BodyDeformer();
  const table: Record<Side | "tucked", Vec2[]> = { L: [], R: [], tucked: [] };
  for (let i = 0; LEAN_MIN + i * LEAN_STEP <= -LEAN_MIN + 1e-9; i += 1) {
    deformer.setup({ ...NEUTRAL_SHAPE, lean: LEAN_MIN + i * LEAN_STEP });
    for (const side of SIDES) table[side].push(deformer.map(ARMS[side].shoulder));
    table.tucked.push(deformer.map(TUCKED_SHOULDER_L));
  }
  return table;
})();
/** 母版静止时的身体轮廓：手的局部目标落在里面，就是手贴着自己身上。 */
const RESTING_BODY = buildBodyContour(new BodyDeformer(), NEUTRAL_SHAPE).rest;
/** 坐着的转椅滑起来、停下来时，身子因惯性往反方向晃多少（弧度每秒，每单位每秒的速度变化）。 */
const ROLL_SWAY = 0.012;
/** 动作允许的最大弯腰（弧度）。 */
const REACH_LEAN_MAX = 0.42;
const WALK_SPEED = 44;
const WALK_ACCEL = 240;
const GROUND_FRICTION = 260;
/**
 * 踮着脚走（{@link Gait}）：脚跟一直悬着、脚尖朝下点地（弧度），脚抬得高、一步迈得久（秒），膝盖更弯（下沉多少）；
 * 脚在半空时身子才往前送，落了地先稳一稳——步速在这两个倍数之间一顿一顿。离落脚点差这么多就迈下一步。
 */
const TIPTOE = { toe: 0.78, lift: 8.5, duration: 0.36, crouch: 3.4, speed: [0.5, 1.45], threshold: 2.6 } as const;
/** 平常走和踮着脚走之间换过去要多久（秒）。 */
const GAIT_BLEND = 0.25;
/** 抛出速度上限：桌宠窗口有限，扔得再猛也不能飞出视野。 */
const MAX_THROW = 460;
/** 身体质心（局部）。 */
const COM_LOCAL: Vec2 = { x: 2, y: -36 };
/** 吊在自己手上时腰上那股劲（把身子往竖直拉的角刚度）和额外的摆动阻尼：身子只斜十来度，晃两下就停。 */
const HANG_STIFFNESS = 45;
const HANG_DAMPING = 6;
/** 吊着的那只手往外上方举的角度（离水平）和伸出去的长短（臂长的几成）。 */
const HANG_ANGLE = (52 * Math.PI) / 180;
const HANG_REACH = 0.88;
/** 被拎着时手臂不全垂直，往外张开这么多（重力方向往外偏的正切）：不然胸前那只贴着身体的轮廓线，两根线糊在一起。 */
const LIMP_SPLAY = 0.24;
/** 飞在空中时吓得举起双手乱挥：往头顶外侧使的劲（加速度），方向来回晃这么多弧度。 */
const FLAIL_PUSH = 1500;
const FLAIL_SWING = 0.9;
/** 摔到地上时身子还歪着这么多（弧度）以上：手臂先软着，等人站正了再使劲。 */
const TUMBLING = 0.6;
/** 走路时手臂摆多大：同侧的脚离它该在的地方每偏 1 个单位，手往反方向摆这么多。 */
const ARM_SWING = 0.9;
/** 手臂和身体叠着不到这么长就算让开了，可以在身前和身后之间换；等这么久（秒）还没让开就不等了。 */
const LAYER_CLEAR = 2;
const LAYER_PATIENCE = 0.7;
/** 从身后换到身前，还要等手放到离垂下的位置这么近：放下来的半路上手臂也会让开一瞬间，接着又从身上划过去。 */
const LAYER_DOWN = 4;
/** 让开时最多比自然下垂再往外伸这么多。 */
const ASIDE_MOST = 16;
/** 悬空时脚直直垂在胯下，离胯这么多条腿长。 */
const DANGLE_REACH = 0.96;
/** 平常的呼吸：压扁量起伏多少、多久一次（秒）。breath 通道是它的倍数：睡着了更深，也更慢。 */
const BREATH = 0.013;
const BREATH_PERIOD = 3.4;
/** 弯腰角变一弧度，下巴大约降多少（世界单位）：只是起算的估计，解的时候按实际的修正。 */
const HEAD_DROP = 45;
/** 不枕了以后，头往上抬到离那东西这么高就算离开了。 */
const PILLOW_CLEAR = 3;

export class CharacterMotor {
  readonly pose: Pose;
  geometry: CharacterGeometry;
  mode: MotorMode = "ground";
  expression: Expression = EXPRESSIONS.neutral;
  readonly rng: Rng;
  readonly events: MotorEvents = {};
  time = 0;

  root: Vec2;
  vel: Vec2 = { x: 0, y: 0 };
  rot = 0;
  rotVel = 0;
  readonly scale: number;

  private readonly deformer = new BodyDeformer();
  private readonly ch: Record<Channel, Dyn1>;
  private readonly overrides: Partial<Record<Channel, number>> = {};
  private readonly bias: Partial<Record<Channel, number>> = {};
  private readonly marks: Record<MarkId, Dyn1>;
  private readonly markOverrides: Partial<Record<MarkId, number>> = {};
  private readonly hands: Record<Side, Dyn2>;
  private readonly handGoals: Record<Side, HandGoal> = { L: { kind: "auto" }, R: { kind: "auto" } };
  /** 本帧追踪点（可能是路径点）。 */
  private readonly handTargets: Record<Side, Vec2>;
  /** 最终目标点（到达判定用）。 */
  private readonly handGoalPoints: Record<Side, Vec2>;
  /** 手臂在身前和身后之间换，已经等了多久（秒）。 */
  private readonly layerWait: Record<Side, number> = { L: 0, R: 0 };
  /** 没使劲的手臂（被拎着、飞在空中时）。 */
  private readonly limp: Record<Side, LimpArm> = { L: new LimpArm(), R: new LimpArm() };
  /** 够不着时身体向目标弯曲的积分量（弧度，世界方向）。 */
  private reachLean = 0;
  private readonly feet: Record<Side, FootState>;

  private desiredFacing: number;
  private facingLock: number | null = null;
  private walkTarget: number | null = null;
  private lookTarget: Vec2 | null = null;
  private lookAway = 0;
  private wander: Vec2 = { x: 0, y: 0 };
  private nextSaccade = 0;
  private microSaccade: Vec2 = { x: 0, y: 0 };
  private nextBlink = 1.5;
  private blinkClock = -1;
  private talkAmount = 0;

  /** 坐着：身体底边中点落在这个世界点上（凳面）。null 为站着。 */
  private seat: Vec2 | null = null;
  /** 座位正滑向哪儿（转椅带轮子，见 {@link slideSeat}）；null = 没在滑。 */
  private seatGoal: Vec2 | null = null;
  private readonly seatSlide = new Dyn2(SPRING.roll, { x: 0, y: 0 });
  /** 手指要朝的方向（身体局部，见 {@link aimFingers}）。 */
  private readonly fingerAim: Record<Side, number> = { L: 0, R: 0 };
  /**
   * 头枕着的东西（见 {@link restHead}）：这一刻多高、碰着没有、弯腰角每变一弧度头降多少。null = 没枕着。
   * `leaving`：不枕了，可头还没抬起来。那东西照样是实的：趴着（或者正往下趴）被戳一下，身子一压，下巴也陷不进去。
   */
  private pillow: { height: () => number; touching: boolean; drop: number; leaving: boolean } | null = null;
  private breathPhase = 0;
  /** 跳上/跳下凳子的弧线（跳的过程中脚悬空）。 */
  private hop: { from: Vec2; to: Vec2; t: number; duration: number; height: number; onto: "seat" | "floor" } | null = null;
  /** 坐着时要去的地方：先跳下来再走。 */
  private pendingWalk: number | null = null;
  /** 坐着时两腿悠荡的幅度（0 静止 → 1 欢快地踢腿）。 */
  legSwing = 0.3;
  /** 步速倍数：1 走，~1.7 小跑（步频跟着加快、步子迈大、身体更前倾）。 */
  pace = 1;
  /** 怎么走路。踮着脚的时候站着也踮着。 */
  gait: Gait = "walk";
  /** 0 平常走 → 1 踮着脚。 */
  private onToes = 0;

  private grabLocal: Vec2 = { x: 0, y: -60 };
  private pivot: Vec2 = { x: 0, y: 0 };
  private pivotVel: Vec2 = { x: 0, y: 0 };
  private pivotAcc: Vec2 = { x: 0, y: 0 };
  private pivotTarget: Vec2 = { x: 0, y: 0 };
  private heldClock = 0;
  private floorPinGrace = 0;
  /**
   * 吊在自己的一只手上（彩蛋：他攥住了拖着他的光标）：抓点在世界里不动，在身体上从原来被抓的地方挪到这只手举直的位置；
   * 身体半挺着、摆动很快停下（不再全凭重力挂成一条斜线）。
   */
  private hang: { side: Side; from: Vec2; to: Vec2; t: number; duration: number } | null = null;

  constructor(
    readonly env: MotorEnvironment,
    root: Vec2,
    options: { facing?: number; scale?: number; seed?: number } = {},
  ) {
    const facing = options.facing ?? 1;
    this.scale = options.scale ?? 1;
    this.rng = new Rng(options.seed ?? 20261213);
    this.root = { ...root };
    this.desiredFacing = facing;
    this.pose = restPose(root, facing, this.scale);
    this.ch = Object.fromEntries(
      (Object.keys(CHANNEL_SPRING) as Channel[]).map((c) => [c, new Dyn1(CHANNEL_SPRING[c], this.restValue(c, facing))]),
    ) as Record<Channel, Dyn1>;
    this.marks = Object.fromEntries(MARK_IDS.map((m) => [m, new Dyn1(SPRING.pop, 0)])) as Record<MarkId, Dyn1>;
    this.hands = {
      L: new Dyn2(SPRING.hold, this.pose.hands.L),
      R: new Dyn2(SPRING.hold, this.pose.hands.R),
    };
    this.handTargets = { L: { ...this.pose.hands.L }, R: { ...this.pose.hands.R } };
    this.handGoalPoints = { L: { ...this.pose.hands.L }, R: { ...this.pose.hands.R } };
    this.feet = {
      L: this.makeFoot(this.pose.feet.L),
      R: this.makeFoot(this.pose.feet.R),
    };
    this.geometry = solveCharacter(this.pose, this.deformer);
  }

  private makeFoot(p: Vec2): FootState {
    return { planted: { ...p }, stepping: false, from: { ...p }, to: { ...p }, t: 0, duration: 0.2, air: new Dyn2(SPRING.dangle, p) };
  }

  private restValue(c: Channel, facing: number): number {
    if (c === "facing") return facing;
    if (c === "eyeOpen" || c === "eyeSize" || c === "breath") return 1;
    return 0;
  }

  // ------------------------------------------------------------------
  // 控制接口（大脑与动作脚本只通过这些方法“下目标”，从不直接写姿态）
  // ------------------------------------------------------------------

  get facing(): number {
    return this.desiredFacing;
  }

  get mirror(): number {
    return this.ch.facing.y >= 0 ? 1 : -1;
  }

  setExpression(id: ExpressionId): void {
    this.expression = EXPRESSIONS[id];
  }

  /** 覆盖某个通道的目标（null 取消）。 */
  override(channel: Channel, value: number | null): void {
    if (value === null) delete this.overrides[channel];
    else this.overrides[channel] = value;
  }

  /** 给某个通道叠加偏置（null 取消）。 */
  setBias(channel: Channel, value: number | null): void {
    if (value === null) delete this.bias[channel];
    else this.bias[channel] = value;
  }

  setMark(mark: MarkId, value: number | null): void {
    if (value === null) delete this.markOverrides[mark];
    else this.markOverrides[mark] = value;
  }

  clearOverrides(): void {
    for (const key of Object.keys(this.overrides) as Channel[]) delete this.overrides[key];
    for (const key of Object.keys(this.bias) as Channel[]) delete this.bias[key];
    for (const key of Object.keys(this.markOverrides) as MarkId[]) delete this.markOverrides[key];
    this.restHead(null);
  }

  /** 冲量：落地、被戳、惊吓都只是给弹簧一个速度，回稳交给动力学。 */
  kick(channel: Channel, dv: number): void {
    this.ch[channel].kick(dv);
  }

  channel(channel: Channel): number {
    return this.ch[channel].y;
  }

  markValue(mark: MarkId): number {
    return this.marks[mark].y;
  }

  /** 视线目标（世界坐标）；null 表示自由漫视。 */
  lookAt(target: Vec2 | null): void {
    this.lookTarget = target ? { ...target } : null;
  }

  /** 锁定面朝（动作需要时）；null 解锁。 */
  lockFacing(facing: number | null): void {
    this.facingLock = facing;
    if (facing !== null) this.desiredFacing = facing;
  }

  face(facing: number): void {
    if (this.facingLock === null) this.desiredFacing = facing >= 0 ? 1 : -1;
  }

  /** 说话：嘴随噪声开合，0 停止。 */
  talk(amount: number): void {
    this.talkAmount = amount;
  }

  setHandGoal(side: Side, goal: HandGoal, spring: SpringSpec = SPRING.reach): void {
    this.handGoals[side] = goal;
    this.hands[side].set(spring);
  }

  /**
   * 手指朝身体局部的 `angle` 方向伸（面朝 +x、y 向下，跟着面朝镜像），不再顺着手臂末端：
   * 敲键盘时手腕抬着、手指朝下点。null 恢复（{@link clearOverrides} 也会恢复）。
   */
  aimFingers(side: Side, angle: number | null): void {
    if (angle !== null) this.fingerAim[side] = angle;
    this.override(side === "L" ? "fingersL" : "fingersR", angle === null ? null : 1);
  }

  releaseHand(side: Side): void {
    this.setHandGoal(side, { kind: "auto" }, SPRING.hold);
  }

  handGoal(side: Side): HandGoal {
    return this.handGoals[side];
  }

  /** 手的最终目标（未经路径规划）。 */
  handTarget(side: Side): Vec2 {
    return { ...this.handGoalPoints[side] };
  }

  /** 手本帧实际追踪的点（可能是绕过桌沿的路径点）。 */
  handTrackPoint(side: Side): Vec2 {
    return { ...this.handTargets[side] };
  }

  /** 手的实际末端（几何求解后）。道具附着点永远读这里。 */
  handEnd(side: Side): Vec2 {
    return { ...this.geometry.arms[side].end };
  }

  handAngle(side: Side): number {
    return this.geometry.arms[side].endAngle;
  }

  /** 手到当前目标的距离与速度：动作用它判断“到了没有”，而不是靠写死的时间点。 */
  handError(side: Side): { distance: number; speed: number; reachable: boolean } {
    const v = this.hands[side].velocity;
    const end = this.geometry.arms[side].end;
    const target = this.handGoalPoints[side];
    return {
      distance: Math.hypot(end.x - target.x, end.y - target.y),
      speed: Math.hypot(v.x, v.y),
      reachable: this.geometry.arms[side].reached,
    };
  }

  /** x 处的地面高度。 */
  floorAt(x: number): number {
    return this.env.floorAt?.(x) ?? this.env.floorY;
  }

  /** 局部点（面朝 +x、相对身体底边）→ 世界。 */
  localToWorld(local: Vec2): Vec2 {
    const p = rotate({ x: local.x * this.mirror * this.scale, y: local.y * this.scale }, this.rot);
    return add(this.root, p);
  }

  walkTo(x: number): void {
    const target = clamp(x, this.env.minX, this.env.maxX);
    // 坐在凳子上：先跳下来，落地后再走。
    if (this.seat || this.hop?.onto === "seat") {
      this.pendingWalk = target;
      this.getUp(Math.sign(target - this.root.x) || this.mirror);
      return;
    }
    if (this.hop) {
      this.pendingWalk = target;
      return;
    }
    this.walkTarget = target;
  }

  stopWalking(): void {
    this.walkTarget = null;
    this.pendingWalk = null;
  }

  get walking(): boolean {
    return this.walkTarget !== null || this.pendingWalk !== null;
  }

  /** 正在往哪儿走（坐着、跳着、要先落地再走的也算）；null = 没在走。 */
  get walkGoal(): number | null {
    return this.walkTarget ?? this.pendingWalk;
  }

  /**
   * 坐着，头枕在一样东西上（桌面）：`height` 每一步给出它这一刻的世界高度，往前趴到下巴碰着它就停，不会陷进去。
   * 动作只管让他往前趴（lean 给得过一点），停在哪儿由几何算；趴着的时候怎么呼吸、怎么歪头、桌子怎么震，
   * 弯腰角都跟着让，头一直贴着它。null 取消（{@link clearOverrides} 也会取消）。
   */
  restHead(height: (() => number) | null): void {
    if (height !== null) this.pillow = { height, touching: false, drop: HEAD_DROP * this.mirror * this.scale, leaving: false };
    else if (this.pillow) this.pillow.leaving = true;
  }

  /** 头已经枕在 {@link restHead} 说的东西上了。 */
  get headResting(): boolean {
    return this.pillow !== null && this.pillow.touching && !this.pillow.leaving;
  }

  // ------------------------------------------------------------------
  // 坐凳子
  // ------------------------------------------------------------------

  /** 坐着（含正在跳上去）。 */
  get sitting(): boolean {
    return this.seat !== null || this.hop?.onto === "seat";
  }

  /** 已经稳稳坐在凳子上。 */
  get seated(): boolean {
    return this.seat !== null && this.hop === null;
  }

  /** 座位现在在哪儿（坐着时身体底边中点钉在这里）；没坐稳是 null。 */
  get seatPoint(): Vec2 | null {
    return this.seat ? { ...this.seat } : null;
  }

  /** 坐着的转椅正在滑。 */
  get rolling(): boolean {
    return this.seatGoal !== null;
  }

  /** 坐着滑到 `at`（转椅带轮子）：身体一直钉在座位上，跟着平滑地挪过去。没坐着时什么都不做。 */
  slideSeat(at: Vec2): void {
    if (!this.seat) return;
    if (!this.seatGoal) {
      if (distance(at, this.seat) < 1e-3) return;
      this.seatSlide.reset(this.seat);
    }
    this.seatGoal = { ...at };
  }

  /** 座位横着挪 `dx`，人（连同正在滑的目标）跟着挪：转椅转向时坐的地方绕着底座换到另一边。不是滑，身子不晃。 */
  shiftSeat(dx: number): void {
    if (!this.seat || dx === 0) return;
    this.seat.x += dx;
    if (!this.seatGoal) return;
    this.seatGoal.x += dx;
    this.seatSlide.shift({ x: dx, y: 0 });
  }

  /** 直接坐在凳面 `at` 上（启动时的初始状态，不跳）。 */
  seatAt(at: Vec2): void {
    this.mode = "ground";
    this.walkTarget = null;
    this.pendingWalk = null;
    this.hop = null;
    this.seatGoal = null;
    this.seat = { ...at };
    this.root = { ...at };
    this.vel = { x: 0, y: 0 };
  }

  /** 跳上凳子：身体底边落到 `at`（凳面）。只能从地面上跳。 */
  sitOn(at: Vec2): void {
    if (this.mode !== "ground" || this.seat) return;
    this.walkTarget = null;
    this.pendingWalk = null;
    this.vel = { x: 0, y: 0 };
    this.hop = { from: { ...this.root }, to: { ...at }, t: 0, duration: 0.42, height: 10 * this.scale, onto: "seat" };
    for (const side of SIDES) this.feet[side].air.reset(this.geometry.legs[side].end);
  }

  /** 从凳子上跳下来，落在凳子 `dir` 一侧（缺省面朝方向）。 */
  getUp(dir = this.mirror): void {
    const from = this.seat ?? this.hop?.to;
    if (!from || this.hop?.onto === "floor") return;
    const x = clamp(from.x + (dir >= 0 ? 1 : -1) * 15 * this.scale, this.env.minX, this.env.maxX);
    const to = { x, y: this.floorAt(x) - GROUND_OFFSET * this.scale };
    const start = this.hop ? { ...this.root } : { ...from };
    this.seat = null;
    this.seatGoal = null;
    this.hop = { from: start, to, t: 0, duration: 0.36, height: 6 * this.scale, onto: "floor" };
    this.face(dir);
  }

  // ------------------------------------------------------------------
  // 拎起 / 抛出
  // ------------------------------------------------------------------

  /**
   * 整体水平平移（世界坐标）：全屏时拖动摊位而人不在摊位上，世界整体移动了，
   * 人要留在屏幕原处，就反向平移他的全部状态（根、脚、手、抓点、目标点）。
   */
  shiftX(dx: number): void {
    if (dx === 0) return;
    const mv = (p: Vec2): void => {
      p.x += dx;
    };
    mv(this.root);
    mv(this.pivot);
    mv(this.pivotTarget);
    if (this.walkTarget !== null) this.walkTarget += dx;
    if (this.pendingWalk !== null) this.pendingWalk += dx;
    if (this.seat) mv(this.seat);
    if (this.seatGoal) {
      mv(this.seatGoal);
      this.seatSlide.shift({ x: dx, y: 0 });
    }
    if (this.hop) {
      mv(this.hop.from);
      mv(this.hop.to);
    }
    for (const side of SIDES) {
      const foot = this.feet[side];
      mv(foot.planted);
      mv(foot.from);
      mv(foot.to);
      foot.air.reset({ x: foot.air.value.x + dx, y: foot.air.value.y }, foot.air.velocity);
      const hand = this.hands[side];
      hand.reset({ x: hand.value.x + dx, y: hand.value.y }, hand.velocity);
      this.limp[side].shiftX(dx);
      mv(this.handTargets[side]);
      mv(this.handGoalPoints[side]);
      mv(this.pose.feet[side]);
      mv(this.pose.hands[side]);
    }
    this.compose();
  }

  /** 在世界点 `at` 抓住角色（通常是头）。 */
  grab(at: Vec2): void {
    this.mode = "held";
    this.walkTarget = null;
    this.pendingWalk = null;
    this.seat = null;
    this.seatGoal = null;
    this.hop = null;
    this.grabLocal = rotate(sub(at, this.root), -this.rot);
    this.pivot = { ...at };
    this.pivotTarget = { ...at };
    this.pivotVel = { x: 0, y: 0 };
    this.pivotAcc = { x: 0, y: 0 };
    this.heldClock = 0;
    this.floorPinGrace = 0;
    this.hang = null;
    this.ch.squash.kick(-2.4);
    for (const side of SIDES) this.feet[side].air.reset(this.geometry.legs[side].end);
  }

  /** 拖拽中更新抓点。 */
  dragTo(at: Vec2): void {
    this.pivotTarget = { ...at };
  }

  /** 被拎着时攥住的那个点（世界坐标）；不在被拎着时没有意义。 */
  get grip(): Vec2 {
    return { ...this.pivot };
  }

  /** 抓点要去的地方：拖拽时就是光标（{@link grip} 平滑地跟在后面，甩得快时差好几个单位）。 */
  get gripTarget(): Vec2 {
    return { ...this.pivotTarget };
  }

  /**
   * 这只手往外上方举起时手的位置（身体局部，已按面朝镜像）：吊在这只手上时，抓点就在这里。
   * 不是笔直往上举：前面那只手的肩膀就在吻部底下，笔直举起来手臂会横穿过脸。
   */
  hangPoint(side: Side): Vec2 {
    const arm = ARMS[side];
    const out = side === "R" ? 1 : -1;
    const reach = arm.length * HANG_REACH;
    const x = arm.shoulder.x + out * Math.cos(HANG_ANGLE) * reach;
    const y = arm.shoulder.y - Math.sin(HANG_ANGLE) * reach;
    return { x: x * this.mirror * this.scale, y: y * this.scale };
  }

  /**
   * 吊在这只手上、身子斜到静止角度时，最低那只脚比抓点低多少（世界单位）。手不在质心正上方，
   * 重力把身子往一边拽斜（腰上那股劲只拉回一部分），斜过去以后脚比竖直吊着时低好几个单位：
   * 想让他吊着时脚离地，得按这个量留空。
   */
  hangDrop(side: Side): number {
    const hand = this.hangPoint(side);
    const arm = sub(this.comLocal(), hand);
    // 静止角：重力力矩与腰上的劲相抵（与 stepHeld 里的单摆同一个式子），不动点迭代几步就收敛。
    let tilt = 0;
    for (let i = 0; i < 8; i += 1) {
      const r = rotate(arm, tilt);
      tilt = (r.x * GRAVITY) / (r.x * r.x + r.y * r.y + 40) / HANG_STIFFNESS;
    }
    // 抓点放在原点：根点 = −旋转后的手。
    const root = rotate({ x: -hand.x, y: -hand.y }, tilt);
    return Math.max(...SIDES.map((s) => this.dangleFoot(s, root, tilt).y));
  }

  /** 悬空时这只脚垂在哪儿（{@link stepFeet} 让脚往这儿荡）：根点在 `root`、身子斜 `rot` 时，从胯直直往下 {@link DANGLE_REACH} 条腿长。 */
  private dangleFoot(side: Side, root: Vec2, rot: number): Vec2 {
    const leg = LEGS[side];
    const hip = add(root, rotate({ x: leg.hip.x * this.mirror * this.scale, y: leg.hip.y * this.scale }, rot));
    return { x: hip.x, y: hip.y + leg.length * this.scale * DANGLE_REACH };
  }

  /**
   * 改成吊在自己的一只手上（只在被拎着时）：抓点的世界位置不动，在 `duration` 秒里从身体上原来被抓的地方
   * 挪到这只手举直的位置（{@link hangPoint}）——看起来就是他伸手攥住了抓着他的东西，身子往下一沉。
   * 手要自己伸到 {@link grip} 上（动作脚本给手下目标）。
   */
  hangBy(side: Side, duration = 0.3): void {
    if (this.mode !== "held") return;
    this.hang = { side, from: { ...this.grabLocal }, to: this.hangPoint(side), t: 0, duration: Math.max(1e-3, duration) };
  }

  /** 吊着的时候自己松手跳下来：以 `vel` 离开抓点（转动收一收，不会翻着跟头落地）。 */
  letGo(vel: Vec2): void {
    if (this.mode !== "held") return;
    this.hang = null;
    this.floorPinGrace = 0;
    this.mode = "air";
    this.vel = { ...vel };
    // 吊着之前可能被甩着转了好几圈：整圈不能变成空中回正弹簧的势能。
    this.rot = wrapAngle(this.rot);
    this.rotVel = clamp(this.rotVel, -2.5, 2.5);
  }

  /** 松手：以抓点速度抛出。 */
  release(): void {
    if (this.mode !== "held") return;
    this.floorPinGrace = 0;
    this.hang = null;
    this.mode = "air";
    const v = this.pivotVel;
    // 抓点速度 + 绕抓点转动带来的质心切向速度，再整体限速。
    const r = rotate(sub(this.comLocal(), this.grabLocal), this.rot);
    const vx = v.x - this.rotVel * r.y;
    const vy = v.y + this.rotVel * r.x;
    const throwSpeed = Math.hypot(vx, vy);
    const cap = this.env.maxThrow ?? MAX_THROW;
    const k = throwSpeed > cap ? cap / throwSpeed : 1;
    this.vel = { x: vx * k, y: vy * k };
    this.rotVel = clamp(this.rotVel, -8, 8);
  }

  /** 被巨石冲击波震飞：立刻脱离抓取或地面状态并按给定速度飞起。 */
  knockLoose(vel: Vec2, rotVel: number): void {
    this.mode = "air";
    this.hang = null;
    this.walkTarget = null;
    this.pendingWalk = null;
    this.seat = null;
    this.seatGoal = null;
    this.hop = null;
    this.floorPinGrace = 0;
    const floorLimit = this.floorAt(this.root.x) - GROUND_OFFSET * this.scale - 6;
    if (this.root.y > floorLimit) this.root.y = floorLimit;
    this.vel = { ...vel };
    // 转圈期间累积的整圈不能变成回正弹簧的势能，否则落地还会倒转几十圈。
    this.rot = wrapAngle(this.rot);
    this.rotVel = clamp(rotVel, -9, 9);
    this.ch.squash.kick(-3.8);
    for (const side of SIDES) this.feet[side].air.reset(this.geometry.legs[side].end);
  }

  get isWildSpinning(): boolean {
    if (this.mode !== "held") return false;
    return (this.floorPinGrace > 0 && Math.abs(this.rotVel) > 3.8) || Math.abs(this.rotVel) > 10.5;
  }

  get heldSeconds(): number {
    return this.mode === "held" ? this.heldClock : 0;
  }

  get pivotSpeed(): number {
    return Math.hypot(this.pivotVel.x, this.pivotVel.y);
  }

  get pivotVelocity(): Vec2 {
    return { ...this.pivotVel };
  }

  get pivotAcceleration(): Vec2 {
    return { ...this.pivotAcc };
  }

  /** 身体局部点在当前帧的世界线速度（含整体平动与绕抓点/根点的转动切向速度）。 */
  pointVelocity(local: Vec2): Vec2 {
    return this.velocityAt(this.localToWorld(local));
  }

  /** 跟着身体一起动的一点（世界坐标，比如手里的东西）现在的速度。 */
  velocityAt(p: Vec2): Vec2 {
    if (this.mode === "held") {
      const r = sub(p, this.pivot);
      return { x: this.pivotVel.x - this.rotVel * r.y, y: this.pivotVel.y + this.rotVel * r.x };
    }
    const r = sub(p, this.root);
    return { x: this.vel.x - this.rotVel * r.y, y: this.vel.y + this.rotVel * r.x };
  }

  private comLocal(): Vec2 {
    return { x: COM_LOCAL.x * this.mirror * this.scale, y: COM_LOCAL.y * this.scale };
  }

  // ------------------------------------------------------------------
  // 主循环
  // ------------------------------------------------------------------

  step(dt: number): void {
    this.time += dt;
    const mirror = this.mirror;
    const e = this.expression;
    const target = {} as Record<Channel, number>;

    // 1) 表情给出基础目标。
    target.eyeOpen = e.face.eyeOpen;
    target.eyeCurve = e.face.eyeCurve;
    target.eyeSlant = e.face.eyeSlant;
    target.eyeSize = e.face.eyeSize;
    target.lid = e.face.lid;
    target.lidSlant = e.face.lidSlant;
    target.mouthOpen = e.face.mouthOpen;
    target.mouthWide = e.face.mouthWide;
    target.smile = e.face.smile;
    target.squash = e.posture?.squash ?? 0;
    target.lean = (e.posture?.lean ?? 0) * mirror;
    target.brace = 0;
    target.tuck = 0;
    target.headTilt = (e.posture?.headTilt ?? 0) * mirror;
    target.facing = this.facingLock ?? this.desiredFacing;
    // 行走时屈膝降低重心：棍状腿才有足够的水平跨度。
    this.onToes = approach(this.onToes, this.gait === "tiptoe" ? 1 : 0, dt / GAIT_BLEND);
    target.crouch = this.walkTarget !== null ? lerp(2.4, TIPTOE.crouch, this.onToes) * this.scale : 0;
    target.gripL = 0;
    target.gripR = 0;
    target.spreadL = e.spread ?? 0;
    target.spreadR = e.spread ?? 0;
    target.pointL = 0;
    target.pointR = 0;
    target.fingersL = 0;
    target.fingersR = 0;
    target.breath = 1;

    // 2) 视线、头随视线、身体轻微朝向注意力目标。
    this.updateLook(dt, target, mirror);

    // 3) 眨眼（随机间隔，偶尔连眨）。
    this.updateBlink(dt, target);

    // 4) 说话时嘴随噪声开合。
    const talk = Math.max(this.talkAmount, e.talk ?? 0);
    if (talk > 0) {
      const flap = 0.5 + 0.5 * Math.sin(this.time * 15.5 + noise1(this.time * 2.3, 7) * 3);
      target.mouthOpen = Math.max(0, target.mouthOpen + (flap - 0.35) * talk * 1.4);
    }

    // 5) 模式相关姿态。
    if (this.mode === "held") {
      target.squash -= 0.1;
    } else if (this.mode === "ground" && this.walkTarget !== null) {
      target.lean += 0.07 * clamp(this.vel.x / WALK_SPEED, -1.6, 1.6);
    }

    // 6) 够不着就弯腰、太近就直起身：按当前手目标直接求所需弯腰角，再限速逼近。
    this.updateReachLean(dt, target.lean);
    target.lean += this.reachLean;

    // 7) 动作覆盖与偏置。
    for (const [c, v] of Object.entries(this.overrides) as Array<[Channel, number]>) target[c] = v;
    for (const [c, v] of Object.entries(this.bias) as Array<[Channel, number]>) target[c] += v;
    // 手臂到了身体后面，肩膀才往胸口滑。
    if (!this.pose.behind.L) target.tuck = 0;

    // 8) 推进所有弹簧。
    for (const c of Object.keys(this.ch) as Channel[]) this.ch[c].step(dt, target[c]);
    this.breathPhase += ((dt / BREATH_PERIOD) * Math.PI * 2) / Math.sqrt(Math.max(0.25, this.ch.breath.y));
    const markGoals = {} as Record<MarkId, number>;
    for (const m of MARK_IDS) markGoals[m] = this.markOverrides[m] ?? e.marks?.[m] ?? 0;
    for (const m of MARK_IDS) {
      let goal = markGoals[m];
      // 怒筋（💢）与汗滴（💧）互斥：旧符号快速退场并等退净后再弹出新符号，避免切换瞬间重叠。
      if (m === "sweat" && goal === 0 && markGoals.anger > 0 && this.marks.sweat.y > 0) {
        const next = this.marks.sweat.y * Math.exp(-dt * 45);
        this.marks.sweat.reset(next < 0.015 ? 0 : next);
        continue;
      }
      if (m === "anger" && goal === 0 && markGoals.sweat > 0 && this.marks.anger.y > 0) {
        const next = this.marks.anger.y * Math.exp(-dt * 45);
        this.marks.anger.reset(next < 0.015 ? 0 : next);
        continue;
      }
      if (m === "anger" && goal > 0 && markGoals.sweat === 0 && this.marks.sweat.y > 0.02) goal = 0;
      if (m === "sweat" && goal > 0 && markGoals.anger === 0 && this.marks.anger.y > 0.02) goal = 0;
      this.marks[m].step(dt, goal);
      // 消除欠阻尼弹簧退场穿过零点后的正向回弹残影。
      if (goal === 0 && this.marks[m].y <= 0.01) this.marks[m].reset(0);
    }

    // 9) 根运动。
    if (this.mode === "ground") this.stepGround(dt);
    else if (this.mode === "held") this.stepHeld(dt);
    else this.stepAir(dt);

    // 10) 手和脚。
    this.stepHands(dt);
    this.stepFeet(dt);

    // 11) 合成姿态 → 几何。
    this.compose();
  }

  private updateLook(dt: number, target: Record<Channel, number>, mirror: number): void {
    const head = this.geometry.head.center;
    if (this.time >= this.nextSaccade) {
      this.nextSaccade = this.time + this.rng.range(0.5, 2.6);
      this.wander = { x: this.rng.range(-55, 70) * mirror, y: this.rng.range(-25, 30) };
      this.microSaccade = { x: this.rng.range(-0.12, 0.12), y: this.rng.range(-0.1, 0.1) };
    }
    const goal = this.lookTarget ?? add(head, this.wander);
    const d = sub(goal, head);
    const gaze = this.expression.gaze;
    target.lookX = clamp(d.x / 38, -1, 1) + this.microSaccade.x + (gaze ? gaze.x * mirror : 0);
    target.lookY = clamp(d.y / 34, -1, 1) + this.microSaccade.y + (gaze ? gaze.y : 0);
    if (this.lookTarget) {
      // 头和身体跟随视线：低头看桌上、侧身看光标。
      target.headTilt += clamp(d.y / 320, -0.14, 0.16) * mirror;
      target.lean += clamp(d.x / 700, -0.05, 0.05);
      // 目标在身后持续一会儿就转身。
      if (this.mode === "ground" && this.facingLock === null && d.x * this.desiredFacing < -30) {
        this.lookAway += dt;
        if (this.lookAway > 0.4) {
          this.desiredFacing = -this.desiredFacing;
          this.lookAway = 0;
          this.ch.squash.kick(1.2);
        }
      } else {
        this.lookAway = 0;
      }
    }
    // 呼吸之外的轻微摇摆，避免完全静止。
    target.lean += noise1(this.time * 0.31, 3) * 0.018;
    target.headTilt += noise1(this.time * 0.43, 5) * 0.025;
  }

  private updateBlink(dt: number, target: Record<Channel, number>): void {
    if (this.time >= this.nextBlink) {
      this.blinkClock = 0;
      const double = this.rng.chance(0.16);
      this.nextBlink = this.time + (double ? 0.24 : this.rng.range(1.6, 5.2));
    }
    if (this.blinkClock >= 0) {
      this.blinkClock += dt;
      if (this.blinkClock < 0.075) target.eyeOpen = Math.min(target.eyeOpen, 0);
      else this.blinkClock = -1;
    }
  }

  private stepGround(dt: number): void {
    if (this.hop) {
      this.stepHop(dt);
      return;
    }
    if (this.seat) {
      // 坐着：身体底边就在凳面上（呼吸、表情照常，弯腰/转身照常）。
      if (this.seatGoal) this.stepSlide(dt, this.seatGoal);
      this.vel = { x: 0, y: 0 };
      this.root = { x: this.seat.x, y: this.seat.y + this.ch.crouch.y * 0.35 };
      this.rotVel += (-this.rot * 90 - this.rotVel * 16) * dt;
      this.rot += this.rotVel * dt;
      return;
    }
    if (this.walkTarget !== null) {
      const dx = this.walkTarget - this.root.x;
      if (Math.abs(dx) < 0.6 && Math.abs(this.vel.x) < 6) {
        this.walkTarget = null;
      } else {
        const want = Math.sign(dx) * Math.min(WALK_SPEED * this.pace * this.stepPulse(), Math.abs(dx) * 3.2);
        this.vel.x = approach(this.vel.x, want, WALK_ACCEL * this.pace * dt);
        if (Math.abs(dx) > 2) this.face(Math.sign(dx));
      }
    } else {
      this.vel.x = approach(this.vel.x, 0, GROUND_FRICTION * dt);
    }
    this.vel.y = 0;
    this.root.x = clamp(this.root.x + this.vel.x * dt, this.env.minX, this.env.maxX);
    // 身体起伏跟随迈步相位：摆动脚离地时身体略升，双脚着地时最低。
    let walkBob = 0;
    for (const side of SIDES) {
      const foot = this.feet[side];
      if (foot.stepping) walkBob = -Math.sin(Math.PI * foot.t) * 1.2 * this.scale;
    }
    this.root.y = this.floorAt(this.root.x) - GROUND_OFFSET * this.scale + this.ch.crouch.y + walkBob;
    // 空中残留的旋转在地面回正。
    this.rotVel += (-this.rot * 90 - this.rotVel * 16) * dt;
    this.rot += this.rotVel * dt;
  }

  /** 踮着脚走时一步一顿：脚在半空身子往前送，落了地慢下来。平常走一直是 1。 */
  private stepPulse(): number {
    if (this.onToes <= 0) return 1;
    let swing = 0;
    for (const side of SIDES) if (this.feet[side].stepping) swing = Math.sin(Math.PI * this.feet[side].t);
    return lerp(1, lerp(TIPTOE.speed[0], TIPTOE.speed[1], swing), this.onToes);
  }

  /** 座位滑向 `goal`：起步、刹住时身子往反方向一晃。 */
  private stepSlide(dt: number, goal: Vec2): void {
    const before = this.seatSlide.velocity.x;
    this.seat = this.seatSlide.step(dt, goal);
    const { x: speed } = this.seatSlide.velocity;
    this.ch.lean.kick(-(speed - before) * ROLL_SWAY);
    if (distance(this.seat, goal) > 0.02 || Math.abs(speed) > 0.1) return;
    this.seat = { ...goal };
    this.seatGoal = null;
  }

  /** 跳上/跳下凳子：沿一段小弧线过去，落下时压扁一下。 */
  private stepHop(dt: number): void {
    const hop = this.hop;
    if (!hop) return;
    hop.t = Math.min(1, hop.t + dt / hop.duration);
    const e = smoothstep(0, 1, hop.t);
    this.vel = { x: 0, y: 0 };
    this.root = {
      x: hop.from.x + (hop.to.x - hop.from.x) * e,
      y: hop.from.y + (hop.to.y - hop.from.y) * e - Math.sin(Math.PI * hop.t) * hop.height,
    };
    this.rotVel += (-this.rot * 90 - this.rotVel * 16) * dt;
    this.rot += this.rotVel * dt;
    if (hop.t < 1) return;
    this.hop = null;
    if (hop.onto === "seat") {
      this.seat = { ...hop.to };
      this.ch.squash.kick(2.4);
      return;
    }
    // 落到地上：脚踩实，接着去要去的地方。
    this.ch.squash.kick(3);
    this.ch.crouch.kick(14);
    for (const side of SIDES) {
      const foot = this.feet[side];
      const end = this.geometry.legs[side].end;
      foot.planted = { x: end.x, y: this.floorAt(end.x) };
      foot.stepping = false;
    }
    if (this.pendingWalk !== null) {
      this.walkTarget = this.pendingWalk;
      this.pendingWalk = null;
    }
  }

  private stepHeld(dt: number): void {
    this.heldClock += dt;
    // 抓点平滑跟随光标并估计速度/加速度。
    const prevVel = this.pivotVel;
    const next = mix(this.pivot, this.pivotTarget, 1 - Math.exp(-dt * 40));
    const vel = { x: (next.x - this.pivot.x) / dt, y: (next.y - this.pivot.y) / dt };
    const acc = { x: (vel.x - prevVel.x) / dt, y: (vel.y - prevVel.y) / dt };
    this.pivotAcc = mix(this.pivotAcc, acc, 0.3);
    this.pivotVel = vel;
    this.pivot = next;

    // 吊到自己手上：抓点在身体上挪向那只手（世界位置不动，身体跟着挪）。
    const hang = this.hang;
    if (hang) {
      hang.t = Math.min(1, hang.t + dt / hang.duration);
      this.grabLocal = mix(hang.from, hang.to, smoothstep(0, 1, hang.t));
    }

    // 刚体单摆：重力 + 抓点加速度产生的惯性力矩 + 阻尼。
    const arm = rotate(sub(this.comLocal(), this.grabLocal), this.rot);
    const len2 = arm.x * arm.x + arm.y * arm.y + 40;
    const gravity = cross(arm, { x: 0, y: GRAVITY }) / len2;
    const inertia = cross(arm, { x: -this.pivotAcc.x, y: -this.pivotAcc.y }) / len2;
    let alpha = gravity + inertia - this.rotVel * 2.2;
    // 自己吊着：腰上使着劲，身子半挺着（单手吊着只斜十来度），晃两下就停。
    if (hang) alpha += -wrapAngle(this.rot) * HANG_STIFFNESS - this.rotVel * HANG_DAMPING;
    this.rotVel += alpha * dt;
    this.rot += this.rotVel * dt;
    this.root = sub(this.pivot, rotate(this.grabLocal, this.rot));
    // 拎着往下按时脚不能穿过地面：整体上移（抓点也跟着，相当于被地面顶住）。
    const feetY = this.root.y + GROUND_OFFSET * this.scale * Math.cos(this.rot);
    const floor = this.floorAt(this.root.x);
    if (feetY > floor) {
      const push = feetY - floor;
      this.root.y -= push;
      this.pivot.y -= push;
      this.pivotVel.y = Math.min(0, this.pivotVel.y);
      this.floorPinGrace = 0.55;
    } else {
      this.floorPinGrace = Math.max(0, this.floorPinGrace - dt);
    }
    // 竖直加速度拉伸身体。
    this.ch.squash.kick(clamp(this.pivotAcc.y * 0.00045, -0.6, 0.6));
  }

  /** 身体（轮廓 + 腿）相对根点的范围，取自上一帧几何（含拉伸与旋转）。 */
  private bodyExtent(): { x0: number; y0: number; x1: number; y1: number } {
    const g = this.geometry;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const pts of [g.contour, g.legs.L.points, g.legs.R.points]) {
      for (const p of pts) {
        x0 = Math.min(x0, p.x);
        y0 = Math.min(y0, p.y);
        x1 = Math.max(x1, p.x);
        y1 = Math.max(y1, p.y);
      }
    }
    return { x0: x0 - this.root.x, y0: y0 - this.root.y, x1: x1 - this.root.x, y1: y1 - this.root.y };
  }

  private stepAir(dt: number): void {
    const ext = this.bodyExtent();
    const prevX = this.root.x;
    this.vel.y += GRAVITY * dt;
    this.vel.x *= 1 - 0.18 * dt;
    this.root = add(this.root, { x: this.vel.x * dt, y: this.vel.y * dt });
    this.rotVel += (-this.rot * 14 - this.rotVel * 1.6) * dt;
    this.rot += this.rotVel * dt;
    const edges = this.env.edges;
    // 天花板（屏幕顶）是硬边界：往上撞到就弹回；下落中翻跟头把腿或头甩上去也不能出屏。
    const ceiling = (edges?.top ?? this.env.ceilingY ?? 0) + 4;
    if (this.root.y + ext.y0 < ceiling) {
      this.root.y = ceiling - ext.y0;
      if (this.vel.y < 0) {
        this.vel.y = Math.abs(this.vel.y) * 0.35;
        this.ch.squash.kick(2.5);
      }
    }
    // 左右墙：全屏时按整个身体算（侧着飞也不出屏），旧的摊位小窗按根点算。
    const wallL = edges ? edges.left + 2 - ext.x0 : (this.env.airMinX ?? this.env.minX);
    const wallR = edges ? edges.right - 2 - ext.x1 : (this.env.airMaxX ?? this.env.maxX);
    if (this.root.x < wallL) {
      this.root.x = wallL;
      this.vel.x = Math.abs(this.vel.x) * 0.45;
    } else if (this.root.x > wallR) {
      this.root.x = wallR;
      this.vel.x = -Math.abs(this.vel.x) * 0.45;
    }
    const feetY = this.root.y + GROUND_OFFSET * this.scale * Math.cos(this.rot);
    const floor = this.floorAt(this.root.x);
    if (feetY > floor + 5 && this.floorAt(prevX) > floor + 2) {
      // 贴着屏幕地面横着飞进摊位：撞上的是桌子侧面，弹回去，而不是瞬移到桌子后排的地面上。
      this.root.x = prevX;
      this.vel.x = -this.vel.x * 0.4;
      this.ch.squash.kick(1.5);
    } else if (feetY >= floor && this.vel.y > 0) {
      this.land();
    }
  }

  private land(): void {
    const impact = this.vel.y;
    this.mode = "ground";
    this.root.y = this.floorAt(this.root.x) - GROUND_OFFSET * this.scale;
    this.vel = { x: this.vel.x * 0.35, y: 0 };
    this.ch.squash.kick(clamp(impact * 0.011, 0.5, 7));
    this.ch.crouch.kick(clamp(impact * 0.06, 2, 40));
    for (const side of SIDES) {
      const foot = this.feet[side];
      const end = this.geometry.legs[side].end;
      foot.planted = { x: end.x, y: this.floorAt(end.x) };
      foot.stepping = false;
    }
    this.events.landed?.(impact, { ...this.root });
  }

  private autoHandTarget(side: Side): Vec2 {
    const gesture = GESTURES[this.expression.gesture ?? "rest"][side];
    if (gesture) return this.holdPoint(side, gesture);
    return this.env.restHand?.(side, this) ?? this.hangingHand(side);
  }

  /**
   * 从肩膀自然垂下（母版里手和肩的相对位置），带一点随呼吸的摆动；身子怎么弯、怎么仰，手臂都是这样垂着。
   * 走路时和同侧的腿反着摆。
   */
  private hangingHand(side: Side): Vec2 {
    const { shoulder, restHand } = ARMS[side];
    const at = this.shoulderNow(side);
    const sway = noise1(this.time * 0.5 + (side === "L" ? 3 : 17), 29) * 1.6;
    const stride = this.mode === "ground" && !this.seat && !this.hop ? clamp(Math.abs(this.vel.x) / WALK_SPEED, 0, 1.3) : 0;
    const swing = stride > 0 ? clamp(this.pose.feet[side].x - this.desiredFoot(side).x, -11, 11) * ARM_SWING * stride : 0;
    return {
      x: at.x + (restHand.x - shoulder.x + sway) * this.ch.facing.y * this.scale - swing,
      y: at.y + (restHand.y - shoulder.y) * this.scale,
    };
  }

  /**
   * 身体局部的一点现在在世界里的哪儿。落在身体里面的是手贴着自己（肚子、领带、后脑勺），跟着身上的那一点走；
   * 落在外面的是手端着、举着，跟着肩膀走：弯腰、后仰、压扁把肩膀带到哪儿，手就跟到哪儿，
   * 手臂弯多少、朝哪边一直是摆好的那个样子，不会一弯腰就折死、一后仰就绷直。
   */
  private holdPoint(side: Side, local: Vec2): Vec2 {
    if (pointInPolygon(local, RESTING_BODY)) return this.localToWorld(this.deformer.map(local));
    const anchor = shoulderAnchor(side, this.pose);
    const arm = { x: (local.x - anchor.x) * this.ch.facing.y * this.scale, y: (local.y - anchor.y) * this.scale };
    return add(this.shoulderNow(side), rotate(arm, this.rot));
  }

  /** 肩膀这一刻的位置：几何是上一步解的，跟着身体这一步的平移和转动挪过来。 */
  private shoulderNow(side: Side): Vec2 {
    const { root, rot } = this.pose;
    return add(this.root, rotate(sub(this.geometry.shoulders[side], root), this.rot - rot));
  }

  /**
   * 手臂该画在身前还是身后（`behind`）。和身体叠着的时候换，叠着的那一截会凭空冒出来、或者凭空不见；
   * 所以先垂到身体外侧，整条手臂都让开了（从胸口伸出来的肩膀也回到背后了）再换。返回换好了没有：没换好就先别去够目标。
   */
  private settleLayer(side: Side, behind: boolean, dt: number): boolean {
    if (this.pose.behind[side] === behind) {
      this.layerWait[side] = 0;
      return true;
    }
    this.layerWait[side] += dt;
    if (side === "L" && this.ch.tuck.y > TUCK_MIN) return false;
    const clear = this.overBody(side) <= LAYER_CLEAR * this.scale;
    const down = behind || this.limp[side].active || distance(this.hands[side].value, this.hangingHand(side)) < LAYER_DOWN * this.scale;
    if (!(clear && down) && this.layerWait[side] < LAYER_PATIENCE) return false;
    this.pose.behind[side] = behind;
    this.layerWait[side] = 0;
    return true;
  }

  /** 让到身体外侧：手臂垂着，和身体叠着多长就再往外让出两倍（深弯着腰时，垂着的手臂也贴在后背上）。 */
  private asideHand(side: Side): Vec2 {
    const hand = this.hangingHand(side);
    const more = Math.min(this.overBody(side) * 2, ASIDE_MOST * this.scale);
    return { x: hand.x + outwardOf(side, this.mirror) * more, y: hand.y };
  }

  /** 手臂有多长一截和身体叠着。 */
  private overBody(side: Side): number {
    const { arms, contour } = this.geometry;
    const { points } = arms[side];
    let long = 0;
    for (let i = 1; i < points.length; i += 1) {
      if (pointInPolygon(mix(points[i - 1], points[i], 0.5), contour)) long += distance(points[i - 1], points[i]);
    }
    return long;
  }

  /** 手臂软着时受的加速度：平常就是重力；飞在空中还往头顶外侧使劲、来回乱挥。 */
  private limpPull(side: Side): Vec2 {
    const out = outwardOf(side, this.mirror);
    if (this.mode !== "air") return { x: GRAVITY * LIMP_SPLAY * out * Math.cos(this.rot), y: GRAVITY };
    const swing = noise1(this.time * 3.1 + (side === "L" ? 0 : 9), 13) * FLAIL_SWING;
    const push = rotate({ x: Math.sin(0.7 + swing) * out * FLAIL_PUSH, y: -Math.cos(0.7 + swing) * FLAIL_PUSH }, this.rot);
    return { x: push.x, y: push.y + GRAVITY };
  }

  private stepHands(dt: number): void {
    const mirror = this.mirror;
    for (const side of SIDES) {
      const goal = this.handGoals[side];
      const shoulder = this.shoulderNow(side);
      const length = ARMS[side].length * this.scale;
      const limp = this.limp[side];
      if (goal.kind === "auto" && (this.mode !== "ground" || Math.abs(this.rot) > TUMBLING)) {
        // 双脚离地（或者刚摔下来还没站正）、这只手又没事干：手臂由重力和惯性带着甩。
        if (!limp.active) limp.start(shoulder, length / 2, mirror, this.hands[side].value, this.hands[side].velocity, this.pose.elbow[side]);
        limp.step(dt, shoulder, length / 2, mirror, this.limpPull(side));
        this.hands[side].reset(limp.hand, limp.velocity);
        this.handGoalPoints[side] = { ...limp.hand };
        this.handTargets[side] = { ...limp.hand };
        this.pose.elbow[side] = limp.elbowDir;
        // 甩着甩着总会离开身体，不急着换到身前。
        this.settleLayer(side, false, 0);
        continue;
      }
      limp.active = false;
      let target: Vec2;
      if (goal.kind === "world") target = goal.at();
      else if (goal.kind === "local") target = this.holdPoint(side, goal.at);
      else {
        target = this.autoHandTarget(side);
        this.hands[side].set(this.mode === "ground" ? SPRING.hold : SPRING.dangle);
      }
      this.handGoalPoints[side] = target;
      const behind = (goal.kind === "local" && goal.behind === true) || (side === "L" && (this.overrides.tuck ?? 0) > 0);
      const next = this.settleLayer(side, behind, dt) ? target : this.asideHand(side);
      const track = this.mode === "ground" && this.env.routeHand ? this.env.routeHand(side, next, this) : next;
      this.handTargets[side] = track;
      this.hands[side].step(dt, track);
      const hand = this.hands[side].value;
      const natural = elbowDirection(shoulder, hand, length, outwardOf(side, mirror), this.rot);
      this.pose.elbow[side] = turnElbow(this.pose.elbow[side], natural, shoulder, hand, length, ELBOW_TURN * dt);
    }
  }

  /** 身体总弯曲角为 `lean`（世界，+ 向 +x）时某侧肩点的世界坐标。 */
  private shoulderAtLean(side: Side, lean: number): Vec2 {
    const mirror = this.mirror;
    const table = LEAN_SHOULDERS[side];
    const f = clamp((lean * mirror - LEAN_MIN) / LEAN_STEP, 0, table.length - 1.001);
    const i = Math.floor(f);
    let p = mix(table[i], table[i + 1], f - i);
    const tuck = side === "L" ? clamp(this.ch.tuck.y, 0, 1) : 0;
    if (tuck > 0) p = mix(p, mix(LEAN_SHOULDERS.tucked[i], LEAN_SHOULDERS.tucked[i + 1], f - i), tuck);
    const s = this.scale;
    return add(this.root, rotate({ x: p.x * mirror * s, y: p.y * s }, this.rot));
  }

  /**
   * 弯腰量 = 让所有要够的世界点都落进“舒适臂展”（0.5–0.9 臂长）所需的最小附加弯曲（局部目标跟着肩膀走，弯腰帮不上忙）。
   * 每帧对 [-0.42, 0.42] 做一维搜索（查表，几十次乘加），结果限速逼近：
   * 目标远了马上弯下去，目标近了马上直起来——旧的积分器在目标变近后要好几秒才回正，
   * 期间肩膀压得太低，手反而够不到桌上的东西。
   */
  private updateReachLean(dt: number, baseLean: number): void {
    let desired = 0;
    if (this.mode === "ground") {
      const active = SIDES.filter((side) => this.handGoals[side].kind === "world");
      if (active.length > 0) {
        let bestCost = Number.POSITIVE_INFINITY;
        for (let k = -REACH_LEAN_MAX; k <= REACH_LEAN_MAX + 1e-9; k += 0.02) {
          let violation = 0;
          for (const side of active) {
            const reach = ARMS[side].length * this.scale;
            const d = distance(this.shoulderAtLean(side, baseLean + k), this.handGoalPoints[side]);
            violation += Math.max(0, d - reach * 0.9) + Math.max(0, reach * 0.5 - d);
          }
          const cost = violation * 100 + Math.abs(k);
          if (cost < bestCost) {
            bestCost = cost;
            desired = k;
          }
        }
      }
    }
    this.reachLean = approach(this.reachLean, desired, 1.4 * dt);
  }

  private stepFeet(dt: number): void {
    const mirror = this.mirror;
    if (this.mode !== "ground" || this.hop || this.seat) {
      const sittingStill = this.seat !== null && this.hop === null;
      for (const side of SIDES) {
        const foot = this.feet[side];
        const hip = this.geometry.hips[side];
        let target: Vec2;
        let toe = 0.9;
        if (sittingStill) {
          // 坐在凳子上：腿从凳沿往前下方伸着、几乎伸直（膝盖朝前），左右交替悠荡，脚尖悬空不着地。
          const phase = side === "L" ? 0 : Math.PI;
          const swing = Math.sin(this.time * 2.6 + phase) * 5 * this.legSwing + noise1(this.time * 0.7 + (side === "L" ? 0 : 4), 41) * 1.2;
          const len = LEGS[side].length * this.scale;
          target = { x: hip.x + (11 + swing) * mirror * this.scale, y: hip.y + len * 0.86 - Math.abs(swing) * 0.35 * this.scale };
          // 座位矮（工位的转椅）、腿够得着地时：脚踩在地上、脚掌放平，悠荡只剩在地上挪一挪。
          // 摊位的高凳够不着地，离地还远，这里不起作用。
          const ground = this.floorAt(target.x);
          toe = 0.55 * (1 - smoothstep(-3, 0, target.y - ground));
          target.y = Math.min(target.y, ground);
        } else {
          const swing = noise1(this.time * 2.3 + (side === "L" ? 0 : 5), 31) * 4;
          target = { x: hip.x + LEGS[side].restFoot.x * 0.25 * mirror + swing, y: hip.y + LEGS[side].length * this.scale * DANGLE_REACH };
        }
        const placed = foot.air.step(dt, target);
        // 弹簧过冲也不能把脚踩进地里。
        if (sittingStill) placed.y = Math.min(placed.y, this.floorAt(placed.x));
        this.pose.feet[side] = placed;
        this.pose.footAngle[side] = mirror > 0 ? toe : Math.PI - toe;
        this.pose.legBend[side] = this.kneeSide(side);
      }
      return;
    }
    const walking = this.walkTarget !== null || Math.abs(this.vel.x) > 4;
    const anyStepping = SIDES.some((s) => this.feet[s].stepping);
    // 离理想落脚点最远的那只脚先迈：行走时自然左右交替。
    const order = [...SIDES].sort((a, b) => this.footOffset(b) - this.footOffset(a));
    for (const side of order) {
      const foot = this.feet[side];
      if (!foot.stepping && !anyStepping) {
        const desired = this.desiredFoot(side);
        const threshold = walking ? lerp(4, TIPTOE.threshold, this.onToes) : 7;
        if (Math.abs(foot.planted.x - desired.x) > threshold) {
          foot.stepping = true;
          foot.from = { ...foot.planted };
          const lead = clamp(this.vel.x * 0.13, -6 * this.pace, 6 * this.pace);
          foot.to = { x: desired.x + lead, y: this.floorAt(desired.x + lead) };
          foot.t = 0;
          foot.duration = lerp(walking ? 0.17 / Math.sqrt(this.pace) : 0.2, TIPTOE.duration, this.onToes);
          break;
        }
      }
    }
    for (const side of SIDES) {
      const foot = this.feet[side];
      if (foot.stepping) {
        foot.t = Math.min(1, foot.t + dt / foot.duration);
        const e = smoothstep(0, 1, foot.t);
        const lift = Math.sin(Math.PI * foot.t) * lerp(walking ? 5 : 3.5, TIPTOE.lift, this.onToes) * this.scale;
        this.pose.feet[side] = { x: foot.from.x + (foot.to.x - foot.from.x) * e, y: foot.from.y + (foot.to.y - foot.from.y) * e - lift };
        if (foot.t >= 1) {
          foot.stepping = false;
          foot.planted = { ...foot.to };
          this.events.step?.(side, foot.planted);
        }
      } else {
        foot.planted.y = this.floorAt(foot.planted.x);
        this.pose.feet[side] = { ...foot.planted };
      }
      // 踮着脚：脚尖点地，脚跟抬起来（脚的位置按脚跟算，抬多高由脚有多长算出来，脚尖正好碰着地）。
      const toe = TIPTOE.toe * this.onToes;
      this.pose.feet[side].y -= Math.sin(toe) * LEGS[side].footLength * this.scale;
      foot.air.reset(this.pose.feet[side]);
      this.pose.footAngle[side] = mirror > 0 ? toe : Math.PI - toe;
      this.pose.legBend[side] = this.kneeSide(side);
    }
  }

  /**
   * 膝盖朝嘴所在的一侧（身体前方）鼓起，像人的膝盖。“前方”按面朝方向和整体旋转算，
   * 所以站、走、坐、悬空、倒挂时腿搭在身上，膝盖都在嘴那一侧；腿几乎朝正前方伸时带滞回，不来回翻。
   * （以前站立和走路固定取 `+mirror`，腿朝下时膝盖朝后，成了反关节。）
   */
  private kneeSide(side: Side): number {
    const forward = rotate({ x: this.mirror, y: 0 }, this.rot);
    return chooseBend(this.pose.legBend[side], this.geometry.hips[side], this.pose.feet[side], forward);
  }

  private desiredFoot(side: Side): Vec2 {
    const x = this.root.x + LEGS[side].restFoot.x * this.mirror * this.scale;
    return { x, y: this.floorAt(x) };
  }

  private footOffset(side: Side): number {
    return Math.abs(this.feet[side].planted.x - this.desiredFoot(side).x);
  }

  private compose(): void {
    const p = this.pose;
    const c = this.ch;
    p.root = { ...this.root };
    p.rot = this.rot;
    p.facing = c.facing.y;
    p.squash = c.squash.y + Math.sin(this.breathPhase) * BREATH * c.breath.y;
    p.brace = c.brace.y;
    p.tuck = c.tuck.y;
    p.headTilt = c.headTilt.y;
    p.lookX = c.lookX.y;
    p.lookY = c.lookY.y;
    p.eyeOpen = c.eyeOpen.y;
    p.eyeCurve = c.eyeCurve.y;
    p.eyeSlant = c.eyeSlant.y;
    p.eyeSize = c.eyeSize.y;
    p.lid = c.lid.y;
    p.lidSlant = c.lidSlant.y;
    p.mouthOpen = Math.max(0, c.mouthOpen.y);
    p.mouthWide = c.mouthWide.y;
    p.smile = c.smile.y;
    p.grip = { L: c.gripL.y, R: c.gripR.y };
    p.spread = { L: c.spreadL.y, R: c.spreadR.y };
    p.point = { L: c.pointL.y, R: c.pointR.y };
    p.fingers = { L: c.fingersL.y, R: c.fingersR.y };
    for (const side of SIDES) p.fingerAngle[side] = Math.atan2(Math.sin(this.fingerAim[side]), Math.cos(this.fingerAim[side]) * this.mirror) + this.rot;
    p.hands = { L: this.hands.L.value, R: this.hands.R.value };
    if (this.pillow && this.seat) this.leanOnPillow(this.pillow);
    else if (this.pillow?.leaving) this.pillow = null;
    p.lean = c.lean.y;
    this.geometry = solveCharacter(p, this.deformer);
  }

  /**
   * 头碰着枕着的东西就不能再往前弯：按这一刻的压扁和歪头，把弯腰角解到下巴正好碰着为止
   * （割线法，一两步就到；没碰着只算一次）。弹簧停在接触的地方、往下的速度清零：是落在上面，不是陷进去再弹出来。
   */
  private leanOnPillow(pillow: NonNullable<CharacterMotor["pillow"]>): void {
    const { lean } = this.ch;
    const y = pillow.height();
    let over = this.headLow(lean.y) - y;
    pillow.touching = over > -0.3;
    if (pillow.leaving && over < -PILLOW_CLEAR * this.scale && lean.v * pillow.drop <= 0) this.pillow = null;
    if (over <= 0) return;
    for (let i = 0; i < 4 && Math.abs(over) > 0.01; i += 1) {
      const next = lean.y - over / pillow.drop;
      const left = this.headLow(next) - y;
      const drop = (left - over) / (next - lean.y);
      if (drop * pillow.drop > 0) pillow.drop = drop;
      lean.y = next;
      over = left;
    }
    if (lean.v * pillow.drop > 0) lean.v = 0;
  }

  /**
   * 弯腰角是 `lean` 时，头最低的那一点（往前趴着就是下巴，张着嘴就是下唇）在世界里多高；别的都按这一刻的姿态。
   * 只算脸：轮廓从后背绕过头顶到下唇为止。下巴底下那截脖子压在桌沿后面，看不见。
   */
  private headLow(lean: number): number {
    const p = this.pose;
    this.deformer.setup({ ...p, lean: lean * this.mirror, headTilt: p.headTilt * this.mirror });
    const { points, rest, lipEnd } = buildBodyContour(this.deformer, p);
    let low = Number.NEGATIVE_INFINITY;
    for (let i = 0; i <= lipEnd; i += 1) if (-rest[i].y >= NECK_HEIGHT * BODY_HEIGHT) low = Math.max(low, points[i].y);
    return p.root.y + low * p.scale;
  }

  /** 当前所有标记强度（供渲染）。 */
  markValues(): Record<MarkId, number> {
    return Object.fromEntries(MARK_IDS.map((m) => [m, Math.max(0, this.marks[m].y)])) as Record<MarkId, number>;
  }
}
