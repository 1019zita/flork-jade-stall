import { describe, expect, it } from "vitest";
import { COLLEAGUES, type Colleague } from "../../src/living/cast/colleagues";
import { distance, distanceToPolyline, mix, pointInPolygon, type Vec2 } from "../../src/living/core/math";
import * as lib from "../../src/living/motion/action-library";
import type { Script } from "../../src/living/motion/actions";
import type { OfficeContext } from "../../src/living/motion/office-actions";
import { offHead, onHead } from "../../src/living/rig/solve";
import { Files, Kernel, Laptop, PaperPlane, Popcorn } from "../../src/living/scene/guest-props";
import { Outfit, WEAR } from "../../src/living/scene/wear";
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

/** 挂着的那件（领带）现在偏离竖直多少（弧度）。 */
const sway = (ctx: OfficeContext, i: number): number => {
  const { y } = ctx.actor.outfit!.items[i].frame(ctx.motor.geometry.head);
  return Math.atan2(y.x, y.y);
};
/** 穿着的那件和身体差多少角度（弧度）：立着的（小苗、毛球）不动的时候和身体一个方向。 */
const askew = (ctx: OfficeContext, i: number): number => {
  const { y } = ctx.motor.geometry.head.basis;
  const off = sway(ctx, i) - Math.atan2(y.x, y.y);
  return Math.abs(Math.atan2(Math.sin(off), Math.cos(off)));
};
/** 拎着头左右甩 `seconds` 秒再松手；`each` 每一步都调用。 */
function shake(w: World, ctx: OfficeContext, seconds: number, each: () => void): void {
  const { motor } = ctx;
  const head = { ...motor.geometry.head.top };
  w.director.grabbed(ctx.actor, head);
  for (let t = 0; t < seconds; t += DT) {
    motor.dragTo({ x: head.x + 70 * Math.sin(t * 10), y: head.y - 70 });
    w.step(DT, each);
  }
  w.director.released(ctx.actor);
}

