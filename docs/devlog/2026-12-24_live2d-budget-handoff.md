# Live2D 皮套工作台（B 线）交接（2026-12-24）

## 目标
一张立绘 → 分层皮套：拆层 → 果冻眼 → 网页 WebGL2 舞台（转头/眨眼/面捕）→ 导出 PSD+rig_hints 喂 Cubism。省钱模式 = 0-AI 本地精剪五官 + 最多 1 次 AI 批量补后发/身体/前发，预算硬封顶、缺层标缺不加钱重画。

## 文件
- 后端：`services/live2d/{local_face_parts,part_splitter,eye_detail}.py`、`api/v1/live2d_parts.py`
- 前端：`pages/live2d/index.tsx`、`utils/live2d{Stage,Head,FaceMask,Manifest}.ts`
- 测试：`backend/tests/test_local_face_parts.py`(17)、`test_live2d_parts.py`(19)、`test_live2d_workspace.py`(3)
- 提交：`284314e9`(省钱模式) → `4852b088`(脸底保眉/鼻高光) → `1047b1ef`(no-cache) → `600bef9f`(后发门槛 2%→1%) → `b56c313f`

## 省钱模式要点与历史实测
- AI 硬上限 `budget_max_ai_calls`（默认 1），超时/503 不重试；无透明底走 `derive_alpha` + `_position_ok`；未识别五官标 `fallback`。
- `back_hair.batch_min_coverage` 已放宽至 1.0%（全身立绘后发实测 1.92%~7.2% 不再误拒，0.5% 碎块仍拒）。零件/原图接口已加 `no-cache`。
- `魅魔猫-好拆版`（budget）实测：`ai_calls=1`、7/8 ok、眉毛在脸底，舞台 ±18° 转头/眨眼无接缝空洞。

## 本次变更（多色瞳本地精剪 + 清测试模型）
- `local_face_parts.py`：原蓝瞳快路径保留不动；检不出蓝瞳对时走 `_extract_multi_iris`——按 HSV 分 5 族（蓝青/绿/紫/红/棕琥珀，饱和阈值与皮肤区分），全分辨率 RLE+并查集二维连通块（~30ms，不碎高光月牙），筛尺寸/填充率/左右眼白邻接、同族优先配对。`_extract_one_eye` 非蓝瞳分支用本族掩码替蓝像素项，并补 `hi_cols` 高光列防「高光白+深瞳」均值落进 120~165 亮度死区。多色兜底 `skin` 加 `g > r*0.72`（防亮红/棕虹膜被当皮肤导致纵向扫描早停），`ish/eye_y` 由已剪眼裂 alpha 框推导（防残缺月牙切掉嘴窗下界）。
- `_locate_mouth` 修正：窗口改为 `eye_y+1.55ish` 到 `min(chin_est-0.45ish, eye_y+3.10ish)`，取最密暗行带聚类（原窗口下界太靠下只剪到下巴上碎屑；真立绘真嘴在 y≈494~499，旧结果 y≈518~524 是下唇碎屑，因脸底留原嘴像素一直没暴露）。蓝瞳与多色统一得到真微笑线 `(810,494,853,499)`。
- 文案同步：`part_splitter.py` 缺省提示、`pages/live2d/index.tsx` 省钱说明、`module-boundaries.md` 均改为「彩色瞳可用，灰/黑低饱和瞳/遮眼/侧脸标缺」。
- 已软删 3 个测试模型（官方 `DELETE` → `status=error`，左栏过滤不显示，文件保留在 `backend/uploads/live2d/`；元数据备份在 `.workbuddy-ai/backup/live2d_deleted_20261224/models_before_delete.json`，改回 DB status 即可恢复）。

## 验证状态
- pytest（`test_local_face_parts` 17 含多色瞳 4 色 + 彩色刘海 2 例 + 低饱和返回空，`test_live2d_parts` 19，`test_live2d_workspace` 3）：**39 passed**。前端 `tsc --noEmit` 通过。
- 脚本实测（`extract_local_face_parts` + 果冻眼）：真立绘换色蓝/绿/棕/琥珀/红/紫/青 + 绿瞳粉刘海 + 棕瞳棕刘海全部 4 层、左右眼各 5 果冻子层、嘴框一致；灰瞳返回 `{}`。

## 待办
1. 网页端非蓝瞳上传立绘省钱拆层端到端还没跑（测试模型已清空，需要上传一张非蓝瞳立绘实测 1 次省钱拆层）。
2. 阶段 3（内置智能体驱动皮套）等画布智能体；换装/发型往后排。

## 本机环境速查
- numpy/PIL 本地脚本：`D:/Program Files/Anaconda/python.exe`；pytest：`D:/Python310/python.exe` + `PYTHONPATH=".;../.workbuddy-ai/tmp/pylibs"`。
- 改 `backend/` 后网页要生效必须 `docker compose build backend && docker compose up -d --no-deps backend`。
- bsk：`bsk daemon start --foreground`；客户端 `BSK_AUTO_START=0`；`sync` 取 `context_id`/`observation_id` 后再 `evaluate`。
