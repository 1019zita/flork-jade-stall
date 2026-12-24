import type { Vec2 } from "../core/math";
import type { MarkId } from "../motion/expressions";
import type { CharacterGeometry, HeadFrame } from "../rig/solve";

const HAND_FONT = '"Segoe Print", "Comic Sans MS", "Bradley Hand", cursive';

/**
 * 头部局部坐标（x 指向吻部、y 指向头的“下方”、原点为头部中心）→ 世界坐标。
 * `head.angle` 是吻部方向的世界角；镜像时“下方”向量需要乘以 mirror 才仍然朝下。
 */
function headPoint(head: HeadFrame, x: number, y: number): Vec2 {
  const ca = Math.cos(head.angle);
  const sa = Math.sin(head.angle);
  const s = head.scale;
  return {
    x: head.center.x + s * (x * ca - y * head.mirror * sa),
    y: head.center.y + s * (x * sa + y * head.mirror * ca),
  };
}

/**
 * 漫画标记：? ! zzz 汗滴 怒筋 闪光 泪 笑纹 声音线 腮红 音符。
 * 每个标记的强度是一个 0..1 的弹簧通道，所以它们会“弹出”和“淡出”，而不是逐帧出现/消失。
 */
export class MarksPainter {
  ink = "#17171a";

