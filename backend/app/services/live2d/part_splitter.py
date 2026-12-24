"""Live2D 皮套拆层（B 线）：NB3 批量多层拆出 Live2D 固定部位 + 锚点/包围盒清单。

和木偶动图（A 线）的区别：
- 木偶是「可动部位由视觉 LLM 自由列 1~4 个」，只追求会晃；
- 皮套需要**固定的一套 Live2D 部位**（后发 / 身体 / 干净脸 / 左右眼 / 嘴 / 眉 / 前发），
  每个部位有固定 z 序、已知语义，才能做眨眼 / 张嘴 / 转头参数和导出 PSD。

流程（复用 A 线已经验证过的批量多层 / 补抠 / 重试 / 去重）：
1. **结构层批量**（1 次请求）：后发、身体、脸部基底（去掉五官）、前发；
2. **五官层批量**（1 次请求）：左眼、右眼、嘴、眉毛；
   批量里张数对不上 / 覆盖率不达标的层，逐层单抠补齐（并发 2，带 3 次重试）；
3. 每层落盘全画布透明 PNG（parts/）+ 蒙版（masks/）+ 原始返回（raw/），
   算出归一化锚点 `anchor` 与包围盒 `bbox`，再按 z 序拼一张 `composite.png` 供预览；
4. `manifest.json` 记录全部元数据（PSD 导出和网页皮套都只读它）。

所有层都是**原图坐标系全画布**的透明 PNG：PSD 直接按整画布叠图层即可保持对齐，
网页端按 z 序叠画也不需要任何裁剪 / 偏移换算。
"""
from __future__ import annotations

import asyncio
import json
import logging
import shutil
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Awaitable, Callable, Sequence

import numpy as np
from PIL import Image

from app.services.live2d.eye_detail import derive_eye_sublayers
from app.services.live2d.local_face_parts import extract_local_face_parts
from app.services.puppet_motion import splitter as puppet
from app.services.puppet_motion.splitter import (
    BATCH_CALL_TIMEOUT,
    BATCH_SPLIT_ENABLED,
    DUPLICATE_IOU_THRESHOLD,
    LAYER_CALL_TIMEOUT,
    MAX_CALL_ATTEMPTS,
    MAX_CONCURRENT_LAYERS,
    _has_usable_alpha,
    _is_transient_error,
    build_batch_layer_prompt,
    build_layer_prompt,
    choose_connector,
    compute_anchor,
    derive_alpha,
    pick_key_color,
)

logger = logging.getLogger("ylcraft.live2d.parts")

#: 拆层结果 schema 版本（前端 / PSD 导出 / 网页皮套按它判断字段）
MANIFEST_SCHEMA = "ylcraft/live2d-parts/v1"

#: 五官单抠质量不达标（覆盖率过低/过高、无透明通道）时的聚焦重试次数。
#: 只针对 features 组，避免结构大件成本翻倍；成功即返回，不额外调用。
FEATURE_QUALITY_RETRIES = 2

#: 五官聚焦重试时追加的约束：强调完整形状、唯一部位、不串到相邻五官
FEATURE_FOCUS_HINT = (
    " Focus on ONLY this exact feature and include its COMPLETE outline — "
    "do not omit any edge, do not shrink it to a tiny fragment, "
    "and do not include the other eye, eyebrows, mouth or surrounding skin. "
    "If part of this feature is hidden by hair, still extract the full visible feature cleanly."
)

#: 省钱模式默认 AI 调用硬上限（本地五官精剪不算 AI；设为 0 则完全不调用 AI）
BUDGET_DEFAULT_MAX_AI_CALLS = 1


class _BudgetExhausted(RuntimeError):
    """省钱模式 AI 调用额度用完（包括超时/失败尝试）时抛出，阻断任何隐式重试。"""

