import { describe, expect, it } from 'vitest'
import type { CanvasNode } from './types'
import {
  createCanvasConnection,
  createCanvasPortConnection,
  normalizeCanvasConnection,
} from './canvasHelpers'

const node = (overrides: Partial<CanvasNode> & { id: string; type: CanvasNode['type'] }): CanvasNode => ({
  title: overrides.id,
  position: { x: 0, y: 0 },
  width: 200,
  height: 120,
  ...overrides,
})

const imageSource = node({
  id: 'img1',
  type: 'image',
  outputs: [{ id: 'image', label: '图片', dataType: 'image' }],
})
const textSource = node({
  id: 'txt1',
  type: 'text',
  outputs: [{ id: 'out', label: '文本', dataType: 'text' }],
})
const opts = { relation: 'reference' as const, type: 'references' as const, label: 'ref' }

describe('createCanvasConnection 端口自动匹配', () => {
  it('图片源连到生图节点 → 自动选 reference 口', () => {
    const target = node({
      id: 'gen1',
      type: 'image_model',
      inputs: [
        { id: 'prompt', label: '提示词', dataType: 'text' },
        { id: 'reference', label: '参考', dataType: 'image' },
      ],
    })
    const c = createCanvasConnection('c1', imageSource, target, opts)
    expect(c?.toPortId).toBe('reference')
    expect(c?.fromPortId).toBe('image')
  })

  it('文本源连到生图节点 → 选 prompt 口，不是 reference', () => {
    const target = node({
      id: 'gen2',
      type: 'image_model',
      inputs: [
        { id: 'prompt', label: '提示词', dataType: 'text' },
        { id: 'reference', label: '参考', dataType: 'image' },
      ],
    })
    const c = createCanvasConnection('c2', textSource, target, opts)
    expect(c?.toPortId).toBe('prompt')
  })

  it('图片源连到批量生图 → 选 items 口', () => {
    const target = node({
      id: 'batch1',
      type: 'image_batch',
      inputs: [
        { id: 'prompt', label: '提示词', dataType: 'text' },
        { id: 'items', label: '多图', dataType: 'image' },
      ],
    })
    const c = createCanvasConnection('c3', imageSource, target, opts)
    expect(c?.toPortId).toBe('items')
  })

  it('普通节点按 dataType 匹配；无精确匹配退回 any / 第一个口', () => {
    const target = node({
      id: 'p1',
      type: 'platform_search',
      inputs: [
        { id: 'anyPort', label: '任意', dataType: 'any' },
        { id: 'textPort', label: '文本', dataType: 'text' },
      ],
    })
    expect(createCanvasConnection('c4', textSource, target, opts)?.toPortId).toBe('textPort')
    const imageOnlyTarget = node({
      id: 'p2',
      type: 'platform_search',
      inputs: [{ id: 'only', label: '唯一', dataType: 'image' }],
    })
    expect(createCanvasConnection('c5', textSource, imageOnlyTarget, opts)?.toPortId).toBe('only')
  })

  it('源没有输出口 / 目标没有输入口 → 拒绝连线', () => {
    const noOutput = node({ id: 'empty', type: 'image' })
    const target = node({ id: 'p3', type: 'platform_search', inputs: [{ id: 'i', label: 'i' }] })
    expect(createCanvasConnection('c6', noOutput, target, opts)).toBeNull()
    expect(createCanvasConnection('c7', imageSource, node({ id: 'noInput', type: 'platform_search' }), opts)).toBeNull()
  })
})

describe('createCanvasPortConnection 显式端口连线', () => {
  it('类型兼容（含数组 [] 后缀）→ 建立连线，relation 按图片/文本分流', () => {
    const src = node({
      id: 's',
      type: 'image',
      outputs: [{ id: 'images', label: '多图', dataType: 'image[]' }],
    })
    const tgt = node({
      id: 't',
      type: 'image_model',
      inputs: [{ id: 'refs', label: '参考', dataType: 'image[]' }],
    })
    const c = createCanvasPortConnection('cp1', src, 'images', tgt, 'refs')
    expect(c).not.toBeNull()
    expect(c?.relation).toBe('reference')
    expect(c?.type).toBe('references')
  })

  it('类型不兼容 → 拒绝（text 不能喂 image 口）', () => {
    const src = node({ id: 's2', type: 'text', outputs: [{ id: 'o', label: 'o', dataType: 'text' }] })
    const tgt = node({ id: 't2', type: 'image_model', inputs: [{ id: 'r', label: 'r', dataType: 'image' }] })
    expect(createCanvasPortConnection('cp2', src, 'o', tgt, 'r')).toBeNull()
  })

  it('any 口可与任意类型相连', () => {
    const src = node({ id: 's3', type: 'text', outputs: [{ id: 'o', label: 'o', dataType: 'text' }] })
    const tgt = node({ id: 't3', type: 'x' as CanvasNode['type'], inputs: [{ id: 'a', label: 'a', dataType: 'any' }] })
    expect(createCanvasPortConnection('cp3', src, 'o', tgt, 'a')).not.toBeNull()
  })

  it('端口 id 不存在 → 拒绝', () => {
    expect(createCanvasPortConnection('cp4', imageSource, 'nope', imageSource, 'nope')).toBeNull()
  })
})

describe('normalizeCanvasConnection 脏数据清洗', () => {
  const base = {
    id: 'n1', fromNodeId: 'a', toNodeId: 'b', fromPortId: 'p1', toPortId: 'p2', relation: 'context',
  }
  it('合法连线 trim 后原样保留', () => {
    const c = normalizeCanvasConnection({ ...base, id: '  n1  ' })
    expect(c?.id).toBe('n1')
    expect(c?.fromNodeId).toBe('a')
    expect(c?.relation).toBe('context')
  })
  it('缺任一必需字段 → null（load 时丢弃脏连线）', () => {
    expect(normalizeCanvasConnection(null)).toBeNull()
    expect(normalizeCanvasConnection('bad')).toBeNull()
    expect(normalizeCanvasConnection({ ...base, fromPortId: '' })).toBeNull()
    expect(normalizeCanvasConnection({ id: 'x', fromNodeId: 'a' })).toBeNull()
  })
})
