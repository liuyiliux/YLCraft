/*
 * 画布图片编辑弹窗族的公共小工具（裁剪 / 蒙版 / 切分 / 放大 / 多角度 / 本地调整共用）。
 *
 * - `readImageMeta` / `readImageElement`：读 data URL 的尺寸与 `<img>` 元素。
 * - `cropImageDataUrl`：按归一化矩形（0~1）裁出新的 data URL + 像素尺寸。
 * - `splitImageDataUrl` / `upscaleImageDataUrl`：切分与插值放大（第二刀）。
 * - `buildAngleLabel` / `buildAnglePrompt`：多角度的节点标题与提示词（第二刀）。
 * - `renderAdjustedCanvas` / `applyImageAdjust`：旋转翻转 + 滤镜 + 改尺寸（第三刀）。
 *   全部纯 canvas，不调模型；预览与落地走**同一个**渲染函数，所见即所得。
 * - `useDialogKeyGuard`：弹窗打开时把 Delete/Backspace 拦在画布之外。
 *   画布的删除是 `InfiniteCanvasSurface` 挂在 window 冒泡阶段的 keydown，
 *   弹窗开着按 Delete 会把还在选中的源节点删掉——这是真会丢数据的坑。
 *   （切分弹窗自己也要用 Delete 删线，所以它不用这个守卫，自己在 capture 阶段拦。）
 */
import { useEffect } from 'react'

export type CanvasImageCropRect = {
  x: number
  y: number
  width: number
  height: number
}

export function readImageMeta(dataUrl: string): Promise<{ width: number; height: number }> {
  return readImageElement(dataUrl).then((image) => ({
    width: image.naturalWidth || image.width,
    height: image.naturalHeight || image.height,
  }))
}

/** 读成可 drawImage 的 `<img>` 元素（预览要真画，不能只有尺寸）。 */
export function readImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new window.Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片读取失败'))
    image.src = dataUrl
  })
}

/**
 * 生成结果常是供应商域名（`https://cos-...`），不带 crossOrigin 读进 canvas 会污染，
 * `toDataURL` 直接抛安全错误。这里先试带 anonymous（供应商回 CORS 头就能读），
 * 失败再退回普通加载——退回后若仍污染，合成函数会捕获异常并降级。
 */
function readImageElementForCanvas(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new window.Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片读取失败（可能需要跨域授权）'))
    image.src = url
  })
}

/**
 * 在模型声明的尺寸里挑「比例最接近」的一个。
 * 蒙版改图必须让模型出同比例尺寸，否则结果图是另一套构图，贴回原图会错位、也没法保住标记外的像素。
 * 只有 `1K/2K/4K` 这类档位的模型（如 Agnes）会返回空串 —— 调用方据此提示「换模型」。
 */
export function pickImageSizeForAspect(
  sizes: string[] | undefined,
  width: number,
  height: number,
  tolerance = 0.03,
): string {
  const target = Math.max(1, width) / Math.max(1, height)
  let best = ''
  let bestDelta = Number.POSITIVE_INFINITY
  ;(sizes || []).forEach((raw) => {
    const matched = String(raw || '').trim().match(/^(\d+)\s*[x*]\s*(\d+)$/i)
    if (!matched) return
    const ratio = Number(matched[1]) / Math.max(1, Number(matched[2]))
    if (!Number.isFinite(ratio) || ratio <= 0) return
    const delta = Math.abs(Math.log(ratio / target))
    if (delta < bestDelta) {
      bestDelta = delta
      best = String(raw).trim()
    }
  })
  if (!best) return ''
  return Math.exp(bestDelta) - 1 <= tolerance ? best : ''
}

export type CanvasMaskCompositeParams = {
  /** 模型输出图（已按原图比例生成） */
  resultUrl: string
  /** 原图：蒙版区外一律用它的像素 */
  baseUrl: string
  /** 纯蒙版：涂抹区不透明，其余透明 */
  maskUrl: string
  width: number
  height: number
  /** 羽化半径（px），不传按短边 0.5% 估算 */
  feather?: number
}

/**
 * 蒙版合成：结果图只在蒙版内生效，蒙版外 100% 保留原图像素。
 *
 * 这是「只改脸、手不许变」的唯一硬保证——模型怎么重画整张图都无所谓，
 * 我们只取回它画的那块区域。边缘做羽化，避免硬边接缝。
 * 读图失败 / canvas 被跨域污染时返回 null，由调用方降级（保留模型原图并提示）。
 */
