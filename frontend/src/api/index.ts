/**
 * YLCraft — API Client
 */

const BASE = '/api/v1'

async function request(path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  if (!headers.has('Accept')) headers.set('Accept', 'application/json')
  if (!(init?.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const r = await fetch(`${BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  })
  const ct = r.headers.get('content-type') || ''
  const data = ct.includes('application/json') ? await r.json() : await r.text()

  if (!r.ok) {
    const detail =
      data && typeof data === 'object'
        ? ((data as any).detail ?? (data as any).message)
        : data
    const url = `${BASE}${path}`
    const message =
      typeof detail === 'string' && detail
        ? detail
        : `HTTP ${r.status} ${r.statusText}`.trim()
    const error = new Error(message)
    ;(error as any).status = r.status
    ;(error as any).data = data
    ;(error as any).url = url
    // 404 单独强调：多半是**后端没重启**，新加的端点还没加载。
    // 只回一句 "Not Found" 用户无从判断是路径写错还是服务没更新，
    // 曾经为此排查了很久——把实际请求地址一并带上，便于直接核对。
    if (r.status === 404) {
      console.error(`[api] 404 ${url} — 若该端点刚新增，请重启后端服务使其加载`)
      ;(error as any).message = `${message}（${url}；若接口为新加，请重启后端）`
    }
    // 后端 5xx 走统一信封 {code,message,hint}（无 detail，内部异常原文不外泄）。
    // 这里在**前端适配层**补一个 detail 镜像：既保持后端响应契约干净，
    // 又让全站 60+ 处 `e.response.data.detail` 读取零改动拿到安全文案。
    // 读取优先级仍是原生 detail > message，不影响 4xx 的友好文案。
    const responseData =
      data && typeof data === 'object' && !(data as any).detail && (data as any).message
        ? { ...data, detail: (data as any).message }
        : data
    ;(error as any).data = responseData
    ;(error as any).response = { status: r.status, data: responseData }
    throw error
  }

  return data
}

// ===== Local account sessions =====
export interface AuthUser {
  id: string
  username: string
  display_name: string
  email?: string | null
  is_active: boolean
  created_at: string
  last_login_at: string | null
}

export const registerUser = (data: { username: string; password: string; display_name?: string; email?: string }) =>
  request('/auth/register', { method: 'POST', body: JSON.stringify(data) }) as Promise<{ success: boolean; data: AuthUser }>

export const loginUser = (data: { username: string; password: string }) =>
  request('/auth/login', { method: 'POST', body: JSON.stringify(data) }) as Promise<{ success: boolean; data: AuthUser }>

export const logoutUser = () => request('/auth/logout', { method: 'POST' }) as Promise<{ success: boolean }>

export const getCurrentUser = () => request('/auth/me') as Promise<{ success: boolean; data: AuthUser }>

// ===== 采集浏览器 profile 缓存（2026-10-03）=====
//
// 持久化 profile 只增不减，实测 9 平台合计 1.2GB，其中约 94% 是可丢弃的
// HTTP 响应缓存（实测 xhs 377MB 里 241MB 是 WebP 封面、4.5MB 是 gzip 的
// JS bundle）。清缓存**不影响登录态**（Cookies 动辄只有几十 KB）。

export type BrowserProfileCacheItem = {
  platform: string
  cache_mb: number
  total_mb: number
  cookie_bytes: number
  cache_ratio: number
  by_dir_mb: Record<string, number>
  dir_labels: Record<string, string>
}

export type BrowserProfileCacheList = {
  platforms: BrowserProfileCacheItem[]
  total_cache_mb: number
  total_disk_mb: number
  preserved: string
  dir_labels: Record<string, string>
}

export type BrowserProfileClearResult = {
  results: Array<{
    platform: string
    freed_mb: number
    removed: string[]
    /** 删不掉的目录 + 原因（如浏览器占用）。**为空不代表失败，为空即全部成功** */
    skipped: Record<string, string>
    ok: boolean
  }>
  total_freed_mb: number
  remaining_cache_mb: number
  preserved: string
}

export const getBrowserProfileCaches = () =>
  request('/browser-profiles/caches') as Promise<BrowserProfileCacheList>

export const clearBrowserProfileCache = (platform: string) =>
  request(`/browser-profiles/caches/${encodeURIComponent(platform)}`, { method: 'DELETE' }) as Promise<BrowserProfileClearResult>

export const clearAllBrowserProfileCaches = () =>
  request('/browser-profiles/caches/clear-all', { method: 'POST' }) as Promise<BrowserProfileClearResult>

// ===== Characters =====

export const listCharacters = (params?: Record<string, any>) => {
  const sp = new URLSearchParams()
  if (params?.keyword) sp.set('keyword', params.keyword)
  if (params?.source_type) sp.set('source_type', params.source_type)
  if (params?.project_id) sp.set('project_id', params.project_id)
  if (params?.asset_role) sp.set('asset_role', params.asset_role)
  if (params?.source_stage) sp.set('source_stage', params.source_stage)
  if (params?.role) sp.set('role', params.role)
  if (params?.is_favorite) sp.set('is_favorite', '1')
  if (params?.page) sp.set('page', String(params.page))
  if (params?.page_size) sp.set('page_size', String(params.page_size))
  return request(`/characters?${sp}`)
}

export const getCharacter = (id: string) => request(`/characters/${id}`)

export const findCharacterDuplicateCandidates = (name: string, excludeId?: string, limit = 20) => {
  const sp = new URLSearchParams({ name, limit: String(limit) })
  if (excludeId) sp.set('exclude_id', excludeId)
  return request(`/characters/duplicate-candidates?${sp}`)
}

export const createCharacter = (data: any) =>
  request('/characters', { method: 'POST', body: JSON.stringify(data) })

export const updateCharacter = (id: string, data: any) =>
  request(`/characters/${id}`, { method: 'PUT', body: JSON.stringify(data) })

export const deleteCharacter = (id: string) =>
  request(`/characters/${id}`, { method: 'DELETE' })

export const toggleCharacterFavorite = (id: string) =>
  request(`/characters/${id}/favorite`, { method: 'POST' })

export const addCharacterTag = (id: string, tag: string) =>
  request(`/characters/${id}/tags`, { method: 'POST', body: JSON.stringify({ tag }) })

export const removeCharacterTag = (id: string, tag: string) =>
  request(`/characters/${id}/tags/${encodeURIComponent(tag)}`, { method: 'DELETE' })

export const getAllCharacterTags = () => request('/characters/tags/all')

// ===== Assets =====

/**
 * 素材库枚举（来源筛选选项与中文名）。
 *
 * **前端不硬编码这些值**：它们与后端入库时写的 `source`、出卡时算的
 * `source_type` 必须完全一致，三份各写各的必然漂移 —— 动图入库自创
 * `motion_gif` 时前端选项里没有，资产就显示"未知"并被所有来源筛选排除
 * （表现为"存入素材库成功，但素材库里找不到"）。
 * 唯一真相源在 `backend/app/services/asset_hub/source_taxonomy.py`。
 */
export const getAssetsMeta = () =>
  request('/assets/meta') as Promise<{
    success: boolean
    source_type_options: { value: string; label: string }[]
    source_type_labels: Record<string, string>
    unknown_source_label: string
    asset_type_options: { value: string; label: string }[]
    asset_type_labels: Record<string, string>
  }>

export const listAssets = (params?: Record<string, any>) => {
  const sp = new URLSearchParams()
  if (params?.asset_type) sp.set('asset_type', params.asset_type)
  if (params?.platform) sp.set('platform', params.platform)
  if (params?.source_type) sp.set('source_type', params.source_type)
  if (params?.status) sp.set('status', params.status)
  if (params?.tags) sp.set('tags', params.tags)
  if (params?.search) sp.set('search', params.search)
  if (params?.page) sp.set('page', String(params.page))
  if (params?.page_size) sp.set('page_size', String(params.page_size))
  return request(`/assets?${sp}`)
}

export const getAsset = (id: string) => request(`/assets/${id}`)

// ===== Project visual baseline =====
// 视觉基准是项目级的一张基准图，生图时由服务端自动注入为参考图。

export const getVisualBaseline = (projectId: string) =>
  request(`/creative-projects/${projectId}/visual-baseline`)

export const setVisualBaseline = (projectId: string, assetId: string) =>
  request(`/creative-projects/${projectId}/visual-baseline`, {
    method: 'PUT',
    body: JSON.stringify({ asset_id: assetId }),
  })

export const clearVisualBaseline = (projectId: string) =>
  request(`/creative-projects/${projectId}/visual-baseline`, { method: 'DELETE' })

export const cleanAssetProvenance = (id: string, data: { confirm?: boolean; authorized_source?: string } = {}) =>
  request(`/assets/${id}/provenance-clean`, { method: 'POST', body: JSON.stringify(data) })

export const detectAssetDeepWatermark = (id: string) =>
  request(`/assets/${id}/deep-watermark-detect`, { method: 'POST' })

export const removeAssetVisualWatermark = (id: string, data: { method?: string; region?: Record<string, any> } = {}) =>
  request(`/assets/${id}/watermark-remove`, { method: 'POST', body: JSON.stringify(data) })

export const updateAsset = (id: string, data: any) =>
  request(`/assets/${id}`, { method: 'PUT', body: JSON.stringify(data) })

export const deleteAsset = (id: string, mode: 'soft' | 'del_file' | 'hard' = 'soft') =>
  request(`/assets/${id}?mode=${mode}`, { method: 'DELETE' })

export const restoreAsset = (id: string) =>
  request(`/assets/${id}/restore`, { method: 'POST' })

export const importAssetFromUrl = (url: string) =>
  request('/assets/import-url', { method: 'POST', body: JSON.stringify({ url }) })

export const listAssetTags = () => request('/assets/tags')

export const getTags = () => request('/assets/tags')

export const createAssetTag = (name: string, color?: string) =>
  request('/assets/tags', { method: 'POST', body: JSON.stringify({ name, color }) })

export const getAssetStats = () => request('/assets/stats')

// ===== Asset Hub v3 =====
// Tags API
export const getTagTree = (rootId?: string) => 
  request(`/tags${rootId ? `?root_id=${rootId}` : ''}`)

export const listTags = (params?: {
  keyword?: string
  category?: string
  minAssetCount?: number
}) => {
  const sp = new URLSearchParams()
  if (params?.keyword) sp.set('keyword', params.keyword)
  if (params?.category) sp.set('category', params.category)
  if (params?.minAssetCount) sp.set('min_asset_count', String(params.minAssetCount))
  return request(`/tags/list?${sp}`)
}

export const getTag = (tagId: string) => request(`/tags/${tagId}`)

export const createAssetHubTag = (data: {
  name: string
  parentId?: string
  color?: string
  category?: string
}) => request('/tags', { 
  method: 'POST', 
  body: JSON.stringify({
    name: data.name,
    parent_id: data.parentId,
    color: data.color,
    category: data.category,
  }) 
})

export const updateTag = (tagId: string, data: {
  name?: string
  color?: string
  category?: string
}) => request(`/tags/${tagId}`, { 
  method: 'PUT', 
  body: JSON.stringify(data) 
})

export const deleteTag = (tagId: string, cascade: boolean = true) =>
  request(`/tags/${tagId}?cascade=${cascade ? '1' : '0'}`, { method: 'DELETE' })

export const getTagChildren = (tagId: string) => request(`/tags/${tagId}/children`)

export const getTagDescendants = (tagId: string) => request(`/tags/${tagId}/descendants`)

export const getTagAncestors = (tagId: string) => request(`/tags/${tagId}/ancestors`)

export const getTagCategories = () => request('/tags/categories')

export const getTaggedAssets = (tagId: string) => request(`/tags/${tagId}/assets`)

export const tagAsset = (tagId: string, data: {
  assetId: string
  confidence?: number
  source?: string
}) => request(`/tags/${tagId}/assets`, {
  method: 'POST',
  body: JSON.stringify({
    asset_id: data.assetId,
    confidence: data.confidence,
    source: data.source || 'manual',
  })
})

export const untagAsset = (tagId: string, assetId: string) =>
  request(`/tags/${tagId}/assets?asset_id=${encodeURIComponent(assetId)}`, { method: 'DELETE' })

export const batchTagAssets = (data: {
  assetIds: string[]
  tagId: string
  confidence?: number
  source?: string
}) => request('/tags/batch', {
  method: 'POST',
  body: JSON.stringify({
    asset_ids: data.assetIds,
    tag_id: data.tagId,
    confidence: data.confidence,
    source: data.source || 'manual',
  })
})

export const getAssetTags = (assetId: string) => request(`/assets/${assetId}/tags`)

export const suggestTags = (assetId: string) => request(`/tags/suggest/${assetId}`)

export const autoTagAsset = (assetId: string, data?: {
  confidenceThreshold?: number
  useApi?: boolean
  model?: string
}) => request(`/assets/${assetId}/auto-tag`, {
  method: 'POST',
  body: JSON.stringify(data || {})
})

export const autoTagBatchAssets = (data: {
  assetIds: string[]
  confidenceThreshold?: number
}) => request('/assets/batch-auto-tag', {
  method: 'POST',
  body: JSON.stringify({
    asset_ids: data.assetIds,
    confidence_threshold: data.confidenceThreshold || 0.7,
  })
})

export const syncTagCounts = (tagId?: string) => request('/tags/sync-counts', {
  method: 'POST',
  body: JSON.stringify({ tag_id: tagId })
})

// Search API
export const hybridSearch = (data: {
  query: string
  topK?: number
  vectorWeight?: number
  textWeight?: number
  minSimilarity?: number
  tagFilters?: string[]
  assetType?: string
}) => request('/search/hybrid', {
  method: 'POST',
  body: JSON.stringify({
    query: data.query,
    top_k: data.topK || 10,
    vector_weight: data.vectorWeight || 0.7,
    text_weight: data.textWeight || 0.3,
    min_similarity: data.minSimilarity || 0,
    tag_filters: data.tagFilters,
    asset_type: data.assetType,
  })
})

export const searchByText = (data: {
  query: string
  topK?: number
  minSimilarity?: number
  assetType?: string
}) => request('/search/by-text', {
  method: 'POST',
  body: JSON.stringify({
    query: data.query,
    top_k: data.topK || 10,
    min_similarity: data.minSimilarity || 0,
    asset_type: data.assetType,
  })
})

export const searchByImage = (data: {
  imagePath: string
  topK?: number
  minSimilarity?: number
  assetType?: string
}) => request('/search/by-image', {
  method: 'POST',
  body: JSON.stringify({
    image_path: data.imagePath,
    top_k: data.topK || 10,
    min_similarity: data.minSimilarity || 0,
    asset_type: data.assetType,
  })
})

export const getSimilarAssets = (assetId: string, topK?: number) =>
  request(`/search/similar/${assetId}?top_k=${topK || 10}`)

export const embedText = (data: { assetId: string; text: string }) =>
  request('/embed/text', { method: 'POST', body: JSON.stringify(data) })

export const embedImage = (data: { assetId: string; imagePath: string }) =>
  request('/embed/image', { method: 'POST', body: JSON.stringify(data) })

export const batchEmbed = (data: { items: Array<{ assetId: string; text?: string; imagePath?: string }> }) =>
  request('/embed/batch', {
    method: 'POST',
    body: JSON.stringify({
      items: data.items.map(item => ({
        asset_id: item.assetId,
        text: item.text,
        image_path: item.imagePath,
      }))
    })
  })

export const getEmbeddingInfo = (assetId: string) => request(`/embed/${assetId}`)

export const deleteEmbedding = (assetId: string, model?: string) =>
  request(`/embed/${assetId}${model ? `?model=${model}` : ''}`, { method: 'DELETE' })

// Lineage API
export const getAssetLineage = (assetId: string) => request(`/assets/${assetId}/lineage`)

export const getAssetLineageUpstream = (assetId: string) => request(`/assets/${assetId}/lineage/upstream`)

export const getAssetLineageDownstream = (assetId: string) => request(`/assets/${assetId}/lineage/downstream`)

// Version Management
/**
 * 资产版本列表。
 *
 * 这里此前是**模拟实现**——返回 v1.0.0 / v1.1.0 这类假版本号和外部占位图，注释自己也
 * 写着"实际需要根据后端实现"。而真正该调的端点（`/asset-hub/nodes/{id}/versions`）
 * 一直存在。后果是"版本"这个功能在界面上完全没接上：版本 Tab 长期是「即将推出」占位，
 * 那个功能齐全的 AssetVersionManager 组件从未被渲染过。
 *
 * 返回的 `version_number` 是**整数**（后端按节点自增），展示时自行加 `v` 前缀。
 */
export const getAssetVersions = (assetId: string) =>
  request(`/asset-hub/nodes/${assetId}/versions`)

export const getLineageGraphData = (assetId?: string) => {
  // 模拟谱系数据
  return Promise.resolve({
    success: true,
    data: assetId ? {
      nodes: [
        { id: 'center', name: '生成图片', type: 'asset', depth: 0, x: 400, y: 200 },
        { id: 'prompt', name: '赛博朋克城市', type: 'prompt', depth: -1, x: 200, y: 100 },
        { id: 'model', name: 'SDXL v1.0', type: 'model', depth: -1, x: 200, y: 300 },
        { id: 'lora', name: 'Cyberpunk LoRA', type: 'model', depth: -2, x: 50, y: 300 },
        { id: 'input1', name: '参考图1', type: 'input', depth: -1, x: 600, y: 100 },
        { id: 'input2', name: '参考图2', type: 'input', depth: -1, x: 600, y: 300 },
        { id: 'output1', name: '裁剪版本', type: 'output', depth: 1, x: 700, y: 150 },
        { id: 'output2', name: '高清版本', type: 'output', depth: 1, x: 700, y: 250 },
      ],
      edges: [
        { source: 'prompt', target: 'center', relationType: 'PROMPT' },
        { source: 'model', target: 'center', relationType: 'MODEL' },
        { source: 'lora', target: 'model', relationType: 'USES' },
        { source: 'input1', target: 'center', relationType: 'REFERENCE' },
        { source: 'input2', target: 'center', relationType: 'REFERENCE' },
        { source: 'center', target: 'output1', relationType: 'DERIVED_FROM' },
        { source: 'center', target: 'output2', relationType: 'DERIVED_FROM' },
      ],
      centerNode: 'center',
    } : { nodes: [], edges: [], centerNode: null },
  })
}

// ===== Download =====

export const parseDownloadUrl = (url: string) =>
  request('/download/parse', { method: 'POST', body: JSON.stringify({ url }) })

/**
 * 下载图集图片到本地（2026-09-27）。
 * 抖音/小红书图文笔记是多图作品，解析后拿到 N 个地址，
 * 这里一次性落盘到 backend/downloads/{平台}/{标题}/。
 */
export const downloadImages = (urls: string[], title?: string, platform?: string) =>
  request('/download/download-images', {
    method: 'POST',
    body: JSON.stringify({ urls, title: title || '图集', platform: platform || '' }),
  })

export const createDownloadTask = (url: string, quality?: string, title?: string, pageUrl?: string, assetId?: string) =>
  request('/download/tasks', { method: 'POST', body: JSON.stringify({ url, quality, title, page_url: pageUrl, asset_id: assetId }) })

export const getDownloadTask = (taskId: string) => request(`/download/tasks/${taskId}`)

// ===== 断点续传 + 批量下载（2026-10-01 加）=====
//
// ⚠️ 与"单个下载"的区别：
//   · 批量下载有**队列概念** —— 提交一批，后台逐条跑
//   · 状态**落盘**（batches.json），重启后进度不丢
//   · `resume` **只跑没成功的**（已完成的跳过，不重复下载）

/** 提交批量下载（立刻返回，后台跑） */
export const createDownloadBatch = (
  items: Array<{ url: string; title?: string }>,
  title?: string,
  quality?: string,
) =>
  request('/download/batches', {
    method: 'POST',
    body: JSON.stringify({ items, title: title || '', quality: quality || 'best' }),
  }) as Promise<{
    success: boolean
    batch_id: string
    total: number
    message: string
  }>

/** 列出批量下载批次（含进度与 resumable 标记） */
export const listDownloadBatches = () =>
  request('/download/batches') as Promise<{
    success: boolean
    data: Array<{
      batch_id: string
      title: string
      total: number
      done: number
      counts: Record<string, number>
      progress: number
      finished: boolean
      /** 有 pending/failed 的条目 → 可以续跑 */
      resumable: boolean
      created_at: number
      updated_at: number
    }>
    message: string
  }>

/** 续跑未完成的批量下载（**只跑没成功的**） */
export const resumeDownloadBatch = (batchId: string) =>
  request(`/download/batches/${batchId}/resume`, { method: 'POST' }) as Promise<{
    success: boolean
    batch_id: string
    resumed: number
    message: string
  }>

/** 删除批次记录（默认**保留已下载的文件**） */
export const deleteDownloadBatch = (batchId: string, deleteFiles = false) =>
  request(`/download/batches/${batchId}?delete_files=${deleteFiles}`, {
    method: 'DELETE',
  }) as Promise<{ success: boolean; message: string }>

/** 列出**未完成**的单个下载（可续传） */
export const listResumableDownloads = () =>
  request('/download/resumable') as Promise<{
    success: boolean
    data: Array<{
      task_id: string
      url: string
      title: string
      quality: string
      bytes_done: number
      updated_at: number
      /** ⚠️ 没有已下载数据时为 false（续传=重下） */
      can_resume: boolean
    }>
    message: string
  }>

/** 续传一个未完成的下载 */
export const resumeDownload = (taskId: string) =>
  request(`/download/resume/${taskId}`, { method: 'POST' }) as Promise<{
    success: boolean
    task_id: string
    bytes_done: number
    message: string
  }>

/** 删除一条未完成的下载记录；默认保留 .part 半成品，deleteFiles=true 才连文件删 */
export const deleteResumableDownload = (taskId: string, deleteFiles = false) =>
  request(`/download/resumable/${taskId}?delete_files=${deleteFiles}`, {
    method: 'DELETE',
  }) as Promise<{
    success: boolean
    task_id: string
    deleted_files: string[]
    message: string
  }>

export const openFolder = (filePath: string) =>
  request('/download/open-folder', { method: 'POST', body: JSON.stringify({ file_path: filePath }) })

/**
 * 带下载进度回调的下载函数（使用 XMLHttpRequest，支持 onprogress）
 * 返回 { blob, filePath } — filePath 从 X-File-Path header 读取
 */
// ===== Torrent Downloads =====

export const listTorrentTasks = () => request('/torrents')

export const getTorrentEngineInfo = () => request('/torrents/engine')

export const addTorrentMagnet = (magnet: string, startPaused = true) =>
  request('/torrents/magnet', {
    method: 'POST',
    body: JSON.stringify({ magnet, start_paused: startPaused }),
  })

export const uploadTorrentFile = (file: File, startPaused = true) => {
  const body = new FormData()
  body.append('file', file)
  return request(`/torrents/upload?start_paused=${startPaused ? 'true' : 'false'}`, {
    method: 'POST',
    body,
  })
}

export const getTorrentTask = (downloadId: string) => request(`/torrents/${downloadId}`)

export const getTorrentFiles = (downloadId: string) => request(`/torrents/${downloadId}/files`)

export const getTorrentHealth = (downloadId: string, fileIndex?: number) => {
  const qs = typeof fileIndex === 'number' ? `?file_index=${fileIndex}` : ''
  return request(`/torrents/${downloadId}/health${qs}`)
}

export const getTorrentFileStreamUrl = (downloadId: string, fileIndex: number) =>
  `${BASE}/torrents/${downloadId}/files/${fileIndex}/stream`

export const selectTorrentFiles = (downloadId: string, fileIndexes: number[], start = true) =>
  request(`/torrents/${downloadId}/select-files`, {
    method: 'POST',
    body: JSON.stringify({ file_indexes: fileIndexes, start }),
  })

export const prioritizeTorrentStreaming = (downloadId: string, fileIndex: number) =>
  request(`/torrents/${downloadId}/files/${fileIndex}/prioritize-streaming`, { method: 'POST' })

export const pauseTorrentTask = (downloadId: string) =>
  request(`/torrents/${downloadId}/pause`, { method: 'POST' })

export const resumeTorrentTask = (downloadId: string) =>
  request(`/torrents/${downloadId}/resume`, { method: 'POST' })

export const refreshTorrentMetadata = (downloadId: string) =>
  request(`/torrents/${downloadId}/refresh-metadata`, { method: 'POST' })

export const boostTorrentTrackers = (downloadId: string) =>
  request(`/torrents/${downloadId}/boost-trackers`, { method: 'POST' })

export const deleteTorrentTask = (downloadId: string, deleteFiles = false) =>
  request(`/torrents/${downloadId}?delete_files=${deleteFiles ? 'true' : 'false'}`, { method: 'DELETE' })

export const importTorrentAssets = (downloadId: string) =>
  request(`/torrents/${downloadId}/import-assets`, { method: 'POST' })

export const downloadVideoWithProgress = (
  url: string,
  quality: string | undefined,
  title: string | undefined,
  pageUrl: string | undefined,
  assetId: string | undefined,
  onProgress: (percent: number) => void,
): Promise<{ blob: Blob; filePath: string }> =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${BASE}/download/download`)
    xhr.responseType = 'blob'
    xhr.timeout = 600_000

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 50))
    }
    xhr.onprogress = (e) => {
      if (e.lengthComputable) onProgress(50 + Math.round((e.loaded / e.total) * 50))
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const filePath = xhr.getResponseHeader('X-File-Path') || ''
        resolve({ blob: xhr.response, filePath })
      } else {
        reject(new Error(`下载失败: HTTP ${xhr.status}`))
      }
    }
    xhr.onerror = () => reject(new Error('网络错误'))
    xhr.ontimeout = () => reject(new Error('下载超时'))

    const jsonBody = JSON.stringify({ url, quality: quality || null, title: title || null, page_url: pageUrl || null, asset_id: assetId || null })
    xhr.setRequestHeader('Content-Type', 'application/json')
    xhr.send(jsonBody)
  })

