import { Dyn1, Dyn2, SPRING } from "../core/dynamics";
import { approach, clamp, distanceToSegment, lerp, pointInPolygon, smoothstep, type Vec2 } from "../core/math";
import { Rng } from "../core/random";
import type { JadeStone } from "../jade/material";
import type { CharacterMotor, MotorEnvironment } from "../motion/motor";
import type { SpriteStore } from "../render/images";
import { chairArtPoint, hitArt, OFFICE_ART, unturnedChairPoint, type OfficeArtKey } from "../render/office-art";
import { spriteHit } from "../render/images";
import { GROUND_OFFSET, SIDES, type Side } from "../rig/flork-model";
import { CodeScreen, DeskKeyboard, DeskMonitor } from "./desk-gear";
import { Glasses, Mug } from "./desk-items";
import type { Files } from "./guest-props";
import { ArmHoodie, NoteBoard, StickyNote, type Hoodie } from "./night-kit";
import {
  CHAIR_HOME,
  chairBase,
  chairGeometry,
  deskTopYAtFloor,
  DESK,
  OFFICE_CAMERA,
  OFFICE_SET,
  pj,
  ROLL_ACROSS,
  rolledChair,
  seatPoint,
  SIT_ACROSS,
  type ChairPose,
  type Solid,
} from "./office-set";
import { OFFICE_CURSOR, type GrabbedCursor } from "./office-supplies";
import { OfficeWork } from "./office-work";
import { boxOf, type Box, type Prop } from "./props";
import type { ActorHit, FrontBlock, ScreenBounds, SpinRecovery, Stage, StageFrame, StageHit, StageHome, Viewer } from "./stage";
import { TypingPops } from "./typing-pops";

/**
 * 工位（B 形态）的场景：主角坐在桌子左侧的转椅上，面朝桌子和显示器。布景的几何见 ./office-set.ts。
 *
 * 地面分两排：
 * - 家那一排：转椅所在的纵深（屏幕上一条水平线），主角在这里坐、站、走几步；
 * - 前排：屏幕地面（任务栏上沿），在整套布景前面。
 * 家那一排往右一直通到桌子后面。两排在两头各用一段坡连着：左边在转椅外面，右边在桌子外面；
 * 从桌子前面回家要先走到近的那头再上坡，从右边那头上来的就从桌子后面走到转椅（{@link homeRoute}）。
 * 工位贴着屏幕右边时右头没有地方走，都从左头绕（{@link rightOpen}）。
 * 同一个 x 上两排都可能有人站（桌子前面和后面、转椅前面），所以地面不只看 x，还看主角在哪一排（{@link floorAt}）。
 *
 * 遮挡（{@link hostLayer}）：主角是立在地上的一张“立牌”，按他在哪儿分三种：
 * - 坐在转椅上（连同跳上去的那一下）：桌面（连同桌上的东西）在他那个纵深上切成两半，画在分界线（{@link splitY}）
 *   以下的部分比他近，挡住他的下半身；以上的部分比他远，被他挡住（以后凑近显示器、趴在桌上都靠这个）；
 * - 站在、走在家那一排（被拎着、扔着时在桌子两边的半空也算）：整套桌子那一层（桌子、显示器、桌上的东西）都在他前面——
 *   从桌子后面走过去时整个被桌子挡住，不能半个身子露在桌面上；
 * - 在前排、在桌子前面的半空：整套布景都在他身后。
 */

/** 家那一排地面的屏幕 y：坐着时座面正下方的地面。 */
const SEAT_3D = seatPoint(CHAIR_HOME);
const HOME_FLOOR_Y = pj(SEAT_3D.x, 0, SEAT_3D.z).y;
export const OFFICE_HOME_FLOOR_Y = HOME_FLOOR_Y;
const SEAT_X = OFFICE_CAMERA.project(SEAT_3D).x;
const SEAT_Y = OFFICE_CAMERA.project(SEAT_3D).y;
/** 转椅滑了 `roll`、转到 `turn`（1 朝着桌子，-1 背对着桌子）之后，坐着的人身体底边中点在屏幕上哪儿。 */
const seatAt = (roll: number, turn = 1): Vec2 => {
  const p = OFFICE_CAMERA.project(seatPoint(rolledChair(roll)));
  return { x: p.x + SIT_ACROSS * (turn - 1), y: p.y };
};

/** 坐下以后他转过来朝着桌子到这个程度（面朝通道），椅子才算跟着他：跳上来的那一下他还朝着别处，不带着椅子转。 */
const FACED_DESK = 0.9;
/** 他往后靠过这么多（弧度），背才推得动靠背；靠背跟着他的背倒，手感硬一点。 */
const BACK_SLACK = 0.03;
const RECLINE_SPRING = { f: 4.5, z: 0.9, r: 0 };

