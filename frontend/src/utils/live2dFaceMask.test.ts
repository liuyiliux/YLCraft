/**
 * 脸部边缘遮罩的回归测试：内部 1、边缘 0、外部 0。
 */
import { describe, expect, it } from 'vitest'
import { createEdgeMaskFromAlpha } from './live2dFaceMask'

function squareAlpha(gw: number, gh: number, x0: number, y0: number, x1: number, y1: number): Float32Array {
  const a = new Float32Array(gw * gh)
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) a[y * gw + x] = 1
  }
  return a
}

describe('createEdgeMaskFromAlpha', () => {
  const GW = 32
  const GH = 32
  // 方形脸：x/y 8..24（像素格中心采样：索引 i 的中心在 i+0.5）
  const mask = createEdgeMaskFromAlpha(squareAlpha(GW, GH, 8, 8, 24, 24), GW, GH, 2)
  const at = (px: number, py: number) => mask((px + 0.5) / GW, (py + 0.5) / GH)

  it('脸部内部权重为 1', () => {
    expect(at(16, 16)).toBeGreaterThan(0.95)
    expect(at(12, 12)).toBeGreaterThan(0.9)
  })

  it('脸部轮廓边缘权重接近 0（位移被钉住）', () => {
    expect(at(8, 16)).toBeLessThan(0.15)
    expect(at(23, 16)).toBeLessThan(0.15)
    expect(at(16, 8)).toBeLessThan(0.15)
    expect(at(16, 23)).toBeLessThan(0.15)
  })

  it('脸部外部（透明区）权重为 0', () => {
    expect(at(2, 2)).toBe(0)
    expect(at(30, 30)).toBe(0)
    expect(at(0, 16)).toBe(0)
  })

  it('权重在边缘到内部之间单调过渡（不突变，避免网格撕裂）', () => {
    let prev = at(8, 16)
    for (let x = 9; x <= 16; x++) {
      const v = at(x, 16)
      expect(v).toBeGreaterThanOrEqual(prev - 1e-6)
      prev = v
    }
    expect(prev).toBeGreaterThan(0.9)
  })
})