export async function compositeMaskedResult(
  params: CanvasMaskCompositeParams,
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  const width = Math.max(1, Math.round(params.width))
  const height = Math.max(1, Math.round(params.height))
  const load = async (url: string) => {
    try {
      return await readImageElementForCanvas(url)
    } catch {
      return readImageElement(url)
    }
  }
  try {
    const [base, result, mask] = await Promise.all([
      load(params.baseUrl),
      load(params.resultUrl),
      load(params.maskUrl),
    ])

    // 1. 蒙版 → 与画布同尺寸，再模糊出羽化 alpha
    const maskCanvas = document.createElement('canvas')
    maskCanvas.width = width
    maskCanvas.height = height
    const maskContext = maskCanvas.getContext('2d')
    if (!maskContext) return null
    maskContext.drawImage(mask, 0, 0, width, height)

    const feather = Math.max(2, params.feather ?? Math.round(Math.min(width, height) * 0.005))
    const softCanvas = document.createElement('canvas')
    softCanvas.width = width
    softCanvas.height = height
    const softContext = softCanvas.getContext('2d')
    if (!softContext) return null
    softContext.filter = `blur(${feather}px)`
    softContext.drawImage(maskCanvas, 0, 0)
    /* 羽化只允许在标记区**内部**过渡：模糊后的 alpha 会向外溢出十几像素，
       那样「没涂到的地方」也会被轻轻混一下。与原蒙版再相交一次，把外溢切掉。 */
    softContext.filter = 'none'
    softContext.globalCompositeOperation = 'destination-in'
    softContext.drawImage(maskCanvas, 0, 0)

    // 2. 结果图按原图尺寸铺满，再用羽化蒙版抠出标记区
    const layerCanvas = document.createElement('canvas')
    layerCanvas.width = width
    layerCanvas.height = height
    const layerContext = layerCanvas.getContext('2d')
    if (!layerContext) return null
    layerContext.drawImage(result, 0, 0, width, height)
    layerContext.globalCompositeOperation = 'destination-in'
    layerContext.drawImage(softCanvas, 0, 0)

    // 3. 原图打底，叠上抠好的结果区
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(base, 0, 0, width, height)
    context.drawImage(layerCanvas, 0, 0)
    return { dataUrl: canvas.toDataURL('image/png'), width, height }
  } catch {
    return null
  }
}

/** 按归一化矩形裁剪；返回 PNG data URL 与裁后像素尺寸。 */
export async function cropImageDataUrl(
  dataUrl: string,
  crop: CanvasImageCropRect,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const image = await readImageElement(dataUrl)
  const naturalWidth = image.naturalWidth || image.width
  const naturalHeight = image.naturalHeight || image.height
  const sourceX = Math.max(0, Math.round(crop.x * naturalWidth))
  const sourceY = Math.max(0, Math.round(crop.y * naturalHeight))
  const sourceWidth = Math.max(1, Math.min(naturalWidth - sourceX, Math.round(crop.width * naturalWidth)))
  const sourceHeight = Math.max(1, Math.min(naturalHeight - sourceY, Math.round(crop.height * naturalHeight)))
  return {
    dataUrl: drawCropToDataUrl(image, sourceX, sourceY, sourceWidth, sourceHeight),
    width: sourceWidth,
    height: sourceHeight,
  }
}

/* ---------- 切分（第二刀） ---------- */

export type CanvasImageSplitParams = {
  rows: number
  columns: number
  /** 归一化（0~1）分割线位置；缺省时按行列数等分 */
  horizontalLines?: number[]
  verticalLines?: number[]
}

export type CanvasImageSplitPiece = {
  row: number
  column: number
  dataUrl: string
  width: number
  height: number
}

/** 按分割线把图切成若干片（行优先），每片一张 PNG。 */
export async function splitImageDataUrl(
  dataUrl: string,
  params: CanvasImageSplitParams,
): Promise<CanvasImageSplitPiece[]> {
  const image = await readImageElement(dataUrl)
  const naturalWidth = image.naturalWidth || image.width
  const naturalHeight = image.naturalHeight || image.height
  const xCuts = buildSplitCuts(params.verticalLines, naturalWidth, Math.max(1, Math.floor(params.columns)))
  const yCuts = buildSplitCuts(params.horizontalLines, naturalHeight, Math.max(1, Math.floor(params.rows)))
  const pieces: CanvasImageSplitPiece[] = []
  for (let row = 0; row < yCuts.length - 1; row += 1) {
    const sy = yCuts[row]
    const sh = Math.max(1, yCuts[row + 1] - sy)
    for (let column = 0; column < xCuts.length - 1; column += 1) {
      const sx = xCuts[column]
      const sw = Math.max(1, xCuts[column + 1] - sx)
      pieces.push({
        row,
        column,
        width: sw,
        height: sh,
        dataUrl: drawCropToDataUrl(image, sx, sy, sw, sh),
      })
    }
  }
  return pieces
}

