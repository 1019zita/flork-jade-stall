import { SPRING } from "../../core/dynamics";
import { clamp01, distance, type Vec2 } from "../../core/math";
import * as lib from "../../motion/action-library";
import { until, type Script, type Wait } from "../../motion/actions";
import { beats, nap, settleDown, TYPE_FPS, Typist, type OfficeContext } from "../../motion/office-actions";
import { CODE_ROWS } from "../../scene/desk-gear";
import { ArmHoodie, Hoodie, Pen, StickyNote } from "../../scene/night-kit";
import { chairGeometry, DESK, NOTE_PAD, pj } from "../../scene/office-set";
import type { OfficeScene } from "../../scene/office-scene";
import { COLLEAGUES } from "../colleagues";
import { watch } from "../duet";
import { headOf, pose, turnToVisitor, type OfficeDirector, type OfficeVisit } from "./common";

/**
 * 隐藏剧情：他趴在桌上睡着了，你又好几分钟没动鼠标，手头的活还没干完——戴耳机的那位踮着脚溜进来，
 * 给他盖上外套，绕到桌子右边，把显示器转向自己、把键盘从他脸底下抽过来，替他把 bug 一行行改完；
 * 东西归位，在他脑门上贴张便利贴，再踮着脚溜走。他醒来发现的那一段在 motion/office-discover.ts。
 *
 * 全程不吵醒他：这时候你把光标凑过来、摸他的头，他都不醒，挨“嘘”的是你。真把他弄醒了（戳他、拎他），
 * 两个人对视一眼，同事讪讪地溜走；干到哪儿算哪儿，没归位的东西留在那儿，等他自己收拾。
 */

const { phones } = COLLEAGUES;

/** 他睡踏实了（秒），人才敢来。 */
const SOUND_ASLEEP = 10;
/** 你这么久没动鼠标（秒），就当你不在。 */
const AWAY = 180;
/** 两次之间至少隔这么久（秒）。 */
const APART = 30 * 60;

export function nightshiftVisit(scene: OfficeScene): OfficeVisit {
  const { work, viewer } = scene;
  let last = Number.NEGATIVE_INFINITY;
  return {
    name: "nightshift",
    // 他睡着就行；还醒着（从控制台点的）就得叫得动他，先趴下睡。桌上堆着工单的话，键盘没地方放。
    possible: ({ cue, stage }) => stage.screen !== null && !scene.outing && !scene.surprise && !scene.pile && (work.asleep || cue.available),
    due: () => work.slept > SOUND_ASLEEP && viewer.idle > AWAY && !work.done && scene.time - last > APART,
    prompt: true,
    begin(director) {
      last = scene.time;
      const unseen = viewer.idle > AWAY;
      director.enter(-1, phones.id, (ctx) => new NightShift(ctx, director, unseen).run(), { ...phones, retort: "shh…" });
    },
  };
}

/** 站哪儿（世界 x）：给他盖外套；桌子右边干活；往前探身够键盘；撕便利贴；往他脑门上贴；临走回头看一眼。 */
const SPOT = { cover: 90, desk: 262, keyboard: 236, pad: 201, brow: 213, farewell: 82 } as const;
/** 身体半宽（个头是 1 时），再离屏幕边留一点。 */
const HALF_BODY = 29;
/** 踮着脚走多快；离得还远就先快点走。 */
const SNEAK = 0.66;
const SCURRY = 1.15;
const FAR = 150;

/** 光标离他的头这么近（世界单位）、又刚动过，就是你凑过来看了；嘘过一次以后，隔这么久（秒）再嘘。 */
const NOSY = 78;
const HUSH_GAP = 7;
/** “嘘”的时候手腕在哪儿：食指正好竖在嘴前（身体局部）。 */
const SHUSH: Vec2 = { x: 36.5, y: -51 };

/** 搭着外套的那只手在身前哪儿（身体局部）。 */
const COAT_ARM: Vec2 = { x: 43, y: -36 };
/** 两只手捏着外套的两边肩膀，提在他后脖颈跟前（世界坐标）；披上去以后拍的地方。 */
const HANG_R: Vec2 = { x: 132, y: 118.5 };
const HANG_L: Vec2 = { x: 117.5, y: 120 };
const PAT: Vec2 = { x: 129, y: 126 };

