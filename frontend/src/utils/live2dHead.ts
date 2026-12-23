/**
 * YLCraft — Live2D 通用立体转头（阶段 2）
 *
 * 把「整层平移」升级成「头骨椭球投影」：
 *   - 头部层按椭球表面逐顶点投影（yaw / pitch），远侧压缩、近侧拉伸；
 *   - 眼睛：远侧收窄、近侧微张（绕各自眼睛中心缩放），并跟随投影位置移动；
 *   - 下巴摆动：转头时下巴跟着甩、抬头时下巴略下沉；
 *   - 鼻尖折线：转头时鼻尖附近额外位移，形成脸部中线折痕；
 *   - 抬头时嘴到下巴自然拉长（球面投影的副产物）。
 *
 * 几何参数全部从各层 bbox 推导（face_base 定头骨范围、两眼 bbox 中点定中线），
 * 不针对单个角色手调；缺层时优雅降级到默认比例。
 * 全部是纯函数，便于单测。
 */

export interface HeadLayerLike {
  id: string
  role?: 'eye_white' | 'eye_iris' | 'eye_highlight' | 'eye_lash' | 'eye_closed'
  parentId?: string
  bbox?: [number, number, number, number]
}

export interface HeadRig {
  /** 头部椭球中心（画布归一化坐标，y 向下） */
  center: [number, number]
  radiusX: number
  radiusY: number
  /** 脖子枢轴：脸部下缘中点（歪头绕它转） */
  neck: [number, number]
  /** 下巴中点 */
  chin: [number, number]
  /** 鼻尖：两眼连线与嘴之间、略偏下 */
  nose: [number, number]
  eyes: { left: [number, number]; right: [number, number] } | null
  mouth: [number, number] | null
  brow: [number, number] | null
  /** 嘴到下巴的纵向距离（归一化） */
  mouthToChin: number
  /** 头骨范围来源：真实 face_base / 由五官反推 / 默认比例 */
  source: 'face_base' | 'features' | 'default'
}

/** 头部最大偏转（参数 ±30 对应这个角度） */
export const MAX_YAW_RAD = (24 * Math.PI) / 180
export const MAX_PITCH_RAD = (14 * Math.PI) / 180
/** 椭球纵深系数：越大「鼓」得越明显 */
const DEPTH = 0.5
/** 远侧压缩系数（相对 (cosθ-1) 的权重） */
const COMPRESS = 0.6

/**
 * 脸部边缘遮罩采样器（画布归一化坐标 → 0~1 权重）。
 * 由 face_base 的 alpha 生成（见 live2dFaceMask.ts）：脸皮轮廓边缘 = 0（钉住），
 * 内部 = 1（正常滑动）。不传则退化为纯椭圆权重。
 */
export type EdgeMask = (x: number, y: number) => number
/** 默认头骨范围（找不到 face_base 且没有五官时兜底） */
const DEFAULT_FACE_BBOX: [number, number, number, number] = [0.36, 0.06, 0.64, 0.34]

function clamp(v: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, v))
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

function validBox(box?: [number, number, number, number]): box is [number, number, number, number] {
  return !!box && box[2] > box[0] && box[3] > box[1]
}

function boxCenter(box: [number, number, number, number]): [number, number] {
  return [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]
}

/** 找某只眼睛的 bbox：优先整眼层，其次覆盖整只眼的白色子层 */
function findEyeBox(layers: HeadLayerLike[], eyeId: string): [number, number, number, number] | null {
  const direct = layers.find((l) => l.id === eyeId && validBox(l.bbox))
  if (direct) return direct.bbox!
  const white = layers.find(
    (l) => l.parentId === eyeId && l.role === 'eye_white' && validBox(l.bbox),
  )
  if (white) return white.bbox!
  const any = layers.find((l) => l.parentId === eyeId && validBox(l.bbox))
  return any ? any.bbox! : null
}

