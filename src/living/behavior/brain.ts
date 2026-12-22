import { clamp, distance, type Vec2 } from "../core/math";
import * as lib from "../motion/action-library";
import type { ActorContext } from "../motion/action-library";
import type { ActionRunner, Script } from "../motion/actions";
import { recoverFromSpin } from "../motion/spin-recovery";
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

/** 动作优先级：高的打断低的。来访的戏（cue）打断空闲和打招呼，戳他、拎他、落地照样打断它。 */
const PRIORITY = { idle: 0, social: 2, cue: 3, poke: 5, landing: 6, manual: 9 } as const;

/**
 * 行为调度：把“感知 + 内部状态（无聊、困、被戳次数、被摸的舒服程度）”变成动作选择。
 *
 * 逐帧方案的状态机是“状态 → 固定动画”；这里是“动机 → 目标”，动作本身由运动层连续求解，
 * 所以任何时刻都可以被新的刺激打断并平滑过渡，不需要为每对状态画过渡帧。
 *
 * 大脑和形态无关：被摸、被戳、被拎起来甩、落地、走回家、打招呼都在这里；
 * 本职工作（摊位上的营业循环）和空闲小动作由形态的 {@link Routine} 提供。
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

  constructor(
    private readonly ctx: ActorContext,
    private readonly routine: Routine,
  ) {
    this.restUntil = routine.openingRest();
    this.ctx.effects.onBoulderImpact = (contact, inwardAngle) => this.handleBoulderImpact(contact, inwardAngle);
    this.ctx.effects.onBoulderLand = (x, speed) => ctx.stage.jolt(x, clamp(0.85 + speed / 1600, 0.9, 1.2));
    // 脚刚着地就被重新抓住时，协程还没迈出第一步，finally 尚未生效。
    this.runner.onFinish = (name) => {
      if (name === "spinRecovery") ctx.stage.spinRecovery = null;
    };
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
    const cursorNear = cursorActive && cursor !== null && distance(cursor, head) < 150;

    // 抚摸：光标在头上来回蹭，累积“舒服值”。
    if (senses.overHead && senses.cursorSpeed > 25 && senses.cursorIdle < 0.15) this.rub += senses.cursorSpeed * dt;
    this.rub *= Math.exp(-dt * 1.1);
    if (!this.petting && this.rub > 70 && (this.runner.current?.priority ?? 0) <= PRIORITY.social) this.startPetting();
    if (this.petting) {
      if (this.rub < 18) this.stopPetting();
      else if (cursor) {
        this.sinceInteraction = 0;
        motor.setBias("lean", clamp((cursor.x - head.x) / 220, -0.12, 0.12));
        motor.setBias("headTilt", Math.sin(this.time * 3.2) * 0.07);
      }
    }

    // 打瞌睡时光标靠近：惊醒。到点该开工了：伸个懒腰醒过来（接着就会跳下凳子去干活）。
    if (this.runner.name === "doze" && cursorNear) {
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
    this.routine.tick(dt);
    if (this.autonomy && !this.runner.busy && !this.petting && !this.ctx.stage.atHome(motor.root.x)) {
      // 全屏时被扔到了家外面：什么都先别干，走回去。
      this.play("goHome", lib.returnHome(this.ctx), PRIORITY.idle);
    } else if (this.autonomy && !this.runner.busy && !this.petting) {
      this.idleClock += dt;
      const step = this.working ? this.routine.next() : null;
      const resting = !step || this.time < this.restUntil;
      if (resting && !motor.sitting && this.ready("sit")) {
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
    speech.say({ text: "♪" }, 1.1);
  }

  private handleBoulderImpact(contact: Vec2, inwardAngle: number): void {
    const { motor, stage } = this.ctx;
    const nx = Math.cos(inwardAngle);
    const dirX = Math.abs(nx) > 0.5 ? Math.sign(nx) : motor.root.x >= contact.x ? 1 : -1;
    // 撞侧墙只轻晃一下，落地的主冲击由 onBoulderLand 单独处理。
    if (Math.abs(nx) > 0.5) stage.jolt(contact.x, 0.32);
    // 新的抓取已清掉这次蓄力，旧巨石不能震脱新一次拖拽。
    if (!this.ctx.effects.boulderLaunched) return;
    this.onForceRelease?.();
    if (motor.mode === "held" || motor.mode === "air" || distance(motor.root, contact) < 120) {
      stage.spinRecovery = { phase: "air", age: 0 };
      motor.knockLoose({ x: dirX * 220, y: -350 }, -dirX * 6.5);
      motor.setExpression("shocked");
    }
  }

  private updateHeld(dt: number): void {
    const { motor, effects, stage } = this.ctx;
    effects.updateWildSpin(dt, motor, stage.bounds(), stage.boulderSource());
    const spinning = effects.wildSpinTime > 0.3;
    if (spinning) {
      motor.setExpression("dizzy");
      if (effects.wildSpinTime > 6) motor.kick("squash", Math.sin(this.time * 40) * 0.28);
      return;
    }
    const held = motor.heldSeconds;
    if (held < 0.55) {
      motor.setExpression("shocked");
    } else if (motor.pivotSpeed > 420) {
      motor.setExpression("dizzy");
    } else {
      motor.setExpression("worried");
    }
    if (!effects.boulderLaunched) effects.emitSwingPebbles(dt, motor, stage.boulderSource()?.skin);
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
    this.ctx.stage.spinRecovery = null;
    if (this.petting) this.stopPetting();
    this.rub = 0;
    this.ctx.speech.hush();
    this.ctx.effects.resetSwing();
    this.ctx.motor.grab(at);
    this.ctx.motor.setExpression("shocked");
  }

  released(): void {
    this.sinceInteraction = 0;
    this.ctx.motor.release();
  }

  landed(impact: number): void {
    const recovery = this.ctx.stage.spinRecovery;
    if (recovery) {
      if (recovery.phase === "air") {
        recovery.phase = "dizzy";
        if (!this.play("spinRecovery", recoverFromSpin(this.ctx, recovery), PRIORITY.landing)) this.ctx.stage.spinRecovery = null;
      }
      return;
    }
    this.play("landed", lib.landed(this.ctx, impact), PRIORITY.landing);
  }

  /**
   * 叫得动他：在家、站在地上、没被摸、没在震飞恢复，手上没有比打招呼更要紧的事。
   * 来访的戏（cast/director.ts）只在这时候请他上场。
   */
  get available(): boolean {
    const { motor, stage } = this.ctx;
    if (motor.mode !== "ground" || this.petting || stage.spinRecovery || !stage.atHome(motor.root.x)) return false;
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

  /** 开发面板：直接执行某个动作（最高优先级）。动作表由本职工作提供；不认识的名字什么都不做。 */
  perform(name: string): void {
    const make = this.routine.performer(name);
    if (!make) return;
    if (this.petting) this.stopPetting();
    this.runner.cancel();
    this.play(name, make(), PRIORITY.manual);
  }
}
