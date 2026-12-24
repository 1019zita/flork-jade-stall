import type { Antics, AnticsHost } from "../behavior/antics";
import type { Brain } from "../behavior/brain";
import type { Routine } from "../behavior/routine";
import type { Visit, VisitStyle } from "../cast/director";
import type { IdleGroup, PanelHooks } from "../devtools/dev-panel";
import type { ActorContext } from "../motion/action-library";
import type { Script } from "../motion/actions";
import type { StagePainter } from "../render/stage-painter";
import type { Stage } from "../scene/stage";

/** Flork 的两面：赌石摊的小老板、写代码的程序员（名单在 forms.ts）。 */
export type FormId = "stall" | "office";

/** 控制台里形态自己的那部分：营业页（只有摊位有：营业流程、换料分支、配方）、闲置页的小动作、隐藏入口叫什么。 */
export type FormPanel = Pick<PanelHooks, "business" | "idle" | "entry">;

/** 来访节奏的一档（控制台来客页的一个按钮）。 */
export interface VisitPace {
  readonly id: string;
  readonly label: string;
  /** null：勿扰，不安排来访（正在演的照常演完）。 */
  readonly timing: Pick<VisitStyle, "first" | "between"> | null;
}

/** 一个形态的来访：有哪几场戏、多久来一次、来的人被折腾时什么样。 */
export interface Visiting<S extends Stage = Stage> {
  readonly visits: readonly Visit<S>[];
  /** 节奏有哪几档，缺省是哪一档。 */
  readonly paces: readonly VisitPace[];
  readonly usualPace: string;
  readonly style: Pick<VisitStyle, "protest" | "shed">;
  /** 控制台来客页：直接叫哪一场（[戏的名字, 按钮上的字]，分组排）；叫不来的时候说明为什么。 */
  readonly menu: readonly IdleGroup[];
  readonly whyNot: string;
}

/**
 * 一个形态 = 场景 + 画法 + 本职工作 + 甩法 + 来访的戏（+ 控制台里它自己的部分）。
 * 应用外壳只通过这里和形态打交道：A 形态是赌石摊（stall-form.ts），B 形态是程序员工位（office-form.ts）。
 */
export interface Form<S extends Stage = Stage> {
  /** 也用于记住场景在屏幕上的位置等（localStorage 键的一部分）。 */
  readonly id: FormId;
  readonly stage: S;
  readonly painter: StagePainter<S>;
  /** 这个形态的贴图（共用的气泡、特效之外）：键 → 文件地址。 */
  readonly sprites: Readonly<Record<string, string>>;
  /** 这个形态的本职工作（大脑空闲时推进）。 */
  routine(ctx: ActorContext<S>): Routine;
  /** 被拎起来甩的花样：甩出什么、甩久了的彩蛋（大脑搭好自己以后，把借给花样的东西 `host` 传进来）。 */
  antics(ctx: ActorContext<S>, host: AnticsHost): Antics;
  /** 别的 Flork 会来演的戏和节奏（导演按它安排来访，cast/director.ts）。 */
  visiting(ctx: ActorContext<S>): Visiting<S>;
  /** 你翻到这一面来了，他闲着的话冲你打个招呼；`secret`：头一回被你翻过来撞见。 */
  greeting(ctx: ActorContext<S>, secret: boolean): Script;
  panel(brain: Brain): FormPanel;
  /** 调试读数：工作进度（可以多行）。 */
  status(): string;
  /** 工作进度的一个词（`advance()` 的状态行）。 */
  phase(): string;
}
