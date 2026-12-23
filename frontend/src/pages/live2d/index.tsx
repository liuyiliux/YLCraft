/**
 * YLCraft — Live2D 皮套工厂（B 线）
 *
 * 一张立绘 → AI 拆出 Live2D 固定部位（后发/身体/脸部基底/前发/左右眼/嘴/眉）
 *   → 网页皮套舞台（WebGL2 网格变形 + 浏览器端 MediaPipe 面捕）
 *   → 导出规范分层 PSD 包（喂 Cubism Editor / PSD2Live 生成 .moc3）。
 *
 * 老的「风格转换 / 遮挡补全 / 网格 / 物理 / 假 Canvas 预览」实验功能不再暴露：
 * 其中补全/网格/物理后端是 501 占位，风格转换未实现，预览只是贴图示意。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert, Button, Card, Col, Empty, Form, Input, Modal, Popconfirm, Row, Select,
  Space, Spin, Tag, Typography, Upload, message,
} from 'antd'
import {
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  ScissorOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import type { UploadFile } from 'antd/es/upload/interface'
import { Live2DStage } from '../../components/live2d/Live2DStage'
import type { Live2DStageLayer } from '../../utils/live2dStage'
import { normalizeSublayerBox } from '../../utils/live2dManifest'

const { Title, Text, Paragraph } = Typography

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
  const [models, setModels] = useState<Live2DModelItem[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string>('')
  const [detail, setDetail] = useState<Live2DModelItem | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [fileList, setFileList] = useState<UploadFile[]>([])
  const [splitting, setSplitting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [form] = Form.useForm()

  const fetchModels = useCallback(async () => {
    setListLoading(true)
    try {
      const res = await fetch(`${API}?page=1&page_size=100`)
      if (!res.ok) throw new Error(`加载列表失败（${res.status}）`)
      const data = await res.json()
      const items: Live2DModelItem[] = (data.items || []).filter((m: Live2DModelItem) => m.status !== 'error')
      setModels(items)
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载 Live2D 模型失败')
    } finally {
      setListLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchModels()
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
    if (selectedId) fetchDetail(selectedId)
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
      if (selectedId === modelId) setSelectedId('')
      await fetchModels()
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败')
    }
  }

  const handleSplit = async () => {
    if (!selectedId) return
    setSplitting(true)
    try {
      const res = await fetch(`${API}/${selectedId}/split-parts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(payload.detail || `拆层失败（${res.status}）`)
      const updated: Live2DModelItem = payload
      setDetail(updated)
      message.success(`拆层完成：${updated.metadata?.live2d_parts?.ok_count ?? 0} 个部位可用`)
      fetchModels()
    } catch (err) {
      message.error(err instanceof Error ? err.message : '拆层失败')
      fetchDetail(selectedId)
    } finally {
      setSplitting(false)
    }
  }

  const handleExportPsd = async () => {
    if (!selectedId) return
    setExporting(true)
    try {
      const res = await fetch(`${API}/${selectedId}/export-psd`, { method: 'POST' })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(payload.detail || `导出失败（${res.status}）`)
      message.success(`PSD 包已生成（${payload.layer_count} 层）`)
      fetchDetail(selectedId)
      fetchModels()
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
      // 有眼睛精拆子层时用「眼白 / 虹膜 / 高光 / 睫毛」替代整眼（避免重复叠加，才能出果冻眼）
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

  const renderList = () => (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <Title level={4} style={{ margin: 0 }}>Live2D 皮套工厂</Title>
          <Paragraph type="secondary" style={{ margin: '4px 0 0' }}>
            一张立绘 → AI 拆出 Live2D 固定部位 → 网页皮套（转头/眨眼/张嘴/呼吸/头发摆动/面捕）→ 导出规范分层 PSD 给 Cubism Editor 或 PSD2Live 生成 .moc3
          </Paragraph>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={fetchModels} loading={listLoading}>刷新</Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>新建皮套</Button>
        </Space>
      </div>

      {listLoading ? (
        <div style={{ padding: 48, textAlign: 'center' }}><Spin /></div>
      ) : models.length === 0 ? (
        <Empty description="还没有皮套模型，先上传一张角色立绘">
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>新建皮套</Button>
        </Empty>
      ) : (
        <Row gutter={[16, 16]}>
          {models.map((model) => {
            const info = model.metadata?.live2d_parts
            return (
              <Col key={model.id} xs={24} sm={12} md={8} lg={6}>
                <Card
                  hoverable
                  cover={
                    <div style={{ height: 220, background: '#1f2937', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                      <img
                        src={sourceUrl(model)}
                        alt={model.name}
                        style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                      />
                    </div>
                  }
                  actions={[
                    <Button key="open" type="link" icon={<EditOutlined />} onClick={() => setSelectedId(model.id)}>打开工作台</Button>,
                    <Popconfirm key="del" title="删除这个皮套模型？" onConfirm={() => handleDelete(model.id)}>
                      <Button type="link" danger icon={<DeleteOutlined />}>删除</Button>
                    </Popconfirm>,
                  ]}
                >
                  <Card.Meta
                    title={model.name || '未命名'}
                    description={
                      <Space size={4} wrap>
                        {info && info.ok_count > 0 ? (
                          <Tag color="green">已拆层 {info.ok_count}/{info.total}</Tag>
                        ) : (
                          <Tag>未拆层</Tag>
                        )}
                        {info && !!info.eye_detail_layers && <Tag color="purple">果冻眼</Tag>}
                        {model.metadata?.psd_export && <Tag color="blue">已导出 PSD</Tag>}
                      </Space>
                    }
                  />
                </Card>
              </Col>
            )
          })}
        </Row>
      )}
    </>
  )

  const renderWorkspace = () => {
    if (detailLoading && !detail) {
      return <div style={{ padding: 48, textAlign: 'center' }}><Spin /></div>
    }
    if (!detail) return null
    const info = detail.metadata?.live2d_parts
    const exportInfo = detail.metadata?.psd_export
    const okCount = info?.ok_count ?? 0
    return (
      <>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 12 }}>
          <Space>
            <Button onClick={() => setSelectedId('')}>← 返回列表</Button>
            <Title level={5} style={{ margin: 0 }}>{detail.name || '未命名皮套'}</Title>
            {info && info.ok_count > 0 && <Tag color="green">已拆层 {info.ok_count}/{info.total}</Tag>}
            {info && !!info.eye_detail_layers && <Tag color="purple">果冻眼 {info.eye_detail_layers} 层</Tag>}
          </Space>
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => fetchDetail(detail.id)}>刷新</Button>
          </Space>
        </div>

        <Row gutter={[16, 16]}>
          <Col xs={24} lg={8}>
            <Card size="small" title="① 拆层（AI 拆出 Live2D 部位）" style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
                <div style={{ width: 92, height: 122, background: '#1f2937', borderRadius: 6, overflow: 'hidden', flexShrink: 0 }}>
                  <img
                    src={sourceUrl(detail)}
                    alt="原图"
                    style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                  />
                </div>
                <div>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    NB3 拆出 8 个部位：后发 / 身体 / 脸部基底（无五官）/ 前发 一次批量出，
                    左右眼 / 嘴 / 眉逐层单抠（五官面积小，批量易糊）；五官拆不全会自动聚焦补抠，
                    眼睛还会自动分出眼白 / 虹膜 / 高光 / 睫毛 / 闭眼弧（检测得到才拆）做「果冻眼」，全程约 2~4 分钟。
                  </Text>
                </div>
              </div>
              <Button
                type="primary"
                icon={<ScissorOutlined />}
                loading={splitting}
                onClick={handleSplit}
                block
              >
                {splitting ? '正在拆层（约 2~4 分钟，请勿关闭）…' : okCount > 0 ? '重新拆层' : 'AI 拆层'}
              </Button>

              {info && (
                <div style={{ marginTop: 12 }}>
                  {info.layers.map((layer) => (
                    <div key={layer.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderBottom: '1px dashed rgba(128,128,128,0.2)' }}>
                      <Space size={6}>
                        <Tag color={layer.status === 'ok' ? 'green' : 'default'} style={{ marginRight: 0 }}>
                          {layer.status === 'ok' ? '可用' : '缺'}
                        </Tag>
                        <Text style={{ fontSize: 13 }}>{layer.label}</Text>
                      </Space>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {layer.status === 'ok' ? `覆盖 ${(layer.coverage * 100).toFixed(1)}%` : (layer.message || '未抠出').slice(0, 18)}
                      </Text>
                    </div>
                  ))}
                  {okCount === 0 && (
                    <Alert type="warning" showIcon style={{ marginTop: 8 }} message="这次没有拆出可用部位（旧结果若存在会保留），可检查图像连接器后重试" />
                  )}
                </div>
              )}
            </Card>

            <Card size="small" title="③ 导出 PSD 包（路线 1：真 Live2D）">
              <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 10 }}>
                打包规范分层 PSD + rig_hints.json + 透明层。PSD 可直接拖进
                PSD2Live（开源，自动绑定并导出 Cubism 5 .moc3 进 VTube Studio）或 Cubism Editor 继续精修。
              </Text>
              <Button
                icon={<DownloadOutlined />}
                loading={exporting}
                onClick={handleExportPsd}
                disabled={okCount === 0}
                block
              >
                {exporting ? '正在打包…' : '导出 PSD 包'}
              </Button>
              {exportInfo && (
                <div style={{ marginTop: 10 }}>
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
                </div>
              )}
            </Card>
          </Col>

          <Col xs={24} lg={16}>
            <Card size="small" title="② 网页皮套（路线 2：实时预览 / 面捕 / 快照录制）">
              {stageLayers.length > 0 ? (
                <Live2DStage layers={stageLayers} modelId={detail.id} />
              ) : (
                <Empty description="还没有拆层结果，先点左边「AI 拆层」">
                  {detailLoading && <Spin />}
                </Empty>
              )}
            </Card>
          </Col>
        </Row>

        <Paragraph type="secondary" style={{ fontSize: 12, marginTop: 16 }}>
          说明：本页只保留已跑通的能力。老的「风格转换 / 遮挡补全 / 自动网格 / 物理模拟」等实验入口已移除
          （后端补全/网格/物理为 501 占位、风格转换未实现）；旧版预览只是贴图示意，已替换为真实分层渲染。
        </Paragraph>
      </>
    )
  }

  return (
    <div style={{ padding: '16px 20px' }}>
      {selectedId ? renderWorkspace() : renderList()}

      <Modal
        title="新建皮套"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={handleCreate}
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
