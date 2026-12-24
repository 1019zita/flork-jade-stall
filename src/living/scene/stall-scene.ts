import { Dyn1, Dyn2 } from "../core/dynamics";
import { angleOf, distance, lerp, pointInPolygon, smoothstep, sub, wrapAngle, type Vec2 } from "../core/math";
import type { CharacterMotor, MotorEnvironment } from "../motion/motor";
import { ARMS, SIDES, type Side } from "../rig/flork-model";
import { spriteHit, type SpriteStore } from "../render/images";
import type { RecipeId, ResultId } from "../jade/catalog";
import { createStone, type JadeStone, type WindowVerdict } from "../jade/material";
import { JadePiece } from "../jade/piece";
import { Prop, type Box, type PropSpec, type ToolId } from "./props";
import type { ActorHit, FrontBlock, ScreenBounds, SpinRecovery, Stage, StageFrame, StageHit, StageHome, Viewer } from "./stage";

/**
 * 摊位场景布局（世界单位 = 母版 SVG 单位）。
 *
 * 旧方案里每个状态都要单独校准“角色站哪、桌子在哪、道具在哪”，坐标散落在几十个常量里；
 * 这里只有一份布局：角色、桌子、道具都在同一个世界坐标系里，动作只引用语义点（石头、手电、桌沿）。
 * 摊位是 Stage 接口（./stage.ts）的一个实现；通用模块只通过那个接口和它打交道。
 */
export const WORLD = { width: 292, height: 269 } as const;

export const TABLE = {
  sprite: "table" as const,
  centerX: 146,
  imageSize: { x: 1427, y: 747 },
  scale: 0.14,
  /** 贴图左上角的世界坐标。 */
  origin: { x: 146 - 713.5 * 0.14, y: 152.3 - 77 * 0.14 },
};

const tableY = (imageY: number): number => TABLE.origin.y + imageY * TABLE.scale;
const tableX = (imageX: number): number => TABLE.origin.x + imageX * TABLE.scale;
/** 角色脚底所在地面（桌子后方）。 */
const FLOOR_Y = tableY(77) + 64.3;

/**
 * 前排地面：桌腿、招牌着地的那条线。全屏时它贴着屏幕工作区的底边（任务栏上沿），
 * 被扔到摊位以外的地方，脚就落在这条线上。
 */
export const FRONT_FLOOR_Y = tableY(669);

/** 摊位在水平方向占的范围（招牌左缘 → 凳子右缘，含站在两头的角色）：全屏时据此把摊位摆到屏幕上。 */
export const STALL_SPAN = { x0: 22, x1: 292 } as const;

/** 摊位后排与前排地面之间的过渡坡宽度：从屏幕地面走回摊位就是沿这段坡“走进”桌子后面。 */
export const RAMP = 24;

/** 没有全屏时（旧的摊位小窗）角色和特效所在的范围：地面是前排地面。 */
const STALL_WINDOW: ScreenBounds = { left: 0, right: WORLD.width, top: 0, floor: FRONT_FLOOR_Y };

export const LAYOUT = {
  /** 桌面后沿（不透明区域的最高处）：它之上的东西不会被桌子挡住。 */
  backEdgeY: tableY(77),
  /** 桌面前沿。 */
  frontEdgeY: tableY(268),
  /** 桌布覆盖的水平范围。 */
  spanX: [tableX(150), tableX(1278)] as const,
  /** 桌面（透视四边形）。 */
  tabletop: [
    { x: tableX(330), y: tableY(88) },
    { x: tableX(1120), y: tableY(88) },
    { x: tableX(1185), y: tableY(268) },
    { x: tableX(255), y: tableY(268) },
  ] as const,
  /** 角色脚底所在地面（桌子后方）。 */
  floorY: FLOOR_Y,
  homeX: 120,
  minX: 45,
  maxX: 262,
  /**
   * 桌子后面右端的小板凳（老板坐着等客）。贴图 small_stool.png（696×535）：
   * `base` 前腿着地处、`seat` 凳面中心（坐下时身体底边中点落在这里），均为图像像素。
   * 凳子一半露在桌布外面：坐着时能看见凳子和悬空的腿。
   */
  stool: { at: { x: 249, y: FLOOR_Y }, scale: 0.1, base: { x: 355, y: 468 }, seat: { x: 348, y: 144 } },
  /** A 字招牌立在桌子左前方的地上。 */
  sign: { at: { x: 44, y: tableY(667) }, scale: 0.09, base: { x: 205, y: 318 } },
  /** 原石放在桌上的位置（底部中心）：前排右侧。 */
  stoneHome: { x: 190, y: 177 },
  /** 切石机放在桌上时底座中心的位置：前排中间（工作区）。 */
  cutterBase: { x: 150, y: 178.5 },
  /** 切开后两半的摆放位置（前排）：[另一半, 主件（接着在这里加工）]。 */
  partSlots: [
    { x: 197, y: 177.5 },
    { x: 172, y: 177.5 },
  ],
  /** 托盘展示位（左端握点）：前排左侧。 */
  trayShow: { x: 86, y: 178 },
  /** 桌下货架（手要伸到桌布后面）。 */
  shelfY: 184,
} as const;

