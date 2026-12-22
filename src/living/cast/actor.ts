import { ActionRunner } from "../motion/actions";
import type { CharacterMotor } from "../motion/motor";
import { Speech } from "../scene/speech";

/**
 * 台上的一个角色：身体（运动层）、动作播放器、自己的气泡。
 *
 * 主角由大脑驱动（behavior/brain.ts）；来访的角色由导演排的戏驱动（./director.ts）。
 * 谁拿着哪件道具记在道具上（Prop.holder：哪个身体的哪只手），所以几个角色可以互相递东西。
 */
export class Actor {
  readonly runner = new ActionRunner();
  readonly speech = new Speech();

  constructor(
    /** 稳定的名字（"host"、"buyer-1"……）：画面签名、调试读数里认人用。 */
    readonly id: string,
    readonly motor: CharacterMotor,
  ) {}

  /** 脚下的地面（世界 y）：各人走各自的地面，主角在场景的家里，访客在场景给访客的那条路上。 */
  groundY(): number {
    return this.motor.floorAt(this.motor.root.x);
  }

  /** 推进一个固定步长：身体和气泡。动作由驱动它的大脑或导演推进。 */
  step(dt: number): void {
    this.motor.step(dt);
    this.speech.update(dt);
  }
}
