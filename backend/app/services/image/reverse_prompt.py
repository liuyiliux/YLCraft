"""图片反推提示词（vision LLM）。

规则正文是开源 skill `LunarXuan/image-prompt-reverse`（MIT）的移植版，放在
`app/skills/creative/image-reverse-prompt/`：

- ``SKILL.md``：确定复现什么（whole 整图 / style 画风 / layout 构图）、
  画面证据选取、提示词交付与负面词规则；
- ``references/analysis-framework.md``：12 维内部分析框架（用途 / 媒介 / 主体 /
  构图 / 镜头 / 光线 / 色彩 / 材质 / 景深 / 内容情绪 / 后期 / 视觉锚点）。

本文件只负责：选视觉模型 → 按 `media_inputs` 决定图片怎么发 → 调用 → 解析 JSON。
"""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Any

from app.services.ai import get_ai_service
from app.services.ai.service import ai_call_context
from app.services.ai.types import LLMMessage
from app.services.media_inputs import reference_transport_for, resolve_reference_images

logger = logging.getLogger("ylcraft.image.reverse_prompt")

SKILL_DIR = (
    Path(__file__).resolve().parents[2]
    / "skills"
    / "creative"
    / "image-reverse-prompt"
)
SKILL_PATH = SKILL_DIR / "SKILL.md"
FRAMEWORK_PATH = SKILL_DIR / "references" / "analysis-framework.md"
#: 三种用途模式，对应原 skill「确定要复现什么」的三行意图
MODES = {"whole", "style", "layout"}
MODE_LABELS = {"whole": "复现整图", "style": "借画风", "layout": "借构图"}


class ReversePromptError(RuntimeError):
    """反推失败（模型不支持图片、供应商拒绝、输出无法解析等），文案可直接给用户看。"""


def _load_markdown(path: Path) -> str:
    """读取 skill 正文（去掉 front-matter）。"""
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:  # pragma: no cover - 文件缺失属于部署问题
        raise ReversePromptError(f"反推 skill 读取失败（{path.name}）：{exc}") from exc
    if text.startswith("---"):
        parts = text.split("---", 2)
        if len(parts) >= 3:
            text = parts[2]
    return text.strip()


def load_skill_body() -> str:
    """SKILL.md（规则）+ 12 维分析框架（内部执行），拼成 system 提示词。"""
    body = _load_markdown(SKILL_PATH)
    try:
        framework = _load_markdown(FRAMEWORK_PATH)
    except ReversePromptError:
        framework = ""
    if framework:
        body = f"{body}\n\n---\n\n{framework}"
    return body


#: 模式专属硬指令：SKILL.md 表格里已有，但中小模型容易只描述原图，这里在任务层再压一遍
MODE_DIRECTIVES = {
    "whole": "保留原图主体、媒介和最影响辨认的关系；多主体要绑定属性、动作与位置。",
    "style": "新主体＝用户说明里要画的对象（不是原图内容）。提示词必须以新主体为画面主体；原图只贡献画风可见特征（插画取线条/色块/明暗/肌理，摄影取布光/色调/清晰度分布）；**原图的人物、道具、场景一律不写进提示词**（用户说明明确要求保留时除外）。用户说明没给新主体时用 [主体] 占位。",
    "layout": "把原图的画幅、占比、裁切、朝向、遮挡、留白和文字区域映射到用户说明里的新主体；提示词以新主体为画面主体；原图人物按新任务取舍；材质、配色和题字随新任务决定。",
}


def _mode_note(mode: str, language: str, user_note: str) -> str:
    label = MODE_LABELS.get(mode, "复现整图")
    lang = "中文为主（同时给英文提示词）" if language != "en" else "英文为主（同时给中文提示词）"
    parts = [
        "",
        "",
        f"【本次任务】模式：{mode}（{label}）。{MODE_DIRECTIVES.get(mode, '')}语言：{lang}。",
        "anchors 字段给 3—5 个最影响本次任务的视觉锚点短语（没有可给空数组）。只输出 SKILL.md「输出约定」要求的 JSON。",
    ]
    note = (user_note or "").strip()
    if note:
        parts.append(f"【用户说明】用户要画的主体是：{note[:800]}。它是新画面里的主体本身（不要当成对原图人物的修改）。")
    else:
        parts.append("【用户说明】无。按上表该模式的默认规则执行。")
    return "\n".join(parts)


