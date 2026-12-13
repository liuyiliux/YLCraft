/* 画布导出/导入、撤销重做、版本存回：从 pages/canvas/index.tsx D3-4 拆出。
   七个函数与原实现逐字一致；history/文档 setter 通过 ctx 注入。 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { AUTO_SNAPSHOT_INTERVAL, normalizeCanvasDocument, nowIso } from './canvasHelpers'
import { undoHistory, redoHistory } from './canvasHistory'
import {
  CANVAS_AUTO_VERSION_PREFIX, dropLegacyLocalVersions, loadCanvasVersions,
  readVersionDocument, saveCanvasVersion, type CanvasVersion,
} from './canvasVersions'
import type { CanvasRunMessage } from './canvasRunNode'
import type { CanvasDocument } from './types'

export interface CanvasVersionContext {
  activeDocument: CanvasDocument | undefined
  activeDocumentRef: MutableRefObject<CanvasDocument | undefined>
  historyPast: CanvasDocument[]
  historyFuture: CanvasDocument[]
  setDocuments: Dispatch<SetStateAction<CanvasDocument[]>>
  setActiveId: (id: string) => void
  setSelectedNodeIds: (ids: string[]) => void
  setSelectedConnectionId: (id: string | null) => void
  setHistoryPast: Dispatch<SetStateAction<CanvasDocument[]>>
  setHistoryFuture: Dispatch<SetStateAction<CanvasDocument[]>>
  commitActiveDocument: (doc: CanvasDocument) => void
  fileInputRef: MutableRefObject<HTMLInputElement | null>
  setVersionOpen: (open: boolean) => void
  autoSnapshotAtRef: MutableRefObject<number>
  message: CanvasRunMessage
}

export async function exportJsonOp(ctx: CanvasVersionContext) {
  const { activeDocument, activeDocumentRef, historyPast, historyFuture, setDocuments, setActiveId, setSelectedNodeIds, setSelectedConnectionId, setHistoryPast, setHistoryFuture, commitActiveDocument, fileInputRef, setVersionOpen, autoSnapshotAtRef, message } = ctx
    if (!activeDocument) return
    await navigator.clipboard.writeText(JSON.stringify(activeDocument, null, 2))
    message.success('画布 JSON 已复制')
}

export async function importJsonOp(ctx: CanvasVersionContext, file: File) {
  const { activeDocument, activeDocumentRef, historyPast, historyFuture, setDocuments, setActiveId, setSelectedNodeIds, setSelectedConnectionId, setHistoryPast, setHistoryFuture, commitActiveDocument, fileInputRef, setVersionOpen, autoSnapshotAtRef, message } = ctx
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      const doc = normalizeCanvasDocument(parsed)
      if (!doc) {
        message.error('不是有效的画布 JSON')
        return
      }
      const nextDoc = { ...doc, id: `canvas-${Date.now()}` }
      setDocuments((prev) => [...prev, nextDoc])
      setActiveId(nextDoc.id)
      setSelectedNodeIds([])
      setHistoryPast([])
      setHistoryFuture([])
      message.success('画布 JSON 已导入')
    } catch {
      message.error('导入失败，请检查 JSON 文件')
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
}

export async function undoOp(ctx: CanvasVersionContext) {
  const { activeDocument, activeDocumentRef, historyPast, historyFuture, setDocuments, setActiveId, setSelectedNodeIds, setSelectedConnectionId, setHistoryPast, setHistoryFuture, commitActiveDocument, fileInputRef, setVersionOpen, autoSnapshotAtRef, message } = ctx
    if (!activeDocument) return
    const result = undoHistory(activeDocument, historyPast, historyFuture, nowIso())
    if (!result) return
    setHistoryPast(result.past)
    setHistoryFuture(result.future)
    setDocuments((prev) => prev.map((doc) => (doc.id === activeDocument.id ? result.current : doc)))
}

export async function redoOp(ctx: CanvasVersionContext) {
  const { activeDocument, activeDocumentRef, historyPast, historyFuture, setDocuments, setActiveId, setSelectedNodeIds, setSelectedConnectionId, setHistoryPast, setHistoryFuture, commitActiveDocument, fileInputRef, setVersionOpen, autoSnapshotAtRef, message } = ctx
    if (!activeDocument) return
    const result = redoHistory(activeDocument, historyPast, historyFuture, nowIso())
    if (!result) return
    setHistoryPast(result.past)
    setHistoryFuture(result.future)
    setDocuments((prev) => prev.map((doc) => (doc.id === activeDocument.id ? result.current : doc)))
}

export async function openCanvasVersionsOp(ctx: CanvasVersionContext) {
  const { activeDocument, activeDocumentRef, historyPast, historyFuture, setDocuments, setActiveId, setSelectedNodeIds, setSelectedConnectionId, setHistoryPast, setHistoryFuture, commitActiveDocument, fileInputRef, setVersionOpen, autoSnapshotAtRef, message } = ctx
    dropLegacyLocalVersions()
    const document = activeDocumentRef.current
    if (document) {
      const existing = await loadCanvasVersions(document.id)
      if (!existing.length) {
        try {
          await saveCanvasVersion(document.id, document, '打开面板时的基线')
        } catch (error) {
          message.error(`留存基线失败：${error instanceof Error ? error.message : '浏览器存储不可用'}`)
        }
      }
    }
    setVersionOpen(true)
}

export async function restoreCanvasVersionOp(ctx: CanvasVersionContext, version: CanvasVersion) {
  const { activeDocument, activeDocumentRef, historyPast, historyFuture, setDocuments, setActiveId, setSelectedNodeIds, setSelectedConnectionId, setHistoryPast, setHistoryFuture, commitActiveDocument, fileInputRef, setVersionOpen, autoSnapshotAtRef, message } = ctx
    const document = activeDocumentRef.current
    if (!document) return
    void saveCanvasVersion(document.id, document, '回退前自动备份').catch(() => {
      /* 备份失败不阻断回退，但界面已提示 Ctrl+Z 可撤销 */
    })
    const restored = readVersionDocument(version)
    commitActiveDocument({
      ...document,
      title: restored.title || document.title,
      nodes: Array.isArray(restored.nodes) ? restored.nodes : document.nodes,
      connections: Array.isArray(restored.connections) ? restored.connections : document.connections,
      viewport: restored.viewport || document.viewport,
    })
    setSelectedNodeIds([])
    setSelectedConnectionId(null)
    setVersionOpen(false)
    message.success(`已回到「${version.label}」，Ctrl+Z 可撤销`)
}

export async function autoSnapshotCanvasOp(ctx: CanvasVersionContext, reason: string) {
  const { activeDocument, activeDocumentRef, historyPast, historyFuture, setDocuments, setActiveId, setSelectedNodeIds, setSelectedConnectionId, setHistoryPast, setHistoryFuture, commitActiveDocument, fileInputRef, setVersionOpen, autoSnapshotAtRef, message } = ctx
    const document = activeDocumentRef.current
    if (!document) return
    const now = Date.now()
    if (now - autoSnapshotAtRef.current < AUTO_SNAPSHOT_INTERVAL) return
    autoSnapshotAtRef.current = now
    void saveCanvasVersion(document.id, document, `${CANVAS_AUTO_VERSION_PREFIX} · ${reason}`).catch((error) => {
      console.warn('[canvas] 自动存版失败', error)
    })
}

