/**
 * 表情 = 一组连续参数的目标值 + 可选全身手势 + 可选漫画标记。
 *
 * 12 个基础表情一一对应用户母版《flork mouth / expression logic》：
 * neutral / talking / yelling / confused / annoyed / skeptical / worried / smug /
 * crying / shocked / sleepy / laughing。逐帧方案中每个表情都要单独画、单独过渡；
 * 这里它们只是参数空间里的点，任意两点之间由弹簧自动插值，组合数不再爆炸。
 */

export type MarkId =
  | "question"
  | "exclaim"
  | "zzz"
  | "sweat"
  | "anger"
  | "sparkle"
  | "tears"
  | "laugh"
  | "talk"
  | "blush"
  | "music";

export const MARK_IDS: readonly MarkId[] = [
  "question",
  "exclaim",
  "zzz",
  "sweat",
  "anger",
  "sparkle",
  "tears",
  "laugh",
  "talk",
  "blush",
  "music",
];

/** 全身手势：手的局部目标（相对身体底边中点，面朝 +x，随面朝方向镜像）。 */
export type Gesture = "rest" | "chin" | "crossed" | "hips" | "up" | "clasp" | "explain" | "limp" | "shrug" | "cover";

export interface FaceTargets {
  eyeOpen: number;
  eyeCurve: number;
  eyeSlant: number;
  eyeSize: number;
  lid: number;
  lidSlant: number;
  mouthOpen: number;
  mouthWide: number;
  smile: number;
}

export interface Expression {
  id: ExpressionId;
  label: string;
  face: FaceTargets;
  /** 姿态偏置（局部：lean/headTilt 的 + 方向是吻部一侧）。 */
  posture?: { squash?: number; lean?: number; headTilt?: number };
  gesture?: Gesture;
  /** 嘴部开合抖动幅度（说话、大笑）。 */
  talk?: number;
  /** 视线偏置（局部）。 */
  gaze?: { x: number; y: number };
  marks?: Partial<Record<MarkId, number>>;
  /** 手指张开（惊讶）。 */
  spread?: number;
}

const FACE: FaceTargets = {
  eyeOpen: 1,
  eyeCurve: 0,
  eyeSlant: 0,
  eyeSize: 1,
  lid: 0,
  lidSlant: 0,
  mouthOpen: 0,
  mouthWide: 0,
  smile: 0,
};

const face = (overrides: Partial<FaceTargets>): FaceTargets => ({ ...FACE, ...overrides });