// ===== AI Connectors =====

export const listConnectors = (params?: {
  provider?: string
  provider_type?: string
  active_only?: boolean
}) => {
  const sp = new URLSearchParams()
  if (params?.provider) sp.set('provider', params.provider)
  if (params?.provider_type) sp.set('provider_type', params.provider_type)
  if (params?.active_only !== undefined) sp.set('active_only', String(params.active_only))
  const qs = sp.toString()
  return request(`/ai/connectors${qs ? `?${qs}` : ''}`)
}

export const createConnector = (data: any) =>
  request('/ai/connectors', { method: 'POST', body: JSON.stringify(data) })

export const updateConnector = (id: string, data: any) =>
  request(`/ai/connectors/${id}`, { method: 'PUT', body: JSON.stringify(data) })

export const deleteConnector = (id: string) =>
  request(`/ai/connectors/${id}`, { method: 'DELETE' })

export const testConnector = (id: string, data?: { body?: any }) =>
  request(`/ai/connectors/${id}/test`, { 
    method: 'POST',
    body: data ? JSON.stringify(data) : undefined
  })

export const exportConnectors = () =>
  request('/ai/connectors/export')

export const importConnectors = (connectors: any[], mode: string = 'upsert') =>
  request('/ai/connectors/import', {
    method: 'POST',
    body: JSON.stringify({ connectors, mode }),
  })

export const discoverModels = (params: {
  api_format: string
  base_url: string
  api_key?: string
  models_endpoint?: string
}) => {
  const searchParams = new URLSearchParams({
    api_format: params.api_format,
    base_url: params.base_url,
  })
  if (params.api_key) searchParams.set('api_key', params.api_key)
  if (params.models_endpoint) searchParams.set('models_endpoint', params.models_endpoint)
  return request(`/ai/connectors/discover-models?${searchParams.toString()}`)
}

// ===== AI Provider 元数据管理 =====

export interface ProviderMetadata {
  provider_id: string
  name: string
  icon: string
  color: string
  description: string
  base_url: string | null
  api_key: string | null
  api_format: string
  request_template: string | null
  supported_types: string[]
  default_models: Record<string, string>
  available_models: Record<string, string[]>
  default_params: Record<string, Record<string, any>>
  is_active: boolean
  is_editable: boolean
  has_api_key: boolean
  created_at: string
  updated_at: string
}

export interface ProviderDefaults {
  provider_id: string
  provider_name: string
  provider_type: string
  defaults: {
    base_url: string | null
    api_key: string | null
    api_format: string
    request_template: string | null
    default_model: string | null
    available_models: string[]
    params: Record<string, any>
  }
}

/** 获取所有 Provider 元数据 */
export const listProviders = (activeOnly?: boolean) =>
  request(`/ai/connectors/provider-metadata${activeOnly ? '?active_only=true' : ''}`)

/** 获取单个 Provider 元数据 */
export const getProvider = (providerId: string) =>
  request(`/ai/connectors/provider-metadata/${providerId}`)

/** 创建 Provider 元数据 */
export const createProvider = (data: {
  provider_id: string
  name: string
  icon?: string
  color?: string
  description?: string
  base_url?: string
  api_key?: string
  api_format?: string
  request_template?: string
  supported_types?: string[]
  default_models?: Record<string, string>
  available_models?: Record<string, string[]>
  default_params?: Record<string, Record<string, any>>
  is_active?: boolean
  is_editable?: boolean
}) => request('/ai/connectors/provider-metadata', { method: 'POST', body: JSON.stringify(data) })

/** 更新 Provider 元数据 */
export const updateProvider = (providerId: string, data: Partial<{
  name: string
  icon: string
  color: string
  description: string
  base_url: string
  api_key: string
  api_format: string
  request_template: string
  supported_types: string[]
  default_models: Record<string, string>
  available_models: Record<string, string[]>
  default_params: Record<string, Record<string, any>>
  is_active: boolean
}>) => request(`/ai/connectors/provider-metadata/${providerId}`, { method: 'PUT', body: JSON.stringify(data) })

/** 删除 Provider 元数据 */
export const deleteProvider = (providerId: string) =>
  request(`/ai/connectors/provider-metadata/${providerId}`, { method: 'DELETE' })

/** 获取 Provider 指定类型的默认配置 */
export const getProviderDefaults = (providerId: string, providerType: string) =>
  request(`/ai/connectors/provider-metadata/${providerId}/defaults/${providerType}`)

/** 初始化默认 Provider 数据 */
export const initDefaultProviders = () =>
  request('/ai/connectors/provider-metadata/init', { method: 'POST' })

// ===== LLM =====

export const chat = (data: any) =>
  request('/llm/chat', { method: 'POST', body: JSON.stringify(data) })

/** 分镜拆分：剧本 → 镜头数组（提示词与容错解析都在后端，见 backend/app/api/v1/storyboard.py） */
export const splitStoryboard = (data: {
  text: string
  count?: number
  instruction?: string
  provider?: string
  model?: string
  canvas_id?: string
  node_id?: string
}) => request('/storyboard/split', { method: 'POST', body: JSON.stringify(data) })

export const getLlmBackends = () => request('/llm/backends')

export const generateImage = (data: any) =>
  request('/images/generate', { method: 'POST', body: JSON.stringify(data) })

export const getImageTask = (taskId: string, provider?: string) => {
  const sp = new URLSearchParams()
  if (provider) sp.set('provider', provider)
  const qs = sp.toString()
  return request(`/images/tasks/${taskId}${qs ? `?${qs}` : ''}`)
}

export const getImageBackends = () => request('/images/backends')

// ===== 视频生成（画布 Video 节点复用工作台同款契约） =====
// 本体后端契约：/videos/backends → /videos/generate → /videos/tasks/{id}（轮询）。
// 参考项目的 /videos + /videos/{id} 是另一套契约，不要混用。
export interface VideoBackendInfo {
  name: string
  model: string
  available_models?: string[]
  capabilities?: string[]
  constraints?: Record<string, any>
}

export interface VideoBackendsResult {
  success?: boolean
  backends: VideoBackendInfo[]
  default?: string | null
}

export const getVideoBackends = () => request('/videos/backends') as Promise<VideoBackendsResult>

export const generateVideo = (data: any) =>
  request('/videos/generate', { method: 'POST', body: JSON.stringify(data) })

export const getVideoTask = (taskId: string, provider?: string) => {
  const sp = new URLSearchParams()
  if (provider) sp.set('provider', provider)
  const qs = sp.toString()
  return request(`/videos/tasks/${taskId}${qs ? `?${qs}` : ''}`)
}

// ===== 动图（motion GIF） =====
// 说明：多格图→GIF/WebP/MP4 的合成。②切帧与③合成都**不调图像模型**，
// 所以反复调整切法不花钱——这是把切帧从生成里拆出来的原因。
// 类型定义见 `components/motion-gif/motionGifConfig.ts`。

/**
 * 用户拖过的分割线（**归一化** 0..1，不是像素）。
 *
 * 归一化是为了换一张分辨率不同的多格图时同一组边界能直接复用。
 * 少给、越界、非递增后端都会修正，不会整单失败。
 */
export interface GridEdges {
  xs?: number[]
  ys?: number[]
}

/** 动图可选项（动效类型 / 格子排布 / 循环方式 / 提示词字符上限）。 */
export const getMotionGifOptions = () => request('/images/motion-gif/options')

/**
 * 预览真正会发送的完整动图提示词（不调模型、不花钱）。
 *
 * 与生成走的是同一个后端拼装函数，返回的 `prompt` 就是实际发送内容。
 */
export const previewMotionGifPrompt = (data: {
  prompt: string
  motion_kind: string
  grid_layout: string
  prompt_lang: string
  subject?: string
  disabled_block_ids?: string[]
  /** 用户改过的提示词块 `{id: 新文本}`；空串 = 关掉该段。 */
  block_overrides?: Record<string, string>
  optimized?: boolean
}) =>
  request('/images/motion-gif/prompt-preview', {
    method: 'POST',
    body: JSON.stringify(data),
  })

/** 切帧预览（只切不合成，不花钱）。返回每帧小图 URL 与来源标签。 */
export const previewMotionGifSlice = (data: {
  sheet_path: string
  rows: number
  cols: number
  order?: unknown[]
  align_subject?: boolean
  trim?: boolean
  /** 用户拖过的分割线（归一化 0..1）。不传 = 均匀切分。 */
  grid_edges?: GridEdges
}) =>
  request('/images/motion-gif/slice-preview', {
    method: 'POST',
    body: JSON.stringify(data),
  })

/** 合成 GIF / WebP / MP4（**不调模型，不花钱**）。 */
export const composeMotionGif = (data: {
  sheet_path: string
  rows: number
  cols: number
  order: unknown[]
  loop?: string
  size?: number
  frame_ms?: number
  timing?: string
  max_kb?: number
  colors?: number
  resample?: string
  dither?: boolean
  transparent?: boolean
  /** 把每帧主体平移居中（消除 GIF 里主体上下跳动）。 */
  align_subject?: boolean
  /** 裁掉每格主体之外的留白。默认关 —— 裁了会把主体切坏。 */
  trim?: boolean
  /** 用户拖过的分割线（归一化 0..1）。不传 = 均匀切分。 */
  grid_edges?: GridEdges
  /** 是否存出每帧小图（本地文件操作，不花钱）。 */
  save_frames?: boolean
  write_webp?: boolean
  write_mp4?: boolean
  fps?: number
}) =>
  request('/images/motion-gif/compose', {
    method: 'POST',
    body: JSON.stringify(data),
  })

/**
 * 上传一张图片作为切帧补位（不调模型，不花钱）。
 *
 * 为什么要这条：多格图是**一次性画出来的**，单独重画一格必然对不上
 * （光照/角度/笔触都会变）。让用户自己传图，一致性由用户保证。
 *
 * 返回的 `index` 就是 SliceRef.source.index，合成时后端据此取回像素。
 */
