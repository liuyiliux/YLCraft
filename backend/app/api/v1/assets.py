"""
YLCraft — 素材资产库 API

GET    /api/v1/assets              — 资产列表（分页/搜索/过滤）
GET    /api/v1/assets/:id          — 资产详情
PUT    /api/v1/assets/:id          — 更新资产（元数据/标签）
DELETE /api/v1/assets/:id           — 删除资产
POST   /api/v1/assets/:id/tags     — 更新标签

GET    /api/v1/assets/:id/download — 下载资产文件
GET    /api/v1/assets/:id/thumbnail — 代理加载封面图

GET    /api/v1/assets/tags         — 标签列表
POST   /api/v1/assets/tags         — 创建标签
"""

from __future__ import annotations

import asyncio
import io
import ipaddress
import json
import logging
import mimetypes
import os
import socket
import tempfile
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any, Optional
from urllib.parse import quote, unquote, urlparse
from uuid import uuid4

import httpx

from fastapi import APIRouter, HTTPException, Depends, Query, Request, UploadFile, File, Form
from fastapi.responses import StreamingResponse, FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import select, func

from app.db.database import get_async_session
from app.db.models.asset_hub import AssetNode, AssetVersion, AssetRepresentation, AssetType, Tag, RelationType
from app.core.ffmpeg import get_ffmpeg_service
from app.core.external_api_auth import optional_external_api_key
from app.core.resource_auth import principal_owner_user_id, require_owned_or_legacy
from app.core.user_auth import AuthenticatedPrincipal, get_authenticated_principal, get_authenticated_principal_optional
from app.db.models.external_api_key import ExternalApiKey
from app.services.asset_hub import AssetHubFacade
from app.services.asset_hub import source_taxonomy
from app.services.asset_hub.node_service import AssetNodeService
from app.services.asset_hub.representation_service import AssetRepresentationService
from app.services.asset_hub.version_service import AssetVersionService
from app.services.asset_provenance import AssetProvenanceService, detect_deep_watermark_dict
from app.services.asset_provenance.visual_watermark import remove_visual_watermark_dict
from app.services.asset_file_resolver import (
    resolve_asset_file,
    resolve_storage_path,
    to_asset_download_url,
    to_storage_path,
)
from app.services.lineage.service import LineageService
from app.services.platform_log import service as platform_log

router = APIRouter()
logger = logging.getLogger("ylcraft.assets")

TYPE_TAGS = {"类型", "角色", "角色立绘", "背景", "画风", "道具", "场景", "分镜", "漫画页"}
STYLE_TAGS = {"风格", "写实", "动漫", "国风", "赛博朋克", "水墨"}
SOURCE_TAGS = {"来源", "AI生成", "上传", "采集", "解析"}
STATUS_TAGS = {"状态", "草稿", "成品", "已弃用"}
VIRTUAL_TAGS = TYPE_TAGS | STYLE_TAGS | SOURCE_TAGS | STATUS_TAGS


# ---------------------------------------------------------------------------
# 依赖注入
# ---------------------------------------------------------------------------

async def get_asset_session():
    """获取资产中枢数据库会话"""
    async with get_async_session() as session:
        yield session


# ---------------------------------------------------------------------------
# Pydantic Schema
# ---------------------------------------------------------------------------

class AssetResponse(BaseModel):
    success: bool = True
    data: dict


class AssetListResponse(BaseModel):
    success: bool = True
    data: list[dict]
    total: int
    page: int
    page_size: int


class AssetImportUrlRequest(BaseModel):
    url: str = Field(..., max_length=4096, description="公网 http(s) 视频/音频地址")
    title: Optional[str] = Field(None, max_length=120, description="素材标题，缺省用文件名")


class AssetProvenanceRequest(BaseModel):
    confirm: bool = Field(False, description="确认生成不覆盖原文件的派生清理副本")
    authorized_source: Optional[str] = Field(None, max_length=64, description="清理副本的授权来源标记")


class WatermarkRemoveRequest(BaseModel):
    """显性可见水印去除请求。"""
    method: str = Field("delogo", description="去除方法: delogo / blur / crop")
    region: dict = Field(
        default_factory=lambda: {"corner": "top_right", "inset": 0},
        description="水印区域：corner(top_left/top_right/bottom_left/bottom_right/top/bottom/center)+inset，或 x/y/w/h 像素坐标",
    )


class TagResponse(BaseModel):
    success: bool = True
    data: dict


class TagListResponse(BaseModel):
    success: bool = True
    data: list[dict]


def _tag_to_dict(tag: Tag) -> dict:
    return {
        "id": str(tag.id),
        "name": tag.name,
        "color": tag.color or "#1890ff",
        "asset_count": tag.asset_count,
        "created_at": tag.created_at.isoformat() if tag.created_at else None,
    }


def _format_asset_datetime(dt) -> Optional[str]:
    if not dt:
        return None
    return dt.strftime("%Y-%m-%d %H:%M:%S")


def _hub_file_url(path_or_url: str) -> str:
    if not path_or_url:
        return ""
    if path_or_url.startswith(("/api/", "http://", "https://", "data:")):
        return path_or_url
    return to_asset_download_url(path_or_url)


def _resolution_label(width: Optional[int], height: Optional[int]) -> Optional[str]:
    if not width or not height:
        return None
    if height >= 2160:
        label = "4K"
    elif height >= 1440:
        label = "2K"
    elif height >= 1080:
        label = "1080P"
    elif height >= 720:
        label = "720P"
    elif height >= 480:
        label = "480P"
    else:
        label = ""
    return f"{width}x{height} ({label})" if label else f"{width}x{height}"


def _dict_value(value) -> dict:
    if isinstance(value, dict):
        return value
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}
    return {}


def _list_value(value) -> list:
    if isinstance(value, list):
        return value
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, list) else []
        except Exception:
            return []
    return []


def _asset_type_value(asset_type) -> str:
    if hasattr(asset_type, "value"):
        return str(asset_type.value)
    value = str(asset_type or "")
    if "." in value:
        value = value.rsplit(".", 1)[-1]
    return value.lower()


def _text_blob(*values) -> str:
    parts: list[str] = []
    for value in values:
        if value is None:
            continue
        if isinstance(value, (dict, list)):
            try:
                parts.append(json.dumps(value, ensure_ascii=False))
            except Exception:
                parts.append(str(value))
        else:
            parts.append(str(value))
    return " ".join(parts).lower()


def _card_matches_virtual_tag(card: dict, tag: str) -> bool:
    tag = (tag or "").strip()
    tags = [str(item) for item in (card.get("tags") or [])]
    meta = card.get("metadata") or {}
    node_meta = meta.get("node_metadata") or {}
    ai_params = meta.get("ai_params") or {}
    lineage = meta.get("lineage") or {}
    asset_type = str(card.get("type") or "").lower()
    source_type = str(card.get("source_type") or "").lower()
    status = str(card.get("status") or "").lower()
    source = str(node_meta.get("source") or lineage.get("source") or ai_params.get("source") or "").lower()
    blob = _text_blob(card.get("title"), tags, meta.get("prompt"), ai_params.get("prompt"), node_meta, lineage)

    if tag == "角色":
        return asset_type == "character" or "character" in blob or "角色" in blob
    if tag == "角色立绘":
        return asset_type == "character" or source_type == "character_portrait" or "character_portrait" in tags or "立绘" in blob
    if tag == "背景":
        return "背景" in blob or "background" in blob
    if tag == "画风":
        return any(word in blob for word in ("画风", "风格", "style"))
    if tag == "道具":
        return any(word in blob for word in ("道具", "prop", "props"))
    if tag == "场景":
        return any(word in blob for word in ("场景", "scene"))
    if tag == "分镜":
        return any(word in blob for word in ("分镜", "storyboard"))
    if tag == "漫画页":
        return any(word in blob for word in ("漫画页", "comic page", "comic_panel", "comic-panel"))
    if tag == "类型":
        return any(_card_matches_virtual_tag(card, child) for child in TYPE_TAGS - {"类型"})

    if tag == "写实":
        return any(word in blob for word in ("写实", "真实", "realistic", "photo", "photoreal"))
    if tag == "动漫":
        return any(word in blob for word in ("动漫", "漫画", "anime", "manga", "二次元"))
    if tag == "国风":
        return any(word in blob for word in ("国风", "古风", "中式", "chinese style", "wuxia"))
    if tag == "赛博朋克":
        return any(word in blob for word in ("赛博朋克", "cyberpunk"))
    if tag == "水墨":
        return any(word in blob for word in ("水墨", "ink wash", "ink painting"))
    if tag == "风格":
        return any(_card_matches_virtual_tag(card, child) for child in STYLE_TAGS - {"风格"})

    if tag == "AI生成":
        # 走共享口径，别再各写一份"哪些值算 AI"（动图就是这么漏掉的）
        return source_taxonomy.is_ai_generated(source, source_type) or "ai生成" in blob
    if tag == "上传":
        return source_type in {"upload", "import", "imported_file"}
    if tag == "采集":
        return source_type in {"download", "torrent", "novel_download", "wechat_mp", "parse"} or source in {"download", "torrent", "crawler"}
    if tag == "解析":
        return source_type in {"parse", "download", "torrent"} or source in {"parse", "download", "torrent"}
    if tag == "来源":
        return any(_card_matches_virtual_tag(card, child) for child in SOURCE_TAGS - {"来源"})

    if tag == "草稿":
        return status in {"draft", "pending", "parsed", "processing"}
    if tag == "成品":
        return status in {"ready", "completed", "done", "bookshelf"}
    if tag == "已弃用":
        return status in {"deprecated", "discarded", "deleted", "archived"}
    if tag == "状态":
        return any(_card_matches_virtual_tag(card, child) for child in STATUS_TAGS - {"状态"})

    return False


def _card_matches_tag_filter(card: dict, tag: str) -> bool:
    if tag in VIRTUAL_TAGS:
        return _card_matches_virtual_tag(card, tag)
    return tag in (card.get("tags") or [])


def _is_novel_asset_hub(node_meta: dict, lineage: dict, params: dict) -> bool:
    source_type = str(node_meta.get("source_type") or lineage.get("source_type") or params.get("source_type") or "").lower()
    source = str(node_meta.get("source") or lineage.get("source") or params.get("source") or "").lower()
    if source_type not in {"novel", "novel_bookshelf", "novel_download"} and source not in {"novel_bookshelf", "novel_download"}:
        return False
    return any(
        key in node_meta
        for key in ("book_url", "chapters", "chapter_count", "catalogs", "novel_title")
    )