/** 摊位在屏幕上怎么摆：前排地面贴着任务栏上沿；屏幕太矮时按 190 个单位高缩小。 */
const STALL_FRAME: StageFrame = { x0: STALL_SPAN.x0, x1: STALL_SPAN.x1, floor: FRONT_FLOOR_Y, fitHeight: 190, headroom: LAYOUT.backEdgeY - 80 };

/** 老板的家：桌子后面那一排，面朝桌子左边站着。 */
const STALL_HOME: StageHome = { x: LAYOUT.homeX, floorY: LAYOUT.floorY, facing: -1, minX: LAYOUT.minX, maxX: LAYOUT.maxX };

/** 桌子连同两头的坡挡住的前排：落在桌前要先绕到离自己近的桌角。 */
const STALL_FRONT_BLOCK: FrontBlock = { left: LAYOUT.minX - RAMP, right: LAYOUT.maxX + RAMP, mid: TABLE.centerX };

/**
 * 来访的人的活动范围比屏幕宽出这么多：从屏幕外走进来、再走出去（身体半宽不到 30）。
 */
const OFFSTAGE = 60;

/** 交货时买主和老板隔多远（世界单位）、东西递到哪：老板伸手 39 个单位，略低于肩；买主伸手接，约在肩高。 */
const DEAL_GAP = 80;
const HANDOFF_REACH = 39;
const HANDOFF_Y = 168;

/**
 * 一笔买卖：买主走到摊位的一头，老板从托盘上拿起成品，走过去递给他。
 * 两边各演各的（买主由导演安排，老板由大脑接戏），只靠这里的状态对暗号；谁被打断都卡不住对方。
 */
export interface Deal {
  /** 卖的是哪件成品（摆在托盘上的那件）。 */
  readonly piece: JadePiece;
  /** 买主的身体（老板看着他、等他站定）。 */
  readonly buyer: CharacterMotor;
  /** 在摊位哪一头交货：-1 左头，1 右头（买主从屏幕这一边走来）。 */
  readonly end: -1 | 1;
  /** 买主走到哪一步：在路上 → 站定等着 → 接过去了 → 走了（没买成也是走了）。 */
  phase: "coming" | "waiting" | "taken" | "gone";
  /** 老板正在招呼（递货的那段戏在演）。 */
  serving: boolean;
  /** 老板把东西递出来了：手伸到交货点、停稳了，买主可以接。 */
  offered: boolean;
}

/** 交货时各站哪：老板站在桌子后面那一头，买主站在那一头外面的屏幕地面上，东西从桌角外的半空递过去。 */
export function dealSpots(end: -1 | 1): { counterX: number; buyerX: number; handoff: Vec2 } {
  const counterX = end < 0 ? LAYOUT.minX : LAYOUT.maxX;
  return { counterX, buyerX: counterX + end * DEAL_GAP, handoff: { x: counterX + end * HANDOFF_REACH, y: HANDOFF_Y } };
}

/** 当前这块料走到了哪一步（营业循环据此决定下一步做什么）。 */
export type WorkStage = "raw" | "inspected" | "windowed" | "cut" | "shown";