export const uploadMotionGifFrame = async (file: File) => {
  const form = new FormData()
  form.append('file', file)
  const r = await request('/images/motion-gif/upload-frame', {
    method: 'POST',
    body: form,
  })
  return (r?.data ?? r) as {
    success: boolean
    index: number
    filename: string
    file_path: string
    url: string
    file_size: number
  }
}
/**
 * 把合成好的动图存入素材库（**一个 AssetNode + 多版本**，不调模型）。
 *
 * 传 `node_id` 则追加新版本（改了切帧重新合成）；不传则新建节点。
 * 多格图作为同一版本下的一个 representation（format=framesheet），
 * 切帧配置存进 `slice_config` —— 没有它就无法复现上次的切法。
 */
export const saveMotionGif = (data: {
  sheet_path: string
  rows: number
  cols: number
  order: unknown[]
  loop?: string
  size?: number
  frame_ms?: number
  timing?: string
  max_kb?: number
  colors?: number
  resample?: string
  dither?: boolean
  transparent?: boolean
  write_webp?: boolean
  write_mp4?: boolean
  name?: string
  prompt?: string
  provider?: string
  model?: string
  motion_kind?: string
  align_subject?: boolean
  trim?: boolean
  node_id?: string
  project_id?: string
  content_id?: string
  /** 用户拖过的分割线，必须一起存：只存行列的话下次打开拖法就丢了。 */
  grid_edges?: GridEdges
}) =>
  request('/images/motion-gif/save', {
    method: 'POST',
    body: JSON.stringify(data),
  })

/**
 * 用 LLM 优化生图提示词（只润色文字，不生图）。
 *
 * 两条按需生效、**不给就完全保持接入前行为**的字段：
 * - `motion_gif`：按多格图思路优化（否则会产出「单张高清立绘」这种描述，
 *   而模型并不知道要画成多格连贯的分格图）。
 * - `reference_images`：图生图时把参考图**按顺序全传**给视觉模型；
 *   仅当所选连接器声明 `support_vision_input` 时才真正带上。
 */
export const optimizeImagePrompt = (data: {
  prompt: string
  instruction?: string
  provider?: string
  model?: string
  motion_gif?: {
    motion_kind: string
    rows: number
    cols: number
    cells: number
  }
  reference_images?: string[]
}) =>
  request('/images/optimize-prompt', { method: 'POST', body: JSON.stringify(data) })

/**
 * 反推模式（对应 skill「确定要复现什么」的三种意图）：
 * whole=复现整图（默认）、style=借画风、layout=借构图。
 */
export type ImageReversePromptMode = 'whole' | 'style' | 'layout'

export interface ImageReversePromptResult {
  success: boolean
  prompt?: { positive_zh?: string; positive_en?: string; negative?: string; anchors?: string[] }
  markdown?: string
  provider?: string
  model?: string
  transport?: string
  error?: string | null
}

/**
 * 图片反推提示词（后端 skill `creative/image-reverse-prompt`，移植 LunarXuan/image-prompt-reverse）。
 *
 * `image` 可以是 data URL、`/api/v1/...`、公网 http(s) 或素材 ID；
 * 图片怎么发给模型由目标连接器的 `reference_image_transport` 决定，前端不自己转码。
 * `user_note` 是用户对用途的补充（画布文本节点正文），与模式默认规则冲突时优先。
 */
export const reverseImagePrompt = (data: {
  image: string
  mode?: ImageReversePromptMode
  user_note?: string
  provider?: string
  model?: string
  language?: 'zh' | 'en'
  max_edge?: number
}) =>
  request('/images/reverse-prompt', { method: 'POST', body: JSON.stringify(data) })

/** 预览生图提示词的一个分块（用于在 UI 上标出哪段是系统自动加的） */
export interface PromptPreviewBlock {
  key: 'marked_hint' | 'base' | 'annotations'
  label: string
  content: string
}

export interface ImagePromptPreview {
  success: boolean
  /** 真正会发给图像模型的完整提示词 */
  prompt: string
  blocks: PromptPreviewBlock[]
  /** 哪些分块是系统自动追加的（非用户输入） */
  system_added: string[]
  /** 当前生效的标注图默认文案，供「恢复默认」使用 */
  default_hint_text: string
  error?: string | null
}

/**
 * 预览真正会发送的完整生图提示词（含系统自动拼接部分）。
 * 只拼装，不调模型、不产生费用；与 `generateImage` 共用后端同一份拼装逻辑。
 */
export const previewImagePrompt = (data: {
  prompt?: string
  annotations?: { comment: string; rectangle: { x1: number; y1: number; x2: number; y2: number } }[]
  annotation_marked_reference?: boolean
  annotation_hint_text?: string | null
}) =>
  request('/images/prompt-preview', { method: 'POST', body: JSON.stringify(data) })

// ===== Platform Templates（平台模板）=====

export interface PlatformTemplate {
  id: string
  platform: string
  name: string
  template_scope: string
  template_stage: string
  description?: string | null
  system_template: string
  outline_template: string
  image_template: string
  page_structure?: Record<string, any>
  variables?: Record<string, any>
  video_template: string | null
  default_size: string
  is_active: boolean
  sort_order: number
}

export const getPlatformTemplates = (params?: {
  template_scope?: string
  template_stage?: string
  include_inactive?: boolean
}) => {
  const sp = new URLSearchParams()
  if (params?.template_scope) sp.set('template_scope', params.template_scope)
  if (params?.template_stage) sp.set('template_stage', params.template_stage)
  if (params?.include_inactive !== undefined) sp.set('include_inactive', String(params.include_inactive))
  const qs = sp.toString()
  return request(`/images/platform-templates${qs ? `?${qs}` : ''}`)
}

export const createPlatformTemplate = (data: Omit<PlatformTemplate, 'id'>) =>
  request('/images/platform-templates', { method: 'POST', body: JSON.stringify(data) })

export const updatePlatformTemplate = (id: string, data: Partial<PlatformTemplate>) =>
  request(`/images/platform-templates/${id}`, { method: 'PUT', body: JSON.stringify(data) })

export const deletePlatformTemplate = (id: string) =>
  request(`/images/platform-templates/${id}`, { method: 'DELETE' })

export const ttsSpeak = (data: any) =>
  request('/tts/speak', { method: 'POST', body: JSON.stringify(data) })

// ===== Breaker =====

export const startBreakerTask = (url: string) =>
  request('/breaker/analyze', { method: 'POST', body: JSON.stringify({ url }) })

export const getBreakerTask = (taskId: string) => request(`/breaker/tasks/${taskId}`)

export const getBreakerResult = (taskId: string) => request(`/breaker/tasks/${taskId}/result`)

export const previewXhsNote = (url: string, skip_llm = false) =>
  request('/breaker/preview', {
    method: 'POST',
    body: JSON.stringify({ url, skip_llm }),
  })

// ===== Tasks =====

export const listTasks = (params?: {
  project_id?: string
  task_type?: string
  active_only?: boolean
  include_detail?: boolean
}) => {
  const qs = new URLSearchParams()
  if (params?.project_id) qs.set('project_id', params.project_id)
  if (params?.task_type) qs.set('task_type', params.task_type)
  if (params?.active_only) qs.set('active_only', 'true')
  if (params?.include_detail) qs.set('include_detail', 'true')
  const query = qs.toString()
  return request(`/tasks${query ? `?${query}` : ''}`)
}

export const getTask = (id: string) => request(`/tasks/${id}`)

/** 按原参数重试失败/取消的独立媒体任务（视频、图转 3D） */
export const retryTask = (id: string) => request(`/tasks/${id}/retry`, { method: 'POST' })

export const cancelTask = (id: string) =>
  request(`/tasks/${id}/cancel`, { method: 'POST' })

export const deleteTask = (id: string) =>
  request(`/tasks/${id}`, { method: 'DELETE' })

// ===== Logs (平台事件日志 / 运行日志) =====

export const listLogs = (params: Record<string, any> = {}) => {
  const qs = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
  })
  const query = qs.toString()
  return request(`/logs${query ? `?${query}` : ''}`)
}

export const getLog = (id: string) => request(`/logs/${id}`)

/** 按事件 id 拉取关联的 LLM 完整生成日志（prompt / raw_response / normalized） */
export const getLogGeneration = (id: string) => request(`/logs/${id}/generation`)

export const retryLog = (id: string) => request(`/logs/${id}/retry`, { method: 'POST' })

export const listRuntimeLogs = (params: Record<string, any> = {}) => {
  const qs = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
  })
  const query = qs.toString()
  return request(`/logs/runtime${query ? `?${query}` : ''}`)
}

// ===== Writing style profiles =====

/** 列出写作风格档案（status 可选 draft/reviewed/active/archived）。 */
export const listWritingStyleProfiles = (params: { owner_id?: string; status?: string } = {}) => {
  const qs = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
  })
  const query = qs.toString()
  return request(`/writing-styles${query ? `?${query}` : ''}`)
}

export const getWritingStyleProfile = (id: string) => request(`/writing-styles/${id}`)

export const reviewWritingStyleProfile = (id: string) =>
  request(`/writing-styles/${id}/review`, { method: 'POST' })

export const activateWritingStyleProfile = (id: string) =>
  request(`/writing-styles/${id}/activate`, { method: 'POST' })

export const archiveWritingStyleProfile = (id: string) =>
  request(`/writing-styles/${id}/archive`, { method: 'POST' })

/** 取消归档：把已归档档案恢复为草稿（需重新审核后激活，不跳过闸门）。 */
export const restoreWritingStyleProfile = (id: string) =>
  request(`/writing-styles/${id}/restore`, { method: 'POST' })

/** 从来源快照提取风格草稿（恒为 draft，不自动激活）。 */
export const extractWritingStyleFromSource = (payload: {
  snapshot_id: string
  name?: string
  owner_id?: string
  provider?: string
  model?: string
}) => request('/writing-styles/extract-from-source', {
  method: 'POST',
  body: JSON.stringify(payload),
})

export const exportWritingStyleMarkdown = (id: string) => request(`/writing-styles/${id}/export`)

export const importWritingStyleMarkdown = (payload: {
  markdown: string
  name?: string
  owner_id?: string
  source_terms?: string[]
}) => request('/writing-styles/import', {
  method: 'POST',
  body: JSON.stringify(payload),
})

/** 反向查询：绑定了该风格档案的项目（解绑或归档前确认影响范围）。 */
export const listProfileBoundProjects = (profileId: string) =>
  request(`/writing-styles/${profileId}/projects`)

/** 项目当前绑定的风格档案（只返回已激活的）。 */
export const listProjectWritingStyles = (projectId: string, stage = '') =>
  request(`/writing-styles/projects/${projectId}${stage ? `?stage=${encodeURIComponent(stage)}` : ''}`)

export const bindProjectWritingStyle = (
  projectId: string,
  payload: {
    profile_id: string
    intensity?: string
    stage_scope?: string[]
    dimension_overrides?: Record<string, any>
    priority?: number
  },
) =>
  request(`/writing-styles/projects/${projectId}`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })

export const unbindProjectWritingStyle = (projectId: string, profileId: string) =>
  request(`/writing-styles/projects/${projectId}/${profileId}`, { method: 'DELETE' })

/** 审阅正文与已激活风格档案的偏差（只报告，不改正文）。 */
export const reviewProseStyleDeviation = (payload: {
  project_id: string
  text: string
  stage?: string
}) => request('/writing-styles/review-deviation', {
  method: 'POST',
  body: JSON.stringify(payload),
})

// ===== Settings =====

export const getSettings = () => request('/settings')

export const updateSettings = (data: any) =>
  request('/settings', { method: 'PUT', body: JSON.stringify(data) })

export const getSystemSettings = () => request('/admin/settings')

export const updateSystemSettings = (data: any) =>
  request('/admin/settings', { method: 'PUT', body: JSON.stringify(data) })

export const testSystemConnection = (type: string, config: any) =>
  request('/admin/settings/test', { method: 'POST', body: JSON.stringify({ type, config }) })

// ===== AI Capabilities =====

export const listAICapabilities = (params?: {
  type?: 'llm' | 'image' | 'video' | 'tts' | 'stt' | 'embedding'
  availableOnly?: boolean
}) => {
  const sp = new URLSearchParams()
  if (params?.type) sp.set('type', params.type)
  if (params?.availableOnly) sp.set('available_only', 'true')
  const qs = sp.toString()
  return request(`/ai/capabilities${qs ? `?${qs}` : ''}`)
}

// ===== Subtitles =====

export const listSubtitleStyles = () => request('/subtitles/styles')

export const extractSubtitles = (data: {
  video_path: string
  language?: string
  model_size?: string
  output_format?: string
  word_timestamps?: boolean
  subtitle_style?: string
}) => request('/subtitles/extract', { method: 'POST', body: JSON.stringify(data) })

export const getSubtitleTask = (taskId: string) => request(`/subtitles/tasks/${taskId}`)

export const listSubtitleTasks = () => request('/subtitles/tasks')

export const downloadSubtitle = (subtitleId: string) =>
  `${BASE}/subtitles/${subtitleId}/download`

export const burnSubtitle = (data: {
  video_path: string
  subtitle_path: string
  output_path?: string
  style?: string
}) => request('/subtitles/burn', { method: 'POST', body: JSON.stringify(data) })

export const deleteSubtitle = (subtitleId: string) =>
  request(`/subtitles/${subtitleId}`, { method: 'DELETE' })

// ===== BGM =====

export const listBGMLibrary = (params?: {
  genre?: string
  mood?: string
  search?: string
  include_unavailable?: boolean
}) => {
  const sp = new URLSearchParams()
  if (params?.genre) sp.set('genre', params.genre)
  if (params?.mood) sp.set('mood', params.mood)
  if (params?.search) sp.set('search', params.search)
  if (params?.include_unavailable !== undefined)
    sp.set('include_unavailable', String(params.include_unavailable))
  return request(`/bgm/library?${sp}`)
}

export const listBGMGenres = () => request('/bgm/genres')

export const listBGMMoods = () => request('/bgm/moods')

export const getBGMTrack = (trackId: string) => request(`/bgm/${trackId}`)

export const getBGMFileUrl = (trackId: string) => `${BASE}/bgm/${trackId}/file`

export const uploadBGM = (file: File, meta: {
  name: string
  artist?: string
  genre?: string
  mood?: string
  bpm?: number
}) => {
  const form = new FormData()
  form.append('file', file)
  form.append('name', meta.name)
  if (meta.artist) form.append('artist', meta.artist)
  if (meta.genre) form.append('genre', meta.genre)
  if (meta.mood) form.append('mood', meta.mood)
  if (meta.bpm !== undefined) form.append('bpm', String(meta.bpm))
  return fetch(`${BASE}/bgm/upload`, { method: 'POST', body: form }).then(r => r.json())
}

export const mixBGM = (data: {
  video_path: string
  bgm_track_id: string
  bgm_volume?: number
  original_volume?: number
  fade_in?: number
  fade_out?: number
  loop?: boolean
  output_path?: string
}) => request('/bgm/mix', { method: 'POST', body: JSON.stringify(data) })

export const getBGMMixTask = (taskId: string) => request(`/bgm/tasks/${taskId}`)

export const toggleBGMFavorite = (trackId: string) =>
  request(`/bgm/${trackId}/favorite`, { method: 'PATCH' })

export const deleteBGMTrack = (trackId: string) =>
  request(`/bgm/${trackId}`, { method: 'DELETE' })

// ===== AI 剪辑 =====

/** NarratoAI Pipeline 剪辑 */
export const startNarratoClip = (data: {
  video_path: string
  output_dir?: string
  target_duration?: number
  num_clips?: number
  min_clip_duration?: number
  max_clip_duration?: number
}) => request('/clip/narrato', { method: 'POST', body: JSON.stringify(data) })

/** MoE 多专家协作剪辑 */
export const startMoeClip = (data: {
  video_path: string
  output_dir?: string
  target_duration?: number
}) => request('/clip/moe', { method: 'POST', body: JSON.stringify(data) })

/** 查询 AI 剪辑任务状态（NarratoAI / MoE） */
export const getClipTaskStatus = (taskId: string) =>
  request(`/clip/tasks/${taskId}`)

/** CutClaw Agent 剪辑 */
export const startCutClawClip = (data: {
  video_path: string
  instruction?: string
  auto_cut?: boolean
}) => request('/clip/cutclaw', { method: 'POST', body: JSON.stringify(data) })

/** 查询 CutClaw Agent 任务状态 */
export const getCutClawTaskStatus = (taskId: string) =>
  request(`/clip/cutclaw/${taskId}`)

// ===== Agent（智能体）=====
// Re-export from agent.ts for convenience
export {
  chatWithAgent,
  agentChat,
  listAgentSessions,
  getAgentSession,
  deleteAgentSession,
  listAgentTools,
  getAgentMemories,
  saveAgentMemory,
  deleteAgentMemory,
  listAgentSkills,
  listAgentSkillPackageIndex,
  listAgentSkillPackageFiles,
  readAgentSkillPackageFile,
  previewAgentSkillRoute,
  createAgentSkillBundle,
  updateAgentSkillBundle,
  deleteAgentSkillBundle,
  listAgentSkillDrafts,
  createAgentSkillDraft,
  importAgentSkillDraftUrl,
  approveAgentSkillDraft,
  rejectAgentSkillDraft,
  inspectAgentRunSkillCandidate,
  createAgentSkillDraftFromRun,
  listAgentProfiles,
  createAgentProfile,
  updateAgentProfile,
  sendToAgent,
} from './agent'

// ===== Crawler（素材采集）=====

export interface CrawlerResult {
  id: string
  platform: string
  type?: string
  title: string
  desc: string
  cover: string
  video_url: string
  images?: string[]
  author: string
  author_id: string
  likes: number
  coins?: number
  comments: number
  shares: number
  views?: number
  url: string
  create_time: string
  followers?: number
  videos?: number
  /** 收藏数（小红书/抖音详情接口返回；字段名是 collect_count） */
  collect_count?: number
  /** 话题标签（小红书有；B站用 tag_name，不从这读） */
  tags?: string[]
  raw_data?: any
}

