/* 画布工作流运行：从 pages/canvas/index.tsx D3-4 拆出。
   两个函数与原实现逐字一致；运行状态 ref / runNode / patch 通过 ctx 注入。 */
import type { MutableRefObject } from 'react'
import {
  buildCanvasNodeInputs, buildWorkflowExecutionPlan, canvasNodeBasePrompt, inputSnapshot,
  nowIso, outputPreview, selectedInputsForNode, summarizeInputs,
  type WorkflowResumeRequest, type WorkflowTrace, type WorkflowTraceStep,
} from './canvasHelpers'
import { parseDateMs } from './canvasParts'
import type { CanvasRunMessage } from './canvasRunNode'
import type { CanvasDocument, CanvasNode } from './types'

export interface CanvasWorkflowContext {
  activeDocumentRef: MutableRefObject<CanvasDocument | undefined>
  workflowRunningTargetRef: MutableRefObject<string>
  setWorkflowRunningNodeId: (id: string) => void
  patchNodeMetadata: (nodeId: string, patch: Record<string, unknown>, options?: { history?: boolean }) => void
  runNode: (node: CanvasNode) => Promise<boolean>
  message: CanvasRunMessage
}

export async function runWorkflowToNodeOp(ctx: CanvasWorkflowContext, node: CanvasNode) {
  const { activeDocumentRef, workflowRunningTargetRef, setWorkflowRunningNodeId, patchNodeMetadata, runNode, message } = ctx
    const runtimeDocument = activeDocumentRef.current
    if (!runtimeDocument) return
    const plan = buildWorkflowExecutionPlan(runtimeDocument, node.id)
    if (plan.hasCycle) {
      message.error('链路里存在循环连接，请先拆开循环再运行')
      return
    }
    if (plan.missingNodeIds.length) {
      message.error(`链路里有缺失节点：${plan.missingNodeIds.join(', ')}`)
      return
    }
    const runnableItems = plan.items.filter((item) => item.runnable)
    if (!runnableItems.length) {
      message.warning('当前链路没有可运行节点')
      return
    }

    const traceStartedAt = nowIso()
    let trace: WorkflowTrace = {
      id: `workflow-${Date.now()}`,
      targetNodeId: node.id,
      status: 'running',
      startedAt: traceStartedAt,
      steps: plan.items.map((item) => ({
        nodeId: item.nodeId,
        title: item.title,
        type: item.type,
        status: item.runnable ? 'queued' : 'skipped',
      })),
    }
    const saveTrace = () => patchNodeMetadata(node.id, { workflowTrace: trace })
    const updateTraceStep = (nodeId: string, patch: Partial<WorkflowTraceStep>) => {
      trace = {
        ...trace,
        steps: trace.steps.map((step) => (step.nodeId === nodeId ? { ...step, ...patch } : step)),
      }
      saveTrace()
    }

    saveTrace()
    workflowRunningTargetRef.current = node.id
    setWorkflowRunningNodeId(node.id)
    try {
      for (const item of runnableItems) {
        const latestDocument = activeDocumentRef.current
        const latestNode = latestDocument?.nodes.find((candidate) => candidate.id === item.nodeId)
        if (!latestNode) {
          trace = { ...trace, status: 'error', finishedAt: nowIso() }
          updateTraceStep(item.nodeId, { status: 'error', error: '节点不存在', finishedAt: trace.finishedAt })
          message.error(`运行中断，节点不存在：${item.title}`)
          return
        }

        const basePrompt = canvasNodeBasePrompt(latestNode)
        const activeInputs = selectedInputsForNode(latestNode, buildCanvasNodeInputs(latestNode.id, latestDocument), basePrompt)
        const stepStartedAt = nowIso()
        updateTraceStep(latestNode.id, {
          status: 'running',
          startedAt: stepStartedAt,
          inputSummary: summarizeInputs(activeInputs),
          inputSnapshot: inputSnapshot(activeInputs),
          error: '',
        })

        const ok = await runNode(latestNode)
        const completedNode = activeDocumentRef.current?.nodes.find((candidate) => candidate.id === latestNode.id)
        const stepFinishedAt = nowIso()
        const durationMs = Math.max(0, parseDateMs(stepFinishedAt) - parseDateMs(stepStartedAt))
        const output = completedNode?.metadata?.output
        const error = String(completedNode?.metadata?.error || '')
        const pendingTaskId = String(completedNode?.metadata?.asyncTaskId || '')
        if (ok && pendingTaskId) {
          updateTraceStep(latestNode.id, {
            status: 'waiting',
            finishedAt: stepFinishedAt,
            durationMs,
            outputPreview: `\u7b49\u5f85\u5f02\u6b65\u751f\u56fe\u4efb\u52a1 ${pendingTaskId} \u5b8c\u6210`,
          })
          trace = { ...trace, status: 'waiting', finishedAt: stepFinishedAt }
          saveTrace()
          message.info(`\u94fe\u8def\u6682\u505c：${latestNode.title} \u6b63\u5728\u5f02\u6b65\u751f\u56fe，\u5b8c\u6210\u540e\u4f1a\u81ea\u52a8\u56de\u586b\u56fe\u7247\u8282\u70b9`)
          return
        }
        updateTraceStep(latestNode.id, {
          status: ok ? 'success' : 'error',
          finishedAt: stepFinishedAt,
          durationMs,
          outputPreview: outputPreview(output),
          error,
        })
        if (!ok) {
          trace = { ...trace, status: 'error', finishedAt: stepFinishedAt }
          saveTrace()
          message.error(`\u94fe\u8def\u8fd0\u884c\u4e2d\u65ad：${latestNode.title}`)
          return
        }
      }
      trace = { ...trace, status: 'success', finishedAt: nowIso() }
      saveTrace()
      message.success(`链路运行完成：${runnableItems.length} 个节点`)
    } finally {
      workflowRunningTargetRef.current = ''
      setWorkflowRunningNodeId('')
    }
}

