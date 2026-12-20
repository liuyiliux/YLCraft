# 2026-12-20 画布派生状态/交互 effect 收口（4 个 hook）

## 背景
「全做」：把主文件剩余成块的 state/useMemo/交互 effect 全部收口。这批都是边界清晰的派生逻辑，
依赖纯函数都可 import，不涉及跨状态写回。

## 改动（4 个新 hook，主文件 2,144 → 2,062 行，-82）
- `useCanvasCompactMode.ts`：canvasCompact state + resize 监听（< 1180 收窄检查器）。外部只读。
- `useCanvasCompareImages.ts`：对比查看的 compareImages / compareDefaults 两个 useMemo。
- `useCanvasShotStats.ts`：分镜组 shotGroups / activeShotGroup / shotStats 三个 useMemo + shotGroupId state。
  setter 暴露给 JSX 的组切换下拉。
- `useCanvasNodeVisibility.ts`：keepCanvasNodeVisible 函数 + 选中联动 effect（检查器展开时把选中节点滚入视野）。
  依赖 setDocuments / 两个 ref / nowIso 通过参数注入或直接 import。

主文件清理 4 个未使用 import：CanvasCompareImage、CanvasShotMeta、readCanvasShotMeta、setCanvasCompact 相关；
`isCanvasNodeLocked` / `canvasNodeImageUrl` / `nowIso` / `CanvasShotBadges` 仍在别处用，保留。

## 验证
- 等价性：8 段代码块与 HEAD 基线逐字比对，7 段 IDENTICAL；
  唯一差异是 `keepCanvasNodeVisible` 联动 effect 里 `selectedNode.id` → `selectedNodeId`（参数注入必然改名，
  调用点传 `selectedNode?.id`，触发依赖 `[canvasCompact, inspectorExpanded, selectedNode?.id]` 语义完全一致）。
- 画布单测 96 例、tsc、build 通过；实页回归 `npm run e2e:canvas` **10/10 通过**。

## 备注
- 本轮顺带补推 GitHub：VPN 打开后 `c6961fd4` 推送成功，两端同步。
- 至此画布副作用层收口基本完成：数据加载 / 保存 / 轮询 / 续跑 / 导入队列 / 派生状态 / 交互 effect 全部进 hook。
- 主文件 2,062 行：剩余约 725 行 JSX + 大量业务 handler（createDocument/deleteDocument/runNode 等）+ 少量内联 useMemo。
  继续拆的收益已明显递减，JSX 拆分是下一个量级的工作（需评估组件边界）。
