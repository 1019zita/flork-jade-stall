/**
 * 玉料结果与加工配方目录。
 *
 * 13 个结果分支：10 个切石展示分支，加上高冰、紫罗兰春、黄加绿 3 个料源分支；结果 → 材料 → 配方一一对应。
 *
 * 逐帧做法里每个分支、每道工序都要一套图（中间坯多到画不完）；
 * 这里每个分支只是一组参数，原石、开窗、切面、半成品和成品都由同一块玉料现算出来。
 * `icy_slice` 按名称语义（高冰飘花薄片）实现。
 */
import type { MarkId, ExpressionId } from "../motion/expressions";

export type RGB = readonly [number, number, number];
export type Span = readonly [number, number];

export type Tier = "common" | "good" | "great" | "rare";
export type StoneShapeKind = "round_egg" | "flat_elongated" | "medium_block" | "angular_crest";
/** 切法决定切开后的几何：对半、薄片、开窗斜切、多面切。 */
export type CutType = "split" | "slice" | "bevel_window" | "multifacet";
export type VeinPattern = "full" | "flower" | "band" | "spots" | "core" | "none";

export type ResultId =
  | "imperial_round"
  | "icy_slice"
  | "split_pair"
  | "windowed_good"
  | "dud_plain"
  | "white_mist_jade"
  | "spring_floating_flower"
  | "deep_oldmine"
  | "multifacet_prism"
  | "cracked_mixed"
  | "icy_clear"
  | "violet_spring"
  | "two_tone";

export type BubbleSpriteKey = "bubbleGood" | "bubbleOops" | "bubbleWaiting" | "bubbleOpenedGreen" | "bubbleCutting";
export interface BubbleContent {
  sprite?: BubbleSpriteKey;
  text?: string;
}

export interface SkinSpec {
  /** 皮壳名称（灰皮、黄沙皮、乌砂皮……）。 */
  name: string;
  base: RGB;
  dark: RGB;
  light: RGB;
  /** 皮壳厚度（世界单位）：切面外圈那一圈皮。 */
  thickness: Span;
  /** 砂粒感 0–1。 */
  sand: number;
  /** 松花（皮上的绿色苔花，行话里的好兆头）。 */
  songhua: Span;
  /** 蟒带（皮上颜色较浅的带状纹，好兆头）。 */
  mangdai: Span;
  /** 皮裂（坏兆头）。 */
  cracks: Span;
}

export interface InteriorSpec {
  /** 玉肉底色。 */
  base: RGB;
  /** 主色（多数是绿）与其深色。 */
  vein: RGB;
  veinDark: RGB;
  pattern: VeinPattern;
  /** 主色覆盖率。 */
  coverage: Span;
  /** 种水：0 = 干涩不透，1 = 玻璃种。 */
  translucency: Span;
  /** 皮下雾层（白雾、黄雾）。厚度是相对半径。 */
  mist?: { color: RGB; thickness: Span };
  /** 第二种颜色：春彩的紫、黄加绿的黄。`half` 表示按左右分区（巧色）。 */
  accent?: { color: RGB; coverage: Span; half?: boolean };
  cracks: Span;
  /** 癣（黑色杂质斑）。 */
  moss: Span;
  /** 颗粒感（干、粗的料更明显）。 */
  grain: number;
}

export interface ResultDef {
  id: ResultId;
  name: string;
  tier: Tier;
  /** 默认抽样权重（旧仓库建议值）。 */
  weight: number;
  shape: StoneShapeKind;
  skin: SkinSpec;
  interior: InteriorSpec;
  cut: CutType;
  reaction: { expression: ExpressionId; bubble: BubbleContent; mark?: MarkId };
  recipes: readonly RecipeId[];
}

// ---------------------------------------------------------------------------
// 皮壳预设
// ---------------------------------------------------------------------------

const SKIN = {
  graySand: { name: "灰皮", base: [150, 148, 140], dark: [104, 102, 97], light: [198, 196, 188], sand: 0.55 },
  yellowSand: { name: "黄沙皮", base: [186, 160, 116], dark: [138, 114, 80], light: [224, 206, 162], sand: 0.65 },
  blackSand: { name: "乌砂皮", base: [80, 76, 72], dark: [44, 42, 40], light: [124, 120, 114], sand: 0.45 },
  brown: { name: "水石皮", base: [142, 114, 86], dark: [98, 76, 56], light: [188, 162, 128], sand: 0.25 },
  whiteSand: { name: "白盐砂皮", base: [212, 208, 196], dark: [166, 162, 152], light: [238, 236, 228], sand: 0.7 },
} as const;