export interface NoteDetail {
  id: string
  title: string
  desc: string
  author: string
  author_id: string
  platform: string
  type: string
  images?: string[]
  video?: string
  video_cover?: string
  likes: number
  coins: number
  comments: number
  shares: number
  collects: number
  views: number
  tags?: string[]
  create_time: string
  location?: string
  comments_list?: Record<string, any>[]
  raw_data?: any
}

export interface SearchCrawlerRequest {
  platform: string
  keyword: string
  max_results?: number
  /**
   * 平台连接 ID。后端据此取该连接的 Cookie。
   *
   * ⚠️ 不传的话后端拿不到 Cookie，抖音会返回 status_code=2483（游客态）
   *    → 结果恒为空（表现为"找到 0 条结果"，看起来像关键词没内容）。
   *    画布的 platform_search 节点曾漏传这个字段（2026-09-27 修）。
   */
  conn_id?: string
}

/** 获取支持的平台列表 */
export const getCrawlerPlatforms = () => request('/crawler/platforms')

/** 获取采集配置选项 */
export const getCrawlerOptions = () => request('/crawler/options')

/** 搜索视频/图文素材 */
export const searchCrawler = (data: SearchCrawlerRequest) =>
  request('/crawler/search', { method: 'POST', body: JSON.stringify(data) })

/** 将采集结果导入到素材库 */
export const importCrawler = (data: { results: Partial<CrawlerResult>[] }) =>
  request('/crawler/import', { method: 'POST', body: JSON.stringify(data) })

/** 查询采集任务状态（异步） */
export const getCrawlerTask = (taskId: string) => request(`/crawler/tasks/${taskId}`)

/** 增强搜索（支持笔记/用户） */
export const searchEnhanced = (params: {
  platform: string
  keyword: string
  search_type?: string
  max_results?: number
  sort_by?: string
  order_sort?: number
  filters?: Record<string, any>
  page?: number
  conn_id?: string
}) => request('/crawler/search-enhanced', { method: 'POST', body: JSON.stringify(params) }) as Promise<{
  success: boolean
  results: Array<Record<string, any>>
  /** **本次返回**的条数（不一定是平台总数 —— 有的平台不给） */
  total: number
  /** 平台是否明确表示"还有下一页" */
  has_more: boolean
  /**
   * 平台**明确说出**的总页数（微博实测「共50页」）。
   *
   * ⚠️ `null` = 平台没说 —— 前端应显示"还有更多"而**不要猜**一个数字。
   */
  total_pages?: number | null
  message: string
  using?: string
  /** 翻页模型，由后端按 `platforms/<平台>/meta.py` 给出 */
  pagination?: { model: 'paged' | 'single'; single_page_max?: number }
  next_cursor?: string
}>

/** 获取笔记详情（无水印） */
/**
 * 获取笔记详情。
 *
 * ⚠️ `xsecToken` 是**小红书详情的关键** —— 实测直接访问带 `xsec_token`
 * 的链接就能进详情；没有 token 会跳回首页。所以把搜索结果里的 token
 * 传下去，后端直接拼 `explore/{id}?xsec_token=...` 打开
 * （比"重新搜索 → 站内点击"快得多，也不会因为笔记不在搜索结果里而失败）。
 *
 * `keyword` 只作为没有 token 时的兜底。
 */
export const getNoteDetail = (
  platform: string,
  noteId: string,
  connId?: string,
  keyword?: string,
  xsecToken?: string,
) =>
  request(
    `/crawler/note-detail?platform=${platform}&note_id=${noteId}` +
    `${connId ? `&conn_id=${connId}` : ''}` +
    `${keyword ? `&keyword=${encodeURIComponent(keyword)}` : ''}` +
    `${xsecToken ? `&xsec_token=${encodeURIComponent(xsecToken)}` : ''}`,
  )

/** 批量获取无水印资源 */
export const fetchNoWatermark = (params: {
  platform: string
  note_ids: string[]
}) => request('/crawler/fetch-no-watermark', { method: 'POST', body: JSON.stringify(params) })

// ===== B站功能接口（bilibili）=====

/** 获取 B站字幕列表 */
export const getSubtitles = (params: { item_id: string; conn_id?: string }) => {
  const qs = new URLSearchParams()
  qs.set('bvid', params.item_id)
  if (params.conn_id) qs.set('conn_id', params.conn_id)
  return request(`/bilibili/subtitles?${qs}`)
}

/** 下载 B站字幕文件 */
export const downloadCrawlerSubtitle = (itemId: string, lan: string, format: string = 'srt', connId?: string) => {
  const qs = new URLSearchParams()
  qs.set('bvid', itemId)
  qs.set('lan', lan)
  qs.set('format', format)
  if (connId) qs.set('conn_id', connId)
  window.open(`/api/v1/bilibili/subtitle/download?${qs}`, '_blank')
}

/** 获取弹幕 */
export const getDanmaku = (bvid: string, cid?: number, connId?: string) => {
  const qs = new URLSearchParams()
  qs.set('bvid', bvid)
  if (cid) qs.set('cid', String(cid))
  if (connId) qs.set('conn_id', connId)
  return request(`/bilibili/danmaku?${qs}`)
}

/** 下载弹幕文件 */
export const downloadDanmaku = (bvid: string, format: 'json' | 'ass' | 'xml' = 'json') =>
  request(`/bilibili/danmaku/download?bvid=${bvid}&format=${format}`)

/** 获取视频详细信息 */
export const getBiliVideoInfo = (bvid: string, connId?: string) => {
  const qs = new URLSearchParams()
  qs.set('bvid', bvid)
  if (connId) qs.set('conn_id', connId)
  return request(`/bilibili/video/info?${qs}`)
}

/** 获取作品数据统计 */
export const getBiliStats = (params: { bvid?: string; aid?: number; conn_id?: string }) => {
  const qs = new URLSearchParams()
  if (params.bvid) qs.set('bvid', params.bvid)
  if (params.aid) qs.set('aid', String(params.aid))
  if (params.conn_id) qs.set('conn_id', params.conn_id)
  return request(`/bilibili/stats?${qs}`)
}

/** B站登录态体检 */
export const getBiliLoginHealth = (params: { conn_id?: string; bvid?: string }) => {
  const qs = new URLSearchParams()
  if (params.conn_id) qs.set('conn_id', params.conn_id)
  if (params.bvid) qs.set('bvid', params.bvid)
  return request(`/bilibili/login-health?${qs}`)
}

/** B站视频搜索 */
export const searchBiliVideos = (params: {
  keyword: string
  order?: string
  page?: number
  page_size?: number
  duration?: string
  search_type?: string
  conn_id?: string
}) => {
  const qs = new URLSearchParams()
  qs.set('keyword', params.keyword)
  if (params.order) qs.set('order', params.order)
  if (params.page) qs.set('page', String(params.page))
  if (params.page_size) qs.set('page_size', String(params.page_size))
  if (params.duration && params.duration !== 'all') qs.set('duration', params.duration)
  if (params.search_type && params.search_type !== 'video') qs.set('search_type', params.search_type)
  if (params.conn_id) qs.set('conn_id', params.conn_id)
  return request(`/bilibili/search?${qs}`)
}

/** 获取评论列表 */
export const getBiliComments = (bvid: string, options?: { page?: number; page_size?: number; sort?: number; offset?: string; conn_id?: string }) => {
  const qs = new URLSearchParams()
  qs.set('bvid', bvid)
  if (options?.page) qs.set('page', String(options.page))
  if (options?.page_size) qs.set('page_size', String(options.page_size))
  if (options?.sort !== undefined) qs.set('sort', String(options.sort))
  if (options?.offset) qs.set('offset', options.offset)
  if (options?.conn_id) qs.set('conn_id', options.conn_id)
  return request(`/bilibili/comments?${qs}`)
}

/** 发送评论 */
export const sendBiliComment = (body: { bvid: string; message: string; parent?: number; root?: number }, connId?: string) => {
  const qs = new URLSearchParams()
  if (connId) qs.set('conn_id', connId)
  return request(`/bilibili/comment/send?${qs}`, { method: 'POST', body: JSON.stringify(body) })
}

/** 视频投稿 - 预检查 */
export const biliVideoPrecheck = (formData: FormData, connId?: string) => {
  let url = '/bilibili/video/precheck'
  if (connId) url += `?conn_id=${encodeURIComponent(connId)}`
  return request(url, { method: 'POST', body: formData, headers: {} as any })
}

/** 视频投稿 - 提交信息 */
export const biliVideoSubmit = (
  body: { title: string; desc?: string; tags?: string[]; tid?: number; copyright?: number; source?: string; cover?: string },
  connId?: string,
) => {
  const qs = new URLSearchParams()
  if (connId) qs.set('conn_id', connId)
  return request(`/bilibili/submit?${qs}`, { method: 'POST', body: JSON.stringify(body) })
}

/** 发布专栏文章 */
export const publishBiliArticle = (
  body: { title: string; content: string; summary?: string; tags?: string[]; category?: number; image_urls?: string[] },
  connId?: string,
) => {
  const qs = new URLSearchParams()
  if (connId) qs.set('conn_id', connId)
  return request(`/bilibili/article/publish?${qs}`, { method: 'POST', body: JSON.stringify(body) })
}

/** 发布动态 */
export const publishBiliDynamic = (
  body: { content: string; images?: string[]; type?: number },
  connId?: string,
) => {
  const qs = new URLSearchParams()
  if (connId) qs.set('conn_id', connId)
  return request(`/bilibili/dynamic/publish?${qs}`, { method: 'POST', body: JSON.stringify(body) })
}

// ===== Platform Connections（平台连接器）=====

export interface PlatformConnectionResponse {
  id: string
  platform: string
  name: string
  auth_type: string
  status: string
  description: string
  last_used: string | null
  last_tested: string | null
  created_at: string
  has_credentials: boolean
  error_message: string | null
  account_id?: string | null
  account_name?: string | null
  account_avatar?: string | null
  account_url?: string | null
  acquisition_method?: string
  has_cookie_content?: boolean
  domains?: string | null
  test_url?: string | null
}

/** 获取支持的平台和认证类型 */
export const getSupportedPlatforms = () => request('/platforms/supported')

/** 列出所有平台连接 */
export const listPlatformConnections = () => request('/platforms')

// ===== Telegram（MTProto 登录 + 频道能力）=====
//
// ⚠️ Telegram 的登录**不是 cookie/扫码**，是多步状态机：
//     api_id/api_hash → 手机号 → 验证码 →（可选）两步验证密码
// 所以单独一组接口，不并进 /platforms 的通用连接流程。
//
// ⚠️ 但**公开频道不需要登录**（t.me/s，含频道内 `?q=` 搜索）——
// 这组接口只为「已加入搜索 / 我的频道 / 私有频道」。

export interface TelegramStatusResponse {
  has_credentials: boolean
  has_session: boolean
  logged_in: boolean
  username: string
  display_name: string
  user_id: number
  api_id: string
  needs_password: boolean
  error?: string
}

/** 查询 Telegram 登录状态（未登录是正常状态，不会报错） */
export const getTelegramStatus = () =>
  request('/telegram/status') as Promise<TelegramStatusResponse>

/** 第一步：发送验证码（需要 api_id / api_hash / phone） */
export const telegramSendCode = (data: { api_id: string; api_hash: string; phone: string }) =>
  request('/telegram/auth/send-code', {
    method: 'POST',
    body: JSON.stringify(data),
  }) as Promise<{ ok: boolean; phone_code_hash: string }>

/** 第二步：提交验证码（账号开了两步验证时再带 password） */
export const telegramSignIn = (data: { code: string; password?: string }) =>
  request('/telegram/auth/sign-in', {
    method: 'POST',
    body: JSON.stringify(data),
  }) as Promise<{ ok: boolean; username?: string; needs_password?: boolean; message?: string }>

/** 退出 Telegram 登录 */
export const telegramLogout = () =>
  request('/telegram/auth/logout', { method: 'POST' }) as Promise<{ ok: boolean; deleted: boolean }>

/** 我加入的频道（需登录；未登录返回 401） */
export const getTelegramChannels = (limit = 100) =>
  request(`/telegram/channels?limit=${limit}`) as Promise<{
    success: boolean
    total: number
    channels: Array<{
      id: string; username: string; title: string; subscribers: number
      is_channel: boolean; is_group: boolean; url: string
    }>
  }>

/** 我的收藏夹 Saved Messages（需登录；未登录返回 401）
 *
 * ⚠️ 与 `getTelegramChannels`（我的频道）是**两件不同的事**：
 *   · 我的频道 = 我加入的频道/群组（`iter_dialogs`）
 *   · 我的收藏 = 客户端里那个固定的 Saved Messages 对话（`get_messages('me')`）
 * 收藏夹不是你加入的频道，所以不会出现在频道列表里 —— 两者都要有。
 */
export const getTelegramSaved = (limit = 50, keyword = '') =>
  request(
    `/telegram/saved?limit=${limit}&keyword=${encodeURIComponent(keyword)}`,
  ) as Promise<{
    success: boolean
    total: number
    keyword: string
    messages: Array<{
      id: string; text: string; html: string; date: string
      views: number; images: string[]; video: string
      is_saved: boolean; url: string
    }>
  }>

/** 公开频道信息 + 消息（免登录） */
export const getTelegramChannel = (channel: string, limit = 20, keyword = '') =>
  request(
    `/telegram/channel?channel=${encodeURIComponent(channel)}&limit=${limit}&keyword=${encodeURIComponent(keyword)}`,
  ) as Promise<{
    success: boolean
    channel: { title: string; username: string; subscribers: number; description: string; avatar: string }
    total: number
    messages: Array<{
      id: string; channel: string; text: string; html: string; date: string
      views: number; images: string[]; video: string; video_cover: string
      duration: number; forward_from: string; type: string; url: string
    }>
  }>

// ===== 统一平台体检（所有平台一个入口）=====
//
// ⚠️ 原来体检是各平台各写一份接口（B站/抖音/小红书），
// 而**前端只接了 B站那个** —— 用户看到"为什么只有 B站有体检按钮"。
// 这个统一入口用"最小搜索探针"（真搜一次），覆盖所有平台，
// 包括免登录的 YouTube/Telegram（它们的体检有意义：VPN 断了就搜不到）。

export interface PlatformHealthCheck {
  key: string
  label: string
  ok: boolean
  message: string
  data?: Record<string, any>
}

export interface PlatformHealthResponse {
  success: boolean
  data?: {
    platform: string
    ready: boolean
    needs_login: boolean
    checks: Record<string, PlatformHealthCheck>
  }
}

/** 对任意平台做体检（真搜一次，耗时取决于平台） */
export const getPlatformHealth = (platform: string, connId = '', keyword = '') => {
  const qs = new URLSearchParams()
  if (connId) qs.set('conn_id', connId)
  if (keyword) qs.set('keyword', keyword)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return request(`/platforms/${platform}/health${suffix}`) as Promise<PlatformHealthResponse>
}

// ===== 连接启用/停用 =====
//
// ⚠️ 与"删除"的区别：**停用保留凭证**，随时能启用回来。
// 典型场景：平台风控期（如小红书 461）想停一阵，避免反复触发
// （重试会升级为更长的封禁）。
//
// 停用后 `resolve_connection` 不再返回该连接的凭证 ——
// 包括"conn_id 失效回退到最新连接"那条兜底路径也会跳过它。

// ===== 统一评论接口（所有平台一个入口）=====
//
// ⚠️ 原来评论只有 B站有（`/api/v1/bilibili/comments`），
// 前端的评论 tab 也只在 B站分支渲染 —— 其它平台点「评论」是空白。
// 统一入口让未实现的平台返回 **501 + 具体原因**，
// 而不是空列表（"没实现" ≠ "这条没评论"）。

/** 平台**历史健康度**统计（成功率/耗时）—— 与"体检"不同：
 *
 *  · 体检 `/platforms/{p}/health` → **实时探针**：现在能不能用
 *  · 本接口                      → **历史统计**：最近稳不稳
 */
export const getPlatformStats = (platform: string, hours = 24) =>
  request(`/platforms/${platform}/stats?hours=${hours}`) as Promise<{
    success: boolean
    data?: {
      platform: string
      window_hours: number
      total: number
      success: number
      failed: number
      success_rate: number
      avg_duration_ms: number
      p95_duration_ms: number
      by_action: Array<{
        action: string
        total: number
        success: number
        failed: number
        success_rate: number
      }>
      last_error: string
      last_error_at: number
      /** ⚠️ 样本太少时**不要**下"稳定/不稳定"的结论 */
      sample_sufficient: boolean
    }
    message: string
  }>

/** 取某条内容的评论（目前仅 B站可用；其它平台返回 501 + 原因）
 *
 * `parent_id`：传了就取**那条评论的子回复**（楼中楼）。
 */
export const getComments = (params: {
  platform: string
  item_id: string
  page?: number
  page_size?: number
  sort?: number
  offset?: string
  conn_id?: string
  /** 取某条评论的子回复（传父评论 id） */
  parent_id?: string
}) => {
  const qs = new URLSearchParams()
  qs.set('platform', params.platform)
  qs.set('item_id', params.item_id)
  if (params.page) qs.set('page', String(params.page))
  if (params.page_size) qs.set('page_size', String(params.page_size))
  if (params.sort !== undefined) qs.set('sort', String(params.sort))
  if (params.offset) qs.set('offset', params.offset)
  if (params.conn_id) qs.set('conn_id', params.conn_id)
  if (params.parent_id) qs.set('parent_id', params.parent_id)
  return request(`/comments?${qs.toString()}`) as Promise<{
    success: boolean
    data?: {
      platform: string
      item_id: string
      total: number
      comments: Array<Record<string, any>>
      has_more: boolean
      next_offset: string
    }
    message: string
  }>
}

/** 停用连接（风控冷却等）。`reason` 会记进备注留档。 */
export const disablePlatformConnection = (connId: string, reason = '') =>
  request(`/platforms/${connId}/disable${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`, {
    method: 'POST',
  }) as Promise<{ success: boolean; message: string; conn_id: string; status: string }>

