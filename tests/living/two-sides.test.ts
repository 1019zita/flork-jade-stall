import { describe, expect, it } from "vitest";
import type { FormId } from "../../src/living/app/form";
import { firstForm, FORM_IDS, FORMS } from "../../src/living/app/forms";
import { PANEL_WIDTH, placePanel } from "../../src/living/app/panel-placement";
import { Session } from "../../src/living/app/session";
import { Turntable } from "../../src/living/app/turntable";
import type { Senses } from "../../src/living/behavior/brain";
import { Rng } from "../../src/living/core/random";
import type { PanelPlacement } from "../../src/living/devtools/dev-panel";
import type { View } from "../../src/living/render/compositor";
import { SIDES } from "../../src/living/rig/flork-model";
import type { OfficeScene } from "../../src/living/scene/office-scene";
import type { StageFrame } from "../../src/living/scene/stage";
import type { StallScene } from "../../src/living/scene/stall-scene";

const DT = 1 / 120;
const OTHER: Record<FormId, FormId> = { stall: "office", office: "stall" };
/** 没人理他：光标不在。 */
const ALONE: Senses = { cursor: null, cursorIdle: 99, cursorSpeed: 0, overHead: false };

/** 没有画面的一面，照应用里的顺序搭好：屏幕比布景宽得多。 */
function raise(id: FormId, seed: number, pace: string | null = null): Session {
  const form = FORMS[id].make(seed, new URLSearchParams());
  form.stage.screen = { left: -300, right: 520, top: -160, floor: form.stage.frame.floor };
  return new Session(form, seed, pace);
}

function run(session: Session, seconds: number, each?: () => void): void {
  for (let i = 0; i < Math.round(seconds / DT); i += 1) {
    session.step(DT, ALONE);
    each?.();
  }
}

/** 一直走到 `done` 为止；走了 `limit` 秒还不行就算失败。 */
function runUntil(session: Session, done: () => boolean, limit: number): void {
  for (let t = 0; t < limit; t += DT) {
    if (done()) return;
    session.step(DT, ALONE);
  }
  expect(done(), "等到了吗").toBe(true);
}

/** 台上看得见的一切：每个人的姿势和在演的戏，每件道具在哪儿、在谁手里，活干到哪儿了。 */
function tableau(session: Session): unknown {
  const cast = [session.actor, ...session.director.visitors];
  return {
    cast: cast.map(({ id, motor, runner, speech }) => ({
      id,
      acting: runner.name,
      root: motor.root,
      rot: motor.rot,
      hands: SIDES.map((side) => motor.handEnd(side)),
      legs: SIDES.map((side) => motor.geometry.legs[side].points),
      face: motor.expression.id,
      saying: speech.bubble && [speech.bubble.text, speech.bubble.sprite, speech.bubble.pop.y],
    })),
    // 玉料的编号是全局的流水号，不比。
    props: session.stage.allProps().map((p) => ({ id: p.spec.id.replace(/^jade-\d+$/, "jade"), pos: p.pos, angle: p.angle, by: cast.findIndex((a) => p.heldBy(a.motor)) })),
    particles: session.effects.particles.length,
    progress: session.form.status(),
  };
}

describe("the turntable", () => {
  /** 一格一格转完，记下每一格的角度和踩点。 */
  function film(way: 1 | -1, dt: number) {
    const table = new Turntable();
    const angles: number[] = [];
    const cues: string[] = [];
    let edgeAt = -1;
    table.turn(way, {
      edge: () => {
        cues.push("edge");
        edgeAt = angles.length;
      },
      square: () => cues.push("square"),
    });
    while (table.turning && angles.length < 500) {
      angles.push(table.angle);
      table.step(dt);
    }
    return { table, angles, cues, edgeAt };
  }

  it("goes edge-on, swaps there, and comes to rest exactly square", () => {
    for (const way of [1, -1] as const) {
      for (const dt of [1 / 240, 1 / 60, 1 / 30, 0.5]) {
        const { table, angles, cues, edgeAt } = film(way, dt);
        expect(cues).toEqual(["edge", "square"]);
        expect(table.turning).toBe(false);
        expect(table.angle).toBe(0);
        expect(angles[0]).toBeCloseTo(0, 9);
        // 看到的永远是正面：从不超过侧面。换面之前往一边转，换面之后从另一头回来。
        for (const angle of angles) expect(Math.abs(angle)).toBeLessThanOrEqual(90 + 1e-9);
        for (const angle of angles.slice(0, edgeAt)) expect(angle * way).toBeGreaterThan(-6);
        for (const angle of angles.slice(edgeAt)) expect(angle * way).toBeLessThan(6);
      }
    }
  });

  it("winds up first and only a little, and the swap happens when nothing can be seen", () => {
    const { angles, edgeAt } = film(1, 1 / 240);
    const lowest = Math.min(...angles.slice(0, edgeAt));
    const width = (angle: number): number => Math.cos((angle * Math.PI) / 180);
    expect(lowest).toBeLessThan(-2);
    expect(lowest).toBeGreaterThan(-6);
    // 换面前后那两格都几乎是侧面（宽度剩下不到 6%）。
    expect(width(angles[edgeAt - 1])).toBeLessThan(0.06);
    expect(width(angles[edgeAt])).toBeLessThan(0.06);
    expect(angles.length / 240).toBeLessThan(1.1);
  });

  it("a hiccup makes the turn slower, never skips part of it", () => {
    const table = new Turntable();
    table.turn(1, { edge: () => {}, square: () => {} });
    let last = table.angle;
    for (let i = 0; table.turning; i += 1) {
      table.step(i === 6 ? 2 : 1 / 120);
      // 一格最多转 30 几度；从侧面换到另一面那一格不算（两头都是一条线）。
      if (Math.abs(table.angle - last) < 150) expect(Math.abs(table.angle - last)).toBeLessThan(36);
      last = table.angle;
      expect(i).toBeLessThan(200);
    }
  });

  it("can't be started again halfway", () => {
    const table = new Turntable();
    const cues = { edge: () => {}, square: () => {} };
    expect(table.turn(1, cues)).toBe(true);
    table.step(0.1);
    const { angle } = table;
    expect(table.turn(-1, cues)).toBe(false);
    expect(table.angle).toBe(angle);
  });
});

