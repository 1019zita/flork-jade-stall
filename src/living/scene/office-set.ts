import type { Vec2 } from "../core/math";
import { ObliqueCamera, OFFICE_CAMERA_ANGLES, type Vec3 } from "../space/camera";
import { boxFaces, WORLD_BASIS, yawBasis, type Basis, type Extent, type Face } from "../space/solids";

/**
 * 工位（B 形态）的布景：桌子、转椅、显示器、键盘、杯子、眼镜……都是三维的方块和圆柱，用斜视镜头投影到世界坐标里。
 * 尺寸和摆放照定稿的草图；镜头偏航 36°、俯视 4°，几乎平视（见 OFFICE_CAMERA_ANGLES）。
 *
 * 三维坐标（单位同世界）：X、Z 铺在地上，Y 朝上。桌子占 X 0…70、Z 0…115，桌角 (70, 0) 离镜头最近，
 * 桌子左侧的长边（X = 0）是主角坐的那一边，下面是空的（放腿）；显示器背对镜头，屏幕朝着他。
 *
 * 这里只有几何，没有画布。场景用它做命中测试、定座位和桌沿分界线；画上去的是手绘贴图（render/office-art.ts），
 * 贴在这里算出来的位置上。几何本身也能画成平涂 + 墨线的草图（render/office-sketch.ts）：
 * 出图时给生图模型当结构参考，贴图缺了也拿它顶上。
 */

/** 三维原点 (0, 0, 0)（桌子左前角着地处）在世界里的位置。 */
export const OFFICE_ORIGIN: Vec2 = { x: 150, y: 200 };
export const OFFICE_CAMERA = new ObliqueCamera(OFFICE_CAMERA_ANGLES.yaw, OFFICE_CAMERA_ANGLES.pitch, OFFICE_ORIGIN);
/** 俯视角的正弦、余弦：地面上的圆投影成扁 sinφ 倍的椭圆；高 h 的东西在屏幕上高 h·cosφ。 */
export const SIN_PITCH = Math.sin(OFFICE_CAMERA_ANGLES.pitch);
export const COS_PITCH = Math.cos(OFFICE_CAMERA_ANGLES.pitch);

export const pj = (x: number, y: number, z: number): Vec2 => OFFICE_CAMERA.project({ x, y, z });
const p3 = (p: Vec3): Vec2 => OFFICE_CAMERA.project(p);
const deg = (d: number): number => (d * Math.PI) / 180;

/** 桌子：宽（X）、长（Z）、高、桌板厚。 */
export const DESK = { w: 70, d: 115, h: 50, t: 4 } as const;
/** 转椅座面高度。 */
export const SEAT_HEIGHT = 20;

/** 转椅的位置和姿态：坐着的人蹬着它前后滑（{@link rolledChair}），往后靠时靠背跟着仰。 */
export interface ChairPose {
  /** 底座中心（地面）。 */
  x: number;
  z: number;
  /** 坐的人面朝的方向：+X 为 0，+Z 为 90°。靠背在反方向（他身后）。 */
  psi: number;
  /** 靠背后仰（弧度）。 */
  recline: number;
  /**
   * 椅子转到哪边了：1 朝着桌子，-1 转过去背对着桌子（身后来了人），中间值是正在转。
   * 和角色转身同一套画法：绕底座中心左右翻面（贴图只有朝着桌子的这一张）。
   */
  turn: number;
}

/**
 * 家的位置就是敲键盘的距离：两条胳膊差不多平行地伸向键盘，肘弯成舒舒服服的一个角，正好悬在桌沿上面一点。
 * 再近，胳膊折得太紧、肘掉到桌沿底下；再远，就得伸直了去够。
 */
export const CHAIR_HOME: ChairPose = { x: -42, z: 19.5, psi: deg(5), recline: 0.06, turn: 1 };
/** 坐下时身体底边中点落在座面中心往前这么远处。 */
const SIT_FORWARD = 6;

/** 转椅从家的位置往桌子滑了 `roll`（负数往后退），靠背后仰 `recline`，转到 `turn`。 */
export function rolledChair(roll: number, recline = CHAIR_HOME.recline, turn = 1): ChairPose {
  const { x, z, psi } = CHAIR_HOME;
  return { x: x + roll * Math.cos(psi), z: z + roll * Math.sin(psi), psi, recline, turn };
}

/** 转椅滑过 1 个单位，坐着的人在屏幕上横着挪多少。 */
export const ROLL_ACROSS = pj(Math.cos(CHAIR_HOME.psi), 0, Math.sin(CHAIR_HOME.psi)).x - OFFICE_ORIGIN.x;

