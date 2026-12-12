import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { CSSProperties, ReactNode } from 'react'
import type { MenuProps } from 'antd'
import {
  App,
  Button,
  Drawer,
  Dropdown,
  Empty,
  Image,
  Input,
  List,
  Modal,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd'
import {
  AppstoreOutlined,
  CameraOutlined,
  DeleteOutlined,
  DiffOutlined,
  DownloadOutlined,
  DownOutlined,
  ExpandOutlined,
  HistoryOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
  RotateLeftOutlined,
  RotateRightOutlined,
  SwapOutlined,
  ReloadOutlined,
  EditOutlined,
  ExportOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  HighlightOutlined,
  InfoOutlined,
  CloseOutlined,
  CopyOutlined,
  SaveOutlined,
  LeftOutlined,
  LinkOutlined,
  LockOutlined,
  PictureOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  RightOutlined,
  RedoOutlined,
  RobotOutlined,
  ScissorOutlined,
  SearchOutlined,
  SlidersOutlined,
  SoundOutlined,
  ThunderboltOutlined,
  UndoOutlined,
  UnlockOutlined,
  UploadOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons'
import {
  chat as chatApi,
  createCanvasDocument,
  deleteCanvasDocument,
  generateImage as generateImageApi,
  generateVideo as generateVideoApi,
  getAsset,
  getImageTask,
  getCrawlerPlatforms,
  getImageBackends,
  getVideoBackends,
  getVideoTask,
  importAssetFromUrl,
  importCrawler,
  listAssets,
  listCanvasDocuments,
  listConnectors,
  listPlatformConnections,
  saveCanvasDocument,
  saveCanvasImageAsset,
  searchCrawler,
  reverseImagePrompt,
  type ImagePromptReference,
  type ImageReversePromptMode,
  type ImageReversePromptResult,
} from '../../api'
import InfiniteCanvasSurface, { type CanvasConnectionDragState } from '../../components/canvas/InfiniteCanvasSurface'
import type { CanvasColorTheme } from '../../components/canvas/canvas-theme'
import { useTheme } from '../../constants/theme'
import CanvasImageCompareDialog, { type CanvasCompareImage } from '../../components/canvas/CanvasImageCompareDialog'
import CanvasImageModelPicker from '../../components/canvas/CanvasImageModelPicker'
import CanvasImageReferenceBar from '../../components/canvas/CanvasImageReferenceBar'
import CanvasNodeAdjustDialog, { type CanvasImageAdjustParams } from '../../components/canvas/CanvasNodeAdjustDialog'
import CanvasNodeAiSplitDialog, { type AiShot } from '../../components/canvas/CanvasNodeAiSplitDialog'
import CanvasNodeAngleDialog, { type CanvasImageAngleParams } from '../../components/canvas/CanvasNodeAngleDialog'
import CanvasNodeCropDialog, { type CanvasImageCropRect } from '../../components/canvas/CanvasNodeCropDialog'
import CanvasNodeMaskEditDialog, { type CanvasImageMaskEditPayload } from '../../components/canvas/CanvasNodeMaskEditDialog'
import CanvasNodeSplitDialog, { type CanvasImageSplitParams } from '../../components/canvas/CanvasNodeSplitDialog'
import CanvasNodeUpscaleDialog, { type CanvasImageUpscaleParams } from '../../components/canvas/CanvasNodeUpscaleDialog'
import CanvasVersionDrawer from '../../components/canvas/CanvasVersionDrawer'
import {
  CANVAS_AUTO_VERSION_PREFIX,
  dropLegacyLocalVersions,
  loadCanvasVersions,
  readVersionDocument,
  saveCanvasVersion,
  type CanvasVersion,
} from '../../components/canvas/canvasVersions'
import {
  applyImageAdjust,
  buildAngleLabel,
  buildAnglePrompt,
  compositeMaskedResult,
  cropImageDataUrl,
  pickImageSizeForAspect,
  readImageMeta,
  splitImageDataUrl,
  upscaleImageDataUrl,
} from '../../components/canvas/canvasImageEdit'
import { canvasImageReferenceIdentities, canvasImageReferenceKey, canvasNodeImageUrl, imageReferenceInputs, isImageLikeCanvasNode, readCanvasImageReferences } from '../../components/canvas/imageReferences'
import { connectorQuarantineReason, describeGenerationError } from '../../components/canvas/generationError'
import PromptReferencePicker, { type PromptReferenceAction } from '../../components/prompt-library/PromptReferencePicker'
import { resolveModelCandidates } from '../../utils/modelSelection'
import { buildImageSizeOptions } from '../../utils/size'
import { assetPreviewUrl, downloadAssetFile } from '../../utils/downloadAsset'
import {
  CANVAS_DOCUMENTS_STORAGE_KEY,
  consumeCanvasImageEditorResults,
  consumeCanvasImportQueue,
  launchCanvasImageEditor,
} from '../../components/canvas/bridge'
import type {
  CanvasConnection,
  CanvasDocument,
  CanvasMediaItem,
  CanvasSearchResultEnvelope,
  CanvasNode,
  CanvasPort,
  CanvasResourceInput,
  CanvasNodeType,
  CanvasNodeStatus,
  CanvasViewport,
} from '../../components/canvas/types'

const { Text } = Typography

type CanvasPortDirection = 'input' | 'output'

type CanvasStarterTemplateId = 'idea_to_image' | 'search_reference' | 'image_transform' | 'batch_character' | 'batch_scene' | 'batch_prop'

/* 参考项目 toolbar 的「信息」图标是 lucide Info（16px 线框圆 + 无衬线 i），
   antd InfoOutlined 的 i 有衬线、圆也偏粗；内联 SVG 精确复刻，别再用近似图标。 */
const CanvasToolbarInfoIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </svg>
)

/* AI 拆镜图标：参考项目 lucide WandSparkles（魔法棒 + 星），antd 无对应，内联复刻 */
const CanvasAiSplitIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m3 21 9-9" />
    <path d="m15 4.5 4.5 4.5" />
    <path d="M18.5 1.5 22 5" />
    <path d="M2 12h4" />
    <path d="M12 2v4" />
    <path d="M20 14h2" />
    <path d="M14 20h2" />
    <path d="M19 9c0 2.5-2 4.5-4.5 4.5" />
    <path d="M15 4c0 1.1-.9 2-2 2" />
  </svg>
)

const CANVAS_STARTER_TEMPLATE_MENU: NonNullable<MenuProps['items']> = [
  { key: 'idea_to_image', icon: <ThunderboltOutlined />, label: '创意到生图' },
  { key: 'search_reference', icon: <SearchOutlined />, label: '搜索参考生图' },
  { type: 'divider' },
  { key: 'batch_character', icon: <PictureOutlined />, label: '逐图：角色定妆' },
  { key: 'batch_scene', icon: <PictureOutlined />, label: '逐图：场景海报' },
  { key: 'batch_prop', icon: <PictureOutlined />, label: '逐图：道具特写' },
  { key: 'image_transform', icon: <EditOutlined />, label: '图片处理' },
]

const CANVAS_NODE_CREATION_MENU: NonNullable<MenuProps['items']> = [
  {
    type: 'group',
    label: '输入',
    children: [
      /* 2026-11-27 第二轮收口：文本 / 文本生成合成一个「文本」节点。
         提示词、模型、运行、参考图反推、上游文本拼接都收在这一个节点里。 */
      { key: 'text', icon: <FileTextOutlined />, label: '文本' },
      { key: 'image', icon: <PictureOutlined />, label: '图片' },
      { key: 'video', icon: <VideoCameraOutlined />, label: '视频' },
      { key: 'audio', icon: <SoundOutlined />, label: '音频' },
    ],
  },
  {
    type: 'group',
    label: '生成与处理',
    children: [
      /* image_model / image_batch 节点已退役（2026-11-25）：生成能力内联进图片节点，
         旧文档里的存量节点仍可渲染与运行，仅不再提供新建入口 */
      { key: 'image_transform', icon: <EditOutlined />, label: '图片处理' },
    ],
  },
  {
    type: 'group',
    label: '检索与筛选',
    children: [
      { key: 'platform_search', icon: <SearchOutlined />, label: '平台搜索' },
      { key: 'media_picker', icon: <LinkOutlined />, label: '媒体选择' },
    ],
  },
]

const STORAGE_KEY = CANVAS_DOCUMENTS_STORAGE_KEY
/* 文本节点的运行模式（2026-11-27）：默认「不反推」=普通问答；
   选反推模式时点运行才按 skill 反推。只记偏好，不写进节点数据。 */
const REVERSE_PROMPT_MODE_KEY = 'ylcraft-canvas-reverse-prompt-mode'
/* 整组重跑（任务 26）的进度条 key：message.loading 常驻，跑完手动 destroy，
   否则 antd 的 3 秒自动关闭会让长批次跑到一半提示就没了。 */
const SHOT_RERUN_MESSAGE_KEY = 'ylcraft-canvas-shot-rerun'
/* 自动存版的节流间隔：图片节点一次运行就是一次覆盖，太密会把 12 版配额刷满 */
const AUTO_SNAPSHOT_INTERVAL = 120_000
type TextRunMode = ImageReversePromptMode | 'none'
const CONFIG_REFERENCE_PATTERN = /@\[node:([^\]]+)\]/g

type ConnectorOption = {
  id?: string
  name?: string
  provider?: string
  provider_label?: string
  provider_type?: string
  model?: string
  default_model?: string
  available_models?: string[]
  is_default?: boolean
  capabilities?: string[]
  /* 后端 AIConnector 的字段：真实是否接受图片输入，capabilities 里通常没有 'vision' */
  support_vision_input?: boolean
  supported_sizes?: string[]
  supported_aspect_ratios?: string[]
  default_size?: string
  /** 后端按最近调用记录算出的健康信息（失败晚于成功才算坏），挑后端时用来避开明显坏掉的 */
  last_error?: string | null
  last_error_kind?: string
  last_error_at?: string | null
  /** 视频后端专属约束（supported_resolutions / supported_durations / image_requires_public_url 等） */
  constraints?: Record<string, any>
}

type WorkflowPlanItem = {
  nodeId: string
  title: string
  type: CanvasNodeType
  runnable: boolean
}

type WorkflowExecutionPlan = {
  items: WorkflowPlanItem[]
  hasCycle: boolean
  missingNodeIds: string[]
}

type WorkflowTraceStepStatus = 'queued' | 'running' | 'waiting' | 'success' | 'error' | 'skipped'

type WorkflowTraceStep = {
  nodeId: string
  title: string
  type: CanvasNodeType
  status: WorkflowTraceStepStatus
  startedAt?: string
  finishedAt?: string
  durationMs?: number
  inputSummary?: ReturnType<typeof summarizeInputs>
  inputSnapshot?: ReturnType<typeof inputSnapshot>
  outputPreview?: string
  error?: string
}

type WorkflowTrace = {
  id: string
  targetNodeId: string
  status: 'running' | 'waiting' | 'success' | 'error'
  startedAt: string
  finishedAt?: string
  steps: WorkflowTraceStep[]
}

type WorkflowResumeRequest = {
  documentId: string
  waitingNodeId: string
  taskId: string
}

type CanvasImageTaskResult = {
  success?: boolean
  status?: string
  progress?: number
  error?: string
  task_id?: string
  external_task_id?: string
  url?: string
  urls?: string[]
  /* 平台内部稳定地址（本地/素材）；画布要长期保存，不能用供应商的临时链接 */
  preview_url?: string
  preview_urls?: string[]
  local_path?: string
  all_local_paths?: string[]
  asset_id?: string
  all_asset_ids?: string[]
  asset_hub_node_id?: string
  all_asset_hub_node_ids?: string[]
  provider?: string
  model?: string
}

/* 视频任务轮询结果：对齐本体 /videos/tasks/{id}，不是参考项目的 /videos/{id} 契约 */
type CanvasVideoTaskResult = {
  success?: boolean
  status?: string
  progress?: number
  error?: string
  task_id?: string
  url?: string
  local_path?: string
  asset_id?: string
  provider?: string
  model?: string
  terminal?: boolean
}

type PlatformOption = {
  platform?: string
  key?: string
  name?: string
  label?: string
  display_name?: string
}

type AssetOption = {
  id?: string
  asset_id?: string
  name?: string
  title?: string
  type?: string
  asset_type?: string
  mime_type?: string
  thumbnail_url?: string
  cover_url?: string
  source_url?: string
  file_path?: string
}

type CanvasAssetKind = 'image' | 'video' | 'audio' | 'text' | 'character' | 'asset'

type NodeTemplate = {
  type: CanvasNodeType
  title: string
  icon: ReactNode
  width: number
  height: number
  inputs?: CanvasPort[]
  outputs?: CanvasPort[]
  metadata: Record<string, unknown>
}

const NODE_TEMPLATES: NodeTemplate[] = [
  {
    type: 'text',
    title: '文本',
    icon: <FileTextOutlined />,
    /* 初始尺寸对齐参考项目 NODE_DEFAULT_SIZE.Text = 340×240（2026-11-26，原 248×136 偏小） */
    width: 340,
    height: 240,
    /* 上下文入端口（2026-11-26）：拖线「引用该节点生成 → 文本生成」时新节点有口可接 */
    inputs: [{ id: 'context', label: '上下文', dataType: 'any', multiple: true }],
    outputs: [{ id: 'text', label: '文本', dataType: 'text' }],
    metadata: { content: '记录灵感、设定、拆解结论或待办。', status: 'ready' },
  },
  {
    type: 'prompt',
    title: 'Prompt',
    icon: <ThunderboltOutlined />,
    /* 已退役（2026-11-27 第二轮并入 text）：模板保留只为旧文档 normalize 时还能取到历史尺寸/端口口径 */
    width: 292,
    height: 152,
    inputs: [{ id: 'context', label: '上下文', dataType: 'any', multiple: true }],
    outputs: [{ id: 'prompt', label: 'Prompt', dataType: 'text' }],
    metadata: { prompt: '写下提示词，连接模型、素材或项目内容节点。' },
  },
  {
    type: 'llm',
    title: '文本生成',
    icon: <RobotOutlined />,
    /* 已退役（2026-11-27 第二轮并入 text）：旧文档加载时由 migrateLegacyTextNodes 换类型，
       端口 context/text 按 text 模板重建 */
    width: 292,
    height: 176,
    inputs: [{ id: 'prompt', label: 'Prompt', dataType: 'text', multiple: true }],
    outputs: [{ id: 'response', label: '回答', dataType: 'text' }],
    metadata: { status: 'ready', prompt: '' },
  },
  {
    type: 'image',
    title: '图片节点',
    icon: <PictureOutlined />,
    width: 320,
    height: 320,
    inputs: [{ id: 'source', label: '来源', dataType: 'image' }],
    outputs: [{ id: 'image', label: '图片', dataType: 'image' }],
    metadata: { imageUrl: '', prompt: '', status: 'ready' },
  },
  {
    /* 视频节点（2026-11-28 接生成）：source 口同时收上游文本提示词和首帧图片，
       输出仍是 video 资源口。尺寸对齐参考项目 NODE_DEFAULT_SIZE.Video = 420×236。 */
    type: 'video',
    title: '视频',
    icon: <VideoCameraOutlined />,
    width: 420,
    height: 236,
    inputs: [{ id: 'source', label: '来源', dataType: 'any', multiple: true }],
    outputs: [{ id: 'video', label: '视频', dataType: 'asset' }],
    metadata: {
      mediaKind: 'video',
      status: 'ready',
      prompt: '',
      videoResolution: '720p',
      videoRatio: '9:16',
      videoDuration: 5,
    },
  },
  {
    /* 播放/引用型音频节点：后端 TTS 仍是占位实现，本轮不做生成按钮。 */
    type: 'audio',
    title: '音频',
    icon: <SoundOutlined />,
    width: 340,
    height: 120,
    inputs: [{ id: 'source', label: '音频来源', dataType: 'asset' }],
    outputs: [{ id: 'audio', label: '音频', dataType: 'asset' }],
    metadata: { mediaKind: 'audio', status: 'ready' },
  },
  {
    type: 'image_model',
    title: '生图节点',
    icon: <PictureOutlined />,
    width: 360,
    height: 392,
    inputs: [
      { id: 'prompt', label: 'Prompt', dataType: 'text', required: true },
      { id: 'reference', label: '参考图', dataType: 'image', multiple: true },
    ],
    outputs: [
      { id: 'image', label: '首图', dataType: 'image' },
      { id: 'images', label: '图片集', dataType: 'image', multiple: true },
    ],
    metadata: { status: 'ready', size: '1024x1024', prompt: '' },
  },
  {
    type: 'image_batch',
    title: '逐图生图',
    icon: <PictureOutlined />,
    width: 360,
    height: 420,
    inputs: [
      { id: 'prompt', label: 'Prompt', dataType: 'text', required: true },
      { id: 'items', label: '逐项图片', dataType: 'image', multiple: true, required: true },
      { id: 'prompts', label: '逐项 Prompt', dataType: 'text', multiple: true },
    ],
    outputs: [
      { id: 'image', label: '首图', dataType: 'image' },
      { id: 'images', label: '结果图片集', dataType: 'image', multiple: true },
    ],
    metadata: { status: 'ready', size: '1024x1024', prompt: '', batchMode: 'each_image' },
  },
  {
    type: 'image_transform',
    title: '图片处理',
    icon: <EditOutlined />,
    width: 320,
    height: 250,
    inputs: [{ id: 'source', label: '图片', dataType: 'image', required: true }],
    outputs: [{ id: 'image', label: '处理结果', dataType: 'image' }],
    metadata: { status: 'ready', operation: 'resize', width: '', height: '', format: 'png' },
  },  {
    type: 'platform_search',
    title: '平台搜索',
    icon: <SearchOutlined />,
    width: 276,
    height: 154,
    inputs: [{ id: 'query', label: '关键词', dataType: 'text' }],
    outputs: [
      { id: 'results', label: '结果', dataType: 'json' },
      { id: 'images', label: '图片', dataType: 'image', multiple: true },
      { id: 'videos', label: '视频', dataType: 'asset', multiple: true },
      { id: 'articles', label: '图文', dataType: 'asset', multiple: true },
    ],
    metadata: { platform: 'bili', searchKeyword: '' },
  },
  {
    type: 'media_picker',
    title: '媒体选择',
    icon: <LinkOutlined />,
    width: 306,
    height: 190,
    inputs: [{ id: 'items', label: '候选媒体', dataType: 'any', multiple: true }],
    outputs: [
      { id: 'image', label: '图片', dataType: 'image' },
      { id: 'images', label: '图片集', dataType: 'image', multiple: true },
      { id: 'asset', label: '素材', dataType: 'asset' },
      { id: 'text', label: '文案', dataType: 'text' },
    ],
    metadata: { status: 'ready' },
  },  {
    type: 'asset',
    title: '素材引用',
    icon: <FolderOpenOutlined />,
    width: 248,
    height: 136,
    inputs: [{ id: 'source', label: '来源', dataType: 'asset' }],
    outputs: [{ id: 'asset', label: '素材', dataType: 'asset' }],
    metadata: { assetId: '' },
  },
]

function isImageOutputNode(node: CanvasNode) {
  const outputType = String(node.outputs?.[0]?.dataType || '')
  return outputType === 'image' || isImageLikeCanvasNode(node)
}

function createCanvasConnection(
  id: string,
  sourceNode: CanvasNode,
  targetNode: CanvasNode,
  options: Pick<CanvasConnection, 'relation' | 'type' | 'label'>,
): CanvasConnection | null {
  const fromPort = sourceNode.outputs?.[0]
  const sourceDataType = String(fromPort?.dataType || 'any')
  const targetInputs = targetNode.inputs || []
  const preferredTargetPort = targetNode.type === 'image_model' || targetNode.type === 'image_batch'
    ? (isImageOutputNode(sourceNode)
      ? targetInputs.find((port) => port.id === (targetNode.type === 'image_batch' ? 'items' : 'reference'))
      : targetInputs.find((port) => port.id === 'prompt'))
    : targetInputs.find((port) => String(port.dataType || 'any') === sourceDataType)
      || targetInputs.find((port) => String(port.dataType || 'any') === 'any')
      || targetInputs[0]
  if (!fromPort || !preferredTargetPort) return null
  return {
    id,
    fromNodeId: sourceNode.id,
    toNodeId: targetNode.id,
    fromPortId: fromPort.id,
    toPortId: preferredTargetPort.id,
    ...options,
  }
}

function createCanvasPortConnection(
  id: string,
  sourceNode: CanvasNode,
  sourcePortId: string,
  targetNode: CanvasNode,
  targetPortId: string,
): CanvasConnection | null {
  const fromPort = sourceNode.outputs?.find((port) => port.id === sourcePortId)
  const toPort = targetNode.inputs?.find((port) => port.id === targetPortId)
  if (!fromPort || !toPort) return null
  const sourceType = String(fromPort.dataType || 'any').replace(/\[\]$/, '')
  const targetType = String(toPort.dataType || 'any').replace(/\[\]$/, '')
  if (sourceType !== 'any' && targetType !== 'any' && sourceType !== targetType) return null
  return {
    id,
    fromNodeId: sourceNode.id,
    fromPortId: fromPort.id,
    toNodeId: targetNode.id,
    toPortId: toPort.id,
    relation: sourceType === 'image' ? 'reference' : 'context',
    type: sourceType === 'image' ? 'references' : 'feeds',
    label: `${fromPort.label} -> ${toPort.label}`,
  }
}
type ImageTransformOperation = 'resize' | 'rotate_right' | 'flip_horizontal' | 'grayscale' | 'enhance' | 'crop_square' | 'crop_4_3' | 'crop_3_4' | 'crop_16_9' | 'crop_9_16' | 'watermark'

/**
 * 图片处理节点要读像素，外部 CDN（如 COS）不返回 CORS 头时
 * `<img crossOrigin="anonymous">` 会直接加载失败。统一改走后端图片代理：
 * 同源、代理响应带 `Access-Control-Allow-Origin: *`，canvas 才能取到像素。
 */
function canvasReadableImageUrl(source: string): string {
  if (!source) return source
  if (source.startsWith('data:') || source.startsWith('blob:')) return source
  if (source.startsWith('/')) return source
  if (/^https?:\/\//i.test(source)) return `/api/v1/proxy/image?url=${encodeURIComponent(source)}`
  return source
}

function loadCanvasImage(source: string): Promise<HTMLImageElement> {
  const target = canvasReadableImageUrl(source)
  return new Promise((resolve, reject) => {
    const image = new window.Image()
    if (!target.startsWith('data:') && !target.startsWith('blob:')) image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片读取失败：图片地址无法访问，或来源不允许跨域读取'))
    image.src = target
  })
}

async function transformCanvasImage(
  source: string,
  options: {
    operation: ImageTransformOperation
    width?: number
    height?: number
    format?: string
    brightness?: number
    contrast?: number
    watermarkText?: string
  },
) {
  const image = await loadCanvasImage(source)
  const sourceWidth = image.naturalWidth || image.width
  const sourceHeight = image.naturalHeight || image.height
  const operation = options.operation || 'resize'
  const requestedWidth = Math.max(1, Math.round(Number(options.width) || sourceWidth))
  const requestedHeight = Math.max(1, Math.round(Number(options.height) || sourceHeight))
  const cropRatios: Partial<Record<ImageTransformOperation, number>> = {
    crop_square: 1,
    crop_4_3: 4 / 3,
    crop_3_4: 3 / 4,
    crop_16_9: 16 / 9,
    crop_9_16: 9 / 16,
  }
  const cropRatio = cropRatios[operation]
  const shouldRotate = operation === 'rotate_right'
  const width = shouldRotate ? sourceHeight : cropRatio ? Math.round(Math.min(sourceWidth, sourceHeight * cropRatio)) : requestedWidth
  const height = shouldRotate ? sourceWidth : cropRatio ? Math.round(Math.min(sourceHeight, sourceWidth / cropRatio)) : requestedHeight
  const cropSourceWidth = cropRatio ? Math.min(sourceWidth, sourceHeight * cropRatio) : sourceWidth
  const cropSourceHeight = cropRatio ? Math.min(sourceHeight, sourceWidth / cropRatio) : sourceHeight
  const cropSourceX = cropRatio ? Math.round((sourceWidth - cropSourceWidth) / 2) : 0
  const cropSourceY = cropRatio ? Math.round((sourceHeight - cropSourceHeight) / 2) : 0
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器无法创建图片处理画布')

  const brightness = Math.max(0.2, Math.min(2, Number(options.brightness) || 1))
  const contrast = Math.max(0.2, Math.min(2, Number(options.contrast) || 1))
  context.filter = [
    operation === 'grayscale' ? 'grayscale(1)' : '',
    operation === 'enhance' || brightness !== 1 ? `brightness(${brightness})` : '',
    operation === 'enhance' || contrast !== 1 ? `contrast(${contrast})` : '',
  ].filter(Boolean).join(' ') || 'none'

  if (shouldRotate) {
    context.translate(width, 0)
    context.rotate(Math.PI / 2)
    context.drawImage(image, 0, 0, sourceWidth, sourceHeight)
  } else if (operation === 'flip_horizontal') {
    context.translate(width, 0)
    context.scale(-1, 1)
    context.drawImage(image, 0, 0, width, height)
  } else {
    context.drawImage(image, cropSourceX, cropSourceY, cropSourceWidth, cropSourceHeight, 0, 0, width, height)
  }

  if (operation === 'watermark' && options.watermarkText?.trim()) {
    context.filter = 'none'
    const fontSize = Math.max(18, Math.round(Math.min(width, height) * 0.045))
    context.font = `600 ${fontSize}px "Microsoft YaHei", sans-serif`
    context.textAlign = 'right'
    context.textBaseline = 'bottom'
    context.fillStyle = 'rgba(255,255,255,0.86)'
    context.shadowColor = 'rgba(0,0,0,0.54)'
    context.shadowBlur = Math.max(2, Math.round(fontSize * 0.14))
    context.fillText(options.watermarkText.trim(), width - Math.max(14, Math.round(fontSize * 0.55)), height - Math.max(12, Math.round(fontSize * 0.45)))
  }

  const format = String(options.format || 'png').toLowerCase()
  const mimeType = format === 'jpg' || format === 'jpeg'
    ? 'image/jpeg'
    : format === 'webp'
      ? 'image/webp'
      : 'image/png'
  return {
    url: canvas.toDataURL(mimeType, mimeType === 'image/png' ? undefined : 0.92),
    width,
    height,
    format,
  }
}
function nowIso() {
  return new Date().toISOString()
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/') || file.type === 'image/svg+xml' || file.type === 'image/gif') {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error || new Error('图片读取失败'))
      reader.readAsDataURL(file)
      return
    }

    const objectUrl = URL.createObjectURL(file)
    const image = document.createElement('img')
    image.onload = () => {
      try {
        const maxEdge = 1600
        const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth || 1, image.naturalHeight || 1))
        const width = Math.max(1, Math.round((image.naturalWidth || 1) * scale))
        const height = Math.max(1, Math.round((image.naturalHeight || 1) * scale))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) throw new Error('图片压缩失败')
        context.drawImage(image, 0, 0, width, height)
        resolve(canvas.toDataURL('image/jpeg', 0.88))
      } catch {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(reader.error || new Error('图片读取失败'))
        reader.readAsDataURL(file)
      } finally {
        URL.revokeObjectURL(objectUrl)
      }
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error || new Error('图片读取失败'))
      reader.readAsDataURL(file)
    }
    image.src = objectUrl
  })
}

/* 运行链路看图（2026-11-27）：`/llm/chat` 的 messages 原样发给供应商，本机相对地址
   （/api/v1/...、127.0.0.1）远端取不到 → 必发 400/超时。和反推同理，先在本机读成
   data URL 再发；真公网地址读不到（CORS）时退回原地址让供应商自己拉。 */
async function readImageUrlAsDataUrl(url: string): Promise<string> {
  const value = String(url || '').trim()
  if (!value) throw new Error('缺少参考图')
  if (value.startsWith('data:')) return value
  try {
    const response = await fetch(value, { credentials: 'include' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const blob = await response.blob()
    if (!blob.size) throw new Error('空文件')
    return await readFileAsDataUrl(new File([blob], 'canvas-reference', { type: blob.type || 'image/png' }))
  } catch {
    const isPublicRemote = /^https?:\/\//i.test(value)
      && !/^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:|\/|$)/i.test(value)
    if (isPublicRemote) return value
    throw new Error('参考图读取失败：图片不在本机可读范围，换一张或先存进素材库')
  }
}

function canvasDocumentLocalCacheSize(documents: CanvasDocument[]) {
  try {
    return new Blob([JSON.stringify(documents)]).size
  } catch {
    return Number.MAX_SAFE_INTEGER
  }
}

function stripLocalImagePayloads(documents: CanvasDocument[]) {
  return documents.map((doc) => ({
    ...doc,
    nodes: doc.nodes.map((node) => {
      if (node.type !== 'image') return node
      const meta = node.metadata || {}
      const imageUrl = String(meta.imageUrl || '')
      if (!imageUrl.startsWith('data:')) return node
      const output = meta.output && typeof meta.output === 'object' ? meta.output as Record<string, unknown> : undefined
      return {
        ...node,
        metadata: {
          ...meta,
          imageUrl: '',
          previewUrl: '',
          localPreviewStripped: true,
          output: output
            ? { ...output, url: '', localPreviewStripped: true }
            : meta.output,
        },
      }
    }),
  }))
}

function createCanvasStarterDocument(
  templateId: CanvasStarterTemplateId,
  title = '创作画布',
): CanvasDocument {
  if (templateId === 'idea_to_image') return createDemoDocument(title)
  const batchPrompts: Partial<Record<CanvasStarterTemplateId, string>> = {
    batch_character: '将 {{item.title}} 制作成中文短剧角色定妆照。角色信息：{{item.description}}。半身镜头，真实影视妆造，柔和侧光，纯净背景，第 {{index}} 个版本。',
    batch_scene: '以 {{item.title}} 为主题制作院线电影场景海报。参考描述：{{item.description}}。电影级布光，暗色高级调色，主体明确，不要复制原图文字，第 {{index}} 张方案。',
    batch_prop: '将 {{item.title}} 转化为恐怖悬疑片关键道具特写。参考描述：{{item.description}}。强烈明暗对比，电影质感，突出材质与细节，第 {{index}} 个版本。',
  }
  const isBatchTemplate = Boolean(batchPrompts[templateId])

  const createdAt = nowIso()
  const nodes: CanvasNode[] = templateId === 'search_reference' || isBatchTemplate
    ? [
      {
        id: 'node-keyword',
        type: 'text',
        title: '搜索主题',
        position: { x: 0, y: 170 },
        width: 248,
        height: 136,
        metadata: { content: '填写要检索的题材、角色、镜头或视觉关键词。' },
      },
      {
        id: 'node-search',
        type: 'platform_search',
        title: '平台搜索',
        position: { x: 360, y: 150 },
        width: 276,
        height: 154,
        metadata: { platform: 'bili', searchKeyword: '', status: 'ready' },
      },
      {
        id: 'node-picker',
        type: 'media_picker',
        title: '选择参考图',
        position: { x: 740, y: 132 },
        width: 306,
        height: 190,
        metadata: { status: 'ready' },
      },
      {
        id: 'node-image',
        type: isBatchTemplate ? 'image_batch' : 'image_model',
        title: isBatchTemplate ? ({ batch_character: '角色定妆批处理', batch_scene: '场景海报批处理', batch_prop: '道具特写批处理' }[templateId] || '逐图生图') : '参考生图',
        position: { x: 1150, y: 70 },
        width: 360,
        height: isBatchTemplate ? 420 : 392,
        metadata: { prompt: batchPrompts[templateId] || '基于选中的参考图片，生成同一主题的新视觉方案。', size: '1024x1024', status: 'ready', ...(isBatchTemplate ? { batchPromptMode: 'template' } : {}) },
      },
    ]
    : [
      {
        id: 'node-image',
        type: 'image',
        title: '原始图片',
        position: { x: 80, y: 130 },
        width: 320,
        height: 320,
        metadata: { imageUrl: '', prompt: '', status: 'ready' },
      },
      {
        id: 'node-transform',
        type: 'image_transform',
        title: '图片处理',
        position: { x: 520, y: 156 },
        width: 320,
        height: 266,
        metadata: { status: 'ready', operation: 'resize', width: '', height: '', format: 'png' },
      },
    ]
  const connections: CanvasConnection[] = templateId === 'search_reference' || isBatchTemplate
    ? [
      { id: 'conn-keyword-search', fromNodeId: 'node-keyword', toNodeId: 'node-search', fromPortId: 'text', toPortId: 'query', type: 'feeds', label: '搜索关键词' },
      { id: 'conn-search-picker', fromNodeId: 'node-search', toNodeId: 'node-picker', fromPortId: 'images', toPortId: 'items', type: 'feeds', label: '候选图片' },
      { id: 'conn-keyword-image', fromNodeId: 'node-keyword', toNodeId: 'node-image', fromPortId: 'text', toPortId: 'prompt', type: 'feeds', label: '生成提示词' },
      { id: 'conn-picker-image', fromNodeId: 'node-picker', toNodeId: 'node-image', fromPortId: 'images', toPortId: isBatchTemplate ? 'items' : 'reference', type: 'references', label: isBatchTemplate ? '逐项图片集' : '参考图片集' },
    ]
    : [
      { id: 'conn-image-transform', fromNodeId: 'node-image', toNodeId: 'node-transform', fromPortId: 'image', toPortId: 'source', type: 'feeds', label: '处理原图' },
    ]
  const document = normalizeCanvasDocument({
    id: `canvas-${Date.now()}`,
    title,
    description: templateId === 'search_reference'
      ? '搜索候选图片，选择参考图后直接生成。'
      : isBatchTemplate
        ? '搜索并多选图片后，按图片项逐张生成；终点节点已带好 Prompt 模板。'
      : '上传图片后直接进行裁切、格式与基础视觉处理。',
    viewport: { x: 120, y: 80, k: 1 },
    nodes,
    connections,
    createdAt,
    updatedAt: createdAt,
  })
  if (!document) throw new Error('无法创建画布模板')
  return document
}

function createDemoDocument(title = '创作画布'): CanvasDocument {
  const createdAt = nowIso()
  return {
    id: `canvas-${Date.now()}`,
    title,
    description: '自由编排项目、素材、Prompt、模型和平台搜索。',
    viewport: { x: 120, y: 80, k: 1 },
    createdAt,
    updatedAt: createdAt,
    nodes: [
      {
        id: 'node-idea',
        type: 'text',
        title: '故事/选题',
        position: { x: 0, y: 120 },
        width: 260,
        height: 136,
        metadata: { content: '把项目创意、爆点、角色方向或参考素材拖到这里。' },
      },
      {
        id: 'node-search',
        type: 'platform_search',
        title: '平台搜索',
        position: { x: 360, y: 60 },
        width: 276,
        height: 154,
        metadata: { platform: 'bili', searchKeyword: '包氏父子 解说', status: 'ready' },
      },
      {
        id: 'node-prompt',
        /* 2026-11-27 第二轮：文本 / 文本生成收口成一个「文本」节点 */
        type: 'text',
        title: '文本',
        position: { x: 360, y: 280 },
        width: 340,
        height: 240,
        metadata: { content: '根据素材、角色卡和叙事目标生成一组电影感分镜提示词。', status: 'ready' },
      },
      {
        id: 'node-image',
        type: 'image_model',
        title: '生图节点',
        position: { x: 780, y: 230 },
        width: 284,
        height: 154,
        metadata: { size: '1024x1024', status: 'ready' },
      },
    ],
    connections: [
      { id: 'conn-idea-search', fromNodeId: 'node-idea', toNodeId: 'node-search', fromPortId: 'text', toPortId: 'query', type: 'feeds', label: '搜索素材' },
      { id: 'conn-idea-prompt', fromNodeId: 'node-idea', toNodeId: 'node-prompt', fromPortId: 'text', toPortId: 'context', type: 'feeds', label: '生成提示词' },
      { id: 'conn-prompt-image', fromNodeId: 'node-prompt', toNodeId: 'node-image', fromPortId: 'text', toPortId: 'prompt', type: 'generates', label: '生图' },
    ],
  }
}

function normalizeConnectors(value: any): ConnectorOption[] {
  if (Array.isArray(value)) return value
  if (Array.isArray(value?.connectors)) return value.connectors
  if (Array.isArray(value?.data)) return value.data
  return []
}

function normalizeImageBackends(value: any): ConnectorOption[] {
  const items = Array.isArray(value) ? value : (Array.isArray(value?.backends) ? value.backends : [])
  return items.filter((item) => item?.name)
}

/* /videos/backends 返回的是 capabilities + constraints，不像图片后端那样直接给尺寸。
   这里把约束摊平到 ConnectorOption 的通用字段，画布参数下拉只读这一份。 */
function normalizeVideoBackends(value: any): ConnectorOption[] {
  const items = Array.isArray(value) ? value : (Array.isArray(value?.backends) ? value.backends : [])
  return items.filter((item) => item?.name).map((item) => ({
    name: item.name,
    provider: item.name,
    provider_label: item.name,
    model: item.model || item.name,
    default_model: item.model || item.name,
    available_models: Array.isArray(item.available_models) && item.available_models.length
      ? item.available_models
      : [item.model || item.name],
    capabilities: Array.isArray(item.capabilities) ? item.capabilities : [],
    constraints: item.constraints && typeof item.constraints === 'object' ? item.constraints : {},
    supported_aspect_ratios: Array.isArray(item.constraints?.supported_aspect_ratios)
      ? item.constraints.supported_aspect_ratios
      : [],
    default_size: Array.isArray(item.constraints?.supported_resolutions) && item.constraints.supported_resolutions.length
      ? item.constraints.supported_resolutions[0]
      : '720p',
    is_default: value?.default === item.name,
  }))
}

function normalizePlatforms(value: any): PlatformOption[] {
  if (Array.isArray(value)) return value
  if (Array.isArray(value?.platforms)) return value.platforms
  if (Array.isArray(value?.data)) return value.data
  return []
}

function normalizeAssets(value: any): AssetOption[] {
  if (Array.isArray(value)) return value
  if (Array.isArray(value?.data)) return value.data
  if (Array.isArray(value?.assets)) return value.assets
  if (Array.isArray(value?.items)) return value.items
  return []
}

function assetIdOf(asset: AssetOption) {
  return String(asset.id || asset.asset_id || '').trim()
}

function assetTitleOf(asset: AssetOption) {
  return String(asset.title || asset.name || assetIdOf(asset) || '未命名素材')
}

function assetTypeOf(asset: AssetOption) {
  return String(asset.type || asset.asset_type || '').toLowerCase()
}

function canvasAssetKindOf(asset: AssetOption): CanvasAssetKind {
  const type = assetTypeOf(asset)
  const mime = String(asset.mime_type || '').toLowerCase()
  const path = String(asset.file_path || asset.source_url || asset.cover_url || asset.thumbnail_url || '').toLowerCase()
  if (type.includes('image') || mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)(\?|$)/.test(path)) return 'image'
  if (type.includes('video') || mime.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi|flv)(\?|$)/.test(path)) return 'video'
  if (type.includes('audio') || mime.startsWith('audio/') || /\.(mp3|wav|aac|flac|ogg|m4a)(\?|$)/.test(path)) return 'audio'
  if (type.includes('character')) return 'character'
  if (type.includes('text') || type.includes('document') || mime.startsWith('text/')) return 'text'
  return 'asset'
}

/* 上传媒体节点的真实类型：优先文件 MIME，其次后端回传的 mime_type，最后看文件名/存储路径扩展名。
   视频节点既能收视频也能收首帧图片，音频节点同理；写错 mediaKind 会让卡片用错播放器（图片塞进 <video> 黑屏）。 */
function mediaKindFromFile(file: File, card?: Record<string, any>): CanvasAssetKind {
  const mime = String(file.type || card?.mime_type || '').toLowerCase()
  const name = String(file.name || card?.file_path || card?.title || '').toLowerCase()
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/.test(name)) return 'image'
  if (mime.startsWith('audio/') || /\.(mp3|wav|aac|flac|ogg|m4a)$/.test(name)) return 'audio'
  if (mime.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi|flv)$/.test(name)) return 'video'
  return 'asset'
}

/* 在线 URL 的媒体类型：只看 path 段扩展名（忽略 ?auth_key 之类的 query），识别不了时回退到节点类型。
   直连链接填了图片却写 mediaKind=video，卡片会用 <video> 播图片黑屏。 */
function mediaKindFromUrl(url: string, fallback: 'video' | 'audio'): CanvasAssetKind {
  let path = url
  try { path = new URL(url).pathname } catch { /* 相对地址直接用原串 */ }
  const lower = path.toLowerCase()
  if (/\.(png|jpe?g|webp|gif|bmp|avif|svg)$/.test(lower)) return 'image'
  if (/\.(mp3|wav|aac|flac|ogg|m4a)$/.test(lower)) return 'audio'
  if (/\.(mp4|mov|m4v|webm|mkv|avi|flv)$/.test(lower)) return 'video'
  return fallback
}

function canvasAssetKindLabel(kind: CanvasAssetKind) {
  const labels: Record<CanvasAssetKind, string> = {
    image: '图片',
    video: '视频',
    audio: '音频',
    text: '文本',
    character: '角色',
    asset: '素材',
  }
  return labels[kind]
}

function canvasAssetKindColor(kind: CanvasAssetKind) {
  const colors: Record<CanvasAssetKind, string> = {
    image: 'cyan',
    video: 'volcano',
    audio: 'purple',
    text: 'blue',
    character: 'magenta',
    asset: 'green',
  }
  return colors[kind]
}

function canvasAssetIcon(kind: CanvasAssetKind) {
  if (kind === 'image') return <PictureOutlined />
  if (kind === 'video') return <VideoCameraOutlined />
  if (kind === 'text') return <FileTextOutlined />
  return <FolderOpenOutlined />
}

function canvasAssetConnectionLabel(kind: CanvasAssetKind) {
  if (kind === 'image') return '参考图片'
  if (kind === 'video') return '视频上下文'
  if (kind === 'audio') return '音频上下文'
  if (kind === 'text') return '文本上下文'
  if (kind === 'character') return '角色上下文'
  return '素材上下文'
}

function assetFileUrl(path?: string): string {
  if (!path) return ''
  if (/^(https?:|data:|blob:|\/api\/)/i.test(path)) return path
  return `/api/v1/assets/download?path=${encodeURIComponent(path)}`
}

function assetPreviewOf(asset: AssetOption) {
  return assetFileUrl(asset.thumbnail_url || asset.cover_url || asset.source_url || asset.file_path)
}

function loadDocuments(): CanvasDocument[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    if (Array.isArray(parsed) && parsed.length) {
      return parsed.map((doc) => migrateLegacyTextNodes({
        ...doc,
        nodes: Array.isArray(doc.nodes) ? doc.nodes.map(normalizeCanvasNode) : [],
      }))
    }
  } catch {
    // Local canvas data is user-editable JSON; fall back to the demo document when it is invalid.
  }
  const demo = createDemoDocument()
  return [{ ...demo, nodes: demo.nodes.map(normalizeCanvasNode) }]
}

function saveDocuments(documents: CanvasDocument[]) {
  try {
    const localCacheLimit = 4 * 1024 * 1024
    const payload = canvasDocumentLocalCacheSize(documents) > localCacheLimit
      ? stripLocalImagePayloads(documents)
      : documents
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
  } catch {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stripLocalImagePayloads(documents)))
    } catch {
      // Local cache is a fallback only; keep the in-memory canvas usable when browser quota is exceeded.
    }
  }
}

function clonePorts(ports: CanvasPort[]) {
  return ports.map((port) => ({ ...port, metadata: port.metadata ? { ...port.metadata } : undefined }))
}

function mergeCanvasPorts(defaultPorts?: CanvasPort[], savedPorts?: CanvasPort[]) {
  if (!defaultPorts?.length) return savedPorts ? clonePorts(savedPorts) : undefined
  if (!savedPorts?.length) return clonePorts(defaultPorts)
  const defaults = new Map(defaultPorts.map((port) => [port.id, port]))
  const restored = savedPorts.map((port) => ({ ...defaults.get(port.id), ...port, metadata: { ...(defaults.get(port.id)?.metadata || {}), ...(port.metadata || {}) } }))
  const missing = defaultPorts.filter((port) => !savedPorts.some((saved) => saved.id === port.id))
  return [...restored, ...clonePorts(missing)]
}

function portsForType(type: CanvasNodeType) {
  const template = NODE_TEMPLATES.find((item) => item.type === type)
  return {
    inputs: template?.inputs ? clonePorts(template.inputs) : undefined,
    outputs: template?.outputs ? clonePorts(template.outputs) : undefined,
  }
}

function canvasNodeMinimumSize(type: CanvasNodeType) {
  // Generation nodes carry a full editor. Keep saved legacy nodes large enough
  // for their ports, prompt field, model selector, size selector and action.
  if (type === 'image_model') return { width: 360, height: 392 }
  if (type === 'image_batch') return { width: 360, height: 420 }
  if (type === 'image_transform') return { width: 280, height: 266 }
  if (type === 'image') return { width: 320, height: 320 }
  if (type === 'media_picker') return { width: 280, height: 190 }
  if (type === 'video') return { width: 320, height: 200 }
  if (type === 'audio') return { width: 280, height: 112 }
  /* 旧文本生成卡（已并入 text）：保留历史最小尺寸，避免老文档迁移时被压扁 */
  if (type === 'llm') return { width: 292, height: 176 }
  return { width: 160, height: 96 }
}

function normalizeCanvasNode(node: CanvasNode): CanvasNode {
  const defaults = portsForType(node.type)
  const minimum = canvasNodeMinimumSize(node.type)
  const normalized: CanvasNode = {
    ...node,
    width: Math.max(minimum.width, Number(node.width) || minimum.width),
    height: Math.max(minimum.height, Number(node.height) || minimum.height),
    inputs: mergeCanvasPorts(defaults.inputs, node.inputs),
    outputs: mergeCanvasPorts(defaults.outputs, node.outputs),
  }
  /* 旧 video 节点的 source 口是 asset 类型，接不了上游文本；接生成后统一放宽为 any，
     并补齐生成参数默认值，避免老文档一加载就写出未定义比例/时长。 */
  if (node.type === 'video') {
    const meta = node.metadata || {}
    /* 旧节点把上传的图片写成 mediaKind=video，卡片用 <video> 播图片黑屏。
       加载时按 content 地址自愈为 image，并补进参考栏当首帧（用户 2026-11-29 实测）。 */
    const mediaUrl = String(meta.content || meta.url || '').trim()
    const realKind = mediaUrl ? mediaKindFromUrl(mediaUrl, 'video') : 'video'
    const metadata: Record<string, unknown> = {
      prompt: '',
      videoResolution: '720p',
      videoRatio: '9:16',
      videoDuration: 5,
      ...meta,
    }
    if (realKind === 'image' && String(meta.mediaKind || '').toLowerCase() !== 'image') {
      metadata.mediaKind = 'image'
      metadata.assetType = 'image'
      if (meta.output && typeof meta.output === 'object') {
        metadata.output = { ...(meta.output as Record<string, unknown>), mediaKind: 'image' }
      }
      const refs = readCanvasImageReferences(meta)
      const key = `url:${mediaUrl}`
      if (mediaUrl && !refs.some((ref) => canvasImageReferenceKey(ref) === key)) {
        refs.push({ id: key, title: String(meta.title || node.title || mediaUrl), url: mediaUrl, source: 'asset' })
      }
      metadata.imageReferences = refs
    }
    return {
      ...normalized,
      inputs: normalized.inputs?.map((port) => port.id === 'source'
        ? { ...port, dataType: 'any', multiple: true, label: '来源' }
        : port),
      metadata,
    }
  }
  return normalized
}

/* 文本节点只有一个正文 `content`；`prompt` 是合并 / 旧 Prompt 库留下的字段，不再参与任何读写。
   清理规则：正文非空就以正文为准（用户可能已经改过，旧的 prompt 不能盖回来）；
   只有正文为空时才把 prompt 搬过来；正文还是模板占位句时优先 prompt
   （覆盖「Prompt 库曾误写到 prompt、正文没动」这一种情况）。 */
function mergePromptIntoTextContent(meta: Record<string, unknown>) {
  const { prompt, ...rest } = meta
  const content = String(meta.content ?? '').trim()
  const promptText = String(prompt ?? '').trim()
  const templateContent = String(NODE_TEMPLATES.find((item) => item.type === 'text')?.metadata.content || '').trim()
  let merged = content
  if (promptText && (!content || content === templateContent)) merged = promptText
  return { ...rest, content: merged, status: (rest.status || 'ready') as CanvasNodeStatus }
}

/* 独立 Prompt / 文本生成节点统一并入「文本」（2026-11-27 第二轮收口）。
   只留一个文本节点：提示词、模型、运行、参考图反推、上游文本拼接都在它身上。
   localStorage 和后端响应两条加载路径都要迁：端口按 text 模板重建，
   连线端口一起改名（入 prompt/context→context、出 prompt/response→text），否则连线全部悬空。 */
function migrateLegacyTextNodes(document: CanvasDocument): CanvasDocument {
  const legacyTypes = new Set<CanvasNodeType>(['prompt', 'llm'])
  const isTextType = (type: CanvasNodeType) => type === 'text' || type === 'content' || type === 'note'
  const needsPromptCleanup = (node: CanvasNode) => isTextType(node.type) && node.metadata?.prompt !== undefined
  if (!document.nodes.some((node) => legacyTypes.has(node.type) || needsPromptCleanup(node))) return document
  const migratedNodeIds = new Set<string>()
  const nodes = document.nodes.map((node) => {
    if (!legacyTypes.has(node.type)) {
      if (!needsPromptCleanup(node)) return node
      return normalizeCanvasNode({ ...node, metadata: mergePromptIntoTextContent(node.metadata || {}) })
    }
    migratedNodeIds.add(node.id)
    return normalizeCanvasNode({
      ...node,
      type: 'text' as CanvasNodeType,
      /* 清掉旧端口，不然 mergeCanvasPorts 会把 prompt/response 口并进 text，留下两套端口 */
      inputs: undefined,
      outputs: undefined,
      metadata: mergePromptIntoTextContent(node.metadata || {}),
    })
  })
  return {
    ...document,
    nodes,
    connections: document.connections.map((connection) => {
      let next = connection
      if (migratedNodeIds.has(connection.toNodeId) && (connection.toPortId === 'prompt' || connection.toPortId === 'context')) {
        next = { ...next, toPortId: 'context' }
      }
      if (migratedNodeIds.has(connection.fromNodeId) && (connection.fromPortId === 'prompt' || connection.fromPortId === 'response')) {
        next = { ...next, fromPortId: 'text' }
      }
      return next
    }),
  }
}

function stringField(value: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const candidate = value[key]
    if (candidate !== undefined && candidate !== null && String(candidate).trim()) return String(candidate).trim()
  }
  return ''
}

function normalizeCanvasSearchEnvelope(
  rawResults: unknown[],
  options: { query: string; platform: string },
): CanvasSearchResultEnvelope {
  const results = rawResults
    .filter((result): result is Record<string, unknown> => Boolean(result) && typeof result === 'object')
    .map((result) => ({ ...result }))
  const images: CanvasMediaItem[] = []
  const videos: CanvasMediaItem[] = []
  const articles: CanvasMediaItem[] = []

  results.forEach((result, resultIndex) => {
    const resultId = stringField(result, 'id', 'aid', 'bvid', 'note_id', 'url') || `result-${resultIndex}`
    const title = stringField(result, 'title', 'name', 'desc', 'description') || `搜索结果 ${resultIndex + 1}`
    const platform = stringField(result, 'platform') || options.platform
    const author = stringField(result, 'author', 'uploader', 'author_name')
    const description = stringField(result, 'desc', 'description', 'content')
    const pageUrl = stringField(result, 'url', 'webpage_url', 'jump_url', 'link')
    const cover = stringField(result, 'cover', 'cover_url', 'thumbnail', 'video_cover', 'pic')
    const imageUrls = [
      ...(Array.isArray(result.images) ? result.images : []),
      ...(Array.isArray(result.image_urls) ? result.image_urls : []),
    ].map((value) => String(value || '').trim()).filter(Boolean)
    if (!imageUrls.length && cover) imageUrls.push(cover)
    imageUrls.forEach((url, imageIndex) => images.push({
      id: `${resultId}:image:${imageIndex}`,
      kind: 'image',
      title: imageUrls.length > 1 ? `${title} · 图片 ${imageIndex + 1}` : title,
      url,
      previewUrl: cover || url,
      platform,
      author,
      description,
      sourceResultId: resultId,
      metadata: { pageUrl, result },
    }))

    const videoUrl = stringField(result, 'video_url', 'video', 'play_url', 'url')
    const resultType = stringField(result, 'type', 'result_type', 'media_type').toLowerCase()
    if (videoUrl && (resultType.includes('video') || resultType.includes('live') || Boolean(stringField(result, 'video_url', 'video', 'play_url')))) {
      videos.push({
        id: `${resultId}:video`,
        kind: 'video',
        title,
        url: videoUrl,
        previewUrl: cover,
        platform,
        author,
        description,
        sourceResultId: resultId,
        metadata: { pageUrl, result },
      })
    } else if (pageUrl) {
      articles.push({
        id: `${resultId}:article`,
        kind: 'article',
        title,
        url: pageUrl,
        previewUrl: cover,
        platform,
        author,
        description,
        sourceResultId: resultId,
        metadata: { result },
      })
    }
  })

  return {
    kind: 'canvas_search_results',
    query: options.query,
    platform: options.platform,
    results,
    images,
    videos,
    articles,
    total: results.length,
    fetchedAt: nowIso(),
  }
}

function generationOutputImages(node: CanvasNode, output: Record<string, unknown>) {
  const urls = Array.isArray(output.urls) ? output.urls.map((value) => String(value || '').trim()).filter(Boolean) : []
  const localPaths = Array.isArray(output.localPaths) ? output.localPaths.map((value) => String(value || '')) : []
  const assetIds = Array.isArray(output.assetIds) ? output.assetIds.map((value) => String(value || '')) : []
  return urls.map((url, index) => ({
    title: urls.length > 1 ? `${node.title} ${index + 1}` : node.title,
    url,
    previewUrl: url,
    localPath: localPaths[index] || '',
    assetId: assetIds[index] || '',
    mediaKind: 'image',
    sourceNodeId: node.id,
  }))
}

function nodeOutputForPort(node: CanvasNode, portId?: string): unknown {
  const output = nodeOutputValue(node)
  if (!portId || !output || typeof output !== 'object') return output
  const record = output as Record<string, unknown>
  if (node.type === 'platform_search') {
    if (portId === 'results') return record.results || []
    if (portId === 'images') return record.images || []
    if (portId === 'videos') return record.videos || []
    if (portId === 'articles') return record.articles || []
  }
  if (node.type === 'image_model' || node.type === 'image_batch') {
    const images = generationOutputImages(node, record)
    if (portId === 'image') return images[0]
    if (portId === 'images') return images
  }
  if (node.type === 'media_picker') {
    if (portId === 'image') return record.image || undefined
    if (portId === 'images') {
      if (Array.isArray(record.images)) return record.images
      return mediaPickerSelections(node).filter((selection) => selection.kind === 'image')
    }
    if (portId === 'asset') return record.asset || undefined
    if (portId === 'text') return record.text || undefined
  }
  return output
}

function mediaPickerItemKey(input: CanvasResourceInput, index: number) {
  return [input.connectionId || input.nodeId, input.sourcePath || '', input.assetId || '', input.url || '', input.text || '', index].join('|')
}

function mediaPickerOutput(input: CanvasResourceInput) {
  const record = input.value && typeof input.value === 'object' ? input.value as Record<string, any> : {}
  const sourceMetadata = record.metadata && typeof record.metadata === 'object' ? record.metadata as Record<string, any> : {}
  const mediaKind = String(record.kind || record.mediaKind || record.assetKind || '').toLowerCase()
  const kind = input.type === 'image' || mediaKind === 'image' ? 'image' : mediaKind === 'video' ? 'video' : 'article'
  const title = String(record.title || input.title || '')
  const url = String(input.url || record.url || record.previewUrl || '')
  const previewUrl = String(record.previewUrl || input.url || record.url || '')
  const assetId = String(input.assetId || record.assetId || '')
  const text = String(input.text || record.description || record.text || title)
  const selection = {
    kind,
    title,
    url,
    previewUrl,
    assetId,
    text,
    platform: String(record.platform || ''),
    author: String(record.author || ''),
    sourceResultId: String(record.sourceResultId || record.id || ''),
    crawlerResult: sourceMetadata.result && typeof sourceMetadata.result === 'object' ? sourceMetadata.result : undefined,
    sourceNodeId: input.nodeId,
    sourceConnectionId: input.connectionId || '',
  }
  return {
    selection,
    image: kind === 'image' ? selection : undefined,
    asset: kind !== 'image' ? selection : undefined,
    text,
  }
}

function mediaPickerSelections(node: CanvasNode) {
  const persisted = node.metadata?.selectedMediaSelections
  if (Array.isArray(persisted)) {
    const selections = persisted.filter((item): item is Record<string, any> => Boolean(item) && typeof item === 'object')
    if (selections.length) return selections
  }
  const output = node.metadata?.output as Record<string, any> | undefined
  const selection = output?.selection
  return selection && typeof selection === 'object' ? [selection as Record<string, any>] : []
}

function nodeOutputValue(node: CanvasNode): unknown {
  const meta = node.metadata || {}
  /* 文本节点是内容源：对外输出永远以当前正文为准（2026-11-27 修复）。
     output 是运行/反推留下的历史快照，正文一改就过期；原先 output 优先判断排在文本分支前面，
     导致反推后的完整提示词被旧「短发女」盖掉，下游生图只发旧词（实测 prompt=短发女 + 短发女）。 */
  if (node.type === 'text' || node.type === 'content' || node.type === 'note') {
    return canvasNodeBasePrompt(node)
  }
  /* 视频/音频是播放/引用型载体：对外输出稳定的媒体描述，下游 media_picker 按 mediaKind 分流 */
  if (node.type === 'video' || node.type === 'audio') {
    const url = String(meta.content || meta.url || meta.previewUrl || (meta.output as any)?.url || '')
    return url ? {
      assetId: meta.assetId || '',
      text: String(meta.title || node.title || ''),
      url,
      assetType: node.type,
      mediaKind: node.type,
      source: 'canvas_media',
    } : ''
  }
  const output = meta.output as any
  if (output !== undefined && output !== null && output !== '') return output
  if (node.type === 'image') {
    const url = String(meta.imageUrl || meta.previewUrl || '')
    return url ? {
      url,
      text: meta.prompt || '',
      source: meta.source || 'canvas_image',
      assetId: meta.assetId || '',
      assetType: meta.assetType || '',
      mediaKind: meta.mediaKind || 'image',
    } : ''
  }
  if (node.type === 'asset') {
    const mediaKind = String(meta.mediaKind || meta.assetKind || '').toLowerCase()
    return {
      assetId: meta.assetId || '',
      text: meta.assetTitle || meta.assetId || '',
      url: meta.previewUrl || '',
      assetType: meta.assetType || '',
      mediaKind,
    }
  }
  return meta.prompt || meta.content || meta.searchKeyword || meta.assetId || ''
}

function stringifyNodeValue(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(stringifyNodeValue).filter(Boolean).join('\n')
  if (typeof value === 'object') {
    const record = value as Record<string, any>
    if (record.text) return String(record.text)
    if (record.content) return String(record.content)
    if (record.prompt) return String(record.prompt)
    if (record.url) return String(record.url)
    return JSON.stringify(value, null, 2)
  }
  return String(value)
}

function canvasInputType(node: CanvasNode, value: unknown, mappedField = false): CanvasResourceInput['type'] {
  if (mappedField) {
    if (value && typeof value === 'object') {
      const record = value as Record<string, any>
      if (Array.isArray(record.urls) || record.url || record.localPath) return 'image'
      if (record.assetId || Array.isArray(record.assetIds)) return 'asset'
      if (Array.isArray(record.results)) return 'json'
    }
    return 'text'
  }
  if (node.type === 'image' || node.type === 'image_model' || node.type === 'image_batch') return 'image'
  if (node.type === 'video' || node.type === 'audio') return node.type
  if (node.type === 'asset') return 'asset'
  if (node.type === 'platform_search') return 'json'
  if (value && typeof value === 'object') {
    const record = value as Record<string, any>
    if (Array.isArray(record.results)) return 'json'
    if (Array.isArray(record.urls) || record.url || record.localPath) return 'image'
    if (record.assetId || Array.isArray(record.assetIds)) return 'asset'
  }
  return 'text'
}

function resolveConnectionSourceValue(value: unknown, sourcePath?: string) {
  const normalizedPath = String(sourcePath || '').trim().replace(/^\$\.?/, '')
  if (!normalizedPath) return value
  const segments = (normalizedPath.match(/[^.[\]]+/g) || []) as string[]
  if (!segments.length) return value
  return segments.reduce((current: unknown, segment) => {
    if (current === null || current === undefined || typeof current !== 'object') return undefined
    return (current as Record<string, unknown>)[segment]
  }, value)
}

function buildCanvasNodeInputs(nodeId: string, document?: CanvasDocument): CanvasResourceInput[] {
  if (!document) return []
  return document.connections
    .filter((connection) => connection.toNodeId === nodeId)
    .flatMap((connection) => {
      const sourceNode = document.nodes.find((candidate) => candidate.id === connection.fromNodeId)
      if (!sourceNode) return []
      const sourcePort = sourceNode.outputs?.find((port) => port.id === connection.fromPortId)
      const sourcePath = String(connection.metadata?.sourcePath || '').trim()
      const value = resolveConnectionSourceValue(nodeOutputForPort(sourceNode, connection.fromPortId), sourcePath)
      if (value === undefined || value === null) return []
      const declaredType = String(sourcePort?.dataType || '').replace(/\[\]$/, '') as CanvasResourceInput['type'] | ''
      const values = sourcePort?.multiple && Array.isArray(value) ? value : [value]
      return values.flatMap((item, itemIndex) => {
        const type = declaredType || canvasInputType(sourceNode, item, Boolean(sourcePath))
        const record = item && typeof item === 'object' ? item as Record<string, any> : {}
        const title = String(record.title || sourceNode.title || '')
        const base = {
          nodeId: sourceNode.id,
          connectionId: connection.id,
          sourcePath,
          targetPortId: connection.toPortId || '',
          type,
          title: values.length > 1 ? `${title} ${itemIndex + 1}` : title,
          value: item,
        }
        const text = stringifyNodeValue(item)
        if (type === 'asset' || type === 'video' || type === 'audio') {
          const assetId = String(record.assetId || record.id || sourceNode.metadata?.assetId || '')
          return [{
            ...base,
            assetId,
            url: String(record.url || record.previewUrl || record.content || ''),
            text: text || String(record.description || record.title || assetId),
          }]
        }
        if (type === 'image') {
          const url = String(record.url || record.previewUrl || record.urls?.[0] || record.localPath || record.localPaths?.[0] || (typeof item === 'string' ? item : ''))
          const assetId = String(record.assetId || record.assetIds?.[0] || sourceNode.metadata?.assetId || '')
          return url ? [{ ...base, url, assetId, text: text || String(record.description || record.title || url) }] : []
        }
        if (type === 'json') return [{ ...base, text: text || outputPreview(item) }]
        return text ? [{ ...base, text }] : []
      })
    })
}
function inputReferenceLabel(input: CanvasResourceInput, index: number) {
  if (input.type === 'image') return `image${index + 1}`
  if (input.type === 'video') return `video${index + 1}`
  if (input.type === 'audio') return `audio${index + 1}`
  if (input.type === 'asset') return `asset${index + 1}`
  if (input.type === 'json') return `result${index + 1}`
  return `text${index + 1}`
}

function selectInputsForPrompt(inputs: CanvasResourceInput[], prompt: string) {
  const ids = Array.from(prompt.matchAll(CONFIG_REFERENCE_PATTERN)).map((match) => match[1]).filter(Boolean)
  if (!ids.length) return inputs
  const selectedNodeIds = new Set(ids)
  // A multiple output (for example media_picker.images) creates several inputs
  // with the same source node ID. Explicit node references must retain all of them.
  return inputs.filter((input) => selectedNodeIds.has(input.nodeId))
}

function disabledInputNodeIds(node: CanvasNode) {
  const ids = node.metadata?.disabledInputNodeIds
  return Array.isArray(ids) ? ids.map((id) => String(id)).filter(Boolean) : []
}

function disabledInputConnectionIds(node: CanvasNode) {
  const ids = node.metadata?.disabledInputConnectionIds
  return Array.isArray(ids) ? ids.map((id) => String(id)).filter(Boolean) : []
}

function selectedInputsForNode(node: CanvasNode, inputs: CanvasResourceInput[], prompt: string) {
  const disabledNodes = new Set(disabledInputNodeIds(node))
  const disabledConnections = new Set(disabledInputConnectionIds(node))
  return selectInputsForPrompt(inputs.filter((input) => !disabledNodes.has(input.nodeId) && !disabledConnections.has(input.connectionId || '')), prompt)
}

function inputSnapshot(inputs: CanvasResourceInput[]) {
  return inputs.map((input) => ({
    nodeId: input.nodeId,
    connectionId: input.connectionId || '',
    sourcePath: input.sourcePath || '',
    targetPortId: input.targetPortId || '',
    title: input.title,
    type: input.type,
    assetId: input.assetId || '',
    url: input.url || '',
    text: input.text ? input.text.slice(0, 1200) : '',
  }))
}

function inputsForTargetPort(inputs: CanvasResourceInput[], targetPortId?: string) {
  if (!targetPortId) return []
  return inputs.filter((input) => input.targetPortId === targetPortId)
}

/* 节点正文口径：文本节点的正文是 content（老 prompt/llm 迁移时已写进 content），
   其余节点仍以 prompt 为主。运行、面板、链路续跑都用这一份，避免两处口径不一致。 */
function canvasNodeBasePrompt(node: CanvasNode) {
  const meta = node.metadata || {}
  const content = String(meta.content || '').trim()
  if ((node.type === 'text' || node.type === 'content' || node.type === 'note') && content) return content
  /* 视频/音频的 content 是媒体地址，不是提示词；生成提示词只认 prompt，避免把 URL 发给模型。 */
  if (node.type === 'video' || node.type === 'audio') return String(meta.prompt || '').trim()
  return String(meta.prompt || content || meta.searchKeyword || '').trim()
}

function buildPromptFromInputs(
  inputs: CanvasResourceInput[],
  basePrompt: string,
  options: { includeInputLabels?: boolean } = {},
) {
  const includeInputLabels = options.includeInputLabels !== false
  const prompt = basePrompt.trim()
  if (Array.from(prompt.matchAll(CONFIG_REFERENCE_PATTERN)).length) {
    const counts = { text: 0, image: 0, asset: 0, json: 0 }
    const inputsByNodeId = new Map<string, CanvasResourceInput[]>()
    inputs.forEach((input) => {
      const collection = inputsByNodeId.get(input.nodeId) || []
      collection.push(input)
      inputsByNodeId.set(input.nodeId, collection)
    })
    const textBlocks: string[] = []
    let nextPrompt = ''
    let lastIndex = 0

    for (const match of prompt.matchAll(CONFIG_REFERENCE_PATTERN)) {
      if (match.index === undefined) continue
      nextPrompt += prompt.slice(lastIndex, match.index)
      const referencedInputs = inputsByNodeId.get(match[1]) || []
      if (referencedInputs.length) {
        const inlineValues: string[] = []
        referencedInputs.forEach((input) => {
          const label = inputReferenceLabel(input, counts[input.type]++)
          const inlineText = input.text || ''
          if (!includeInputLabels && (input.type === 'text' || input.type === 'json' || input.type === 'asset')) {
            inlineValues.push(inlineText)
          } else {
            inlineValues.push(input.type === 'text' || input.type === 'json' ? `[${label}]` : label)
          }
          if ((input.type === 'text' || input.type === 'json' || input.type === 'asset') && input.text) {
            textBlocks.push(includeInputLabels ? `[${label} ${input.title}]\n${input.text}` : input.text)
          }
        })
        nextPrompt += inlineValues.filter(Boolean).join(' ')
      }
      lastIndex = match.index + match[0].length
    }

    nextPrompt += prompt.slice(lastIndex)
    return [nextPrompt.trim(), textBlocks.join('\n\n')].filter(Boolean).join('\n\n').trim()
  }

  const upstreamText = inputs
    .map((input) => {
      if (!input.text) return ''
      return includeInputLabels ? `[${input.title}]\n${input.text}` : input.text
    })
    .filter(Boolean)
    .join('\n\n')
  return [prompt, upstreamText].filter(Boolean).join('\n\n').trim()
}

function referenceAssetIdsFromInputs(inputs: CanvasResourceInput[], prompt: string) {
  return Array.from(new Set(selectInputsForPrompt(inputs, prompt)
    .filter((input) => {
      if (input.type === 'image') return true
      if (input.type !== 'asset') return false
      const value = input.value && typeof input.value === 'object' ? input.value as Record<string, any> : {}
      const mediaKind = String(value.mediaKind || value.assetKind || '').toLowerCase()
      const assetType = String(value.assetType || '').toLowerCase()
      return mediaKind === 'image' || assetType.includes('image')
    })
    .map((input) => input.assetId)
    .filter((id): id is string => Boolean(id))))
}

function referenceImageUrlsFromInputs(inputs: CanvasResourceInput[], prompt: string) {
  return Array.from(new Set(selectInputsForPrompt(inputs, prompt).map((input) => input.url).filter((url): url is string => Boolean(url))))
}

function referenceImageCollectionFromInputs(inputs: CanvasResourceInput[], prompt: string) {
  return selectInputsForPrompt(inputs, prompt)
    .filter((input) => input.type === 'image')
    .map((input) => ({
      node_id: input.nodeId,
      kind: input.type,
      title: input.title,
      url: input.url || '',
      asset_id: input.assetId || '',
      text: input.text || '',
      source: 'creative_canvas',
    }))
}

const PROMPT_REFERENCE_METADATA_KEYS = [
  'promptReferenceId',
  'promptReferenceSourceId',
  'promptReferenceTitle',
  'promptReferenceCategory',
  'promptReferenceSourceUrl',
  'promptReferenceModelGroup',
  'promptReferenceSourceName',
  'promptReferenceImages',
] as const

function pickPromptReferenceMetadata(meta: Record<string, any>) {
  const picked: Record<string, unknown> = {}
  PROMPT_REFERENCE_METADATA_KEYS.forEach((key) => {
    const value = meta[key]
    if (value !== undefined && value !== null && value !== '') picked[key] = value
  })
  return picked
}

function summarizeInputs(inputs: CanvasResourceInput[]) {
  return {
    textCount: inputs.filter((input) => input.type === 'text').length,
    imageCount: inputs.filter((input) => input.type === 'image').length,
    assetCount: inputs.filter((input) => input.type === 'asset').length,
    jsonCount: inputs.filter((input) => input.type === 'json').length,
  }
}

function cloneDocument(document: CanvasDocument): CanvasDocument {
  return JSON.parse(JSON.stringify(document)) as CanvasDocument
}

type CanvasNodePlacement = Pick<CanvasNode, 'width' | 'height'> & Partial<Pick<CanvasNode, 'type'>>

function canvasNodeVisualHeight(node: CanvasNodePlacement) {
  const minimums: Partial<Record<CanvasNodeType, number>> = {
    text: 260,
    note: 220,
    content: 260,
    prompt: 260,
    llm: 262,
    platform_search: 236,
    media_picker: 280,
    video: 236,
    audio: 120,
    asset: 180,
  }
  return Math.max(node.height, node.type ? (minimums[node.type] || 0) : 0)
}

function canvasNodesOverlap(
  left: { x: number; y: number; width: number; height: number },
  right: { x: number; y: number; width: number; height: number },
  clearance = 22,
) {
  return (
    left.x < right.x + right.width + clearance
    && left.x + left.width + clearance > right.x
    && left.y < right.y + right.height + clearance
    && left.y + left.height + clearance > right.y
  )
}

/**
 * Keep materialized search media close to its picker without hiding an earlier result.
 * Each repeated item claims the next free vertical lane on the picker's output side.
 */
function suggestCanvasNodePosition(
  occupiedNodes: CanvasNode[],
  node: CanvasNodePlacement,
  preferred: { x: number; y: number },
  options: { ignoreNodeId?: string } = {},
) {
  const visualHeight = canvasNodeVisualHeight(node)
  const rowStride = visualHeight + 30
  const columnStride = node.width + 76

  for (let attempt = 0; attempt < 80; attempt += 1) {
    const row = attempt % 8
    const column = Math.floor(attempt / 8)
    const candidate = {
      x: preferred.x + column * columnStride,
      y: preferred.y + row * rowStride,
      width: node.width,
      height: visualHeight,
    }
    const occupied = occupiedNodes.some((existing) => {
      if (existing.id === options.ignoreNodeId) return false
      return canvasNodesOverlap(candidate, {
        x: existing.position.x,
        y: existing.position.y,
        width: existing.width,
        height: canvasNodeVisualHeight(existing),
      })
    })
    if (!occupied) return { x: candidate.x, y: candidate.y }
  }

  return { x: preferred.x, y: preferred.y + 80 * rowStride }
}

function suggestMediaSelectionPosition(
  document: CanvasDocument,
  picker: CanvasNode,
  node: CanvasNodePlacement,
  kind: 'image' | 'video' | 'article',
) {
  return suggestCanvasNodePosition(
    document.nodes,
    node,
    {
      x: picker.position.x + picker.width + 92,
      y: picker.position.y + (kind === 'image' ? 0 : 34),
    },
    { ignoreNodeId: picker.id },
  )
}

function normalizeCanvasConnection(value: unknown): CanvasConnection | null {
  if (!value || typeof value !== "object") return null
  const connection = value as Partial<CanvasConnection>
  const id = String(connection.id || "").trim()
  const fromNodeId = String(connection.fromNodeId || "").trim()
  const toNodeId = String(connection.toNodeId || "").trim()
  const fromPortId = String(connection.fromPortId || "").trim()
  const toPortId = String(connection.toPortId || "").trim()
  if (!id || !fromNodeId || !toNodeId || !fromPortId || !toPortId) return null
  return {
    ...connection,
    id,
    fromNodeId,
    toNodeId,
    fromPortId,
    toPortId,
  }
}
function normalizeCanvasDocument(value: unknown): CanvasDocument | null {
  if (!value || typeof value !== 'object') return null
  const doc = value as Partial<CanvasDocument>
  if (!doc.id || !doc.title || !doc.viewport || !Array.isArray(doc.nodes) || !Array.isArray(doc.connections)) return null
  return pruneConnectedImageReferences(migrateLegacyTextNodes({
    id: String(doc.id),
    title: String(doc.title),
    description: doc.description,
    projectId: doc.projectId,
    viewport: doc.viewport,
    nodes: doc.nodes.map(normalizeCanvasNode),
    connections: doc.connections.map(normalizeCanvasConnection).filter((connection): connection is CanvasConnection => Boolean(connection)),
    createdAt: doc.createdAt || nowIso(),
    updatedAt: nowIso(),
  }))
}

/**
 * 清掉「既有连线、又写了显式参考」的重复图（早年蒙版 / 多角度节点就是这么建的）。
 * 连线是权威来源：同一张图有连线时，显式那份既不参与生成（会被 imageReferenceInputs 跳过），
 * 在参考内容栏还会多出一个 chip，而那个 chip 的 × 只删元数据、连线仍在 → 看起来「删不掉」。
 * 放在归一化里，老画布一打开就修好，不用手工改数据。
 */
function pruneConnectedImageReferences(document: CanvasDocument): CanvasDocument {
  const nodeById = new Map(document.nodes.map((node) => [node.id, node]))
  /* 每个节点「连线已经能提供的图」的身份集合：来源节点 ID / 该节点素材 ID / 该节点图片地址。
     显式参考只要命中任一身份，就说明这张图已经由连线提供。 */
  const connectedIdentities = new Map<string, Set<string>>()
  document.connections.forEach((connection) => {
    if (!connection.fromNodeId || !connection.toNodeId) return
    const sourceNode = nodeById.get(connection.fromNodeId)
    if (!sourceNode) return
    const identities = connectedIdentities.get(connection.toNodeId) || new Set<string>()
    canvasImageReferenceIdentities({
      sourceNodeId: sourceNode.id,
      assetId: String(sourceNode.metadata?.assetId || '') || undefined,
      url: canvasNodeImageUrl(sourceNode) || undefined,
    }).forEach((identity) => identities.add(identity))
    connectedIdentities.set(connection.toNodeId, identities)
  })
  let changed = false
  const nodes = document.nodes.map((node) => {
    const references = node.metadata?.imageReferences
    if (!Array.isArray(references) || !references.length) return node
    const identities = connectedIdentities.get(node.id)
    if (!identities) return node
    const kept = references.filter((reference) => (
      !canvasImageReferenceIdentities(reference).some((identity) => identities.has(identity))
    ))
    if (kept.length === references.length) return node
    changed = true
    return { ...node, metadata: { ...node.metadata, imageReferences: kept } }
  })
  return changed ? { ...document, nodes } : document
}

function normalizeCanvasDocumentsResponse(value: any): CanvasDocument[] {
  const items = Array.isArray(value) ? value : (Array.isArray(value?.data) ? value.data : [])
  return items
    .map((item) => normalizeCanvasDocument(item))
    .filter((item): item is CanvasDocument => Boolean(item))
}

function isRunnableCanvasNode(node: CanvasNode) {
  return ['text', 'content', 'prompt', 'asset', 'image', 'video', 'audio', 'llm', 'platform_search', 'media_picker', 'image_transform', 'image_model', 'image_batch'].includes(node.type)
}

function buildWorkflowExecutionPlan(document: CanvasDocument | undefined, targetNodeId: string): WorkflowExecutionPlan {
  if (!document || !targetNodeId) return { items: [], hasCycle: false, missingNodeIds: [] }
  const nodeById = new Map(document.nodes.map((node) => [node.id, node]))
  const upstreamByTarget = new Map<string, string[]>()
  document.connections.forEach((connection) => {
    if (!connection.fromNodeId || !connection.toNodeId) return
    const upstream = upstreamByTarget.get(connection.toNodeId) || []
    upstream.push(connection.fromNodeId)
    upstreamByTarget.set(connection.toNodeId, upstream)
  })

  const visited = new Set<string>()
  const visiting = new Set<string>()
  const missingNodeIds = new Set<string>()
  const ordered: CanvasNode[] = []
  let hasCycle = false

  const visit = (nodeId: string) => {
    if (visited.has(nodeId)) return
    if (visiting.has(nodeId)) {
      hasCycle = true
      return
    }
    const node = nodeById.get(nodeId)
    if (!node) {
      missingNodeIds.add(nodeId)
      return
    }
    visiting.add(nodeId)
    ;(upstreamByTarget.get(nodeId) || []).forEach(visit)
    visiting.delete(nodeId)
    visited.add(nodeId)
    ordered.push(node)
  }

  visit(targetNodeId)
  return {
    items: ordered.map((node) => ({
      nodeId: node.id,
      title: node.title,
      type: node.type,
      runnable: isRunnableCanvasNode(node),
    })),
    hasCycle,
    missingNodeIds: Array.from(missingNodeIds),
  }
}

export default function CanvasPage() {
  const { message } = App.useApp()
  /* 画布主题跟随全局主题（deep / moonlight / dawn 三主题与 constants/theme 同名） */
  const { themeId: appThemeId } = useTheme()
  const canvasColorTheme: CanvasColorTheme = appThemeId === 'moonlight' || appThemeId === 'dawn' ? appThemeId : 'deep'
  const navigate = useNavigate()
  const [documents, setDocuments] = useState<CanvasDocument[]>(() => loadDocuments())
  const [activeId, setActiveId] = useState(() => documents[0]?.id || '')
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([])
  /* 选中的连线（2026-12-05 第四刀）：与节点选中互斥——点连线清节点、点节点清连线 */
  const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null)
  /* 双击空白弹创建菜单（翻译参考项目）：记录双击的屏幕/世界坐标 */
  const [quickCreate, setQuickCreate] = useState<{ screenX: number; screenY: number; worldX: number; worldY: number } | null>(null)
  /* Surface 回传选区变化时收掉双击菜单：点空白/点节点都算离开菜单上下文 */
  const handleSelectNodes = useCallback((ids: string[]) => {
    setSelectedNodeIds(ids)
    setQuickCreate(null)
    if (ids.length) setSelectedConnectionId(null)
  }, [])
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null)
  /* AI 拆镜：文本节点浮条「AI 拆镜」→ 弹窗预览 → 确认建分镜节点 */
  const [aiSplitNodeId, setAiSplitNodeId] = useState<string | null>(null)
  /* 编辑弹窗族（第一刀：裁剪 / 蒙版；第二刀：切分 / 放大 / 多角度；第三刀：本地调整）。
     dataUrl 是把节点图读成本机可读后的副本——弹窗要读像素画蒙版/裁剪/切分，
     外部 CDN 直链会因缺 CORS 污染 canvas。 */
  const [imageEditState, setImageEditState] = useState<{
    mode: 'crop' | 'mask' | 'split' | 'upscale' | 'angle' | 'adjust'
    nodeId: string
    dataUrl: string
  } | null>(null)
  /* 对比查看（任务 10）：选两个有图的节点 → dock「对比」 */
  const [compareOpen, setCompareOpen] = useState(false)
  /* 版本记录（任务 27）：存版 / 回到这版 / 删 */
  const [versionOpen, setVersionOpen] = useState(false)
  const [llmConnectors, setLlmConnectors] = useState<ConnectorOption[]>([])
  const [imageConnectors, setImageConnectors] = useState<ConnectorOption[]>([])
  const [videoConnectors, setVideoConnectors] = useState<ConnectorOption[]>([])
  const [platforms, setPlatforms] = useState<PlatformOption[]>([])
  // 平台连接（供 platform_search 节点带登录态搜索用）
  //
  // ⚠️ 之前画布没有连接态，platform_search 不传 conn_id，
  //    抖音会退化成游客态（status_code=2483）→ 结果恒为 0。
  const [platformConns, setPlatformConns] = useState<any[]>([])

  useEffect(() => {
    listPlatformConnections()
      .then((res: any) => {
        // 接口返回 {success, connections:[...]}（不是 data）
        setPlatformConns(
          (res?.connections || []).filter((c: any) => c.status === 'active'),
        )
      })
      .catch(() => setPlatformConns([]))
  }, [])
  const [assetPickerOpen, setAssetPickerOpen] = useState(false)
  const [promptReferencePickerOpen, setPromptReferencePickerOpen] = useState(false)
  /* Prompt 参考选择器专用目标节点：不要复用 editingNodeId，否则选参考会连带打开右侧「节点配置」抽屉 */
  const [promptReferenceTargetNodeId, setPromptReferenceTargetNodeId] = useState<string | null>(null)
  const [assetSearch, setAssetSearch] = useState('')
  const [assetType, setAssetType] = useState<string>('image')
  const [assetLoading, setAssetLoading] = useState(false)
  const [assets, setAssets] = useState<AssetOption[]>([])
  const [historyPast, setHistoryPast] = useState<CanvasDocument[]>([])
  const [historyFuture, setHistoryFuture] = useState<CanvasDocument[]>([])
  const [remoteLoaded, setRemoteLoaded] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [workflowRunningNodeId, setWorkflowRunningNodeId] = useState('')
  const workflowRunningTargetRef = useRef('')
  const resumeWorkflowRef = useRef<(request: WorkflowResumeRequest) => Promise<void>>(async () => {})
  const [inspectorExpanded, setInspectorExpanded] = useState(false)
  const [canvasCompact, setCanvasCompact] = useState(() => typeof window !== 'undefined' && window.innerWidth < 1180)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const imageUploadInputRef = useRef<HTMLInputElement | null>(null)
  const imageUploadTargetRef = useRef<string>('')
  /* 视频/音频上传：走素材库 /assets/upload，节点只存 assetId + 预览 URL，不把大文件塞进画布 JSON */
  const mediaUploadInputRef = useRef<HTMLInputElement | null>(null)
  const mediaUploadTargetRef = useRef<{ nodeId: string; kind: 'video' | 'audio' | 'reference' } | null>(null)
  const documentsRef = useRef<CanvasDocument[]>(documents)
  const saveTimerRef = useRef<number | null>(null)
  const saveErrorShownRef = useRef(false)

  const activeDocument = documents.find((doc) => doc.id === activeId) || documents[0]
  const activeDocumentRef = useRef<CanvasDocument | undefined>(activeDocument)
  const editingNode = activeDocument?.nodes.find((node) => node.id === editingNodeId) || null

  /* 图片/视频节点显示宽度：按素材自然宽高比 × 节点高度（参考项目 naturalWidth/naturalHeight 口径），
     img/video 用 contain 完整显示，卡片不留黑边。只改显示、不改持久化的 node.width/height；
     连线锚点由 Surface 的 DOM 实测自动跟随，避免硬算。
     视频首帧如果是图片（mediaKind=image），走 img 探测，跟图片节点同口径。 */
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

  useEffect(() => {
    documentsRef.current = documents
    activeDocumentRef.current = activeDocument
  }, [documents, activeDocument])
  useEffect(() => {
    const syncCompactMode = () => setCanvasCompact(window.innerWidth < 1180)
    syncCompactMode()
    window.addEventListener('resize', syncCompactMode)
    return () => window.removeEventListener('resize', syncCompactMode)
  }, [])

  useEffect(() => {
    saveDocuments(documents)
  }, [documents])

  useEffect(() => {
    let cancelled = false
    const loadRemoteDocuments = async () => {
      try {
        const res = await listCanvasDocuments()
        const remoteDocs = normalizeCanvasDocumentsResponse(res)
        if (cancelled) return
        if (remoteDocs.length) {
          setDocuments(remoteDocs)
          setActiveId(remoteDocs[0]?.id || '')
          setSelectedNodeIds([])
        } else {
          await Promise.all(documents.map((doc) => createCanvasDocument(doc).catch(() => null)))
        }
      } catch {
        // Keep localStorage documents when the backend is unavailable or not migrated yet.
      } finally {
        if (!cancelled) setRemoteLoaded(true)
      }
    }
    loadRemoteDocuments()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!remoteLoaded) return
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(async () => {
      setSyncing(true)
      try {
        await Promise.all(documents.map((doc) => saveCanvasDocument(doc.id, doc)))
        saveErrorShownRef.current = false
      } catch {
        if (!saveErrorShownRef.current) {
          message.warning('画布已保存到本地，后端同步失败')
          saveErrorShownRef.current = true
        }
      } finally {
        setSyncing(false)
      }
    }, 650)
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    }
  }, [documents, remoteLoaded])

  useEffect(() => {
    let cancelled = false
    const pollPendingGenerationNodes = async () => {
      const snapshot = documentsRef.current
      const pending = snapshot.flatMap((document) => document.nodes
        .filter((node) => (node.type === 'image_model' || node.type === 'video')
          && String(node.metadata?.status || '') === 'running'
          && String(node.metadata?.asyncTaskId || ''))
        .map((node) => ({
          kind: node.type === 'video' ? 'video' as const : 'image' as const,
          documentId: document.id,
          nodeId: node.id,
          taskId: String(node.metadata?.asyncTaskId),
          provider: String(node.metadata?.asyncTaskProvider || ''),
        })))
      for (const item of pending) {
        try {
          if (item.kind === 'video') {
            const result = await getVideoTask(item.taskId, item.provider || undefined) as CanvasVideoTaskResult
            if (cancelled) return
            const status = String(result.status || 'pending')
            /* 轮询瞬态失败（429 限流 / 5xx / 超时）不能判任务失败：后端任务台账仍是 processing，
               这里一旦写 error 就永久停止轮询，视频明明还在供应商队列里。保持 running，下一轮重试。 */
            if (result.success === false && !result.terminal
              && /(429|too many requests|timeout|timed out|temporar|network|5\d\d)/i.test(String(result.error || ''))) {
              continue
            }
            if ((result.success || result.terminal) && status === 'done') {
              setDocuments((current) => {
                const next = current.map((document) => document.id !== item.documentId ? document : {
                  ...document,
                  nodes: document.nodes.map((node) => node.id !== item.nodeId ? node : {
                    ...node,
                    metadata: { ...(node.metadata || {}), ...videoResultMetadataPatch(result) },
                  }),
                  updatedAt: nowIso(),
                })
                documentsRef.current = next
                const nextDocument = next.find((document) => document.id === item.documentId)
                if (nextDocument && activeDocumentRef.current?.id === item.documentId) {
                  activeDocumentRef.current = nextDocument
                  window.setTimeout(() => {
                    void resumeWorkflowRef.current({
                      documentId: item.documentId,
                      waitingNodeId: item.nodeId,
                      taskId: item.taskId,
                    })
                  }, 0)
                }
                return next
              })
              continue
            }
            if (result.success === false || status === 'error' || status === 'failed' || status === 'cancelled') {
              setDocuments((current) => current.map((document) => document.id !== item.documentId ? document : {
                ...document,
                nodes: document.nodes.map((node) => node.id !== item.nodeId ? node : {
                  ...node,
                  metadata: {
                    ...(node.metadata || {}),
                    status: 'error',
                    asyncTaskStatus: status,
                    asyncTaskProgress: Number(result.progress || 0),
                    error: result.error || '视频生成失败',
                    lastRunAt: nowIso(),
                  },
                }),
                updatedAt: nowIso(),
              }))
              continue
            }
            setDocuments((current) => {
              const target = current.find((document) => document.id === item.documentId)
                ?.nodes.find((node) => node.id === item.nodeId)
              /* 轮询没变化就别造新对象：documents 一变，650ms 防抖后就会 PUT 整份画布。
                 供应商长时间 pending 时这个无意义写入就是「一直自动同步」的来源。 */
              if (!target
                || (String(target.metadata?.asyncTaskStatus || '') === status
                  && Number(target.metadata?.asyncTaskProgress || 0) === Number(result.progress || 0))) {
                return current
              }
              return current.map((document) => document.id !== item.documentId ? document : {
                ...document,
                nodes: document.nodes.map((node) => node.id !== item.nodeId ? node : {
                  ...node,
                  metadata: {
                    ...(node.metadata || {}),
                    asyncTaskStatus: status,
                    asyncTaskProgress: Number(result.progress || 0),
                  },
                }),
              })
            })
            continue
          }
          const result = await getImageTask(item.taskId, item.provider || undefined) as CanvasImageTaskResult
          if (cancelled) return
          const status = String(result.status || 'pending')
          if (result.success && status === 'done') {
            setDocuments((current) => {
              const document = current.find((candidate) => candidate.id === item.documentId)
              const node = document?.nodes.find((candidate) => candidate.id === item.nodeId)
              if (!document || !node || String(node.metadata?.asyncTaskId || '') !== item.taskId) return current
              const finalized = finalizePendingImageTask(document, node, result)
              const nextDocument = { ...document, ...finalized, updatedAt: nowIso() }
              const next = current.map((candidate) => candidate.id === document.id ? nextDocument : candidate)
              documentsRef.current = next
              if (activeDocumentRef.current?.id === document.id) activeDocumentRef.current = nextDocument
              if (finalized.addedNodeIds.length && activeDocumentRef.current?.id === document.id) {
                setSelectedNodeIds(finalized.addedNodeIds.slice(0, 1))
              }
              if (activeDocumentRef.current?.id === document.id) {
                window.setTimeout(() => {
                  void resumeWorkflowRef.current({
                    documentId: document.id,
                    waitingNodeId: node.id,
                    taskId: item.taskId,
                  })
                }, 0)
              }
              return next
            })
            continue
          }
          if (result.success === false || status === 'error' || status === 'failed') {
            setDocuments((current) => current.map((document) => document.id !== item.documentId ? document : {
              ...document,
              nodes: document.nodes.map((node) => node.id !== item.nodeId ? node : {
                ...node,
                metadata: {
                  ...(node.metadata || {}),
                  status: 'error',
                  asyncTaskStatus: status || 'error',
                  asyncTaskProgress: Number(result.progress || 0),
                  error: describeGenerationError(
                    String((result as { provider?: string }).provider || node.metadata?.provider || ''),
                    result.error || '\u5f02\u6b65\u751f\u56fe\u5931\u8d25',
                  ),
                  lastRunAt: nowIso(),
                },
              }),
              updatedAt: nowIso(),
            }))
            continue
          }
          setDocuments((current) => {
            const target = current.find((document) => document.id === item.documentId)
              ?.nodes.find((node) => node.id === item.nodeId)
            if (!target
              || (String(target.metadata?.asyncTaskStatus || '') === status
                && Number(target.metadata?.asyncTaskProgress || 0) === Number(result.progress || 0))) {
              return current
            }
            return current.map((document) => document.id !== item.documentId ? document : {
              ...document,
              nodes: document.nodes.map((node) => node.id !== item.nodeId ? node : {
                ...node,
                metadata: {
                  ...(node.metadata || {}),
                  asyncTaskStatus: status,
                  asyncTaskProgress: Number(result.progress || 0),
                },
              }),
            })
          })
        } catch {
          // Keep the task in running state. A temporary network failure must not
          // erase the task id; the next polling interval will retry it.
        }
      }
    }
    pollPendingGenerationNodes()
    const timer = window.setInterval(pollPendingGenerationNodes, 5000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    const document = activeDocumentRef.current
    if (!document) return
    for (const traceOwner of document.nodes) {
      const trace = traceOwner.metadata?.workflowTrace as WorkflowTrace | undefined
      if (!trace || trace.status !== 'waiting') continue
      const waitingStep = trace.steps.find((step) => step.status === 'waiting')
      if (!waitingStep) continue
      const completedNode = document.nodes.find((node) => node.id === waitingStep.nodeId)
      if (String(completedNode?.metadata?.status || '') !== 'success') continue
      void resumeWorkflowRef.current({
        documentId: document.id,
        waitingNodeId: waitingStep.nodeId,
        taskId: String((completedNode?.metadata?.output as Record<string, unknown> | undefined)?.taskId || ''),
      })
      break
    }
  }, [activeDocument?.id, activeDocument?.updatedAt])

  useEffect(() => {
    const loadOptions = async () => {
      try {
        const [llmRes, imageRes, videoRes, platformRes] = await Promise.all([
          listConnectors({ provider_type: 'llm', active_only: true }),
          getImageBackends(),
          getVideoBackends(),
          getCrawlerPlatforms(),
        ])
        setLlmConnectors(normalizeConnectors(llmRes))
        setImageConnectors(normalizeImageBackends(imageRes))
        setVideoConnectors(normalizeVideoBackends(videoRes))
        setPlatforms(normalizePlatforms(platformRes))
      } catch {
        setLlmConnectors([])
        setImageConnectors([])
        setVideoConnectors([])
        setPlatforms([])
      }
    }
    loadOptions()
  }, [])

  const loadAssetOptions = async (nextSearch = assetSearch, nextType = assetType) => {
    setAssetLoading(true)
    try {
      const res = await listAssets({
        asset_type: nextType || undefined,
        search: nextSearch || undefined,
        page_size: 40,
      })
      setAssets(normalizeAssets(res))
    } catch (error: any) {
      setAssets([])
      message.error(error?.message || '加载素材失败')
    } finally {
      setAssetLoading(false)
    }
  }

  useEffect(() => {
    if (assetPickerOpen) loadAssetOptions()
  }, [assetPickerOpen])

  useEffect(() => {
    // Project graph imports must target the remote document, not the local fallback that mount renders first.
    if (!remoteLoaded) return
    const queued = consumeCanvasImportQueue()
    if (!queued.length) return

    let targetDocId = ''
    let importedIds: string[] = []
    const projectId = queued.find((item) => item.projectId)?.projectId

    setDocuments((prev) => {
      if (!prev.length) return prev
      let targetIndex = projectId ? prev.findIndex((doc) => doc.projectId === projectId) : -1
      if (targetIndex < 0) targetIndex = prev.findIndex((doc) => doc.id === activeId)
      if (targetIndex < 0) targetIndex = 0

      const target = prev[targetIndex]
      const existingIds = new Set(target.nodes.map((node) => node.id))
      const baseX = Math.round((180 - target.viewport.x) / target.viewport.k)
      const baseY = Math.round((160 - target.viewport.y) / target.viewport.k)
      const occupiedNodes = [...target.nodes]
      const importedNodes = queued.map((item, index) => {
        let id = item.node.id || `node-import-${Date.now()}-${index}`
        if (existingIds.has(id)) id = `${id}-${Date.now()}-${index}`
        existingIds.add(id)
        const normalized = normalizeCanvasNode({
          ...item.node,
          id,
          metadata: {
            ...(item.node.metadata || {}),
            projectId: item.projectId || item.node.metadata?.projectId,
            sourceNodeId: item.sourceNodeId || item.node.metadata?.sourceNodeId,
            importedFrom: 'project_graph',
            importedAt: nowIso(),
          },
        })
        const imported = {
          ...normalized,
          position: suggestCanvasNodePosition(occupiedNodes, normalized, {
            x: baseX + (target.nodes.length + index) * 28,
            y: baseY + (target.nodes.length + index) * 28,
          }),
        }
        occupiedNodes.push(imported)
        return imported
      })

      targetDocId = target.id
      importedIds = importedNodes.map((node) => node.id)

      const next = prev.map((doc, index) => (
        index === targetIndex
          ? {
              ...doc,
              projectId: doc.projectId || projectId,
              nodes: [...doc.nodes, ...importedNodes],
              updatedAt: nowIso(),
            }
          : doc
      ))
      documentsRef.current = next
      activeDocumentRef.current = next[targetIndex]
      return next
    })

    if (targetDocId) setActiveId(targetDocId)
    if (importedIds.length) setSelectedNodeIds(importedIds)
    message.success(`已导入 ${queued.length} 个关系图谱节点`)
  }, [remoteLoaded])

  useEffect(() => {
    if (!remoteLoaded) return
    const results = consumeCanvasImageEditorResults()
    if (!results.length) return

    let returnedNodeIds: string[] = []
    let returnedDocumentId = ''
    setDocuments((prev) => prev.map((doc) => {
      const matching = results.filter((item) => item.documentId === doc.id)
      if (!matching.length) return doc
      const existingIds = new Set(doc.nodes.map((node) => node.id))
      const nextNodes = [...doc.nodes]
      const nextConnections = [...doc.connections]
      matching.forEach((item, index) => {
        const sourceNode = doc.nodes.find((node) => node.id === item.sourceNodeId)
        if (!sourceNode) return
        const template = NODE_TEMPLATES.find((entry) => entry.type === 'image') || NODE_TEMPLATES[0]
        const nodeId = `node-image-editor-${Date.now()}-${index}`
        if (existingIds.has(nodeId)) return
        existingIds.add(nodeId)
        const returnedNode: CanvasNode = {
          id: nodeId,
          type: 'image',
          title: `${item.sourceTitle || sourceNode.title} edit`,
          position: { x: sourceNode.position.x + sourceNode.width + 96, y: sourceNode.position.y + 24 },
          width: template.width,
          height: template.height,
          inputs: template.inputs ? clonePorts(template.inputs) : undefined,
          outputs: template.outputs ? clonePorts(template.outputs) : undefined,
          metadata: {
            imageUrl: item.imageDataUrl,
            previewUrl: item.imageDataUrl,
            source: 'image_editor',
            sourceNodeId: sourceNode.id,
            sourceAssetId: item.sourceAssetId || '',
            status: 'success',
            output: {
              url: item.imageDataUrl,
              mediaKind: 'image',
              source: 'image_editor',
              sourceNodeId: sourceNode.id,
              sourceAssetId: item.sourceAssetId || '',
              width: item.width || 0,
              height: item.height || 0,
            },
          },
        }
        const connection = createCanvasConnection(`conn-image-editor-${Date.now()}-${index}`, sourceNode, returnedNode, {
          relation: 'sequence',
          type: 'generates',
          label: 'image edit',
        })
        nextNodes.push(returnedNode)
        if (connection) nextConnections.push(connection)
        returnedNodeIds.push(nodeId)
        returnedDocumentId = doc.id
      })
      return { ...doc, nodes: nextNodes, connections: nextConnections, updatedAt: nowIso() }
    }))
    if (returnedDocumentId) setActiveId(returnedDocumentId)
    if (returnedNodeIds.length) {
      setSelectedNodeIds(returnedNodeIds)
      message.success(`Returned ${returnedNodeIds.length} edited image${returnedNodeIds.length > 1 ? 's' : ''} to canvas.`)
    }
  }, [remoteLoaded])

  const selectedNode = useMemo(
    () => activeDocument?.nodes.find((node) => node.id === selectedNodeIds[0]) || null,
    [activeDocument, selectedNodeIds],
  )
  /* 对比查看（任务 10）：画布上有 ≥2 张图就能打开，弹窗里自己挑 A / B。
     不在画布做多选依赖——画布只支持单选，要求「选中两个节点」等于这功能默认不可用。
     默认 A = 当前选中的图（没选就取第一张），B = 它的上游图，没有上游就取画布上另一张。 */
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
  const selectedWorkflowPlan = useMemo(
    () => selectedNode ? buildWorkflowExecutionPlan(activeDocument, selectedNode.id) : { items: [], hasCycle: false, missingNodeIds: [] },
    [activeDocument, selectedNode],
  )
  /* 分镜组统计（任务 26）：顶栏显示「N 镜 · 合计 Xs」，数值来源与卡片角标同一份
     `metadata.shot`。多个组时优先看「当前选中的镜头卡」所在的组，其次手动选过的组。 */
  const shotGroups = useMemo(() => {
    const groups = new Map<string, { groupId: string; shots: Array<{ node: CanvasNode; index: number }> }>()
    ;(activeDocument?.nodes || []).forEach((node) => {
      const shot = readCanvasShotMeta(node)
      if (!shot) return
      const entry = groups.get(shot.groupId) || { groupId: shot.groupId, shots: [] }
      entry.shots.push({ node, index: shot.index })
      groups.set(shot.groupId, entry)
    })
    return Array.from(groups.values())
      .map((group) => ({ ...group, shots: group.shots.sort((a, b) => a.index - b.index) }))
      .sort((a, b) => a.groupId.localeCompare(b.groupId))
  }, [activeDocument])
  const [shotGroupId, setShotGroupId] = useState('')
  const activeShotGroup = useMemo(() => {
    if (!shotGroups.length) return null
    const selectedGroupId = selectedNode ? readCanvasShotMeta(selectedNode)?.groupId : ''
    const preferred = [selectedGroupId, shotGroupId].find(
      (candidate) => candidate && shotGroups.some((group) => group.groupId === candidate),
    )
    return shotGroups.find((group) => group.groupId === preferred) || shotGroups[shotGroups.length - 1]
  }, [shotGroups, shotGroupId, selectedNode])
  const shotStats = useMemo(() => {
    if (!activeShotGroup) return null
    let seconds = 0
    let ready = 0
    let locked = 0
    activeShotGroup.shots.forEach(({ node }) => {
      const shot = readCanvasShotMeta(node)
      if (shot?.duration) seconds += shot.duration
      if (canvasNodeImageUrl(node)) ready += 1
      if (isCanvasNodeLocked(node)) locked += 1
    })
    return {
      count: activeShotGroup.shots.length,
      seconds: Math.round(seconds * 10) / 10,
      ready,
      locked,
    }
  }, [activeShotGroup])
  const editingImageCapability = useMemo<'text_to_image' | 'image_to_image'>(() => {
    if (!activeDocument || !editingNode || editingNode.type !== 'image_model') return 'text_to_image'
    return buildCanvasNodeInputs(editingNode.id, activeDocument).some((input) => input.type === 'image')
      ? 'image_to_image'
      : 'text_to_image'
  }, [activeDocument, editingNode])

  const commitActiveDocument = (nextDocument: CanvasDocument, previousDocument = activeDocument) => {
    if (!previousDocument) return
    setHistoryPast((prev) => [...prev.slice(-39), cloneDocument(previousDocument)])
    setHistoryFuture([])
    setDocuments((prev) =>
      prev.map((doc) => (doc.id === previousDocument.id ? { ...nextDocument, updatedAt: nowIso() } : doc)),
    )
  }

  const patchActiveDocument = (patch: Partial<CanvasDocument>, options: { history?: boolean } = {}) => {
    if (!activeDocument) return
    const nextDocument = { ...activeDocument, ...patch, updatedAt: nowIso() }
    if (options.history) {
      commitActiveDocument(nextDocument)
      return
    }
    setDocuments((prev) => prev.map((doc) => (doc.id === activeDocument.id ? nextDocument : doc)))
  }

  const updateNodes = (nodes: CanvasNode[]) => patchActiveDocument({ nodes })
  const commitNodes = (previousNodes: CanvasNode[], nextNodes: CanvasNode[]) => {
    if (!activeDocument) return
    commitActiveDocument({ ...activeDocument, nodes: nextNodes }, { ...activeDocument, nodes: previousNodes })
  }
  const updateViewport = (viewport: CanvasViewport) => patchActiveDocument({ viewport })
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
    if (selectedNode && inspectorExpanded && !canvasCompact) keepCanvasNodeVisible(selectedNode.id)
  }, [canvasCompact, inspectorExpanded, selectedNode?.id])

  /* 切画布时连线选中跟着失效（连线 id 属于旧文档） */
  useEffect(() => {
    setSelectedConnectionId(null)
  }, [activeId])

  const createDocument = (templateId: CanvasStarterTemplateId = 'idea_to_image') => {
    const rawDocument = createCanvasStarterDocument(templateId, `创作画布 ${documents.length + 1}`)
    const doc = normalizeCanvasDocument(rawDocument) || rawDocument
    setDocuments((prev) => [...prev, doc])
    setActiveId(doc.id)
    setSelectedNodeIds([templateId === 'image_transform' ? 'node-transform' : 'node-image'])
    setHistoryPast([])
    setHistoryFuture([])
    message.success('已新建画布')
  }

  const deleteDocument = async () => {
    if (!activeDocument) return
    if (documents.length <= 1) {
      message.warning('至少保留一个画布')
      return
    }
    const deletedId = activeDocument.id
    const next = documents.filter((doc) => doc.id !== activeDocument.id)
    setDocuments(next)
    setActiveId(next[0]?.id || '')
    setSelectedNodeIds([])
    setHistoryPast([])
    setHistoryFuture([])
    try {
      await deleteCanvasDocument(deletedId)
    } catch {
      message.warning('画布已从本地移除，后端删除失败')
    }
  }

  /* connectFrom：拖线松开在空白处「引用该节点生成」——新节点就地创建并自动连线 */
  const addNode = (type: CanvasNodeType, at?: { x: number; y: number }, connectFrom?: { nodeId: string; portId: string }): string | null => {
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

  /* AI 拆镜：确认后的分镜 → 3 列镜头卡网格 + 一张分镜表，排在剧本节点右侧并连线。
     镜头卡不新增节点类型，直接复用图片节点（`metadata.shot` 记组/镜号/时长/画幅/景别）：
     这样生图、参考图、编辑弹窗、将来的整组重跑全都天然可用，也守住「只留一个图片节点」。 */
  const createStoryboardNodes = (sourceNode: CanvasNode, shots: AiShot[]) => {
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

  /* 图片节点「存进素材库」：远程图走代理转 dataURL，本地 dataURL 直存（工具条五钮之一） */
  const saveImageNodeToAsset = async (node: CanvasNode) => {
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

  /* 图片节点「下载」：远程图走代理转 blob，dataURL 直下（工具条钮） */
  const downloadImageNode = async (node: CanvasNode) => {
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

  /* 从引用图反推提示词：调后端 skill `image-reverse-prompt`（移植 LunarXuan/image-prompt-reverse）。
     三种意图：whole=复现整图 / style=借画风 / layout=借构图；
     正文里已写的文字会作为 user_note 传给 skill（「用这个风格画早餐店」这类用途说明）。 */
  const reversePromptFromImage = async (node: CanvasNode, mode: ImageReversePromptMode = 'whole') => {
    if (!activeDocument) return
    const runtimeDocument = activeDocumentRef.current || activeDocument
    const runtimeNode = runtimeDocument.nodes.find((item) => item.id === node.id) || node
    const inputs = buildCanvasNodeInputs(runtimeNode.id, runtimeDocument)
    const imageInputs = inputs.filter((input) => input.type === 'image' && input.url)
    /* 显式引用（参考内容栏）也参与 */
    readCanvasImageReferences(runtimeNode.metadata).forEach((reference) => {
      if (reference.url && !imageInputs.some((input) => input.url === reference.url)) {
        imageInputs.push({ nodeId: reference.sourceNodeId || reference.id, type: 'image', title: reference.title, url: reference.url, assetId: reference.assetId })
      }
    })
    const imageInput = imageInputs[0]
    if (!imageInput) {
      message.warning('先引用一张图片，再反推提示词')
      return
    }
    /* 优先传素材 ID：体积小、不会随供应商链接过期；没有才回退 URL / data URL。
       图片怎么发给模型由后端按连接器能力决定，前端不再自己转 base64。 */
    const imageRef = imageInput.assetId || imageInput.url
    const meta = runtimeNode.metadata || {}
    /* 正文非模板占位句时作为用途说明传给 skill：模型会按它决定保留什么、换成什么 */
    const baseContent = canvasNodeBasePrompt(runtimeNode)
    const userNote = !baseContent || baseContent === '记录灵感、设定、拆解结论或待办。' ? '' : baseContent
    const preferredConnector = llmConnectors.find(
      (item) => item.id === meta.connectorId || item.name === meta.connectorName,
    )
    /* 只有节点选的模型确实支持视觉才指定；否则不传，后端会回退到视觉模型，
       避免把一张图发给纯文本模型再吃 400。 */
    const preferredSupportsVision = Boolean(
      preferredConnector
      && (preferredConnector.support_vision_input || (preferredConnector.capabilities || []).includes('vision')),
    )
    try {
      const res = await reverseImagePrompt({
        image: imageRef,
        mode,
        user_note: userNote || undefined,
        provider: preferredSupportsVision ? preferredConnector?.name : undefined,
        model: preferredSupportsVision ? preferredConnector?.model : undefined,
      }) as ImageReversePromptResult
      if (!res?.success) throw new Error(res?.error || '反推失败')
      const prompt = res.prompt || {}
      const markdown = String(res.markdown || '').trim()
      const content = markdown || String(prompt.positive_zh || '').trim()
      if (!content) throw new Error('模型没有返回可用内容')
      patchNodeMetadata(runtimeNode.id, {
        content,
        /* 正文换了，旧 output 快照（如运行问答留下的「短发女」）就是过期数据；
           清空它，卡片摘要与下游链路都只认新正文。 */
        output: '',
        reversePrompt: {
          positiveEn: String(prompt.positive_en || ''),
          negative: String(prompt.negative || ''),
          anchors: Array.isArray(prompt.anchors) ? prompt.anchors.map((item) => String(item)).slice(0, 6) : [],
          at: nowIso(),
        },
        reversePromptSource: imageRef,
        reverseMode: mode,
        status: 'success',
        error: '',
        lastRunAt: nowIso(),
      }, { history: true })
      message.success('已反推提示词，写入节点内容')
    } catch (error) {
      message.error(error instanceof Error ? error.message : '反推失败')
    }
  }

  const insertAssetNode = (asset: AssetOption) => {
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

  const appendMediaPickerSelectionNode = (
    picker: CanvasNode,
    selection: Record<string, any>,
    options: { assetId?: string; source?: string } = {},
  ) => {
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

  const appendMediaPickerSelectionNodes = (
    picker: CanvasNode,
    selections: Record<string, any>[],
    options: { assetIds?: string[]; source?: string } = {},
  ) => {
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

  const materializeMediaPickerSelection = (picker: CanvasNode) => {
    const output = picker.metadata?.output as Record<string, any> | undefined
    const selection = output?.selection
    if (!selection || typeof selection !== 'object') {
      message.warning('请先在媒体选择节点中选定一项结果')
      return
    }
    if (appendMediaPickerSelectionNode(picker, selection)) {
      message.success('已放入画布，并保留来源连接')
    }
  }

  const importMediaPickerSelection = async (picker: CanvasNode) => {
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
      appendMediaPickerSelectionNode(picker, selection, { assetId, source: 'crawler_import' })
      message.success(assetId ? '已导入素材库并创建关联节点' : '已导入素材库')
      return true
    } catch (error) {
      message.error(error instanceof Error ? error.message : '素材库导入失败')
      return false
    }
  }
  const materializeMediaPickerSelections = (picker: CanvasNode) => {
    const selections = mediaPickerSelections(picker)
    if (!selections.length) {
      message.warning('\u8bf7\u5148\u5728\u5a92\u4f53\u9009\u62e9\u8282\u70b9\u4e2d\u9009\u5b9a\u7ed3\u679c')
      return
    }
    if (selections.length === 1) {
      materializeMediaPickerSelection(picker)
      return
    }
    const appended = appendMediaPickerSelectionNodes(picker, selections)
    if (appended) message.success(`\u5df2\u653e\u5165\u753b\u5e03 ${appended} \u6761\u5a92\u4f53\uff0c\u5e76\u4fdd\u7559\u7c7b\u578b\u4e0e\u6765\u6e90\u8fde\u63a5`)
  }

  const crawlerImportResultForSelection = (picker: CanvasNode, selection: Record<string, any>, index: number) => {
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

  const importMediaPickerSelections = async (picker: CanvasNode) => {
    const selections = mediaPickerSelections(picker)
    if (!selections.length) {
      message.warning('\u8bf7\u5148\u5728\u5a92\u4f53\u9009\u62e9\u8282\u70b9\u4e2d\u9009\u5b9a\u7ed3\u679c')
      return false
    }
    if (selections.length === 1) return importMediaPickerSelection(picker)
    try {
      const response = await importCrawler({
        results: selections.map((selection, index) => crawlerImportResultForSelection(picker, selection, index)),
      })
      if (!response?.success) throw new Error(response?.message || '\u7d20\u6750\u5e93\u5bfc\u5165\u5931\u8d25')
      const assetIds = Array.isArray(response.asset_ids) ? response.asset_ids.map((value: unknown) => String(value || '')) : []
      const appended = appendMediaPickerSelectionNodes(picker, selections, { assetIds, source: 'crawler_import' })
      message.success(`\u5df2\u5bfc\u5165\u7d20\u6750\u5e93 ${assetIds.length} \u6761\uff0c\u5e76\u521b\u5efa ${appended} \u4e2a\u5173\u8054\u8282\u70b9`)
      return true
    } catch (error) {
      message.error(error instanceof Error ? error.message : '\u7d20\u6750\u5e93\u5bfc\u5165\u5931\u8d25')
      return false
    }
  }

  /* 删除一条连线（点选后 Delete / 中点 × / 右键）。走 history，Ctrl+Z 能撤回。 */
  const deleteConnection = (connectionId: string) => {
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

  const deleteSelectedNode = (ids?: string[]) => {    const target = ids && ids.length ? ids : selectedNodeIds
    if (!activeDocument || !target.length) return
    patchActiveDocument({
      nodes: activeDocument.nodes.filter((node) => !target.includes(node.id)),
      connections: activeDocument.connections.filter(
        (connection) => !target.includes(connection.fromNodeId) && !target.includes(connection.toNodeId),
      ),
    }, { history: true })
    setSelectedNodeIds([])
  }

  const connectSelectionTo = (targetId: string) => {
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

  const connectCanvasPorts = (connectionRequest: Pick<CanvasConnection, 'fromNodeId' | 'fromPortId' | 'toNodeId' | 'toPortId'>) => {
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

  const createGenerationNodeFromSource = (sourceNode: CanvasNode) => {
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

  /**
   * 送进完整图片编辑器。
   * `tool` 是落地 tab（加文字 / 水印 / 画图 / 字符画 / Base64 / 压缩）——
   * 这 6 项本体早就做完了，只是画布上没入口；不带 tab 等于让用户进去自己找。
   */
  const openImageEditorFromCanvasNode = (sourceNode: CanvasNode, tool?: string) => {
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

  /**
   * 复制节点（参考项目「复制一张」/ 输出组）。
   * 只复制节点本身，**不复制连线**：复制一张图是为了再改一版，连到哪儿得用户自己决定；
   * 顺手连上原节点的上下游会在画布上凭空多出两条看起来「本来就该有」的线。
   */
  const duplicateCanvasNode = (sourceNode: CanvasNode) => {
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

  const createImageTransformNodeFromSource = (sourceNode: CanvasNode) => {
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
  /* ---------- 编辑弹窗族 · 第一刀：裁剪 / 蒙版（2026-12-05） ---------- */

  /** 把节点图读成弹窗可用的 data URL：本机相对地址直取，外部地址走图片代理（代理带 CORS 头）。 */
  const readNodeImageForDialog = async (url: string): Promise<string> => {
    const value = String(url || '').trim()
    if (!value) throw new Error('节点还没有图片')
    if (value.startsWith('data:')) return value
    const response = await fetch(canvasReadableImageUrl(value), { credentials: 'include' })
    if (!response.ok) throw new Error(`图片读取失败 (${response.status})`)
    const blob = await response.blob()
    return await readFileAsDataUrl(new File([blob], 'canvas-image', { type: blob.type || 'image/png' }))
  }

  const openImageEditDialog = async (node: CanvasNode, mode: 'crop' | 'mask' | 'split' | 'upscale' | 'angle' | 'adjust') => {
    const url = canvasNodeImageUrl(node)
    if (!url) {
      message.warning('节点还没有图片')
      return
    }
    try {
      const dataUrl = await readNodeImageForDialog(url)
      setImageEditState({ mode, nodeId: node.id, dataUrl })
    } catch (error) {
      message.error(error instanceof Error ? `打开失败：${error.message}` : '打开失败：图片读不到')
    }
  }

  /** 提交一次节点新增（同时同步 ref，runNode 立刻读得到最新文档）。 */
  const commitNodesAndConnections = (document: CanvasDocument, nodes: CanvasNode[], connections: CanvasConnection[]) => {
    const nextDocument: CanvasDocument = { ...document, nodes, connections, updatedAt: nowIso() }
    setHistoryPast((history) => [...history.slice(-39), cloneDocument(document)])
    setHistoryFuture([])
    activeDocumentRef.current = nextDocument
    setDocuments((documents) => {
      const next = documents.map((item) => (item.id === document.id ? nextDocument : item))
      documentsRef.current = next
      activeDocumentRef.current = nextDocument
      return next
    })
    return nextDocument
  }

  /** 裁剪确认：裁出的图存素材库 → 右侧新建图片节点 + 连线，原图不动（参考项目口径）。 */
  const applyCropToNode = async (crop: CanvasImageCropRect) => {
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
  const applyMaskEditToNode = async (payload: CanvasImageMaskEditPayload) => {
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
  const applySplitToNode = async (params: CanvasImageSplitParams) => {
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

  /** 放大确认：插值放大后的图存素材库 → 右侧新建图片节点 + 连线，原图不动（参考项目口径）。 */
  const applyUpscaleToNode = async (params: CanvasImageUpscaleParams) => {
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
  const applyAdjustToNode = async (params: CanvasImageAdjustParams) => {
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
  const applyAngleToNode = (params: CanvasImageAngleParams) => {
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

  const openImageUploadForNode = (nodeId?: string) => {
    if (!activeDocument) return
    const targetId = nodeId || selectedNodeIds[0] || ''
    imageUploadTargetRef.current = targetId
    imageUploadInputRef.current?.click()
  }

  const handleImageUpload = async (file: File) => {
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

  const openMediaUploadForNode = (nodeId: string, kind: 'video' | 'audio' | 'reference') => {
    mediaUploadTargetRef.current = { nodeId, kind }
    const input = mediaUploadInputRef.current
    if (!input) return
    /* 首帧图走「参考内容」的上传入口，媒体位只收对应类型的媒体，避免图片被当视频播。 */
    input.accept = kind === 'video' ? 'video/*' : kind === 'audio' ? 'audio/*' : 'image/*'
    input.click()
  }

  const handleMediaUpload = async (file: File) => {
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

  const updateEditingNode = (patch: Partial<CanvasNode>) => {
    if (!activeDocument || !editingNode) return
    patchActiveDocument({
      nodes: activeDocument.nodes.map((node) => (node.id === editingNode.id ? { ...node, ...patch } : node)),
    }, { history: true })
  }

  const updateEditingMetadata = (metadataPatch: Record<string, unknown>) => {
    if (!editingNode) return
    patchNodeMetadata(editingNode.id, metadataPatch, { history: true })
  }

  const applyPromptReferenceToTargetNode = (reference: ImagePromptReference, action: PromptReferenceAction) => {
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

  const saveImageTransformAsset = async (node: CanvasNode) => {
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

  const materializeGenerationResult = (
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

  const finalizePendingImageTask = (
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
  const videoResultMetadataPatch = (result: CanvasVideoTaskResult): Record<string, unknown> => {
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

  /* runMode 由文本节点的运行模式下拉传入（不反推 / 复现整图 / 借画风 / 借构图）：
     非 none 走 skill 反推（结果写回正文），none 走普通 chat 问答。
     选哪个模式就带哪套规则给模型，两条路互斥。 */
  const runNode = async (node: CanvasNode, runMode?: TextRunMode): Promise<boolean> => {
    const runtimeDocument = activeDocumentRef.current
    if (!runtimeDocument) return false
    const runtimeNode = runtimeDocument.nodes.find((item) => item.id === node.id) || node
    /* 锁定即「内容别动」：整组重跑跳过它，手动点运行也先拦一下，
       否则用户锁了还被重绘，锁定就成了装饰。 */
    if (isCanvasNodeLocked(runtimeNode)) {
      message.warning(`「${runtimeNode.title}」已锁定，先解锁再运行（整组重跑同样会跳过它）`)
      return false
    }
    const inputs = buildCanvasNodeInputs(runtimeNode.id, runtimeDocument)
    const meta = runtimeNode.metadata || {}
    const basePrompt = canvasNodeBasePrompt(runtimeNode)
    const activeInputs = selectedInputsForNode(runtimeNode, inputs, basePrompt)
    const referenceInputs = runtimeNode.type === 'image' ? imageReferenceInputs(runtimeNode, activeInputs) : []
    const tracedInputs = [...activeInputs]
    referenceInputs.forEach((reference) => {
      if (!tracedInputs.some((input) => (
        reference.assetId && input.assetId
          ? reference.assetId === input.assetId
          : Boolean(reference.url && reference.url === input.url)
      ))) tracedInputs.push(reference)
    })
    const promptTargetPort = runtimeNode.type === 'llm'
      ? 'prompt'
      : runtimeNode.type === 'text' || runtimeNode.type === 'content' || runtimeNode.type === 'note'
        ? 'context'
        : runtimeNode.type === 'image_model' || runtimeNode.type === 'image_batch'
          ? 'prompt'
          : runtimeNode.type === 'platform_search'
            ? 'query'
            : runtimeNode.type === 'video'
              ? 'source'
              : undefined
    const sourceInputs = inputsForTargetPort(activeInputs, promptTargetPort)
    /* 视频 source 口同时收首帧图片和文本：图片只走 start_image，不把 URL 拼进提示词 */
    const promptInputs = runtimeNode.type === 'video'
      ? sourceInputs.filter((input) => input.type === 'text' || input.type === 'json' || input.type === 'asset')
      : sourceInputs
    const prompt = buildPromptFromInputs(promptInputs, basePrompt, { includeInputLabels: runtimeNode.type !== 'image_model' && runtimeNode.type !== 'image_batch' })

    patchNodeMetadata(runtimeNode.id, {
      status: 'running',
      error: '',
      inputSummary: summarizeInputs(tracedInputs),
      inputSnapshot: inputSnapshot(tracedInputs),
      runStartedAt: nowIso(),
      lastRunAt: '',
    })

    try {
      /* 图片节点就地生成（2026-11-25 设计：只留一个图片节点，生图/逐图生图节点退役）：
         有 prompt 即生成，结果就地写回本节点；无 prompt 走原资产输出。
         2026-11-26：拼接上游文本输入（文本节点的文案/反推提示词连进来即参与生成）。 */
      const upstreamTextPrompt = activeInputs
        .filter((input) => (input.type === 'text' || input.type === 'json') && String(input.text || '').trim())
        .map((input) => String(input.text || '').trim())
        .filter(Boolean)
        .join('\n\n')
      const imageGenPrompt = [String(meta.prompt || '').trim(), upstreamTextPrompt].filter(Boolean).join('\n\n')
      if (runtimeNode.type === 'image' && imageGenPrompt) {
        const imageBackendName = resolveImageBackendName(meta, imageConnectors, referenceInputs.length ? 'image_to_image' : 'text_to_image')
        const imageBackend = imageConnectors.find((item) => item.name === imageBackendName)
        /* 2026-12-12：区分「主图」与「参考图」。
           - `source` 端口连进来的图是**要改的主体**，传 `source_image`（后端会把它排在图片列表
             第一位，模型据此判断"改哪张"）；
           - 参考内容（显式 imageReferences）与其余连线是**照画的素材**，传 `reference_images`。
           此前全部塞进 reference_images，模型收到几张平级的图，分不清谁是主体 ——
           表现为"换手链参考图不生效 / 把参考图当主体改了"。 */
        const sourcePortRef = referenceInputs.find(
          (input) => input.targetPortId === 'source' && input.type === 'image' && input.url,
        )
        /* 没有「来源」连线时，节点自己的图就是主体（就地改图）。
           注意 imageReferenceInputs 明确不把自身图算参考，所以此前"改自己的图"时
           原图压根没发给模型，模型只能照着参考图重画 —— 这是"生成结果和原图不像"
           的另一半原因。 */
        const sourceImageUrl = sourcePortRef?.url || canvasNodeImageUrl(runtimeNode) || ''
        const referenceImages = referenceInputs.filter((input) => input !== sourcePortRef)
        const genCount = Math.max(1, Math.min(4, Number(meta.count) || 1))
        /* 蒙版改图：尺寸必须跟原图同比例，否则模型在另一套构图里重画，贴回去会错位。 */
        const maskComposite = readMaskComposite(meta)
        const maskSize = maskComposite
          ? pickImageSizeForAspect(imageBackend?.supported_sizes, maskComposite.width, maskComposite.height)
          : ''
        const requestedSize = maskSize || meta.size || '1024x1024'
        patchNodeMetadata(runtimeNode.id, { status: 'running', error: '', lastRunAt: nowIso() })
        /* 覆盖前先留一版（节流）：生图会顶掉这张图，回退的唯一依据就是这一刻 */
        autoSnapshotCanvas(`生成前 · ${runtimeNode.title}`)
        try {
          const res = await generateImageApi({
            prompt: imageGenPrompt,
            provider: imageBackendName,
            model: meta.model || imageBackend?.model || imageBackend?.default_model || undefined,
            size: requestedSize,
            n: genCount,
            /* 有素材 ID 的引用只传 ID：后端能解析到最新版本，也不必把 base64 塞进请求体 */
            source_image: sourceImageUrl || undefined,
            reference_images: referenceImages.filter((input) => !input.assetId && input.url).map((input) => input.url as string),
            reference_asset_ids: referenceImages.map((input) => input.assetId).filter((value): value is string => Boolean(value)),
            reference_image_collection: referenceImages.map((input) => ({ url: input.url || '', asset_id: input.assetId || '', source_node_id: input.nodeId })),
            prompt_reference_id: meta.promptReferenceId || undefined,
            prompt_reference_title: meta.promptReferenceTitle || undefined,
            source_type: 'creative_canvas_image_node',
            source_title: runtimeNode.title,
          }) as CanvasImageTaskResult
          const genUrls = (res?.urls || (res?.url ? [res.url] : [])).filter(Boolean)
          if (!res?.success || !genUrls.length) {
            throw new Error(describeGenerationError(res?.provider || imageBackendName, res?.error || '生图失败'))
          }
          /* 稳定地址优先（本地/素材），供应商原链接只留作追溯：
             URL 类供应商的链接几小时后就失效，画布不能拿它当图片地址。 */
          const stableUrls = (res.preview_urls || (res.preview_url ? [res.preview_url] : [])).filter(Boolean)
          let mainUrl = stableUrls[0] || genUrls[0]
          const sourceUrl = genUrls[0] || mainUrl
          /* 蒙版改图的落地点：模型是整图重画的，标记区外（手、背景、衣服）它都会顺手改。
             这里按纯蒙版把结果「只取标记区」贴回原图，标记区外 100% 用原图像素 —— 手一定不变。
             前提是结果图与原图同比例；比例不一致说明模型换了构图，贴回去会错位，只能放弃合成并说明。 */
          let composedAssetId = ''
          let compositeApplied = false
          if (maskComposite) {
            const resultMeta = maskSize ? await readImageMeta(mainUrl).catch(() => null) : null
            const ratioMatched = Boolean(
              resultMeta
              && maskComposite.width > 0
              && maskComposite.height > 0
              && Math.abs(Math.log((resultMeta.width / resultMeta.height) / (maskComposite.width / maskComposite.height))) < 0.03,
            )
            if (!maskSize) {
              message.warning({
                content: '当前模型只出固定尺寸（如 1K 方图），结果比例和原图不一致，已跳过「只改标记区」合成，手部可能仍被改。换一个支持同比例尺寸的模型即可保证。',
                duration: 8,
              })
            } else if (!ratioMatched) {
              message.warning({
                content: `模型实际出图 ${resultMeta ? `${resultMeta.width}×${resultMeta.height}` : '尺寸未知'}，与原图 ${maskComposite.width}×${maskComposite.height} 比例不一致，已跳过合成（手部可能仍被改）。`,
                duration: 8,
              })
            } else {
              const loadingKey = `mask-composite-${runtimeNode.id}`
              message.loading({ content: '把标记区贴回原图…', key: loadingKey, duration: 0 })
              const composed = await compositeMaskedResult({
                resultUrl: mainUrl,
                baseUrl: maskComposite.baseUrl,
                maskUrl: maskComposite.maskUrl,
                width: maskComposite.width,
                height: maskComposite.height,
              })
              message.destroy(loadingKey)
              if (!composed) {
                message.warning('合成失败（图片可能因跨域无法读取），已保留模型原图，手部可能仍被改。')
              } else {
                const assetResponse = await saveCanvasImageAsset({
                  image_data_url: composed.dataUrl,
                  title: `${runtimeNode.title} 合成`,
                  canvas_document_id: runtimeDocument.id,
                  canvas_node_id: runtimeNode.id,
                }) as { data?: { asset_id?: string; asset_url?: string } }
                const composedUrl = String(assetResponse?.data?.asset_url || '')
                if (composedUrl) {
                  mainUrl = composedUrl
                  composedAssetId = String(assetResponse?.data?.asset_id || '')
                  compositeApplied = true
                } else {
                  message.warning('合成图上传失败，已保留模型原图。')
                }
              }
            }
          }
          const updatedSelf: CanvasNode = {
            ...runtimeNode,
            metadata: {
              ...meta,
              status: 'success',
              imageUrl: mainUrl,
              previewUrl: mainUrl,
              sourceUrl,
              assetId: composedAssetId || res.asset_hub_node_id || res.asset_id || meta.assetId || '',
              source: 'canvas_generation',
              model: String(meta.model || imageBackend?.model || imageBackend?.default_model || ''),
              modelLabel: meta.modelLabel || '',
              size: requestedSize,
              /* 有值 = 这张图是「只改标记区」的合成结果；没值 = 模型原图（可能手部也被改） */
              maskCompositeApplied: compositeApplied || undefined,
              output: { url: mainUrl, sourceUrl, prompt: imageGenPrompt, model: res.model || '', provider: res.provider || '' },
              generatedPrompt: imageGenPrompt,
              error: '',
              lastRunAt: nowIso(),
            },
          }
          let extraNodes: CanvasNode[] = []
          let extraConnections: CanvasConnection[] = []
          if (genUrls.length > 1) {
            const materialized = materializeGenerationResult(runtimeDocument, runtimeNode, res, {
              prompt: imageGenPrompt,
              inputSnapshot: inputSnapshot(activeInputs),
              provider: imageBackendName || '',
              model: String(meta.model || imageBackend?.model || imageBackend?.default_model || ''),
              generationMode: 'text_to_image',
              promptReferenceMetadata: pickPromptReferenceMetadata(meta),
              skipFirst: true,
            })
            extraNodes = materialized.resultImageNodes
            extraConnections = materialized.resultConnections
          }
          patchActiveDocument({
            nodes: [...runtimeDocument.nodes.map((item) => item.id === runtimeNode.id ? updatedSelf : item), ...extraNodes],
            connections: [...runtimeDocument.connections, ...extraConnections],
          }, { history: true })
          message.success(genUrls.length > 1 ? `已生成 ${genUrls.length} 张` : '图片已生成')
          return true
        } catch (error) {
          const genError = error instanceof Error ? error.message : '生图失败'
          patchNodeMetadata(runtimeNode.id, { status: 'error', error: genError, lastRunAt: nowIso() })
          message.warning(genError)
          return false
        }
      }

      if (runtimeNode.type === 'text' || runtimeNode.type === 'content' || runtimeNode.type === 'note' || runtimeNode.type === 'llm') {
        /* 运行模式选了反推类（复现整图/借画风/借构图）时，运行 = 反推：按 skill 出提示词写回正文；
           「不反推」才走下面的普通 chat。反推自己会 patch 结果与历史，不重复记运行态。 */
        if (runMode && runMode !== 'none') {
          await reversePromptFromImage(runtimeNode, runMode)
          return true
        }
        if (!prompt) {
          const error = '文本节点缺少内容或上游输入'
          message.warning(error)
          patchNodeMetadata(runtimeNode.id, { status: 'error', error, lastRunAt: nowIso() })
          return false
        }
        /* 选了文本模型才调模型；没选就纯透传（文本仍是内容源，可被下游生图拼接）。 */
        if (String(meta.connectorId || meta.connectorName || '').trim()) {
          /* 看图运行（2026-11-27）：参考栏/上游连线里有图且模型支持视觉时，把图随消息发给模型，
             支持「图片的内容是什么」这类问答。反推按钮走的是 /images/reverse-prompt（输出生图提示词），
             这里走 /llm/chat（普通对话）——两条链路的区别就在入口，不靠模式下拉。 */
          const visionImageRefs: { url: string; assetId: string }[] = []
          inputsForTargetPort(activeInputs, 'context')
            .filter((input) => input.type === 'image' && input.url)
            .forEach((input) => visionImageRefs.push({ url: input.url, assetId: input.assetId || '' }))
          readCanvasImageReferences(meta).forEach((reference) => {
            if (reference.url && !visionImageRefs.some((item) => item.url === reference.url)) {
              visionImageRefs.push({ url: reference.url, assetId: reference.assetId || '' })
            }
          })
          const limitedImageRefs = visionImageRefs.slice(0, 4)
          const supportsVision = (connector: ConnectorOption | undefined) =>
            Boolean(connector && (connector.support_vision_input || (connector.capabilities || []).includes('vision')))
          const selectedConnector = llmConnectors.find(
            (item) => item.id === meta.connectorId || item.name === meta.connectorName,
          )
          let runConnector = selectedConnector
          if (limitedImageRefs.length && !supportsVision(runConnector)) {
            runConnector = llmConnectors.find((item) => item.is_default && supportsVision(item))
              || llmConnectors.find((item) => supportsVision(item))
          }
          let messageContent: string | Array<Record<string, unknown>> = prompt
          if (limitedImageRefs.length) {
            if (!runConnector) {
              message.warning('参考内容里有图片，但没有支持视觉的模型可调，本次按纯文本运行')
            } else {
              try {
                const imageDataUrls: string[] = []
                for (const ref of limitedImageRefs) {
                  imageDataUrls.push(await readImageUrlAsDataUrl(ref.url))
                }
                if (runConnector !== selectedConnector) {
                  message.info(`当前模型不看图，已改用视觉模型「${runConnector.name}」运行`)
                }
                messageContent = [
                  { type: 'text', text: prompt },
                  ...imageDataUrls.map((url) => ({ type: 'image_url', image_url: { url } })),
                ]
              } catch (error) {
                message.warning(`${error instanceof Error ? error.message : '参考图读取失败'}；本次按纯文本运行`)
              }
            }
          }
          const res = await chatApi({
            messages: [{ role: 'user', content: messageContent }],
            provider: runConnector ? runConnector.name : (meta.connectorId || meta.connectorName || undefined),
            model: runConnector && runConnector !== selectedConnector ? runConnector.model : (meta.model || undefined),
            temperature: 0.7,
            log_scene: 'creative_canvas',
            log_ref_id: runtimeDocument.id,
            log_stage: 'text_node',
            log_request: { canvas_id: runtimeDocument.id, node_id: runtimeNode.id, inputs: inputSnapshot(activeInputs) },
          })
          if (!res?.success) throw new Error(res?.error || '文本生成失败')
          patchNodeMetadata(
            runtimeNode.id,
            { status: 'success', output: { text: res.content || '', usage: res.usage || null }, error: '', lastRunAt: nowIso() },
            { history: true },
          )
          message.success('文本生成完成')
          return true
        }
        patchNodeMetadata(
          runtimeNode.id,
          { status: 'success', output: { text: prompt }, error: '', lastRunAt: nowIso() },
          { history: true },
        )
        message.success('节点已输出')
        return true
      }

      if (runtimeNode.type === 'asset' || runtimeNode.type === 'image') {
        const output = runtimeNode.type === 'asset'
          ? {
              assetId: meta.assetId || '',
              text: stringifyNodeValue(meta.assetTitle || meta.assetId || ''),
              url: meta.previewUrl || '',
              assetType: meta.assetType || '',
            }
          : {
              url: canvasNodeImageUrl(runtimeNode),
              assetId: meta.assetId || '',
              text: stringifyNodeValue(meta.prompt || meta.assetTitle || runtimeNode.title),
              mediaKind: 'image',
            }
        patchNodeMetadata(runtimeNode.id, { status: 'success', output, error: '', lastRunAt: nowIso() }, { history: true })
        message.success('节点已输出')
        return true
      }

      if (runtimeNode.type === 'media_picker') {
        const selections = mediaPickerSelections(runtimeNode)
        if (!selections.length) {
          const error = '媒体选择节点需要先确认至少一项候选结果'
          message.warning(error)
          patchNodeMetadata(runtimeNode.id, { status: 'error', error, lastRunAt: nowIso() })
          return false
        }
        const images = selections.filter((selection) => String(selection.kind || '') === 'image')
        const primaryImage = images[0]
        const primaryAsset = selections.find((selection) => String(selection.kind || '') !== 'image')
        const output = {
          image: primaryImage || undefined,
          images,
          asset: primaryAsset || undefined,
          text: selections.map((selection) => String(selection.text || selection.title || '')).filter(Boolean).join('\n'),
          selections,
        }
        patchNodeMetadata(runtimeNode.id, { status: 'success', output, error: '', lastRunAt: nowIso() }, { history: true })
        message.success(`已确认 ${selections.length} 项媒体选择`)
        return true
      }

      if (runtimeNode.type === 'image_transform') {
        const sourceInput = inputsForTargetPort(activeInputs, 'source').find((input) => input.type === 'image' && input.url)
        if (!sourceInput?.url) {
          const error = '图片处理节点需要连接一张图片到“图片”输入'
          message.warning(error)
          patchNodeMetadata(runtimeNode.id, { status: 'error', error, lastRunAt: nowIso() })
          return false
        }
        const result = await transformCanvasImage(sourceInput.url, {
          operation: String(meta.operation || 'resize') as ImageTransformOperation,
          width: Number(meta.width) || undefined,
          height: Number(meta.height) || undefined,
          format: String(meta.format || 'png'),
          brightness: Number(meta.brightness) || 1,
          contrast: Number(meta.contrast) || 1,
          watermarkText: String(meta.watermarkText || ''),
        })
        const output = {
          url: result.url,
          width: result.width,
          height: result.height,
          format: result.format,
          source: 'canvas_image_transform',
          sourceNodeId: sourceInput.nodeId,
          sourceAssetId: sourceInput.assetId || '',
          operation: String(meta.operation || 'resize'),
        }
        patchNodeMetadata(
          runtimeNode.id,
          {
            status: 'success',
            source: 'canvas_image_transform',
            sourceNodeId: sourceInput.nodeId,
            sourceAssetId: sourceInput.assetId || '',
            output,
            imageUrl: result.url,
            previewUrl: result.url,
            error: '',
            lastRunAt: nowIso(),
          },
          { history: true },
        )
        message.success('图片处理完成')
        return true
      }
      /* 旧 llm 分支已并入上方 text 分支（2026-11-27）：加载迁移把 llm/prompt 都换成 text，
         这里不再保留第二套组包逻辑，避免看图能力只挂在一边。 */

      if (runtimeNode.type === 'platform_search') {
        const keyword = prompt || String(meta.searchKeyword || '').trim()
        if (!keyword) {
          message.warning('搜索节点缺少关键词')
          patchNodeMetadata(runtimeNode.id, { status: 'error', error: '缺少关键词', lastRunAt: nowIso() })
          return false
        }
        const platform = String(meta.platform || 'bili')
        // ⚠️ 必须传 conn_id（2026-09-27 修）：
        // 不传的话后端拿不到 Cookie，抖音会返回 status_code=2483（游客态）
        // → 结果恒为空。表现是"找到 0 条结果"，
        //   看起来像关键词没内容，实际是没带登录态。
        //
        // 连接存在平台搜索节点的 metadata 里（用户在该节点上选），
        // 没有就用同平台的第一个活跃连接兜底。
        const connId = String(meta.connId || '')
          || platformConns.find((c: any) => c.platform === platform)?.id
          || ''
        if (!connId) {
          message.warning(`没有可用的${platform}连接 —— 请先到「账号中心」保存登录态`)
          patchNodeMetadata(runtimeNode.id, {
            status: 'error', error: '缺少平台连接', lastRunAt: nowIso(),
          })
          return false
        }
        const res = await searchCrawler({
          platform,
          keyword,
          max_results: Number(meta.maxResults || 10),
          conn_id: connId,
        })
        const results = Array.isArray(res?.results) ? res.results : (Array.isArray(res?.data) ? res.data : [])
        const output = normalizeCanvasSearchEnvelope(results, {
          query: keyword,
          platform: String(meta.platform || 'bili'),
        })
        patchNodeMetadata(
          runtimeNode.id,
          { status: 'success', output: { ...output, raw: res }, error: '', lastRunAt: nowIso() },
          { history: true },
        )
        message.success(`搜索完成：${output.images.length} 图片 / ${output.videos.length} 视频 / ${output.articles.length} 图文`)
        return true
      }

      if (runtimeNode.type === 'image_model' || runtimeNode.type === 'image_batch') {
        const batchPromptInputs = runtimeNode.type === 'image_batch' ? inputsForTargetPort(activeInputs, 'prompts') : []
        const batchMode = String(meta.batchPromptMode || 'fixed')
        if (!prompt && !(runtimeNode.type === 'image_batch' && batchMode === 'indexed' && batchPromptInputs.length)) {
          message.warning('生图节点缺少 Prompt 或上游输入')
          patchNodeMetadata(runtimeNode.id, { status: 'error', error: '缺少 Prompt 或上游输入', lastRunAt: nowIso() })
          return false
        }
        const imageBackendName = resolveImageBackendName(meta, imageConnectors)
        const imageBackend = imageConnectors.find((item) => item.name === imageBackendName)
        if (runtimeNode.type === 'image_batch') {
          const batchInputs = inputsForTargetPort(activeInputs, 'items').filter((input) => input.type === 'image' && input.url)
          if (!batchInputs.length) {
            const error = '逐图生图需要把图片集连接到“逐项图片”输入端'
            message.warning(error)
            patchNodeMetadata(runtimeNode.id, { status: 'error', error, lastRunAt: nowIso() })
            return false
          }
          const results: CanvasImageTaskResult[] = []
          const batchItems: Array<Record<string, unknown>> = []
          for (let index = 0; index < batchInputs.length; index += 1) {
            const item = batchInputs[index]
            const itemPrompt = batchMode === 'indexed'
              ? String(batchPromptInputs[index]?.text || '').trim()
              : batchMode === 'template'
                ? renderImageBatchPrompt(prompt, item, index).trim()
                : prompt
            if (!itemPrompt) throw new Error(`第 ${index + 1} 项缺少可用 Prompt`)
            const itemResult = await generateImageApi({
              prompt: itemPrompt,
              provider: imageBackendName,
              model: meta.model || imageBackend?.model || imageBackend?.default_model || undefined,
              size: meta.size || '1024x1024',
              n: 1,
              reference_images: item.url ? [item.url] : [],
              reference_asset_ids: item.assetId ? [item.assetId] : [],
              reference_image_collection: [{ url: item.url || '', asset_id: item.assetId || '', source_node_id: item.nodeId }],
              source_type: 'creative_canvas_batch',
              source_title: runtimeNode.title,
            }) as CanvasImageTaskResult
            if (!itemResult?.success || itemResult.status === 'pending' || itemResult.status === 'running') {
              throw new Error(`第 ${index + 1} 项未完成：${itemResult?.error || '当前批处理仅支持同步返回的图片模型'}`)
            }
            results.push(itemResult)
            batchItems.push({ index, sourceNodeId: item.nodeId, sourceTitle: item.title, url: item.url || '', prompt: itemPrompt, status: 'success', outputUrls: itemResult.urls || (itemResult.url ? [itemResult.url] : []) })
            patchNodeMetadata(runtimeNode.id, { batchItems: [...batchItems], batchProgress: { completed: index + 1, total: batchInputs.length } })
          }
          const aggregate: CanvasImageTaskResult = {
            success: true,
            urls: results.flatMap((item) => item.urls || (item.url ? [item.url] : [])),
            all_local_paths: results.flatMap((item) => item.all_local_paths || (item.local_path ? [item.local_path] : [])),
            all_asset_ids: results.flatMap((item) => item.all_asset_ids || (item.asset_id ? [item.asset_id] : [])),
            provider: imageBackendName,
            model: String(meta.model || imageBackend?.model || imageBackend?.default_model || ''),
          }
          const materialized = materializeGenerationResult(runtimeDocument, runtimeNode, aggregate, {
            prompt,
            inputSnapshot: inputSnapshot(activeInputs),
            provider: imageBackendName || '',
            model: String(meta.model || imageBackend?.model || imageBackend?.default_model || ''),
            generationMode: 'batch_each_image',
            promptReferenceMetadata: pickPromptReferenceMetadata(meta),
          })
          patchActiveDocument({
            nodes: [...runtimeDocument.nodes.map((item) => item.id === runtimeNode.id ? { ...item, metadata: { ...(item.metadata || {}), status: 'success' as CanvasNode['metadata']['status'], output: materialized.output, batchItems, batchProgress: { completed: batchInputs.length, total: batchInputs.length }, generatedPrompt: prompt, error: '', lastRunAt: nowIso() } } : item), ...materialized.resultImageNodes],
            connections: [...runtimeDocument.connections, ...materialized.resultConnections],
          }, { history: true })
          message.success(`逐图生图完成：${batchInputs.length} 项`)
          return true
        }
        const res = await generateImageApi({
          prompt,
          provider: imageBackendName,
          model: meta.model || imageBackend?.model || imageBackend?.default_model || undefined,
          size: meta.size || '1024x1024',
          n: 1,
          reference_images: referenceImageUrlsFromInputs(inputsForTargetPort(activeInputs, 'reference'), basePrompt),
          reference_asset_ids: referenceAssetIdsFromInputs(inputsForTargetPort(activeInputs, 'reference'), basePrompt),
          reference_image_collection: referenceImageCollectionFromInputs(inputsForTargetPort(activeInputs, 'reference'), basePrompt),
          prompt_reference_id: meta.promptReferenceId || undefined,
          prompt_reference_source_id: meta.promptReferenceSourceId || undefined,
          prompt_reference_title: meta.promptReferenceTitle || undefined,
          prompt_reference_category: meta.promptReferenceCategory || undefined,
          prompt_reference_source_url: meta.promptReferenceSourceUrl || undefined,
          source_type: 'creative_canvas',
          source_title: runtimeNode.title,
        })
        if (!res?.success) {
          throw new Error(describeGenerationError(res?.provider || imageBackendName, res?.error || '生图失败'))
        }
        const promptReferenceMetadata = pickPromptReferenceMetadata(meta)
        const generationMode = String(meta.mode || 'text_to_image')
        const result = res as CanvasImageTaskResult
        const isPending = result.status === 'pending' || result.status === 'running'
        if (isPending && result.task_id) {
          const pendingOutput = {
            urls: [],
            localPaths: [],
            assetIds: [],
            taskId: result.task_id,
            externalTaskId: result.external_task_id || '',
            provider: imageBackendName || '',
            model: meta.model || imageBackend?.model || imageBackend?.default_model || '',
            modelLabel: meta.modelLabel || '',
            inputs: inputSnapshot(activeInputs),
            raw: result,
          }
          patchNodeMetadata(runtimeNode.id, {
            status: 'running',
            output: pendingOutput,
            generatedPrompt: prompt,
            asyncTaskId: result.task_id,
            asyncTaskProvider: imageBackendName || '',
            asyncTaskStatus: result.status || 'pending',
            asyncTaskProgress: Number(result.progress || 0),
            error: '',
            lastRunAt: '',
          }, { history: true })
          message.success('生图任务已提交，画布会自动回填结果')
          return true
        }

        const materialized = materializeGenerationResult(runtimeDocument, runtimeNode, result, {
          prompt,
          inputSnapshot: inputSnapshot(activeInputs),
          provider: imageBackendName || '',
          model: String(meta.model || imageBackend?.model || imageBackend?.default_model || ''),
          generationMode,
          promptReferenceMetadata,
        })
        patchActiveDocument({
          nodes: [
            ...runtimeDocument.nodes.map((item) => (
              item.id === runtimeNode.id
                ? {
                    ...item,
                    metadata: {
                      ...(item.metadata || {}),
                      status: 'success' as CanvasNode['metadata']['status'],
                      output: materialized.output,
                      generatedPrompt: prompt,
                      asyncTaskId: '',
                      asyncTaskStatus: 'done',
                      asyncTaskProgress: 100,
                      error: '',
                      lastRunAt: nowIso(),
                    },
                  }
                : item
            )),
            ...materialized.resultImageNodes,
          ],
          connections: [...runtimeDocument.connections, ...materialized.resultConnections],
        }, { history: true })
        if (materialized.resultImageNodes.length) setSelectedNodeIds([materialized.resultImageNodes[0].id])
        message.success('生图节点运行完成')
        return true
      }

      /* 视频节点：接本体真实 /videos/generate。异步任务写入 asyncTaskId 由轮询回填；
         同步完成（或已终态）直接写回当前节点。音频后端仍是 /tts/speak 占位，暂不接生成。 */
      if (runtimeNode.type === 'video') {
        if (!prompt.trim()) {
          message.warning('请先填写视频提示词')
          patchNodeMetadata(runtimeNode.id, { status: 'ready', error: '' }, { history: true })
          return false
        }
        /* 有参考图走图生视频、没有走文生视频；跟卡面板同一口径（imageReferenceInputs）。
           首帧就是第一张参考图（素材库选的或上游连的），不再随便抓 activeInputs。 */
        const referenceImages = imageReferenceInputs(runtimeNode, activeInputs)
        const videoCapability: VideoCapability = referenceImages.length ? 'image_to_video' : 'text_to_video'
        const availableOptions = videoBackendSelectOptions(videoConnectors, videoCapability)
        const savedValue = `${String(meta.videoBackend || meta.connectorId || meta.provider || '')}::${String(meta.model || '')}`
        const chosen = availableOptions.find((option) => option.value === savedValue)
          || availableOptions[0]
        if (!chosen) {
          message.warning(`当前没有后端支持${videoCapability === 'image_to_video' ? '图生视频' : '文生视频'}，请先在设置里配置模型`)
          patchNodeMetadata(runtimeNode.id, { status: 'ready', error: '' }, { history: true })
          return false
        }
        const provider = chosen.backendName
        const model = chosen.model
        /* 后端 capabilities 没有 generate_audio 时默认 true 会被 422 拒绝，必须显式按能力发送。 */
        const supportsAudio = Boolean(videoConnectors
          .find((backend) => backend.name === provider)
          ?.capabilities?.includes('generate_audio'))
        const startImage = referenceImages[0]?.url ? assetFileUrl(referenceImages[0].url) : undefined
        /* keyframe（图生视频）模式供应商不允许带 aspect_ratio——输出宽高比跟随首帧图。
           文生视频才传比例；后端与连接器模板也会再兜一层，避免别的入口踩同一个 400。 */
        const result: any = await generateVideoApi({
          prompt,
          duration: Number(meta.videoDuration) || 5,
          resolution: String(meta.videoResolution || '720p'),
          ...(startImage ? {} : { aspect_ratio: String(meta.videoRatio || '9:16') }),
          provider: provider || undefined,
          model: model || undefined,
          generate_audio: supportsAudio,
          start_image: startImage,
          source_type: 'creative_canvas_video_node',
          source_title: node.title || '画布视频节点',
        })
        if (result?.success === false || result?.status === 'error' || result?.status === 'failed') {
          throw new Error(result?.error || '视频生成提交失败')
        }
        const taskId = String(result?.task_id || '')
        if (result?.status === 'done' || result?.terminal) {
          patchNodeMetadata(runtimeNode.id, videoResultMetadataPatch(result || {}), { history: true })
          message.success('视频生成完成')
          return true
        }
        if (!taskId) throw new Error('视频服务未返回任务 ID，无法跟踪生成结果')
        patchNodeMetadata(runtimeNode.id, {
          status: 'running',
          error: '',
          generatedPrompt: prompt,
          generationMode: videoCapability,
          asyncTaskId: taskId,
          asyncTaskProvider: String(result?.provider || provider || ''),
          asyncTaskStatus: String(result?.status || 'pending'),
          asyncTaskProgress: Number(result?.progress || 0),
          lastRunAt: '',
        }, { history: true })
        message.info('视频任务已提交，画布会自动回填结果')
        return true
      }
      if (runtimeNode.type === 'audio') {
        const mediaValue = nodeOutputValue(runtimeNode)
        const ready = Boolean(mediaValue)
        patchNodeMetadata(runtimeNode.id, {
          status: ready ? 'success' : 'ready',
          error: '',
          lastRunAt: nowIso(),
        }, { history: true })
        if (ready) message.success('媒体已就绪')
        else message.info('媒体节点等待上传或上游输入')
        return ready
      }

      message.info('这个节点类型暂未接入运行能力')
      patchNodeMetadata(runtimeNode.id, { status: 'ready', error: '' })
      return false
    } catch (error: any) {
      patchNodeMetadata(runtimeNode.id, { status: 'error', error: error?.message || String(error), lastRunAt: nowIso() }, { history: true })
      message.error(error?.message || '节点运行失败')
      return false
    }
  }

  /* 整组重跑（任务 26）：组内未锁定的镜头逐张走 runNode 里那套既有生图链路，
     锁定的原样保留。批量花钱的操作必须可回退——跑前存一版、跑完再存一版。 */
  const [shotRerunning, setShotRerunning] = useState(false)
  const runShotGroup = (group: { groupId: string; shots: Array<{ node: CanvasNode; index: number }> }) => {
    if (shotRerunning) return
    const targetDocId = activeDocumentRef.current?.id || ''
    const targets = group.shots.map(
      ({ node }) => activeDocumentRef.current?.nodes.find((item) => item.id === node.id) || node,
    )
    const locked = targets.filter((node) => isCanvasNodeLocked(node))
    const runnable = targets.filter(
      (node) => !isCanvasNodeLocked(node) && String((node.metadata || {}).prompt || '').trim(),
    )
    const noPrompt = targets.length - locked.length - runnable.length
    if (!runnable.length) {
      message.info(
        locked.length
          ? `组内 ${locked.length} 镜全部锁定，先解锁再重跑`
          : '组内镜头都没有画面描述，没有可重跑的内容',
      )
      return
    }
    Modal.confirm({
      title: `整组重跑：${group.shots.length} 镜`,
      width: 460,
      content: (
        <div style={{ fontSize: 13, lineHeight: 1.75 }}>
          <div>
            将重新生成 <b>{runnable.length}</b> 镜
            {locked.length ? `，跳过 ${locked.length} 镜已锁定` : ''}
            {noPrompt ? `，另有 ${noPrompt} 镜没有画面描述` : ''}。
          </div>
          <div style={{ opacity: 0.72 }}>
            每镜调用一次生图、消耗额度；跑前自动存一版画布，跑完再存一版，都能回退。
          </div>
        </div>
      ),
      okText: '开始重跑',
      cancelText: '取消',
      onOk: async () => {
        setShotRerunning(true)
        const before = activeDocumentRef.current
        if (targetDocId && before) {
          await saveCanvasVersion(targetDocId, before, `整组重跑前 · ${group.shots.length} 镜`).catch(() => {
            /* 存版失败不阻断重跑：Ctrl+Z 仍能退 */
          })
        }
        let failed = 0
        for (let index = 0; index < runnable.length; index += 1) {
          const node = runnable[index]
          message.loading({
            key: SHOT_RERUN_MESSAGE_KEY,
            content: `重跑第 ${index + 1}/${runnable.length} 镜：${node.title}`,
            duration: 0,
          })
          /* 串行：并发打同一家供应商容易撞限流，失败时也分不清是哪一镜 */
          const ok = await runNode(node)
          if (!ok) failed += 1
        }
        message.destroy(SHOT_RERUN_MESSAGE_KEY)
        setShotRerunning(false)
        const after = activeDocumentRef.current
        if (targetDocId && after) {
          /* 跑完这一版打「自动」标记：它等于当前状态，超限时优先被淘汰；
             跑前那版打普通标签，手动留的检查点不至于被连跑几轮挤光 */
          await saveCanvasVersion(targetDocId, after, `${CANVAS_AUTO_VERSION_PREFIX} · 整组重跑后`).catch(() => {})
        }
        if (failed) message.warning(`整组重跑结束，${failed} 镜失败（卡片上有错误提示，可单独重试）`)
        else message.success(`整组重跑完成：${runnable.length} 镜${locked.length ? `，跳过 ${locked.length} 镜锁定` : ''}`)
      },
    })
  }

  const toggleNodeLock = (node: CanvasNode) => {
    const locked = isCanvasNodeLocked(node)
    patchNodeMetadata(node.id, { locked: !locked }, { history: true })
    message.success(
      locked
        ? `「${node.title}」已解锁，整组重跑会包含它`
        : `「${node.title}」已锁定，整组重跑会跳过它`,
    )
  }

  const runWorkflowToNode = async (node: CanvasNode) => {
    const runtimeDocument = activeDocumentRef.current
    if (!runtimeDocument) return
    const plan = buildWorkflowExecutionPlan(runtimeDocument, node.id)
    if (plan.hasCycle) {
      message.error('链路里存在循环连接，请先拆开循环再运行')
      return
    }
    if (plan.missingNodeIds.length) {
      message.error(`链路里有缺失节点：${plan.missingNodeIds.join(', ')}`)
      return
    }
    const runnableItems = plan.items.filter((item) => item.runnable)
    if (!runnableItems.length) {
      message.warning('当前链路没有可运行节点')
      return
    }

    const traceStartedAt = nowIso()
    let trace: WorkflowTrace = {
      id: `workflow-${Date.now()}`,
      targetNodeId: node.id,
      status: 'running',
      startedAt: traceStartedAt,
      steps: plan.items.map((item) => ({
        nodeId: item.nodeId,
        title: item.title,
        type: item.type,
        status: item.runnable ? 'queued' : 'skipped',
      })),
    }
    const saveTrace = () => patchNodeMetadata(node.id, { workflowTrace: trace })
    const updateTraceStep = (nodeId: string, patch: Partial<WorkflowTraceStep>) => {
      trace = {
        ...trace,
        steps: trace.steps.map((step) => (step.nodeId === nodeId ? { ...step, ...patch } : step)),
      }
      saveTrace()
    }

    saveTrace()
    workflowRunningTargetRef.current = node.id
    setWorkflowRunningNodeId(node.id)
    try {
      for (const item of runnableItems) {
        const latestDocument = activeDocumentRef.current
        const latestNode = latestDocument?.nodes.find((candidate) => candidate.id === item.nodeId)
        if (!latestNode) {
          trace = { ...trace, status: 'error', finishedAt: nowIso() }
          updateTraceStep(item.nodeId, { status: 'error', error: '节点不存在', finishedAt: trace.finishedAt })
          message.error(`运行中断，节点不存在：${item.title}`)
          return
        }

        const basePrompt = canvasNodeBasePrompt(latestNode)
        const activeInputs = selectedInputsForNode(latestNode, buildCanvasNodeInputs(latestNode.id, latestDocument), basePrompt)
        const stepStartedAt = nowIso()
        updateTraceStep(latestNode.id, {
          status: 'running',
          startedAt: stepStartedAt,
          inputSummary: summarizeInputs(activeInputs),
          inputSnapshot: inputSnapshot(activeInputs),
          error: '',
        })

        const ok = await runNode(latestNode)
        const completedNode = activeDocumentRef.current?.nodes.find((candidate) => candidate.id === latestNode.id)
        const stepFinishedAt = nowIso()
        const durationMs = Math.max(0, parseDateMs(stepFinishedAt) - parseDateMs(stepStartedAt))
        const output = completedNode?.metadata?.output
        const error = String(completedNode?.metadata?.error || '')
        const pendingTaskId = String(completedNode?.metadata?.asyncTaskId || '')
        if (ok && pendingTaskId) {
          updateTraceStep(latestNode.id, {
            status: 'waiting',
            finishedAt: stepFinishedAt,
            durationMs,
            outputPreview: `\u7b49\u5f85\u5f02\u6b65\u751f\u56fe\u4efb\u52a1 ${pendingTaskId} \u5b8c\u6210`,
          })
          trace = { ...trace, status: 'waiting', finishedAt: stepFinishedAt }
          saveTrace()
          message.info(`\u94fe\u8def\u6682\u505c：${latestNode.title} \u6b63\u5728\u5f02\u6b65\u751f\u56fe，\u5b8c\u6210\u540e\u4f1a\u81ea\u52a8\u56de\u586b\u56fe\u7247\u8282\u70b9`)
          return
        }
        updateTraceStep(latestNode.id, {
          status: ok ? 'success' : 'error',
          finishedAt: stepFinishedAt,
          durationMs,
          outputPreview: outputPreview(output),
          error,
        })
        if (!ok) {
          trace = { ...trace, status: 'error', finishedAt: stepFinishedAt }
          saveTrace()
          message.error(`\u94fe\u8def\u8fd0\u884c\u4e2d\u65ad：${latestNode.title}`)
          return
        }
      }
      trace = { ...trace, status: 'success', finishedAt: nowIso() }
      saveTrace()
      message.success(`链路运行完成：${runnableItems.length} 个节点`)
    } finally {
      workflowRunningTargetRef.current = ''
      setWorkflowRunningNodeId('')
    }
  }

  const continueWorkflowAfterAsyncImage = async (request: WorkflowResumeRequest) => {
    if (workflowRunningTargetRef.current) return
    const runtimeDocument = activeDocumentRef.current
    if (!runtimeDocument || runtimeDocument.id !== request.documentId) return

    const traceOwner = runtimeDocument.nodes.find((candidate) => {
      const trace = candidate.metadata?.workflowTrace as WorkflowTrace | undefined
      return trace?.targetNodeId && trace.status === 'waiting' && trace.steps.some((step) => step.nodeId === request.waitingNodeId && step.status === 'waiting')
    })
    const savedTrace = traceOwner?.metadata?.workflowTrace as WorkflowTrace | undefined
    const completedNode = runtimeDocument.nodes.find((candidate) => candidate.id === request.waitingNodeId)
    if (!traceOwner || !savedTrace || !completedNode || String(completedNode.metadata?.status || '') !== 'success') return

    const waitingIndex = savedTrace.steps.findIndex((step) => step.nodeId === request.waitingNodeId && step.status === 'waiting')
    if (waitingIndex < 0) return
    const queuedSteps = savedTrace.steps.slice(waitingIndex + 1).filter((step) => step.status === 'queued')
    let trace: WorkflowTrace = {
      ...savedTrace,
      status: 'running',
      finishedAt: undefined,
      steps: savedTrace.steps.map((step, index) => index === waitingIndex ? {
        ...step,
        status: 'success',
        finishedAt: nowIso(),
        outputPreview: outputPreview(completedNode.metadata?.output),
        error: '',
      } : step),
    }
    const saveTrace = () => patchNodeMetadata(traceOwner.id, { workflowTrace: trace })
    const updateTraceStep = (nodeId: string, patch: Partial<WorkflowTraceStep>) => {
      trace = {
        ...trace,
        steps: trace.steps.map((step) => step.nodeId === nodeId ? { ...step, ...patch } : step),
      }
      saveTrace()
    }

    saveTrace()
    if (!queuedSteps.length) {
      trace = { ...trace, status: 'success', finishedAt: nowIso() }
      saveTrace()
      return
    }

    workflowRunningTargetRef.current = traceOwner.id
    setWorkflowRunningNodeId(traceOwner.id)
    try {
      for (const step of queuedSteps) {
        const latestDocument = activeDocumentRef.current
        const latestNode = latestDocument?.nodes.find((candidate) => candidate.id === step.nodeId)
        if (!latestDocument || !latestNode) {
          trace = { ...trace, status: 'error', finishedAt: nowIso() }
          updateTraceStep(step.nodeId, { status: 'error', error: '节点不存在', finishedAt: trace.finishedAt })
          message.error(`链路续跑中断：${step.title}`)
          return
        }

        const basePrompt = canvasNodeBasePrompt(latestNode)
        const activeInputs = selectedInputsForNode(latestNode, buildCanvasNodeInputs(latestNode.id, latestDocument), basePrompt)
        const stepStartedAt = nowIso()
        updateTraceStep(latestNode.id, {
          status: 'running',
          startedAt: stepStartedAt,
          inputSummary: summarizeInputs(activeInputs),
          inputSnapshot: inputSnapshot(activeInputs),
          error: '',
        })

        const ok = await runNode(latestNode)
        const completedStepNode = activeDocumentRef.current?.nodes.find((candidate) => candidate.id === latestNode.id)
        const stepFinishedAt = nowIso()
        const durationMs = Math.max(0, parseDateMs(stepFinishedAt) - parseDateMs(stepStartedAt))
        const output = completedStepNode?.metadata?.output
        const error = String(completedStepNode?.metadata?.error || '')
        const pendingTaskId = String(completedStepNode?.metadata?.asyncTaskId || '')
        if (ok && pendingTaskId) {
          updateTraceStep(latestNode.id, {
            status: 'waiting',
            finishedAt: stepFinishedAt,
            durationMs,
            outputPreview: `等待异步生成任务 ${pendingTaskId} 完成`,
          })
          trace = { ...trace, status: 'waiting', finishedAt: stepFinishedAt }
          saveTrace()
          return
        }
        updateTraceStep(latestNode.id, {
          status: ok ? 'success' : 'error',
          finishedAt: stepFinishedAt,
          durationMs,
          outputPreview: outputPreview(output),
          error,
        })
        if (!ok) {
          trace = { ...trace, status: 'error', finishedAt: stepFinishedAt }
          saveTrace()
          message.error(`链路续跑中断：${latestNode.title}`)
          return
        }
      }
      trace = { ...trace, status: 'success', finishedAt: nowIso() }
      saveTrace()
      message.success(`异步生成完成后已续跑 ${queuedSteps.length} 个下游节点`)
    } finally {
      workflowRunningTargetRef.current = ''
      setWorkflowRunningNodeId('')
    }
  }

  resumeWorkflowRef.current = continueWorkflowAfterAsyncImage

  const exportJson = async () => {
    if (!activeDocument) return
    await navigator.clipboard.writeText(JSON.stringify(activeDocument, null, 2))
    message.success('画布 JSON 已复制')
  }

  const importJson = async (file: File) => {
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      const doc = normalizeCanvasDocument(parsed)
      if (!doc) {
        message.error('不是有效的画布 JSON')
        return
      }
      const nextDoc = { ...doc, id: `canvas-${Date.now()}` }
      setDocuments((prev) => [...prev, nextDoc])
      setActiveId(nextDoc.id)
      setSelectedNodeIds([])
      setHistoryPast([])
      setHistoryFuture([])
      message.success('画布 JSON 已导入')
    } catch {
      message.error('导入失败，请检查 JSON 文件')
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const undo = () => {
    if (!activeDocument || !historyPast.length) return
    const previous = historyPast[historyPast.length - 1]
    setHistoryPast((prev) => prev.slice(0, -1))
    setHistoryFuture((prev) => [cloneDocument(activeDocument), ...prev.slice(0, 39)])
    setDocuments((prev) => prev.map((doc) => (doc.id === activeDocument.id ? { ...previous, updatedAt: nowIso() } : doc)))
  }

  const redo = () => {
    if (!activeDocument || !historyFuture.length) return
    const next = historyFuture[0]
    setHistoryFuture((prev) => prev.slice(1))
    setHistoryPast((prev) => [...prev.slice(-39), cloneDocument(activeDocument)])
    setDocuments((prev) => prev.map((doc) => (doc.id === activeDocument.id ? { ...next, updatedAt: nowIso() } : doc)))
  }

  /* 版本记录：第一次打开面板且一版都没有时，先留一版基线（否则「回到这版」无从谈起）。
     版本存 IndexedDB（快照 5MB 级，localStorage 写不进去），所以这里等基线写完再开抽屉，
     免得抽屉先加载到空列表。 */
  const openCanvasVersions = async () => {
    dropLegacyLocalVersions()
    const document = activeDocumentRef.current
    if (document) {
      const existing = await loadCanvasVersions(document.id)
      if (!existing.length) {
        try {
          await saveCanvasVersion(document.id, document, '打开面板时的基线')
        } catch (error) {
          message.error(`留存基线失败：${error instanceof Error ? error.message : '浏览器存储不可用'}`)
        }
      }
    }
    setVersionOpen(true)
  }

  /* 回退：先把当前画布自动备份一版（不然回退本身变成不可逆操作），
     再走 commitActiveDocument 覆盖 → 进 history，Ctrl+Z 也能撤。 */
  const restoreCanvasVersion = (version: CanvasVersion) => {
    const document = activeDocumentRef.current
    if (!document) return
    void saveCanvasVersion(document.id, document, '回退前自动备份').catch(() => {
      /* 备份失败不阻断回退，但界面已提示 Ctrl+Z 可撤销 */
    })
    const restored = readVersionDocument(version)
    commitActiveDocument({
      ...document,
      title: restored.title || document.title,
      nodes: Array.isArray(restored.nodes) ? restored.nodes : document.nodes,
      connections: Array.isArray(restored.connections) ? restored.connections : document.connections,
      viewport: restored.viewport || document.viewport,
    })
    setSelectedNodeIds([])
    setSelectedConnectionId(null)
    setVersionOpen(false)
    message.success(`已回到「${version.label}」，Ctrl+Z 可撤销`)
  }

  /* 自动存版（spec：生成/整组重跑后留一版）：口径是「生成前」——
     生成会把旧图覆盖掉，真正能回退的只有跑之前那一刻。节流 2 分钟，
     否则连点几次运行就把 12 版配额刷满，把手动存的基线挤出去。 */
  const autoSnapshotAtRef = useRef(0)
  const autoSnapshotCanvas = (reason: string) => {
    const document = activeDocumentRef.current
    if (!document) return
    const now = Date.now()
    if (now - autoSnapshotAtRef.current < AUTO_SNAPSHOT_INTERVAL) return
    autoSnapshotAtRef.current = now
    void saveCanvasVersion(document.id, document, `${CANVAS_AUTO_VERSION_PREFIX} · ${reason}`).catch((error) => {
      console.warn('[canvas] 自动存版失败', error)
    })
  }

  if (!activeDocument) {
    return <Empty description="暂无画布" />
  }

  return (
    <div style={canvasPageStyle}>
      <div style={canvasTopLeftStyle}>
        <Button
          shape="circle"
          type="text"
          icon={<ThunderboltOutlined />}
          style={canvasIconButtonStyle}
          onClick={() => setSelectedNodeIds([])}
        />
        <Select
          value={activeDocument.id}
          variant="borderless"
          popupMatchSelectWidth={false}
          style={{ minWidth: 148, maxWidth: 220 }}
          onChange={(value) => {
            setActiveId(value)
            setSelectedNodeIds([])
          }}
          options={documents.map((doc) => ({ value: doc.id, label: doc.title }))}
        />
        <Input
          value={activeDocument.title}
          variant="borderless"
          style={canvasTitleInputStyle}
          onChange={(event) => patchActiveDocument({ title: event.target.value || '未命名画布' })}
        />
        <Text style={canvasSavedTextStyle}>{remoteLoaded ? (syncing ? '同步中' : '已保存') : '本地兜底'}</Text>
      </div>

      <div style={canvasTopRightStyle}>
        {/* 分镜统计 + 整组重跑（任务 26）：挂在顶栏，画布上存在镜头组才出现。
            统计值与卡片角标同源（metadata.shot），不做第二套时长口径。 */}
        {shotStats && activeShotGroup ? (
          <>
            {shotGroups.length > 1 ? (
              <span data-canvas-shot-group>
                <Select
                  size="small"
                  value={activeShotGroup.groupId}
                  popupMatchSelectWidth={false}
                  style={{ minWidth: 120 }}
                  onChange={(value) => setShotGroupId(String(value))}
                  options={shotGroups.map((group, index) => ({
                    value: group.groupId,
                    label: `第 ${index + 1} 组 · ${group.shots.length} 镜`,
                  }))}
                />
              </span>
            ) : null}
            <Tooltip
              title={`分镜组：${shotStats.count} 镜，合计 ${shotStats.seconds}s，已生成 ${shotStats.ready} 张${shotStats.locked ? `，锁定 ${shotStats.locked} 张` : ''}`}
            >
              <Tag style={canvasShotStatsTagStyle} data-canvas-shot-stats>
                分镜 {shotStats.count} 镜 · {shotStats.seconds}s
              </Tag>
            </Tooltip>
            <Tooltip
              title={
                shotStats.locked === shotStats.count
                  ? '组内镜头全部锁定，先解锁再重跑'
                  : '整组重跑：组内未锁定的镜头逐张重新生成（会消耗额度）'
              }
            >
              <Button
                type="text"
                icon={<ThunderboltOutlined />}
                style={canvasTopActionButtonStyle}
                loading={shotRerunning}
                disabled={shotStats.locked === shotStats.count}
                onClick={() => { runShotGroup(activeShotGroup) }}
                data-canvas-shot-rerun
              />
            </Tooltip>
          </>
        ) : null}
        <Tooltip title={`${activeDocument.nodes.length} 个节点，${activeDocument.connections.length} 条连线`}>
          <Tag style={canvasMetricTagStyle}>{activeDocument.nodes.length} / {activeDocument.connections.length}</Tag>
        </Tooltip>
        <Tooltip title="新画布">
          <Dropdown
            trigger={['click']}
            menu={{
              items: CANVAS_STARTER_TEMPLATE_MENU,
              onClick: ({ key }) => createDocument(key as CanvasStarterTemplateId),
            }}
          >
            <Button type="text" icon={<PlusOutlined />} style={canvasTopActionButtonStyle} data-canvas-new-document />
          </Dropdown>
        </Tooltip>
        <Tooltip title="版本记录">
          <Button type="text" icon={<HistoryOutlined />} style={canvasTopActionButtonStyle} onClick={() => { void openCanvasVersions() }} />
        </Tooltip>
        <Tooltip title="复制画布 JSON">
          <Button type="text" icon={<ExportOutlined />} style={canvasTopActionButtonStyle} onClick={exportJson} />
        </Tooltip>
        <Tooltip title="删除当前画布">
          <Button type="text" danger icon={<DeleteOutlined />} style={canvasTopActionButtonStyle} onClick={deleteDocument} />
        </Tooltip>
      </div>

      <div style={canvasWorkspaceStyle}>
        <div style={canvasSurfacePaneStyle}>
          <InfiniteCanvasSurface
        immersive
        canvasTheme={canvasColorTheme}
        showMinimap
        viewport={activeDocument.viewport}
        nodes={activeDocument.nodes}
        connections={activeDocument.connections}
        selectedNodeIds={selectedNodeIds}
        selectedConnectionId={selectedConnectionId}
        onSelectConnection={setSelectedConnectionId}
        onDeleteConnection={deleteConnection}
        nodeDisplayWidths={mediaNodeDisplayWidths}
        onViewportChange={updateViewport}
        onNodesChange={updateNodes}
        onNodesCommit={commitNodes}
        onSelectNodes={handleSelectNodes}
        onDeleteSelected={deleteSelectedNode}
        onOpenNode={(node) => setEditingNodeId(node.id)}
        onConnect={connectCanvasPorts}
        onCanvasDoubleClick={(point) => {
          if (!activeDocument) return
          setQuickCreate({
            worldX: point.x,
            worldY: point.y,
            screenX: point.x * activeDocument.viewport.k + activeDocument.viewport.x,
            screenY: point.y * activeDocument.viewport.k + activeDocument.viewport.y,
          })
        }}
        onCreateLinkedNode={(sourceNodeId, fromPortId, type, point) => {
          addNode(type as CanvasNodeType, point, { nodeId: sourceNodeId, portId: fromPortId })
        }}
        renderNode={(node, state) => (
          <CanvasNodeCard
            node={node}
            document={activeDocument}
            selected={state.selected}
            connectionDrag={state.connectionDrag}
            onDelete={(target) => deleteSelectedNode([target.id])}
            onClose={() => setSelectedNodeIds([])}
            onSaveAsset={(target) => { void saveImageNodeToAsset(target) }}
            onDownloadImage={(target) => { void downloadImageNode(target) }}
            onAiSplit={(target) => setAiSplitNodeId(target.id)}
            viewportScale={state.scale}
            llmConnectors={llmConnectors}
            imageConnectors={imageConnectors}
            videoConnectors={videoConnectors}
            platforms={platforms}
            onCreateImageTransform={createImageTransformNodeFromSource}
            onOpenImageEditor={openImageEditorFromCanvasNode}
            onDuplicate={duplicateCanvasNode}
            onToggleLock={toggleNodeLock}
            onOpenImageEdit={(target, mode) => { void openImageEditDialog(target, mode) }}
            onUploadImage={openImageUploadForNode}
            onUploadMedia={openMediaUploadForNode}
            onRunNode={runNode}
            onRunWorkflow={runWorkflowToNode}
            onSaveImageTransformAsset={saveImageTransformAsset}
            onOpenNode={(target) => setEditingNodeId(target.id)}
            onOpenPromptReference={(target) => {
              /* 只设置参考目标，不碰 editingNodeId：从节点卡选 Prompt 参考不应打开右侧高级配置 */
              setPromptReferenceTargetNodeId(target.id)
              setPromptReferencePickerOpen(true)
            }}
            onUpdateMetadata={(nodeId, metadataPatch, options) => patchNodeMetadata(nodeId, metadataPatch, options)}
            onRemoveInput={removeNodeInput}
            onMaterializeMediaSelection={materializeMediaPickerSelections}
            onImportMediaSelection={importMediaPickerSelections}
          />
        )}
          />

          <div style={canvasDockStyle} data-canvas-dock>
        <Tooltip title="文本节点"><Button type="text" icon={<FileTextOutlined />} style={canvasDockButtonStyle} onClick={() => addNode('text')} /></Tooltip>
        <Tooltip title="图片节点"><Button type="text" icon={<PictureOutlined />} style={canvasDockButtonStyle} onClick={() => addNode('image')} /></Tooltip>
        <Tooltip title="平台搜索"><Button type="text" icon={<SearchOutlined />} style={canvasDockButtonStyle} onClick={() => addNode('platform_search')} /></Tooltip>
        <Dropdown
          trigger={['click']}
          menu={{
            items: CANVAS_NODE_CREATION_MENU,
            onClick: ({ key }) => addNode(key as CanvasNodeType),
          }}
        >
          <Button type="text" icon={<PlusOutlined />} style={canvasDockButtonStyle} data-canvas-add-node />
        </Dropdown>
        <div style={canvasDockDividerStyle} />
        <Tooltip title="上传图片"><Button type="text" icon={<UploadOutlined />} style={canvasDockButtonStyle} onClick={() => openImageUploadForNode()} /></Tooltip>
        <Tooltip title="从素材库插入"><Button type="text" icon={<FolderOpenOutlined />} style={canvasDockButtonStyle} onClick={() => setAssetPickerOpen(true)} /></Tooltip>
        <Tooltip title="导入 JSON"><Button type="text" icon={<UploadOutlined />} style={canvasDockButtonStyle} onClick={() => fileInputRef.current?.click()} /></Tooltip>
        <div style={canvasDockDividerStyle} />
        <Tooltip title="撤销"><Button type="text" icon={<UndoOutlined />} disabled={!historyPast.length} style={canvasDockButtonStyle} onClick={undo} /></Tooltip>
        <Tooltip title="重做"><Button type="text" icon={<RedoOutlined />} disabled={!historyFuture.length} style={canvasDockButtonStyle} onClick={redo} /></Tooltip>
        <Tooltip title={compareImages.length >= 2 ? '对比两张图（拖动分割线看差异）' : '画布上至少要有两张图才能对比'}>
          <Button
            type="text"
            icon={<DiffOutlined />}
            disabled={compareImages.length < 2}
            style={canvasDockButtonStyle}
            onClick={() => setCompareOpen(true)}
          />
        </Tooltip>
        <Tooltip title={selectedConnectionId ? '删除选中连线' : '删除选中节点'}>
          <Button
            type="text"
            danger
            icon={<DeleteOutlined />}
            disabled={!selectedNodeIds.length && !selectedConnectionId}
            style={canvasDockButtonStyle}
            onClick={() => {
              if (selectedConnectionId) deleteConnection(selectedConnectionId)
              else deleteSelectedNode()
            }}
          />
        </Tooltip>
          </div>
        </div>
        {/* 双击空白创建菜单（翻译参考项目） */}
        {quickCreate ? (
          <Dropdown
            open
            trigger={[]}
            menu={{
              items: CANVAS_NODE_CREATION_MENU,
              onClick: ({ key, domEvent }) => {
                domEvent.stopPropagation()
                addNode(key as CanvasNodeType, { x: quickCreate.worldX, y: quickCreate.worldY })
                setQuickCreate(null)
              },
            }}
            onOpenChange={(open) => { if (!open) setQuickCreate(null) }}
          >
            <div
              data-canvas-no-drag
              data-canvas-no-zoom
              style={{ position: 'absolute', left: quickCreate.screenX, top: quickCreate.screenY, width: 1, height: 1, pointerEvents: 'none' }}
            />
          </Dropdown>
        ) : null}
        {selectedNode ? (
          <aside
            style={{
              ...canvasInspectorRailStyle,
              width: inspectorExpanded && !canvasCompact ? 324 : 44,
            }}
            title={selectedNode.title}
          >
            {inspectorExpanded && !canvasCompact ? (
              <section style={canvasSelectionHudStyle}>
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <div style={canvasHudHeaderStyle}>
              <Space size={6} wrap>
                <Tag color={nodeColor(selectedNode.type)} style={{ marginInlineEnd: 0 }}>{nodeLabel(selectedNode.type)}</Tag>
                <Text style={canvasHudEyebrowStyle}>节点检查器</Text>
              </Space>
              <Space size={4}>
                <Text type="secondary" style={{ fontSize: 11 }}>{selectedNode.id}</Text>
                <Tooltip title="收起检查器">
                  <Button
                    size="small"
                    type="text"
                    shape="circle"
                    icon={<RightOutlined />}
                    style={canvasInspectorRailButtonStyle}
                    onClick={() => setInspectorExpanded(false)}
                  />
                </Tooltip>
              </Space>
            </div>
            <Input
              value={selectedNode.title}
              variant="borderless"
              style={canvasHudTitleInputStyle}
              onChange={(event) => patchNodeTitle(selectedNode.id, event.target.value)}
            />
            <NodeVariablePanel
              node={selectedNode}
              document={activeDocument}
              onUpdateMetadata={patchNodeMetadata}
              onUpdateConnectionMetadata={patchConnectionMetadata}
              onUpdateConnection={patchConnection}
            />
            <WorkflowPlanPanel plan={selectedWorkflowPlan} running={workflowRunningNodeId === selectedNode.id} />
            <WorkflowTracePanel trace={selectedNode.metadata?.workflowTrace as WorkflowTrace | undefined} />
            <NodeOutputInline node={selectedNode} elevated />
            <div style={canvasHudActionRowStyle}>
              <Button size="small" type="primary" icon={<ThunderboltOutlined />} style={nodePrimaryActionButtonStyle} onClick={() => runNode(selectedNode)}>运行</Button>
              <Button
                size="small"
                icon={<ThunderboltOutlined />}
                loading={workflowRunningNodeId === selectedNode.id}
                style={nodeSecondaryActionButtonStyle}
                onClick={() => runWorkflowToNode(selectedNode)}
              >
                运行链路
              </Button>
              {selectedNode.type === 'image' || selectedNode.type === 'image_transform' || selectedNode.type === 'asset' ? (
                <Button size="small" icon={<PictureOutlined />} style={nodeSecondaryActionButtonStyle} onClick={() => createGenerationNodeFromSource(selectedNode)}>生图</Button>
              ) : null}
              {isImageLikeCanvasNode(selectedNode) && canvasNodeImageUrl(selectedNode) ? (
                <Button size="small" icon={<EditOutlined />} style={nodeSecondaryActionButtonStyle} onClick={() => createImageTransformNodeFromSource(selectedNode)}>处理</Button>
              ) : null}
              {selectedNode.type === 'image' ? (
                <Button size="small" icon={<UploadOutlined />} style={nodeSecondaryActionButtonStyle} data-canvas-upload-image={selectedNode.id} onClick={() => openImageUploadForNode(selectedNode.id)}>选图片</Button>
              ) : null}
              <Button size="small" style={nodeSecondaryActionButtonStyle} onClick={() => setEditingNodeId(selectedNode.id)}>高级</Button>
              <Button size="small" icon={<FolderOpenOutlined />} style={nodeSecondaryActionButtonStyle} onClick={() => setAssetPickerOpen(true)}>素材</Button>
            </div>
            <Space size={6} wrap>
              {activeDocument.nodes
                .filter((node) => node.id !== selectedNode.id)
                .slice(0, 4)
                .map((node) => (
                <Button key={node.id} size="small" icon={<LinkOutlined />} style={nodeSecondaryActionButtonStyle} onClick={() => connectSelectionTo(node.id)}>
                  {node.title}
                </Button>
                ))}
            </Space>
          </Space>
              </section>
            ) : (
              <div style={canvasInspectorCollapsedStyle}>
                <Tooltip title={canvasCompact ? '打开节点高级配置' : '展开节点检查器'} placement="left">
                  <Button
                    type="text"
                    shape="circle"
                    icon={canvasCompact ? <EditOutlined /> : <LeftOutlined />}
                    style={canvasInspectorRailButtonStyle}
                    onClick={() => {
                      if (canvasCompact) setEditingNodeId(selectedNode.id)
                      else setInspectorExpanded(true)
                    }}
                  />
                </Tooltip>
                <span style={{ ...canvasInspectorStatusDotStyle, background: nodeStatusMeta(String(selectedNode.metadata?.status || 'ready')).color }} />
                <span style={canvasInspectorCollapsedLabelStyle}>{nodeLabel(selectedNode.type)}</span>
              </div>
            )}
          </aside>
        ) : null}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        style={{ display: 'none' }}
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) importJson(file)
        }}
      />
      <input
        ref={imageUploadInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) handleImageUpload(file)
          event.currentTarget.value = ''
        }}
      />
      <input
        ref={mediaUploadInputRef}
        type="file"
        accept="video/*,audio/*"
        style={{ display: 'none' }}
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void handleMediaUpload(file)
          event.currentTarget.value = ''
        }}
      />

      <Drawer
        title="节点配置"
        open={Boolean(editingNode)}
        width={420}
        onClose={() => setEditingNodeId(null)}
      >
        {editingNode ? (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Input
              value={editingNode.title}
              onChange={(event) => updateEditingNode({ title: event.target.value })}
              placeholder="节点标题"
            />
            <NodeInputInspector
              node={editingNode}
              document={activeDocument}
              onUpdateMetadata={patchNodeMetadata}
              onUpdateConnectionMetadata={patchConnectionMetadata}
              onUpdateConnection={patchConnection}
            />
            <NodeCapabilityInspector node={editingNode} />
            <NodeOutputInspector node={editingNode} />
            {editingNode.type === 'text' || editingNode.type === 'content' ? (
              <>
                {/* 文本节点正文就是发给模型的 prompt：参考文本可在光标处插入，运行时再拼上游文本 */}
                <ReferenceInsertBar
                  node={editingNode}
                  document={activeDocument}
                  onInsert={(token) => updateEditingMetadata({ content: appendPromptToken(String(editingNode.metadata?.content || ''), token) })}
                />
                <Input.TextArea
                  rows={6}
                  value={String(editingNode.metadata?.content || '')}
                  onChange={(event) => updateEditingMetadata({ content: event.target.value })}
                  placeholder="写入文本内容"
                />
                <Select
                  allowClear
                  placeholder="选择文本模型（不选就只输出正文）"
                  value={editingNode.metadata?.connectorId as string | undefined}
                  onChange={(value, option) => {
                    const selected = option as { label?: string }
                    updateEditingMetadata({ connectorId: value || '', connectorName: selected?.label || '' })
                  }}
                  options={connectorSelectOptions(llmConnectors)}
                />
              </>
            ) : null}
            {editingNode.type === 'prompt' || editingNode.type === 'image_model' || editingNode.type === 'llm' || editingNode.type === 'image' ? (
              <>
                <ReferenceInsertBar
                  node={editingNode}
                  document={activeDocument}
                  onInsert={(token) => updateEditingMetadata({ prompt: appendPromptToken(String(editingNode.metadata?.prompt || ''), token) })}
                />
                <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
                  <Button
                    size="small"
                    icon={<FileTextOutlined />}
                    data-canvas-prompt-reference-picker
                    onClick={() => {
                      /* 这里用户已经在高级抽屉里，保持抽屉原状态，只给 picker 指定目标节点 */
                      setPromptReferenceTargetNodeId(editingNode.id)
                      setPromptReferencePickerOpen(true)
                    }}
                  >
                    Prompt 参考库
                  </Button>
                  {editingNode.metadata?.promptReferenceTitle ? (
                    <Space size={6} wrap data-canvas-prompt-reference-selected>
                      <Tag color="purple" style={{ marginInlineEnd: 0 }}>
                        {String(editingNode.metadata.promptReferenceTitle)}
                      </Tag>
                      {Array.isArray(editingNode.metadata.promptReferenceImages) && editingNode.metadata.promptReferenceImages.length ? (
                        <Tag style={{ marginInlineEnd: 0 }}>{editingNode.metadata.promptReferenceImages.length} 图</Tag>
                      ) : null}
                      {editingNode.metadata.promptReferenceModelGroup ? (
                        <Tag style={{ marginInlineEnd: 0 }}>{String(editingNode.metadata.promptReferenceModelGroup)}</Tag>
                      ) : null}
                      <Button
                        size="small"
                        type="link"
                        data-canvas-prompt-reference-clear
                        onClick={() => updateEditingMetadata({
                          promptReferenceId: '',
                          promptReferenceSourceId: '',
                          promptReferenceTitle: '',
                          promptReferenceCategory: '',
                          promptReferenceSourceUrl: '',
                          promptReferenceModelGroup: '',
                          promptReferenceSourceName: '',
                          promptReferenceImages: [],
                        })}
                      >
                        清除
                      </Button>
                    </Space>
                  ) : null}
                </Space>
                <Input.TextArea
                  rows={6}
                  value={String(editingNode.metadata?.prompt || '')}
                  onChange={(event) => updateEditingMetadata({ prompt: event.target.value })}
                  placeholder={editingNode.type === 'image' ? '这张图片关联的提示词，可用于图生图/改图' : 'Prompt'}
                />
              </>
            ) : null}
            {editingNode.type === 'image' ? (
              <Button icon={<UploadOutlined />} onClick={() => openImageUploadForNode(editingNode.id)}>
                选择或替换图片
              </Button>
            ) : null}
            {editingNode.type === 'llm' ? (
              <Select
                allowClear
                placeholder="选择文本模型"
                value={editingNode.metadata?.connectorId as string | undefined}
                onChange={(value, option) => {
                  const selected = option as { label?: string }
                  updateEditingMetadata({ connectorId: value, connectorName: selected?.label })
                }}
                options={llmConnectors.map((item) => ({
                  value: item.id || item.name || item.model,
                  label: item.name || item.model || item.default_model || item.id,
                }))}
              />
            ) : null}
            {editingNode.type === 'image_model' ? (
              <>
                <Select
                  allowClear
                  placeholder="选择生图模型"
                  value={imageBackendSelectValue(editingNode.metadata || {}, imageConnectors, editingImageCapability)}
                  onChange={(value, option) => {
                    const selected = option as { label?: string; supportedSizes?: string[] }
                    updateEditingMetadata(imageBackendMetadataPatch(value, selected, imageConnectors))
                  }}
                  onSelect={(value, option) => {
                    const selected = option as { label?: string; supportedSizes?: string[] }
                    updateEditingMetadata(imageBackendMetadataPatch(value, selected, imageConnectors))
                  }}
                  options={imageBackendSelectOptions(imageConnectors, editingImageCapability)}
                />
                <Input
                  value={String(editingNode.metadata?.size || '')}
                  onChange={(event) => updateEditingMetadata({ size: event.target.value })}
                  placeholder="尺寸，如 1024x1024"
                />
              </>
            ) : null}
            {editingNode.type === 'platform_search' ? (
              <>
                <Select
                  placeholder="搜索平台"
                  value={String(editingNode.metadata?.platform || 'bili')}
                  onChange={(value) => updateEditingMetadata({ platform: value })}
                  options={(platforms.length
                    ? platforms
                    : [
                      { platform: 'bili', name: 'B站' },
                      { platform: 'xhs', name: '小红书' },
                      { platform: 'douyin', name: '抖音' },
                    ]).map((item) => ({
                    value: item.platform || item.key || item.name || item.label,
                    label: item.display_name || item.label || item.name || item.platform || item.key,
                  }))}
                />
                <Input
                  value={String(editingNode.metadata?.searchKeyword || '')}
                  onChange={(event) => updateEditingMetadata({ searchKeyword: event.target.value })}
                  placeholder="搜索关键词"
                />
                {/* 平台连接：搜索必须带登录态，否则抖音会退化成游客态
                    （status_code=2483）→ 结果恒为 0。
                    不填时会自动用该平台的第一个活跃连接。 */}
                <Select
                  allowClear
                  placeholder="平台连接（不填则自动选）"
                  style={{ minWidth: 180 }}
                  value={String(editingNode.metadata?.connId || '') || undefined}
                  onChange={(value) => updateEditingMetadata({ connId: value || '' })}
                  options={platformConns
                    .filter((c: any) =>
                      c.platform === String(editingNode.metadata?.platform || 'bili'),
                    )
                    .map((c: any) => ({
                      value: c.id,
                      label: c.account_name || c.name || c.id.slice(0, 8),
                    }))}
                />
              </>
            ) : null}
            <Button type="primary" icon={<ThunderboltOutlined />} onClick={() => runNode(editingNode)}>
              运行节点
            </Button>
          </Space>
        ) : null}
      </Drawer>
      <Modal
        title="从素材库插入"
        open={assetPickerOpen}
        width={720}
        footer={null}
        onCancel={() => setAssetPickerOpen(false)}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
            <Input.Search
              allowClear
              placeholder="搜索素材标题、标签或来源"
              value={assetSearch}
              onChange={(event) => setAssetSearch(event.target.value)}
              onSearch={(value) => loadAssetOptions(value, assetType)}
              style={{ width: 320 }}
            />
            <Select
              value={assetType}
              style={{ width: 140 }}
              onChange={(value) => {
                setAssetType(value)
                loadAssetOptions(assetSearch, value)
              }}
              options={[
                { value: '', label: '全部类型' },
                { value: 'image', label: '图片' },
                { value: 'video', label: '视频' },
                { value: 'audio', label: '音频' },
                { value: 'text', label: '文本' },
                { value: 'character', label: '角色' },
              ]}
            />
          </Space>
          <List
            loading={assetLoading}
            dataSource={assets}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无素材" /> }}
            renderItem={(asset) => {
              const preview = assetPreviewOf(asset)
              const assetId = assetIdOf(asset)
              const kind = canvasAssetKindOf(asset)
              return (
                <List.Item
                  actions={[
                    <Button key="insert" type="primary" size="small" onClick={() => insertAssetNode(asset)}>
                      插入
                    </Button>,
                  ]}
                >
                  <List.Item.Meta
                    avatar={preview ? (
                      <Image
                        src={preview}
                        preview={false}
                        width={54}
                        height={54}
                        style={{ objectFit: 'cover', borderRadius: 6, background: 'var(--bgElevated)' }}
                      />
                    ) : (
                      <div style={{ width: 54, height: 54, borderRadius: 6, background: 'var(--bgElevated)', display: 'grid', placeItems: 'center' }}>
                        {canvasAssetIcon(kind)}
                      </div>
                    )}
                    title={<Space size={6} wrap><Text strong>{assetTitleOf(asset)}</Text><Tag color={canvasAssetKindColor(kind)}>{canvasAssetKindLabel(kind)}</Tag><Tag>{assetTypeOf(asset) || 'asset'}</Tag></Space>}
                    description={<Text type="secondary" style={{ fontSize: 12 }}>{assetId}</Text>}
                  />
                </List.Item>
              )
            }}
          />
        </Space>
      </Modal>
      <PromptReferencePicker
        open={promptReferencePickerOpen}
        onCancel={() => {
          setPromptReferencePickerOpen(false)
          setPromptReferenceTargetNodeId(null)
        }}
        onApply={applyPromptReferenceToTargetNode}
      />
      <CanvasNodeAiSplitDialog
        open={Boolean(aiSplitNodeId)}
        sourceText={String(activeDocument?.nodes.find((item) => item.id === aiSplitNodeId)?.metadata?.content || '')}
        connectors={llmConnectors}
        canvasId={activeDocument?.id}
        nodeId={aiSplitNodeId || undefined}
        onClose={() => setAiSplitNodeId(null)}
        onConfirm={(shots) => {
          const sourceNode = activeDocument?.nodes.find((item) => item.id === aiSplitNodeId)
          if (sourceNode) createStoryboardNodes(sourceNode, shots)
        }}
      />
      {/* 编辑弹窗族（第一刀）：裁剪 / 蒙版。确认后的落点见 applyCropToNode / applyMaskEditToNode */}
      <CanvasNodeCropDialog
        dataUrl={imageEditState?.mode === 'crop' ? imageEditState.dataUrl : ''}
        open={imageEditState?.mode === 'crop'}
        onClose={() => setImageEditState(null)}
        onConfirm={(crop) => { void applyCropToNode(crop) }}
      />
      <CanvasNodeMaskEditDialog
        dataUrl={imageEditState?.mode === 'mask' ? imageEditState.dataUrl : ''}
        open={imageEditState?.mode === 'mask'}
        onClose={() => setImageEditState(null)}
        onConfirm={(payload) => { void applyMaskEditToNode(payload) }}
      />
      {/* 编辑弹窗族（第二刀）：切分 / 放大 / 多角度。落点见 applySplitToNode / applyUpscaleToNode / applyAngleToNode */}
      <CanvasNodeSplitDialog
        dataUrl={imageEditState?.mode === 'split' ? imageEditState.dataUrl : ''}
        open={imageEditState?.mode === 'split'}
        onClose={() => setImageEditState(null)}
        onConfirm={(params) => { void applySplitToNode(params) }}
      />
      <CanvasNodeUpscaleDialog
        dataUrl={imageEditState?.mode === 'upscale' ? imageEditState.dataUrl : ''}
        open={imageEditState?.mode === 'upscale'}
        onClose={() => setImageEditState(null)}
        onConfirm={(params) => { void applyUpscaleToNode(params) }}
      />
      <CanvasNodeAngleDialog
        dataUrl={imageEditState?.mode === 'angle' ? imageEditState.dataUrl : ''}
        open={imageEditState?.mode === 'angle'}
        onClose={() => setImageEditState(null)}
        onConfirm={(params) => applyAngleToNode(params)}
      />
      {/* 编辑弹窗族（第三刀）：本地调整（旋转翻转 / 滤镜 / 改尺寸）。落点见 applyAdjustToNode */}
      <CanvasNodeAdjustDialog
        dataUrl={imageEditState?.mode === 'adjust' ? imageEditState.dataUrl : ''}
        open={imageEditState?.mode === 'adjust'}
        onClose={() => setImageEditState(null)}
        onConfirm={(params) => { void applyAdjustToNode(params) }}
      />
      {/* 对比查看（任务 10）：dock「对比」→ 弹窗内自己挑 A / B */}
      <CanvasImageCompareDialog
        open={compareOpen}
        images={compareImages}
        defaultBeforeId={compareDefaults.beforeId}
        defaultAfterId={compareDefaults.afterId}
        onClose={() => setCompareOpen(false)}
      />
      {/* 版本记录（任务 27） */}
      <CanvasVersionDrawer
        open={versionOpen}
        document={activeDocument}
        onClose={() => setVersionOpen(false)}
        onRestore={restoreCanvasVersion}
      />
    </div>
  )
}

function canvasNodeIcon(type: CanvasNodeType) {
  const map: Record<CanvasNodeType, ReactNode> = {
    text: <FileTextOutlined />,
    note: <FileTextOutlined />,
    image: <PictureOutlined />,
    asset: <FolderOpenOutlined />,
    prompt: <ThunderboltOutlined />,
    content: <FileTextOutlined />,
    llm: <RobotOutlined />,
    image_model: <PictureOutlined />,
    image_batch: <PictureOutlined />,
    image_transform: <EditOutlined />,
    platform_search: <SearchOutlined />,
    media_picker: <LinkOutlined />,
    video: <VideoCameraOutlined />,
    audio: <SoundOutlined />,
    agent_output: <RobotOutlined />,
    group: <FolderOpenOutlined />,
  }
  return map[type]
}

function canvasNodeRole(type: CanvasNodeType) {
  const roles: Record<CanvasNodeType, string> = {
    text: 'source',
    note: 'source',
    image: 'media',
    asset: 'reference',
    prompt: 'instruction',
    content: 'source',
    llm: 'compute',
    image_model: 'generate',
    image_batch: 'batch',
    image_transform: 'transform',
    platform_search: 'retrieve',
    media_picker: 'select',
    video: 'media',
    audio: 'media',
    agent_output: 'result',
    group: 'group',
  }
  return roles[type]
}

function canvasNodeAccent(type: CanvasNodeType, assetKind?: CanvasAssetKind | '') {
  if (type === 'asset' && assetKind) {
    const assets: Record<string, string> = { image: '#5dc7d4', video: '#d4a05d', audio: '#b188e5', text: '#91c57a' }
    return assets[assetKind] || '#76b98d'
  }
  const accents: Record<CanvasNodeType, string> = {
    text: '#8ea5b8',
    note: '#9d92bd',
    image: '#5dc7d4',
    asset: '#76b98d',
    prompt: '#d68bc2',
    content: '#a390d5',
    llm: '#74a8e8',
    image_model: '#e4a66a',
    image_batch: '#d7b36c',
    image_transform: '#73c6c0',
    platform_search: '#8e9de8',
    media_picker: '#6bbfc8',
    video: '#d4a05d',
    audio: '#b188e5',
    agent_output: '#d8c16c',
    group: '#88929d',
  }
  return accents[type]
}

function NodeCardHeader({
  node,
  assetKind,
  subtitle,
}: {
  node: CanvasNode
  assetKind?: CanvasAssetKind | ''
  subtitle?: string
}) {
  const status = nodeStatusMeta(String(node.metadata?.status || ''))
  const label = node.type === 'asset' && assetKind ? canvasAssetKindLabel(assetKind) : nodeLabel(node.type)
  return (
    <div style={{ ...nodeCardHeaderStyle, borderLeftColor: canvasNodeAccent(node.type, assetKind) }}>
      <div style={nodeHeaderIconStyle} aria-hidden="true">{canvasNodeIcon(node.type)}</div>
      <div style={{ minWidth: 0 }}>
        <Space size={6} wrap>
          <span style={{ ...nodeRolePillStyle, color: canvasNodeAccent(node.type, assetKind), borderColor: canvasNodeAccent(node.type, assetKind) }}>
            {canvasNodeRole(node.type)} / {label}
          </span>
          {status ? (
            <span style={nodeStatusPillStyle}>
              <span style={{ ...nodeStatusDotMiniStyle, background: status.color }} />
              {status.label}
            </span>
          ) : null}
        </Space>
        <Text style={nodeCardTitleStyle} ellipsis={{ tooltip: node.title }}>{node.title}</Text>
        {subtitle ? <Text style={nodeCardSubtitleStyle} ellipsis={{ tooltip: subtitle }}>{subtitle}</Text> : null}
      </div>
    </div>
  )
}

function renderImageBatchPrompt(template: string, input: CanvasResourceInput, index: number) {
  const value = input.value && typeof input.value === 'object' ? input.value as Record<string, unknown> : {}
  const metadata = value.metadata && typeof value.metadata === 'object' ? value.metadata as Record<string, unknown> : {}
  const fields: Record<string, string> = {
    index: String(index + 1),
    'item.title': input.title || stringField(value, 'title', 'name'),
    'item.description': stringField(value, 'description', 'desc', 'text') || input.text || '',
    'item.author': stringField(value, 'author', 'uploader') || stringField(metadata, 'author'),
    'item.url': input.url || stringField(value, 'url', 'previewUrl'),
    'item.prompt': stringField(value, 'prompt', 'caption') || stringField(metadata, 'prompt', 'caption'),
  }
  return template.replace(/{{\s*([^}]+?)\s*}}/g, (_, key: string) => fields[key.trim()] || '')
}

function imageProvenance(node: CanvasNode, document: CanvasDocument) {
  const meta = node.metadata || {}
  const output = meta.output && typeof meta.output === 'object' ? meta.output as Record<string, unknown> : {}
  const source = String(meta.source || output.source || '')
  const sourceNodeId = String(meta.sourceNodeId || output.sourceNodeId || '')
  const sourceNode = sourceNodeId ? document.nodes.find((item) => item.id === sourceNodeId) : undefined
  const sourceLabels: Record<string, string> = {
    local_upload: 'upload',
    asset_picker: 'asset',
    canvas_generation: 'AI generate',
    image_editor: 'full edit',
    canvas_image_transform: 'quick edit',
  }
  const kind = sourceLabels[source] || (source ? source.replace(/_/g, ' ') : 'image')
  const detail = source === 'canvas_generation'
    ? String(meta.modelLabel || meta.model || meta.connectorName || '')
    : source === 'canvas_image_transform'
      ? String(meta.operation || output.operation || '')
      : sourceNode?.title || String(meta.sourceNodeTitle || '')
  const assetId = String(meta.assetId || output.assetId || '')
  return { kind, detail, assetId, sourceNodeId }
}

function ImageProvenanceStrip({ node, document }: { node: CanvasNode; document: CanvasDocument }) {
  const provenance = imageProvenance(node, document)
  if (!provenance.kind && !provenance.assetId) return null
  return (
    <div style={imageProvenanceStripStyle} data-canvas-no-drag>
      <span style={imageProvenanceLeadStyle}><LinkOutlined /> {provenance.kind}</span>
      {provenance.detail ? <span style={imageProvenanceDetailStyle} title={provenance.detail}>{provenance.detail}</span> : null}
      {provenance.assetId ? <span style={imageProvenanceAssetStyle} title={provenance.assetId}>asset</span> : <span style={imageProvenanceTransientStyle}>draft</span>}
    </div>
  )
}


function CanvasEdgePort({
  node,
  port,
  direction,
  index = 0,
  total = 1,
  active = false,
  targeted = false,
}: {
  node: CanvasNode
  port: CanvasPort
  direction: CanvasPortDirection
  index?: number
  total?: number
  active?: boolean
  targeted?: boolean
}) {
  /* 翻译参考项目 ConnectionHandleDot：12px 圆点压卡边，label 收进 title。
     连线端点由 Surface 实测本元素的 data-canvas-port-*（几何自动跟随）。 */
  const kind = String(port.dataType || 'any') as CanvasResourceInput['type']
  const isInput = direction === 'input'
  const offset = total > 1 ? `${((index + 1) / (total + 1)) * 100}%` : '50%'
  return (
    <span
      className="yl-port"
      data-canvas-no-drag
      data-canvas-port-direction={direction}
      data-canvas-node-id={node.id}
      data-canvas-port-id={port.id}
      title={`${isInput ? '接收' : '拖动'} ${port.label} (${kind})`}
      style={{
        top: offset,
        ...(isInput ? { left: -7 } : { right: -7 }),
        borderColor: targeted || active ? dataTypeHandleColor(kind) : dataTypeAccent(kind),
        background: targeted || active ? dataTypeHandleColor(kind) : 'var(--yl-node-panel, #1f1d1a)',
        boxShadow: targeted
          ? `0 0 0 4px ${dataTypeAccent(kind)}, 0 0 16px ${dataTypeAccent(kind)}`
          : active
            ? `0 0 0 3px ${dataTypeAccent(kind)}`
            : undefined,
      }}
    />
  )
}

/** 卡壳左右边缘统一端口轨：input 靠左、output 靠右（替代原表格行/图片 overlay 里的端口）。 */
function CanvasEdgePortsRail({
  node,
  document,
  inputs,
  connectionDrag,
}: {
  node: CanvasNode
  document: CanvasDocument
  inputs: CanvasResourceInput[]
  connectionDrag: CanvasConnectionDragState | null
}) {
  const declaredInputs = node.inputs || []
  const declaredOutputs = node.outputs || []
  const sourceDataType = String(connectionDrag?.sourceDataType || 'any').replace(/\[\]$/, '')
  const accepts = (port: CanvasPort) => {
    if (!connectionDrag || connectionDrag.fromNodeId === node.id) return false
    const target = String(port.dataType || 'any').replace(/\[\]$/, '')
    return sourceDataType === 'any' || target === 'any' || sourceDataType === target
  }
  return (
    <>
      {declaredInputs.map((port, index) => (
        <CanvasEdgePort
          key={port.id}
          node={node}
          port={port}
          direction="input"
          index={index}
          total={declaredInputs.length}
          active={inputs.some((input) => input.targetPortId === port.id)}
          targeted={Boolean(
            accepts(port)
            && connectionDrag?.targetNodeId === node.id
            && connectionDrag.targetPortId === port.id,
          )}
        />
      ))}
      {declaredOutputs.map((port, index) => (
        <CanvasEdgePort
          key={port.id}
          node={node}
          port={port}
          direction="output"
          index={index}
          total={declaredOutputs.length}
          active={document.connections.some((connection) => connection.fromNodeId === node.id && connection.fromPortId === port.id)}
        />
      ))}
    </>
  )
}

/* 镜头卡角标（分镜流）：序号在右上（避开左上放大镜），时长/画幅/景别在底部。
   必须挂在「图片/空态各自的可视容器」里，不能挂外层 grid 容器——
   有图卡的外层容器实测比图片宽（2026-12-09 无头实测 281 vs 234），
   right:8px 会把序号推到卡片外面去。纯展示层，pointer-events:none，
   不能吞掉卡片的拖拽与点选。 */
function CanvasShotBadges({ shot }: { shot: { index?: number; duration?: number | null; resolution?: string; framing?: string } | null }) {
  if (!shot) return null
  return (
    <div className="yl-shot-badges" aria-hidden>
      {shot.index ? <span className="yl-shot-index">{String(shot.index).padStart(2, '0')}</span> : null}
      <div className="yl-shot-meta">
        {shot.duration != null ? <span>{shot.duration}s</span> : null}
        {shot.resolution ? <span>{shot.resolution}</span> : null}
        {shot.framing ? <span>{shot.framing}</span> : null}
      </div>
    </div>
  )
}

/* 分镜流（任务 26）：镜头卡按 `metadata.shot.groupId` 归组，供顶栏统计与整组重跑。
   卡片角标与统计读同一份字段，避免「顶栏说 12s、卡上说 4s」这类对不上。 */
type CanvasShotMeta = {
  groupId: string
  index: number
  duration: number | null
  resolution: string
  framing: string
  sourceNodeId: string
}

function readCanvasShotMeta(node: CanvasNode): CanvasShotMeta | null {
  const shot = (node.metadata || {}).shot
  if (!shot || typeof shot !== 'object') return null
  const raw = shot as Record<string, unknown>
  const groupId = String(raw.groupId || '').trim()
  if (!groupId) return null
  const duration = Number(raw.duration)
  return {
    groupId,
    index: Number(raw.index) || 0,
    duration: Number.isFinite(duration) && duration > 0 ? duration : null,
    resolution: String(raw.resolution || ''),
    framing: String(raw.framing || ''),
    sourceNodeId: String(raw.sourceNodeId || ''),
  }
}

/* 锁定语义（对齐 asset-canvas-loop）：锁住的节点内容不许被批量操作覆盖——
   整组重跑跳过它，手动点运行也会先提示解锁，避免「明明锁了还变」的信任崩塌。 */
function isCanvasNodeLocked(node: CanvasNode): boolean {
  return Boolean((node.metadata || {}).locked)
}

function CanvasNodeCard({
  node,
  document,
  selected,
  connectionDrag,
  onDelete,
  onClose,
  onSaveAsset,
  onDownloadImage,
  onAiSplit,
  viewportScale = 1,
  llmConnectors,
  imageConnectors,
  videoConnectors,
  platforms,
  onCreateImageTransform,
  onOpenImageEditor,
  onDuplicate,
  onToggleLock,
  onOpenImageEdit,
  onUploadImage,
  onUploadMedia,
  onRunNode,
  onRunWorkflow,
  onSaveImageTransformAsset,
  onOpenNode,
  onOpenPromptReference,
  onUpdateMetadata,
  onRemoveInput,
  onMaterializeMediaSelection,
  onImportMediaSelection,
}: {
  node: CanvasNode
  document: CanvasDocument
  selected: boolean
  connectionDrag: CanvasConnectionDragState | null
  onDelete: (node: CanvasNode) => void
  onClose: (node: CanvasNode) => void
  onSaveAsset: (node: CanvasNode) => void
  onDownloadImage: (node: CanvasNode) => void
  onAiSplit: (node: CanvasNode) => void
  /** 视口缩放（配置面板 counter-scale 用） */
  viewportScale?: number
  llmConnectors: ConnectorOption[]
  imageConnectors: ConnectorOption[]
  videoConnectors: ConnectorOption[]
  platforms: PlatformOption[]
  onCreateImageTransform: (node: CanvasNode) => void
  /** `tool` = 落地 tab（加文字 / 水印 / 画图 / 字符画 / Base64 / 压缩） */
  onOpenImageEditor: (node: CanvasNode, tool?: string) => void
  onDuplicate: (node: CanvasNode) => void
  /** 锁定 / 解锁（分镜流整组重跑会跳过锁定的镜头） */
  onToggleLock: (node: CanvasNode) => void
  /** 编辑弹窗族入口（第一刀：裁剪 / 蒙版） */
  onOpenImageEdit: (node: CanvasNode, mode: 'crop' | 'mask' | 'split' | 'upscale' | 'angle' | 'adjust') => void
  onUploadImage: (nodeId?: string) => void
  onUploadMedia: (nodeId: string, kind: 'video' | 'audio' | 'reference') => void
  onRunNode: (node: CanvasNode, mode?: TextRunMode) => void
  onRunWorkflow: (node: CanvasNode) => void
  onSaveImageTransformAsset: (node: CanvasNode) => void
  onOpenNode: (node: CanvasNode) => void
  onOpenPromptReference: (node: CanvasNode) => void
  onUpdateMetadata: (nodeId: string, metadataPatch: Record<string, unknown>, options?: { history?: boolean }) => void
  onRemoveInput: (input: CanvasResourceInput) => void
  onMaterializeMediaSelection: (node: CanvasNode) => void
  onImportMediaSelection: (node: CanvasNode) => Promise<boolean>
}) {
  const { message } = App.useApp()
  const meta = node.metadata || {}
  const locked = isCanvasNodeLocked(node)
  const inputs = buildCanvasNodeInputs(node.id, document)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [applyingUrl, setApplyingUrl] = useState(false)
  /* 大图工具条状态：Modal 负责关闭链路，缩放/旋转/翻转只改显示，不改素材本身 */
  const [previewScale, setPreviewScale] = useState(1)
  const [previewRotate, setPreviewRotate] = useState(0)
  const [previewFlipX, setPreviewFlipX] = useState(false)
  const openImagePreview = () => {
    setPreviewScale(1)
    setPreviewRotate(0)
    setPreviewFlipX(false)
    setPreviewOpen(true)
  }
  const [reversingPrompt, setReversingPrompt] = useState(false)
  const [runMode, setRunMode] = useState<TextRunMode>(() => {
    const saved = localStorage.getItem(REVERSE_PROMPT_MODE_KEY)
    /* 旧值（both/prompt/decompose）来自已退役的模式，回退到「不反推」 */
    return saved === 'none' || saved === 'whole' || saved === 'style' || saved === 'layout' ? saved : 'none'
  })
  const [editingText, setEditingText] = useState(false)
  /* 配置面板视口 clamp：面板固定 600px、以卡片中心对齐，节点靠边时会被屏幕切掉
     （2026-11-27 实测：文本便签 left=-74，媒体选择 left=-91 且整块落在视口下方）。
     量到出界就反向平移；平移量是屏幕像素，加在 counter-scale 之前不受画布缩放影响。 */
  const configPanelRef = useRef<HTMLDivElement | null>(null)
  const panelShiftRef = useRef({ x: 0, y: 0 })
  const [panelShift, setPanelShift] = useState({ x: 0, y: 0 })

  useLayoutEffect(() => {
    if (!selected) {
      panelShiftRef.current = { x: 0, y: 0 }
      setPanelShift((prev) => (prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 }))
      return
    }
    const el = configPanelRef.current
    if (!el) return
    const measure = () => {
      /* 底部安全区按 dock 实测算，不写死：dock 顶边随窗口/容器高度变。 */
      const dockEl = window.document.querySelector('[data-canvas-dock]') as HTMLElement | null
      const dockTop = dockEl ? dockEl.getBoundingClientRect().top : window.innerHeight - 88
      /* 卡片下沿到 dock 之间放不下整块面板时，先按可用高度收 max-height（内部滚动），
         而不是把面板往上推去压卡片。面板 counter-scale 后布局像素 = 屏幕像素，直接用屏幕像素。 */
      const cardEl = window.document.querySelector(`[data-canvas-node-id="${node.id}"] .yl-cnode`) as HTMLElement | null
      const cardBottom = cardEl ? cardEl.getBoundingClientRect().bottom : 0
      const available = dockTop - 10 - (cardBottom + 10)
      const natural = el.scrollHeight + 2
      const wantMax = available > 180 && available < natural ? `${Math.round(available)}px` : ''
      if (el.style.maxHeight !== wantMax) el.style.maxHeight = wantMax
      const rect = el.getBoundingClientRect()
      const base = panelShiftRef.current
      /* 平移量写进 CSS 后落在「画布内坐标系」，屏幕位移 = CSS 值 × 画布缩放 k；
         所以读回基准要 ×k、算出的屏幕位移要 ÷k，否则缩放不是 100% 时越算越偏
         （2026-12-05 实测：适应全部后 k≈0.2，面板左边出屏到 x=-62）。 */
      const k = Math.max(viewportScale, 0.001)
      /* 用「未平移」的基准算，否则平移后重算会把面板移回去，来回抖 */
      const left = rect.left - base.x * k
      const right = rect.right - base.x * k
      const top = rect.top - base.y * k
      const bottom = rect.bottom - base.y * k
      const margin = 8
      let dx = 0
      let dy = 0
      if (left < margin) dx = margin - left
      else if (right > window.innerWidth - margin) dx = window.innerWidth - margin - right
      const bottomSafe = Math.max(88, window.innerHeight - dockTop + 10)
      if (top < margin) dy = margin - top
      else if (bottom > window.innerHeight - bottomSafe) dy = window.innerHeight - bottomSafe - bottom
      const nextX = dx / k
      const nextY = dy / k
      if (Math.abs(nextX - base.x) < 0.5 && Math.abs(nextY - base.y) < 0.5) return
      panelShiftRef.current = { x: nextX, y: nextY }
      setPanelShift({ x: nextX, y: nextY })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [selected, node.id, node.height, viewportScale])
  /* 文本节点正文统一读 content（老 prompt/llm 迁移时已把 prompt 写进 content）；
     其余节点仍以 prompt 为主。 */
  const basePrompt = canvasNodeBasePrompt(node)
  const activeInputs = selectedInputsForNode(node, inputs, basePrompt)
  const imageUrl = canvasNodeImageUrl(node)
  const imageCapability = imageReferenceInputs(node, activeInputs).length ? 'image_to_image' as const : 'text_to_image' as const
  const imageModelOptions = imageBackendSelectOptions(imageConnectors, imageCapability)
  const imageModelValue = imageBackendSelectValue(meta, imageConnectors, imageCapability) || imageModelOptions[0]?.value
  /* 视频生成：跟图片同口径——有参考图走图生视频，没有就文生视频；
     模型下拉按 capability 过滤，当前后端不支持图生时自动切到支持的后端。 */
  const videoReferenceImages = node.type === 'video' ? imageReferenceInputs(node, activeInputs) : []
  const videoCapability: VideoCapability = videoReferenceImages.length ? 'image_to_video' : 'text_to_video'
  const videoModelOptions = videoBackendSelectOptions(videoConnectors, videoCapability)
  const videoModelSelected = String(meta.videoBackend || meta.connectorId || '')
    ? `${String(meta.videoBackend || meta.connectorId)}::${String(meta.model || '')}`
    : ''
  const videoModelValue = videoModelOptions.some((option) => option.value === videoModelSelected)
    ? videoModelSelected
    : videoModelOptions[0]?.value || ''
  const videoModelOption = videoModelOptions.find((option) => option.value === videoModelValue)
  const videoResolutionOptions = Array.isArray(videoModelOption?.constraints?.supported_resolutions)
    && videoModelOption.constraints.supported_resolutions.length
    ? videoModelOption.constraints.supported_resolutions.map(String)
    : ['720p']
  const videoRatioOptions = Array.isArray(videoModelOption?.constraints?.supported_aspect_ratios)
    && videoModelOption.constraints.supported_aspect_ratios.length
    ? videoModelOption.constraints.supported_aspect_ratios.map(String)
    : ['16:9', '9:16', '1:1']
  const videoDurationOptions = Array.isArray(videoModelOption?.constraints?.supported_durations)
    && videoModelOption.constraints.supported_durations.length
    ? videoModelOption.constraints.supported_durations.map(Number)
    : [5, 10]
  const videoResolution = videoResolutionOptions.includes(String(meta.videoResolution || ''))
    ? String(meta.videoResolution)
    : videoResolutionOptions[0] || '720p'
  const videoRatio = videoRatioOptions.includes(String(meta.videoRatio || ''))
    ? String(meta.videoRatio)
    : videoRatioOptions[0] || '16:9'
  const videoDuration = videoDurationOptions.includes(Number(meta.videoDuration) || 0)
    ? Number(meta.videoDuration)
    : videoDurationOptions[0] || 5
  /* 文本节点反推：连通输入 + 参考内容栏里显式加的图都算（反推实现里两条都读了） */
  const textReferenceImages = node.type === 'text' || node.type === 'content' || node.type === 'note'
    ? imageReferenceInputs(node, activeInputs)
    : []
  const isImageNode = node.type === 'image'
  /* 镜头卡角标（分镜流）：来自 metadata.shot。老图片节点没有这个字段，
     不渲染任何角标，视觉与之前完全一致。 */
  const shotBadge = isImageNode && meta.shot && typeof meta.shot === 'object'
    ? meta.shot as { index?: number; duration?: number | null; resolution?: string; framing?: string }
    : null
  const isTransformNode = node.type === 'image_transform'
  const transformSourceInput = isTransformNode
    ? inputsForTargetPort(activeInputs, 'source').find((input) => input.type === 'image' && input.url)
    : undefined
  /* 图片处理节点也走新卡风：纯图直出（有结果显结果，无结果显输入预览），配置收进下方 composer */
  const transformPreviewUrl = isTransformNode ? (imageUrl || transformSourceInput?.url || '') : ''
  const cardImageUrl = isImageNode ? imageUrl : transformPreviewUrl
  const transformOperation = String(meta.operation || 'resize') as ImageTransformOperation
  const isGenerationNode = node.type === 'image_model' || node.type === 'image_batch'
  /* 空态判断：没有生成结果时卡片要给占位，否则 360×392 的卡只剩两行小字（2026-11-27 检查） */
  const generationImages = isGenerationNode
    ? generationOutputImages(node, (meta.output && typeof meta.output === 'object' ? meta.output : {}) as Record<string, unknown>)
    : []
  const assetKind = String(meta.mediaKind || meta.assetKind || '').toLowerCase() as CanvasAssetKind
  const assetPreviewUrl = String(meta.previewUrl || (meta.output as any)?.url || '')
  const isVideoAsset = node.type === 'asset' && assetKind === 'video'
  /* 播放/引用型媒体节点：自身 metadata 优先，未设时取上游连线里的第一个媒体 URL */
  const isMediaNode = node.type === 'video' || node.type === 'audio'
  const mediaUrl = isMediaNode
    ? String(meta.content || meta.url || meta.previewUrl || (meta.output as any)?.url
      || inputs.find((input) => (input.type === 'video' || input.type === 'audio' || input.type === 'asset') && input.url)?.url || '')
    : ''
  const applyMediaUrl = async () => {
    const url = String(meta.url || meta.content || '').trim()
    if (!url) {
      message.warning('请先填写媒体 URL')
      return
    }
    /* 本地/预览地址直接应用；公网 URL 先入库，避免签名链接过期后画布失效 */
    if (!/^https?:\/\//i.test(url)) {
      onUpdateMetadata(node.id, { content: url, status: 'success', error: '' }, { history: true })
      message.success('媒体地址已应用')
      return
    }
    setApplyingUrl(true)
    try {
      const imported: any = await importAssetFromUrl(url)
      const filePath = String(imported?.file_path || '')
      const localUrl = String(imported?.file_url || '')
      const importedType = String(imported?.asset_type || '').toLowerCase()
      const realKind: CanvasAssetKind = importedType.includes('audio') ? 'audio'
        : importedType.includes('video') ? 'video'
          : importedType.includes('image') ? 'image'
            : mediaKindFromUrl(url, node.type as 'video' | 'audio')
      onUpdateMetadata(node.id, {
        assetId: String(imported?.asset_id || ''),
        assetType: realKind,
        mediaKind: realKind,
        title: String(imported?.filename || meta.title || node.title || ''),
        content: localUrl || url,
        url: localUrl || url,
        filePath,
        previewUrl: '',
        sourceMode: 'import',
        status: 'success',
        output: { assetId: imported?.asset_id || '', url: localUrl || url, mediaKind: realKind, source: 'import_url' },
        error: '',
      }, { history: true })
      message.success('媒体已入库到素材库，播放器将使用本地文件')
    } catch (error: any) {
      /* 混合策略：入库失败仍保留临时直连，但明确告诉用户这条链接可能过期/防盗链 */
      const realKind = mediaKindFromUrl(url, node.type as 'video' | 'audio')
      onUpdateMetadata(node.id, {
        assetId: '',
        filePath: '',
        previewUrl: '',
        content: url,
        url,
        assetType: realKind,
        mediaKind: realKind,
        sourceMode: 'direct',
        status: 'success',
        output: { url, mediaKind: realKind, source: 'direct_url' },
        error: '',
      }, { history: true })
      message.warning(`URL 入库失败，已按临时直连应用：${error?.message || '未知错误'}`)
    } finally {
      setApplyingUrl(false)
    }
  }
  /* 在线直连：跳过入库，直接把 URL 塞给播放器。签名链接过期快，适合临时预览；
     一旦切回「应用 URL」就会改成入库后的本地文件，不再依赖原链接。 */
  const applyDirectMediaUrl = () => {
    const url = String(meta.url || meta.content || '').trim()
    if (!url) {
      message.warning('请先填写媒体 URL')
      return
    }
    const realKind = mediaKindFromUrl(url, node.type as 'video' | 'audio')
    const patch: Record<string, unknown> = {
      assetId: '',
      filePath: '',
      previewUrl: '',
      content: url,
      url,
      assetType: realKind,
      mediaKind: realKind,
      sourceMode: 'direct',
      status: 'success',
      output: { url, mediaKind: realKind, source: 'direct_url' },
      error: '',
    }
    if (node.type === 'video' && realKind === 'image') {
      const refs = readCanvasImageReferences(meta)
      const key = `url:${url}`
      if (!refs.some((ref) => canvasImageReferenceKey(ref) === key)) {
        refs.push({ id: key, title: String(meta.title || node.title || url), url, source: 'asset' })
      }
      patch.imageReferences = refs
    }
    onUpdateMetadata(node.id, patch, { history: true })
    message.info('已按在线链接播放；链接过期后请换 URL 或点「应用 URL」入库')
  }
  const downloadMedia = () => {
    const filePath = String(meta.filePath || '')
    if (filePath) void downloadAssetFile(filePath, node.title || node.type)
    else if (/^https?:/i.test(mediaUrl)) window.open(mediaUrl)
    else if (mediaUrl) void downloadAssetFile(mediaUrl, node.title || node.type)
  }
  const variableStrip = <NodeVariableStrip node={node} document={document} inputs={activeInputs} connectionDrag={connectionDrag} />
  const promptReferenceImageCount = Array.isArray(meta.promptReferenceImages) ? meta.promptReferenceImages.length : 0
  const llmConnectorOptions = connectorSelectOptions(llmConnectors)
  const platformOptions = platformSelectOptions(platforms)
  /* accent 顶部色条已随卡壳翻译移除（参考项目无色条，类型色保留在检查器 Tag） */
  /* 选中配置面板：翻译参考项目「节点下方浮层」（Config 卡本体极简，composer 在浮层里），
     counter-scale 反向补偿画布缩放。图片/生图/逐图生图 = composer 形态，其余 = 变量面板。 */
  const configPanel = selected ? (
    <div
      ref={configPanelRef}
      className="yl-nodecfg"
      data-canvas-no-drag
      style={{
        '--yl-panel-scale': Math.max(0.35, 1 / Math.max(viewportScale, 0.001)),
        '--yl-panel-shift-x': `${panelShift.x}px`,
        '--yl-panel-shift-y': `${panelShift.y}px`,
      } as CSSProperties}
    >
      {isGenerationNode ? (
        <GenerationComposerCard
          node={node}
          inputs={activeInputs}
          imageConnectors={imageConnectors}
          onRunNode={onRunNode}
          onRunWorkflow={onRunWorkflow}
          onOpenPromptReference={onOpenPromptReference}
          onUpdateMetadata={onUpdateMetadata}
        />
      ) : isImageNode ? (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#f5f5f4' }}>参考内容</div>
          <CanvasImageReferenceBar
            node={node}
            nodes={document.nodes}
            inputs={activeInputs}
            onUpdateMetadata={onUpdateMetadata}
            onRemoveInput={onRemoveInput}
          />
          <Input.TextArea
            value={String(meta.prompt || '')}
            autoSize={{ minRows: 5, maxRows: 10 }}
            onChange={(event) => onUpdateMetadata(node.id, { prompt: event.target.value })}
            placeholder={imageUrl ? '请输入你想把这张图修改成什么' : '描述要生成的图片内容'}
            style={{
              background: 'transparent',
              border: 'none',
              boxShadow: 'none',
              resize: 'none',
              padding: '4px 2px',
              fontSize: 13,
              lineHeight: 1.65,
              minHeight: 112,
              color: '#f5f5f4',
            }}
            variant="borderless"
          />
          {/* 底部控制条：翻译参考项目单行（库按钮 | 模型下拉 | 尺寸·张数 | 生成圆钮）。
              gap 6 + 圆钮 marginLeft:auto 把 600px 面板塞进一行，避免生成按钮掉到第二行。 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap', minWidth: 0 }} data-canvas-no-drag>
            <Tooltip title="上传图片写入本节点">
              <Button size="small" icon={<UploadOutlined />} onClick={() => onUploadImage(node.id)} />
            </Tooltip>
            {/* 剪刀＝另建图片处理节点；画笔＝在图片编辑器里打开原图。两个入口画风区分，别再用同一个编辑图标 */}
            <Tooltip title="创建图片处理节点">
              <Button size="small" icon={<ScissorOutlined />} onClick={() => onCreateImageTransform(node)} />
            </Tooltip>
            {imageUrl ? (
              /* 编辑器按钮带下拉：默认「打开完整编辑器」；下面 6 项直接落到 `/image-editor`
                 对应 tab（加文字 / 水印 / 画图 / 字符画 / Base64 / 压缩）——这些能力本体早就做完，
                 缺的只是画布上的入口。
                 点击后用原生 title 提示、不叠 antd Tooltip：Tooltip 和 Dropdown 同时挂会
                 一个浮在左边、一个浮在右边，文案还重复——实测很难看。 */
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'open', label: '打开完整编辑器' },
                    { type: 'divider' },
                    {
                      type: 'group',
                      label: '直达本地工具（不调模型、不花钱）',
                      children: [
                        { key: 'text', label: '加文字' },
                        { key: 'watermark', label: '视觉水印' },
                        { key: 'draw', label: '画图 / 涂鸦' },
                        { key: 'ascii', label: '字符画' },
                        { key: 'base64', label: 'Base64' },
                        { key: 'compress', label: '压缩 / 改尺寸' },
                      ],
                    },
                  ],
                  onClick: ({ key }) => onOpenImageEditor(node, key === 'open' ? undefined : key),
                }}
              >
                <Button size="small" icon={<HighlightOutlined />} title="在图片编辑器中打开（可选直达工具）" />
              </Dropdown>
            ) : null}
            <Tooltip title="从 Prompt 库挑选参考">
              <Button size="small" icon={<FileTextOutlined />} onClick={() => onOpenPromptReference(node)} />
            </Tooltip>
            <CanvasImageModelPicker
              options={imageModelOptions}
              value={imageModelValue}
              onChange={(value, option) => onUpdateMetadata(node.id, imageBackendMetadataPatch(value, option, imageConnectors))}
            />
            <CanvasImageSizePicker
              node={node}
              meta={meta}
              backends={imageConnectors}
              capability={imageCapability}
              onUpdateMetadata={onUpdateMetadata}
            />
            <Select
              size="small"
              value={String(Number(meta.count) || 1)}
              style={{ width: 72 }}
              onChange={(value) => onUpdateMetadata(node.id, { count: value })}
              options={[
                { value: '1', label: '1张' },
                { value: '2', label: '2张' },
                { value: '4', label: '4张' },
              ]}
            />
            <Tooltip title="生成">
              <Button
                type="primary"
                shape="circle"
                icon={<ThunderboltOutlined />}
                onClick={() => { void onRunNode(node) }}
                style={{ width: 34, height: 34, marginLeft: 'auto', flexShrink: 0, boxShadow: '0 6px 16px -6px rgba(34,211,238,.55)' }}
              />
            </Tooltip>
          </div>
        </Space>
      ) : isMediaNode ? (
        /* 参考项目 Composer 版式：参考内容 → 大输入 → 参数行 → 底部媒体控制行。
           video 已接本体 /videos/generate；audio 后端仍是占位，继续只做播放/引用，不放假生成按钮。 */
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#f5f5f4' }}>参考内容</div>
          {node.type === 'video' ? (
            /* 跟图片节点同款引用栏：+ 弹素材库/当前画布选图，↑ 上传图片，两者都写 imageReferences，
               作为图生视频的首帧；底部「上传视频」只收视频文件。 */
            <CanvasImageReferenceBar
              node={node}
              nodes={document.nodes}
              inputs={activeInputs}
              onUpdateMetadata={onUpdateMetadata}
              onRemoveInput={onRemoveInput}
              onUploadReference={() => onUploadMedia(node.id, 'reference')}
            />
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }} data-canvas-no-drag>
              <button
                type="button"
                className="yl-ref-add"
                title="上传音频"
                onClick={() => onUploadMedia(node.id, 'audio')}
              >
                +
              </button>
              <div style={{ display: 'grid', gap: 4, flex: 1, minWidth: 0 }}>
                <span className="yl-cnode-subtle" title={mediaUrl}>
                  {mediaUrl ? String(meta.title || node.title || mediaUrl) : '连接音频或上传文件'}
                </span>
              </div>
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }} data-canvas-no-drag>
            <span className="yl-cnode-subtle" style={{ flex: '0 0 auto' }}>在线地址</span>
            <Input
              size="small"
              value={String(meta.url || meta.content || '')}
              placeholder={node.type === 'video' ? '视频 URL（可选）' : '音频 URL（可选）'}
              onChange={(event) => onUpdateMetadata(node.id, { url: event.target.value })}
              onPressEnter={() => void applyMediaUrl()}
            />
          </div>
          <Input.TextArea
            value={String(node.type === 'video' ? meta.prompt || '' : meta.note || '')}
            autoSize={{ minRows: 5, maxRows: 10 }}
            onChange={(event) => onUpdateMetadata(node.id, node.type === 'video'
              ? { prompt: event.target.value }
              : { note: event.target.value })}
            placeholder={node.type === 'video' ? '描述要生成的视频内容；上游文本会拼在后面' : '记录音频用途、备注或给下游的说明…'}
            style={{
              background: 'transparent',
              border: 'none',
              boxShadow: 'none',
              resize: 'none',
              padding: '4px 2px',
              fontSize: 13,
              lineHeight: 1.65,
              minHeight: 112,
              color: '#f5f5f4',
            }}
            variant="borderless"
          />
          {node.type === 'video' ? (
            /* 参数行跟图片节点同口径：模式 + 模型 + 清晰度 + 比例 + 时长 + 圆形生成钮，一行塞进 600px。 */
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap', minWidth: 0 }} data-canvas-no-drag>
              <Tooltip title={videoReferenceImages.length ? `检测到 ${videoReferenceImages.length} 张参考图，生成时作为首帧传给图生视频模型` : '未添加参考图，走文生视频；在上方「参考内容」加图即切图生视频'}>
                <Tag color={videoCapability === 'image_to_video' ? 'cyan' : 'default'} style={{ margin: 0, flexShrink: 0 }}>
                  {videoCapability === 'image_to_video' ? '图生视频' : '文生视频'}
                </Tag>
              </Tooltip>
              <Select
                size="small"
                value={videoModelValue || undefined}
                disabled={!videoModelOptions.length}
                style={{ flex: '1 1 160px', minWidth: 0 }}
                onChange={(value) => {
                  const option = videoModelOptions.find((candidate) => candidate.value === value)
                  if (!option) return
                  onUpdateMetadata(node.id, {
                    videoBackend: option.backendName,
                    connectorId: option.backendName,
                    connectorName: option.backendName,
                    provider: option.backendName,
                    model: option.model,
                    modelLabel: option.label,
                    videoResolution: String(option.constraints?.supported_resolutions?.[0] || '720p'),
                    videoRatio: String(option.constraints?.supported_aspect_ratios?.[0] || '16:9'),
                    videoDuration: Number(option.constraints?.supported_durations?.[0] || 5),
                  })
                }}
                options={videoModelOptions.map((option) => ({ value: option.value, label: option.label }))}
                placeholder={videoModelOptions.length
                  ? undefined
                  : `当前无后端支持${videoCapability === 'image_to_video' ? '图生视频' : '文生视频'}`}
              />
              <Select
                size="small"
                value={videoResolution}
                style={{ width: 78, flexShrink: 0 }}
                onChange={(value) => onUpdateMetadata(node.id, { videoResolution: value })}
                options={videoResolutionOptions.map((value) => ({ value, label: value }))}
              />
              <Tooltip title={videoCapability === 'image_to_video'
                ? '图生视频（keyframe）输出比例跟随首帧图，不能设置比例'
                : '文生视频输出比例'}>
                <Select
                  size="small"
                  value={videoRatio}
                  disabled={videoCapability === 'image_to_video'}
                  style={{ width: 88, flexShrink: 0 }}
                  onChange={(value) => onUpdateMetadata(node.id, { videoRatio: value })}
                  options={videoRatioOptions.map((value) => ({ value, label: value }))}
                />
              </Tooltip>
              <Select
                size="small"
                value={videoDuration}
                style={{ width: 76, flexShrink: 0 }}
                onChange={(value) => onUpdateMetadata(node.id, { videoDuration: value })}
                options={videoDurationOptions.map((value) => ({ value, label: `${value}s` }))}
              />
              <Tooltip title={videoModelOptions.length ? '制作成视频' : '请先在设置里配置视频连接器'}>
                <Button
                  type="primary"
                  shape="circle"
                  icon={<VideoCameraOutlined />}
                  disabled={!videoModelOptions.length}
                  loading={String(meta.status || '') === 'running'}
                  onClick={() => { void onRunNode(node) }}
                  style={{ width: 34, height: 34, marginLeft: 'auto', flexShrink: 0, boxShadow: '0 6px 16px -6px rgba(34,211,238,.55)' }}
                />
              </Tooltip>
            </div>
          ) : null}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap', minWidth: 0 }} data-canvas-no-drag>
            <Tooltip title={node.type === 'video' ? '上传视频并存入素材库；首帧图片请在上方「参考内容」里上传' : '上传音频并存入素材库'}>
              <Button size="small" icon={<UploadOutlined />} onClick={() => onUploadMedia(node.id, node.type as 'video' | 'audio')}>
                {node.type === 'video' ? '上传视频' : '上传音频'}
              </Button>
            </Tooltip>
            <Button size="small" icon={<LinkOutlined />} loading={applyingUrl} onClick={() => void applyMediaUrl()}>应用 URL</Button>
            <Tooltip title="临时在线播放：不下载入库，链接过期后需重新填写 URL">
              <Button size="small" icon={<PlayCircleOutlined />} onClick={applyDirectMediaUrl}>直连</Button>
            </Tooltip>
            <span style={{ flex: 1 }} />
            <Tooltip title="下载媒体">
              <Button size="small" shape="circle" icon={<DownloadOutlined />} disabled={!mediaUrl} onClick={downloadMedia} />
            </Tooltip>
            {node.type === 'video' && meta.asyncTaskId && String(meta.status || '') === 'error' ? (
              /* 轮询遇到 429 等瞬态错误时旧版会把节点判失败，但后端任务还在跑；
                 这里恢复状态即可继续跟踪原任务，不用重新付费生成。 */
              <Tooltip title="后端任务仍在处理，继续跟踪原任务（不会重新生成）">
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  onClick={() => onUpdateMetadata(node.id, {
                    status: 'running',
                    asyncTaskStatus: 'processing',
                    error: '',
                  }, { history: true })}
                >
                  继续跟踪
                </Button>
              </Tooltip>
            ) : null}
            <Button size="small" style={nodeSecondaryActionButtonStyle} onClick={() => onOpenNode(node)}>高级</Button>
          </div>
        </Space>
      ) : isTransformNode ? (
        /* 图片处理节点 composer：与图片节点同画风（标题小字 + 控制行 + 青色圆钮），
           旧卡内 IN/OUT/PREVIEW/CONFIG 表格全部收进这里 */
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, minWidth: 0 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#f5f5f4', flex: '0 0 auto' }}>图片处理</span>
            <span style={{ fontSize: 11, color: 'rgba(245,245,244,.55)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {transformSourceInput ? `输入：${transformSourceInput.title}` : '连接图片到输入端'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }} data-canvas-no-drag>
            <Select
              size="small"
              value={transformOperation}
              style={{ width: 138 }}
              onChange={(value) => onUpdateMetadata(node.id, { operation: value })}
              options={[
                { value: 'resize', label: '缩放尺寸' },
                { value: 'rotate_right', label: '顺时针旋转' },
                { value: 'flip_horizontal', label: '水平翻转' },
                { value: 'grayscale', label: '灰度' },
                { value: 'enhance', label: '亮度 / 对比度' },
              ]}
            />
            <Select
              size="small"
              value={String(meta.format || 'png')}
              style={{ width: 88 }}
              onChange={(value) => onUpdateMetadata(node.id, { format: value })}
              options={[
                { value: 'png', label: 'PNG' },
                { value: 'jpeg', label: 'JPEG' },
                { value: 'webp', label: 'WebP' },
              ]}
            />
          </div>
          {transformOperation === 'resize' ? (
            <div style={{ display: 'flex', gap: 8 }} data-canvas-no-drag>
              <Input size="small" value={String(meta.width || '')} placeholder="宽度" onChange={(event) => onUpdateMetadata(node.id, { width: event.target.value })} />
              <Input size="small" value={String(meta.height || '')} placeholder="高度" onChange={(event) => onUpdateMetadata(node.id, { height: event.target.value })} />
            </div>
          ) : transformOperation === 'enhance' ? (
            <div style={{ display: 'flex', gap: 8 }} data-canvas-no-drag>
              <Input size="small" value={String(meta.brightness || '1')} placeholder="亮度 0.2 - 2" onChange={(event) => onUpdateMetadata(node.id, { brightness: event.target.value })} />
              <Input size="small" value={String(meta.contrast || '1')} placeholder="对比度 0.2 - 2" onChange={(event) => onUpdateMetadata(node.id, { contrast: event.target.value })} />
            </div>
          ) : null}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }} data-canvas-no-drag>
            <Tooltip title="把处理结果存入素材库">
              <Button
                size="small"
                icon={<FolderOpenOutlined />}
                disabled={!imageUrl || Boolean((meta.output as Record<string, unknown> | undefined)?.assetId || meta.assetId)}
                onClick={() => onSaveImageTransformAsset(node)}
              >
                存素材
              </Button>
            </Tooltip>
            <Button size="small" style={nodeSecondaryActionButtonStyle} onClick={() => onOpenNode(node)}>高级</Button>
            <span style={{ flex: 1 }} />
            <Tooltip title="处理图片">
              <Button
                type="primary"
                shape="circle"
                icon={<ThunderboltOutlined />}
                disabled={!transformSourceInput?.url}
                onClick={() => { void onRunNode(node) }}
                style={{ width: 34, height: 34, boxShadow: '0 6px 16px -6px rgba(34,211,238,.55)' }}
              />
            </Tooltip>
          </div>
        </Space>
      ) : node.type === 'text' || node.type === 'content' || node.type === 'note' ? (
        /* 文本节点面板：参考项目 PromptPanel 形态——参考内容（引用图）+ 大输入 + 反推/生图 */
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#f5f5f4' }}>参考内容</div>
          <CanvasImageReferenceBar
            node={node}
            nodes={document.nodes}
            inputs={activeInputs}
            onUpdateMetadata={onUpdateMetadata}
            onRemoveInput={(input) => onRemoveInput(input)}
            onUploadReference={() => onUploadMedia(node.id, 'reference')}
          />
          <Input.TextArea
            value={String(meta.content || '')}
            autoSize={{ minRows: 5, maxRows: 12 }}
            onChange={(event) => onUpdateMetadata(node.id, { content: event.target.value })}
            placeholder="写下问题或用途说明；点运行按所选模式执行"
            style={{
              background: 'transparent',
              border: 'none',
              boxShadow: 'none',
              resize: 'none',
              padding: '4px 2px',
              fontSize: 13,
              lineHeight: 1.65,
              minHeight: 112,
              color: '#f5f5f4',
            }}
            variant="borderless"
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }} data-canvas-no-drag>
            <Tooltip title="选运行模式：不反推=普通问答；复现整图/借画风/借构图=按 skill 反推提示词写回正文">
              <Dropdown
                menu={{
                  items: [
                    { key: 'none', label: '不反推（普通问答）' },
                    { key: 'whole', label: '复现整图' },
                    { key: 'style', label: '借画风' },
                    { key: 'layout', label: '借构图' },
                  ],
                  selectable: true,
                  selectedKeys: [runMode],
                  /* 点选只记模式，不触发请求；真正执行在点「运行」（2026-11-27 用户定案） */
                  onClick: ({ key }) => {
                    const nextMode = key as TextRunMode
                    setRunMode(nextMode)
                    localStorage.setItem(REVERSE_PROMPT_MODE_KEY, nextMode)
                  },
                }}
              >
                <Button size="small" icon={<PictureOutlined />}>
                  {runMode === 'none' ? '不反推' : runMode === 'style' ? '借画风' : runMode === 'layout' ? '借构图' : '复现整图'}
                  <DownOutlined style={{ fontSize: 10, marginInlineStart: 4 }} />
                </Button>
              </Dropdown>
            </Tooltip>
            {/* 文本节点不挂 Prompt 库（2026-11-27 用户要求去掉）：正文就一段文本，
                挑提示词改正文并不比直接写省事，入口只留图片节点上的那个 */}
            {/* 文本节点就是生成节点：选模型后可运行，上游文本会拼进正文一起发送 */}
            <Select
              allowClear
              size="small"
              placeholder="文本模型"
              value={meta.connectorId as string | undefined}
              style={{ minWidth: 132 }}
              onChange={(value, option) => {
                const selected = option as { label?: string }
                onUpdateMetadata(node.id, { connectorId: value || '', connectorName: selected?.label || '' })
              }}
              options={llmConnectorOptions}
            />
            <span style={{ flex: 1 }} />
            <Tooltip title={runMode === 'none' ? '运行：普通问答（带图）' : `运行：按「${runMode === 'style' ? '借画风' : runMode === 'layout' ? '借构图' : '复现整图'}」反推并写回正文`}>
              <Button
                type="primary"
                shape="circle"
                icon={<ThunderboltOutlined />}
                loading={reversingPrompt}
                onClick={() => {
                  if (runMode === 'none') { void onRunNode(node, runMode); return }
                  setReversingPrompt(true)
                  void Promise.resolve(onRunNode(node, runMode)).finally(() => setReversingPrompt(false))
                }}
                style={{ width: 34, height: 34, boxShadow: '0 6px 16px -6px rgba(34,211,238,.55)' }}
              />
            </Tooltip>
            <Button size="small" style={nodeSecondaryActionButtonStyle} onClick={() => onOpenNode(node)}>高级</Button>
          </div>
          <NodeOutputInline node={node} />
        </Space>
      ) : (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          {variableStrip}
          <NodeOutputInline node={node} />
          <div style={nodeActionRowStyle}>
            {/* prompt / llm 均已迁成 text，这里只可能出现在迁移前的旧文档里；
                Prompt 库入口一并去掉，避免又冒出一个「没用的 prompt 按钮」 */}
            <Button size="small" style={nodeSecondaryActionButtonStyle} onClick={() => onOpenNode(node)}>高级</Button>
          </div>
        </Space>
      )}
    </div>
  ) : null
  return (
    <>
    <div
      /* 卡壳视觉翻译自参考项目 canvas-oss（24px 大圆角 + 2px 边 + 品牌色选中环），
         见 components/canvas/canvas-skin.css；有图节点常态透明直出。 */
      className={`yl-cnode${selected ? ' yl-cnode-sel' : ''}${cardImageUrl ? ' yl-cnode-img' : ''}`}
      style={{
        minWidth: 0,
        minHeight: node.height,
        boxSizing: 'border-box',
        padding: cardImageUrl ? 0 : 12,
        color: '#f2eee6',
        overflow: 'visible',
      }}
    >
      {/* 悬浮标题（参考项目卡上方 -28px，hover/选中显现）+ 统一边缘端口轨 */}
      <div className="yl-nodetitle" data-canvas-no-drag>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {/* 纯 hex 长 ID 的 title（历史链路产物）显示为类型名，别把 ID 糊用户脸上 */}
          {/^[0-9a-f]{16,}$/i.test(node.title) ? nodeLabel(node.type) : node.title}
        </span>
        {/* 标题本身就是类型名（新建节点默认标题）时不再重复显示一遍 */}
        {(/^[0-9a-f]{16,}$/i.test(node.title) ? nodeLabel(node.type) : node.title) === nodeLabel(node.type) ? null : (
          <span className="yl-nodetitle-kind">{nodeLabel(node.type)}</span>
        )}
      </div>
      {selected ? (
        /* 上方只留「节点级」操作；上传/编辑器/处理/Prompt 库/模型/尺寸/张数/生成统一收进下方 composer，
           避免同一动作在上下两条工具条里各出现一次（2026-11-26 用户反馈） */
        <div className="yl-nodetools" data-canvas-no-drag>
          <button type="button" title="完整参数（编辑）" onClick={() => onOpenNode(node)}>
            <CanvasToolbarInfoIcon />
          </button>
          <button type="button" className="yl-danger" title="删除（Delete）" onClick={() => onDelete(node)}>
            <DeleteOutlined />
          </button>
          {isMediaNode ? (
            <button
              type="button"
              title={node.type === 'video' ? '上传视频或首帧图片' : '上传音频'}
              onClick={() => onUploadMedia(node.id, node.type as 'video' | 'audio')}
            >
              <UploadOutlined />
            </button>
          ) : null}
          {imageUrl && (isImageNode || isTransformNode) ? (
            <button type="button" title="存进素材库" onClick={() => isTransformNode ? onSaveImageTransformAsset(node) : onSaveAsset(node)}>
              <SaveOutlined />
            </button>
          ) : null}
          {isImageNode && imageUrl ? (
            <button type="button" title="下载图片" onClick={() => onDownloadImage(node)}>
              <DownloadOutlined />
            </button>
          ) : null}
          {/* 复制一份：参考项目「输出」组里的「复制一张」。只复制节点，不复制连线。
              有图才给：空图片节点复制出来还是个空壳，纯噪音。 */}
          {isImageNode && imageUrl ? (
            <button type="button" title="复制一份（不复制连线）" onClick={() => onDuplicate(node)}>
              <CopyOutlined />
            </button>
          ) : null}
          {/* 锁定：锁住内容不被整组重跑覆盖（分镜流用；单张图锁了手动点运行也会先提示解锁） */}
          {isImageNode ? (
            <button
              type="button"
              title={locked ? '解锁（整组重跑会包含这一镜）' : '锁定（整组重跑会跳过这一镜）'}
              onClick={() => onToggleLock(node)}
            >
              {locked ? <LockOutlined /> : <UnlockOutlined />}
            </button>
          ) : null}
          {/* 编辑弹窗族：裁剪 / 蒙版（第一刀）+ 切分 / 放大 / 多角度（第二刀）+ 调整（第三刀）。
              只在图片节点有图时出现，不放假按钮 */}
          {isImageNode && imageUrl ? (
            <>
              <button type="button" title="裁剪" onClick={() => onOpenImageEdit(node, 'crop')}>
                <ScissorOutlined />
              </button>
              <button type="button" title="蒙版编辑" onClick={() => onOpenImageEdit(node, 'mask')}>
                <HighlightOutlined />
              </button>
              <button type="button" title="切分（按行列切成多个子节点）" onClick={() => onOpenImageEdit(node, 'split')}>
                <AppstoreOutlined />
              </button>
              <button type="button" title="放大（本地插值，不调用模型）" onClick={() => onOpenImageEdit(node, 'upscale')}>
                <ExpandOutlined />
              </button>
              <button type="button" title="多角度（建节点，点运行才生成）" onClick={() => onOpenImageEdit(node, 'angle')}>
                <CameraOutlined />
              </button>
              <button type="button" title="调整（旋转 / 翻转 / 滤镜 / 改尺寸，本地免费）" onClick={() => onOpenImageEdit(node, 'adjust')}>
                <SlidersOutlined />
              </button>
            </>
          ) : null}
          {(node.type === 'text' || node.type === 'content' || node.type === 'note') && String(meta.content || '').trim() ? (
            <button type="button" title="AI 拆镜（把这段剧本拆成分镜节点）" onClick={() => onAiSplit(node)}>
              <CanvasAiSplitIcon />
            </button>
          ) : null}
          {cardImageUrl ? (
            <button type="button" title="查看大图" onClick={openImagePreview}>
              <ZoomInOutlined />
            </button>
          ) : null}
          <button type="button" title="关闭（点空白 / Esc 同效）" onClick={() => onClose(node)}>
            <CloseOutlined />
          </button>
        </div>
      ) : null}
      {/* 锁定标记（任务 26）：常显在左上角。放标题行不行——标题是 hover 才显现的，
          锁了看不见等于没锁。纯展示层，pointer-events:none，不吞拖拽与点选。 */}
      {locked ? (
        <div className="yl-lock-badge" title="已锁定：整组重跑会跳过这张">
          <LockOutlined />
          <span>已锁定</span>
        </div>
      ) : null}
      <CanvasEdgePortsRail node={node} document={document} inputs={inputs} connectionDrag={connectionDrag} />
      {isImageNode || isTransformNode ? (
        /* 图片节点与图片处理节点共用新卡风：纯图直出 + 选中浮层 composer（画风一致） */
        <div style={{ display: 'grid', minHeight: node.height, height: node.height, position: 'relative' }}>
          {cardImageUrl ? (
            <div style={{ position: 'relative', height: node.height }}>
              {/* 纯图直出（参考项目同款）：badge/按钮组/prompt 叠层全部移除，
                  功能收敛到工具条与下方 composer；左上放大镜 hover 查看大图。
                  图片绝对定位铺满卡面——否则 img 渲染高与卡高不齐，图下方露空带（用户 2026-11-26 红框反馈） */}
              <img
                src={cardImageUrl}
                alt={node.title}
                draggable={false}
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', display: 'block', borderRadius: 22, opacity: isTransformNode && !imageUrl ? 0.62 : 1 }}
              />
              {/* 镜头卡角标不放在这里：空卡（还没生成）也要能看到序号与景别，
                  所以挂在图片/空态各自的可视容器里，见 CanvasShotBadges。 */}
              <CanvasShotBadges shot={shotBadge} />
              <button
                type="button"
                className="yl-img-zoom"
                data-canvas-no-drag
                title="查看大图"
                onClick={openImagePreview}
              >
                <ZoomInOutlined />
              </button>
              {/* 参考项目同款 Modal 负责关闭链路；工具条补回旧图片预览的缩放/旋转/翻转/下载。
                  只改显示 transform，不改持久化素材；openImagePreview 每次打开都重置。 */}
              <Modal
                title={
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
                    <span style={{ flex: '0 0 auto', marginRight: 4 }}>查看大图</span>
                    <span style={{ width: 1, height: 16, background: 'currentColor', opacity: 0.18, marginRight: 4 }} />
                    <Button
                      type="text"
                      size="small"
                      title="缩小"
                      icon={<ZoomOutOutlined />}
                      onClick={() => setPreviewScale((value) => Math.max(0.25, Number((value - 0.1).toFixed(2))))}
                    />
                    <span style={{ fontSize: 12, opacity: 0.7, minWidth: 38, textAlign: 'center' }}>
                      {Math.round(previewScale * 100)}%
                    </span>
                    <Button
                      type="text"
                      size="small"
                      title="放大"
                      icon={<ZoomInOutlined />}
                      onClick={() => setPreviewScale((value) => Math.min(3, Number((value + 0.1).toFixed(2))))}
                    />
                    <Button
                      type="text"
                      size="small"
                      title="向左旋转"
                      icon={<RotateLeftOutlined />}
                      onClick={() => setPreviewRotate((value) => (value + 270) % 360)}
                    />
                    <Button
                      type="text"
                      size="small"
                      title="向右旋转"
                      icon={<RotateRightOutlined />}
                      onClick={() => setPreviewRotate((value) => (value + 90) % 360)}
                    />
                    <Button
                      type="text"
                      size="small"
                      title="水平翻转"
                      icon={<SwapOutlined />}
                      style={previewFlipX ? { color: '#22d3ee' } : undefined}
                      onClick={() => setPreviewFlipX((value) => !value)}
                    />
                    <Button
                      type="text"
                      size="small"
                      title="重置"
                      icon={<ReloadOutlined />}
                      onClick={() => {
                        setPreviewScale(1)
                        setPreviewRotate(0)
                        setPreviewFlipX(false)
                      }}
                    />
                    <Button
                      type="text"
                      size="small"
                      title="下载原图"
                      icon={<DownloadOutlined />}
                      onClick={() => onDownloadImage(node)}
                    />
                  </div>
                }
                open={previewOpen && Boolean(cardImageUrl)}
                centered
                footer={null}
                width="auto"
                onCancel={() => setPreviewOpen(false)}
                styles={{
                  body: {
                    padding: 0,
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    maxHeight: '80vh',
                    overflow: 'auto',
                  },
                }}
              >
                <img
                  src={cardImageUrl}
                  alt={node.title}
                  draggable={false}
                  style={{
                    maxWidth: '100%',
                    maxHeight: '80vh',
                    objectFit: 'contain',
                    display: 'block',
                    transform: `rotate(${previewRotate}deg) scale(${previewScale}) scaleX(${previewFlipX ? -1 : 1})`,
                    transition: 'transform 140ms ease',
                  }}
                />
              </Modal>
            </div>
          ) : (
            <div style={{ position: 'relative', minHeight: node.height, display: 'grid' }}>
              {/* 空图片卡占位：翻译参考项目（居中图标 + 小字），按钮收进选中配置面板。
                  🔴 占位层不能带 data-canvas-no-drag——它会吃掉整张卡的点击（2026-11-25 用户实测） */}
              <div className="yl-img-empty">
                <PictureOutlined />
                <span>{isTransformNode ? '等待输入图片' : shotBadge ? '镜头卡' : '设置图片素材'}</span>
                <span style={{ fontSize: 11, opacity: .7 }}>
                  {isTransformNode
                    ? '连接图片到输入端，选中后在下方选处理动作'
                    : shotBadge
                      ? '选中后点运行，按分镜描述生成这一镜'
                      : '上传、从素材库插入或先写提示词生图'}
                </span>
              </div>
              <CanvasShotBadges shot={shotBadge} />
            </div>
          )}
          {/* 生成中动画：翻译参考项目 LoadingContent（有图/无图都覆盖），status 恢复后消失。
              🔴 不要加 data-canvas-no-drag：铺满整卡会被 Surface 白名单判定为交互元素，
              吞掉整张卡的拖拽（2026-11-26 用户实测「生成中卡片拖不动」，同 11-25 占位层坑） */}
          {String(meta.status || '') === 'running' ? (
            <div className="yl-node-loading">
              <span className="yl-node-loading-ring" />
              <span>{isTransformNode ? '处理中…' : '生成中…'}</span>
            </div>
          ) : null}
        </div>
      ) : isGenerationNode ? (
        /* 卡本体轻状态：翻译参考 Config 卡（composer 在选中浮层里，见 configPanel）。
           没有结果时用与图片卡同款空态占位，别留一个纯黑大框。 */
        <div style={{ display: 'grid', gap: 8, minHeight: node.height, gridTemplateRows: 'auto 1fr' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, minWidth: 0 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: '#f5f5f4', flex: '0 0 auto' }}>
              {node.type === 'image_batch' ? '逐图批处理' : '生图'}
            </span>
            <span style={{ fontSize: 11, color: 'rgba(245,245,244,.55)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {String(meta.mode || '').includes('image') ? '图生图' : '文生图'} · {String(meta.modelLabel || meta.model || '模型待选')}
            </span>
          </div>
          {generationImages.length ? (
            <GenerationResultRail node={node} />
          ) : (
            /* 🔴 空态层同样不能带 data-canvas-no-drag，会吞掉整卡拖拽 */
            <div className="yl-img-empty" style={{ minHeight: 0, alignSelf: 'stretch' }}>
              <PictureOutlined />
              <span>{node.type === 'image_batch' ? '等待逐项图片' : '等待生成'}</span>
              <span style={{ fontSize: 11, opacity: .7 }}>
                {node.type === 'image_batch' ? '连好图片与提示词，选中后在下方批量生成' : '选中节点后，在下方写提示词并生成'}
              </span>
            </div>
          )}
        </div>
      ) : node.type === 'media_picker' ? (
        <MediaPickerCard
          node={node}
          inputs={activeInputs}
          onUpdateMetadata={onUpdateMetadata}
          onMaterialize={onMaterializeMediaSelection}
          onImportToAssetHub={onImportMediaSelection}
        />
      ) : isMediaNode ? (
        <div style={{ position: 'relative', display: 'grid', minHeight: node.height, height: node.height, gridTemplateRows: 'minmax(0, 1fr)' }}>
          {mediaUrl ? (
            /* 按真实 mediaKind 选播放器：视频节点也能收首帧图，图片塞进 <video> 会黑屏。 */
            assetKind === 'audio' ? (
              <div
                className="yl-cnode-panel"
                style={{ display: 'flex', alignItems: 'center', gap: 10, height: '100%' }}
                data-canvas-media-surface
              >
                <SoundOutlined style={{ fontSize: 24, color: 'var(--yl-node-muted, #78716c)', flex: '0 0 auto' }} />
                <audio src={mediaUrl} controls style={{ flex: 1, minWidth: 0 }} />
              </div>
            ) : assetKind === 'image' ? (
              <div className="yl-cnode-media" data-canvas-media-surface>
                <img src={mediaUrl} alt={node.title} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              </div>
            ) : (
              <div className="yl-cnode-media" data-canvas-media-surface>
                <video src={mediaUrl} controls playsInline preload="metadata" />
              </div>
            )
          ) : (
            <div className="yl-img-empty">
              {node.type === 'video' ? <VideoCameraOutlined /> : <SoundOutlined />}
              <span>{node.type === 'video' ? '空视频节点' : '空音频节点'}</span>
            </div>
          )}
          {/* 与图片卡同款生成中覆盖层；不加 data-canvas-no-drag，避免吞掉整卡拖拽 */}
          {String(meta.status || '') === 'running' ? (
            <div className="yl-node-loading">
              <span className="yl-node-loading-ring" />
              <span>生成中…</span>
            </div>
          ) : null}
        </div>
      ) : isVideoAsset ? (
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{
            height: Math.max(92, Math.min(150, node.height - 86)),
            borderRadius: 6,
            overflow: 'hidden',
            background: 'var(--bgElevated)',
            display: 'grid',
            placeItems: 'center',
          }}>
            {assetPreviewUrl ? (
              <img
                src={assetPreviewUrl}
                alt={node.title}
                draggable={false}
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <VideoCameraOutlined style={{ fontSize: 30, color: 'var(--textSecondary)' }} />
            )}
          </div>
          <Text type="secondary" style={{ fontSize: 12 }} ellipsis={{ tooltip: String(meta.assetId || '') }}>
            {String(meta.assetId || meta.assetTitle || '')}
          </Text>
        </div>
      ) : (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          {node.type === 'text' || node.type === 'content' || node.type === 'note' ? (
            /* 文本卡：翻译参考项目 TextContent——非编辑态是纯文本 div（点击可选中/拖拽），
               双击就地进编辑（textarea），blur/Esc 退出。等宽字体 14px/1.65。 */
            editingText ? (
              <Input.TextArea
                autoFocus
                value={String(meta.content || '')}
                autoSize={{ minRows: 3, maxRows: 14 }}
                onChange={(event) => onUpdateMetadata(node.id, { content: event.target.value })}
                onBlur={() => setEditingText(false)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setEditingText(false)
                }}
                data-canvas-no-drag
                style={{
                  background: 'transparent',
                  border: 'none',
                  padding: '2px 4px',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                  fontSize: Number(meta.fontSize) || 14,
                  lineHeight: 1.65,
                  color: '#f5f5f4',
                  resize: 'none',
                  boxShadow: 'none',
                }}
                variant="borderless"
              />
            ) : (
              <div
                className="yl-text-content"
                onDoubleClick={(event) => {
                  event.stopPropagation()
                  setEditingText(true)
                }}
                style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: Number(meta.fontSize) || 14 }}
              >
                {String(meta.content || '') || <span style={{ color: 'rgba(245,245,244,.38)' }}>双击写点什么…</span>}
              </div>
            )
          ) : null}
          {node.type === 'prompt' || node.type === 'llm' ? (
            <div data-canvas-no-drag style={inlineNodeEditorShellStyle}>
              <Input.TextArea
                value={String(meta.prompt || '')}
                autoSize={{ minRows: 3, maxRows: 10 }}
                onChange={(event) => onUpdateMetadata(node.id, { prompt: event.target.value })}
                placeholder="直接在节点里写 Prompt"
                style={inlineNodeTextAreaStyle}
              />
            </div>
          ) : null}
          {node.type === 'prompt' || node.type === 'llm' ? (
            <div data-canvas-no-drag style={inlineNodeControlGridStyle}>
              <Select
                allowClear
                size="small"
                placeholder="文本模型"
                value={meta.connectorId as string | undefined}
                style={{ minWidth: 128 }}
                onChange={(value, option) => {
                  const selected = option as { label?: string }
                  onUpdateMetadata(node.id, { connectorId: value || '', connectorName: selected?.label || '' })
                }}
                options={llmConnectorOptions}
              />
              <Button size="small" type="primary" icon={<ThunderboltOutlined />} style={nodePrimaryActionButtonStyle} onClick={() => onRunNode(node)}>运行</Button>
            </div>
          ) : null}
          {node.type === 'platform_search' ? (
            <div className="yl-cnode-panel" data-canvas-no-drag>
              <div style={inlineSearchEditorStyle}>
                <Select
                  size="small"
                  value={String(meta.platform || 'bili')}
                  style={{ width: '100%' }}
                  onChange={(value) => onUpdateMetadata(node.id, { platform: value })}
                  options={platformOptions}
                />
                <Input
                  size="small"
                  value={String(meta.searchKeyword || '')}
                  onChange={(event) => onUpdateMetadata(node.id, { searchKeyword: event.target.value })}
                  placeholder="搜索关键词"
                  style={inlineNodeInputStyle}
                />
                <Button size="small" type="primary" icon={<SearchOutlined />} style={nodePrimaryActionButtonStyle} onClick={() => onRunNode(node)}>搜索</Button>
              </div>
            </div>
          ) : null}
          {node.type !== 'text' && node.type !== 'content' && node.type !== 'note' && node.type !== 'prompt' && node.type !== 'llm' && node.type !== 'platform_search' ? (
            <Text type="secondary" style={{ fontSize: 12 }} ellipsis={{ tooltip: nodeSummary(node) }}>
              {nodeSummary(node)}
            </Text>
          ) : null}
        </Space>
      )}
    </div>
    {configPanel}
    </>
  )
}

function MediaPickerCard({
  node,
  inputs,
  onUpdateMetadata,
  onMaterialize,
  onImportToAssetHub,
}: {
  node: CanvasNode
  inputs: CanvasResourceInput[]
  onUpdateMetadata: (nodeId: string, metadataPatch: Record<string, unknown>) => void
  onMaterialize: (node: CanvasNode) => void
  onImportToAssetHub: (node: CanvasNode) => Promise<boolean>
}) {
  const [importing, setImporting] = useState(false)
  const items = inputs.map((input, index) => ({ input, key: mediaPickerItemKey(input, index) }))
  const legacySelectedKey = String(node.metadata?.selectedMediaKey || '')
  const persistedKeys = Array.isArray(node.metadata?.selectedMediaKeys)
    ? node.metadata?.selectedMediaKeys.map((key) => String(key))
    : legacySelectedKey ? [legacySelectedKey] : []
  const selectedKeys = Array.from(new Set(persistedKeys.filter((key) => items.some((item) => item.key === key))))
  const selectedItems = items.filter((item) => selectedKeys.includes(item.key))
  const selected = selectedItems[0] || items.find((item) => item.key === legacySelectedKey) || items[0]
  const selectedOutput = selected ? mediaPickerOutput(selected.input) : null
  const selectedImageCount = selectedItems.filter((item) => mediaPickerOutput(item.input).selection.kind === 'image').length
  const applySelection = (keys: string[] | string) => {
    const requestedKeys = Array.isArray(keys) ? keys : [keys]
    const nextKeys = Array.from(new Set(requestedKeys.filter((key) => items.some((item) => item.key === key))))
    const nextItems = items.filter((item) => nextKeys.includes(item.key))
    const primary = nextItems[0]
    const primaryOutput = primary ? mediaPickerOutput(primary.input) : null
    const selectedImageCollection = nextItems.flatMap((item) => {
      const selection = mediaPickerOutput(item.input).image
      return selection ? [selection] : []
    })
    const output = primaryOutput ? { ...primaryOutput, images: selectedImageCollection } : { images: selectedImageCollection }
    onUpdateMetadata(node.id, {
      selectedMediaKey: primary?.key || '',
      selectedMediaKeys: nextKeys,
      selectedMediaSelections: nextItems.map((item) => mediaPickerOutput(item.input).selection),
      status: primary ? 'success' : 'ready',
      output,
      error: '',
      lastRunAt: nowIso(),
    })
  }
  /* 翻译参考项目形态：标题+小字 → 选择控制行 → 选中预览 → 操作行；
     去掉大 Header / 契约行 / SELECT·SELECTED 英文标签行 */
  return (
    <div className="yl-cnode-body" data-canvas-media-picker={node.id}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, minWidth: 0 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--yl-node-text, #f5f5f4)', flex: '0 0 auto' }}>选择参考图</span>
        <span className="yl-cnode-subtle">
          {items.length ? '可选一项或多项，图片集直连生图参考' : '连接搜索结果后在此挑选'}
        </span>
      </div>
      {items.length ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }} data-canvas-no-drag>
            <Select
              size="small"
              mode="multiple"
              maxTagCount={1}
              maxTagPlaceholder={(omitted) => `+${omitted.length}`}
              value={selectedKeys}
              style={{ minWidth: 0, flex: 1 }}
              onChange={(keys) => applySelection(keys as string[])}
              options={items.map(({ input, key }) => ({
                value: key,
                label: `${input.type === 'image' ? '图片' : String((input.value as any)?.kind || '素材')} · ${input.title}`,
              }))}
            />
            {selectedKeys.length > 1 ? (
              <span style={{ fontSize: 11, color: 'rgba(245,245,244,.6)', flex: '0 0 auto' }}>{selectedKeys.length} 已选</span>
            ) : null}
            {selectedImageCount ? (
              <span style={{ fontSize: 11, color: '#67e8f9', flex: '0 0 auto' }}>{selectedImageCount} 张参考图</span>
            ) : null}
          </div>
          {selectedOutput?.selection ? (
            <div style={{ ...mediaPickerPreviewStyle, alignItems: 'center' }} data-canvas-no-drag>
              {selectedOutput.selection.kind === 'image' && selectedOutput.selection.url ? (
                <img src={selectedOutput.selection.url} alt={selectedOutput.selection.title} style={mediaPickerImageStyle} />
              ) : (
                <span style={mediaPickerKindStyle}>{selectedOutput.selection.kind === 'video' ? 'VIDEO' : 'ARTICLE'}</span>
              )}
              <div style={mediaPickerMetaStyle}>
                <span style={mediaPickerTitleStyle}>{selectedOutput.selection.title}</span>
                <span style={mediaPickerUrlStyle}>{selectedOutput.selection.url || selectedOutput.selection.text}</span>
              </div>
              <Button size="small" onClick={() => onMaterialize(node)}>放入画布</Button>
              <Button
                size="small"
                type="primary"
                loading={importing}
                onClick={async () => {
                  setImporting(true)
                  try {
                    await onImportToAssetHub(node)
                  } finally {
                    setImporting(false)
                  }
                }}
              >
                入素材库
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <span className="yl-cnode-subtle">把搜索节点的图片、视频或图文端口拖到左侧输入。</span>
      )}
      <NodeOutputInline node={node} />
    </div>
  )
}
function InlineImageBackendPicker({
  meta,
  backends,
  capability,
  onSelect,
}: {
  meta: Record<string, unknown>
  backends: ConnectorOption[]
  capability: 'text_to_image' | 'image_to_image'
  onSelect: (value: unknown, option: unknown) => void
}) {
  const [open, setOpen] = useState(false)
  const options = imageBackendSelectOptions(backends, capability)
  const selectedValue = imageBackendSelectValue(meta, backends, capability)
  const selected = options.find((option) => option.value === selectedValue)
  const label = selected?.label || selectedValue || '生图模型'

  return (
    <div
      data-canvas-no-drag
      data-canvas-image-backend-picker
      style={imageBackendPickerStyle}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        style={imageBackendPickerButtonStyle}
        onClick={(event) => {
          event.stopPropagation()
          setOpen((value) => !value)
        }}
      >
        <span style={imageBackendPickerLabelStyle}>{label}</span>
        <span style={imageBackendPickerChevronStyle}>{open ? '▲' : '▼'}</span>
      </button>
      {open ? (
        <div style={imageBackendPickerMenuStyle}>
          {options.length ? options.map((option) => (
            <button
              key={option.value}
              type="button"
              style={{
                ...imageBackendPickerOptionStyle,
                ...(option.value === selectedValue ? imageBackendPickerOptionActiveStyle : null),
              }}
              onClick={(event) => {
                event.stopPropagation()
                onSelect(option.value, option)
                setOpen(false)
              }}
            >
              <span>{option.label}</span>
              {option.model ? <span style={imageBackendPickerModelStyle}>{option.model}</span> : null}
            </button>
          )) : (
            <span style={imageBackendPickerEmptyStyle}>没有可用模型</span>
          )}
        </div>
      ) : null}
    </div>
  )
}

function imageSizeOptionsFor(
  meta: Record<string, unknown>,
  backends: ConnectorOption[],
  capability?: 'text_to_image' | 'image_to_image',
) {
  const candidates = imageBackendSelectOptions(backends, capability)
  /* 没显式选模型时，模型下拉显示的是第一个候选（见 imageModelValue），尺寸也必须按同一个算，
     否则会出现「下拉显示模型 A、尺寸却还是默认 1024」的错位。 */
  const value = imageBackendSelectValue(meta, backends, capability) || candidates[0]?.value
  const option = candidates.find((item) => item.value === value)
  /* 能力过滤会让已选模型暂时不在候选里（例如刚接上参考图），此时按 backend 名兜底，
     别把尺寸一口气退回默认列表。 */
  const fallbackBackend = backends.find((item) => item.name === resolveImageBackendName(meta, backends))
  if (option) {
    return buildImageSizeOptions({ supported_sizes: option.supportedSizes, supported_aspect_ratios: option.supportedAspectRatios })
  }
  return buildImageSizeOptions(fallbackBackend
    ? { supported_sizes: fallbackBackend.supported_sizes, supported_aspect_ratios: fallbackBackend.supported_aspect_ratios }
    : undefined)
}

/* 尺寸下拉跟当前生图模型声明的能力走（与 AI 生图工作台同一口径）。
   模型切换后当前尺寸若不受支持，自动落到该模型的默认/首个尺寸。 */
function CanvasImageSizePicker({
  node,
  meta,
  backends,
  capability,
  onUpdateMetadata,
}: {
  node: CanvasNode
  meta: Record<string, unknown>
  backends: ConnectorOption[]
  capability?: 'text_to_image' | 'image_to_image'
  onUpdateMetadata: (nodeId: string, metadataPatch: Record<string, unknown>) => void
}) {
  const options = imageSizeOptionsFor(meta, backends, capability)
  const current = String(meta.size || '')
  const value = options.some((option) => option.value === current) ? current : options[0]?.value

  useEffect(() => {
    if (value && value !== current) onUpdateMetadata(node.id, { size: value })
    // 只在「当前值不在模型支持列表里」时纠正一次，避免循环
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, current, node.id])

  return (
    <Select
      className="yl-image-size-picker"
      size="small"
      value={value}
      style={{ width: 128 }}
      popupMatchSelectWidth={false}
      onChange={(next) => onUpdateMetadata(node.id, { size: next })}
      options={options}
    />
  )
}

function GenerationComposerCard({
  node,
  inputs,
  imageConnectors,
  onRunNode,
  onRunWorkflow,
  onOpenPromptReference,
  onUpdateMetadata,
}: {
  node: CanvasNode
  inputs: CanvasResourceInput[]
  imageConnectors: ConnectorOption[]
  onRunNode: (node: CanvasNode) => void
  onRunWorkflow: (node: CanvasNode) => void
  onOpenPromptReference: (node: CanvasNode) => void
  onUpdateMetadata: (nodeId: string, metadataPatch: Record<string, unknown>) => void
}) {
  const meta = node.metadata || {}
  const isBatch = node.type === 'image_batch'
  const batchPromptMode = String(meta.batchPromptMode || 'fixed')
  const mode = isBatch ? '逐图批处理' : String(meta.mode || '').includes('image') ? '图生图' : '文生图'
  const imageInputCount = inputsForTargetPort(inputs, isBatch ? 'items' : 'reference').filter((input) => input.type === 'image').length
  const textInputCount = inputs.filter((input) => input.type === 'text' || input.type === 'json' || input.type === 'asset').length
  const prompt = String(meta.prompt || '')
  const requiredImageCapability = isBatch || imageInputCount ? 'image_to_image' : 'text_to_image'
  const hasUpstreamInputs = inputs.some((input) => input.nodeId !== node.id)
  const batchReady = isBatch && imageInputCount > 0
  const batchProgress = meta.batchProgress as { completed?: number; total?: number } | undefined
  const promptPlaceholder = !isBatch
    ? '描述要生成的图片内容'
    : batchPromptMode === 'template'
      ? '例：将 {{item.title}} 制作成电影海报，参考 {{item.description}}，第 {{index}} 张。'
      : batchPromptMode === 'indexed'
        ? '逐项模式从“逐项 Prompt[]”输入读取；此处不参与生成。'
        : '例：把每张参考图改成电影级官方海报，保留主体轮廓。'
  const promptGuide = !isBatch
    ? ''
    : batchPromptMode === 'template'
      ? '可写：{{item.title}} 标题、{{item.description}} 描述、{{item.author}} 作者、{{item.url}} 链接、{{item.prompt}} 内置提示词、{{index}} 序号。'
      : batchPromptMode === 'indexed'
        ? '连接多个文本节点到“逐项 Prompt[]”：第 1 条对应第 1 张图，第 2 条对应第 2 张图。'
        : '这一段文字会原样用于每张输入图片。'
  const applyBackendSelection = (value: unknown, option: unknown) => {
    const selected = option as { label?: string; supportedSizes?: string[] } | undefined
    onUpdateMetadata(node.id, imageBackendMetadataPatch(value, selected, imageConnectors))
  }
  /* 翻译参考项目 Config 卡：标题+描述小字 → 无边框大输入区 → 单行控制条 → 圆形运行钮。
     去掉旧表格感（PROMPT/MODEL & SIZE/RUN 英文标签行、契约行、大 Header）。 */
  return (
    <div style={generationComposerStyle} data-canvas-composer={node.id}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, minWidth: 0 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: '#f5f5f4', flex: '0 0 auto' }}>
          {isBatch ? '逐图批处理' : '生图'}
        </span>
        <span style={{ fontSize: 11, color: 'rgba(245,245,244,.55)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {mode} · {textInputCount} 个提示词输入 · {imageInputCount} 张参考图
        </span>
      </div>
      {isBatch ? (
        <span style={{ fontSize: 11, color: 'rgba(245,245,244,.65)' }}>
          {batchReady
            ? `已选择 ${imageInputCount} 张图片${batchProgress?.total ? ` · 已完成 ${batchProgress.completed || 0}/${batchProgress.total}` : ''}`
            : '先运行搜索并在「选择参考图」中确认图片。'}
        </span>
      ) : null}
      <Input.TextArea
        value={prompt}
        autoSize={{ minRows: 3, maxRows: 9 }}
        disabled={isBatch && batchPromptMode === 'indexed'}
        onChange={(event) => onUpdateMetadata(node.id, { prompt: event.target.value })}
        placeholder={promptPlaceholder}
        style={{
          background: 'transparent',
          border: 'none',
          boxShadow: 'none',
          resize: 'none',
          padding: '4px 2px',
          fontSize: 13,
          lineHeight: 1.65,
          color: '#f5f5f4',
        }}
        variant="borderless"
      />
      {promptGuide ? <span style={{ fontSize: 11, color: 'rgba(245,245,244,.6)' }}>{promptGuide}</span> : null}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }} data-canvas-no-drag>
        {isBatch ? (
          <Select
            size="small"
            value={batchPromptMode}
            style={{ minWidth: 118 }}
            onChange={(value) => onUpdateMetadata(node.id, { batchPromptMode: value })}
            options={[
              { value: 'fixed', label: '固定 Prompt', title: '每张图共用上方 Prompt' },
              { value: 'template', label: '模板 Prompt', title: '使用图片项字段渲染 Prompt' },
              { value: 'indexed', label: '逐项 Prompt', title: '按顺序连接 text[] 与图片[]' },
            ]}
          />
        ) : null}
        <InlineImageBackendPicker
          meta={meta}
          backends={imageConnectors}
          capability={requiredImageCapability}
          onSelect={applyBackendSelection}
        />
        <CanvasImageSizePicker
          node={node}
          meta={meta}
          backends={imageConnectors}
          capability={requiredImageCapability}
          onUpdateMetadata={onUpdateMetadata}
        />
        <Tooltip title="从 Prompt 库挑选参考">
          <Button size="small" icon={<FileTextOutlined />} onClick={() => onOpenPromptReference(node)} />
        </Tooltip>
        <span style={{ flex: 1 }} />
        <Tooltip title={isBatch
          ? (batchReady ? `生成 ${imageInputCount} 张` : '运行到媒体选择')
          : (hasUpstreamInputs ? '运行链路' : '开始生成')}
        >
          <Button
            type="primary"
            shape="circle"
            icon={<ThunderboltOutlined />}
            data-canvas-run-generation={node.id}
            onClick={() => isBatch ? (batchReady ? onRunNode(node) : onRunWorkflow(node)) : hasUpstreamInputs ? onRunWorkflow(node) : onRunNode(node)}
            style={{ width: 34, height: 34, boxShadow: '0 6px 16px -6px rgba(34,211,238,.55)' }}
          />
        </Tooltip>
        {hasUpstreamInputs ? (
          <Tooltip title={isBatch && batchReady ? '重新运行搜索和媒体选择，再更新当前图片集' : '只运行当前生图节点，不重跑上游'}>
            <Button
              shape="circle"
              icon={isBatch && batchReady ? <SearchOutlined /> : <PictureOutlined />}
              aria-label="只运行当前生图节点"
              onClick={() => isBatch && batchReady ? onRunWorkflow(node) : onRunNode(node)}
            />
          </Tooltip>
        ) : null}
      </div>
      <NodeOutputInline node={node} />
      <GenerationResultRail node={node} />
    </div>
  )
}

function GenerationResultRail({ node }: { node: CanvasNode }) {
  const output = node.metadata?.output
  const record = output && typeof output === 'object' ? output as Record<string, unknown> : {}
  const images = generationOutputImages(node, record)
  if (!images.length) return null
  const visibleImages = images.slice(0, 4)
  return (
    <div data-canvas-no-drag style={generationResultRailStyle}>
      <div style={generationResultRailHeaderStyle}>
        <span>最近生成</span>
        <span>{images.length} 张</span>
      </div>
      <Image.PreviewGroup>
        <div style={generationResultGridStyle}>
          {visibleImages.map((image, index) => (
            <Image
              key={[node.id, image.url, index].join('-')}
              src={image.url}
              alt={image.title}
              preview={{ mask: '查看' }}
              style={generationResultImageStyle}
              wrapperStyle={generationResultImageWrapStyle}
            />
          ))}
          {images.length > visibleImages.length ? (
            <span style={generationResultOverflowStyle}>+{images.length - visibleImages.length}</span>
          ) : null}
        </div>
      </Image.PreviewGroup>
    </div>
  )
}

function NodeInputPills({ inputs }: { inputs: CanvasResourceInput[] }) {
  const summary = summarizeInputs(inputs)
  const items = [
    summary.textCount ? `文本 ${summary.textCount}` : '',
    summary.imageCount ? `图片 ${summary.imageCount}` : '',
    summary.assetCount ? `素材 ${summary.assetCount}` : '',
    summary.jsonCount ? `结果 ${summary.jsonCount}` : '',
  ].filter(Boolean)
  if (!items.length) return <Text type="secondary" style={{ fontSize: 11 }}>无上游输入</Text>
  return (
    <Space size={4} wrap>
      {items.map((item) => (
        <Tag key={item} style={{ marginInlineEnd: 0, fontSize: 11 }}>{item}</Tag>
      ))}
    </Space>
  )
}

function NodeContractSummary({ node, inputs, compact = false }: { node: CanvasNode; inputs: CanvasResourceInput[]; compact?: boolean }) {
  const declaredInputs = node.inputs || []
  const declaredOutputs = node.outputs || []
  if (!declaredInputs.length && !declaredOutputs.length) return null

  const outputValue = node.metadata?.output
  const hasOutput = outputValue !== undefined && outputValue !== null && outputValue !== ''
  if (compact) {
    const linkedInputs = declaredInputs.reduce((count, port) => count + inputsForTargetPort(inputs, port.id).length, 0)
    const readyOutputs = declaredOutputs.reduce((count, port) => {
      const value = nodeOutputForPort(node, port.id)
      return count + (Array.isArray(value) ? value.length : value !== undefined && value !== null && value !== '' ? 1 : 0)
    }, 0)
    return (
      <div style={nodeContractSummaryCompactStyle} data-canvas-no-drag>
        <span style={nodeContractCompactLabelStyle}>PORT CONTRACT</span>
        <span style={nodeContractCompactMetricStyle}>IN {declaredInputs.length}{linkedInputs ? ` / ${linkedInputs} linked` : ''}</span>
        <span style={nodeContractCompactMetricStyle}>OUT {declaredOutputs.length}{readyOutputs ? ` / ${readyOutputs} ready` : hasOutput ? ' / ready' : ''}</span>
      </div>
    )
  }
  const inputRows = declaredInputs.slice(0, compact ? 3 : 5).map((port) => {
    const linked = inputsForTargetPort(inputs, port.id)
    const kind = String(port.dataType || 'any')
    return {
      id: port.id,
      label: `${port.label}${port.multiple ? '[]' : ''}`,
      kind,
      count: linked.length,
      active: linked.length > 0,
      required: Boolean(port.required),
    }
  })
  const outputRows = declaredOutputs.slice(0, compact ? 3 : 5).map((port) => {
    const kind = String(port.dataType || 'any')
    const portValue = nodeOutputForPort(node, port.id)
    const active = hasOutput && portValue !== undefined && portValue !== null && portValue !== ''
    const count = Array.isArray(portValue) ? portValue.length : active ? 1 : 0
    return {
      id: port.id,
      label: `${port.label}${port.multiple ? '[]' : ''}`,
      kind,
      count,
      active,
      required: false,
    }
  })

  return (
    <div style={compact ? nodeContractSummaryCompactStyle : nodeContractSummaryStyle} data-canvas-no-drag>
      {inputRows.length ? (
        <div style={nodeContractColumnStyle}>
          <span style={nodeContractColumnLabelStyle}>INPUT</span>
          {inputRows.map((row) => <NodeContractBadge key={row.id} row={row} direction="input" />)}
        </div>
      ) : null}
      {outputRows.length ? (
        <div style={nodeContractColumnStyle}>
          <span style={nodeContractColumnLabelStyle}>OUTPUT</span>
          {outputRows.map((row) => <NodeContractBadge key={row.id} row={row} direction="output" />)}
        </div>
      ) : null}
    </div>
  )
}

function NodeContractBadge({
  row,
  direction,
}: {
  row: { label: string; kind: string; count: number; active: boolean; required: boolean }
  direction: 'input' | 'output'
}) {
  const kind = row.kind.replace(/\[\]$/, '')
  const state = row.active ? (direction === 'input' ? `${row.count} linked` : `${row.count} ready`) : row.required ? 'required' : 'idle'
  return (
    <div
      style={{
        ...nodeContractBadgeStyle,
        borderColor: row.active ? dataTypeAccent(kind) : 'rgba(255,255,255,0.1)',
        color: row.active ? '#f2eee6' : 'rgba(242,238,230,0.56)',
      }}
      title={`${row.label} · ${kind} · ${state}`}
    >
      <span style={{ ...nodeContractKindDotStyle, background: dataTypeHandleColor(kind) }} />
      <span style={nodeContractPortLabelStyle}>{row.label}</span>
      <span style={nodeContractTypeLabelStyle}>{kind}</span>
      <span style={nodeContractStateStyle}>{state}</span>
    </div>
  )
}

function NodeOutputInline({ node, elevated = false }: { node: CanvasNode; elevated?: boolean }) {
  const status = String(node.metadata?.status || '')
  const output = node.metadata?.output
  const error = node.metadata?.error
  const running = status === 'running'
  const asyncTaskId = String(node.metadata?.asyncTaskId || '')
  const asyncTaskProgress = Number(node.metadata?.asyncTaskProgress || 0)
  if (!running && !output && !error) return null
  const taskLabel = node.type === 'video' ? '视频任务' : '图片任务'
  const taskTail = node.type === 'video' ? '，完成后会回填到当前节点。' : '，完成后会自动生成图片节点。'
  const text = error
    ? String(error)
    : running && asyncTaskId
      ? `${taskLabel} ${asyncTaskId} 已提交${asyncTaskProgress > 0 ? ` · ${Math.round(asyncTaskProgress)}%` : ''}${taskTail}`
      : running
        ? '节点正在运行，完成后输出会显示在这里。'
        : outputPreview(output)
  const title = error ? '错误' : running && asyncTaskId ? taskLabel : running ? '运行中' : '输出'
  const timeLabel = nodeRunTimeLabel(node)
  return (
    <div
      data-canvas-node-output={node.id}
      data-canvas-no-drag
      style={elevated ? nodeOutputInlineElevatedStyle : nodeOutputInlineStyle}
    >
      <Space style={{ width: '100%', justifyContent: 'space-between' }}>
        <Space size={6}>
          <span style={{
            ...nodeOutputStatusDotStyle,
            background: error ? '#ff7875' : running ? '#f0b95a' : '#5bd56d',
          }} />
          <Text style={nodeOutputTitleStyle}>{title}</Text>
          {timeLabel ? (
            <Text style={nodeOutputTimeStyle}>{timeLabel}</Text>
          ) : null}
        </Space>
        {!running && text ? (
          <Button
            size="small"
            type="text"
            data-canvas-no-drag
            onClick={() => navigator.clipboard.writeText(text)}
            style={nodeOutputCopyButtonStyle}
          >
            复制
          </Button>
        ) : null}
      </Space>
      <pre style={{
        ...nodeOutputTextStyle,
        color: error ? '#ffccc7' : 'rgba(242,238,230,0.84)',
      }}>
        {text}
      </pre>
    </div>
  )
}

function NodeContentSection({
  label,
  children,
  tone = 'neutral',
}: {
  label: string
  children: ReactNode
  tone?: 'neutral' | 'result'
}) {
  return (
    <section style={{ ...nodeContentSectionStyle, ...(tone === 'result' ? nodeContentResultSectionStyle : null) }}>
      <span style={nodeContentSectionLabelStyle}>{label}</span>
      <div style={nodeContentSectionBodyStyle}>{children}</div>
    </section>
  )
}

function NodeVariableStrip({
  node,
  document,
  inputs,
  connectionDrag,
  floating = false,
}: {
  node: CanvasNode
  document?: CanvasDocument
  inputs: CanvasResourceInput[]
  connectionDrag?: CanvasConnectionDragState | null
  floating?: boolean
}) {
  // 端口 anchor 统一由卡壳边缘的 CanvasEdgePortsRail 提供（2026-11-25 表格行 dot 已移除），
  // 本条只负责变量 chips 的状态展示，不再参与连线几何。
  const declaredInputs = node.inputs || []
  const declaredOutputs = node.outputs || []
  const sourceDataType = String(connectionDrag?.sourceDataType || 'any').replace(/\[\]$/, '')
  const portAcceptsDraggedValue = (port: CanvasPort) => {
    if (!connectionDrag || connectionDrag.fromNodeId === node.id) return false
    const targetDataType = String(port.dataType || 'any').replace(/\[\]$/, '')
    return sourceDataType === 'any' || targetDataType === 'any' || sourceDataType === targetDataType
  }
  const inputItems = declaredInputs.map((port) => {
    const linked = inputs.filter((input) => input.targetPortId === port.id)
    const kind = String(port.dataType || 'any') as CanvasResourceInput['type']
    const compatible = portAcceptsDraggedValue(port)
    const hovered = Boolean(
      connectionDrag?.hoveredNodeId === node.id
      && connectionDrag.hoveredPortId === port.id
      && connectionDrag.fromNodeId !== node.id,
    )
    const targeted = Boolean(
      compatible
      && connectionDrag?.targetNodeId === node.id
      && connectionDrag.targetPortId === port.id,
    )
    return {
      key: port.id,
      port,
      label: `${port.label}${port.multiple ? '[]' : ''}`,
      linkedTitles: linked.map((input) => input.title).join(' / '),
      kind,
      active: linked.length > 0,
      linkedCount: linked.length,
      compatible,
      hovered,
      targeted,
    }
  })
  const outputItems = declaredOutputs.map((port) => {
    const kind = String(port.dataType || 'any') as CanvasResourceInput['type']
    const dragging = connectionDrag?.fromNodeId === node.id && connectionDrag.fromPortId === port.id
    const linkedCount = document?.connections.filter((connection) => connection.fromNodeId === node.id && connection.fromPortId === port.id).length || 0
    return {
      key: port.id,
      port,
      label: `${port.label}${port.multiple ? '[]' : ''}`,
      kind,
      active: linkedCount > 0,
      linkedCount,
      dragging,
    }
  })
  if (!inputItems.length && !outputItems.length) return null
  return (
    <div style={floating ? nodeVariableStripFloatingStyle : nodeVariableStripStyle}>
      {inputItems.length ? (
        <div style={nodeVariablePortListStyle}>
          {inputItems.map((item, index) => (
            <div key={item.key} style={nodeVariableRowStyle}>
              <span style={nodeVariableDirectionStyle}>{index === 0 ? 'IN' : ''}</span>
              <div style={nodeVariableChipWrapStyle}>
                <span
                  data-canvas-no-drag
                  style={{
                    ...nodeVariableChipStyle,
                    ...nodeVariableInputChipStyle,
                    borderColor: item.targeted
                      ? dataTypeAccent(item.kind)
                      : item.hovered && !item.compatible
                        ? 'rgba(240,166,106,0.7)'
                      : item.active
                        ? dataTypeAccent(item.kind)
                        : item.compatible
                          ? 'rgba(242,238,230,0.32)'
                          : 'rgba(255,255,255,0.12)',
                    color: item.targeted || item.active ? '#f2eee6' : item.hovered && !item.compatible ? '#f0a66a' : item.compatible ? 'rgba(242,238,230,0.76)' : 'rgba(242,238,230,0.52)',
                    boxShadow: item.targeted
                      ? `inset 3px 0 0 ${dataTypeAccent(item.kind)}, 0 0 0 1px ${dataTypeAccent(item.kind)}`
                      : item.hovered && !item.compatible
                        ? 'inset 3px 0 0 rgba(240,166,106,0.72), 0 0 0 1px rgba(240,166,106,0.32)'
                      : item.active
                        ? `inset 3px 0 0 ${dataTypeAccent(item.kind)}`
                        : item.compatible
                          ? `inset 2px 0 0 rgba(242,238,230,0.32)`
                          : undefined,
                }}
                title={`${item.port.label} (${item.kind})${item.linkedTitles ? ` - ${item.linkedTitles}` : ''}`}
              >
                <span style={nodeVariableChipContentStyle}>
                  <span style={nodeVariableLabelStyle}>{item.label}</span>
                  <span style={{
                    ...nodeVariableMetaStyle,
                    color: item.targeted
                      ? '#78d4c7'
                      : item.hovered && !item.compatible
                        ? '#f0a66a'
                        : item.compatible
                          ? 'rgba(242,238,230,0.78)'
                          : undefined,
                  }}>
                    {item.targeted
                      ? '可接收'
                      : item.hovered && !item.compatible
                        ? '类型不符'
                        : item.active
                          ? `${item.linkedCount} linked`
                          : item.compatible
                            ? '可接收'
                            : item.kind}
                  </span>
                </span>
              </span>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {outputItems.length ? (
        <div style={nodeVariablePortListStyle}>
          {outputItems.map((item, index) => (
            <div key={item.key} style={nodeVariableRowStyle}>
              <span style={{ ...nodeVariableDirectionStyle, ...nodeVariableDirectionOutputStyle }}>{index === 0 ? 'OUT' : ''}</span>
              <div style={nodeVariableChipWrapStyle}>
              <span
                data-canvas-no-drag
                style={{
                  ...nodeVariableChipStyle,
                  ...nodeVariableOutputChipStyle,
                  borderColor: item.dragging || item.active ? dataTypeAccent(item.kind) : 'rgba(255,255,255,0.16)',
                  color: item.dragging || item.active ? '#f2eee6' : 'rgba(242,238,230,0.64)',
                  boxShadow: item.dragging
                    ? `inset -3px 0 0 ${dataTypeAccent(item.kind)}, 0 0 0 1px ${dataTypeAccent(item.kind)}`
                    : item.active
                      ? `inset -3px 0 0 ${dataTypeAccent(item.kind)}`
                      : undefined,
                }}
                title={`拖动输出 ${item.port.label} (${item.kind})`}
              >
                <span style={nodeVariableChipContentStyle}>
                  <span style={nodeVariableLabelStyle}>{item.label}</span>
                  <span style={{
                    ...nodeVariableMetaStyle,
                    color: item.dragging ? '#78d4c7' : undefined,
                  }}>
                    {item.dragging ? '拖拽中' : item.active ? `${item.linkedCount} linked` : item.kind}
                  </span>
                </span>
              </span>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function NodeVariablePanel({
  node,
  document,
  onUpdateMetadata,
  onUpdateConnectionMetadata,
  onUpdateConnection,
}: {
  node: CanvasNode
  document?: CanvasDocument
  onUpdateMetadata?: (nodeId: string, metadataPatch: Record<string, unknown>) => void
  onUpdateConnectionMetadata?: (connectionId: string, metadataPatch: Record<string, unknown>, options?: { history?: boolean }) => void
  onUpdateConnection?: (connectionId: string, patch: Partial<CanvasConnection>, options?: { history?: boolean }) => void
}) {
  const inputs = buildCanvasNodeInputs(node.id, document)
  const selectedInputs = selectedInputsForNode(node, inputs, canvasNodeBasePrompt(node))
  return (
    <div style={nodeVariablePanelStyle}>
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Text strong style={{ fontSize: 12, color: '#f2eee6' }}>输入 / 输出变量</Text>
        <NodeVariableStrip node={node} document={document} inputs={selectedInputs} />
        {inputs.length ? (
          <NodeInputMappingList
            node={node}
            inputs={inputs}
            onUpdateMetadata={onUpdateMetadata}
            onUpdateConnectionMetadata={onUpdateConnectionMetadata}
            onUpdateConnection={onUpdateConnection}
            compact
          />
        ) : (
          <Text style={{ fontSize: 12, color: 'rgba(242,238,230,0.52)' }}>
            暂无实际输入；节点会等待上游连线或手动配置。
          </Text>
        )}
      </Space>
    </div>
  )
}

function WorkflowPlanPanel({ plan, running }: { plan: WorkflowExecutionPlan; running?: boolean }) {
  if (!plan.items.length) return null
  return (
    <div style={workflowPlanPanelStyle}>
      <Space direction="vertical" size={7} style={{ width: '100%' }}>
        <div style={workflowPlanHeaderStyle}>
          <Text strong style={{ fontSize: 12, color: '#f2eee6' }}>执行计划</Text>
          <Tag color={plan.hasCycle ? 'red' : running ? 'processing' : 'default'} style={{ marginInlineEnd: 0 }}>
            {plan.hasCycle ? '循环' : running ? '运行中' : `${plan.items.filter((item) => item.runnable).length} 步`}
          </Tag>
        </div>
        {plan.missingNodeIds.length ? (
          <Text type="danger" style={{ fontSize: 12 }}>缺失节点：{plan.missingNodeIds.join(', ')}</Text>
        ) : null}
        <div style={workflowPlanListStyle}>
          {plan.items.slice(0, 8).map((item, index) => (
            <div key={item.nodeId} style={workflowPlanItemStyle}>
              <span style={workflowPlanIndexStyle}>{index + 1}</span>
              <Tag color={nodeColor(item.type)} style={{ marginInlineEnd: 0 }}>{nodeLabel(item.type)}</Tag>
              <Text style={{ minWidth: 0, color: '#f2eee6', fontSize: 12 }} ellipsis={{ tooltip: item.title }}>
                {item.title}
              </Text>
              {!item.runnable ? <Text style={{ color: 'rgba(242,238,230,0.4)', fontSize: 11 }}>跳过</Text> : null}
            </div>
          ))}
          {plan.items.length > 8 ? (
            <Text style={{ color: 'rgba(242,238,230,0.46)', fontSize: 11 }}>另有 {plan.items.length - 8} 个节点...</Text>
          ) : null}
        </div>
      </Space>
    </div>
  )
}

function WorkflowTracePanel({ trace }: { trace?: WorkflowTrace }) {
  if (!trace?.steps?.length) return null
  const statusColor = trace.status === 'success' ? '#5bd56d' : trace.status === 'error' ? '#ff7875' : '#f0b95a'
  return (
    <div style={workflowTracePanelStyle}>
      <Space direction="vertical" size={7} style={{ width: '100%' }}>
        <div style={workflowPlanHeaderStyle}>
          <Space size={6}>
            <span style={{ ...nodeOutputStatusDotStyle, background: statusColor }} />
            <Text strong style={{ fontSize: 12, color: '#f2eee6' }}>运行记录</Text>
          </Space>
          <Text style={{ fontSize: 11, color: 'rgba(242,238,230,0.48)' }}>
            {trace.status === 'running' ? '\u8fd0\u884c\u4e2d' : trace.status === 'waiting' ? '\u7b49\u5f85\u5f02\u6b65\u7ed3\u679c' : trace.finishedAt ? formatDuration(Math.max(0, parseDateMs(trace.finishedAt) - parseDateMs(trace.startedAt))) : ''}
          </Text>
        </div>
        <div style={workflowTraceListStyle}>
          {trace.steps.slice(0, 8).map((step, index) => {
            const color = step.status === 'success' ? '#5bd56d' : step.status === 'error' ? '#ff7875' : step.status === 'running' || step.status === 'waiting' ? '#f0b95a' : 'rgba(242,238,230,0.28)'
            const detail = step.error || step.outputPreview || inputSummaryLabel(step.inputSummary)
            return (
              <div key={`${trace.id}-${step.nodeId}`} style={workflowTraceItemStyle}>
                <span style={{ ...workflowPlanIndexStyle, background: color, color: step.status === 'success' || step.status === 'error' ? '#171512' : '#f2eee6' }}>{index + 1}</span>
                <div style={{ minWidth: 0, display: 'grid', gap: 2 }}>
                  <Text style={{ minWidth: 0, color: '#f2eee6', fontSize: 12 }} ellipsis={{ tooltip: step.title }}>{step.title}</Text>
                  {detail ? <Text style={{ minWidth: 0, color: step.status === 'error' ? '#ffccc7' : 'rgba(242,238,230,0.48)', fontSize: 11 }} ellipsis={{ tooltip: detail }}>{detail}</Text> : null}
                </div>
                <Text style={{ color: 'rgba(242,238,230,0.48)', fontSize: 11 }}>{workflowTraceStatusLabel(step.status)}{step.durationMs !== undefined ? ` · ${formatDuration(step.durationMs)}` : ''}</Text>
              </div>
            )
          })}
          {trace.steps.length > 8 ? <Text style={{ color: 'rgba(242,238,230,0.46)', fontSize: 11 }}>另有 {trace.steps.length - 8} 个步骤</Text> : null}
        </div>
      </Space>
    </div>
  )
}

function inputSummaryLabel(summary?: ReturnType<typeof summarizeInputs>) {
  if (!summary) return ''
  const items = [
    summary.textCount ? `文本 ${summary.textCount}` : '',
    summary.imageCount ? `图片 ${summary.imageCount}` : '',
    summary.assetCount ? `素材 ${summary.assetCount}` : '',
    summary.jsonCount ? `结果 ${summary.jsonCount}` : '',
  ].filter(Boolean)
  return items.join(' · ')
}

function workflowTraceStatusLabel(status: WorkflowTraceStepStatus) {
  if (status === 'success') return '完成'
  if (status === 'error') return '失败'
  if (status === 'running') return '\u8fd0\u884c\u4e2d'
  if (status === 'waiting') return '\u7b49\u5f85\u7ed3\u679c'
  if (status === 'skipped') return '\u8df3\u8fc7'
  return '等待'
}

function NodeInputInspector({
  node,
  document,
  onUpdateMetadata,
  onUpdateConnectionMetadata,
  onUpdateConnection,
}: {
  node: CanvasNode
  document?: CanvasDocument
  onUpdateMetadata?: (nodeId: string, metadataPatch: Record<string, unknown>) => void
  onUpdateConnectionMetadata?: (connectionId: string, metadataPatch: Record<string, unknown>, options?: { history?: boolean }) => void
  onUpdateConnection?: (connectionId: string, patch: Partial<CanvasConnection>, options?: { history?: boolean }) => void
}) {
  const inputs = buildCanvasNodeInputs(node.id, document)
  const selectedInputs = selectedInputsForNode(node, inputs, canvasNodeBasePrompt(node))
  return (
    <div style={{ border: '1px solid var(--borderLight)', borderRadius: 8, padding: 10, background: 'var(--bgElevated)' }}>
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Text strong style={{ fontSize: 12 }}>上游输入</Text>
        <NodeInputPills inputs={selectedInputs} />
        {inputs.length ? (
          <NodeInputMappingList
            node={node}
            inputs={inputs}
            onUpdateMetadata={onUpdateMetadata}
            onUpdateConnectionMetadata={onUpdateConnectionMetadata}
            onUpdateConnection={onUpdateConnection}
          />
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>连接上游节点后，运行时会自动收集资源上下文。</Text>
        )}
      </Space>
    </div>
  )
}

function NodeInputMappingList({
  node,
  inputs,
  onUpdateMetadata,
  onUpdateConnectionMetadata,
  onUpdateConnection,
  compact = false,
}: {
  node: CanvasNode
  inputs: CanvasResourceInput[]
  onUpdateMetadata?: (nodeId: string, metadataPatch: Record<string, unknown>) => void
  onUpdateConnectionMetadata?: (connectionId: string, metadataPatch: Record<string, unknown>, options?: { history?: boolean }) => void
  onUpdateConnection?: (connectionId: string, patch: Partial<CanvasConnection>, options?: { history?: boolean }) => void
  compact?: boolean
}) {
  const disabledNodes = new Set(disabledInputNodeIds(node))
  const disabledConnections = new Set(disabledInputConnectionIds(node))
  const limit = compact ? 5 : 8
  const targetPortOptions = (node.inputs || []).map((port) => ({
    value: port.id,
    label: `${port.label}${port.multiple ? '[]' : ''}`,
  }))
  const toggleInput = (input: CanvasResourceInput) => {
    if (!onUpdateMetadata) return
    if (input.connectionId) {
      const next = new Set(disabledConnections)
      if (next.has(input.connectionId)) next.delete(input.connectionId)
      else next.add(input.connectionId)
      onUpdateMetadata(node.id, {
        disabledInputConnectionIds: Array.from(next),
        inputMappingUpdatedAt: nowIso(),
      })
      return
    }
    const next = new Set(disabledNodes)
    if (next.has(input.nodeId)) next.delete(input.nodeId)
    else next.add(input.nodeId)
    onUpdateMetadata(node.id, {
      disabledInputNodeIds: Array.from(next),
      inputMappingUpdatedAt: nowIso(),
    })
  }
  return (
    <Space direction="vertical" size={compact ? 5 : 7} style={{ width: '100%' }}>
      {inputs.slice(0, limit).map((input) => {
        const enabled = !disabledNodes.has(input.nodeId) && !disabledConnections.has(input.connectionId || '')
        const mappingLabel = input.sourcePath ? `$.${input.sourcePath}` : '整个输出'
        const targetPort = targetPortOptions.find((option) => option.value === input.targetPortId)
        return (
          <div key={input.connectionId || `${input.nodeId}-${input.type}-mapping`} style={inputMappingRowStyle}>
            <Tag color={enabled ? inputTypeColor(input.type) : 'default'} style={{ marginInlineEnd: 0 }}>
              {inputTypeLabel(input.type)}
            </Tag>
            <div style={{ minWidth: 0, display: 'grid', gap: compact ? 2 : 6 }}>
              <Text style={{ fontSize: 12, color: enabled ? '#f2eee6' : 'rgba(242,238,230,0.42)' }} ellipsis={{ tooltip: input.title }}>
                {input.title}
              </Text>
              {compact ? (
                <Text style={{ fontSize: 11, color: 'rgba(242,238,230,0.48)' }} ellipsis={{ tooltip: targetPort ? `${mappingLabel} -> ${targetPort.label}` : mappingLabel }}>
                  {targetPort ? `${mappingLabel} -> ${targetPort.label}` : mappingLabel}
                </Text>
              ) : null}
              {!compact && input.text ? (
                <Text type="secondary" style={{ fontSize: 12 }} ellipsis={{ tooltip: input.text }}>
                  {input.text}
                </Text>
              ) : null}
              {!compact && input.connectionId ? (
                <div style={inputMappingControlGridStyle}>
                  <ConnectionSourcePathField
                    sourcePath={input.sourcePath || ''}
                    onCommit={(sourcePath) => onUpdateConnectionMetadata?.(input.connectionId!, { sourcePath }, { history: true })}
                  />
                  <Select
                    allowClear
                    size="small"
                    value={input.targetPortId || undefined}
                    placeholder="目标输入"
                    options={targetPortOptions}
                    disabled={!onUpdateConnection || !targetPortOptions.length}
                    onChange={(toPortId) => onUpdateConnection?.(input.connectionId!, { toPortId: toPortId || undefined }, { history: true })}
                  />
                </div>
              ) : null}
              {input.assetId ? <Text style={{ fontSize: 11, color: 'rgba(242,238,230,0.44)' }}>{input.assetId}</Text> : null}
            </div>
            {onUpdateMetadata ? (
              <Button size="small" type={enabled ? 'default' : 'dashed'} onClick={() => toggleInput(input)}>
                {enabled ? '启用' : '排除'}
              </Button>
            ) : null}
          </div>
        )
      })}
      {inputs.length > limit ? (
        <Text style={{ fontSize: 11, color: 'rgba(242,238,230,0.46)' }}>另有 {inputs.length - limit} 个上游输入</Text>
      ) : null}
    </Space>
  )
}

function ConnectionSourcePathField({
  sourcePath,
  onCommit,
}: {
  sourcePath: string
  onCommit: (sourcePath: string) => void
}) {
  const [value, setValue] = useState(sourcePath)
  useEffect(() => setValue(sourcePath), [sourcePath])
  return (
    <Input
      allowClear
      size="small"
      value={value}
      placeholder="字段，如 results[0].title"
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        const normalized = value.trim().replace(/^\$\.?/, '')
        if (normalized !== sourcePath) onCommit(normalized)
      }}
      onPressEnter={(event) => event.currentTarget.blur()}
    />
  )
}

function NodeCapabilityInspector({ node }: { node: CanvasNode }) {
  const inputs = node.inputs || []
  const outputs = node.outputs || []
  if (!inputs.length && !outputs.length) return null
  return (
    <div style={{ border: '1px solid var(--borderLight)', borderRadius: 8, padding: 10, background: 'var(--bgElevated)' }}>
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Text strong style={{ fontSize: 12 }}>能力说明</Text>
        <PortList title="可消费" ports={inputs} />
        <PortList title="可产出" ports={outputs} />
      </Space>
    </div>
  )
}

function appendPromptToken(current: string, token: string) {
  const trimmed = current.trimEnd()
  if (!trimmed) return token
  return `${trimmed}\n${token}`
}

function ReferenceInsertBar({
  node,
  document,
  onInsert,
}: {
  node: CanvasNode
  document?: CanvasDocument
  onInsert: (token: string) => void
}) {
  const inputs = buildCanvasNodeInputs(node.id, document)
  if (!inputs.length) return null
  return (
    <div style={{ border: '1px solid var(--borderLight)', borderRadius: 8, padding: 10, background: 'var(--bgElevated)' }}>
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        <Text strong style={{ fontSize: 12 }}>引用上游</Text>
        <Space size={6} wrap>
          {inputs.map((input) => (
            <Button
              key={input.nodeId}
              size="small"
              onClick={() => onInsert(`@[node:${input.nodeId}]`)}
            >
              @{input.title}
            </Button>
          ))}
        </Space>
      </Space>
    </div>
  )
}

function NodeOutputInspector({ node }: { node: CanvasNode }) {
  const output = node.metadata?.output
  const error = node.metadata?.error
  if (!output && !error) return null
  return (
    <div style={{ border: '1px solid var(--borderLight)', borderRadius: 8, padding: 10, background: 'var(--bgElevated)' }}>
      <Space direction="vertical" size={6} style={{ width: '100%' }}>
        <Text strong style={{ fontSize: 12 }}>{error ? '错误' : '输出'}</Text>
        <Text type={error ? 'danger' : 'secondary'} style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>
          {error ? String(error) : outputPreview(output)}
        </Text>
      </Space>
    </div>
  )
}

function outputPreview(output: unknown): string {
  if (!output) return ''
  if (typeof output === 'string') return output.slice(0, 800)
  if (typeof output === 'object') {
    const data = output as Record<string, any>
    if (data.text) return String(data.text).slice(0, 800)
    if (data.kind === 'canvas_search_results') {
      const imageCount = Array.isArray(data.images) ? data.images.length : 0
      const videoCount = Array.isArray(data.videos) ? data.videos.length : 0
      const articleCount = Array.isArray(data.articles) ? data.articles.length : 0
      const titles = Array.isArray(data.results) ? data.results.slice(0, 3).map((item: any, index: number) => {
        const title = item?.title || item?.desc || item?.name || item?.url || '未命名结果'
        return `${index + 1}. ${title}`
      }) : []
      return [`${data.query || '搜索'} · ${imageCount} 图片 / ${videoCount} 视频 / ${articleCount} 图文`, ...titles].join('\n')
    }
    if (Array.isArray(data.results)) return data.results.slice(0, 5).map((item: any, index: number) => {
      const title = item?.title || item?.desc || item?.name || item?.url || JSON.stringify(item)
      return `${index + 1}. ${title}`
    }).join('\n')
    if (Array.isArray(data.urls) && data.urls.length) return data.urls.join('\n')
    if (Array.isArray(data.assetIds) && data.assetIds.length) return data.assetIds.join('\n')
    return JSON.stringify(data, null, 2).slice(0, 800)
  }
  return String(output)
}

function nodeRunTimeLabel(node: CanvasNode) {
  const meta = node.metadata || {}
  const status = String(meta.status || '')
  const started = parseDateMs(meta.runStartedAt)
  const finished = parseDateMs(meta.lastRunAt)
  if (status === 'running') {
    return started ? `开始 ${new Date(started).toLocaleTimeString()}` : ''
  }
  if (started && finished && finished >= started) {
    return `耗时 ${formatDuration(finished - started)}`
  }
  if (finished) return `完成 ${new Date(finished).toLocaleTimeString()}`
  return ''
}

function parseDateMs(value: unknown) {
  if (!value) return 0
  const ms = new Date(String(value)).getTime()
  return Number.isFinite(ms) ? ms : 0
}

function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (minutes < 60) return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分`
  const hours = Math.floor(minutes / 60)
  const minuteRest = minutes % 60
  return minuteRest ? `${hours} 时 ${minuteRest} 分` : `${hours} 时`
}

function PortList({ title, ports }: { title: string; ports: CanvasPort[] }) {
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <Text type="secondary" style={{ fontSize: 12 }}>{title}</Text>
      {ports.length ? ports.map((port) => (
        <div key={port.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
          <Text>{port.label}{port.required ? ' *' : ''}</Text>
          <Text type="secondary">{port.dataType || 'any'}{port.multiple ? '[]' : ''}</Text>
        </div>
      )) : <Text type="secondary" style={{ fontSize: 12 }}>无</Text>}
    </div>
  )
}

function CapabilityLine({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12 }}>
      <Text type="secondary">{label}</Text>
      <Text>{value}</Text>
    </div>
  )
}

function nodeSummary(node: CanvasNode) {
  const meta = node.metadata || {}
  if (meta.error) return String(meta.error)
  if (node.type === 'video' || node.type === 'audio') return String(meta.title || meta.assetTitle || meta.assetId || '等待媒体输入')
  if (meta.output) return outputPreview(meta.output)
  if (node.type === 'asset') return String(meta.assetTitle || meta.assetId || '双击打开配置')
  return canvasNodeBasePrompt(node) || String(meta.connectorName || meta.assetId || '双击打开配置')
}

function nodeLabel(type: CanvasNodeType) {
  const labels: Record<CanvasNodeType, string> = {
    text: '文本',
    note: '便签',
    image: '图片',
    asset: '素材',
    prompt: 'Prompt',
    content: '内容',
    /* 2026-11-27：文本 / Prompt / 文本生成收口成一个「文本」节点，旧类型统一显示为文本 */
    llm: '文本',
    image_model: '生图',
    image_batch: '逐图生图',
    image_transform: '图片处理',
    platform_search: '搜索',
    media_picker: '选择',
    video: '视频',
    audio: '音频',
    agent_output: 'Agent',
    group: '分组',
  }
  return labels[type] || type
}

function nodeColor(type: CanvasNodeType) {
  const colors: Record<CanvasNodeType, string> = {
    text: 'default',
    note: 'default',
    image: 'cyan',
    asset: 'green',
    prompt: 'magenta',
    content: 'purple',
    llm: 'blue',
    image_model: 'volcano',
    image_batch: 'gold',
    image_transform: 'cyan',
    platform_search: 'geekblue',
    media_picker: 'cyan',
    video: 'orange',
    audio: 'purple',
    agent_output: 'gold',
    group: 'default',
  }
  return colors[type] || 'default'
}

function nodeStatusMeta(status: string) {
  const map: Record<string, { label: string; color: string }> = {
    ready: { label: '待运行', color: 'rgba(242,238,230,0.42)' },
    running: { label: '运行中', color: '#f0b95a' },
    success: { label: '已输出', color: '#5bd56d' },
    error: { label: '有错误', color: '#ff7875' },
  }
  return map[status] || null
}

function inputTypeColor(type: CanvasResourceInput['type']) {
  const colors: Record<CanvasResourceInput['type'], string> = {
    text: 'blue',
    image: 'volcano',
    video: 'orange',
    audio: 'purple',
    asset: 'green',
    json: 'geekblue',
  }
  return colors[type]
}

function connectorSelectOptions(connectors: ConnectorOption[]) {
  return connectors.map((item) => ({
    value: item.id || item.name || item.model,
    label: item.name || item.model || item.default_model || item.id,
  }))
}

function imageBackendSelectOptions(backends: ConnectorOption[], capability?: 'text_to_image' | 'image_to_image') {
  return backends.flatMap((item) => {
    if (!item.name) return []
    if (capability && item.capabilities?.length && !item.capabilities.includes(capability)) return []
    // 默认模型优先 + 候选合并（规则统一在 utils/modelSelection）
    const models = resolveModelCandidates(item)
      .map((model) => String(model || '').trim())
      .filter(Boolean)
    const modelOptions = models.length ? models : ['']
    return modelOptions.map((model) => ({
      value: imageBackendOptionValue(item.name || '', model),
      backendName: item.name,
      label: imageBackendOptionLabel(item, model),
      model,
      supportedSizes: item.supported_sizes || [],
      supportedAspectRatios: item.supported_aspect_ratios || [],
      defaultSize: item.default_size || '',
      providerLabel: item.provider_label || item.provider || '',
    }))
  })
}

/* 视频后端选项：跟图片同口径按 capability 过滤（文生视频 / 图生视频），
   模型候选走 resolveModelCandidates（默认模型优先），约束（分辨率/比例/时长/首帧）随选项带出。
   capabilities 为空的后端不拦（老连接器可能没声明）。 */
type VideoCapability = 'text_to_video' | 'image_to_video'

function videoBackendSelectOptions(backends: ConnectorOption[], capability?: VideoCapability) {
  return backends.flatMap((item) => {
    if (!item.name) return []
    if (capability && item.capabilities?.length && !item.capabilities.includes(capability)) return []
    const models = resolveModelCandidates(item)
      .map((model) => String(model || '').trim())
      .filter(Boolean)
    const modelOptions = models.length ? models : ['']
    return modelOptions.map((model) => ({
      value: imageBackendOptionValue(item.name || '', model),
      backendName: item.name,
      label: imageBackendOptionLabel(item, model),
      model,
      constraints: item.constraints || {},
    }))
  })
}

function imageBackendOptionLabel(item: ConnectorOption, model: string) {
  const backendName = item.name || item.provider_label || item.provider || 'image'
  const modelName = model || item.model || item.default_model || 'default'
  return modelName && modelName !== backendName ? `${backendName} / ${modelName}` : backendName
}

function imageBackendMetadataPatch(
  value: unknown,
  option: { backendName?: string; label?: string; model?: string; supportedSizes?: string[]; defaultSize?: string } | undefined,
  backends: ConnectorOption[],
) {
  const parsed = parseImageBackendOptionValue(value)
  const backendName = parsed.backendName
  if (!backendName) {
    return {
      backendName: '',
      connectorId: '',
      connectorName: '',
      provider: '',
      model: '',
    }
  }

  const matched = backends.find((item) => item.name === backendName || item.id === backendName || item.model === backendName)
  const model = parsed.model || option?.model || matched?.model || matched?.default_model || ''
  const label = matched?.name || option?.backendName || backendName
  const patch: Record<string, unknown> = {
    backendName: label,
    connectorId: label,
    connectorName: label,
    provider: label,
    model,
    modelLabel: option?.label || imageBackendOptionLabel(matched || { name: label }, model),
  }
  /* 尺寸跟模型走：优先连接器声明的 default_size，其次它支持的第一个尺寸/比例。
     写死 1024x1024 会在只支持 1K/2K 或 2048 的模型上发错参数。 */
  const firstSize = option?.defaultSize
    || matched?.default_size
    || option?.supportedSizes?.[0]
    || matched?.supported_sizes?.[0]
    || matched?.supported_aspect_ratios?.[0]
  if (firstSize) patch.size = firstSize
  return patch
}

function imageBackendSelectValue(
  meta: Record<string, unknown>,
  backends: ConnectorOption[],
  capability?: 'text_to_image' | 'image_to_image',
) {
  const backendName = resolveImageBackendName(meta, backends)
  if (!backendName) return undefined
  const options = imageBackendSelectOptions(backends, capability)
  const model = String(meta.model || '').trim()
  const exact = model ? imageBackendOptionValue(backendName, model) : ''
  if (exact && options.some((option) => option.value === exact)) return exact
  const firstForBackend = options.find((option) => option.backendName === backendName)
  return firstForBackend?.value
}

/**
 * 蒙版改图的合成配方：生成后把结果「只取标记区」贴回 baseUrl。
 * 缺任何一项（尤其是原图尺寸）就不合成 —— 尺寸未知时贴回去必然错位。
 */
type CanvasMaskComposite = {
  baseUrl: string
  baseAssetId?: string
  maskUrl: string
  maskAssetId?: string
  width: number
  height: number
}

function readMaskComposite(meta: Record<string, any> | undefined | null): CanvasMaskComposite | null {
  const raw = meta?.maskComposite
  if (!raw || typeof raw !== 'object') return null
  const baseUrl = String((raw as any).baseUrl || '')
  const maskUrl = String((raw as any).maskUrl || '')
  const width = Number((raw as any).width) || 0
  const height = Number((raw as any).height) || 0
  if (!baseUrl || !maskUrl || width <= 0 || height <= 0) return null
  return {
    baseUrl,
    baseAssetId: String((raw as any).baseAssetId || '') || undefined,
    maskUrl,
    maskAssetId: String((raw as any).maskAssetId || '') || undefined,
    width,
    height,
  }
}

function resolveImageBackendName(
  meta: Record<string, unknown>,
  backends: ConnectorOption[],
  capability?: 'text_to_image' | 'image_to_image',
) {
  const candidates = [
    String(meta.backendName || ''),
    String(meta.connectorId || ''),
    String(meta.connectorName || ''),
    String(meta.provider || ''),
  ].filter(Boolean)
  for (const candidate of candidates) {
    const matched = backends.find((item) => (
      (item.name === candidate || item.id === candidate || item.model === candidate)
      && (!capability || !item.capabilities?.length || item.capabilities.includes(capability))
    ))
    if (matched?.name) return matched.name
  }
  if (capability) {
    return backends.find((item) => item.name && (!item.capabilities?.length || item.capabilities.includes(capability)))?.name
  }
  return candidates[0] || undefined
}

function imageBackendOptionValue(backendName: string, model: string) {
  return `${backendName}::${model || '__default__'}`
}

function parseImageBackendOptionValue(value: unknown) {
  const raw = String(value || '')
  const separatorIndex = raw.indexOf('::')
  if (separatorIndex < 0) return { backendName: raw, model: '' }
  const backendName = raw.slice(0, separatorIndex)
  const model = raw.slice(separatorIndex + 2)
  return {
    backendName,
    model: model === '__default__' ? '' : model,
  }
}

function platformSelectOptions(platforms: PlatformOption[]) {
  return (platforms.length
    ? platforms
    : [
      { platform: 'bili', name: 'B站' },
      { platform: 'xhs', name: '小红书' },
      { platform: 'douyin', name: '抖音' },
    ]).map((item) => ({
    value: item.platform || item.key || item.name || item.label,
    label: item.display_name || item.label || item.name || item.platform || item.key,
  }))
}

function inputTypeLabel(type: CanvasResourceInput['type'] | string) {
  const labels: Record<string, string> = {
    text: '文本',
    image: '图片',
    asset: '素材',
    json: '结果',
    any: '任意',
  }
  return labels[type] || type
}

function dataTypeAccent(type: CanvasResourceInput['type'] | string) {
  const colors: Record<string, string> = {
    text: 'rgba(116,169,255,0.55)',
    image: 'rgba(255,165,116,0.58)',
    asset: 'rgba(128,203,149,0.55)',
    json: 'rgba(132,180,255,0.5)',
    any: 'rgba(242,238,230,0.22)',
  }
  return colors[type] || colors.any
}

function dataTypeHandleColor(type: CanvasResourceInput['type'] | string) {
  const colors: Record<string, string> = {
    text: '#6fa9ff',
    image: '#ff9d5c',
    asset: '#82cb95',
    json: '#80b4ff',
    any: '#c9c5bd',
  }
  return colors[type] || colors.any
}

const canvasPageStyle: CSSProperties = {
  position: 'relative',
  height: 'calc(100vh - 104px)',
  minHeight: 700,
  overflow: 'hidden',
  borderRadius: 8,
  background: '#151411',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.035), 0 16px 52px rgba(0,0,0,0.2)',
}

const canvasTopLeftStyle: CSSProperties = {
  position: 'absolute',
  left: 18,
  top: 16,
  zIndex: 12,
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minHeight: 32,
  padding: '4px 7px',
  border: '1px solid rgba(255,255,255,0.09)',
  borderRadius: 7,
  background: 'rgba(25,23,20,0.86)',
  color: '#f2eee6',
  boxShadow: '0 12px 30px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.05)',
  backdropFilter: 'blur(12px)',
}

const canvasTopRightStyle: CSSProperties = {
  position: 'absolute',
  right: 18,
  top: 16,
  zIndex: 12,
  display: 'flex',
  alignItems: 'center',
  gap: 8,
}

const canvasIconButtonStyle: CSSProperties = {
  color: '#f2eee6',
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(255,255,255,0.04)',
}

const canvasTitleInputStyle: CSSProperties = {
  width: 180,
  color: '#f2eee6',
  fontWeight: 600,
  paddingInline: 4,
}

const canvasSavedTextStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.56)',
  fontSize: 12,
  paddingRight: 6,
}

const canvasMetricTagStyle: CSSProperties = {
  marginInlineEnd: 0,
  borderRadius: 6,
  borderColor: 'rgba(255,255,255,0.1)',
  background: 'rgba(28,26,23,0.84)',
  color: 'rgba(242,238,230,0.82)',
  padding: '4px 10px',
}

/* 分镜统计（任务 26）：与节点数标签同款底，青色描边区分「这是分镜信息」 */
const canvasShotStatsTagStyle: CSSProperties = {
  ...canvasMetricTagStyle,
  color: '#22d3ee',
  borderColor: 'rgba(34,211,238,0.35)',
  background: 'rgba(20,32,34,0.86)',
}

const canvasPillButtonStyle: CSSProperties = {
  borderRadius: 7,
  borderColor: 'rgba(255,255,255,0.12)',
  background: 'rgba(28,26,23,0.84)',
  color: '#f2eee6',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.06)',
}

const canvasTopActionButtonStyle: CSSProperties = {
  ...canvasIconButtonStyle,
  width: 30,
  height: 30,
  display: 'inline-grid',
  placeItems: 'center',
}

const canvasDockStyle: CSSProperties = {
  position: 'absolute',
  left: '50%',
  bottom: 20,
  zIndex: 12,
  transform: 'translateX(-50%)',
  display: 'flex',
  alignItems: 'center',
  gap: 5,
  padding: '7px 8px',
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(25,23,20,0.9)',
  boxShadow: '0 14px 34px rgba(0,0,0,0.28), inset 0 1px 0 rgba(255,255,255,0.05)',
  backdropFilter: 'blur(12px)',
}

const canvasDockButtonStyle: CSSProperties = {
  width: 32,
  height: 32,
  color: '#f2eee6',
  borderRadius: 6,
  display: 'inline-grid',
  placeItems: 'center',
}

const canvasDockDividerStyle: CSSProperties = {
  width: 1,
  height: 22,
  margin: '0 4px',
  background: 'rgba(255,255,255,0.14)',
}

const canvasWorkspaceStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  minWidth: 0,
  overflow: 'hidden',
}

const canvasSurfacePaneStyle: CSSProperties = {
  position: 'relative',
  minWidth: 0,
  flex: '1 1 auto',
  overflow: 'hidden',
}

const canvasInspectorRailStyle: CSSProperties = {
  flex: '0 0 auto',
  minWidth: 0,
  alignSelf: 'stretch',
  margin: '68px 16px 16px 0',
  overflow: 'hidden',
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(25,23,20,0.9)',
  color: '#f2eee6',
  boxShadow: '0 14px 36px rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.05)',
  backdropFilter: 'blur(12px)',
  transition: 'width 180ms cubic-bezier(0.16, 1, 0.3, 1)',
}

const canvasSelectionHudStyle: CSSProperties = {
  height: '100%',
  overflow: 'auto',
  padding: 12,
}

const canvasInspectorCollapsedStyle: CSSProperties = {
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 10,
  padding: '8px 4px',
}

const canvasInspectorRailButtonStyle: CSSProperties = {
  color: '#f2eee6',
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(255,255,255,0.04)',
}

const canvasInspectorStatusDotStyle: CSSProperties = {
  width: 7,
  height: 7,
  borderRadius: '50%',
  boxShadow: '0 0 0 3px rgba(255,255,255,0.05)',
}

const canvasInspectorCollapsedLabelStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.52)',
  fontSize: 10,
  lineHeight: 1,
  writingMode: 'vertical-rl',
  textOrientation: 'mixed',
  userSelect: 'none',
}

const canvasHudHeaderStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
}

const canvasHudEyebrowStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.46)',
  fontSize: 11,
}

const canvasHudActionRowStyle: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 6,
  paddingTop: 2,
}

const canvasHudTitleInputStyle: CSSProperties = {
  color: '#f2eee6',
  fontSize: 16,
  fontWeight: 700,
  padding: '2px 0',
}

const nodeHeaderIconStyle: CSSProperties = {
  width: 26,
  height: 26,
  display: 'grid',
  placeItems: 'center',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.11)',
  background: 'rgba(255,255,255,0.045)',
  color: 'rgba(242,238,230,0.78)',
  fontSize: 13,
}

const nodeRolePillStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  height: 18,
  padding: '0 6px',
  borderRadius: 4,
  border: '1px solid',
  background: 'rgba(255,255,255,0.035)',
  fontSize: 9,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  letterSpacing: 0,
  textTransform: 'uppercase',
}

const imageNodeMediaBadgeStyle: CSSProperties = {
  position: 'absolute',
  left: 8,
  top: 8,
  zIndex: 2,
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  padding: '4px 6px',
  borderRadius: 4,
  border: '1px solid rgba(255,255,255,0.17)',
  background: 'rgba(10,12,12,0.68)',
  color: 'rgba(245,248,248,0.88)',
  fontSize: 10,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  backdropFilter: 'blur(10px)',
}

const imageNodePortOverlayStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  zIndex: 5,
  pointerEvents: 'none',
}

const imageNodeEmptyPortRailStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  zIndex: 3,
  pointerEvents: 'none',
}

const canvasEdgePortStyle: CSSProperties = {
  position: 'absolute',
  top: '50%',
  zIndex: 4,
  width: 14,
  height: 14,
  boxSizing: 'border-box',
  borderRadius: '50%',
  border: '3px solid',
  transform: 'translateY(-50%)',
  cursor: 'crosshair',
  pointerEvents: 'auto',
  touchAction: 'none',
  transition: 'background 120ms ease, border-color 120ms ease, box-shadow 120ms ease, transform 120ms ease',
}

const canvasEdgePortInputStyle: CSSProperties = { left: -7 }
const canvasEdgePortOutputStyle: CSSProperties = { right: -7 }

const canvasEdgePortLabelStyle: CSSProperties = {
  position: 'absolute',
  top: '50%',
  padding: '3px 5px',
  borderRadius: 4,
  background: 'rgba(12,13,14,0.78)',
  border: '1px solid rgba(255,255,255,0.12)',
  color: 'rgba(245,248,248,0.72)',
  fontSize: 10,
  lineHeight: 1.1,
  whiteSpace: 'nowrap',
  opacity: 0,
  pointerEvents: 'none',
  transition: 'opacity 120ms ease',
}

const canvasEdgePortInputLabelStyle: CSSProperties = { left: 18, transform: 'translateY(-50%)' }
const canvasEdgePortOutputLabelStyle: CSSProperties = { right: 18, transform: 'translateY(-50%)' }

const imageNodeEmptyBodyStyle: CSSProperties = {
  minWidth: 0,
  width: '100%',
  display: 'grid',
  justifyItems: 'stretch',
  alignItems: 'center',
  alignSelf: 'stretch',
  color: 'var(--textSecondary)',
}

const imageNodeEmptyContentStyle: CSSProperties = {
  minWidth: 0,
  width: '100%',
  display: 'grid',
  justifyItems: 'stretch',
  gap: 8,
}

const nodeCardHeaderStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '26px minmax(0, 1fr)',
  gap: 8,
  alignItems: 'start',
  padding: '1px 0 7px 8px',
  borderLeft: '2px solid transparent',
}

const nodeTypeTagStyle: CSSProperties = {
  marginInlineEnd: 0,
  borderRadius: 6,
  fontSize: 11,
  lineHeight: 1.35,
}

const nodeStatusPillStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  height: 20,
  padding: '0 7px',
  borderRadius: 5,
  border: '1px solid rgba(255,255,255,0.11)',
  background: 'rgba(255,255,255,0.04)',
  color: 'rgba(242,238,230,0.72)',
  fontSize: 11,
  lineHeight: 1,
}

const nodeStatusDotMiniStyle: CSSProperties = {
  width: 6,
  height: 6,
  borderRadius: 999,
}

const nodeCardTitleStyle: CSSProperties = {
  display: 'block',
  marginTop: 5,
  color: '#f2eee6',
  fontSize: 13,
  fontWeight: 700,
  lineHeight: 1.25,
}

const nodeCardSubtitleStyle: CSSProperties = {
  display: 'block',
  marginTop: 3,
  color: 'rgba(242,238,230,0.48)',
  fontSize: 11,
  lineHeight: 1.35,
}

const nodeCardIdStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.24)',
  fontSize: 10,
  lineHeight: 1.4,
  maxWidth: 88,
  overflow: 'visible',
  whiteSpace: 'nowrap',
}

const nodeVariableStripStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  maxWidth: 'calc(100% + 24px)',
  justifySelf: 'stretch',
  alignSelf: 'stretch',
  width: 'calc(100% + 24px)',
  minWidth: 0,
  boxSizing: 'border-box',
  gap: 4,
  marginInline: -12,
  padding: '6px 8px',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.08)',
  background: 'rgba(12,12,11,0.34)',
}

const nodeVariableStripFloatingStyle: CSSProperties = {
  ...nodeVariableStripStyle,
  gridTemplateColumns: 'minmax(0, 1fr)',
  width: '100%',
  marginInline: 0,
  padding: 0,
  gap: 3,
  border: 'none',
  borderRadius: 0,
  borderTop: '1px solid rgba(255,255,255,0.14)',
  borderBottom: '1px solid rgba(255,255,255,0.14)',
  background: 'rgba(12,13,14,0.72)',
}

const nodeVariableRowStyle: CSSProperties = {
  position: 'relative',
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  alignItems: 'center',
  width: '100%',
  minWidth: 0,
  justifySelf: 'stretch',
}

const nodeVariablePortListStyle: CSSProperties = {
  display: 'grid',
  gap: 4,
  width: '100%',
  minWidth: 0,
  justifySelf: 'stretch',
}

const nodeVariableDirectionStyle: CSSProperties = {
  position: 'absolute',
  left: 9,
  top: '50%',
  zIndex: 1,
  transform: 'translateY(-50%)',
  color: 'rgba(242,238,230,0.44)',
  fontSize: 9,
  fontWeight: 700,
  letterSpacing: 0,
  fontVariantNumeric: 'tabular-nums',
  pointerEvents: 'none',
}

const nodeVariableChipWrapStyle: CSSProperties = {
  position: 'relative',
  display: 'block',
  width: '100%',
  minWidth: 0,
}

const nodeVariableChipStyle: CSSProperties = {
  display: 'block',
  width: '100%',
  minWidth: 0,
  boxSizing: 'border-box',
  overflow: 'visible',
  whiteSpace: 'nowrap',
  padding: '2px 8px',
  borderRadius: 5,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(255,255,255,0.035)',
  fontSize: 11,
  lineHeight: 1.45,
}

const nodeVariableDirectionOutputStyle: CSSProperties = {
  left: 'auto',
  right: 9,
}

const nodeVariableChipContentStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  alignItems: 'center',
  gap: 8,
  minWidth: 0,
}

const nodeVariableLabelStyle: CSSProperties = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

const nodeVariableMetaStyle: CSSProperties = {
  flex: 'none',
  color: 'rgba(242,238,230,0.42)',
  fontSize: 9,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  lineHeight: 1,
  textTransform: 'uppercase',
  whiteSpace: 'nowrap',
}

const nodeVariableInputChipStyle: CSSProperties = {
  position: 'relative',
  paddingLeft: 34,
  cursor: 'default',
}

const nodeVariableOutputChipStyle: CSSProperties = {
  position: 'relative',
  paddingRight: 34,
  textAlign: 'right',
  cursor: 'default',
}

const nodeVariablePortDotStyle: CSSProperties = {
  position: 'absolute',
  top: '50%',
  zIndex: 3,
  width: 12,
  height: 12,
  borderRadius: '50%',
  border: '3px solid',
  backgroundClip: 'padding-box',
  transform: 'translateY(-50%)',
  boxSizing: 'border-box',
  cursor: 'crosshair',
  touchAction: 'none',
  transition: 'background 120ms ease, border-color 120ms ease, box-shadow 120ms ease, transform 120ms ease',
}

const nodeVariablePanelStyle: CSSProperties = {
  padding: 10,
  borderRadius: 12,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(18,17,15,0.42)',
}

const nodeContractSummaryStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
  gap: 6,
  width: '100%',
  minWidth: 0,
  padding: 7,
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.08)',
  background: 'rgba(11,12,13,0.28)',
}

const nodeContractSummaryCompactStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 6,
  width: '100%',
  minWidth: 0,
  padding: '5px 7px',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.075)',
  background: 'rgba(12,12,11,0.24)',
}

const nodeContractCompactLabelStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.38)',
  fontSize: 9,
  fontWeight: 800,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  letterSpacing: 0,
}

const nodeContractCompactMetricStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.7)',
  fontSize: 10,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
}

const nodeContentSectionStyle: CSSProperties = {
  display: 'grid',
  gap: 6,
  minWidth: 0,
  paddingTop: 7,
  borderTop: '1px solid rgba(255,255,255,0.08)',
}

const nodeContentResultSectionStyle: CSSProperties = {
  borderTopColor: 'rgba(116,198,192,0.26)',
}

const nodeContentSectionLabelStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.4)',
  fontSize: 9,
  fontWeight: 800,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  lineHeight: 1,
  letterSpacing: 0,
}

const nodeContentSectionBodyStyle: CSSProperties = {
  display: 'grid',
  gap: 6,
  minWidth: 0,
}

const nodeContractColumnStyle: CSSProperties = {
  display: 'grid',
  gap: 4,
  minWidth: 0,
}

const nodeContractColumnLabelStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.42)',
  fontSize: 9,
  fontWeight: 800,
  letterSpacing: 0,
  lineHeight: 1,
}

const nodeContractBadgeStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '8px minmax(0, 1fr) auto',
  alignItems: 'center',
  gap: 5,
  minWidth: 0,
  padding: '3px 5px',
  borderRadius: 5,
  border: '1px solid',
  background: 'rgba(255,255,255,0.035)',
  fontSize: 10,
  lineHeight: 1.2,
}

const nodeContractKindDotStyle: CSSProperties = {
  width: 7,
  height: 7,
  borderRadius: 999,
  boxShadow: '0 0 0 2px rgba(255,255,255,0.06)',
}

const nodeContractPortLabelStyle: CSSProperties = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

const nodeContractTypeLabelStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.48)',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
}

const nodeContractStateStyle: CSSProperties = {
  gridColumn: '2 / 4',
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  color: 'rgba(242,238,230,0.38)',
  fontSize: 9,
}

const workflowPlanPanelStyle: CSSProperties = {
  padding: 10,
  borderRadius: 12,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(18,17,15,0.34)',
}

const workflowPlanHeaderStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
}

const workflowPlanListStyle: CSSProperties = {
  display: 'grid',
  gap: 5,
}

const workflowTracePanelStyle: CSSProperties = {
  padding: 10,
  borderRadius: 12,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(18,17,15,0.5)',
}

const workflowTraceListStyle: CSSProperties = {
  display: 'grid',
  gap: 6,
}

const workflowTraceItemStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '20px minmax(0, 1fr) auto',
  gap: 7,
  alignItems: 'center',
  minWidth: 0,
}

const workflowPlanItemStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '20px auto minmax(0, 1fr) auto',
  gap: 6,
  alignItems: 'center',
  minWidth: 0,
}

const workflowPlanIndexStyle: CSSProperties = {
  width: 18,
  height: 18,
  display: 'inline-grid',
  placeItems: 'center',
  borderRadius: 999,
  background: 'rgba(255,255,255,0.06)',
  color: 'rgba(242,238,230,0.58)',
  fontSize: 11,
  fontVariantNumeric: 'tabular-nums',
}

const inputMappingRowStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'auto minmax(0, 1fr) auto',
  gap: 6,
  alignItems: 'center',
  minWidth: 0,
}

const inputMappingControlGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) minmax(116px, 0.7fr)',
  gap: 6,
  alignItems: 'center',
}

const mediaPickerCardStyle: CSSProperties = {
  display: 'grid',
  gap: 8,
}

const mediaPickerControlStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
}

const mediaPickerActionRowStyle: CSSProperties = {
  display: 'flex',
  justifyContent: 'flex-end',
  gap: 6,
}

const mediaPickerPreviewStyle: CSSProperties = {
  minHeight: 68,
  display: 'grid',
  gridTemplateColumns: '62px minmax(0, 1fr)',
  gap: 8,
  alignItems: 'center',
  padding: 6,
  borderRadius: 14,
  border: '1px solid var(--yl-node-stroke, #44403c)',
  background: 'var(--yl-node-panel, rgba(12,11,10,0.42))',
}

const mediaPickerImageStyle: CSSProperties = {
  width: 62,
  height: 54,
  display: 'block',
  objectFit: 'cover',
  borderRadius: 4,
}

const mediaPickerKindStyle: CSSProperties = {
  width: 62,
  height: 54,
  display: 'grid',
  placeItems: 'center',
  borderRadius: 10,
  border: '1px solid var(--yl-node-stroke, #44403c)',
  background: 'var(--yl-node-fill, rgba(12,11,10,0.42))',
  color: 'var(--yl-node-muted, #9bc2ff)',
  fontSize: 10,
  fontWeight: 700,
}

const mediaPickerMetaStyle: CSSProperties = {
  minWidth: 0,
  display: 'grid',
  gap: 4,
}

const mediaPickerTitleStyle: CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  color: 'var(--yl-node-text, #f2eee6)',
  fontSize: 12,
}

const mediaPickerUrlStyle: CSSProperties = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  color: 'var(--yl-node-faint, rgba(242,238,230,0.48))',
  fontSize: 10,
}
const generationComposerStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  width: '100%',
  minWidth: 0,
  maxWidth: '100%',
  boxSizing: 'border-box',
  gap: 10,
}

const generationPromptBoxStyle: CSSProperties = {
  width: '100%',
  minWidth: 0,
  maxWidth: '100%',
  boxSizing: 'border-box',
  borderRadius: 12,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(18,17,15,0.44)',
  isolation: 'isolate',
  overflow: 'hidden',
}

const generationPromptInputStyle: CSSProperties = {
  display: 'block',
  border: 0,
  boxShadow: 'none',
  resize: 'none',
  background: 'transparent',
  color: '#f2eee6',
  minWidth: 0,
  width: '100%',
  maxWidth: '100%',
  boxSizing: 'border-box',
  overflow: 'hidden',
  padding: '10px 12px',
}

const generationControlGridStyle: CSSProperties = {
  display: 'grid',
  width: '100%',
  minWidth: 0,
  maxWidth: '100%',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  gap: 6,
  alignItems: 'center',
  boxSizing: 'border-box',
}

const generationModelControlStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) 88px',
  minWidth: 0,
  gap: 6,
}

const generationSizeSelectStyle: CSSProperties = {
  width: '100%',
  minWidth: 0,
}

const generationPromptLibraryButtonStyle: CSSProperties = {
  borderColor: 'rgba(255,255,255,0.12)',
  background: 'rgba(255,255,255,0.045)',
  color: 'rgba(242,238,230,0.86)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05)',
  whiteSpace: 'nowrap',
}

const generationResultRailStyle: CSSProperties = {
  display: 'grid',
  gap: 6,
  minWidth: 0,
  paddingTop: 2,
}

const generationResultRailHeaderStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  color: 'rgba(242,238,230,0.52)',
  fontSize: 10,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
}

const generationResultGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  gap: 5,
  minWidth: 0,
}

const generationResultImageWrapStyle: CSSProperties = {
  width: '100%',
  height: 58,
  overflow: 'hidden',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(12,11,10,0.44)',
}

const generationResultImageStyle: CSSProperties = {
  width: '100%',
  height: 58,
  display: 'block',
  objectFit: 'cover',
}

const generationResultOverflowStyle: CSSProperties = {
  minWidth: 0,
  height: 58,
  display: 'grid',
  placeItems: 'center',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(255,255,255,0.045)',
  color: 'rgba(242,238,230,0.68)',
  fontSize: 12,
  fontVariantNumeric: 'tabular-nums',
}

const generationRunActionRowStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  gap: 6,
  minWidth: 0,
}

const generationDirectRunButtonStyle: CSSProperties = {
  width: 34,
  height: 34,
  borderRadius: 10,
  borderColor: 'rgba(255,255,255,0.14)',
  background: 'rgba(255,255,255,0.055)',
  color: 'rgba(242,238,230,0.84)',
}

const generationRunButtonStyle: CSSProperties = {
  width: '100%',
  height: 34,
  border: 0,
  borderRadius: 10,
  color: '#171512',
  background: 'linear-gradient(180deg, #fffaf0, #c8c1b5)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.72), 0 10px 24px rgba(0,0,0,0.18)',
}

const imageBackendPickerStyle: CSSProperties = {
  position: 'relative',
  minWidth: 0,
}

const imageBackendPickerButtonStyle: CSSProperties = {
  width: '100%',
  minWidth: 0,
  height: 24,
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  alignItems: 'center',
  gap: 6,
  padding: '0 8px',
  borderRadius: 7,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(255,255,255,0.045)',
  color: 'rgba(242,238,230,0.88)',
  cursor: 'pointer',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05)',
}

const imageBackendPickerLabelStyle: CSSProperties = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  textAlign: 'left',
  fontSize: 12,
  lineHeight: 1,
}

const imageBackendPickerChevronStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.54)',
  fontSize: 9,
  lineHeight: 1,
}

const imageBackendPickerMenuStyle: CSSProperties = {
  position: 'absolute',
  zIndex: 40,
  left: 0,
  right: 0,
  top: 28,
  display: 'grid',
  gap: 4,
  maxHeight: 180,
  overflowY: 'auto',
  padding: 5,
  borderRadius: 10,
  border: '1px solid rgba(255,255,255,0.14)',
  background: 'rgba(28,26,23,0.98)',
  boxShadow: '0 18px 38px rgba(0,0,0,0.36), inset 0 1px 0 rgba(255,255,255,0.06)',
}

const imageBackendPickerOptionStyle: CSSProperties = {
  width: '100%',
  minWidth: 0,
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: 2,
  padding: '7px 8px',
  border: 0,
  borderRadius: 7,
  background: 'transparent',
  color: 'rgba(242,238,230,0.84)',
  textAlign: 'left',
  cursor: 'pointer',
}

const imageBackendPickerOptionActiveStyle: CSSProperties = {
  background: 'rgba(232,226,216,0.16)',
  color: '#fff7e8',
}

const imageBackendPickerModelStyle: CSSProperties = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  color: 'rgba(242,238,230,0.48)',
  fontSize: 11,
}

const imageBackendPickerEmptyStyle: CSSProperties = {
  padding: '8px',
  color: 'rgba(242,238,230,0.48)',
  fontSize: 12,
}

const inlineNodeEditorShellStyle: CSSProperties = {
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.09)',
  background: 'rgba(12,12,11,0.34)',
  overflow: 'hidden',
}

const inlineNodeTextAreaStyle: CSSProperties = {
  border: 0,
  boxShadow: 'none',
  resize: 'none',
  background: 'transparent',
  color: '#f2eee6',
  padding: '10px 11px',
  fontSize: 12,
  lineHeight: 1.55,
}

const inlineNodeInputStyle: CSSProperties = {
  background: 'var(--yl-node-panel, rgba(255,255,255,0.05))',
  borderColor: 'var(--yl-node-stroke, rgba(255,255,255,0.12))',
  color: 'var(--yl-node-text, #f2eee6)',
}

const inlineNodeControlGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  gap: 8,
  alignItems: 'center',
}

const inlineSearchEditorStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '90px minmax(0, 1fr) auto',
  gap: 8,
  alignItems: 'center',
}

const nodeActionRowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 6,
  paddingTop: 2,
}

const nodePrimaryActionButtonStyle: CSSProperties = {
  borderColor: 'rgba(219,205,181,0.72)',
  color: '#fff9ed',
  background: 'rgba(184,155,111,0.22)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.12)',
}

const generationBatchHintStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.5)',
  fontSize: 11,
  lineHeight: 1.45,
}

const generationPromptGuideStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.54)',
  fontSize: 11,
  lineHeight: 1.45,
}

const generationBatchStateStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.76)',
  fontSize: 11,
  fontVariantNumeric: 'tabular-nums',
}

const generationBatchModeControlStyle: CSSProperties = {
  minWidth: 0,
  maxWidth: '100%',
  overflow: 'hidden',
}

const generationBatchModeSelectStyle: CSSProperties = {
  width: '100%',
  minWidth: 0,
  maxWidth: '100%',
}

const nodeSecondaryActionButtonStyle: CSSProperties = {
  borderColor: 'rgba(255,255,255,0.12)',
  background: 'rgba(255,255,255,0.045)',
  color: 'rgba(242,238,230,0.86)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05)',
}

const nodeOutputInlineStyle: CSSProperties = {
  display: 'grid',
  gap: 6,
  padding: '8px 9px',
  borderRadius: 10,
  border: '1px solid rgba(255,255,255,0.08)',
  borderLeft: '2px solid rgba(216,201,179,0.48)',
  background: 'rgba(18,17,15,0.34)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.04)',
}

const nodeOutputInlineElevatedStyle: CSSProperties = {
  ...nodeOutputInlineStyle,
  background: 'rgba(18,17,15,0.5)',
}

const nodeOutputStatusDotStyle: CSSProperties = {
  width: 7,
  height: 7,
  borderRadius: 999,
  boxShadow: '0 0 0 2px rgba(255,255,255,0.06)',
}

const nodeOutputTitleStyle: CSSProperties = {
  color: '#f2eee6',
  fontSize: 12,
  fontWeight: 700,
}

const nodeOutputTimeStyle: CSSProperties = {
  color: 'rgba(242,238,230,0.42)',
  fontSize: 11,
}

const nodeOutputCopyButtonStyle: CSSProperties = {
  height: 22,
  paddingInline: 6,
  color: 'rgba(242,238,230,0.7)',
}

const nodeOutputTextStyle: CSSProperties = {
  margin: 0,
  maxHeight: 110,
  overflow: 'auto',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  fontSize: 12,
  lineHeight: 1.55,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
}

const imageProvenanceStripStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minWidth: 0,
  width: 'fit-content',
  maxWidth: '100%',
  padding: '4px 6px',
  borderRadius: 4,
  border: '1px solid rgba(255,255,255,0.14)',
  background: 'rgba(10,12,12,0.66)',
  color: 'rgba(245,248,248,0.78)',
  fontSize: 10,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  backdropFilter: 'blur(10px)',
}

const imageProvenanceLeadStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  color: '#d6ebe8',
  whiteSpace: 'nowrap',
}

const imageProvenanceDetailStyle: CSSProperties = {
  minWidth: 0,
  overflow: 'visible',
  whiteSpace: 'nowrap',
  color: 'rgba(245,248,248,0.62)',
}

const imageProvenanceAssetStyle: CSSProperties = {
  marginLeft: 'auto',
  color: '#82c99e',
  whiteSpace: 'nowrap',
}

const imageProvenanceTransientStyle: CSSProperties = {
  marginLeft: 'auto',
  color: 'rgba(245,248,248,0.46)',
  whiteSpace: 'nowrap',
}

const imagePromptOverlayStackStyle: CSSProperties = {
  position: 'absolute',
  left: 10,
  right: 10,
  bottom: 10,
  display: 'grid',
  gap: 6,
}

const imagePromptReferenceBadgeStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minWidth: 0,
  width: 'fit-content',
  maxWidth: '100%',
  padding: '5px 8px',
  borderRadius: 999,
  border: '1px solid rgba(255,255,255,0.16)',
  background: 'rgba(18,17,15,0.68)',
  color: '#fff7e8',
  fontSize: 11,
  lineHeight: 1.35,
  overflow: 'visible',
  whiteSpace: 'nowrap',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08)',
  backdropFilter: 'blur(12px)',
}

const imagePromptEditorOverlayStyle: CSSProperties = {
  borderRadius: 10,
  border: '1px solid rgba(255,255,255,0.13)',
  background: 'rgba(18,17,15,0.62)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08)',
  backdropFilter: 'blur(12px)',
  overflow: 'hidden',
}

const imagePromptInlineTextAreaStyle: CSSProperties = {
  ...inlineNodeTextAreaStyle,
  padding: '6px 8px',
  color: '#fff7e8',
  minHeight: 30,
}
