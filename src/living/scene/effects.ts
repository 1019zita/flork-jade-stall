import { Dyn1, SPRING } from "../core/dynamics";
import type { Vec2 } from "../core/math";
import type { Rng } from "../core/random";
import type { Prop } from "./props";
import type { SpriteKey } from "./assets";

export type BubbleSprite = Extract<SpriteKey, "bubbleGood" | "bubbleOops" | "bubbleWaiting" | "bubbleOpenedGreen" | "bubbleCutting">;

export interface Bubble {
  /** 贴图气泡或手写文字气泡。 */
  sprite: BubbleSprite | null;
  text: string | null;
  /** 气泡里放大展示的工件（切面、成品）。 */
  piece: Prop | null;
  pop: Dyn1;
  age: number;
  life: number;
}

/** 程序化粒子：水珠、火花、石屑。 */
export type ParticleShape = "drop" | "spark" | "grit";

export interface Particle {
  sprite: SpriteKey | null;
  shape?: ParticleShape;
  color?: string;
  gravity?: number;
  pos: Vec2;
  vel: Vec2;
  angle: number;
  spin: number;
  size: number;
  grow: number;
  age: number;
  life: number;
}

/**
 * 气泡与粒子：都只是“带寿命的弹簧/弹道”，不是预先画好的序列帧。
 */
export class Effects {
  bubble: Bubble | null = null;
  readonly particles: Particle[] = [];

  constructor(private readonly rng: Rng) {}

  say(content: { sprite?: BubbleSprite; text?: string; piece?: Prop }, seconds: number): void {
    const pop = new Dyn1(SPRING.pop, 0);
    this.bubble = { sprite: content.sprite ?? null, text: content.text ?? null, piece: content.piece ?? null, pop, age: 0, life: seconds };
  }

  hush(): void {
    if (this.bubble) this.bubble.life = Math.min(this.bubble.life, this.bubble.age);
  }

  /** 落地扬尘。 */
  puff(at: Vec2, strength: number): void {
    const count = Math.round(2 + Math.min(4, strength * 3));
    for (let i = 0; i < count; i += 1) {
      const dir = i % 2 === 0 ? -1 : 1;
      this.particles.push({
        sprite: "dust",
        pos: { x: at.x + dir * this.rng.range(4, 14), y: at.y - this.rng.range(0, 3) },
        vel: { x: dir * this.rng.range(14, 34) * (0.6 + strength), y: -this.rng.range(6, 18) },
        angle: this.rng.range(-0.4, 0.4),
        spin: this.rng.range(-1, 1),
        size: this.rng.range(7, 11),
        grow: 9,
        age: 0,
        life: this.rng.range(0.45, 0.75),
      });
    }
  }

  /** 绿色闪光（石头透出翠色）。 */
  sparkle(at: Vec2, count = 3): void {
    for (let i = 0; i < count; i += 1) {
      this.particles.push({
        sprite: "sparkle",
        pos: { x: at.x + this.rng.range(-12, 12), y: at.y + this.rng.range(-10, 6) },
        vel: { x: this.rng.range(-8, 8), y: -this.rng.range(10, 22) },
        angle: this.rng.range(-0.5, 0.5),
        spin: this.rng.range(-2, 2),
        size: this.rng.range(6, 10),
        grow: -2,
        age: -i * 0.12,
        life: 0.9,
      });
    }
  }

  /** 喷水：一串水珠沿 `dir` 方向喷出。 */
  spray(at: Vec2, dir: number, count = 8): void {
    for (let i = 0; i < count; i += 1) {
      const a = dir + this.rng.range(-0.22, 0.22);
      const v = this.rng.range(50, 90);
      this.particles.push({
        sprite: null,
        shape: "drop",
        color: "rgba(150, 200, 230, 0.9)",
        gravity: 160,
        pos: { ...at },
        vel: { x: Math.cos(a) * v, y: Math.sin(a) * v },
        angle: a,
        spin: 0,
        size: this.rng.range(0.7, 1.2),
        grow: 0,
        age: -i * 0.012,
        life: this.rng.range(0.3, 0.5),
      });
    }
  }

  /** 磨、切时迸出的火花。 */
  sparks(at: Vec2, count = 4, dir = -Math.PI / 2, spread = 1.2): void {
    for (let i = 0; i < count; i += 1) {
      const a = dir + this.rng.range(-spread, spread);
      const v = this.rng.range(40, 95);
      this.particles.push({
        sprite: null,
        shape: "spark",
        color: this.rng.chance(0.5) ? "rgba(255, 236, 160, 1)" : "rgba(255, 255, 255, 1)",
        gravity: 120,
        pos: { ...at },
        vel: { x: Math.cos(a) * v, y: Math.sin(a) * v },
        angle: a,
        spin: 0,
        size: this.rng.range(0.25, 0.45),
        grow: 0,
        age: 0,
        life: this.rng.range(0.15, 0.32),
      });
    }
  }

  /** 石屑、石粉：带颜色、落得快。 */
  grit(at: Vec2, count = 4, color = "rgba(160, 156, 148, 0.95)", dir = -Math.PI / 2, spread = 1.1): void {
    for (let i = 0; i < count; i += 1) {
      const a = dir + this.rng.range(-spread, spread);
      const v = this.rng.range(15, 45);
      this.particles.push({
        sprite: null,
        shape: "grit",
        color,
        gravity: 190,
        pos: { x: at.x + this.rng.range(-0.6, 0.6), y: at.y + this.rng.range(-0.6, 0.6) },
        vel: { x: Math.cos(a) * v, y: Math.sin(a) * v },
        angle: this.rng.range(0, 6.28),
        spin: this.rng.range(-8, 8),
        size: this.rng.range(0.45, 0.95),
        grow: 0,
        age: 0,
        life: this.rng.range(0.35, 0.6),
      });
    }
  }

  /** 一团飘着的贴图（乌云、汗滴）。 */
  float(sprite: SpriteKey, at: Vec2, size: number, life: number, vel: Vec2 = { x: 0, y: -3 }): void {
    this.particles.push({ sprite, pos: { ...at }, vel: { ...vel }, gravity: 0, angle: 0, spin: 0, size, grow: 0, age: 0, life });
  }

  update(dt: number): void {
    const bubble = this.bubble;
    if (bubble) {
      bubble.age += dt;
      bubble.pop.step(dt, bubble.age < bubble.life ? 1 : 0);
      if (bubble.age > bubble.life && bubble.pop.y < 0.03) this.bubble = null;
    }
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age < 0) continue;
      const drag = p.shape ? 0.6 : 2.2;
      p.vel.x *= 1 - drag * dt;
      p.vel.y = p.vel.y * (1 - drag * dt) + (p.gravity ?? 4) * dt;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.angle += p.spin * dt;
      p.size = Math.max(1, p.size + p.grow * dt);
      if (p.age >= p.life) this.particles.splice(i, 1);
    }
  }
}
