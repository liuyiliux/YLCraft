/**
 * YLCraft — 浏览器端面捕（MediaPipe FaceLandmarker，本地 wasm + 本地模型，不走外网）
 *
 * 输出归一化信号（-1~1 / 0~1），由 Live2DStage 映射成皮套参数：
 *   - 头部姿态：yaw / pitch / roll（用鼻尖相对双眼中点 + 双眼连线角度估算）
 *   - 眨眼：ARKit blendshape eyeBlinkLeft / eyeBlinkRight
 *   - 张嘴：jawOpen；眉毛：browInnerUp / browDown
 *   - 视线：eyeLookIn / Out / Up / Down blendshape 合成
 *
 * 需要 HTTPS 或 localhost 才能开摄像头；模型文件放在 /mediapipe/ 下（随前端一起发）。
 */
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'

export interface FaceSignal {
  /** 头部左右转（-1~1） */
  yaw: number
  /** 头部上下（-1~1，低头为正） */
  pitch: number
  /** 歪头（-1~1） */
  roll: number
  /** 画面左侧眼睛开合（0 闭 ~ 1 睁） */
  eyeLOpen: number
  /** 画面右侧眼睛开合（0 闭 ~ 1 睁） */
  eyeROpen: number
  /** 视线左右（-1~1） */
  eyeBallX: number
  /** 视线上下（-1~1） */
  eyeBallY: number
  /** 张嘴（0~1） */
  mouthOpen: number
  /** 眉毛上下（-1~1，上为正） */
  browY: number
}

const WASM_PATH = '/mediapipe/wasm'
const MODEL_PATH = '/mediapipe/face_landmarker.task'

function clamp(v: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, v))
}

function blendMap(result: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  const blendshapes = (result as { faceBlendshapes?: Array<{ categories?: Array<{ categoryName?: string; score?: number }> }> })
    ?.faceBlendshapes
  const categories = blendshapes?.[0]?.categories
  if (categories) {
    for (const cat of categories) {
      if (cat.categoryName) out[cat.categoryName] = cat.score ?? 0
    }
  }
  return out
}

function smooth(prev: number, next: number, alpha: number): number {
  return prev + (next - prev) * alpha
}

export class FaceTracker {
  private landmarker: FaceLandmarker | null = null
  private video: HTMLVideoElement | null = null
  private stream: MediaStream | null = null
  private running = false
  private raf = 0
  private lastVideoTime = -1
  private smoothed: FaceSignal | null = null
  private onSignal: (signal: FaceSignal | null) => void
  private onError?: (message: string) => void

  constructor(onSignal: (signal: FaceSignal | null) => void, onError?: (message: string) => void) {
    this.onSignal = onSignal
    this.onError = onError
  }

