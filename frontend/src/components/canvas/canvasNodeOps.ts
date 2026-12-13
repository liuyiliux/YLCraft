/* 画布节点增删改、连线、生成/处理节点派生、图片编辑入口：从 index.tsx D3-4 拆出。
   十一个函数与原实现逐字一致；文档/选中/历史 setter 通过 ctx 注入。 */
import type { MutableRefObject } from 'react'
import {
  canvasNodeImageUrl, isImageLikeCanvasNode,
} from './imageReferences'
import {
  canvasReadableImageUrl, clonePorts, createCanvasConnection, createCanvasPortConnection,
  NODE_TEMPLATES, nowIso, pickPromptReferenceMetadata, readFileAsDataUrl,
  suggestCanvasNodePosition,
} from './canvasHelpers'
import { launchCanvasImageEditor } from './bridge'
import type { CanvasImageEditState } from './canvasNodeEditOps'
import type { CanvasRunMessage } from './canvasRunNode'
import type { CanvasConnection, CanvasDocument, CanvasNode, CanvasNodeType } from './types'

export interface CanvasNodeOpsContext {
  activeDocument: CanvasDocument | undefined
  activeDocumentRef: MutableRefObject<CanvasDocument | undefined>
  selectedNodeIds: string[]
  patchActiveDocument: (patch: Partial<CanvasDocument>, options?: { history?: boolean }) => void
  commitNodesAndConnections: (doc: CanvasDocument, nodes: CanvasNode[], connections: CanvasConnection[]) => CanvasDocument
  setSelectedNodeIds: (ids: string[]) => void
  setSelectedConnectionId: (id: string | null) => void
  setImageEditState: (state: CanvasImageEditState | null) => void
  navigate: (path: string) => void
  message: CanvasRunMessage
}

export function addNodeOp(ctx: CanvasNodeOpsContext, type: CanvasNodeType, at?: { x: number; y: number }, connectFrom?: { nodeId: string; portId: string }) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, patchActiveDocument, commitNodesAndConnections, setSelectedNodeIds, setSelectedConnectionId, setImageEditState, navigate, message } = ctx
    if (!activeDocument) return null
    const template = NODE_TEMPLATES.find((item) => item.type === type) || NODE_TEMPLATES[0]
    const count = activeDocument.nodes.filter((node) => node.type === type).length
    const node: CanvasNode = {
      id: `node-${type}-${Date.now()}`,
      type,
      title: count ? `${template.title} ${count + 1}` : template.title,
      position: at
        ? /* 双击创建：节点中心对准双击点（翻译参考项目行为） */
          { x: Math.round(at.x - template.width / 2), y: Math.round(at.y - template.height / 2) }
        : suggestCanvasNodePosition(
          activeDocument.nodes,
          template,
          {
            x: Math.round((180 - activeDocument.viewport.x) / activeDocument.viewport.k + count * 32),
            y: Math.round((140 - activeDocument.viewport.y) / activeDocument.viewport.k + count * 32),
          },
        ),
      width: template.width,
      height: template.height,
      inputs: template.inputs ? clonePorts(template.inputs) : undefined,
      outputs: template.outputs ? clonePorts(template.outputs) : undefined,
      metadata: { ...template.metadata },
    }
    const nextConnections = [...activeDocument.connections]
    if (connectFrom) {
      const sourceNode = activeDocument.nodes.find((item) => item.id === connectFrom.nodeId)
      const targetPort = (node.inputs || [])[0]
      if (sourceNode && targetPort) {
        /* 「引用该节点生成」允许跨类型连线（image→text 等引用语义），不走严格 dataType 校验 */
        nextConnections.push({
          id: `conn-${node.id}-${targetPort.id}-${Date.now()}`,
          fromNodeId: sourceNode.id,
          fromPortId: connectFrom.portId,
          toNodeId: node.id,
          toPortId: targetPort.id,
          relation: 'reference',
          type: 'references',
          label: `${sourceNode.title} -> ${node.title}`,
        })
      }
    }
    patchActiveDocument({ nodes: [...activeDocument.nodes, node], connections: nextConnections }, { history: true })
    setSelectedNodeIds([node.id])
    return node.id
}

