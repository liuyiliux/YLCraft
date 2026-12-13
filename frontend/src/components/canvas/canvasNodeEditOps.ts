/* 画布图片编辑确认逻辑：从 pages/canvas/index.tsx D3-4 拆出。
   六个 handler 与原实现逐字一致；state / 提交函数通过 ctx 注入。 */
import type { MutableRefObject } from 'react'
import { saveCanvasImageAsset } from '../../api'
import {
  applyImageAdjust, buildAngleLabel, buildAnglePrompt, cropImageDataUrl,
  pickImageSizeForAspect, readImageMeta, splitImageDataUrl, upscaleImageDataUrl,
} from './canvasImageEdit'
import { canvasNodeImageUrl } from './imageReferences'
import { connectorQuarantineReason } from './generationError'
import { clonePorts, createCanvasConnection, NODE_TEMPLATES, type ConnectorOption, type TextRunMode } from './canvasHelpers'
import type { CanvasRunMessage } from './canvasRunNode'
import type { CanvasConnection, CanvasDocument, CanvasNode } from './types'
import type { CanvasImageCropRect } from './CanvasNodeCropDialog'
import type { CanvasImageMaskEditPayload } from './CanvasNodeMaskEditDialog'
import type { CanvasImageSplitParams } from './CanvasNodeSplitDialog'
import type { CanvasImageUpscaleParams } from './CanvasNodeUpscaleDialog'
import type { CanvasImageAdjustParams } from './CanvasNodeAdjustDialog'
import type { CanvasImageAngleParams } from './CanvasNodeAngleDialog'

export interface CanvasImageEditState {
  mode: 'crop' | 'mask' | 'split' | 'upscale' | 'angle' | 'adjust'
  nodeId: string
  dataUrl: string
}

export interface CanvasNodeEditContext {
  imageEditState: CanvasImageEditState | null
  activeDocumentRef: MutableRefObject<CanvasDocument | undefined>
  activeDocument: CanvasDocument | undefined
  setImageEditState: (next: CanvasImageEditState | null) => void
  commitNodesAndConnections: (doc: CanvasDocument, nodes: CanvasNode[], connections: CanvasConnection[]) => CanvasDocument
  setSelectedNodeIds: (ids: string[]) => void
  runNode: (node: CanvasNode, runMode?: TextRunMode) => Promise<boolean>
  imageConnectors: ConnectorOption[]
  message: CanvasRunMessage
}

export async function applyCropToNodeOp(ctx: CanvasNodeEditContext, crop: CanvasImageCropRect): Promise<void> {
  const { imageEditState, activeDocumentRef, activeDocument, setImageEditState, commitNodesAndConnections, setSelectedNodeIds, message, imageConnectors, runNode } = ctx
    const state = imageEditState
    const document = activeDocumentRef.current || activeDocument
    if (!state || !document) return
    const sourceNode = document.nodes.find((item) => item.id === state.nodeId)
    setImageEditState(null)
    if (!sourceNode) return
    const template = NODE_TEMPLATES.find((item) => item.type === 'image')
    if (!template) return
    try {
      const cropped = await cropImageDataUrl(state.dataUrl, crop)
      const response = await saveCanvasImageAsset({
        image_data_url: cropped.dataUrl,
        title: `${sourceNode.title} 裁剪`,
        canvas_document_id: document.id,
        canvas_node_id: sourceNode.id,
        source_asset_id: String(sourceNode.metadata?.assetId || ''),
      }) as { data?: { asset_id?: string; asset_url?: string; file_path?: string } }
      const assetId = String(response?.data?.asset_id || '')
      const assetUrl = String(response?.data?.asset_url || '')
      const url = assetUrl || cropped.dataUrl
      const width = Math.min(sourceNode.width, Math.max(220, cropped.width))
      const height = Math.max(1, Math.round(width * (cropped.height / Math.max(1, cropped.width))))
      const child: CanvasNode = {
        id: `node-image-crop-${Date.now()}`,
        type: 'image',
        title: `${sourceNode.title} 裁剪`,
        position: { x: sourceNode.position.x + sourceNode.width + 96, y: sourceNode.position.y },
        width,
        height,
        inputs: template.inputs ? clonePorts(template.inputs) : undefined,
        outputs: template.outputs ? clonePorts(template.outputs) : undefined,
        metadata: {
          imageUrl: url,
          previewUrl: url,
          assetId,
          source: 'canvas_crop',
          status: 'success',
          size: `${cropped.width}x${cropped.height}`,
          prompt: String(sourceNode.metadata?.prompt || ''),
          output: { url, assetId, source: 'canvas_crop' },
        },
      }
      const connection = createCanvasConnection(`conn-image-crop-${Date.now()}`, sourceNode, child, {
        relation: 'sequence',
        type: 'feeds',
        label: '裁剪',
      })
      commitNodesAndConnections(document, [...document.nodes, child], connection ? [...document.connections, connection] : document.connections)
      setSelectedNodeIds([child.id])
      message.success('已裁剪并新建图片节点')
    } catch (error) {
      message.error(error instanceof Error ? `裁剪失败：${error.message}` : '裁剪失败')
    }
}

  /**
   * 蒙版确认：带蒙版叠加的图存素材库 → 建「蒙版图」节点（源节点下方）+「结果」节点（源节点右侧），
   * 两条连线；点「生成」时按参考图路线跑图片节点（原图 + 蒙版图都经连线进 imageReferenceInputs）。
   * 本体后端没有 mask/inpaint 端点，这是第一刀的口径：模型靠两张参考图 + 文字描述改图。
   *
   * **别再把原图/蒙版图写进 imageReferences**：连线已经提供了这两张图，再写一份显式引用会让
   * 参考内容栏显示三个 chip（原图、蒙版图、原图），且显式那份的 × 只删元数据、连线还在，
   * 看起来「删不掉」。只有连线的图才由连线负责。
   */
