import { OfficeAntics } from "../behavior/office-antics";
import { OfficeRoutine, type OfficePerformable } from "../behavior/office-routine";
import { OFFICE_SPRITES } from "../render/office-art";
import { OfficePainter } from "../render/office-painter";
import { OfficeScene } from "../scene/office-scene";
import type { Form } from "./form";

/** 控制台闲置页：工位上能直接叫它做的小动作。 */
const OFFICE_IDLE: ReadonlyArray<{ title: string; actions: ReadonlyArray<readonly [OfficePerformable, string]> }> = [
  {
    title: "转椅上",
    actions: [
      ["sit", "坐回转椅"],
      ["doze", "打瞌睡"],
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

/**
 * B 形态：程序员工位（网址带 `?form=office`）。现在只有布景：桌子、转椅、显示器、键盘、鼠标、眼镜、杯子、便利贴，主角坐在转椅上歇着。
 * 甩他掉文具，甩满 5 秒他自己攥住光标、一脸社畜地跳下来回正（behavior/office-antics.ts）。
 * 本职工作（敲代码、凑近看屏幕、喝咖啡、趴桌上睡）和来访的同事以后再加。控制台的隐藏入口是桌上的便利贴。
 */
export function officeForm(): Form<OfficeScene> {
  const stage = new OfficeScene();
  return {
    id: "office",
    stage,
    painter: new OfficePainter(),
    sprites: OFFICE_SPRITES,
    routine: (ctx) => new OfficeRoutine(ctx),
    antics: (ctx, host) => new OfficeAntics(ctx, host),
    visits: () => [],
    panel: () => ({ idle: OFFICE_IDLE, entry: "桌上的便利贴" }),
    status: () => `工位  主角${{ front: "在布景前面", split: "坐在转椅上", behind: "在转椅那一排" }[stage.hostLayer]}`,
    phase: () => "office",
  };
}
