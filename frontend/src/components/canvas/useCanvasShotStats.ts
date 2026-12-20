/* 分镜组统计：顶栏显示「N 镜 · 合计 Xs」，数值来源与卡片角标同一份 metadata.shot。
   多个组时优先看当前选中镜头卡所在的组，其次手动选过的组。
   从 pages/canvas/index.tsx 的三个 useMemo + 一个 state 原样迁出，setter 暴露给 JSX 切换组。 */
import { useMemo, useState } from 'react'
import { isCanvasNodeLocked, readCanvasShotMeta } from './canvasParts'
import { canvasNodeImageUrl } from './imageReferences'
import type { CanvasDocument, CanvasNode } from './types'

export function useCanvasShotStats(options: {
  activeDocument: CanvasDocument | undefined
  selectedNode: CanvasNode | null
}) {
  const { activeDocument, selectedNode } = options

  const shotGroups = useMemo(() => {
    const groups = new Map<string, { groupId: string; shots: Array<{ node: CanvasNode; index: number }> }>()
    ;(activeDocument?.nodes || []).forEach((node) => {
      const shot = readCanvasShotMeta(node)
      if (!shot) return
      const entry = groups.get(shot.groupId) || { groupId: shot.groupId, shots: [] }
      entry.shots.push({ node, index: shot.index })
      groups.set(shot.groupId, entry)
    })
    return Array.from(groups.values())
      .map((group) => ({ ...group, shots: group.shots.sort((a, b) => a.index - b.index) }))
      .sort((a, b) => a.groupId.localeCompare(b.groupId))
  }, [activeDocument])

  const [shotGroupId, setShotGroupId] = useState('')

  const activeShotGroup = useMemo(() => {
    if (!shotGroups.length) return null
    const selectedGroupId = selectedNode ? readCanvasShotMeta(selectedNode)?.groupId : ''
    const preferred = [selectedGroupId, shotGroupId].find(
      (candidate) => candidate && shotGroups.some((group) => group.groupId === candidate),
    )
    return shotGroups.find((group) => group.groupId === preferred) || shotGroups[shotGroups.length - 1]
  }, [shotGroups, shotGroupId, selectedNode])

  const shotStats = useMemo(() => {
    if (!activeShotGroup) return null
    let seconds = 0
    let ready = 0
    let locked = 0
    activeShotGroup.shots.forEach(({ node }) => {
      const shot = readCanvasShotMeta(node)
      if (shot?.duration) seconds += shot.duration
      if (canvasNodeImageUrl(node)) ready += 1
      if (isCanvasNodeLocked(node)) locked += 1
    })
    return {
      count: activeShotGroup.shots.length,
      seconds: Math.round(seconds * 10) / 10,
      ready,
      locked,
    }
  }, [activeShotGroup])

  return { shotGroups, shotGroupId, setShotGroupId, activeShotGroup, shotStats }
}