/** 转椅底座中心着地处（屏幕坐标）：转椅贴图的锚点。 */
export function chairBase(chair: ChairPose): Vec2 {
  return pj(chair.x, 0, chair.z);
}

/** 坐在朝着桌子的这把椅子上时身体底边中点的三维位置（椅子转过去以后见 {@link SIT_ACROSS}）。 */
export function seatPoint(chair: ChairPose): Vec3 {
  return { x: chair.x + SIT_FORWARD * Math.cos(chair.psi), y: SEAT_HEIGHT, z: chair.z + SIT_FORWARD * Math.sin(chair.psi) };
}

/** 坐着的人在底座中心前面多远（屏幕上横着量）：他面朝哪边，就在哪边。 */
export const SIT_ACROSS = OFFICE_CAMERA.project(seatPoint(CHAIR_HOME)).x - chairBase(CHAIR_HOME).x;

/** 椅子转到 `turn` 时左右翻面的系数：正转到侧面时压得再扁也留一条边。 */
export const chairFlip = (turn: number): number => (Math.abs(turn) < 0.08 ? (turn < 0 ? -0.08 : 0.08) : turn);

/**
 * 桌上的一个位置，按屏幕上的横向位置和纵深给：`across` 是离桌子左前角（三维原点）往右多远（屏幕 x），
 * `depth` 是纵深（camera.depth，越大越远）。镜头几乎平视，桌上的东西在屏幕上差不多排在同一条线上，
 * 纵深只差出零点几个单位的高低：左右叠在一起就糊成一团。所以先在屏幕上从左到右排好，再换回桌面坐标。
 */
export function deskSpot(across: number, depth: number): { x: number; z: number } {
  const c = Math.cos(OFFICE_CAMERA_ANGLES.yaw);
  const s = Math.sin(OFFICE_CAMERA_ANGLES.yaw);
  return { x: across * c - depth * s, z: across * s + depth * c };
}

/**
 * 桌上东西的摆放（三维地面坐标）。屏幕上从左到右：眼镜（他右手边、桌子近端的边上）、键盘、鼠标（在键盘右头前面）、
 * 杯子（在显示器前面）、显示器后面垂下去的线、一叠便利贴（笔压在上面）。
 * 键盘顺着桌子长边斜放在他肚子前面。
 * 眼镜和杯子他要伸手拿，手臂只有 32 长：眼镜就搁在手边，离镜头比他还近，整个画在他身前（render/office-painter.ts）——
 * 黑镜框衬着他的白身子才看得清，放到显示器底座前面就只剩两个蓝圆点；杯子滑近一点椅子、稍微弯腰够得到，
 * 又不能再往左，他趴着睡的时候脑袋和手要落在杯子左边。
 */
export const KEYBOARD = { x: 3, z: 30, width: 9, length: 30, height: 2.2 } as const;
export const MONITOR = { x: 24, z: 68, psi: deg(155) } as const;
export const MOUSE = deskSpot(42.5, 6);
/** 叠好放在桌上的眼镜（凑近看屏幕时戴上，见 ./desk-items.ts）。 */
export const GLASSES = deskSpot(13.2, 7);
export const MUG = deskSpot(52, 14);
/** 一叠便利贴（方块，转了一点），笔压在上面：控制台的隐藏入口。 */
export const NOTE_PAD = { ...deskSpot(109, 50), size: 11, height: 6, psi: deg(12) } as const;
/** 显示器的线从桌子右侧（X = 桌宽）这里垂下去：在眼镜右边、便利贴左边的空当里。 */
const CABLE_DROP_Z = 45;

// ---------------------------------------------------------------------------
// 颜色（和草图一致）
// ---------------------------------------------------------------------------

export const INK = "#17171a";

/** 方块三种朝向的面的颜色：顶面、朝左的侧面、朝右的侧面。 */
export interface Tones {
  top: string;
  left: string;
  right: string;
}

export const WOOD: Tones = { top: "#ece7dc", left: "#ddd5c3", right: "#c6bba6" };
export const DARK: Tones = { top: "#55595f", left: "#3d4146", right: "#2f3236" };
export const KEYS: Tones = { top: "#d7dbe0", left: "#b8bec6", right: "#a3aab3" };
export const CHAIR_TONES: Tones = { top: "#5f656d", left: "#484d54", right: "#393d43" };
export const PAD_TONES: Tones = { top: "#fff3b0", left: "#ffe27a", right: "#f0cd57" };

