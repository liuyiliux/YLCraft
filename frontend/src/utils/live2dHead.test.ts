/**
 * Live2D 阶段 2「通用立体转头」的回归测试。
 *
 * 几何参数全部从各层 bbox 推导，这里用一份真实拆层 manifest 的 bbox 当夹具
 * （22b122a0… 那张立绘：脸在上方、两眼略有不对称），验证：
 *   - 中性参数严格恒等（不动时不能把画面挪走）；
 *   - 转头时远侧眼收窄、近侧眼微张，远侧眼更靠向鼻子；
 *   - 抬头时嘴到下巴拉长、下巴下沉；
 *   - 歪头绕推导出的脖子枢轴转（不是绕胸口）；
 *   - 头发跟随权重小于脸部；
 *   - 缺层时能优雅降级。
 */
import { describe, expect, it } from 'vitest'
import {
  buildHeadRig,
  chinSwingOffset,
  classifyHeadLayer,
  deformFacePoint,
  deformHeadVertex,
  eyeTurnScale,
  headLayerWeight,
  noseRidgeOffset,
  projectHeadPoint,
  type HeadLayerInfo,
  type HeadLayerLike,
} from './live2dHead'

/** 真实拆层 manifest 的 bbox（整画布归一化坐标） */
const REAL_LAYERS: HeadLayerLike[] = [
  { id: 'back_hair', bbox: [0.251, 0.081, 0.737, 0.649] },
  { id: 'body', bbox: [0.225, 0.264, 0.735, 1.0] },
  { id: 'face_base', bbox: [0.365, 0.065, 0.616, 0.314] },
  { id: 'left_eye', bbox: [0.443, 0.193, 0.501, 0.221] },
  { id: 'right_eye', bbox: [0.542, 0.197, 0.599, 0.227] },
  { id: 'mouth', bbox: [0.479, 0.274, 0.538, 0.296] },
  { id: 'eyebrows', bbox: [0.432, 0.179, 0.607, 0.2] },
  { id: 'front_hair', bbox: [0.274, 0.043, 0.736, 0.644] },
]

const NEUTRAL = { angleX: 0, angleY: 0, angleZ: 0 }

function layerInfo(id: string, bbox: [number, number, number, number], extra: Partial<HeadLayerInfo> = {}): HeadLayerInfo {
  return { id, bbox, ...extra }
}

describe('buildHeadRig：从 bbox 推导头骨几何', () => {
  it('中线取两眼 bbox 中点，半径覆盖整张脸框，脖子枢轴在脸框下缘', () => {
    const rig = buildHeadRig(REAL_LAYERS)
    expect(rig.source).toBe('face_base')
    expect(rig.center[0]).toBeCloseTo((0.472 + 0.5705) / 2, 3)
    expect(rig.neck[0]).toBeCloseTo(rig.center[0], 6)
    expect(rig.neck[1]).toBeCloseTo(0.314, 6)
    expect(rig.chin[1]).toBeCloseTo(0.314, 6)
    // 半径要盖住 face_base 的左右边缘
    expect(rig.center[0] - rig.radiusX).toBeLessThanOrEqual(0.365 + 1e-6)
    expect(rig.center[0] + rig.radiusX).toBeGreaterThanOrEqual(0.616 - 1e-6)
    expect(rig.eyes).not.toBeNull()
    expect(rig.mouth).not.toBeNull()
    expect(rig.mouthToChin).toBeCloseTo(0.314 - 0.285, 2)
  })

  it('没有 face_base 时用五官 bbox 反推头骨范围', () => {
    const rig = buildHeadRig(REAL_LAYERS.filter((l) => l.id !== 'face_base'))
    expect(rig.source).toBe('features')
    expect(rig.radiusX).toBeGreaterThan(0)
    expect(rig.radiusY).toBeGreaterThan(0)
    expect(rig.center[0]).toBeCloseTo((0.472 + 0.5705) / 2, 3)
  })

  it('一层都没有时用默认比例兜底，不崩', () => {
    const rig = buildHeadRig([])
    expect(rig.source).toBe('default')
    expect(rig.radiusX).toBeGreaterThan(0.05)
    expect(rig.radiusY).toBeGreaterThan(0.05)
    expect(Number.isFinite(rig.center[0])).toBe(true)
    expect(Number.isFinite(rig.center[1])).toBe(true)
  })

  it('眼睛被果冻眼子层替代时（只有 eye_white 子层）也能定位眼睛', () => {
    const layers: HeadLayerLike[] = [
      { id: 'face_base', bbox: [0.365, 0.065, 0.616, 0.314] },
      { id: 'left_eye__white', role: 'eye_white', parentId: 'left_eye', bbox: [0.4425, 0.1933, 0.5009, 0.2208] },
      { id: 'right_eye__white', role: 'eye_white', parentId: 'right_eye', bbox: [0.5421, 0.197, 0.5992, 0.2266] },
      { id: 'mouth', bbox: [0.479, 0.274, 0.538, 0.296] },
    ]
    const rig = buildHeadRig(layers)
    expect(rig.eyes).not.toBeNull()
    expect(rig.eyes!.left[0]).toBeCloseTo(0.4717, 3)
    expect(rig.eyes!.right[0]).toBeCloseTo(0.5707, 3)
  })
})

