# YLCraft 总架构说明

> 2026-09-07：写作风格档案第一阶段已落地。`WritingStyleProfile` 与
> `ProjectWritingStyleLink` 负责草稿→审核→激活→项目绑定，稳定 checksum、
> 阶段范围和强度均可审计。已激活档案只作为 Context Pack T6 的表达机制注入，
> 不得覆盖 T0-T5 正典、动态状态、章节契约或正文；真人 UI 与 Agent API 共用
> 同一服务层。输入侧已补上：`extract_draft_from_source` 从来源快照取有界样本
> （≤12000 字 / 40 块）做**本地确定性测量聚合**（句长、段落、对话占比、标点密度、
> 字词多样性，按字数加权）再交给 LLM 提炼**抽象表达机制**——样本分析完即弃，
> 档案里只留 hash、测量指标与字符偏移，不落来源正文、不复制原句与专名；产出恒为
> `draft`，禁止自动激活。来源材料泄漏由 `inspect_style_material` 兜底：来源专名/禁用词、
> 与样本连续 12 字重合（复述原文）判为违规，新造示例与样本 8-gram 重合率偏高只告警；
> 闸门放在 review / activate——**违规档案可以留在草稿里查看与修正，但进不了生效链路**，
> 编辑后闸门自动重算。
> 互操作：档案可导出为 Markdown Skill 草稿（frontmatter 元信息 + 维度 + 示例 + 约束），
> 也可从 Markdown 导入——**导入不是免检通道**，同样产出 draft 并跑材料检查。
> 生成后审阅：`review_prose_deviation` 比对正文实测指标与档案基线（warn 0.35 / off 0.75），
> 约束与禁止项只作人工核对提醒；**只报告，绝不改写正文或档案**——风格是软约束，
> 偏离多少由人决定。
>
> 2026-09-11：生命周期补上**取消归档**。归档语义是"下线"而非删除，但此前没有回头路——
> `activate` 只接受 `reviewed`，归档档案在列表与详情里的激活按钮均被禁用，实际等于删除。
> 现在 `POST /api/v1/writing-styles/{id}/restore`（Agent 工具 `restore_writing_style_profile`）
> 把归档档案**恢复为草稿**，不直接跳到 reviewed/active：审核与激活的闸门必须保留，
> 取消归档不等于重新生效；归档不会解除已有绑定，但绑定会随状态一并失效。
>
> 2026-09-11：**强度落地为真实差异**。`subtle / balanced / strong` 此前只是写进标题的
> 一个词，三种取值在提示词里完全等价；现由 `INTENSITY_POLICY` 决定注入力度——表达规则
> 条数 8 / 16 / 24、新造示例 1 / 2 / 4，并在标题行标注两字标签（参考 / 贴合 / 严格）。
> 注入块由纯函数 `build_style_prompt_block` 生成（可单测）。**约束**：T6 层总预算仅 1200
> 字符且与项目 Skill 包共用，因此强度标签只占两个字、不额外占行——写长会把风格规则挤出
> 预算，表现为"绑定了风格却没注入规则"。

本文是 YLCraft 的深度架构入口，目标是让人和 AI 都能快速理解当前系统，而不是依赖聊天历史。接口变化、模块边界变化、数据库主模型变化后，都要同步更新本文和 `docs/architecture/API_SURFACE.md`。`tools/generate_api_surface.py` 只负责路由事实，架构影响、模块边界和工作流语义必须由开发 AI 人工判断并写进本文或领域文档。

## 0. 当前阶段与界面设计原则（2026-11-01，2026-12-05 补画布口径）

> **当前处在「原型先行」阶段**：页面结构与交互先在 `docs/prototypes/` 定下来，
> 通过后再落到生产代码。原型不等同于实现事实，落地前必须看真代码。
> **原型索引：`docs/prototypes/README.md`**（哪个是当前版、哪个已废弃、端口怎么起）。

> **画布形态的唯一口径是参考项目 `basketikun/infinite-canvas`（本地副本
> `F:\PycharmProjects\YLCraft-refs\infinite-canvas\`，2026-12-06 从 `docs/prototypes/canvas-oss/`
> 迁出并清掉 git 历史；只读、已冻结、不参与交付）**，不是我们自己的 8901 原型 `docs/prototypes/canvas/`。
> 2026-12-05 曾按 8901 原型给本体画布换皮（12px 深灰卡 / 卡内标题 / 卡内角标 / 深色工具条 /
> 400px composer），**同日整批回退**：节点卡恢复 24px 圆角 + 2px 边 + `#292524`、卡外悬浮标题、
> 浅色工具条、600px composer。8901 原型只用来证明别的形态，不要拿它改本体画布皮。
> 三个代码库定位：本体 `frontend/`+`backend/`（3000，唯一交付物）、参考项目 infinite-canvas
> 本地副本（3100，在 `F:\PycharmProjects\YLCraft-refs\`，只读参考、不入库）、
> 我们的原型 `docs/prototypes/canvas/`（8901，只证明形态）。

用户定的三条界面原则（对所有页面生效）：

| 要什么 | 不要什么 |
| --- | --- |
| **审美统一** —— 全平台一套视觉语言 | 各页面各长各的 |
| **功能大体都在** —— 迁移时不许把能力做丢 | 简化成「少做点」 |
| 迁移时**微调** | 迁移时重新发明 |

Agent 页面与 3D 导演台助手的结构决策见 `docs/prototypes/AGENT_PAGE_SA.md` 与
`docs/prototypes/PREVIS_AGENT_V1.md`；指导思想（DeepSeek《Super-agent 设计探索》）
见 `docs/research/SUPER_AGENT_RESEARCH.md`。

## 1. 产品主线

YLCraft 是一个围绕“素材库 + 创作项目 + AI 智能体”的内容生产工具。核心闭环不是单个页面功能，而是让外部素材、AI 生成结果、创作过程、角色设定、脚本分镜、图片视频任务都能沉淀为可复用资产，再由 Agent/Skill 继续调用。

主链路：

```mermaid
flowchart LR
  idea["小说/短剧创意"] --> project["创作项目"]
  novel["小说/书源/正文"] --> project
  crawl["平台采集/下载"] --> assets["素材库/资产中枢"]
  project --> character["角色/参考卡"]
  project --> content["大纲/章节/正文/脚本/分镜"]
  character --> image["AI 图片/视频生成"]
  content --> image
  image --> assets
  assets --> project
  project --> agent["Agent + Skill Runtime"]
  assets --> agent
  agent --> project