/** 桌子左前角的屏幕 x：从这里到桌子右边（{@link BACK_MAX_X}）落下来的人落在桌子前面（前排），不会落进桌子里。 */
const DESK_CORNER_X = pj(0, 0, 0).x;
/** 桌面最右边的屏幕 x。 */
const DESK_RIGHT_X = Math.max(...OFFICE_SET.desk.top.map((p) => p.x));

/**
 * 前排地面：桌子离镜头最近的那只脚往下一截，就是屏幕地面（任务栏上沿）。
 * 镜头几乎平视，地面压得很扁：这一截只要让前排的人脚底明显低过桌脚（连同桌子的描边和影子）就够了。
 */
export const OFFICE_FRONT_FLOOR_Y = pj(DESK.w, 0, 0).y + 4;

/** 家的范围：转椅两边。右端再往右站，身体前沿就碰到桌子侧边了。 */
const HOME_MIN_X = 100;
const HOME_MAX_X = SEAT_X + 1;
/** 平时站的位置（转椅左边一点）：从这里走两步跳上椅子。 */
const HOME_X = 120;
/** 两头那段坡的宽度：从家那一排下到屏幕地面（坡度和摊位两头的坡差不多）。 */
export const OFFICE_RAMP = 40;
/** 家那一排往右通到桌子后面，到这里身体从桌子右边整个露出来（身体前沿离根点不到 32）；再往右是右边那段坡。 */
export const BACK_MAX_X = DESK_RIGHT_X + 32;
/** 两头的坡脚：从这里往外就是屏幕地面，两排一样高。 */
const LEFT_FOOT_X = HOME_MIN_X - OFFICE_RAMP;
const RIGHT_FOOT_X = BACK_MAX_X + OFFICE_RAMP;
/** 绕过坡脚时多走这么一点，站到两排一样高的地方再换排。 */
const FOOT_CLEARANCE = 4;
/** 活动范围离屏幕边留这么多（身体不出屏）。 */
const EDGE_MARGIN = 16;

/** 站着时身体（不含腿）的高度。 */
const BODY_HEIGHT = 76;

/**
 * 场景在屏幕上怎么摆：左边留出整段坡（从桌子前面绕回家要走到坡脚，坡脚必须在屏幕里），右边到桌子的右角；
 * 屏幕太矮时按 190 个单位高缩小；控制台放在上方时，给站着的头顶再留出冒气泡的地方。
 */
const OFFICE_FRAME: StageFrame = {
  x0: LEFT_FOOT_X - 28,
  x1: 280,
  floor: OFFICE_FRONT_FLOOR_Y,
  fitHeight: 190,
  headroom: HOME_FLOOR_Y - GROUND_OFFSET - BODY_HEIGHT - 42,
};

const OFFICE_HOME: StageHome = { x: HOME_X, floorY: HOME_FLOOR_Y, facing: 1, minX: HOME_MIN_X, maxX: HOME_MAX_X };

/** 来访的人的活动范围比屏幕宽出这么多：从屏幕外走进来、再走出去。主角去续杯时也走到屏幕外。 */
const OFFSTAGE = 60;
/** 主角走出屏幕这么远，整个人（连同手里的杯子）就看不见了。 */
const EXIT_OFFSET = 46;

/** 他松手之后，攥过的那支光标多久淡出（秒）。 */
const CURSOR_FADE = 0.6;

/** 他睡着的时候有人来过。 */
export interface Surprise {
  /** 当时屏幕前没人：他就一直睡到你回来，好让你看见他醒来的样子。 */
  readonly unseen: boolean;
  /** 他已经醒过神来了（被打断以后接着看，不再愣一遍）。 */
  roused: boolean;
  /** 他醒的时候人还在，当面撞见了：不用再纳闷是谁。 */
  met: boolean;
}

/** 主角和桌子那一层的前后：整个在前、从中间切开（坐着）、整个在后（站在家那一排）。 */
export type HostLayer = "front" | "split" | "behind";

/** 命中测试用的形状：多边形，或带粗细的线段。 */
type HitShape = { poly: readonly Vec2[] } | { a: Vec2; b: Vec2; r: number };

function hitShape(shape: HitShape, p: Vec2, pad: number): boolean {
  if ("poly" in shape) return pointInPolygon(p, shape.poly) || (pad > 0 && nearPolygon(p, shape.poly, pad));
  return distanceToSegment(p, shape.a, shape.b) < shape.r + pad;
}

function nearPolygon(p: Vec2, poly: readonly Vec2[], pad: number): boolean {
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) if (distanceToSegment(p, poly[j], poly[i]) < pad) return true;
  return false;
}

