# 工位布景图是怎么画出来的

| 文件 | 画的是 | 提示词 |
| --- | --- | --- |
| `desk_wood.png` | 桌子 | desk |
| `swivel_chair.png` | 转椅 | chair |
| `monitor_back.png` | 显示器（背面） | monitor |
| `keyboard.png`、`mouse.png`、`glasses_folded.png`、`mug_coffee.png`、`sticky_note_pad.png` | 桌上的小东西 | small（一张图画五样，再切开） |
| `glasses_worn.png` | 戴在脸上的眼镜（正面） | worn |
| `mug_tea.png` | 茶杯（和咖啡杯是一对） | tea |
| `typing_words.png` | 敲键盘时蹦出来的拟声词和代码符号（图集） | fx |
| `office_bubbles.png` | 工位的对话气泡（图集） | talk |
| `supply_*.png`、`cursor_arrow.png` | 甩他时掉出来的文具（签字笔、圆珠笔、铅笔、三色便利贴、两种废纸团、订书机、曲别针、长尾夹），彩蛋里他攥住的那支光标 | supplies（一张图画十二样，再切开） |
| `wear_tie_red.png`、`wear_headphones.png` | 来串门的同事身上戴的：红领带、耳机 | wear（一张图画七样，再切开；工牌后来重画了，其余四样不用了） |
| `wear_badge.png`、`wear_lanyard.png` | 工牌：牌子，和套在脖子上的带子 | strap（一张图画两样，再切开） |
| `wear_sprout.png`、`wear_beanie.png`、`wear_pompom.png` | 实习生头顶的小苗，毛线帽和帽顶的毛球 | 用代码画的（见最后一节） |
| `guest_laptop.png`、`guest_files.png`、`guest_plane.png`、`guest_popper.png`、`guest_bag.png` | 同事带来的东西：笔记本、一摞工单、纸飞机、礼炮、公文包 | carry（一张图画五样，再切开） |
| `guest_popcorn.png`、`popcorn_*.png` | 一桶爆米花，和蹦出来的三颗 | 用代码画的（见最后一节） |
| `mug_star.png` | 同事自己的杯子（和咖啡杯是一对） | guest |
| `visitor_bubbles.png` | 来访时说的十二句（图集） | talk2 |
| `monitor_front.png` | 转过来的显示器（正面，屏幕空着） | front |
| `coat_*.png` | 隐藏剧情里的外套：盖在背上、搭在椅背上、搭在胳膊上 | coat（一张图画三样，再切开） |
| `night_notes.png` | 同事留下的十二款便利贴（图集） | notes |
| `night_bubbles.png` | 隐藏剧情里说的八句（图集） | talk3 |
| `assets/props/small_stool.png`、`table_gray_cloth.png` | 赌石摊的凳子和桌子（照原来的图重画） | stool、table |

## 做法

1. **结构参考**：用代码草图（`src/living/render/office-sketch.ts`）按游戏里的镜头（偏航 36°、俯视 4°、正交）把每件东西单独画出来，白底、粗墨线、平涂。生图模型照它的视角、轮廓和比例画。
2. **画风参考**：`assets/props/small_stool.png`、`table_gray_cloth.png`（都是重画以前的）、`spray_bottle.png`，再加一张照同样画风先试画的杯子。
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

### supplies

文具不贴在布景上，是飞出去、翻滚、飘落的小精灵，所以做法和前面不一样：

- **结构参考**是一张代码画的排版图：十二个格子，每格一个平涂的占位形状，定下朝向、比例、彼此的大小和位置。笔一律横放、笔尖朝左，便利贴正面朝前、右下角卷起，光标箭头尖朝左上。
- **出图**一次（共用框架换成下面这段），画风参考和前面相同。
- **切图**：按连通块切开，每块归到离它最近的格子，裁掉透明边，按每个世界单位 10 像素重采样。
- **尺寸**：游戏里画多大写在 `src/living/scene/office-supplies.ts`（`OFFICE_SUPPLIES`）。比切图时定的尺寸放大约 1.3 倍，桌宠的大小下才看得清。每样还带一种落法（笔、块、球、纸片、夹子）和出现的权重。
- **光标**：箭头尖（真光标的热点）和他攥住的箭尾柄都在贴图像素上量好，写进 `OFFICE_CURSOR`。

