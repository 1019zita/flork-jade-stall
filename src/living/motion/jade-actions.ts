/**
 * 赌石摊老板的营业动作：看石 → 擦窗 → 切石 → 加工成品（逐道工序）→ 上托盘展示 → 收摊换料。
 *
 * 结果分支不是“按结果挑一段动画播放”，而是每一步都读这块料本身（createStone 一次抽样定终身）：
 * - 看石：皮壳（松花、蟒带、裂）与透光（appraise）→ 老板心里的把握，带看走眼的误差；
 * - 擦窗：窗下那一点的真实材质（readWindow）。浅窗只见雾、磨深才见色——“窗口会骗人”；
 * - 切石：切法来自结果定义（对半、切片、斜切开窗、多面），切面、两半、反应都出自同一块料；
 * - 加工：按配方逐道工序推进成品状态；取料位置挑切面上颜色最好的地方，成品颜色就是那一块的颜色。
 *   废石走清扫分支，裂料走敲解挑拣分支。每道工序完成才记账，被打断后从断点接着做。
 *
 * 另有两个和营业无关、但离不开摊位上工具的小动作：打灯瞄一眼、拿放大镜瞧瞧（大脑空闲时抽到）。
 *
 * 脚本只“下目标、等条件”：手去哪、道具指向哪、工件的哪个状态量往哪推，从不逐帧写坐标。
 */
import { SPRING, type SpringSpec } from "../core/dynamics";
import { add, clamp, distance, mix, pointInPolygon, rotate, sub, type Vec2 } from "../core/math";
import { RECIPES, type ProductKind, type StageId } from "../jade/catalog";
import { area, bounds, distanceToEdge, splitPolygon, type Polygon } from "../jade/geometry";
import { appraise, chooseRecipe, interiorAt, mixRGB, readWindow, rgbString, skinAt, type WindowVerdict } from "../jade/material";
import { JadePiece, type GroundWindow, type Mark } from "../jade/piece";
import { productShape } from "../jade/products";
import type { Prop } from "../scene/props";
import { CUTTER_ON_TABLE, LAYOUT, dealSpots, type Deal, type StallScene } from "../scene/stall-scene";
import { until, type Script, type Wait } from "./actions";
import { cleanup, expr, grab, holdLocal, place, reach, walkTo, type ActorContext } from "./action-library";

type Check = Generator<Wait, boolean, number>;

/** 摊位上的动作接触到的一切：场景是赌石摊本身（工具、工件、营业进度）。 */
export type StallContext = ActorContext<StallScene>;

// ---------------------------------------------------------------------------
// 布局（只在这里出现一次）
// ---------------------------------------------------------------------------

/** 切石时站的位置：右手按得到托槽里的石头，左手扶得到电机箱。 */
const CUT_STANCE_X = 138;
/** 新原石在桌下货架上的位置（伸手到桌布后面去拿）。 */
const SHELF_STONE: Vec2 = { x: 156, y: LAYOUT.shelfY - 2 };
/** 拿着小工具走路时手的位置（局部）：端在胸前，上臂垂着、前臂往前。 */
const CARRY: Vec2 = { x: 44, y: -41 };
/** 站在离桌上的东西多远处伸手去拿：手落在肩膀斜前方，肘弯着就够到了（贴着站，手就得折回自己肩膀底下）。 */
const PICK_STANCE = 44;
/** 端着石头、成品走路时手的位置（局部）：比小工具高一点，不磕着桌沿。 */
const HOLD_STONE: Vec2 = { x: 45, y: -51 };
/** 加工中的成品坯放在这里（切石机收起后的空位）。 */
const PRODUCT_SPOT: Vec2 = { x: 150, y: 178 };
/** 工具跟随路径时的弹簧：比持物更硬，笔尖不拖后腿。 */
const TRACE: SpringSpec = { f: 5.5, z: 1, r: 0 };

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

/** 在 `seconds` 秒内把 t 从 0 推到 1，每帧回调（t, 本帧 dt）。 */
function* tween(seconds: number, apply: (t: number, dt: number) => void): Script {
  let elapsed = 0;
  apply(0, 0);
  while (elapsed < seconds) {
    const dt: number = yield null;
    elapsed += dt;
    apply(Math.min(1, elapsed / seconds), dt);
  }
}

const ease = (t: number): number => t * t * (3 - 2 * t);

/** 只是等待，但视线一直跟着一个会动的点。 */
function* watch(ctx: StallContext, at: () => Vec2, seconds: number): Script {
  yield* tween(seconds, () => ctx.motor.lookAt(at()));
}

function crouch(ctx: StallContext, depth: number | null): void {
  ctx.motor.override("crouch", depth);
}

/** 工件底部中心（局部原点）的世界坐标。 */
function baseOf(piece: JadePiece): Vec2 {
  return piece.toWorld({ x: 0, y: 0 });
}

/** 工件看得见的那一面的中心（切面转正时取切面中点）。 */
function centerOf(piece: JadePiece): Vec2 {
  if (piece.face && piece.turnGoal > 0.5) return piece.toWorld(piece.face.mid);
  return piece.point("center");
}

/** 折线上按弧长比例 t 取点。 */
function pointAlong(pts: readonly Vec2[], t: number): Vec2 {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (pts.length === 1) return { ...pts[0] };
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  let left = clamp(t, 0, 1) * total;
  for (let i = 1; i < pts.length; i += 1) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (left <= seg || i === pts.length - 1) return mix(pts[i - 1], pts[i], seg > 0 ? Math.min(1, left / seg) : 0);
    left -= seg;
  }
  return { ...pts[pts.length - 1] };
}

const closed = (poly: readonly Vec2[]): Vec2[] => [...poly, poly[0]];

/** 收尾：通用收尾 + 营业道具的善后（被打断时同样执行）。 */
function jadeCleanup(ctx: StallContext): void {
  const { stage: scene } = ctx;
  cleanup(ctx);
  // 搬到一半被打断的桌下道具与工件：静止位置还在货架上的，就让它回到桌布后面。
  for (const prop of scene.allProps()) {
    if (!prop.held && prop.rest.y > LAYOUT.frontEdgeY) prop.stowed = true;
  }
  for (const piece of scene.pieces) piece.backlit = false;
  // 展示时握点挪到了托盘中心；被打断后恢复成端头握点（静止位置随之平移，不会跳）。
  const tray = scene.props.tray;
  if (!tray.held && (tray.grip.x !== 0 || tray.grip.y !== 0)) tray.regrip({ x: 0, y: 0 });
}

/** 拿起工件：手扣在看得见那一面的中心（卡通里“手贴着石头”就是拿着）。够不到返回 false。 */
function* pickUp(ctx: StallContext, piece: JadePiece, dip = 6): Check {
  const c = piece.face && piece.turnGoal > 0.5 ? piece.face.mid : piece.spec.points.center;
  if (c) piece.regrip(c);
  ctx.motor.lookAt(centerOf(piece));
  crouch(ctx, dip);
  const ok = yield* grab(ctx, "R", piece);
  crouch(ctx, null);
  if (ok) {
    piece.seated = null;
    piece.stowed = false;
  }
  return ok;
}

/** 把工件放到台面 `at`（底部中心落点）。 */
function* setDown(ctx: StallContext, piece: JadePiece, at: Vec2, angle = 0, dip = 6): Script {
  piece.restAngle = angle;
  piece.rest = piece.restFor(at, angle);
  crouch(ctx, dip);
  yield* place(ctx, "R", piece);
  crouch(ctx, null);
}

/**
 * 放到桌下货架上（不把手抬回桌面上方）。手连同东西先整个越过桌沿、换到桌布后面，再往下放：
 * 东西是从桌沿后面沉下去的，不会在桌布前面落到“货架位置”再突然消失。
 */
function* drop(ctx: StallContext, side: "L" | "R", prop: Prop): Script {
  prop.aimAt = null;
  prop.aim = prop.restForward(Math.sign(prop.fx) || 1);
  yield* reach(ctx, side, prop.rest, { tolerance: 1, speed: 16, timeout: 3.5, layer: "under" });
  ctx.motor.override(side === "L" ? "gripL" : "gripR", 0);
  // 松手前立刻切入桌后收纳态，避免 yield 0.12s 期间因 holder=null && stowed=false 被画到桌布正面闪一帧。
  prop.stowed = true;
  for (const piece of ctx.stage.pieces) {
    if (piece.seated?.on === prop) piece.stowed = true;
  }
  prop.detach();
  yield 0.12;
  ctx.motor.releaseHand(side);
  ctx.motor.override(side === "L" ? "gripL" : "gripR", null);
}

/** 去桌上拿工具（右手）。 */
function* takeTool(ctx: StallContext, tool: Prop): Check {
  if (tool.heldBy(ctx.motor, "R")) return true;
  if (tool.held || tool.stowed) return false;
  yield* walkTo(ctx, tool.rest.x - PICK_STANCE);
  ctx.motor.lookAt(tool.pos);
  return yield* grab(ctx, "R", tool);
}

/** 工具放回原位：先把手收回胸前再走（不然边走边伸向刚才干活的地方，身体会被拽弯）。 */
function* returnTool(ctx: StallContext, tool: Prop): Script {
  if (!tool.heldBy(ctx.motor, "R")) return;
  tool.aimAt = null;
  holdLocal(ctx, "R", CARRY);
  yield* walkTo(ctx, tool.rest.x - PICK_STANCE);
  yield* place(ctx, "R", tool);
  ctx.motor.releaseHand("R");
}

/** 凑近了看：身体前倾、眼睛睁大，视线跟着那一点。 */
function* peer(ctx: StallContext, at: () => Vec2, seconds: number): Script {
  const { motor } = ctx;
  yield* walkTo(ctx, at().x - 36);
  expr(ctx, "focus");
  motor.setBias("lean", 0.14);
  motor.override("eyeSize", 1.25);
  yield* watch(ctx, at, seconds);
  motor.setBias("lean", null);
  motor.override("eyeSize", null);
}

function skinGrit(piece: JadePiece): string {
  const skin = piece.stone.skin;
  return rgbString(mixRGB(skin.base, skin.light, 0.5), 0.95);
}

function jadeGrit(piece: JadePiece): string {
  return rgbString(mixRGB(piece.stone.interior.base, [250, 250, 244], 0.35), 0.95);
}

// ---------------------------------------------------------------------------
// 工具动作：磨头笔、喷壶、记号笔
// ---------------------------------------------------------------------------