export interface WorkState {
  stage: WorkStage;
  /** 看石之后老板心里的把握（-1…1，来自皮壳与透光，会看走眼）。 */
  hunch: number;
  /** 擦过的窗看到了什么。 */
  windows: WindowVerdict[];
  recipe: RecipeId | null;
  /** 加工做到第几道工序（被打断后从这里接着做）。 */
  stageIndex: number;
  /** 切面上的取料中心（切面归一化坐标）。 */
  carve: Vec2 | null;
  /** 成品坯（取料之后）。 */
  product: JadePiece | null;
  /** 展示完成的时间（秒，场景时钟）。 */
  shownAt: number;
  /** 成品卖掉了（到了买主手里）：不用再等，收摊换下一块。 */
  sold: boolean;
  /** 正在谈的这笔买卖（买主在路上或站在摊位前）：这时候不收摊。 */
  deal: Deal | null;
}

const freshWork = (): WorkState => ({ stage: "raw", hunch: 0, windows: [], recipe: null, stageIndex: 0, carve: null, product: null, shownAt: 0, sold: false, deal: null });

/** 切石机贴图（435×287）的语义点。 */
/** 握点在护罩顶上（像提工具箱一样提起来）；底座中心着桌。 */
const CUTTER = { scale: 0.1, handle: { x: 255, y: 38 }, base: { x: 240, y: 250 } } as const;
const cutterRest = (base: Vec2): Vec2 => ({
  x: base.x + (CUTTER.handle.x - CUTTER.base.x) * CUTTER.scale,
  y: base.y + (CUTTER.handle.y - CUTTER.base.y) * CUTTER.scale,
});

export const PROP_SPECS: Record<ToolId, PropSpec> = {
  flashlight: {
    id: "flashlight",
    sprite: "flashlight",
    scale: 0.11,
    grip: { x: 140, y: 106 },
    axis: Math.atan2(-19, 120),
    home: { x: 168, y: 160.5 },
    homeAngle: -Math.atan2(-19, 120),
    holdAim: -0.35,
    points: { lens: { x: 300, y: 84 } },
  },
  magnifier: {
    id: "magnifier",
    sprite: "magnifier",
    scale: 0.095,
    grip: { x: 68, y: 232 },
    axis: Math.atan2(115 - 232, 148 - 68),
    home: { x: 106, y: 161.5 },
    homeAngle: 0.8,
    holdAim: -1.1,
    points: { lens: { x: 148, y: 115 } },
    lensRadius: 70,
  },
  cutter: {
    id: "cutter",
    sprite: "cutter",
    scale: CUTTER.scale,
    grip: CUTTER.handle,
    axis: 0,
    home: cutterRest({ x: 150, y: LAYOUT.shelfY + 17 }),
    homeAngle: 0,
    holdAim: 0,
    stowed: true,
    // handle2：电机箱左侧（另一只手托着的地方）；seat：托槽底（石头底部落在这里，切线对准锯片）。
    points: { handle2: { x: 62, y: 135 }, blade: { x: 255, y: 140 }, seat: { x: 255, y: 234 }, base: CUTTER.base },
    // 贴图不透明范围（握点在护罩顶上，机身在握点下方约 22 个单位）。
    extent: [
      { x: 46, y: 32 },
      { x: 388, y: 32 },
      { x: 388, y: 255 },
      { x: 46, y: 255 },
    ],
  },
  marker: {
    id: "marker",
    sprite: "marker",
    scale: 0.058,
    grip: { x: 130, y: 85 },
    axis: Math.atan2(160 - 85, 8 - 130),
    home: { x: 128, y: 160 },
    homeAngle: Math.PI - Math.atan2(160 - 85, 8 - 130) + 0.12,
    holdAim: 1.25,
    points: { tip: { x: 8, y: 160 } },
  },
  spray: {
    id: "spray",
    sprite: "spray",
    scale: 0.062,
    grip: { x: 95, y: 118 },
    // 绿色喷嘴在贴图右上方，出水方向沿水平方向，和握点到喷嘴的连线不同。
    axis: 0,
    home: { x: 205 + (95 - 99) * 0.062, y: 161 + (118 - 280) * 0.062 },
    homeAngle: 0,
    holdAim: 0,
    points: { nozzle: { x: 178, y: 54 }, base: { x: 99, y: 280 } },
  },
  grinder: {
    id: "grinder",
    scale: 1,
    grip: { x: 0, y: 0 },
    axis: 0,
    home: { x: 143, y: 159.5 },
    homeAngle: Math.PI - 0.08,
    holdAim: 0.9,
    points: { tip: { x: 6.9, y: 0 } },
  },
  tray: {
    id: "tray",
    scale: 1,
    grip: { x: 0, y: 0 },
    axis: 0,
    home: { x: 102, y: LAYOUT.shelfY },
    homeAngle: 0,
    holdAim: 0,
    stowed: true,
    points: { handle2: { x: 28, y: -0.5 }, seat: { x: 14, y: -3 } },
    extent: [
      { x: -0.2, y: -5.2 },
      { x: 28.2, y: -5.2 },
      { x: 28.2, y: 1.6 },
      { x: -0.2, y: 1.6 },
    ],
  },
};

