# 2026-12-20 画布自动保存 effect 收口

## 背景
主文件 `pages/canvas/index.tsx` 第 616-618 行还有一个 `useEffect(() => saveDocuments(documents), [documents])`，
写的是 localStorage（本地保命）；`useCanvasDocumentSync` 里已有后端同步 effect（防抖 650ms）。
两条保存路径并存，但本地保存 effect 还留在页面里，职责分散。

## 改动
- `useCanvasDocumentSync.ts`：新增一个 effect 原样迁入 `saveDocuments(documents)`，并补 `saveDocuments`
  import；顶部注释更新为「本地写入 + 后端同步」两段职责。
- `index.tsx`：删掉该 effect 与 `saveDocuments` import。主文件 2,161 → 2,155 行（-6）。

## 验证
- 等价性：迁出的 effect 与 HEAD 基线逐字比对 IDENTICAL。
- 画布单测 96 例通过、`tsc --noEmit` 通过、`npm run build` 通过。
- 实页回归跳过：bsk 浏览器停在 `/login`（Docker 重启后 cookie 失效），`/canvas` 受 `RequireAuth`
  拦截且 localStorage 无可恢复 token。属测试前置条件缺失，非代码问题；登录后补跑
  `npm run e2e:canvas` 即可。

## 备注
- 本次顺带补推 GitHub：上一次 `32d921ad` 因网络 502 未推送，本次已成功，两端同步。
- 两个 hook 之间无循环依赖：`useCanvasDocumentSync` 只调用 `canvasHelpers.saveDocuments`（纯函数）。
