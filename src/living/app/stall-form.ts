import { StallAntics } from "../behavior/stall-antics";
import { StallRoutine, type Performable } from "../behavior/stall-routine";
import { buyerVisit } from "../cast/stall-visits";
import { RECIPES, RESULT_IDS, type ResultId } from "../jade/catalog";
import { backToStall, hello, secret } from "../motion/greetings";
import { StallPainter } from "../render/stall-painter";
import { STALL_SPRITES } from "../scene/assets";
import { LAYOUT, StallScene } from "../scene/stall-scene";
import type { Form } from "./form";

/** 控制台闲置页：摊位上能直接叫它做的小动作。 */
const STALL_IDLE: ReadonlyArray<{ title: string; actions: ReadonlyArray<readonly [Performable, string]> }> = [
  {
    title: "站着找乐子",
    actions: [
      ["whistle", "吹口哨"],
      ["lookAround", "东张西望"],
      ["stretch", "伸懒腰"],
      ["wave", "挥手"],
      ["stroll", "溜达"],
      ["inspect", "打灯瞄一眼"],
      ["magnifier", "放大镜瞧瞧"],
    ],
  },
  {
    title: "凳子上",
    actions: [
      ["sit", "坐凳子"],
      ["swingLegs", "晃腿"],
      ["waitCustomers", "等客"],
      ["doze", "打瞌睡"],
    ],
  },
];

/**
 * A 形态：赌石摊。`?stone=<结果分支>` 让第一块料（以及之后进的料）固定走某个分支。
 * 来访的戏：成品摆出来以后，买主从屏幕那一边走来买走它（cast/stall-visits.ts）。
 */
export function stallForm(seed: number, params: URLSearchParams): Form<StallScene> {
  const stage = new StallScene(seed);
  const forced = params.get("stone");
  if (forced && (RESULT_IDS as readonly string[]).includes(forced)) {
    stage.forced = forced as ResultId;
    stage.clearPieces();
    stage.newStone(LAYOUT.stoneHome);
  }
  const current = () => stage.stone ?? stage.pieces.find((p) => !p.gone) ?? null;
  return {
    id: "stall",
    stage,
    painter: new StallPainter(),
    sprites: STALL_SPRITES,
    routine: (ctx) => new StallRoutine(ctx),
    antics: (ctx, host) => new StallAntics(ctx, host),
    visiting: (ctx) => ({
      visits: [buyerVisit(stage)],
      paces: [
        { id: "off", label: "勿扰", timing: null },
        { id: "usual", label: "平常", timing: { first: 15, between: [20, 45] } },
      ],
      usualPace: "usual",
      style: { protest: "hey!", shed: (dt, motor) => void ctx.effects.emitSwingPebbles(dt, motor, stage.boulderSource()?.skin) },
      menu: [{ title: "现在就来", actions: [["buyer", "买主来了"]] }],
      whyNot: "成品摆在托盘上、摊位旁边站得下人、眼下没有别的客人时才叫得来。",
    }),
    greeting: (ctx, first) => (first ? secret(ctx) : ctx.rng.chance(0.6) ? backToStall(ctx) : hello(ctx)),
    panel: (brain) => ({
      business: {
        info: () => {
          const stone = current();
          return {
            stone: stone ? stone.stone.result.id : null,
            stage: stage.work.stage,
            recipe: stage.work.recipe,
            stageIndex: stage.work.stageIndex,
            forced: stage.forced,
            forcedRecipe: stage.forcedRecipe,
          };
        },
        // 换一块料：之后进货固定成这个结果分支（null = 随机），Flork 立刻去换。
        onBranch: (id) => {
          stage.forced = id;
          stage.forcedRecipe = null;
          brain.perform("jadeRestock");
        },
        // 指定做成什么：桌上这块还没开始加工就按新的来，否则从下一块开始。
        onRecipe: (id) => {
          stage.forcedRecipe = id;
          if (stage.work.stage === "cut" && stage.work.stageIndex === 0) stage.work.recipe = null;
        },
      },
      idle: STALL_IDLE,
      entry: "摊位前的小招牌",
    }),
    // 营业状态：这块料是什么、走到哪一步、按哪个配方做到第几道。
    status: () => {
      const w = stage.work;
      const stone = current();
      const result = stone ? `${stone.stone.result.name}(${stone.stone.result.id})` : "—";
      const recipe = w.recipe ? `  ${RECIPES[w.recipe].name} ${w.stageIndex}/${RECIPES[w.recipe].stages.length}` : "";
      return `料 ${result}\n营业 ${w.stage}  把握 ${w.hunch.toFixed(2)}${w.windows.length ? `  窗 ${w.windows.join(",")}` : ""}${recipe}`;
    },
    phase: () => stage.work.stage,
  };
}
