"""参考图/媒体输入的统一解析：把「引用」变成供应商真正能收的东西。

背景（2026-11-27）：同一个参考图，三条链路三种口径——

- 生图：http(s) 原样透传、其余转 base64，**没有 URL-only 兜底**；
- 图生视频：本地路径转 base64，`image_requires_public_url` 时上传 COS；
- 文本反推：前端自己读成 data URL。

于是 localhost 也会被当公网发出去、只收 URL 的供应商必失败、同一张图要在前端
重算多次。这里收口成一件事：**调用方只传引用，传输方式由目标连接器能力决定。**

传输方式（连接器 `default_params.reference_image_transport`）：

- ``auto``（默认）：本机 / data URL / 内网 → base64；真公网 http(s) → 透传
- ``base64``：一律内联 data URL（公网图也会下载回来）
- ``url``：一律公网 URL；本地 / data / 内网先上传 COS

兼容旧字段：``image_requires_public_url``（视频连接器）等价于 ``url``。
"""

from __future__ import annotations

import base64
import hashlib
import io
import ipaddress
import logging
import mimetypes
import re
from pathlib import Path
from typing import Any, Iterable
from urllib.parse import urlparse

import httpx
from PIL import Image

from app.services.asset_file_resolver import resolve_asset_file, resolve_asset_file_from_url

logger = logging.getLogger("ylcraft.media_inputs")


class MediaInputError(RuntimeError):
    """参考图不可用（读不到、格式不支持、需要公网但 COS 未配置等）。

    这类错误要原样给用户看，不要被供应商的 400/超时覆盖。
    """


DATA_URL_RE = re.compile(r"^data:([\w/+.-]+)?(;base64)?,", re.IGNORECASE)
#: `/api/v1/assets/{asset_id}/download` —— 后端自己产出的稳定素材地址，按素材 ID 解析，不当普通内部路径。
ASSET_DOWNLOAD_URL_RE = re.compile(
    r"^/?(?:api/)?v1/assets/([0-9a-zA-Z-]{8,64})/download(?:$|[?#])"
)
#: 单张参考图下载上限：超过多半是误传了大图，继续下载只会拖垮请求。
MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024
#: 已经在「够用」范围内的图不再重编码，避免每次调用都损失一次画质。
RECODE_MIN_BYTES = 1_500_000

_TRANSPORTS = {"auto", "base64", "url"}


def reference_transport_for(default_params: dict[str, Any] | None, *, fallback: str = "auto") -> str:
    """从连接器 default_params 解析传输方式，兼容旧字段。"""
    dp = default_params or {}
    value = str(dp.get("reference_image_transport") or "").strip().lower()
    if value in _TRANSPORTS:
        return value
    if dp.get("image_requires_public_url") is True:
        return "url"
    return fallback if fallback in _TRANSPORTS else "auto"


def is_public_http_url(url: str) -> bool:
    """是否是供应商能直接访问的公网 http(s) 地址。

    排除 localhost、回环、私网、链路本地、保留地址与单段主机名（如 ``nas``）——
    这些地址发给远端供应商只会超时或 400。域名按「含点」判断，够用且不误伤。
    """
    value = str(url or "").strip()
    if not value.lower().startswith(("http://", "https://")):
        return False
    try:
        parsed = urlparse(value)
    except ValueError:
        return False
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host:
        return False
    if host in {"localhost", "localhost.localdomain", "0.0.0.0", "::1"} or host.endswith(".local"):
        return False
    try:
        return ipaddress.ip_address(host).is_global
    except ValueError:
        # 不是 IP，按域名处理：单段主机名（内网机器名）不算公网
        return "." in host


def _mime_from_path(path: Path) -> str:
    return mimetypes.guess_type(str(path))[0] or "image/png"


def _decode_data_url(value: str) -> tuple[bytes, str]:
    header, _, payload = value.partition(",")
    if ";base64" not in header.lower():
        raise MediaInputError("参考图 data URL 不是 base64 编码，无法直接发给模型")
    mime = (header[5:].split(";")[0] or "image/png").lower()
    try:
        data = base64.b64decode(payload, validate=False)
    except Exception as exc:  # noqa: BLE001
        raise MediaInputError("参考图 data URL 解码失败") from exc
    if not data:
        raise MediaInputError("参考图内容为空")
    return data, mime


