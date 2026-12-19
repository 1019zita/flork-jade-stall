import { Dyn1, SPRING } from "../core/dynamics";
import { clamp, type Vec2 } from "../core/math";
import type { Rng } from "../core/random";
import { createStone, type JadeStone } from "../jade/material";
import { JadePiece } from "../jade/piece";
import type { CharacterMotor } from "../motion/motor";
import type { Prop } from "./props";
import type { SpriteKey } from "./assets";
import type { ScreenBounds } from "./stall-scene";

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

export interface PebblePalette {
  base: readonly [number, number, number];
  light: readonly [number, number, number];
  dark: readonly [number, number, number];
}

export type Pebble = {
  pos: Vec2;
  vel: Vec2;
  angle: number;
  spin: number;
  radius: number;
  /** 围绕原点的不规则多边形顶点（世界单位）。 */
  outline: Vec2[];
  fill: string;
  highlight: string;
  shade: string;
  restitution: number;
  age: number;
  life: number;
  chipped: boolean;
  /** 砸中屏幕边框瞬间的弹性压扁量（0..1，快速衰减）。 */
  squash: number;
  /** 最近一次碰撞法向角（世界弧度）。 */
  impactAngle: number;
  /** 与屏幕四条边框累计碰撞次数。 */
  bounces: number;
} & (
  | { isBoulder?: false }
  | {
      isBoulder: true;
      piece: JadePiece;
      scale: number;
      settleAngle?: number;
      /** 首次撞框震脱鼠标，首次落地震动摊位。两者可能相隔数十帧。 */
      shocked: boolean;
      landed: boolean;
    }
);

export const MAX_PEBBLES = 160;
const PEBBLE_GRAVITY = 620;
const DEFAULT_PEBBLE_BOUNDS: ScreenBounds = { left: 0, right: 292, top: 0, floor: 235.18 };
const PEBBLE_PALETTES: readonly PebblePalette[] = [
  { base: [150, 148, 140], light: [198, 196, 188], dark: [104, 102, 97] },
  { base: [186, 160, 116], light: [224, 206, 162], dark: [138, 114, 80] },
  { base: [88, 84, 80], light: [132, 128, 122], dark: [52, 50, 48] },
  { base: [142, 114, 86], light: [188, 162, 128], dark: [98, 76, 56] },
];

const tintRgb = (c: readonly [number, number, number], mul: number): string =>
  `rgb(${clamp(Math.round(c[0] * mul), 0, 255)}, ${clamp(Math.round(c[1] * mul), 0, 255)}, ${clamp(Math.round(c[2] * mul), 0, 255)})`;

/** 最后一次回弹后，沿余下的滚动方向找宽面朝下、重心最低的支撑姿态。每块只算一次。 */
function restingAngle(p: Pebble): number {
  const broadSide = Math.round((p.angle + p.spin * 0.06) / Math.PI) * Math.PI;
  let best = broadSide;
  let lowest = Infinity;
  for (let i = -15; i <= 15; i++) {
    const angle = broadSide + (i * Math.PI) / 90;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    let height = 0;
    for (const pt of p.outline) height = Math.max(height, pt.x * s + pt.y * c);
    if (height < lowest) {
      lowest = height;
      best = angle;
    }
  }
  return best;
}

/**
 * 气泡与粒子：都只是“带寿命的弹簧/弹道”，不是预先画好的序列帧。
 */
export class Effects {
  bubble: Bubble | null = null;
  readonly particles: Particle[] = [];
  readonly pebbles: Pebble[] = [];
  onBoulderImpact: ((contact: Vec2, inwardAngle: number, impactSpeed: number) => void) | null = null;
  onBoulderLand: ((x: number, speed: number) => void) | null = null;
  wildSpinTime = 0;
  boulderLaunched = false;
  private shakeCharge = 0;
  private pebbleCooldown = 0;
  private wildSpinGrace = 0;
  private wildPourAcc = 0;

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

  /** 新一次拎起时重置甩动蓄能。 */
  resetSwing(): void {
    this.shakeCharge = 0;
    this.pebbleCooldown = 0;
    this.wildSpinTime = 0;
    this.wildSpinGrace = 0;
    this.wildPourAcc = 0;
    this.boulderLaunched = false;
  }

