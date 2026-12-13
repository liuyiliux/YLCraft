/* D3-4 状态机拆分后的分支回归网。
   只覆盖不发网络的早退/输出路径：保证各分支仍按原语义 patch 节点并返回布尔。 */
import { describe, expect, it, vi } from 'vitest'
import {
  runAssetOrImageNode,
  runAudioNode,
  runImageTransformNode,
  runMediaPickerNode,
  runPlatformSearchNode,
  runTextOrLlmNode,
  runVideoNode,
  type CanvasRunContext,
  type CanvasRunMessage,
} from './canvasRunNode'
import type { CanvasDocument, CanvasNode, CanvasNodeType, CanvasResourceInput } from './types'

type Patched = { id: string; patch: Record<string, unknown>; opts?: { history?: boolean } }

function makeNode(type: CanvasNodeType, metadata: Record<string, unknown> = {}): CanvasNode {
  return { id: `node-${type}`, type, title: type, position: { x: 0, y: 0 }, width: 320, height: 320, metadata }
}

function makeDoc(node: CanvasNode): CanvasDocument {
  return {
    id: 'doc-1', title: '画布', viewport: { x: 0, y: 0, k: 1 },
    nodes: [node], connections: [], createdAt: '2026-01-01', updatedAt: '2026-01-01',
  }
}

function makeCtx(overrides: Partial<CanvasRunContext> = {}) {
  const node = overrides.node ?? makeNode('asset')
  const patches: Patched[] = []
  const message: CanvasRunMessage = {
    success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn(), destroy: vi.fn(),
  }
  const ctx: CanvasRunContext = {
    node,
    runtimeNode: node,
    runtimeDocument: makeDoc(node),
    activeInputs: [],
    referenceInputs: [],
    meta: node.metadata || {},
    basePrompt: '',
    prompt: '',
    imageGenPrompt: '',
    imageConnectors: [],
    llmConnectors: [],
    videoConnectors: [],
    platformConns: [],
    patchNodeMetadata: (id, patch, opts) => { patches.push({ id, patch, opts }) },
    patchActiveDocument: vi.fn(),
    autoSnapshotCanvas: vi.fn(),
    reversePromptFromImage: vi.fn(async () => {}),
    setSelectedNodeIds: vi.fn(),
    message,
    ...overrides,
  }
  return { ctx, patches, message }
}

describe('runAssetOrImageNode：资产/无 prompt 图片节点就地输出', () => {
  it('资产节点输出 assetId / previewUrl / 标题', async () => {
    const node = makeNode('asset', { assetId: 'a1', previewUrl: '/preview.png', assetTitle: '参考素材' })
    const { ctx, patches } = makeCtx({ node, runtimeNode: node })
    expect(await runAssetOrImageNode(ctx)).toBe(true)
    expect(patches).toHaveLength(1)
    expect(patches[0].patch.status).toBe('success')
    expect(patches[0].patch.output).toMatchObject({ assetId: 'a1', url: '/preview.png', text: '参考素材' })
    expect(patches[0].opts).toEqual({ history: true })
  })

  it('图片节点无生成 prompt 时按 mediaKind=image 输出自身图', async () => {
    const node = makeNode('image', { imageUrl: '/self.png', prompt: '随手记' })
    const { ctx, patches } = makeCtx({ node, runtimeNode: node })
    expect(await runAssetOrImageNode(ctx)).toBe(true)
    expect(patches[0].patch.output).toMatchObject({ url: '/self.png', text: '随手记', mediaKind: 'image' })
  })
})

describe('runAudioNode：媒体就绪判断', () => {
  it('有媒体 URL 时标记 success', async () => {
    const node = makeNode('audio', { content: '/voice.mp3' })
    const { ctx, patches, message } = makeCtx({ node, runtimeNode: node })
    expect(await runAudioNode(ctx)).toBe(true)
    expect(patches[0].patch.status).toBe('success')
    expect(message.success).toHaveBeenCalledWith('媒体已就绪')
  })

  it('无媒体时标记 ready 且不误报成功', async () => {
    const node = makeNode('audio', {})
    const { ctx, patches, message } = makeCtx({ node, runtimeNode: node })
    expect(await runAudioNode(ctx)).toBe(false)
    expect(patches[0].patch.status).toBe('ready')
    expect(message.info).toHaveBeenCalledWith('媒体节点等待上传或上游输入')
    expect(message.success).not.toHaveBeenCalled()
  })
})

