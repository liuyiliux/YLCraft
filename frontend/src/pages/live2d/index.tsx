/**
 * YLCraft — Live2D 皮套工作台（B 线）
 *
 * 三栏工作台（和木偶动图工作台同一套骨架）：
 *   左：我的皮套（新建 / 切换 / 删除）
 *   中：网页皮套舞台（WebGL2 分层变形 + 面捕 / 快照 / 录制）
 *   右：「拆层 / 调节 / 导出」面板
 *
 * 一张立绘 → AI 拆出 Live2D 固定部位（后发/身体/脸部基底/前发/左右眼/嘴/眉）
 *   → 眼睛程序化精拆果冻眼（眼白/虹膜 + 可选高光/睫毛/闭眼弧）
 *   → 网页皮套（转头/眨眼/张嘴/呼吸/头发摆动/面捕）
 *   → 导出规范分层 PSD 包（喂 Cubism Editor / PSD2Live 生成 .moc3）。
 *
 * 老的「风格转换 / 遮挡补全 / 网格 / 物理 / 假 Canvas 预览」实验功能不再暴露：
 * 其中补全/网格/物理后端是 501 占位，风格转换未实现，预览只是贴图示意。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert, Button, Empty, Form, Input, Modal, Popconfirm, Select, Space, Spin, Switch, Tabs, Tag,
  Typography, Upload, message,
} from 'antd'
import {
  DeleteOutlined,
  DownloadOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  PlusOutlined,
  ReloadOutlined,
  ScissorOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import type { UploadFile } from 'antd/es/upload/interface'
import {
  Live2DCanvas,
  Live2DControls,
  useLive2DController,
} from '../../components/live2d/Live2DStage'
import type { Live2DStageLayer } from '../../utils/live2dStage'
import { normalizeSublayerBox } from '../../utils/live2dManifest'
import { useTheme } from '../../constants/theme'
import { useFullscreenWorkspace } from '../../components/layout/AppLayout'

const { Text } = Typography

const API = '/api/v1/live2d'

interface Live2DEyeSublayer {
  id: string
  role: 'white' | 'iris' | 'highlight' | 'lash' | 'closed'
  part_url: string
  anchor?: [number, number]
  bbox?: [number, number, number, number]
  coverage?: number
}

/** 眼睛子层：显示名 / 叠画顺序（越大越在上面） / 渲染器角色 */
const EYE_SUBLAYER_META: Record<
  Live2DEyeSublayer['role'],
  { label: string; z: number; stageRole: 'eye_white' | 'eye_iris' | 'eye_highlight' | 'eye_lash' | 'eye_closed' }
> = {
  white: { label: '眼白', z: 0, stageRole: 'eye_white' },
  iris: { label: '虹膜', z: 0.1, stageRole: 'eye_iris' },
  highlight: { label: '高光', z: 0.2, stageRole: 'eye_highlight' },
  lash: { label: '睫毛', z: 0.3, stageRole: 'eye_lash' },
  closed: { label: '闭眼', z: 0.4, stageRole: 'eye_closed' },
}

interface Live2DLayerInfo {
  id: string
  label: string
  kind: string
  group?: string
  z: number
  status: string
  coverage: number
  part_url: string
  anchor?: [number, number]
  bbox?: [number, number, number, number]
  message?: string
  source_method?: string
  sublayers?: Live2DEyeSublayer[]
  eye_detail_confidence?: number
}

interface Live2DPartsInfo {
  schema: string
  width: number
  height: number
  ok_count: number
  total: number
  eye_detail_layers?: number
  mode?: string
  ai_calls?: number | null
  local_face_layers?: number
  composite_url: string
  manifest_url: string
  created_at: string
  layers: Live2DLayerInfo[]
}

interface PsdExportInfo {
  zip_url: string
  psd_url: string
  hints_url: string
  layer_count: number
  layer_names: string[]
  zip_size: number
  exported_at: string
}

