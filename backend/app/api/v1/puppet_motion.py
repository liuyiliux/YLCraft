"""YLCraft — 木偶动图 API

把一张 cos 场照做成会动的循环动图（圈内俗称 live2d 动图 / 木偶动画）：
上传 → AI 按部位拆蒙版 → 配动效 → 前端逐帧渲染 → 后端合成 GIF/WebP/MP4。

与 `/api/v1/live2d`（真皮套 / 实验）是两条独立产品线，不共用表也不共用接口。
"""
from __future__ import annotations

import io
import json
import logging
import mimetypes
import shutil
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field
from sqlmodel import col, func, select

from app.core.error_envelope import internal_error
from app.core.user_auth import AuthenticatedPrincipal, get_authenticated_principal_optional
from app.db.database import get_async_session
from app.db.models.puppet import PuppetProject, PuppetStatus
from app.services.ai.tracking import ai_task
from app.services.puppet_motion.composer import MAX_FRAMES, compose_frames
from app.services.puppet_motion.layers import (
    PART_KINDS,
    MOTION_PRESETS,
    default_calibration,
    default_motion,
    normalize_calibration,
    normalize_motion,
)
from app.services.puppet_motion.splitter import split_project_layers

logger = logging.getLogger("ylcraft.api.puppet_motion")

router = APIRouter(tags=["木偶动图"])

#: backend/uploads/puppet/{project_id}/...
UPLOAD_ROOT = Path(__file__).resolve().parents[3] / "uploads" / "puppet"
#: 文件统一走 API 路径（/api 会被前端 dev server 代理；/uploads 在 dev 下没有代理会 404）
API_BASE = "/api/v1/puppet-motion"

ALLOWED_IMAGE_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"}
OUTPUT_MEDIA = {
    "gif": ("animation.gif", "image/gif"),
    "webp": ("animation.webp", "image/webp"),
    "mp4": ("animation.mp4", "video/mp4"),
}


# ---- Request / Response ----


class SplitRequest(BaseModel):
    provider: Optional[str] = Field(default=None, description="指定图像连接器名称（默认自动挑 Banana 系）")
    vision_provider: Optional[str] = Field(default=None, description="指定视觉 LLM 连接器（默认自动挑支持视觉的）")
    base_provider: Optional[str] = Field(default=None, description="指定底图补全连接器（默认用拆图模型，被内容安全拦截时自动切 gpt-image-2 兜底）")
    base_prompt_extra: Optional[str] = Field(default=None, description="底图提示词补充约束（最多 600 字，如强调保留某处细节）")


class MotionUpdateRequest(BaseModel):
    motion: dict[str, Any] = Field(default_factory=dict)


class CalibrationUpdateRequest(BaseModel):
    layers: Any = Field(
        default_factory=dict,
        description="对位校准：{layer_id: {x, y, scale, rotation, anchor_x, anchor_y}} 或 [{layer_id, ...}]",
    )


class PuppetProjectResponse(BaseModel):
    id: str
    name: str
    source_image_url: str
    base_image_url: str
    base_status: str
    base_message: str
    width: int
    height: int
    status: str
    status_label: str
    error_message: str
    layers: list[dict[str, Any]]
    analysis: dict[str, Any]
    motion: dict[str, Any]
    calibration: dict[str, Any]
    outputs: dict[str, Any]
    prompts: list[dict[str, Any]]
    created_at: datetime
    updated_at: datetime


class PuppetProjectListResponse(BaseModel):
    items: list[PuppetProjectResponse]
    total: int
    page: int
    page_size: int


STATUS_LABELS = {
    PuppetStatus.DRAFT.value: "待拆层",
    PuppetStatus.SPLITTING.value: "拆层中",
    PuppetStatus.SPLIT.value: "已拆层",
    PuppetStatus.RENDERED.value: "已导出",
    PuppetStatus.ERROR.value: "出错",
}


def _loads(raw: str, fallback: Any) -> Any:
    try:
        value = json.loads(raw) if raw else fallback
    except (TypeError, ValueError):
        return fallback
    return value if isinstance(value, type(fallback)) else fallback


