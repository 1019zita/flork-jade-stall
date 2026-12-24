import type { Performable } from "../behavior/stall-routine";
import { RECIPES, RESULTS, RESULT_IDS, type RecipeId, type ResultId, type Tier } from "../jade/catalog";
import { EXPRESSIONS, type ExpressionId } from "../motion/expressions";
import type { WorkStage } from "../scene/stall-scene";
import type { JadePiece } from "../jade/piece";
import { CELL, sampleBranch, stillJadePainter, type BranchCell } from "./jade-gallery";

/**
 * 控制台：营业、闲置、来客、表情、设置分页。
 *
 * - 营业（只有摊位有）：13 个结果分支可以单独挑出来看（样张：原石 → 打灯 → 擦窗 → 切开 → 每种成品），
 *   也可以让 Flork 当场换成这块料，按流程一步步做或快进做完。
 * - 闲置：和营业无关的小动作（由形态给出，见 {@link PanelHooks.idle}）。
 * - 来客：多久来一次（可以勿扰），也可以现在就叫一场来看（{@link PanelHooks.visiting}）。
 * - 最底下一行是翻面：赌石摊的小老板和写代码的程序员是同一个 Flork 的两面（{@link PanelHooks.sides}）。
 * - 发布版默认不显示，入口是隐藏的（见 living-app 的连点入口：摊位前的小招牌、工位桌上的便利贴）。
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

/** 营业页（摊位：换料、指定成品、营业流程）。 */
export interface BusinessHooks {
  info(): BusinessInfo;
  /** 换一块料：之后进货固定成这个结果分支（null = 随机），并让 Flork 立刻去换。 */
  onBranch(id: ResultId | null): void;
  /** 指定这块料做成什么（null = 随缘）。 */
  onRecipe(id: RecipeId | null): void;
}

/** 闲置页的一组小动作。 */
export interface IdleGroup {
  title: string;
  /** [动作名（交给 onAction，由形态的本职工作认）, 按钮上的字]。 */
  actions: ReadonlyArray<readonly [string, string]>;
}

/** 来客页：多久来一次、现在就叫哪一场。 */
export interface VisitingHooks {
  /** 节奏的几档：[id, 按钮上的字]。 */
  paces: ReadonlyArray<readonly [string, string]>;
  pace: { get(): string; set(id: string): void };
  /** 现在就叫哪一场：动作名是戏的名字（交给 {@link PanelHooks.visit}）。 */
  menu: readonly IdleGroup[];
  /** 叫不来的时候说明为什么。 */
  whyNot: string;
}

/**
 * 翻面按钮旁边的一行小字：另一面还没搭好（网页版头一回翻，要先把那一面的图下载下来），或者没翻过去。
 * 桌面版图都在本地，一眨眼就搭好，什么都不说。
 */
export type SideNote =
  | { readonly kind: "loading"; readonly done: number; readonly total: number }
  | { readonly kind: "failed" };

export function sideNoteText(note: SideNote): string {
  if (note.kind === "failed") return "没翻过去，再按一次试试";
  return note.total > 0 ? `那一面还在准备… ${note.done}/${note.total}` : "那一面还在准备…";
}

/** 翻面：它有哪几面、现在是哪一面。 */
export interface SidesHooks {
  /** 每一面：按钮上的字，鼠标停上去的说明。 */
  readonly list: ReadonlyArray<{ readonly id: string; readonly label: string; readonly hint: string }>;
  /** 朝着你的是哪一面（正在翻的时候是要翻到的那一面）。 */
  current(): string;
  turnTo(id: string): void;
  /** 按钮旁边要说的话（null = 不用说）。 */
  note(): SideNote | null;
}

export interface PanelHooks {
  sides: SidesHooks;
  onExpression(id: ExpressionId): void;
  /** 直接叫它做某个动作（不认识的名字什么都不做，见 Routine.performer）。 */
  onAction(name: string): void;
  /** 现在就叫一位来访的人来演这一场（不等节奏）；场景眼下演不了就返回 false。 */
  visit(name: string): boolean;
  visiting: VisitingHooks;
  autonomy: PanelToggle;
  speed: { get(): number; set(value: number): void };
  toggles: PanelToggle[];
  readout(): string;
  /** 营业页；形态没有营业流程（工位）就不显示这一页。 */
  business?: BusinessHooks;
  /** 闲置页的小动作，按组排。 */
  idle: readonly IdleGroup[];
  /** 隐藏入口是什么（提示文字里用）：“摊位前的小招牌”“桌上的便利贴”…… */
  entry: string;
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

const SPEEDS: ReadonlyArray<readonly [number, string]> = [
  [0.25, "慢放 ¼"],
  [1, "正常"],
  [6, "快进 ×6"],
];

type TabId = "business" | "idle" | "visits" | "face" | "settings";
const TABS: ReadonlyArray<readonly [TabId, string]> = [
  ["business", "营业"],
  ["idle", "闲置"],
  ["visits", "来客"],
  ["face", "表情"],
  ["settings", "设置"],
];
const TAB_KEY = "florkpet.panel.tab";
const REFRESH_MS = 250;

export class ControlPanel {
  private tab: TabId = "idle";
  private lastRefresh = -Infinity;

