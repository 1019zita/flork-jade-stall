import { Rng } from "../core/random";
import type { Vec2 } from "../core/math";
import { actorContext, carry, expr, heldFace, settle, walkToSpot, type ActorContext } from "../motion/action-library";
import type { Script } from "../motion/actions";
import { CharacterMotor } from "../motion/motor";
import { GROUND_OFFSET } from "../rig/flork-model";
import type { BubbleText } from "../scene/bubble-art";
import type { Stage } from "../scene/stage";
import { Outfit, type WearSpec } from "../scene/wear";
import { Actor } from "./actor";

/** 来人在屏幕外多远处出场；走出屏幕多远算下场（身体半宽不到 30）。 */
const ENTER_OFFSET = 40;
const EXIT_OFFSET = 40;
/** 来人的个头（主角是 1）：一眼看得出不是主角。 */
const VISITOR_SCALE: readonly [number, number] = [0.84, 0.92];
/** 没有能演的戏时，隔多久再问一次。 */
const RECHECK = 0.5;
/** 赶着点儿来的戏（{@link Visit.prompt}）离上一场至少隔这么久（秒）。 */
const PROMPT_GAP = 14;
/** 刚演过的戏再抽到的机会打几折：上一场、上上场。 */
const REPEAT_ODDS = [0.12, 0.45] as const;
/** 一个来人最多在台上待多久（秒，被拎着的时候不算）：超过就撤下来。保险，正常演不到这么久。 */
const MAX_STAY = 150;
/** 走路速度（与运动层一致，估算超时用）。 */
const WALK_SPEED = 44;
/** 走出画面的路比这还长（世界单位）就小跑。 */
const LONG_WAY = 260;

/** 戳来人：这么久（秒）没再戳就从头数；戳到这么多下，他不演了，扭头就走。 */
const POKE_MEMORY = 3.5;
const POKES_TO_LEAVE = 5;
/** 被戳以后看着戳他的地方、头上顶着标记多久（秒）。 */
const POKE_GLANCE = 0.9;
/** 被拎起来多久开始抗议（秒）。 */
const PROTEST_AFTER = 0.9;
/** 落地时摔得这么重（世界单位 / 秒）就晕一会儿。 */
const HARD_LANDING = 520;

/** 导演和主角大脑之间的约定（behavior/brain.ts 的 Brain 满足它）。 */
export interface HostCue {
  /** 主角自己在忙（自主行为开着）。关掉时导演不主动安排来访；控制台点名叫来的照演，他照样上场。 */
  readonly autonomy: boolean;
  /** 现在叫得动他：在家、站在地上、没被摸、手上没有比打招呼更要紧的事。 */
  readonly available: boolean;
  /** 请他演一段（打断空闲小动作和本职工作；戳他、拎他照样打断这一段）。返回是否开演。 */
  cue(name: string, script: Script): boolean;
  /** 正在演的是这一段就停下来（来人被拎走了，这出戏演不下去）。 */
  stop(name: string): void;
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
  /** 抽签的权重，缺省 1（到了饭点，约饭的机会就大）。 */
  weight?(director: Director<S>): number;
  /** 赶着点儿来的（刚上线就来庆祝）：不等两场之间的间隔。 */
  readonly prompt?: boolean;
}

/** 来访的节奏和被折腾时的样子，每个形态自己的。缺省是摊位的。 */
export interface VisitStyle {
  /** 开张之后多久才开始安排来访；一场演完到下一场至少隔多久（秒）。 */
  readonly first: number;
  readonly between: readonly [number, number];
  /** 被拎了一会儿喊的话。 */
  readonly protest: BubbleText;
  /** 被拎着甩的每一步：从他身上掉出来什么（摊位掉石子，工位掉文具）。 */
  readonly shed?: (dt: number, motor: CharacterMotor) => void;
}

export const DEFAULT_VISIT_STYLE: VisitStyle = { first: 15, between: [20, 45], protest: "hey!" };

/** 来人长什么样：个头和穿戴。不给就是一个普通的、个头随机的。 */
export interface Look {
  readonly scale?: number;
  readonly wear?: readonly WearSpec[];
  /** 被戳了说什么（正踮着脚怕吵醒人的，只敢嘘你）；不给就越戳越凶。 */
  readonly retort?: BubbleText;
}

interface Visitor<S extends Stage> {
  readonly actor: Actor;
  readonly ctx: ActorContext<S>;
  /** 演完从屏幕哪一边走出去（-1 左、1 右）：缺省是进来的那一边。 */
  exit: -1 | 1;
  age: number;
  leaving: boolean;
  /** 连着被戳了几下，离上一下多久了，看着哪儿。 */
  pokes: number;
  sincePoke: number;
  glance: Vec2 | null;
  /** 这一次被拎起来已经抗议过了。 */
  protested: boolean;
  /** 见 {@link Look.retort}。 */
  readonly retort?: BubbleText;
}

