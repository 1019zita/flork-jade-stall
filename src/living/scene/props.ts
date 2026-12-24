import { Dyn1, Dyn2, SPRING } from "../core/dynamics";
import { add, rotate, sub, wrapAngle, type Vec2 } from "../core/math";
import type { CharacterMotor } from "../motion/motor";
import type { Side } from "../rig/flork-model";
import type { Sprite, SpriteStore } from "../render/images";

/** 台面工具（固定集合）。玉料工件是动态生成的 `JadePiece`，也继承 `Prop`。 */
export type ToolId = "flashlight" | "magnifier" | "cutter" | "marker" | "spray" | "grinder" | "tray";

/** 道具的“可抓取定义”：贴图上的握点与朝向，接触由此保证，而不是由每帧手调坐标保证。 */
export interface PropSpec {
  id: string;
  /** 贴图道具（SpriteStore 里的键）；程序化绘制的道具（玉料、磨头笔、托盘）没有贴图。 */
  sprite?: string;
  /** 世界单位 / 图像像素。 */
  scale: number;
  /** 握点（图像像素）。被拿着时它永远等于手的末端。 */
  grip: Vec2;
  /** 道具“前方”在图像中的角度：手电筒的光轴、放大镜手柄→镜片方向。 */
  axis: number;
  /** 初始静止位置（握点的世界坐标）与图像转角。 */
  home: Vec2;
  homeAngle: number;
  /** 不用时收在桌下（画在桌布后面）。 */
  stowed?: boolean;
  /** 被拿着且没有指定瞄准方向时，前方的默认局部角度（面朝 +x）。 */
  holdAim: number;
  /** 两只手端着走的大件（一摞工单、摊开的笔记本、一桶爆米花）：另一只手托在哪儿（图像像素），见 motion/action-library.ts 的 carry。 */
  support?: Vec2;
  /** 特征点（图像像素）：光源、镜片中心、石头中心等。 */
  points: Partial<Record<"lens" | "center" | "top" | "tip" | "nozzle" | "handle2" | "blade" | "seat" | "base", Vec2>>;
  /** 镜片半径（图像像素）。 */
  lensRadius?: number;
  /**
   * 外形范围（图像像素的若干点）。没有贴图的程序化道具靠它估计占地；
   * 有贴图的道具缺省用贴图的不透明包围盒。无渲染（测试）时也要能算，所以收在桌下的大件写在这里。
   */
  extent?: Vec2[];
}

/** 谁的哪只手拿着道具：几个角色可以互相递东西，道具始终跟着那只手。 */
export interface Hold {
  readonly motor: CharacterMotor;
  readonly side: Side;
  /**
   * 东西在这只手里相对持有者朝向的镜像：1 = 自己拿起来的（跟着他的朝向摆），
   * -1 = 从面对面的人手里接过来的（接手那一刻画面上不翻面，之后跟着他转身一起转）。
   */
  readonly flip: 1 | -1;
}

/** 世界坐标的轴对齐包围盒。 */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function boxOf(points: readonly Vec2[]): Box {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of points) {
    if (p.x < box.x0) box.x0 = p.x;
    if (p.x > box.x1) box.x1 = p.x;
    if (p.y < box.y0) box.y0 = p.y;
    if (p.y > box.y1) box.y1 = p.y;
  }
  return box;
}

/**
 * 场景道具。三种状态：放在桌上、被某只手拿着、被松开后飞回原位。
 *
 * 拿着时位置不经任何插值，直接取手的几何末端：手和道具在构造上就不可能分离，
 * 旧方案里“道具与手错位”的问题从数据结构层面消失。
 */
