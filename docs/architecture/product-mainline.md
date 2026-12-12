# 产品主线（明细）

> 从 [`YLCRAFT_SYSTEM_ARCHITECTURE.md`](./YLCRAFT_SYSTEM_ARCHITECTURE.md) 拆出，
> **正文原文未改**（2026-12-12）。主文件只保留导读索引，避免「接手必读文档」
> 超出项目红线（≤25 KB）。

---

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

