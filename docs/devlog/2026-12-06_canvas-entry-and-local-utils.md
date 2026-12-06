# 画布第四刀：补入口 + 三个零成本本地缺项

> 2026-12-06 · 承接 `2026-12-06_canvas-unimplemented-audit.md` 的建议 A（先补入口）与 B（纯前端缺项）。
> 用户一句「按照你推荐的做」，所以按审计推荐的顺序执行：先解决「本体已有但画布看不见」，再补纯前端缺项。

## 一、这轮到底做了什么

| 项 | 形态 | 为什么选它 |
| --- | --- | --- |
| 图片编辑器 tab 深链 | composer 编辑器按钮 → 下拉：打开完整编辑器 + 6 个直达 tab | 审计里 11 项「本体已有但不在画布」中有 6 项住在 `/image-editor` 的 tab 里，一个入口全解决；回程桥早就通了，改动只在「落到哪个 tab」 |
| 复制节点 | 浮条「复制一份」 | 审计里唯一纯前端的「完全没实现」，也是参考项目输出组的常规能力 |
| 灰度 / 棕褐 / 反色 / 模糊 | 调整弹窗 4→8 个滑杆 | 渲染管线已在，只差参数；顺手把和 `/image-editor` 的口径差补齐（那边 8 项、这边 4 项） |
| JPEG 质量 | 调整弹窗「输出格式 + 质量」 | 「压缩」是 33 项里唯一既常用又零成本的；后端 `_decode_canvas_image_data_url` 本来就认 jpeg |

**没做、也不打算照抄的**：`canvas-node-full-edit-dialog` 33 项目录——等于一次做 30 个假按钮，和「不放假按钮」红线冲突。

## 二、实现要点

- `bridge.ts`：`CanvasImageEditorLaunch` 增可选 `tool`。编辑器侧用模块级 `LAUNCHABLE_TOOL_KEYS` 白名单校验（消费启动参数的 effect 声明在 `TOOL_TABS` 之前，闭包引用组件内 const 有 TDZ 风险）。
- `pages/canvas/index.tsx`：`openImageEditorFromCanvasNode(node, tool?)`；`duplicateCanvasNode` 用 `structuredClone` 深拷贝 metadata、id 重生成、右下偏移 32px、**不复制连线**。
- `canvasImageEdit.ts`：`CanvasImageAdjustParams` 增 `grayscale/sepia/invert/blur/format/quality`；`buildCanvasFilter` 里新项为 0 时不拼进 filter 串（`blur(0px)` 会白走模糊管线）；`applyImageAdjust` 按 `format` 编码。
- `CanvasNodeAdjustDialog.tsx`：8 个滤镜滑杆；「输出格式 + 质量」放**左栏预览下方**（右栏被 8 个滑杆占满，放下面会被 `maxHeight:76vh` 截出可视区，实测用户看不到质量滑杆）。

## 三、踩到的坑

1. **`Dropdown > Tooltip > Button` 点不动**。antd 的点击被 Tooltip 吃掉，菜单永远弹不出来；而且修好嵌套后 Tooltip 和菜单会一左一右同时飘、文案重复。最终：`Dropdown` 直接包 `Button`，提示走原生 `title`。
2. **验收选择器撞图标**。`button:has(.anticon-highlight)` 先命中的是**浮条的「蒙版编辑」**（同一个 HighlightOutlined），表现为「点了没反应」，差点误判成功能坏了。必须 `.yl-nodecfg` 作用域锁 composer。
3. **JPEG 透明区变黑块**。canvas 编码 JPEG 没有 alpha，必须**先铺白底再设 `context.filter`**（filter 也会作用到 `fillRect`，顺序反了白底会被滤镜污染）。
4. **`metadata.size` 是生图尺寸，不是图片像素**（既有问题，非本轮引入）。`CanvasImageSizePicker` 挂载时会把值纠正成模型首个尺寸（1024x1024），裁剪/放大/调整写进去的真实像素会被覆盖。本轮实测：导出 JPEG 真实 320x240，节点元数据仍写 1024x1024。判断真实像素要看 `output` 指向的素材文件，别信 `size`。

## 四、验收

- 临时文档 `doc-verify-entry`（`_ui_compare/make_verify_doc.py` 可重建：1 张 320x240 渐变图 + 1 个文本节点），**不动用户共享画布**。
- `_ui_compare/verify_entry.py`：32/32 通过。覆盖：浮条有「复制一份」/ 调整弹窗 8 滤镜 + 输出格式 / 切 JPEG 出质量滑杆 / 确认后新节点素材 `content-type: image/jpeg` / 复制后 4 节点 1 连线且副本无连线 / 下拉 7 项文字齐全 / 点「加文字」跳 `/image-editor` 且落在「文字」tab（主画布 320x240 已载入）/ 有「返回画布」。
- `tsc --noEmit` 通过；控制台只剩 antd 旧警告（`bordered` 弃用、message 静态方法）。
- 清理：临时文档 DELETE、导出素材 DELETE（软删进回收站）。

## 五、下一步（未做）

1. `/motion` 带图入场（切帧合成 GIF）与 `/model-3d` deep-link（图生 3D 后端已接混元，只差入口）。
2. 真要新后端的四项：去背景 / 扩展画布 / 图层拆分 / OCR。
3. `metadata.size` 语义分家（生图尺寸 vs 实际像素），要改就和 `CanvasImageSizePicker` 一起改，别单点改。