export function deleteConnectionOp(ctx: CanvasNodeOpsContext, connectionId: string) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, patchActiveDocument, commitNodesAndConnections, setSelectedNodeIds, setSelectedConnectionId, setImageEditState, navigate, message } = ctx
    const document = activeDocumentRef.current
    if (!document) return
    if (!document.connections.some((connection) => connection.id === connectionId)) return
    patchActiveDocument(
      { connections: document.connections.filter((connection) => connection.id !== connectionId) },
      { history: true },
    )
    setSelectedConnectionId(null)
    message.success('已删除连线，Ctrl+Z 可撤销')
}

export function deleteSelectedNodeOp(ctx: CanvasNodeOpsContext, ids?: string[]) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, patchActiveDocument, commitNodesAndConnections, setSelectedNodeIds, setSelectedConnectionId, setImageEditState, navigate, message } = ctx
    const target = ids && ids.length ? ids : selectedNodeIds
    if (!activeDocument || !target.length) return
    patchActiveDocument({
      nodes: activeDocument.nodes.filter((node) => !target.includes(node.id)),
      connections: activeDocument.connections.filter(
        (connection) => !target.includes(connection.fromNodeId) && !target.includes(connection.toNodeId),
      ),
    }, { history: true })
    setSelectedNodeIds([])
}

export function connectSelectionToOp(ctx: CanvasNodeOpsContext, targetId: string) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, patchActiveDocument, commitNodesAndConnections, setSelectedNodeIds, setSelectedConnectionId, setImageEditState, navigate, message } = ctx
    if (!activeDocument || selectedNodeIds.length !== 1 || selectedNodeIds[0] === targetId) return
    const fromNodeId = selectedNodeIds[0]
    const existing = activeDocument.connections.some((item) => item.fromNodeId === fromNodeId && item.toNodeId === targetId)
    if (existing) {
      message.info('这两个节点已经连接')
      return
    }
    const sourceNode = activeDocument.nodes.find((node) => node.id === fromNodeId)
    const targetNode = activeDocument.nodes.find((node) => node.id === targetId)
    if (!sourceNode || !targetNode) return
    const connection = createCanvasConnection(`conn-${Date.now()}`, sourceNode, targetNode, {
      relation: 'context',
      type: 'feeds',
      label: '连接',
    })
    if (!connection) {
      message.warning('节点没有可匹配的输入或输出端口，无法建立运行连线')
      return
    }
    patchActiveDocument({ connections: [...activeDocument.connections, connection] }, { history: true })
}

export function connectCanvasPortsOp(ctx: CanvasNodeOpsContext, connectionRequest: Pick<CanvasConnection, 'fromNodeId' | 'fromPortId' | 'toNodeId' | 'toPortId'>) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, patchActiveDocument, commitNodesAndConnections, setSelectedNodeIds, setSelectedConnectionId, setImageEditState, navigate, message } = ctx
    const document = activeDocumentRef.current
    if (!document) return
    const sourceNode = document.nodes.find((node) => node.id === connectionRequest.fromNodeId)
    const targetNode = document.nodes.find((node) => node.id === connectionRequest.toNodeId)
    if (!sourceNode || !targetNode) return
    const exists = document.connections.some((connection) => (
      connection.fromNodeId === connectionRequest.fromNodeId
      && connection.fromPortId === connectionRequest.fromPortId
      && connection.toNodeId === connectionRequest.toNodeId
      && connection.toPortId === connectionRequest.toPortId
    ))
    if (exists) {
      message.info('这两个变量端口已经连线')
      return
    }
    const connection = createCanvasPortConnection(
      `conn-${Date.now()}`,
      sourceNode,
      connectionRequest.fromPortId,
      targetNode,
      connectionRequest.toPortId,
    )
    if (!connection) {
      message.warning('端口类型不兼容，无法建立连线')
      return
    }
    patchActiveDocument({ connections: [...document.connections, connection] }, { history: true })
}

