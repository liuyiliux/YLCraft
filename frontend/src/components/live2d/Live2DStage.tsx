/**
 * YLCraft — Live2D 皮套舞台组件
 *
 * WebGL2 分层渲染 + 参数面板 + 本地面捕 + 快照/录制。
 * 输入是后端拆层 manifest 里的透明层（整画布、按 z 序叠画）。
 *
 * 工作台里拆成三块：
 *   - useLive2DController：持有渲染器 / 参数 / 面捕 / 录制状态；
 *   - Live2DCanvas：只画舞台（中栏）；
 *   - Live2DControls：参数与录制面板（右栏「调节」标签）。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, message, Slider, Space, Switch, Tag, Tooltip, Typography } from 'antd'
import {
  CameraOutlined,
  ReloadOutlined,
  VideoCameraAddOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons'
import {
  DEFAULT_PARAMS,
  Live2DParams,
  Live2DStageLayer,
  Live2DStageRenderer,
} from '../../utils/live2dStage'
import { FaceTracker } from '../../utils/faceTracker'

const { Text } = Typography

export type TrackingState = 'off' | 'starting' | 'on' | 'error'

export interface Live2DController {
  canvasRef: React.RefObject<HTMLCanvasElement>
  stageRef: React.RefObject<HTMLDivElement>
  loading: boolean
  error: string
  contextLost: boolean
  trackingError: string
  params: Live2DParams
  autoIdle: boolean
  tracking: TrackingState
  recording: boolean
  layerCount: number
  applyParams: (partial: Partial<Live2DParams>) => void
  resetParams: () => void
  setAutoIdle: (enabled: boolean) => void
  toggleTracking: () => void
  handleSnapshot: () => void
  handleRecord: () => void
  handlePointerMove: (event: React.PointerEvent<HTMLDivElement>) => void
  handlePointerLeave: () => void
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function useLive2DController(layers: Live2DStageLayer[], modelId: string): Live2DController {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<Live2DStageRenderer | null>(null)
  const trackerRef = useRef<FaceTracker | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const recordTimerRef = useRef<number | null>(null)
  const signalTickRef = useRef(0)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [params, setParams] = useState<Live2DParams>({ ...DEFAULT_PARAMS })
  const [autoIdle, setAutoIdle] = useState(true)
  const [tracking, setTracking] = useState<TrackingState>('off')
  const [trackingError, setTrackingError] = useState('')
  const [recording, setRecording] = useState(false)
  const [contextLost, setContextLost] = useState(false)

  const layerKey = useMemo(
    () => layers.map((layer) => `${layer.id}:${layer.partUrl}:${layer.z}`).join('|'),
    [layers],
  )

  const applyParams = useCallback((partial: Partial<Live2DParams>) => {
    setParams((prev) => {
      const next = { ...prev, ...partial }
      rendererRef.current?.setParams(partial)
      return next
    })
  }, [])

  // 初始化 / 重建渲染器
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || layers.length === 0) return
    let disposed = false
    setLoading(true)
    setError('')
    setContextLost(false)

    const renderer = new Live2DStageRenderer(canvas, layers)
    rendererRef.current = renderer
    renderer.setParams(params)
    renderer.setAutoIdle(autoIdle)

    const onLost = (event: Event) => {
      event.preventDefault()
      setContextLost(true)
    }
    canvas.addEventListener('webglcontextlost', onLost)

    const resizeObserver = new ResizeObserver(() => renderer.resize())
    if (stageRef.current) resizeObserver.observe(stageRef.current)

    renderer
      .load()
      .then(() => {
        if (disposed) return
        renderer.start()
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (disposed) return
        setLoading(false)
        setError(err instanceof Error ? err.message : String(err))
      })

    return () => {
      disposed = true
      resizeObserver.disconnect()
      canvas.removeEventListener('webglcontextlost', onLost)
      renderer.dispose()
      if (rendererRef.current === renderer) rendererRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layerKey])

  // 组件卸载时停掉摄像头与录制
  useEffect(() => () => {
    trackerRef.current?.dispose()
    trackerRef.current = null
    if (recordTimerRef.current) window.clearTimeout(recordTimerRef.current)
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop()
    }
  }, [])

  const resetParams = useCallback(() => {
    const fresh = { ...DEFAULT_PARAMS }
    setParams(fresh)
    rendererRef.current?.setParams(fresh)
  }, [])

  const handleAutoIdleChange = useCallback((checked: boolean) => {
    setAutoIdle(checked)
    rendererRef.current?.setAutoIdle(checked)
  }, [])

  const stopTracking = useCallback(() => {
    trackerRef.current?.stop()
    trackerRef.current?.dispose()
    trackerRef.current = null
    setTracking('off')
    setTrackingError('')
    resetParams()
    rendererRef.current?.setAutoIdle(autoIdle)
  }, [autoIdle, resetParams])

  const toggleTracking = useCallback(async () => {
    if (tracking === 'on' || tracking === 'starting') {
      stopTracking()
      return
    }
    setTracking('starting')
    setTrackingError('')
    rendererRef.current?.setAutoIdle(false)
    setAutoIdle(false)
    const tracker = new FaceTracker(
      (signal) => {
        if (!signal) return
        const partial: Partial<Live2DParams> = {
          angleX: signal.yaw * 30,
          angleY: signal.pitch * 30,
          angleZ: signal.roll * 30,
          eyeLOpen: signal.eyeLOpen,
          eyeROpen: signal.eyeROpen,
          eyeBallX: signal.eyeBallX,
          eyeBallY: signal.eyeBallY,
          mouthOpen: signal.mouthOpen,
          browY: signal.browY,
        }
        rendererRef.current?.setParams(partial)
        // 滑杆显示每 6 帧同步一次，避免 60fps setState 拖慢渲染
        signalTickRef.current += 1
        if (signalTickRef.current % 6 === 0) {
          setParams((prev) => ({ ...prev, ...partial }))
        }
      },
      (msg) => {
        setTrackingError(msg)
        setTracking('error')
      },
    )
    trackerRef.current = tracker
    try {
      await tracker.start()
      setTracking('on')
    } catch {
      setTracking('error')
    }
  }, [tracking, stopTracking])

  const handleSnapshot = useCallback(async () => {
    const renderer = rendererRef.current
    if (!renderer) return
    try {
      const blob = await renderer.snapshot()
      downloadBlob(blob, `live2d_${modelId.slice(0, 8)}_${Date.now()}.png`)
      message.success('快照已保存')
    } catch (err) {
      message.error(err instanceof Error ? err.message : '快照失败')
    }
  }, [modelId])

  const stopRecording = useCallback(() => {
    if (recordTimerRef.current) {
      window.clearTimeout(recordTimerRef.current)
      recordTimerRef.current = null
    }
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') recorder.stop()
  }, [])

  const handleRecord = useCallback(() => {
    if (recording) {
      stopRecording()
      return
    }
    const renderer = rendererRef.current
    if (!renderer) return
    const canvas = renderer.getCanvas()
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) {
      message.error('当前浏览器不支持画布录制')
      return
    }
    const stream = canvas.captureStream(30)
    const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
      .find((type) => MediaRecorder.isTypeSupported(type))
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 6_000_000 } : undefined)
    chunksRef.current = []
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunksRef.current.push(event.data)
    }
    recorder.onstop = () => {
      for (const track of stream.getTracks()) track.stop()
      const blob = new Blob(chunksRef.current, { type: mimeType || 'video/webm' })
      if (blob.size > 0) downloadBlob(blob, `live2d_${modelId.slice(0, 8)}_${Date.now()}.webm`)
      setRecording(false)
      recorderRef.current = null
      message.success('录制完成，已保存 WebM')
    }
    recorderRef.current = recorder
    recorder.start()
    setRecording(true)
    message.info('开始录制（最长 10 秒，可随时点停止）')
    recordTimerRef.current = window.setTimeout(() => stopRecording(), 10_000)
  }, [recording, modelId, stopRecording])

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (tracking !== 'off' || autoIdle === false) return
      const rect = event.currentTarget.getBoundingClientRect()
      const nx = (event.clientX - rect.left) / rect.width - 0.5
      const ny = (event.clientY - rect.top) / rect.height - 0.5
      rendererRef.current?.setParams({ angleX: nx * 22, angleY: -ny * 16 })
    },
    [tracking, autoIdle],
  )

  const handlePointerLeave = useCallback(() => {
    if (tracking !== 'off') return
    rendererRef.current?.setParams({ angleX: 0, angleY: 0 })
  }, [tracking])

  return {
    canvasRef,
    stageRef,
    loading,
    error,
    contextLost,
    trackingError,
    params,
    autoIdle,
    tracking,
    recording,
    layerCount: layers.length,
    applyParams,
    resetParams,
    setAutoIdle: handleAutoIdleChange,
    toggleTracking: () => void toggleTracking(),
    handleSnapshot: () => void handleSnapshot(),
    handleRecord,
    handlePointerMove,
    handlePointerLeave,
  }
}

/** 中栏舞台：只画 WebGL 画布与状态角标 */
export const Live2DCanvas: React.FC<{ ctl: Live2DController }> = ({ ctl }) => {
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div
        ref={ctl.stageRef}
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 420,
          width: '100%',
          borderRadius: 10,
          overflow: 'hidden',
          background: 'radial-gradient(circle at 50% 30%, #2b3a55 0%, #141a26 70%)',
          border: '1px solid rgba(255,255,255,0.08)',
        }}
        onPointerMove={ctl.handlePointerMove}
        onPointerLeave={ctl.handlePointerLeave}
      >
        <canvas
          ref={ctl.canvasRef}
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
            cursor: ctl.tracking === 'on' ? 'default' : 'pointer',
          }}
        />
        {ctl.loading && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#cbd5e1' }}>
            正在加载皮套图层…
          </div>
        )}
        {ctl.recording && (
          <Tag color="red" style={{ position: 'absolute', top: 10, left: 10 }}>
            ● 录制中
          </Tag>
        )}
        {ctl.tracking === 'on' && (
          <Tag color="green" style={{ position: 'absolute', top: 10, right: 10 }}>
            面捕运行中
          </Tag>
        )}
      </div>
      {ctl.error && <Alert type="error" showIcon message={ctl.error} />}
      {ctl.contextLost && (
        <Alert
          type="warning"
          showIcon
          message="WebGL 上下文丢失了（标签页长时间后台或显卡重置），请刷新页面恢复预览"
        />
      )}
      {ctl.trackingError && (
        <Alert
          type="warning"
          showIcon
          message={`面捕启动失败：${ctl.trackingError}（需要摄像头权限，且页面要在 localhost 或 HTTPS 下）`}
        />
      )}
    </div>
  )
}