def _outputs_payload(project: PuppetProject) -> dict[str, Any]:
    rev = project.output_revision or ""
    suffix = f"?v={rev}" if rev else ""

    def _url(path_str: str, name: str) -> str:
        if path_str and Path(path_str).is_file():
            return f"{API_BASE}/{project.id}/file/out/{name}{suffix}"
        return ""

    gif_url = _url(project.output_gif_path, "animation.gif")
    mp4_url = _url(project.output_mp4_path, "animation.mp4")
    return {
        "gif_url": gif_url,
        "webp_url": _url(project.output_webp_path, "animation.webp"),
        "mp4_url": mp4_url,
        "revision": rev,
        # MP4 需要容器内 ffmpeg；没有时只跳过 MP4，GIF/WebP 照常可用
        "mp4_skipped_reason": (
            "当前后端环境未安装 ffmpeg，MP4 未生成（GIF / WebP 可用）"
            if gif_url and not mp4_url
            else ""
        ),
    }


def _prompts_payload(project: PuppetProject) -> list[dict[str, Any]]:
    path = UPLOAD_ROOT / project.id / "raw" / "prompts.json"
    if not path.is_file():
        return []
    data = _loads(path.read_text(encoding="utf-8", errors="replace"), {})
    steps = data.get("steps") if isinstance(data, dict) else []
    return [step for step in steps if isinstance(step, dict)] if isinstance(steps, list) else []


def project_to_response(project: PuppetProject) -> PuppetProjectResponse:
    return PuppetProjectResponse(
        id=project.id,
        name=project.name,
        source_image_url=project.source_image_url,
        base_image_url=project.base_image_url,
        base_status=project.base_status,
        base_message=project.base_message,
        width=project.width,
        height=project.height,
        status=project.status,
        status_label=STATUS_LABELS.get(project.status, project.status),
        error_message=project.error_message,
        layers=_loads(project.layers_json, []),
        analysis=_loads(project.analysis_json, {}),
        motion=_loads(project.motion_json, {}),
        calibration=_loads(project.calibration_json, {}),
        outputs=_outputs_payload(project),
        prompts=_prompts_payload(project),
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


async def _get_project_or_404(session, project_id: str) -> PuppetProject:
    project = await session.get(PuppetProject, project_id)
    if not project:
        raise HTTPException(status_code=404, detail=f"木偶动图项目不存在: {project_id}")
    return project


# ---- 静态配置 ----


@router.get("/presets", summary="获取部位类别与动效预设")
async def get_presets() -> dict[str, Any]:
    return {
        "part_kinds": [
            {"kind": s["kind"], "label": s["label"], "motion": s["motion"]}
            for s in PART_KINDS
        ],
        "motion_presets": MOTION_PRESETS,
    }


@router.get("/connectors", summary="可选连接器（视觉分析 LLM / 拆图图像模型）")
async def get_connectors() -> dict[str, Any]:
    from app.services.puppet_motion.splitter import list_connectors_for_puppet

    return await list_connectors_for_puppet()


# ---- 项目 CRUD ----


@router.post("", summary="创建木偶动图项目（上传场照）", response_model=PuppetProjectResponse)
async def create_project(
    file: UploadFile = File(..., description="场照 / 立绘图片（PNG/JPEG/WebP）"),
    name: str = Form(default="", description="项目名（留空用文件名）"),
):
    if file.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的文件类型: {file.content_type}，仅支持 PNG/JPEG/WebP",
        )

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="文件为空")
    if len(content) > 25 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="图片过大（上限 25MB）")

    try:
        with Image.open(io.BytesIO(content)) as img:
            width, height = img.size
            img.verify()
    except (UnidentifiedImageError, OSError) as exc:
        raise HTTPException(status_code=400, detail="无法识别的图片文件") from exc

    project_id = uuid.uuid4().hex
    project_dir = UPLOAD_ROOT / project_id
    project_dir.mkdir(parents=True, exist_ok=True)
    ext = ALLOWED_IMAGE_TYPES[file.content_type]
    source_path = project_dir / f"source{ext}"
    source_path.write_bytes(content)

    project = PuppetProject(
        id=project_id,
        name=(name or Path(file.filename or "").stem or "未命名场照").strip()[:120],
        source_image_path=str(source_path),
        source_image_url=f"{API_BASE}/{project_id}/file/{source_path.name}",
        width=width,
        height=height,
        status=PuppetStatus.DRAFT.value,
    )
    async with get_async_session() as session:
        session.add(project)
        await session.commit()
        await session.refresh(project)
        return project_to_response(project)