def _type_from_representation(node: AssetNode, mime_type: str, *, node_meta: dict, lineage: dict, params: dict) -> str:
    node_type = _asset_type_value(node.asset_type)
    if _is_novel_asset_hub(node_meta, lineage, params):
        return "novel"
    if node_type == AssetType.COLLECTION.value:
        return "collection"
    if mime_type.startswith("image/"):
        return "image"
    if mime_type.startswith("video/"):
        return "video"
    if mime_type.startswith("audio/"):
        return "audio"
    if mime_type.startswith("text/") or mime_type in {"application/json", "application/epub+zip"}:
        return "text"
    return node_type


def _project_asset_context(card: dict) -> dict:
    """Read project provenance from the three Asset Hub metadata layers.

    Older project image paths placed fields in lineage or AI parameters while
    text projections place them on the node.  The list endpoint needs one
    stable view without forcing each producer to duplicate metadata.
    """
    metadata = _dict_value(card.get("metadata"))
    node_meta = _dict_value(metadata.get("node_metadata"))
    lineage = _dict_value(metadata.get("lineage"))
    params = _dict_value(metadata.get("ai_params"))

    def value(*keys: str):
        for source in (node_meta, lineage, params):
            for key in keys:
                candidate = source.get(key)
                if candidate not in (None, ""):
                    return candidate
        return ""

    project_id = str(value("project_id"))
    asset_role = str(value("asset_role", "role", "asset_kind"))
    if not asset_role and project_id:
        asset_role = "text" if str(card.get("type") or "").lower() == "text" else "output"

    return {
        "project_id": project_id,
        "project_title": value("project_title"),
        "asset_role": asset_role,
        "source_stage": str(value("source_stage", "stage", "content_type", "source_type")),
        "content_id": str(value("content_id", "project_content_id")),
        "content_version": value("content_version", "project_content_version"),
        "chapter_number": value("chapter_number", "episode_number"),
    }


async def _asset_hub_card(
    session,
    node: AssetNode,
    include_metadata: bool = False,
    version: Optional[AssetVersion] = None,
    rep: Optional[AssetRepresentation] = None,
) -> Optional[dict]:
    version_service = AssetVersionService(session)
    rep_service = AssetRepresentationService(session)
    if version is None:
        version = await version_service.get_latest_version(str(node.id))
    if not version:
        return None
    if rep is None:
        rep = await rep_service.get_primary(str(version.id))
    if not rep:
        return None

    params = _dict_value(version.params_json)
    lineage = _dict_value(version.lineage_json)
    node_meta = _dict_value(node.metadata_json)
    if node_meta.get("deleted_at") or str(node_meta.get("status", "")).upper() == "DELETED":
        return None

    # 仅当本地文件真实存在时暴露下载地址；文件缺失（下载/同步失败）时置空，
    # 避免前端把 zip 或过期远程地址当成可加载模型。
    rep_path = resolve_storage_path(rep.file_path) if rep.file_path else None
    file_url = _hub_file_url(rep.file_path) if rep_path and rep_path.is_file() else ""
    source = node_meta.get("source") or lineage.get("source") or params.get("source") or "asset_hub"
    source_type = node_meta.get("source_type")
    if not source_type:
        # 入库值 → 展示分组的映射收在 `source_taxonomy`（单一真相源）。
        # 此前这里是写死的一个集合 `{"image_generation", "character_portrait"}` ——
        # 动图自创 `motion_gif` 时就漏在外面，资产从筛选里消失了。
        source_type = source_taxonomy.source_type_of(source)
    provider = (
        params.get("provider")
        or node_meta.get("provider")
        or node_meta.get("platform")
        or source
        or "asset-hub"
    )
    model = version.model_used or params.get("model") or ""
    title = node.name or (version.prompt_used or (rep_path.stem if rep_path else "") or "Asset Hub Asset")[:80]
    tags = _list_value(node.tags_json)
    if _asset_type_value(node.asset_type) == AssetType.CHARACTER.value and "character_portrait" not in tags:
        tags.append("character_portrait")
    if provider and provider not in tags:
        tags.append(str(provider))
    if model and model not in tags:
        tags.append(str(model))

    is_novel = _is_novel_asset_hub(node_meta, lineage, params)
    metadata = {
        "prompt": version.prompt_used or "",
        "negative_prompt": params.get("negative_prompt", ""),
        "model": model,
        "size": params.get("size", ""),
        "provider": provider,
        "asset_hub": True,
        "node_id": str(node.id),
        "version_id": str(version.id),
        "version_number": version.version_number,
        "lineage": lineage,
        "node_metadata": node_meta,
        "has_reference_images": False,
        "reference_images_count": 0,
        "has_source_image": False,
        "ai_params": params,
    }
    if is_novel:
        metadata.update(
            {
                "novel_title": node_meta.get("novel_title") or title,
                "author": node_meta.get("author") or "",
                "cover_url": node.thumbnail_url or node_meta.get("cover_url") or "",
                "book_url": node_meta.get("book_url") or node_meta.get("source_url") or "",
                "toc_url": node_meta.get("toc_url") or "",
                "source_id": node_meta.get("source_id") or "",
                "source_name": node_meta.get("source_name") or node_meta.get("source_site") or "",
                "source_url": node_meta.get("source_url") or "",
                "chapters": node_meta.get("chapters") or [],
                "chapter_count": node_meta.get("chapter_count") or 0,
                "catalogs": node_meta.get("catalogs") or {},
                "downloaded_chapter_indices": node_meta.get("downloaded_chapter_indices") or [],
                "last_read_chapter": node_meta.get("last_read_chapter") or 0,
                "last_read_position": node_meta.get("last_read_position") or 0,
                "content_path": node_meta.get("content_path") or "",
                "kind": node_meta.get("kind") or "",
                "intro": node_meta.get("intro") or "",
                "status": node_meta.get("status") or "bookshelf",
            }
        )
    if node_meta.get("type") == "paid_course":
        metadata.update(node_meta)

    mime_type = rep.mime_type or mimetypes.guess_type(rep.file_path)[0] or "application/octet-stream"
    asset_type = _type_from_representation(node, mime_type, node_meta=node_meta, lineage=lineage, params=params)
    thumbnail_source = node.thumbnail_url or (rep.file_path if mime_type.startswith("image/") else "")
    thumbnail_url = _hub_file_url(thumbnail_source) if thumbnail_source else None
    status_value = str(node_meta.get("status") or "READY")
    status = status_value if is_novel else status_value.upper()

    data = {
        "id": str(node.id),
        "type": asset_type,
        "title": title,
        "platform": provider,
        "author": node_meta.get("author") or (f"AI ({model})" if model else "Asset Hub"),
        "status": status,
        "source_type": source_type,
        "source_url": node_meta.get("source_url") or lineage.get("source_url") or file_url,
        "file_url": file_url,
        "cover_url": thumbnail_url or "",
        "thumbnail_url": thumbnail_url,
        "tags": tags,
        "created_at": _format_asset_datetime(version.created_at or node.created_at),
        "updated_at": _format_asset_datetime(node.updated_at or version.created_at),
        "downloaded_at": _format_asset_datetime(version.created_at or node.created_at),
        "duration": rep.duration or 0,
        "width": rep.width or 0,
        "height": rep.height or 0,
        "file_size": rep.file_size or 0,
        "resolution": _resolution_label(rep.width, rep.height),
        "metadata": metadata,
        "_sort_created_at": version.created_at or node.created_at,
    }
    project_context = _project_asset_context(data)
    if project_context["project_id"]:
        metadata["project_context"] = project_context
    if include_metadata:
        model_files = _list_model_sidecar_files(rep.file_path, str(node.id)) if asset_type == "3d_model" else []
        data.update({
            "description": node_meta.get("description", ""),
            "file_path": rep.file_path,
            "mime_type": mime_type,
            "metadata": metadata,
        })
        if model_files:
            data["files"] = model_files
    return data


