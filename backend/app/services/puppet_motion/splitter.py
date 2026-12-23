"""木偶动图拆层：文章路线「分层叠画」——逐层透明 RGBA 零件 + AI 补全干净底图。

流程（对照公众号《Antigravity + Nano Banana 3 做本地 Live2D 皮套》）：
1. **视觉 LLM 前置分析**（1 次）：画面适不适合做动图，并**自己列出**画面里的可动部位
   （1~6 个，不再写死 3 类），每个部位给出唯一 id / 类别 kind / 中文名 / 具体英文描述。
2. **透明 RGBA 零件**：NB3 优先一次请求按顺序返回全部层（批量多层，1 次调用）；
   批量里不合格的层（无透明通道 / 覆盖率异常 / 疑似只抠出一部分）再逐层单抠补齐
   （每个部位 1 次）：让图像模型把单个部位抠在纯色键底或透明底上，
   保持与原图完全一致的位置 / 比例 / 构图（优先用模型原生透明通道，否则按色键抠像），
   产出一张 RGBA 透明零件 `parts/{id}.png`（以及它的 alpha 蒙版），
   并按透明区域最上沿算出该层的根部锚点 `anchor`（旋转 / 摆动绕它转）。
3. **干净底图补全**（1 次）：让模型把可动部位从原图里整件擦掉并补全被挡画面
   （额头皮肤 / 被前发挡住的脸与长后发 / 背景）。提示词要求「最小局部修补、
   其余五官与像素保持原样」，底图整张使用，这样零件摆动后露出的底图连贯自然。
4. 渲染时静态铺底图，再把各 RGBA 零件当独立图层叠上去各自变形 —
   头发摆动只动头发这一层，不会再拖着旁边的胳膊/腿一起走。
"""
from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import re
import shutil
import uuid
from pathlib import Path
from typing import Any, Awaitable, Callable, Sequence

import numpy as np
from PIL import Image

from app.services.puppet_motion.layers import (
    FALLBACK_PARTS,
    KIND_BY_NAME,
    MAX_PARTS,
    PART_KINDS,
    motion_for_kind,
)

logger = logging.getLogger("ylcraft.puppet_motion.splitter")

#: 纯色键候选（RGB）。选原图里最少出现的那个，减少把服装/发色误抠掉的风险。
CHROMA_CANDIDATES: list[tuple[str, tuple[int, int, int]]] = [
    ("#00FF00", (0, 255, 0)),
    ("#FF00FF", (255, 0, 255)),
    ("#00FFFF", (0, 255, 255)),
    ("#FFFF00", (255, 255, 0)),
]

#: 单图层最小/最大覆盖率：低于 = 没画出来，高于 = 把整张图都圈进去了
MIN_COVERAGE = 0.002
MAX_COVERAGE = 0.85

#: 单次 AI 调用超时（秒）。生图中转站偶尔很慢，但不能无限等。
#: 2026-12-22 实测：批量多层一次 81s（第一次 180s 超时被掐、重试才回来，白花 180s）；
#: 单层 37~90s；底图 36s~2.5min。超时太紧会触发重试，等于同一份钱花两次，所以都放宽。
LAYER_CALL_TIMEOUT = 240.0
BASE_CALL_TIMEOUT = 240.0
ANALYSIS_TIMEOUT = 60.0

#: 中转站偶发 400/503/429/超时/连接被掐断：只对这类「临时错误」自动重试（永久错误不浪费调用）。
#: 2026-12-22 实测：中转站先回 503，重试时又直接 "Server disconnected without sending a response."
#: 只重试 1 次不够，放到 3 次尝试（2 次重试），间隔 2s / 4s。
MAX_CALL_ATTEMPTS = 3
RETRY_DELAY = 2.0
_TRANSIENT_ERROR_HINTS = (
    "503",
    "429",
    "500",
    "502",
    "504",
    "400",
    "unavailable",
    "invalid_argument",
    "corrupted",
    "timeout",
    "timed out",
    "超时",
    "rate limit",
    "temporarily",
    "overloaded",
    # 连接层错误（中转站/网关掐断、重置、空响应）
    "disconnected",
    "connection reset",
    "connection aborted",
    "remotedisconnected",
    "broken pipe",
    "connecterror",
    "eof occurred",
    "network",
    "ssl",
)

#: 同时抠几层（中转站 503 较多，先 2 并发；顺序仍按 parts 顺序返回）
MAX_CONCURRENT_LAYERS = 2

#: 批量多层：NB3 一次请求就能按顺序返回多张全画布透明层。
#: 实测 2026-12-22：4 个部位 1 次调用（58s）返回 4 张 1752×2336 RGBA，位置对齐、互不重复；
#: 而逐层调用要 4 次（约 4 分钟）+ 1 次底图。代价是精度被摊薄——同一张图里猫耳只抠到耳尖
#: （不透明 1.5%，单独抠是 6.7%），左长发也略窄。所以批量层要过一道覆盖率下限，
#: 疑似「只抠出一部分」的层退回单层重抠（只多花那 1 次）。
BATCH_SPLIT_ENABLED = True
BATCH_MIN_COVERAGE = 0.02
BATCH_CALL_TIMEOUT = 300.0

#: 两层 alpha 蒙版 IoU 超过这个值就视为「同一块区域被重复抠了」：
#: 实测 2026-12-22 视觉分析列了「左侧长发束 / 右侧长发束」，图像模型两次都回了同一束（IoU 0.88），
#: 不去重的话界面上会多出一个跟着动的重影层，底图提示词也会把同一部位说两遍。
DUPLICATE_IOU_THRESHOLD = 0.85

#: 支持原生透明通道的模型（NB3）：提示词直接要透明 RGBA，不再走绿幕 + 色键
NATIVE_ALPHA_KEYWORDS = ("nano-banana-3", "banana-3")

#: 内容安全审核拦截（Gemini 中转站 451 content_policy）：换同一句提示词重试无用，
#: 必须从 _TRANSIENT_ERROR_HINTS 排除，改走「中性提示词 + 换连接器」兜底。
_CONTENT_POLICY_HINTS = (
    "451",
    "content_policy",
    "content blocked by safety",
    "safety policy",
    "内容未通过安全审核",
)

#: 底图补全兜底连接器关键字（按优先级）：实测 451 时换 gpt-image-2 最有效
BASE_FALLBACK_KEYWORDS = ("gpt-image-2", "gpt-image", "image-2")

#: 视觉分析用的图片压缩边长上限（base64 太大 LLM 接口会拒）
ANALYSIS_IMAGE_MAX_SIDE = 1024


def _base_desc(description: str) -> str:
    """底图提示词的部位说明里去掉括号里的否定约束（" (NOT ..."），更像「擦除这些部位」"""
    return description.split(" (NOT")[0].strip()


