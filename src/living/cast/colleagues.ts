import { WEAR, type WearSpec } from "../scene/wear";

/**
 * 工位上来串门的几位。他们和他一起照看着一个公益服务器，是同事也是朋友：谁也不管谁，有活一起干，得空一起玩。
 * 都是同一个身体，靠个头和戴着的东西认人，不靠头衔，也不分男女；固定这几位、长相不变，看熟了就知道谁来了。
 * 贴图在 assets/office/wear_*.png，怎么戴见 scene/wear.ts。
 */
export interface Colleague {
  /** 名字的前缀，说的是戴着什么（“phones” → “phones-3”）。 */
  readonly id: string;
  /** 个头（主角是 1）。 */
  readonly scale: number;
  /** 穿戴，按画的先后排。 */
  readonly wear: readonly WearSpec[];
}

export const COLLEAGUES = {
  /** 红领带：坐得最近，带咖啡、约饭、喊下班都是这位。 */
  tie: { id: "tie", scale: 0.92, wear: [WEAR.tieRed] },
  /** 耳机和眼镜：一眼看出哪儿写错了，趁他睡着替他干活的也是这位。 */
  phones: { id: "phones", scale: 0.9, wear: [WEAR.glasses, WEAR.headphones] },
  /** 工牌：个头最小，卡住了就抱着笔记本来找他。 */
  badge: { id: "badge", scale: 0.78, wear: [WEAR.badge] },
  /** 头顶一棵小苗：新来的实习生，大家求助的工单都由这位抱过来。 */
  sprout: { id: "sprout", scale: 0.88, wear: [WEAR.sprout] },
  /** 毛线帽：个头最大，慢悠悠的，端着爆米花来一起看片子。绒球缝在帽子后面，先画。 */
  beanie: { id: "beanie", scale: 1.1, wear: [WEAR.pompom, WEAR.beanie] },
} as const satisfies Record<string, Colleague>;