interface GrindOptions {
  seconds: number;
  /** 磨头压上去的方向（世界角；默认从左上往右下）。 */
  approach?: number;
  grit?: string;
  /** 每秒火花数。 */
  sparks?: number;
  /** 带水磨：溅水而不是干磨的粉。 */
  slurry?: boolean;
  progress?: (t: number) => void;
}

/**
 * 用磨头笔磨：笔尖沿 `path(t)` 走（固定点就是常数函数）。
 * 手的位置由“笔尖贴住接触点、笔身沿压入方向”反算，手再带一点来回蹭的抖动。
 */
function* grindAlong(ctx: StallContext, path: (t: number) => Vec2, options: GrindOptions): Script {
  const { motor, stage: scene, effects, rng } = ctx;
  const pen = scene.props.grinder;
  const tip = pen.spec.points.tip ?? { x: 6.9, y: 0 };
  const tipLen = Math.hypot(tip.x - pen.grip.x, tip.y - pen.grip.y) * pen.spec.scale;
  const a = options.approach ?? 0.75;
  const dir = { x: Math.cos(a), y: Math.sin(a) };
  let t = 0;
  const scrub = { x: 0, y: 0 };
  const contact = (): Vec2 => path(t);
  const hold = (): Vec2 => {
    const c = contact();
    return { x: c.x - dir.x * tipLen + scrub.x, y: c.y - dir.y * tipLen + scrub.y };
  };
  pen.aimAt = contact;
  yield* reach(ctx, "R", hold, { spring: SPRING.hold, tolerance: 1.5, timeout: 2.4 });
  motor.setHandGoal("R", { kind: "world", at: hold }, TRACE);
  expr(ctx, "focus");
  pen.on = true;
  motor.kick("squash", 0.6);
  yield* tween(options.seconds, (k, dt) => {
    t = k;
    scrub.x = Math.sin(motor.time * 13) * 0.5;
    scrub.y = Math.cos(motor.time * 9.7) * 0.4;
    options.progress?.(k);
    const c = contact();
    motor.lookAt(c);
    if (options.grit && rng.chance(dt * 16)) effects.grit(c, 1, options.grit, -Math.PI / 2 - 0.6, 0.9);
    const sparks = options.sparks ?? 0;
    if (sparks > 0 && rng.chance(dt * sparks)) effects.sparks(c, 1, -Math.PI / 2 - 0.4, 1.1);
    if (options.slurry && rng.chance(dt * 5)) effects.spray(c, -Math.PI / 2 + rng.range(-1, 1), 1);
  });
  pen.on = false;
}

/** 拿磨头笔、磨、放回去。 */
function* withGrinder(ctx: StallContext, standX: number, path: (t: number) => Vec2, options: GrindOptions): Script {
  const pen = ctx.stage.props.grinder;
  if (!(yield* takeTool(ctx, pen))) return;
  holdLocal(ctx, "R", CARRY);
  yield* walkTo(ctx, standX);
  yield* grindAlong(ctx, path, options);
  pen.aimAt = null;
  yield* returnTool(ctx, pen);
}

/** 喷壶对着目标喷几下。`onWet` 在水落到目标上时调用。 */
function* sprayAt(ctx: StallContext, target: () => Vec2, bursts: number, onWet: () => void): Script {
  const { motor, stage: scene, effects } = ctx;
  const bottle = scene.props.spray;
  // 喷嘴与目标等高、相距 8 个世界单位。略向上喷，抵消水珠飞行时的下落。
  bottle.aim = -0.15;
  const hold = (): Vec2 => sub(sub(target(), { x: 8, y: 0 }), sub(bottle.point("nozzle"), bottle.pos));
  yield* reach(ctx, "R", hold, { spring: SPRING.hold, tolerance: 0.6, speed: 8, timeout: 2.2 });
  motor.lookAt(target());
  for (let i = 0; i < bursts; i += 1) {
    motor.kick("gripR", 5);
    motor.kick("squash", 0.4);
    effects.spray(bottle.point("nozzle"), bottle.forwardAngle(), 9);
    yield 0.2;
    onWet();
    yield 0.32;
  }
  bottle.aim = null;
}

/** 拿喷壶、喷、放回去。 */
function* withSpray(ctx: StallContext, target: () => Vec2, onWet: () => void, bursts = 2): Script {
  const bottle = ctx.stage.props.spray;
  if (!(yield* takeTool(ctx, bottle))) {
    onWet();
    return;
  }
  holdLocal(ctx, "R", CARRY);
  yield* walkTo(ctx, target().x - 50);
  yield* sprayAt(ctx, target, bursts, onWet);
  yield* returnTool(ctx, bottle);
}

/** 记号笔沿折线画：笔尖跟着线走，线随笔尖长出来。 */
function* traceWithMarker(ctx: StallContext, at: (t: number) => Vec2, seconds: number, progress: (t: number) => void): Script {
  const { motor, stage: scene } = ctx;
  const pen = scene.props.marker;
  let t = 0;
  const follow = (): Vec2 => sub(at(t), sub(pen.point("tip"), pen.pos));
  yield* reach(ctx, "R", follow, { spring: SPRING.hold, tolerance: 1.2, timeout: 2.4 });
  motor.setHandGoal("R", { kind: "world", at: follow }, TRACE);
  expr(ctx, "focus");
  yield* tween(seconds, (k) => {
    t = k;
    // 线只画到笔尖真正走到的地方（手比目标慢一点）。
    progress(Math.max(0, k - 0.04));
    motor.lookAt(at(k));
  });
  progress(1);
}

function* withMarker(ctx: StallContext, standX: number, at: (t: number) => Vec2, seconds: number, progress: (t: number) => void): Script {
  const pen = ctx.stage.props.marker;
  if (!(yield* takeTool(ctx, pen))) return;
  holdLocal(ctx, "R", CARRY);
  yield* walkTo(ctx, standX);
  yield* traceWithMarker(ctx, at, seconds, progress);
  yield* returnTool(ctx, pen);
}

// ---------------------------------------------------------------------------
// 1) 看石
// ---------------------------------------------------------------------------

/**
 * 看石：拿起来转着看正反两面 → 举高对着天光看透光 → 放下用手电贴皮打灯 → 心里有数。
 * 透光颜色、松花、裂都来自这块料；“把握”= 料的表现 + 看走眼的误差（老板也会看错）。
 */
export function* inspectStone(ctx: StallContext): Script {
  const { motor, stage: scene, rng } = ctx;
  const stone = scene.stone;
  if (!stone || stone.form !== "raw" || stone.held) return;
  const home = baseOf(stone);
  try {
    motor.lockFacing(1);
    expr(ctx, "curious");
    motor.lookAt(stone.point("center"));
    yield* walkTo(ctx, home.x - 44);
    if (!(yield* pickUp(ctx, stone, 7))) return;
    motor.kick("squash", 0.9);
    holdLocal(ctx, "R", { x: 46, y: -57 });
    yield* watch(ctx, () => stone.point("center"), 0.7);
    // 转一圈：正面 → 背面 → 正面（水平压缩过零时换面，背面是另一张皮）。
    expr(ctx, "focus");
    yield* tween(1.1, (t) => {
      const phi = ease(t) * Math.PI;
      stone.squeeze = Math.cos(phi);
      stone.back = phi > Math.PI / 2;
      stone.aim = 0.22 * Math.sin(phi);
      motor.lookAt(stone.point("center"));
    });
    motor.setBias("headTilt", 0.09);
    yield* watch(ctx, () => stone.point("center"), 0.8);
    motor.setBias("headTilt", null);
    yield* tween(1.0, (t) => {
      const phi = Math.PI + ease(t) * Math.PI;
      stone.squeeze = Math.cos(phi);
      stone.back = phi < Math.PI * 1.5;
      stone.aim = 0.16 * Math.sin(phi);
      motor.lookAt(stone.point("center"));
    });
    stone.squeeze = 1;
    stone.back = false;
    stone.aim = null;
    // 举高对着天光：光透进去，看底色和“种水”。
    holdLocal(ctx, "R", { x: 36, y: -72 });
    yield* watch(ctx, () => stone.point("center"), 0.6);
    stone.backlit = true;
    motor.override("eyeSize", 1.15);
    yield* watch(ctx, () => stone.point("center"), 1.3);
    stone.backlit = false;
    motor.override("eyeSize", null);
    const appraisal = appraise(stone.stone);
    if (appraisal.glow.strength > 0.45) {
      motor.kick("squash", -1.2);
      motor.setMark("exclaim", 1);
      yield 0.5;
      motor.setMark("exclaim", null);
    }
    yield* setDown(ctx, stone, home, 0, 7);
    motor.releaseHand("R");
    // 手电贴着皮打灯：沿松花扫一遍。
    yield* flashlightSweep(ctx, stone);
    const hunch = clamp(appraisal.optimism + rng.range(-0.25, 0.25), -1, 1);
    scene.work.hunch = hunch;
    if (scene.work.stage === "raw") scene.work.stage = "inspected";
    yield* reactToHunch(ctx, hunch, stone);
    yield* walkTo(ctx, LAYOUT.homeX);
  } finally {
    stone.squeeze = 1;
    stone.back = false;
    jadeCleanup(ctx);
  }
}

function* flashlightSweep(ctx: StallContext, stone: JadePiece): Script {
  const { motor, stage: scene } = ctx;
  const light = scene.props.flashlight;
  if (!(yield* takeTool(ctx, light))) return;
  yield* walkTo(ctx, baseOf(stone).x - 74);
  const lensReach = Math.hypot(light.point("lens").x - light.pos.x, light.point("lens").y - light.pos.y);
  const sweep = { x: 0 };
  const aimPoint = (): Vec2 => add(stone.point("center"), { x: sweep.x, y: 0 });
  // 握点由“灯头贴住石头左上表面、光轴指向石心”反算。
  const holdPoint = (): Vec2 => {
    const c = aimPoint();
    const lensGoal = add(stone.point("center"), { x: -9, y: -8 });
    const dx = c.x - lensGoal.x;
    const dy = c.y - lensGoal.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: lensGoal.x - (dx / len) * lensReach, y: lensGoal.y - (dy / len) * lensReach };
  };
  motor.setHandGoal("R", { kind: "world", at: holdPoint }, SPRING.hold);
  light.aimAt = aimPoint;
  yield* until(() => motor.handError("R").distance < 2.5, 1.6);
  light.on = true;
  motor.kick("squash", 0.8);
  expr(ctx, "focus");
  yield* watch(ctx, aimPoint, 0.7);
  for (const x of [-6, 6, 0]) {
    sweep.x = x;
    yield* watch(ctx, aimPoint, 0.5);
  }
  light.on = false;
  light.aimAt = null;
  yield* returnTool(ctx, light);
}

