/* D3-4 版本/历史 handler 回归网：撤销重做、导入校验、自动存版节流。 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import {
  autoSnapshotCanvasOp,
  exportJsonOp,
  importJsonOp,
  redoOp,
  restoreCanvasVersionOp,
  undoOp,
  type CanvasVersionContext,
} from './canvasVersionOps'
import { saveCanvasVersion } from './canvasVersions'
import type { CanvasRunMessage } from './canvasRunNode'
import type { CanvasDocument } from './types'

vi.mock('./canvasVersions', () => ({
  CANVAS_AUTO_VERSION_PREFIX: '自动',
  dropLegacyLocalVersions: vi.fn(),
  loadCanvasVersions: vi.fn(async () => []),
  readVersionDocument: vi.fn(() => ({ title: '旧版', nodes: [], connections: [], viewport: { x: 0, y: 0, k: 1 } })),
  saveCanvasVersion: vi.fn(async () => {}),
}))

function makeDoc(id = 'doc-1'): CanvasDocument {
  return {
    id, title: '画布', viewport: { x: 0, y: 0, k: 1 },
    nodes: [], connections: [], createdAt: '2026-01-01', updatedAt: '2026-01-01',
  }
}

function makeCtx(overrides: Partial<CanvasVersionContext> = {}) {
  const doc = makeDoc()
  let store = [doc]
  const message: CanvasRunMessage = {
    success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn(), destroy: vi.fn(),
  }
  const setDocuments = vi.fn((updater: any) => { store = typeof updater === 'function' ? updater(store) : updater })
  const ctx: CanvasVersionContext = {
    activeDocument: doc,
    activeDocumentRef: { current: doc },
    historyPast: [],
    historyFuture: [],
    setDocuments,
    setActiveId: vi.fn(),
    setSelectedNodeIds: vi.fn(),
    setSelectedConnectionId: vi.fn(),
    setHistoryPast: vi.fn(),
    setHistoryFuture: vi.fn(),
    commitActiveDocument: vi.fn(),
    fileInputRef: { current: null },
    setVersionOpen: vi.fn(),
    autoSnapshotAtRef: { current: 0 },
    message,
    ...overrides,
  }
  return { ctx, message, setDocuments, store: () => store }
}

beforeEach(() => { vi.clearAllMocks() })

describe('undo/redo：无历史时不写文档', () => {
  it('historyPast 为空时 undo 不动文档', () => {
    const { ctx, setDocuments } = makeCtx()
    undoOp(ctx)
    expect(setDocuments).not.toHaveBeenCalled()
  })

  it('historyPast 有快照时 undo 回退并推进 future', () => {
    const previous = makeDoc('doc-1')
    previous.title = '旧标题'
    const { ctx, setDocuments } = makeCtx({ historyPast: [previous], historyFuture: [] })
    undoOp(ctx)
    expect(setDocuments).toHaveBeenCalledTimes(1)
    const docs = setDocuments.mock.calls[0][0]([makeDoc()]) as CanvasDocument[]
    expect(docs[0].title).toBe('旧标题')
  })

  it('historyFuture 为空时 redo 不动文档', () => {
    const { ctx, setDocuments } = makeCtx()
    redoOp(ctx)
    expect(setDocuments).not.toHaveBeenCalled()
  })
})

describe('importJson：校验与落库', () => {
  it('非法 JSON 只报错，不新增文档', async () => {
    const { ctx, message, setDocuments } = makeCtx()
    await importJsonOp(ctx, { text: async () => '{not json' } as File)
    expect(message.error).toHaveBeenCalledWith('导入失败，请检查 JSON 文件')
    expect(setDocuments).not.toHaveBeenCalled()
  })

  it('缺字段的 JSON 不当作画布', async () => {
    const { ctx, message, setDocuments } = makeCtx()
    await importJsonOp(ctx, { text: async () => '{"foo":1}' } as File)
    expect(message.error).toHaveBeenCalledWith('不是有效的画布 JSON')
    expect(setDocuments).not.toHaveBeenCalled()
  })

  it('有效画布追加文档并切换过去', async () => {
    const { ctx, setDocuments, message } = makeCtx()
    const payload = JSON.stringify({ ...makeDoc('old'), title: '导入的画布' })
    await importJsonOp(ctx, { text: async () => payload } as File)
    expect(setDocuments).toHaveBeenCalledTimes(1)
    const docs = setDocuments.mock.calls[0][0]([makeDoc()]) as CanvasDocument[]
    expect(docs).toHaveLength(2)
    expect(docs[1].title).toBe('导入的画布')
    expect(message.success).toHaveBeenCalledWith('画布 JSON 已导入')
  })
})

describe('自动存版：2 分钟节流', () => {
  it('同一时间窗内只存第一版', async () => {
    const { ctx } = makeCtx({ autoSnapshotAtRef: { current: 0 } })
    await autoSnapshotCanvasOp(ctx, '生成前')
    expect(saveCanvasVersion).toHaveBeenCalledTimes(1)
    await autoSnapshotCanvasOp(ctx, '再来一次')
    expect(saveCanvasVersion).toHaveBeenCalledTimes(1)
  })
})

describe('导出与版本恢复', () => {
  it('导出把当前文档写进剪贴板', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { ctx, message } = makeCtx()
    await exportJsonOp(ctx)
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(message.success).toHaveBeenCalledWith('画布 JSON 已复制')
  })

  it('恢复版本走 commitActiveDocument 且收起抽屉', () => {
    const { ctx } = makeCtx()
    restoreCanvasVersionOp(ctx, { label: '旧版' } as any)
    expect(ctx.commitActiveDocument).toHaveBeenCalledTimes(1)
    expect(ctx.setVersionOpen).toHaveBeenCalledWith(false)
  })
})
