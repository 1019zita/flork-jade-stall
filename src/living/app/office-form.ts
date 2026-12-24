import { OfficeAntics } from "../behavior/office-antics";
import { OfficeRoutine, type OfficePerformable } from "../behavior/office-routine";
import { OFFICE_SPRITES } from "../render/office-art";
import { OfficePainter } from "../render/office-painter";
import { OfficeScene } from "../scene/office-scene";
import type { Form } from "./form";

/** 控制台闲置页：工位上能直接叫它做的事。 */
const OFFICE_IDLE: ReadonlyArray<{ title: string; actions: ReadonlyArray<readonly [OfficePerformable, string]> }> = [
  {
    title: "干活",
    actions: [
      ["code", "敲代码"],
      ["bug", "来个 bug"],
      ["hardBug", "来个难找的 bug"],
      ["solve", "改 bug"],
      ["ship", "交工单"],
      ["glassesOff", "摘眼镜"],
    ],
  },
  {
    title: "歇口气",
    actions: [
      ["sip", "喝一口"],
      ["coffee", "续杯咖啡"],
      ["tea", "续杯茶"],
      ["nap", "趴桌上睡"],
      ["kickBack", "靠着晃椅子"],
      ["sit", "坐回转椅"],
    ],
  },
  {
    title: "找乐子",
    actions: [
      ["whistle", "吹口哨"],
      ["lookAround", "东张西望"],
      ["stretch", "伸懒腰"],
      ["wave", "挥手"],
    ],
  },
];

/** 调试读数：工单、屏幕、他的状态、桌上的东西。 */
function status(stage: OfficeScene): string {
  const { work, mug, glasses } = stage;
  const { ticket } = work;
  const layer = { front: "在布景前面", split: "坐在转椅上", behind: "在转椅那一排" }[stage.hostLayer];
  const screen = { code: "写着", error: `报错${work.bug?.hard ? "（要戴眼镜）" : ""} 试了 ${work.tries} 次`, fixed: "修好了" }[work.mood];
  const cup = mug.gone ? "被甩飞了" : `${mug.drink === "tea" ? "茶" : "咖啡"} ${mug.sips} 口 热 ${mug.heat.toFixed(2)}`;
  return [
    `工位  主角${layer}  椅子 ${stage.chairRoll}`,
    `工单 #${work.shipped + 1}  ${work.written.toFixed(1)}/${ticket.lines} 行  bug ${work.solved}/${ticket.bugs.length}  屏幕${screen}`,
    `困 ${work.fatigue.toFixed(2)}  咖啡劲 ${work.caffeine.toFixed(2)}  杯子${cup}  眼镜${glasses.worn ? "戴着" : "在桌上"}`,
  ].join("\n");
}

/**
 * B 形态：程序员工位（网址带 `?form=office`）。他坐在转椅上写代码：撞上 bug 就改，难找的戴上眼镜凑近了看；
 * 困了靠着喝口咖啡或茶，喝完走出画面去续；太困又没人理就趴在桌上睡；写完交工单（behavior/office-routine.ts）。
 * 甩他掉文具，甩满 5 秒他自己攥住光标、一脸社畜地跳下来回正（behavior/office-antics.ts）。
 * 来访的同事以后再加。控制台的隐藏入口是桌上的便利贴。
 */
export function officeForm(seed = 1): Form<OfficeScene> {
  const stage = new OfficeScene(seed ^ 0x51f15e);
  return {
    id: "office",
    stage,
    painter: new OfficePainter(),
    sprites: OFFICE_SPRITES,
    routine: (ctx) => new OfficeRoutine(ctx),
    antics: (ctx, host) => new OfficeAntics(ctx, host),
    visits: () => [],
    panel: () => ({ idle: OFFICE_IDLE, entry: "桌上的便利贴" }),
    status: () => status(stage),
    phase: () => `${stage.work.mood} ${stage.work.written.toFixed(1)}/${stage.work.ticket.lines} bug ${stage.work.solved}/${stage.work.ticket.bugs.length}`,
  };
}
