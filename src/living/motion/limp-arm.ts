import { approach, distance, rotate, sub, wrapAngle, type Vec2 } from "../core/math";
import { ELBOW_TURN, elbowTwist, twistElbow, type Dir3 } from "../rig/arm";

const DEG = Math.PI / 180;
/** 肘能折多少（弧度）：伸到头也留一点，绝不往反方向折；折到底停住。 */
const MIN_FLEX = 7 * DEG;
const MAX_FLEX = 135 * DEG;
/** 不使劲时肘自己弯着这么多，偏开了以多快（每秒）回来。 */
const EASY_FLEX = 24 * DEG;
const EASY_RATE = 2.4;
/** 空气和关节的阻尼（每秒）：停下来以后晃两三下就垂稳。 */
const DRAG = 1.9;
/** 甩得再狠，手和肘的速度也有个头（世界单位/秒）。 */
const MAX_SPEED = 1500;
/** 碰到肘的限位时，前臂让一大半，剩下的由上臂让。 */
const UPPER_SHARE = 0.3;
const ROUNDS = 6;

/**
 * 没使劲的手臂（被拎着、甩着的时候）：两段骨头挂在肩上，重力和惯性带着它甩。
 *
 * 以前是给手一根很软的弹簧，追着肩膀下面的一个点荡：手离肩多远没人管，甩起来手臂忽长忽短、来回翻肘。
 * 现在骨头长度不变，肘是单向的铰链：只能往前折，伸到头就停住，所以怎么甩都不会反关节。
 */
export class LimpArm {
  active = false;
  hand: Vec2 = { x: 0, y: 0 };
  elbow: Vec2 = { x: 0, y: 0 };
  private handWas: Vec2 = { x: 0, y: 0 };
  private elbowWas: Vec2 = { x: 0, y: 0 };
  private forward = 1;
  private dt = 1 / 120;
  /** 画出来的肘比骨头的肘还差着多少（绕着“肩—手”的轴，弧度）。 */
  private twist = 0;
  /** 画出来的肘朝哪边（世界坐标，z 朝着镜头）。 */
  elbowDir: Dir3 = { x: 0, y: 1, z: 0 };

  /**
   * 手从现在的位置和速度接着甩。骨头的肘直接摆在关节允许的那一侧：这样头一步就没有要纠正的，手不会一跳。
   * 原来朝 `elbow` 那边（比如朝外撑着）的，画出来的肘慢慢转过去；转完以后就是骨头的肘，甩得再快也不会落在后面、看着像反了。
   */
  start(shoulder: Vec2, bone: number, forward: number, hand: Vec2, velocity: Vec2, elbow: Dir3): void {
    this.active = true;
    this.forward = forward;
    const back = this.elbowSide(shoulder, forward, hand);
    this.twist = elbowTwist(back, elbow, shoulder, hand, bone * 2);
    this.elbowDir = elbow;
    const half = Math.min(distance(shoulder, hand) / 2, bone);
    const out = Math.sqrt(bone * bone - half * half);
    this.elbow = { x: (shoulder.x + hand.x) / 2 + back.x * out, y: (shoulder.y + hand.y) / 2 + back.y * out };
    this.hand = { ...hand };
    this.elbowWas = { x: this.elbow.x - velocity.x * 0.5 * this.dt, y: this.elbow.y - velocity.y * 0.5 * this.dt };
    this.handWas = { x: hand.x - velocity.x * this.dt, y: hand.y - velocity.y * this.dt };
  }

  /** 肘只往前折，所以总在“肩—手”连线靠身后的那一边：那一边的单位方向。 */
  private elbowSide(shoulder: Vec2, forward: number, hand: Vec2): Dir3 {
    const d = Math.max(1e-6, distance(shoulder, hand));
    return { x: (-(hand.y - shoulder.y) / d) * forward, y: ((hand.x - shoulder.x) / d) * forward, z: 0 };
  }

  /** 手现在的速度（重新使上劲时，手的弹簧从这里接过去）。 */
  get velocity(): Vec2 {
    return { x: (this.hand.x - this.handWas.x) / this.dt, y: (this.hand.y - this.handWas.y) / this.dt };
  }

  /** 连同参考系一起平移。 */
  shiftX(dx: number): void {
    for (const p of [this.elbow, this.hand, this.elbowWas, this.handWas]) p.x += dx;
  }