  /** 拖动摊位引起世界水平平移时，让小石子留在屏幕原位。 */
  shiftX(dx: number): void {
    if (dx === 0) return;
    for (const p of this.pebbles) p.pos.x += dx;
  }

  private makeRoomForPebble(): void {
    while (this.pebbles.length >= MAX_PEBBLES) {
      const idx = this.pebbles.findIndex((p) => !p.isBoulder);
      this.pebbles.splice(idx >= 0 ? idx : 0, 1);
    }
  }

  /** 生成一颗带多边形棱角与阴影面的小石子。 */
  spawnPebble(
    at: Vec2,
    vel: Vec2,
    options: { radius?: number; palette?: PebblePalette; chipped?: boolean; life?: number } = {},
  ): Pebble {
    this.makeRoomForPebble();
    const radius = options.radius ?? this.rng.range(2.1, 3.7);
    const sides = 7;
    const outline: Vec2[] = [];
    for (let i = 0; i < sides; i += 1) {
      const a = (i / sides) * Math.PI * 2 + this.rng.range(-0.18, 0.18);
      const r = radius * this.rng.range(0.72, 1.15);
      outline.push({ x: Math.cos(a) * r, y: Math.sin(a) * r * 0.88 });
    }
    const useOwnerPalette = options.palette && this.rng.chance(0.65);
    const pal = useOwnerPalette ? options.palette! : this.rng.pick(PEBBLE_PALETTES);
    const jitter = this.rng.range(0.92, 1.08);
    const pebble: Pebble = {
      pos: { ...at },
      vel: { ...vel },
      angle: this.rng.range(0, Math.PI * 2),
      spin: this.rng.range(-12, 12),
      radius,
      outline,
      fill: tintRgb(pal.base, jitter),
      highlight: tintRgb(pal.light, jitter),
      shade: tintRgb(pal.dark, jitter),
      restitution: this.rng.range(0.45, 0.58),
      age: 0,
      life: options.life ?? this.rng.range(2.6, 3.8),
      chipped: options.chipped ?? false,
      squash: 0,
      impactAngle: 0,
      bounces: 0,
    };
    this.pebbles.push(pebble);
    return pebble;
  }

  /**
   * 拎起来被甩时从身上甩出小石子：静止拎着或慢速平移时不掉落，
   * 快速甩动或来回猛晃时按甩动强度连续甩出并携带惯性初速度。
   */
  emitSwingPebbles(dt: number, motor: CharacterMotor, palette?: PebblePalette): number {
    this.pebbleCooldown = Math.max(0, this.pebbleCooldown - dt);
    if (motor.mode !== "held") return 0;
    const bodyVel = motor.pointVelocity({ x: 0, y: -24 });
    const bodySpeed = Math.hypot(bodyVel.x, bodyVel.y);
    const acc = motor.pivotAcceleration;
    const accMag = Math.hypot(acc.x, acc.y);
    const spinMag = Math.abs(motor.rotVel);
    const intensity = Math.max((bodySpeed - 175) / 290, (accMag - 1250) / 2500, (spinMag - 2.8) / 4.0);
    if (intensity <= 0) {
      this.shakeCharge = Math.max(0, this.shakeCharge - dt * 2.5);
      return 0;
    }
    this.shakeCharge += dt * (2.8 + Math.min(5.2, intensity * 4.2));
    let spawned = 0;
    while (this.shakeCharge >= 1 && this.pebbleCooldown <= 0) {
      this.shakeCharge -= 1;
      this.pebbleCooldown = intensity > 1.1 ? 0.045 : 0.075;
      const local = { x: this.rng.range(-15, 16), y: this.rng.range(-42, -8) };
      const at = motor.localToWorld(local);
      const vLocal = motor.pointVelocity(local);
      let vx = vLocal.x - acc.x * 0.055 + this.rng.range(-55, 55);
      let vy = vLocal.y - acc.y * 0.055 + this.rng.range(-55, 35);
      const minLaunch = 190 + Math.min(260, intensity * 120);
      const speed = Math.hypot(vx, vy);
      if (speed < minLaunch) {
        if (speed > 1e-3) {
          const k = minLaunch / speed;
          vx *= k;
          vy *= k;
        } else {
          const dir = Math.sign(motor.rotVel) || 1;
          vx = dir * minLaunch * 0.85;
          vy = -minLaunch * 0.45;
        }
      }
      const cap = 1180;
      const finalSpeed = Math.hypot(vx, vy);
      if (finalSpeed > cap) {
        const k = cap / finalSpeed;
        vx *= k;
        vy *= k;
      }
      this.spawnPebble(at, { x: vx, y: vy }, { palette });
      spawned += 1;
    }
    return spawned;
  }

