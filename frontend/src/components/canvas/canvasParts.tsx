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
import {
  CanvasPortDirection,
  CanvasStarterTemplateId,
  CanvasToolbarInfoIcon,
  CanvasAiSplitIcon,
  CANVAS_STARTER_TEMPLATE_MENU,
  CANVAS_NODE_CREATION_MENU,
  STORAGE_KEY,
  REVERSE_PROMPT_MODE_KEY,
  SHOT_RERUN_MESSAGE_KEY,
  AUTO_SNAPSHOT_INTERVAL,
  TextRunMode,
  CONFIG_REFERENCE_PATTERN,
  ConnectorOption,
  WorkflowPlanItem,
  WorkflowExecutionPlan,
  WorkflowTraceStepStatus,
  WorkflowTraceStep,
  WorkflowTrace,
  WorkflowResumeRequest,
  CanvasImageTaskResult,
  CanvasVideoTaskResult,
  PlatformOption,
  AssetOption,
  CanvasAssetKind,
  NodeTemplate,
  NODE_TEMPLATES,
  isImageOutputNode,
  createCanvasConnection,
  createCanvasPortConnection,
  ImageTransformOperation,
  canvasReadableImageUrl,
  loadCanvasImage,
  nowIso,
  readFileAsDataUrl,
  canvasDocumentLocalCacheSize,
  stripLocalImagePayloads,
  createCanvasStarterDocument,
  createDemoDocument,
  normalizeConnectors,
  normalizeImageBackends,
  normalizeVideoBackends,
  normalizePlatforms,
  normalizeAssets,
  assetIdOf,
  assetTitleOf,
  assetTypeOf,
  canvasAssetKindOf,
  mediaKindFromFile,
  mediaKindFromUrl,
  canvasAssetKindLabel,
  canvasAssetKindColor,
  canvasAssetIcon,
  canvasAssetConnectionLabel,
  assetFileUrl,
  assetPreviewOf,
  loadDocuments,
  saveDocuments,
  clonePorts,
  mergeCanvasPorts,
  portsForType,
  canvasNodeMinimumSize,
  normalizeCanvasNode,
  mergePromptIntoTextContent,
  migrateLegacyTextNodes,
  stringField,
  normalizeCanvasSearchEnvelope,
  generationOutputImages,
  nodeOutputForPort,
  mediaPickerItemKey,
  mediaPickerOutput,
  mediaPickerSelections,
  nodeOutputValue,
  stringifyNodeValue,
  canvasInputType,
  resolveConnectionSourceValue,
  buildCanvasNodeInputs,
  inputReferenceLabel,
  selectInputsForPrompt,
  disabledInputNodeIds,
  disabledInputConnectionIds,
  selectedInputsForNode,
  inputSnapshot,
  inputsForTargetPort,
  canvasNodeBasePrompt,
  buildPromptFromInputs,
  referenceAssetIdsFromInputs,
  referenceImageUrlsFromInputs,
  referenceImageCollectionFromInputs,
  PROMPT_REFERENCE_METADATA_KEYS,
  pickPromptReferenceMetadata,
  summarizeInputs,
  cloneDocument,
  CanvasNodePlacement,
  canvasNodeVisualHeight,
  canvasNodesOverlap,
  suggestCanvasNodePosition,
  suggestMediaSelectionPosition,
  normalizeCanvasConnection,
  normalizeCanvasDocument,
  pruneConnectedImageReferences,
  normalizeCanvasDocumentsResponse,
  isRunnableCanvasNode,
  buildWorkflowExecutionPlan,
  outputPreview,
  readImageUrlAsDataUrl,
  transformCanvasImage,
} from '../../components/canvas/canvasHelpers'


const { Text } = Typography

