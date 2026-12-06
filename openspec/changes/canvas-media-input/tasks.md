# Tasks: canvas-media-input

> 设计见 `design.md`，验收判据见 `proposal.md`。本 change 未开工，任务按依赖顺序排列。

## Phase 1 解析器（后端地基）

- [x] 1.1 新增 `app/services/media_inputs.py`
  - `read_media_ref(ref)`：data URL / `/api/...` / 本地路径 / http(s) / asset id → bytes + mime
  - `is_public_http_url(url)`：排除 localhost / 回环 / 私网 / 链路本地 / 保留段 / 单段主机名
  - `resolve_reference_images(refs, transport, max_edge, max_images)`：auto / base64 / url 三态
  - COS 上传：key `refs/<sha1(bytes)>.<ext>`，HEAD 命中跳过；COS 未配置抛 `MediaInputError`
- [ ] 1.2 单测：公网判定（含 IPv6/localhost 变体）、transport 决策、去重、超张数截断、COS 缺失报错（已手工实测素材 ID/相对地址/data URL/http 四来源，pytest 未落）
- [x] 1.3 连接器读取：`default_params.reference_image_transport`，兼容 `image_requires_public_url`（映射为 url）

## Phase 2 生图链路接入

- [ ] 2.1 `image/generic.py`：参考图准备上移到 `async generate()`，调 `resolve_reference_images(self.transport)`
- [ ] 2.2 `_build_request_params` 只接收已解析列表；`reference_image_array_field` / `reference_image_field` / multipart 的落位逻辑不变
- [ ] 2.3 回归：`/images/generate` 三种参考图来源（data URL / 素材 asset id / 远端 URL）× auto，请求体与今天一致
- [ ] 2.4 新增：只收 URL 的供应商（临时 mock）→ 请求体是 COS 公网 URL；COS 未配置时报明确错误

## Phase 3 视频链路接入

- [ ] 3.1 `video/generic.py` 改用同一解析器；删除 `_upload_start_image_to_cos` 重复实现
- [ ] 3.2 `videos.py` 499-525 的提前分支简化：不再在此处判断 transport（后端自己判）
- [ ] 3.3 回归：Agnes（URL-only）+ 本地 base64 首帧；`http://127.0.0.1` 不再透传

## Phase 4 结果落地

- [ ] 4.1 `ImageResponse` 增 `preview_url` / `preview_urls`（`to_asset_download_url`）
- [ ] 4.2 画布单个结果：`imageUrl/previewUrl = preview_url || urls[0]`，新增 `sourceUrl`
- [ ] 4.3 画布多图子节点同样处理；`assetId` 写入节点 metadata
- [ ] 4.4 旧节点：作为参考图运行且远端链接失效时给明确提示（不自动批量补存）

## Phase 5 画布引用收口

- [ ] 5.1 `reference_images` 组装：assetId / 上游 assetId 优先走 `reference_asset_ids`，data URL 才进 `reference_images`
- [ ] 5.2 `metadata.imageReferences` 保留 `assetId` 优先，`url` 仅兜底
- [ ] 5.3 回归：引用上游生成图（远端 URL）→ 换供应商不必前端重算

## Phase 6 设置页

- [ ] 6.1 连接器编辑：视频开关升级为「参考图传输：自动 / base64 / 公网 URL」三选一
- [ ] 6.2 图片、LLM 连接器同字段（LLM 文案：视觉输入图片的传输方式）
- [ ] 6.3 保存/回读 `default_params.reference_image_transport`，旧值兼容

## Phase 7 反推 skill（2026-11-27 用户纠偏：skill 必须用他发过的 LunarXuan/image-prompt-reverse，不是自造拆解框架）

- [x] 7.1 移植 skill 正文：`backend/app/skills/creative/image-reverse-prompt/SKILL.md`（确定复现什么：whole 整图 / style 画风 / layout 构图、画面证据、交付与负面词规则）+ `references/analysis-framework.md`（12 维内部分析框架，逐字保留，MIT 署名）
- [x] 7.2 `app/services/image/reverse_prompt.py`：读 skill 正文 + 12 维框架拼 system、模式与 user_note 双处注入（system + user 消息，user 优先级最高）、调视觉模型、解析 JSON（positive_zh / positive_en / negative / anchors）、markdown 渲染
- [x] 7.3 `POST /api/v1/images/reverse-prompt`（image / mode / user_note / provider / model / language / max_edge），图片走 media_inputs（素材 ID 优先，auto transport）
- [x] 7.4 前端文本节点：反推按钮下拉三种用途（复现整图（默认）/ 借画风 / 借构图），记住上次模式（旧值回退默认）；正文非占位句时作 user_note 传给 skill；markdown 写回正文，英/负/锚点存 `reversePrompt`
- [x] 7.5 实测：真实素材 + qwen3.8-27b 三种模式全通——whole 出锚点开头中英提示词（画面无误差时不给负面词）；style + 「用这个风格画一家清晨的早餐店」正确换主体并剔除原题材（负面词含 人物/猫耳/cosplay/展会）；layout 保留构图锚点。浏览器 mock 验收：菜单三项、mode=style、user_note 正确、markdown 写回、无 Prompt库、零报错
- [x] 7.6 上容器验证（2026-11-27）：整套跑在 Docker，后端改码要 `docker compose up -d --build backend`（前端 src 挂载刷新即生效）。容器内修掉素材 ID 直读 bug（`reference_images_from_asset_ids` 返回 DB 相对路径，必须 `resolve_asset_file` 按项目根解析）；style 遵循度靠 user 消息里压模式硬指令（MODE_DIRECTIVES）+ temp 0.2 稳定，登录探针带 `ylcraft_session` cookie。三模式容器内回归全过

## Phase 8 验收

- [ ] 8.1 两供应商（只收 base64 / 只收 URL）× 两来源（本地上传 / 素材库）× 四入口（画布生图 / 工作台 / 图生视频 / 反推）
- [ ] 8.2 画面核对：生成结果隔天仍显示；旧远端节点失效时有提示
- [ ] 8.3 日志核对：不落 base64；diagnostics 有 transport 记录
