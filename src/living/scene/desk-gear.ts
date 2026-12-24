import { Dyn1 } from "../core/dynamics";
import { clamp01, distance, sub, type Vec2 } from "../core/math";
import type { CharacterMotor } from "../motion/motor";
import type { Side } from "../rig/flork-model";
import { DESK, KEYBOARD, MONITOR, pj } from "./office-set";

/**
 * 桌上两件能挪动的大家伙：显示器能转过去，键盘能拉走。
 *
 * 平常它们就是布景，都朝着他。只有趁他睡着、同事站在桌子右边替他干活的时候才动（cast/office/nightshift.ts）：
 * 显示器转过来朝着同事，这时候镜头才看得见屏幕；键盘从他脸底下抽出来，拉到同事跟前。
 * 同事干完就都放回去；半路被打断，东西就留在那儿，等他醒了自己收拾（motion/office-discover.ts）。
 */

// ---------------------------------------------------------------------------
// 显示器
// ---------------------------------------------------------------------------

/** 显示器绕着转的那根竖轴（屏幕 x），和侧边离轴多远、手推着的地方有多高。 */
const AXIS_X = pj(MONITOR.x, DESK.h, MONITOR.z).x;
const HALF_WIDTH = 20.6;
const PUSH_Y = 124;
/** 转过去：推一把，自己转过去，停的时候微微一晃。 */
const SWING = { f: 0.72, z: 0.74, r: 0 };

export class DeskMonitor {
  /** 要转向镜头（朝着桌子右边的同事）；平常背对镜头，屏幕朝着他。 */
  facesOut = false;
  /** 0 朝着他 → 1 朝着镜头。 */
  private readonly swing = new Dyn1(SWING, 0);

  /** 转到哪边了：1 背对镜头，-1 正对镜头。两边都是同一块板，左右压扁多少就是它。 */
  get turn(): number {
    return Math.cos(Math.PI * this.swing.y);
  }

  /** 正在转。 */
  get turning(): boolean {
    return Math.abs(this.swing.y - (this.facesOut ? 1 : 0)) > 0.004 || Math.abs(this.swing.v) > 0.02;
  }

  /** 转到了该朝的那一边（还在微微晃也算）。 */
  get settled(): boolean {
    return Math.abs(this.swing.y - (this.facesOut ? 1 : 0)) < 0.12;
  }

  /** 正好侧过来，只剩一条窄边。 */
  get edgeOn(): boolean {
    return Math.abs(this.turn) < 0.2;
  }

  /** 屏幕上靠 `side` 那边（-1 左、1 右）的侧边现在在哪儿：要转它，手就推着这里。 */
  edge(side: -1 | 1): Vec2 {
    return { x: AXIS_X + side * HALF_WIDTH * Math.abs(this.turn), y: PUSH_Y };
  }

  /** 背板上的一点（背对镜头时的世界坐标）转到现在在哪儿。 */
  carry(x: number): number {
    return AXIS_X + (x - AXIS_X) * this.turn;
  }

  step(dt: number): void {
    this.swing.step(dt, this.facesOut ? 1 : 0);
    if (!this.turning) this.swing.reset(this.facesOut ? 1 : 0);
  }
}

// ---------------------------------------------------------------------------
// 键盘
// ---------------------------------------------------------------------------

/**
 * 键盘拉到同事跟前时搁在哪儿（三维地面坐标）：贴着桌子右边那条长边，还是顺着原来的方向放，
 * 站在桌子右边的人正好横着打。
 */
const PULLED = { x: 58, z: 15 } as const;
const AT_HOME = pj(KEYBOARD.x, DESK.h, KEYBOARD.z);
const AWAY = sub(pj(PULLED.x, DESK.h, PULLED.z), AT_HOME);
/** 攥着它的右头拉、推：握点在哪儿（在他跟前时的世界坐标）。 */
const HANDLE = pj(KEYBOARD.x + KEYBOARD.width * 0.8, DESK.h + KEYBOARD.height * 0.8, KEYBOARD.z + KEYBOARD.length - 1.5);
/** 手离握点这么远，就是没攥住。 */
const SLIPPED = 9;