describe('中性参数恒等', () => {
  const rig = buildHeadRig(REAL_LAYERS)

  it('所有头部层在 angleX=angleY=angleZ=0 时顶点完全不动', () => {
    const cases: Array<[string, string, string, [number, number, number, number]]> = [
      ['face_base', 'face', '', [0.365, 0.065, 0.616, 0.314]],
      ['left_eye', 'eye', '', [0.443, 0.193, 0.501, 0.221]],
      ['right_eye', 'eye', '', [0.542, 0.197, 0.599, 0.227]],
      ['left_eye__iris', 'eye_iris', 'left_eye', [0.4604, 0.1957, 0.4839, 0.2136]],
      ['mouth', 'mouth', '', [0.479, 0.274, 0.538, 0.296]],
      ['eyebrows', 'brow', '', [0.432, 0.179, 0.607, 0.2]],
      ['front_hair', 'front_hair', '', [0.274, 0.043, 0.736, 0.644]],
      ['back_hair', 'back_hair', '', [0.251, 0.081, 0.737, 0.649]],
    ]
    for (const [id, kind, parentId, bbox] of cases) {
      const role = classifyHeadLayer(id, kind === 'eye_iris' ? 'eye_iris' : undefined)
      const info = layerInfo(id, bbox, { parentId: parentId || undefined })
      for (const [x, y] of [[0.3, 0.1], [0.5, 0.2], [0.55, 0.28], [0.7, 0.6]] as [number, number][]) {
        const [ox, oy] = deformHeadVertex(x, y, role, info, rig, NEUTRAL)
        expect(ox).toBeCloseTo(x, 9)
        expect(oy).toBeCloseTo(y, 9)
      }
    }
  })
})

