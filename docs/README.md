# YLCraft 文档地图

本文是项目文档入口。新 AI 接手时先读这里，再按任务进入对应目录，避免反复全仓考古。

## 仓库地址

- GitHub：https://github.com/liuyiliux/YLCraft
- CNB：https://cnb.cool/yiliu/YLCraft

## 必读入口

| 文档 | 用途 |
| --- | --- |
| `AGENTS.md` | 仓库级 AI 入口规则，短规则优先级最高。 |
| `docs/architecture/YLCRAFT_SYSTEM_ARCHITECTURE.md` | 总架构入口（**导读索引**，约 25 KB）。明细拆在同目录：`product-mainline.md`（产品主线）、`module-boundaries.md`（模块边界）、`data-model.md`（核心数据模型）、`openspec-status.md`（OpenSpec 状态）。 |
| `docs/architecture/API_SURFACE.md` | 后端接口清单，接口变更后必须同步。 |
| `docs/DESIGN.md` | 产品定位、总体架构、模块状态的早期设计稿（2026-08-13，**已陈旧**；现行架构/进度以总架构入口与 `docs/research/YLCRAFT_FIX_PLAN_2026-12-11.md` 进度表为准）。 |
| `docs/AI_HANDOFF_PROTOCOL.md` | 多 AI / 多电脑协作协议：接手、开发、交接、提交前检查。 |
| `openspec/changes/*/tasks.md` | 正在推进的规格任务和完成状态。 |

## 文档目录职责

| 目录 | 放什么 | 规则 |
| --- | --- | --- |
| `docs/agent/` | Agent 工作台、Skill Runtime、工具调用、记忆、上下文。工具明细查询见 `docs/agent/TOOL_CATALOG.md`（266 个工具 / 19 类，**按需 rg，别整篇读**）。 | Agent 相关实现变化必须更新这里或对应 OpenSpec。 |
| `docs/architecture/` | 子系统架构设计，如资产中枢、AI 服务层、播放器、规则助手。**前端公共组件（连接器/模型选择）的规则与迁移清单见 `docs/architecture/FRONTEND_SHARED_COMPONENTS.md`（唯一账本）**。 | 讲长期设计，不写当天流水账。 |
| `docs/guides/` | 可执行工作流说明，如创作项目闭环。 | 面向“怎么用/怎么串起来”。 |
| `docs/guides/quickstart.md` | 面向 fork 开发者的快速上手指南：启动、配模型密钥、首次使用路径。 | 新人开箱必读。 |
| `docs/platform/` | B 站、多平台采集/发布等外部平台能力。 | 平台兼容、登录、限流、接口差异放这里。 |
| `docs/rules/` | 后端、前端、数据库、代码风格等工程规范。 | 规则类文档要短、可执行。 |
| `docs/refactor/` | 重构、迁移、清理计划。 | 计划完成后把长期结论回写到架构或领域文档。 |
| `docs/devlog/` | 必要的阶段性交接。 | 只在跨电脑/长任务切换时写，文件名用 `YYYY-MM-DD_topic.md`。 |
| `docs/status/` | 主线状态演进快照（从 README 拆出的历史更新记录）。 | README 只留最近一条摘要，追历史才进这里。 |
| `docs/reference/` | 外部参考资料、客户素材、二进制样例。 | 不作为当前实现事实来源。 |
| `docs/research/` | 专题调研产出：排查计划与结论报告（如任务/事件记录覆盖梳理）。 | 结论要回写到架构或领域文档，这里保留完整推导过程。 |
| `docs/prototypes/` | 页面原型（HTML + 说明文档，70+ 份）。**索引见 `docs/prototypes/README.md`**：哪个是当前版、哪个已废弃、端口怎么起。 | **原型不是实现事实**；落地前看真代码。单篇 ≤12KB。 |

平台接入入口：**新增平台先读 `docs/platform/ADDING_A_PLATFORM.md`（含必改清单与自动校验脚本）**；**采集功能整体结构见 `docs/platform/COLLECTION_ARCHITECTURE.md`（搜索/详情/下载走哪条路、为什么、踩坑清单）**；已接入平台：`docs/platform/BILIBILI_GUIDE.md`、`docs/platform/DOUYIN_GUIDE.md`、`docs/platform/XIAOHONGSHU_GUIDE.md`、`docs/platform/FANQIE_GUIDE.md`、`docs/platform/KUAISHOU_GUIDE.md`（快手：签名机制、`profile/user` 借签名、已证伪的六条结论）；其余跨平台对比资料仍在 `docs/platform/MULTI_PLATFORM_REFERENCE.md`。本地历史归属维护见 `docs/guides/owner-backfill.md`。