  /**
   * 隐藏彩蛋：角色被拖到桌下/底边疯狂旋转时，10 秒内石子越掉越多直到大量倾泻，
   * 并在第 10 秒甩出一颗与角色等大的超大石头砸向屏幕边框。返回本帧是否刚发射巨石。
   */
  updateWildSpin(dt: number, motor: CharacterMotor, screen?: ScreenBounds | null, stone?: JadeStone): boolean {
    if (motor.mode !== "held" || this.boulderLaunched) {
      this.wildSpinGrace = 0;
      this.wildSpinTime = Math.max(0, this.wildSpinTime - dt * 3);
      return false;
    }
    if (motor.isWildSpinning) {
      this.wildSpinGrace = 0.5;
    } else {
      this.wildSpinGrace = Math.max(0, this.wildSpinGrace - dt);
    }
    if (this.wildSpinGrace <= 0) {
      this.wildSpinTime = Math.max(0, this.wildSpinTime - dt * 2.5);
      return false;
    }
    this.wildSpinTime += dt;
    const progress = clamp(this.wildSpinTime / 10, 0, 1);
    const rate = 5 + 15 * progress + 72 * progress * progress * progress;
    this.wildPourAcc += rate * dt;
    while (this.wildPourAcc >= 1) {
      this.wildPourAcc -= 1;
      const local = { x: this.rng.range(-16, 17), y: this.rng.range(-48, -6) };
      const at = motor.localToWorld(local);
      const tangent = motor.pointVelocity(local);
      const baseAngle =
        Math.hypot(tangent.x, tangent.y) > 40
          ? Math.atan2(tangent.y, tangent.x)
          : this.rng.range(-Math.PI, 0);
      const angle = baseAngle + this.rng.range(-0.95, 0.95);
      const speed = (320 + progress * 560) * this.rng.range(0.75, 1.18);
      const pebble = this.spawnPebble(
        at,
        { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed - 60 * progress },
        {
          radius: this.rng.range(2.0, 3.4 + progress * 3.2),
          palette: stone?.skin,
          life: this.rng.range(2.2, 3.6),
        },
      );
      if (progress > 0.55 && this.rng.chance(0.35)) {
        this.grit(at, 1, pebble.fill, angle, 0.8);
      }
    }
    if (this.wildSpinTime >= 10) {
      this.boulderLaunched = true;
      this.wildPourAcc = 0;
      this.launchGiantBoulder(motor, screen ?? DEFAULT_PEBBLE_BOUNDS, stone ?? createStone(Math.floor(this.rng.range(1, 1e7))));
      return true;
    }
    return false;
  }

