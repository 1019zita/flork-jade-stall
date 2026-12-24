import { clamp, type Vec2 } from "../core/math";
import type { Rng } from "../core/random";
import { createStone, type JadeStone } from "../jade/material";
import { JadePiece } from "../jade/piece";
import type { CharacterMotor } from "../motion/motor";
import type { SpriteKey } from "./assets";
import type { ScreenBounds } from "./stage";

/** 程序化粒子：水珠、火花、石屑、彩纸屑。 */
export type ParticleShape = "drop" | "spark" | "grit" | "paper";

export interface Particle {
  sprite: SpriteKey | null;
  shape?: ParticleShape;
  color?: string;
  gravity?: number;
  /** 空气阻力（每秒）：彩纸屑喷出来一下子就慢了，飘着往下落。 */
  drag?: number;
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

/**
 * 甩出来的小东西的手感：笔一类的细长硬物、订书机一类的沉东西、会弹会滚的纸团、飘的纸片（便利贴）、轻巧的夹子。
 */
export type LitterKind = "stick" | "block" | "ball" | "sheet" | "clip";

/** 一种会被甩出来的小东西（形态自己列清单，见工位的 office-supplies.ts）。 */
export interface LitterSpec {
  /** SpriteStore 里的键：贴图拉伸进 w × h 的框（世界单位）。 */
  readonly sprite: string;
  readonly kind: LitterKind;
  readonly w: number;
  readonly h: number;
  /** 落在地上平躺时竖直方向压成多少（1 = 立着的东西，比如订书机；便利贴压成一条）。 */
  readonly lies: number;
  /** 抽签权重。 */
  readonly weight: number;
}

export interface Litter {
  readonly spec: LitterSpec;
  pos: Vec2;
  vel: Vec2;
  angle: number;
  spin: number;
  /** 纸片翻面的相位：画的时候横向按 cos 压扁（翻到背面时镜像）。 */
  flip: number;
  /** 纸片飘的时候左右荡的相位。 */
  sway: number;
  /** 竖直方向的压扁：1 → 落地后平躺的 `spec.lies`。 */
  flat: number;
  /** 撞框瞬间的弹性压扁（0..1，快速衰减）。 */
  squash: number;
  /** 落在地上不弹了：滑一下停住、躺平。 */
  resting: boolean;
  age: number;
  life: number;
}

/** 每种手感的重力、空气阻力、弹性、乱转的快慢。纸片阻力大，飘着落下来。 */
const LITTER_FEEL: Record<LitterKind, { gravity: number; drag: number; restitution: number; spin: number }> = {
  stick: { gravity: 620, drag: 0.15, restitution: 0.32, spin: 9 },
  block: { gravity: 680, drag: 0.1, restitution: 0.18, spin: 5 },
  ball: { gravity: 620, drag: 0.25, restitution: 0.55, spin: 10 },
  sheet: { gravity: 150, drag: 3.2, restitution: 0.2, spin: 3 },
  clip: { gravity: 620, drag: 0.3, restitution: 0.38, spin: 14 },
};

export const MAX_LITTER = 48;
/** 甩出小东西的频率是石子的多少（东西大，少甩一些）。 */
const LITTER_RATE = 0.55;
/** 最后这么多秒淡出。 */
export const LITTER_FADE = 0.6;

/** 画出来的大小（纸片翻面时横向压扁、落地后竖直压扁、撞框时弹性压扁），世界单位。 */
export function litterSize(p: Litter): { w: number; h: number; mirror: boolean } {
  const c = p.spec.kind === "sheet" ? Math.cos(p.flip) : 1;
  const s = p.squash;
  return { w: p.spec.w * Math.max(0.06, Math.abs(c)) * (1 + s * 0.18), h: p.spec.h * p.flat * (1 - s * 0.25), mirror: c < 0 };
}

/** 转过 `angle` 之后框的半宽、半高。 */
function litterExtent(p: Litter): { hx: number; hy: number } {
  const { w, h } = litterSize(p);
  const c = Math.abs(Math.cos(p.angle));
  const s = Math.abs(Math.sin(p.angle));
  return { hx: 0.5 * (w * c + h * s), hy: 0.5 * (w * s + h * c) };
}

/**
 * 被拎着甩的猛烈程度：≤ 0 是拎着没怎么动（或者慢慢挪），1 上下是在用力甩、来回猛晃或者转圈。
 * 甩出石子、文具，工位的甩久了彩蛋，都按它算。
 */
export function swingIntensity(motor: CharacterMotor): number {
  if (motor.mode !== "held") return 0;
  const bodyVel = motor.pointVelocity({ x: 0, y: -24 });
  const bodySpeed = Math.hypot(bodyVel.x, bodyVel.y);
  const acc = motor.pivotAcceleration;
  const accMag = Math.hypot(acc.x, acc.y);
  const spinMag = Math.abs(motor.rotVel);
  return Math.max((bodySpeed - 175) / 290, (accMag - 1250) / 2500, (spinMag - 2.8) / 4.0);
}

/** 彩纸屑的颜色：和气泡、文具一个调子的几种水彩色。 */
const CONFETTI = ["#e2645f", "#f2c14b", "#6f9ddb", "#6fc08a", "#f39ab0"] as const;

export const MAX_PEBBLES = 160;
const PEBBLE_GRAVITY = 620;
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
 * 全场共用的特效：粒子、石子、彩蛋巨石、甩出来的小东西（工位的文具）。都只是“带寿命的弹簧/弹道”，不是预先画好的序列帧。
 * 气泡跟着说话的人走，在各个角色自己身上（scene/speech.ts）。
 */
export class Effects {
  readonly particles: Particle[] = [];
  readonly pebbles: Pebble[] = [];
  readonly litter: Litter[] = [];
  onBoulderImpact: ((contact: Vec2, inwardAngle: number, impactSpeed: number) => void) | null = null;
  onBoulderLand: ((x: number, speed: number) => void) | null = null;
  wildSpinTime = 0;
  boulderLaunched = false;
  private shakeCharge = 0;
  private pebbleCooldown = 0;
  private wildSpinGrace = 0;
  private wildPourAcc = 0;