export function createGenerationNodeFromSourceOp(ctx: CanvasNodeOpsContext, sourceNode: CanvasNode) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, patchActiveDocument, commitNodesAndConnections, setSelectedNodeIds, setSelectedConnectionId, setImageEditState, navigate, message } = ctx
    if (!activeDocument) return
    const template = NODE_TEMPLATES.find((item) => item.type === 'image_model')
    if (!template) return
    const sourceMeta = sourceNode.metadata || {}
    const sourceText = String(sourceMeta.content || sourceMeta.prompt || sourceMeta.assetTitle || sourceNode.title || '').trim()
    const sourceImageUrl = canvasNodeImageUrl(sourceNode)
    const isImageSource = Boolean(sourceImageUrl) && (isImageLikeCanvasNode(sourceNode) || sourceNode.type === 'image_model')
    const prompt = isImageSource
      ? String(sourceMeta.prompt || '基于这张图继续生成或改图。').trim()
      : sourceText
    const node: CanvasNode = {
      id: `node-image_model-${Date.now()}`,
      type: 'image_model',
      title: isImageSource ? '图片改图配置' : '文本生图配置',
      position: {
        x: sourceNode.position.x + sourceNode.width + 120,
        y: sourceNode.position.y,
      },
      width: template.width,
      height: template.height,
      inputs: template.inputs ? clonePorts(template.inputs) : undefined,
      outputs: template.outputs ? clonePorts(template.outputs) : undefined,
      metadata: {
        ...template.metadata,
        ...pickPromptReferenceMetadata(sourceMeta),
        prompt,
        sourceNodeId: sourceNode.id,
        sourceNodeTitle: sourceNode.title,
        mode: isImageSource ? 'image_to_image' : 'text_to_image',
      },
    }
    const connection = createCanvasConnection(`conn-generation-${Date.now()}`, sourceNode, node, {
      relation: isImageSource ? 'reference' : 'generation',
      type: isImageSource ? 'references' : 'feeds',
      label: isImageSource ? '参考图' : '生图提示',
    })
    if (!connection) {
      message.warning('来源节点没有可用于生图的输出端口')
      return
    }
    patchActiveDocument({
      nodes: [...activeDocument.nodes, node],
      connections: [...activeDocument.connections, connection],
    }, { history: true })
    setSelectedNodeIds([node.id])
    message.success(isImageSource ? '已创建图片改图配置节点' : '已创建文本生图配置节点')
}

export function openImageEditorFromCanvasNodeOp(ctx: CanvasNodeOpsContext, sourceNode: CanvasNode, tool?: string) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, patchActiveDocument, commitNodesAndConnections, setSelectedNodeIds, setSelectedConnectionId, setImageEditState, navigate, message } = ctx
    if (!activeDocument) return
    const imageUrl = canvasNodeImageUrl(sourceNode)
    if (!imageUrl) {
      message.warning('Choose or generate an image before opening the full editor.')
      return
    }
    launchCanvasImageEditor({
      documentId: activeDocument.id,
      sourceNodeId: sourceNode.id,
      sourceAssetId: String(sourceNode.metadata?.assetId || ''),
      sourceTitle: sourceNode.title,
      imageUrl,
      tool,
      createdAt: nowIso(),
    })
    navigate('/image-editor')
}