const solidShapes = (s: Solid): HitShape[] => s.faces.map((f) => ({ poly: f.points }));
const ellipsePoly = (c: Vec2, rx: number, ry: number, n = 12): Vec2[] =>
  Array.from({ length: n }, (_, i) => ({ x: c.x + Math.cos((i / n) * Math.PI * 2) * rx, y: c.y + Math.sin((i / n) * Math.PI * 2) * ry }));

/** 桌子那一层里固定的几件东西（杯子、眼镜会被拿起来，是道具，见 {@link hitItem}）。 */
type DeskPiece = Exclude<OfficeArtKey, "chair" | "mug" | "glasses">;

/**
 * 桌子那一层每件东西按几何的命中形状（静止时；晃动时整体平移）。有贴图时按贴图的不透明像素算（{@link hitArt}），
 * 这些形状是贴图没加载时（以及测试里）的替身。
 */
function deskShapes(): Record<DeskPiece, HitShape[]> {
  const set = OFFICE_SET;
  const b = set.mouse.body;
  return {
    desk: set.desk.boxes.flatMap(solidShapes),
    monitor: set.monitor.parts.flatMap(solidShapes),
    keyboard: solidShapes(set.keyboard.body),
    mouse: [{ poly: ellipsePoly({ x: b.x, y: b.y - 1.2 }, 3.9, 1.6) }],
    notePad: [...solidShapes(set.notePad.pad), { a: set.notePad.pen.body.a, b: set.notePad.pen.body.b, r: 1.4 }],
  };
}

/** 点中杯子、眼镜了吗（它们在桌上、在半空都按现在的位置算）：有贴图按不透明像素，没有按它的外框。 */
function hitItem(item: Prop, p: Vec2, pad: number): boolean {
  const q = item.toImage(p);
  const px = pad / item.spec.scale;
  if (item.sprite) return spriteHit(item.sprite, q.x, q.y, px);
  const box = boxOf(item.spec.extent ?? [item.grip]);
  return q.x > box.x0 - px && q.x < box.x1 + px && q.y > box.y0 - px && q.y < box.y1 + px;
}

/** 显示器垂下来的线：一直是画出来的，没有贴图。 */
const CABLE_SHAPES: HitShape[] = OFFICE_SET.monitor.cables.flatMap((cable) => cable.slice(1).map((p, i) => ({ a: cable[i], b: p, r: 1.2 })));

/** 转椅的命中形状（按朝着桌子的样子；转过去以后把点翻回来再查，见 {@link unturnedChairPoint}）。 */
function chairShapes(pose: ChairPose): HitShape[] {
  const g = chairGeometry(pose);
  const shapes: HitShape[] = [...solidShapes(g.backrest), ...solidShapes(g.seat)];
  for (const leg of g.legs) shapes.push({ a: g.hub, b: leg, r: 1.6 });
  for (const wheel of g.wheels) shapes.push({ a: wheel, b: wheel, r: 2.4 });
  shapes.push({ a: g.lift.a, b: g.lift.b, r: 2.2 }, { a: g.bar.a, b: g.bar.b, r: 1.8 });
  return shapes;
}

const DESK_SHAPES = deskShapes();
const DESK_PIECES = Object.keys(DESK_SHAPES) as DeskPiece[];

