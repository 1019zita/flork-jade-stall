/**
 * 测试用“录制画布”：实现合成器用到的 CanvasRenderingContext2D 子集，不画像素，
 * 而是把每一次落笔（fill / stroke / clip / drawImage / fillRect / fillText …）连同当时的样式，
 * 按当前变换矩阵换算成**设备像素坐标**记下来。
 *
 * 一帧的录像 = 一个结构键（操作序列、颜色、文字、贴图……）+ 一串数（坐标、线宽、透明度）。
 * 两帧录像结构相同、每个数都差不到 ε，屏幕上就看不出区别——用来验证“跳过的帧和 60 fps 画出来的一样”。
 */

type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** 透明度变化 1 相当于多少像素（与画面签名的 AMOUNT_PX 同量级）。 */
const ALPHA_PX = 24;

/** 颜色串里的最大 alpha（没有 alpha 的颜色算 1）。 */
function colorAlpha(color: string): number {
  let a = -1;
  for (const m of color.matchAll(/rgba\(([^)]*)\)/g)) {
    const parts = m[1].split(",");
    a = Math.max(a, parts.length >= 4 ? Number(parts[3]) : 1);
  }
  return a < 0 ? 1 : a;
}

/** rgba()/rgb() 颜色：分量进数值（变 3% 左右才算变了 0.75 像素），其余部分进结构键。 */
function splitColor(color: string, nums: number[]): string {
  return color.replace(/rgba?\(([^)]*)\)/g, (_all, body: string) => {
    const parts = body.split(",").map((v) => Number(v.trim()));
    parts.forEach((v, i) => nums.push(i < 3 ? (v / 255) * ALPHA_PX : v * ALPHA_PX));
    return `rgba(${parts.length})`;
  });
}

function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2];
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

class RecordingGradient {
  readonly stops: string[] = [];
  constructor(
    readonly kind: string,
    readonly params: number[],
  ) {}
  addColorStop(offset: number, color: string): void {
    this.stops.push(`${offset.toFixed(3)}:${color}`);
  }
}

interface State {
  m: Matrix;
  globalAlpha: number;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
  font: string;
  textAlign: string;
  textBaseline: string;
  globalCompositeOperation: string;
  imageSmoothingEnabled: boolean;
  dash: string;
  clipM: Matrix | null;
}

export interface OpRecord {
  key: string;
  nums: number[];
  /** 这一笔的实际不透明度（globalAlpha × 颜色 alpha）。 */
  alpha: number;
}

export interface FrameRecord {
  key: string;
  ops: OpRecord[];
}

export class RecordingContext {
  globalAlpha = 1;
  fillStyle: unknown = "#000";
  strokeStyle: unknown = "#000";
  lineWidth = 1;
  lineCap = "butt";
  lineJoin = "miter";
  font = "10px sans-serif";
  textAlign = "start";
  textBaseline = "alphabetic";
  globalCompositeOperation = "source-over";
  imageSmoothingEnabled = true;

  private m: Matrix = [...IDENTITY];
  /** 当前裁剪路径建立时的变换（没有裁剪为 null）。 */
  private clipM: Matrix | null = null;
  private dash = "";
  private readonly stack: State[] = [];
  private path: number[] = [];
  private pathOps: string[] = [];
  private ops: OpRecord[] = [];

  constructor(readonly canvas: RecordingCanvas) {}

  /** 取出这一帧的录像并清空。 */
  take(): FrameRecord {
    const rec = { key: this.ops.map((o) => o.key).join(";"), ops: this.ops };
    this.ops = [];
    return rec;
  }

  // --- 状态 --------------------------------------------------------------
  save(): void {
    this.stack.push({
      m: [...this.m],
      globalAlpha: this.globalAlpha,
      fillStyle: this.fillStyle,
      strokeStyle: this.strokeStyle,
      lineWidth: this.lineWidth,
      lineCap: this.lineCap,
      lineJoin: this.lineJoin,
      font: this.font,
      textAlign: this.textAlign,
      textBaseline: this.textBaseline,
      globalCompositeOperation: this.globalCompositeOperation,
      imageSmoothingEnabled: this.imageSmoothingEnabled,
      dash: this.dash,
      clipM: this.clipM,
    });
  }

