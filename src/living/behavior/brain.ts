import { clamp, distance, type Vec2 } from "../core/math";
import * as lib from "../motion/action-library";
import type { ActorContext } from "../motion/action-library";
import type { ActionRunner, Script } from "../motion/actions";
import type { Antics, AnticsHost } from "./antics";
import type { IdleOption, Routine } from "./routine";

/** 大脑每步收到的感知。全部是世界坐标。 */
export interface Senses {
  /** 光标位置（可在窗口之外：后端全局光标流）。null 表示未知。 */
  cursor: Vec2 | null;
  /** 光标距上次移动的秒数。 */
  cursorIdle: number;
  /** 光标速度（世界单位/秒，已平滑）。 */
  cursorSpeed: number;
  /** 光标悬停在头上且没有按键（抚摸手势）。 */
  overHead: boolean;
}

/** 光标离头这么近（世界单位）算凑过来了：看着它、打招呼，坐着打盹会被惊醒。 */
const NEAR = 150;

/** 动作优先级：高的打断低的。来访的戏（cue）打断空闲和打招呼，戳他、拎他、落地照样打断它。 */
const PRIORITY = { idle: 0, social: 2, cue: 3, poke: 5, landing: 6, manual: 9 } as const;

/**
 * 行为调度：把“感知 + 内部状态（无聊、困、被戳次数、被摸的舒服程度）”变成动作选择。
 *
 * 逐帧方案的状态机是“状态 → 固定动画”；这里是“动机 → 目标”，动作本身由运动层连续求解，
 * 所以任何时刻都可以被新的刺激打断并平滑过渡，不需要为每对状态画过渡帧。
 *
 * 大脑和形态无关：被摸、被戳、被拎起来、落地、走回家、打招呼都在这里；
 * 本职工作（摊位上的营业循环）和空闲小动作由形态的 {@link Routine} 提供，
 * 甩的时候甩出什么、甩久了的彩蛋由形态的 {@link Antics} 提供。
 */
export class Brain {
  autonomy = true;
  /** 上班：空闲时按本职工作推进（摊位：看石 → 擦窗 → 切石 → 加工 → 展示 → 换料）。 */
  working = true;
  onForceRelease: (() => void) | null = null;

  private time = 0;
  private idleClock = 0;
  private nextIdle = 2.2;
  private sinceInteraction = 0;
  private readonly cooldowns = new Map<string, number>();
  private pokeLevel = 0;
  private pokeClock = 0;
  private rub = 0;
  private petting = false;
  /** 光标离开（远离或静止）的累计时间：再出现时打招呼。 */
  private farClock = 30;
  /**
   * 歇到什么时候（大脑时钟）：这之前不开新活，坐着等（摊位上是回凳子上等客）。
   * 歇多久由本职工作决定：刚开张、干完一道活之后。
   */
  private restUntil: number;
  /** 甩的花样（形态的）：甩出什么、甩久了的彩蛋、彩蛋之后怎么落地。 */
  private readonly antics: Antics;

  /** `antics`：用大脑借给它的几样东西（{@link AnticsHost}）搭出这个形态的甩法。 */
  constructor(
    private readonly ctx: ActorContext,
    private readonly routine: Routine,
    antics: (host: AnticsHost) => Antics,
  ) {
    this.restUntil = routine.openingRest();
    this.antics = antics({
      play: (name, script) => this.play(name, script, PRIORITY.landing),
      forceRelease: () => this.onForceRelease?.(),
    });
  }

  /** 主角的动作播放器（就是他 Actor 上的那个）。 */
  get runner(): ActionRunner {
    return this.ctx.actor.runner;
  }

  get state(): string {
    if (this.ctx.motor.mode !== "ground") return this.ctx.motor.mode;
    if (this.petting) return "petting";
    return this.runner.name ?? (this.ctx.motor.sitting ? "seated" : "idle");
  }

  /** 干一道活；干完歇不歇、歇多久由本职工作决定。 */
  private *work(step: string): Script {
    yield* this.routine.work(step);
    const rest = this.routine.restAfter(step);
    if (rest !== null) this.restUntil = this.time + rest;
  }

  /** 还要歇多久（秒）：不上班就一直歇；没活可干时等到下一道活出现。 */
  private restLeft(step: string | null): number {
    if (!this.working) return Number.POSITIVE_INFINITY;
    if (step !== null) return this.restUntil - this.time;
    return Math.max(this.routine.waitLeft(), this.restUntil - this.time);
  }

