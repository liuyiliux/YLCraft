/*
 * 放大弹窗 —— 移植参考项目 canvas-oss 的 `canvas-node-upscale-dialog.tsx`。
 * 目标长边 1K / 2K / 4K（上限 4096）+ 三种插值算法，纯前端重采样，**不是 AI 超分**
 * （参考项目里「超分」是另一个默认隐藏、标了未实现的按钮，别混）。
 * 确认后由调用方决定落点（本体口径：右侧新建图片节点 + 连线，原图不动）。
 */
import { useEffect, useMemo, useState } from 'react'
import { Button, Modal, Segmented } from 'antd'
import { ExpandOutlined } from '@ant-design/icons'
import {
  MAX_UPSCALE_LONG_EDGE,
  readImageMeta,
  resolveUpscaleSize,
  useDialogKeyGuard,
  type CanvasImageUpscaleAlgorithm,
  type CanvasImageUpscaleParams,
} from './canvasImageEdit'

export type { CanvasImageUpscaleParams }

const algorithms: CanvasImageUpscaleAlgorithm[] = ['high', 'bilinear', 'nearest']

const algorithmMeta: Record<CanvasImageUpscaleAlgorithm, { label: string; description: string }> = {
  high: { label: '高清插值', description: '适合照片和细节图' },
  bilinear: { label: '双线性', description: '平滑、速度快' },
  nearest: { label: '最近邻', description: '适合像素风格' },
}

const targetOptions = [
  { label: '1K', value: 1024 },
  { label: '2K', value: 2048 },
  { label: '4K', value: MAX_UPSCALE_LONG_EDGE },
]

const defaultParams: CanvasImageUpscaleParams = {
  targetLongEdge: 2048,
  algorithm: 'high',
}

export default function CanvasNodeUpscaleDialog({
  dataUrl,
  open,
  onClose,
  onConfirm,
}: {
  dataUrl: string
  open: boolean
  onClose: () => void
  onConfirm: (params: CanvasImageUpscaleParams) => void
}) {
  const [params, setParams] = useState<CanvasImageUpscaleParams>(defaultParams)
  const [image, setImage] = useState<{ width: number; height: number } | null>(null)
  const sourceLongEdge = image ? Math.max(image.width, image.height) : 0
  const outputSize = useMemo(
    () => (image ? resolveUpscaleSize(image.width, image.height, params.targetLongEdge) : null),
    [image, params.targetLongEdge],
  )
  const canUpscale = Boolean(image && sourceLongEdge < params.targetLongEdge && params.targetLongEdge <= MAX_UPSCALE_LONG_EDGE)
  const reachedMax = Boolean(image && sourceLongEdge >= MAX_UPSCALE_LONG_EDGE)

  useDialogKeyGuard(open)

  useEffect(() => {
    if (!open) return
    setParams(defaultParams)
    setImage(null)
  }, [dataUrl, open])

  useEffect(() => {
    if (!open) return
    void readImageMeta(dataUrl).then(setImage).catch(() => setImage(null))
  }, [dataUrl, open])

  /* 图读出来之后，把目标定到「比原图大的最小档」，避免默认 2K 对小图无意义 */
  useEffect(() => {
    if (!image) return
    const nextTarget = targetOptions.find((option) => sourceLongEdge < option.value)?.value || MAX_UPSCALE_LONG_EDGE
    setParams((current) => ({ ...current, targetLongEdge: nextTarget }))
  }, [image, sourceLongEdge])

  return (
    <Modal
      title="图片放大"
      open={open && Boolean(dataUrl)}
      onCancel={onClose}
      footer={null}
      width={820}
      centered
      destroyOnHidden
      transitionName=""
      maskTransitionName=""
    >
      <div style={{ display: 'grid', gap: 16 }} data-canvas-no-zoom>
        <div style={{ fontSize: 12, opacity: 0.6 }}>本地插值放大，不调用模型；想要 AI 超分请另走生图节点。</div>

        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(260px, 1fr) 340px' }}>
          <div style={{ border: '1px solid rgba(245,245,244,.14)', borderRadius: 12, padding: 12 }}>
            <div style={{ display: 'grid', placeItems: 'center', minHeight: 280, borderRadius: 8, background: 'rgba(255,255,255,.04)' }}>
              <img src={dataUrl} alt="" draggable={false} style={{ maxHeight: 320, maxWidth: '100%', borderRadius: 8, objectFit: 'contain' }} />
            </div>
            <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
              <span style={{ opacity: 0.6 }}>源图</span>
              <span style={{ fontWeight: 600 }}>{image ? `${image.width} x ${image.height} px` : '读取中'}</span>
            </div>
          </div>

          <div style={{ display: 'grid', gap: 18, alignContent: 'start' }}>
            <div style={{ display: 'grid', gap: 8 }}>
              <div style={{ fontSize: 13, opacity: 0.75 }}>目标像素</div>
              <Segmented
                block
                value={params.targetLongEdge}
                options={targetOptions.map((option) => ({
                  label: `${option.label} · ${option.value}px`,
                  value: option.value,
                  disabled: Boolean(image && sourceLongEdge >= option.value),
                }))}
                onChange={(value) => setParams((current) => ({ ...current, targetLongEdge: Number(value) }))}
              />
              {image && !canUpscale ? (
                <div style={{ fontSize: 12, fontWeight: 500, color: '#ef4444' }}>
                  {reachedMax ? '图片已达到 4K，无需放大' : '图片已达到当前目标像素，无需放大'}
                </div>
              ) : null}
            </div>

            <div style={{ display: 'grid', gap: 8 }}>
              <div style={{ fontSize: 13, opacity: 0.75 }}>放大算法</div>
              <Segmented
                block
                value={params.algorithm}
                options={algorithms.map((algorithm) => ({
                  value: algorithm,
                  label: (
                    <span style={{ display: 'flex', minHeight: 44, flexDirection: 'column', justifyContent: 'center', textAlign: 'left', lineHeight: 1.45 }}>
                      <span style={{ fontWeight: 500 }}>{algorithmMeta[algorithm].label}</span>
                      <span style={{ fontSize: 12, opacity: 0.55 }}>{algorithmMeta[algorithm].description}</span>
                    </span>
                  ),
                }))}
                onChange={(value) => setParams((current) => ({ ...current, algorithm: value as CanvasImageUpscaleAlgorithm }))}
              />
            </div>

            <div style={{ border: '1px solid rgba(245,245,244,.14)', borderRadius: 12, padding: '10px 14px', fontSize: 13 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.6 }}>输出尺寸</span>
                <span style={{ fontWeight: 600 }}>{outputSize ? `${outputSize.width} x ${outputSize.height} px` : '未知'}</span>
              </div>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button type="primary" size="large" icon={<ExpandOutlined />} disabled={!canUpscale} onClick={() => onConfirm(params)}>
            生成放大图
          </Button>
        </div>
      </div>
    </Modal>
  )
}