function skin(
  preset: keyof typeof SKIN,
  thickness: Span,
  clues: { songhua: Span; mangdai: Span; cracks: Span },
): SkinSpec {
  return { ...SKIN[preset], thickness, ...clues };
}

// ---------------------------------------------------------------------------
// 13 个切石结果分支
// ---------------------------------------------------------------------------

const GREEN = { vivid: [34, 150, 78] as RGB, deep: [16, 104, 52] as RGB };

export const RESULTS: Record<ResultId, ResultDef> = {
  imperial_round: {
    id: "imperial_round",
    name: "帝王绿精品明料",
    tier: "rare",
    weight: 10,
    shape: "round_egg",
    skin: skin("yellowSand", [2.4, 3.2], { songhua: [0.45, 0.75], mangdai: [0.2, 0.5], cracks: [0, 0.08] }),
    interior: {
      base: [44, 160, 86], vein: [22, 132, 64], veinDark: [10, 88, 40], pattern: "full",
      coverage: [0.8, 0.95], translucency: [0.72, 0.9], cracks: [0, 0.04], moss: [0, 0.04], grain: 0.05,
    },
    cut: "split",
    reaction: { expression: "laughing", bubble: { text: "IMPERIAL!!" }, mark: "sparkle" },
    recipes: ["rcp_cabochon_imperial", "rcp_ring_inlaid", "rcp_pendant_plaque", "rcp_pendant_leaf", "rcp_showpiece_imperial_prism"],
  },
  icy_slice: {
    id: "icy_slice",
    name: "高冰飘花薄切片",
    tier: "great",
    weight: 14,
    shape: "flat_elongated",
    skin: skin("brown", [1.0, 1.6], { songhua: [0.1, 0.3], mangdai: [0.35, 0.65], cracks: [0, 0.1] }),
    interior: {
      base: [226, 240, 236], vein: GREEN.vivid, veinDark: [18, 96, 56], pattern: "flower",
      coverage: [0.14, 0.24], translucency: [0.86, 1], cracks: [0, 0.05], moss: [0, 0.03], grain: 0.02,
    },
    cut: "slice",
    reaction: { expression: "smug", bubble: { text: "nice cut~" }, mark: "sparkle" },
    recipes: ["rcp_pendant_waterdrop", "rcp_pendant_plaque", "rcp_bangle_light_flat"],
  },
  split_pair: {
    id: "split_pair",
    name: "对半满绿双切块",
    tier: "great",
    weight: 14,
    shape: "medium_block",
    skin: skin("graySand", [1.8, 2.6], { songhua: [0.4, 0.7], mangdai: [0.15, 0.4], cracks: [0, 0.1] }),
    interior: {
      base: [84, 180, 110], vein: [30, 142, 70], veinDark: [14, 100, 48], pattern: "core",
      coverage: [0.62, 0.8], translucency: [0.5, 0.68], cracks: [0, 0.05], moss: [0, 0.06], grain: 0.08,
    },
    cut: "split",
    reaction: { expression: "laughing", bubble: { sprite: "bubbleOpenedGreen" } },
    recipes: ["rcp_cabochon_imperial", "rcp_pendant_plaque", "rcp_pendant_leaf", "rcp_bead_bracelet"],
  },
  windowed_good: {
    id: "windowed_good",
    name: "开窗见绿俏色石",
    tier: "good",
    weight: 16,
    shape: "angular_crest",
    skin: skin("graySand", [2.2, 3.0], { songhua: [0.3, 0.55], mangdai: [0.2, 0.45], cracks: [0.05, 0.2] }),
    interior: {
      base: [204, 214, 200], vein: [38, 150, 80], veinDark: [16, 104, 52], pattern: "band",
      coverage: [0.26, 0.4], translucency: [0.38, 0.56], cracks: [0.02, 0.1], moss: [0.02, 0.1], grain: 0.2,
    },
    cut: "bevel_window",
    reaction: { expression: "talking", bubble: { sprite: "bubbleGood" } },
    recipes: ["rcp_pendant_plaque", "rcp_cabochon_imperial", "rcp_pendant_leaf"],
  },
  dud_plain: {
    id: "dud_plain",
    name: "白灰普通废石料",
    tier: "common",
    weight: 12,
    shape: "angular_crest",
    // 也会有几块“看着像有戏”的松花：赌石的戏剧性就在这里。
    skin: skin("whiteSand", [2.0, 3.0], { songhua: [0, 0.3], mangdai: [0, 0.25], cracks: [0.1, 0.4] }),
    interior: {
      base: [196, 194, 186], vein: [178, 176, 168], veinDark: [150, 148, 140], pattern: "none",
      coverage: [0, 0], translucency: [0, 0.12], cracks: [0.05, 0.2], moss: [0, 0.08], grain: 0.85,
    },
    cut: "split",
    reaction: { expression: "crying", bubble: { text: "no luck…" }, mark: "tears" },
    recipes: ["rcp_dispose_dud_scrap"],
  },
  white_mist_jade: {
    id: "white_mist_jade",
    name: "白雾半透温润玉",
    tier: "good",
    weight: 12,
    shape: "round_egg",
    skin: skin("yellowSand", [1.8, 2.6], { songhua: [0.2, 0.45], mangdai: [0.1, 0.3], cracks: [0, 0.1] }),
    interior: {
      base: [232, 238, 228], vein: [64, 164, 94], veinDark: [26, 116, 60], pattern: "core",
      coverage: [0.32, 0.5], translucency: [0.45, 0.65], mist: { color: [250, 249, 242], thickness: [0.2, 0.32] },
      cracks: [0, 0.05], moss: [0, 0.04], grain: 0.1,
    },
    cut: "split",
    reaction: { expression: "focus", bubble: { text: "hmm… nice" } },
    recipes: ["rcp_carving_cabbage", "rcp_display_stand_disc", "rcp_pendant_waterdrop", "rcp_pendant_safety_buckle", "rcp_carving_pixiu"],
  },
  spring_floating_flower: {
    id: "spring_floating_flower",
    name: "春彩飘花方料",
    tier: "great",
    weight: 10,
    shape: "flat_elongated",
    skin: skin("whiteSand", [1.4, 2.2], { songhua: [0.2, 0.45], mangdai: [0.2, 0.45], cracks: [0, 0.1] }),
    interior: {
      base: [218, 234, 220], vein: [120, 196, 146], veinDark: [70, 156, 104], pattern: "flower",
      coverage: [0.22, 0.34], translucency: [0.5, 0.7], accent: { color: [192, 166, 226], coverage: [0.16, 0.3] },
      cracks: [0, 0.05], moss: [0, 0.03], grain: 0.06,
    },
    cut: "multifacet",
    reaction: { expression: "happy", bubble: { text: "WOW!!" }, mark: "sparkle" },
    recipes: ["rcp_pendant_safety_buckle", "rcp_pendant_bean", "rcp_carving_pixiu"],
  },
  deep_oldmine: {
    id: "deep_oldmine",
    name: "深色老坑浓绿料",
    tier: "rare",
    weight: 8,
    shape: "angular_crest",
    skin: skin("blackSand", [2.4, 3.4], { songhua: [0.35, 0.6], mangdai: [0.3, 0.6], cracks: [0, 0.1] }),
    interior: {
      base: [18, 98, 56], vein: [10, 76, 42], veinDark: [4, 48, 26], pattern: "full",
      coverage: [0.85, 1], translucency: [0.34, 0.52], cracks: [0, 0.05], moss: [0, 0.06], grain: 0.06,
    },
    cut: "split",
    reaction: { expression: "smug", bubble: { sprite: "bubbleOpenedGreen" } },
    recipes: ["rcp_bangle_deep_round", "rcp_pendant_leaf", "rcp_pendant_plaque", "rcp_bead_bracelet"],
  },
  multifacet_prism: {
    id: "multifacet_prism",
    name: "多面几何棱晶料",
    tier: "rare",
    weight: 8,
    shape: "medium_block",
    skin: skin("graySand", [1.8, 2.6], { songhua: [0.35, 0.6], mangdai: [0.2, 0.45], cracks: [0, 0.1] }),
    interior: {
      base: [62, 182, 104], vein: [24, 152, 74], veinDark: [10, 108, 50], pattern: "full",
      coverage: [0.7, 0.9], translucency: [0.7, 0.86], cracks: [0, 0.04], moss: [0, 0.03], grain: 0.04,
    },
    cut: "multifacet",
    reaction: { expression: "shocked", bubble: { text: "WOW!!" }, mark: "exclaim" },
    recipes: ["rcp_showpiece_imperial_prism", "rcp_pendant_plaque", "rcp_cabochon_imperial"],
  },
  cracked_mixed: {
    id: "cracked_mixed",
    name: "裂纹杂色瑕疵料",
    tier: "common",
    weight: 16,
    shape: "angular_crest",
    // 皮上的松花同样“很像有戏”，切开才见裂与癣。
    skin: skin("blackSand", [2.0, 3.0], { songhua: [0.2, 0.45], mangdai: [0.05, 0.25], cracks: [0.4, 0.8] }),
    interior: {
      base: [150, 152, 140], vein: [92, 122, 82], veinDark: [60, 88, 56], pattern: "spots",
      coverage: [0.08, 0.18], translucency: [0.05, 0.2], cracks: [0.5, 0.85], moss: [0.35, 0.6], grain: 0.6,
    },
    cut: "split",
    reaction: { expression: "worried", bubble: { sprite: "bubbleOops" }, mark: "sweat" },
    recipes: ["rcp_salvage_cracked_mixed"],
  },
  icy_clear: {
    id: "icy_clear",
    name: "高冰玻璃种",
    tier: "rare",
    weight: 6,
    shape: "round_egg",
    skin: skin("brown", [0.9, 1.5], { songhua: [0.05, 0.2], mangdai: [0.4, 0.7], cracks: [0, 0.08] }),
    interior: {
      base: [234, 244, 246], vein: [150, 200, 214], veinDark: [100, 160, 180], pattern: "flower",
      coverage: [0.05, 0.14], translucency: [0.93, 1], cracks: [0, 0.03], moss: [0, 0.02], grain: 0.01,
    },
    cut: "slice",
    reaction: { expression: "shocked", bubble: { text: "glass!!" }, mark: "sparkle" },
    recipes: ["rcp_bangle_icy_clear", "rcp_pendant_waterdrop"],
  },
  violet_spring: {
    id: "violet_spring",
    name: "紫罗兰春料",
    tier: "great",
    weight: 6,
    shape: "medium_block",
    skin: skin("whiteSand", [1.6, 2.4], { songhua: [0.15, 0.35], mangdai: [0.2, 0.45], cracks: [0, 0.1] }),
    interior: {
      base: [216, 200, 234], vein: [168, 136, 210], veinDark: [124, 96, 176], pattern: "full",
      coverage: [0.4, 0.6], translucency: [0.45, 0.62], accent: { color: [140, 206, 156], coverage: [0.05, 0.14] },
      cracks: [0, 0.05], moss: [0, 0.03], grain: 0.06,
    },
    cut: "split",
    reaction: { expression: "happy", bubble: { text: "violet~!" }, mark: "sparkle" },
    recipes: ["rcp_round_beads_set", "rcp_pendant_safety_buckle"],
  },
  two_tone: {
    id: "two_tone",
    name: "黄加绿巧色料",
    tier: "great",
    weight: 5,
    shape: "round_egg",
    skin: skin("yellowSand", [1.8, 2.6], { songhua: [0.3, 0.55], mangdai: [0.2, 0.45], cracks: [0, 0.1] }),
    interior: {
      base: [128, 196, 128], vein: [40, 152, 74], veinDark: [18, 108, 52], pattern: "full",
      coverage: [0.6, 0.8], translucency: [0.45, 0.62], accent: { color: [230, 164, 72], coverage: [0.38, 0.5], half: true },
      cracks: [0, 0.05], moss: [0, 0.04], grain: 0.06,
    },
    cut: "split",
    reaction: { expression: "laughing", bubble: { text: "two-tone!!" }, mark: "sparkle" },
    recipes: ["rcp_bangle_two_tone"],
  },
};