  update(dt: number, senses: Senses): void {
    this.time += dt;
    this.sinceInteraction += dt;
    for (const [name, left] of this.cooldowns) this.cooldowns.set(name, left - dt);
    this.pokeClock += dt;
    if (this.pokeClock > 3.5) this.pokeLevel = 0;

    const { motor } = this.ctx;
    if (motor.mode === "held") {
      this.updateHeld(dt);
      this.runner.step(dt);
      return;
    }
    if (motor.mode === "air") {
      this.runner.step(dt);
      return;
    }

    const head = motor.geometry.head.center;
    const cursor = senses.cursor;
    const cursorActive = cursor !== null && senses.cursorIdle < 2.4;
    const cursorNear = cursorActive && cursor !== null && distance(cursor, head) < NEAR;

    // 抚摸：光标在头上来回蹭，累积“舒服值”。睡得怎么凑都不醒的时候，摸也摸不醒。
    const startle = this.startleRadius;
    if (senses.overHead && senses.cursorSpeed > 25 && senses.cursorIdle < 0.15) this.rub += senses.cursorSpeed * dt;
    this.rub *= Math.exp(-dt * 1.1);
    if (!this.petting && this.rub > 70 && startle !== 0 && (this.runner.current?.priority ?? 0) <= PRIORITY.social) this.startPetting();
    if (this.petting) {
      if (this.rub < 18) this.stopPetting();
      else if (cursor) {
        this.sinceInteraction = 0;
        motor.setBias("lean", clamp((cursor.x - head.x) / 220, -0.12, 0.12));
        motor.setBias("headTilt", Math.sin(this.time * 3.2) * 0.07);
      }
    }

    // 睡着时光标靠近：惊醒。坐着打盹到点该开工了：伸个懒腰醒过来（接着就会跳下凳子去干活）。
    if (startle !== null && cursorActive && cursor !== null && distance(cursor, head) < startle) {
      this.cooldowns.set("doze", 40);
      this.sinceInteraction = 0;
      this.play("startled", lib.startled(this.ctx), PRIORITY.social);
    } else if (this.runner.name === "doze" && this.autonomy && this.working && this.time >= this.restUntil) {
      const step = this.routine.next();
      if (step) this.play("wake", lib.stretch(this.ctx), PRIORITY.social, 0);
    }

    // 注意力：空闲时看着光标；光标离开很久后再出现，打个招呼。
    if (cursor) this.lastCursor = cursor;
    if (!this.runner.busy && !this.petting) motor.lookAt(cursorActive ? cursor : null);
    if (cursorNear) {
      this.sinceInteraction = Math.min(this.sinceInteraction, 20);
      if (this.farClock > 12 && !this.runner.busy && !this.petting && this.ready("wave")) {
        this.play("wave", lib.wave(this.ctx, () => this.lastCursor ?? head), PRIORITY.social, 25);
      }
      this.farClock = 0;
    } else {
      this.farClock += dt;
    }

    // 空闲调度：有活就干（本职工作），活与活之间穿插小动作；歇着的时候坐着等（摊位上是回凳子上等客），
    // 坐着只做坐着能做的小动作；没人理又歇得久了就坐着打瞌睡。要开工时一走路就会先站起来。
    // 本职工作自己的计时（摊位：成品展示了多久）按真实时间走，打盹、小动作期间照样走。
    this.routine.tick(dt, this.sinceInteraction);
    if (this.autonomy && !this.runner.busy && !this.petting && !this.ctx.stage.atHome(motor.root.x)) {
      // 全屏时被扔到了家外面：什么都先别干，走回去。
      this.play("goHome", lib.returnHome(this.ctx), PRIORITY.idle);
    } else if (this.autonomy && !this.runner.busy && !this.petting) {
      this.idleClock += dt;
      const pressing = this.routine.pressing?.() ?? null;
      const step = this.working ? this.routine.next() : null;
      const resting = !step || this.time < this.restUntil;
      if (pressing) {
        this.play(pressing, this.work(pressing), PRIORITY.idle);
      } else if (resting && !motor.sitting && this.ready("sit")) {
        this.play("sit", lib.goSit(this.ctx), PRIORITY.idle, 4);
      } else if (resting && motor.seated && this.sinceInteraction > 55 && this.restLeft(step) > 18 && this.ready("doze")) {
        // 没人理、又要等很久：坐着打个盹（不是每次坐下都睡）。
        this.play("doze", lib.doze(this.ctx), PRIORITY.idle, 90);
      } else if (this.idleClock > this.nextIdle) {
        if (!resting && step && this.ready("work") && this.ctx.rng.chance(0.72)) {
          this.play(step, this.work(step), PRIORITY.idle);
          this.cooldowns.set("work", 2);
          this.nextIdle = this.ctx.rng.range(1.2, 3.2);
        } else {
          const seated = motor.sitting;
          const fits = (o: IdleOption): boolean => (seated ? o.posture !== "standing" : o.posture !== "seated");
          const option = this.ctx.rng.weighted(this.routine.idleOptions, (o) => (this.ready(o.name) && fits(o) ? o.weight : 0));
          if (option) this.play(option.name, option.make(), PRIORITY.idle, option.cooldown);
          this.nextIdle = this.ctx.rng.range(2.5, 6.5);
        }
        this.idleClock = 0;
      }
    }

    this.runner.step(dt);
  }

  private lastCursor: Vec2 | null = null;