  /** 推进一步：肩在 `shoulder`，每段骨头长 `bone`，身体的前方在画面的 `forward` 边（±1），手臂受的加速度是 `gravity`。 */
  step(dt: number, shoulder: Vec2, bone: number, forward: number, gravity: Vec2): void {
    // 转过身去了：前后对调，肘也跟着换一边。
    if (forward !== this.forward) this.start(shoulder, bone, forward, this.hand, this.velocity, this.elbowDir);
    this.dt = dt;
    const keep = Math.exp(-DRAG * dt);
    this.elbow = this.drift(this.elbow, this.elbowWas, keep, gravity, dt);
    this.hand = this.drift(this.hand, this.handWas, keep, gravity, dt);
    for (let i = 0; i < ROUNDS; i += 1) this.constrain(shoulder, bone, forward);
    const flex = this.flex(shoulder, forward);
    this.bend(shoulder, bone, forward, (flex - EASY_FLEX) * (1 - Math.exp(-EASY_RATE * dt)), 0);
    this.twist = approach(this.twist, 0, ELBOW_TURN * dt);
    this.elbowDir = twistElbow(this.elbowSide(shoulder, forward, this.hand), shoulder, this.hand, bone * 2, this.twist);
  }

  /** 位置式积分：速度就是这一步和上一步的位置差。`was` 顺便记成这一步的起点。 */
  private drift(p: Vec2, was: Vec2, keep: number, gravity: Vec2, dt: number): Vec2 {
    let vx = ((p.x - was.x) / dt) * keep + gravity.x * dt;
    let vy = ((p.y - was.y) / dt) * keep + gravity.y * dt;
    const speed = Math.hypot(vx, vy);
    if (speed > MAX_SPEED) {
      vx *= MAX_SPEED / speed;
      vy *= MAX_SPEED / speed;
    }
    was.x = p.x;
    was.y = p.y;
    return { x: p.x + vx * dt, y: p.y + vy * dt };
  }

  private constrain(shoulder: Vec2, bone: number, forward: number): void {
    // 前臂：肘和手一人让一半。
    const long = Math.max(1e-6, distance(this.elbow, this.hand));
    const k = ((long - bone) / long) * 0.5;
    const d = sub(this.hand, this.elbow);
    this.elbow = { x: this.elbow.x + d.x * k, y: this.elbow.y + d.y * k };
    this.hand = { x: this.hand.x - d.x * k, y: this.hand.y - d.y * k };
    // 上臂：肩是钉住的。
    this.elbow = onCircle(shoulder, this.elbow, bone);
    this.hand = onCircle(this.elbow, this.hand, bone);
    // 肘的限位：离哪头近就回到哪头。
    const flex = this.flex(shoulder, forward);
    if (flex >= MIN_FLEX && flex <= MAX_FLEX) return;
    const low = wrapAngle(flex - MIN_FLEX);
    const high = wrapAngle(flex - MAX_FLEX);
    this.bend(shoulder, bone, forward, Math.abs(low) < Math.abs(high) ? low : high, UPPER_SHARE);
  }

  /** 肘往前折了多少（弧度）：负数就是反关节。 */
  private flex(shoulder: Vec2, forward: number): number {
    const upper = Math.atan2(this.elbow.y - shoulder.y, this.elbow.x - shoulder.x);
    const fore = Math.atan2(this.hand.y - this.elbow.y, this.hand.x - this.elbow.x);
    return wrapAngle((upper - fore) * forward);
  }

  /** 把肘的弯折减少 `amount`：上臂转 `share` 那么多，其余由前臂转。 */
  private bend(shoulder: Vec2, bone: number, forward: number, amount: number, share: number): void {
    const upper = rotate(sub(this.elbow, shoulder), -amount * forward * share);
    const fore = rotate(sub(this.hand, this.elbow), amount * forward * (1 - share));
    this.elbow = onCircle(shoulder, { x: shoulder.x + upper.x, y: shoulder.y + upper.y }, bone);
    this.hand = onCircle(this.elbow, { x: this.elbow.x + fore.x, y: this.elbow.y + fore.y }, bone);
  }
}

/** `p` 拉回到以 `center` 为圆心、`radius` 为半径的圆上。 */
function onCircle(center: Vec2, p: Vec2, radius: number): Vec2 {
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  const d = Math.hypot(dx, dy);
  return d > 1e-6 ? { x: center.x + (dx / d) * radius, y: center.y + (dy / d) * radius } : { x: center.x, y: center.y + radius };
}