export const RESULT_IDS = Object.keys(RESULTS) as ResultId[];

/** 精品等级（用于反应强弱与“涨/垮”判断）。 */
export const TIER_VALUE: Record<Tier, number> = { common: 0, good: 1, great: 2, rare: 3 };

// ---------------------------------------------------------------------------
// 工序与配方（J1 配方矩阵 + J4 闭环）
// ---------------------------------------------------------------------------

export type StageId =
  | "inspect_select"
  | "decrust"
  | "slice_slab"
  | "portion_small"
  | "mark_outline"
  | "core_bangle"
  | "contour_cut"
  | "round_cabochon"
  | "carve_rough"
  | "shape_rim"
  | "carve_detail"
  | "drill_hole"
  | "polish_coarse"
  | "polish_fine"
  | "wash_clean"
  | "string_cord"
  | "string_beads"
  | "inlay_setting"
  | "mount_stand"
  | "display_finish"
  | "salvage_sort"
  | "clean_stall";

export const STAGE_NAMES: Record<StageId, string> = {
  inspect_select: "选料审色",
  decrust: "去皮取净料",
  slice_slab: "切片取料",
  portion_small: "分取小料",
  mark_outline: "画线定形",
  core_bangle: "套筒掏芯",
  contour_cut: "轮廓切形",
  round_cabochon: "修圆定型",
  carve_rough: "粗雕出坯",
  shape_rim: "内外圈修形",
  carve_detail: "精雕纹路",
  drill_hole: "打孔",
  polish_coarse: "粗磨",
  polish_fine: "精磨抛光",
  wash_clean: "喷水清洗",
  string_cord: "穿绳配扣",
  string_beads: "穿串",
  inlay_setting: "镶嵌戒托",
  mount_stand: "装红木座",
  display_finish: "上托盘展示",
  salvage_sort: "敲解挑拣",
  clean_stall: "清扫台面",
};

