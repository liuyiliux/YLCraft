/*
 * 蒙版编辑弹窗 —— 移植参考项目 canvas-oss 的 `canvas-node-mask-edit-dialog.tsx`。
 * 画布上画笔/橡皮涂蒙版（预览层蓝色半透明），确认时把「原图 + 蓝色蒙版叠加」合成一张 PNG
 * 交回调用方；本体第一刀不接后端 inpaint，生成走「参考图路线」（原图 + 蒙版图当参考图）。
 * 笔刷大小：滑块，或 Alt + 左右拖动（参考项目同款）。
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Button, Input, Modal, Slider, Tooltip } from 'antd'
import {
  ClearOutlined,
  HighlightOutlined,
  PictureOutlined,
  RedoOutlined,
  ReloadOutlined,
  ThunderboltOutlined,
  UndoOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons'
import { readImageMeta, useDialogKeyGuard } from './canvasImageEdit'
import { useImageEditorViewport } from './useImageEditorViewport'

export type CanvasImageMaskEditPayload = {
  prompt: string
  /** 原图 + 半透明蓝色标记，给模型看「要改哪里」 */
  maskDataUrl: string
  /**
   * 纯蒙版（只有涂抹区不透明，其余透明），**不给模型看**，只用于生成后的像素级贴回：
   * 结果图只在蒙版内生效，蒙版外 100% 用原图像素，手/背景/衣服不会被模型连带改掉。
   */
  maskOnlyDataUrl: string
  generate: boolean
}

type DrawMode = 'paint' | 'erase'
type Point = { x: number; y: number }
type MaskStroke = { mode: DrawMode; size: number; points: Point[] }
type BrushPreview = { x: number; y: number; size: number; adjusting: boolean }

const defaultBrushSize = 100
const maskOverlayColor = '#2563eb'
const maskOverlayAlpha = 0.4