  async start(): Promise<void> {
    if (this.running) return
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前环境无法访问摄像头（需要 HTTPS 或 localhost）')
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      })
      this.stream = stream

      const video = document.createElement('video')
      video.srcObject = stream
      video.muted = true
      video.playsInline = true
      video.autoplay = true
      await video.play()
      this.video = video

      if (!this.landmarker) {
        const fileset = await FilesetResolver.forVisionTasks(WASM_PATH)
        this.landmarker = await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: true,
        })
      }

      this.running = true
      this.lastVideoTime = -1
      this.smoothed = null
      const loop = () => {
        if (!this.running) return
        this.detectOnce()
        this.raf = requestAnimationFrame(loop)
      }
      this.raf = requestAnimationFrame(loop)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.stop()
      this.onError?.(message)
      throw err
    }
  }

  stop(): void {
    this.running = false
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop()
      this.stream = null
    }
    if (this.video) {
      this.video.srcObject = null
      this.video = null
    }
    this.smoothed = null
    this.onSignal(null)
  }

  dispose(): void {
    this.stop()
    if (this.landmarker) {
      try {
        this.landmarker.close()
      } catch {
        // 忽略关闭异常
      }
      this.landmarker = null
    }
  }

  private detectOnce(): void {
    const video = this.video
    const landmarker = this.landmarker
    if (!video || !landmarker || video.readyState < 2) return
    if (video.currentTime === this.lastVideoTime) return
    this.lastVideoTime = video.currentTime

    let result
    try {
      result = landmarker.detectForVideo(video, performance.now())
    } catch {
      return
    }
    const points = result.faceLandmarks?.[0]
    if (!points || points.length < 468) {
      this.onSignal(null)
      return
    }

    const p = (i: number) => points[i] ?? { x: 0.5, y: 0.5 }
    // 双眼外眼角 + 鼻尖 + 虹膜中心（MediaPipe FaceMesh 标准索引）
    const eyeA = p(33)
    const eyeB = p(263)
    const nose = p(1)
    const irisA = p(468)
    const irisB = p(473)

    const eyeDx = eyeB.x - eyeA.x
    const eyeDy = eyeB.y - eyeA.y
    const eyeDist = Math.hypot(eyeDx, eyeDy) || 0.001
    const midX = (eyeA.x + eyeB.x) / 2
    const midY = (eyeA.y + eyeB.y) / 2

    const yawRaw = (nose.x - midX) / eyeDist
    const pitchRaw = (nose.y - midY) / eyeDist
    const rollRaw = Math.atan2(eyeDy, eyeDx)

    // 视线：虹膜中心相对眼睛开合中点（眼白范围）的位置
    const eyeSpan = Math.abs(eyeB.x - eyeA.x) || 0.001
    const lookX = (((irisA.x + irisB.x) / 2) - midX) / (eyeSpan * 0.5)
    const lookY = (((irisA.y + irisB.y) / 2) - midY) / (eyeDist * 0.35)

    const bs = blendMap(result)
    const blinkA = clamp(bs.eyeBlinkLeft ?? 0, 0, 1)
    const blinkB = clamp(bs.eyeBlinkRight ?? 0, 0, 1)
    const jaw = clamp(bs.jawOpen ?? 0, 0, 1)
    const browUp = clamp(bs.browInnerUp ?? 0, 0, 1)
    const browDown = clamp(((bs.browDownLeft ?? 0) + (bs.browDownRight ?? 0)) / 2, 0, 1)

    const next: FaceSignal = {
      yaw: clamp(yawRaw * 2.0, -1, 1),
      pitch: clamp((pitchRaw - 0.18) * 2.2, -1, 1),
      roll: clamp(rollRaw / (Math.PI / 6), -1, 1),
      // MediaPipe 的 Left = 画面右侧（被摄者左眼）：映射到我们「画面左/右」的层
      eyeLOpen: 1 - blinkB,
      eyeROpen: 1 - blinkA,
      eyeBallX: clamp(lookX * 1.2, -1, 1),
      eyeBallY: clamp(lookY * 1.2, -1, 1),
      mouthOpen: clamp(jaw * 1.1, 0, 1),
      browY: clamp(browUp - browDown, -1, 1),
    }

    const prev = this.smoothed
    const out: FaceSignal = prev
      ? {
          yaw: smooth(prev.yaw, next.yaw, 0.35),
          pitch: smooth(prev.pitch, next.pitch, 0.35),
          roll: smooth(prev.roll, next.roll, 0.35),
          eyeLOpen: smooth(prev.eyeLOpen, next.eyeLOpen, 0.55),
          eyeROpen: smooth(prev.eyeROpen, next.eyeROpen, 0.55),
          eyeBallX: smooth(prev.eyeBallX, next.eyeBallX, 0.4),
          eyeBallY: smooth(prev.eyeBallY, next.eyeBallY, 0.4),
          mouthOpen: smooth(prev.mouthOpen, next.mouthOpen, 0.5),
          browY: smooth(prev.browY, next.browY, 0.4),
        }
      : next
    this.smoothed = out
    this.onSignal(out)
  }
}
