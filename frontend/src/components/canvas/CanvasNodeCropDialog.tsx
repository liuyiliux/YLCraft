/*
 * 裁剪弹窗 —— 移植参考项目 canvas-oss 的 `canvas-node-crop-dialog.tsx`。
 * 形态与几何逻辑（8 把手 / 比例预设 / 归一化矩形 / 缩放平移视口）逐条照抄，
 * 只把 tailwind 类名换成内联 style、lucide 图标换成 @ant-design/icons。
 * 确认后由调用方决定落点（本体口径：新建图片节点 + 连线，原图不动）。
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Button, Modal, Segmented, Tooltip } from 'antd'
import { CheckOutlined, CloseOutlined, ZoomInOutlined, ZoomOutOutlined } from '@ant-design/icons'
import { useImageEditorViewport } from './useImageEditorViewport'
import { readImageMeta, useDialogKeyGuard, type CanvasImageCropRect } from './canvasImageEdit'

export type { CanvasImageCropRect }

type DragMode = 'move' | 'resize'
type ResizeHandle = 'n' | 'e' | 's' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

const handles: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const minSize = 0.06
const defaultCrop = { x: 0.12, y: 0.12, width: 0.76, height: 0.76 }

export default function CanvasNodeCropDialog({
  dataUrl,
  open,
  onClose,
  onConfirm,
}: {
  dataUrl: string
  open: boolean
  onClose: () => void
  onConfirm: (crop: CanvasImageCropRect) => void
}) {
  const [crop, setCrop] = useState<CanvasImageCropRect>(defaultCrop)
  const [ratioPreset, setRatioPreset] = useState('free')
  const [fixedRatio, setFixedRatio] = useState<number | null>(null)
  const [image, setImage] = useState<{ width: number; height: number } | null>(null)
  const dragAbortRef = useRef<AbortController | null>(null)
  const viewport = useImageEditorViewport(image, open)
  const boxRef = viewport.stageRef
  const cropSize = image
    ? { width: Math.max(1, Math.round(crop.width * image.width)), height: Math.max(1, Math.round(crop.height * image.height)) }
    : null

  useDialogKeyGuard(open)

  useEffect(() => {
    if (open) {
      setCrop(defaultCrop)
      setRatioPreset('free')
      setFixedRatio(null)
    }
  }, [dataUrl, open])

  useEffect(() => {
    if (!open) return
    void readImageMeta(dataUrl).then(setImage).catch(() => setImage(null))
  }, [dataUrl, open])

  useEffect(() => {
    if (!open) dragAbortRef.current?.abort()
    return () => dragAbortRef.current?.abort()
  }, [open])

  const startDrag = (mode: DragMode, event: ReactPointerEvent, handle?: ResizeHandle) => {
    const box = boxRef.current?.getBoundingClientRect()
    if (!box) return
    event.preventDefault()
    event.stopPropagation()
    dragAbortRef.current?.abort()
    const controller = new AbortController()
    dragAbortRef.current = controller
    const start = { x: event.clientX, y: event.clientY, crop }
    const move = (pointerEvent: PointerEvent) => {
      const dx = (pointerEvent.clientX - start.x) / box.width
      const dy = (pointerEvent.clientY - start.y) / box.height
      setCrop(mode === 'move'
        ? moveCrop(start.crop, dx, dy)
        : resizeCrop(start.crop, dx, dy, handle || 'se', resolveRatio(ratioPreset, image, fixedRatio), box))
    }
    const stop = () => controller.abort()
    document.addEventListener('pointermove', move, { signal: controller.signal })
    document.addEventListener('pointerup', stop, { signal: controller.signal })
    document.addEventListener('pointercancel', stop, { signal: controller.signal })
  }

  return (
    <Modal
      title="裁剪图片"
      open={open && Boolean(dataUrl)}
      onCancel={onClose}
      footer={null}
      width={780}
      centered
      destroyOnHidden
      transitionName=""
      maskTransitionName=""
    >
      <div style={{ display: 'grid', gap: 16 }} data-canvas-no-zoom>
        <div
          ref={viewport.viewportRef}
          {...viewport.panHandlers}
          style={{
            position: 'relative',
            height: 'min(62vh, 620px)',
            minHeight: 340,
            borderRadius: 8,
            background: 'rgba(255,255,255,.04)',
            overflow: viewport.overflow,
            cursor: viewport.cursor,
          }}
        >
          <div style={{ position: 'relative', ...viewport.contentStyle }}>
            <div
              ref={boxRef}
              style={{
                position: 'absolute',
                isolation: 'isolate',
                overflow: 'hidden',
                borderRadius: 8,
                background: '#000',
                userSelect: 'none',
                backfaceVisibility: 'hidden',
                contain: 'layout paint',
                transform: 'translateZ(0)',
                ...viewport.stageStyle,
              }}
            >
              <div style={{ position: 'absolute', left: 0, top: 0, backfaceVisibility: 'hidden', ...viewport.mediaStyle }}>
                <img
                  src={dataUrl}
                  alt=""
                  draggable={false}
                  style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain', opacity: 0.9 }}
                />
              </div>
              <CropMask crop={crop} />
              <div
                style={{
                  position: 'absolute',
                  cursor: 'move',
                  border: '2px solid #fff',
                  boxShadow: '0 0 0 1px rgba(0,0,0,.3), 0 0 28px rgba(0,0,0,.28)',
                  ...cropStyle(crop),
                }}
                onPointerDown={(event) => startDrag('move', event)}
              >
                <div style={{ position: 'absolute', left: 0, right: 0, top: '33.33%', borderTop: '1px solid rgba(255,255,255,.5)', pointerEvents: 'none' }} />
                <div style={{ position: 'absolute', left: 0, right: 0, top: '66.66%', borderTop: '1px solid rgba(255,255,255,.5)', pointerEvents: 'none' }} />
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: '33.33%', borderLeft: '1px solid rgba(255,255,255,.5)', pointerEvents: 'none' }} />
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: '66.66%', borderLeft: '1px solid rgba(255,255,255,.5)', pointerEvents: 'none' }} />
                {handles.map((handle) => (
                  <button
                    key={handle}
                    type="button"
                    aria-label="调整裁剪范围"
                    style={{
                      position: 'absolute',
                      width: 12,
                      height: 12,
                      padding: 0,
                      borderRadius: '50%',
                      border: '1px solid #000',
                      background: '#fff',
                      ...handleStyle(handle),
                    }}
                    onPointerDown={(event) => startDrag('resize', event, handle)}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
          <Tooltip title="缩小">
            <Button type="text" icon={<ZoomOutOutlined />} disabled={!viewport.canZoomOut} aria-label="缩小" onClick={viewport.zoomOut} />
          </Tooltip>
          <button
            type="button"
            style={{ minWidth: 56, textAlign: 'center', fontSize: 12, fontWeight: 600, fontVariantNumeric: 'tabular-nums', opacity: 0.7, background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer' }}
            onClick={viewport.resetZoom}
          >
            {Math.round(viewport.zoom * 100)}%
          </button>
          <Tooltip title="放大">
            <Button type="text" icon={<ZoomInOutlined />} disabled={!viewport.canZoomIn} aria-label="放大" onClick={viewport.zoomIn} />
          </Tooltip>
          <span style={{ marginLeft: 8, fontSize: 12, opacity: 0.55 }}>拖动框体移动，拖圆点改大小；滚轮缩放，按住空格拖动平移</span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderRadius: 8, border: '1px solid rgba(245,245,244,.14)', padding: '8px 12px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, fontSize: 13, opacity: 0.8 }}>
            <span>裁剪尺寸 {cropSize ? `${cropSize.width} x ${cropSize.height}` : '未知'}</span>
            <span>比例 {cropSize ? formatRatio(cropSize.width, cropSize.height) : '未知'}</span>
            {image ? <span>原图 {image.width} x {image.height}</span> : null}
          </div>
          <Segmented
            size="small"
            options={[
              { label: '自由', value: 'free' },
              { label: '固定', value: 'fixed' },
              { label: '原图', value: 'original' },
              ...['1:1', '4:3', '16:9', '9:16'],
            ]}
            value={ratioPreset}
            onChange={(value) => {
              const preset = String(value)
              setRatioPreset(preset)
              const currentRatio = image ? (crop.width * image.width) / Math.max(1, crop.height * image.height) : null
              const nextFixedRatio = preset === 'fixed' ? currentRatio : null
              setFixedRatio(nextFixedRatio)
              const ratio = resolveRatio(preset, image, nextFixedRatio)
              if (ratio && image) setCrop((current) => fitCropToRatio(current, ratio, image))
            }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
          <Button onClick={() => setCrop(defaultCrop)}>重置</Button>
          <Button icon={<CloseOutlined />} onClick={onClose}>取消</Button>
          <Button type="primary" icon={<CheckOutlined />} onClick={() => onConfirm(crop)}>确认裁剪</Button>
        </div>
      </div>
    </Modal>
  )
}

function CropMask({ crop }: { crop: CanvasImageCropRect }) {
  return (
    <>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, background: 'rgba(0,0,0,.55)', height: `${crop.y * 100}%` }} />
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,.55)', height: `${(1 - crop.y - crop.height) * 100}%` }} />
      <div style={{ position: 'absolute', left: 0, top: `${crop.y * 100}%`, width: `${crop.x * 100}%`, height: `${crop.height * 100}%`, background: 'rgba(0,0,0,.55)' }} />
      <div style={{ position: 'absolute', right: 0, top: `${crop.y * 100}%`, width: `${(1 - crop.x - crop.width) * 100}%`, height: `${crop.height * 100}%`, background: 'rgba(0,0,0,.55)' }} />
    </>
  )
}

function moveCrop(crop: CanvasImageCropRect, dx: number, dy: number): CanvasImageCropRect {
  return { ...crop, x: clamp(crop.x + dx, 0, 1 - crop.width), y: clamp(crop.y + dy, 0, 1 - crop.height) }
}

function resizeCrop(
  crop: CanvasImageCropRect,
  dx: number,
  dy: number,
  handle: ResizeHandle,
  aspectRatio: number | null,
  box: DOMRect,
): CanvasImageCropRect {
  const next = { ...crop }
  if (handle.includes('e')) next.width = crop.width + dx
  if (handle.includes('s')) next.height = crop.height + dy
  if (handle.includes('w')) {
    next.x = crop.x + dx
    next.width = crop.width - dx
  }
  if (handle.includes('n')) {
    next.y = crop.y + dy
    next.height = crop.height - dy
  }
  if (aspectRatio) {
    const normalizedRatio = aspectRatio * (box.height / box.width)
    const horizontalOnly = (handle.includes('e') || handle.includes('w')) && !handle.includes('n') && !handle.includes('s')
    const useWidth = horizontalOnly || (handle.length > 1 && Math.abs(dx * box.width) >= Math.abs(dy * box.height))
    if (useWidth) next.height = next.width / normalizedRatio
    else next.width = next.height * normalizedRatio
    if (handle.includes('w')) next.x = crop.x + crop.width - next.width
    if (handle.includes('n')) next.y = crop.y + crop.height - next.height
  }
  if (aspectRatio) {
    const normalizedRatio = aspectRatio * (box.height / box.width)
    const scaleDown = Math.min(1, 1 / Math.max(next.width, 0.001), 1 / Math.max(next.height, 0.001))
    next.width *= scaleDown
    next.height *= scaleDown
    if (next.width < minSize || next.height < minSize) {
      const minimumScale = Math.max(minSize / Math.max(next.width, 0.001), minSize / Math.max(next.height, 0.001))
      next.width *= minimumScale
      next.height *= minimumScale
    }
    next.width = Math.min(next.width, next.height * normalizedRatio)
    next.height = next.width / normalizedRatio
  } else {
    next.width = clamp(next.width, minSize, 1)
    next.height = clamp(next.height, minSize, 1)
  }
  next.x = clamp(next.x, 0, 1 - next.width)
  next.y = clamp(next.y, 0, 1 - next.height)
  return next
}

function resolveRatio(preset: string, image: { width: number; height: number } | null, fixedRatio: number | null) {
  if (preset === 'free' || !image) return null
  if (preset === 'fixed') return fixedRatio
  if (preset === 'original') return image.width / image.height
  const [width, height] = preset.split(':').map(Number)
  return width > 0 && height > 0 ? width / height : null
}

function fitCropToRatio(crop: CanvasImageCropRect, ratio: number, image: { width: number; height: number }): CanvasImageCropRect {
  const normalizedRatio = ratio * (image.height / image.width)
  let width = crop.width
  let height = width / normalizedRatio
  if (height > crop.height) {
    height = crop.height
    width = height * normalizedRatio
  }
  if (width > 1) {
    width = 1
    height = width / normalizedRatio
  }
  if (height > 1) {
    height = 1
    width = height * normalizedRatio
  }
  return {
    x: clamp(crop.x + (crop.width - width) / 2, 0, 1 - width),
    y: clamp(crop.y + (crop.height - height) / 2, 0, 1 - height),
    width,
    height,
  }
}

function cropStyle(crop: CanvasImageCropRect) {
  return { left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.width * 100}%`, height: `${crop.height * 100}%` }
}

function handleStyle(handle: ResizeHandle) {
  const top = handle.includes('n') ? '-6px' : handle.includes('s') ? 'calc(100% - 6px)' : 'calc(50% - 6px)'
  const left = handle.includes('w') ? '-6px' : handle.includes('e') ? 'calc(100% - 6px)' : 'calc(50% - 6px)'
  return { top, left, cursor: `${handle}-resize` }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function formatRatio(width: number, height: number) {
  const divisor = gcd(width, height)
  return `${Math.round(width / divisor)}:${Math.round(height / divisor)}`
}

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : Math.max(1, a)
}
