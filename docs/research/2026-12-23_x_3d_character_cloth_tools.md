# X 帖子调研：ThreadFit 布料模拟 + 3D 角色开源工具整理（2026-12-23）

> 来源：用户发的 4 张 X 帖子截图（实为 3 条帖子）+ 原贴/公开仓库核查（2026-12-23 补查原帖）。
> 结论先行：**全是 3D 角色/布料赛道，跟我们当前 2D Live2D 主线不是一回事**；
> 唯一值得借到主线的，是 Humanoit 那套「LLM Skills + MCP 让 Agent 按步骤操作编辑器」的思路（阶段 3 用）。
> 本次只做调研与台账沉淀，未改任何产品代码。

---

## 一、帖子 1：ThreadFit（TY / @dycwjb5992363）

**原贴已找到**：

- 开源帖（2026-12-20）：https://x.com/dycwjb5992363/status/2134526755847438392
- **GitHub 仓库**：https://github.com/ycwdjb599-hub/ThreadFit
- 在线演示：https://threadfit-emi.pages.dev/cut?lang=en（切割拉扯）、https://threadfit-emi.pages.dev/run?lang=en（跑步+风场）
- **更新帖（用户截图那条，2026-12-22 08:41）**：https://x.com/dycwjb5992363/status/2135279589052084452
  - 回复里补了演示 https://threadfit-emi.pages.dev/squat 与 GitHub 链接，并提到 Unity 可选 GPU 加速模式（RTX 5070 Ti Laptop 上 3,026 步里 ≥5ms 的步数从 95 降到 1，代价是更高功耗）
  - 另有更新安装 Prompt 的帖 https://x.com/dycwjb5992363/status/2135281245684945292

**帖子说法（更新帖）**：这套服装 90,000 个渲染顶点；Unity 每步模拟中位耗时 CPU **0.31 ms** / GPU **2.36 ms**；
配图指标 `54.7% fewer stretch checks`（减少 54.7% 拉伸检测）、`589/589 frames matched the full run`（全帧匹配）。
MIT 许可，可免费商用。

**开源帖 / 仓库核实结果**（已抓到原始 README 与作者原贴）：

| 项 | 内容 |
| --- | --- |
| 定位 | 游戏角色服装实时布料模拟，跑步/急停/转身时自然飘动、起皱、分层自碰撞 |
| 性能 | 作者称优化后**单角色布料追加解算平均 0.86 ms**（与更新帖的 CPU/GPU 分拆口径不同，别混为一谈） |
| 功能 | 多层衣物互撞（外套压裙子、腰带）、惯性与褶皱、多方向风场+运动迎面风、9 种布料材质（纱/丝/棉/麻/牛仔/冬装/床单/被褥等）、自由切割/连续切割/拉扯 |
| 技术栈 | **C++17 布料运行时 + Unity bridge + WebAssembly 浏览器演示**，无需外部 API |
| 接入 | 仓库带一段现成 Prompt，粘进 Codex 等编码 Agent 即可把布料系统接进现有游戏项目 |
| 许可 | **代码 MIT**；附带示例角色与服装/动作数据**仅供本地学习**，商用需自备素材 |

**核实状态**：✅ 仓库、作者、开源时间、核心功能与许可已核实；数字均为作者自述，**未独立复现**。

**归类**：C++17 / Unity / WebAssembly 的 3D 布料物理。我们前端是 Three.js / WebGL2，Unity bridge 用不上；
且这是 3D 布料（身体网格 + 层叠衣物 + 自碰撞），我们 2D 分层叠画用不上。

---

## 二、帖子 2：stellargent_lab「制作 3D 角色的四种开源工具整理」（约 12-23）

**原贴核查**：账号为韩国开发者 **별똥별 / @stellargent_lab**（https://x.com/stellargent_lab）。
**原贴已找到**：https://x.com/stellargent_lab/status/2135507530386395453（2026-12-23 07:47，韩语原文「3D 캐릭터 제작에 쓸 수 있는 오픈소스 4가지 정리」）。下面 4 个工具已按原帖全文补全。

### 2.1 Humanoit（截图给了完整介绍，已核实）

浏览器里打磨 3D 角色面部/身体、编辑头发和服装的编辑器。12-15 开源，作者 Avetis Zakharyan，纯 Three.js。

