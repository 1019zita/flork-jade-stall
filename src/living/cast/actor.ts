import { ActionRunner } from "../motion/actions";
import type { CharacterMotor } from "../motion/motor";
import { Speech } from "../scene/speech";
import type { Outfit } from "../scene/wear";

/**
 * 台上的一个角色：身体（运动层）、动作播放器、自己的气泡、一身穿戴。
 *
 * 主角由大脑驱动（behavior/brain.ts）；来访的角色由导演排的戏驱动（./director.ts）。
 * 谁拿着哪件道具记在道具上（Prop.holder：哪个身体的哪只手），所以几个角色可以互相递东西。
 */
export class Actor {
  readonly runner = new ActionRunner();
  readonly speech = new Speech();
  /**
   * 正在做重复的小动作（敲键盘、趴着睡）时，画面按这个帧率（格/秒）画就够了，看上去像一格一格的手绘动画，也省电；
   * null = 照常。动作里设，收尾时清掉（motion/action-library.ts 的 cleanup）。模拟一直是 120 Hz。
   */
  cadence: number | null = null;
  /** 穿戴在身上的东西（来串门的同事靠它认人）；主角平时什么都不戴。 */
  outfit: Outfit | null = null;

  constructor(
    /** 稳定的名字（"host"、"buyer-1"……）：画面签名、调试读数里认人用。 */
    readonly id: string,
    readonly motor: CharacterMotor,
  ) {}

  /** 脚下的地面（世界 y）：各人走各自的地面，主角在场景的家里，访客在场景给访客的那条路上。 */
  groundY(): number {
    return this.motor.floorAt(this.motor.root.x);
  }

  /** 推进一个固定步长：身体、身上荡着的东西和气泡。动作由驱动它的大脑或导演推进。 */
  step(dt: number): void {
    this.motor.step(dt);
    this.outfit?.step(dt, this.motor.geometry.head);
    this.speech.update(dt);
  }

  /** 场景被拖动、世界整体平移了，人要留在屏幕原地：连同身上荡着的东西一起反向平移。 */
  shiftX(dx: number): void {
    this.motor.shiftX(dx);
    this.outfit?.shiftX(dx);
  }
}
