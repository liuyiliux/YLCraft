import { describe, expect, it } from 'vitest'
import type { CanvasDocument, CanvasNode, CanvasResourceInput } from './types'
import {
  canvasImageReferenceIdentities,
  imageReferenceInputs,
  readCanvasImageReferences,
} from './imageReferences'
import {
  inputsForTargetPort,
  nodeOutputValue,
  normalizeCanvasDocument,
  pruneConnectedImageReferences,
  referenceAssetIdsFromInputs,
  referenceImageUrlsFromInputs,
} from './canvasHelpers'

const node = (overrides: Partial<CanvasNode> & { id: string; type: CanvasNode['type'] }): CanvasNode => ({
  title: overrides.id,
  position: { x: 0, y: 0 },
  width: 200,
  height: 120,
  ...overrides,
})

const doc = (nodes: CanvasNode[], connections: CanvasDocument['connections'] = []): CanvasDocument => ({
  id: 'doc1',
  title: '测试画布',
  viewport: { x: 0, y: 0, k: 1 },
  nodes,
  connections,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
})

const input = (o: Partial<CanvasResourceInput> & { nodeId: string; type: CanvasResourceInput['type'] }): CanvasResourceInput => ({
  title: o.nodeId,
  ...o,
})

/* ---------- 高危坑：主体图和参考图必须分开传 ---------- */
describe('inputsForTargetPort · 主体图分流', () => {
  const inputs: CanvasResourceInput[] = [
    input({ nodeId: 'main', type: 'image', targetPortId: 'source', url: '/main.png' }),
    input({ nodeId: 'ref1', type: 'image', targetPortId: 'reference', url: '/ref1.png' }),
    input({ nodeId: 'ref2', type: 'image', targetPortId: 'reference', url: '/ref2.png' }),
    input({ nodeId: 'noPort', type: 'image', url: '/loose.png' }),
  ]
  it('source 口只拿到主体那一张', () => {
    const source = inputsForTargetPort(inputs, 'source')
    expect(source).toHaveLength(1)
    expect(source[0].url).toBe('/main.png')
  })
  it('reference 口只拿参考图，不含主体', () => {
    const refs = inputsForTargetPort(inputs, 'reference')
    expect(refs.map((r) => r.url)).toEqual(['/ref1.png', '/ref2.png'])
  })
  it('不传端口 → 空（不能把全部输入当主体）', () => {
    expect(inputsForTargetPort(inputs)).toEqual([])
  })
})

/* ---------- 高危坑：参考图去重、URL 重复 ---------- */
describe('参考图 URL / assetId 去重', () => {
  const inputs: CanvasResourceInput[] = [
    input({ nodeId: 'a', type: 'image', url: '/same.png', assetId: 'id-1' }),
    input({ nodeId: 'b', type: 'image', url: '/same.png' }), // 同 URL 不同节点
    input({ nodeId: 'c', type: 'image', url: '/other.png', assetId: 'id-1' }), // 不同 URL 同 asset
    input({ nodeId: 'd', type: 'image', url: '/third.png' }),
  ]
  it('referenceImageUrlsFromInputs 按 URL 去重', () => {
    expect(referenceImageUrlsFromInputs(inputs, '')).toEqual(['/same.png', '/other.png', '/third.png'])
  })
  it('referenceAssetIdsFromInputs 按 assetId 去重', () => {
    expect(referenceAssetIdsFromInputs(inputs, ''))
      .toEqual(['id-1'].filter((x) => x))
  })
  it('prompt 带 @[node:x] 时只选被点名的节点参考', () => {
    expect(referenceImageUrlsFromInputs(inputs, '参考 @[node:b] 这张'))
      .toEqual(['/same.png'])
  })
})

/* ---------- 高危坑：同一张图有连线又有显式参考 → 去重，连线权威 ---------- */
describe('canvasImageReferenceIdentities · 三种身份取交集', () => {
  it('assetId / sourceNodeId / url 任一相同就是同一张图', () => {
    const ids = canvasImageReferenceIdentities({ assetId: 'A1', sourceNodeId: 'n1', url: '/x.png' })
    expect(ids).toContain('asset:A1')
    expect(ids).toContain('canvas:n1')
    expect(ids).toContain('url:/x.png')
  })
  it('nodeId 可当 canvas 身份（连线侧没有 sourceNodeId 时）', () => {
    expect(canvasImageReferenceIdentities({ assetId: '', url: '', sourceNodeId: '', nodeId: 'n9' })).toContain('canvas:n9')
  })
})