  paint(ctx: CanvasRenderingContext2D, geo: CharacterGeometry, marks: Readonly<Record<MarkId, number>>, time: number): void {
    const head = geo.head;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = this.ink;
    ctx.fillStyle = this.ink;
    const lw = geo.lineWidth;

    const glyph = (amount: number, text: string, x: number, y: number, size: number, rot = 0, p = headPoint(head, x, y)): void => {
      if (amount < 0.02) return;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(rot * head.mirror);
      const k = Math.max(0.001, amount);
      ctx.scale(k, k);
      ctx.globalAlpha = Math.min(1, amount * 1.4);
      ctx.font = `700 ${size * head.scale}px ${HAND_FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };

    const line = (amount: number, pts: Array<[number, number]>, width = lw * 0.85, color = this.ink): void => {
      if (amount < 0.02) return;
      ctx.save();
      ctx.globalAlpha = Math.min(1, amount * 1.5);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      pts.forEach(([x, y], i) => {
        const p = headPoint(head, x, y);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.restore();
    };

    // ? —— 困惑：吻部上方，轻轻摇摆。
    glyph(marks.question, "?", 30, -32, 15, Math.sin(time * 3) * 0.12);

    // ! —— 震惊：三个感叹号。
    if (marks.exclaim > 0.02) {
      for (let i = 0; i < 3; i += 1) {
        glyph(marks.exclaim, "!", 26 + i * 6, -30 - i * 1.5 + Math.sin(time * 18 + i) * 0.6, 13, 0.12 * i);
      }
    }

    // zzz —— 困倦：从头顶前方缓缓升起、变大、淡出。飘总是往上飘，不跟着头歪（趴着睡时头是斜着的）。
    if (marks.zzz > 0.02) {
      for (let i = 0; i < 3; i += 1) {
        const phase = (time * 0.45 + i / 3) % 1;
        const x = 18 + phase * 16;
        const y = -30 - phase * 22;
        const at = { x: head.center.x + head.scale * x * head.mirror, y: head.center.y + head.scale * y };
        glyph(marks.zzz * (1 - phase) * 1.4, "z", x, y, 7 + phase * 6, -0.2, at);
      }
    }

    // 汗滴 —— 担心/晕：后脑勺下侧外缘的水滴（与太阳穴怒筋槽位上下错开）。
    if (marks.sweat > 0.02) {
      const bob = Math.sin(time * 2.2) * 0.8;
      const p = headPoint(head, -37, bob);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(marks.sweat * head.scale, marks.sweat * head.scale);
      ctx.globalAlpha = Math.min(1, marks.sweat * 1.4);
      ctx.beginPath();
      ctx.moveTo(0, -4.2);
      ctx.bezierCurveTo(2.6, -0.8, 2.8, 2.6, 0, 2.8);
      ctx.bezierCurveTo(-2.8, 2.6, -2.6, -0.8, 0, -4.2);
      ctx.fillStyle = "#cfe9ff";
      ctx.fill();
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.restore();
    }

    // 怒筋 —— 恼火：太阳穴/后脑上侧外缘的“井”字青筋，跳动并避开头顶气泡。
    if (marks.anger > 0.02) {
      // 经典“💢”：四段背向中心的短弧，围成一个四角星形缺口。
      const pulse = 1 + Math.sin(time * 9) * 0.1;
      const k = marks.anger * pulse;
      const cx = -32;
      const cy = -11;
      for (let q = 0; q < 4; q += 1) {
        const dir = Math.PI / 4 + (q * Math.PI) / 2;
        const ox = cx + Math.cos(dir) * 4.2 * k;
        const oy = cy + Math.sin(dir) * 4.2 * k;
        const pts: Array<[number, number]> = [];
        for (let i = 0; i <= 6; i += 1) {
          const a = dir + Math.PI + (i / 6 - 0.5) * 1.9;
          pts.push([ox + Math.cos(a) * 2.6 * k, oy + Math.sin(a) * 2.6 * k]);
        }
        line(marks.anger, pts, lw * 0.8, "#d23c3c");
      }
    }

    // 闪光 —— 得意：两颗四角星。
    if (marks.sparkle > 0.02) {
      const twinkle = (k: number): number => 0.75 + 0.25 * Math.sin(time * 5 + k * 2);
      for (const [x, y, size, k] of [
        [36, -26, 4.2, 0],
        [42, -12, 2.8, 1],
      ] as const) {
        const s = size * marks.sparkle * twinkle(k);
        line(marks.sparkle, [
          [x, y - s],
          [x + s * 0.22, y - s * 0.22],
          [x + s, y],
          [x + s * 0.22, y + s * 0.22],
          [x, y + s],
          [x - s * 0.22, y + s * 0.22],
          [x - s, y],
          [x - s * 0.22, y - s * 0.22],
          [x, y - s],
        ], lw * 0.7);
      }
    }

    // 泪 —— 大哭：从眼睛流下的两道蓝线（流动的波纹）。
    if (marks.tears > 0.02) {
      for (const eye of geo.eyes) {
        const start = eye.points[1];
        ctx.save();
        ctx.globalAlpha = Math.min(1, marks.tears * 1.4);
        ctx.strokeStyle = "#3b8fe0";
        ctx.lineWidth = lw * 1.05;
        ctx.beginPath();
        const len = 22 * head.scale * marks.tears;
        for (let k = 0; k <= 10; k += 1) {
          const t = k / 10;
          const wave = Math.sin(t * 9 - time * 10) * 0.9 * head.scale;
          const x = start.x + wave;
          const y = start.y + t * len;
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // 笑纹 —— 大笑：头两侧的抖动短线。
    if (marks.laugh > 0.02) {
      const j = Math.sin(time * 22) * 1.2;
      line(marks.laugh, [[-34, -16 + j], [-30, -22 + j]]);
      line(marks.laugh, [[-36, -8 - j], [-31, -12 - j]]);
      line(marks.laugh, [[44, -20 - j], [40, -26 - j]]);
      line(marks.laugh, [[46, -12 + j], [41, -15 + j]]);
    }

    // 声音线 —— 说话/大喊：嘴前三道放射短线。
    if (marks.talk > 0.02) {
      const m = geo.head.mouth;
      const local = (x: number, y: number): [number, number] => [x, y];
      const mouthLocal = invHead(head, m);
      const jitter = Math.sin(time * 16) * 0.7;
      for (const [ang, len] of [
        [-0.45, 5],
        [0, 6],
        [0.45, 5],
      ] as const) {
        const sx = mouthLocal.x + 6 + Math.cos(ang) * 2;
        const sy = mouthLocal.y - 3 + Math.sin(ang) * 6;
        line(marks.talk, [local(sx + jitter, sy), local(sx + Math.cos(ang) * len * marks.talk + jitter, sy + Math.sin(ang) * len * marks.talk)]);
      }
    }

    // 腮红 —— 开心/被摸头：眼下的粉色椭圆。
    if (marks.blush > 0.02) {
      for (const eye of geo.eyes) {
        const c = eye.points[1];
        ctx.save();
        ctx.globalAlpha = Math.min(0.55, marks.blush * 0.55);
        ctx.fillStyle = "#ff8fa3";
        ctx.beginPath();
        ctx.ellipse(c.x - 1.5 * head.mirror * head.scale, c.y + 4.2 * head.scale, 3.6 * head.scale, 1.7 * head.scale, head.angle, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 音符 —— 吹口哨：从嘴边飘出。
    if (marks.music > 0.02) {
      const mouthLocal = invHead(head, geo.head.mouth);
      for (let i = 0; i < 2; i += 1) {
        const phase = (time * 0.6 + i * 0.5) % 1;
        glyph(
          marks.music * (1 - phase) * 1.3,
          i === 0 ? "♪" : "♫",
          mouthLocal.x + 8 + phase * 14,
          mouthLocal.y - 8 - phase * 24 + Math.sin(phase * 9) * 2,
          9,
          Math.sin(time * 4 + i) * 0.2,
        );
      }
    }

    ctx.restore();
  }
}

/** 世界坐标 → 头部局部坐标（headPoint 的逆变换）。 */
function invHead(head: HeadFrame, p: Vec2): Vec2 {
  const dx = (p.x - head.center.x) / head.scale;
  const dy = (p.y - head.center.y) / head.scale;
  const ca = Math.cos(head.angle);
  const sa = Math.sin(head.angle);
  return { x: dx * ca + dy * sa, y: head.mirror * (-dx * sa + dy * ca) };
}
