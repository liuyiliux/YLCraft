# 2026-12-20 工作流续跑 effect 收口

## 背景
主文件 `pages/canvas/index.tsx` 的「扫描 workflowTrace → 补偿续跑」effect（原 623-640 行）
还留在页面里。它与 `useCanvasAsyncGenerationPolling` 都涉及工作流恢复，但触发源不同：
- 轮询 hook：5 秒 interval 驱动，查异步任务终态后主动续跑；
- 续跑 effect：当前文档 id/updatedAt 变化驱动，扫描 waiting trace 做补偿（轮询错过/刷新后）。

触发源不同，合并会把两种机制耦合进一个 hook、破坏轮询 hook 的单一职责，故**独立成 hook**。

## 改动
- 新增 `components/canvas/useCanvasWorkflowResume.ts`：effect 主体逐字迁出，四个依赖通过参数注入
  （activeDocumentRef / resumeWorkflowRef / activeDocumentId / activeDocumentUpdatedAt）。
- 主文件：加 import，删原 effect，换成一次 hook 调用。2,155 → **2,144 行**（-11）。
- `WorkflowTrace` 类型在 JSX（WorkflowTracePanel）仍用，主文件 import 保留。

## 验证
- 等价性：effect 主体与 HEAD 基线逐字比对 IDENTICAL；依赖数组映射 activeDocument?.id/updatedAt →
  同名入参（调用点原样传入）。
- 画布单测 96 例、tsc、build 通过；实页回归 `npm run e2e:canvas` **10/10 通过**（登录态已恢复）。

## 备注
- 至此主文件里的工作流相关 effect（轮询 + 续跑）都已收口为 hook。
- 主文件剩余：约 725 行 JSX + resize 监听 + 少量本地 useMemo/交互，副作用层基本干净。
