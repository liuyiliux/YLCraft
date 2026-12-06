import { describe, expect, it } from 'vitest'
import { classifyGenerationError, connectorQuarantineReason, describeGenerationError } from './generationError'

describe('classifyGenerationError', () => {
  it('把 401 认成 Key 无效', () => {
    expect(classifyGenerationError('HTTP 401: Invalid API-key provided.')).toBe('auth')
  })

  it('把 403 + upstream 认成上游拒绝', () => {
    expect(classifyGenerationError('HTTP 403: Upstream request failed. Please retry later.')).toBe('blocked')
  })

  /* 这段报文同时带 403 和 "Upstream request failed"，但真因是内容审核；
     顺序判错就会把审核问题说成「网络/上游抖动」，用户会一直重试。 */
  it('内容审核优先于 403', () => {
    expect(
      classifyGenerationError('{"code":"content_policy_violation","message":"Upstream request failed. Please retry later.","type":"upstream_error"}'),
    ).toBe('content_policy')
  })

  it('额度与模型不存在能分开', () => {
    expect(classifyGenerationError('HTTP 429: insufficient_quota')).toBe('quota')
    expect(classifyGenerationError('HTTP 404: model not found')).toBe('model_missing')
  })

  it('认不出的错误不瞎归类', () => {
    expect(classifyGenerationError('')).toBe('')
    expect(classifyGenerationError('图片保存失败')).toBe('')
  })
})

describe('describeGenerationError', () => {
  it('401 带上连接器名和去处', () => {
    const text = describeGenerationError('百炼-Qwen-Image-Edit', 'HTTP 401: Invalid API-key provided.')
    expect(text).toContain('百炼-Qwen-Image-Edit')
    expect(text).toContain('API Key 无效')
    expect(text).toContain('AI 连接器')
  })

  it('保留上游原文，方便排障', () => {
    const text = describeGenerationError('中转站', 'HTTP 403: Upstream request failed. Please retry later.')
    expect(text).toContain('上游原文')
  })

  it('认不出的错误原样返回', () => {
    expect(describeGenerationError('X', '磁盘满了')).toBe('磁盘满了')
  })
})

describe('connectorQuarantineReason', () => {
  it('auth / blocked 会被跳过', () => {
    expect(connectorQuarantineReason({ name: 'A', last_error_kind: 'auth' })).toContain('Key 无效')
    expect(connectorQuarantineReason({ name: 'B', last_error_kind: 'blocked' })).toContain('上游拒绝')
  })

  it('额度/审核不连坐整个后端', () => {
    expect(connectorQuarantineReason({ name: 'C', last_error_kind: 'quota' })).toBe('')
    expect(connectorQuarantineReason({ name: 'D', last_error_kind: 'content_policy' })).toBe('')
    expect(connectorQuarantineReason({ name: 'E' })).toBe('')
  })
})
