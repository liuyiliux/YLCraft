# B3 错误信封 + A4 启动 fail-fast（2026-12-13）

> 对应 `docs/research/YLCRAFT_FIX_PLAN_2026-12-11.md` 的批次 B（B3）+ 批次 A（A4）。
> 用户拍板：范围 B3+A4；B3 走「改到位」删 detail；A4 只让必需依赖退出。

## B3：5xx 内部异常不外泄

**动手前核对**：审计说 `detail=str(e)` 82 处，实际带 `str(e)` 的有 135 处
（含 f-string 拼接），其中 500/501 真泄密的是 53 处；400/404 多为参数校验友好文案
（且有 20+ 测试断言它），不能一刀切。

方案：
- 新增 `backend/app/core/error_envelope.py`：`internal_error()` 把异常原文只写日志
  （带 request id），对外 `{code, message, hint}` 三段式、**无 detail**；4xx 仍走原生
  `HTTPException.detail`。复用 `book_sources._server_error` 已验证的模式。
- `main.py` 注册 `@app.exception_handler(ApiError)` → JSONResponse 渲染三段式。
- 7 个文件 52 处 `raise HTTPException(500/501, detail=f"...{str(e)}")` → `internal_error(动作, e)`。
  剩 2 处 501 是 `NotImplementedError` 的功能说明文案，属可外显，保留。
- 前端适配层 `api/index.ts`：把三段式信封归一化出 `detail` 镜像，让 60+ 处
  `e.response.data.detail` 零改动拿到安全文案；另修 agent/novelSource/bookSource 的
  独立 fetch 封装加 `?? message` 兜底。`novel.ts` 的 `res.detail` 是 200 业务响应里的
  错误标记，未动。

**验证**：新增 `test_error_envelope.py`（5 例）+ `test_startup_failfast.py`（4 例）；
回归 `test_creative_project_workflow_api` / `test_previs_scenes` /
`test_error_message_not_truncated` / `test_assets_asset_hub_compat` 共 79 例全过；
前端 `tsc --noEmit` 通过。

## A4：启动期 fail-fast

- 新增 `main._CORE_ROUTES`（12 个基础设施路由）+ `_route_load_failed()` 统一出口：
  核心路由 import 失败 → `RuntimeError` 拒绝带病启动；周边平台路由降级告警。
- 66 处 `except: logger.warning(...)` 全部改为调用该 helper。
- 逃生口 `STRICT_STARTUP=0` 恢复全降级（离线缺依赖环境用）。默认开启。
- 日志落盘失败从 warning 升级为 ERROR（不阻止启动，但可观测）。

**验证**：`STRICT_STARTUP=True` 时 759 条路由全部加载、app 正常创建；4 个单测
覆盖核心抛错/可选告警/逃生口/核心集完整性。

## 未做（本轮范围外）

B5/C 防事故用例、D2 旧表双轨、D3 拆 canvas/index.tsx、提示词模板/比例/ComfyUI。

## 下一步

按方案优先级，C 批次防事故回归网（5 个已知坑钉成测试）是下一刀——
它同时是 D3 重构 canvas 的安全垫。