```text
Use the built-in image_gen tool exactly once to create ONE image. Do not run shell commands, scripts or any other tool, and do not try to save, copy or open files: just generate the image, then reply with the single word "done".

Use case: style-transfer
Asset type: transparent PNG sprite sheet of twelve small office supplies for a small hand-drawn desktop-pet game; it will be cut into twelve separate sprites that fly, tumble and flutter through the air
Input images:
- Image 1: STRUCTURE reference sheet: flat vector placeholder sketches of the twelve objects with their orientation, proportions, relative sizes and positions to keep. The flat shapes are only placeholders for the layout: draw real objects, not flat icons.
- Images 2, 3, 4 and 5: STYLE references only (black crayon outline, soft watercolor fill, short white highlight strokes). Do not copy their objects.
Primary request: redraw every object in Image 1 in the style of Images 2-5, keeping each object's position, size and orientation on the sheet.
Subjects, as laid out in Image 1 (top row left to right, then the middle row, then the bottom row):
1. a black gel signing pen lying horizontally, writing tip pointing left, a black cap with a small silver pocket clip on the right.
2. a blue ballpoint pen lying horizontally, writing tip pointing left, a darker blue cap with a silver clip on the right.
3. a short yellow wooden pencil lying horizontally, sharpened point on the left, a silver band and a pink eraser on the right.
4. a single square yellow sticky note seen straight from the front, its bottom-right corner slightly curled up; blank, or at most two short wavy pencil scribble lines that are NOT letters.
5. a single square pink sticky note seen straight from the front, bottom-right corner slightly curled; blank.
6. a single square light-blue sticky note seen straight from the front, bottom-right corner slightly curled; blank.
7. a crumpled ball of white printer paper with creases and folds.
8. a second crumpled paper ball made of pale lined notebook paper (faint blue lines on it), creased.
9. a black office stapler seen from the side, closed, lying on its long grey metal base, the hinge on the right.
10. a single silver wire paper clip lying flat, seen from the front (the classic nested double-loop paper clip shape).
11. a black binder clip seen from the front, with its two silver wire handles folded up.
12. a classic computer mouse-pointer arrow: white with a black outline, tip at the top-left, drawn as a cute cartoon object in the same crayon style.
Viewpoint: copy Image 1: orthographic, straight-on views, no perspective convergence.
Composition/framing: keep the twelve objects separate with wide transparent gaps around each; every object fully visible; no overlap; no printed grid, cells, numbers, labels or captions.
Style/medium: the same hand as the style references: thick, uneven black crayon outline with a slightly grainy texture; flat soft watercolor fills with a little paper texture and a few slightly darker watercolor blotches; one or two short white highlight strokes; muted, slightly desaturated colors. Clean, simple, cute cartoon props without fine detail.
Background: a real transparent background (alpha channel). Nothing behind or under the objects: no shadow, no floor line, no backdrop, no paper texture outside the objects.
Avoid: text, letters, logos, brand marks, extra objects, drop shadows, perspective distortion, glass or screen-like glare, merging objects together.
```

### worn、tea

戴在脸上的眼镜和茶杯。框架和前面相同（茶杯多给一张咖啡杯，要求画成一对）：

- **眼镜**的结构参考里，两片镜片的中心正好在 Flork 母版的两只眼睛上。出图后量出镜片的位置（`WORN_GLASSES`，`src/living/scene/desk-items.ts`），按“镜片间距 = 眼睛间距”缩放；镜片改成半透明，只留高光，透得出后面的眼睛。
- **茶杯**按轮廓重合度对到咖啡杯上，两只杯子用同一个锚点、同一个杯口和把手位置，换杯子时不跳。

```text
Asset type: transparent PNG sprite of a pair of glasses for a small hand-drawn desktop-pet game; the game draws it on top of a cartoon character's face, exactly over the two dot eyes
Subject: a pair of old-fashioned round black-rimmed reading glasses seen straight from the front: two equal, perfectly round lenses far apart, a small arched bridge joining them, one thin temple arm leaving the left lens to the left and dropping slightly at its end, and a tiny hinge stub on the right side of the right lens. Both lenses are filled with one flat, even, very pale icy blue, with a single short white glint stroke in the upper left part of each lens.
Composition/framing: keep the position, size and spacing of both lenses exactly as in Image 1 (the lens centers must not move). The whole object fully visible.
Color palette: black rims, very pale icy blue lenses, white glints.
Avoid: text, logos, eyes, a face, a nose, extra objects, drop shadows, perspective distortion, changing the viewpoint, square lenses, thick 3D plastic frames.
```

```text
Asset type: transparent PNG sprite of a tea mug for a small hand-drawn desktop-pet game (it stands on an office desk)
Input images:
- Image 1: STRUCTURE reference: a flat vector sketch of the exact object, viewpoint, proportions and orientation to keep.
- Image 2: a coffee mug from the same game: this tea mug is its sister, drawn by the same hand with the same body shape, the same very thin rim ellipse and the same handle on the right.
- Images 3, 4 and 5: STYLE references only (black crayon outline, soft watercolor fill, short white highlight strokes). Do not copy their objects.
Subject: one ceramic tea mug in a pale celadon green, a handle on the right, warm amber tea inside; a tea-bag string hangs over the front of the rim with a small square cream paper tag on it showing one simple green leaf dot.
Viewpoint: copy Image 1 exactly: seen from the side with the camera almost level with the rim, so the rim is a very thin ellipse. Orthographic, no perspective.
Avoid: text, letters, logos, steam, a saucer, a spoon, extra objects, drop shadows, perspective distortion, changing the viewpoint.
```