function* reactToHunch(ctx: StallContext, hunch: number, stone: JadePiece): Script {
  const { motor, speech, effects } = ctx;
  motor.lookAt(stone.point("center"));
  if (hunch > 0.55) {
    expr(ctx, "happy");
    motor.kick("squash", -2.6);
    effects.sparkle(stone.point("center"), 4);
    speech.say({ sprite: "bubbleGood" }, 2.2);
  } else if (hunch > 0.15) {
    expr(ctx, "smug");
    speech.say({ text: "promising~" }, 1.8);
  } else if (hunch > -0.2) {
    expr(ctx, "skeptical");
    motor.setBias("headTilt", -0.08);
    speech.say({ text: "hmm…" }, 1.6);
  } else {
    expr(ctx, "worried");
    motor.kick("squash", 1.4);
    motor.setMark("sweat", 1);
    speech.say({ sprite: "bubbleOops" }, 2);
  }
  yield 2;
  motor.setBias("headTilt", null);
  motor.setMark("sweat", null);
  expr(ctx, "neutral");
}

// ---------------------------------------------------------------------------
// 2) 磨石：擦窗
// ---------------------------------------------------------------------------

/** 擦窗看到的颜色对“把握”的修正。 */
const WINDOW_HUNCH: Record<WindowVerdict, number> = { green: 0.35, violet: 0.25, yellow: 0.2, icy: 0.3, mist: -0.05, crack: -0.4, dry: -0.25 };

/** 窗开在皮上松花/蟒带最浓的地方（行话“跟着松花擦窗”），避开裂。 */
function pickWindowSpot(stone: JadePiece, radius: number): Vec2 {
  const b = bounds(stone.outline);
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  let best: Vec2 = { x: (b.x0 + b.x1) / 2, y: b.y0 + h * 0.4 };
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < 5; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      const p = { x: b.x0 + w * (0.22 + 0.14 * i), y: b.y0 + h * (0.3 + 0.15 * j) };
      if (!pointInPolygon(p, stone.outline) || distanceToEdge(p, stone.outline) < radius + 1) continue;
      const m = stone.toMaterial(p);
      const s = skinAt(stone.stone, m.x, m.y);
      const score = s.songhua + s.mangdai * 0.6 - s.crack * 0.8 - j * 0.04;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
  }
  return best;
}

function readWindowOf(stone: JadePiece, win: GroundWindow): WindowVerdict {
  const m = stone.toMaterial(win.at);
  const radius = win.radius / Math.max(1, Math.abs(stone.surface.a));
  return readWindow(stone.stone, { u: m.x, v: m.y, radius, depth: win.depth }).verdict;
}

/**
 * 擦窗：磨头笔在松花处磨开一个小窗 → 喷水 → 凑近看。
 * 只见雾时会再往深里磨一次：浅层的雾会骗人，深一点才是真颜色（也可能磨深了反而更差）。
 */
export function* grindWindow(ctx: StallContext): Script {
  const { motor, speech, stage: scene, rng } = ctx;
  const stone = scene.stone;
  if (!stone || stone.form !== "raw" || stone.held || !scene.props.grinder.resting) return;
  try {
    motor.lockFacing(1);
    expr(ctx, "curious");
    motor.lookAt(stone.point("center"));
    const radius = clamp(stone.size.w * 0.17, 2.6, 4.2);
    const win = stone.addWindow(pickWindowSpot(stone, radius), radius, rng.range(0, 1000));
    const at = (): Vec2 => stone.toWorld(win.at);
    yield 0.4;
    yield* withGrinder(ctx, at().x - 50, at, {
      seconds: 2.6,
      grit: skinGrit(stone),
      sparks: 5,
      progress: (t) => {
        win.open = Math.max(win.open, t);
        win.depth = Math.max(win.depth, 0.04 + 0.1 * t);
      },
    });
    if (win.open < 0.5) return;
    yield* withSpray(ctx, at, () => (stone.wetGoal = 1));
    let verdict = readWindowOf(stone, win);
    yield* peer(ctx, at, 1.1);
    if ((verdict === "mist" || verdict === "dry") && rng.chance(0.65)) {
      expr(ctx, "confused");
      speech.say({ text: "…?" }, 1.2);
      yield 1;
      yield* withGrinder(ctx, at().x - 50, at, {
        seconds: 1.8,
        grit: jadeGrit(stone),
        sparks: 4,
        slurry: true,
        progress: (t) => (win.depth = Math.max(win.depth, 0.14 + 0.18 * t)),
      });
      stone.wetGoal = 1;
      verdict = readWindowOf(stone, win);
      yield* peer(ctx, at, 0.9);
    }
    scene.work.windows.push(verdict);
    scene.work.hunch = clamp(scene.work.hunch + WINDOW_HUNCH[verdict], -1, 1);
    if (scene.work.stage === "raw" || scene.work.stage === "inspected") scene.work.stage = "windowed";
    yield* reactToWindow(ctx, verdict, at());
    yield* walkTo(ctx, LAYOUT.homeX);
  } finally {
    stone.wetGoal = 0;
    jadeCleanup(ctx);
  }
}

function* reactToWindow(ctx: StallContext, verdict: WindowVerdict, at: Vec2): Script {
  const { motor, speech, effects } = ctx;
  motor.lookAt(at);
  switch (verdict) {
    case "green":
      expr(ctx, "happy");
      motor.kick("squash", -2.6);
      effects.sparkle(at, 5);
      speech.say({ sprite: "bubbleGood" }, 2.2);
      break;
    case "violet":
      expr(ctx, "happy");
      motor.kick("squash", -2);
      effects.sparkle(at, 3);
      speech.say({ text: "violet~" }, 2);
      break;
    case "yellow":
      expr(ctx, "smug");
      effects.sparkle(at, 2);
      speech.say({ text: "golden~" }, 2);
      break;
    case "icy":
      expr(ctx, "shocked");
      motor.kick("squash", -1.6);
      motor.setMark("exclaim", 1);
      effects.sparkle(at, 3);
      speech.say({ text: "glassy!!" }, 2);
      break;
    case "mist":
      expr(ctx, "skeptical");
      motor.setBias("headTilt", -0.1);
      speech.say({ text: "just mist…" }, 2);
      break;
    case "crack":
      expr(ctx, "worried");
      motor.kick("squash", 1.6);
      motor.setMark("sweat", 1);
      speech.say({ sprite: "bubbleOops" }, 2);
      break;
    case "dry":
      expr(ctx, "annoyed");
      motor.kick("squash", 1);
      speech.say({ text: "dry…" }, 1.8);
      break;
  }
  yield 2.2;
  motor.setMark("exclaim", null);
  motor.setMark("sweat", null);
  motor.setBias("headTilt", null);
  expr(ctx, "neutral");
}

// ---------------------------------------------------------------------------
// 3) 切石
// ---------------------------------------------------------------------------

interface CutPlan {
  /** 切线（石头局部坐标）：过 p、法向 n。 */
  p: Vec2;
  n: Vec2;
  /** 放进托槽时的倾角：竖直的锯片切过斜放的石头，就是斜切开窗。 */
  tilt: number;
  /** 切线与轮廓的交点（上 → 下）。 */
  top: Vec2;
  bottom: Vec2;
  /** 主件取 n 一侧（切片时是那片薄片）。 */
  keepFront: boolean;
}

/** 切法来自结果定义：对半、切片、斜切开窗、多面（先偏切一刀）。 */
function planCut(stone: JadePiece, jitter: number): CutPlan {
  const b = bounds(stone.outline);
  const w = b.x1 - b.x0;
  const cut = stone.stone.result.cut;
  let offset = jitter * w;
  let tilt = 0;
  if (cut === "slice") offset = w * 0.24;
  else if (cut === "bevel_window") {
    offset = w * 0.22;
    tilt = -0.36;
  } else if (cut === "multifacet") offset = -w * 0.1;
  const n = rotate({ x: 1, y: 0 }, -tilt);
  const p = { x: (b.x0 + b.x1) / 2 + offset, y: (b.y0 + b.y1) / 2 };
  const seg = splitPolygon(stone.outline, p, n).cut ?? [
    { x: p.x, y: b.y0 },
    { x: p.x, y: b.y1 },
  ];
  const [top, bottom] = seg[0].y <= seg[1].y ? [seg[0], seg[1]] : [seg[1], seg[0]];
  return { p, n, tilt, top, bottom, keepFront: cut === "slice" };
}

/**
 * 切石：桌下搬出切石机 → 画切线 → 放进托槽对准锯片 → 开机切 → 一刀两半 → 拿起来转过来看切面
 * → 两半切面朝外摆上桌 → 切石机收回桌下。切面的颜色、反应都出自这块料的结果。
 */
export function* cutStone(ctx: StallContext): Script {
  const { motor, stage: scene, rng } = ctx;
  const stone = scene.stone;
  const cutter = scene.props.cutter;
  if (!stone || stone.form !== "raw" || stone.held) return;
  try {
    motor.lockFacing(1);
    expr(ctx, "focus");
    if (cutter.stowed && !(yield* fetchCutter(ctx))) return;
    const plan = planCut(stone, rng.range(-0.04, 0.04));
    const mark: Mark = { points: [plan.top, plan.bottom], progress: 0, onFace: false };
    stone.marks.push(mark);
    yield* withMarker(ctx, baseOf(stone).x - 40, (t) => stone.toWorld(mix(plan.top, plan.bottom, t)), 0.9, (t) => (mark.progress = t));
    if (!(yield* seatForCut(ctx, stone, plan))) return;
    yield* runCut(ctx, stone, plan);
    const { main, spare } = splitInCutter(ctx, stone, plan);
    yield* revealCut(ctx, main);
    // 两半摆上桌，切面朝外（对开的两面互为镜像）；切割机收回桌下。
    if (main.heldBy(ctx.motor, "R")) {
      yield* walkTo(ctx, LAYOUT.partSlots[1].x - 42);
      yield* setDown(ctx, main, LAYOUT.partSlots[1], 0, 6);
    }
    yield* settleCut(ctx, main, spare);
    yield* walkTo(ctx, LAYOUT.homeX);
  } finally {
    jadeCleanup(ctx);
  }
}

/**
 * 切完的收尾（可重入）：还在切割机里（或被打断后落回机器上）的料拿出来摆到桌上、切面朝外，切割机收回桌下。
 * 切石在劈开之后被戳断时，下一道加工开始前先走一遍——保证加工时桌上没有切割机、料不在机器里。
 */