export async function applyMaskEditToNodeOp(ctx: CanvasNodeEditContext, payload: CanvasImageMaskEditPayload): Promise<void> {
  const { imageEditState, activeDocumentRef, activeDocument, setImageEditState, commitNodesAndConnections, setSelectedNodeIds, message, imageConnectors, runNode } = ctx
    const state = imageEditState
    const document = activeDocumentRef.current || activeDocument
    if (!state || !document) return
    const sourceNode = document.nodes.find((item) => item.id === state.nodeId)
    setImageEditState(null)
    if (!sourceNode) return
    const template = NODE_TEMPLATES.find((item) => item.type === 'image')
    if (!template) return
    try {
      const response = await saveCanvasImageAsset({
        image_data_url: payload.maskDataUrl,
        title: `${sourceNode.title} 蒙版`,
        canvas_document_id: document.id,
        canvas_node_id: sourceNode.id,
        source_asset_id: String(sourceNode.metadata?.assetId || ''),
      }) as { data?: { asset_id?: string; asset_url?: string; file_path?: string } }
      const maskAssetId = String(response?.data?.asset_id || '')
      const maskUrl = String(response?.data?.asset_url || '') || payload.maskDataUrl
      /* 纯蒙版单独存一份：不进参考图，只在生成后把结果贴回原图时当 alpha 用。
         和「带蓝色标记的图」分开存，是因为模型看到蓝标记会想「画蓝」，而贴回需要干净的 alpha。 */
      const maskOnlyResponse = await saveCanvasImageAsset({
        image_data_url: payload.maskOnlyDataUrl,
        title: `${sourceNode.title} 蒙版选区`,
        canvas_document_id: document.id,
        canvas_node_id: sourceNode.id,
        source_asset_id: String(sourceNode.metadata?.assetId || ''),
      }) as { data?: { asset_id?: string; asset_url?: string } }
      const maskOnlyAssetId = String(maskOnlyResponse?.data?.asset_id || '')
      const maskOnlyUrl = String(maskOnlyResponse?.data?.asset_url || '') || payload.maskOnlyDataUrl
      const sourceUrl = canvasNodeImageUrl(sourceNode)
      const sourceMeta = await readImageMeta(sourceUrl).catch(() => null)
      const sourceWidth = sourceMeta?.width || 0
      const sourceHeight = sourceMeta?.height || 0
      const maskNode: CanvasNode = {
        id: `node-image-mask-${Date.now()}`,
        type: 'image',
        title: '蒙版图',
        position: { x: sourceNode.position.x, y: sourceNode.position.y + sourceNode.height + 96 },
        width: sourceNode.width,
        height: sourceNode.height,
        inputs: template.inputs ? clonePorts(template.inputs) : undefined,
        outputs: template.outputs ? clonePorts(template.outputs) : undefined,
        metadata: {
          imageUrl: maskUrl,
          previewUrl: maskUrl,
          assetId: maskAssetId,
          source: 'canvas_mask',
          status: 'success',
          output: { url: maskUrl, assetId: maskAssetId, source: 'canvas_mask' },
        },
      }
      /* 蒙版改图必须让模型出「和原图同比例」的尺寸，否则它是在另一套构图里重画，
         贴回原图会错位。当前选中的模型若只有 1K/2K 这类档位（Agnes 就是这样，1K = 1024×1024 方图），
         就换成声明了具体尺寸且比例对得上的后端；一个都找不到才退回，让用户自己选。
         声明了尺寸但「最近一次失败晚于成功」的后端要跳过——Key 失效/上游挂掉时它必然报错，
         挑中它只是把一次注定失败的请求排在前面。 */
      const maskSizeCandidates = sourceWidth && sourceHeight
        ? imageConnectors
          .map((item) => ({ item, size: pickImageSizeForAspect(item.supported_sizes, sourceWidth, sourceHeight) }))
          .filter((entry) => Boolean(entry.size)) as { item: ConnectorOption; size: string }[]
        : []
      const skippedMaskBackends = maskSizeCandidates
        .map((entry) => connectorQuarantineReason(entry.item))
        .filter(Boolean)
      const maskSizePick = maskSizeCandidates.find((entry) => !connectorQuarantineReason(entry.item))
      if (skippedMaskBackends.length) {
        message.warning({
          content: `已跳过：${skippedMaskBackends.join('；')}。${maskSizePick ? `本次改用「${maskSizePick.item.name}」` : '没有可用的同比例后端，退回当前模型（比例不一致时不会贴回原图）'}`,
          duration: 6,
        })
      }
      const maskBackendMeta = maskSizePick
        ? {
          provider: maskSizePick.item.name,
          model: maskSizePick.item.model || maskSizePick.item.default_model || '',
          size: maskSizePick.size,
        }
        : {}
      const child: CanvasNode = {
        id: `node-image-mask-result-${Date.now()}`,
        type: 'image',
        title: payload.prompt.slice(0, 32) || '蒙版改图',
        position: { x: sourceNode.position.x + sourceNode.width + 96, y: sourceNode.position.y },
        width: sourceNode.width,
        height: sourceNode.height,
        inputs: template.inputs ? clonePorts(template.inputs) : undefined,
        outputs: template.outputs ? clonePorts(template.outputs) : undefined,
        metadata: {
          status: 'ready',
          /* 提示词只负责「让模型在标记区画对」；标记区外靠生成后的像素合成兜底，
             但措辞仍要收紧——模型把「肤色」当全身属性，不写死它就会把手的肤色一起改。 */
          prompt: `只改这张图里蓝色标记的区域：${payload.prompt}。标记区域以外的一切都保持参考图 1 原样——手和手臂、脖子、头发、衣服、首饰、背景、构图都不要改动，标记区外的肤色必须与原图完全一致。`,
          source: 'canvas_mask_edit',
          ...maskBackendMeta,
          /* 生成落地时按这份蒙版贴回原图：蒙版外 100% 用原图像素（手一定不变）。 */
          maskComposite: sourceWidth && sourceHeight
            ? {
              baseUrl: sourceUrl,
              baseAssetId: String(sourceNode.metadata?.assetId || ''),
              maskUrl: maskOnlyUrl,
              maskAssetId: maskOnlyAssetId,
              width: sourceWidth,
              height: sourceHeight,
            }
            : undefined,
        },
      }
      const connections = [
        createCanvasConnection(`conn-mask-source-${Date.now()}`, sourceNode, child, { relation: 'reference', type: 'references', label: '原图' }),
        createCanvasConnection(`conn-mask-overlay-${Date.now()}`, maskNode, child, { relation: 'reference', type: 'references', label: '蒙版图' }),
      ].filter((item): item is CanvasConnection => Boolean(item))
      commitNodesAndConnections(document, [...document.nodes, maskNode, child], [...document.connections, ...connections])
      setSelectedNodeIds([child.id])
      const maskHint = maskSizePick
        ? `「${maskSizePick.item.name}」按 ${maskSizePick.size} 生成，标记区外像素原样保留`
        : '当前模型只出固定比例，标记区外无法保证（换支持同比例尺寸的模型可解决）'
      message.success({
        content: `${payload.generate ? '已建蒙版图与结果节点，开始生成' : '已导出蒙版图与结果节点'} · ${maskHint}`,
        duration: 5,
      })
      if (payload.generate) await runNode(child)
    } catch (error) {
      message.error(error instanceof Error ? `蒙版处理失败：${error.message}` : '蒙版处理失败')
    }
}

  /**
   * 切分确认：每片存素材库 → 源节点右侧按原图网格建 N 个图片子节点 + N 条连线（参考项目口径）。
   * 顺序上传并给进度：最多 36 片，并发会把素材库接口打爆。
   */