### fx

敲键盘时蹦出来的小字，一张图画十二个。结构参考是一张排好版的图（字体只是占位），笔迹参考 `assets/props/bubble_atlas.png`。出图后按连通块切开，按字的宽度缩放（一个词十几个世界单位宽），拼成图集，格子写在 `src/living/scene/typing-pops.ts`。

```text
Asset type: transparent PNG sprite sheet of twelve small hand-lettered sound words and code symbols for a small hand-drawn desktop-pet game; it will be cut into twelve separate sprites that pop up over a keyboard while a character types
Input images:
- Image 1: LAYOUT reference sheet: the exact words and symbols, their positions, tilt, colors and relative sizes to keep. The font is only a placeholder.
- Image 2: LETTERING reference: the hand-drawn brush lettering of the same game. Copy the feeling of its letters, not its speech balloons.
- Images 3 and 4: STYLE references only (black crayon outline, soft watercolor fill). Do not copy their objects.
Primary request: redraw every word and symbol of Image 1 as chunky, playful hand lettering made with a thick black brush or crayon, like comic-book sound effects in a children's book. Every word and symbol gets an even cream-white sticker border around its whole silhouette, so that it stays readable on any background.
Text to render, exactly and nothing else (4 columns, 3 rows, left to right, top to bottom):
row 1: "clack"   "clack!"   "tap tap"   "click"
row 2: "{ }"   "</>"   ";"   "=>"
row 3: "( )"   "01"   "#"   "clack clack" (two lines, one word per line)
Colors: the words are black; { } and # are crayon blue, </> is orange, ; is red, => and 01 are green, ( ) is purple.
Composition/framing: keep the twelve items separate with wide transparent gaps between them; every item fully visible; no overlap; no printed grid, cells, numbers, labels or captions.
Style/medium: thick, slightly uneven, grainy crayon strokes with rounded ends, a little watercolor unevenness inside the colored symbols; clean, simple and cute.
Avoid: misspelled words, extra words, speech balloons, extra objects, drop shadows, 3D letters, gradients.
```

### talk

工位的二十个对话气泡，一张图画完。结构参考是排好字的版式，画风参考就是赌石摊的气泡图集，要求看着是同一套。出图后按连通块切开，缩放到和赌石摊的气泡一样大，拼成图集；格子和尖角的位置写在 `src/living/scene/bubble-art.ts`。最后两排里有一些是来串门的同事说的。

```text
Asset type: transparent PNG sprite sheet of twenty speech balloons for a small hand-drawn desktop-pet game set in an office; it will be cut into twenty separate sprites
Input images:
- Image 1: LAYOUT reference sheet: twenty balloons in 5 columns and 4 rows with the exact words, positions and tail direction to keep. The font is a placeholder, and each small grey empty square marks the place of a little drawing described below; do not draw the squares.
- Image 2: STYLE reference: the existing balloon sheet of the same game. Match it closely: the same cream paper balloon, the same thick wobbly black crayon outline, the same small pointed tail at the bottom left, the same black brush lettering, the same little drawings under the words.
- Image 3: STYLE reference only for the crayon and watercolor texture.
Primary request: draw the twenty balloons of Image 1 in the exact style of Image 2, as if they belonged to the same set. One difference: the short accent strokes around the little drawings are soft sky blue here instead of green.
Balloons, left to right, top to bottom. The word in quotes is the exact lettering; after it comes the little drawing under the word:
row 1: "bug!?" - a small round red beetle with black dots; "it works!" - a bold green check mark; "ship it!" - a tiny white and red rocket flying up; "aha!" - a glowing yellow light bulb; "not again..." - a small dark grey scribble cloud.
row 2: "coffee..." - a white mug of coffee with steam; "tea time~" - a pale green mug with a tea-bag tag; "ahh~" - two soft curls of steam and a tiny heart; "empty..." - an empty white mug lying on its side; "done!" - a few pieces of colorful confetti.
row 3: "coffee?" - two white mugs clinking together; "lunch?" - a rice bowl with chopsticks; "thx!" - a small red heart; "shh..." - a hand with one finger raised; "home!" - a tiny house.
row 4: "LGTM!" - a thumbs-up hand; "meeting?" - a small calendar page without any numbers or letters; "deadline!" - a red alarm clock ringing; "one sec..." - an hourglass; "bye!" - a waving hand.
Composition/framing: all balloons about the same size, the tail at the bottom left of every balloon, wide transparent gaps between balloons, nothing cropped, no overlap; no printed grid, numbers, labels or captions outside the balloons.
Lettering: every word spelled exactly as given, large, bold and easy to read at a very small size, centered in the upper half of its balloon.
Background: a real transparent background (alpha channel). Nothing behind or under the objects: no shadow, no floor line, no backdrop, no paper texture outside the objects. The inside of every balloon is opaque cream.
Avoid: misspelled words, extra words, extra balloons, drop shadows, 3D effects, thin letters.
```

