import { SPRING } from "../../core/dynamics";
import type { Vec2 } from "../../core/math";
import * as lib from "../../motion/action-library";
import { until, type Script } from "../../motion/actions";
import { CARRY, CRADLE, gulp, returnMug, savour, SCOOT, settleDown, takeMug, tilted, type OfficeContext } from "../../motion/office-actions";
import { DRINK_COLOR, Mug, STAR_MUG } from "../../scene/desk-items";
import type { OfficeScene } from "../../scene/office-scene";
import { COLLEAGUES } from "../colleagues";
import { arrive, duet, giveUp, watch } from "../duet";
import { FRONT_X, headOf, nod, pickUp, receiving, take, type OfficeDirector, type OfficeVisit } from "./common";

/**
 * 邻座的同事端着咖啡过来，站在桌子右前方：
 * - 他的杯子空了（或者被甩飞了）：给他带了一杯新的，隔着桌角递到他手里，顺手把空杯子收走；
 * - 他杯子里还有：同事端着自己那只画星星的杯子，来碰个杯，各喝一口。
 */

const { buddy } = COLLEAGUES;

/** 他没得喝了。 */
const dry = (scene: OfficeScene): boolean => scene.mug.gone || scene.mug.empty;

// ---------------------------------------------------------------------------
// 递一杯新的
// ---------------------------------------------------------------------------

/** 托着杯底走（身体局部），递到桌子上方哪儿（手在杯底，世界坐标）：杯柄正好朝着他。 */
const TRAY_HAND: Vec2 = { x: 43, y: -33 };
const OFFER_AT: Vec2 = { x: 195, y: 129.5 };
/** 收走桌上的空杯子时往后退这么远，手才不用折着去够。 */
const STEP_BACK = 11;

export function coffeeVisit(scene: OfficeScene): OfficeVisit {
  return {
    name: "coffee",
    possible: receiving,
    due: () => dry(scene),
    weight: () => 2.6,
    begin: (director) => void director.enter(1, buddy.id, (ctx) => bringCoffee(ctx, director), buddy),
  };
}

function* bringCoffee(ctx: OfficeContext, director: OfficeDirector): Script {
  const { motor, speech, stage } = ctx;
  const { host } = director;
  const cup = stage.bring(new Mug());
  // 托着杯底，杯柄朝外：留着给他拿。
  cup.regrip({ x: 51, y: 110 });
  lib.bringAlong(ctx, cup, TRAY_HAND, "R", -1);
  const deal = { offered: false, taken: false };
  let spot = FRONT_X;
  try {
    lib.expr(ctx, "happy");
    if (!(yield* arrive(ctx, () => spot, -1))) return;
    const done = yield* duet(ctx, director, {
      name: "takeCoffee",
      spot: () => spot,
      facing: -1,
      settled: () => deal.taken,
      host: () => takeCoffee(host, cup, deal, headOf(ctx)),
      *guest() {
        lib.expr(ctx, "happy");
        motor.lookAt(headOf(host)());
        motor.kick("squash", 1.2);
        speech.say({ text: "coffee?" }, 2.2);
        yield 0.55;
        cup.aim = 0;
        yield* lib.reach(ctx, "R", () => OFFER_AT, { tolerance: 1.4, speed: 16, timeout: 2 });
        deal.offered = true;
        yield* watch(ctx, headOf(host), () => deal.taken, 6);
        deal.offered = false;
        if (!deal.taken) return;
        // 他接过去了：手空出来，看他高兴，自己也高兴。
        motor.override("gripR", null);
        motor.releaseHand("R");
        yield 0.55;
        yield* nod(ctx);
        yield 0.3;
        // 顺手把他那只空杯子收走。
        const old = stage.spareMug;
        if (!old) return;
        spot = FRONT_X + STEP_BACK;
        motor.lockFacing(-1);
        yield* lib.walkToSpot(ctx, () => spot, { timeout: 3 });
        motor.lookAt(old.point("center"));
        if (yield* pickUp(ctx, "R", old)) {
          old.carriedAt = { ...CARRY };
          lib.carry(ctx, old, SPRING.reach);
          yield 0.45;
        }
      },
    });
    if (!done) {
      yield* giveUp(ctx);
      return;
    }
    lib.expr(ctx, "happy");
    motor.lookAt(headOf(host)());
    speech.say({ text: "♪" }, 1.3);
    yield 0.7;
  } finally {
    lib.settle(ctx);
  }
}