/** 右栏「调节」：待机 / 面捕 / 参数滑杆 / 快照录制 */
export const Live2DControls: React.FC<{ ctl: Live2DController }> = ({ ctl }) => {
  const slider = (
    label: string,
    key: keyof Live2DParams,
    min: number,
    max: number,
    step = 1,
  ) => (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 4 }}>
        <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{label}</Text>
        <Text style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
          {Number(ctl.params[key]).toFixed(step < 1 ? 2 : 0)}
        </Text>
      </div>
      <Slider
        min={min}
        max={max}
        step={step}
        value={ctl.params[key]}
        onChange={(value: number) => ctl.applyParams({ [key]: value } as Partial<Live2DParams>)}
        tooltip={{ open: false }}
        style={{ margin: '2px 0 2px' }}
      />
    </div>
  )

  return (
    <Space direction="vertical" size={10} style={{ width: '100%' }}>
      <Space wrap size={6}>
        <Tooltip title="自动眨眼、呼吸、头发微摆；鼠标在画面上移动会带动转头">
          <Space size={6}>
            <Switch size="small" checked={ctl.autoIdle} onChange={ctl.setAutoIdle} />
            <Text style={{ fontSize: 12 }}>自动待机</Text>
          </Space>
        </Tooltip>
        <Button
          size="small"
          icon={<VideoCameraOutlined />}
          type={ctl.tracking === 'on' || ctl.tracking === 'starting' ? 'primary' : 'default'}
          danger={ctl.tracking === 'on'}
          loading={ctl.tracking === 'starting'}
          onClick={ctl.toggleTracking}
        >
          {ctl.tracking === 'on' ? '关闭面捕' : '开启面捕'}
        </Button>
        <Button size="small" icon={<ReloadOutlined />} onClick={ctl.resetParams}>
          重置
        </Button>
      </Space>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', columnGap: 12 }}>
        {slider('头部左右', 'angleX', -30, 30)}
        {slider('头部上下', 'angleY', -30, 30)}
        {slider('歪头', 'angleZ', -30, 30)}
        {slider('身体倾斜', 'bodyAngleX', -10, 10)}
        {slider('左眼开合', 'eyeLOpen', 0, 1, 0.01)}
        {slider('右眼开合', 'eyeROpen', 0, 1, 0.01)}
        {slider('视线左右', 'eyeBallX', -1, 1, 0.01)}
        {slider('视线上下', 'eyeBallY', -1, 1, 0.01)}
        {slider('张嘴', 'mouthOpen', 0, 1, 0.01)}
        {slider('嘴形', 'mouthForm', -1, 1, 0.01)}
        {slider('眉毛', 'browY', -1, 1, 0.01)}
        {slider('呼吸', 'breath', 0, 1, 0.01)}
        {slider('前发摆动', 'hairFront', -1, 1, 0.01)}
        {slider('后发摆动', 'hairBack', -1, 1, 0.01)}
      </div>

      <Space wrap size={8}>
        <Button
          size="small"
          icon={<CameraOutlined />}
          onClick={ctl.handleSnapshot}
          disabled={ctl.loading || !!ctl.error}
        >
          快照 PNG
        </Button>
        <Button
          size="small"
          icon={<VideoCameraAddOutlined />}
          type={ctl.recording ? 'primary' : 'default'}
          danger={ctl.recording}
          onClick={ctl.handleRecord}
          disabled={ctl.loading || !!ctl.error}
        >
          {ctl.recording ? '停止录制' : '录制 WebM'}
        </Button>
      </Space>
      <Text type="secondary" style={{ fontSize: 12 }}>
        共 {ctl.layerCount} 层（按 z 序叠画）。面捕在浏览器本地运行（MediaPipe，模型随页面加载，不上传画面）。
      </Text>
    </Space>
  )
}