async def _list_asset_hub_cards(
    session,
    asset_type: Optional[str] = None,
    platform: Optional[str] = None,
    source_type: Optional[str] = None,
    status: Optional[str] = None,
    search: Optional[str] = None,
    tags: Optional[list[str]] = None,
    project_id: Optional[str] = None,
    asset_role: Optional[str] = None,
    source_stage: Optional[str] = None,
    owner_user_id: Optional[str] = None,
    include_legacy: bool = True,
    apply_owner_filter: bool = False,
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[dict], int]:
    normalized_type = (asset_type or "").lower()
    type_map = {item.value: item for item in AssetType}
    require_metadata_keys = None
    if normalized_type == "novel":
        node_types = [AssetType.TEXT]
        # 书架只收"真小说"（下载/书架流程创建，metadata 带 book_url 或 chapters），
        # 素材库里的普通文本/文档不能混进来——否则 total 与卡片数对不上（8 本只显示 1 张）。
        require_metadata_keys = ["book_url", "chapters"]
    elif normalized_type and normalized_type not in type_map:
        return [], 0
    elif normalized_type == AssetType.IMAGE.value:
        # Character portraits are stored on CHARACTER nodes so their versions
        # and identity metadata stay attached to the character. Their primary
        # representation is still an image and must be selectable anywhere an
        # image reference is requested (for example image-to-3D).
        node_types = [AssetType.IMAGE, AssetType.CHARACTER]
    else:
        node_types = [type_map[normalized_type]] if normalized_type else []

    node_service = AssetNodeService(session)

    # Ownership filtering happens in SQL before LIMIT/OFFSET.  A post-query
    # filter would make a page contain fewer cards than requested (or skip a
    # page entirely) whenever another user's rows were mixed into the page.
    # - human session: own rows + legacy NULL rows;
    # - anonymous: legacy NULL rows only;
    # - internal callers that explicitly opt out: no owner predicate.
    if apply_owner_filter:
        include_legacy_for_query = owner_user_id is not None
    else:
        owner_user_id = None
        include_legacy_for_query = True

    # 真正的数据库分页：不再一次性拉 1000 条再 Python 过滤。
    # - 无类型筛选直接跨类型统一分页，避免按 13 个 AssetType 各查一页；
    # - 单类型直接取当前页；
    # - 只有 image 需要合并 IMAGE / CHARACTER 两个类型，先取累计候选后统一排序切片。
    tag_filters = [tag for tag in (tags or []) if tag]
    has_post_filters = bool(
        platform
        or source_type
        or status
        or tag_filters
        or project_id
        or asset_role
        or source_stage
    )
    is_multi_type = len(node_types) > 1
    use_global_page = not normalized_type and not has_post_filters
    if use_global_page:
        global_nodes, total = await node_service.list_all_types(
            keyword=search,
            require_metadata_keys=require_metadata_keys,
            require_renderable=True,
            owner_user_id=owner_user_id,
            include_legacy_owner=include_legacy_for_query,
            page=page,
            page_size=page_size,
        )
        all_nodes = [(node, node.asset_type) for node in global_nodes]
    else:
        node_types = node_types or list(AssetType)
        is_multi_type = len(node_types) > 1
        candidate_page = 1 if is_multi_type else page
        # 2026-12-11（止血）：多类型（image = IMAGE + CHARACTER）合并后要全局排序再切片，
        # 必须知道前 page*page_size 条，于是 candidate_size = page * page_size ——
        # 第 100 页就要拉 2000 条/类型 × 2 = 4000 条，越翻越慢（O(page) 放大）。
        # 这里给候选量设硬上限，防单个请求打爆 DB / 撑爆内存；正常翻页（≤ 上限）行为不变。
        # 完整解法是 SQL 层 UNION + 全局排序 + LIMIT/OFFSET（需等价性测试，另行处理）。
        MAX_MULTI_TYPE_CANDIDATES = 2000
        wanted = page * page_size if is_multi_type else page_size
        if is_multi_type and wanted > MAX_MULTI_TYPE_CANDIDATES:
            logger.warning(
                "[assets] 多类型分页候选量 %d 超过上限 %d（page=%d, page_size=%d），"
                "深页结果可能不完整，建议用筛选条件缩小范围",
                wanted,
                MAX_MULTI_TYPE_CANDIDATES,
                page,
                page_size,
            )
        candidate_size = min(wanted, MAX_MULTI_TYPE_CANDIDATES)
        # 2026-12-12：多类型从「每类查一次再 Python 合并」改为「一条 IN 查询」。
        # 原实现 image（IMAGE + CHARACTER）要发 2 条 SQL、各拉 candidate_size 条，
        # 类型越多往返越多；现在一条 SQL 取回，total 也由同一次 count 给出。
        multi_nodes, total = await node_service.list_nodes(
            asset_types=node_types,
            keyword=search,
            require_metadata_keys=require_metadata_keys,
            require_renderable=True,
            owner_user_id=owner_user_id,
            include_legacy_owner=include_legacy_for_query,
            page=candidate_page,
            page_size=candidate_size,
            # 2026-12-12：把能逐字等价的三项筛选下沉到 SQL（平台 / 项目 / 来源阶段），
            # 先缩小候选再进 Python 精修；其余条件仍在下面的过滤里，
            # SQL 命中是它们的超集，只会多不会漏。
            card_filters={
                "card_type": normalized_type if normalized_type in ("novel", "image") else None,
                "status": status,
                "platform": platform,
                "source_type": source_type,
                "asset_role": asset_role,
                "project_id": project_id,
                "source_stage": source_stage,
            },
        )
        all_nodes = [(node, node.asset_type) for node in multi_nodes]

    cards: list[dict] = []
    # 批量预取最新版本与主文件表示，消除 _asset_hub_card 的 N+1 查询
    version_service = AssetVersionService(session)
    rep_service = AssetRepresentationService(session)
    node_ids = [str(node.id) for node, _ in all_nodes]
    version_by_node = await version_service.get_latest_versions(node_ids)
    version_ids = [str(v.id) for v in version_by_node.values()]
    rep_by_version = await rep_service.get_primaries(version_ids)
    # 真实标签同样批量预取：写入侧存在关联表，而卡片原先只读 node.tags_json，
    # 两者不一致会让「按标签筛选」失效、卡片标签显示不全。
    try:
        tags_by_node = await node_service.get_tags_map(node_ids)
    except Exception as exc:  # noqa: BLE001
        logger.warning("[assets] tag prefetch failed: %s", exc)
        tags_by_node = {}
    for node, node_type in all_nodes:
        node_id = str(node.id)
        version = version_by_node.get(node_id)
        rep = rep_by_version.get(str(version.id)) if version else None
        card = await _asset_hub_card(session, node, include_metadata=False, version=version, rep=rep)
        if not card:
            continue
        real_tags = tags_by_node.get(node_id) or []
        if real_tags:
            card["tags"] = list(dict.fromkeys([*(card.get("tags") or []), *real_tags]))
        # 合并类型查询时按主表示的真实类型兜底：角色节点的主表示可能是非图片文件，
        # 请求 type=image 时不应把这类节点混进图片列表。
        if normalized_type in ("novel", "image") and card.get("type") != normalized_type:
            continue
        if status and str(card.get("status") or "").upper() != status.upper():
            continue
        if source_type and card.get("source_type") != source_type:
            continue
        if platform and card.get("platform") != platform:
            continue
        if tag_filters and not all(_card_matches_tag_filter(card, tag) for tag in tag_filters):
            continue
        project_context = _project_asset_context(card)
        if project_id and project_context["project_id"] != project_id:
            continue
        if asset_role and project_context["asset_role"].lower() != asset_role.lower():
            continue
        if source_stage and project_context["source_stage"].lower() != source_stage.lower():
            continue
        cards.append(card)

    if is_multi_type:
        # 跨类型合并后统一按创建时间倒序再取当前页，保证与单类型查询的分页语义一致
        def _card_sort_key(item: dict) -> str:
            value = item.get("_sort_created_at") or ""
            return value.isoformat() if isinstance(value, datetime) else str(value)

        cards.sort(key=_card_sort_key, reverse=True)
        cards = cards[(page - 1) * page_size : page * page_size]

    return cards, total


async def _get_asset_hub_card(
    session,
    asset_id: str,
    include_metadata: bool = True,
) -> Optional[dict]:
    if session is None or not hasattr(session, "get"):
        return None

    # Compatibility tests and a few internal read-only adapters supply a
    # lightweight Asset Hub facade rather than an AsyncSession. Production
    # requests always receive a real session, where this owner lookup applies.
    node = await session.get(AssetNode, asset_id) if hasattr(session, "get") else None
    if not node:
        return None
    card = await _asset_hub_card(session, node, include_metadata=include_metadata)
    if card:
        card.pop("_sort_created_at", None)
        # 与列表路径同理：真实标签在关联表里，不在 node.tags_json。
        # 这里失败不影响详情本身，标签只是附加信息。
        try:
            grouped = await AssetNodeService(session).get_tags_map([str(node.id)])
            real_tags = grouped.get(str(node.id)) or []
            if real_tags:
                card["tags"] = list(dict.fromkeys([*(card.get("tags") or []), *real_tags]))
        except Exception as exc:  # noqa: BLE001
            logger.warning("[assets] tag merge failed for %s: %s", asset_id, exc)
    return card


async def _get_asset_hub_primary(
    session,
    asset_id: str,
) -> Optional[tuple[AssetNode, object, object]]:
    if session is None or not hasattr(session, "get"):
        return None

    node = await session.get(AssetNode, asset_id)
    if not node:
        return None
    node_meta = _dict_value(node.metadata_json)
    if node_meta.get("deleted_at") or str(node_meta.get("status", "")).upper() == "DELETED":
        return None

    version = await AssetVersionService(session).get_latest_version(str(node.id))
    if not version:
        return None
    rep = await AssetRepresentationService(session).get_primary(str(version.id))
    if not rep:
        return None
    return node, version, rep


def _require_asset_write_access(
    node: Optional[AssetNode],
    principal: AuthenticatedPrincipal,
) -> None:
    """Require a credential and reject cross-owner writes on one asset.

    Legacy rows with a NULL owner stay writable so enabling accounts does not
    turn existing local assets into read-only records.
    """
    if node is None:
        return
    require_owned_or_legacy(owner_user_id=getattr(node, "owner_user_id", None), principal=principal)


def _asset_hub_file_response(rep, *, inline: bool = False) -> FileResponse:
    path = _resolve_asset_file_path(rep.file_path)
    media_type = rep.mime_type or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    headers = {"Cache-Control": "public, max-age=86400"} if inline else None
    return FileResponse(
        path=str(path),
        media_type=media_type,
        filename=None if inline else path.name,
        headers=headers,
    )


async def _soft_delete_asset_hub_node(
    session,
    asset_id: str,
    mode: str,
) -> bool:
    primary = await _get_asset_hub_primary(session, asset_id)
    if not primary:
        return False
    node, _version, rep = primary

    if mode in {"del_file", "hard"} and rep.file_path:
        _delete_asset_file_if_exists(rep.file_path)

    node_meta = dict(_dict_value(node.metadata_json))
    node_meta["status"] = "DELETED"
    node_meta["deleted_at"] = datetime.now().isoformat()
    node_meta["delete_mode"] = mode
    node.metadata_json = node_meta
    node.updated_at = datetime.utcnow() if hasattr(datetime, "utcnow") else datetime.now()
    session.add(node)

    await session.commit()
    return True


async def _restore_asset_hub_node(session, asset_id: str) -> bool:
    node = await session.get(AssetNode, asset_id)
    if not node:
        return False
    node_meta = dict(_dict_value(node.metadata_json))
    if not (node_meta.get("deleted_at") or str(node_meta.get("status", "")).upper() == "DELETED"):
        return False

    node_meta.pop("deleted_at", None)
    node_meta.pop("delete_mode", None)
    node_meta["status"] = "READY"
    node.metadata_json = node_meta
    node.updated_at = datetime.utcnow()
    session.add(node)

    await session.commit()
    return True


# ---------------------------------------------------------------------------
# 资产列表 GET /api/v1/assets
# ---------------------------------------------------------------------------

