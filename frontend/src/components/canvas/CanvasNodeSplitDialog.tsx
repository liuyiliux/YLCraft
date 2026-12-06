/*
 * 切分弹窗 —— 移植参考项目 canvas-oss 的 `canvas-node-split-dialog.tsx`。
 * 行列数 + 可拖的横/纵分割线（可加线、Delete 删选中线、撤销/重做、缩放平移），
 * 确认后由调用方决定落点（本体口径：右侧按网格建 N 个图片子节点 + N 条连线）。
 *
 * 与参考项目唯一的口径差别：单边上限 6（参考是 12），即最多 6×6 = 36 片——
 * 每片都要上传素材库，144 片会把请求打爆，画布上也没法用。
 * 注意：这个弹窗**不能**用 `useDialogKeyGuard`（那个守卫会把 Delete 拦死），
 * Delete 在这里要用来删线，所以自己在 capture 阶段拦，顺带挡住画布的删除节点。
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Button, InputNumber, Modal, Tooltip } from 'antd'
import {
  AppstoreOutlined,
  DeleteOutlined,
  InsertRowBelowOutlined,
  InsertRowRightOutlined,
  RedoOutlined,
  ReloadOutlined,
  UndoOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons'
import { readImageMeta, type CanvasImageSplitParams } from './canvasImageEdit'
import { useImageEditorViewport } from './useImageEditorViewport'

export type { CanvasImageSplitParams }

const maxGridSize = 6
const defaultParams: CanvasImageSplitParams = { rows: 2, columns: 2, horizontalLines: [0.5], verticalLines: [0.5] }
type ActiveLine = { axis: 'horizontal' | 'vertical'; index: number } | null

export default function CanvasNodeSplitDialog({
  dataUrl,
  open,
  onClose,
  onConfirm,
}: {
  dataUrl: string
  open: boolean
  onClose: () => void
  onConfirm: (params: CanvasImageSplitParams) => void
}) {
  const [params, setParams] = useState<CanvasImageSplitParams>(defaultParams)
  const [image, setImage] = useState<{ width: number; height: number } | null>(null)
  const [active, setActive] = useState<ActiveLine>(null)
  const historyRef = useRef<CanvasImageSplitParams[]>([])
  const redoRef = useRef<CanvasImageSplitParams[]>([])
  const dragAbortRef = useRef<AbortController | null>(null)
  const [historySize, setHistorySize] = useState(0)
  const [redoSize, setRedoSize] = useState(0)
  const viewport = useImageEditorViewport(image, open)
  const previewRef = viewport.stageRef
  const horizontalLines = params.horizontalLines || []
  const verticalLines = params.verticalLines || []
  const rows = horizontalLines.length + 1
  const columns = verticalLines.length + 1
  const total = rows * columns
  const pieceSize = image
    ? { width: Math.max(1, Math.floor(image.width / columns)), height: Math.max(1, Math.floor(image.height / rows)) }
    : null

  useEffect(() => {
    if (!open) return
    setParams(defaultParams)
    setActive(null)
    setImage(null)
    historyRef.current = []
    redoRef.current = []
    setHistorySize(0)
    setRedoSize(0)
  }, [dataUrl, open])

  useEffect(() => {
    if (!open) return
    void readImageMeta(dataUrl).then(setImage).catch(() => setImage(null))
  }, [dataUrl, open])

  useEffect(() => {
    if (!open) dragAbortRef.current?.abort()
    return () => dragAbortRef.current?.abort()
  }, [open])

  const update = (key: 'rows' | 'columns', value: string | number | null) => {
    const count = clampGrid(value ?? params[key])
    pushHistory(historyRef, redoRef, params, setHistorySize, setRedoSize)
    setActive(null)
    setParams((current) => ({
      ...current,
      [key]: count,
      [key === 'rows' ? 'horizontalLines' : 'verticalLines']: buildGridLines(count),
    }))
  }
  const addLine = (axis: 'horizontal' | 'vertical') => {
    const key = axis === 'horizontal' ? 'horizontalLines' : 'verticalLines'
    const currentLines = params[key] || []
    if (currentLines.length + 1 >= maxGridSize) return
    pushHistory(historyRef, redoRef, params, setHistorySize, setRedoSize)
    const spot = findLineSpot(currentLines)
    const lines = [...currentLines, spot].sort((a, b) => a - b)
    setActive({ axis, index: lines.indexOf(spot) })
    setParams({
      ...params,
      [key]: lines,
      rows: axis === 'horizontal' ? lines.length + 1 : params.rows,
      columns: axis === 'vertical' ? lines.length + 1 : params.columns,
    })
  }
  const deleteLine = useCallback(() => {
    if (!active) return
    pushHistory(historyRef, redoRef, params, setHistorySize, setRedoSize)
    setParams((current) => {
      const key = active.axis === 'horizontal' ? 'horizontalLines' : 'verticalLines'
      const lines = (current[key] || []).filter((_, index) => index !== active.index)
      return {
        ...current,
        [key]: lines,
        rows: active.axis === 'horizontal' ? lines.length + 1 : current.rows,
        columns: active.axis === 'vertical' ? lines.length + 1 : current.columns,
      }
    })
    setActive(null)
  }, [active, params])
  const startDrag = (axis: 'horizontal' | 'vertical', index: number, event: ReactPointerEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setActive({ axis, index })
    const box = previewRef.current?.getBoundingClientRect()
    if (!box) return
    pushHistory(historyRef, redoRef, params, setHistorySize, setRedoSize)
    dragAbortRef.current?.abort()
    const controller = new AbortController()
    dragAbortRef.current = controller
    const move = (moveEvent: PointerEvent) => setLine(
      axis,
      index,
      axis === 'horizontal'
        ? (moveEvent.clientY - box.top) / box.height
        : (moveEvent.clientX - box.left) / box.width,
    )
    const stop = () => controller.abort()
    window.addEventListener('pointermove', move, { signal: controller.signal })
    window.addEventListener('pointerup', stop, { signal: controller.signal })
    window.addEventListener('pointercancel', stop, { signal: controller.signal })
  }
  const setLine = (axis: 'horizontal' | 'vertical', index: number, value: number) => {
    setParams((current) => {
      const key = axis === 'horizontal' ? 'horizontalLines' : 'verticalLines'
      const lines = [...(current[key] || [])]
      lines[index] = clampLine(value, lines[index - 1] ?? 0, lines[index + 1] ?? 1)
      return { ...current, [key]: lines }
    })
  }
  const resetLines = () => {
    pushHistory(historyRef, redoRef, params, setHistorySize, setRedoSize)
    setActive(null)
    setParams((current) => ({
      ...current,
      horizontalLines: buildGridLines(current.rows),
      verticalLines: buildGridLines(current.columns),
    }))
  }
  const undoSplit = useCallback(() => {
    const previous = historyRef.current.pop()
    if (!previous) return
    redoRef.current.push(cloneSplitParams(params))
    setParams(previous)
    setActive(null)
    setHistorySize(historyRef.current.length)
    setRedoSize(redoRef.current.length)
  }, [params])
  const redoSplit = useCallback(() => {
    const next = redoRef.current.pop()
    if (!next) return
    historyRef.current.push(cloneSplitParams(params))
    setParams(next)
    setActive(null)
    setHistorySize(historyRef.current.length)
    setRedoSize(redoRef.current.length)
  }, [params])

  /* 撤销 / 重做 / Delete 删线。capture 阶段拦下，顺带挡住画布的「删除选中节点」。 */
  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest("input,textarea,[contenteditable='true']")) return
      const key = event.key.toLowerCase()
      const isUndo = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && key === 'z'
      const isRedo = (event.metaKey || event.ctrlKey) && !event.altKey && ((event.shiftKey && key === 'z') || (!event.shiftKey && key === 'y'))
      const isDelete = event.key === 'Delete' || event.key === 'Backspace'
      if (!isUndo && !isRedo && !isDelete) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      if (isDelete) deleteLine()
      else if (isRedo) redoSplit()
      else undoSplit()
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [deleteLine, open, redoSplit, undoSplit])

  const confirmParams: CanvasImageSplitParams = { ...params, horizontalLines, verticalLines, rows, columns }

  return (
    <Modal
      title="切分图片"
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
        <div style={{ fontSize: 13, opacity: 0.7, lineHeight: 1.7 }}>
          <div>生成 {total} 个图片子节点，并按原图网格排列到画布右侧（单边最多 {maxGridSize}，共 {maxGridSize * maxGridSize} 片）</div>
          <div style={{ fontSize: 12, opacity: 0.8 }}>
            拖线改位置 · Delete 删除选中线 · Ctrl/Cmd+Z 撤回 · Ctrl/Cmd+Shift+Z 重做 · 滚轮缩放 · 按住空格拖动平移
          </div>
        </div>

        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(260px, 1fr) 260px' }}>
          <div style={{ border: '1px solid rgba(245,245,244,.14)', borderRadius: 12, padding: 12 }}>
            <div
              ref={viewport.viewportRef}
              {...viewport.panHandlers}
              style={{
                position: 'relative',
                height: 340,
                minHeight: 300,
                borderRadius: 8,
                background: 'rgba(255,255,255,.04)',
                overflow: viewport.overflow,
                cursor: viewport.cursor,
              }}
            >
              <div style={{ position: 'relative', ...viewport.contentStyle }}>
                <div
                  ref={previewRef}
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
                    <img src={dataUrl} alt="" draggable={false} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain' }} />
                  </div>
                  <SplitGrid horizontalLines={horizontalLines} verticalLines={verticalLines} active={active} onPointerDown={startDrag} />
                </div>
              </div>
            </div>
            <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <Tooltip title="撤回切图调整 (Ctrl/Cmd+Z)">
                  <Button type="text" icon={<UndoOutlined />} disabled={!historySize} aria-label="撤回切图调整" onClick={undoSplit} />
                </Tooltip>
                <Tooltip title="重做切图调整 (Ctrl/Cmd+Shift+Z)">
                  <Button type="text" icon={<RedoOutlined />} disabled={!redoSize} aria-label="重做切图调整" onClick={redoSplit} />
                </Tooltip>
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
              <span style={{ fontWeight: 600 }}>{image ? `${image.width} x ${image.height} px` : '读取中'}</span>
            </div>
          </div>

          <div style={{ display: 'grid', gap: 14, alignContent: 'start' }}>
            <label style={{ display: 'grid', gap: 6 }}>
              <span style={{ fontSize: 13, opacity: 0.75 }}>行数</span>
              <InputNumber style={{ width: '100%' }} min={1} max={maxGridSize} precision={0} value={rows} onChange={(value) => update('rows', value)} />
            </label>
            <label style={{ display: 'grid', gap: 6 }}>
              <span style={{ fontSize: 13, opacity: 0.75 }}>列数</span>
              <InputNumber style={{ width: '100%' }} min={1} max={maxGridSize} precision={0} value={columns} onChange={(value) => update('columns', value)} />
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <Button icon={<InsertRowBelowOutlined />} onClick={() => addLine('horizontal')}>横向线</Button>
              <Button icon={<InsertRowRightOutlined />} onClick={() => addLine('vertical')}>纵向线</Button>
              <Button icon={<DeleteOutlined />} disabled={!active} onClick={deleteLine}>删除线</Button>
              <Button icon={<ReloadOutlined />} onClick={resetLines}>重置线</Button>
            </div>
            <div style={{ border: '1px solid rgba(245,245,244,.14)', borderRadius: 12, padding: '10px 14px', fontSize: 13 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.6 }}>切片数量</span>
                <span style={{ fontWeight: 600 }}>{total} 个</span>
              </div>
              <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.6 }}>平均约</span>
                <span style={{ fontWeight: 600 }}>{pieceSize ? `${pieceSize.width} x ${pieceSize.height}` : '未知'}</span>
              </div>
            </div>
            <Button type="primary" size="large" icon={<AppstoreOutlined />} onClick={() => onConfirm(confirmParams)}>生成子节点</Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

