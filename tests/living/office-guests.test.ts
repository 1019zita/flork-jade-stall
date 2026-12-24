import { describe, expect, it } from "vitest";
import { COLLEAGUES, type Colleague } from "../../src/living/cast/colleagues";
import { distance, distanceToPolyline, pointInPolygon, type Vec2 } from "../../src/living/core/math";
import * as lib from "../../src/living/motion/action-library";
import type { Script } from "../../src/living/motion/actions";
import type { OfficeContext } from "../../src/living/motion/office-actions";
import { onHead } from "../../src/living/rig/solve";
import { Files, Laptop, PaperPlane } from "../../src/living/scene/guest-props";
import { WEAR } from "../../src/living/scene/wear";
import { DT, makeWorld } from "./support/office-world";

type World = ReturnType<typeof makeWorld>;

const PEOPLE = Object.values(COLLEAGUES) as readonly Colleague[];

function* stand(seconds: number): Script {
  yield seconds;
}

/** 叫一位同事上场站着（不演戏）：站在 `x`，朝着 `facing`。 */
function guestAt(w: World, who: Colleague, x: number, facing: 1 | -1, script: (ctx: OfficeContext) => Script = () => stand(1000)): OfficeContext {
  const ctx = w.director.enter(1, who.id, script, who);
  ctx.motor.root.x = x;
  ctx.motor.face(facing);
  w.step(1.5);
  return ctx;
}

/** 领带、工牌现在偏离竖直多少（弧度）。 */
const sway = (ctx: OfficeContext, i: number): number => {
  const { y } = ctx.actor.outfit!.items[i].frame(ctx.motor.geometry.head);
  return Math.atan2(y.x, y.y);
};

describe("office guests: what they wear", () => {
  it.each(PEOPLE.map((p) => [p.id, p] as const))("%s: everything stays on the head through bends, turns and swings", (_, who) => {
    const w = makeWorld(3, { screen: true });
    const ctx = guestAt(w, who, 380, 1);
    const { motor } = ctx;
    const check = (): void => {
      const { head } = motor.geometry;
      for (const item of ctx.actor.outfit!.items) {
        const { o } = item.frame(head);
        expect(distance(o, onHead(head, item.spec.at))).toBeLessThan(1e-6);
        const box = item.box(head);
        expect(Number.isFinite(box.x0 + box.x1 + box.y0 + box.y1)).toBe(true);
      }
    };
    motor.override("lean", 0.4);
    motor.override("headTilt", 0.2);
    w.step(0.6, check);
    motor.clearOverrides();
    motor.face(-1);
    w.step(0.6, check);
    const head = { ...motor.geometry.head.top };
    w.director.grabbed(ctx.actor, head);
    for (let t = 0; t < 1.5; t += DT) {
      motor.dragTo({ x: head.x + 60 * Math.sin(t * 9), y: head.y - 60 });
      w.step(DT, check);
    }
    w.director.released(ctx.actor);
    w.step(1.5, check);
  });

  it.each([
    ["the coworker", COLLEAGUES.buddy, 0, WEAR.tieRed],
    ["the boss", COLLEAGUES.boss, 0, WEAR.tieNavy],
  ] as const)("%s has his tie in the middle of the body, under the mouth, whichever way he faces", (_, who, i, spec) => {
    for (const facing of [1, -1] as const) {
      const w = makeWorld(3, { screen: true });
      const ctx = guestAt(w, who, 380, facing);
      const { geometry } = ctx.motor;
      const box = ctx.actor.outfit!.items[i].box(geometry.head);
      const xs = geometry.contour.map((p) => p.x);
      const left = Math.min(...xs);
      const right = Math.max(...xs);
      // 整条领带都在身体里，中心离身体中线不到身体宽度的一成半。
      expect(box.x0).toBeGreaterThan(left + 4);
      expect(box.x1).toBeLessThan(right - 4);
      expect(Math.abs((box.x0 + box.x1) / 2 - (left + right) / 2) / (right - left)).toBeLessThan(0.15);
      expect(ctx.actor.outfit!.items[i].spec).toBe(spec);
      expect(box.y0).toBeGreaterThan(geometry.head.mouth.y - 2);
    }
  });

  it("the tie hangs straight at rest, flies about when he is swung, and settles again; the badge only tips a little", () => {
    const w = makeWorld(3, { screen: true });
    const buddy = guestAt(w, COLLEAGUES.buddy, 360, 1);
    const intern = guestAt(w, COLLEAGUES.intern, 440, 1);
    expect(Math.abs(sway(buddy, 0))).toBeLessThan(0.03);
    let tie = 0;
    let badge = 0;
    for (const [ctx, note] of [
      [buddy, (v: number) => (tie = Math.max(tie, v))],
      [intern, (v: number) => (badge = Math.max(badge, v))],
    ] as const) {
      const head = { ...ctx.motor.geometry.head.top };
      w.director.grabbed(ctx.actor, head);
      for (let t = 0; t < 1.6; t += DT) {
        ctx.motor.dragTo({ x: head.x + 70 * Math.sin(t * 10), y: head.y - 70 });
        w.step(DT, () => {
          const { basis } = ctx.motor.geometry.head;
          const body = Math.atan2(basis.y.x, basis.y.y);
          note(Math.abs(Math.atan2(Math.sin(sway(ctx, 0) - body), Math.cos(sway(ctx, 0) - body))));
        });
      }
      w.director.released(ctx.actor);
    }
    expect(tie).toBeGreaterThan(0.6);
    expect(badge).toBeLessThan(0.3);
    w.step(0.8);
    let still = 0;
    for (let t = 0; t < 8 && still < 0.5; t += DT) {
      w.step(DT);
      still = Math.abs(sway(buddy, 0)) < 0.25 ? still + DT : 0;
    }
    expect(still, "the tie calms down").toBeGreaterThanOrEqual(0.5);
  }, 20_000);
});