export class OfficeScene implements Stage {
  readonly frame = OFFICE_FRAME;
  readonly home = OFFICE_HOME;
  /**
   * 整只画在桌子那一层前面的手：捏着眼镜的那只。眼镜搁在他和镜头之间的桌边，刚拿起来、快放下时比桌面分界线还低，
   * 跟着他切成两半的话下半截会被桌子挡住。敲键盘、拿杯子的手在分界线以上，用不着。
   * 捏着便利贴的也是：举在屏幕的光前面看，再贴到显示器朝着镜头的背面上。
   */
  readonly handOver: Record<Side, boolean> = { L: false, R: false };
  screen: ScreenBounds | null = null;
  spinRecovery: SpinRecovery | null = null;
  readonly viewer: Viewer = { cursor: null, idle: 0 };
  sprites: SpriteStore | null = null;
  /** 场景时钟（秒）。 */
  time = 0;
  /** 手头的工单、屏幕上是什么、他有多累（不含动作）。 */
  readonly work: OfficeWork;
  /** 敲键盘时蹦出来的小字。 */
  readonly pops = new TypingPops();
  /** 他的杯子。同事送来一杯新的，就换成那一只（{@link adoptMug}）。 */
  mug = new Mug();
  readonly glasses = new Glasses();
  /** 同事撂在桌上的那摞文件：在这儿一直摆到他交掉下一张工单。没有是 null。 */
  pile: Files | null = null;
  /** 会被拿起来的东西：杯子、眼镜，还有来串门的同事带来的（{@link bring}）。 */
  private readonly items: Prop[] = [this.mug, this.glasses];
  /** 显示器、键盘：平常就是布景，趁他睡着来帮忙的同事会把它们转过去、拉过去。 */
  readonly monitor = new DeskMonitor();
  readonly keyboard = new DeskKeyboard();
  /** 显示器转过来以后，屏幕上看得见的那几行代码。 */
  readonly code = new CodeScreen();
  /** 攒下来的便利贴，贴在显示器背后的边上。 */
  readonly notes: NoteBoard;
  /** 同事盖在他背上的外套：他一醒就滑到椅背上，下回去续杯时搭着带走还掉。没有是 null。 */
  hoodie: Hoodie | null = null;
  /** 有同事正趁他睡着替他干活：这时他不会自己醒，光标凑到跟前也惊不醒他（同事会冲着光标“嘘”）。 */
  helping = false;
  /** 睡着的时候有人来过，他还没发现：醒了先看看是怎么回事（motion/office-discover.ts）。没有是 null。 */
  surprise: Surprise | null = null;
  /** 安排来访的导演（开演时记下）：有同事在的时候他不趴下睡、也不走开去续杯（behavior/office-routine.ts）。 */
  company: { readonly busy: boolean } | null = null;
  /** 坐着的人要把转椅滑到哪儿：0 是家的位置，正数往桌子靠，负数往后退。动作里下目标，收尾时回到 0。 */
  chairRoll = 0;
  /** 转椅现在的样子：他坐着就从他坐的地方反推（见 {@link update}），没人坐时自己溜回家的位置。 */
  chair: ChairPose = { ...CHAIR_HOME };
  /** 他要走出画面去续杯：活动范围放宽到屏幕外（见 {@link environment}）。 */
  outing = false;
  /** 甩久了的彩蛋里他攥住的那支光标（手绘的，钉在半空）；没有是 null。 */
  cursor: GrabbedCursor | null = null;

  /**
   * 主角站在哪一排：0 家那一排，1 前排（屏幕地面、在布景前面）。落地时定下来；
   * 在前排走到两头的坡脚（两排在那里一样高）时渐变回 0，脚底不会跳。
   */
  private front = 0;
  /** 主角在半空（被拎着、被扔出去、被震飞）。 */
  private airborne = false;
  /** 半空中脚底比家那一排的地面还低：他在那一排前面，只能落到前排。 */
  private belowHome = false;
  /** 主角的 x（画家和命中测试要知道他在哪一排、桌面分界线在哪）。 */
  private hostX = HOME_X;
  /** 主角坐在转椅上（或者正跳上去）：只有这时桌子那一层才从他中间切开。 */
  private hostSitting = true;
  private readonly shakeOffset = new Dyn2({ f: 6.2, z: 0.3, r: 0 }, { x: 0, y: 0 });
  private readonly roll = new Dyn1(SPRING.roll, 0);
  private readonly recline = new Dyn1(RECLINE_SPRING, CHAIR_HOME.recline);
  /** 转椅转到哪边（ChairPose.turn）：有人坐着就跟着他的面朝，没人坐时自己转回去朝着桌子。 */
  private readonly swivel = new Dyn1(SPRING.turn, 1);
  /** 坐下以后已经转过来朝过桌子了：从这时起椅子跟着他转。 */
  private facedDesk = true;
  /** 转椅的命中形状（姿态没变就不重算）。 */
  private chairHits: { key: string; shapes: HitShape[] } | null = null;

  constructor(seed = 1) {
    this.work = new OfficeWork(new Rng(seed));
    this.notes = new NoteBoard(new Rng(seed ^ 0x3c6ef372));
  }

  attachSprites(store: SpriteStore): void {
    this.sprites = store;
    for (const item of this.items) item.dress(store);
  }

  bounds(): ScreenBounds {
    return this.screen ?? { left: OFFICE_FRAME.x0, right: OFFICE_FRAME.x1, top: 0, floor: OFFICE_FRAME.floor };
  }

  /** 屏幕地面（前排）。 */
  private get screenFloor(): number {
    return this.screen?.floor ?? OFFICE_FRAME.floor;
  }

  /** 家那一排的地面：转椅那一排，往右一直到桌子后面；两头各一段坡下到屏幕地面。 */
  private homeFloor(x: number): number {
    const outside = Math.max(0, HOME_MIN_X - x, x - BACK_MAX_X);
    return lerp(HOME_FLOOR_Y, this.screenFloor, smoothstep(0, OFFICE_RAMP, outside));
  }