export async function continueWorkflowAfterAsyncImageOp(ctx: CanvasWorkflowContext, request: WorkflowResumeRequest) {
  const { activeDocumentRef, workflowRunningTargetRef, setWorkflowRunningNodeId, patchNodeMetadata, runNode, message } = ctx
    if (workflowRunningTargetRef.current) return
    const runtimeDocument = activeDocumentRef.current
    if (!runtimeDocument || runtimeDocument.id !== request.documentId) return

    const traceOwner = runtimeDocument.nodes.find((candidate) => {
      const trace = candidate.metadata?.workflowTrace as WorkflowTrace | undefined
      return trace?.targetNodeId && trace.status === 'waiting' && trace.steps.some((step) => step.nodeId === request.waitingNodeId && step.status === 'waiting')
    })
    const savedTrace = traceOwner?.metadata?.workflowTrace as WorkflowTrace | undefined
    const completedNode = runtimeDocument.nodes.find((candidate) => candidate.id === request.waitingNodeId)
    if (!traceOwner || !savedTrace || !completedNode || String(completedNode.metadata?.status || '') !== 'success') return

    const waitingIndex = savedTrace.steps.findIndex((step) => step.nodeId === request.waitingNodeId && step.status === 'waiting')
    if (waitingIndex < 0) return
    const queuedSteps = savedTrace.steps.slice(waitingIndex + 1).filter((step) => step.status === 'queued')
    let trace: WorkflowTrace = {
      ...savedTrace,
      status: 'running',
      finishedAt: undefined,
      steps: savedTrace.steps.map((step, index) => index === waitingIndex ? {
        ...step,
        status: 'success',
        finishedAt: nowIso(),
        outputPreview: outputPreview(completedNode.metadata?.output),
        error: '',
      } : step),
    }
    const saveTrace = () => patchNodeMetadata(traceOwner.id, { workflowTrace: trace })
    const updateTraceStep = (nodeId: string, patch: Partial<WorkflowTraceStep>) => {
      trace = {
        ...trace,
        steps: trace.steps.map((step) => step.nodeId === nodeId ? { ...step, ...patch } : step),
      }
      saveTrace()
    }

    saveTrace()
    if (!queuedSteps.length) {
      trace = { ...trace, status: 'success', finishedAt: nowIso() }
      saveTrace()
      return
    }

    workflowRunningTargetRef.current = traceOwner.id
    setWorkflowRunningNodeId(traceOwner.id)
    try {
      for (const step of queuedSteps) {
        const latestDocument = activeDocumentRef.current
        const latestNode = latestDocument?.nodes.find((candidate) => candidate.id === step.nodeId)
        if (!latestDocument || !latestNode) {
          trace = { ...trace, status: 'error', finishedAt: nowIso() }
          updateTraceStep(step.nodeId, { status: 'error', error: '节点不存在', finishedAt: trace.finishedAt })
          message.error(`链路续跑中断：${step.title}`)
          return
        }

        const basePrompt = canvasNodeBasePrompt(latestNode)
        const activeInputs = selectedInputsForNode(latestNode, buildCanvasNodeInputs(latestNode.id, latestDocument), basePrompt)
        const stepStartedAt = nowIso()
        updateTraceStep(latestNode.id, {
          status: 'running',
          startedAt: stepStartedAt,
          inputSummary: summarizeInputs(activeInputs),
          inputSnapshot: inputSnapshot(activeInputs),
          error: '',
        })

        const ok = await runNode(latestNode)
        const completedStepNode = activeDocumentRef.current?.nodes.find((candidate) => candidate.id === latestNode.id)
        const stepFinishedAt = nowIso()
        const durationMs = Math.max(0, parseDateMs(stepFinishedAt) - parseDateMs(stepStartedAt))
        const output = completedStepNode?.metadata?.output
        const error = String(completedStepNode?.metadata?.error || '')
        const pendingTaskId = String(completedStepNode?.metadata?.asyncTaskId || '')
        if (ok && pendingTaskId) {
          updateTraceStep(latestNode.id, {
            status: 'waiting',
            finishedAt: stepFinishedAt,
            durationMs,
            outputPreview: `等待异步生成任务 ${pendingTaskId} 完成`,
          })
          trace = { ...trace, status: 'waiting', finishedAt: stepFinishedAt }
          saveTrace()
          return
        }
        updateTraceStep(latestNode.id, {
          status: ok ? 'success' : 'error',
          finishedAt: stepFinishedAt,
          durationMs,
          outputPreview: outputPreview(output),
          error,
        })
        if (!ok) {
          trace = { ...trace, status: 'error', finishedAt: stepFinishedAt }
          saveTrace()
          message.error(`链路续跑中断：${latestNode.title}`)
          return
        }
      }
      trace = { ...trace, status: 'success', finishedAt: nowIso() }
      saveTrace()
      message.success(`异步生成完成后已续跑 ${queuedSteps.length} 个下游节点`)
    } finally {
      workflowRunningTargetRef.current = ''
      setWorkflowRunningNodeId('')
    }
}

