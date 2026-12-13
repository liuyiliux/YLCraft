/* 分镜生成、素材落库/下载、图片与媒体上传、Prompt 参考应用：从 index.tsx D3-4 拆出。
   十一个函数与原实现逐字一致；文档/弹窗 state 与文件 input ref 通过 ctx 注入。 */
import type { MutableRefObject } from 'react'
import { getAsset, saveCanvasImageAsset, type ImagePromptReference } from '../../api'
import { assetPreviewUrl } from '../../utils/downloadAsset'
import {
  buildCanvasNodeInputs, canvasAssetKindLabel, clonePorts, inputsForTargetPort,
  mediaKindFromFile, NODE_TEMPLATES, nowIso, readFileAsDataUrl,
} from './canvasHelpers'
import {
  canvasImageReferenceKey, canvasNodeImageUrl, readCanvasImageReferences,
} from './imageReferences'
import type { AiShot } from './CanvasNodeAiSplitDialog'
import type { PromptReferenceAction } from '../prompt-library/PromptReferencePicker'
import type { CanvasRunMessage } from './canvasRunNode'
import type { CanvasDocument, CanvasNode } from './types'

export interface CanvasAssetOpsContext {
  activeDocument: CanvasDocument | undefined
  activeDocumentRef: MutableRefObject<CanvasDocument | undefined>
  selectedNodeIds: string[]
  editingNode: CanvasNode | null
  promptReferenceTargetNodeId: string | null
  imageUploadTargetRef: MutableRefObject<string>
  imageUploadInputRef: MutableRefObject<HTMLInputElement | null>
  mediaUploadTargetRef: MutableRefObject<{ nodeId: string; kind: 'video' | 'audio' | 'reference' } | null>
  mediaUploadInputRef: MutableRefObject<HTMLInputElement | null>
  patchActiveDocument: (patch: Partial<CanvasDocument>, options?: { history?: boolean }) => void
  patchNodeMetadata: (nodeId: string, patch: Record<string, unknown>, options?: { history?: boolean }) => void
  setSelectedNodeIds: (ids: string[]) => void
  setAiSplitNodeId: (id: string | null) => void
  setPromptReferencePickerOpen: (open: boolean) => void
  setPromptReferenceTargetNodeId: (id: string | null) => void
  message: CanvasRunMessage
}

