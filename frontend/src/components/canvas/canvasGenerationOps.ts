/* 生成结果落盘：图片/视频任务结果 → 画布节点 patch。
   从 pages/canvas/index.tsx D3-4 拆出，行为逐行对齐，仅改调用位置。 */
import { canvasNodeImageUrl } from './imageReferences'
import {
  assetFileUrl,
  clonePorts,
  inputSnapshot,
  NODE_TEMPLATES,
  nowIso,
  pickPromptReferenceMetadata,
  type CanvasImageTaskResult,
  type CanvasVideoTaskResult,
} from './canvasHelpers'
import type { CanvasConnection, CanvasDocument, CanvasNode } from './types'

export const materializeGenerationResult = (
  document: CanvasDocument,
  node: CanvasNode,
  taskResult: CanvasImageTaskResult,
  options: { prompt: string; inputSnapshot: ReturnType<typeof inputSnapshot>; provider: string; model: string; generationMode: string; promptReferenceMetadata: Record<string, unknown>; skipFirst?: boolean },
) => {
  const startIndex = options.skipFirst ? 1 : 0
  const sourceUrls = taskResult.urls || (taskResult.url ? [taskResult.url] : [])
  /* 稳定地址优先；供应商原链接只留在 sourceUrl 里追溯（会过期） */
  const stableUrls = taskResult.preview_urls || (taskResult.preview_url ? [taskResult.preview_url] : [])
  const urls = (stableUrls.length ? stableUrls : sourceUrls).slice(startIndex)
  const localPaths = (taskResult.all_local_paths || (taskResult.local_path ? [taskResult.local_path] : [])).slice(startIndex)
  const assetIds = (taskResult.all_asset_hub_node_ids || taskResult.all_asset_ids || (taskResult.asset_hub_node_id || taskResult.asset_id ? [taskResult.asset_hub_node_id || taskResult.asset_id] : [])).slice(startIndex)
  const sourceUrlAt = (index: number) => sourceUrls[startIndex + index] || urls[index] || ''
  const taskId = String(taskResult.task_id || '')
  const existingResultUrls = new Set(
    document.nodes
      .filter((candidate) => String(candidate.metadata?.sourceNodeId || '') === node.id)
      .filter((candidate) => taskId && String(candidate.metadata?.sourceTaskId || '') === taskId)
      .map((candidate) => canvasNodeImageUrl(candidate))
      .filter(Boolean),
  )
  const imageTemplate = NODE_TEMPLATES.find((item) => item.type === 'image')
  const timestamp = Date.now()
  const resultImageNodes: CanvasNode[] = urls
    .filter((url) => url && !existingResultUrls.has(url))
    .slice(0, 4)
    .map((url, index) => ({
      id: `node-image-result-${timestamp}-${index}`,
      type: 'image',
      title: urls.length > 1 ? `生成图 ${index + 1}` : '生成图片',
      position: {
        x: node.position.x + node.width + 110 + index * 28,
        y: node.position.y + index * 28,
      },
      width: imageTemplate?.width || 320,
      height: imageTemplate?.height || 320,
      inputs: imageTemplate?.inputs ? clonePorts(imageTemplate.inputs) : undefined,
      outputs: imageTemplate?.outputs ? clonePorts(imageTemplate.outputs) : undefined,
      metadata: {
        ...options.promptReferenceMetadata,
        imageUrl: url,
        sourceUrl: sourceUrlAt(index),
        prompt: options.prompt,
        sourcePrompt: options.prompt,
        sourcePromptNodeId: node.id,
        sourcePromptNodeTitle: node.title,
        source: 'canvas_generation',
        sourceNodeId: node.id,
        sourceNodeTitle: node.title,
        sourceTaskId: taskId,
        generationMode: options.generationMode,
        connectorId: options.provider,
        connectorName: options.provider,
        model: taskResult.model || options.model,
        size: node.metadata?.size || '1024x1024',
        assetId: assetIds[index] || '',
        localPath: localPaths[index] || '',
        status: 'success',
        output: {
          url,
          assetId: assetIds[index] || '',
          localPath: localPaths[index] || '',
          prompt: options.prompt,
          promptReferenceId: options.promptReferenceMetadata.promptReferenceId || '',
          sourcePromptNodeId: node.id,
          sourceTaskId: taskId,
          generationMode: options.generationMode,
        },
      },
    }))
  const resultConnections: CanvasConnection[] = resultImageNodes.map((imageNode, index) => ({
    id: `conn-generated-image-${timestamp}-${index}`,
    fromNodeId: node.id,
    toNodeId: imageNode.id,
    fromPortId: 'image',
    toPortId: 'source',
    relation: 'generation',
    type: 'generates',
    label: '生成图片',
  }))
  const output = {
    urls,
    localPaths,
    assetIds,
    taskId,
    externalTaskId: taskResult.external_task_id || '',
    provider: taskResult.provider || options.provider,
    model: taskResult.model || options.model,
    modelLabel: node.metadata?.modelLabel || '',
    inputs: options.inputSnapshot,
    raw: taskResult,
  }
  return { output, resultImageNodes, resultConnections }
}

export const finalizePendingImageTask = (
  document: CanvasDocument,
  node: CanvasNode,
  taskResult: CanvasImageTaskResult,
) => {
  const meta = node.metadata || {}
  const prompt = String(meta.generatedPrompt || meta.prompt || '')
  const materialized = materializeGenerationResult(document, node, taskResult, {
    prompt,
    inputSnapshot: Array.isArray(meta.inputSnapshot) ? meta.inputSnapshot as ReturnType<typeof inputSnapshot> : [],
    provider: String(meta.connectorName || meta.connectorId || taskResult.provider || ''),
    model: String(meta.model || taskResult.model || ''),
    generationMode: String(meta.mode || 'text_to_image'),
    promptReferenceMetadata: pickPromptReferenceMetadata(meta),
  })
  return {
    nodes: [
      ...document.nodes.map((candidate) => candidate.id === node.id ? {
        ...candidate,
        metadata: {
          ...(candidate.metadata || {}),
          status: 'success' as CanvasNode['metadata']['status'],
          output: materialized.output,
          asyncTaskId: '',
          asyncTaskStatus: 'done',
          asyncTaskProgress: 100,
          error: '',
          lastRunAt: nowIso(),
        },
      } : candidate),
      ...materialized.resultImageNodes,
    ],
    connections: [...document.connections, ...materialized.resultConnections],
    addedNodeIds: materialized.resultImageNodes.map((candidate) => candidate.id),
  }
}

/* 视频任务终态统一写回当前节点（参考项目同款「节点即结果」，不像图片另建结果节点）。
   优先用后端本地路径，供应商临时 url 只留作 sourceUrl，避免签名过期后卡里黑屏。 */
export const videoResultMetadataPatch = (result: CanvasVideoTaskResult): Record<string, unknown> => {
  const filePath = String(result.local_path || '')
  const url = assetFileUrl(filePath) || String(result.url || '')
  return {
    status: 'success',
    content: url,
    url,
    filePath,
    assetId: String(result.asset_id || ''),
    assetType: 'video',
    mediaKind: 'video',
    sourceMode: 'import',
    output: {
      url,
      sourceUrl: String(result.url || ''),
      assetId: String(result.asset_id || ''),
      mediaKind: 'video',
      source: 'canvas_generation',
      taskId: String(result.task_id || ''),
      provider: String(result.provider || ''),
      model: String(result.model || ''),
    },
    asyncTaskId: '',
    asyncTaskStatus: 'done',
    asyncTaskProgress: 100,
    error: '',
    lastRunAt: nowIso(),
  }
}
