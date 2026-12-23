/**
 * YLCraft — 木偶动图（`/puppet-motion`）
 *
 * A 线：一张 cos 场照 → AI 按部位拆蒙版（前发 / 饰品 / 衣摆）→
 * 套动效（左右摆动 / 上下浮动 / 缩放抖动 + 星光粒子）→ WebGL2 实时预览 →
 * 前端逐帧渲染、后端合成 GIF / WebP / MP4。
 *
 * 与 `/live2d`（真 Live2D 皮套，实验）是两条独立产品线：这里不拆 40 层、不绑骨、不面捕。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Popconfirm,
  Row,
  Select,
  Slider,
  Space,
  Switch,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd'
import {
  CloudUploadOutlined,
  DeleteOutlined,
  DownloadOutlined,
  ScissorOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { useTheme } from '../../constants/theme'
import PuppetStage, { PuppetStageHandle } from '../../components/puppet/PuppetStage'
import * as puppetApi from '../../api/puppetMotion'
import type {
  PuppetCalibration,
  PuppetConnectors,
  PuppetLayer,
  PuppetMotion,
  PuppetProject,
} from '../../api/puppetMotion'

const { Text, Title, Paragraph } = Typography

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

  const [listLoading, setListLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [splitting, setSplitting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportNote, setExportNote] = useState('')

  const okLayers = useMemo<PuppetLayer[]>(
    () => (project?.layers || []).filter((layer) => layer.status === 'ok' && layer.part_url),
    [project],
  )
  const fallbackLayers = useMemo<PuppetLayer[]>(
    () => (project?.layers || []).filter((layer) => layer.status === 'fallback'),
    [project],
  )
  const analysis = project?.analysis
  const analysisFailed = Boolean(analysis && analysis.ok === false && analysis.reason)
  const stageLayers = useMemo(
    () => okLayers.map((layer) => ({ layer_id: layer.id, partUrl: layer.part_url as string })),
    [okLayers],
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
  }

  const handleUpload = async (file: File) => {
    setUploading(true)
    try {
      const created = await puppetApi.createPuppetProject(file)
      setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)])
      selectProject(created)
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
    try {
      const updated = await puppetApi.splitPuppetProject(project.id, {
        provider: imageProvider,
        visionProvider,
        baseProvider,
      })
      setProject(updated)
      setDraftMotion(motionFromProject(updated))
      setDraftCalibration(updated.calibration || { layers: {} })
      setCalibrating(false)
      setProjects((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
      const okCount = updated.layers.filter((layer) => layer.status === 'ok').length
      if (okCount > 0) {
        message.success(`拆出 ${okCount} 个部位，可以调动效了`)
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
      // 动效 / 对位并行保存；对位没改过就不重复发请求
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
      message.success('导出完成')
    } catch (err: any) {
      message.error(err?.message || '导出失败')
    } finally {
      setExporting(false)
      setExportNote('')
    }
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

  const outputs = project?.outputs || {}

  return (
    <div style={{ padding: '24px 28px', maxWidth: 1440, margin: '0 auto' }}>
      <Space direction="vertical" size={4} style={{ marginBottom: 16 }}>
        <Title level={3} style={{ margin: 0 }}>
          木偶动图
        </Title>
        <Paragraph type="secondary" style={{ margin: 0, maxWidth: 880 }}>
          把一张 cos 场照做成会动的循环动图：AI 自己识别画面里的可动部位（刘海 / 发束 / 饰品 / 衣摆 / 兽耳 / 尾巴…），
          逐层抠成透明零件并补出干净底图，前端把零件分层叠在底图上、由阻尼弹簧各自摆动（可调对位 / 旋转 / 锚点），
          再叠星光粒子，最后导出 GIF / WebP / MP4。圈内也叫「live2d 动图 / 木偶动画」——不绑骨、不面捕。
        </Paragraph>
      </Space>

      <Row gutter={16}>
        {/* 左：项目列表 */}
        <Col xs={24} md={7} lg={6}>
          <Card
            size="small"
            title="我的场照"
            extra={
              <Upload
                accept="image/png,image/jpeg,image/webp"
                showUploadList={false}
                beforeUpload={(file) => {
                  void handleUpload(file as unknown as File)
                  return false
                }}
              >
                <Button
                  type="primary"
                  size="small"
                  icon={<CloudUploadOutlined />}
                  loading={uploading}
                >
                  新建
                </Button>
              </Upload>
            }
          >
            {listLoading && !projects.length ? (
              <Text type="secondary">加载中…</Text>
            ) : !projects.length ? (
              <Empty description="点「新建」上传一张场照" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Space direction="vertical" size={8} style={{ width: '100%', maxHeight: 560, overflowY: 'auto' }}>
                {projects.map((item) => {
                  const active = item.id === selectedId
                  return (
                    <div
                      key={item.id}
                      onClick={() => selectProject(item)}
                      style={{
                        display: 'flex',
                        gap: 10,
                        alignItems: 'center',
                        padding: 6,
                        borderRadius: 8,
                        cursor: 'pointer',
                        border: `1px solid ${active ? THEME.primary : THEME.borderLight}`,
                      }}
                    >
                      <img
                        src={item.source_image_url}
                        alt={item.name}
                        style={{
                          width: 44,
                          height: 56,
                          objectFit: 'cover',
                          borderRadius: 6,
                          flexShrink: 0,
                          background: '#111',
                        }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 13,
                            fontWeight: 600,
                            color: THEME.textPrimary,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {item.name}
                        </div>
                        <Tag color={STATUS_COLOR[item.status] || 'default'} style={{ marginTop: 4 }}>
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
          </Card>
        </Col>

        {/* 右：工作区 */}
        <Col xs={24} md={17} lg={18}>
          {!project || !draftMotion ? (
            <Card>
              <Empty description="先在左边选一张场照，或点「新建」上传" />
            </Card>
          ) : (
            <Space direction="vertical" size={14} style={{ width: '100%' }}>
              {project.error_message && project.status === 'error' && (
                <Alert type="warning" showIcon message={project.error_message} />
              )}

              <Card
                size="small"
                title={
                  <Space size={8}>
                    <span>① 原图</span>
                    <Tag color={STATUS_COLOR[project.status] || 'default'}>{project.status_label}</Tag>
                  </Space>
                }
                extra={
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {project.width} × {project.height}
                  </Text>
                }
              >
                <Row gutter={16}>
                  <Col xs={24} md={10}>
                    <img
                      src={project.source_image_url}
                      alt={project.name}
                      style={{
                        width: '100%',
                        maxHeight: 360,
                        objectFit: 'contain',
                        borderRadius: 8,
                        background: '#0b0b0e',
                      }}
                    />
                  </Col>
                  <Col xs={24} md={14}>
                    <Paragraph style={{ marginTop: 0 }}>
                      <b>② 拆层</b>：先让视觉模型看一遍场照（判断适不适合、<b>自己列出画面里能摆动的部位</b>，1~4 个），
                      再<b>一次请求批量抠出 RGBA 透明零件</b>（不合格的层自动逐层单抠补齐，并算根部锚点），
                      最后补一张<b>去掉可动部位的干净底图</b>（1 次调用，被挡的皮肤/背景由 AI 补全；
                      若被内容安全审核拦下，会自动换 <b>gpt-image-2</b> 兜底，也可在下方单独指定底图模型）。
                      预览时底图不动、零件分层叠上去由阻尼弹簧驱动各自摆动——头发动只动头发，不会再拖着胳膊/腿。
                      正常 2~4 层约 2~3 次图像调用（约 1~2 分钟）。
                    </Paragraph>
                    <Row gutter={10} style={{ marginBottom: 10 }}>
                      <Col xs={24} sm={8}>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          视觉分析 LLM
                        </Text>
                        <Select
                          allowClear
                          size="small"
                          style={{ width: '100%' }}
                          placeholder="自动（优先支持视觉的 LLM）"
                          value={visionProvider}
                          onChange={(value) => setVisionProvider(value)}
                          notFoundContent="没有启用且勾选「支持视觉输入」的 LLM 连接器"
                          options={connectors.vision.map((item) => ({
                            value: item.name,
                            label: item.model ? `${item.name} · ${item.model}` : item.name,
                          }))}
                        />
                      </Col>
                      <Col xs={24} sm={8}>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          拆图图像模型
                        </Text>
                        <Select
                          allowClear
                          size="small"
                          style={{ width: '100%' }}
                          placeholder="自动（优先 Banana）"
                          value={imageProvider}
                          onChange={(value) => setImageProvider(value)}
                          notFoundContent="没有启用的图像连接器"
                          options={connectors.image.map((item) => ({
                            value: item.name,
                            label: item.model ? `${item.name} · ${item.model}` : item.name,
                          }))}
                        />
                      </Col>
                      <Col xs={24} sm={8}>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          底图补全模型
                        </Text>
                        <Select
                          allowClear
                          size="small"
                          style={{ width: '100%' }}
                          placeholder="自动（被拦自动切 gpt-image-2）"
                          value={baseProvider}
                          onChange={(value) => setBaseProvider(value)}
                          notFoundContent="没有启用的图像连接器"
                          options={connectors.image.map((item) => ({
                            value: item.name,
                            label: item.model ? `${item.name} · ${item.model}` : item.name,
                          }))}
                        />
                      </Col>
                    </Row>
                    <Button
                      type="primary"
                      icon={<ScissorOutlined />}
                      loading={splitting}
                      onClick={() => void handleSplit()}
                      disabled={splitting}
                    >
                      {splitting ? 'AI 拆层中（请稍等…）' : okLayers.length ? '重新 AI 拆层' : 'AI 拆层'}
                    </Button>

                    {!!(project.layers || []).length && (
                      <div style={{ marginTop: 12 }}>
                        <Space wrap size={6}>
                          {(project.layers || []).map((layer) => {
                            const desc =
                              layer.description ||
                              analysis?.layers?.[layer.kind]?.description ||
                              analysis?.layers?.[layer.id]?.description ||
                              ''
                            const statusText =
                              layer.status === 'ok'
                                ? ` · ${((layer.coverage ?? 0) * 100).toFixed(1)}%`
                                : layer.status === 'absent'
                                  ? ' · 无此部位'
                                  : ' · 未拆出'
                            return (
                              <Tag
                                key={layer.id}
                                color={layer.status === 'ok' ? 'cyan' : layer.status === 'absent' ? 'default' : 'orange'}
                                title={[layer.message, desc].filter(Boolean).join('\n')}
                              >
                                {layer.label}
                                {statusText}
                              </Tag>
                            )
                          })}
                        </Space>
                      </div>
                    )}
                    {analysis?.suitable === false && (
                      <Alert
                        style={{ marginTop: 10 }}
                        type="warning"
                        showIcon
                        message={`视觉分析：这张图不太适合做动图${analysis.reason ? `（${analysis.reason}）` : ''}`}
                      />
                    )}
                    {analysisFailed && analysis?.suitable !== false && (
                      <Alert
                        style={{ marginTop: 10 }}
                        type="info"
                        showIcon
                        message={analysis?.reason || '视觉分析不可用，已按默认部位继续'}
                      />
                    )}
                    {!!fallbackLayers.length && okLayers.length > 0 && (
                      <Alert
                        style={{ marginTop: 10 }}
                        type="info"
                        showIcon
                        message="部分部位没有抠出来，已自动跳过；可以换张更清晰/背景更干净的正面场照再试。"
                      />
                    )}
                    {project.base_status === 'fallback' && (
                      <Alert
                        style={{ marginTop: 10 }}
                        type="warning"
                        showIcon
                        message={project.base_message || '底图补全失败，暂用原图作底，移动时可能有残影'}
                      />
                    )}
                    {project.base_status === 'ok' && (
                      <Text type="secondary" style={{ display: 'block', marginTop: 8, fontSize: 12 }}>
                        干净底图已补全：{project.base_message}
                      </Text>
                    )}
                  </Col>
                </Row>
              </Card>

              {!!okLayers.length && (
                <Card size="small" title="③ 调动作（阻尼弹簧 + 摇头驱动，右边预览实时生效）">
                  {renderMotionControls()}
                </Card>
              )}

              {!!okLayers.length && (
                <Card
                  size="small"
                  title="④ 预览与导出"
                  extra={
                    <Button
                      type="primary"
                      icon={<ThunderboltOutlined />}
                      loading={exporting}
                      onClick={() => void handleExport()}
                    >
                      {exporting ? '导出中…' : '导出动图'}
                    </Button>
                  }
                >
                  <Space size={12} wrap style={{ marginBottom: 10 }}>
                    <Space size={6}>
                      <Switch
                        size="small"
                        checked={calibrating}
                        onChange={(checked) => {
                          setCalibrating(checked)
                          if (checked) stageRef.current?.pause()
                        }}
                      />
                      <Text style={{ fontSize: 12 }}>对位校准（叠 45% 原图参考线）</Text>
                    </Space>
                    {calibrating && (
                      <Button
                        size="small"
                        loading={savingCalibration}
                        onClick={() => void handleSaveCalibration()}
                      >
                        保存对位
                      </Button>
                    )}
                  </Space>
                  {calibrating && (
                    <div style={{ marginBottom: 12 }}>
                      {okLayers.map((layer) => {
                        const cal = draftCalibration.layers?.[layer.id] || {}
                        const x = Number(cal.x ?? 0)
                        const y = Number(cal.y ?? 0)
                        const scale = Number(cal.scale ?? 1)
                        const rotation = Number(cal.rotation ?? 0)
                        const anchorX = Number(cal.anchor_x ?? layer.anchor?.[0] ?? 0.5)
                        const anchorY = Number(cal.anchor_y ?? layer.anchor?.[1] ?? 0.5)
                        return (
                          <Card key={layer.id} size="small" style={{ marginBottom: 8 }}>
                            <Row gutter={[12, 4]} align="middle">
                              <Col xs={24} sm={6}>
                                <Text strong style={{ fontSize: 13 }}>
                                  {layer.label}
                                </Text>
                              </Col>
                              <Col xs={12} sm={5}>
                                <Text type="secondary" style={{ fontSize: 12 }}>
                                  左右 X {x.toFixed(0)}px
                                </Text>
                                <Slider
                                  min={-120}
                                  max={120}
                                  step={1}
                                  value={x}
                                  onChange={(value) => patchCalibration(layer.id, { x: value })}
                                />
                              </Col>
                              <Col xs={12} sm={5}>
                                <Text type="secondary" style={{ fontSize: 12 }}>
                                  上下 Y {y.toFixed(0)}px
                                </Text>
                                <Slider
                                  min={-120}
                                  max={120}
                                  step={1}
                                  value={y}
                                  onChange={(value) => patchCalibration(layer.id, { y: value })}
                                />
                              </Col>
                              <Col xs={12} sm={4}>
                                <Text type="secondary" style={{ fontSize: 12 }}>
                                  缩放 {scale.toFixed(2)}×
                                </Text>
                                <Slider
                                  min={0.8}
                                  max={1.25}
                                  step={0.01}
                                  value={scale}
                                  onChange={(value) => patchCalibration(layer.id, { scale: value })}
                                />
                              </Col>
                              <Col xs={12} sm={4}>
                                <Text type="secondary" style={{ fontSize: 12 }}>
                                  旋转 {rotation.toFixed(0)}°
                                </Text>
                                <Slider
                                  min={-30}
                                  max={30}
                                  step={1}
                                  value={rotation}
                                  onChange={(value) => patchCalibration(layer.id, { rotation: value })}
                                />
                              </Col>
                              <Col xs={12} sm={6}>
                                <Text type="secondary" style={{ fontSize: 12 }}>
                                  锚点 X {(anchorX * 100).toFixed(0)}%
                                </Text>
                                <Slider
                                  min={0}
                                  max={1}
                                  step={0.01}
                                  value={anchorX}
                                  onChange={(value) => patchCalibration(layer.id, { anchor_x: value })}
                                />
                              </Col>
                              <Col xs={12} sm={6}>
                                <Text type="secondary" style={{ fontSize: 12 }}>
                                  锚点 Y {(anchorY * 100).toFixed(0)}%
                                </Text>
                                <Slider
                                  min={0}
                                  max={1}
                                  step={0.01}
                                  value={anchorY}
                                  onChange={(value) => patchCalibration(layer.id, { anchor_y: value })}
                                />
                              </Col>
                            </Row>
                          </Card>
                        )
                      })}
                    </div>
                  )}
                  <Row gutter={16}>
                    <Col xs={24} md={11}>
                      <PuppetStage
                        ref={stageRef}
                        sourceUrl={project.base_image_url || project.source_image_url}
                        originalUrl={project.source_image_url}
                        layers={stageLayers}
                        motion={draftMotion}
                        calibration={draftCalibration}
                        overlayOriginal={calibrating}
                      />
                    </Col>
                    <Col xs={24} md={13}>
                      {exporting && (
                        <Alert type="info" showIcon message={exportNote || '正在导出…'} style={{ marginBottom: 10 }} />
                      )}
                      {!outputs.gif_url && !exporting && (
                        <Text type="secondary" style={{ fontSize: 13 }}>
                          调好动作后点右上角「导出动图」，会按 {draftMotion.fps ?? 24} FPS ×{' '}
                          {Number(draftMotion.duration ?? 2).toFixed(1)}s 逐帧渲染并合成三种格式。
                        </Text>
                      )}
                      {(outputs.gif_url || outputs.webp_url || outputs.mp4_url) && (
                        <Space direction="vertical" size={10} style={{ width: '100%' }}>
                          <Text strong>导出结果</Text>
                          {outputs.gif_url && (
                            <img
                              src={outputs.gif_url}
                              alt="动图预览"
                              style={{ width: '100%', maxHeight: 300, objectFit: 'contain', borderRadius: 8, background: '#0b0b0e' }}
                            />
                          )}
                          <Space wrap>
                            {outputs.gif_url && (
                              <Button size="small" icon={<DownloadOutlined />} href={outputs.gif_url} target="_blank">
                                下载 GIF
                              </Button>
                            )}
                            {outputs.webp_url && (
                              <Button size="small" icon={<DownloadOutlined />} href={outputs.webp_url} target="_blank">
                                下载 WebP
                              </Button>
                            )}
                            {outputs.mp4_url && (
                              <Button size="small" icon={<DownloadOutlined />} href={outputs.mp4_url} target="_blank">
                                下载 MP4
                              </Button>
                            )}
                          </Space>
                          {outputs.mp4_skipped_reason && (
                            <Text type="secondary" style={{ fontSize: 12 }}>
                              MP4 未导出：{outputs.mp4_skipped_reason}
                            </Text>
                          )}
                          {!!outputs.frames && (
                            <Text type="secondary" style={{ fontSize: 12 }}>
                              共 {outputs.frames} 帧 · {outputs.fps} FPS
                              {outputs.output_size ? ` · ${outputs.output_size[0]}×${outputs.output_size[1]}` : ''}
                            </Text>
                          )}
                        </Space>
                      )}
                    </Col>
                  </Row>
                </Card>
              )}
            </Space>
          )}
        </Col>
      </Row>
    </div>
  )
}