const DEFINITIONS = {
  neutral: { label: "平静", face: face({}) },
  talking: {
    label: "说话",
    face: face({ mouthOpen: 0.55, mouthWide: 0.15 }),
    gesture: "explain",
    talk: 0.4,
    marks: { talk: 0.7 },
  },
  yelling: {
    label: "大喊",
    face: face({ mouthOpen: 1.05, mouthWide: 1, eyeSize: 1.1 }),
    posture: { headTilt: -0.12, squash: -0.05 },
    gesture: "up",
    talk: 0.12,
    spread: 1,
    marks: { talk: 1 },
  },
  confused: {
    label: "困惑",
    face: face({ mouthOpen: 0.22, mouthWide: 0, smile: -0.3 }),
    posture: { headTilt: 0.08 },
    gesture: "chin",
    gaze: { x: 0.3, y: -0.6 },
    marks: { question: 1 },
  },
  annoyed: {
    label: "恼火",
    face: face({ eyeOpen: 0.2, eyeSlant: 0.42, mouthOpen: 0.16, smile: -0.8 }),
    posture: { squash: 0.03 },
    gesture: "crossed",
    marks: { anger: 1 },
  },
  skeptical: {
    label: "斜眼",
    face: face({ lid: 1, lidSlant: -0.08, smile: -0.25 }),
    gaze: { x: -0.85, y: 0.1 },
    posture: { headTilt: -0.04 },
  },
  worried: {
    label: "担心",
    face: face({ eyeSize: 0.78, lid: 0.55, lidSlant: -0.42, mouthOpen: 0.28, smile: -0.5 }),
    posture: { squash: 0.04 },
    gesture: "clasp",
    marks: { sweat: 1 },
  },
  smug: {
    label: "得意",
    face: face({ eyeOpen: 0.1, eyeCurve: 0.25, smile: 0.9 }),
    posture: { headTilt: -0.1, lean: -0.04 },
    gesture: "hips",
    marks: { sparkle: 1 },
  },
  crying: {
    label: "大哭",
    face: face({ eyeOpen: 0, eyeCurve: -0.7, mouthOpen: 0.75, mouthWide: 0.45, smile: -1 }),
    posture: { squash: 0.06, headTilt: -0.08 },
    gesture: "limp",
    talk: 0.18,
    marks: { tears: 1 },
  },
  shocked: {
    label: "震惊",
    face: face({ eyeSize: 1.35, mouthOpen: 0.95, mouthWide: 0.65 }),
    posture: { squash: -0.08 },
    gesture: "shrug",
    spread: 1.3,
    marks: { exclaim: 1 },
  },
  sleepy: {
    label: "困倦",
    face: face({ eyeOpen: 0.06, eyeCurve: -0.1, smile: -0.1 }),
    posture: { squash: 0.06, lean: 0.07, headTilt: 0.14 },
    marks: { zzz: 1 },
  },
  laughing: {
    label: "大笑",
    face: face({ eyeOpen: 0, eyeCurve: 1.5, eyeSlant: Math.PI / 2, mouthOpen: 0.85, mouthWide: 0.7, smile: 0.9 }),
    posture: { headTilt: -0.1 },
    gesture: "up",
    talk: 0.22,
    marks: { laugh: 1 },
  },
  // ---- 母版之外的日常表情 ----
  happy: {
    label: "开心",
    face: face({ eyeOpen: 0, eyeCurve: 1.2, smile: 0.75 }),
    marks: { blush: 1 },
  },
  focus: {
    label: "专注",
    face: face({ lid: 0.65, lidSlant: 0.12, smile: -0.1 }),
    posture: { lean: 0.06, headTilt: 0.05 },
  },
  curious: {
    label: "好奇",
    face: face({ eyeSize: 1.15, mouthOpen: 0.12 }),
    posture: { lean: 0.05, headTilt: 0.1 },
  },
  whistle: {
    label: "吹口哨",
    face: face({ eyeOpen: 0.15, eyeCurve: 0.5, mouthOpen: 0.2, mouthWide: 0, smile: 0.2 }),
    posture: { headTilt: -0.12, lean: -0.05 },
    marks: { music: 1 },
  },
  dizzy: {
    label: "晕乎",
    face: face({ eyeOpen: 0.25, eyeCurve: -0.4, eyeSlant: 0.25, mouthOpen: 0.3, smile: -0.4 }),
    posture: { squash: 0.05 },
    marks: { sweat: 0.8 },
  },
  weary: {
    // 社畜脸：眼皮耷拉、眼神放空、嘴抿成一条往下的线，肩膀塌着、头往前垂。不哭不闹，就是累。
    label: "社畜脸",
    face: face({ eyeSize: 0.92, lid: 0.72, lidSlant: -0.1, mouthWide: 0.12, smile: -0.32 }),
    posture: { squash: 0.07, lean: 0.05, headTilt: 0.1 },
  },
  queasy: {
    label: "晕得想吐",
    face: face({ eyeOpen: 0, eyeCurve: 1.35, eyeSlant: Math.PI / 2, smile: -1, mouthWide: 0.65 }),
    posture: { squash: 0.08, lean: 0.15, headTilt: 0.12 },
    marks: { sweat: 1 },
  },
} satisfies Record<string, Omit<Expression, "id">>;

export type ExpressionId = keyof typeof DEFINITIONS;

export const EXPRESSIONS: Record<ExpressionId, Expression> = Object.fromEntries(
  Object.entries(DEFINITIONS).map(([id, def]) => [id, { id, ...def }]),
) as Record<ExpressionId, Expression>;

/** 母版表情逻辑图里的 12 个基础表情（按图中顺序）。 */
export const SHEET_EXPRESSIONS: readonly ExpressionId[] = [
  "neutral",
  "talking",
  "yelling",
  "confused",
  "annoyed",
  "skeptical",
  "worried",
  "smug",
  "crying",
  "shocked",
  "sleepy",
  "laughing",
];

/** 手势的局部手目标（面朝 +x）；`null` 表示该手保持休息位。 */
export const GESTURES: Record<Gesture, { L: { x: number; y: number } | null; R: { x: number; y: number } | null }> = {
  rest: { L: null, R: null },
  // 右肩紧贴嘴尖下方：手放在嘴尖前一点，胳膊肘折到底、垂在身前。
  chin: { L: null, R: { x: 35, y: -55 } },
  // 两肩相距 52、臂长 34/32：交叉点只能在胸前，手才真的越过中线；再往前伸手臂就绷直了。
  crossed: { L: { x: 4, y: -36.5 }, R: { x: 0, y: -33 } },
  hips: { L: { x: -27.5, y: -21 }, R: { x: 29.5, y: -20 } },
  up: { L: { x: -41, y: -75 }, R: { x: 43, y: -73 } },
  // 双手能会合的最低处约在肩线下 18：两手在胸前合拢。
  clasp: { L: { x: -2, y: -31 }, R: { x: 4, y: -31 } },
  explain: { L: null, R: { x: 52, y: -50 } },
  limp: { L: { x: -31, y: -15 }, R: { x: 32.5, y: -16 } },
  shrug: { L: { x: -46, y: -52 }, R: { x: 48, y: -50 } },
  cover: { L: { x: 6, y: -58 }, R: { x: 24, y: -60 } },
};