  /** 在第 10 秒甩出一颗与 Flork 身体等大的超大原石砸向屏幕边框。 */
  private launchGiantBoulder(motor: CharacterMotor, b: ScreenBounds, stone: JadeStone): Pebble {
    this.makeRoomForPebble();
    // 共用这批料的水彩皮壳和纹路，但彩蛋不参与桌上工件的加工和拾取。
    const radius = 32;
    const pal = stone.skin;
    const dy = stone.shape.height / 2;
    const piece = JadePiece.raw(stone, { x: 0, y: dy });
    const scale = radius / Math.max(...piece.outline.map(({ x, y }) => Math.hypot(x, y + dy)));
    const outline = piece.outline.map(({ x, y }) => ({ x: x * scale, y: (y + dy) * scale }));

    const center = motor.localToWorld({ x: 0, y: -32 });
    const minX = Math.min(b.left + radius + 4, (b.left + b.right) / 2);
    const maxX = Math.max(b.right - radius - 4, (b.left + b.right) / 2);
    const minY = Math.min(b.top + radius + 4, (b.top + b.floor) / 2);
    const maxY = Math.max(b.floor - radius - 28, minY);
    const start: Vec2 = {
      x: clamp(center.x, minX, maxX),
      y: clamp(center.y, minY, maxY),
    };

    const distLeft = start.x - b.left;
    const distRight = b.right - start.x;
    const minSide = Math.min(distLeft, distRight);
    let vel: Vec2;
    if (minSide < 260) {
      const dirX = distRight <= distLeft ? 1 : -1;
      vel = { x: dirX * 880, y: -240 };
    } else {
      start.y = Math.max(minY, Math.min(start.y, b.floor - radius - 52));
      const spinDir = Math.sign(motor.rotVel) || 1;
      vel = { x: spinDir * 520, y: 760 };
    }

    const boulder: Pebble = {
      pos: start,
      vel,
      angle: this.rng.range(0, Math.PI * 2),
      spin: (Math.sign(vel.x) || 1) * 9.5,
      radius,
      outline,
      fill: tintRgb(pal.base, 0.96),
      highlight: tintRgb(pal.light, 1.02),
      shade: tintRgb(pal.dark, 0.92),
      restitution: 0.26,
      age: 0,
      life: 4.6,
      chipped: false,
      squash: 0,
      impactAngle: 0,
      bounces: 0,
      isBoulder: true,
      shocked: false,
      landed: false,
      piece,
      scale,
    };
    this.pebbles.push(boulder);
    return boulder;
  }