# ---------------------------------------------------------------------------
# 视觉 LLM 前置分析
# ---------------------------------------------------------------------------

ANALYSIS_SYSTEM = (
    "你是 cos 场照的后期助理，负责判断一张照片能不能做成「木偶动图」，"
    "并列出画面里可以用网格分别摆动的可动部位。"
    "只输出一个 JSON 对象，不要 markdown 代码块，不要任何解释文字。"
)


def build_analysis_prompt() -> str:
    kind_lines = "\n".join(
        f'- "{spec["kind"]}"（{spec["label"]}）：{spec["motion"]["preset"]} 默认动效'
        for spec in PART_KINDS
    )
    return (
        "看这张 cos 场照，判断它能不能做成「木偶动图」，并列出画面里**能用网格分别摆动的可动部位**。输出 JSON：\n"
        "{\n"
        '  "suitable": true 或 false,\n'
        '  "reason": "一句话说明（不适合时必填，例如侧脸/遮挡/太模糊/背景太乱）",\n'
        '  "parts": [\n'
        '    {\n'
        '      "id": "英文小写下划线唯一 id，如 bangs / side_locks / long_hair / tassel_ribbons / skirt_hem / cat_ears",\n'
        '      "kind": "下面类别之一",\n'
        '      "label": "中文短名（4~10 字）",\n'
        '      "description": "English description of ONLY this part in this photo — colour, material, position and where its boundary is"\n'
        "    }\n"
        "  ]\n"
        "}\n\n"
        f"部位类别（kind）：\n{kind_lines}\n\n"
        "规则：\n"
        "- 只列画面里**真实存在且能单独抠出来**的可动部位，1~4 个，按视觉上最明显的顺序，宁少勿多不要凑数；没有就给空数组 []。\n"
        "- 可动部位举例：刘海/额前碎发、脸侧发束、鬓角、双马尾/披肩长发/发尾、呆毛、垂坠流苏/飘带/挂饰、"
        "宽松袖口、衣摆/裙摆/披风、兽耳、尾巴、可轻摆的手持道具（扇坠、灯笼、挂绳等）。\n"
        "- 不要列：脸/五官/身体/皮肤、贴身紧身的衣物（紧身裙/紧身衣没有可摆动余量）、"
        "硬质头饰（例如固定在头顶的猫耳发箍）、背景物体。\n"
        "- 优先只列轮廓完整、与周围遮挡关系简单、能单独抠干净的部位；同一块区域宁可只列一个，不要拆碎。\n"
        "- 各部位范围尽量互不重叠：同一束头发不要既算进「长发」又单列「侧发」；长发分成左右两束时可以分别列。\n"
        "- id 用英文小写下划线且唯一；label 用中文；description 全英文，具体到这张图的颜色/材质/位置，"
        "写清这一块的边界（例如 \"the long dark brown hair hanging down behind both shoulders "
        "from the head to the waist\"），不要在 description 里写否定清单。\n"
        "- suitable：严重侧脸、主体被遮挡、画面过糊/过暗等不适合做动图时给 false，并用 reason 说明一句话原因。"
    )


def _slug_id(raw: Any, index: int, used: set[str]) -> str:
    """把 LLM 给的 id 收敛成安全文件名 / 唯一层 id（小写字母数字下划线，≤32）。"""
    text = str(raw or "").strip().lower()
    text = re.sub(r"[^a-z0-9]+", "_", text).strip("_")[:32]
    if not text or text.isdigit():
        text = f"part_{index + 1}"
    base = text
    suffix = 2
    while text in used:
        tail = f"_{suffix}"
        text = f"{base[:32 - len(tail)]}{tail}"
        suffix += 1
    used.add(text)
    return text


def _clean_part(raw: dict[str, Any], index: int, used: set[str]) -> dict[str, Any] | None:
    description = str(raw.get("description") or "").strip()[:400]
    if not description:
        return None
    kind = str(raw.get("kind") or "other").strip().lower()
    if kind not in KIND_BY_NAME:
        kind = "other"
    label = str(raw.get("label") or "").strip()[:24] or KIND_BY_NAME[kind]["label"]
    return {
        "id": _slug_id(raw.get("id"), index, used),
        "kind": kind,
        "label": label,
        "description": description,
    }


def _legacy_parts(raw_layers: dict[str, Any], used: set[str]) -> list[dict[str, Any]]:
    """兼容旧版视觉分析（固定 hair_front/accessory/cloth 三类的 layers 字典）。"""
    parts: list[dict[str, Any]] = []
    for index, spec in enumerate(FALLBACK_PARTS):
        item = raw_layers.get(spec["id"]) or raw_layers.get(spec["kind"])
        if not isinstance(item, dict) or not bool(item.get("present", True)):
            continue
        extra = str(item.get("description") or "").strip()[:300]
        description = f"{spec['description']}. In this photo specifically: {extra}" if extra else spec["description"]
        part = _clean_part(
            {"id": spec["id"], "kind": spec["kind"], "label": spec["label"], "description": description},
            index,
            used,
        )
        if part:
            parts.append(part)
    return parts[:MAX_PARTS]


def parse_analysis(content: str) -> dict[str, Any]:
    """解析视觉 LLM 的返回；任何不合法都回退成 ok=False 的默认分析。

    新格式：`parts: [{id, kind, label, description}]`（自由 id，最多 MAX_PARTS 个）。
    兼容旧格式：`layers: {hair_front/accessory/cloth: {present, description}}`。
    """
    default = {"ok": False, "suitable": True, "reason": "", "parts": []}
    if not content or not isinstance(content, str):
        return default
    text = content.strip()
    if "```" in text:
        # 有些模型爱包一层 ```json ... ```
        for part in text.split("```"):
            candidate = part.strip()
            if candidate.startswith("json"):
                candidate = candidate[4:].strip()
            if candidate.startswith("{"):
                text = candidate
                break
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return default
    try:
        data = json.loads(text[start:end + 1])
    except (ValueError, TypeError):
        return default
    if not isinstance(data, dict):
        return default

    used: set[str] = set()
    parts: list[dict[str, Any]] = []
    raw_parts = data.get("parts")
    if isinstance(raw_parts, list):
        for index, item in enumerate(raw_parts):
            if len(parts) >= MAX_PARTS:
                break
            if not isinstance(item, dict):
                continue
            cleaned = _clean_part(item, index, used)
            if cleaned:
                parts.append(cleaned)
    elif isinstance(data.get("layers"), dict):
        parts = _legacy_parts(data["layers"], used)

    return {
        "ok": True,
        "suitable": bool(data.get("suitable", True)),
        "reason": str(data.get("reason") or "").strip()[:400],
        "parts": parts,
    }


