/* 画布节点运行分支：从 pages/canvas/index.tsx D3-4 拆出。
   每支与原 runNode 内联代码逐字一致；依赖通过 ctx 显式注入，便于单测与阅读。
   前置取输入/拼 prompt、dispatcher 与 catch 仍留在 index.tsx。 */
import {
  chat as chatApi,
  generateImage as generateImageApi,
  generateVideo as generateVideoApi,
  saveCanvasImageAsset,
  searchCrawler,
} from '../../api'
import {
  inputSnapshot,
  mediaPickerSelections,
  nodeOutputValue,
  normalizeCanvasSearchEnvelope,
  nowIso,
  pickPromptReferenceMetadata,
  referenceAssetIdsFromInputs,
  referenceImageCollectionFromInputs,
  referenceImageUrlsFromInputs,
  stringifyNodeValue,
  transformCanvasImage,
  assetFileUrl,
  inputsForTargetPort,
  type CanvasImageTaskResult,
  type ConnectorOption,
  type ImageTransformOperation,
  type TextRunMode,
} from './canvasHelpers'
import { buildPromptFromInputs, readImageUrlAsDataUrl } from './canvasHelpers'
import { canvasNodeImageUrl, imageReferenceInputs, readCanvasImageReferences } from './imageReferences'
import {
  readMaskComposite,
  renderImageBatchPrompt,
  resolveImageBackendName,
  videoBackendSelectOptions,
  type VideoCapability,
} from './canvasParts'
import { compositeMaskedResult, pickImageSizeForAspect, readImageMeta } from './canvasImageEdit'
import { describeGenerationError } from './generationError'
import { materializeGenerationResult, videoResultMetadataPatch } from './canvasGenerationOps'
import type { CanvasConnection, CanvasDocument, CanvasNode, CanvasResourceInput } from './types'

export interface CanvasRunMessage {
  success: (content: any) => void
  warning: (content: any) => void
  error: (content: any) => void
  info: (content: any) => void
  loading: (content: any) => void
  destroy: (key: string) => void
}

export interface CanvasRunContext {
  node: CanvasNode
  runtimeNode: CanvasNode
  runtimeDocument: CanvasDocument
  runMode?: TextRunMode
  activeInputs: CanvasResourceInput[]
  referenceInputs: CanvasResourceInput[]
  meta: Record<string, any>
  basePrompt: string
  prompt: string
  imageGenPrompt: string
  imageConnectors: ConnectorOption[]
  llmConnectors: ConnectorOption[]
  videoConnectors: ConnectorOption[]
  platformConns: any[]
  patchNodeMetadata: (nodeId: string, patch: Record<string, unknown>, options?: { history?: boolean }) => void
  patchActiveDocument: (patch: Partial<CanvasDocument>, options?: { history?: boolean }) => void
  autoSnapshotCanvas: (label: string) => void
  reversePromptFromImage: (node: CanvasNode, mode: TextRunMode) => Promise<void>
  setSelectedNodeIds: (ids: string[]) => void
  message: CanvasRunMessage
}

