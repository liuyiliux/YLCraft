"""
YLCraft - Generic Image Backend

配置驱动的图像生成后端，支持所有 OpenAI 兼容 API
通过数据库中的 request_template 和 response_config 配置
"""

from __future__ import annotations

import base64
import io
import json
import logging
import mimetypes
from datetime import datetime
from typing import Optional, Any, Dict
from pathlib import Path
from urllib.parse import quote

import httpx
from jinja2 import Template
from jsonpath_ng import parse as jsonpath_parse

from app.services.ai.types import (
    ImageBackend,
    ImageGenerationRequest,
    ImageGenerationResult,
)
from app.db.models.ai_connector import AIConnector
from app.services.ai_connector.service import infer_image_connector_capabilities
from app.services.asset_file_resolver import resolve_asset_file_from_url, resolve_storage_path

logger = logging.getLogger("ylcraft.generic_image_backend")

_SENSITIVE_HEADER_KEYS = {
    "authorization", "x-api-key", "api-key", "apikey", "token", "x-goog-api-key",
    "x-figma-token", "cookie", "set-cookie", "secret", "password", "proxy-authorization",
}


def _redact_header_value(value: Any) -> Any:
    """对敏感请求头值脱敏：token 类只保留前缀 + 长度，非敏感值截断。"""
    if value is None:
        return None
    s = str(value)
    if not s:
        return ""
    if "Bearer " in s:
        token = s.split("Bearer ", 1)[1]
        return f"Bearer {token[:6]}…(len={len(token)})"
    if len(s) <= 40:
        return s[:4] + "…(redacted)"
    return s[:4] + "…(redacted, len=" + str(len(s)) + ")"