export type ProductKind =
  | "bangle_round"
  | "bangle_flat"
  | "plaque"
  | "safety_buckle"
  | "waterdrop"
  | "leaf"
  | "bean"
  | "cabochon"
  | "ring"
  | "beads_set"
  | "bead_bracelet"
  | "pixiu"
  | "cabbage"
  | "display_disc"
  | "prism";

export type RecipeId =
  | "rcp_bangle_deep_round"
  | "rcp_bangle_light_flat"
  | "rcp_bangle_icy_clear"
  | "rcp_bangle_two_tone"
  | "rcp_pendant_plaque"
  | "rcp_pendant_safety_buckle"
  | "rcp_pendant_waterdrop"
  | "rcp_pendant_leaf"
  | "rcp_pendant_bean"
  | "rcp_cabochon_imperial"
  | "rcp_ring_inlaid"
  | "rcp_round_beads_set"
  | "rcp_bead_bracelet"
  | "rcp_carving_pixiu"
  | "rcp_carving_cabbage"
  | "rcp_display_stand_disc"
  | "rcp_showpiece_imperial_prism"
  | "rcp_dispose_dud_scrap"
  | "rcp_salvage_cracked_mixed";

export interface RecipeDef {
  id: RecipeId;
  name: string;
  category: "A" | "B" | "C" | "D" | "E";
  /** 成品；废料处置配方没有成品。 */
  product: ProductKind | null;
  stages: readonly StageId[];
  /** 精品配方：废石与裂料严禁进入（旧仓库红线）。 */
  premium: boolean;
  weight: number;
}