/**
 * 导演：安排别的 Flork 从画面外走进来，和主角演一小段，再走出画面。
 *
 * 演什么、什么时候能演由形态给的 {@link Visit} 决定；导演只管调度和善后：
 * 同一时刻只演一场（一场里可以上来好几个人），演完隔一阵才安排下一场；来人的戏演完（或演不下去）就走出画面，
 * 走出画面（或者待得太久）就撤下来，手里拿着的场景道具交还场景（Stage.carriedOff：成品被买走了）。
 *
 * 来人和主角一样能戳、能拎、能甩、能扔：戳一下他愣一愣接着演，戳急了扭头就走；一拎起来他的戏就停了
 * （主角那一段跟着停），落地以后嘟囔一句，从近的那边走掉。
 *
 * 来人走在场景给的访客路上（Stage.visitorEnvironment：屏幕地面）；
 * 场景被拖动时他们留在屏幕原地（{@link shiftX}），要去的地方跟着场景走，脚本每帧改道。
 * 导演用自己的随机数，不动主角的那一串：没有来访时主角的表演和以前一模一样。
 */
export class Director<S extends Stage = Stage> {
  /** 正在画面里的来人（合成器画他们，应用推进他们的身体、把鼠标戳到的转交过来）。 */
  readonly visitors: Actor[] = [];
  /** 关掉就不再安排新的来访（正在演的照常演完）。 */
  enabled = true;
  readonly rng: Rng;
  /** 有几个人是待得太久被撤下来的（保险丝烧了几次；正常应该一直是 0）。 */
  overstays = 0;
  private readonly cast: Visitor<S>[] = [];
  private clock = 0;
  /** 这之前不安排新的一场；赶着点儿来的看 `promptFrom`。 */
  private nextVisit: number;
  private promptFrom = 0;
  /** 这之前不用再问有没有能演的。 */
  private recheckAt = 0;
  private count = 0;
  /** 最近演过的几场，最近的在前。 */
  private readonly recent: string[] = [];
  private pacing: VisitStyle;

  constructor(
    /** 主角的动作上下文（来人的脚本给主角排戏时用）。 */
    readonly host: ActorContext<S>,
    /** 主角的大脑。 */
    readonly cue: HostCue,
    private readonly visits: readonly Visit<S>[],
    seed: number,
    style: Partial<VisitStyle> = {},
  ) {
    this.rng = new Rng(seed);
    this.pacing = { ...DEFAULT_VISIT_STYLE, ...style };
    this.nextVisit = this.pacing.first;
  }

  get stage(): S {
    return this.host.stage;
  }

  /** 有人在台上（一场戏还没演完）。 */
  get busy(): boolean {
    return this.cast.length > 0;
  }

  /** 改节奏（控制台的“偶尔 / 平常 / 热闹”）。改得勤快了，已经排好的下一场跟着提前。 */
  repace(style: Pick<VisitStyle, "first" | "between">): void {
    this.pacing = { ...this.pacing, ...style };
    this.nextVisit = Math.min(this.nextVisit, this.clock + this.rng.range(style.between[0], style.between[1]));
  }

  /** 每个固定步长一次（在主角大脑之后）：推进来人的戏、撤下演完的人、到点了安排下一场。 */
  update(dt: number): void {
    this.clock += dt;
    for (const visitor of [...this.cast]) this.direct(visitor, dt);
    if (!this.enabled || !this.cue.autonomy || this.busy || this.clock < this.recheckAt) return;
    const due = this.clock >= this.nextVisit;
    const ready = this.visits.filter(
      (visit) => (due || (visit.prompt === true && this.clock >= this.promptFrom)) && visit.possible(this) && visit.due(this),
    );
    const visit = ready.length > 0 ? this.rng.weighted(ready, (v) => this.odds(v)) : null;
    if (visit) this.start(visit);
    else this.recheckAt = due ? this.clock + RECHECK : Math.min(this.clock + RECHECK, this.nextVisit);
  }

  /** 抽签的机会：刚演过的让一让，不老是同一出。 */
  private odds(visit: Visit<S>): number {
    const ago = this.recent.indexOf(visit.name);
    return (visit.weight?.(this) ?? 1) * (ago < 0 ? 1 : (REPEAT_ODDS[ago] ?? 1));
  }

  private start(visit: Visit<S>): void {
    this.recent.unshift(visit.name);
    this.recent.length = Math.min(this.recent.length, REPEAT_ODDS.length);
    visit.begin(this);
  }

