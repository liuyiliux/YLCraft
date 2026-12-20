/* 工作流续跑补偿：文档节点上挂着 status=waiting 的 workflowTrace，且等待步骤的上游节点已 success 时，
   触发一次 resumeWorkflow（典型场景：轮询 hook 的续跑错过、页面刷新后的补偿）。
   从 pages/canvas/index.tsx 的 useEffect 原样迁出。触发源是「当前文档 id/updatedAt 变化」，
   与轮询 hook 的 interval 驱动不同，故独立成 hook。 */
import { useEffect, type MutableRefObject } from 'react'
import { type WorkflowTrace, type WorkflowResumeRequest } from './canvasHelpers'
import type { CanvasDocument } from './types'

export function useCanvasWorkflowResume(options: {
  activeDocumentRef: MutableRefObject<CanvasDocument | undefined>
  resumeWorkflowRef: MutableRefObject<(request: WorkflowResumeRequest) => Promise<void>>
  activeDocumentId: string | undefined
  activeDocumentUpdatedAt: string | undefined
}) {
  const { activeDocumentRef, resumeWorkflowRef, activeDocumentId, activeDocumentUpdatedAt } = options

  useEffect(() => {
    const document = activeDocumentRef.current
    if (!document) return
    for (const traceOwner of document.nodes) {
      const trace = traceOwner.metadata?.workflowTrace as WorkflowTrace | undefined
      if (!trace || trace.status !== 'waiting') continue
      const waitingStep = trace.steps.find((step) => step.status === 'waiting')
      if (!waitingStep) continue
      const completedNode = document.nodes.find((node) => node.id === waitingStep.nodeId)
      if (String(completedNode?.metadata?.status || '') !== 'success') continue
      void resumeWorkflowRef.current({
        documentId: document.id,
        waitingNodeId: waitingStep.nodeId,
        taskId: String((completedNode?.metadata?.output as Record<string, unknown> | undefined)?.taskId || ''),
      })
      break
    }
  }, [activeDocumentId, activeDocumentUpdatedAt])
}