## `docs/research/` 索引

> 这三份是 2026-10-01/02 的专题调研，**每条结论都带来源 URL**，
> 无法核实的一律标 `[UNVERIFIED]`（不凭记忆写）。
> 按 `docs/README.md` 的规则，它们只保留推导过程 —— **结论若已落地，
> 要回写到对应架构/领域文档**，不要只留在这里。

| 文档 | 调研对象 | 核心结论（摘要） |
| --- | --- | --- |
| `DB_AND_SCHEDULING_RESEARCH.md` | 采集结果存储 / 增量爬取 upsert / 媒体文件管理 / 单机调度 | 纠正了任务书里两处事实错误（`dramatiq-periodiq` 仓库不存在、periodiq 实际在 GitLab）；raw JSON 与结构化列并存的取舍、绝对路径迁移陷阱（Immich 自述为已知问题）；末尾列出 **15 条仍未解决/未一手核实**的条目，不要当成定论引用 |
| `LARGE_FILE_DOWNLOAD_RESEARCH.md` | 大文件媒体下载：`yt-dlp` 当库用 vs 断点续传 HTTP 方案 | 全部结论基于 `raw.githubusercontent.com` 一手源码 + GitHub/PyPI API，非记忆；说明各库的 Range/ETag/分片语义差异 |
| `LIGHTWEIGHT_OBSERVABILITY_2026-10-01.md` | 单机 Python 采集器的轻量可观测性 | **指标不要再加库**：events 表就是时序存储，用 `GROUP BY` + `percentile_cont` 算成功率与 p50/p95/p99；可选逃生口是 `prometheus_client`（零必需依赖，~64KB wheel）挂 `/metrics`。**日志别换**：保留 stdlib `logging` + `RotatingFileHandler`，不要引入 `loguru`（并行日志系统，非 formatter） |

**尚未回写到架构文档的部分**：上面三份的结论目前只存在于 research 目录，
架构文档未同步。落地任何一条前先确认它与现网实现（Postgres + pgvector、
`platform_event_logs`、yt-dlp 稳定 md5 文件名 + `.partial/` 断点续传）不冲突。

### 2026-11-01 新增

| 文档 | 调研对象 | 核心结论（摘要） |
| --- | --- | --- |
| `SUPER_AGENT_RESEARCH.md`（6KB） | DeepSeek 官方《Super-agent 设计探索》 | 单 ReAct Loop 无法同时支持「连续/高效/主动/持久」四个特征。**对我们的三条结论**：① Agent 页面做「领域特化界面」是对的（原文说聊天框是路径依赖）② 我们的 Agent 缺 Router/Worker 分层，现在是「单会话 + 靠提示词分工」而实验证明不可靠 ③ 多租户应按「上下文共享边界」划分实例，不是一人一进程 |
| `SUPER_AGENT_MODULES.md`（7KB） | 同上，五个模块的细节 | **reference 子文件，按需查**。双层架构 / 事件驱动 / 全双工 / 存算分离 / Watchdog |

⚠️ 原文与开源实现（`github.com/deepseek-ai/dsh-superagent-prototype`，MIT）都明确：
**研究原型，不是正式产品**，且「文章里的设计有一部分代码里没实现」。

## 阶段性交接

最近的跨会话交接见 `docs/devlog/2026-12-24_live2d-budget-handoff.md`。

## 当前主线状态