  /** 控制台、开发调试：现在就演这一场，不管节奏（没人在台上、场景也演得了时）。返回是否开演。 */
  stageVisit(name: string): boolean {
    const visit = this.visits.find((v) => v.name === name);
    if (!visit || this.busy || !visit.possible(this)) return false;
    this.start(visit);
    return this.busy;
  }

  /**
   * 叫一个人从屏幕 `from` 那一边（-1 左、1 右）外面走进来演 `script`；演完他自己沿原路走出画面
   * （要从另一边出去见 {@link leaveBy}）。`role` 是名字的前缀（"buyer" → "buyer-1"）。返回他的动作上下文。
   */
  enter(from: -1 | 1, role: string, script: (ctx: ActorContext<S>) => Script, look: Look = {}): ActorContext<S> {
    const { stage } = this;
    const env = stage.visitorEnvironment();
    const bounds = stage.bounds();
    const scale = look.scale ?? this.rng.range(VISITOR_SCALE[0], VISITOR_SCALE[1]);
    const seed = Math.floor(this.rng.next() * 0x7fffffff) + 1;
    const x = from < 0 ? bounds.left - ENTER_OFFSET : bounds.right + ENTER_OFFSET;
    const floor = env.floorAt?.(x) ?? env.floorY;
    const motor = new CharacterMotor(env, { x, y: floor - GROUND_OFFSET * scale }, { facing: -from, scale, seed });
    this.count += 1;
    const actor = new Actor(`${role}-${this.count}`, motor);
    if (look.wear) actor.outfit = new Outfit(look.wear);
    const ctx = actorContext(actor, stage, this.host.effects, new Rng(seed ^ 0x2545f491));
    const visitor: Visitor<S> = {
      actor, ctx, exit: from, age: 0, leaving: false, pokes: 0, sincePoke: Infinity, glance: null, protested: false, retort: look.retort,
    };
    motor.events.landed = (impact, at) => this.landed(visitor, impact, at);
    this.cast.push(visitor);
    this.visitors.push(actor);
    actor.runner.play(role, script(ctx));
    return ctx;
  }

  /** 演完改从这一边走出去（击完掌接着往前走，不回头）。 */
  leaveBy(actor: Actor, side: -1 | 1): void {
    const visitor = this.find(actor);
    if (visitor) visitor.exit = side;
  }

  /** 场景被拖动、世界整体平移了 `dx`：来人留在屏幕原地（他们走的是屏幕地面）。 */
  shiftX(dx: number): void {
    for (const visitor of this.cast) {
      visitor.actor.shiftX(dx);
      if (visitor.glance) visitor.glance.x += dx;
    }
  }

  /** 立刻撤下所有来人（他们手里的东西交还场景）。 */
  clear(): void {
    for (const visitor of [...this.cast]) this.exit(visitor);
  }

  // ------------------------------------------------------------------
  // 鼠标：戳、拎、扔
  // ------------------------------------------------------------------

  /** 戳了他一下：身子一缩，扭头看过来，越戳越烦；戏接着演。戳急了就不演了，扭头就走。 */
  poke(actor: Actor, at: Vec2): void {
    const visitor = this.find(actor);
    if (!visitor || actor.motor.mode !== "ground") return;
    const { motor, speech, runner } = actor;
    visitor.pokes = visitor.sincePoke < POKE_MEMORY ? visitor.pokes + 1 : 1;
    visitor.sincePoke = 0;
    visitor.glance = { ...at };
    motor.kick("squash", 3.2);
    if (visitor.pokes >= POKES_TO_LEAVE && !visitor.leaving) {
      runner.play("huff", huff(visitor.ctx));
      return;
    }
    motor.setMark(visitor.pokes === 1 ? "question" : "exclaim", 1);
    speech.say({ text: visitor.retort ?? (visitor.pokes === 1 ? "…?" : visitor.pokes === 2 ? "hey!" : "!!!") }, 1.2);
  }

  /** 拎起来了：他的戏到此为止（收尾在脚本的 finally 里，主角那一段跟着停），手里的东西攥着不放。 */
  grabbed(actor: Actor, at: Vec2): void {
    const visitor = this.find(actor);
    if (!visitor) return;
    const { motor, runner, speech } = actor;
    runner.cancel();
    this.calm(visitor);
    visitor.leaving = false;
    visitor.protested = false;
    this.host.effects.resetSwing();
    for (const prop of this.stage.allProps()) carry(visitor.ctx, prop);
    speech.hush();
    motor.grab(at);
    motor.setExpression("shocked");
  }