/** 键帽顶面上的一点，键盘在他跟前时：`t` 顺着键盘长边（屏幕上从左到右 0 → 1），`k` 顺着宽边。 */
export function keyAt(t: number, k: number): Vec2 {
  return pj(KEYBOARD.x + KEYBOARD.width * k, DESK.h + KEYBOARD.height, KEYBOARD.z + KEYBOARD.length * t);
}

export class DeskKeyboard {
  /** 从他跟前拉到桌子右边，拉了几成。拉动它的只有手（见 {@link hold}），松了手就停在那儿。 */
  pull = 0;
  /** 谁的哪只手攥着它，攥住那一刻手离握点差多少。 */
  private grip: { motor: CharacterMotor; side: Side; off: Vec2 } | null = null;

  /** 比在他跟前时挪了多少。 */
  get offset(): Vec2 {
    return { x: AWAY.x * this.pull, y: AWAY.y * this.pull };
  }

  /** 离开他跟前了（画的时候挪到杯子、鼠标前面：它是从桌子近的这一边拉过去的）。 */
  get moved(): boolean {
    return this.pull > 0.02;
  }

  get held(): boolean {
    return this.grip !== null;
  }

  /** 握点现在在哪儿；`pull` 给了就是拉到那么远的时候。 */
  handle(pull = this.pull): Vec2 {
    return { x: HANDLE.x + AWAY.x * pull, y: HANDLE.y + AWAY.y * pull };
  }

  /** 键帽上的一点现在在哪儿；`pull` 给了就是拉到那么远的时候。 */
  keyAt(t: number, k: number, pull = this.pull): Vec2 {
    const p = keyAt(t, k);
    return { x: p.x + AWAY.x * pull, y: p.y + AWAY.y * pull };
  }

  /** 攥住：从这时起手往哪边走，它就跟着往哪边滑（手要先到 {@link handle}）。 */
  hold(motor: CharacterMotor, side: Side): void {
    this.grip = { motor, side, off: sub(motor.handEnd(side), this.handle()) };
  }

  release(): void {
    this.grip = null;
  }

  step(): void {
    const { grip } = this;
    if (!grip) return;
    const hand = sub(grip.motor.handEnd(grip.side), grip.off);
    const to = clamp01((hand.x - HANDLE.x) / AWAY.x);
    // 桌子被拖走了、人被拎走了：手离得太远，就从手里滑脱，停在原地。
    if (distance(hand, this.handle(to)) > SLIPPED) this.grip = null;
    else this.pull = to;
  }
}

// ---------------------------------------------------------------------------
// 屏幕上的代码
// ---------------------------------------------------------------------------

/** 屏幕上的一行代码：几个词各从哪儿到哪儿（占屏幕宽的几成）。 */
export type CodeRow = ReadonlyArray<readonly [number, number]>;

/** 转过来以后看得见的几行。前面空出来的一条是行首的小勾、小叉。 */
export const CODE_ROWS: readonly CodeRow[] = [
  [[0.17, 0.4], [0.45, 0.68]],
  [[0.25, 0.5], [0.55, 0.63], [0.68, 0.9]],
  [[0.25, 0.36], [0.41, 0.74]],
  [[0.33, 0.57], [0.62, 0.84]],
  [[0.33, 0.45], [0.5, 0.72]],
  [[0.17, 0.29], [0.34, 0.56]],
];

/** 屏幕上这几行改到哪儿了：改好的是绿的，还没改的是红的，正改着的那行从左往右一点点变绿。 */
export class CodeScreen {
  /** 改好了几行（带小数：正改着的这行改了多少）。 */
  fixed = 0;

  /** 第 `row` 行改了多少（0–1）。 */
  done(row: number): number {
    return clamp01(this.fixed - row);
  }

  /** 正在改哪一行；都改完了是最后一行。 */
  get row(): number {
    return Math.min(CODE_ROWS.length - 1, Math.floor(this.fixed + 1e-6));
  }

  /** 又是一屏红的。 */
  reset(): void {
    this.fixed = 0;
  }
}
