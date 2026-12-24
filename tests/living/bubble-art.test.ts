import { describe, expect, it } from "vitest";
import { ENTRIES } from "../../src/living/devtools/bubble-gallery";
import { RESULTS } from "../../src/living/jade/catalog";
import { DETAIL_BUBBLES, ICON_BUBBLES, placeBubble, WORD_BUBBLES } from "../../src/living/scene/bubble-art";
import { Speech } from "../../src/living/scene/speech";

const tiles = [...Object.values(ICON_BUBBLES), ...Object.values(WORD_BUBBLES), ...Object.values(DETAIL_BUBBLES)];

describe("hand-lettered speech balloons", () => {
  it("maps every review case to a distinct tile and covers every jade reaction", () => {
    const cases = ENTRIES.map(({ content: { sprite, text, piece } }) =>
      sprite ? ICON_BUBBLES[sprite] : text ? WORD_BUBBLES[text] : DETAIL_BUBBLES[piece!],
    );
    expect(cases).toHaveLength(70);
    expect(new Set(cases)).toEqual(new Set(tiles));
    for (const { reaction: { bubble } } of Object.values(RESULTS)) {
      expect(bubble.sprite ? ICON_BUBBLES[bubble.sprite] : WORD_BUBBLES[bubble.text!]).toBeDefined();
    }
  });

  it("keeps all crops inside their source image with no neighboring balloon included", () => {
    const images = import.meta.glob(["../../assets/props/bubble_atlas.png", "../../assets/office/{office,visitor,night}_bubbles.png"], {
      query: "?inline",
      import: "default",
      eager: true,
    });
    const atlases: Record<string, string> = {
      bubbleAtlas: "bubble_atlas",
      officeBubbles: "office_bubbles",
      visitorBubbles: "visitor_bubbles",
      nightBubbles: "night_bubbles",
    };
    expect(new Set(tiles.map((t) => t.atlas))).toEqual(new Set(Object.keys(atlases)));
    for (const [atlas, file] of Object.entries(atlases)) {
      const url = Object.entries(images).find(([path]) => path.includes(file))![1];
      const png = atob(String(url).split(",")[1].slice(0, 48));
      const header = new DataView(Uint8Array.from(png, (c) => c.charCodeAt(0)).buffer);
      expect(header.getUint8(25)).toBe(6); // RGBA
      const own = tiles.filter((t) => t.atlas === atlas);
      for (const [index, a] of own.entries()) {
        expect(a.x).toBeGreaterThanOrEqual(0);
        expect(a.y).toBeGreaterThanOrEqual(0);
        expect(a.x + a.w).toBeLessThanOrEqual(header.getUint32(16));
        expect(a.y + a.h).toBeLessThanOrEqual(header.getUint32(20));
        for (const b of own.slice(index + 1)) {
          expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
        }
      }
    }
  });

  it("pops from a fixed tail, clears raised jade, and stays visible at the right edge", () => {
    const speech = new Speech();
    speech.say({ sprite: "bubbleWaiting" }, 2);
    let peak = 0;
    for (let t = 0; t < 120; t++) {
      speech.update(1 / 120);
      peak = Math.max(peak, speech.bubble!.pop.y);
    }
    expect(peak).toBeGreaterThan(1);
    const edge = { left: 0, top: 0, right: 300, floor: 220 };
    const held = { x0: 265, x1: 290, y0: 80, y1: 105 };
    for (const tile of tiles) {
      for (const pop of [0.1, 1, peak]) {
        const normal = placeBubble(tile, { x: 110, y: 110 }, pop, edge);
        expect(normal.x + tile.anchorX * normal.w / tile.w).toBeCloseTo(122);
        expect(normal.y + tile.anchorY * normal.h / tile.h).toBeCloseTo(106);
        const raised = placeBubble(tile, { x: 272, y: 95 }, pop, edge, held);
        expect(raised.x + raised.w).toBeLessThanOrEqual(edge.right);
        expect(raised.y + raised.h).toBeLessThanOrEqual(held.y0 - 2);
        expect(raised.y).toBeGreaterThanOrEqual(edge.top);
      }
    }
  });
});