async def _download(url: str) -> tuple[bytes, str]:
    try:
        async with httpx.AsyncClient(
            timeout=30, follow_redirects=True, max_redirects=5, trust_env=False
        ) as client:
            async with client.stream("GET", url) as response:
                response.raise_for_status()
                length = int(response.headers.get("Content-Length") or 0)
                if length > MAX_DOWNLOAD_BYTES:
                    raise MediaInputError(
                        f"参考图超过 {MAX_DOWNLOAD_BYTES // (1024 * 1024)}MB，请先压缩或存入素材库"
                    )
                chunks: list[bytes] = []
                total = 0
                async for chunk in response.aiter_bytes():
                    total += len(chunk)
                    if total > MAX_DOWNLOAD_BYTES:
                        raise MediaInputError(
                            f"参考图超过 {MAX_DOWNLOAD_BYTES // (1024 * 1024)}MB，请先压缩或存入素材库"
                        )
                    chunks.append(chunk)
                mime = (response.headers.get("Content-Type") or "").split(";")[0] or "image/png"
    except MediaInputError:
        raise
    except httpx.HTTPStatusError as exc:
        raise MediaInputError(f"参考图下载失败（HTTP {exc.response.status_code}）：{url[:120]}") from exc
    except Exception as exc:  # noqa: BLE001
        raise MediaInputError(f"参考图下载失败：{url[:120]}（{exc}）") from exc
    data = b"".join(chunks)
    if not data:
        raise MediaInputError("参考图下载结果为空")
    return data, mime


async def _read_asset_id(asset_id: str) -> tuple[bytes, str]:
    from app.services.asset_file_resolver import resolve_asset_file
    from app.services.asset_hub.reference_resolver import reference_images_from_asset_ids

    try:
        paths = await reference_images_from_asset_ids([asset_id])
    except Exception as exc:  # noqa: BLE001
        raise MediaInputError(f"素材 {asset_id[:12]} 解析失败：{exc}") from exc
    if not paths:
        raise MediaInputError(f"素材 {asset_id[:12]} 没有可用图片")
    # reference_resolver 返回的是 DB 里的**原始路径**（相对项目根，如 backend/app/storage/...）。
    # 进程 CWD 是 backend/，直接 Path 读会拼成 backend/backend/...（容器里同样炸），
    # 必须按项目根解析并过白名单——与 creative_projects.py 的既有用法同口径。
    path = resolve_asset_file(paths[0])
    if path is None:
        raise MediaInputError(f"素材 {asset_id[:12]} 的文件不存在或不在允许目录内")
    try:
        return path.read_bytes(), _mime_from_path(path)
    except OSError as exc:
        raise MediaInputError(f"素材 {asset_id[:12]} 读取失败：{exc}") from exc


async def read_media_ref(ref: str) -> tuple[bytes, str, str]:
    """把一个引用读成 (bytes, mime, 来源类型)。

    接受：data URL、平台内部地址（/api/...）、公网 http(s)、本地路径、素材 ID。
    """
    value = str(ref or "").strip()
    if not value:
        raise MediaInputError("参考图为空")
    if value.lower().startswith("data:"):
        data, mime = _decode_data_url(value)
        return data, mime, "data"
    # `/api/v1/assets/{asset_id}/download` 是后端自己产出的「稳定素材地址」（画布节点的 output.url 就是它），
    # 它不是 ?path= 那种能直接还原文件系统的地址，必须按素材 ID 解析；
    # 否则会落到下面 resolve_asset_file_from_url 返回 None，误报「文件已删除或越界」。
    asset_id_match = ASSET_DOWNLOAD_URL_RE.match(value)
    if asset_id_match:
        data, mime = await _read_asset_id(asset_id_match.group(1))
        return data, mime, "asset"
    if value.startswith(("/api/", "api/")):
        path = resolve_asset_file_from_url(value)
        if path is None:
            raise MediaInputError("平台内部图片路径无法解析（可能文件已删除或越界）")
        return path.read_bytes(), _mime_from_path(path), "local"
    if value.lower().startswith(("http://", "https://")):
        data, mime = await _download(value)
        return data, mime, "http"
    path = resolve_asset_file(value)
    if path is not None:
        return path.read_bytes(), _mime_from_path(path), "local"
    # 素材 ID：无协议、无路径分隔符，且不是明显的主机名
    if re.fullmatch(r"[0-9a-zA-Z_-]{8,64}", value) and "/" not in value and "." not in value:
        data, mime = await _read_asset_id(value)
        return data, mime, "asset"
    raise MediaInputError(f"无法识别的参考图引用：{value[:120]}")


