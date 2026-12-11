# 可观测性地基：request_id + 静默失败清理（2026-12-11）

> 对应修复方案 `docs/research/YLCRAFT_FIX_PLAN_2026-12-11.md` 的**批次 A（A1+A2+A3 的业务 API 部分）**。
> 本批**不改任何业务语义、不破兼容**，只让「线上出问题能定位」这件事第一次成立。

## 动手前的核对（报告与现状的差异）

审计报告写于 1 小时前，动手前逐条核对，发现三处需要修正：

| 项 | 报告写的 | 核对后的实际情况 |
| --- | --- | --- |
| 静默点数量 | 253 处 | **严格「完全静默」是 202 处**（上次是含 `return None` 的宽口径） |
| 日志格式 | 只提 `basicConfig` | **还有第二套 formatter**（RotatingFileHandler 独立配置）——只改一处会出现「控制台有 req id、文件日志没有」的双轨 |
| 裸 `except` | 16 处 | 其中 15 处有后续语句，**真静默的只有 1 处** |

## A1：request_id 全链路

- 新增 `backend/app/core/request_context.py`：`contextvars` 存 `request_id / user_id / path`，
  `RequestContextFilter` 在**格式化阶段**注入 LogRecord —— 业务代码里上千个 `logger.xxx()` 一个字都不用改。
- `main.py` 新增 `@app.middleware("http")`，**注册在 CORS 之前**：Starlette 里先 add 的中间件在最外层，
  放这里才能保证 CORS 预检、被 CORS 拦掉的请求、以及路由层抛 500 的请求都拿得到同一个 id
  —— 出错的那次请求恰恰最需要 id。
- 支持客户端传 `X-Request-ID` 复用（前端/外部 Agent 可把自己的日志对上来）。

**实测**：响应头有 `x-request-id`；传 `trace-fail-888` 后，失败登录的日志行是
`WARNING ylcraft.auth [req=trace-fail-888 user=- path=/api/v1/auth/login] Login failed ...`
—— 链路串联成立。启动期日志正确显示 `req=-`。

## A2：日志五要素

格式统一为 `时间 级别 logger [req= user= path=] 正文`，通过 `setup_request_logging()`
遍历 root logger **现有** handler 统一挂载（不用 `basicConfig`，因为 root 已有 handler 时它什么都不做）。

## A3：静默失败清理（业务 API 34 处 → 0）

**先分类再动手**——抽查发现 202 处不能一刀切，分四类处理：

| 类型 | 处理 | 例子 |
| --- | --- | --- |
| 用户拿到**错误结果**却不报错 | 补 `warning` + 后果说明 | `settings.py` 写入失败静默 → 设置刷新就丢；`images.py:619` 尺寸解析失败静默退化成 1024×1024（会压坏漫画竖排版面） |
| 影响**数据完整性** | 补 `warning` | `live2d.py` 角色校验失败仍建立关联 → 可能指向不存在的角色 |
| 影响**健康判断** | 补 `warning` | `crawler.py` 记录平台事件失败 → `platform_event_logs` 缺数据 → 连接器健康误判 |
| 有意的**降级/清理/探测** | 补 `debug` | WebSocket 正常断开、临时文件清理、进度上报（注释明确「绝不能让下载失败」）、storyboard 三级 JSON 解析容错 |

**改完的 17 个文件**：`settings` `crawler` `novels` `llm` `images` `reader` `platforms`
`download` `assets` `wechat_mp` `live2d` `storyboard` `agent` `comfyui`
`cookie_acquisition` `creative_projects` `jianying` `telegram`。

其中 `settings.py` / `reader.py` / `live2d.py` 原本**没有 logger**，已补。

### 过程中自己引入又修掉的两个问题

1. **NameError 隐患**：批量脚本对 `WebSocketDisconnect` 保持了 `except X:`（不带 `as`），
   但日志体用了 `exc` → 运行到就崩。已全部改为 `as exc`，并用 AST 复查确认无残留。
2. **误删注释两次**：`crawler.py` 的「登录态失效要映射 401」和 `storyboard.py` 的
   「后面常跟一句以上共 3 镜」被 Edit 的 old_string 连带删掉，已补回。
   `agent.py` 因批量替换导致缩进错位，**直接 `git checkout` 恢复后重新精确修改**，不做局部修补。

## 验证

- 17 个文件 AST 语法全过；AST 复查确认「except 不带 as 但 body 用 exc」为 0 处。
- 业务 API 完全静默点：34 → **0**（全项目 202 → 173，剩余为能力探测/基础设施/其他服务）。
- 重建后端容器后：`/`、`/assets`、`/settings`、`/images/backends`、`/llm/backends`、
  `/platforms/supported` 全部 200；启动日志无 error/traceback。
- `tests/test_assets_asset_hub_compat.py` + `tests/test_storyboard_split.py`：**29 passed**。

## 没做的（留给后续批次）

- 全项目剩余 173 处静默点（能力探测 43 / 基础设施 10 / 其他服务 115）—— 量大且多为有意降级，
  建议单独批次，不与业务 API 混在一起。
- 方案里的 A4（启动期 fail-fast）**本批未做**：它会改变启动行为（原先坏着也能起），需先确认部署脚本能容忍启动失败。
- B 批次全部未动（假成功修复、深分页、错误信封、CORS）——都涉及破兼容。
