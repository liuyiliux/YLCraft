# D3-4：拆画布状态机（2026-12-13）

> 前置：`2026-12-13_error-envelope-and-failfast.md` 的 D3 前三批 + 撤销网。
> 本轮把 `pages/canvas/index.tsx` 从 **4,943 → 2,658 行（-46.2%）**，未改任何业务行为。

## 怎么拆的（风险控制）
硬拆 69 hooks / 67 handler 风险太大，改用**逐字搬运 + ctx 注入**：
1. 先把不依赖 React state 的生成结果落盘抽走。
2. `runNode` 按节点类型切成 9 个分支函数；前置取输入/拼 prompt、dispatcher、统一 catch 留在主文件。
3. 图片编辑、素材导入、工作流、版本历史、节点增删改、素材落库/上传各抽一个模块，主文件只留依赖装配点。
4. 每个函数体用脚本从 git 原版切出，**逐字搬运**，再用逐字 diff 对回原版：
   - 9 个运行分支：`IDENTICAL`（只多一行 ctx 解构）
   - 6 个编辑 handler：`IDENTICAL`
   - 8 个导入 handler：逻辑 `IDENTICAL`（仅内部调用加 `Op(ctx, ...)`）
   - 2 个工作流 handler + 7 个版本/历史 handler：`IDENTICAL`
   - 11 个节点增删改/连线/派生 handler：`IDENTICAL`（2 处仅缩进或内部调用改名）
   - 11 个分镜/素材落库/上传/Prompt 参考 handler：`IDENTICAL`
   - dispatcher 前置：仅缩进变化（`try` 内 → 外），语义一致

关键点：`switch` 里每个分支都 `return await ...`——漏掉 `await` 会让分支 reject 绕过外层 catch，变成未捕获 Promise。

## 新增文件
- `canvasGenerationOps.ts`（179 行）：生成结果落盘、异步回填、视频结果 patch。
- `canvasRunNode.ts`（700 行）：`CanvasRunContext` + 9 个分支函数（image / text+llm / asset / media_picker / image_transform / platform_search / image_model+batch / video / audio）。
- `canvasNodeEditOps.ts`（477 行）：`CanvasNodeEditContext` + crop / mask / split / upscale / adjust / angle。
- `canvasMediaImportOps.ts`（367 行）：`CanvasMediaImportContext` + 素材插入、媒体选择批量建节点、爬虫导入 8 个函数。
- `canvasWorkflowOps.ts`（239 行）：`CanvasWorkflowContext` + 链路运行、异步完成后续跑。
- `canvasVersionOps.ts`（131 行）：`CanvasVersionContext` + 导出/导入、撤销重做、版本存回、自动存版节流。
- `canvasNodeOps.ts`（318 行）：`CanvasNodeOpsContext` + `addNode` / 删除节点与连线 / 端口连线 / 派生生成与处理节点 / 复制节点 / 图片编辑入口，共 11 个函数。
- `canvasAssetOps.ts`（491 行）：`CanvasAssetOpsContext` + 分镜生成、素材落库/下载、图片与媒体上传、编辑态写入、Prompt 参考应用，共 11 个函数。

主文件新增七个装配点：`runNode` 的 `ctx`、`imageEditCtx()`、`mediaImportCtx()`、`workflowCtx()`、`versionCtx()`、`nodeOpsCtx()`、`assetOpsCtx()`，都是惰性读当前 state，不会闭包过期。

## 验证
- 新测试 46 例：运行分支 14、编辑 3、导入 7、版本历史 9、工作流 5、素材/上传 8。
- **变异验证**：运行/导入/版本/工作流 11 种改错全红；素材批再验 3 种（文本目标判别取反、追加模式失效、目标缺失不早退）全红。1 个等价变异（空选择不早退，后面 `nodes.length` 仍兜底）不算漏洞。
- 全量：33 文件 / 477 例通过；`tsc --noEmit` 通过；`npm run build` 通过。
- **实页回归**：`npm run e2e:canvas` 10/10 通过（新建 → 运行 → undo/redo → 主体标记 → 删除收尾），直接覆盖本批的 `addNode` / `deleteSelectedNode` / `runNode` / `undo` 链路；详见 `2026-12-13_canvas-runtime-regression.md`。
- 实页：画布页正常加载，8 节点全渲染，控制台无新增 JS 错误（只有既有的 React Router future flag / antd findDOMNode 警告）。
  - bsk 守护进程在本环境需 `bsk daemon start --foreground` 常驻，客户端加 `BSK_AUTO_START=0`；带 `[ctx:]` 的 ref 必须先 `bsk sync` 拿新 ctx 再点。

## 未做
主文件剩余 2,658 行里主要是：state/useEffect（约 900 行）、弹窗/工具栏 JSX（约 1,000 行）。
逐字 diff 仍是主要等价性证据；实页回归只覆盖「新建—运行—退回—删除」主干，生图请求体分流还没有运行时断言。
