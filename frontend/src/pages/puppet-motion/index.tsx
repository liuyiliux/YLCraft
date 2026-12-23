/**
 * YLCraft — 木偶动图工作台（`/puppet-motion`）
 *
 * 三栏工作台：
 *   左：场照项目库（上传 / 切换 / 删除）
 *   中：实时预览舞台（动效 / 原图 / 干净底图切换 + 对位校准 + 导出结果）
 *   右：工作流面板（拆层配置 / 元素 / 提示词 / 动效 / 对位 / 交付）
 *
 * A 线：一张 cos 场照 → AI 识别可动部位 → 批量抠 RGBA 透明零件 + 补干净底图 →
 * WebGL2 分层叠画 + 阻尼弹簧 → 前端逐帧渲染、后端合成 GIF / WebP / MP4。
 * 与 `/live2d`（真 Live2D 皮套）是两条独立产品线：这里不拆 40 层、不绑骨、不面捕。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Slider,
  Space,
  Switch,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd'
import {
  CloudUploadOutlined,
  DeleteOutlined,
  DownloadOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  ScissorOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { useTheme } from '../../constants/theme'
import { useFullscreenWorkspace } from '../../components/layout/AppLayout'
import PuppetStage, { PuppetStageHandle } from '../../components/puppet/PuppetStage'
import ElementsPanel from './components/ElementsPanel'
import PromptsPanel from './components/PromptsPanel'
import DeliveryPanel from './components/DeliveryPanel'
import * as puppetApi from '../../api/puppetMotion'
import type {
  PuppetCalibration,
  PuppetConnectors,
  PuppetLayer,
  PuppetMotion,
  PuppetProject,
  SavePuppetAssetsResult,
} from '../../api/puppetMotion'

const { Text, Paragraph } = Typography

const STATUS_COLOR: Record<string, string> = {
  draft: 'default',
  splitting: 'processing',
  split: 'cyan',
  rendered: 'success',
  error: 'error',
}

const FALLBACK_PRESETS = [
  { value: 'sway_x', label: '左右摆动' },
  { value: 'sway_y', label: '上下浮动' },
  { value: 'swing', label: '绕锚点摆动' },
  { value: 'pulse', label: '缩放抖动' },
]

const DEFAULT_INCLUDE = ['source', 'base', 'parts', 'output']

function motionFromProject(project: PuppetProject | null): PuppetMotion {
  const raw: any = project?.motion || {}
  return {
    layers: Array.isArray(raw.layers) ? raw.layers : [],
    particles: { enabled: raw.particles?.enabled !== false, count: raw.particles?.count ?? 14 },
    duration: raw.duration ?? 2,
    fps: raw.fps ?? 24,
  }
}

export default function PuppetMotionPage() {
  const { theme: THEME } = useTheme()
  const { fullscreen, toggleFullscreen } = useFullscreenWorkspace()
  const navigate = useNavigate()
  const stageRef = useRef<PuppetStageHandle>(null)

  const [projects, setProjects] = useState<PuppetProject[]>([])
  const [selectedId, setSelectedId] = useState<string>('')
  const [project, setProject] = useState<PuppetProject | null>(null)
  const [draftMotion, setDraftMotion] = useState<PuppetMotion | null>(null)
  const [draftCalibration, setDraftCalibration] = useState<PuppetCalibration>({ layers: {} })
  const [calibrating, setCalibrating] = useState(false)
  const [savingCalibration, setSavingCalibration] = useState(false)
  const [presets, setPresets] = useState(FALLBACK_PRESETS)
  const [connectors, setConnectors] = useState<PuppetConnectors>({ vision: [], image: [] })
  const [visionProvider, setVisionProvider] = useState<string | undefined>(undefined)
  const [imageProvider, setImageProvider] = useState<string | undefined>(undefined)
  const [baseProvider, setBaseProvider] = useState<string | undefined>(undefined)
  const [basePromptExtra, setBasePromptExtra] = useState('')

  const [listLoading, setListLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [splitting, setSplitting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportNote, setExportNote] = useState('')
  const [activeTab, setActiveTab] = useState('split')
  const [stageView, setStageView] = useState<'motion' | 'source' | 'base'>('motion')
  const [selectedLayerId, setSelectedLayerId] = useState<string>('')
  const [include, setInclude] = useState<string[]>(DEFAULT_INCLUDE)
  const [savingAssets, setSavingAssets] = useState(false)
  const [lastSaved, setLastSaved] = useState<SavePuppetAssetsResult | null>(null)

  const okLayers = useMemo<PuppetLayer[]>(
    () => (project?.layers || []).filter((layer) => layer.status === 'ok' && layer.part_url),
    [project],
  )
  // 把视觉分析里的部位描述合并进 layer，元素面板 tooltip 能直接看到
  const displayLayers = useMemo<PuppetLayer[]>(() => {
    const analysisLayers = project?.analysis?.layers || {}
    return (project?.layers || []).map((layer) => ({
      ...layer,
      description:
        layer.description ||
        analysisLayers[layer.kind]?.description ||
        analysisLayers[layer.id]?.description ||
        '',
    }))
  }, [project])
  const analysis = project?.analysis
  const analysisFailed = Boolean(analysis && analysis.ok === false && analysis.reason)
  const stageLayers = useMemo(
    () => okLayers.map((layer) => ({ layer_id: layer.id, partUrl: layer.part_url as string })),
    [okLayers],
  )
  const selectedLayer = useMemo(
    () => displayLayers.find((l) => l.id === selectedLayerId) || null,
    [displayLayers, selectedLayerId],
  )

  const refreshList = async (selectFirst = false) => {
    setListLoading(true)
    try {
      const data = await puppetApi.listPuppetProjects(1, 50)
      setProjects(data.items)
      if (selectFirst && data.items.length && !selectedId) {
        selectProject(data.items[0])
      }
    } catch (err: any) {
      message.error(err?.message || '加载项目列表失败')
    } finally {
      setListLoading(false)
    }
  }

  useEffect(() => {
    void refreshList(true)
    puppetApi
      .getPuppetPresets()
      .then((data) => {
        if (data.motion_presets?.length) setPresets(data.motion_presets)
      })
      .catch(() => undefined)
    puppetApi
      .getPuppetConnectors()
      .then((data) => setConnectors(data))
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const selectProject = (target: PuppetProject) => {
    setSelectedId(target.id)
    setProject(target)
    setDraftMotion(motionFromProject(target))
    setDraftCalibration(target.calibration || { layers: {} })
    setCalibrating(false)
    setExportNote('')
    setSelectedLayerId('')
    setStageView('motion')
    setLastSaved(null)
    setActiveTab((target.layers || []).some((l) => l.status === 'ok') ? 'elements' : 'split')
  }

  const handleUpload = async (file: File) => {
    setUploading(true)
    try {
      const created = await puppetApi.createPuppetProject(file)
      setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)])
      selectProject(created)
      setActiveTab('split')
      message.success('已创建，点「AI 拆层」开始')
    } catch (err: any) {
      message.error(err?.message || '上传失败')
    } finally {
      setUploading(false)
    }
    return false
  }

  const handleSplit = async () => {
    if (!project) return
    setSplitting(true)
    setExportNote('')
    setLastSaved(null)
    try {
      const updated = await puppetApi.splitPuppetProject(project.id, {
        provider: imageProvider,
        visionProvider,
        baseProvider,
        basePromptExtra,
      })
      setProject(updated)
      setDraftMotion(motionFromProject(updated))
      setDraftCalibration(updated.calibration || { layers: {} })
      setCalibrating(false)
      setProjects((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
      const okCount = updated.layers.filter((layer) => layer.status === 'ok').length
      if (okCount > 0) {
        setActiveTab('elements')
        message.success(`拆出 ${okCount} 个部位，可以在右侧调元素、动效与提示词`)
      } else {
        message.warning(updated.error_message || '所有部位都没拆出来')
      }
    } catch (err: any) {
      message.error(err?.message || '拆层失败')
      // 失败后把项目最新状态拉回来，页面能显示后端记录的错误原因（而不是停在旧状态）
      try {
        const fresh = await puppetApi.getPuppetProject(project.id)
        setProject(fresh)
        setProjects((prev) => prev.map((item) => (item.id === fresh.id ? fresh : item)))
      } catch {
        // 忽略刷新失败
      }
    } finally {
      setSplitting(false)
    }
  }

  const handleDelete = async (id: string) => {
    try {
      await puppetApi.deletePuppetProject(id)
      const rest = projects.filter((item) => item.id !== id)
      setProjects(rest)
      if (selectedId === id) {
        if (rest.length) selectProject(rest[0])
        else {
          setSelectedId('')
          setProject(null)
          setDraftMotion(null)
        }
      }
    } catch (err: any) {
      message.error(err?.message || '删除失败')
    }
  }

  const patchLayerMotion = (layerId: string, patch: Partial<PuppetMotion['layers'][number]>) => {
    setDraftMotion((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        layers: prev.layers.map((item) => (item.layer_id === layerId ? { ...item, ...patch } : item)),
      }
    })
  }

  const patchMotion = (patch: Partial<PuppetMotion>) => {
    setDraftMotion((prev) => (prev ? { ...prev, ...patch } : prev))
  }

  const patchCalibration = (
    layerId: string,
    patch: Partial<{
      x: number
      y: number
      scale: number
      rotation: number
      anchor_x: number
      anchor_y: number
    }>,
  ) => {
    setDraftCalibration((prev) => {
      const current = prev.layers?.[layerId] || {}
      return {
        ...prev,
        layers: {
          ...(prev.layers || {}),
          [layerId]: {
            x: 0,
            y: 0,
            scale: 1,
            rotation: 0,
            ...current,
            ...patch,
          },
        },
      }
    })
  }

  const handleSaveCalibration = async () => {
    if (!project) return
    setSavingCalibration(true)
    try {
      const updated = await puppetApi.updatePuppetCalibration(
        project.id,
        draftCalibration.layers || {},
      )
      setProject(updated)
      setDraftCalibration(updated.calibration || { layers: {} })
      setProjects((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
      message.success('对位已保存')
    } catch (err: any) {
      message.error(err?.message || '保存对位失败')
    } finally {
      setSavingCalibration(false)
    }
  }

  const handleExport = async () => {
    if (!project || !draftMotion) return
    if (!okLayers.length) {
      message.warning('请先完成拆层')
      return
    }
    setExporting(true)
    setExportNote('保存动效与对位配置…')
    try {
      const calibrationChanged =
        JSON.stringify(draftCalibration.layers || {}) !==
        JSON.stringify(project.calibration?.layers || {})
      await Promise.all([
        puppetApi.updatePuppetMotion(project.id, draftMotion),
        ...(calibrationChanged
          ? [puppetApi.updatePuppetCalibration(project.id, draftCalibration.layers || {})]
          : []),
      ])
      const fps = Number(draftMotion.fps) || 24
      const duration = Number(draftMotion.duration) || 2
      setExportNote(`逐帧渲染 ${Math.round(fps * duration)} 帧…`)
      const frames = await stageRef.current!.captureFrames(fps, duration)
      setExportNote(`上传 ${frames.length} 帧并合成 GIF / WebP / MP4…`)
      const rendered = await puppetApi.renderPuppetProject(project.id, frames, fps)
      setProject(rendered)
      setProjects((prev) => prev.map((item) => (item.id === rendered.id ? rendered : item)))
      setDraftMotion(motionFromProject(rendered))
      message.success('导出完成，可在「交付」页下载或保存到素材库')
    } catch (err: any) {
      message.error(err?.message || '导出失败')
    } finally {
      setExporting(false)
      setExportNote('')
    }
  }

  const handleSaveToAssets = async (
    categories?: string[],
  ): Promise<SavePuppetAssetsResult | null> => {
    if (!project) return null
    setSavingAssets(true)
    try {
      const res = await puppetApi.savePuppetProjectToAssets(project.id, categories || include)
      setLastSaved(res)
      return res
    } catch (err: any) {
      message.error(err?.message || '保存到素材库失败')
      return null
    } finally {
      setSavingAssets(false)
    }
  }

  /** 下游入口：先把产物入库，确保画布 / 智能体里能引用，再跳转 */
  const handleHandoff = async (target: '/canvas' | '/agent') => {
    if (!project) return
    const res = await handleSaveToAssets(DEFAULT_INCLUDE)
    if (!res) return
    if (res.saved_count > 0) {
      message.success(`已存 ${res.saved_count} 项到素材库，过去后从素材库选取即可`)
    } else {
      message.info('已打开，先完成拆层后把产物存进素材库即可引用')
    }
    navigate(target)
  }

  const renderMotionControls = () => {
    if (!draftMotion) return null
    return (
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        {okLayers.map((layer) => {
          const motion = draftMotion.layers.find((item) => item.layer_id === layer.id)
          if (!motion) return null
          return (
            <Card
              key={layer.id}
              size="small"
              title={
                <Space size={6}>
                  <span>{layer.label}</span>
                  <Tag color="cyan">覆盖率 {((layer.coverage ?? 0) * 100).toFixed(1)}%</Tag>
                </Space>
              }
            >
              <Row gutter={[12, 6]} align="middle">
                <Col span={8}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    动效
                  </Text>
                  <Select
                    size="small"
                    style={{ width: '100%' }}
                    value={motion.preset}
                    options={presets}
                    onChange={(value) => patchLayerMotion(layer.id, { preset: value })}
                  />
                </Col>
                <Col span={8}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    幅度 {motion.amplitude}
                    {motion.preset === 'swing' ? '°' : 'px'}
                  </Text>
                  <Slider
                    min={0}
                    max={40}
                    step={1}
                    value={motion.amplitude}
                    onChange={(value) => patchLayerMotion(layer.id, { amplitude: value })}
                  />
                </Col>
                <Col span={8}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    速度 {motion.speed}x
                  </Text>
                  <Slider
                    min={0.05}
                    max={2}
                    step={0.05}
                    value={motion.speed}
                    onChange={(value) => patchLayerMotion(layer.id, { speed: value })}
                  />
                </Col>
              </Row>
            </Card>
          )
        })}

        <Space wrap size={16}>
          <Space size={6}>
            <Text style={{ fontSize: 12 }}>星光粒子</Text>
            <Switch
              size="small"
              checked={draftMotion.particles?.enabled !== false}
              onChange={(checked) =>
                patchMotion({
                  particles: {
                    enabled: checked,
                    count: draftMotion.particles?.count ?? 14,
                  },
                })
              }
            />
          </Space>
          <Space size={6}>
            <Text style={{ fontSize: 12 }}>粒子数量</Text>
            <Slider
              style={{ width: 110 }}
              min={0}
              max={40}
              value={draftMotion.particles?.count ?? 14}
              disabled={draftMotion.particles?.enabled === false}
              onChange={(value) =>
                patchMotion({
                  particles: { enabled: draftMotion.particles?.enabled !== false, count: value },
                })
              }
            />
          </Space>
          <Space size={6}>
            <Text style={{ fontSize: 12 }}>循环时长</Text>
            <Slider
              style={{ width: 110 }}
              min={1}
              max={6}
              step={0.5}
              value={draftMotion.duration ?? 2}
              onChange={(value) => patchMotion({ duration: value })}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              {Number(draftMotion.duration ?? 2).toFixed(1)}s
            </Text>
          </Space>
        </Space>
      </Space>
    )
  }

  const renderSplitTab = () => (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <Paragraph type="secondary" style={{ fontSize: 12, margin: 0, lineHeight: 1.6 }}>
        视觉模型列出可动部位 → 一次请求批量抠出 RGBA 透明零件（不合格的自动单抠补齐）→
        补一张去掉可动部位的干净底图（被内容安全拦下会自动切 gpt-image-2 兜底）。正常 2~4 层约 2~3 次调用。
      </Paragraph>
      <Row gutter={[8, 8]}>
        <Col xs={24}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            视觉分析 LLM
          </Text>
          <Select
            allowClear
            size="small"
            style={{ width: '100%' }}
            placeholder="自动（优先支持视觉的 LLM）"
            value={visionProvider}
            onChange={setVisionProvider}
            notFoundContent="没有启用且勾选「支持视觉输入」的 LLM 连接器"
            options={connectors.vision.map((item) => ({
              value: item.name,
              label: item.model ? `${item.name} · ${item.model}` : item.name,
            }))}
          />
        </Col>
        <Col xs={24}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            拆图图像模型
          </Text>
          <Select
            allowClear
            size="small"
            style={{ width: '100%' }}
            placeholder="自动（优先 Banana）"
            value={imageProvider}
            onChange={setImageProvider}
            notFoundContent="没有启用的图像连接器"
            options={connectors.image.map((item) => ({
              value: item.name,
              label: item.model ? `${item.name} · ${item.model}` : item.name,
            }))}
          />
        </Col>
        <Col xs={24}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            底图补全模型
          </Text>
          <Select
            allowClear
            size="small"
            style={{ width: '100%' }}
            placeholder="自动（被拦自动切 gpt-image-2）"
            value={baseProvider}
            onChange={setBaseProvider}
            notFoundContent="没有启用的图像连接器"
            options={connectors.image.map((item) => ({
              value: item.name,
              label: item.model ? `${item.name} · ${item.model}` : item.name,
            }))}
          />
        </Col>
      </Row>
      <Button
        block
        type="primary"
        icon={<ScissorOutlined />}
        loading={splitting}
        onClick={() => void handleSplit()}
        disabled={splitting}
      >
        {splitting ? 'AI 拆层中（请稍等…）' : okLayers.length ? '重新 AI 拆层' : 'AI 拆层'}
      </Button>

      {!!displayLayers.length && (
        <div>
          <Text strong style={{ fontSize: 13 }}>
            部位识别结果
          </Text>
          <Space wrap size={6} style={{ marginTop: 6 }}>
            {displayLayers.map((layer) => (
              <Tag
                key={layer.id}
                color={layer.status === 'ok' ? 'cyan' : layer.status === 'absent' ? 'default' : 'orange'}
                title={[layer.message, layer.description].filter(Boolean).join('\n')}
              >
                {layer.label}
                {layer.status === 'ok'
                  ? ` · ${((layer.coverage ?? 0) * 100).toFixed(1)}%`
                  : layer.status === 'absent'
                    ? ' · 无此部位'
                    : ' · 未拆出'}
              </Tag>
            ))}
          </Space>
        </div>
      )}
      {analysis?.suitable === false && (
        <Alert
          type="warning"
          showIcon
          message={`视觉分析：这张图不太适合做动图${analysis.reason ? `（${analysis.reason}）` : ''}`}
        />
      )}
      {analysisFailed && analysis?.suitable !== false && (
        <Alert type="info" showIcon message={analysis?.reason || '视觉分析不可用，已按默认部位继续'} />
      )}
      {project?.base_status === 'fallback' && (
        <Alert
          type="warning"
          showIcon
          message={project.base_message || '底图补全失败，暂用原图作底，移动时可能有残影'}
        />
      )}
      {project?.base_status === 'ok' && (
        <Text type="secondary" style={{ fontSize: 12 }}>
          干净底图已补全：{project.base_message}
        </Text>
      )}
    </Space>
  )

  const renderCalibrationControls = () => {
    if (!draftMotion) return null
    return (
      <Space direction="vertical" size={10} style={{ width: '100%' }}>
        <Space>
          <Switch
            size="small"
            checked={calibrating}
            onChange={(checked) => {
              setCalibrating(checked)
              if (checked) {
                setStageView('motion')
                stageRef.current?.pause()
              }
            }}
          />
          <Text style={{ fontSize: 12 }}>对位校准（叠 45% 原图参考线）</Text>
          {calibrating && (
            <Button size="small" loading={savingCalibration} onClick={() => void handleSaveCalibration()}>
              保存对位
            </Button>
          )}
        </Space>
        {calibrating &&
          okLayers.map((layer) => {
            const cal = draftCalibration.layers?.[layer.id] || {}
            const x = Number(cal.x ?? 0)
            const y = Number(cal.y ?? 0)
            const scale = Number(cal.scale ?? 1)
            const rotation = Number(cal.rotation ?? 0)
            const anchorX = Number(cal.anchor_x ?? layer.anchor?.[0] ?? 0.5)
            const anchorY = Number(cal.anchor_y ?? layer.anchor?.[1] ?? 0.5)
            return (
              <Card key={layer.id} size="small" title={layer.label}>
                <Row gutter={[12, 4]} align="middle">
                  <Col span={12}>
                    <Text type="secondary" style={{ fontSize: 12 }}>左右 X {x.toFixed(0)}px</Text>
                    <Slider min={-120} max={120} step={1} value={x} onChange={(v) => patchCalibration(layer.id, { x: v })} />
                  </Col>
                  <Col span={12}>
                    <Text type="secondary" style={{ fontSize: 12 }}>上下 Y {y.toFixed(0)}px</Text>
                    <Slider min={-120} max={120} step={1} value={y} onChange={(v) => patchCalibration(layer.id, { y: v })} />
                  </Col>
                  <Col span={12}>
                    <Text type="secondary" style={{ fontSize: 12 }}>缩放 {scale.toFixed(2)}×</Text>
                    <Slider min={0.8} max={1.25} step={0.01} value={scale} onChange={(v) => patchCalibration(layer.id, { scale: v })} />
                  </Col>
                  <Col span={12}>
                    <Text type="secondary" style={{ fontSize: 12 }}>旋转 {rotation.toFixed(0)}°</Text>
                    <Slider min={-30} max={30} step={1} value={rotation} onChange={(v) => patchCalibration(layer.id, { rotation: v })} />
                  </Col>
                  <Col span={12}>
                    <Text type="secondary" style={{ fontSize: 12 }}>锚点 X {(anchorX * 100).toFixed(0)}%</Text>
                    <Slider min={0} max={1} step={0.01} value={anchorX} onChange={(v) => patchCalibration(layer.id, { anchor_x: v })} />
                  </Col>
                  <Col span={12}>
                    <Text type="secondary" style={{ fontSize: 12 }}>锚点 Y {(anchorY * 100).toFixed(0)}%</Text>
                    <Slider min={0} max={1} step={0.01} value={anchorY} onChange={(v) => patchCalibration(layer.id, { anchor_y: v })} />
                  </Col>
                </Row>
              </Card>
            )
          })}
      </Space>
    )
  }

  const outputs = project?.outputs || {}
  const tabItems = [
    { key: 'split', label: '拆层', children: renderSplitTab() },
    {
      key: 'elements',
      label: '元素',
      children: project ? (
        <ElementsPanel
          layers={displayLayers}
          baseImageUrl={project.base_image_url || project.source_image_url}
          baseStatus={project.base_status}
          baseMessage={project.base_message}
          selectedLayerId={selectedLayerId}
          onSelectLayer={setSelectedLayerId}
          onSaveParts={() => handleSaveToAssets(['parts'])}
          savingAssets={savingAssets}
        />
      ) : null,
    },
    {
      key: 'prompts',
      label: '提示词',
      children: (
        <PromptsPanel
          steps={project?.prompts || []}
          basePromptExtra={basePromptExtra}
          onBasePromptExtraChange={setBasePromptExtra}
          onResplit={() => void handleSplit()}
          splitting={splitting}
        />
      ),
    },
    { key: 'motion', label: '动效', children: renderMotionControls() },
    { key: 'calibration', label: '对位', children: renderCalibrationControls() },
    {
      key: 'delivery',
      label: '交付',
      children: project ? (
        <DeliveryPanel
          project={project}
          include={include}
          onIncludeChange={setInclude}
          onSaveToAssets={() => handleSaveToAssets()}
          savingAssets={savingAssets}
          lastSaved={lastSaved}
          exporting={exporting}
          exportNote={exportNote}
          onExport={() => void handleExport()}
          onSendToCanvas={() => void handleHandoff('/canvas')}
          onSendToAgent={() => void handleHandoff('/agent')}
        />
      ) : null,
    },
  ]

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: fullscreen ? '100vh' : 'calc(100vh - 84px)',
        minHeight: 620,
        padding: fullscreen ? '12px 16px' : '0 0 8px',
        gap: 10,
      }}
    >
      {/* 顶部工具条 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          padding: '10px 16px',
          background: THEME.bgCard,
          border: `1px solid ${THEME.borderLight}`,
          borderRadius: THEME.radiusMD,
        }}
      >
        <Space size={10} wrap>
          <Text strong style={{ fontSize: 17 }}>
            木偶动图工作台
          </Text>
          {project && (
            <>
              <Tag color={STATUS_COLOR[project.status] || 'default'}>{project.status_label}</Tag>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {project.name} · {project.width}×{project.height} · {okLayers.length} 个可动零件
              </Text>
            </>
          )}
        </Space>
        <Space size={8} wrap>
          <Button
            size="small"
            icon={fullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
            onClick={toggleFullscreen}
            title={fullscreen ? '退出全屏工作台' : '全屏工作台'}
          />
          <Button
            size="small"
            icon={<ScissorOutlined />}
            loading={splitting}
            disabled={!project || splitting}
            onClick={() => void handleSplit()}
          >
            {splitting ? '拆层中…' : okLayers.length ? '重新拆层' : 'AI 拆层'}
          </Button>
          <Button
            size="small"
            type="primary"
            icon={<ThunderboltOutlined />}
            loading={exporting}
            disabled={!okLayers.length || exporting}
            onClick={() => void handleExport()}
          >
            {exporting ? '导出中…' : '导出动图'}
          </Button>
        </Space>
      </div>

      {project?.error_message && project.status === 'error' && (
        <Alert type="warning" showIcon message={project.error_message} />
      )}

      {/* 三栏主体 */}
      <div style={{ display: 'flex', flex: 1, minHeight: 0, gap: 10 }}>
        {/* 左：场照项目库 */}
        <div
          style={{
            width: 220,
            flexShrink: 0,
            display: 'flex',
            flexDirection: 'column',
            background: THEME.bgCard,
            border: `1px solid ${THEME.borderLight}`,
            borderRadius: THEME.radiusMD,
            padding: 12,
            overflow: 'hidden',
          }}
        >
          <Space style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <Text strong style={{ fontSize: 13 }}>我的场照</Text>
            <Upload
              accept="image/png,image/jpeg,image/webp"
              showUploadList={false}
              beforeUpload={(file) => {
                void handleUpload(file as unknown as File)
                return false
              }}
            >
              <Button type="primary" size="small" icon={<CloudUploadOutlined />} loading={uploading}>
                新建
              </Button>
            </Upload>
          </Space>
          <div style={{ flex: 1, overflowY: 'auto' }}>
            {listLoading && !projects.length ? (
              <Text type="secondary" style={{ fontSize: 12 }}>加载中…</Text>
            ) : !projects.length ? (
              <Empty description="点「新建」上传场照" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                {projects.map((item) => {
                  const active = item.id === selectedId
                  return (
                    <div
                      key={item.id}
                      onClick={() => selectProject(item)}
                      style={{
                        display: 'flex',
                        gap: 8,
                        alignItems: 'center',
                        padding: 6,
                        borderRadius: 8,
                        cursor: 'pointer',
                        border: `1px solid ${active ? THEME.primary : THEME.borderLight}`,
                        background: active ? THEME.primaryAlpha(0.06) : 'transparent',
                      }}
                    >
                      <img
                        src={item.source_image_url}
                        alt={item.name}
                        style={{
                          width: 40,
                          height: 52,
                          objectFit: 'cover',
                          borderRadius: 6,
                          flexShrink: 0,
                          background: '#111',
                        }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            color: THEME.textPrimary,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {item.name}
                        </div>
                        <Tag color={STATUS_COLOR[item.status] || 'default'} style={{ marginTop: 4, fontSize: 10 }}>
                          {item.status_label}
                        </Tag>
                      </div>
                      <Popconfirm
                        title="删除这个项目？"
                        onConfirm={(event) => {
                          event?.stopPropagation()
                          void handleDelete(item.id)
                        }}
                        onCancel={(event) => event?.stopPropagation()}
                      >
                        <Button
                          size="small"
                          type="text"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={(event) => event.stopPropagation()}
                        />
                      </Popconfirm>
                    </div>
                  )
                })}
              </Space>
            )}
          </div>
        </div>

        {/* 中：预览舞台 */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            background: THEME.bgCard,
            border: `1px solid ${THEME.borderLight}`,
            borderRadius: THEME.radiusMD,
            padding: 14,
            overflowY: 'auto',
          }}
        >
          {!project || !draftMotion ? (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Empty description="先在左边选一张场照，或点「新建」上传" />
            </div>
          ) : (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <Space style={{ width: '100%', justifyContent: 'space-between' }} wrap>
                <Segmented
                  size="small"
                  value={stageView}
                  onChange={(v) => setStageView(v as 'motion' | 'source' | 'base')}
                  options={[
                    { label: '动效预览', value: 'motion' },
                    { label: '原图', value: 'source' },
                    { label: '干净底图', value: 'base' },
                  ]}
                />
                <Space size={6}>
                  <Switch
                    size="small"
                    checked={calibrating}
                    onChange={(checked) => {
                      setCalibrating(checked)
                      if (checked) {
                        setStageView('motion')
                        stageRef.current?.pause()
                      }
                    }}
                  />
                  <Text style={{ fontSize: 12 }}>对位参考线</Text>
                  {calibrating && (
                    <Button size="small" loading={savingCalibration} onClick={() => void handleSaveCalibration()}>
                      保存对位
                    </Button>
                  )}
                </Space>
              </Space>

              {stageView === 'motion' && (
                <PuppetStage
                  ref={stageRef}
                  sourceUrl={project.base_image_url || project.source_image_url}
                  originalUrl={project.source_image_url}
                  layers={stageLayers}
                  motion={draftMotion}
                  calibration={draftCalibration}
                  overlayOriginal={calibrating}
                />
              )}
              {stageView === 'source' && (
                <img
                  src={project.source_image_url}
                  alt="原图"
                  style={{ width: '100%', maxHeight: 520, objectFit: 'contain', borderRadius: 10, background: '#0b0b0e' }}
                />
              )}
              {stageView === 'base' && (
                project.base_image_url ? (
                  <img
                    src={project.base_image_url}
                    alt="干净底图"
                    style={{ width: '100%', maxHeight: 520, objectFit: 'contain', borderRadius: 10, background: '#0b0b0e' }}
                  />
                ) : (
                  <Empty description="干净底图会在拆层时生成" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                )
              )}

              {/* 选中元素速览 */}
              {selectedLayer && (
                <div
                  style={{
                    display: 'flex',
                    gap: 12,
                    alignItems: 'center',
                    padding: 10,
                    borderRadius: 8,
                    border: `1px solid ${THEME.primary}`,
                    background: THEME.primaryAlpha(0.05),
                  }}
                >
                  {selectedLayer.part_url ? (
                    <img
                      src={selectedLayer.part_url}
                      alt={selectedLayer.label}
                      style={{ width: 56, height: 56, objectFit: 'contain', background: 'repeating-conic-gradient(rgba(140,140,150,0.22) 0% 25%, transparent 0% 50%) 50% / 10px 10px', borderRadius: 6 }}
                    />
                  ) : null}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Space size={6}>
                      <Text strong style={{ fontSize: 13 }}>{selectedLayer.label}</Text>
                      {selectedLayer.status === 'ok' ? (
                        <Tag color="cyan">覆盖率 {((selectedLayer.coverage ?? 0) * 100).toFixed(1)}%</Tag>
                      ) : (
                        <Tag color="orange">{selectedLayer.message || '未拆出'}</Tag>
                      )}
                    </Space>
                    <div style={{ fontSize: 11, color: THEME.textSecondary, marginTop: 3 }}>
                      {selectedLayer.description || '—'}
                    </div>
                  </div>
                  {selectedLayer.part_url && (
                    <Button size="small" icon={<DownloadOutlined />} href={selectedLayer.part_url} target="_blank">
                      下载零件
                    </Button>
                  )}
                </div>
              )}

              {/* 导出结果条 */}
              {(outputs.gif_url || outputs.webp_url || outputs.mp4_url) && (
                <div
                  style={{
                    borderTop: `1px solid ${THEME.borderLight}`,
                    paddingTop: 12,
                  }}
                >
                  <Space style={{ width: '100%', justifyContent: 'space-between' }} wrap>
                    <Text strong style={{ fontSize: 13 }}>已导出动图</Text>
                    <Space wrap size={6}>
                      {outputs.gif_url && <Button size="small" icon={<DownloadOutlined />} href={outputs.gif_url} target="_blank">GIF</Button>}
                      {outputs.webp_url && <Button size="small" icon={<DownloadOutlined />} href={outputs.webp_url} target="_blank">WebP</Button>}
                      {outputs.mp4_url && <Button size="small" icon={<DownloadOutlined />} href={outputs.mp4_url} target="_blank">MP4</Button>}
                    </Space>
                  </Space>
                  <img
                    src={outputs.gif_url || outputs.webp_url}
                    alt="动图预览"
                    style={{ width: '100%', maxHeight: 240, objectFit: 'contain', borderRadius: 8, background: '#0b0b0e', marginTop: 8 }}
                  />
                  {!!outputs.frames && (
                    <Text type="secondary" style={{ fontSize: 11 }}>
                      共 {outputs.frames} 帧 · {outputs.fps} FPS
                    </Text>
                  )}
                </div>
              )}
              {exporting && <Alert type="info" showIcon message={exportNote || '正在导出…'} />}
            </Space>
          )}
        </div>

        {/* 右：工作流面板 */}
        <div
          style={{
            width: 380,
            flexShrink: 0,
            background: THEME.bgCard,
            border: `1px solid ${THEME.borderLight}`,
            borderRadius: THEME.radiusMD,
            padding: '8px 12px 12px',
            overflowY: 'auto',
          }}
        >
          {!project ? (
            <div style={{ padding: '32px 0', textAlign: 'center' }}>
              <Text type="secondary" style={{ fontSize: 12 }}>选一张场照后开启工作台</Text>
            </div>
          ) : (
            <Tabs
              size="small"
              activeKey={activeTab}
              onChange={setActiveTab}
              items={tabItems}
              destroyOnHidden={false}
            />
          )}
        </div>
      </div>
    </div>
  )
}
