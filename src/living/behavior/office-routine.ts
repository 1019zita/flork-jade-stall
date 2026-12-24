import * as lib from "../motion/action-library";
import type { Script } from "../motion/actions";
import * as office from "../motion/office-actions";
import type { OfficeContext } from "../motion/office-actions";
import { discover } from "../motion/office-discover";
import type { IdleOption, Routine } from "./routine";

/** 工位形态可从控制台直接触发的动作。 */
export const OFFICE_PERFORMABLE = [
  "code",
  "bug",
  "hardBug",
  "solve",
  "ship",
  "sip",
  "coffee",
  "tea",
  "nap",
  "glassesOff",
  "sit",
  "kickBack",
  "whistle",
  "lookAround",
  "stretch",
  "wave",
] as const;
export type OfficePerformable = (typeof OFFICE_PERFORMABLE)[number];

const isPerformable = (name: string): name is OfficePerformable => (OFFICE_PERFORMABLE as readonly string[]).includes(name);

/**
 * 工位上的活。不是固定的流程，是看眼下的状态挑（{@link OfficeRoutine.next}）：
 * 一觉醒来不对劲就先看看是怎么回事；
 * 手里还端着杯子（被打断了）就接着喝、接着去续，要么先放好；胳膊上搭着同事的外套就接着去还；眼镜用完了摘掉；
 * 困得不行、又没人理就趴下睡；困了喝口咖啡（空了去续；有同事在就先忍着）；
 * 报错了改 bug（要凑近看的戴眼镜）；写完了交工单；都没有就接着写代码。
 */
export type OfficeStep = "discover" | "putBack" | "glassesOff" | "nap" | "refill" | "sip" | "debug" | "fix" | "ship" | "code";

/** 多久没人理他（秒），他才敢趴下睡。 */
const QUIET = 25;
/** 趴着睡的时候光标凑到多近（世界单位）会惊醒。 */
const AWAKE_NEAR = { nap: 58 } as const;
const AWAKE_AT_NOTHING = { nap: 0 } as const;

/**
 * 程序员的一天：写代码、撞上 bug、改 bug、喝咖啡、犯困、交工单，一直循环下去。
 * 工单、屏幕、困意都在 OfficeScene.work（scene/office-work.ts）里，动作在 motion/office-actions.ts。
 */
export class OfficeRoutine implements Routine<OfficeStep> {
  readonly idleOptions: readonly IdleOption[];
  private quiet = 0;

  constructor(private readonly ctx: OfficeContext) {
    this.idleOptions = [
      { name: "kickBack", weight: 1.1, cooldown: 50, posture: "seated", make: () => office.kickBack(ctx) },
      { name: "whistle", weight: 0.7, cooldown: 40, posture: "any", make: () => lib.whistle(ctx) },
      { name: "lookAround", weight: 0.9, cooldown: 30, posture: "any", make: () => lib.lookAround(ctx) },
      { name: "stretch", weight: 1, cooldown: 45, posture: "any", make: () => lib.stretch(ctx) },
    ];
  }

  /** 趴桌上睡得沉：光标要凑到脸跟前才惊醒，在旁边的窗口里干活不会吵到他。同事正替他干活的时候怎么凑都不醒（同事会冲你“嘘”）。 */
  get naps(): Readonly<Record<string, number>> {
    return this.ctx.stage.helping ? AWAKE_AT_NOTHING : AWAKE_NEAR;
  }

  openingRest(): number {
    return this.ctx.rng.range(2.5, 4.5);
  }

  /** 睡着的时候有人来过，他还没发现。 */
  pressing(): OfficeStep | null {
    const { surprise, helping } = this.ctx.stage;
    return surprise && !helping ? "discover" : null;
  }

  tick(_dt: number, quiet: number): void {
    this.quiet = quiet;
  }

  next(): OfficeStep {
    const pressing = this.pressing();
    if (pressing) return pressing;
    const { motor, stage } = this.ctx;
    const { work, mug, glasses } = stage;
    if (mug.heldBy(motor)) return mug.empty ? "refill" : work.thirsty ? "sip" : "putBack";
    if (stage.coatOn(motor)) return "refill";
    const { bug } = work;
    // 有同事在（或者正走过来）：不趴下睡，也不走开。
    const company = stage.company?.busy ?? false;
    const dry = mug.gone || mug.empty;
    if (glasses.worn && !bug?.hard) return "glassesOff";
    if (work.exhausted && this.quiet > QUIET && !company) return "nap";
    if (work.thirsty && !(dry && company)) return dry ? "refill" : "sip";
    if (bug) return bug.hard ? "debug" : "fix";
    return work.done ? "ship" : "code";
  }

  work(step: OfficeStep): Script {
    const { ctx } = this;
    switch (step) {
      case "discover":
        return discover(ctx);
      case "putBack":
        return office.putMugBack(ctx);
      case "glassesOff":
        return office.takeGlassesOff(ctx);
      case "nap":
        return office.nap(ctx);
      case "refill":
        return office.refill(ctx);
      case "sip":
        return office.sip(ctx);
      case "debug":
        return office.debug(ctx);
      case "fix":
        return office.fix(ctx);
      case "ship":
        return office.ship(ctx);
      case "code":
        return office.code(ctx);
    }
  }

  /** 交完一张工单歇口气；别的活干完接着干。 */
  restAfter(step: OfficeStep): number | null {
    return step === "ship" ? this.ctx.rng.range(4, 8) : null;
  }

  /** 工位上永远有活。 */
  waitLeft(): number {
    return 0;
  }

  performer(name: string): (() => Script) | null {
    if (!isPerformable(name)) return null;
    const { ctx } = this;
    const { work, mug } = ctx.stage;
    const head = ctx.motor.geometry.head.center;
    const scripts: Record<OfficePerformable, () => Script> = {
      code: () => office.code(ctx),
      bug: () => office.bug(ctx, false),
      hardBug: () => office.bug(ctx, true),
      solve: () => (work.bug?.hard ? office.debug(ctx) : office.fix(ctx)),
      ship: () => office.ship(ctx),
      // 杯子空了（或者被甩飞了）没得喝，就去续一杯。
      sip: () => (mug.gone || mug.empty ? office.refill(ctx) : office.sip(ctx)),
      coffee: () => office.refill(ctx, "coffee"),
      tea: () => office.refill(ctx, "tea"),
      nap: () => office.nap(ctx),
      glassesOff: () => office.takeGlassesOff(ctx),
      sit: () => lib.goSit(ctx),
      kickBack: () => office.kickBack(ctx),
      whistle: () => lib.whistle(ctx),
      lookAround: () => lib.lookAround(ctx),
      stretch: () => lib.stretch(ctx),
      wave: () => lib.wave(ctx, { x: head.x + 90, y: head.y - 30 }),
    };
    return scripts[name];
  }
}