function* settleCut(ctx: StallContext, main: JadePiece | null = ctx.stage.stone, spare: JadePiece | null = null): Script {
  const { motor, stage: scene } = ctx;
  const cutter = scene.props.cutter;
  const inCutter = (p: JadePiece): boolean => {
    if (p.gone || p.held) return false;
    if (p.seated?.on === cutter) return true;
    return !cutter.stowed && p.seated === null && distance(baseOf(p), cutter.point("seat")) < 16;
  };
  const pending = scene.pieces.filter(inCutter).sort((a, b) => (a === main ? -1 : b === main ? 1 : 0));
  for (const piece of pending) {
    const slot = piece === main || (piece !== spare && main === null) ? LAYOUT.partSlots[1] : LAYOUT.partSlots[0];
    yield* walkTo(ctx, CUT_STANCE_X);
    if (!(yield* pickUp(ctx, piece, 5))) continue;
    piece.turnGoal = 1;
    holdLocal(ctx, "R", HOLD_STONE);
    yield* walkTo(ctx, slot.x - 42);
    yield* setDown(ctx, piece, slot, 0, 6);
    motor.releaseHand("R");
  }
  yield* stowCutter(ctx);
}

/** 切石机重：蹲下伸到桌布后面、憋气、起身、抱在胸前，放到桌上“咚”一声。 */
function* fetchCutter(ctx: StallContext): Check {
  const { motor, stage: scene, effects } = ctx;
  const cutter = scene.props.cutter;
  yield* walkTo(ctx, cutter.rest.x - 30);
  motor.lookAt({ x: cutter.rest.x, y: LAYOUT.frontEdgeY });
  crouch(ctx, 12);
  yield 0.3;
  if (!(yield* grab(ctx, "R", cutter))) {
    crouch(ctx, null);
    return false;
  }
  cutter.stowed = false;
  expr(ctx, "annoyed");
  motor.kick("squash", 2.4);
  yield 0.45;
  crouch(ctx, null);
  motor.setBias("lean", -0.08);
  // 从桌布后面往上抬：机器从桌沿后面一点点冒出来，整台露出桌沿之后手才换到桌面前面。
  holdLocal(ctx, "R", { x: 22, y: -66 }, SPRING.hold, "over");
  yield* until(() => scene.handOver.R, 2.6);
  motor.setHandGoal("L", { kind: "world", at: () => cutter.point("handle2") }, SPRING.hold);
  yield 0.3;
  yield* walkTo(ctx, CUT_STANCE_X);
  cutter.rest = { ...CUTTER_ON_TABLE };
  yield* place(ctx, "R", cutter);
  motor.releaseHand("L");
  motor.releaseHand("R");
  motor.setBias("lean", null);
  motor.kick("squash", 1.8);
  effects.puff(cutter.point("base"), 0.6);
  expr(ctx, "neutral");
  return true;
}

function* stowCutter(ctx: StallContext): Script {
  const { motor, stage: scene } = ctx;
  const cutter = scene.props.cutter;
  if (cutter.stowed || cutter.held) return;
  yield* walkTo(ctx, CUT_STANCE_X);
  if (!(yield* grab(ctx, "R", cutter))) return;
  motor.setHandGoal("L", { kind: "world", at: () => cutter.point("handle2") }, SPRING.hold);
  expr(ctx, "annoyed");
  motor.kick("squash", 1.8);
  motor.setBias("lean", -0.08);
  holdLocal(ctx, "R", { x: 22, y: -66 });
  yield* until(() => motor.handError("R").distance < 3, 1.6);
  const home = cutter.spec.home;
  yield* walkTo(ctx, home.x - 30);
  motor.releaseHand("L");
  cutter.rest = { ...home };
  // 先在桌沿上方换到桌布后面（此时整台机器都在桌沿以上，换层看不出来），再蹲下往货架上放。
  holdLocal(ctx, "R", { x: 22, y: -66 }, SPRING.hold, "under");
  yield* until(() => !scene.handOver.R, 2);
  crouch(ctx, 12);
  yield* drop(ctx, "R", cutter);
  cutter.stowed = true;
  crouch(ctx, null);
  motor.setBias("lean", null);
  expr(ctx, "neutral");
}

/** 把石头放进托槽：切线中点落在锯片正下方，最低点贴着槽底。 */
function* seatForCut(ctx: StallContext, stone: JadePiece, plan: CutPlan): Check {
  const { motor, stage: scene } = ctx;
  const cutter = scene.props.cutter;
  yield* walkTo(ctx, baseOf(stone).x - 44);
  if (!(yield* pickUp(ctx, stone, 7))) return false;
  holdLocal(ctx, "R", HOLD_STONE);
  yield* walkTo(ctx, CUT_STANCE_X);
  const blade = cutter.point("blade");
  const floor = cutter.toWorld(cutter.spec.points.seat ?? cutter.grip).y;
  const lowest = Math.max(...stone.outline.map((q) => rotate(sub(q, plan.p), plan.tilt).y));
  const pWorld = { x: blade.x, y: floor - lowest };
  const origin = add(pWorld, rotate({ x: -plan.p.x, y: -plan.p.y }, plan.tilt));
  stone.restAngle = plan.tilt;
  stone.rest = stone.restFor(origin, plan.tilt);
  yield* place(ctx, "R", stone);
  stone.seated = { on: cutter, at: cutter.toImage(origin) };
  motor.releaseHand("R");
  return true;
}

/** 开机切：右手按着石头往锯片里送，左手扶机器；火花、水、石粉，切槽一点点走完。 */
function* runCut(ctx: StallContext, stone: JadePiece, plan: CutPlan): Script {
  const { motor, speech, stage: scene, effects, rng } = ctx;
  const cutter = scene.props.cutter;
  const dust = jadeGrit(stone);
  const cutting = { a: plan.top, b: plan.bottom, progress: 0 };
  stone.cutting = cutting;
  const b = bounds(stone.outline);
  const press = (): Vec2 => stone.toWorld({ x: b.x1 - 3, y: (b.y0 + b.y1) / 2 });
  motor.setHandGoal("R", { kind: "world", at: press }, SPRING.hold);
  motor.setHandGoal("L", { kind: "world", at: () => cutter.point("handle2") }, SPRING.hold);
  expr(ctx, "focus");
  yield 0.6;
  cutter.on = true;
  motor.kick("squash", 1.2);
  speech.say({ sprite: "bubbleCutting" }, 3.6);
  yield 0.35;
  yield* tween(3.4, (t, dt) => {
    cutting.progress = t;
    const c = stone.toWorld(mix(plan.top, plan.bottom, t));
    motor.lookAt(c);
    motor.setBias("lean", 0.05 + Math.sin(motor.time * 37) * 0.008);
    if (rng.chance(dt * 12)) effects.sparks(c, 1, -Math.PI / 2 + rng.range(-0.8, 0.8), 0.9);
    if (rng.chance(dt * 7)) effects.spray(c, -Math.PI / 2 + rng.range(-1.2, 1.2), 1);
    if (rng.chance(dt * 10)) effects.grit(c, 1, dust);
  });
  motor.setBias("lean", null);
  cutter.on = false;
  yield 0.3;
}

/** 一刀两半：两块都还坐在托槽里，往两边倒开一点；切面带着锯片的水。 */
function splitInCutter(ctx: StallContext, stone: JadePiece, plan: CutPlan): { main: JadePiece; spare: JadePiece } {
  const { stage: scene, motor } = ctx;
  const cutter = scene.props.cutter;
  const [front, back] = stone.split(plan.p, plan.n);
  scene.removePiece(stone);
  for (const part of [front, back]) {
    scene.addPiece(part);
    part.wetGoal = 1;
    part.restAngle = plan.tilt;
    part.seated = { on: cutter, at: cutter.toImage(baseOf(part)) };
  }
  front.seated = front.seated && { ...front.seated, at: add(front.seated.at, { x: 22, y: 0 }) };
  back.seated = back.seated && { ...back.seated, at: add(back.seated.at, { x: -22, y: 0 }) };
  front.restAngle += 0.1;
  back.restAngle -= 0.1;
  const main = plan.keepFront || area(front.outline) >= area(back.outline) ? front : back;
  const spare = main === front ? back : front;
  scene.stone = main;
  scene.work.stage = "cut";
  motor.releaseHand("L");
  motor.releaseHand("R");
  return { main, spare };
}

/** 揭晓：拿起来举到脸旁，转过来看切面——切面放大在气泡里，反应来自结果定义。 */
function* revealCut(ctx: StallContext, main: JadePiece): Script {
  const { motor, speech, effects } = ctx;
  const result = main.stone.result;
  const reaction = result.reaction;
  yield 0.4;
  if (!(yield* pickUp(ctx, main, 5))) return;
  holdLocal(ctx, "R", { x: 44, y: -58 });
  yield* watch(ctx, () => centerOf(main), 0.6);
  expr(ctx, "focus");
  motor.override("eyeSize", 1.2);
  main.turnGoal = 1;
  yield* watch(ctx, () => centerOf(main), 0.9);
  motor.override("eyeSize", null);
  speech.say({ piece: main }, 2.8);
  expr(ctx, reaction.expression);
  if (reaction.mark) motor.setMark(reaction.mark, 1);
  if (result.tier === "rare" || result.tier === "great") {
    motor.kick("squash", -3.4);
    effects.sparkle(centerOf(main), result.tier === "rare" ? 7 : 4);
    holdLocal(ctx, "R", { x: 38, y: -72 });
  } else if (result.tier === "good") {
    motor.kick("squash", -1.6);
    effects.sparkle(centerOf(main), 2);
  } else {
    motor.kick("squash", 2.2);
    effects.float("cloud", add(motor.geometry.head.top, { x: 0, y: -12 }), 20, 2.8);
  }
  yield* watch(ctx, () => centerOf(main), 2.5);
  speech.say(reaction.bubble, 2.2);
  yield 1.8;
  if (reaction.mark) motor.setMark(reaction.mark, null);
  expr(ctx, "neutral");
}

// ---------------------------------------------------------------------------
// 4) 加工成品：按配方逐道工序
// ---------------------------------------------------------------------------

/** 当前加工对象：有成品坯就是成品坯，否则是切开后的主件。 */
function workPiece(ctx: StallContext): JadePiece | null {
  const w = ctx.stage.work;
  if (w.product && !w.product.gone) return w.product;
  const s = ctx.stage.stone;
  return s && !s.gone ? s : null;
}

