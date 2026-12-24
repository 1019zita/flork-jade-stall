import { clamp01, type Vec2 } from "../core/math";
import type { Rng } from "../core/random";
import { KEYBOARD, DESK, pj } from "./office-set";

/**
 * 敲键盘时从键盘上蹦出来的小字：拟声词（clack、tap tap……）和代码符号（{ }、</>、;……）。
 * 贴图是一张图集（assets/office/typing_words.png，每个世界单位 10 像素），每个字带一圈纸色的边，叠在显示器上也看得清。
 */

/** 图集里的格子：左上角和大小（像素）。 */
export const TYPING_CELLS = {
  clack: { x: 6, y: 6, w: 130, h: 68 },
  clackBig: { x: 188, y: 6, w: 160, h: 76 },
  tap: { x: 370, y: 6, w: 170, h: 72 },
  click: { x: 552, y: 6, w: 125, h: 71 },
  braces: { x: 6, y: 126, w: 95, h: 85 },
  tag: { x: 188, y: 126, w: 110, h: 70 },
  semicolon: { x: 370, y: 126, w: 36, h: 64 },
  arrow: { x: 552, y: 126, w: 90, h: 60 },
  parens: { x: 6, y: 246, w: 90, h: 86 },
  bits: { x: 188, y: 246, w: 90, h: 55 },
  hash: { x: 370, y: 246, w: 70, h: 70 },
  clackTwo: { x: 552, y: 246, w: 130, h: 108 },
} as const;

export type TypingCell = keyof typeof TYPING_CELLS;

const WORDS: readonly TypingCell[] = ["clack", "tap", "click", "clackTwo", "clack", "tap"];
const SYMBOLS: readonly TypingCell[] = ["braces", "tag", "semicolon", "arrow", "parens", "bits", "hash"];

export interface TypingPop {
  cell: TypingCell;
  /** 正中（世界坐标）。 */
  pos: Vec2;
  vel: Vec2;
  angle: number;
  size: number;
  /** 空气阻力（每秒）：越大越是猛地蹦出去、一下子停住。 */
  drag: number;
  age: number;
  life: number;
}

const MAX_POPS = 5;
const DRIFT_DRAG = 0.9;
/** 弹出来、淡掉各用多久（秒）。 */
const POP_IN = 0.12;
const FADE_OUT = 0.32;

/** 键盘上方（键盘在他跟前时）：字从这里往上冒（世界坐标）。 */
const OVER_KEYS: Vec2 = (() => {
  const mid = pj(KEYBOARD.x + KEYBOARD.width / 2, DESK.h + KEYBOARD.height, KEYBOARD.z + KEYBOARD.length / 2);
  return { x: mid.x + 7, y: mid.y - 13 };
})();

/**
 * 脸砸下去时符号炸开的扇面（世界角度：从正上方到右边，不往他脸上飞），一近一远错开地停在这么远的地方，谁也不盖住谁。
 */
const BURST = { from: -1.75, to: -0.1, reach: [21, 31], drag: 4.5 } as const;

/** 画出来的大小（从半大弹出来，冲过一点再回来；画面一秒只换十二格，从零开始的话头一格只看得见一个小点）和不透明度。 */
export function popLook(p: TypingPop): { scale: number; alpha: number } {
  const t = clamp01(p.age / POP_IN);
  return { scale: p.size * (0.5 + t * (1.5 - t)), alpha: clamp01((p.life - p.age) / FADE_OUT) };
}

export class TypingPops {
  readonly items: TypingPop[] = [];
  /** 键盘被拉走了多远（见 ./desk-gear.ts）：字从键盘现在的地方往上冒。 */
  shift: Vec2 = { x: 0, y: 0 };

  /** 键盘上方现在在哪儿。 */
  private get over(): Vec2 {
    return { x: OVER_KEYS.x + this.shift.x, y: OVER_KEYS.y + this.shift.y };
  }

  /** 蹦一个拟声词；`hard` 是重重敲了一下（回车）。 */
  word(rng: Rng, hard = false): void {
    this.push({
      cell: hard ? "clackBig" : rng.pick(WORDS),
      pos: { x: this.over.x + rng.range(-3, 9), y: this.over.y - rng.range(0, 9) },
      vel: { x: rng.range(-2, 4), y: rng.range(-9, -5) },
      angle: rng.range(-0.2, 0.2),
      size: hard ? 1 : rng.range(0.72, 0.86),
      drag: DRIFT_DRAG,
      age: 0,
      life: hard ? 1.1 : 0.85,
    });
  }

  /** 冒一个代码符号：慢慢往屏幕那边飘上去。 */
  symbol(rng: Rng): void {
    this.push({
      cell: rng.pick(SYMBOLS),
      pos: { x: this.over.x + rng.range(-2, 12), y: this.over.y + rng.range(-3, 4) },
      vel: { x: rng.range(2, 9), y: rng.range(-20, -14) },
      angle: rng.range(-0.25, 0.25),
      size: rng.range(0.66, 0.86),
      drag: DRIFT_DRAG,
      age: 0,
      life: rng.range(1.3, 1.7),
    });
  }

  /** 脸砸在键盘上：一个重重的拟声词，四个不一样的符号朝四下炸开（见 {@link BURST}）。 */
  burst(rng: Rng): void {
    this.word(rng, true);
    const count = MAX_POPS - 1;
    const first = Math.floor(rng.next() * SYMBOLS.length);
    for (let i = 0; i < count; i += 1) {
      const angle = BURST.from + ((BURST.to - BURST.from) * (i + 0.5)) / count + rng.range(-0.05, 0.05);
      const speed = BURST.reach[i % 2] * BURST.drag;
      this.push({
        // 隔一个取一个：图集里符号是单数个，四个不会重样。
        cell: SYMBOLS[(first + i * 2) % SYMBOLS.length],
        pos: this.over,
        vel: { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
        angle: rng.range(-0.3, 0.3),
        size: rng.range(0.78, 0.9),
        drag: BURST.drag,
        age: 0,
        life: rng.range(1.2, 1.6),
      });
    }
  }

  private push(pop: TypingPop): void {
    while (this.items.length >= MAX_POPS) this.items.shift();
    this.items.push(pop);
  }

  update(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      const p = this.items[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.items.splice(i, 1);
        continue;
      }
      p.vel.x *= 1 - p.drag * dt;
      p.vel.y *= 1 - p.drag * dt;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
    }
  }
}
