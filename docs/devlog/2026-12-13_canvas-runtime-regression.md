# 画布运行时回归网（2026-12-13）

> 补上「只有单测、没有真实交互覆盖」的缺口。脚本：`frontend/scripts/canvas-e2e.mjs`，命令：`npm run e2e:canvas`。

## 覆盖什么
1. **新建 → 运行 → 回填**：dock 新建文本节点，点节点运行，断言 `metadata.status=success` 且 `output.text` 非空。文本节点无 connector 时纯透传，不发网络、不花钱。
2. **撤销 → 重做**：点顶部 undo，断言状态不再是 success；点 redo，断言恢复 success。
3. **主体标记**：选中图片节点，断言参考栏出现「主体」，证明 `source` 分流在 UI 上仍成立。

## 怎么做的
- 用 bsk CLI 驱动已登录的 Chrome：`sync` 取 ctx/observation，`evaluate` 读 localStorage / 派发 DOM 事件，`click` 点顶部按钮，`snapshot` 找 undo/redo 的 ref。
- 选中节点必须 patch `Element.prototype.setPointerCapture`：合成 PointerEvent 没有真实 pointerId，原实现会在 `setPointerCapture` 抛 `NotFoundError`，导致选中逻辑中断。
- **不注入固定画布**：画布图片 base64 已接近 localStorage 5MB 配额，备份一份就 `QuotaExceededError`。改为临时新建节点、测完删除，节点数回到初始。
- `addNode` 不进 history，撤销删不掉新建节点，所以收尾用节点删除按钮而不是两次 undo。

## 实测
2026-12-13 实跑 **10/10 通过**：初始 8 节点 → 新建 9 → 运行 success → undo 回 running → redo 回 success → 主体标记存在 → 删除回 8。

## 前提与限制
- 需要：前端 3000 在跑、bsk daemon 已启动、浏览器已登录、当前画布至少一个图片节点。
- 依赖外部 bsk，不进 CI；定位是本地实页冒烟，不是替代单测。
- 运行会在画布历史里留一条删除记录（节点数据本身已恢复）。

## 为什么先补它而不是继续拆 D3
D3 剩余是 state/useEffect 和 724 行 JSX，耦合散、拆分收益递减；而画布是花钱链路，连线/参考图传反会导致错误生成。先用这张网兜住真实交互，再回头拆更安全。