describe("office guests: the host turns to them on his chair", () => {
  it("swivels chair and all, the wheels stay put, and comes back to exactly where he sat", () => {
    const w = makeWorld(4, { screen: true, autonomy: false });
    const { scene, motor } = w;
    w.step(0.5);
    const x = motor.root.x;
    const base = { ...scene.chair };
    motor.lockFacing(-1);
    w.step(1.5);
    expect(scene.chair.turn).toBeLessThan(-0.98);
    expect(motor.seated).toBe(true);
    expect(Math.abs(scene.chair.x - base.x) + Math.abs(scene.chair.z - base.z)).toBeLessThan(0.05);
    // 坐垫还在他身子底下。
    expect(distance(motor.seatPoint!, { x: motor.root.x, y: motor.seatPoint!.y })).toBeLessThan(1);
    motor.lockFacing(1);
    w.step(1.5);
    expect(scene.chair.turn).toBeGreaterThan(0.98);
    expect(Math.abs(motor.root.x - x)).toBeLessThan(0.05);
  });
});

describe("office guests: what they bring", () => {
  it("a pile of files is carried in both hands, and lands on the desk where it was let go", () => {
    const w = makeWorld(5, { screen: true, autonomy: false });
    const files = w.scene.bring(new Files());
    const ctx = guestAt(w, COLLEAGUES.pm, 380, -1);
    lib.bringAlong(ctx, files, { x: 41, y: -26 });
    w.step(1.2);
    expect(distance(ctx.motor.handEnd("R"), files.pos)).toBeLessThan(0.01);
    expect(distance(ctx.motor.handEnd("L"), files.toWorld(files.spec.support!))).toBeLessThan(2);
    ctx.motor.root.x = 258;
    files.landOnDesk();
    files.detach();
    w.step(1.2);
    expect(files.resting).toBe(true);
    expect(distance(files.point("base"), Files.desk)).toBeLessThan(0.5);
    // 杯子和这摞文件在桌上互不压着。
    const a = files.worldBox();
    const b = w.scene.mug.worldBox();
    expect(a.x0).toBeGreaterThan(b.x1 - 1.5);
  });

  it("the paper plane follows its path nose first, turns over when it flies left, and stops where it lands", () => {
    const plane = new PaperPlane();
    for (const dir of [1, -1]) {
      const path = (t: number): { at: Vec2; heading: number } => ({ at: { x: 100 + dir * 80 * t, y: 80 - 30 * Math.sin(Math.PI * t) }, heading: Math.atan2(-30 * Math.PI * Math.cos(Math.PI * t), dir * 80) });
      plane.fly(path, 1);
      for (let t = 0; t < 0.5; t += DT) plane.update(DT, null, 1);
      expect(plane.flying).toBe(true);
      const nose = plane.point("tip");
      expect((nose.x - plane.pos.x) * dir, "nose first").toBeGreaterThan(8);
      expect(Math.sign(plane.fx)).toBe(dir);
      for (let t = 0; t < 1; t += DT) plane.update(DT, null, 1);
      expect(plane.flying).toBe(false);
      expect(distance(plane.pos, path(1).at)).toBeLessThan(0.01);
    }
  });

  it("the laptop turns from red to green once it is fixed", () => {
    const laptop = new Laptop();
    laptop.update(DT, null, 1);
    expect(laptop.tint.y).toBeLessThan(0.05);
    laptop.fixed = true;
    for (let t = 0; t < 1.5; t += DT) laptop.update(DT, null, 1);
    expect(laptop.tint.y).toBeGreaterThan(0.95);
  });
});

