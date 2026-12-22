import type { Performable } from "../behavior/stall-routine";
import { RECIPES, RESULTS, RESULT_IDS, type RecipeId, type ResultId, type Tier } from "../jade/catalog";
import { EXPRESSIONS, type ExpressionId } from "../motion/expressions";
import type { WorkStage } from "../scene/stall-scene";
import type { JadePiece } from "../jade/piece";
import { CELL, sampleBranch, stillJadePainter, type BranchCell } from "./jade-gallery";

/**
 * 控制台：营业、闲置、表情、设置分页。
 *
 * - 营业：13 个结果分支可以单独挑出来看（样张：原石 → 打灯 → 擦窗 → 切开 → 每种成品），
 *   也可以让 Flork 当场换成这块料，按流程一步步做或快进做完。
 * - 闲置：和营业无关的小动作。
 * - 发布版默认不显示，入口是隐藏的（见 living-app 的招牌连点）。
 */

export interface PanelToggle {
  label: string;
  get(): boolean;
  set(value: boolean): void;
}

/** 控制台读到的营业状态。 */
export interface BusinessInfo {
  /** 桌上这块料的结果分支（还没进货时为 null）。 */
  stone: ResultId | null;
  stage: WorkStage;
  /** 正在做的配方（还没定时为 null）。 */
  recipe: RecipeId | null;
  /** 配方做到第几道。 */
  stageIndex: number;
  /** 之后进货固定成哪个分支（null = 随机）。 */
  forced: ResultId | null;
  forcedRecipe: RecipeId | null;
}

export interface PanelHooks {
  onExpression(id: ExpressionId): void;
  onAction(name: Performable): void;
  /** 换一块料：之后进货固定成这个结果分支（null = 随机），并让 Flork 立刻去换。 */
  onBranch(id: ResultId | null): void;
  /** 指定这块料做成什么（null = 随缘）。 */
  onRecipe(id: RecipeId | null): void;
  /** 现在就叫一位来访的人来演这一场（不等节奏）；场景眼下演不了就返回 false。 */
  visit(name: string): boolean;
  autonomy: PanelToggle;
  speed: { get(): number; set(value: number): void };
  toggles: PanelToggle[];
  business(): BusinessInfo;
  readout(): string;
}

/** 面板放在哪里（CSS 像素，相对窗口）。 */
export interface PanelPlacement {
  left: number;
  bottom: number;
  maxHeight: number;
}

export const TIER_LABEL: Record<Tier, string> = { rare: "稀有", great: "上品", good: "良品", common: "普通" };

export const STAGE_LABEL: Record<WorkStage, string> = {
  raw: "原石，还没看",
  inspected: "看过了",
  windowed: "开了窗",
  cut: "切开了",
  shown: "成品摆出来了",
};

const FLOW: ReadonlyArray<readonly [Performable, string]> = [
  ["jadeInspect", "看石"],
  ["jadeWindow", "擦窗"],
  ["jadeCut", "切石"],
  ["jadeCraft", "加工一道"],
  ["jadeCraftAll", "加工到底"],
  ["jadeRestock", "换料"],
];

/** 当前进度下，营业流程里接下来该做的几步（控制台用来高亮“下一步”）。 */
export function nextFlowSteps(stage: WorkStage): Performable[] {
  switch (stage) {
    case "raw":
      return ["jadeInspect"];
    case "inspected":
      return ["jadeWindow", "jadeCut"];
    case "windowed":
      return ["jadeCut"];
    case "cut":
      return ["jadeCraft", "jadeCraftAll"];
    case "shown":
      return ["jadeRestock"];
  }
}

