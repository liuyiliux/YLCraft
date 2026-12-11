# 2026-12-09 分镜流：拆分端点 + 3 列镜头卡 + 分镜表（Phase 3 / 任务 23-25）

## 结论

画布上「文本节点 → AI 拆镜」从**一串竖排文本节点**变成**3 列镜头卡 + 一张 Markdown 分镜表**；
拆分逻辑从「前端拼提示词 + 前端解析 JSON」搬到后端独立端点。整组重跑/统计（任务 26）未做。

## 形态决策（用户拍板）

1. 本轮只做到「镜头卡出画面」，不含整组重跑与统计。
2. 分镜表用**文本节点 + Markdown 表格**，不新建只读表格节点类型。
3. 镜头卡**复用图片节点**（`metadata.shot`），不新增节点类型 —— 守住「只留一个图片节点」。

## 后端

- 新路由 `backend/app/api/v1/storyboard.py`，挂载 `/api/v1/storyboard`（`main.py`）。
- `POST /split`：服务端拼提示词 → `AIService.chat` → 服务端容错解析 → 结构化 `shots[]`。
  模型被要求直接产出 `duration`（秒）/`resolution`（画幅比）/`framing`（景别），这是角标的数据来源。
- 解析容错（都实测过）：```json 包裹、前后解释文字、中英文键名、**省略外层 `[]` 的连续对象**（qwen3.8-27b 的真实输出）、
  全角冒号、`duration=0`/非正数视为没给、「大特写」不被「特写」抢。
- 失败两类，都不返回半套：上游失败带上游错误；解析不出 → 「模型没有返回可识别的分镜…」。
  日志落 `ProjectGenerationLog`（scene=creative_canvas / stage=ai_split），能回看真正发出去的提示词。
- 单测 `backend/tests/test_storyboard_split.py` 11 条。

## 前端

- `api/index.ts` 增 `splitStoryboard`；`CanvasNodeAiSplitDialog` 只做预览与编辑（不再自己解析 JSON），
  预览多出「时长 / 画幅 / 景别」三个可改输入。
- `createStoryboardNodes`（取代 `createAiSplitNodes`）：卡宽 300、列距 24、行高按该行最大画幅（夹 260–560），
  分镜表放网格下方；**不自动连线**（text 输出 → image 输入是非法端口对），血缘记 `metadata.shot.sourceNodeId`。
- 角标组件 `CanvasShotBadges`：右上镜号、底部时长/画幅/景别，`pointer-events:none`。

## 两个踩到的坑（都写进代码注释了）

1. 角标挂外层 grid 容器时会跑出卡片：有图卡的外层宽度实测 281，图片只有 234，`right:8px` 落在卡外并被后一张卡盖住。
   → 必须挂在「图片/空态各自的可视容器」里。
2. 图片节点会按图片比例反推显示宽度（高 × 比例）：9:16 卡片按 533 高反推得 355 > 网格 300，相邻卡重叠、序号被盖。
   → 镜头卡跳过这条规则（`metadata.shot` 直接 return），宽度由网格固定，图片走 `objectFit:contain`。

## 验收

- 界面（`_ui_compare/verify_storyboard.py`，真容器 3000 + 无头 Chrome，**真调一次 LLM**）：23/23 通过 ——
  弹窗、预览 3 条含角标字段、3 卡同排等距（x=540/864/1188）、镜号 1/2/3、分镜表覆盖 3 镜、
  角标 `01/02/03` 与「4s 9:16 全景」、点卡能选中（角标没吞事件）。临时文档已删。
- 视觉（`_ui_compare/preview_shot_cards.py`，不调模型）：三卡等宽不重叠、有图卡角标压在图上可读、表格节点可读。
- `tsc --noEmit` 通过；`docs/architecture/API_SURFACE.md` / `api_surface.json` 已由 `tools/generate_api_surface.py` 重生成。

## 未做

- 任务 26 整组重跑 + 镜头统计（需先加 `metadata.locked` 锁定语义；重跑会真花钱）。
- 任务 29 Phase 3 全链路截图（含出图后的镜头卡）。
- 出图验证：镜头卡点「运行」走的就是现有图片节点链路（已在蒙版那轮验过出图），本轮没再花钱跑一张。
