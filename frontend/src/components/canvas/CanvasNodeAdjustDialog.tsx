/*
 * 本地调整弹窗 —— 旋转翻转 / 滤镜 / 改尺寸，全部纯 canvas，不调模型、不花钱。
 *
 * 为什么不照抄参考项目的「完整编辑」33 项：那个弹窗自己注释写着「原型阶段不真调模型，
 * 点击给出 toast」——照抄等于一次做三十个假按钮。这里只做**标了免费·本地且真能实现**的
 * 那部分，AI 项（去背景 / 扩展画布 / 图层拆分 / 图生 3D）不出现在界面上。
 *
 * 预览与落地共用 `renderAdjustedCanvas`，所以看到的就是导出后的样子。
 * 确认后由调用方决定落点（本体口径：右侧新建图片节点 + 连线，原图不动）。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, InputNumber, Modal, Segmented, Slider, Tooltip } from 'antd'
import {
  CheckOutlined,
  ReloadOutlined,
  RotateLeftOutlined,
  RotateRightOutlined,
  SwapOutlined,
} from '@ant-design/icons'
import {
  MAX_ADJUST_EDGE,
  isAdjustNoop,
  readImageElement,
  renderAdjustedCanvas,
  resolveAdjustNaturalSize,
  useDialogKeyGuard,
  type CanvasImageAdjustParams,
  type CanvasImageUpscaleAlgorithm,
} from './canvasImageEdit'

export type { CanvasImageAdjustParams }

const PREVIEW_MAX_EDGE = 720

const defaultParams: CanvasImageAdjustParams = {
  rotate: 0,
  flipHorizontal: false,
  flipVertical: false,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  hue: 0,
  grayscale: 0,
  sepia: 0,
  invert: 0,
  blur: 0,
  width: 0,
  height: 0,
  algorithm: 'high',
  format: 'png',
  quality: 0.9,
}

const algorithmOptions: { value: CanvasImageUpscaleAlgorithm; label: string; title: string }[] = [
  { value: 'high', label: '清晰', title: '高清插值，适合照片' },
  { value: 'bilinear', label: '平滑', title: '双线性，速度快' },
  { value: 'nearest', label: '像素', title: '最近邻，适合像素风' },
]

/* 8 个滤镜滑杆：前 4 个是相对偏移（-x ~ +x），后 4 个是从 0 叠加（0 = 关）。
   灰度/棕褐/反色/模糊跟 `/image-editor` 的口径一致，别再各写一套参数。 */
const filterSliders: {
  key: 'brightness' | 'contrast' | 'saturation' | 'hue' | 'grayscale' | 'sepia' | 'invert' | 'blur'
  label: string
  min: number
  max: number
  suffix: string
}[] = [
  { key: 'brightness', label: '亮度', min: -100, max: 100, suffix: '' },
  { key: 'contrast', label: '对比度', min: -100, max: 100, suffix: '' },
  { key: 'saturation', label: '饱和度', min: -100, max: 100, suffix: '' },
  { key: 'hue', label: '色相', min: -180, max: 180, suffix: '°' },
  { key: 'grayscale', label: '灰度', min: 0, max: 100, suffix: '%' },
  { key: 'sepia', label: '棕褐', min: 0, max: 100, suffix: '%' },
  { key: 'invert', label: '反色', min: 0, max: 100, suffix: '%' },
  { key: 'blur', label: '模糊', min: 0, max: 20, suffix: 'px' },
]

function clampEdge(value: number) {
  if (!Number.isFinite(value)) return 1
  return Math.min(MAX_ADJUST_EDGE, Math.max(1, Math.round(value)))
}

