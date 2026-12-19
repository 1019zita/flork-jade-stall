import { clamp, distance, type Vec2 } from "../core/math";
import * as lib from "../motion/action-library";
import * as jade from "../motion/jade-actions";
import type { ActorContext } from "../motion/action-library";
import { ActionRunner, type Script } from "../motion/actions";
import { recoverFromSpin } from "../motion/spin-recovery";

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

interface IdleOption {
  name: string;
  weight: number;
  cooldown: number;
  /** 站着才能做（要走动、要拿桌上的东西）/ 只在凳子上做 / 都行。 */
  posture: "standing" | "seated" | "any";
  make: () => Script;
}

/** 可从开发面板直接触发的动作。 */
export const PERFORMABLE = [
  "jadeNext",
  "jadeInspect",
  "jadeWindow",
  "jadeCut",
  "jadeCraft",
  "jadeCraftAll",
  "jadeRestock",
  "inspect",
  "magnifier",
  "whistle",
  "lookAround",
  "stretch",
  "doze",
  "wave",
  "stroll",
  "sit",
  "swingLegs",
  "waitCustomers",
] as const;
export type Performable = (typeof PERFORMABLE)[number];

const PRIORITY = { idle: 0, social: 2, poke: 5, landing: 6, manual: 9 } as const;

/**
 * 行为调度：把“感知 + 内部状态（无聊、困、被戳次数、被摸的舒服程度）”变成动作选择。
 *
 * 逐帧方案的状态机是“状态 → 固定动画”；这里是“动机 → 目标”，动作本身由运动层连续求解，
 * 所以任何时刻都可以被新的刺激打断并平滑过渡，不需要为每对状态画过渡帧。
 */
export class Brain {
  autonomy = true;
  /** 营业：空闲时按“这块料走到哪一步”推进看石 → 擦窗 → 切石 → 加工 → 展示 → 换料。 */
  business = true;
  readonly runner = new ActionRunner();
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
  /** 成品展示出来之后晾了多久（够久就收摊换料）。 */
  private shownClock = 0;
  /**
   * 歇到什么时候（大脑时钟）：这之前不开新活，回凳子上坐着等客。
   * 刚开张先坐一会儿；换完料坐着等下一位客人；干完一道活有时歇口气。
   */
  private restUntil: number;

  constructor(private readonly ctx: ActorContext) {
    this.restUntil = ctx.rng.range(7, 12);
    this.ctx.effects.onBoulderImpact = (contact, inwardAngle) => this.handleBoulderImpact(contact, inwardAngle);
    this.ctx.effects.onBoulderLand = (x, speed) => ctx.scene.joltStall(x, clamp(0.85 + speed / 1600, 0.9, 1.2));
    // 脚刚着地就被重新抓住时，协程还没迈出第一步，finally 尚未生效。
    this.runner.onFinish = (name) => {
      if (name === "spinRecovery") ctx.scene.spinRecovery = null;
    };
  }

  get state(): string {
    if (this.ctx.motor.mode !== "ground") return this.ctx.motor.mode;
    if (this.petting) return "petting";
    return this.runner.name ?? (this.ctx.motor.sitting ? "seated" : "idle");
  }

  private readonly idleOptions: IdleOption[] = [
    { name: "inspect", weight: 3, cooldown: 22, posture: "standing", make: () => lib.inspectWithFlashlight(this.ctx) },
    { name: "magnifier", weight: 2.4, cooldown: 28, posture: "standing", make: () => lib.examineWithMagnifier(this.ctx) },
    { name: "whistle", weight: 1.2, cooldown: 18, posture: "any", make: () => lib.whistle(this.ctx) },
    { name: "lookAround", weight: 1.4, cooldown: 14, posture: "any", make: () => lib.lookAround(this.ctx) },
    { name: "stretch", weight: 0.9, cooldown: 30, posture: "any", make: () => lib.stretch(this.ctx) },
    { name: "stroll", weight: 1.3, cooldown: 20, posture: "standing", make: () => lib.stroll(this.ctx) },
    { name: "swingLegs", weight: 1.8, cooldown: 12, posture: "seated", make: () => lib.swingLegs(this.ctx) },
    { name: "waitCustomers", weight: 2.2, cooldown: 15, posture: "seated", make: () => lib.waitForCustomers(this.ctx) },
  ];

