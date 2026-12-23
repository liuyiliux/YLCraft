/**
 * 脸部边缘遮罩：从 face_base 层的 alpha 推出一张「内缩权重」采样器。
 *
 * 用途：立体转头时脸皮内部要滑动，但脸皮自己的轮廓边缘必须钉住 ——
 * 下颌/脸颊边缘没有头发垫底，脸皮一滑走就会露出背景缝。
 * 做法：把 alpha 缩小成小网格并做盒式模糊，边缘处模糊值 ≈ 0.5、内部 ≈ 1，
 * 用 smoothstep 映射成 0（边缘）/ 1（内部）的权重，位移乘上它即可。
 *
 * 纯计算部分（createEdgeMaskFromAlpha）与 DOM 采样分开，便于单测。
 */
import type { EdgeMask } from './live2dHead'

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/** 分离式盒式模糊（边缘按 clamp 延拓） */
function boxBlur(src: Float32Array, gw: number, gh: number, r: number): Float32Array {
  const tmp = new Float32Array(gw * gh)
  const out = new Float32Array(gw * gh)
  const win = 2 * r + 1
  for (let y = 0; y < gh; y++) {
    const row = y * gw
    let sum = 0
    for (let x = -r; x <= r; x++) sum += src[row + Math.min(gw - 1, Math.max(0, x))]
    for (let x = 0; x < gw; x++) {
      tmp[row + x] = sum / win
      const outIdx = Math.min(gw - 1, Math.max(0, x - r))
      const inIdx = Math.min(gw - 1, Math.max(0, x + r + 1))
      sum += src[row + inIdx] - src[row + outIdx]
    }
  }
  for (let x = 0; x < gw; x++) {
    let sum = 0
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(gh - 1, Math.max(0, y)) * gw + x]
    for (let y = 0; y < gh; y++) {
      out[y * gw + x] = sum / win
      const outIdx = Math.min(gh - 1, Math.max(0, y - r))
      const inIdx = Math.min(gh - 1, Math.max(0, y + r + 1))
      sum += tmp[inIdx * gw + x] - tmp[outIdx * gw + x]
    }
  }
  return out
}

/**
 * 由 alpha 网格（行优先，值 0~1）生成边缘遮罩采样器（输入画布归一化坐标，输出 0~1）。
 * blurRadius 单位为格；默认 3 格 ≈ 画布宽的 3%（96 格网格），约脸宽的 12%，比渲染网格单元略宽，边缘顶点才带不到位移。
 */
export function createEdgeMaskFromAlpha(
  alpha: Float32Array,
  gw: number,
  gh: number,
  blurRadius = 3,
  innerLo = 0.55,
  innerHi = 0.95,
): EdgeMask {
  // boxBlur 本身已是可分离的二维模糊，这里只做一次
  const blurred = boxBlur(alpha, gw, gh, blurRadius)
  return (x: number, y: number): number => {
    const fx = clamp01(x) * (gw - 1)
    const fy = clamp01(y) * (gh - 1)
    const x0 = Math.floor(fx)
    const y0 = Math.floor(fy)
    const x1 = Math.min(gw - 1, x0 + 1)
    const y1 = Math.min(gh - 1, y0 + 1)
    const tx = fx - x0
    const ty = fy - y0
    const v00 = blurred[y0 * gw + x0]
    const v10 = blurred[y0 * gw + x1]
    const v01 = blurred[y1 * gw + x0]
    const v11 = blurred[y1 * gw + x1]
    const v = v00 * (1 - tx) * (1 - ty) + v10 * tx * (1 - ty) + v01 * (1 - tx) * ty + v11 * tx * ty
    return smoothstep(innerLo, innerHi, v)
  }
}

/**
 * 从已加载的 face_base 图片采样 alpha 生成遮罩（DOM 环境用）。
 * 读不到像素（跨域污染等）时返回 undefined，调用方退回纯椭圆权重。
 */
export function createEdgeMaskFromImage(
  img: HTMLImageElement,
  gw = 96,
): EdgeMask | undefined {
  try {
    const aspect = img.naturalHeight / Math.max(1, img.naturalWidth)
    const gh = Math.max(8, Math.round(gw * aspect))
    const off = document.createElement('canvas')
    off.width = gw
    off.height = gh
    const ctx = off.getContext('2d', { willReadFrequently: true })
    if (!ctx) return undefined
    ctx.clearRect(0, 0, gw, gh)
    ctx.drawImage(img, 0, 0, gw, gh)
    const data = ctx.getImageData(0, 0, gw, gh).data
    const alpha = new Float32Array(gw * gh)
    for (let i = 0; i < gw * gh; i++) alpha[i] = data[i * 4 + 3] / 255
    return createEdgeMaskFromAlpha(alpha, gw, gh, 3)
  } catch {
    return undefined
  }
}