export function createStoryboardNodesOp(ctx: CanvasAssetOpsContext, sourceNode: CanvasNode, shots: AiShot[]) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, editingNode, promptReferenceTargetNodeId, imageUploadTargetRef, imageUploadInputRef, mediaUploadTargetRef, mediaUploadInputRef, patchActiveDocument, patchNodeMetadata, setSelectedNodeIds, setAiSplitNodeId, setPromptReferencePickerOpen, setPromptReferenceTargetNodeId, message } = ctx
    if (!activeDocument || !shots.length) return
    const imageTemplate = NODE_TEMPLATES.find((item) => item.type === 'image')
    const textTemplate = NODE_TEMPLATES.find((item) => item.type === 'text')
    const COLUMNS = 3
    const CARD_WIDTH = 300
    const GAP = 24
    const GAP_X = 120
    const GAP_Y = 48
    const startX = sourceNode.position.x + sourceNode.width + GAP_X
    const startY = sourceNode.position.y
    const groupId = `shot-${Date.now()}`

    /* 卡高按画幅走（9:16 的卡比 16:9 高），同一行的卡取该行最大值，
       否则网格会参差；夹在 260–560 之间，避免极端比例把画布撑爆。 */
    const cardHeightOf = (shot: AiShot) => {
      const match = String(shot.resolution || '').match(/(\d{1,5})\s*[x×:：]\s*(\d{1,5})/)
      if (!match) return 400
      const width = Number(match[1])
      const height = Number(match[2])
      if (!width || !height) return 400
      return Math.max(260, Math.min(560, Math.round((CARD_WIDTH * height) / width)))
    }
    const rowHeights: number[] = []
    shots.forEach((shot, index) => {
      const row = Math.floor(index / COLUMNS)
      rowHeights[row] = Math.max(rowHeights[row] || 0, cardHeightOf(shot))
    })

    const cards: CanvasNode[] = shots.map((shot, index) => {
      const row = Math.floor(index / COLUMNS)
      const column = index % COLUMNS
      const rowOffset = rowHeights.slice(0, row).reduce((sum, height) => sum + height + GAP, 0)
      return {
        id: `node-shot-${Date.now()}-${index}`,
        type: 'image',
        title: shot.title || `镜 ${index + 1}`,
        position: {
          x: Math.round(startX + column * (CARD_WIDTH + GAP)),
          y: Math.round(startY + rowOffset),
        },
        width: CARD_WIDTH,
        height: rowHeights[row],
        inputs: imageTemplate?.inputs ? clonePorts(imageTemplate.inputs) : undefined,
        outputs: imageTemplate?.outputs ? clonePorts(imageTemplate.outputs) : undefined,
        metadata: {
          status: 'ready',
          source: 'storyboard_split',
          prompt: shot.content,
          shot: {
            groupId,
            index: index + 1,
            duration: shot.duration ?? null,
            resolution: shot.resolution || '',
            framing: shot.framing || '',
            sourceNodeId: sourceNode.id,
          },
        },
      }
    })

    /* 分镜表：文本节点 + Markdown 表格（可复制、可再喂给下游），不做新节点类型。 */
    const tableRows = shots.map((shot, index) => {
      const cells = [
        `镜 ${index + 1}`,
        shot.framing || '—',
        shot.duration != null ? `${shot.duration}s` : '—',
        shot.resolution || '—',
        shot.content.replace(/\|/g, '｜').replace(/\s*\n\s*/g, ' '),
      ]
      return `| ${cells.join(' | ')} |`
    })
    const tableContent = [
      `分镜表 · ${shots.length} 镜`,
      '',
      '| 镜号 | 景别 | 时长 | 画幅 | 画面 |',
      '| --- | --- | --- | --- | --- |',
      ...tableRows,
    ].join('\n')
    const gridWidth = COLUMNS * CARD_WIDTH + (COLUMNS - 1) * GAP
    const gridHeight = rowHeights.reduce((sum, height) => sum + height, 0) + (rowHeights.length - 1) * GAP
    const tableNode: CanvasNode = {
      id: `node-shot-table-${Date.now()}`,
      type: 'text',
      title: '分镜表',
      position: { x: Math.round(startX), y: Math.round(startY + gridHeight + GAP_Y) },
      width: gridWidth,
      height: Math.max(200, Math.min(460, 96 + shots.length * 26)),
      inputs: textTemplate?.inputs ? clonePorts(textTemplate.inputs) : undefined,
      outputs: textTemplate?.outputs ? clonePorts(textTemplate.outputs) : undefined,
      metadata: { content: tableContent, status: 'success', fontSize: 13, shotTable: { groupId, count: shots.length, sourceNodeId: sourceNode.id } },
    }

    /* 不自动连线：镜头卡的输入口声明的是 image，剧本输出是 text，硬连会得到一条
       「手动拖不出来」的非法连线（canConnectPorts 会拒绝 text→image）。
       血缘改记在 metadata.shot.sourceNodeId / shotTable.sourceNodeId 里，
       位置也贴着剧本节点排（右侧网格 + 下方分镜表），一眼看得出从哪拆出来的。 */
    patchActiveDocument(
      { nodes: [...activeDocument.nodes, ...cards, tableNode] },
      { history: true },
    )
    setSelectedNodeIds(cards.map((card) => card.id))
    setAiSplitNodeId(null)
    message.success(`已生成 ${cards.length} 张镜头卡和一张分镜表`)
}

