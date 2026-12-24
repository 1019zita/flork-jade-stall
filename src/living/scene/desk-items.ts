import { Dyn1 } from "../core/dynamics";
import { rotate, wrapAngle, type Vec2 } from "../core/math";
import type { CharacterMotor } from "../motion/motor";
import type { Sprite, SpriteStore } from "../render/images";
import type { Side } from "../rig/flork-model";
import { EYES } from "../rig/flork-model";
import { onHead, type HeadFrame } from "../rig/solve";
import type { LitterSpec } from "./effects";
import { OFFICE_SET } from "./office-set";
import { Prop } from "./props";

/**
 * 工位上他会拿起来用的两件东西：杯子和眼镜。都是 {@link Prop}（拿在手里时握点永远等于手的末端，松开就弹回桌上的位置），
 * 各自多一点自己的状态。画法在 render/office-painter.ts，怎么用在 motion/office-actions.ts。
 */

/** 布景贴图统一是每个世界单位 10 像素。 */
const ART_SCALE = 0.1;

/** 桌上一件东西的静止位置：贴图框的左上角 + 握点。`left`、`top` 是贴图框相对锚点的位置（render/office-art.ts 里同一个框）。 */
const homeOf = (anchor: Vec2, left: number, top: number, grip: Vec2): Vec2 => ({
  x: anchor.x + left + grip.x * ART_SCALE,
  y: anchor.y + top + grip.y * ART_SCALE,
});

// ---------------------------------------------------------------------------
// 杯子
// ---------------------------------------------------------------------------

export type Drink = "coffee" | "tea";

/** 倒满一杯能喝几口。 */
export const MUG_SIPS = 4;
/** 刚倒的一杯多久凉透、不再冒热气（秒）。 */
const COOLS_IN = 260;
/** 手指穿过杯柄的地方、杯口靠他那一侧的沿、对面那一侧的沿、杯口正中、杯底正中（贴图像素）。 */
const MUG_GRIP: Vec2 = { x: 114, y: 60 };
const MUG_RIM: Vec2 = { x: 5, y: 9 };
const MUG_FAR_RIM: Vec2 = { x: 97, y: 9 };
const MUG_TOP: Vec2 = { x: 51, y: 9 };
const MUG_BASE: Vec2 = { x: 51, y: 103 };
const MUG_SIZE: Vec2 = { x: 129, y: 115 };
/** 洒出来的颜色。 */
export const DRINK_COLOR: Readonly<Record<Drink, string>> = { coffee: "rgba(112, 70, 42, 0.95)", tea: "rgba(188, 122, 50, 0.92)" };
/** 一只杯子长什么样：每种喝的一张贴图（SpriteStore 里的键），几张图里杯柄、杯口都在同样的位置。 */
export type MugLook = Readonly<Record<Drink, string>>;
/** 他桌上的白杯子。 */
export const MUG_SPRITES: MugLook = { coffee: "officeMug", tea: "officeMugTea" };
/** 同事自己的蓝杯子，画着颗星。 */
export const STAR_MUG: MugLook = { coffee: "officeMugStar", tea: "officeMugStar" };

/** 杯底正中站在桌面几何的那一点上时，它在贴图里的位置（和 spec.home 是同一种摆法）。 */
const MUG_FOOT: Vec2 = { x: 50.6, y: 102.9 };

export class Mug extends Prop {
  drink: Drink = "coffee";
  /** 还剩几口；0 是空了。 */
  sips = MUG_SIPS;
  /** 1 刚倒的 → 0 凉透：热气跟着淡。 */
  heat = 1;
  private readonly looks: Partial<Record<Drink, Sprite | null>> = {};

  constructor(private readonly look: MugLook = MUG_SPRITES) {
    super({
      id: "mug",
      sprite: look.coffee,
      scale: ART_SCALE,
      grip: MUG_GRIP,
      axis: 0,
      home: homeOf(OFFICE_SET.mug.bottom, -5.06, -10.29, MUG_GRIP),
      homeAngle: 0,
      holdAim: 0,
      points: { top: MUG_TOP, tip: MUG_RIM, center: { x: 50, y: 60 }, base: MUG_BASE, handle2: MUG_GRIP },
      extent: [
        { x: 0, y: 0 },
        { x: MUG_SIZE.x, y: 0 },
        MUG_SIZE,
        { x: 0, y: MUG_SIZE.y },
      ],
    });
  }

