# Design: 参考图输入与生成结果落地

> 日期：2026-11-27。状态：待确认。事实基于当前代码（3000 本体），不是推测。

## 1. 现状（代码事实）

### 1.1 四条链路怎么处理参考图

| 链路 | 入口 | 参考图从哪来 | 发出去的是什么 | 关键代码 |
|---|---|---|---|---|
| 画布生图 | `POST /api/v1/images/generate` | 节点引用（上传 data URL / 素材 `/api/v1/assets/download?...` / 上游节点图） | `reference_images` + `reference_asset_ids`；后端 `merge_reference_images` 把 asset 解析成本地路径 | `pages/canvas/index.tsx` `runNode` 图片分支；`api/v1/images.py` `_merge_reference_images` |
| 生图工作台 | 同一端点 | 本地上传 data URL / 素材 ID / 来源 URL | 同上 | `pages/image-gen/index.tsx` |
| 图生视频 | `POST /api/v1/videos/generate` | 首帧（本地路径 / data URL / URL） | 本地路径 → base64；若 `default_params.image_requires_public_url` → 先传 COS 换公网 URL | `api/v1/videos.py` 499-525；`backends/video/generic.py` 484-496 |
| 文本反推/看图 | `POST /api/v1/llm/chat` | 画布引用图 | 前端统一读成 data URL（2026-11-27 修） | `pages/canvas/index.tsx` `reversePromptFromImage` |

### 1.2 生图后端的参考图处理

`backends/image/generic.py`（`_build_request_params` 664-691）：

- `http(s)` → **原样透传**（不判断是不是 localhost / 内网）
- `data:` → 压缩后 data URL
- `/api/...` / 本地路径 → 读文件 → base64 data URL

也就是说：**图片后端没有「只收公网 URL」的兜底**，而视频后端有（`_upload_start_image_to_cos`）。
配置字段也不统一：图片用 `reference_image_field` / `reference_image_array_field` / `request_content_type=multipart` 决定塞哪里，视频用一个布尔 `image_requires_public_url`。

### 1.3 生成结果怎么存

`ImageResponse` 返回 `url` / `urls`（`images.py` 1065-1084）。但 `generic.py` 里：

- base64 类供应商：`url` = 本地服务地址（稳定）
- URL 类供应商：`url` = **供应商返回的远端链接**（可能几小时/一天后过期），本地只另存 `local_path` 与素材

画布 `runNode` 只取 `res.urls[0]` 写进节点（`imageUrl` / `previewUrl`），`res.local_path` / `asset_id` 没落到节点上。
→ URL 类供应商生成的图，隔天打开画布就可能是裂图；把它当参考图再生成时也会失败。

### 1.4 反推现在是前端内联 prompt

12 维拆解框架、JSON 输出约束、正/负/锚点解析全在 `canvas/index.tsx` 的 `reversePromptFromImage` 里。Agent、生图工作台、其他入口都复用不到，也无法单独迭代。

## 2. 设计决策

### D1 统一能力字段：`reference_image_transport`

放在连接器的 `default_params`（JSON，不需要 DB 迁移），取值：

- `auto`（默认）：保持今天的行为，但补上「本机/内网 http(s) 不算公网」的判定
- `base64`：一律内联 data URL（含把公网 URL 下载回来）
- `url`：一律要求公网 URL；本地/data/内网先上传 COS

兼容规则（读取时）：

```
transport = dp.reference_image_transport
if not transport and dp.image_requires_public_url: transport = 'url'   # 旧视频字段
if not transport: transport = 'auto'
```

**不从 `reference_image_array_field` 推断**：它只表示「塞到哪个字段」，有的供应商既收 URL 也收 base64；
按字段名推断会把现在能用的配置改坏。要做 URL-only，就在连接器里显式选 `url`。

### D2 新增解析器：`app/services/media_inputs.py`

```python
class MediaInputError(RuntimeError): ...

async def resolve_reference_images(
    refs: list[str],                 # data URL / /api/... / http(s) / 本地路径 / asset id
    *,
    transport: str = "auto",         # auto | base64 | url
    max_edge: int = 1600,
    max_images: int = 6,
    allow_retry_url: bool = False,   # auto 下 base64 失败时是否允许重试 url
) -> list[str]:
    """返回可直接放进请求体的字符串：data URL 或公网 URL。"""
```

