# Tasks

> **进度总览（2026-12-05 收口）**：Phase 0 / Phase 1 **完成**（10 批 16 commit，全本地未推）；
> 期间设计定版两件大事：**「只留一个图片节点」**（image_model/image_batch 退役，生成内联）
> 与 **Agent 双运行时**（内置 + 外置 Codex 桥，spec 已写、代码未动）。
> 2026-11-27 起又收口两件：**文本/文本生成合并为单一 `text` 节点**（prompt/llm 退役，
> 正文只有 `content`），**视频/音频节点接入**（视频已接真实生成与图生首帧，音频仅播放/引用）。
> 2026-11-29 修掉图生视频 keyframe 传 `aspect_ratio` 的 400、轮询 429 误判永久失败、轮询写状态触发整份画布保存刷屏。
> 2026-12-05 曾按 8901 原型换皮，**同日整批回退**——画布形态口径以参考项目 `canvas-oss` 为准，
> 只保留期间修掉的三处真 bug（clamp 缩放换算 / dock 实测安全区 / 标题不重复）。
> 待办集中在：编辑弹窗族剩余 AI 项（去背景 / 扩展画布 / 图层拆分 / OCR / 图生 3D，均需新后端）、
> starter 模板迁移、音频生成（需先补 TTS backend）。详见 `docs/devlog/2026-11-25_canvas-skin-handoff.md`。
> 2026-12-06 补完「本体已有但画布看不见」那一类入口（图片编辑器 6 个 tab 深链）+ 3 个纯前端缺项
> （复制节点 / 灰度棕褐反色模糊 4 滤镜 / JPEG 质量），审计矩阵见 `docs/devlog/2026-12-06_canvas-unimplemented-audit.md`。
>
> 判据：**画面验收**（3000 实页 + 无头 Chrome 截图核对可见控件/文字），grep 到代码不算完成。
> 每阶段独立 commit，index.tsx 只做挂载接线。

## Phase 0: 基线 ✅

- [x] 1. 截图基线：皮肤第一批直接落地（commit 8830397e），基线以无头 Chrome 实测记录替代（背景 #181715 / 卡 #292524 / 24px 圆角 / 零报错）。
- [x] 2. 视觉 tokens 落点：`components/canvas/canvas-skin.css`（yl- 前缀卡壳/皮肤）+ `canvas-theme.ts`（三主题令牌，inline 注入 CSS 变量）；antd ConfigProvider 边界未动（后续按需）。

## Phase 1: canvas-node-card 视觉层 ✅（3/8/9/10 遗留）

- [ ] 3. 类型对齐：Video/Audio/Group 节点类型与插件开放类型——**未做**；本体节点类型体系与参考不同（image_model 已退役），此项降级为「按需补」。
- [x] 4. 节点卡视觉组件：**24px 大圆角 + 2px 边**（参考口径，原 12px 作废）+ 选中青细环 + 三主题；「内容即卡片」（端口边缘化、表格进面板、文本直出、悬浮标题）；全部节点类型翻译完成。
  - 批次：8830397e（壳+背景）→ 98fce0ce（内容即卡片）→ 01ab7943（生图 composer+counter-scale）→ b51663b8（媒体选择卡）→ ef3f8a7d（🔴 占位层 no-drag 吃点击 bug）→ 1b1fc69d（图片面板 composer）→ 30378f98（图片节点统一生成）→ 5b572b42（逐项对齐）→ 823639e5（纯图直出）→ b0b4cb96（生成中动画+张数下拉，真实生图链路实测打通）。
- [x] 5. 选中态：青色细环 + 淡 halo；多选框选样式同步。
- [x] 6. 连线降噪（2591a521）：基线 rgba(245,245,244,.10)/1.2px、选中相关青 1.6px、箭头 marker 移除、拖拽线降噪；端口边缘点（第二批）。
  - 连线可选中 / 删除（2026-12-06）：14px 屏幕宽透明命中层（`data-canvas-edge-id`）+ 选中青 2.2px + 外发光；Delete / 右键 / dock 删除钮 / 中点 × 浮层四路都能删，删除走 `commitActiveDocument`（可 Ctrl+Z）。
  - 坑：× 按钮原来画在连线 SVG 里，会被后渲染的节点卡片（DOM 层）盖住，41% 缩放下完全看不见 → 改成 HTML 浮层（固定 22px、z-index 20、跟随中点标签屏幕坐标）。
  - 验收：点中连线 → 高亮 + × 可见 + dock 删除钮可用；Delete 后连线 2→1、撤销回 2；服务端净零。
- [x] 7. 节点工具条（2026-11-26 截图定版）：浅色浮动工具条、深色图标；图片节点已接通参数 / 删除 / 存素材 / 下载 / 上传 / Prompt 参考 / 图片编辑器 / 图片处理 / 查看大图 / 关闭。存素材、下载、上传、编辑与处理均走现有链路；未实现的蒙版 / 切分 / 多角度等不放假按钮。
  - 设计定版（30378f98）：**只留一个图片节点**——runNode 就地生成（有 prompt → generateImageApi，结果写回本节点），菜单/dock 移除生图/逐图生图入口（存量节点兼容运行，starter 模板待迁）。
  - 参考与模型（2026-11-26）：「参考内容 +」改为素材库 / 当前画布选择器，引用保存到 `imageReferences`；模型选择改为真实模型名透明胶囊，按参考能力过滤；生成合并原图、已选参考与连线输入并传素材 ID / 来源节点 ID。无头 Chrome 实测两类引用、模型切换与 3 张参考图请求载荷，零页面异常。
  - 第十七批（2026-11-26）：图片处理节点画风对齐图片节点——卡内旧 IN/OUT + PREVIEW/CONFIG 表格全清，改纯图直出 + 下方 composer（操作/格式/尺寸或亮度对比/存素材/高级/青色圆钮）；工具条共用存素材与查看大图。存素材失败修复：生图结果是内部相对地址（`/api/v1/assets/download?path=...`），同源直取不进外部图片代理（实测直取 200 image/png、代理 400）。
