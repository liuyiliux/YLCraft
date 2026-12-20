/* 选中节点自动滚入视野：检查器展开且非紧凑模式时，选中节点若超出 surface 左右边界，
   平移视口让它可见。从 pages/canvas/index.tsx 的 keepCanvasNodeVisible 函数 + 联动 effect
   原样迁出，setDocuments/ref/触发条件通过参数注入。 */
import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { nowIso } from './canvasHelpers'
import type { CanvasDocument } from './types'

export function useCanvasNodeVisibility(options: {
  documentsRef: MutableRefObject<CanvasDocument[]>
  activeDocumentRef: MutableRefObject<CanvasDocument | undefined>
  setDocuments: Dispatch<SetStateAction<CanvasDocument[]>>
  selectedNodeId: string | undefined
  inspectorExpanded: boolean
  canvasCompact: boolean
}) {
  const { documentsRef, activeDocumentRef, setDocuments, selectedNodeId, inspectorExpanded, canvasCompact } = options

  const keepCanvasNodeVisible = (nodeId: string) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const document = activeDocumentRef.current
        const node = document?.nodes.find((item) => item.id === nodeId)
        const surface = window.document.querySelector<HTMLElement>('[data-canvas-surface]')
        if (!document || !node || !surface) return
        const viewport = document.viewport
        const left = viewport.x + node.position.x * viewport.k
        const right = left + node.width * viewport.k
        const leftEdge = 28
        const rightEdge = surface.clientWidth - 28
        let deltaX = 0
        if (right > rightEdge) deltaX = rightEdge - right
        if (left + deltaX < leftEdge) deltaX = leftEdge - left
        if (Math.abs(deltaX) <= 1) return
        const nextDocument = { ...document, viewport: { ...viewport, x: viewport.x + Math.round(deltaX) }, updatedAt: nowIso() }
        setDocuments((documents) => {
          const next = documents.map((item) => (item.id === document.id ? nextDocument : item))
          documentsRef.current = next
          activeDocumentRef.current = nextDocument
          return next
        })
      })
    })
  }

  useEffect(() => {
    if (selectedNodeId && inspectorExpanded && !canvasCompact) keepCanvasNodeVisible(selectedNodeId)
  }, [canvasCompact, inspectorExpanded, selectedNodeId])
}