export class Prop {
  readonly spec: PropSpec;
  sprite: Sprite | null = null;
  /** 握点的世界坐标。 */
  pos: Vec2;
  /** 图像转角（世界）。 */
  angle: number;
  /** 水平缩放（随持有者转身连续翻面）。 */
  fx = 1;
  holder: Hold | null = null;
  /** 拿着时前方的目标世界角度；null 用默认持握角。 */
  aim: number | null = null;
  /** 拿着时让前方始终指向某个世界点（优先于 `aim`）。 */
  aimAt: (() => Vec2) | null = null;
  /** 手电筒是否打开。 */
  on = false;
  /** 石头被照亮时的透光程度（0–1）。 */
  readonly glow = new Dyn1(SPRING.face, 0);
  glowTarget = 0;
  /** 当前的静止位置（握点）与转角：放到哪里就停在哪里。 */
  rest: Vec2;
  restAngle: number;
  /** 收在桌下：画在桌子后面、不参与点击。 */
  stowed: boolean;
  /** 不再存在于场景中（被扫走的碎屑等）。 */
  gone = false;
  /** 当前握点（图像像素）。工件可以换握点：从顶上抓起、放下时仍以底部着桌。 */
  grip: Vec2;
  /**
   * 端着走的东西（去续杯的杯子）：动作收尾、被打断时不从手里拿走，这只手回到身体局部的这个位置端着它；
   * null = 平常的道具，一收尾就松手飞回原位。松手（{@link detach}）时清掉。
   */
  carriedAt: Vec2 | null = null;
  /** 放在别的道具上时，底下那件偏离它自己静止朝向的转角：静止转角从这里算起（托盘斜了，上面的东西跟着斜）。 */
  protected restTilt = 0;

  private readonly posDyn: Dyn2;
  private readonly angleDyn: Dyn1;
  /** 桌面震起的离桌高度和向上速度，独立于抓取与归位弹簧。 */
  private lift = 0;
  private riseSpeed = 0;
  /** 连续展开的目标角（避免跨越 ±π 时目标跳变 2π 造成弹簧冲击）。 */
  private angleGoal: number;

  constructor(spec: PropSpec) {
    this.spec = spec;
    this.grip = { ...spec.grip };
    this.pos = { ...spec.home };
    this.angle = spec.homeAngle;
    this.rest = { ...spec.home };
    this.restAngle = spec.homeAngle;
    this.stowed = spec.stowed ?? false;
    this.posDyn = new Dyn2(SPRING.hold, spec.home);
    this.angleDyn = new Dyn1(SPRING.propTurn, spec.homeAngle);
    this.angleGoal = spec.homeAngle;
  }

  /**
   * 换握点（不移动道具）：手要抓住的点变成新的握点，静止位置随之换算。
   */
  regrip(g: Vec2): void {
    const s = this.spec.scale;
    const fxs = Math.sign(this.fx) || 1;
    const world = this.toWorld(g);
    const d = rotate({ x: (g.x - this.grip.x) * s * fxs, y: (g.y - this.grip.y) * s }, this.restAngle);
    this.rest = { x: this.rest.x + d.x, y: this.rest.y + d.y };
    this.grip = { ...g };
    this.pos = world;
    this.lift = this.riseSpeed = 0;
    this.posDyn.reset(world);
  }

  /** 让局部点 `origin`（工件为底部中心）静止时落在 `base` 处所需的握点静止位置。 */
  restFor(base: Vec2, angle = 0, origin: Vec2 = { x: 0, y: 0 }): Vec2 {
    const s = this.spec.scale;
    const fxs = Math.sign(this.fx) || 1;
    const d = rotate({ x: (this.grip.x - origin.x) * s * fxs, y: (this.grip.y - origin.y) * s }, angle);
    return { x: base.x + d.x, y: base.y + d.y };
  }

  /** 立即放到某处（不经过弹簧）：生成新工件、切开后的两半各就各位。 */
  teleport(pos: Vec2, angle = this.restAngle): void {
    this.pos = { ...pos };
    this.rest = { ...pos };
    this.angle = angle;
    this.restAngle = angle;
    this.angleGoal = angle;
    this.lift = this.riseSpeed = 0;
    this.posDyn.reset(pos);
    this.angleDyn.reset(angle);
  }

  /** 配上贴图（没有贴图的不用管）。 */
  dress(store: SpriteStore): void {
    this.sprite = this.spec.sprite ? store.get(this.spec.sprite) : null;
  }

  get held(): boolean {
    return this.holder !== null;
  }