  released(actor: Actor): void {
    actor.motor.release();
  }

  private find(actor: Actor): Visitor<S> | undefined {
    return this.cast.find((v) => v.actor === actor);
  }

  /** 被拎着：按拎了多久、甩得多快换表情，拎久了抗议，甩起来往下掉东西。 */
  private dangle(visitor: Visitor<S>, dt: number): void {
    const { motor, speech } = visitor.actor;
    motor.setExpression(heldFace(motor));
    this.pacing.shed?.(dt, motor);
    if (visitor.protested || motor.heldSeconds < PROTEST_AFTER) return;
    visitor.protested = true;
    speech.say({ text: this.pacing.protest }, 1.8);
  }

  private landed(visitor: Visitor<S>, impact: number, at: Vec2): void {
    const { actor, ctx } = visitor;
    this.host.effects.puff({ x: at.x, y: actor.motor.floorAt(at.x) }, Math.min(1.5, impact / 600));
    const b = this.stage.bounds();
    visitor.exit = at.x - b.left < b.right - at.x ? -1 : 1;
    visitor.leaving = false;
    actor.runner.play("landed", tumbled(ctx, impact));
  }

  /** 戳过的那一阵过去了：标记收起来。 */
  private calm(visitor: Visitor<S>): void {
    if (!visitor.glance) return;
    visitor.glance = null;
    visitor.actor.motor.setMark("question", null);
    visitor.actor.motor.setMark("exclaim", null);
  }

  // ------------------------------------------------------------------

  private direct(visitor: Visitor<S>, dt: number): void {
    const { runner, motor } = visitor.actor;
    visitor.sincePoke += dt;
    if (motor.mode === "held") {
      this.dangle(visitor, dt);
      return;
    }
    if (motor.mode === "air") return;
    visitor.age += dt;
    runner.step(dt);
    // 脚本照常演，眼睛先看着戳他的人。
    if (visitor.glance) {
      motor.lookAt(visitor.glance);
      if (visitor.sincePoke > POKE_GLANCE) this.calm(visitor);
    }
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
    runner.play("leave", leave(visitor.ctx, () => visitor.exit));
  }

  /** 下场：戏若还没演完先收尾（finally），手里的场景道具交还场景，下一场隔一阵再安排。 */
  private exit(visitor: Visitor<S>): void {
    const { actor } = visitor;
    actor.runner.cancel();
    for (const prop of [...this.stage.allProps()]) if (prop.heldBy(actor.motor)) this.stage.carriedOff(prop);
    this.cast.splice(this.cast.indexOf(visitor), 1);
    this.visitors.splice(this.visitors.indexOf(actor), 1);
    if (this.busy) return;
    const { between } = this.pacing;
    this.nextVisit = this.clock + this.rng.range(between[0], between[1]);
    this.promptFrom = this.clock + PROMPT_GAP;
  }
}

/** 演完了：走出画面，拿着的东西接着拿着（走出画面才交还场景）。路远就小跑。 */
function* leave<S extends Stage>(ctx: ActorContext<S>, toward: () => -1 | 1): Script {
  const { motor, stage } = ctx;
  const exitX = (): number => {
    const b = stage.bounds();
    return toward() < 0 ? b.left - EXIT_OFFSET : b.right + EXIT_OFFSET;
  };
  try {
    settle(ctx);
    const far = Math.abs(exitX() - motor.root.x);
    motor.pace = far > LONG_WAY ? 1.45 : 1.2;
    yield* walkToSpot(ctx, exitX, { timeout: far / (WALK_SPEED * motor.pace) + 8 });
  } finally {
    motor.pace = 1;
  }
}

/** 戳急了：瞪一眼，“hmph”，扭头就走（接着由导演领着走出画面）。 */
function* huff(ctx: ActorContext): Script {
  const { motor, speech } = ctx;
  try {
    settle(ctx);
    expr(ctx, "annoyed");
    motor.kick("squash", -2);
    speech.say({ text: "hmph" }, 1.5);
    yield 1.2;
  } finally {
    settle(ctx);
  }
}

/** 被扔下来落了地：摔得重就晕一会儿，再嘟囔一句（接着由导演领着走掉）。 */
function* tumbled(ctx: ActorContext, impact: number): Script {
  const { motor, speech } = ctx;
  try {
    if (impact > HARD_LANDING) {
      expr(ctx, "dizzy");
      yield 1.5;
    } else {
      expr(ctx, "shocked");
      yield 0.6;
    }
    expr(ctx, "annoyed");
    motor.kick("squash", -1.4);
    speech.say({ text: "hmph" }, 1.3);
    yield 1;
  } finally {
    settle(ctx);
  }
}
