/* 画布紧凑模式：窗口宽度 < 1180 时检查器收窄为图标条。
   从 pages/canvas/index.tsx 的 state + resize effect 原样迁出，外部只读 canvasCompact。 */
import { useEffect, useState } from 'react'

export function useCanvasCompactMode() {
  const [canvasCompact, setCanvasCompact] = useState(() => typeof window !== 'undefined' && window.innerWidth < 1180)

  useEffect(() => {
    const syncCompactMode = () => setCanvasCompact(window.innerWidth < 1180)
    syncCompactMode()
    window.addEventListener('resize', syncCompactMode)
    return () => window.removeEventListener('resize', syncCompactMode)
  }, [])

  return canvasCompact
}
