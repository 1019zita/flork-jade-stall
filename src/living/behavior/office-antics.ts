import { SPRING } from "../core/dynamics";
import { add, clamp, type Vec2 } from "../core/math";
import * as lib from "../motion/action-library";
import type { ActorContext } from "../motion/action-library";
import { until, type Script } from "../motion/actions";
import { DRINK_COLOR } from "../scene/desk-items";
import { swingIntensity } from "../scene/effects";
import { ArmHoodie } from "../scene/night-kit";
import type { OfficeScene } from "../scene/office-scene";
import { OFFICE_CURSOR, OFFICE_SUPPLIES } from "../scene/office-supplies";
import type { Antics, AnticsHost } from "./antics";

/** 一次拎着甩满这么多秒，他就自己攥住光标。 */
export const WEARY_AFTER = 5;
/** 甩的间隙（甩到头折返的那一下、换个方向）不超过这么久，都算一直在甩。 */
const SWING_GRACE = 0.8;
/** 彩蛋那一段动作的名字：动作播放器里正在演它，彩蛋就还没完。 */
export const WEARY_ACTION = "weary";
/** 走回工位的步子（1 是平常走路）。 */
const TRUDGE_PACE = 0.8;
/** 吊着时脚底离地至少留这么多（世界单位）。 */
const HANG_CLEARANCE = 3;
/** 手里的杯子、胳膊上的外套经得住多少甩（甩动强度 × 秒），超过就脱手。 */
const GRIP = 0.4;
/** 刚拎起来这么久（秒）以内不算甩：从椅子上被拽起来，身子总要猛晃一下，轻轻拎也一样。 */
const LIFTING = 0.15;
/** 脱手的东西至少飞这么快（世界单位 / 秒）。 */
const FLING = 260;

/**
 * 工位的甩法：一甩就从他身上掉出文具（签字笔、便利贴、废纸团、曲别针、长尾夹，偶尔一个订书机，见 scene/office-supplies.ts）；
 * 手里端着杯子的话，杯子脱手飞出去、洒一路，回头他得再去倒一杯；胳膊上搭着要去还的外套，外套也飞出去。
 *
 * 一次甩满 {@link WEARY_AFTER} 秒，彩蛋——正宗社畜味的“别折腾我了”：
 * 他伸手攥住拖着他的光标（真光标被松开，留下一支手绘的钉在半空），像挤地铁拉着吊环那样单手吊着，
 * 一脸疲惫地盯着你“……”，松手跳下来，抻抻领带站直、歪歪脖子、长叹一口气，耷拉着肩膀走回工位坐下，接着盯屏幕。
 * 演的过程中戳他没用；再把他拎起来，彩蛋作废（那支光标淡掉），重新计时。
 */
export class OfficeAntics implements Antics {
  /** 这一次被拎着一共甩了多久（秒；停手超过一会儿就往回退）。 */
  private shaken = 0;
  private grace = 0;
  /** 手快攥不住了：攒到 {@link GRIP} 就脱手。 */
  private slipping = 0;

  constructor(
    private readonly ctx: ActorContext<OfficeScene>,
    private readonly host: AnticsHost,
  ) {}

  /** 彩蛋还在演（从攥住光标到坐回转椅）。 */
  get busy(): boolean {
    return this.ctx.actor.runner.name === WEARY_ACTION;
  }

  /** 这一次被拎着甩了多久（秒）。 */
  get swingTime(): number {
    return this.shaken;
  }

  grabbed(): void {
    this.shaken = 0;
    this.grace = 0;
    this.slipping = 0;
    this.ctx.effects.resetSwing();
    // 上一次攥住的那支光标还在：他又被拎起来了，淡掉。
    const cursor = this.ctx.stage.cursor;
    if (cursor) cursor.fading = true;
  }

  held(dt: number): boolean {
    if (this.busy) return true;
    const { motor, effects } = this.ctx;
    effects.emitSwingLitter(dt, motor, OFFICE_SUPPLIES);
    const swing = swingIntensity(motor);
    this.slipping = motor.heldSeconds < LIFTING ? 0 : Math.max(0, this.slipping + (swing > 0 ? swing : -1) * dt);
    if (this.slipping > GRIP) this.letSlip();
    this.grace = swing > 0 ? SWING_GRACE : Math.max(0, this.grace - dt);
    this.shaken = this.grace > 0 ? this.shaken + dt : Math.max(0, this.shaken - dt * 2);
    if (this.shaken < WEARY_AFTER) return false;
    this.shaken = 0;
    return this.host.play(WEARY_ACTION, this.weary());
  }

  /** 手里的杯子、胳膊上的外套脱手：跟着这只手甩动的方向飞出去，没喝完的洒一路。 */
  private letSlip(): void {
    const { motor, effects, stage } = this.ctx;
    const { mug } = stage;
    const coat = stage.coatOn(motor);
    if (coat?.holder) {
      const at = coat.point("center");
      motor.releaseHand(coat.holder.side);
      stage.remove(coat);
      effects.spawnLitter(ArmHoodie.dropped, at, this.flung(at));
    }
    const side = mug.holder?.side;
    if (!side || !mug.heldBy(motor)) return;
    const at = mug.point("center");
    const out = this.flung(at);
    if (!mug.empty) effects.spill(mug.point("top"), out, DRINK_COLOR[mug.drink]);
    const { angle } = mug;
    const flying = effects.spawnLitter(mug.fly(), at, out);
    flying.angle = angle;
    motor.releaseHand(side);
  }

