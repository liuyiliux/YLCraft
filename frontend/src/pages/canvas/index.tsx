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
import {
  canvasNodeIcon,
  canvasNodeRole,
  canvasNodeAccent,
  NodeCardHeader,
  renderImageBatchPrompt,
  imageProvenance,
  ImageProvenanceStrip,
  CanvasEdgePort,
  CanvasEdgePortsRail,
  CanvasShotBadges,
  CanvasShotMeta,
  readCanvasShotMeta,
  isCanvasNodeLocked,
  CanvasNodeCard,
  MediaPickerCard,
  InlineImageBackendPicker,
  imageSizeOptionsFor,
  CanvasImageSizePicker,
  GenerationComposerCard,
  GenerationResultRail,
  NodeInputPills,
  NodeContractSummary,
  NodeContractBadge,
  NodeOutputInline,
  NodeContentSection,
  NodeVariableStrip,
  NodeVariablePanel,
  WorkflowPlanPanel,
  WorkflowTracePanel,
  inputSummaryLabel,
  workflowTraceStatusLabel,
  NodeInputInspector,
  NodeInputMappingList,
  ConnectionSourcePathField,
  NodeCapabilityInspector,
  appendPromptToken,
  ReferenceInsertBar,
  NodeOutputInspector,
  nodeRunTimeLabel,
  parseDateMs,
  formatDuration,
  PortList,
  CapabilityLine,
  nodeSummary,
  nodeLabel,
  nodeColor,
  nodeStatusMeta,
  inputTypeColor,
  connectorSelectOptions,
  imageBackendSelectOptions,
  VideoCapability,
  videoBackendSelectOptions,
  imageBackendOptionLabel,
  imageBackendMetadataPatch,
  imageBackendSelectValue,
  CanvasMaskComposite,
  readMaskComposite,
  resolveImageBackendName,
  imageBackendOptionValue,
  parseImageBackendOptionValue,
  platformSelectOptions,
  inputTypeLabel,
  dataTypeAccent,
  dataTypeHandleColor,
} from '../../components/canvas/canvasParts'

const { Text } = Typography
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
