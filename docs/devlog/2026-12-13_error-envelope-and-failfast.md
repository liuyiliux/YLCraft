# B3 错误信封 + A4 启动 fail-fast + C 批次防事故网（2026-12-13）

> 对应 `docs/research/YLCRAFT_FIX_PLAN_2026-12-11.md`。用户拍板：B3 走「改到位」删 detail；
> A4 只让必需依赖退出；C 批次把已知坑钉成测试。

## B3：5xx 内部异常不外泄

**动手前核对**：审计说 `detail=str(e)` 82 处，实际带 `str(e)` 的 135 处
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
回归 79 例全过；前端 `tsc --noEmit` 通过。

## A4：启动期 fail-fast

- 新增 `main._CORE_ROUTES`（12 个基础设施路由）+ `_route_load_failed()` 统一出口：
  核心路由 import 失败 → `RuntimeError` 拒绝带病启动；周边平台路由降级告警。
- 66 处 `except: logger.warning(...)` 全部改为调用该 helper。
- 逃生口 `STRICT_STARTUP=0` 恢复全降级（离线缺依赖环境用）。默认开启。
- 日志落盘失败从 warning 升级为 ERROR（不阻止启动，但可观测）。

**验证**：`STRICT_STARTUP=True` 时 759 条路由全部加载、app 正常创建；4 个单测
覆盖核心抛错/可选告警/逃生口/核心集完整性。

## C 批次：防事故回归网（本轮补 C3/C4）

审计第 8 条 5 个坑，摸底发现 C1/C2/C5 已在 B1/B2/B5 落地时钉好：
- C1 假空态 → `test_assets_asset_hub_compat.py::test_asset_hub_list_failure_returns_502_not_empty_success`
- C2 深分页 → 同文件 `test_multi_type_deep_page_candidates_are_capped`
- C5 健康翻转 → `test_connector_health.py`（先失败后成功 / 先成功后失败 5 例）

**本轮真正缺口 C3/C4**，新增 `tests/test_asset_pitfall_regressions.py`：
- **C3 真实像素**：先写测试复现（红）——造 1024×1536 真图 + metadata 写 1024×1024，
  `create_imported_file` 落库竟是错的 1024×1024。修 `facade.py`：图片走 `_image_dimensions`
  真实像素（与 create_generated_image 等一致），非图片（PIL 读不出）保留调用方上报尺寸。
- **C4 相对路径删除**：把 `project_root` 换到 tmp 验证 `resolve_storage_path` 对相对路径
  按项目根解析后物理删除（12-09 坑，旧实现按 CWD 会拼成 backend/backend）；另测白名单外
  文件不得删。
- 测试纪律：真实临时文件 + PIL 造真图，不 mock 掉尺寸/路径解析这条关键路径。

**验证**：新测试先红后绿（C3 复现 1024×1024）；C 批次完整集 43 例全过。

## 未做（本轮范围外）

D2（旧表迁移后删双轨）、D3（拆 10,822 行 canvas，C 网已就位可做）、
E（数据模型收口）评估后再动。GitHub 推送曾因 TLS/代理失败两次，用户开梯子后已补推成功。
