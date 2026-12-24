import { Dyn1, SPRING } from "../core/dynamics";
import type { BubbleSprite, BubbleText } from "./bubble-art";
import type { Prop } from "./props";

/** 气泡里装什么：贴图气泡、手写文字气泡，或者放大展示一件东西（工件、便利贴）。 */
export interface Utterance {
  sprite?: BubbleSprite;
  text?: BubbleText;
  piece?: Prop;
}

export interface Bubble {
  /** 贴图气泡或手写文字气泡。 */
  sprite: BubbleSprite | null;
  text: BubbleText | null;
  /** 气泡里放大展示的东西：工件（切面、成品）、便利贴。 */
  piece: Prop | null;
  pop: Dyn1;
  age: number;
  life: number;
}

/** 一个角色说的话：同一时刻只有一个气泡，新的一句顶掉旧的。气泡挂在说话人的头顶。 */
export class Speech {
  bubble: Bubble | null = null;

  say(content: Utterance, seconds: number): void {
    const pop = new Dyn1(SPRING.pop, 0);
    this.bubble = { sprite: content.sprite ?? null, text: content.text ?? null, piece: content.piece ?? null, pop, age: 0, life: seconds };
  }

  hush(): void {
    if (this.bubble) this.bubble.life = Math.min(this.bubble.life, this.bubble.age);
  }

  update(dt: number): void {
    const bubble = this.bubble;
    if (!bubble) return;
    bubble.age += dt;
    bubble.pop.step(dt, bubble.age < bubble.life ? 1 : 0);
    if (bubble.age > bubble.life && bubble.pop.y < 0.03) this.bubble = null;
  }
}
