/*
 * 多角度弹窗 —— 移植参考项目 canvas-oss 的 `canvas-node-angle-dialog.tsx`。
 * 左侧只做 CSS 透视预览（方向示意，不是生成结果），右侧三个滑块 + 广角开关。
 * 确认后由调用方决定落点；本体口径（2026-12-05 用户拍板）：**只建结果节点，不自动跑生成**
 * ——提示词写进节点、原图进参考内容，用户看过再点运行，避免白花钱。
 */
import { useEffect, useState } from 'react'
import { Button, Modal, Segmented, Slider } from 'antd'
import { CameraOutlined, ReloadOutlined } from '@ant-design/icons'
import { buildAngleLabel, useDialogKeyGuard, type CanvasImageAngleParams } from './canvasImageEdit'

export type { CanvasImageAngleParams }

const defaultParams: CanvasImageAngleParams = {
  horizontalAngle: 0,
  pitchAngle: 9,
  cameraDistance: 4.8,
  wideAngle: false,
}

export default function CanvasNodeAngleDialog({
  dataUrl,
  open,
  onClose,
  onConfirm,
}: {
  dataUrl: string
  open: boolean
  onClose: () => void
  onConfirm: (params: CanvasImageAngleParams) => void
}) {
  const [params, setParams] = useState<CanvasImageAngleParams>(defaultParams)

  useDialogKeyGuard(open)

  useEffect(() => {
    if (open) setParams(defaultParams)
  }, [dataUrl, open])

  const update = <Key extends keyof CanvasImageAngleParams>(key: Key, value: CanvasImageAngleParams[Key]) =>
    setParams((current) => ({ ...current, [key]: value }))

  return (
    <Modal
      title="AI 多角度"
      open={open && Boolean(dataUrl)}
      onCancel={onClose}
      footer={null}
      width={860}
      centered
      destroyOnHidden
      transitionName=""
      maskTransitionName=""
    >
      <div style={{ display: 'grid', gap: 16 }} data-canvas-no-zoom>
        <div style={{ fontSize: 13, opacity: 0.7 }}>左侧只预览方向，结果会基于原图重新生成。</div>

        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(260px, 1fr) 340px' }}>
          <div style={{ display: 'flex', minHeight: 300, flexDirection: 'column', justifyContent: 'space-between', border: '1px solid rgba(245,245,244,.14)', borderRadius: 12, padding: 12 }}>
            <div style={{ display: 'grid', flex: 1, placeItems: 'center' }}>
              <div style={{ position: 'relative' }}>
                <img
                  src={dataUrl}
                  alt=""
                  draggable={false}
                  style={{ width: 192, height: 192, borderRadius: 16, objectFit: 'cover', boxShadow: '0 25px 50px -12px rgba(0,0,0,.55)', transform: previewTransform(params), transition: 'transform .12s ease-out' }}
                />
                <div style={{ position: 'absolute', left: '50%', bottom: -24, width: 96, height: 40, transform: 'translateX(-50%)', borderRadius: '50%', border: '1px solid rgba(245,245,244,.14)', background: 'rgba(0,0,0,.2)' }} />
              </div>
            </div>
            <Button style={{ width: 'fit-content' }} icon={<ReloadOutlined />} onClick={() => setParams(defaultParams)}>重置</Button>
          </div>

          <div style={{ display: 'grid', gap: 18, alignContent: 'start' }}>
            <AngleSlider label="左右角度" value={params.horizontalAngle} min={-60} max={60} step={1} suffix="°" onChange={(value) => update('horizontalAngle', value)} />
            <AngleSlider label="俯仰角度" value={params.pitchAngle} min={-45} max={45} step={1} suffix="°" onChange={(value) => update('pitchAngle', value)} />
            <AngleSlider label="镜头距离" value={params.cameraDistance} min={1} max={10} step={0.1} onChange={(value) => update('cameraDistance', value)} />
            <div style={{ display: 'grid', gridTemplateColumns: '72px 1fr 64px', alignItems: 'center', gap: 12 }}>
              <span style={{ fontSize: 13, opacity: 0.75 }}>广角镜头</span>
              <Segmented
                style={{ width: 'fit-content' }}
                value={params.wideAngle ? 'wide' : 'standard'}
                options={[
                  { label: '标准', value: 'standard' },
                  { label: '广角', value: 'wide' },
                ]}
                onChange={(value) => update('wideAngle', value === 'wide')}
              />
              <span />
            </div>
            <div style={{ border: '1px solid rgba(245,245,244,.14)', borderRadius: 12, padding: '10px 14px', fontSize: 12, lineHeight: 1.7, opacity: 0.75 }}>
              <div style={{ fontWeight: 600, opacity: 0.9 }}>{buildAngleLabel(params)}</div>
              <div>确认后只在画布上建节点，不会立刻调用模型；看一眼提示词，点节点的运行才真的生成。</div>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button type="primary" size="large" icon={<CameraOutlined />} onClick={() => onConfirm(params)}>
            创建结果节点
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function AngleSlider({
  label,
  value,
  min,
  max,
  step,
  suffix = '',
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  suffix?: string
  onChange: (value: number) => void
}) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '72px 1fr 64px', alignItems: 'center', gap: 12 }}>
      <span style={{ fontSize: 13, opacity: 0.75 }}>{label}</span>
      <Slider min={min} max={max} step={step} value={value} onChange={onChange} />
      <span style={{ textAlign: 'right', fontWeight: 600, whiteSpace: 'nowrap', fontSize: 13 }}>
        {Number.isInteger(value) ? value : value.toFixed(1)}
        {suffix}
      </span>
    </div>
  )
}

function previewTransform(params: CanvasImageAngleParams) {
  const scale = 1.08 - params.cameraDistance * 0.035 + (params.wideAngle ? -0.08 : 0)
  return `perspective(520px) rotateY(${params.horizontalAngle * -0.45}deg) rotateX(${params.pitchAngle * 0.35}deg) scale(${Math.max(0.72, Math.min(1.08, scale))})`
}