function buildSplitCuts(lines: number[] | undefined, size: number, count: number) {
  if (!lines?.length) return Array.from({ length: count + 1 }, (_, index) => Math.floor((index * size) / count))
  return [0, ...lines.map((line) => Math.round(line * size)).filter((line) => line > 0 && line < size).sort((a, b) => a - b), size]
}

/* ---------- 放大（第二刀，纯前端插值，不是 AI 超分） ---------- */

export const MAX_UPSCALE_LONG_EDGE = 4096

export type CanvasImageUpscaleAlgorithm = 'nearest' | 'bilinear' | 'high'

export type CanvasImageUpscaleParams = {
  targetLongEdge: number
  algorithm: CanvasImageUpscaleAlgorithm
}

export function resolveUpscaleSize(width: number, height: number, targetLongEdge: number) {
  const longEdge = Math.max(1, width, height)
  const target = Math.min(MAX_UPSCALE_LONG_EDGE, Math.max(1, Math.round(targetLongEdge)))
  const scale = target / longEdge
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** 插值放大到目标长边；`high` 走逐级 2x 放大（参考项目同款），其余走一次性重采样。 */
export async function upscaleImageDataUrl(
  dataUrl: string,
  params: CanvasImageUpscaleParams,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const image = await readImageElement(dataUrl)
  const naturalWidth = image.naturalWidth || image.width
  const naturalHeight = image.naturalHeight || image.height
  const size = resolveUpscaleSize(naturalWidth, naturalHeight, params.targetLongEdge)
  const result = params.algorithm === 'high'
    ? drawStepUpscale(image, naturalWidth, naturalHeight, size.width, size.height)
    : drawResizeToDataUrl(image, naturalWidth, naturalHeight, size.width, size.height, params.algorithm)
  return { dataUrl: result, width: size.width, height: size.height }
}

function drawStepUpscale(image: HTMLImageElement, sourceWidth: number, sourceHeight: number, width: number, height: number) {
  let source: CanvasImageSource = image
  let currentWidth = sourceWidth
  let currentHeight = sourceHeight
  while (currentWidth * 2 < width && currentHeight * 2 < height) {
    const nextWidth = currentWidth * 2
    const nextHeight = currentHeight * 2
    source = drawResizeCanvas(source, currentWidth, currentHeight, nextWidth, nextHeight, 'high')
    currentWidth = nextWidth
    currentHeight = nextHeight
  }
  return drawResizeToDataUrl(source, currentWidth, currentHeight, width, height, 'high')
}

function drawResizeToDataUrl(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
  algorithm: CanvasImageUpscaleAlgorithm,
) {
  return drawResizeCanvas(source, sourceWidth, sourceHeight, width, height, algorithm).toDataURL('image/png')
}

function drawResizeCanvas(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
  algorithm: CanvasImageUpscaleAlgorithm,
) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器无法创建画布')
  context.imageSmoothingEnabled = algorithm !== 'nearest'
  context.imageSmoothingQuality = algorithm === 'bilinear' ? 'medium' : 'high'
  context.drawImage(source, 0, 0, sourceWidth, sourceHeight, 0, 0, width, height)
  return canvas
}

/* ---------- 多角度（第二刀，只出提示词，生成交给图片节点） ---------- */

export type CanvasImageAngleParams = {
  horizontalAngle: number
  pitchAngle: number
  cameraDistance: number
  wideAngle: boolean
}

export function buildAngleLabel(params: CanvasImageAngleParams) {
  const horizontal = params.horizontalAngle === 0
    ? '正面视角'
    : params.horizontalAngle > 0
      ? `向右旋转 ${params.horizontalAngle} 度`
      : `向左旋转 ${Math.abs(params.horizontalAngle)} 度`
  const pitch = params.pitchAngle === 0
    ? '水平视角'
    : params.pitchAngle > 0
      ? `俯视 ${params.pitchAngle} 度`
      : `仰视 ${Math.abs(params.pitchAngle)} 度`
  return `AI 多角度：${horizontal}，${pitch}，镜头距离 ${params.cameraDistance.toFixed(1)}，${params.wideAngle ? '广角' : '标准'}镜头`
}

