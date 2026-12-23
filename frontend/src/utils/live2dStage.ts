/**
 * YLCraft — Live2D 皮套 WebGL2 舞台渲染器（B 线「路线 2：网页皮套」）
 *
 * 输入：后端拆层 manifest 里的透明层（整画布坐标、按 z 序叠画）。
 * 每个图层是一张网格，逐帧按参数做变形后叠画：
 *   - 头部参数 AngleX / AngleY / AngleZ：脸部/五官/前发跟随转头、点头、歪头
 *     （后发、前发带视差与弹簧摆动）；
 *   - 身体参数 BodyAngleX / BodyAngleZ / Breath：躯干倾斜与呼吸起伏；
 *   - 五官参数 EyeLOpen / EyeROpen / EyeBallX / EyeBallY / MouthOpenY / MouthForm / BrowY；
 *   - 头发参数 HairFront / HairBack：前发/后发摆动的目标值（带阻尼弹簧跟随）。
 *
 * 不依赖 Cubism SDK：纯 WebGL2 + 自己的网格变形，和木偶动图（A 线）同一套思路。
 * 阶段 2 起头部改用「头骨椭球投影」做立体转头（见 utils/live2dHead.ts）：
 * 远侧眼收窄、近侧眼微张、下巴摆动、鼻尖折线、抬头嘴到下巴拉长。
 */

import {
  buildHeadRig,
  classifyHeadLayer,
  deformHeadVertex,
  headLayerWeight,
  type EdgeMask,
  type HeadRig,
} from './live2dHead'
import { createEdgeMaskFromImage } from './live2dFaceMask'

export interface Live2DStageLayer {
  id: string
  kind: string
  label: string
  z: number
  partUrl: string
  anchor: [number, number]
  bbox: [number, number, number, number]
  /** 眼睛精拆子层角色：eye_white / eye_iris / eye_highlight / eye_lash（有则替代整眼，做果冻眼分层驱动） */
  role?: 'eye_white' | 'eye_iris' | 'eye_highlight' | 'eye_lash' | 'eye_closed'
  /** 所属眼睛 id（left_eye / right_eye） */
  parentId?: string
}

export interface Live2DParams {
  /** 头部左右转（-30 ~ 30） */
  angleX: number
  /** 头部上下（-30 ~ 30） */
  angleY: number
  /** 头部歪头（-30 ~ 30） */
  angleZ: number
  /** 身体左右倾（-10 ~ 10） */
  bodyAngleX: number
  /** 身体歪斜（-10 ~ 10） */
  bodyAngleZ: number
  /** 左眼开合（0 ~ 1，0 = 闭眼） */
  eyeLOpen: number
  /** 右眼开合（0 ~ 1） */
  eyeROpen: number
  /** 视线左右（-1 ~ 1） */
  eyeBallX: number
  /** 视线上下（-1 ~ 1） */
  eyeBallY: number
  /** 张嘴（0 ~ 1） */
  mouthOpen: number
  /** 嘴形（-1 ~ 1） */
  mouthForm: number
  /** 眉毛上下（-1 ~ 1） */
  browY: number
  /** 呼吸（0 ~ 1） */
  breath: number
  /** 前发摆动目标（-1 ~ 1） */
  hairFront: number
  /** 后发摆动目标（-1 ~ 1） */
  hairBack: number
}

export const DEFAULT_PARAMS: Live2DParams = {
  angleX: 0,
  angleY: 0,
  angleZ: 0,
  bodyAngleX: 0,
  bodyAngleZ: 0,
  eyeLOpen: 1,
  eyeROpen: 1,
  eyeBallX: 0,
  eyeBallY: 0,
  mouthOpen: 0,
  mouthForm: 0,
  browY: 0,
  breath: 0,
  hairFront: 0,
  hairBack: 0,
}