/**
 * 从各层 bbox 推导头骨几何参数。
 * 关键点：
 *  - 中线 x 用「两眼 bbox 中点」而不是 face_base bbox 中点 —— 立绘常有侧脸/头发
 *    让脸框左右不对称，用五官中线才不会让投影中心偏掉；
 *  - 半径取中线到脸框最远一边，保证整张脸都落在椭球内；
 *  - 脖子枢轴 = 脸框下缘中点（不是写死的 [0.5, 0.72]，那会让歪头绕着胸口转）。
 */
export function buildHeadRig(layers: HeadLayerLike[]): HeadRig {
  const face = layers.find((l) => l.id === 'face_base' && validBox(l.bbox))
  const leftBox = findEyeBox(layers, 'left_eye')
  const rightBox = findEyeBox(layers, 'right_eye')
  const mouthLayer = layers.find((l) => l.id === 'mouth' && validBox(l.bbox))
  const browLayer = layers.find((l) => l.id === 'eyebrows' && validBox(l.bbox))

  const eyes = leftBox && rightBox
    ? { left: boxCenter(leftBox), right: boxCenter(rightBox) }
    : null
  const mouth = mouthLayer ? boxCenter(mouthLayer.bbox!) : null
  const brow = browLayer ? boxCenter(browLayer.bbox!) : null

  let source: HeadRig['source'] = 'face_base'
  let box: [number, number, number, number] | null = face ? face.bbox! : null

  if (!box) {
    // 没有 face_base：用五官 bbox 联合反推一个头骨范围
    const boxes: [number, number, number, number][] = []
    if (leftBox) boxes.push(leftBox)
    if (rightBox) boxes.push(rightBox)
    if (mouthLayer) boxes.push(mouthLayer.bbox!)
    if (browLayer) boxes.push(browLayer.bbox!)
    if (boxes.length > 0) {
      const fx0 = Math.min(...boxes.map((b) => b[0]))
      const fy0 = Math.min(...boxes.map((b) => b[1]))
      const fx1 = Math.max(...boxes.map((b) => b[2]))
      const fy1 = Math.max(...boxes.map((b) => b[3]))
      const fw = Math.max(1e-4, fx1 - fx0)
      const fh = Math.max(1e-4, fy1 - fy0)
      box = [
        clamp(fx0 - fw * 0.6, 0, 1),
        clamp(fy0 - fh * 1.2, 0, 1),
        clamp(fx1 + fw * 0.6, 0, 1),
        clamp(fy1 + fh * 0.6, 0, 1),
      ]
      source = 'features'
    } else {
      box = [...DEFAULT_FACE_BBOX]
      source = 'default'
    }
  }

  const [bx0, by0, bx1, by1] = box
  const centerX = eyes ? (eyes.left[0] + eyes.right[0]) / 2 : mouth ? mouth[0] : (bx0 + bx1) / 2
  const centerY = (by0 + by1) / 2
  const radiusX = Math.max(centerX - bx0, bx1 - centerX, 1e-4)
  const radiusY = Math.max(centerY - by0, by1 - centerY, 1e-4)

  const chin: [number, number] = [centerX, by1]
  const neck: [number, number] = [centerX, by1]

  const eyeY = eyes ? (eyes.left[1] + eyes.right[1]) / 2 : by0 + radiusY * 0.9
  const mouthY = mouth ? mouth[1] : by1 - radiusY * 0.25
  const noseX = eyes ? centerX : mouth ? mouth[0] : centerX
  const nose: [number, number] = [noseX, eyeY + (mouthY - eyeY) * 0.45]

  return {
    center: [centerX, centerY],
    radiusX,
    radiusY,
    neck,
    chin,
    nose,
    eyes,
    mouth,
    brow,
    mouthToChin: Math.max(1e-4, by1 - mouthY),
    source,
  }
}

/**
 * 头骨椭球投影位移场：把脸部平面坐标当成椭球正面，按 yaw/pitch 旋转后取位移。
 *
 * 关键：位移在脸框边缘（r → 1）衰减到 0，只让脸内部（五官、脸颊）滑动。
 * 这样脸框边缘和头发 / 脖子始终贴住，不会露背景缝；立体感来自
 * 「中间滑得比边缘多」（远侧压缩、近侧拉伸），而不是把整颗头搬走。
 * yawNorm / pitchNorm ∈ [-1, 1]；中性参数（0, 0）严格恒等。
 */