export async function saveImageNodeToAssetOp(ctx: CanvasAssetOpsContext, node: CanvasNode) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, editingNode, promptReferenceTargetNodeId, imageUploadTargetRef, imageUploadInputRef, mediaUploadTargetRef, mediaUploadInputRef, patchActiveDocument, patchNodeMetadata, setSelectedNodeIds, setAiSplitNodeId, setPromptReferencePickerOpen, setPromptReferenceTargetNodeId, message } = ctx
    if (!activeDocument) return
    const url = canvasNodeImageUrl(node)
    if (!url) {
      message.warning('节点还没有图片')
      return
    }
    try {
      let dataUrl = url
      if (!url.startsWith('data:')) {
        /* 生图结果是平台内部相对地址（/api/v1/assets/download?path=...），同源直取；
           只有第三方 CDN 才走代理——把内部地址塞给代理会 502（用户 2026-11-26 实测「存入素材库失败」）。 */
        const resp = url.startsWith('/')
          ? await fetch(url)
          : await fetch(`/api/v1/proxy/image?url=${encodeURIComponent(url)}`)
        if (!resp.ok) throw new Error(`图片读取失败 (${resp.status})`)
        const blob = await resp.blob()
        dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = () => reject(new Error('图片转码失败'))
          reader.readAsDataURL(blob)
        })
      }
      const response = await saveCanvasImageAsset({
        image_data_url: dataUrl,
        title: node.title,
        canvas_document_id: activeDocument.id,
        canvas_node_id: node.id,
        source_asset_id: String(node.metadata?.assetId || ''),
      }) as { data?: { asset_id?: string; asset_url?: string; file_path?: string } }
      const assetId = String(response?.data?.asset_id || '')
      const assetUrl = String(response?.data?.asset_url || '')
      const output = node.metadata?.output && typeof node.metadata.output === 'object'
        ? node.metadata.output as Record<string, unknown>
        : {}
      /* 存素材时后端已经把图落到本地，这里必须把节点的图源一并切到本地副本：
         否则节点仍挂外部 COS 直链，图片处理节点读像素会因缺少 CORS 报
         「图片读取失败」，且直链过期后整张图都会失效。 */
      patchNodeMetadata(node.id, {
        assetId,
        assetSavedAt: nowIso(),
        ...(assetUrl
          ? {
              imageUrl: assetUrl,
              previewUrl: assetUrl,
              output: {
                ...output,
                url: assetUrl,
                assetId,
                localPath: String(response?.data?.file_path || ''),
              },
            }
          : {}),
      })
      message.success('已存入素材库')
    } catch (error) {
      const detail = error instanceof Error ? error.message : ''
      message.error(detail ? `存入素材库失败：${detail.slice(0, 120)}` : '存入素材库失败')
    }
}

export async function downloadImageNodeOp(ctx: CanvasAssetOpsContext, node: CanvasNode) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, editingNode, promptReferenceTargetNodeId, imageUploadTargetRef, imageUploadInputRef, mediaUploadTargetRef, mediaUploadInputRef, patchActiveDocument, patchNodeMetadata, setSelectedNodeIds, setAiSplitNodeId, setPromptReferencePickerOpen, setPromptReferenceTargetNodeId, message } = ctx
    const url = canvasNodeImageUrl(node)
    if (!url) {
      message.warning('节点还没有图片')
      return
    }
    const name = `${String(node.metadata?.fileName || node.title || 'image').replace(/[\\/:*?"<>|]/g, '_').replace(/\.[^.]+$/, '')}.png`
    try {
      let href = url
      if (!url.startsWith('data:')) {
        const resp = url.startsWith('/')
          ? await fetch(url)
          : await fetch(`/api/v1/proxy/image?url=${encodeURIComponent(url)}`)
        if (!resp.ok) throw new Error(`图片读取失败 (${resp.status})`)
        href = URL.createObjectURL(await resp.blob())
      }
      const a = document.createElement('a')
      a.href = href
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      if (href !== url) URL.revokeObjectURL(href)
    } catch {
      message.error('下载失败')
    }
}

export function openImageUploadForNodeOp(ctx: CanvasAssetOpsContext, nodeId?: string) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, editingNode, promptReferenceTargetNodeId, imageUploadTargetRef, imageUploadInputRef, mediaUploadTargetRef, mediaUploadInputRef, patchActiveDocument, patchNodeMetadata, setSelectedNodeIds, setAiSplitNodeId, setPromptReferencePickerOpen, setPromptReferenceTargetNodeId, message } = ctx
    if (!activeDocument) return
    const targetId = nodeId || selectedNodeIds[0] || ''
    imageUploadTargetRef.current = targetId
    imageUploadInputRef.current?.click()
}