- [ ] 8. 角标：尺寸/时长比例字体、无 max-width——**未做**（本体当前无此类角标，随编辑弹窗族/镜头卡一起做）。
- [ ] 9. 编辑弹窗族：蒙版编辑 / 切分 / 多角度 / 裁剪 / 放大 / 本地调整（蓝本 canvas-oss dialogs，形态以原型定版为准），接现有生图/图片编辑 API——**进行中（第一刀裁剪+蒙版、第二刀切分/放大/多角度、第三刀本地调整，2026-12-05）**。
  - 2026-12-05 第一刀落地（用户定：裁剪新建节点+连线 / 蒙版生成走参考图路线 / 入口放图片节点悬浮工具条）：
    · 新增 `components/canvas/useImageEditorViewport.ts`（移植参考项目缩放平移视口，去 tailwind）、`canvasImageEdit.ts`（readImageMeta / cropImageDataUrl / 弹窗 Delete 键守卫）、`CanvasNodeCropDialog.tsx`、`CanvasNodeMaskEditDialog.tsx`。
    · 裁剪：8 把手 + 比例预设（自由/固定/原图/1:1/4:3/16:9/9:16）+ 缩放平移；确认后裁出的图存素材库，在源节点右侧 96px 新建图片节点并连线，原图不动。
    · 蒙版：画笔/橡皮、撤销重做（Ctrl+Z / Ctrl+Shift+Z）、笔刷滑块 + Alt 拖动调大小、提示词；确认后建「蒙版图」节点（源节点下方）+「结果」节点（源节点右侧）两条连线，结果节点 prompt = 「把参考图 2 里蓝色标记的区域改成：X；其余与参考图 1 保持一致」，imageReferences = 原图 + 蒙版图；点「生成」跑图片节点 runNode（参考图路线，**未实测**，会调模型花钱）。
    · 坑：画布删除是 `InfiniteCanvasSurface` 挂在 window 冒泡阶段的 keydown，弹窗开着按 Delete 会删掉还选中的源节点 → 弹窗内加 capture 阶段守卫（只拦非输入框焦点，不影响退格）。
    · 验收（3000 真容器 + 无头 Chrome）：工具条出现「裁剪」「蒙版编辑」；两个弹窗控件齐全（截图核对）；裁剪确认 10→11 节点且新节点有图；蒙版导出 11→13 节点、结果节点参考内容含原图+蒙版图；测试节点与两张测试素材已删。**蒙版「生成」按钮未跑（要花钱）**。
  - 2026-12-06 蒙版改图修复（用户报「只涂了脸，手部颜色也改了」）——参考图路线是整图重绘，标记区外没有任何像素约束：
    · 蒙版弹窗新增**纯蒙版**导出（只有涂抹区不透明），单独存素材，**不进参考图**，只用于生成后贴回；
    · 结果节点记 `maskComposite`（baseUrl/baseAssetId/maskUrl/maskAssetId/width/height，宽度高度取原图真实像素）；
    · `canvasImageEdit.ts` 增 `compositeMaskedResult()`（原图打底 + 结果图按羽化蒙版抠出标记区，羽化与原蒙版相交、不外溢）与 `pickImageSizeForAspect()`；
    · 生成时尺寸强制跟原图比例（`maskSize` 优先于 `meta.size`）；建节点时自动选一个声明了同比例尺寸的后端（本例「百炼-Qwen-Image-Edit」1024x1536），找不到才退回并提示；
    · 结果落地：比例一致才合成 → 合成图存素材替换 `imageUrl`，`maskCompositeApplied: true`；比例不一致跳过并明确提示「手部可能仍被改」；
    · 提示词改为「只改蓝色标记区域…手和手臂、脖子、头发、衣服、首饰、背景、构图都不要改动，标记区外的肤色必须与原图完全一致」（原措辞「肤色」被模型当成全身属性，手一起被涂）。
    · 验收：像素级（浏览器内直接调 `compositeMaskedResult`，1024x1536 三图）标记区外 **1,455,879 像素全部与原图逐字节相同、0 变化**，标记区 53,121 像素来自结果图；界面 14/14（临时文档 `doc-verify-mask`）：纯蒙版 RGBA 1024x1536、opaque 1.49%、maskComposite 齐全、provider/size 自动选到 1024x1536。临时文档与 5 个测试素材已删。**真实生成（会花钱）未跑**。
  - 2026-12-05 第二刀落地（用户定：三个一起做 / 多角度**只建节点不自动跑** / 切分上限 6×6=36 / 入口直接加按钮）：
    · 新增 `CanvasNodeSplitDialog.tsx`（行列数 + 可拖横纵分割线 + 加线/删线/撤销重做 + 缩放平移，单边上限 6）、`CanvasNodeUpscaleDialog.tsx`（1K/2K/4K 长边 + 高清插值/双线性/最近邻，纯前端插值，**不是 AI 超分**）、`CanvasNodeAngleDialog.tsx`（左右/俯仰/镜头距离三滑块 + 广角 + CSS 透视预览）；`canvasImageEdit.ts` 增 `splitImageDataUrl` / `upscaleImageDataUrl` / `resolveUpscaleSize` / `buildAngleLabel` / `buildAnglePrompt`。
    · 落点：切分 → 每片存素材库，源节点右侧按网格建 N 个图片子节点 + N 条连线（顺序上传带进度）；放大 → 右侧新建图片节点 + 连线；多角度 → 只建「结果」节点（原图进 imageReferences、角度提示词写进 prompt），**不自动调模型**，用户点运行才生成。
    · 坑：切分弹窗**不能**用 `useDialogKeyGuard`（那个守卫把 Delete 拦死，而切分要用 Delete 删线）→ 它自己在 capture 阶段拦 Delete/Backspace/撤销重做，顺带挡住画布删节点。
    · 验收（3000 真容器 + 无头 Chrome）：工具条 10→13 钮；三弹窗控件与文字截图逐项核对；切分 2×2 后 10→14 节点、四片真实像素均 512x768（源图 1024x1536）；放大 14→15 节点、输出 1365x2048；多角度 15→16 节点且**期间生成请求数 = 0**；`tsc --noEmit` 通过。
  - 2026-11-26 已完成其中「AI 拆成分镜」（f8f59793）：文本节点浮条「AI 拆镜」→ chatApi 出 JSON → 预览可逐条改 → 确认建 N 个文本节点+连线（parseAiShots 容忍 markdown 包裹）。无头 Chrome 打桩 2 镜全链路通。
  - 2026-12-05 第三刀落地（用户定：做本地调整弹窗 / AI 项**不出现在界面**）：
    · 参考项目的 `canvas-node-full-edit-dialog.tsx` 是 33 项能力目录、点了只弹 toast（它自己注释写着「原型阶段不真调模型，只演示入口」）——照抄等于一次做三十个假按钮，**没抄**。
    · 新增 `CanvasNodeAdjustDialog.tsx`（旋转 90° 左右 / 左右上下翻转 / 亮度·对比度·饱和度·色相四滑块 / 宽高输入 + 锁比例 + 三种重采样），`canvasImageEdit.ts` 增 `CanvasImageAdjustParams` / `buildCanvasFilter` / `renderAdjustedCanvas` / `applyImageAdjust` / `isAdjustNoop` / `readImageElement`（`readImageMeta` 改为复用它）。
    · **预览与落地共用 `renderAdjustedCanvas`**（预览传 maxEdge=720 等比降采样），所以看到的就是导出结果；滤镜串 `brightness/contrast/saturate/hue-rotate` 同时是 CSS filter 语法，天然一致。
    · 落点：结果存素材库 → 右侧新建图片节点 + 连线，原图不动（与裁剪/放大同口径）。无操作时确认按钮禁用并提示「还没有任何调整」。
    · 坑：`context.filter` 在 drawImage 时生效，所以必须先做旋转/翻转（不缩放）再套滤镜重采样，否则滤镜和旋转互相污染；旋转 90/270 要同步交换尺寸框宽高，否则锁比例算错。
    · 验收（3000 真容器 + 无头 Chrome）：工具条 13→14 钮；弹窗 15 个关键词全命中、初始确认禁用；源图 880x1173 → 右转 90° 后输出 1173x880 → 改宽 800 + 亮度 +30 → 新节点真实像素 **800x600**；节点 10→11，删完回 10；`tsc --noEmit` 通过，控制台只有登录前 401 与 antd 旧警告。
    · 验收脚本 `_ui_compare/verify_adjust.py`；清理脚本加宽到裁剪/蒙版/调整/放大/切片标题，测试素材已删。
  - 2026-12-06 第四刀：入口补全 + 三个零成本本地缺项（用户「按你推荐的做」；推荐顺序 = 先补入口，因为「本体已有但画布看不见」是审计里唯一的高严重度问题）：
    · **图片编辑器 tab 深链**：`CanvasImageEditorLaunch` 增可选 `tool`；`/image-editor` 消费时按 `LAUNCHABLE_TOOL_KEYS` 白名单 `setActiveTool(tool)`。画布 composer 的编辑器按钮改 Dropdown：「打开完整编辑器」+ 分组「直达本地工具（不调模型、不花钱）」6 项（加文字 / 视觉水印 / 画图涂鸦 / 字符画 / Base64 / 压缩改尺寸）。回程照旧走 `enqueueCanvasImageEditorResult` → 画布建结果节点，round-trip 完整。
    · **复制节点**：浮条加「复制一份」（`duplicateCanvasNode`），深拷贝 metadata、id 重生成、右下偏移 32px、**不复制连线**（复制一张图是为了再改一版，连到哪儿由用户决定）。只对有图的图片节点显示。
    · **滤镜补齐**：`CanvasImageAdjustParams` 增 `grayscale / sepia / invert / blur`（4 项，与 `/image-editor` 同口径），`buildCanvasFilter` 新增的项为 0 时不写进 filter 串（`blur(0px)` 会白走一遍模糊管线）。
    · **JPEG 压缩质量**：参数增 `format: 'png'|'jpeg'` + `quality`，`applyImageAdjust` 按格式编码；**JPEG 先铺白底再画**（透明区编码成 JPEG 会变黑块）。弹窗左栏（预览下方空白）放「输出格式 + 质量滑杆」——放右栏会被 8 个滤镜滑杆顶出弹窗可视区（实测被 `maxHeight:76vh` 截掉，用户看不到质量）。
    · 后端零改动：`_decode_canvas_image_data_url` 本来就认 `image/jpeg` 并落 `.jpg`。
    · 坑一：`Dropdown > Tooltip > Button` 顺序下点击被 Tooltip 吃掉、菜单弹不出来（改 `Dropdown` 直接包 Button，提示走原生 `title`，否则 Tooltip 和菜单一左一右同时飘、文案还重复）。
    · 坑二：验收选择器 `button:has(.anticon-highlight)` 会先命中**浮条的「蒙版编辑」**（同一个图标），以为下拉坏了；必须用 `.yl-nodecfg` 作用域锁 composer。
    · 已知既有错位（非本轮引入）：`metadata.size` 是**生图尺寸**不是图片实际像素——`CanvasImageSizePicker` 挂载时会把不合法的值纠正成模型首个尺寸（1024x1024）。裁剪/放大/调整写进去的真实像素会被它覆盖；实际导出像素看 `output` 里素材文件（本轮实测 JPEG 真实 320x240，元数据仍写 1024x1024）。
    · 验收（3000 真容器 + 无头 Chrome，临时文档 `doc-verify-entry`，非共享画布）：32/32 通过——浮条有「复制一份」、调整弹窗 8 滤镜 + 输出格式、切 JPEG 出质量滑杆、确认后新节点素材 content-type=image/jpeg、复制后 4/1 且副本无连线、下拉 7 项文字齐全、点「加文字」跳 `/image-editor` 且落在「文字」tab（主画布 320x240 已载入）、有「返回画布」。`tsc --noEmit` 通过，控制台只剩 antd 旧警告。测试文档与素材已删（素材走软删进回收站）。
    · 验收脚本 `_ui_compare/verify_entry.py` + `make_verify_doc.py` / `reset_verify_doc.py`（临时文档可复现重建）。