/** 主角那一半：滑过来，从同事手里接过杯柄，道声谢，靠着喝一口，放在桌上。 */
function* takeCoffee(host: OfficeContext, cup: Mug, deal: { offered: boolean; taken: boolean }, guestHead: () => Vec2): Script {
  if (!(yield* settleDown(host))) return;
  const { motor, speech, stage } = host;
  try {
    motor.lockFacing(1);
    motor.legSwing = 0.2;
    lib.expr(host, "curious");
    if (!(yield* watch(host, guestHead, () => deal.offered, 5))) return;
    lib.expr(host, "happy");
    motor.override("eyeOpen", 1);
    motor.override("eyeCurve", 0);
    stage.chairRoll = SCOOT;
    yield 0.2;
    motor.lookAt(cup.point("center"));
    motor.override("spreadR", 0.8);
    const reached = yield* lib.reach(host, "R", () => cup.point("handle2"), { tolerance: 1.2, speed: 16, timeout: 3 });
    motor.override("spreadR", null);
    if (!reached || !deal.offered) return;
    take(host, "R", cup);
    motor.kick("gripR", 4);
    stage.adoptMug(cup);
    cup.carriedAt = { ...CARRY };
    cup.aim = 0;
    deal.taken = true;
    motor.override("eyeOpen", null);
    motor.override("eyeCurve", null);
    motor.lookAt(guestHead());
    motor.kick("squash", 1.4);
    speech.say({ text: "thx!" }, 1.7);
    lib.holdLocal(host, "R", CRADLE, SPRING.hold);
    yield 1;
    yield* savour(host, 1);
    yield* returnMug(host);
  } finally {
    lib.cleanup(host);
  }
}

// ---------------------------------------------------------------------------
// 碰杯
// ---------------------------------------------------------------------------

/** 两只杯子的沿碰在哪儿（世界坐标）：键盘上方。 */
const CLINK_AT: Vec2 = { x: 199, y: 121.5 };
/** 碰之前隔着这么远先停一停，碰完弹开这么远。 */
const POISE = 6.5;
/** 碰的时候杯子朝对方歪这么多（弧度）：上沿碰上沿，手不碰手。 */
const TOAST_TILT = 0.34;

/** 碰杯进行到哪儿：两个人都举到了跟前，才一起碰过去。 */
interface Toast {
  /** 两只杯子的沿离碰的那一点还有多远。 */
  gap: number;
  /** 谁举好了。 */
  host: boolean;
  guest: boolean;
  clinked: boolean;
}

export function cheersVisit(scene: OfficeScene): OfficeVisit {
  return {
    name: "cheers",
    // 空杯子碰什么杯：那时候来的是送咖啡的。
    possible: (director) => receiving(director) && !dry(scene),
    due: () => true,
    begin: (director) => void director.enter(1, buddy.id, (ctx) => cheers(ctx, director), buddy),
  };
}

/** 把手里的杯子举到碰杯的地方：杯沿离那一点差 `gap`，从自己这边碰过去。 */
function raise(ctx: OfficeContext, cup: Mug, toast: Toast, spring = SPRING.reach): void {
  const side = ctx.motor.mirror;
  cup.aim = tilted(ctx, TOAST_TILT);
  ctx.motor.setHandGoal(
    "R",
    { kind: "world", at: () => cup.handForClink({ x: CLINK_AT.x - side * toast.gap, y: CLINK_AT.y + toast.gap * 0.3 }) },
    spring,
  );
}

const poised = (ctx: OfficeContext, within: number): boolean => {
  const e = ctx.motor.handError("R");
  return e.distance < within && e.speed < 40;
};