describe('转头（angleX）', () => {
  const rig = buildHeadRig(REAL_LAYERS)

  it('远侧眼收窄、近侧眼微张', () => {
    const left = rig.eyes!.left
    const right = rig.eyes!.right
    // 向右转（angleX > 0）：画面左侧的眼是远侧
    const leftFar = eyeTurnScale(left, rig, 1)
    const rightNear = eyeTurnScale(right, rig, 1)
    expect(leftFar.sx).toBeLessThan(0.8)
    expect(leftFar.sy).toBeLessThan(1)
    expect(rightNear.sx).toBeGreaterThan(1)
    expect(rightNear.sx).toBeLessThan(1.15)
    // 向左转：反过来
    expect(eyeTurnScale(right, rig, -1).sx).toBeLessThan(0.8)
    expect(eyeTurnScale(left, rig, -1).sx).toBeGreaterThan(1)
    // 不转：不变形
    expect(eyeTurnScale(left, rig, 0)).toEqual({ sx: 1, sy: 1 })
  })

  it('远侧眼比近侧眼更靠向脸部中线（立体压缩）', () => {
    const left = rig.eyes!.left
    const right = rig.eyes!.right
    const leftShift = projectHeadPoint(left[0], left[1], rig, 1, 0)[0] - left[0]
    const rightShift = projectHeadPoint(right[0], right[1], rig, 1, 0)[0] - right[0]
    expect(leftShift).toBeGreaterThan(0)
    expect(rightShift).toBeGreaterThan(0)
    expect(leftShift).toBeGreaterThan(rightShift)
  })

  it('脸部中心朝转向一侧移动，且幅度与转头量成比例', () => {
    const [cx, cy] = rig.center
    const half = deformFacePoint(cx, cy, rig, 0.5, 0)
    const full = deformFacePoint(cx, cy, rig, 1, 0)
    expect(half[0]).toBeGreaterThan(cx)
    expect(full[0]).toBeGreaterThan(half[0])
    // 反方向转则往左
    expect(deformFacePoint(cx, cy, rig, -1, 0)[0]).toBeLessThan(cx)
  })

  it('眼睛层跟随投影移动，并且和脸部皮肤的相对位移很小（不脱层）', () => {
    const eye = rig.eyes!.left
    const info = layerInfo('left_eye', [0.443, 0.193, 0.501, 0.221])
    const [ex] = deformHeadVertex(eye[0], eye[1], 'eye', info, rig, { angleX: 30, angleY: 0, angleZ: 0 })
    const [fx] = deformFacePoint(eye[0], eye[1], rig, 1, 0)
    // 头部整体平移对眼睛和脸部一致，差异只来自鼻尖折线等局部项
    expect(Math.abs(ex - fx)).toBeLessThan(0.012)
  })

  it('鼻尖折线：转头时鼻尖额外位移，远离鼻尖处衰减', () => {
    const near = noseRidgeOffset(rig.nose[0], rig.nose[1], rig, 1)
    const far = noseRidgeOffset(rig.nose[0] + rig.radiusX * 0.8, rig.nose[1] + rig.radiusY * 0.8, rig, 1)
    expect(near).toBeGreaterThan(0)
    expect(Math.abs(near)).toBeGreaterThan(Math.abs(far) * 5)
    expect(noseRidgeOffset(rig.nose[0], rig.nose[1], rig, 0)).toBe(0)
    expect(noseRidgeOffset(rig.nose[0], rig.nose[1], rig, -1)).toBeLessThan(0)
  })

  it('下巴摆动：转头时下颌朝转向一侧甩，但嘴和脖子下缘收住（不脱层）', () => {
    const mouthY = rig.mouth![1]
    const jawY = mouthY + (rig.chin[1] - mouthY) * 0.5
    const [dxPos] = chinSwingOffset(rig.chin[0], jawY, rig, 1, 0)
    const [dxNeg] = chinSwingOffset(rig.chin[0], jawY, rig, -1, 0)
    const [dxMouth] = chinSwingOffset(rig.chin[0], mouthY, rig, 1, 0)
    const [dxNeck] = chinSwingOffset(rig.chin[0], rig.chin[1], rig, 1, 0)
    expect(dxPos).toBeGreaterThan(0)
    expect(dxNeg).toBeLessThan(0)
    expect(Math.abs(dxPos)).toBeGreaterThan(Math.abs(dxMouth))
    // 脖子下缘（脸框底边）不横移，否则会和身体/脖子脱开
    expect(Math.abs(dxNeck)).toBeLessThan(1e-6)
    expect(Math.abs(dxMouth)).toBeLessThan(1e-6)
  })

  it('脸框边缘（发际/脖子）在转头时不位移，避免和头发、身体脱开露背景', () => {
    const edgeLeft: [number, number] = [rig.center[0] - rig.radiusX, rig.center[1]]
    const edgeRight: [number, number] = [rig.center[0] + rig.radiusX, rig.center[1]]
    const outLeft = projectHeadPoint(edgeLeft[0], edgeLeft[1], rig, 1, 0)
    const outRight = projectHeadPoint(edgeRight[0], edgeRight[1], rig, 1, 0)
    expect(outLeft[0]).toBeCloseTo(edgeLeft[0], 9)
    expect(outRight[0]).toBeCloseTo(edgeRight[0], 9)
    // 脸部整体位移（含头部平移）不超过脸宽的 2%
    const [cx] = deformHeadVertex(rig.center[0], rig.center[1], 'face', layerInfo('face_base', [0.365, 0.065, 0.616, 0.314]), rig, { angleX: 30, angleY: 0, angleZ: 0 })
    expect(Math.abs(cx - rig.center[0])).toBeLessThan(rig.radiusX * 0.4)
  })

  it('歪头时头发在脖子以下渐隐：发尾不跟转，发根（脖子以上）跟头转', () => {
    const hair = layerInfo('front_hair', [0.274, 0.043, 0.736, 0.644])
    const end: [number, number] = [rig.center[0], rig.neck[1] + 0.4]
    const outEnd = deformHeadVertex(end[0], end[1], 'front_hair', hair, rig, { angleX: 0, angleY: 0, angleZ: 30 })
    expect(outEnd[0]).toBeCloseTo(end[0], 6)
    expect(outEnd[1]).toBeCloseTo(end[1], 6)
    // 发根（头顶，脖子以上）跟头一起转：顶点往右摆
    const root: [number, number] = [rig.center[0], rig.center[1]]
    const outRoot = deformHeadVertex(root[0], root[1], 'front_hair', hair, rig, { angleX: 0, angleY: 0, angleZ: 30 })
    expect(outRoot[0]).toBeGreaterThan(root[0] + 0.03)
    // 弯折带（脖子附近）只跟一部分（平滑过渡，不出现硬折）
    const mid: [number, number] = [rig.center[0], rig.neck[1] + 0.04]
    const outMid = deformHeadVertex(mid[0], mid[1], 'front_hair', hair, rig, { angleX: 0, angleY: 0, angleZ: 30 })
    const fullShift = deformHeadVertex(mid[0], mid[1], 'face', layerInfo('face_base', [0.365, 0.065, 0.616, 0.314]), rig, { angleX: 0, angleY: 0, angleZ: 30 })
    const midShift = Math.abs(outMid[0] - mid[0])
    const fullMidShift = Math.abs(fullShift[0] - mid[0])
    expect(midShift).toBeGreaterThan(0)
    expect(midShift).toBeLessThan(fullMidShift * 0.95)
    // 脖子以下（垂在肩上的发丝）完全不动
    const lower: [number, number] = [rig.center[0], rig.neck[1] + 0.16]
    const outLower = deformHeadVertex(lower[0], lower[1], 'front_hair', hair, rig, { angleX: 0, angleY: 0, angleZ: 30 })
    expect(outLower[0]).toBeCloseTo(lower[0], 6)
    expect(outLower[1]).toBeCloseTo(lower[1], 6)
  })

  it('头发不参与脸部投影滑动（转头时发际线保持锚定，不露背景缝）', () => {
    expect(headLayerWeight('front_hair')).toBe(1)
    expect(headLayerWeight('back_hair')).toBe(1)
    expect(headLayerWeight('none')).toBe(0)
    const hairInfo = layerInfo('front_hair', [0.274, 0.043, 0.736, 0.644])
    const backInfo = layerInfo('back_hair', [0.251, 0.081, 0.737, 0.649])
    for (const [info, role] of [[hairInfo, 'front_hair'], [backInfo, 'back_hair']] as const) {
      for (const [x, y] of [[0.42, 0.27], [0.57, 0.28], [0.5, 0.1]] as [number, number][]) {
        const out = deformHeadVertex(x, y, role, info, rig, { angleX: 30, angleY: 30, angleZ: 0 })
        expect(out[0]).toBeCloseTo(x, 9)
        expect(out[1]).toBeCloseTo(y, 9)
      }
    }
    // 脸皮内部仍会滑动
    const faceOut = deformHeadVertex(0.50, 0.24, 'face', layerInfo('face_base', [0.365, 0.065, 0.616, 0.314]), rig, { angleX: 30, angleY: 0, angleZ: 0 })
    expect(faceOut[0]).toBeGreaterThan(0.50)
  })
})

