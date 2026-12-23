import type { Antics, AnticsHost } from "../behavior/antics";
import type { Brain } from "../behavior/brain";
import type { Routine } from "../behavior/routine";
import type { Visit } from "../cast/director";
import type { PanelHooks } from "../devtools/dev-panel";
import type { ActorContext } from "../motion/action-library";
import type { StagePainter } from "../render/stage-painter";
import type { Stage } from "../scene/stage";

/** 控制台里形态自己的那部分：营业页（摊位：营业流程、换料分支、配方；工位还没有）、闲置页的小动作、隐藏入口叫什么。 */
export type FormPanel = Pick<PanelHooks, "business" | "idle" | "entry">;

/**
 * 一个形态 = 场景 + 画法 + 本职工作 + 甩法 + 来访的戏（+ 控制台里它自己的部分）。
 * 应用外壳只通过这里和形态打交道：A 形态是赌石摊（stall-form.ts），B 形态是程序员工位（office-form.ts）。
 */
export interface Form<S extends Stage = Stage> {
  /** 用于记住场景在屏幕上的位置等（localStorage 键的一部分）。 */
  readonly id: string;
  readonly stage: S;
  readonly painter: StagePainter<S>;
  /** 这个形态的贴图（共用的气泡、特效之外）：键 → 文件地址。 */
  readonly sprites: Readonly<Record<string, string>>;
  /** 这个形态的本职工作（大脑空闲时推进）。 */
  routine(ctx: ActorContext<S>): Routine;
  /** 被拎起来甩的花样：甩出什么、甩久了的彩蛋（大脑搭好自己以后，把借给花样的东西 `host` 传进来）。 */
  antics(ctx: ActorContext<S>, host: AnticsHost): Antics;
  /** 别的 Flork 会来演的戏（导演按它们安排来访，cast/director.ts）。 */
  visits(): readonly Visit<S>[];
  panel(brain: Brain): FormPanel;
  /** 调试读数：工作进度（可以多行）。 */
  status(): string;
  /** 工作进度的一个词（`advance()` 的状态行）。 */
  phase(): string;
}