@router.get("/meta", summary="素材库枚举（来源筛选选项与中文名）")
async def get_assets_meta():
    """前端**不该硬编码**这些枚举。

    此前前端自己写了一份来源下拉与中文名映射，后端入库/出卡又各写一份，
    三份靠人同步 —— 动图入库自创 `motion_gif` 时前端选项里没有，
    资产就显示成"未知"并被所有来源筛选排除（用户："存成功了但看不到"）。

    现在只有 `services/asset_hub/source_taxonomy.py` 一处定义，前端从这里拉。
    不需要登录：它只是静态枚举，没有用户数据。
    """
    return {
        "success": True,
        "source_type_options": source_taxonomy.filter_options(),
        "source_type_labels": source_taxonomy.label_map(),
        "unknown_source_label": source_taxonomy.UNKNOWN_SOURCE_LABEL,
        # 资产类型同理：前端原来自己写了一份，含 `article`/`document` 两个
        # 后端根本不认的选项（选了永远是空列表），还漏了 `world_setting` 等。
        "asset_type_options": source_taxonomy.asset_type_options(),
        "asset_type_labels": source_taxonomy.asset_type_labels(),
    }


@router.get("", response_model=AssetListResponse, summary="素材资产列表")
async def list_assets(
    session = Depends(get_asset_session),
    asset_type: Optional[str] = Query(None, description="素材类型：video/image/audio/document"),
    platform: Optional[str] = Query(None, description="平台：douyin/kuaishou/bilibili/..."),
    source_type: Optional[str] = Query(None, description="来源类型：upload/parse/ai_generated/import"),
    project_id: Optional[str] = Query(None, description="创作项目 ID（可与其他筛选组合）"),
    asset_role: Optional[str] = Query(None, description="项目资产角色：text/character/background/reference/..."),
    source_stage: Optional[str] = Query(None, description="项目来源阶段：novel_body/script/storyboard/..."),
    status: Optional[str] = Query(None, description="状态：parsed/downloading/ready/error"),
    search: Optional[str] = Query(None, description="搜索标题"),
    tags: Optional[str] = Query(None, description="标签（逗号分隔）"),
    sort_by: str = Query("created_at", description="排序字段"),
    sort_order: str = Query("desc", description="asc / desc"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    principal: AuthenticatedPrincipal | None = Depends(get_authenticated_principal_optional),
):
    """
    多条件分页查询资产列表。
    """
    tag_list = [t.strip() for t in tags.split(",")] if tags else None

    try:
        hub_cards, db_total = await _list_asset_hub_cards(
            session,
            asset_type=asset_type,
            platform=platform if platform else None,
            source_type=source_type if source_type else None,
            status=status.upper() if status else None,
            search=search,
            tags=tag_list,
            project_id=project_id,
            asset_role=asset_role,
            source_stage=source_stage,
            owner_user_id=principal.user.id if principal and principal.user else None,
            include_legacy=True,
            apply_owner_filter=principal is None or (principal.user is not None),
            page=page,
            page_size=page_size,
        )
    except Exception as exc:
        # ⚠️ 2026-12-11：原来这里吞掉异常返回 ([], 0) + success=True ——
        # 用户看到的是「素材库空了」，而真因（DB 超时 / SQL 错误 / 连接池耗尽）
        # 完全不可见。素材列表是核心读路径，查询失败必须让调用方知道。
        #
        # 对外只给一句可操作的话（不直吐内部异常）；原始错误进日志，带 request_id 可追。
        logger.error("[assets] asset_hub merge failed: %s", exc, exc_info=True)
        raise HTTPException(
            status_code=502,
            detail="素材列表查询失败（服务暂时不可用，请稍后重试；已记录 request id 便于排查）",
        ) from exc

    # 数据库层已按 created_at DESC 排序并返回当前页；后端业务过滤可能使数量略少于 page_size，
    # 但 sort_by 自定义场景仍在此进行二次排序以兼容接口约定。
    merged = [*hub_cards]
    reverse = sort_order != "asc"
    if sort_by in {"created_at", "updated_at", "downloaded_at"}:
        def sort_datetime_value(item: dict) -> str:
            value = item.get("_sort_created_at") or item.get(sort_by) or ""
            if isinstance(value, datetime):
                return value.isoformat()
            return str(value)

        merged.sort(key=sort_datetime_value, reverse=reverse)
    elif sort_by in {"file_size", "duration", "width", "height"}:
        merged.sort(key=lambda item: item.get(sort_by) or 0, reverse=reverse)
    else:
        merged.sort(key=lambda item: str(item.get(sort_by) or ""), reverse=reverse)

    for item in merged:
        item.pop("_sort_created_at", None)

    return AssetListResponse(
        success=True,
        data=merged,
        total=db_total,
        page=page,
        page_size=page_size,
    )


# ---------------------------------------------------------------------------
# 下载资产文件 GET /api/v1/assets/:id/download
# ---------------------------------------------------------------------------

def _asset_file_allowed_roots() -> list[Path]:
    """允许访问的资产根目录。

    唯一实现在 `services/asset_file_resolver.py`，这里只做转发，避免 API 层
    和服务层各维护一份白名单、改动时出现规则漂移。
    """
    from app.services.asset_file_resolver import allowed_asset_roots

    return allowed_asset_roots()


def _is_allowed_temp_asset_path(path: Path) -> bool:
    from app.services.asset_file_resolver import is_allowed_temp_path

    return is_allowed_temp_path(path)


def _resolve_asset_file_path(path_value: str) -> Path:
    if not path_value or path_value.startswith(("http://", "https://", "data:")):
        raise HTTPException(status_code=400, detail="不支持的本地文件路径")

    from app.services.asset_file_resolver import resolve_storage_path

    try:
        # 相对路径按当前项目根解析：多机器共享同一数据库时，各自还原到本机文件
        path = resolve_storage_path(path_value)
    except (OSError, ValueError):
        raise HTTPException(status_code=404, detail="文件不存在")

    if not path.is_file():
        raise HTTPException(status_code=404, detail="文件不存在")

    allowed = False
    for root in _asset_file_allowed_roots():
        if path == root or root in path.parents:
            allowed = True
            break
    if not allowed and _is_allowed_temp_asset_path(path):
        allowed = True
    if not allowed:
        raise HTTPException(status_code=403, detail="文件不在允许访问的目录内")
    return path


def _delete_asset_file_if_exists(path_value: str) -> None:
    """Delete an asset file when it still exists; never raise for a missing file."""
    if not path_value or path_value.startswith(("http://", "https://", "data:")):
        return

    from app.services.asset_file_resolver import resolve_storage_path

    try:
        # 相对路径必须和读取端一样按**项目根**解析。直接 Path(path_value).resolve()
        # 是按进程工作目录拼的，Docker 里 CWD 是 /app/backend，
        # `backend/app/storage/x.jpg` 会变成 /app/backend/backend/app/storage/x.jpg，
        # is_file() 恒为 False → del_file/hard 模式"删成功"但文件永远留在盘上（静默泄漏）。
        path = resolve_storage_path(path_value)
    except (OSError, ValueError):
        logger.warning("[assets] skip deleting unresolvable file path: %s", path_value)
        return
    if not path.is_file():
        return  # 文件已不存在，跳过

    allowed = False
    for root in _asset_file_allowed_roots():
        if path == root or root in path.parents:
            allowed = True
            break
    if not allowed and _is_allowed_temp_asset_path(path):
        allowed = True
    if not allowed:
        logger.warning("[assets] skip deleting file outside allowed roots: %s", path)
        return

    try:
        path.unlink()
    except OSError as exc:
        logger.warning("[assets] failed to delete Asset Hub file %s: %s", path, exc)


def _list_model_sidecar_files(file_path: str, asset_id: str) -> list[dict]:
    """List a multi-file 3D model directory (OBJ + MTL + textures) as URLs.

    OBJ 模型拆成 obj + mtl + 贴图，前端 MTLLoader 需要按相对路径取配套文件。
    单文件模型（GLB/GLTF）目录里通常只有一个文件，返回空列表即可。
    """
    path = resolve_storage_path(file_path)
    base = path.parent
    files: list[dict] = []
    try:
        for child in sorted(base.iterdir()):
            if child.is_file():
                files.append({
                    "name": child.name,
                    "url": f"/api/v1/assets/{asset_id}/files/{quote(child.name)}",
                })
    except OSError:
        return []
    return files if len(files) > 1 else []


@router.get("/download", summary="下载/预览本地文件")
@router.get("/file", summary="预览本地文件")
async def download_local_asset_file(
    request: Request,
    path: str = Query(..., description="本地文件路径"),
    inline: bool = Query(True, description="是否直接预览"),
):
    file_path = _resolve_asset_file_path(path)
    media_type = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
    if inline and media_type.startswith("video/"):
        return _range_file_response(request, str(file_path), media_type)

    # 同一路径的**内容会被覆写**（例如动图重新合成后 `animation.gif` 原地替换，
    # 帧数、尺寸都变了，但 URL 一个字没变）。原实现无条件
    # `max-age=86400`，浏览器/`<img>` 会把旧的那份一直缓存住 ——
    # 用户看到"删了格、重新合成，下载到的还是旧文件"。
    #
    # 改为 `no-cache` + 基于 **mtime/size 的 ETag**：仍然走协商缓存（有 ETag 时
    # 304 响应很便宜），但文件一变就必然回源。内容寻址的文件不受影响。
    headers = {"Cache-Control": "no-cache"} if inline else None
    etag: str | None = None
    try:
        st = file_path.stat()
        etag = f'W/"{int(st.st_mtime)}-{st.st_size}"'
        if request.headers.get("if-none-match") == etag:
            return Response(status_code=304, headers={**(headers or {}), "ETag": etag})
    except OSError:
        etag = None
    if etag:
        headers = {**(headers or {}), "ETag": etag}
    if inline:
        return FileResponse(path=str(file_path), media_type=media_type, headers=headers)
    return FileResponse(path=str(file_path), media_type=media_type, filename=file_path.name)


@router.get("/{asset_id}/download", summary="下载资产文件")
async def download_asset(
    asset_id: str,
    session = Depends(get_asset_session),
):
    """
    返回资产文件（流式响应，不阻塞）。
    资产必须处于 READY 状态。
    """
    hub_primary = await _get_asset_hub_primary(session, asset_id)
    if hub_primary:
        _node, _version, rep = hub_primary
        return _asset_hub_file_response(rep)

    raise HTTPException(status_code=404, detail="资产不存在")


@router.get("/{asset_id}/files/{filename:path}", summary="下载/预览资产的配套文件")
async def asset_sidecar_file(
    asset_id: str,
    filename: str,
    session = Depends(get_asset_session),
):
    """Serve a sibling file of a multi-file asset (OBJ 的 mtl/贴图等).

    OBJ 模型需要 obj + mtl + 贴图一起加载；该端点按文件名从主文件所在目录
    提供配套文件，供前端 MTLLoader 以相对路径解析。
    """
    hub_primary = await _get_asset_hub_primary(session, asset_id)
    if not hub_primary:
        raise HTTPException(status_code=404, detail="资产不存在")
    _node, _version, rep = hub_primary

    base = resolve_storage_path(rep.file_path).parent
    target = (base / filename).resolve()
    if target != base and base not in target.parents:
        raise HTTPException(status_code=403, detail="非法文件路径")
    if not target.is_file():
        raise HTTPException(status_code=404, detail="文件不存在")

    path = _resolve_asset_file_path(to_storage_path(target))
    media_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    return FileResponse(path=str(path), media_type=media_type, filename=target.name)


@router.post("/{asset_id}/provenance-clean", summary="审计或清理 AI 来源标记与文件元数据")
async def clean_asset_provenance(
    asset_id: str,
    request: AssetProvenanceRequest,
    session=Depends(get_asset_session),
):
    """先预览审计结果；确认后生成派生副本并保留原资产。"""
    primary = await _get_asset_hub_primary(session, asset_id)
    if not primary:
        raise HTTPException(status_code=404, detail="资产或文件表示不存在")
    node, version, representation = primary
    provenance = AssetProvenanceService(session)
    report = await provenance.preview(asset_id, representation)
    if not request.confirm:
        return {"success": True, "confirmed": False, "asset_id": asset_id, "report": report}
    if not report.get("supported"):
        raise HTTPException(status_code=422, detail={"message": "当前格式暂只支持审计", "report": report})

    output_dir = Path(__file__).resolve().parents[3] / "storage" / "derived" / "provenance-clean" / uuid4().hex
    target, cleaned_report = await provenance.clean(node, version, representation, output_dir)
    created = await AssetHubFacade(session).create_imported_file(
        file_path=str(target),
        title=f"{node.name}-清理副本",
        asset_type=node.asset_type,
        source="provenance_cleaning",
        metadata={
            "operation": "ai_provenance_and_metadata_cleaning",
            "source_asset_id": asset_id,
            "source_version_id": str(version.id),
            "audit_report": report,
            "cleaned_report": cleaned_report,
            "original_file_path": str(representation.file_path),
            "authorized_source": request.authorized_source or "",
        },
        lineage={
            "derived_from_asset_id": asset_id,
            "derived_from_version_id": str(version.id),
            "operation": "provenance_cleaning",
        },
        tags=["derived", "provenance_cleaned"],
    )
    await LineageService(session).link_assets(
        source_id=asset_id,
        target_id=created.node_id,
        relation_type=RelationType.DERIVED_FROM,
        context={"operation": "provenance_cleaning", "report": cleaned_report},
    )
    await platform_log.record_event(
        scene="asset_provenance",
        task_type="provenance_cleaning",
        task_id=created.node_id,
        level="info",
        status="success",
        message="已生成 AI 来源标记与文件元数据清理副本",
        request={"asset_id": asset_id, "operation": "provenance_cleaning"},
        response={"derived_asset_id": created.node_id, "report": cleaned_report},
    )
    return {
        "success": True,
        "confirmed": True,
        "asset_id": asset_id,
        "derived_asset_id": created.node_id,
        "report": cleaned_report,
        "preserved_source": True,
    }


@router.post(
    "/{asset_id}/deep-watermark-detect",
    summary="只读检测合成水印痕迹（CtrlRegen/SynthID，不修改文件）",
)
async def detect_asset_deep_watermark(
    asset_id: str,
    session=Depends(get_asset_session),
):
    """只读审计：对资产做合成水印（CtrlRegen/SynthID）检测上报，绝不修改文件。

    与 provenance-clean 不同：本端点只读，不生成派生副本、不清理任何内容，
    也绝不宣称能“移除”像素/波形隐写水印。
    """
    primary = await _get_asset_hub_primary(session, asset_id)
    if not primary:
        raise HTTPException(status_code=404, detail="资产或文件表示不存在")
    _, _, representation = primary
    result = detect_deep_watermark_dict(
        representation.file_path, representation.mime_type
    )
    await platform_log.record_event(
        scene="asset_provenance",
        task_type="deep_watermark_detect",
        level="info",
        status="success" if result.get("supported") else "info",
        message="已执行只读合成水印检测",
        request={"asset_id": asset_id, "operation": "deep_watermark_detect"},
        response={"media_kind": result.get("media_kind"), "supported": result.get("supported")},
    )
    return {
        "success": True,
        "asset_id": asset_id,
        "read_only": True,
        "report": result,
    }


@router.post(
    "/{asset_id}/watermark-remove",
    summary="去除显性可见水印并生成派生副本（图片/视频，不覆盖原文件）",
)
async def remove_asset_visual_watermark(
    asset_id: str,
    request: WatermarkRemoveRequest,
    session=Depends(get_asset_session),
):
    """对图片/视频画面上的显性可见水印（角落 logo、文字、台标等）做去除，生成派生副本。

    与 provenance-clean（隐形/元数据清理）、deep-watermark-detect（只读合成水印检测）不同：
    本端点处理的是**画面上肉眼可见**的水印，目的是在短剧等成片里消除影响观感的水印。
    源文件始终保留，产物带 `derived_from` 血缘。
    """
    primary = await _get_asset_hub_primary(session, asset_id)
    if not primary:
        raise HTTPException(status_code=404, detail="资产或文件表示不存在")
    node, version, representation = primary

    result = remove_visual_watermark_dict(
        representation.file_path, region=request.region, method=request.method
    )
    if not result.get("supported") or not result.get("output_path"):
        detail = result.get("notes", ["去除失败"])[0] if result.get("notes") else "去除失败"
        raise HTTPException(status_code=422, detail={"message": detail, "result": result})

    output_path = result["output_path"]
    output_dir = Path(output_path).resolve().parent
    output_dir.mkdir(parents=True, exist_ok=True)
    target = Path(output_path)

    created = await AssetHubFacade(session).create_imported_file(
        file_path=str(target),
        title=f"{node.name}-去水印",
        asset_type=node.asset_type,
        source="visual_watermark_removal",
        metadata={
            "operation": "visual_watermark_removal",
            "source_asset_id": asset_id,
            "source_version_id": str(version.id),
            "watermark_method": result["method"],
            "watermark_region": result["region"],
            "media_kind": result["media_kind"],
            "original_file_path": str(representation.file_path),
        },
        lineage={
            "derived_from_asset_id": asset_id,
            "derived_from_version_id": str(version.id),
            "operation": "visual_watermark_removal",
        },
        tags=["derived", "watermark_removed"],
    )
    await LineageService(session).link_assets(
        source_id=asset_id,
        target_id=created.node_id,
        relation_type=RelationType.DERIVED_FROM,
        context={"operation": "visual_watermark_removal", "result": result},
    )
    await platform_log.record_event(
        scene="asset_provenance",
        task_type="visual_watermark_removal",
        task_id=created.node_id,
        level="info",
        status="success",
        message="已生成显性水印去除副本（原资产保留）",
        request={"asset_id": asset_id, "operation": "visual_watermark_removal", "method": request.method, "region": request.region},
        response={"derived_asset_id": created.node_id, "media_kind": result.get("media_kind"), "method": result.get("method")},
    )
    return {
        "success": True,
        "asset_id": asset_id,
        "derived_asset_id": created.node_id,
        "method": result["method"],
        "region": result["region"],
        "media_kind": result["media_kind"],
        "preserved_source": True,
        "notes": result.get("notes", []),
    }


def _model3d_upload_dir() -> Path:
    directory = Path(__file__).resolve().parents[3] / "storage" / "model3d" / "uploads"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def _model3d_preview_dir() -> Path:
    directory = Path(__file__).resolve().parents[3] / "storage" / "model3d" / "previews"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


async def _render_model_preview(model_path: Path) -> str:
    """给上传的模型渲一张预览图。

    为什么必须自己渲：素材库与 3D 工作台的卡片靠缩略图渲染，**没有它就显示成
    加载失败**——而图生 3D 那条路由远端提供 preview，上传这条路以前没人管，
    于是上传的模型一律没有缩略图。

    Blender 不可用（未安装）时返回空字符串：预览是锦上添花，
    不该让一次正常的上传失败。
    """
    target = _model3d_preview_dir() / f"{uuid4().hex}.png"
    try:
        from app.services.model3d.service import Model3DService

        rendered = await Model3DService(None).generate_preview(str(model_path), str(target))
    except Exception as exc:  # noqa: BLE001
        logger.warning("[assets] 3D preview render failed for %s: %s", model_path, exc)
        return ""
    return str(rendered or "")


async def _import_uploaded_model(
    filename: str,
    content: bytes,
    title: str,
    session,
    owner_user_id: str | None = None,
) -> dict:
    """解包/定位上传的 3D 模型文件并写入 Asset Hub。"""
    upload_dir = _model3d_upload_dir() / uuid4().hex
    upload_dir.mkdir(parents=True, exist_ok=True)

    lower_name = filename.lower()
    if lower_name.endswith(".zip") or content[:2] == b"PK":
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                archive.extractall(upload_dir)
        except zipfile.BadZipFile:
            raise HTTPException(status_code=400, detail="不是有效的 ZIP 文件")
    else:
        ext = Path(filename).suffix.lower()
        if ext not in {".obj", ".glb", ".gltf", ".fbx", ".usdz"}:
            raise HTTPException(status_code=400, detail="仅支持 OBJ/GLB/GLTF/FBX/USDZ 或包含这些文件的 ZIP")
        (upload_dir / filename).write_bytes(content)

    order = {".glb": 0, ".gltf": 1, ".obj": 2, ".fbx": 3, ".usdz": 4}
    candidates = [p for p in upload_dir.rglob("*") if p.is_file() and p.suffix.lower() in order]
    if not candidates:
        raise HTTPException(status_code=400, detail="压缩包内未找到 3D 模型文件（OBJ/GLB/GLTF/FBX/USDZ）")
    candidates.sort(key=lambda p: (order[p.suffix.lower()], -p.stat().st_size))
    model_path = candidates[0]

    details = await _extract_model3d_details(model_path)
    rigging_flags, rigging_tags = _rigging_flags(details)
    preview_path = await _render_model_preview(model_path)

    created = await AssetHubFacade(session).create_imported_file(
        file_path=str(model_path),
        title=(title or model_path.stem or "上传的 3D 模型")[:120],
        asset_type=AssetType.THREE_D_MODEL,
        source="upload",
        source_url="",
        thumbnail_url=preview_path,
        metadata={"original_filename": filename, "upload": True, **details, **rigging_flags},
        tags=["upload", "3d_model", *rigging_tags],
        owner_user_id=owner_user_id,
    )
    return {"success": True, "asset_id": created.node_id}


async def _extract_model3d_details(model_path: Path) -> dict:
    """Best-effort server-side metadata extraction (bones/animations/vertices)."""
    try:
        from app.services.model3d.service import Model3DService
        details = await Model3DService(None).extract_metadata(str(model_path))
    except Exception as exc:
        logger.warning("[assets] 3D metadata extraction failed for %s: %s", model_path, exc)
        return {}
    if not isinstance(details, dict) or details.get("error"):
        return {}
    return details


def _rigging_flags(details: dict) -> tuple[dict, list[str]]:
    """Derive skeleton/animation flags + tags from extracted model metadata."""
    has_animations = bool(details.get("animations"))
    has_bones = bool(details.get("bones"))
    flags = {"has_bones": has_bones, "has_animations": has_animations}
    tags = (["rigged"] if has_bones else []) + (["animated"] if has_animations else [])
    return flags, tags


@router.post("/upload-model3d", summary="上传 3D 模型（ZIP 或单文件）入库")
async def upload_model3d(
    file: UploadFile = File(...),
    title: str = Form(""),
    session = Depends(get_asset_session),
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """上传 OBJ/GLB/GLTF 等 3D 模型包并写入 Asset Hub。

    支持 ZIP（内含 obj + mtl + 贴图）或单个模型文件。OBJ 的配套 mtl/贴图
    会作为同级文件保留，供前端 MTLLoader 按相对路径解析。
    """
    filename = file.filename or "model.zip"
    content = await file.read()
    return await _import_uploaded_model(
        filename, content, title, session, owner_user_id=principal_owner_user_id(principal)
    )


def _upload_assets_dir() -> Path:
    directory = Path(__file__).resolve().parents[3] / "storage" / "uploads"
    directory.mkdir(parents=True, exist_ok=True)
    return directory


_UPLOAD_EXT_TO_TYPE: dict[str, AssetType] = {
    ".png": AssetType.IMAGE, ".jpg": AssetType.IMAGE, ".jpeg": AssetType.IMAGE,
    ".webp": AssetType.IMAGE, ".gif": AssetType.IMAGE, ".bmp": AssetType.IMAGE, ".svg": AssetType.IMAGE,
    ".mp4": AssetType.VIDEO, ".mov": AssetType.VIDEO, ".webm": AssetType.VIDEO, ".mkv": AssetType.VIDEO,
    ".mp3": AssetType.AUDIO, ".wav": AssetType.AUDIO, ".ogg": AssetType.AUDIO, ".flac": AssetType.AUDIO,
    ".txt": AssetType.TEXT, ".md": AssetType.TEXT, ".json": AssetType.TEXT, ".csv": AssetType.TEXT,
}


async def _video_thumbnail_file(video_path: Path) -> str:
    """用 ffmpeg 截取视频第一帧作为缩略图，失败返回空字符串。"""
    try:
        thumb_dir = Path(__file__).resolve().parents[3] / "storage" / "thumbnails"
        thumb_dir.mkdir(parents=True, exist_ok=True)
        thumb_path = thumb_dir / f"{video_path.stem}.jpg"
        await get_ffmpeg_service().create_thumbnail(video_path, thumb_path, time=0.5, width=480)
        return str(thumb_path)
    except Exception as exc:
        logger.warning("[assets] video thumbnail failed: %s", exc)
        return ""


@router.post("/upload", summary="本地上传素材入库")
async def upload_asset(
    file: UploadFile = File(...),
    title: str = Form(""),
    session = Depends(get_asset_session),
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """上传本地素材（图片/视频/音频/文本）入库。

    3D 模型（glb/gltf/obj/fbx/usdz/zip）走 upload-model3d 的解包逻辑。
    """
    filename = file.filename or "upload"
    content = await file.read()
    ext = Path(filename).suffix.lower()

    if ext in {".glb", ".gltf", ".obj", ".fbx", ".usdz", ".zip"} or content[:2] == b"PK":
        return await _import_uploaded_model(
            filename, content, title, session, owner_user_id=principal_owner_user_id(principal)
        )

    asset_type = _UPLOAD_EXT_TO_TYPE.get(ext)
    if asset_type is None:
        raise HTTPException(status_code=400, detail=f"不支持的文件类型：{ext or '未知'}")

    upload_dir = _upload_assets_dir() / uuid4().hex
    upload_dir.mkdir(parents=True, exist_ok=True)
    target = upload_dir / filename
    target.write_bytes(content)

    thumbnail = ""
    if asset_type == AssetType.VIDEO:
        thumbnail = await _video_thumbnail_file(target)

    created = await AssetHubFacade(session).create_imported_file(
        file_path=str(target),
        title=(title or Path(filename).stem or "上传素材")[:120],
        asset_type=asset_type,
        source="upload",
        source_url="",
        thumbnail_url=thumbnail or "",
        metadata={"original_filename": filename, "upload": True},
        tags=["upload", str(asset_type.value)],
        owner_user_id=principal_owner_user_id(principal),
    )
    return {"success": True, "asset_id": created.node_id}


# ---------------------------------------------------------------------------
# 按 URL 导入视频/音频（画布视频/音频节点用）
# ---------------------------------------------------------------------------

_MAX_IMPORT_URL_BYTES = 200 * 1024 * 1024


async def _assert_public_download_url(url: str) -> Any:
    """只允许公网 http(s)，挡掉 localhost / 内网 / 元数据地址（SSRF）。"""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="只支持 http(s) 公网地址")
    try:
        infos = await asyncio.to_thread(socket.getaddrinfo, parsed.hostname, None)
    except socket.gaierror as exc:
        raise HTTPException(status_code=400, detail=f"URL 主机名无法解析：{exc}") from exc
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            continue
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_reserved
            or ip.is_multicast
            or ip.is_unspecified
        ):
            raise HTTPException(status_code=400, detail="不允许下载内网或本地地址")
    return parsed


def _import_url_filename(parsed: Any, content_type: str) -> str:
    raw_name = Path(unquote(parsed.path or "")).name
    suffix = Path(raw_name).suffix.lower()
    if suffix not in _UPLOAD_EXT_TO_TYPE:
        mime = content_type.split(";", 1)[0].strip().lower()
        guessed = mimetypes.guess_extension(mime) or ""
        raw_name = f"{raw_name or 'media'}{guessed}"
        suffix = Path(raw_name).suffix.lower()
    if suffix not in _UPLOAD_EXT_TO_TYPE:
        raise HTTPException(status_code=400, detail=f"不支持的媒体类型：{content_type or suffix or '未知'}")
    stem = "".join(
        char for char in Path(raw_name).stem if char.isalnum() or char in ("-", "_", ".")
    )[:80] or "media"
    return f"{stem}{suffix}"


@router.post("/import-url", summary="按公网 URL 导入视频/音频素材")
async def import_asset_from_url(
    payload: AssetImportUrlRequest,
    session = Depends(get_asset_session),
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """下载公网视频/音频到素材库，返回 asset_id / file_path / file_url。

    画布节点不应长期依赖带签名或防盗链的远程 URL；入库后播放器走本地文件。
    """
    parsed = await _assert_public_download_url(payload.url)
    target_dir = _upload_assets_dir() / uuid4().hex
    target_dir.mkdir(parents=True, exist_ok=True)
    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; YLCraftAssetImporter/1.0)",
        "Accept": "video/*,audio/*;q=0.9,*/*;q=0.1",
    }
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(30.0, connect=10.0, read=120.0),
            follow_redirects=True,
            headers=headers,
        ) as client:
            async with client.stream("GET", payload.url) as response:
                if response.status_code >= 400:
                    raise HTTPException(status_code=502, detail=f"媒体下载失败：HTTP {response.status_code}")
                filename = _import_url_filename(parsed, response.headers.get("content-type", ""))
                asset_type = _UPLOAD_EXT_TO_TYPE[Path(filename).suffix.lower()]
                if asset_type not in (AssetType.VIDEO, AssetType.AUDIO):
                    raise HTTPException(status_code=400, detail="URL 导入目前只支持视频和音频")
                target = target_dir / filename
                size = 0
                with target.open("wb") as handle:
                    async for chunk in response.aiter_bytes(64 * 1024):
                        size += len(chunk)
                        if size > _MAX_IMPORT_URL_BYTES:
                            raise HTTPException(status_code=413, detail="媒体文件超过 200MB 上限")
                        handle.write(chunk)
                if size == 0:
                    raise HTTPException(status_code=502, detail="媒体下载结果为空")
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        logger.warning("[assets] import-url failed: %s", exc)
        raise HTTPException(status_code=502, detail=f"媒体下载失败：{exc}") from exc

    thumbnail = await _video_thumbnail_file(target) if asset_type == AssetType.VIDEO else ""
    created = await AssetHubFacade(session).create_imported_file(
        file_path=str(target),
        title=(payload.title or Path(filename).stem or "导入媒体")[:120],
        asset_type=asset_type,
        source="import_url",
        source_url=payload.url,
        thumbnail_url=thumbnail or "",
        metadata={
            "original_filename": filename,
            "import_url": True,
            "bytes": size,
        },
        tags=["import_url", str(asset_type.value)],
        owner_user_id=principal_owner_user_id(principal),
    )
    file_path = str(target)
    return {
        "success": True,
        "asset_id": created.node_id,
        "file_path": file_path,
        "file_url": _hub_file_url(file_path),
        "asset_type": asset_type.value,
        "filename": filename,
        "bytes": size,
    }


