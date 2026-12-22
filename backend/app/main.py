"""
YLCraft — FastAPI 入口

启动方式（Windows 必须带 --loop，否则浏览器类功能不可用）：
    cd backend
    uvicorn app.main:app --port 8000 --loop app.core.win_loop:new_loop

⚠️ **不要加 `--reload`**（2026-10-07 改，`start.bat` 同步去掉了）

uvicorn 0.46.0 的 `Config.use_subprocess` 是 `bool(reload or workers > 1)`，
而 `loops/asyncio.py` 只在**没开**它的时候才给 ProactorEventLoop ——
带 `--reload` 就会拿到 SelectorEventLoop，在 Windows 上无法创建子进程。

实测后果（45 万行日志）：启动后约 2 秒必崩 `WinError 87`，然后自动重启，
再崩……`Application startup complete` 一次都没出现过 ⇒ 端口在监听但永不响应。
代价是改后端代码要手动重启后端窗口，换后端不再自己重启到死。

为什么需要 `--loop`：Patchright 要起浏览器（子进程），
SelectorEventLoop 在 Windows 上做不到（`NotImplementedError`）。
详见 app/core/win_loop.py。非 Windows 平台无需该参数。
"""

from __future__ import annotations

# 必须在所有其他导入之前加载 .env，确保 DATABASE_URL / REDIS_URL 等环境变量生效
from dotenv import load_dotenv
from pathlib import Path
_env_path = Path(__file__).parent.parent / ".env"
load_dotenv(_env_path)

import logging
import os
from contextlib import asynccontextmanager
from logging.handlers import RotatingFileHandler

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import RedirectResponse, JSONResponse

from app.core.request_context import (
    REQUEST_ID_HEADER,
    new_request_id,
    set_request_context,
    setup_request_logging,
)
from app.core.error_envelope import ApiError

from app.services.ai import AIService, get_ai_service
from app.services.ai.backends.registry import BackendRegistry
from app.core.task_queue import get_task_queue
from app.db.database import SessionLocal  # 新增：导入数据库 session

# 日志配置
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("ylcraft")

# 抑制 watchfiles 热重载的频繁 INFO 日志（"N change detected"）
logging.getLogger("watchfiles.main").setLevel(logging.WARNING)
logging.getLogger("watchfiles").setLevel(logging.WARNING)
# 抑制 uvicorn 访问日志中过于冗长的部分（可选）
# logging.getLogger("uvicorn.access").setLevel(logging.WARNING)

# 运行日志落盘：滚动文件日志（stdout 输出保持不变），供「运行日志」Tab 查看
LOG_DIR = Path(__file__).parent.parent / "storage" / "logs"
LOG_FILE = LOG_DIR / "app.log"
LOG_MAX_BYTES = 10 * 1024 * 1024  # 10 MB per file
LOG_BACKUP_COUNT = 5
try:
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    _file_handler = RotatingFileHandler(
        LOG_FILE, maxBytes=LOG_MAX_BYTES, backupCount=LOG_BACKUP_COUNT, encoding="utf-8"
    )
    _file_handler.setFormatter(
        logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    )
    logging.getLogger().addHandler(_file_handler)
except Exception as _exc:
    # 日志落盘失败不阻止启动（控制台仍可用），但必须 ERROR 级可见——
    # 审计发现过「线上从第一秒起就没有运行日志、而后端一片安静」的事故。
    logger.error("Could not configure rotating file log: %s", _exc, exc_info=True)

# ⚠️ 必须放在所有 handler 装完之后：它遍历 root logger 现有 handler 统一挂
# request_id 过滤器与格式。放早了会出现「控制台有 req id、运行日志文件里没有」
# 的双轨，排障时照样抓瞎（2026-12-11 核对时发现的遗漏点）。
setup_request_logging()


# =============================================================================
# 生命周期管理
# =============================================================================

