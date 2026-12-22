import * as lib from "../motion/action-library";
import * as jade from "../motion/jade-actions";
import type { Script } from "../motion/actions";
import type { IdleOption, Routine } from "./routine";

/** 摊位形态可从开发面板直接触发的动作。 */
export const PERFORMABLE = [
  "jadeNext",
  "jadeInspect",
  "jadeWindow",
  "jadeCut",
  "jadeCraft",
  "jadeCraftAll",
  "jadeRestock",
  "inspect",
  "magnifier",
  "whistle",
  "lookAround",
  "stretch",
  "doze",
  "wave",
  "stroll",
  "sit",
  "swingLegs",
  "waitCustomers",
] as const;
export type Performable = (typeof PERFORMABLE)[number];

const isPerformable = (name: string): name is Performable => (PERFORMABLE as readonly string[]).includes(name);

/**
 * 赌石摊老板的本职工作：按“这块料走到哪一步”推进看石 → 擦窗 → 切石 → 加工 → 展示 → 换料。
 *
 * 刚开张先坐一会儿；换完料坐着等下一位客人；干完一道活有时歇口气。
 * 成品展示出来之后按真实时间计时（打盹、小动作期间照样走），到点就收摊换料。
 */
export class StallRoutine implements Routine<jade.BusinessStep> {
  readonly idleOptions: readonly IdleOption[];
  /** 成品展示出来之后晾了多久（够久就收摊换料）。 */
  private shownClock = 0;

  constructor(private readonly ctx: jade.StallContext) {
    this.idleOptions = [
      { name: "inspect", weight: 3, cooldown: 22, posture: "standing", make: () => jade.inspectWithFlashlight(ctx) },
      { name: "magnifier", weight: 2.4, cooldown: 28, posture: "standing", make: () => jade.examineWithMagnifier(ctx) },
      { name: "whistle", weight: 1.2, cooldown: 18, posture: "any", make: () => lib.whistle(ctx) },
      { name: "lookAround", weight: 1.4, cooldown: 14, posture: "any", make: () => lib.lookAround(ctx) },
      { name: "stretch", weight: 0.9, cooldown: 30, posture: "any", make: () => lib.stretch(ctx) },
      { name: "stroll", weight: 1.3, cooldown: 20, posture: "standing", make: () => lib.stroll(ctx) },
      { name: "swingLegs", weight: 1.8, cooldown: 12, posture: "seated", make: () => lib.swingLegs(ctx) },
      { name: "waitCustomers", weight: 2.2, cooldown: 15, posture: "seated", make: () => lib.waitForCustomers(ctx) },
    ];
  }

  openingRest(): number {
    return this.ctx.rng.range(7, 12);
  }

  tick(dt: number): void {
    if (this.ctx.stage.work.stage === "shown") this.shownClock += dt;
    else this.shownClock = 0;
  }

  next(): jade.BusinessStep | null {
    return jade.nextBusinessStep(this.ctx, this.shownClock);
  }

  work(step: jade.BusinessStep): Script {
    return jade.businessScript(this.ctx, step);
  }

  /** 换完料一定坐下等客；看石之后接着干；平常偶尔歇口气。 */
  restAfter(step: jade.BusinessStep): number | null {
    const { rng } = this.ctx;
    if (step === "restock") return rng.range(22, 38);
    if (step !== "inspectStone" && rng.chance(0.2)) return rng.range(7, 14);
    return null;
  }

  /** 只有成品摆着等买主时才会“没有下一步”：卖掉了马上换料，否则等满展示时间。 */
  waitLeft(): number {
    const w = this.ctx.stage.work;
    if (w.stage !== "shown") return Number.POSITIVE_INFINITY;
    return w.sold ? 0 : jade.SHOW_WAIT - this.shownClock;
  }

  performer(name: string): (() => Script) | null {
    if (!isPerformable(name)) return null;
    const { ctx } = this;
    const head = ctx.motor.geometry.head.center;
    const scripts: Record<Performable, () => Script> = {
      jadeNext: () => {
        const step = jade.nextBusinessStep(ctx, Number.POSITIVE_INFINITY);
        return step ? jade.businessScript(ctx, step) : lib.lookAround(ctx);
      },
      jadeInspect: () => jade.inspectStone(ctx),
      jadeWindow: () => jade.grindWindow(ctx),
      jadeCut: () => jade.cutStone(ctx),
      jadeCraft: () => jade.craftStep(ctx),
      jadeCraftAll: () => jade.craftAll(ctx),
      jadeRestock: () => jade.restock(ctx),
      inspect: () => jade.inspectWithFlashlight(ctx),
      magnifier: () => jade.examineWithMagnifier(ctx),
      whistle: () => lib.whistle(ctx),
      lookAround: () => lib.lookAround(ctx),
      stretch: () => lib.stretch(ctx),
      doze: () => lib.doze(ctx),
      wave: () => lib.wave(ctx, { x: head.x + 90, y: head.y - 30 }),
      stroll: () => lib.stroll(ctx),
      sit: () => lib.goSit(ctx),
      swingLegs: () => lib.swingLegs(ctx),
      waitCustomers: () => lib.waitForCustomers(ctx),
    };
    return scripts[name];
  }
}