def _parse_json(raw: str) -> dict[str, Any]:
    text = (raw or "").strip()
    # 小模型常把 JSON 包在 ```json ... ``` 里；先剥围栏再找花括号
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*", "", text, count=1)
        text = re.sub(r"\s*```$", "", text, count=1)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise ReversePromptError("模型没有返回可解析的 JSON，请重试或换一个视觉模型")
    try:
        value = json.loads(text[start : end + 1])
    except json.JSONDecodeError as exc:
        raise ReversePromptError(f"模型返回的 JSON 不完整：{exc}") from exc
    if not isinstance(value, dict):
        raise ReversePromptError("模型返回的不是 JSON 对象")
    return value


def _text(value: Any) -> str:
    return str(value or "").strip()


def _anchors(value: Any, limit: int = 6) -> list[str]:
    if not isinstance(value, list):
        return []
    return [_text(item) for item in value if _text(item)][:limit]


def _normalize_prompt(parsed: dict[str, Any]) -> dict[str, Any]:
    """兼容嵌套 {"prompt": {...}} 与扁平 {positive_zh, ...} 两种返回。"""
    prompt = parsed.get("prompt") if isinstance(parsed.get("prompt"), dict) else parsed
    return {
        "positive_zh": _text(prompt.get("positive_zh")),
        "positive_en": _text(prompt.get("positive_en")),
        "negative": _text(prompt.get("negative")),
        "anchors": _anchors(prompt.get("anchors")),
    }


def _markdown(prompt: dict[str, Any]) -> str:
    lines: list[str] = []
    positive_zh = prompt.get("positive_zh")
    if positive_zh:
        lines.append("## 提示词（中文）")
        lines.append(positive_zh)
    positive_en = prompt.get("positive_en")
    if positive_en:
        if lines:
            lines.append("")
        lines.append("## 提示词（English）")
        lines.append(positive_en)
    negative = prompt.get("negative")
    if negative:
        lines.extend(["", "## 负面词", negative])
    anchors = prompt.get("anchors") or []
    if anchors:
        lines.extend(["", f"**视觉锚点**：{'；'.join(anchors)}"])
    return "\n".join(lines).strip()


def _load_connector(provider: str) -> dict[str, Any]:
    """按名称/provider/id 找 LLM 连接器；不指定时优先默认的视觉模型。"""
    from app.db.database import SessionLocal
    from app.db.models.ai_connector import AIConnector

    with SessionLocal() as db:
        query = db.query(AIConnector).filter(AIConnector.provider_type == "llm")
        rows = [row for row in query.all() if getattr(row, "is_active", True)]
        target = None
        if provider:
            target = next(
                (row for row in rows if provider in {str(row.name or ""), str(row.provider or ""), str(row.id or "")}),
                None,
            )
        if target is None:
            target = next((row for row in rows if row.is_default and row.support_vision_input), None)
        if target is None:
            target = next((row for row in rows if row.support_vision_input), None)
        if target is None:
            target = next((row for row in rows if row.is_default), None) or (rows[0] if rows else None)
        if target is None:
            raise ReversePromptError("没有可用的文本模型，请先在「AI 连接器」里配置一个支持图片输入的模型")
        try:
            default_params = json.loads(target.default_params or "{}")
        except Exception:  # noqa: BLE001
            default_params = {}
        return {
            "name": str(target.name or ""),
            "provider": str(target.provider or ""),
            "model": str(target.default_model or ""),
            "support_vision_input": bool(target.support_vision_input),
            "default_params": default_params if isinstance(default_params, dict) else {},
        }