// ---------------------------------------------------------------------------
// 几何
// ---------------------------------------------------------------------------

/** 一个方块：朝镜头的面（屏幕坐标）、配色、墨线粗细。 */
export interface Solid {
  faces: Face[];
  tones: Tones;
  width: number;
}

const solid = (basis: Basis, extent: Extent, tones: Tones, width = 1.3): Solid => ({ faces: boxFaces(OFFICE_CAMERA, basis, extent), tones, width });

export interface Segment {
  a: Vec2;
  b: Vec2;
}

/** 桌子：地上的影子、四块板（远端挡板、右侧挡板、近端挡板、桌面，按画的顺序）和两道装饰线。 */
export interface DeskGeometry {
  shadow: Vec2[];
  boxes: Solid[];
  lines: Array<Segment & { color: string }>;
  /** 桌面顶面的四个角（左前、右前、右后、左后）。 */
  top: Vec2[];
}

function deskGeometry(): DeskGeometry {
  const { w, d, h, t } = DESK;
  return {
    shadow: [pj(-1, 0, -2), pj(w + 4, 0, -2), pj(w + 4, 0, d + 1), pj(-1, 0, d + 1)],
    boxes: [
      solid(WORLD_BASIS, [3, w - 3, 0, h - t, d - 6, d - 3], WOOD),
      solid(WORLD_BASIS, [w - 6, w - 3, 6, h - t, 3, d - 3], WOOD),
      solid(WORLD_BASIS, [3, w - 3, 0, h - t, 3, 6], WOOD),
      solid(WORLD_BASIS, [0, w, h - t, h, 0, d], WOOD),
    ],
    lines: [
      { a: pj(6, 7, 2.9), b: pj(w - 6, 7, 2.9), color: "#9b917d" },
      { a: pj(w - 2.9, 12, 8), b: pj(w - 2.9, 12, d - 8), color: "#8f8571" },
    ],
    top: [pj(0, h, 0), pj(w, h, 0), pj(w, h, d), pj(0, h, d)],
  };
}

/** 转椅：底座（五条腿、轮子）、气杆、连杆、靠背、座面（按画的顺序）。 */
export interface ChairGeometry {
  shadow: { c: Vec2; rx: number; ry: number };
  hub: Vec2;
  legs: Vec2[];
  wheels: Vec2[];
  lift: Segment;
  /** 座面底下伸到靠背里的连杆：在靠背后面，椅子空着时也只在座面和靠背之间露出一小截。 */
  bar: Segment;
  backrest: Solid;
  seat: Solid;
  /** 靠背顶边的正中（外套搭在这里）。 */
  backTop: Vec2;
}

export function chairGeometry(pose: ChairPose): ChairGeometry {
  const T = yawBasis(pose.x, pose.z, pose.psi);
  // 靠背绕座面后沿的一根横轴后仰。
  const pu = -21;
  const py = SEAT_HEIGHT + 1;
  const r = pose.recline;
  const TB: Basis = (u, y, v) => {
    const du = u - pu;
    const dy = y - py;
    return T(pu + du * Math.cos(r) - dy * Math.sin(r), py + du * Math.sin(r) + dy * Math.cos(r), v);
  };
  const ends: Vec3[] = [];
  for (let k = 0; k < 5; k += 1) {
    const a = (k * 2 * Math.PI) / 5 + 0.3;
    ends.push(T(Math.cos(a) * 19, 3, Math.sin(a) * 19));
  }
  return {
    shadow: { c: pj(pose.x, 0, pose.z), rx: 20, ry: 20 * SIN_PITCH * 1.1 },
    hub: p3(T(0, 5, 0)),
    legs: ends.map(p3),
    wheels: ends.map((e) => p3({ ...e, y: 1.6 })),
    lift: { a: p3(T(0, 5, 0)), b: p3(T(0, SEAT_HEIGHT - 5, 0)) },
    bar: { a: p3(T(-12, SEAT_HEIGHT - 3, 0)), b: p3(TB(-26, SEAT_HEIGHT + 13, 0)) },
    backrest: solid(TB, [-27, -23, SEAT_HEIGHT + 9, SEAT_HEIGHT + 46, -17, 17], CHAIR_TONES),
    seat: solid(T, [-22, 22, SEAT_HEIGHT - 5, SEAT_HEIGHT, -19, 19], CHAIR_TONES),
    backTop: p3(TB(-25, SEAT_HEIGHT + 46, 0)),
  };
}