export async function runImageNode(ctx: CanvasRunContext): Promise<boolean> {
  const { runtimeNode, runtimeDocument, activeInputs, meta, imageGenPrompt, imageConnectors, referenceInputs, patchNodeMetadata, patchActiveDocument, autoSnapshotCanvas, message } = ctx
        const imageBackendName = resolveImageBackendName(meta, imageConnectors, referenceInputs.length ? 'image_to_image' : 'text_to_image')
        const imageBackend = imageConnectors.find((item) => item.name === imageBackendName)
        /* 2026-12-12：区分「主图」与「参考图」。
           - `source` 端口连进来的图是**要改的主体**，传 `source_image`（后端会把它排在图片列表
             第一位，模型据此判断"改哪张"）；
           - 参考内容（显式 imageReferences）与其余连线是**照画的素材**，传 `reference_images`。
           此前全部塞进 reference_images，模型收到几张平级的图，分不清谁是主体 ——
           表现为"换手链参考图不生效 / 把参考图当主体改了"。 */
        const sourcePortRef = referenceInputs.find(
          (input) => input.targetPortId === 'source' && input.type === 'image' && input.url,
        )
        /* 没有「来源」连线时，节点自己的图就是主体（就地改图）。
           注意 imageReferenceInputs 明确不把自身图算参考，所以此前"改自己的图"时
           原图压根没发给模型，模型只能照着参考图重画 —— 这是"生成结果和原图不像"
           的另一半原因。 */
        const sourceImageUrl = sourcePortRef?.url || canvasNodeImageUrl(runtimeNode) || ''
        const referenceImages = referenceInputs.filter((input) => input !== sourcePortRef)
        const genCount = Math.max(1, Math.min(4, Number(meta.count) || 1))
        /* 蒙版改图：尺寸必须跟原图同比例，否则模型在另一套构图里重画，贴回去会错位。 */
        const maskComposite = readMaskComposite(meta)
        const maskSize = maskComposite
          ? pickImageSizeForAspect(imageBackend?.supported_sizes, maskComposite.width, maskComposite.height)
          : ''
        const requestedSize = maskSize || meta.size || '1024x1024'
        patchNodeMetadata(runtimeNode.id, { status: 'running', error: '', lastRunAt: nowIso() })
        /* 覆盖前先留一版（节流）：生图会顶掉这张图，回退的唯一依据就是这一刻 */
        autoSnapshotCanvas(`生成前 · ${runtimeNode.title}`)
        try {
          const res = await generateImageApi({
            prompt: imageGenPrompt,
            provider: imageBackendName,
            model: meta.model || imageBackend?.model || imageBackend?.default_model || undefined,
            size: requestedSize,
            n: genCount,
            /* 有素材 ID 的引用只传 ID：后端能解析到最新版本，也不必把 base64 塞进请求体 */
            source_image: sourceImageUrl || undefined,
            reference_images: referenceImages.filter((input) => !input.assetId && input.url).map((input) => input.url as string),
            reference_asset_ids: referenceImages.map((input) => input.assetId).filter((value): value is string => Boolean(value)),
            reference_image_collection: referenceImages.map((input) => ({ url: input.url || '', asset_id: input.assetId || '', source_node_id: input.nodeId })),
            prompt_reference_id: meta.promptReferenceId || undefined,
            prompt_reference_title: meta.promptReferenceTitle || undefined,
            source_type: 'creative_canvas_image_node',
            source_title: runtimeNode.title,
          }) as CanvasImageTaskResult
          const genUrls = (res?.urls || (res?.url ? [res.url] : [])).filter(Boolean)
          if (!res?.success || !genUrls.length) {
            throw new Error(describeGenerationError(res?.provider || imageBackendName, res?.error || '生图失败'))
          }
          /* 稳定地址优先（本地/素材），供应商原链接只留作追溯：
             URL 类供应商的链接几小时后就失效，画布不能拿它当图片地址。 */
          const stableUrls = (res.preview_urls || (res.preview_url ? [res.preview_url] : [])).filter(Boolean)
          let mainUrl = stableUrls[0] || genUrls[0]
          const sourceUrl = genUrls[0] || mainUrl
          /* 蒙版改图的落地点：模型是整图重画的，标记区外（手、背景、衣服）它都会顺手改。
             这里按纯蒙版把结果「只取标记区」贴回原图，标记区外 100% 用原图像素 —— 手一定不变。
             前提是结果图与原图同比例；比例不一致说明模型换了构图，贴回去会错位，只能放弃合成并说明。 */
          let composedAssetId = ''
          let compositeApplied = false
          if (maskComposite) {
            const resultMeta = maskSize ? await readImageMeta(mainUrl).catch(() => null) : null
            const ratioMatched = Boolean(
              resultMeta
              && maskComposite.width > 0
              && maskComposite.height > 0
              && Math.abs(Math.log((resultMeta.width / resultMeta.height) / (maskComposite.width / maskComposite.height))) < 0.03,
            )
            if (!maskSize) {
              message.warning({
                content: '当前模型只出固定尺寸（如 1K 方图），结果比例和原图不一致，已跳过「只改标记区」合成，手部可能仍被改。换一个支持同比例尺寸的模型即可保证。',
                duration: 8,
              })
            } else if (!ratioMatched) {
              message.warning({
                content: `模型实际出图 ${resultMeta ? `${resultMeta.width}×${resultMeta.height}` : '尺寸未知'}，与原图 ${maskComposite.width}×${maskComposite.height} 比例不一致，已跳过合成（手部可能仍被改）。`,
                duration: 8,
              })
            } else {
              const loadingKey = `mask-composite-${runtimeNode.id}`
              message.loading({ content: '把标记区贴回原图…', key: loadingKey, duration: 0 })
              const composed = await compositeMaskedResult({
                resultUrl: mainUrl,
                baseUrl: maskComposite.baseUrl,
                maskUrl: maskComposite.maskUrl,
                width: maskComposite.width,
                height: maskComposite.height,
              })
              message.destroy(loadingKey)
              if (!composed) {
                message.warning('合成失败（图片可能因跨域无法读取），已保留模型原图，手部可能仍被改。')
              } else {
                const assetResponse = await saveCanvasImageAsset({
                  image_data_url: composed.dataUrl,
                  title: `${runtimeNode.title} 合成`,
                  canvas_document_id: runtimeDocument.id,
                  canvas_node_id: runtimeNode.id,
                }) as { data?: { asset_id?: string; asset_url?: string } }
                const composedUrl = String(assetResponse?.data?.asset_url || '')
                if (composedUrl) {
                  mainUrl = composedUrl
                  composedAssetId = String(assetResponse?.data?.asset_id || '')
                  compositeApplied = true
                } else {
                  message.warning('合成图上传失败，已保留模型原图。')
                }
              }
            }
          }
          const updatedSelf: CanvasNode = {
            ...runtimeNode,
            metadata: {
              ...meta,
              status: 'success',
              imageUrl: mainUrl,
              previewUrl: mainUrl,
              sourceUrl,
              assetId: composedAssetId || res.asset_hub_node_id || res.asset_id || meta.assetId || '',
              source: 'canvas_generation',
              model: String(meta.model || imageBackend?.model || imageBackend?.default_model || ''),
              modelLabel: meta.modelLabel || '',
              size: requestedSize,
              /* 有值 = 这张图是「只改标记区」的合成结果；没值 = 模型原图（可能手部也被改） */
              maskCompositeApplied: compositeApplied || undefined,
              output: { url: mainUrl, sourceUrl, prompt: imageGenPrompt, model: res.model || '', provider: res.provider || '' },
              generatedPrompt: imageGenPrompt,
              error: '',
              lastRunAt: nowIso(),
            },
          }
          let extraNodes: CanvasNode[] = []
          let extraConnections: CanvasConnection[] = []
          if (genUrls.length > 1) {
            const materialized = materializeGenerationResult(runtimeDocument, runtimeNode, res, {
              prompt: imageGenPrompt,
              inputSnapshot: inputSnapshot(activeInputs),
              provider: imageBackendName || '',
              model: String(meta.model || imageBackend?.model || imageBackend?.default_model || ''),
              generationMode: 'text_to_image',
              promptReferenceMetadata: pickPromptReferenceMetadata(meta),
              skipFirst: true,
            })
            extraNodes = materialized.resultImageNodes
            extraConnections = materialized.resultConnections
          }
          patchActiveDocument({
            nodes: [...runtimeDocument.nodes.map((item) => item.id === runtimeNode.id ? updatedSelf : item), ...extraNodes],
            connections: [...runtimeDocument.connections, ...extraConnections],
          }, { history: true })
          message.success(genUrls.length > 1 ? `已生成 ${genUrls.length} 张` : '图片已生成')
          return true
        } catch (error) {
          const genError = error instanceof Error ? error.message : '生图失败'
          patchNodeMetadata(runtimeNode.id, { status: 'error', error: genError, lastRunAt: nowIso() })
          message.warning(genError)
          return false
        }
}

