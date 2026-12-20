"""
YLCraft — 视频下载解析 API

POST /api/v1/download/parse — 解析视频链接，返回元数据 + 多清晰度下载链接
POST /api/v1/download/download — 通过 yt-dlp 真正下载视频文件
POST /api/v1/download/tasks — 创建后台下载任务
GET  /api/v1/download/tasks/{task_id} — 查询后台任务状态
"""

from __future__ import annotations

import asyncio
import json
import mimetypes
import os
import re
import logging
import shutil
import subprocess
import uuid
import time
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

import sys
sys.path.insert(0, str(Path(__file__).parent.parent.parent / "vendor"))

import yt_dlp
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field
from starlette.responses import JSONResponse, StreamingResponse, Response

from app.services.breaker.service import parse_video_url
from app.services.video.parser import (
    get_cookie_manager,
    _detect_platform,
    _extract_url_from_text,
)
from app.core.config import ensure_download_path, get_ffmpeg_path
from app.core.user_auth import (
    AuthenticatedPrincipal,
    get_authenticated_principal_optional,
)
from app.services.download import parse_with_manager, download_with_manager, get_supported_platforms

router = APIRouter()
logger = logging.getLogger("ylcraft.download")


def _parse_resolution(resolution: str) -> tuple[int, int]:
    """从分辨率字符串解析 width x height，支持 '1920x1080' 和 '1080p' 格式"""
    if not resolution:
        return 0, 0
    res = resolution.strip()
    if "x" in res:
        parts = res.split("x")
        if len(parts) == 2:
            try:
                return int(parts[0]), int(parts[1])
            except ValueError as exc:
                logger.debug("[download] 分辨率 %r 解析失败（返回 0x0）：%s", res, exc)
    elif res.endswith("p"):
        try:
            h = int(res[:-1])
            w = int(h * 16 / 9)
            return w, h
        except ValueError as exc:
            logger.debug("[download] 分辨率 %r 解析失败（返回 0x0）：%s", res, exc)
    return 0, 0


def _probe_video_file(filepath: str) -> dict:
    """Read width/height/duration from a downloaded local media file."""
    if not filepath or not os.path.exists(filepath):
        return {}

    ffmpeg_path = get_ffmpeg_path()
    ffprobe = "ffprobe"
    if ffmpeg_path:
        ffmpeg_path = Path(ffmpeg_path)
        candidate = ffmpeg_path.with_name("ffprobe.exe" if ffmpeg_path.suffix.lower() == ".exe" else "ffprobe")
        ffprobe = str(candidate if candidate.exists() else candidate)

    cmd = [
        ffprobe,
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height,duration",
        "-show_entries", "format=duration,size",
        "-of", "json",
        filepath,
    ]
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="ignore", timeout=30)
        if result.returncode != 0:
            logger.warning(f"[_probe_video_file] ffprobe failed: {result.stderr[:200]}")
            return {}
        data = json.loads(result.stdout or "{}")
        stream = (data.get("streams") or [{}])[0]
        fmt = data.get("format") or {}
        return {
            "width": int(stream.get("width") or 0),
            "height": int(stream.get("height") or 0),
            "duration": int(float(stream.get("duration") or fmt.get("duration") or 0)),
            "file_size": int(fmt.get("size") or 0),
        }
    except Exception as e:
        logger.warning(f"[_probe_video_file] failed: {e}")
        return {}


def _format_resolution_value(width: int, height: int) -> str:
    return f"{width}x{height}" if width and height else ""


def _dimensions_from_video_info(video_info, quality: str | None = None) -> tuple[int, int]:
    if not video_info:
        return 0, 0
    raw = getattr(video_info, "raw", {}) or {}
    width = int(raw.get("width") or 0)
    height = int(raw.get("height") or 0)
    if width and height:
        return width, height

    target_quality = None
    qualities = getattr(video_info, "qualities", None) or []
    if qualities and quality:
        target_quality = next((q for q in qualities if q.quality == quality), None)
    if not target_quality and qualities:
        target_quality = qualities[0]
    if target_quality and getattr(target_quality, "resolution", ""):
        return _parse_resolution(target_quality.resolution)
    return 0, 0


async def _find_asset_hub_node_id(session, source_urls: list[str]) -> str:
    urls = [url for url in source_urls if url]
    if not urls:
        return ""
    from sqlalchemy import bindparam, text

    statement = text(
        """
        SELECT id
        FROM asset_nodes
        WHERE metadata_json ->> 'source_url' IN :source_urls
        ORDER BY updated_at DESC
        LIMIT 1
        """
    ).bindparams(bindparam("source_urls", expanding=True))
    result = await session.execute(statement, {"source_urls": urls})
    return str(result.scalar_one_or_none() or "")


def _owner_of(principal: "AuthenticatedPrincipal | None") -> str | None:
    """从认证主体取用户 id（未登录返回 None）。

    ⚠️ **素材必须带 owner，否则素材库看不见**（2026-09-29）

    下载/解析创建的素材节点原来不写 `owner_user_id`，
    而素材库列表按 owner 过滤：

        能看到的旧素材   owner=2741e5fb...（root）
        新下载的素材     owner=**None**  → 列表里查不到

    用户反馈"x 下载的视频为什么在素材库没记录"就是这个。

    未登录（本地单机模式）时返回 None —— 不报错；但 D2 后列表按严格归属
    过滤，未登录创建的素材不会有归属、登录后看不到（前端已强制登录）。
    """
    user = getattr(principal, "user", None)
    return getattr(user, "id", None) or None


async def _create_parsed_asset_hub_node(
    session,
    *,
    source_url: str,
    title: str,
    platform: str,
    asset_type: str = "video",
    author: str = "",
    cover_url: str = "",
    duration: int = 0,
    width: int = 0,
    height: int = 0,
    metadata: dict | None = None,
    owner_user_id: str | None = None,
) -> str:
    """建"已解析"素材节点。

    ⚠️ **必须传 `owner_user_id`**（2026-09-29 修）

    原来不传（默认 None），而素材库列表按 owner 过滤 ——
    用户**看不到自己下载的素材**（反馈"x 下载的视频为什么在素材库没记录"）。
    实测：能看到的旧节点 `owner=2741e5fb...`（root），
    新下载的 `owner=None`。
    """
    existing_id = await _find_asset_hub_node_id(session, [source_url])
    if existing_id:
        # 已存在也要补 owner（历史节点可能是无主的）
        if owner_user_id:
            node = await session.get(AssetNode, existing_id)
            if node is not None and not getattr(node, "owner_user_id", None):
                await AssetNodeService(session).update(
                    node_id=existing_id, owner_user_id=owner_user_id,
                )
        return existing_id

    from app.db.models.asset_hub import AssetNode, AssetType
    from app.services.asset_hub.node_service import AssetNodeService

    node = await AssetNodeService(session).create(
        name=title or "未命名素材",
        asset_type=AssetType(asset_type),
        owner_user_id=owner_user_id,
        thumbnail_url=cover_url or None,
        metadata={
            "source": "download_parse",
            "source_type": "parse",
            "source_url": source_url,
            "platform": platform,
            "author": author,
            "cover_url": cover_url,
            "duration": duration,
            "width": width,
            "height": height,
            "status": "PARSED",
            **(metadata or {}),
        },
        tags=[platform or "download", "parsed"],
    )
    return str(node.id)


async def _save_downloaded_asset_hub_file(
    session,
    *,
    existing_node_id: str = "",
    file_path: str,
    title: str,
    asset_type: str,
    source_url: str,
    thumbnail_url: str = "",
    metadata: dict | None = None,
    lineage: dict | None = None,
    tags: list[str] | None = None,
    mime_type: str = "",
    owner_user_id: str | None = None,
) -> str:
    from app.db.models.asset_hub import AssetNode, AssetType
    from app.services.asset_hub import AssetHubFacade
    from app.services.asset_hub.node_service import AssetNodeService
    from app.services.asset_hub.representation_service import AssetRepresentationService
    from app.services.asset_hub.version_service import AssetVersionService

    path = Path(file_path)
    node_id = existing_node_id
    if node_id:
        node = await session.get(AssetNode, node_id)
        if not node:
            node_id = ""
    if not node_id:
        node_id = await _find_asset_hub_node_id(session, [source_url])

    meta = dict(metadata or {})
    if node_id:
        # 无主的历史节点要补 owner（否则素材库里看不见）
        if owner_user_id:
            existing = await session.get(AssetNode, node_id)
            if existing is not None and not getattr(existing, "owner_user_id", None):
                await AssetNodeService(session).update(
                    node_id=node_id, owner_user_id=owner_user_id,
                )
        await AssetNodeService(session).update(
            node_id=node_id,
            name=title or path.stem,
            thumbnail_url=thumbnail_url or None,
            metadata={
                **meta,
                "source_url": source_url,
                "status": "READY",
            },
        )
        version = await AssetVersionService(session).create(
            asset_node_id=node_id,
            model_used=str(meta.get("model") or ""),
            params=meta,
            lineage=lineage or {},
        )
        rep = await AssetRepresentationService(session).create(
            asset_version_id=str(version.id),
            file_path=str(path),
            mime_type=mime_type or mimetypes.guess_type(path.name)[0] or "application/octet-stream",
            file_size=path.stat().st_size if path.exists() else 0,
            width=int(meta.get("width") or 0) or None,
            height=int(meta.get("height") or 0) or None,
            duration=float(meta.get("duration") or 0) or None,
            format=path.suffix.lstrip(".").lower() or None,
            extra={
                "source": "download",
                "source_url": source_url,
                "thumbnail_url": thumbnail_url,
            },
        )
        return node_id

    result = await AssetHubFacade(session).create_imported_file(
        file_path=str(path),
        title=title or path.stem,
        asset_type=AssetType(asset_type),
        source="download",
        source_url=source_url,
        thumbnail_url=thumbnail_url,
        metadata=meta,
        lineage=lineage,
        tags=tags,
    )
    return result.node_id