#: Live2D 固定部位目录（顺序 = 拆分轮次内顺序；z 越大越靠上）
#: - group: structural 大件（第一轮批量）/ features 五官（第二轮批量）
#: - min_coverage: 单层补抠时的最低覆盖率；batch_min_coverage: 批量层的最低覆盖率
#:   （批量会摊薄精度，五官本身面积就小，阈值单独定，避免把只抠出一点的层放进来）
#: - max_coverage: 超过说明把整张图/一大片背景都抠进来了
LIVE2D_PARTS: tuple[dict[str, Any], ...] = (
    {
        "id": "back_hair",
        "kind": "hair",
        "group": "structural",
        "label": "后发",
        "z": 10,
        "description": (
            "the back hair: all long hair that falls behind the head, neck and shoulders "
            "(behind the body, not the bangs or the side locks in front)"
        ),
        "min_coverage": 0.002,
        # 全身立绘人物占画布小（body≈15%），实测正常后发可低至 1.92%；
        # 省钱模式无重试，从 2.0% 放宽到 1.0%（配合位置校验仍拦住极小碎块）
        "batch_min_coverage": 0.01,
        "max_coverage": 0.85,
    },
    {
        "id": "body",
        "kind": "body",
        "group": "structural",
        "label": "身体（含服装）",
        "z": 20,
        "description": (
            "the body: neck, shoulders, torso, arms, hands and the outfit / clothing, "
            "excluding the head, face and all hair"
        ),
        "min_coverage": 0.01,
        "batch_min_coverage": 0.05,
        "max_coverage": 0.92,
    },
    {
        "id": "face_base",
        "kind": "face",
        "group": "structural",
        "label": "脸部基底（无五官）",
        "z": 30,
        "description": (
            "the clean head and face skin ONLY, with the eyes, eyebrows and mouth completely "
            "removed and the skin smoothly filled in (a blank faceless mannequin head), no hair"
        ),
        "min_coverage": 0.005,
        "batch_min_coverage": 0.02,
        "max_coverage": 0.65,
    },
    {
        "id": "front_hair",
        "kind": "hair",
        "group": "structural",
        "label": "前发（刘海）",
        "z": 50,
        "description": (
            "the front hair: bangs covering the forehead and side locks falling in front of "
            "the face and shoulders"
        ),
        "min_coverage": 0.002,
        "batch_min_coverage": 0.02,
        "max_coverage": 0.85,
    },
    {
        "id": "left_eye",
        "kind": "eye",
        "group": "features",
        "label": "左眼",
        "z": 40,
        "description": (
            "the single eye on the LEFT side of the image (viewer's left): the whole eye "
            "including iris, pupil, eyelashes and eyelid, with nothing else"
        ),
        "min_coverage": 0.0005,
        "batch_min_coverage": 0.0008,
        "max_coverage": 0.2,
    },
    {
        "id": "right_eye",
        "kind": "eye",
        "group": "features",
        "label": "右眼",
        "z": 41,
        "description": (
            "the single eye on the RIGHT side of the image (viewer's right): the whole eye "
            "including iris, pupil, eyelashes and eyelid, with nothing else"
        ),
        "min_coverage": 0.0005,
        "batch_min_coverage": 0.0008,
        "max_coverage": 0.2,
    },
    {
        "id": "mouth",
        "kind": "mouth",
        "group": "features",
        "label": "嘴",
        "z": 42,
        "description": (
            "the mouth only: lips and the inside of the mouth, with nothing else"
        ),
        "min_coverage": 0.0005,
        "batch_min_coverage": 0.0008,
        "max_coverage": 0.2,
    },
    {
        "id": "eyebrows",
        "kind": "brow",
        "group": "features",
        "label": "眉毛",
        "z": 43,
        "description": (
            "the eyebrows only: both eyebrows, with nothing else"
        ),
        "min_coverage": 0.0005,
        "batch_min_coverage": 0.0008,
        "max_coverage": 0.2,
    },
)

PART_BY_ID: dict[str, dict[str, Any]] = {part["id"]: part for part in LIVE2D_PARTS}

#: 拆层轮次：每轮一次批量请求（NB3 一次按顺序返回多张透明层）
SPLIT_ROUNDS: tuple[tuple[str, ...], ...] = (
    tuple(p["id"] for p in LIVE2D_PARTS if p["group"] == "structural"),
    tuple(p["id"] for p in LIVE2D_PARTS if p["group"] == "features"),
)

#: 拆层入口的测试注入点
ImageGenerator = Callable[[Any], Awaitable[Any]]
ProgressCallback = Callable[[int, str], Awaitable[None] | None]


def _blank_layer(part: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": part["id"],
        "kind": part["kind"],
        "group": part["group"],
        "label": part["label"],
        "description": part["description"],
        "z": part["z"],
        "status": "fallback",
        "coverage": 0.0,
        "message": "",
        "part_path": "",
        "part_url": "",
        "mask_path": "",
        "mask_url": "",
        "anchor": [0.5, 0.5],
        "bbox": [0.0, 0.0, 1.0, 1.0],
    }