export function buildAnglePrompt(params: CanvasImageAngleParams) {
  return `基于参考图重新生成同一主体的新视角，保持主体、颜色、材质和画面风格一致，不要只做透视变形。${buildAngleLabel(params)}。`
}

/* ---------- 本地调整（第三刀：旋转翻转 / 滤镜 / 改尺寸） ---------- */

export type CanvasImageAdjustParams = {
  /** 累计顺时针旋转角度，只取 0 / 90 / 180 / 270 */
  rotate: number
  flipHorizontal: boolean
  flipVertical: boolean
  /** 四个滤镜都是相对原图的偏移量，0 = 不调 */
  brightness: number
  contrast: number
  saturation: number
  /** 色相旋转，-180 ~ 180 度 */
  hue: number
  /* ---- 跟 `/image-editor` 对齐补齐的 4 项（0 = 不调） ---- */
  /** 灰度，0 ~ 100（%） */
  grayscale: number
  /** 棕褐（老照片），0 ~ 100（%） */
  sepia: number
  /** 反色，0 ~ 100（%） */
  invert: number
  /** 高斯模糊，0 ~ 20（px） */
  blur: number
  /** 输出像素尺寸 */
  width: number
  height: number
  algorithm: CanvasImageUpscaleAlgorithm
  /**
   * 输出编码。
   *
   * 为什么 JPEG 要画白底：canvas 透明区编码成 JPEG 会变**黑块**（JPEG 没有 alpha），
   * 用户看到「好好的图导出后糊一片黑」就会当成 bug。所以走 JPEG 时先铺白底再画。
   */
  format: CanvasImageOutputFormat
  /** JPEG 质量 0.4 ~ 1，PNG 忽略 */
  quality: number
}

export type CanvasImageOutputFormat = 'png' | 'jpeg'

/** 本地调整的最大边长（和放大同口径，避免手滑输 99999 把浏览器画爆）。 */
export const MAX_ADJUST_EDGE = 4096

/** 滤镜串：预览的 CSS filter 与 canvas 的 `context.filter` 语法一致，两边共用。 */
export function buildCanvasFilter(params: Pick<
  CanvasImageAdjustParams,
  'brightness' | 'contrast' | 'saturation' | 'hue' | 'grayscale' | 'sepia' | 'invert' | 'blur'
>) {
  const brightness = 100 + clampNumber(params.brightness, -100, 100)
  const contrast = 100 + clampNumber(params.contrast, -100, 100)
  const saturation = 100 + clampNumber(params.saturation, -100, 100)
  const hue = clampNumber(params.hue, -180, 180)
  const parts = [
    `brightness(${brightness}%)`,
    `contrast(${contrast}%)`,
    `saturate(${saturation}%)`,
    `hue-rotate(${hue}deg)`,
  ]
  /* 清零的项不写进 filter 串：`blur(0px)` 会逼浏览器走一遍模糊管线，白白掉帧 */
  const grayscale = clampNumber(params.grayscale, 0, 100)
  if (grayscale) parts.push(`grayscale(${grayscale}%)`)
  const sepia = clampNumber(params.sepia, 0, 100)
  if (sepia) parts.push(`sepia(${sepia}%)`)
  const invert = clampNumber(params.invert, 0, 100)
  if (invert) parts.push(`invert(${invert}%)`)
  const blur = clampNumber(params.blur, 0, 20)
  if (blur) parts.push(`blur(${blur}px)`)
  return parts.join(' ')
}

/** 旋转 90/270 会交换宽高——尺寸框要按这个算，不然锁比例算错。 */
export function isAdjustRotateSwapped(rotate: number) {
  const normalized = normalizeRotate(rotate)
  return normalized === 90 || normalized === 270
}

/** 按当前旋转方向把原图宽高换成「摆正后」的宽高。 */
export function resolveAdjustNaturalSize(width: number, height: number, rotate: number) {
  return isAdjustRotateSwapped(rotate) ? { width: height, height: width } : { width, height }
}

/**
 * 渲染调整结果。
 * `maxEdge` 只给预览用（等比降采样，滤镜与旋转结果一致），落地时不传。
 */
