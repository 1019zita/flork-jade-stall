import type { Script } from "../motion/actions";

/** 大脑借给花样的几样东西。 */
export interface AnticsHost {
  /** 演一段（落地那一档：戳他打断不了，再被拎起来就打断）。演不了返回 false。 */
  play(name: string, script: Script): boolean;
  /** 强行松开拖着他的鼠标（拖拽锁、指针捕获一起解除；他自己留在原地，怎么办由花样决定）。 */
  forceRelease(): void;
}

/**
 * 被拎起来甩的花样，每个形态自己的：甩出来什么、甩久了有什么彩蛋、彩蛋之后怎么落地。
 * 摊位：甩出石子，桌下猛转 10 秒甩出巨石、震飞、晕吐、擦嘴（stall-antics.ts）；
 * 工位：甩出文具，甩满 5 秒他自己攥住光标、叹口气跳下来（office-antics.ts）。
 *
 * 大脑只管通用的那部分：拎起来、甩的时候的表情、松手、普通的落地、走回家。
 */
export interface Antics {
  /** 刚被拎起来：新的一次抓取取消上一次的彩蛋（大脑已经停掉了正在演的那一段）。 */
  grabbed(): void;
  /** 被拎着的每一步。返回 true：彩蛋接管了他（这一步大脑不换表情）。 */
  held(dt: number): boolean;
  /** 落地。返回 true：花样自己接住了这次落地（大脑不演普通的落地）。 */
  landed(impact: number): boolean;
  /** 彩蛋还没演完：叫不动他（来访的戏不请他上场）。 */
  readonly busy: boolean;
}

/** 什么花样都没有（测试里用；形态都有自己的）。 */
export const NO_ANTICS: Antics = {
  grabbed: () => {},
  held: () => false,
  landed: () => false,
  busy: false,
};
