import { OfficeAntics } from "../behavior/office-antics";
import { OfficeRoutine, type OfficePerformable } from "../behavior/office-routine";
import { officeVisits } from "../cast/office-visits";
import type { IdleGroup } from "../devtools/dev-panel";
import { backToWork, hello, secret } from "../motion/greetings";
import { OFFICE_SPRITES } from "../render/office-art";
import { OfficePainter } from "../render/office-painter";
import { NOTE_IDS, type NoteBoard } from "../scene/night-kit";
import { OfficeScene } from "../scene/office-scene";
import { OFFICE_SUPPLIES } from "../scene/office-supplies";
import type { Form, VisitPace } from "./form";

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

/** 同事多久来串一次门（秒）：开张多久以后来第一位、一场演完隔多久来下一场。 */
const OFFICE_PACES: readonly VisitPace[] = [
  { id: "off", label: "勿扰", timing: null },
  { id: "rare", label: "偶尔", timing: { first: 90, between: [360, 600] } },
  { id: "usual", label: "平常", timing: { first: 50, between: [120, 300] } },
  { id: "busy", label: "热闹", timing: { first: 20, between: [40, 90] } },
];

/** 控制台来客页：现在就叫谁来（名字是 cast/office-visits.ts 里那几场的 name）。 */
const OFFICE_VISIT_MENU: readonly IdleGroup[] = [
  {
    title: "来串门",
    actions: [
      ["coffee", "送咖啡"],
      ["cheers", "碰杯"],
      ["highfive", "路过击掌"],
      ["film", "一起看片子"],
      ["lunch", "纸飞机约饭"],
      ["home", "喊下班"],
    ],
  },
  {
    title: "一起干活",
    actions: [
      ["hint", "指出 bug"],
      ["help", "抱着电脑求助"],
      ["files", "实习生交工单"],
      ["party", "庆祝上线"],
    ],
  },
  { title: "隐藏剧情", actions: [["nightshift", "趁他睡着来帮忙"]] },
];

/** 攒下来的便利贴跨会话记着。存不了、读不出来就算了：只是少几张贴纸。 */
const NOTES_KEY = "florkpet.living.office.notes";

function rememberNotes(board: NoteBoard): void {
  try {
    board.load(JSON.parse(localStorage.getItem(NOTES_KEY) ?? "null"));
  } catch {
    // 没有 localStorage，或者存的东西坏了。
  }
  board.onChange = () => {
    try {
      localStorage.setItem(NOTES_KEY, JSON.stringify(board.kept));
    } catch {
      // 同上。
    }
  };
}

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
    `便利贴 ${stage.notes.count}/${NOTE_IDS.length} 款${stage.helping ? "  同事正替他干活" : stage.surprise ? "  有人来过，他还不知道" : ""}`,
  ].join("\n");
}

/**
 * B 形态：程序员工位（控制台最底下翻面，或者网址带 `?form=office`）。他坐在转椅上写代码：撞上 bug 就改，难找的戴上眼镜凑近了看；
 * 困了靠着喝口咖啡或茶，喝完走出画面去续；太困又没人理就趴在桌上睡；写完交工单（behavior/office-routine.ts）。
 * 甩他掉文具，甩满 5 秒他自己攥住光标、一脸社畜地跳下来回正（behavior/office-antics.ts）。
 * 他和几个同事（也是朋友）一起照看着一个公益服务器，隔几分钟就有人来串门：送咖啡、击掌、一起看片子、指 bug、交工单……
 * （cast/office-visits.ts）。控制台的隐藏入口是桌上的便利贴。
 * 他睡着了、你又好几分钟没动鼠标的话，会有同事溜进来替他把活干完（cast/office/nightshift.ts）。
 */
export function officeForm(seed = 1): Form<OfficeScene> {
  const stage = new OfficeScene(seed ^ 0x51f15e);
  rememberNotes(stage.notes);
  return {
    id: "office",
    stage,
    painter: new OfficePainter(),
    sprites: OFFICE_SPRITES,
    routine: (ctx) => new OfficeRoutine(ctx),
    antics: (ctx, host) => new OfficeAntics(ctx, host),
    visiting: (ctx) => ({
      visits: officeVisits(stage),
      paces: OFFICE_PACES,
      usualPace: "usual",
      style: { protest: "let go!", shed: (dt, motor) => void ctx.effects.emitSwingLitter(dt, motor, OFFICE_SUPPLIES) },
      menu: OFFICE_VISIT_MENU,
      whyNot:
        "现在叫不来：还有人在，或者他正睡着、走开了、被拎着。碰杯要他杯子里还有喝的；再交一摞工单、趁他睡着来帮忙，都得等桌上那摞清掉。",
    }),
    greeting: (ctx, first) => (first ? secret(ctx) : ctx.rng.chance(0.6) ? backToWork(ctx) : hello(ctx)),
    panel: () => ({ idle: OFFICE_IDLE, entry: "桌上的便利贴" }),
    status: () => status(stage),
    phase: () => `${stage.work.mood} ${stage.work.written.toFixed(1)}/${stage.work.ticket.lines} bug ${stage.work.solved}/${stage.work.ticket.bugs.length}`,
  };
}