export async function applySplitToNodeOp(ctx: CanvasNodeEditContext, params: CanvasImageSplitParams): Promise<void> {
  const { imageEditState, activeDocumentRef, activeDocument, setImageEditState, commitNodesAndConnections, setSelectedNodeIds, message, imageConnectors, runNode } = ctx
    const state = imageEditState
    const document = activeDocumentRef.current || activeDocument
    if (!state || !document) return
    const sourceNode = document.nodes.find((item) => item.id === state.nodeId)
    setImageEditState(null)
    if (!sourceNode) return
    const template = NODE_TEMPLATES.find((item) => item.type === 'image')
    if (!template) return
    const messageKey = `canvas-split-${Date.now()}`
    try {
      const pieces = await splitImageDataUrl(state.dataUrl, params)
      if (!pieces.length) {
        message.warning('没有可切分的区域')
        return
      }
      const total = pieces.length
      const gap = 16
      const columns = Math.max(1, params.columns)
      const rows = Math.max(1, params.rows)
      const cellWidth = Math.max(120, Math.round(sourceNode.width / columns))
      const cellHeight = Math.max(90, Math.round(sourceNode.height / rows))
      const startX = sourceNode.position.x + sourceNode.width + 96
      const startY = sourceNode.position.y
      message.loading({ content: `正在切分并上传 0/${total}`, key: messageKey, duration: 0 })
      const children: CanvasNode[] = []
      const connections: CanvasConnection[] = []
      for (let index = 0; index < pieces.length; index += 1) {
        const piece = pieces[index]
        const response = await saveCanvasImageAsset({
          image_data_url: piece.dataUrl,
          title: `${sourceNode.title} ${piece.row + 1}-${piece.column + 1}`,
          canvas_document_id: document.id,
          canvas_node_id: sourceNode.id,
          source_asset_id: String(sourceNode.metadata?.assetId || ''),
        }) as { data?: { asset_id?: string; asset_url?: string; file_path?: string } }
        const assetId = String(response?.data?.asset_id || '')
        const assetUrl = String(response?.data?.asset_url || '')
        const url = assetUrl || piece.dataUrl
        const child: CanvasNode = {
          id: `node-image-split-${Date.now()}-${index}`,
          type: 'image',
          title: `${sourceNode.title} ${piece.row + 1}-${piece.column + 1}`,
          position: {
            x: startX + piece.column * (cellWidth + gap),
            y: startY + piece.row * (cellHeight + gap),
          },
          width: cellWidth,
          height: cellHeight,
          inputs: template.inputs ? clonePorts(template.inputs) : undefined,
          outputs: template.outputs ? clonePorts(template.outputs) : undefined,
          metadata: {
            imageUrl: url,
            previewUrl: url,
            assetId,
            source: 'canvas_split',
            status: 'success',
            size: `${piece.width}x${piece.height}`,
            prompt: String(sourceNode.metadata?.prompt || ''),
            output: { url, assetId, source: 'canvas_split' },
          },
        }
        children.push(child)
        const connection = createCanvasConnection(`conn-image-split-${Date.now()}-${index}`, sourceNode, child, {
          relation: 'sequence',
          type: 'feeds',
          label: '切分',
        })
        if (connection) connections.push(connection)
        message.loading({ content: `正在切分并上传 ${index + 1}/${total}`, key: messageKey, duration: 0 })
      }
      commitNodesAndConnections(document, [...document.nodes, ...children], [...document.connections, ...connections])
      setSelectedNodeIds(children.map((item) => item.id))
      message.success({ content: `已切分为 ${children.length} 个子节点`, key: messageKey })
    } catch (error) {
      message.error({
        content: error instanceof Error ? `切分失败：${error.message}` : '切分失败',
        key: messageKey,
      })
    }
}