/** 主件（带切面的那一半）。 */
function mainPart(ctx: StallContext): JadePiece | null {
  const s = ctx.stage.stone;
  if (s && !s.gone && s.face) return s;
  return ctx.stage.pieces.find((p) => p.form === "part" && p.face && !p.gone) ?? null;
}

/** 成品轮廓投到切面归一化坐标（取料画线、沿线切）。 */
function outlineOnFace(part: JadePiece, kind: ProductKind, center: Vec2): Polygon {
  const f = part.face;
  if (!f) return [];
  const shape = productShape(kind);
  const k = (f.halfDepth + f.halfLen) / 2;
  const sx = part.faceHandedness();
  return shape.outer.map((p) => ({ x: center.x + p.x / (k * sx), y: center.y + p.y / k }));
}

/** 取料位置：成品能整个放进切面（留皮边）的地方里，颜色最好、裂最少的一处。 */
function bestCarveSpot(part: JadePiece, kind: ProductKind): Vec2 {
  const f = part.face;
  if (!f) return { x: 0, y: 0 };
  const inner = f.outline.map((p) => ({ x: p.x * 0.88, y: p.y * 0.88 }));
  const reach = productShape(kind).size / 2 / ((f.halfDepth + f.halfLen) / 2);
  let best: Vec2 = { x: 0, y: 0 };
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let i = -3; i <= 3; i += 1) {
    for (let j = -3; j <= 3; j += 1) {
      const c = { x: i * 0.14, y: j * 0.14 };
      const fits = outlineOnFace(part, kind, c).every((p) => pointInPolygon(p, inner));
      let score = fits ? 0 : -5;
      for (const q of [
        { x: 0, y: 0 },
        { x: 0.4, y: 0 },
        { x: -0.4, y: 0 },
        { x: 0, y: 0.4 },
        { x: 0, y: -0.4 },
      ]) {
        const s = interiorAt(part.stone, c.x + q.x * reach, c.y + q.y * reach);
        score += s.vein + s.accent * 0.8 - s.crack * 1.5 - s.moss * 0.6;
      }
      score -= Math.hypot(c.x, c.y) * 0.4;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
  }
  return best;
}

/** 加工一道工序（营业循环每次调一道，中间可以穿插别的小动作；被打断就从这道重做）。 */
export function* craftStep(ctx: StallContext): Script {
  const { motor, stage: scene, rng } = ctx;
  const work = scene.work;
  if (work.stage !== "cut") return;
  // 工序由配方推进，不依赖主料还在不在：裂料敲解会把主料敲碎拿走，后面的清扫照样要做。
  if (!work.recipe) {
    const piece = workPiece(ctx);
    if (!piece) {
      // 没料也没配方：无活可干，直接进入“展示完”等换料（否则营业循环会在这里空转）。
      work.stage = "shown";
      work.shownAt = scene.time;
      return;
    }
    const wanted = ctx.stage.forcedRecipe;
    work.recipe = wanted && piece.stone.result.recipes.includes(wanted) ? wanted : chooseRecipe(piece.stone, rng).id;
  }
  const recipe = RECIPES[work.recipe];
  const stage = recipe.stages[work.stageIndex];
  // 切石被打断留下的摊子先收拾好（正常流程下什么也不做）。
  if (!ctx.stage.props.cutter.stowed || ctx.stage.pieces.some((p) => !p.gone && p.seated?.on === ctx.stage.props.cutter)) {
    try {
      motor.lockFacing(1);
      yield* settleCut(ctx);
    } finally {
      jadeCleanup(ctx);
    }
  }
  if (!stage) {
    work.stage = "shown";
    return;
  }
  try {
    motor.lockFacing(1);
    yield* runStage(ctx, stage, recipe.product);
    work.stageIndex += 1;
    if (work.stageIndex >= recipe.stages.length) {
      work.stage = "shown";
      work.shownAt = scene.time;
    }
    yield* walkTo(ctx, LAYOUT.homeX);
  } finally {
    jadeCleanup(ctx);
  }
}

/** 整单做完（开发面板用：一口气走完剩下的工序）。 */
export function* craftAll(ctx: StallContext): Script {
  let guard = 0;
  while (ctx.stage.work.stage === "cut" && guard < 24) {
    const before = ctx.stage.work.stageIndex;
    yield* craftStep(ctx);
    if (ctx.stage.work.stageIndex === before && ctx.stage.work.stage === "cut") return;
    guard += 1;
  }
}

function* runStage(ctx: StallContext, stage: StageId, kind: ProductKind | null): Script {
  switch (stage) {
    case "inspect_select":
      yield* lookOver(ctx);
      break;
    case "decrust":
      yield* decrust(ctx);
      break;
    case "slice_slab":
    case "portion_small":
      yield* trim(ctx);
      break;
    case "mark_outline":
      if (kind) yield* markOutline(ctx, kind);
      break;
    case "core_bangle":
    case "contour_cut":
    case "round_cabochon":
    case "carve_rough":
      if (kind) yield* cutOut(ctx, kind, stage);
      break;
    case "shape_rim":
      yield* shapeRim(ctx);
      break;
    case "carve_detail":
      yield* carveDetail(ctx);
      break;
    case "drill_hole":
      yield* drill(ctx);
      break;
    case "polish_coarse":
      yield* polish(ctx, false);
      break;
    case "polish_fine":
      yield* polish(ctx, true);
      break;
    case "wash_clean":
      yield* wash(ctx);
      break;
    case "string_cord":
    case "string_beads":
      yield* stringCord(ctx);
      break;
    case "inlay_setting":
      yield* finishTouch(ctx, (p, t) => (p.setting = t));
      break;
    case "mount_stand":
      yield* finishTouch(ctx, (p, t) => (p.stand = t));
      break;
    case "display_finish":
      yield* showcase(ctx);
      break;
    case "salvage_sort":
      yield* salvage(ctx);
      break;
    case "clean_stall":
      yield* sweepStall(ctx);
      break;
  }
}

/** 选料审色：拿起来举到眼前转着看。 */
function* lookOver(ctx: StallContext): Script {
  const { motor } = ctx;
  const piece = workPiece(ctx);
  if (!piece) return;
  const home = baseOf(piece);
  yield* walkTo(ctx, home.x - 42);
  if (!(yield* pickUp(ctx, piece, 6))) return;
  holdLocal(ctx, "R", { x: 44, y: -58 });
  expr(ctx, "focus");
  yield* tween(1.8, (t) => {
    piece.aim = 0.25 * Math.sin(t * Math.PI * 2);
    motor.lookAt(centerOf(piece));
  });
  piece.aim = null;
  motor.setBias("headTilt", 0.08);
  yield 0.5;
  motor.setBias("headTilt", null);
  yield* setDown(ctx, piece, home, 0, 6);
}

/** 去皮：磨头笔沿切面一圈，皮壳边一点点磨掉，露出净料。 */
function* decrust(ctx: StallContext): Script {
  const part = mainPart(ctx);
  if (!part?.face || ctx.stage.work.product) return;
  const ring = closed(part.face.outline.map((p) => ({ x: p.x * 0.86, y: p.y * 0.86 })));
  yield* withGrinder(ctx, centerOf(part).x - 38, (t) => part.toWorld(part.faceLocal(pointAlong(ring, t))), {
    seconds: 2.8,
    grit: skinGrit(part),
    sparks: 3,
    progress: (t) => (part.decrust = Math.max(part.decrust, t)),
  });
}

/** 切片/分料：磨头笔沿一条直线走，切面的锯痕磨平一些。 */
function* trim(ctx: StallContext): Script {
  const piece = workPiece(ctx);
  if (!piece) return;
  if (piece.form === "product") {
    yield* shapeRim(ctx);
    return;
  }
  if (!piece.face) return;
  const line = [
    { x: -0.7, y: -0.25 },
    { x: 0.7, y: -0.25 },
    { x: 0.7, y: 0.25 },
    { x: -0.7, y: 0.25 },
  ];
  const start = piece.polish;
  yield* withGrinder(ctx, centerOf(piece).x - 38, (t) => piece.toWorld(piece.faceLocal(pointAlong(line, t))), {
    seconds: 2.2,
    grit: jadeGrit(piece),
    slurry: true,
    progress: (t) => (piece.polish = Math.max(piece.polish, start + 0.2 * t)),
  });
}

/** 画线定形：在切面上颜色最好的地方画出成品轮廓。 */
function* markOutline(ctx: StallContext, kind: ProductKind): Script {
  const work = ctx.stage.work;
  const part = mainPart(ctx);
  if (!part?.face || work.product) return;
  const center = work.carve ?? bestCarveSpot(part, kind);
  work.carve = center;
  const pts = closed(outlineOnFace(part, kind, center));
  part.marks = part.marks.filter((m) => !m.onFace);
  const mark: Mark = { points: pts, progress: 0, onFace: true };
  part.marks.push(mark);
  yield* withMarker(ctx, centerOf(part).x - 40, (t) => part.toWorld(part.faceLocal(pointAlong(pts, t))), 2.2, (t) => (mark.progress = Math.max(mark.progress, t)));
}

/** 沿轮廓切出成品坯：坯子从切面上取下来，颜色就是那一块的颜色。 */
function* cutOut(ctx: StallContext, kind: ProductKind, stage: StageId): Script {
  const { stage: scene, effects, motor } = ctx;
  const work = scene.work;
  if (work.product && !work.product.gone) {
    if (stage === "carve_rough") yield* carveDetail(ctx, 0.35);
    else yield* shapeRim(ctx);
    return;
  }
  const part = mainPart(ctx);
  if (!part?.face) return;
  if (!work.carve) yield* markOutline(ctx, kind);
  const center = work.carve ?? { x: 0, y: 0 };
  const pts = closed(outlineOnFace(part, kind, center));
  yield* withGrinder(ctx, centerOf(part).x - 38, (t) => part.toWorld(part.faceLocal(pointAlong(pts, t))), {
    seconds: 3,
    grit: jadeGrit(part),
    sparks: 6,
    slurry: true,
  });
  const product = part.carveProduct(kind, center);
  scene.addPiece(product);
  product.seated = { on: part, at: part.toImage(baseOf(product)) };
  // 线已经沿着切掉了；原料上留下成品形状的洞。
  part.marks = part.marks.filter((m) => !m.onFace);
  part.holes.push(pts);
  work.product = product;
  effects.sparkle(centerOf(product), 2);
  motor.kick("squash", -1.2);
  yield 0.3;
  yield* walkTo(ctx, baseOf(product).x - 42);
  if (yield* pickUp(ctx, product, 6)) {
    holdLocal(ctx, "R", { x: 44, y: -56 });
    yield* watch(ctx, () => centerOf(product), 0.9);
    yield* walkTo(ctx, PRODUCT_SPOT.x - 40);
    yield* setDown(ctx, product, PRODUCT_SPOT, 0, 6);
    motor.releaseHand("R");
  }
}

