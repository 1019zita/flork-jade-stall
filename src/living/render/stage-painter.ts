import type { Actor } from "../cast/actor";
import type { Vec2 } from "../core/math";
import type { JadePainter } from "../jade/jade-painter";
import type { Side } from "../rig/flork-model";
import type { Box, Prop } from "../scene/props";
import type { Stage } from "../scene/stage";
import type { CharacterPainter } from "./character-painter";
import type { Frame, View } from "./compositor";
import type { SpriteStore } from "./images";

/**
 * 一个形态的画家：场景怎么画，角色和手臂怎么跟场景按深度穿插。
 *
 * 合成器只管通用的部分（变换、像素风、粒子、石子、漫画标记、气泡、调试叠加）；
 * “谁挡住谁”是场景的事——摊位上桌布挡住腿、伸到桌面上的手画在桌子前面，工位上桌沿挡住肚子。
 */
export interface StagePainter<S extends Stage = Stage> {
  /** 画场景和角色（主角和访客都通过 `kit.actor` 画，见 {@link PaintKit}）。 */
  paint(ctx: CanvasRenderingContext2D, view: View, frame: Frame<S>, kit: PaintKit): void;
  /** 这一帧场景这部分会画到的世界范围（静止部分、晃动余量、道具、光效）。 */
  bounds(frame: Frame<S>): Box;
  /** 画面签名里场景这部分：场景会画出来、而且会变的东西都要登记（见 visual-signature）。 */
  sign(frame: Frame<S>, out: SignatureSink): void;
  /** 调试叠加里场景的辅助线（世界坐标）。 */
  guides(): StageGuides;
}

/** 合成器交给场景画家的工具：画角色、画影子，以及共用的画家与贴图。 */
export interface PaintKit {
  readonly character: CharacterPainter;
  readonly jade: JadePainter;
  readonly sprites: SpriteStore;
  /** 角色脚下的影子（落在他走的地面上，离地越高越小越淡）。 */
  shadow(actor: Actor): void;
  /**
   * 一个角色：腿、身后的手臂、身体（和戴在头上的东西）、身前的手臂。`arm` 画一只手臂连同手里的东西。
   * 彩蛋恢复时主角要压在一切之上，合成器会把他这一遍挪到最后画。
   */
  actor(actor: Actor, arm: (side: Side) => void, layers?: ActorLayers): void;
}

/** 画角色时场景插手的地方。 */
export interface ActorLayers {
  /** 为真的手臂这里不画，由场景放到别的层里（伸到桌面上的手）。 */
  skip?: (side: Side) => boolean;
  /**
   * 腿后面垫着家具的范围：腿的浅色衬边（让腿线和家具的轮廓分得开）只画在这里面，
   * 画到影子上会露出一圈边；不给就不限（影子不在腿底下的场景）。
   */
  backing?: Box;
  /** 衬边的颜色；不给是纸色（深色的转椅）。浅色的家具用它自己的浅色，不然露出来的是两条白边。 */
  rim?: string;
  /** 戴在头上的东西（眼镜）：画在身体之后、压在身前的手臂之前。 */
  worn?: () => void;
}

/** 画面签名的写入口（世界量在这里换算成 CSS 像素）。 */
export interface SignatureSink {
  /** 一段世界长度（坐标、位移）。 */
  length(value: number): void;
  /** 一个世界点。 */
  point(p: Vec2): void;
  /** 一个 0–1 的量（透明度、亮度、进度）。 */
  amount(value: number): void;
  /** 离散状态（层序、开关）：变了必须重画。 */
  key(part: string): void;
  /** 靠时间驱动、签名表达不了、又必须顺滑的动画（桌子在晃）：逐帧画。 */
  urgent(reason: string): void;
  /** 自己会动、但慢半拍也看不出来的小东西（蹦出来的字）：平常逐帧画，有呈现节拍时（Actor.cadence）按节拍画。 */
  animated(reason: string): void;
  /** 一件道具（位置、转角、加工进度、离散形态）。 */
  prop(prop: Prop): void;
}

/** 调试叠加的辅助线：闭合轮廓（桌面）与虚线（桌沿），虚线和地面线画在一起。 */
export interface StageGuides {
  outlines: ReadonlyArray<readonly Vec2[]>;
  lines: ReadonlyArray<readonly Vec2[]>;
}
