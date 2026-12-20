/* 画布素材选择器：从 pages/canvas/index.tsx 原样迁出。
   5 个 state（search/type/loading/assets/pickerOpen）+ loadAssetOptions + 触发 effect
   全部收进 hook。与前面几个 hook 不同，这里的 setter 和 loader 会被搜索框/类型切换
   及 mediaImportCtx 直接调用，所以一并暴露出去；state 与逻辑本身仍逐字等价。 */
import { useEffect, useState } from 'react'
import { listAssets } from '../../api'
import type { CanvasRunMessage } from './canvasDeps'
import { AssetOption, normalizeAssets } from './canvasHelpers'

export function useCanvasAssetPicker(message: CanvasRunMessage) {
  const [assetPickerOpen, setAssetPickerOpen] = useState(false)
  const [assetSearch, setAssetSearch] = useState('')
  const [assetType, setAssetType] = useState<string>('image')
  const [assetLoading, setAssetLoading] = useState(false)
  const [assets, setAssets] = useState<AssetOption[]>([])

  const loadAssetOptions = async (nextSearch = assetSearch, nextType = assetType) => {
    setAssetLoading(true)
    try {
      const res = await listAssets({
        asset_type: nextType || undefined,
        search: nextSearch || undefined,
        page_size: 40,
      })
      setAssets(normalizeAssets(res))
    } catch (error: any) {
      setAssets([])
      message.error(error?.message || '加载素材失败')
    } finally {
      setAssetLoading(false)
    }
  }

  useEffect(() => {
    if (assetPickerOpen) loadAssetOptions()
  }, [assetPickerOpen])

  return {
    assetPickerOpen,
    setAssetPickerOpen,
    assetSearch,
    setAssetSearch,
    assetType,
    setAssetType,
    assetLoading,
    assets,
    loadAssetOptions,
  }
}
