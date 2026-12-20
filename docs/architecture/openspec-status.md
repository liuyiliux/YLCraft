# OpenSpec 当前状态（明细）

> 从 [`YLCRAFT_SYSTEM_ARCHITECTURE.md`](./YLCRAFT_SYSTEM_ARCHITECTURE.md) 拆出，
> **正文原文未改**（2026-12-12）。主文件只保留导读索引，避免「接手必读文档」
> 超出项目红线（≤25 KB）。

---

## 7. OpenSpec 当前状态

状态更新时间：2026-12-20。当前活跃 6 个 change、已归档 42 个、主 specs 32 个；下表活跃行按实测勾选数统计（`- [x]` / `- [ ]`），归档行保留历史说明。完整列表见 `openspec/changes/`。

### 活跃 change（2026-12-20 实测勾选数）

| Change | Done | Pending | 说明 |
| --- | ---: | ---: | --- |
| `canvas-to-ylcraft` | 15 | 17 | 本体画布形态迁移主战场。Phase 0 / Phase 1 完成；Phase 3 分镜流（拆分端点 + 镜头卡网格 + 分镜表 + 整组重跑 + 镜头统计）已落地；编辑弹窗族（裁剪/蒙版/切分/放大/多角度/本地调整）、对比查看、版本记录、连线可选中删除已实现（tasks 第 9 项等未勾，待统一勾选）。**2026-12-20：D3 主文件拆分完成，`pages/canvas/index.tsx` 10,837 → 1,973 行，副作用收口到 `components/canvas/` hooks**。剩余：Phase 2 Agent 双运行时（13–22）、阶段验收与收口（29–32）、类型对齐（降级为按需）、starter 模板迁移、音频生成（需先补 TTS backend）。2026-12-05 的「按 8901 原型换皮」已整批回退。 |
| `canvas-media-input` | 8 | 21 | 参考图/首帧图统一走 `services/media_inputs.py`（transport=auto/base64/url）。已完成：解析器 1.1 / 1.3、反推 skill 全链（Phase 7，whole/style/layout + 12 维框架，容器内三模式回归通过）。未做：生图链路接入（Phase 2）、视频链路接入（Phase 3）、结果落地 preview_url（Phase 4）、画布引用收口（Phase 5）、设置页三选一（Phase 6）、两供应商×两来源×四入口验收（Phase 8）。 |
| `3d-rigging-digital-human` | 14 | 3 | 绑骨蒙皮方向，主体已落地，剩收尾验收。 |
| `unirig-local-rigging-service` | 3 | 10 | 本地绑骨服务，刚起步。 |
| `triposr-connector-migration` | 10 | 1 | 连接器迁移，接近完成。 |
| `fanqie-publisher` | 38 | 2 | Cookie、书籍、热榜、统计、项目绑定、本地发布预检、草稿发布和 Agent 工具完成；仅剩真实测试章、作家资料/章节/收益抓包与集成联调。 |

### 已归档（保留历史说明）

> 下列 change **均已归档**（归档目录名带完成日期前缀，如 `archive/2026-09-12-image-prompt-reference-library/`）。
> `Done` / `Pending` 是**归档当时的勾选数**，不代表当前待办；未勾项的处置理由写在该行说明里。