async def _download_bilibili_sidecars(
    *,
    filepath: str,
    source_url: str,
    video_info=None,
    progress_callback=None,
) -> dict:
    if not filepath or not os.path.exists(filepath):
        return {}

    raw = getattr(video_info, "raw", {}) or {}
    bvid = raw.get("bvid") or ""
    aid = int(raw.get("aid") or 0)
    cid = int(raw.get("cid") or 0)

    if not bvid:
        match = re.search(r"(BV\w+)", source_url or "")
        bvid = match.group(1) if match else ""

    try:
        from app.services.download.bilibili_resources import download_bilibili_sidecar_files
        from app.services.download.platforms.bilibili import BilibiliDownloader
        from app.services.platforms.bilibili.client import BilibiliClient
        from app.services.platforms.types import ClientConfig

        downloader = BilibiliDownloader()
        client, _has_cookie = await downloader._get_client()
        if client is None:
            client = BilibiliClient(ClientConfig(platform="bilibili", cookie=""))

        if (not aid or not cid) and bvid:
            detail = await client.get_detail(bvid)
            detail_raw = getattr(detail, "raw_data", {}) or {}
            aid = aid or int(detail_raw.get("aid") or 0)
            pages = detail_raw.get("pages") or []
            cid = cid or int((pages[0].get("cid") if pages else detail_raw.get("cid")) or 0)

        if not aid and not cid:
            return {}

        path = Path(filepath)
        return await download_bilibili_sidecar_files(
            client=client,
            target_dir=path.parent,
            base_name=path.stem,
            aid=aid,
            cid=cid,
            progress_callback=progress_callback,
        )
    except Exception as e:
        logger.warning(f"[download] B站字幕/弹幕下载失败（非阻塞）: {e}")
        return {}

# 浏览器 UA
_BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


class VideoQuality(BaseModel):
    quality: str
    resolution: str
    filesize: str
    url: str


class ParseResponse(BaseModel):
    success: bool
    asset_id: str = ""   # 素材ID（解析时创建）
    title: str = ""
    author: str = ""
    platform: str = ""
    cover_url: str = ""
    duration: int = 0
    duration_str: str = ""
    width: int = 0
    height: int = 0
    resolution: str = ""
    video_url: str = ""
    qualities: list[VideoQuality] = []
    audio_url: str = ""
    page_url: str = ""   # 原始分享页 URL（yt-dlp 下载用）
    error: str = ""

    # 图文图集（2026-09-27 新增）
    #
    # 此前没有这两个字段，导致**图集的图片列表在响应里被丢掉**：
    # 抖音图文笔记解析出 9 张原图，前端却只拿到一张封面。
    # 现在一并返回，前端可据此渲染图集并提供逐张下载。
    content_type: str = "video"   # "video" | "image"
    images: list[str] = []        # 图集的图片地址（已优先取原图）
    image_count: int = 0          # 图片数量（方便前端判断是否图集）


class ParseRequest(BaseModel):
    url: str = Field(..., description="视频链接")


def _format_duration(seconds: int) -> str:
    h = seconds // 3600
    m = (seconds % 3600) // 60
    s = seconds % 60
    if h > 0:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m}:{s:02d}"


async def _get_qualities(url: str, title: str, platform: str) -> list[VideoQuality]:
    """用 yt-dlp 获取多清晰度信息"""

    def _fetch() -> list[VideoQuality]:
        cookie_jar = get_cookie_manager().get_cookiejar_for_url(url)
        headers = {"User-Agent": _BROWSER_UA}
        if platform == "bilibili":
            headers["Referer"] = "https://www.bilibili.com/"
        ydl_opts = {
            "quiet": True,
            "no_warnings": True,
            "skip_download": True,
            "nocheckcertificate": True,
            "noplaylist": True,
            "format": "bestvideo+bestaudio/best",
            "http_headers": headers,
            # ⚠️ 枚举清晰度也要重试 —— 抖音/YouTube 的元数据接口会间歇抖动，
            # 不重试会让"这个视频没有清晰度"变成假象（实测踩过）。
            "extractor_retries": 3,
            "retries": 5,
        }
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            if cookie_jar:
                ydl.cookiejar = cookie_jar
            info = ydl.extract_info(url, download=False)
            if not info:
                return []
            formats = info.get("formats") or []
            duration = info.get("duration", 0)
            qualities = []
            seen_resolutions = set()
            for f in formats:
                vcodec = f.get("vcodec") or ""
                if vcodec == "none" or not f.get("url"):
                    continue
                height = f.get("height") or 0
                resolution = f.get("resolution") or (f"{height}p" if height else "")
                ext = f.get("ext") or "mp4"
                tbr = f.get("tbr") or 0
                filesize = f.get("filesize") or 0

                if height > 0:
                    if height in seen_resolutions:
                        continue
                    seen_resolutions.add(height)

                if height >= 2160:
                    quality = "4K"
                elif height >= 1440:
                    quality = "2K"
                elif height >= 1080:
                    quality = "1080P"
                elif height >= 720:
                    quality = "720P"
                elif height >= 480:
                    quality = "480P"
                elif height >= 360:
                    quality = "360P"
                elif height > 0:
                    quality = f"{height}P"
                else:
                    quality = ext

                from app.services.download.base import BaseDownloader
                size_str = BaseDownloader.calculate_filesize(
                    filesize_bytes=filesize,
                    bitrate_bps=tbr * 1000 if tbr else None,  # convert kbps to bps
                    duration_seconds=duration,
                )

                qualities.append(VideoQuality(
                    quality=quality,
                    resolution=resolution or ext,
                    filesize=size_str,
                    url=f.get("url") or "",
                ))

            quality_order = {"4K": 6, "2K": 5, "1080P": 4, "720P": 3, "480P": 2, "360P": 1}
            qualities.sort(key=lambda q: (quality_order.get(q.quality, 0), q.resolution), reverse=True)
            return qualities

    try:
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(None, _fetch)
    except Exception:
        return []


