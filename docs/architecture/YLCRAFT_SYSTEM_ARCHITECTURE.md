# YLCraft 总架构说明

> 2026-09-07：写作风格档案第一阶段已落地。`WritingStyleProfile` 与
> `ProjectWritingStyleLink` 负责草稿→审核→激活→项目绑定，稳定 checksum、
> 阶段范围和强度均可审计。已激活档案只作为 Context Pack T6 的表达机制注入，
> 不得覆盖 T0-T5 正典、动态状态、章节契约或正文；真人 UI 与 Agent API 共用
> 同一服务层。输入侧已补上：`extract_draft_from_source` 从来源快照取有界样本
> （≤12000 字 / 40 块）做**本地确定性测量聚合**（句长、段落、对话占比、标点密度、
> 字词多样性，按字数加权）再交给 LLM 提炼**抽象表达机制**——样本分析完即弃，
> 档案里只留 hash、测量指标与字符偏移，不落来源正文、不复制原句与专名；产出恒为
> `draft`，禁止自动激活。来源材料泄漏由 `inspect_style_material` 兜底：来源专名/禁用词、
> 与样本连续 12 字重合（复述原文）判为违规，新造示例与样本 8-gram 重合率偏高只告警；
> 闸门放在 review / activate——**违规档案可以留在草稿里查看与修正，但进不了生效链路**，
> 编辑后闸门自动重算。
> 互操作：档案可导出为 Markdown Skill 草稿（frontmatter 元信息 + 维度 + 示例 + 约束），
> 也可从 Markdown 导入——**导入不是免检通道**，同样产出 draft 并跑材料检查。
> 生成后审阅：`review_prose_deviation` 比对正文实测指标与档案基线（warn 0.35 / off 0.75），
> 约束与禁止项只作人工核对提醒；**只报告，绝不改写正文或档案**——风格是软约束，
> 偏离多少由人决定。
>
> 2026-09-11：生命周期补上**取消归档**。归档语义是"下线"而非删除，但此前没有回头路——
> `activate` 只接受 `reviewed`，归档档案在列表与详情里的激活按钮均被禁用，实际等于删除。
> 现在 `POST /api/v1/writing-styles/{id}/restore`（Agent 工具 `restore_writing_style_profile`）
> 把归档档案**恢复为草稿**，不直接跳到 reviewed/active：审核与激活的闸门必须保留，
> 取消归档不等于重新生效；归档不会解除已有绑定，但绑定会随状态一并失效。
>
> 2026-09-11：**强度落地为真实差异**。`subtle / balanced / strong` 此前只是写进标题的
> 一个词，三种取值在提示词里完全等价；现由 `INTENSITY_POLICY` 决定注入力度——表达规则
> 条数 8 / 16 / 24、新造示例 1 / 2 / 4，并在标题行标注两字标签（参考 / 贴合 / 严格）。
> 注入块由纯函数 `build_style_prompt_block` 生成（可单测）。**约束**：T6 层总预算仅 1200
> 字符且与项目 Skill 包共用，因此强度标签只占两个字、不额外占行——写长会把风格规则挤出
> 预算，表现为"绑定了风格却没注入规则"。
>
> 2026-12-20：**12-11 修复方案收口**（A/B/C/D 完成，E 战略选项按用户口径先不动；进度表见
> `docs/research/YLCRAFT_FIX_PLAN_2026-12-11.md`）。① D2 资源归属转严格：删 `include_legacy`
> 双轨，无主数据回填 `root`，登录用户只看自己、匿名无可见数据、外部 API Key 照旧（§2「资源归属」/
> §4.7）。② D3 画布主文件拆分：`pages/canvas/index.tsx` 10,837 → **1,973 行**（-81.8%）。
>
> 2026-12-24：**Live2D B 线省钱拆层落地并网页实测通过**。`split-parts` 新增 `mode="budget"` +
> `budget_max_ai_calls`（默认 1，含超时/失败硬封顶不重试）：0-AI 本地精剪五官（`local_face_parts.py`：
> 纯眼睛杏仁区 / 保留眉毛·鼻梁高光·腮红的实心脸底 / 唇线）→ 最多 1 次 AI 批量补后发·身体·前发，
> 色键救回无透明底、位置校验拒收不重画、缺层标 fallback；`/live2d` 默认开省钱开关。
> 拆层与原图文件接口统一 `Cache-Control: no-cache`，防重拆后同名 `part_url` 命中旧缓存混画；
> 全身立绘人物占画布小（`body≈15%`），`back_hair.batch_min_coverage` 从 `2.0%` 放宽至 `1.0%`（配合位置校验）。