  /** 桌子右边走得通：右边的坡脚在屏幕里、站得下人。工位贴着屏幕右边时走不通，都从左头绕。 */
  private get rightOpen(): boolean {
    return this.bounds().right - EDGE_MARGIN >= RIGHT_FOOT_X + FOOT_CLEARANCE;
  }

  /** 半空中会落在前排吗：正下方是桌子（落在桌子前面），或者脚底已经比家那一排低了。 */
  private landsInFront(x: number): boolean {
    return this.belowHome || (x > DESK_CORNER_X && (x < BACK_MAX_X || !this.rightOpen));
  }

  floorAt(x: number): number {
    const front = this.screenFloor;
    const base = this.airborne ? (this.landsInFront(x) ? front : this.homeFloor(x)) : lerp(this.homeFloor(x), front, this.front);
    return this.spinRecovery ? lerp(front, base, this.spinRecovery.back ?? 0) : base;
  }

  /** 在家：坐在转椅上（连人带椅子滑到哪儿都算），或者站在家那一排、转椅两边（被扔到前排的转椅前面不算）。 */
  atHome(x: number): boolean {
    return this.front < 0.5 && (this.hostSitting || (x >= HOME_MIN_X - 1 && x <= HOME_MAX_X + 1));
  }

  /**
   * 拖工位时他跟着走：站在家那一排（连同桌子后面和两头的坡）就是站在布景自己的地面上。
   * 只看“在家”不够：站在坡上、桌子后面时布景从他脚下滑过去，他就被“推”进了桌子里。
   * 坡脚再往外是屏幕地面，前排也是：留在屏幕原地。
   */
  carriesHost(motor: CharacterMotor): boolean {
    const { x } = motor.root;
    return !this.spinRecovery && motor.mode === "ground" && this.front < 0.5 && x >= LEFT_FOOT_X && x <= RIGHT_FOOT_X;
  }

  /**
   * 在前排（桌子前面）先走到近的那头的坡脚，再上坡回家；在家那一排的两头就直接走回来。
   * 从右头回来的一路走在桌子后面，整个被桌子、显示器和桌上的东西挡住，到转椅边才露出来。
   */
  homeRoute(x: number): readonly number[] {
    const fromRight = HOME_MAX_X - 4;
    if (this.front >= 0.5) return x < this.frontBlock.mid ? [LEFT_FOOT_X - FOOT_CLEARANCE, HOME_X] : [RIGHT_FOOT_X + FOOT_CLEARANCE, fromRight];
    return [x < HOME_MIN_X ? HOME_X : fromRight];
  }

  /** 坐下时身体底边中点（座面上）：没人坐的转椅总会溜回家的位置，跳上去就落在那里。 */
  seat(): Vec2 {
    return seatAt(0);
  }

  /**
   * 桌子挡住的前排：落在桌子前面（以及转椅前面的屏幕地面上）回不了家，要先走到近的那头的坡脚。
   * 右边走不通时 `mid` 放在最右边：不管在哪儿都从左头绕。
   */
  get frontBlock(): FrontBlock {
    if (this.rightOpen) return { left: LEFT_FOOT_X, right: RIGHT_FOOT_X, mid: (LEFT_FOOT_X + RIGHT_FOOT_X) / 2 };
    const right = this.bounds().right + OFFSTAGE;
    return { left: LEFT_FOOT_X, right, mid: right };
  }

  environment(): MotorEnvironment {
    const scene = this;
    return {
      floorY: HOME_FLOOR_Y,
      // 去续杯时可以走到屏幕外面。走到一半被打断（在屏幕外）就停在原地，自己走回来，不会一下子被拽进屏幕。
      get minX() {
        const { left } = scene.bounds();
        return scene.outing ? left - OFFSTAGE : Math.max(left - OFFSTAGE, Math.min(scene.screen ? left + EDGE_MARGIN : left, scene.hostX));
      },
      get maxX() {
        const { right } = scene.bounds();
        return scene.outing ? right + OFFSTAGE : Math.min(right + OFFSTAGE, Math.max(scene.screen ? right - EDGE_MARGIN : right, scene.hostX));
      },
      get edges() {
        const s = scene.screen;
        return s ? { left: s.left, right: s.right, top: s.top } : undefined;
      },
      get maxThrow() {
        return scene.screen ? 980 : undefined;
      },
      floorAt: (x) => scene.floorAt(x),
    };
  }

