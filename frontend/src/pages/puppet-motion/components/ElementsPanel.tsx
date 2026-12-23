/**
 * YLCraft — 拆完的元素面板
 *
 * 棋盘格衬底展示每个 RGBA 透明零件缩略图、覆盖率、锚点、部位描述，
 * 支持单独下载与一键把零件存进素材库。点元素可在舞台高亮联动。
 */
import { Button, Empty, Space, Tag, Tooltip, Typography, message } from 'antd'
import {
  CheckCircleOutlined,
  DownloadOutlined,
  InboxOutlined,
  MinusCircleOutlined,
  WarningOutlined,
} from '@ant-design/icons'
import { useTheme } from '../../../constants/theme'
import type { PuppetLayer, SavePuppetAssetsResult } from '../../../api/puppetMotion'

const { Text, Paragraph } = Typography

/** 棋盘格：让透明 PNG 的 alpha 边缘一眼可见 */
const CHECKER =
  'repeating-conic-gradient(rgba(140,140,150,0.22) 0% 25%, transparent 0% 50%) 50% / 12px 12px'

interface ElementsPanelProps {
  layers: PuppetLayer[]
  baseImageUrl?: string
  baseStatus?: string
  baseMessage?: string
  selectedLayerId?: string
  onSelectLayer: (id: string) => void
  onSaveParts: () => Promise<SavePuppetAssetsResult | null>
  savingAssets: boolean
}

export default function ElementsPanel({
  layers,
  baseImageUrl,
  baseStatus,
  baseMessage,
  selectedLayerId,
  onSelectLayer,
  onSaveParts,
  savingAssets,
}: ElementsPanelProps) {
  const { theme: THEME } = useTheme()
  const okLayers = layers.filter((l) => l.status === 'ok' && l.part_url)
  const badLayers = layers.filter((l) => l.status !== 'ok')

  const handleSaveParts = async () => {
    const res = await onSaveParts()
    if (res) {
      if (res.saved_count > 0) {
        message.success(`${res.saved_count} 个零件已存入素材库`)
      } else {
        message.warning('没有可入库的零件，先完成拆层')
      }
    }
  }

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      {/* 干净底图 */}
      <div>
        <Text strong style={{ fontSize: 13 }}>
          干净底图
        </Text>
        <Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>
          {baseStatus === 'ok' ? '已补全 · 无残影' : baseStatus === 'fallback' ? '补全失败 · 暂用原图' : '待拆层'}
        </Text>
        <div
          style={{
            marginTop: 6,
            border: `1px solid ${THEME.borderLight}`,
            borderRadius: 8,
            overflow: 'hidden',
            background: CHECKER,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: 120,
          }}
        >
          {baseImageUrl ? (
            <img
              src={baseImageUrl}
              alt="干净底图"
              style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
            />
          ) : (
            <Text type="secondary" style={{ fontSize: 12 }}>
              拆层后生成
            </Text>
          )}
        </div>
        {baseMessage && (
          <Paragraph type="secondary" style={{ fontSize: 11, margin: '4px 0 0' }}>
            {baseMessage}
          </Paragraph>
        )}
      </div>

      {/* 透明零件网格 */}
      <div>
        <Space style={{ width: '100%', justifyContent: 'space-between', marginBottom: 6 }}>
          <Text strong style={{ fontSize: 13 }}>
            切出的透明零件
          </Text>
          <Tag color={okLayers.length ? 'cyan' : 'default'}>{okLayers.length} / {layers.length}</Tag>
        </Space>
        {!layers.length ? (
          <Empty
            description="还没有元素，点上方「AI 拆层」"
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            style={{ padding: '16px 0' }}
          />
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              gap: 8,
            }}
          >
            {layers.map((layer) => {
              const ok = layer.status === 'ok' && !!layer.part_url
              const selected = layer.id === selectedLayerId
              const desc = layer.description || ''
              return (
                <div
                  key={layer.id}
                  onClick={() => onSelectLayer(layer.id)}
                  title={[desc, layer.message].filter(Boolean).join('\n')}
                  style={{
                    border: `1px solid ${selected ? THEME.primary : THEME.borderLight}`,
                    borderRadius: 8,
                    overflow: 'hidden',
                    background: THEME.bgElevated,
                    cursor: 'pointer',
                    opacity: ok ? 1 : 0.6,
                  }}
                >
                  <div
                    style={{
                      height: 92,
                      background: CHECKER,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      position: 'relative',
                    }}
                  >
                    {ok ? (
                      <img
                        src={layer.part_url}
                        alt={layer.label}
                        style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                      />
                    ) : layer.status === 'absent' ? (
                      <MinusCircleOutlined style={{ fontSize: 22, color: THEME.textDisabled }} />
                    ) : (
                      <WarningOutlined style={{ fontSize: 22, color: THEME.warning }} />
                    )}
                    {ok && (
                      <span
                        style={{
                          position: 'absolute',
                          top: 4,
                          left: 4,
                          background: 'rgba(0,0,0,0.55)',
                          color: '#fff',
                          fontSize: 10,
                          padding: '1px 5px',
                          borderRadius: 4,
                        }}
                      >
                        {((layer.coverage ?? 0) * 100).toFixed(1)}%
                      </span>
                    )}
                    {ok && (
                      <Tooltip title="下载这个透明零件">
                        <Button
                          size="small"
                          type="text"
                          icon={<DownloadOutlined />}
                          href={layer.part_url}
                          target="_blank"
                          onClick={(e) => e.stopPropagation()}
                          style={{
                            position: 'absolute',
                            top: 2,
                            right: 2,
                            color: '#fff',
                            background: 'rgba(0,0,0,0.45)',
                          }}
                        />
                      </Tooltip>
                    )}
                  </div>
                  <div style={{ padding: '6px 8px' }}>
                    <Space size={4} wrap>
                      {ok ? (
                        <CheckCircleOutlined style={{ fontSize: 11, color: THEME.success }} />
                      ) : null}
                      <Text style={{ fontSize: 12, fontWeight: 600 }} ellipsis>
                        {layer.label}
                      </Text>
                    </Space>
                    <div style={{ fontSize: 10, color: THEME.textSecondary, marginTop: 2 }}>
                      {ok
                        ? `锚点 ${((layer.anchor?.[0] ?? 0.5) * 100).toFixed(0)}%, ${((layer.anchor?.[1] ?? 0.5) * 100).toFixed(0)}%`
                        : layer.status === 'absent'
                          ? '画面中无此部位'
                          : layer.message
                            ? layer.message.length > 24
                              ? `${layer.message.slice(0, 24)}…`
                              : layer.message
                            : '未拆出'}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {okLayers.length > 0 && (
        <Button
          block
          icon={<InboxOutlined />}
          loading={savingAssets}
          onClick={() => void handleSaveParts()}
        >
          把 {okLayers.length} 个零件存进素材库
        </Button>
      )}
    </Space>
  )
}