### wear、carry

来串门的同事身上戴的、手里拿的。两张图各画几样，框架和前面相同，做法的差别在对位：

- **结构参考**是代码画的排版图。戴的东西照着 Flork 母版的比例画，每件记着它挂在身上哪儿（嘴底下的领带结、后脑勺、脖子后面）；拿的东西记着手握在哪儿。
- **切图**：按连通块切开，每块归到离它最近的格子。三根头发、工牌的带子和卡片这样断开的，先各加粗几个像素，连成一件再切。
- **对位**：每件按参考图里同一件的中心和大小摆好，按每个世界单位 10 像素重采样。定位点从参考图换算过来，写进 `src/living/scene/wear.ts` 和 `src/living/scene/guest-props.ts`；笔记本屏幕的四个角在出好的图上量，屏幕上的红和绿由代码画在里面。

```text
Asset type: transparent PNG sprite sheet of seven things office workers wear, for a small hand-drawn desktop-pet game; it will be cut into seven separate sprites that are drawn on top of a white cartoon character
Input images:
- Image 1: STRUCTURE reference sheet: flat vector placeholder sketches of the seven objects with the exact shapes, proportions, orientation, sizes and positions to keep. The flat shapes are only placeholders for the drawing style.
- Images 2, 3, 4 and 5: STYLE references only (black crayon outline, soft watercolor fill, short white highlight strokes). Do not copy their objects.
Primary request: redraw every object in Image 1 in the style of Images 2-5, keeping each object's position, size, silhouette and orientation on the sheet exactly.
Subjects, as laid out in Image 1:
1. top left: a red necktie seen straight from the front, hanging: a small knot at the top, the blade widening downwards to a point.
2. next to it: a dark navy necktie seen straight from the front, with three diagonal golden stripes.
3. top middle: one half of a pair of over-ear headphones seen from the side of a head: one round padded ear cup (dark slate grey with a teal disc in the middle) and the headband rising from the top of the cup and curving up to the right, where it simply ends in a rounded end. Only ONE ear cup.
4. top right: a blue lanyard: two straps coming from the upper left and the upper right, meeting in a V at a small metal clip, with a white ID card hanging under it; the card has a blue band at its top and a tiny portrait of a pale round face with two dot eyes and nothing else.
5. below the ties: a bushy dark grey-black moustache seen from the front, two lobes with slightly curled tips.
6. bottom left: three thin separate black hair strands, combed over in gentle arches one below the other.
7. bottom middle: a coral pink hair bow, two loops and a round knot, seen from the front.
Viewpoint: copy Image 1: flat, straight-on views, no perspective.
Composition/framing: keep the seven objects separate with wide transparent gaps around each; every object fully visible; no overlap; no printed grid, numbers, labels or captions.
Avoid: text, letters, logos, a head, a body, a person, a neck, a shirt or a collar, a second ear cup, a microphone, extra objects, drop shadows, perspective distortion, merging objects together.
```

```text
Asset type: transparent PNG sprite sheet of five things office workers carry, for a small hand-drawn desktop-pet game; it will be cut into five separate sprites
Input images:
- Image 1: STRUCTURE reference sheet: flat vector placeholder sketches of the five objects with the exact viewpoint, proportions, orientation, sizes and positions to keep. The flat shapes are only placeholders for the drawing style.
- Images 2, 3, 4 and 5: STYLE references only (black crayon outline, soft watercolor fill, short white highlight strokes). Do not copy their objects.
Primary request: redraw every object in Image 1 in the style of Images 2-5, keeping each object's position, size, viewpoint and orientation on the sheet exactly.
Subjects, as laid out in Image 1:
1. top left: an open silver-grey laptop: the lid stands on the left and leans back, its plain dark blue screen (empty: no text, no icons) turned to the right and towards the viewer; the base with a dark keyboard area reaches to the right.
2. top right: a neat pile of paper folders and documents seen almost at eye level: from bottom to top a white bundle of paper, a light blue folder, a thicker white bundle of paper with a small red marker flag sticking out at the right, a pale yellow folder on top. Thin paper edges are visible as a few soft grey lines on the sides of the white bundles.
3. bottom left: a white folded paper plane flying to the right, seen from the side, its nose on the right.
4. bottom middle: a party popper cone with red and yellow stripes, the narrow end at the bottom left, the dark open end at the upper right, closed string side; nothing coming out of it.
5. bottom right: a brown leather briefcase seen straight from the front, with a handle on top, a flap and a small golden buckle.
Viewpoint: copy Image 1 exactly: orthographic, no perspective convergence.
Composition/framing: keep the five objects separate with wide transparent gaps around each; every object fully visible; no overlap; no printed grid, numbers, labels or captions.
Avoid: text, letters, logos, confetti, streamers, code on the screen, hands, people, extra objects, drop shadows, perspective distortion, merging objects together.
```