/** 显示器转到这么侧，手就推不着它的边了，剩下的让它自己转过去。 */
const PUSHED = 0.42;
/** 看着屏幕的哪儿（显示器转过来以后）。 */
const SCREEN_MIDDLE: Vec2 = { x: 209, y: 123 };

/** 便利贴那一叠的顶面正中，和压在上面的笔。 */
const PAD_TOP = pj(NOTE_PAD.x, DESK.h + NOTE_PAD.height, NOTE_PAD.z);
/** 左手捏着便利贴举在眼前（高过桌面，后面是空的墙），右手拿着笔在上面画（身体局部）。 */
const NOTE_HAND: Vec2 = { x: 43, y: -58 };
const WRITING: Vec2 = { x: 48, y: -55 };

/** 值夜班的那位：拿着外套进来，替他干活，贴张便利贴，溜走。每一段返回 false 就是把他弄醒了。 */
class NightShift {
  private readonly host: OfficeContext;
  /** 上一次冲你“嘘”是什么时候（场景时钟）。 */
  private hushed = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly ctx: OfficeContext,
    private readonly director: OfficeDirector,
    /** 来的时候屏幕前没人：他会一直睡到你回来。 */
    private readonly unseen: boolean,
  ) {
    this.host = director.host;
  }

  /** 他还睡着。 */
  private get asleep(): boolean {
    return this.ctx.stage.work.asleep;
  }

  *run(): Script {
    const { ctx, director } = this;
    const { motor, stage } = ctx;
    // 上回盖的那件还搭在椅背上，就不用再带了。
    const coat = stage.hoodie ? null : stage.bring(new ArmHoodie());
    if (coat) lib.bringAlong(ctx, coat, COAT_ARM);
    motor.gait = "tiptoe";
    try {
      if (!(yield* this.waitForSleep())) return;
      stage.helping = true;
      if (yield* this.shift(coat)) return;
      yield* this.caught();
      const b = stage.bounds();
      director.leaveBy(ctx.actor, motor.root.x - b.left < b.right - motor.root.x ? -1 : 1);
    } finally {
      stage.hoodie?.letGo();
      stage.keyboard.release();
      stage.helping = false;
      motor.gait = "walk";
      motor.pace = 1;
      lib.settle(ctx);
    }
  }

  /** 从头到尾，没把他吵醒返回 true。 */
  private *shift(coat: ArmHoodie | null): Generator<Wait, boolean, number> {
    return (
      (yield* this.coverUp(coat)) &&
      (yield* this.turnMonitor(true)) &&
      (yield* this.sizeUp()) &&
      (yield* this.moveKeyboard(1)) &&
      (yield* this.fixEverything()) &&
      (yield* this.turnMonitor(false)) &&
      (yield* this.moveKeyboard(0)) &&
      (yield* this.leaveNote()) &&
      (yield* this.slipAway())
    );
  }

  /** 从控制台点的时候他多半还醒着：先让他趴下，人在画面外等他睡着。 */
  private *waitForSleep(): Generator<Wait, boolean, number> {
    const { host, director } = this;
    for (let t = 0; !this.asleep && t < 30; ) {
      if (host.actor.runner.name !== "nap") director.cue.cue("nap", nap(host));
      t += yield null;
    }
    if (this.asleep) yield 0.6;
    return this.asleep;
  }

  // ------------------------------------------------------------------
  // 走位、嘘
  // ------------------------------------------------------------------

  /** 站位 `x`：靠着屏幕边的时候让一让，整个人还站在屏幕里。 */
  private spot(x: number): () => number {
    const { motor, stage } = this.ctx;
    const half = HALF_BODY * motor.scale;
    return () => {
      const b = stage.bounds();
      return Math.max(b.left + half, Math.min(x, b.right - half));
    };
  }

  /** 踮着脚走过去（要去的地方每帧重读），两只胳膊架着保持平衡；站定了朝着 `facing`。 */
  private *sneak(x: () => number, facing: 1 | -1): Generator<Wait, boolean, number> {
    const { ctx } = this;
    const { motor, stage } = ctx;
    const free = !stage.allProps().some((p) => p.heldBy(motor));
    if (free) this.balance();
    for (;;) {
      motor.lookAt(headOf(this.host)());
      const each = (): boolean => {
        motor.pace = Math.abs(x() - motor.root.x) > FAR ? SCURRY : SNEAK;
        return this.asleep && !this.nosy;
      };
      const there = yield* lib.walkToSpot(ctx, x, { timeout: 30, each });
      if (!this.asleep) return false;
      if (there) break;
      if (!this.nosy) return false;
      yield* this.hush();
      if (free) this.balance();
    }
    motor.pace = 1;
    if (free) for (const side of ["L", "R"] as const) motor.releaseHand(side);
    motor.face(facing);
    yield* until(() => motor.channel("facing") * facing > 0.9, 0.8);
    return this.asleep;
  }

  private balance(): void {
    lib.holdLocal(this.ctx, "L", { x: -44, y: -55 }, SPRING.reach);
    lib.holdLocal(this.ctx, "R", { x: 47, y: -53 }, SPRING.reach);
  }

  /** 站在 `x`，朝着 `facing`：工位被拖走了就走回来。 */
  private *stand(x: number, facing: 1 | -1): Generator<Wait, boolean, number> {
    const { motor } = this.ctx;
    const goal = this.spot(x);
    if (Math.abs(motor.root.x - goal()) > 2.5) return yield* this.sneak(goal, facing);
    motor.face(facing);
    return this.asleep;
  }

  /** 停一停；你凑过来就嘘。他醒了返回 false。 */
  private *pause(seconds: number): Generator<Wait, boolean, number> {
    for (let t = 0; t < seconds; ) {
      if (!this.asleep) return false;
      if (this.nosy) yield* this.hush();
      t += yield null;
    }
    return this.asleep;
  }

  /** 你凑过来看了，该嘘你了。 */
  private get nosy(): boolean {
    const { motor, stage } = this.ctx;
    const { cursor, idle } = stage.viewer;
    if (cursor === null || idle > 0.25 || stage.time < this.hushed + HUSH_GAP) return false;
    return distance(cursor, motor.geometry.head.center) < NOSY;
  }

  /** 冲你竖起一根手指：“嘘——”，看看他，没醒。 */
  private *hush(): Script {
    const { ctx } = this;
    const { motor, speech, stage } = ctx;
    this.hushed = stage.time;
    motor.stopWalking();
    motor.kick("squash", -1.6);
    motor.lookAt(motor.geometry.head.center);
    lib.expr(ctx, "worried");
    // 一根手指竖在嘴前面。
    motor.override("pointR", 1);
    motor.aimFingers("R", -1.5);
    lib.holdLocal(ctx, "R", SHUSH, SPRING.gesture);
    speech.say({ text: "shh…" }, 1.7);
    yield 1.45;
    motor.override("pointR", null);
    motor.aimFingers("R", null);
    motor.releaseHand("R");
    motor.lookAt(headOf(this.host)());
    lib.expr(ctx, "neutral");
    yield 0.35;
  }

  // ------------------------------------------------------------------
  // 盖外套
  // ------------------------------------------------------------------

  private *coverUp(coat: ArmHoodie | null): Generator<Wait, boolean, number> {
    const { ctx, host } = this;
    const { motor, speech, stage } = ctx;
    if (!(yield* this.sneak(this.spot(SPOT.cover), 1))) return false;
    lib.expr(ctx, "happy");
    motor.lookAt(headOf(host)());
    speech.say({ text: "aww~" }, 1.7);
    if (!(yield* this.pause(1.2))) return false;
    lib.expr(ctx, "neutral");

    // 两只手提起来抖开（搭在椅背上的那件，先够到手里）。
    motor.lookAt(HANG_R);
    const hung = (): Vec2 => chairGeometry(stage.chair).backTop;
    if (!coat && !(yield* lib.reach(ctx, "R", hung, { tolerance: 2.5, timeout: 1.6 }))) return this.asleep;
    motor.override("tuck", 1);
    motor.override("gripL", 1);
    motor.override("gripR", 1);
    if (coat) stage.remove(coat);
    stage.hoodie = new Hoodie(motor, coat ? undefined : hung());
    // 提到他后脖颈跟前（工位正好被拖走了就跟过去再提）。
    for (let tries = 0; tries < 3; tries += 1) {
      if (!(yield* this.stand(SPOT.cover, 1))) return false;
      motor.setHandGoal("R", { kind: "world", at: () => HANG_R }, SPRING.reach);
      motor.setHandGoal("L", { kind: "world", at: () => HANG_L }, SPRING.reach);
      pose(ctx, { lean: 0.12 });
      yield null;
      if (yield* until(() => motor.handError("R").distance < 3 && motor.handError("L").distance < 3, 1.4)) break;
    }
    motor.kick("squash", -2.6);
    yield 0.3;
    if (!this.asleep) return false;

    // 撒手，落在他背上；轻轻拍两下。从这时起他醒来就有东西可发现了。
    stage.hoodie?.letGo();
    stage.surprise = { unseen: this.unseen, roused: false, met: false };
    motor.override("gripL", null);
    motor.override("gripR", null);
    motor.releaseHand("L");
    motor.override("tuck", null);
    yield 0.4;
    for (let i = 0; i < 2; i += 1) {
      motor.setHandGoal("R", { kind: "world", at: () => ({ x: PAT.x, y: PAT.y - 7 }) }, SPRING.gesture);
      yield 0.2;
      motor.setHandGoal("R", { kind: "world", at: () => PAT }, SPRING.gesture);
      yield 0.16;
      host.motor.kick("squash", 0.35);
      yield 0.12;
    }
    motor.releaseHand("R");
    pose(ctx, { lean: null });
    if (!(yield* this.pause(0.3))) return false;
    // 冲屏幕外的你竖起手指：看见了别出声。
    yield* this.hush();
    return this.asleep;
  }

  // ------------------------------------------------------------------
  // 显示器、键盘
  // ------------------------------------------------------------------

  /** 走到桌子右边，推着显示器的侧边把它转过来（`out`）、转回去。 */
  private *turnMonitor(out: boolean): Generator<Wait, boolean, number> {
    const { ctx } = this;
    const { motor, stage } = ctx;
    const { monitor, work } = stage;
    for (let tries = 0; monitor.facesOut !== out; tries += 1) {
      if (!(yield* this.stand(SPOT.desk, -1))) return false;
      motor.lookAt(monitor.edge(1));
      const there = yield* lib.reach(ctx, "R", () => monitor.edge(1), { tolerance: 2, speed: 30, timeout: 1.8 });
      if (!there && tries < 3) continue;
      if (out) stage.code.reset();
      monitor.facesOut = out;
      work.rouse();
    }
    // 推到侧过来，松手，剩下的让它自己转过去。
    pose(ctx, { lean: 0.1 });
    yield* until(() => Math.abs(monitor.turn) < PUSHED, 2);
    motor.releaseHand("R");
    pose(ctx, { lean: null });
    yield* until(() => monitor.settled, 2.5);
    return this.asleep;
  }

  /** 看看屏幕：一片红。 */
  private *sizeUp(): Generator<Wait, boolean, number> {
    const { ctx } = this;
    const { motor, speech, stage } = ctx;
    if (!stage.work.bug) stage.work.raise();
    motor.lookAt(SCREEN_MIDDLE);
    lib.expr(ctx, "skeptical");
    motor.kick("squash", -1.4);
    speech.say({ text: "hmm…" }, 1.5);
    return yield* this.pause(1.3);
  }

  /**
   * 把键盘从他脸底下抽过来（`to` = 1），或者推回去（0）：攥着它的右头，倒着走、往前走，手到哪儿它就滑到哪儿。
   * 头一下拽不动——他的脸压在上面，还哼了一声，两个人都僵住了。
   */
  private *moveKeyboard(to: 0 | 1): Generator<Wait, boolean, number> {
    const { ctx } = this;
    const { motor, stage } = ctx;
    const { keyboard } = stage;
    let stuck = to === 1;
    for (let tries = 0; tries < 4 && Math.abs(keyboard.pull - to) > 0.02; tries += 1) {
      // 在哪头攥住：跟前的时候要往前探一步。
      const near = SPOT.keyboard + (SPOT.desk - SPOT.keyboard) * keyboard.pull;
      if (!(yield* this.stand(near, -1))) return false;
      motor.lookAt(keyboard.handle());
      if (!(yield* lib.reach(ctx, "R", () => keyboard.handle(), { tolerance: 1.6, speed: 25, timeout: 2 }))) continue;
      motor.override("gripR", 1);
      if (stuck) {
        stuck = false;
        if (!(yield* this.tug())) return false;
      }
      keyboard.hold(motor, "R");
      yield* this.slide(to);
      keyboard.release();
      motor.override("gripR", null);
      motor.lockFacing(null);
      motor.releaseHand("R");
      if (!this.asleep) return false;
    }
    return this.asleep;
  }

  /** 拽了一下，没拽动。 */
  private *tug(): Generator<Wait, boolean, number> {
    const { ctx, host } = this;
    const { motor, speech, stage } = ctx;
    const at = stage.keyboard.handle();
    motor.setHandGoal("R", { kind: "world", at: () => ({ x: at.x + 2.2, y: at.y }) }, SPRING.gesture);
    pose(ctx, { lean: -0.1 });
    motor.kick("squash", 1.5);
    lib.expr(ctx, "annoyed");
    motor.setMark("anger", 0);
    speech.say({ text: "stuck…" }, 1.4);
    yield 0.75;
    // 他哼了一声，咂咂嘴：别动！
    host.speech.say({ text: "mmh…" }, 1.8);
    host.motor.kick("squash", 1.5);
    motor.setHandGoal("R", { kind: "world", at: () => at }, SPRING.gesture);
    pose(ctx, { lean: null });
    lib.expr(ctx, "shocked");
    motor.setMark("sweat", 1);
    motor.lookAt(headOf(host)());
    motor.kick("squash", -2.4);
    yield 1.7;
    motor.setMark("sweat", null);
    lib.expr(ctx, "focus");
    motor.lookAt(at);
    return this.asleep;
  }

  /** 攥着键盘走：身子挪了几成，键盘就滑过去几成。 */
  private *slide(to: 0 | 1): Script {
    const { ctx } = this;
    const { motor, stage } = ctx;
    const { keyboard } = stage;
    const from = { x: motor.root.x, pull: keyboard.pull };
    const goal = this.spot(to === 1 ? SPOT.desk : SPOT.keyboard);
    motor.lockFacing(-1);
    const path = { pull: from.pull };
    motor.setHandGoal("R", { kind: "world", at: () => keyboard.handle(path.pull) }, SPRING.hold);
    motor.pace = SNEAK * 0.85;
    const follow = (): boolean => {
      const k = clamp01((motor.root.x - from.x) / (goal() - from.x || 1));
      path.pull = from.pull + (to - from.pull) * k;
      return this.asleep && keyboard.held;
    };
    if (yield* lib.walkToSpot(ctx, goal, { timeout: 8, each: follow })) {
      path.pull = to;
      yield* until(() => Math.abs(keyboard.pull - to) < 0.02 || !keyboard.held || !this.asleep, 1.2);
      if (keyboard.held && this.asleep) keyboard.pull = to;
    }
    motor.pace = 1;
  }

  // ------------------------------------------------------------------
  // 替他干活
  // ------------------------------------------------------------------

  /** 一行行改过去：每敲几下，屏幕上这一行就绿一截；敲回车，这行打上勾，他的工单也真的往前走一截。 */
  private *fixEverything(): Generator<Wait, boolean, number> {
    const { ctx } = this;
    const { actor, motor, stage, rng } = ctx;
    const { code, pops, work } = stage;
    const rows = CODE_ROWS.length;
    while (code.fixed < rows) {
      if (!(yield* this.stand(SPOT.desk, -1))) return false;
      lib.expr(ctx, "focus");
      motor.lockFacing(-1);
      motor.lookAt(SCREEN_MIDDLE);
      pose(ctx, { lean: 0.07 });
      const typist = new Typist(ctx);
      yield* typist.settle();
      actor.cadence = TYPE_FPS;
      const goal = this.spot(SPOT.desk);
      while (code.fixed < rows && this.asleep && Math.abs(motor.root.x - goal()) < 5) {
        const row = Math.floor(code.fixed + 1e-6);
        const strokes = Math.round(rng.range(8, 12));
        for (let i = 1; i <= strokes; i += 1) {
          typist.press();
          code.fixed = Math.max(code.fixed, row + (i / (strokes + 1)) * 0.98);
          if (i % 5 === 3) pops.symbol(rng);
          yield* beats(ctx, rng.chance(0.3) ? 1 : 2);
          if (!this.asleep) return false;
          if (this.nosy) break;
        }
        // 你凑过来了：手停在半行上，先嘘你，回头接着敲。
        if (this.nosy) break;
        typist.enter(6);
        yield* beats(ctx, 2);
        typist.enter(0);
        code.fixed = row + 1;
        work.assist(row + 1, rows);
        motor.kick("squash", 0.8);
        yield* beats(ctx, 3);
      }
      actor.cadence = null;
      motor.clearOverrides();
      motor.lockFacing(null);
      for (const side of ["L", "R"] as const) motor.releaseHand(side);
      if (!this.asleep) return false;
      if (this.nosy) yield* this.hush();
    }
    // 全绿了：不敢出声，攥着拳头往上一举。
    lib.expr(ctx, "happy");
    motor.override("gripR", 1);
    lib.holdLocal(ctx, "R", { x: 41, y: -75 }, SPRING.gesture);
    motor.kick("squash", -2.6);
    ctx.effects.sparkle({ x: SCREEN_MIDDLE.x, y: SCREEN_MIDDLE.y - 22 }, 4);
    yield 0.75;
    motor.kick("squash", 1.8);
    motor.override("gripR", null);
    motor.releaseHand("R");
    lib.expr(ctx, "smug");
    return yield* this.pause(0.6);
  }

  // ------------------------------------------------------------------
  // 便利贴
  // ------------------------------------------------------------------

  private *leaveNote(): Generator<Wait, boolean, number> {
    const { ctx, host } = this;
    const { motor, speech, stage } = ctx;
    const note = new StickyNote(stage.notes.next());
    if (!(yield* this.write(note))) return false;
    // 转过身，往他脑门上一贴。
    for (let tries = 0; !note.stuckTo && tries < 3; tries += 1) {
      if (!(yield* this.stand(SPOT.brow, -1))) return false;
      const brow = (): Vec2 => StickyNote.brow(host.motor);
      motor.lookAt(brow());
      lib.expr(ctx, "smug");
      if (!(yield* lib.reach(ctx, "R", brow, { tolerance: 1.4, speed: 25, timeout: 2 }))) continue;
      note.stick(host.motor);
      stage.notes.leave(note.note);
    }
    if (!note.stuckTo) return this.asleep;
    host.motor.kick("squash", 0.5);
    motor.override("gripR", 0);
    motor.setHandGoal("R", { kind: "world", at: () => ({ x: StickyNote.brow(host.motor).x + 3, y: StickyNote.brow(host.motor).y + 5 }) }, SPRING.gesture);
    yield 0.35;
    motor.override("gripR", null);
    motor.releaseHand("R");
    lib.expr(ctx, "happy");
    speech.say({ text: "hehe" }, 1.6);
    motor.kick("squash", 1.4);
    return yield* this.pause(1.5);
  }

  /** 从桌上那叠撕一张，换左手捏着，拿起笔在上面画两下，笔放回去。 */
  private *write(note: StickyNote): Generator<Wait, boolean, number> {
    const { ctx } = this;
    const { motor, stage, rng } = ctx;
    if (!(yield* this.stand(SPOT.pad, 1))) return false;
    lib.expr(ctx, "neutral");
    motor.lockFacing(1);
    motor.lookAt(PAD_TOP);
    motor.override("spreadR", 0.8);
    yield* lib.reach(ctx, "R", PAD_TOP, { tolerance: 1.5, speed: 25, timeout: 2 });
    motor.override("spreadR", null);
    if (!this.asleep) return false;
    stage.bring(note);
    note.attach(motor, "R");
    note.carriedAt = { ...NOTE_HAND };
    lib.carry(ctx, note, SPRING.reach);
    motor.override("tuck", 1);
    motor.override("gripL", 1);
    yield 0.35;
    // 递到左手里。
    motor.setHandGoal("L", { kind: "world", at: () => motor.handEnd("R") }, SPRING.reach);
    yield null;
    yield* until(() => motor.handError("L").distance < 2.2, 0.9);
    note.attach(motor, "L");
    lib.holdLocal(ctx, "L", NOTE_HAND, SPRING.hold);
    // 拿笔。
    yield* lib.reach(ctx, "R", PAD_TOP, { tolerance: 1.8, speed: 30, timeout: 1.6 });
    if (!this.asleep) return false;
    const pen = stage.bring(new Pen());
    pen.attach(motor, "R");
    pen.carriedAt = { ...WRITING };
    motor.override("gripR", 1);
    lib.expr(ctx, "focus");
    for (let i = 0; i < 9; i += 1) {
      const side = i % 2 === 0 ? 1 : -1;
      lib.holdLocal(ctx, "R", { x: WRITING.x + side * rng.range(1.2, 2.6), y: WRITING.y + rng.range(-2.4, 2.4) }, i === 0 ? SPRING.reach : SPRING.gesture);
      motor.lookAt(note.point("center"));
      yield i === 0 ? 0.4 : 0.12;
    }
    if (!this.asleep) return false;
    // 笔放回去，便利贴换回右手。
    yield* lib.reach(ctx, "R", PAD_TOP, { tolerance: 1.8, speed: 30, timeout: 1.6 });
    stage.remove(pen);
    motor.setHandGoal("R", { kind: "world", at: () => motor.handEnd("L") }, SPRING.reach);
    yield null;
    yield* until(() => motor.handError("R").distance < 2.2, 0.9);
    note.attach(motor, "R");
    note.carriedAt = { ...NOTE_HAND };
    lib.carry(ctx, note);
    motor.override("tuck", null);
    motor.override("gripL", null);
    motor.releaseHand("L");
    motor.lockFacing(null);
    return this.asleep;
  }

  // ------------------------------------------------------------------
  // 溜走
  // ------------------------------------------------------------------

  /** 溜到他身后，回头看一眼：晚安。接着踮着脚走一段，剩下的由导演领着走出画面。 */
  private *slipAway(): Generator<Wait, boolean, number> {
    const { ctx, host } = this;
    const { motor, speech, stage } = ctx;
    if (!(yield* this.sneak(this.spot(SPOT.farewell), 1))) return false;
    lib.expr(ctx, "happy");
    motor.lookAt(headOf(host)());
    speech.say({ text: "nighty~" }, 1.9);
    yield* lib.waveHand(ctx, 4);
    if (!(yield* this.pause(0.4))) return false;
    // 走出画面前都踮着脚；屏幕宽的话，走远了就不用踮了。
    return yield* this.sneak(() => Math.max(stage.bounds().left - HALF_BODY - 6, SPOT.farewell - FAR), -1);
  }

  // ------------------------------------------------------------------
  // 他醒了
  // ------------------------------------------------------------------

  /** 当场抓包：僵住，对视，“oops…”，讪讪地溜走。 */
  private *caught(): Script {
    const { ctx, host, director } = this;
    const { motor, speech, stage } = ctx;
    const { cue } = director;
    stage.hoodie?.letGo();
    stage.keyboard.release();
    lib.settle(ctx);
    lib.expr(ctx, "shocked");
    motor.setMark("sweat", 1);
    motor.kick("squash", -3);
    motor.face(host.motor.root.x >= motor.root.x ? 1 : -1);
    yield* watch(ctx, headOf(host), () => cue.available, 3.5);
    cue.cue("caught", stareBack(host, ctx));
    yield* watch(ctx, headOf(host), () => false, 1.3);
    lib.expr(ctx, "worried");
    motor.override("smile", 0.5);
    speech.say({ text: "oops…" }, 1.8);
    yield* watch(ctx, headOf(host), () => false, 1.2);
  }
}

/** 主角那一半：迷迷糊糊地被弄醒，抬头就看见有人动他的键盘。 */
function* stareBack(host: OfficeContext, guest: OfficeContext): Script {
  if (!(yield* settleDown(host))) return;
  const { motor, speech, stage } = host;
  if (stage.surprise) stage.surprise.met = true;
  try {
    if (guest.motor.root.x < motor.root.x) yield* turnToVisitor(host, guest, 8);
    else motor.lockFacing(1);
    lib.expr(host, "skeptical");
    motor.setMark("question", 1);
    speech.say({ text: "…?" }, 1.6);
    yield* watch(host, headOf(guest), () => false, 2.6);
  } finally {
    lib.cleanup(host);
  }
}