@asynccontextmanager
async def lifespan(app: FastAPI):
    """应用启动/关闭时的生命周期管理"""
    # 1. 先初始化数据库（创建所有表）
    from app.db.database import init_db
    data_dir = Path(__file__).parent.parent / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    await init_db()
    logger.info("Database initialized")

    # Book-source schema/data migration is an explicit operator action. Startup
    # must not mutate the remote database behind Alembic's back.
    logger.info("Book source migration is disabled during startup; use the explicit migration command.")

    # 2. 初始化任务队列（自动检测 Redis 可用性）
    from app.core.task_queue import get_queue_mode
    queue = get_task_queue()
    mode = get_queue_mode()
    
    if mode == "redis":
        try:
            redis_client = await queue._get_redis()
            await redis_client.ping()
            logger.info("Task queue: Redis mode (connected)")
        except Exception as e:
            logger.warning(f"Redis connection failed: {e}, falling back to memory mode")
            from app.core.task_queue import init_task_queue
            init_task_queue(use_redis=False)
            logger.info("Task queue: Memory mode (fallback)")
    else:
        logger.info("Task queue: Memory mode (no Redis configured)")
    
    # 3. 初始化 AIService（统一 AI 入口，替代旧 BackendManager）
    config_path = Path(__file__).parent.parent / "config" / "providers.yaml"
    db_session = SessionLocal()
    
    try:
        AIService.initialize(str(config_path), session=db_session)
        logger.info("AIService initialized (with database session)")
    except Exception as e:
        logger.warning(f"AIService initialization failed: {e}, trying YAML only")
        try:
            AIService.initialize(str(config_path), session=None)
            logger.info("AIService initialized (YAML only)")
        except FileNotFoundError:
            AIService.initialize(None, session=db_session)
            logger.warning(f"providers.yaml not found at {config_path}, using database only")
    
    # 初始化平台连接器（自动注册所有连接器）
    try:
        from app.connectors import init_connectors
        init_connectors()
        logger.info("Connectors initialized")
    except Exception as e:
        logger.warning(f"Failed to initialize connectors: {e}")

    # ⚠️ **恢复未完成的种子下载**（2026-10-01 加，断点续传）
    #
    # 种子任务信息本来就存在数据库里（source_uri / save_path / hash），
    # 但**原来没有任何代码在启动时读回来重新添加** —— 进程一重启，
    # 之前正在下的种子全部消失（引擎里没了，数据库记录状态也不动了）。
    #
    # 这里重新 add：libtorrent 会**自动续传**
    # （扫描已有文件 → 校验分片 → 只下缺的部分），
    # 如果之前存过 resume data，还会**跳过重新校验**。
    #
    # ⚠️ **best-effort**：单个失败不影响其它，也不该拖垮启动 ——
    # 所以整块包在 try 里，失败只打日志。
    try:
        from app.db.database import get_async_session
        from app.services.torrent.service import TorrentService

        async with get_async_session() as _tsession:
            _tsvc = TorrentService(_tsession)
            try:
                _rst = await _tsvc.restore_active_downloads()
                if _rst.get("total"):
                    logger.info(
                        "[startup] 种子下载恢复：%s/%s 成功%s",
                        _rst.get("restored"), _rst.get("total"),
                        (
                            f"，{len(_rst.get('failed') or [])} 个失败"
                            if _rst.get("failed") else ""
                        ),
                    )
            finally:
                # ⚠️ 关引擎前会**保存 resume data**（跳过下次的重新校验）
                await _tsvc.close()
    except Exception as e:
        logger.warning(f"Torrent resume-on-startup failed: {e}")

    yield

    # 关闭时清理资源
    logger.info("Shutting down YLCraft...")
    try:
        await queue.close()
        logger.info("Task queue closed")
    except Exception as e:
        # 2026-12-12：关停清理失败不能静默 —— 队列没关干净时未落盘任务可能丢失，
        # 重启后「任务莫名消失」需要这条日志才能回溯（此前是 except: pass）。
        logger.warning("[shutdown] 任务队列关闭失败：%s", e, exc_info=True)


# =============================================================================
# FastAPI 实例
# =============================================================================

app = FastAPI(
    title="YLCraft API",
    description="AI 视频创作平台 API",
    version="0.1.0",
    lifespan=lifespan,
)