  private readonly tabButtons = new Map<TabId, HTMLButtonElement>();
  private readonly pages = new Map<TabId, HTMLElement>();
  private readonly speedButtons: Array<{ button: HTMLButtonElement; value: number }> = [];
  private readonly toggleButtons: Array<{ button: HTMLButtonElement; toggle: PanelToggle }> = [];
  private readonly paceButtons: Array<{ button: HTMLButtonElement; id: string }> = [];
  private readonly sideButtons: Array<{ button: HTMLButtonElement; id: string }> = [];
  private readonly sideNote: HTMLElement;
  /** 营业页（形态有营业流程时才有）。 */
  private readonly business: BusinessPage | null;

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
    this.autoButton.title = "开着时它会自己忙、自己找乐子；关掉就只听你的";
    const close = button("×", () => this.hide());
    close.className = "close";
    close.title = `关上（再连点${hooks.entry} 5 下就能打开）`;
    header.append(title, this.autoButton, close);

    const tabs = el("nav", "tabs");
    for (const [id, label] of TABS) {
      if (id === "business" && !hooks.business) continue;
      const b = button(label, () => {
        localStorage.setItem(TAB_KEY, id);
        this.setTab(id);
      });
      this.tabButtons.set(id, b);
      tabs.appendChild(b);
    }
    root.append(header, tabs);

    // 速度：有营业页时放在营业流程下面，否则放在闲置页。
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

    // ---------------- 营业 ----------------
    if (hooks.business) {
      const page = this.page("business");
      this.business = new BusinessPage(page, hooks.business, hooks);
      page.appendChild(speeds);
    } else {
      this.business = null;
    }

    // ---------------- 闲置 ----------------
    const idle = this.page("idle");
    for (const group of hooks.idle) {
      idle.appendChild(heading(group.title));
      const row = el("div", "chips");
      for (const [action, label] of group.actions) {
        const b = button(label, () => hooks.onAction(action));
        b.className = "chip";
        row.appendChild(b);
      }
      idle.appendChild(row);
    }
    if (!this.business) idle.appendChild(speeds);
    idle.appendChild(el("div", "hint", "做完这一下，如果“自己忙”开着，它会接着自己安排。"));

    // ---------------- 来客 ----------------
    const visits = this.page("visits");
    const { visiting } = hooks;
    visits.appendChild(heading("多久来一次"));
    const paces = el("div", "chips");
    for (const [id, label] of visiting.paces) {
      const b = button(label, () => {
        visiting.pace.set(id);
        this.refresh(true);
      });
      b.className = "chip";
      this.paceButtons.push({ button: b, id });
      paces.appendChild(b);
    }
    visits.appendChild(paces);
    const whyNot = el("div", "hint");
    for (const group of visiting.menu) {
      visits.appendChild(heading(group.title));
      const row = el("div", "chips");
      for (const [name, label] of group.actions) {
        const b = button(label, () => {
          whyNot.textContent = hooks.visit(name) ? "" : visiting.whyNot;
        });
        b.className = "chip";
        row.appendChild(b);
      }
      visits.appendChild(row);
    }
    visits.append(whyNot, el("div", "hint", "来的人也能戳、能拎起来甩、能扔出去。"));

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
    settings.appendChild(el("div", "hint", `隐藏入口：连点${hooks.entry} 5 下，打开或关上控制台。`));

    // ---------------- 翻面 ----------------
    // 放在最底下：面板贴着地面往上长，哪一页都一样高低，来回翻的时候按钮不挪地方。
    const footer = el("footer");
    footer.appendChild(el("span", "label", "翻面"));
    const sides = el("div", "sides");
    for (const { id, label, hint } of hooks.sides.list) {
      const b = button(label, () => {
        hooks.sides.turnTo(id);
        this.refresh(true);
      });
      b.title = `${hint}。翻过去的时候，这一面停在这一刻，翻回来接着演`;
      this.sideButtons.push({ button: b, id });
      sides.appendChild(b);
    }
    footer.appendChild(sides);
    this.sideNote = el("span", "note");
    this.sideNote.setAttribute("aria-live", "polite");
    footer.appendChild(this.sideNote);
    root.appendChild(footer);

    // 记住的是人点过的那一页：这一面没有那一页（工位没有营业页）就先看别的，不忘掉。
    const saved = localStorage.getItem(TAB_KEY) as TabId | null;
    this.setTab(saved && this.pages.has(saved) ? saved : this.business ? "business" : "idle");
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  show(): void {
    this.root.hidden = false;
    this.refresh(true);
  }

