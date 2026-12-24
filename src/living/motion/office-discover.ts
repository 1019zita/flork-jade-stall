import { SPRING } from "../core/dynamics";
import { clamp01, distance, type Vec2 } from "../core/math";
import { NOTE_SIZE, NOTE_SLOTS, StickyNote } from "../scene/night-kit";
import * as lib from "./action-library";
import { until, type Script, type Wait } from "./actions";
import { SCREEN, settleDown, type OfficeContext } from "./office-actions";

/**
 * 一觉醒来：屏幕全绿了，背上滑下来一件外套，脑门上贴着张便利贴（同事怎么来的见 cast/office/nightshift.ts）。
 *
 * 看眼下的样子一件件来，所以哪一步被打断了（戳他、拎他）都能接着演，大脑会再叫一遍（behavior/office-routine.ts）：
 * 同事没来得及归位的显示器、键盘先摆回去；屏幕还绿着就先愣住；脑门上（或者手里）有便利贴就看看写了什么，贴到显示器背后攒着；
 * 要是只留下一件外套，也得回头找找是谁盖的。
 */

/** 揭下来的便利贴捏在眼前哪儿看（身体局部）。 */
const READ_AT: Vec2 = { x: 50, y: -50 };
/** 转显示器、贴便利贴、够键盘时，椅子往前滑多少。 */
const REACH_ROLL = 17;
/** 显示器转到这么侧，手就推不着它的边了，剩下的让它自己转过去。 */
const PUSHED = 0.4;

export function* discover(ctx: OfficeContext): Script {
  const { motor, stage } = ctx;
  if (!stage.surprise || !(yield* settleDown(ctx))) return;
  try {
    motor.lockFacing(1);
    motor.legSwing = 0.1;
    yield* comeTo(ctx);
    const onlyCoat = !stage.work.gift && !stage.noteOn(motor);
    yield* tidyDesk(ctx);
    if (stage.work.gift) yield* allGreen(ctx);
    if (onlyCoat) yield* wonder(ctx);
    for (let tries = 0; stage.noteOn(motor) && tries < 3; tries += 1) yield* keepNote(ctx);
    // 怎么都贴不过去（手够不着）：直接算他收下了，不能让它一直粘在脑门上。
    const left = stage.noteOn(motor);
    if (left) {
      stage.notes.stick(left.note);
      stage.remove(left);
    }
    stage.surprise = null;
  } finally {
    lib.cleanup(ctx);
  }
}

/** 睡懵了，坐起来缓一缓。 */
function* comeTo(ctx: OfficeContext): Script {
  const { motor, stage } = ctx;
  const { surprise } = stage;
  if (!surprise || surprise.roused) return;
  lib.expr(ctx, "weary");
  motor.override("eyeOpen", 0.35);
  motor.lookAt({ x: SCREEN.x - 8, y: SCREEN.y + 26 });
  yield 0.75;
  motor.override("eyeOpen", 0);
  yield 0.16;
  motor.override("eyeOpen", null);
  motor.lookAt(SCREEN);
  yield 0.4;
  surprise.roused = true;
}

// ---------------------------------------------------------------------------
// 把桌子收拾回来（同事半路被打断，没来得及归位）
// ---------------------------------------------------------------------------

function* tidyDesk(ctx: OfficeContext): Script {
  const { motor, speech, stage } = ctx;
  const { monitor, keyboard } = stage;
  if (!monitor.facesOut && !keyboard.moved) return;
  lib.expr(ctx, "curious");
  motor.setMark("question", 1);
  motor.kick("squash", -1.8);
  speech.say({ text: "…?" }, 1.4);
  yield 1;
  motor.setMark("question", null);
  stage.chairRoll = REACH_ROLL;
  if (monitor.facesOut) {
    motor.lookAt(monitor.edge(-1));
    yield* lib.reach(ctx, "R", () => monitor.edge(-1), { tolerance: 2, timeout: 2 });
    monitor.facesOut = false;
    stage.work.rouse();
    yield* until(() => Math.abs(monitor.turn) < PUSHED, 2);
    motor.releaseHand("R");
    yield* until(() => monitor.settled, 2);
  }
  if (keyboard.moved) yield* pullBackKeyboard(ctx);
  yield 0.2;
}

/** 够着键盘靠他这一头，拖回跟前。 */
function* pullBackKeyboard(ctx: OfficeContext): Script {
  const { motor, stage } = ctx;
  const { keyboard } = stage;
  const end = (): Vec2 => keyboard.keyAt(0.06, 0.5);
  motor.lookAt(end());
  yield* lib.reach(ctx, "R", end, { tolerance: 2, timeout: 2.4 });
  motor.override("gripR", 1);
  // 没够着（工位正被拖着）就算了：键盘自己滑回来，总比一直晾在那边强。
  if (distance(motor.handEnd("R"), end()) < 4) keyboard.hold(motor, "R");
  const from = keyboard.pull;
  for (let t = 0; t < 1 && keyboard.moved; ) {
    const left = from * (1 - clamp01(t * 1.15));
    if (!keyboard.held) keyboard.pull = left;
    const { x, y } = keyboard.keyAt(0.06, 0.5, left);
    motor.setHandGoal("R", { kind: "world", at: () => ({ x, y }) }, SPRING.hold);
    t += yield null;
  }
  keyboard.release();
  keyboard.pull = 0;
  motor.override("gripR", null);
  motor.releaseHand("R");
}