function SplitGrid({
  horizontalLines,
  verticalLines,
  active,
  onPointerDown,
}: {
  horizontalLines: number[]
  verticalLines: number[]
  active: ActiveLine
  onPointerDown: (axis: 'horizontal' | 'vertical', index: number, event: ReactPointerEvent) => void
}) {
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {verticalLines.map((line, index) => (
        <div
          key={`column-${index}`}
          style={{ position: 'absolute', top: 0, bottom: 0, width: 16, marginLeft: -8, cursor: 'ew-resize', pointerEvents: 'auto', left: `${line * 100}%` }}
          onPointerDown={(event) => onPointerDown('vertical', index, event)}
        >
          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: 0,
              height: '100%',
              borderLeft: `1px solid ${active?.axis === 'vertical' && active.index === index ? '#fcd34d' : 'rgba(255,255,255,.9)'}`,
              boxShadow: '0 0 0 1px rgba(0,0,0,.35)',
            }}
          />
        </div>
      ))}
      {horizontalLines.map((line, index) => (
        <div
          key={`row-${index}`}
          style={{ position: 'absolute', left: 0, right: 0, height: 16, marginTop: -8, cursor: 'ns-resize', pointerEvents: 'auto', top: `${line * 100}%` }}
          onPointerDown={(event) => onPointerDown('horizontal', index, event)}
        >
          <div
            style={{
              position: 'absolute',
              top: '50%',
              left: 0,
              width: '100%',
              borderTop: `1px solid ${active?.axis === 'horizontal' && active.index === index ? '#fcd34d' : 'rgba(255,255,255,.9)'}`,
              boxShadow: '0 0 0 1px rgba(0,0,0,.35)',
            }}
          />
        </div>
      ))}
    </div>
  )
}