export async function applyUpscaleToNodeOp(ctx: CanvasNodeEditContext, params: CanvasImageUpscaleParams): Promise<void> {
  const { imageEditState, activeDocumentRef, activeDocument, setImageEditState, commitNodesAndConnections, setSelectedNodeIds, message, imageConnectors, runNode } = ctx
    const state = imageEditState
    const document = activeDocumentRef.current || activeDocument
    if (!state || !document) return
    const sourceNode = document.nodes.find((item) => item.id === state.nodeId)
    setImageEditState(null)
    if (!sourceNode) return
    const template = NODE_TEMPLATES.find((item) => item.type === 'image')
    if (!template) return
    try {
      const upscaled = await upscaleImageDataUrl(state.dataUrl, params)
      const response = await saveCanvasImageAsset({
        image_data_url: upscaled.dataUrl,
        title: `${sourceNode.title} 放大`,
        canvas_document_id: document.id,
        canvas_node_id: sourceNode.id,
        source_asset_id: String(sourceNode.metadata?.assetId || ''),
      }) as { data?: { asset_id?: string; asset_url?: string; file_path?: string } }
      const assetId = String(response?.data?.asset_id || '')
      const assetUrl = String(response?.data?.asset_url || '')
      const url = assetUrl || upscaled.dataUrl
      const width = Math.min(sourceNode.width, Math.max(220, upscaled.width))
      const height = Math.max(1, Math.round(width * (upscaled.height / Math.max(1, upscaled.width))))
      const child: CanvasNode = {
        id: `node-image-upscale-${Date.now()}`,
        type: 'image',
        title: `${sourceNode.title} 放大`,
        position: { x: sourceNode.position.x + sourceNode.width + 96, y: sourceNode.position.y },
        width,
        height,
        inputs: template.inputs ? clonePorts(template.inputs) : undefined,
        outputs: template.outputs ? clonePorts(template.outputs) : undefined,
        metadata: {
          imageUrl: url,
          previewUrl: url,
          assetId,
          source: 'canvas_upscale',
          status: 'success',
          size: `${upscaled.width}x${upscaled.height}`,
          prompt: String(sourceNode.metadata?.prompt || ''),
          output: { url, assetId, source: 'canvas_upscale' },
        },
      }
      const connection = createCanvasConnection(`conn-image-upscale-${Date.now()}`, sourceNode, child, {
        relation: 'sequence',
        type: 'feeds',
        label: '放大',
      })
      commitNodesAndConnections(document, [...document.nodes, child], connection ? [...document.connections, connection] : document.connections)
      setSelectedNodeIds([child.id])
      message.success(`已放大到 ${upscaled.width}x${upscaled.height} 并新建图片节点`)
    } catch (error) {
      message.error(error instanceof Error ? `放大失败：${error.message}` : '放大失败')
    }
}

  /**
   * 本地调整确认（第三刀）：旋转/翻转/滤镜/改尺寸都是纯 canvas，不花钱。
   * 落点和裁剪/放大一致：结果存素材库 → 右侧新建图片节点 + 连线，原图不动。
   */
