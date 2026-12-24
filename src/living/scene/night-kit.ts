import { Dyn1 } from "../core/dynamics";
import { add, angleOf, clamp01, length, lerp, mix, rotate, sub, wrapAngle, type Vec2 } from "../core/math";
import type { Rng } from "../core/random";
import type { CharacterMotor } from "../motion/motor";
import { onHead } from "../rig/solve";
import type { LitterSpec } from "./effects";
import { boxOf, Prop, type Box } from "./props";

/**
 * 隐藏剧情里同事留下的两样东西：盖在他背上的外套，贴在他额头上的便利贴（故事在 cast/office/nightshift.ts，
 * 他醒来以后怎么发现它们在 motion/office-discover.ts）。贴图是 assets/office/coat_*.png、night_notes.png，每个世界单位 10 像素。
 */

const ART_SCALE = 0.1;

// ---------------------------------------------------------------------------
// 外套
// ---------------------------------------------------------------------------

/** 搭在胳膊上的外套：同事搭着它进来，他之后搭着它去还。手在图外面一点：衣服搭在小臂中间，不是拎在手里。 */
export class ArmHoodie extends Prop {
  /** 被甩飞了：轻飘飘地落在地上（见 scene/effects.ts）。 */
  static readonly dropped: LitterSpec = { sprite: "coatArm", kind: "sheet", w: 21.8, h: 26.6, lies: 0.32, weight: 0 };

  constructor() {
    super({
      id: "hoodie",
      sprite: "coatArm",
      scale: ART_SCALE,
      grip: { x: 178, y: 26 },
      axis: 0,
      holdAim: 0,
      home: { x: 0, y: 0 },
      homeAngle: 0,
      points: { top: { x: 109, y: 34 }, center: { x: 109, y: 133 } },
      extent: [{ x: 0, y: 0 }, { x: 218, y: 0 }, { x: 218, y: 266 }, { x: 0, y: 266 }],
    });
  }
}

/** 一张贴图怎么摆：图上的 `anchor`（像素）放在 `at`，转 `angle`，每像素 `scale` 个世界单位，`fx` 是 -1 就左右翻。 */
export interface CoatPlacement {
  readonly sprite: string;
  readonly at: Vec2;
  readonly anchor: Vec2;
  readonly angle: number;
  readonly scale: number;
  readonly fx: number;
}

/**
 * 盖在背上的那张（coat_back.png）是照他趴着睡的那一刻画的：`anchor` 对着那时身体底边的中点，
 * `NAPE` 是后脖颈（母版静止坐标）。之后他呼吸、动一动、直起身来，衣服按“底边中点 → 后脖颈”这条线跟着转、跟着伸缩。
 */
const BACK = { sprite: "coatBack", size: { x: 473, y: 670 }, anchor: { x: 319.2, y: 691.5 }, hood: { x: 335, y: 79 } } as const;
const NAPE: Vec2 = { x: -15, y: -62 };
/** 趴着睡的那一刻，从底边中点到后脖颈的这条线（量自摆好的姿势）。 */
const ASLEEP: Vec2 = { x: 8.37, y: -63.8 };

/** 搭在椅背上的那张（coat_chair.png）：`anchor` 是压在椅背顶边正中的那一点。 */
const CHAIR = { sprite: "coatChair", size: { x: 298, y: 457 }, anchor: { x: 149, y: 66.2 } } as const;
/**
 * 两只手捏着两边肩膀提在身前：就是搭在椅背上的那张图，小一点。`anchor` 是两手的正中，`folded` 是刚从胳膊上拿下来、
 * 还没抖开的时候多大，`swing` 是抖开时荡一下的幅度。
 */
const HELD = { anchor: { x: 149, y: 92 }, scale: 0.86, folded: 0.6, swing: 0.3 } as const;
/** 撒了手往他背上一披：先侧过来变窄（`edge` 成），飞到 `at` 成的时候翻成披着的那张，再展开；路上往上拱 `arc`。 */
const TURN_OVER = { at: 0.38, edge: 0.45, arc: 6 } as const;

/** 抖开、披上去、从背上滑到椅背上：轻飘飘的，落定时晃一下。 */
const DRAPE = { f: 1.7, z: 0.62, r: 0 };

export class Hoodie {
  /** 提在同事手里、披在他背上、滑到了椅背上。 */
  place: "hands" | "back" | "chair" = "hands";
  /** 换一个地方就从 0 走到 1：抖开、披好、搭稳。 */
  private readonly drape = new Dyn1(DRAPE, 0);
  /** 同事两只手的正中（撒手以后是撒手那一刻的）。 */
  private from: Vec2;
  /** 刚拿起来、刚往下滑的时候离该在的地方多远。 */
  private slid: Vec2;
  /** 刚拿起来的时候多大：从椅背上拿起来本来就展开着，从胳膊上拿下来还叠着。 */
  private readonly start: number;