export async function runTextOrLlmNode(ctx: CanvasRunContext): Promise<boolean> {
  const { runtimeNode, runtimeDocument, runMode, prompt, activeInputs, meta, llmConnectors, reversePromptFromImage, patchNodeMetadata, message } = ctx
        /* 运行模式选了反推类（复现整图/借画风/借构图）时，运行 = 反推：按 skill 出提示词写回正文；
           「不反推」才走下面的普通 chat。反推自己会 patch 结果与历史，不重复记运行态。 */
        if (runMode && runMode !== 'none') {
          await reversePromptFromImage(runtimeNode, runMode)
          return true
        }
        if (!prompt) {
          const error = '文本节点缺少内容或上游输入'
          message.warning(error)
          patchNodeMetadata(runtimeNode.id, { status: 'error', error, lastRunAt: nowIso() })
          return false
        }
        /* 选了文本模型才调模型；没选就纯透传（文本仍是内容源，可被下游生图拼接）。 */
        if (String(meta.connectorId || meta.connectorName || '').trim()) {
          /* 看图运行（2026-11-27）：参考栏/上游连线里有图且模型支持视觉时，把图随消息发给模型，
             支持「图片的内容是什么」这类问答。反推按钮走的是 /images/reverse-prompt（输出生图提示词），
             这里走 /llm/chat（普通对话）——两条链路的区别就在入口，不靠模式下拉。 */
          const visionImageRefs: { url: string; assetId: string }[] = []
          inputsForTargetPort(activeInputs, 'context')
            .filter((input) => input.type === 'image' && input.url)
            .forEach((input) => visionImageRefs.push({ url: input.url, assetId: input.assetId || '' }))
          readCanvasImageReferences(meta).forEach((reference) => {
            if (reference.url && !visionImageRefs.some((item) => item.url === reference.url)) {
              visionImageRefs.push({ url: reference.url, assetId: reference.assetId || '' })
            }
          })
          const limitedImageRefs = visionImageRefs.slice(0, 4)
          const supportsVision = (connector: ConnectorOption | undefined) =>
            Boolean(connector && (connector.support_vision_input || (connector.capabilities || []).includes('vision')))
          const selectedConnector = llmConnectors.find(
            (item) => item.id === meta.connectorId || item.name === meta.connectorName,
          )
          let runConnector = selectedConnector
          if (limitedImageRefs.length && !supportsVision(runConnector)) {
            runConnector = llmConnectors.find((item) => item.is_default && supportsVision(item))
              || llmConnectors.find((item) => supportsVision(item))
          }
          let messageContent: string | Array<Record<string, unknown>> = prompt
          if (limitedImageRefs.length) {
            if (!runConnector) {
              message.warning('参考内容里有图片，但没有支持视觉的模型可调，本次按纯文本运行')
            } else {
              try {
                const imageDataUrls: string[] = []
                for (const ref of limitedImageRefs) {
                  imageDataUrls.push(await readImageUrlAsDataUrl(ref.url))
                }
                if (runConnector !== selectedConnector) {
                  message.info(`当前模型不看图，已改用视觉模型「${runConnector.name}」运行`)
                }
                messageContent = [
                  { type: 'text', text: prompt },
                  ...imageDataUrls.map((url) => ({ type: 'image_url', image_url: { url } })),
                ]
              } catch (error) {
                message.warning(`${error instanceof Error ? error.message : '参考图读取失败'}；本次按纯文本运行`)
              }
            }
          }
          const res = await chatApi({
            messages: [{ role: 'user', content: messageContent }],
            provider: runConnector ? runConnector.name : (meta.connectorId || meta.connectorName || undefined),
            model: runConnector && runConnector !== selectedConnector ? runConnector.model : (meta.model || undefined),
            temperature: 0.7,
            log_scene: 'creative_canvas',
            log_ref_id: runtimeDocument.id,
            log_stage: 'text_node',
            log_request: { canvas_id: runtimeDocument.id, node_id: runtimeNode.id, inputs: inputSnapshot(activeInputs) },
          })
          if (!res?.success) throw new Error(res?.error || '文本生成失败')
          patchNodeMetadata(
            runtimeNode.id,
            { status: 'success', output: { text: res.content || '', usage: res.usage || null }, error: '', lastRunAt: nowIso() },
            { history: true },
          )
          message.success('文本生成完成')
          return true
        }
        patchNodeMetadata(
          runtimeNode.id,
          { status: 'success', output: { text: prompt }, error: '', lastRunAt: nowIso() },
          { history: true },
        )
        message.success('节点已输出')
        return true
}

