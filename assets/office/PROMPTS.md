# 工位布景图是怎么画出来的

| 文件 | 画的是 | 提示词 |
| --- | --- | --- |
| `desk_wood.png` | 桌子 | desk |
| `swivel_chair.png` | 转椅 | chair |
| `monitor_back.png` | 显示器（背面） | monitor |
| `keyboard.png`、`mouse.png`、`glasses_folded.png`、`mug_coffee.png`、`sticky_note_pad.png` | 桌上的小东西 | small（一张图画五样，再切开） |

## 做法

1. **结构参考**：用代码草图（`src/living/render/office-sketch.ts`）按游戏里的镜头（偏航 36°、俯视 4°、正交）把每件东西单独画出来，白底、粗墨线、平涂。生图模型照它的视角、轮廓和比例画。
2. **画风参考**：`assets/props/small_stool.png`、`table_gray_cloth.png`、`spray_bottle.png`，再加一张照同样画风先试画的杯子。
3. **出图**：Codex 自带的 `image_gen`（GPT 生图），一次一张，直接出透明底。提示词见下面，第 1 张输入图是结构参考，第 2–5 张是画风参考。
4. **抠图和对位**：
   - alpha 低于 10 的像素清零（去掉一圈淡淡的光晕），去掉零星的小点；
   - 小东西那张按连通块切成五张，各自裁掉透明边（留几像素余量）；
   - 每张图和同一件东西的草图轮廓比重合度（IoU），在横竖缩放和平移上由粗到细地搜，取重合得最好的那个框；
   - 按每个世界单位 10 像素重采样存盘，框写进 `src/living/render/office-art.ts`（相对几何上的一个锚点）。
5. **在游戏里验收**：贴图换上以后对着几何的调试叠加看桌面线、座位、地面线对不对得上；`tests/living/office.test.ts` 检查每张图的框和草图的范围几乎重合。

几何改了（挪位置、改尺寸），草图跟着变；贴图要按上面第 4 步重新对位，必要时照新草图重新出图。

## 提示词

每段提示词都由同一个框架加上各自的主体描述组成。

### 共用的框架

```text
Use the built-in image_gen tool exactly once to create ONE image. Do not run shell commands, scripts or any other tool, and do not try to save, copy or open files: just generate the image, then reply with the single word "done".

Use case: style-transfer
Asset type: transparent PNG sprite of <a piece of furniture / a prop> for a small hand-drawn desktop-pet game (<what it is>)
Input images:
- Image 1: STRUCTURE reference: a flat vector sketch of the exact object, viewpoint, proportions and orientation to keep.
- Images 2, 3, 4 and 5: STYLE references only (black crayon outline, soft watercolor fill, short white highlight strokes). Do not copy their objects.
Primary request: redraw the object in Image 1 as a hand-drawn illustration in the style of Images 2-5.
Subject: <see below>
Viewpoint: copy Image 1 exactly: a three-quarter view with the object turned about 36 degrees and the camera almost exactly at eye level (only 4 degrees from above), so every top surface shows as a very thin sliver and the vertical sides dominate. Orthographic: no perspective convergence, vertical edges stay vertical, parallel edges stay parallel. Keep the same silhouette, proportions and orientation as Image 1 (the same faces visible, the same side on the left).
Composition/framing: the whole object fully visible and centered, filling most of the canvas, small margins.
Color palette: <see below>
Style/medium: the same hand as the style references: thick, uneven black crayon outline with a slightly grainy texture; flat soft watercolor fills with a little paper texture and a few slightly darker watercolor blotches; one or two short white highlight strokes; muted, slightly desaturated colors. A clean, simple, cute cartoon prop without fine detail.
Background: a real transparent background (alpha channel). Nothing behind or under the object: no shadow, no floor line, no backdrop, no paper texture outside the object.
Avoid: text, logos, extra objects, drop shadows, perspective distortion, changing the viewpoint, <see below>.
```

