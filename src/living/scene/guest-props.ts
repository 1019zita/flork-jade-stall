import { Dyn1 } from "../core/dynamics";
import type { Vec2 } from "../core/math";
import type { LitterSpec } from "./effects";
import { DESK, deskSpot, pj } from "./office-set";
import { Prop, type PropSpec } from "./props";

/**
 * 同事来串门时带的东西：抱着的笔记本、一摞工单、纸飞机、一桶爆米花、礼炮、公文包（端来的咖啡是另一只杯子，见 ./desk-items.ts）。
 *
 * 都是 {@link Prop}：拿在手里时握点永远等于手的末端。出场时由戏里的脚本放进场景（OfficeScene.bring），
 * 跟着人走出画面就从场景里拿掉（OfficeScene.carriedOff）。贴图是 assets/office/guest_*.png，画法在 render/office-painter.ts。
 */

/** 手绘贴图统一是每个世界单位 10 像素。 */
const ART_SCALE = 0.1;

/** 一件东西的贴图尺寸、握点等（图像像素）；没说的按“正着拿”。 */
interface GuestPropArt {
  readonly id: string;
  readonly sprite: string;
  readonly size: Vec2;
  readonly grip: Vec2;
  /** 大件另一只手托在哪儿。 */
  readonly support?: Vec2;
  /** 前方在图里的角度、拿着时前方朝哪儿（面朝 +x）：缺省都是 0，也就是不歪。 */
  readonly axis?: number;
  readonly holdAim?: number;
  readonly points?: PropSpec["points"];
}

function specOf({ id, sprite, size, grip, support, axis = 0, holdAim = 0, points = {} }: GuestPropArt): PropSpec {
  return {
    id,
    sprite,
    scale: ART_SCALE,
    grip,
    support,
    axis,
    holdAim,
    home: { x: 0, y: 0 },
    homeAngle: 0,
    points: { center: { x: size.x / 2, y: size.y / 2 }, ...points },
    extent: [{ x: 0, y: 0 }, { x: size.x, y: 0 }, { ...size }, { x: 0, y: size.y }],
  };
}

// ---------------------------------------------------------------------------
// 笔记本电脑
// ---------------------------------------------------------------------------

/** 屏幕的四个角（贴图像素，左上起顺时针）：屏幕上的颜色画在这里面。 */
export const LAPTOP_SCREEN: readonly Vec2[] = [
  { x: 24, y: 58.7 },
  { x: 130, y: 24.4 },
  { x: 153.5, y: 125.2 },
  { x: 49.6, y: 160.5 },
];

/** 抱来求助的笔记本：掀着盖，屏幕朝着对面的人。报错是红的，改好了变绿。 */
export class Laptop extends Prop {
  /** 改好了。 */
  fixed = false;
  /** 0 报错的红 → 1 改好的绿。 */
  readonly tint = new Dyn1({ f: 3, z: 0.9, r: 0 }, 0);
  /** 敲一下键盘，屏幕闪一下（自己暗回去）。 */
  blink = 0;

  constructor() {
    super(
      specOf({
        id: "laptop",
        sprite: "guestLaptop",
        size: { x: 272, y: 223 },
        grip: { x: 112, y: 206 },
        support: { x: 34, y: 188 },
        // center：屏幕正中；seat：键盘正中（敲键盘的手落在这里）。
        points: { center: { x: 89, y: 92 }, seat: { x: 160, y: 152 } },
      }),
    );
  }

  override update(dt: number, hand: Vec2 | null, facing: number): void {
    super.update(dt, hand, facing);
    this.tint.step(dt, this.fixed ? 1 : 0);
    this.blink = Math.max(0, this.blink - dt * 5);
  }
}

// ---------------------------------------------------------------------------
// 一摞工单
// ---------------------------------------------------------------------------

/** 桌上撂工单的地方：显示器前面、杯子右边（杯柄让开一点）。 */
const PILE_AT = deskSpot(68.5, 12);
const FILES_BASE: Vec2 = { x: 83.4, y: 124.2 };

/** 实习生抱来的一摞工单，“咚”地撂在桌上；他下次交工单时一把扬了。 */
export class Files extends Prop {
  constructor() {
    super(
      specOf({
        id: "files",
        sprite: "guestFiles",
        size: { x: 169, y: 133 },
        grip: { x: 100, y: 126 },
        support: { x: 40, y: 120 },
        points: { base: FILES_BASE, top: { x: 78, y: 16 } },
      }),
    );
  }

  /** 撂在桌上时底边正中在哪儿。 */
  static readonly desk: Vec2 = pj(PILE_AT.x, DESK.h, PILE_AT.z);

  /** 从现在起，松了手就落在桌上那个地方。 */
  landOnDesk(): void {
    this.rest = this.restFor(Files.desk, 0, FILES_BASE);
    this.restAngle = 0;
  }
}

// ---------------------------------------------------------------------------
// 会飞的：纸飞机、爆米花
// ---------------------------------------------------------------------------