export async function runAssetOrImageNode(ctx: CanvasRunContext): Promise<boolean> {
  const { runtimeNode, meta, patchNodeMetadata, message } = ctx
        const output = runtimeNode.type === 'asset'
          ? {
              assetId: meta.assetId || '',
              text: stringifyNodeValue(meta.assetTitle || meta.assetId || ''),
              url: meta.previewUrl || '',
              assetType: meta.assetType || '',
            }
          : {
              url: canvasNodeImageUrl(runtimeNode),
              assetId: meta.assetId || '',
              text: stringifyNodeValue(meta.prompt || meta.assetTitle || runtimeNode.title),
              mediaKind: 'image',
            }
        patchNodeMetadata(runtimeNode.id, { status: 'success', output, error: '', lastRunAt: nowIso() }, { history: true })
        message.success('节点已输出')
        return true
}

export async function runMediaPickerNode(ctx: CanvasRunContext): Promise<boolean> {
  const { runtimeNode, patchNodeMetadata, message } = ctx
        const selections = mediaPickerSelections(runtimeNode)
        if (!selections.length) {
          const error = '媒体选择节点需要先确认至少一项候选结果'
          message.warning(error)
          patchNodeMetadata(runtimeNode.id, { status: 'error', error, lastRunAt: nowIso() })
          return false
        }
        const images = selections.filter((selection) => String(selection.kind || '') === 'image')
        const primaryImage = images[0]
        const primaryAsset = selections.find((selection) => String(selection.kind || '') !== 'image')
        const output = {
          image: primaryImage || undefined,
          images,
          asset: primaryAsset || undefined,
          text: selections.map((selection) => String(selection.text || selection.title || '')).filter(Boolean).join('\n'),
          selections,
        }
        patchNodeMetadata(runtimeNode.id, { status: 'success', output, error: '', lastRunAt: nowIso() }, { history: true })
        message.success(`已确认 ${selections.length} 项媒体选择`)
        return true
}