  override dress(store: SpriteStore): void {
    for (const drink of Object.keys(this.look) as Drink[]) this.looks[drink] = store.get(this.look[drink]);
    this.sprite = this.looks[this.drink] ?? null;
  }

  get empty(): boolean {
    return this.sips <= 0;
  }

  /** 冒热气的程度（0–1）：空杯子不冒。 */
  get steam(): number {
    return this.empty ? 0 : Math.min(1, this.heat * 1.6);
  }

  /** 喝一口。 */
  sip(): void {
    this.sips = Math.max(0, this.sips - 1);
  }

  /** 重新倒满，热的。被甩飞了的话这是新的一只：和原来那只一样正着、放回原来的地方。 */
  fillUp(drink: Drink): void {
    this.drink = drink;
    this.sprite = this.looks[drink] ?? this.sprite;
    this.sips = MUG_SIPS;
    this.heat = 1;
    if (this.gone) {
      this.grip = { ...this.spec.grip };
      this.teleport(this.spec.home, this.spec.homeAngle);
    }
    this.gone = false;
  }

  /** 松了手就放回他桌上放杯子的老地方（不管现在握的是杯子的哪儿）。 */
  standOnDesk(): void {
    this.rest = this.restFor(OFFICE_SET.mug.bottom, 0, MUG_FOOT);
    this.restAngle = 0;
  }

  /** 被甩飞了：桌上、手里都没有了，等他再去倒一杯。返回飞出去的那只长什么样（scene/effects.ts 的小东西）。 */
  fly(): LitterSpec {
    this.detach();
    this.gone = true;
    return { sprite: this.look[this.drink], kind: "block", w: MUG_SIZE.x * ART_SCALE, h: MUG_SIZE.y * ART_SCALE, lies: 1, weight: 0 };
  }

  /**
   * 手（握着杯柄）在哪儿，杯口那条沿才正好贴在 `lips` 上：由杯子现在的转角反推，所以怎么倾、怎么仰头，
   * 杯口都贴着嘴，不用逐帧调坐标。
   */
  handForSip(lips: Vec2): Vec2 {
    return this.handFor(MUG_RIM, lips);
  }

  /** 手在哪儿，杯口朝着对面那一侧的沿才正好碰在 `at` 上：两个人都朝同一点碰过去，杯子就碰在一起。 */
  handForClink(at: Vec2): Vec2 {
    return this.handFor(MUG_FAR_RIM, at);
  }

  /** 手在哪儿，图上的 `point` 才正好在 `at`（拿法、转角、朝哪边都按现在的）。 */
  private handFor(point: Vec2, at: Vec2): Vec2 {
    const mirror = Math.sign(this.fx) || 1;
    const arm = rotate({ x: (this.grip.x - point.x) * ART_SCALE * mirror, y: (this.grip.y - point.y) * ART_SCALE }, this.angle);
    return { x: at.x + arm.x, y: at.y + arm.y };
  }

  override update(dt: number, hand: Vec2 | null, facing: number): void {
    super.update(dt, hand, facing);
    faceFront(this, dt);
    this.heat = Math.max(0, this.heat - dt / COOLS_IN);
  }
}

// ---------------------------------------------------------------------------
// 眼镜
// ---------------------------------------------------------------------------

/** 叠着放在桌上时捏的地方：右边那只镜腿的折页（贴图像素）。戴上时捏着的正是靠嘴尖的那只折页，镜框往后脑勺那边伸。 */
const GLASSES_GRIP: Vec2 = { x: 156, y: 27 };
const GLASSES_SIZE: Vec2 = { x: 162, y: 73 };
/** 叠着的贴图两片镜片正中（贴图像素），和两片镜片中心的间距（世界单位）。 */
const FOLDED_MID: Vec2 = { x: 81, y: 38 };
const FOLDED_GAP = 8.4;

