import type { Vec2 } from "./math";

/**
 * 二阶动力学（second-order dynamics）参数。
 *
 *   y + k1·y' + k2·y'' = x + k3·x'
 *
 * - `f`：自然频率（Hz）——反应速度。
 * - `z`：阻尼比——0 永远振荡，0~1 过冲回弹，1 临界阻尼，>1 迟缓。
 * - `r`：初始响应——0 先慢后快；1 立即跟随；>1 冲过头；<0 先反向（预备动作 anticipation）。
 *
 * 同一个公式同时给出“预备—主动作—过冲—回稳”四个动画原则，因此动作作者只需要给目标，
 * 不需要再手写每一帧的缓动或补间。参考 t3ssel8r《Giving Personality to Procedural Animations》。
 */
export interface SpringSpec {
  f: number;
  z: number;
  r: number;
}

/** 常用手感预设。名字描述的是“像什么”，便于动作脚本直接引用。 */
export const SPRING = {
  /** 默认表情/姿态过渡：干脆、轻微过冲。 */
  face: { f: 3.2, z: 0.62, r: 0.4 },
  /** 眨眼、惊吓等需要瞬间完成的通道。 */
  blink: { f: 9, z: 1, r: 1 },
  /** 嘴型：说话时的开合。 */
  mouth: { f: 6, z: 0.55, r: 0.6 },
  /** 视线跳动（saccade）：很快且几乎不过冲。 */
  eyes: { f: 7, z: 0.9, r: 1.2 },
  /** 身体倾斜：柔软、有重量。 */
  body: { f: 1.6, z: 0.45, r: 0 },
  /** 挤压拉伸：明显的果冻回弹。 */
  squash: { f: 2.6, z: 0.28, r: 0 },
  /** 手伸向目标：先有一点预备后摆，再干脆到位。 */
  reach: { f: 2.1, z: 0.78, r: -0.15 },
  /** 手在目标附近的细调与持物移动。 */
  hold: { f: 2.6, z: 0.9, r: 0 },
  /** 快速手势（挥手、敲击）。 */
  gesture: { f: 4.2, z: 0.5, r: 0.8 },
  /** 被拎起时四肢晃荡。 */
  dangle: { f: 2.0, z: 0.22, r: 0 },
  /** 转身：快速翻面。 */
  turn: { f: 3.8, z: 0.85, r: 0.3 },
  /** 转椅带着人滑过去：蹬一下、溜过去、停稳。 */
  roll: { f: 0.95, z: 0.85, r: 0 },
  /** 道具旋转对齐到手。 */
  propTurn: { f: 3, z: 0.8, r: 0 },
  /** 气泡、标记弹出。 */
  pop: { f: 3.4, z: 0.42, r: 1.6 },
} satisfies Record<string, SpringSpec>;

export class Dyn1 {
  y: number;
  v = 0;
  private xp: number;
  private k1 = 0;
  private k2 = 0;
  private k3 = 0;
  private spec: SpringSpec;

  constructor(spec: SpringSpec, x0 = 0) {
    this.y = x0;
    this.xp = x0;
    this.spec = spec;
    this.applySpec(spec);
  }

  /** 切换手感。可以在运动中途切换，不会产生跳变。 */
  set(spec: SpringSpec): void {
    if (spec === this.spec) return;
    this.spec = spec;
    this.applySpec(spec);
  }

  private applySpec({ f, z, r }: SpringSpec): void {
    const w = 2 * Math.PI * f;
    this.k1 = z / (Math.PI * f);
    this.k2 = 1 / (w * w);
    this.k3 = (r * z) / w;
  }

  /** 推进一步。`x` 为目标；`xd` 为目标速度（缺省按差分估计）。 */
  step(dt: number, x: number, xd?: number): number {
    if (dt <= 0) return this.y;
    const xdot = xd ?? (x - this.xp) / dt;
    this.xp = x;
    // 半隐式欧拉 + k2 稳定性下限：任意帧率下都不会发散。
    const k2s = Math.max(this.k2, (dt * dt) / 2 + (dt * this.k1) / 2, dt * this.k1);
    this.y += dt * this.v;
    this.v += (dt * (x + this.k3 * xdot - this.y - this.k1 * this.v)) / k2s;
    return this.y;
  }

  reset(x: number, v = 0): void {
    this.y = x;
    this.xp = x;
    this.v = v;
  }

  /** 冲量：直接改速度。用于惊吓、落地、被戳等“外力”，回稳由弹簧自己完成。 */
  kick(dv: number): void {
    this.v += dv;
  }

  /** 连同参考系一起平移 `d`（当前值和上一步的目标一起挪，速度不变）：被别的东西带着走时，相对的运动照旧。 */
  shift(d: number): void {
    this.y += d;
    this.xp += d;
  }
}

export class Dyn2 {
  readonly x: Dyn1;
  readonly y: Dyn1;

  constructor(spec: SpringSpec, p0: Vec2) {
    this.x = new Dyn1(spec, p0.x);
    this.y = new Dyn1(spec, p0.y);
  }

  get value(): Vec2 {
    return { x: this.x.y, y: this.y.y };
  }

  get velocity(): Vec2 {
    return { x: this.x.v, y: this.y.v };
  }

  set(spec: SpringSpec): void {
    this.x.set(spec);
    this.y.set(spec);
  }

  step(dt: number, target: Vec2): Vec2 {
    this.x.step(dt, target.x);
    this.y.step(dt, target.y);
    return this.value;
  }

  reset(p: Vec2, v: Vec2 = { x: 0, y: 0 }): void {
    this.x.reset(p.x, v.x);
    this.y.reset(p.y, v.y);
  }

  kick(dv: Vec2): void {
    this.x.kick(dv.x);
    this.y.kick(dv.y);
  }

  shift(d: Vec2): void {
    this.x.shift(d.x);
    this.y.shift(d.y);
  }
}
