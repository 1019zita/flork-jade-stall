import type { SideNote } from "../devtools/dev-panel";

/**
 * 按下翻面以后过了这么久还没转起来，才在按钮旁边说一声（毫秒）。
 * 桌面版的图都在本地，一眨眼就搭好，不让那行字闪一下。
 */
export const NOTE_DELAY_MS = 300;
/** “没翻过去”那句留多久（毫秒）。 */
export const FAILED_NOTE_MS = 6000;

/** 翻面走到哪儿了（时间都是 performance.now() 的毫秒）。 */
export interface FlipWait {
  /** 按下去、还在等另一面搭好的那一刻；没在等是 null。 */
  readonly askedAt: number | null;
  /** 另一面的图落地了几张、一共几张；还不知道是 null。 */
  readonly progress: { readonly done: number; readonly total: number } | null;
  /** 上一次没翻过去是什么时候；没有是 null。 */
  readonly failedAt: number | null;
}

/** 控制台翻面那一行此刻该说什么（null = 不用说）。 */
export function flipNote(wait: FlipWait, now: number): SideNote | null {
  if (wait.askedAt !== null) {
    if (now - wait.askedAt < NOTE_DELAY_MS) return null;
    const { done, total } = wait.progress ?? { done: 0, total: 0 };
    return { kind: "loading", done, total };
  }
  if (wait.failedAt !== null && now - wait.failedAt < FAILED_NOTE_MS) return { kind: "failed" };
  return null;
}