| 维度 | 内容（GitHub README 核实 + 帖子） |
| --- | --- |
| 三大工作流 | 类 MetaHuman Creator 的脸/身体塑形、类 Ornatrix 的发丝级梳理、类 Marvelous Designer 的 2D 纸样缝衣 + 布料垂坠 |
| 其他能力 | 手脚解剖细节、语音驱动面部动画、动态肌肉挤压、姿势/动画编辑、MCP + LLM Skills 让 Agent 按步骤操作编辑器 |
| 导出 | 带骨 GLB、带动画绑定 GLB、OBJ、测量值 CSV、截图 PNG、可再打开的 `.humanoit` 项目 |
| 环境 | 托管版 `humanoit.dev`；本地需 Node.js 22.12+、桌面 Chrome/Edge，首次下载约 83 MB 角色数据；布料模拟等原生功能需本地 Companion 程序 |
| 许可 | **自有代码/文档/3 张纹理为 MIT**，但**角色模型、绑定数据、贴图须各自遵循分发方条款**（≠ 全部可商用） |

> 与 12-22 读的《从一张图到溪边娇羞美少女》公众号文章是同一个项目，本条进一步确认了导出的 6 种格式和授权边界。

### 2.2 charbaby（已补全）

**仓库**：https://github.com/directed-games/charbaby
多角度参考照片 → 已绑骨、带贴图的写实 3D 角色。

| 维度 | 内容 |
| --- | --- |
| 输入 | 建议正面 / 3/4 / 侧面 / 背面照片，有眼部特写或表情照可一并给 |
| 导出 | GLB、FBX、USD + 转盘视频、对比图、评估数值 |
| 环境 | **非浏览器**，命令行运行；Python 3.12+ 与 Blender，脸部贴合推荐带 CUDA 的 NVIDIA GPU（也有慢速 CPU 模式） |
| 状态 | 开发中，尚未通过独立人工视觉审查，眼部/头发仍有缺陷 |
| 许可 | 代码 MIT、基础网格 CC0，但**标记「仅测试」的模型不可商用** |

### 2.3 Mesh2Hair（原帖第 3 个，已补全）

**仓库**：https://github.com/vibegameengine/mesh-2-hair
从 Tripo / Meshy / Rodin / ZBrush 做的角色胸像 GLB 里，把贴在网格上的头发**分离成发丝**。
- 输入：皮肤和衣服涂绿幕色、头发保留原色的 GLB
- 功能：修复剥离处的头皮/胡须下皮肤，分头发/髭/须/胡茬/眉毛 5 区，7 把笔刷梳理修剪
- 导出：UE5 Groom / MetaHuman、Blender 4.3+ 的 Alembic(.abc)、OBJ/JSON 曲线、GLB 网格
- 环境：支持 WebGPU 的浏览器；本地需 Node.js 20+
- 许可：仓库代码 MIT，但关联的 3D 编辑器 `studio-engine` 是 **GPL-3.0-only**

### 2.4 Handcraft（原帖第 4 个，已补全）

**仓库**：https://github.com/kevintngo/handcraft
64 个手部动作、60fps 的动画库（抓绳、握笔写字、抛接球等），左右手通用、双手动作带双手，指部收紧与手腕承重反应已烘焙。
- 提供：浏览器演示预览并导出 GLB、Blender 5.2 文件、glTF、UE 5.9 插件
- 注意：承重反应是预设动作非物理计算，需按自己角色/道具尺寸调整
- 许可：MIT

> 原帖末句提醒：四个工具**仓库代码都是 MIT**，但像 Mesh2Hair 的编辑器等配套组件许可不同；要商用先查素材与组件条款，别只看代码许可。

---

## 二·补 帖子 3：GPT-Ada + Blender（kuma / @0xkumaa，约 12-23）

**原贴核查**：账号 **kuma / @0xkumaa**（https://x.com/0xkumaa）。
**原贴已找到**：https://x.com/0xkumaa/status/2135501845862769003（2026-12-23，约 8 小时前）。正文与用户截图一致。

一条提示词让模型在 Blender 里建出带毛孔、痣、爱心纹身、蕾丝连裤袜的 3D 人物，鼠标一拉袜子会破（布料物理/可撕扯）。
帖子称「工作室做这个得花 3 周和 4,000 美元，我一晚上在笔记本上做完，且对 3D 完全没有经验」。

**GPT-Ada 核实结果**（公开报道）：