> **最近更新：2026-12-24** —— **Live2D 皮套工作台（B 线）省钱拆层落地，并在网页真实点通**：
> - **省钱模式**（`/live2d` 拆层页默认开启，可切回标准）：先 **0-AI 本地精剪**五官
>   （左右纯眼睛杏仁区 / 保留眉毛·鼻梁高光·腮红的实心脸底 / 唇线），再用**最多 1 次 AI**
>   批量补后发 / 身体 / 前发（硬封顶含超时失败、绝不自动重试；无透明底色键救回；位置校验拒收
>   不重画；缺层标「缺」写明原因）。果冻眼 5 子层（眼白 / 虹膜 / 高光 / 睫毛 / 闭眼弧）本地也能派生。
> - **网页实测**（`魅魔猫-好拆版`）：约 80 秒完成，页面提示「本地精剪 4 层（0 AI），共调用 AI 1 次」；
>   一次实测后发覆盖率 1.92% 被拒标缺（不重试），另一次 2.9% 通过；眉毛并入本地脸底随脸动。
> - **本地精剪支持彩色瞳**（`1a440f60` + `4329e317`）：绿/棕/琥珀/红/紫/青 + 粉/玫红（补「虹膜紧邻眼白」列）都能 0-AI 剪出左右纯眼 + 脸底 + 真嘴线；灰/黑低饱和、遮眼、侧脸仍标缺。
> - **粉瞳原型实测**：「粉瞳少女（原型生成实测）」网页省钱拆层通过（约 85s、`ai_calls=1`、已拆层 7/8、果冻眼 10 层），舞台 ±18° 转头 / 歪头 / 闭眼 4 姿态无穿帮。
> - **修掉重拆缓存串图**：拆层 / 原图文件接口加 `Cache-Control: no-cache`，否则同名 `part_url`
>   命中浏览器旧缓存，舞台会把旧身体/前发与新眼睛子层混画。
> - Docker 后端镜像已重建（`docker compose build backend` + `up -d --no-deps backend`；镜像含工作区
>   12 个他人未提交改动，用户已确认选此方案）。交接与接手提示词见
>   [`devlog/2026-12-24_live2d-budget-handoff.md`](./devlog/2026-12-24_live2d-budget-handoff.md)。
>
> 更早状态（2026-12-20 12-11 修复方案收口：D2 资源归属转严格、D3 画布拆分 10,837→1,973 行；
> 及 2026-09-05 ~ 2026-10-18 各轮）见 [`status/STATUS_HISTORY.md`](./status/STATUS_HISTORY.md)。

## 每次开发后必须更新什么

| 改动类型 | 必须同步 |
| --- | --- |
| 新增/修改 HTTP API | `docs/architecture/API_SURFACE.md` 和 `docs/architecture/api_surface.json`；如影响模块职责或工作流，再更新 `docs/architecture/YLCRAFT_SYSTEM_ARCHITECTURE.md`、领域文档或 OpenSpec。 |
| 新增平台功能或 HTTP API | 同步检查并更新受影响的 API-facing Skill（`SKILL.md`、流程参考、调用脚本及测试）；外部 Agent 只使用平台 API 和能力发现结果，不配置或持有供应商密钥。 |
| 新增/修改 Agent Tool / Skill | 工具 schema、risk level、测试、`docs/agent/agent-skill-runtime.md`；如改变运行时边界，再更新总架构。 |
| 新增/修改数据库字段 | Alembic 迁移、模型说明；如需人工执行，在 final 或必要 devlog 里写清命令。 |
| Agent 工具/Skill 变化 | `docs/agent/agent-skill-runtime.md` 和相关测试。 |
| 新增平台（小红书/抖音/其他） | **务必先读 `docs/platform/ADDING_A_PLATFORM.md`**：平台清单散落六处（Python 枚举、PG 原生枚举、SUPPORTED_PLATFORMS、base.py 三张表、_detector_registry、前端 PLATFORM_METAS），漏一处就出现「后端支持但 UI 无入口」或「浏览器获取报暂不支持」。改完必须跑 `python backend/scripts/check_platform_registry.py <platform>` | `docs/platform/ADDING_A_PLATFORM.md`、`backend/scripts/check_platform_registry.py` |
| UI 结构或交互变化 | 对应页面文档或必要 devlog 截短说明，不把视觉想法散写到聊天里。 |
| 阶段性完成 | 优先更新架构/领域文档；只有跨电脑/长任务交接才写 `docs/devlog/YYYY-MM-DD_topic.md`。 |

`tools/generate_api_surface.py` 只能同步路由事实，不能替代架构判断。跑完脚本后仍要检查：接口语义是否变了、前端调用是否受影响、Agent 工具是否要同步、OpenSpec 任务是否要勾选。

`creative-project-narrative-runtime` is complete and remains the source of truth for the audited Story runtime, guarded narrative runs, cross-modal provenance, and real-provider image closure until it is archived.

## 文档清理原则

- 不再新增根目录散文档，除非是 `README.md`、`AGENTS.md` 这类入口文件。
- 过期方案能删就删；当前格式的已完成变更归入 `openspec/changes/archive/`；旧格式规格归入 `openspec/archive/`；外部参考放 `docs/reference/`。
- 同一主题只保留一个当前事实来源，历史细节依靠 git 历史或必要 devlog。
- 参考资料和实现文档分开：`docs/reference/` 不是实现状态。
- `docs/devlog/` 是历史推进记录，不是新 AI 默认必读入口；当前事实要沉淀回架构、接口或专题文档。