# 请求级上下文（request_id / path）。
#
# 刻意放在 CORS **之前**注册：Starlette 里先 add 的中间件在最外层，
# 放这里才能保证 CORS 预检请求、被 CORS 拦掉的请求、以及路由层抛 500 的请求
# 全都拿得到同一个 req id —— 出错的那次请求恰恰是最需要 id 的。
@app.middleware("http")
async def request_context_middleware(request: Request, call_next):
    """给每次请求分配 request_id，贯穿日志并回写响应头。

    客户端可传 ``X-Request-ID`` 复用同一个 id（前端/外部 Agent 把自己的日志对上来）；
    不传或传空则新生成。
    """
    request_id = (request.headers.get(REQUEST_ID_HEADER) or "").strip() or new_request_id()
    set_request_context(request_id, path=request.url.path)
    response = await call_next(request)
    response.headers[REQUEST_ID_HEADER] = request_id
    return response


# CORS
#
# ⚠️ 2026-12-11：原来是 allow_origins=["*"] + allow_credentials=True ——
# Starlette 在「全开 + 带凭证」时会**回显任意请求 Origin** 并允许带 Cookie，
# 等于任何第三方网站都能借用户的登录态调本 API（CSRF/信息泄露面）。
#
# 前端开发走 Vite 代理（浏览器看是同源），所以把来源收窄到本机是安全的；
# 局域网 IP / 生产域名通过 CORS_ORIGINS 环境变量显式追加（逗号分隔）。
_cors_extra_origins = [
    item.strip()
    for item in os.getenv("CORS_ORIGINS", "").split(",")
    if item.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_extra_origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)


# 统一错误信封：ApiError 走 code/message/hint，不含 detail（内部异常原文不外泄）。
# 原生 HTTPException 不在这里接管——400/404 的 detail 是可外显的友好文案。
@app.exception_handler(ApiError)
async def _api_error_handler(request: Request, exc: ApiError) -> JSONResponse:
    body = {"code": exc.api_code, "message": exc.api_message}
    if exc.api_hint:
        body["hint"] = exc.api_hint
    return JSONResponse(status_code=exc.status_code, content=body, headers=exc.headers)


# =============================================================================
# 根路由
# =============================================================================

@app.get("/", tags=["root"])
async def root():
    return {
        "name": "YLCraft",
        "version": "0.1.0",
        "docs": "/docs",
    }


@app.get("/health", tags=["root"])
async def health():
    """健康检查"""
    return {"status": "ok"}


# =============================================================================
# 注册 API 路由
# =============================================================================

# 启动期 fail-fast（A4）：
# 核心路由 import 失败 = 服务残缺，带病起来只会让前端点到 404、排查半天；
# 直接拒绝启动并说清哪个模块坏了。周边平台路由（第三方依赖多）仍降级告警。
#
# 逃生口 STRICT_STARTUP=0 恢复旧的「全部降级」行为，供缺依赖的离线环境使用。
_STRICT_STARTUP = os.getenv("STRICT_STARTUP", "1").strip() not in {"0", "false", "False", "no"}

_CORE_ROUTES = {
    "llm", "images", "canvas", "settings", "assets", "asset_hub",
    "auth", "tasks", "agent", "models", "ai_connectors", "logs",
}


def _route_load_failed(name: str, exc: BaseException) -> None:
    """路由 import 失败的统一出口：核心路由抛错拒绝启动，其余降级告警。"""
    required = name in _CORE_ROUTES
    if required and _STRICT_STARTUP:
        raise RuntimeError(
            f"[startup] 核心路由 {name!r} 加载失败，拒绝带病启动: "
            f"{type(exc).__name__}: {exc}"
        ) from exc
    level = logger.error if required else logger.warning
    level("Could not load %s router: %s", name, exc)


