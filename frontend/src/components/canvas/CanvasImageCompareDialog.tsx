/*
 * 对比查看弹窗（任务 10）——参考项目没有这个形态，按本体需要自定：
 * 从画布 dock 打开（画布上至少有两张图才可用），弹窗里自己挑 A / B 两张图，
 * 两种看法：
 *   1. 叠加分割：两张图叠在同一个框里，拖中间分割线看前后差异（默认）
 *   2. 并排：左右两栏等比显示，适合看整体差异
 *
 * 为什么在弹窗里挑图、而不是「先选中两个节点再点对比」：
 * 画布目前只支持单选（没有 Shift 框选），要求多选等于这功能默认不可用。
 * 打开时默认 A = 当前选中的图，B = 它的上游图（没有上游就取画布上另一张）。
 *
 * 只用 <img> 做叠加，不做像素运算，所以外部 CDN 图（缺 CORS）也能看。
 * 弹窗打开时挂 `useDialogKeyGuard`：画布的 Delete 是 window 冒泡监听，
 * 不拦的话在弹窗里按 Delete 会把还选中的源节点删掉。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Empty, Modal, Segmented, Select } from 'antd'
import { useDialogKeyGuard } from './canvasImageEdit'

export type CanvasCompareImage = {
  id: string
  url: string
  title: string
}

type CompareMode = 'split' | 'side'

const STAGE_HEIGHT = 520

function titleChip(text: string, side: 'left' | 'right') {
  return (
    <span
      style={{
        position: 'absolute',
        top: 12,
        [side]: 12,
        maxWidth: '46%',
        padding: '4px 10px',
        borderRadius: 999,
        fontSize: 12,
        lineHeight: '18px',
        color: 'rgba(245,245,244,.9)',
        background: 'rgba(18,17,15,.78)',
        border: '1px solid rgba(255,255,255,.14)',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        pointerEvents: 'none',
      } as React.CSSProperties}
    >
      {text}
    </span>
  )
}

export default function CanvasImageCompareDialog({
  open,
  images,
  defaultBeforeId,
  defaultAfterId,
  onClose,
}: {
  open: boolean
  images: CanvasCompareImage[]
  defaultBeforeId?: string
  defaultAfterId?: string
  onClose: () => void
}) {
  const [mode, setMode] = useState<CompareMode>('split')
  const [percent, setPercent] = useState(50)
  const [beforeId, setBeforeId] = useState<string>('')
  const [afterId, setAfterId] = useState<string>('')
  const stageRef = useRef<HTMLDivElement | null>(null)
  const draggingRef = useRef(false)

  useDialogKeyGuard(open)

  const options = useMemo(
    () => images.map((item) => ({ value: item.id, label: item.title || item.id })),
    [images],
  )

  // 打开时重置：默认 A 取传入的选中节点，B 取传入的上游；缺哪个就按画布顺序补
  useEffect(() => {
    if (!open) return
    setMode('split')
    setPercent(50)
    const ids = images.map((item) => item.id)
    const fallbackA = ids[0] || ''
    const fallbackB = ids.find((id) => id !== fallbackA) || ''
    const nextA = defaultBeforeId && ids.includes(defaultBeforeId) ? defaultBeforeId : fallbackA
    const nextB = defaultAfterId && ids.includes(defaultAfterId) && defaultAfterId !== nextA
      ? defaultAfterId
      : ids.find((id) => id !== nextA) || ''
    setBeforeId(nextA)
    setAfterId(nextB)
  }, [open, images, defaultBeforeId, defaultAfterId])

  const before = images.find((item) => item.id === beforeId) || null
  const after = images.find((item) => item.id === afterId) || null

  const updatePercent = (clientX: number) => {
    const rect = stageRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    const next = ((clientX - rect.left) / rect.width) * 100
    setPercent(Math.min(100, Math.max(0, Math.round(next * 10) / 10)))
  }

  return (
    <Modal
      title="对比查看"
      open={open}
      onCancel={onClose}
      footer={null}
      width={1040}
      centered
      destroyOnHidden
      transitionName=""
      maskTransitionName=""
    >
      <div style={{ display: 'grid', gap: 14 }} data-canvas-no-zoom>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, opacity: 0.6 }}>A</span>
            <Select
              size="small"
              style={{ width: 210 }}
              value={beforeId || undefined}
              options={options.filter((item) => item.value !== afterId)}
              onChange={(value) => setBeforeId(value)}
              placeholder="选择图 A"
            />
            <span style={{ fontSize: 12, opacity: 0.6 }}>B</span>
            <Select
              size="small"
              style={{ width: 210 }}
              value={afterId || undefined}
              options={options.filter((item) => item.value !== beforeId)}
              onChange={(value) => setAfterId(value)}
              placeholder="选择图 B"
            />
          </div>
          <Segmented
            value={mode}
            options={[
              { label: '叠加分割', value: 'split' },
              { label: '并排', value: 'side' },
            ]}
            onChange={(value) => setMode(value as CompareMode)}
          />
        </div>

        {!before || !after ? (
          <div style={{ display: 'grid', placeItems: 'center', height: STAGE_HEIGHT, border: '1px dashed rgba(245,245,244,.18)', borderRadius: 12 }}>
            <Empty description="画布上还没有两张可对比的图" image={Empty.PRESENTED_IMAGE_SIMPLE} />
          </div>
        ) : mode === 'split' ? (
          <div
            ref={stageRef}
            data-compare-stage
            style={{
              position: 'relative',
              height: STAGE_HEIGHT,
              borderRadius: 12,
              overflow: 'hidden',
              background: '#0d0c0b',
              border: '1px solid rgba(245,245,244,.14)',
              cursor: 'ew-resize',
              touchAction: 'none',
              userSelect: 'none',
            }}
            onPointerDown={(event) => {
              draggingRef.current = true
              event.currentTarget.setPointerCapture(event.pointerId)
              updatePercent(event.clientX)
            }}
            onPointerMove={(event) => {
              if (!draggingRef.current) return
              updatePercent(event.clientX)
            }}
            onPointerUp={(event) => {
              draggingRef.current = false
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId)
              }
            }}
            onPointerCancel={() => { draggingRef.current = false }}
          >
            <img
              src={before.url}
              alt={before.title || 'A'}
              draggable={false}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }}
            />
            <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 0 0 ${percent}%)` }}>
              <img
                src={after.url}
                alt={after.title || 'B'}
                draggable={false}
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            </div>
            {titleChip(`A · ${before.title}`, 'left')}
            {titleChip(`B · ${after.title}`, 'right')}
            <div
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: `${percent}%`,
                width: 2,
                transform: 'translateX(-1px)',
                background: 'rgba(34,211,238,.95)',
                boxShadow: '0 0 12px rgba(34,211,238,.55)',
                pointerEvents: 'none',
              }}
            />
            <div
              style={{
                position: 'absolute',
                top: '50%',
                left: `${percent}%`,
                width: 34,
                height: 34,
                marginLeft: -17,
                marginTop: -17,
                borderRadius: '50%',
                display: 'grid',
                placeItems: 'center',
                background: 'rgba(18,17,15,.92)',
                border: '1px solid rgba(34,211,238,.85)',
                color: 'rgba(224,251,255,.95)',
                fontSize: 13,
                letterSpacing: -2,
                pointerEvents: 'none',
              }}
            >
              ‹›
            </div>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {[before, after].map((item, index) => (
              <div
                key={item.id}
                style={{
                  display: 'grid',
                  gap: 8,
                  border: '1px solid rgba(245,245,244,.14)',
                  borderRadius: 12,
                  padding: 10,
                  background: 'rgba(255,255,255,.03)',
                }}
              >
                <div style={{ fontSize: 12, opacity: 0.72, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {index === 0 ? 'A · ' : 'B · '}{item.title}
                </div>
                {/* 图要绝对定位铺满：grid 行高是 auto，img 的 height:100% 会退化成 auto，
                    图超出容器被 overflow:hidden 切掉（2026-12-06 实测踩过）。 */}
                <div style={{ position: 'relative', height: STAGE_HEIGHT - 70, borderRadius: 8, background: '#0d0c0b', overflow: 'hidden' }}>
                  <img
                    src={item.url}
                    alt={item.title}
                    draggable={false}
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}
