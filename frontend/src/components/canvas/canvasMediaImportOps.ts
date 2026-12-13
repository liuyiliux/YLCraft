/* 素材 / 媒体选择结果导入画布：从 pages/canvas/index.tsx D3-4 拆出。
   八个函数与原实现逐字一致；文档与历史 setter 通过 ctx 注入。 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { importCrawler } from '../../api'
import {
  assetIdOf, assetPreviewOf, assetTitleOf, assetTypeOf, canvasAssetConnectionLabel,
  canvasAssetKindOf, cloneDocument, clonePorts, createCanvasConnection, createCanvasPortConnection,
  mediaPickerSelections, NODE_TEMPLATES, nowIso, suggestMediaSelectionPosition,
  type AssetOption,
} from './canvasHelpers'
import type { CanvasRunMessage } from './canvasRunNode'
import type { CanvasConnection, CanvasDocument, CanvasNode, CanvasNodeType } from './types'

export interface CanvasMediaImportContext {
  activeDocument: CanvasDocument | undefined
  selectedNode: CanvasNode | null
  activeDocumentRef: MutableRefObject<CanvasDocument | undefined>
  documentsRef: MutableRefObject<CanvasDocument[]>
  setHistoryPast: Dispatch<SetStateAction<CanvasDocument[]>>
  setHistoryFuture: Dispatch<SetStateAction<CanvasDocument[]>>
  setDocuments: Dispatch<SetStateAction<CanvasDocument[]>>
  patchActiveDocument: (patch: Partial<CanvasDocument>, options?: { history?: boolean }) => void
  setSelectedNodeIds: (ids: string[]) => void
  setAssetPickerOpen: (open: boolean) => void
  message: CanvasRunMessage
}

export function insertAssetNodeOp(ctx: CanvasMediaImportContext, asset: AssetOption) {
  const { activeDocument, selectedNode, activeDocumentRef, documentsRef, setHistoryPast, setHistoryFuture, setDocuments, patchActiveDocument, setSelectedNodeIds, setAssetPickerOpen, message } = ctx
    if (!activeDocument) return
    const assetId = assetIdOf(asset)
    if (!assetId) {
      message.warning('素材缺少 ID，无法插入画布')
      return
    }
    const kind = canvasAssetKindOf(asset)
    const selectedTarget = selectedNode && selectedNode.type !== 'asset' ? selectedNode : null
    const nodeType: CanvasNodeType = kind === 'image' ? 'image' : 'asset'
    const template = NODE_TEMPLATES.find((item) => item.type === nodeType) || NODE_TEMPLATES[0]
    const previewUrl = assetPreviewOf(asset)
    const node: CanvasNode = {
      id: `node-${nodeType}-${assetId}-${Date.now()}`,
      type: nodeType,
      title: assetTitleOf(asset),
      position: {
        x: Math.round((180 - activeDocument.viewport.x) / activeDocument.viewport.k + activeDocument.nodes.length * 28),
        y: Math.round((160 - activeDocument.viewport.y) / activeDocument.viewport.k + activeDocument.nodes.length * 28),
      },
      width: template.width,
      height: template.height,
      inputs: template.inputs ? clonePorts(template.inputs) : undefined,
      outputs: template.outputs ? clonePorts(template.outputs) : undefined,
      metadata: {
        assetId,
        assetTitle: assetTitleOf(asset),
        assetType: assetTypeOf(asset),
        mediaKind: kind,
        previewUrl,
        imageUrl: kind === 'image' ? previewUrl : '',
        filePath: asset.file_path || '',
        sourceUrl: asset.source_url || '',
        source: 'asset_picker',
        status: 'success',
        output: kind === 'image'
          ? { url: previewUrl, assetId, assetType: assetTypeOf(asset), mediaKind: kind, source: 'asset_picker' }
          : { assetId, url: previewUrl, assetType: assetTypeOf(asset), mediaKind: kind, source: 'asset_picker' },
      },
    }
    const connection = selectedTarget
      ? createCanvasConnection(`conn-asset-${Date.now()}`, node, selectedTarget, {
          relation: kind === 'image' ? 'reference' : 'context',
          type: kind === 'image' ? 'references' : 'feeds',
          label: canvasAssetConnectionLabel(kind),
        })
      : null
    patchActiveDocument({
      nodes: [...activeDocument.nodes, node],
      connections: connection ? [...activeDocument.connections, connection] : activeDocument.connections,
    }, { history: true })
    setSelectedNodeIds([node.id])
    setAssetPickerOpen(false)
    message.success(selectedTarget ? '素材已插入并连接到当前节点' : '素材已插入画布')
}

export function appendMediaPickerSelectionNodeOp(ctx: CanvasMediaImportContext, picker: CanvasNode, selection: Record<string, any>, options: { assetId?: string; source?: string } = {},) {
  const { activeDocument, selectedNode, activeDocumentRef, documentsRef, setHistoryPast, setHistoryFuture, setDocuments, patchActiveDocument, setSelectedNodeIds, setAssetPickerOpen, message } = ctx
    const document = activeDocumentRef.current
    if (!document) return false
    const kind = String(selection.kind || 'article') === 'image'
      ? 'image'
      : String(selection.kind || '') === 'video' ? 'video' : 'article'
    const nodeType: CanvasNodeType = kind === 'image' ? 'image' : 'asset'
    const template = NODE_TEMPLATES.find((item) => item.type === nodeType)
    if (!template) return false
    const url = String(selection.url || '')
    const previewUrl = String(selection.previewUrl || url || '')
    const sourceResult = selection.crawlerResult && typeof selection.crawlerResult === 'object'
      ? selection.crawlerResult as Record<string, unknown>
      : {}
    const node: CanvasNode = {
      id: `node-crawler-${kind}-${Date.now()}`,
      type: nodeType,
      title: String(selection.title || (kind === 'image' ? '搜索图片' : '搜索素材')),
      position: suggestMediaSelectionPosition(document, picker, template, kind),
      width: template.width,
      height: template.height,
      inputs: template.inputs ? clonePorts(template.inputs) : undefined,
      outputs: template.outputs ? clonePorts(template.outputs) : undefined,
      metadata: {
        assetId: options.assetId || String(selection.assetId || ''),
        assetTitle: String(selection.title || ''),
        assetType: kind === 'image' ? 'image' : kind === 'video' ? 'video' : 'text',
        mediaKind: kind,
        imageUrl: kind === 'image' ? url : '',
        previewUrl,
        sourceUrl: String(sourceResult.url || url || ''),
        sourceMediaUrl: url,
        source: options.source || 'canvas_search_selection',
        sourceNodeId: picker.id,
        sourceResultId: String(selection.sourceResultId || ''),
        platform: String(selection.platform || ''),
        author: String(selection.author || ''),
        crawlerResult: sourceResult,
        status: 'success',
        output: kind === 'image'
          ? { url, assetId: options.assetId || '', mediaKind: kind, source: options.source || 'canvas_search_selection' }
          : { assetId: options.assetId || '', url, text: selection.text || selection.title || '', mediaKind: kind, source: options.source || 'canvas_search_selection' },
      },
    }
    const sourcePortId = kind === 'image' ? 'image' : 'asset'
    const connection = createCanvasPortConnection(
      `conn-media-selection-${Date.now()}`,
      picker,
      sourcePortId,
      node,
      'source',
    )
    const nextDocument: CanvasDocument = {
      ...document,
      nodes: [...document.nodes, node],
      connections: connection ? [...document.connections, connection] : document.connections,
      updatedAt: nowIso(),
    }
    setHistoryPast((history) => [...history.slice(-39), cloneDocument(document)])
    setHistoryFuture([])
    setDocuments((documents) => {
      const next = documents.map((item) => (item.id === document.id ? nextDocument : item))
      documentsRef.current = next
      activeDocumentRef.current = nextDocument
      return next
    })
    setSelectedNodeIds([node.id])
    return true
}

export function appendMediaPickerSelectionNodesOp(ctx: CanvasMediaImportContext, picker: CanvasNode, selections: Record<string, any>[], options: { assetIds?: string[]; source?: string } = {},) {
  const { activeDocument, selectedNode, activeDocumentRef, documentsRef, setHistoryPast, setHistoryFuture, setDocuments, patchActiveDocument, setSelectedNodeIds, setAssetPickerOpen, message } = ctx
    const document = activeDocumentRef.current
    if (!document || !selections.length) return 0

    const createdAt = Date.now()
    const nodes: CanvasNode[] = []
    const connections: CanvasConnection[] = []
    selections.forEach((selection, index) => {
      const kind = String(selection.kind || 'article') === 'image'
        ? 'image'
        : String(selection.kind || '') === 'video' ? 'video' : 'article'
      const nodeType: CanvasNodeType = kind === 'image' ? 'image' : 'asset'
      const template = NODE_TEMPLATES.find((item) => item.type === nodeType)
      if (!template) return

      const assetId = String(options.assetIds?.[index] || selection.assetId || '')
      const url = String(selection.url || '')
      const previewUrl = String(selection.previewUrl || url || '')
      const sourceResult = selection.crawlerResult && typeof selection.crawlerResult === 'object'
        ? selection.crawlerResult as Record<string, unknown>
        : {}
      const workingDocument = {
        ...document,
        nodes: [...document.nodes, ...nodes],
        connections: [...document.connections, ...connections],
      }
      const node: CanvasNode = {
        id: `node-crawler-${kind}-${createdAt}-${index}`,
        type: nodeType,
        title: String(selection.title || (kind === 'image' ? '\u641c\u7d22\u56fe\u7247' : '\u641c\u7d22\u7d20\u6750')),
        position: suggestMediaSelectionPosition(workingDocument, picker, template, kind),
        width: template.width,
        height: template.height,
        inputs: template.inputs ? clonePorts(template.inputs) : undefined,
        outputs: template.outputs ? clonePorts(template.outputs) : undefined,
        metadata: {
          assetId,
          assetTitle: String(selection.title || ''),
          assetType: kind === 'image' ? 'image' : kind === 'video' ? 'video' : 'text',
          mediaKind: kind,
          imageUrl: kind === 'image' ? url : '',
          previewUrl,
          sourceUrl: String(sourceResult.url || url || ''),
          sourceMediaUrl: url,
          source: options.source || 'canvas_search_selection',
          sourceNodeId: picker.id,
          sourceResultId: String(selection.sourceResultId || ''),
          platform: String(selection.platform || ''),
          author: String(selection.author || ''),
          crawlerResult: sourceResult,
          status: 'success',
          output: kind === 'image'
            ? { url, assetId, mediaKind: kind, source: options.source || 'canvas_search_selection' }
            : { assetId, url, text: selection.text || selection.title || '', mediaKind: kind, source: options.source || 'canvas_search_selection' },
        },
      }
      const sourcePortId = kind === 'image' ? 'image' : 'asset'
      const connection = createCanvasPortConnection(
        `conn-media-selection-${createdAt}-${index}`,
        picker,
        sourcePortId,
        node,
        'source',
      )
      nodes.push(node)
      if (connection) connections.push(connection)
    })

    if (!nodes.length) return 0
    const nextDocument: CanvasDocument = {
      ...document,
      nodes: [...document.nodes, ...nodes],
      connections: [...document.connections, ...connections],
      updatedAt: nowIso(),
    }
    setHistoryPast((history) => [...history.slice(-39), cloneDocument(document)])
    setHistoryFuture([])
    setDocuments((documents) => {
      const next = documents.map((item) => (item.id === document.id ? nextDocument : item))
      documentsRef.current = next
      activeDocumentRef.current = nextDocument
      return next
    })
    setSelectedNodeIds(nodes.map((node) => node.id))
    return nodes.length
}

export function materializeMediaPickerSelectionOp(ctx: CanvasMediaImportContext, picker: CanvasNode) {
  const { activeDocument, selectedNode, activeDocumentRef, documentsRef, setHistoryPast, setHistoryFuture, setDocuments, patchActiveDocument, setSelectedNodeIds, setAssetPickerOpen, message } = ctx
    const output = picker.metadata?.output as Record<string, any> | undefined
    const selection = output?.selection
    if (!selection || typeof selection !== 'object') {
      message.warning('请先在媒体选择节点中选定一项结果')
      return
    }
    if (appendMediaPickerSelectionNodeOp(ctx, picker, selection)) {
      message.success('已放入画布，并保留来源连接')
    }
}

export async function importMediaPickerSelectionOp(ctx: CanvasMediaImportContext, picker: CanvasNode) {
  const { activeDocument, selectedNode, activeDocumentRef, documentsRef, setHistoryPast, setHistoryFuture, setDocuments, patchActiveDocument, setSelectedNodeIds, setAssetPickerOpen, message } = ctx
    const output = picker.metadata?.output as Record<string, any> | undefined
    const selection = output?.selection as Record<string, any> | undefined
    if (!selection || typeof selection !== 'object') {
      message.warning('请先在媒体选择节点中选定一项结果')
      return false
    }
    const raw = selection.crawlerResult && typeof selection.crawlerResult === 'object'
      ? selection.crawlerResult as Record<string, any>
      : {}
    const kind = String(selection.kind || 'article')
    const url = String(selection.url || '')
    const result = {
      ...raw,
      id: String(raw.id || selection.sourceResultId || `canvas-${Date.now()}`),
      platform: String(raw.platform || selection.platform || 'canvas'),
      type: String(raw.type || kind),
      title: String(raw.title || selection.title || ''),
      desc: String(raw.desc || raw.description || selection.text || ''),
      cover: String(raw.cover || selection.previewUrl || (kind === 'image' ? url : '')),
      url: String(raw.url || url),
      author: String(raw.author || selection.author || ''),
      video_url: String(raw.video_url || (kind === 'video' ? url : '')),
      images: Array.isArray(raw.images) && raw.images.length ? raw.images : (kind === 'image' && url ? [url] : []),
      raw_data: {
        ...(raw.raw_data && typeof raw.raw_data === 'object' ? raw.raw_data : {}),
        canvas_search_selection: true,
        canvas_source_node_id: picker.id,
        canvas_source_result_id: String(selection.sourceResultId || ''),
      },
    }
    try {
      const response = await importCrawler({ results: [result] })
      if (!response?.success) throw new Error(response?.message || '素材库导入失败')
      const assetId = String(response.asset_ids?.[0] || '')
      appendMediaPickerSelectionNodeOp(ctx, picker, selection, { assetId, source: 'crawler_import' })
      message.success(assetId ? '已导入素材库并创建关联节点' : '已导入素材库')
      return true
    } catch (error) {
      message.error(error instanceof Error ? error.message : '素材库导入失败')
      return false
    }
}

export function materializeMediaPickerSelectionsOp(ctx: CanvasMediaImportContext, picker: CanvasNode) {
  const { activeDocument, selectedNode, activeDocumentRef, documentsRef, setHistoryPast, setHistoryFuture, setDocuments, patchActiveDocument, setSelectedNodeIds, setAssetPickerOpen, message } = ctx
    const selections = mediaPickerSelections(picker)
    if (!selections.length) {
      message.warning('\u8bf7\u5148\u5728\u5a92\u4f53\u9009\u62e9\u8282\u70b9\u4e2d\u9009\u5b9a\u7ed3\u679c')
      return
    }
    if (selections.length === 1) {
      materializeMediaPickerSelectionOp(ctx, picker)
      return
    }
    const appended = appendMediaPickerSelectionNodesOp(ctx, picker, selections)
    if (appended) message.success(`\u5df2\u653e\u5165\u753b\u5e03 ${appended} \u6761\u5a92\u4f53\uff0c\u5e76\u4fdd\u7559\u7c7b\u578b\u4e0e\u6765\u6e90\u8fde\u63a5`)
}

export function crawlerImportResultForSelectionOp(ctx: CanvasMediaImportContext, picker: CanvasNode, selection: Record<string, any>, index: number) {
  const { activeDocument, selectedNode, activeDocumentRef, documentsRef, setHistoryPast, setHistoryFuture, setDocuments, patchActiveDocument, setSelectedNodeIds, setAssetPickerOpen, message } = ctx
    const raw = selection.crawlerResult && typeof selection.crawlerResult === 'object'
      ? selection.crawlerResult as Record<string, any>
      : {}
    const kind = String(selection.kind || 'article')
    const url = String(selection.url || '')
    return {
      ...raw,
      id: String(raw.id || selection.sourceResultId || `canvas-${Date.now()}-${index}`),
      platform: String(raw.platform || selection.platform || 'canvas'),
      type: String(raw.type || kind),
      title: String(raw.title || selection.title || ''),
      desc: String(raw.desc || raw.description || selection.text || ''),
      cover: String(raw.cover || selection.previewUrl || (kind === 'image' ? url : '')),
      url: String(raw.url || url),
      author: String(raw.author || selection.author || ''),
      video_url: String(raw.video_url || (kind === 'video' ? url : '')),
      images: Array.isArray(raw.images) && raw.images.length ? raw.images : (kind === 'image' && url ? [url] : []),
      raw_data: {
        ...(raw.raw_data && typeof raw.raw_data === 'object' ? raw.raw_data : {}),
        canvas_search_selection: true,
        canvas_source_node_id: picker.id,
        canvas_source_result_id: String(selection.sourceResultId || ''),
      },
    }
}

export async function importMediaPickerSelectionsOp(ctx: CanvasMediaImportContext, picker: CanvasNode) {
  const { activeDocument, selectedNode, activeDocumentRef, documentsRef, setHistoryPast, setHistoryFuture, setDocuments, patchActiveDocument, setSelectedNodeIds, setAssetPickerOpen, message } = ctx
    const selections = mediaPickerSelections(picker)
    if (!selections.length) {
      message.warning('\u8bf7\u5148\u5728\u5a92\u4f53\u9009\u62e9\u8282\u70b9\u4e2d\u9009\u5b9a\u7ed3\u679c')
      return false
    }
    if (selections.length === 1) return importMediaPickerSelectionOp(ctx, picker)
    try {
      const response = await importCrawler({
        results: selections.map((selection, index) => crawlerImportResultForSelectionOp(ctx, picker, selection, index)),
      })
      if (!response?.success) throw new Error(response?.message || '\u7d20\u6750\u5e93\u5bfc\u5165\u5931\u8d25')
      const assetIds = Array.isArray(response.asset_ids) ? response.asset_ids.map((value: unknown) => String(value || '')) : []
      const appended = appendMediaPickerSelectionNodesOp(ctx, picker, selections, { assetIds, source: 'crawler_import' })
      message.success(`\u5df2\u5bfc\u5165\u7d20\u6750\u5e93 ${assetIds.length} \u6761\uff0c\u5e76\u521b\u5efa ${appended} \u4e2a\u5173\u8054\u8282\u70b9`)
      return true
    } catch (error) {
      message.error(error instanceof Error ? error.message : '\u7d20\u6750\u5e93\u5bfc\u5165\u5931\u8d25')
      return false
    }
}

