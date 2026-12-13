# 2026-12-13 交接：B3 信封 / A4 fail-fast / C 回归网 / D3 拆画布

> 对应 `docs/research/YLCRAFT_FIX_PLAN_2026-12-11.md`。均经用户拍板后落地，已推 CNB+GitHub。

## B3：5xx 内部异常不外泄

审计说 `detail=str(e)` 82 处，实查 135 处（含 f-string），真泄密的 500/501 是 53 处；
400/404 多为参数校验友好文案（20+ 测试依赖），不一刀切。
- 新增 `core/error_envelope.py`：`internal_error()` 异常原文只进日志（带 request_id），
  对外 `{code,message,hint}` 三段式、**无 detail**；4xx 仍走原生 detail。
- `main.py` 注册 `@app.exception_handler(ApiError)`。7 文件 52 处 → `internal_error(动作,e)`；
  留 2 处 NotImplementedError 功能说明文案。
- 前端 `api/index.ts` 适配层把三段式归一化出 detail 镜像，60+ 处读取零改动；
  agent/novelSource/bookSource 独立封装加 `?? message` 兜底。novel.ts 的 200 业务 detail 未动。
- 验证：9 新测试 + 79 回归全过；tsc 通过。

## A4：启动 fail-fast

- `main._CORE_ROUTES`（12 基础设施路由）+ `_route_load_failed()`：核心 import 失败 → RuntimeError
  拒绝带病启动；周边路由降级告警。66 处 except 全改造。逃生口 `STRICT_STARTUP=0`。
- 日志落盘失败 warning→ERROR（不阻止启动）。
- 验证：759 条路由全加载、app 正常创建；4 单测。

## C 批次：防事故网（补 C3/C4）

C1 假空态 / C2 深分页 / C5 健康翻转已在 B1/B2/B5 落地时钉好。本轮补：
- **C3 真实像素**：新增 `tests/test_asset_pitfall_regressions.py`，先写测试复现（红）——
  造 1024×1536 真图 + metadata 写 1024×1024，`create_imported_file` 落库竟是 1024×1024。
  修 `facade.py`：图片走 `_image_dimensions` 真实像素，非图片保留上报尺寸。
- **C4 相对路径删除**：project_root 换 tmp 验证相对路径按项目根解析后物理删除（12-09 坑），
  另测白名单外不得删。真实临时文件+PIL，不 mock 关键路径。
- 验证：新测试先红后绿；C 完整集 43 例全过。

## D3：拆 canvas/index.tsx（10,837 → 4,940 行，砍 54.5%）

用户"继续"后启动。分 4 批，前三批为**纯搬迁**（使用处零改动、逐个画面验证无回归）：
- D3-1 `46dd36d6`：148 个样式常量 → `canvasStyles.ts`（-1276 行）
- D3-2 `4718c1ba`：64 个辅助组件 → `canvasParts.tsx`（-2996 行）
- D3-3 `b912441a`：103 个工具函数/类型 → `canvasHelpers.tsx`（-1625 行）
  （修 2 个 async function 漏 export；outputPreview 从组件区提到 helpers 破反向依赖）
- 每批：tsc --noEmit 通过 + bsk 开画布页 `?nc=` 实页截图，50 元素全渲染、无报错。

**D3-4 未做（主动停手）**：剩 4,469 行是 CanvasPage 强耦合状态机（69 hooks / 67 handler，
runNode 单块 689 行依赖 patchNodeMetadata 等 11 个 handler）。硬拆 hook 需连锁拆依赖链，
而生图/连线/历史交互难以逐一画面验证——风险大于收益，违背"小步可验证"。
如后续要做，须先给这些交互补端到端画面用例，再按状态机整体重构，别为凑行数硬拆。

## 未做

D2（旧表迁移后删双轨）、E（数据模型收口）、提示词模板/比例/ComfyUI。
