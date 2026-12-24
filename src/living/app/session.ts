import { Brain, type Senses } from "../behavior/brain";
import { Actor } from "../cast/actor";
import { Director } from "../cast/director";
import { Rng } from "../core/random";
import { actorContext, type ActorContext } from "../motion/action-library";
import { CharacterMotor } from "../motion/motor";
import type { Frame } from "../render/compositor";
import { GROUND_OFFSET } from "../rig/flork-model";
import { Effects } from "../scene/effects";
import type { Stage } from "../scene/stage";
import type { Form, Visiting } from "./form";

/**
 * 一面：一个形态，连同它台上正在发生的一切——主角、他的大脑、来访的导演、特效。
 *
 * Flork 有两面（赌石摊老板、程序员）。朝着你的那一面在走，另一面整个停在翻过去的那一刻：
 * 石头切到一半、杯子端在手里、客人话说到一半、贴在脑门上的便利贴，都还在原处，翻回来接着演。
 * 所以翻面的时候什么都不用收拾，应用换一个 Session 去推进、去画就行（living-app 的 flip）。
 *
 * 不碰 DOM。搭之前贴图要先加载好（Stage.attachSprites），屏幕范围要先告诉场景（Stage.screen）。
 */
export class Session {
  readonly actor: Actor;
  /** 主角的身体（= actor.motor）。 */
  readonly motor: CharacterMotor;
  readonly effects: Effects;
  readonly brain: Brain;
  /** 安排别的 Flork 来访（形态给的戏）。 */
  readonly director: Director;
  readonly visiting: Visiting;
  /** 来访的节奏现在是哪一档（VisitPace.id）。 */
  private pace: string;
  private readonly ctx: ActorContext;

  /** `pace`：来访的节奏上次选的哪一档；没选过（或者没有这一档）就用形态缺省的。 */
  constructor(
    readonly form: Form,
    seed: number,
    pace: string | null = null,
  ) {
    const { stage } = form;
    const { home } = stage;
    const rng = new Rng(seed);
    this.motor = new CharacterMotor(stage.environment(), { x: home.x, y: home.floorY - GROUND_OFFSET }, { facing: home.facing, seed });
    // 开张时坐着（摊位上是桌子后面的凳子，等客；工位上是转椅。开始干活时再跳下来）。
    this.motor.seatAt(stage.seat());
    this.actor = new Actor("host", this.motor);
    this.effects = new Effects(rng);
    this.ctx = actorContext(this.actor, stage, this.effects, rng);
    this.brain = new Brain(this.ctx, form.routine(this.ctx), (host) => form.antics(this.ctx, host));
    // 导演用自己的随机数（种子由主种子派生）：没有来访时主角的表演和以前一模一样。
    this.visiting = form.visiting(this.ctx);
    const { visits, paces, usualPace, style } = this.visiting;
    this.pace = paces.some((p) => p.id === pace) ? pace! : usualPace;
    const timing = paces.find((p) => p.id === this.pace)?.timing;
    this.director = new Director(this.ctx, this.brain, visits, Math.imul(seed, 0x9e3779b1) ^ 0x5bd1e995, { ...style, ...timing });
    this.director.enabled = timing != null;
    this.motor.events.landed = (impact, at) => {
      this.effects.puff({ x: at.x, y: stage.floorAt(at.x) }, Math.min(1.5, impact / 600));
      this.brain.landed(impact);
    };
  }

  get stage(): Stage {
    return this.form.stage;
  }

  /** 来访的节奏现在是哪一档。 */
  get visitPace(): string {
    return this.pace;
  }

  /** 换一档来访的节奏。勿扰：不再安排新的，正在演的照常演完。没有这一档返回 false。 */
  setVisitPace(id: string): boolean {
    const pace = this.visiting.paces.find((p) => p.id === id);
    if (!pace) return false;
    this.pace = id;
    this.director.enabled = pace.timing !== null;
    if (pace.timing) this.director.repace(pace.timing);
    return true;
  }

  /** 推进一个固定步长：主角的大脑 → 导演（来访的人的戏）→ 各人的身体 → 场景 → 特效。 */
  step(dt: number, senses: Senses): void {
    this.brain.update(dt, senses);
    this.director.update(dt);
    this.actor.step(dt);
    for (const visitor of this.director.visitors) visitor.step(dt);
    this.stage.update(dt, this.motor);
    this.effects.update(dt, this.stage.bounds());
  }

  frame(time: number, debug = false): Frame {
    return { host: this.actor, visitors: this.director.visitors, stage: this.stage, effects: this.effects, time, debug };
  }

  /**
   * 翻到这一面、转正的那一下：布景咔哒一声落稳，两头扬起一点灰，桌上的东西跳一下，台上的人跟着一晃（`way` 是往哪边转过来的）；
   * 他闲着的话冲你打个招呼——头一回被你翻过来撞见（`secret`）是“嘘”。返回打没打招呼。
   */
  arrive(way: 1 | -1, secret: boolean): boolean {
    const { stage, effects, form, ctx } = this;
    const { x0, x1, floor } = stage.frame;
    for (const x of [x0 + 14, x1 - 14]) effects.puff({ x, y: floor - 2 }, 0.7);
    stage.jolt(way > 0 ? x0 : x1, 0.22);
    for (const { motor } of [this.actor, ...this.director.visitors]) {
      if (motor.mode !== "ground") continue;
      motor.kick("lean", 1.5 * way);
      motor.kick("squash", 1.8);
    }
    return this.brain.greet(() => form.greeting(ctx, secret));
  }
}