  /** 偏离自己静止朝向的转角（被拿着倾斜、被震得转起来）：放在它上面的东西跟着转这么多。 */
  get tilt(): number {
    return this.angle - (this.fx >= 0 ? this.restAngle : -this.restAngle);
  }

  /**
   * 被底下的东西带着走：底下那件这一步把它上面的一点从 `from` 挪到 `to`、又转了 `turn`，
   * 这件东西的位置、转角连同弹簧状态就原样跟着挪、跟着转（刚体，不滞后）；
   * 它自己相对底下那件的偏差（刚放上去还没落稳、被震起来）留在弹簧里，照常回稳。
   */
  protected carry(from: Vec2, to: Vec2, turn: number): void {
    const d = sub(add(to, rotate(sub(this.pos, from), turn)), this.pos);
    this.pos = add(this.pos, d);
    this.posDyn.shift(d);
    this.angle += turn;
    this.angleGoal += turn;
    this.angleDyn.shift(turn);
  }

  /** 是否已静止在原位（可以再次被抓取）。 */
  get resting(): boolean {
    const v = this.posDyn.velocity;
    return !this.held && !this.riseSpeed && !this.lift && Math.hypot(this.pos.x - this.rest.x, this.pos.y - this.rest.y) < 0.8 && Math.hypot(v.x, v.y) < 4;
  }

  attach(motor: CharacterMotor, side: Side, flip: 1 | -1 = 1): void {
    this.lift = this.riseSpeed = 0;
    this.holder = { motor, side, flip };
  }

  /**
   * 从别人手里接过来：接手这一刻画面上一点不变——握点换成接手的那只手底下的那一点（不跳），
   * 镜像按两人朝向的差别记下（面对面接过来不翻面）。
   */
  handTo(motor: CharacterMotor, side: Side): void {
    const facing = Math.sign(motor.channel("facing")) || 1;
    const flip = (Math.sign(this.fx) || 1) === facing ? 1 : -1;
    this.regrip(this.toImage(motor.handEnd(side)));
    this.attach(motor, side, flip);
  }

  /** 在这个角色手里（给了 `side` 就还要是那只手）。 */
  heldBy(motor: CharacterMotor, side?: Side): boolean {
    const h = this.holder;
    return h !== null && h.motor === motor && (side === undefined || h.side === side);
  }

  /** 松手：道具从当前位置自然落到静止位置（`rest`）。 */
  detach(): void {
    if (this.holder === null) return;
    this.holder = null;
    this.aim = null;
    this.aimAt = null;
    this.carriedAt = null;
    this.posDyn.reset(this.pos);
  }

  /** 钉在别的东西上（戴在脸上的眼镜）：位置、转角这一步直接给定；松开以后从这里弹回原位。 */
  protected pin(pos: Vec2, angle: number): void {
    this.lift = this.riseSpeed = 0;
    this.pos = { ...pos };
    this.posDyn.reset(this.pos);
    this.angle += wrapAngle(angle - this.angle);
    this.angleGoal = this.angle;
    this.angleDyn.reset(this.angle);
  }

  /** 图像像素 → 世界。 */
  toWorld(p: Vec2): Vec2 {
    const s = this.spec.scale;
    const local = { x: (p.x - this.grip.x) * s * this.fx, y: (p.y - this.grip.y) * s };
    return add(this.pos, rotate(local, this.angle));
  }

  /** 世界 → 图像像素。 */
  toImage(w: Vec2): Vec2 {
    const s = this.spec.scale;
    const local = rotate(sub(w, this.pos), -this.angle);
    const fx = Math.abs(this.fx) < 0.05 ? 0.05 * Math.sign(this.fx || 1) : this.fx;
    return { x: local.x / (s * fx) + this.grip.x, y: local.y / s + this.grip.y };
  }

  /** 放回桌上时前方轴的世界角度（`fxSign` 为放下时的朝向）。 */
  restForward(fxSign: number): number {
    const restAngle = fxSign >= 0 ? this.restAngle : -this.restAngle;
    return restAngle + Math.atan2(Math.sin(this.spec.axis), Math.sign(fxSign || 1) * Math.cos(this.spec.axis));
  }