  /** 来访的人走在屏幕地面上，从屏幕外进出。 */
  visitorEnvironment(): MotorEnvironment {
    const scene = this;
    return {
      floorY: OFFICE_FRONT_FLOOR_Y,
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

  allProps(): Prop[] {
    return this.items;
  }

  /** 同事带来一件东西：从现在起和桌上的东西一样跟着手走、画出来。返回它自己。 */
  bring<P extends Prop>(prop: P): P {
    if (this.sprites) prop.dress(this.sprites);
    this.items.push(prop);
    return prop;
  }

  /** 从场景里拿掉（带走了、扔了）。他自己的杯子和眼镜一直在，杯子没了只是 `gone`。 */
  remove(prop: Prop): void {
    if (prop === this.glasses) return;
    prop.detach();
    if (prop === this.pile) this.pile = null;
    if (prop === this.mug) this.mug.gone = true;
    else if (this.items.includes(prop)) this.items.splice(this.items.indexOf(prop), 1);
  }

  /** 这一只归他用了（同事刚递到他手里）：放下时站在他桌上的老地方。原来那只还在桌上的话先留着，等同事顺手收走。 */
  adoptMug(mug: Mug): void {
    const old = this.mug;
    if (mug === old) return;
    this.mug = mug;
    mug.standOnDesk();
    if (old.gone) this.remove(old);
  }

  /** 换了新杯子以后，还占着老地方的那只旧的；没有是 undefined。 */
  get spareMug(): Mug | undefined {
    return this.items.find((item): item is Mug => item instanceof Mug && item !== this.mug && this.onDesk(item));
  }

  /** 椅子滑回家的位置，走出去的那一趟作废，睡着的醒过来，摸着鱼的切回代码，滑下来的眼镜归位。 */
  resetAfterAction(): void {
    this.chairRoll = 0;
    this.outing = false;
    this.work.asleep = false;
    this.work.slack(false);
    this.glasses.slipGoal = 0;
  }

  /** 他去续杯从屏幕哪一边出去：近的那边（-1 左、1 右）。出去的地方在屏幕外，看不见人。 */
  exitSide(): -1 | 1 {
    const b = this.bounds();
    return this.hostX - b.left < b.right - this.hostX ? -1 : 1;
  }

  exitX(side: -1 | 1): number {
    const b = this.bounds();
    return side < 0 ? b.left - EXIT_OFFSET : b.right + EXIT_OFFSET;
  }

  /** 同事拿着走出了画面：带来的东西、收走的空杯子，都从场景里拿掉。 */
  carriedOff(prop: Prop): void {
    this.remove(prop);
  }

  /** 吊在光标上时，气泡让开那支光标（冒在它上面），不压在他攥着光标的手上。 */
  bubbleObstacle(): Box | undefined {
    const cursor = this.cursor;
    if (!cursor || cursor.fading) return undefined;
    const c = OFFICE_CURSOR;
    const x0 = cursor.tip.x - c.tip.x;
    const y0 = cursor.tip.y - c.tip.y;
    return { x0, y0, x1: x0 + c.w, y1: y0 + c.h };
  }

  boulderSource(): JadeStone | undefined {
    return undefined;
  }

  // ------------------------------------------------------------------
  // 晃动
  // ------------------------------------------------------------------

  /** 桌子那一层（桌子和桌上的东西）晃动的位移：往上弹，不往地下钻。 */
  get shake(): Vec2 {
    const { x, y } = this.shakeOffset.value;
    return { x, y: -Math.abs(y) };
  }

  get isShaking(): boolean {
    const p = this.shakeOffset.value;
    const v = this.shakeOffset.velocity;
    return Math.hypot(p.x, p.y) > 0.02 || Math.hypot(v.x, v.y) > 0.1;
  }

  /** 有东西砸在 x 处：桌子朝远离落点的方向一跳（桌子沉，比摊位的桌子跳得矮）。 */
  jolt(x: number, strength = 1): void {
    const sign = x < (OFFICE_SET.desk.top[0].x + OFFICE_SET.desk.top[2].x) / 2 ? 1 : -1;
    this.shakeOffset.kick({ x: sign * 150 * strength, y: -170 * strength });
  }

  // ------------------------------------------------------------------
  // 每一步
  // ------------------------------------------------------------------

  update(dt: number, motor: CharacterMotor): void {
    this.time += dt;
    this.pops.update(dt);
    // 坐在工位上醒着，困意就在涨（睡着了在退，见 OfficeWork.asleep）。
    this.work.tick(dt, motor.sitting);
    this.shakeOffset.step(dt, { x: 0, y: 0 });
    if (!this.isShaking) this.shakeOffset.reset({ x: 0, y: 0 });

    // 落地时定下站在哪一排（用的是落地那一步的地面，和运动层看到的一致）。
    const airborne = motor.mode !== "ground";
    if (this.airborne && !airborne) this.front = this.spinRecovery || this.landsInFront(motor.root.x) ? 1 : 0;
    this.airborne = airborne;
    this.hostX = motor.root.x;
    this.hostSitting = motor.sitting;
    this.updateChair(dt, motor);
    this.updateGear(dt, motor);
    for (const prop of this.items) {
      const hold = prop.holder;
      prop.update(dt, hold ? hold.motor.handEnd(hold.side) : null, hold ? hold.motor.channel("facing") : 1);
    }
    for (const side of SIDES) this.handOver[side] = this.items.some((item) => (item === this.glasses || item instanceof StickyNote) && item.heldBy(motor, side));
    const cursor = this.cursor;
    if (cursor?.fading) {
      cursor.fade -= dt / CURSOR_FADE;
      if (cursor.fade <= 0) this.cursor = null;
    }
    if (airborne) {
      const feet = motor.root.y + GROUND_OFFSET * motor.scale * Math.cos(motor.rot);
      this.belowHome = feet > this.homeFloor(motor.root.x) + 0.5;
    } else {
      this.belowHome = false;
      // 在前排走到哪一头的坡脚：两排在这里一样高，换回家那一排（剩下不到一个单位的高差在 0.25 秒里抹平）。
      const { x } = motor.root;
      const atFoot = x <= LEFT_FOOT_X + OFFICE_RAMP * 0.1 || x >= RIGHT_FOOT_X - OFFICE_RAMP * 0.1;
      if (this.front > 0 && atFoot) this.front = approach(this.front, 0, dt / 0.25);
    }
  }

  /**
   * 能挪动的布景：显示器转着，键盘跟着拉它的手走（蹦字的地方跟着键盘），外套跟着他——他一醒，衣服就从背上滑到椅背上。
   * 显示器正好侧过来的那一下，背后的便利贴谁也看不见：趁这时候都往后挪一格，给新的一张空出地方。
   */
  private updateGear(dt: number, motor: CharacterMotor): void {
    this.monitor.step(dt);
    if (this.helping && this.monitor.edgeOn) this.notes.makeRoom();
    this.keyboard.step();
    this.pops.shift = this.keyboard.offset;
    const { hoodie } = this;
    if (!hoodie) return;
    hoodie.step(dt);
    if (hoodie.place === "back" && !this.work.asleep) hoodie.slip(motor, chairGeometry(this.chair).backTop);
  }

  /**
   * 转椅跟着他走：人钉在座位上滑（运动层的 slideSeat），椅子的位置从座位反推，靠背由他的背推着后仰，
   * 所以人和椅子怎么滑、怎么仰都不会错开。他转身就是连人带椅转过去（底座留在原地，座位绕到另一边），靠背一直在他背后。
   * 没人坐时椅子自己溜回家的位置、转回去朝着桌子，靠背弹回来。
   */
  private updateChair(dt: number, motor: CharacterMotor): void {
    if (motor.seated) {
      const facing = clamp(motor.channel("facing"), -1, 1);
      if (facing > FACED_DESK) this.facedDesk = true;
      const turn = this.facedDesk ? facing : 1;
      motor.shiftSeat(SIT_ACROSS * (turn - this.swivel.y));
      this.swivel.reset(turn);
      motor.slideSeat(seatAt(this.chairRoll, turn));
      const seat = motor.seatPoint;
      if (seat) this.roll.reset((seat.x - SEAT_X - SIT_ACROSS * (turn - 1)) / ROLL_ACROSS);
    } else {
      this.facedDesk = false;
      this.roll.step(dt, 0);
      this.swivel.step(dt, 1);
    }
    const back = this.swivel.y >= 0 ? -1 : 1;
    const push = motor.sitting ? Math.max(0, motor.channel("lean") * back - BACK_SLACK) : 0;
    this.recline.step(dt, CHAIR_HOME.recline + push);
    this.chair = rolledChair(this.roll.y, this.recline.y, this.swivel.y);
  }

  // ------------------------------------------------------------------
  // 遮挡与命中
  // ------------------------------------------------------------------

  /** 主角整个人在布景前面：在前排、在桌子前面的半空，或者被震飞了。 */
  get hostInFront(): boolean {
    if (this.spinRecovery) return true;
    if (this.airborne) return this.landsInFront(this.hostX);
    return this.front >= 0.5;
  }

  /** 主角和桌子那一层谁前谁后（见类注释）：画家和命中测试共用。 */
  get hostLayer(): HostLayer {
    if (this.hostInFront) return "front";
    return this.hostSitting ? "split" : "behind";
  }

  /**
   * 主角那个纵深上的桌面分界线（屏幕 y）：桌子那一层画在这条线以下的部分在他前面（挡住他的下半身），以上的在他后面。
   * 桌子晃的时候跟着桌子走。
   */
  splitY(): number {
    // 坐着滑近、滑远，离镜头的纵深也跟着变一点。
    const slid = this.hostSitting ? seatAt(this.roll.y).y - SEAT_Y : 0;
    return deskTopYAtFloor(this.homeFloor(this.hostX)) + slid + this.shake.y;
  }

  /** 点中了桌子那一层（桌子、显示器和垂下来的线、桌上的东西）。 */
  hitDesk(p: Vec2, pad: number): boolean {
    const s = this.shake;
    const q = { x: p.x - s.x, y: p.y - s.y };
    return (
      DESK_PIECES.some((piece) => this.hitPiece(piece, q, pad)) ||
      CABLE_SHAPES.some((shape) => hitShape(shape, q, pad)) ||
      this.items.some((item) => this.onDesk(item) && hitItem(item, q, pad))
    );
  }

  /** 这件东西在桌上（不在谁手里、没戴在脸上、没贴在额头上、没被甩飞）。 */
  onDesk(item: Prop): boolean {
    if (item.held || item.gone) return false;
    return !(item === this.glasses && this.glasses.worn) && !(item instanceof StickyNote && item.stuckTo);
  }

  /** 贴在他额头上的、或者他刚揭下来捏在手里的便利贴；没有是 undefined。 */
  noteOn(motor: CharacterMotor): StickyNote | undefined {
    return this.items.find((item): item is StickyNote => item instanceof StickyNote && (item.stuckTo === motor || item.heldBy(motor)));
  }

  /** 他胳膊上搭着的外套（正要拿去还）；没有是 undefined。 */
  coatOn(motor: CharacterMotor): ArmHoodie | undefined {
    return this.items.find((item): item is ArmHoodie => item instanceof ArmHoodie && item.heldBy(motor));
  }

  /** 桌子那一层的一件东西（`at` 已经扣掉了晃动）：有贴图按贴图，没有按几何。 */
  private hitPiece(piece: DeskPiece, at: Vec2, pad: number): boolean {
    // 键盘被拉走了：在它现在的地方查。
    const moved = piece === "keyboard" ? this.keyboard.offset : null;
    const q = moved ? { x: at.x - moved.x, y: at.y - moved.y } : at;
    const art = OFFICE_ART[piece];
    const sprite = art ? this.sprites?.get(art.sprite) : null;
    if (art && sprite) return hitArt(sprite, art, q, pad);
    return DESK_SHAPES[piece].some((shape) => hitShape(shape, q, pad));
  }

  hitChair(p: Vec2, pad: number): boolean {
    const c = this.chair;
    const art = OFFICE_ART.chair;
    const sprite = art ? this.sprites?.get(art.sprite) : null;
    // 贴图画的时候靠背按后仰推歪了：把点推回去再查。
    if (art && sprite) return hitArt(sprite, art, chairArtPoint(c, p), pad, chairBase(c));
    const key = `${c.x},${c.z},${c.psi},${c.recline}`;
    if (this.chairHits?.key !== key) this.chairHits = { key, shapes: chairShapes(c) };
    const q = unturnedChairPoint(c, p);
    return this.chairHits.shapes.some((shape) => hitShape(shape, q, pad));
  }

  /** 控制台的隐藏入口：桌上那叠便利贴（连同压在上面的笔）。 */
  hitPanelEntry(p: Vec2): boolean {
    const s = this.shake;
    return this.hitPiece("notePad", { x: p.x - s.x, y: p.y - s.y }, 0);
  }

  /**
   * 按画的顺序从前往后：伸到桌面上的手；主角在布景前面时先是他、再是布景；
   * 坐着时分界线以上先是他（他挡住桌子后半），以下先是桌子（桌子挡住他的下半身）；
   * 站在家那一排时先是整个桌子那一层；最后是他身后的转椅。
   * 点中布景（桌子、转椅、桌上的东西）可以按住左右拖动整个工位。
   */
  pick(p: Vec2, pad: number, actor: ActorHit): StageHit {
    if (this.spinRecovery && actor.body(p, pad)) return "actor";
    for (const side of SIDES) {
      if (this.handOver[side] && actor.arm(side, p, pad)) return "actor";
    }
    const layer = this.hostLayer;
    if (layer === "front") {
      if (actor.body(p, pad)) return "actor";
      return this.hitDesk(p, pad) || this.hitChair(p, pad) ? "stage" : "none";
    }
    if (layer === "split" && p.y < this.splitY() && actor.body(p, pad)) return "actor";
    if (this.hitDesk(p, pad)) return "stage";
    if (actor.body(p, pad)) return "actor";
    if (this.hitChair(p, pad)) return "stage";
    return "none";
  }
}
