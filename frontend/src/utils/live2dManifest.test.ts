/**
 * Live2D manifest 坐标归一化的回归测试。
 */
import { describe, expect, it } from 'vitest'
import { normalizeSublayerBox } from './live2dManifest'

const EYE_BOX: [number, number, number, number] = [0.4425, 0.1933, 0.5009, 0.2208]

describe('normalizeSublayerBox', () => {
  it('已是画布坐标（落在整眼 bbox 内）时原样返回', () => {
    const sub: [number, number, number, number] = [0.443, 0.1935, 0.5005, 0.2205]
    expect(normalizeSublayerBox(sub, EYE_BOX)).toEqual(sub)
  })

  it('旧 manifest 的相对坐标（0~1）换算到整画布坐标', () => {
    // 旧数据：虹膜 bbox 相对眼睛裁切区
    const rel: [number, number, number, number] = [0.2946, 0.0988, 0.7132, 0.7654]
    const [x0, y0, x1, y1] = normalizeSublayerBox(rel, EYE_BOX)
    const w = EYE_BOX[2] - EYE_BOX[0]
    const h = EYE_BOX[3] - EYE_BOX[1]
    expect(x0).toBeCloseTo(EYE_BOX[0] + 0.2946 * w, 6)
    expect(y0).toBeCloseTo(EYE_BOX[1] + 0.0988 * h, 6)
    expect(x1).toBeCloseTo(EYE_BOX[0] + 0.7132 * w, 6)
    expect(y1).toBeCloseTo(EYE_BOX[1] + 0.7654 * h, 6)
    // 换算后必须落在眼睛内部
    expect(x0).toBeGreaterThanOrEqual(EYE_BOX[0])
    expect(x1).toBeLessThanOrEqual(EYE_BOX[2])
    expect(y0).toBeGreaterThanOrEqual(EYE_BOX[1])
    expect(y1).toBeLessThanOrEqual(EYE_BOX[3])
  })

  it('缺子层 bbox 时退回整眼 bbox，缺父层 bbox 时退回整画布', () => {
    expect(normalizeSublayerBox(undefined, EYE_BOX)).toEqual(EYE_BOX)
    expect(normalizeSublayerBox(undefined, undefined)).toEqual([0, 0, 1, 1])
    // 父层 bbox 缺失时按整画布处理，子层坐标已落在 0~1 内则原样返回
    expect(normalizeSublayerBox([0.1, 0.2, 0.3, 0.4], undefined)).toEqual([0.1, 0.2, 0.3, 0.4])
  })
})