  /** 正睡着的话，光标凑到多近（世界单位）会把他惊醒，0 是怎么凑都不醒；没在睡是 null。 */
  private get startleRadius(): number | null {
    const { name } = this.runner;
    if (name === null) return null;
    return name === "doze" ? NEAR : (this.routine.naps?.[name] ?? null);
  }

  private ready(name: string): boolean {
    return (this.cooldowns.get(name) ?? 0) <= 0;
  }

  private play(name: string, script: Script, priority: number, cooldown = 0): boolean {
    const started = this.runner.play(name, script, priority);
    if (started) {
      this.cooldowns.set(name, cooldown);
      this.idleClock = 0;
    }
    return started;
  }

  private startPetting(): void {
    const { motor } = this.ctx;
    this.runner.cancel();
    this.petting = true;
    motor.setExpression("happy");
    motor.override("eyeOpen", 0);
    motor.override("eyeCurve", 1.3);
    motor.override("smile", 0.9);
    motor.setMark("blush", 1);
    motor.kick("squash", 1.6);
  }

  private stopPetting(): void {
    const { motor, speech } = this.ctx;
    this.petting = false;
    motor.clearOverrides();
    motor.setExpression("neutral");
    // 手里端着的东西接着端好（通道刚清掉，手松开了）。
    for (const prop of this.ctx.stage.allProps()) lib.carry(this.ctx, prop);
    speech.say({ text: "♪" }, 1.1);
  }

  /** 被拎着：甩的花样先来（甩出东西、彩蛋接管），没接管就按拎了多久、甩得多快换表情。 */
  private updateHeld(dt: number): void {
    const { motor } = this.ctx;
    if (this.antics.held(dt)) return;
    motor.setExpression(lib.heldFace(motor));
  }

  // ------------------------------------------------------------------
  // 外部事件
  // ------------------------------------------------------------------

  poke(at: Vec2): void {
    this.sinceInteraction = 0;
    this.pokeLevel += 1;
    this.pokeClock = 0;
    if (this.petting) this.stopPetting();
    this.play("poked", lib.poked(this.ctx, this.pokeLevel, at), PRIORITY.poke);
  }

  grabbed(at: Vec2): void {
    this.sinceInteraction = 0;
    this.runner.cancel();
    this.antics.grabbed();
    if (this.petting) this.stopPetting();
    this.rub = 0;
    this.ctx.speech.hush();
    this.ctx.motor.grab(at);
    this.ctx.motor.setExpression("shocked");
  }

  released(): void {
    this.sinceInteraction = 0;
    this.ctx.motor.release();
  }

  landed(impact: number): void {
    // 彩蛋的落地（摊位：震飞之后晕、吐、擦嘴；工位：跳下来回正）由花样自己演。
    if (this.antics.landed(impact)) return;
    this.play("landed", lib.landed(this.ctx, impact), PRIORITY.landing);
  }

  /**
   * 叫得动他：在家、站在地上、没被摸、没在演彩蛋，手上没有比打招呼更要紧的事。
   * 来访的戏（cast/director.ts）只在这时候请他上场。
   */
  get available(): boolean {
    const { motor, stage } = this.ctx;
    if (motor.mode !== "ground" || this.petting || this.antics.busy || stage.spinRecovery || !stage.atHome(motor.root.x)) return false;
    return (this.runner.current?.priority ?? PRIORITY.idle) <= PRIORITY.social;
  }

  /**
   * 来访的戏里他的那一段（摊位上：招呼买主）。打断空闲小动作、本职工作和打招呼；戳他、拎他照样打断这一段。
   * 叫不动（见 {@link available}）就不演，返回 false。
   */
  cue(name: string, script: Script): boolean {
    if (!this.available) {
      script.return(undefined);
      return false;
    }
    return this.play(name, script, PRIORITY.cue);
  }

  /**
   * 你翻到他这一面来了（app/session.ts 的 arrive）：他闲着、或者只是在打发时间，就停下来打个招呼。
   * 正干着活、睡着、手里拿着东西、有客人在，就接着忙自己的，返回 false。
   */
  greet(make: () => Script): boolean {
    const { motor, stage } = this.ctx;
    const { name } = this.runner;
    const free = name === null || this.routine.idleOptions.some((o) => o.name === name);
    if (!free || !this.available || stage.allProps().some((p) => p.heldBy(motor))) return false;
    return this.play("greet", make(), PRIORITY.cue);
  }

  /** 来访的戏演不下去了（来人被拎走了、走开了）：他正演着的那一段（`name`）也停下来，接着忙自己的。 */
  stop(name: string): void {
    if (this.runner.name === name) this.runner.cancel();
  }

  /** 开发面板：直接执行某个动作（最高优先级）。动作表由本职工作提供；不认识的名字什么都不做。 */
  perform(name: string): void {
    const make = this.routine.performer(name);
    if (!make) return;
    if (this.petting) this.stopPetting();
    this.runner.cancel();
    this.play(name, make(), PRIORITY.manual);
  }
}