export async function handleImageUploadOp(ctx: CanvasAssetOpsContext, file: File) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, editingNode, promptReferenceTargetNodeId, imageUploadTargetRef, imageUploadInputRef, mediaUploadTargetRef, mediaUploadInputRef, patchActiveDocument, patchNodeMetadata, setSelectedNodeIds, setAiSplitNodeId, setPromptReferencePickerOpen, setPromptReferenceTargetNodeId, message } = ctx
    if (!activeDocument) return
    const dataUrl = await readFileAsDataUrl(file)
    const targetId = imageUploadTargetRef.current
    const targetNode = targetId ? activeDocument.nodes.find((node) => node.id === targetId) : null
    if (targetNode?.type === 'image') {
      patchActiveDocument({
        nodes: activeDocument.nodes.map((node) => (
          node.id === targetNode.id
            ? {
                ...node,
                title: node.title === '图片节点' ? file.name.replace(/\.[^.]+$/, '') || node.title : node.title,
                metadata: {
                  ...(node.metadata || {}),
                  imageUrl: dataUrl,
                  fileName: file.name,
                  source: 'local_upload',
                  status: 'success',
                  output: { url: dataUrl, fileName: file.name, source: 'local_upload' },
                },
              }
            : node
        )),
      }, { history: true })
      setSelectedNodeIds([targetNode.id])
      message.success('图片已写入节点')
      return
    }

    const template = NODE_TEMPLATES.find((item) => item.type === 'image')
    if (!template) return
    const node: CanvasNode = {
      id: `node-image-${Date.now()}`,
      type: 'image',
      title: file.name.replace(/\.[^.]+$/, '') || '图片节点',
      position: {
        x: Math.round((180 - activeDocument.viewport.x) / activeDocument.viewport.k + activeDocument.nodes.length * 28),
        y: Math.round((160 - activeDocument.viewport.y) / activeDocument.viewport.k + activeDocument.nodes.length * 28),
      },
      width: template.width,
      height: template.height,
      inputs: template.inputs ? clonePorts(template.inputs) : undefined,
      outputs: template.outputs ? clonePorts(template.outputs) : undefined,
      metadata: {
        imageUrl: dataUrl,
        fileName: file.name,
        source: 'local_upload',
        status: 'success',
        output: { url: dataUrl, fileName: file.name, source: 'local_upload' },
      },
    }
    patchActiveDocument({ nodes: [...activeDocument.nodes, node] }, { history: true })
    setSelectedNodeIds([node.id])
    message.success('图片已上传到画布')
}

export function openMediaUploadForNodeOp(ctx: CanvasAssetOpsContext, nodeId: string, kind: 'video' | 'audio' | 'reference') {
  const { activeDocument, activeDocumentRef, selectedNodeIds, editingNode, promptReferenceTargetNodeId, imageUploadTargetRef, imageUploadInputRef, mediaUploadTargetRef, mediaUploadInputRef, patchActiveDocument, patchNodeMetadata, setSelectedNodeIds, setAiSplitNodeId, setPromptReferencePickerOpen, setPromptReferenceTargetNodeId, message } = ctx
    mediaUploadTargetRef.current = { nodeId, kind }
    const input = mediaUploadInputRef.current
    if (!input) return
    /* 首帧图走「参考内容」的上传入口，媒体位只收对应类型的媒体，避免图片被当视频播。 */
    input.accept = kind === 'video' ? 'video/*' : kind === 'audio' ? 'audio/*' : 'image/*'
    input.click()
}