export function canvasNodeIcon(type: CanvasNodeType) {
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

export function canvasNodeRole(type: CanvasNodeType) {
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

export function canvasNodeAccent(type: CanvasNodeType, assetKind?: CanvasAssetKind | '') {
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

export function NodeCardHeader({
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

export function renderImageBatchPrompt(template: string, input: CanvasResourceInput, index: number) {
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

export function imageProvenance(node: CanvasNode, document: CanvasDocument) {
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

export function ImageProvenanceStrip({ node, document }: { node: CanvasNode; document: CanvasDocument }) {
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


export function CanvasEdgePort({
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
export function CanvasEdgePortsRail({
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
export function CanvasShotBadges({ shot }: { shot: { index?: number; duration?: number | null; resolution?: string; framing?: string } | null }) {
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
export type CanvasShotMeta = {
  groupId: string
  index: number
  duration: number | null
  resolution: string
  framing: string
  sourceNodeId: string
}

export function readCanvasShotMeta(node: CanvasNode): CanvasShotMeta | null {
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
export function isCanvasNodeLocked(node: CanvasNode): boolean {
  return Boolean((node.metadata || {}).locked)
}

export function CanvasNodeCard({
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

export function MediaPickerCard({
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
export function InlineImageBackendPicker({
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

export function imageSizeOptionsFor(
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
export function CanvasImageSizePicker({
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

export function GenerationComposerCard({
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

export function GenerationResultRail({ node }: { node: CanvasNode }) {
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

export function NodeInputPills({ inputs }: { inputs: CanvasResourceInput[] }) {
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

export function NodeContractSummary({ node, inputs, compact = false }: { node: CanvasNode; inputs: CanvasResourceInput[]; compact?: boolean }) {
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

export function NodeContractBadge({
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

export function NodeOutputInline({ node, elevated = false }: { node: CanvasNode; elevated?: boolean }) {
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

export function NodeContentSection({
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

export function NodeVariableStrip({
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

export function NodeVariablePanel({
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

export function WorkflowPlanPanel({ plan, running }: { plan: WorkflowExecutionPlan; running?: boolean }) {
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

export function WorkflowTracePanel({ trace }: { trace?: WorkflowTrace }) {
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

export function inputSummaryLabel(summary?: ReturnType<typeof summarizeInputs>) {
  if (!summary) return ''
  const items = [
    summary.textCount ? `文本 ${summary.textCount}` : '',
    summary.imageCount ? `图片 ${summary.imageCount}` : '',
    summary.assetCount ? `素材 ${summary.assetCount}` : '',
    summary.jsonCount ? `结果 ${summary.jsonCount}` : '',
  ].filter(Boolean)
  return items.join(' · ')
}

export function workflowTraceStatusLabel(status: WorkflowTraceStepStatus) {
  if (status === 'success') return '完成'
  if (status === 'error') return '失败'
  if (status === 'running') return '\u8fd0\u884c\u4e2d'
  if (status === 'waiting') return '\u7b49\u5f85\u7ed3\u679c'
  if (status === 'skipped') return '\u8df3\u8fc7'
  return '等待'
}

export function NodeInputInspector({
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

export function NodeInputMappingList({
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

export function ConnectionSourcePathField({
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

export function NodeCapabilityInspector({ node }: { node: CanvasNode }) {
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

export function appendPromptToken(current: string, token: string) {
  const trimmed = current.trimEnd()
  if (!trimmed) return token
  return `${trimmed}\n${token}`
}

export function ReferenceInsertBar({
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

export function NodeOutputInspector({ node }: { node: CanvasNode }) {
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

export function nodeRunTimeLabel(node: CanvasNode) {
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

export function parseDateMs(value: unknown) {
  if (!value) return 0
  const ms = new Date(String(value)).getTime()
  return Number.isFinite(ms) ? ms : 0
}

export function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (minutes < 60) return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分`
  const hours = Math.floor(minutes / 60)
  const minuteRest = minutes % 60
  return minuteRest ? `${hours} 时 ${minuteRest} 分` : `${hours} 时`
}

export function PortList({ title, ports }: { title: string; ports: CanvasPort[] }) {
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

export function CapabilityLine({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12 }}>
      <Text type="secondary">{label}</Text>
      <Text>{value}</Text>
    </div>
  )
}

export function nodeSummary(node: CanvasNode) {
  const meta = node.metadata || {}
  if (meta.error) return String(meta.error)
  if (node.type === 'video' || node.type === 'audio') return String(meta.title || meta.assetTitle || meta.assetId || '等待媒体输入')
  if (meta.output) return outputPreview(meta.output)
  if (node.type === 'asset') return String(meta.assetTitle || meta.assetId || '双击打开配置')
  return canvasNodeBasePrompt(node) || String(meta.connectorName || meta.assetId || '双击打开配置')
}

export function nodeLabel(type: CanvasNodeType) {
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

export function nodeColor(type: CanvasNodeType) {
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

export function nodeStatusMeta(status: string) {
  const map: Record<string, { label: string; color: string }> = {
    ready: { label: '待运行', color: 'rgba(242,238,230,0.42)' },
    running: { label: '运行中', color: '#f0b95a' },
    success: { label: '已输出', color: '#5bd56d' },
    error: { label: '有错误', color: '#ff7875' },
  }
  return map[status] || null
}

export function inputTypeColor(type: CanvasResourceInput['type']) {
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

export function connectorSelectOptions(connectors: ConnectorOption[]) {
  return connectors.map((item) => ({
    value: item.id || item.name || item.model,
    label: item.name || item.model || item.default_model || item.id,
  }))
}

export function imageBackendSelectOptions(backends: ConnectorOption[], capability?: 'text_to_image' | 'image_to_image') {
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
export type VideoCapability = 'text_to_video' | 'image_to_video'

export function videoBackendSelectOptions(backends: ConnectorOption[], capability?: VideoCapability) {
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

export function imageBackendOptionLabel(item: ConnectorOption, model: string) {
  const backendName = item.name || item.provider_label || item.provider || 'image'
  const modelName = model || item.model || item.default_model || 'default'
  return modelName && modelName !== backendName ? `${backendName} / ${modelName}` : backendName
}

export function imageBackendMetadataPatch(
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

export function imageBackendSelectValue(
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
export type CanvasMaskComposite = {
  baseUrl: string
  baseAssetId?: string
  maskUrl: string
  maskAssetId?: string
  width: number
  height: number
}

export function readMaskComposite(meta: Record<string, any> | undefined | null): CanvasMaskComposite | null {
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

export function resolveImageBackendName(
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

export function imageBackendOptionValue(backendName: string, model: string) {
  return `${backendName}::${model || '__default__'}`
}

export function parseImageBackendOptionValue(value: unknown) {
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

export function platformSelectOptions(platforms: PlatformOption[]) {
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

export function inputTypeLabel(type: CanvasResourceInput['type'] | string) {
  const labels: Record<string, string> = {
    text: '文本',
    image: '图片',
    asset: '素材',
    json: '结果',
    any: '任意',
  }
  return labels[type] || type
}

export function dataTypeAccent(type: CanvasResourceInput['type'] | string) {
  const colors: Record<string, string> = {
    text: 'rgba(116,169,255,0.55)',
    image: 'rgba(255,165,116,0.58)',
    asset: 'rgba(128,203,149,0.55)',
    json: 'rgba(132,180,255,0.5)',
    any: 'rgba(242,238,230,0.22)',
  }
  return colors[type] || colors.any
}

export function dataTypeHandleColor(type: CanvasResourceInput['type'] | string) {
  const colors: Record<string, string> = {
    text: '#6fa9ff',
    image: '#ff9d5c',
    asset: '#82cb95',
    json: '#80b4ff',
    any: '#c9c5bd',
  }
  return colors[type] || colors.any
}