### guest

同事自己带的杯子。和茶杯一样多给一张咖啡杯，要求画成一对；出图后按轮廓重合度对到咖啡杯上，几只杯子的握点、杯口、杯底是同一套数。

```text
Asset type: transparent PNG sprite of a coffee mug for a small hand-drawn desktop-pet game (a colleague carries it)
Input images:
- Image 1: STRUCTURE reference: a flat vector sketch of the exact object, viewpoint, proportions and orientation to keep.
- Image 2: another coffee mug from the same game: this mug is its sister, drawn by the same hand with the same body shape, the same very thin rim ellipse and the same handle on the right.
- Images 3, 4 and 5: STYLE references only (black crayon outline, soft watercolor fill, short white highlight strokes). Do not copy their objects.
Primary request: redraw the mug in Image 1 as a hand-drawn illustration in the style of Images 2-5.
Subject: one ceramic coffee mug in a soft sky blue with one simple cream-white star on its front, a handle on the right in the same blue, dark coffee inside.
Viewpoint: copy Image 1 exactly: seen from the side with the camera almost level with the rim, so the rim is a very thin ellipse. Orthographic, no perspective.
Composition/framing: a single object, fully visible, centered, filling most of the canvas, small margins.
Color palette: soft sky blue mug, cream-white star, dark brown coffee.
Avoid: text, letters, logos, steam, a saucer, a spoon, extra objects, drop shadows, perspective distortion, changing the viewpoint.
```

### talk2

来访时说的十二句。做法和 talk 相同，画风参考换成工位那张气泡图集，新的旧的混在一起看不出是两批。

```text
Asset type: transparent PNG sprite sheet of twelve speech balloons for a small hand-drawn desktop-pet game set in an office; it will be cut into twelve separate sprites
Input images:
- Image 1: LAYOUT reference sheet: twelve balloons in 4 columns and 3 rows with the exact words, positions and tail direction to keep. The font is a placeholder, and each small grey empty square marks the place of a little drawing described below; do not draw the squares.
- Image 2: STYLE reference: the existing balloon sheet of the same game. The new balloons belong to the same set. Match it closely: the same cream paper balloon, the same thick wobbly black crayon outline, the same small pointed tail at the bottom left, the same black brush lettering, the same little drawings under the words with short soft sky-blue accent strokes around them.
- Image 3: STYLE reference only for the crayon and watercolor texture.
Primary request: draw the twelve balloons of Image 1 in the exact style of Image 2.
Balloons, left to right, top to bottom. The word in quotes is the exact lettering; after it comes the little drawing under the word:
row 1: "cheers!" - two mugs bumping together with a small splash; "help..." - a tiny laptop with a red cross on its screen; "easy~" - a pair of black sunglasses; "yes!!" - a raised fist.
row 2: "yay!" - a small party popper with colorful confetti; "one more..." - a tall pile of paper; "high five!" - two hands clapping together; "psst!" - a small white paper plane.
row 3: "so full~" - an empty rice bowl with chopsticks laid across it; "carry on" - a small thumbs-up hand; "let go!" - a hand letting go of a tiny leg-less white blob with two dot eyes; "typo!" - a magnifying glass over a wavy red underline.
Composition/framing: all balloons about the same size, the tail at the bottom left of every balloon, wide transparent gaps between balloons, nothing cropped, no overlap; no printed grid, numbers, labels or captions outside the balloons.
Lettering: every word spelled exactly as given, large, bold and easy to read at a very small size, centered in the upper half of its balloon.
Avoid: misspelled words, extra words, extra balloons, drop shadows, 3D effects, thin letters.
```

### strap

工牌原来是一整张贴图：两股带子并成一个 V，底下挂着牌子，人怎么动都是那个 V，像一块卡在身上的硬板。重画成两样：一条平放的直带子，和带着夹子的牌子。

- **结构参考**里带子是一根平直的长条；原来那张也给它看，颜色和牌子上的图案照旧。
- **切图**：带子去掉两头的收口，只留中间一截，压成 3.9 个世界单位高（连同上下两道边线）；牌子按参考图里的大小和夹子的位置对上。
- **在游戏里**：代码把带子切成一截一截，贴着身体弯到脖子后面去（`src/living/scene/wear.ts` 的 `Strap`、`src/living/render/wear-painter.ts`），牌子挂在两股合到一起的地方。