内部三步：

1. **归一成 bytes + mime**：`data:` 解码；`/api/` 与本地路径用 `asset_file_resolver` 读盘；`http(s)` 下载（`trust_env=False`，超时 30s）；asset id 走 `reference_images_from_asset_ids`。
2. **压缩**：最长边 1600、JPEG 0.88（与画布上传同口径），避免 base64 把请求撑爆。
3. **按 transport 输出**：
   - `base64` → `data:image/jpeg;base64,...`
   - `url` → 已经是**真公网** http(s) 就透传；否则上传 COS，key = `refs/<sha1(bytes)>.<ext>`，先 HEAD 命中就跳过 PUT，返回 `public_url`
   - `auto` → 本机/data/内网 → base64；真公网 → 透传（不下载，省一次往返）

**「真公网」判定**（新增，修 1.2 的洞）：`localhost`、`127.0.0.0/8`、`0.0.0.0`、`10.x`、`172.16-31.x`、`192.168.x`、`*.local` 一律视为内网。

**COS 未配置**：`url` 模式下抛 `MediaInputError("该供应商需要公网图片 URL，请先在设置里配置腾讯云 COS")`，不要落到供应商的 400。

### D3 三个后端接入同一解析器

| 位置 | 现在 | 改成 |
|---|---|---|
| `image/generic.py` `_build_request_params` | 自己判断 http/data/api 并转 base64 | `refs = await resolve_reference_images(refs, transport=self.transport)`；transformer 仍负责塞字段 |
| `video/generic.py` `_generate` | 本地路径 → base64；`image_requires_public_url` → COS | 同一解析器；删除 `_upload_start_image_to_cos` 的重复实现 |
| `llm/chat` 视觉输入 | 前端保证 data URL | 解析器按 LLM 连接器的 transport 处理（默认 `auto`）；`support_vision_input=false` 直接拒绝带图 |

`_build_request_params` 现在是同步函数，接入异步解析器时把参考图准备上移到 `generate()` 里（`async`），`params` 只接收已解析好的列表。

### D4 生成结果落地：稳定地址进画布

后端：

- `ImageResponse` 增 `preview_url: str | None`、`preview_urls: list[str]`，由 `local_paths` 经 `to_asset_download_url()` 生成（`/api/v1/assets/download?path=...`，跨机器可解析）。
- `url` / `urls` 保持原语义（供应商原始地址），不破坏其他调用方。

前端画布：

- `imageUrl = res.preview_url || mainUrl`，`previewUrl` 同理
- 新增 `sourceUrl = mainUrl`（原始远端链接，仅做追溯）
- 多图结果的子节点同样处理
- 素材 ID 已有 `asset_hub_node_id`，一并写进节点 `metadata.assetId`，后续引用优先用它

**旧文档**：不自动批量下载。加载时若 `imageUrl` 是 http(s) 且没有 assetId，照常显示；作为参考图运行时若下载失败，报「原图链接可能已过期，请重新生成或存入素材库」。新结果从今天起不再存远端地址。

### D5 画布引用改成「引用描述」优先

- `metadata.imageReferences` 保留 `assetId` / `sourceNodeId`，`url` 只作兜底。
- 组装 `reference_images` 时：
  - 有 `assetId` → 进 `reference_asset_ids`
  - 有 `sourceNodeId` 且上游节点有 `assetId` → 进 `reference_asset_ids`
  - 只有本地上传的 data URL → 才进 `reference_images`
  - 远端 URL 且无 asset → 进 `reference_images`（后端按 transport 决定透传/下载）
- 好处：请求体不再夹带几 MB base64；同一张图换供应商不用前端重算。

### D6 反推抽成后端 skill + 端点

**端点**：`POST /api/v1/images/reverse-prompt`