/** 切石机放到桌上时握点的静止位置。 */
export const CUTTER_ON_TABLE = cutterRest(LAYOUT.cutterBase);

const BEAM_LENGTH = 44;
const BEAM_HALF_ANGLE = 0.3;

export interface Beam {
  origin: Vec2;
  angle: number;
  length: number;
  halfAngle: number;
}

/** 赌石摊（A 形态）的场景：桌子、凳子、招牌、工具、玉料工件，以及营业进度。 */
export class StallScene implements Stage {
  readonly frame = STALL_FRAME;
  readonly home = STALL_HOME;
  readonly frontBlock = STALL_FRONT_BLOCK;
  readonly props: Record<ToolId, Prop>;
  /** 桌上（和手里）的玉料工件。 */
  readonly pieces: JadePiece[] = [];
  /** 当前正在处理的主工件（原石、选中的半块或成品）。 */
  stone: JadePiece | null = null;
  /** 每只手当前画在桌子前（true）还是桌子后（false）。 */
  readonly handOver: Record<Side, boolean> = { L: false, R: false };
  /** 戴着手套（清扫台面）。 */
  readonly gloved: Record<Side, boolean> = { L: false, R: false };
  sprites: SpriteStore | null = null;
  work: WorkState = freshWork();
  /** 调试：之后进的原石固定走某个结果分支。 */
  forced: ResultId | null = null;
  /** 控制台指定的配方（只对允许它的结果分支生效）；null 表示按权重随缘。 */
  forcedRecipe: RecipeId | null = null;
  /** 场景时钟（秒）。 */
  time = 0;
  private readonly shakeOffset = new Dyn2({ f: 5.4, z: 0.22, r: 0 }, { x: 0, y: 0 });
  private readonly shakeTilt = new Dyn1({ f: 4.4, z: 0.26, r: 0 }, 0);
  private stoneCount = 0;

  constructor(private readonly seed = 1) {
    this.props = {
      flashlight: new Prop(PROP_SPECS.flashlight),
      magnifier: new Prop(PROP_SPECS.magnifier),
      cutter: new Prop(PROP_SPECS.cutter),
      marker: new Prop(PROP_SPECS.marker),
      spray: new Prop(PROP_SPECS.spray),
      grinder: new Prop(PROP_SPECS.grinder),
      tray: new Prop(PROP_SPECS.tray),
    };
    this.newStone(LAYOUT.stoneHome);
  }

  attachSprites(store: SpriteStore): void {
    this.sprites = store;
    for (const prop of Object.values(this.props)) prop.sprite = prop.spec.sprite ? store.get(prop.spec.sprite) : null;
  }

  /** 工具与工件（绘制、更新、点击都遍历它）。 */
  allProps(): Prop[] {
    return [...Object.values(this.props), ...this.pieces.filter((p) => !p.gone)];
  }

  /**
   * 进一块新原石：一次抽样定终身（同一 seed 序列可复现）。`forced` 用于调试固定分支。
   */
  newStone(at: Vec2, forced?: ResultId): JadePiece {
    this.stoneCount += 1;
    const stone = createStone(Math.imul(this.seed, 7919) + this.stoneCount * 104729, forced ?? this.forced ?? undefined);
    const piece = JadePiece.raw(stone, at);
    this.pieces.push(piece);
    this.stone = piece;
    this.work = freshWork();
    return piece;
  }

