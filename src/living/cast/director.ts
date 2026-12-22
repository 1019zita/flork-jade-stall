import { Rng } from "../core/random";
import { actorContext, settle, walkToSpot, type ActorContext } from "../motion/action-library";
import type { Script } from "../motion/actions";
import { CharacterMotor } from "../motion/motor";
import { GROUND_OFFSET } from "../rig/flork-model";
import type { Stage } from "../scene/stage";
import { Actor } from "./actor";

/** 来人在屏幕外多远处出场；走出屏幕多远算下场（身体半宽不到 30）。 */
const ENTER_OFFSET = 40;
const EXIT_OFFSET = 40;
/** 来人的个头（主角是 1）：一眼看得出不是主角。 */
const VISITOR_SCALE: readonly [number, number] = [0.84, 0.92];
/** 开张之后多久才开始安排来访；一场演完到下一场至少隔多久（秒）。 */
const FIRST_VISIT = 15;
const BETWEEN_VISITS: readonly [number, number] = [20, 45];
/** 没有能演的戏时，隔多久再问一次。 */
const RECHECK = 0.5;
/** 一个来人最多在台上待多久（秒）：超过就撤下来。保险，正常演不到这么久。 */
const MAX_STAY = 150;
/** 走路速度（与运动层一致，估算超时用）。 */
const WALK_SPEED = 44;

/** 导演和主角大脑之间的约定（behavior/brain.ts 的 Brain 满足它）。 */
export interface HostCue {
  /** 主角自己在忙（自主行为开着）：关掉时不安排来访，也不请他上场。 */
  readonly autonomy: boolean;
  /** 现在叫得动他：在家、站在地上、没被摸、手上没有比打招呼更要紧的事。 */
  readonly available: boolean;
  /** 请他演一段（打断空闲小动作和本职工作；戳他、拎他照样打断这一段）。返回是否开演。 */
  cue(name: string, script: Script): boolean;
}

/** 一场来访戏（由形态提供，摊位上是“买主来了”）：演不演得了、该不该来、怎么开演。 */
export interface Visit<S extends Stage = Stage> {
  readonly name: string;
  /** 场景眼下演得了这一场（摊位：成品摆在托盘上、摊位有一头站得下人）。 */
  possible(director: Director<S>): boolean;
  /** 按这一场自己的节奏，该来了（摊位：成品摆出来一会儿之后；有的成品没人来）。 */
  due(director: Director<S>): boolean;
  /** 开演：用 {@link Director.enter} 叫人上场；主角那一段由来人的脚本在合适的时候请（director.cue）。 */
  begin(director: Director<S>): void;
}

interface Visitor<S extends Stage> {
  readonly actor: Actor;
  readonly ctx: ActorContext<S>;
  /** 从屏幕哪一边进来的（-1 左、1 右）：演完从这一边走出去。 */
  readonly from: -1 | 1;
  age: number;
  leaving: boolean;
}

/**
 * 导演：安排别的 Flork 从画面外走进来，和主角演一小段，再走出画面。
 *
 * 演什么、什么时候能演由形态给的 {@link Visit} 决定；导演只管调度和善后：
 * 同一时刻只演一场，演完隔一阵才安排下一场；来人的戏演完（或演不下去）就沿原路走出画面，
 * 走出画面（或者待得太久）就撤下来，手里拿着的场景道具交还场景（Stage.carriedOff：成品被买走了）。
 *
 * 来人走在场景给的访客路上（Stage.visitorEnvironment：屏幕地面），不参与点击；
 * 场景被拖动时他们留在屏幕原地（{@link shiftX}），要去的地方跟着场景走，脚本每帧改道。
 * 导演用自己的随机数，不动主角的那一串：没有来访时主角的表演和以前一模一样。
 */
export class Director<S extends Stage = Stage> {
  /** 正在画面里的来人（合成器画他们，应用推进他们的身体）。 */
  readonly visitors: Actor[] = [];
  /** 关掉就不再安排新的来访（正在演的照常演完）。 */
  enabled = true;
  readonly rng: Rng;
  /** 有几个人是待得太久被撤下来的（保险丝烧了几次；正常应该一直是 0）。 */
  overstays = 0;
  private readonly cast: Visitor<S>[] = [];
  private clock = 0;
  private nextVisit = FIRST_VISIT;
  private count = 0;

  constructor(
    /** 主角的动作上下文（来人的脚本给主角排戏时用）。 */
    readonly host: ActorContext<S>,
    /** 主角的大脑。 */
    readonly cue: HostCue,
    private readonly visits: readonly Visit<S>[],
    seed: number,
  ) {
    this.rng = new Rng(seed);
  }

  get stage(): S {
    return this.host.stage;
  }

