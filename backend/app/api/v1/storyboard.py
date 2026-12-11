"""YLCraft — 分镜拆分 API

POST /api/v1/storyboard/split —— 把一段剧本/分镜文本拆成结构化镜头数组。

为什么单独成路由（而不是前端直调 /llm/chat）：
- 提示词、字段约束、容错解析都在服务端一处，换模型/调格式不用改前端；
- 失败时能明确区分「上游调用失败」与「模型答了但解析不出镜头」，
  前端据此给出可重试的错误，而不是静默产出半套镜头卡；
- 顺带把拆分调用写进 ProjectGenerationLog，排查有据。
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.services.ai import get_ai_service
from app.services.ai.service import ai_call_context
from app.services.ai.types import LLMMessage

router = APIRouter()
logger = logging.getLogger("ylcraft.storyboard")

#: 允许的景别。模型偶尔会写「中近景」「大特写」这类变体，按子串归一，不在表里就原样保留。
FRAMING_OPTIONS = ("远景", "全景", "中景", "近景", "特写", "大特写")

#: 画幅比（9:16）或具体像素（1024x1536）都收，角标只显示用户能看懂的那个串。
_RESOLUTION_RE = re.compile(r"\d{1,5}\s*[x×X:：]\s*\d{1,5}")

MAX_COUNT = 24


class StoryboardSplitRequest(BaseModel):
    """拆分请求。text 必填，其余都是可选收窄条件。"""

    text: str = Field(..., description="分镜文本 / 剧本原文")
    count: int = Field(6, ge=1, le=MAX_COUNT, description="期望镜头数 1–24，模型可按剧情微调")
    instruction: Optional[str] = Field(None, description="补充要求，如「每镜 3–5 秒，冷色调」")
    provider: Optional[str] = Field(None, description="LLM 连接器名称，不传走默认")
    model: Optional[str] = Field(None, description="模型名，不传走连接器默认")
    canvas_id: Optional[str] = Field(None, description="画布 id，仅用于日志关联")
    node_id: Optional[str] = Field(None, description="源节点 id，仅用于日志关联")


class StoryboardShot(BaseModel):
    """单个镜头。duration / resolution / framing 用来渲染镜头卡角标。"""

    index: int = Field(..., description="镜号，从 1 开始")
    title: str = Field("", description="短标题，通常含镜号")
    content: str = Field(..., description="画面描述，可直接作为生图/视频提示词")
    duration: Optional[float] = Field(None, description="时长（秒）")
    resolution: Optional[str] = Field(None, description="画幅比或分辨率，如 9:16 / 1024x1536")
    framing: Optional[str] = Field(None, description="景别：远景/全景/中景/近景/特写")


class StoryboardSplitResponse(BaseModel):
    success: bool
    shots: list[StoryboardShot] = Field(default_factory=list)
    provider: str = ""
    model: str = ""
    error: Optional[str] = None


def _build_messages(text: str, count: int, instruction: Optional[str]) -> list[LLMMessage]:
    system = "\n".join(
        [
            "你是影视分镜助手。把用户给的剧本拆成一组可直接拿去生成图片/视频的分镜。",
            f"拆成 {count} 个分镜，每个分镜是一句独立的画面描述（主体+动作+景别+光线/氛围）。",
            "只输出 JSON 数组，不要 Markdown 代码块、不要任何解释文字。",
            '元素格式：{"title":"镜 1 · 短标题","content":"画面描述",'
            '"duration":3.5,"resolution":"9:16","framing":"中景"}',
            "字段约束：duration 是 1–10 的秒数（数字）；resolution 只能取 9:16 / 16:9 / 1:1 / 4:3；"
            "framing 只能取 远景 / 全景 / 中景 / 近景 / 特写。",
            "title 里带镜号（镜 1 / 镜 2…），content 保留原文的角色名和场景，不要自己加旁白。",
        ]
    )
    user = f"剧本：\n{text.strip()}"
    if instruction and instruction.strip():
        user = f"{user}\n\n补充要求：{instruction.strip()}"
    return [
        LLMMessage(role="system", content=system),
        LLMMessage(role="user", content=user),
    ]


def _coerce_list(blob: str) -> Any:
    """把模型给的 JSON 片段尽量读成对象；读不出返回 None。"""

    text = blob.strip()
    if not text:
        return None
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        # 2026-12-11：一级解析失败是**预期内**的（模型常在 JSON 后面跟一句
        # 「以上共 3 镜」），所以只记 debug 不抛错；但留痕才能排查模型输出漂移。
        logger.debug("[storyboard] 一级 JSON 解析失败，走截断兜底：%s", exc)
    # 后面常跟一句「以上共 3 镜」，先截到最后一个 ] 或 }
    end = max(text.rfind("]"), text.rfind("}"))
    if end > 0:
        text = text[: end + 1]
        try:
            return json.loads(text)
        except json.JSONDecodeError as exc:
            logger.debug("[storyboard] 二级 JSON 解析失败，走补括号兜底：%s", exc)
    # 模型经常省略外层 []，直接吐 {"title":...},{"title":...}（2026-12-09 实测 qwen 就这样）
    if text.startswith("{") and text.endswith("}"):
        patched = re.sub(r"}\s*,?\s*{", "},{", text)
        try:
            return json.loads(f"[{patched}]")
        except json.JSONDecodeError:
            return None
    return None


def _extract_json(raw: str) -> Any:
    """从模型回答里抠出 JSON：容忍 ```json 包裹与前后解释文字。"""

    text = (raw or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if fence:
        text = fence.group(1).strip()
    start = min([i for i in (text.find("["), text.find("{")) if i >= 0], default=-1)
    if start < 0:
        return None
    return _coerce_list(text[start:])


def _pick(obj: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        if key in obj and obj[key] not in (None, ""):
            return obj[key]
    return None


def _as_duration(value: Any) -> Optional[float]:
    if value is None:
        return None
    match = re.search(r"\d+(?:\.\d+)?", str(value))
    if not match:
        return None
    seconds = float(match.group())
    # 模型偶尔把「3秒」「约5s」写成数字，也可能给 0；统一夹到 0.5–60
    if seconds <= 0:
        return None
    return round(min(seconds, 60.0), 1)


def _as_resolution(value: Any) -> Optional[str]:
    if value is None:
        return None
    match = _RESOLUTION_RE.search(str(value))
    if not match:
        return None
    return match.group().replace("×", "x").replace("X", "x").replace("：", ":").replace(" ", "")


def _as_framing(value: Any) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    # 先匹配更长的「大特写」，否则「特写」会抢先命中「大特写」
    for option in sorted(FRAMING_OPTIONS, key=len, reverse=True):
        if option in text:
            return option
    return text[:8]


def parse_shots(raw: str) -> list[StoryboardShot]:
    """把模型回答解析成镜头数组；解析不出来返回空列表（由调用方报错，不产出半套）。"""

    parsed = _extract_json(raw)
    if parsed is None:
        return []

    rows: Any = parsed
    if isinstance(parsed, dict):
        rows = _pick(parsed, "shots", "scenes", "items", "镜头", "分镜") or parsed
    if isinstance(rows, dict):
        rows = [rows]
    if not isinstance(rows, list):
        return []

    shots: list[StoryboardShot] = []
    for row in rows:
        if isinstance(row, str):
            content = row.strip()
            if content:
                shots.append(
                    StoryboardShot(index=len(shots) + 1, title=f"镜 {len(shots) + 1}", content=content)
                )
            continue
        if not isinstance(row, dict):
            continue
        content = str(_pick(row, "content", "text", "prompt", "description", "画面", "描述") or "").strip()
        if not content:
            continue
        index = len(shots) + 1
        title = str(_pick(row, "title", "name", "shot", "标题", "镜头") or f"镜 {index}").strip()
        shots.append(
            StoryboardShot(
                index=index,
                title=title or f"镜 {index}",
                content=content,
                duration=_as_duration(_pick(row, "duration", "time", "时长", "秒数")),
                resolution=_as_resolution(
                    _pick(row, "resolution", "aspect", "aspect_ratio", "ratio", "画幅", "分辨率", "比例")
                ),
                framing=_as_framing(_pick(row, "framing", "shot_size", "shot_type", "景别", "镜头景别")),
            )
        )
    return shots


async def _write_split_log(
    *,
    request: StoryboardSplitRequest,
    provider: str,
    model: str,
    success: bool,
    prompt_messages: list[LLMMessage],
    raw: str,
    shots: list[StoryboardShot],
    error: str,
) -> None:
    """拆分会话写进生成日志，排查时能看到真正发给模型的话。写失败不影响主流程。"""

    try:
        from app.db.database import get_async_session
        from app.db.models.creative_project import ProjectGenerationLog
        from app.services.creative_project.service import dumps_json

        messages = [{"role": m.role, "content": m.content} for m in prompt_messages]
        async with get_async_session() as session:
            session.add(
                ProjectGenerationLog(
                    scene="creative_canvas",
                    ref_id=request.canvas_id,
                    stage="ai_split",
                    provider=provider,
                    model=model,
                    status="success" if success else "failed",
                    prompt=dumps_json(messages),
                    request_json=dumps_json(
                        {
                            "messages": messages,
                            "provider": request.provider,
                            "model": request.model,
                            "count": request.count,
                            "canvas_id": request.canvas_id,
                            "node_id": request.node_id,
                            "has_instruction": bool((request.instruction or "").strip()),
                        }
                    ),
                    raw_response=raw,
                    normalized_json=dumps_json({"shots": [s.model_dump() for s in shots]}),
                    validation_error=error,
                )
            )
            await session.commit()
    except Exception as exc:  # noqa: BLE001 —— 日志失败不能把拆分一起弄挂
        logger.warning("分镜拆分日志写入失败: %s", exc)


@router.post("/split", response_model=StoryboardSplitResponse, summary="拆分分镜")
async def split_storyboard(request: StoryboardSplitRequest) -> StoryboardSplitResponse:
    """把分镜文本拆成镜头数组。

    失败分两种，前端要能区分：
    - 上游调用失败（Key 无效 / 限流 / 网络）→ 原样带上游错误；
    - 模型答了但解析不出镜头 → 「没有返回可识别的分镜」，提示改补充要求重试。
    两种都不返回半套镜头。
    """

    text = (request.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="分镜文本为空，没什么可拆的")

    service = get_ai_service()
    if not service.is_loaded():
        raise HTTPException(status_code=503, detail="AIService 未初始化")

    messages = _build_messages(text, request.count, request.instruction)
    provider = request.provider or ""
    model = request.model or ""
    raw = ""
    shots: list[StoryboardShot] = []
    error = ""

    try:
        with ai_call_context(
            scene="creative_canvas",
            task_type="storyboard_split",
            label="分镜拆分",
            ref_id=request.canvas_id,
            retry_payload={
                "messages": [{"role": m.role, "content": m.content} for m in messages],
                "provider": provider,
                "model": model,
                "count": request.count,
            },
        ):
            result = await service.chat(
                messages=messages,
                provider=request.provider,
                model=request.model,
                temperature=0.4,
            )
        provider = result.provider or provider
        model = result.model or model
        raw = result.content if isinstance(result.content, str) else json.dumps(result.content, ensure_ascii=False)
        if not result.success:
            error = result.error or "调用模型失败（上游没有返回原因）"
            return StoryboardSplitResponse(success=False, provider=provider, model=model, error=error)
        shots = parse_shots(raw)
        if not shots:
            error = "模型没有返回可识别的分镜，请重试，或在补充要求里写清镜头数量和格式"
            return StoryboardSplitResponse(success=False, provider=provider, model=model, error=error)
        return StoryboardSplitResponse(success=True, shots=shots, provider=provider, model=model)
    except Exception as exc:  # noqa: BLE001 —— 统一折成 success=false，前端只处理一种形状
        logger.exception("分镜拆分异常")
        error = f"拆分失败：{exc}"
        return StoryboardSplitResponse(success=False, provider=provider, model=model, error=error)
    finally:
        await _write_split_log(
            request=request,
            provider=provider,
            model=model,
            success=bool(shots) and not error,
            prompt_messages=messages,
            raw=raw,
            shots=shots,
            error=error,
        )