def _bbox_of(alpha: np.ndarray) -> list[float]:
    """透明层的归一化包围盒 [x0, y0, x1, y1]（alpha>0.5 的范围）。"""
    mask = alpha > 0.5
    ys, xs = np.where(mask)
    if len(ys) == 0:
        return [0.0, 0.0, 1.0, 1.0]
    h, w = mask.shape
    return [
        round(float(xs.min()) / max(1, w), 4),
        round(float(ys.min()) / max(1, h), 4),
        round(float(xs.max() + 1) / max(1, w), 4),
        round(float(ys.max() + 1) / max(1, h), 4),
    ]


def compose_layers(
    source_size: tuple[int, int],
    layers: Sequence[dict[str, Any]],
    *,
    parts_dir: Path | None = None,
) -> Image.Image:
    """按 z 序把 ok 层叠成一张透明合成图（预览 / 缩略图用）。

    parts_dir 给定时从该目录按 `{id}.png` 读层文件（拆层发布前读 staging 用），
    否则用 layer["part_path"]。
    """
    canvas = Image.new("RGBA", source_size, (0, 0, 0, 0))
    ordered = sorted(
        (layer for layer in layers if layer.get("status") == "ok"),
        key=lambda layer: int(layer.get("z", 0)),
    )
    for layer in ordered:
        path = (parts_dir / f"{layer['id']}.png") if parts_dir is not None else Path(str(layer.get("part_path") or ""))
        if not path.is_file():
            continue
        with Image.open(path) as img:
            rgba = img.convert("RGBA")
            if rgba.size != source_size:
                rgba = rgba.resize(source_size, Image.LANCZOS)
            canvas = Image.alpha_composite(canvas, rgba)
    return canvas