export async function handleMediaUploadOp(ctx: CanvasAssetOpsContext, file: File) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, editingNode, promptReferenceTargetNodeId, imageUploadTargetRef, imageUploadInputRef, mediaUploadTargetRef, mediaUploadInputRef, patchActiveDocument, patchNodeMetadata, setSelectedNodeIds, setAiSplitNodeId, setPromptReferencePickerOpen, setPromptReferenceTargetNodeId, message } = ctx
    const target = mediaUploadTargetRef.current
    if (!activeDocument || !target) return
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('title', file.name.replace(/\.[^.]+$/, ''))
      const response = await fetch('/api/v1/assets/upload', { method: 'POST', body: form })
      const uploaded = await response.json()
      if (!response.ok || !uploaded.success) throw new Error(uploaded.detail || '上传失败')
      const detail: any = await getAsset(String(uploaded.asset_id))
      const card = detail?.data || detail
      const filePath = String(card?.file_path || '')
      const url = String(card?.file_url || assetPreviewUrl(filePath))
      /* 真实类型按文件/后端 MIME + 扩展名判定，不能信节点类型：
         视频节点也收首帧图，传 png 进来写成 video 会让卡片用 <video> 播 png 黑屏。 */
      const realKind = mediaKindFromFile(file, card)
      const assetId = String(uploaded.asset_id)
      /* 参考内容里的上传：只写 imageReferences，不碰媒体位（视频首帧图按图片节点口径走引用）。 */
      if (target.kind === 'reference') {
        if (realKind !== 'image') {
          message.warning('参考内容只接收图片文件')
          return
        }
        const current = activeDocumentRef.current?.nodes.find((node) => node.id === target.nodeId)
        const refs = readCanvasImageReferences(current?.metadata)
        const key = `asset:${assetId}`
        if (!refs.some((ref) => canvasImageReferenceKey(ref) === key)) {
          refs.push({ id: key, title: file.name, url, assetId, source: 'asset' })
        }
        patchNodeMetadata(target.nodeId, { imageReferences: refs }, { history: true })
        setSelectedNodeIds([target.nodeId])
        message.success('图片已加入参考内容')
        return
      }
      /* 视频节点传图片 = 图生视频首帧：既作为节点内容显示，也进参考栏（capability 据此切图生）。 */
      const patch: Record<string, unknown> = {
        assetId,
        assetType: realKind,
        mediaKind: realKind,
        title: file.name,
        content: url,
        url,
        filePath,
        status: 'success',
        output: { assetId, url, mediaKind: realKind, source: 'upload' },
        error: '',
      }
      if (target.kind === 'video' && realKind === 'image') {
        const current = activeDocumentRef.current?.nodes.find((node) => node.id === target.nodeId)
        const refs = readCanvasImageReferences(current?.metadata)
        const key = `asset:${assetId}`
        if (!refs.some((ref) => canvasImageReferenceKey(ref) === key)) {
          refs.push({ id: key, title: file.name, url, assetId, source: 'asset' })
        }
        patch.imageReferences = refs
      }
      patchNodeMetadata(target.nodeId, patch, { history: true })
      setSelectedNodeIds([target.nodeId])
      message.success(`${canvasAssetKindLabel(realKind)}已写入节点${realKind !== target.kind ? `（识别为${canvasAssetKindLabel(realKind)}，按真实类型显示）` : ''}`)
    } catch (error: any) {
      message.error(error?.message || '媒体上传失败')
    } finally {
      mediaUploadTargetRef.current = null
    }
}

export function updateEditingNodeOp(ctx: CanvasAssetOpsContext, patch: Partial<CanvasNode>) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, editingNode, promptReferenceTargetNodeId, imageUploadTargetRef, imageUploadInputRef, mediaUploadTargetRef, mediaUploadInputRef, patchActiveDocument, patchNodeMetadata, setSelectedNodeIds, setAiSplitNodeId, setPromptReferencePickerOpen, setPromptReferenceTargetNodeId, message } = ctx
    if (!activeDocument || !editingNode) return
    patchActiveDocument({
      nodes: activeDocument.nodes.map((node) => (node.id === editingNode.id ? { ...node, ...patch } : node)),
    }, { history: true })
}

export function updateEditingMetadataOp(ctx: CanvasAssetOpsContext, metadataPatch: Record<string, unknown>) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, editingNode, promptReferenceTargetNodeId, imageUploadTargetRef, imageUploadInputRef, mediaUploadTargetRef, mediaUploadInputRef, patchActiveDocument, patchNodeMetadata, setSelectedNodeIds, setAiSplitNodeId, setPromptReferencePickerOpen, setPromptReferenceTargetNodeId, message } = ctx
    if (!editingNode) return
    patchNodeMetadata(editingNode.id, metadataPatch, { history: true })
}

export function applyPromptReferenceToTargetNodeOp(ctx: CanvasAssetOpsContext, reference: ImagePromptReference, action: PromptReferenceAction) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, editingNode, promptReferenceTargetNodeId, imageUploadTargetRef, imageUploadInputRef, mediaUploadTargetRef, mediaUploadInputRef, patchActiveDocument, patchNodeMetadata, setSelectedNodeIds, setAiSplitNodeId, setPromptReferencePickerOpen, setPromptReferenceTargetNodeId, message } = ctx
    const targetNode = activeDocument?.nodes.find((node) => node.id === promptReferenceTargetNodeId)
    if (!targetNode) return
    /* 文本节点的正文是 content（prompt 已废弃）；写到 prompt 会「看得见按钮、看不见结果」 */
    const isTextTarget = targetNode.type === 'text' || targetNode.type === 'content' || targetNode.type === 'note'
    const currentPrompt = String((isTextTarget ? targetNode.metadata?.content : targetNode.metadata?.prompt) || '').trim()
    const nextPrompt = action === 'append' && currentPrompt
      ? `${currentPrompt}\n\n${reference.prompt}`.trim()
      : reference.prompt
    const promptReferenceImages = (reference.image_items || [])
      .map((item: Record<string, unknown>) => ({
        url: String(item.display_url || item.local_url || item.url || item.image_url || ''),
        filename: String(item.filename || ''),
        source_url: String(item.url || item.image_url || ''),
      }))
      .filter((item) => item.url)
    patchNodeMetadata(targetNode.id, {
      ...(isTextTarget ? { content: nextPrompt } : { prompt: nextPrompt }),
      promptReferenceId: reference.id,
      promptReferenceSourceId: reference.source_id,
      promptReferenceTitle: reference.title,
      promptReferenceCategory: reference.category || '',
      promptReferenceSourceUrl: reference.source_url || '',
      promptReferenceModelGroup: reference.model_group || reference.model_hint || '',
      promptReferenceSourceName: reference.source_name || '',
      promptReferenceImages,
    }, { history: true })
    setPromptReferencePickerOpen(false)
    setPromptReferenceTargetNodeId(null)
    message.success(action === 'append' ? '已追加 Prompt 参考' : '已替换为 Prompt 参考')
}

