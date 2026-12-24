# Live2D 皮套工作台（B 线）交接（2026-12-24 晚）

## 目标
一张立绘 → 分层皮套：拆层 → 果冻眼 → 网页 WebGL2 舞台（转头/眨眼/面捕）→ 导出 PSD+rig_hints 喂 Cubism。省钱模式 = 0-AI 本地精剪五官 + 最多 1 次 AI 批量补后发/身体/前发，预算硬封顶、缺层标缺不加钱重画。

## 文件
- 后端：`services/live2d/{local_face_parts,part_splitter,eye_detail}.py`、`api/v1/live2d_parts.py`
- 前端：`pages/live2d/index.tsx`、`utils/live2d{Stage,Head,FaceMask,Manifest}.ts`
- 测试：`backend/tests/test_local_face_parts.py`(19)、`test_live2d_parts.py`(19)、`test_live2d_workspace.py`(3)
- 提交：`284314e9`(省钱模式) → `4852b088`(脸底保眉/鼻高光) → `1047b1ef`(no-cache) → `600bef9f`(后发门槛 2%→1%) → `b56c313f` → `1a440f60`(多色瞳+真嘴) → `4329e317`(粉/玫红中亮度彩瞳)

## 省钱模式要点与历史实测
- AI 硬上限 `budget_max_ai_calls`（默认 1），超时/503 不重试；无透明底走 `derive_alpha` + `_position_ok`；未识别五官标 `fallback`。
- `back_hair.batch_min_coverage` 放宽至 1.0%（全身立绘实测 1.92%~7.2% 不再误拒，0.5% 碎块仍拒）。零件/原图接口已加 `no-cache`。
- `魅魔猫-好拆版`（budget）实测：`ai_calls=1`、7/8 ok、眉毛在脸底，舞台 ±18° 转头/眨眼无接缝空洞。

## 多色瞳本地精剪（`1a440f60`）
- 蓝瞳快路径保留不动；检不出蓝瞳对时走 `_extract_multi_iris`——HSV 分 5 族（蓝青/绿/紫/红/棕琥珀），全分辨率 RLE+并查集连通块（~30ms，不碎高光月牙），筛尺寸/填充率/左右眼白邻接、同族优先配对。`_extract_one_eye` 非蓝瞳分支用本族掩码替蓝像素项，并补 `hi_cols` 高光列防「高光白+深瞳」均值落进 120~165 亮度死区。多色 `skin` 加 `g > r*0.72`（防亮红/棕虹膜被当皮肤致纵向早停）；`ish/eye_y` 由已剪眼裂 alpha 框推导。
- `_locate_mouth` 重写：窗口 `eye_y+1.10ish` 到 `min(chin_est-0.30ish, eye_y+3.20ish)`，中线窄窗 + 「本行净肤≥0.45 且下方 6~16px 窗净肤≥0.80」门控防下巴线抢嘴；真立绘真嘴是 y≈494~499 微笑线（旧 y≈518~524 是下唇碎屑），蓝/多色统一得 `(810,494,853,499)`。
- 文案：`part_splitter.py`、`pages/live2d/index.tsx`、`module-boundaries.md` 改为「彩色瞳可用，灰/黑低饱和/遮眼/侧脸标缺」。

## 粉/玫红瞳修复（`4329e317`）
- 问题：粉/玫红**中亮度**彩瞳 21 行均值落进 120~165 死区，横向 `is_eye` 只扫到虹膜本身 → `ew` 不足被 `blue_w*1.05` 门拒（合成脸 `ew=34 < 39.9`、`ratio=1.149>1.05`）。
- 修法：多色分支加 `sclera_near`——以**当前虹膜簇框 `bx0/bx1`** 为源外扩 8px、逐列判眼白 `white_px.mean(axis=0) >= 0.15` 补列。**不能**用整幅 `mb` 膨胀（同色眼线/睫毛落进红族掩码会把真立绘红瞳 `ew` 从 34 拖到 90 被拒）。`core/bridge` 重写 `_scan_eye_x` 曾失败已回退（补丁 `.workbuddy-ai/tmp/scan_experiment.patch`）。
- 副作用：真立绘多色眼框右界 794→795（+1px）、合成脸 221~279→220~280，测试断言改 ±1px 容差。`eye_detail.py` 本轮无改动（`MAX_IRIS_AREA_RATIO=0.60` 系 `09080591` 原有）。
- 测试新增：多色参数化第 5 色粉/玫红；`test_local_face_parts_pink_iris_with_eye_liner`（粉瞳+上下深色眼线，断言眼裂与蓝瞳基准一致、嘴在真嘴线）。

