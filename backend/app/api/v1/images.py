"""
YLCraft — 图像生成 API

POST /api/v1/images/generate — 调用图像生成后端生成图片
GET  /api/v1/images/backends — 可用的图像后端列表
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import APIRouter, HTTPException, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlmodel import Session

from app.core.external_api_auth import optional_external_api_key
from app.core.user_auth import AuthenticatedPrincipal, get_authenticated_principal
from app.core.resource_auth import principal_owner_user_id
from app.core.task_queue import TaskStatus, get_task_queue
from app.db.database import get_session
from app.db.models.creative_project import CreativeProject, ProjectAssetLink, ProjectContent
from app.db.models.external_api_key import ExternalApiKey
from app.services.ai import get_ai_service, AIService
from app.services.ai_connector.health import recent_connector_health
from app.services.creative_project.visual_baseline import resolve_visual_baseline_asset_ids
from app.services.ai.service import ai_call_context
from app.services.ai.types import ImageCapability, ImageGenerationRequest, MediaType
from app.services.asset_hub.reference_resolver import merge_reference_images
from app.services.image_annotation import (
    MARKED_IMAGE_HINT,
    AnnotationError,
    annotation_payload_summary,
    build_effective_prompt,
    normalize_annotations,
)
from app.services.platform_log import service as platform_log
from app.services.ai.visual_planning import build_visual_planning_summary

router = APIRouter()
logger = logging.getLogger("ylcraft.images")


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _image_retry_payload(req) -> dict:
    """脱敏后的完整可重放参数，供事件日志「重发」使用。"""
    return {
        "prompt": req.prompt,
        "negative_prompt": req.negative_prompt or "",
        "size": req.size or "1024x1024",
        "provider": req.provider or "",
        "model": req.model or "",
        "seed": req.seed,
        "steps": req.steps,
        "cfg_scale": req.cfg_scale,
        "sampler": req.sampler or "euler",
        "project_id": req.project_id or "",
        "content_id": req.content_id or "",
        "source_type": req.source_type or "",
        "source_index": req.source_index or "",
        "source_title": req.source_title or "",
        "chapter_number": req.chapter_number or "",
        "planning_summary": req.planning_summary or {},
        "production_plan_id": req.production_plan_id or "",
        "production_node_id": req.production_node_id or "",
        # 批注必须一起带进重发参数：重发走的是同一个端点，少了这个字段就会重生成出一张
        # 「没带批注」的图——用户点重发却得到不同结果，且没有任何地方提示原因。
        # 与 prompt 一样属于用户输入，不做额外脱敏。
        "annotations": req.annotations or [],
        # 同理：带框标注图虽已混在 reference_images 里，但提示词里那段
        # 「不要把框线画进结果」的说明靠这个开关触发。丢了它，重发就会生成一张带红框的图。
        "annotation_marked_reference": req.annotation_marked_reference,
        # 动图参数同理必须一起带：重发走同一端点，少了它就会重生成出一张
        # **单张图**而不是多格图 —— 与用户刚看到的完全不同，且不会报任何错。
        "motion_gif": req.motion_gif or {},
    }


def _reference_image_summary(raw: str) -> str:
    """参考图入参摘要：http URL 原样、base64 data URL 记类型与长度，避免落库超长。"""
    if not raw:
        return ""
    if raw.startswith("data:"):
        prefix = raw.split(",", 1)[0] if "," in raw else "data"
        return f"{prefix}(len={len(raw)})"
    return raw


def _image_log_request(req) -> dict:
    """事件日志「调用详情」：含业务字段与参考图来源摘要，不含图片二进制。"""
    ref_imgs = [
        _reference_image_summary(x)
        for x in (req.reference_images or [])[:5]
    ]
    return {
        "reference_asset_ids": req.reference_asset_ids or [],
        "reference_images": ref_imgs,
        "reference_images_count": len(req.reference_images or []),
        "prompt": req.prompt,
        "negative_prompt": req.negative_prompt or "",
        "size": req.size or "1024x1024",
        "model": req.model or "",
        "seed": req.seed,
        "steps": req.steps,
        "cfg_scale": req.cfg_scale,
        "sampler": req.sampler or "euler",
        "lora": req.lora or "",
        "controlnet": req.controlnet or "",
        "project_id": req.project_id or "",
        "content_id": req.content_id or "",
        "source_type": req.source_type or "",
        "source_index": req.source_index or "",
        "source_title": req.source_title or "",
        "planning_summary": req.planning_summary or {},
        "production_plan_id": req.production_plan_id or "",
        "production_node_id": req.production_node_id or "",
    }


def _asset_generation_params(req: "ImageGenerateRequest") -> dict[str, Any]:
    """Keep Asset Hub metadata to supported, explicitly submitted controls.

    Sampling steps and sampler names are internal legacy defaults, not a
    current product capability, so they must never be persisted as asset facts.
    """
    explicit_fields = getattr(req, "model_fields_set", set())
    return {
        key: getattr(req, key)
        for key in ("cfg_scale", "lora", "controlnet")
        if key in explicit_fields and getattr(req, key) not in (None, "")
    }


def _image_log_actual_request(result, req) -> dict:
    """事件日志「调用详情」：优先用 backend diagnostics 中实际发送给大模型供应商的请求体。
    没有 diagnostics 时回退到 _image_log_request(req)。"""
    actual = getattr(result, "diagnostics", None) or {}
    body = actual.get("request_body")
    if body:
        return {
            "source": "actual_to_provider",
            "endpoint": actual.get("request_endpoint", ""),
            "request": body,
            "request_headers": actual.get("request_headers", {}),
            "attempts": actual.get("attempts", 1),
        }
    return {"source": "frontend_to_backend", "request": _image_log_request(req)}


def _image_log_actual_response(result, result_urls: list[str] | None = None) -> dict:
    """事件日志「响应详情」：合并 backend diagnostics 的供应商响应摘要与本地资源 URL。"""
    actual = getattr(result, "diagnostics", None) or {}
    excerpt = actual.get("response_excerpt", "")
    summary: dict = {
        "status_code": actual.get("response_status"),
        "excerpt": excerpt,
        "attempts": actual.get("attempts", 1),
    }
    if result_urls is not None:
        summary["asset_urls"] = result_urls
    return summary


def _preview_urls(local_paths: list[str] | None) -> list[str]:
    """本地生成文件 → 平台内部稳定预览地址。

    画布这类要长期保存的调用方不能存供应商的临时链接（URL 类供应商几小时后就失效），
    统一给 `/api/v1/assets/download?path=...`，跨机器可解析。
    """
    from app.services.asset_file_resolver import to_asset_download_url

    urls: list[str] = []
    for path in local_paths or []:
        value = str(path or "").strip()
        if not value:
            continue
        try:
            urls.append(to_asset_download_url(value))
        except Exception as exc:  # noqa: BLE001
            logger.warning("[ImageAPI] 生成预览地址失败 %s: %s", value[:120], exc)
    return urls


def _response_excerpt(data: dict, limit: int = 1000) -> str:
    try:
        text = json.dumps(data, ensure_ascii=False)
    except Exception:
        text = str(data)
    if len(text) > limit:
        return text[:limit] + "...(truncated)"
    return text


async def _create_generated_image_asset_hub(
    session,
    *,
    image_path: str,
    prompt: str,
    provider: str,
    model: str,
    source_url: str = "",
    negative_prompt: str = "",
    size: str = "",
    seed: int | None = None,
    generation_params: dict | None = None,
    lineage: dict | None = None,
    owner_user_id: str | None = None,
) -> str:
    from app.services.asset_hub import AssetHubFacade

    result = await AssetHubFacade(session).create_generated_image(
        file_path=image_path,
        prompt=prompt,
        provider=provider,
        model=model,
        source_url=source_url,
        negative_prompt=negative_prompt,
        size=size,
        seed=seed,
        generation_params=generation_params,
        lineage=lineage,
        owner_user_id=owner_user_id,
    )
    return result.node_id


async def _try_create_generated_image_asset_hub(*, context: str, **kwargs) -> str:
    """Persist a generated image without leaking a failed DB transaction upstream."""
    from app.db.database import get_async_session

    try:
        async with get_async_session() as session:
            async with session.begin_nested():
                return await _create_generated_image_asset_hub(session, **kwargs)
    except SQLAlchemyError as exc:
        logger.warning("%s: failed to save generated image to Asset Hub: %s", context, exc)
    except Exception as exc:
        logger.warning("%s: failed to save generated image to Asset Hub: %s", context, exc)
    return ""


async def _create_generated_image_artifact(
    session,
    *,
    project_id: str = "",
    content_id: str = "",
    task_id: str = "",
    image_index: int = 0,
    **kwargs,
) -> tuple[str, str]:
    """Create one generated image and its project edge in one DB transaction.

    Asset Hub is the canonical image record. A project-scoped generation is not
    production-complete until the canonical record and the project lineage edge
    have both been written. Non-project generations intentionally return an
    empty link id.
    """
    asset_id = await _create_generated_image_asset_hub(session, **kwargs)
    if not project_id:
        return asset_id, ""

    project = await session.get(CreativeProject, project_id)
    if project is None:
        raise ValueError(f"Project not found for generated image: {project_id}")

    if content_id:
        content = await session.get(ProjectContent, content_id)
        if content is None or content.project_id != project_id:
            raise ValueError(f"Project content not found for generated image: {content_id}")

    existing = await session.execute(
        select(ProjectAssetLink).where(
            ProjectAssetLink.project_id == project_id,
            ProjectAssetLink.asset_id == asset_id,
            ProjectAssetLink.content_id == (content_id or None),
            ProjectAssetLink.role == "generated",
        )
    )
    link = existing.scalars().first()
    if link is None:
        link = ProjectAssetLink(
            project_id=project_id,
            asset_id=asset_id,
            content_id=content_id or None,
            role="generated",
            relation="derived_from",
            metadata_json=json.dumps(
                {
                    "source": "image_generation",
                    "task_id": task_id,
                    "image_index": image_index,
                },
                ensure_ascii=False,
            ),
        )
        session.add(link)
        await session.flush()
    return asset_id, str(link.id)


async def _try_create_generated_image_artifact(*, context: str, **kwargs) -> tuple[str, str]:
    """Best-effort artifact finalization that never poisons the request session."""
    from app.db.database import get_async_session

    try:
        async with get_async_session() as session:
            async with session.begin_nested():
                return await _create_generated_image_artifact(session, **kwargs)
    except SQLAlchemyError as exc:
        logger.warning("%s: failed to finalize generated image artifact: %s", context, exc)
    except Exception as exc:
        logger.warning("%s: failed to finalize generated image artifact: %s", context, exc)
    return "", ""


class ImageGenerateRequest(BaseModel):
    prompt: str
    negative_prompt: Optional[str] = None
    size: Optional[str] = "1024x1024"
    style: Optional[str] = None
    n: Optional[int] = 1
    provider: Optional[str] = None
    model: Optional[str] = None  # 动态指定模型（控制花费）
    # 扩展参数
    seed: Optional[int] = None
    steps: Optional[int] = 20
    cfg_scale: Optional[float] = 7.0
    batch_size: Optional[int] = 1
    sampler: Optional[str] = "euler"
    source_image: Optional[str] = None
    # 遮罩（2026-12-12）：OpenAI 兼容语义 —— **透明区域 = 允许改动**，不透明 = 保留。
    # 与 source_image 同尺寸；PNG data URI 或可解析地址。
    mask: Optional[str] = None
    reference_images: Optional[list[str]] = None  # 图生图参考图列表
    lora: Optional[str] = None
    controlnet: Optional[str] = None
    project_id: Optional[str] = None
    content_id: Optional[str] = None
    source_type: Optional[str] = None
    source_index: Optional[str] = None
    source_title: Optional[str] = None
    chapter_number: Optional[str] = None
    reference_asset_ids: Optional[list[str]] = None
    character_ids: Optional[list[str]] = None
    portrait_node_ids: Optional[list[str]] = None
    portrait_version_ids: Optional[list[str]] = None
    reference_image_collection: Optional[list[dict]] = None
    prompt_reference_id: Optional[str] = None
    prompt_reference_source_id: Optional[str] = None
    prompt_reference_title: Optional[str] = None
    prompt_reference_category: Optional[str] = None
    prompt_reference_source_url: Optional[str] = None
    production_plan_id: Optional[str] = None
    production_node_id: Optional[str] = None
    visual_intent: Optional[str] = None
    composition: Optional[str] = None
    planning_summary: dict[str, Any] = Field(default_factory=dict)
    #: 图生图「画面批注」：用户在参考图上圈选区域并写下修改意见。
    #: 坐标为 0~1 相对比例（x2/y2 为开区间），服务端校验后翻译成追加提示词。
    #: 留空/为 null 时**不改变任何行为**，与接入前完全一致。
    annotations: Optional[list[dict[str, Any]]] = None
    #: 前端已把批注框**画到像素上**并追加为一张额外参考图时置 true。
    #: 服务端据此在提示词里说明「第 2 张参考图是带红框的原图，只用于定位，不是要保留的内容」——
    #: 不说明的话模型可能把框线本身画进结果里。
    annotation_marked_reference: bool = False
    #: 标注图说明的自定义文案。`None` = 用内置默认；空字符串 = **不加这句**；
    #: 非空 = 用这段。三种状态语义不同，**不能互相兜底**。
    annotation_hint_text: Optional[str] = None
    #: 动图（多格图）模式：把"画成 N 格连贯画面"这类系统规则追加进提示词。
    #: 留空/为 null 时**不改变任何行为**，与接入前完全一致。
    motion_gif: Optional[dict[str, Any]] = None


def _generation_lineage_from_request(req: ImageGenerateRequest, *, extra: dict | None = None) -> dict:
    lineage = {
        "project_id": req.project_id or "",
        "content_id": req.content_id or "",
        "source_type": req.source_type or "",
        "source_index": req.source_index or "",
        "source_title": req.source_title or "",
        "chapter_number": req.chapter_number or "",
        "reference_asset_ids": req.reference_asset_ids or [],
        "character_ids": req.character_ids or [],
        "portrait_node_ids": req.portrait_node_ids or [],
        "portrait_version_ids": req.portrait_version_ids or [],
        "reference_image_collection": req.reference_image_collection or [],
        "prompt_reference_id": req.prompt_reference_id or "",
        "prompt_reference_source_id": req.prompt_reference_source_id or "",
        "prompt_reference_title": req.prompt_reference_title or "",
        "prompt_reference_category": req.prompt_reference_category or "",
        "prompt_reference_source_url": req.prompt_reference_source_url or "",
        "production_plan_id": req.production_plan_id or "",
        "production_node_id": req.production_node_id or "",
        "planning_summary": req.planning_summary or {},
        # 动图参数必须一起带：重发走同一端点，少了它就会重生成出一张
        # **单张图**而不是多格图 —— 与用户刚看到的完全不同，且不报任何错。
        "motion_gif": req.motion_gif or {},
        **(extra or {}),
    }
    return {key: value for key, value in lineage.items() if value not in (None, "", [])}


def _generation_lineage_from_payload(payload: dict, *, extra: dict | None = None) -> dict:
    lineage = {
        "project_id": payload.get("project_id", ""),
        "content_id": payload.get("content_id", ""),
        "source_type": payload.get("source_type", ""),
        "source_index": payload.get("source_index", ""),
        "source_title": payload.get("source_title", ""),
        "chapter_number": payload.get("chapter_number", ""),
        "reference_asset_ids": payload.get("reference_asset_ids") or [],
        "character_ids": payload.get("character_ids") or [],
        "portrait_node_ids": payload.get("portrait_node_ids") or [],
        "portrait_version_ids": payload.get("portrait_version_ids") or [],
        "reference_image_collection": payload.get("reference_image_collection") or [],
        "prompt_reference_id": payload.get("prompt_reference_id", ""),
        "prompt_reference_source_id": payload.get("prompt_reference_source_id", ""),
        "prompt_reference_title": payload.get("prompt_reference_title", ""),
        "prompt_reference_category": payload.get("prompt_reference_category", ""),
        "prompt_reference_source_url": payload.get("prompt_reference_source_url", ""),
        "production_plan_id": payload.get("production_plan_id", ""),
        "production_node_id": payload.get("production_node_id", ""),
        "planning_summary": payload.get("planning_summary") or {},
        # 重发（走 payload 这条路）同样要带动图参数，否则会重生成出单张图
        "motion_gif": payload.get("motion_gif") or {},
        **(extra or {}),
    }
    return {key: value for key, value in lineage.items() if value not in (None, "", [])}


def _image_backend_supports_reference(service: Any, provider: str | None) -> bool:
    """目标生图后端是否支持图生图（判定方式与 `BackendRouter._supports_img2img` 一致）。

    存在的理由：项目视觉基准是**自动注入**的，而注入会让请求变成"图生图"。若目标
    连接器不支持（例如纯文生图的 `不明中转站-gpt-image-2`），`BackendRouter` 会直接
    返回「指定的 Provider 'X' 不支持图生图功能」——**整单失败**。实测就踩到了：
    仅仅因为项目设过基准，一个本来能正常出图的文生图连接器就变得完全不可用。
    基准的定位是增强项（见 `visual_baseline` 模块说明：「不应因为没设置而阻塞生图」），
    所以这里先在源头判断，不支持就干脆不注入，而不是注入后再让它失败。
    """
    if service is None:
        return False
    try:
        backend = (
            service.get_backend(MediaType.IMAGE, provider)
            if provider
            else service.get_default(MediaType.IMAGE)
        )
        if backend is None:
            return False
        caps = getattr(backend, "capabilities", None) or set()
        return "image_to_image" in caps or ImageCapability.IMAGE_TO_IMAGE in caps
    except Exception:
        # 能力查询失败时按"不支持"处理：宁可少注入一次基准，也不能让生图整单挂掉。
        return False


async def _merge_reference_images(
    req: ImageGenerateRequest,
    session: Session | None = None,
    service: Any = None,
) -> list[str]:
    """参考图合并：素材库 ID 的解析统一走 asset_hub 的共用解析器。

    同时把**项目视觉基准**自动注入：调用方（页面 / Agent / 内容包出图）都不必各自记得传，
    没设置基准也不阻塞生图。顺序沿用 world_map_visual 的既有约定——调用方显式指定的参考图
    在前、项目基准在后，去重后不会重复占位。

    **仅当目标后端支持图生图时才注入**：否则自动注入会把一次正常的文生图变成
    "图生图请求"，被 router 以不支持为由拒绝（详见 `_image_backend_supports_reference`）。
    注意这里只判断**自动注入**的基准；调用方显式传的参考图仍然照常传递——那是用户
    明确表达的意图，该报错就报错。

    **调用方可用空数组显式退出注入**：`reference_asset_ids: []` 或 `reference_images: []`
    表示"我就是要纯文生图、不要任何参考图"（工作台上的「文生图」模式即此语义）。
    这必须能被表达出来，否则服务端会把用户明确的"文生图"悄悄改成"图生图"，
    而用户看不到任何提示。只认**空数组**这一个信号：字段缺省（`None`）是"未指定"，
    仍按既有约定自动注入——把「没传参考图」误判成退出，基准就永远注入不上了。
    """
    caller_explicit_no_reference = (
        req.reference_asset_ids == [] or req.reference_images == []
    )
    baseline_ids: list[str] = []
    if session and req.project_id and not caller_explicit_no_reference:
        if _image_backend_supports_reference(service, req.provider):
            baseline_ids = resolve_visual_baseline_asset_ids(session, req.project_id)
        else:
            logger.debug(
                "[ImageAPI] 目标生图后端不支持图生图，跳过项目视觉基准注入: provider=%s",
                req.provider or "(默认)",
            )
    elif caller_explicit_no_reference:
        logger.debug("[ImageAPI] 调用方显式传空参考图，跳过项目视觉基准注入")
    return await merge_reference_images(
        reference_images=req.reference_images,
        reference_asset_ids=[*list(req.reference_asset_ids or []), *baseline_ids],
        reference_image_collection=req.reference_image_collection,
    )


class ImageResponse(BaseModel):
    success: bool
    url: Optional[str] = None
    urls: Optional[list[str]] = None
    local_path: Optional[str] = None
    all_local_paths: Optional[list[str]] = None
    #: 稳定预览地址（平台内部 `/api/v1/assets/download?...`）。
    #: `url` 是供应商原地址，URL 类供应商会过期；要长期保存的调用方（画布）用这两个。
    preview_url: Optional[str] = None
    preview_urls: list[str] = []
    asset_id: str = ""
    all_asset_ids: list[str] = []
    asset_hub_node_id: str = ""
    all_asset_hub_node_ids: list[str] = []
    task_id: str = ""
    external_task_id: str = ""
    prompt_id: str = ""
    cost: float = 0.0
    provider: str = ""
    model: str = ""
    status: str = "pending"
    progress: float = 0.0
    planning_summary: dict[str, Any] = Field(default_factory=dict)
    error: Optional[str] = None


class BackendInfo(BaseModel):
    provider: str  # 纯净厂商名
    provider_label: str  # 厂商中文标签
    name: str  # 完整连接名称
    model: str  # 默认模型
    available_models: list[str] = []  # 可用模型列表（支持动态选择控制花费）
    capabilities: list[str]
    support_reference_image: bool = False  # 是否支持图生图
    reference_image_field: Optional[str] = None  # 参考图字段名
    supported_sizes: list[str] = []  # 支持的尺寸列表（如 1024x1024）
    supported_aspect_ratios: list[str] = []  # 支持的比例列表（如 1:1, 16:9）
    #: 该连接器的首选尺寸（来自 `default_params.default_size`）。
    #:
    #: 为什么必须暴露：前端 `useInlineImageGeneration` 一直读 `defaultImageModel.default_size`，
    #: 但这个端点从不返回该字段，于是**永远回落到 1024x1024**——漫画页因此被画成正方形，
    #: 一页 5 格的竖排版面被挤压变形。连接器明明有 preferred size，却没有一条路把它传出去。
    default_size: Optional[str] = None
    #: 近期健康（按 platform_event_logs 现算）：失败晚于成功才算坏，成功一次就恢复。
    #: 画布挑「同比例后端」时用它跳过 Key 失效/上游拒绝的后端，并说明跳过原因。
    last_error: Optional[str] = None
    last_error_kind: str = ""  # auth / quota / content_policy / blocked / network
    last_error_at: Optional[str] = None


class ImageBackendsResponse(BaseModel):
    success: bool = True
    backends: list[BackendInfo] = []
    default: Optional[str] = None


@router.get("/backends", response_model=ImageBackendsResponse, summary="可用图像后端列表")
async def list_backends():
    """返回所有已注册的图像生成后端"""
    from app.db.database import SessionLocal
    manager = get_ai_service()
    
    with SessionLocal() as db_session:
        try:
            if not manager.is_loaded():
                from pathlib import Path
                config_path = Path(__file__).parent.parent.parent.parent / "config" / "providers.yaml"
                AIService.initialize(str(config_path), session=db_session)
                logger.info("AIService reinitialized from /backends endpoint")
        except Exception as e:
            logger.warning(f"Reinitializing manager failed: {e}")

        registered_backend_names = set()
        try:
            from app.services.ai.types import MediaType
            registered_backend_names = set(manager._registry.get_all_backends(MediaType.IMAGE).keys())
        except Exception as e:
            logger.warning(f"Failed to get registered image backends: {e}")
        
        from app.db.models.ai_connector import AIConnector
        connectors = db_session.query(AIConnector).filter(
            AIConnector.is_active == True,
            AIConnector.provider_type == 'image'
        ).all()
        
        info_list = []
        for conn in connectors:
            try:
                if registered_backend_names and conn.name not in registered_backend_names:
                    continue
                name = conn.name
                model = conn.default_model or ''
                from app.services.ai_connector.service import infer_image_connector_capabilities
                capabilities = infer_image_connector_capabilities(conn)
                if not capabilities:
                    continue
                
                available_models = []
                default_size = None
                if conn.default_params:
                    try:
                        import json
                        default_params = json.loads(conn.default_params) if isinstance(conn.default_params, str) else conn.default_params
                        if not isinstance(default_params, dict):
                            default_params = {}
                        if 'available_models' in default_params and isinstance(default_params['available_models'], list):
                            available_models = default_params['available_models']
                        # 连接器声明的首选尺寸。前端拿它当生图默认值——缺失就会退化 1024x1024，
                        # 而漫画页需要 2:3 竖版，正方形会把一页多格的竖排版面压坏。
                        declared = default_params.get('default_size')
                        if isinstance(declared, str) and declared.strip():
                            default_size = declared.strip()
                    except Exception as exc:
                        # ⚠️ 2026-12-11：原本静默 pass。上面注释写明了后果 ——
                        # default_size 缺失会退化成 1024x1024，漫画页的 2:3 竖版会被压坏。
                        # 解析失败时悄悄退化，用户只会看到「比例不对」，查不到是配置坏了。
                        logger.warning(
                            "[images] 连接器 default_params 解析失败（尺寸/模型列表会退化成默认值）：%s",
                            exc,
                            exc_info=True,
                        )
                if not available_models and model:
                    available_models = [model]
                
                # 解析 supported_sizes
                supported_sizes = []
                if conn.supported_sizes:
                    try:
                        supported_sizes = json.loads(conn.supported_sizes) if isinstance(conn.supported_sizes, str) else conn.supported_sizes
                    except Exception:
                        supported_sizes = []
                
                from app.db.models.ai_connector import AIProvider
                provider_label = AIProvider.label(conn.provider)
                info_list.append(BackendInfo(
                    provider=conn.provider,
                    provider_label=provider_label,
                    name=name,
                    model=model,
                    available_models=available_models,
                    capabilities=capabilities,
                    support_reference_image=bool(conn.support_reference_image),
                    reference_image_field=conn.reference_image_field,
                    supported_sizes=supported_sizes,
                    supported_aspect_ratios=[],  # TODO: 从 default_params 解析或添加数据库字段
                    default_size=default_size,
                ))
            except Exception as e:
                logger.warning(f"Failed to get backend info for {conn.name}: {e}")
                continue
        
        # 近期健康：只读日志不发请求；查不到就当健康（不阻断列表）
        health = await recent_connector_health({item.name for item in info_list})
        for item in info_list:
            info = health.get(item.name)
            if not info:
                continue
            item.last_error = (info["error"] or "")[:400] or None
            item.last_error_kind = info["kind"]
            item.last_error_at = (
                datetime.fromtimestamp(info["at"], tz=timezone.utc).isoformat() if info["at"] else None
            )

        default_backend = info_list[0].name if info_list else None
        
        return ImageBackendsResponse(
            success=True,
            backends=info_list,
            default=default_backend,
        )


class ImagePromptOptimizeRequest(BaseModel):
    prompt: str
    instruction: Optional[str] = None  # 单独的修改描述，如"改成雨天、加广角"
    provider: Optional[str] = None     # 用于优化的 LLM（不填走默认后端）
    model: Optional[str] = None
    #: 动图参数。给了就按**多格图**思路优化，而不是按单张图。
    #: 不给则按普通静态图优化（与接入前行为完全一致）。
    motion_gif: Optional[dict[str, Any]] = None
    #: 参考图（data URL 或 http(s)），**多张按顺序全传**。
    #: 仅当所选连接器声明 `support_vision_input` 时才真正带上。
    reference_images: Optional[list[str]] = None


class ImagePromptPreviewRequest(BaseModel):
    """预览「真正会发给图像模型的完整提示词」。

    只拼装、**不调用模型、不创建任务、不产生任何费用**，与
    `POST /images/generate` 共用 `build_effective_prompt`。
    """

    prompt: str = ""
    annotations: Optional[list[dict[str, Any]]] = None
    annotation_marked_reference: bool = False
    #: `None` = 用默认文案；`""` = 不加这句；非空 = 自定义。见 build_effective_prompt。
    annotation_hint_text: Optional[str] = None


class ImagePromptPreviewResponse(BaseModel):
    success: bool = True
    #: 最终提示词全文（主提示词 + 系统追加部分），与实际提交给模型的一致。
    prompt: str = ""
    #: 分块展示用：标出哪些是系统自动加的，避免用户误以为那是他自己写的。
    blocks: list[dict[str, Any]] = Field(default_factory=list)
    system_added: list[str] = Field(default_factory=list)
    #: 当前生效的标注图默认文案，供前端「恢复默认」。
    default_hint_text: str = ""
    error: Optional[str] = None


@router.post(
    "/prompt-preview",
    response_model=ImagePromptPreviewResponse,
    summary="预览真正会发送的完整生图提示词（含系统自动拼接部分）",
)
async def preview_image_prompt(req: ImagePromptPreviewRequest):
    """让用户看清**完整**提示词，并可改掉系统自动追加的部分。

    为什么不只回显 `req.prompt`：图生图下系统还会追加标注图说明与批注意见清单，
    用户真正关心的是"模型最后收到的是什么"。默认文案各家模型反应差别很大，
    必须可见、可改、可关——否则用户被一段看不见的固定文案绑定，出问题时无从下手。
    """
    try:
        annotations = normalize_annotations(req.annotations)
    except AnnotationError as exc:
        raise HTTPException(status_code=400, detail=f"画面批注不合法：{exc}") from exc

    built = build_effective_prompt(
        base_prompt=req.prompt,
        annotations=annotations,
        marked_reference=req.annotation_marked_reference,
        marked_hint=req.annotation_hint_text,
    )
    return ImagePromptPreviewResponse(
        success=True,
        prompt=built["prompt"],
        blocks=built["blocks"],
        system_added=built["system_added"],
        default_hint_text=MARKED_IMAGE_HINT,
    )


class ImagePromptOptimizeResponse(BaseModel):
    success: bool = True
    prompt: str = ""
    optimized_prompt: str = ""
    error: Optional[str] = None


class ImageReversePromptRequest(BaseModel):
    """图片反推提示词：规则正文在 skills/creative/image-reverse-prompt（移植 LunarXuan/image-prompt-reverse）。"""

    image: str  # data URL / /api/v1/... / http(s) / 素材 ID
    mode: str = "whole"  # whole=复现整图 | style=借画风 | layout=借构图
    user_note: str = ""  # 用户补充说明（画布文本节点正文），与默认意图冲突时优先
    provider: Optional[str] = None
    model: Optional[str] = None
    language: str = "zh"
    max_edge: int = 1600


class ImageReversePromptResponse(BaseModel):
    success: bool = True
    prompt: dict[str, Any] = Field(default_factory=dict)
    markdown: str = ""
    provider: str = ""
    model: str = ""
    transport: str = ""
    error: Optional[str] = None


@router.post(
    "/optimize-prompt",
    response_model=ImagePromptOptimizeResponse,
    summary="用 LLM 优化生图提示词",
)
async def optimize_prompt(
    req: ImagePromptOptimizeRequest,
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """把朴素描述改写成图像模型友好的提示词；只润色文字，不生成图片。

    两条按需生效的能力，**不给就完全保持接入前行为**：

    - `motion_gif`：按多格图思路优化（静态图优化会产出「单张高清立绘」这种描述，
      模型不知道要画成多格连贯的分格图）。
    - `reference_images`：图生图/动图时把参考图**按顺序全传**给 LLM 视觉模型，
      让它照着图写而不是凭空描述。只在连接器声明 `support_vision_input` 时生效。
    """
    try:
        from app.services.ai.prompt_optimize import optimize_image_prompt

        result = await optimize_image_prompt(
            prompt=req.prompt,
            instruction=req.instruction or "",
            provider=req.provider or "",
            model=req.model or "",
            motion_gif=req.motion_gif,
            reference_images=req.reference_images,
        )
        return ImagePromptOptimizeResponse(
            success=True,
            prompt=result["prompt"],
            optimized_prompt=result["optimized_prompt"],
        )
    except (ValueError, RuntimeError) as exc:
        return ImagePromptOptimizeResponse(success=False, error=str(exc))
    except Exception as exc:
        logger.exception("optimize image prompt failed")
        return ImagePromptOptimizeResponse(success=False, error=f"提示词优化失败: {exc}")


@router.post(
    "/reverse-prompt",
    response_model=ImageReversePromptResponse,
    summary="反推参考图的生图提示词（复现整图 / 借画风 / 借构图，vision LLM）",
)
async def reverse_prompt(
    req: ImageReversePromptRequest,
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """看图 → 直接可用的生图提示词（复现整图 / 借画风 / 借构图）。

    规则的单一来源是 `app/skills/creative/image-reverse-prompt/`（移植 LunarXuan/image-prompt-reverse）；
    图片按目标视觉模型的能力决定发 data URL 还是公网 URL（见 services/media_inputs）。
    """
    try:
        from app.services.image.reverse_prompt import ReversePromptError, reverse_image_prompt

        result = await reverse_image_prompt(
            req.image,
            mode=req.mode,
            user_note=req.user_note or "",
            provider=req.provider or "",
            model=req.model or "",
            language=req.language,
            max_edge=max(256, min(4096, int(req.max_edge or 1600))),
        )
        return ImageReversePromptResponse(success=True, **result)
    except ReversePromptError as exc:
        return ImageReversePromptResponse(success=False, error=str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.exception("reverse prompt failed")
        return ImageReversePromptResponse(success=False, error=f"反推失败：{exc}")


@router.post("/generate", response_model=ImageResponse, summary="生成图片")
async def generate_image(
    req: ImageGenerateRequest,
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
    session: Session = Depends(get_session),
):
    """
    调用图像生成后端生成图片。
    自动选择默认后端或指定 provider。
    支持动态指定 model 参数控制花费。
    """
    manager = get_ai_service()
    if not manager.is_loaded():
        raise HTTPException(status_code=503, detail="AIService 未初始化")

    # 画面批注：校验并翻译成追加提示词。
    #
    # 放在 try 之前是刻意的：本端点的 try 捕获所有异常并转成 `ImageResponse(success=False)`，
    # 那条路径表示「生成失败」。但批注不合法是**请求本身写错了**，属于 400，若放进 try
    # 会被吞成生成失败——外部 Agent（ylk_ Key）就无法区分「我该改请求」还是「供应商挂了」。
    # 同理放在 _merge_reference_images 之前：不合法的数据不该先去做素材解析和下载。
    try:
        annotations = normalize_annotations(req.annotations)
    except AnnotationError as exc:
        raise HTTPException(status_code=400, detail=f"画面批注不合法：{exc}") from exc
    annotation_summary = annotation_payload_summary(annotations)
    # 预览与生成走**同一个**拼装函数：两份实现各写各的话，预览就会与实际不一致，
    # 用户照着预览调半天、生成出来却不一样。详见 services/image_annotation.build_effective_prompt。
    built = build_effective_prompt(
        base_prompt=req.prompt,
        annotations=annotations,
        marked_reference=req.annotation_marked_reference,
        marked_hint=req.annotation_hint_text,
    )
    effective_prompt = built["prompt"]
    if built["system_added"]:
        logger.info(
            "[image/annotations] prompt composed, system blocks: %s",
            ",".join(built["system_added"]),
        )
    # 动图（多格图）模式：追加"画成 N 格连贯画面"等系统规则。
    #
    # ⚠️ 这段曾经**只在前端预览里出现、生成时根本没发** —— 用户在预览弹窗里
    # 看到完整规则，实际请求却只有输入框那两句话，模型当然不会按多格图去画。
    # 现在与 `motion-gif/prompt-preview` 共用同一个 `compose_prompt`，
    # 保证"看到什么就发什么"（与画面批注同一条纪律）。
    motion_summary: dict[str, Any] = {}
    motion_meta = req.motion_gif if isinstance(req.motion_gif, dict) else None
    if motion_meta:
        from app.services.image import motion_prompt as _mp

        try:
            layout = str(motion_meta.get("grid_layout") or motion_meta.get("layout") or "2x4")
            kind = str(motion_meta.get("motion_kind") or motion_meta.get("kind") or "orbit")
            lang = str(motion_meta.get("prompt_lang") or motion_meta.get("lang") or "en")
            disabled = [str(x) for x in (motion_meta.get("disabled_block_ids") or [])]
            # 用户改过的块文本必须一起带 —— 漏了它就会出现
            # "预览里改好了、生成时还是默认文案"的漂移。
            raw_over = motion_meta.get("block_overrides")
            overrides = (
                {str(k): str(v) for k, v in raw_over.items()}
                if isinstance(raw_over, dict)
                else None
            )
            optimized = bool(motion_meta.get("optimized"))
            # 参数写错属于**请求写错**（400），不是"生成失败"——
            # 与批注同一处理：放在 try 之外，别让外部 Agent 误以为供应商挂了。
            effective_prompt = _mp.compose_final_prompt(
                user_prompt=effective_prompt,
                blocks=_mp.apply_block_overrides(
                    _mp.build_prompt_blocks(
                        kind=kind,  # type: ignore[arg-type]
                        layout=layout,  # type: ignore[arg-type]
                        lang=lang,  # type: ignore[arg-type]
                        subject=str(motion_meta.get("subject") or ""),
                    ),
                    overrides,
                ),
                disabled_ids=disabled,
                optimized=optimized,
            )
            motion_summary = {
                "motion_kind": kind,
                "grid_layout": layout,
                "prompt_lang": lang,
                "disabled_block_ids": disabled,
                "optimized": optimized,
            }
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"动图参数不合法：{exc}") from exc
    # 没有生成出批注段时摘要记 0 而不是记 N，否则日志会让人以为
    # 「批注生效了但没效果」（实际是意见与主提示词重复，被去重掉了）。
    if "annotations" not in built["system_added"]:
        annotation_summary = annotation_payload_summary([])

    try:
        reference_images = await _merge_reference_images(req, session, manager)
        # 排查「参考图不生效」：确认前端到底有没有把参考图送进来（2026-12-12）。
        logger.info(
            "[ImageAPI] 参考图入参 source=%s reference_images=%d reference_asset_ids=%d 合并后=%d",
            bool(req.source_image),
            len(req.reference_images or []),
            len(req.reference_asset_ids or []),
            len(reference_images or []),
        )
        requested_generation_params = _asset_generation_params(req)

        planning_summary = req.planning_summary or build_visual_planning_summary(
            "image",
            req.prompt,
            negative_prompt=req.negative_prompt or "",
            provider=req.provider or "",
            model=req.model or "",
            expected_output=req.source_type or "generated_image",
            reference_asset_ids=req.reference_asset_ids or [],
            project_id=req.project_id or "",
            content_id=req.content_id or "",
            production_plan_id=req.production_plan_id or "",
            production_node_id=req.production_node_id or "",
            visual_intent=req.visual_intent or "",
            composition=req.composition or "",
            aspect_ratio=req.size or "",
        )
        req.planning_summary = planning_summary
        img_req = ImageGenerationRequest(
            prompt=effective_prompt,
            negative_prompt=req.negative_prompt or "",
            size=req.size or "1024x1024",
            style=req.style or "",
            n=req.n or 1,
            provider=req.provider or "",
            model=req.model or "",  # 动态指定模型
            # 扩展参数
            seed=req.seed,
            steps=req.steps or 20,
            cfg_scale=req.cfg_scale or 7.0,
            batch_size=req.batch_size or 1,
            sampler=req.sampler or "euler",
            source_image=req.source_image or "",
            mask=req.mask or "",
            reference_images=reference_images,
            lora=req.lora or "",
            controlnet=req.controlnet or "",
        )
        # 事件日志由 AIService 收口统一记录（成功/失败/异常），这里只补业务身份与重发负载；
        # 业务语义事件（任务已提交、素材定稿失败）仍由本端点单独记录。
        with ai_call_context(
            scene="image",
            task_type="image_generation",
            label="图片生成",
            project_id=req.project_id or None,
            retry_payload=_image_retry_payload(req),
        ):
            result = await manager.generate_image(img_req)

        if result.success:
            if result.task_id and result.status == "pending":
                queue = get_task_queue()
                task = await queue.create_task(
                    task_type="image_generation",
                    payload={
                        "external_task_id": result.task_id,
                        "provider": result.provider or req.provider or "",
                        "model": result.model or req.model or "",
                        "prompt": req.prompt,
                        "negative_prompt": req.negative_prompt or "",
                        "size": req.size or "1024x1024",
                        **requested_generation_params,
                        "source_image": req.source_image or "",
                        "reference_images": reference_images if reference_images else None,
                        "project_id": req.project_id or "",
                        "_owner_user_id": principal_owner_user_id(principal) or "",
                        "content_id": req.content_id or "",
                        "source_type": req.source_type or "",
                        "source_index": req.source_index or "",
                        "source_title": req.source_title or "",
                        "chapter_number": req.chapter_number or "",
                        "reference_asset_ids": req.reference_asset_ids or [],
                        "character_ids": req.character_ids or [],
                        "portrait_node_ids": req.portrait_node_ids or [],
                        "portrait_version_ids": req.portrait_version_ids or [],
                        "reference_image_collection": req.reference_image_collection or [],
                        "prompt_reference_id": req.prompt_reference_id or "",
                        "prompt_reference_source_id": req.prompt_reference_source_id or "",
                        "prompt_reference_title": req.prompt_reference_title or "",
                        "prompt_reference_category": req.prompt_reference_category or "",
                        "prompt_reference_source_url": req.prompt_reference_source_url or "",
                        "production_plan_id": req.production_plan_id or "",
                        "production_node_id": req.production_node_id or "",
                        "planning_summary": planning_summary,
                        # 只存摘要（条数 + 框位），不存意见原文：任务详情页要给用户看
                        # 「这张图当时标了几处」，不需要也不应该把原文复制一份到任务表。
                        "annotations_summary": annotation_summary,
                        "diagnostics": {
                            "external_task_id": result.task_id,
                            "provider": result.provider or req.provider or "",
                            "model": result.model or req.model or "",
                            "last_remote_status": result.status,
                            "last_polled_at": None,
                            "poll_count": 0,
                            "poll_error_count": 0,
                            "last_poll_error": "",
                            "last_response_excerpt": "",
                        },
                    },
                    max_retries=0,
                )
                await queue.append_event(
                    task.task_id,
                    "created",
                    "图片生成任务已创建",
                    data={"provider": result.provider or req.provider or "", "model": result.model or req.model or ""},
                )
                await queue.append_event(
                    task.task_id,
                    "submitted_remote",
                    "已提交到远端生图服务",
                    data={"external_task_id": result.task_id},
                )
                await queue.update_progress(
                    task.task_id,
                    max(5, int(result.progress or 0)),
                    "图片生成任务已提交",
                )
                await platform_log.record_event(
                    scene="image",
                    task_type="image_generation",
                    task_id=task.task_id,
                    level="info",
                    status="pending",
                    provider=result.provider or req.provider or "",
                    model=result.model or req.model or "",
                    message="图片生成任务已提交",
                    request=_image_log_actual_request(result, req),
                    response=_image_log_actual_response(result, []),
                    duration_ms=result.latency_ms,
                    project_id=req.project_id or None,
                    retry_payload=_image_retry_payload(req),
                )
                return ImageResponse(
                    success=True,
                    task_id=task.task_id,
                    external_task_id=result.task_id,
                    prompt_id=result.prompt_id,
                    cost=result.cost,
                    provider=result.provider or "",
                    model=result.model or "",
                    status="pending",
                    progress=result.progress,
                    planning_summary=planning_summary,
                )

            # 自动入库到资产库，并把素材 ID 返回给前端，方便项目工作流回写关联。
            asset_ids = []
            asset_hub_node_ids = []
            project_link_ids = []
            local_paths = result.all_local_paths or ([result.local_path] if result.local_path else [])
            if local_paths:
                try:
                    for idx, local_path in enumerate(local_paths):
                        urls = result.urls or ([result.url] if result.url else [])
                        asset_hub_node_id, project_link_id = await _try_create_generated_image_artifact(
                            context="generate_image",
                            project_id=req.project_id or "",
                            content_id=req.content_id or "",
                            image_index=idx,
                            image_path=str(local_path),
                            prompt=req.prompt,
                            provider=result.provider or "",
                            model=result.model or "",
                            source_url=urls[idx] if idx < len(urls) else (result.url or ""),
                            negative_prompt=req.negative_prompt or "",
                            size=req.size or "1024x1024",
                            seed=result.seed,
                            generation_params={
                                **requested_generation_params,
                                "image_index": idx,
                                "reference_images_count": len(reference_images),
                                "reference_image_collection": req.reference_image_collection or [],
                                "prompt_reference_id": req.prompt_reference_id or "",
                                "prompt_reference_source_id": req.prompt_reference_source_id or "",
                                "prompt_reference_title": req.prompt_reference_title or "",
                                "planning_summary": planning_summary,
                                "annotations_summary": annotation_summary,
                            },
                            lineage=_generation_lineage_from_request(req),
                            owner_user_id=principal_owner_user_id(principal),
                        )
                        if asset_hub_node_id:
                            asset_hub_node_ids.append(asset_hub_node_id)
                            asset_ids.append(asset_hub_node_id)
                        if project_link_id:
                            project_link_ids.append(project_link_id)
                    logger.info(f"Image saved to asset library: {local_paths}")
                except Exception as e:
                    logger.warning(f"Failed to save image to asset library: {e}")

            if req.project_id and (
                not local_paths
                or len(asset_ids) != len(local_paths)
                or len(project_link_ids) != len(local_paths)
            ):
                await platform_log.record_event(
                    scene="image",
                    task_type="image_generation",
                    level="error",
                    status="failed",
                    provider=result.provider or "",
                    model=result.model or "",
                    message="图片生成完成但素材定稿失败",
                    error="Image generation completed, but asset finalization or project lineage did not complete",
                    request=_image_log_actual_request(result, req),
                    response=_image_log_actual_response(result, result.urls or ([result.url] if result.url else [])),
                    duration_ms=result.latency_ms,
                    project_id=req.project_id or None,
                    retry_payload=_image_retry_payload(req),
                )
                return ImageResponse(
                    success=False,
                    error="Image generation completed, but asset finalization or project lineage did not complete",
                    provider=result.provider or "",
                    model=result.model or "",
                    status="error",
                )

            preview_urls = _preview_urls(local_paths)
            return ImageResponse(
                success=True,
                url=result.url,
                urls=result.urls,
                local_path=str(result.local_path) if result.local_path else None,
                all_local_paths=result.all_local_paths,
                preview_url=preview_urls[0] if preview_urls else None,
                preview_urls=preview_urls,
                asset_id=asset_ids[0] if asset_ids else "",
                all_asset_ids=asset_ids,
                asset_hub_node_id=asset_hub_node_ids[0] if asset_hub_node_ids else "",
                all_asset_hub_node_ids=asset_hub_node_ids,
                task_id=result.task_id,
                external_task_id=result.task_id,
                prompt_id=result.prompt_id,
                cost=result.cost,
                provider=result.provider or "",
                model=result.model or "",
                status=result.status,
                progress=result.progress,
                planning_summary=planning_summary,
            )
        else:
            return ImageResponse(
                success=False,
                error=result.error,
                provider=result.provider or "",
                status=result.status,
            )
    except Exception as e:
        # 失败事件已由 AIService 收口记录（含异常），这里不再重复写。
        logger.error(f"Image generation failed: {e}")
        return ImageResponse(success=False, error=str(e), provider="")


@router.get("/tasks/{task_id}", response_model=ImageResponse, summary="轮询图像生成任务")
async def poll_image_task(
    task_id: str,
    provider: str | None = Query(None, description="指定 provider（可选，默认使用默认后端）"),
):
    """
    轮询异步图像生成任务状态。

    适用于 ModelScope 等先返回 task_id 再通过轮询获取结果的 API。
    - 如果任务还在进行中，返回 status="pending"
    - 如果任务已完成，返回 status="done" + 图片 URL
    - 如果任务失败，返回 success=false
    """
    manager = get_ai_service()
    if not manager.is_loaded():
        raise HTTPException(status_code=503, detail="AIService 未初始化")

    try:
        queue = get_task_queue()
        tracked_task = await queue.get_task(task_id)
        external_task_id = task_id
        task_provider = provider

        if tracked_task and tracked_task.task_type == "image_generation":
            payload = tracked_task.payload or {}
            external_task_id = payload.get("external_task_id") or task_id
            task_provider = provider or payload.get("provider") or None
            diagnostics = payload.get("diagnostics") if isinstance(payload.get("diagnostics"), dict) else {}
            poll_count = int(diagnostics.get("poll_count") or 0) + 1
            await queue.update_diagnostics(
                task_id,
                poll_count=poll_count,
                last_polled_at=_utc_iso(),
            )

            if tracked_task.status == TaskStatus.DONE and tracked_task.result:
                data = tracked_task.result
                return ImageResponse(
                    success=True,
                    url=data.get("url"),
                    urls=data.get("urls"),
                    local_path=data.get("local_path"),
                    all_local_paths=data.get("all_local_paths"),
                    asset_id=data.get("asset_id", ""),
                    all_asset_ids=data.get("all_asset_ids", []),
                    asset_hub_node_id=data.get("asset_hub_node_id", ""),
                    all_asset_hub_node_ids=data.get("all_asset_hub_node_ids", []),
                    task_id=task_id,
                    external_task_id=external_task_id,
                    provider=data.get("provider", "") or payload.get("provider", ""),
                    model=data.get("model", "") or payload.get("model", ""),
                    status="done",
                    progress=100.0,
                )

            if tracked_task.status == TaskStatus.FAILED:
                return ImageResponse(
                    success=False,
                    error=tracked_task.error or "图片生成任务失败",
                    task_id=task_id,
                    external_task_id=external_task_id,
                    provider=payload.get("provider", ""),
                    model=payload.get("model", ""),
                    status="error",
                    progress=float(tracked_task.progress or 0),
                )

            await queue.update_progress(
                task_id,
                max(10, int(tracked_task.progress or 0)),
                "正在生成图片...",
            )

        result = await manager.poll_image(task_provider, external_task_id)
        if tracked_task and tracked_task.task_type == "image_generation":
            await queue.update_diagnostics(
                task_id,
                last_remote_status=result.status or "pending",
                last_response_excerpt=_response_excerpt({
                    "success": result.success,
                    "status": result.status,
                    "error": result.error,
                    "url_count": len(result.urls or []),
                }),
            )

        if result.success and result.status == "done":
            asset_ids = []
            asset_hub_node_ids = []
            project_link_ids = []
            if tracked_task and tracked_task.task_type == "image_generation":
                await queue.append_event(
                    task_id,
                    "poll_done",
                    "远端图片生成完成",
                    data={"external_task_id": external_task_id, "url_count": len(result.urls or [])},
                )
                payload = tracked_task.payload or {}
                local_paths = result.all_local_paths or ([result.local_path] if result.local_path else [])
                if local_paths:
                    try:
                        await queue.append_event(
                            task_id,
                            "download_started",
                            "开始保存生成图片",
                            data={"file_count": len(local_paths)},
                        )
                        urls = result.urls or ([result.url] if result.url else [])
                        for idx, local_path in enumerate(local_paths):
                            asset_hub_node_id, project_link_id = await _try_create_generated_image_artifact(
                                context="poll_image_task",
                                project_id=str(payload.get("project_id") or ""),
                                content_id=str(payload.get("content_id") or ""),
                                task_id=task_id,
                                image_index=idx,
                                image_path=str(local_path),
                                prompt=payload.get("prompt", ""),
                                provider=result.provider or "",
                                model=result.model or "",
                                source_url=urls[idx] if idx < len(urls) else (result.url or ""),
                                negative_prompt=payload.get("negative_prompt", ""),
                                size=payload.get("size", "1024x1024"),
                                seed=result.seed,
                                generation_params={
                                    **{
                                        key: payload[key]
                                        for key in ("cfg_scale", "lora", "controlnet")
                                        if payload.get(key) not in (None, "")
                                    },
                                    "image_index": idx,
                                    "reference_images_count": len(payload.get("reference_images") or []),
                                    "reference_image_collection": payload.get("reference_image_collection") or [],
                                    "prompt_reference_id": payload.get("prompt_reference_id", ""),
                                    "prompt_reference_source_id": payload.get("prompt_reference_source_id", ""),
                                "prompt_reference_title": payload.get("prompt_reference_title", ""),
                                "planning_summary": payload.get("planning_summary") or {},
                                },
                                lineage=_generation_lineage_from_payload(
                                    payload,
                                    extra={
                                        "task_id": task_id,
                                        "external_task_id": external_task_id,
                                    },
                                ),
                            )
                            if asset_hub_node_id:
                                asset_hub_node_ids.append(asset_hub_node_id)
                                asset_ids.append(asset_hub_node_id)
                            if project_link_id:
                                project_link_ids.append(project_link_id)
                            await queue.append_event(
                                task_id,
                                "asset_linked",
                                "生成图片已入素材库" if asset_hub_node_id else "生成图片入库失败，已保留生成结果",
                                level="info" if asset_hub_node_id else "warning",
                                data={
                                    "asset_id": asset_hub_node_id,
                                    "asset_hub_node_id": asset_hub_node_id,
                                    "project_asset_link_id": project_link_id,
                                    "image_index": idx,
                                },
                            )
                        await queue.append_event(
                            task_id,
                            "download_done",
                            "生成图片保存完成",
                            data={"file_count": len(local_paths), "asset_count": len(asset_ids)},
                        )
                    except Exception as e:
                        logger.warning(f"Failed to save async image to asset library: {e}")
                        await queue.append_event(
                            task_id,
                            "failed",
                            "生成图片入素材库失败",
                            level="warning",
                            data={"error": str(e)},
                        )

            stable_previews = _preview_urls(local_paths)
            response_data = {
                "url": result.url,
                "urls": result.urls,
                "local_path": result.local_path,
                "all_local_paths": result.all_local_paths,
                "preview_url": stable_previews[0] if stable_previews else None,
                "preview_urls": stable_previews,
                "asset_id": asset_ids[0] if asset_ids else "",
                "all_asset_ids": asset_ids,
                "asset_hub_node_id": asset_hub_node_ids[0] if asset_hub_node_ids else "",
                "all_asset_hub_node_ids": asset_hub_node_ids,
                "project_asset_link_ids": project_link_ids,
                "provider": result.provider or "",
                "model": result.model or "",
                "diagnostics": (tracked_task.payload or {}).get("diagnostics", {}) if tracked_task else {},
            }
            if tracked_task and tracked_task.task_type == "image_generation":
                project_id = str((tracked_task.payload or {}).get("project_id") or "")
                finalization_ok = bool(local_paths) and len(asset_ids) == len(local_paths)
                if project_id:
                    finalization_ok = finalization_ok and len(project_link_ids) == len(local_paths)
                if not finalization_ok:
                    error = "Remote image completed, but asset finalization or project lineage did not complete"
                    tracked_task.status = TaskStatus.FAILED
                    tracked_task.error = error
                    tracked_task.progress_message = error
                    tracked_task.completed_at = time.time()
                    await queue.append_event(
                        task_id,
                        "finalization_failed",
                        error,
                        level="error",
                        data={
                            "image_count": len(local_paths),
                            "asset_count": len(asset_ids),
                            "project_link_count": len(project_link_ids),
                        },
                    )
                    await queue.update_task(tracked_task)
                    return ImageResponse(
                        success=False,
                        error=error,
                        task_id=task_id,
                        external_task_id=result.task_id or external_task_id,
                        provider=result.provider or "",
                        model=result.model or "",
                        status="error",
                        progress=float(tracked_task.progress or 0),
                    )
                tracked_task.status = TaskStatus.DONE
                tracked_task.progress = 100
                tracked_task.progress_message = "图片生成完成"
                tracked_task.result = response_data
                tracked_task.error = None
                tracked_task.completed_at = time.time()
                await queue.update_task(tracked_task)

            return ImageResponse(
                success=True,
                url=result.url,
                urls=result.urls,
                local_path=result.local_path,
                all_local_paths=result.all_local_paths,
                preview_url=stable_previews[0] if stable_previews else None,
                preview_urls=stable_previews,
                asset_id=asset_ids[0] if asset_ids else "",
                all_asset_ids=asset_ids,
                asset_hub_node_id=asset_hub_node_ids[0] if asset_hub_node_ids else "",
                all_asset_hub_node_ids=asset_hub_node_ids,
                task_id=task_id,
                external_task_id=result.task_id or external_task_id,
                provider=result.provider or "",
                model=result.model or "",
                status=result.status,
                progress=result.progress,
            )
        elif not result.success and result.error:
            if tracked_task and tracked_task.task_type == "image_generation":
                payload = tracked_task.payload or {}
                diagnostics = payload.get("diagnostics") if isinstance(payload.get("diagnostics"), dict) else {}
                await queue.update_diagnostics(
                    task_id,
                    poll_error_count=int(diagnostics.get("poll_error_count") or 0) + 1,
                    last_poll_error=result.error,
                    last_remote_status=result.status or "error",
                )
                await queue.append_event(
                    task_id,
                    "failed",
                    "图片生成任务失败",
                    level="error",
                    data={"error": result.error, "remote_status": result.status},
                )
                tracked_task.status = TaskStatus.FAILED
                tracked_task.error = result.error
                tracked_task.progress_message = result.error
                tracked_task.completed_at = time.time()
                await queue.update_task(tracked_task)

            return ImageResponse(
                success=False,
                error=result.error,
                task_id=task_id,
                external_task_id=external_task_id,
                provider=result.provider or "",
                status=result.status or "error",
            )
        else:
            if tracked_task and tracked_task.task_type == "image_generation":
                diagnostics = (tracked_task.payload or {}).get("diagnostics", {})
                poll_count = int(diagnostics.get("poll_count") or 0)
                if poll_count <= 1 or poll_count % 5 == 0:
                    await queue.append_event(
                        task_id,
                        "poll_pending",
                        "远端任务仍在处理中",
                        data={"remote_status": result.status or "pending", "poll_count": poll_count},
                    )
                await queue.update_progress(
                    task_id,
                    max(int(result.progress or 0), int(tracked_task.progress or 0), 10),
                    "正在生成图片...",
                )

            return ImageResponse(
                success=True,
                task_id=task_id,
                external_task_id=result.task_id or external_task_id,
                provider=result.provider or "",
                model=result.model or "",
                status=result.status or "pending",
                progress=result.progress,
            )
    except Exception as e:
        logger.error(f"Image poll failed: {e}")
        try:
            queue = get_task_queue()
            tracked_task = await queue.get_task(task_id)
            if tracked_task and tracked_task.task_type == "image_generation":
                payload = tracked_task.payload or {}
                diagnostics = payload.get("diagnostics") if isinstance(payload.get("diagnostics"), dict) else {}
                await queue.update_diagnostics(
                    task_id,
                    poll_error_count=int(diagnostics.get("poll_error_count") or 0) + 1,
                    last_poll_error=str(e),
                    last_polled_at=_utc_iso(),
                )
                await queue.append_event(
                    task_id,
                    "failed",
                    "查询图片生成任务异常",
                    level="error",
                    data={"error": str(e)},
                )
        except Exception as inner_exc:
            # 记录失败事件/追加事件本身失败 —— 外层仍会返回 success=False，
            # 但"失败处理也失败了"必须留痕，否则任务状态与事件流会不一致。
            logger.debug(
                "[images] 记录生成失败事件时再次异常 task=%s：%s",
                task_id,
                inner_exc,
            )
        return ImageResponse(success=False, error=str(e), task_id=task_id)


# =============================================================================
# 多平台生图
# =============================================================================

class PlatformTemplateInfo(BaseModel):
    id: str = ""
    platform: str = ""
    name: str = ""
    template_scope: str = "image_platform"
    template_stage: str = "platform"
    description: Optional[str] = None
    system_template: str = ""
    outline_template: str = ""
    image_template: str = ""
    page_structure: dict = {}
    variables: dict = {}
    video_template: Optional[str] = None
    default_size: str = "1024x1024"
    is_active: bool = True
    sort_order: int = 0


class PlatformTemplateCreateRequest(BaseModel):
    platform: str
    name: str
    template_scope: str = "image_platform"
    template_stage: str = "platform"
    description: Optional[str] = None
    system_template: str = ""
    outline_template: str
    image_template: str = ""
    page_structure: Optional[dict] = {}
    variables: Optional[dict] = {}
    video_template: Optional[str] = None
    default_size: str = "1024x1024"
    is_active: bool = True
    sort_order: int = 0


class PlatformTemplateUpdateRequest(BaseModel):
    name: Optional[str] = None
    template_scope: Optional[str] = None
    template_stage: Optional[str] = None
    description: Optional[str] = None
    system_template: Optional[str] = None
    outline_template: Optional[str] = None
    image_template: Optional[str] = None
    page_structure: Optional[dict] = None
    variables: Optional[dict] = None
    video_template: Optional[str] = None
    default_size: Optional[str] = None
    is_active: Optional[bool] = None
    sort_order: Optional[int] = None


class GenerateOutlineRequest(BaseModel):
    topic: str
    platforms: list[str] = []  # ["xiaohongshu", "douyin"]
    backend_name: Optional[str] = None  # 指定 Backend 名称（如"小米2.5pro"），使用该 Backend 的默认模型
    model: Optional[str] = None  # 指定模型（如"mimo-v2.5-pro"），覆盖 Backend 默认模型
    reference_images: Optional[list[str]] = None  # 参考图（base64，用于多模态 LLM 反推）


class GenerateOutlineResponse(BaseModel):
    success: bool = True
    outlines: dict = {}  # { xiaohongshu: { title, copywriting, pages: [{type, prompt}] } }
    error: Optional[str] = None


class BatchGenerateRequest(BaseModel):
    pages: list[dict] = []  # [{ prompt, platform, size, n }]
    provider: Optional[str] = None
    model: Optional[str] = None
    # 多平台生图上下文（可选，用于资产库记录）
    topic: Optional[str] = None
    template_id: Optional[str] = None
    outline_title: Optional[str] = None
    outline_copywriting: Optional[str] = None
    # 参考图（支持反推人物特征）
    reference_images: list[str] = []  # base64 编码的图片


class BatchGenerateResponse(BaseModel):
    success: bool = True
    results: dict = {}  # { xiaohongshu: [{ urls, prompt, success }] }
    error: Optional[str] = None


class BatchTopicGenerateRequest(BaseModel):
    topics: list[str] = []
    platforms: list[str] = []
    provider: Optional[str] = None
    model: Optional[str] = None
    backend_name: Optional[str] = None
    llm_model: Optional[str] = None
    reference_images: list[str] = []


class BatchTopicGenerateResponse(BaseModel):
    success: bool = True
    results: list[dict] = []
    error: Optional[str] = None


def _serialize_platform_template(t) -> dict:
    return {
        "id": str(t.id),
        "platform": t.platform,
        "name": t.name,
        "template_scope": getattr(t, "template_scope", "image_platform") or "image_platform",
        "template_stage": getattr(t, "template_stage", "platform") or "platform",
        "description": getattr(t, "description", None),
        "system_template": getattr(t, "system_template", "") or "",
        "outline_template": t.outline_template,
        "image_template": t.image_template,
        "page_structure": t.page_structure or {},
        "variables": getattr(t, "variables", None) or {},
        "video_template": t.video_template,
        "default_size": t.default_size,
        "is_active": t.is_active,
        "sort_order": t.sort_order,
    }


@router.get("/platform-templates", response_model=dict, summary="可用平台/Prompt 模板列表")
async def list_platform_templates(
    template_scope: str | None = Query(default="image_platform", description="image_platform/creative_project/all"),
    template_stage: str | None = Query(default=None, description="outline/chapter_plan/script/storyboard/platform"),
    include_inactive: bool = Query(default=False),
):
    """返回平台模板或创作项目 Prompt 模板。

    默认只返回 image_platform，保持多平台生图旧接口行为不变。
    """
    from app.db.database import get_async_session
    from app.db.models.platform_template import PlatformTemplate
    from sqlmodel import select
    
    async with get_async_session() as session:
        stmt = select(PlatformTemplate)
        if not include_inactive:
            stmt = stmt.where(PlatformTemplate.is_active == True)
        if template_scope and template_scope not in {"all", "*"}:
            stmt = stmt.where(PlatformTemplate.template_scope == template_scope)
        if template_stage and template_stage not in {"all", "*"}:
            stmt = stmt.where(PlatformTemplate.template_stage == template_stage)
        stmt = stmt.order_by(PlatformTemplate.template_scope, PlatformTemplate.sort_order)
        result = await session.exec(stmt)
        templates = result.all()
        return {
            "success": True,
            "templates": [_serialize_platform_template(t) for t in templates],
        }


@router.post("/platform-templates", response_model=dict, summary="新增平台模板")
async def create_platform_template(
    req: PlatformTemplateCreateRequest,
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """新增一个平台模板"""
    from app.db.database import get_async_session
    from app.db.models.platform_template import PlatformTemplate
    from sqlmodel import select

    async with get_async_session() as session:
        # 检查 platform 是否已存在
        existing = await session.exec(
            select(PlatformTemplate).where(PlatformTemplate.platform == req.platform)
        )
        if existing.first():
            raise HTTPException(status_code=409, detail=f"平台标识 '{req.platform}' 已存在")

        template = PlatformTemplate(**req.model_dump())
        session.add(template)
        await session.commit()
        await session.refresh(template)

        return {
            "success": True,
            "template": _serialize_platform_template(template),
            "message": "创建成功",
        }


@router.put("/platform-templates/{template_id}", response_model=dict, summary="更新平台模板")
async def update_platform_template(
    template_id: str,
    req: PlatformTemplateUpdateRequest,
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """更新指定平台模板"""
    from app.db.database import get_async_session
    from app.db.models.platform_template import PlatformTemplate
    from sqlmodel import select
    import uuid

    async with get_async_session() as session:
        # 查询模板
        stmt = select(PlatformTemplate).where(PlatformTemplate.id == uuid.UUID(template_id))
        result = await session.exec(stmt)
        template = result.one_or_none()

        if not template:
            raise HTTPException(status_code=404, detail="模板不存在")

        # 更新字段
        update_data = req.model_dump(exclude_unset=True)
        for key, value in update_data.items():
            if value is not None:
                setattr(template, key, value)

        session.add(template)
        await session.commit()
        await session.refresh(template)

        return {
            "success": True,
            "template": _serialize_platform_template(template),
            "message": "更新成功",
        }


@router.delete("/platform-templates/{template_id}", response_model=dict, summary="删除平台模板")
async def delete_platform_template(
    template_id: str,
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """删除指定平台模板（软删除：设置 is_active=False）"""
    from app.db.database import get_async_session
    from app.db.models.platform_template import PlatformTemplate
    from sqlmodel import select
    import uuid

    async with get_async_session() as session:
        stmt = select(PlatformTemplate).where(PlatformTemplate.id == uuid.UUID(template_id))
        result = await session.exec(stmt)
        template = result.one_or_none()

        if not template:
            raise HTTPException(status_code=404, detail="模板不存在")

        # 软删除
        template.is_active = False
        session.add(template)
        await session.commit()

        return {
            "success": True,
            "message": "删除成功",
        }


@router.post("/generate-outline", response_model=GenerateOutlineResponse, summary="多平台大纲生成")
async def generate_outline_endpoint(
    req: GenerateOutlineRequest,
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """
    使用 LLM 为输入的 topic 生成多平台结构化大纲。
    每个平台返回 title、copywriting、pages（含 type 和 prompt）。
    支持参考图（多模态 LLM）。
    
    选择逻辑：
    1. 如果传了 backend_name，使用该 Backend 的默认模型
    2. 如果同时传了 backend_name + model，使用指定的模型（覆盖默认）
    3. 如果都没传，使用系统默认 Backend
    """
    logger.info("[API] generate-outline called: topic=%s, platforms=%s, backend_name=%s, model=%s",
                req.topic, req.platforms, req.backend_name, req.model)
    from app.db.database import get_async_session
    from app.services.ai.outline_service import generate_outline
    
    if not req.topic or not req.topic.strip():
        return GenerateOutlineResponse(success=False, error="Topic is required")
    if not req.platforms:
        return GenerateOutlineResponse(success=False, error="At least one platform is required")
    
    try:
        async with get_async_session() as session:
            outlines = await generate_outline(
                session, 
                req.topic, 
                req.platforms, 
                backend_name=req.backend_name,
                model=req.model,
                reference_images=req.reference_images
            )
            return GenerateOutlineResponse(success=bool(outlines), outlines=outlines)
    except Exception as e:
        logger.error(f"Generate outline failed: {e}")
        return GenerateOutlineResponse(success=False, error=str(e))


class BatchRetryRequest(BaseModel):
    prompt: str
    platform: str = ""
    size: Optional[str] = "1024x1024"
    n: Optional[int] = 1
    provider: Optional[str] = None
    model: Optional[str] = None
    topic: Optional[str] = None
    template_id: Optional[str] = None
    outline_title: Optional[str] = None
    outline_copywriting: Optional[str] = None
    page_type: Optional[str] = None


class BatchRetryResponse(BaseModel):
    success: bool = True
    urls: list[str] = []
    platform: str = ""
    prompt: str = ""
    asset_id: str = ""
    error: Optional[str] = None


@router.post("/generate-batch/retry", response_model=BatchRetryResponse, summary="单张图片重生成")
async def batch_retry_endpoint(
    req: BatchRetryRequest,
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """
    对批量生成中失败的图片进行单张重生成。
    复用 generate_image 逻辑，返回新的图片 URL。
    """
    from app.services.ai.types import ImageGenerationRequest
    manager = get_ai_service()
    if not manager.is_loaded():
        raise HTTPException(status_code=503, detail="AIService 未初始化")

    try:
        img_req = ImageGenerationRequest(
            prompt=req.prompt,
            size=req.size or "1024x1024",
            n=req.n or 1,
            provider=req.provider or "",
            model=req.model or "",
        )
        result = await manager.generate_image(img_req)

        if result.success:
            urls = result.urls or [result.url] if result.url else []

            # 自动入库到资产库
            asset_hub_node_id = ""
            if result.local_path:
                asset_hub_node_id = await _try_create_generated_image_asset_hub(
                    context="batch_retry_endpoint",
                    image_path=str(result.local_path),
                    prompt=req.prompt,
                    provider=result.provider or "",
                    model=result.model or "",
                    source_url=result.url or "",
                    size=req.size or "1024x1024",
                    seed=result.seed,
                    lineage={
                        "topic": req.topic or "",
                        "template_id": req.template_id or "",
                        "outline_title": req.outline_title or "",
                        "outline_copywriting": req.outline_copywriting or "",
                        "page_type": req.page_type or "",
                        "content_platform": req.platform or "",
                    },
                    owner_user_id=principal_owner_user_id(principal),
                )

            return BatchRetryResponse(
                success=True,
                urls=urls,
                platform=req.platform,
                prompt=req.prompt,
                asset_id=asset_hub_node_id,
            )
        else:
            return BatchRetryResponse(
                success=False,
                platform=req.platform,
                prompt=req.prompt,
                error=result.error or "Generation failed",
            )
    except Exception as e:
        logger.error(f"Batch retry failed: {e}")
        return BatchRetryResponse(success=False, error=str(e), platform=req.platform, prompt=req.prompt)


@router.post("/generate-batch", response_model=BatchGenerateResponse, summary="批量生成多平台图片")
async def batch_generate_endpoint(
    req: BatchGenerateRequest,
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """
    批量生成图片：对每页并行调用现有 generate_image。
    返回按平台分组的结果。
    自动入库到资产库（topic/template_id 等上下文字段用于标记多平台生图来源）。
    支持参考图反推人物特征。
    """
    from app.db.database import get_async_session
    from app.services.ai.outline_service import batch_generate_images
    
    if not req.pages:
        return BatchGenerateResponse(success=False, error="pages is required")
    
    try:
        async with get_async_session() as session:
            results = await batch_generate_images(
                session,
                req.pages,
                provider=req.provider or "",
                model=req.model or "",
                topic=req.topic,
                template_id=req.template_id,
                outline_title=req.outline_title,
                outline_copywriting=req.outline_copywriting,
                reference_images=req.reference_images,
                owner_user_id=principal_owner_user_id(principal),
            )
            return BatchGenerateResponse(success=True, results=results.get("results", {}))
    except Exception as e:
        logger.error(f"Batch generate failed: {e}")
        return BatchGenerateResponse(success=False, error=str(e))


@router.post("/generate-batch/topics", response_model=BatchTopicGenerateResponse, summary="多主题批量生成")
async def batch_topics_generate_endpoint(
    req: BatchTopicGenerateRequest,
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """
    多主题编排：每个主题先生成多平台大纲，再批量生成图片并入库。
    """
    from app.db.database import get_async_session
    from app.services.ai.outline_service import batch_generate_images, generate_outline

    topics = [t.strip() for t in req.topics if t and t.strip()]
    if not topics:
        return BatchTopicGenerateResponse(success=False, error="topics is required")
    if not req.platforms:
        return BatchTopicGenerateResponse(success=False, error="platforms is required")

    async def run_topic(topic: str) -> dict:
        async with get_async_session() as session:
            try:
                outlines = await generate_outline(
                    session,
                    topic,
                    req.platforms,
                    backend_name=req.backend_name,
                    model=req.llm_model,
                    reference_images=req.reference_images,
                )
                pages: list[dict] = []
                for platform, outline in outlines.items():
                    for page in outline.get("pages", []) or []:
                        pages.append({
                            "prompt": page.get("prompt", ""),
                            "platform": platform,
                            "size": page.get("size", "1024x1024"),
                            "n": 1,
                            "type": page.get("type", ""),
                        })

                generated = {"results": {}}
                if pages:
                    generated = await batch_generate_images(
                        session,
                        pages,
                        provider=req.provider or "",
                        model=req.model or "",
                        topic=topic,
                        outline_title=next(iter(outlines.values())).get("title", topic) if outlines else topic,
                        outline_copywriting=next(iter(outlines.values())).get("copywriting", "") if outlines else "",
                        reference_images=req.reference_images,
                        owner_user_id=principal_owner_user_id(principal),
                    )

                return {
                    "topic": topic,
                    "success": True,
                    "outlines": outlines,
                    "results": generated.get("results", {}),
                }
            except Exception as e:
                logger.error("Batch topic generation failed for %s: %s", topic, e)
                return {
                    "topic": topic,
                    "success": False,
                    "error": str(e),
                    "outlines": {},
                    "results": {},
                }

    semaphore = asyncio.Semaphore(2)

    async def run_limited(topic: str) -> dict:
        async with semaphore:
            return await run_topic(topic)

    results = await asyncio.gather(*(run_limited(topic) for topic in topics))
    return BatchTopicGenerateResponse(
        success=all(item.get("success") for item in results),
        results=results,
    )