export async function saveImageTransformAssetOp(ctx: CanvasAssetOpsContext, node: CanvasNode) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, editingNode, promptReferenceTargetNodeId, imageUploadTargetRef, imageUploadInputRef, mediaUploadTargetRef, mediaUploadInputRef, patchActiveDocument, patchNodeMetadata, setSelectedNodeIds, setAiSplitNodeId, setPromptReferencePickerOpen, setPromptReferenceTargetNodeId, message } = ctx
    const runtimeDocument = activeDocumentRef.current
    if (!runtimeDocument) return
    const runtimeNode = runtimeDocument.nodes.find((item) => item.id === node.id) || node
    const meta = runtimeNode.metadata || {}
    const output = meta.output && typeof meta.output === 'object' ? meta.output as Record<string, unknown> : {}
    const imageDataUrl = String(output.url || meta.imageUrl || meta.previewUrl || '')
    if (!imageDataUrl.startsWith('data:image/')) {
      message.warning('Run the local image transform before saving its result to assets.')
      return
    }
    if (output.assetId || meta.assetId) {
      message.info('This processed image is already saved to assets.')
      return
    }
    const inputs = buildCanvasNodeInputs(runtimeNode.id, runtimeDocument)
    const sourceInput = inputsForTargetPort(inputs, 'source').find((input) => input.type === 'image' && input.url)
    try {
      const response = await saveCanvasImageAsset({
        image_data_url: imageDataUrl,
        title: `${runtimeNode.title} result`,
        canvas_document_id: runtimeDocument.id,
        canvas_node_id: runtimeNode.id,
        source_node_id: sourceInput?.nodeId || String(output.sourceNodeId || ''),
        source_asset_id: sourceInput?.assetId || '',
        operation: String(meta.operation || output.operation || ''),
        width: Number(output.width) || undefined,
        height: Number(output.height) || undefined,
        format: String(output.format || meta.format || 'png'),
        parameters: {
          operation: String(meta.operation || output.operation || ''),
          width: meta.width || '',
          height: meta.height || '',
          brightness: meta.brightness || '',
          contrast: meta.contrast || '',
          watermarkText: meta.watermarkText || '',
        },
      }) as { data?: { asset_id?: string; file_path?: string; asset_url?: string } }
      const assetId = String(response?.data?.asset_id || '')
      const assetUrl = String(response?.data?.asset_url || '')
      patchNodeMetadata(runtimeNode.id, {
        assetId,
        assetSavedAt: nowIso(),
        imageUrl: assetUrl || imageDataUrl,
        previewUrl: assetUrl || imageDataUrl,
        source: String(meta.source || output.source || 'canvas_image_transform'),
        sourceNodeId: String(meta.sourceNodeId || output.sourceNodeId || sourceInput?.nodeId || ''),
        sourceAssetId: String(meta.sourceAssetId || output.sourceAssetId || sourceInput?.assetId || ''),
        output: {
          ...output,
          source: String(meta.source || output.source || 'canvas_image_transform'),
          sourceNodeId: String(meta.sourceNodeId || output.sourceNodeId || sourceInput?.nodeId || ''),
          sourceAssetId: String(meta.sourceAssetId || output.sourceAssetId || sourceInput?.assetId || ''),
          url: assetUrl || imageDataUrl,
          assetId,
          localPath: response?.data?.file_path || '',
        },
      }, { history: true })
      message.success('Processed image saved to the asset library.')
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Could not save the processed image.')
    }
}

