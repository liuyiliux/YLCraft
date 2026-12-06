# Proposal: 参考图输入与生成结果落地（canvas-media-input）

> **状态：设计待确认（2026-11-27），未开工。**
> 关联：`canvas-to-ylcraft`（画布形态迁移）。本 change 只解决「图片怎么交给供应商、生成结果怎么存」，
> 不改节点形态与画布交互。

## What

统一**参考图的输入路径**与**生成结果的存储路径**，覆盖四条会用到图的链路：

1. 画布图片节点生图（`/images/generate`）
2. AI 生图工作台（同一个端点，另一入口）
3. 图生视频（`/videos/generate`）
4. 文本节点反推提示词 / 看图（`/llm/chat`，后续迁到 `/images/reverse-prompt`）

目标是一句话：**调用方只传「引用」，由后端按目标供应商的能力决定发 base64 还是公网 URL；结果一律落成本地/素材地址，不把供应商临时链接留在画布里。**

## Why

同一个「参考图」，现在三条链路三种口径，且各自都有缺口：

| 链路 | 本地上传 / data URL | 素材库 `/api/v1/...` | 远程 http(s) | 供应商只收公网 URL 时 |
|---|---|---|---|---|
| 生图 | 压成 base64 | 读本地文件 → base64 | 原样透传 | ❌ 没有兜底，必失败 |
| 图生视频 | 本地路径 → base64 | 本地文件 | 原样透传（**连 localhost 也透传**） | ✅ `image_requires_public_url` + COS |
| 文本反推 | 前端 fetch → data URL | 同左 | 前端读不到才透传 | ⚠️ 一律 data URL，URL-only 模型仍 400 |

具体问题：

- **生图没有 COS 兜底**：视频有 `image_requires_public_url` + `_upload_start_image_to_cos`，图片侧没有对应实现。遇到只收 URL 的生图供应商（Agnes 一类）只能失败。
- **「公网 URL 透传」没有校验**：`http://127.0.0.1:8000/...`、局域网地址也会被当成公网发给供应商，直接超时/400。
- **画布把生成结果的远端 URL 当长期地址存**：`runNode` 里 `imageUrl = result.urls[0]`，URL 类供应商返回的是临时链接，过期后画布图片和引用链一起坏。
- **能力声明分散**：视频看 `default_params.image_requires_public_url`，图片看 `reference_image_field` / `reference_image_array_field` / `request_content_type`，LLM 只有 `support_vision_input`，没有统一的「传输方式」。
- **反推规则写死在前端**：12 维拆解 + JSON 输出是一段内联 prompt，Agent、工作台、画布无法复用，也无法迭代。

## What changes

| 层 | 内容 | 落点 |
|---|---|---|
| Backend | 新增统一媒体输入解析器（data URL / `/api` / 本地路径 / http(s) → base64 或 COS URL） | 新增 `app/services/media_inputs.py` |
| Backend | 连接器统一能力字段 `reference_image_transport`（auto/base64/url），兼容旧的 `image_requires_public_url` | `ai_connector` 的 `default_params` + 视频/图片/LLM 后端 |
| Backend | 生图/视频接入同一个解析器；公网判定排除 localhost/内网 | `services/ai/backends/image/generic.py`、`video/generic.py` |
| Backend | 生图结果返回稳定预览地址（`preview_url` / `preview_urls`） | `api/v1/images.py` 的 `ImageResponse` |
| Frontend | 画布生成结果优先存稳定地址，远端原地址另存 `sourceUrl` | `pages/canvas/index.tsx` |
| Frontend | 连接器编辑页：视频开关升级为三选一（自动 / base64 / 公网 URL），图片、LLM 同字段 | `pages/settings/index.tsx` |
| Backend | 反推抽成后端 skill + 端点；skill 正文移植开源 [LunarXuan/image-prompt-reverse](https://github.com/LunarXuan/image-prompt-reverse)（MIT），支持 `whole 复现整图 / style 借画风 / layout 借构图` 三种用途，正文可作 `user_note` 用途说明 | 新增 `app/services/image/reverse_prompt.py`、`app/skills/creative/image-reverse-prompt/`（SKILL.md + references/analysis-framework.md）、`POST /images/reverse-prompt` |
| Frontend | 文本节点「反推提示词」改为调新端点，下拉切换三种用途（默认复现整图） | `pages/canvas/index.tsx` |

## Out of scope

- 不改画布节点形态、不新增节点类型。
- 不重写生图/视频后端，只在参考图准备阶段接解析器。
- 不做「存量远程图批量补存素材」的自动任务；旧节点只做惰性提示（见 design）。
- 不引入对象存储新供应商（继续用腾讯云 COS）。

## 验收判据（画面 + 请求）

1. 画布引用一张**本地上传图**，对「只收 URL」的生图供应商运行：请求体里是 COS 公网 URL，不是 base64；生成成功。
2. 同一张图对「收 base64」的供应商运行：请求体里是 data URL，不产生 COS 上传。
3. 画布生成结果节点：`imageUrl` 是 `/api/v1/assets/download?...`（或等价稳定地址），刷新/隔天打开仍能显示。
4. 文本节点反推：素材库引用图不再 400；三种用途（复现整图 / 借画风 / 借构图）都返回锚点开头的中文 + 英文提示词，借画风时正文里写的用途说明（如「用这个风格画早餐店」）会换主体并剔除原题材元素。
5. 未配置 COS 时选 URL-only 供应商：报错明确写「请在设置里配置腾讯云 COS」，不是供应商的 400。