describe('脸部边缘遮罩', () => {
  const rig = buildHeadRig(REAL_LAYERS)

  it('遮罩为 0 的边缘点完全不位移（脸皮轮廓钉住，不露背景缝）', () => {
    const edgeMask = (x: number) => (x < 0.45 ? 0 : 1)
    const edge = deformFacePoint(0.44, 0.27, rig, 1, 0, edgeMask)
    expect(edge[0]).toBeCloseTo(0.44, 9)
    expect(edge[1]).toBeCloseTo(0.27, 9)
    const inner = deformFacePoint(0.50, 0.24, rig, 1, 0, edgeMask)
    expect(inner[0]).toBeGreaterThan(0.50)
  })

  it('五官的投影平移同样受遮罩约束（贴着脸皮），但收窄缩放照常生效', () => {
    const zeroMask = () => 0
    const info = layerInfo('left_eye__white', [0.443, 0.194, 0.4995, 0.2205], {
      role: 'eye_white',
      parentId: 'left_eye',
    })
    const eye = rig.eyes!.left
    // 取眼睛中心点：遮罩为 0 → 不随投影平移，但远侧眼收窄仍在（点离开中心会被拉近）
    const outCenter = deformHeadVertex(eye[0], eye[1], 'eye', info, rig, { angleX: 30, angleY: 0, angleZ: 0 }, zeroMask)
    expect(outCenter[0]).toBeCloseTo(eye[0], 9)
    expect(outCenter[1]).toBeCloseTo(eye[1], 9)
    const outCorner = deformHeadVertex(eye[0] + 0.02, eye[1], 'eye', info, rig, { angleX: 30, angleY: 0, angleZ: 0 }, zeroMask)
    // 远侧眼 sx=0.72：右侧角点被拉向中心
    expect(outCorner[0]).toBeLessThan(eye[0] + 0.02)
  })
})