```text
Asset type: transparent PNG sprite sheet of two parts of a lanyard for a small hand-drawn desktop-pet game; the game bends the ribbon round a cartoon character's neck and hangs the card from it
Input images:
- Image 1: STRUCTURE reference sheet: flat vector placeholder sketches of the two objects with the exact shapes, proportions, orientation, sizes and positions to keep.
- Image 2: the old drawing of this lanyard from the same game: keep its colors, its card design and its hand-drawn look, but follow the shapes of Image 1.
- Images 3 and 4: STYLE references only. Do not copy their objects.
Primary request: redraw both objects of Image 1 in the style of Images 2-4, keeping each object's position, size and orientation on the sheet exactly.
Subjects, as laid out in Image 1:
1. top: a long, perfectly straight, flat horizontal strip of blue woven lanyard ribbon, the same height from end to end, with a black crayon outline on all four sides; inside only soft blue watercolor with a few slightly darker patches spread evenly along the whole length and three or four pairs of very short white highlight dashes spread along it. No folds, no curves, no buckle, no stitches, no pattern.
2. below, in the middle: an ID card hanging straight down: at the very top a short blue ribbon tab, below it a small grey metal clip biting the top edge of the card, then a white card in portrait format with a blue band along its top and a tiny portrait of a pale round face with two dot eyes and nothing else.
Viewpoint: flat, straight-on, no perspective.
Composition/framing: the two objects do not touch; every object fully visible; no printed grid, numbers, labels or captions.
Avoid: text, letters, logos, a person, a neck, extra ribbons, extra objects, drop shadows, perspective distortion, bending the strip, tapering the strip.
```

### front

隐藏剧情里，来帮忙的同事会把显示器转过来，这时候才看得见屏幕。结构参考是代码画的正面草图，画风参考里有背面那张，要求看着是同一台。对位和前面一样，和背面用同一个锚点。

屏幕要空着：四个角在出好的图上量（`MONITOR_FRONT`，`src/living/render/office-art.ts`），代码一行行怎么从红变绿由程序画在里面。

```text
Asset type: transparent PNG sprite of a computer monitor for a small hand-drawn desktop-pet game (the same monitor as in Image 2, turned round so that its screen faces us)
Input images:
- Image 1: STRUCTURE reference: a flat vector sketch of the exact object, viewpoint, proportions and orientation to keep.
- Image 2: the same monitor seen from behind, from the same game: same hand, same dark grey plastic, same outline weight, same stand and foot.
- Images 3 and 4: STYLE references only (black crayon outline, soft watercolor fill, short white highlight strokes). Do not copy their objects.
Primary request: redraw the monitor of Image 1 as a hand-drawn illustration in the style of Images 2-4.
Subject: one flat computer monitor on a small stand with a flat foot, seen from the front at a slight angle exactly as in Image 1: a dark grey frame of even width around a large, completely empty, very dark blue-black screen, and a thin side edge visible on the left. The screen is switched off: one flat, even dark color from edge to edge, no reflections on it.
Viewpoint: copy Image 1 exactly: orthographic, the top and bottom edges rise slightly to the right, the vertical edges are vertical.
Composition/framing: a single object, fully visible, same place and size on the canvas as in Image 1.
Color palette: dark slate grey plastic, very dark blue-black screen.
Avoid: anything on the screen (no code, no icons, no text, no glare, no gradient), logos, buttons with symbols, a keyboard, cables, extra objects, drop shadows, perspective distortion, rounded modern bezels, changing the viewpoint.
```

### coat

同一件外套的三个样子，画在一张图里，颜色和布料才对得上。结构参考按游戏里真正用到的姿势画：盖在背上的那件，照他趴着睡的那一刻的身体轮廓；搭在椅背上的那件，照椅背的位置；搭在胳膊上的那件，照小臂的位置。三个定位点从参考图换算过来，写在 `src/living/scene/night-kit.ts`。

两只手捏着肩膀提在身前的样子没有单独画，用的就是搭在椅背上的那张。

```text
Asset type: transparent PNG sprite sheet of ONE hooded sweater (hoodie) in three situations, for a small hand-drawn desktop-pet game; it will be cut into three separate sprites that are drawn on top of a white cartoon character and a chair
Input images:
- Image 1: STRUCTURE reference sheet: flat vector placeholder sketches of the three drawings with the exact shapes, proportions, orientation, sizes and positions to keep. The flat shapes are only placeholders for the drawing style.
- Images 2, 3, 4 and 5: STYLE references only (black crayon outline, soft watercolor fill, short white highlight strokes). Do not copy their objects.
Primary request: redraw the three drawings of Image 1 in the style of Images 2-5: every time the same soft muted-teal hoodie with darker teal ribbed cuffs and hem and a darker teal lining in the hood. Keep each drawing's position, size, silhouette and orientation on the sheet exactly.
Subjects, as laid out in Image 1:
1. left, large: the hoodie laid like a blanket over the round back of someone who is slumped forward asleep to the right (the sleeper is NOT drawn): the bunched hood lies at the upper right, the back of the hoodie falls in one long curve down to the lower left and ends in the ribbed hem; one empty sleeve hangs loosely down in front. A few soft fold lines follow the curve.
2. top right: the same hoodie hung over the back of a chair, seen from the front at an angle (the chair is NOT drawn): hood on top, both empty sleeves hanging straight down at the sides, ribbed hem at the bottom.
3. bottom right: the same hoodie folded once and hanging over a forearm (the arm is NOT drawn): a soft drooping bundle with one sleeve and its cuff hanging down in front.
Viewpoint: copy Image 1: flat, no perspective.
Composition/framing: keep the three drawings separate with wide transparent gaps around each; everything fully visible; no overlap; no printed grid, numbers, labels or captions.
Avoid: a person, a body, a face, hands, an arm, a chair, a hanger, a zipper, a print, text, letters, logos, drawstrings longer than the hood, extra objects, drop shadows, merging the drawings together.
```

