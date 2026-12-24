/**
 * 开发用气泡校对页，逐条走与实际营业相同的绘制流程。
 * 仅在本地开发模式下打开 `?bubbles`（可选 `&zoom=2`）。
 */
import { Actor } from "../cast/actor";
import { Rng } from "../core/random";
import type { ResultId } from "../jade/catalog";
import { createStone } from "../jade/material";
import { JadePiece } from "../jade/piece";
import { CharacterMotor } from "../motion/motor";
import { Compositor, type Frame, type View } from "../render/compositor";
import { SpriteStore } from "../render/images";
import { OFFICE_SPRITES } from "../render/office-art";
import { LIVING_SPRITES } from "../scene/assets";
import { Effects } from "../scene/effects";
import type { BubbleSprite, BubbleText } from "../scene/bubble-art";
import { LAYOUT, StallScene } from "../scene/stall-scene";
import { StallPainter } from "../render/stall-painter";

interface BubbleEntry {
  id: string;
  group: "A · 手绘图标" | "B · 手写台词" | "C · 玉料特写" | "D · 工位台词" | "E · 串门台词" | "F · 隐藏剧情台词";
  title: string;
  note: string;
  content: { sprite?: BubbleSprite; text?: BubbleText; piece?: "cut" | "product" };
}

export const ENTRIES: readonly BubbleEntry[] = [
  { id: "#01", group: "A · 手绘图标", title: "bubbleWaiting", note: "等客中", content: { sprite: "bubbleWaiting" } },
  { id: "#02", group: "A · 手绘图标", title: "bubbleGood", note: "看好 / 见绿", content: { sprite: "bubbleGood" } },
  { id: "#03", group: "A · 手绘图标", title: "bubbleOops", note: "不妙 / 见裂", content: { sprite: "bubbleOops" } },
  { id: "#04", group: "A · 手绘图标", title: "bubbleCutting", note: "切石机工作", content: { sprite: "bubbleCutting" } },
  { id: "#05", group: "A · 手绘图标", title: "bubbleOpenedGreen", note: "切开大涨", content: { sprite: "bubbleOpenedGreen" } },
  { id: "#06", group: "B · 手写台词", title: "♪", note: "摸头结束", content: { text: "♪" } },
  { id: "#07", group: "B · 手写台词", title: "hi!", note: "挥手打招呼", content: { text: "hi!" } },
  { id: "#08", group: "B · 手写台词", title: "hey!", note: "连戳恼火", content: { text: "hey!" } },
  { id: "#09", group: "B · 手写台词", title: "!!!", note: "连戳暴怒", content: { text: "!!!" } },
  { id: "#10", group: "B · 手写台词", title: "hmph", note: "重摔生气", content: { text: "hmph" } },
  { id: "#11", group: "B · 手写台词", title: "...", note: "跑回摊位", content: { text: "..." } },
  { id: "#12", group: "B · 手写台词", title: "hmm…", note: "放大镜 / 看石", content: { text: "hmm…" } },
  { id: "#13", group: "B · 手写台词", title: "promising~", note: "看石有戏", content: { text: "promising~" } },
  { id: "#14", group: "B · 手写台词", title: "…?", note: "深磨前疑惑", content: { text: "…?" } },
  { id: "#15", group: "B · 手写台词", title: "violet~", note: "擦窗见紫", content: { text: "violet~" } },
  { id: "#16", group: "B · 手写台词", title: "golden~", note: "擦窗见黄", content: { text: "golden~" } },
  { id: "#17", group: "B · 手写台词", title: "glassy!!", note: "擦窗高冰", content: { text: "glassy!!" } },
  { id: "#18", group: "B · 手写台词", title: "just mist…", note: "擦窗见雾", content: { text: "just mist…" } },
  { id: "#19", group: "B · 手写台词", title: "dry…", note: "擦窗底干", content: { text: "dry…" } },
  { id: "#20", group: "B · 手写台词", title: "IMPERIAL!!", note: "切出帝王绿", content: { text: "IMPERIAL!!" } },
  { id: "#21", group: "B · 手写台词", title: "nice cut~", note: "高冰飘花片", content: { text: "nice cut~" } },
  { id: "#22", group: "B · 手写台词", title: "no luck…", note: "切出废石", content: { text: "no luck…" } },
  { id: "#23", group: "B · 手写台词", title: "hmm… nice", note: "白雾温润玉", content: { text: "hmm… nice" } },
  { id: "#24", group: "B · 手写台词", title: "WOW!!", note: "春彩 / 棱晶", content: { text: "WOW!!" } },
  { id: "#25", group: "B · 手写台词", title: "glass!!", note: "高冰玻璃种", content: { text: "glass!!" } },
  { id: "#26", group: "B · 手写台词", title: "violet~!", note: "紫罗兰春料", content: { text: "violet~!" } },
  { id: "#27", group: "B · 手写台词", title: "two-tone!!", note: "黄加绿巧色", content: { text: "two-tone!!" } },
  { id: "#28", group: "B · 手写台词", title: "…sigh", note: "裂料敲解叹气", content: { text: "…sigh" } },
  { id: "#29a", group: "C · 玉料特写", title: "切面放大特写", note: "revealCut", content: { piece: "cut" } },
  { id: "#29b", group: "C · 玉料特写", title: "成品放大特写", note: "showcase", content: { piece: "product" } },
  { id: "#30", group: "D · 工位台词", title: "bug!?", note: "报错了", content: { text: "bug!?" } },
  { id: "#31", group: "D · 工位台词", title: "it works!", note: "改对了", content: { text: "it works!" } },
  { id: "#32", group: "D · 工位台词", title: "ship it!", note: "交工单", content: { text: "ship it!" } },
  { id: "#33", group: "D · 工位台词", title: "aha!", note: "睡醒有思路", content: { text: "aha!" } },
  { id: "#34", group: "D · 工位台词", title: "not again…", note: "又没改对", content: { text: "not again…" } },
  { id: "#35", group: "D · 工位台词", title: "coffee…", note: "端着咖啡回来", content: { text: "coffee…" } },
  { id: "#36", group: "D · 工位台词", title: "tea time~", note: "端着茶回来", content: { text: "tea time~" } },
  { id: "#37", group: "D · 工位台词", title: "ahh~", note: "喝了一口", content: { text: "ahh~" } },
  { id: "#38", group: "D · 工位台词", title: "empty…", note: "杯子空了", content: { text: "empty…" } },
  { id: "#39", group: "D · 工位台词", title: "done!", note: "交工单", content: { text: "done!" } },
  { id: "#40", group: "D · 工位台词", title: "coffee?", note: "来访：喝一杯？", content: { text: "coffee?" } },
  { id: "#41", group: "D · 工位台词", title: "lunch?", note: "来访：吃饭去？", content: { text: "lunch?" } },
  { id: "#42", group: "D · 工位台词", title: "thx!", note: "来访：谢啦", content: { text: "thx!" } },
  { id: "#43", group: "D · 工位台词", title: "shh…", note: "来访：别吵醒他", content: { text: "shh…" } },
  { id: "#44", group: "D · 工位台词", title: "home!", note: "来访：下班", content: { text: "home!" } },
  { id: "#45", group: "D · 工位台词", title: "LGTM!", note: "来访：代码看过了", content: { text: "LGTM!" } },
  { id: "#46", group: "D · 工位台词", title: "meeting?", note: "来访：开会？", content: { text: "meeting?" } },
  { id: "#47", group: "D · 工位台词", title: "deadline!", note: "来访：快到点了", content: { text: "deadline!" } },
  { id: "#48", group: "D · 工位台词", title: "one sec…", note: "来访：等我一下", content: { text: "one sec…" } },
  { id: "#49", group: "D · 工位台词", title: "bye!", note: "来访：走了", content: { text: "bye!" } },
  { id: "#50", group: "E · 串门台词", title: "cheers!", note: "碰杯", content: { text: "cheers!" } },
  { id: "#51", group: "E · 串门台词", title: "help…", note: "抱着笔记本求助", content: { text: "help…" } },
  { id: "#52", group: "E · 串门台词", title: "easy~", note: "三两下修好了", content: { text: "easy~" } },
  { id: "#53", group: "E · 串门台词", title: "yes!!", note: "答应去吃饭", content: { text: "yes!!" } },
  { id: "#54", group: "E · 串门台词", title: "yay!", note: "庆祝上线", content: { text: "yay!" } },
  { id: "#55", group: "E · 串门台词", title: "one more…", note: "又抱来一摞文件", content: { text: "one more…" } },
  { id: "#56", group: "E · 串门台词", title: "high five!", note: "路过击掌", content: { text: "high five!" } },
  { id: "#57", group: "E · 串门台词", title: "psst!", note: "扔纸飞机", content: { text: "psst!" } },
  { id: "#58", group: "E · 串门台词", title: "so full~", note: "吃完饭回来", content: { text: "so full~" } },
  { id: "#59", group: "E · 串门台词", title: "carry on", note: "老板看完了", content: { text: "carry on" } },
  { id: "#60", group: "E · 串门台词", title: "let go!", note: "来的人被拎起来", content: { text: "let go!" } },
  { id: "#61", group: "E · 串门台词", title: "typo!", note: "一眼看出写错了", content: { text: "typo!" } },
  { id: "#62", group: "F · 隐藏剧情台词", title: "aww~", note: "给他盖外套 / 看完便利贴", content: { text: "aww~" } },
  { id: "#63", group: "F · 隐藏剧情台词", title: "stuck…", note: "键盘压在他脸底下", content: { text: "stuck…" } },
  { id: "#64", group: "F · 隐藏剧情台词", title: "mmh…", note: "他在睡梦里哼哼", content: { text: "mmh…" } },
  { id: "#65", group: "F · 隐藏剧情台词", title: "hehe", note: "贴完便利贴偷笑", content: { text: "hehe" } },
  { id: "#66", group: "F · 隐藏剧情台词", title: "nighty~", note: "溜走前回头", content: { text: "nighty~" } },
  { id: "#67", group: "F · 隐藏剧情台词", title: "oops…", note: "被当场撞见", content: { text: "oops…" } },
  { id: "#68", group: "F · 隐藏剧情台词", title: "all green?!", note: "醒来发现全改好了", content: { text: "all green?!" } },
  { id: "#69", group: "F · 隐藏剧情台词", title: "who?", note: "四下找是谁来过", content: { text: "who?" } },
];

