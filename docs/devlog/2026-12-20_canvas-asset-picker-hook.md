# 画布素材选择器 state + 加载逻辑收口（2026-12-20）

## 改动
- 新增 `frontend/src/components/canvas/useCanvasAssetPicker.ts`：把主文件 5 个 state
  （`assetPickerOpen`/`assetSearch`/`assetType`/`assetLoading`/`assets`）+ `loadAssetOptions`
  + 「打开选择器时加载」effect 原样迁出。
- 与前几个 hook 不同：这些 setter 和 loader 会被搜索框、类型切换、`mediaImportCtx` 直接调用，
  所以全部暴露出去；逻辑本身逐字等价。
- 主文件 `index.tsx`：2,177 → 2,161 行（-16，因为要解构回 setter/loader）；
  清掉 `listAssets`/`normalizeAssets` 两个不再用的 import。

## 验证
- 等价性：loader / effect / 5 个 state 与 HEAD 基线逐字比对，`ALL_IDENTICAL`。
- 画布单测 96 例通过；`tsc --noEmit` 通过；`npm run build` 通过。

## 未验证（环境前置条件缺失）
- 实页回归 `npm run e2e:canvas` 未跑成：Docker 重启后 bsk 连的浏览器实例登录态丢失
  （`/canvas` 在 `RequireAuth` 下，无后端 session cookie 跳 `/login`）。
  localStorage 里只有画布数据和主题，无可恢复 token；脚本无登录处理，需人工登录后补跑。
  与本次代码改动无关（纯等价搬迁）。
- 另注：bsk 提示新版本 0.6.0 → 0.7.0，`bsk open` 在旧 daemon 下报
  "needs an explicit current observation"，脚本已有 sync 逻辑可覆盖正常路径。

## 数据加载副作用收口进度
至此画布主文件的「拉远端数据」类逻辑全部收口完毕：
- `useCanvasRemoteOptions`（连接器/平台/连接态）
- `useCanvasDocumentSync`（远端文档加载 + 防抖保存）
- `useCanvasInboundQueues`（图谱导入 + 图片编辑回填）
- `useCanvasAssetPicker`（素材列表）
剩余 effect 均为本地状态同步/轮询/画布交互，不再有「挂载拉数据」逻辑。
