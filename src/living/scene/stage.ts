import type { Vec2 } from "../core/math";
import type { JadeStone } from "../jade/material";
import type { CharacterMotor, MotorEnvironment } from "../motion/motor";
import type { SpriteStore } from "../render/images";
import type { Side } from "../rig/flork-model";
import type { Box, Prop } from "./props";

/**
 * 场景（Stage）：角色生活的那一方天地——地面、家的范围、坐的地方、道具、手怎么绕过前景。
 *
 * 通用的部分（运动层、大脑的互动层、通用动作、合成器、应用外壳）只认这个接口；
 * 每个形态（赌石摊、程序员工位……）各自实现它，再配一个画家（StagePainter，决定场景和角色怎么穿插着画）
 * 和一份本职工作（Routine，大脑空闲时推进的活）。
 */
export interface Stage {
  /** 全屏时的屏幕范围（世界坐标），由应用按窗口设置；null = 只有场景那么大的旧窗口。 */
  screen: ScreenBounds | null;
  /** 彩蛋：被巨石震飞之后的恢复过程。地面、画法、命中测试都要看它。 */
  spinRecovery: SpinRecovery | null;
  /** 屏幕前的人（由应用每步更新）：戏里要看他在不在、鼠标凑过来没有。 */
  readonly viewer: Viewer;
  /** 场景在屏幕上怎么摆。 */
  readonly frame: StageFrame;
  /** 角色的家：起始位置、朝向、活动范围。 */
  readonly home: StageHome;
  /** 前景挡住的那段前排地面（见 {@link FrontBlock}）。 */
  readonly frontBlock: FrontBlock;
  /** 每只手当前画在前景之前（true）还是之后：只在手整个越过前景边沿时才切换。 */
  readonly handOver: Readonly<Record<Side, boolean>>;
  /** 场景（桌子等）正在晃。 */
  readonly isShaking: boolean;

  attachSprites(store: SpriteStore): void;
  /** 角色和特效所在的世界范围：全屏时是屏幕，否则是场景自己的小窗。 */
  bounds(): ScreenBounds;
  /** 运动层需要知道的环境（活的视图：屏幕一变，活动范围立刻跟着变）。 */
  environment(): MotorEnvironment;
  /**
   * 来访的人的运动环境：他们走在屏幕地面上，从屏幕外走进来、再走出去（活动范围比屏幕宽一截），
   * 不进场景的家（摊位上就是不进桌子后面）。
   */
  visitorEnvironment(): MotorEnvironment;
  /** x 处地面的 y。 */
  floorAt(x: number): number;
  /** 人在家里（场景的活动范围内），而不是被扔到了屏幕别处。 */
  atHome(x: number): boolean;
  /**
   * 拖动场景时主角跟着场景走（站在场景自己的地面上），而不是留在屏幕原地（被扔到了屏幕别处、在半空、被震飞了）。
   * 摊位上就是在家；工位上是整排家的地面，连同坡和桌子后面——不然布景会从他脚下滑过去，把他“推”进桌子里。
   */
  carriesHost(motor: CharacterMotor): boolean;
  /**
   * 不在家时怎么走回去：依次走到这些 x，最后一个在家里。
   * 两头都有坡，走近的那头；工位上从右头回来的就从桌子后面走过去。
   */
  homeRoute(x: number): readonly number[];
  /** 坐的地方：坐下时身体底边中点（root）落在这里。 */
  seat(): Vec2;
  /** 场景里所有道具（绘制、更新、点击都遍历它）。 */
  allProps(): Prop[];
  /**
   * 每个固定步长推进一次（在运动层之后）。`motor` 是主角：手在前景前后只跟着他换层；
   * 拿在手里的道具跟着各自持有者（Prop.holder）的手。
   */
  update(dt: number, motor: CharacterMotor): void;
  /** 动作收尾（被打断时同样执行）：场景这边要复原的东西。 */
  resetAfterAction(): void;
  /** 来访的人拿着这件东西走出了画面：它从场景里拿走（摊位：成品被买走了）。 */
  carriedOff(prop: Prop): void;
  /** 有东西砸在 x 处：场景晃一下。 */
  jolt(x: number, strength: number): void;
  /** 按深度从前往后判定点中了什么。角色自身的轮廓由调用方判定，场景只决定前后顺序。 */
  pick(p: Vec2, pad: number, actor: ActorHit): StageHit;
  /** 控制台的隐藏入口（3 秒内连点 5 下）。 */
  hitPanelEntry(p: Vec2): boolean;
  /** 气泡要让开的东西（举在头顶的料）。 */
  bubbleObstacle(): Box | undefined;
  /** 彩蛋巨石用哪块料（摊位上就是手头这块原石；没有就现抽一块）。 */
  boulderSource(): JadeStone | undefined;
}

/**
 * 屏幕（窗口可见范围）在世界坐标里的位置：全屏时由应用按窗口设置。
 * 未设置时就是旧的“场景小窗”：地面处处是后排，活动范围只在场景内。
 */
export interface ScreenBounds {
  left: number;
  right: number;
  top: number;
  /** 屏幕地面（工作区底边）的世界 y。 */
  floor: number;
}

/** 屏幕前的人，只能从鼠标看出来。 */
export interface Viewer {
  /** 鼠标在哪儿（世界坐标，可能在窗口外面）；还不知道是 null。 */
  cursor: Vec2 | null;
  /** 鼠标多久没动过了（秒）；还不知道就当人在，是 0。 */
  idle: number;
}

/** 被巨石震飞后落在场景前排，擦完嘴再从侧面绕回去。 */
export interface SpinRecovery {
  phase: "air" | "dizzy" | "brace" | "rainbow" | "wipe" | "recover" | "return";
  age: number;
  /** 从前排回到正常行走平面的进度，0 在前排，1 在原来的地面。 */
  back?: number;
}

/** 场景在屏幕上怎么摆（世界坐标）。 */
export interface StageFrame {
  /** 水平范围（含站在两头的角色）：全屏时据此把场景摆到屏幕上、左右拖动。 */
  x0: number;
  x1: number;
  /** 贴着屏幕工作区底边（任务栏上沿）的那条地面线。 */
  floor: number;
  /** 屏幕太矮时，按这么高的世界范围缩小。 */
  fitHeight: number;
  /** 控制台只能放在场景上方时，给站着的角色留出的头顶上沿。 */
  headroom: number;
}

/** 角色的家（世界坐标）。 */
export interface StageHome {
  /** 平时站的位置，和脚底所在的地面。 */
  x: number;
  floorY: number;
  /** 起始朝向。 */
  facing: 1 | -1;
  /** 家的水平范围：溜达、走回来都在这里面。 */
  minX: number;
  maxX: number;
}

/**
 * 前景（桌子、桌布）挡住的那段前排地面：落在这里的人回不了后排，要先走到两头。
 * `mid` 是分界：在它左边就从左头绕，右边从右头绕。
 */
export interface FrontBlock {
  left: number;
  right: number;
  mid: number;
}

/** 角色自身的命中判定（由调用方按角色的真实轮廓给出）。 */
export interface ActorHit {
  /** 身体、四肢和手里的东西。 */
  body(p: Vec2, pad: number): boolean;
  /** 一只手臂。 */
  arm(side: Side, p: Vec2, pad: number): boolean;
  /** 这件东西在他手里（场景点中道具时，别人手里的不算场景）。 */
  holds(prop: Prop): boolean;
}

/** 点中了角色、场景（可以拖着走），还是什么都没点中。 */
export type StageHit = "actor" | "stage" | "none";
