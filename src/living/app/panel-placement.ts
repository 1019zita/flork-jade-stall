import { clamp } from "../core/math";
import type { PanelPlacement } from "../devtools/dev-panel";
import type { View } from "../render/compositor";
import type { StageFrame } from "../scene/stage";

/** 控制台宽度（CSS 像素，和 living.css 一致）。 */
export const PANEL_WIDTH = 360;
/** 离场景、离窗口边留多少（CSS 像素）。 */
const GAP = 16;
const MARGIN = 8;

/**
 * 控制台放在场景旁边：左边有地方就贴着场景左侧、底边齐地面；
 * 场景被拖到最左边时放到场景上方（留出 Flork 站着时头顶的空间），右边和场景对齐。
 *
 * `was`：翻面之前它开在哪儿。在那儿不挡着新的这一面就不挪：人的鼠标还停在“翻面”的按钮上，来回翻不用追着它跑。
 */
export function placePanel(view: View, frame: StageFrame, was: PanelPlacement | null = null): PanelPlacement {
  const x = (wx: number): number => wx * view.scale + view.ox;
  /** 底边落在世界高度 `wy` 上。 */
  const standingOn = (wy: number): number => Math.max(MARGIN, view.height - (wy * view.scale + view.oy) + MARGIN);
  const tall = (bottom: number): number => view.height - bottom - MARGIN;

  const beside = { left: x(frame.x0) - GAP - PANEL_WIDTH, bottom: standingOn(frame.floor) };
  const above = { left: clamp(x(frame.x1) - PANEL_WIDTH, MARGIN, view.width - PANEL_WIDTH - MARGIN), bottom: standingOn(frame.headroom) };
  const wasAbove = was !== null && was.bottom > beside.bottom + 1;
  if (!wasAbove && beside.left >= MARGIN) {
    const left = was ? Math.min(was.left, beside.left) : beside.left;
    return { left, bottom: beside.bottom, maxHeight: tall(beside.bottom) };
  }
  const left = wasAbove ? was.left : above.left;
  const bottom = wasAbove ? Math.max(was.bottom, above.bottom) : above.bottom;
  return { left, bottom, maxHeight: Math.max(160, tall(bottom)) };
}
