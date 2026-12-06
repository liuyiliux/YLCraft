# 连接器健康提示：把「Please retry later」翻成人话（2026-12-06）

## 起因

蒙版生成报 `HTTP 403: Upstream request failed. Please retry later.`。查日志发现是两个后端各自坏了，跟蒙版代码无关：

| 时间(本地) | 连接器 | 上游返回 | 真因 |
| --- | --- | --- | --- |
| 21:55 | 百炼-Qwen-Image-Edit | `401 InvalidApiKey` | DashScope Key 被吊销/不是这个账号的 |
| 21:55 / 22:27 | 不明中转站- Image-2 Edit | `403` + `code: upstream_error` | 中转站转发到 OpenAI 失败（它自己的上游） |

两个坑叠在一起：

1. **文案误导**。中转站把 401/403/审核/额度全包成同一句 `Upstream request failed. Please retry later.`，我们的后端又原样加上 `HTTP 4xx:` 前缀怼到界面上 → 用户看不出该改 Key、该充值，还是该换后端。
2. **挑后端不看健康度**。蒙版流程为了「同比例尺寸」会按 `supported_sizes` 自动挑后端，挑中的正是 Key 已失效的百炼 → 一点生成就注定 401，而且不说明为什么选了它。

## 改法

### 后端：把「最近是不是刚挂过」算出来（不落库）

新增 `backend/app/services/ai_connector/health.py`：

- 查 `platform_event_logs`，按 `(provider, status)` 取最近一次时间；
- **最后一次失败晚于最后一次成功**才算坏 → 成功一次就自动恢复，不设冷却期、不加字段；
- 用最近一次失败的原文归类：`content_policy` / `auth` / `quota` / `blocked` / `network`；
- 窗口 12 小时；查不到就当健康（健康信息不能拖垮列表）。

两个接口都补上 `last_error` / `last_error_kind` / `last_error_at`：

- `GET /api/v1/ai/connectors`（连接器管理页用）
- `GET /api/v1/images/backends`（**画布实际读的是这个**，漏了它前端根本拿不到健康字段）

### 前端：说人话 + 跳过坏后端

新增 `frontend/src/components/canvas/generationError.ts`（附 10 条单测）：

- `classifyGenerationError`：按状态码/关键字归类，**内容审核优先于 403**——它的报文里也带 `Upstream request failed`，先判 403 就会把审核问题说成网络抖动，用户会一直重试。
- `describeGenerationError(provider, error)`：给一句能照着做的话 + 附上游原文（≤160 字才附，避免刷屏）。
- `connectorQuarantineReason`：只排除 `auth` / `blocked` 两类。额度、审核不连坐整个后端——前者充完就能用，后者跟具体提示词有关。

接入点：

- 蒙版建节点时过滤掉坏后端，并把「跳过了谁、为什么」写进提示条；
- 生图失败的三处（画布运行 / composer / 异步轮询）统一走 `describeGenerationError`。

## 验收（不花钱，全部真容器 + 无头 Chrome）

`_ui_compare/verify_health_hints.py`，12/12 通过，截图在 `_ui_compare/health/`：

- 跑一个 Key 失效的后端（401 本来就是拒绝，不产生费用）：
  `「百炼-Qwen-Image-Edit」API Key 无效（上游 401），去「AI 连接器」页换成有效的 Key 再试｜上游原文：HTTP 401: Invalid API-key provided.`
- 蒙版导出：
  `已跳过：百炼-Qwen-Image-Edit Key 无效（22:49 记录）；不明中转站- Image-2 Edit 上游拒绝（22:50 记录）。没有可用的同比例后端，退回当前模型（比例不一致时不会贴回原图）`

单元测试：`npx vitest run src/components/canvas/generationError.test.ts` → 10 passed。

验收用的临时文档与 4 张蒙版素材已删（`cleanup_health_assets.py` 只删自己那批 22:48-22:51 的）。

## 还没解决的

- **两个后端仍然是坏的**，这次只是让界面不骗人。要真出图还得二选一：
  - 换一个有效的百炼 Key（最省事，尺寸/同比例合成逻辑一行都不用改）；
  - 或给 `硅基流动-Qwen-Image-Edit` 声明 `supported_sizes`（它是同款模型、当前健康，但库里尺寸是空的，所以没被蒙版流程选中）。
- 蒙版「生成」的真实出图依然没跑过（会花钱），Qwen-Image-Edit 出图位置是否对齐仍未验证。