| Change | Done | Pending | 说明 |
| --- | ---: | ---: | --- |
| `archive/agent-skill-package-runtime` | 56 | 0 | Skill Runtime 主计划完成并归档。 |
| `archive/agent-center-multi-agent-runtime` | 114 | 0 | 上下文、工具循环、父子 Run 和专用场景协调 MVP 完成；不代表自主 Supervisor 已完成。 |
| `archive/agent-supervisor-subagent-runtime` | 30 | 0 | 已归档。Supervisor/Worker 主链、声明式团队组合与 Writer Room `team` 模式全部落地；收尾的 CutClaw/文案审计、测试补强与外部浏览器 smoke 已完成。仅存一处如实标注的运行验证缺口：Writer Room `team` 模式本身尚未在真实项目上跑过（已写入归档注记）。 |
| `archive/agent-team-composition` | 21 | 2 | 已归档（21/23），落地 capability `agent-team-composition`（8 条需求）。本轮补齐：`AgentScope.enter_scope()` 接缝与 `AgentService` 的 per-session 状态接线（1.2，把隔离从"约定"升级为"结构保证"）、压缩请求携带显式 `system_prompt_ref`/`tool_schema_ref`（4.3）、per-role 声明的授权溯源写入委派任务上下文并随子 Run `context_json` 一次落库（2.4 前半）。两项未勾且**前置不存在**：`4.2` plan/batch 模式（全库 0 命中，约束当前空洞成立）、`2.4` 后半能力变更走草稿审批（团队模板是仓库内 YAML，变更走 git 评审，`api/v1/agent.py` 无模板写入端点）。**归档前按事实收窄了 delta spec 三处过度声明**（原 `Capability Provenance And Approval` 的审批路由、`Mode switch preserves catalog`、persona/plan-mode 实例化），避免主 spec 长期宣称不存在的能力。 |
| `archive/content-package-workspaces` | 20 | 1 | 已归档（20/21），落地 capability `content-package-workspaces`（6 条需求 / 17 场景）。已落地：六种类型的契约 schema（四种 API-only）、五个平台适配器 + 输出端点（`outputs[]`，按方案声明的 `output_adapters` 出）、条目级重试与 stale 语义、可复用 `ContentPackagePlanner`（从 `outline_service.py` 提取，`generate_outline` 变 39 行兼容委托）、导演计划按族使用各自阶段词表、6 个内容包 Agent 工具、绘本页序可调、两个共享展示组件、批量生图端到端实测（免费后端 Agnes；事件日志 + Asset Hub + 逐条溯源 + 独立重生成）。**唯一未勾项 `#16`**：其"独立草稿绑定项目"无实现对象（`content_package_drafts` 全仓 0 命中），已写明前因后果后归档。**归档前按事实收窄了 delta spec 的 5 处过度声明 + 1 处范围夸大**（素材规划未消费、文章包/轮播包包级字段未生成、批量无逐条勾选、任务中心只对异步供应商成立、共享服务范围）。详见 §4.4.6。 |
| `agent-center-conversation-workbench-redesign` | 15 | 0 | 对话优先双栏、内联轨迹、局部失败隔离和 Error Boundary 已完成；健康后端下的真实多轮恢复作为外部验收记录保留。 |
| `archive/agent-center-thread-runtime-refactor` | 49 | 0 | thread runtime 重构完成并归档。 |
| `archive/agent-center-hermes-mvp` | 11 | 0 | Hermes 风格记忆/运行思路 MVP 完成并归档。 |
| `archive/creative-character-portrait-system` | 62 | 0 | 角色立绘主计划完成并归档，仍可体验优化。 |
| `archive/creative-novel-writer-room` | 52 | 0 | Writer Room 任务清单完成并归档。 |
| `archive/drop-legacy-assets-final` | 24 | 0 | 旧资产清理计划完成并归档。 |
| `creative-project-closed-loop` | 97 | 1 | 角色提取/同步/项目回流和真人/Agent 双入口已完成；仅保留真实可用生图后端的人工闭环验收，不能以模拟或旧任务替代。 |
| `archive/creative-project-optimization-roadmap` | 43 | 0 | 创作项目优化路线完成并归档。 |
| `archive/creative-project-continuity-facts` | 20 | 0 | 连续性候选、锁定事实、上下文摘要、冲突检查和段落候选重写完成并归档。 |
| `archive/creative-project-infinite-canvas` | 89 | 0 | 独立创作画布、端口契约、运行 trace、素材/提示词集成完成并归档。 |
| `creative-project-narrative-runtime` | 48 | 0 | Phase 0-7 完成：叙事后处理、Context Pack、伏笔台账、叙事图谱、Story Cockpit、Skill 路由、受控运行和跨模态血缘已落地。 |
| `creative-project-writing-guardrails` | 8 | 1 | preflight、方法包、Story 点击前检查和方法选择已完成；仅剩外部 Chrome/Patchright 验收。 |
| `fanqie-publisher` | 28 | 7 | Cookie、书籍、热榜、统计、项目绑定、本地发布预检、草稿发布和 Agent 工具完成；仅剩真实测试章、作家资料/章节/收益抓包与集成联调。 |
| `image-prompt-reference-library` | 50 | 1 | 本地优先同步、双语/多图、图片缓存、筛选、画布和生图集成完成；仅剩完整人工验收。 |
| `story-production-desk` | 9 | 0 | Story 生产台及桌面/移动布局验收完成。 |
| `story-video-shot-production` | 12 | 1 | 项目感知视频请求、持久任务恢复、Asset Hub 回流和分镜回写完成；仅剩真实视频供应商验收。 |
| `ai-video-workspace` | 7 | 2 | 独立视频工作台的持久任务、刷新恢复与 Asset Hub 闭环已完成；待补供应商能力约束和真实供应商验收。 |
| `task-observability-diagnostics` | 33 | 0 | 已完成：任务诊断基础与详情事件时间线、图片异步生图接入、视频/3D 自有任务账本接入 `/api/v1/tasks` 聚合，统一重试入口 `POST /api/v1/tasks/{task_id}/retry`（视频/图转 3D 按账本 `request_json` 原参数重提交），Live2D 抠图/风格转换/分层补任务记录（`live2d_processing` 可持久化）。 |
| `platform-event-logging` | 40 | 0 | 任务中心三 Tab（任务/事件日志/运行日志）、`platform_event_logs` 表与 `/api/v1/logs`（列表/详情/runtime/retry）、滚动文件日志、图片生成失败落账与跨 image/video/model3d/llm 通用重发已完成；调用类事件已统一收口到 `AIService` 三个入口，端点层与收口重复的 12 处手写 `record_event` 已删除（`ai_call_context` 承载 `project_id`/`ref_id`/`scene`/`task_type`/`retry_payload`，端点自写业务事件时可用 `suppress_auto_event` 抑制）。失败链路已完成端到端核对：事件日志可见 failed 事件与可重放参数、运行日志含 provider 原始输出（`[ERROR] [OpenAISDK-Image] ...`）、`POST /logs/{id}/retry` 可重发且 `retry_of`/`retried_by` 追溯链双向闭合。 |
| `database-migration-convergence` | 11 | 11 | 启动/Agent 请求路径的隐式 DDL 已切断，空库与旧远程形态演练通过；当前 Alembic 链继续到 `017_add_platform_event_logs`，为视频、图转 3D 持久任务和平台事件日志提供显式升级路径。 |
| `novel-source-world-project` | 49 | 1 | 最小闭环已落地并扩展：来源快照/章节/文本块/提取运行/世界候选/世界地图/类型化实体/类型化关系八张表（迁移 `032`/`037`）、多来源入口（TXT 上传、书架章节导入、创作项目大纲 `world-extraction/start`、来源快照直接建项目 `from-novel-source`）、逐域模块检测、十一个域提取与证据校验、候选预览与确认写入；可选向量索引与混合检索（含邻域扩展，PostgreSQL 下走 pgvector 数据库级近邻、其它回退 JSON 向量混合）、跨域调和与语义矛盾检测、受影响事实传播、候选 merge、完本来源派生项目（原作正典 `source_canon` 只读分层，Context Pack T0 已分层注入）、类型化独立实体与关系（`WorldEntity`/`WorldEntityRelation`，含派生复制）、Leaflet 世界地图工作台与 SVG 渲染、地图 AI 生图风格化（结构化地图 → prompt → 生图链路）、连载增量变更展示已完成并接入 `/novel-world`、`/story`、`/novel-bookshelf` 与 14 个 Agent 工具。待办：真实浏览器/Agent E2E 验收。 |