  constructor(private readonly rng: Rng) {}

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

  /** 泼出来的水：一大串水珠跟着 `vel` 甩出去、往下掉。`color` 是喝的那种颜色。 */
  spill(at: Vec2, vel: Vec2, color: string, count = 14): void {
    for (let i = 0; i < count; i += 1) {
      const k = this.rng.range(0.35, 1);
      const v = { x: vel.x * k + this.rng.range(-45, 45), y: vel.y * k + this.rng.range(-60, 20) };
      this.particles.push({
        sprite: null,
        shape: "drop",
        color,
        gravity: 520,
        pos: { x: at.x + this.rng.range(-2, 2), y: at.y + this.rng.range(-2, 2) },
        vel: v,
        angle: Math.atan2(v.y, v.x),
        spin: 0,
        size: this.rng.range(0.9, 1.9),
        grow: 0,
        age: -i * 0.008,
        life: this.rng.range(0.5, 0.95),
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

  /** 啪地碰在一起（击掌、碰杯）：几道短墨线朝四面迸出去。 */
  clap(at: Vec2, count = 9): void {
    const turn = this.rng.range(0, Math.PI);
    for (let i = 0; i < count; i += 1) {
      const a = turn + (i / count) * Math.PI * 2 + this.rng.range(-0.12, 0.12);
      const v = this.rng.range(85, 125);
      this.particles.push({
        sprite: null,
        shape: "spark",
        color: i % 3 === 0 ? "#f2b632" : "#17171a",
        gravity: 0,
        pos: { x: at.x + Math.cos(a) * 3.4, y: at.y + Math.sin(a) * 3.4 },
        vel: { x: Math.cos(a) * v, y: Math.sin(a) * v },
        angle: a,
        spin: 0,
        size: this.rng.range(1, 1.35),
        grow: 0,
        age: 0,
        life: this.rng.range(0.2, 0.28),
      });
    }
  }

  /** 礼炮喷出来的彩纸屑：朝 `dir` 喷出去，转眼慢下来，翻着个儿往下飘。 */
  confetti(at: Vec2, dir: number, count = 26): void {
    for (let i = 0; i < count; i += 1) {
      const a = dir + this.rng.range(-0.5, 0.5);
      const v = this.rng.range(130, 330);
      this.particles.push({
        sprite: null,
        shape: "paper",
        color: this.rng.pick(CONFETTI),
        gravity: 135,
        drag: 3.1,
        pos: { x: at.x + this.rng.range(-1.5, 1.5), y: at.y + this.rng.range(-1.5, 1.5) },
        vel: { x: Math.cos(a) * v, y: Math.sin(a) * v },
        angle: this.rng.range(0, 6.28),
        spin: this.rng.range(-7, 7),
        size: this.rng.range(1.9, 3),
        grow: 0,
        age: 0,
        life: this.rng.range(1.7, 2.9),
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

  /** 拖动场景引起世界水平平移时，让小石子和甩出来的小东西留在屏幕原位。 */
  shiftX(dx: number): void {
    if (dx === 0) return;
    for (const p of this.pebbles) p.pos.x += dx;
    for (const p of this.litter) p.pos.x += dx;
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
    return this.emitSwing(dt, motor, 1, (at, vel) => this.spawnPebble(at, vel, { palette }));
  }

  /** 同样的甩法，甩出来的是清单里的小东西（工位：签字笔、便利贴、废纸团、订书机、曲别针……），按权重抽。 */
  emitSwingLitter(dt: number, motor: CharacterMotor, catalog: readonly LitterSpec[]): number {
    return this.emitSwing(dt, motor, LITTER_RATE, (at, vel) => {
      const spec = this.rng.weighted(catalog, (s) => s.weight);
      if (spec) this.spawnLitter(spec, at, vel);
    });
  }

  /** 甩东西的共同部分：按甩动强度蓄能，攒够一个甩出一个，带着身上那一点的速度和惯性飞出去。`rate` 是蓄能快慢的倍数。 */
  private emitSwing(dt: number, motor: CharacterMotor, rate: number, spawn: (at: Vec2, vel: Vec2) => void): number {
    this.pebbleCooldown = Math.max(0, this.pebbleCooldown - dt);
    if (motor.mode !== "held") return 0;
    const acc = motor.pivotAcceleration;
    const intensity = swingIntensity(motor);
    if (intensity <= 0) {
      this.shakeCharge = Math.max(0, this.shakeCharge - dt * 2.5);
      return 0;
    }
    this.shakeCharge += dt * (2.8 + Math.min(5.2, intensity * 4.2)) * rate;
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
      spawn(at, { x: vx, y: vy });
      spawned += 1;
    }
    return spawned;
  }

  /** 甩出一件小东西（满了先挤掉最早的那件）。 */
  spawnLitter(spec: LitterSpec, at: Vec2, vel: Vec2): Litter {
    while (this.litter.length >= MAX_LITTER) this.litter.shift();
    const feel = LITTER_FEEL[spec.kind];
    const sheet = spec.kind === "sheet";
    const item: Litter = {
      spec,
      pos: { ...at },
      vel: { ...vel },
      angle: sheet ? this.rng.range(-0.5, 0.5) : this.rng.range(0, Math.PI * 2),
      spin: this.rng.range(-feel.spin, feel.spin),
      flip: this.rng.range(0, Math.PI * 2),
      sway: this.rng.range(0, Math.PI * 2),
      flat: 1,
      squash: 0,
      resting: false,
      age: 0,
      // 落地以后还在地上躺一会儿（一地狼藉），再淡掉。纸片飘得慢，多给几秒。
      life: sheet ? this.rng.range(6.5, 8) : this.rng.range(4.8, 6.2),
    };
    this.litter.push(item);
    return item;
  }

  /** 甩出来的小东西：飞、撞屏幕边框、落地弹几下，纸团滚、便利贴飘下来躺平，最后淡出。 */
  private updateLitter(dt: number, b: ScreenBounds): void {
    for (let i = this.litter.length - 1; i >= 0; i -= 1) {
      const p = this.litter[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.litter.splice(i, 1);
        continue;
      }
      const kind = p.spec.kind;
      const feel = LITTER_FEEL[kind];
      p.squash *= Math.exp(-dt * 22);
      if (p.resting) {
        this.settleLitter(p, dt, b);
        continue;
      }
      p.vel.x *= 1 - feel.drag * dt;
      p.vel.y = p.vel.y * (1 - feel.drag * dt) + feel.gravity * dt;
      if (kind === "sheet") {
        // 纸片：左右荡着往下飘，荡到哪边就往哪边斜，飘得越快翻得越快。
        p.sway += dt * 3.4;
        p.vel.x += Math.cos(p.sway) * 130 * dt;
        p.flip += dt * (1.6 + Math.min(7, Math.hypot(p.vel.x, p.vel.y) / 35));
        p.angle += (Math.sin(p.sway) * 0.6 - p.angle) * Math.min(1, dt * 4) + p.spin * dt * 0.15;
      } else {
        p.angle += p.spin * dt;
      }
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;

      const { hx, hy } = litterExtent(p);
      const r = Math.max(1, Math.min(hx, hy));
      if (p.pos.x - hx < b.left && p.vel.x < 0) {
        p.pos.x = b.left + hx;
        this.bounceLitter(p, -p.vel.x, "x", feel.restitution, r);
      } else if (p.pos.x + hx > b.right && p.vel.x > 0) {
        p.pos.x = b.right - hx;
        this.bounceLitter(p, p.vel.x, "x", feel.restitution, r);
      }
      if (p.pos.y - hy < b.top && p.vel.y < 0) {
        p.pos.y = b.top + hy;
        this.bounceLitter(p, -p.vel.y, "y", feel.restitution, r);
      }
      if (p.pos.y + hy > b.floor) {
        p.pos.y = b.floor - hy;
        const vn = p.vel.y;
        if (kind !== "sheet" && vn > (kind === "ball" ? 30 : 70)) {
          this.bounceLitter(p, vn, "y", feel.restitution * (kind === "ball" ? 1 : 0.85), r);
        } else {
          p.resting = true;
          p.vel.y = 0;
        }
      }
    }
  }

  /** 撞框：法向速度按弹性反弹，切向打个折扣，转速跟着乱一下，压扁一下。 */
  private bounceLitter(p: Litter, vn: number, axis: "x" | "y", restitution: number, r: number): void {
    if (axis === "x") {
      p.vel.x = -Math.sign(p.vel.x) * vn * restitution;
      p.vel.y *= 0.8;
    } else {
      p.vel.y = -Math.sign(p.vel.y) * vn * restitution;
      p.vel.x *= 0.75;
    }
    const tangent = axis === "x" ? p.vel.y : p.vel.x;
    p.spin = clamp(p.spin * 0.45 + (tangent / r) * 0.3 + this.rng.range(-3, 3), -20, 20);
    if (vn > 60) p.squash = Math.max(p.squash, clamp(vn / 600, 0.1, 0.6));
  }

  /** 落在地上：纸团接着滚，别的滑一下停住、放倒（长的东西横着躺），便利贴正面朝上压成一条。 */
  private settleLitter(p: Litter, dt: number, b: ScreenBounds): void {
    const kind = p.spec.kind;
    if (kind === "ball") {
      p.vel.x *= Math.exp(-dt * 1.4);
      p.spin = p.vel.x / Math.max(1, p.spec.w * 0.5);
      p.angle += p.spin * dt;
    } else {
      p.vel.x *= Math.exp(-dt * 7);
      const lying = kind === "sheet" ? 0 : Math.round(p.angle / Math.PI) * Math.PI;
      p.angle += (lying - p.angle) * Math.min(1, dt * 12);
      p.spin = 0;
      if (kind === "sheet") p.flip += (Math.round(p.flip / Math.PI) * Math.PI - p.flip) * Math.min(1, dt * 10);
    }
    if (Math.abs(p.vel.x) < 0.5) p.vel.x = 0;
    p.flat += (p.spec.lies - p.flat) * Math.min(1, dt * 9);
    p.pos.x += p.vel.x * dt;
    const { hx, hy } = litterExtent(p);
    p.pos.x = clamp(p.pos.x, b.left + hx, b.right - hx);
    p.pos.y = b.floor - hy;
  }

  /**
   * 隐藏彩蛋：角色被拖到桌下/底边疯狂旋转时，10 秒内石子越掉越多直到大量倾泻，
   * 并在第 10 秒甩出一颗与角色等大的超大石头砸向屏幕边框。返回本帧是否刚发射巨石。
   */
  updateWildSpin(dt: number, motor: CharacterMotor, bounds: ScreenBounds, stone?: JadeStone): boolean {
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
      this.launchGiantBoulder(motor, bounds, stone ?? createStone(Math.floor(this.rng.range(1, 1e7))));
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

  /** `bounds`：石子和甩出来的小东西在其中弹跳的世界范围（全屏时是屏幕，否则是场景自己的小窗，见 Stage.bounds）。 */
  update(dt: number, bounds: ScreenBounds): void {
    this.updateLitter(dt, bounds);
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age < 0) continue;
      const drag = p.drag ?? (p.shape ? 0.6 : 2.2);
      p.vel.x *= 1 - drag * dt;
      p.vel.y = p.vel.y * (1 - drag * dt) + (p.gravity ?? 4) * dt;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.angle += p.spin * dt;
      p.size = Math.max(1, p.size + p.grow * dt);
      if (p.age >= p.life) this.particles.splice(i, 1);
    }
    const b = bounds;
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