本文是 YLCraft 的深度架构入口，目标是让人和 AI 都能快速理解当前系统，而不是依赖聊天历史。接口变化、模块边界变化、数据库主模型变化后，都要同步更新本文和 `docs/architecture/API_SURFACE.md`。`tools/generate_api_surface.py` 只负责路由事实，架构影响、模块边界和工作流语义必须由开发 AI 人工判断并写进本文或领域文档。

## 0. 当前阶段与界面设计原则（2026-11-01，2026-12-05 补画布口径）

> **当前处在「原型先行」阶段**：页面结构与交互先在 `docs/prototypes/` 定下来，
> 通过后再落到生产代码。原型不等同于实现事实，落地前必须看真代码。
> **原型索引：`docs/prototypes/README.md`**（哪个是当前版、哪个已废弃、端口怎么起）。

> **画布形态的唯一口径是参考项目 `basketikun/infinite-canvas`（本地副本
> `F:\PycharmProjects\YLCraft-refs\infinite-canvas\`，2026-12-06 从 `docs/prototypes/canvas-oss/`
> 迁出并清掉 git 历史；只读、已冻结、不参与交付）**，不是我们自己的 8901 原型 `docs/prototypes/canvas/`。
> 2026-12-05 曾按 8901 原型给本体画布换皮（12px 深灰卡 / 卡内标题 / 卡内角标 / 深色工具条 /
> 400px composer），**同日整批回退**：节点卡恢复 24px 圆角 + 2px 边 + `#292524`、卡外悬浮标题、
> 浅色工具条、600px composer。8901 原型只用来证明别的形态，不要拿它改本体画布皮。
> 三个代码库定位：本体 `frontend/`+`backend/`（3000，唯一交付物）、参考项目 infinite-canvas
> 本地副本（3100，在 `F:\PycharmProjects\YLCraft-refs\`，只读参考、不入库）、
> 我们的原型 `docs/prototypes/canvas/`（8901，只证明形态）。

用户定的三条界面原则（对所有页面生效）：

| 要什么 | 不要什么 |
| --- | --- |
| **审美统一** —— 全平台一套视觉语言 | 各页面各长各的 |
| **功能大体都在** —— 迁移时不许把能力做丢 | 简化成「少做点」 |
| 迁移时**微调** | 迁移时重新发明 |

Agent 页面与 3D 导演台助手的结构决策见 `docs/prototypes/AGENT_PAGE_SA.md` 与
`docs/prototypes/PREVIS_AGENT_V1.md`；指导思想（DeepSeek《Super-agent 设计探索》）
见 `docs/research/SUPER_AGENT_RESEARCH.md`。

## 1. 产品主线

> **明细已拆到 [`product-mainline.md`](./product-mainline.md)**（24 KB）。三条垂直场景
> 各自的内容生产链路、阶段能力边界、与外部平台的对应关系，原文都在子文件。

**一句话**：电商 / 摄影 / 短剧共用「素材 → 创作项目 → 内容包 → 平台投放」的骨架，
差异集中在中间环节 —— 电商要商品图与卖点文案、摄影要证据链与世界构建、
短剧要分镜与角色一致性。

**什么时候读子文件**：调整产品路线、判断某能力属于哪条线、给新功能找落点。

## 2. 运行时总览

角色先行创建项目时，`POST /api/v1/creative-projects` 可携带 `character_id`。服务层会在同一创建流程建立 `CharacterStoryLink`，并将完整角色卡写入初始大纲；后续大纲生成会保护已绑定角色字段，项目内角色生图继续复用身份基准图、参考图集合并回写 Asset Hub 与项目血缘。
角色卡还记录 `workflow_source`（`extract` / `character_first` / `asset_import` / `unknown`），用于区分小说提取、独立创建和素材导入流程；角色工作区可按该来源筛选，项目同步创建的角色默认标记为 `extract`。

后端入口是 `backend/app/main.py`，应用启动时完成：

1. 加载 `backend/.env`。
2. 初始化数据库。
3. 执行书源规则迁移；平台/创作/视频 Prompt 内置预设由 Alembic 数据迁移一次性入库，应用启动不再改写模板表。
4. 初始化任务队列，Redis 不可用时降级到内存模式。
5. 初始化 `AIService` 和连接器。
6. 注册 `/api/v1/...` 路由。
7. 挂载 `/uploads` 静态文件。

**启动期 fail-fast（2026-12-13）**：核心路由（`_CORE_ROUTES`：llm/images/canvas/
assets/settings/tasks/auth/agent/models/ai_connectors/logs/asset_hub）import 失败会
`RuntimeError` 拒绝启动，不再带病起来让前端点到 404；周边平台路由缺依赖仍降级告警。
逃生口 `STRICT_STARTUP=0` 恢复旧的全降级行为。DB 初始化失败本就抛异常阻止启动。
统一出口是 `main._route_load_failed()`。

**5xx 错误信封（2026-12-13）**：`app/core/error_envelope.py` 的 `internal_error()`
把内部异常原文（路径/SQL/密钥）只写日志（带 request id），对外响应是
`{code, message, hint}`（无 `detail`），由 `main._api_error_handler` 渲染。
4xx 的参数校验文案仍走原生 `HTTPException.detail`（可外显、测试依赖）。
前端适配层 `api/index.ts` 把三段式信封归一化出 `detail` 镜像，60+ 处既有读取零改动。

**资源归属（2026-12-20 D2 后）**：项目 / 素材 / 持久任务严格按 `owner_user_id` 判定，
唯一校验入口是 `core/resource_auth.py:require_resource_owner`——登录用户必须
`owner_user_id == principal.user.id`，匿名列表为空、详情 401，外部 API Key
（`principal.external_api_key is not None`）放行且不过滤归属。`include_legacy_owner` 参数已删除，
NULL 归属一律拒绝；本地按单用户（`root`）使用，不再保留匿名/多用户兜底。
细节与边界见 `data-model.md` §4.7 与 `docs/devlog/2026-12-20_d2-remove-legacy-owner-fallback.md`。

**Windows 部署约束（`--loop` 必填）**：Windows 上启动后端时必须追加
`--loop app.core.win_loop:new_loop`：

```
cd backend && uvicorn app.main:app --reload --port 8000 --loop app.core.win_loop:new_loop
```

原因是 uvicorn 的循环选择：`asyncio_loop_factory(use_subprocess)` 在 `use_subprocess=True`
时返回 `SelectorEventLoop`，而 `--reload` 会置该标志为真；Windows 的 `SelectorEventLoop`
不实现 `create_subprocess_exec`，于是所有需要启动浏览器的功能（Patchright Cookie 获取）
都会以 `NotImplementedError` 失败。`app/core/win_loop.py` 提供的零参工厂恒返回
`ProactorEventLoop` 覆盖该选择，保留 `--reload` 的同时恢复子进程能力。非 Windows 平台无需此参数。
`start.bat` 已内置该参数；`test_win_loop_subprocess.py` 钉住了这条约束。

**AI 调用与事件日志收口（可观测性）**：所有 AI 调用必须走 `AIService` 的三个入口
（`chat` / `generate_image` / `generate_video`，`backend/app/services/ai/service.py`），
由入口统一落平台事件日志（`platform_event_logs`，经 `services/platform_log/service.py:record_event`）：
记录 scene（llm / image / video，可被调用方覆盖）、provider、model、耗时、成功或失败与错误；
`BackendRouter` 内部的多后端降级只算一次调用。业务身份（`project_id`、`ref_id`、自定义场景与标题）
由调用方用 `ai_call_context(...)` 注入；端点已自行写业务事件时用 `suppress_auto_event=True`
抑制，避免重复记账；写日志失败一律 best-effort，不打断 AI 调用本身。
此前事件日志只在各端点手写，未手写的路径（世界地图生图、批量生图、agent 工具、Live2D 等）
完全不可观测——新增 AI 路径时不要回到手写模式。

直连 provider、不经 `AIService` 的路径（如 `services/embedding`、breaker 的 STT）必须自行补记事件，
否则该路径不可观测。

**提示词优化（只润色文字，不生成产物）**：`services/ai/prompt_optimize.py:optimize_image_prompt`
把朴素描述改写成图像模型友好的提示词（构图/光影/材质/风格/画质），可带独立的修改描述，
只输出优化后正文、不生图不落库，经 `POST /api/v1/images/optimize-prompt` 暴露给生图页；
与地图生图提示词优化（`world_map_visual.optimize_map_visual_prompt`，需保留地名与坐标约束）同构但面向通用文生图。

两条**按需生效、不给就完全保持接入前行为**的字段（2026-10-11 动图接入时补齐）：

- **`motion_gif`**：按**多格图**思路优化（`MOTION_GIF_OPTIMIZE_SYSTEM`），而不是按单张图。
  这不是锦上添花而是**修一条逻辑冲突**：动图前端在「已优化」状态下会**停止追加系统技术块**，
  而那些块恰恰含多格图约束。若优化时不把动效类型/格数告诉 LLM，AI 会按静态图思路产出
  「高清立绘、单张 8K」这种描述 —— **既丢多格图要求，又丢技术约束，两头落空**。
- **`reference_images`**：图生图/动图时把参考图**按勾选顺序全传**给视觉模型，让它照着图写
  而不是凭空描述（多模态格式沿用 `content_package_planner.build_outline_messages` 的
  `[{"type":"text"}, {"type":"image_url", ...}]` 约定）。
  仅当所选连接器声明 `support_vision_input=true` 时才真正带上，**不支持时静默降级为纯文本
  而不是报错** —— 用户只是选了别的模型，不该因此整单失败。上限 6 张（图片进 prompt
  显著增加 token 与耗时）。重发载荷只记 `reference_image_count`，**不记 base64**（会炸日志/DB）。

动效写法提示**直接取** `services/image/motion_prompt` 里已有的规则（`_motion_rule_zh`），
保证「优化时说的写法」与「实际追加的系统块」是**同一份来源** —— 两处各写一遍必然漂移。

**任务记录（任务中心）与事件日志是两套**，不能指望自动收口：任务需要业务粒度（一次"地图成图"
算一条，而不是每次模型调用一条），高频 chat 若自动建任务会把任务中心冲垮。长耗时的 AI 操作
用 `ai_task(...)` 上下文（`services/ai/tracking.py`）一次完成「建任务 → 记开始 → 完成或失败 →
进度与诊断」；记账失败一律 best-effort，不影响业务。任务要落 `project_task_records` 需同时满足：
task_type 命中 `PERSISTED_TASK_TYPES` 白名单、payload 带 `project_id`（`services/task_persistence.py`），
否则只存内存、进程重启即失——不落库时会打日志说明原因，新增任务类型记得登记白名单并同步前端
`TASK_TYPE_OPTIONS`。不挂创作项目的任务（如小说下载 `novel_download`，属于书架资产）走
`PERSISTED_STANDALONE_TASK_TYPES` 单独放行，否则因没有 `project_id` 永远落不了库、重启即"凭空消失"。
进程重启后首次恢复持久化任务时会对账：把残留的 `pending`/`running` 收尾为「服务重启，任务中断」，
避免任务中心里出现永远转圈、进度不动的僵尸任务。

**统一重试入口**：`POST /api/v1/tasks/{task_id}/retry` 让任务中心可直接重试失败/取消的任务——
视频与图转 3D 读各自账本的 `request_json` 重建参数后复用生成端点重提交（资产入库、事件与新任务
的行为与手动重新生成一致），绑骨任务与图片任务分别指引到工作台与事件日志 Tab（后者带完整可重放参数）。
**任务详情诊断读取契约**：独立视频 / 图转 3D 账本保存的是供应商原始诊断（`operation` /
`method` / `endpoint` / `http_status` / `response_excerpt`），任务中心消费的是稳定字段
（`external_task_id` / `provider` / `model` / `last_remote_status` / `last_response_excerpt`）。
两者在 `GET /api/v1/tasks/{task_id}` 的读取边界统一归一化：合并 payload/result 诊断，只补齐缺失的
稳定字段、不覆盖已有值，并把 `response_excerpt` 映射为 `last_response_excerpt`。前端不应自行
理解两套存储形状，新增持久任务账本时也只需在这一处接入。
**终态任务收尾契约**：视频 / 图转 3D 的本地账本一旦是 `done` / `error` / `failed` / `cancelled`，
轮询接口应直接返回已存结果，不再请求供应商；失败或取消轮询必须写入 `completed_at`。任务中心详情
对终态但缺少结束时间的旧记录返回未知耗时（`null`），不能拿“当前时间”兜底，否则历史失败任务会
显示成逐日增长的耗时，误导为仍在轮询。
Live2D 的抠图、风格转换与 AI 分层用 `ai_task("live2d_processing")` 记录任务，此前这些长耗时操作
只有 WebSocket 推送、刷新即失。

前端入口在 `frontend/src`，主要分层：

| 层 | 目录 | 职责 |
| --- | --- | --- |
| 页面 | `frontend/src/pages` | 每个业务页面，如 Agent、Story、Assets、Settings。 |
| 组件 | `frontend/src/components` | 复用 UI、布局、Agent Skill 管理等。 |
| API | `frontend/src/api` | 前端请求封装，主要集中在 `index.ts`，Agent 有独立 `agent.ts`。 |
| 类型 | `frontend/src/types` | 前端共享类型。 |
| 状态/上下文 | `frontend/src/context`、`hooks` | 主题、上下文、WebSocket 等。 |

**画布前端结构（2026-12-20 D3 后）**：`pages/canvas/index.tsx` 已拆到 <2,000 行，只剩 JSX 编排与
少量 handler；副作用与业务操作收口在 `components/canvas/useCanvas*.ts`（文档同步、轮询、续跑、
补丁操作、入站队列、选素材、派生状态等），图片编辑弹窗为 `CanvasNode*Dialog.tsx`
（裁剪/蒙版/切分/放大/角度/调整）+ `useImageEditorViewport`，纯工具在 `canvasHelpers.tsx`。
**新增画布副作用先落 hook，不要再堆回主文件。**

## 3. 后端分层

| 层 | 目录 | 说明 |
| --- | --- | --- |
| API 层 | `backend/app/api/v1` | FastAPI 路由，请求/响应和 HTTP 错误处理。 |
| 服务层 | `backend/app/services` | 业务编排，Agent、创作项目、素材、AI、平台、下载等核心逻辑。 |
| 连接器层 | `backend/app/connectors` | 外部平台或 AI 能力连接器。 |
| 核心基础设施 | `backend/app/core` | 配置、任务队列、WebSocket、通用基础能力。 |
| 数据层 | `backend/app/db/models` | SQLModel 模型。迁移应走 Alembic。 |
| 内置 Skill | `backend/app/skills` | Agent 可加载的文件化 Skill 包。 |

API 层不要承载复杂业务。新增功能优先放到 `services/<domain>`，API 只做参数转换、权限/错误处理和调用服务。

## 4. 核心数据模型

> **明细已拆到 [`data-model.md`](./data-model.md)**（约 170 KB，查询表，按需 grep，不要整篇读）。这里是导读，
> 改数据模型之前到子文件查具体字段、约束与踩坑记录。

| 小节 | 内容 | 什么时候看 |
| --- | --- | --- |
| 4.1 Agent Runtime | Agent 会话 / 运行 / 工具调用 | 改 Agent 系统 |
| 4.2 创作项目 | 项目 / 内容 / 分镜；含**画布当前形态**、小说源资产与世界提取 | 改创作流、画布 |
| 4.3 资产中枢 | AssetNode / Version / Representation、存储路径约定 | 改素材库 |
| 4.4 AI 配置 | 连接器 / 预设 / 图生 3D / 绑骨蒙皮 / 预览台 / 导演编排 | 改模型配置 |
| 4.5 生图提示词参考库 | 反推 / 画面批注 / 动图合成 / 来源枚举 | 改提示词与图片编辑 |
| 4.6 平台事件日志 | 事件表与连接器健康判定 | 排查连接器 |
| 4.7 用户账号与资源归属 | 账号 / 权限 / 归属过滤 | 改鉴权 |

## 5. 主要模块边界

> **明细已拆到 [`module-boundaries.md`](./module-boundaries.md)**（23 KB）。各模块的
> 职责、依赖方向、禁止跨层调用的具体清单在子文件。

**一句话**：API 层只做协议转换与鉴权，业务规则在 `services/`，跨模块共享下沉到
`core/` 或独立 service 目录；禁止 API 层直接 import 另一个 API 模块。

**什么时候读子文件**：新增模块、判断某段逻辑该放哪一层、拆分现有服务。

## 6. 接口总览与维护规则

当前接口事实来源：

- 路由注册：`backend/app/main.py`
- API 路由：`backend/app/api/v1/*.py`
- B 站专属路由：`backend/app/services/platforms/bilibili/routes.py`
- 接口清单：`docs/architecture/API_SURFACE.md`
- 机器可读清单：`docs/architecture/api_surface.json`

当前统计（2026-12-24，由 `tools/generate_api_surface.py` 重新生成后核对）：

- Router mounts: 68
- Endpoints: 767
- Public schema endpoints: 766
- Hidden compatibility endpoints: 1

接口变更后，AI 必须做五件事：

1. 更新代码里的路由、schema、服务实现。
2. 更新测试或至少说明未覆盖风险。
3. 运行或等价更新 `python tools/generate_api_surface.py`，提交 `docs/architecture/API_SURFACE.md` 和 `docs/architecture/api_surface.json`。
4. 人工检查接口语义：生成清单只能说明“有什么路由”，不能说明“为什么这样设计”。
5. 如果接口影响模块职责、数据流、前端工作流或 Agent 可调用能力，同步更新本文对应章节、领域文档和 OpenSpec task。

Agent Tool / Skill 变更按内部 API 处理：工具名称、输入输出 schema、risk level、授权策略、匹配规则变化时，必须同步测试、`docs/agent/agent-skill-runtime.md` 和必要的总架构说明。每次新增平台功能或新增/修改 HTTP API 时，还必须检查并更新受影响的 API-facing Skill（至少是 `.agents/skills/ylcraft-creative-workflow/` 的 `SKILL.md`、流程参考或脚本）；外部 Agent 的 Skill 只能描述 API 调用与业务参数，不能要求或暴露平台供应商凭证。

## 7. OpenSpec 当前状态

> **明细已拆到 [`openspec-status.md`](./openspec-status.md)**（10 KB）。活跃 change 的
> 任务勾选数、已归档 change 的历史说明都在子文件。

**当前活跃**：以 `openspec/changes/*/tasks.md` 为准，本文不重复列（重复必然不同步）。

**什么时候读子文件**：接手进行中的 change、判断某能力是否已归档、写新 change 前查重。

## 8. 文档更新协议

每个 AI 开发完成后，不需要把所有历史 devlog 重新读一遍，也不需要新增一篇冗长流水账。按改动类型更新：

| 改动 | 必须更新 |
| --- | --- |
| 新增/删除/改语义 API | `docs/architecture/API_SURFACE.md`，必要时更新本文模块说明。 |
| 模块边界变化 | 本文第 5 节。 |
| 数据模型变化 | 本文第 4 节 + Alembic 迁移说明。 |
| Agent/Skill 行为变化 | `docs/agent/agent-skill-runtime.md` 或 Agent 相关架构段落。 |
| 创作项目流程变化 | `docs/guides/creative-project-loop.md` + 本文第 4.2/5 节。 |
| 阶段性长任务交接 | `docs/devlog/YYYY-MM-DD_topic.md`，但 devlog 只是历史，不是默认必读入口。 |

## 9. 已知治理问题

- 根 `README.md` 和部分旧中文文档在当前终端输出中存在编码显示异常，后续可单独做编码治理。
- 前端 `frontend/src/api/index.ts` 很大，长期应按领域拆分，但当前不要为了“好看”做无关大重构。
- 旧 `/api/v1/story` 与新 `/api/v1/creative-projects` 并存，后续应继续收敛。
- 旧素材 `/api/v1/assets` 与新资产中枢 `/api/v1/asset-hub` 并存，闭环功能应明确选择主事实来源。
- `docs/devlog/` 只保留必要交接记录，不应成为每次接手必读包。
### Async project image task recovery

The `/story` workbench stores project/content stage, prompt, model, reference images and lineage in the image task payload. Project-scoped async image tasks are mirrored to `project_task_records`; the in-memory queue remains the execution cache. After a refresh, project switch, or API process restart it queries `/tasks` with `project_id`, `task_type=image_generation`, `active_only=true` and `include_detail=true`, rebuilds the latest pending task context, and resumes `/images/tasks/{task_id}` polling without submitting a duplicate generation request. A remote `done` response is not sufficient to mark a project image task done: each local output must be written to Asset Hub and linked to the project as `generated` / `derived_from`; incomplete finalization is terminal `failed` with an auditable task event. Task payloads remain omitted from the default lightweight task list, including when a project filter is used without `include_detail=true`.

### 内容包条目字段

内容包 item 统一保存标题、展示文本、图片/视频提示词、状态、资产引用和来源引用；`knowledge_cards` 额外使用 `fact`、`source`、`source_url` 保存可核验事实与来源占位，绘本/漫画等类型不显示这些字段。

`index` 是**页序**，不是任意元数据：编辑器提供「上移 / 下移一页」，保存时由表单数组顺序重算 `index`（`handleSaveContentPackage`），适配器据此排布（`asset_bundle` 的 `prompts.tsv` 按 order、`pdf_ebook` 按页序分页）。因此调整顺序即调整出图与导出顺序。已保存的条目带着自己的 `id` 移动，所以**换序不会让引用它的平台输出失效**（`source_item_ids` 仍指向同一批条目）。当前**没有可视化排版编辑器**（每页选模板、调整图文位置）；`layout` 仍是内容包 profile 的可选阶段，尚未实现。
