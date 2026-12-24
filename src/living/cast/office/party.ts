import { SPRING } from "../../core/dynamics";
import type { Vec2 } from "../../core/math";
import type { Rng } from "../../core/random";
import type { BubbleText } from "../../scene/bubble-art";
import * as lib from "../../motion/action-library";
import { until, type Script } from "../../motion/actions";
import type { OfficeContext } from "../../motion/office-actions";
import { Popper } from "../../scene/guest-props";
import type { OfficeScene } from "../../scene/office-scene";
import { COLLEAGUES, type Colleague } from "../colleagues";
import { arrive } from "../duet";
import { behindX, bounce, FRONT_X, headOf, receiving, roomySide, type OfficeDirector, type OfficeVisit } from "./common";

/** 上线庆祝：工单一交，几个同事从两边拥进来，人到齐了一个接一个拉响礼炮，彩纸屑落他一身。 */

/** 交完工单多久之内来才叫庆祝（秒）；第一次交一定来，之后一半的机会。 */
const FRESH = 9;
const ODDS = 0.5;
/** 站成一排时两个人隔多远。 */
const APART = 68;
/** 有人还在路上，先到的最多等这么久（秒）。 */
const PATIENCE = 11;
/** 举着礼炮走、对着他头顶拉响（右手，身体局部）。 */
const CARRY: Vec2 = { x: 40, y: -36 };
const AIM: Vec2 = { x: 45, y: -60 };
const HALF_BODY = 29;

interface Guest {
  readonly who: Colleague;
  readonly from: -1 | 1;
  readonly spot: () => number;
  readonly line: BubbleText;
}

/** 大家共用的：还等几个人、从什么时候等起、主角乐过没有。 */
interface Party {
  expected: number;
  arrived: number;
  since: number;
  cheered: boolean;
}

export function partyVisit(scene: OfficeScene): OfficeVisit {
  const { work } = scene;
  /** 每张工单只抽一次签：抽的是第几张、来不来。 */
  const drawn = { ticket: 0, coming: false };
  return {
    name: "party",
    prompt: true,
    possible: receiving,
    due(director) {
      if (work.sinceShip > FRESH) return false;
      if (drawn.ticket !== work.shipped) {
        drawn.coming = drawn.ticket === 0 || director.rng.chance(ODDS);
        drawn.ticket = work.shipped;
      }
      return drawn.coming;
    },
    weight: () => 6,
    begin(director) {
      drawn.ticket = work.shipped;
      drawn.coming = false;
      const guests = guestList(scene, director.rng);
      const party: Party = { expected: guests.length, arrived: 0, since: Number.POSITIVE_INFINITY, cheered: false };
      guests.forEach((guest, i) => {
        director.enter(guest.from, guest.who.id, (ctx) => celebrate(ctx, director, guest, party, i), guest.who);
      });
    },
  };
}

/** 谁站哪儿：红领带从右边来站在桌前，戴耳机的从左边来站在他身后；地方大的那一边再多来一个，其余几位里谁有空谁来。 */
function guestList(scene: OfficeScene, rng: Rng): Guest[] {
  const { tie, phones, badge, sprout, beanie } = COLLEAGUES;
  const behind = (): number => behindX(scene, phones.scale);
  const guests: Guest[] = [
    { who: tie, from: 1, spot: () => FRONT_X, line: "yay!" },
    { who: phones, from: -1, spot: behind, line: "WOW!!" },
  ];
  const side = roomySide(scene);
  const extra = (): number => (side < 0 ? behind() - APART : FRONT_X + APART);
  const b = scene.bounds();
  const x = extra();
  const third: Colleague = rng.pick([badge, sprout, beanie]);
  const half = HALF_BODY * third.scale;
  if (x - half > b.left && x + half < b.right) guests.push({ who: third, from: side, spot: extra, line: "yay!" });
  return guests;
}

function* celebrate(ctx: OfficeContext, director: OfficeDirector, guest: Guest, party: Party, order: number): Script {
  const { motor, speech, stage, effects, rng } = ctx;
  const { host, cue } = director;
  const popper = stage.bring(new Popper());
  lib.bringAlong(ctx, popper, CARRY);
  const facing = guest.spot() < stage.home.x ? 1 : -1;
  let here = false;
  try {
    lib.expr(ctx, "happy");
    if (!(yield* arrive(ctx, guest.spot, facing))) return;
    here = true;
    party.arrived += 1;
    party.since = Math.min(party.since, stage.time);
    motor.lookAt(headOf(host)());
    // 人到齐（或者等得够久）了再一起来。
    yield* until(() => party.arrived >= party.expected || stage.time - party.since > PATIENCE, PATIENCE + 6);
    yield 0.25 + order * 0.28;
    popper.carriedAt = { ...AIM };
    lib.carry(ctx, popper, SPRING.gesture);
    motor.override("squash", 0.06);
    yield 0.42;
    motor.override("squash", null);
    // 砰！
    const mouth = popper.point("nozzle");
    effects.confetti(mouth, popper.forwardAngle());
    effects.clap(mouth, 7);
    motor.kick("squash", 3);
    if (!party.cheered && cue.available) {
      party.cheered = true;
      cue.cue("party", cheer(host));
    }
    yield 0.2;
    speech.say({ text: guest.line }, 1.9);
    yield* bounce(ctx, 4);
    motor.override("spreadL", 1);
    lib.holdLocal(ctx, "L", { x: -34, y: -76 }, SPRING.gesture);
    yield* bounce(ctx, 2);
    motor.override("spreadL", null);
    motor.releaseHand("L");
    popper.carriedAt = { ...CARRY };
    lib.carry(ctx, popper, SPRING.reach);
    yield rng.range(0.5, 1.3);
  } finally {
    if (!here) party.expected -= 1;
    if (popper.heldBy(motor)) popper.carriedAt = { ...CARRY };
    lib.settle(ctx);
  }
}

/** 主角：先吓一跳，接着乐得两只手都举起来。 */
function* cheer(host: OfficeContext): Script {
  const { motor, speech, stage } = host;
  try {
    lib.expr(host, "shocked");
    motor.kick("squash", -3.6);
    yield 0.5;
    lib.expr(host, "happy");
    speech.say({ text: "WOW!!" }, 2);
    if (motor.seated) stage.chairRoll = -4;
    motor.override("spreadL", 1);
    motor.override("spreadR", 1);
    lib.holdLocal(host, "L", { x: -38, y: -76 }, SPRING.gesture);
    lib.holdLocal(host, "R", { x: 42, y: -73 }, SPRING.gesture);
    yield* bounce(host, 5);
    motor.releaseHand("L");
    motor.releaseHand("R");
    motor.override("spreadL", null);
    motor.override("spreadR", null);
    yield 0.9;
  } finally {
    lib.cleanup(host);
  }
}