```

角色库创建与项目同步前提供跨项目重复候选检查：比较规范化角色名、名称包含关系和项目级原文别名，并返回已有项目/世界使用信息。该检查只提供人工决策依据，不自动合并或阻止创建；真人界面在提交前展示候选，Agent 应先调用 `find_character_duplicate_candidates` 再请求明确的复用或新建决策。

角色管理支持两类互补流程：`extract`（从小说/正文提取角色，保留原文依据与字段来源）和 `character-first`（先独立创建角色、完善设定与参考图，再选择性回流 Story/生产线）。后者不要求先完成正文、大纲或圣经；角色页本身是可独立使用的角色设定集工作区。`/characters` 现在直接进入角色工作区：默认打开首个角色，左侧固定角色列表、搜索、来源/定位/收藏筛选，右侧为 `/characters/:characterId` 报告式详情（视觉中心、参考图/设定图、Bible、关系与 Prompt 资产包）；角色库为空时进入 `/characters/new` 创建弹窗，创建后进入真实详情。角色详情可直接新建/编辑角色、选择立绘版本设为身份基准图、将版本加入或移出参考图集合（移除只解除角色引用，不删除素材库原图），参考图选择器支持素材库搜索并区分素材库图片与历史立绘版本；版本卡可独立预览并展开查看生成 Prompt、负面 Prompt 和参数，主视图与参考图集合在视觉上明确分栏；生图请求固定采用当前身份基准图及已确认参考图集合，临时版本预览不会被隐式带入；Story 生产线中的角色立绘生成也会复用同一组角色参考图，并把结果回写项目大纲和 Asset Hub 血缘；生成故事大纲时会保留项目已绑定角色的确认字段，不会被新一轮 LLM 大纲覆盖；生图 Prompt 可在选定 LLM 下优化，优化结果仅回填待确认输入框，不会隐式创建资产；并从已关联的创作项目直接回到 Story 生产线。“以此角色新建项目”会预填创意，项目创建后立即把完整角色卡写入项目大纲并建立角色项目关联，后续大纲、角色演绎、分镜和生图无需再次手动同步。世界使用配置会保留项目内别名、阵营、状态、局部 Prompt 标签、OOC/出模约束和 Bible/视觉覆盖。关系图谱也已在详情页内以内联 SVG 展示，节点可直接切换角色；角色工作区支持「全屏工作区」切换（AppLayout 内隐藏 Header，不新增路由，Esc 退出，切路由自动恢复），并新增「世界视角」切换条：角色库是全局基准设定，切到某个项目/世界后展示「基准 + 该项目覆盖」的有效 Bible（identity/motivation/speech/behavior）、服装覆盖和视觉覆盖，并在覆盖字段上标注「本世界覆盖」。提取来源细分为 `uploaded_novel`（上传小说）、`imported_novel`（外来小说导入）和 `original_outline`（原创大纲）；前两者有原文依据，字段来源标 `original`，原创大纲由 LLM 生成，标 `ai_inferred`；用户在工作区手填的字段标 `user_edited` 且不会被同步流程覆盖。`extract_origin` 记录在 `character_story_links` 上（角色 × 项目维度），可按来源筛选角色。`characters/manage` 兼容路由已删除，不再保留重定向。

小说/来源正文的角色提取走两趟流程：第一趟按段落分块，只扫描原文角色名、别名、观察记录和逐字引文；服务层按名称/别名归并，并把包含名冲突作为人工合并候选；第二趟再把每个角色映射为 `identity`、`motivation`、`speech`、`behavior`、`ability`、`arc` 等 YLCraft 设定字段。`POST /api/v1/creative-projects/{project_id}/extract-characters` 默认只预览，真人用户或 Agent 审核后可把预览返回的 `characters` 原样带回 `apply=true`，服务端只重新校验证据是否存在于来源文本，不重复调用模型。写入同时更新项目大纲、全局角色库和 `CharacterStoryLink`，保存 `aliases_json`、`evidence_json`、`extraction_notes`；按全局角色名复用已有角色，项目关联按角色 ID 幂等。提取写入采用增量合并，未被本次来源识别的既有大纲角色不会被删除；空提取结果也不能覆盖项目角色。大纲生成成功后会自动执行一次角色同步，使原创项目也能立即在角色库看到角色。

小说导入的长期方向是“小说源资产 -> 世界项目”：TXT 上传、小说搜索和书架章节统一落为只读来源快照，章节/文本块保留顺序、偏移和证据锚点，向量索引只负责语义召回，角色名、别名、时间线和原文证据仍使用精确检索。所有项目先提供基础设定层，包括角色、关系、地点、剧情时间线、相关规则/物品、未决问题和动态状态；AI 在创建项目或识别来源时，只根据文本信号建议需要开启的扩展域，并说明理由和成本，用户或 Agent 可接受、修改或关闭，不强制贴 genre 标签。扩展域包括物种生态、历史大事件、地图地理、势力政治、经济金融、力量/科技、文化宗教语言、物品资源、家族谱系和制作圣经等。事实分为原文观察、提取草稿、已确认正典、派生内容/动态状态；只有歧义、冲突或推断内容进入 candidate，不把全部提取数据都称为候选。后续章节通过增量证据和版本追加扩展世界，不重建或复制整套设定。完本来源可创建改编、续写或同人派生项目；连载来源以增量快照和 checkpoint 更新，原作来源始终只读。当前规格与分阶段任务见 `openspec/changes/novel-source-world-project/`。

该主线已进入实现阶段，首个最小闭环是「来源快照 → 文本块 → 模块判断 → 提取 → 证据预览 → 确认写入」，落在 `backend/app/services/novel_source/` 与 `backend/app/api/v1/novel_sources.py`：TXT 上传和书架章节统一落为只读 `NovelSourceSnapshot`，章节与 `NovelTextChunk` 保存相对整篇正文的稳定字符偏移；来源文件根目录由设置项 `novel_source_path` 控制，未配置时使用 `storage/novel_sources`，真人设置页和 Agent/API 导入走同一目录契约。AI 只对十二个模块逐域给出 `detected / not_detected / uncertain / user_requested`，不使用整体题材开关。已实现提取通道的是十一个域：角色、地点、势力、历史事件四个基础域，以及世界规则、力量/科技体系、经济/金融、物种、物品/资源、术语表、剧情时间线七个扩展域；扩展域复用与基础域完全相同的证据校验、候选去重和写入通道。地图模块不做候选提取（地理实体的文字设定由地点模块承载），而是由独立的 `WorldMapDocument`（迁移 `035`）承载结构化空间关系——区域、据点、路线分别表达层级、位置与连通，走 `/api/v1/world-maps` 的 revision CAS 写入；`GET /world-maps/{id}/render` 把它确定性渲染为 SVG（本地渲染、含 XML 转义，不调用模型也不依赖外部生图供应商）；地图 AI 生图风格化对齐角色立绘接入范式：`POST /world-maps/{id}/generate-visual/prompt-preview` 先预览 prompt，`POST /world-maps/{id}/generate-visual` 可选 provider/model/size/negative/reference，复用既有生图链路（`AIService.generate_image` → `BackendRouter`）生成成图并调 `AssetHubFacade.create_generated_image` 入资产中枢，成图只以引用形式记在 `map_json.visuals`，仍是派生的视觉资产、`map_json` 空间关系才是正典。`/novel-world` 内置基于 Leaflet（CRS.Simple 平面坐标系）的世界地图工作台：拖拽节点改坐标、滚轮缩放/平移、按所属区域着色、上传手绘/AI 底图作为参考层。每条提取结果必须带能逐字回溯到正文的引文，校验不通过的引文会被丢弃，完全没有证据的条目不进入候选。候选先预览再由真人或 Agent 逐条 accept/ignore，确认后角色走既有角色库通道（`Character` + `CharacterStoryLink` + `CharacterRelationship`），其余域写入锁定的 `ProjectContent(content_type="world_asset")`。确认写入还会把复杂实体（势力/地点/物种/事件/力量体系/物品等）物化为类型化独立实体 `WorldEntity`（迁移 `037`，幂等 upsert，与事实卡并存——事实卡仍是锁定正典的权威载体），并从 payload 显式关系字段物化类型化关系 `WorldEntityRelation`（势力敌对/地盘、地点归属、事件发生地、物种栖息地等）；`GET /projects/{id}/world-entities` 与 `/world-entity-relations` 提供结构化查询，派生项目同步复制实体/关系并标记 `source_canon`。单个域失败只让 `WorldExtractionRun` 变成 `partial`，不影响其他域候选。

- 世界地图工作台：结构化地图的正典仍是 `WorldMapDocument.map_json`（区域/据点/路线/空间层），真人入口为独立路由 `/world-map`（顶栏「世界观 → 世界地图」二级菜单），`/novel-world` 只承担来源提取与候选审阅，不再内嵌地图。前端工作台按「左图层/数据面板 + 中画布 + 右选中详情」三栏组织，AI 视觉稿与批量编辑收进右侧抽屉：成图是派生资产，只可手动「设为底图」成为可开关参考层，不自动铺底、不叠标记、不写回正典；左栏面板与抽屉由 `components/world/` 下的 `LayerPanel / DataPanel / NodeDetailPanel / VisualDrawer / BatchDrawer / ExportModal / VersionModal` 组成，地图状态与写入逻辑仍集中在 `WorldMapEditor`（保存走 revision CAS，需显式保存才入库）。版本历史为 append-only：每次保存落 `world_map_revisions` 快照（迁移 `042`），`GET /world-maps/{id}/revisions`、`GET .../revisions/{revision}`、`POST .../rollback` 供真人页面使用，回滚以历史快照为内容产生**新** revision，历史链不被改写。生图提示词由结构化数据确定性生成并写明坐标约定（x 向右、y 向下、画面顶部为北、据点带 (x,y) 与方位带），可经 `POST /world-maps/{id}/generate-visual/prompt-optimize` 用 LLM 润色，只改写提示词、不落库、需确认后才生图。**项目视觉基准**：项目级的一张基准图，落地为 `project_asset_links` 中 `role="visual_baseline"` 的一条关联（不新增表、不复制文件，只引用素材库节点），由 `services/creative_project/visual_baseline.py` 维护，一个项目只保留一张（重设即替换），端点为 `GET/PUT/DELETE /api/v1/creative-projects/{project_id}/visual-baseline`。生图链路**自动注入**它作为参考图，因此页面与 Agent 无需各自传参，没设置也不阻塞生图。画风由「风格预设 + 视觉基准」决定，不再依赖自由文本框。

**据点生成与区域归属（2026-09-06 补充）**：`POST /projects/{project_id}/world-maps/from-places`
把确认写入的地点实体（`world_entities.entity_type=place`）转成地图据点，并**按地点实体的 `region`
属性自动建区域并归类**——该属性是世界提取时 AI 从原文提炼的「所属区域」（如"县城""村东头"），
此前被写死为 `region_id=None` 完全浪费。已在地图上但没归区的据点，重跑时按实体 `region` 补齐归属，
**不重建据点**（保留用户精修过的坐标）；重复判定放宽为"新据点 / 补了归属 / 建了区域任一即算变更"。
新建的初稿就是 v1 并落 `world_map_revisions` 快照（此前直接跳到 v2 且无快照，初稿无法回滚）。
注意 AI 提炼的区域粒度可能偏碎（"县城"与"县城边"相邻），区域名可改，也可用 `parent_id` 挂父子层级。
提取侧另有对应修复：`location` 域的 `region` 值找不到同名地点时，补建 `entity_type="region"` 实体
承载区域名并连 `part_of` 关系（区域不是 `place`，不会被 from-places 当成据点生成）。
真人入口 `/world-map` 顶部带**项目选择器**（该页只从 URL 读 `project_id`，从侧边栏直接进入时
所有需要项目的按钮都是禁用的）；左栏提供「生成全部形状」，只给没有形状的区域生成，不覆盖手绘。

**区域几何（正典语义，重要）**：区域是**有形状的地理范围**，据点是区域内的一个位置——
形状是区域的**独立几何**，**不再由成员据点围合推导**（旧实现把"福贵的房子"当成"村子的城墙角"，
且据点一动形状就变形、凸包画不出凹形）。区域新增 `shape`（`mode: auto|manual`、`seed`、
语义参数、顶点 ≤64）与 `parent_id`（不限层嵌套，靠 `parent_id` 链算层级深度，带环检测）。
形状由「成员据点 + 语义参数 + seed」经 `frontend/src/utils/regionShape.ts` **确定性展开**
（可控生成，同参数同 seed 必得同形状，可重放）；手绘编辑顶点后固化为 `manual`，
重新生成需确认覆盖。**几何由前端唯一实现**——AI/Agent 只产出语义参数（受控词表：
自然意象 8 × 聚落形态 6 × 人工构筑 3+），后端与 Agent 不实现几何，避免两份实现漂移。
渲染按层级深度自动算视觉权重（父区域淡虚线如疆域、子区域实线如聚落，选中提亮）。交互层（阶段 3）：左栏区域树按 parent_id 树序缩进（可折叠、行内选父区域），
成环/自指/超深由 `frontend/src/utils/regionHierarchy.ts` 的 `canReparent` 在写入口统一拦截；
顶点编辑支持拖动、双击边加点、右键删点（改动固化为 `manual`）；据点落在所属区域形状外时，
画布与详情面板给警告条——归属以引用为准，不自动改 `region_id`。
阶段 4（后端与 Agent）：写入库路径对 `map_json` 做宽松清理（`sanitize_map_json`：区域顶点收敛为 `[y,x]` 数字对并裁剪 0-100、截断 ≤64，`parent_id` 只收 None/字符串，未知字段原样保留）；`POST /world-maps/{map_id}/regions/{region_id}/shape/generate` 显式参数直接校验、未给时由 LLM 从区域与成员据点描述推断（受控词表约束、越界回退 + 记日志），**只返回语义参数与 seed、不含顶点**（预览不落库，写入仍走 revision CAS）；真人画布区域行有可展开的**形状参数编辑器**（受控词表 + 面积感 + 不规则度滑杆，改动即时重算轮廓写草稿，手绘区域先确认覆盖）与「AI」推断入口（区域需先保存入库，manual 区域先确认覆盖）；Agent 工具 `generate_region_shape`（write：写参数 + CAS，手绘区域需 `overwrite=true`）与 `list_region_shape_presets`（read）；服务端 SVG `/render` 画已入库的区域多边形（父淡子艳、无顶点的区域跳过——服务端不实现几何），点位 JSON 导出随区域原样携带 `shape`。
规格见 `openspec/changes/archive/region-geometry-rework/`（已完成归档），需求见
`.ai-sdd/requirements/region-geometry-rework/discover-2026-09-04.md`。

生图的参考图与 AI 图片链路共用 `services/asset_hub/reference_resolver.py`：调用方优先传**素材库节点 ID**（`reference_asset_ids`），服务端解析为该节点最新版本的本地图片路径，URL/base64 仅作兜底，两者合并去重；解析后的真实数量写入资产中枢血缘参数 `reference_images_count`。

小说文本块支持可选 embedding 索引：`POST /api/v1/novel-sources/{snapshot_id}/chunks/index` 使用现有 EmbeddingService 写入按模型标记的向量，并在 PostgreSQL + 默认 384 维模型下同时写入 `embedding_vec vector(384)` 列（迁移 `036`，仅 PG 执行）。`POST /chunks/search` 返回精确 + 向量混合召回结果，并携带章节与字符偏移；`with_neighbors` 可为每条命中附带前后相邻块作为上下文邻居。检索时，PostgreSQL + 384 维查询向量走 pgvector 数据库级近邻（`<=>` 排序取候选集后再混合打分），其它环境回退精确 + JSON 向量混合；向量不可用时自动退回精确检索。`/novel-world` 真人页面已暴露「建立索引」与「检索证据」入口（来源卡片右侧建索引，模块判断下方为证据检索卡片），`index_novel_source_chunks` 与 `search_novel_source_chunks` 两个 Agent 工具与真人共用同一服务层。

设计原则：

- 素材库和创作项目是中转层，其他功能围绕它们串起来。
- Agent 不只是聊天框，它要能读取上下文、调用工具、记录步骤、沉淀记忆和 Skill。
- Prompt、模型、供应商、参考图、生成日志都要可配置、可追溯。
- 平台采集和下载是素材入口，不应绕开资产入库和血缘记录。
- 面向普通用户隐藏 Tool schema、上下文装配和运行时术语，默认交互从业务目标和可见产物开始。
- 执行证据与最终结果在业务时间线中直观展示，完整技术轨迹按需展开。
- 确定性操作采用 script/service-first 路由，避免用 LLM 重复做检索、搬运、转换和校验，控制 Token 与成本。

内容生产方案是项目编排层的声明式配置，保存在 `CreativeProject.settings_json.production_profile`；它同时声明 `production_family`（`narrative` 或 `content_package`）、`package_type`、最小输入、规划单元和输出适配器。完整叙事方案继续描述推荐阶段、可选阶段、输出和约束，不取代独立的文本、图片、视频、3D、图片编辑或多平台生图工作台；内容包方案则只要求主题、素材或来源链接，进入轻量内容包工作台，不强制大纲、圣经、章节或正文。旧项目按 `project_type` 自动映射到默认方案，新项目可以在创建时选择短剧、故事漫画/童话绘本、科普、平台图文、小说或单镜头实验。导演的可编辑生产计划复用版本化 `ProjectContent(content_type=production_plan)`，通过 `GET/PUT /api/v1/creative-projects/{project_id}/production-plan` 读取和追加版本，并关联项目内容、Asset Hub 素材与创作画布；计划只保存面向用户的阶段、依赖、规划摘要、确认点和版本来源，不保存隐藏推理。Agent Context Pack 会带上当前方案和受限计划摘要，供导演先规划再请求用户确认；导演可把明确选择的计划节点编译为 `TeamComposer` 团队、汇合独立专家 Run，并以依赖分析支持局部重跑，也可通过受限的 `update_creative_production_plan` 工具修改节点的业务可见字段后追加新版本。图片和视频在请求前生成受限、可审计的 `planning_summary`，仅记录意图、提示词、风格、构图、比例、镜头/时长、来源资产、计划节点和预期产物，主动剔除隐藏推理；该摘要随请求进入异步任务、平台事件日志、结果与 Asset Hub 血缘。对话与历史 Run 轨迹会显示计划版本、节点、输入/输出资产、规划摘要、模型和确认点；所有实际生成、下载、发布与删除仍由现有确认机制执行。

外部 Agent 与浏览器/内部 Agent 使用同一能力层：先通过 `/api/v1/ai/capabilities` 发现平台已配置的可用模型，再通过素材上传、生成、任务、事件日志和 Asset Hub 接口完成闭环。外部 Agent 只提交业务输入、模型选择和上下文字段，不读取、不保存、不传入供应商 API Key、SecretId、SecretKey、Cookie 或 Token；凭证仅由平台设置页和服务端连接器管理。`project_id`、`content_id`、`production_profile`、`source_type`、`source_index`、`source_title` 是跨 API 的可选上下文；公网开放前必须增加正式鉴权、作用域、限流、费用和确认策略，开发环境 CORS 不构成安全边界。

AI 来源标记与文件元数据清理是 Asset Hub 上的独立派生操作，不等同于平台采集的“获取无水印资源”，也不等同于图片编辑器的视觉编辑。`POST /api/v1/assets/{asset_id}/provenance-clean` 默认只返回审计预览；确认后对文本隐形 Unicode（零宽/bidi/标签/非字符/空间同形字，参考 `guillaumemeyer/watermarks-remover` Layer A，同时保留 emoji 胶水与连接脚本内的合法 ZWJ/ZWNJ）、常见图片 EXIF/格式元数据（PNG/JPEG/WebP/BMP/TIFF/GIF 等）、视频/音频容器元数据（ffmpeg `-map_metadata -1`）、PDF 核心元数据（pypdf）、OOXML 核心属性（docx/xlsx/pptx 共用 `docProps/core.xml`）、OpenDocument（odt `meta.xml`）以及 EPUB（OPF 内 dc 元数据）生成派生新文件，原文件不覆盖，新资产通过 `derived_from` 血缘回指源资产并写入平台事件日志；请求可携带 `authorized_source` 记录授权来源，`AssetNode` 新增同名字段（迁移 `019`）。审计报告额外返回 `unicode_breakdown`（Layer A 按类型细分：bidi/zwj_family/tag/noncharacter/reserved_ignorable/private_use/space_homoglyph 等）。其余暂不支持的格式只报告审计结果，不宣称完成清理。前端提供两处入口：素材库资产详情「清理元数据」按钮，以及独立页 `/provenance-clean`（顶部导航「元数据清理」）。

合成水印（像素/信号层面，如 Google CtrlRegen / SynthID）属只读审计能力，不做“移除”：`POST /api/v1/assets/{asset_id}/deep-watermark-detect` 只上报检测结果、绝不修改文件。实现上内置一个确定性的 CtrlRegen 式鲁棒性统计检测器（纯 CPU、零 GPU/ML，对图像计算多尺度灰度/频域统计指纹得到 0~1 合成痕迹得分与置信度）；SynthID 检测需运行训练过的神经网络分类器（图片/音频/视频建议 GPU），因此做成可选适配器——默认跳过，仅当显式配置 `YLCRAFT_SYNTHID_DETECT_ENABLED=1` 与 `YLCRAFT_SYNTHID_DETECT_PROVIDER` 时才上报 enabled，避免把 GPU/ML 变成硬依赖。视频载体通过 ffmpeg 抽取若干关键帧做同样的统计检测并平均，返回 `frame_count` 与 `per_frame_scores`。检测结果同时写入平台事件日志（scene=`asset_provenance`，task_type=`deep_watermark_detect`）。文本统计型水印的“最大努力扰动改写”是写作室可选步骤 `prose_watermark_clean`，与本检测无关。

显性可见水印去除是 Asset Hub 上的独立派生操作，针对**画面上肉眼可见**的水印（角落 logo、文字、台标等），目的是在短剧等成片场景消除影响观感的水印：`POST /api/v1/assets/{asset_id}/watermark-remove` 接收 `method`（`delogo` 插值填充 / `blur` 区域模糊 / `crop` 裁剪边缘）与 `region`（预设角落 `top_left/top_right/bottom_left/bottom_right/top/bottom/center` + `inset` 边距，或 `x/y/w/h` 像素坐标），基于系统 ffmpeg（`delogo` / `crop` 滤镜）与 PIL（图片 `blur` 用 `GaussianBlur`）生成派生副本，原文件始终保留，产物带 `derived_from` 血缘并写入平台事件日志（task_type=`visual_watermark_removal`）。本能力与 provenance-clean（隐形/元数据清理）、deep-watermark-detect（只读合成水印检测）互补且互不混淆：它**只处理可见视觉水印**，绝不宣称能移除像素/波形隐写水印。

## 2. 运行时总览

角色先行创建项目时，`POST /api/v1/creative-projects` 可携带 `character_id`。服务层会在同一创建流程建立 `CharacterStoryLink`，并将完整角色卡写入初始大纲；后续大纲生成会保护已绑定角色字段，项目内角色生图继续复用身份基准图、参考图集合并回写 Asset Hub 与项目血缘。
角色卡还记录 `workflow_source`（`extract` / `character_first` / `asset_import` / `unknown`），用于区分小说提取、独立创建和素材导入流程；角色工作区可按该来源筛选，项目同步创建的角色默认标记为 `extract`。

后端入口是 `backend/app/main.py`，应用启动时完成：

1. 加载 `backend/.env`。
2. 初始化数据库。
3. 执行书源规则迁移；平台/创作/视频 Prompt 内置预设由 Alembic 数据迁移一次性入库，应用启动不再改写模板表。
4. 初始化任务队列，Redis 不可用时降级到内存模式。
5. 初始化 `AIService` 和连接器。
6. 注册 `/api/v1/...` 路由。
7. 挂载 `/uploads` 静态文件。

**Windows 部署约束（`--loop` 必填）**：Windows 上启动后端时必须追加
`--loop app.core.win_loop:new_loop`：

```
cd backend && uvicorn app.main:app --reload --port 8000 --loop app.core.win_loop:new_loop
```

原因是 uvicorn 的循环选择：`asyncio_loop_factory(use_subprocess)` 在 `use_subprocess=True`
时返回 `SelectorEventLoop`，而 `--reload` 会置该标志为真；Windows 的 `SelectorEventLoop`
不实现 `create_subprocess_exec`，于是所有需要启动浏览器的功能（Patchright Cookie 获取）
都会以 `NotImplementedError` 失败。`app/core/win_loop.py` 提供的零参工厂恒返回
`ProactorEventLoop` 覆盖该选择，保留 `--reload` 的同时恢复子进程能力。非 Windows 平台无需此参数。
`start.bat` 已内置该参数；`test_win_loop_subprocess.py` 钉住了这条约束。

**AI 调用与事件日志收口（可观测性）**：所有 AI 调用必须走 `AIService` 的三个入口
（`chat` / `generate_image` / `generate_video`，`backend/app/services/ai/service.py`），
由入口统一落平台事件日志（`platform_event_logs`，经 `services/platform_log/service.py:record_event`）：
记录 scene（llm / image / video，可被调用方覆盖）、provider、model、耗时、成功或失败与错误；
`BackendRouter` 内部的多后端降级只算一次调用。业务身份（`project_id`、`ref_id`、自定义场景与标题）
由调用方用 `ai_call_context(...)` 注入；端点已自行写业务事件时用 `suppress_auto_event=True`
抑制，避免重复记账；写日志失败一律 best-effort，不打断 AI 调用本身。
此前事件日志只在各端点手写，未手写的路径（世界地图生图、批量生图、agent 工具、Live2D 等）
完全不可观测——新增 AI 路径时不要回到手写模式。

直连 provider、不经 `AIService` 的路径（如 `services/embedding`、breaker 的 STT）必须自行补记事件，
否则该路径不可观测。

**提示词优化（只润色文字，不生成产物）**：`services/ai/prompt_optimize.py:optimize_image_prompt`
把朴素描述改写成图像模型友好的提示词（构图/光影/材质/风格/画质），可带独立的修改描述，
只输出优化后正文、不生图不落库，经 `POST /api/v1/images/optimize-prompt` 暴露给生图页；
与地图生图提示词优化（`world_map_visual.optimize_map_visual_prompt`，需保留地名与坐标约束）同构但面向通用文生图。

两条**按需生效、不给就完全保持接入前行为**的字段（2026-10-11 动图接入时补齐）：

- **`motion_gif`**：按**多格图**思路优化（`MOTION_GIF_OPTIMIZE_SYSTEM`），而不是按单张图。
  这不是锦上添花而是**修一条逻辑冲突**：动图前端在「已优化」状态下会**停止追加系统技术块**，
  而那些块恰恰含多格图约束。若优化时不把动效类型/格数告诉 LLM，AI 会按静态图思路产出
  「高清立绘、单张 8K」这种描述 —— **既丢多格图要求，又丢技术约束，两头落空**。
- **`reference_images`**：图生图/动图时把参考图**按勾选顺序全传**给视觉模型，让它照着图写
  而不是凭空描述（多模态格式沿用 `content_package_planner.build_outline_messages` 的
  `[{"type":"text"}, {"type":"image_url", ...}]` 约定）。
  仅当所选连接器声明 `support_vision_input=true` 时才真正带上，**不支持时静默降级为纯文本
  而不是报错** —— 用户只是选了别的模型，不该因此整单失败。上限 6 张（图片进 prompt
  显著增加 token 与耗时）。重发载荷只记 `reference_image_count`，**不记 base64**（会炸日志/DB）。

动效写法提示**直接取** `services/image/motion_prompt` 里已有的规则（`_motion_rule_zh`），
保证「优化时说的写法」与「实际追加的系统块」是**同一份来源** —— 两处各写一遍必然漂移。

**任务记录（任务中心）与事件日志是两套**，不能指望自动收口：任务需要业务粒度（一次"地图成图"
算一条，而不是每次模型调用一条），高频 chat 若自动建任务会把任务中心冲垮。长耗时的 AI 操作
用 `ai_task(...)` 上下文（`services/ai/tracking.py`）一次完成「建任务 → 记开始 → 完成或失败 →
进度与诊断」；记账失败一律 best-effort，不影响业务。任务要落 `project_task_records` 需同时满足：
task_type 命中 `PERSISTED_TASK_TYPES` 白名单、payload 带 `project_id`（`services/task_persistence.py`），
否则只存内存、进程重启即失——不落库时会打日志说明原因，新增任务类型记得登记白名单并同步前端
`TASK_TYPE_OPTIONS`。不挂创作项目的任务（如小说下载 `novel_download`，属于书架资产）走
`PERSISTED_STANDALONE_TASK_TYPES` 单独放行，否则因没有 `project_id` 永远落不了库、重启即"凭空消失"。
进程重启后首次恢复持久化任务时会对账：把残留的 `pending`/`running` 收尾为「服务重启，任务中断」，
避免任务中心里出现永远转圈、进度不动的僵尸任务。

**统一重试入口**：`POST /api/v1/tasks/{task_id}/retry` 让任务中心可直接重试失败/取消的任务——
视频与图转 3D 读各自账本的 `request_json` 重建参数后复用生成端点重提交（资产入库、事件与新任务
的行为与手动重新生成一致），绑骨任务与图片任务分别指引到工作台与事件日志 Tab（后者带完整可重放参数）。
**任务详情诊断读取契约**：独立视频 / 图转 3D 账本保存的是供应商原始诊断（`operation` /
`method` / `endpoint` / `http_status` / `response_excerpt`），任务中心消费的是稳定字段
（`external_task_id` / `provider` / `model` / `last_remote_status` / `last_response_excerpt`）。
两者在 `GET /api/v1/tasks/{task_id}` 的读取边界统一归一化：合并 payload/result 诊断，只补齐缺失的
稳定字段、不覆盖已有值，并把 `response_excerpt` 映射为 `last_response_excerpt`。前端不应自行
理解两套存储形状，新增持久任务账本时也只需在这一处接入。
**终态任务收尾契约**：视频 / 图转 3D 的本地账本一旦是 `done` / `error` / `failed` / `cancelled`，
轮询接口应直接返回已存结果，不再请求供应商；失败或取消轮询必须写入 `completed_at`。任务中心详情
对终态但缺少结束时间的旧记录返回未知耗时（`null`），不能拿“当前时间”兜底，否则历史失败任务会
显示成逐日增长的耗时，误导为仍在轮询。
Live2D 的抠图、风格转换与 AI 分层用 `ai_task("live2d_processing")` 记录任务，此前这些长耗时操作
只有 WebSocket 推送、刷新即失。

前端入口在 `frontend/src`，主要分层：

| 层 | 目录 | 职责 |
| --- | --- | --- |
| 页面 | `frontend/src/pages` | 每个业务页面，如 Agent、Story、Assets、Settings。 |
| 组件 | `frontend/src/components` | 复用 UI、布局、Agent Skill 管理等。 |
| API | `frontend/src/api` | 前端请求封装，主要集中在 `index.ts`，Agent 有独立 `agent.ts`。 |
| 类型 | `frontend/src/types` | 前端共享类型。 |
| 状态/上下文 | `frontend/src/context`、`hooks` | 主题、上下文、WebSocket 等。 |

## 3. 后端分层

| 层 | 目录 | 说明 |
| --- | --- | --- |
| API 层 | `backend/app/api/v1` | FastAPI 路由，请求/响应和 HTTP 错误处理。 |
| 服务层 | `backend/app/services` | 业务编排，Agent、创作项目、素材、AI、平台、下载等核心逻辑。 |
| 连接器层 | `backend/app/connectors` | 外部平台或 AI 能力连接器。 |
| 核心基础设施 | `backend/app/core` | 配置、任务队列、WebSocket、通用基础能力。 |
| 数据层 | `backend/app/db/models` | SQLModel 模型。迁移应走 Alembic。 |
| 内置 Skill | `backend/app/skills` | Agent 可加载的文件化 Skill 包。 |

API 层不要承载复杂业务。新增功能优先放到 `services/<domain>`，API 只做参数转换、权限/错误处理和调用服务。

## 4. 核心数据模型

> **明细已拆到 [`data-model.md`](./data-model.md)**（831 行）。这里是导读，
> 改数据模型之前到子文件查具体字段、约束与踩坑记录。

| 小节 | 内容 | 什么时候看 |
| --- | --- | --- |
| 4.1 Agent Runtime | Agent 会话 / 运行 / 工具调用 | 改 Agent 系统 |
| 4.2 创作项目 | 项目 / 内容 / 分镜；含**画布当前形态**、小说源资产与世界提取 | 改创作流、画布 |
| 4.3 资产中枢 | AssetNode / Version / Representation、存储路径约定 | 改素材库 |
| 4.4 AI 配置 | 连接器 / 预设 / 图生 3D / 绑骨蒙皮 / 预览台 / 导演编排 | 改模型配置 |
| 4.5 生图提示词参考库 | 反推 / 画面批注 / 动图合成 / 来源枚举 | 改提示词与图片编辑 |
| 4.6 平台事件日志 | 事件表与连接器健康判定 | 排查连接器 |
| 4.7 用户账号与资源归属 | 账号 / 权限 / 归属过滤 | 改鉴权 |

## 5. 主要模块边界

| 模块 | API 前缀 | 后端服务 | 前端页面 | 状态 |
| --- | --- | --- | --- | --- |
| Agent Center | `/api/v1/agent` | `services/agent` | `/agent`、settings skill 面板 | 主体完成，持续优化体验。 |
| Agent Skill Runtime | `/api/v1/agent/skills*` | `services/agent/skill_*` | `SkillManagementPanel` | OpenSpec 主计划完成。 |
| 创作项目 / Writer Room | `/api/v1/creative-projects` | `services/creative_project` | `/story` | 核心闭环、叙事运行时和 Story Cockpit 已可用；角色提取/同步/项目回流和角色设定上下文注入已完成；候选读取采用“项目最新 + 当前章历史”并有独立错误恢复，仍待外部视觉验收。 |
| 创作画布 | `/api/v1/canvas` | `frontend/src/components/canvas` | `/canvas` | 独立自由画布，已接一级菜单；后端持久化（650ms 防抖 PUT）+ localStorage 兜底、沉浸式 Dock、节点卡内联编辑、选中 HUD、端口变量可视化。**节点库已收口为 7 个入口**（文本/图片/视频/音频/图片处理/平台搜索/媒体选择）；分镜流已落 `POST /api/v1/storyboard/split`（剧本→镜头数组，服务端提示词+容错解析）与 3 列镜头卡网格（角标：镜号/时长/画幅/景别）+ Markdown 分镜表节点：只留一个图片节点（生图内联）、只留一个文本节点 `text`（正文只有 `content`）、视频已接真实生成与图生首帧、音频仅播放引用。形态口径以参考项目 `canvas-oss` 为准（24px 圆角 + 2px 边 + 卡外悬浮标题 + 浅色工具条 + 600px composer），8901 原型不是画布皮来源。详见 §4.2.0。 |
| 旧 Story Maker | `/api/v1/story` | `services/story` | `/story` 兼容入口 | 历史兼容入口，新增能力优先走 creative-projects。 |
| 角色 | `/api/v1/characters` | `services/character` | `/characters` | 已支持字段来源标记（original / ai_inferred / user_edited）、提取来源细分（上传/导入/原创大纲）、角色关系 CRUD/关系图谱、确定性 Prompt 资产包；新角色工作区提供主视图/参考图、立绘版本、编辑/新建弹窗、全屏切换、世界视角切换与生产线回流；小说提取采用两趟扫描/设定卡流程，支持预览确认、原文证据、别名归并候选、增量合并和 Agent 工具；角色库筛选总数与筛选条件一致；`/characters/manage` 已删除。 |
| 素材库 | `/api/v1/assets` | `services/asset` | `/assets` | Asset Hub 统一入口；支持按项目、资产角色和来源阶段追溯项目产物，详情展示归一化项目血缘；数据库中的本地文件字段统一使用项目根相对路径，读取和下载统一经路径解析器。列表无类型且无后置过滤时跨全部资产类型一次分页，有平台/来源/状态/标签/项目等过滤时保留候选语义；版本与主表示各只读一行；前端按参数复用 in-flight 请求。 |
| 资产中枢 | `/api/v1/asset-hub` | `services/asset_hub` | `/asset-hub` | 当前资产事实来源；新建 `AssetRepresentation` 时统一规范化为项目根相对路径，缩略图/立绘使用平台下载 URL，不再写入旧绝对路径。 |
| AI 连接器 | `/api/v1/ai/connectors` | `services/ai`、`services/ai_connector` | `/settings` | 已支持通用配置，仍需 UX 打磨。 |
| 生图提示词参考库 | `/api/v1/image-prompts` | `services/image_prompt_reference` | `/prompt-library`、画布 picker、图片生成 picker | 后端、Agent 工具、独立浏览页、Picker、画布/生图集成已完成；已支持 IMI 三类大集合、双语 Prompt 字段、本地图片缓存、图片优先浏览页、多图详情切换、画布 metadata 持久化和实际生图入库血缘烟测。 |
| 图片生成 | `/api/v1/images` | `services/image`、AI backends | `/image-gen` | 多后端和显式文生图/图生图能力配置可用；真实 provider 结果回流 Asset Hub。 |
| 动图（motion GIF） | `/api/v1/images/motion-gif/*` | `services/image`（`slicing.py`、`motion_prompt.py`、`motion_gif.py`、`motion_gif_service.py`）、`asset_hub/facade.py::create_motion_gif` | `/image-gen` 动图开关 | 把一张多格图（frame sheet）合成为 GIF/WebP/MP4，**不调用任何图像模型**，因此反复调切帧不花钱。三段式：①生成候选（花钱）②切帧预览（免费）③合成（免费）。**一个动图 = 一个 AssetNode**、多格图作为附属 representation。前端已接入，详见下文「动图合成」。 |
| 视频生成工作台 | `/api/v1/videos` | `services/ai/backends/video` + `platform_templates` | `/video-gen` | 独立文生/图生视频、模型选择、视频提示词模板和可恢复任务历史；图生视频可从 Asset Hub 选择图片作为首帧，异步结果由轮询写入 Asset Hub，项目来源额外回链分镜。 |
| 下载/磁力 | `/api/v1/download`、`/api/v1/torrents` | `services/download`、`services/torrent` | `/download` | 本地化方向，不做自建云缓存。 |
| 平台采集 | `/api/v1/crawler`、`/api/v1/bilibili` | `services/crawler`、`services/platforms` | `/crawler` | 统一检索小红书、抖音、快手、B站、微博、公众号、YouTube 与 Telegram（知乎已于 2026-10-01 移除：只有"登记"、无真实采集客户端，选了只能走 yt-dlp 兜底，结果不可靠）；支持详情、显式入素材库和画布媒体选择。有效的平台连接可作为服务端登录态用于搜索/详情，不向浏览器返回 Cookie；B站另提供更丰富的登录态能力。**YouTube / Telegram 免登录**：YouTube 走 **yt-dlp 第三方库**（**不是**我们直调官方接口 —— 直调要 PO Token，两次尝试都被挡：提交 `2de0baa9`「PO Token 也无效」、`2e623366`；**这是全平台唯一的套壳实现**）。⚠️ **副作用：yt-dlp 的 flat 搜索不返回任何日期字段**（实测 2026-10-17：`upload_date` / `timestamp` / `release_timestamp` **全为 None**），所以 YouTube 搜索结果**没有发布时间**。试过逐条拉详情 —— 慢 12 倍（5.3s → 65.9s）且 100% 报错，**已否决**。当前表现是**时间列自动不显示**（列是数据驱动的），不是空列。要真正拿到时间只能把客户端改成直调官方接口，属独立重构。详见 `platform/capability_matrix.md`。Telegram 走 `t.me/s` 网页预览（含**频道内 `?q=` 关键词搜索**）；两者都**不需要**凭证，故 `auth_types` 标 `none`/`telegram` 而非 `cookie`。**Telegram 的登录是独立多步流程**（api_id/api_hash → 手机号 → 验证码 → 可选两步验证密码），走 `/api/v1/telegram/auth/*` 与 `/telegram-login` 页面，**不并进**账号中心的 cookie 流程；登录后额外获得"在已加入的频道里搜关键词 / 列出已加入频道 / 读私有频道"。⚠️ **它不是"全网搜索"** —— `messages.SearchGlobal` 只覆盖已加入的会话，真正跨频道搜要 `channels.SearchPosts`（需 Premium 且按 Stars 计费，本项目不做）。**未实现平台一律显式报 501，不得静默返回空**：判据是 `services/platforms.supported_platforms()` 注册表（不要维护第二份名单）。`/crawler/search-enhanced` 早有此守卫，但 `/crawler/search`（画布 platform_search 节点 + 博主中心"作品搜索"走它）**漏了**，导致选到未实现平台时返回 `HTTP 200 {"results":[],"message":"找到 0 条结果"}` 而非 501——2026-10-01 补齐，两个端点现在行为一致。**Cookie 格式规范化收在公共基类**：`PlatformConnection.cookie_content` 存的是 Netscape 文件格式（含 `# Netscape HTTP Cookie File` 注释头、字段制表符分隔），**不能直接放进 HTTP `Cookie` 头**（HTTP 头值禁止换行/制表符），因此由 `BasePlatformClient.header_cookie()` 统一用 `CookieManager.extract_raw()` 规范化，并在 `_init_http_client` 强制覆盖注入——单个平台客户端即便写回原文也会被纠正。历史上该处三种写法并存（番茄 `normalize_cookie(...)` 正确、B站与小红书直接赋原文均导致 API 模式全量请求失败），故不再留给各平台自行实现。 |
| 采集：多图图文的储存结构 | 同上（`POST /api/v1/crawler/import`） | `services/crawler/service.py::_import_image_collection`、`_upgrade_to_collection` | `/crawler` | **多图图文按"集合 + 子图"两层入库**，不再只存一张封面（此前图集里的其它原图会全丢）。容器是 `AssetType.COLLECTION`，每张图一个 `IMAGE` 子节点挂在 `parent_id` 下，子节点用 `metadata.remote_url` 指向远端原图；判据 `is_multi_image_post()`（多图**且**无视频——有视频的多图是"视频+封面图"，不是图集）。用 `parent_id` 而非 `RelationType.CONTAINS` 关系表表达层级，避免同一信息存两份。采集阶段**只存 URL 不落盘**，用户点下载时再下载。**导入必须带 `owner_user_id`**：素材库列表按 owner 过滤，owner 为 NULL 的记录普通登录用户看不到（实测表现为"导入返回成功但素材库一直空的"），故 `crawler/import` 注入 `get_authenticated_principal_optional` 并逐层透传。**去重命中旧记录时要升级**：用户在「去水印解析」页解析会先建一条同 `source_url` 的单节点记录，之后导入若直接命中它并跳过，集合结构就永远建不起来——现在命中且判定为多图图文时，就地改成 COLLECTION（保留原 id，避免画布引用与发布记录失效）并补建缺失子图。 |
| 用户查询（抖音 / 小红书 / X / YouTube） | `/api/v1/users/*` | `api/v1/users.py`、`services/platforms/{douyin,xiaohongshu,twitter}/` | `/platform-users`、`/my-platform-data` | 统一形状覆盖多平台的**用户搜索 / 用户资料 / 作品列表 / 查自己**，前端共用面板、按 `platform` 切换（B站仍走既有 `/bilibili/up/*`）。**平台差异必须记住**：抖音用户搜索走 `discover/search`（`search_channel=aweme_user_web`，**channel 与路径一一绑定**，传给 `general/search/single` 无效），用户资料/作品列表用 **`sec_uid`**（数字 uid 打开是空页面）；小红书用户搜索是 **POST + JSON body**（`search/usersearch`，需自造 `search_id`），资料在 `user/otherinfo`，**粉丝数在 `data.interactions[]` 里**（`basic_info` 没有）。**小红书所有 API 必须签名**（`xhshow` 纯 Python，依赖 cookie 的 `a1`）；抖音当前实测不需要签名。**抖音 UA 版本很关键**：Chrome/120 会让 `aweme/post` 返回**空 body（HTTP 200）**，Chrome/154 正常——空 body 与 403 都要报成"被拒绝"而不是"没有数据"（否则风控失败会被静默吞成"该用户没有作品"）。合集见 `docs/platform/{DOUYIN,XIAOHONGSHU}_GUIDE.md` 与 `docs/research/user_api_cross_validation.md`。⚠️ **「内容搜索」页不放「用户」tab（2026-10-10 定，2026-10-11 补 X）** —— 搜人**只走「博主中心」一个入口**（那边有粉丝数/头像/简介/作品，内容页那个 tab 是重复入口且没有详情）。已移除：微博 / 快手 / **X**；**保留** B站 / 抖音 / YouTube（它们的 `search_type=user` **真的能用**，实测有结果）。⚠️ 判断依据是"**该平台 `search()` 有没有消费 `search_type`**"：B站 有 `if search_type == 'user': return self.search_users(...)` 路由，而 **X 的 `search()` 只看 product** → 实测返回 **0 条**（同一关键词下综合/最新/媒体都正常）。**不能一刀切全删。** |
| 采集：微博 | /api/v1/crawler/search{,-enhanced}?platform=weibo\|wb | `services/platforms/weibo/` | /crawler | 微博**必须走浏览器**，但原因与小红书不同：小红书要 **X-s 签名**，微博要 **Service Worker 上下文**。实测所有 httpx 直连方案都返回 ok=-100（直连 / 换访客 Cookie / 补 _T_WM·MLOGIN·XSRF / 换 UA / 加 sec-fetch 头 全部失败），而 sk debug 捕获显示 rom_service_worker=True —— 微博注册了 SW（m.weibo.cn/）由它代理请求并注入 httpx 复现不了的上下文。**真实浏览器里连登录都不需要**（ok=1, total=870）。所以走 Patchright + SessionPool，在页面上下文里 etch；_get_session 必须等 **9s** 让 SW 注册完成，太短会退化成无 SW 路径。搜索端点 `GET /api/container/getIndex?containerid=100103type={1综合\|61实时\|60热门\|64视频}&q={关键词}&page_type=searchall&page=N`，**关键词直接拼在 containerid 里**。**翻页有硬限制**：page=1 正常（约 9 条正文），page=2 返回 173 字节 HTML 错误页（真翻页依赖 since_id 游标）——所以翻页失败**不整体报错**，第 1 页数据有效（一开始抛错导致用户连第一页都看不到）。**图片取原图有规律**：pics[].large.url 是 /mw2000/，original_pic 是 /large/，**文件名 pid 相同** → 把尺寸段换成 /large/ 即得每张原图（实测 large 1.88MB vs mw2000 962KB）。**下载不需要 Cookie**（httpx 直连 200）。视频在 page_info.urls.mp4_720p_mp4 等，按 720p→hd→ld 取最高。平台别名 **wb 必须注册**（前端「内容搜索」页用的就是 wb）。详见 `docs/research/weibo_twitter_api.md`。 |
| 采集：推特/X | `/api/v1/crawler/search{,-enhanced}?platform=twitter\|x\|tw` | `services/platforms/twitter/` | `/crawler` | **优先纯 HTTP（GraphQL），失败才回退浏览器 DOM**。早前我记录过「四种直连方案全失败、404 是 queryId 失效」——**那个归因是错的**：真正原因是**缺 `x-client-transaction-id` 请求头**（twscrape `queue_client.py` 与 Scweet `transaction.py` 都明确记录「没有这个头就 404」）。补上它 + `auth_token`/`ct0`（domain=`.x.com`）后，`SearchTimeline`（queryId `hyPfJYJ_XAtDYoslQc-Rgg`）实测 **HTTP 200**：要 20 条→20 条(9.1s)、要 50 条→50 条(19.3s)、cursor 翻页 4 页 85 条，**全程不开浏览器**。**transaction-id 生成**（`xclid.py`）：抓 `x.com/tesla` → 解析 JS bundle → `load_keys()` → `XClIdGen(vk, anim).calc(method, path)`；复用 twscrape 的解析/计算，但**不用它自带的 `XClIdGen.create()`**（那个内部用动态 UA `"@chrome"`，实测本机报 `ConnectError`；固定 UA 抓页面正常）。404 时**清缓存 + 重新生成 + 重试一次**（twscrape 同款策略）。**仍需登录**：「不用浏览器」≠「不用凭证」，必须有 `auth_token`+`ct0`；凭证失效时报可操作错误（去账号中心登录），**不返回「0 条结果」**。⚠️ **crawler 层不要再把 twitter 放进 BROWSER_ONLY** —— 否则 `BasePlatformClient` 会在 `search()` 之前为注入 cookie 而**白起一个浏览器**（实测看到 9 个 chrome 进程，而 HTTP 路径根本不需要）。DOM 路径（`search_dom.py`）保留为回退：它受推特**虚拟列表**限制（滚动回收离屏节点），只能「边滚边收集」——曾因此只有 9 条，修好后要多少给多少。⚠️ **勘误（2026-10-11）**：此处原写"`views`（浏览量）GraphQL 拿不到，留 0 不编造"——**那个结论是错的**：`views` 就在**顶层** `t["views"]["count"]`（字符串），只是**不在 `legacy` 里**（当初只翻了 legacy 就下了结论）。各接口**给不给不一样**：`TweetDetail` 有、`HomeLatestTimeline` **原生也有**（54/54 有键）、`SearchTimeline`/`UserTweets`/`Likes` **没有**。⚠️ **不要为补齐而逐条调详情**（一页 20 条 = 多 20 次请求 + 限流风险，用户明确反对）。`quote_count`/`bookmark_count` 也在 `legacy` 里（官方那排数字共 5 个，见 `platform/capability_matrix.md`）。图片原图按 `?name=orig` 推导。详见 `docs/research/weibo_twitter_api.md`。 |
| 采集：共享浏览器会话与结果缓存 | 同上 | `services/platforms/session_pool.py`、`services/platforms/xiaohongshu/cache.py` | `/crawler` | 小红书搜索必须走浏览器（接口需 `X-s`/`X-t` 签名，签名函数是混淆 JS 且跨域调用 406），单次成本 15~20 秒（开浏览器 2~3s + 预热首页 6s + 开搜索页 5~10s）。**两层缓存**把"翻页/切回"从 16 秒降到 0.4 秒：①结果缓存按 `平台+连接+关键词+类型+页码+每页数` 索引、TTL 10 分钟；②`SessionPool` 按 `平台+连接` 复用同一个 `BrowserContext`，**预热只做一次**，空闲 15 分钟回收。连接 ID 必须参与缓存键（不同账号结果不同）。两个易错点已钉测试：缓存必须加在共享入口（只加在自建浏览器分支会因实际走注入页分支而完全失效）；客户端退出时**不得**关闭已入池的会话（会关死复用中的会话，下次报 `TargetClosedError`）。 |
| **前端公共：内容列表列库** | — | `frontend/src/components/content-columns/index.tsx` | `/crawler`、`/my-platform-data` | **2026-10-11 抽出、2026-10-14 覆盖查询页**。每一列是**独立工厂**（`coverColumn` / `titleColumn` / `platformColumn` / `authorColumn` / `timeColumn` / `userInfoColumn` / `wechatAccountColumn` / `wechatArticleColumn` / `actionsColumn`）+ 通用组合 `contentColumnsList`。⇒ 「我的数据」与「查询」页现在是**同一批列实现**，改一处两处生效。⚠️ **设计原则：抽象公共组件 ≠ 把个性抹平** —— 列库只提供**默认值**，个性由调用方**覆盖/传入**。第一版把个性写死（固定 64×84 封面、默认「内容」标题），用户发现后要求"我们是一个抽象的公共组件，然后各平台要有个性化"。故列工厂均带 `opts`（如 `coverColumn(ctx, { fluid: true })`）。⚠️ **哪些列显示要「看数据」而非按 `searchType` 猜**：实测 B站 live/user 的解析器**没有** `create_time`、公众号「账号」没有而「文章」有 ⇒ 同平台内部就不一样，只能 `rowsHave(results, 'create_time')` 让**数据决定**列的显示。⚠️ 各页注入自己的差异（`ColumnCtx`）：`proxyImage`（查询页小红书 `imageView2` 特判）、`platformInfo`、可拖拽 `colWidths`/`wrapTitle`、`stripHtml`。 |
| **前端公共：内容详情抽屉** | — | `frontend/src/components/platform-detail/` | `/crawler`、`/my-platform-data` | 公共详情抽屉（`PlatformDetailDrawer`）+ 媒体区（`PlatformMediaView`）+ 评论面板（`CommentPanel`，含子回复）。**2026-10-14 查询页 1237 行手写抽屉也换成它** —— 评论/子回复/媒体预览现在两边同源。⚠️ **B站不在此列**：弹幕/字幕/数据是其**专属能力**，继续走 `components/bilibili/VideoDetailDrawer`，用户明确要求"B站是单独一套"。 |
| 内容发布 | `/api/v1/platforms/{conn_id}/publish`、`/api/v1/creative-projects/{project_id}/publish-to-fanqie` | `services/platforms/fanqie` | `/publish`、项目 Story 页 | 当前通用发布页只公开已验证的番茄章节草稿保存：需指定后台已创建的书籍、卷和章节目标，并可先 dry-run 预检；视频、图文等其他平台发布尚未接通，不在 UI 中伪装为可用。 |
| 小说/书源 | `/api/v1/novels`、`/api/v1/book-sources` | `services/novel`、`services/reader` | `/novel-*` | 可作为创作素材源。全本下载已任务化（`novel_download`，落 `project_task_records` 并可在任务中心停止）：本地章节目录是事实来源，重下会**跳过已有章节**（断点续下，只抓缺失的）；已下载索引按**实际成功**的章节记账，熔断或失败不虚报，可用 `POST /novels/local-sync` 按磁盘文件重算索引（下载被中断、进程重启后无需重下）；抓取连续失败到阈值即熔断并上报首个真实错误（如反爬 403），不再让用户干等几百章；阅读器本地优先，本地没有该章才回退在线。 |
| 小说来源 → 世界提取 | `/api/v1/novel-sources`、`/api/v1/world-extraction-runs`、`/api/v1/world-maps`、`/api/v1/projects/{id}/world-entities`、`/api/v1/creative-projects/from-novel-source`、`/api/v1/creative-projects/{id}/world-extraction/start` | `services/novel_source` | `/novel-world`、`/story`（圣经/世界 → 生成世界设定候选）、`/novel-bookshelf`（每本小说提取世界） | 多来源入口共用同一套逐域提取/证据/候选/写入管线：TXT 上传、书架章节导入、创作项目大纲（`world-extraction/start` 序列化大纲为来源文本）、来源快照直接建项目（`from-novel-source`）；十一个域提取、证据预览与确认写入项目；可选向量索引与混合检索（PostgreSQL 下 pgvector 近邻）、跨域调和与语义矛盾检测、完本来源派生项目（改编/续写/同人，原作正典只读分层）、结构化世界地图编辑（区域/据点/路线 + SVG 预览）、类型化独立实体与关系（`world_entities`/`world_entity_relations`）已接入页面和 Agent 工具。 |
| 任务中心 | `/api/v1/tasks` | `core/task_queue` + 媒体任务账本 | `/tasks` | 聚合通用队列、下载、独立视频生成及图生 3D 持久化记录；可查看诊断字段与失败原因，并对未终态的独立媒体任务进行状态级取消。页面改为三 Tab：任务 / 事件日志 / 运行日志。 |
| 平台事件日志 | `/api/v1/logs` | `services/platform_log` | `/tasks`（事件日志 Tab） | `platform_event_logs` 审计流：image/video/model3d/llm 生成结果统一落账（含脱敏摘要与耗时）；`GET /logs` 筛选分页、`GET /logs/{id}` 详情、`POST /logs/{id}/retry` 失败重发（`retry_payload_json` 精确还原 + `retry_of`/`retried_by` 追溯链）；`GET /logs/runtime` 读取滚动文件日志。 |
| 字幕/BGM/剪辑 | `/subtitles`、`/bgm`、`/clip*` | 对应 services | 对应页面 | 辅助内容生产。 |
| 图转 3D 工作台 | `/api/v1/model-3d` | `services/model3d` | `/model-3d` | 配置驱动连接器、持久任务、轮询下载、Asset Hub 血缘、GLB 优先与 ZIP 解包、PreviewImageUrl 缩略图均已落地；新增绑骨蒙皮（`capability=rigging` + `POST /rig`，仅绑骨/预设动作，回流打 `rigged`/`animated` 标签）；真实供应商 GLB 验收待完成。 |
| 3D 模型查看器 | `/api/v1/assets/{id}/download`、`/files/{filename}` | `Model3DViewer` | `/assets` 详情、`/model3d-viewer/:assetId` | GLB/GLTF/OBJ 渲染、渲染模式、灯光、视角对齐、包围盒、拓扑角标、键盘平移、独立全屏页已完成。 |
| 远程对象存储 | -（服务内部调用） | `services/cos_storage` | 设置「密钥配置」Tab | 腾讯云 COS 手写签名上传；密钥入库 `system_settings`；供 Agnes 图生视频生成公网 URL。 |
| Live2D/旧 3D 工具 | `/live2d`、`/3d`、`/models` | 对应 services | 对应页面 | Live2D 支持上传、角色或 Asset Hub 图片创建草稿，处理配置、分层、绑骨、动作和 VTS 配置包导出；它不替代独立图转 3D 工作台，也不将当前配置包误称为官方 Cubism 编辑器产物。 |

完整接口列表见 `docs/architecture/API_SURFACE.md`。

## 6. 接口总览与维护规则

当前接口事实来源：

- 路由注册：`backend/app/main.py`
- API 路由：`backend/app/api/v1/*.py`
- B 站专属路由：`backend/app/services/platforms/bilibili/routes.py`
- 接口清单：`docs/architecture/API_SURFACE.md`
- 机器可读清单：`docs/architecture/api_surface.json`

当前统计（2026-09-14，由 `tools/generate_api_surface.py` 重新生成后核对）：

- Router mounts: 53
- Endpoints: 678
- Public schema endpoints: 677
- Hidden compatibility endpoints: 1

接口变更后，AI 必须做五件事：

1. 更新代码里的路由、schema、服务实现。
2. 更新测试或至少说明未覆盖风险。
3. 运行或等价更新 `python tools/generate_api_surface.py`，提交 `docs/architecture/API_SURFACE.md` 和 `docs/architecture/api_surface.json`。
4. 人工检查接口语义：生成清单只能说明“有什么路由”，不能说明“为什么这样设计”。
5. 如果接口影响模块职责、数据流、前端工作流或 Agent 可调用能力，同步更新本文对应章节、领域文档和 OpenSpec task。

Agent Tool / Skill 变更按内部 API 处理：工具名称、输入输出 schema、risk level、授权策略、匹配规则变化时，必须同步测试、`docs/agent/agent-skill-runtime.md` 和必要的总架构说明。每次新增平台功能或新增/修改 HTTP API 时，还必须检查并更新受影响的 API-facing Skill（至少是 `.agents/skills/ylcraft-creative-workflow/` 的 `SKILL.md`、流程参考或脚本）；外部 Agent 的 Skill 只能描述 API 调用与业务参数，不能要求或暴露平台供应商凭证。

## 7. OpenSpec 当前状态

状态更新时间：2026-12-05。当前活跃 6 个 change、已归档 42 个、主 specs 34 个；下表活跃行按实测勾选数统计（`- [x]` / `- [ ]`），归档行保留历史说明。完整列表见 `openspec/changes/`。

### 活跃 change（2026-12-05 实测勾选数）

| Change | Done | Pending | 说明 |
| --- | ---: | ---: | --- |
| `canvas-to-ylcraft` | 8 | 24 | 本体画布形态迁移主战场。Phase 0 / Phase 1 完成（10 批 16 commit，全本地未推）；Phase 2 Agent 双运行时、Phase 4 收口未开工；Phase 3 分镜流已落拆分端点 + 镜头卡网格 + 分镜表（任务 23/24/25），整组重跑与镜头统计（26）、Phase 3 画面验收（29）未做。待办：编辑弹窗族（蒙版/切分/多角度/裁剪/放大）、角标、对比查看、版本记录、连线可选中删除、starter 模板迁移、音频生成（需先补 TTS backend）。2026-12-05 的「按 8901 原型换皮」已整批回退，只保留三处真 bug 修复。 |
| `canvas-media-input` | 8 | 21 | 参考图/首帧图统一走 `services/media_inputs.py`（transport=auto/base64/url）。已完成：解析器 1.1 / 1.3、反推 skill 全链（Phase 7，whole/style/layout + 12 维框架，容器内三模式回归通过）。未做：生图链路接入（Phase 2）、视频链路接入（Phase 3）、结果落地 preview_url（Phase 4）、画布引用收口（Phase 5）、设置页三选一（Phase 6）、两供应商×两来源×四入口验收（Phase 8）。 |
| `3d-rigging-digital-human` | 14 | 3 | 绑骨蒙皮方向，主体已落地，剩收尾验收。 |
| `unirig-local-rigging-service` | 3 | 10 | 本地绑骨服务，刚起步。 |
| `triposr-connector-migration` | 10 | 1 | 连接器迁移，接近完成。 |
| `fanqie-publisher` | 38 | 2 | Cookie、书籍、热榜、统计、项目绑定、本地发布预检、草稿发布和 Agent 工具完成；仅剩真实测试章、作家资料/章节/收益抓包与集成联调。 |

### 已归档（保留历史说明）

> 下列 change **均已归档**（归档目录名带完成日期前缀，如 `archive/2026-09-12-image-prompt-reference-library/`）。
> `Done` / `Pending` 是**归档当时的勾选数**，不代表当前待办；未勾项的处置理由写在该行说明里。

| Change | Done | Pending | 说明 |
| --- | ---: | ---: | --- |
| `archive/agent-skill-package-runtime` | 56 | 0 | Skill Runtime 主计划完成并归档。 |
| `archive/agent-center-multi-agent-runtime` | 114 | 0 | 上下文、工具循环、父子 Run 和专用场景协调 MVP 完成；不代表自主 Supervisor 已完成。 |
| `archive/agent-supervisor-subagent-runtime` | 30 | 0 | 已归档。Supervisor/Worker 主链、声明式团队组合与 Writer Room `team` 模式全部落地；收尾的 CutClaw/文案审计、测试补强与外部浏览器 smoke 已完成。仅存一处如实标注的运行验证缺口：Writer Room `team` 模式本身尚未在真实项目上跑过（已写入归档注记）。 |
| `archive/agent-team-composition` | 21 | 2 | 已归档（21/23），落地 capability `agent-team-composition`（8 条需求）。本轮补齐：`AgentScope.enter_scope()` 接缝与 `AgentService` 的 per-session 状态接线（1.2，把隔离从"约定"升级为"结构保证"）、压缩请求携带显式 `system_prompt_ref`/`tool_schema_ref`（4.3）、per-role 声明的授权溯源写入委派任务上下文并随子 Run `context_json` 一次落库（2.4 前半）。两项未勾且**前置不存在**：`4.2` plan/batch 模式（全库 0 命中，约束当前空洞成立）、`2.4` 后半能力变更走草稿审批（团队模板是仓库内 YAML，变更走 git 评审，`api/v1/agent.py` 无模板写入端点）。**归档前按事实收窄了 delta spec 三处过度声明**（原 `Capability Provenance And Approval` 的审批路由、`Mode switch preserves catalog`、persona/plan-mode 实例化），避免主 spec 长期宣称不存在的能力。 |
| `archive/content-package-workspaces` | 20 | 1 | 已归档（20/21），落地 capability `content-package-workspaces`（6 条需求 / 17 场景）。已落地：六种类型的契约 schema（四种 API-only）、五个平台适配器 + 输出端点（`outputs[]`，按方案声明的 `output_adapters` 出）、条目级重试与 stale 语义、可复用 `ContentPackagePlanner`（从 `outline_service.py` 提取，`generate_outline` 变 39 行兼容委托）、导演计划按族使用各自阶段词表、6 个内容包 Agent 工具、绘本页序可调、两个共享展示组件、批量生图端到端实测（免费后端 Agnes；事件日志 + Asset Hub + 逐条溯源 + 独立重生成）。**唯一未勾项 `#16`**：其"独立草稿绑定项目"无实现对象（`content_package_drafts` 全仓 0 命中），已写明前因后果后归档。**归档前按事实收窄了 delta spec 的 5 处过度声明 + 1 处范围夸大**（素材规划未消费、文章包/轮播包包级字段未生成、批量无逐条勾选、任务中心只对异步供应商成立、共享服务范围）。详见 §4.4.6。 |
| `agent-center-conversation-workbench-redesign` | 15 | 0 | 对话优先双栏、内联轨迹、局部失败隔离和 Error Boundary 已完成；健康后端下的真实多轮恢复作为外部验收记录保留。 |
| `archive/agent-center-thread-runtime-refactor` | 49 | 0 | thread runtime 重构完成并归档。 |
| `archive/agent-center-hermes-mvp` | 11 | 0 | Hermes 风格记忆/运行思路 MVP 完成并归档。 |
| `archive/creative-character-portrait-system` | 62 | 0 | 角色立绘主计划完成并归档，仍可体验优化。 |
| `archive/creative-novel-writer-room` | 52 | 0 | Writer Room 任务清单完成并归档。 |
| `archive/drop-legacy-assets-final` | 24 | 0 | 旧资产清理计划完成并归档。 |
| `creative-project-closed-loop` | 97 | 1 | 角色提取/同步/项目回流和真人/Agent 双入口已完成；仅保留真实可用生图后端的人工闭环验收，不能以模拟或旧任务替代。 |
| `archive/creative-project-optimization-roadmap` | 43 | 0 | 创作项目优化路线完成并归档。 |
| `archive/creative-project-continuity-facts` | 20 | 0 | 连续性候选、锁定事实、上下文摘要、冲突检查和段落候选重写完成并归档。 |
| `archive/creative-project-infinite-canvas` | 89 | 0 | 独立创作画布、端口契约、运行 trace、素材/提示词集成完成并归档。 |
| `creative-project-narrative-runtime` | 48 | 0 | Phase 0-7 完成：叙事后处理、Context Pack、伏笔台账、叙事图谱、Story Cockpit、Skill 路由、受控运行和跨模态血缘已落地。 |
| `creative-project-writing-guardrails` | 8 | 1 | preflight、方法包、Story 点击前检查和方法选择已完成；仅剩外部 Chrome/Patchright 验收。 |
| `fanqie-publisher` | 28 | 7 | Cookie、书籍、热榜、统计、项目绑定、本地发布预检、草稿发布和 Agent 工具完成；仅剩真实测试章、作家资料/章节/收益抓包与集成联调。 |
| `image-prompt-reference-library` | 50 | 1 | 本地优先同步、双语/多图、图片缓存、筛选、画布和生图集成完成；仅剩完整人工验收。 |
| `story-production-desk` | 9 | 0 | Story 生产台及桌面/移动布局验收完成。 |
| `story-video-shot-production` | 12 | 1 | 项目感知视频请求、持久任务恢复、Asset Hub 回流和分镜回写完成；仅剩真实视频供应商验收。 |
| `ai-video-workspace` | 7 | 2 | 独立视频工作台的持久任务、刷新恢复与 Asset Hub 闭环已完成；待补供应商能力约束和真实供应商验收。 |
| `task-observability-diagnostics` | 33 | 0 | 已完成：任务诊断基础与详情事件时间线、图片异步生图接入、视频/3D 自有任务账本接入 `/api/v1/tasks` 聚合，统一重试入口 `POST /api/v1/tasks/{task_id}/retry`（视频/图转 3D 按账本 `request_json` 原参数重提交），Live2D 抠图/风格转换/分层补任务记录（`live2d_processing` 可持久化）。 |
| `platform-event-logging` | 40 | 0 | 任务中心三 Tab（任务/事件日志/运行日志）、`platform_event_logs` 表与 `/api/v1/logs`（列表/详情/runtime/retry）、滚动文件日志、图片生成失败落账与跨 image/video/model3d/llm 通用重发已完成；调用类事件已统一收口到 `AIService` 三个入口，端点层与收口重复的 12 处手写 `record_event` 已删除（`ai_call_context` 承载 `project_id`/`ref_id`/`scene`/`task_type`/`retry_payload`，端点自写业务事件时可用 `suppress_auto_event` 抑制）。失败链路已完成端到端核对：事件日志可见 failed 事件与可重放参数、运行日志含 provider 原始输出（`[ERROR] [OpenAISDK-Image] ...`）、`POST /logs/{id}/retry` 可重发且 `retry_of`/`retried_by` 追溯链双向闭合。 |
| `database-migration-convergence` | 11 | 11 | 启动/Agent 请求路径的隐式 DDL 已切断，空库与旧远程形态演练通过；当前 Alembic 链继续到 `017_add_platform_event_logs`，为视频、图转 3D 持久任务和平台事件日志提供显式升级路径。 |
| `novel-source-world-project` | 49 | 1 | 最小闭环已落地并扩展：来源快照/章节/文本块/提取运行/世界候选/世界地图/类型化实体/类型化关系八张表（迁移 `032`/`037`）、多来源入口（TXT 上传、书架章节导入、创作项目大纲 `world-extraction/start`、来源快照直接建项目 `from-novel-source`）、逐域模块检测、十一个域提取与证据校验、候选预览与确认写入；可选向量索引与混合检索（含邻域扩展，PostgreSQL 下走 pgvector 数据库级近邻、其它回退 JSON 向量混合）、跨域调和与语义矛盾检测、受影响事实传播、候选 merge、完本来源派生项目（原作正典 `source_canon` 只读分层，Context Pack T0 已分层注入）、类型化独立实体与关系（`WorldEntity`/`WorldEntityRelation`，含派生复制）、Leaflet 世界地图工作台与 SVG 渲染、地图 AI 生图风格化（结构化地图 → prompt → 生图链路）、连载增量变更展示已完成并接入 `/novel-world`、`/story`、`/novel-bookshelf` 与 14 个 Agent 工具。待办：真实浏览器/Agent E2E 验收。 |

## 8. 文档更新协议

每个 AI 开发完成后，不需要把所有历史 devlog 重新读一遍，也不需要新增一篇冗长流水账。按改动类型更新：

| 改动 | 必须更新 |
| --- | --- |
| 新增/删除/改语义 API | `docs/architecture/API_SURFACE.md`，必要时更新本文模块说明。 |
| 模块边界变化 | 本文第 5 节。 |
| 数据模型变化 | 本文第 4 节 + Alembic 迁移说明。 |
| Agent/Skill 行为变化 | `docs/agent/agent-skill-runtime.md` 或 Agent 相关架构段落。 |
| 创作项目流程变化 | `docs/guides/creative-project-loop.md` + 本文第 4.2/5 节。 |
| 阶段性长任务交接 | `docs/devlog/YYYY-MM-DD_topic.md`，但 devlog 只是历史，不是默认必读入口。 |

## 9. 已知治理问题

- 根 `README.md` 和部分旧中文文档在当前终端输出中存在编码显示异常，后续可单独做编码治理。
- 前端 `frontend/src/api/index.ts` 很大，长期应按领域拆分，但当前不要为了“好看”做无关大重构。
- 旧 `/api/v1/story` 与新 `/api/v1/creative-projects` 并存，后续应继续收敛。
- 旧素材 `/api/v1/assets` 与新资产中枢 `/api/v1/asset-hub` 并存，闭环功能应明确选择主事实来源。
- `docs/devlog/` 只保留必要交接记录，不应成为每次接手必读包。
### Async project image task recovery

The `/story` workbench stores project/content stage, prompt, model, reference images and lineage in the image task payload. Project-scoped async image tasks are mirrored to `project_task_records`; the in-memory queue remains the execution cache. After a refresh, project switch, or API process restart it queries `/tasks` with `project_id`, `task_type=image_generation`, `active_only=true` and `include_detail=true`, rebuilds the latest pending task context, and resumes `/images/tasks/{task_id}` polling without submitting a duplicate generation request. A remote `done` response is not sufficient to mark a project image task done: each local output must be written to Asset Hub and linked to the project as `generated` / `derived_from`; incomplete finalization is terminal `failed` with an auditable task event. Task payloads remain omitted from the default lightweight task list, including when a project filter is used without `include_detail=true`.

### 内容包条目字段

内容包 item 统一保存标题、展示文本、图片/视频提示词、状态、资产引用和来源引用；`knowledge_cards` 额外使用 `fact`、`source`、`source_url` 保存可核验事实与来源占位，绘本/漫画等类型不显示这些字段。

`index` 是**页序**，不是任意元数据：编辑器提供「上移 / 下移一页」，保存时由表单数组顺序重算 `index`（`handleSaveContentPackage`），适配器据此排布（`asset_bundle` 的 `prompts.tsv` 按 order、`pdf_ebook` 按页序分页）。因此调整顺序即调整出图与导出顺序。已保存的条目带着自己的 `id` 移动，所以**换序不会让引用它的平台输出失效**（`source_item_ids` 仍指向同一批条目）。当前**没有可视化排版编辑器**（每页选模板、调整图文位置）；`layout` 仍是内容包 profile 的可选阶段，尚未实现。
