import type { Script } from "../motion/actions";

/** 空闲小动作：按权重抽签，冷却期内不会再抽到。 */
export interface IdleOption {
  name: string;
  weight: number;
  cooldown: number;
  /** 站着才能做（要走动、要拿桌上的东西）/ 只在坐着时做 / 都行。 */
  posture: "standing" | "seated" | "any";
  make: () => Script;
}

/**
 * 一个形态的本职工作（摊位：看石 → 擦窗 → 切石 → 加工 → 展示 → 换料）。
 *
 * 大脑只管“什么时候干活、什么时候歇、被打断了怎么办”：空闲时问它下一道活是什么，
 * 活与活之间穿插它给的小动作，没活可干或该歇了就坐着等。活本身是什么、歇多久，由它决定。
 */
export interface Routine<Step extends string = string> {
  /** 空闲时可选的小动作。顺序就是抽签顺序。 */
  readonly idleOptions: readonly IdleOption[];
  /** 刚开张时先歇多久（秒）。 */
  openingRest(): number;
  /** 每个固定步长推进一次（大脑在挑下一道活之前调用）。`quiet`：多久没人理他了（秒）。 */
  tick(dt: number, quiet: number): void;
  /** 下一道活；null = 眼下没活可干。 */
  next(): Step | null;
  /**
   * 等不得的一道活（工位：一觉醒来发现屏幕全绿了）：手一空就干，不歇、不穿插小动作，歇着、不上班的时候也一样。
   * null = 没有。
   */
  pressing?(): Step | null;
  /** 干这道活。 */
  work(step: Step): Script;
  /** 这道活干完之后歇多久（秒）；null = 不歇，接着干。 */
  restAfter(step: Step): number | null;
  /** 没活可干时，还要等多久才会有下一道活（秒）；不知道就是 Infinity。 */
  waitLeft(): number;
  /**
   * 睡着的活（工位的趴桌睡）：名字 → 光标凑到多近（世界单位）会把他惊醒，0 是怎么凑、怎么摸都不醒。
   * 坐着打盹（"doze"）由大脑管，不用写在这里。
   */
  readonly naps?: Readonly<Record<string, number>>;
  /** 开发面板直接触发的动作；不认识的名字返回 null。 */
  performer(name: string): (() => Script) | null;
}