  /** 前方轴的世界角度。 */
  forwardAngle(): number {
    return this.angle + Math.atan2(Math.sin(this.spec.axis), Math.sign(this.fx || 1) * Math.cos(this.spec.axis));
  }

  /** 静止时与桌面接触处的 y（排序用：越靠前越后画）。 */
  baseY(): number {
    const base = this.spec.points.base;
    if (!base) return this.rest.y;
    const s = this.spec.scale;
    const local = { x: (base.x - this.grip.x) * s, y: (base.y - this.grip.y) * s };
    return this.rest.y + rotate(local, this.restAngle).y;
  }

  point(name: keyof PropSpec["points"]): Vec2 {
    const p = this.spec.points[name] ?? this.grip;
    return this.toWorld(p);
  }

  /** 当前在世界里占的范围（拿在手里越过桌沿时，要整件都露出来才换层）。 */
  worldBox(): Box {
    let pts = this.spec.extent;
    if (!pts && this.sprite) {
      const b = this.sprite.bbox;
      pts = [
        { x: b.x0, y: b.y0 },
        { x: b.x1, y: b.y0 },
        { x: b.x1, y: b.y1 },
        { x: b.x0, y: b.y1 },
      ];
    }
    if (!pts) return { x0: this.pos.x - 2, y0: this.pos.y - 2, x1: this.pos.x + 2, y1: this.pos.y + 2 };
    return boxOf(pts.map((p) => this.toWorld(p)));
  }

  /** 给静置在桌面上的道具施加震动冲量，使其弹性跃起后落回原位。 */
  jolt(dvPos: Vec2, dvAngle = 0): void {
    if (this.held || this.gone || this.stowed) return;
    this.posDyn.x.kick(dvPos.x);
    this.riseSpeed = -dvPos.y;
    this.angleDyn.kick(dvAngle);
  }

  /**
   * 每步更新。`hand` 为持有者手的末端；`facing` 为持有者当前的连续面朝值（没人拿着时不用）。
   */
  update(dt: number, hand: Vec2 | null, facing: number): void {
    if (this.holder !== null && hand) {
      this.pos = { ...hand };
      const f = facing * this.holder.flip;
      const face = Math.abs(f) < 0.06 ? 0.06 * Math.sign(f || 1) : Math.max(-1, Math.min(1, f));
      this.fx = face;
      const mirror = Math.sign(this.fx);
      const target = this.aimAt?.() ?? null;
      // 默认持握角跟着持有者的朝向（世界方向）；前方轴随贴图镜像。
      const aim = target
        ? Math.atan2(target.y - this.pos.y, target.x - this.pos.x)
        : (this.aim ?? (face > 0 ? this.spec.holdAim : Math.PI - this.spec.holdAim));
      const axisWorld = Math.atan2(Math.sin(this.spec.axis), mirror * Math.cos(this.spec.axis));
      this.angleGoal += wrapAngle(aim - axisWorld - this.angleGoal);
      this.angle = this.angleDyn.step(dt, this.angleGoal);
      this.posDyn.reset(this.pos);
    } else {
      this.pos = this.posDyn.step(dt, this.rest);
      // 抛物线回落。接触桌面后损失大部分速度，再短促地跳一下。
      if (this.lift > 0 || this.riseSpeed > 0) {
        this.riseSpeed -= 1120 * dt;
        this.lift += this.riseSpeed * dt;
        if (this.lift <= 0) {
          this.lift = 0;
          this.riseSpeed = this.riseSpeed < -110 ? -this.riseSpeed * 0.35 : 0;
        }
        this.pos.y -= this.lift;
      }
      const restAngle = (this.fx >= 0 ? this.restAngle : -this.restAngle) + this.restTilt;
      this.angleGoal += wrapAngle(restAngle - this.angleGoal);
      this.angle = this.angleDyn.step(dt, this.angleGoal);
    }
    this.glow.step(dt, this.glowTarget);
  }
}
