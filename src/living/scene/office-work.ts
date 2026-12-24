import { Dyn1 } from "../core/dynamics";
import { clamp, clamp01 } from "../core/math";
import { noise1, type Rng } from "../core/random";

/**
 * 工位上的活（不含动作）：手头这张工单写到哪儿了、报了什么错、改对没有，以及他有多累、咖啡还顶不顶用。
 *
 * 每张工单开张时一次抽好：写几行、几个 bug、哪个要戴上眼镜凑近了才看得出来、哪个他自己死活改不对。
 * 之后屏幕的光、他接下来干什么（behavior/office-routine.ts）、动作里的反应（motion/office-actions.ts）、
 * 来帮忙的同事，都跟着这一份状态走，所以不会出现“屏幕还红着他已经在庆祝”。
 */

/** 一个 bug：写到第几行时炸出来。 */
export interface Bug {
  readonly line: number;
  /** 要戴上眼镜、凑近了才看得出来。 */
  readonly hard: boolean;
  /** 他自己死活改不对：要睡一觉（或者改得实在够多次）才有思路。 */
  readonly stubborn: boolean;
}

export interface Ticket {
  readonly lines: number;
  /** 按行号从小到大。 */
  readonly bugs: readonly Bug[];
}

/** 屏幕上现在是什么：正常写着、报错（红）、刚修好（绿，几秒后回到正常）。 */
export type ScreenMood = "code" | "error" | "fixed";
/** 放着的片子演到哪一段：平常的，还是画面一黑、要出事了。 */
export type FilmPart = "easy" | "tense";

const LINES: readonly [number, number] = [22, 44];
/** 一行代码平均敲多少下键盘。 */
const STROKES_PER_LINE = 21;
/** 修好以后屏幕绿多久（秒）。 */
const FIXED_FOR = 7;
/** 死活改不对的 bug 试过这么多次，总算想通了（不会一直卡着）。 */
const STUBBORN_TRIES = 5;

/** 干活时困意从 0 涨到 1 要多久（秒）；咖啡劲足的时候最多慢到这么多分之一。 */
const TIRED_IN = 430;
const CAFFEINE_HOLD = 0.62;
/** 睡着时困意退得多快（每秒）。 */
const REST_RATE = 1 / 75;
/** 咖啡劲的半衰期（秒）、一口的劲、一口下去立刻精神多少。 */
const CAFFEINE_HALF_LIFE = 230;
const SIP_CAFFEINE = 0.3;
const SIP_RELIEF = 0.07;
/** 两口之间至少隔这么久（秒）。 */
const SIP_GAP = 38;

/** 屏幕光的颜色。 */
const GLOW: Readonly<Record<ScreenMood, readonly [number, number, number]>> = {
  code: [150, 205, 255],
  error: [255, 112, 100],
  fixed: [118, 232, 146],
};
const GLOW_LEVEL: Readonly<Record<ScreenMood, number>> = { code: 0.55, error: 0.72, fixed: 0.72 };
/** 屏幕上放着片子：平常的那一段暖洋洋的、忽明忽暗，要出事的那一段又冷又暗。 */
const FILM_GLOW: Readonly<Record<FilmPart, readonly [number, number, number]>> = { easy: [255, 190, 104], tense: [104, 128, 196] };
const FILM_LEVEL: Readonly<Record<FilmPart, number>> = { easy: 0.62, tense: 0.2 };
/** 他睡着、没人动键盘这么久以后，屏幕暗下来（秒），暗到几成。 */
const DIM_AFTER = 14;
const DIM_LEVEL = 0.42;

export class OfficeWork {
  ticket: Ticket;
  /** 写到第几行（带小数：这一行敲了多少）。 */
  written = 0;
  /** 已经改掉的 bug 数。 */
  solved = 0;
  /** 手头这个 bug 试了几次没改对。 */
  tries = 0;
  /** 有思路了：下一次准能改对。 */
  idea = false;
  /** 交了几张工单，上一张是多久以前交的（秒）。 */
  shipped = 0;
  sinceShip = Number.POSITIVE_INFINITY;
  mood: ScreenMood = "code";
  /** 趁他睡着，同事替他把活干完了：屏幕一直绿着，等他醒来看见（{@link seen}）。 */
  gift = false;

  /** 困意、咖啡劲（0–1）。 */
  fatigue: number;
  caffeine = 0.12;
  /** 正趴着睡：困意在退（动作里设，收尾时清掉）。 */
  asleep = false;
  /** 睡着多久了（秒）；醒着是 0。 */
  slept = 0;
  /** 屏幕上放着片子，演到哪一段（见 {@link play}）；没在看是 null。 */
  film: FilmPart | null = null;

  private readonly tint: readonly [Dyn1, Dyn1, Dyn1];
  private readonly light = new Dyn1({ f: 2.4, z: 0.8, r: 0 }, GLOW_LEVEL.code);
  private fixedLeft = 0;
  private clock = 0;
  private sinceSip = 0;
  private sinceStroke = 0;

