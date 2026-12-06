/**
 * 生图 / 生视频失败的「说人话」层。
 *
 * 上游（尤其各种中转站）习惯把 401、403、内容审核、额度不足统统包成一句
 * "Upstream request failed. Please retry later."，直接把这段英文甩给用户
 * 等于什么都没说——不知道该改 Key、该充值，还是该换提示词。
 *
 * 这里只做两件事：
 *   1. 按状态码/关键字把错误归类；
 *   2. 每类给一句「能照着做」的话，并把上游原文附在末尾留作排障。
 * 不改任何请求逻辑，纯展示层。
 */

export type GenerationErrorKind =
  | 'auth'
  | 'quota'
  | 'content_policy'
  | 'blocked'
  | 'model_missing'
  | 'network'
  | ''

export function classifyGenerationError(error?: string | null): GenerationErrorKind {
  const text = String(error || '').toLowerCase()
  if (!text) return ''
  /* 顺序有讲究：内容审核的报文里也带 403 和 "Upstream request failed"，
     先判审核，否则会被误归成「上游拒绝」。 */
  if (/(content[_ ]?policy|violat|内容审核|违规|敏感)/.test(text)) return 'content_policy'
  if (/(\b401\b|invalid[_ ]?api[_ ]?key|invalid api-key|incorrect api key|unauthorized|authentication)/.test(text)) return 'auth'
  if (/(\b429\b|insufficient[_ ]?quota|quota|额度|余额|欠费)/.test(text)) return 'quota'
  if (/(\b403\b|forbidden|upstream request failed|upstream_error)/.test(text)) return 'blocked'
  if (/(\b404\b|model[_ ]?not[_ ]?found|not found|模型不存在)/.test(text)) return 'model_missing'
  if (/(timeout|timed out|connection|econn|网络)/.test(text)) return 'network'
  return ''
}

const KIND_ADVICE: Record<Exclude<GenerationErrorKind, ''>, string> = {
  auth: 'API Key 无效（上游 401），去「AI 连接器」页换成有效的 Key 再试',
  quota: '额度或余额不足（429），去厂商/中转站后台充值，或换一个后端',
  content_policy: '内容被判违规，重试没用：改提示词或换参考图',
  blocked: '上游拒绝了请求（403），通常是该中转站/账号那边的问题，换一个后端再试',
  model_missing: '找不到这个模型（404），到「AI 连接器」页确认模型名还在不在',
  network: '连不上上游，检查网络/代理后再试',
}

/** 把「HTTP 403: Upstream request failed...」翻成人话；认不出的错误原样返回。 */
export function describeGenerationError(provider: string | undefined, error?: string | null): string {
  const raw = String(error || '').trim()
  const kind = classifyGenerationError(raw)
  if (!kind) return raw || '生成失败'
  const who = provider ? `「${provider}」` : ''
  const advice = `${who}${KIND_ADVICE[kind]}`
  return raw && raw.length <= 160 ? `${advice}｜上游原文：${raw}` : advice
}

type ConnectorHealth = {
  name?: string
  last_error?: string | null
  last_error_kind?: string
  last_error_at?: string | null
}

/**
 * 这个连接器现在是不是「明确坏着」——只认两类：Key 无效、上游拒绝。
 * 额度/审核不排除：前者用户充完就能用，后者跟具体提示词有关，不该连坐整个后端。
 */
export function connectorQuarantineReason(connector: ConnectorHealth): string {
  const kind = String(connector.last_error_kind || '')
  if (kind !== 'auth' && kind !== 'blocked') return ''
  const when = connector.last_error_at
    ? new Date(connector.last_error_at)
    : null
  const stamp = when && !Number.isNaN(when.getTime())
    ? `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
    : ''
  const what = kind === 'auth' ? 'Key 无效' : '上游拒绝'
  return `${connector.name || '该连接器'} ${what}${stamp ? `（${stamp} 记录）` : ''}`
}