def _register_routes():
    """延迟导入并注册所有路由，避免循环导入"""
    from fastapi import APIRouter

    # LLM 路由
    try:
        from app.api.v1 import llm
        app.include_router(llm.router, prefix="/api/v1/llm", tags=["LLM"])
    except Exception as e:
        _route_load_failed("llm", e)

    try:
        from app.api.v1 import rule_assistant
        app.include_router(rule_assistant.router, prefix="/api/v1/rule-assistant", tags=["Rule Assistant"])
    except Exception as e:
        _route_load_failed("rule_assistant", e)

    # 图像生成路由
    try:
        from app.api.v1 import images
        app.include_router(images.router, prefix="/api/v1/images", tags=["Images"])
    except Exception as e:
        _route_load_failed("images", e)

    # 动图（多格图 → GIF/WebP/MP4）。与 images 同前缀：它是生图的后处理，
    # 而独立前缀会让前端多一处 baseURL，也不好在生图页里并排呈现。
    try:
        from app.api.v1 import motion_gif
        app.include_router(motion_gif.router, prefix="/api/v1/images", tags=["Images"])
    except Exception as e:
        _route_load_failed("motion_gif", e)

    # 视频生成路由
    try:
        from app.api.v1 import videos
        app.include_router(videos.router, prefix="/api/v1/videos", tags=["Videos"])
    except Exception as e:
        _route_load_failed("videos", e)

    try:
        from app.api.v1 import tts
        app.include_router(tts.router, prefix="/api/v1/tts", tags=["TTS"])
    except Exception as e:
        _route_load_failed("tts", e)

    try:
        from app.api.v1 import breaker
        app.include_router(breaker.router, prefix="/api/v1/breaker", tags=["Breaker"])
    except Exception as e:
        _route_load_failed("breaker", e)

    # 视频下载解析路由
    try:
        from app.api.v1 import download
        app.include_router(download.router, prefix="/api/v1/download", tags=["Download"])
    except Exception as e:
        _route_load_failed("download", e)

    # 图片编辑器路由
    try:
        from app.api.v1 import image_editor
        app.include_router(image_editor.router, prefix="/api/v1/image-editor", tags=["Image Editor"])
    except Exception as e:
        _route_load_failed("image_editor", e)

    try:
        from app.api.v1 import cutclaw
        app.include_router(cutclaw.router, prefix="/api/v1/clip/cutclaw", tags=["Clip — CutClaw"])
    except Exception as e:
        _route_load_failed("cutclaw", e)

    try:
        from app.api.v1 import clip
        app.include_router(clip.router, prefix="/api/v1/clip", tags=["Clip — NarratoAI / MoE"])
    except Exception as e:
        _route_load_failed("clip", e)

    try:
        from app.api.v1 import story
        app.include_router(story.router, prefix="/api/v1/story", tags=["Story Maker"])
    except Exception as e:
        _route_load_failed("story", e)

    try:
        from app.api.v1 import creative_projects
        app.include_router(creative_projects.router, prefix="/api/v1/creative-projects", tags=["Creative Projects"])
    except Exception as e:
        _route_load_failed("creative_projects", e)

    try:
        from app.api.v1 import writing_styles
        app.include_router(writing_styles.router, prefix="/api/v1/writing-styles", tags=["Writing Styles"])
    except Exception as e:
        _route_load_failed("writing_styles", e)

    # 创作项目 → 番茄小说 发布路由（异步，与 creative-projects 同前缀）
    try:
        from app.api.v1 import creative_fanqie
        app.include_router(creative_fanqie.router, prefix="/api/v1/creative-projects", tags=["Creative Projects — Fanqie"])
    except Exception as e:
        _route_load_failed("creative_fanqie", e)

    # 小说来源 → 世界项目提取路由
    try:
        from app.api.v1 import novel_sources
        app.include_router(novel_sources.router, tags=["Novel Sources"])
    except Exception as e:
        _route_load_failed("novel_sources", e)

    # 任务管理路由
    try:
        from app.api.v1 import canvas
        app.include_router(canvas.router, prefix="/api/v1/canvas", tags=["Creative Canvas"])
    except Exception as e:
        _route_load_failed("canvas", e)

    try:
        from app.api.v1 import previs
        app.include_router(previs.router, prefix="/api/v1/previs", tags=["3D Director Previs"])
    except Exception as e:
        _route_load_failed("previs", e)

    try:
        from app.api.v1 import image_prompts
        app.include_router(image_prompts.router, prefix="/api/v1/image-prompts", tags=["Image Prompt References"])
    except Exception as e:
        _route_load_failed("image_prompts", e)

    try:
        from app.api.v1 import tasks
        app.include_router(tasks.router, prefix="/api/v1/tasks", tags=["Tasks"])
    except Exception as e:
        _route_load_failed("tasks", e)

    # 平台事件日志 / 运行日志
    try:
        from app.api.v1 import logs
        app.include_router(logs.router, prefix="/api/v1/logs", tags=["Logs"])
    except Exception as e:
        _route_load_failed("logs", e)

    # 系统设置路由
    try:
        from app.api.v1 import settings
        app.include_router(settings.router, prefix="/api/v1/settings", tags=["Settings"])
    except Exception as e:
        _route_load_failed("settings", e)

    # 素材资产库路由
    try:
        from app.api.v1 import assets
        app.include_router(assets.router, prefix="/api/v1/assets", tags=["Assets"])
    except Exception as e:
        _route_load_failed("assets", e)

    # 标签系统路由
    try:
        from app.api.v1 import tags
        app.include_router(tags.router, prefix="/api/v1", tags=["Tags"])
    except Exception as e:
        _route_load_failed("tags", e)

    # 资产中枢路由（三层架构：AssetNode / AssetVersion / AssetRepresentation）
    try:
        from app.api.v1 import asset_hub
        app.include_router(asset_hub.router, prefix="/api/v1/asset-hub", tags=["Asset Hub"])
    except Exception as e:
        _route_load_failed("asset_hub", e)

    # 向量搜索路由
    try:
        from app.api.v1 import search
        app.include_router(search.router, prefix="/api/v1", tags=["Search"])
    except Exception as e:
        _route_load_failed("search", e)

    # 谱系追踪路由
    try:
        from app.api.v1 import lineage
        app.include_router(lineage.router, prefix="/api/v1", tags=["Lineage"])
    except Exception as e:
        _route_load_failed("lineage", e)

    # 模型管理路由
    try:
        from app.api.v1 import models
        app.include_router(models.router, prefix="/api/v1", tags=["Models"])
    except Exception as e:
        _route_load_failed("models", e)

    # 3D 模型路由
    try:
        from app.api.v1 import model3d
        app.include_router(model3d.router, prefix="/api/v1", tags=["3D Models"])
    except Exception as e:
        _route_load_failed("model3d", e)

    try:
        from app.api.v1 import model3d_workspace
        app.include_router(model3d_workspace.router, prefix="/api/v1/model-3d", tags=["Image to 3D"])
    except Exception as e:
        _route_load_failed("image-to-3D workspace", e)

    # 剪映草稿路由
    try:
        from app.api.v1 import jianying
        app.include_router(jianying.router, prefix="/api/v1", tags=["JianYing"])
    except Exception as e:
        _route_load_failed("jianying", e)

    # 导出 + 质量路由
    try:
        from app.api.v1 import export
        app.include_router(export.router, prefix="/api/v1", tags=["Export"])
    except Exception as e:
        _route_load_failed("export", e)

    # 角色管理路由
    try:
        from app.api.v1 import characters
        app.include_router(characters.router, prefix="/api/v1/characters", tags=["Characters"])
    except Exception as e:
        _route_load_failed("characters", e)

    # Live2D 工厂路由
    try:
        from app.api.v1 import live2d
        app.include_router(live2d.router, prefix="/api/v1/live2d", tags=["Live2D Factory"])
    except Exception as e:
        _route_load_failed("live2d", e)

    # Live2D 皮套工作台（拆层 / PSD 导出 / 文件访问；与上面老实验接口同前缀）
    try:
        from app.api.v1 import live2d_parts
        app.include_router(live2d_parts.router, prefix="/api/v1/live2d", tags=["Live2D 工厂"])
    except Exception as e:
        _route_load_failed("live2d_parts", e)

    # 木偶动图路由（cos 场照 → 会动的循环动图；与 Live2D 皮套是两条线）
    try:
        from app.api.v1 import puppet_motion
        app.include_router(puppet_motion.router, prefix="/api/v1/puppet-motion", tags=["木偶动图"])
    except Exception as e:
        _route_load_failed("puppet_motion", e)

    # ComfyUI 管理路由
    try:
        from app.api.v1 import comfyui
        app.include_router(comfyui.router, prefix="/api/v1/comfyui", tags=["ComfyUI"])
    except Exception as e:
        _route_load_failed("comfyui", e)

    # 视频剪辑操作路由
    try:
        from app.api.v1 import clip_ops
        app.include_router(clip_ops.router, prefix="/api/v1/clip-ops", tags=["Clip Operations"])
    except Exception as e:
        _route_load_failed("clip_ops", e)

    # WebSocket 实时推送路由
    try:
        from app.api.v1 import ws
        app.include_router(ws.router, prefix="/api/v1/ws", tags=["WebSocket"])
    except Exception as e:
        _route_load_failed("ws", e)

    # 字幕管理路由
    try:
        from app.api.v1 import subtitles
        app.include_router(subtitles.router, prefix="/api/v1/subtitles", tags=["Subtitles"])
    except Exception as e:
        _route_load_failed("subtitles", e)

    # BGM 配乐路由
    try:
        from app.api.v1 import bgm
        app.include_router(bgm.router, prefix="/api/v1/bgm", tags=["BGM"])
    except Exception as e:
        _route_load_failed("bgm", e)

    # Agent 智能助手路由
    try:
        from app.api.v1 import agent
        app.include_router(agent.router, prefix="/api/v1/agent", tags=["Agent"])
    except Exception as e:
        _route_load_failed("agent", e)

    # 素材采集路由（MediaCrawler 集成）
    try:
        from app.api.v1 import crawler
        app.include_router(crawler.router, prefix="/api/v1/crawler", tags=["Crawler"])
    except Exception as e:
        _route_load_failed("crawler", e)

    # 用户查询路由（抖音/小红书 的用户搜索 / 资料 / 作品列表）
    #
    # 统一成 /api/v1/users/*?platform=xxx，前端可共用同一个面板。
    # B站保持既有 /api/v1/bilibili/up/* 不变（不破坏既有调用）。
    #
    # ⚠️ 这里必须写成 `users.router`（不能起别名如 `users_api.router`）：
    # `tools/generate_api_surface.py` 靠 `xxx.router` 里的 `xxx` 找
    # `app/api/v1/{xxx}.py`，起了别名它会找不到文件、**静默漏掉这些路由**
    # （实测：起了别名后 3 个端点全都没进 API_SURFACE.md）。
    try:
        from app.api.v1 import users
        app.include_router(users.router, prefix="/api/v1/users", tags=["Users"])
    except Exception as e:
        _route_load_failed("users", e)

    # B站专属路由（模块化结构）
    try:
        from app.services.platforms.bilibili.routes import router as bili_router
        app.include_router(bili_router, prefix="/api/v1/bilibili", tags=["Crawler — Bilibili"])
    except Exception as e:
        _route_load_failed("bilibili", e)

    # 番茄小说作家后台路由（模块化结构）
    try:
        from app.services.platforms.fanqie.routes import router as fanqie_router
        app.include_router(fanqie_router, prefix="/api/v1/fanqie", tags=["Crawler — Fanqie"])
    except Exception as e:
        _route_load_failed("fanqie", e)

    # 抖音平台路由（模块化结构；搜索也可走 /api/v1/crawler/search-enhanced?platform=douyin）
    try:
        from app.services.platforms.douyin.routes import router as douyin_router
        app.include_router(douyin_router, prefix="/api/v1/douyin", tags=["Crawler — Douyin"])
    except Exception as e:
        _route_load_failed("douyin", e)

    # 小红书平台路由（登录态体检；搜索走 crawler 的 patchright 模式）
    try:
        from app.services.platforms.xiaohongshu.routes import router as xhs_router
        app.include_router(xhs_router, prefix="/api/v1/xhs", tags=["Crawler — Xiaohongshu"])
    except Exception as e:
        _route_load_failed("xhs", e)

    # Novel 小说路由
    try:
        from app.api.v1 import novels
        app.include_router(novels.router, prefix="/api/v1/novels", tags=["Novels"])
    except Exception as e:
        _route_load_failed("novels", e)

    # 书源管理路由（阅读App兼容）
    try:
        from app.api.v1 import book_sources
        app.include_router(book_sources.router, prefix="/api/v1/book-sources", tags=["Book Sources"])
    except Exception as e:
        _route_load_failed("book_sources", e)

    # 平台连接器路由（统一凭证架构）
    try:
        from app.api.v1 import platforms
        app.include_router(platforms.router, prefix="/api/v1/platforms", tags=["Platform Connections"])
    except Exception as e:
        _route_load_failed("platforms", e)

    # Telegram 专用路由（MTProto 多步登录 + 频道能力）
    #
    # 为什么不并进 platforms：Telegram 的登录是**多步状态机**
    # （api_id/api_hash → 手机号 → 验证码 → 可选两步验证密码），
    # 与其它平台"抓一次 cookie"完全不同（2026-10-01）。
    try:
        from app.api.v1 import telegram
        app.include_router(telegram.router, prefix="/api/v1", tags=["Telegram"])
    except Exception as e:
        _route_load_failed("telegram", e)

    # **批量下载队列**（可恢复）—— 2026-10-01 加
    #
    # `POST /download/batches` 提交一批、`GET` 看进度、
    # `POST /{id}/resume` **只续跑没成功的**。
    # 状态落盘（batches.json），所以重启后进度不丢。
    try:
        from app.api.v1 import download_batch_routes
        app.include_router(
            download_batch_routes.router,
            prefix="/api/v1/download",
            tags=["Download Batch"],
        )
    except Exception as e:
        _route_load_failed("download_batch", e)

    # **统一**评论接口（所有平台一个入口）
    #
    # 原来评论只有 B站有（`/api/v1/bilibili/comments`），
    # 前端的评论 tab 也只在 B站分支渲染（2026-10-01）。
    # 统一入口让未实现的平台**明确报 501 + 原因**，
    # 而不是返回空列表（那会让用户以为"这条没评论"）。
    try:
        from app.api.v1 import comments
        app.include_router(comments.router, prefix="/api/v1/comments", tags=["Comments"])
    except Exception as e:
        _route_load_failed("comments", e)

    # **平台健康度统计**（历史成功率/耗时，读 platform_event_logs）
    #
    # ⚠️ 与「体检」不同：体检是**实时探针**（现在行不行），
    # 这个是**历史统计**（最近稳不稳）。2026-10-01 加。
    try:
        from app.api.v1 import platform_stats
        app.include_router(
            platform_stats.router,
            prefix="/api/v1/platforms",
            tags=["Platform Stats"],
        )
    except Exception as e:
        _route_load_failed("platform_stats", e)

    # **采集浏览器 profile 缓存占用 / 清理**（2026-10-03）
    #
    # 持久化 profile 只增不减，实测 9 平台合计 1.2GB，其中约 98% 是可丢弃的
    # HTTP 响应缓存（241MB WebP 封面 + 4.5MB gzip JS + V8 Code Cache）。
    # 单独开接口而不是塞进 accounts：它管的是**磁盘占用**，
    # 与"账号是否可用"是两件事。
    try:
        from app.api.v1 import browser_profile_cache
        app.include_router(
            browser_profile_cache.router,
            prefix="/api/v1/browser-profiles",
            tags=["Browser Profiles"],
        )
    except Exception as e:
        _route_load_failed("browser_profile_cache", e)

    # **统一**平台体检（所有平台一个入口）
    #
    # 原来体检是各平台各写一份（B站/抖音/小红书），结果**前端只接了 B站那个**
    # —— 用户看到"为什么只有 B站有体检按钮"（2026-10-01）。
    # 统一入口用"最小搜索探针"，覆盖所有平台（含免登录的 YouTube/Telegram）。
    try:
        from app.services.platforms import health_routes
        app.include_router(
            health_routes.router, prefix="/api/v1/platforms", tags=["Platform Health"]
        )
    except Exception as e:
        _route_load_failed("platform health", e)

    # AI 连接器路由
    try:
        from app.api.v1 import ai_connectors
        app.include_router(ai_connectors.router, prefix="/api/v1/ai/connectors", tags=["AI Connectors"])
    except Exception as e:
        _route_load_failed("ai_connectors", e)

    # 外部 Agent API Key 管理
    try:
        from app.api.v1 import external_api_keys
        app.include_router(external_api_keys.router, prefix="/api/v1/external-api-keys", tags=["External API Keys"])
    except Exception as e:
        _route_load_failed("external_api_keys", e)

    # 分镜拆分（画布「AI 拆镜」→ 镜头卡网格的数据来源）
    try:
        from app.api.v1 import storyboard
        app.include_router(storyboard.router, prefix="/api/v1/storyboard", tags=["Storyboard"])
    except Exception as e:
        _route_load_failed("storyboard", e)

    try:
        from app.api.v1 import auth
        app.include_router(auth.router, prefix="/api/v1/auth", tags=["Authentication"])
    except Exception as e:
        _route_load_failed("auth", e)

    try:
        from app.api.v1 import ai_capabilities
        app.include_router(ai_capabilities.router, prefix="/api/v1/ai", tags=["AI Capabilities"])
    except Exception as e:
        _route_load_failed("ai_capabilities", e)

    # Cookie 自动获取路由（Playwright + QrCode + WebSocket）
    try:
        from app.api.v1 import cookie_acquisition
        app.include_router(cookie_acquisition.router, prefix="/api/v1", tags=["Cookie Acquisition"])
    except Exception as e:
        _route_load_failed("cookie_acquisition", e)

    # 通用代理路由（图片代理等）
    try:
        from app.api.v1 import proxy
        app.include_router(proxy.router, prefix="/api/v1/proxy", tags=["Proxy"])
    except Exception as e:
        _route_load_failed("proxy", e)

    # 微信公众号路由
    try:
        from app.api.v1 import wechat_mp
        app.include_router(wechat_mp.router, prefix="/api/v1/wechat-mp", tags=["Wechat MP"])
    except Exception as e:
        _route_load_failed("wechat_mp", e)

    # EPUB 电子书路由
    try:
        from app.api.v1 import ebook
        app.include_router(ebook.router, prefix="/api/v1/ebook", tags=["Ebook"])
    except Exception as e:
        _route_load_failed("ebook", e)

    # Torrent downloads
    try:
        from app.api.v1 import torrents
        app.include_router(torrents.router, prefix="/api/v1/torrents", tags=["Torrents"])
    except Exception as e:
        _route_load_failed("torrents", e)

    # 本地文档阅读器路由
    try:
        from app.api.v1 import reader
        app.include_router(reader.router, prefix="/api/v1/reader", tags=["Reader"])
    except Exception as e:
        _route_load_failed("reader", e)

_register_routes()


# =============================================================================
# 静态文件服务（上传目录）
# =============================================================================

from pathlib import Path

# 确保 uploads 目录存在
uploads_dir = Path(__file__).parent.parent / "uploads"
uploads_dir.mkdir(parents=True, exist_ok=True)

# 挂载 uploads 目录为静态文件目录
app.mount("/uploads", StaticFiles(directory=str(uploads_dir)), name="uploads")

# 挂载 3D 模型存储目录（绑骨蒙皮等外部 API 需要可公开访问的模型 URL）
model3d_storage_dir = Path(__file__).parent.parent / "storage" / "model3d"
model3d_storage_dir.mkdir(parents=True, exist_ok=True)
app.mount("/model3d-files", StaticFiles(directory=str(model3d_storage_dir)), name="model3d-files")
