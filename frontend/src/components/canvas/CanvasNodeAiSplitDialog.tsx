/*
 * AI 拆成分镜弹窗（翻译参考项目 canvas-oss 的 canvas-node-ai-split-dialog.tsx）
 * 流程：文本节点内容 → 后端 /storyboard/split 出镜头数组 → 预览可逐条改 → 确认才建节点。
 * 用户强偏好：AI 结果先给人确认再落库，绝不直接写画布。
 *
 * 2026-12-09 改动：拆分与 JSON 解析搬到后端（spec canvas-storyboard-flow：
 * 「不在前端硬编码规则拆分」）。前端只负责预览与编辑，拿到的已经是结构化镜头，
 * 不再自己抠 ```json 包裹 —— 两个解析器迟早会跑偏。
 */
import { useEffect, useRef, useState } from 'react'
import { Button, Input, Modal, Spin, Tooltip } from 'antd'
import { splitStoryboard } from '../../api'

export type AiShot = {
  index?: number
  title: string
  content: string
  /** 时长（秒），角标用 */
  duration?: number | null
  /** 画幅比，如 9:16 / 1024x1536，角标用 */
  resolution?: string | null
  /** 景别：远景/全景/中景/近景/特写，角标用 */
  framing?: string | null
}

export type AiSplitConnector = {
  id?: string
  name?: string
  model?: string
  default_model?: string
  is_default?: boolean
}

type Props = {
  sourceText: string
  connectors: AiSplitConnector[]
  open: boolean
  onClose: () => void
  onConfirm: (shots: AiShot[]) => void
  /** 画布 id，用于 LLM 日志关联 */
  canvasId?: string
  nodeId?: string
}

