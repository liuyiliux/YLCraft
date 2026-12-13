/* D3-4 素材/媒体导入的回归网：插入、批量落点、导入失败早退。 */
import { describe, expect, it, vi } from 'vitest'
import {
  appendMediaPickerSelectionNodesOp,
  crawlerImportResultForSelectionOp,
  importMediaPickerSelectionsOp,
  insertAssetNodeOp,
  materializeMediaPickerSelectionOp,
  type CanvasMediaImportContext,
} from './canvasMediaImportOps'
import type { CanvasRunMessage } from './canvasRunNode'
import type { CanvasDocument, CanvasNode } from './types'

function makeDoc(nodes: CanvasNode[] = []): CanvasDocument {
  return {
    id: 'doc-1', title: '画布', viewport: { x: 0, y: 0, k: 1 },
    nodes, connections: [], createdAt: '2026-01-01', updatedAt: '2026-01-01',
  }
}

function makePicker(): CanvasNode {
  return {
    id: 'picker-1', type: 'media_picker', title: '媒体选择',
    position: { x: 400, y: 0 }, width: 320, height: 320,
    outputs: [{ id: 'image', label: '图片', dataType: 'image' }],
    inputs: [{ id: 'source', label: '来源', dataType: 'image' }],
    metadata: {},
  }
}

function makeCtx(document: CanvasDocument, overrides: Partial<CanvasMediaImportContext> = {}) {
  let store = [document]
  const message: CanvasRunMessage = {
    success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn(), destroy: vi.fn(),
  }
  const patchActiveDocument = vi.fn()
  const setDocuments = vi.fn((updater: any) => {
    store = typeof updater === 'function' ? updater(store) : updater
  })
  const docsRef = { current: store }
  const activeRef = { current: document }
  const ctx: CanvasMediaImportContext = {
    activeDocument: document,
    selectedNode: null,
    activeDocumentRef: activeRef,
    documentsRef: docsRef,
    setHistoryPast: vi.fn(),
    setHistoryFuture: vi.fn(),
    setDocuments,
    patchActiveDocument,
    setSelectedNodeIds: vi.fn(),
    setAssetPickerOpen: vi.fn(),
    message,
    ...overrides,
  }
  return { ctx, message, patchActiveDocument, setDocuments }
}

describe('insertAssetNode：素材插入画布', () => {
  it('素材缺 ID 时只提示，不动文档', () => {
    const { ctx, message, patchActiveDocument } = makeCtx(makeDoc())
    insertAssetNodeOp(ctx, { title: '无名素材' })
    expect(message.warning).toHaveBeenCalledWith('素材缺少 ID，无法插入画布')
    expect(patchActiveDocument).not.toHaveBeenCalled()
  })

  it('图片素材插入后写 imageUrl 与 asset 元数据', () => {
    const { ctx, patchActiveDocument, message } = makeCtx(makeDoc())
    insertAssetNodeOp(ctx, {
      asset_id: 'a1', title: '参考图', type: 'image', thumbnail_url: '/thumb.png', file_path: '/data/a1.png',
    })
    expect(patchActiveDocument).toHaveBeenCalledTimes(1)
    const patch = patchActiveDocument.mock.calls[0][0] as Record<string, any>
    expect(patch.nodes).toHaveLength(1)
    expect(patch.nodes[0].type).toBe('image')
    expect(patch.nodes[0].metadata).toMatchObject({
      assetId: 'a1', assetTitle: '参考图', mediaKind: 'image',
    })
    expect(String(patch.nodes[0].metadata.imageUrl)).toContain('thumb.png')
    expect(message.success).toHaveBeenCalledWith('素材已插入画布')
  })
})

describe('appendMediaPickerSelectionNodes：批量建节点', () => {
  it('空选择返回 0 且不写文档', () => {
    const { ctx, setDocuments } = makeCtx(makeDoc())
    expect(appendMediaPickerSelectionNodesOp(ctx, makePicker(), [])).toBe(0)
    expect(setDocuments).not.toHaveBeenCalled()
  })

  it('一张图建一个节点 + 一条 source 连线', () => {
    const { ctx, setDocuments } = makeCtx(makeDoc([makePicker()]))
    const count = appendMediaPickerSelectionNodesOp(ctx, makePicker(), [
      { kind: 'image', title: '搜索图', url: '/s.png', sourceResultId: 'r1' },
    ])
    expect(count).toBe(1)
    expect(setDocuments).toHaveBeenCalledTimes(1)
    const docs = setDocuments.mock.calls[0][0]([makeDoc([makePicker()])]) as CanvasDocument[]
    const doc = docs[0]
    expect(doc.nodes).toHaveLength(2)
    expect(doc.nodes[1].metadata).toMatchObject({ mediaKind: 'image', sourceResultId: 'r1' })
    expect(doc.connections).toHaveLength(1)
    expect(doc.connections[0]).toMatchObject({ fromNodeId: 'picker-1', toNodeId: doc.nodes[1].id })
  })
})

describe('materializeMediaPickerSelection：未选结果', () => {
  it('没有 output.selection 时提示先选一项', () => {
    const { ctx, message } = makeCtx(makeDoc())
    materializeMediaPickerSelectionOp(ctx, makePicker())
    expect(message.warning).toHaveBeenCalledWith('请先在媒体选择节点中选定一项结果')
  })
})

describe('crawlerImportResultForSelection：导入载荷构造', () => {
  it('缺字段时按 selection 兜底，并写入画布来源标记', () => {
    const result = crawlerImportResultForSelectionOp(
      makeCtx(makeDoc()).ctx,
      makePicker(),
      { kind: 'image', title: '封面', url: '/c.png', sourceResultId: 'r9', text: '描述' },
      2,
    )
    expect(result).toMatchObject({
      platform: 'canvas', type: 'image', title: '封面', url: '/c.png', cover: '/c.png',
      images: ['/c.png'],
    })
    expect(result.raw_data).toMatchObject({
      canvas_search_selection: true, canvas_source_node_id: 'picker-1', canvas_source_result_id: 'r9',
    })
    expect(String(result.id)).toBe('r9')
  })
})

describe('importMediaPickerSelections：空选择早退', () => {
  it('没有可选结果时不发导入请求', async () => {
    const node = { ...makePicker(), metadata: {} }
    const { ctx, message } = makeCtx(makeDoc([node]))
    expect(await importMediaPickerSelectionsOp(ctx, node)).toBe(false)
    expect(message.warning).toHaveBeenCalledWith('请先在媒体选择节点中选定结果')
    expect(message.error).not.toHaveBeenCalled()
  })
})