def _compress_image(data: bytes, mime: str, max_edge: int) -> tuple[bytes, str]:
    """压到 max_edge 长边、JPEG 0.88；已经够小就不重编码。"""
    if mime in {"image/svg+xml", "image/gif"}:
        # 动图/矢量图重编码会丢帧或丢矢量，交给供应商自己判断
        return data, mime
    try:
        image = Image.open(io.BytesIO(data))
        image.load()
        max_side = max(image.size or (0, 0))
        if max_side <= max_edge and len(data) <= RECODE_MIN_BYTES and mime != "image/png":
            return data, mime
        if max_side > max_edge:
            scale = max_edge / float(max_side)
            image = image.resize(
                (max(1, int(image.width * scale)), max(1, int(image.height * scale))),
                Image.LANCZOS,
            )
        if image.mode not in {"RGB", "L"}:
            image = image.convert("RGB")
        buffer = io.BytesIO()
        image.save(buffer, "JPEG", quality=88, optimize=True)
        return buffer.getvalue(), "image/jpeg"
    except Exception as exc:  # noqa: BLE001
        logger.debug("[media_inputs] 图片压缩失败，按原样发送: %s", exc)
        return data, mime


async def _upload_public(data: bytes, mime: str) -> str:
    """上传 COS 并返回公网 URL；key 用内容 sha1，同一张图只传一次。"""
    from app.services.cos_storage import CosStorageError, load_cos_service

    service = await load_cos_service()
    if service is None:
        raise MediaInputError("该供应商需要公网图片 URL，请先在设置里配置腾讯云 COS")
    extension = mimetypes.guess_extension(mime or "image/jpeg") or ".jpg"
    key = f"refs/{hashlib.sha1(data).hexdigest()}{extension}"
    url = service.public_url(key)
    if await _cos_exists(url):
        return url
    try:
        return await service.upload_bytes(key, data, mime or "image/jpeg")
    except CosStorageError as exc:
        raise MediaInputError(f"参考图上传 COS 失败：{exc}") from exc


async def _cos_exists(url: str) -> bool:
    try:
        async with httpx.AsyncClient(timeout=8, trust_env=False) as client:
            response = await client.head(url)
            return response.status_code == 200
    except Exception:  # noqa: BLE001
        return False


def _dedupe(values: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for item in values:
        value = str(item or "").strip()
        if not value or value in seen:
            continue
        seen.add(value)
        result.append(value)
    return result


async def resolve_reference_images(
    refs: Iterable[str],
    *,
    transport: str = "auto",
    max_edge: int = 1600,
    max_images: int = 6,
) -> list[str]:
    """按传输方式把引用转换成请求体可直接使用的字符串列表。

    - ``auto``：真公网 http(s) 透传；其余压成 data URL
    - ``base64``：一律 data URL（公网图也下载回来）
    - ``url``：一律公网 URL（本地/data/内网先传 COS）
    """
    mode = transport if transport in _TRANSPORTS else "auto"
    values = _dedupe(refs)
    if not values:
        return []
    if len(values) > max_images:
        logger.info("[media_inputs] 参考图 %d 张超过上限，只处理前 %d 张", len(values), max_images)
        values = values[:max_images]

    resolved: list[str] = []
    # 同一张图常常以多种「写法」同时到达：素材 ID、/api/v1/assets/{id}/download、本地路径、data URL。
    # 字符串去重挡不住它们，**按内容哈希再去一次**，否则模型会收到两张一模一样的参考图
    # （既多花钱，也会把「参考图 2」这类编号挤错位）。
    seen_digests: set[str] = set()
    seen_public_urls: set[str] = set()
    for value in values:
        if mode in {"auto", "url"} and is_public_http_url(value):
            if value in seen_public_urls:
                continue
            seen_public_urls.add(value)
            resolved.append(value)
            continue
        data, mime, source = await read_media_ref(value)
        digest = hashlib.sha256(data).hexdigest()
        if digest in seen_digests:
            logger.debug("[media_inputs] 内容重复的参考图已跳过：%s", source)
            continue
        seen_digests.add(digest)
        if mode == "url":
            resolved.append(await _upload_public(data, mime))
            continue
        data, mime = _compress_image(data, mime, max_edge)
        resolved.append(f"data:{mime};base64,{base64.b64encode(data).decode()}")
        logger.debug("[media_inputs] 引用已内联：%s → %s (%d bytes)", source, mime, len(data))
    return resolved