describe("which side is up when the app opens", () => {
  it("asked for in the address, else where it was left, else the stall", () => {
    expect(firstForm(null, null)).toBe("stall");
    expect(firstForm(null, "office")).toBe("office");
    expect(firstForm("office", null)).toBe("office");
    expect(firstForm("stall", "office")).toBe("stall");
    expect(firstForm("nonsense", "office")).toBe("stall");
    expect(firstForm(null, "toString")).toBe("stall");
  });
});

describe("the panel stays under the mouse when the set is turned over", () => {
  const frames: Record<FormId, StageFrame> = {
    stall: FORMS.stall.make(1, new URLSearchParams()).stage.frame,
    office: FORMS.office.make(1, new URLSearchParams()).stage.frame,
  };
  /** 和应用里一样把布景摆到窗口里：`frac` 0 最左、1 最右。 */
  function viewOf(frame: StageFrame, frac: number, width: number, height: number): View {
    const scale = Math.max(0.5, Math.min(2.6, (width - 24) / (frame.x1 - frame.x0), height / frame.fitHeight));
    const free = Math.max(0, width - 24 - (frame.x1 - frame.x0) * scale);
    return { scale, ox: 12 + frac * free - frame.x0 * scale, oy: height - 1 - frame.floor * scale, dpr: 1, width, height };
  }

  it("moves at most once, never covers the set beside it, never leaves the window", () => {
    for (const [width, height] of [[1920, 1032], [1366, 728], [2560, 1400], [900, 700]]) {
      for (let frac = 0; frac <= 1; frac += 0.05) {
        for (const first of FORM_IDS) {
          let at: PanelPlacement | null = null;
          const spots: PanelPlacement[] = [];
          for (let k = 0, id = first; k < 6; k += 1, id = OTHER[id]) {
            const frame = frames[id];
            const view = viewOf(frame, frac, width, height);
            at = placePanel(view, frame, at);
            spots.push(at);
            expect(at.left).toBeGreaterThanOrEqual(8);
            expect(at.left + PANEL_WIDTH).toBeLessThanOrEqual(width - 8);
            const beside = at.left + PANEL_WIDTH <= frame.x0 * view.scale + view.ox - 16 + 1e-6;
            const above = height - at.bottom <= frame.headroom * view.scale + view.oy + 1e-6;
            expect(beside || above, `${width}×${height} ${frac.toFixed(2)} ${id}`).toBe(true);
          }
          // 翻第一次可能挪一下（新的一面更宽），之后怎么翻都不动。
          for (const spot of spots.slice(2)) expect(spot).toEqual(spots[1]);
        }
      }
    }
  });
});

describe("the side that faces away stands still", () => {
  it("what happens on one side never leaks into the other", { timeout: 120_000 }, () => {
    for (const id of FORM_IDS) {
      const straight = raise(id, 31, "busy");
      run(straight, 24);
      const before = JSON.stringify(tableau(straight));
      run(straight, 24);
      const after = JSON.stringify(tableau(straight));

      // 同一天，中间翻过去看了半分钟另一面：两头都和没翻过一模一样。
      const paused = raise(id, 31, "busy");
      const other = raise(OTHER[id], 31, "busy");
      run(paused, 24);
      expect(JSON.stringify(tableau(paused))).toBe(before);
      run(other, 30);
      expect(JSON.stringify(tableau(paused))).toBe(before);
      run(paused, 24);
      expect(JSON.stringify(tableau(paused))).toBe(after);
    }
  });
});

