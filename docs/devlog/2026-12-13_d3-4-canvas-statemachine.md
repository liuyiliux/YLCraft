# D3-4：拆画布状态机（2026-12-13）

> 前置：`2026-12-13_error-envelope-and-failfast.md` 的 D3 前三批 + 撤销网。
> 本轮把 `pages/canvas/index.tsx` 从 **4,943 → 3,821 行（-22.7%）**，未改任何业务行为。

## 怎么拆的（风险控制）
硬拆 69 hooks / 67 handler 风险太大，改用**逐字搬运 + ctx 注入**：
1. 先把不依赖 React state 的生成结果落盘抽走。
2. `runNode` 按节点类型切成 9 个分支函数；前置取输入/拼 prompt、dispatcher、统一 catch 留在主文件。
3. 6 个图片编辑确认 handler 抽到独立模块，主文件只留依赖装配点 `imageEditCtx()`。
4. 每个函数体用脚本从 git 原版切出，**逐字搬运**，再用逐字 diff 对回原版：
   - 9 个运行分支：全部 `IDENTICAL`（只多一行 ctx 解构）
   - 6 个编辑 handler：全部 `IDENTICAL`
   - dispatcher 前置：仅缩进变化（`try` 内 → 外），语义一致

关键点：`switch` 里每个分支都 `return await ...`——漏掉 `await` 会让分支 reject 绕过外层 catch，变成未捕获 Promise。

## 新增文件
- `canvasGenerationOps.ts`（179 行）：`materializeGenerationResult` / `finalizePendingImageTask` / `videoResultMetadataPatch`。
- `canvasRunNode.ts`（700 行）：`CanvasRunContext` + 9 个分支函数（image / text+llm / asset / media_picker / image_transform / platform_search / image_model+batch / video / audio）。
- `canvasNodeEditOps.ts`（477 行）：`CanvasNodeEditContext` + crop / mask / split / upscale / adjust / angle 六个确认 handler。

主文件新增两个装配点：`runNode` 里的 `ctx`、`imageEditCtx()`，都是惰性读当前 state，不会闭包过期。

## 验证
- 新测试 17 例：`canvasRunNode.test.ts` 14 例（分支早退、输出、反推互斥、视频能力）、`canvasNodeEditOps.test.ts` 3 例（无编辑态/源节点被删时不写文档、不触发生成）。
- **变异验证**：audio 就绪取反、反推分支跳过、媒体候选空判反、平台连接缺失判反 —— 4 种改错全被抓红，还原后全绿。
- 全量：29 文件 / 448 例通过；`tsc --noEmit` 通过；`npm run build` 通过。
- 实页：画布页正常加载，8 节点全渲染，控制台无新增 JS 错误（只有既有的 React Router future flag / antd findDOMNode 警告）。
  - bsk 守护进程在本环境需 `bsk daemon start --foreground` 常驻，客户端加 `BSK_AUTO_START=0`；带 `[ctx:]` 的 ref 必须先 `bsk sync` 拿新 ctx 再点。

## 未做
主文件剩余 3,821 行里还有素材导入 handlers（约 400 行）、版本/历史 handlers、724 行 JSX。
生图/连线交互仍缺独立回归网；本轮逐字 diff 是主要等价性证据，不是运行时覆盖。
