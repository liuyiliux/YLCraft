# 2026-12-13 交接：B3 / A4 / C 网 / D3 拆画布 / 稳一手撤销网

> 对应 `docs/research/YLCRAFT_FIX_PLAN_2026-12-11.md`。均经用户拍板，已推 CNB+GitHub。

## B3：5xx 内部异常不外泄
审计说 82 处，实查 135 处，真泄密的 500/501 是 53 处；400/404 多为友好文案（20+ 测试依赖），不一刀切。
- `core/error_envelope.py:internal_error()` 原文只进日志，对外 `{code,message,hint}` 无 detail；4xx 仍走原生 detail。
- `main.py` 注册 `@app.exception_handler(ApiError)`；7 文件 52 处改造，留 2 处 NotImplementedError 文案。
- 前端 `api/index.ts` 适配层归一化出 detail 镜像，60+ 处零改动；独立封装加 `?? message` 兜底。
- 验证：9 新测试 + 79 回归全过。
- **补漏（12-13 下午）**：复查发现 novels/users/writing_styles 还有 **14 处** 5xx `detail=str`（500×8、502×4、503×2），已全部改 `internal_error`；新增 `tests/test_no_internal_detail_leak.py` 静态扫描防复发（501 NotImplementedError 豁免）。

## A4：启动 fail-fast
`main._CORE_ROUTES`（12 基础设施路由）+ `_route_load_failed()`：核心 import 失败拒绝带病启动，周边降级。66 处 except 改造，逃生口 `STRICT_STARTUP=0`。日志落盘失败 warning→ERROR。验证 759 路由全加载。

## C 批次：防事故网
C1 假空态/C2 深分页/C5 健康翻转已在 B1/B2/B5 钉好。本轮补：
- **C3 真实像素**：`test_asset_pitfall_regressions.py` 先红（1024×1536 真图+错 meta 落库成 1024×1024），修 `facade.create_imported_file` 图片走 `_image_dimensions`，非图片保留上报尺寸。
- **C4 相对路径删除**：project_root 换 tmp 验证相对路径按项目根解析后物理删除，白名单外不得删。
- 新测试先红后绿；C 完整集 43 例全过。

## D3：拆 canvas/index.tsx（10,837 → 4,940 行，-54.5%）
前三批**纯搬迁**（使用处零改动、逐个画面验证）：
- D3-1 `46dd36d6`：148 样式常量 → `canvasStyles.ts`
- D3-2 `4718c1ba`：64 辅助组件 → `canvasParts.tsx`
- D3-3 `b912441a`：103 工具函数/类型 → `canvasHelpers.tsx`
每批 tsc + bsk 画布页实页截图 50 元素全渲染。

**D3-4 主动停手**：剩 4,469 行 CanvasPage 强耦合状态机（69 hooks/67 handler，runNode 689 行依赖 11 handler），硬拆风险大于收益。

## 稳一手：画布回归网 + 撤销抽纯函数（D3-4 前置安全网）
用户选"稳一手"先补安全网。前端用 vitest（无 playwright），新建 4 个测试文件 40 例：
- `canvasConnections.test.ts`：端口自动匹配（图→reference/items，文本→prompt）、类型校验、脏连线丢弃。
- `canvasReferences.test.ts`：钉住高危坑——source/reference 端口分流、URL/assetId 去重、**三身份去重**（asset/nodeId/url 任一命中即删连线覆盖的显式参考）、**text 正文优先于过期 output**、视频 content 是 URL 不当提示词。
- `canvasHistory.test.ts`：撤销/重做纯函数（前 10 例）。

**撤销抽离**：新建 `components/canvas/canvasHistory.ts`（`undoHistory`/`redoHistory` 纯函数），
`index.tsx` undo/redo 改为调用它（行为逐行对齐，旧函数式 setState 改纯函数快照——按钮单次点击无 stale 风险）。
只抽 undo/redo 往返，`recordHistory` 涉及的十几处散落 push 点**未动**（避免扩大风险）。

**变异验证（先红后绿）**：故意改回错误实现——text 改 output 优先、source 口返回全部、
连线改选 prompt、撤销弹错端（slice(1)）、future 去上限、redo 弹末尾、时间戳不刷新——**7 种改错全被抓红**，还原后全绿。证明网是真有效非假绿。

**画面验证**：bsk 实页走完整往返——8 节点→加文本节点变 9→撤销回 8（undo禁用/redo可用）→重做回 9，与改前一致。
（注意 bsk 有 `[ctx:]` 的 ref 点击须先 `bsk sync` 取 ctx 再 `--context`，否则 `control_context_invalid`。）

验证：tsc 通过 + 前端全量 27 文件 431 测试全过。

## 未做
D3-4 已完成（详见 `2026-12-13_d3-4-canvas-statemachine.md`）；D2（旧表删双轨）、E（数据模型收口）、提示词模板/比例/ComfyUI 未做。