def _image_log_ref(image: str) -> str:
    value = (image or "").strip()
    if value.startswith("data:"):
        return f"data-url({len(value)} chars)"
    return value[:160]


async def reverse_image_prompt(
    image: str,
    *,
    mode: str = "whole",
    user_note: str = "",
    provider: str = "",
    model: str = "",
    language: str = "zh",
    max_edge: int = 1600,
) -> dict[str, Any]:
    mode = mode if mode in MODES else "whole"
    language = "en" if str(language).lower().startswith("en") else "zh"
    reference = (image or "").strip()
    if not reference:
        raise ReversePromptError("缺少参考图")

    connector = _load_connector(provider)
    if not connector["support_vision_input"]:
        raise ReversePromptError(
            f"模型「{connector['name'] or connector['model']}」不接受图片输入，请在 AI 连接器里换一个支持视觉的模型"
        )

    transport = reference_transport_for(connector["default_params"])
    try:
        resolved = await resolve_reference_images([reference], transport=transport, max_edge=max_edge, max_images=1)
    except Exception as exc:  # noqa: BLE001 - MediaInputError 文案可直接给用户
        raise ReversePromptError(str(exc)) from exc
    if not resolved:
        raise ReversePromptError("参考图不可用")

    ai = get_ai_service()
    if not ai.is_loaded():
        raise ReversePromptError("AIService 未初始化，请先配置 LLM Provider")

    note = (user_note or "").strip()
    directive = MODE_DIRECTIVES.get(mode, "")
    lines = [f"任务：{MODE_LABELS.get(mode, '复现整图')}。{directive}"]
    if note:
        lines.append(f"要画的新主体：{note[:800]}（这就是主体本身，不是给原图人物改属性）。")
    lines.append("输出 SKILL.md「输出约定」要求的 JSON。")
    user_text = "\n".join(lines)

    messages = [
        LLMMessage(role="system", content=load_skill_body() + _mode_note(mode, language, user_note)),
        LLMMessage(
            role="user",
            content=[
                {"type": "text", "text": user_text},
                {"type": "image_url", "image_url": {"url": resolved[0]}},
            ],
        ),
    ]
    with ai_call_context(
        scene="image",
        task_type="image_reverse_prompt",
        label=f"图片反推提示词（{MODE_LABELS.get(mode, mode)}）",
        retry_payload={
            "mode": mode,
            "user_note": (user_note or "")[:200],
            "provider": connector["name"],
            "model": model or connector["model"],
            "language": language,
            # 只记引用摘要：base64 动辄几十万字符，重发负载会炸
            "image_ref": _image_log_ref(reference),
            "transport": transport,
        },
    ):
        response = await ai.chat(
            messages=messages,
            provider=connector["name"] or connector["provider"] or None,
            model=model or connector["model"] or None,
            # 温度压低：反推是结构化任务，指令遵循优先于发散
            temperature=0.2,
            max_tokens=2000,
        )

    if getattr(response, "success", True) is False:
        error = str(getattr(response, "error", "") or "反推失败")
        if "400" in error:
            raise ReversePromptError(
                f"模型「{connector['name'] or connector['model']}」不接受图片输入，请换一个支持视觉的模型"
            )
        raise ReversePromptError(error)
    raw = str(getattr(response, "content", "") or "").strip()
    if not raw:
        raise ReversePromptError("模型没有返回内容")

    prompt = _normalize_prompt(_parse_json(raw))
    if not prompt["positive_zh"] and not prompt["positive_en"]:
        raise ReversePromptError("模型没有给出可用的提示词，请重试或换一个视觉模型")
    return {
        "prompt": prompt,
        "markdown": _markdown(prompt),
        "provider": str(getattr(response, "provider", "") or connector["name"]),
        "model": str(getattr(response, "model", "") or model or connector["model"]),
        "transport": transport,
    }
