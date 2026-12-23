/**
 * YLCraft — 交付面板
 *
 * 把产物保存到素材库（可选类别）、导出 GIF/WebP/MP4、
 * 以及通往创作画布和智能体控制的入口（先把产物入库，再带上下文跳转）。
 */
import { Button, Checkbox, Divider, Space, Tag, Typography, message } from 'antd'
import {
  CopyOutlined,
  DownloadOutlined,
  InboxOutlined,
  PartitionOutlined,
  RobotOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import { useTheme } from '../../../constants/theme'
import type { PuppetProject, SavePuppetAssetsResult } from '../../../api/puppetMotion'

const { Text, Paragraph } = Typography

const INCLUDE_OPTIONS = [
  { label: '原图', value: 'source' },
  { label: '干净底图', value: 'base' },
  { label: '透明零件', value: 'parts' },
  { label: '导出动图', value: 'output' },
]

interface DeliveryPanelProps {
  project: PuppetProject
  include: string[]
  onIncludeChange: (values: string[]) => void
  onSaveToAssets: () => Promise<SavePuppetAssetsResult | null>
  savingAssets: boolean
  lastSaved: SavePuppetAssetsResult | null
  exporting: boolean
  exportNote: string
  onExport: () => void
  onSendToCanvas: () => void
  onSendToAgent: () => void
}

export default function DeliveryPanel({
  project,
  include,
  onIncludeChange,
  onSaveToAssets,
  savingAssets,
  lastSaved,
  exporting,
  exportNote,
  onExport,
  onSendToCanvas,
  onSendToAgent,
}: DeliveryPanelProps) {
  const { theme: THEME } = useTheme()
  const outputs = project.outputs || {}
  const okLayers = (project.layers || []).filter((l) => l.status === 'ok')

  const handleSave = async () => {
    if (!include.length) {
      message.warning('至少勾选一类产物')
      return
    }
    const res = await onSaveToAssets()
    if (res) {
      if (res.saved_count > 0) {
        message.success(`${res.saved_count} 个产物已存入素材库`)
      } else {
        message.warning('没有可入库的产物，先完成对应步骤')
      }
    }
  }

  const copyContext = async () => {
    const parts = okLayers.map((l) => `- ${l.label}（覆盖率 ${((l.coverage ?? 0) * 100).toFixed(1)}%）`).join('\n')
    const text = [
      `木偶动图项目：${project.name}`,
      `项目 ID：${project.id}`,
      `尺寸：${project.width}×${project.height}`,
      `拆出的可动部位（${okLayers.length} 个）：`,
      parts || '- 暂无',
      `本次实际提示词步骤：${(project.prompts || []).length} 步（可在木偶动图工作台「提示词」页查看）`,
      '请基于这些透明零件与干净底图，继续做创作画布编排 / 智能体动效控制。',
    ].join('\n')
    try {
      await navigator.clipboard.writeText(text)
      message.success('项目上下文已复制，可直接发给智能体')
    } catch {
      message.warning('复制失败')
    }
  }

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      {/* 保存到素材库 */}
      <div>
        <Text strong style={{ fontSize: 13 }}>
          保存到素材库
        </Text>
        <Paragraph type="secondary" style={{ fontSize: 11, margin: '2px 0 6px' }}>
          入库后可在「素材库 / 创作画布 / 智能体」里直接引用这些产物，带项目谱系信息。
        </Paragraph>
        <Checkbox.Group
          options={INCLUDE_OPTIONS}
          value={include}
          onChange={(values) => onIncludeChange(values.map(String))}
          style={{ display: 'block', marginBottom: 8 }}
        />
        <Button
          block
          type="primary"
          ghost
          icon={<InboxOutlined />}
          loading={savingAssets}
          onClick={() => void handleSave()}
        >
          保存选中产物到素材库
        </Button>
        {lastSaved && (
          <div style={{ marginTop: 8 }}>
            <Tag color={lastSaved.saved_count ? 'success' : 'default'}>
              本次入库 {lastSaved.saved_count} 项
            </Tag>
            {lastSaved.failed.length > 0 && (
              <Paragraph type="warning" style={{ fontSize: 11, margin: '6px 0 0' }}>
                {lastSaved.failed.length} 项失败：{lastSaved.failed.map((f) => f.title).join('、')}
              </Paragraph>
            )}
          </div>
        )}
      </div>

      <Divider style={{ margin: '2px 0' }} />

      {/* 导出动图 */}
      <div>
        <Text strong style={{ fontSize: 13 }}>
          导出动图
        </Text>
        <Paragraph type="secondary" style={{ fontSize: 11, margin: '2px 0 6px' }}>
          逐帧渲染后由后端合成 GIF / WebP / MP4，先在中间舞台调好动效与对位。
        </Paragraph>
        <Button
          block
          icon={<ThunderboltOutlined />}
          loading={exporting}
          disabled={exporting || !okLayers.length}
          onClick={onExport}
        >
          {exporting ? exportNote || '导出中…' : '导出动图（GIF / WebP / MP4）'}
        </Button>
        {(outputs.gif_url || outputs.webp_url || outputs.mp4_url) && (
          <Space wrap size={6} style={{ marginTop: 8 }}>
            {outputs.gif_url && (
              <Button size="small" icon={<DownloadOutlined />} href={outputs.gif_url} target="_blank">
                GIF
              </Button>
            )}
            {outputs.webp_url && (
              <Button size="small" icon={<DownloadOutlined />} href={outputs.webp_url} target="_blank">
                WebP
              </Button>
            )}
            {outputs.mp4_url && (
              <Button size="small" icon={<DownloadOutlined />} href={outputs.mp4_url} target="_blank">
                MP4
              </Button>
            )}
          </Space>
        )}
        {outputs.mp4_skipped_reason && (
          <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>
            {outputs.mp4_skipped_reason}
          </Text>
        )}
      </div>

      <Divider style={{ margin: '2px 0' }} />

      {/* 下游入口 */}
      <div>
        <Text strong style={{ fontSize: 13 }}>
          接着往下做
        </Text>
        <Paragraph type="secondary" style={{ fontSize: 11, margin: '2px 0 8px' }}>
          先自动把产物存进素材库，再带着项目上下文进入画布或智能体。
        </Paragraph>
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Button block icon={<PartitionOutlined />} onClick={onSendToCanvas}>
            发送到创作画布
          </Button>
          <Button block icon={<RobotOutlined />} onClick={onSendToAgent}>
            交给智能体控制
          </Button>
          <Button block type="text" size="small" icon={<CopyOutlined />} onClick={() => void copyContext()}>
            复制项目上下文（发给智能体）
          </Button>
        </Space>
        <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 8, color: THEME.textSecondary }}>
          画布 / 智能体不支持自动载入项目，会先把产物入库，过去后从素材库选取即可。
        </Text>
      </div>
    </Space>
  )
}