@router.get("", summary="列出木偶动图项目", response_model=PuppetProjectListResponse)
async def list_projects(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
):
    async with get_async_session() as session:
        total = (await session.execute(select(func.count()).select_from(PuppetProject))).scalar_one()
        rows = (await session.execute(
            select(PuppetProject)
            .order_by(col(PuppetProject.created_at).desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )).scalars().all()
        return PuppetProjectListResponse(
            items=[project_to_response(p) for p in rows],
            total=int(total or 0),
            page=page,
            page_size=page_size,
        )


@router.get("/{project_id}", summary="获取木偶动图项目详情", response_model=PuppetProjectResponse)
async def get_project(project_id: str):
    async with get_async_session() as session:
        project = await _get_project_or_404(session, project_id)
        return project_to_response(project)


@router.delete("/{project_id}", summary="删除木偶动图项目")
async def delete_project(project_id: str):
    async with get_async_session() as session:
        project = await _get_project_or_404(session, project_id)
        await session.delete(project)
        await session.commit()
    shutil.rmtree(UPLOAD_ROOT / project_id, ignore_errors=True)
    return {"success": True, "id": project_id}


# ---- 拆层 / 动效 / 合成 ----


@router.post("/{project_id}/split", summary="AI 拆层（逐层 RGBA 透明零件 + 补全干净底图）", response_model=PuppetProjectResponse)
async def split_project(project_id: str, body: Optional[SplitRequest] = None):
    async with get_async_session() as session:
        project = await _get_project_or_404(session, project_id)
        source_path = Path(project.source_image_path)
        if not source_path.is_file():
            raise HTTPException(status_code=400, detail="原图文件不存在，请重新上传")
        project.status = PuppetStatus.SPLITTING.value
        project.error_message = ""
        project.updated_at = datetime.now()
        session.add(project)
        await session.commit()

    project_dir = UPLOAD_ROOT / project_id
    try:
        async with ai_task(
            "puppet_split",
            project_id=project_id,
            title=f"木偶动图拆层：{project.name}",
            payload={"project_id": project_id},
        ) as task:
            layers, analysis, base = await split_project_layers(
                source_path=source_path,
                output_dir=project_dir,
                url_prefix=f"{API_BASE}/{project_id}/file",
                provider=(body.provider if body else None),
                vision_provider=(body.vision_provider if body else None),
                base_provider=(body.base_provider if body else None),
                base_prompt_extra=(body.base_prompt_extra if body else None) or "",
            )
            task["result"] = {
                "analysis_ok": bool(analysis.get("ok")),
                "suitable": analysis.get("suitable"),
                "base_status": base.get("status") or "",
                "layers": [
                    {"id": layer["id"], "status": layer["status"], "coverage": layer["coverage"]}
                    for layer in layers
                ],
            }
    except Exception as exc:  # noqa: BLE001 - 端点层统一转成可读错误
        logger.exception("[puppet] split failed: %s", exc)
        async with get_async_session() as session:
            project = await _get_project_or_404(session, project_id)
            project.status = PuppetStatus.ERROR.value
            project.error_message = str(exc)[:500]
            project.updated_at = datetime.now()
            session.add(project)
            await session.commit()
        raise internal_error("拆层", exc) from exc

    ok_layers = [layer for layer in layers if layer.get("status") == "ok"]
    motion = default_motion(ok_layers)
    calibration = default_calibration(ok_layers)

    failure_reason = ""
    if not ok_layers:
        if analysis.get("suitable") is False and analysis.get("reason"):
            failure_reason = f"视觉分析判定这张图不适合做动图：{analysis['reason']}"
        elif analysis.get("ok") and not analysis.get("parts"):
            failure_reason = (
                "视觉分析没有在画面里找到可单独摆动的部位（如刘海/发束/发饰/衣摆/尾巴等），"
                "可以试一张头发或饰品更明显的场照"
            )
        else:
            failure_reason = "所有部位都拆层失败，请检查图像连接器或换一张更清晰的正面图"

    async with get_async_session() as session:
        project = await _get_project_or_404(session, project_id)
        if ok_layers:
            project.layers_json = json.dumps(layers, ensure_ascii=False)
            project.analysis_json = json.dumps(analysis, ensure_ascii=False)
            project.motion_json = json.dumps(motion, ensure_ascii=False)
            project.calibration_json = json.dumps(calibration, ensure_ascii=False)
            project.base_image_path = base.get("path") or ""
            project.base_image_url = base.get("url") or ""
            project.base_status = base.get("status") or ""
            project.base_message = base.get("message") or ""
            project.status = PuppetStatus.SPLIT.value
            project.error_message = ""
        else:
            # 本次一个部位都没成功：拆层用 staging，旧零件/旧底图文件还在磁盘上。
            # 如果项目本来有可用的拆层结果，就把旧结果留在库里（状态标 error 提示本次失败），
            # 不要把还能用的项目清成空白——实测中转站欠费/全 503 时会走到这里。
            previous_layers = _loads(project.layers_json, [])
            previous_ok = [
                layer for layer in previous_layers
                if layer.get("status") == "ok"
                and layer.get("part_path")
                and Path(str(layer["part_path"])).is_file()
            ]
            if previous_ok:
                project.status = PuppetStatus.ERROR.value
                project.error_message = f"本次重拆失败（{failure_reason}），已保留上次的拆层结果"
            else:
                project.layers_json = json.dumps(layers, ensure_ascii=False)
                project.analysis_json = json.dumps(analysis, ensure_ascii=False)
                project.motion_json = json.dumps(motion, ensure_ascii=False)
                project.calibration_json = json.dumps(calibration, ensure_ascii=False)
                project.base_image_path = ""
                project.base_image_url = ""
                project.base_status = base.get("status") or ""
                project.base_message = base.get("message") or ""
                project.status = PuppetStatus.ERROR.value
                project.error_message = failure_reason
        project.updated_at = datetime.now()
        session.add(project)
        await session.commit()
        await session.refresh(project)
        return project_to_response(project)


@router.patch("/{project_id}/motion", summary="更新动效配置", response_model=PuppetProjectResponse)
async def update_motion(project_id: str, body: MotionUpdateRequest):
    async with get_async_session() as session:
        project = await _get_project_or_404(session, project_id)
        layers = _loads(project.layers_json, [])
        ok_layers = [layer for layer in layers if layer.get("status") == "ok"]
        if not ok_layers:
            raise HTTPException(status_code=400, detail="请先完成拆层")
        motion = normalize_motion(body.motion, ok_layers)
        project.motion_json = json.dumps(motion, ensure_ascii=False)
        project.updated_at = datetime.now()
        session.add(project)
        await session.commit()
        await session.refresh(project)
        return project_to_response(project)


@router.patch("/{project_id}/calibration", summary="更新对位校准（每层 x/y/缩放/旋转/锚点）", response_model=PuppetProjectResponse)
async def update_calibration(project_id: str, body: CalibrationUpdateRequest):
    async with get_async_session() as session:
        project = await _get_project_or_404(session, project_id)
        layers = _loads(project.layers_json, [])
        if not [layer for layer in layers if layer.get("status") == "ok"]:
            raise HTTPException(status_code=400, detail="请先完成拆层")
        raw = {"layers": body.layers}
        calibration = normalize_calibration(raw, layers)
        project.calibration_json = json.dumps(calibration, ensure_ascii=False)
        project.updated_at = datetime.now()
        session.add(project)
        await session.commit()
        await session.refresh(project)
        return project_to_response(project)


@router.post("/{project_id}/render", summary="合成动图（接收前端渲染帧）", response_model=PuppetProjectResponse)
async def render_project(
    project_id: str,
    frames: list[UploadFile] = File(..., description="按顺序排列的逐帧 PNG"),
    fps: int = Form(default=24),
):
    async with get_async_session() as session:
        project = await _get_project_or_404(session, project_id)
        if not [layer for layer in _loads(project.layers_json, []) if layer.get("status") == "ok"]:
            raise HTTPException(status_code=400, detail="请先完成拆层")
        name = project.name

    if not frames:
        raise HTTPException(status_code=400, detail="帧列表为空")
    if len(frames) > MAX_FRAMES:
        raise HTTPException(status_code=400, detail=f"帧数过多（上限 {MAX_FRAMES}）")

    images: list[Image.Image] = []
    try:
        for upload in frames:
            raw = await upload.read()
            if not raw:
                continue
            img = Image.open(io.BytesIO(raw))
            img.load()
            images.append(img.convert("RGB"))
    except (UnidentifiedImageError, OSError) as exc:
        raise HTTPException(status_code=400, detail="存在无法识别的帧图片") from exc

    if not images:
        raise HTTPException(status_code=400, detail="没有可合成的有效帧")

    try:
        result = await compose_frames(
            images,
            UPLOAD_ROOT / project_id / "out",
            fps=max(8, min(30, int(fps))),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise internal_error("动图合成", exc) from exc

    async with get_async_session() as session:
        project = await _get_project_or_404(session, project_id)
        project.output_gif_path = result["gif_path"]
        project.output_webp_path = result["webp_path"]
        project.output_mp4_path = result["mp4_path"]
        project.output_revision = result["revision"]
        project.status = PuppetStatus.RENDERED.value
        project.error_message = ""
        project.updated_at = datetime.now()
        session.add(project)
        await session.commit()
        await session.refresh(project)
        payload = project_to_response(project)
        return payload.model_copy(update={
            "outputs": {
                **payload.outputs,
                "frames": result["frames"],
                "fps": result["fps"],
                "output_size": result["output_size"],
                "mp4_skipped_reason": result.get("mp4_skipped_reason", ""),
                "name": name,
            },
        })


@router.get("/{project_id}/file/{rel_path:path}", summary="访问项目文件（原图 / 底图 / 透明零件 / 蒙版 / 原始返回 / 导出产物）")
async def get_project_file(project_id: str, rel_path: str):
    """只允许访问项目目录内的白名单子路径，防止路径穿越。"""
    project_dir = (UPLOAD_ROOT / project_id).resolve()
    allowed = (
        rel_path.startswith("out/animation.")
        or rel_path.startswith("masks/")
        or rel_path.startswith("parts/")
        or rel_path.startswith("raw/")
        or rel_path == "base.png"
        or (rel_path.startswith("source.") and "/" not in rel_path)
    )
    if not allowed or ".." in rel_path:
        raise HTTPException(status_code=400, detail="不允许访问该文件")
    target = (project_dir / rel_path).resolve()
    if project_dir not in target.parents or not target.is_file():
        raise HTTPException(status_code=404, detail="文件不存在")
    media_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    return FileResponse(path=str(target), media_type=media_type)


@router.get("/{project_id}/output/{kind}", summary="下载导出产物（gif/webp/mp4）")
async def download_output(project_id: str, kind: str):
    if kind not in OUTPUT_MEDIA:
        raise HTTPException(status_code=400, detail="仅支持 gif / webp / mp4")
    filename, media_type = OUTPUT_MEDIA[kind]
    path = UPLOAD_ROOT / project_id / "out" / filename
    if not path.is_file():
        raise HTTPException(status_code=404, detail="该格式产物不存在，请先导出")
    async with get_async_session() as session:
        project = await _get_project_or_404(session, project_id)
        safe_name = (project.name or "puppet").replace("/", "_").replace("\\", "_")[:60]
    return FileResponse(path=str(path), media_type=media_type, filename=f"{safe_name}-动图.{kind}")


class SaveAssetsRequest(BaseModel):
    """把木偶动图产物保存到素材库（Asset Hub）。"""
    include: list[str] = Field(
        default_factory=lambda: ["source", "base", "parts", "output"],
        description="要入库的产物类别：source / base / parts / output",
    )


@router.post("/{project_id}/save-to-assets", summary="把项目产物保存到素材库")
async def save_to_assets(
    project_id: str,
    body: Optional[SaveAssetsRequest] = None,
    principal: AuthenticatedPrincipal | None = Depends(get_authenticated_principal_optional),
):
    """把原图、干净底图、各透明零件、已导出动图导入 Asset Hub，返回入库结果。

    复用资产中枢的 create_imported_file，带上谱系信息（来源 puppet-motion 项目），
    让后续在素材库 / 创作画布 / 智能体里都能引用这些产物。
    """
    from app.core.resource_auth import principal_owner_user_id
    from app.db.models.asset_hub import AssetType
    from app.services.asset_hub import AssetHubFacade

    owner = principal_owner_user_id(principal) if principal else None

    async with get_async_session() as session:
        project = await _get_project_or_404(session, project_id)
        project_dir = UPLOAD_ROOT / project_id
        include = set((body.include if body else None) or ["source", "base", "parts", "output"])

        # 收集 (文件路径, 标题, 标签)
        items: list[tuple[Path, str, list[str]]] = []
        safe_name = (project.name or "木偶动图")[:60]

        if "source" in include and project.source_image_path and Path(project.source_image_path).is_file():
            items.append((Path(project.source_image_path), f"{safe_name}·原图", ["puppet-motion", "source"]))

        if "base" in include and project.base_image_path and Path(project.base_image_path).is_file():
            items.append((Path(project.base_image_path), f"{safe_name}·干净底图", ["puppet-motion", "base"]))

        if "parts" in include:
            layers = _loads(project.layers_json, [])
            for layer in layers:
                if layer.get("status") != "ok" or not layer.get("part_path"):
                    continue
                part_path = Path(layer["part_path"])
                if part_path.is_file():
                    label = layer.get("label") or layer.get("id") or "零件"
                    items.append((part_path, f"{safe_name}·{label}", ["puppet-motion", "part"]))

        if "output" in include:
            for kind, (filename, _mime) in OUTPUT_MEDIA.items():
                out_path = project_dir / "out" / filename
                if out_path.is_file():
                    items.append((out_path, f"{safe_name}·动图{kind.upper()}", ["puppet-motion", "output"]))
                    break

        facade = AssetHubFacade(session)
        saved: list[dict[str, Any]] = []
        failed: list[dict[str, str]] = []
        for path, title, tags in items:
            ext = path.suffix.lower()
            asset_type = AssetType.VIDEO if ext in {".mp4", ".mov", ".webm"} else AssetType.IMAGE
            try:
                created = await facade.create_imported_file(
                    file_path=str(path),
                    title=title[:120],
                    asset_type=asset_type,
                    source="puppet-motion",
                    source_url="",
                    thumbnail_url="",
                    metadata={"puppet_project_id": project_id, "origin": "puppet-motion"},
                    tags=["puppet-motion"] + tags,
                    owner_user_id=owner,
                )
                saved.append({"title": title, "asset_id": created.node_id, "asset_type": asset_type.value})
            except Exception as exc:  # noqa: BLE001 - 单个产物失败不影响其它
                logger.warning("[puppet] save-to-assets failed for %s: %s", title, exc)
                failed.append({"title": title, "error": str(exc)[:200]})

        return {"saved": saved, "failed": failed, "saved_count": len(saved)}
