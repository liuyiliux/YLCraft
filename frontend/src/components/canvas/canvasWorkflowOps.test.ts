/* D3-4 工作流运行 handler 回归网：计划校验、链路跑通、无 waiting 时不续跑。 */
import { describe, expect, it, vi } from 'vitest'
import { continueWorkflowAfterAsyncImageOp, runWorkflowToNodeOp, type CanvasWorkflowContext } from './canvasWorkflowOps'
import type { CanvasRunMessage } from './canvasRunNode'
import type { CanvasConnection, CanvasDocument, CanvasNode } from './types'

function makeNode(id: string, type: CanvasNode['type'] = 'text'): CanvasNode {
  return { id, type, title: id, position: { x: 0, y: 0 }, width: 320, height: 320, metadata: {} }
}

function makeDoc(nodes: CanvasNode[], connections: CanvasConnection[] = []): CanvasDocument {
  return {
    id: 'doc-1', title: '画布', viewport: { x: 0, y: 0, k: 1 },
    nodes, connections, createdAt: '2026-01-01', updatedAt: '2026-01-01',
  }
}

function makeCtx(doc: CanvasDocument | undefined, runOk = true) {
  const message: CanvasRunMessage = {
    success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn(), destroy: vi.fn(),
  }
  const patches: Array<Record<string, any>> = []
  const setRunning = vi.fn()
  const runNode = vi.fn(async () => runOk)
  const ctx: CanvasWorkflowContext = {
    activeDocumentRef: { current: doc },
    workflowRunningTargetRef: { current: '' },
    setWorkflowRunningNodeId: setRunning,
    patchNodeMetadata: (_id, patch) => { patches.push(patch) },
    runNode,
    message,
  }
  return { ctx, message, patches, setRunning, runNode }
}

describe('runWorkflowToNode：计划校验', () => {
  it('目标节点不在文档里时报缺失节点', async () => {
    const { ctx, message, patches } = makeCtx(makeDoc([]))
    await runWorkflowToNodeOp(ctx, makeNode('missing'))
    expect(message.error).toHaveBeenCalledWith('链路里有缺失节点：missing')
    expect(patches).toHaveLength(0)
  })

  it('链路有环时拒绝运行', async () => {
    const a = makeNode('a')
    const b = makeNode('b')
    const doc = makeDoc([a, b], [
      { id: 'ab', fromNodeId: 'a', toNodeId: 'b', fromPortId: 'text', toPortId: 'context' },
      { id: 'ba', fromNodeId: 'b', toNodeId: 'a', fromPortId: 'text', toPortId: 'context' },
    ])
    const { ctx, message } = makeCtx(doc)
    await runWorkflowToNodeOp(ctx, b)
    expect(message.error).toHaveBeenCalledWith('链路里存在循环连接，请先拆开循环再运行')
  })

  it('两个节点依次跑通后 trace 收 success', async () => {
    const a = makeNode('a')
    const b = makeNode('b')
    const doc = makeDoc([a, b], [
      { id: 'ab', fromNodeId: 'a', toNodeId: 'b', fromPortId: 'text', toPortId: 'context' },
    ])
    const { ctx, message, patches, setRunning, runNode } = makeCtx(doc)
    await runWorkflowToNodeOp(ctx, b)
    expect(runNode).toHaveBeenCalledTimes(2)
    expect(setRunning.mock.calls[0][0]).toBe('b')
    expect(setRunning).toHaveBeenLastCalledWith('')
    const lastTrace = patches[patches.length - 1].workflowTrace as Record<string, any>
    expect(lastTrace.status).toBe('success')
    expect(lastTrace.steps.map((step: any) => step.status)).toEqual(['success', 'success'])
    expect(message.success).toHaveBeenCalledWith('链路运行完成：2 个节点')
  })

  it('中途失败立即中断并标 error', async () => {
    const a = makeNode('a')
    const b = makeNode('b')
    const doc = makeDoc([a, b], [
      { id: 'ab', fromNodeId: 'a', toNodeId: 'b', fromPortId: 'text', toPortId: 'context' },
    ])
    const { ctx, message, patches, runNode } = makeCtx(doc, false)
    await runWorkflowToNodeOp(ctx, b)
    expect(runNode).toHaveBeenCalledTimes(1)
    const lastTrace = patches[patches.length - 1].workflowTrace as Record<string, any>
    expect(lastTrace.status).toBe('error')
    expect(message.error).toHaveBeenCalledWith('链路运行中断：a')
  })
})

describe('continueWorkflowAfterAsyncImage：无等待中的 trace 时不续跑', () => {
  it('找不到 waiting trace 直接返回', async () => {
    const doc = makeDoc([makeNode('a')])
    const { ctx, runNode, patches } = makeCtx(doc)
    await continueWorkflowAfterAsyncImageOp(ctx, { documentId: 'doc-1', waitingNodeId: 'a', taskId: 't1' })
    expect(runNode).not.toHaveBeenCalled()
    expect(patches).toHaveLength(0)
  })
})
