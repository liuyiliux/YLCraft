# 2026-12-20 画布远端选项 hook 收口

## 做了什么
把 `pages/canvas/index.tsx` 里 5 个「挂载时拉一次远端选项」的 state 连同其加载 effect 收进新 hook `components/canvas/useCanvasRemoteOptions.ts`：
- `llmConnectors` / `imageConnectors` / `videoConnectors` / `platforms`（Promise.all 拉 4 个后端）
- `platformConns`（平台连接，供 platform_search 带登录态）

这 5 个 state 外部只读、setter 只在加载 effect 内闭环，所以 state 声明也一并移入 hook，主文件只保留一次解构。

主文件 `2,229 → 2,177` 行（-52）。hook 67 行。清掉主文件 11 个不再引用的 import。

## 等价性
逐字规范化比对（去空白）：5 个 state 声明、平台连接 effect、连接器选项 effect 全部 `IDENTICAL`，依赖数组 `[]` 未变。

## 验证
- 画布单测 10 文件 / 96 例通过。
- `tsc --noEmit` 通过；`npm run build` 通过。
- **实页回归未跑**：本环境 Docker Desktop 的 Linux 引擎未能启动（`npipe dockerDesktopLinuxEngine` 找不到），根因是 `wsl.exe` 被安全策略列入命令黑名单，WSL2 后端无法初始化 → 后端 8000 起不来。不绕过安全策略。代码为纯等价搬迁（逐字证明），上一批同类搬迁 e2e 曾 10/10 通过。待 Docker 环境恢复后补跑 `npm run e2e:canvas`。

## 当前基线
主文件 2,177 行；JSX 仍约 725 行未动。未收口的 effect：workflow trace 续跑、resize 监听、documents 本地保存、素材列表加载（loadAssetOptions 被 JSX 搜索/切换直接调用，setter 非闭环，暂不动）。
