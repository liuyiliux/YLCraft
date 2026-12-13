/* D3-4 图片编辑 handler 的早退网：state 缺失/节点已被删除时不得写文档、不得触发生成。 */
import { describe, expect, it, vi } from 'vitest'
import {
  applyAngleToNodeOp,
  applyCropToNodeOp,
  applyMaskEditToNodeOp,
  applySplitToNodeOp,
  type CanvasNodeEditContext,
  type CanvasImageEditState,
} from './canvasNodeEditOps'
import type { CanvasRunMessage } from './canvasRunNode'
import type { CanvasDocument, CanvasNode } from './types'

function makeNode(): CanvasNode {
  return { id: 'src', type: 'image', title: '原图', position: { x: 0, y: 0 }, width: 320, height: 320, metadata: {} }
}

function makeCtx(state: CanvasImageEditState | null) {
  const node = makeNode()
  const document: CanvasDocument = {
    id: 'doc-1', title: '画布', viewport: { x: 0, y: 0, k: 1 },
    nodes: [node], connections: [], createdAt: '2026-01-01', updatedAt: '2026-01-01',
  }
  const message: CanvasRunMessage = {
    success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn(), destroy: vi.fn(),
  }
  const commit = vi.fn((doc: CanvasDocument) => doc)
  const clearState = vi.fn()
  const runNode = vi.fn(async () => true)
  const ctx: CanvasNodeEditContext = {
    imageEditState: state,
    activeDocumentRef: { current: document },
    activeDocument: document,
    setImageEditState: clearState,
    commitNodesAndConnections: commit,
    setSelectedNodeIds: vi.fn(),
    runNode,
    imageConnectors: [],
    message,
  }
  return { ctx, commit, clearState, runNode, message }
}

const state: CanvasImageEditState = { mode: 'crop', nodeId: 'src', dataUrl: 'data:image/png;base64,AAA' }

describe('图片编辑 handler 早退路径', () => {
  it('没有编辑态时四个 handler 都不写文档', async () => {
    for (const [name, fn] of [
      ['crop', applyCropToNodeOp],
      ['mask', applyMaskEditToNodeOp],
      ['split', applySplitToNodeOp],
      ['angle', applyAngleToNodeOp],
    ] as const) {
      const { ctx, commit, clearState } = makeCtx(null)
      // angle 是同步函数，其余是 async；await 对两者都安全
      await fn(ctx as any, {} as any)
      expect(commit, name).not.toHaveBeenCalled()
      expect(clearState, name).not.toHaveBeenCalled()
    }
  })

  it('源节点已被删除时只收起弹窗，不写文档', async () => {
    const { ctx, commit, clearState } = makeCtx({ ...state, nodeId: 'deleted' })
    await applyCropToNodeOp(ctx, {} as any)
    expect(clearState).toHaveBeenCalledWith(null)
    expect(commit).not.toHaveBeenCalled()
  })

  it('蒙版确认在无编辑态时不会触发生成', async () => {
    const { ctx, runNode, commit } = makeCtx(null)
    await applyMaskEditToNodeOp(ctx, { prompt: '换手链' } as any)
    expect(runNode).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
  })
})
