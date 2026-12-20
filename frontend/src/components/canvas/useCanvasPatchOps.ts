/* 节点/连线/输入项的 patch 操作集：从 pages/canvas/index.tsx 的 patchNodeMetadata /
   patchConnection / removeNodeInput / patchConnectionMetadata / patchNodeTitle 五个函数
   原样迁出。它们共享同一组 ref + setter 依赖，全部通过参数注入，函数体逐字不变。 */
import { type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { cloneDocument, nowIso } from './canvasHelpers'
import { nodeLabel } from './canvasParts'
import type { CanvasConnection, CanvasDocument, CanvasResourceInput } from './types'

export function useCanvasPatchOps(options: {
  documentsRef: MutableRefObject<CanvasDocument[]>
  activeDocumentRef: MutableRefObject<CanvasDocument | undefined>
  activeId: string
  activeDocument: CanvasDocument | undefined
  setDocuments: Dispatch<SetStateAction<CanvasDocument[]>>
  setHistoryPast: Dispatch<SetStateAction<CanvasDocument[]>>
  setHistoryFuture: Dispatch<SetStateAction<CanvasDocument[]>>
  patchActiveDocument: (patch: Partial<CanvasDocument>, options?: { history?: boolean }) => void
}) {
  const {
    documentsRef,
    activeDocumentRef,
    activeId,
    activeDocument,
    setDocuments,
    setHistoryPast,
    setHistoryFuture,
    patchActiveDocument,
  } = options

  const patchNodeMetadata = (
    nodeId: string,
    metadataPatch: Record<string, unknown>,
    options: { history?: boolean } = {},
  ) => {
    const targetDocId = activeDocumentRef.current?.id || activeId
    if (!targetDocId) return
    setDocuments((prev) => {
      const target = prev.find((doc) => doc.id === targetDocId)
      if (!target) return prev
      const nextDocument = {
        ...target,
        nodes: target.nodes.map((node) => (
          node.id === nodeId
            ? { ...node, metadata: { ...(node.metadata || {}), ...metadataPatch } }
            : node
        )),
        updatedAt: nowIso(),
      }
      if (options.history) {
        setHistoryPast((history) => [...history.slice(-39), cloneDocument(target)])
        setHistoryFuture([])
      }
      const next = prev.map((doc) => (doc.id === targetDocId ? nextDocument : doc))
      documentsRef.current = next
      activeDocumentRef.current = nextDocument
      return next
    })
  }

  const patchConnection = (
    connectionId: string,
    patch: Partial<CanvasConnection>,
    options: { history?: boolean } = {},
  ) => {
    const targetDocId = activeDocumentRef.current?.id || activeId
    if (!targetDocId) return
    setDocuments((prev) => {
      const target = prev.find((doc) => doc.id === targetDocId)
      if (!target) return prev
      const nextDocument = {
        ...target,
        connections: target.connections.map((connection) => (
          connection.id === connectionId
            ? {
              ...connection,
              ...patch,
              metadata: patch.metadata
                ? { ...(connection.metadata || {}), ...patch.metadata }
                : connection.metadata,
            }
            : connection
        )),
        updatedAt: nowIso(),
      }
      if (options.history) {
        setHistoryPast((history) => [...history.slice(-39), cloneDocument(target)])
        setHistoryFuture([])
      }
      const next = prev.map((doc) => (doc.id === targetDocId ? nextDocument : doc))
      documentsRef.current = next
      activeDocumentRef.current = nextDocument
      return next
    })
  }

  const removeNodeInput = (input: CanvasResourceInput) => {
    if (!input.connectionId) return
    const runtimeDocument = activeDocumentRef.current
    if (!runtimeDocument) return
    const nextDocument = {
      ...runtimeDocument,
      connections: runtimeDocument.connections.filter((connection) => connection.id !== input.connectionId),
      updatedAt: nowIso(),
    }
    setHistoryPast((history) => [...history.slice(-39), cloneDocument(runtimeDocument)])
    setHistoryFuture([])
    const next = documentsRef.current.map((document) => document.id === nextDocument.id ? nextDocument : document)
    documentsRef.current = next
    activeDocumentRef.current = nextDocument
    setDocuments(next)
  }

  const patchConnectionMetadata = (
    connectionId: string,
    metadataPatch: Record<string, unknown>,
    options: { history?: boolean } = {},
  ) => patchConnection(connectionId, {
    metadata: metadataPatch,
  }, options)

  const patchNodeTitle = (nodeId: string, title: string) => {
    if (!activeDocument) return
    patchActiveDocument({
      nodes: activeDocument.nodes.map((node) => (
        node.id === nodeId ? { ...node, title: title || nodeLabel(node.type) } : node
      )),
    })
  }

  return {
    patchNodeMetadata,
    patchConnection,
    removeNodeInput,
    patchConnectionMetadata,
    patchNodeTitle,
  }
}