export function projectHeadPoint(
  x: number,
  y: number,
  rig: HeadRig,
  yawNorm: number,
  pitchNorm: number,
  edgeMask?: EdgeMask,
): [number, number] {
  const nx = (x - rig.center[0]) / rig.radiusX
  const ny = (y - rig.center[1]) / rig.radiusY
  const r = Math.hypot(nx, ny)
  const w = (1 - smoothstep(0.78, 1, r)) * (edgeMask ? edgeMask(x, y) : 1)
  if (w <= 0) return [x, y]
  const rr = Math.min(1, r)
  const nz = Math.sqrt(Math.max(0, 1 - rr * rr))
  const theta = clamp(yawNorm, -1, 1) * MAX_YAW_RAD
  const phi = clamp(pitchNorm, -1, 1) * MAX_PITCH_RAD
  const sinT = Math.sin(theta)
  const cosT = Math.cos(theta)
  const sinP = Math.sin(phi)
  const cosP = Math.cos(phi)
  const dx = (nx * (cosT - 1) * COMPRESS + nz * sinT * DEPTH) * rig.radiusX * w
  const dy = (ny * (cosP - 1) * COMPRESS - nz * sinP * DEPTH) * rig.radiusY * w
  return [x + dx, y + dy]
}

/** 鼻尖折线：转头时鼻尖附近额外朝转向一侧位移，形成脸部中线折痕 */
export function noseRidgeOffset(
  x: number,
  y: number,
  rig: HeadRig,
  yawNorm: number,
  edgeMask?: EdgeMask,
): number {
  const yaw = clamp(yawNorm, -1, 1)
  if (yaw === 0) return 0
  const sx = rig.radiusX * 0.16
  const sy = rig.radiusY * 0.2
  const dx = (x - rig.nose[0]) / sx
  const dy = (y - rig.nose[1]) / sy
  const g = Math.exp(-0.5 * (dx * dx + dy * dy))
  return yaw * rig.radiusX * 0.08 * g * (edgeMask ? edgeMask(x, y) : 1)
}

/**
 * 下巴摆动：从嘴到下巴逐渐增强。
 *  - 转头时下巴朝转向一侧甩（比脸颊多走一点，显出下颌立体）；
 *  - 抬头时下巴略下沉（配合球面投影，嘴到下巴拉得更长）。
 */
export function chinSwingOffset(
  x: number,
  y: number,
  rig: HeadRig,
  yawNorm: number,
  pitchNorm: number,
  edgeMask?: EdgeMask,
): [number, number] {
  const yaw = clamp(yawNorm, -1, 1)
  const pitch = clamp(pitchNorm, -1, 1)
  const mouthY = rig.mouth ? rig.mouth[1] : rig.center[1] + rig.radiusY * 0.6
  const span = Math.max(1e-4, rig.chin[1] - mouthY)
  const s = (y - mouthY) / span
  // 嘴到下颌中段（s≈0.5~0.7）最强，嘴和脖子下缘（s=0/1）收住，避免和身体脱开
  const t = smoothstep(0, 0.35, s) * (1 - smoothstep(0.7, 1, s))
  if (t <= 0) return [0, 0]
  const m = edgeMask ? edgeMask(x, y) : 1
  const gx = Math.exp(-0.5 * ((x - rig.center[0]) / (rig.radiusX * 0.75)) ** 2)
  const dx = yaw * rig.radiusX * 0.08 * t * gx * m
  const dy = Math.max(0, pitch) * rig.radiusY * 0.03 * t * gx * m
  return [dx, dy]
}

