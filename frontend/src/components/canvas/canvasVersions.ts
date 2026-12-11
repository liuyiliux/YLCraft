/*
 * 画布版本记录（任务 27）：存版 / 回到这版 / 删，上限 12 版。
 *
 * 存储用 IndexedDB（不是 localStorage）——2026-12-06 实测踩过：
 * 一张画布的完整快照就是 5 MB 级别（节点 metadata 里存着 base64 图，
 * node-image-transform 一个节点就 3.5 MB），localStorage 5MB 配额一写就
 * QuotaExceededError，界面显示"存了"、刷新全没。IndexedDB 配额是磁盘级的，
 * 12 版 × 5 MB 也放得下。
 *
 * 没有走后端 `canvas_documents`：版本是高频整体快照，塞进文档表会让每次 autosave
 * 都变重；先做本机可用的最小闭环，跨设备同步留到后端加 versions 表时再迁。
 *
 * 存进去的 document 会先 JSON 深拷贝一份：调用方后续改画布不能污染历史版本。
 */
import type { CanvasDocument } from './types'

export type CanvasVersion = {
  id: string
  /** ISO 时间 */
  at: string
  label: string
  nodeCount: number
  connectionCount: number
  document: CanvasDocument
}

type CanvasVersionRecord = CanvasVersion & { docId: string }

export const CANVAS_VERSION_LIMIT = 12
/** 自动存版的标签前缀：超限淘汰时优先丢这些，手动存的版本尽量留住 */
export const CANVAS_AUTO_VERSION_PREFIX = '自动'

const DB_NAME = 'ylcraft-canvas-versions'
const DB_VERSION = 1
const STORE = 'versions'
const LEGACY_PREFIX = 'ylcraft.canvas.versions.v1.'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持 IndexedDB'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' })
        store.createIndex('docId', 'docId', { unique: false })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('IndexedDB 打开失败'))
  })
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('IndexedDB 操作失败'))
  })
}

function trimOldReleases(docId: string): Promise<CanvasVersion[]> {
  return openDb().then(async (db) => {
    const transaction = db.transaction(STORE, 'readwrite')
    const store = transaction.objectStore(STORE)
    const all = (await requestToPromise(store.index('docId').getAll(docId))) as CanvasVersionRecord[]
    const sorted = all.sort((a, b) => String(b.at).localeCompare(String(a.at)))
    /* 超限淘汰：先按「最旧」开始丢自动版本，手动存的版本留到最后。
       否则跑几轮整组重跑，自动版本就把用户手动留的基线挤出去了。 */
    const oldestFirst = [...sorted].reverse()
    const autoFirst = [
      ...oldestFirst.filter((record) => record.label.startsWith(CANVAS_AUTO_VERSION_PREFIX)),
      ...oldestFirst.filter((record) => !record.label.startsWith(CANVAS_AUTO_VERSION_PREFIX)),
    ]
    const evicted: CanvasVersionRecord[] = []
    for (const record of autoFirst) {
      if (sorted.length - evicted.length <= CANVAS_VERSION_LIMIT) break
      evicted.push(record)
      store.delete(record.id)
    }
    const evictedIds = new Set(evicted.map((record) => record.id))
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error || new Error('IndexedDB 事务失败'))
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB 事务中止'))
    })
    db.close()
    return sorted
      .filter((record) => !evictedIds.has(record.id))
      .slice(0, CANVAS_VERSION_LIMIT)
      .map(({ docId: _docId, ...rest }) => rest)
  })
}

export async function loadCanvasVersions(docId: string): Promise<CanvasVersion[]> {
  if (!docId) return []
  try {
    const db = await openDb()
    const transaction = db.transaction(STORE, 'readonly')
    const records = (await requestToPromise(
      transaction.objectStore(STORE).index('docId').getAll(docId),
    )) as CanvasVersionRecord[]
    db.close()
    return records
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, CANVAS_VERSION_LIMIT)
      .map(({ docId: _docId, ...rest }) => rest)
  } catch (error) {
    console.warn('[canvasVersions] 读取版本失败', docId, error)
    return []
  }
}

export function formatVersionLabel(at: string) {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return at
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export async function saveCanvasVersion(
  docId: string,
  document: CanvasDocument,
  label?: string,
): Promise<CanvasVersion[]> {
  if (!docId) return []
  const at = new Date().toISOString()
  try {
    const snapshot = clone(document)
    const record: CanvasVersionRecord = {
      id: `ver-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      docId,
      at,
      label: String(label || '').trim() || formatVersionLabel(at),
      nodeCount: Array.isArray(snapshot.nodes) ? snapshot.nodes.length : 0,
      connectionCount: Array.isArray(snapshot.connections) ? snapshot.connections.length : 0,
      document: snapshot,
    }
    const db = await openDb()
    const transaction = db.transaction(STORE, 'readwrite')
    await requestToPromise(transaction.objectStore(STORE).put(record))
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error || new Error('IndexedDB 事务失败'))
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB 事务中止'))
    })
    db.close()
    return await trimOldReleases(docId)
  } catch (error) {
    console.warn('[canvasVersions] 保存版本失败', docId, error)
    throw error instanceof Error ? error : new Error('保存版本失败')
  }
}

export async function deleteCanvasVersion(docId: string, versionId: string): Promise<CanvasVersion[]> {
  if (!docId) return []
  try {
    const db = await openDb()
    const transaction = db.transaction(STORE, 'readwrite')
    await requestToPromise(transaction.objectStore(STORE).delete(versionId))
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error || new Error('IndexedDB 事务失败'))
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB 事务中止'))
    })
    db.close()
  } catch (error) {
    console.warn('[canvasVersions] 删除版本失败', docId, versionId, error)
  }
  return loadCanvasVersions(docId)
}

export function readVersionDocument(version: CanvasVersion): CanvasDocument {
  return clone(version.document)
}

/**
 * 清掉 localStorage 时代留下的旧键（那是配额写爆的半成品，留着也没用）。
 * 只在第一次打开版本面板时顺手做一次，失败不管。
 */
export function dropLegacyLocalVersions() {
  if (typeof window === 'undefined') return
  try {
    Object.keys(window.localStorage)
      .filter((key) => key.startsWith(LEGACY_PREFIX))
      .forEach((key) => window.localStorage.removeItem(key))
  } catch {
    /* 隐私模式：忽略 */
  }
}
