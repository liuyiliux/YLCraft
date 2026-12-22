"""
YLCraft - Gemini Image Backend

使用 google-genai SDK 调用 Gemini 2.5 Flash Image（NanoBanana2）等图像生成模型。
支持文生图 + 图生图（参考图多模态输入）。
"""

from __future__ import annotations

import asyncio
import logging
import mimetypes
import re
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import List, Optional

import httpx
from google import genai
from google.genai import types

from app.services.ai.types import (
    ImageCapability,
    ImageGenerationRequest,
    ImageGenerationResult,
)
from app.db.models.ai_connector import AIConnector
from app.services.asset_file_resolver import resolve_asset_file_from_url

logger = logging.getLogger("ylcraft.gemini_image")


class GeminiImageBackend:
    """
    基于 google-genai SDK 的图像生成后端。

    适用于 Gemini 2.5 Flash Image 等原生图片生成模型。
    API 使用 models.generate_content()，返回 inlineData（base64 图片数据）。
    """

    def __init__(self, connector: AIConnector):
        self.connector = connector
        self._name = connector.name
        self._model = connector.default_model or "gemini-2.5-flash-image"

        http_options: dict = {}
        if connector.base_url:
            http_options["base_url"] = connector.base_url

        self._client = genai.Client(
            api_key=connector.api_key or None,
            http_options=types.HttpOptions(**http_options) if http_options else None,
        )

        # 参考图/主体图都会进 contents（见 _build_contents），所以图生图是真实能力；
        # 只标 TEXT_TO_IMAGE 会让上层把带图的请求当成“不支持图生图”拒掉。
        self._capabilities = {
            ImageCapability.TEXT_TO_IMAGE,
            ImageCapability.IMAGE_TO_IMAGE,
        }

        backend_dir = Path(__file__).parent.parent.parent.parent.parent
        self._save_dir = backend_dir / "storage" / "images"

        logger.info(
            f"[Gemini-Image] 初始化: name={connector.name}, "
            f"model={self._model}"
        )

    @property
    def name(self) -> str:
        return self._name

    @property
    def model(self) -> str:
        return self._model

    @property
    def capabilities(self) -> set:
        return self._capabilities

    async def generate(self, req: ImageGenerationRequest) -> ImageGenerationResult:
        start_time = time.perf_counter()
        model = req.model or self._model

        try:
            contents = self._build_contents(req)

            response = await self._client.aio.models.generate_content(
                model=model,
                contents=contents,
                config=types.GenerateContentConfig(
                    response_modalities=["TEXT", "IMAGE"],
                ),
            )

            latency_ms = (time.perf_counter() - start_time) * 1000
            saved_paths = await self._extract_and_save_images(response)

            if not saved_paths:
                text_parts: list[str] = []
                for part in response.candidates[0].content.parts:
                    if part.text:
                        text_parts.append(part.text)
                debug_text = " ".join(text_parts).strip()[:200]

                return ImageGenerationResult(
                    success=False,
                    error=f"API 未返回图片数据。文本响应: {debug_text}" if debug_text else "API 未返回任何图片数据",
                    provider=self._name,
                    model=model,
                    latency_ms=latency_ms,
                )

            return ImageGenerationResult(
                success=True,
                url=saved_paths[0] if saved_paths else None,
                urls=saved_paths,
                local_path=saved_paths[0] if saved_paths else None,
                all_local_paths=saved_paths if saved_paths else None,
                provider=self._name,
                model=model,
                latency_ms=latency_ms,
            )

        except Exception as e:
            latency_ms = (time.perf_counter() - start_time) * 1000
            error_msg = f"Gemini API 错误: {e}"
            logger.error(f"[Gemini-Image] {error_msg}")
            return ImageGenerationResult(
                success=False, error=error_msg, provider=self._name, model=model, latency_ms=latency_ms
            )

    def _build_contents(self, req: ImageGenerationRequest) -> list:
        contents: list = [req.prompt]
        # 主体图放第一位（2026-12-12）：Gemini 按 parts 顺序理解「第一张是主体、后面是参考」。
        # 此前只读 reference_images，source_image（画布的「来源」端口 / 节点自身图）被直接丢掉，
        # 模型只能照着参考素材重画 —— 表现为“换东西像，但主体和构图全变”。
        images: list[str] = []
        if getattr(req, "source_image", ""):
            images.append(req.source_image)
        images.extend(req.reference_images or [])
        for ref_path in images:
            try:
                img_data = self._read_image_bytes(ref_path)
                mime_type = self._guess_mime_type(ref_path)
                contents.append(types.Part.from_bytes(data=img_data, mime_type=mime_type))
                logger.info(f"[Gemini-Image] 添加输入图: {ref_path} ({len(img_data)} bytes, {mime_type})")
            except Exception as e:
                logger.warning(f"[Gemini-Image] 读取输入图失败，跳过: {ref_path}, 错误: {e}")
        return contents

    def _read_image_bytes(self, ref_path: str) -> bytes:
        if ref_path.startswith(("http://", "https://")):
            resp = httpx.get(ref_path, follow_redirects=True, timeout=30)
            resp.raise_for_status()
            return resp.content
        # 平台内部地址（画布/素材库统一用 /api/v1/assets/download?path=...）：
        # 按项目根解析成真实文件。不处理这一支会让所有画布来源的图被静默跳过。
        if ref_path.startswith(("/api/", "api/")):
            local_file = resolve_asset_file_from_url(ref_path)
            if local_file is not None:
                return local_file.read_bytes()
        return Path(ref_path).read_bytes()

    @staticmethod
    def _guess_mime_type(ref_path: str) -> str:
        mime, _ = mimetypes.guess_type(ref_path)
        if mime and mime.startswith("image/"):
            return mime
        return "image/png"

    async def _extract_and_save_images(self, response) -> list[str]:
        saved_paths: list[str] = []
        if not response.candidates:
            return saved_paths
        candidate = response.candidates[0]
        if not candidate.content or not candidate.content.parts:
            return saved_paths
        for idx, part in enumerate(candidate.content.parts):
            if part.inline_data and part.inline_data.data:
                mime_type = part.inline_data.mime_type or "image/png"
                img_bytes = part.inline_data.data
                local_path = self._save_image_bytes(img_bytes=img_bytes, mime_type=mime_type, index=idx)
                if local_path:
                    saved_paths.append(local_path)
            elif part.text:
                # 部分中转站（YY2IMG 的 g3 分组）不回 inlineData，而是把图放在
                # Markdown 文本里：`![image](https://...jpg)`。不解析这一支，
                # 明明出图了也会被判成"API 未返回图片数据"。
                for url in re.findall(r"!\[[^\]]*\]\((https?://[^)\s]+)\)", part.text):
                    try:
                        # 放线程池：同步 httpx.get 会阻塞事件循环，木偶拆层并发抠层时
                        # 会把其他层的协程一起卡住。
                        resp = await asyncio.to_thread(
                            httpx.get, url, follow_redirects=True, timeout=60
                        )
                        resp.raise_for_status()
                        mime_type = resp.headers.get("content-type", "image/jpeg").split(";")[0] or "image/jpeg"
                        local_path = self._save_image_bytes(
                            img_bytes=resp.content, mime_type=mime_type, index=idx
                        )
                        if local_path:
                            saved_paths.append(local_path)
                    except Exception as e:
                        logger.warning(f"[Gemini-Image] 下载返回的图片链接失败: {url}, 错误: {e}")
        return saved_paths

    def _save_image_bytes(self, img_bytes: bytes, mime_type: str, index: int = 0) -> Optional[str]:
        try:
            self._save_dir.mkdir(parents=True, exist_ok=True)
            timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            ext = self._ext_from_mime(mime_type)
            # 加 uuid 后缀：并发/重试时同一秒、同一 index 的两个响应不会互相覆盖
            filename = f"{timestamp}_gemini_{index}_{uuid.uuid4().hex[:8]}{ext}"
            local_path = self._save_dir / filename
            local_path.write_bytes(img_bytes)
            return str(local_path)
        except Exception as e:
            logger.error(f"[Gemini-Image] 保存图片失败 #{index}: {e}")
            return None

    @staticmethod
    def _ext_from_mime(mime_type: str) -> str:
        ext = mimetypes.guess_extension(mime_type)
        if ext:
            return ext
        parts = mime_type.split("/")
        if len(parts) == 2:
            return f".{parts[1]}"
        return ".png"

    async def health_check(self) -> bool:
        try:
            await self._client.aio.models.get(model=self._model)
            return True
        except Exception as e:
            logger.warning(f"[Gemini-Image] 健康检查失败: {e}")
            return False

    async def poll(self, task_id: str) -> ImageGenerationResult:
        """Gemini Backend 不支持异步轮询。"""
        return ImageGenerationResult(
            success=False, error="当前 Backend 不支持异步轮询",
            task_id=task_id, provider=self.name, model=self.model,
        )

    async def close(self):
        if hasattr(self._client, "aclose"):
            await self._client.aclose()
