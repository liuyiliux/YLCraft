/* 对比查看：画布上 ≥2 张图时可选 A/B 对比，默认 A=当前选中图、B=其上游图。
   从 pages/canvas/index.tsx 的两个 useMemo 原样迁出，依赖通过参数注入。 */
import { useMemo } from 'react'
import { canvasNodeImageUrl } from './imageReferences'
import type { CanvasCompareImage } from './CanvasImageCompareDialog'
import type { CanvasDocument } from './types'

export function useCanvasCompareImages(options: {
  activeDocument: CanvasDocument | undefined
  selectedNodeIds: string[]
}) {
  const { activeDocument, selectedNodeIds } = options

  const compareImages = useMemo<CanvasCompareImage[]>(() => {
    if (!activeDocument) return []
    return activeDocument.nodes
      .map((node) => ({
        id: node.id,
        url: canvasNodeImageUrl(node) || '',
        title: node.title || node.type,
      }))
      .filter((item) => Boolean(item.url))
  }, [activeDocument])

  const compareDefaults = useMemo<{ beforeId?: string; afterId?: string }>(() => {
    if (!compareImages.length) return {}
    const anchor = compareImages.find((item) => item.id === selectedNodeIds[0]) || compareImages[0]
    const inImages = new Set(compareImages.map((item) => item.id))
    const upstream = activeDocument?.connections.find(
      (connection) => connection.toNodeId === anchor.id && inImages.has(connection.fromNodeId),
    )
    const afterId = upstream?.fromNodeId || compareImages.find((item) => item.id !== anchor.id)?.id
    return { beforeId: anchor.id, afterId }
  }, [activeDocument, compareImages, selectedNodeIds])

  return { compareImages, compareDefaults }
}