  restore(): void {
    const s = this.stack.pop();
    if (!s) return;
    this.m = s.m;
    this.globalAlpha = s.globalAlpha;
    this.fillStyle = s.fillStyle;
    this.strokeStyle = s.strokeStyle;
    this.lineWidth = s.lineWidth;
    this.lineCap = s.lineCap;
    this.lineJoin = s.lineJoin;
    this.font = s.font;
    this.textAlign = s.textAlign;
    this.textBaseline = s.textBaseline;
    this.globalCompositeOperation = s.globalCompositeOperation;
    this.imageSmoothingEnabled = s.imageSmoothingEnabled;
    this.dash = s.dash;
    this.clipM = s.clipM;
  }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.m = [a, b, c, d, e, f];
  }

  resetTransform(): void {
    this.m = [...IDENTITY];
  }

  transform(a: number, b: number, c: number, d: number, e: number, f: number): void {
    this.m = multiply(this.m, [a, b, c, d, e, f]);
  }

  translate(x: number, y: number): void {
    this.m = multiply(this.m, [1, 0, 0, 1, x, y]);
  }

  rotate(a: number): void {
    const c = Math.cos(a);
    const s = Math.sin(a);
    this.m = multiply(this.m, [c, s, -s, c, 0, 0]);
  }

  scale(x: number, y: number): void {
    this.m = multiply(this.m, [x, 0, 0, y, 0, 0]);
  }

  setLineDash(segments: number[]): void {
    this.dash = segments.join(",");
  }

  // --- 路径 --------------------------------------------------------------
  beginPath(): void {
    this.path = [];
    this.pathOps = [];
  }

  closePath(): void {
    this.pathOps.push("z");
  }

  moveTo(x: number, y: number): void {
    this.pathOps.push("M");
    this.addPoint(x, y);
  }

  lineTo(x: number, y: number): void {
    this.pathOps.push("L");
    this.addPoint(x, y);
  }

  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void {
    this.pathOps.push("Q");
    this.addPoint(cx, cy);
    this.addPoint(x, y);
  }

  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void {
    this.pathOps.push("C");
    this.addPoint(c1x, c1y);
    this.addPoint(c2x, c2y);
    this.addPoint(x, y);
  }

  arc(x: number, y: number, r: number, a0: number, a1: number): void {
    this.ellipse(x, y, r, r, 0, a0, a1);
  }

  ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number): void {
    this.pathOps.push("E");
    // 弧上 5 个点（含起止）：位置、半径、转角、张角的变化都反映在这些点上。
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    for (let i = 0; i <= 4; i += 1) {
      const t = a0 + ((a1 - a0) * i) / 4;
      const px = Math.cos(t) * rx;
      const py = Math.sin(t) * ry;
      this.addPoint(x + px * c - py * s, y + px * s + py * c);
    }
  }

  rect(x: number, y: number, w: number, h: number): void {
    this.pathOps.push("R");
    this.addQuad(x, y, w, h);
  }

  roundRect(x: number, y: number, w: number, h: number): void {
    this.rect(x, y, w, h);
  }

  // --- 落笔 --------------------------------------------------------------
  fill(): void {
    this.paint("fill", this.fillStyle);
  }

  stroke(): void {
    this.paint("stroke", this.strokeStyle, true);
  }

  clip(): void {
    this.paint(`clip${this.clipM ? "*" : ""}`, null);
    this.clipM = [...this.m];
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    this.beginPath();
    this.rect(x, y, w, h);
    this.paint("fillRect", this.fillStyle);
  }

  strokeRect(x: number, y: number, w: number, h: number): void {
    this.beginPath();
    this.rect(x, y, w, h);
    this.paint("strokeRect", this.strokeStyle, true);
  }

  clearRect(x: number, y: number, w: number, h: number): void {
    this.beginPath();
    this.rect(x, y, w, h);
    this.paint("clear", null);
  }

  fillText(text: string, x: number, y: number): void {
    this.beginPath();
    this.addPoint(x, y);
    this.addPoint(x + 10, y);
    this.paint(`text(${text}|${this.font}|${this.textAlign}|${this.textBaseline})`, this.fillStyle);
  }

  measureText(text: string): { width: number } {
    const size = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? 10);
    return { width: text.length * size * 0.55 };
  }

  drawImage(image: { width: number; height: number; tag?: string }, ...args: number[]): void {
    let dx: number;
    let dy: number;
    let dw: number;
    let dh: number;
    if (args.length === 2) [dx, dy, dw, dh] = [args[0], args[1], image.width, image.height];
    else if (args.length === 4) [dx, dy, dw, dh] = args as [number, number, number, number];
    else [dx, dy, dw, dh] = args.slice(4) as [number, number, number, number];
    this.beginPath();
    this.addQuad(dx, dy, dw, dh);
    this.paint(`img(${image.tag ?? "canvas"})`, null);
  }

  createRadialGradient(...params: number[]): RecordingGradient {
    return new RecordingGradient("radial", params);
  }

  createLinearGradient(...params: number[]): RecordingGradient {
    return new RecordingGradient("linear", params);
  }

  putImageData(): void {}

  getImageData(_x: number, _y: number, w: number, h: number): { data: Uint8ClampedArray } {
    return { data: new Uint8ClampedArray(Math.max(0, w * h * 4)) };
  }

  // --- 内部 --------------------------------------------------------------
  /**
   * 记一个点。有裁剪时记它在裁剪坐标系里的位置（换算成像素）：看得见的部分随裁剪形状一起动，
   * 而裁剪形状本身已按设备像素记下——两者都不超过 ε，画面上就看不出区别（仿射位移在凸区域上的最大值在顶点上）。
   */
  private addPoint(x: number, y: number): void {
    const m = this.clipM ? multiply(invert(this.clipM), this.m) : this.m;
    const u = this.clipM ? Math.sqrt(Math.abs(this.clipM[0] * this.clipM[3] - this.clipM[1] * this.clipM[2])) : 1;
    this.path.push((m[0] * x + m[2] * y + m[4]) * u, (m[1] * x + m[3] * y + m[5]) * u);
  }

  private addQuad(x: number, y: number, w: number, h: number): void {
    this.addPoint(x, y);
    this.addPoint(x + w, y);
    this.addPoint(x + w, y + h);
    this.addPoint(x, y + h);
  }

  /** 当前变换的线性缩放（设备像素 / 用户单位）。 */
  private unit(): number {
    const m = this.m;
    return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  }

  private paint(op: string, style: unknown, stroked = false): void {
    const raw = style === null ? "" : style instanceof RecordingGradient ? style.stops.join(",") : String(style);
    const alpha = op === "clip" || op === "clip*" || op === "clear" ? 1 : this.globalAlpha * colorAlpha(raw);
    let styleKey = "";
    const colorNums: number[] = [];
    if (style instanceof RecordingGradient) {
      styleKey = `${style.kind}[${style.stops.map((stop) => splitColor(stop, colorNums)).join(",")}]`;
      // 渐变坐标在落笔时的用户空间里：按当前变换换算。
      const p = style.params;
      const u = this.unit();
      if (style.kind === "radial") {
        this.addPoint(p[0], p[1]);
        this.addPoint(p[3], p[4]);
        this.path.push(p[2] * u, p[5] * u);
      } else {
        this.addPoint(p[0], p[1]);
        this.addPoint(p[2], p[3]);
      }
    } else if (style !== null) {
      styleKey = splitColor(String(style), colorNums);
    }
    const nums: number[] = [...this.path, ...colorNums, this.globalAlpha * ALPHA_PX];
    if (stroked) nums.push(this.lineWidth * this.unit());
    this.ops.push({
      key: `${op}:${this.pathOps.join("")}:${styleKey}:${this.globalCompositeOperation}:${stroked ? `${this.lineCap}/${this.lineJoin}/${this.dash}` : ""}`,
      nums,
      alpha,
    });
  }
}