export async function runImageTransformNode(ctx: CanvasRunContext): Promise<boolean> {
  const { runtimeNode, activeInputs, meta, patchNodeMetadata, message } = ctx
        const sourceInput = inputsForTargetPort(activeInputs, 'source').find((input) => input.type === 'image' && input.url)
        if (!sourceInput?.url) {
          const error = '图片处理节点需要连接一张图片到“图片”输入'
          message.warning(error)
          patchNodeMetadata(runtimeNode.id, { status: 'error', error, lastRunAt: nowIso() })
          return false
        }
        const result = await transformCanvasImage(sourceInput.url, {
          operation: String(meta.operation || 'resize') as ImageTransformOperation,
          width: Number(meta.width) || undefined,
          height: Number(meta.height) || undefined,
          format: String(meta.format || 'png'),
          brightness: Number(meta.brightness) || 1,
          contrast: Number(meta.contrast) || 1,
          watermarkText: String(meta.watermarkText || ''),
        })
        const output = {
          url: result.url,
          width: result.width,
          height: result.height,
          format: result.format,
          source: 'canvas_image_transform',
          sourceNodeId: sourceInput.nodeId,
          sourceAssetId: sourceInput.assetId || '',
          operation: String(meta.operation || 'resize'),
        }
        patchNodeMetadata(
          runtimeNode.id,
          {
            status: 'success',
            source: 'canvas_image_transform',
            sourceNodeId: sourceInput.nodeId,
            sourceAssetId: sourceInput.assetId || '',
            output,
            imageUrl: result.url,
            previewUrl: result.url,
            error: '',
            lastRunAt: nowIso(),
          },
          { history: true },
        )
        message.success('图片处理完成')
        return true
}

export async function runPlatformSearchNode(ctx: CanvasRunContext): Promise<boolean> {
  const { runtimeNode, prompt, meta, platformConns, patchNodeMetadata, message } = ctx
        const keyword = prompt || String(meta.searchKeyword || '').trim()
        if (!keyword) {
          message.warning('搜索节点缺少关键词')
          patchNodeMetadata(runtimeNode.id, { status: 'error', error: '缺少关键词', lastRunAt: nowIso() })
          return false
        }
        const platform = String(meta.platform || 'bili')
        // ⚠️ 必须传 conn_id（2026-09-27 修）：
        // 不传的话后端拿不到 Cookie，抖音会返回 status_code=2483（游客态）
        // → 结果恒为空。表现是"找到 0 条结果"，
        //   看起来像关键词没内容，实际是没带登录态。
        //
        // 连接存在平台搜索节点的 metadata 里（用户在该节点上选），
        // 没有就用同平台的第一个活跃连接兜底。
        const connId = String(meta.connId || '')
          || platformConns.find((c: any) => c.platform === platform)?.id
          || ''
        if (!connId) {
          message.warning(`没有可用的${platform}连接 —— 请先到「账号中心」保存登录态`)
          patchNodeMetadata(runtimeNode.id, {
            status: 'error', error: '缺少平台连接', lastRunAt: nowIso(),
          })
          return false
        }
        const res = await searchCrawler({
          platform,
          keyword,
          max_results: Number(meta.maxResults || 10),
          conn_id: connId,
        })
        const results = Array.isArray(res?.results) ? res.results : (Array.isArray(res?.data) ? res.data : [])
        const output = normalizeCanvasSearchEnvelope(results, {
          query: keyword,
          platform: String(meta.platform || 'bili'),
        })
        patchNodeMetadata(
          runtimeNode.id,
          { status: 'success', output: { ...output, raw: res }, error: '', lastRunAt: nowIso() },
          { history: true },
        )
        message.success(`搜索完成：${output.images.length} 图片 / ${output.videos.length} 视频 / ${output.articles.length} 图文`)
        return true
}