describe('pruneConnectedImageReferences · 连线权威去重', () => {
  const upperImage = node({
    id: 'up',
    type: 'image',
    metadata: { assetId: 'A1', imageUrl: '/x.png' },
  })

  it('显式参考的来源节点已被连线覆盖 → 删掉显式那份', () => {
    const target = node({
      id: 'target',
      type: 'image_transform',
      metadata: {
        imageReferences: [
          { id: 'r1', title: '原图', url: '/x.png', sourceNodeId: 'up', source: 'canvas' },
          { id: 'r2', title: '别的参考', url: '/y.png', source: 'asset' },
        ],
      },
    })
    const before = doc([upperImage, target], [
      { id: 'c1', fromNodeId: 'up', toNodeId: 'target', fromPortId: 'image', toPortId: 'source' },
    ])
    const after = pruneConnectedImageReferences(before)
    const refs = after.nodes.find((n) => n.id === 'target')?.metadata?.imageReferences
    expect(refs).toHaveLength(1)
    expect(refs?.[0].title).toBe('别的参考')
  })

  it('assetId 身份命中也能去重（URL 写法不同）', () => {
    const target = node({
      id: 'target2',
      type: 'image_transform',
      metadata: {
        imageReferences: [
          { id: 'r3', title: 'CDN 写法', url: 'https://cdn/x.png', assetId: 'A1', source: 'asset' },
        ],
      },
    })
    const before = doc([upperImage, target], [
      { id: 'c2', fromNodeId: 'up', toNodeId: 'target2', fromPortId: 'image', toPortId: 'source' },
    ])
    const after = pruneConnectedImageReferences(before)
    expect(after.nodes.find((n) => n.id === 'target2')?.metadata?.imageReferences).toHaveLength(0)
  })

  it('没有连线的显式参考保留（不能误删用户手动加的）', () => {
    const target = node({
      id: 'target3',
      type: 'image_transform',
      metadata: {
        imageReferences: [{ id: 'r4', title: '手动', url: '/z.png', source: 'asset' }],
      },
    })
    const after = pruneConnectedImageReferences(doc([upperImage, target]))
    expect(after.nodes.find((n) => n.id === 'target3')?.metadata?.imageReferences).toHaveLength(1)
  })

  it('无变化时不产生新对象（避免触发不必要的 autosave）', () => {
    const plain = doc([upperImage, node({ id: 'lonely', type: 'text' })])
    expect(pruneConnectedImageReferences(plain)).toBe(plain)
  })
})

describe('imageReferenceInputs · 连线覆盖的显式参考跳过', () => {
  it('连线图的节点 + 同图显式参考 → 只出一份', () => {
    const target = node({
      id: 't',
      type: 'image_model',
      metadata: {
        imageReferences: [{ id: 'r', title: '原图', url: '/x.png', sourceNodeId: 'up', source: 'canvas' }],
      },
    })
    const inputs: CanvasResourceInput[] = [
      input({ nodeId: 'up', type: 'image', url: '/x.png', targetPortId: 'reference' }),
    ]
    const refs = imageReferenceInputs(target, inputs)
    expect(refs).toHaveLength(1)
  })
  it('显式参考和连线是不同图 → 两份都保留', () => {
    const target = node({
      id: 't2',
      type: 'image_model',
      metadata: {
        imageReferences: [{ id: 'r', title: '另图', url: '/other.png', sourceNodeId: 'up2', source: 'canvas' }],
      },
    })
    const inputs: CanvasResourceInput[] = [
      input({ nodeId: 'up', type: 'image', url: '/x.png', targetPortId: 'reference' }),
    ]
    expect(imageReferenceInputs(target, inputs)).toHaveLength(2)
  })
})

/* ---------- 高危坑：文本节点正文优先于过期 output ---------- */
describe('nodeOutputValue · 文本正文优先', () => {
  it('文本节点的 content 改过 → 输出用新正文，不被历史 output 盖住', () => {
    const textNode = node({
      id: 't',
      type: 'text',
      metadata: {
        content: '修改后的完整提示词：白珍珠、粉水晶、白水晶三股手链',
        output: { prompt: '旧短发女' },
      },
    })
    expect(nodeOutputValue(textNode)).toContain('三股手链')
    expect(nodeOutputValue(textNode)).not.toContain('旧短发女')
  })
  it('普通生成节点没有正文 → 仍读 output（不误伤）', () => {
    const gen = node({
      id: 'g',
      type: 'image_model',
      metadata: { output: { images: ['/a.png'] } },
    })
    expect(nodeOutputValue(gen)).toEqual({ images: ['/a.png'] })
  })
  it('视频/音频的 content 是 URL，不当提示词', () => {
    const v = node({ id: 'v', type: 'video', metadata: { content: 'https://cdn/v.mp4' } })
    const out = nodeOutputValue(v) as Record<string, unknown>
    expect(out.text).not.toContain('v.mp4')
  })
})

/* ---------- readCanvasImageReferences 脏数据 ---------- */
describe('readCanvasImageReferences · 脏数据过滤', () => {
  it('缺 url / title 的残次参考被丢弃', () => {
    const refs = readCanvasImageReferences({
      imageReferences: [
        { id: 'ok', title: '好', url: '/a.png', source: 'asset' },
        { id: 'bad1', title: '', url: '/b.png' } as any,
        { id: 'bad2', title: '坏', url: '' } as any,
        null as any,
      ],
    })
    expect(refs).toHaveLength(1)
    expect(refs[0].id).toBe('ok')
  })
})

/* ---------- normalizeCanvasDocument 会顺手做去重 ---------- */
describe('normalizeCanvasDocument · 加载即修复重复参考', () => {
  it('老画布打开时自动清掉连线+显式重复', () => {
    const raw = doc(
      [
        node({ id: 'up', type: 'image', metadata: { imageUrl: '/x.png' } }),
        node({
          id: 't', type: 'image_transform',
          metadata: { imageReferences: [{ id: 'r', title: '原图', url: '/x.png', sourceNodeId: 'up', source: 'canvas' }] },
        }),
      ],
      [{ id: 'c', fromNodeId: 'up', toNodeId: 't', fromPortId: 'image', toPortId: 'source' }],
    )
    const normalized = normalizeCanvasDocument(raw)
    expect(normalized?.nodes.find((n) => n.id === 't')?.metadata?.imageReferences).toHaveLength(0)
  })
})