describe("office guests: what they wear", () => {
  it.each(PEOPLE.map((p) => [p.id, p] as const))("%s: everything stays on the head through bends, turns and swings", (_, who) => {
    const w = makeWorld(3, { screen: true });
    const ctx = guestAt(w, who, 380, 1);
    const { motor } = ctx;
    const check = (): void => {
      const { head } = motor.geometry;
      for (const item of ctx.actor.outfit!.items) {
        const { o } = item.frame(head);
        // 套在脖子上的工牌，合到一起的那一点会滑（见下面那条）；别的都钉在头上。
        if (!item.spec.strap) expect(distance(o, onHead(head, item.spec.at))).toBeLessThan(1e-6);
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

  it("the tie is in the middle of the body, under the mouth, whichever way its wearer faces", () => {
    for (const facing of [1, -1] as const) {
      const w = makeWorld(3, { screen: true });
      const ctx = guestAt(w, COLLEAGUES.tie, 380, facing);
      const { geometry } = ctx.motor;
      const box = ctx.actor.outfit!.items[0].box(geometry.head);
      const xs = geometry.contour.map((p) => p.x);
      const left = Math.min(...xs);
      const right = Math.max(...xs);
      // 整条领带都在身体里，中心离身体中线不到身体宽度的一成半。
      expect(box.x0).toBeGreaterThan(left + 4);
      expect(box.x1).toBeLessThan(right - 4);
      expect(Math.abs((box.x0 + box.x1) / 2 - (left + right) / 2) / (right - left)).toBeLessThan(0.15);
      expect(ctx.actor.outfit!.items[0].spec).toBe(WEAR.tieRed);
      expect(box.y0).toBeGreaterThan(geometry.head.mouth.y - 2);
    }
  });

  it("the lanyard is a loop round his neck: both ends tuck in at the outline, the middle slides but never off him, and it keeps clear of an open mouth", () => {
    const w = makeWorld(3, { screen: true });
    const ctx = guestAt(w, COLLEAGUES.badge, 400, 1);
    const { motor } = ctx;
    const item = ctx.actor.outfit!.items[0];
    const rest = item.spec.at;
    let low = 0;
    let slid = 0;
    const check = (): void => {
      const { head, contour } = motor.geometry;
      const clip = offHead(head, item.frame(head).o);
      slid = Math.max(slid, Math.abs(clip.x - rest.x));
      low = Math.max(low, clip.y - rest.y);
      for (const strand of item.strands(head)) {
        const middle = strand.map(([a, b]) => mix(a, b, 0.5));
        // 从轮廓线后面绕出来；绕到胸前的每一截都在身上：不飘在外面，也不横在张开的嘴里（嘴是轮廓上的缺口）。
        const edge = Math.min(...contour.map((p) => distance(p, middle[0])));
        expect(edge).toBeLessThan(2.2 * motor.scale);
        for (const p of middle.slice(1)) expect(pointInPolygon(p, contour)).toBe(true);
        expect(distance(middle[middle.length - 1], item.frame(head).o)).toBeLessThan(1e-6);
      }
    };
    w.step(0.5, check);
    expect(slid, "hangs in the middle at rest").toBeLessThan(1.5);
    expect(low).toBeLessThan(0.5);
    motor.setExpression("shocked");
    motor.override("mouthOpen", 1);
    w.step(0.6, check);
    expect(low, "the jaw pushes it down").toBeGreaterThan(2);
    motor.clearOverrides();
    motor.setExpression("neutral");
    motor.face(-1);
    w.step(0.8, check);
    motor.override("lean", 0.45);
    w.step(0.8, check);
    motor.clearOverrides();
    slid = 0;
    const head = { ...motor.geometry.head.top };
    w.director.grabbed(ctx.actor, head);
    for (let t = 0; t < 1.6; t += DT) {
      motor.dragTo({ x: head.x + 70 * Math.sin(t * 10), y: head.y - 70 });
      w.step(DT, () => {
        const clip = offHead(motor.geometry.head, item.frame(motor.geometry.head).o);
        slid = Math.max(slid, Math.abs(clip.x - rest.x));
      });
    }
    expect(slid, "slides about when he is swung").toBeGreaterThan(8);
    expect(slid).toBeLessThan(20);
    w.director.released(ctx.actor);
  });

  it("the tie hangs straight at rest, flies about when he is swung, and settles again", () => {
    const w = makeWorld(3, { screen: true });
    const ctx = guestAt(w, COLLEAGUES.tie, 360, 1);
    w.step(1.5);
    expect(Math.abs(sway(ctx, 0))).toBeLessThan(0.03);
    let tie = 0;
    shake(w, ctx, 1.6, () => {
      tie = Math.max(tie, askew(ctx, 0));
    });
    expect(tie).toBeGreaterThan(0.6);
    w.step(0.8);
    let still = 0;
    for (let t = 0; t < 8 && still < 0.5; t += DT) {
      w.step(DT);
      still = Math.abs(sway(ctx, 0)) < 0.25 ? still + DT : 0;
    }
    expect(still, "the tie calms down").toBeGreaterThanOrEqual(0.5);
  }, 20_000);

  it.each([
    ["the sprout", COLLEAGUES.sprout],
    ["the pompom", COLLEAGUES.beanie],
  ] as const)("%s stands up straight, whips about when its wearer is swung without ever lying flat, and springs back", (_, who) => {
    const w = makeWorld(3, { screen: true });
    const ctx = guestAt(w, who, 360, 1);
    const { limit } = ctx.actor.outfit!.items[0].spec.hang!;
    expect(askew(ctx, 0), "upright at rest").toBeLessThan(0.02);
    // 走起来的时候也在点头。
    let nod = 0;
    ctx.motor.walkTo(300);
    w.step(1, () => {
      nod = Math.max(nod, askew(ctx, 0));
    });
    expect(nod).toBeGreaterThan(0.03);
    let most = 0;
    shake(w, ctx, 1.6, () => {
      most = Math.max(most, askew(ctx, 0));
    });
    expect(most).toBeGreaterThan(0.3);
    expect(most).toBeLessThanOrEqual(limit! + 1e-6);
    // 落了地站定，两秒之内就立稳了。
    let still = 0;
    for (let t = 0; t < 8 && still < 0.5; t += DT) {
      w.step(DT);
      still = ctx.motor.mode === "ground" && askew(ctx, 0) < 0.1 ? still + DT : 0;
    }
    expect(still, "back upright").toBeGreaterThanOrEqual(0.5);
  }, 20_000);

  it("a balloon comes out above the hat, not on it", () => {
    const rise = (who: Colleague): Outfit["rise"] => new Outfit(who.wear).rise;
    expect(rise(COLLEAGUES.tie)).toEqual({ face: 0, back: 0 });
    // 帽檐压得住额头，帽顶的毛球在后脑勺那一头，更高。
    expect(rise(COLLEAGUES.beanie).face).toBeGreaterThan(8);
    expect(rise(COLLEAGUES.beanie).back).toBeGreaterThan(rise(COLLEAGUES.beanie).face);
    expect(rise(COLLEAGUES.sprout).face).toBeGreaterThan(8);
  });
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
    const ctx = guestAt(w, COLLEAGUES.sprout, 380, -1);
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

  it("the popcorn tub is hugged with both hands and stays upright however its carrier bends; a kernel tumbles along its path", () => {
    const w = makeWorld(5, { screen: true, autonomy: false });
    const tub = w.scene.bring(new Popcorn());
    const ctx = guestAt(w, COLLEAGUES.beanie, 380, 1);
    lib.bringAlong(ctx, tub, { x: 37, y: -29 });
    w.step(1.2);
    for (const lean of [0, 0.25, -0.15]) {
      ctx.motor.override("lean", lean);
      w.step(1);
      expect(distance(ctx.motor.handEnd("R"), tub.pos)).toBeLessThan(0.01);
      expect(distance(ctx.motor.handEnd("L"), tub.toWorld(tub.spec.support!))).toBeLessThan(2);
      expect(Math.abs(tub.angle)).toBeLessThan(0.02);
    }
    const looks = new Set<string>();
    for (const look of [0, 0.4, 0.999]) {
      const kernel = new Kernel(look);
      looks.add(kernel.spec.sprite!);
      kernel.fly((t) => ({ at: { x: 40 * t, y: -30 * Math.sin(Math.PI * t) }, tumble: 6 * t }), 0.5);
      for (let t = 0; t < 0.25; t += DT) kernel.update(DT, null, 1);
      expect(kernel.flying).toBe(true);
      expect(distance(kernel.point("center"), { x: 20, y: -30 })).toBeLessThan(1);
      for (let t = 0; t < 0.5; t += DT) kernel.update(DT, null, 1);
      expect(kernel.flying).toBe(false);
      expect(distance(kernel.pos, { x: 40, y: 0 })).toBeLessThan(0.01);
      expect(kernel.dropped.sprite).toBe(kernel.spec.sprite);
    }
    expect(looks.size).toBe(3);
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
    expect(guest.runner.name).toBe("tie");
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
    const ctx = guestAt(w, COLLEAGUES.tie, 242, -1);
    const { geometry } = ctx.motor;
    const belly = { x: ctx.motor.root.x, y: ctx.motor.root.y - 20 };
    expect(pointInPolygon(belly, geometry.contour)).toBe(true);
    // 同一个点，光看场景的话点中的是桌子。
    expect(w.scene.pick(belly, 0, w.hit)).toBe("stage");
    expect(distanceToPolyline(ctx.motor.handEnd("R"), geometry.arms.R.points)).toBeLessThan(6);
  });
});