class GenericImageBackend(ImageBackend):
    """
    通用图像生成后端

    通过数据库配置驱动，支持任意 OpenAI 兼容的图像生成 API
    无需为每个 Provider 写代码，只需在数据库中配置：
    - request_template (Jinja2 模板)
    - response_config (JSON 解析配置，含 async_config 异步轮询配置)
    - parameter_transforms (参数转换规则)

    异步生成支持（通过 response_config.async_config 配置）：
    适用于 ModelScope 等先返回 task_id 再轮询结果的 API。
    """

    def __init__(self, connector: AIConnector, session):
        self._name = connector.name
        self._model = connector.default_model or ""
        
        self.connector = connector
        self.session = session

        logger.info(f"[GenericImageBackend] 初始化 connector: {connector.name}, request_template: {connector.request_template}")

        self.request_template = None
        if connector.request_template and connector.request_template.strip():
            self.request_template = Template(connector.request_template)
            logger.info(f"[GenericImageBackend] 成功加载 request_template: {connector.request_template[:200]}...")

        self.response_config = {}
        if connector.response_config:
            try:
                self.response_config = json.loads(connector.response_config)
            except Exception as e:
                logger.error(f"解析 response_config 失败: {e}")

        # 异步轮询配置
        self.async_config = self.response_config.get("async_config") or {}
        self._async_mode = bool(self.async_config)

        self.parameter_transforms = {}
        if connector.parameter_transforms:
            try:
                self.parameter_transforms = json.loads(connector.parameter_transforms)
            except Exception as e:
                logger.error(f"解析 parameter_transforms 失败: {e}")

        self.supported_sizes = []
        if connector.supported_sizes:
            try:
                self.supported_sizes = json.loads(connector.supported_sizes)
            except Exception:
                pass

        self.default_params = {}
        if connector.default_params:
            try:
                parsed_default_params = json.loads(connector.default_params)
                self.default_params = parsed_default_params if isinstance(parsed_default_params, dict) else {}
            except Exception as e:
                logger.error(f"解析 default_params 失败: {e}")

        self.support_reference_image = connector.support_reference_image
        self.support_multiple_reference_images = connector.support_multiple_reference_images
        self.reference_image_field = connector.reference_image_field or "image"
        self.reference_image_array_field = connector.reference_image_array_field
        
        logger.info(f"[GenericImageBackend] 参考图配置: reference_image_field={self.reference_image_field}, reference_image_array_field={self.reference_image_array_field}")

        headers = {}
        if connector.api_key:
            headers["Authorization"] = f"Bearer {connector.api_key}"
        if connector.base_url and "openai.com" in connector.base_url:
            headers["Content-Type"] = "application/json"

        base_url = connector.base_url or ""
        if base_url:
            base_url = base_url.rstrip("/")

        # `trust_env=False`：不继承系统代理。理由与 LLM 侧同（见 llm/generic.py）——
        # httpx 默认会读系统代理（Windows 含注册表 WinINET），而这些 client 是长命的，
        # 启动时代理开着就被固化，代理一关则全部生成失败且报错无法定位。
        self.client = httpx.AsyncClient(
            base_url=base_url,
            headers=headers,
            timeout=connector.timeout,
            follow_redirects=True,
            max_redirects=5,
            trust_env=False,
        )

        logger.info(f"✅ 初始化 GenericImageBackend: {self.name} (model={self.model})")

    @property
    def name(self) -> str:
        return self._name

    @property
    def model(self) -> str:
        return self._model

    @property
    def capabilities(self) -> set:
        return set(infer_image_connector_capabilities(self.connector))

    async def generate(self, req: ImageGenerationRequest) -> ImageGenerationResult:
        # 诊断信息要在 try 之前初始化：参考图归一（_resolve_reference_inputs）可能在发请求前就失败，
        # 如果这时候还没绑定 diagnostics，except 里引用它会抛 UnboundLocalError，
        # 把真正的原因（比如「素材文件不存在」）盖成一句看不懂的变量错误。
        diagnostics: dict = {
            "provider_name": self.name,
            "model_alias": self.model,
            "request_body": None,        # 实际发到供应商的请求体（已脱敏截断）
            "request_endpoint": "",       # 完整 URL
            "response_status": None,      # HTTP 状态码
            "response_excerpt": "",       # 响应摘要（截断）
            "attempts": 0,                # 重试次数
        }
        try:
            # 参考图先归一（data URL / 素材路径 / 公网 URL → 供应商能收的形态）。
            # 失败语义由 MediaInputError 带出，避免落到供应商的 400。
            await self._resolve_reference_inputs(req)
            params = self._prepare_params(req)
            request_body = self._render_request(params)

            def truncate_base64(obj, max_len=200):
                if isinstance(obj, dict):
                    return {k: truncate_base64(v, max_len) for k, v in obj.items()}
                elif isinstance(obj, list):
                    return [truncate_base64(item, max_len) for item in obj]
                elif isinstance(obj, str) and len(obj) > max_len and ("data:image" in obj or len(obj) > 500):
                    return f"{obj[:max_len]}... (base64 已截断，总长度 {len(obj)})"
                return obj

            safe_request_body = truncate_base64(request_body, 200)
            logger.info(f"[GENERIC IMAGE] 请求体: {json.dumps(safe_request_body, ensure_ascii=False)}")
            # 实际发给大模型供应商的请求体（已脱敏截断），供事件日志「调用详情」使用
            diagnostics["request_body"] = safe_request_body

            final_url = self.connector.base_url or ""
            if final_url:
                final_url = final_url.rstrip("/")
            # 拼接 api_endpoint（如果有配置）
            api_endpoint = (self.connector.api_endpoint or "").strip()
            if api_endpoint:
                if not api_endpoint.startswith("/"):
                    api_endpoint = "/" + api_endpoint
                final_url = final_url + api_endpoint
            diagnostics["request_endpoint"] = final_url

            max_retries = 3
            response = None
            # 异步模式额外请求头（如 ModelScope 的 X-ModelScope-Async-Mode）
            extra_headers = self.async_config.get("request_headers", {}) or {}
            # multipart 参考图只取决于图片本身是否可取，与网络重试无关；
            # 放在重试循环外，避免图片不可用时重复下载三次。
            requires_reference = bool(
                getattr(req, "source_image", None) or getattr(req, "reference_images", None)
            )
            try:
                multipart_payload = self._build_multipart_payload(
                    request_body, require_image=requires_reference
                )
            except ValueError as e:
                logger.error("[GenericImageBackend] multipart 参考图不可用: %s", e)
                raise
            for attempt in range(max_retries):
                try:
                    diagnostics["attempts"] = attempt + 1
                    logger.info(f"[GenericImageBackend] 发送请求到 {final_url} (尝试 {attempt + 1}/{max_retries})")
                    headers = {
                        "Authorization": f"Bearer {self.connector.api_key}",
                        **extra_headers,
                    }
                    if multipart_payload is None:
                        headers["Content-Type"] = "application/json"
                    # 记录脱敏后的请求头（密钥只保留前缀+长度），供事件日志「请求头」查看
                    diagnostics["request_headers"] = {
                        str(k): _redact_header_value(v)
                        if str(k).lower() in _SENSITIVE_HEADER_KEYS
                        else (str(v)[:200] + "…(truncated)" if len(str(v)) > 200 else str(v))
                        for k, v in headers.items()
                    }
                    temp_client = httpx.AsyncClient(
                        headers=headers,
                        timeout=self.connector.timeout,
                        follow_redirects=True,
                        max_redirects=5,
                        trust_env=False,
                    )
                    if multipart_payload is None:
                        response = await temp_client.post(final_url, json=request_body)
                    else:
                        response = await temp_client.post(
                            final_url,
                            data=multipart_payload["data"],
                            files=multipart_payload["files"],
                        )
                    await temp_client.aclose()

                    try:
                        resp_json = response.json()
                        safe_resp = truncate_base64(resp_json, 200)
                        logger.info(f"[GENERIC IMAGE] 响应状态码: {response.status_code}, 内容: {json.dumps(safe_resp, ensure_ascii=False)}")
                        diagnostics["response_status"] = response.status_code
                        diagnostics["response_excerpt"] = safe_resp
                    except Exception:
                        logger.info(f"[GENERIC IMAGE] 响应状态码: {response.status_code}, 内容: {response.text[:500]}")
                        diagnostics["response_status"] = response.status_code
                        diagnostics["response_excerpt"] = response.text[:500]

                    if response.status_code in [200, 201, 202]:
                        break
                    if response.status_code == 400:
                        break
                except Exception as e:
                    logger.warning(f"请求异常 (尝试 {attempt + 1}/{max_retries}): {e}")
                    if attempt == max_retries - 1:
                        raise
                    import asyncio
                    await asyncio.sleep(2 ** attempt)

            # 判断是否需要异步轮询
            if self._async_mode:
                task_result = await self._handle_async_response(response, final_url)
                if task_result is not None:
                    # 异步响应：可能是 pending 任务，也可能首次响应已经完成
                    parsed = task_result
                else:
                    # 同步完成或非异步响应，走正常解析
                    parsed = self._parse_response(response)
            else:
                parsed = self._parse_response(response)

            result = parsed
            call_cost = self.connector.price_per_call if self.connector.price_per_call is not None else result.get("cost", 0.0)
            self._update_usage(call_cost)
            
            actual_model = params.get("model", self.model)

            if result.get("task_id") and result.get("status") == "pending":
                return ImageGenerationResult(
                    success=True,
                    task_id=result.get("task_id", ""),
                    cost=result.get("cost", 0.0),
                    provider=self.name,
                    model=actual_model,
                    status="pending",
                    progress=result.get("progress", 0.0),
                    error=result.get("error"),
                    diagnostics=diagnostics,
                )

            local_path = None
            image_url = result.get("url")
            image_urls = result.get("urls", []) or []
            all_local_paths = []

            if result.get("format") == "base64":
                preview_urls = []
                output_format = result.get("output_format") or "png"
                for idx, b64_data in enumerate(image_urls):
                    path = self._save_base64_image(
                        b64_data=b64_data,
                        prompt=req.prompt,
                        index=idx,
                        output_format=output_format,
                    )
                    if path:
                        path_str = str(path)
                        all_local_paths.append(path_str)
                        preview_urls.append(self._local_file_url(path_str))
                        if local_path is None:
                            local_path = path_str

                image_url = preview_urls[0] if preview_urls else None
                image_urls = preview_urls
                if result.get("success") and not all_local_paths:
                    result["success"] = False
                    result["error"] = "base64 image save failed"
            else:
                if image_url:
                    downloaded_path = await self._download_image(image_url, req.prompt)
                    if downloaded_path:
                        local_path = str(downloaded_path)
                        all_local_paths.append(str(downloaded_path))

                for idx, url in enumerate(image_urls):
                    if url != image_url and url:
                        path = await self._download_image(url, f"{req.prompt}_{idx}")
                        if path:
                            all_local_paths.append(str(path))

            return ImageGenerationResult(
                success=result.get("success", False),
                url=image_url,
                urls=image_urls,
                local_path=local_path,
                all_local_paths=all_local_paths,
                cost=result.get("cost", 0.0),
                provider=self.name,
                model=actual_model,
                task_id=result.get("task_id", ""),
                status=result.get("status", "done" if result.get("success", False) else "error"),
                progress=result.get("progress", 100.0 if result.get("success", False) else 0.0),
                error=result.get("error"),
                diagnostics=diagnostics,
            )

        except Exception as e:
            logger.error(f"图像生成失败: {e}")
            import traceback
            logger.error(traceback.format_exc())
            return ImageGenerationResult(
                success=False, error=str(e),
                provider=self.name, model=self.model,
                diagnostics=diagnostics,
            )

    # -------------------------------------------------------------------------
    # 异步轮询支持（ModelScope 等先返回 task_id 再轮询结果的 API）
    # -------------------------------------------------------------------------

    def _has_async_response(self, data: dict) -> str | None:
        """检测响应是否包含异步任务 task_id。

        返回 task_id（有异步任务）或 None（无异步任务/同步完成）。
        如果 status 已经是终态（done/failed），仍返回 task_id，由调用方判断。
        """
        task_id_path = self.async_config.get("task_id_path", "")
        if not task_id_path:
            return None
        task_id = self._extract_single_jsonpath(data, task_id_path)
        return task_id if task_id else None

    def _is_async_done(self, data: dict) -> bool:
        """检查异步任务是否已完成。"""
        status_path = self.async_config.get("status_path", "")
        done_value = self.async_config.get("done_value", "SUCCEED")
        if not status_path:
            return False
        status = self._extract_single_jsonpath(data, status_path)
        return status is not None and str(status).upper() == str(done_value).upper()

    def _is_async_failed(self, data: dict) -> str | None:
        """检查异步任务是否失败，返回错误信息。"""
        status_path = self.async_config.get("status_path", "")
        failed_value = self.async_config.get("failed_value", "FAILED")
        if not status_path:
            return None
        status = self._extract_single_jsonpath(data, status_path)
        if status is not None and str(status).upper() == str(failed_value).upper():
            return self._extract_async_error(data)
        return None

    def _extract_async_error(self, data: dict) -> str:
        """从异步任务响应中提取失败原因。"""
        error_path = self.async_config.get("error_path", "")
        if error_path:
            value = self._extract_single_jsonpath(data, error_path)
            if value:
                return str(value)
        for key in ("message", "error", "error_message", "err_msg"):
            value = data.get(key)
            if value:
                return str(value)
        return "任务失败"

    def _extract_async_images(self, data: dict) -> list[str]:
        """从异步任务完成响应中提取图片 URL 列表。"""
        images_path = self.async_config.get("images_path", "")
        if not images_path:
            return []
        return self._extract_by_jsonpath(data, images_path, is_list=True)

    async def _handle_async_response(
        self, response: httpx.Response, base_url: str
    ) -> dict | None:
        """
        处理首次请求的响应，如果检测到异步任务则返回任务状态。

        返回 None 表示响应不是异步任务（回退到普通 _parse_response）。
        返回 dict 表示异步任务已处理，包含 pending 任务或已完成结果。
        """
        try:
            data = response.json()
        except Exception:
            return None  # 非 JSON 响应，回退普通处理

        task_id = self._has_async_response(data)
        if not task_id:
            logger.info("[GenericImageBackend] 未检测到异步任务，按同步响应处理")
            return None

        logger.info(f"[GenericImageBackend] 检测到异步任务 task_id={task_id}")

        # 检查首次响应是否已经完成（简单 prompt 可能立即返回结果）
        if self._is_async_done(data):
            logger.info(f"[GenericImageBackend] 首次响应即完成 task_id={task_id}")
            images = self._extract_async_images(data)
            if images:
                return {
                    "success": True,
                    "url": images[0],
                    "urls": images,
                    "cost": 0.0,
                    "format": "url",
                    "task_id": task_id,
                    "status": "done",
                    "progress": 100.0,
                }
            # Some providers mark creation complete before the result payload
            # is materialized. Preserve the task for the normal polling path.
            logger.info(
                "[GenericImageBackend] completed creation response has no images; polling task_id=%s",
                task_id,
            )
            return {
                "success": True,
                "task_id": task_id,
                "status": "pending",
                "progress": 0.0,
                "cost": 0.0,
            }

        # 检查是否失败
        error_msg = self._is_async_failed(data)
        if error_msg:
            logger.error(f"[GenericImageBackend] 任务创建失败 task_id={task_id}: {error_msg}")
            return {"success": False, "error": error_msg, "task_id": task_id, "status": "error"}

        logger.info(f"[GenericImageBackend] 异步任务已创建 task_id={task_id}")
        return {
            "success": True,
            "task_id": task_id,
            "status": "pending",
            "progress": 0.0,
            "cost": 0.0,
        }

    async def poll(self, task_id: str) -> ImageGenerationResult:
        """轮询异步图像生成任务状态。

        由 generate() 内部调用，也可由 API 层直接调用供前端手动轮询。
        """
        if not self._async_mode:
            return ImageGenerationResult(
                success=False, error="当前 Backend 未启用异步模式",
                task_id=task_id, provider=self.name, model=self.model,
            )

        poll_endpoint_template = self.async_config.get("poll_endpoint", "")
        if not poll_endpoint_template:
            return ImageGenerationResult(
                success=False, error="未配置 poll_endpoint",
                task_id=task_id, provider=self.name, model=self.model,
            )

        poll_endpoint = poll_endpoint_template.replace("{task_id}", task_id)
        poll_method = self.async_config.get("poll_method", "GET").upper()
        poll_headers = self.async_config.get("poll_headers", {}) or {}

        # 拼接完整 URL
        base = (self.connector.base_url or "").rstrip("/")
        if not poll_endpoint.startswith("http"):
            poll_endpoint = poll_endpoint.lstrip("/")
            poll_url = f"{base}/{poll_endpoint}"
        else:
            poll_url = poll_endpoint

        headers = {
            "Authorization": f"Bearer {self.connector.api_key}",
            "Content-Type": "application/json",
            **poll_headers,
        }

        try:
            async with httpx.AsyncClient(
                headers=headers,
                timeout=self.connector.timeout,
                follow_redirects=True,
                trust_env=False,
            ) as client:
                if poll_method == "GET":
                    resp = await client.get(poll_url)
                elif poll_method == "POST":
                    resp = await client.post(poll_url, json={})
                else:
                    return ImageGenerationResult(
                        success=False, error=f"不支持的轮询方法: {poll_method}",
                        task_id=task_id, provider=self.name, model=self.model,
                    )

            if resp.status_code not in (200, 201, 202):
                return ImageGenerationResult(
                    success=False, error=f"轮询失败 HTTP {resp.status_code}: {resp.text[:200]}",
                    task_id=task_id, provider=self.name, model=self.model,
                )

            data = resp.json()
            logger.info(f"[GenericImageBackend] 轮询响应 task_id={task_id}: {self._truncate_debug(data)}")

            done_value = self.async_config.get("done_value", "SUCCEED")
            failed_value = self.async_config.get("failed_value", "FAILED")
            status_path = self.async_config.get("status_path", "")

            status = "pending"
            if status_path:
                raw_status = self._extract_single_jsonpath(data, status_path)
                if raw_status is not None:
                    raw_status = str(raw_status).upper()
                    if raw_status == str(done_value).upper():
                        status = "done"
                    elif raw_status == str(failed_value).upper():
                        status = "error"
                    else:
                        status = "pending"

            if status == "error":
                error_msg = self._extract_async_error(data)
                return ImageGenerationResult(
                    success=False, error=error_msg or "任务失败", status="error",
                    task_id=task_id, provider=self.name, model=self.model,
                )

            if status == "done":
                images = self._extract_async_images(data)
                url = images[0] if images else None
                local_path = None
                all_local_paths = []
                for idx, image_url in enumerate(images):
                    downloaded_path = await self._download_image(image_url, f"{task_id}_{idx}")
                    if downloaded_path:
                        path_str = str(downloaded_path)
                        all_local_paths.append(path_str)
                        if local_path is None:
                            local_path = path_str
                return ImageGenerationResult(
                    success=True,
                    url=url,
                    urls=images,
                    local_path=local_path,
                    all_local_paths=all_local_paths,
                    status="done",
                    progress=100.0,
                    task_id=task_id, provider=self.name, model=self.model,
                )

            return ImageGenerationResult(
                success=True, status="pending",
                task_id=task_id, provider=self.name, model=self.model,
            )

        except Exception as e:
            logger.error(f"[GenericImageBackend] 轮询异常 task_id={task_id}: {e}")
            return ImageGenerationResult(
                success=False, error=str(e),
                task_id=task_id, provider=self.name, model=self.model,
            )

    @staticmethod
    def _extract_single_jsonpath(data: dict, path: str) -> str | None:
        """从 JSON 中提取单个值。"""
        try:
            expr = jsonpath_parse(path)
            matches = expr.find(data)
            return str(matches[0].value) if matches else None
        except Exception:
            return None

    @staticmethod
    def _truncate_debug(obj, max_len=300) -> str:
        """截断调试输出，避免过长。"""
        s = json.dumps(obj, ensure_ascii=False)
        if len(s) > max_len:
            s = s[:max_len] + "..."
        return s

    async def health_check(self) -> bool:
        if self._async_mode:
            return True
        try:
            test_params = {"model": self.model, "prompt": "test", "n": 1}
            request_body = self._render_request(test_params)
            # 拼接 api_endpoint（如果有配置）
            api_endpoint = (self.connector.api_endpoint or "").strip()
            if api_endpoint and not api_endpoint.startswith("/"):
                api_endpoint = "/" + api_endpoint
            response = await self.client.post(api_endpoint, json=request_body)
            return response.status_code == 200
        except Exception:
            return False

    async def _resolve_reference_inputs(self, req: ImageGenerationRequest) -> None:
        """把参考图统一成目标供应商能收的形态（2026-11-27）。

        以前这里只做「http 透传 / 其余 base64」：localhost 会被当公网发出去，
        只收公网 URL 的供应商又没有任何兜底。传输方式由连接器的
        `default_params.reference_image_transport` 决定，见 services/media_inputs。
        """
        from app.services.media_inputs import reference_transport_for, resolve_reference_images

        transport = reference_transport_for(self.default_params)
        if req.source_image:
            resolved = await resolve_reference_images([req.source_image], transport=transport)
            req.source_image = resolved[0] if resolved else ""
        if req.reference_images:
            req.reference_images = await resolve_reference_images(
                req.reference_images, transport=transport
            )

    def _prepare_params(self, req: ImageGenerationRequest) -> Dict[str, Any]:
        model = getattr(req, 'model', None) or self.model or ""
        
        params = {
            "model": model,
            "prompt": req.prompt,
            **(self.default_params or {}),
        }

        if req.negative_prompt:
            params["negative_prompt"] = req.negative_prompt
        if req.size:
            params["size"] = req.size
        if getattr(req, "aspect_ratio", None):
            params["ratio"] = req.aspect_ratio
        if req.n and req.n > 0:
            params["n"] = req.n
        if req.seed is not None:
            params["seed"] = req.seed

        reference_images = []
        image_payloads = []
        image_urls = []
        if req.source_image:
            image_urls.append(req.source_image)
        if req.reference_images:
            image_urls.extend(req.reference_images)
        
        for url in image_urls:
            try:
                if str(url).startswith(("http://", "https://")):
                    # 公网 URL 直接透传（对齐视频后端）：供应商可直接使用远程链接，
                    # 无需下载转 base64，避免额外下载与失败（如 Agnes extra_body.image 支持 URL）
                    reference_images.append(url)
                    image_payloads.append(url)
                else:
                    base64_image = self._url_to_base64(url)
                    reference_images.append(base64_image)
                    image_payloads.append(base64_image)
            except Exception as e:
                logger.warning(f"[GenericImageBackend] 转换参考图失败: {e}")
        
        if reference_images:
            params["reference_images"] = reference_images
            params["reference_image_base64"] = reference_images[0]
            params["reference_image_url"] = image_payloads[0]
            params["reference_image_urls"] = image_payloads
            params["images"] = [{"image_url": image} for image in image_payloads]
            params["reference_image_field"] = self.reference_image_field
            params.setdefault("response_format", "b64_json")
        # 遮罩原样透传：必须与 image 同尺寸，压缩/重编码有改尺寸的风险，
        # 而且供应商吃的就是 data URI。是否支持由供应商决定（不支持的会忽略或报错）。
        if getattr(req, "mask", ""):
            params["mask"] = req.mask

        raw_size = params.get("size")
        params = self._apply_parameter_transforms(params)
        if raw_size != params.get("size") or self.parameter_transforms:
            logger.info(
                "[GenericImageBackend] size 参数诊断 | provider=%s | model=%s | req_size=%s | params_size=%s | transforms=%s",
                self.name,
                model,
                raw_size,
                params.get("size"),
                self.parameter_transforms,
            )
        return params

    def _url_to_base64(self, url_or_path: str) -> str:
        import base64
        from pathlib import Path
        
        if url_or_path.startswith('data:'):
            try:
                header, payload = url_or_path.split(',', 1)
                content_type = header.split(';', 1)[0].replace('data:', '') or 'image/png'
                return self._image_bytes_to_data_url(base64.b64decode(payload), content_type)
            except Exception as e:
                logger.warning('[GenericImageBackend] data URL 参考图压缩失败，使用原始 data URL: %s', e)
                return url_or_path
        
        if url_or_path.startswith('/api/') or url_or_path.startswith('api/'):
            # 平台内部地址指向本机文件，直接读取，不再走 HTTP 回环下载
            local_file = resolve_asset_file_from_url(url_or_path)
            if local_file is not None:
                data = local_file.read_bytes()
                content_type = mimetypes.guess_type(str(local_file))[0] or 'image/png'
                return self._image_bytes_to_data_url(data, content_type)
            try:
                import httpx, os
                base_url = os.environ.get('BASE_URL', 'http://127.0.0.1:8000')
                full_url = f"{base_url.rstrip('/')}/{url_or_path.lstrip('/')}" if not url_or_path.startswith('http') else url_or_path
                with httpx.Client(timeout=30.0, follow_redirects=True) as client:
                    response = client.get(full_url)
                    response.raise_for_status()
                    data = response.content
                content_type = response.headers.get('content-type', 'image/png')
                return self._image_bytes_to_data_url(data, content_type)
            except Exception as e:
                raise ValueError(f"通过代理下载图片失败: {e}")
        
        if url_or_path.startswith('/') or url_or_path.startswith('.') or Path(url_or_path).is_absolute():
            file_path = Path(url_or_path)
            if file_path.exists():
                with open(file_path, 'rb') as f:
                    data = f.read()
                ext = file_path.suffix.lower().lstrip('.')
                mime = {'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png', 'gif': 'image/gif', 'webp': 'image/webp'}.get(ext, 'image/png')
                return self._image_bytes_to_data_url(data, mime)
        
        if url_or_path.startswith('http://') or url_or_path.startswith('https://'):
            try:
                import httpx
                with httpx.Client(timeout=30.0, follow_redirects=True) as client:
                    response = client.get(url_or_path)
                    response.raise_for_status()
                    data = response.content
                content_type = response.headers.get('content-type', 'image/png')
                return self._image_bytes_to_data_url(data, content_type)
            except Exception as e:
                raise

        # 存储路径兜底：`asset_representations.file_path` 存的是**相对项目根**的路径
        # （形如 `backend/app/storage/images/x.png`），而本进程 CWD 通常是 `backend/`。
        # 这类路径不以 `/` 或 `.` 开头、也不是绝对路径，上面几个分支全都不会命中，
        # 最终落到下面那句「不支持的图片格式」——而项目视觉基准与素材库参考图
        # 恰恰就是这个形态，于是参考图被**静默丢弃**、退化成文生图（画风一致性失效，
        # 日志里只有一条 warning，看起来像"出图正常"）。
        # 这里用仓库统一的 resolve_storage_path 按**项目根**解析，而不是按 CWD——
        # `to_storage_path` 的文档字符串里已明确记录过这一类拼错路径的坑。
        try:
            storage_file = resolve_storage_path(url_or_path)
            if storage_file.is_file():
                mime = mimetypes.guess_type(str(storage_file))[0] or 'image/png'
                return self._image_bytes_to_data_url(storage_file.read_bytes(), mime)
        except Exception as e:
            logger.debug('[GenericImageBackend] 存储路径解析未命中 %s: %s', url_or_path, e)

        raise ValueError(f"不支持的图片格式: {url_or_path}")

    def _image_bytes_to_data_url(self, data: bytes, content_type: str = "image/png") -> str:
        """Encode reference images as compact data URLs for JSON image-edit APIs."""
        max_side = int(self.default_params.get("reference_image_max_side") or 1536)
        quality = int(self.default_params.get("reference_image_quality") or 88)
        if max_side <= 0:
            return f"data:{content_type};base64,{base64.b64encode(data).decode()}"

        try:
            from PIL import Image

            with Image.open(io.BytesIO(data)) as image:
                image.load()
                original_size = image.size
                if max(original_size) > max_side:
                    image.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)

                if image.mode in {"RGBA", "LA", "P"}:
                    rgba_image = image.convert("RGBA")
                    background = Image.new("RGB", rgba_image.size, (255, 255, 255))
                    background.paste(rgba_image, mask=rgba_image.getchannel("A"))
                    image = background
                elif image.mode != "RGB":
                    image = image.convert("RGB")

                output = io.BytesIO()
                image.save(output, format="JPEG", quality=quality, optimize=True)
                encoded_bytes = output.getvalue()
                if len(encoded_bytes) < len(data):
                    logger.info(
                        "[GenericImageBackend] 参考图已压缩 | original=%s bytes | encoded=%s bytes | size=%s->%s",
                        len(data),
                        len(encoded_bytes),
                        original_size,
                        image.size,
                    )
                    return f"data:image/jpeg;base64,{base64.b64encode(encoded_bytes).decode()}"
        except Exception as e:
            logger.warning("[GenericImageBackend] 参考图压缩失败，使用原始图片: %s", e)

        return f"data:{content_type};base64,{base64.b64encode(data).decode()}"

    def _apply_parameter_transforms(self, params: Dict[str, Any]) -> Dict[str, Any]:
        if not self.parameter_transforms:
            return params
        transformed = params.copy()
        for key, transform_template in self.parameter_transforms.items():
            if key in transformed:
                template = Template(transform_template)
                transformed[key] = template.render(**params)
        return transformed

    def _build_multipart_payload(
        self,
        request_body: Dict[str, Any],
        require_image: bool = False,
    ) -> dict | None:
        """构造 multipart 请求载荷。

        Args:
            request_body: 渲染后的请求体
            require_image: 是否强制要求参考图文件。图生图为 True，一张参考图
                都没有时直接失败，避免发出网关会以 images[].image_url is required 拒绝的空请求

        Raises:
            ValueError: 要求参考图但没有一张可用时
        """
        content_type = str(self.default_params.get("request_content_type") or "").lower()
        if content_type != "multipart":
            return None

        image_field = str(self.default_params.get("multipart_image_field") or "image")
        image_value = request_body.get(image_field) or request_body.get("image")
        image_values = image_value if isinstance(image_value, list) else ([image_value] if image_value else [])
        if not image_values:
            images = request_body.get("images")
            if isinstance(images, list) and images:
                first = images[0]
                if isinstance(first, dict):
                    image_value = first.get("image_url") or first.get("url") or first.get("image")
                elif isinstance(first, str):
                    image_value = first
                if image_value:
                    image_values = image_value if isinstance(image_value, list) else [image_value]
        if not image_values:
            if require_image:
                raise ValueError(
                    "图生图请求没有可用参考图：参考图下载或解码失败，"
                    "请检查图片地址是否可访问，或在生图面板重新选择参考图"
                )
            return None
        files = []
        failed: list[str] = []
        for image_value in image_values:
            if not isinstance(image_value, str):
                failed.append(repr(image_value)[:80])
                continue
            try:
                if image_value.startswith(("http://", "https://", "/api/", "api/")):
                    # multipart 图生图必须提交真实文件字段：网关不会替客户端抓取 URL，
                    # 因此远程地址和平台内部路径都要先下载成字节再作为重复字段上传。
                    downloaded = self._download_multipart_image(image_value)
                    if downloaded is None:
                        failed.append(image_value[:80])
                        continue
                    files.append((image_field, downloaded))
                else:
                    file_bytes, file_name, mime_type = self._decode_multipart_image(image_value)
                    files.append((image_field, (file_name, file_bytes, mime_type)))
            except Exception as e:
                failed.append(f"{image_value[:60]} -> {e}")
        if not files:
            raise ValueError(
                "multipart 图生图缺少可用参考图文件（远程地址下载失败或格式不支持）: " + "; ".join(failed)
            )
        if failed:
            logger.warning("[GenericImageBackend] 部分参考图未进入 multipart 请求: %s", failed)
        data = {
            key: str(value)
            for key, value in request_body.items()
            if key not in {image_field, "image", "images"} and value is not None
        }
        return {
            "data": data,
            "files": files,
        }

    def _decode_multipart_image(self, image_value: str) -> tuple[bytes, str, str]:
        if image_value.startswith("data:"):
            header, payload = image_value.split(",", 1)
            mime_type = header.split(";", 1)[0].replace("data:", "") or "image/png"
            ext = self._ext_from_output_format(mime_type)
            return base64.b64decode(payload), f"image{ext}", mime_type

        path = Path(image_value)
        if path.exists():
            mime_type = mimetypes.guess_type(str(path))[0] or "image/png"
            return path.read_bytes(), path.name, mime_type

        raise ValueError(f"Multipart image value must be a data URL or local path: {image_value[:80]}")

    def _download_multipart_image(self, url: str, timeout: float = 30.0) -> tuple[bytes, str, str] | None:
        """把远程或平台内部图片地址下载为 multipart 文件字节。

        multipart 图生图要求提交真实文件字段，网关不会替客户端抓取 URL，
        所以公网地址和 `/api/...` 内部路径都要先下载再上传。

        Args:
            url: 图片地址，支持 http(s) 绝对地址与 `/api/...` 平台内部路径
            timeout: 下载超时秒数

        Returns:
            tuple[str, bytes, str] | None: (文件名, 文件字节, MIME 类型)，下载失败返回 None
        """
        import os
        from urllib.parse import urlparse

        import httpx

        # 平台内部地址指向本机文件，直接读取，不再走 HTTP 回环下载
        local_file = resolve_asset_file_from_url(url)
        if local_file is not None:
            content = local_file.read_bytes()
            mime_type = mimetypes.guess_type(str(local_file))[0] or "image/png"
            return local_file.name, content, mime_type

        full_url = url
        if url.startswith(("api/", "/api/")):
            base_url = os.environ.get("BASE_URL", "http://localhost:8000")
            full_url = f"{base_url.rstrip('/')}/{url.lstrip('/')}"

        try:
            with httpx.Client(timeout=timeout, follow_redirects=True) as client:
                response = client.get(full_url)
                response.raise_for_status()
            content = response.content
            mime_type = (response.headers.get("content-type") or "image/png").split(";")[0].strip() or "image/png"
        except Exception as e:
            logger.warning("[GenericImageBackend] 下载 multipart 参考图失败: %s", e)
            return None

        if not content:
            logger.warning("[GenericImageBackend] 下载 multipart 参考图为空: %s", full_url)
            return None

        file_name = Path(urlparse(full_url).path).name or f"image{self._ext_from_output_format(mime_type)}"
        # 返回顺序与 httpx 的 files 元组一致：(文件名, 字节, MIME)
        return file_name, content, mime_type

    def _render_request(self, params: Dict[str, Any]) -> Dict[str, Any]:
        if not self.request_template:
            if params.get("reference_images") and len(params.get("reference_images", [])) > 0:
                # 2026-12-12：多张必须整组发出。原先只取 [0]，「主体 + 参考素材」会退化成
                # 「只有主体」，模型压根没拿到要照画的图 —— 表现为「换了但不像」「参考图不生效」。
                # 顺序约定：主体（source_image）在前，参考素材在后（见 _prepare_params）。
                params["image"] = list(params["reference_images"])
            return params

        template_params = self._build_template_params(params)
        rendered = self.request_template.render(**template_params)
        try:
            request_body = json.loads(rendered)
        except json.JSONDecodeError as e:
            safe_params = {
                **template_params,
                **{key: self._json_string_escape(value) if isinstance(value, str) else value for key, value in params.items()},
            }
            safe_rendered = self.request_template.render(**safe_params)
            try:
                request_body = json.loads(safe_rendered)
                logger.warning(
                    "[GenericImageBackend] request_template used raw string interpolation; "
                    "retried with JSON-escaped string params. Prefer {{ prompt_json }} in connector templates."
                )
            except json.JSONDecodeError:
                logger.error(f"请求模板渲染失败: {e}")
                logger.debug("[GenericImageBackend] invalid rendered template preview: %s", rendered[:1000])
                raise

        param_mapping = {
            "size": self.default_params.get("size_param", "size"),
            "seed": self.default_params.get("seed_param", "seed"),
            "n": self.default_params.get("n_param", "n"),
            "negative_prompt": self.default_params.get("negative_prompt_param", "negative_prompt"),
        }
        for internal_key, api_key in param_mapping.items():
            if internal_key in params and params[internal_key] and api_key not in request_body:
                request_body[api_key] = params[internal_key]

        if params.get("size") or request_body.get(param_mapping["size"]):
            logger.info(
                "[GenericImageBackend] request size 诊断 | provider=%s | params_size=%s | body_key=%s | body_size=%s",
                self.name,
                params.get("size"),
                param_mapping["size"],
                request_body.get(param_mapping["size"]),
            )

        reference_images = params.get("reference_images", [])
        if reference_images:
            is_multipart = str(self.default_params.get("request_content_type") or "").lower() == "multipart"
            if is_multipart:
                # 网关把重复提交的 image 字段按顺序解释为图 1、图 2……；
                # 连接器声明不支持多图时只提交第一张，避免网关按多图处理或报错。
                multipart_images = (
                    reference_images if self.support_multiple_reference_images else reference_images[:1]
                )
                request_body[self.reference_image_field or "image"] = multipart_images
            if not is_multipart and self.reference_image_array_field:
                path_parts = self.reference_image_array_field.split(".")
                if len(path_parts) == 1:
                    existing_value = request_body.get(self.reference_image_array_field)
                    if not self._has_reference_image_value(existing_value):
                        request_body[self.reference_image_array_field] = reference_images
                else:
                    current = request_body
                    for part in path_parts[:-1]:
                        if part not in current:
                            current[part] = {}
                        elif not isinstance(current[part], dict):
                            break
                        current = current[part]
                    else:
                        existing_value = current.get(path_parts[-1])
                        if not self._has_reference_image_value(existing_value):
                            current[path_parts[-1]] = reference_images
            elif self.reference_image_field:
                reference_image_field = params.get("reference_image_field", self.reference_image_field)
                field_names = [f.strip() for f in reference_image_field.split(",")]
                image_field_mapping = [(field_names[i] if i < len(field_names) else field_names[-1], img) for i, img in enumerate(reference_images)]
                self._replace_reference_image_placeholders(request_body, image_field_mapping)
            should_add_legacy_image = not self.reference_image_array_field and not self._has_reference_image_value(request_body.get("images"))
            if reference_images and should_add_legacy_image and ("image" not in request_body or not request_body["image"]):
                request_body["image"] = reference_images[0]

        # 遮罩（2026-12-12）：模板里通常不会写 mask，param_mapping 也不覆盖它，
        # 不在这里补就会静默丢掉（供应商收到的是无遮罩的整图编辑）。
        if params.get("mask") and "mask" not in request_body:
            request_body["mask"] = params["mask"]

        return request_body

    def _has_reference_image_value(self, value: Any) -> bool:
        if value is None:
            return False
        if isinstance(value, str):
            return bool(value.strip())
        if isinstance(value, list):
            if not value:
                return False
            return any(self._has_reference_image_value(item) for item in value)
        if isinstance(value, dict):
            if not value:
                return False
            return any(self._has_reference_image_value(item) for item in value.values())
        return True

    def _build_template_params(self, params: Dict[str, Any]) -> Dict[str, Any]:
        template_params = dict(params)
        for key, value in params.items():
            template_params[f"{key}_json"] = json.dumps(value, ensure_ascii=False)
            if isinstance(value, str):
                template_params[f"{key}_json_str"] = self._json_string_escape(value)
        return template_params

    @staticmethod
    def _json_string_escape(value: str) -> str:
        return json.dumps(value or "", ensure_ascii=False)[1:-1]

    def _replace_reference_image_placeholders(self, obj: Any, image_field_mapping: list, replaced_by_field: dict = None) -> dict:
        if replaced_by_field is None:
            replaced_by_field = {}
        if isinstance(obj, dict):
            for key, value in obj.items():
                for field_name, base64_image in image_field_mapping:
                    if key == field_name and isinstance(value, str) and value == "":
                        used_count = replaced_by_field.get(field_name, 0)
                        if used_count < len([f for f, _ in image_field_mapping if f == field_name]):
                            obj[key] = base64_image
                            replaced_by_field[field_name] = used_count + 1
                            break
                if isinstance(value, (dict, list)):
                    self._replace_reference_image_placeholders(value, image_field_mapping, replaced_by_field)
        elif isinstance(obj, list):
            for item in obj:
                self._replace_reference_image_placeholders(item, image_field_mapping, replaced_by_field)
        return replaced_by_field

    def _parse_response(self, response: httpx.Response) -> Dict[str, Any]:
        if response.status_code not in (200, 201, 202):
            error_msg = self._extract_error(response)
            return {"success": False, "error": f"HTTP {response.status_code}: {error_msg}"}
        try:
            data = response.json()
        except Exception:
            return {"success": False, "error": "响应不是有效的 JSON"}

        images_path = self.response_config.get("images_path", "$.data[*].url")
        response_format = self.response_config.get("response_format", "url")
        output_format = self.response_config.get("output_format") or data.get("output_format") or "png"
        
        if response_format == "base64":
            b64_data = self._extract_by_jsonpath(data, images_path, is_list=True)
            if not b64_data:
                b64_path = self.response_config.get("base64_images_path", "$.data[*].b64_json")
                if b64_path != images_path:
                    b64_data = self._extract_by_jsonpath(data, b64_path, is_list=True)
            if not b64_data:
                return {"success": False, "error": "未能从响应中提取 base64 图像数据"}
            return {
                "success": True,
                "url": None,
                "urls": b64_data,
                "cost": 0.0,
                "format": "base64",
                "output_format": output_format,
            }
        else:
            urls = self._extract_by_jsonpath(data, images_path, is_list=True)
            if urls:
                return {"success": True, "url": urls[0], "urls": urls, "cost": 0.0, "format": "url"}

            b64_path = self.response_config.get("base64_images_path", "$.data[*].b64_json")
            b64_data = self._extract_by_jsonpath(data, b64_path, is_list=True)
            if b64_data:
                return {
                    "success": True,
                    "url": None,
                    "urls": b64_data,
                    "cost": 0.0,
                    "format": "base64",
                    "output_format": output_format,
                }
            if not urls:
                return {"success": False, "error": "未能从响应中提取图像 URL"}
            return {"success": True, "url": urls[0], "urls": urls, "cost": 0.0, "format": "url"}

    def _extract_error(self, response: httpx.Response) -> str:
        error_path = self.response_config.get("error_path")
        if not error_path:
            return response.text[:200]
        try:
            data = response.json()
            return self._extract_by_jsonpath(data, error_path, is_list=False)
        except Exception:
            return response.text[:200]

    def _extract_by_jsonpath(self, data: Any, path: str, is_list: bool = False):
        try:
            expr = jsonpath_parse(path)
            matches = expr.find(data)
            if is_list:
                return [match.value for match in matches]
            else:
                return matches[0].value if matches else None
        except Exception as e:
            logger.error(f"JSONPath 解析失败: {path}, 错误: {e}")
            return None

    def _update_usage(self, cost: float = 0.0):
        try:
            from app.db.database import get_session
            db_session = next(get_session())
            from app.db.models.ai_connector import AIConnector
            fresh_conn = db_session.query(AIConnector).filter(AIConnector.id == self.connector.id).first()
            if fresh_conn:
                fresh_conn.last_used = __import__("datetime").datetime.now(__import__("datetime").timezone.utc)
                fresh_conn.usage_count += 1
                fresh_conn.total_cost += cost
                db_session.add(fresh_conn)
                db_session.commit()
                logger.info(f"[GenericImageBackend] 已更新使用统计 | id={fresh_conn.id} | 次数+1 | 本次花费={cost} | 累计总花费={fresh_conn.total_cost}")
        except Exception as e:
            logger.error(f"更新使用统计失败: {e}")

    def _save_base64_image(
        self,
        b64_data: str,
        prompt: str,
        index: int = 0,
        output_format: str = "png",
    ) -> Optional[Path]:
        try:
            backend_dir = Path(__file__).parent.parent.parent.parent.parent
            save_dir = backend_dir / "storage" / "images"
            save_dir.mkdir(parents=True, exist_ok=True)

            ext = self._ext_from_output_format(output_format)
            data = b64_data
            if b64_data.startswith("data:"):
                header, data = b64_data.split(",", 1)
                mime_type = header.split(";")[0].replace("data:", "") or ""
                ext = self._ext_from_output_format(mime_type)

            timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            safe_prompt = "".join(c for c in prompt[:20] if c.isalnum() or c in " -_").strip().replace(" ", "_") or "image"
            filename = f"{timestamp}_{safe_prompt}_{index}{ext}"
            local_path = save_dir / filename
            local_path.write_bytes(base64.b64decode(data))
            logger.info(f"base64 图片已保存到本地: {local_path}")
            return local_path
        except Exception as e:
            logger.error(f"保存 base64 图片失败: {e}")
            return None

    @staticmethod
    def _ext_from_output_format(output_format: str) -> str:
        value = (output_format or "png").strip().lower()
        if "/" in value:
            guessed = mimetypes.guess_extension(value)
            if guessed:
                return ".jpg" if guessed == ".jpe" else guessed
            value = value.split("/", 1)[1]
        value = value.lstrip(".")
        if value == "jpeg":
            value = "jpg"
        if value not in {"png", "jpg", "webp", "gif"}:
            value = "png"
        return f".{value}"

    @staticmethod
    def _local_file_url(path: str) -> str:
        from app.services.asset_file_resolver import to_asset_download_url

        return to_asset_download_url(path)

    async def _download_image(self, url: str, prompt: str) -> Optional[Path]:
        try:
            backend_dir = Path(__file__).parent.parent.parent.parent.parent
            save_dir = backend_dir / "storage" / "images"
            save_dir.mkdir(parents=True, exist_ok=True)
            
            timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            safe_prompt = "".join(c for c in prompt[:20] if c.isalnum() or c in " -_").strip() or "image"
            
            ext = ".png"
            if url.lower().endswith(".jpg") or url.lower().endswith(".jpeg"):
                ext = ".jpg"
            elif url.lower().endswith(".webp"):
                ext = ".webp"
            elif url.lower().endswith(".gif"):
                ext = ".gif"
            
            filename = f"{timestamp}_{safe_prompt}{ext}"
            local_path = save_dir / filename
            
            async with httpx.AsyncClient(timeout=self.connector.timeout, follow_redirects=True, trust_env=False) as temp_download_client:
                response = await temp_download_client.get(url)
                response.raise_for_status()
                with open(local_path, "wb") as f:
                    f.write(response.content)
            
            logger.info(f"图片已保存到本地: {local_path}")
            return local_path
            
        except Exception as e:
            logger.error(f"下载图片失败: {e}")
            return None
