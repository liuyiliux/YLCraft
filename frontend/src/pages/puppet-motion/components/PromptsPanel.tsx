/**
 * YLCraft — 提示词面板
 *
 * 展示本次拆层实际发给模型的每一步提示词（视觉分析 / 批量拆件 / 单层补抠 / 干净底图），
 * 含连接器、成败、错误说明，可复制复盘；并支持编辑「底图补充词」后重新拆层。
 */
import { Button, Collapse, Empty, Input, Space, Tag, Typography, message } from 'antd'
import { CheckCircleOutlined, CloseCircleOutlined, CopyOutlined, RedoOutlined } from '@ant-design/icons'
import { useTheme } from '../../../constants/theme'
import type { PuppetPromptStep } from '../../../api/puppetMotion'

const { Text, Paragraph } = Typography

interface PromptsPanelProps {
  steps: PuppetPromptStep[]
  basePromptExtra: string
  onBasePromptExtraChange: (value: string) => void
  onResplit: () => void
  splitting: boolean
}

export default function PromptsPanel({
  steps,
  basePromptExtra,
  onBasePromptExtraChange,
  onResplit,
  splitting,
}: PromptsPanelProps) {
  const { theme: THEME } = useTheme()

  const copyPrompt = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      message.success('已复制提示词')
    } catch {
      message.warning('复制失败，请手动选中文本复制')
    }
  }

  return (
    <Space direction="vertical" size={12} style={{ width: '100%' }}>
      <div>
        <Text strong style={{ fontSize: 13 }}>
          底图补充词（可选）
        </Text>
        <Paragraph type="secondary" style={{ fontSize: 11, margin: '2px 0 6px' }}>
          填额外约束，例如「保留原图中的银色发饰」「背景不要改变」，最多 600 字；保存后点「重新拆层」生效。
        </Paragraph>
        <Input.TextArea
          size="small"
          rows={3}
          maxLength={600}
          showCount
          value={basePromptExtra}
          onChange={(e) => onBasePromptExtraChange(e.target.value)}
          placeholder="例如：保留原图里的发饰与衣领细节，人物姿势与光照完全不变"
        />
        <Button
          size="small"
          type="primary"
          icon={<RedoOutlined />}
          style={{ marginTop: 8 }}
          loading={splitting}
          disabled={splitting}
          onClick={onResplit}
        >
          {splitting ? '拆层中…' : '保存并重新拆层'}
        </Button>
      </div>

      <div>
        <Space style={{ width: '100%', justifyContent: 'space-between', marginBottom: 6 }}>
          <Text strong style={{ fontSize: 13 }}>
            本次实际用到的提示词
          </Text>
          <Tag color={steps.length ? 'blue' : 'default'}>{steps.length} 步</Tag>
        </Space>
        {!steps.length ? (
          <Empty
            description="这个拆层在提示词记录上线前完成，重新拆层后会显示每一步实际用的提示词"
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            style={{ padding: '16px 0' }}
          />
        ) : (
          <Collapse
            size="small"
            ghost
            defaultActiveKey={[String(0)]}
            items={steps.map((s, idx) => ({
              key: String(idx),
              label: (
                <Space size={6} wrap>
                  {s.ok ? (
                    <CheckCircleOutlined style={{ color: THEME.success, fontSize: 12 }} />
                  ) : (
                    <CloseCircleOutlined style={{ color: THEME.error, fontSize: 12 }} />
                  )}
                  <Text style={{ fontSize: 12 }}>{s.step}</Text>
                  {s.provider && (
                    <Tag style={{ fontSize: 10, margin: 0 }}>{s.provider}</Tag>
                  )}
                </Space>
              ),
              children: (
                <div>
                  {s.note && (
                    <Paragraph
                      style={{
                        fontSize: 11,
                        color: s.ok ? THEME.textSecondary : THEME.error,
                        margin: '0 0 6px',
                      }}
                    >
                      {s.note}
                    </Paragraph>
                  )}
                  <div
                    style={{
                      background: THEME.bgInput,
                      border: `1px solid ${THEME.borderLight}`,
                      borderRadius: 6,
                      padding: 8,
                      fontSize: 11,
                      lineHeight: 1.55,
                      color: THEME.textPrompt,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      maxHeight: 220,
                      overflowY: 'auto',
                    }}
                  >
                    {s.prompt}
                  </div>
                  <Button
                    size="small"
                    type="text"
                    icon={<CopyOutlined />}
                    style={{ marginTop: 4, paddingInline: 4 }}
                    onClick={() => void copyPrompt(s.prompt)}
                  >
                    复制
                  </Button>
                </div>
              ),
            }))}
          />
        )}
      </div>
    </Space>
  )
}