/** 显示器（背对镜头）：底座、屏幕、立柱、后壳（按画的顺序），后壳上的散热条和挂板，两根垂到地上的线，屏幕漏出来的光。 */
export interface MonitorGeometry {
  parts: Solid[];
  vents: Segment[];
  plate: Vec2[];
  /** 每根线的控制点（画成平滑曲线）。 */
  cables: Vec2[][];
  /** 屏幕光：从朝着主角的那条边漏出来（颜色跟着屏幕上的状态走，见 ./office-work.ts）。 */
  glow: { c: Vec2; r: number };
}

function monitorGeometry(): MonitorGeometry {
  const m = MONITOR;
  const T = yawBasis(m.x, m.z, m.psi);
  const H = DESK.h;
  const P = (u: number, y: number, v: number): Vec2 => p3(T(u, y, v));
  const vents: Segment[] = [];
  for (let k = 0; k < 7; k += 1) {
    const v = -9 + k * 3;
    vents.push({ a: P(-7.55, H + 30.5, v), b: P(-7.55, H + 27, v) });
  }
  const edge = P(1.6, H + 24, 23);
  return {
    parts: [
      solid(T, [-9, 7, H, H + 1.6, -11, 11], DARK),
      solid(T, [-1.5, 1.6, H + 8, H + 41, -23, 23], DARK),
      solid(T, [-5.5, -2.2, H + 1.6, H + 18, -3, 3], DARK),
      solid(T, [-7.5, -1.5, H + 14, H + 33, -13, 13], DARK),
    ],
    vents,
    plate: [P(-7.6, H + 17, -5), P(-7.6, H + 17, 5), P(-7.6, H + 24, 5), P(-7.6, H + 24, -5)],
    cables: monitorCables(),
    glow: { c: { x: edge.x - 6, y: edge.y }, r: 30 },
  };
}

/**
 * 显示器的线：从后壳出来，沿桌面走到桌子右侧，翻过桌沿差不多笔直地垂到地上。
 * `turn`：显示器转到哪边了（1 背对镜头，-1 正对镜头）：线从后壳出来的那一头跟着转，垂下去的那一头不动。
 */
export function monitorCables(turn = 1): Vec2[][] {
  const m = MONITOR;
  const T = yawBasis(m.x, m.z, m.psi);
  const H = DESK.h;
  const z0 = CABLE_DROP_Z;
  return [-4, 3].map((dv) => [
    p3(T(-6.5 * turn, H + 15, dv * turn)),
    p3(T(-12 * turn, H + 1, dv * turn)),
    pj(DESK.w, H + 0.3, z0 + dv),
    pj(DESK.w + 1.4, H - 12, z0 - 1 + dv),
    pj(DESK.w + 2, 14, z0 - 2.5 + dv * 1.3),
    pj(DESK.w + 2.4, 0.5, z0 - 5 + dv * 1.6),
  ]);
}

/** 键盘：一块扁方块，顶面上画几道键缝。 */
export interface KeyboardGeometry {
  body: Solid;
  seams: Segment[];
}

function keyboardGeometry(): KeyboardGeometry {
  const { x, z, width: W, length: L, height } = KEYBOARD;
  const y = DESK.h;
  const top = y + height + 0.05;
  const seams: Segment[] = [];
  for (const t of [0.3, 0.55, 0.8]) seams.push({ a: pj(x + W * t, top, z + 0.8), b: pj(x + W * t, top, z + L - 0.8) });
  for (let i = 1; i < 10; i += 1) {
    const zz = z + (i * L) / 10;
    seams.push({ a: pj(x + 0.8, top, zz), b: pj(x + W - 0.8, top, zz) });
  }
  return { body: solid(WORLD_BASIS, [x, x + W, y, y + height, z, z + L], KEYS, 1.1), seams };
}

/** 杯子：竖着的圆柱（杯口、杯底的中心，半径），咖啡面，杯柄。 */
export interface MugGeometry {
  top: Vec2;
  bottom: Vec2;
  r0: number;
  r1: number;
  /** 地面上的圆投影出来扁成多少（椭圆的竖半径 = 半径 × flat）。 */
  flat: number;
  coffee: number;
  height: number;
}

function mugGeometry(): MugGeometry {
  const height = 9;
  return { top: pj(MUG.x, DESK.h + height, MUG.z), bottom: pj(MUG.x, DESK.h, MUG.z), r0: 4.3, r1: 4.5, flat: SIN_PITCH, coffee: 3.6, height };
}

/** 鼠标（无线的）：趴在桌面上的一个小圆包，`body` 是它着桌的中心。 */
export interface MouseGeometry {
  body: Vec2;
}

