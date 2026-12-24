"""Live2D 皮套工作台 API（B 线新流程）：拆层 / 导出 PSD 包 / 文件访问。

挂在 `/api/v1/live2d` 下（和老的 live2d.py 同一前缀，路径不冲突）：
- `POST /{model_id}/split-parts`  NB3 批量多层拆出 Live2D 固定部位
- `POST /{model_id}/export-psd`  导出规范分层 PSD + rig_hints + ZIP
- `GET  /{model_id}/file/{rel}`  访问拆层产物（parts / masks / raw / composite / manifest / export）
- `GET  /{model_id}/source`      访问原图（dev 下 /uploads 没代理，统一走 API）
"""
from __future__ import annotations

import json
import logging
import mimetypes
from datetime import datetime
from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.api.v1.live2d import Live2DModelResponse, model_to_response
from app.core.error_envelope import internal_error
from app.db.database import get_async_session
from app.db.models.live2d import Live2DModel, Live2DModelStatus
from app.services.ai.tracking import ai_task
from app.services.live2d.part_splitter import LIVE2D_PARTS, MANIFEST_SCHEMA, split_live2d_parts
from app.services.live2d.psd_exporter import export_psd_package

logger = logging.getLogger("ylcraft.api.live2d_parts")

router = APIRouter(tags=["Live2D 工厂"])

#: backend/uploads/live2d/{model_id}/...
UPLOAD_ROOT = Path(__file__).resolve().parents[3] / "uploads" / "live2d"
API_BASE = "/api/v1/live2d"
# 带 ETag/Last-Modified 的 no-cache：每次先回源核对，文件未变返回 304，变了立即拿新图
NO_CACHE_HEADERS = {"Cache-Control": "no-cache"}


class SplitPartsRequest(BaseModel):
    provider: Optional[str] = None
    #: standard=原有全量 AI 拆层（会自动重试补抠）；budget=省钱模式（本地 0-AI 精剪五官 + AI 批量补结构件）
    mode: Literal["standard", "budget"] = "standard"
    #: 省钱模式 AI 调用硬上限（含超时失败尝试，绝不超额重试；0 = 纯本地不花 AI）
    budget_max_ai_calls: int = Field(default=1, ge=0, le=3)


def _loads(raw: str | None, fallback: Any) -> Any:
    if not raw:
        return fallback
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return fallback
    return value if isinstance(value, type(fallback)) else fallback


async def _get_model_or_404(session, model_id: str) -> Live2DModel:
    model = await session.get(Live2DModel, model_id)
    if not model:
        raise HTTPException(status_code=404, detail=f"模型不存在: {model_id}")
    return model


def _file_url(model_id: str, rel_path: str) -> str:
    return f"{API_BASE}/{model_id}/file/{rel_path}"


def _source_path(model: Live2DModel) -> Path:
    return Path(model.processed_image_path or model.source_image_path or "")


@router.post(
    "/{model_id}/split-parts",
    summary="AI 拆层：拆出 Live2D 固定部位（后发/身体/脸部基底/前发/左右眼/嘴/眉）",
    response_model=Live2DModelResponse,
)
async def split_parts(model_id: str, body: Optional[SplitPartsRequest] = None):
    async with get_async_session() as session:
        model = await _get_model_or_404(session, model_id)
        source_path = _source_path(model)
        if not source_path.is_file():
            raise HTTPException(status_code=400, detail="原图文件不存在，请重新上传")
        model.status = Live2DModelStatus.PROCESSING.value
        model.updated_at = datetime.now()
        session.add(model)
        await session.commit()

    output_dir = UPLOAD_ROOT / model_id
    try:
        async with ai_task(
            "live2d_split_parts",
            project_id=model_id,
            title=f"Live2D 皮套拆层：{model.name or model_id}",
            payload={"project_id": model_id, "model_id": model_id},
        ) as task:
            manifest = await split_live2d_parts(
                source_path=source_path,
                output_dir=output_dir,
                url_prefix=f"{API_BASE}/{model_id}/file",
                provider=(body.provider if body else None),
                mode=(body.mode if body else "standard"),
                budget_max_ai_calls=(body.budget_max_ai_calls if body else 1),
            )
            task["result"] = {
                "ok_count": manifest.get("ok_count", 0),
                "layers": [
                    {"id": layer["id"], "status": layer["status"], "coverage": layer["coverage"]}
                    for layer in manifest.get("layers", [])
                ],
            }
    except Exception as exc:  # noqa: BLE001 - 端点层统一转成可读错误
        logger.exception("[live2d] split parts failed: %s", exc)
        async with get_async_session() as session:
            model = await _get_model_or_404(session, model_id)
            model.status = Live2DModelStatus.DRAFT.value
            model.updated_at = datetime.now()
            session.add(model)
            await session.commit()
        raise internal_error("拆层", exc) from exc

    ok_layers = [layer for layer in manifest.get("layers", []) if layer.get("status") == "ok"]
    if not ok_layers:
        # 拆层用 staging，磁盘上的旧零件 / 旧 manifest 还在：本次失败不动旧结果
        details = "；".join(
            f"{layer.get('label') or layer['id']}：{layer.get('message') or '失败'}"
            for layer in manifest.get("layers", [])
        )
        async with get_async_session() as session:
            model = await _get_model_or_404(session, model_id)
            model.status = Live2DModelStatus.DRAFT.value
            model.updated_at = datetime.now()
            session.add(model)
            await session.commit()
        raise HTTPException(status_code=502, detail=f"拆层失败（已保留上次结果）：{details[:400]}")

    async with get_async_session() as session:
        model = await _get_model_or_404(session, model_id)
        metadata = _loads(model.extra_data, {})
        metadata["live2d_parts"] = {
            "schema": MANIFEST_SCHEMA,
            "width": manifest["width"],
            "height": manifest["height"],
            "ok_count": manifest["ok_count"],
            "total": len(LIVE2D_PARTS),
            "eye_detail_layers": manifest.get("eye_detail_layers", 0),
            "mode": manifest.get("mode", "standard"),
            "ai_calls": manifest.get("ai_calls"),
            "local_face_layers": manifest.get("local_face_layers", 0),
            "composite_url": _file_url(model_id, "composite.png"),
            "manifest_url": _file_url(model_id, "manifest.json"),
            "created_at": manifest["created_at"],
            "layers": manifest["layers"],
        }
        model.extra_data = json.dumps(metadata, ensure_ascii=False)
        # 旧字段 layers 同步成简表（列表页 / 老接口兼容）
        model.layers = json.dumps(
            [
                {
                    "id": layer["id"],
                    "label": layer["label"],
                    "kind": layer["kind"],
                    "z": layer["z"],
                    "status": layer["status"],
                    "coverage": layer["coverage"],
                    "part_url": layer.get("part_url", ""),
                    "anchor": layer.get("anchor", [0.5, 0.5]),
                }
                for layer in manifest["layers"]
            ],
            ensure_ascii=False,
        )
        if model.status == Live2DModelStatus.PROCESSING.value:
            model.status = Live2DModelStatus.DRAFT.value
        model.updated_at = datetime.now()
        session.add(model)
        await session.commit()
        await session.refresh(model)
        return model_to_response(model)