/** 脸部（face_base）完整变形：椭球投影 + 鼻尖折线 + 下巴摆动 */
export function deformFacePoint(
  x: number,
  y: number,
  rig: HeadRig,
  yawNorm: number,
  pitchNorm: number,
  edgeMask?: EdgeMask,
): [number, number] {
  const [px, py] = projectHeadPoint(x, y, rig, yawNorm, pitchNorm, edgeMask)
  const ridge = noseRidgeOffset(x, y, rig, yawNorm, edgeMask)
  const [cx, cy] = chinSwingOffset(x, y, rig, yawNorm, pitchNorm, edgeMask)
  return [px + ridge + cx, py + cy]
}

/**
 * 眼睛随转头的横向缩放：远侧收窄（最多 -28%），近侧微张（最多 +7%）。
 * 远侧眼还会略微压扁（-5%）。
 */
export function eyeTurnScale(
  eyeCenter: [number, number],
  rig: HeadRig,
  yawNorm: number,
): { sx: number; sy: number } {
  const yaw = clamp(yawNorm, -1, 1)
  const side = eyeCenter[0] >= rig.center[0] ? 1 : -1
  const far = Math.max(0, -side * yaw)
  const near = Math.max(0, side * yaw)
  return {
    sx: 1 - 0.28 * far + 0.07 * near,
    sy: 1 - 0.05 * far,
  }
}

/** 嘴随转头的缩放：横向略微收窄，抬头时纵向略拉长 */
export function mouthTurnScale(
  yawNorm: number,
  pitchNorm: number,
): { sx: number; sy: number } {
  const yaw = Math.abs(clamp(yawNorm, -1, 1))
  const pitch = clamp(pitchNorm, -1, 1)
  return {
    sx: 1 - 0.08 * yaw,
    sy: 1 + 0.05 * Math.max(0, pitch),
  }
}

export type HeadLayerRole = 'face' | 'eye' | 'mouth' | 'brow' | 'front_hair' | 'back_hair' | 'none'

export function classifyHeadLayer(id: string, role?: string): HeadLayerRole {
  if (id === 'face_base') return 'face'
  if (id === 'left_eye' || id === 'right_eye' || role === 'eye_white' || role === 'eye_iris' || role === 'eye_highlight' || role === 'eye_lash' || role === 'eye_closed') {
    return 'eye'
  }
  if (id === 'mouth') return 'mouth'
  if (id === 'eyebrows') return 'brow'
  if (id === 'front_hair') return 'front_hair'
  if (id === 'back_hair') return 'back_hair'
  return 'none'
}

/**
 * 头部层参与「呼吸起伏」的权重（渲染器用）；头发/五官都是 1，非头部层 0。
 * 注意：转头时头发不参与脸部投影滑动（见 deformHeadVertex），否则发际线和
 * 被钉住的脸皮边缘会错开露缝。
 */
export function headLayerWeight(role: HeadLayerRole): number {
  return role === 'none' ? 0 : 1
}

export interface HeadTurnParams {
  angleX: number
  angleY: number
  angleZ: number
}

export interface HeadLayerInfo {
  id: string
  role?: 'eye_white' | 'eye_iris' | 'eye_highlight' | 'eye_lash' | 'eye_closed'
  parentId?: string
  bbox: [number, number, number, number]
}

function resolveEyeCenter(layer: HeadLayerInfo, rig: HeadRig): [number, number] {
  const eyeId = layer.parentId || layer.id
  if (eyeId === 'left_eye' && rig.eyes) return rig.eyes.left
  if (eyeId === 'right_eye' && rig.eyes) return rig.eyes.right
  return boxCenter(layer.bbox)
}

function scaleAround(
  x: number,
  y: number,
  px: number,
  py: number,
  sx: number,
  sy: number,
): [number, number] {
  return [px + (x - px) * sx, py + (y - py) * sy]
}

function rotateAround(
  x: number,
  y: number,
  px: number,
  py: number,
  rad: number,
): [number, number] {
  const dx = x - px
  const dy = y - py
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  return [px + dx * c - dy * s, py + dx * s + dy * c]
}