  /** 从 `at` 脱手的东西往哪儿飞、多快。 */
  private flung(at: Vec2): Vec2 {
    const { motor } = this.ctx;
    const vel = motor.velocityAt(at);
    const speed = Math.hypot(vel.x, vel.y);
    const k = Math.max(1, FLING / speed);
    return speed > 1 ? { x: vel.x * k, y: vel.y * k } : { x: FLING * motor.facing, y: -FLING };
  }

  landed(): boolean {
    // 彩蛋里松手跳下来：落地以后怎么办由彩蛋接着演。
    return this.busy;
  }

  /**
   * 他要吊在哪儿：箭尾的柄，在真光标（箭头尖）右下方一点。身子要整个悬在地面以上、留在屏幕里，
   * 不然就把这一点挪过去（光标贴着地面、贴着屏幕边时）。
   */
  private hangGrip(): Vec2 {
    const { motor, stage } = this.ctx;
    const grip = add(motor.gripTarget, OFFICE_CURSOR.stem);
    const hand = motor.hangPoint("R");
    const b = stage.bounds();
    grip.x = clamp(grip.x, b.left + 32 + hand.x, b.right - 32 + hand.x);
    // 身子吊在手上会斜过去（手不在质心正上方），脚比竖直吊着时低：按斜到静止角时最低那只脚量。
    grip.y = Math.min(grip.y, stage.floorAt(grip.x - hand.x) - motor.hangDrop("R") - HANG_CLEARANCE);
    return grip;
  }

  /** 眼睛正对前方，盯着屏幕外的你。 */
  private *stare(seconds: number): Script {
    const { motor } = this.ctx;
    for (let t = 0; t < seconds; ) {
      motor.lookAt(motor.geometry.head.center);
      t += yield null;
    }
  }

  private *weary(): Script {
    const ctx = this.ctx;
    const { motor, speech, stage } = ctx;
    try {
      // 1) 攥住光标：松开拖拽，留一支手绘的钉在真光标的位置，他伸出前面那只手攥住箭尾，身子吊上去。
      this.letSlip();
      const grip = this.hangGrip();
      this.host.forceRelease();
      stage.cursor = { tip: { x: grip.x - OFFICE_CURSOR.stem.x, y: grip.y - OFFICE_CURSOR.stem.y }, fade: 1, fading: false };
      motor.dragTo(grip);
      motor.lockFacing(motor.facing);
      motor.setExpression("weary");
      motor.lookAt(grip);
      motor.override("gripR", 1);
      motor.setHandGoal("R", { kind: "world", at: () => motor.grip, pinned: false }, SPRING.gesture);
      motor.hangBy("R", 0.3);
      motor.kick("squash", -1.8);
      yield 0.5;

      // 2) 单手吊着，挤地铁拉吊环的架势，盯着你：……
      yield* this.stare(0.6);
      speech.say({ text: "..." }, 1.4);
      motor.setMark("sweat", 0.8);
      yield* this.stare(1.6);
      motor.setMark("sweat", null);

      // 3) 松手跳下来。那支光标留在半空，淡掉。
      motor.override("gripR", null);
      motor.releaseHand("R");
      motor.lockFacing(null);
      motor.lookAt(null);
      motor.letGo({ x: 0, y: -85 });
      if (stage.cursor) stage.cursor.fading = true;
      yield* until(() => motor.mode === "ground", 6);

      // 4) 回正：愣一下；抻抻领带站直；歪歪脖子；长出一口气。
      yield 0.45;
      lib.holdLocal(ctx, "R", { x: 11, y: -41 }, SPRING.gesture);
      lib.holdLocal(ctx, "L", { x: 4, y: -39 }, SPRING.gesture);
      yield 0.3;
      lib.holdLocal(ctx, "R", { x: 11, y: -31 }, SPRING.gesture);
      lib.holdLocal(ctx, "L", { x: 4, y: -30 }, SPRING.gesture);
      motor.kick("squash", -2);
      yield 0.3;
      motor.releaseHand("L");
      motor.releaseHand("R");
      yield 0.25;
      motor.kick("headTilt", 1);
      yield 0.3;
      motor.kick("headTilt", -1);
      yield 0.45;
      speech.say({ text: "…sigh" }, 1.6);
      motor.kick("squash", 1.4);
      yield 1.4;

      // 5) 耷拉着肩膀走回工位，坐下，接着盯屏幕。
      motor.pace = TRUDGE_PACE;
      if (!stage.atHome(motor.root.x)) {
        for (const x of stage.homeRoute(motor.root.x)) yield* lib.walkTo(ctx, x);
      }
      motor.setExpression("weary");
      yield* lib.goSit(ctx);
      motor.pace = 1;
      motor.setExpression("focus");
      yield 1.8;
    } finally {
      lib.cleanup(ctx);
      motor.pace = 1;
      // 演到一半被打断（控制台直接点了别的动作）：还吊着就松手，不能悬在半空。
      if (motor.mode === "held") motor.letGo({ x: 0, y: 0 });
      if (stage.cursor) stage.cursor.fading = true;
    }
  }
}