  addPiece(piece: JadePiece): void {
    this.pieces.push(piece);
  }

  removePiece(piece: JadePiece): void {
    piece.gone = true;
    const i = this.pieces.indexOf(piece);
    if (i >= 0) this.pieces.splice(i, 1);
    if (this.stone === piece) this.stone = null;
  }

  /** 清掉当前这块料留下的所有工件（成品售出/收起后）。 */
  clearPieces(): void {
    for (const p of [...this.pieces]) this.removePiece(p);
  }

  /** 买主拿着成品走出了画面：成品从摊位上拿走。工具不会被带走，万一被拿走了就放回原位。 */
  carriedOff(prop: Prop): void {
    prop.detach();
    if (prop instanceof JadePiece) {
      this.removePiece(prop);
      return;
    }
    prop.stowed = prop.spec.stowed ?? false;
    prop.teleport(prop.spec.home, prop.spec.homeAngle);
  }

  /** 动作收尾：工件不再被挤压、打磨、切割，摘掉手套。 */
  resetAfterAction(): void {
    for (const piece of this.pieces) {
      piece.squeeze = 1;
      piece.grinding = null;
      piece.cutting = null;
    }
    this.gloved.L = false;
    this.gloved.R = false;
  }

  /** 举在头顶的料：气泡要让开它。 */
  bubbleObstacle(): Box | undefined {
    return this.stone?.held ? this.stone.worldBox() : undefined;
  }

  /** 彩蛋巨石和甩出来的石子都用手头这块原石的料。 */
  boulderSource(): JadeStone | undefined {
    return this.stone?.stone;
  }

  /** 全屏时的屏幕范围（世界坐标）；null = 只有摊位那么大的旧窗口。 */
  screen: ScreenBounds | null = null;
  spinRecovery: SpinRecovery | null = null;
  readonly viewer: Viewer = { cursor: null, idle: 0 };

  bounds(): ScreenBounds {
    return this.screen ?? STALL_WINDOW;
  }

  /**
   * x 处的地面：摊位范围内是桌子后排；摊位以外是屏幕地面（前排），两者之间是一段平滑的坡。
   */
  floorAt(x: number): number {
    const s = this.screen;
    if (!s || s.floor <= LAYOUT.floorY) return LAYOUT.floorY;
    const outside = Math.max(0, LAYOUT.minX - x, x - LAYOUT.maxX);
    const floor = lerp(LAYOUT.floorY, s.floor, smoothstep(0, RAMP, outside));
    return this.spinRecovery ? lerp(s.floor, floor, this.spinRecovery.back ?? 0) : floor;
  }

  /** 人在摊位上（桌子后面那一排），而不是被扔到了屏幕别处。 */
  atHome(x: number): boolean {
    return x >= LAYOUT.minX - 1 && x <= LAYOUT.maxX + 1;
  }

  /** 拖摊位时，站在桌子后面的他跟着摊位走；被扔到屏幕别处、在半空、被震飞了就留在屏幕原地。 */
  carriesHost(motor: CharacterMotor): boolean {
    return !this.spinRecovery && motor.mode === "ground" && this.atHome(motor.root.x);
  }

  /** 摊位两头都有坡：从近的那头沿坡走进桌子后面。 */
  homeRoute(x: number): readonly number[] {
    return [x < LAYOUT.minX ? LAYOUT.minX + 14 : LAYOUT.maxX - 14];
  }

  /**
   * 角色运动层需要知道的环境：地面、活动范围、手如何绕过桌沿。
   * 返回的是活的视图：全屏时窗口尺寸、摊位位置一变，活动范围立刻跟着变。
   */
  environment(): MotorEnvironment {
    const scene = this;
    return {
      floorY: LAYOUT.floorY,
      get minX() {
        return scene.screen ? scene.screen.left + 16 : LAYOUT.minX;
      },
      get maxX() {
        return scene.screen ? scene.screen.right - 16 : LAYOUT.maxX;
      },
      get edges() {
        const s = scene.screen;
        return s ? { left: s.left, right: s.right, top: s.top } : undefined;
      },
      // 全屏有整块屏幕可以飞：抛出速度上限放宽（撞到屏幕边会弹回来）。
      get maxThrow() {
        return scene.screen ? 980 : undefined;
      },
      floorAt: (x) => scene.floorAt(x),
      routeHand: (side, goal, motor) => this.routeHand(side, goal, motor),
    };
  }