/** 启用被停用的连接（凭证还在，**不需要重新登录**）。 */
export const enablePlatformConnection = (connId: string) =>
  request(`/platforms/${connId}/enable`, { method: 'POST' }) as Promise<{
    success: boolean; message: string; conn_id: string; status: string
  }>

// ===== 用户查询（抖音 / 小红书 的用户搜索、资料、作品列表）=====
//
// 后端统一成 /users/*?platform=xxx（B站仍用 /bilibili/up/* 那一套）
// 实测：抖音搜索「李子柒」→5657万粉；小红书搜索「美食」→140.9万粉博主。

export interface PlatformUserItem {
  id: string
  name: string
  avatar: string
  platform: string
  followers: number
  following: number
  total_likes: number
  total_videos: number
  desc: string
  verified: boolean
  /** 抖音专用：查资料/作品列表时必须用它（数字 uid 会得到空页面） */
  sec_uid?: string
  /** 小红书：部分接口需要 */
  xsec_token?: string
  /**
   * X 专用：**handle**（用户名，不带 @）。
   *
   * ⚠️ X 查资料/作品只能用 handle（`UserByScreenName`），
   * 而 `id` 是**数字 rest_id** —— 直接传 id 必然查不到
   * （实测：接口返回"未能获取该用户资料"）。
   */
  username?: string
  raw_data?: Record<string, any>
}

export interface PlatformUserVideo {
  id: string
  title: string
  cover: string
  url: string
  type: string
  likes: number
  /**
   * 图集图片直链（2026-10-11 加）。
   *
   * ⚠️ 与搜索页（`/crawler/search`）**同一约定**：
   * 预览/下载只认 `images` + `video_url` 这两个字段
   * （见 `crawler/index.tsx::previewMediaUrls` / `previewVideoUrl`）。
   * 没有就空数组 —— 后端**不兜底**（拿原文链接兜底会让图集被误判成视频）。
   */
  images?: string[]
  /** 视频直链（没有则为空串）。同样不兜底。 */
  video_url?: string
  /**
   * 详情抽屉要用的其余字段（2026-10-11 补）。
   *
   * ⚠️ 用户反馈：点赞的详情比**搜索页**少了「评论 / 分享 / 发布时间」，
   * 平台还显示成「未知」。
   *
   * 根因不是取不到 —— 后端解析器早就解析了这些字段，
   * 是组装响应时**只拷了 likes**，把数据丢在了最后一步。
   *
   * 现在 `/users/likes` 与 `/users/videos` 都会**原样透出**这些字段，
   * 与搜索页的形状一致（搜索页给的是同样的键）。
   */
  comments?: number
  shares?: number
  views?: number
  /**
   * 收藏数（X 的 `bookmark_count`）—— 官方那排数字里的 🔖。
   * 2026-10-11 补：用户对比官方截图发现我们少了这个数。
   */
  collects?: number
  /** 引用数（X 的 `quote_count`）。 */
  quote_count?: number
  /** 发布时间（X 是 RFC2822 字符串；也可能是时间戳/"3天前"）。 */
  create_time?: string
  /** 平台标识（详情抽屉显示平台标签用；缺了会显示「未知」）。 */
  platform?: string
  /** 作者名 */
  author?: string
  /** 正文（`title` 是截断版，这里是完整描述） */
  desc?: string
}

export const searchPlatformUsers = (platform: string, keyword: string, maxResults = 20) =>
  request(
    `/users/search?platform=${encodeURIComponent(platform)}` +
    `&keyword=${encodeURIComponent(keyword)}&max_results=${maxResults}`,
  )

/**
 * 查**自己账号**的资料（不需要传 user_id，用连接里的登录态）。
 * 实测：抖音 粉丝122/作品22；小红书 粉丝195/作品73。
 */
export const getMyPlatformProfile = (platform: string) =>
  request(`/users/me?platform=${encodeURIComponent(platform)}`)

// ============================================================================
// 创作者中心（只有号主能看的运营数据）
// ============================================================================

/**
 * 抖音创作者中心：账号总览（含每日趋势）。
 *
 * ⚠️ 与 `/users/me` 不同 —— 这里的数据**只有号主能看**：
 * 播放量 / 主页访问量 / 作品点赞 / 净增粉丝 / 取关粉丝 / 搜索来源…
 */
export const getDouyinCreatorOverview = (days: 7 | 15 | 30 = 7) =>
  request(`/users/creator/overview?platform=douyin&days=${days}`)

/** 抖音创作者中心：作品列表（含完播率、平均观看时长等深度指标）。 */
export const getDouyinCreatorWorks = (count = 20, maxCursor = 0) =>
  request(
    `/users/creator/works?platform=douyin&count=${count}&max_cursor=${maxCursor}`,
  )

/**
 * 小红书创作服务平台：账号总览。
 *
 * 实测与创作者后台页面完全一致：曝光数 / 观看数 / 封面点击率 /
 * 视频完播率 / 主页访客 / 净涨粉（都带环比）。
 */
export const getXhsCreatorOverview = (period: 'seven' | 'thirty' = 'seven') =>
  request(`/users/creator/xhs/overview?period=${period}`)

/** 小红书创作服务平台：粉丝数据（涨粉/掉粉/总数 + 日趋势）。 */
export const getXhsCreatorFans = (period: 'seven' | 'thirty' = 'seven') =>
  request(`/users/creator/xhs/fans?period=${period}`)

export const getPlatformUserProfile = (
  platform: string,
  opts: { userId?: string; secUid?: string },
) => {
  const sp = new URLSearchParams({ platform })
  if (opts.userId) sp.set('user_id', opts.userId)
  if (opts.secUid) sp.set('sec_uid', opts.secUid)
  return request(`/users/profile?${sp}`)
}

export const getPlatformUserVideos = (
  platform: string,
  opts: { userId?: string; secUid?: string; maxResults?: number },
) => {
  const sp = new URLSearchParams({ platform })
  if (opts.userId) sp.set('user_id', opts.userId)
  if (opts.secUid) sp.set('sec_uid', opts.secUid)
  sp.set('max_results', String(opts.maxResults ?? 20))
  return request(`/users/videos?${sp}`)
}

/**
 * 取**我自己点赞过**的内容（「我的数据」用）。
 *
 * ## ⚠️ 与 `getPlatformUserVideos` 的区别
 *
 * | | 作品列表 | 点赞列表 |
 * |---|---|---|
 * | 内容 | 我**发布**的 | 我**点赞**的 |
 * | 对象 | 任何人 | **只能是自己**（X 的点赞是私密的） |
 *
 * 所以这里**故意不传 user_id** —— 后端只认连接自己的账号。
 *
 * ## 翻页
 *
 * `cursor` 传上一页返回的 `next_cursor` 即可拿下一页；
 * 返回里的 `has_more=false`（或 `next_cursor` 为空）表示**到底了**。
 *
 * 目前只有 X（twitter/x/tw）支持；其他平台后端会返回 **501**
 * （不是空列表 —— 空列表会被误读成「我没点过赞」）。
 */
export const getMyPlatformLikes = (
  platform: string,
  opts: { maxResults?: number; cursor?: string } = {},
) => {
  const sp = new URLSearchParams({ platform })
  sp.set('max_results', String(opts.maxResults ?? 20))
  if (opts.cursor) sp.set('cursor', opts.cursor)
  return request(`/users/likes?${sp}`)
}

/**
 * 取「**正在关注**」作品流 —— **我关注的账号**发的推文（目前只有 X）。
 *
 * ## 三个"我视角"接口的区别
 *
 * | 接口 | 内容 | 谁发的 |
 * |---|---|---|
 * | `getPlatformUserVideos` | 某个用户的作品 | 指定的人 |
 * | `getMyPlatformLikes` | 我**点赞**的 | 别人（我赞的） |
 * | **`getMyHomeFeed`** | **我关注的人发的** | 我关注的人 |
 *
 * 翻页同 `getMyPlatformLikes`：传上一页的 `next_cursor`。
 * 其他平台后端返回 **501**。
 */
export const getMyHomeFeed = (
  platform: string,
  opts: { maxResults?: number; cursor?: string } = {},
) => {
  const sp = new URLSearchParams({ platform })
  sp.set('max_results', String(opts.maxResults ?? 20))
  if (opts.cursor) sp.set('cursor', opts.cursor)
  return request(`/users/home-feed?${sp}`)
}

/** 获取单个连接详情 */
export const getPlatformConnection = (id: string) => request(`/platforms/${id}`)

/** 创建平台连接 */
export const createPlatformConnection = (data: {
  platform: string
  name: string
  auth_type: string
  credentials?: { [key: string]: any }
  description?: string
  account_name?: string
  account_id?: string
  account_avatar?: string
  account_url?: string
  acquisition_method?: string
  cookie_content?: string
  domains?: string
  test_url?: string
}) => request('/platforms', { method: 'POST', body: JSON.stringify(data) })

/** 更新平台连接 */
export const updatePlatformConnection = (id: string, data: {
  name?: string
  auth_type?: string
  credentials?: { [key: string]: any }
  description?: string
  status?: string
  account_id?: string
  account_name?: string
  account_avatar?: string
  account_url?: string
  cookie_content?: string
  acquisition_method?: string
  domains?: string
  test_url?: string
}) => request(`/platforms/${id}`, { method: 'PUT', body: JSON.stringify(data) })

/** 删除平台连接 */
export const deletePlatformConnection = (id: string) =>
  request(`/platforms/${id}`, { method: 'DELETE' })

/** 测试连接有效性 */
export const testPlatformConnection = (id: string) =>
  request(`/platforms/${id}/test`, { method: 'POST' })

/** 标记为已使用 */
export const markPlatformConnectionUsed = (id: string) =>
  request(`/platforms/${id}/use`, { method: 'POST' })


/** 使用指定连接发布内容到平台 */
  export const publishToPlatform = (connId: string, content: {
    title: string
    body?: string
  content_type: 'video' | 'image' | 'text' | 'article'
  tags?: string[]
  media?: { file_path: string; media_type: string }[]
  target?: { book_id: string; volume_id: string; volume_name?: string; item_id: string }
  dry_run?: boolean
}) => request(`/platforms/${connId}/publish`, {
    method: 'POST',
    body: JSON.stringify(content),
  })

// ===== Cookie Acquisition（Cookie 自动获取）=====

export interface PlaywrightStartResult {
  success: boolean
  session_id: string
  message: string
}

export interface QrcodeGenerateResult {
  success: boolean
  session_id: string
  qr_image_base64: string
  expires_in: number
  message: string
}

export interface AcquisitionSessionStatus {
  session_id: string
  platform: string
  method: string
  status: string
  message: string
  page_url?: string
  created_at?: string
}

export interface AcquisitionWSMessage {
  type: 'status_update' | 'completed' | 'error'
  session_id: string
  status: string
  message: string
  data?: Record<string, any>
  connector_id?: string
  error_message?: string
}

/** 启动 Playwright 浏览器获取 Cookie */
export const playwrightStart = (data: {
  platform: string
  headless?: boolean
  connector_name?: string
  stealth?: boolean
}) => request('/acquire/playwright/start', { method: 'POST', body: JSON.stringify(data) })

/** 列出活跃的 Playwright 会话 */
export const listPlaywrightSessions = () => request('/acquire/playwright/sessions')

/** 取消 Playwright 会话 */
export const cancelPlaywrightSession = (sessionId: string) =>
  request(`/acquire/playwright/${sessionId}/cancel`, { method: 'POST' })

/** 生成登录二维码 */
export const qrcodeGenerate = (data: {
  platform: string
  connector_name?: string
}) => request('/acquire/qrcode/generate', { method: 'POST', body: JSON.stringify(data) })

/** 轮询扫码状态 */
export const getQrcodeStatus = (sessionId: string) =>
  request(`/acquire/qrcode/${sessionId}/status`)

/** 刷新过期二维码 */
export const refreshQrcode = (sessionId: string) =>
  request(`/acquire/qrcode/${sessionId}/refresh`, { method: 'POST' })

/** 获取平台连接的 Cookie 内容 */
export const getConnectionCookieContent = (connId: string) =>
  request(`/platforms/${connId}/cookie-content`)

/** 保存平台连接的 Cookie 内容 */
export const saveConnectionCookieContent = (connId: string, content: string) =>
  request(`/platforms/${connId}/cookie-content`, { method: 'POST', body: JSON.stringify({ content }) })

// ===== Story =====
export const generateStory = (data: { topic: string; style: string; num_scenes: number }) =>
  request('/story/generate', { method: 'POST', body: JSON.stringify(data) })

export const saveStoryCharacters = (data: { story_id: string; characters: any[]; save_to_library: boolean }) =>
  request('/story/characters', { method: 'POST', body: JSON.stringify(data) })

export const generateStoryPortrait = (data: { story_id: string; character_name: string; appearance: string; costume_hint: string; style_hint: string; generate_multi_view: boolean }) =>
  request('/story/portrait', { method: 'POST', body: JSON.stringify(data) })

export const getStory = (storyId: string) => request(`/story/${storyId}`)

// ===== Creative Projects =====
export const listCreativeProjects = (params?: {
  limit?: number
  offset?: number
  status?: string
  projectType?: string
}) => {
  const sp = new URLSearchParams()
  if (params?.limit) sp.set('limit', String(params.limit))
  if (params?.offset) sp.set('offset', String(params.offset))
  if (params?.status) sp.set('status', params.status)
  if (params?.projectType) sp.set('project_type', params.projectType)
  const qs = sp.toString()
  return request(`/creative-projects${qs ? `?${qs}` : ''}`)
}

export const createCreativeProject = (data: {
  title?: string
  idea?: string
  project_type?: string
  production_profile?: string
  source_type?: string
  source_ref?: Record<string, any>
  settings?: Record<string, any>
  metadata?: Record<string, any>
  character_id?: string
}) => request('/creative-projects', { method: 'POST', body: JSON.stringify(data) })

export const listCreativeProjectProfiles = () => request('/creative-projects/profiles')

export const createCreativeProjectFromNovel = (data: {
  asset_id: string
  chapter_ids?: string[]
  chapter_indices?: number[]
  title?: string
  project_type?: string
  production_profile?: string
}) => request('/creative-projects/from-novel', { method: 'POST', body: JSON.stringify(data) })

export const getCreativeProject = (projectId: string) =>
  request(`/creative-projects/${projectId}`)

export const updateCreativeProject = (projectId: string, data: Record<string, any>) =>
  request(`/creative-projects/${projectId}`, { method: 'PATCH', body: JSON.stringify(data) })

export const getCreativeProjectCanvas = (projectId: string) =>
  request(`/creative-projects/${projectId}/canvas`)

export const saveCreativeProjectCanvas = (projectId: string, data: Record<string, any>) =>
  request(`/creative-projects/${projectId}/canvas`, { method: 'PUT', body: JSON.stringify(data) })

export const listCanvasDocuments = (params?: Record<string, any>) => {
  const sp = new URLSearchParams()
  if (params?.project_id) sp.set('project_id', params.project_id)
  return request(`/canvas/documents${sp.toString() ? `?${sp}` : ''}`)
}

export const createCanvasDocument = (document: any) =>
  request('/canvas/documents', { method: 'POST', body: JSON.stringify({ document }) })

export const saveCanvasDocument = (documentId: string, document: any) =>
  request(`/canvas/documents/${documentId}`, { method: 'PUT', body: JSON.stringify({ document }) })

export const deleteCanvasDocument = (documentId: string) =>
  request(`/canvas/documents/${documentId}`, { method: 'DELETE' })

export const saveCanvasImageAsset = (data: {
  image_data_url: string
  title?: string
  canvas_document_id?: string
  canvas_node_id?: string
  source_node_id?: string
  source_asset_id?: string
  operation?: string
  width?: number
  height?: number
  format?: string
  parameters?: Record<string, unknown>
}) => request('/canvas/assets/image', { method: 'POST', body: JSON.stringify(data) })

// ===== Image Prompt Reference Library =====

export interface ImagePromptSource {
  id: string
  name: string
  repo_url: string
  raw_base_url: string
  raw_path: string
  parser: string
  category: string
  enabled: boolean
  sync_status: string
  last_synced_at?: string | null
  error?: string
  metadata?: Record<string, any>
  model_group?: string
}

export interface ImagePromptReference {
  id: string
  source_id: string
  external_id: string
  title: string
  prompt: string
  negative_prompt?: string
  cover_url?: string
  preview_markdown?: string
  tags: string[]
  category: string
  source_url?: string
  model_hint?: string
  model_group?: string
  needs_reference_image?: boolean
  language?: string
  metadata?: Record<string, any>
  english_prompt?: string
  chinese_prompt?: string
  source_name?: string
  detail_url?: string
  image_items?: Array<Record<string, any>>
  view_count?: number
  like_count?: number
  copy_count?: number
  generation_examples?: Array<Record<string, any>>
  model_variants?: Array<{ provider?: string; model?: string; count?: number }>
  remote_created_at?: string
  remote_updated_at?: string
  created_at?: string | null
  updated_at?: string | null
}

export const listImagePromptSources = (params?: { includeDisabled?: boolean }) => {
  const sp = new URLSearchParams()
  if (params?.includeDisabled) sp.set('include_disabled', 'true')
  const qs = sp.toString()
  return request(`/image-prompts/sources${qs ? `?${qs}` : ''}`)
}

export const refreshImagePromptSources = (sourceId?: string, options?: { forceRemote?: boolean }) =>
  request('/image-prompts/sources/refresh', {
    method: 'POST',
    body: JSON.stringify({ source_id: sourceId || null, force_remote: Boolean(options?.forceRemote) }),
  })