export async function runImageModelNode(ctx: CanvasRunContext): Promise<boolean> {
  const { runtimeNode, runtimeDocument, activeInputs, basePrompt, prompt, meta, imageConnectors, patchNodeMetadata, patchActiveDocument, setSelectedNodeIds, message } = ctx
        const batchPromptInputs = runtimeNode.type === 'image_batch' ? inputsForTargetPort(activeInputs, 'prompts') : []
        const batchMode = String(meta.batchPromptMode || 'fixed')
        if (!prompt && !(runtimeNode.type === 'image_batch' && batchMode === 'indexed' && batchPromptInputs.length)) {
          message.warning('生图节点缺少 Prompt 或上游输入')
          patchNodeMetadata(runtimeNode.id, { status: 'error', error: '缺少 Prompt 或上游输入', lastRunAt: nowIso() })
          return false
        }
        const imageBackendName = resolveImageBackendName(meta, imageConnectors)
        const imageBackend = imageConnectors.find((item) => item.name === imageBackendName)
        if (runtimeNode.type === 'image_batch') {
          const batchInputs = inputsForTargetPort(activeInputs, 'items').filter((input) => input.type === 'image' && input.url)
          if (!batchInputs.length) {
            const error = '逐图生图需要把图片集连接到“逐项图片”输入端'
            message.warning(error)
            patchNodeMetadata(runtimeNode.id, { status: 'error', error, lastRunAt: nowIso() })
            return false
          }
          const results: CanvasImageTaskResult[] = []
          const batchItems: Array<Record<string, unknown>> = []
          for (let index = 0; index < batchInputs.length; index += 1) {
            const item = batchInputs[index]
            const itemPrompt = batchMode === 'indexed'
              ? String(batchPromptInputs[index]?.text || '').trim()
              : batchMode === 'template'
                ? renderImageBatchPrompt(prompt, item, index).trim()
                : prompt
            if (!itemPrompt) throw new Error(`第 ${index + 1} 项缺少可用 Prompt`)
            const itemResult = await generateImageApi({
              prompt: itemPrompt,
              provider: imageBackendName,
              model: meta.model || imageBackend?.model || imageBackend?.default_model || undefined,
              size: meta.size || '1024x1024',
              n: 1,
              reference_images: item.url ? [item.url] : [],
              reference_asset_ids: item.assetId ? [item.assetId] : [],
              reference_image_collection: [{ url: item.url || '', asset_id: item.assetId || '', source_node_id: item.nodeId }],
              source_type: 'creative_canvas_batch',
              source_title: runtimeNode.title,
            }) as CanvasImageTaskResult
            if (!itemResult?.success || itemResult.status === 'pending' || itemResult.status === 'running') {
              throw new Error(`第 ${index + 1} 项未完成：${itemResult?.error || '当前批处理仅支持同步返回的图片模型'}`)
            }
            results.push(itemResult)
            batchItems.push({ index, sourceNodeId: item.nodeId, sourceTitle: item.title, url: item.url || '', prompt: itemPrompt, status: 'success', outputUrls: itemResult.urls || (itemResult.url ? [itemResult.url] : []) })
            patchNodeMetadata(runtimeNode.id, { batchItems: [...batchItems], batchProgress: { completed: index + 1, total: batchInputs.length } })
          }
          const aggregate: CanvasImageTaskResult = {
            success: true,
            urls: results.flatMap((item) => item.urls || (item.url ? [item.url] : [])),
            all_local_paths: results.flatMap((item) => item.all_local_paths || (item.local_path ? [item.local_path] : [])),
            all_asset_ids: results.flatMap((item) => item.all_asset_ids || (item.asset_id ? [item.asset_id] : [])),
            provider: imageBackendName,
            model: String(meta.model || imageBackend?.model || imageBackend?.default_model || ''),
          }
          const materialized = materializeGenerationResult(runtimeDocument, runtimeNode, aggregate, {
            prompt,
            inputSnapshot: inputSnapshot(activeInputs),
            provider: imageBackendName || '',
            model: String(meta.model || imageBackend?.model || imageBackend?.default_model || ''),
            generationMode: 'batch_each_image',
            promptReferenceMetadata: pickPromptReferenceMetadata(meta),
          })
          patchActiveDocument({
            nodes: [...runtimeDocument.nodes.map((item) => item.id === runtimeNode.id ? { ...item, metadata: { ...(item.metadata || {}), status: 'success' as CanvasNode['metadata']['status'], output: materialized.output, batchItems, batchProgress: { completed: batchInputs.length, total: batchInputs.length }, generatedPrompt: prompt, error: '', lastRunAt: nowIso() } } : item), ...materialized.resultImageNodes],
            connections: [...runtimeDocument.connections, ...materialized.resultConnections],
          }, { history: true })
          message.success(`逐图生图完成：${batchInputs.length} 项`)
          return true
        }
        const res = await generateImageApi({
          prompt,
          provider: imageBackendName,
          model: meta.model || imageBackend?.model || imageBackend?.default_model || undefined,
          size: meta.size || '1024x1024',
          n: 1,
          reference_images: referenceImageUrlsFromInputs(inputsForTargetPort(activeInputs, 'reference'), basePrompt),
          reference_asset_ids: referenceAssetIdsFromInputs(inputsForTargetPort(activeInputs, 'reference'), basePrompt),
          reference_image_collection: referenceImageCollectionFromInputs(inputsForTargetPort(activeInputs, 'reference'), basePrompt),
          prompt_reference_id: meta.promptReferenceId || undefined,
          prompt_reference_source_id: meta.promptReferenceSourceId || undefined,
          prompt_reference_title: meta.promptReferenceTitle || undefined,
          prompt_reference_category: meta.promptReferenceCategory || undefined,
          prompt_reference_source_url: meta.promptReferenceSourceUrl || undefined,
          source_type: 'creative_canvas',
          source_title: runtimeNode.title,
        })
        if (!res?.success) {
          throw new Error(describeGenerationError(res?.provider || imageBackendName, res?.error || '生图失败'))
        }
        const promptReferenceMetadata = pickPromptReferenceMetadata(meta)
        const generationMode = String(meta.mode || 'text_to_image')
        const result = res as CanvasImageTaskResult
        const isPending = result.status === 'pending' || result.status === 'running'
        if (isPending && result.task_id) {
          const pendingOutput = {
            urls: [],
            localPaths: [],
            assetIds: [],
            taskId: result.task_id,
            externalTaskId: result.external_task_id || '',
            provider: imageBackendName || '',
            model: meta.model || imageBackend?.model || imageBackend?.default_model || '',
            modelLabel: meta.modelLabel || '',
            inputs: inputSnapshot(activeInputs),
            raw: result,
          }
          patchNodeMetadata(runtimeNode.id, {
            status: 'running',
            output: pendingOutput,
            generatedPrompt: prompt,
            asyncTaskId: result.task_id,
            asyncTaskProvider: imageBackendName || '',
            asyncTaskStatus: result.status || 'pending',
            asyncTaskProgress: Number(result.progress || 0),
            error: '',
            lastRunAt: '',
          }, { history: true })
          message.success('生图任务已提交，画布会自动回填结果')
          return true
        }

        const materialized = materializeGenerationResult(runtimeDocument, runtimeNode, result, {
          prompt,
          inputSnapshot: inputSnapshot(activeInputs),
          provider: imageBackendName || '',
          model: String(meta.model || imageBackend?.model || imageBackend?.default_model || ''),
          generationMode,
          promptReferenceMetadata,
        })
        patchActiveDocument({
          nodes: [
            ...runtimeDocument.nodes.map((item) => (
              item.id === runtimeNode.id
                ? {
                    ...item,
                    metadata: {
                      ...(item.metadata || {}),
                      status: 'success' as CanvasNode['metadata']['status'],
                      output: materialized.output,
                      generatedPrompt: prompt,
                      asyncTaskId: '',
                      asyncTaskStatus: 'done',
                      asyncTaskProgress: 100,
                      error: '',
                      lastRunAt: nowIso(),
                    },
                  }
                : item
            )),
            ...materialized.resultImageNodes,
          ],
          connections: [...runtimeDocument.connections, ...materialized.resultConnections],
        }, { history: true })
        if (materialized.resultImageNodes.length) setSelectedNodeIds([materialized.resultImageNodes[0].id])
        message.success('生图节点运行完成')
        return true
}

