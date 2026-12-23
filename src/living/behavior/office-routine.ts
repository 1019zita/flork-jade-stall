import * as lib from "../motion/action-library";
import type { ActorContext } from "../motion/action-library";
import type { Script } from "../motion/actions";
import type { OfficeScene } from "../scene/office-scene";
import type { IdleOption, Routine } from "./routine";

/** 工位形态可从控制台直接触发的动作。 */
export const OFFICE_PERFORMABLE = ["sit", "doze", "whistle", "lookAround", "stretch", "wave"] as const;
export type OfficePerformable = (typeof OFFICE_PERFORMABLE)[number];

const isPerformable = (name: string): name is OfficePerformable => (OFFICE_PERFORMABLE as readonly string[]).includes(name);

/**
 * 工位上的活。现在还没有：布景先搭好，主角坐在转椅上歇着。
 * 敲代码、戴眼镜凑近看屏幕、靠着喝咖啡、趴在桌上睡，都是之后加的活。
 */
type OfficeStep = never;

/**
 * 程序员的本职工作。现在还没有活可干，所以大脑一直让他歇着：坐回转椅，做些坐着也能做的小动作，
 * 没人理他太久就打个盹。被扔下来以后，他从近的那头上坡走回来（从右头就从桌子后面走），再坐回去。
 */
export class OfficeRoutine implements Routine<OfficeStep> {
  readonly idleOptions: readonly IdleOption[];

  constructor(private readonly ctx: ActorContext<OfficeScene>) {
    this.idleOptions = [
      { name: "whistle", weight: 1.2, cooldown: 18, posture: "any", make: () => lib.whistle(ctx) },
      { name: "lookAround", weight: 1.4, cooldown: 14, posture: "any", make: () => lib.lookAround(ctx) },
      { name: "stretch", weight: 0.9, cooldown: 30, posture: "any", make: () => lib.stretch(ctx) },
    ];
  }

  openingRest(): number {
    return this.ctx.rng.range(7, 12);
  }

  tick(): void {}

  next(): OfficeStep | null {
    return null;
  }

  /** 没有活，所以永远不会被调用。 */
  work(step: OfficeStep): Script {
    return step;
  }

  restAfter(): number | null {
    return null;
  }

  waitLeft(): number {
    return Number.POSITIVE_INFINITY;
  }

  performer(name: string): (() => Script) | null {
    if (!isPerformable(name)) return null;
    const { ctx } = this;
    const head = ctx.motor.geometry.head.center;
    const scripts: Record<OfficePerformable, () => Script> = {
      sit: () => lib.goSit(ctx),
      doze: () => lib.doze(ctx),
      whistle: () => lib.whistle(ctx),
      lookAround: () => lib.lookAround(ctx),
      stretch: () => lib.stretch(ctx),
      wave: () => lib.wave(ctx, { x: head.x + 90, y: head.y - 30 }),
    };
    return scripts[name];
  }
}
