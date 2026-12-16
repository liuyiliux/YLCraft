# 2026-12-16 画布入站队列 hook 收口

## 做了什么
把 `pages/canvas/index.tsx` 里两个「remoteLoaded 后消费 bridge 队列 → 写回 documents → 选中节点」的 effect 原样迁到新 hook `components/canvas/useCanvasInboundQueues.ts`：
- 关系图谱导入队列（`consumeCanvasImportQueue`）
- 图片编辑器结果回填（`consumeCanvasImageEditorResults`）

主文件 `2,364 → 2,229` 行（-135）。hook 176 行。两块 effect 共用 `remoteLoaded` 门控与写回模式，收在同一 hook 里。

依赖走参数注入（`setDocuments` / `setActiveId` / `setSelectedNodeIds` / `documentsRef` / `activeDocumentRef` / `message`），纯函数 `normalizeCanvasNode` / `suggestCanvasNodePosition` / `NODE_TEMPLATES` 等在 hook 内直接 import。主文件顺手清掉 9 个不再引用的 import。

## 等价性
逐字规范化比对（去空白）：两个 effect 与迁出前 `IDENTICAL`（1,854 / 2,029 chars），依赖数组 `[remoteLoaded]` 未变。

## 顺带修：e2e 回归网健壮性
`scripts/canvas-e2e.mjs` 的 `run()` 把 bsk 的 stdout+stderr 直接拼接做 JSON.parse。bsk 0.6 会往 stderr 打 `A new bsk version is available` 升级横幅，混进输出后 JSON.parse 炸在 position 53。已过滤该横幅行（保留 `error:` 等真实诊断）。daemon 本环境仍需 `bsk daemon start --foreground` 常驻 + 客户端 `BSK_AUTO_START=0`。

## 验证
- 画布单测 10 文件 / 96 例通过。
- `tsc --noEmit` 通过；`npm run build` 通过。
- `npm run e2e:canvas` 10/10 通过（新建→运行→undo/redo→主体标记→删除收尾）。
- 逐字 diff：两个 effect 迁出前后 `IDENTICAL`。

## 当前基线
主文件 2,229 行；JSX 仍约 725 行未动。未收口的 effect 还有：平台连接加载、连接器选项加载、asset 列表加载、workflow trace 续跑、resize 监听、documents 保存。