@router.post("/{model_id}/export-psd", summary="导出规范分层 PSD + rig_hints + ZIP（给 Cubism Editor / PSD2Live）")
async def export_psd(model_id: str):
    async with get_async_session() as session:
        model = await _get_model_or_404(session, model_id)
        metadata = _loads(model.extra_data, {})
        parts_info = metadata.get("live2d_parts") or {}
        layers = parts_info.get("layers") or []
        width = int(parts_info.get("width") or 0)
        height = int(parts_info.get("height") or 0)
        name = model.name or model_id

    ok_layers = [
        layer for layer in layers
        if layer.get("status") == "ok" and layer.get("part_path") and Path(layer["part_path"]).is_file()
    ]
    if not ok_layers or not width or not height:
        raise HTTPException(status_code=400, detail="还没有拆层结果，请先执行 AI 拆层")

    manifest = {"width": width, "height": height, "layers": layers}
    export_dir = UPLOAD_ROOT / model_id / "export"
    composite_path = UPLOAD_ROOT / model_id / "composite.png"
    try:
        result = export_psd_package(manifest, export_dir, name, composite_path=composite_path)
    except Exception as exc:  # noqa: BLE001
        logger.exception("[live2d] export psd failed: %s", exc)
        raise internal_error("导出 PSD", exc) from exc

    zip_name = Path(result["zip_path"]).name
    psd_name = Path(result["psd_path"]).name
    payload = {
        "message": "已导出 PSD 包",
        "model_id": model_id,
        "layer_count": len(result["layers"]),
        "layer_names": result["layer_names"],
        "psd_size": result["psd_size"],
        "zip_size": result["zip_size"],
        "download_url": _file_url(model_id, f"export/{zip_name}"),
        "psd_url": _file_url(model_id, f"export/{psd_name}"),
        "hints_url": _file_url(model_id, "export/rig_hints.json"),
    }

    async with get_async_session() as session:
        model = await _get_model_or_404(session, model_id)
        metadata = _loads(model.extra_data, {})
        metadata["psd_export"] = {
            "zip_url": payload["download_url"],
            "psd_url": payload["psd_url"],
            "hints_url": payload["hints_url"],
            "layer_count": payload["layer_count"],
            "layer_names": payload["layer_names"],
            "zip_size": payload["zip_size"],
            "exported_at": datetime.now().isoformat(timespec="seconds"),
        }
        model.extra_data = json.dumps(metadata, ensure_ascii=False)
        model.updated_at = datetime.now()
        session.add(model)
        await session.commit()

    return payload


@router.get("/{model_id}/source", summary="访问 Live2D 模型原图（走 API，dev 下可用）")
async def get_source_file(model_id: str):
    async with get_async_session() as session:
        model = await _get_model_or_404(session, model_id)
        path = _source_path(model)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="原图文件不存在")
    media_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    return FileResponse(str(path), media_type=media_type, headers=NO_CACHE_HEADERS)


@router.get("/{model_id}/file/{rel_path:path}", summary="访问 Live2D 拆层 / 导出产物")
async def get_model_file(model_id: str, rel_path: str):
    base_dir = (UPLOAD_ROOT / model_id).resolve()
    target = (base_dir / rel_path).resolve()
    if base_dir not in target.parents and target != base_dir:
        raise HTTPException(status_code=400, detail="非法文件路径")
    if not target.is_file():
        raise HTTPException(status_code=404, detail="文件不存在")
    media_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    # 重拆后 part_url 文件名不变，不设 no-cache 时浏览器会拿内存里的旧零件图和新子层混着画
    return FileResponse(str(target), media_type=media_type, headers=NO_CACHE_HEADERS)


__all__ = ["router"]
