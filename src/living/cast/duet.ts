import type { Vec2 } from "../core/math";
import { expr, settle, walkToSpot, type ActorContext } from "../motion/action-library";
import { Coroutine, type Script, type Wait } from "../motion/actions";
import type { CharacterMotor } from "../motion/motor";
import type { Stage } from "../scene/stage";
import type { Director } from "./director";

/**
 * 来访的戏里两个人对着演的那一段，和来人这边通用的走位。
 *
 * 来人的脚本是主线：走到站位（{@link arrive}），等主角有空，两个人各演各的那一半（{@link duet}）。
 * 两半之间不数秒，靠“手真的碰到了”“东西真的递过去了”这样的条件互相等，每个等都有上限，谁也不会卡死。
 */

/** 走路速度（与运动层一致，估算超时用）。 */
const WALK_SPEED = 44;
/** 离站位比这还远（世界单位）就小跑过来。 */
const HURRY = 200;
/** 主角一直腾不出空（被拎走了、被人摸着头），来人肯等多久（秒）；等到一半会探头问一声。 */
const PATIENCE = 26;
/** 演到一半断了（主角被戳、工位被拖走），最多重来几遍。 */
const TRIES = 3;
/** 离站位偏出这么多就够不着了：走回去再来。 */
const DRIFT = 14;

/** 站在自己的位置上：被拖开了（场景被拖走）就走回来，站定了就朝着 `facing`。返回是否站在位置上。 */
export function keepSpot(motor: CharacterMotor, x: number, facing: 1 | -1): boolean {
  if (motor.walkGoal !== null) return false;
  if (Math.abs(motor.root.x - x) > 3) {
    motor.walkTo(x);
    return false;
  }
  motor.face(facing);
  return true;
}

/** 走到站位（跟着场景走，每帧重读），站定了朝着 `facing`；远就小跑。半路上 `each()` 说不去了就停下。返回到了没有。 */
export function* arrive(
  ctx: ActorContext,
  x: () => number,
  facing: 1 | -1,
  each?: () => boolean,
): Generator<Wait, boolean, number> {
  const { motor } = ctx;
  const far = Math.abs(x() - motor.root.x);
  motor.pace = far > HURRY ? 1.45 : 1.1;
  try {
    if (!(yield* walkToSpot(ctx, x, { timeout: far / (WALK_SPEED * motor.pace) + 10, each }))) return false;
  } finally {
    motor.pace = 1;
  }
  motor.face(facing);
  return true;
}

/** 看着一个会动的地方，直到 `done()` 或者过了 `seconds` 秒。返回是不是等到了。 */
export function* watch(ctx: ActorContext, at: () => Vec2, done: () => boolean, seconds: number): Generator<Wait, boolean, number> {
  for (let t = 0; t < seconds; ) {
    ctx.motor.lookAt(at());
    if (done()) return true;
    t += yield null;
  }
  return done();
}

/** 没等到：嘟囔一句（之后由导演领着走出画面）。 */
export function* giveUp(ctx: ActorContext): Script {
  const { motor, speech, rng } = ctx;
  settle(ctx);
  expr(ctx, "annoyed");
  motor.kick("squash", -1.2);
  speech.say({ text: rng.chance(0.5) ? "hmph" : "…?" }, 1.4);
  yield 1.3;
}

export interface Duet {
  /** 主角那一半在大脑里的动作名。 */
  readonly name: string;
  /** 来人站哪儿（每帧重读），站定了朝哪边。来人那一半要自己挪步，就一起改这里。 */
  readonly spot: () => number;
  readonly facing: 1 | -1;
  /** 两半各是什么：重来时重新要一份。 */
  readonly host: () => Script;
  readonly guest: () => Script;
  /** 要紧的那一下演成了（杯子递到了手里、掌击上了）：之后谁被打断都不用重来。 */
  readonly settled: () => boolean;
  /** 还演得成吗：不成就不等了。缺省一直演得成。 */
  readonly alive?: () => boolean;
}

/** 主角那一半：演完了，还是中途断了。 */
interface Half {
  over: boolean;
}

/**
 * 两个人对着演一段。来人站在站位上，等主角腾出手来（在家、没被拎着、手上没有更要紧的事）就开演；
 * 主角被打断、工位被拖开了，来人就收起架势走回站位，等他回来从头再来（各人那一半自己认得哪些已经做过了）。
 * 来人这一半演完就返回，主角那一半接着演完（来人都走了，他还靠在椅子上喝那杯咖啡）。
 * 来人自己被打断（被拎走、被戳急了），主角那一半也跟着停。返回要紧的那一下演成没有。
 */
export function* duet<S extends Stage>(ctx: ActorContext<S>, director: Director<S>, act: Duet): Generator<Wait, boolean, number> {
  const { motor, speech } = ctx;
  const { cue, host } = director;
  let waited = 0;
  let tries = 0;
  let asked = false;
  while (!act.settled()) {
    if (waited > PATIENCE || tries >= TRIES || act.alive?.() === false) return false;
    const there = keepSpot(motor, act.spot(), act.facing);
    if (there) motor.lookAt(host.motor.geometry.head.center);
    if (there && cue.available) {
      const half: Half = { over: false };
      if (cue.cue(act.name, tracked(act.host(), half))) {
        tries += 1;
        yield* together(ctx, director, act, half);
        continue;
      }
    }
    if (!asked && waited > PATIENCE * 0.5) {
      asked = true;
      expr(ctx, "skeptical");
      speech.say({ text: "…?" }, 1.4);
    }
    waited += yield null;
  }
  return true;
}

function* tracked(script: Script, half: Half): Script {
  try {
    yield* script;
  } finally {
    half.over = true;
  }
}

/** 两半并排演，直到来人这一半演完；要紧的那一下还没成、主角那边就断了（或者站位被拖开了），这一遍作废。 */
function* together<S extends Stage>(ctx: ActorContext<S>, director: Director<S>, act: Duet, half: Half): Script {
  const { motor } = ctx;
  const mine = new Coroutine(act.guest());
  let dt = 0;
  try {
    for (;;) {
      mine.step(dt);
      if (mine.done) break;
      if (!act.settled()) {
        const adrift = motor.walkGoal === null && Math.abs(motor.root.x - act.spot()) > DRIFT;
        if (half.over || adrift) break;
      }
      dt = yield null;
    }
  } finally {
    mine.cancel();
    if (!half.over && !act.settled()) director.cue.stop(act.name);
  }
  if (!act.settled()) settle(ctx);
}
