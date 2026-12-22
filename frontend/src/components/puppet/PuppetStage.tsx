/**
 * YLCraft — 木偶动图预览舞台（WebGL2 分层叠画）
 *
 * 底层静态干净底图 + 各 RGBA 透明零件独立变形叠画；
 * 对位校准时可在预览上叠 45% 原图当参考线。
 * 自己持有渲染器实例，通过 ref 暴露 captureFrames 给页面导出用。
 */
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Button, Space, Typography } from 'antd'
import { PauseCircleOutlined, PlayCircleOutlined, ReloadOutlined } from '@ant-design/icons'
import { PuppetWarpRenderer, WEBGL_CONTEXT_LOST_MESSAGE } from '../../utils/puppetWarp'
import type { PuppetCalibration, PuppetMotion } from '../../api/puppetMotion'

const { Text } = Typography

export interface PuppetStageHandle {
  captureFrames: (fps: number, duration?: number) => Promise<Blob[]>
  play: () => void
  pause: () => void
}

interface PuppetStageProps {
  /** 静态底图：AI 补全的干净底图（没有可动部位） */
  sourceUrl: string
  /** 原图：对位校准时按 45% 透明度叠在预览上当参考线 */
  originalUrl?: string
  /** 各 RGBA 透明零件 */
  layers: { layer_id: string; partUrl: string }[]
  motion: PuppetMotion
  calibration?: PuppetCalibration
  /** 对位校准模式：叠半透明原图 */
  overlayOriginal?: boolean
}

export const PuppetStage = forwardRef<PuppetStageHandle, PuppetStageProps>(
  ({ sourceUrl, originalUrl, layers, motion, calibration, overlayOriginal = false }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const rendererRef = useRef<PuppetWarpRenderer | null>(null)
    const [ready, setReady] = useState(false)
    const [error, setError] = useState('')
    const [playing, setPlaying] = useState(true)
    // 重建次数：每次重建都用全新 canvas + 新 WebGL 上下文（旧上下文丢失/复用会编译失败）
    const [attempt, setAttempt] = useState(0)
    const motionRef = useRef(motion)
    motionRef.current = motion
    const calibrationRef = useRef<PuppetCalibration | undefined>(calibration)
    calibrationRef.current = calibration

    // 只有底图或零件列表变了才重建渲染器；调参数只走 setMotion / setCalibration
    const layersKey = useMemo(
      () => layers.map((l) => `${l.layer_id}:${l.partUrl}`).join('|'),
      [layers],
    )
    const canvasKey = `${sourceUrl}|${layersKey}|${attempt}`

    useEffect(() => {
      let cancelled = false
      const canvas = canvasRef.current
      if (!canvas || !sourceUrl) return
      setReady(false)
      setError('')
      rendererRef.current?.dispose()
      rendererRef.current = null

      const onLost = (event: Event) => {
        event.preventDefault()
        if (cancelled) return
        rendererRef.current?.pause()
        setPlaying(false)
        setReady(false)
        setError(WEBGL_CONTEXT_LOST_MESSAGE)
      }
      canvas.addEventListener('webglcontextlost', onLost)

      PuppetWarpRenderer.create(
        canvas,
        sourceUrl,
        layers,
        motionRef.current,
        calibrationRef.current,
      )
        .then((renderer) => {
          if (cancelled) {
            renderer.dispose()
            return
          }
          rendererRef.current = renderer
          renderer.play()
          setPlaying(true)
          setReady(true)
        })
        .catch((err: any) => {
          if (cancelled) return
          setError(err?.message || '预览初始化失败')
        })

      return () => {
        cancelled = true
        canvas.removeEventListener('webglcontextlost', onLost)
        rendererRef.current?.dispose()
        rendererRef.current = null
        // canvas 被换掉或组件卸载时，主动放掉旧 WebGL 上下文，避免占用额度
        queueMicrotask(() => {
          if (canvas.isConnected) return
          try {
            const stale = canvas.getContext('webgl2')
            stale?.getExtension('WEBGL_lose_context')?.loseContext()
          } catch {
            // 忽略释放失败
          }
        })
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sourceUrl, layersKey, attempt])

    useEffect(() => {
      rendererRef.current?.setMotion(motion)
    }, [motion])

    useEffect(() => {
      rendererRef.current?.setCalibration(calibration)
    }, [calibration])

    useImperativeHandle(ref, () => ({
      captureFrames: async (fps: number, duration?: number) => {
        const renderer = rendererRef.current
        if (!renderer) throw new Error('预览尚未就绪，请稍候再导出')
        return renderer.captureFrames(fps, duration)
      },
      play: () => {
        rendererRef.current?.play()
        setPlaying(true)
      },
      pause: () => {
        rendererRef.current?.pause()
        setPlaying(false)
      },
    }))

    const togglePlay = () => {
      const renderer = rendererRef.current
      if (!renderer) return
      if (renderer.isPlaying()) {
        renderer.pause()
        setPlaying(false)
      } else {
        renderer.play()
        setPlaying(true)
      }
    }

    const restart = () => {
      const renderer = rendererRef.current
      if (!renderer) return
      renderer.renderAt(0)
    }

    const reloadPreview = () => {
      setAttempt((n) => n + 1)
    }

    return (
      <div>
        <div
          style={{
            position: 'relative',
            borderRadius: 10,
            overflow: 'hidden',
            background: '#0b0b0e',
            minHeight: 220,
            lineHeight: 0,
          }}
        >
          <canvas
            key={canvasKey}
            ref={canvasRef}
            style={{ width: '100%', height: 'auto', display: 'block' }}
          />
          {overlayOriginal && originalUrl && (
            <img
              src={originalUrl}
              alt="原图参考线"
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'fill',
                opacity: 0.45,
                pointerEvents: 'none',
              }}
            />
          )}
          {!ready && !error && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#bbb',
                fontSize: 13,
                lineHeight: 1.5,
              }}
            >
              正在加载预览…
            </div>
          )}
          {error && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                color: '#ff7875',
                fontSize: 13,
                lineHeight: 1.5,
                padding: 16,
                textAlign: 'center',
              }}
            >
              <div>{error}</div>
              <Button size="small" onClick={reloadPreview}>
                重新加载预览
              </Button>
            </div>
          )}
        </div>
        <Space style={{ marginTop: 10 }} size={8}>
          <Button
            size="small"
            icon={playing ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
            onClick={togglePlay}
            disabled={!ready}
          >
            {playing ? '暂停' : '播放'}
          </Button>
          <Button size="small" icon={<ReloadOutlined />} onClick={restart} disabled={!ready}>
            回到开头
          </Button>
          <Text type="secondary" style={{ fontSize: 12 }}>
            循环时长 {Number(motion.duration || 2).toFixed(1)}s · 透明零件 {layers.length} 层
          </Text>
        </Space>
      </div>
    )
  },
)

PuppetStage.displayName = 'PuppetStage'

export default PuppetStage