function* cheers(ctx: OfficeContext, director: OfficeDirector): Script {
  const { motor, speech, stage, effects } = ctx;
  const { host } = director;
  const cup = stage.bring(new Mug(STAR_MUG));
  lib.bringAlong(ctx, cup, CARRY);
  const toast: Toast = { gap: POISE, host: false, guest: false, clinked: false };
  try {
    lib.expr(ctx, "happy");
    if (!(yield* arrive(ctx, () => FRONT_X, -1))) return;
    const done = yield* duet(ctx, director, {
      name: "cheers",
      spot: () => FRONT_X,
      facing: -1,
      settled: () => toast.clinked,
      alive: () => !stage.mug.gone,
      host: () => toastBack(host, toast, headOf(ctx)),
      *guest() {
        Object.assign(toast, { gap: POISE, host: false, guest: false });
        lib.expr(ctx, "happy");
        motor.lookAt(headOf(host)());
        lib.holdLocal(ctx, "R", { x: 47, y: -52 }, SPRING.reach);
        motor.kick("squash", 1.2);
        speech.say({ text: "cheers!" }, 2.4);
        if (!(yield* until(() => toast.host, 7))) return;
        raise(ctx, cup, toast);
        yield null;
        if (!(yield* until(() => poised(ctx, 1.2) && poised(host, 1.2), 2.5))) return;
        // 都举到跟前了：一起碰过去。
        toast.gap = 0;
        raise(ctx, cup, toast, SPRING.gesture);
        raise(host, stage.mug, toast, SPRING.gesture);
        yield null;
        if (!(yield* until(() => touching(cup, stage.mug), 0.8))) return;
        toast.clinked = true;
        effects.clap(CLINK_AT, 8);
        effects.spill(CLINK_AT, { x: 0, y: -60 }, DRINK_COLOR[stage.mug.drink], 6);
        motor.kick("squash", 1.6);
        host.motor.kick("squash", 1.6);
        yield 0.12;
        toast.gap = 4;
        yield 0.3;
        cup.aim = tilted(ctx, 0);
        lib.holdLocal(ctx, "R", CRADLE, SPRING.reach);
        motor.lookAt(null);
        yield 0.5;
        yield* gulp(ctx, cup);
        lib.holdLocal(ctx, "R", CARRY, SPRING.hold);
        motor.override("eyeCurve", 0.9);
        yield 1;
        motor.override("eyeOpen", null);
        motor.override("eyeCurve", null);
      },
    });
    if (!done) {
      yield* giveUp(ctx);
      return;
    }
    lib.expr(ctx, "happy");
    motor.lookAt(headOf(host)());
    speech.say({ text: "♪" }, 1.3);
    yield* nod(ctx);
    yield 0.4;
  } finally {
    lib.settle(ctx);
  }
}

/** 两只杯子朝着对方的那条沿碰上了。 */
function touching(a: Mug, b: Mug): boolean {
  const p = a.toWorld({ x: 97, y: 9 });
  const q = b.toWorld({ x: 97, y: 9 });
  return Math.hypot(p.x - q.x, p.y - q.y) < 1.4;
}

/** 主角那一半：端起自己的杯子举过去，碰完靠着喝一口，放回桌上。 */
function* toastBack(host: OfficeContext, toast: Toast, guestHead: () => Vec2): Script {
  if (!(yield* settleDown(host, true))) return;
  const { motor, stage } = host;
  try {
    motor.lockFacing(1);
    motor.legSwing = 0.2;
    lib.expr(host, "happy");
    motor.lookAt(guestHead());
    yield 0.35;
    if (!(yield* takeMug(host))) return;
    stage.chairRoll = 12;
    motor.lookAt(guestHead());
    raise(host, stage.mug, toast);
    yield 0.3;
    toast.host = true;
    if (!(yield* until(() => toast.clinked, 6))) return;
    yield 0.4;
    stage.mug.aim = 0;
    yield* savour(host, 1);
    yield* returnMug(host);
  } finally {
    lib.cleanup(host);
  }
}
