import type { CanvasImageReference, CanvasNode, CanvasResourceInput } from './types'

export function canvasNodeImageUrl(node: CanvasNode) {
  const meta = node.metadata || {}
  const output = meta.output && typeof meta.output === 'object' ? meta.output as Record<string, any> : {}
  return String(meta.imageUrl || meta.previewUrl || output.urls?.[0] || output.url || '')
}

export function isImageLikeCanvasNode(node: CanvasNode) {
  const meta = node.metadata || {}
  const mediaKind = String(meta.mediaKind || meta.assetKind || '').toLowerCase()
  const assetType = String(meta.assetType || '').toLowerCase()
  return node.type === 'image' || node.type === 'image_transform' || mediaKind === 'image' || assetType.includes('image')
}

export function readCanvasImageReferences(meta: Record<string, unknown> | undefined): CanvasImageReference[] {
  if (!Array.isArray(meta?.imageReferences)) return []
  return meta.imageReferences.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const reference = item as Partial<CanvasImageReference>
    const url = String(reference.url || '').trim()
    const title = String(reference.title || '').trim()
    if (!url || !title) return []
    return [{
      id: String(reference.id || `${reference.source || 'asset'}:${reference.assetId || reference.sourceNodeId || url}`),
      title,
      url,
      assetId: reference.assetId ? String(reference.assetId) : undefined,
      sourceNodeId: reference.sourceNodeId ? String(reference.sourceNodeId) : undefined,
      source: reference.source === 'canvas' ? 'canvas' : 'asset',
    }]
  })
}

export function canvasImageReferenceKey(reference: Pick<CanvasImageReference, 'assetId' | 'sourceNodeId' | 'url'>) {
  if (reference.assetId) return `asset:${reference.assetId}`
  if (reference.sourceNodeId) return `canvas:${reference.sourceNodeId}`
  return `url:${reference.url}`
}

/**
 * 同一张图有三种身份：素材 ID / 来源节点 / 地址。**只要任一身份相同就是同一张图。**
 *
 * 为什么不能只用 `canvasImageReferenceKey` 单值比较：显式参考（imageReferences）能拿到
 * `sourceNodeId`（key = canvas:xxx），而从连线推导出来的上游输入只有 assetId 或 url
 * （key = asset:xxx / url:xxx）。蒙版结果节点同时有「原图连线」和「原图显式参考」时，
 * 两侧 key 永远对不上 → 参考内容栏多出一个重复的「图片节点 N」。
 */
export function canvasImageReferenceIdentities(
  reference: Pick<CanvasImageReference, 'assetId' | 'sourceNodeId' | 'url'> & { nodeId?: string },
) {
  const identities: string[] = []
  if (reference.assetId) identities.push(`asset:${reference.assetId}`)
  const nodeId = reference.sourceNodeId || reference.nodeId
  if (nodeId) identities.push(`canvas:${nodeId}`)
  if (reference.url) identities.push(`url:${reference.url}`)
  return identities
}

export function canvasImageReferenceOptions(nodes: CanvasNode[], currentNodeId: string): CanvasImageReference[] {
  return nodes.flatMap((node) => {
    if (node.id === currentNodeId) return []
    const url = canvasNodeImageUrl(node)
    if (!url || !isImageLikeCanvasNode(node)) return []
    const output = node.metadata?.output && typeof node.metadata.output === 'object'
      ? node.metadata.output as Record<string, unknown>
      : {}
    return [{
      id: `canvas:${node.id}`,
      title: node.title,
      url,
      assetId: String(node.metadata?.assetId || output.assetId || '') || undefined,
      sourceNodeId: node.id,
      source: 'canvas' as const,
    }]
  })
}

export function imageReferenceInputs(node: CanvasNode, inputs: CanvasResourceInput[]): CanvasResourceInput[] {
  const references: CanvasResourceInput[] = []
  const seen = new Set<string>()
  const append = (input: CanvasResourceInput) => {
    const key = input.assetId ? `asset:${input.assetId}` : input.url ? `url:${input.url}` : `node:${input.nodeId}`
    if (seen.has(key)) return
    seen.add(key)
    references.push(input)
  }

  /* 2026-11-26 用户对齐参考项目：**不再把节点自身的图默认当参考**——
     参考只来自「参考内容」栏（显式 imageReferences）与上游连线。
     自身图要当参考需用户显式添加（+ 素材库/当前画布）。 */
  /* 连线已经覆盖的节点，其显式参考跳过：否则同一张图会被算两份（显式那份的 URL 写法常和
     连线侧不同，单靠 assetId/url 去重对不上，模型就收到两张几乎一样的参考图）。 */
  const connectedNodeIds = new Set(
    inputs.filter((input) => input.type === 'image' && input.url).map((input) => input.nodeId),
  )
  readCanvasImageReferences(node.metadata).forEach((reference) => {
    if (reference.sourceNodeId && connectedNodeIds.has(reference.sourceNodeId)) return
    append({
      nodeId: reference.sourceNodeId || `asset:${reference.id}`,
      type: 'image',
      title: reference.title,
      url: reference.url,
      assetId: reference.assetId,
      value: reference,
    })
  })

  inputs.filter((input) => input.type === 'image' && input.url).forEach(append)
  return references
}