const BANGLE: StageId[] = ["inspect_select", "slice_slab", "mark_outline", "core_bangle", "shape_rim", "polish_coarse", "polish_fine", "wash_clean", "display_finish"];

export const RECIPES: Record<RecipeId, RecipeDef> = {
  rcp_bangle_deep_round: { id: "rcp_bangle_deep_round", name: "老坑浓绿圆条手镯", category: "A", product: "bangle_round", stages: BANGLE, premium: true, weight: 3 },
  rcp_bangle_light_flat: { id: "rcp_bangle_light_flat", name: "飘花扁条平安镯", category: "A", product: "bangle_flat", stages: BANGLE, premium: true, weight: 2 },
  rcp_bangle_icy_clear: { id: "rcp_bangle_icy_clear", name: "高冰飘花手镯", category: "A", product: "bangle_round", stages: BANGLE, premium: true, weight: 3 },
  rcp_bangle_two_tone: { id: "rcp_bangle_two_tone", name: "黄加绿巧色手镯", category: "A", product: "bangle_round", stages: BANGLE, premium: true, weight: 3 },
  rcp_pendant_plaque: {
    id: "rcp_pendant_plaque", name: "无事牌", category: "B", product: "plaque",
    stages: ["decrust", "slice_slab", "mark_outline", "contour_cut", "polish_coarse", "polish_fine", "drill_hole", "string_cord", "display_finish"], premium: true, weight: 2,
  },
  rcp_pendant_safety_buckle: {
    id: "rcp_pendant_safety_buckle", name: "平安扣", category: "B", product: "safety_buckle",
    stages: ["decrust", "mark_outline", "contour_cut", "drill_hole", "polish_fine", "string_cord", "display_finish"], premium: true, weight: 2,
  },
  rcp_pendant_waterdrop: {
    id: "rcp_pendant_waterdrop", name: "水滴吊坠", category: "B", product: "waterdrop",
    stages: ["decrust", "slice_slab", "mark_outline", "contour_cut", "polish_coarse", "polish_fine", "drill_hole", "string_cord", "display_finish"], premium: true, weight: 2,
  },
  rcp_pendant_leaf: {
    id: "rcp_pendant_leaf", name: "叶子吊坠", category: "B", product: "leaf",
    stages: ["decrust", "mark_outline", "contour_cut", "carve_detail", "drill_hole", "polish_fine", "string_cord", "display_finish"], premium: true, weight: 2,
  },
  rcp_pendant_bean: {
    id: "rcp_pendant_bean", name: "福豆吊坠", category: "B", product: "bean",
    stages: ["decrust", "mark_outline", "contour_cut", "carve_detail", "drill_hole", "polish_fine", "string_cord", "display_finish"], premium: true, weight: 2,
  },
  rcp_cabochon_imperial: {
    id: "rcp_cabochon_imperial", name: "满绿蛋面", category: "C", product: "cabochon",
    stages: ["decrust", "portion_small", "round_cabochon", "polish_coarse", "polish_fine", "display_finish"], premium: true, weight: 3,
  },
  rcp_ring_inlaid: {
    id: "rcp_ring_inlaid", name: "蛋面镶金戒指", category: "C", product: "ring",
    stages: ["decrust", "portion_small", "round_cabochon", "polish_fine", "inlay_setting", "display_finish"], premium: true, weight: 2,
  },
  rcp_round_beads_set: {
    id: "rcp_round_beads_set", name: "紫绿散珠套装", category: "C", product: "beads_set",
    stages: ["decrust", "portion_small", "round_cabochon", "drill_hole", "polish_fine", "display_finish"], premium: true, weight: 3,
  },
  rcp_bead_bracelet: {
    id: "rcp_bead_bracelet", name: "翠绿珠串手链", category: "C", product: "bead_bracelet",
    stages: ["decrust", "portion_small", "round_cabochon", "drill_hole", "polish_fine", "string_beads", "display_finish"], premium: true, weight: 2,
  },
  rcp_carving_pixiu: {
    id: "rcp_carving_pixiu", name: "貔貅印钮", category: "D", product: "pixiu",
    stages: ["decrust", "inspect_select", "mark_outline", "carve_rough", "carve_detail", "polish_fine", "wash_clean", "display_finish"], premium: true, weight: 2,
  },
  rcp_carving_cabbage: {
    id: "rcp_carving_cabbage", name: "白菜巧雕", category: "D", product: "cabbage",
    stages: ["decrust", "inspect_select", "mark_outline", "carve_rough", "carve_detail", "polish_fine", "wash_clean", "display_finish"], premium: true, weight: 3,
  },
  rcp_display_stand_disc: {
    id: "rcp_display_stand_disc", name: "玉璧摆件", category: "D", product: "display_disc",
    stages: ["decrust", "slice_slab", "mark_outline", "contour_cut", "drill_hole", "carve_detail", "polish_fine", "mount_stand", "display_finish"], premium: true, weight: 2,
  },
  rcp_showpiece_imperial_prism: {
    id: "rcp_showpiece_imperial_prism", name: "精抛棱面明料", category: "E", product: "prism",
    stages: ["decrust", "inspect_select", "polish_coarse", "polish_fine", "display_finish"], premium: true, weight: 2,
  },
  rcp_dispose_dud_scrap: {
    id: "rcp_dispose_dud_scrap", name: "废石清扫", category: "E", product: null,
    stages: ["clean_stall"], premium: false, weight: 1,
  },
  rcp_salvage_cracked_mixed: {
    id: "rcp_salvage_cracked_mixed", name: "裂料敲解挑拣", category: "E", product: null,
    stages: ["salvage_sort", "clean_stall"], premium: false, weight: 1,
  },
};

export const RECIPE_IDS = Object.keys(RECIPES) as RecipeId[];
