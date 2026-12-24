import { WEAR, type WearSpec } from "../scene/wear";

/**
 * 工位上来串门的几位同事。都是同一个身体，靠个头和穿戴认人；固定这几位、长相不变，看熟了就知道谁来了。
 * 贴图在 assets/office/wear_*.png，怎么戴见 scene/wear.ts。
 */
export interface Colleague {
  /** 名字的前缀（“dev” → “dev-3”）。 */
  readonly id: string;
  /** 个头（主角是 1）。 */
  readonly scale: number;
  /** 穿戴，按画的先后排。 */
  readonly wear: readonly WearSpec[];
}

export const COLLEAGUES = {
  /** 红领带：邻座的同事，爱请咖啡、约饭。 */
  buddy: { id: "buddy", scale: 0.92, wear: [WEAR.tieRed] },
  /** 戴耳机和眼镜的开发：一眼看出你哪儿写错了。 */
  dev: { id: "dev", scale: 0.9, wear: [WEAR.glasses, WEAR.headphones] },
  /** 挂着工牌的实习生：个子小，抱着笔记本来求助。 */
  intern: { id: "intern", scale: 0.78, wear: [WEAR.badge] },
  /** 戴蝴蝶结的产品经理：抱来一摞又一摞的文件。 */
  pm: { id: "pm", scale: 0.88, wear: [WEAR.bow] },
  /** 老板：个头最大，藏青领带、小胡子、头顶三根头发。 */
  boss: { id: "boss", scale: 1.1, wear: [WEAR.tieNavy, WEAR.moustache, WEAR.combover] },
} as const satisfies Record<string, Colleague>;
