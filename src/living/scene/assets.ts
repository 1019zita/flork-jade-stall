import tableUrl from "../../../assets/props/table_gray_cloth.png";
import stoneUrl from "../../../assets/props/raw_stone_gray_handdrawn.png";
import flashlightUrl from "../../../assets/props/flashlight_handdrawn.png";
import magnifierUrl from "../../../assets/props/magnifier.png";
import signUrl from "../../../assets/props/sign_browse_freely.png";
import bubbleAtlasUrl from "../../../assets/props/bubble_atlas.png";
import dustUrl from "../../../assets/props/effect_stone_dust.png";
import sparkleUrl from "../../../assets/props/effect_green_sparkle.png";
import cutterUrl from "../../../assets/props/stone_cutter_handdrawn.png";
import sprayUrl from "../../../assets/props/spray_bottle.png";
import markerUrl from "../../../assets/props/marker_body.png";
import cloudUrl from "../../../assets/props/effect_dark_cloud.png";
import sweatUrl from "../../../assets/props/effect_sweat_drop.png";
import stoolUrl from "../../../assets/props/small_stool.png";

/**
 * 场景里的手绘道具图（`assets/props/`，CC BY-NC 4.0，见 `assets/props/LICENSE.md`）。
 * 角色本体不在这里：它由 rig 实时生成。工位的布景图在 render/office-art.ts。
 */

/** 两个形态都用的：气泡、特效。 */
export const SHARED_SPRITES = {
  bubbleAtlas: bubbleAtlasUrl,
  dust: dustUrl,
  sparkle: sparkleUrl,
  cloud: cloudUrl,
  sweat: sweatUrl,
} as const;

/** 赌石摊的桌子、凳子、招牌和道具。 */
export const STALL_SPRITES = {
  table: tableUrl,
  stone: stoneUrl,
  flashlight: flashlightUrl,
  magnifier: magnifierUrl,
  sign: signUrl,
  cutter: cutterUrl,
  spray: sprayUrl,
  marker: markerUrl,
  stool: stoolUrl,
} as const;

export const LIVING_SPRITES = { ...SHARED_SPRITES, ...STALL_SPRITES } as const;

export type SpriteKey = keyof typeof LIVING_SPRITES;
