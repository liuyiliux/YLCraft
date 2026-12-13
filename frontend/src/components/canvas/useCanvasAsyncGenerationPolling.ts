/* 异步生成任务轮询：图片/视频节点提交后每 5 秒查一次终态，写回节点并续跑工作流。
   从 pages/canvas/index.tsx 的 useEffect 原样迁出（D3 第 2 步：副作用收口）。
   依赖全部通过参数注入：documentsRef / activeDocumentRef / setDocuments / setSelectedNodeIds / resumeWorkflowRef。 */
import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { getImageTask, getVideoTask } from '../../api'
import {
  finalizePendingImageTask, videoResultMetadataPatch,
} from './canvasGenerationOps'
import { describeGenerationError } from './generationError'
import { nowIso, type CanvasImageTaskResult, type CanvasVideoTaskResult, type WorkflowResumeRequest } from './canvasHelpers'
import type { CanvasDocument } from './types'

export function useCanvasAsyncGenerationPolling(options: {
  documentsRef: MutableRefObject<CanvasDocument[]>
  activeDocumentRef: MutableRefObject<CanvasDocument | undefined>
  setDocuments: Dispatch<SetStateAction<CanvasDocument[]>>
  setSelectedNodeIds: (ids: string[]) => void
  resumeWorkflowRef: MutableRefObject<(request: WorkflowResumeRequest) => Promise<void>>
}) {
  const { documentsRef, activeDocumentRef, setDocuments, setSelectedNodeIds, resumeWorkflowRef } = options

  useEffect(() => {
    let cancelled = false
    const pollPendingGenerationNodes = async () => {
      const snapshot = documentsRef.current
      const pending = snapshot.flatMap((document) => document.nodes
        .filter((node) => (node.type === 'image_model' || node.type === 'video')
          && String(node.metadata?.status || '') === 'running'
          && String(node.metadata?.asyncTaskId || ''))
        .map((node) => ({
          kind: node.type === 'video' ? 'video' as const : 'image' as const,
          documentId: document.id,
          nodeId: node.id,
          taskId: String(node.metadata?.asyncTaskId),
          provider: String(node.metadata?.asyncTaskProvider || ''),
        })))
      for (const item of pending) {
        try {
          if (item.kind === 'video') {
            const result = await getVideoTask(item.taskId, item.provider || undefined) as CanvasVideoTaskResult
            if (cancelled) return
            const status = String(result.status || 'pending')
            /* 轮询瞬态失败（429 限流 / 5xx / 超时）不能判任务失败：后端任务台账仍是 processing，
               这里一旦写 error 就永久停止轮询，视频明明还在供应商队列里。保持 running，下一轮重试。 */
            if (result.success === false && !result.terminal
              && /(429|too many requests|timeout|timed out|temporar|network|5\d\d)/i.test(String(result.error || ''))) {
              continue
            }
            if ((result.success || result.terminal) && status === 'done') {
              setDocuments((current) => {
                const next = current.map((document) => document.id !== item.documentId ? document : {
                  ...document,
                  nodes: document.nodes.map((node) => node.id !== item.nodeId ? node : {
                    ...node,
                    metadata: { ...(node.metadata || {}), ...videoResultMetadataPatch(result) },
                  }),
                  updatedAt: nowIso(),
                })
                documentsRef.current = next
                const nextDocument = next.find((document) => document.id === item.documentId)
                if (nextDocument && activeDocumentRef.current?.id === item.documentId) {
                  activeDocumentRef.current = nextDocument
                  window.setTimeout(() => {
                    void resumeWorkflowRef.current({
                      documentId: item.documentId,
                      waitingNodeId: item.nodeId,
                      taskId: item.taskId,
                    })
                  }, 0)
                }
                return next
              })
              continue
            }
            if (result.success === false || status === 'error' || status === 'failed' || status === 'cancelled') {
              setDocuments((current) => current.map((document) => document.id !== item.documentId ? document : {
                ...document,
                nodes: document.nodes.map((node) => node.id !== item.nodeId ? node : {
                  ...node,
                  metadata: {
                    ...(node.metadata || {}),
                    status: 'error',
                    asyncTaskStatus: status,
                    asyncTaskProgress: Number(result.progress || 0),
                    error: result.error || '视频生成失败',
                    lastRunAt: nowIso(),
                  },
                }),
                updatedAt: nowIso(),
              }))
              continue
            }
            setDocuments((current) => {
              const target = current.find((document) => document.id === item.documentId)
                ?.nodes.find((node) => node.id === item.nodeId)
              /* 轮询没变化就别造新对象：documents 一变，650ms 防抖后就会 PUT 整份画布。
                 供应商长时间 pending 时这个无意义写入就是「一直自动同步」的来源。 */
              if (!target
                || (String(target.metadata?.asyncTaskStatus || '') === status
                  && Number(target.metadata?.asyncTaskProgress || 0) === Number(result.progress || 0))) {
                return current
              }
              return current.map((document) => document.id !== item.documentId ? document : {
                ...document,
                nodes: document.nodes.map((node) => node.id !== item.nodeId ? node : {
                  ...node,
                  metadata: {
                    ...(node.metadata || {}),
                    asyncTaskStatus: status,
                    asyncTaskProgress: Number(result.progress || 0),
                  },
                }),
              })
            })
            continue
          }
          const result = await getImageTask(item.taskId, item.provider || undefined) as CanvasImageTaskResult
          if (cancelled) return
          const status = String(result.status || 'pending')
          if (result.success && status === 'done') {
            setDocuments((current) => {
              const document = current.find((candidate) => candidate.id === item.documentId)
              const node = document?.nodes.find((candidate) => candidate.id === item.nodeId)
              if (!document || !node || String(node.metadata?.asyncTaskId || '') !== item.taskId) return current
              const finalized = finalizePendingImageTask(document, node, result)
              const nextDocument = { ...document, ...finalized, updatedAt: nowIso() }
              const next = current.map((candidate) => candidate.id === document.id ? nextDocument : candidate)
              documentsRef.current = next
              if (activeDocumentRef.current?.id === document.id) activeDocumentRef.current = nextDocument
              if (finalized.addedNodeIds.length && activeDocumentRef.current?.id === document.id) {
                setSelectedNodeIds(finalized.addedNodeIds.slice(0, 1))
              }
              if (activeDocumentRef.current?.id === document.id) {
                window.setTimeout(() => {
                  void resumeWorkflowRef.current({
                    documentId: document.id,
                    waitingNodeId: node.id,
                    taskId: item.taskId,
                  })
                }, 0)
              }
              return next
            })
            continue
          }
          if (result.success === false || status === 'error' || status === 'failed') {
            setDocuments((current) => current.map((document) => document.id !== item.documentId ? document : {
              ...document,
              nodes: document.nodes.map((node) => node.id !== item.nodeId ? node : {
                ...node,
                metadata: {
                  ...(node.metadata || {}),
                  status: 'error',
                  asyncTaskStatus: status || 'error',
                  asyncTaskProgress: Number(result.progress || 0),
                  error: describeGenerationError(
                    String((result as { provider?: string }).provider || node.metadata?.provider || ''),
                    result.error || '\u5f02\u6b65\u751f\u56fe\u5931\u8d25',
                  ),
                  lastRunAt: nowIso(),
                },
              }),
              updatedAt: nowIso(),
            }))
            continue
          }
          setDocuments((current) => {
            const target = current.find((document) => document.id === item.documentId)
              ?.nodes.find((node) => node.id === item.nodeId)
            if (!target
              || (String(target.metadata?.asyncTaskStatus || '') === status
                && Number(target.metadata?.asyncTaskProgress || 0) === Number(result.progress || 0))) {
              return current
            }
            return current.map((document) => document.id !== item.documentId ? document : {
              ...document,
              nodes: document.nodes.map((node) => node.id !== item.nodeId ? node : {
                ...node,
                metadata: {
                  ...(node.metadata || {}),
                  asyncTaskStatus: status,
                  asyncTaskProgress: Number(result.progress || 0),
                },
              }),
            })
          })
        } catch {
          // Keep the task in running state. A temporary network failure must not
          // erase the task id; the next polling interval will retry it.
        }
      }
    }
    pollPendingGenerationNodes()
    const timer = window.setInterval(pollPendingGenerationNodes, 5000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])
}