  constructor(private readonly rng: Rng) {
    this.ticket = this.draw(true);
    this.fatigue = rng.range(0.42, 0.55);
    const [r, g, b] = GLOW.code;
    const spring = { f: 2.4, z: 0.9, r: 0 };
    this.tint = [new Dyn1(spring, r), new Dyn1(spring, g), new Dyn1(spring, b)];
  }

  // ------------------------------------------------------------------
  // 工单
  // ------------------------------------------------------------------

  /** 抽一张工单。`first`：开张的第一张，很快就有一个要戴眼镜的 bug。 */
  private draw(first: boolean): Ticket {
    const { rng } = this;
    const lines = Math.round(rng.range(LINES[0], LINES[1]));
    const count = rng.chance(0.3) ? 1 : rng.chance(0.65) ? 2 : 3;
    const bugs: Bug[] = [];
    // 把工单分成几段，每段里炸一个：不会挤在一起，也不会一上来就炸。
    const span = (lines - 4) / count;
    for (let i = 0; i < count; i += 1) {
      const line = first && i === 0 ? 6 : Math.round(3 + span * (i + rng.range(0.25, 0.95)));
      bugs.push({ line, hard: (first && i === 0) || rng.chance(0.55), stubborn: false });
    }
    // 三成的工单，最后那个他自己改不对。
    const last = bugs[count - 1];
    if (!first && rng.chance(0.3)) bugs[count - 1] = { ...last, hard: true, stubborn: true };
    return { lines, bugs };
  }

  /** 正报着错、还没改掉的那个 bug；没报错是 null。 */
  get bug(): Bug | null {
    return this.mood === "error" ? (this.ticket.bugs[this.solved] ?? null) : null;
  }

  /** 全写完、bug 都改掉了：可以交了。 */
  get done(): boolean {
    return this.mood !== "error" && this.written >= this.ticket.lines && this.solved >= this.ticket.bugs.length;
  }

  /** 敲了一下键盘。返回 "line" = 正好写完一行，"bug" = 这一下跑出来一个错（屏幕已经红了）。 */
  stroke(): "line" | "bug" | null {
    this.sinceStroke = 0;
    if (this.mood === "error" || this.written >= this.ticket.lines) return null;
    const before = Math.floor(this.written);
    this.written = Math.min(this.ticket.lines, this.written + 1 / STROKES_PER_LINE);
    if (Math.floor(this.written + 1e-9) === before) return null;
    this.written = before + 1;
    this.light.kick(0.9);
    const next = this.ticket.bugs[this.solved];
    if (next && this.written >= next.line) {
      this.raise();
      return "bug";
    }
    return "line";
  }

  /** 报错（控制台的“来个 bug”也走这里：没到行数就现在炸）。没有剩下的 bug 就加一个。 */
  raise(hard?: boolean): void {
    if (this.mood === "error") return;
    const { bugs, lines } = this.ticket;
    if (this.solved >= bugs.length || hard !== undefined) {
      const line = Math.min(lines, Math.max(1, Math.floor(this.written)));
      const extra: Bug = { line, hard: hard ?? this.rng.chance(0.55), stubborn: false };
      this.ticket = { lines, bugs: [...bugs.slice(0, this.solved), extra, ...bugs.slice(this.solved)] };
    }
    this.mood = "error";
    this.gift = false;
    this.tries = 0;
    this.idea = false;
    this.light.kick(3);
  }

  /**
   * 趁他睡着，同事替他改：一共 `steps` 步，刚做完第 `step` 步（从 1 数）。bug 一个个改掉，没写完的行也跟着写完，
   * 剩下的摊到剩下的步数里；做完最后一步屏幕变绿，一直绿到他看见。中途走了，做到哪儿算哪儿。
   * 屏幕上没有报错就先报一个：总得有毛病可改。
   */
  assist(step: number, steps: number): void {
    if (!this.bug) this.raise();
    const { lines, bugs } = this.ticket;
    const share = 1 / Math.max(1, steps - step + 1);
    this.sinceStroke = 0;
    this.light.kick(1.4);
    this.written += (lines - this.written) * share;
    if (step < steps) {
      // 最后一个 bug 留到最后一步：没改完就一直红着。
      this.solved = Math.min(bugs.length - 1, this.solved + Math.round((bugs.length - this.solved) * share));
      return;
    }
    this.written = lines;
    this.solved = bugs.length;
    this.tries = 0;
    this.idea = false;
    this.mood = "fixed";
    this.gift = true;
  }

  /** 他看见屏幕全绿了：从现在起照常，过几秒就回到平常的样子。 */
  seen(): void {
    if (!this.gift) return;
    this.gift = false;
    this.fixedLeft = FIXED_FOR;
  }

  /** 有人动了键盘、动了显示器：暗下去的屏幕亮起来。 */
  rouse(): void {
    this.sinceStroke = 0;
  }