describe("office guests: poked, picked up and thrown", () => {
  it("one poke and he only looks round; poked again and again he storms off", () => {
    const w = makeWorld(6, { screen: true });
    w.step(0.5);
    expect(w.director.stageVisit("cheers")).toBe(true);
    const [guest] = w.director.visitors;
    w.step(2);
    w.director.poke(guest, guest.motor.geometry.head.center);
    w.step(0.2);
    expect(guest.runner.name).toBe("buddy");
    expect(guest.speech.bubble).not.toBeNull();
    for (let i = 0; i < 5; i += 1) {
      w.director.poke(guest, guest.motor.geometry.head.center);
      w.step(0.25);
    }
    expect(["huff", "leave"]).toContain(guest.runner.name);
    for (let t = 0; t < 30 && w.director.busy; t += 0.1) w.step(0.1);
    expect(w.director.busy).toBe(false);
    // 他自己带来的杯子也带走了。
    expect(w.scene.allProps()).toEqual([w.scene.mug, w.scene.glasses]);
  }, 20_000);

  it("picked up he stops acting but holds on to his things; thrown, he lands on the floor, grumbles and leaves by the near side", () => {
    const w = makeWorld(6, { screen: true });
    w.step(0.5);
    expect(w.director.stageVisit("help")).toBe(true);
    const [guest] = w.director.visitors;
    w.step(3);
    const laptop = w.scene.allProps().find((p) => p instanceof Laptop)!;
    const head = { ...guest.motor.geometry.head.top };
    w.director.grabbed(guest, head);
    for (let i = 1; i <= 90; i += 1) {
      guest.motor.dragTo({ x: head.x + (430 - head.x) * (i / 90), y: head.y + (60 - head.y) * (i / 90) });
      w.step(DT);
    }
    expect(laptop.heldBy(guest.motor)).toBe(true);
    expect(w.brain.state).not.toBe("help");
    w.director.released(guest);
    let landed = false;
    let lastX = 0;
    for (let t = 0; t < 30 && w.director.busy; t += DT) {
      w.step(DT);
      if (guest.motor.mode === "ground") {
        landed = true;
        lastX = guest.motor.root.x;
        const feet = Math.max(...["L", "R"].map((s) => Math.max(...guest.motor.geometry.legs[s as "L" | "R"].points.map((p) => p.y))));
        expect(feet).toBeLessThan(w.scene.bounds().floor + 2);
      }
    }
    expect(landed).toBe(true);
    expect(lastX, "out on the right").toBeGreaterThan(w.scene.bounds().right);
    expect(w.scene.allProps()).not.toContain(laptop);
  }, 20_000);

  it("a guest in front of the desk is what the mouse finds, not the desk behind him", () => {
    const w = makeWorld(6, { screen: true, autonomy: false });
    const ctx = guestAt(w, COLLEAGUES.buddy, 242, -1);
    const { geometry } = ctx.motor;
    const belly = { x: ctx.motor.root.x, y: ctx.motor.root.y - 20 };
    expect(pointInPolygon(belly, geometry.contour)).toBe(true);
    // 同一个点，光看场景的话点中的是桌子。
    expect(w.scene.pick(belly, 0, w.hit)).toBe("stage");
    expect(distanceToPolyline(ctx.motor.handEnd("R"), geometry.arms.R.points)).toBeLessThan(6);
  });
});