// 网格密度：脸部边缘遮罩按顶点采样，12×16 太稀（脸边落在两顶点之间会滑出细缝），
// 48×64 后单元格约 0.02 画布宽，边缘误差 ~1px
const GRID_COLS = 48
const GRID_ROWS = 64
const BOTTOM_PIVOT: [number, number] = [0.5, 0.98]
const SPRING_STIFFNESS = 55
const SPRING_DAMPING = 7.5

const VS_SOURCE = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
uniform vec2 u_k;
out vec2 v_uv;
void main() {
  float cx = (a_pos.x - 0.5) * 2.0 * u_k.x;
  float cy = (0.5 - a_pos.y) * 2.0 * u_k.y;
  gl_Position = vec4(cx, cy, 0.0, 1.0);
  v_uv = a_uv;
}`

const FS_SOURCE = `#version 300 es
precision mediump float;
in vec2 v_uv;
uniform sampler2D u_tex;
out vec4 outColor;
void main() {
  outColor = texture(u_tex, v_uv);
}`

function clamp(v: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, v))
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`零件图片加载失败: ${url}`))
    img.src = url
  })
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('无法创建 shader')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = (gl.getShaderInfoLog(shader) || '').trim()
    gl.deleteShader(shader)
    throw new Error(`shader 编译失败${log ? `: ${log}` : ''}`)
  }
  return shader
}

function linkProgram(gl: WebGL2RenderingContext, vsSource: string, fsSource: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource)
  const program = gl.createProgram()
  if (!program) throw new Error('无法创建 WebGL program')
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = (gl.getProgramInfoLog(program) || '').trim()
    gl.deleteProgram(program)
    throw new Error(`WebGL program 链接失败${log ? `: ${log}` : ''}`)
  }
  return program
}

/** 绕枢轴缩放 / 旋转（归一化画布坐标，y 向下） */
function rotateAround(x: number, y: number, px: number, py: number, rad: number): [number, number] {
  const dx = x - px
  const dy = y - py
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  return [px + dx * c - dy * s, py + dx * s + dy * c]
}

function scaleAround(x: number, y: number, px: number, py: number, sx: number, sy: number): [number, number] {
  return [px + (x - px) * sx, py + (y - py) * sy]
}

interface LayerRuntime {
  layer: Live2DStageLayer
  texture: WebGLTexture
  vao: WebGLVertexArrayObject
  vbo: WebGLBuffer
  vertexCount: number
  grid: Float32Array
  indices: Uint16Array
}

export class Live2DStageRenderer {
  private canvas: HTMLCanvasElement
  private gl: WebGL2RenderingContext
  private program: WebGLProgram
  private uK: WebGLUniformLocation | null
  private uTex: WebGLUniformLocation | null
  private aPos: number
  private aUv: number
  private layers: LayerRuntime[] = []
  private images: HTMLImageElement[] = []
  private raf = 0
  private running = false
  private lastTime = 0
  private time = 0
  private aspect = 1
  private disposed = false

  private params: Live2DParams = { ...DEFAULT_PARAMS }
  private autoIdle = true
  private blinkTimer = 2.5
  private blinkElapsed = -1
  private hairSpring = { front: { value: 0, vel: 0 }, back: { value: 0, vel: 0 } }

  constructor(canvas: HTMLCanvasElement, layers: Live2DStageLayer[]) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: true,
      preserveDrawingBuffer: true,
    })
    if (!gl) throw new Error('当前浏览器不支持 WebGL2，无法预览皮套')
    this.gl = gl
    this.program = linkProgram(gl, VS_SOURCE, FS_SOURCE)
    this.uK = gl.getUniformLocation(this.program, 'u_k')
    this.uTex = gl.getUniformLocation(this.program, 'u_tex')
    this.aPos = gl.getAttribLocation(this.program, 'a_pos')
    this.aUv = gl.getAttribLocation(this.program, 'a_uv')

    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)

    // 按 z 序（小 → 大）叠画
    this.sourceLayers = [...layers].sort((a, b) => a.z - b.z)
  }

  private sourceLayers: Live2DStageLayer[]
  /** 头骨几何（从各层 bbox 推导），load 时算一次 */
  private headRig: HeadRig = buildHeadRig([])
  /** 脸部边缘遮罩（由 face_base 的 alpha 生成，钉住脸皮轮廓） */
  private faceMask: EdgeMask | undefined
  /** 带独立闭眼弧子层的眼睛 id（新 manifest）：这些眼睛闭眼时用闭眼弧替换睁眼各层 */
  private closedEyes = new Set<string>()

  async load(): Promise<void> {
    const gl = this.gl
    const sorted = this.sourceLayers
    this.headRig = buildHeadRig(sorted)
    this.closedEyes = new Set(
      sorted
        .filter((layer) => layer.role === 'eye_closed' && !!layer.parentId)
        .map((layer) => layer.parentId as string),
    )
    const imgs = await Promise.all(sorted.map((layer) => loadImage(layer.partUrl)))
    this.images = imgs
    if (this.disposed) return
    const faceIdx = sorted.findIndex((layer) => layer.id === 'face_base')
    this.faceMask = faceIdx >= 0 ? createEdgeMaskFromImage(imgs[faceIdx]) : undefined
    if (imgs.length > 0) {
      this.aspect = imgs[0].naturalWidth / Math.max(1, imgs[0].naturalHeight)
    }

    const vertexCount = (GRID_COLS + 1) * (GRID_ROWS + 1)
    const grid = new Float32Array(vertexCount * 2)
    for (let row = 0; row <= GRID_ROWS; row++) {
      for (let col = 0; col <= GRID_COLS; col++) {
        const i = row * (GRID_COLS + 1) + col
        grid[i * 2] = col / GRID_COLS
        grid[i * 2 + 1] = row / GRID_ROWS
      }
    }
    const indices: number[] = []
    for (let row = 0; row < GRID_ROWS; row++) {
      for (let col = 0; col < GRID_COLS; col++) {
        const a = row * (GRID_COLS + 1) + col
        const b = a + 1
        const c = a + (GRID_COLS + 1)
        const d = c + 1
        indices.push(a, c, b, b, c, d)
      }
    }

    for (let i = 0; i < sorted.length; i++) {
      const layer = sorted[i]
      const img = imgs[i]
      const texture = gl.createTexture()
      if (!texture) throw new Error('无法创建纹理')
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)

      const vao = gl.createVertexArray()
      const vbo = gl.createBuffer()
      const ibo = gl.createBuffer()
      if (!vao || !vbo || !ibo) throw new Error('无法创建 WebGL 缓冲')
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      // 每顶点 4 float：x, y, u, v（u,v 恒等于原始网格坐标）
      gl.bufferData(gl.ARRAY_BUFFER, vertexCount * 4 * 4, gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(this.aPos)
      gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 16, 0)
      gl.enableVertexAttribArray(this.aUv)
      gl.vertexAttribPointer(this.aUv, 2, gl.FLOAT, false, 16, 8)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW)
      gl.bindVertexArray(null)

      this.layers.push({
        layer,
        texture,
        vao,
        vbo,
        vertexCount,
        grid,
        indices: new Uint16Array(indices),
      })
    }
    this.resize()
    this.renderOnce(0)
  }

  setParams(partial: Partial<Live2DParams>): void {
    this.params = { ...this.params, ...partial }
    // 后台标签页浏览器会暂停 requestAnimationFrame，参数改了画面会停在旧帧；
    // 这里主动补画一帧，保证滑块 / 面捕在后台也能即时生效
    if (typeof document !== 'undefined' && document.hidden) {
      this.renderOnce(performance.now())
    }
  }

  getParams(): Live2DParams {
    return { ...this.params }
  }

  setAutoIdle(enabled: boolean): void {
    this.autoIdle = enabled
    if (enabled) {
      this.blinkTimer = 2.5
      this.blinkElapsed = -1
    }
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.lastTime = performance.now()
    const loop = (now: number) => {
      if (!this.running || this.disposed) return
      const dt = clamp((now - this.lastTime) / 1000, 0, 0.1)
      this.lastTime = now
      this.time += dt
      this.step(dt)
      this.renderOnce(now)
      this.raf = requestAnimationFrame(loop)
    }
    this.raf = requestAnimationFrame(loop)
  }

  stop(): void {
    this.running = false
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
  }

  resize(): void {
    const gl = this.gl
    const rect = this.canvas.getBoundingClientRect()
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const w = Math.max(1, Math.round((rect.width || 480) * dpr))
    const h = Math.max(1, Math.round((rect.height || 640) * dpr))
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }
    gl.viewport(0, 0, w, h)
  }

  /** 把一帧画到 canvas 上（导出快照前也会调用） */
  renderOnce(_now: number): void {
    if (this.disposed) return
    const gl = this.gl
    const canvasW = this.canvas.width
    const canvasH = this.canvas.height
    if (!canvasW || !canvasH) return
    const viewAspect = canvasW / canvasH
    const fit = 0.98
    let kx: number
    let ky: number
    if (this.aspect >= viewAspect) {
      kx = fit
      ky = (fit * viewAspect) / this.aspect
    } else {
      ky = fit
      kx = (fit * this.aspect) / viewAspect
    }

    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(this.program)
    gl.uniform2f(this.uK, kx, ky)

    const state = this.effectiveParams(0)
    for (const rt of this.layers) {
      this.uploadLayerVertices(rt, state)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, rt.texture)
      gl.uniform1i(this.uTex, 0)
      gl.bindVertexArray(rt.vao)
      gl.drawElements(gl.TRIANGLES, rt.indices.length, gl.UNSIGNED_SHORT, 0)
    }
    gl.bindVertexArray(null)
  }

  private effectiveParams(dt: number): {
    p: Live2DParams
    blink: number
    breathIdle: number
    sway: number
    hairFront: number
    hairBack: number
  } {
    const p = this.params
    let blink = 1
    let breathIdle = 0
    let sway = 0
    if (this.autoIdle) {
      breathIdle = 0.5 + 0.5 * Math.sin(this.time * 1.5)
      sway = Math.sin(this.time * 0.9) * 0.18
      // 自动眨眼：随机间隔 2.5~6s，眨眼 0.16s
      this.blinkTimer -= dt
      if (this.blinkTimer <= 0 && this.blinkElapsed < 0) {
        this.blinkElapsed = 0
      }
      if (this.blinkElapsed >= 0) {
        this.blinkElapsed += dt
        const dur = 0.16
        if (this.blinkElapsed >= dur) {
          this.blinkElapsed = -1
          this.blinkTimer = 2.5 + Math.random() * 3.5
          blink = 1
        } else {
          const t = this.blinkElapsed / dur
          blink = 1 - Math.sin(t * Math.PI)
        }
      }
    }
    // 头发弹簧：目标 = 用户/面捕给的摆动 + 头部转动带出的惯性 + 环境微摆
    const dtClamped = Math.min(Math.max(dt, 0.001), 0.05)
    const targetFront = clamp(p.hairFront + sway - (p.angleX / 30) * 0.45, -1.2, 1.2)
    const targetBack = clamp(p.hairBack + sway - (p.angleX / 30) * 0.3, -1.2, 1.2)
    for (const key of ['front', 'back'] as const) {
      const spring = this.hairSpring[key]
      const target = key === 'front' ? targetFront : targetBack
      const accel = (target - spring.value) * SPRING_STIFFNESS - spring.vel * SPRING_DAMPING
      spring.vel += accel * dtClamped
      spring.value += spring.vel * dtClamped
    }
    return {
      p,
      blink,
      breathIdle,
      sway,
      hairFront: this.hairSpring.front.value,
      hairBack: this.hairSpring.back.value,
    }
  }

  private step(dt: number): void {
    this.effectiveParams(dt)
  }

  private uploadLayerVertices(
    rt: LayerRuntime,
    state: { p: Live2DParams; blink: number; breathIdle: number; sway: number; hairFront: number; hairBack: number },
  ): void {
    const gl = this.gl
    const { layer, grid, vertexCount } = rt
    const p = state.p
    const id = layer.id
    const breath = this.autoIdle ? state.breathIdle : p.breath

    const isEye = id === 'left_eye' || id === 'right_eye'
      || layer.role === 'eye_white' || layer.role === 'eye_iris'
      || layer.role === 'eye_highlight' || layer.role === 'eye_lash'
      || layer.role === 'eye_closed'
    const headRole = classifyHeadLayer(id, layer.role)
    const isHead = headRole !== 'none'
    const bodyWeight = id === 'body' ? 1 : id === 'back_hair' ? 0.5 : 0.25

    const out = new Float32Array(vertexCount * 4)
    const bodyRad = (p.bodyAngleZ * Math.PI) / 180

    for (let i = 0; i < vertexCount; i++) {
      let x = grid[i * 2]
      let y = grid[i * 2 + 1]
      const u = x
      const v = y

      // 1) 头发网格摆动（离根部越远权重越大）
      if (id === 'front_hair' || id === 'back_hair') {
        const anchorY = layer.anchor[1]
        const bottom = Math.max(layer.bbox[3], anchorY + 0.05)
        const w = clamp((y - anchorY) / (bottom - anchorY), 0, 1)
        const sway = id === 'front_hair' ? state.hairFront : state.hairBack
        x += sway * w * w * 0.045
        y += Math.abs(sway) * w * 0.004
      }

      // 2) 五官局部变形（眨眼 / 张嘴 / 视线 / 眉毛）
      if (isEye) {
        const eyeId = layer.parentId || id
        const open = eyeId === 'left_eye' ? p.eyeLOpen : p.eyeROpen
        const openness = clamp(open * state.blink, 0, 1)
        const hasClosedArc = this.closedEyes.has(eyeId)
        // 闭眼弧进度（立方渐放）：半睁（~0.3）时还很小不抢戏，快闭上才明显长出来
        const closeT = clamp((0.55 - openness) / 0.55, 0, 1)
        const closedGrow = closeT * closeT * closeT
        // 有闭眼弧时，睁眼各层随闭眼弧长大而加速收掉（避免闭眼前一刻残留细线/圆块）
        const openScale = hasClosedArc
          ? Math.max(0, openness * (1 - closedGrow * 1.6))
          : openness
        const [bx0, by0, bx1, by1] = layer.bbox
        const cx = (bx0 + bx1) / 2
        const cy = (by0 + by1) / 2
        // 果冻眼分层驱动：
        //  - 眼白：眨眼压扁最多，视线平移幅度最小；
        //  - 虹膜：压扁幅度小、保持圆润，视线平移幅度大；
        //  - 高光：压扁幅度最小（闭眼瞬间高光仍在），随虹膜一起平移；
        //  - 睫毛：眨眼收得最慢 —— 闭眼时留下一条睫毛线，不随视线移动；
        //  - 闭眼弧：只在「有独立闭眼弧子层」的新 manifest 里出现；快闭上时
        //    （openness < 0.55）从 0 渐放到正常大小，同时睁眼各层收干净
        //    （不留深色圆块或重影）。
        if (layer.role === 'eye_closed') {
          const [sx2, sy2] = scaleAround(x, y, cx, cy, closedGrow, closedGrow)
          x = sx2
          y = sy2
        } else if (layer.role === 'eye_iris') {
          const sy = hasClosedArc ? openScale : Math.max(0.18, 0.35 + 0.65 * openness)
          const [sx2, sy2] = scaleAround(x, y, cx, cy, 1 + 0.02 * open, sy)
          x = sx2 + p.eyeBallX * (bx1 - bx0) * 0.20
          y = sy2 + p.eyeBallY * (by1 - by0) * 0.20
        } else if (layer.role === 'eye_highlight') {
          const sy = hasClosedArc ? openScale : Math.max(0.30, 0.42 + 0.58 * openness)
          const [sx2, sy2] = scaleAround(x, y, cx, cy, 1 + 0.03 * open, sy)
          x = sx2 + p.eyeBallX * (bx1 - bx0) * 0.20
          y = sy2 + p.eyeBallY * (by1 - by0) * 0.20
        } else if (layer.role === 'eye_lash') {
          // 睫毛是眼睛上缘的弧：闭眼时和虹膜一起收进闭眼线里（不额外留细线）
          const closed = 1 - openness
          const sy = hasClosedArc ? openScale : Math.max(0.12, openness)
          const [sx2, sy2] = scaleAround(x, y, cx, cy, 1 + 0.02 * open, sy)
          x = sx2
          y = sy2 + closed * (by1 - by0) * 0.20
        } else {
          const sy = hasClosedArc ? openScale : Math.max(0.06, openness)
          const [sx2, sy2] = scaleAround(x, y, cx, cy, 1 + 0.03 * open, sy)
          x = sx2 + p.eyeBallX * (bx1 - bx0) * 0.10
          y = sy2 + p.eyeBallY * (by1 - by0) * 0.10
        }
      } else if (id === 'mouth') {
        const [bx0, by0, bx1, by1] = layer.bbox
        const cx = (bx0 + bx1) / 2
        const open = clamp(p.mouthOpen, 0, 1)
        const sy = 1 + open * 0.95
        const sx = 1 + p.mouthForm * 0.12
        const [sx2, sy2] = scaleAround(x, y, cx, by0, sx, sy)
        x = sx2
        y = sy2 + open * (by1 - by0) * 0.08
      } else if (id === 'eyebrows') {
        y -= p.browY * 0.012
      }

      // 3) 身体变形（呼吸 + 倾斜）
      if (bodyWeight > 0) {
        const [sx, sy] = scaleAround(x, y, BOTTOM_PIVOT[0], BOTTOM_PIVOT[1], 1, 1 + 0.014 * breath * bodyWeight)
        x = sx
        y = sy
        if (id === 'body' || id === 'back_hair') {
          const [rx, ry] = rotateAround(x, y, BOTTOM_PIVOT[0], BOTTOM_PIVOT[1], bodyRad * bodyWeight)
          x = rx + (p.bodyAngleX / 10) * 0.012 * bodyWeight
          y = ry
        }
      }

      // 4) 头部立体变形（头骨椭球投影 + 远侧眼收窄 + 下巴摆动 + 鼻折线 + 歪头）
      if (isHead) {
        const [hx, hy] = deformHeadVertex(
          x,
          y,
          headRole,
          {
            id,
            role: layer.role,
            parentId: layer.parentId,
            bbox: layer.bbox,
          },
          this.headRig,
          p,
          this.faceMask,
        )
        x = hx
        y = hy - 0.008 * breath * headLayerWeight(headRole)
      }

      out[i * 4] = x
      out[i * 4 + 1] = y
      out[i * 4 + 2] = u
      out[i * 4 + 3] = v
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, rt.vbo)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, out)
  }

  /** 导出当前帧 PNG（先强制画一帧） */
  async snapshot(): Promise<Blob> {
    this.renderOnce(performance.now())
    return await new Promise<Blob>((resolve, reject) => {
      this.canvas.toBlob((blob) => {
        if (blob) resolve(blob)
        else reject(new Error('快照生成失败'))
      }, 'image/png')
    })
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas
  }

  dispose(): void {
    if (this.disposed) return
    this.stop()
    this.disposed = true
    const gl = this.gl
    for (const rt of this.layers) {
      gl.deleteTexture(rt.texture)
      gl.deleteVertexArray(rt.vao)
      gl.deleteBuffer(rt.vbo)
    }
    this.layers = []
    gl.deleteProgram(this.program)
  }
}