export function makeSamplePiece(kind: "cut" | "product", id: ResultId = "imperial_round"): JadePiece {
  const stone = createStone(20261213, id);
  const whole = JadePiece.raw(stone, { x: 0, y: 0 });
  const [main] = whole.split({ x: 0.6, y: -stone.shape.height / 2 }, { x: -1, y: 0.06 });
  main.turnGoal = 1;
  main.turn.reset(1);
  if (kind === "cut") return main;
  const product = main.carveProduct("bangle_round");
  const P = product.product!;
  P.frosted = 0;
  P.carve = 1;
  P.drilled = 1;
  P.cord = 1;
  P.setting = 1;
  P.stand = 1;
  product.polish = 1;
  return product;
}

export async function mountBubbleGallery(host: HTMLElement): Promise<void> {
  const sprites = new SpriteStore();
  await sprites.loadAll({ ...LIVING_SPRITES, ...OFFICE_SPRITES });

  const params = new URLSearchParams(location.search);
  const cols = 5;
  const rows = Math.ceil(ENTRIES.length / cols);
  const cellW = 240;
  const cellH = 180;
  const zoom = Number(params.get("zoom") ?? "0");
  const scale = zoom > 0 ? zoom : Math.min(1.4, (window.innerWidth - 24) / (cols * cellW));
  const dpr = window.devicePixelRatio || 1;

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(cols * cellW * scale * dpr);
  canvas.height = Math.round(rows * cellH * scale * dpr);
  canvas.style.width = `${cols * cellW * scale}px`;
  canvas.style.height = `${rows * cellH * scale}px`;
  canvas.style.background = "#f8f7f2";
  host.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const cellCanvas = document.createElement("canvas");
  const cellScale = 2.4;
  cellCanvas.width = Math.round(cellW * dpr);
  cellCanvas.height = Math.round(132 * dpr);
  const compositor = new Compositor(cellCanvas, sprites, new StallPainter());
  compositor.painter.style.boil = 0;

  const stage = new StallScene(1);
  stage.attachSprites(sprites);
  // 角色放在远端坐标，保证主场景桌凳不进入气泡预览视口。
  const rootPos = { x: -400, y: LAYOUT.floorY };
  const motor = new CharacterMotor(stage.environment(), rootPos, { facing: 1, seed: 1 });
  motor.step(1 / 120);
  const flork = new Actor("host", motor);
  const { speech } = flork;
  const effects = new Effects(new Rng(1));
  const cutPiece = makeSamplePiece("cut", "imperial_round");
  const prodPiece = makeSamplePiece("product", "imperial_round");

  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);

  ENTRIES.forEach((entry, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x0 = col * cellW;
    const y0 = row * cellH;

    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#dedcd2";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x0 + 6, y0 + 6, cellW - 12, cellH - 12, 8);
    ctx.fill();
    ctx.stroke();

    if (entry.content.piece === "cut") speech.say({ piece: cutPiece }, 5);
    else if (entry.content.piece === "product") speech.say({ piece: prodPiece }, 5);
    else if (entry.content.sprite) speech.say({ sprite: entry.content.sprite }, 5);
    else speech.say({ text: entry.content.text }, 5);
    speech.bubble!.pop.reset(1);

    const headTop = motor.geometry.head.top;
    const view: View = {
      scale: cellScale,
      ox: 52 - headTop.x * cellScale,
      oy: 108 - headTop.y * cellScale,
      dpr,
      width: cellW,
      height: 132,
    };
    const frame: Frame<StallScene> = { host: flork, visitors: [], stage, effects, time: 0, debug: false };
    compositor.render(view, frame);

    ctx.drawImage(cellCanvas, x0 + 6, y0 + 24, cellW - 12, 126);

    ctx.fillStyle = "#1f2421";
    ctx.font = 'bold 12px "Microsoft YaHei", sans-serif';
    ctx.fillText(`${entry.id} ${entry.title}`, x0 + 14, y0 + 22);
    ctx.fillStyle = "#666b66";
    ctx.font = '11px "Microsoft YaHei", sans-serif';
    ctx.fillText(`${entry.group} · ${entry.note}`, x0 + 14, y0 + cellH - 16);
  });
}