@router.post("/parse", response_model=ParseResponse, summary="解析视频链接")
async def parse_download_url(
    req: ParseRequest,
    # ⚠️ **要拿当前用户**（2026-09-29）
    #
    # 下载/解析创建的素材节点原来**不写 `owner_user_id`**（默认 None），
    # 而素材库页面按 owner 过滤 —— 于是用户**看不到自己下载的素材**
    # （用户反馈"x 下载的视频为什么在素材库没记录"）。
    #
    # 用 optional 版：未登录（本地单机模式）时不报错，只是不设 owner。
    principal: AuthenticatedPrincipal | None = Depends(
        get_authenticated_principal_optional
    ),
):
    """解析视频链接，返回元数据 + 多清晰度列表。

    入参可以是**纯链接**，也可以是**平台分享文本**——
    真实用户常用后者（"7.43 复制打开抖音，看看…https://v.douyin.com/xxx/"）。
    见 `_extract_url_from_text`。
    """
    # 从分享文本里提取链接（纯链接会原样返回）
    url = _extract_url_from_text(req.url)
    if url != req.url.strip():
        logger.info("[parse] 从分享文本提取到链接: %s", url[:120])
    parsed_asset_id = ""

    # 0. 检测微信公众号文章链接
    if "mp.weixin.qq.com" in url:
        try:
            from app.services.wechat_mp import get_wechat_mp_service
            from app.services.wechat_mp.parser import WechatMPParser
            import httpx

            parser = WechatMPParser()
            async with httpx.AsyncClient(verify=False, follow_redirects=True, timeout=15.0) as client:
                resp = await client.get(url, headers={
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36"
                })
                html = resp.text

            parsed = parser.parse(html, url)
            # 缓存 parsed 供随后的 download 复用（跳过二次抓取+解析）
            try:
                get_wechat_mp_service().cache_parsed(url, parsed, html)
            except Exception as cache_e:
                logger.debug(f"[parse/wechat_mp] 缓存 parsed 失败（忽略）: {cache_e}")
            title = parsed.get("title", "微信公众号文章")
            author = parsed.get("author", "")
            cover = parsed.get("cover", "")
            images = parsed.get("images", [])
            digest = parsed.get("content_text", "")[:200]

            # 创建素材记录
            try:
                from app.db.database import get_async_session
                async with get_async_session() as db_session:
                    parsed_asset_id = await _create_parsed_asset_hub_node(
                        db_session,
                        source_url=url,
                        title=title,
                        platform="wechat_mp",
                        asset_type="text",
                        author=author,
                        cover_url=cover,
                        metadata={
                            "source": "wechat_mp_parse",
                            "asset_type": "ARTICLE",
                            "digest": digest,
                            "image_count": len(images),
                        },
                        owner_user_id=_owner_of(principal),
                    )
            except Exception as asset_e:
                logger.warning(f"[parse/wechat_mp] asset tracking failed: {asset_e}")

            return ParseResponse(
                success=True,
                asset_id=parsed_asset_id,
                title=title,
                author=author,
                platform="wechat_mp",
                cover_url=cover,
                duration=0,
                duration_str="",
                width=0,
                height=0,
                resolution="",
                qualities=[],
                page_url=url,
                error="",
            )
        except Exception as e:
            logger.error(f"[parse/wechat_mp] 解析失败: {e}")
            raise HTTPException(status_code=400, detail=f"公众号文章解析失败: {str(e)}")

    # 1. 先尝试使用平台专用下载器
    try:
        from app.services.download import parse_with_manager
        info_new = await parse_with_manager(url)
        if info_new:
            logger.info(f"[parse] 使用平台专用下载器解析成功: {url[:60]}")
            
            # 转换为 ParseResponse 格式
            qualities = [
                VideoQuality(
                    quality=q.quality,
                    resolution=q.resolution,
                    filesize=q.filesize,
                    url=q.url,
                )
                for q in info_new.qualities
            ]
            width, height = _dimensions_from_video_info(info_new)
            
            # 解析时创建素材记录
            page_url = info_new.page_url or url
            try:
                from app.db.database import get_async_session
                
                async with get_async_session() as db_session:
                    parsed_asset_id = await _create_parsed_asset_hub_node(
                        db_session,
                        source_url=url,
                        title=info_new.title,
                        platform=info_new.platform,
                        author=info_new.author,
                        cover_url=info_new.cover_url,
                        duration=info_new.duration,
                        width=width,
                        height=height,
                        metadata={"parse_method": "platform_manager", "page_url": page_url},
                        owner_user_id=_owner_of(principal),
                    )
                    logger.info(f"[parse] asset tracked (platform) | id={parsed_asset_id}")
            except Exception as asset_e:
                logger.warning(f"[parse] asset tracking failed (platform): {asset_e}")
            
            return ParseResponse(
                success=True,
                asset_id=parsed_asset_id,
                title=info_new.title,
                author=info_new.author,
                platform=info_new.platform,
                cover_url=info_new.cover_url,
                duration=info_new.duration,
                duration_str=_format_duration(info_new.duration),
                width=width,
                height=height,
                resolution=_format_resolution_value(width, height),
                qualities=qualities,
                page_url=page_url,
            )
    except Exception as e:
        logger.warning(f"[parse] 平台专用下载器失败，降级到 yt-dlp: {e}")
    
    # 2. 降级到 yt-dlp
    try:
        info = await parse_video_url(url)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"解析失败: {str(e)}")

    logger.info(f"[parse] parse_video_url returned | title={info.get('title','**EMPTY**')} | video_url={info.get('video_url','**EMPTY**')[:60]} | parse_method={info.get('parse_method','?')}")

    title = info.get("title", "未知标题")
    author_name = info.get("author", {})
    if isinstance(author_name, dict):
        author_name = author_name.get("name", "未知作者")
    else:
        author_name = str(author_name)

    platform = info.get("platform", "unknown")
    cover_url = info.get("cover_url", "")
    video_url = info.get("video_url", "")
    duration = info.get("duration", 0) or 0
    duration_str = _format_duration(duration)

    # 图文图集：把图片列表带出来（2026-09-27）
    #
    # 此前响应模型没有 images 字段，抖音图文解析出的 9 张原图
    # 到前端只剩一张封面。这里取出来一并返回。
    parse_images = [u for u in (info.get("images") or []) if u]
    content_type = "image" if parse_images else "video"

    # 检查解析是否真的成功！
    is_valid = bool(video_url) or bool(parse_images)
    if not is_valid:
        logger.warning(f"[parse] 解析结果无效（无 video_url 和 images），返回失败: url={url[:80]}")
        
        # 智能错误提示
        #
        # 原则：**按平台给出可操作的原因**。
        # 原来只有一句通用的"未找到视频或图片数据"，用户完全不知道
        # 是链接错了、还是平台不支持、还是缺 token（实测用户会困惑）。
        error_msg = "未找到视频或图片数据，请检查链接是否正确，或尝试使用其他平台的链接"
        url_lower = url.lower()

        if "twitter.com" in url_lower or "x.com" in url_lower:
            error_msg = "未能解析 Twitter/X 内容，可能需要登录或内容不公开"
        elif "telegram.org" in url_lower or "t.me" in url_lower:
            error_msg = "未能解析 Telegram 内容，可能需要登录或内容不公开"
        elif "xiaohongshu.com" in url_lower or "xhslink.com" in url_lower:
            # 小红书最常见的失败原因是**缺 xsec_token**
            if "xsec_token=" not in url_lower:
                error_msg = (
                    "小红书链接缺少 xsec_token，无法打开笔记。"
                    "请在 YLCraft「采集与下载」页搜索小红书，"
                    "然后从结果里点开笔记、复制完整链接（含 xsec_token）再解析。"
                )
            else:
                error_msg = (
                    "未能解析小红书笔记。可能是笔记已删除/私密，"
                    "或登录态失效——可在「账号中心」检查小红书连接状态。"
                )
        elif "douyin.com" in url_lower:
            error_msg = (
                "未能解析抖音作品。可能是作品已删除、仅作者可见，"
                "或登录态失效——可在「账号中心」检查抖音连接状态。"
            )
        elif "bilibili.com" in url_lower or "b23.tv" in url_lower:
            error_msg = "未能解析 B 站内容，可能是视频已失效或仅限登录用户观看"

        return ParseResponse(
            success=False,
            title=title,
            author=author_name,
            platform=platform,
            error=error_msg
        )

    qualities: list[VideoQuality] = []
    # 图文笔记没有视频可枚举清晰度——跳过 yt-dlp，
    # 也**不要**把页面 URL 塞进 video_url（那会让前端误判成视频）。
    if url and not parse_images:
        qualities = await _get_qualities(url, title, platform)
        if not qualities:
            video_url = video_url or url

    # 解析完成后，在素材中枢创建一条 parsed 状态记录
    from app.db.database import get_async_session

    # 从 info 中提取 width/height
    width = 0
    height = 0
    if info and isinstance(info, dict):
        width = int(info.get("width") or 0)
        height = int(info.get("height") or 0)

    # 解析时下载封面到本地
    thumbnail_local_path = ""
    if cover_url and cover_url.startswith("http"):
        try:
            loop = asyncio.get_running_loop()
            cover_base_path = ""
            if platform == "bilibili":
                bili_dir = ensure_download_path("bilibili")
                cover_base_path = str(bili_dir / "placeholder.mp4")
            thumbnail_local_path = await loop.run_in_executor(
                None, _download_cover_image, cover_url, cover_base_path, title
            )
            if thumbnail_local_path:
                logger.info(f"[parse] 封面已保存: {thumbnail_local_path}")
        except Exception as cover_err:
            logger.warning(f"[parse] 封面下载失败（非阻塞）: {cover_err}")

    try:
        async with get_async_session() as db_session:
            parsed_asset_id = await _create_parsed_asset_hub_node(
                db_session,
                source_url=url,
                title=title,
                platform=platform,
                author=author_name,
                cover_url=thumbnail_local_path or cover_url,
                duration=duration,
                metadata=info,
                width=width,
                height=height,
                owner_user_id=_owner_of(principal),
            )
            logger.info(f"[parse] asset tracked | id={parsed_asset_id} | platform={platform}")
    except Exception as e:
        logger.warning(f"[parse] asset tracking failed (non-blocking): {e}")
        parsed_asset_id = ""

    # page_url：原始分享页 URL，用于 yt-dlp 下载（不是 CDN 直链）
    page_url = info.get("original_url", "") or url

    return ParseResponse(
        success=True,
        asset_id=parsed_asset_id,
        title=title,
        author=author_name,
        platform=platform,
        cover_url=cover_url,
        duration=duration,
        duration_str=duration_str,
        width=width,
        height=height,
        resolution=_format_resolution_value(width, height),
        video_url=video_url,
        qualities=qualities,
        page_url=page_url,
        content_type=content_type,
        images=parse_images,
        image_count=len(parse_images),
    )


# =============================================================================
# 真正下载
# =============================================================================

class DownloadRequest(BaseModel):
    url: str = Field(..., description="视频链接")
    quality: str | None = Field(None, description="清晰度：1080P/720P/480P/360P，默认最佳")
    title: str | None = Field(None, description="文件名（不含扩展名）")
    page_url: str | None = Field(None, description="原始分享页URL（用于yt-dlp格式枚举）")
    is_audio: bool = Field(False, description="是否仅下载音频（mp3/m4a）")
    asset_id: str | None = Field(None, description="素材ID（解析时创建，用于关联素材记录）")


def _sanitize_filename(name: str) -> str:
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip()[:200]




def _get_cookie_file_for_ytdlp(url: str) -> Optional[str]:
    """获取适用于 yt-dlp 的 cookie 文件路径（Netscape 格式）
    
    使用 CookieManager 的公共方法，会自动从 DB 重建文件（如不存在）。
    """
    try:
        mgr = get_cookie_manager()
        platform = _detect_platform(url)
        if not platform:
            return None
        return mgr.get_cookie_file(platform)
    except Exception as e:
        logger.warning(f'[_cookie] 获取 cookie 文件失败: {e}')
    return None

# =============================================================================
# yt-dlp 辅助：cookie 临时副本 + 进度取值
# =============================================================================

# 本次进程内创建的 cookie 临时副本（下载完清理）
_TEMP_COOKIES: list[str] = []


def _cleanup_temp_cookies() -> None:
    """清理 cookie 临时副本。

    ⚠️ 必须清 —— 里面是**登录凭证**（与 `CookieManager` 的共享文件
    同内容）。留在临时目录里既占空间，也是凭证泄露面。
    """
    while _TEMP_COOKIES:
        p = _TEMP_COOKIES.pop()
        try:
            if os.path.exists(p):
                os.remove(p)
        except Exception as exc:
            logger.debug("[download] 清理 cookie 副本失败 %s: %s", p, exc)


def _finalize_download(partial_path: str, savedir: Path) -> str:
    """把下好的文件从 `.partial/` 移到正式下载目录。

    ## 为什么需要这一步

    下载是在 `<下载目录>/.partial/` 里做的（半成品不混进成品区）。
    下完后要**移出来**，否则用户在下载目录里看不到文件。

    ## ⚠️ 同名的处理

    目标已存在同名文件时**加序号**（`xxx (1).mp4`），
    不覆盖 —— 覆盖会让用户丢掉已有的文件。

    ## 移动失败时

    跨盘移动可能失败（`shutil.move` 会先复制再删）——
    失败就**退回原地返回**（至少文件是好的，路径不理想但不丢数据）。
    """
    import shutil

    src = Path(partial_path)
    if not src.exists():
        return partial_path

    dst = savedir / src.name
    if dst.exists():
        stem, suffix = src.stem, src.suffix
        for i in range(1, 100):
            cand = savedir / f"{stem} ({i}){suffix}"
            if not cand.exists():
                dst = cand
                break

    try:
        shutil.move(str(src), str(dst))
        logger.info("[download] 成品已移出 .partial：%s", dst.name)
        return str(dst)
    except Exception as exc:
        logger.warning(
            "[download] 移出 .partial 失败（%s），文件留在原地：%s",
            exc, partial_path,
        )
        return partial_path


def _download_file_key(url: str) -> str:
    """由 URL 算出**跨进程稳定**的文件标识（断点续传的基础）。

    ## ⚠️ 为什么不能用 `hash(url)`

    原来这里写的是 `hash(effective_url) & 0xFFFFFFFF`，实测**是真 bug**：

        $ python -c "print(hash(url))"    # 第 1 次
        1561049425
        $ python -c "print(hash(url))"    # 第 2 次（同一个 URL！）
        900355450

    Python 对 `str` 的 `hash()` 带**随机盐**（`PYTHONHASHSEED`），
    **每个进程都不同**。后果：

      1. **断点续传失效** —— 重启后文件名变了，yt-dlp 找不到 `.part`
         文件，只能从头下载（这正是"断点续传"要解决的问题本身）
      2. **垃圾文件堆积** —— 同一 URL 下多次会在下载目录里留下
         一堆不同 hash 的半截文件

    改用 **md5**（确定性哈希）：同 URL 永远同一个值。
    """
    import hashlib

    return hashlib.md5((url or "").encode("utf-8")).hexdigest()[:16]