  /**
   * 来访的人走在屏幕地面（前排）上，活动范围比屏幕宽出一截（从屏幕外进出）；
   * 不进桌子后面，手也不用绕桌沿（交货在桌角外面）。
   */
  visitorEnvironment(): MotorEnvironment {
    const scene = this;
    return {
      floorY: FRONT_FLOOR_Y,
      get minX() {
        return scene.bounds().left - OFFSTAGE;
      },
      get maxX() {
        return scene.bounds().right + OFFSTAGE;
      },
      // 被拎起来扔出去：在屏幕里弹，和主角一样。
      get edges() {
        const s = scene.screen;
        return s ? { left: s.left, right: s.right, top: s.top } : undefined;
      },
      get maxThrow() {
        return scene.screen ? 980 : undefined;
      },
    };
  }

  inTableSpan(x: number): boolean {
    return x > LAYOUT.spanX[0] && x < LAYOUT.spanX[1];
  }

  onTabletop(p: Vec2): boolean {
    return pointInPolygon(p, LAYOUT.tabletop);
  }

  /** 这只手的目标是否要求手在桌子前面（伸向桌面或拿着东西在胸前）。 */
  private wantsOver(side: Side, goal: Vec2, motor: CharacterMotor): boolean {
    if (motor.mode !== "ground") return false;
    const g = motor.handGoal(side);
    if (g.kind === "auto") return false;
    // 动作声明了深度（伸到桌下货架 / 拿到桌面上）：按声明。
    if (g.layer) return g.layer === "over";
    // 目标在桌面以下：那是桌下货架，手要伸到桌布后面。
    if (goal.y > LAYOUT.frontEdgeY + 2) return false;
    return this.inTableSpan(goal.x) && goal.y > LAYOUT.backEdgeY - 40;
  }

  /** 这只手连同手里拿着的东西在世界里占的范围。 */
  heldBox(side: Side, motor: CharacterMotor): Box {
    const end = motor.handEnd(side);
    const box = { x0: end.x - 2, y0: end.y - 2, x1: end.x + 2, y1: end.y + 2 };
    for (const prop of this.allProps()) {
      if (!prop.heldBy(motor, side)) continue;
      const b = prop.worldBox();
      box.x0 = Math.min(box.x0, b.x0);
      box.y0 = Math.min(box.y0, b.y0);
      box.x1 = Math.max(box.x1, b.x1);
      box.y1 = Math.max(box.y1, b.y1);
    }
    return box;
  }

  /**
   * 手（连同手里的东西）是否已经整个越过桌沿：在桌沿上方，或者根本不在桌子左右范围内。
   * 只有这时换层才看不出来——否则机器下半截会在桌布前后“跳层”。
   */
  private clearOfTable(box: Box): boolean {
    if (box.y1 < LAYOUT.backEdgeY - 1) return true;
    return box.x1 <= LAYOUT.spanX[0] || box.x0 >= LAYOUT.spanX[1];
  }

  /**
   * 手部路径：如果手要从桌子后面换到桌子前面（或反过来），必须先抬过桌沿。
   * 这是“空间逻辑”的显式规则——旧方案里手穿过桌面的错误在这里不可能发生。
   */
  routeHand(side: Side, goal: Vec2, motor: CharacterMotor): Vec2 {
    const end = motor.handEnd(side);
    const want = this.wantsOver(side, goal, motor);
    if (want === this.handOver[side]) return goal;
    const box = this.heldBox(side, motor);
    if (!this.clearOfTable({ ...box, y1: box.y1 + 2 })) {
      // 路径点取在桌沿上方、肩部前方约 0.6 臂长处：既越过桌沿，又保证手臂舒展可达（不会缩成一团）。
      // 手里拿着东西时再抬高它垂在手下面的那一截：整件东西都越过桌沿才换层。
      const shoulder = motor.geometry.shoulders[side];
      const hang = Math.max(0, box.y1 - end.y);
      const y = Math.min(LAYOUT.backEdgeY - 9, shoulder.y + 4) - hang;
      const reach = ARMS[side].length * motor.scale * 0.62;
      const dx = Math.sqrt(Math.max(0, reach * reach - (y - shoulder.y) ** 2));
      const forward = Math.sign(goal.x - shoulder.x) || motor.mirror;
      return { x: shoulder.x + forward * Math.max(dx, 15 * motor.scale), y };
    }
    return goal;
  }

