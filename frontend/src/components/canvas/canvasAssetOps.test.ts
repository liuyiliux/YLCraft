/* D3-4 分镜/素材/上传 handler 的回归网：分镜落点、编辑态写入、Prompt 参考替换/追加。 */
import { describe, expect, it, vi } from 'vitest'
import {
  applyPromptReferenceToTargetNodeOp,
  createStoryboardNodesOp,
  updateEditingMetadataOp,
  updateEditingNodeOp,
  type CanvasAssetOpsContext,
} from './canvasAssetOps'
import type { CanvasRunMessage } from './canvasRunNode'
import type { CanvasDocument, CanvasNode } from './types'

function makeNode(id: string, type: CanvasNode['type'] = 'text', metadata: Record<string, unknown> = {}): CanvasNode {
  return { id, type, title: id, position: { x: 0, y: 0 }, width: 280, height: 180, metadata }
}

function makeDoc(nodes: CanvasNode[]): CanvasDocument {
  return {
    id: 'doc-1', title: '画布', viewport: { x: 0, y: 0, k: 1 },
    nodes, connections: [], createdAt: '2026-01-01', updatedAt: '2026-01-01',
  }
}

function makeCtx(document: CanvasDocument, overrides: Partial<CanvasAssetOpsContext> = {}) {
  const message: CanvasRunMessage = {
    success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn(), destroy: vi.fn(),
  }
  const patches: Array<Record<string, any>> = []
  const ctx: CanvasAssetOpsContext = {
    activeDocument: document,
    activeDocumentRef: { current: document },
    selectedNodeIds: [],
    editingNode: null,
    promptReferenceTargetNodeId: null,
    imageUploadTargetRef: { current: '' },
    imageUploadInputRef: { current: null },
    mediaUploadTargetRef: { current: null },
    mediaUploadInputRef: { current: null },
    patchActiveDocument: vi.fn(),
    patchNodeMetadata: (id, patch) => { patches.push({ id, patch }) },
    setSelectedNodeIds: vi.fn(),
    setAiSplitNodeId: vi.fn(),
    setPromptReferencePickerOpen: vi.fn(),
    setPromptReferenceTargetNodeId: vi.fn(),
    message,
    ...overrides,
  }
  return { ctx, patches, message }
}

describe('createStoryboardNodes：镜头卡 + 分镜表', () => {
  it('空分镜不写文档', () => {
    const { ctx } = makeCtx(makeDoc([]))
    createStoryboardNodesOp(ctx, makeNode('script'), [])
    expect(ctx.patchActiveDocument).not.toHaveBeenCalled()
  })

  it('两镜生成 2 张卡 + 1 张表，并选中卡', () => {
    const source = makeNode('script')
    const doc = makeDoc([source])
    const { ctx } = makeCtx(doc)
    createStoryboardNodesOp(ctx, source, [
      { title: '镜一', content: '海边日落', duration: 3, resolution: '9:16', framing: '全景' },
      { title: '镜二', content: '特写手链', duration: 2, resolution: '9:16', framing: '特写' },
    ] as any)
    expect(ctx.patchActiveDocument).toHaveBeenCalledTimes(1)
    const patch = (ctx.patchActiveDocument as any).mock.calls[0][0] as Record<string, any>
    expect(patch.nodes).toHaveLength(4)
    expect(patch.nodes.filter((node: CanvasNode) => node.type === 'image')).toHaveLength(2)
    const table = patch.nodes.find((node: CanvasNode) => node.metadata?.shotTable)
    expect(String(table.metadata?.content)).toContain('| 镜号 | 景别 | 时长 | 画幅 | 画面 |')
    expect(table.metadata?.shotTable).toMatchObject({ count: 2, sourceNodeId: 'script' })
    expect(ctx.setSelectedNodeIds).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining('node-shot-')]),
    )
    expect(ctx.setAiSplitNodeId).toHaveBeenCalledWith(null)
  })
})

describe('updateEditingNode / updateEditingMetadata：无编辑态不写', () => {
  it('editingNode 为空时两个都不 patch', () => {
    const { ctx, patches } = makeCtx(makeDoc([makeNode('a')]))
    updateEditingNodeOp(ctx, { title: 'x' })
    updateEditingMetadataOp(ctx, { status: 'success' })
    expect(ctx.patchActiveDocument).not.toHaveBeenCalled()
    expect(patches).toHaveLength(0)
  })

  it('有 editingNode 时按 id 写入并记历史', () => {
    const node = makeNode('a')
    const { ctx, patches } = makeCtx(makeDoc([node]), { editingNode: node })
    updateEditingNodeOp(ctx, { title: '新标题' })
    updateEditingMetadataOp(ctx, { status: 'success' })
    expect(ctx.patchActiveDocument).toHaveBeenCalledTimes(1)
    expect(patches).toEqual([{ id: 'a', patch: { status: 'success' } }])
  })
})

describe('applyPromptReferenceToTargetNode：文本写 content、其它写 prompt', () => {
  const reference = {
    id: 'p1', source_id: 's1', title: '参考标题', category: '摄影', source_url: '',
    prompt: '逆光人像', image_items: [{ display_url: '/a.png' }],
  } as any

  it('目标节点不存在时什么都不做', () => {
    const { ctx, patches } = makeCtx(makeDoc([]), { promptReferenceTargetNodeId: 'missing' })
    applyPromptReferenceToTargetNodeOp(ctx, reference, 'replace')
    expect(patches).toHaveLength(0)
  })

  it('文本目标替换写 content，不写过期的 prompt', () => {
    const node = makeNode('text', 'text', { content: '旧文案' })
    const { ctx, patches } = makeCtx(makeDoc([node]), { promptReferenceTargetNodeId: 'text' })
    applyPromptReferenceToTargetNodeOp(ctx, reference, 'replace')
    expect(patches[0].patch.content).toBe('逆光人像')
    expect(patches[0].patch.prompt).toBeUndefined()
    expect(patches[0].patch.promptReferenceId).toBe('p1')
  })

  it('追加模式保留原正文并换行拼接', () => {
    const node = makeNode('text', 'text', { content: '旧文案' })
    const { ctx, patches } = makeCtx(makeDoc([node]), { promptReferenceTargetNodeId: 'text' })
    applyPromptReferenceToTargetNodeOp(ctx, reference, 'append')
    expect(patches[0].patch.content).toBe('旧文案\n\n逆光人像')
  })

  it('图片目标写 prompt 而不是 content', () => {
    const node = makeNode('img', 'image', { prompt: '' })
    const { ctx, patches } = makeCtx(makeDoc([node]), { promptReferenceTargetNodeId: 'img' })
    applyPromptReferenceToTargetNodeOp(ctx, reference, 'replace')
    expect(patches[0].patch.prompt).toBe('逆光人像')
    expect(patches[0].patch.content).toBeUndefined()
  })
})