@router.get("/{asset_id}/stream", summary="播放资产视频文件")
async def stream_asset(
    asset_id: str,
    request: Request,
    session = Depends(get_asset_session),
):
    hub_primary = await _get_asset_hub_primary(session, asset_id)
    if hub_primary:
        node, _version, rep = hub_primary
        media_type = rep.mime_type or mimetypes.guess_type(rep.file_path)[0] or "application/octet-stream"
        node_meta = _dict_value(node.metadata_json)
        params = _dict_value(_version.params_json)
        lineage = _dict_value(_version.lineage_json)
        if _type_from_representation(node, media_type, node_meta=node_meta, lineage=lineage, params=params) != "video":
            raise HTTPException(status_code=400, detail="当前资产不是视频")
        path = _resolve_asset_file_path(rep.file_path)
        return _range_file_response(request, str(path), media_type)

    raise HTTPException(status_code=404, detail="资产不存在")


def _range_file_response(request: Request, file_path: str, media_type: str) -> Response:
    path = Path(file_path)
    file_size = path.stat().st_size
    range_header = request.headers.get("range")
    if not range_header:
        return FileResponse(
            path=file_path,
            media_type=media_type,
            headers={"Accept-Ranges": "bytes"},
        )

    try:
        units, value = range_header.split("=", 1)
        if units.strip().lower() != "bytes":
            raise ValueError("unsupported range unit")
        start_s, end_s = value.split("-", 1)
        start = int(start_s) if start_s else 0
        end = int(end_s) if end_s else file_size - 1
        end = min(end, file_size - 1)
        if start < 0 or end < start or start >= file_size:
            raise ValueError("invalid range")
    except Exception:
        return Response(
            status_code=416,
            headers={
                "Content-Range": f"bytes */{file_size}",
                "Accept-Ranges": "bytes",
            },
        )

    chunk_size = end - start + 1

    async def iter_file():
        with path.open("rb") as f:
            f.seek(start)
            remaining = chunk_size
            while remaining > 0:
                chunk = f.read(min(1024 * 1024, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    return StreamingResponse(
        iter_file(),
        status_code=206,
        media_type=media_type,
        headers={
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Accept-Ranges": "bytes",
            "Content-Length": str(chunk_size),
        },
    )


async def _get_course_episode(session, asset_id: str, episode_index: int) -> dict:
    node = await session.get(AssetNode, asset_id)
    if not node:
        raise HTTPException(status_code=404, detail="资产不存在")
    metadata = _dict_value(node.metadata_json)
    if metadata.get("type") != "paid_course":
        raise HTTPException(status_code=400, detail="当前资产不是课程")
    episodes = metadata.get("episodes") or []
    episode = next((item for item in episodes if item.get("index") == episode_index), None)
    if not episode and 0 <= episode_index - 1 < len(episodes):
        episode = episodes[episode_index - 1]
    if not episode:
        raise HTTPException(status_code=404, detail="章节不存在")
    return episode


async def _get_course_episode_file(session, asset_id: str, episode_index: int) -> str:
    episode = await _get_course_episode(session, asset_id, episode_index)
    file_path = episode.get("file_path") or ""
    if not file_path or not os.path.isfile(file_path):
        raise HTTPException(status_code=404, detail="章节文件不存在")
    return file_path


def _sidecar_path_from_meta(meta: dict, kind: str, subtitle_index: int = 0) -> str:
    if kind == "subtitle":
        paths = meta.get("subtitle_paths") or []
        if not isinstance(paths, list) or not (0 <= subtitle_index < len(paths)):
            raise HTTPException(status_code=404, detail="字幕不存在")
        path = paths[subtitle_index]
    elif kind == "danmaku":
        path = meta.get("danmaku_path") or ""
    else:
        path = ""

    if not isinstance(path, str) or not path or not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="sidecar 文件不存在")
    return path


def _subtitle_to_vtt(path: str) -> str:
    text = Path(path).read_text(encoding="utf-8-sig", errors="ignore")
    if text.lstrip().startswith("WEBVTT"):
        return text
    lines = []
    for line in text.splitlines():
        if "-->" in line:
            line = line.replace(",", ".")
        lines.append(line)
    return "WEBVTT\n\n" + "\n".join(lines) + "\n"


@router.get("/{asset_id}/sidecars/subtitles/{subtitle_index}.vtt", summary="读取资产字幕")
async def get_asset_subtitle(
    asset_id: str,
    subtitle_index: int,
    session = Depends(get_asset_session),
):
    node = await session.get(AssetNode, asset_id)
    if not node:
        raise HTTPException(status_code=404, detail="资产不存在")
    path = _sidecar_path_from_meta(_dict_value(node.metadata_json), "subtitle", subtitle_index)
    return Response(content=_subtitle_to_vtt(path), media_type="text/vtt; charset=utf-8")


@router.get("/{asset_id}/sidecars/danmaku", summary="读取资产弹幕")
async def get_asset_danmaku(
    asset_id: str,
    session = Depends(get_asset_session),
):
    node = await session.get(AssetNode, asset_id)
    if not node:
        raise HTTPException(status_code=404, detail="资产不存在")
    path = _sidecar_path_from_meta(_dict_value(node.metadata_json), "danmaku")
    return Response(content=Path(path).read_text(encoding="utf-8", errors="ignore"), media_type="application/json; charset=utf-8")


@router.get("/{asset_id}/course-episodes/{episode_index}/sidecars/subtitles/{subtitle_index}.vtt", summary="读取课程章节字幕")
async def get_course_episode_subtitle(
    asset_id: str,
    episode_index: int,
    subtitle_index: int,
    session = Depends(get_asset_session),
):
    episode = await _get_course_episode(session, asset_id, episode_index)
    path = _sidecar_path_from_meta(episode, "subtitle", subtitle_index)
    return Response(content=_subtitle_to_vtt(path), media_type="text/vtt; charset=utf-8")


@router.get("/{asset_id}/course-episodes/{episode_index}/sidecars/danmaku", summary="读取课程章节弹幕")
async def get_course_episode_danmaku(
    asset_id: str,
    episode_index: int,
    session = Depends(get_asset_session),
):
    episode = await _get_course_episode(session, asset_id, episode_index)
    path = _sidecar_path_from_meta(episode, "danmaku")
    return Response(content=Path(path).read_text(encoding="utf-8", errors="ignore"), media_type="application/json; charset=utf-8")


@router.get("/{asset_id}/course-episodes/{episode_index}/download", summary="下载课程章节文件")
async def download_course_episode_asset(
    asset_id: str,
    episode_index: int,
    session = Depends(get_asset_session),
):
    file_path = await _get_course_episode_file(session, asset_id, episode_index)

    return FileResponse(
        path=file_path,
        media_type="video/mp4",
        filename=os.path.basename(file_path),
    )


@router.get("/{asset_id}/course-episodes/{episode_index}/stream", summary="播放课程章节文件")
async def stream_course_episode_asset(
    asset_id: str,
    episode_index: int,
    session = Depends(get_asset_session),
):
    file_path = await _get_course_episode_file(session, asset_id, episode_index)
    return FileResponse(path=file_path, media_type="video/mp4")


# ---------------------------------------------------------------------------
# 标签管理（必须在泛型路由之前）
# ---------------------------------------------------------------------------

class CreateTagRequest(BaseModel):
    name: str
    color: str = "#1890ff"


@router.get("/tags", response_model=TagListResponse, summary="标签列表")
async def list_tags(
    session = Depends(get_asset_session),
):
    result = await session.execute(select(Tag).order_by(Tag.created_at.desc()))
    tags = list(result.scalars().all())
    return TagListResponse(success=True, data=[_tag_to_dict(t) for t in tags])


@router.post("/tags", response_model=TagResponse, summary="创建标签")
async def create_tag(
    req: CreateTagRequest,
    session = Depends(get_asset_session),
):
    result = await session.execute(select(Tag).where(Tag.name == req.name).limit(1))
    tag = result.scalar_one_or_none()
    if not tag:
        tag = Tag(
            id=str(uuid4()),
            name=req.name,
            color=req.color,
            parent_id=None,
            level=0,
            path=f"root/{req.name}",
            asset_count=0,
        )
        session.add(tag)
        await session.commit()
        await session.refresh(tag)
    elif req.color and tag.color != req.color:
        tag.color = req.color
        session.add(tag)
        await session.commit()
        await session.refresh(tag)
    return TagResponse(success=True, data=_tag_to_dict(tag))


# ---------------------------------------------------------------------------
# 图片代理（解决B站等平台跨域问题）
# ---------------------------------------------------------------------------

def _storage_path_from_source(image_source: str) -> str:
    """把 `thumbnail_url` 形态还原成存储路径。

    `node.thumbnail_url` 存的**不是文件路径**，而是 `/api/v1/assets/download?path=<编码后的
    存储路径>`（由 `asset_file_resolver._hub_file_url` 生成）。真正的路径在 `path` 参数里，
    且被 URL 编码过；直接把它当路径用必然解析不了。

    若入参本来就像存储路径（如 `backend/app/storage/images/x.png`），原样返回。
    """
    from urllib.parse import parse_qs, unquote, urlparse

    if "path=" not in image_source:
        return image_source
    values = parse_qs(urlparse(image_source).query).get("path") or []
    return unquote(values[0]) if values else image_source


async def _fetch_image(image_source: str, platform: str = "") -> Response:
    """
    通用图片获取逻辑，支持本地文件和远程 URL。
    处理 base64 数据、文件路径（Windows/Linux）和远程 URL。
    """
    import base64
    
    # base64 数据
    if image_source.startswith("data:"):
        header, data = image_source.split(",", 1)
        mime_type = header.split(";")[0].replace("data:", "") or "image/png"
        try:
            binary_data = base64.b64decode(data)
            return Response(content=binary_data, media_type=mime_type, headers={"Cache-Control": "public, max-age=86400"})
        except Exception as exc:
            # ⚠️ 2026-12-11：原本静默 pass → base64 解码失败后会继续按「本地路径」分支
            # 往下走，最终报「文件不存在」—— 用户会去查磁盘，而真因是 data URI 本身坏了。
            logger.warning(
                "[assets] data URI 解码失败（后续会误报为文件不存在）：%s",
                exc,
                exc_info=True,
            )
    
    # 检查是否是本地文件（支持 Windows 和 Linux 路径）
    # Windows: F:\path\to\file.png, C:/path/to/file.png
    # Linux: /path/to/file.png
    is_local_path = False
    if os.path.exists(image_source) and os.path.isfile(image_source):
        is_local_path = True
    elif len(image_source) > 1 and (
        (image_source[1] == ":" and image_source[0].isalpha()) or  # Windows: F:\...
        image_source.startswith("/")  # Unix: /...
    ):
        # 尝试扩展路径（处理相对路径情况）
        expanded_path = os.path.expanduser(os.path.expandvars(image_source))
        if os.path.exists(expanded_path) and os.path.isfile(expanded_path):
            image_source = expanded_path
            is_local_path = True
    
    if is_local_path:
        thumb_path = Path(image_source)
        mime_map = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif"}
        media_type = mime_map.get(thumb_path.suffix.lower(), "image/png")
        return FileResponse(thumb_path, media_type=media_type)

    # 存储路径（相对项目根），以及 `thumbnail_url` 那种 `/api/v1/assets/download?path=…` 形态。
    #
    # 这两类**走不到上面任何一个分支**：
    #   - `node.thumbnail_url` 存的不是文件路径，而是相对 API 地址，真正的路径在 `path`
    #     参数里且被 URL 编码（见 `asset_file_resolver._hub_file_url`）；
    #   - `rep.file_path` 是**相对项目根**的路径（如 `backend/app/storage/images/x.png`），
    #     而本进程 CWD 通常是 `backend/`，`os.path.exists` 必然为假；它也不以 `/` 开头、
    #     没有盘符，第二个分支同样不匹配。
    # 后果很隐蔽：**资产缩略图一律退化成 NO IMAGE 占位图，而资产本身完好**——日志里只有
    # 一行「不支持的图片来源」。实测就是这么踩到的：漫画页贴字编辑器打不开底图，
    # 没有底图就没法在气泡上摆框，整个贴字功能形同不可用。
    #
    # 改用仓库统一的 resolve_asset_file：按**项目根**解析，且带允许根目录白名单校验
    # （比原来的 os.path.exists 多一层越界防护）。http(s)/data: 入参由它直接返回 None，
    # 所以不会抢走下面的远程分支。
    resolved = resolve_asset_file(_storage_path_from_source(image_source))
    if resolved is not None:
        mime_map = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif"}
        return FileResponse(resolved, media_type=mime_map.get(resolved.suffix.lower(), "image/png"))

    # 远程 URL（必须包含协议）
    if image_source.startswith("http://") or image_source.startswith("https://"):
        from app.api.v1.proxy import fetch_remote_image_response
        return await fetch_remote_image_response(image_source, fallback_label="NO IMAGE")
    
    logger.warning(f"不支持的图片来源，返回占位图: {image_source[:100]}")
    from app.api.v1.proxy import placeholder_image_response
    return placeholder_image_response("NO IMAGE")


@router.post("/{asset_id}/thumbnail", summary="设置资产缩略图")
async def set_asset_thumbnail(
    asset_id: str,
    file: UploadFile = File(...),
    session = Depends(get_asset_session),
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    """保存前端渲染出的模型截图作为资产缩略图。"""
    content = await file.read()
    directory = Path(__file__).resolve().parents[3] / "storage" / "thumbnails"
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / f"{asset_id}.png"
    target.write_bytes(content)

    node = await session.get(AssetNode, asset_id)
    if not node:
        raise HTTPException(status_code=404, detail="资产不存在")
    _require_asset_write_access(node, principal)
    node.thumbnail_url = str(target)
    node.updated_at = datetime.utcnow() if hasattr(datetime, "utcnow") else datetime.now()
    session.add(node)
    await session.commit()
    return {"success": True, "thumbnail_url": _hub_file_url(str(target))}


@router.get("/{asset_id}/thumbnail", summary="代理加载封面图")
async def proxy_thumbnail(
    asset_id: str,
    original: bool = Query(False, description="是否返回原始参考图（而非生成的图）"),
    session = Depends(get_asset_session),
):
    """
    通过后端代理加载图片，解决跨域/防盗链问题。
    - 默认返回生成的图（cover_url）
    - original=true 返回原始参考图（用于再次生成时的参考）
    支持本地文件路径、远程 URL 和 base64 数据。
    """
    hub_primary = await _get_asset_hub_primary(session, asset_id)
    if hub_primary:
        node, _version, rep = hub_primary
        node_meta = _dict_value(getattr(node, "metadata_json", {}))
        if original:
            source_image = node_meta.get("source_image")
            if source_image:
                return await _fetch_image(source_image, node_meta.get("platform") or "")
            reference_images = node_meta.get("reference_images") or []
            if reference_images:
                return await _fetch_image(reference_images[0], node_meta.get("platform") or "")
        source = node.thumbnail_url or (rep.file_path if (rep.mime_type or "").startswith("image/") else "")
        if source:
            return await _fetch_image(source, "")

    from app.api.v1.proxy import placeholder_image_response
    return placeholder_image_response("NO IMAGE")


# ---------------------------------------------------------------------------
# 资产详情 GET /api/v1/assets/:id
# ---------------------------------------------------------------------------

@router.get("/{asset_id}", response_model=AssetResponse, summary="资产详情")
async def get_asset(
    asset_id: str,
    session = Depends(get_asset_session),
    principal: AuthenticatedPrincipal | None = Depends(get_authenticated_principal_optional),
):
    # Compatibility tests and a few internal read-only adapters supply a
    # lightweight Asset Hub facade rather than an AsyncSession. Production
    # requests always receive a real session, where this owner lookup applies.
    node = await session.get(AssetNode, asset_id) if hasattr(session, "get") else None
    if node is not None:
        if principal is None and node.owner_user_id is not None:
            raise HTTPException(status_code=401, detail="需要登录会话或有效的外部 API Key")
        if principal is not None:
            require_owned_or_legacy(owner_user_id=node.owner_user_id, principal=principal)
    hub_asset = await _get_asset_hub_card(session, asset_id, include_metadata=True)
    if hub_asset:
        return AssetResponse(success=True, data=hub_asset)

    raise HTTPException(status_code=404, detail="资产不存在")


# ---------------------------------------------------------------------------
# 更新资产 PUT /api/v1/assets/:id
# ---------------------------------------------------------------------------

class AssetUpdateRequest(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    tags: Optional[list[str]] = None


@router.put("/{asset_id}", response_model=AssetResponse, summary="更新资产")
async def update_asset(
    asset_id: str,
    req: AssetUpdateRequest,
    session = Depends(get_asset_session),
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    node = await session.get(AssetNode, asset_id)
    if not node:
        raise HTTPException(status_code=404, detail="资产不存在")
    _require_asset_write_access(node, principal)
    node_meta = _dict_value(node.metadata_json)
    if node_meta.get("deleted_at") or str(node_meta.get("status", "")).upper() == "DELETED":
        raise HTTPException(status_code=404, detail="资产不存在")
    if req.title is not None:
        node.name = req.title
    if req.description is not None:
        node_meta["description"] = req.description
        node.metadata_json = node_meta
    if req.tags is not None:
        node.tags_json = req.tags
    node.updated_at = datetime.utcnow()
    session.add(node)
    await session.commit()
    await session.refresh(node)
    hub_asset = await _get_asset_hub_card(session, asset_id, include_metadata=True)
    if hub_asset:
        return AssetResponse(success=True, data=hub_asset)

    raise HTTPException(status_code=404, detail="资产不存在")


# ---------------------------------------------------------------------------
# 删除资产 DELETE /api/v1/assets/:id
# ---------------------------------------------------------------------------

class DeleteRequest(BaseModel):
    mode: str = Field("soft", description="删除模式：soft=软删除 / del_file=删文件+软删记录 / hard=永久删除")
    restore: bool = Field(False, description="恢复已软删除的资产")


@router.delete("/versions/{version_id}", summary="删除单个资产版本")
async def delete_asset_version(
    version_id: str,
    mode: str = Query("soft", description="soft=仅删记录 / del_file=删文件+记录"),
    session = Depends(get_asset_session),
):
    """
    删除资产节点下的某一个版本（而不是整个资产）。

    与 DELETE /assets/:id 的区别：
      - 后者按节点删除，会把该节点下所有版本一起干掉；
      - 这里只删指定版本，其它版本保留。

    保护的两种情况：
      - 该版本被标记为主视图（rep.extra_json.is_main）→ 拒绝，需先切换主视图
      - 该版本是节点的唯一版本 → 拒绝，避免留下无版本的空节点
    """
    if mode not in {"soft", "del_file"}:
        raise HTTPException(status_code=400, detail="不支持的删除模式")

    version = await AssetVersionService(session).get(version_id)
    if not version:
        raise HTTPException(status_code=404, detail="版本不存在")

    # 唯一版本保护：删掉会留下没有版本的空节点
    total = (
        await session.execute(
            select(func.count(AssetVersion.id)).where(
                AssetVersion.asset_node_id == version.asset_node_id
            )
        )
    ).scalar_one()
    if total <= 1:
        raise HTTPException(status_code=400, detail="不允许删除资产的唯一版本")

    rep_service = AssetRepresentationService(session)
    reps = await rep_service.list_by_version(str(version.id))

    # 主视图保护
    for rep in reps:
        if (rep.extra_json or {}).get("is_main"):
            raise HTTPException(status_code=400, detail="不能删除主视图版本，请先切换主视图")

    file_paths: list[str] = []
    for rep in reps:
        if rep.file_path:
            file_paths.append(str(rep.file_path))
        await rep_service.delete(str(rep.id))

    await session.delete(version)
    await session.flush()

    if mode == "del_file":
        for path in file_paths:
            _delete_asset_file_if_exists(path)

    await session.commit()
    return {"success": True, "message": f"版本已删除（mode={mode}）"}


@router.delete("/{asset_id}", summary="删除资产")
async def delete_asset(
    asset_id: str,
    mode: str = Query("soft", description="soft / del_file / hard"),
    session = Depends(get_asset_session),
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    if mode not in {"soft", "del_file", "hard"}:
        raise HTTPException(status_code=400, detail="不支持的删除模式")
    node = await session.get(AssetNode, asset_id)
    if node is not None:
        require_owned_or_legacy(owner_user_id=node.owner_user_id, principal=principal)

    hub_deleted = await _soft_delete_asset_hub_node(session, asset_id, mode=mode)
    if hub_deleted:
        return {"success": True, "message": f"已{mode}删除"}

    raise HTTPException(status_code=404, detail="资产不存在")


@router.post("/{asset_id}/restore", summary="恢复软删除的资产")
async def restore_asset(
    asset_id: str,
    session = Depends(get_asset_session),
    principal: AuthenticatedPrincipal = Depends(get_authenticated_principal),
):
    node = await session.get(AssetNode, asset_id) if hasattr(session, "get") else None
    _require_asset_write_access(node, principal)
    hub_restored = await _restore_asset_hub_node(session, asset_id)
    if hub_restored:
        return {"success": True, "message": "已恢复"}

    raise HTTPException(status_code=404, detail="资产不存在或未处于软删除状态")