  /** `holder`：拿着它的同事，两只手捏着两边肩膀。`at`：从椅背上拿起来的那件，拿起来以前在哪儿。 */
  constructor(
    private readonly holder: CharacterMotor,
    at?: Vec2,
  ) {
    this.from = this.hands();
    this.slid = at ? sub(at, this.from) : { x: 0, y: 0 };
    this.start = at ? 1 : HELD.folded;
  }

  /** 两只手的正中。 */
  private hands(): Vec2 {
    return mix(this.holder.handEnd("L"), this.holder.handEnd("R"), 0.5);
  }

  /** 正提在谁手里。 */
  heldBy(motor: CharacterMotor): boolean {
    return this.place === "hands" && this.holder === motor;
  }

  /** 撒手：披到他背上。 */
  letGo(): void {
    if (this.place !== "hands") return;
    this.place = "back";
    this.drape.reset(0);
  }

  /** 披好了。 */
  get on(): boolean {
    return this.place === "back" && this.drape.y > 0.9;
  }

  /** 还在动（正抖开、正披上去、正滑下去）。 */
  get moving(): boolean {
    return this.place === "hands" || Math.abs(this.drape.y - 1) > 0.004 || Math.abs(this.drape.v) > 0.02;
  }

  /** 他一直起身，衣服从背上滑下去，搭在椅背上（`backTop`：椅背顶边正中）。 */
  slip(motor: CharacterMotor, backTop: Vec2): void {
    if (this.place === "chair") return;
    this.place = "chair";
    // 还没披好他就醒了：从半空里接着往下滑。
    this.slid = sub(mix(this.from, onHead(motor.geometry.head, NAPE), clamp01(this.drape.y)), backTop);
    this.drape.reset(0);
  }

  step(dt: number): void {
    if (this.place === "hands") this.from = this.hands();
    this.drape.step(dt, 1);
    if (!this.moving) this.drape.reset(1);
  }

  /** 拖工位：提在同事手里的时候，他留在屏幕原地。 */
  shiftX(dx: number): void {
    if (this.place === "hands") this.from.x += dx;
  }

  /** 提在同事手里、披在他（`motor`）背上时怎么摆。 */
  onBack(motor: CharacterMotor): CoatPlacement {
    const t = this.drape.y;
    if (this.place === "hands") {
      const left = 1 - t;
      const at = { x: this.from.x + this.slid.x * left, y: this.from.y + this.slid.y * left };
      return { sprite: CHAIR.sprite, anchor: HELD.anchor, at, angle: HELD.swing * left, scale: lerp(this.start, HELD.scale, t) * ART_SCALE, fx: 1 };
    }
    const { root, mirror } = motor;
    const spine = sub(onHead(motor.geometry.head, NAPE), root);
    const angle = wrapAngle(angleOf({ x: spine.x * mirror, y: spine.y }) - angleOf(ASLEEP)) * mirror;
    const size = length(spine) / length(ASLEEP);
    if (t === 1) return { sprite: BACK.sprite, anchor: BACK.anchor, at: { ...root }, angle, scale: size * ART_SCALE, fx: mirror };
    // 兜帽从两手中间飞到他后脖颈上，衣服跟着它。
    const hood = (turn: number, scale: number, width: number): Vec2 =>
      rotate({ x: (BACK.hood.x - BACK.anchor.x) * mirror * width * scale, y: (BACK.hood.y - BACK.anchor.y) * scale }, turn);
    const path = mix(this.from, add(root, hood(angle, size * ART_SCALE, 1)), t);
    path.y -= TURN_OVER.arc * 4 * t * (1 - t);
    const turned = angle * t;
    const scale = lerp(HELD.scale, size, t) * ART_SCALE;
    if (t < TURN_OVER.at) {
      return { sprite: CHAIR.sprite, anchor: HELD.anchor, at: path, angle: turned, scale, fx: lerp(1, TURN_OVER.edge, t / TURN_OVER.at) };
    }
    const width = lerp(TURN_OVER.edge, 1, clamp01((t - TURN_OVER.at) / (1 - TURN_OVER.at)));
    return { sprite: BACK.sprite, anchor: BACK.anchor, at: sub(path, hood(turned, scale, width)), angle: turned, scale, fx: mirror * width };
  }