export default function CanvasNodeAdjustDialog({
  dataUrl,
  open,
  onClose,
  onConfirm,
}: {
  dataUrl: string
  open: boolean
  onClose: () => void
  onConfirm: (params: CanvasImageAdjustParams) => void
}) {
  const [params, setParams] = useState<CanvasImageAdjustParams>(defaultParams)
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [source, setSource] = useState<{ width: number; height: number } | null>(null)
  const [lockRatio, setLockRatio] = useState(true)
  const previewRef = useRef<HTMLCanvasElement | null>(null)

  useDialogKeyGuard(open)

  useEffect(() => {
    if (!open) return
    setParams(defaultParams)
    setImage(null)
    setSource(null)
    setLockRatio(true)
    let cancelled = false
    void readImageElement(dataUrl)
      .then((element) => {
        if (cancelled) return
        const width = element.naturalWidth || element.width
        const height = element.naturalHeight || element.height
        setImage(element)
        setSource({ width, height })
        setParams((current) => ({ ...current, width, height }))
      })
      .catch(() => {
        if (cancelled) return
        setImage(null)
        setSource(null)
      })
    return () => {
      cancelled = true
    }
  }, [dataUrl, open])

  /* 预览：参数一变就按同一套渲染函数重绘（降采样到 720，视觉一致） */
  useEffect(() => {
    if (!open || !image) return
    const handle = requestAnimationFrame(() => {
      const canvas = previewRef.current
      if (!canvas) return
      let rendered: HTMLCanvasElement
      try {
        rendered = renderAdjustedCanvas(image, params, PREVIEW_MAX_EDGE)
      } catch {
        return
      }
      canvas.width = rendered.width
      canvas.height = rendered.height
      const context = canvas.getContext('2d')
      if (!context) return
      context.clearRect(0, 0, canvas.width, canvas.height)
      context.drawImage(rendered, 0, 0)
    })
    return () => cancelAnimationFrame(handle)
  }, [open, image, params])

  const noop = useMemo(() => (source ? isAdjustNoop(params, source) : true), [params, source])
  const displaySize = useMemo(
    () => ({ width: clampEdge(params.width), height: clampEdge(params.height) }),
    [params.width, params.height],
  )
  const rotatedSize = source ? resolveAdjustNaturalSize(source.width, source.height, params.rotate) : null

  const rotateBy = (delta: number) => {
    setParams((current) => {
      const rotate = ((current.rotate + delta) % 360 + 360) % 360
      const wasSwapped = current.rotate === 90 || current.rotate === 270
      const nowSwapped = rotate === 90 || rotate === 270
      if (wasSwapped === nowSwapped) return { ...current, rotate }
      return { ...current, rotate, width: current.height, height: current.width }
    })
  }

  const setEdge = (edge: 'width' | 'height', raw: number | null) => {
    const value = clampEdge(Number(raw))
    setParams((current) => {
      if (!lockRatio) return { ...current, [edge]: value }
      const base = source
        ? resolveAdjustNaturalSize(source.width, source.height, current.rotate)
        : null
      if (!base) return { ...current, [edge]: value }
      if (edge === 'width') {
        return { ...current, width: value, height: clampEdge((value * base.height) / base.width) }
      }
      return { ...current, height: value, width: clampEdge((value * base.width) / base.height) }
    })
  }

  const resetFilters = () => setParams((current) => ({
    ...current,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    hue: 0,
    grayscale: 0,
    sepia: 0,
    invert: 0,
    blur: 0,
  }))

  const resetAll = () => {
    if (!source) return
    setLockRatio(true)
    setParams({ ...defaultParams, width: source.width, height: source.height })
  }

  const rotateLabel = params.rotate === 0 ? '未旋转' : `已转 ${params.rotate}°`

  return (
    <Modal
      title="调整图片"
      open={open && Boolean(dataUrl)}
      onCancel={onClose}
      footer={null}
      width={1000}
      centered
      destroyOnHidden
      transitionName=""
      maskTransitionName=""
      styles={{ body: { maxHeight: '76vh', overflowY: 'auto' } }}
    >
      <div style={{ display: 'grid', gap: 16 }} data-canvas-no-zoom>
        <div style={{ fontSize: 12, opacity: 0.6 }}>
          旋转、滤镜、尺寸与压缩都在本机完成，不调用模型、不产生费用。确认后会在画布上新建一个图片节点，原图保留。
        </div>

        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(320px, 1fr) 400px' }}>
          <div style={{ border: '1px solid rgba(245,245,244,.14)', borderRadius: 12, padding: 12 }}>
            <div
              style={{
                display: 'grid',
                placeItems: 'center',
                minHeight: 300,
                borderRadius: 8,
                background: 'rgba(255,255,255,.04)',
                overflow: 'hidden',
              }}
            >
              <canvas ref={previewRef} style={{ maxHeight: 340, maxWidth: '100%', borderRadius: 8, display: 'block' }} />
            </div>
            <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
              <span style={{ opacity: 0.6 }}>预览</span>
              <span style={{ fontWeight: 600 }}>{`输出 ${displaySize.width} x ${displaySize.height} px`}</span>
            </div>
            {/* 输出格式放在左栏：右栏被 8 个滤镜滑杆塞满，放下面会被弹窗高度截掉（用户看不到质量滑杆）。
                左栏预览图下方本来就空着，正好落在这儿。 */}
            <div style={{ marginTop: 14, display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 13, opacity: 0.75 }}>输出格式</span>
                <span style={{ fontSize: 12, opacity: 0.5 }}>
                  {params.format === 'jpeg' ? '压缩体积小，透明区铺白' : '无损，保留透明'}
                </span>
              </div>
              <Segmented
                size="small"
                block
                value={params.format}
                options={[
                  { value: 'png', label: 'PNG 无损', title: '无损，体积较大，保留透明' },
                  { value: 'jpeg', label: 'JPEG 可压', title: '可调质量，体积小，透明区会铺白' },
                ]}
                onChange={(value) => setParams((current) => ({ ...current, format: value as CanvasImageAdjustParams['format'] }))}
              />
              {params.format === 'jpeg' ? (
                <div style={{ display: 'grid', gridTemplateColumns: '48px 1fr 48px', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 13, opacity: 0.7 }}>质量</span>
                  <Slider
                    min={40}
                    max={100}
                    value={Math.round(params.quality * 100)}
                    tooltip={{ formatter: (value) => `${value}%` }}
                    onChange={(value) => setParams((current) => ({ ...current, quality: (value as number) / 100 }))}
                  />
                  <span style={{ fontSize: 12, textAlign: 'right', opacity: 0.7 }}>{Math.round(params.quality * 100)}%</span>
                </div>
              ) : null}
            </div>
          </div>

          <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
            <section style={{ display: 'grid', gap: 8 }}>
              <div style={{ fontSize: 13, opacity: 0.75 }}>旋转与翻转</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <Button icon={<RotateLeftOutlined />} onClick={() => rotateBy(-90)}>左转 90°</Button>
                <Button icon={<RotateRightOutlined />} onClick={() => rotateBy(90)}>右转 90°</Button>
                <Button
                  icon={<SwapOutlined />}
                  type={params.flipHorizontal ? 'primary' : 'default'}
                  onClick={() => setParams((current) => ({ ...current, flipHorizontal: !current.flipHorizontal }))}
                >
                  左右翻转
                </Button>
                <Button
                  icon={<SwapOutlined rotate={90} />}
                  type={params.flipVertical ? 'primary' : 'default'}
                  onClick={() => setParams((current) => ({ ...current, flipVertical: !current.flipVertical }))}
                >
                  上下翻转
                </Button>
              </div>
              <div style={{ fontSize: 12, opacity: 0.55 }}>
                {rotateLabel}
                {params.flipHorizontal ? ' · 已左右翻转' : ''}
                {params.flipVertical ? ' · 已上下翻转' : ''}
              </div>
            </section>

            <section style={{ display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 13, opacity: 0.75 }}>滤镜</span>
                <Button type="link" size="small" onClick={resetFilters} disabled={noop && params.rotate === 0 && !params.flipHorizontal && !params.flipVertical}>
                  全部归零
                </Button>
              </div>
              {filterSliders.map((slider) => (
                <div key={slider.key} style={{ display: 'grid', gridTemplateColumns: '48px 1fr 44px', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 13, opacity: 0.7 }}>{slider.label}</span>
                  <Slider
                    min={slider.min}
                    max={slider.max}
                    value={params[slider.key]}
                    tooltip={{ formatter: (value) => `${value}${slider.suffix}` }}
                    onChange={(value) => setParams((current) => ({ ...current, [slider.key]: value as number }))}
                  />
                  <span style={{ fontSize: 12, textAlign: 'right', opacity: 0.7 }}>
                    {params[slider.key] > 0 ? '+' : ''}
                    {params[slider.key]}
                    {slider.suffix}
                  </span>
                </div>
              ))}
            </section>

            <section style={{ display: 'grid', gap: 8 }}>
              <div style={{ fontSize: 13, opacity: 0.75 }}>尺寸</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <InputNumber
                  min={1}
                  max={MAX_ADJUST_EDGE}
                  value={displaySize.width}
                  style={{ flex: 1 }}
                  onChange={(value) => setEdge('width', value)}
                />
                <span style={{ opacity: 0.5 }}>×</span>
                <InputNumber
                  min={1}
                  max={MAX_ADJUST_EDGE}
                  value={displaySize.height}
                  style={{ flex: 1 }}
                  onChange={(value) => setEdge('height', value)}
                />
                <Tooltip title={lockRatio ? '已锁定比例，改一边另一边自动跟随' : '点击锁定比例'}>
                  <Button
                    type={lockRatio ? 'primary' : 'default'}
                    icon={lockRatio ? <CheckOutlined /> : <SwapOutlined />}
                    onClick={() => setLockRatio((current) => !current)}
                  />
                </Tooltip>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, opacity: 0.55, flex: '0 0 auto' }}>重采样</span>
                <Segmented
                  size="small"
                  block
                  value={params.algorithm}
                  options={algorithmOptions.map((option) => ({ value: option.value, label: option.label, title: option.title }))}
                  onChange={(value) => setParams((current) => ({ ...current, algorithm: value as CanvasImageUpscaleAlgorithm }))}
                />
              </div>
              <div style={{ fontSize: 12, opacity: 0.55 }}>
                {source && rotatedSize
                  ? `原图 ${source.width} x ${source.height} px · 摆正后 ${rotatedSize.width} x ${rotatedSize.height} px · 上限 ${MAX_ADJUST_EDGE}`
                  : '读取原图尺寸中'}
              </div>
            </section>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Button icon={<ReloadOutlined />} onClick={resetAll} disabled={!source}>重置全部</Button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {noop ? <span style={{ fontSize: 12, opacity: 0.55 }}>还没有任何调整</span> : null}
            <Button type="primary" size="large" icon={<CheckOutlined />} disabled={noop || !source} onClick={() => onConfirm(params)}>
              生成调整图
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