export default function CanvasNodeMaskEditDialog({
  dataUrl,
  open,
  onClose,
  onConfirm,
}: {
  dataUrl: string
  open: boolean
  onClose: () => void
  onConfirm: (payload: CanvasImageMaskEditPayload) => void
}) {
  const maskCanvasRef = useRef<HTMLCanvasElement>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const drawingRef = useRef<{ active: boolean; stroke: MaskStroke | null }>({ active: false, stroke: null })
  const brushAdjustRef = useRef<{ active: boolean; pointerId: number; startX: number; startSize: number; previewX: number; previewY: number } | null>(null)
  const historyRef = useRef<MaskStroke[]>([])
  const redoRef = useRef<MaskStroke[]>([])
  const [image, setImage] = useState<{ width: number; height: number } | null>(null)
  const [prompt, setPrompt] = useState('')
  const [brushSize, setBrushSize] = useState(defaultBrushSize)
  const [mode, setMode] = useState<DrawMode>('paint')
  const [error, setError] = useState('')
  const [historySize, setHistorySize] = useState(0)
  const [redoSize, setRedoSize] = useState(0)
  const [brushPreview, setBrushPreview] = useState<BrushPreview | null>(null)
  const viewport = useImageEditorViewport(image, open)

  useDialogKeyGuard(open)

  useEffect(() => {
    if (!open) return
    setPrompt('')
    setBrushSize(defaultBrushSize)
    setMode('paint')
    setError('')
    setHistorySize(0)
    setRedoSize(0)
    setBrushPreview(null)
    historyRef.current = []
    redoRef.current = []
    brushAdjustRef.current = null
    drawingRef.current = { active: false, stroke: null }
    void readImageMeta(dataUrl).then(setImage).catch(() => setImage(null))
  }, [dataUrl, open])

  useEffect(() => {
    clearCanvas(maskCanvasRef.current)
    clearCanvas(previewCanvasRef.current)
  }, [image])

  const draw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = readCanvasPoint(event.currentTarget, event.clientX, event.clientY)
    const maskCanvas = maskCanvasRef.current
    const context = maskCanvas?.getContext('2d', { willReadFrequently: true })
    const previewContext = previewCanvasRef.current?.getContext('2d')
    const stroke = drawingRef.current.stroke
    if (!maskCanvas || !context || !previewContext || !stroke) return
    configureStrokeContext(context, stroke)
    configurePreviewStrokeContext(previewContext, stroke)
    const last = stroke.points[stroke.points.length - 1]
    drawMaskStroke(context, last || point, point, stroke.size)
    drawMaskStroke(previewContext, last || point, point, stroke.size)
    stroke.points.push(point)
    if (stroke.mode === 'paint') setError('')
  }

  const updateBrushPreview = (event: ReactPointerEvent<HTMLCanvasElement>, size = brushSize, adjusting = false) => {
    setBrushPreview({ x: event.clientX, y: event.clientY, size, adjusting })
  }

  const startDraw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if ((event.button === 0 || event.button === 2) && event.altKey) {
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      brushAdjustRef.current = {
        active: true,
        pointerId: event.pointerId,
        startX: event.clientX,
        startSize: brushSize,
        previewX: event.clientX,
        previewY: event.clientY,
      }
      updateBrushPreview(event, brushSize, true)
      return
    }
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    updateBrushPreview(event)
    drawingRef.current = { active: true, stroke: { mode, size: brushSize, points: [] } }
    draw(event)
  }

  const moveDraw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const brushAdjust = brushAdjustRef.current
    if (brushAdjust?.active && event.pointerId === brushAdjust.pointerId) {
      event.preventDefault()
      event.stopPropagation()
      const nextSize = clampBrushSize(brushAdjust.startSize + event.clientX - brushAdjust.startX)
      setBrushSize(nextSize)
      setBrushPreview({ x: brushAdjust.previewX, y: brushAdjust.previewY, size: nextSize, adjusting: true })
      return
    }
    updateBrushPreview(event)
    if (!drawingRef.current.active) return
    event.preventDefault()
    draw(event)
  }

  const stopDraw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const brushAdjust = brushAdjustRef.current
    if (brushAdjust?.active && event.pointerId === brushAdjust.pointerId) {
      brushAdjustRef.current = null
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      updateBrushPreview(event, brushSize)
      return
    }
    const stroke = drawingRef.current.stroke
    drawingRef.current = { active: false, stroke: null }
    if (stroke?.points.length) {
      historyRef.current.push(stroke)
      setHistorySize(historyRef.current.length)
      redoRef.current = []
      setRedoSize(0)
    }
  }

  const undoMask = useCallback(() => {
    if (drawingRef.current.active || !historyRef.current.length) return
    const stroke = historyRef.current.pop()
    if (stroke) redoRef.current.push(stroke)
    setHistorySize(historyRef.current.length)
    setRedoSize(redoRef.current.length)
    replayMask(historyRef.current, maskCanvasRef.current, previewCanvasRef.current)
    setError('')
  }, [])

  const redoMask = useCallback(() => {
    if (drawingRef.current.active || !redoRef.current.length) return
    const stroke = redoRef.current.pop()
    if (stroke) historyRef.current.push(stroke)
    setHistorySize(historyRef.current.length)
    setRedoSize(redoRef.current.length)
    replayMask(historyRef.current, maskCanvasRef.current, previewCanvasRef.current)
    setError('')
  }, [])

  const resetMask = () => {
    historyRef.current = []
    redoRef.current = []
    setHistorySize(0)
    setRedoSize(0)
    clearCanvas(maskCanvasRef.current)
    clearCanvas(previewCanvasRef.current)
    setError('')
  }

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest("input,textarea,[contenteditable='true']")) return
      const key = event.key.toLowerCase()
      const modifier = (event.metaKey || event.ctrlKey) && !event.altKey
      const isUndo = modifier && !event.shiftKey && key === 'z'
      const isRedo = modifier && ((event.shiftKey && key === 'z') || (!event.shiftKey && key === 'y'))
      if (!isUndo && !isRedo) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      if (isRedo) redoMask()
      else undoMask()
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [open, redoMask, undoMask])

  const submit = (generate: boolean) => {
    const nextPrompt = prompt.trim()
    const canvas = maskCanvasRef.current
    const element = imageRef.current
    if (!nextPrompt) return setError('先写一句要把这块改成什么')
    if (!canvas || !element) return
    if (!canvasHasPaint(canvas)) return setError('先在图上涂出要修改的区域')
    onConfirm({
      prompt: nextPrompt,
      maskDataUrl: buildMaskOverlay(element, canvas),
      maskOnlyDataUrl: canvas.toDataURL('image/png'),
      generate,
    })
  }

  return (
    <Modal
      title={null}
      open={open && Boolean(dataUrl)}
      onCancel={onClose}
      footer={null}
      width={980}
      centered
      destroyOnHidden
      transitionName=""
      maskTransitionName=""
    >
      <div style={{ display: 'grid', gap: 20, gridTemplateColumns: 'minmax(360px, 1fr) 320px' }} data-canvas-no-zoom>
        <div
          ref={viewport.viewportRef}
          {...viewport.panHandlers}
          style={{
            position: 'relative',
            height: 'min(68vh, 720px)',
            minHeight: 360,
            borderRadius: 12,
            border: '1px solid rgba(245,245,244,.14)',
            overflow: viewport.overflow,
            cursor: viewport.cursor,
          }}
        >
          <div style={{ position: 'relative', ...viewport.contentStyle }}>
            <div
              ref={viewport.stageRef}
              style={{
                position: 'absolute',
                isolation: 'isolate',
                overflow: 'hidden',
                borderRadius: 8,
                userSelect: 'none',
                backfaceVisibility: 'hidden',
                contain: 'layout paint',
                transform: 'translateZ(0)',
                ...viewport.stageStyle,
              }}
            >
              {image ? (
                <>
                  <canvas ref={maskCanvasRef} width={image.width} height={image.height} style={{ display: 'none' }} />
                  <div style={{ position: 'absolute', left: 0, top: 0, backfaceVisibility: 'hidden', ...viewport.mediaStyle }}>
                    <img
                      ref={imageRef}
                      src={dataUrl}
                      alt=""
                      draggable={false}
                      style={{ position: 'absolute', inset: 0, display: 'block', width: '100%', height: '100%', objectFit: 'contain' }}
                    />
                    <canvas
                      ref={previewCanvasRef}
                      width={image.width}
                      height={image.height}
                      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: 'none', touchAction: 'none', opacity: maskOverlayAlpha }}
                      onPointerDown={startDraw}
                      onPointerMove={moveDraw}
                      onPointerUp={stopDraw}
                      onPointerCancel={stopDraw}
                      onPointerEnter={(event) => updateBrushPreview(event)}
                      onPointerLeave={() => {
                        if (!drawingRef.current.active && !brushAdjustRef.current?.active) setBrushPreview(null)
                      }}
                      onContextMenu={(event) => event.preventDefault()}
                    />
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
        {brushPreview
          ? createPortal(
            <div
              style={{
                position: 'fixed',
                zIndex: 1100,
                pointerEvents: 'none',
                borderRadius: '50%',
                border: `2px solid ${brushPreview.adjusting ? '#fbbf24' : 'rgba(255,255,255,.9)'}`,
                background: brushPreview.adjusting ? 'rgba(0,0,0,.1)' : 'rgba(0,0,0,.05)',
                boxShadow: '0 0 0 1px rgba(0,0,0,.8)',
                left: brushPreview.x,
                top: brushPreview.y,
                width: Math.max(4, brushPreview.size * viewport.imageScale),
                aspectRatio: 1,
                transform: 'translate(-50%, -50%)',
              }}
            >
              {brushPreview.adjusting ? (
                <span style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', borderRadius: 4, background: 'rgba(0,0,0,.75)', padding: '2px 6px', fontSize: 12, fontWeight: 600, color: '#fff' }}>
                  {brushSize}px
                </span>
              ) : null}
            </div>,
            document.body,
          )
          : null}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, minHeight: 360 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600, color: '#f5f5f4' }}>蒙版编辑</h2>
            <div style={{ marginTop: 8, fontSize: 13, opacity: 0.6, color: '#f5f5f4' }}>
              {image ? `${image.width} x ${image.height}px` : '读取中…'}
            </div>
            <div style={{ marginTop: 8, fontSize: 12, lineHeight: '20px', opacity: 0.55, color: '#f5f5f4' }}>
              涂出要改的区域，再写一句要改成什么。Alt + 左右拖动可调笔刷大小；滚轮缩放，按住空格拖动平移。
            </div>
            <div style={{ marginTop: 6, fontSize: 12, lineHeight: '20px', color: 'rgba(34,211,238,.85)' }}>
              生成后只把标记区内的像素贴回原图，标记区外（比如手的肤色、衣服、背景）保持原样。
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Button type={mode === 'paint' ? 'primary' : 'default'} icon={<HighlightOutlined />} onClick={() => setMode('paint')}>画笔</Button>
            <Button type={mode === 'erase' ? 'primary' : 'default'} icon={<ClearOutlined />} onClick={() => setMode('erase')}>橡皮</Button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderRadius: 8, border: '1px solid rgba(245,245,244,.14)', padding: '4px 8px' }}>
            <Tooltip title="撤销（Ctrl/Cmd + Z）">
              <Button type="text" icon={<UndoOutlined />} disabled={!historySize} aria-label="撤销" onClick={undoMask} />
            </Tooltip>
            <Tooltip title="重做（Ctrl/Cmd + Shift + Z）">
              <Button type="text" icon={<RedoOutlined />} disabled={!redoSize} aria-label="重做" onClick={redoMask} />
            </Tooltip>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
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
            </div>
          </div>

          <div style={{ display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13, color: '#f5f5f4' }}>
              <span style={{ fontWeight: 500, opacity: 0.75 }}>笔刷大小</span>
              <span style={{ fontWeight: 600 }}>{brushSize}px</span>
            </div>
            <Slider min={8} max={160} step={2} value={brushSize} onChange={setBrushSize} />
          </div>

          <div style={{ display: 'grid', gap: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 500, opacity: 0.75, color: '#f5f5f4' }}>修改说明</div>
            <Input.TextArea
              rows={6}
              value={prompt}
              status={error && !prompt.trim() ? 'error' : undefined}
              placeholder="例如：把这里换成一只戴草帽的橘猫，背景保持不变"
              onChange={(event) => {
                setPrompt(event.target.value)
                setError('')
              }}
            />
            {error ? <div style={{ fontSize: 12, fontWeight: 500, color: '#ef4444' }}>{error}</div> : null}
          </div>

          <div style={{ marginTop: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Button icon={<ReloadOutlined />} onClick={resetMask}>重置</Button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Button icon={<PictureOutlined />} onClick={() => submit(false)}>只导出蒙版图</Button>
              <Button type="primary" icon={<ThunderboltOutlined />} onClick={() => submit(true)}>生成</Button>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}

function readCanvasPoint(canvas: HTMLCanvasElement, clientX: number, clientY: number) {
  const rect = canvas.getBoundingClientRect()
  return {
    x: ((clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
    y: ((clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
  }
}

function clampBrushSize(value: number) {
  return Math.min(160, Math.max(8, Math.round(value / 2) * 2))
}

function clearCanvas(canvas: HTMLCanvasElement | null) {
  const context = canvas?.getContext('2d', { willReadFrequently: true })
  if (!canvas || !context) return
  context.clearRect(0, 0, canvas.width, canvas.height)
}

function drawMaskStroke(context: CanvasRenderingContext2D, from: { x: number; y: number }, to: { x: number; y: number }, size: number) {
  if (from.x === to.x && from.y === to.y) {
    context.beginPath()
    context.arc(to.x, to.y, size / 2, 0, Math.PI * 2)
    context.fill()
    return
  }
  context.beginPath()
  context.moveTo(from.x, from.y)
  context.lineTo(to.x, to.y)
  context.stroke()
}

function configureStrokeContext(context: CanvasRenderingContext2D, stroke: MaskStroke) {
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.lineWidth = stroke.size
  context.globalCompositeOperation = stroke.mode === 'paint' ? 'source-over' : 'destination-out'
  context.strokeStyle = '#000'
  context.fillStyle = '#000'
}

function configurePreviewStrokeContext(context: CanvasRenderingContext2D, stroke: MaskStroke) {
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.lineWidth = stroke.size
  context.globalCompositeOperation = stroke.mode === 'paint' ? 'source-over' : 'destination-out'
  context.strokeStyle = maskOverlayColor
  context.fillStyle = maskOverlayColor
}

function replayMask(strokes: MaskStroke[], maskCanvas: HTMLCanvasElement | null, previewCanvas: HTMLCanvasElement | null) {
  const context = maskCanvas?.getContext('2d', { willReadFrequently: true })
  const previewContext = previewCanvas?.getContext('2d')
  if (!maskCanvas || !context || !previewCanvas || !previewContext) return
  context.clearRect(0, 0, maskCanvas.width, maskCanvas.height)
  previewContext.clearRect(0, 0, previewCanvas.width, previewCanvas.height)
  for (const stroke of strokes) {
    configureStrokeContext(context, stroke)
    configurePreviewStrokeContext(previewContext, stroke)
    stroke.points.forEach((point, index) => {
      const previous = stroke.points[index - 1] || point
      drawMaskStroke(context, previous, point, stroke.size)
      drawMaskStroke(previewContext, previous, point, stroke.size)
    })
  }
}

function canvasHasPaint(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return false
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] > 0) return true
  }
  return false
}

function buildMaskOverlay(image: HTMLImageElement, selectionCanvas: HTMLCanvasElement) {
  const canvas = document.createElement('canvas')
  canvas.width = selectionCanvas.width
  canvas.height = selectionCanvas.height
  const context = canvas.getContext('2d')
  if (!context) return selectionCanvas.toDataURL('image/png')
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const overlay = document.createElement('canvas')
  overlay.width = canvas.width
  overlay.height = canvas.height
  const overlayContext = overlay.getContext('2d')
  if (!overlayContext) return canvas.toDataURL('image/png')
  overlayContext.drawImage(selectionCanvas, 0, 0)
  overlayContext.globalCompositeOperation = 'source-in'
  overlayContext.fillStyle = maskOverlayColor
  overlayContext.fillRect(0, 0, overlay.width, overlay.height)
  context.globalAlpha = maskOverlayAlpha
  context.drawImage(overlay, 0, 0)
  return canvas.toDataURL('image/png')
}
