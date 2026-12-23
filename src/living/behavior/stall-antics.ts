import { clamp, distance, type Vec2 } from "../core/math";
import type { ActorContext } from "../motion/action-library";
import { recoverFromSpin } from "../motion/spin-recovery";
import type { Antics, AnticsHost } from "./antics";

/**
 * 摊位的甩法：一甩就从身上甩出小石子；拖到桌下疯狂转圈，10 秒内石子越掉越多，最后甩出一块和他一样大的巨石
 * 砸向屏幕边框，冲击波把他从鼠标上震飞，落在前排晕、吐彩虹、擦嘴，再绕回摊位（motion/spin-recovery.ts）。
 */
export class StallAntics implements Antics {
  /** 转圈转得太久时身体跟着抖（只用来取相位）。 */
  private time = 0;

  constructor(
    private readonly ctx: ActorContext,
    private readonly host: AnticsHost,
  ) {
    const { effects, stage } = ctx;
    effects.onBoulderImpact = (contact, inwardAngle) => this.boulderImpact(contact, inwardAngle);
    effects.onBoulderLand = (x, speed) => stage.jolt(x, clamp(0.85 + speed / 1600, 0.9, 1.2));
    // 脚刚着地就被重新抓住时，协程还没迈出第一步，finally 尚未生效。
    ctx.actor.runner.onFinish = (name) => {
      if (name === "spinRecovery") stage.spinRecovery = null;
    };
  }

  get busy(): boolean {
    return this.ctx.stage.spinRecovery !== null;
  }

  grabbed(): void {
    this.ctx.stage.spinRecovery = null;
    this.ctx.effects.resetSwing();
  }

  held(dt: number): boolean {
    this.time += dt;
    const { motor, effects, stage } = this.ctx;
    effects.updateWildSpin(dt, motor, stage.bounds(), stage.boulderSource());
    if (effects.wildSpinTime > 0.3) {
      motor.setExpression("dizzy");
      if (effects.wildSpinTime > 6) motor.kick("squash", Math.sin(this.time * 40) * 0.28);
      return true;
    }
    if (!effects.boulderLaunched) effects.emitSwingPebbles(dt, motor, stage.boulderSource()?.skin);
    return false;
  }

  landed(): boolean {
    const recovery = this.ctx.stage.spinRecovery;
    if (!recovery) return false;
    if (recovery.phase === "air") {
      recovery.phase = "dizzy";
      if (!this.host.play("spinRecovery", recoverFromSpin(this.ctx, recovery))) this.ctx.stage.spinRecovery = null;
    }
    return true;
  }

  private boulderImpact(contact: Vec2, inwardAngle: number): void {
    const { motor, stage, effects } = this.ctx;
    const nx = Math.cos(inwardAngle);
    const dirX = Math.abs(nx) > 0.5 ? Math.sign(nx) : motor.root.x >= contact.x ? 1 : -1;
    // 撞侧墙只轻晃一下，落地的主冲击由 onBoulderLand 单独处理。
    if (Math.abs(nx) > 0.5) stage.jolt(contact.x, 0.32);
    // 新的抓取已清掉这次蓄力，旧巨石不能震脱新一次拖拽。
    if (!effects.boulderLaunched) return;
    this.host.forceRelease();
    if (motor.mode === "held" || motor.mode === "air" || distance(motor.root, contact) < 120) {
      stage.spinRecovery = { phase: "air", age: 0 };
      motor.knockLoose({ x: dirX * 220, y: -350 }, -dirX * 6.5);
      motor.setExpression("shocked");
    }
  }
}
