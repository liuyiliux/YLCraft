/**
 * 根据尺寸字符串计算宽高比
 * 示例: "1024x1024" -> "1:1", "768x1024" -> "3:4"
 */
export function calculateAspectRatio(size: string): string {
  const match = size.match(/(\d+)\s*[x*]\s*(\d+)/i)
  if (!match) return ''

  const width = parseInt(match[1])
  const height = parseInt(match[2])

  const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b)
  const divisor = gcd(width, height)

  const ratioWidth = width / divisor
  const ratioHeight = height / divisor

  if (ratioWidth > ratioHeight && ratioHeight === 1) {
    return `${ratioWidth}:1`
  }
  return `${ratioWidth}:${ratioHeight}`
}

/** 尺寸下拉的展示文案，与 AI 生图工作台一致：`1024x1024 (1:1)`。 */
export function getSizeLabel(size: string): string {
  const ratio = calculateAspectRatio(size)
  if (ratio) return `${size} (${ratio})`
  return size
}

export type ImageSizeOption = { label: string; value: string }

/** 后端没有配置尺寸时的兜底（与 AI 生图工作台同一份）。 */
export const DEFAULT_IMAGE_SIZE_OPTIONS: ImageSizeOption[] = [
  { label: '1024 × 1024 (1:1)', value: '1024x1024' },
  { label: '1280 × 720 (16:9)', value: '1280x720' },
  { label: '720 × 1280 (9:16)', value: '720x1280' },
  { label: '1920 × 1080 (16:9)', value: '1920x1080' },
  { label: '1080 × 1920 (9:16)', value: '1080x1920' },
]

/**
 * 按当前生图后端（连接器）声明的能力生成尺寸选项。
 *
 * 与 `pages/image-gen` 的 sizeOptions 同口径：先放 `supported_sizes`，
 * 再放 `supported_aspect_ratios`（标成「比例 x:y」）；两者都为空才用兜底。
 * 画布曾写死 5 个尺寸，选了只支持 1K/2K 或 2048 的模型时会把不支持的尺寸发出去。
 */
export function buildImageSizeOptions(
  backend?: { supported_sizes?: string[]; supported_aspect_ratios?: string[] } | null,
): ImageSizeOption[] {
  const options: ImageSizeOption[] = []
  const seen = new Set<string>()

  const push = (value: unknown) => {
    const normalized = String(value || '').trim()
    if (!normalized || seen.has(normalized)) return
    seen.add(normalized)
    options.push({ label: getSizeLabel(normalized), value: normalized })
  }

  backend?.supported_sizes?.forEach(push)
  backend?.supported_aspect_ratios?.forEach((ratio) => {
    const normalized = String(ratio || '').trim()
    if (!normalized || seen.has(normalized)) return
    seen.add(normalized)
    options.push({ label: `比例 ${normalized}`, value: normalized })
  })

  return options.length ? options : DEFAULT_IMAGE_SIZE_OPTIONS
}