  /** 有人在台上（一场戏还没演完）。 */
  get busy(): boolean {
    return this.cast.length > 0;
  }

  /** 每个固定步长一次（在主角大脑之后）：推进来人的戏、撤下演完的人、到点了安排下一场。 */
  update(dt: number): void {
    this.clock += dt;
    for (const visitor of [...this.cast]) this.direct(visitor, dt);
    if (!this.enabled || !this.cue.autonomy || this.busy || this.clock < this.nextVisit) return;
    const ready = this.visits.filter((visit) => visit.possible(this) && visit.due(this));
    if (ready.length === 0) {
      this.nextVisit = this.clock + RECHECK;
      return;
    }
    this.rng.pick(ready).begin(this);
  }

  /** 开发调试：现在就演这一场，不管节奏（没人在台上、场景也演得了时）。返回是否开演。 */
  stageVisit(name: string): boolean {
    const visit = this.visits.find((v) => v.name === name);
    if (!visit || this.busy || !visit.possible(this)) return false;
    visit.begin(this);
    return this.busy;
  }

  /**
   * 叫一个人从屏幕 `from` 那一边（-1 左、1 右）外面走进来演 `script`；演完他自己沿原路走出画面。
   * `role` 是名字的前缀（"buyer" → "buyer-1"）。返回他的动作上下文。
   */
  enter(from: -1 | 1, role: string, script: (ctx: ActorContext<S>) => Script): ActorContext<S> {
    const { stage } = this;
    const env = stage.visitorEnvironment();
    const bounds = stage.bounds();
    const scale = this.rng.range(VISITOR_SCALE[0], VISITOR_SCALE[1]);
    const seed = Math.floor(this.rng.next() * 0x7fffffff) + 1;
    const x = from < 0 ? bounds.left - ENTER_OFFSET : bounds.right + ENTER_OFFSET;
    const floor = env.floorAt?.(x) ?? env.floorY;
    const motor = new CharacterMotor(env, { x, y: floor - GROUND_OFFSET * scale }, { facing: -from, scale, seed });
    this.count += 1;
    const actor = new Actor(`${role}-${this.count}`, motor);
    const ctx = actorContext(actor, stage, this.host.effects, new Rng(seed ^ 0x2545f491));
    this.cast.push({ actor, ctx, from, age: 0, leaving: false });
    this.visitors.push(actor);
    actor.runner.play(role, script(ctx));
    return ctx;
  }

  /** 场景被拖动、世界整体平移了 `dx`：来人留在屏幕原地（他们走的是屏幕地面）。 */
  shiftX(dx: number): void {
    for (const visitor of this.cast) visitor.actor.motor.shiftX(dx);
  }

  /** 立刻撤下所有来人（他们手里的东西交还场景）。 */
  clear(): void {
    for (const visitor of [...this.cast]) this.exit(visitor);
  }

  private direct(visitor: Visitor<S>, dt: number): void {
    const { runner } = visitor.actor;
    visitor.age += dt;
    runner.step(dt);
    if (visitor.age > MAX_STAY) {
      this.overstays += 1;
      this.exit(visitor);
      return;
    }
    if (runner.busy) return;
    if (visitor.leaving) {
      this.exit(visitor);
      return;
    }
    visitor.leaving = true;
    runner.play("leave", leave(visitor.ctx, visitor.from));
  }

  /** 下场：戏若还没演完先收尾（finally），手里的场景道具交还场景，下一场隔一阵再安排。 */
  private exit(visitor: Visitor<S>): void {
    const { actor } = visitor;
    actor.runner.cancel();
    for (const prop of this.stage.allProps()) if (prop.heldBy(actor.motor)) this.stage.carriedOff(prop);
    this.cast.splice(this.cast.indexOf(visitor), 1);
    this.visitors.splice(this.visitors.indexOf(actor), 1);
    if (!this.busy) this.nextVisit = this.clock + this.rng.range(BETWEEN_VISITS[0], BETWEEN_VISITS[1]);
  }
}

/** 演完了：沿原路走出画面，拿着的东西接着拿着（走出画面才交还场景）。 */
function* leave<S extends Stage>(ctx: ActorContext<S>, toward: -1 | 1): Script {
  const { motor, stage } = ctx;
  const exitX = (): number => {
    const b = stage.bounds();
    return toward < 0 ? b.left - EXIT_OFFSET : b.right + EXIT_OFFSET;
  };
  try {
    settle(ctx);
    motor.pace = 1.2;
    const far = Math.abs(exitX() - motor.root.x);
    yield* walkToSpot(ctx, exitX, { timeout: far / (WALK_SPEED * motor.pace) + 8 });
  } finally {
    motor.pace = 1;
  }
}
