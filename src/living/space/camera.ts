import type { Vec2 } from "../core/math";

/** 三维世界点：X、Z 铺在地面上，Y 朝上。单位和摊位一样是母版 SVG 单位。 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * 正交斜视镜头（B 形态的工位）：先绕竖轴转 `yaw`，再俯视 `pitch`。
 *
 * 屏幕坐标仍是世界单位（再由视图缩放成像素），y 朝下：
 *   sx = X·cosθ + Z·sinθ
 *   sy = X·sinθ·sinφ − Z·cosθ·sinφ − Y·cosφ
 * 没有透视，所以同一件东西在哪儿都一样大，平行的桌沿画出来还是平行的。
 *
 * 地面上的点，屏幕 y 只由纵深决定（sy = −sinφ·纵深 − cosφ·高度）：越远越靠上。
 * 所以站在地面上的角色可以像摊位上一样按脚底的 y 排前后。
 */
export class ObliqueCamera {
  /** 视线方向（从镜头指向场景）。朝镜头的面，法线和它的点积为负。 */
  readonly view: Vec3;
  private readonly ct: number;
  private readonly st: number;
  private readonly cp: number;
  private readonly sp: number;

  constructor(
    readonly yaw: number,
    readonly pitch: number,
    /** 世界原点落在屏幕的哪里。 */
    readonly origin: Vec2 = { x: 0, y: 0 },
  ) {
    if (!(pitch > 0 && pitch < Math.PI / 2)) throw new Error("ObliqueCamera: pitch must be in (0, π/2)");
    this.ct = Math.cos(yaw);
    this.st = Math.sin(yaw);
    this.cp = Math.cos(pitch);
    this.sp = Math.sin(pitch);
    this.view = { x: -this.st * this.cp, y: -this.sp, z: this.ct * this.cp };
  }

  /** 世界点 → 屏幕点。 */
  project(p: Vec3): Vec2 {
    return {
      x: this.origin.x + p.x * this.ct + p.z * this.st,
      y: this.origin.y + p.x * this.st * this.sp - p.z * this.ct * this.sp - p.y * this.cp,
    };
  }

  /** 屏幕点 → 高度为 `y` 的水平面上的世界点（命中测试、把地面路径换回世界）。 */
  unproject(s: Vec2, y = 0): Vec3 {
    const a = s.x - this.origin.x;
    const b = (s.y - this.origin.y + y * this.cp) / this.sp;
    return { x: a * this.ct + b * this.st, y, z: a * this.st - b * this.ct };
  }

  /** 地面纵深：越大越远（只看地面位置，不看高度）。 */
  depth(x: number, z: number): number {
    return -x * this.st + z * this.ct;
  }

  /** 法线为 `n` 的面朝着镜头吗。 */
  faces(n: Vec3): boolean {
    return n.x * this.view.x + n.y * this.view.y + n.z * this.view.z < -1e-9;
  }

  /** 法线在屏幕上朝左还是朝右（侧面上色用：受光的一侧亮，另一侧暗）。 */
  screenSide(n: Vec3): -1 | 1 {
    return n.x * this.ct + n.z * this.st < 0 ? -1 : 1;
  }
}

/**
 * 工位的镜头：偏航 36°（桌子斜着，两个侧面都看得见），俯视只有 4°，几乎平视：
 * 桌面只剩薄薄一条，立体感全靠两个侧面。地面也几乎压成一条线，前后两排只差几个单位。
 */
export const OFFICE_CAMERA_ANGLES = { yaw: (36 * Math.PI) / 180, pitch: (4 * Math.PI) / 180 } as const;