def partial_dir(savedir: Path) -> Path:
    """未完成下载的存放目录（`<下载目录>/.partial/`）。

    ## 为什么单独一个子目录

      · `.part` 文件是**半成品**，混在成品里会让用户困惑
        （"这个视频怎么打不开"）
      · 放子目录便于**统一清理**（删目录即可，不会误删成品）
      · 加 `.` 前缀，在文件管理器和 `ls` 里默认不显眼

    ⚠️ 文件名里仍带**稳定 hash**，所以同 URL 重下能找到自己的 `.part`。
    """
    d = savedir / ".partial"
    d.mkdir(parents=True, exist_ok=True)
    return d


# =============================================================================
# 断点续传：任务落盘（跨进程）
# =============================================================================
#
# ## 为什么需要落盘
#
# `_download_tasks` 是**内存字典**，进程重启就没了 ——
# 而断点续传**必须跨进程**（"关了程序明天接着下"）。
#
# 所以把"未完成的下载"写进一个 JSON 文件：
#   · 下载开始时登记（url / outtmpl / 目标目录）
#   · 下载成功/失败后移除
#   · 启动时可查"有哪些没下完"
#
# ⚠️ 用 JSON 文件而不是数据库表：这是**临时状态**，
# 且下载是 IO 密集的本地操作，不值得为它加表 + 迁移。

_RESUME_FILE = "resume_state.json"


def _resume_state_path() -> Path:
    """断点续传状态文件的位置（与下载目录同级，避免被当成品）。"""
    try:
        savedir = ensure_download_path("")
    except Exception:
        savedir = Path(__file__).resolve().parents[2] / "downloads"
    savedir.mkdir(parents=True, exist_ok=True)
    return savedir / _RESUME_FILE


