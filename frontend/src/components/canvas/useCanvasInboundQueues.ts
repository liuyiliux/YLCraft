/* 画布入站队列消费：从 pages/canvas/index.tsx 的两个 useEffect 原样迁出。
   两块都是「remoteLoaded 后消费 bridge 队列 → 写回 documents → 选中节点」，
   边界一致，收在同一个 hook 里。逻辑、依赖数组均与原文件逐字等价。 */
import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import {
  consumeCanvasImageEditorResults,
  consumeCanvasImportQueue,
} from './bridge'
import {
  NODE_TEMPLATES,
  clonePorts,
  createCanvasConnection,
  normalizeCanvasNode,
  nowIso,
  suggestCanvasNodePosition,
} from './canvasHelpers'
import type { CanvasRunMessage } from './canvasDeps'
import type { CanvasDocument, CanvasNode } from './types'

export function useCanvasInboundQueues(options: {
  remoteLoaded: boolean
  activeId: string
  setDocuments: Dispatch<SetStateAction<CanvasDocument[]>>
  setActiveId: (id: string) => void
  setSelectedNodeIds: (ids: string[]) => void
  documentsRef: MutableRefObject<CanvasDocument[]>
  activeDocumentRef: MutableRefObject<CanvasDocument | undefined>
  message: CanvasRunMessage
}) {
  const {
    remoteLoaded,
    activeId,
    setDocuments,
    setActiveId,
    setSelectedNodeIds,
    documentsRef,
    activeDocumentRef,
    message,
  } = options

  useEffect(() => {
    // Project graph imports must target the remote document, not the local fallback that mount renders first.
    if (!remoteLoaded) return
    const queued = consumeCanvasImportQueue()
    if (!queued.length) return

    let targetDocId = ''
    let importedIds: string[] = []
    const projectId = queued.find((item) => item.projectId)?.projectId

    setDocuments((prev) => {
      if (!prev.length) return prev
      let targetIndex = projectId ? prev.findIndex((doc) => doc.projectId === projectId) : -1
      if (targetIndex < 0) targetIndex = prev.findIndex((doc) => doc.id === activeId)
      if (targetIndex < 0) targetIndex = 0

      const target = prev[targetIndex]
      const existingIds = new Set(target.nodes.map((node) => node.id))
      const baseX = Math.round((180 - target.viewport.x) / target.viewport.k)
      const baseY = Math.round((160 - target.viewport.y) / target.viewport.k)
      const occupiedNodes = [...target.nodes]
      const importedNodes = queued.map((item, index) => {
        let id = item.node.id || `node-import-${Date.now()}-${index}`
        if (existingIds.has(id)) id = `${id}-${Date.now()}-${index}`
        existingIds.add(id)
        const normalized = normalizeCanvasNode({
          ...item.node,
          id,
          metadata: {
            ...(item.node.metadata || {}),
            projectId: item.projectId || item.node.metadata?.projectId,
            sourceNodeId: item.sourceNodeId || item.node.metadata?.sourceNodeId,
            importedFrom: 'project_graph',
            importedAt: nowIso(),
          },
        })
        const imported = {
          ...normalized,
          position: suggestCanvasNodePosition(occupiedNodes, normalized, {
            x: baseX + (target.nodes.length + index) * 28,
            y: baseY + (target.nodes.length + index) * 28,
          }),
        }
        occupiedNodes.push(imported)
        return imported
      })

      targetDocId = target.id
      importedIds = importedNodes.map((node) => node.id)

      const next = prev.map((doc, index) => (
        index === targetIndex
          ? {
              ...doc,
              projectId: doc.projectId || projectId,
              nodes: [...doc.nodes, ...importedNodes],
              updatedAt: nowIso(),
            }
          : doc
      ))
      documentsRef.current = next
      activeDocumentRef.current = next[targetIndex]
      return next
    })

    if (targetDocId) setActiveId(targetDocId)
    if (importedIds.length) setSelectedNodeIds(importedIds)
    message.success(`已导入 ${queued.length} 个关系图谱节点`)
  }, [remoteLoaded])

  useEffect(() => {
    if (!remoteLoaded) return
    const results = consumeCanvasImageEditorResults()
    if (!results.length) return

    let returnedNodeIds: string[] = []
    let returnedDocumentId = ''
    setDocuments((prev) => prev.map((doc) => {
      const matching = results.filter((item) => item.documentId === doc.id)
      if (!matching.length) return doc
      const existingIds = new Set(doc.nodes.map((node) => node.id))
      const nextNodes = [...doc.nodes]
      const nextConnections = [...doc.connections]
      matching.forEach((item, index) => {
        const sourceNode = doc.nodes.find((node) => node.id === item.sourceNodeId)
        if (!sourceNode) return
        const template = NODE_TEMPLATES.find((entry) => entry.type === 'image') || NODE_TEMPLATES[0]
        const nodeId = `node-image-editor-${Date.now()}-${index}`
        if (existingIds.has(nodeId)) return
        existingIds.add(nodeId)
        const returnedNode: CanvasNode = {
          id: nodeId,
          type: 'image',
          title: `${item.sourceTitle || sourceNode.title} edit`,
          position: { x: sourceNode.position.x + sourceNode.width + 96, y: sourceNode.position.y + 24 },
          width: template.width,
          height: template.height,
          inputs: template.inputs ? clonePorts(template.inputs) : undefined,
          outputs: template.outputs ? clonePorts(template.outputs) : undefined,
          metadata: {
            imageUrl: item.imageDataUrl,
            previewUrl: item.imageDataUrl,
            source: 'image_editor',
            sourceNodeId: sourceNode.id,
            sourceAssetId: item.sourceAssetId || '',
            status: 'success',
            output: {
              url: item.imageDataUrl,
              mediaKind: 'image',
              source: 'image_editor',
              sourceNodeId: sourceNode.id,
              sourceAssetId: item.sourceAssetId || '',
              width: item.width || 0,
              height: item.height || 0,
            },
          },
        }
        const connection = createCanvasConnection(`conn-image-editor-${Date.now()}-${index}`, sourceNode, returnedNode, {
          relation: 'sequence',
          type: 'generates',
          label: 'image edit',
        })
        nextNodes.push(returnedNode)
        if (connection) nextConnections.push(connection)
        returnedNodeIds.push(nodeId)
        returnedDocumentId = doc.id
      })
      return { ...doc, nodes: nextNodes, connections: nextConnections, updatedAt: nowIso() }
    }))
    if (returnedDocumentId) setActiveId(returnedDocumentId)
    if (returnedNodeIds.length) {
      setSelectedNodeIds(returnedNodeIds)
      message.success(`Returned ${returnedNodeIds.length} edited image${returnedNodeIds.length > 1 ? 's' : ''} to canvas.`)
    }
  }, [remoteLoaded])
}