export async function applyAdjustToNodeOp(ctx: CanvasNodeEditContext, params: CanvasImageAdjustParams): Promise<void> {
  const { imageEditState, activeDocumentRef, activeDocument, setImageEditState, commitNodesAndConnections, setSelectedNodeIds, message, imageConnectors, runNode } = ctx
    const state = imageEditState
    const document = activeDocumentRef.current || activeDocument
    if (!state || !document) return
    const sourceNode = document.nodes.find((item) => item.id === state.nodeId)
    setImageEditState(null)
    if (!sourceNode) return
    const template = NODE_TEMPLATES.find((item) => item.type === 'image')
    if (!template) return
    try {
      const adjusted = await applyImageAdjust(state.dataUrl, params)
      const response = await saveCanvasImageAsset({
        image_data_url: adjusted.dataUrl,
        title: `${sourceNode.title} 调整`,
        canvas_document_id: document.id,
        canvas_node_id: sourceNode.id,
        source_asset_id: String(sourceNode.metadata?.assetId || ''),
      }) as { data?: { asset_id?: string; asset_url?: string; file_path?: string } }
      const assetId = String(response?.data?.asset_id || '')
      const assetUrl = String(response?.data?.asset_url || '')
      const url = assetUrl || adjusted.dataUrl
      const width = Math.min(sourceNode.width, Math.max(220, adjusted.width))
      const height = Math.max(1, Math.round(width * (adjusted.height / Math.max(1, adjusted.width))))
      const child: CanvasNode = {
        id: `node-image-adjust-${Date.now()}`,
        type: 'image',
        title: `${sourceNode.title} 调整`,
        position: { x: sourceNode.position.x + sourceNode.width + 96, y: sourceNode.position.y },
        width,
        height,
        inputs: template.inputs ? clonePorts(template.inputs) : undefined,
        outputs: template.outputs ? clonePorts(template.outputs) : undefined,
        metadata: {
          imageUrl: url,
          previewUrl: url,
          assetId,
          source: 'canvas_adjust',
          status: 'success',
          size: `${adjusted.width}x${adjusted.height}`,
          prompt: String(sourceNode.metadata?.prompt || ''),
          output: { url, assetId, source: 'canvas_adjust' },
        },
      }
      const connection = createCanvasConnection(`conn-image-adjust-${Date.now()}`, sourceNode, child, {
        relation: 'sequence',
        type: 'feeds',
        label: '调整',
      })
      commitNodesAndConnections(document, [...document.nodes, child], connection ? [...document.connections, connection] : document.connections)
      setSelectedNodeIds([child.id])
      message.success(`已调整并新建图片节点（${adjusted.width}x${adjusted.height}）`)
    } catch (error) {
      message.error(error instanceof Error ? `调整失败：${error.message}` : '调整失败')
    }
}

  /**
   * 多角度确认：只建「结果」节点（原图经连线进参考 + 角度提示词），**不自动跑生成**
   * ——2026-12-05 用户拍板：先让人看清提示词，点运行才花钱。
   * 同蒙版：图只靠连线提供，不再往 imageReferences 里塞一份（否则参考内容栏出现重复 chip）。
   */