### desk

```text
Subject: a simple light oak-wood office desk: a thin tabletop slab that overhangs a little, a closed wooden end panel on the left, a closed wooden modesty panel along the long right side with one thin decorative groove near its bottom, the far side open underneath. No drawers, no handles, nothing on the desk.
Color palette: warm light beige oak: pale tabletop, the left end panel a little darker, the long right panel darker again (it faces away from the light).
Avoid: ..., anything on the desk, legs or wheels that are not in Image 1, a big visible top surface.
```

### chair

第一版照着草图的方块画成了平板靠背加玻璃反光，空椅子看着像第二台显示器，所以重画时说明草图的方块只是软垫的占位，并且不许画成玻璃或屏幕。

```text
Image 1: STRUCTURE reference: a flat vector sketch giving the viewpoint, the overall silhouette, the proportions and the orientation to keep. Its boxy flat panels are only placeholders for soft cushions.
Primary request: redraw the chair in Image 1 as a cosy, obviously soft office swivel chair, hand-drawn in the style of Images 2-5.
Subject: an office swivel chair upholstered in soft, matte charcoal-grey FABRIC. The backrest is a thick, puffy padded cushion with generously rounded corners and a gently curved, rounded top edge, with a stitched seam line running around just inside its edge and a softly bulging middle (like a pillow). The seat is a thick, soft, rounded cushion with a seam line along its front edge. A short dark metal bar joins the back of the seat to the bottom of the backrest. A pale chrome gas-lift column under the seat, a five-star black base and five small black caster wheels. The seat faces right and the backrest stands at the left, exactly as in Image 1. No armrests, no headrest.
It must read instantly as a comfy chair: it must NOT look like glass, a screen, a monitor, a tablet, a sign or a board. No glossy reflections and no diagonal glass-glint strokes on the backrest; only one or two tiny soft highlight dabs where the fabric bulges.
Color palette: charcoal-grey fabric, a touch lighter on the cushion tops and bulges; black base and wheels; pale grey chrome column.
Avoid: ..., armrests, glass reflections, screen-like panels, sharp hard box corners, turning the chair to face the viewer.
```

### monitor

```text
Subject: a computer monitor seen from BEHIND, so we see its back and not the screen: a thin rectangular screen panel, a boxy back housing with a row of small vent slots and a small square mounting plate, one stand column and a flat rectangular foot. Exactly the orientation of Image 1: the screen faces away from the viewer, toward the upper left.
Color palette: dark charcoal plastic, a little lighter on the narrow side edge; light grey vent slots.
Avoid: ..., showing the screen or anything on it, cables, brand marks.
```

### small

一张图画五样小东西，结构参考是五个草图按格子排好的一张图，出图后按位置切开。

```text
Asset type: transparent PNG sprite sheet of five small desk accessories for a small hand-drawn desktop-pet game; it will be cut into five separate sprites
Primary request: redraw every object in Image 1 in the style of Images 2-5, keeping each object's position, size and orientation on the sheet.
Subjects, as laid out in Image 1 (top row left to right, then the middle row, then the bottom):
1. a slim light-grey computer keyboard lying flat, seen almost from the side: a long thin slab with the key tops just visible as a thin sliver.
2. a small dark-grey computer mouse lying on a desk, seen from the side: a low dome.
3. a pair of folded black-rimmed reading glasses standing on their folded temples, the two round lenses facing the viewer, a faint pale-blue lens tint.
4. a plain white ceramic coffee mug with dark coffee inside and a handle on the right; the rim is a very thin ellipse.
5. a small square stack of yellow sticky notes (a pad, seen from the side so the paper sheet edges show) with a black pen with a red cap lying on top of it.
Composition/framing: keep the five objects separate with wide transparent gaps around each; every object fully visible; no overlap; no printed grid, cells, numbers, labels or captions.
Avoid: ..., brand marks, merging objects together.
```