// ---------------------------------------------------------------------------
// 屏幕全绿了
// ---------------------------------------------------------------------------

function* allGreen(ctx: OfficeContext): Script {
  const { motor, speech, stage, rng } = ctx;
  // 一愣：眨两下眼，凑过去看。
  motor.lookAt(SCREEN);
  motor.kick("squash", -3.4);
  lib.expr(ctx, "shocked");
  stage.chairRoll = -4;
  yield 0.45;
  speech.say({ text: "all green?!" }, 2.4);
  yield 0.75;
  stage.chairRoll = 13;
  motor.override("lean", 0.26);
  for (let i = 0; i < 4; i += 1) {
    motor.lookAt({ x: SCREEN.x + rng.range(-10, 12), y: SCREEN.y - 14 + i * 9 });
    yield 0.36;
  }
  stage.work.seen();
  motor.override("lean", null);
  stage.chairRoll = 0;
  lib.expr(ctx, "confused");
  yield 0.5;
}

// ---------------------------------------------------------------------------
// 脑门上的便利贴
// ---------------------------------------------------------------------------

/** 摸到脑门上有东西，揭下来看；看完四下找找是谁，贴到显示器背后。 */
function* keepNote(ctx: OfficeContext): Script {
  const { motor } = ctx;
  const note = ctx.stage.noteOn(motor);
  if (!note || (note.stuckTo === motor && !(yield* peel(ctx, note)))) return;
  if (!note.read) yield* read(ctx, note);
  yield* pinUp(ctx, note);
}

function* peel(ctx: OfficeContext, note: StickyNote): Generator<Wait, boolean, number> {
  const { motor } = ctx;
  lib.expr(ctx, "curious");
  // 眼睛往上翻：脑门上好像有什么。
  motor.lookAt(StickyNote.brow(motor));
  yield 0.5;
  motor.override("spreadR", 0.8);
  const there = yield* lib.reach(ctx, "R", () => StickyNote.brow(motor), { tolerance: 1.2, speed: 25, timeout: 2.4 });
  motor.override("spreadR", null);
  if (!there) return false;
  motor.override("gripR", 1);
  yield 0.2;
  // 揭下来：头跟着被扯了一下。从这时起它就归这只手，中途被打断也一直捏着。
  note.attach(motor, "R");
  note.carriedAt = { ...READ_AT };
  motor.kick("headTilt", 0.9);
  motor.kick("squash", -1.4);
  return true;
}

function* read(ctx: OfficeContext, note: StickyNote): Script {
  const { motor, speech } = ctx;
  lib.carry(ctx, note, SPRING.reach);
  motor.lookAt(note.point("center"));
  lib.expr(ctx, "curious");
  yield 0.6;
  // 上面画了什么，放大了给你也看看。
  speech.say({ piece: note }, 2.3);
  motor.lookAt(note.point("center"));
  yield 1.1;
  lib.expr(ctx, "happy");
  motor.override("eyeOpen", 1);
  motor.override("eyeCurve", 0);
  yield 1.2;
  motor.override("eyeOpen", null);
  motor.override("eyeCurve", null);
  speech.say({ text: "aww~" }, 1.6);
  motor.kick("squash", 1.6);
  yield 1.5;
  note.read = true;
  yield* wonder(ctx);
}

/** 谁呀？连人带椅转过去看看身后，没人；再转回来。当面撞见过就不用找了。 */
function* wonder(ctx: OfficeContext): Script {
  const { motor, speech, stage } = ctx;
  if (stage.surprise?.met) return;
  lib.expr(ctx, "curious");
  motor.lockFacing(-1);
  const { x, y } = motor.geometry.head.center;
  motor.lookAt({ x: x - 90, y: y - 4 });
  yield 0.6;
  speech.say({ text: "who?" }, 1.5);
  yield 1.3;
  motor.lockFacing(1);
  motor.lookAt(null);
  yield* until(() => motor.channel("facing") > 0.9, 1.2);
  stage.chairRoll = 0;
}

/** 贴到显示器背后离他最近的那一格，和以前收到的攒在一起。 */
function* pinUp(ctx: OfficeContext, note: StickyNote): Script {
  const { motor, stage } = ctx;
  const { at } = NOTE_SLOTS[0];
  // 捏着上沿，所以手比便利贴正中高一点。
  const edge = { x: at.x, y: at.y - NOTE_SIZE * 0.39 };
  lib.expr(ctx, "happy");
  motor.override("eyeOpen", 1);
  motor.override("eyeCurve", 0);
  stage.chairRoll = REACH_ROLL;
  motor.lookAt(at);
  if (!(yield* lib.reach(ctx, "R", edge, { tolerance: 1.2, speed: 25, timeout: 2.6 }))) return;
  stage.notes.stick(note.note);
  stage.remove(note);
  // 按一按，贴牢。
  motor.override("gripR", 0);
  yield* lib.reach(ctx, "R", { x: at.x, y: at.y + 1.5 }, { spring: SPRING.gesture, tolerance: 1.5, timeout: 0.5 });
  motor.kick("squash", 0.9);
  yield 0.25;
  motor.override("gripR", null);
  motor.releaseHand("R");
  // 往后靠靠，看着乐。
  stage.chairRoll = -3;
  motor.override("lean", -0.08);
  motor.override("eyeOpen", null);
  motor.override("eyeCurve", null);
  yield 1.1;
  motor.override("lean", null);
}
