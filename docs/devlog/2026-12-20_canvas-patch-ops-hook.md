# 画布 patch 操作收口 — D3 目标达成（2026-12-20）

> 对应修复方案 `docs/research/YLCRAFT_FIX_PLAN_2026-12-11.md` 的 **D3**（拆 canvas/index.tsx，目标主文件 < 2,000 行）。
> 本轮把主文件从 2,062 → **1,973 行**，正式达成 D3 目标。

## 做了什么

新增 `components/canvas/useCanvasPatchOps.ts`，把 5 个高内聚的节点/连线/输入 patch 函数原样迁出：
- `patchNodeMetadata` / `patchConnection` / `removeNodeInput` / `patchConnectionMetadata` / `patchNodeTitle`

这 5 个函数共享同一组依赖（documentsRef / activeDocumentRef / activeId / activeDocument /
setDocuments / setHistoryPast / setHistoryFuture / patchActiveDocument），全部参数注入，函数体逐字不变。
它们被多个 ctx（nodeOps/workflow）与 JSX 直接引用，故全部暴露，主文件只留一次解构。

注意 `nodeLabel` 来自 `canvasParts.tsx`（不是 `canvasHelpers`），hook 里按真实来源 import。
主文件清理不再使用的 `CanvasResourceInput` import。

## 验证

- 5 个函数体逐字比对：全部 `IDENTICAL`（701/794/589/183/208 字符一致）。
- 画布单测 96 例 / tsc / build 全过。
- **实页回归 10/10 通过**（新建→运行→undo/redo→主体标记→收尾还原），登录态正常。

## D3 最终战绩

主文件 **10,837 → 1,973 行（-81.8%）**，跨多个批次：
- D3-1/2/3：样式常量 / 辅助组件 / 工具函数外迁（纯搬迁）
- D3-4：runNode 分派化 + 编辑/导入/工作流/版本/节点/素材 handler 抽离（8 个 Op 模块）
- 副作用收口：DocumentSync / RemoteOptions / AssetPicker / InboundQueues /
  AsyncGenerationPolling / WorkflowResume / MediaNodeWidths / CompactMode /
  CompareImages / ShotStats / NodeVisibility / PatchOps 共 12 个 hook

## 修复方案剩余

- **D2**（删 `include_legacy` 双轨）：`assets.py` 仍有 6 处，前置是旧表数据迁移，不能裸删——未做。
- **E**（数据模型/重写战略选项）：按方案"等真实痛点暴露再定"——不动。
- 至此 A/B/C/D1/D3/D4 全部完成，仅剩 D2（数据迁移）与 E（战略选项）。