def _load_resume_state() -> dict:
    """读取未完成下载记录（坏文件不影响下载功能）。"""
    p = _resume_state_path()
    if not p.exists():
        return {}
    try:
        with open(p, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception as exc:
        logger.warning("[resume] 状态文件损坏，忽略：%s", exc)
        return {}


def _save_resume_state(state: dict) -> None:
    """写回状态（best-effort，失败不影响下载本身）。"""
    p = _resume_state_path()
    try:
        tmp = p.with_suffix(".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False, indent=2)
        os.replace(tmp, p)      # 原子替换，避免写一半崩了留下坏文件
    except Exception as exc:
        logger.warning("[resume] 状态写回失败：%s", exc)


def _register_resumable(
    task_id: str, url: str, page_url: str, quality: str | None,
    is_audio: bool, title: str | None, savedir: Path, outtmpl: str,
) -> None:
    """登记一个"可能未完成"的下载（下载开始前调用）。"""
    state = _load_resume_state()
    state[task_id] = {
        "task_id": task_id,
        "url": url,
        "page_url": page_url,
        "quality": quality or "",
        "is_audio": bool(is_audio),
        "title": title or "",
        "savedir": str(savedir),
        "outtmpl": outtmpl,
        "created_at": time.time(),
        "updated_at": time.time(),
    }
    _save_resume_state(state)


def _unregister_resumable(task_id: str) -> None:
    """下载完成（或确定失败）后移除记录。"""
    state = _load_resume_state()
    if task_id in state:
        del state[task_id]
        _save_resume_state(state)


def _partial_files_for(outtmpl: str) -> list[Path]:
    """这个下载任务已落盘的半成品文件。

    ⚠️ yt-dlp 分片下载会有多个 `.part`（视频/音频分开），
    所以按同一前缀收集全部。计算进度和删除文件共用这套规则，避免漂移。
    """
    if not outtmpl:
        return []
    base = Path(outtmpl).parent
    prefix = Path(outtmpl).name.split("%(title)s")[0]
    try:
        return [
            f for f in base.glob(f"{prefix}*")
            if f.is_file() and (f.suffix in (".part", ".ytdl") or ".part" in f.name)
        ]
    except Exception:
        return []


def _partial_size_for(outtmpl: str) -> int:
    """半成品字节数（用于显示"下到哪了"）。"""
    total = 0
    for f in _partial_files_for(outtmpl):
        try:
            total += f.stat().st_size
        except OSError as exc:
            # 文件可能已被清理或无权限；只影响进度显示，不该中断统计。
            logger.debug("[download] 读取半成品大小失败 %s：%s", f, exc)
    return total


@router.get("/resumable", summary="列出未完成的下载（可续传）")
async def list_resumable():
    """列出**未完成**的下载任务。

    ## 怎么判定"未完成"

    登记在 `resume_state.json` 里，**且**临时目录里还有对应的
    半成品文件（`.part`）。两者缺一不可：
      · 只有记录没文件 → 文件被清理了，续传不了 → 顺手清掉记录
      · 只有文件没记录 → 孤儿文件（进程被杀时未登记）→ 报告但不可续传

    ## 返回什么

    ```json
    {"success": true, "data": [{"task_id":…, "url":…, "bytes_done":…,
                                 "savedir":…, "updated_at":…}]}
    ```

    ⚠️ **不谎报可用性**：`bytes_done == 0` 的会标 `can_resume=false`
    （没有已下载数据，续传等于重下）。
    """
    state = _load_resume_state()
    out: list[dict] = []
    stale: list[str] = []
    for task_id, rec in state.items():
        outtmpl = rec.get("outtmpl") or ""
        done = _partial_size_for(outtmpl) if outtmpl else 0
        if outtmpl and not done:
            # 记录还在但半成品没了（被清理）→ 记录也清掉
            stale.append(task_id)
            continue
        out.append({
            "task_id": task_id,
            "url": rec.get("url") or "",
            "page_url": rec.get("page_url") or "",
            "title": rec.get("title") or "",
            "quality": rec.get("quality") or "",
            "is_audio": bool(rec.get("is_audio")),
            "savedir": rec.get("savedir") or "",
            "bytes_done": done,
            "updated_at": rec.get("updated_at") or 0,
            # ⚠️ 没有已下载数据时，续传 == 重下，如实标注
            "can_resume": done > 0,
        })
    if stale:
        for t in stale:
            state.pop(t, None)
        _save_resume_state(state)

    out.sort(key=lambda x: -(x.get("updated_at") or 0))
    return {
        "success": True,
        "data": out,
        "message": (
            f"有 {len(out)} 个未完成的下载"
            if out else "没有未完成的下载"
        ),
    }


@router.delete("/resumable/{task_id}", summary="删除未完成的下载记录")
async def delete_resumable_download(task_id: str, delete_files: bool = False):
    """删掉一条续传记录。默认保留 `.part` 半成品；`delete_files=true` 才连文件一起删。

    与批量下载 `DELETE /download/batches/{id}` 的行为一致：
    删记录是默认动作，删文件是显式选择，避免误删已下了一半的数据。
    """
    state = _load_resume_state()
    rec = state.pop(task_id, None)
    if rec is None:
        raise HTTPException(status_code=404, detail="续传任务不存在")
    _save_resume_state(state)
    _download_tasks.pop(task_id, None)  # 内存视图里若还在，一并清掉

    removed_files: list[str] = []
    if delete_files:
        for f in _partial_files_for(rec.get("outtmpl") or ""):
            try:
                f.unlink()
                removed_files.append(str(f))
            except OSError as exc:
                logger.warning("[resume] 删除半成品失败 %s: %s", f, exc)

    return {
        "success": True,
        "task_id": task_id,
        "deleted_files": removed_files,
        "message": (
            f"已删除续传记录和 {len(removed_files)} 个半成品文件"
            if removed_files else "已删除续传记录（半成品文件保留）"
        ),
    }


@router.post("/resume/{task_id}", summary="续传未完成的下载")
async def resume_download(task_id: str, background: BackgroundTasks):
    """继续一个**未完成**的下载（断点续传）。

    ## 怎么做到"接着下"而不是"重下"

    两个前提（缺一不可）：

      1. **文件名跨进程稳定** —— 用 URL 的 md5 而非 `hash()`
         （后者带随机盐，重启就变，导致找不到 `.part`）
      2. **`.part` 文件还在** —— 存在 `<下载目录>/.partial/`

    满足后重新调 yt-dlp 即可：它**原生支持续传**
    （`continuedl=True` 是默认值），看到同名 `.part` 会发
    `Range: bytes=<已下载>-` 请求接着传。

    ## 返回

    立即返回（下载在后台跑），用 `GET /download/tasks/{task_id}`
    或 `GET /download/resumable` 看进度。

    ⚠️ 记录不存在或没有半成品数据时**如实报错**，
    不假装"已开始"（那会让用户白等）。
    """
    state = _load_resume_state()
    rec = state.get(task_id)
    if not rec:
        raise HTTPException(
            status_code=404,
            detail=(
                f"找不到任务 {task_id} 的续传记录。\n"
                "可能原因：该下载已完成（记录会清除）、"
                "或服务重启过且当时没登记。\n"
                "可用 `GET /download/resumable` 查看当前可续传的任务。"
            ),
        )

    done = _partial_size_for(rec.get("outtmpl") or "")
    if done <= 0:
        # ⚠️ 没有已下载数据 → 续传 == 重下，如实说明而不是假装"续传"
        raise HTTPException(
            status_code=409,
            detail=(
                f"任务 {task_id} 没有已下载的数据（`.part` 文件不存在或为空）。\n"
                "⚠️ 这种情况**续传等同于重新下载** —— 请直接重新发起下载。\n"
                "（如果文件已被清理，记录也会在下次查询时自动移除。）"
            ),
        )

    task = DownloadTask(
        task_id=task_id,
        url=rec.get("url") or "",
        quality=rec.get("quality") or None,
        title=rec.get("title") or None,
        page_url=rec.get("page_url") or None,
        is_audio=bool(rec.get("is_audio")),
    )
    _download_tasks[task_id] = task.__dict__
    background.add_task(_run_download_task, task)

    mb = done / 1024 / 1024
    return {
        "success": True,
        "task_id": task_id,
        "bytes_done": done,
        "message": (
            f"已从断点继续（已下载 {mb:.1f} MB，将接着传剩余部分）"
        ),
    }


def ytdlp_progress_percent(d: dict) -> float:
    """从 yt-dlp 的进度回调字典算百分比。

    ## ⚠️ 必须走**回退链**（2026-10-01 修）

    yt-dlp 的 `total_bytes` **可能为 None**（HLS/DASH 分片流常见 ——
    事先不知道总大小）。直接拿它算会得到 0%，任务进度条**一直不动**，
    用户以为卡死了。

    正确的回退链（来源：yt-dlp `YoutubeDL.py` 的 hook 文档）：

        total_bytes              ← 有就用
        total_bytes_estimate     ← 退而求其次
        fragment_index/fragment_count  ← 分片流：按分片数算
        （都没有 → 0.0，如实返回"未知"而不是假装 100%）

    Args:
        d: yt-dlp 传给 `progress_hooks` 的字典

    Returns:
        0.0 ~ 100.0；无法确定时返回 0.0
    """
    if not isinstance(d, dict):
        return 0.0

    downloaded = d.get("downloaded_bytes") or 0

    total = d.get("total_bytes")
    if not total:
        total = d.get("total_bytes_estimate")
    if total and total > 0:
        return max(0.0, min(100.0, downloaded / total * 100.0))

    # 分片流：按分片进度
    fi = d.get("fragment_index")
    fc = d.get("fragment_count")
    if fi and fc and fc > 0:
        return max(0.0, min(100.0, fi / fc * 100.0))

    # 未知 —— 如实返回 0（不假装 100%）
    return 0.0


def _make_progress_hook(task_id: str, lo: float = 15.0, hi: float = 85.0):
    """造一个 yt-dlp 的进度 hook，把**实时字节进度**写回任务表。

    ## 为什么需要（2026-10-01）

    原来任务进度是**阶段式**的（5% → 10% → 90% → 100%），
    中间那段真实下载期间进度条**完全不动** —— 下 4K 长视频时
    用户会以为卡死了。

    ## 映射

    yt-dlp 的 0~100% 映射到任务的 `lo~hi` 区间
    （默认 15~85，给"解析"和"写素材库"留出余量）。

    ## ⚠️ 线程安全

    hook 在 **yt-dlp 的工作线程**里被调用（我们跑在
    `run_in_executor`），而任务表是主线程的 dict。
    这里只做**赋值**（`dict` 单键赋值在 CPython 下是原子的），
    不做读-改-写复合操作，所以不需要锁。
    """
    def _hook(d: dict) -> None:
        try:
            status = d.get("status")
            if status == "finished":
                pct = hi
            else:
                pct = lo + (hi - lo) * (ytdlp_progress_percent(d) / 100.0)
            t = _download_tasks.get(task_id)
            if isinstance(t, dict):
                t["progress"] = round(pct, 1)
                speed = d.get("speed")
                if speed:
                    t["progress_message"] = (
                        f"下载中… {pct:.0f}%（{speed / 1024 / 1024:.1f} MB/s）"
                    )
                else:
                    t["progress_message"] = f"下载中… {pct:.0f}%"
        except Exception as exc:
            # 进度上报**绝不能**让下载失败 —— 但要留痕，否则进度条卡住时无从查起。
            logger.debug("[download] 进度上报失败（下载本身不受影响）：%s", exc)

    return _hook


def _ytdlp_download(url: str, quality_label: str | None, title: str | None, page_url: str | None = None, is_audio: bool = False, task_id: str = "") -> str:
    """用 yt-dlp 下载视频（兜底方案）

    关键点：使用 cookie 文件路径（Netscape 格式），不用内存 CookieJar。
    Twitter/X 等平台对内存 CookieJar 支持不好，必须用文件。
    """
    logger.info(f"[download] yt-dlp start | url={url[:80]} | quality={quality_label} | is_audio={is_audio}")

    effective_url = page_url if page_url else url
    platform = _detect_platform(effective_url) or ""
    savedir = ensure_download_path(platform if platform else "")
    savedir.mkdir(parents=True, exist_ok=True)

    # 获取 cookie 文件路径（Netscape 格式），不用 CookieJar
    cookie_file = _get_cookie_file_for_ytdlp(effective_url)
    if cookie_file:
        logger.info(f"[download] yt-dlp 使用 cookie 文件: {cookie_file}")
    else:
        logger.info(f"[download] yt-dlp 无 cookie 文件，匿名下载")

    if is_audio:
        format_str = "bestaudio/best"
    elif quality_label:
        ql = quality_label.lower()
        if "1080" in ql:
            format_str = "bestvideo[height<=1080]+bestaudio/best[height<=1080]"
        elif "720" in ql:
            format_str = "bestvideo[height<=720]+bestaudio/best[height<=720]"
        elif "480" in ql:
            format_str = "bestvideo[height<=480]+bestaudio/best[height<=480]"
        elif "360" in ql:
            format_str = "bestvideo[height<=360]+bestaudio/best[height<=360]"
        else:
            format_str = "bestvideo+bestaudio/best"
    else:
        format_str = "bestvideo+bestaudio/best"

    # ⚠️ **文件名必须跨进程稳定**，否则断点续传失效（2026-10-01 修）
    #
    # 原来是 `hash(effective_url) & 0xFFFFFFFF` —— Python 的 str hash
    # 带随机盐，**每个进程都不同**（实测同一 URL 两次跑出不同值）。
    # 后果：中断后重启，文件名变了，yt-dlp 找不到 `.part` → 从头下。
    #
    # 改用 md5（确定性）→ 同 URL 永远同一文件名 → yt-dlp 能接着传。
    #
    # ⚠️ 半成品放 `.partial/` 子目录：
    #   · 不混进成品（用户不会把半截文件当成品）
    #   · 便于统一清理
    file_key = _download_file_key(effective_url)
    workdir = partial_dir(savedir)
    outtmpl = str(workdir / f"dl_{file_key}_%(title)s.%(ext)s")

    # 登记"可能未完成"的下载（供 `/download/resumable` 查询与续传）
    if task_id:
        _register_resumable(
            task_id, url, effective_url, quality_label, is_audio,
            title, savedir, outtmpl,
        )

    # B站需要 Referer 头，否则 HTTP 412
    effective_headers = {"User-Agent": _BROWSER_UA}
    if platform == "bilibili":
        effective_headers["Referer"] = "https://www.bilibili.com/"

    ydl_opts = {
        "format": format_str,
        "outtmpl": outtmpl,
        "quiet": True,
        "no_warnings": True,
        "nocheckcertificate": True,
        "noplaylist": True,
        "restrict_filenames": True,
        "keepvideo": False,
        "http_headers": effective_headers,
        # =====================================================================
        # ⚠️ **重试参数必须显式设**（2026-10-01 修，实测确认是真 bug）
        #
        # yt-dlp 的这些默认值**库模式与 CLI 不一致**：
        #
        #     fragment_retries:  **库模式 0**，CLI 10
        #     retries:           库模式无默认，CLI 10
        #
        # 我们是**库调用**，所以原来**分片下载（HLS/DASH）是零重试** ——
        # 任何一个分片抖动就整个失败。抖音/YouTube 这类分片流受影响最大。
        #
        # 来源：yt-dlp `options.py` 的 `default=10` 是 CLI 层；
        # `downloader/fragment.py` 的 docstring 明写
        # "Default is 0 for API, but 10 for CLI"。
        # =====================================================================
        "retries": 10,
        "fragment_retries": 10,
        "file_access_retries": 3,
        "extractor_retries": 3,
        # ⚠️ `throttledratelimit` **不是限速**，而是"连接活着但卡死"的
        # **重新提取触发器**（`downloader/http.py` 抛 ThrottledDownload）。
        # 实测场景：VPN 抖动时 TCP 连接还在、但速度掉到几 KB/s，
        # 不设这个会一直挂着直到超时。100KB/s 是保守值。
        "throttledratelimit": 100 * 1024,
    }

    # 实时进度上报（有 task_id 才挂——单次下载接口不需要）
    if task_id:
        ydl_opts["progress_hooks"] = [_make_progress_hook(task_id)]

    # ⚠️ **cookie 要传临时副本**（2026-10-01 修，实测确认）
    #
    # yt-dlp 退出时会把 cookiejar **回写**到 `cookiefile`，而且是
    # **截断写（'w'）**。源码链：
    #     with YoutubeDL(...) → __exit__ → close() → save_cookies()
    #     → cookiejar.save()  → open(filename, 'w')
    #
    # 我们传的是 `CookieManager` 的**共享路径**，而**数据库里的
    # cookie_content 才是权威**。回写会让两者分叉 ——
    # 下次读到的文件可能已被 yt-dlp 改写（少了字段/顺序变了），
    # 排查时极难定位（"cookie 明明有啊"）。
    #
    # 所以复制一份临时文件给它写。
    if cookie_file and os.path.exists(cookie_file):
        try:
            import shutil
            import tempfile

            fd, tmp_cookie = tempfile.mkstemp(prefix="ytdlp_cookie_", suffix=".txt")
            os.close(fd)
            shutil.copyfile(cookie_file, tmp_cookie)
            ydl_opts["cookiefile"] = tmp_cookie
            logger.info(
                "[download] yt-dlp 使用 cookie 临时副本（避免回写污染共享文件）"
            )
            _TEMP_COOKIES.append(tmp_cookie)
        except Exception as exc:
            logger.warning("[download] 复制 cookie 副本失败，改用原文件：%s", exc)
            ydl_opts["cookiefile"] = cookie_file

    ffmpeg_path = get_ffmpeg_path()
    if ffmpeg_path:
        ydl_opts["ffmpeg_location"] = str(ffmpeg_path)

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        logger.info(f"[download] yt-dlp extracting info for {effective_url[:80]}")
        try:
            info = ydl.extract_info(effective_url, download=True)
        except Exception as exc:
            # ⚠️ **YouTube 取流 403 要专门提示**（2026-10-01 实测）
            #
            # 实测：YouTube **元数据/清晰度枚举是好的**
            # （`extract_info(download=False)` 一直成功），
            # 但**下载视频数据**会被拒：
            #
            #     ERROR: unable to download video data: HTTP Error 403
            #
            # 裸 yt-dlp（不带我们的任何代码）也一样 ——
            # 所以这是 **YouTube 对匿名下载的限制**
            # （需要登录 cookie 或 PO Token），不是我们的 bug。
            #
            # 不静默失败：给用户**可操作**的说明，而不是一句
            # "HTTP Error 403: Forbidden"（用户看不懂该干嘛）。
            msg = str(exc)
            if "403" in msg and ("youtube" in effective_url.lower()
                                 or "youtu.be" in effective_url.lower()):
                raise ValueError(
                    "YouTube 拒绝了**视频数据**的下载（HTTP 403）。\n"
                    "注意：这不是「视频不存在」—— 实测**元数据和清晰度都能正常取到**，"
                    "只有取流被拒。\n"
                    "原因：YouTube 对**未登录的匿名下载**做了限制（需要登录 cookie "
                    "或 PO Token）。\n"
                    "可尝试：\n"
                    "  1. 该视频用「去官网」在浏览器里下载\n"
                    "  2. 在「账号中心」为 YouTube 配一次登录 cookie 再重试\n"
                    "  3. 部分视频（尤其有版权声明的）YouTube 不允许第三方下载"
                ) from exc
            raise
        finally:
            # 清掉 cookie 临时副本（yt-dlp 已回写到这里，没用了）
            _cleanup_temp_cookies()
        if not info:
            raise ValueError("yt-dlp 未能获取视频信息")

        output_path = info.get("_filename") or ydl.prepare_filename(info)
        if output_path and os.path.exists(output_path):
            logger.info(f"[download] yt-dlp success | path={output_path}")
            # ⚠️ **成品要从 `.partial/` 移出来**（2026-10-01）
            #
            # 下载是在 `.partial/` 子目录里做的（半成品不混进成品区），
            # 成功了就得移到正式下载目录 —— 否则用户看不到文件。
            final = _finalize_download(output_path, savedir)
            if task_id:
                _unregister_resumable(task_id)   # 完成了，不用再续传
            return final

        # fallback：按前缀匹配最新文件
        #
        # ⚠️ 前缀也用**稳定的 file_key**（原来是 hash()，跨进程会变，
        # 导致这条 fallback 在重启后永远匹配不到）
        candidates = [
            os.path.join(workdir, f)
            for f in os.listdir(workdir)
            if f.startswith(f"dl_{file_key}_")
            and f.endswith((".mp4", ".m4a", ".mp3", ".wav"))
        ]
        if candidates:
            latest = max(candidates, key=os.path.getmtime)
            logger.info(f"[download] yt-dlp fallback | path={latest}")
            final = _finalize_download(latest, savedir)
            if task_id:
                _unregister_resumable(task_id)
            return final

    raise ValueError("yt-dlp 下载失败，未找到输出文件")


@router.post("/download", summary="通过 yt-dlp 下载视频（返回文件流）")
async def download_video(req: DownloadRequest):
    """调用下载器下载视频，以流式响应返回"""
    loop = asyncio.get_running_loop()
    
    # 1. 先尝试使用平台专用下载器
    try:
        from app.services.download import download_with_manager
        result = await asyncio.wait_for(
            download_with_manager(
                url=req.url,
                quality=req.quality or "best",
                title=req.title,
                page_url=req.page_url,
                is_audio=req.is_audio,
            ),
            timeout=1800,
        )
        filepath, video_info = result
        if filepath:
            logger.info(f"[download] 使用平台专用下载器完成: {filepath}")
    except Exception as e:
        logger.warning(f"[download] 平台专用下载器失败，降级到 yt-dlp: {e}")
        filepath = None
        video_info = None
    
    # 2. 降级到 yt-dlp
    if not filepath:
        try:
            filepath = await asyncio.wait_for(
                loop.run_in_executor(
                    None, _ytdlp_download, req.url, req.quality, req.title, req.page_url, req.is_audio
                ),
                timeout=1800,
            )
        except asyncio.TimeoutError:
            raise HTTPException(status_code=504, detail="下载超时（30分钟），请尝试更低清晰度")
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"下载失败: {e}")

    filename = os.path.basename(filepath)
    ext = filename.rsplit(".", 1)[-1].lower()
    if ext in ("mp3", "mpeg"):
        media_type = "audio/mpeg"
    elif ext in ("m4a", "aac"):
        media_type = "audio/mp4"
    elif ext == "wav":
        media_type = "audio/wav"
    else:
        media_type = "video/mp4"

    effective_url = req.page_url if req.page_url else req.url
    file_size = os.path.getsize(filepath) if os.path.exists(filepath) else 0
    sidecar_metadata = {}
    
    # 从 video_info 获取元数据（优先）
    if video_info:
        width, height = _dimensions_from_video_info(video_info, req.quality)
        duration = video_info.duration or 0
        cover_url = video_info.cover_url or ""
        title = video_info.title or ""
        author = video_info.author or ""
        platform = video_info.platform or ""
    else:
        width = height = duration = 0
        title = ""
        author = ""
        platform = ""
        cover_url = ""

    if not req.is_audio:
        probed = _probe_video_file(filepath)
        if not width:
            width = probed.get("width", 0) or 0
        if not height:
            height = probed.get("height", 0) or 0
        if not duration:
            duration = probed.get("duration", 0) or 0
    
    # 从数据库查询已有元数据（补充）
    search_urls = [req.page_url, req.url] if req.page_url else [req.url]
    
    try:
        from app.db.database import get_async_session
        from app.db.models.asset_hub import AssetNode
        async with get_async_session() as _db_session:
            _existing = None
            if req.asset_id:
                _existing = await _db_session.get(AssetNode, req.asset_id)
            if not _existing:
                existing_id = await _find_asset_hub_node_id(_db_session, search_urls)
                if existing_id:
                    _existing = await _db_session.get(AssetNode, existing_id)
            
            if _existing:
                meta = _existing.metadata_json or {}
                if not width:
                    width = int(meta.get("width") or 0)
                if not height:
                    height = int(meta.get("height") or 0)
                if not duration:
                    duration = int(meta.get("duration") or 0)
                if not title:
                    title = _existing.name or ""
                if not author:
                    author = str(meta.get("author") or "")
                if not platform:
                    platform = str(meta.get("platform") or "")
                if not cover_url:
                    cover_url = _existing.thumbnail_url or str(meta.get("cover_url") or "")
    except Exception as exc:
        # ⚠️ 2026-12-11：原本静默 pass → 补全元数据失败后，标题/作者/封面会悄悄
        # 回退成请求参数或文件名，用户看到一条「信息不对」的下载记录却查不到原因。
        logger.warning(
            "[download] 复用已有记录补全元数据失败（标题/作者/封面可能不准）：%s",
            exc,
            exc_info=True,
        )
    
    # 如果没有找到已有记录，使用请求参数中的标题或文件名
    effective_title = title or req.title or filename
    detected_platform = platform or _detect_platform(effective_url)
    
    from app.db.database import get_async_session

    # 构建下载元数据
    download_metadata = {
        "quality": req.quality or "best",
        "is_audio": req.is_audio,
        "page_url": req.page_url or "",
    }
    if detected_platform == "bilibili" and not req.is_audio:
        sidecar_metadata = await _download_bilibili_sidecars(
            filepath=filepath,
            source_url=effective_url,
            video_info=video_info,
        )
        if sidecar_metadata:
            download_metadata.update(sidecar_metadata)

    async with get_async_session() as db_session:
        asset_id = await _save_downloaded_asset_hub_file(
            db_session,
            existing_node_id=req.asset_id or "",
            file_path=filepath,
            title=effective_title,
            asset_type="audio" if req.is_audio else "video",
            source_url=effective_url,
            thumbnail_url=cover_url or "",
            metadata={
                **download_metadata,
                "platform": detected_platform or platform,
                "author": author,
                "width": width,
                "height": height,
                "duration": duration,
                "status": "READY",
            },
            lineage={
                "asset_id": req.asset_id or "",
                "page_url": req.page_url or "",
                "quality": req.quality or "",
            },
            tags=[detected_platform or platform or "download"],
            mime_type=media_type,
        )

    from urllib.parse import quote
    safe_path = quote(filepath, safe=":/\\")

    chunk_size = 1024 * 1024

    async def file_iterator():
        with open(filepath, "rb") as f:
            while True:
                chunk = f.read(chunk_size)
                if not chunk:
                    break
                yield chunk

    return StreamingResponse(
        file_iterator(),
        media_type=media_type,
        headers={
            "Content-Disposition": f"attachment; filename*=utf-8''{quote(filename)}",
            "X-File-Path": safe_path,
            "X-Asset-ID": asset_id,
            "Accept-Ranges": "none",
        },
    )


# =============================================================================
# 后台下载任务（解决大文件 XHR 超时）
# =============================================================================

_download_tasks: dict[str, dict] = {}


class DownloadTask:
    def __init__(self, task_id: str, url: str, quality: str | None,
                 title: str | None, page_url: str | None, is_audio: bool,
                 asset_id: str | None = None,
                 owner_user_id: str | None = None):
        self.task_id = task_id
        self.url = url
        self.quality = quality
        self.title = title
        self.page_url = page_url
        self.is_audio = is_audio
        self.asset_id = asset_id  # 素材ID（解析时创建）
        # ⚠️ 素材归属：不设的话素材库列表看不到（按 owner 过滤）
        self.owner_user_id = owner_user_id
        self.status = "PENDING"
        self.progress = 0
        self.progress_message = ""
        self.file_path: str | None = None
        self.error: str | None = None
        self.created_at = time.time()
        self.started_at: float | None = None
        self.completed_at: float | None = None


async def _run_download_task(task: DownloadTask):
    """执行后台下载任务"""
    task.started_at = time.time()
    task.status = "DOWNLOADING"
    task.progress = 5
    task.progress_message = "开始下载"
    
    try:
        from app.services.download import download_with_manager
        
        # 更新全局任务字典（状态同步）
        _download_tasks[task.task_id] = task.__dict__
        
        # 调用下载逻辑
        task.progress = 10
        task.progress_message = "解析视频信息..."
        _download_tasks[task.task_id] = task.__dict__

        # ⚠️ 平台下载器路径也要登记（2026-10-01 加，断点续传）
        #
        # 原来只有 yt-dlp 路径会登记 `resume_state.json` —— 但
        # **B站/抖音/X 有专用下载器**，它们才是主力（先试专用、失败才降级）。
        # 实测：下载 B站视频走的是专用下载器，yt-dlp 那条路的登记**根本没触发**。
        #
        # ⚠️ `outtmpl` 传**空串**：平台下载器（B站的 `_stream_to_file`）用的是
        # `<最终路径>.mp4.part` 约定，**不是** yt-dlp 的 `%(title)s` 模板。
        # 之前这里传 `str(savedir / title)` —— 一个普通路径 ——
        # `_partial_size_for` 据此找不到任何 `.part`，于是 `bytes_done` 恒为 0，
        # `/download/resumable` 会把它当成"没有可续传数据"。
        #
        # 传空串 = 如实表示"这条路径不按 .part 追踪"，
        # `list_resumable` 会因为找不到半成品而过滤掉它（不谎报）。
        _resume_savedir = ensure_download_path(
            _detect_platform(task.page_url or task.url) or ""
        )
        _register_resumable(
            task.task_id, task.url, task.page_url or task.url,
            task.quality, task.is_audio, task.title,
            _resume_savedir,
            "",   # ⚠️ 见上方说明：平台下载器不用 yt-dlp 的 outtmpl 模板
        )

        result = await download_with_manager(
            url=task.url,
            quality=task.quality or "best",
            title=task.title,
            page_url=task.page_url,
            is_audio=task.is_audio,
        )
        filepath, video_info = result

        # 平台专用下载器失败，降级到 yt-dlp
        if not filepath:
            task.progress_message = "专用下载器失败，尝试 yt-dlp 兜底..."
            _download_tasks[task.task_id] = task.__dict__
            logger.warning(f"[_run_download_task] 平台下载器失败，降级到 yt-dlp: {task.url[:80]}")
            
            loop = asyncio.get_running_loop()
            filepath = await asyncio.wait_for(
                loop.run_in_executor(
                    None, _ytdlp_download,
                    task.url, task.quality, task.title,
                    task.page_url, task.is_audio, task.task_id,
                ),
                timeout=1800,
            )

        if not filepath:
            raise ValueError("所有下载方式均失败（平台下载器 + yt-dlp 兜底），可能解析或权限问题")

        task.file_path = filepath
        task.progress = 90
        task.progress_message = "下载完成，正在写入素材库..."
        _download_tasks[task.task_id] = task.__dict__

        # ⚠️ 下载**已成功** —— 注销续传登记（2026-10-01）
        #
        # 不注销的话 `/download/resumable` 会一直列出这个已完成的任务，
        # 用户点"续传"会重复下载。
        _unregister_resumable(task.task_id)

        # 记录到数据库
        try:
            from app.db.database import get_async_session
            
            async with get_async_session() as db_session:
                platform = _detect_platform(task.url)
                file_size = os.path.getsize(filepath) if filepath and os.path.exists(filepath) else 0
                sidecar_metadata = {}
                if platform == "bilibili" and not task.is_audio:
                    task.progress = 96
                    task.progress_message = "下载字幕/弹幕..."
                    _download_tasks[task.task_id] = task.__dict__
                    sidecar_metadata = await _download_bilibili_sidecars(
                        filepath=filepath,
                        source_url=task.page_url or task.url,
                        video_info=video_info,
                    )

                # 从 video_info 中获取元数据
                width = 0
                height = 0
                duration = 0
                cover_url = ""
                if video_info:
                    # 获取分辨率：优先匹配实际下载的 quality，否则取最高分辨率
                    target_quality = None
                    if video_info.qualities and task.quality:
                        for q in video_info.qualities:
                            if q.quality == task.quality:
                                target_quality = q
                                break
                        if not target_quality:
                            target_quality = video_info.qualities[0]
                    elif video_info.qualities:
                        target_quality = video_info.qualities[0]
                    if target_quality and target_quality.resolution:
                        width, height = _parse_resolution(target_quality.resolution)
                    if not width or not height:
                        width, height = _dimensions_from_video_info(video_info, task.quality)
                    duration = video_info.duration or 0
                    # 获取封面URL
                    cover_url = video_info.cover_url or ""

                if not task.is_audio:
                    probed = _probe_video_file(filepath)
                    if not width:
                        width = probed.get("width", 0) or 0
                    if not height:
                        height = probed.get("height", 0) or 0
                    if not duration:
                        duration = probed.get("duration", 0) or 0
                
                # 下载封面到本地
                local_cover_path = ""
                if cover_url and cover_url.startswith("http"):
                    local_cover_path = _download_cover_image(cover_url, filepath, task.title)
                    if local_cover_path:
                        logger.info(f"[_run_download_task] 封面已下载: {local_cover_path}")

                # 构建 asset_node metadata_json（供混合搜索使用的元数据）
                def _build_node_metadata() -> dict:
                    meta = {
                        "platform": platform,
                        "source_url": task.url or task.page_url,
                        "source_type": "parse" if platform else "upload",
                        "author": video_info.author_name if video_info and hasattr(video_info, 'author_name') else None,
                        "bvid": (video_info.raw.get("bvid") if video_info and hasattr(video_info, 'raw') and video_info.raw else None) if platform == "bilibili" else None,
                        "width": width,
                        "height": height,
                        "duration": duration or (video_info.duration if video_info and hasattr(video_info, 'duration') else None),
                        "like_count": video_info.like_count if video_info and hasattr(video_info, 'like_count') else 0,
                        "play_count": video_info.play_count if video_info and hasattr(video_info, 'play_count') else 0,
                        "file_size": file_size,
                        "status": "READY",
                        "resolution": f"{width}x{height}" if width and height else None,
                    }
                    meta.update(sidecar_metadata)
                    return {k: v for k, v in meta.items() if v is not None}

                node_metadata = _build_node_metadata()

                # 写入完整 Asset Hub 三层记录。
                try:
                    task.asset_id = await _save_downloaded_asset_hub_file(
                        db_session,
                        existing_node_id=task.asset_id or "",
                        file_path=filepath,
                        title=task.title or os.path.basename(filepath),
                        asset_type="audio" if task.is_audio else "video",
                        source_url=task.url or task.page_url,
                        thumbnail_url=local_cover_path or cover_url or "",
                        metadata={
                            **node_metadata,
                            "task_id": task.task_id,
                        },
                        lineage={
                            "task_id": task.task_id,
                            "asset_id": task.asset_id or "",
                            "platform": platform,
                            "page_url": task.page_url or "",
                            "quality": task.quality or "",
                        },
                        tags=[platform or "download"],
                        mime_type="audio/mpeg" if task.is_audio else "video/mp4",
                        # 素材归属 —— 不设的话素材库列表（按 owner 过滤）看不到
                        owner_user_id=task.owner_user_id,
                    )
                except Exception as hub_e:
                    logger.warning(f"[_run_download_task] Asset Hub 写入失败: {hub_e}")

                # 自动生成嵌入向量（用于混合搜索）
                if task.asset_id:
                    try:
                        from app.services.embedding.service import EmbeddingService
                        embed_service = EmbeddingService(db_session)
                        # 文本嵌入：用标题
                        if task.title:
                            await embed_service.store_text_embedding(task.asset_id, task.title)
                            logger.info(f"[_run_download_task] 已生成文本嵌入: {task.asset_id}")
                        # 图像嵌入：用封面图
                        cover = local_cover_path or cover_url
                        if cover:
                            await embed_service.store_image_embedding(task.asset_id, cover)
                            logger.info(f"[_run_download_task] 已生成图像嵌入: {task.asset_id}")
                    except Exception as embed_e:
                        logger.warning(f"[_run_download_task] 嵌入生成失败（不影响下载）: {embed_e}")
                    
        except Exception as db_e:
            logger.warning(f"[_run_download_task] 数据库记录失败: {db_e}")

        task.status = "DONE"
        task.progress = 100
        task.progress_message = "下载完成"
        
    except Exception as e:
        task.status = "FAILED"
        task.error = str(e)
        task.progress_message = f"下载失败: {str(e)[:50]}"
        logger.error(f"[_run_download_task] 下载失败: {e}")

        # ⚠️ **失败时保留续传登记**（2026-10-01）
        #
        # 下载失败/中断时，半成品文件（`.part`）通常还在 ——
        # 保留登记，用户就能在 `/download/resumable` 里看到它并**续传**。
        #
        # 这是断点续传的**关键**：只有成功的才注销（见上面的
        # `_unregister_resumable`），失败的留着重试。
        #
        # ⚠️ 但如果失败是因为"文件根本不存在"（如解析失败），
        # `/download/resumable` 会自动过滤掉（没有 `.part` 就不列出）。
        task.progress_message = f"下载失败（可续传）: {str(e)[:40]}"

    finally:
        task.completed_at = time.time()
        # 更新全局任务字典
        _download_tasks[task.task_id] = task.__dict__


def _download_cover_image(cover_url: str, video_path: str, title: str | None) -> str:
    """下载封面图到本地，与视频同目录"""
    import httpx
    import mimetypes

    if not cover_url or not cover_url.startswith("http"):
        return ""

    try:
        savedir = Path(video_path).parent if video_path else ensure_download_path()
        savedir.mkdir(parents=True, exist_ok=True)
        safe_title = _sanitize_filename(title) if title else "video"
        ext = "jpg"

        # 根据 URL 或 Content-Type 推断扩展名
        if ".png" in cover_url.lower():
            ext = "png"
        elif ".webp" in cover_url.lower():
            ext = "webp"
        elif ".gif" in cover_url.lower():
            ext = "gif"

        filename = f"{safe_title}_cover.{ext}"
        filepath = savedir / filename

        # 直接下载覆盖
        with httpx.stream("GET", cover_url, timeout=30.0, follow_redirects=True) as resp:
            resp.raise_for_status()
            with open(filepath, "wb") as f:
                for chunk in resp.iter_bytes(chunk_size=65536):
                    if chunk:
                        f.write(chunk)

        return str(filepath)
    except Exception as e:
        logger.warning(f"[_download_cover_image] 封面下载失败: {e}")
        return ""


class TaskCreateRequest(BaseModel):
    url: str = Field(..., description="视频链接")
    quality: str | None = Field(None, description="清晰度")
    title: str | None = Field(None, description="文件名")
    page_url: str | None = Field(None, description="原始分享页URL")
    is_audio: bool = Field(False, description="是否仅下载音频")
    asset_id: str | None = Field(None, description="素材ID（解析时创建，用于关联素材记录）")


@router.post("/tasks", summary="创建下载任务（后台，后台轮询）")
async def create_download_task(
    req: TaskCreateRequest,
    background: BackgroundTasks,
    # 素材要归属到当前用户 —— 否则素材库列表（按 owner 过滤）看不到
    principal: AuthenticatedPrincipal | None = Depends(
        get_authenticated_principal_optional
    ),
):
    """创建后台下载任务，立即返回 task_id，前端轮询状态"""
    task_id = str(uuid.uuid4())[:12]
    task = DownloadTask(
        task_id=task_id,
        url=req.url,
        quality=req.quality,
        title=req.title,
        page_url=req.page_url,
        is_audio=req.is_audio,
        asset_id=req.asset_id,
        owner_user_id=_owner_of(principal),
    )
    _download_tasks[task_id] = task.__dict__
    background.add_task(_run_download_task, task)

    return JSONResponse({
        "success": True,
        "task_id": task_id,
        "status": "PENDING",
        "message": "下载任务已创建，请在 /downloads/tasks/{task_id} 轮询状态",
    })


@router.get("/tasks/{task_id}", summary="查询下载任务状态")
async def get_download_task(task_id: str):
    """轮询下载任务状态：pending → downloading → done / failed"""
    task_data = _download_tasks.get(task_id)
    if not task_data:
        raise HTTPException(status_code=404, detail="任务不存在")

    return JSONResponse({
        "success": True,
        "task_id": task_id,
        "status": task_data["status"],
        "progress": task_data["progress"],
        "progress_message": task_data["progress_message"],
        "result": {
            "file_path": task_data.get("file_path"),
            "asset_id": task_data.get("asset_id"),
        } if task_data["status"] == "DONE" else None,
        "error": task_data.get("error"),
        "created_at": task_data["created_at"],
        "started_at": task_data.get("started_at"),
        "completed_at": task_data.get("completed_at"),
    })


@router.post("/open-folder", summary="打开文件夹并选中文件（Windows/macOS/桌面 Linux）")
async def open_folder(req: dict):
    """在系统文件管理器里打开文件所在目录。

    ## ⚠️ Docker 容器里没有 explorer / 图形界面（2026-12-17 修）

    原实现直接 `subprocess.Popen(["explorer", "/select,", file_path])`：
    后端跑在 Linux 容器时没有 `explorer` 可执行文件 → 抛 FileNotFoundError
    → 路由未捕获 → **HTTP 500**，前端只剩一句「无法打开文件夹」，
    用户既不知道原因，也看不到宿主机上的真实文件位置。

    现在按平台分流；容器（无图形界面）返回 **400 + 宿主机路径**，
    前端弹窗显示可复制路径，不再伪装成服务端崩溃。
    """
    from app.core.host_paths import resolve_host_path

    file_path = req.get("file_path", "")
    if not file_path or not os.path.exists(file_path):
        raise HTTPException(status_code=404, detail="文件不存在")
    target = os.path.realpath(file_path)

    try:
        if sys.platform.startswith("win"):
            subprocess.Popen(["explorer", "/select,", target])
            return JSONResponse({"success": True})
        if sys.platform == "darwin":
            subprocess.Popen(["open", "-R", target])
            return JSONResponse({"success": True})
        if os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"):
            opener = shutil.which("xdg-open")
            if opener:
                subprocess.Popen([opener, os.path.dirname(target)])
                return JSONResponse({"success": True})
    except OSError as exc:
        raise HTTPException(
            status_code=500,
            detail=f"调用系统文件管理器失败：{type(exc).__name__}: {exc}",
        ) from exc

    # 无图形界面（Docker 容器）→ 给出宿主机上可直接打开的路径
    host_path = resolve_host_path(target)
    if host_path:
        raise HTTPException(
            status_code=400,
            detail=(
                "后端运行在 Docker 容器中，无法直接打开你电脑上的文件夹。\n"
                f"文件保存在宿主机：{host_path}\n"
                "请复制上面的路径到 Windows 资源管理器地址栏打开。"
            ),
        )
    raise HTTPException(
        status_code=400,
        detail=(
            "后端运行在无图形界面的环境中，无法直接打开文件夹。\n"
            f"文件位置：{target}\n"
            "请在运行后端的机器上手动打开该目录。"
        ),
    )


@router.get("/cover-proxy", summary="封面图代理（弃用，请使用 /api/v1/proxy/image）")
async def cover_proxy(url: str):
    """后端代理请求封面图，解决浏览器直接加载 B站 CDN 的跨域限制。
    已弃用，重定向到通用代理接口 /api/v1/proxy/image"""
    from fastapi.responses import RedirectResponse
    if not url:
        raise HTTPException(status_code=400, detail="url 参数不能为空")
    return RedirectResponse(url=f"/api/v1/proxy/image?url={url}")


# =============================================================================
# 图文图集下载（2026-09-27 新增）
# =============================================================================

class DownloadImagesRequest(BaseModel):
    urls: list[str] = Field(..., description="图片地址列表")
    title: str = Field("图集", description="作品标题（用于建目录/文件名）")
    platform: str = Field("", description="平台标识")


class DownloadImagesResponse(BaseModel):
    success: bool
    saved: list[str] = Field(default_factory=list, description="已保存的本地路径")
    failed: list[dict] = Field(default_factory=list, description="失败的项 {url, error}")
    dir_path: str = ""


@router.post(
    "/download-images",
    response_model=DownloadImagesResponse,
    summary="下载图集图片到本地",
)
async def download_images(req: DownloadImagesRequest):
    """把图集的图片逐张下载到本地目录。

    ## 为什么需要这个端点

    抖音/小红书的图文笔记是**多图作品**：解析后拿到的是 N 个图片地址，
    但原来没有任何入口能把这套图存下来（只能一张张手动右键）。
    前端图集卡片点「全部下载」会调这里。

    ## 落盘位置

    `backend/downloads/{平台}/{标题}/`，文件名 `{序号}_{原文件名}`。
    与视频下载的目录约定一致，用户能在同一个地方找到。

    ## 失败处理

    单张失败**不中断**其余下载（网络抖动很常见），
    返回里带上失败清单，前端可以提示"成功 N 张 / 失败 M 张"。
    """
    import re

    import httpx

    if not req.urls:
        raise HTTPException(status_code=400, detail="图片列表为空")

    # 下载目录：downloads/{平台}/{安全标题}/
    safe_title = re.sub(r'[\\/:*?"<>|\r\n\t]', "_", (req.title or "图集")).strip()[:60] or "图集"
    base = ensure_download_path(req.platform or "images")
    out_dir = Path(base) / safe_title
    out_dir.mkdir(parents=True, exist_ok=True)

    # ⚠️ **图床防盗链：每个平台要的 Referer 不同，有的还"不能带"**
    # （2026-09-29 修）
    #
    # 原来的映射表**只有抖音/小红书/B站**，其余一律兜底成
    # **抖音的 Referer** —— 实测微博图片因此 **403**：
    #
    #     {'url': 'https://wx1.sinaimg.cn/large/...jpg',
    #      'error': "HTTPStatusError: Client error '403'"}
    #
    # 而且各平台行为**方向相反**（和视频那边一样）：
    #
    #     微博图片   **必须带** weibo 的 Referer
    #     X 图片     **不能带** Referer（带了 403）
    #     抖音/X 视频  见 proxy.py 的 _NO_REFERER_HOSTS
    #
    # 所以这里**按域名判断**，而不是只看 `req.platform`
    # （platform 可能为空或别名，域名更可靠）。
    from .proxy import _guess_referer, _NO_REFERER_HOSTS

    saved: list[str] = []
    failed: list[dict] = []

    for idx, img_url in enumerate(req.urls, start=1):
        if not img_url or not img_url.startswith("http"):
            failed.append({"url": img_url, "error": "非法地址"})
            continue
        # 逐张按域名决定 Referer（同一批图可能来自不同 CDN）
        host = (urlparse(img_url).hostname or "").lower()
        headers = {"User-Agent": _BROWSER_UA}
        if not any(h in host for h in _NO_REFERER_HOSTS):
            headers["Referer"] = _guess_referer(img_url)
        try:
            async with httpx.AsyncClient(
                timeout=60.0, follow_redirects=True, headers=headers,
            ) as client:
                resp = await client.get(img_url)
                resp.raise_for_status()

                # 扩展名：优先 Content-Type，其次 URL 里的后缀
                ctype = (resp.headers.get("content-type") or "").lower()
                ext = ".jpg"
                if "webp" in ctype:
                    ext = ".webp"
                elif "png" in ctype:
                    ext = ".png"
                elif "gif" in ctype:
                    ext = ".gif"
                elif "jpeg" in ctype or "jpg" in ctype:
                    ext = ".jpg"
                else:
                    m = re.search(r"\.(jpe?g|png|webp|gif)", img_url.lower())
                    if m:
                        ext = "." + m.group(1).replace("jpeg", "jpg")

                # 文件名尽量沿用原图名，便于溯源；重名时加序号前缀
                stem = ""
                m = re.search(r"/([^/?]+?)\.(jpe?g|png|webp|gif)", img_url, re.I)
                if m:
                    stem = re.sub(r'[\\/:*?"<>|]', "_", m.group(1))[:40]
                filename = f"{idx:02d}_{stem}{ext}" if stem else f"{idx:02d}{ext}"

                file_path = out_dir / filename
                file_path.write_bytes(resp.content)
                saved.append(str(file_path))
                logger.info(
                    "[download-images] %d/%d 已保存 %s（%d KB）",
                    idx, len(req.urls), file_path.name, len(resp.content) // 1024,
                )
        except Exception as exc:
            logger.warning(
                "[download-images] 第 %d 张失败：%s: %s",
                idx, type(exc).__name__, exc,
            )
            failed.append({"url": img_url, "error": f"{type(exc).__name__}: {exc}"})

    return DownloadImagesResponse(
        success=len(saved) > 0,
        saved=saved,
        failed=failed,
        dir_path=str(out_dir),
    )
