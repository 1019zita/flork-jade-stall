import { SPRING } from "../core/dynamics";
import { add, type Vec2 } from "../core/math";
import { expr, holdLocal, settle, walkToSpot } from "../motion/action-library";
import { until, type Script, type Wait } from "../motion/actions";
import { onTray, productOnTray, serveBuyer, type StallContext } from "../motion/jade-actions";
import type { CharacterMotor } from "../motion/motor";
import { dealSpots, type Deal, type StallScene, type WorkState } from "../scene/stall-scene";
import type { Director, Visit } from "./director";

/** 成品摆出来以后，有多大机会来一位买主；来的话，摆出来多久之后到（秒）。 */
const BUYER_CHANCE = 0.8;
const BUYER_DELAY: readonly [number, number] = [4, 12];
/** 买主站的地方离屏幕边至少这么远（整个人在屏幕里）。 */
const ROOM = 34;
/** 买主离站位这么近时，老板看见了来招呼（世界单位）。 */
const NOTICE = 260;
/** 买主站定以后肯等多久（秒）：老板被叫走了也算在里面。 */
const PATIENCE: readonly [number, number] = [24, 32];
/** 伸手接没接着，最多再试几次。 */
const TAKE_TRIES = 3;
/** 走路速度（与运动层一致，估算超时用）。 */
const WALK_SPEED = 44;
/** 接过来以后拿在哪（身体局部坐标，面朝 +x）：举到脸前一臂远端详；走的时候收到胸前。吻部在 (32, -55)。 */
const LOOK_HOLD = { x: 50, y: -50 };
const CARRY_HOLD = { x: 40, y: -40 };

/** 摊位的哪几头站得下买主：只有全屏才有（旧的摊位小窗里没有地方让人走进来）。 */
function roomyEnds(scene: StallScene): (-1 | 1)[] {
  const s = scene.screen;
  if (!s) return [];
  return ([-1, 1] as const).filter((end) => {
    const x = dealSpots(end).buyerX;
    return x - ROOM >= s.left && x + ROOM <= s.right;
  });
}

/**
 * “买主来了”：成品在托盘上摆了一会儿，一位买主从屏幕那一边走过来，站到摊位的一头；
 * 老板看见了，从托盘上拿起成品走过去递给他；买主接过去端详一番、很高兴，拿着走出画面。
 * 卖掉以后老板就收摊换下一块料（营业循环看 WorkState.sold）。
 *
 * 一件成品最多来一位买主，有时一位也不来（晾够了照旧收摊）。哪一头有地方站就从哪一头来。
 */
export function buyerVisit(scene: StallScene): Visit<StallScene> {
  /** 已经为哪一单拿过主意（每块料的营业状态都是新的一份）。 */
  let decided: WorkState | null = null;
  /** 这一单的买主什么时候到（场景时钟）；Infinity = 这一单没有买主。 */
  let comeAt = Number.POSITIVE_INFINITY;
  return {
    name: "buyer",
    possible() {
      const w = scene.work;
      return w.stage === "shown" && !w.sold && !w.deal && productOnTray(scene) !== null && roomyEnds(scene).length > 0;
    },
    due(director) {
      const w = scene.work;
      if (decided !== w) {
        decided = w;
        const { rng } = director;
        comeAt = rng.chance(BUYER_CHANCE) ? w.shownAt + rng.range(BUYER_DELAY[0], BUYER_DELAY[1]) : Number.POSITIVE_INFINITY;
      }
      return scene.time >= comeAt;
    },
    begin(director) {
      const piece = productOnTray(scene);
      const ends = roomyEnds(scene);
      if (!piece || ends.length === 0) return;
      const end = director.rng.pick(ends);
      comeAt = Number.POSITIVE_INFINITY;
      director.enter(end, "buyer", (ctx) => {
        const deal: Deal = { piece, buyer: ctx.motor, end, phase: "coming", serving: false, offered: false };
        scene.work.deal = deal;
        return buyer(ctx, deal, director);
      });
    },
  };
}

/**
 * 买主：走过来 → 站定打招呼 → 等老板递过来 → 伸手接 → 端详、高兴。演完由导演领着走出画面（拿着成品）。
 * 老板被打断（戳、拎走、震飞）就等他回来再叫一声；站的地方被拖出了屏幕、成品没了、等太久，就嘟囔一句走人。
 */
