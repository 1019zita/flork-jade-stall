/** 前半程（往回收一下、转到侧面）和后半程（转正、弹一下）各多久（秒）。 */
const AWAY = 0.36;
const BACK = 0.54;
/** 起手往回收多少、转正时冲过头多少（缓动曲线的参数，1.1 差不多是 4°）。 */
const WIND_UP = 1.1;
const OVERSHOOT = 1.1;
/** 头一回转正是什么时候（秒）：冲过头的那条曲线第一次经过终点。 */
const SQUARE = AWAY + BACK / (OVERSHOOT + 1);
/** 一拍最多转这么久（秒）：换面那一拍要重搭控制台、头一次画新场景，卡一下就转得慢一点，不能跳过去。 */
const MAX_STEP = 1 / 30;

/** 0 → 1，先往负的那边收一点。 */
const windUp = (u: number): number => u * u * ((WIND_UP + 1) * u - WIND_UP);
/** 0 → 1，先冲过头一点再回来。 */
const springBack = (u: number): number => 1 + (OVERSHOOT + 1) * (u - 1) ** 3 + OVERSHOOT * (u - 1) ** 2;

/** 转到半路要做的事。 */
export interface TurnCues {
  /** 转到侧面、只剩一条线的那一下：换成另一面。 */
  edge(): void;
  /** 头一回转正（接着冲过头一点点再弹回来）：落地的灰尘、桌上东西那一跳踩在这一下上。 */
  square(): void;
}

/**
 * 翻面的转盘：整块布景像一张立着的卡片，绕竖轴转过去。
 *
 * 先往回一收，再甩到侧面（90°）；这时只剩一条线，什么都看不见，趁这一下换成另一面，从另一头（-90°）转回来。
 * 两半都不超过 90°，所以看到的永远是正着的画面，招牌上的字不会反。
 * 这里只管角度和时机，怎么画、换什么由应用管（living-app 的 flip，用 CSS 的 perspective + rotateY）。
 */
export class Turntable {
  private clock: number | null = null;
  private way: 1 | -1 = 1;
  private cues: TurnCues | null = null;

  get turning(): boolean {
    return this.clock !== null;
  }

  /** 现在转了多少度（CSS 的 rotateY）；0 是正对着你。 */
  get angle(): number {
    const t = this.clock;
    if (t === null) return 0;
    return 90 * this.way * (t < AWAY ? windUp(t / AWAY) : springBack((t - AWAY) / BACK) - 1);
  }

  /** 开始翻，`way` 是往哪边转（翻过去和翻回来方向相反）。还在转就不理。 */
  turn(way: 1 | -1, cues: TurnCues): boolean {
    if (this.turning) return false;
    this.clock = 0;
    this.way = way;
    this.cues = cues;
    return true;
  }

  /** 每一拍推进一次，按真实时间走（慢放、快进的时候翻面还是这么快）。 */
  step(dt: number): void {
    const before = this.clock;
    if (before === null) return;
    const now = before + Math.min(dt, MAX_STEP);
    this.clock = now;
    if (before < AWAY && now >= AWAY) this.cues?.edge();
    if (before < SQUARE && now >= SQUARE) this.cues?.square();
    if (now < AWAY + BACK) return;
    this.clock = null;
    this.cues = null;
  }
}