interface Live2DModelItem {
  id: string
  name: string
  description: string
  style_mode: string
  status: string
  status_label: string
  source_image_url: string
  created_at: string
  updated_at: string
  metadata: {
    live2d_parts?: Live2DPartsInfo
    psd_export?: PsdExportInfo
  }
}

const STYLE_OPTIONS = [
  { value: 'anime', label: '动漫立绘（透明底 / 白底立绘）' },
  { value: 'coser_real', label: 'Coser 照片（保持真人风格）' },
  { value: 'coser_anime', label: 'Coser 照片（转二次元）' },
]

function sourceUrl(model: Live2DModelItem): string {
  // 走 API 而不是 /uploads：dev 下只有 /api 被代理
  return `${API}/${model.id}/source`
}

function formatSize(bytes: number): string {
  if (!bytes) return '0 B'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export default function Live2DPage() {
  const { theme: THEME } = useTheme()
  const { fullscreen, toggleFullscreen } = useFullscreenWorkspace()

  const [models, setModels] = useState<Live2DModelItem[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string>('')
  const [detail, setDetail] = useState<Live2DModelItem | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [fileList, setFileList] = useState<UploadFile[]>([])
  const [splitting, setSplitting] = useState(false)
  const [budgetMode, setBudgetMode] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [activeTab, setActiveTab] = useState('split')
  const [form] = Form.useForm()

  const fetchModels = useCallback(async () => {
    setListLoading(true)
    try {
      const res = await fetch(`${API}?page=1&page_size=100`)
      if (!res.ok) throw new Error(`加载列表失败（${res.status}）`)
      const data = await res.json()
      const items: Live2DModelItem[] = (data.items || []).filter((m: Live2DModelItem) => m.status !== 'error')
      setModels(items)
      setSelectedId((prev) => (prev && items.some((m) => m.id === prev) ? prev : items[0]?.id || ''))
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载 Live2D 模型失败')
    } finally {
      setListLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchModels()
  }, [fetchModels])

  const fetchDetail = useCallback(async (modelId: string) => {
    setDetailLoading(true)
    try {
      const res = await fetch(`${API}/${modelId}`)
      if (!res.ok) throw new Error(`加载详情失败（${res.status}）`)
      const data: Live2DModelItem = await res.json()
      setDetail(data)
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载模型详情失败')
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    if (selectedId) void fetchDetail(selectedId)
    else setDetail(null)
  }, [selectedId, fetchDetail])

  const handleCreate = async () => {
    try {
      const values = await form.validateFields()
      const file = fileList[0]?.originFileObj
      if (!file) {
        message.warning('请选择一张角色立绘图片')
        return
      }
      setCreating(true)
      const body = new FormData()
      body.append('name', values.name)
      body.append('description', values.description || '')
      body.append('style_mode', values.style_mode || 'anime')
      body.append('file', file as File)
      const res = await fetch(API, { method: 'POST', body })
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}))
        throw new Error(payload.detail || `创建失败（${res.status}）`)
      }
      const created: Live2DModelItem = await res.json()
      message.success('已创建皮套模型')
      setCreateOpen(false)
      setFileList([])
      form.resetFields()
      await fetchModels()
      setSelectedId(created.id)
    } catch (err) {
      if (err instanceof Error && !err.message.includes('请选择')) {
        message.error(err.message)
      }
    } finally {
      setCreating(false)
    }
  }

  const handleDelete = async (modelId: string) => {
    try {
      const res = await fetch(`${API}/${modelId}`, { method: 'DELETE' })
      if (!res.ok) throw new Error(`删除失败（${res.status}）`)
      message.success('已删除')
      if (selectedId === modelId) {
        setSelectedId('')
        setDetail(null)
      }
      await fetchModels()
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败')
    }
  }

  const handleSplit = async () => {
    const modelId = detail?.id || selectedId
    if (!modelId) return
    setSplitting(true)
    try {
      const res = await fetch(`${API}/${modelId}/split-parts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          budgetMode ? { mode: 'budget', budget_max_ai_calls: 1 } : { mode: 'standard' },
        ),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(payload.detail || `拆层失败（${res.status}）`)
      const updated: Live2DModelItem = payload
      setDetail(updated)
      const info = updated.metadata?.live2d_parts
      if (info && info.mode === 'budget') {
        message.success(
          `省钱拆层完成：本地精剪 ${info.local_face_layers ?? 0} 层（0 AI），本次共调用 AI ${info.ai_calls ?? 0} 次`,
        )
      } else {
        message.success(`拆层完成：${info?.ok_count ?? 0} 个部位可用`)
      }
      void fetchModels()
    } catch (err) {
      message.error(err instanceof Error ? err.message : '拆层失败')
      void fetchDetail(modelId)
    } finally {
      setSplitting(false)
    }
  }

  const handleExportPsd = async () => {
    const modelId = detail?.id || selectedId
    if (!modelId) return
    setExporting(true)
    try {
      const res = await fetch(`${API}/${modelId}/export-psd`, { method: 'POST' })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(payload.detail || `导出失败（${res.status}）`)
      message.success(`PSD 包已生成（${payload.layer_count} 层）`)
      void fetchDetail(modelId)
      void fetchModels()
    } catch (err) {
      message.error(err instanceof Error ? err.message : '导出失败')
    } finally {
      setExporting(false)
    }
  }

  const partsInfo = detail?.metadata?.live2d_parts

  const stageLayers: Live2DStageLayer[] = useMemo(() => {
    const layers = partsInfo?.layers || []
    const out: Live2DStageLayer[] = []
    for (const layer of layers) {
      if (layer.status !== 'ok') continue
      // 有眼睛精拆子层时用「眼白 / 虹膜 / 高光 / 睫毛 / 闭眼弧」替代整眼（避免重复叠加，才能出果冻眼）
      if (layer.sublayers && layer.sublayers.length > 0) {
        for (const sub of layer.sublayers) {
          const meta = EYE_SUBLAYER_META[sub.role] || EYE_SUBLAYER_META.iris
          out.push({
            id: sub.id,
            kind: layer.kind,
            label: `${layer.label}·${meta.label}`,
            z: layer.z + meta.z,
            partUrl: sub.part_url,
            anchor: sub.anchor || [0.5, 0.5],
            bbox: normalizeSublayerBox(sub.bbox, layer.bbox),
            role: meta.stageRole,
            parentId: layer.id,
          })
        }
      } else if (layer.part_url) {
        out.push({
          id: layer.id,
          kind: layer.kind,
          label: layer.label,
          z: layer.z,
          partUrl: layer.part_url,
          anchor: layer.anchor || [0.5, 0.5],
          bbox: layer.bbox || [0, 0, 1, 1],
        })
      }
    }
    return out.sort((a, b) => a.z - b.z)
  }, [partsInfo])

  const ctl = useLive2DController(stageLayers, detail?.id || '')

  const okCount = partsInfo?.ok_count ?? 0
  const exportInfo = detail?.metadata?.psd_export

  const renderSplitTab = () => (
    <Space direction="vertical" size={10} style={{ width: '100%' }}>
      <div
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '8px 10px', borderRadius: 8,
          background: THEME.bgCard,
          border: `1px solid ${THEME.borderLight}`,
        }}
      >
        <Space size={8}>
          <Switch checked={budgetMode} onChange={setBudgetMode} size="small" />
          <Text strong style={{ fontSize: 13 }}>省钱模式（最多 1 次 AI）</Text>
        </Space>
        <Tag color={budgetMode ? 'green' : 'orange'} style={{ marginRight: 0 }}>
          {budgetMode ? '硬封顶' : '标准'}
        </Tag>
      </div>
      {budgetMode ? (
        <Text type="secondary" style={{ fontSize: 12 }}>
          先不花 AI，在本地直接把正面彩色瞳（蓝/青/绿/紫/红/棕琥珀）立绘的脸底、左右纯眼睛（不带头发眉毛皮肤）、嘴裁出来；
          再只用 1 次 AI 批量补后发 / 身体 / 前发。没有透明底就本地抠绿幕，失败绝不自动重画、绝不加钱补抠。
          刘海遮眼、灰/黑等低饱和瞳或侧脸时，对应五官会标「缺」，可关掉省钱模式再拆。立绘本身角度别扭时，建议先用正面双臂微张立绘。
        </Text>
      ) : (
        <Text type="secondary" style={{ fontSize: 12 }}>
          标准模式：NB3 结构层批量 + 五官逐层单抠，缺件/无透明底会自动聚焦补抠重试（花费不封顶、较慢）。
        </Text>
      )}
      <Button
        type="primary"
        icon={<ScissorOutlined />}
        loading={splitting}
        onClick={() => void handleSplit()}
        disabled={!selectedId || splitting}
        block
      >
        {splitting
          ? (budgetMode ? '正在省钱拆层（本地精剪 + 单次 AI）…' : '正在拆层（约 2~4 分钟，请勿关闭）…')
          : (okCount > 0 ? '重新拆层' : (budgetMode ? '省钱拆层' : 'AI 拆层'))}
      </Button>
      {partsInfo && (
        <Space size={6} wrap>
          {typeof partsInfo.ai_calls === 'number' && (
            <Tag color={partsInfo.mode === 'budget' ? 'green' : 'blue'} style={{ marginRight: 0 }}>
              本次 AI 调用 {partsInfo.ai_calls} 次
            </Tag>
          )}
          {partsInfo.mode === 'budget' && (
            <Tag color="cyan" style={{ marginRight: 0 }}>本地 0-AI 精剪 {partsInfo.local_face_layers ?? 0} 层</Tag>
          )}
        </Space>
      )}
      {partsInfo && (
        <div>
          {partsInfo.layers.map((layer) => (
            <div
              key={layer.id}
              style={{
                padding: '6px 0', borderBottom: `1px dashed ${THEME.borderLight}`,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <Space size={6} wrap>
                  <Tag color={layer.status === 'ok' ? 'green' : 'default'} style={{ marginRight: 0 }}>
                    {layer.status === 'ok' ? '可用' : '缺'}
                  </Tag>
                  <Text style={{ fontSize: 13 }}>{layer.label}</Text>
                </Space>
                <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                  {layer.status === 'ok'
                    ? (layer.source_method === 'local' ? '本地 0-AI' : `覆盖 ${(layer.coverage * 100).toFixed(1)}%`)
                    : (layer.message || '未抠出').slice(0, 18)}
                </Text>
              </div>
              {layer.sublayers && layer.sublayers.length > 0 && (
                <Space size={4} wrap style={{ marginTop: 4, paddingLeft: 2 }}>
                  {layer.sublayers.map((sub) => (
                    <Tag key={sub.id} color="purple" style={{ marginRight: 0, fontSize: 11 }}>
                      {EYE_SUBLAYER_META[sub.role]?.label || sub.role}
                    </Tag>
                  ))}
                </Space>
              )}
            </div>
          ))}
          {okCount === 0 && (
            <Alert type="warning" showIcon style={{ marginTop: 8 }} message="这次没有拆出可用部位（旧结果若存在会保留），可检查图像连接器后重试" />
          )}
        </div>
      )}
    </Space>
  )

  const renderExportTab = () => (
    <Space direction="vertical" size={10} style={{ width: '100%' }}>
      <Text type="secondary" style={{ fontSize: 12 }}>
        打包规范分层 PSD + rig_hints.json + 透明层。PSD 可直接拖进
        PSD2Live（开源，自动绑定并导出 Cubism 5 .moc3 进 VTube Studio）或 Cubism Editor 继续精修。
      </Text>
      <Button
        type="primary"
        icon={<DownloadOutlined />}
        loading={exporting}
        onClick={() => void handleExportPsd()}
        disabled={okCount === 0 || !selectedId}
        block
      >
        {exporting ? '正在打包…' : '导出 PSD 包'}
      </Button>
      {exportInfo && (
        <Alert
          type="success"
          showIcon
          message={`已导出 ${exportInfo.layer_count} 层（ZIP ${formatSize(exportInfo.zip_size)}）`}
          description={
            <Space direction="vertical" size={4} style={{ marginTop: 4 }}>
              <a href={exportInfo.zip_url} target="_blank" rel="noreferrer">下载 ZIP（PSD + rig_hints + parts）</a>
              <a href={exportInfo.psd_url} target="_blank" rel="noreferrer">单独下载 PSD</a>
              <a href={exportInfo.hints_url} target="_blank" rel="noreferrer">查看 rig_hints.json</a>
            </Space>
          }
        />
      )}
      <Text type="secondary" style={{ fontSize: 12 }}>
        当前舞台共 {stageLayers.length} 层（按 z 序叠画）；有眼睛子层时 PSD 会用子层替代整眼，不重复叠加。
      </Text>
    </Space>
  )

  const tabItems = [
    { key: 'split', label: '拆层', children: renderSplitTab() },
    { key: 'adjust', label: '调节', children: <Live2DControls ctl={ctl} /> },
    { key: 'export', label: '导出', children: renderExportTab() },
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
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          gap: 12, flexWrap: 'wrap', padding: '10px 16px',
          background: THEME.bgCard, border: `1px solid ${THEME.borderLight}`,
          borderRadius: THEME.radiusMD,
        }}
      >
        <Space size={10} wrap>
          <Text strong style={{ fontSize: 17 }}>Live2D 皮套工作台</Text>
          {detail && (
            <>
              <Text type="secondary" style={{ fontSize: 12 }}>{detail.name || '未命名皮套'}</Text>
              {okCount > 0 && <Tag color="green">已拆层 {okCount}/{partsInfo?.total ?? 0}</Tag>}
              {!!partsInfo?.eye_detail_layers && <Tag color="purple">果冻眼 {partsInfo.eye_detail_layers} 层</Tag>}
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
            disabled={!selectedId || splitting}
            onClick={() => void handleSplit()}
          >
            {splitting ? '拆层中…' : okCount > 0 ? '重新拆层' : 'AI 拆层'}
          </Button>
          <Button
            size="small"
            type="primary"
            icon={<DownloadOutlined />}
            loading={exporting}
            disabled={okCount === 0 || !selectedId || exporting}
            onClick={() => void handleExportPsd()}
          >
            {exporting ? '导出中…' : '导出 PSD'}
          </Button>
        </Space>
      </div>

      {/* 三栏主体 */}
      <div style={{ display: 'flex', flex: 1, minHeight: 0, gap: 10 }}>
        {/* 左：我的皮套 */}
        <div
          style={{
            width: 180, flexShrink: 0, display: 'flex', flexDirection: 'column',
            background: THEME.bgCard, border: `1px solid ${THEME.borderLight}`,
            borderRadius: THEME.radiusMD, padding: 12, overflow: 'hidden',
          }}
        >
          <Space style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <Text strong style={{ fontSize: 13 }}>我的皮套</Text>
            <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              新建
            </Button>
          </Space>
          <div style={{ flex: 1, overflowY: 'auto' }}>
            {listLoading && !models.length ? (
              <Text type="secondary" style={{ fontSize: 12 }}>加载中…</Text>
            ) : !models.length ? (
              <Empty description="点「新建」上传立绘" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                {models.map((model) => {
                  const info = model.metadata?.live2d_parts
                  const active = model.id === selectedId
                  return (
                    <div
                      key={model.id}
                      onClick={() => setSelectedId(model.id)}
                      style={{
                        display: 'flex', gap: 8, alignItems: 'center', padding: 6,
                        borderRadius: 8, cursor: 'pointer',
                        border: `1px solid ${active ? THEME.primary : THEME.borderLight}`,
                        background: active ? THEME.primaryAlpha(0.06) : 'transparent',
                      }}
                    >
                      <img
                        src={sourceUrl(model)}
                        alt={model.name}
                        style={{
                          width: 40, height: 52, objectFit: 'cover', borderRadius: 6,
                          flexShrink: 0, background: '#111',
                        }}
                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 12, fontWeight: 600, color: THEME.textPrimary,
                            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                          }}
                        >
                          {model.name || '未命名'}
                        </div>
                        <Space size={3} wrap style={{ marginTop: 4 }}>
                          {info && info.ok_count > 0 ? (
                            <Tag color="green" style={{ fontSize: 10, marginRight: 0 }}>已拆层 {info.ok_count}/{info.total}</Tag>
                          ) : (
                            <Tag style={{ fontSize: 10, marginRight: 0 }}>未拆层</Tag>
                          )}
                          {!!info?.eye_detail_layers && (
                            <Tag color="purple" style={{ fontSize: 10, marginRight: 0 }}>果冻眼</Tag>
                          )}
                        </Space>
                      </div>
                      <Popconfirm
                        title="删除这个皮套模型？"
                        onConfirm={(event) => {
                          event?.stopPropagation()
                          void handleDelete(model.id)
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

        {/* 中：网页皮套舞台 */}
        <div
          style={{
            flex: 1, minWidth: 220, display: 'flex', flexDirection: 'column',
            background: THEME.bgCard, border: `1px solid ${THEME.borderLight}`,
            borderRadius: THEME.radiusMD, padding: 14, overflow: 'hidden',
          }}
        >
          {detailLoading && !detail ? (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Spin />
            </div>
          ) : !detail ? (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Empty description="先在左边选一个皮套，或点「新建」上传角色立绘" />
            </div>
          ) : stageLayers.length === 0 ? (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Empty description="还没有拆层结果，在右边「拆层」里点「AI 拆层」" />
            </div>
          ) : (
            <Live2DCanvas ctl={ctl} />
          )}
        </div>

        {/* 右：拆层 / 调节 / 导出 */}
        <div
          style={{
            width: 320, minWidth: 250, flexShrink: 1, display: 'flex', flexDirection: 'column',
            background: THEME.bgCard, border: `1px solid ${THEME.borderLight}`,
            borderRadius: THEME.radiusMD, padding: '8px 12px 12px',
            overflowY: 'auto',
          }}
        >
          <Tabs
            size="small"
            activeKey={activeTab}
            onChange={setActiveTab}
            items={tabItems}
          />
        </div>
      </div>

      <Modal
        title="新建皮套"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void handleCreate()}
        okText="创建并开始拆层"
        confirmLoading={creating}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" initialValues={{ style_mode: 'anime' }}>
          <Form.Item name="name" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
            <Input placeholder="例如：看板娘 v1" />
          </Form.Item>
          <Form.Item name="description" label="描述（可选）">
            <Input.TextArea rows={2} placeholder="备注…" />
          </Form.Item>
          <Form.Item name="style_mode" label="图片类型">
            <Select options={STYLE_OPTIONS} />
          </Form.Item>
          <Form.Item label="角色立绘图片" required>
            <Upload
              accept="image/png,image/jpeg,image/webp"
              maxCount={1}
              listType="picture"
              fileList={fileList}
              beforeUpload={() => false}
              onChange={({ fileList: next }) => setFileList(next.slice(-1))}
            >
              <Button icon={<UploadOutlined />}>选择图片</Button>
            </Upload>
            <Text type="secondary" style={{ fontSize: 12 }}>
              建议正面、全身或半身、五官清晰、头发分束明显的图；单张即可。
            </Text>
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
