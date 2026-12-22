/**
 * YLCraft — 木偶动图 WebGL2 分层渲染器（文章路线「分层叠画」）
 *
 * 与旧版「原图蒙版权重扭曲」不同：
 *   1. 静态铺一张 AI 补全的干净底图（没有可动部位）；
 *   2. 每个可动部位是一张独立 RGBA 透明零件，按自己的网格/纹理叠画；
 *   3. 变形只发生在该零件自己的网格上（根锁死、越往梢权重越大），
 *      因此头发摆动只带动头发像素，不会再拖着旁边的胳膊/腿一起走。
 *
 * 渲染三遍：
 *   1. 底图（静态，不参与变形）
 *   2. 各 RGBA 零件（TRIANGLES + alpha 混合，各自三角网格变形）
 *   3. 光点粒子（POINTS，加色混合）
 */

export interface PuppetLayerMotion {
  layer_id: string
  preset: string
  amplitude: number
  speed: number
  phase: number
}

export interface PuppetMotion {
  layers: PuppetLayerMotion[]
  particles?: { enabled?: boolean; count?: number }
  duration?: number
  fps?: number
}

export interface PuppetLayerSource {
  layer_id: string
  partUrl: string
}

export interface PuppetLayerCalibration {
  x: number
  y: number
  scale: number
  /** 绕锚点旋转（度，±30） */
  rotation?: number
  /** 锚点（归一化 0~1）：默认取该层根部（零件透明区域最上沿） */
  anchor_x?: number
  anchor_y?: number
}

export interface PuppetCalibration {
  layers?: Record<string, Partial<PuppetLayerCalibration>>
}

const COLS = 20
const ROWS = 28
const MAX_CANVAS_WIDTH = 720

/** WebGL 上下文丢失时的统一提示（标签页长期后台 / 显卡重置都会触发）。 */
export const WEBGL_CONTEXT_LOST_MESSAGE =
  '预览的 WebGL 上下文丢失了（标签页长时间在后台或显卡重置），请点「重新加载预览」恢复'

function clamp(v: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, v))
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`图片加载失败: ${url}`))
    img.src = url
  })
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) {
    throw new Error(gl.isContextLost() ? WEBGL_CONTEXT_LOST_MESSAGE : '无法创建 shader')
  }
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    // 上下文丢失时 infoLog 是空的，不能只报「shader 编译失败: 」
    const log = (gl.getShaderInfoLog(shader) || '').trim()
    gl.deleteShader(shader)
    if (gl.isContextLost()) throw new Error(WEBGL_CONTEXT_LOST_MESSAGE)
    throw new Error(`shader 编译失败${log ? `: ${log}` : '（无编译日志）'}`)
  }
  return shader
}

function linkProgram(gl: WebGL2RenderingContext, vsSource: string, fsSource: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource)
  const program = gl.createProgram()
  if (!program) {
    throw new Error(gl.isContextLost() ? WEBGL_CONTEXT_LOST_MESSAGE : '无法创建 program')
  }
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = (gl.getProgramInfoLog(program) || '').trim()
    gl.deleteProgram(program)
    if (gl.isContextLost()) throw new Error(WEBGL_CONTEXT_LOST_MESSAGE)
    throw new Error(`program 链接失败${log ? `: ${log}` : '（无链接日志）'}`)
  }
  return program
}

