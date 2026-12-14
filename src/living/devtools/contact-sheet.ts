/**
 * 开发用接触印样（contact sheet）：按动作进程在指定镜头下抓帧，拼成一张网格图叠在页面上。
 * 一次截图就能看完一整条工序，比逐帧截图快一个数量级；只在开发构建里挂到 `__living.sheet`。
 *
 * 用法（控制台）：
 *   const a = __living; a.sheet.clear();
 *   a.brain.perform("jadeCut"); a.advance(5); a.sheet.snap("拿切割机", 150, 150, 5);
 *   a.sheet.show();   // 再次调用 show() 或 hide() 关闭
 */
export interface SheetHost {
  /** 主画布（渲染完立刻读取）。 */
  canvas(): HTMLCanvasElement;
  /** 把镜头对准世界点并立刻渲染一帧。 */
  renderFocused(cx: number, cy: number, scale: number): void;
}

const TILE_W = 300;
const TILE_H = 225;

export class ContactSheet {
  private tiles: Array<{ label: string; image: HTMLCanvasElement }> = [];
  private overlay: HTMLCanvasElement | null = null;

  constructor(private readonly host: SheetHost) {}

  clear(): void {
    this.tiles = [];
    this.hide();
  }

  /** 以 (cx, cy) 为中心、`scale` 倍放大抓一帧。 */
  snap(label: string, cx: number, cy: number, scale: number): number {
    this.host.renderFocused(cx, cy, scale);
    const src = this.host.canvas();
    const image = document.createElement("canvas");
    image.width = TILE_W;
    image.height = TILE_H;
    const g = image.getContext("2d");
    if (!g) return this.tiles.length;
    // 取画布中心、与格子同宽高比的区域。
    const aspect = TILE_W / TILE_H;
    let sw = src.width;
    let sh = sw / aspect;
    if (sh > src.height) {
      sh = src.height;
      sw = sh * aspect;
    }
    g.fillStyle = "#eef1f4";
    g.fillRect(0, 0, TILE_W, TILE_H);
    g.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, TILE_W, TILE_H);
    this.tiles.push({ label, image });
    return this.tiles.length;
  }

  /** 叠加显示第 `from` 张起的 `count` 张，`columns` 列（列数少则每格更大，便于看细节）。 */
  show(columns = 4, from = 0, count = Number.POSITIVE_INFINITY): void {
    this.hide();
    const tiles = this.tiles.slice(from, from + count);
    const rows = Math.max(1, Math.ceil(tiles.length / columns));
    const c = document.createElement("canvas");
    c.width = columns * TILE_W;
    c.height = rows * TILE_H;
    const g = c.getContext("2d");
    if (!g) return;
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, c.width, c.height);
    tiles.forEach((tile, k) => {
      const i = from + k;
      const x = (k % columns) * TILE_W;
      const y = Math.floor(k / columns) * TILE_H;
      g.drawImage(tile.image, x, y);
      g.strokeStyle = "#9aa3ad";
      g.strokeRect(x + 0.5, y + 0.5, TILE_W - 1, TILE_H - 1);
      g.font = "bold 15px sans-serif";
      g.fillStyle = "rgba(255,255,255,0.85)";
      g.fillRect(x + 4, y + 4, g.measureText(`${i + 1}. ${tile.label}`).width + 10, 22);
      g.fillStyle = "#1d2430";
      g.fillText(`${i + 1}. ${tile.label}`, x + 9, y + 20);
    });
    Object.assign(c.style, {
      position: "fixed",
      left: "0",
      top: "0",
      width: "100vw",
      height: "auto",
      maxHeight: "100vh",
      objectFit: "contain",
      zIndex: "9999",
      background: "#ffffff",
    } satisfies Partial<CSSStyleDeclaration>);
    document.body.appendChild(c);
    this.overlay = c;
  }

  hide(): void {
    this.overlay?.remove();
    this.overlay = null;
  }
}