function buildGridLines(count: number) {
  return Array.from({ length: Math.max(1, count) - 1 }, (_, index) => (index + 1) / count)
}

function findLineSpot(lines: number[]) {
  const cuts = [0, ...lines, 1].sort((a, b) => a - b)
  let spot = 0.5
  let max = 0
  for (let index = 0; index < cuts.length - 1; index += 1) {
    const gap = cuts[index + 1] - cuts[index]
    if (gap > max) {
      max = gap
      spot = cuts[index] + gap / 2
    }
  }
  return spot
}

function clampLine(value: number, min: number, max: number) {
  return Math.min(max - 0.01, Math.max(min + 0.01, value))
}

function clampGrid(value: string | number) {
  const numberValue = Number(value)
  return Math.min(maxGridSize, Math.max(1, Math.round(Number.isFinite(numberValue) ? numberValue : 1)))
}

function cloneSplitParams(params: CanvasImageSplitParams): CanvasImageSplitParams {
  return {
    ...params,
    horizontalLines: [...(params.horizontalLines || [])],
    verticalLines: [...(params.verticalLines || [])],
  }
}

function pushHistory(
  historyRef: { current: CanvasImageSplitParams[] },
  redoRef: { current: CanvasImageSplitParams[] },
  params: CanvasImageSplitParams,
  setHistorySize: (size: number) => void,
  setRedoSize: (size: number) => void,
) {
  historyRef.current.push(cloneSplitParams(params))
  if (historyRef.current.length > 50) historyRef.current.shift()
  redoRef.current = []
  setHistorySize(historyRef.current.length)
  setRedoSize(0)
}