async def split_live2d_parts(
    source_path: Path,
    output_dir: Path,
    url_prefix: str,
    *,
    provider: str | None = None,
    native_alpha: bool | None = None,
    image_generator: ImageGenerator | None = None,
    on_progress: ProgressCallback | None = None,
    mode: str = "standard",
    budget_max_ai_calls: int = BUDGET_DEFAULT_MAX_AI_CALLS,
) -> dict[str, Any]:
    """拆出 Live2D 固定部位，返回 manifest。

    mode:
        - ``"standard"``：原有流程（结构批量 + 五官单抠 + 质量重试），调用次数不封顶；
        - ``"budget"``：省钱模式 —— 先 0-AI 本地精剪脸底/纯眼睛/嘴，再用最多
          ``budget_max_ai_calls`` 次 AI 批量补结构大件（后发/身体/前发，缺脸底时一起补）。
          硬上限按真实发起请求计数（含超时失败与网络重试），绝不自动补抠重试；
          无原生透明底的返回图直接本地色键救回；位置异常的零件拒收并标 fallback。

    Raises:
        RuntimeError: 没有可用图像连接器 / AIService 未初始化 / 原图不可读（budget_max_ai_calls=0 时无需连接器）。
    """
    from app.services.ai.types import ImageGenerationRequest

    source = Image.open(source_path).convert("RGB")
    target_size = source.size
    key_hex, key_rgb = pick_key_color(source)

    is_budget = mode == "budget"
    ai_calls = 0

    connector_name = ""
    connector_info: dict[str, Any] | None = None
    if image_generator is None and not (is_budget and budget_max_ai_calls <= 0):
        from app.services.ai.service import get_ai_service

        service = get_ai_service()
        if not service.is_loaded():
            raise RuntimeError("AIService 未初始化，无法调用图像连接器")
        connectors = await puppet._query_ai_connectors("image")
        if not connectors:
            raise RuntimeError("没有启用的图像连接器，无法 AI 拆层")
        connector_info = choose_connector(
            connectors,
            provider,
            prefer_keywords=("nano-banana-3", "banana-3", "banana"),
            fallback_flag="support_reference_image",
        )
        connector_name = connector_info["name"]
        image_generator = service.generate_image

    native_alpha = puppet._supports_native_alpha(connector_info) if native_alpha is None else bool(native_alpha)

    # staging 原子替换：新拆失败时旧零件/旧 manifest 原样保留
    staging = output_dir / f".staging-{uuid.uuid4().hex[:8]}"
    parts_dir = staging / "parts"
    masks_dir = staging / "masks"
    raw_dir = staging / "raw"
    for directory in (parts_dir, masks_dir, raw_dir):
        directory.mkdir(parents=True, exist_ok=True)

    async def _progress(step: int, text: str) -> None:
        if not on_progress:
            return
        maybe = on_progress(step, text)
        if asyncio.iscoroutine(maybe):
            await maybe

    async def _call_images(prompt: str, *, timeout: float) -> list[Image.Image]:
        """调用图像模型并返回全部返回图；标准模式对临时错误自动重试，省钱模式受硬上限约束。"""
        nonlocal ai_calls
        attempts = 1 if is_budget else MAX_CALL_ATTEMPTS
        last_error: Exception | None = None
        for attempt in range(1, attempts + 1):
            if is_budget and ai_calls >= budget_max_ai_calls:
                raise _BudgetExhausted(
                    f"省钱模式 AI 调用已达硬上限（{budget_max_ai_calls} 次），不再重试"
                )
            ai_calls += 1
            req = ImageGenerationRequest(
                prompt=prompt,
                source_image=str(source_path),
                provider=connector_name,
                model="",
                size=f"{target_size[0]}x{target_size[1]}",
            )
            try:
                result = await asyncio.wait_for(image_generator(req), timeout=timeout)
            except Exception as exc:  # noqa: BLE001 - 超时/网络异常按临时错误判断
                last_error = exc
                is_transient = isinstance(exc, asyncio.TimeoutError) or _is_transient_error(str(exc))
                if attempt < attempts and is_transient:
                    logger.warning(
                        "[live2d] image call failed (attempt %s/%s), retrying: %s",
                        attempt, attempts, exc,
                    )
                    await asyncio.sleep(puppet.RETRY_DELAY * attempt)
                    continue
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
                    return images
            error = getattr(result, "error", "") or "图像模型未返回图片"
            last_error = RuntimeError(error)
            if attempt < attempts and _is_transient_error(error):
                logger.warning(
                    "[live2d] image call error (attempt %s/%s), retrying: %s",
                    attempt, attempts, error,
                )
                await asyncio.sleep(puppet.RETRY_DELAY * attempt)
                continue
            raise last_error
        raise last_error or RuntimeError("图像模型未返回图片")

    async def _call_image(prompt: str, *, timeout: float) -> Image.Image:
        images = await _call_images(prompt, timeout=timeout)
        return images[0]

    def _accept_image(
        layer: dict[str, Any], raw_img: Image.Image, *, require_native_alpha: bool, batch: bool
    ) -> None:
        part = PART_BY_ID[layer["id"]]
        layer_id = layer["id"]
        if require_native_alpha and not _has_usable_alpha(raw_img):
            raise RuntimeError("返回图没有透明通道（不是 RGBA）")
        raw_img.save(raw_dir / f"{layer_id}.png", format="PNG")
        rgba, mask, coverage = derive_alpha(raw_img, key_rgb, target_size)
        floor = float(part["batch_min_coverage"] if batch else part["min_coverage"])
        ceil = float(part["max_coverage"])
        if coverage < floor:
            raise RuntimeError(
                f"覆盖率过低（{coverage:.2%} < {floor:.2%}）"
                + ("，批量层疑似只抠出一部分" if batch else "")
            )
        if coverage > ceil:
            raise RuntimeError(f"覆盖率过高（{coverage:.2%} > {ceil:.2%}），疑似把整片背景都抠进来了")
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
            "bbox": _bbox_of(alpha_arr),
            "message": "透明零件（批量多层）" if batch else "透明零件（单层补抠）",
        })

    def _discard_layer_files(layer_id: str) -> None:
        for stale in (
            parts_dir / f"{layer_id}.png",
            masks_dir / f"{layer_id}.png",
            raw_dir / f"{layer_id}.png",
        ):
            stale.unlink(missing_ok=True)

    async def _process_single(part: dict[str, Any]) -> dict[str, Any]:
        layer = _blank_layer(part)
        layer_id = layer["id"]
        describe = layer["description"]
        is_feature = part["group"] == "features"
        attempts = 1 + (FEATURE_QUALITY_RETRIES if is_feature else 0)
        last_error: Exception | None = None
        for attempt in range(1, attempts + 1):
            # 五官拆不全（覆盖率低/无透明）时，换更强约束的聚焦提示词重抠；
            # 成功即返回，不额外调用；结构大件仍保持单次，成本不翻倍。
            focused = describe if attempt == 1 else f"{describe}{FEATURE_FOCUS_HINT}"
            try:
                prompt = build_layer_prompt(focused, key_hex, native_alpha=native_alpha)
                raw_img = await _call_image(prompt, timeout=LAYER_CALL_TIMEOUT)
                if native_alpha and not _has_usable_alpha(raw_img):
                    logger.warning("[live2d] layer %s native alpha missing, retry with chroma key", layer_id)
                    raw_img = await _call_image(
                        build_layer_prompt(focused, key_hex, native_alpha=False), timeout=LAYER_CALL_TIMEOUT
                    )
                _accept_image(layer, raw_img, require_native_alpha=False, batch=False)
                if attempt > 1:
                    layer["message"] = f"透明零件（聚焦补抠 第{attempt}次）"
                    logger.info("[live2d] layer %s succeeded on focused attempt %s", layer_id, attempt)
                return layer
            except Exception as exc:  # noqa: BLE001 - 单层失败不能拖垮整张图
                last_error = exc
                _discard_layer_files(layer_id)
                logger.warning(
                    "[live2d] layer %s attempt %s/%s failed: %s",
                    layer_id, attempt, attempts, exc,
                )
        layer.update({"status": "fallback", "message": str(last_error or "未抠出")[:300]})
        return layer

    layers_by_id: dict[str, dict[str, Any]] = {}
    semaphore = asyncio.Semaphore(MAX_CONCURRENT_LAYERS)
    total = len(LIVE2D_PARTS)
    done_count = 0
    counter_lock = asyncio.Lock()

    async def _run_single(part: dict[str, Any]) -> dict[str, Any]:
        nonlocal done_count
        async with semaphore:
            layer = await _process_single(part)
        async with counter_lock:
            done_count += 1
            await _progress(done_count, f"已抠出「{layer['label']}」（{done_count}/{total}）…")
        return layer

    def _position_ok(part_id: str, alpha_arr: np.ndarray) -> bool:
        """结构大件位置常识校验（防止 AI 把脸/头发漂到胸口或脚底后照单全收）。"""
        ys, xs = np.where(alpha_arr > 0.5)
        if ys.size == 0:
            return False
        h, w = alpha_arr.shape
        cy_n, cx_n = float(ys.mean() / h), float(xs.mean() / w)
        y0_n = float(ys.min() / h)
        if part_id in ("back_hair", "front_hair"):
            return y0_n < 0.65  # 头发应从头部区域往下延伸，不能全漂在下半身
        if part_id == "body":
            return cy_n > 0.2 and 0.05 < cx_n < 0.95
        if part_id == "face_base":
            return cy_n < 0.75 and 0.15 < cx_n < 0.85
        return True

    def _save_local_layer(layer: dict[str, Any], info: dict[str, Any]) -> None:
        rgba = info["image"]
        alpha_arr = np.asarray(rgba.getchannel("A")).astype(np.float32) / 255.0
        mask = Image.fromarray(np.clip(alpha_arr * 255, 0, 255).astype(np.uint8), "L")
        name = layer["id"]
        rgba.save(parts_dir / f"{name}.png", format="PNG")
        mask.save(masks_dir / f"{name}.png", format="PNG")
        cov = float((alpha_arr > 0.5).mean())
        layer.update({
            "status": "ok",
            "coverage": round(cov, 6),
            "part_path": str(output_dir / "parts" / f"{name}.png"),
            "part_url": f"{url_prefix}/parts/{name}.png",
            "mask_path": str(output_dir / "masks" / f"{name}.png"),
            "mask_url": f"{url_prefix}/masks/{name}.png",
            "anchor": compute_anchor(alpha_arr, layer["kind"]),
            "bbox": _bbox_of(alpha_arr),
            "message": info["message"],
            "source_method": "local",
        })
        layers_by_id[name] = layer

    async def _run_budget_mode() -> None:
        """省钱模式主流程：本地 0-AI 五官 → 单次结构批量（硬上限）→ 剩余标 fallback 绝不重试。"""
        nonlocal done_count
        local_parts: dict[str, dict[str, Any]] = {}
        if budget_max_ai_calls >= 0:
            await _progress(0, "省钱模式：先本地 0-AI 精剪脸底、纯眼睛和嘴…")
            try:
                local_parts = extract_local_face_parts(source)
            except Exception as exc:  # noqa: BLE001 - 本地失败不拖垮结构层
                logger.warning("[live2d] budget local face extract failed: %s", exc)
                local_parts = {}
            for part_id, info in local_parts.items():
                if part_id in PART_BY_ID:
                    _save_local_layer(_blank_layer(PART_BY_ID[part_id]), info)
        done_count = len(layers_by_id)
        await _progress(done_count, f"本地已裁好 {done_count} 个部位（0 次 AI），准备批量补结构大件…")

        # 结构层只走 1 次批量（预算允许时）；本地缺脸底时一起塞进这次批量补
        struct_ids = [
            pid for pid in ("back_hair", "body", "front_hair")
            if pid not in layers_by_id
        ]
        if "face_base" not in layers_by_id:
            struct_ids.append("face_base")
        missing_features = [
            p["id"] for p in LIVE2D_PARTS
            if p["group"] == "features" and p["id"] not in layers_by_id
        ]

        if struct_ids and ai_calls < budget_max_ai_calls:
            struct_parts = [PART_BY_ID[pid] for pid in struct_ids]
            await _progress(
                done_count,
                f"省钱模式：用 1 次 AI 批量抠出结构部位（{'、'.join(p['label'] for p in struct_parts)}），"
                "不带透明底就本地抠绿幕、失败不自动重画…",
            )
            batch_images: list[Image.Image] = []
            batch_error = ""
            try:
                batch_images = await _call_images(
                    build_batch_layer_prompt([p["description"] for p in struct_parts]),
                    timeout=BATCH_CALL_TIMEOUT,
                )
            except Exception as exc:  # noqa: BLE001 - 省钱模式任何失败都不触发二次 AI
                batch_error = str(exc)[:200]
                logger.warning("[live2d] budget batch failed (no retry): %s", exc)

            if batch_images and len(batch_images) == len(struct_parts):
                for part, raw_img in zip(struct_parts, batch_images):
                    layer = _blank_layer(part)
                    layer_id = layer["id"]
                    try:
                        # 关键：require_native_alpha=False —— 没透明通道直接本地色键，绝不重调 AI
                        _accept_image(layer, raw_img, require_native_alpha=False, batch=True)
                        alpha_arr = np.asarray(
                            Image.open(masks_dir / f"{layer_id}.png").convert("L")
                        ).astype(np.float32) / 255.0
                        if not _position_ok(layer_id, alpha_arr):
                            raise RuntimeError("零件位置异常（疑似漂到非对应身体区域）")
                        layer["message"] = (
                            "AI 批量·透明零件" if _has_usable_alpha(raw_img)
                            else "AI 批量·本地抠绿幕（0 额外 AI）"
                        )
                        layer["source_method"] = "ai_batch_budget"
                        layers_by_id[layer_id] = layer
                        done_count += 1
                        await _progress(done_count, f"已就位「{layer['label']}」")
                    except Exception as exc:  # noqa: BLE001
                        _discard_layer_files(layer_id)
                        layer.update({"status": "fallback", "message": f"省钱模式未重试：{str(exc)[:160]}"})
                        layers_by_id[layer_id] = layer
            else:
                for part in struct_parts:
                    layer = _blank_layer(part)
                    reason = (
                        batch_error if batch_error
                        else f"批量返回张数不符（实得 {len(batch_images)}/{len(struct_parts)}），省钱模式不重试"
                    )
                    layer["message"] = reason
                    layers_by_id[part["id"]] = layer

        # 本地没裁出来的五官：省钱模式不再花 AI 补，明确告知原因
        for fid in missing_features:
            if fid in layers_by_id and layers_by_id[fid]["status"] == "ok":
                continue
            layer = _blank_layer(PART_BY_ID[fid])
            if fid == "eyebrows" and layers_by_id.get("face_base", {}).get("source_method") == "local":
                layer["message"] = "眉毛已保留在本地脸底上随脸一起动（不单独出眉层，避免刘海串色）"
            else:
                layer["message"] = (
                    "省钱模式：本地未认出（常见原因：灰/黑等低饱和瞳、刘海遮一只眼、侧脸），未额外花 AI 补抠；"
                    "可关掉省钱模式用标准拆层"
                )
            layers_by_id[fid] = layer

        for part in LIVE2D_PARTS:
            layers_by_id.setdefault(part["id"], _blank_layer(part))

    published = False
    try:
        if is_budget:
            await _run_budget_mode()
        round_index = 0
        for round_ids in (() if is_budget else SPLIT_ROUNDS):
            round_index += 1
            round_parts = [PART_BY_ID[part_id] for part_id in round_ids]
            remaining_parts: list[dict[str, Any]] = list(round_parts)
            # 实测 NB3 批量返回五官层时普遍丢透明通道（非 RGBA），必然退回单层；
            # 五官轮直接逐层单抠，省掉一次注定失败的批量请求（~40s / 1 次调用）。
            batch_eligible = all(part["group"] == "structural" for part in round_parts)
            if batch_eligible and native_alpha and BATCH_SPLIT_ENABLED and len(round_parts) >= 2:
                await _progress(
                    done_count,
                    f"第 {round_index} 轮：一次请求批量抠出 {len(round_parts)} 个部位"
                    f"（{'、'.join(p['label'] for p in round_parts)}）…",
                )
                batch_images: list[Image.Image] = []
                try:
                    batch_images = await _call_images(
                        build_batch_layer_prompt([p["description"] for p in round_parts]),
                        timeout=BATCH_CALL_TIMEOUT,
                    )
                except Exception as exc:  # noqa: BLE001 - 批量失败就逐层单抠
                    logger.warning("[live2d] batch round %s failed, fall back to singles: %s", round_index, exc)
                if batch_images and len(batch_images) != len(round_parts):
                    logger.warning(
                        "[live2d] batch round %s returned %s images for %s parts, falling back to singles",
                        round_index, len(batch_images), len(round_parts),
                    )
                    batch_images = []
                if len(batch_images) == len(round_parts):
                    remaining_parts = []
                    for part, raw_img in zip(round_parts, batch_images):
                        layer = _blank_layer(part)
                        try:
                            _accept_image(layer, raw_img, require_native_alpha=True, batch=True)
                            layers_by_id[layer["id"]] = layer
                        except Exception as exc:  # noqa: BLE001 - 这一层退回单层重抠
                            logger.warning(
                                "[live2d] batch layer %s rejected (%s), retry single layer", part["id"], exc,
                            )
                            _discard_layer_files(part["id"])
                            remaining_parts.append(part)
                    done_count = len(layers_by_id)
            if remaining_parts:
                await _progress(
                    done_count,
                    f"第 {round_index} 轮：逐层抠出剩余 {len(remaining_parts)} 个部位"
                    f"（同时 {min(MAX_CONCURRENT_LAYERS, len(remaining_parts))} 路）…",
                )
                single_layers = list(await asyncio.gather(*(_run_single(part) for part in remaining_parts)))
                for layer in single_layers:
                    layers_by_id[layer["id"]] = layer

        layers = [layers_by_id[part["id"]] for part in LIVE2D_PARTS]

        # 去重：结构大件偶尔被模型重复抠成两层（如两侧头发），保留先出现的那层；
        # 五官（左右眼/嘴/眉）是各自独立的部位，面积小且允许轻微重叠，不做去重，
        # 否则模型偶尔把右眼抠偏到左眼位置时，右眼整层会被误删。
        accepted_masks: list[tuple[str, str, str, np.ndarray]] = []
        for layer in layers:
            if layer["status"] != "ok" or layer["group"] != "structural":
                continue
            layer_id = layer["id"]
            try:
                mask_arr = np.asarray(Image.open(masks_dir / f"{layer_id}.png").convert("L")) > 127
            except Exception:  # noqa: BLE001 - 读不到蒙版就不做去重判断
                continue
            duplicate_of: tuple[str, str] | None = None
            for other_id, other_label, other_group, other_mask in accepted_masks:
                if other_group != layer["group"]:
                    continue
                inter = int(np.logical_and(mask_arr, other_mask).sum())
                union = int(np.logical_or(mask_arr, other_mask).sum())
                if union and inter / union >= DUPLICATE_IOU_THRESHOLD:
                    duplicate_of = (other_id, other_label)
                    break
            if duplicate_of:
                other_id, other_label = duplicate_of
                logger.info(
                    "[live2d] layer %s duplicates %s (IoU>=%.2f), skipped",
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
                    "bbox": [0.0, 0.0, 1.0, 1.0],
                    "message": f"与「{other_label}」是同一块区域（重复），已跳过",
                })
                continue
            accepted_masks.append((layer_id, layer["label"], layer["group"], mask_arr))

        # 眼睛精拆（果冻眼）：从已抠好的整眼派生「眼白 / 虹膜」两层，
        # 零额外 AI 调用、与主层 100% 对齐；检测不到清晰圆形虹膜时优雅降级（无子层）。
        eye_detail_count = 0
        for layer in layers:
            if layer["status"] != "ok" or layer["kind"] != "eye":
                continue
            eye_path = parts_dir / f"{layer['id']}.png"
            if not eye_path.is_file():
                continue
            try:
                with Image.open(eye_path) as eye_img:
                    derived = derive_eye_sublayers(eye_img.convert("RGBA"), layer["bbox"])
            except Exception as exc:  # noqa: BLE001 - 派生失败不影响整眼主层
                logger.warning("[live2d] eye detail %s failed: %s", layer["id"], exc)
                continue
            if not derived:
                continue
            sublayers: list[dict[str, Any]] = []
            for suffix, info in derived["layers"].items():
                name = f"{layer['id']}__{suffix}"
                sub_path = parts_dir / f"{name}.png"
                info["image"].save(sub_path, format="PNG")
                alpha_arr = np.asarray(info["image"].getchannel("A")).astype(np.float32) / 255.0
                sublayers.append({
                    "id": name,
                    "role": suffix,
                    "part_path": str(output_dir / "parts" / f"{name}.png"),
                    "part_url": f"{url_prefix}/parts/{name}.png",
                    # bbox 统一写整画布坐标（与主层一致）；alpha_arr 来自全画布子层图
                    "bbox": _bbox_of(alpha_arr),
                    "coverage": info["coverage"],
                    "anchor": compute_anchor(alpha_arr, "eye"),
                })
            if sublayers:
                layer["sublayers"] = sublayers
                layer["eye_detail_confidence"] = derived["confidence"]
                eye_detail_count += len(sublayers)

        ok_layers = [layer for layer in layers if layer["status"] == "ok"]
        if ok_layers:
            composite = compose_layers(target_size, layers, parts_dir=parts_dir)
            composite.save(staging / "composite.png", format="PNG")
            manifest = {
                "schema": MANIFEST_SCHEMA,
                "width": target_size[0],
                "height": target_size[1],
                "source_name": source_path.name,
                "created_at": datetime.now().isoformat(timespec="seconds"),
                "composite_path": str(output_dir / "composite.png"),
                "composite_url": f"{url_prefix}/composite.png",
                "layers": layers,
                "ok_count": len(ok_layers),
                "eye_detail_layers": eye_detail_count,
                "mode": mode,
                "ai_calls": ai_calls,
                "local_face_layers": sum(1 for layer in ok_layers if layer.get("source_method") == "local"),
            }
            (staging / "manifest.json").write_text(
                json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            # 原子发布
            for name in ("parts", "masks", "raw"):
                final = output_dir / name
                if final.is_dir():
                    shutil.rmtree(final, ignore_errors=True)
                staged = staging / name
                if staged.is_dir():
                    shutil.move(str(staged), str(final))
            for name in ("composite.png", "manifest.json"):
                staged_file = staging / name
                if staged_file.is_file():
                    target = output_dir / name
                    target.unlink(missing_ok=True)
                    shutil.move(str(staged_file), str(target))
            published = True
            await _progress(total + 1, f"拆层完成：{len(ok_layers)}/{total} 层可用")
            return manifest
        # 一层都没成功：不发布，旧结果留在磁盘上
        await _progress(total + 1, "拆层失败：没有可用层")
        return {
            "schema": MANIFEST_SCHEMA,
            "width": target_size[0],
            "height": target_size[1],
            "source_name": source_path.name,
            "created_at": datetime.now().isoformat(timespec="seconds"),
            "composite_path": "",
            "composite_url": "",
            "layers": layers,
            "ok_count": 0,
        }
    finally:
        if not published:
            shutil.rmtree(staging, ignore_errors=True)


__all__ = [
    "BUDGET_DEFAULT_MAX_AI_CALLS",
    "LIVE2D_PARTS",
    "MANIFEST_SCHEMA",
    "PART_BY_ID",
    "SPLIT_ROUNDS",
    "compose_layers",
    "split_live2d_parts",
]