/**
 * 单个头部顶点的完整变形（渲染器逐顶点调用，也供单测直接验证）：
 *   1. 按层类型做立体变形（脸/眼/嘴/眉/头发各不相同）；
 *   2. 头部整体平移（转头、抬头时头也跟着挪一点）；
 *   3. 歪头：绕推导出的脖子枢轴旋转。
 * 中性参数下严格恒等。
 */
export function deformHeadVertex(
  x: number,
  y: number,
  role: HeadLayerRole,
  layer: HeadLayerInfo,
  rig: HeadRig,
  params: HeadTurnParams,
  edgeMask?: EdgeMask,
): [number, number] {
  const weight = headLayerWeight(role)
  if (weight <= 0) return [x, y]
  const yaw = clamp(params.angleX / 30, -1, 1)
  const pitch = clamp(params.angleY / 30, -1, 1)
  const isHair = role === 'front_hair' || role === 'back_hair'

  let ox = x
  let oy = y
  // 脸部边缘遮罩：脸皮按逐点权重钉住轮廓；五官按自身中心权重跟随
  let mask = 1

  if (role === 'face') {
    mask = edgeMask ? edgeMask(x, y) : 1
    ;[ox, oy] = deformFacePoint(x, y, rig, yaw, pitch, edgeMask)
  } else if (role === 'eye') {
    const [cx, cy] = resolveEyeCenter(layer, rig)
    mask = edgeMask ? edgeMask(cx, cy) : 1
    const [pcx, pcy] = projectHeadPoint(cx, cy, rig, yaw, pitch)
    const { sx, sy } = eyeTurnScale([cx, cy], rig, yaw)
    const [sx2, sy2] = scaleAround(x, y, cx, cy, sx, sy)
    ox = sx2 + (pcx - cx) * mask
    oy = sy2 + (pcy - cy) * mask
  } else if (role === 'mouth') {
    const [cx, cy] = rig.mouth ?? boxCenter(layer.bbox)
    mask = edgeMask ? edgeMask(cx, cy) : 1
    const [pcx, pcy] = projectHeadPoint(cx, cy, rig, yaw, pitch)
    const { sx, sy } = mouthTurnScale(yaw, pitch)
    const [sx2, sy2] = scaleAround(x, y, cx, cy, sx, sy)
    ox = sx2 + (pcx - cx) * mask
    oy = sy2 + (pcy - cy) * mask
  } else if (role === 'brow') {
    const [cx, cy] = rig.brow ?? boxCenter(layer.bbox)
    mask = edgeMask ? edgeMask(cx, cy) : 1
    const [pcx, pcy] = projectHeadPoint(cx, cy, rig, yaw, pitch)
    ox = x + (pcx - cx) * mask
    oy = y + (pcy - cy) * mask
  }
  // 头发（isHair）：不参与脸部投影滑动 —— 脸皮边缘被钉住时，头发一滑就会在发际/下颌
  // 露出背景缝。头发只做歪头、摆动和呼吸，转头时头发轮廓保持锚定。

  // 头部整体位移：幅度很小 —— 立体感靠投影出来的「内部滑动」，
  // 整颗头只挪一点点（脸皮按遮罩钉住边缘），避免和头发 / 脖子脱开露背景
  if (!isHair) {
    ox += yaw * rig.radiusX * 0.02 * mask
    oy += -pitch * rig.radiusY * 0.015 * mask
  }

  // 歪头：绕脖子枢轴转。头发在脖子以下渐隐（长发越靠下越不跟转，平滑弯折而不是整片甩飞）
  const rad = (params.angleZ * Math.PI) / 180
  let rollWeight = 1
  if (isHair) {
    // 头发只在「头骨下缘附近」弯折：头骨上的发根跟头转，脖子以下（垂在肩上的发丝）
    // 保持不动 —— 否则长发会从肩上甩开，露出背景。
    rollWeight = 1 - smoothstep(rig.neck[1] - 0.04, rig.neck[1] + 0.12, y)
  }
  if (rollWeight > 0) {
    ;[ox, oy] = rotateAround(ox, oy, rig.neck[0], rig.neck[1], rad * rollWeight)
  }
  return [ox, oy]
}
