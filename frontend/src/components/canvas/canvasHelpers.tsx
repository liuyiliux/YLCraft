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
import {
  canvasPageStyle,
  canvasTopLeftStyle,
  canvasTopRightStyle,
  canvasIconButtonStyle,
  canvasTitleInputStyle,
  canvasSavedTextStyle,
  canvasMetricTagStyle,
  canvasShotStatsTagStyle,
  canvasPillButtonStyle,
  canvasTopActionButtonStyle,
  canvasDockStyle,
  canvasDockButtonStyle,
  canvasDockDividerStyle,
  canvasWorkspaceStyle,
  canvasSurfacePaneStyle,
  canvasInspectorRailStyle,
  canvasSelectionHudStyle,
  canvasInspectorCollapsedStyle,
  canvasInspectorRailButtonStyle,
  canvasInspectorStatusDotStyle,
  canvasInspectorCollapsedLabelStyle,
  canvasHudHeaderStyle,
  canvasHudEyebrowStyle,
  canvasHudActionRowStyle,
  canvasHudTitleInputStyle,
  nodeHeaderIconStyle,
  nodeRolePillStyle,
  imageNodeMediaBadgeStyle,
  imageNodePortOverlayStyle,
  imageNodeEmptyPortRailStyle,
  canvasEdgePortStyle,
  canvasEdgePortInputStyle,
  canvasEdgePortOutputStyle,
  canvasEdgePortLabelStyle,
  canvasEdgePortInputLabelStyle,
  canvasEdgePortOutputLabelStyle,
  imageNodeEmptyBodyStyle,
  imageNodeEmptyContentStyle,
  nodeCardHeaderStyle,
  nodeTypeTagStyle,
  nodeStatusPillStyle,
  nodeStatusDotMiniStyle,
  nodeCardTitleStyle,
  nodeCardSubtitleStyle,
  nodeCardIdStyle,
  nodeVariableStripStyle,
  nodeVariableStripFloatingStyle,
  nodeVariableRowStyle,
  nodeVariablePortListStyle,
  nodeVariableDirectionStyle,
  nodeVariableChipWrapStyle,
  nodeVariableChipStyle,
  nodeVariableDirectionOutputStyle,
  nodeVariableChipContentStyle,
  nodeVariableLabelStyle,
  nodeVariableMetaStyle,
  nodeVariableInputChipStyle,
  nodeVariableOutputChipStyle,
  nodeVariablePortDotStyle,
  nodeVariablePanelStyle,
  nodeContractSummaryStyle,
  nodeContractSummaryCompactStyle,
  nodeContractCompactLabelStyle,
  nodeContractCompactMetricStyle,
  nodeContentSectionStyle,
  nodeContentResultSectionStyle,
  nodeContentSectionLabelStyle,
  nodeContentSectionBodyStyle,
  nodeContractColumnStyle,
  nodeContractColumnLabelStyle,
  nodeContractBadgeStyle,
  nodeContractKindDotStyle,
  nodeContractPortLabelStyle,
  nodeContractTypeLabelStyle,
  nodeContractStateStyle,
  workflowPlanPanelStyle,
  workflowPlanHeaderStyle,
  workflowPlanListStyle,
  workflowTracePanelStyle,
  workflowTraceListStyle,
  workflowTraceItemStyle,
  workflowPlanItemStyle,
  workflowPlanIndexStyle,
  inputMappingRowStyle,
  inputMappingControlGridStyle,
  mediaPickerCardStyle,
  mediaPickerControlStyle,
  mediaPickerActionRowStyle,
  mediaPickerPreviewStyle,
  mediaPickerImageStyle,
  mediaPickerKindStyle,
  mediaPickerMetaStyle,
  mediaPickerTitleStyle,
  mediaPickerUrlStyle,
  generationComposerStyle,
  generationPromptBoxStyle,
  generationPromptInputStyle,
  generationControlGridStyle,
  generationModelControlStyle,
  generationSizeSelectStyle,
  generationPromptLibraryButtonStyle,
  generationResultRailStyle,
  generationResultRailHeaderStyle,
  generationResultGridStyle,
  generationResultImageWrapStyle,
  generationResultImageStyle,
  generationResultOverflowStyle,
  generationRunActionRowStyle,
  generationDirectRunButtonStyle,
  generationRunButtonStyle,
  imageBackendPickerStyle,
  imageBackendPickerButtonStyle,
  imageBackendPickerLabelStyle,
  imageBackendPickerChevronStyle,
  imageBackendPickerMenuStyle,
  imageBackendPickerOptionStyle,
  imageBackendPickerOptionActiveStyle,
  imageBackendPickerModelStyle,
  imageBackendPickerEmptyStyle,
  inlineNodeEditorShellStyle,
  inlineNodeTextAreaStyle,
  inlineNodeInputStyle,
  inlineNodeControlGridStyle,
  inlineSearchEditorStyle,
  nodeActionRowStyle,
  nodePrimaryActionButtonStyle,
  generationBatchHintStyle,
  generationPromptGuideStyle,
  generationBatchStateStyle,
  generationBatchModeControlStyle,
  generationBatchModeSelectStyle,
  nodeSecondaryActionButtonStyle,
  nodeOutputInlineStyle,
  nodeOutputInlineElevatedStyle,
  nodeOutputStatusDotStyle,
  nodeOutputTitleStyle,
  nodeOutputTimeStyle,
  nodeOutputCopyButtonStyle,
  nodeOutputTextStyle,
  imageProvenanceStripStyle,
  imageProvenanceLeadStyle,
  imageProvenanceDetailStyle,
  imageProvenanceAssetStyle,
  imageProvenanceTransientStyle,
  imagePromptOverlayStackStyle,
  imagePromptReferenceBadgeStyle,
  imagePromptEditorOverlayStyle,
  imagePromptInlineTextAreaStyle,
} from '../../components/canvas/canvasStyles'