| 项 | 内容 |
| --- | --- |
| 是什么 | OpenAI **2026-12-21** 发布的模型，Voyager 合作计划首款，以数学家艾达·洛夫莱斯命名 |
| 能力 | 调用工具、运行仿真、按反馈迭代；在 Blender / Unreal 里**用代码 + 物理仿真**搭建可编辑 3D 角色、场景、材质、物理系统（不是文生视频） |
| 开放方式 | ⚠️ **企业/研究机构邀约制、限量开放**，首批伙伴 AMD / Shopify / Epic Games / 马自达等；**暂不面向公众**，拟按用量收费，经 Codex / API / 合作平台调用 |
| 演示 | 如仅凭文字搭雨林拉力赛车、把《CRITTERZ》场景做成可玩 3D 游戏、操控机械臂取花瓶 |

**核实状态**：❗ GPT-Ada 的发布与能力有公开报道佐证；帖子里的「一晚上做完、3 周 4,000 美元对比」属当事人自述，**未独立复现**。

**归类与可用性**：**不是开源项目、我们拿不到**（企业邀约制，不面向公众），无法接入 YLCraft；且是 3D 生成，与当前 2D 主线不同赛道。
与 WorkRally 同类——「接不进来也不该接」，只记趋势信号。唯一可借的思路仍是「AI 写脚本/调工具、按仿真反馈迭代生成资产」，与 Humanoit 的 MCP + Skills 是同一范式，但我们 2D 用不上它的 3D 物理。

---

## 三、对照我们：是不是一类、能不能用

| 我们已有的线 | 维度 | 与这些帖子的关系 |
| --- | --- | --- |
| A 线木偶动图 `/puppet-motion` | 2D 透明分层 + 网格变形 | ❌ 不同赛道，用不上 3D 布料/捏人 |
| B 线 Live2D 皮套 `/live2d` | 2D/2.5D 分层 + 面捕 | ❌ 不同赛道 |
| 10 月调研的「数字人」LiveTalking / FreeLipSync | 2D 口型同步 / 实时对话 | ❌ 也是 2D，跟 3D 捏人不是一回事 |
| 图转 3D 工作台 `/model-3d`（TripoSR + UniRig） | 3D 网格 + 3D 绑骨 | ⚠️ 唯一沾 3D 的一条，但 **UniRig 因显存 8GB 要求暂缓、TripoSR 缺 key 未做真实供应商验收** |

**真正可能借到主线的只有一点**：Humanoit 的「**LLM Skills + MCP 让 Agent 按步骤操作编辑器**」+
「照照片捏人的自动化向导」。这跟我们从 LangCore 借的「AI 操作手册」是同一条思路，
等做 **阶段 3「把交给智能体做实」** 时可参考它的组织方式（把拆层→质检→对位→导 PSD 写成 Agent 照着跑的手册）。

**授权红线依然成立**：Humanoit 也是「代码 MIT、资产各有条款」，印证我们一贯的「逐层确认授权」，
不能因为代码 MIT 就当整套可商用。

---

## 四、结论与待核实

- **不改动当前路线**：这些是 3D 角色/布料方向，与用户此前「往后排、先做我们当前的」一致，继续推 Live2D 阶段 2 / 阶段 3。
- **三条原帖、正文、仓库已全部核实**（2026-12-23 用登录态浏览器逐条翻到），无遗留「未抓到」项。
- **若真要评估「补 3D 数字人这一块」**：需把 Humanoit 实际跑一遍，连上现有图转 3D 工作台做可行性验证，而非凭文章/截图下结论；性能数字均为作者自述，未独立复现。

## 附：原贴与原仓链接速查（2026-12-23 全部核实）

| 帖子 | 原贴 | 原始项目 / 出处 |
| --- | --- | --- |
| ThreadFit 开源帖 | https://x.com/dycwjb5992363/status/2134526755847438392 | https://github.com/ycwdjb599-hub/ThreadFit · 演示 https://threadfit-emi.pages.dev/cut?lang=en |
| ThreadFit 更新帖（碰撞检测） | https://x.com/dycwjb5992363/status/2135279589052084452 | 同上仓库 · 演示 https://threadfit-emi.pages.dev/squat |
| 4 种 3D 工具整理 | https://x.com/stellargent_lab/status/2135507530386395453 | ① https://github.com/azakhary/humanoit · https://humanoit.dev ② https://github.com/directed-games/charbaby ③ https://github.com/vibegameengine/mesh-2-hair ④ https://github.com/kevintngo/handcraft |
| GPT-Ada + Blender | https://x.com/0xkumaa/status/2135501845862769003 | GPT-Ada：OpenAI Voyager 计划，无公开仓库/入口 |