def _image_data_uri(path: Path, max_side: int = ANALYSIS_IMAGE_MAX_SIDE) -> str:
    img = Image.open(path).convert("RGB")
    if max(img.size) > max_side:
        img = img.copy()
        img.thumbnail((max_side, max_side), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


async def _query_ai_connectors(provider_type: str, *, require_vision: bool = False) -> list[dict[str, Any]]:
    """按类型查启用的 AI 连接器（异步 ORM）。

    `AIConnector.provider_type` 是普通字符串列（迁移 051 起与库里的 varchar 对齐），
    所以这里写普通 `==` 即可，不需要 cast / 原生 SQL 绕过。
    """
    from sqlmodel import select
    from app.db.database import get_async_session
    from app.db.models.ai_connector import AIConnector

    where = [AIConnector.provider_type == provider_type, AIConnector.is_active == True]  # noqa: E712
    if require_vision:
        where.append(AIConnector.support_vision_input == True)  # noqa: E712
    stmt = select(
        AIConnector.id,
        AIConnector.name,
        AIConnector.default_model,
        AIConnector.support_reference_image,
        AIConnector.support_vision_input,
    ).where(*where)
    async with get_async_session() as session:
        rows = (await session.execute(stmt)).mappings().all()
    return [dict(row) for row in rows]


def choose_connector(
    connectors: list[dict[str, Any]],
    provider: str | None,
    *,
    prefer_keywords: tuple[str, ...],
    fallback_flag: str | None = None,
) -> dict[str, Any]:
    """从候选连接器里选一个（纯函数，便于单测）。

    优先级：显式指定（按 name 或 id）→ 名字/模型命中 prefer_keywords（**按关键字顺序优先**，
    比如 ("nano-banana-3", "banana-3", "banana") 保证 NB3 不被 NB Pro 抢走）→
    fallback_flag 为真的 → 第一个。
    """
    if not connectors:
        raise RuntimeError("没有可用的 AI 连接器")

    if provider:
        for conn in connectors:
            if conn.get("name") == provider or conn.get("id") == provider:
                return conn
        raise RuntimeError(f"指定的连接器不存在或不可用：{provider}")

    for keyword in prefer_keywords:
        for conn in connectors:
            haystack = f"{conn.get('name') or ''} {conn.get('default_model') or ''}".lower()
            if keyword in haystack:
                return conn
    if fallback_flag:
        for conn in connectors:
            if conn.get(fallback_flag):
                return conn
    return connectors[0]


async def _pick_vision_connector(provider: str | None = None) -> dict[str, Any]:
    """挑一个声明支持视觉输入的 LLM 连接器。"""
    connectors = await _query_ai_connectors("llm", require_vision=True)
    if not connectors:
        raise RuntimeError("没有启用且声明支持视觉输入的 LLM 连接器")
    return choose_connector(
        connectors, provider, prefer_keywords=("vl", "vision", "omni", "qwen3-vl")
    )


async def list_connectors_for_puppet() -> dict[str, list[dict[str, str]]]:
    """给前端下拉框用：可选视觉分析 LLM / 可选拆图图像模型。

    拆图要传参考原图，只列声明「支持参考图」的连接器（纯文生图模型选了也会忽略原图）；
    一个都没勾时退回全部，避免老配置下拉框空掉。
    """
    vision = await _query_ai_connectors("llm", require_vision=True)
    images = await _query_ai_connectors("image")
    reference_capable = [c for c in images if c.get("support_reference_image")]
    return {
        "vision": [{"name": c["name"], "model": c["default_model"] or ""} for c in vision],
        "image": [
            {"name": c["name"], "model": c["default_model"] or ""}
            for c in (reference_capable or images)
        ],
    }


#: 测试注入点：async (messages, backend_name) -> LLMGenerationResult
ChatGenerator = Callable[[list[Any], str], Awaitable[Any]]


async def analyze_image(
    source_path: Path,
    *,
    vision_provider: str | None = None,
    chat_generator: ChatGenerator | None = None,
) -> dict[str, Any]:
    """视觉 LLM 前置分析。**永远不抛异常**：失败/无可用视觉模型时返回 ok=False 的默认值。"""
    from app.services.ai.types import LLMMessage

    try:
        if chat_generator is None:
            from app.services.ai.service import get_ai_service

            service = get_ai_service()
            if not service.is_loaded():
                raise RuntimeError("AIService 未初始化")
            connector = await _pick_vision_connector(vision_provider)

            async def _chat(messages, backend_name):
                return await service.chat(messages, backend_name=backend_name)

        else:
            connector = {"name": "injected"}
            _chat = chat_generator

        messages = [
            LLMMessage(role="system", content=ANALYSIS_SYSTEM),
            LLMMessage(role="user", content=[
                {"type": "text", "text": build_analysis_prompt()},
                {"type": "image_url", "image_url": {"url": _image_data_uri(source_path)}},
            ]),
        ]
        result = await asyncio.wait_for(_chat(messages, connector["name"]), timeout=ANALYSIS_TIMEOUT)
        content = getattr(result, "content", "") if getattr(result, "success", False) else ""
        analysis = parse_analysis(content)
        if not analysis["ok"]:
            analysis["reason"] = "视觉分析返回格式无法解析，已按默认部位继续"
        return analysis
    except Exception as exc:  # noqa: BLE001 - 分析失败不影响主流程
        logger.warning("[puppet] vision analysis failed: %s", exc)
        return {
            "ok": False,
            "suitable": True,
            "reason": f"视觉分析不可用（{exc}），已按默认部位继续",
            "parts": [],
        }


# ---------------------------------------------------------------------------
# 逐层透明零件（色键 / 原生透明通道）
# ---------------------------------------------------------------------------


def pick_key_color(image: Image.Image) -> tuple[str, tuple[int, int, int]]:
    """从候选纯色里挑原图中出现最少的那个做绿幕键。"""
    small = image.convert("RGB").resize((64, 64), Image.BILINEAR)
    arr = np.asarray(small).astype(np.float32)
    best = CHROMA_CANDIDATES[0]
    best_hits = None
    for hex_color, rgb in CHROMA_CANDIDATES:
        dist = np.linalg.norm(arr - np.array(rgb, dtype=np.float32), axis=-1)
        hits = int((dist < 90).sum())
        if best_hits is None or hits < best_hits:
            best_hits = hits
            best = (hex_color, rgb)
    return best


def compute_anchor(alpha: np.ndarray, kind: str | None = None) -> list[float]:
    """零件根部锚点（归一化 0~1）。

    - 头发 / 流苏 / 衣摆 / 道具：根部在**上沿**（从头顶/挂点往下垂），取最上沿一小段的加权水平中心；
    - 兽耳（kind == "ear"）：根部在**下沿**（长在头顶上），取最下沿一小段的加权水平中心；
      否则绕耳尖摆会变成「耳朵从尖端晃」，看着很怪。
    对位校准里用户还能再拖锚点。
    """
    mask = alpha > 0.2
    ys, xs = np.where(mask)
    if len(ys) == 0:
        return [0.5, 0.5]
    h, w = mask.shape
    y_min, y_max = int(ys.min()), int(ys.max())
    band = max(1, int(round((y_max - y_min + 1) * 0.12)))
    from_bottom = str(kind or "") == "ear"
    if from_bottom:
        sel = ys >= y_max - band + 1
        ay_px = y_max
    else:
        sel = ys <= y_min + band - 1
        ay_px = y_min
    weights = alpha[ys[sel], xs[sel]].astype(np.float64)
    total = float(weights.sum()) or 1.0
    ax = float((xs[sel].astype(np.float64) * weights).sum() / total) / max(1, w - 1)
    ay = ay_px / max(1, h - 1)
    return [round(max(0.0, min(1.0, ax)), 3), round(max(0.0, min(1.0, ay)), 3)]


def build_layer_prompt(description: str, key_hex: str, *, native_alpha: bool = False) -> str:
    """单部位透明零件提示词：只要这一个部位，固定位置构图。

    - `native_alpha=False`（默认，绿幕路线）：其余填纯色键底，本地色键抠像；
    - `native_alpha=True`（NB3 路线）：直接要求透明背景 RGBA PNG（实测 NB3 能吐真 alpha，
      省掉绿幕和去绿边；若返回没有 alpha 会再退回绿幕提示词重试一次）。

    要点（实测踩坑）：
    - 明确「完整实心形状、不许掏空/省略中间部分」——否则刘海会被抠成空心发框；
    - 明确「不要裁剪、保持原图宽高比」——否则模型偶尔输出其它尺寸；
    - 先抠原图像素，位置/构图天然与原图对齐。
    """
    if native_alpha:
        background = (
            "Remove everything else completely and output the extracted element on a transparent "
            "background: a real RGBA PNG with a genuine alpha channel (no checkerboard pattern, "
            "no green screen, no colour background, no cast shadow). "
        )
    else:
        background = (
            "Place the extracted element at the EXACT same position, scale and framing as in the reference photo, "
            f"and replace everything else in the frame with a flat plain solid {key_hex} background. "
        )
    return (
        "Edit the reference photo. Extract ONLY "
        f"{description}. "
        "Keep EVERY part and the full solid shape of this element — do not hollow out, crop or omit any portion. "
        "Place the extracted element at the EXACT same position, scale and framing as in the reference photo. "
        f"{background}"
        "Keep its own colours, shading, texture and edge detail identical to the reference. "
        "Do not redraw, move, resize or restyle it. No cast shadow, no gradients, no outlines, "
        "no text, no added elements. Output a single image with the same aspect ratio as the reference photo "
        "(do not crop)."
    )


def build_batch_layer_prompt(descriptions: Sequence[str]) -> str:
    """批量多层提示词：一次请求让 NB3 按顺序返回多张全画布透明 RGBA 层。

    实测（2026-12-22）：要求「return EACH layer as its own separate image」并逐条编号，
    NB3 会一次返回 N 张图、顺序与编号一致。**不要**要求拼成网格/图集（2×2 拼图那次
    中转站直接回 400 invalid or corrupted reference image）。
    """
    listed = "\n".join(
        f"layer {i + 1} = {_base_desc(desc)}" for i, desc in enumerate(descriptions)
    )
    return (
        "Split the character in this photo into separate transparent layers and return EACH layer "
        "as its own separate image, in this exact order:\n"
        f"{listed}\n"
        "For every layer: keep its full solid shape (do not hollow out, crop or omit any portion), "
        "at the EXACT same position, scale and framing as in the reference photo, on a transparent "
        "background (a real RGBA PNG with a genuine alpha channel — no checkerboard pattern, no green "
        "screen, no colour background, no cast shadow). Keep its own colours, shading, texture and edge "
        "detail identical to the reference. Do not redraw, move, resize or restyle it. No outlines, "
        "no text, no added elements. Each image must be full-canvas at the same size and aspect ratio "
        f"as the reference photo (do not crop). Return {len(descriptions)} separate images, one per layer."
    )


#: 底图提示词里「只移除可动部位」这句的标记，测试与提示词分流都认它。
#: 2026-12-23 改成中性措辞（原 "Erase ONLY these moving parts ... extending the neighbouring
#: skin" 配上露肩/吊带场照会触发 Gemini 中转站 451 content_policy 内容安全审核）：
#: 照 LobeHub 拆件师的做法，只要求「保持人物原样、把指定前景部位从画面中分离掉、空处自然延续
#: 邻近的头发/衣料/背景」，不提擦除皮肤或改动着装。
BASE_PROMPT_MARKER = "Remove ONLY these foreground parts from the image"


def build_base_prompt(part_descriptions: Sequence[str], extra: str = "") -> str:
    """干净底图提示词：把可动部位从原图分离掉并自然补全被挡区域（中性措辞，避免内容安全拦截）。

    实测要点：写「Use the reference photo as-is / Keep the character exactly as she is」，
    并逐一列出「Do not change any other pixel / face / eyes ...」，模型才会把全局画风漂移压到最低；
    不说 "Erase skin / extending neighbouring skin"，避免被判成编辑人体或着装。
    `extra` 为页面追加的补充约束（最多 600 字）。
    """
    joined = "; ".join(
        f"({i + 1}) {_base_desc(desc)}" for i, desc in enumerate(part_descriptions)
    )
    prompt = (
        "Use the reference photo as-is and make a minimal local edit only. "
        f"{BASE_PROMPT_MARKER}: {joined}. "
        "Fill the vacated regions by naturally continuing the surrounding hair, clothing and background, "
        "so the picture stays seamless and complete. "
        "Keep the character and every other pixel of the photo exactly as they are: same face, eyes, "
        "eyebrows, nose, mouth, hair style, long hair, neck, shoulders, outfit, lighting, background, "
        "framing and resolution. Do not redraw, retouch, restyle or alter the character or her clothing: "
        "no beauty filter, no zoom, no crop, no relighting, no added elements. "
        "Output only the edited photo."
    )
    extra = (extra or "").strip()[:600]
    if extra:
        prompt += f"\nAdditional user instructions: {extra}"
    return prompt


def derive_alpha(
    result_image: Image.Image,
    key_rgb: tuple[int, int, int],
    target_size: tuple[int, int],
) -> tuple[Image.Image, Image.Image, float]:
    """把单部位隔离图转成 (RGBA 部位零件, L 蒙版, 覆盖率)。

    - 返回图自带可信透明通道（AI 真吐了 RGBA）→ 直接用 alpha；
    - 否则按纯色键做色度抠像：
      * alpha 由「键色主导通道超出其余通道多少」换算（绿键：g - max(r,b)），
        中性色/黑发不沾绿 → alpha≈1，纯键底 → 0，半透明发丝按比例过渡；
      * 再用反预乘 F = (C - (1-a)·K) / a 去掉半透明边缘里的键色（去绿边），
        并给边缘做一次 despill（键色通道不超过其余通道 + 8）。
    """
    img = result_image
    if img.size != target_size:
        img = img.resize(target_size, Image.LANCZOS)

    if img.mode in ("RGBA", "LA", "PA"):
        rgba_arr = np.asarray(img.convert("RGBA")).astype(np.float32)
        alpha = rgba_arr[..., 3] / 255.0
        transparent_ratio = float((alpha < 0.5).mean())
        # 上限放到 0.999：细长零件（刘海实测 96.4% 透明）会被 0.95 的老上限误判成
        # 「没有可用 alpha」再掉进色键分支 → 透明区被当实色 → 覆盖率异常整层失败。
        # 是否为空/是否整张图都抠进去，交给调用方 _coverage_ok(coverage) 判断。
        if 0.001 <= transparent_ratio <= 0.999:
            mask = Image.fromarray(np.clip(alpha * 255, 0, 255).astype(np.uint8), mode="L")
            coverage = float((alpha > 0.5).mean())
            rgba = Image.fromarray(rgba_arr.astype(np.uint8), mode="RGBA")
            return rgba, mask, coverage

    rgb_arr = np.asarray(img.convert("RGB")).astype(np.float32)
    key = np.array(key_rgb, dtype=np.float32)
    dist = np.linalg.norm(rgb_arr - key, axis=-1)
    high = [i for i in range(3) if key[i] >= 128]
    low = [i for i in range(3) if key[i] < 128]
    if high and low:
        # 键色主导通道相对其它通道的「富余量」：纯键 = key_excess，中性色 ≈ 0
        excess = rgb_arr[..., high].min(axis=-1) - rgb_arr[..., low].max(axis=-1)
        key_excess = float(key[high].min() - key[low].max())
        spill = max(10.0, key_excess * 0.04)
        alpha = 1.0 - np.clip((excess - spill) / max(1.0, key_excess - spill), 0.0, 1.0)
    else:
        # 非典型键色（理论上不会命中候选表）：退回距离法
        alpha = np.clip((dist - 30.0) / 80.0, 0.0, 1.0)
    # JPEG 压缩会让纯键底偏一点（如 (8,249,2) 仍算「富余」），单靠色度差会在
    # 整个背景留一层 5%~10% 的半透明噪声；离键色很近的像素直接判透明。
    alpha *= np.clip((dist - 30.0) / 60.0, 0.0, 1.0)
    alpha[alpha < 0.03] = 0.0
    coverage = float((alpha > 0.5).mean())

    # 反预乘去掉半透明边缘里的键色，再对**所有**像素 despill（键色通道不超过其余通道）。
    # 不能只对 alpha<0.98 做：实测模型会把浅色发丝画成带 20~25 的绿偏色，
    # 这类像素色度差落在 spill 阈值内被判成完全不透明，不 despill 就会在叠画时留下明显绿边。
    a = alpha[..., None]
    fg = (rgb_arr - (1.0 - a) * key) / np.maximum(alpha, 1e-3)[..., None]
    fg = np.clip(fg, 0.0, 255.0)
    if high and low:
        # 用其余通道的均值而不是最大值做上限：暗部绿偏色若夹到 max(r,b)，
        # 在 r/b 本身不平衡时会留下 (30,30,10) 这种偏黄绿的橄榄色，仍显绿。
        limit = fg[..., low].mean(axis=-1)
        for h in high:
            fg[..., h] = np.minimum(fg[..., h], limit)
    fg[alpha <= 0.0] = 0.0

    mask = Image.fromarray(np.clip(alpha * 255, 0, 255).astype(np.uint8), mode="L")
    rgba_arr = np.dstack([fg, alpha * 255.0]).astype(np.uint8)
    rgba = Image.fromarray(rgba_arr, mode="RGBA")
    return rgba, mask, coverage


async def _pick_connector(provider: str | None = None) -> dict[str, Any]:
    """挑一个能图生图的图像连接器（显式指定 → NB3 → banana → 支持参考图 → 任意启用）。"""
    connectors = await _query_ai_connectors("image")
    if not connectors:
        raise RuntimeError("没有启用的图像连接器，无法 AI 拆层")
    return choose_connector(
        connectors,
        provider,
        prefer_keywords=("nano-banana-3", "banana-3", "banana"),
        fallback_flag="support_reference_image",
    )


def _supports_native_alpha(connector: dict[str, Any] | None) -> bool:
    """该连接器背后是不是支持原生透明通道的模型（NB3）。"""
    if not connector:
        return False
    haystack = f"{connector.get('name') or ''} {connector.get('default_model') or ''}".lower()
    return any(keyword in haystack for keyword in NATIVE_ALPHA_KEYWORDS)


def _is_content_policy_error(message: str) -> bool:
    """内容安全审核拦截（451 / content_policy）：重试同一提示词无用，须换措辞或换连接器。"""
    text = str(message or "").lower()
    return any(hint in text for hint in _CONTENT_POLICY_HINTS)


def _is_transient_error(message: str) -> bool:
    text = str(message or "").lower()
    if _is_content_policy_error(text):
        return False
    return any(hint in text for hint in _TRANSIENT_ERROR_HINTS)


async def _pick_base_fallback_connector(exclude: str | None = None) -> str | None:
    """挑一个 gpt-image-2 系连接器做底图兜底（451 内容安全被拦时换模型最有效）。

    只认名字/模型命中 BASE_FALLBACK_KEYWORDS 的连接器，避免随便挑到另一个 NB3 中转站。
    """
    connectors = await _query_ai_connectors("image")
    # 底图补全要传参考原图，只从「支持参考图」的连接器里挑；
    # 否则会挑到纯文生图的 gpt-image-2.6（库里确实有一个），白跑一次。
    ref_capable = [c for c in connectors if c.get("support_reference_image")]
    pool = ref_capable or connectors
    for keyword in BASE_FALLBACK_KEYWORDS:
        for conn in pool:
            name = conn.get("name") or ""
            if exclude and name == exclude:
                continue
            haystack = f"{name} {conn.get('default_model') or ''}".lower()
            if keyword in haystack:
                return name
    return None


def _has_usable_alpha(img: Image.Image) -> bool:
    """返回图是否带可信透明通道（与 derive_alpha 的原生透明判定一致）。"""
    if img.mode not in ("RGBA", "LA", "PA"):
        return False
    alpha = np.asarray(img.convert("RGBA"))[..., 3].astype(np.float32) / 255.0
    ratio = float((alpha < 0.5).mean())
    return 0.001 <= ratio <= 0.999


#: 测试注入点：async (ImageGenerationRequest) -> ImageGenerationResult
ImageGenerator = Callable[[Any], Awaitable[Any]]


def _blank_layer(part: dict[str, Any]) -> dict[str, Any]:
    kind = str(part.get("kind") or "other")
    return {
        "id": part["id"],
        "kind": kind,
        "label": part.get("label") or KIND_BY_NAME.get(kind, {}).get("label") or part["id"],
        "description": part.get("description") or "",
        "status": "ok",
        "coverage": 0.0,
        "message": "",
        "mask_path": "",
        "mask_url": "",
        "part_path": "",
        "part_url": "",
        "anchor": [0.5, 0.5],
        "motion": motion_for_kind(kind),
    }


def _coverage_ok(coverage: float) -> bool:
    return MIN_COVERAGE <= coverage <= MAX_COVERAGE


async def split_project_layers(
    source_path: Path,
    output_dir: Path,
    url_prefix: str,
    *,
    provider: str | None = None,
    vision_provider: str | None = None,
    base_provider: str | None = None,
    base_prompt_extra: str = "",
    native_alpha: bool | None = None,
    image_generator: ImageGenerator | None = None,
    chat_generator: ChatGenerator | None = None,
    on_progress: Callable[[int, str], Awaitable[None] | None] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any], dict[str, Any]]:
    """拆层主入口（分层叠画版，部位由视觉 LLM 动态列出）。

    Returns:
        (layers, analysis, base)：
        - layers 每项含 status ∈ ok / fallback 与动态部位 id；ok 层带 RGBA `part_url`、
          `mask_url` 与该层根部锚点 `anchor`；
        - analysis 为视觉 LLM 前置分析结果（`parts` 为动态部位列表；失败时 ok=False）；
        - base 为干净底图信息 {status, message, path, url}。

    Raises:
        RuntimeError: 没有可用图像连接器 / AIService 未初始化 / 原图不可读。
    """
    from app.services.ai.types import ImageGenerationRequest

    source = Image.open(source_path).convert("RGB")
    target_size = source.size
    key_hex, key_rgb = pick_key_color(source)

    connector_name = ""
    connector_info: dict[str, Any] | None = None
    if image_generator is None:
        from app.services.ai.service import get_ai_service

        service = get_ai_service()
        if not service.is_loaded():
            raise RuntimeError("AIService 未初始化，无法调用图像连接器")
        connector_info = await _pick_connector(provider)
        connector_name = connector_info["name"]
        image_generator = service.generate_image

    # 先写到 staging 临时目录，全部成功后再原子替换正式目录：
    # 新拆失败 / 中途抛错时旧零件与旧底图原样保留，不会被提前清空。
    staging = output_dir / f".staging-{uuid.uuid4().hex[:8]}"
    parts_dir = staging / "parts"
    masks_dir = staging / "masks"
    raw_dir = staging / "raw"
    for directory in (parts_dir, masks_dir, raw_dir):
        directory.mkdir(parents=True, exist_ok=True)

    #: 该连接器背后是否原生透明模型（NB3）：决定提示词走透明底还是绿幕、以及能不能用批量多层。
    #: 显式传 native_alpha 可覆盖（测试 / 特殊中转站）。
    native_alpha = _supports_native_alpha(connector_info) if native_alpha is None else bool(native_alpha)

    def _publish() -> None:
        (raw_dir / "prompts.json").write_text(
            json.dumps({"schema": "puppet-prompts-v1", "steps": prompt_log}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        for name in ("parts", "masks", "raw"):
            final = output_dir / name
            if final.is_dir():
                shutil.rmtree(final, ignore_errors=True)
            staged = staging / name
            if staged.is_dir():
                shutil.move(str(staged), str(final))
        staged_base = staging / "base.png"
        if staged_base.is_file():
            final_base = output_dir / "base.png"
            final_base.unlink(missing_ok=True)
            shutil.move(str(staged_base), str(final_base))
        shutil.rmtree(staging, ignore_errors=True)

    async def _progress(step: int, text: str) -> None:
        if not on_progress:
            return
        maybe = on_progress(step, text)
        if asyncio.iscoroutine(maybe):
            await maybe

    #: 记录每一步真正发给模型的提示词（步骤 / 连接器 / 提示词 / 结果），落盘 raw/prompts.json
    #: 让页面上的「提示词」面板看到的就是实际跑的提示词，而非另一份说明文字。
    prompt_log: list[dict[str, Any]] = []

    def _record_prompt(step: str, provider: str, prompt: str, *, ok: bool, note: str = "") -> None:
        prompt_log.append({
            "step": step,
            "provider": provider,
            "prompt": prompt,
            "ok": ok,
            "note": note[:300],
        })

    async def _call_images(
        prompt: str, *, timeout: float, provider_override: str | None = None, step: str = "图像调用"
    ) -> list[Image.Image]:
        """调用图像模型并返回**全部**返回图；对中转站偶发的 503/429/超时/连接断开自动重试。

        批量多层时 NB3 一次会回多张图（`all_local_paths`），单层调用只回 1 张。
        `provider_override` 用于给底图补全换连接器（如 451 时切 gpt-image-2）。
        """
        attempts = MAX_CALL_ATTEMPTS
        last_error: Exception | None = None
        call_provider = provider_override or connector_name
        for attempt in range(1, attempts + 1):
            req = ImageGenerationRequest(
                prompt=prompt,
                source_image=str(source_path),
                provider=call_provider,
                model="",
                size=f"{target_size[0]}x{target_size[1]}",
            )
            try:
                result = await asyncio.wait_for(image_generator(req), timeout=timeout)
            except Exception as exc:  # noqa: BLE001 - 超时/网络异常按临时错误判断
                last_error = exc
                # asyncio.TimeoutError 的 str() 是空串，要单独当临时错误处理
                is_transient = isinstance(exc, asyncio.TimeoutError) or _is_transient_error(str(exc))
                if attempt < attempts and is_transient:
                    logger.warning(
                        "[puppet] image call failed (attempt %s/%s), retrying: %s",
                        attempt, attempts, exc,
                    )
                    await asyncio.sleep(RETRY_DELAY * attempt)
                    continue
                _record_prompt(step, call_provider, prompt, ok=False, note=str(exc) or type(exc).__name__)
                raise
            paths = list(getattr(result, "all_local_paths", None) or [])
            local_path = getattr(result, "local_path", "") or ""
            if not paths and local_path:
                paths = [local_path]
            if getattr(result, "success", False) and paths:
                images: list[Image.Image] = []
                for path in paths:
                    with Image.open(path) as img:
                        img.load()
                        images.append(img.copy())
                if images:
                    _record_prompt(step, call_provider, prompt, ok=True)
                    return images
            error = getattr(result, "error", "") or "图像模型未返回图片"
            last_error = RuntimeError(error)
            if attempt < attempts and _is_transient_error(error):
                logger.warning(
                    "[puppet] image call error (attempt %s/%s), retrying: %s",
                    attempt, attempts, error,
                )
                await asyncio.sleep(RETRY_DELAY * attempt)
                continue
            _record_prompt(step, call_provider, prompt, ok=False, note=error)
            raise last_error
        _record_prompt(step, call_provider, prompt, ok=False, note=str(last_error or "图像模型未返回图片"))
        raise last_error or RuntimeError("图像模型未返回图片")

    async def _call_image(
        prompt: str, *, timeout: float, provider_override: str | None = None, step: str = "图像调用"
    ) -> Image.Image:
        """只要第一张返回图（单层抠图 / 底图补全都用它）。"""
        images = await _call_images(
            prompt, timeout=timeout, provider_override=provider_override, step=step
        )
        return images[0]

    # ---- 1. 视觉 LLM 前置分析（不抛异常） ----
    await _progress(0, "视觉分析场照中（自动识别可动部位）…")
    _record_prompt(
        "视觉分析", vision_provider or "(自动视觉 LLM)", ANALYSIS_SYSTEM + "\n\n" + build_analysis_prompt(),
        ok=True,
    )
    analysis = await analyze_image(
        source_path, vision_provider=vision_provider, chat_generator=chat_generator
    )
    (raw_dir / "analysis.json").write_text(
        json.dumps(analysis, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    if analysis.get("ok") and analysis.get("suitable") is False:
        # 模型明确说这张图不适合做动图：直接止损，不花 N+1 次图像调用
        logger.info("[puppet] vision analysis unsuitable: %s", analysis.get("reason"))
        shutil.rmtree(staging, ignore_errors=True)
        await _progress(0, "视觉分析判定这张图不适合做动图，已跳过拆层")
        return [], analysis, {
            "status": "",
            "message": analysis.get("reason") or "",
            "path": "",
            "url": "",
        }
    if analysis.get("ok") and isinstance(analysis.get("parts"), list):
        parts = [part for part in analysis["parts"] if isinstance(part, dict)]
    else:
        # 视觉分析不可用：退回旧版固定三类，保证仍能拆
        parts = [dict(part) for part in FALLBACK_PARTS]

    # ---- 2. 抠出透明 RGBA 零件 ----
    # 优先「批量多层」：NB3 一次请求按顺序返回全部层；批量里被拒的层再逐层单抠补齐。
    layers: list[dict[str, Any]] = []
    total = len(parts)
    layers_by_id: dict[str, dict[str, Any]] = {}

    def _accept_image(layer: dict[str, Any], raw_img: Image.Image, *, require_native_alpha: bool) -> None:
        """把模型返回的单层图落盘成 RGBA 零件并填充 layer；校验不过抛异常。"""
        layer_id = layer["id"]
        if require_native_alpha and not _has_usable_alpha(raw_img):
            raise RuntimeError("返回图没有透明通道（不是 RGBA）")
        # 原始返回落盘，方便回看模型实际吐了什么
        raw_img.save(raw_dir / f"{layer_id}.png", format="PNG")
        rgba, mask, coverage = derive_alpha(raw_img, key_rgb, target_size)
        if not _coverage_ok(coverage):
            raise RuntimeError(f"覆盖率异常（{coverage:.2%}）")
        alpha_arr = np.asarray(rgba.getchannel("A")).astype(np.float32) / 255.0
        rgba.save(parts_dir / f"{layer_id}.png", format="PNG")
        mask.save(masks_dir / f"{layer_id}.png", format="PNG")
        layer.update({
            "status": "ok",
            "coverage": round(coverage, 4),
            "part_path": str(output_dir / "parts" / f"{layer_id}.png"),
            "part_url": f"{url_prefix}/parts/{layer_id}.png",
            "mask_path": str(output_dir / "masks" / f"{layer_id}.png"),
            "mask_url": f"{url_prefix}/masks/{layer_id}.png",
            "anchor": compute_anchor(alpha_arr, layer["kind"]),
            "message": "透明零件（分层叠画）",
        })

    def _discard_layer_files(layer_id: str) -> None:
        for stale in (
            parts_dir / f"{layer_id}.png",
            masks_dir / f"{layer_id}.png",
            raw_dir / f"{layer_id}.png",
        ):
            stale.unlink(missing_ok=True)

    async def _process_layer(part: dict[str, Any]) -> dict[str, Any]:
        layer = _blank_layer(part)
        layer_id = layer["id"]
        describe = layer["description"]
        try:
            prompt = build_layer_prompt(describe, key_hex, native_alpha=native_alpha)
            raw_img = await _call_image(prompt, timeout=LAYER_CALL_TIMEOUT, step=f"单层补抠·{layer['label']}")
            if native_alpha and not _has_usable_alpha(raw_img):
                # NB3 偶尔仍回不透明图：退回绿幕提示词再试一次
                logger.warning("[puppet] layer %s native alpha missing, retry with chroma key", layer_id)
                fallback_prompt = build_layer_prompt(describe, key_hex, native_alpha=False)
                raw_img = await _call_image(fallback_prompt, timeout=LAYER_CALL_TIMEOUT, step=f"单层补抠(绿幕)·{layer['label']}")
            _accept_image(layer, raw_img, require_native_alpha=False)
        except Exception as exc:  # noqa: BLE001 - 单层失败不能拖垮整张图
            logger.warning("[puppet] layer %s failed: %s", layer_id, exc)
            _discard_layer_files(layer_id)
            layer.update({"status": "fallback", "message": str(exc)[:300]})
        return layer

    semaphore = asyncio.Semaphore(MAX_CONCURRENT_LAYERS)
    done_count = 0
    counter_lock = asyncio.Lock()

    async def _run_layer(part: dict[str, Any]) -> dict[str, Any]:
        nonlocal done_count
        async with semaphore:
            layer = await _process_layer(part)
        async with counter_lock:
            done_count += 1
            await _progress(done_count, f"已抠出「{layer['label']}」（{done_count}/{total}）…")
        return layer

    published = False
    try:
        remaining_parts = list(parts)
        if total >= 2 and native_alpha and BATCH_SPLIT_ENABLED:
            await _progress(0, f"一次请求同时抠出 {total} 个部位（批量多层）…")
            batch_images: list[Image.Image] = []
            try:
                batch_images = await _call_images(
                    build_batch_layer_prompt([part["description"] for part in parts]),
                    timeout=BATCH_CALL_TIMEOUT,
                    step="批量多层拆件",
                )
            except Exception as exc:  # noqa: BLE001 - 批量失败就逐层单抠
                logger.warning("[puppet] batch split failed, fall back to single layers: %s", exc)
            if batch_images and len(batch_images) != total:
                # 张数对不上就无法按顺序映射（错位会把 A 部位当成 B 部位），整批弃用
                logger.warning(
                    "[puppet] batch split returned %s images for %s parts, falling back to single layers",
                    len(batch_images), total,
                )
                batch_images = []
            if len(batch_images) == total:
                remaining_parts = []
                for part, raw_img in zip(parts, batch_images):
                    layer = _blank_layer(part)
                    try:
                        _accept_image(layer, raw_img, require_native_alpha=True)
                        if layer["coverage"] < BATCH_MIN_COVERAGE:
                            raise RuntimeError(
                                f"批量层疑似只抠出一部分（覆盖率 {layer['coverage']:.2%}）"
                            )
                        layers_by_id[layer["id"]] = layer
                    except Exception as exc:  # noqa: BLE001 - 这一层退回单层重抠
                        logger.warning(
                            "[puppet] batch layer %s rejected (%s), retry single layer", part["id"], exc,
                        )
                        _discard_layer_files(part["id"])
                        remaining_parts.append(part)
                done_count = len(layers_by_id)

        if remaining_parts:
            await _progress(
                done_count,
                f"逐层抠出剩余 {len(remaining_parts)} 个部位"
                f"（同时 {min(MAX_CONCURRENT_LAYERS, len(remaining_parts))} 路）…",
            )
            single_layers = list(await asyncio.gather(*(_run_layer(part) for part in remaining_parts)))
            for layer in single_layers:
                layers_by_id[layer["id"]] = layer
        layers = [layers_by_id[part["id"]] for part in parts]

        # 去重：模型偶尔把同一块区域重复抠成两层（左右长发束实测撞过），保留先出现的那层
        accepted_masks: list[tuple[str, str, np.ndarray]] = []
        for layer in layers:
            if layer["status"] != "ok":
                continue
            layer_id = layer["id"]
            try:
                mask_arr = np.asarray(Image.open(masks_dir / f"{layer_id}.png").convert("L")) > 127
            except Exception:  # noqa: BLE001 - 读不到蒙版就不做去重判断
                continue
            duplicate_of: tuple[str, str] | None = None
            for other_id, other_label, other_mask in accepted_masks:
                inter = int(np.logical_and(mask_arr, other_mask).sum())
                union = int(np.logical_or(mask_arr, other_mask).sum())
                if union and inter / union >= DUPLICATE_IOU_THRESHOLD:
                    duplicate_of = (other_id, other_label)
                    break
            if duplicate_of:
                other_id, other_label = duplicate_of
                logger.info(
                    "[puppet] layer %s duplicates %s (IoU>=%.2f), skipped",
                    layer_id, other_id, DUPLICATE_IOU_THRESHOLD,
                )
                for stale in (parts_dir / f"{layer_id}.png", masks_dir / f"{layer_id}.png"):
                    stale.unlink(missing_ok=True)
                layer.update({
                    "status": "fallback",
                    "coverage": 0.0,
                    "part_path": "",
                    "part_url": "",
                    "mask_path": "",
                    "mask_url": "",
                    "anchor": [0.5, 0.5],
                    "message": f"与「{other_label}」是同一块区域（重复），已跳过",
                })
                continue
            accepted_masks.append((layer_id, layer["label"], mask_arr))

        isolated_descriptions = [
            _base_desc(layer["description"]) for layer in layers if layer["status"] == "ok"
        ]

        # ---- 3. 生成干净底图（整件擦掉可动部位 + 局部补全） ----
        # 底图补全候选连接器：页面显式指定优先；否则先用拆图连接器，遇到内容安全审核
        # （451 content_policy）或失败时自动切 gpt-image-2 系连接器兜底。
        base_info: dict[str, Any] = {"status": "", "message": "", "path": "", "url": ""}
        ok_layers = [layer for layer in layers if layer["status"] == "ok"]
        if ok_layers:
            await _progress(total + 1, "补全干净底图（去掉可动部位）…")
            final_base_path = output_dir / "base.png"
            prompt = build_base_prompt(isolated_descriptions, extra=base_prompt_extra)
            candidates: list[str | None] = [base_provider] if base_provider else [connector_name or None]
            if not base_provider:
                # 查兜底连接器（无 DB / 测试环境查不到就跳过，不影响主流程）
                try:
                    fallback = await _pick_base_fallback_connector(exclude=connector_name)
                except Exception as exc:  # noqa: BLE001 - 查兜底失败不影响主流程
                    logger.warning("[puppet] pick base fallback connector failed: %s", exc)
                    fallback = None
                if fallback and fallback not in candidates:
                    candidates.append(fallback)

            clean_raw: Image.Image | None = None
            base_error: Exception | None = None
            used_provider = ""
            for candidate in candidates:
                try:
                    clean_raw = await _call_image(
                        prompt, timeout=BASE_CALL_TIMEOUT, provider_override=candidate,
                        step=f"干净底图·{candidate or connector_name or '(自动)'}",
                    )
                    used_provider = candidate or connector_name or ""
                    break
                except Exception as exc:  # noqa: BLE001 - 换连接器再试，都失败才退回原图
                    base_error = exc
                    logger.warning(
                        "[puppet] base plate failed on %s: %s",
                        candidate or connector_name, exc,
                    )
                    continue

            if clean_raw is not None:
                clean_raw.save(raw_dir / "base.png", format="PNG")
                plate = clean_raw.convert("RGB")
                if plate.size != target_size:
                    plate = plate.resize(target_size, Image.LANCZOS)
                plate.save(staging / "base.png", format="PNG")
                suffix = f"（{used_provider}）" if len(candidates) > 1 and used_provider else ""
                base_info = {
                    "status": "ok",
                    "message": f"已补全干净底图（可动部位已移除）{suffix}",
                    "path": str(final_base_path),
                    "url": f"{url_prefix}/base.png",
                }
            else:
                source.save(staging / "base.png", format="PNG")
                base_info = {
                    "status": "fallback",
                    "message": f"底图补全失败（{base_error}），暂用原图作底，移动时可能有残影",
                    "path": str(final_base_path),
                    "url": f"{url_prefix}/base.png",
                }
            _publish()
            published = True
    finally:
        if not published:
            shutil.rmtree(staging, ignore_errors=True)

    await _progress(total + 2, "拆层完成")
    return layers, analysis, base_info