```jsonc
// 请求
{
  "image": "data:... 或 /api/v1/... 或 http(s) 或 asset_id",
  "mode": "prompt | decompose | both",   // 默认 both
  "provider": "连接器名（可选，必须是视觉模型）",
  "model": "模型名（可选）",
  "language": "zh | en",                  // 提示词主语言，默认 zh
  "max_edge": 1600
}
// 响应
{
  "success": true,
  "prompt": { "positive_zh": "", "positive_en": "", "negative": "", "anchors": [] },
  "decompose": { "subject": "", "composition": "", "lighting": "", "color": "", "material": "", "style": "", "anchors": [] },
  "markdown": "结构化拆解（可直接写进文本节点）",
  "provider": "", "model": "", "transport": "base64|url"
}
```

**Skill 包**：`backend/app/skills/creative/image-reverse-prompt/SKILL.md`

- front-matter：`name: image_reverse_prompt`、`skill_type: workflow`、`risk: read`、`output_schema`
- 正文：12 维分析框架（从现有 prompt 迁移）、拆解输出的字段定义、提示词写法规则、禁止编造
- 服务 `app/services/image/reverse_prompt.py` 读取 skill 正文作为 system prompt，拼 mode 对应的输出约束

**模式语义**：

- `prompt`：只输出正/负/锚点 JSON（与现在一致，向后兼容）
- `decompose`：只输出结构化拆解（markdown + JSON），不写生图提示词
- `both`：先拆解再给提示词，`markdown` 含两段

**前端文本节点**：

- 「反推提示词」改为带下拉的分裂按钮：`拆解 + 反推（默认）/ 只反推 / 只拆解`
- 记住上次选择（localStorage）
- 写入正文：
  - `prompt` → `positive_zh`
  - `decompose` → `markdown`
  - `both` → `markdown` + 分隔线 + `positive_zh`
- `reversePrompt` / `reversePromptSource` 元数据保留，追加 `reverseMode`

图片节点的 Prompt 库与生图链路**不动**。

### D7 失败语义（前端能看懂）

| 情况 | 提示 |
|---|---|
| 没有视觉模型 | 「反推需要支持图片输入的模型，请在 AI 连接器里开启」 |
| 模型返回 400 | 「模型 X 不接受图片输入，请换视觉模型」（不再显示 httpx 原文） |
| 需要公网但 COS 未配置 | 「该供应商需要公网图片 URL，请先在设置里配置腾讯云 COS」 |
| 本机图读不到 | 「参考图读取失败：图片不在本机可读范围」 |
| 远端链接失效 | 「原图链接可能已过期，请重新生成或存入素材库」 |

### D8 观测

- 生图/视频的 task diagnostics 增 `reference_transport`（base64/url）、`reference_count`、`cos_keys`（不记 base64）。
- `/images/reverse-prompt` 的 generation log 只记 mode / provider / transport / 图片摘要（沿用 `_messages_without_inline_images` 的口径）。

## 3. 风险与取舍

1. **COS 公共读**：参考图上传后拿到链接即可访问。缓解：key 用内容 sha1（不可枚举）；隐私要求高时可改用 `signed_url(expires=7d)`，但异步任务必须保证 TTL 覆盖任务时长。
2. **重复上传**：sha1 key + HEAD 跳过，同一张图只传一次；不同压缩参数会产生不同 key（可接受）。
3. **额外延迟**：`url` 模式下本地图要先上传（通常 <1s）；`auto` 下本地图仍走 base64，不增加往返。
4. **旧画布裂图**：不做自动补存，靠新的结果落地 + 明确提示；批量补存另开需求。
5. **不改 API 语义**：`url`/`urls` 仍是供应商原地址，新字段 `preview_url(s)` 才是稳定地址，避免影响生图工作台与外部 Agent。

## 4. 任务拆分（详见 tasks.md）

1. 解析器 + 单测（纯函数：公网判定、transport 决策、sha1 key）
2. 图片后端接入 + 生图工作台回归
3. 视频后端接入（替换重复实现）
4. 结果稳定地址 + 画布存储
5. 设置页三选一
6. 反推端点 + skill + 文本节点 UI
7. 画面验收（两供应商 × 两图片来源 × 四种入口）