/** 一叠便利贴：一个扁方块，侧面几道纸页的缝；笔压在上面。 */
export interface NotePadGeometry {
  pad: Solid;
  /** 侧面上的纸页缝。 */
  sheets: Segment[];
  pen: { body: Segment; tip: Segment };
}

function notePadGeometry(): NotePadGeometry {
  const { x, z, size, height, psi } = NOTE_PAD;
  const T = yawBasis(x, z, psi);
  const H = DESK.h;
  const half = size / 2;
  const pad = solid(T, [-half, half, H, H + height, -half, half], PAD_TONES, 1.1);
  const sheets: Segment[] = [];
  for (const face of pad.faces) {
    if (face.tone === "top") continue;
    // 竖着的面：四个角按 y 分出底边、顶边，在中间几个高度上连一道缝。
    const byY = [...face.points].sort((a, b) => b.y - a.y);
    const bottom = byY.slice(0, 2).sort((a, b) => a.x - b.x);
    const top = byY.slice(2).sort((a, b) => a.x - b.x);
    for (const t of [0.3, 0.55, 0.8]) {
      sheets.push({ a: lerp2(bottom[0], top[0], t), b: lerp2(bottom[1], top[1], t) });
    }
  }
  const P = (u: number, y: number, v: number): Vec2 => p3(T(u, y, v));
  const y = H + height + 0.8;
  return {
    pad,
    sheets,
    pen: { body: { a: P(-half + 0.5, y, 1.5), b: P(half - 0.5, y, -1.5) }, tip: { a: P(half - 2.8, y, -0.7), b: P(half - 0.5, y, -1.5) } },
  };
}

const lerp2 = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/**
 * 叠好立在桌上的眼镜：镜腿折起来垫在后面，两片镜片立着、朝着镜头（平视时平放的眼镜只剩一条线，立着才认得出来）。
 * 两片镜片（椭圆）、鼻梁、从镜框外侧折到下面的镜腿。
 */
export interface GlassesGeometry {
  lenses: Vec2[];
  rx: number;
  ry: number;
  bridge: Segment;
  temples: Segment[];
}

function glassesGeometry(): GlassesGeometry {
  const { x, z } = GLASSES;
  const r = 3.3;
  // 镜片往后仰一点，看上去比正圆矮。
  const ry = r * 0.82;
  const y = DESK.h + ry + 0.4;
  // 两片镜片沿屏幕水平方向（三维里的 (cos36°, sin36°)）排开。
  const c = Math.cos(OFFICE_CAMERA_ANGLES.yaw);
  const s = Math.sin(OFFICE_CAMERA_ANGLES.yaw);
  const half = 4.2;
  const lenses = [pj(x - c * half, y, z - s * half), pj(x + c * half, y, z + s * half)];
  const deskY = pj(x, DESK.h, z).y;
  const fold = (p: Vec2, dx: number): Segment => ({ a: { x: p.x + dx, y: p.y - ry * 0.15 }, b: { x: p.x + dx * 0.35, y: deskY - 0.2 } });
  return {
    lenses,
    rx: r,
    ry,
    bridge: { a: { x: lenses[0].x + r * 0.95, y: lenses[0].y - ry * 0.3 }, b: { x: lenses[1].x - r * 0.95, y: lenses[1].y - ry * 0.3 } },
    temples: [fold(lenses[0], -r), fold(lenses[1], r)],
  };
}

/** 整套布景静止时的几何（只算一次）。转椅以后会动，所以按姿态现算。 */
export interface OfficeSet {
  desk: DeskGeometry;
  monitor: MonitorGeometry;
  keyboard: KeyboardGeometry;
  mug: MugGeometry;
  mouse: MouseGeometry;
  notePad: NotePadGeometry;
  glasses: GlassesGeometry;
}

export const OFFICE_SET: OfficeSet = {
  desk: deskGeometry(),
  monitor: monitorGeometry(),
  keyboard: keyboardGeometry(),
  mug: mugGeometry(),
  mouse: { body: pj(MOUSE.x, DESK.h, MOUSE.z) },
  notePad: notePadGeometry(),
  glasses: glassesGeometry(),
};

/**
 * 站在屏幕 y = `floorY` 那一排地面上的人，和他同一纵深处桌面那一层的屏幕 y：
 * 桌面（和桌上的东西）画在这条线以下的部分离镜头比他近，以上的部分比他远。
 */
export function deskTopYAtFloor(floorY: number): number {
  return floorY - DESK.h * COS_PITCH;
}
