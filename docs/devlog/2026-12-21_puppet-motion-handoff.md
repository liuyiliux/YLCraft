# 木偶动图（A 线）交接总结（2026-12-22 更新）

## 项目目标
单张 cos 场照 → 分层叠画循环动图（GIF/WebP/MP4）：视觉 LLM 动态列 1~4 个可动部位 → RGBA 透明零件 → 整张 AI 干净底图 → 前端底图静态 + 各零件独立网格变形（WebGL2 + 阻尼弹簧）→ 后端 ffmpeg 合成。不绑骨、不面捕。旧色标分区/蒙版权重扭曲已删除。

## 相关文件
- 迁移：`backend/alembic/versions/049~052*.py`（库 current=052；051 是 ai_connector provider_type 对齐，属另一条线但夹在链中间，为不断链随木偶线一起提交）
- 后端：`app/db/models/puppet.py`、`app/api/v1/puppet_motion.py`、`app/services/puppet_motion/{__init__,layers,splitter,composer}.py`、`tests/test_puppet_motion.py`（49 项）、`app/services/ai/backends/image/gemini.py`（异步下载、文件名加 uuid、返回全部图）
- 前端：`src/api/puppetMotion.ts`、`src/utils/puppetWarp.ts`、`src/components/puppet/PuppetStage.tsx`、`src/pages/puppet-motion/index.tsx`、`App.tsx`、`AppLayout.tsx`
- 文档：`docs/architecture/{API_SURFACE.md,api_surface.json,module-boundaries.md}`（已重跑 `tools/generate_api_surface.py`，67 routers / 762 endpoints）

## 当前进度（12-22 收口）
- 拆层：NB3 原生透明且 parts≥2 时先 **1 次批量多层请求**（`build_batch_layer_prompt`，`_call_images` 读 `all_local_paths` 按顺序映射）；逐层校验 RGBA + 覆盖率 0.2%~85% + `BATCH_MIN_COVERAGE=0.02`（防猫耳只抠耳尖）；不合格层单层补抠（并发 2）；张数不符/批量失败整批弃用退回单层。
- 容错：瞬态错误重试 3 次尝试（2s/4s）；超时 `BATCH_CALL_TIMEOUT=300`、`LAYER_CALL_TIMEOUT=240`、`BASE_CALL_TIMEOUT=240`；重复层 IoU≥0.85 去重；staging 临时目录原子替换；接口本次 0 成功时**保留旧结果**只置 `status=error` + 提示。
- 实测（示例项目 `883ccb5a5a684682844b0dafe368b1ec`，充值后）：**171s / 3 次调用** = 批量 87s 出 3 层（长发 7.3%、刘海 3.72% 合格，猫耳 1.47% 被拒）+ 猫耳单层补抠 34s（1.45% 完整）+ 底图 38s。此前逐层 4~5 次 / 4~5 分钟。
- 前端第二批：零件并行加载、缓存 WebGL location、帧导出 WebP 0.92、导出时动效/对位并行保存且未改不发请求。
- 测试账号 `uicheck_puppet / TestPass123!`。

## 验证结果
- 容器内 `pytest tests/test_puppet_motion.py -q`：49 passed；`npx tsc --noEmit` 通过。
- bsk 实测页面：4 层预览正常、导出 GIF 3.7MB / WebP 535KB / MP4 97KB。
- 真图批量多层：3 层 ok + base ok。

## 未验证 / 待办
1. 页面「重拆全失败保留旧结果」的提示实际画面未在浏览器点过（接口行为已测）。
2. 批量张数不符回退单层只有单测，未真图跑到。
3. 换装 / 换发型（用户说往后排）：换装 = 只换 `base.png`（1 次调用）；换发型 = 用擦掉头发的干净底图让 NB3 画新发型透明层替换旧发层。
4. `backend/Dockerfile` 加 ffmpeg 属共享基建改动（含剪辑/字幕/水印等），未随木偶线提交。

## 关键决策
- 放弃蒙版扭曲，改底图静态 + 零件独立网格，根治「头发动拖胳膊、裙子动拖腿」。
- `derive_alpha`：原生 alpha 判定 `0.001 ≤ 透明占比 ≤ 0.999`；否则色度键 `excess=min(高通道)-max(低通道)` + 反预乘 + despill。
- 底图用整张 AI 编辑图（最小局部修补），不再蒙版回填合成。
- 视觉模型动态列部位（1~4 个，宁少勿多），每次部位数可能不同（3 个或 4 个），不是 bug。

## 报错细节
- 中转站 `router.yy2img.ai` 偶发 400（`invalid or corrupted reference image`）、503、180s 超时；余额不足 403 `insufficient_balance`。
- 不支持 `task: SVG_LAYERING`、2×2 拼图提示词会 400；「return EACH layer as its own separate image」才是一次多图的正确写法。
- WebGL 上下文丢失白屏已修（canvas 换 key、`loseContext`、reload 按钮），保留。