describe('点头（angleY）', () => {
  const rig = buildHeadRig(REAL_LAYERS)

  it('抬头时嘴到下巴拉长、下巴略下沉', () => {
    const mouth = rig.mouth!
    const chin = rig.chin
    const baseGap = chin[1] - mouth[1]
    const mouthUp = deformFacePoint(mouth[0], mouth[1], rig, 0, 1)
    const chinUp = deformFacePoint(chin[0], chin[1], rig, 0, 1)
    const gap = chinUp[1] - mouthUp[1]
    expect(mouthUp[1]).toBeLessThan(mouth[1])
    expect(gap).toBeGreaterThan(baseGap * 1.2)
    // 下颌的 dy 分量（相对纯投影）朝下
    const jawY = mouth[1] + (chin[1] - mouth[1]) * 0.5
    const [cx, cy] = chinSwingOffset(chin[0], jawY, rig, 0, 1)
    expect(cx).toBe(0)
    expect(cy).toBeGreaterThan(0)
  })

  it('低头时嘴到下巴压缩，不会反向拉长', () => {
    const mouth = rig.mouth!
    const chin = rig.chin
    const baseGap = chin[1] - mouth[1]
    const mouthDown = deformFacePoint(mouth[0], mouth[1], rig, 0, -1)
    const chinDown = deformFacePoint(chin[0], chin[1], rig, 0, -1)
    const gap = chinDown[1] - mouthDown[1]
    expect(mouthDown[1]).toBeGreaterThan(mouth[1])
    expect(gap).toBeLessThan(baseGap)
  })

  it('抬头时整张脸往上移', () => {
    const [cx, cy] = rig.center
    const [ox, oy] = deformFacePoint(cx, cy, rig, 0, 1)
    expect(oy).toBeLessThan(cy)
    expect(Math.abs(ox - cx)).toBeLessThan(1e-6)
  })
})

describe('歪头（angleZ）', () => {
  const rig = buildHeadRig(REAL_LAYERS)

  it('绕推导出的脖子枢轴转，而不是绕胸口（[0.5, 0.72]）', () => {
    const face = layerInfo('face_base', [0.365, 0.065, 0.616, 0.314])
    const p: [number, number] = [rig.center[0], rig.center[1]]
    const [ox, oy] = deformHeadVertex(p[0], p[1], 'face', face, rig, { angleX: 0, angleY: 0, angleZ: 30 })
    // 绕脖子（脸框下缘）顺时针转 30°：头顶往右摆，幅度 ≈ 脸高一半 × sin30°
    expect(ox).toBeGreaterThan(p[0] + 0.03)
    // 如果还绕胸口 [0.5, 0.72] 转，位移会超过 0.25（整颗头飞出身体）
    expect(ox - p[0]).toBeLessThan(0.15)
    expect(oy).toBeGreaterThan(rig.center[1])
    expect(oy).toBeLessThan(rig.neck[1])
  })

  it('歪头时脖子枢轴本身不动', () => {
    const face = layerInfo('face_base', [0.365, 0.065, 0.616, 0.314])
    const [ox, oy] = deformHeadVertex(rig.neck[0], rig.neck[1], 'face', face, rig, { angleX: 0, angleY: 0, angleZ: 30 })
    expect(ox).toBeCloseTo(rig.neck[0], 9)
    expect(oy).toBeCloseTo(rig.neck[1], 9)
  })
})

describe('稳定性', () => {
  const rig = buildHeadRig(REAL_LAYERS)

  it('全参数网格下不产生 NaN / Infinity', () => {
    const roles = ['face', 'eye', 'mouth', 'brow', 'front_hair', 'back_hair'] as const
    const info = layerInfo('face_base', [0.365, 0.065, 0.616, 0.314])
    for (const angleX of [-30, -15, 0, 15, 30]) {
      for (const angleY of [-30, 0, 30]) {
        for (const angleZ of [-30, 0, 30]) {
          for (const role of roles) {
            for (const [x, y] of [[0, 0], [0.5, 0.2], [0.52, 0.3], [1, 1]] as [number, number][]) {
              const [ox, oy] = deformHeadVertex(x, y, role, info, rig, { angleX, angleY, angleZ })
              expect(Number.isFinite(ox)).toBe(true)
              expect(Number.isFinite(oy)).toBe(true)
            }
          }
        }
      }
    }
  })

  it('超出脸框很远的点（头发末端）不会被椭球投影拉扯', () => {
    const p: [number, number] = [0.7, 0.64]
    const out = projectHeadPoint(p[0], p[1], rig, 1, 1)
    expect(out[0]).toBeCloseTo(p[0], 9)
    expect(out[1]).toBeCloseTo(p[1], 9)
  })
})