const IDLE: ReadonlyArray<{ title: string; actions: ReadonlyArray<readonly [Performable, string]> }> = [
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

const SPEEDS: ReadonlyArray<readonly [number, string]> = [
  [0.25, "慢放 ¼"],
  [1, "正常"],
  [6, "快进 ×6"],
];

type TabId = "business" | "idle" | "face" | "settings";
const TABS: ReadonlyArray<readonly [TabId, string]> = [
  ["business", "营业"],
  ["idle", "闲置"],
  ["face", "表情"],
  ["settings", "设置"],
];
const TAB_KEY = "florkpet.panel.tab";
const REFRESH_MS = 250;

export class ControlPanel {
  private tab: TabId = "business";
  private lastRefresh = -Infinity;
  /** 上次写进 DOM 的营业状态（没变就不碰 DOM）。 */
  private shownKey = "";
  private cardBranch: ResultId | null | undefined = undefined;

  private readonly tabButtons = new Map<TabId, HTMLButtonElement>();
  private readonly pages = new Map<TabId, HTMLElement>();
  private readonly branchChips = new Map<ResultId | "random", HTMLButtonElement>();
  private readonly flowButtons = new Map<Performable, HTMLButtonElement>();
  private readonly speedButtons: Array<{ button: HTMLButtonElement; value: number }> = [];
  private readonly toggleButtons: Array<{ button: HTMLButtonElement; toggle: PanelToggle }> = [];
  private productCells: Array<{ cell: HTMLElement; recipe: RecipeId }> = [];

  private readonly status: HTMLElement;
  private readonly cardTitle: HTMLElement;
  private readonly stageCard: HTMLElement;
  private readonly productCard: HTMLElement;
  private readonly productHint: HTMLElement;
  private readonly anyRecipe: HTMLButtonElement;
  private readonly buyerButton: HTMLButtonElement;
  private readonly flowHint: HTMLElement;
  private readonly autoButton: HTMLButtonElement;
  private readonly readoutEl: HTMLElement;

  constructor(
    private readonly root: HTMLElement,
    private readonly hooks: PanelHooks,
  ) {
    root.replaceChildren();
    root.hidden = true;

    // 标题栏：自主开关 + 关闭。
    const header = el("header");
    const title = el("span", "title", "Flork 控制台");
    this.autoButton = button("自己忙", () => {
      hooks.autonomy.set(!hooks.autonomy.get());
      this.refresh(true);
    });
    this.autoButton.className = "auto";
    this.autoButton.title = "开着时它会自己营业、自己找乐子；关掉就只听你的";
    const close = button("×", () => this.hide());
    close.className = "close";
    close.title = "关上（再连点摊位前的小招牌 5 下就能打开）";
    header.append(title, this.autoButton, close);

    const tabs = el("nav", "tabs");
    for (const [id, label] of TABS) {
      const b = button(label, () => this.setTab(id));
      this.tabButtons.set(id, b);
      tabs.appendChild(b);
    }
    root.append(header, tabs);

    // ---------------- 营业 ----------------
    const biz = this.page("business");
    this.status = el("div", "status");
    biz.appendChild(this.status);

    biz.appendChild(heading("换一块料", "之后进货都固定成它"));
    const branches = el("div", "chips branches");
    const random = button("随机", () => hooks.onBranch(null));
    random.className = "chip random";
    this.branchChips.set("random", random);
    branches.appendChild(random);
    for (const id of RESULT_IDS) {
      const def = RESULTS[id];
      const chip = button(def.name, () => hooks.onBranch(id));
      chip.className = `chip tier-${def.tier}`;
      chip.title = `${TIER_LABEL[def.tier]} · ${def.skin.name} · ${id}`;
      this.branchChips.set(id, chip);
      branches.appendChild(chip);
    }
    biz.appendChild(branches);

    this.cardTitle = heading("", "样张");
    biz.appendChild(this.cardTitle);
    this.stageCard = el("div", "card stages");
    biz.appendChild(this.stageCard);

    const productHead = heading("做成什么", "点一个指定成品");
    this.anyRecipe = button("随缘", () => hooks.onRecipe(null));
    this.anyRecipe.className = "chip any-recipe";
    productHead.appendChild(this.anyRecipe);
    biz.appendChild(productHead);
    this.productCard = el("div", "card products");
    biz.appendChild(this.productCard);
    this.productHint = el("div", "hint");
    biz.appendChild(this.productHint);

    biz.appendChild(heading("营业流程", "高亮的是下一步"));
    const flow = el("div", "flow");
    // 成品摆出来以后买主会自己来；这里可以直接叫一位（不等）。
    this.buyerButton = button("叫买主来", () => {
      this.flowHint.textContent = hooks.visit("buyer") ? "" : "成品摆在托盘上、摊位旁边站得下人、眼下没有别的客人时才叫得来。";
    });
    this.buyerButton.title = "成品摆出来以后，买主会从屏幕那一边走过来买走它";
    FLOW.forEach(([action, label], i) => {
      if (action === "jadeRestock") flow.append(this.buyerButton, el("span", "arrow", "›"));
      const b = button(label, () => hooks.onAction(action));
      this.flowButtons.set(action, b);
      flow.appendChild(b);
      // 加工一道 / 加工到底 是同一步的两种做法，中间不画箭头。
      if (i < FLOW.length - 1 && action !== "jadeCraft") flow.appendChild(el("span", "arrow", "›"));
    });
    const next = button("▶ 自动下一步", () => hooks.onAction("jadeNext"));
    next.className = "next-step";
    flow.appendChild(next);
    biz.appendChild(flow);
    this.flowHint = el("div", "hint");
    biz.appendChild(this.flowHint);

    const speeds = el("div", "chips speeds");
    speeds.appendChild(el("span", "label", "速度"));
    for (const [value, label] of SPEEDS) {
      const b = button(label, () => {
        hooks.speed.set(value);
        this.refresh(true);
      });
      b.className = "chip";
      this.speedButtons.push({ button: b, value });
      speeds.appendChild(b);
    }
    biz.appendChild(speeds);

    // ---------------- 闲置 ----------------
    const idle = this.page("idle");
    for (const group of IDLE) {
      idle.appendChild(heading(group.title));
      const row = el("div", "chips");
      for (const [action, label] of group.actions) {
        const b = button(label, () => hooks.onAction(action));
        b.className = "chip";
        row.appendChild(b);
      }
      idle.appendChild(row);
    }
    idle.appendChild(el("div", "hint", "做完这一下，如果“自己忙”开着，它会接着自己安排。"));

    // ---------------- 表情 ----------------
    const face = this.page("face");
    face.appendChild(heading("表情", "同一套参数的不同取值"));
    const faces = el("div", "chips");
    for (const id of Object.keys(EXPRESSIONS) as ExpressionId[]) {
      const b = button(EXPRESSIONS[id].label, () => hooks.onExpression(id));
      b.className = "chip";
      b.title = id;
      faces.appendChild(b);
    }
    face.appendChild(faces);

    // ---------------- 设置 ----------------
    const settings = this.page("settings");
    settings.appendChild(heading("画面"));
    const toggles = el("div", "chips");
    for (const toggle of hooks.toggles) {
      const b = button(toggle.label, () => {
        toggle.set(!toggle.get());
        this.refresh(true);
      });
      b.className = "chip";
      this.toggleButtons.push({ button: b, toggle });
      toggles.appendChild(b);
    }
    settings.appendChild(toggles);
    settings.appendChild(heading("状态"));
    this.readoutEl = el("div", "readout");
    settings.appendChild(this.readoutEl);
    settings.appendChild(el("div", "hint", "隐藏入口：连点摊位前的小招牌 5 下，打开或关上控制台。"));

    const saved = localStorage.getItem(TAB_KEY) as TabId | null;
    this.setTab(saved && this.pages.has(saved) ? saved : "business");
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  show(placement?: PanelPlacement): void {
    if (placement) this.place(placement);
    this.root.hidden = false;
    this.refresh(true);
  }

  hide(): void {
    this.root.hidden = true;
  }

  toggle(placement?: PanelPlacement): void {
    if (this.visible) this.hide();
    else this.show(placement);
  }

  place(p: PanelPlacement): void {
    const s = this.root.style;
    s.left = `${Math.round(p.left)}px`;
    s.top = "auto";
    s.bottom = `${Math.round(p.bottom)}px`;
    s.maxHeight = `${Math.round(p.maxHeight)}px`;
  }

  /** 面板占的区域（隐藏时为 null）：鼠标在上面时窗口不能穿透。 */
  rect(): DOMRect | null {
    return this.root.hidden ? null : this.root.getBoundingClientRect();
  }

  update(now: number): void {
    if (this.root.hidden || now - this.lastRefresh < REFRESH_MS) return;
    this.lastRefresh = now;
    this.refresh(false);
  }

  // ------------------------------------------------------------------

  private refresh(force: boolean): void {
    if (this.root.hidden) return;
    this.autoButton.classList.toggle("on", this.hooks.autonomy.get());
    if (this.tab === "settings") {
      const text = this.hooks.readout();
      if (this.readoutEl.textContent !== text) this.readoutEl.textContent = text;
      for (const { button: b, toggle } of this.toggleButtons) b.classList.toggle("on", toggle.get());
    }
    if (this.tab !== "business") return;

    const info = this.hooks.business();
    const speed = this.hooks.speed.get();
    const key = JSON.stringify([info, speed]);
    if (!force && key === this.shownKey) return;
    this.shownKey = key;

    // 状态。
    const def = info.stone ? RESULTS[info.stone] : null;
    const recipe = info.recipe ? RECIPES[info.recipe] : null;
    const progress = recipe ? ` · ${recipe.name} ${info.stageIndex}/${recipe.stages.length}` : "";
    this.status.replaceChildren(
      line("桌上", def ? `${def.name}（${TIER_LABEL[def.tier]}）` : "还没进货"),
      line("进度", `${STAGE_LABEL[info.stage]}${progress}`),
      line("之后进货", info.forced ? `固定：${RESULTS[info.forced].name}` : "随机"),
    );

    for (const [id, chip] of this.branchChips) chip.classList.toggle("selected", id === "random" ? info.forced === null : id === info.forced);

    // 样张：固定了分支就看固定的，否则看桌上这块。
    const branch = info.forced ?? info.stone;
    if (branch !== this.cardBranch) this.renderCard(branch);

    const editable = info.stage === "raw" || info.stage === "inspected" || info.stage === "windowed" || (info.stage === "cut" && info.stageIndex === 0);
    this.anyRecipe.classList.toggle("selected", info.forcedRecipe === null);
    for (const { cell, recipe: rid } of this.productCells) {
      cell.classList.toggle("selected", rid === info.forcedRecipe);
      cell.classList.toggle("working", rid === info.recipe);
    }
    this.productHint.textContent =
      branch === null
        ? ""
        : branch !== info.stone
          ? "指定的成品从下一块这种料开始生效。"
          : editable
            ? "桌上这块会按你点的做。"
            : "这块已经开始加工了，指定的成品从下一块开始生效。";

    // 桌上没料时下一步是进货。
    const next = new Set<Performable>(info.stone === null && info.stage === "raw" ? ["jadeRestock"] : nextFlowSteps(info.stage));
    for (const [action, b] of this.flowButtons) b.classList.toggle("next", next.has(action));
    this.buyerButton.classList.toggle("next", info.stage === "shown");
    if (info.stage !== "shown") this.flowHint.textContent = "";
    for (const { button: b, value } of this.speedButtons) b.classList.toggle("on", Math.abs(value - speed) < 1e-6);
  }

  private renderCard(branch: ResultId | null): void {
    this.cardBranch = branch;
    this.stageCard.replaceChildren();
    this.productCard.replaceChildren();
    this.productCells = [];
    if (branch === null) {
      this.cardTitle.firstChild!.textContent = "这块料长这样";
      return;
    }
    this.cardTitle.firstChild!.textContent = `${RESULTS[branch].name}长这样`;
    const sample = sampleBranch(branch);
    const painter = stillJadePainter();
    drawCells(sample.stages, painter).forEach((node) => this.stageCard.appendChild(node));
    const productNodes = drawCells(sample.products, painter);
    sample.products.forEach((cell, i) => {
      const node = productNodes[i];
      const rid = cell.recipe!;
      node.classList.add("pick");
      node.title = `让它做${cell.label}`;
      node.addEventListener("click", () => this.hooks.onRecipe(rid));
      this.productCells.push({ cell: node, recipe: rid });
      this.productCard.appendChild(node);
    });
  }

  private page(id: TabId): HTMLElement {
    const page = el("section", "page");
    page.dataset.tab = id;
    this.pages.set(id, page);
    this.root.appendChild(page);
    return page;
  }

  private setTab(id: TabId): void {
    this.tab = id;
    localStorage.setItem(TAB_KEY, id);
    for (const [tab, b] of this.tabButtons) b.classList.toggle("active", tab === id);
    for (const [tab, page] of this.pages) page.hidden = tab !== id;
    this.refresh(true);
  }
}

// ----------------------------------------------------------------------
// DOM 小工具
// ----------------------------------------------------------------------

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", undefined, label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

function heading(text: string, note?: string): HTMLElement {
  const h = el("h3");
  h.appendChild(document.createTextNode(text));
  if (note) h.appendChild(el("small", undefined, note));
  return h;
}

function line(label: string, value: string): HTMLElement {
  const row = el("div");
  row.append(el("span", "label", label), document.createTextNode(value));
  return row;
}

/** 一块料画出来的范围（世界单位）：与玉料画家同一个变换。 */
function pieceBounds(piece: JadePiece): { x0: number; y0: number; x1: number; y1: number } {
  const c = Math.cos(piece.angle);
  const sn = Math.sin(piece.angle);
  const sx = piece.fx * piece.squeeze;
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of piece.outline) {
    const lx = (p.x - piece.grip.x) * sx;
    const ly = p.y - piece.grip.y;
    const x = piece.pos.x + lx * c - ly * sn;
    const y = piece.pos.y + lx * sn + ly * c;
    b.x0 = Math.min(b.x0, x);
    b.y0 = Math.min(b.y0, y);
    b.x1 = Math.max(b.x1, x);
    b.y1 = Math.max(b.y1, y);
  }
  return b;
}

const CELL_CSS_W = 68;
const CELL_CSS_H = Math.round((CELL_CSS_W * CELL.h) / CELL.w);

/**
 * 一排样张：每格一张画布 + 名字。同一排用同一个缩放（大小可以互相比较），
 * 缩放取能装下这一排最大那块的值，每块在自己的格子里居中。
 */
function drawCells(cells: readonly BranchCell[], painter: ReturnType<typeof stillJadePainter>): HTMLElement[] {
  const boxes = cells.map((cell) =>
    cell.pieces.map(pieceBounds).reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) })),
  );
  const maxW = Math.max(1, ...boxes.map((b) => b.x1 - b.x0));
  const maxH = Math.max(1, ...boxes.map((b) => b.y1 - b.y0));
  const zoom = Math.min((CELL_CSS_W * 0.84) / maxW, (CELL_CSS_H * 0.76) / maxH, 4.5);
  const dpr = window.devicePixelRatio || 1;
  return cells.map((cell, i) => {
    const node = el("figure", "cell");
    const canvas = el("canvas");
    canvas.width = Math.round(CELL_CSS_W * dpr);
    canvas.height = Math.round(CELL_CSS_H * dpr);
    canvas.style.width = `${CELL_CSS_W}px`;
    canvas.style.height = `${CELL_CSS_H}px`;
    const ctx = canvas.getContext("2d");
    const b = boxes[i];
    if (ctx) {
      const s = zoom * dpr;
      ctx.setTransform(s, 0, 0, s, canvas.width / 2 - ((b.x0 + b.x1) / 2) * s, canvas.height / 2 - ((b.y0 + b.y1) / 2) * s);
      for (const piece of cell.pieces) painter.draw(ctx, piece, 0);
    }
    node.append(canvas, el("figcaption", undefined, cell.label));
    return node;
  });
}
