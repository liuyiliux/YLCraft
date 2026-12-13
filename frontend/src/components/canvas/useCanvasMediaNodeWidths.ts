/* 图片/视频节点显示宽度：按素材自然宽高比 × 节点高度（参考项目 naturalWidth/naturalHeight 口径）。
   img/video 用 contain 完整显示，卡片不留黑边。只改显示、不改持久化的 node.width/height；
   连线锚点由 Surface 的 DOM 实测自动跟随，避免硬算。
   视频首帧如果是图片（mediaKind=image），走 img 探测，跟图片节点同口径。
   从 pages/canvas/index.tsx 的 useEffect 原样迁出（D3 第 2 步：副作用收口）。 */
import { useEffect, useRef, useState } from 'react'
import {
  buildCanvasNodeInputs, inputsForTargetPort, mediaKindFromUrl, type CanvasAssetKind,
} from './canvasHelpers'
import { canvasNodeImageUrl } from './imageReferences'
import type { CanvasDocument } from './types'

export function useCanvasMediaNodeWidths(activeDocument: CanvasDocument | undefined) {
  const [mediaNodeDisplayWidths, setMediaNodeDisplayWidths] = useState<Record<string, number>>({})
  const mediaRatioCacheRef = useRef<Map<string, number>>(new Map())

  useEffect(() => {
    const nodes = activeDocument?.nodes || []
    const validIds = new Set<string>()
    nodes.forEach((node) => {
      const isImageCard = node.type === 'image' || node.type === 'image_transform'
      const isVideoCard = node.type === 'video'
      if (!isImageCard && !isVideoCard) return
      /* 镜头卡（分镜流）宽度由 3 列网格决定，不能跟着图片比例走：
         实测 9:16 图按高度反推会得到 355px 宽，比网格给的 300 宽 55px，
         相邻两张卡直接压在一起、序号角标被后一张卡盖掉（2026-12-09 无头实测）。
         宽度固定后图片走 objectFit: contain，比例正确、最多留细边。 */
      if (node.metadata && (node.metadata as Record<string, unknown>).shot) return
      const meta = node.metadata || {}
      let url = ''
      let probeKind: 'image' | 'video' = 'image'
      if (isVideoCard) {
        const kind = String(meta.mediaKind || meta.assetKind || '').toLowerCase() as CanvasAssetKind
        const upstream = buildCanvasNodeInputs(node.id, activeDocument)
          .find((input) => (input.type === 'video' || input.type === 'audio' || input.type === 'asset') && input.url)?.url || ''
        url = String(meta.content || meta.url || meta.previewUrl || (meta.output as any)?.url || upstream || '')
        probeKind = (kind || mediaKindFromUrl(url, 'video')) === 'video' ? 'video' : 'image'
      } else {
        url = canvasNodeImageUrl(node) || String(meta.previewUrl || (meta.output as any)?.url || '')
        /* 图片处理节点自身还没结果时，卡片显示的是 source 输入图（见 transformPreviewUrl），
           宽度探测必须用同一张图，否则取不到 url 就退回模板固定宽度 → 卡片左右留空白。 */
        if (!url && node.type === 'image_transform') {
          const sourceInput = inputsForTargetPort(buildCanvasNodeInputs(node.id, activeDocument), 'source')
            .find((input) => input.type === 'image' && input.url)
          url = sourceInput?.url || ''
        }
      }
      if (!url) return
      validIds.add(node.id)
      const apply = (ratio: number) => {
        if (!Number.isFinite(ratio) || ratio <= 0) return
        /* 视频卡有 12px 内边距 + 2px 边框（左右共 28px），图片卡是透明直出无内边距。
           宽度补回卡壳尺寸，<video> 的 contain 内容区才能跟素材比例严丝合缝。 */
        const chrome = isVideoCard ? 28 : 0
        const width = Math.max(80, Math.round((node.height || 220) * ratio)) + chrome
        setMediaNodeDisplayWidths((prev) => (prev[node.id] === width ? prev : { ...prev, [node.id]: width }))
      }
      const cached = mediaRatioCacheRef.current.get(url)
      if (cached) { apply(cached); return }
      if (probeKind === 'video') {
        const probe = document.createElement('video')
        probe.preload = 'metadata'
        probe.muted = true
        probe.onloadedmetadata = () => {
          if (!probe.videoWidth || !probe.videoHeight) return
          const ratio = probe.videoWidth / probe.videoHeight
          mediaRatioCacheRef.current.set(url, ratio)
          apply(ratio)
        }
        probe.src = url
      } else {
        const probe = document.createElement('img')
        probe.onload = () => {
          if (!probe.naturalWidth || !probe.naturalHeight) return
          const ratio = probe.naturalWidth / probe.naturalHeight
          mediaRatioCacheRef.current.set(url, ratio)
          apply(ratio)
        }
        probe.src = url
      }
    })
    setMediaNodeDisplayWidths((prev) => {
      const next: Record<string, number> = {}
      let changed = false
      Object.keys(prev).forEach((id) => {
        if (validIds.has(id)) next[id] = prev[id]
        else changed = true
      })
      return changed ? next : prev
    })
  }, [activeDocument?.nodes, activeDocument?.connections])

  return { mediaNodeDisplayWidths }
}