## 粉瞳原型实测（网页端到端，已完成）
- NB3 按原型图生成正面立绘 `pink_eye_standee_v1.jpg`（1664×2496，粉/玫红瞳、蓝灰短发+白骷髅发夹、黑衣、双臂微张、浅灰底），上传模型 `38a24298ee394b7aab1559458668ca37`「粉瞳少女（原型生成实测）」（`status=draft`）。
- 网页「省钱拆层」：约 85s、`ai_calls=1`、已拆层 7/8（eyebrows 按设计并脸底）、`本地 0-AI 精剪 4 层`、`果冻眼 10 层`、硬封顶。`left_eye` 存储 bbox `(705,423,788,505)`。
- bsk 打开 `http://localhost:3000/live2d?nc=pink20261224`：canvas 871×521 人物完整无巨椭圆/空洞；4 姿态拼图 `.workbuddy-ai/tmp/pink_pose_grid.png` 确认转头眉毛/脸底随动、眼不出脸轮廓、无接缝、闭眼弧干净。测完已恢复滑块与自动待机。原图眼白偏暖黄/眉毛偏淡是生成图美术特征，非拆层错误。
- Docker 后端镜像已重建并含 `4329e317`（容器内 `sclera_near` 确认在）。

## 验证状态（全部已跑）
- pytest：19+19+3 全绿；前端本轮未改 tsx。
- `.workbuddy-ai/tmp/verify_prod_multi.py`：真立绘换色蓝/绿/棕/琥珀/红/紫/青 + 绿瞳粉刘海 + 棕瞳棕刘海全 4 层、果冻眼各 5 子层、嘴统一 `(810,494,853,499)`；合成脸绿/棕/红/紫/粉 5 色全过。

## 已知未解
- 把生成图原文件直接喂 `extract_local_face_parts` 返回 `{}`（红族簇 `ew≈82 < blue_w*1.05≈90`）；但网页省钱流程实测能拆 4 层，路径有差异。**别拿原图直跑当回归基线**，用网页端到端或 `verify_prod_multi.py`。要修先确认网页喂的是哪张图（预处理/底图来源）。

## 待办
1. （可选）查清上述「原图直跑返空 vs 网页能拆」差异。
2. 阶段 3（内置智能体驱动皮套）等画布智能体；换装/发型往后排。
3. 库里留着 `38a24298ee394b7aab1559458668ca37` 没删，要清走 `DELETE` 软删。3 个旧测试模型已软删（`status=error`，文件保留），元数据备份 `.workbuddy-ai/backup/live2d_deleted_20261224/models_before_delete.json`。

## 本机环境速查
- numpy/PIL 脚本：`D:/Program Files/Anaconda/python.exe`；pytest：`D:/Python310/python.exe` + `PYTHONPATH=".;../.workbuddy-ai/tmp/pylibs"`。
- 改 `backend/` 后必须 `docker compose build backend && docker compose up -d --no-deps backend` 网页才生效。
- bsk：`bsk daemon start --foreground`；客户端 `BSK_AUTO_START=0`；`sync` 取 `context_id`/`observation_id` 再 `evaluate`；slider 给 handle 设 id 后 `bsk drag --dx`。
- 工作区 12 个他人脏文件（`Dockerfile`、`api/v1/{ai_capabilities,model3d_workspace,search}.py`、`db/models/ai_connector.py`、`services/agent/service.py`、`agent/tools/semantic_search_tools.py`、`ai_connector/service.py`、`embedding/service.py`、`model3d/service.py`、`tests/test_ai_connector_provider_type.py`、`docs/guides/quickstart.md`）不碰不提交；提交只 add 本次文件，`git push github main`。