export type CanvasPortDirection = 'input' | 'output'

export type CanvasStarterTemplateId = 'idea_to_image' | 'search_reference' | 'image_transform' | 'batch_character' | 'batch_scene' | 'batch_prop'

/* 参考项目 toolbar 的「信息」图标是 lucide Info（16px 线框圆 + 无衬线 i），
   antd InfoOutlined 的 i 有衬线、圆也偏粗；内联 SVG 精确复刻，别再用近似图标。 */
export const CanvasToolbarInfoIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="10" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </svg>
)

/* AI 拆镜图标：参考项目 lucide WandSparkles（魔法棒 + 星），antd 无对应，内联复刻 */
export const CanvasAiSplitIcon = () => (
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

export const CANVAS_STARTER_TEMPLATE_MENU: NonNullable<MenuProps['items']> = [
  { key: 'idea_to_image', icon: <ThunderboltOutlined />, label: '创意到生图' },
  { key: 'search_reference', icon: <SearchOutlined />, label: '搜索参考生图' },
  { type: 'divider' },
  { key: 'batch_character', icon: <PictureOutlined />, label: '逐图：角色定妆' },
  { key: 'batch_scene', icon: <PictureOutlined />, label: '逐图：场景海报' },
  { key: 'batch_prop', icon: <PictureOutlined />, label: '逐图：道具特写' },
  { key: 'image_transform', icon: <EditOutlined />, label: '图片处理' },
]

export const CANVAS_NODE_CREATION_MENU: NonNullable<MenuProps['items']> = [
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

export const STORAGE_KEY = CANVAS_DOCUMENTS_STORAGE_KEY
/* 文本节点的运行模式（2026-11-27）：默认「不反推」=普通问答；
   选反推模式时点运行才按 skill 反推。只记偏好，不写进节点数据。 */
export const REVERSE_PROMPT_MODE_KEY = 'ylcraft-canvas-reverse-prompt-mode'
/* 整组重跑（任务 26）的进度条 key：message.loading 常驻，跑完手动 destroy，
   否则 antd 的 3 秒自动关闭会让长批次跑到一半提示就没了。 */
export const SHOT_RERUN_MESSAGE_KEY = 'ylcraft-canvas-shot-rerun'
/* 自动存版的节流间隔：图片节点一次运行就是一次覆盖，太密会把 12 版配额刷满 */
export const AUTO_SNAPSHOT_INTERVAL = 120_000
export type TextRunMode = ImageReversePromptMode | 'none'
export const CONFIG_REFERENCE_PATTERN = /@\[node:([^\]]+)\]/g

export type ConnectorOption = {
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

export type WorkflowPlanItem = {
  nodeId: string
  title: string
  type: CanvasNodeType
  runnable: boolean
}

export type WorkflowExecutionPlan = {
  items: WorkflowPlanItem[]
  hasCycle: boolean
  missingNodeIds: string[]
}

export type WorkflowTraceStepStatus = 'queued' | 'running' | 'waiting' | 'success' | 'error' | 'skipped'

export type WorkflowTraceStep = {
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

export type WorkflowTrace = {
  id: string
  targetNodeId: string
  status: 'running' | 'waiting' | 'success' | 'error'
  startedAt: string
  finishedAt?: string
  steps: WorkflowTraceStep[]
}

export type WorkflowResumeRequest = {
  documentId: string
  waitingNodeId: string
  taskId: string
}

export type CanvasImageTaskResult = {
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
export type CanvasVideoTaskResult = {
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

export type PlatformOption = {
  platform?: string
  key?: string
  name?: string
  label?: string
  display_name?: string
}

export type AssetOption = {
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

export type CanvasAssetKind = 'image' | 'video' | 'audio' | 'text' | 'character' | 'asset'

export type NodeTemplate = {
  type: CanvasNodeType
  title: string
  icon: ReactNode
  width: number
  height: number
  inputs?: CanvasPort[]
  outputs?: CanvasPort[]
  metadata: Record<string, unknown>
}

export const NODE_TEMPLATES: NodeTemplate[] = [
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

export function isImageOutputNode(node: CanvasNode) {
  const outputType = String(node.outputs?.[0]?.dataType || '')
  return outputType === 'image' || isImageLikeCanvasNode(node)
}

export function createCanvasConnection(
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

export function createCanvasPortConnection(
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
export type ImageTransformOperation = 'resize' | 'rotate_right' | 'flip_horizontal' | 'grayscale' | 'enhance' | 'crop_square' | 'crop_4_3' | 'crop_3_4' | 'crop_16_9' | 'crop_9_16' | 'watermark'

/**
 * 图片处理节点要读像素，外部 CDN（如 COS）不返回 CORS 头时
 * `<img crossOrigin="anonymous">` 会直接加载失败。统一改走后端图片代理：
 * 同源、代理响应带 `Access-Control-Allow-Origin: *`，canvas 才能取到像素。
 */
export function canvasReadableImageUrl(source: string): string {
  if (!source) return source
  if (source.startsWith('data:') || source.startsWith('blob:')) return source
  if (source.startsWith('/')) return source
  if (/^https?:\/\//i.test(source)) return `/api/v1/proxy/image?url=${encodeURIComponent(source)}`
  return source
}

export function loadCanvasImage(source: string): Promise<HTMLImageElement> {
  const target = canvasReadableImageUrl(source)
  return new Promise((resolve, reject) => {
    const image = new window.Image()
    if (!target.startsWith('data:') && !target.startsWith('blob:')) image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片读取失败：图片地址无法访问，或来源不允许跨域读取'))
    image.src = target
  })
}

export async function transformCanvasImage(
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
export function nowIso() {
  return new Date().toISOString()
}

export function readFileAsDataUrl(file: File): Promise<string> {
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
export async function readImageUrlAsDataUrl(url: string): Promise<string> {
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

export function canvasDocumentLocalCacheSize(documents: CanvasDocument[]) {
  try {
    return new Blob([JSON.stringify(documents)]).size
  } catch {
    return Number.MAX_SAFE_INTEGER
  }
}

export function stripLocalImagePayloads(documents: CanvasDocument[]) {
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

export function createCanvasStarterDocument(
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

export function createDemoDocument(title = '创作画布'): CanvasDocument {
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

export function normalizeConnectors(value: any): ConnectorOption[] {
  if (Array.isArray(value)) return value
  if (Array.isArray(value?.connectors)) return value.connectors
  if (Array.isArray(value?.data)) return value.data
  return []
}

export function normalizeImageBackends(value: any): ConnectorOption[] {
  const items = Array.isArray(value) ? value : (Array.isArray(value?.backends) ? value.backends : [])
  return items.filter((item) => item?.name)
}

/* /videos/backends 返回的是 capabilities + constraints，不像图片后端那样直接给尺寸。
   这里把约束摊平到 ConnectorOption 的通用字段，画布参数下拉只读这一份。 */
export function normalizeVideoBackends(value: any): ConnectorOption[] {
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

export function normalizePlatforms(value: any): PlatformOption[] {
  if (Array.isArray(value)) return value
  if (Array.isArray(value?.platforms)) return value.platforms
  if (Array.isArray(value?.data)) return value.data
  return []
}

export function normalizeAssets(value: any): AssetOption[] {
  if (Array.isArray(value)) return value
  if (Array.isArray(value?.data)) return value.data
  if (Array.isArray(value?.assets)) return value.assets
  if (Array.isArray(value?.items)) return value.items
  return []
}

export function assetIdOf(asset: AssetOption) {
  return String(asset.id || asset.asset_id || '').trim()
}

export function assetTitleOf(asset: AssetOption) {
  return String(asset.title || asset.name || assetIdOf(asset) || '未命名素材')
}

export function assetTypeOf(asset: AssetOption) {
  return String(asset.type || asset.asset_type || '').toLowerCase()
}

export function canvasAssetKindOf(asset: AssetOption): CanvasAssetKind {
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
export function mediaKindFromFile(file: File, card?: Record<string, any>): CanvasAssetKind {
  const mime = String(file.type || card?.mime_type || '').toLowerCase()
  const name = String(file.name || card?.file_path || card?.title || '').toLowerCase()
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/.test(name)) return 'image'
  if (mime.startsWith('audio/') || /\.(mp3|wav|aac|flac|ogg|m4a)$/.test(name)) return 'audio'
  if (mime.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi|flv)$/.test(name)) return 'video'
  return 'asset'
}

/* 在线 URL 的媒体类型：只看 path 段扩展名（忽略 ?auth_key 之类的 query），识别不了时回退到节点类型。
   直连链接填了图片却写 mediaKind=video，卡片会用 <video> 播图片黑屏。 */
export function mediaKindFromUrl(url: string, fallback: 'video' | 'audio'): CanvasAssetKind {
  let path = url
  try { path = new URL(url).pathname } catch { /* 相对地址直接用原串 */ }
  const lower = path.toLowerCase()
  if (/\.(png|jpe?g|webp|gif|bmp|avif|svg)$/.test(lower)) return 'image'
  if (/\.(mp3|wav|aac|flac|ogg|m4a)$/.test(lower)) return 'audio'
  if (/\.(mp4|mov|m4v|webm|mkv|avi|flv)$/.test(lower)) return 'video'
  return fallback
}

export function canvasAssetKindLabel(kind: CanvasAssetKind) {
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

export function canvasAssetKindColor(kind: CanvasAssetKind) {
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

export function canvasAssetIcon(kind: CanvasAssetKind) {
  if (kind === 'image') return <PictureOutlined />
  if (kind === 'video') return <VideoCameraOutlined />
  if (kind === 'text') return <FileTextOutlined />
  return <FolderOpenOutlined />
}

export function canvasAssetConnectionLabel(kind: CanvasAssetKind) {
  if (kind === 'image') return '参考图片'
  if (kind === 'video') return '视频上下文'
  if (kind === 'audio') return '音频上下文'
  if (kind === 'text') return '文本上下文'
  if (kind === 'character') return '角色上下文'
  return '素材上下文'
}

export function assetFileUrl(path?: string): string {
  if (!path) return ''
  if (/^(https?:|data:|blob:|\/api\/)/i.test(path)) return path
  return `/api/v1/assets/download?path=${encodeURIComponent(path)}`
}

export function assetPreviewOf(asset: AssetOption) {
  return assetFileUrl(asset.thumbnail_url || asset.cover_url || asset.source_url || asset.file_path)
}

export function loadDocuments(): CanvasDocument[] {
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

export function saveDocuments(documents: CanvasDocument[]) {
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

export function clonePorts(ports: CanvasPort[]) {
  return ports.map((port) => ({ ...port, metadata: port.metadata ? { ...port.metadata } : undefined }))
}

export function mergeCanvasPorts(defaultPorts?: CanvasPort[], savedPorts?: CanvasPort[]) {
  if (!defaultPorts?.length) return savedPorts ? clonePorts(savedPorts) : undefined
  if (!savedPorts?.length) return clonePorts(defaultPorts)
  const defaults = new Map(defaultPorts.map((port) => [port.id, port]))
  const restored = savedPorts.map((port) => ({ ...defaults.get(port.id), ...port, metadata: { ...(defaults.get(port.id)?.metadata || {}), ...(port.metadata || {}) } }))
  const missing = defaultPorts.filter((port) => !savedPorts.some((saved) => saved.id === port.id))
  return [...restored, ...clonePorts(missing)]
}

export function portsForType(type: CanvasNodeType) {
  const template = NODE_TEMPLATES.find((item) => item.type === type)
  return {
    inputs: template?.inputs ? clonePorts(template.inputs) : undefined,
    outputs: template?.outputs ? clonePorts(template.outputs) : undefined,
  }
}

export function canvasNodeMinimumSize(type: CanvasNodeType) {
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

export function normalizeCanvasNode(node: CanvasNode): CanvasNode {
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
export function mergePromptIntoTextContent(meta: Record<string, unknown>) {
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
export function migrateLegacyTextNodes(document: CanvasDocument): CanvasDocument {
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

export function stringField(value: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const candidate = value[key]
    if (candidate !== undefined && candidate !== null && String(candidate).trim()) return String(candidate).trim()
  }
  return ''
}

export function normalizeCanvasSearchEnvelope(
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

export function generationOutputImages(node: CanvasNode, output: Record<string, unknown>) {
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

export function nodeOutputForPort(node: CanvasNode, portId?: string): unknown {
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

export function mediaPickerItemKey(input: CanvasResourceInput, index: number) {
  return [input.connectionId || input.nodeId, input.sourcePath || '', input.assetId || '', input.url || '', input.text || '', index].join('|')
}

export function mediaPickerOutput(input: CanvasResourceInput) {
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

export function mediaPickerSelections(node: CanvasNode) {
  const persisted = node.metadata?.selectedMediaSelections
  if (Array.isArray(persisted)) {
    const selections = persisted.filter((item): item is Record<string, any> => Boolean(item) && typeof item === 'object')
    if (selections.length) return selections
  }
  const output = node.metadata?.output as Record<string, any> | undefined
  const selection = output?.selection
  return selection && typeof selection === 'object' ? [selection as Record<string, any>] : []
}

export function nodeOutputValue(node: CanvasNode): unknown {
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

export function stringifyNodeValue(value: unknown): string {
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

export function canvasInputType(node: CanvasNode, value: unknown, mappedField = false): CanvasResourceInput['type'] {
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

export function resolveConnectionSourceValue(value: unknown, sourcePath?: string) {
  const normalizedPath = String(sourcePath || '').trim().replace(/^\$\.?/, '')
  if (!normalizedPath) return value
  const segments = (normalizedPath.match(/[^.[\]]+/g) || []) as string[]
  if (!segments.length) return value
  return segments.reduce((current: unknown, segment) => {
    if (current === null || current === undefined || typeof current !== 'object') return undefined
    return (current as Record<string, unknown>)[segment]
  }, value)
}

export function buildCanvasNodeInputs(nodeId: string, document?: CanvasDocument): CanvasResourceInput[] {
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
export function inputReferenceLabel(input: CanvasResourceInput, index: number) {
  if (input.type === 'image') return `image${index + 1}`
  if (input.type === 'video') return `video${index + 1}`
  if (input.type === 'audio') return `audio${index + 1}`
  if (input.type === 'asset') return `asset${index + 1}`
  if (input.type === 'json') return `result${index + 1}`
  return `text${index + 1}`
}

export function selectInputsForPrompt(inputs: CanvasResourceInput[], prompt: string) {
  const ids = Array.from(prompt.matchAll(CONFIG_REFERENCE_PATTERN)).map((match) => match[1]).filter(Boolean)
  if (!ids.length) return inputs
  const selectedNodeIds = new Set(ids)
  // A multiple output (for example media_picker.images) creates several inputs
  // with the same source node ID. Explicit node references must retain all of them.
  return inputs.filter((input) => selectedNodeIds.has(input.nodeId))
}

export function disabledInputNodeIds(node: CanvasNode) {
  const ids = node.metadata?.disabledInputNodeIds
  return Array.isArray(ids) ? ids.map((id) => String(id)).filter(Boolean) : []
}

export function disabledInputConnectionIds(node: CanvasNode) {
  const ids = node.metadata?.disabledInputConnectionIds
  return Array.isArray(ids) ? ids.map((id) => String(id)).filter(Boolean) : []
}

export function selectedInputsForNode(node: CanvasNode, inputs: CanvasResourceInput[], prompt: string) {
  const disabledNodes = new Set(disabledInputNodeIds(node))
  const disabledConnections = new Set(disabledInputConnectionIds(node))
  return selectInputsForPrompt(inputs.filter((input) => !disabledNodes.has(input.nodeId) && !disabledConnections.has(input.connectionId || '')), prompt)
}

export function inputSnapshot(inputs: CanvasResourceInput[]) {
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

export function inputsForTargetPort(inputs: CanvasResourceInput[], targetPortId?: string) {
  if (!targetPortId) return []
  return inputs.filter((input) => input.targetPortId === targetPortId)
}

/* 节点正文口径：文本节点的正文是 content（老 prompt/llm 迁移时已写进 content），
   其余节点仍以 prompt 为主。运行、面板、链路续跑都用这一份，避免两处口径不一致。 */
export function canvasNodeBasePrompt(node: CanvasNode) {
  const meta = node.metadata || {}
  const content = String(meta.content || '').trim()
  if ((node.type === 'text' || node.type === 'content' || node.type === 'note') && content) return content
  /* 视频/音频的 content 是媒体地址，不是提示词；生成提示词只认 prompt，避免把 URL 发给模型。 */
  if (node.type === 'video' || node.type === 'audio') return String(meta.prompt || '').trim()
  return String(meta.prompt || content || meta.searchKeyword || '').trim()
}

export function buildPromptFromInputs(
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

export function referenceAssetIdsFromInputs(inputs: CanvasResourceInput[], prompt: string) {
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

export function referenceImageUrlsFromInputs(inputs: CanvasResourceInput[], prompt: string) {
  return Array.from(new Set(selectInputsForPrompt(inputs, prompt).map((input) => input.url).filter((url): url is string => Boolean(url))))
}

export function referenceImageCollectionFromInputs(inputs: CanvasResourceInput[], prompt: string) {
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

export const PROMPT_REFERENCE_METADATA_KEYS = [
  'promptReferenceId',
  'promptReferenceSourceId',
  'promptReferenceTitle',
  'promptReferenceCategory',
  'promptReferenceSourceUrl',
  'promptReferenceModelGroup',
  'promptReferenceSourceName',
  'promptReferenceImages',
] as const

export function pickPromptReferenceMetadata(meta: Record<string, any>) {
  const picked: Record<string, unknown> = {}
  PROMPT_REFERENCE_METADATA_KEYS.forEach((key) => {
    const value = meta[key]
    if (value !== undefined && value !== null && value !== '') picked[key] = value
  })
  return picked
}

export function summarizeInputs(inputs: CanvasResourceInput[]) {
  return {
    textCount: inputs.filter((input) => input.type === 'text').length,
    imageCount: inputs.filter((input) => input.type === 'image').length,
    assetCount: inputs.filter((input) => input.type === 'asset').length,
    jsonCount: inputs.filter((input) => input.type === 'json').length,
  }
}

export function cloneDocument(document: CanvasDocument): CanvasDocument {
  return JSON.parse(JSON.stringify(document)) as CanvasDocument
}

export type CanvasNodePlacement = Pick<CanvasNode, 'width' | 'height'> & Partial<Pick<CanvasNode, 'type'>>

export function canvasNodeVisualHeight(node: CanvasNodePlacement) {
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

export function canvasNodesOverlap(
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
export function suggestCanvasNodePosition(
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

export function suggestMediaSelectionPosition(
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

export function normalizeCanvasConnection(value: unknown): CanvasConnection | null {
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
export function normalizeCanvasDocument(value: unknown): CanvasDocument | null {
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
export function pruneConnectedImageReferences(document: CanvasDocument): CanvasDocument {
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

export function normalizeCanvasDocumentsResponse(value: any): CanvasDocument[] {
  const items = Array.isArray(value) ? value : (Array.isArray(value?.data) ? value.data : [])
  return items
    .map((item) => normalizeCanvasDocument(item))
    .filter((item): item is CanvasDocument => Boolean(item))
}

export function isRunnableCanvasNode(node: CanvasNode) {
  return ['text', 'content', 'prompt', 'asset', 'image', 'video', 'audio', 'llm', 'platform_search', 'media_picker', 'image_transform', 'image_model', 'image_batch'].includes(node.type)
}

export function buildWorkflowExecutionPlan(document: CanvasDocument | undefined, targetNodeId: string): WorkflowExecutionPlan {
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

export function outputPreview(output: unknown): string {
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
