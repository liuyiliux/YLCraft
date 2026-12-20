/* 画布远端选项加载：从 pages/canvas/index.tsx 原样迁出。
   5 个 state 外部只读、setter 只在加载 effect 内闭环，收进 hook 后
   主文件只保留一次解构。两块 effect 的逻辑与依赖数组均与原文件逐字等价。 */
import { useEffect, useState } from 'react'
import {
  getCrawlerPlatforms,
  getImageBackends,
  getVideoBackends,
  listConnectors,
  listPlatformConnections,
} from '../../api'
import {
  ConnectorOption,
  PlatformOption,
  normalizeConnectors,
  normalizeImageBackends,
  normalizePlatforms,
  normalizeVideoBackends,
} from './canvasHelpers'

export function useCanvasRemoteOptions() {
  const [llmConnectors, setLlmConnectors] = useState<ConnectorOption[]>([])
  const [imageConnectors, setImageConnectors] = useState<ConnectorOption[]>([])
  const [videoConnectors, setVideoConnectors] = useState<ConnectorOption[]>([])
  const [platforms, setPlatforms] = useState<PlatformOption[]>([])
  // 平台连接（供 platform_search 节点带登录态搜索用）
  //
  // ⚠️ 之前画布没有连接态，platform_search 不传 conn_id，
  //    抖音会退化成游客态（status_code=2483）→ 结果恒为 0。
  const [platformConns, setPlatformConns] = useState<any[]>([])

  useEffect(() => {
    listPlatformConnections()
      .then((res: any) => {
        // 接口返回 {success, connections:[...]}（不是 data）
        setPlatformConns(
          (res?.connections || []).filter((c: any) => c.status === 'active'),
        )
      })
      .catch(() => setPlatformConns([]))
  }, [])

  useEffect(() => {
    const loadOptions = async () => {
      try {
        const [llmRes, imageRes, videoRes, platformRes] = await Promise.all([
          listConnectors({ provider_type: 'llm', active_only: true }),
          getImageBackends(),
          getVideoBackends(),
          getCrawlerPlatforms(),
        ])
        setLlmConnectors(normalizeConnectors(llmRes))
        setImageConnectors(normalizeImageBackends(imageRes))
        setVideoConnectors(normalizeVideoBackends(videoRes))
        setPlatforms(normalizePlatforms(platformRes))
      } catch {
        setLlmConnectors([])
        setImageConnectors([])
        setVideoConnectors([])
        setPlatforms([])
      }
    }
    loadOptions()
  }, [])

  return { llmConnectors, imageConnectors, videoConnectors, platforms, platformConns }
}