export function renderAdjustedCanvas(
  image: HTMLImageElement,
  params: CanvasImageAdjustParams,
  maxEdge?: number,
): HTMLCanvasElement {
  const sourceWidth = image.naturalWidth || image.width
  const sourceHeight = image.naturalHeight || image.height
  const rotate = normalizeRotate(params.rotate)
  const swapped = rotate === 90 || rotate === 270

  /* 第一步：按原像素做旋转 + 翻转（不做缩放，避免二次采样） */
  const rotated = document.createElement('canvas')
  rotated.width = swapped ? sourceHeight : sourceWidth
  rotated.height = swapped ? sourceWidth : sourceHeight
  const rotatedContext = rotated.getContext('2d')
  if (!rotatedContext) throw new Error('浏览器无法创建画布')
  rotatedContext.translate(rotated.width / 2, rotated.height / 2)
  rotatedContext.rotate((rotate * Math.PI) / 180)
  rotatedContext.scale(params.flipHorizontal ? -1 : 1, params.flipVertical ? -1 : 1)
  rotatedContext.drawImage(image, -sourceWidth / 2, -sourceHeight / 2, sourceWidth, sourceHeight)

  /* 第二步：套滤镜并重采样到目标尺寸 */
  const requestedWidth = Math.max(1, Math.min(MAX_ADJUST_EDGE, Math.round(params.width) || rotated.width))
  const requestedHeight = Math.max(1, Math.min(MAX_ADJUST_EDGE, Math.round(params.height) || rotated.height))
  let scale = 1
  if (maxEdge && Math.max(requestedWidth, requestedHeight) > maxEdge) {
    scale = maxEdge / Math.max(requestedWidth, requestedHeight)
  }

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(requestedWidth * scale))
  canvas.height = Math.max(1, Math.round(requestedHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器无法创建画布')
  /* JPEG 没有 alpha：先铺白底，否则透明区导出成黑块（用户会当成 bug）。
     注意顺序——context.filter 也作用于 fillRect，所以必须先填白再设滤镜。 */
  if (params.format === 'jpeg') {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
  }
  context.imageSmoothingEnabled = params.algorithm !== 'nearest'
  context.imageSmoothingQuality = params.algorithm === 'bilinear' ? 'medium' : 'high'
  context.filter = buildCanvasFilter(params)
  context.drawImage(rotated, 0, 0, rotated.width, rotated.height, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** 落地：渲染成目标格式的 data URL + 真实像素尺寸。 */
export async function applyImageAdjust(
  dataUrl: string,
  params: CanvasImageAdjustParams,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const image = await readImageElement(dataUrl)
  const canvas = renderAdjustedCanvas(image, params)
  return {
    dataUrl: canvasToOutputDataUrl(canvas, params),
    width: canvas.width,
    height: canvas.height,
  }
}

/** 按参数编码（JPEG 带质量，PNG 无损）。 */
export function canvasToOutputDataUrl(canvas: HTMLCanvasElement, params: Pick<CanvasImageAdjustParams, 'format' | 'quality'>) {
  if (params.format === 'jpeg') {
    return canvas.toDataURL('image/jpeg', clampNumber(params.quality, 0.4, 1) || 0.9)
  }
  return canvas.toDataURL('image/png')
}

/** 没有任何改动时别让用户白跑一趟（按钮要禁用）。 */
export function isAdjustNoop(params: CanvasImageAdjustParams, source: { width: number; height: number }) {
  return (
    normalizeRotate(params.rotate) === 0
    && !params.flipHorizontal
    && !params.flipVertical
    && !params.brightness
    && !params.contrast
    && !params.saturation
    && !params.hue
    && !params.grayscale
    && !params.sepia
    && !params.invert
    && !params.blur
    && Math.round(params.width) === Math.round(source.width)
    && Math.round(params.height) === Math.round(source.height)
    /* 只把格式切成 JPEG 也算「有改动」：那是要导出压缩图的正当需求 */
    && params.format === 'png'
  )
}

function normalizeRotate(rotate: number) {
  const step = Math.round(rotate / 90) * 90
  return ((step % 360) + 360) % 360
}

function clampNumber(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return 0
  return Math.min(max, Math.max(min, value))
}

/* ---------- 内部公共 ---------- */

function drawCropToDataUrl(image: HTMLImageElement, sx: number, sy: number, sw: number, sh: number) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, sw)
  canvas.height = Math.max(1, sh)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器无法创建裁剪画布')
  context.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}

/**
 * 弹窗打开期间，别让 Delete/Backspace 冒到画布的「删除选中节点」。
 * 只拦非输入框焦点：输入框里的退格必须照常生效（不能 stopPropagation 把编辑也废掉）。
 */
export function useDialogKeyGuard(open: boolean) {
  useEffect(() => {
    if (!open) return
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Delete' && event.key !== 'Backspace') return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest("input,textarea,[contenteditable='true']")) return
      event.stopImmediatePropagation()
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [open])
}