  get shake(): Vec2 {
    // 桌脚接触的是屏幕底边。回弹向上，倾斜时再抬高整桌以保住较低的一只脚。
    const { x, y } = this.shakeOffset.value;
    const halfSpan = (LAYOUT.spanX[1] - LAYOUT.spanX[0]) / 2;
    return { x, y: -Math.abs(y) - halfSpan * Math.abs(Math.sin(this.shakeAngle)) };
  }

  get shakeAngle(): number {
    return this.shakeTilt.y;
  }

  get isShaking(): boolean {
    const p = this.shakeOffset.value;
    const v = this.shakeOffset.velocity;
    return (
      Math.hypot(p.x, p.y) > 0.02 ||
      Math.hypot(v.x, v.y) > 0.1 ||
      Math.abs(this.shakeTilt.y) > 0.001 ||
      Math.abs(this.shakeTilt.v) > 0.01
    );
  }

  /** 朝远离落点的方向摇晃。重物跃起较低，轻工具滞空更久。 */
  jolt(impactX: number, strength = 1): void {
    const sign = impactX < TABLE.centerX ? 1 : -1;
    this.shakeOffset.kick({ x: sign * 310 * strength, y: -265 * strength });
    this.shakeTilt.kick(sign * 2.05 * strength);
    for (const prop of this.allProps()) {
      if (!prop.resting || prop.stowed || (prop instanceof JadePiece && prop.seated)) continue;
      const weight = prop === this.props.cutter ? 0.48 : prop instanceof JadePiece ? 0.78 : 1;
      const direction = prop.pos.x < impactX ? -1 : 1;
      const wave = Math.sin(prop.pos.x * 0.27);
      const kick = weight * strength;
      prop.jolt({ x: direction * 120 * kick, y: -(206 + wave * 24) * kick }, (direction * 6 + wave * 10) * kick);
    }
  }

  update(dt: number, motor: CharacterMotor): void {
    this.time += dt;
    this.shakeOffset.step(dt, { x: 0, y: 0 });
    this.shakeTilt.step(dt, 0);
    if (!this.isShaking) {
      this.shakeOffset.reset({ x: 0, y: 0 });
      this.shakeTilt.reset(0);
    }
    for (const side of SIDES) {
      const want = this.wantsOver(side, motor.handTarget(side), motor);
      if (want === this.handOver[side]) continue;
      // 只在手连同手里的东西整个高过桌沿（或不在桌子范围内）时切换层级：切换瞬间没有任何重叠，所以不会“跳层”。
      if (motor.mode !== "ground" || this.clearOfTable(this.heldBox(side, motor))) this.handOver[side] = want;
    }
    const facing = motor.channel("facing");
    // 先动自己放着的和拿在手里的（拿着的东西跟着那个人的那只手：老板或来买东西的人）……
    const riders: JadePiece[] = [];
    for (const prop of this.allProps()) {
      if (prop instanceof JadePiece && prop.seated && !prop.held) {
        riders.push(prop);
        continue;
      }
      const h = prop.holder;
      prop.update(dt, h ? h.motor.handEnd(h.side) : null, h && h.motor !== motor ? h.motor.channel("facing") : facing);
    }
    // ……再动放在它们上面的（托盘上的成品、托槽里的原石、还嵌在料里的成品）：底下那件这一步动完了，上面的才原样跟上，
    // 所以托盘举得再快成品也不落后。一层层往上：底下那件自己也坐在别的东西上时，等它先动。
    const waiting = new Set<Prop>(riders);
    while (waiting.size > 0) {
      let moved = false;
      for (const piece of riders) {
        if (!waiting.has(piece) || waiting.has(piece.seated!.on)) continue;
        piece.ride(dt);
        waiting.delete(piece);
        moved = true;
      }
      // 互相坐着（不该出现）：照常各自跟着，不卡住。
      if (!moved) {
        for (const piece of riders) if (waiting.has(piece)) piece.ride(dt);
        break;
      }
    }
    // 手电照到玉料：透光（翡翠行的“打灯看种水”）。
    const beam = this.beam();
    for (const piece of this.pieces) {
      let lit = piece.backlit;
      if (beam && !lit) {
        const center = piece.point("center");
        const d = distance(center, beam.origin);
        const off = Math.abs(wrapAngle(angleOf(sub(center, beam.origin)) - beam.angle));
        lit = d < beam.length && off < beam.halfAngle * 1.2;
      }
      piece.glowTarget = lit ? 1 : 0;
    }
  }