/**
 * 戴着的眼镜（撑开的贴图，assets/office/glasses_worn.png）：两片镜片中心在图里的位置正好隔着双眼的距离，
 * 图的中点对在双眼正中，所以画在头上时镜片套着眼睛。
 */
export const WORN_GLASSES = {
  sprite: "officeGlassesWorn",
  w: 48.5,
  h: 14.2,
  /** 两片镜片正中离图左上角多远（母版单位）。 */
  mid: { x: 28.35, y: 7.15 } as Vec2,
  /** 镜片（不含镜框）的半径。 */
  lens: 5.4,
} as const;

/** 双眼正中（母版静止坐标）：戴好时眼镜的中点在这里。 */
const FACE_MID: Vec2 = { x: (EYES.far.x + EYES.near.x) / 2, y: (EYES.far.y + EYES.near.y) / 2 };
const EYE_GAP = EYES.near.x - EYES.far.x;
/** 戴上、摘下时捏着的地方：靠嘴尖那一侧的折页（母版静止坐标）。 */
const HINGE: Vec2 = { x: EYES.near.x + 6.8, y: EYES.near.y - 1.2 };
/** 往上推眼镜时手指顶着的鼻梁（母版静止坐标）。 */
const BRIDGE: Vec2 = { x: FACE_MID.x, y: FACE_MID.y + 1.4 };
/** 滑下来 1 的时候，眼镜往下掉这么多（母版单位）：再多，抬眼看的时候眼睛就露到镜框外面了。 */
const SLIP_DROP = 2.4;

/** 一张贴图怎么摆：中点在 `o`，横轴、纵轴（世界 / 母版单位）。 */
export interface FaceFrame {
  o: Vec2;
  x: Vec2;
  y: Vec2;
}

const mixv = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/**
 * 眼镜：叠着放在桌上 → 捏着右边折页拎起来 → 举到脸前撑开戴上 → 摘下来叠好放回去。
 *
 * 拿在手里是普通道具；戴上的那一刻（{@link putOn}）手就松开了，之后按头的变换画（rig/solve.ts 的 HeadFrame.basis），
 * 低头、歪头、转身、被拎起来甩都不会从眼睛上滑开。从手里换到脸上不跳：`fit` 从 0 弹到 1，
 * 画面从“手里叠着的那副”连续变到“脸上撑开的那副”（{@link frame}）；摘下来反过来。
 */
export class Glasses extends Prop {
  /** 戴在谁脸上；null = 在桌上或者在手里。 */
  wearer: CharacterMotor | null = null;
  /** 0 叠着 → 1 撑开戴好。 */
  readonly fit = new Dyn1({ f: 3.6, z: 0.72, r: 0 }, 0);
  /** 在鼻子上往下滑了多少（0–1）：凑近看久了会滑，要往上推一推。 */
  readonly slip = new Dyn1({ f: 3.2, z: 0.6, r: 0 }, 0);
  slipGoal = 0;
  /** 镜片反光（0–1，自己暗下去）。 */
  glint = 0;
  /** 交到脸上那一刻，手里的折页和脸上的折页差的那一点（位置、转角）：跟着 fit 消掉。 */
  private slack: Vec2 = { x: 0, y: 0 };
  private slackTurn = 0;
  /** 最近一次戴着它的那个头：摘下来的过程里还要从这里过渡回手里。 */
  private lastHead: HeadFrame | null = null;

  constructor() {
    super({
      id: "glasses",
      sprite: "officeGlasses",
      scale: ART_SCALE,
      grip: GLASSES_GRIP,
      // 前方是从捏着的折页指向另一头：放在桌上时朝左。
      axis: Math.PI,
      home: homeOf(glassesAnchor(), -8.11, -6.69, GLASSES_GRIP),
      homeAngle: 0,
      holdAim: Math.PI,
      points: { center: FOLDED_MID },
      extent: [
        { x: 0, y: 0 },
        { x: GLASSES_SIZE.x, y: 0 },
        GLASSES_SIZE,
        { x: 0, y: GLASSES_SIZE.y },
      ],
    });
  }

  get worn(): boolean {
    return this.wearer !== null;
  }