export function duplicateCanvasNodeOp(ctx: CanvasNodeOpsContext, sourceNode: CanvasNode) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, patchActiveDocument, commitNodesAndConnections, setSelectedNodeIds, setSelectedConnectionId, setImageEditState, navigate, message } = ctx
    const document = activeDocumentRef.current || activeDocument
    if (!document) return
    const offset = 32
    const copy: CanvasNode = {
      ...sourceNode,
      id: `node-copy-${Date.now()}`,
      title: `${sourceNode.title} 副本`,
      position: { x: sourceNode.position.x + offset, y: sourceNode.position.y + offset },
      metadata: structuredClone
        ? structuredClone(sourceNode.metadata || {})
        : JSON.parse(JSON.stringify(sourceNode.metadata || {})),
    }
    commitNodesAndConnections(document, [...document.nodes, copy], document.connections)
    setSelectedNodeIds([copy.id])
    message.success('已复制一份（落在原节点右下方，可拖动挑位置）')
}

export function createImageTransformNodeFromSourceOp(ctx: CanvasNodeOpsContext, sourceNode: CanvasNode) {
  const { activeDocument, activeDocumentRef, selectedNodeIds, patchActiveDocument, commitNodesAndConnections, setSelectedNodeIds, setSelectedConnectionId, setImageEditState, navigate, message } = ctx
    if (!activeDocument) return
    if (!isImageLikeCanvasNode(sourceNode) || !canvasNodeImageUrl(sourceNode)) {
      message.warning('请先选择一张可用图片，再创建处理节点')
      return
    }
    const template = NODE_TEMPLATES.find((item) => item.type === 'image_transform')
    if (!template) return
    const node: CanvasNode = {
      id: `node-image-transform-${Date.now()}`,
      type: 'image_transform',
      title: '图片处理',
      position: {
        x: sourceNode.position.x + sourceNode.width + 96,
        y: sourceNode.position.y,
      },
      width: template.width,
      height: template.height,
      inputs: template.inputs ? clonePorts(template.inputs) : undefined,
      outputs: template.outputs ? clonePorts(template.outputs) : undefined,
      metadata: {
        ...template.metadata,
        sourceNodeId: sourceNode.id,
        sourceNodeTitle: sourceNode.title,
      },
    }
    const connection = createCanvasConnection(`conn-image-transform-${Date.now()}`, sourceNode, node, {
      relation: 'sequence',
      type: 'feeds',
      label: '处理图片',
    })
    if (!connection) {
      message.warning('当前图片节点没有可用图片输出端口')
      return
    }
    patchActiveDocument({
      nodes: [...activeDocument.nodes, node],
      connections: [...activeDocument.connections, connection],
    }, { history: true })
    setSelectedNodeIds([node.id])
    message.success('已创建图片处理节点')
}

export async function readNodeImageForDialogOp(url: string): Promise<string> {
    const value = String(url || '').trim()
    if (!value) throw new Error('节点还没有图片')
    if (value.startsWith('data:')) return value
    const response = await fetch(canvasReadableImageUrl(value), { credentials: 'include' })
    if (!response.ok) throw new Error(`图片读取失败 (${response.status})`)
    const blob = await response.blob()
    return await readFileAsDataUrl(new File([blob], 'canvas-image', { type: blob.type || 'image/png' }))
}

export async function openImageEditDialogOp(ctx: CanvasNodeOpsContext, node: CanvasNode, mode: 'crop' | 'mask' | 'split' | 'upscale' | 'angle' | 'adjust') {
  const { activeDocument, activeDocumentRef, selectedNodeIds, patchActiveDocument, commitNodesAndConnections, setSelectedNodeIds, setSelectedConnectionId, setImageEditState, navigate, message } = ctx
    const url = canvasNodeImageUrl(node)
    if (!url) {
      message.warning('节点还没有图片')
      return
    }
    try {
      const dataUrl = await readNodeImageForDialogOp(url)
      setImageEditState({ mode, nodeId: node.id, dataUrl })
    } catch (error) {
      message.error(error instanceof Error ? `打开失败：${error.message}` : '打开失败：图片读不到')
    }
}