describe("being caught by the flip", () => {
  it("he greets you when he has nothing better to do, then goes back to his day", { timeout: 60_000 }, () => {
    for (const id of FORM_IDS) {
      for (const secret of [true, false]) {
        for (const pick of [true, false]) {
          const session = raise(id, 5, "off");
          run(session, 1);
          const { motor, brain, actor } = session;
          const { rng } = (session as unknown as { ctx: { rng: Rng } }).ctx;
          const chance = rng.chance.bind(rng);
          rng.chance = () => pick;
          expect(session.arrive(1, secret)).toBe(true);
          rng.chance = chance;
          expect(brain.state).toBe("greet");
          const seat = { ...motor.root };
          const said: string[] = [];
          runUntil(session, () => {
            const text = actor.speech.bubble?.text;
            if (text && said[said.length - 1] !== text) said.push(text);
            return brain.state !== "greet";
          }, 7);
          if (secret) expect(said).toEqual(["shh…", "hehe"]);
          else expect(said.length).toBe(1);
          // 没挪窝，手脚表情都放下了。
          expect(Math.abs(motor.root.x - seat.x)).toBeLessThan(4);
          expect(motor.expression.id).toBe("neutral");
          for (const side of SIDES) expect(motor.handGoal(side).kind).toBe("auto");
          // 接着过自己的日子。
          runUntil(session, () => brain.state !== "seated" && brain.state !== "idle", 60);
        }
      }
    }
  });

  it("he does not drop what he is doing for it", { timeout: 60_000 }, () => {
    for (const id of FORM_IDS) {
      const session = raise(id, 9, "off");
      const { brain, stage, motor } = session;
      const holding = (): boolean => stage.allProps().some((p) => p.heldBy(motor));
      // 干着活，手里拿着东西。
      runUntil(session, () => brain.runner.busy && holding(), 240);
      const task = brain.runner.current;
      expect(session.arrive(-1, true)).toBe(false);
      expect(brain.runner.current).toBe(task);
      runUntil(session, () => brain.runner.current !== task, 120);
    }
  });

  it("he is not woken up by it", { timeout: 60_000 }, () => {
    const session = raise("office", 3, "off");
    const stage = session.stage as OfficeScene;
    session.brain.perform("nap");
    runUntil(session, () => stage.work.asleep, 30);
    run(session, 5);
    expect(session.arrive(1, true)).toBe(false);
    run(session, 3);
    expect(stage.work.asleep).toBe(true);
  });

  it("a guest's scene carries on", { timeout: 60_000 }, () => {
    const session = raise("office", 4, "off");
    run(session, 2);
    expect(session.director.stageVisit("highfive")).toBe(true);
    // 等到主角自己也上场了。
    runUntil(session, () => (session.brain.runner.current?.priority ?? 0) === 3, 40);
    const scene = session.brain.runner.current;
    expect(session.arrive(1, true)).toBe(false);
    expect(session.brain.runner.current).toBe(scene);
    runUntil(session, () => !session.director.busy, 60);
    expect(session.director.overstays).toBe(0);
  });
});

describe("flipping back and forth all day", () => {
  it("at any moment, on either side, and both keep getting things done", { timeout: 240_000 }, () => {
    for (const seed of [2, 8]) {
      const rng = new Rng(seed * 97);
      const day: Record<FormId, Session> = { stall: raise("stall", seed), office: raise("office", seed, "busy") };
      const stall = day.stall.stage as StallScene;
      const office = day.office.stage as OfficeScene;
      const stones = new Set<unknown>();
      let lines = 0;
      let id: FormId = "stall";
      let greeted = 0;
      for (let flips = 0; flips < 60; flips += 1) {
        const session = day[id];
        run(session, rng.range(0.4, 16), () => {
          const { motor } = session;
          if (!Number.isFinite(motor.root.x + motor.root.y + motor.rot)) throw new Error(`${id}：身体飞了`);
          // 拿在手里的东西就在手边（没有谁还攥着翻面以前的东西）。
          for (const prop of session.stage.allProps()) {
            const { holder } = prop;
            if (holder && Math.hypot(prop.pos.x - holder.motor.handEnd(holder.side).x, prop.pos.y - holder.motor.handEnd(holder.side).y) > 6) {
              throw new Error(`${id}：${prop.spec.id} 没跟着手`);
            }
          }
        });
        if (stall.stone) stones.add(stall.stone.stone);
        lines = Math.max(lines, office.work.shipped * 100 + office.work.written);
        id = OTHER[id];
        if (day[id].arrive(flips % 2 === 0 ? 1 : -1, flips === 0)) greeted += 1;
      }
      expect(greeted).toBeGreaterThan(5);
      expect(greeted).toBeLessThan(60);
      expect(stall.work.stage !== "raw" || stones.size > 1, "摊位上的活有进展").toBe(true);
      expect(lines, "工位上的活有进展").toBeGreaterThan(5);
      expect(day.stall.director.overstays + day.office.director.overstays).toBe(0);
    }
  });
});