  /** 画撑开的那副（在脸上，或者正在戴上、摘下）；否则画叠着的贴图。 */
  get open(): boolean {
    return this.worn || this.fit.y > 0.04;
  }

  /** 脸上那只折页现在在哪儿：戴、摘都是手伸到这里。 */
  static hinge(head: HeadFrame): Vec2 {
    return onHead(head, HINGE);
  }

  /** 推眼镜时手指顶的地方（跟着滑下来的眼镜走）。 */
  bridge(head: HeadFrame): Vec2 {
    return onHead(head, { x: BRIDGE.x, y: BRIDGE.y + this.slip.y * SLIP_DROP });
  }

  /** 捏着折页凑到脸上时，镜框该往哪边伸（世界方向，{@link Prop.aim}）：顺着双眼往后脑勺。 */
  static faceAim(head: HeadFrame): number {
    return head.angle + (head.mirror > 0 ? Math.PI : 0);
  }

  /** 戴上：手里的这副交到脸上（手要先到 {@link hinge}）。 */
  putOn(motor: CharacterMotor): void {
    const { head } = motor.geometry;
    const at = Glasses.hinge(head);
    this.slack = { x: this.pos.x - at.x, y: this.pos.y - at.y };
    this.slackTurn = wrapAngle(this.angle - head.angle);
    this.detach();
    this.wearer = motor;
    this.slipGoal = 0;
    this.slip.reset(0);
  }

  /** 摘下来：回到这只手里（手要先到 {@link hinge}）。 */
  takeOff(motor: CharacterMotor, side: Side): void {
    this.wearer = null;
    this.attach(motor, side);
  }

  /** 推回鼻梁上。 */
  pushUp(): void {
    this.slipGoal = 0;
    this.slip.kick(-6);
  }

  override update(dt: number, hand: Vec2 | null, facing: number): void {
    this.slip.step(dt, this.slipGoal);
    this.glint = Math.max(0, this.glint - dt * 2.6);
    this.fit.step(dt, this.worn ? 1 : 0);
    if (!this.wearer) {
      if (this.fit.y < 0.004 && Math.abs(this.fit.v) < 0.05) this.fit.reset(0);
      super.update(dt, hand, facing);
      faceFront(this, dt);
      return;
    }
    const head = this.wearer.geometry.head;
    this.lastHead = head;
    const at = Glasses.hinge(head);
    const left = Math.max(0, 1 - this.fit.y);
    this.pin({ x: at.x + this.slack.x * left, y: at.y + this.slack.y * left }, head.angle + this.slackTurn * left);
    this.fx = head.mirror;
  }

  /** 撑开的那副现在怎么摆：在叠着的贴图（手里）和脸上的位置之间按 fit 过渡。 */
  frame(): FaceFrame {
    const mirror = Math.sign(this.fx) || 1;
    const a = this.angle;
    const k = FOLDED_GAP / EYE_GAP;
    const folded: FaceFrame = {
      o: this.toWorld(FOLDED_MID),
      x: { x: Math.cos(a) * k * mirror, y: Math.sin(a) * k * mirror },
      y: { x: -Math.sin(a) * k, y: Math.cos(a) * k },
    };
    const head = this.lastHead;
    if (!head) return folded;
    const t = this.fit.y;
    return {
      o: mixv(folded.o, onHead(head, { x: FACE_MID.x, y: FACE_MID.y + this.slip.y * SLIP_DROP }), t),
      x: mixv(folded.x, head.basis.x, t),
      y: mixv(folded.y, head.basis.y, t),
    };
  }
}

/** 放在桌上的东西总是正着放：转身的时候松了手，飞回去的路上翻回正面。 */
function faceFront(prop: Prop, dt: number): void {
  if (!prop.held && prop.fx < 1) prop.fx = Math.min(1, prop.fx + dt * 9);
}

/** 眼镜贴图的锚点：桌面上眼镜正中（render/office-art.ts 的 glasses 用同一个点）。 */
function glassesAnchor(): Vec2 {
  const { lenses, ry } = OFFICE_SET.glasses;
  return { x: (lenses[0].x + lenses[1].x) / 2, y: (lenses[0].y + lenses[1].y) / 2 + ry + 0.4 };
}