export const searchImagePromptReferences = (params?: {
  keyword?: string
  tag?: string
  category?: string
  sourceId?: string
  modelGroup?: string
  page?: number
  pageSize?: number
}) => {
  const sp = new URLSearchParams()
  if (params?.keyword) sp.set('keyword', params.keyword)
  if (params?.tag) sp.set('tag', params.tag)
  if (params?.category) sp.set('category', params.category)
  if (params?.sourceId) sp.set('source_id', params.sourceId)
  if (params?.modelGroup) sp.set('model_group', params.modelGroup)
  if (params?.page) sp.set('page', String(params.page))
  if (params?.pageSize) sp.set('page_size', String(params.pageSize))
  const qs = sp.toString()
  return request(`/image-prompts/references${qs ? `?${qs}` : ''}`)
}

export const getImagePromptReference = (referenceId: string) =>
  request(`/image-prompts/references/${encodeURIComponent(referenceId)}`)

export const createUserImagePromptReference = (data: {
  prompt: string
  title?: string
  negative_prompt?: string
  provider?: string
  model?: string
  asset_id?: string
  generation_mode?: 'text_to_image' | 'image_to_image'
  size?: string
  seed?: number
  tags?: string[]
}) => request('/image-prompts/references', { method: 'POST', body: JSON.stringify(data) })

export const saveImagePromptReferenceAsAsset = (referenceId: string) =>
  request(`/image-prompts/references/${encodeURIComponent(referenceId)}/save-as-asset`, { method: 'POST' })

export const deleteCreativeProject = (projectId: string) =>
  request(`/creative-projects/${projectId}`, { method: 'DELETE' })