  private onBorderImpact(p: Pebble, contact: Vec2, inwardAngle: number, vn: number, b: ScreenBounds): void {
    p.bounces += 1;
    if (p.isBoulder) {
      p.squash = Math.max(p.squash, clamp(vn / 560, 0.16, 0.72));
      p.impactAngle = inwardAngle;
      if (!p.shocked) {
        p.shocked = true;
        this.puff(contact, 2.2);
        this.grit(contact, 14, p.fill, inwardAngle, 1.1);
        this.sparks(contact, 7, inwardAngle, 0.95);
        // 倒序更新时不能挤掉数组头部的石子，否则同一帧会重复推进巨石。
        for (let k = 0; k < 4 && this.pebbles.length < MAX_PEBBLES; k += 1) {
          const chipRadius = this.rng.range(3.8, 5.8);
          const spawnAt = {
            x: clamp(contact.x + Math.cos(inwardAngle) * chipRadius, b.left + chipRadius, b.right - chipRadius),
            y: clamp(contact.y + Math.sin(inwardAngle) * chipRadius, b.top + chipRadius, b.floor - chipRadius),
          };
          const a = inwardAngle + this.rng.range(-0.95, 0.95);
          const sp = Math.max(220, vn * 0.45) * this.rng.range(0.7, 1.15);
          this.spawnPebble(
            spawnAt,
            { x: Math.cos(a) * sp, y: Math.sin(a) * sp - 40 },
            { radius: chipRadius, chipped: true, life: this.rng.range(1.8, 2.8) },
          );
        }
        this.onBoulderImpact?.(contact, inwardAngle, vn);
      }
      return;
    }
    if (vn > 55) {
      p.squash = Math.max(p.squash, clamp(vn / 520, 0.14, 0.85));
      p.impactAngle = inwardAngle;
    }
    if (vn > 95) {
      this.grit(contact, Math.min(5, 1 + Math.floor(vn / 130)), p.fill, inwardAngle, 0.95);
    }
    if (vn > 260) {
      this.sparks(contact, vn > 450 ? 3 : 1, inwardAngle, 0.85);
    }
    if (vn > 400 && !p.chipped && p.radius > 2.2 && this.pebbles.length < MAX_PEBBLES) {
      p.chipped = true;
      const chipRadius = p.radius * 0.48;
      const spawnAt = {
        x: clamp(contact.x + Math.cos(inwardAngle) * chipRadius, b.left + chipRadius, b.right - chipRadius),
        y: clamp(contact.y + Math.sin(inwardAngle) * chipRadius, b.top + chipRadius, b.floor - chipRadius),
      };
      const angle = inwardAngle + this.rng.range(-0.7, 0.7);
      const speed = vn * 0.42;
      this.spawnPebble(
        spawnAt,
        { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
        {
          radius: chipRadius,
          chipped: true,
          life: this.rng.range(1.1, 1.7),
        },
      );
    }
  }

  update(dt: number, screen?: ScreenBounds | null): void {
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
    const b = screen ?? DEFAULT_PEBBLE_BOUNDS;
    for (let i = this.pebbles.length - 1; i >= 0; i -= 1) {
      const p = this.pebbles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.pebbles.splice(i, 1);
        continue;
      }
      p.squash *= Math.exp(-dt * 26);
      p.vel.x *= 1 - 0.12 * dt;
      p.vel.y = p.vel.y * (1 - 0.12 * dt) + PEBBLE_GRAVITY * dt;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.angle += p.spin * dt;

      // 左边框
      if (p.pos.x - p.radius < b.left) {
        const vn = -p.vel.x;
        p.pos.x = b.left + p.radius;
        if (vn > 0) {
          p.vel.x = vn * p.restitution;
          p.vel.y *= 0.8;
          p.spin = clamp(p.spin * 0.45 + (p.vel.y / p.radius) * 0.35 + this.rng.range(-4, 4), -24, 24);
          this.onBorderImpact(p, { x: b.left, y: p.pos.y }, 0, vn, b);
        }
      }
      // 右边框
      if (p.pos.x + p.radius > b.right) {
        const vn = p.vel.x;
        p.pos.x = b.right - p.radius;
        if (vn > 0) {
          p.vel.x = -vn * p.restitution;
          p.vel.y *= 0.8;
          p.spin = clamp(p.spin * 0.45 - (p.vel.y / p.radius) * 0.35 + this.rng.range(-4, 4), -24, 24);
          this.onBorderImpact(p, { x: b.right, y: p.pos.y }, Math.PI, vn, b);
        }
      }
      // 上边框 / 天花板
      if (p.pos.y - p.radius < b.top) {
        const vn = -p.vel.y;
        p.pos.y = b.top + p.radius;
        if (vn > 0) {
          p.vel.y = vn * p.restitution;
          p.vel.x *= 0.82;
          p.spin = clamp(p.spin * 0.45 - (p.vel.x / p.radius) * 0.35 + this.rng.range(-4, 4), -24, 24);
          this.onBorderImpact(p, { x: p.pos.x, y: b.top }, Math.PI / 2, vn, b);
        }
      }
      // 下边框 / 屏幕底边
      if (p.pos.y + p.radius > b.floor) {
        const vn = p.vel.y;
        p.pos.y = b.floor - p.radius;
        if (p.isBoulder && !p.landed && vn > 0) {
          p.landed = true;
          // 直接砸地时，首次撞框已经会扬尘。先撞墙的巨石在落点补一圈石屑。
          if (p.shocked) {
            const contact = { x: p.pos.x, y: b.floor };
            this.puff(contact, 2.2);
            this.grit(contact, 12, p.fill, -Math.PI / 2, 1.3);
          }
          this.onBoulderLand?.(p.pos.x, vn);
        }
        if (vn > 22) {
          p.vel.y = -vn * (p.restitution * 0.86);
          p.vel.x *= 0.76;
          p.spin = clamp((p.vel.x / p.radius) * 0.55 + this.rng.range(-3, 3), -22, 22);
          this.onBorderImpact(p, { x: p.pos.x, y: b.floor }, -Math.PI / 2, vn, b);
        } else {
          p.vel.y = 0;
          p.vel.x *= Math.exp(-dt * 8.5);
          if (Math.abs(p.vel.x) < 2) p.vel.x = 0;
          const rolling = p.vel.x / Math.max(1.4, p.radius);
          if (p.isBoulder) {
            p.settleAngle ??= restingAngle(p);
            p.spin += ((p.settleAngle - p.angle) * 155 + (rolling - p.spin) * 15) * dt;
          } else {
            p.spin = rolling;
          }
        }
      }
    }
  }
}
