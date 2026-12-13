import type { CanvasDocument } from './types'

/**
 * 画布撤销/重做的状态转移（纯函数）。
 *
 * 从 CanvasPage 抽出来的原因：这段逻辑原先内联在 69 个 hook 的状态机里，
 * 没有任何测试，而它恰好是「Ctrl+Z 能不能退回上一版」的唯一保障。
 * 抽成纯函数后可以在不挂载整个画布的前提下钉死边界行为。
 *
 * 约定：historyPast 末尾是最近一次快照；historyFuture 开头是下一步要重做到的版本。
 * 两侧都最多保留 40 条（与抽离前 `slice(-39)` / `slice(0, 39)` 的口径一致）。
 */
export const HISTORY_LIMIT = 40

function clone(document: CanvasDocument): CanvasDocument {
  return JSON.parse(JSON.stringify(document)) as CanvasDocument
}

export type UndoStrategy = {
  past: CanvasDocument[]
  future: CanvasDocument[]
  current: CanvasDocument
}

/** 撤销：把当前版压入 future 头部，弹出 past 末尾作为当前版。无可撤销时返回 null。 */
export function undoHistory(
  current: CanvasDocument,
  past: CanvasDocument[],
  future: CanvasDocument[],
  timestamp: string,
): UndoStrategy | null {
  if (!past.length) return null
  const previous = past[past.length - 1]
  return {
    past: past.slice(0, -1),
    future: [clone(current), ...future.slice(0, HISTORY_LIMIT - 1)],
    current: { ...previous, updatedAt: timestamp },
  }
}

/** 重做：把当前版压入 past 末尾，弹出 future 头部作为当前版。无可重做时返回 null。 */
export function redoHistory(
  current: CanvasDocument,
  past: CanvasDocument[],
  future: CanvasDocument[],
  timestamp: string,
): UndoStrategy | null {
  if (!future.length) return null
  const next = future[0]
  return {
    past: [...past.slice(-(HISTORY_LIMIT - 1)), clone(current)],
    future: future.slice(1),
    current: { ...next, updatedAt: timestamp },
  }
}