const MESH_VS = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
uniform vec2 u_res;
out vec2 v_uv;
void main() {
  vec2 clip = vec2(a_pos.x / u_res.x * 2.0 - 1.0, 1.0 - a_pos.y / u_res.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  v_uv = a_uv;
}`

const MESH_FS = `#version 300 es
precision mediump float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform float u_opacity;
out vec4 outColor;
void main() {
  vec4 c = texture(u_tex, v_uv);
  outColor = vec4(c.rgb, c.a * u_opacity);
}`

const PARTICLE_VS = `#version 300 es
in vec2 a_base;
in float a_phase;
in float a_size;
uniform vec2 u_res;
uniform float u_time;
out float v_alpha;
void main() {
  float cyc = fract(a_phase + u_time * 0.06);
  float px = a_base.x + sin(u_time * 0.8 + a_phase * 23.0) * 12.0;
  float py = mod(a_base.y - cyc * 120.0 + u_res.y + 60.0, u_res.y + 120.0) - 60.0;
  vec2 clip = vec2(px / u_res.x * 2.0 - 1.0, 1.0 - py / u_res.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  gl_PointSize = a_size;
  v_alpha = 0.2 + 0.7 * abs(sin(u_time * 1.7 + a_phase * 31.0));
}`

const PARTICLE_FS = `#version 300 es
precision mediump float;
in float v_alpha;
out vec4 outColor;
void main() {
  vec2 d = gl_PointCoord - vec2(0.5);
  float r = length(d);
  if (r > 0.5) discard;
  float a = smoothstep(0.5, 0.0, r) * v_alpha;
  outColor = vec4(1.0, 0.95, 0.8, a);
}`

const SPRING_SAMPLES = 240
const SPRING_NODES = 8
const SPRING_WARMUP_PERIODS = 6
const SPRING_SUBSTEPS = 3
const DRIVER_SHAPE = 1.6

interface LayerRuntime {
  layer_id: string
  texture: WebGLTexture | null
  weights: Float32Array
  yMin: number
  yMax: number
  cx: number
  cy: number
  motion: PuppetLayerMotion
  calibration: PuppetLayerCalibration
  /** 阻尼弹簧响应表：[根→梢节点][一个循环的采样]，由摇头驱动预先算到稳态 */
  spring: Float32Array[]
  springKey: string
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 阻尼弹簧场（替代旧版匀速正弦）：
 * 摇头驱动波形 = tanh 压缩正弦（模拟左右转头到两端自然减速/停顿）；
 * 同一条驱动同时喂给 8 个「发根→发梢」节点，每个节点是一个二阶阻尼弹簧
 * x'' + 2ζω0·x' + ω0²(x - drive) = 0：
 *   - 根端硬（ω0 ≈ 2.3ω、ζ ≈ 0.62）几乎紧跟驱动；
 *   - 梢端软（ω0 ≈ 1.15ω、ζ ≈ 0.28）明显滞后并带一点欠阻尼回弹。
 * 先空跑 6 个周期取稳态，再录一个周期的表，保证渲染循环首尾无缝。
 */
function buildSpringField(cycles: number, duration: number, phase: number): Float32Array[] {
  const omega = (2 * Math.PI * cycles) / duration
  const dt = duration / SPRING_SAMPLES / SPRING_SUBSTEPS
  const samples = SPRING_SAMPLES
  const tables = Array.from({ length: SPRING_NODES }, () => new Float32Array(samples + 1))
  const xs = new Float64Array(SPRING_NODES)
  const vs = new Float64Array(SPRING_NODES)
  const w0s: number[] = []
  const zetas: number[] = []
  for (let i = 0; i < SPRING_NODES; i++) {
    const depth = i / (SPRING_NODES - 1)
    w0s.push(omega * (2.3 - 1.15 * depth))
    zetas.push(0.62 - 0.34 * depth)
  }
  const tanhK = Math.tanh(DRIVER_SHAPE)
  const drive = (t: number): number => {
    const u = (cycles * t) / duration + phase
    return Math.tanh(DRIVER_SHAPE * Math.sin(2 * Math.PI * u)) / tanhK
  }
  const totalSteps = (SPRING_WARMUP_PERIODS + 1) * samples * SPRING_SUBSTEPS
  const recordStart = SPRING_WARMUP_PERIODS * samples * SPRING_SUBSTEPS
  let peak = 0
  for (let step = 0; step < totalSteps; step++) {
    const t = step * dt
    const target = drive(t)
    for (let i = 0; i < SPRING_NODES; i++) {
      const w0 = w0s[i]
      const z = zetas[i]
      const acc = w0 * w0 * (target - xs[i]) - 2 * z * w0 * vs[i]
      vs[i] += acc * dt
      xs[i] += vs[i] * dt
    }
    if (step >= recordStart && (step - recordStart) % SPRING_SUBSTEPS === 0) {
      const local = (step - recordStart) / SPRING_SUBSTEPS
      if (local < samples) {
        for (let i = 0; i < SPRING_NODES; i++) {
          const v = xs[i]
          tables[i][local] = v
          if (Math.abs(v) > peak) peak = Math.abs(v)
        }
      }
    }
  }
  const norm = peak > 1e-6 ? 1 / peak : 0
  for (let i = 0; i < SPRING_NODES; i++) {
    const table = tables[i]
    for (let k = 0; k < samples; k++) table[k] *= norm
    table[samples] = table[0]
  }
  return tables
}

/** 在时间 t、沿根→梢深度 depth（0~1）取弹簧响应（-1~1）。 */
function sampleSpring(
  tables: Float32Array[],
  t: number,
  duration: number,
  depth: number,
): number {
  const nodes = tables.length
  if (!nodes) return 0
  const ph = (((t / duration) % 1) + 1) % 1 * SPRING_SAMPLES
  const i0 = Math.min(SPRING_SAMPLES - 1, Math.floor(ph))
  const sf = ph - i0
  const df = clamp(depth, 0, 1) * (nodes - 1)
  const j0 = Math.floor(df)
  const j1 = Math.min(nodes - 1, j0 + 1)
  const fr = df - j0
  const a = tables[j0]
  const v0 = a[i0] * (1 - sf) + a[i0 + 1] * sf
  if (j0 === j1) return v0
  const b = tables[j1]
  const v1 = b[i0] * (1 - sf) + b[i0 + 1] * sf
  return v0 * (1 - fr) + v1 * fr
}

export class PuppetWarpRenderer {
  private canvas: HTMLCanvasElement
  private gl: WebGL2RenderingContext
  private meshProgram: WebGLProgram | null = null
  private particleProgram: WebGLProgram | null = null
  private baseTexture: WebGLTexture | null = null
  private posBuffer: WebGLBuffer | null = null
  private uvBuffer: WebGLBuffer | null = null
  private indexBuffer: WebGLBuffer | null = null
  private particleBuffer: WebGLBuffer | null = null

  // 缓存的 attribute / uniform 位置：每帧每个图层都去 get*Location 很浪费，建完程序查一次
  private meshLocs: {
    pos: number
    uv: number
    res: WebGLUniformLocation | null
    opacity: WebGLUniformLocation | null
    tex: WebGLUniformLocation | null
  } | null = null
  private particleLocs: {
    base: number
    phase: number
    size: number
    res: WebGLUniformLocation | null
    time: WebGLUniformLocation | null
  } | null = null

  private numVerts = 0
  private indexCount = 0
  private basePos: Float32Array = new Float32Array(0)
  private baseX: Float32Array = new Float32Array(0)
  private baseY: Float32Array = new Float32Array(0)
  private scratch: Float32Array = new Float32Array(0)
  private layers: LayerRuntime[] = []
  private motion: PuppetMotion = { layers: [] }

  private rafId: number | null = null
  private playing = false
  private startTime = 0
  private elapsed = 0
  private disposed = false
  particleCount = 0

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas
    this.gl = gl
  }

  /** 创建并加载干净底图 + 各 RGBA 透明零件。 */
  static async create(
    canvas: HTMLCanvasElement,
    baseUrl: string,
    layers: PuppetLayerSource[],
    motion: PuppetMotion,
    calibration?: PuppetCalibration,
  ): Promise<PuppetWarpRenderer> {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      preserveDrawingBuffer: true,
    })
    if (!gl) throw new Error('当前浏览器不支持 WebGL2，无法预览木偶动图')
    if (gl.isContextLost()) throw new Error(WEBGL_CONTEXT_LOST_MESSAGE)

    const renderer = new PuppetWarpRenderer(canvas, gl)
    renderer.motion = motion
    try {
      await renderer.setup(baseUrl, layers, calibration)
    } catch (err) {
      renderer.dispose()
      throw err
    }
    return renderer
  }

  private createTexture(image: HTMLImageElement): WebGLTexture {
    const gl = this.gl
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    // 原图/零件纹理不翻转（v=0 对应图片顶行），与网格 uv（y 向下）一致
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return texture
  }

  private async setup(
    baseUrl: string,
    layerSources: PuppetLayerSource[],
    calibration?: PuppetCalibration,
  ): Promise<void> {
    const gl = this.gl
    const baseImage = await loadImage(baseUrl)

    const naturalW = baseImage.naturalWidth || baseImage.width
    const naturalH = baseImage.naturalHeight || baseImage.height
    const outW = Math.max(2, Math.min(MAX_CANVAS_WIDTH, naturalW))
    const outH = Math.max(2, Math.round(outW * (naturalH / Math.max(1, naturalW))))
    this.canvas.width = outW
    this.canvas.height = outH

    this.meshProgram = linkProgram(gl, MESH_VS, MESH_FS)
    this.particleProgram = linkProgram(gl, PARTICLE_VS, PARTICLE_FS)
    this.meshLocs = {
      pos: gl.getAttribLocation(this.meshProgram, 'a_pos'),
      uv: gl.getAttribLocation(this.meshProgram, 'a_uv'),
      res: gl.getUniformLocation(this.meshProgram, 'u_res'),
      opacity: gl.getUniformLocation(this.meshProgram, 'u_opacity'),
      tex: gl.getUniformLocation(this.meshProgram, 'u_tex'),
    }
    this.particleLocs = {
      base: gl.getAttribLocation(this.particleProgram, 'a_base'),
      phase: gl.getAttribLocation(this.particleProgram, 'a_phase'),
      size: gl.getAttribLocation(this.particleProgram, 'a_size'),
      res: gl.getUniformLocation(this.particleProgram, 'u_res'),
      time: gl.getUniformLocation(this.particleProgram, 'u_time'),
    }

    this.baseTexture = this.createTexture(baseImage)

    // 网格基础数据（所有图层共用一套索引与 uv，顶点坐标每层各算一份）
    const cols = COLS
    const rows = ROWS
    this.numVerts = (cols + 1) * (rows + 1)
    this.basePos = new Float32Array(this.numVerts * 2)
    this.baseX = new Float32Array(this.numVerts)
    this.baseY = new Float32Array(this.numVerts)
    this.scratch = new Float32Array(this.numVerts * 2)
    const uvs = new Float32Array(this.numVerts * 2)
    let vp = 0
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const x = (i / cols) * outW
        const y = (j / rows) * outH
        this.basePos[vp] = x
        this.basePos[vp + 1] = y
        this.baseX[vp / 2] = x
        this.baseY[vp / 2] = y
        uvs[vp] = i / cols
        uvs[vp + 1] = j / rows
        vp += 2
      }
    }

    const indices: number[] = []
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = j * (cols + 1) + i
        const b = a + 1
        const c = a + (cols + 1)
        const d = c + 1
        indices.push(a, c, b, b, c, d)
      }
    }
    this.indexCount = indices.length

    this.posBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.basePos, gl.DYNAMIC_DRAW)

    this.uvBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW)

    this.indexBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW)

    // 各 RGBA 零件：并行加载（原来逐个 await，N 层要 N 次串行往返），保持原顺序
    const loaded = await Promise.all(
      layerSources.map(async (source) => {
        try {
          return { source, partImage: await loadImage(source.partUrl) }
        } catch (err) {
          console.warn('[puppet] 零件加载失败，跳过该层:', source.layer_id, err)
          return null
        }
      }),
    )
    this.layers = []
    for (const item of loaded) {
      if (!item) continue
      const { source, partImage } = item
      const texture = this.createTexture(partImage)
      const runtime = this.buildLayerRuntime(source.layer_id, partImage)
      runtime.texture = texture
      runtime.calibration = this.readCalibration(calibration, source.layer_id)
      this.layers.push(runtime)
    }

    // 粒子
    this.rebuildParticles()
    this.syncLayerMotion()
    this.renderAt(0)
  }

  private readCalibration(
    calibration: PuppetCalibration | undefined,
    layerId: string,
  ): PuppetLayerCalibration {
    const item = calibration?.layers?.[layerId]
    return {
      x: Number(item?.x) || 0,
      y: Number(item?.y) || 0,
      scale: Number(item?.scale) || 1,
      rotation: Number(item?.rotation) || 0,
      anchor_x: item?.anchor_x === undefined ? undefined : Number(item.anchor_x),
      anchor_y: item?.anchor_y === undefined ? undefined : Number(item.anchor_y),
    }
  }

  private buildLayerRuntime(layerId: string, partImage: HTMLImageElement): LayerRuntime {
    const cols = COLS
    const rows = ROWS
    // 把零件图缩到网格大小采样 alpha 通道 → 顶点权重
    const small = document.createElement('canvas')
    small.width = cols + 1
    small.height = rows + 1
    const ctx = small.getContext('2d')
    const weights = new Float32Array(this.numVerts)
    if (ctx) {
      ctx.clearRect(0, 0, cols + 1, rows + 1)
      ctx.drawImage(partImage, 0, 0, cols + 1, rows + 1)
      const data = ctx.getImageData(0, 0, cols + 1, rows + 1).data
      for (let j = 0; j <= rows; j++) {
        for (let i = 0; i <= cols; i++) {
          const src = (j * (cols + 1) + i) * 4
          weights[j * (cols + 1) + i] = (data[src + 3] ?? 0) / 255
        }
      }
    }

    let yMin = 1
    let yMax = 0
    let sumW = 0
    let sumX = 0
    let sumY = 0
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++) {
        const w = weights[j * (cols + 1) + i]
        if (w < 0.15) continue
        const yn = j / rows
        yMin = Math.min(yMin, yn)
        yMax = Math.max(yMax, yn)
        sumW += w
        sumX += w * (i / cols)
        sumY += w * yn
      }
    }
    if (yMax < yMin) {
      yMin = 0
      yMax = 1
    }
    return {
      layer_id: layerId,
      texture: null,
      weights,
      yMin,
      yMax,
      cx: sumW > 0 ? sumX / sumW : 0.5,
      cy: sumW > 0 ? sumY / sumW : 0.5,
      motion: { layer_id: layerId, preset: 'sway_x', amplitude: 10, speed: 0.5, phase: 0 },
      calibration: { x: 0, y: 0, scale: 1, rotation: 0 },
      spring: [],
      springKey: '',
    }
  }

  private rebuildParticles(): void {
    const gl = this.gl
    const count = clamp(Math.round(this.motion.particles?.count ?? 14), 0, 40)
    this.particleCount = count
    if (this.particleBuffer) {
      gl.deleteBuffer(this.particleBuffer)
      this.particleBuffer = null
    }
    if (count <= 0) return

    const rnd = mulberry32(20261220)
    const data = new Float32Array(count * 4)
    const W = this.canvas.width
    const H = this.canvas.height
    for (let i = 0; i < count; i++) {
      data[i * 4] = rnd() * W
      data[i * 4 + 1] = rnd() * H
      data[i * 4 + 2] = rnd()
      data[i * 4 + 3] = 2 + rnd() * 4
    }
    this.particleBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
  }

  /** 用最新 motion 配置刷新各层运动参数与粒子。 */
  setMotion(motion: PuppetMotion): void {
    if (this.disposed) return
    const particlesChanged =
      (motion.particles?.count ?? 14) !== (this.motion.particles?.count ?? 14) ||
      Boolean(motion.particles?.enabled) !== Boolean(this.motion.particles?.enabled)
    this.motion = motion
    this.syncLayerMotion()
    if (particlesChanged) this.rebuildParticles()
    if (!this.playing) this.renderAt(this.elapsed)
  }

  /** 更新对位校准（x/y/scale），不重建纹理。 */
  setCalibration(calibration: PuppetCalibration | undefined): void {
    if (this.disposed) return
    for (const layer of this.layers) {
      layer.calibration = this.readCalibration(calibration, layer.layer_id)
    }
    if (!this.playing) this.renderAt(this.elapsed)
  }

  private syncLayerMotion(): void {
    const byId = new Map(this.motion.layers.map((m) => [m.layer_id, m]))
    for (const layer of this.layers) {
      const m = byId.get(layer.layer_id)
      if (m) layer.motion = m
    }
  }

  /** 按该层当前 speed/phase 与循环时长重算阻尼弹簧响应表（参数没变则复用）。 */
  private ensureSpring(layer: LayerRuntime): void {
    const duration = this.getDuration()
    const m = layer.motion
    const cycles = Math.max(1, Math.round((Number(m.speed) || 0.5) * duration))
    const phase = Number(m.phase) || 0
    const key = `${cycles}|${duration}|${phase}`
    if (layer.springKey === key && layer.spring.length) return
    layer.spring = buildSpringField(cycles, duration, phase)
    layer.springKey = key
  }

  getDuration(): number {
    return clamp(Number(this.motion.duration) || 2, 1, 6)
  }

  private drawMesh(texture: WebGLTexture | null, positions: Float32Array, opacity: number): void {
    const gl = this.gl
    const locs = this.meshLocs
    if (!this.meshProgram || !texture || !locs) return
    const W = this.canvas.width
    const H = this.canvas.height
    gl.useProgram(this.meshProgram)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, positions)
    gl.enableVertexAttribArray(locs.pos)
    gl.vertexAttribPointer(locs.pos, 2, gl.FLOAT, false, 0, 0)

    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuffer)
    gl.enableVertexAttribArray(locs.uv)
    gl.vertexAttribPointer(locs.uv, 2, gl.FLOAT, false, 0, 0)

    gl.uniform2f(locs.res, W, H)
    gl.uniform1f(locs.opacity, opacity)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.uniform1i(locs.tex, 0)

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer)
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0)
    gl.disableVertexAttribArray(locs.pos)
    gl.disableVertexAttribArray(locs.uv)
  }

  /** 渲染某一时刻（秒）。 */
  renderAt(timeSec: number): void {
    const gl = this.gl
    if (!gl || !this.meshProgram) return
    const W = this.canvas.width
    const H = this.canvas.height
    const duration = this.getDuration()
    const ampScale = W / 540

    gl.viewport(0, 0, W, H)
    gl.clearColor(0.05, 0.05, 0.07, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)

    // ---- Pass 1: 静态干净底图 ----
    gl.disable(gl.BLEND)
    this.drawMesh(this.baseTexture, this.basePos, 1)

    // ---- Pass 2: 各 RGBA 透明零件（各自网格变形） ----
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    for (const layer of this.layers) {
      this.ensureSpring(layer)
      const m = layer.motion
      const ampRaw = Number(m.amplitude) || 0
      const amp = ampRaw * ampScale
      const preset = m.preset || 'sway_x'
      const span = Math.max(1e-3, layer.yMax - layer.yMin)
      const weights = layer.weights
      const cal = layer.calibration
      // 锚点（归一化 → 画布像素）：缩放/旋转/摆动都绕它；校准平移也带着锚点走
      const anchorX = clamp(cal.anchor_x ?? 0.5, 0, 1) * W
      const anchorY = clamp(cal.anchor_y ?? 0.5, 0, 1) * H
      const calScale = Number(cal.scale) || 1
      const calRot = ((Number(cal.rotation) || 0) * Math.PI) / 180
      const cosCal = Math.cos(calRot)
      const sinCal = Math.sin(calRot)
      const pivotX = anchorX + cal.x
      const pivotY = anchorY + cal.y
      const pos = this.scratch

      for (let vi = 0; vi < this.numVerts; vi++) {
        const bx = this.baseX[vi]
        const by = this.baseY[vi]
        // 对位校准：以该层锚点为中心缩放 + 旋转，再平移
        const dx = (bx - anchorX) * calScale
        const dy = (by - anchorY) * calScale
        let x = anchorX + dx * cosCal - dy * sinCal + cal.x
        let y = anchorY + dx * sinCal + dy * cosCal + cal.y

        const wt = weights[vi]
        if (ampRaw > 0.01 && wt >= 0.01) {
          // 发根/上端锁死（0），越往下权重越大；再乘该深度的阻尼弹簧响应
          const gy = clamp((by / H - layer.yMin) / span, 0, 1)
          const smooth = gy * gy * (3 - 2 * gy)
          const w = wt * smooth
          if (w > 0.001) {
            const sv = sampleSpring(layer.spring, timeSec, duration, gy)
            if (preset === 'sway_x') {
              x += amp * w * sv
            } else if (preset === 'sway_y') {
              y += amp * w * sv
            } else if (preset === 'swing') {
              // 绕锚点摆动：幅度按「度」解释，越靠梢端转角越大（像流苏 / 兽耳 / 尾巴）
              const angle = ((ampRaw * Math.PI) / 180) * w * sv
              const ca = Math.cos(angle)
              const sa = Math.sin(angle)
              const rx = x - pivotX
              const ry = y - pivotY
              x = pivotX + rx * ca - ry * sa
              y = pivotY + rx * sa + ry * ca
            } else {
              // pulse：沿零件中心径向脉动
              x += amp * w * 2.0 * (bx / W - layer.cx) * sv
              y += amp * w * 2.0 * (by / H - layer.cy) * sv
            }
          }
        }
        pos[vi * 2] = x
        pos[vi * 2 + 1] = y
      }
      this.drawMesh(layer.texture, pos, 1)
    }

    // ---- Pass 3: 粒子 ----
    const particlesOn = this.motion.particles?.enabled !== false && this.particleCount > 0
    if (particlesOn && this.particleProgram && this.particleBuffer && this.particleLocs) {
      const locs = this.particleLocs
      gl.useProgram(this.particleProgram)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer)
      const stride = 4 * 4
      gl.enableVertexAttribArray(locs.base)
      gl.vertexAttribPointer(locs.base, 2, gl.FLOAT, false, stride, 0)
      gl.enableVertexAttribArray(locs.phase)
      gl.vertexAttribPointer(locs.phase, 1, gl.FLOAT, false, stride, 2 * 4)
      gl.enableVertexAttribArray(locs.size)
      gl.vertexAttribPointer(locs.size, 1, gl.FLOAT, false, stride, 3 * 4)
      gl.uniform2f(locs.res, W, H)
      gl.uniform1f(locs.time, timeSec)
      gl.drawArrays(gl.POINTS, 0, this.particleCount)
      gl.disableVertexAttribArray(locs.base)
      gl.disableVertexAttribArray(locs.phase)
      gl.disableVertexAttribArray(locs.size)
    }
    gl.disable(gl.BLEND)
  }

  play(): void {
    if (this.playing || this.disposed) return
    this.playing = true
    this.renderAt(this.elapsed)
    this.startTime = performance.now() - this.elapsed * 1000
    const tick = () => {
      if (!this.playing || this.disposed) return
      const duration = this.getDuration()
      this.elapsed = ((performance.now() - this.startTime) / 1000) % duration
      this.renderAt(this.elapsed)
      this.rafId = requestAnimationFrame(tick)
    }
    this.rafId = requestAnimationFrame(tick)
  }

  pause(): void {
    this.playing = false
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }

  isPlaying(): boolean {
    return this.playing
  }

  /** 按帧率逐帧渲染并导出帧 Blob（供后端合成）。
   *
   * 用 WebP（质量 0.92）而不是 PNG：720×960 的 48 帧 PNG 有几十 MB，
   * 上传慢且后端本来就要缩到 540 再压成 GIF/WebP，WebP 帧体积约小一个数量级。
   * 浏览器不支持 WebP 编码时自动退回 PNG。
   */
  async captureFrames(fps: number, duration?: number): Promise<Blob[]> {
    const wasPlaying = this.playing
    this.pause()
    const total = this.getDuration()
    const dur = clamp(Number(duration) || total, 1, 6)
    const frameCount = Math.max(1, Math.min(240, Math.round(fps * dur)))
    const frames: Blob[] = []
    try {
      for (let i = 0; i < frameCount; i++) {
        this.renderAt(i / fps)
        let blob = await new Promise<Blob | null>((resolve) =>
          this.canvas.toBlob((b) => resolve(b), 'image/webp', 0.92),
        )
        if (!blob) {
          blob = await new Promise<Blob | null>((resolve) =>
            this.canvas.toBlob((b) => resolve(b), 'image/png'),
          )
        }
        if (blob) frames.push(blob)
      }
    } finally {
      this.renderAt(this.elapsed)
      if (wasPlaying) this.play()
    }
    return frames
  }

  dispose(): void {
    this.disposed = true
    this.pause()
    const gl = this.gl
    try {
      if (this.baseTexture) gl.deleteTexture(this.baseTexture)
      for (const layer of this.layers) {
        if (layer.texture) gl.deleteTexture(layer.texture)
        layer.texture = null
      }
      if (this.posBuffer) gl.deleteBuffer(this.posBuffer)
      if (this.uvBuffer) gl.deleteBuffer(this.uvBuffer)
      if (this.indexBuffer) gl.deleteBuffer(this.indexBuffer)
      if (this.particleBuffer) gl.deleteBuffer(this.particleBuffer)
      if (this.meshProgram) gl.deleteProgram(this.meshProgram)
      if (this.particleProgram) gl.deleteProgram(this.particleProgram)
    } catch {
      // 上下文可能已丢失，忽略清理异常
    }
    this.baseTexture = null
    this.posBuffer = null
    this.uvBuffer = null
    this.indexBuffer = null
    this.particleBuffer = null
    this.meshProgram = null
    this.particleProgram = null
    this.meshLocs = null
    this.particleLocs = null
    this.layers = []
  }
}