  hide(): void {
    this.root.hidden = true;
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
    const side = this.hooks.sides.current();
    const note = this.hooks.sides.note();
    for (const { button: b, id } of this.sideButtons) {
      b.classList.toggle("on", id === side);
      // 按下去了、还在等那一面：按钮一闪一闪，免得人以为没按上。
      b.classList.toggle("pending", id === side && note?.kind === "loading");
    }
    const noteText = note ? sideNoteText(note) : "";
    if (this.sideNote.textContent !== noteText) this.sideNote.textContent = noteText;
    this.sideNote.classList.toggle("failed", note?.kind === "failed");
    const speed = this.hooks.speed.get();
    for (const { button: b, value } of this.speedButtons) b.classList.toggle("on", Math.abs(value - speed) < 1e-6);
    if (this.tab === "settings") {
      const text = this.hooks.readout();
      if (this.readoutEl.textContent !== text) this.readoutEl.textContent = text;
      for (const { button: b, toggle } of this.toggleButtons) b.classList.toggle("on", toggle.get());
    }
    if (this.tab === "business") this.business?.refresh(force);
    if (this.tab === "visits") {
      const pace = this.hooks.visiting.pace.get();
      for (const { button: b, id } of this.paceButtons) b.classList.toggle("on", id === pace);
    }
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
    for (const [tab, b] of this.tabButtons) b.classList.toggle("active", tab === id);
    for (const [tab, page] of this.pages) page.hidden = tab !== id;
    this.refresh(true);
  }
}

/** 营业页（摊位）：营业状态、换料、样张、指定成品、营业流程。 */
class BusinessPage {
  /** 上次写进 DOM 的营业状态（没变就不碰 DOM）。 */
  private shownKey = "";
  private cardBranch: ResultId | null | undefined = undefined;

  private readonly branchChips = new Map<ResultId | "random", HTMLButtonElement>();
  private readonly flowButtons = new Map<Performable, HTMLButtonElement>();
  private productCells: Array<{ cell: HTMLElement; recipe: RecipeId }> = [];

  private readonly status: HTMLElement;
  private readonly cardTitle: HTMLElement;
  private readonly stageCard: HTMLElement;
  private readonly productCard: HTMLElement;
  private readonly productHint: HTMLElement;
  private readonly anyRecipe: HTMLButtonElement;
  private readonly buyerButton: HTMLButtonElement;
  private readonly flowHint: HTMLElement;

  constructor(
    page: HTMLElement,
    private readonly hooks: BusinessHooks,
    panel: Pick<PanelHooks, "onAction" | "visit">,
  ) {
    this.status = el("div", "status");
    page.appendChild(this.status);

    page.appendChild(heading("换一块料", "之后进货都固定成它"));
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
    page.appendChild(branches);

    this.cardTitle = heading("", "样张");
    page.appendChild(this.cardTitle);
    this.stageCard = el("div", "card stages");
    page.appendChild(this.stageCard);

    const productHead = heading("做成什么", "点一个指定成品");
    this.anyRecipe = button("随缘", () => hooks.onRecipe(null));
    this.anyRecipe.className = "chip any-recipe";
    productHead.appendChild(this.anyRecipe);
    page.appendChild(productHead);
    this.productCard = el("div", "card products");
    page.appendChild(this.productCard);
    this.productHint = el("div", "hint");
    page.appendChild(this.productHint);

    page.appendChild(heading("营业流程", "高亮的是下一步"));
    const flow = el("div", "flow");
    // 成品摆出来以后买主会自己来；这里可以直接叫一位（不等）。
    this.buyerButton = button("叫买主来", () => {
      this.flowHint.textContent = panel.visit("buyer") ? "" : "成品摆在托盘上、摊位旁边站得下人、眼下没有别的客人时才叫得来。";
    });
    this.buyerButton.title = "成品摆出来以后，买主会从屏幕那一边走过来买走它";
    FLOW.forEach(([action, label], i) => {
      if (action === "jadeRestock") flow.append(this.buyerButton, el("span", "arrow", "›"));
      const b = button(label, () => panel.onAction(action));
      this.flowButtons.set(action, b);
      flow.appendChild(b);
      // 加工一道 / 加工到底 是同一步的两种做法，中间不画箭头。
      if (i < FLOW.length - 1 && action !== "jadeCraft") flow.appendChild(el("span", "arrow", "›"));
    });
    const next = button("▶ 自动下一步", () => panel.onAction("jadeNext"));
    next.className = "next-step";
    flow.appendChild(next);
    page.appendChild(flow);
    this.flowHint = el("div", "hint");
    page.appendChild(this.flowHint);
  }

  refresh(force: boolean): void {
    const info = this.hooks.info();
    const key = JSON.stringify(info);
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