function* buyer(ctx: StallContext, deal: Deal, director: Director<StallScene>): Script {
  const { motor, speech, stage: scene, effects, rng } = ctx;
  const { piece } = deal;
  const host = director.host;
  const spots = dealSpots(deal.end);
  /** 站着时朝着摊子（他在摊位外面那一头）。 */
  const toStall: 1 | -1 = deal.end < 0 ? 1 : -1;
  const hostHead = (): Vec2 => host.motor.geometry.head.center;
  /** 还谈得成：成品在托盘上或在老板手里，站的地方还在屏幕上。 */
  const alive = (): boolean => !piece.gone && (onTray(scene, piece) || piece.heldBy(host.motor)) && roomyEnds(scene).includes(deal.end);
  /** 老板有空就请他来招呼（他被打断了，回来接着招呼）。 */
  const callHost = (): void => {
    const cue = director.cue;
    if (!deal.serving && cue.autonomy && cue.available) cue.cue("serve", serveBuyer(host, deal));
  };
  try {
    // 1) 从屏幕边上走过来：远就小跑；快到了老板看见，过来招呼。
    const far = Math.abs(spots.buyerX - motor.root.x);
    motor.pace = far > 200 ? 1.45 : 1.1;
    const arrived = yield* walkToSpot(ctx, () => spots.buyerX, {
      timeout: far / (WALK_SPEED * motor.pace) + 10,
      each: () => {
        if (Math.abs(motor.root.x - spots.buyerX) < NOTICE) callHost();
        return alive();
      },
    });
    motor.pace = 1;
    if (!arrived) return;
    // 2) 站定，朝着摊子打招呼。
    motor.face(toStall);
    motor.lookAt(hostHead());
    expr(ctx, "happy");
    motor.kick("squash", 1.2);
    speech.say({ text: "hi!" }, 1.5);
    deal.phase = "waiting";
    // 3) 等老板递过来，递过来就伸手接。
    const patience = rng.range(PATIENCE[0], PATIENCE[1]);
    let waited = 0;
    let asked = false;
    let tries = 0;
    for (;;) {
      if (!alive() || waited > patience || tries >= TAKE_TRIES) {
        yield* giveUp(ctx);
        return;
      }
      callHost();
      const atSpot = keepSpot(motor, spots.buyerX, toStall);
      if (deal.offered && atSpot) {
        tries += 1;
        if (yield* take(ctx, deal, host.motor, toStall)) break;
        continue;
      }
      motor.lookAt(piece.heldBy(host.motor) ? piece.point("center") : hostHead());
      if (!asked && !deal.serving && waited > patience * 0.55) {
        // 等了半天老板还没过来：探头问一声。
        asked = true;
        expr(ctx, "skeptical");
        speech.say({ text: "…?" }, 1.4);
      }
      waited += yield null;
    }
    // 4) 接到了：这一单卖掉了。
    deal.phase = "taken";
    if (scene.work.deal === deal) scene.work.sold = true;
    // 5) 举到脸前端详，高兴。
    holdLocal(ctx, "R", LOOK_HOLD);
    expr(ctx, "curious");
    yield* look(ctx, () => piece.point("center"), 1.1);
    const tier = piece.stone.result.tier;
    if (tier === "rare" || tier === "great") {
      expr(ctx, "shocked");
      motor.kick("squash", -2.4);
      effects.sparkle(piece.point("center"), 3);
      speech.say({ text: "WOW!!" }, 1.6);
    } else {
      expr(ctx, "happy");
      speech.say({ text: rng.chance(0.5) ? "hmm… nice" : "nice cut~" }, 1.6);
    }
    yield* look(ctx, () => piece.point("center"), 1.5);
    expr(ctx, "happy");
    motor.lookAt(hostHead());
    motor.kick("squash", 1.4);
    speech.say({ text: "♪" }, 1.2);
    // 收到胸前，拿着走。
    holdLocal(ctx, "R", CARRY_HOLD);
    yield 0.9;
  } finally {
    motor.pace = 1;
    deal.phase = "gone";
    deal.offered = false;
    if (scene.work.deal === deal) scene.work.deal = null;
    settle(ctx);
  }
}

/** 站在自己的位置上：被拖开了（场景被拖走）就走回来，站定了就朝着摊子。返回是否站在位置上。 */
function keepSpot(motor: CharacterMotor, x: number, toStall: 1 | -1): boolean {
  if (motor.walkGoal !== null) return false;
  if (Math.abs(motor.root.x - x) > 3) {
    motor.walkTo(x);
    return false;
  }
  motor.face(toStall);
  return true;
}

/**
 * 伸手接：手扣在成品朝着自己的那一边，碰到了就换到自己手里（Prop.handTo：东西不跳、不翻面）。
 * 老板缩回手（被打断、等不及）就算了。返回是否接到。
 */
function* take(ctx: StallContext, deal: Deal, host: CharacterMotor, toStall: 1 | -1): Generator<Wait, boolean, number> {
  const { motor } = ctx;
  const { piece } = deal;
  const near = (): Vec2 => add(piece.point("center"), { x: -toStall * Math.min(4, piece.size.w * 0.3), y: 0 });
  expr(ctx, "happy");
  motor.lookAt(piece.point("center"));
  motor.override("spreadR", 0.8);
  motor.setHandGoal("R", { kind: "world", at: near }, SPRING.reach);
  yield null;
  const touched = yield* until(() => {
    if (!deal.offered) return true;
    const e = motor.handError("R");
    return e.distance < 2.5 && e.speed < 30;
  }, 2.5);
  motor.override("spreadR", null);
  if (!touched || !deal.offered || !piece.heldBy(host)) {
    motor.releaseHand("R");
    return false;
  }
  piece.handTo(motor, "R");
  piece.seated = null;
  motor.override("gripR", 1);
  motor.kick("gripR", 4);
  return true;
}

/** 看着一个会动的点等一会儿。 */
function* look(ctx: StallContext, at: () => Vec2, seconds: number): Script {
  let t = 0;
  while (t < seconds) {
    ctx.motor.lookAt(at());
    t += yield null;
  }
}

/** 没等到：嘟囔一句，走人（导演领着他走出画面）。 */
function* giveUp(ctx: StallContext): Script {
  const { motor, speech, rng } = ctx;
  motor.releaseHand("R");
  expr(ctx, "annoyed");
  motor.kick("squash", -1.2);
  speech.say({ text: rng.chance(0.5) ? "hmph" : "…?" }, 1.4);
  yield 1.3;
}