export class RecordingCanvas {
  width = 300;
  height = 150;
  readonly style: Record<string, string> = {};
  readonly context = new RecordingContext(this);
  tag?: string;

  getContext(): RecordingContext {
    return this.context;
  }
}

function opDistance(a: OpRecord, b: OpRecord): number {
  if (a.nums.length !== b.nums.length) return Math.max(a.alpha, b.alpha) * ALPHA_PX;
  let m = 0;
  for (let i = 0; i < a.nums.length; i += 1) m = Math.max(m, Math.abs(a.nums[i] - b.nums[i]));
  return m;
}

/**
 * 按结构对齐两帧（最长公共子序列），返回每对匹配笔画的最大数值差，以及多出/少了的笔画各按“它的不透明度 × 24 像素”计：
 * 一笔以 3% 的不透明度出现或消失，相当于 0.7 像素的变化——与画面签名对透明度的换算一致。
 */
function align(a: FrameRecord, b: FrameRecord): { distance: number; where: string } {
  if (a.key === b.key) {
    let best = { distance: 0, where: "" };
    a.ops.forEach((op, i) => {
      const d = opDistance(op, b.ops[i]);
      if (d > best.distance) best = { distance: d, where: `op ${i}: ${op.key}` };
    });
    return best;
  }
  const n = a.ops.length;
  const m = b.ops.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) L[i][j] = a.ops[i].key === b.ops[j].key ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  let best = { distance: 0, where: "" };
  const note = (d: number, where: string): void => {
    if (d > best.distance) best = { distance: d, where };
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a.ops[i].key === b.ops[j].key) {
      note(opDistance(a.ops[i], b.ops[j]), `op ${i}: ${a.ops[i].key}`);
      i += 1;
      j += 1;
    } else if (j >= m || (i < n && L[i + 1][j] >= L[i][j + 1])) {
      note(a.ops[i].alpha * ALPHA_PX, `only in first, op ${i} (alpha ${a.ops[i].alpha.toFixed(3)}): ${a.ops[i].key}`);
      i += 1;
    } else {
      note(b.ops[j].alpha * ALPHA_PX, `only in second, op ${j} (alpha ${b.ops[j].alpha.toFixed(3)}): ${b.ops[j].key}`);
      j += 1;
    }
  }
  return best;
}

/** 两帧录像在屏幕上的差（像素当量）。 */
export function recordDistance(a: FrameRecord, b: FrameRecord): number {
  return align(a, b).distance;
}

/** 差得最多的是哪一笔（定位签名漏掉了什么）。 */
export function explainDistance(a: FrameRecord, b: FrameRecord): string {
  const r = align(a, b);
  return `diff ${r.distance.toFixed(3)} at ${r.where}`;
}