  /** 搭在椅背上时怎么摆（`backTop`：椅背顶边正中；椅子怎么转、怎么仰由画转椅的那一套管）。 */
  onChair(backTop: Vec2): CoatPlacement {
    const left = 1 - this.drape.y;
    return {
      sprite: CHAIR.sprite,
      anchor: CHAIR.anchor,
      at: add(backTop, { x: this.slid.x * left, y: this.slid.y * left }),
      angle: 0.35 * left,
      scale: (1 - 0.12 * left) * ART_SCALE,
      fx: 1,
    };
  }
}

/** 一件摆好的外套占的范围。 */
export function coatBox(p: CoatPlacement): Box {
  const { x: w, y: h } = p.sprite === BACK.sprite ? BACK.size : CHAIR.size;
  const corner = (x: number, y: number): Vec2 => add(p.at, rotate({ x: (x - p.anchor.x) * p.scale * p.fx, y: (y - p.anchor.y) * p.scale }, p.angle));
  return boxOf([corner(0, 0), corner(w, 0), corner(w, h), corner(0, h)]);
}

// ---------------------------------------------------------------------------
// 便利贴
// ---------------------------------------------------------------------------

/** 十二款便利贴，按图集（night_notes.png，4 × 3）里的顺序。 */
export const NOTE_IDS = ["heart", "fixed", "sleep", "thumb", "coffee", "cat", "star", "nobug", "sun", "flower", "moon", "plus"] as const;
export type NoteId = (typeof NOTE_IDS)[number];
export const NOTE_SPRITE = "nightNotes";
/** 图集一格的边长（像素），和便利贴有多大（世界单位）。 */
const CELL = 150;
export const NOTE_SIZE = 9.4;
const NOTE_COLUMNS = 4;

const isNote = (id: unknown): id is NoteId => (NOTE_IDS as readonly unknown[]).includes(id);

/** 图集里的哪一格。 */
export function noteCell(id: NoteId): { x: number; y: number; size: number } {
  const i = NOTE_IDS.indexOf(id);
  return { x: 5 + (i % NOTE_COLUMNS) * 160, y: 5 + Math.floor(i / NOTE_COLUMNS) * 160, size: CELL };
}

/** 贴在额头上：正中在哪儿（母版静止坐标），歪着多少。 */
const FOREHEAD: Vec2 = { x: 13.5, y: -69.5 };
const STUCK_TILT = -0.14;

/**
 * 一张便利贴：从桌上那叠撕下来捏在手里 → 贴在睡着的他额头上 → 他醒来揭下来看 → 贴到显示器上（这时归 {@link NoteBoard} 管，道具就没了）。
 * 贴在头上时按头的变换摆，低头、歪头、直起身来都不会掉。上面的画总是正的，不跟着人左右翻。
 */
export class StickyNote extends Prop {
  /** 贴在谁头上；null = 在手里。 */
  stuckTo: CharacterMotor | null = null;
  /** 他看过了（半路被打断，接着去贴就行）。 */
  read = false;

  constructor(readonly note: NoteId) {
    const { x, y, size } = noteCell(note);
    super({
      id: `note-${note}`,
      sprite: NOTE_SPRITE,
      scale: NOTE_SIZE / CELL,
      // 捏着上沿（背面有胶的那一条）。
      grip: { x: x + size / 2, y: y + 16 },
      axis: 0,
      holdAim: 0,
      home: { x: 0, y: 0 },
      homeAngle: 0,
      points: { center: { x: x + size / 2, y: y + size / 2 } },
      extent: [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }],
    });
  }

  /** 贴到他额头上时，手（捏着上沿）该伸到哪儿；揭下来也是伸到这里。 */
  static brow(motor: CharacterMotor): Vec2 {
    const { head } = motor.geometry;
    const up = rotate({ x: 0, y: (16 / CELL - 0.5) * NOTE_SIZE }, head.angle + STUCK_TILT);
    return add(onHead(head, FOREHEAD), up);
  }

  /** 贴上去（手要先到 {@link brow}）。 */
  stick(motor: CharacterMotor): void {
    this.detach();
    this.grip = { ...this.spec.grip };
    this.stuckTo = motor;
  }

  /** 揭下来，捏在这只手里（手要先到 {@link brow}）。 */
  override attach(...args: Parameters<Prop["attach"]>): void {
    this.stuckTo = null;
    super.attach(...args);
  }

  override update(dt: number, hand: Vec2 | null, facing: number): void {
    const { stuckTo } = this;
    if (stuckTo) this.pin(StickyNote.brow(stuckTo), stuckTo.geometry.head.angle + STUCK_TILT);
    else super.update(dt, hand, facing);
    this.fx = 1;
  }
}