export function applyAngleToNodeOp(ctx: CanvasNodeEditContext, params: CanvasImageAngleParams): void {
  const { imageEditState, activeDocumentRef, activeDocument, setImageEditState, commitNodesAndConnections, setSelectedNodeIds, message, imageConnectors, runNode } = ctx
    const state = imageEditState
    const document = activeDocumentRef.current || activeDocument
    if (!state || !document) return
    const sourceNode = document.nodes.find((item) => item.id === state.nodeId)
    setImageEditState(null)
    if (!sourceNode) return
    const template = NODE_TEMPLATES.find((item) => item.type === 'image')
    if (!template) return
    const child: CanvasNode = {
      id: `node-image-angle-${Date.now()}`,
      type: 'image',
      title: buildAngleLabel(params),
      position: { x: sourceNode.position.x + sourceNode.width + 96, y: sourceNode.position.y },
      width: sourceNode.width,
      height: sourceNode.height,
      inputs: template.inputs ? clonePorts(template.inputs) : undefined,
      outputs: template.outputs ? clonePorts(template.outputs) : undefined,
      metadata: {
        status: 'ready',
        prompt: buildAnglePrompt(params),
        source: 'canvas_angle',
      },
    }
    const connection = createCanvasConnection(`conn-image-angle-${Date.now()}`, sourceNode, child, {
      relation: 'reference',
      type: 'references',
      label: '原图',
    })
    commitNodesAndConnections(document, [...document.nodes, child], connection ? [...document.connections, connection] : document.connections)
    setSelectedNodeIds([child.id])
    message.success('已建多角度节点，点节点的运行才会生成')
}