/** 成品外轮廓（世界坐标路径）。 */
function productRim(product: JadePiece, inset = 0.92): (t: number) => Vec2 {
  const c = product.spec.points.center ?? { x: 0, y: 0 };
  const ring = closed(product.outline.map((p) => ({ x: c.x + (p.x - c.x) * inset, y: c.y + (p.y - c.y) * inset })));
  return (t) => product.toWorld(pointAlong(ring, t));
}

/** 修形：沿成品外缘磨一圈，毛坯的粗边变顺。 */
function* shapeRim(ctx: StallContext): Script {
  const product = ctx.stage.work.product;
  if (!product?.product) return;
  const P = product.product;
  const start = P.frosted;
  yield* withGrinder(ctx, centerOf(product).x - 38, productRim(product), {
    seconds: 2.4,
    grit: jadeGrit(product),
    sparks: 4,
    slurry: true,
    progress: (t) => (P.frosted = Math.min(P.frosted, start - 0.15 * t)),
  });
}

/** 雕纹：磨头沿成品上的纹路走，纹路一条条刻出来。 */
function* carveDetail(ctx: StallContext, upTo = 1): Script {
  const product = ctx.stage.work.product;
  if (!product?.product) return;
  const P = product.product;
  const lines = P.shape.carve;
  const shift = product.spec.points.center ?? { x: 0, y: 0 };
  const path: Vec2[] = lines.length > 0 ? lines.flat().map((p) => add(p, shift)) : closed(product.outline.map((p) => mix(shift, p, 0.45)));
  const start = P.carve;
  yield* withGrinder(ctx, centerOf(product).x - 38, (t) => product.toWorld(pointAlong(path, t)), {
    seconds: 2.8,
    grit: jadeGrit(product),
    sparks: 5,
    approach: 1.0,
    progress: (t) => (P.carve = Math.max(P.carve, start + (upTo - start) * t)),
  });
}

/** 打孔：磨头竖着压下去，孔一点点透。 */
function* drill(ctx: StallContext): Script {
  const product = ctx.stage.work.product;
  if (!product?.product) return;
  const P = product.product;
  const shift = product.spec.points.center ?? { x: 0, y: 0 };
  const bore = P.shape.bore ? add(P.shape.bore.at, shift) : shift;
  yield* withGrinder(ctx, product.toWorld(bore).x - 32, () => product.toWorld(bore), {
    seconds: 2,
    grit: jadeGrit(product),
    slurry: true,
    approach: 1.35,
    progress: (t) => (P.drilled = Math.max(P.drilled, t)),
  });
}

/** 抛光：粗磨去掉哑光，精磨出玻璃光；精磨完“叮”一下。 */
function* polish(ctx: StallContext, fine: boolean): Script {
  const { effects, motor } = ctx;
  const piece = workPiece(ctx);
  if (!piece) return;
  const P = piece.product;
  const frost0 = P?.frosted ?? 0;
  const polish0 = piece.polish;
  const path = piece.form === "product" ? productRim(piece, 0.6) : (t: number) => piece.toWorld(piece.faceLocal(pointAlong(closed([{ x: -0.5, y: -0.4 }, { x: 0.5, y: -0.4 }, { x: 0.5, y: 0.4 }, { x: -0.5, y: 0.4 }]), t)));
  yield* withGrinder(ctx, centerOf(piece).x - 38, path, {
    seconds: fine ? 2.6 : 2.2,
    slurry: true,
    progress: (t) => {
      if (P) P.frosted = Math.min(P.frosted, frost0 * (1 - t) + (fine ? 0 : 0.45) * t);
      piece.polish = Math.max(piece.polish, polish0 + ((fine ? 1 : 0.4) - polish0) * t);
    },
  });
  if (fine) {
    effects.sparkle(centerOf(piece), 4);
    expr(ctx, "smug");
    motor.kick("squash", -1.4);
    yield* watch(ctx, () => centerOf(piece), 1);
    expr(ctx, "neutral");
  }
}

/** 喷水清洗：一身水光，慢慢干。 */
function* wash(ctx: StallContext): Script {
  const piece = workPiece(ctx);
  if (!piece) return;
  yield* withSpray(ctx, () => centerOf(piece), () => (piece.wetGoal = 1), 3);
  yield 0.8;
  piece.wetGoal = 0;
}

/** 穿绳/穿串：手在孔边绕几圈，绳子穿过去。 */
function* stringCord(ctx: StallContext): Script {
  const { motor } = ctx;
  const product = ctx.stage.work.product;
  if (!product?.product) return;
  const P = product.product;
  const shift = product.spec.points.center ?? { x: 0, y: 0 };
  const bore = product.toWorld(P.shape.bore ? add(P.shape.bore.at, shift) : shift);
  yield* walkTo(ctx, bore.x - 36);
  crouch(ctx, 5);
  const loop = { a: 0 };
  const hand = (): Vec2 => add(bore, { x: Math.cos(loop.a) * 2.2 - 1, y: Math.sin(loop.a) * 1.4 - 3 });
  yield* reach(ctx, "R", hand, { spring: SPRING.hold, tolerance: 2, timeout: 2 });
  motor.setHandGoal("R", { kind: "world", at: hand }, TRACE);
  expr(ctx, "focus");
  motor.override("gripR", 0.7);
  yield* tween(2.4, (t) => {
    loop.a = t * Math.PI * 6;
    P.cord = Math.max(P.cord, t);
    motor.lookAt(bore);
  });
  motor.override("gripR", null);
  crouch(ctx, null);
  motor.releaseHand("R");
}

/** 镶嵌/装座：手按几下，金托或红木座一点点就位。 */
function* finishTouch(ctx: StallContext, apply: (P: NonNullable<JadePiece["product"]>, t: number) => void): Script {
  const { motor, effects } = ctx;
  const product = ctx.stage.work.product;
  if (!product?.product) return;
  const P = product.product;
  const top = (): Vec2 => add(product.point("top"), { x: 0, y: -1.5 });
  yield* walkTo(ctx, top().x - 36);
  crouch(ctx, 5);
  expr(ctx, "focus");
  for (let i = 1; i <= 3; i += 1) {
    yield* reach(ctx, "R", add(top(), { x: 0, y: -4 }), { spring: SPRING.hold, tolerance: 2, timeout: 1 });
    yield* reach(ctx, "R", top(), { spring: TRACE, tolerance: 1.2, timeout: 0.6 });
    motor.kick("squash", 0.8);
    effects.grit(top(), 1, "rgba(228, 184, 74, 0.9)");
    apply(P, i / 3);
    yield 0.15;
  }
  crouch(ctx, null);
  motor.releaseHand("R");
  expr(ctx, "smug");
  yield 0.6;
}

/** 上托盘展示：桌下拿出红绒托盘、摆好成品、双手托起给客人看、再放下。 */
function* showcase(ctx: StallContext): Script {
  const { motor, speech, stage: scene, effects } = ctx;
  // 没有单独取出成品的配方（明料抛光），展示的就是抛好的主件本身。
  const product = workPiece(ctx);
  const tray = scene.props.tray;
  if (!product) return;
  if (tray.stowed) {
    yield* walkTo(ctx, tray.rest.x - 26);
    crouch(ctx, 12);
    motor.lookAt({ x: tray.rest.x, y: LAYOUT.frontEdgeY });
    yield 0.25;
    if (!(yield* grab(ctx, "R", tray))) {
      crouch(ctx, null);
      return;
    }
    tray.stowed = false;
    crouch(ctx, null);
    holdLocal(ctx, "R", { x: 30, y: -66 }, SPRING.hold, "over");
    yield* until(() => scene.handOver.R, 1.8);
    yield* walkTo(ctx, LAYOUT.trayShow.x - 38);
    tray.rest = { ...LAYOUT.trayShow };
    crouch(ctx, 6);
    yield* place(ctx, "R", tray);
    crouch(ctx, null);
  }
  // 成品摆上托盘（托盘上的工件跟着托盘走）。
  if (product.seated?.on !== tray) {
    yield* walkTo(ctx, baseOf(product).x - 42);
    if (!(yield* pickUp(ctx, product, 6))) return;
    holdLocal(ctx, "R", HOLD_STONE);
    yield* walkTo(ctx, tray.point("seat").x - PICK_STANCE);
    const seat = tray.point("seat");
    yield* setDown(ctx, product, seat, 0, 6);
    product.seated = { on: tray, at: { ...(tray.spec.points.seat ?? { x: 14, y: -3 }) } };
    motor.releaseHand("R");
  }
  // 单手托起（像端菜）：握点挪到托盘中心下方，前手把成品托到吻部前方给客人看；后手摊开做"请看"。
  // 双手各握一端时托盘离两肩太近，只能举到脸前、挡住表情。
  yield* walkTo(ctx, tray.point("seat").x - 40);
  tray.regrip({ x: 14, y: 1 });
  crouch(ctx, 8);
  if (!(yield* grab(ctx, "R", tray))) {
    tray.regrip({ x: 0, y: 0 });
    crouch(ctx, null);
    return;
  }
  yield 0.15;
  crouch(ctx, null);
  holdLocal(ctx, "R", { x: 50, y: -52 });
  expr(ctx, "happy");
  yield* until(() => motor.handError("R").distance < 3, 1.6);
  motor.setHandGoal("L", { kind: "local", at: { x: -42, y: -74 } }, SPRING.reach);
  motor.kick("squash", -2);
  effects.sparkle(centerOf(product), 3);
  speech.say({ piece: product }, 3);
  motor.lookAt(null);
  motor.setBias("lookY", 0.2);
  yield 1.2;
  motor.releaseHand("L");
  expr(ctx, "smug");
  yield 1.8;
  motor.setBias("lookY", null);
  crouch(ctx, 8);
  yield* place(ctx, "R", tray);
  tray.regrip({ x: 0, y: 0 });
  crouch(ctx, null);
  motor.releaseHand("R");
  expr(ctx, "neutral");
}