  /** 干一道活；干完按情况决定歇不歇（换完料一定坐下等客，平常偶尔歇口气）。 */
  private *work(step: jade.BusinessStep): Script {
    yield* jade.businessScript(this.ctx, step);
    const { rng } = this.ctx;
    if (step === "restock") this.restUntil = this.time + rng.range(22, 38);
    else if (step !== "inspectStone" && rng.chance(0.2)) this.restUntil = this.time + rng.range(7, 14);
  }

  /** 还要歇多久（秒）：没开营业就一直歇；成品摆着等买主时按展示计时算。 */
  private restLeft(step: jade.BusinessStep | null): number {
    if (!this.business) return Number.POSITIVE_INFINITY;
    if (step !== null) return this.restUntil - this.time;
    // 只有成品摆着等买主时才会“没有下一步”。
    if (this.ctx.scene.work.stage !== "shown") return Number.POSITIVE_INFINITY;
    return Math.max(jade.SHOW_WAIT - this.shownClock, this.restUntil - this.time);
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
    } else if (this.runner.name === "doze" && this.autonomy && this.business && this.time >= this.restUntil) {
      const step = jade.nextBusinessStep(this.ctx, this.shownClock);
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

    // 空闲调度：有活就干（营业循环），活与活之间穿插小动作；歇着的时候回凳子上坐着等客，
    // 坐着只做坐着能做的小动作；没人理又歇得久了就在凳子上打瞌睡。要开工时一走路就会先跳下凳子。
    // 展示完按真实时间计时（打盹、小动作期间照样走），到点就换料：不会一觉接一觉把下一单无限往后拖。
    if (this.ctx.scene.work.stage === "shown") this.shownClock += dt;
    else this.shownClock = 0;
    if (this.autonomy && !this.runner.busy && !this.petting && !this.ctx.scene.atStall(motor.root.x)) {
      // 全屏时被扔到了摊位外面：什么都先别干，走回摊位。
      this.play("goHome", lib.returnToStall(this.ctx), PRIORITY.idle);
    } else if (this.autonomy && !this.runner.busy && !this.petting) {
      this.idleClock += dt;
      const step = this.business ? jade.nextBusinessStep(this.ctx, this.shownClock) : null;
      const resting = !step || this.time < this.restUntil;
      if (resting && !motor.sitting && this.ready("sit")) {
        this.play("sit", lib.goSit(this.ctx), PRIORITY.idle, 4);
      } else if (resting && motor.seated && this.sinceInteraction > 55 && this.restLeft(step) > 18 && this.ready("doze")) {
        // 没人理、又要等很久：在凳子上打个盹（不是每次坐下都睡）。
        this.play("doze", lib.doze(this.ctx), PRIORITY.idle, 90);
      } else if (this.idleClock > this.nextIdle) {
        if (!resting && step && this.ready("work") && this.ctx.rng.chance(0.72)) {
          this.play(step, this.work(step), PRIORITY.idle);
          this.cooldowns.set("work", 2);
          this.nextIdle = this.ctx.rng.range(1.2, 3.2);
        } else {
          const seated = motor.sitting;
          const fits = (o: IdleOption): boolean => (seated ? o.posture !== "standing" : o.posture !== "seated");
          const option = this.ctx.rng.weighted(this.idleOptions, (o) => (this.ready(o.name) && fits(o) ? o.weight : 0));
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
    const { motor, effects } = this.ctx;
    this.petting = false;
    motor.clearOverrides();
    motor.setExpression("neutral");
    effects.say({ text: "♪" }, 1.1);
  }

  private handleBoulderImpact(contact: Vec2, inwardAngle: number): void {
    const { motor, scene } = this.ctx;
    const nx = Math.cos(inwardAngle);
    const dirX = Math.abs(nx) > 0.5 ? Math.sign(nx) : motor.root.x >= contact.x ? 1 : -1;
    // 撞侧墙只轻晃一下，落地的主冲击由 onBoulderLand 单独处理。
    if (Math.abs(nx) > 0.5) scene.joltStall(contact.x, 0.32);
    // 新的抓取已清掉这次蓄力，旧巨石不能震脱新一次拖拽。
    if (!this.ctx.effects.boulderLaunched) return;
    this.onForceRelease?.();
    if (motor.mode === "held" || motor.mode === "air" || distance(motor.root, contact) < 120) {
      scene.spinRecovery = { phase: "air", age: 0 };
      motor.knockLoose({ x: dirX * 220, y: -350 }, -dirX * 6.5);
      motor.setExpression("shocked");
    }
  }

  private updateHeld(dt: number): void {
    const { motor, effects, scene } = this.ctx;
    effects.updateWildSpin(dt, motor, scene.screen, scene.stone?.stone);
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
    if (!effects.boulderLaunched) effects.emitSwingPebbles(dt, motor, scene.stone?.stone.skin);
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
    this.ctx.scene.spinRecovery = null;
    if (this.petting) this.stopPetting();
    this.rub = 0;
    this.ctx.effects.hush();
    this.ctx.effects.resetSwing();
    this.ctx.motor.grab(at);
    this.ctx.motor.setExpression("shocked");
  }

  released(): void {
    this.sinceInteraction = 0;
    this.ctx.motor.release();
  }

  landed(impact: number): void {
    const recovery = this.ctx.scene.spinRecovery;
    if (recovery) {
      if (recovery.phase === "air") {
        recovery.phase = "dizzy";
        if (!this.play("spinRecovery", recoverFromSpin(this.ctx, recovery), PRIORITY.landing)) this.ctx.scene.spinRecovery = null;
      }
      return;
    }
    this.play("landed", lib.landed(this.ctx, impact), PRIORITY.landing);
  }

  /** 开发面板：直接执行某个动作（最高优先级）。 */
  perform(name: Performable): void {
    const { ctx } = this;
    const head = ctx.motor.geometry.head.center;
    const scripts: Record<Performable, () => Script> = {
      jadeNext: () => {
        const step = jade.nextBusinessStep(ctx, Number.POSITIVE_INFINITY);
        return step ? jade.businessScript(ctx, step) : lib.lookAround(ctx);
      },
      jadeInspect: () => jade.inspectStone(ctx),
      jadeWindow: () => jade.grindWindow(ctx),
      jadeCut: () => jade.cutStone(ctx),
      jadeCraft: () => jade.craftStep(ctx),
      jadeCraftAll: () => jade.craftAll(ctx),
      jadeRestock: () => jade.restock(ctx),
      inspect: () => lib.inspectWithFlashlight(ctx),
      magnifier: () => lib.examineWithMagnifier(ctx),
      whistle: () => lib.whistle(ctx),
      lookAround: () => lib.lookAround(ctx),
      stretch: () => lib.stretch(ctx),
      doze: () => lib.doze(ctx),
      wave: () => lib.wave(ctx, { x: head.x + 90, y: head.y - 30 }),
      stroll: () => lib.stroll(ctx),
      sit: () => lib.goSit(ctx),
      swingLegs: () => lib.swingLegs(ctx),
      waitCustomers: () => lib.waitForCustomers(ctx),
    };
    if (this.petting) this.stopPetting();
    this.runner.cancel();
    this.play(name, scripts[name](), PRIORITY.manual);
  }
}
