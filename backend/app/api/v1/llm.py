"""
YLCraft — LLM API

POST /api/v1/llm/chat — 通用 LLM 对话接口
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, HTTPException, Depends
from pydantic import BaseModel

from app.core.external_api_auth import optional_external_api_key
from app.db.models.external_api_key import ExternalApiKey
from app.services.ai import get_ai_service, AIService
from app.services.ai.service import ai_call_context
from app.services.ai.types import LLMMessage

router = APIRouter()
logger = logging.getLogger("ylcraft.llm")


class ChatRequest(BaseModel):
    messages: list[dict]
    model: str | None = None
    temperature: float | None = None
    max_tokens: int | None = None
    provider: str | None = None
    log_scene: str | None = None
    log_ref_id: str | None = None
    log_stage: str | None = None
    log_request: dict | None = None


def _messages_without_inline_images(messages: list[dict]) -> list[dict]:
    """日志 / 重发负载里不留 data URL 本体。

    反推提示词、看图这类调用会把整张图 base64 塞进消息（一张 1MB 图约 150 万字符），
    而本接口对同一份 `messages` 会写三处：事件 retry_payload、生成日志 prompt 与
    request_json —— 一次调用就是 4MB+，几十次就能把日志表撑爆，排查时也读不出来。

    只替换 `image_url.url` 里的 data URL，文本一字不动；代价是这类调用的「重发」
    会退化成纯文本请求（图片无法从日志还原，原图在画布里仍有）。
    """

    def shrink_content(content: object) -> object:
        if not isinstance(content, list):
            return content
        parts: list[object] = []
        for part in content:
            if isinstance(part, dict) and isinstance(part.get("image_url"), dict):
                image = dict(part["image_url"])  # type: ignore[arg-type]
                url = image.get("url")
                if isinstance(url, str) and url.startswith("data:"):
                    image["url"] = f"[data-url trimmed, {len(url)} chars]"
                parts.append({**part, "image_url": image})
            else:
                parts.append(part)
        return parts

    return [
        {**message, "content": shrink_content(message.get("content"))}
        if isinstance(message, dict)
        else message
        for message in messages
    ]


class ChatResponse(BaseModel):
    success: bool
    content: str = ""
    usage: dict | None = None
    error: str | None = None


class BackendInfo(BaseModel):
    name: str
    provider: str = ""
    provider_label: str = ""
    model: str
    available_models: list[str] = []
    support_vision_input: bool = False


class BackendsResponse(BaseModel):
    success: bool
    backends: list[BackendInfo] = []


@router.get("/backends", response_model=BackendsResponse, summary="获取可用的 LLM 后端列表")
async def list_llm_backends():
    """
    获取所有可用的 LLM 后端及其支持的模型列表。
    从数据库 AIConnector 表读取。
    """
    from app.db.database import SessionLocal
    manager = get_ai_service()

    try:
        with SessionLocal() as db_session:
            try:
                if not manager.is_loaded():
                    from pathlib import Path
                    config_path = Path(__file__).parent.parent.parent.parent / "config" / "providers.yaml"
                    AIService.initialize(str(config_path), session=db_session)
                    logger.info("AIService reinitialized from /llm/backends endpoint")
            except Exception as e:
                logger.warning(f"Reinitializing manager failed: {e}")

            from app.db.models.ai_connector import AIConnector
            connectors = db_session.query(AIConnector).filter(
                AIConnector.is_active == True,
                AIConnector.provider_type == 'llm'
            ).all()

            backends = []
            for conn in connectors:
                try:
                    name = conn.name
                    model = conn.default_model or ''
                    provider = conn.provider or ''

                    # provider_label 映射
                    provider_labels = {
                        "openai": "OpenAI",
                        "siliconflow": "硅基流动",
                        "gemini": "Google Gemini",
                        "generic": "通用配置",
                    }
                    provider_label = provider_labels.get(provider, provider)

                    available_models = []
                    if conn.available_models:
                        try:
                            import json
                            available_models = json.loads(conn.available_models) if isinstance(conn.available_models, str) else conn.available_models
                        except Exception as exc:
                            # 2026-12-11：原本静默 pass → 该连接器配的模型列表解析失败时
                            # 悄悄退化成 [model] 或空，前端表现为「这个后端选不到模型」，
                            # 而根因（配置写坏了）无迹可循。
                            logger.warning(
                                "[llm] available_models 解析失败 conn=%s（模型列表会退化）：%s",
                                name,
                                exc,
                            )
                    if not available_models and model:
                        available_models = [model]

                    backends.append(BackendInfo(
                        name=name,
                        provider=provider,
                        provider_label=provider_label,
                        model=model,
                        available_models=available_models,
                        support_vision_input=bool(conn.support_vision_input),
                    ))
                except Exception as e:
                    logger.warning(f"Failed to get backend info for {conn.name}: {e}")
                    continue

            return BackendsResponse(success=True, backends=backends)
    except Exception as e:
        logger.error(f"Failed to list LLM backends: {e}")
        return BackendsResponse(success=False, backends=[])


@router.post("/chat", response_model=ChatResponse, summary="LLM 对话")
async def chat(req: ChatRequest, external_key: Optional[ExternalApiKey] = Depends(optional_external_api_key)):
    """
    统一的 LLM 对话接口。
    """
    manager = get_ai_service()
    if not manager.is_loaded():
        raise HTTPException(status_code=503, detail="AIService 未初始化")

    # 事件日志由 AIService 收口统一记录（含成功/失败/异常），这里只补重发负载。
    # 图片走 data URL 时不能原样落库，否则一次调用就是几 MB，见函数注释。
    log_messages = _messages_without_inline_images(req.messages)
    retry_payload = {
        "messages": log_messages,
        "model": req.model or "",
        "temperature": req.temperature,
        "max_tokens": req.max_tokens,
        "provider": req.provider or "",
    }
    try:
        llm_messages = [
            LLMMessage(role=m["role"], content=m["content"])
            for m in req.messages
        ]
        with ai_call_context(
            scene="llm",
            task_type="llm_chat",
            label="文本生成",
            ref_id=req.log_ref_id,
            retry_payload=retry_payload,
        ):
            result = await manager.chat(
                messages=llm_messages,
                provider=req.provider,
                model=req.model,
                temperature=req.temperature,
                max_tokens=req.max_tokens,
            )

        if req.log_scene or req.log_stage or req.log_ref_id:
            try:
                from app.db.database import get_async_session
                from app.db.models.creative_project import ProjectGenerationLog
                from app.services.creative_project.service import dumps_json

                async with get_async_session() as session:
                    session.add(
                        ProjectGenerationLog(
                            scene=req.log_scene or "llm_chat",
                            ref_id=req.log_ref_id,
                            stage=req.log_stage or "chat",
                            provider=result.provider or req.provider or "",
                            model=result.model or req.model or "",
                            status="success" if result.success else "failed",
                            prompt=dumps_json(log_messages),
                            request_json=dumps_json({
                                "messages": log_messages,
                                "provider": req.provider,
                                "model": req.model,
                                "temperature": req.temperature,
                                "max_tokens": req.max_tokens,
                                **(req.log_request or {}),
                            }),
                            raw_response=result.content or "",
                            normalized_json=dumps_json({"usage": result.usage or {}}),
                            validation_error=result.error or "",
                        )
                    )
                    await session.commit()
            except Exception as log_err:
                logger.warning(f"LLM chat log write failed: {log_err}")

        return ChatResponse(
            success=result.success,
            content=result.content,
            usage=result.usage,
            error=result.error,
        )
    except Exception as e:
        # 失败事件已由 AIService 收口记录（含异常），这里不再重复写。
        logger.error(f"LLM chat failed: {e}")
        return ChatResponse(success=False, error=str(e))