  beam(): Beam | null {
    const light = this.props.flashlight;
    if (!light.on) return null;
    return { origin: light.point("lens"), angle: light.forwardAngle(), length: BEAM_LENGTH, halfAngle: BEAM_HALF_ANGLE };
  }

  /** 桌子是否被点中（alpha 命中；没有贴图时用包围盒）。 */
  hitTable(p: Vec2, pad: number): boolean {
    const sprite = this.sprites?.get(TABLE.sprite) ?? null;
    const ix = (p.x - TABLE.origin.x) / TABLE.scale;
    const iy = (p.y - TABLE.origin.y) / TABLE.scale;
    if (sprite) return spriteHit(sprite, ix, iy, pad / TABLE.scale);
    return ix > 145 && ix < 1281 && iy > 77 && iy < 669;
  }

  /** 被点中的道具或工件（收在桌下的不算；来访的人手里的也不算：他们不参与点击）。 */
  hitProp(p: Vec2, pad: number, actor: ActorHit): Prop | null {
    for (const prop of this.allProps()) {
      if (prop.stowed || prop.gone) continue;
      if (prop.holder && !actor.holds(prop)) continue;
      if (prop instanceof JadePiece) {
        if (prop.hit(p, pad)) return prop;
        continue;
      }
      const local = prop.toImage(p);
      if (prop.sprite) {
        if (spriteHit(prop.sprite, local.x, local.y, pad / prop.spec.scale)) return prop;
      } else if (distance(p, prop.pos) < 6 + pad) {
        return prop;
      }
    }
    return null;
  }

  /** 凳面中心的世界坐标：坐下时身体底边中点（root）落在这里。 */
  seat(): Vec2 {
    const s = LAYOUT.stool;
    return { x: s.at.x + (s.seat.x - s.base.x) * s.scale, y: s.at.y + (s.seat.y - s.base.y) * s.scale };
  }

  hitStool(p: Vec2, pad: number): boolean {
    const sprite = this.sprites?.get("stool") ?? null;
    if (!sprite) return false;
    const s = LAYOUT.stool;
    return spriteHit(sprite, (p.x - s.at.x) / s.scale + s.base.x, (p.y - s.at.y) / s.scale + s.base.y, pad / s.scale);
  }

  hitSign(p: Vec2, pad: number): boolean {
    const sprite = this.sprites?.get("sign") ?? null;
    if (!sprite) return false;
    const s = LAYOUT.sign;
    return spriteHit(sprite, (p.x - s.at.x) / s.scale + s.base.x, (p.y - s.at.y) / s.scale + s.base.y, pad / s.scale);
  }

  /** 摊位前的小招牌是控制台的隐藏入口。 */
  hitPanelEntry(p: Vec2): boolean {
    return this.hitSign(p, 0);
  }

  /**
   * 按画的顺序从前往后：震飞恢复时角色在最前；伸到桌面上的手；桌上的东西、桌子、招牌；角色；身后的凳子。
   * 点中场景（桌子、招牌、凳子、桌上的东西）可以按住左右拖动整个摊位。
   */
  pick(p: Vec2, pad: number, actor: ActorHit): StageHit {
    if (this.spinRecovery && actor.body(p, pad)) return "actor";
    for (const side of SIDES) {
      if (this.handOver[side] && actor.arm(side, p, pad)) return "actor";
    }
    if (this.hitProp(p, pad, actor) || this.hitTable(p, pad) || this.hitSign(p, pad)) return "stage";
    if (actor.body(p, pad)) return "actor";
    if (this.hitStool(p, pad)) return "stage";
    return "none";
  }
}