/** 裂料敲解：用笔杆敲几下，沿裂裂成几块，挑出还能用的一小块看看，叹口气。 */
function* salvage(ctx: StallContext): Script {
  const { motor, speech, stage: scene, effects, rng } = ctx;
  const part = mainPart(ctx) ?? scene.stone;
  if (!part || part.gone) return;
  const pen = scene.props.grinder;
  if (!(yield* takeTool(ctx, pen))) return;
  const at = centerOf(part);
  yield* walkTo(ctx, at.x - 40);
  expr(ctx, "annoyed");
  pen.aim = 1.3;
  for (let i = 0; i < 3; i += 1) {
    yield* reach(ctx, "R", add(at, { x: -3, y: -16 }), { spring: SPRING.hold, tolerance: 2, timeout: 0.8 });
    yield* reach(ctx, "R", add(at, { x: -2, y: -8 }), { spring: TRACE, tolerance: 1.5, timeout: 0.4 });
    motor.kick("squash", 1.2);
    effects.grit(at, 3, skinGrit(part));
    yield 0.15;
  }
  pen.aim = null;
  const base = baseOf(part);
  const size = Math.max(3, part.size.w * 0.22);
  scene.removePiece(part);
  for (let i = 0; i < 4; i += 1) {
    const chip = JadePiece.chip(part.stone, add(base, { x: rng.range(-3, 3), y: -2 }), size * rng.range(0.7, 1.1), rng.range(0, 100));
    scene.addPiece(chip);
    chip.rest = { x: base.x + (i - 1.5) * 6 + rng.range(-1, 1), y: base.y + rng.range(-0.5, 1) };
  }
  motor.kick("squash", 1.6);
  effects.puff(base, 0.4);
  yield* returnTool(ctx, pen);
  const chips = scene.pieces.filter((p) => p.form === "chip" && !p.gone);
  const pick = chips[0];
  if (pick) {
    yield* walkTo(ctx, baseOf(pick).x - 42);
    if (yield* pickUp(ctx, pick, 6)) {
      holdLocal(ctx, "R", { x: 44, y: -60 });
      expr(ctx, "focus");
      yield* watch(ctx, () => centerOf(pick), 1.1);
      expr(ctx, "worried");
      speech.say({ text: "…sigh" }, 1.6);
      yield 1.4;
      yield* setDown(ctx, pick, baseOf(pick), 0, 6);
    }
  }
}

/** 清扫台面：戴手套，把碎屑和边角料一块块收到桌下，最后拍拍桌面。 */
function* sweepStall(ctx: StallContext): Script {
  const { motor, stage: scene, effects } = ctx;
  const keep = scene.work.product;
  scene.gloved.R = true;
  expr(ctx, "focus");
  const junk = (): JadePiece[] => scene.pieces.filter((p) => !p.gone && p !== keep && !p.held && !p.stowed && p.seated === null);
  let guard = 0;
  while (junk().length > 0 && guard < 8) {
    guard += 1;
    const piece = junk().sort((a, b) => baseOf(a).x - baseOf(b).x)[0];
    yield* walkTo(ctx, baseOf(piece).x - 40);
    effects.grit(baseOf(piece), 2, skinGrit(piece));
    if (!(yield* pickUp(ctx, piece, 6))) {
      scene.removePiece(piece);
      continue;
    }
    // 扔进桌下的料筐（水平约束在梯形桌布全高遮挡区内）。
    piece.rest = { x: clamp(baseOf(piece).x - 6, 106, 184), y: LAYOUT.shelfY + 6 };
    crouch(ctx, 10);
    yield* drop(ctx, "R", piece);
    crouch(ctx, null);
    scene.removePiece(piece);
  }
  // 拍拍桌面。
  const pat = { x: motor.root.x + 40, y: 170 };
  for (let i = 0; i < 2; i += 1) {
    yield* reach(ctx, "R", add(pat, { x: i * 6, y: -5 }), { spring: SPRING.hold, tolerance: 2, timeout: 0.8 });
    yield* reach(ctx, "R", add(pat, { x: i * 6, y: 0 }), { spring: TRACE, tolerance: 1.5, timeout: 0.4 });
    motor.kick("squash", 0.6);
    effects.puff(add(pat, { x: i * 6, y: 0 }), 0.15);
  }
  motor.releaseHand("R");
  scene.gloved.R = false;
  expr(ctx, "neutral");
}

// ---------------------------------------------------------------------------
// 5) 收摊换料
// ---------------------------------------------------------------------------

/** 收起这一单（成品连托盘收进桌下、边角料收走），再从桌下拿一块新原石上桌。 */
export function* restock(ctx: StallContext): Script {
  const { motor, stage: scene, effects } = ctx;
  try {
    motor.lockFacing(1);
    const tray = scene.props.tray;
    // 1) 托盘连成品收到桌下。
    if (!tray.stowed) {
      yield* walkTo(ctx, tray.pos.x - 26);
      crouch(ctx, 7);
      if (yield* grab(ctx, "R", tray)) {
        crouch(ctx, null);
        holdLocal(ctx, "R", { x: 36, y: -62 });
        yield 0.5;
        yield* walkTo(ctx, tray.spec.home.x - 26);
        tray.rest = { ...tray.spec.home };
        holdLocal(ctx, "R", { x: 36, y: -62 }, SPRING.hold, "under");
        yield* until(() => !scene.handOver.R, 1.6);
        crouch(ctx, 12);
        yield* drop(ctx, "R", tray);
        tray.stowed = true;
        crouch(ctx, null);
      }
    }
    for (const piece of [...scene.pieces]) if (piece.seated?.on === tray) scene.removePiece(piece);
    // 2) 剩下的工件（另一半、边角料、没做成品的料）收走；切割机若还在桌上也收回去。
    const left = scene.pieces.filter((p) => !p.gone && !p.held);
    for (const piece of left.sort((a, b) => baseOf(a).x - baseOf(b).x)) {
      if (piece.gone) continue;
      yield* walkTo(ctx, baseOf(piece).x - 42);
      if (yield* pickUp(ctx, piece, 6)) {
        piece.rest = { x: clamp(baseOf(piece).x - 6, 106, 184), y: LAYOUT.shelfY + 6 };
        crouch(ctx, 10);
        yield* drop(ctx, "R", piece);
        crouch(ctx, null);
      }
      scene.removePiece(piece);
    }
    yield* stowCutter(ctx);
    // 3) 新原石：桌下货架上拿上来，摆到原石位。
    const fresh = scene.newStone(SHELF_STONE);
    fresh.stowed = true;
    yield* walkTo(ctx, SHELF_STONE.x - 32);
    expr(ctx, "curious");
    if (!(yield* pickUp(ctx, fresh, 12))) {
      fresh.stowed = false;
      fresh.teleport(fresh.restFor(LAYOUT.stoneHome));
      return;
    }
    holdLocal(ctx, "R", { x: 40, y: -60 }, SPRING.hold, "over");
    yield* until(() => scene.handOver.R, 1.8);
    motor.kick("squash", -1);
    yield* watch(ctx, () => centerOf(fresh), 0.8);
    yield* walkTo(ctx, LAYOUT.stoneHome.x - 44);
    yield* setDown(ctx, fresh, LAYOUT.stoneHome, 0, 7);
    effects.puff(LAYOUT.stoneHome, 0.2);
    expr(ctx, "happy");
    yield 0.8;
    yield* walkTo(ctx, LAYOUT.homeX);
  } finally {
    jadeCleanup(ctx);
  }
}

// ---------------------------------------------------------------------------
// 6) 买主来了：拿起成品，走到摊位那一头递给他
// ---------------------------------------------------------------------------

/** 这件成品还好好地摆在托盘上（托盘摆在桌上，东西没被拿起、没收走）。 */
export function onTray(scene: StallScene, piece: JadePiece): boolean {
  const tray = scene.props.tray;
  return !piece.gone && !piece.held && piece.seated?.on === tray && !tray.held && !tray.stowed;
}

/** 托盘上摆着等买主的成品；没有就是 null。 */
export function productOnTray(scene: StallScene): JadePiece | null {
  return scene.pieces.find((p) => p.form === "product" && onTray(scene, p)) ?? scene.pieces.find((p) => onTray(scene, p)) ?? null;
}

/** 等到 `done()` 成立（或超时），这期间视线一直跟着一个会动的点。返回是否等到了。 */
function* watchUntil(ctx: StallContext, at: () => Vec2, done: () => boolean, timeout: number): Check {
  let t = 0;
  for (;;) {
    ctx.motor.lookAt(at());
    if (done()) return true;
    if (t >= timeout) return false;
    t += yield null;
  }
}

/** 成品放回托盘上（拿在手里的话）：走回托盘边、放到托盘座上。 */
function* backOnTray(ctx: StallContext, piece: JadePiece): Script {
  const tray = ctx.stage.props.tray;
  if (!piece.heldBy(ctx.motor, "R") || tray.stowed || tray.held) return;
  holdLocal(ctx, "R", CARRY);
  // 在桌子跟前干活都朝着桌子右边（右手伸向桌面）。
  ctx.motor.lockFacing(1);
  yield* walkTo(ctx, tray.point("seat").x - PICK_STANCE);
  yield* setDown(ctx, piece, tray.point("seat"), 0, 6);
  piece.seated = { on: tray, at: { ...(tray.spec.points.seat ?? { x: 14, y: -3 }) } };
  ctx.motor.releaseHand("R");
}

/**
 * 招呼买主：抬头看见来人 → 从托盘上拿起成品 → 走到摊位靠他那一头（桌子后面）→ 等他站定 →
 * 伸手递过去 → 他接走了，开心地走回去。
 *
 * 买主没等到就走了，成品放回托盘；被打断（戳、拎走、震飞）时手里的成品落回托盘上。
 * 已经到了买主手里的就是卖掉了，收尾不碰它（{@link cleanup} 不碰别人手里的东西）。
 * 递到一半被打断、回来再招呼时，成品还在托盘上就重新拿，已经在手里就直接走过去。
 */