export default function CanvasNodeAiSplitDialog({ sourceText, connectors, open, onClose, onConfirm, canvasId, nodeId }: Props) {
  const [instruction, setInstruction] = useState('')
  const [count, setCount] = useState(6)
  const [status, setStatus] = useState<'idle' | 'loading' | 'preview' | 'error'>('idle')
  const [shots, setShots] = useState<AiShot[]>([])
  const [error, setError] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!open) return
    setInstruction('')
    setCount(6)
    setStatus('idle')
    setShots([])
    setError('')
  }, [open, sourceText])

  useEffect(() => () => abortRef.current?.abort(), [])

  const run = async () => {
    const connector = connectors.find((item) => item.is_default) || connectors[0]
    setStatus('loading')
    setError('')
    setShots([])
    try {
      const res = await splitStoryboard({
        text: sourceText,
        count,
        instruction: instruction.trim() || undefined,
        provider: connector?.name || connector?.id || undefined,
        model: connector?.model || connector?.default_model || undefined,
        canvas_id: canvasId,
        node_id: nodeId,
      }) as { success?: boolean; shots?: AiShot[]; error?: string }
      if (!res?.success) throw new Error(res?.error || '拆分失败')
      const parsed = Array.isArray(res.shots) ? res.shots : []
      if (!parsed.length) throw new Error('模型没有返回可识别的分镜，请重试或改补充要求')
      setShots(parsed)
      setStatus('preview')
    } catch (err) {
      setStatus('error')
      setError(err instanceof Error ? err.message : '拆分失败')
    }
  }

  const updateShot = (index: number, patch: Partial<AiShot>) => {
    setShots((current) => current.map((shot, i) => (i === index ? { ...shot, ...patch } : shot)))
  }

  const inputStyle = {
    background: 'rgba(255,255,255,.04)',
    borderColor: 'rgba(245,245,244,.16)',
    color: '#f5f5f4',
  }

  return (
    <Modal
      title={null}
      open={open}
      onCancel={onClose}
      footer={null}
      width={720}
      centered
      destroyOnHidden
      transitionName=""
      maskTransitionName=""
    >
      <div style={{ display: 'grid', gap: 16, padding: '4px 0' }} data-canvas-no-zoom>
        <div>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600, color: '#f5f5f4' }}>AI 拆成分镜</h2>
          <p style={{ margin: '6px 0 0', fontSize: 13, opacity: .6, color: '#f5f5f4' }}>
            确认后在画布上生成 3 列镜头卡与一张分镜表；镜号/时长/画幅/景别会带到卡片角标
          </p>
        </div>

        <div style={{ maxHeight: 112, overflow: 'auto', padding: '8px 12px', borderRadius: 8, border: '1px solid rgba(245,245,244,.14)', fontSize: 12, lineHeight: '22px', whiteSpace: 'pre-wrap', opacity: .72, color: '#f5f5f4' }}>
          {sourceText}
        </div>

        <label style={{ display: 'grid', gap: 6 }}>
          <span style={{ fontSize: 13, fontWeight: 500, opacity: .75, color: '#f5f5f4' }}>补充要求（可选）</span>
          <Input.TextArea
            rows={2}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="例如：每镜 3–5 秒，冷色调，小林出镜的镜头用特写"
            disabled={status === 'loading'}
            style={inputStyle}
          />
        </label>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ flex: '0 0 auto', fontSize: 13, fontWeight: 500, opacity: .75, color: '#f5f5f4' }}>分镜数</span>
          <Input
            type="number"
            min={1}
            max={24}
            value={count}
            onChange={(e) => setCount(Math.max(1, Math.min(24, Number(e.target.value) || 1)))}
            disabled={status === 'loading'}
            style={{ ...inputStyle, width: 96 }}
          />
          <span style={{ fontSize: 12, opacity: .5, color: '#f5f5f4' }}>1–24，模型可能按剧情微调</span>
        </div>

        {status === 'loading' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 16, borderRadius: 8, border: '1px solid rgba(245,245,244,.14)', fontSize: 13, opacity: .7, color: '#f5f5f4' }}>
            <Spin size="small" /> 正在拆分剧本…
          </div>
        ) : null}
        {status === 'error' ? (
          <div style={{ padding: 12, borderRadius: 8, border: '1px solid rgba(248,113,113,.5)', background: 'rgba(248,113,113,.06)', fontSize: 13, color: '#f87171' }}>
            {error}
          </div>
        ) : null}

        {status === 'preview' ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 500, opacity: .75, color: '#f5f5f4' }}>已拆出 {shots.length} 镜，可逐条改</div>
            <div style={{ maxHeight: 300, overflow: 'auto', display: 'grid', gap: 8, paddingRight: 4 }}>
              {shots.map((shot, index) => (
                <div key={index} style={{ display: 'grid', gap: 6, padding: 10, borderRadius: 8, border: '1px solid rgba(245,245,244,.14)' }}>
                  <Input size="small" value={shot.title} onChange={(e) => updateShot(index, { title: e.target.value })} placeholder="分镜标题" aria-label="分镜标题" style={inputStyle} />
                  <Input.TextArea size="small" rows={2} value={shot.content} onChange={(e) => updateShot(index, { content: e.target.value })} placeholder="分镜描述" aria-label="分镜描述" style={inputStyle} />
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
                    <Input
                      size="small"
                      value={shot.duration ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value.trim()
                        const value = raw === '' ? null : Number(raw)
                        updateShot(index, { duration: Number.isFinite(value as number) && (value as number) > 0 ? value : null })
                      }}
                      placeholder="时长（秒）"
                      aria-label="镜头时长"
                      suffix={<span style={{ fontSize: 11, opacity: .5 }}>秒</span>}
                      style={inputStyle}
                    />
                    <Input size="small" value={shot.resolution ?? ''} onChange={(e) => updateShot(index, { resolution: e.target.value })} placeholder="画幅，如 9:16" aria-label="镜头画幅" style={inputStyle} />
                    <Input size="small" value={shot.framing ?? ''} onChange={(e) => updateShot(index, { framing: e.target.value })} placeholder="景别，如 中景" aria-label="镜头景别" style={inputStyle} />
                  </div>
                </div>
              ))}
            </div>
            <p style={{ margin: 0, fontSize: 12, opacity: .5, color: '#f5f5f4' }}>确认后才会在画布上创建节点，取消则不改动画布</p>
          </div>
        ) : null}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
          <Button onClick={onClose}>取消</Button>
          {status === 'preview' ? (
            <>
              <Tooltip title="改补充要求或分镜数后重新生成">
                <Button onClick={() => void run()}>重新拆分</Button>
              </Tooltip>
              <Button type="primary" onClick={() => onConfirm(shots)}>确认生成 {shots.length} 张镜头卡</Button>
            </>
          ) : (
            <Button type="primary" loading={status === 'loading'} disabled={!sourceText.trim() || !connectors.length} onClick={() => void run()}>AI 拆分</Button>
          )}
        </div>
      </div>
    </Modal>
  )
}
