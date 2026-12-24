# Live2D 皮套工作台（B 线）交接（2026-12-24）

## 目标
一张立绘 → 分层皮套：拆层 → 果冻眼 → 网页 WebGL2 舞台（转头/眨眼/面捕）→ 导出 PSD+rig_hints 喂 Cubism。省钱模式 = 0-AI 本地精剪五官 + 最多 1 次 AI 批量补后发/身体/前发，预算硬封顶、缺层标缺不加钱重画。

## 文件
- 后端：`services/live2d/{local_face_parts,part_splitter,eye_detail}.py`、`api/v1/live2d_parts.py`
- 前端：`pages/live2d/index.tsx`、`utils/live2d{Stage,Head,FaceMask,Manifest}.ts`
- 测试：`backend/tests/test_local_face_parts.py`(10)、`test_live2d_parts.py`(19，含新增全身立绘后发 1.92%/0.50% 门槛单测)、`test_live2d_workspace.py`(3)
- 提交：`284314e9`(省钱模式) → `4852b088`(脸底保眉/鼻高光) → `1047b1ef`(no-cache) → `600bef9f`(后发门槛 2%→1%) → `c0ac1848`

## 标准 vs 省钱模式系统对比（代码 + 3 份实测 manifest）
- AI 调用与重试：标准=结构批量 1 次 + 五官逐层单抠 4 次 + 瞬态/质量重试（不封顶）；省钱=本地 0-AI 精剪 4 层 + 结构批量最多 1 次（硬上限，超时/失败不重试）。
- 位置校验与透明通道：标准批量要求原生 RGBA 且不做 `_position_ok`（旧测 `bf31f873...` 曾出现眉毛漂到胸口）；省钱模式无透明底走本地色键救回，并跑 `_position_ok` 校验。
- 实测样本：
  - `22b122a0...`（`2208×2944`, `standard`）：8/8 ok，眼睛子层 4；后发 4.90% / 身体 26.90%（后发/身体≈18.2%）。
  - `bf31f873...`（`1024×1536`, `standard`）：8/8 ok，眼睛子层 4；后发 11.23% / 身体 62.24%（后发/身体≈18.0%），但眉毛 bbox 下漂至胸口 `y=0.37~0.41`。
  - `620567ec...`（`魅魔猫-好拆版`, `1752×2336`, `budget`）：6/8 ok（本地 4 + AI 1），眼睛子层 9（含高光/睫毛/闭眼弧）；后发 1.92% / 身体 15.32%（后发/身体≈12.5%）、前发 2.42%、脸底 0.82%；旧 2.0% 门槛误拒后发。

## 本次变更与验证
- `part_splitter.py`：`back_hair.batch_min_coverage` 从 `0.02`（2.0%）放宽至 `0.01`（1.0%），解决全身立绘占比小导致的误拒；`_position_ok` 仍拦位置异常，极小碎块（如 0.5%）仍拒收且不重试。
- `test_live2d_parts.py`：新增 `test_budget_mode_back_hair_fullbody_coverage_accepted_and_tiny_rejected`（1.92% 放行、0.50% 拒收、AI 均仅 1 次）。
- **验证状态**：后端 pytest（`test_local_face_parts` 10 / `test_live2d_parts` 19 / `test_live2d_workspace` 3）**32 passed**；前端 vitest **30 passed**，`tsc --noEmit` 通过。
- **网页端到端复验（1% 门槛重建后端镜像后）**：`localhost:3000/live2d` 选 `魅魔猫-好拆版` 实点「重新拆层」→ ~85s，`ai_calls=1`，**7/8 ok**：后发 ok（7.2%）、前发 19.84%、身体 15.32%，本地 4 层全 ok，眉毛按设计 `fallback`（在脸底）。「调节」tab 实测：头左右 ±18°、歪头 ±5°、视线 ±0.6、双眼开合 0→1，五官不出脸轮廓、无接缝空洞、闭眼干净无蓝眼珠残留。注意：改 `part_splitter.py` 后必须重建后端镜像，网页测的才是新代码。

## 待办
1. 本地精剪目前仅支持正面蓝瞳无遮挡（非蓝瞳/遮眼诚实返回空走 AI）；如需扩展可放宽蓝瞳判据。
2. 3 个测试模型均未删，去留待用户定；阶段 3（内置智能体驱动皮套）等画布智能体；换装/发型往后排。

## 本机环境速查
- numpy：`D:/Program Files/Anaconda/python.exe`；pytest：`D:/Python310/python.exe` + `PYTHONPATH=".;../.workbuddy-ai/tmp/pylibs"`（`psd-tools` 已 `--no-deps` 装在 pylibs）。
- bsk：`bsk daemon start --foreground`；客户端 `BSK_AUTO_START=0`；`evaluate` 前先 `bsk cooperate sync --quiet`。