### notes

十二款便利贴，一张图画完，拼成 4 × 3 的图集（一格 150 像素，格子之间空 10 像素）。纸和折角参考甩他时掉出来的那几张便利贴。上面的画要粗：贴在显示器上只有二十来个像素大。

```text
Asset type: transparent PNG sprite sheet of twelve sticky notes with little doodles for a small hand-drawn desktop-pet game; it will be cut into twelve separate sprites and shown very small
Input images:
- Image 1: LAYOUT reference sheet: twelve square sticky notes in 4 columns and 3 rows with the exact paper colors, positions and folded lower right corner to keep. The printed words are only labels that name the doodle; replace each word by the doodle described below.
- Images 2 and 3: two blank sticky notes from the same game: same paper, same outline, same folded corner.
- Image 4: STYLE reference only.
Primary request: redraw the twelve notes of Image 1 in the exact style of Images 2 and 3, each with ONE big, bold, simple doodle drawn with a thick black marker and one or two flat accent colors, filling most of the paper, easy to recognise at 24 pixels.
Doodles, left to right, top to bottom:
row 1: yellow paper - a big red heart; pink paper - a bold green check mark with the hand-lettered word "fixed!" under it; blue paper - three black letters "zZz" rising to the right; green paper - a thumbs-up hand.
row 2: yellow paper - a white coffee mug with two curls of steam; pink paper - a simple cat face with whiskers; blue paper - a big yellow five-pointed star; green paper - a small red beetle with a black cross through it.
row 3: yellow paper - a smiling orange sun with short rays; pink paper - a flower with five white petals and a yellow middle; blue paper - a yellow crescent moon with one tiny star; green paper - the hand-lettered sign "+1".
Composition/framing: all notes the same size, upright, wide transparent gaps between them, nothing cropped, no overlap; no printed grid, numbers, labels or captions outside the notes.
Avoid: other words, misspelled words, thin lines, small details, pins, tape, extra notes, drop shadows, 3D effects.
```

### talk3

隐藏剧情里说的八句。做法和 talk2 相同，画风参考用来访的那张气泡图集。

```text
Asset type: transparent PNG sprite sheet of eight speech balloons for a small hand-drawn desktop-pet game set in an office; it will be cut into eight separate sprites
Input images:
- Image 1: LAYOUT reference sheet: eight balloons in 4 columns and 2 rows with the exact words, positions and tail direction to keep. The font is a placeholder, and each small grey empty square marks the place of a little drawing described below; do not draw the squares.
- Image 2: STYLE reference: the existing balloon sheet of the same game. The new balloons belong to the same set. Match it closely: the same cream paper balloon, the same thick wobbly black crayon outline, the same small pointed tail at the bottom left, the same black brush lettering, the same little drawings under the words with short soft sky-blue accent strokes around them.
- Image 3: STYLE reference only for the crayon and watercolor texture.
Primary request: draw the eight balloons of Image 1 in the exact style of Image 2.
Balloons, left to right, top to bottom. The word in quotes is the exact lettering; after it comes the little drawing under the word:
row 1: "aww~" - two small red hearts; "all green?!" - three green check marks in a row; "oops..." - one big blue sweat drop; "who?" - a grey footprint pair.
row 2: "mmh..." - a small white pillow; "hehe" - a yellow sticky note with a red heart; "nighty~" - a yellow crescent moon and a tiny star; "stuck..." - a tiny grey keyboard.
Composition/framing: all balloons about the same size, the tail at the bottom left of every balloon, wide transparent gaps between balloons, nothing cropped, no overlap; no printed grid, numbers, labels or captions outside the balloons.
Lettering: every word spelled exactly as given, large, bold and easy to read at a very small size, centered in the upper half of its balloon.
Avoid: misspelled words, extra words, extra balloons, drop shadows, 3D effects, thin letters.
```

### stool、table

赌石摊的凳子和桌子（`assets/props/`）。原来两张都是小图放大的：凳子边上有抠图留下的白边，腿中间那块窟窿也没抠掉；桌子的线又粗又糊。照原来的图重画，视角、轮廓、比例都不变。