## 六、补记：蒙版结果节点参考内容出现重复图（2026-12-06 用户报）

现象：蒙版生成后，结果节点「参考内容」显示三个 chip —— `图片节点 6` / `蒙版图` / `图片节点 6`。

原因（数据侧已核实，`canvas-1783422448389`）：`applyMaskEditToNode` **既建了两条连线，又把同一张原图写进 `metadata.imageReferences`**。
参考内容栏去重时两侧身份口径不同：显式参考有 `sourceNodeId`（key `canvas:<nodeId>`），连线推导出的上游输入只有 `assetId`/`url`
（key `asset:`/`url:`），而源图是 base64 图、`metadata.assetId` 为空 → 两边 key 永远对不上，多出一个 chip。
蒙版图那份因为两侧都带 assetId 才对得上，所以只多原图这一个。

修法（三处，缺一处都会复现）：
1. `imageReferences.ts` 新增 `canvasImageReferenceIdentities()`：同一张图有素材 ID / 来源节点 / 地址三种身份，**任一相同即同一张**。
2. `CanvasImageReferenceBar`：显式参考命中「连线已提供的身份集合」就不再单独出 chip —— chip 只由连线提供，`×` 删的是连线。
3. `normalizeCanvasDocument` 加 `pruneConnectedImageReferences()`：加载时把「来源节点已连线」的显式参考清掉，老画布打开即修好；
   否则 `×` 只删元数据、连线还在，看起来删不掉。
   顺带 `imageReferenceInputs` 也按「连线优先」跳过重复显式参考：两边 URL 写法不同时（本地 `/api/v1/assets/...` vs 供应商 `https://cos-...`）
   原本会把同一张图当两张发给模型。
4. 新建节点侧：蒙版 / 多角度不再写 `imageReferences`，图只走连线（连线顺序 = 参考图 1/2 顺序）。

验收：临时文档 `doc-verify-refs`（`_ui_compare/make_refs_doc.py`，故意让 imageUrl 与 output.url 不同）7/7 通过；
真实画布该节点 chip 从 3 → 2，`imageReferences` 清空；`×` 实测删掉连线（chip 2→1，连线 2→1）。`tsc --noEmit` 通过。

## 七、蒙版改图：「只涂了脸，手也变小麦色」（2026-12-06 用户报）

现象：蒙版只涂脸、提示词「肤色改成小麦色」，结果图连举在头后的**手**也变成同一个小麦色；构图、链条位置也与原图不同。

原因（三件叠加，数据已核实 `canvas-1783422448389`）：
1. **不是局部重绘**。蒙版走的是「原图 + 原图加蓝色标记」两张参考图 + 一句文字的普通生图，模型整图重画，标记区外没有任何约束。
2. **提示词把「肤色」当全局属性**。原句「这里肤色改成小麦色；其余部分与参考图 1 保持一致」，模型把所有裸露皮肤（脸 + 手）统一成小麦色。
3. **尺寸没跟原图**。原图 1024×1536（2:3），请求 `size = "1K"`，Agnes Image 2.1 Flash 的 `supported_sizes` 只有 `["1K","2K","3K","4K"]`，出图 1024×1024 方图 → 构图被迫重排。

修法（保证「标记区外一定不变」靠的是像素合成，不是祈祷模型听话）：
- `CanvasNodeMaskEditDialog` 多导出一份**纯蒙版**（只有涂抹区不透明），单独存素材、**不进参考图**；
- 结果节点 metadata 记 `maskComposite`（底图 / 纯蒙版 / 原图真实宽高）；
- `canvasImageEdit.ts` 新增 `compositeMaskedResult()`：原图打底 → 结果图按羽化蒙版抠出标记区叠上去。**羽化必须与原蒙版相交**（`destination-in`），否则 blur 会把影响溢出到标记区外十几像素，实测有 10,741 个「没涂的像素」被改动；
- 新增 `pickImageSizeForAspect()`：生成尺寸强制取与原图同比例的受支持尺寸；建节点时自动挑一个声明了该尺寸的后端（本例「百炼-Qwen-Image-Edit」1024x1536），找不到才退回旧模型并在 toast 里说明；
- 结果落地时先校验实际出图比例，一致才合成（合成图存素材），不一致跳过并提示「手部可能仍被改」，不硬贴错位图；
- 提示词收紧：明确「手和手臂、脖子、头发、衣服、首饰、背景、构图都不要改动，标记区外的肤色必须与原图完全一致」。

验收（不花钱）：
- 像素级：浏览器内直接 import 模块调 `compositeMaskedResult`，三张 1024×1536 图 → 输出 1024×1536；**标记区外 1,455,879 像素与原图逐字节相同（0 变化）**，标记区 53,121 像素来自结果图。
- 界面 14/14（临时文档 `doc-verify-mask`）：弹窗出现新提示；导出后 3 节点 2 连线；`maskComposite` 六项齐全且宽高 1024×1536；provider 自动为「百炼-Qwen-Image-Edit」、size 1024x1536；提示词为新文案；纯蒙版素材 200、RGBA、1024×1536、不透明占 1.49%（一笔）。
- 临时文档与 5 个测试素材已删；`tsc --noEmit` 通过。**真实生成（会花钱）未跑，模型同尺寸重绘的位置偏移仍需实测。**