  /** 试着改一次。返回改对没有；改对了屏幕变绿。 */
  attempt(): boolean {
    const bug = this.bug;
    if (!bug) return true;
    this.tries += 1;
    const works = this.idea || this.tries >= STUBBORN_TRIES || (!bug.stubborn && this.rng.chance(bug.hard ? 0.55 : 0.75));
    if (!works) {
      this.light.kick(2.2);
      return false;
    }
    this.solved += 1;
    this.tries = 0;
    this.idea = false;
    this.mood = "fixed";
    this.fixedLeft = FIXED_FOR;
    this.light.kick(2.2);
    return true;
  }

  /** 交掉这张，抽下一张。 */
  ship(): void {
    this.gift = false;
    this.shipped += 1;
    this.sinceShip = 0;
    this.ticket = this.draw(false);
    this.written = 0;
    this.solved = 0;
    this.tries = 0;
    this.idea = false;
    this.mood = "fixed";
    this.fixedLeft = FIXED_FOR * 0.6;
    this.light.kick(2.2);
  }

  /** 同事又撂下一摞活：手头这张工单多出 `lines` 行。 */
  pileOn(lines: number): void {
    this.ticket = { lines: this.ticket.lines + lines, bugs: this.ticket.bugs };
  }

  /** 眼下这个 bug 他自己改不出来了（有人正赶来指给他看）；没报错就现在报一个。 */
  stump(): void {
    if (!this.bug) this.raise();
    const { lines, bugs } = this.ticket;
    this.ticket = { lines, bugs: bugs.map((bug, i) => (i === this.solved ? { ...bug, stubborn: true } : bug)) };
  }

  // ------------------------------------------------------------------
  // 他的状态
  // ------------------------------------------------------------------

  /** 放片子、演到下一段；null 是不看了：“啪”地一下切回代码，不慢慢变。 */
  play(part: FilmPart | null): void {
    const before = this.film;
    if (before === part) return;
    this.film = part;
    if (part === null) {
      this.tint.forEach((channel, i) => channel.reset(GLOW[this.mood][i]));
      this.light.kick(3);
    } else if (before === "tense") {
      // 有东西从黑里蹦出来：满屏一闪。
      this.tint.forEach((channel) => channel.reset(255));
      this.light.reset(1);
    }
  }

  /** 该喝一口了：有点困、咖啡劲过了、离上一口够久。 */
  get thirsty(): boolean {
    return this.sinceSip > SIP_GAP && this.fatigue > 0.4 && this.caffeine < 0.36;
  }

  /** 困得撑不住：咖啡也压不下去了，或者卡在一个怎么都改不对的 bug 上、脑子转不动了。没人理他的时候就趴下睡。 */
  get exhausted(): boolean {
    if (this.fatigue > 0.8 && this.caffeine < 0.45) return true;
    return this.bug?.stubborn === true && this.tries >= 2 && !this.idea && this.fatigue > 0.5;
  }

  /** 喝了一口。 */
  sipped(): void {
    this.sinceSip = 0;
    this.caffeine = Math.min(1, this.caffeine + SIP_CAFFEINE);
    this.fatigue = Math.max(0, this.fatigue - SIP_RELIEF);
  }

  /** 睡醒了：睡够了的话，卡住的 bug 有思路了。返回有没有思路。 */
  wake(): boolean {
    if (this.fatigue < 0.45 && this.bug) this.idea = true;
    return this.idea;
  }

  // ------------------------------------------------------------------
  // 屏幕的光
  // ------------------------------------------------------------------

  /** 屏幕光的颜色和亮度。 */
  get glow(): { rgb: readonly [number, number, number]; level: number } {
    const [r, g, b] = this.tint;
    return { rgb: [r.y, g.y, b.y], level: clamp(this.light.y, 0, 1) };
  }

  /** 每个固定步长一次。`working`：他在工位上醒着（困意在涨）。 */
  tick(dt: number, working: boolean): void {
    this.clock += dt;
    this.sinceSip += dt;
    this.sinceStroke += dt;
    this.sinceShip += dt;
    this.caffeine *= Math.pow(0.5, dt / CAFFEINE_HALF_LIFE);
    this.slept = this.asleep ? this.slept + dt : 0;
    if (this.asleep) this.fatigue = Math.max(0, this.fatigue - dt * REST_RATE);
    else if (working) this.fatigue = clamp01(this.fatigue + (dt / TIRED_IN) * (1 - CAFFEINE_HOLD * this.caffeine));

    if (this.mood === "fixed" && !this.gift) {
      this.fixedLeft -= dt;
      if (this.fixedLeft <= 0) this.mood = "code";
    }
    const { film } = this;
    const goal = film ? FILM_GLOW[film] : GLOW[this.mood];
    this.tint.forEach((channel, i) => channel.step(dt, goal[i]));
    if (film) {
      // 片子一个镜头接一个镜头地切：亮度一格一格地跳；要出事的那一段没什么光，也就不怎么跳。
      const level = FILM_LEVEL[film];
      this.light.step(dt, level * (1 + 0.5 * noise1(Math.floor(this.clock * 5) * 1.7, 41)));
      return;
    }
    const dim = this.asleep && this.sinceStroke > DIM_AFTER;
    this.light.step(dt, GLOW_LEVEL[this.mood] * (dim ? DIM_LEVEL : 1));
  }
}