export async function runVideoNode(ctx: CanvasRunContext): Promise<boolean> {
  const { node, runtimeNode, activeInputs, meta, prompt, videoConnectors, patchNodeMetadata, message } = ctx
        if (!prompt.trim()) {
          message.warning('请先填写视频提示词')
          patchNodeMetadata(runtimeNode.id, { status: 'ready', error: '' }, { history: true })
          return false
        }
        /* 有参考图走图生视频、没有走文生视频；跟卡面板同一口径（imageReferenceInputs）。
           首帧就是第一张参考图（素材库选的或上游连的），不再随便抓 activeInputs。 */
        const referenceImages = imageReferenceInputs(runtimeNode, activeInputs)
        const videoCapability: VideoCapability = referenceImages.length ? 'image_to_video' : 'text_to_video'
        const availableOptions = videoBackendSelectOptions(videoConnectors, videoCapability)
        const savedValue = `${String(meta.videoBackend || meta.connectorId || meta.provider || '')}::${String(meta.model || '')}`
        const chosen = availableOptions.find((option) => option.value === savedValue)
          || availableOptions[0]
        if (!chosen) {
          message.warning(`当前没有后端支持${videoCapability === 'image_to_video' ? '图生视频' : '文生视频'}，请先在设置里配置模型`)
          patchNodeMetadata(runtimeNode.id, { status: 'ready', error: '' }, { history: true })
          return false
        }
        const provider = chosen.backendName
        const model = chosen.model
        /* 后端 capabilities 没有 generate_audio 时默认 true 会被 422 拒绝，必须显式按能力发送。 */
        const supportsAudio = Boolean(videoConnectors
          .find((backend) => backend.name === provider)
          ?.capabilities?.includes('generate_audio'))
        const startImage = referenceImages[0]?.url ? assetFileUrl(referenceImages[0].url) : undefined
        /* keyframe（图生视频）模式供应商不允许带 aspect_ratio——输出宽高比跟随首帧图。
           文生视频才传比例；后端与连接器模板也会再兜一层，避免别的入口踩同一个 400。 */
        const result: any = await generateVideoApi({
          prompt,
          duration: Number(meta.videoDuration) || 5,
          resolution: String(meta.videoResolution || '720p'),
          ...(startImage ? {} : { aspect_ratio: String(meta.videoRatio || '9:16') }),
          provider: provider || undefined,
          model: model || undefined,
          generate_audio: supportsAudio,
          start_image: startImage,
          source_type: 'creative_canvas_video_node',
          source_title: node.title || '画布视频节点',
        })
        if (result?.success === false || result?.status === 'error' || result?.status === 'failed') {
          throw new Error(result?.error || '视频生成提交失败')
        }
        const taskId = String(result?.task_id || '')
        if (result?.status === 'done' || result?.terminal) {
          patchNodeMetadata(runtimeNode.id, videoResultMetadataPatch(result || {}), { history: true })
          message.success('视频生成完成')
          return true
        }
        if (!taskId) throw new Error('视频服务未返回任务 ID，无法跟踪生成结果')
        patchNodeMetadata(runtimeNode.id, {
          status: 'running',
          error: '',
          generatedPrompt: prompt,
          generationMode: videoCapability,
          asyncTaskId: taskId,
          asyncTaskProvider: String(result?.provider || provider || ''),
          asyncTaskStatus: String(result?.status || 'pending'),
          asyncTaskProgress: Number(result?.progress || 0),
          lastRunAt: '',
        }, { history: true })
        message.info('视频任务已提交，画布会自动回填结果')
        return true
}

export async function runAudioNode(ctx: CanvasRunContext): Promise<boolean> {
  const { node, runtimeNode, patchNodeMetadata, message } = ctx
        const mediaValue = nodeOutputValue(runtimeNode)
        const ready = Boolean(mediaValue)
        patchNodeMetadata(runtimeNode.id, {
          status: ready ? 'success' : 'ready',
          error: '',
          lastRunAt: nowIso(),
        }, { history: true })
        if (ready) message.success('媒体已就绪')
        else message.info('媒体节点等待上传或上游输入')
        return ready
}

