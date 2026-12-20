/* 画布远端加载与自动保存：从 pages/canvas/index.tsx 的相关 useEffect 原样迁出。
   本地文档每次变化同步写 localStorage（保命）；后端同步防抖 650ms，失败只提示一次；
   远端加载失败保留 localStorage 文档。state 与定时器 ref 都收在 hook 内。 */
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { createCanvasDocument, listCanvasDocuments, saveCanvasDocument } from '../../api'
import { normalizeCanvasDocumentsResponse, saveDocuments } from './canvasHelpers'
import type { CanvasRunMessage } from './canvasDeps'
import type { CanvasDocument } from './types'

export function useCanvasDocumentSync(options: {
  documents: CanvasDocument[]
  setDocuments: Dispatch<SetStateAction<CanvasDocument[]>>
  setActiveId: (id: string) => void
  setSelectedNodeIds: (ids: string[]) => void
  message: CanvasRunMessage
}) {
  const { documents, setDocuments, setActiveId, setSelectedNodeIds, message } = options
  const [remoteLoaded, setRemoteLoaded] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const saveTimerRef = useRef<number | null>(null)
  const saveErrorShownRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    const loadRemoteDocuments = async () => {
      try {
        const res = await listCanvasDocuments()
        const remoteDocs = normalizeCanvasDocumentsResponse(res)
        if (cancelled) return
        if (remoteDocs.length) {
          setDocuments(remoteDocs)
          setActiveId(remoteDocs[0]?.id || '')
          setSelectedNodeIds([])
        } else {
          await Promise.all(documents.map((doc) => createCanvasDocument(doc).catch(() => null)))
        }
      } catch {
        // Keep localStorage documents when the backend is unavailable or not migrated yet.
      } finally {
        if (!cancelled) setRemoteLoaded(true)
      }
    }
    loadRemoteDocuments()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!remoteLoaded) return
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(async () => {
      setSyncing(true)
      try {
        await Promise.all(documents.map((doc) => saveCanvasDocument(doc.id, doc)))
        saveErrorShownRef.current = false
      } catch {
        if (!saveErrorShownRef.current) {
          message.warning('画布已保存到本地，后端同步失败')
          saveErrorShownRef.current = true
        }
      } finally {
        setSyncing(false)
      }
    }, 650)
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    }
  }, [documents, remoteLoaded])

  useEffect(() => {
    saveDocuments(documents)
  }, [documents])

  return { remoteLoaded, syncing }
}
