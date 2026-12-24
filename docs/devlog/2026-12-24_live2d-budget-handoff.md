# Live2D 皮套工作台（B 线）交接（2026-12-24）

## 目标
一张立绘 → 分层皮套：拆层 → 果冻眼 → 网页 WebGL2 舞台（转头/眨眼/面捕）→ 导出 PSD+rig_hints 喂 Cubism。省钱模式 = 0-AI 本地精剪五官 + 最多 1 次 AI 批量补后发/身体/前发，预算硬封顶、缺层标缺不加钱重画。

## 文件
- 后端：`services/live2d/{local_face_parts,part_splitter,eye_detail}.py`、`api/v1/live2d_parts.py`
- 前端：`pages/live2d/index.tsx`、`utils/live2d{Stage,Head,FaceMask,Manifest}.ts`
- 测试：`backend/tests/test_local_face_parts.py`(10)、`test_live2d_parts.py`(18)、`test_live2d_workspace.py`(3)
- 提交：`284314e9`(省钱模式) → `4852b088`(脸底保眉/鼻高光) → `1047b1ef`(no-cache)

## 进度与验证
- 网页实测通过（`魅魔猫-好拆版` `620567ec6790494baf6cec5b8d4cb194`）：Docker 后端已重建（`build backend` 缓存秒级 + `up -d --no-deps backend`）；点「重新拆层」~80s，提示「本地精剪 4 层（0 AI），共调用 AI 1 次」；本地=左右眼/脸底/嘴，AI=后发/身体/前发，眉毛 fallback 并入脸底；舞台叠合正常。
- 修：重拆覆盖同名 `part_url` 时浏览器拿旧缓存 → 新旧零件混画（巨大肉色椭圆）；`/file/{rel_path}`、`/source` 加 `Cache-Control: no-cache` 后正常。
- 测试：后端 30 + API 文档 11 pytest 过；`tsc --noEmit` 过；前端 vitest 本轮未重跑。脸底眉毛/鼻梁高光区与原图不透明像素 diff=0；闭眼无黑渣/重影。
- 实测波动：后发覆盖率一次 1.92% 被拒标缺（不重试），一次 2.9% 通过。

## 待办
1. 标准 vs 省钱模式效果/耗时系统对比未做。
2. 后发覆盖率门槛对全身立绘偏严（1.92% 拒）是否放宽待定。
3. 本地精剪仅支持正面蓝瞳无遮挡（非蓝瞳/遮眼诚实返回空）。
4. 测试模型去留待用户定；阶段 3（内置智能体驱动皮套）等画布智能体；换装/发型往后排。

## 关键决策/踩坑
- 脸底上沿收在眉毛上方弧线（`eye_y-ish*1.95`），别抹刘海：眉毛与刘海交叠，形态学必误伤；上方窄刘海交给 front_hair 盖。
- 眼洞填色用同行左右净肤线性插值（左右眼分段不串鼻梁），别用四邻扩散（黑眼线染黑眼窝）。
- 本机：numpy 脚本用 `D:/Program Files/Anaconda/python.exe`；pytest 用 `D:/Python310/python.exe` + `PYTHONPATH=".;../.workbuddy-ai/tmp/pylibs"`（psd-tools 已 `--no-deps` 装在 pylibs）。
- bsk：`bsk daemon start --foreground` 后台起；客户端 `BSK_AUTO_START=0`；每次 `evaluate` 前先 `bsk cooperate sync --quiet` 取新 context（复用旧 id 静默空）；`bsk reload --hard` 绕缓存。

## 接手提示词（复制给新 AI）
你接手 YLCraft Live2D 皮套工作台（B 线）。先读 `AGENTS.md`、`docs/README.md`、`docs/architecture/YLCRAFT_SYSTEM_ARCHITECTURE.md`、`docs/devlog/2026-12-24_live2d-budget-handoff.md`；只改 `backend/app/services/live2d/`、`api/v1/live2d_parts.py`、`frontend/src/pages/live2d/`、`frontend/src/utils/live2d*.ts` 及对应测试/文档，不碰工作区他人 12 个未提交文件。省钱拆层已网页实测通过（0-AI 本地 4 层 + 1 次 AI 补结构层，硬预算不重试），文件接口已 no-cache。接下来优先：① 系统对比标准 vs 省钱模式；② 评估后发覆盖率门槛 1.92% 拒是否放宽；③ 不删测试模型、不额外花 AI 调用。改完跑对应测试、更新文档、只提交本次文件并 push `github main`。