export function* serveBuyer(ctx: StallContext, deal: Deal): Script {
  const { motor, speech, stage: scene, effects } = ctx;
  const { piece, buyer } = deal;
  const tray = scene.props.tray;
  const spots = dealSpots(deal.end);
  const buyerHead = (): Vec2 => buyer.geometry.head.center;
  /** 买主还在：在路上或站在摊位前等着。 */
  const open = (): boolean => deal.phase === "coming" || deal.phase === "waiting";
  deal.serving = true;
  try {
    // 1) 抬头看见来人（打着盹也醒了）。
    motor.lookAt(buyerHead());
    expr(ctx, "curious");
    motor.kick("squash", -1.4);
    yield 0.45;
    if (!open()) return;
    expr(ctx, "happy");
    // 2) 从托盘上拿起成品（在桌子跟前朝着桌子）。
    if (!piece.heldBy(motor, "R")) {
      if (!onTray(scene, piece)) return;
      motor.lockFacing(1);
      yield* walkTo(ctx, baseOf(piece).x - 42);
      if (!open() || !onTray(scene, piece)) return;
      if (!(yield* pickUp(ctx, piece, 6))) return;
    }
    holdLocal(ctx, "R", CARRY);
    motor.lockFacing(null);
    if (!open()) {
      yield* backOnTray(ctx, piece);
      return;
    }
    // 3) 走到靠买主那一头，转过去朝着他，等他站定。
    yield* walkTo(ctx, spots.counterX);
    motor.lockFacing(deal.end);
    if (!(yield* watchUntil(ctx, buyerHead, () => deal.phase !== "coming", 25)) || deal.phase !== "waiting") {
      motor.lockFacing(null);
      yield* backOnTray(ctx, piece);
      return;
    }
    // 4) 递过去：手伸到桌角外的交货点，停稳了才算递出来。
    yield* reach(ctx, "R", spots.handoff, { tolerance: 2, speed: 18, timeout: 2.5 });
    deal.offered = true;
    motor.lookAt(buyerHead());
    // 5) 等他接过去（他被拖开了会走回来接）。
    yield* until(() => !piece.heldBy(motor) || deal.phase !== "waiting", 14);
    deal.offered = false;
    if (piece.heldBy(motor)) {
      motor.lockFacing(null);
      yield* backOnTray(ctx, piece);
      return;
    }
    // 6) 他接走了：松手、空手收回到胸前（离肩约 0.6 臂长；收得太近手臂就折起来了），开心，走回去。
    motor.override("gripR", 0);
    holdLocal(ctx, "R", { x: 44, y: -40 });
    expr(ctx, "happy");
    motor.kick("squash", 1.6);
    effects.sparkle(spots.handoff, 2);
    yield 0.35;
    speech.say({ sprite: "bubbleGood" }, 1.7);
    yield* watchUntil(ctx, buyerHead, () => false, 1.1);
    motor.releaseHand("R");
    motor.lockFacing(null);
    expr(ctx, "smug");
    yield* walkTo(ctx, LAYOUT.homeX);
    motor.face(1);
  } finally {
    deal.serving = false;
    deal.offered = false;
    jadeCleanup(ctx);
    // 被打断时手里的成品松开就落回原来的静止位置（托盘座上），重新坐回托盘：静止位置接着跟托盘走。
    if (!piece.gone && !piece.held && piece.seated === null && !tray.stowed) {
      piece.seated = { on: tray, at: { ...(tray.spec.points.seat ?? { x: 14, y: -3 }) } };
    }
  }
}

// ---------------------------------------------------------------------------
// 空闲时的小动作（用摊位上的工具）
// ---------------------------------------------------------------------------

/**
 * 拿着放大镜走路时的手位（局部坐标）：举在肩前、离肩约 0.8 臂长，
 * 肘只弯着一点；离肩太近胳膊就折起来了。
 */
const MAGNIFIER_CARRY: Vec2 = { x: 52, y: -44 };

/** 打灯看石：拿起手电，贴着石头打光，石头透出翠色或没有，给出反应，再放回去。 */
export function* inspectWithFlashlight(ctx: StallContext): Script {
  const { motor, speech, stage: scene, effects, rng } = ctx;
  const light = scene.props.flashlight;
  const stone = scene.stone;
  if (!light.resting || !stone || stone.held) return;
  try {
    motor.lockFacing(1);
    expr(ctx, "curious");
    motor.lookAt(stone.point("center"));
    // 站到能舒展手臂打光的位置（离石头约一个半身位），而不是固定坐标。
    yield* walkTo(ctx, stone.rest.x - 78);
    yield 0.3;
    motor.lookAt(light.pos);
    yield 0.3;
    if (!(yield* grab(ctx, "R", light))) return;
    // 握点由“灯头贴住石头左上表面、光轴指向石心”反算：换布局、换道具尺寸都自动成立。
    const lensReach = Math.hypot(light.point("lens").x - light.pos.x, light.point("lens").y - light.pos.y);
    const sweep = { x: 0 };
    const aimPoint = (): Vec2 => add(stone.point("center"), { x: sweep.x, y: 0 });
    const holdPoint = (): Vec2 => {
      const c = aimPoint();
      const lensGoal = add(stone.point("center"), { x: -11, y: -9 });
      const dx = c.x - lensGoal.x;
      const dy = c.y - lensGoal.y;
      const len = Math.hypot(dx, dy) || 1;
      return { x: lensGoal.x - (dx / len) * lensReach, y: lensGoal.y - (dy / len) * lensReach };
    };
    motor.setHandGoal("R", { kind: "world", at: holdPoint }, SPRING.hold);
    light.aimAt = aimPoint;
    motor.lookAt(stone.point("center"));
    yield* until(() => motor.handError("R").distance < 2.5, 1.6);
    light.on = true;
    motor.kick("squash", 0.8);
    expr(ctx, "focus");
    yield 0.9;
    // 手电在石头上慢慢扫：瞄准点沿石头移动，握点、光束和透光一起变化。
    for (const x of [-8, 7, 0]) {
      sweep.x = x;
      yield 0.55;
    }
    // 反应来自这块料本身的透光（种水、颜色），不是掷骰子。
    const lucky = appraise(stone.stone).optimism + rng.range(-0.15, 0.15) > 0.15;
    if (lucky) {
      effects.sparkle(stone.point("center"), 4);
      expr(ctx, "happy");
      motor.kick("squash", -2.6);
      speech.say({ sprite: "bubbleGood" }, 2.2);
    } else {
      expr(ctx, "worried");
      motor.kick("squash", 1.4);
      speech.say({ sprite: "bubbleOops" }, 2);
    }
    yield 1.7;
    light.on = false;
    expr(ctx, "neutral");
    yield* place(ctx, "R", light);
    motor.releaseHand("R");
    yield* walkTo(ctx, LAYOUT.homeX);
  } finally {
    cleanup(ctx);
  }
}

/** 拿放大镜看石头，最后把镜子举到眼前——镜片里是放大的眼睛。 */
export function* examineWithMagnifier(ctx: StallContext): Script {
  const { motor, speech, stage: scene } = ctx;
  const lens = scene.props.magnifier;
  const stone = scene.stone;
  if (!lens.resting || !stone || stone.held) return;
  const lensOffset = (): Vec2 => {
    const l = lens.point("lens");
    return { x: l.x - lens.pos.x, y: l.y - lens.pos.y };
  };
  try {
    motor.lockFacing(1);
    expr(ctx, "curious");
    motor.lookAt(lens.pos);
    yield* walkTo(ctx, lens.spec.home.x - PICK_STANCE);
    if (!(yield* grab(ctx, "R", lens))) return;
    holdLocal(ctx, "R", MAGNIFIER_CARRY);
    motor.lookAt(stone.point("center"));
    yield* walkTo(ctx, stone.rest.x - 46);
    // 镜片中心对准石头：手的目标 = 镜片目标 − 镜片相对握点的偏移。
    lens.aim = -0.95;
    const overStone = (): Vec2 => {
      const goal = add(stone.point("center"), { x: -3, y: -5 });
      const off = lensOffset();
      return { x: goal.x - off.x, y: goal.y - off.y };
    };
    yield* reach(ctx, "R", overStone, { spring: SPRING.hold, tolerance: 2, timeout: 2.2 });
    expr(ctx, "focus");
    motor.lookAt(lens.point("lens"));
    yield 1.3;
    // 举到眼前。
    lens.aim = -0.3;
    const eye = (): Vec2 => {
      const near = motor.geometry.eyes[1].points[1];
      const off = lensOffset();
      return { x: near.x + 1 - off.x, y: near.y - off.y };
    };
    expr(ctx, "curious");
    motor.override("eyeSize", 1.25);
    yield* reach(ctx, "R", eye, { spring: SPRING.hold, tolerance: 2, timeout: 2 });
    motor.lookAt(null);
    motor.setBias("lookX", 0.6);
    yield 1.4;
    motor.override("eyeSize", null);
    motor.setBias("lookX", null);
    expr(ctx, "smug");
    speech.say({ text: "hmm…" }, 1.4);
    yield 1;
    expr(ctx, "neutral");
    holdLocal(ctx, "R", MAGNIFIER_CARRY);
    yield* walkTo(ctx, lens.spec.home.x - PICK_STANCE);
    yield* place(ctx, "R", lens);
    motor.releaseHand("R");
    yield* walkTo(ctx, LAYOUT.homeX);
  } finally {
    cleanup(ctx);
  }
}

// ---------------------------------------------------------------------------
// 营业循环：下一步做什么
// ---------------------------------------------------------------------------

export type BusinessStep = "inspectStone" | "grindWindow" | "cutStone" | "craftStep" | "restock";

/** 成品摆出来之后等买主的时间（秒）。 */
export const SHOW_WAIT = 28;

/**
 * 按这块料走到哪一步、老板心里的把握，决定下一步：
 * 原石先看；看完拿不准就擦窗（只见雾可能再擦一次）；然后切；切完按配方一道道加工；
 * 展示完等买主：卖掉了或晾够了，收摊换下一块。
 */
export function nextBusinessStep(ctx: StallContext, idleSinceShown: number): BusinessStep | null {
  const w = ctx.stage.work;
  const stone = ctx.stage.stone;
  switch (w.stage) {
    case "raw":
      return stone ? "inspectStone" : "restock";
    case "inspected":
      return w.hunch > -0.35 && w.hunch < 0.6 && ctx.rng.chance(0.75) ? "grindWindow" : "cutStone";
    case "windowed": {
      const last = w.windows[w.windows.length - 1];
      return w.windows.length < 2 && (last === "mist" || last === "dry") && ctx.rng.chance(0.35) ? "grindWindow" : "cutStone";
    }
    case "cut":
      return "craftStep";
    case "shown":
      // 成品摆出来之后坐着等买主：卖掉了就收摊换下一块；没人来就等一阵再收。买主在路上或在摊位前时不收。
      if (w.sold) return "restock";
      return idleSinceShown > SHOW_WAIT && !w.deal ? "restock" : null;
  }
}

export function businessScript(ctx: StallContext, step: BusinessStep): Script {
  switch (step) {
    case "inspectStone":
      return inspectStone(ctx);
    case "grindWindow":
      return grindWindow(ctx);
    case "cutStone":
      return cutStone(ctx);
    case "craftStep":
      return craftStep(ctx);
    case "restock":
      return restock(ctx);
  }
}