/** 写便利贴的笔（和甩他时掉出来的是同一支）：捏着靠笔尖的那头，笔尖朝着左手里的便利贴。 */
export class Pen extends Prop {
  constructor() {
    super({
      id: "pen",
      sprite: "officePenBlack",
      scale: 0.092,
      grip: { x: 42, y: 14 },
      axis: Math.PI,
      holdAim: 2.55,
      home: { x: 0, y: 0 },
      homeAngle: 0,
      points: { tip: { x: 2, y: 14 } },
      extent: [{ x: 0, y: 0 }, { x: 132, y: 0 }, { x: 132, y: 28 }, { x: 0, y: 28 }],
    });
  }
}

/** 显示器背板上贴便利贴的地方（正中，背对镜头时的世界坐标；歪多少）：第一格离他最近，其余顺着上沿往右、再沿右边往下。 */
export const NOTE_SLOTS: ReadonlyArray<{ readonly at: Vec2; readonly tilt: number }> = [
  { at: { x: 194.2, y: 110.6 }, tilt: -0.07 },
  { at: { x: 202.6, y: 110 }, tilt: 0.06 },
  { at: { x: 210.9, y: 110.2 }, tilt: -0.05 },
  { at: { x: 219.2, y: 109.4 }, tilt: 0.08 },
  { at: { x: 227.4, y: 109.8 }, tilt: -0.06 },
  { at: { x: 229.6, y: 118.9 }, tilt: 0.07 },
  { at: { x: 228.8, y: 127.8 }, tilt: -0.08 },
  { at: { x: 229.7, y: 136.4 }, tilt: 0.05 },
];

/**
 * 攒便利贴：每醒来发现一张，就贴在显示器背后的边上（镜头看得见的这一面），跨会话记着（app/office-form.ts）。
 * 显示器边上只贴得下最近的几张；收到过的全都算数。
 */
export class NoteBoard {
  /** 收到过的，按先后（最近的在最后），一款只记一次。 */
  private readonly found: NoteId[] = [];
  /** 离他最近的那一格空出来了，等着贴新的。 */
  private gap = false;
  /** 贴在他脑门上、他还没看见的那张。 */
  private unread: NoteId | null = null;
  /** 又多了一张（该存下来了）。 */
  onChange: (() => void) | null = null;

  constructor(private readonly rng: Rng) {}

  /** 收到过几款。 */
  get count(): number {
    return this.found.length;
  }

  /** 该存下来的，按先后：收到过的，加上还贴在他脑门上的那张——他没来得及看你就关了机，也不会丢。 */
  get kept(): readonly NoteId[] {
    const { unread } = this;
    return unread === null ? this.found : [...this.found.filter((id) => id !== unread), unread];
  }

  /** 现在贴在显示器上的：哪一款、在哪一格。 */
  get shown(): ReadonlyArray<{ id: NoteId; slot: number }> {
    const first = this.gap ? 1 : 0;
    const room = NOTE_SLOTS.length - first;
    return this.found.slice(-room).reverse().map((id, i) => ({ id, slot: i + first }));
  }

  /** 下一张画什么：先给没见过的；都见过了，就从眼下没贴在显示器上的里面挑。 */
  next(): NoteId {
    const fresh = NOTE_IDS.filter((id) => !this.found.includes(id));
    if (fresh.length > 0) return this.rng.pick(fresh);
    const up = new Set(this.shown.map(({ id }) => id));
    return this.rng.pick(NOTE_IDS.filter((id) => !up.has(id)));
  }

  /** 都往后挪一格，把离他最近的那一格空出来。显示器正好侧过来、谁也看不见的时候挪。 */
  makeRoom(): void {
    this.gap = true;
  }

  /** 同事给他留了一张，贴在他脑门上。 */
  leave(id: NoteId): void {
    this.unread = id;
    this.onChange?.();
  }

  /** 他看见了，贴到显示器上：贴在离他最近的那一格。 */
  stick(id: NoteId): void {
    const old = this.found.indexOf(id);
    if (old >= 0) this.found.splice(old, 1);
    this.found.push(id);
    this.gap = false;
    this.unread = null;
    this.onChange?.();
  }

  /** 接着上一次的（存下来的东西可能是坏的：不认识的、重复的都不要）。 */
  load(saved: unknown): void {
    if (!Array.isArray(saved)) return;
    this.found.length = 0;
    for (const id of saved) if (isNote(id) && !this.found.includes(id)) this.found.push(id);
  }
}
