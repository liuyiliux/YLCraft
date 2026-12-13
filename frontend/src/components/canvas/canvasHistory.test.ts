import { describe, expect, it } from 'vitest'
import type { CanvasDocument } from './types'
import { HISTORY_LIMIT, redoHistory, undoHistory } from './canvasHistory'

const TS = '2026-12-13T12:00:00Z'
const version = (id: string, label = id): CanvasDocument => ({
  id: 'doc1',
  title: label,
  viewport: { x: 0, y: 0, k: 1 },
  nodes: [{ id: `n-${id}`, type: 'text', title: label, position: { x: 0, y: 0 }, width: 100, height: 80, metadata: { content: label } }],
  connections: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
})

describe('undoHistory · 撤销', () => {
  it('无历史 → null，调用方据此禁用按钮', () => {
    expect(undoHistory(version('cur'), [], [], TS)).toBeNull()
  })

  it('回退到 past 末尾那一版，当前版压入 future 头部', () => {
    const past = [version('v1'), version('v2')]
    const current = version('v3')
    const future = [version('old-future')]
    const r = undoHistory(current, past, future, TS)!
    expect(r.current.title).toBe('v2')
    expect(r.past.map((d) => d.title)).toEqual(['v1'])
    expect(r.future.map((d) => d.title)).toEqual(['v3', 'old-future'])
  })

  it('撤销后 updatedAt 用当前时间（不是历史里的旧值）', () => {
    const r = undoHistory(version('cur'), [version('old')], [], TS)!
    expect(r.current.updatedAt).toBe(TS)
  })

  it('future 最多 40 条，不无限增长', () => {
    const manyFuture = Array.from({ length: 50 }, (_, i) => version(`f${i}`))
    const r = undoHistory(version('cur'), [version('prev')], manyFuture, TS)!
    expect(r.future).toHaveLength(HISTORY_LIMIT)
  })

  it('克隆隔离：future 里存的是快照，改它不影响传入的 current', () => {
    const current = version('cur')
    const r = undoHistory(current, [version('prev')], [], TS)!
    r.future[0].title = '被篡改'
    expect(current.title).toBe('cur')
  })
})

describe('redoHistory · 重做', () => {
  it('无 future → null', () => {
    expect(redoHistory(version('cur'), [], [], TS)).toBeNull()
  })

  it('前进到 future 头部那版，当前版压入 past 末尾', () => {
    const past = [version('v1')]
    const current = version('v2')
    const future = [version('v3'), version('v4')]
    const r = redoHistory(current, past, future, TS)!
    expect(r.current.title).toBe('v3')
    expect(r.past.map((d) => d.title)).toEqual(['v1', 'v2'])
    expect(r.future.map((d) => d.title)).toEqual(['v4'])
  })

  it('past 最多 40 条', () => {
    const manyPast = Array.from({ length: 50 }, (_, i) => version(`p${i}`))
    const r = redoHistory(version('cur'), manyPast, [version('next')], TS)!
    expect(r.past).toHaveLength(HISTORY_LIMIT)
  })

  it('重做后 updatedAt 刷新', () => {
    const r = redoHistory(version('cur'), [], [version('next')], TS)!
    expect(r.current.updatedAt).toBe(TS)
  })
})

describe('undo → redo 往返一致（Ctrl+Z 再 Ctrl+Y 回到原样）', () => {
  it('一撤一重，内容回到当前版（只有 updatedAt 变化）', () => {
    const before = version('before', '原始标题')
    const past = [version('older')]
    const undone = undoHistory(before, past, [], TS)!
    const redone = redoHistory(undone.current, undone.past, undone.future, TS)!
    expect(redone.current.title).toBe(before.title)
    expect(redone.current.nodes).toEqual(before.nodes)
    // past 里那版内容和原来一致（updatedAt 会被刷新，故只比标题/节点）
    expect(redone.past.map((d) => d.title)).toEqual(past.map((d) => d.title))
    expect(redone.future).toEqual([])
  })
})
