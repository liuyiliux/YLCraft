/**
 * YLCraft — 木偶动图 API 封装
 *
 * 前缀：/api/v1/puppet-motion
 */

export interface PuppetLayerCalibration {
  x: number
  y: number
  scale: number
  /** 绕锚点旋转（度，±30） */
  rotation?: number
  /** 锚点（归一化 0~1），默认取该层根部 */
  anchor_x?: number
  anchor_y?: number
}

/** 对位校准（对应文章里的 rig-config.json）：每层相对默认位置的偏移 / 缩放 / 旋转 / 锚点 */
export interface PuppetCalibration {
  layers?: Record<string, Partial<PuppetLayerCalibration>>
}

export interface PuppetLayerMotion {
  layer_id: string
  preset: string
  amplitude: number
  speed: number
  phase: number
}

export interface PuppetMotion {
  layers: PuppetLayerMotion[]
  particles?: { enabled?: boolean; count?: number }
  duration?: number
  fps?: number
}

export interface PuppetLayerAnalysis {
  present: boolean
  description: string
}

export interface PuppetAnalysis {
  ok?: boolean
  suitable?: boolean
  reason?: string
  layers?: Record<string, PuppetLayerAnalysis>
}

export interface PuppetLayer {
  id: string
  kind: string
  label: string
  /** 该部位具体英文描述（AI 列出 / 兜底部位） */
  description?: string
  status: 'ok' | 'absent' | 'fallback' | string
  coverage?: number
  message?: string
  mask_url?: string
  part_url?: string
  /** 根部锚点（归一化 0~1，旋转/摆动绕它） */
  anchor?: [number, number]
}

export interface PuppetOutputs {
  gif_url?: string
  webp_url?: string
  mp4_url?: string
  revision?: string
  frames?: number
  fps?: number
  output_size?: number[]
  mp4_skipped_reason?: string
}

/** 拆层过程实际用到的每一步提示词（视觉分析 / 批量拆件 / 单层补抠 / 干净底图） */
export interface PuppetPromptStep {
  step: string
  provider: string
  prompt: string
  ok: boolean
  note?: string
}

export interface PuppetProject {
  id: string
  name: string
  source_image_url: string
  /** 静态底图：AI 补全的干净底图（没有可动部位） */
  base_image_url?: string
  base_status?: string
  base_message?: string
  width: number
  height: number
  status: string
  status_label: string
  error_message: string
  layers: PuppetLayer[]
  analysis?: PuppetAnalysis
  motion: PuppetMotion
  calibration?: PuppetCalibration
  outputs: PuppetOutputs
  prompts: PuppetPromptStep[]
  created_at: string
  updated_at: string
}

export interface SavePuppetAssetsResult {
  saved: { title: string; asset_id: string; asset_type: string }[]
  failed: { title: string; error: string }[]
  saved_count: number
}

export interface PuppetProjectList {
  items: PuppetProject[]
  total: number
  page: number
  page_size: number
}

export interface PuppetConnectorOption {
  name: string
  model: string
}

export interface PuppetConnectors {
  vision: PuppetConnectorOption[]
  image: PuppetConnectorOption[]
}

export interface PuppetPresets {
  part_kinds?: { kind: string; label: string; motion?: Omit<PuppetLayerMotion, 'layer_id'> }[]
  motion_presets: { value: string; label: string }[]
}

const BASE = '/api/v1/puppet-motion'

async function parse<T>(response: Response): Promise<T> {
  const ct = response.headers.get('content-type') || ''
  const data = ct.includes('application/json') ? await response.json() : await response.text()
  if (!response.ok) {
    const detail =
      data && typeof data === 'object' ? (data as any).detail ?? (data as any).message : data
    throw new Error(typeof detail === 'string' && detail ? detail : `请求失败（HTTP ${response.status}）`)
  }
  return data as T
}

export async function getPuppetPresets(): Promise<PuppetPresets> {
  return parse<PuppetPresets>(await fetch(`${BASE}/presets`, { credentials: 'include' }))
}

export async function listPuppetProjects(page = 1, pageSize = 30): Promise<PuppetProjectList> {
  return parse<PuppetProjectList>(
    await fetch(`${BASE}?page=${page}&page_size=${pageSize}`, { credentials: 'include' }),
  )
}

export async function createPuppetProject(file: File, name = ''): Promise<PuppetProject> {
  const form = new FormData()
  form.append('file', file)
  if (name) form.append('name', name)
  return parse<PuppetProject>(
    await fetch(BASE, { method: 'POST', body: form, credentials: 'include' }),
  )
}

export async function getPuppetProject(id: string): Promise<PuppetProject> {
  return parse<PuppetProject>(await fetch(`${BASE}/${id}`, { credentials: 'include' }))
}

export async function getPuppetConnectors(): Promise<PuppetConnectors> {
  return parse<PuppetConnectors>(await fetch(`${BASE}/connectors`, { credentials: 'include' }))
}

export async function splitPuppetProject(
  id: string,
  opts?: {
    provider?: string
    visionProvider?: string
    baseProvider?: string
    basePromptExtra?: string
  },
): Promise<PuppetProject> {
  const body: Record<string, string> = {}
  if (opts?.provider) body.provider = opts.provider
  if (opts?.visionProvider) body.vision_provider = opts.visionProvider
  if (opts?.baseProvider) body.base_provider = opts.baseProvider
  if (opts?.basePromptExtra) body.base_prompt_extra = opts.basePromptExtra
  return parse<PuppetProject>(
    await fetch(`${BASE}/${id}/split`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
}

export async function savePuppetProjectToAssets(
  id: string,
  include: string[] = ['source', 'base', 'parts', 'output'],
): Promise<SavePuppetAssetsResult> {
  return parse<SavePuppetAssetsResult>(
    await fetch(`${BASE}/${id}/save-to-assets`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ include }),
    }),
  )
}

export async function updatePuppetMotion(id: string, motion: PuppetMotion): Promise<PuppetProject> {
  return parse<PuppetProject>(
    await fetch(`${BASE}/${id}/motion`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ motion }),
    }),
  )
}

export async function updatePuppetCalibration(
  id: string,
  layers: Record<string, Partial<PuppetLayerCalibration>>,
): Promise<PuppetProject> {
  return parse<PuppetProject>(
    await fetch(`${BASE}/${id}/calibration`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ layers }),
    }),
  )
}

export async function renderPuppetProject(
  id: string,
  frames: Blob[],
  fps: number,
): Promise<PuppetProject> {
  const form = new FormData()
  frames.forEach((blob, index) => {
    // 前端抓帧用 WebP（体积小一个数量级）；后端按内容识别图片格式，不依赖扩展名
    form.append('frames', blob, `frame_${String(index + 1).padStart(4, '0')}.webp`)
  })
  form.append('fps', String(fps))
  return parse<PuppetProject>(
    await fetch(`${BASE}/${id}/render`, { method: 'POST', body: form, credentials: 'include' }),
  )
}

export async function deletePuppetProject(id: string): Promise<{ success: boolean }> {
  return parse<{ success: boolean }>(
    await fetch(`${BASE}/${id}`, { method: 'DELETE', credentials: 'include' }),
  )
}