- **结构参考**就是原来那张；凳子先把两条腿之间的窟窿挖空，提示词里再强调一遍那里是透的。
- **画风参考**用线条清楚的那几张（工位的桌子和转椅、摊位的招牌）。
- **对位**：按轮廓重合度（IoU）放回原来的轮廓上。桌子的画布和落点一点没变；凳子存成每个世界单位 10 像素（原来只有 4 像素左右），`LAYOUT.stool`（`src/living/scene/stall-scene.ts`）里的几个数跟着换算。

坐在凳子上时，腿线外面衬的那一圈从纸色换成凳面自己的浅木色，不然新凳子上还是会露出两条白边。

```text
Asset type: transparent PNG sprite of a small wooden stool for a small hand-drawn desktop-pet game
Input images:
- Image 1: STRUCTURE reference: an old, blurry, low-resolution drawing of the stool with a ragged, badly cut edge. Keep its viewpoint, silhouette, proportions, position and size on the canvas and its parts exactly, but draw it fresh, sharp and clean.
- Images 2, 3, 4 and 5: STYLE references from the same game (crayon outline, soft watercolor fill, short white highlight strokes). Do not copy their objects.
Primary request: redraw the stool of Image 1 as a crisp, high-resolution illustration in the style of Images 2-5.
Subject: one small round wooden stool: a thick round seat seen slightly from above and tilted a little exactly as in Image 1, three short splayed legs with rounded feet visible at the front left, front middle and right, the short piece of the fourth leg just visible behind, and one round stretcher bar between the two left legs. Light warm brown wood, a slightly lighter edge at the upper left of the seat, a few short dark strokes on the seat, a soft darker tone on the legs right under the seat.
Important: every gap between the legs is an open hole you can see through: above the stretcher bar, below it, and between the middle and the right leg there is nothing but transparency, never white or cream paint.
Outline: one clean black crayon line of even weight, clearly thinner than in Image 1 (about 34 pixels wide on this canvas), solid black without white scratches at its outer edge.
Composition/framing: a single object, fully visible, same place and size on the canvas as in Image 1.
Avoid: white or light halos around the outline, white paint in the gaps between the legs, a ragged edge, text, extra objects, drop shadows, perspective distortion, changing the viewpoint, changing the number of legs.
```

```text
Asset type: transparent PNG sprite of a market-stall table for a small hand-drawn desktop-pet game
Input images:
- Image 1: STRUCTURE reference: the old drawing of the table, which was blown up from a tiny picture, so its lines are coarse and blurry. Keep its viewpoint, silhouette, proportions, position and size on the canvas exactly, but draw it fresh and sharp.
- Images 2, 3, 4 and 5: STYLE references from the same game: match their line weight, sharpness and watercolor texture. Do not copy their objects.
Primary request: redraw the table of Image 1 as a crisp, high-resolution illustration in the style of Images 2-5.
Subject: one low table completely covered by a plain grey-mauve tablecloth. The flat top is seen slightly from above as a wide trapezoid; one long, nearly straight dark line across the cloth marks the front edge of the table top, exactly as high as in Image 1; below it the cloth hangs down in a few soft folds and ends in a gently wavy hem. Two short light wooden legs stick out under the hem at the left and at the right. The table top is empty.
Colors: soft warm grey with a hint of mauve, the top a little lighter than the hanging front, a few pale darker watercolor blotches, light tan wooden legs with a small white highlight.
Outline: black crayon outline of even weight, much finer than in Image 1 (about 15 pixels wide on this canvas); the fold lines inside are thinner, dark grey, tapering at their ends. Crisp edges, no blur, no white scratches in the outline.
Composition/framing: a single object, fully visible, same place and size on the canvas as in Image 1.
Avoid: thick rope-like outlines, blur, white halos, text, patterns on the cloth, objects on the table, drop shadows, perspective distortion, changing the viewpoint or the height of the front edge line.
```

## 用代码画的：小苗、毛线帽、爆米花

实习生头顶的小苗、毛线帽和帽顶的毛球，还有一起看片子时抱来的爆米花（一整桶，和蹦出来的三颗）。这七张没有用生图模型，是一个 Python 小脚本（numpy、scipy、Pillow）照着上面那些图的样子画的，所以没有提示词：

- **形状**：每件一条封闭的轮廓。毛线帽的下沿照着头的轮廓走；毛球和帽子分开画，才能自己晃。落笔之前让整张图的坐标慢慢飘一点、再轻轻抖一点，线就不会直得像尺子画的。
- **底色**：平涂，叠几块边缘分明、深一成左右的水彩印子，再加一层很淡的纸纹。
- **线**：黑蜡笔，1.15 个世界单位粗（爆米花小，0.7），边缘带颗粒；里面的罗纹、叶脉用同色系的深色，更细。
- **高光**：左上角两笔短短的白。
- **存盘**：先按每个世界单位 30 像素画，再缩到 10 像素，和别的图一样。定位点写在 `src/living/scene/wear.ts` 和 `src/living/scene/guest-props.ts`。