/** 飞在半空的一刻：握点在哪儿、前方朝哪儿（世界方向，弧度，缺省朝右）；翻着跟头的，再转过去多少（`tumble`）。 */
export interface FlightPose {
  at: Vec2;
  heading?: number;
  tumble?: number;
}

/** 扔得出去的东西（图里前方朝右）：照给定的航线飞，飞完停在最后那一点。 */
export abstract class Flyer extends Prop {
  /** 没人接，掉在地上的样子（scene/effects.ts 的小东西：掉下去，躺一会儿淡掉）。 */
  abstract readonly dropped: LitterSpec;
  private flight: { path: (t: number) => FlightPose; t: number; duration: number } | null = null;

  get flying(): boolean {
    return this.flight !== null;
  }

  /** 照 `path`（参数 0 → 1）飞 `duration` 秒；手里拿着的先松开。 */
  fly(path: (t: number) => FlightPose, duration: number): void {
    this.detach();
    this.flight = { path, t: 0, duration };
  }

  /** 停在半空的这一刻（被接住、被打断）：航线作废。 */
  land(): void {
    this.flight = null;
  }

  override get resting(): boolean {
    return this.flight === null && super.resting;
  }

  override update(dt: number, hand: Vec2 | null, facing: number): void {
    const { flight } = this;
    if (!flight || this.held) {
      this.flight = null;
      super.update(dt, hand, facing);
      return;
    }
    flight.t = Math.min(1, flight.t + dt / flight.duration);
    const { at, heading = 0, tumble = 0 } = flight.path(flight.t);
    // 往左飞就把贴图左右翻过来：总是正着的，不会肚皮朝天。
    const left = Math.cos(heading) < 0;
    this.fx = left ? -1 : 1;
    this.pin(at, (left ? heading - Math.PI : heading) + tumble);
    this.rest = { ...at };
    if (flight.t >= 1) this.flight = null;
  }
}

/** 传话的纸飞机。 */
export class PaperPlane extends Flyer {
  readonly dropped: LitterSpec = { sprite: "guestPlane", kind: "sheet", w: 19, h: 10.5, lies: 0.55, weight: 0 };

  constructor() {
    super(
      specOf({
        id: "plane",
        sprite: "guestPlane",
        size: { x: 190, y: 105 },
        grip: { x: 74, y: 62 },
        holdAim: -0.25,
        points: { tip: { x: 184, y: 60 }, center: { x: 90, y: 56 } },
      }),
    );
  }
}

/** 一桶爆米花：两只手抱着，往上一颠就蹦出来一颗。 */
export class Popcorn extends Prop {
  constructor() {
    super(
      specOf({
        id: "popcorn",
        sprite: "guestPopcorn",
        size: { x: 168, y: 244 },
        grip: { x: 116, y: 186 },
        support: { x: 44, y: 206 },
        // top：堆得最高的那几颗。
        points: { top: { x: 84, y: 30 } },
      }),
    );
  }
}

/** 一颗爆米花的几种样子（贴图和它的像素尺寸）。 */
const KERNELS: ReadonlyArray<readonly [sprite: string, w: number, h: number]> = [
  ["popcorn1", 60, 50],
  ["popcorn2", 51, 54],
  ["popcorn3", 48, 58],
];

/** 撒在地上的爆米花：和纸团一样弹几下、滚一滚。 */
export const SPILT_POPCORN: readonly LitterSpec[] = KERNELS.map(([sprite, w, h]) => ({
  sprite,
  kind: "ball",
  w: w * ART_SCALE,
  h: h * ART_SCALE,
  lies: 0.9,
  weight: 1,
}));

/** 抛出来的一颗爆米花。`look`：长哪个样子（0–1，随机给一个）。 */
export class Kernel extends Flyer {
  readonly dropped: LitterSpec;

  constructor(look: number) {
    const i = Math.min(KERNELS.length - 1, Math.floor(look * KERNELS.length));
    const [sprite, w, h] = KERNELS[i];
    super(specOf({ id: "kernel", sprite, size: { x: w, y: h }, grip: { x: w / 2, y: h / 2 } }));
    this.dropped = SPILT_POPCORN[i];
  }
}

// ---------------------------------------------------------------------------
// 礼炮、公文包
// ---------------------------------------------------------------------------

/** 庆祝时拉的礼炮：捏着尖的那头，喇叭口朝外上方。 */
export class Popper extends Prop {
  constructor() {
    super(
      specOf({
        id: "popper",
        sprite: "guestPopper",
        size: { x: 148, y: 140 },
        grip: { x: 26, y: 116 },
        axis: Math.atan2(-94, 98),
        holdAim: -0.95,
        points: { nozzle: { x: 108, y: 40 } },
      }),
    );
  }
}

/** 下班提的公文包：提着提手，包垂在下面。 */
export class Briefcase extends Prop {
  constructor() {
    super(specOf({ id: "bag", sprite: "guestBag", size: { x: 202, y: 173 }, grip: { x: 101, y: 12 } }));
  }
}