- [x] 10. 对比查看：dock「对比」→ 弹窗内两个下拉挑 A / B → 叠加分割（拖分割线看差异）/ 并排两形态（2026-12-06）。
  - 形态：`CanvasImageCompareDialog.tsx`，A / B 下拉 + 叠加分割 / 并排分段控件；分割线用 clip-path 切叠图，纯 `<img>` 不做像素运算（外部 CDN 缺 CORS 也能看）。
  - **为什么在弹窗里挑图**：画布只支持单选（没有 Shift 框选），原设计「选中两个节点才能对比」等于功能默认不可用；改为打开时默认 A = 当前选中的图、B = 它的上游图，画布上有 ≥2 张图 dock 按钮才可用。
  - 坑：并排卡片里 `height:100%` 的 `<img>` 在 auto 行高的 grid 里会退化成 auto（实测 450 容器里图 623 高、被 `overflow:hidden` 切掉）→ 改绝对定位 `inset:0` 铺满 + `object-fit:contain`。
  - 验收：dock 按钮可用、弹窗 2 个下拉、拖分割线 `inset(0 0 0 50%)` → `25%`、并排 2 图且每张 467×450 完整显示；`tsc` 通过，零新报错。
- [x] 11. 键盘交互：Delete/Backspace 删除选中（本体已有，input/textarea 聚焦时跳过）；补双击空白创建菜单 + 工具条删除钮（e45206f7）。
- [x] 12. 画面验收 Phase 1：每批无头 Chrome 实测（tsc + 截图断言 + 零报错），十批全过；用户逐批对照参考截图验收。
  - ~~原型样式对齐第一批（2026-12-05，用户选 A「只换皮」）~~ **已整批回退（2026-12-05 用户纠正）**：画布形态口径是抄参考项目 `canvas-oss`，不是我们的 8901 原型。12px 深灰卡 / 卡内标题 / 卡内元数据角标 / 深色玻璃工具条 / 400px composer / 「对 XX 说」头 / 14px dock 全部撤销，恢复 24px 圆角 + 2px 边 + 卡外悬浮标题 + 浅色工具条 + 600px composer + 8px dock（连线基线 `.10`、端口 12px）。
  - 回退方式：`canvas-skin.css` / `canvas-theme.ts` / `InfiniteCanvasSurface.tsx` 逐条反向还原；`index.tsx` 用会话文件备份 `b2a618bb2d8df62a@v21`（改动前基线）重建，再把三处真 bug 修复重新套回。**保留的修复**：① clamp 平移量按画布缩放换算（读基准 ×k、写入 ÷k，缩放 ≠100% 不再出屏）；② 底部安全区按 `[data-canvas-dock]` 实测、空间不足先收面板 `max-height` 而不是上推压卡片；③ 标题与类型名相同时不重复显示。
  - 回退验收（2026-12-05，真容器 3000 + 后端）：卡 24px / 2px 边 / `#292524`、标题悬浮在卡上方 31px（opacity .85）、端口 12px、工具条浅色 `#f5f5f4` 18px 圆角距卡 14px、composer 600px 16px 圆角、dock 8px 圆角、角标 0 / composer 头 0 / 分行 0、与卡片和 dock 重叠均为 0、0 页面报错（仅登录前匿名 `/auth/me` 401）。`tsc --noEmit` 通过。
  - 布局微调（2026-11-26）：单选图片节点时，工具条 + 图片卡 + Composer 作为整体在画布视口居中，缩放比例不变；卡片与 Composer 间隔 16px，Composer 输入区透明融入面板；拖拽节点不触发自动回中。有图/空节点均经 1440×900 无头 Chrome 断言与截图验收。
  - 控件修正（2026-11-26）：浅色工具条、素材库 / 当前画布参考选择、真实模型胶囊均经 1440×900 无头 Chrome 验收；拦截生图请求验证原图 + 素材 + 画布图片共 3 张参考及素材 ID / 来源节点 ID，模型切换写入 metadata，页面零异常。
  - 胶囊/图标对齐（2026-11-26）：参考项目 h-12/rounded-18/按钮 36px → 本体胶囊 48px（实测含边框 50）、圆角 18、按钮 36；信息图标内联 SVG 复刻 lucide Info（线框圆+无衬线 i）。
  - 总进度补充（2026-11-26）：图片节点按原图比例自适应（object-fit contain，显示宽度不改持久化数据）、选中节点 z-index 置顶、上下按钮去重（commit 0cd3f1ad）。
  - 参考选择器收口（2026-11-26）：移除顶部说明条；核实 smoke_vis 的 Asset Hub 只有 1 张 READY 图片，接口总数也为 1，素材库少项不是筛选丢数据。画布图片仍从「当前画布」页签引用；浏览器截图确认说明条消失、两个来源标签保留。
  - 节点样式巡检 + 三节点合并（2026-11-27）：
    · 10 类节点几何巡检（未选中/选中两态）：`cardOffset` 全 0、无横向纵向溢出、圆角/端口/工具条按钮一致；查出两处缺陷并修掉。
    · **配置面板视口 clamp**：`--yl-panel-shift-x/y` + `useLayoutEffect` 量 `getBoundingClientRect`，测量基准取「rect 减已有 shift」（否则平移后重算会把面板推回去来回抖）。实测文本便签 `left -74 → 8`、媒体选择 `(-91,930) → (8,742)`，其余节点位置不变。
    · **生图/逐图空态**：`GenerationResultRail` 无结果显示时卡片是全黑大框；改为复用 `yl-img-empty`（图标 + 等待生成 + 一行说明），外层 `gridTemplateRows: auto 1fr` 让占位撑满居中。
    · **Prompt 节点合并进「文本生成」**（对照参考项目「文本 + 生成配置」两节点模型后定案）：节点库 `输入` 组只剩 文本/图片，`生成与处理` 组为 文本生成/图片处理；`llm` 模板改 292×176、`prompt` 入（multiple）/ `response` 出，`canvasNodeMinimumSize('llm')` 同步；新增 `migrateLegacyPromptNodes`，在 localStorage 与后端响应两条加载路径迁移节点类型 + 连线端口（入 context→prompt、出 prompt→response），老的 prompt 节点数据不再需要用户手动改。实测老文档：节点 292×176、类型标「文本生成」、端口 `prompt/response`、两条连线均 `1 LINKED`、卡内出现模型下拉 + 运行，零页面报错。
  - 单一文本节点 + Delete 回归 + 尺寸跟模型（2026-11-27 第二轮，用户实测反馈）：
    · **文本 / 文本生成收口成一个「文本」节点**：节点库只剩 `输入：文本/图片`、`生成与处理：图片处理`、`检索与筛选：平台搜索/媒体选择`；老 `prompt`/`llm` 由 `migrateLegacyTextNodes` 统一迁成 `text`（prompt→content、端口按 text 模板重建 context/text、连线端口同步改名）。选中面板对齐图片节点 composer：参考内容（图片可反推）+ 正文 + 文本模型 + 运行 + 高级，移除「生图」入口（生图归图片节点）。运行时 `promptTargetPort('text') = context`，上游文本会拼进正文；实测 chat 请求 = `把它改写成电影分镜。\n\n[脚本]\n第一段：夜色下的长街。`，反推按钮对「参考内容」里显式加的图也生效。
    · **Delete 键盘回归**：卡片 pointerdown 为拖拽 preventDefault，焦点留在 textarea / Select 搜索框，keydown 守卫把 Delete 吞掉（点卡片删除按钮却正常）。修法：卡片/空白/端口/缩放 pointerdown 显式 `blurEditableFocus()`，且 `.ant-select` 内的搜索 input 不再算「正在输入」。实测 TEXTAREA → 点卡片 → activeElement=BODY → Delete 只删 1 个节点。
    · **生图尺寸跟模型**：图片节点与生图 composer 的尺寸下拉改用 `utils/size.ts` 的 `buildImageSizeOptions`（与 `image-gen` 工作台同口径：`supported_sizes` + `supported_aspect_ratios` + 兜底），`imageBackendMetadataPatch` 按 `default_size` / 首个尺寸写入。实测旧节点 size=1024x1536 在只支持 1024x1024 的模型下自动纠正；切到支持 1536x1024 的模型后尺寸立即跟随，选项只剩该模型声明值。
    · **生成圆钮掉行（2026-11-28 用户截图）**：图片节点 composer 底部控制行有 4 个图标按钮 + 模型 + 尺寸 + 张数 + 圆钮，600px 面板放不下（实测控件总宽超 574px 可用宽），`flexWrap:wrap` 把生成圆钮挤到第二行。修法：模型 picker 188→168px（`canvas-skin.css`）、尺寸 picker 150→128px、gap 8→6、去掉占位 span 改圆钮 `marginLeft:auto`。实测有图节点 4 按钮场景：圆钮 x=540/y=0 同行、行高 34px 单行、截图无重叠裁切，tsc 通过。
    · **文本节点 `prompt` 字段彻底退役**：`content` 是唯一正文。`nodeOutputValue` 对文本类型改走 `canvasNodeBasePrompt`（否则旧 prompt 会盖掉用户刚改的正文，下游拿到旧文案）；`applyPromptReferenceToTargetNode` 对文本节点改写 `content`（此前「Prompt库」把内容写进 `prompt`，按钮有反馈、画布无变化）；`migrateLegacyTextNodes` 顺带清理所有文本节点残留的 `prompt`（正文非空以正文为准，正文为空/仍是模板占位句才搬 prompt）。实测：content=「新正文」+ prompt=「旧提示词」→ 卡片与下游 chat 都只出现新正文；空正文 + prompt → prompt 搬成正文。
  - 反推 400 修复 + 去掉文本节点 Prompt 库（2026-11-27 第三轮，用户实测反馈）：
    · **反推报 400 的根因不是模型不认识图，而是把本机地址直接发给了远端模型**：`imageReferences` 里存的是 `/api/v1/assets/download?path=...`（素材库/画布图都是这种相对地址），远端供应商取不到就整单回 `400 Bad Request`。同一模型实测对照：传 `data:image/jpeg;base64` 成功，传相对地址必 400。修法：新增 `readImageUrlAsDataUrl()`，发请求前先在本机 `fetch` → 压到 1600px JPEG → data URL；公网绝对地址读不到（CORS）时退回原地址，本机地址读不到则给明确提示。
    · **选模型**：反推原只按 `capabilities.includes('vision')` 选，而 `capabilities` 普遍为空，实际一路回退到默认模型（用户选了视觉模型也用不上）。改为：节点自己选的模型支持视觉就用它 → 否则默认模型支持视觉 → 否则任一支持视觉的；判据用后端的 `support_vision_input`。实测：节点选 vision-model 走 vision-model；节点选 text-only 时回退到 vision-model，不再撞 400。
    · **文案**：供应商只回一句 httpx 400，补成「模型 X 不接受图片输入，请换一个支持视觉的模型」。
    · **去掉文本节点「Prompt库」按钮**（用户截图指定）：文本节点只留 反推提示词 / 模型 / 运行 / 高级；图片节点上的 Prompt 库入口保留。
    · **后端日志不再存 base64**：反推会把整图塞进 messages，`/llm/chat` 对同一份 messages 写三处（事件 retry_payload、生成日志 prompt 与 request_json），一次调用 4MB+（历史两条失败记录各 246KB）。新增 `_messages_without_inline_images()`，只把 `image_url.url` 的 data URL 换成 `[data-url trimmed, N chars]`，文本不动；实测函数不改原对象，重启后端后生效。
  - 运行看图问答（2026-11-27 第四轮，用户截图「问图片内容模型答没图」）：
    · **两条链路的分界**：反推按钮走 `/images/reverse-prompt`（图必带，输出生图提示词，模式下拉只影响它）；运行走 `/llm/chat`（普通对话），原来只发文字 → 模型答「没有图片」。修法：runNode 文本分支收集 context 口连线图 + 参考栏显式引用（上限 4 张），模型 `support_vision_input` 时经重引入的 `readImageUrlAsDataUrl`（fetch → 压 1600px JPEG → data URL，公网 CORS 失败退回原地址）转成 `content = [text, image_url...]` 数组随消息发送；节点模型不看图自动回退视觉模型（info 提示），无视觉模型或读图失败降级纯文本、不拦运行。旧 `llm` 死分支并入 text 分支。实测：有图+视觉模型 → content 数组含 data URL；无图 → 纯字符串；有图+纯文本模型 → 自动切 vision-model；运行不误触 reverse-prompt，零页面报错，tsc 通过。
  - 运行模式开关（2026-11-27 第五轮，用户要「不反推」和画风模式并列）：
    · 文本节点下拉改为 `不反推（默认）/ 复现整图 / 借画风 / 借构图`，点选只记偏好（localStorage）不执行；运行按钮按模式分流——非 none 走 `/images/reverse-prompt`（skill 反推写回正文），none 走 `/llm/chat` 普通问答（带图）。`TextRunMode = ImageReversePromptMode | 'none'`，runNode 加第二参数，删 onReversePrompt prop。实测：默认运行只调 chat；点选不触发请求；借画风运行 mode=style 且 user_note=正文「短发女」→ 正文被提示词覆盖；复现整图运行 mode=whole。后端 `_parse_json` 剥 ```json 围栏。真实模型边界：极简 user_note 会残留原图元素，完整句子（如「深夜路边摊」）稳定换主体。
  - **反推提示词连到生图节点没生效（2026-11-27 第六轮，用户截图）**：现象是反推后的正文明明是完整中英提示词，连线到图片节点生成却像只用了旧的「短发女」三个字。根因：`nodeOutputValue()` 开头的 `meta.output` 优先判断排在文本分支之前——之前「文本节点只认 content」的修复被架空；文本节点运行过问答后 `output={text:'短发女'}`，链路读的是这个旧快照而不是当前正文。浏览器 mock 实测复现：请求 prompt = `短发女\n\n短发女`，完整提示词根本没发出去。修法：把文本类型判断提到 `output` 之前（`text/content/note` 一律走 `canvasNodeBasePrompt`），反推写回正文时同步 `output:''` 清掉过期快照。实测两种数据（有/无残留 output）请求 prompt 都是纯完整反推提示词、无旧词；tsc 通过、零页面报错。

  - 平台搜索/媒体选择画风统一 + 播放/引用型视频音频节点（2026-11-28，用户选「先播放/引用型」）：
    · 决策依据：参考项目 Video/Audio 节点都带生成链路，但本体后端视频生成是真实可用的（`/videos/generate` + 任务表 + 自动入库），音频生成只有占位 `/tts/speak`（写空 mp3）、无 TTS backend 注册；本轮不接生成，避免假按钮。
    · `platform_search` / `media_picker` 内层改 `yl-cnode-panel/yl-cnode-toolrow/yl-cnode-subtle`，边框/底色/文字全走主题变量，圆角 14px，替换硬编码 rgba；外层继续 `.yl-cnode`（24px + 2px + 主题选中环），不再出现内层框线与外层断色。
    · 新增 `video` / `audio` 节点类型、模板（420×236 / 340×120）、节点库入口、连线新建入口、端口（source 入、video/audio 出）、最小尺寸、图标/角色/配色/标签/节点摘要查表。
    · 卡片渲染：有内容时内嵌 `<video controls>` / `<audio controls>`，空态复用 `yl-img-empty`；播放器走 `yl-cnode-media`（absolute inset:0 + object-fit:contain + 18px 内圆角）防框线间隙；播放器带 `data-canvas-no-zoom`，不吞拖拽。
    · 端口圆点口径（2026-11-28 用户对照参考项目）：对齐 `ConnectionHandleDot` 的 `visible = hovered || isSelected || isConnecting`，默认 `opacity:0; pointer-events:none`；Surface 在 `connectionDrag` 期间加 `yl-canvas-connecting`，保证拖线时所有输入口可见可命中。
    · 上传走 `/api/v1/assets/upload`，节点只存 `assetId/filePath/content(url)`，不把大文件塞进画布 JSON；URL 输入与下载入口放选中面板；运行分支只做透传（就绪返回 true）。
    · 版式收口（2026-11-28 用户看图后）：视频/音频选中面板改成参考项目 Composer 骨架——「参考内容」标题 + `yl-ref-add` 方形 + 号 + URL 输入 + 大号无边框输入区 + 底部控制行（上传/应用 URL/直连/圆形下载/高级）。卡片空态收成参考同款单句「空视频节点/空音频节点」，上传入口补回选中工具条。
    · URL 入库链路（2026-11-28）：后端新增 `POST /assets/import-url`，流式下载公网 http(s) 视频/音频到素材库（私网/本地拦截、200MB 上限、MIME/扩展名判定、视频自动截帧）；画布「应用 URL」先入库，成功后节点存 `assetId/filePath/content=本地预览 URL`，失败回退临时直连并明确提示。说明：入库是文件本体，不是保存远程 URL 字符串。
    · 在线直连按钮（2026-11-28 用户选「加直连按钮」）：视频/音频控制行加「直连」按钮，跳过入库直接把 URL 写入播放器；会清掉旧 `assetId/filePath/previewUrl` 避免下载按钮拿旧本地文件，并写入 `sourceMode:'direct'` + `output.source='direct_url'` 供下游识别。临时签名链接过期后需重新填 URL，或改回「应用 URL」入库。
    · 视频生成接入（2026-11-28 用户选「视频先接，音频暂缓」）：前端新增 `getVideoBackends/generateVideo/getVideoTask`，画布加载 `/videos/backends` 并给视频节点 Composer 加提示词、模型、清晰度、比例、时长、生成圆钮；运行分支按本体契约提交 `/videos/generate`（`generate_audio` 按 capabilities 显式发送，避免 422），`asyncTaskId` 由 5s 轮询 `/videos/tasks/{id}` 回填当前节点，结果优先用后端本地路径，完成后恢复工作流。上游文本走 source 口拼 prompt、图片只作首帧不拼进 prompt。
    · 媒体真实类型 + 图生/文生分流（2026-11-29 用户反馈「视频节点传图片被当视频」「引用选不了素材库」「视频要按文生/图生、模型按能力限制」）：上传/直连/入库都按文件 MIME + 扩展名判真实 mediaKind（图片用 `<img>`、视频 `<video>`、音频 `<audio>`），不再按节点类型写死导致图片在 `<video>` 里黑屏；视频节点参考内容栏换成图片节点同款 `CanvasImageReferenceBar`（素材库 + 当前画布选图），选到的图（或上传的首帧图）写 `imageReferences`；capability 按 `imageReferenceInputs()` 判定（有图 `image_to_video`、无图 `text_to_video`），`videoBackendSelectOptions` 与 runNode 后端解析都按 capability 过滤（当前后端不支持图生时自动切到支持的后端），首帧取第一张参考图，卡面显示图生/文生模式标签。
    · 存量视频节点选不中/删不掉（2026-11-29 用户截图）：播放器容器原带 `data-canvas-no-zoom`，该标记在点选/拖动白名单里 → 点播放器直接 return，选不中节点、删不掉。新增 `data-canvas-media-surface`，只进滚轮白名单 `CANVAS_WHEEL_INTERACTIVE_SELECTOR`（滚动播放器不缩放画布），不进点选/双击白名单；`normalizeCanvasNode` 同时把老节点里「图片写成 mediaKind=video」的自愈为 image 并补进 imageReferences 当首帧。
    · 未做（明确留下一轮）：音频节点接生成需先补 `/audio/speech` + TTS backend 注册（当前无 TTS 连接器，`/tts/speak` 仍是写空 mp3 的占位）；视频截帧。

## Phase 2: canvas-agent-panel（双运行时）——未开工

- [ ] 13. AgentRuntime 抽象 + 360px 面板骨架：对话/技能/历史/日志四 tab，可收起；消息带来源标识。
- [ ] 14. 内置运行时实现：接本体 `/api/v1/agent/*`（chat/runs/run tree/事件）；过程痕迹默认折叠。
- [ ] 15. 门禁审批卡：pending 步骤 → 审批卡，确认走 `steps/{id}/confirm`；拒绝给明确回执 + 「因此省下 ⚡N」。
- [ ] 16. 画布引用：选中节点/连线摘要作为 canvasReferences 注入 `/chat`，面板渲染引用预览卡。
- [ ] 17. 技能 tab：技能列表 +「从对话/从画布生成技能草稿」走 skill-candidate/skill-draft 待审批流，确认后才落库。
- [ ] 18. 委托：delegate 端点接入，触发时间 + 成本上限（原型 38-delegate 形态，对话触发）。
- [ ] 19. 外置桥：本地代理连接（endpoint+token）；画布快照推送、工具结果回传、审批三态、interrupt、外置技能；后端独立路由组，默认关闭。
- [ ] 20. CanvasAgentOps：画布快照序列化 + 应用 Agent 画布修改的统一层（内置/外置共用），写操作一律过审批。
- [ ] 21. 原型思想落地（对照 design 十条）：项目分组历史/全双工后台任务条/Watchdog/交付即接管卡/知识引用诚实/两级 Agent 联通。
- [ ] 22. 画面验收 Phase 2：内置 + 外置 + 十条思想逐条截图。

## Phase 3: canvas-storyboard-flow——拆分 / 镜头卡 / 整组重跑已落地（仅剩 Phase 3 全链路截图）

- [x] 23. 后端分镜拆分端点（2026-12-09）：`POST /api/v1/storyboard/split`，独立路由 `backend/app/api/v1/storyboard.py`。
  - 提示词与 JSON 解析都在服务端（spec「不在前端硬编码规则拆分」）；让模型直接给 `duration`（秒）/ `resolution`（画幅比）/ `framing`（景别），角标才有数据。
  - 容错解析：```json 包裹、前后解释文字、中英字段名（标题/描述/时长/画幅/景别）、**省略外层 `[]` 的连续对象**（实测 qwen3.8-27b 就这么吐）、全角冒号、`duration=0` 视为没给。
  - 失败分两类且都不返回半套：上游失败原样带上游错误；答了但解析不出 → 「模型没有返回可识别的分镜，请重试…」。写 `ProjectGenerationLog`（scene=creative_canvas, stage=ai_split）。
  - 单测 `backend/tests/test_storyboard_split.py` 11 条；真调 qwen3.8-27b 返回 3 镜（4s/4.5s/3s、9:16、全景/中景/特写）。
- [x] 24. 前端「拆分分镜」入口（2026-12-09）：文本节点浮条「AI 拆镜」→ `splitStoryboard` → 预览可逐条改标题/描述/时长/画幅/景别 → 确认建 3 列镜头卡网格 + 分镜表节点。
  - 镜头卡**不新增节点类型**，复用图片节点 + `metadata.shot{groupId,index,duration,resolution,framing,sourceNodeId}`：生图/参考图/编辑弹窗天然可用（守「只留一个图片节点」）。
  - 网格：卡宽 300、列距 24、行高按该行最大画幅算（9:16 → 533，夹 260–560）；分镜表 = 文本节点 + Markdown 表格，放在网格下方。
  - **不自动连线**：镜头卡输入口是 image、剧本输出是 text，硬连会得到一条手动拖不出来的非法连线（`canConnectPorts` 拒绝 text→image），血缘只记 metadata。
  - 旧实现（2026-11-26 f8f59793）建一串文本节点，已被 `createStoryboardNodes` 取代。
- [x] 25. 镜头卡角标与景别标签（2026-12-09）：序号右上（`01`）、底部「时长 / 画幅 / 景别」；`pointer-events:none`，不吞拖拽与点选。
  - 坑一：角标必须挂**图片/空态各自的可视容器**里。挂外层 grid 容器时，有图卡的外层宽度实测 281（图 234），`right:8px` 把序号推到卡外。
  - 坑二：镜头卡要跳过图片节点的「按比例反推显示宽度」（9:16 按高度反推得 355 > 网格 300，相邻卡重叠、角标被后一张盖掉）；宽度固定后图片 `objectFit:contain`。
  - 空卡占位对镜头卡改文案：「镜头卡 / 选中后点运行，按分镜描述生成这一镜」。
- [x] 26. 整组重跑 + 镜头统计挂顶栏工具带（2026-12-11）：先补节点「锁定」语义 `metadata.locked`。
  - 锁定：图片节点选中浮条加「锁定 / 解锁」钮；锁定的卡左上角常显「已锁定」标签（`yl-lock-badge`，`pointer-events:none` 不吞拖拽）。锁定语义 = **内容别动**：整组重跑跳过、手动点运行也先提示解锁再返回，不做「锁了还被重绘」的假锁定。
  - 统计：顶栏右侧常驻「分镜 N 镜 · 合计 Xs」青色标签，tooltip 带已生成张数 / 锁定张数。数值与卡片角标同读 `metadata.shot`，不做第二套口径。多个组时顶栏出现「第 N 组 · M 镜」下拉，默认跟着当前选中的镜头卡走。
  - 整组重跑：顶栏闪电钮 → 确认弹窗（写清要跑几镜、跳过几镜锁定、几镜没有画面描述、会消耗额度）→ **串行**逐张走 `runNode` 既有生图链路（并发容易撞供应商限流，失败也分不清哪一镜）→ `message.loading` 常驻进度（跑完手动 destroy，否则 antd 3 秒自动关会让长批次跑到一半提示就没了）。
  - 版本：跑前存一版普通标签「整组重跑前 · N 镜」，跑后存一版「自动 · 整组重跑后」；自动版本超限时优先淘汰，手动基线留到最后（`canvasVersions.ts` 淘汰策略）。图片节点单张生成前也自动存版（口径**生成前**——旧图被覆盖后就回不去了），节流 2 分钟避免刷爆 12 版配额。
  - 未验证：真实花钱跑完整组（用户本轮要求先不做画面/付费验收）；锁定的跳过与统计口径靠单测不了的界面逻辑，见 devlog 待验项。
- [x] 27. 版本记录：存 / 回到这版 / 删，上限 12 版（2026-12-06；形态按本体需要自定，未照 34-versions 原型逐像素抄）。
  - 入口：画布顶栏「历史」钮 → 右侧抽屉；第一次打开自动留一版「打开面板时的基线」，回退前自动备份一版，回退走 `commitActiveDocument`（进 history，Ctrl+Z 可撤）。
  - **存储必须 IndexedDB，不能 localStorage**：一张画布完整快照实测 5.25 MB（节点 metadata 里存着 base64 图，`node-image-transform` 单节点 3.5 MB），localStorage 5MB 配额一写就 `QuotaExceededError` —— 界面 toast「已保存」、刷新全没（坑就在这：写失败被 try/catch 吞掉）。改 IndexedDB（库 `ylcraft-canvas-versions`，store `versions`，索引 `docId`）+ 写失败 `console.warn` 留痕 + 抽屉里 toast 报错。
  - 验收：保存后 2 条、IndexedDB 里 2 行（每行 5.25 MB）、**刷新页面后仍在**；删除按钮清空到 0 行；回退后抽屉关闭、节点数不变（10）；测试版本记录已删。
  - 2026-12-11 补：自动存版（生成前 / 整组重跑前后，节流 2 分钟）；超限淘汰改为**先丢自动版本**，手动基线留到最后。
  - 限制：只存本机浏览器（不跨设备）；旧 localStorage 键（配额爆掉时的半成品）由 `dropLegacyLocalVersions()` 顺手清掉。
- [x] 28. 小地图：**提前落地**（2591a521）——CanvasMinimap 开启 + 类型色块 + 青视口框 + 点击跳转；2026-12-11 补拖拽。
  - 拖拽口径：按在视口框内 → 抓握点按「框内相对位置」记（拖起来不瞬移）；按在框外 → 先跳转（视口中心对齐点击点）再把框中心当抓握点继续拖，两种操作手感一致。
  - `setPointerCapture` 在按下时接管，移出小地图边界也不掉；`touchAction:none` 防触摸端被滚动抢走。光标 `grab / :active grabbing` 写在 CSS，不写 inline（inline 会盖掉 `:active`）。
  - 未验证：拖拽手感与边界（本轮用户要求不做画面验收）。
- [ ] 29. 画面验收 Phase 3：全链路截图。

## Phase 4: 收口——未开工

- [ ] 30. 全量回归：文档保存/生图/素材/图片编辑桥/starter 模板不被破坏。
- [ ] 31. 原型 README 收口注记：形态已迁本体，原型转归档参考。
- [ ] 32. BACKLOG 同步：记录落地 commit。

## 遗留清单（跨任务）

- 画布按账号隔离（2026-11-26 排查，**以后改造**）：当前画布 API 完全没有用户维度——`CanvasDocument` 表无 `user_id/owner_id/created_by`，`backend/app/api/v1/canvas.py` 的 list/get/save/delete 只按 `project_id/document_id` 操作，不注入 `get_current_user`；`main.py` 挂载 canvas router 时也没有依赖。结果是任何能调 API 的人都能 `GET /api/v1/canvas/documents` 拿到全部画布，知道 id 就能读写删；之前误出现的 `probe-conn-test` 正是全局文档表里的孤儿记录。改造方向：表加 `owner_id`（存量数据定回填策略），路由注入当前用户，list/get/put/delete 全部按 owner 过滤，创建写 owner；前端不传用户，从登录态取。是否做取决于是否公网/多人使用，当前自用本地可暂缓。
- ~~配置面板贴视口边缘会出屏~~（2026-11-27 已修）：面板按视口 clamp 平移，靠边/靠底都能完整看到。残留：底部空间不足时只能上移覆盖卡片下半部分（浮层可接受，要彻底解决得做「翻到卡片上方」的 flip 模式，拖拽时容易抖，暂不做）。
- ~~文本生成节点（原 llm + prompt）只剩一种~~（2026-11-27 第二轮已收口为单一「文本」节点）；若后续要像参考项目那样把生图配置也收进同一节点做模式切换，属于更大重构，当前不做。
- starter 模板（逐图角色定妆/场景海报/道具特写等）仍建退役节点，待迁到单图片节点形态。
- 连线可选中/右键删除（参考项目有，透明 16px 命中层）。
- 有图节点工具条 = 任务 9 编辑弹窗族已落地部分（裁剪 / 蒙版 / 切分 / 放大 / 多角度 / 调整）+ 任务 9 第四刀的「复制一份」；「修复」类 AI 项未接后端，不出现在界面。
- 参考内容去重（2026-12-06 修）：蒙版 / 多角度结果节点曾「连线 + 显式引用」双写，参考内容栏会多出重复 chip（用户报「为什么出现了图 3」）。现在图只走连线（顺序即参考图 1/2），显式引用只用于无连线的图；`canvasImageReferenceIdentities()` 三身份取交集去重，加载时 `pruneConnectedImageReferences()` 清老数据，`imageReferenceInputs` 连线优先避免同一张图发两份。
- 「本体已有但不在画布」还剩两条没接（2026-12-06 审计）：`/motion` 带图入场（切帧合成 GIF）、`/model-3d` 带图入场（图生 3D 后端已接混元，只差 deep-link）；另有 `/characters` 三视图 / 九宫格两个批量入口。