describe('runMediaPickerNode：候选确认', () => {
  it('无确认结果时报错且不写 success', async () => {
    const node = makeNode('media_picker', {})
    const { ctx, patches, message } = makeCtx({ node, runtimeNode: node })
    expect(await runMediaPickerNode(ctx)).toBe(false)
    expect(patches[0].patch).toMatchObject({ status: 'error', error: '媒体选择节点需要先确认至少一项候选结果' })
    expect(message.warning).toHaveBeenCalled()
  })

  it('已确认候选按图片/资产分流写回 output', async () => {
    const selections = [
      { kind: 'image', title: '图一', url: '/a.png' },
      { kind: 'article', title: '文章', url: '/b' },
    ]
    const node = makeNode('media_picker', { selectedMediaSelections: selections })
    const { ctx, patches } = makeCtx({ node, runtimeNode: node })
    expect(await runMediaPickerNode(ctx)).toBe(true)
    const output = patches[0].patch.output as Record<string, any>
    expect(output.images).toHaveLength(1)
    expect(output.image.title).toBe('图一')
    expect(output.asset.title).toBe('文章')
    expect(output.text).toBe('图一\n文章')
  })
})

describe('runImageTransformNode / runPlatformSearchNode：输入缺失早退', () => {
  it('图片处理节点没有图片输入时报错', async () => {
    const node = makeNode('image_transform', {})
    const { ctx, patches } = makeCtx({ node, runtimeNode: node, activeInputs: [] })
    expect(await runImageTransformNode(ctx)).toBe(false)
    expect(patches[0].patch.status).toBe('error')
    expect(String(patches[0].patch.error)).toContain('需要连接一张图片')
  })

  it('搜索节点无关键词时报错', async () => {
    const node = makeNode('platform_search', {})
    const { ctx, patches } = makeCtx({ node, runtimeNode: node, prompt: '' })
    expect(await runPlatformSearchNode(ctx)).toBe(false)
    expect(patches[0].patch).toMatchObject({ status: 'error', error: '缺少关键词' })
  })

  it('搜索节点无平台连接时提示去账号中心', async () => {
    const node = makeNode('platform_search', { platform: 'bili' })
    const { ctx, patches, message } = makeCtx({ node, runtimeNode: node, prompt: '关键词', platformConns: [] })
    expect(await runPlatformSearchNode(ctx)).toBe(false)
    expect(patches[0].patch).toMatchObject({ status: 'error', error: '缺少平台连接' })
    expect(message.warning).toHaveBeenCalledWith('没有可用的bili连接 —— 请先到「账号中心」保存登录态')
  })
})

describe('runTextOrLlmNode：反推与普通文本路径互斥', () => {
  it('选了反推模式时只走反推，不再发 chat', async () => {
    const node = makeNode('text', {})
    const reverse = vi.fn(async () => {})
    const { ctx } = makeCtx({ node, runtimeNode: node, runMode: 'whole', prompt: '随便什么', reversePromptFromImage: reverse })
    expect(await runTextOrLlmNode(ctx)).toBe(true)
    expect(reverse).toHaveBeenCalledWith(node, 'whole')
  })

  it('无内容且无上游输入时标记 error', async () => {
    const node = makeNode('text', {})
    const { ctx, patches } = makeCtx({ node, runtimeNode: node, prompt: '', activeInputs: [] })
    expect(await runTextOrLlmNode(ctx)).toBe(false)
    expect(patches[0].patch).toMatchObject({ status: 'error', error: '文本节点缺少内容或上游输入' })
  })

  it('无模型选中时纯透传 prompt，不发网络', async () => {
    const node = makeNode('text', {})
    const { ctx, patches } = makeCtx({ node, runtimeNode: node, prompt: '一段文案', meta: {} })
    expect(await runTextOrLlmNode(ctx)).toBe(true)
    expect(patches[0].patch.output).toEqual({ text: '一段文案' })
    expect(patches[0].opts).toEqual({ history: true })
  })
})

describe('runVideoNode：提交前校验', () => {
  it('空提示词时回到 ready，不提交任务', async () => {
    const node = makeNode('video', {})
    const { ctx, patches, message } = makeCtx({ node, runtimeNode: node, prompt: '   ', videoConnectors: [] })
    expect(await runVideoNode(ctx)).toBe(false)
    expect(patches[0].patch).toMatchObject({ status: 'ready', error: '' })
    expect(message.warning).toHaveBeenCalledWith('请先填写视频提示词')
  })
})

describe('runVideoNode：图生视频能力选择', () => {
  it('有参考图且无图生视频后端时给出明确提示', async () => {
    const node = makeNode('video', {})
    const activeInputs: CanvasResourceInput[] = [
      { nodeId: 'img', type: 'image', title: '首帧', url: '/frame.png', targetPortId: 'source' },
    ]
    const { ctx, message } = makeCtx({
      node, runtimeNode: node, prompt: '黄昏海边', activeInputs, videoConnectors: [],
    })
    expect(await runVideoNode(ctx)).toBe(false)
    expect(message.warning).toHaveBeenCalledWith(
      '当前没有后端支持图生视频，请先在设置里配置模型',
    )
  })
})