export const fillCreativeProjectDemoData = (projectId: string, data: { overwrite?: boolean } = {}) =>
  request(`/creative-projects/${projectId}/fill-demo-data`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const syncCreativeProjectBible = (projectId: string, data: { overwrite?: boolean } = {}) =>
  request(`/creative-projects/${projectId}/sync-project-bible`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const generateCharacterPortrait = (
  characterId: string,
  data: {
    prompt: string
    negative_prompt?: string
    provider?: string
    model?: string
    size?: string
    n?: number
    reference_images?: string[]
  },
) =>
  request(`/characters/${characterId}/portrait/generate`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const generateCreativeProjectOutline = (
  projectId: string,
  data: { idea?: string; provider?: string; model?: string; template_id?: string } = {},
) =>
  request(`/creative-projects/${projectId}/generate-outline`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const generateCreativeProjectChapterPlan = (
  projectId: string,
  data: { chapter_count?: number; append_existing?: boolean; provider?: string; model?: string; template_id?: string } = {},
) =>
  request(`/creative-projects/${projectId}/generate-chapter-plan`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const generateCreativeProjectScript = (
  projectId: string,
  data: { chapter_number: number; provider?: string; model?: string; template_id?: string },
) =>
  request(`/creative-projects/${projectId}/generate-script`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const generateCreativeProjectChapterOutline = (
  projectId: string,
  data: { chapter_number: number; provider?: string; model?: string; template_id?: string },
) =>
  request(`/creative-projects/${projectId}/generate-chapter-outline`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const regenerateCreativeProjectChapterOutlineScenes = (
  projectId: string,
  data: { content_id: string; provider?: string; model?: string; template_id?: string },
) =>
  request(`/creative-projects/${projectId}/regenerate-chapter-outline-scenes`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const generateCreativeProjectNovelBody = (
  projectId: string,
  data: { chapter_number: number; content_id?: string; provider?: string; model?: string; template_id?: string },
) =>
  request(`/creative-projects/${projectId}/generate-novel-body`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const refineCreativeProjectNovelBody = (
  projectId: string,
  data: { content_id: string; instruction: string; provider?: string; model?: string; template_id?: string },
) =>
  request(`/creative-projects/${projectId}/refine-novel-body`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const splitCreativeProjectComicPages = (
  projectId: string,
  data: { chapter_number: number; content_id?: string; page_count?: number; visual_style?: string; provider?: string; model?: string; template_id?: string },
) =>
  request(`/creative-projects/${projectId}/split-comic-pages`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const generateCreativeProjectStoryboard = (
  projectId: string,
  data: { content_id: string; provider?: string; model?: string; template_id?: string },
) =>
  request(`/creative-projects/${projectId}/generate-storyboard`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const matchCreativeProjectReferenceAssets = (
  projectId: string,
  data: { content_id: string; provider?: string; model?: string },
) =>
  request(`/creative-projects/${projectId}/match-reference-assets`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export type PrevisScene = {
  id: string
  project_id: string | null
  storyboard_content_id: string | null
  panel_number: number | null
  title: string
  revision: number
  scene: Record<string, any>
  created_at: string
  updated_at: string
}

export const listPrevisScenes = (params: {
  projectId?: string
  storyboardContentId?: string
  panelNumber?: number
} = {}) => {
  const search = new URLSearchParams()
  if (params.projectId) search.set('project_id', params.projectId)
  if (params.storyboardContentId) search.set('storyboard_content_id', params.storyboardContentId)
  if (params.panelNumber !== undefined) search.set('panel_number', String(params.panelNumber))
  const query = search.toString()
  return request(`/previs/scenes${query ? `?${query}` : ''}`) as Promise<{ success: boolean; data: PrevisScene[]; total: number }>
}

export const createPrevisScene = (data: {
  project_id?: string
  storyboard_content_id?: string
  panel_number?: number
  title?: string
  scene?: Record<string, any>
}) => request('/previs/scenes', { method: 'POST', body: JSON.stringify(data) }) as Promise<{ success: boolean; data: PrevisScene }>

export async function getOrCreatePrevisScene(params: {
  projectId: string
  storyboardContentId: string
  panelNumber: number
  title?: string
}): Promise<PrevisScene> {
  const listed = await listPrevisScenes(params)
  if (listed.data?.[0]) return listed.data[0]
  try {
    const created = await createPrevisScene({
      project_id: params.projectId,
      storyboard_content_id: params.storyboardContentId,
      panel_number: params.panelNumber,
      title: params.title || `分镜 ${params.panelNumber} · 3D 预演`,
    })
    return created.data
  } catch (error: any) {
    if (error?.status !== 409) throw error
    const retried = await listPrevisScenes(params)
    if (!retried.data?.[0]) throw error
    return retried.data[0]
  }
}

export const getPrevisScene = (sceneId: string) =>
  request(`/previs/scenes/${encodeURIComponent(sceneId)}`) as Promise<{ success: boolean; data: PrevisScene }>

/** 初稿的一条默认值说明：哪个字段、取了什么、为什么。 */
export interface PrevisDraftDefault {
  field: string
  value: unknown
  reason: string
}

/**
 * 分镜格 → 预演初稿（**只读**，不落库）。
 *
 * `proposed_scene` 是服务端把草案应用一遍后的场景，供幽灵预览直接渲染——客户端**不再实现
 * 一份"应用操作"的逻辑**（两份实现必然漂移，而且"看到的"和"落库的"会不一致）。
 * `scene_revision` 是生成草案时服务端的场景版本：与本地 `scene.revision` 不一致时，
 * 说明本地有未保存改动或场景已被他人改动，必须拦住确认。
 */
export interface PrevisDraft {
  success: boolean
  scene_id: string
  panel_number: number
  read_only: boolean
  scene_revision: number
  proposed_scene: Record<string, any>
  operations: Array<{ type: string; targetId?: string; payload?: Record<string, any>; summary?: string }>
  defaults: PrevisDraftDefault[]
  warnings: string[]
  rejected: Array<{ index: number; type: string; reason: string }>
  summary: Record<string, any>
}

export const draftPrevisScene = (sceneId: string) =>
  request(`/previs/scenes/${encodeURIComponent(sceneId)}/draft`, {
    method: 'POST',
  }) as Promise<PrevisDraft>

export const savePrevisScene = (sceneId: string, data: {
  expected_revision: number
  title?: string
  scene?: Record<string, any>
}) =>
  request(`/previs/scenes/${encodeURIComponent(sceneId)}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  }) as Promise<{ success: boolean; data: PrevisScene }>

/**
 * 一条可复用的预演动作 / 姿势。
 *
 * `carrier` 决定它能驱动谁：`params` 驱动程序化人形（16 个关节通道）、
 * `transform` 驱动任意对象（位置/旋转/缩放，**不需要骨骼**）、`bone` 是骨骼型动作。
 * `license_status` 为 `unverified` 只表示"未记录许可"，不等于不能使用。
 */
export interface PrevisMotion {
  id: string
  slug: string
  name: string
  carrier: 'params' | 'transform' | 'bone' | string
  skeleton: string | null
  category: string
  tags: string[]
  fps: number
  frame_count: number
  duration_seconds: number
  loopable: boolean
  channels: string[]
  recommended_speed_mps: number | null
  origin: string
  license: string | null
  license_url: string | null
  license_status: 'recorded' | 'unverified' | string
  file_path: string | null
  /** 逐通道关键帧；仅 `includePayload=true` 时下发，避免清单体积随动作数放大 */
  payload?: {
    channels: Record<string, [number, number][]>
    stride_meters?: number
    steps_per_cycle?: number
  }
}

/**
 * 预演动作清单（前端选择器与 AI 的"先查后引"同源）。
 *
 * 默认**不下发曲线**：清单是给人挑、给 AI 看的，只有真要驱动某个对象时才需要逐通道数据。
 */
export const listPrevisMotions = (
  params: { carrier?: string; skeleton?: string; category?: string; tag?: string; includePayload?: boolean } = {},
) => {
  const search = new URLSearchParams()
  if (params.carrier) search.set('carrier', params.carrier)
  if (params.skeleton) search.set('skeleton', params.skeleton)
  if (params.category) search.set('category', params.category)
  if (params.tag) search.set('tag', params.tag)
  if (params.includePayload) search.set('include_payload', 'true')
  const query = search.toString()
  return request(`/previs/motions${query ? `?${query}` : ''}`) as Promise<{
    success: boolean
    motions: PrevisMotion[]
    total: number
  }>
}

/** 预演截图回流结果。`linked=false` 表示资产已入库但分镜关联失败，可用 `retry_hint` 的方式重试。 */
export interface PrevisCaptureResult {
  asset_id: string
  project_id: string
  content_id: string
  role: string
  relation: string
  provenance: Record<string, any>
  linked: boolean
  link_error: string | null
  retry_hint: string
}

/** dataURL → Blob。截图与批量帧共用同一条 base64 解码，避免两处各写一份。 */
const dataUrlToBlob = (dataUrl: string): Blob => {
  const [meta, base64] = dataUrl.split(',')
  const mime = /:(.*?);/.exec(meta || '')?.[1] || 'image/png'
  const binary = atob(base64 || '')
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type: mime })
}

const mimeExtension = (mime: string) => (mime === 'image/webp' ? 'webp' : mime === 'image/jpeg' ? 'jpg' : 'png')

/**
 * 把预演台当前机位的截图回流到 Asset Hub 并关联分镜面板。
 *
 * 走 multipart 而不是 JSON：截图 base64 可达数 MB，塞进 JSON 会显著放大请求体。
 */
export const capturePrevisScene = (
  sceneId: string,
  params: { dataUrl: string; cameraId?: string; frame?: number },
) => {
  const blob = dataUrlToBlob(params.dataUrl)
  const form = new FormData()
  form.append('file', blob, `previs-capture.${mimeExtension(blob.type)}`)
  form.append('camera_id', params.cameraId || '')
  form.append('frame', String(params.frame ?? 0))
  return request(`/previs/scenes/${encodeURIComponent(sceneId)}/capture`, {
    method: 'POST',
    body: form,
  }) as Promise<{ success: boolean; data: PrevisCaptureResult }>
}

/** 一帧采集结果：`frame` 是它在时间轴上的真实帧号（不一定等于数组下标）。 */
export interface PrevisExportedFrame {
  frame: number
  dataUrl: string
}

export interface PrevisExportOptions {
  frames: PrevisExportedFrame[]
  cameraId?: string
  fps?: number
  step?: number
}

const buildPrevisExportForm = (params: PrevisExportOptions) => {
  const form = new FormData()
  params.frames.forEach(item => {
    // 文件名只用于让服务端按上传顺序落盘（ffmpeg 读序列要求编号连续）；
    // 真实帧号由 start_frame + step 在服务端推导，不靠文件名猜。
    form.append('files', dataUrlToBlob(item.dataUrl), `previs-frame-${String(item.frame).padStart(5, '0')}.jpg`)
  })
  form.append('camera_id', params.cameraId || '')
  form.append('fps', String(params.fps ?? 24))
  form.append('step', String(params.step ?? 1))
  form.append('start_frame', String(params.frames[0]?.frame ?? 0))
  return form
}

/**
 * 批量参考帧导出（ZIP）。
 *
 * 不走统一 `request`：那条路按 JSON/text 解析响应体，而这里要的是二进制 ZIP。
 * 帧数与时长由服务端放在响应头里返回，调用方可直接用来提示，不必解压。
 */
export const exportPrevisFrames = async (sceneId: string, params: PrevisExportOptions) => {
  const response = await fetch(`${BASE}/previs/scenes/${encodeURIComponent(sceneId)}/export-frames`, {
    method: 'POST',
    body: buildPrevisExportForm(params),
  })
  if (!response.ok) {
    const text = await response.text()
    let detail = text
    try {
      const parsed = JSON.parse(text)
      detail = parsed?.detail ?? parsed?.message ?? text
    } catch {
      // 非 JSON 错误体：原样当详情用，不要吞成"未知错误"
    }
    const error = new Error(detail || `HTTP ${response.status}`)
    ;(error as any).status = response.status
    throw error
  }
  return {
    blob: await response.blob(),
    frameCount: Number(response.headers.get('X-Previs-Frame-Count') || params.frames.length),
    durationSeconds: Number(response.headers.get('X-Previs-Duration-Seconds') || 0),
  }
}

/** 服务端合成任务回执。视频在任务完成后进入素材库，任务进度去任务中心看。 */
export interface PrevisExportVideoResult {
  task_id: string
  export_id: string
  scene_id: string
  scene_revision: number
  frame_count: number
  fps: number
  duration_seconds: number
  status: string
  message: string
}

/**
 * 服务端合成预演视频（真 24fps）。
 *
 * 刻意不用浏览器实时录制：`MediaRecorder` 按墙上时钟打时间戳，视口稳定不了 24fps
 * 就会录出时长漂移的视频；这里逐帧都来自指定帧号，帧率由服务端固定。
 */
export const exportPrevisVideo = (sceneId: string, params: PrevisExportOptions) =>
  request(`/previs/scenes/${encodeURIComponent(sceneId)}/export-video`, {
    method: 'POST',
    body: buildPrevisExportForm(params),
  }) as Promise<{ success: boolean; data: PrevisExportVideoResult }>

/**
 * 校验一批操作并给出差异预览（**只读**）。
 *
 * 用途：把"助手提出的方案"变成预演台里的幽灵预览。校验逻辑在后端只有一份
 * （`services/previs/operations.py`），前端不在浏览器里复刻一遍——两份实现迟早不一致。
 */
export const previewPrevisOperations = (
  sceneId: string,
  params: { operations: unknown[]; expectedRevision: number },
) =>
  request(`/previs/scenes/${encodeURIComponent(sceneId)}/preview-operations`, {
    method: 'POST',
    body: JSON.stringify({
      operations: params.operations,
      expected_revision: params.expectedRevision,
    }),
  }) as Promise<{ success: boolean; data: Record<string, any> }>

/**
 * **服务端无头渲染**并合成预演视频（不占用浏览器）。
 *
 * 与 `exportPrevisVideo` 的区别：那条要把浏览器渲好的帧传上去，所以必须占着标签页、
 * 关掉页面就中断；这条只把"帧范围"告诉服务端，渲染由后端用无头 Chrome 完成。
 * 代价是分辨率固定（`PREVIS_RENDER_VIEWPORT`，默认 1280×720）——同时也是收益：
 * 同一场景在任何机器上渲出同样尺寸的帧。
 */
export const exportPrevisVideoHeadless = (
  sceneId: string,
  params: { startFrame: number; endFrame: number; step?: number; fps?: number; background?: string; cameraId?: string },
) => {
  const form = new FormData()
  form.append('start_frame', String(params.startFrame))
  form.append('end_frame', String(params.endFrame))
  form.append('step', String(params.step ?? 1))
  form.append('fps', String(params.fps ?? 24))
  form.append('background_color', params.background || '')
  form.append('camera_id', params.cameraId || '')
  return request(`/previs/scenes/${encodeURIComponent(sceneId)}/export-video-headless`, {
    method: 'POST',
    body: form,
  }) as Promise<{ success: boolean; data: PrevisExportVideoResult }>
}

export const listCreativeProjectContents = (
  projectId: string,
  contentType?: string,
  options: { includeHistory?: boolean; contentTypes?: string[]; chapterNumber?: number; summary?: boolean } = {},
) => {
  const params = new URLSearchParams()
  if (contentType) params.set('content_type', contentType)
  if (!contentType && options.contentTypes?.length) params.set('content_types', options.contentTypes.join(','))
  if (options.chapterNumber) params.set('chapter_number', String(options.chapterNumber))
  if (options.includeHistory) params.set('include_history', 'true')
  if (options.summary) params.set('summary', 'true')
  const qs = params.size ? `?${params.toString()}` : ''
  return request(`/creative-projects/${projectId}/contents${qs}`)
}

export const updateCreativeProjectContent = (
  projectId: string,
  contentId: string,
  data: {
    title?: string
    data?: Record<string, any>
    text_content?: string
    is_locked?: boolean
  },
) =>
  request(`/creative-projects/${projectId}/contents/${contentId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })

export const saveCreativeProjectContentPackage = (
  projectId: string,
  packageData: Record<string, any>,
  sourceContentId?: string,
) =>
  request(`/creative-projects/${projectId}/content-package`, {
    method: 'PUT',
    body: JSON.stringify({ package: packageData, source_content_id: sourceContentId }),
  })

export const planCreativeProjectContentPackage = (
  projectId: string,
  data: { topic: string; brief?: string; item_count?: number; prompt_only?: boolean; provider?: string; model?: string },
) => request(`/creative-projects/${projectId}/content-package/plan`, { method: 'POST', body: JSON.stringify(data) })

/** 生成平台输出（公众号/小红书/短视频/PDF/素材包）。adapters 留空 = 按方案的 output_adapters 全出。 */
export const buildCreativeProjectContentPackageOutputs = (
  projectId: string,
  data: { adapters?: string[]; save?: boolean } = {},
) => request(`/creative-projects/${projectId}/content-package/outputs`, { method: 'POST', body: JSON.stringify(data) })

/** 只重跑一条内容单元；其余条目原样保留，依赖它的平台输出会变为 stale。 */
export const retryCreativeProjectContentPackageItem = (
  projectId: string,
  itemId: string,
  data: { brief?: string; prompt_only?: boolean; provider?: string; model?: string } = {},
) =>
  request(`/creative-projects/${projectId}/content-package/items/${encodeURIComponent(itemId)}/retry`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const listCreativeProjectAssets = (projectId: string) =>
  request(`/creative-projects/${projectId}/assets`)

/**
 * 给漫画页贴字（对白/旁白/拟声字）。
 *
 * 为什么不下在生图里写：模型渲染中文会出乱码，所以生图时气泡留白、对白一律后期贴。
 * `items` 与 skill 的 `page.json` 同构：`box` 是 0~1 相对坐标，与分辨率无关。
 * `dry_run=true` 只校验框位（越界/重叠）不出图——贴字前建议先过一遍。
 * 服务端会把成图登记为**派生资产**，不覆盖原图。
 */
export const overlayCreativeProjectComicPageText = (
  projectId: string,
  itemId: string,
  data: {
    items: Array<Record<string, any>>
    font?: string
    dry_run?: boolean
    save_asset?: boolean
    asset_id?: string
  },
) =>
  request(`/creative-projects/${projectId}/content-package/items/${encodeURIComponent(itemId)}/overlay-text`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

/**
 * 检测漫画页里的空白占位框（模型按"气泡留白"提示词画出来的空泡位置）。
 *
 * 为什么需要：贴字引擎按框算字，"文字塞得下"是真的，但**框位对不对只能靠看**——
 * 手工按缩小预览估坐标很容易放偏，字就跑到气泡外面。这一步先把位置量出来，
 * 编辑器据此自动摆框，人只需要微调。
 *
 * 返回的 `boxes` 是 0~1 相对坐标数组，按从上到下、从左到右（阅读顺序）排序——
 * 正好与该页分格的对白顺序对应，可以逐条预填。
 */
export const detectCreativeProjectComicBlankBoxes = (
  projectId: string,
  itemId: string,
  data: { asset_id?: string; min_fill?: number; min_side_ratio?: number } = {},
) =>
  request(`/creative-projects/${projectId}/content-package/items/${encodeURIComponent(itemId)}/blank-boxes`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const saveCreativeProjectContentAsAsset = (projectId: string, contentId: string) =>
  request(`/creative-projects/${projectId}/contents/${encodeURIComponent(contentId)}/save-as-asset`, {
    method: 'POST',
  })

export const extractCreativeProjectContinuity = (projectId: string, contentId: string) =>
  request(`/creative-projects/${projectId}/contents/${encodeURIComponent(contentId)}/extract-continuity`, {
    method: 'POST',
  })

export type CreativeProjectContinuityCandidate = {
  id: string
  project_id: string
  source_content_id?: string
  source_generation_log_id?: string
  source_kind: string
  source_fingerprint: string
  entity_type: string
  entity_name: string
  claim: string
  evidence_excerpt: string
  evidence_anchor: { chapter_number?: number; paragraph_index?: number; [key: string]: unknown }
  severity: 'info' | 'warning' | 'conflict' | string
  suggested_action: string
  target_fact_type: 'project_bible' | 'world_asset' | string
  status: 'pending' | 'accepted' | 'ignored' | 'merged' | 'superseded' | string
  resolved_fact_id?: string
  resolution_note?: string
  created_at?: string
  updated_at?: string
}

export const listCreativeProjectContinuityCandidates = (
  projectId: string,
  params: { status?: string; sourceContentId?: string; limit?: number } = {},
) => {
  const search = new URLSearchParams()
  if (params.status) search.set('status', params.status)
  if (params.sourceContentId) search.set('source_content_id', params.sourceContentId)
  if (params.limit) search.set('limit', String(params.limit))
  const suffix = search.size ? `?${search.toString()}` : ''
  return request(`/creative-projects/${projectId}/continuity-candidates${suffix}`)
}

export const getCreativeProjectContinuityContextSummary = (projectId: string, generationLogId?: string) =>
  request(`/creative-projects/${projectId}/continuity-candidates/context-summary${generationLogId ? `?generation_log_id=${encodeURIComponent(generationLogId)}` : ''}`)

export const getCreativeProjectNarrativeContextPreview = (projectId: string, chapterNumber: number) =>
  request(`/creative-projects/${projectId}/narrative/context-preview?chapter_number=${chapterNumber}`)

export const getCreativeProjectState = (projectId: string) =>
  request(`/creative-projects/${projectId}/state`)

export const getCreativeProjectStateTimeline = (projectId: string) =>
  request(`/creative-projects/${projectId}/state/timeline`)

export const getCreativeProjectNarrativeHealth = (projectId: string) =>
  request(`/creative-projects/${projectId}/narrative/health`)

export const getCreativeProjectWritingPreflight = (
  projectId: string,
  params: { chapterNumber: number; stage: string; contentId?: string },
) => {
  const search = new URLSearchParams({
    chapter_number: String(params.chapterNumber),
    stage: params.stage,
  })
  if (params.contentId) search.set('content_id', params.contentId)
  return request(`/creative-projects/${projectId}/writing-preflight?${search.toString()}`)
}

export const listCreativeProjectNarrativeRuns = (projectId: string) =>
  request(`/creative-projects/${projectId}/narrative/runs`)

export const controlCreativeProjectNarrativeRun = (
  projectId: string,
  runId: string,
  action: 'pause' | 'resume' | 'retry' | 'cancel',
) => request(`/creative-projects/${projectId}/narrative/runs/${encodeURIComponent(runId)}/${action}`, { method: 'POST' })

export const configureCreativeProjectNarrativeAutopilot = (
  projectId: string,
  data: { enabled: boolean; chapter_numbers?: number[]; max_chapters_per_run?: number; max_consecutive_failures?: number },
) => request(`/creative-projects/${projectId}/narrative/autopilot`, { method: 'PUT', body: JSON.stringify(data) })

export const listCreativeProjectForeshadowing = (
  projectId: string,
  params: { statuses?: string[]; chapterNumber?: number } = {},
) => {
  const search = new URLSearchParams()
  for (const status of params.statuses || []) search.append('status', status)
  if (params.chapterNumber) search.set('chapter_number', String(params.chapterNumber))
  const suffix = search.size ? `?${search.toString()}` : ''
  return request(`/creative-projects/${projectId}/foreshadowing${suffix}`)
}

export const decideCreativeProjectForeshadowing = (
  projectId: string,
  itemId: string,
  action: 'accept' | 'advance' | 'resolve' | 'ignore',
  data: { note?: string; current_chapter?: number } = {},
) => request(`/creative-projects/${projectId}/foreshadowing/${encodeURIComponent(itemId)}/${action}`, {
  method: 'POST',
  body: JSON.stringify(data),
})

export const getCreativeProjectNarrativeGraph = (
  projectId: string,
  params: { nodeTypes?: string[]; chapterNumber?: number; includePending?: boolean } = {},
) => {
  const search = new URLSearchParams()
  for (const nodeType of params.nodeTypes || []) search.append('node_type', nodeType)
  if (params.chapterNumber) search.set('chapter_number', String(params.chapterNumber))
  if (params.includePending) search.set('include_pending', 'true')
  const suffix = search.size ? `?${search.toString()}` : ''
  return request(`/creative-projects/${projectId}/narrative-graph${suffix}`)
}

export const extractCreativeProjectContinuityCandidates = (
  projectId: string,
  contentId: string,
  candidates: Array<Record<string, unknown>> = [],
) => request(`/creative-projects/${projectId}/contents/${encodeURIComponent(contentId)}/continuity-candidates/extract`, {
  method: 'POST',
  body: JSON.stringify({ candidates }),
})

export const resolveCreativeProjectContinuityCandidate = (
  projectId: string,
  candidateId: string,
  action: 'accept' | 'ignore' | 'merge',
  data: { note?: string; merged_fact_id?: string } = {},
) => request(`/creative-projects/${projectId}/continuity-candidates/${encodeURIComponent(candidateId)}/${action}`, {
  method: 'POST',
  body: JSON.stringify(data),
})

export const rewriteCreativeProjectParagraph = (
  projectId: string,
  contentId: string,
  data: { paragraph_index: number; instruction: string; provider?: string; model?: string },
) => request(`/creative-projects/${projectId}/contents/${encodeURIComponent(contentId)}/rewrite-paragraph`, {
  method: 'POST',
  body: JSON.stringify(data),
})

export const listCreativeProjectGenerationLogs = (
  projectId: string,
  params?: { stage?: string; status?: string; limit?: number; offset?: number },
) => {
  const sp = new URLSearchParams()
  if (params?.stage) sp.set('stage', params.stage)
  if (params?.status) sp.set('status', params.status)
  if (params?.limit) sp.set('limit', String(params.limit))
  if (params?.offset) sp.set('offset', String(params.offset))
  const qs = sp.toString()
  return request(`/creative-projects/${projectId}/generation-logs${qs ? `?${qs}` : ''}`)
}

/**
 * 跨项目查询生成日志（支持按 scene / ref_id 过滤）。
 * 典型用法：
 *   - 查角色立绘日志：listGenerationLogsGlobal({ scene: 'character_portrait', ref_id: characterId })
 *   - 查所有角色立绘日志：listGenerationLogsGlobal({ scene: 'character_portrait' })
 */
export const listGenerationLogsGlobal = (
  params?: {
    scene?: string
    ref_id?: string
    stage?: string
    status?: string
    limit?: number
    offset?: number
  },
) => {
  const sp = new URLSearchParams()
  if (params?.scene) sp.set('scene', params.scene)
  if (params?.ref_id) sp.set('ref_id', params.ref_id)
  if (params?.stage) sp.set('stage', params.stage)
  if (params?.status) sp.set('status', params.status)
  if (params?.limit) sp.set('limit', String(params.limit))
  if (params?.offset) sp.set('offset', String(params.offset))
  const qs = sp.toString()
  return request(`/creative-projects/logs/generation${qs ? `?${qs}` : ''}`)
}

export const linkCreativeProjectAsset = (projectId: string, data: {
  asset_id: string
  content_id?: string
  role?: string
  relation?: string
  metadata?: Record<string, any>
}) =>
  request(`/creative-projects/${projectId}/assets`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const syncCreativeProjectCharacters = (projectId: string) =>
  request(`/creative-projects/${projectId}/sync-characters`, {
    method: 'POST',
  })

export const extractCreativeProjectCharacters = (projectId: string, data: {
  provider?: string
  model?: string
  max_characters?: number
  apply?: boolean
  cards?: Array<Record<string, any>>
} = {}) =>
  request(`/creative-projects/${projectId}/extract-characters`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const runCreativeProjectPipeline = (
  projectId: string,
  data: {
    stages?: string[]
    chapters?: number[]
    chapter_count?: number
    page_count?: number
    visual_style?: string
    provider?: string
    model?: string
    template_id?: string
    skip_existing?: boolean
    continue_on_error?: boolean
    match_source_type?: string
  } = {},
) =>
  request(`/creative-projects/${projectId}/run-pipeline`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const runCreativeProjectWriterRoomStep = (
  projectId: string,
  step: string,
  data: {
    chapter_number?: number
    content_id?: string
    instruction?: string
    selected_text?: string
    provider?: string
    model?: string
    template_id?: string
    rehearsal_mode?: 'fast' | 'team'
  } = {},
) =>
  request(`/creative-projects/${projectId}/writer-room/step/${encodeURIComponent(step)}`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const runCreativeProjectWriterRoom = (
  projectId: string,
  data: {
    chapter_number?: number
    steps?: string[]
    content_id?: string
    instruction?: string
    selected_text?: string
    provider?: string
    model?: string
    template_id?: string
    rehearsal_mode?: 'fast' | 'team'
    continue_on_error?: boolean
  } = {},
) =>
  request(`/creative-projects/${projectId}/writer-room/run`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

export const promoteCreativeProjectWriterRoomContent = (
  projectId: string,
  contentId: string,
) =>
  request(`/creative-projects/${projectId}/writer-room/promote`, {
    method: 'POST',
    body: JSON.stringify({ content_id: contentId }),
  })

// ===== 创作项目 → 番茄小说 发布 API =====

/** 设置项目番茄绑定（conn_id / book_id / volume_id / volume_name） */
export const setFanqieBinding = (
  projectId: string,
  data: {
    conn_id: string
    book_id: string
    volume_id: string
    volume_name?: string
  },
) =>
  request(`/creative-projects/${projectId}/fanqie/binding`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

/** 读取项目番茄绑定 */
export const getFanqieBinding = (projectId: string) =>
  request(`/creative-projects/${projectId}/fanqie/binding`)

/** 本地预检项目正文和番茄发布目标，不访问番茄远端。 */
export const previewFanqiePublish = (
  projectId: string,
  params: {
    content_id: string
    item_id?: string
    conn_id?: string
    book_id?: string
    volume_id?: string
    volume_name?: string
  },
) => {
  const query = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value) query.set(key, String(value))
  })
  return request(`/creative-projects/${projectId}/fanqie/publish-preflight?${query.toString()}`)
}

/** 保存章节到番茄草稿。chapters: [{content_id, item_id, chapter_number?, title?}] */
export const publishChapterToFanqie = (
  projectId: string,
  data: {
    conn_id?: string
    book_id?: string
    volume_id?: string
    volume_name?: string
    action?: 'draft'
    chapters: Array<{
      content_id: string
      item_id: string
      chapter_number?: number
      title?: string
    }>
  },
) =>
  request(`/creative-projects/${projectId}/publish-to-fanqie`, {
    method: 'POST',
    body: JSON.stringify(data),
  })

/** 查询番茄发布记录 */
export const getFanqiePublishStatus = (projectId: string, chapterNumber?: number) => {
  const qs = new URLSearchParams()
  if (chapterNumber != null) qs.set('chapter_number', String(chapterNumber))
  return request(`/creative-projects/${projectId}/fanqie/publish-status${qs.toString() ? `?${qs}` : ''}`)
}

/** 获取番茄作家后台「热门故事 / 开书灵感」列表（只读，需番茄连接 cookie） */
export const getFanqieHotList = (connId: string, hotType: number = 0) =>
  request(`/fanqie/hot-list?conn_id=${encodeURIComponent(connId)}&hot_type=${hotType}`)

/** 获取番茄作家后台「我的书籍」列表（只读，需番茄连接 cookie） */
export const getFanqieMyBooks = (connId: string, page: number = 1, size: number = 20) =>
  request(`/fanqie/my/books?conn_id=${encodeURIComponent(connId)}&page=${page}&size=${size}`)

/** 获取番茄单本书数据统计（只读，stats_type: 1=基础数据，其它 Tab 待 Phase 3 抓包确认） */
export const getFanqieBookStats = (connId: string, bookId: string, statsType: number = 1) =>
  request(`/fanqie/book/${encodeURIComponent(bookId)}/stats?conn_id=${encodeURIComponent(connId)}&stats_type=${statsType}`)

/** 获取番茄作家资料（只读；返回作家名/简介/头像/积分/等级，不含总阅读与总粉丝） */
export const getFanqieMyProfile = (connId: string) =>
  request(`/fanqie/my/profile?conn_id=${encodeURIComponent(connId)}`)

/** 获取番茄书籍的卷列表（只读；章节按卷组织，发布到已有章节时需要 volume_id） */
export const getFanqieBookVolumes = (connId: string, bookId: string) =>
  request(`/fanqie/book/${encodeURIComponent(bookId)}/volumes?conn_id=${encodeURIComponent(connId)}`)

/**
 * 获取番茄书籍的章节列表（只读）。
 *
 * 返回值里的 `item_id` 就是发布目标章节 ID —— 用于把发布面板里「手动粘贴 item_id」
 * 换成自动映射。分页对外是 1 起（后端会转成番茄的 0 起 page_index）。
 */
export const getFanqieBookChapters = (
  connId: string,
  bookId: string,
  options: { volumeId?: string; page?: number; size?: number; status?: number } = {},
) => {
  const qs = new URLSearchParams({ conn_id: connId })
  if (options.volumeId) qs.set('volume_id', options.volumeId)
  qs.set('page', String(options.page ?? 1))
  qs.set('size', String(options.size ?? 50))
  qs.set('status', String(options.status ?? 0))
  return request(`/fanqie/book/${encodeURIComponent(bookId)}/chapters?${qs.toString()}`)
}

/**
 * 获取番茄书籍的草稿箱列表（只读）。
 *
 * 为什么需要它：番茄的**草稿**与**章节**是同一份数据的两个阶段——
 * 未发布的草稿只出现在草稿箱，**不会**出现在章节列表里；
 * 点「下一步 → 发布」后才进入章节列表。
 * 因此「发布到番茄草稿」必须从草稿箱取 `item_id`。
 *
 * ⚠️ 响应字段是 `draft_list[]`，不是章节列表的 `item_list[]`。
 */
export const getFanqieBookDrafts = (
  connId: string,
  bookId: string,
  options: { page?: number; size?: number } = {},
) => {
  const qs = new URLSearchParams({ conn_id: connId })
  qs.set('page', String(options.page ?? 1))
  qs.set('size', String(options.size ?? 30))
  return request(`/fanqie/book/${encodeURIComponent(bookId)}/drafts?${qs.toString()}`)
}

/**
 * 在番茄账号下**新建一个空草稿**，返回其 `item_id`（写入操作，不幂等）。
 *
 * 这条接口让用户不必先去番茄网页手动建章：拿到 item_id 后直接交给保存草稿即可。
 * 每次调用都会在草稿箱真实新增一条，因此必须显式 `confirm: true`，且**不要自动重试**。
 */
export const createFanqieDraft = (connId: string, bookId: string) => {
  const qs = new URLSearchParams({ conn_id: connId, confirm: 'true' })
  return request(`/fanqie/book/${encodeURIComponent(bookId)}/drafts?${qs.toString()}`, {
    method: 'POST',
  })
}

/**
 * 构造番茄作家后台的页面地址（供前端跳转，不做任何写入）。
 *
 * 路由来自实测：
 * - 章节/草稿编辑器：`/main/writer/{book_id}/publish/{item_id}`
 *   （`enter_from=newchapter` 新建、`modifydraft` 改草稿）
 * - 章节管理：`/main/writer/chapter-manage/{book_id}&{urlencoded_title}?type=1`
 * - 书籍管理：`/main/writer/book-manage`
 */
export const fanqieWebUrls = {
  bookManage: (): string => 'https://fanqienovel.com/main/writer/book-manage',
  chapterManage: (bookId: string, bookTitle = ''): string =>
    `https://fanqienovel.com/main/writer/chapter-manage/${encodeURIComponent(bookId)}` +
    `${bookTitle ? `&${encodeURIComponent(bookTitle)}` : ''}?type=1`,
  editor: (bookId: string, itemId: string, enterFrom = 'modifydraft'): string =>
    `https://fanqienovel.com/main/writer/${encodeURIComponent(bookId)}/publish/` +
    `${encodeURIComponent(itemId)}?enter_from=${encodeURIComponent(enterFrom)}`,
}

/**
 * 获取番茄收益分析（只读）。
 *
 * 返回 `total_count` / `is_cp` / `income_book_list[]`。**空列表是真实结果**
 * （该书暂无收益），不是接口异常。分页对外 1 起（后端转成番茄的 0 起 page_index）。
 */
export const getFanqieEarnings = (connId: string, page: number = 1, size: number = 200) =>
  request(`/fanqie/earnings?conn_id=${encodeURIComponent(connId)}&page=${page}&size=${size}`)

// ===== Novel（小说）=====
export * from './novel'
export * from './bookSource'

// ===== Bilibili UP 主分析 API =====

/** 获取 UP主信息 */
export const getBiliUpProfile = (uid: string, connId?: string) => {
  const qs = new URLSearchParams()
  qs.set('uid', uid)
  if (connId) qs.set('conn_id', connId)
  return request(`/bilibili/up/profile?${qs}`)
}

/** 获取 UP主视频列表 */
export const getBiliUpVideos = (params: {
  uid: string
  order?: string
  page?: number
  page_size?: number
  conn_id?: string
}) => {
  const qs = new URLSearchParams()
  qs.set('uid', params.uid)
  if (params.order) qs.set('order', params.order)
  if (params.page) qs.set('page', String(params.page))
  if (params.page_size) qs.set('page_size', String(params.page_size))
  if (params.conn_id) qs.set('conn_id', params.conn_id)
  return request(`/bilibili/up/videos?${qs}`)
}

/** 获取 UP主合集列表 */
export const getBiliUpSeries = (params: {
  uid: string
  page?: number
  page_size?: number
  conn_id?: string
}) => {
  const qs = new URLSearchParams()
  qs.set('uid', params.uid)
  if (params.page) qs.set('page', String(params.page))
  if (params.page_size) qs.set('page_size', String(params.page_size))
  if (params.conn_id) qs.set('conn_id', params.conn_id)
  return request(`/bilibili/up/series?${qs}`)
}

/** 获取 UP主热门视频排行 */
export const getBiliUpRanking = (params: {
  uid: string
  limit?: number
  conn_id?: string
}) => {
  const qs = new URLSearchParams()
  qs.set('uid', params.uid)
  if (params.limit) qs.set('limit', String(params.limit))
  if (params.conn_id) qs.set('conn_id', params.conn_id)
  return request(`/bilibili/up/ranking?${qs}`)
}

/** 获取我的收藏夹列表（需要登录） */
export const getBiliFavorites = (connId: string) => {
  const qs = new URLSearchParams()
  qs.set('conn_id', connId)
  return request(`/bilibili/favorites?${qs}`)
}

/** 获取某 UP主 的**公开收藏夹**列表（不是"我的收藏夹"）
 *
 * ⚠️⚠️ 2026-10-07 用户实测：「收藏还是我的，不是查询那个人的」。
 *   原因是这里调用了 `getBiliFavorites(connId)` ——
 *   **那个接口取的是当前登录用户自己的收藏夹**（B站只有这���）。
 *
 *   但 B站**确实提供**看别人公开收藏夹的接口（实测可用，**不需要登录**）：
 *     GET /bilibili/up/{uid}/favorites?conn_id=…
 *   实测 uid=50908119 → 2 个：默认收藏夹(557) / bgm(1)
 *   与该 UP 的 B站空间页显示一致。
 *
 * ⇒ 这才是点开某个博主时应该调的那个。
 */
export const getBiliUpFavorites = (uid: string, connId?: string) => {
  const qs = new URLSearchParams()
  if (connId) qs.set('conn_id', connId)
  return request(`/bilibili/up/${uid}/favorites?${qs}`)
}

/** 获取收藏夹详情（需要登录） */
export const getBiliFavoriteDetail = (params: {
  mediaId: string
  page?: number
  page_size?: number
  conn_id: string
}) => {
  const qs = new URLSearchParams()
  qs.set('media_id', params.mediaId)
  if (params.page) qs.set('page', String(params.page))
  if (params.page_size) qs.set('page_size', String(params.page_size))
  qs.set('conn_id', params.conn_id)
  return request(`/bilibili/favorites/${params.mediaId}?${qs}`)
}

/** 获取合集详情 */
export const getBiliSeriesDetail = (params: {
  seriesId: string
  page?: number
  page_size?: number
  conn_id?: string
}) => {
  const qs = new URLSearchParams()
  if (params.page) qs.set('page', String(params.page))
  if (params.page_size) qs.set('page_size', String(params.page_size))
  if (params.conn_id) qs.set('conn_id', params.conn_id)
  return request(`/bilibili/series/${params.seriesId}?${qs}`)
}

/** 获取B站历史观看记录（游标浏览，需要登录） */
export const getBiliHistory = (params: {
  conn_id: string
  ps?: number
  max?: number
  view_at?: number
  type?: string
}) => {
  const qs = new URLSearchParams()
  qs.set('conn_id', params.conn_id)
  if (params.ps) qs.set('ps', String(params.ps))
  if (params.max) qs.set('max', String(params.max))
  if (params.view_at) qs.set('view_at', String(params.view_at))
  if (params.type) qs.set('type', params.type)
  return request(`/bilibili/history?${qs}`)
}

/** 搜索B站历史观看记录（时间筛选+关键词，需要登录） */
export const searchBiliHistory = (params: {
  conn_id: string
  business?: string
  page?: number
  page_size?: number
  keyword?: string
  add_time_start?: number
  add_time_end?: number
}) => {
  const qs = new URLSearchParams()
  qs.set('conn_id', params.conn_id)
  if (params.business) qs.set('business', params.business)
  if (params.page) qs.set('page', String(params.page))
  if (params.page_size) qs.set('page_size', String(params.page_size))
  if (params.keyword) qs.set('keyword', params.keyword)
  if (params.add_time_start) qs.set('add_time_start', String(params.add_time_start))
  if (params.add_time_end) qs.set('add_time_end', String(params.add_time_end))
  return request(`/bilibili/history/search?${qs}`)
}

/** 获取B站关注列表（需要登录） */
export const getBiliFollowings = (params: {
  conn_id: string
  vmid?: number
  page?: number
  page_size?: number
  order_type?: string
}) => {
  const qs = new URLSearchParams()
  qs.set('conn_id', params.conn_id)
  if (params.vmid) qs.set('vmid', String(params.vmid))
  if (params.page) qs.set('page', String(params.page))
  if (params.page_size) qs.set('page_size', String(params.page_size))
  if (params.order_type) qs.set('order_type', params.order_type)
  return request(`/bilibili/followings?${qs}`)
}

/** 获取B站付费课程列表（需要登录） */
export const getBiliPaidCourses = (params: {
  conn_id: string
  page?: number
  page_size?: number
}) => {
  const qs = new URLSearchParams()
  qs.set('conn_id', params.conn_id)
  if (params.page) qs.set('page', String(params.page))
  if (params.page_size) qs.set('page_size', String(params.page_size))
  return request(`/bilibili/paid-courses?${qs}`)
}

/** 获取B站付费课程详情和章节列表（需要登录） */
export const getBiliPaidCourseDetail = (params: {
  conn_id: string
  season_id: number
  pay_gid?: number
}) => {
  const qs = new URLSearchParams()
  qs.set('conn_id', params.conn_id)
  qs.set('season_id', String(params.season_id))
  if (params.pay_gid) qs.set('pay_gid', String(params.pay_gid))
  return request(`/bilibili/paid-course/detail?${qs}`)
}

/** 获取B站付费课程视频播放地址（需要登录） */
export const getBiliPaidCoursePlayurl = (params: {
  conn_id: string
  ep_id: number
  qn?: number
}) => {
  const qs = new URLSearchParams()
  qs.set('conn_id', params.conn_id)
  qs.set('ep_id', String(params.ep_id))
  if (params.qn) qs.set('qn', String(params.qn))
  return request(`/bilibili/paid-course/playurl?${qs}`)
}

/** 获取B站付费课程章节后端下载地址（需要登录） */
export const getBiliPaidCourseDownloadUrl = (params: {
  conn_id: string
  ep_id: number
  qn?: number
  title?: string
  episode_index?: number
  season_id?: number
  course_title?: string
  course_cover?: string
}) => {
  const qs = new URLSearchParams()
  qs.set('conn_id', params.conn_id)
  qs.set('ep_id', String(params.ep_id))
  if (params.qn) qs.set('qn', String(params.qn))
  if (params.title) qs.set('title', params.title)
  if (params.episode_index) qs.set('episode_index', String(params.episode_index))
  if (params.season_id) qs.set('season_id', String(params.season_id))
  if (params.course_title) qs.set('course_title', params.course_title)
  if (params.course_cover) qs.set('course_cover', params.course_cover)
  return `${BASE}/bilibili/paid-course/download?${qs}`
}

/** 创建B站付费课程章节后台下载任务 */
export const createBiliPaidCourseDownloadTask = (data: {
  conn_id: string
  ep_id?: number
  aid?: number
  cid?: number
  qn?: number
  title?: string
  episode_index?: number
  episodes?: any[]
  download_extras?: boolean
  season_id?: number
  course_title?: string
  course_cover?: string
  course_desc?: string
  course_author?: string
  ep_count?: number
  update_info?: string
}) => request('/bilibili/paid-course/download-task', {
  method: 'POST',
  body: JSON.stringify(data),
})

/** 查询B站付费课程章节后台下载任务 */
export const getBiliPaidCourseDownloadTask = (taskId: string) =>
  request(`/bilibili/paid-course/download-task/${taskId}`)

// ===== 微信公众号 =====

export interface WechatMPArticle {
  aid: string
  appmsgid: string
  title: string
  link: string
  cover: string
  digest: string
  create_time: number
  update_time: number
  item_idx: number
  content_url: string
  source_url: string
  is_pay_subscribe: number
}

export interface WechatMPAccount {
  fake_id: string
  nickname: string
  alias: string
  round_head_img: string
  service_type: number
  signature: string
}

/** 生成微信公众号登录二维码 */
export const wechatMpLoginQrcode = (connId: string) =>
  request(`/wechat-mp/login/qrcode?conn_id=${encodeURIComponent(connId)}`, { method: 'POST' })

/** 轮询登录状态 */
export const wechatMpLoginStatus = (sessionId: string) =>
  request(`/wechat-mp/login/status/${sessionId}`)

/** 搜索公众号 */
export const wechatMpSearchAccounts = (params: {
  conn_id: string
  keyword: string
  page?: number
  page_size?: number
}) => {
  const sp = new URLSearchParams()
  sp.set('conn_id', params.conn_id)
  sp.set('keyword', params.keyword)
  if (params.page) sp.set('page', String(params.page))
  if (params.page_size) sp.set('page_size', String(params.page_size))
  return request(`/wechat-mp/search-accounts?${sp}`)
}

/** 拉取公众号文章列表 */
export const wechatMpGetArticles = (params: {
  conn_id: string
  fake_id: string
  begin?: number
  count?: number
}) => {
  const sp = new URLSearchParams()
  sp.set('conn_id', params.conn_id)
  sp.set('fake_id', params.fake_id)
  if (params.begin !== undefined) sp.set('begin', String(params.begin))
  sp.set('count', String(params.count || 5))
  return request(`/wechat-mp/articles?${sp}`)
}

/** 下载单篇公众号文章 */
export const wechatMpDownloadSingle = (data: {
  conn_id: string
  article_url: string
  article_title?: string
  format?: string
}) => request('/wechat-mp/download-single', { method: 'POST', body: JSON.stringify(data) })

/** 批量下载公众号文章 */
export const wechatMpDownloadBatch = (data: {
  conn_id: string
  articles: WechatMPArticle[]
  format?: string
}) => request('/wechat-mp/download-batch', { method: 'POST', body: JSON.stringify(data) })

/** 导入已下载文章到素材库 */
export const wechatMpImportAssets = (data: {
  conn_id: string
  file_paths: string[]
  account_name?: string
}) => request('/wechat-mp/import-assets', { method: 'POST', body: JSON.stringify(data) })

/** 已下载文章合并导出 EPUB（Step 2 新增） */
export interface WechatMpEpubArticle {
  title: string
  author: string
  publish_time: string
  content_html: string
  source_url: string
  file_path?: string
}
export const wechatMpExportEpub = (data: {
  conn_id: string
  book_title: string
  articles: WechatMpEpubArticle[]
  download_dir?: string
  images_base_dir?: string
}) => request('/wechat-mp/export-epub', { method: 'POST', body: JSON.stringify(data) })

// ===== 本地文档阅读器 =====

export interface ReaderChapter {
  id: string
  title: string
  content: string
  content_type: string
  order: number
}

export interface ReaderDocument {
  success: boolean
  title: string
  root_path?: string
  file_path: string
  file_name: string
  format: string
  file_size: number
  modified_at: number
  chapters: ReaderChapter[]
}

export interface ReaderLibraryItem {
  name: string
  path: string
  relative_path: string
  is_dir: boolean
  readable: boolean
  format: string
  file_size: number
  modified_at: number
}

export interface ReaderLibraryResponse {
  success: boolean
  root_path: string
  current_path: string
  current_relative_path: string
  parent_relative_path: string
  items: ReaderLibraryItem[]
  supported_formats: string[]
}

export const browseReaderLibrary = (directory = '', rootPath = '') => {
  const sp = new URLSearchParams()
  if (directory) sp.set('directory', directory)
  if (rootPath) sp.set('root_path', rootPath)
  return request(`/reader/browse?${sp}`) as Promise<ReaderLibraryResponse>
}

export const getReaderFile = (filePath: string, rootPath = '') => {
  const sp = new URLSearchParams()
  sp.set('file_path', filePath)
  if (rootPath) sp.set('root_path', rootPath)
  return request(`/reader/file?${sp}`) as Promise<ReaderDocument>
}

export const getReaderFiles = (filePaths: string[], title?: string, rootPath = '') =>
  request('/reader/files', {
    method: 'POST',
    body: JSON.stringify({ file_paths: filePaths, title: title || '', root_path: rootPath }),
  }) as Promise<ReaderDocument>

export interface ReaderDeleteResponse {
  success: boolean
  path: string
  relative_path: string
  parent_relative_path: string
  is_dir: boolean
  deleted_files: number
  deleted_dirs: number
  freed_size: number
  message: string
}

export const deleteReaderItem = (path: string, rootPath = '', recursive = false) =>
  request('/reader/delete', {
    method: 'POST',
    body: JSON.stringify({ path, root_path: rootPath, recursive }),
  }) as Promise<ReaderDeleteResponse>

// ===== EPUB 电子书 =====

export interface EbookGenerateResult {
  task_id: string
  status: string
  title: string
  chapter_count: number
  file_path: string
  file_size: number
  error: string
}

export interface EbookGenerateParams {
  title: string
  folder_path: string
  author?: string
  cover_path?: string
  output_dir?: string
}

/** 生成 EPUB 电子书 */
export const generateEbook = (data: EbookGenerateParams) =>
  request('/ebook/generate', { method: 'POST', body: JSON.stringify(data) })

/** 查询 EPUB 生成任务 */
export const getEbookTask = (taskId: string) =>
  request(`/ebook/tasks/${taskId}`)

/** 列出所有 EPUB 任务 */
export const listEbookTasks = () => request('/ebook/tasks')

/** EPUB 下载 URL */
export const getEbookDownloadUrl = (taskId: string) =>
  `${BASE}/ebook/download/${taskId}`

// ===== 代理抓包 =====

export interface SnifferCapturedRequest {
  id: string
  method: string
  url: string
  host: string
  content_type: string
  user_agent: string
  headers: Record<string, string>
  body?: string
  timestamp: number
  captured_at: string
}

export interface SnifferStatus {
  session_id: string
  running: boolean
  port: number
  started_at: string
  elapsed_seconds: number
  total_captured: number
  filter_domains: string[]
  captured_requests: SnifferCapturedRequest[]
}

/** 启动抓包 */
export const startSniffer = (data: {
  port?: number
  filter_domains?: string[]
  duration?: number
}) => request('/proxy/sniffer/start', { method: 'POST', body: JSON.stringify(data) })

/** 查询抓包状态 */
export const getSnifferStatus = (sessionId: string) =>
  request(`/proxy/sniffer/status/${sessionId}`)

/** 停止抓包 */
export const stopSniffer = (sessionId: string) =>
  request(`/proxy/sniffer/stop/${sessionId}`, { method: 'POST' })

/** 检查抓包健康 */
export const snifferHealth = () => request('/proxy/sniffer/health')
