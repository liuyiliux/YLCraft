"""连接器近期健康：从 platform_event_logs 推「这个后端是不是刚挂过」。

为什么要做：连接器 Key 过期、中转站上游挂掉时，上游往往只回一句
"Upstream request failed. Please retry later."（401/403 都被包成这一句），
调用方原样透出等于没说——用户不知道该改 Key、该充值，还是该换后端。

这里不改任何请求逻辑，只回答两个问题：
1. 这个连接器最近一次失败是不是比最近一次成功更晚（还坏着）；
2. 那次失败属于哪一类（Key 无效 / 额度 / 审核 / 上游拒绝 / 网络）。

判定口径：**成功一次就自动恢复**——只看时间先后，不落库、不设冷却期。
"""

from __future__ import annotations

import logging
import time
from typing import Any, Dict, Optional

from sqlalchemy import func, select

from app.db.database import get_async_session
from app.db.models.platform_log import PlatformEventLog

logger = logging.getLogger("ylcraft.ai_connector.health")

#: 只看最近多久的调用记录：更早的失败多半已经修好了，不再当真
HEALTH_WINDOW_SECONDS = 12 * 3600


def classify_connector_error(text: Optional[str]) -> str:
    """把上游错误归成几类：auth / quota / content_policy / blocked / network。"""
    lower = (text or "").lower()
    if not lower:
        return ""
    # 内容审核要先判：它的报文里也带 "Upstream request failed" 和 403
    if any(marker in lower for marker in ("content_policy", "content policy", "violat", "内容审核", "违规", "敏感")):
        return "content_policy"
    if any(marker in lower for marker in ("401", "invalidapikey", "invalid api key", "invalid api-key", "incorrect api key", "unauthorized", "authentication")):
        return "auth"
    if any(marker in lower for marker in ("429", "insufficient_quota", "quota", "额度", "余额", "欠费", "arrears")):
        return "quota"
    if any(marker in lower for marker in ("403", "forbidden", "upstream request failed", "upstream_error")):
        return "blocked"
    if any(marker in lower for marker in ("timeout", "timed out", "connection", "网络")):
        return "network"
    return ""


async def recent_connector_health(names: set[str]) -> Dict[str, Dict[str, Any]]:
    """每个连接器「最近一次失败」的信息；失败之后又成功过的算健康。

    返回 ``{name: {"error": str, "kind": str, "at": float}}``，只含确实还坏着的。
    查不到（表不存在/连接失败）就返回空——健康信息只是锦上添花，不能拖垮调用方。
    """
    if not names:
        return {}
    since = time.time() - HEALTH_WINDOW_SECONDS
    try:
        async with get_async_session() as session:
            # 先按 (provider, status) 取最近一次，再比「最后一次失败」和「最后一次成功」谁更晚
            summary_stmt = (
                select(
                    PlatformEventLog.provider,
                    PlatformEventLog.status,
                    func.max(PlatformEventLog.created_at),
                )
                .where(PlatformEventLog.created_at >= since)
                .where(PlatformEventLog.provider.in_(list(names)))
                .group_by(PlatformEventLog.provider, PlatformEventLog.status)
            )
            latest: Dict[str, Dict[str, float]] = {}
            for provider, status, created_at in (await session.exec(summary_stmt)).all():
                latest.setdefault(provider, {})[str(status or "")] = float(created_at or 0)

            broken = {
                name: stamps
                for name, stamps in latest.items()
                if stamps.get("failed", 0) > stamps.get("success", 0)
            }
            if not broken:
                return {}

            # 只有失败原文才能判出是哪类错（401 / 403 / 审核）
            detail_stmt = (
                select(PlatformEventLog.provider, PlatformEventLog.error, PlatformEventLog.created_at)
                .where(PlatformEventLog.created_at >= since)
                .where(PlatformEventLog.status == "failed")
                .where(PlatformEventLog.provider.in_(list(broken)))
                .where(PlatformEventLog.error.is_not(None))
                .order_by(PlatformEventLog.created_at.desc())
            )
            details = (await session.exec(detail_stmt)).all()
    except Exception as exc:
        logger.debug("[connector-health] 读取近期失败记录失败: %s", exc)
        return {}

    health: Dict[str, Dict[str, Any]] = {}
    for provider, error, created_at in details:
        if provider in health:
            continue  # 倒序取，第一条就是最近一次失败
        health[provider] = {
            "error": str(error or ""),
            "kind": classify_connector_error(error),
            "at": float(created_at or 0),
        }
    for name, stamps in broken.items():
        # 失败过但没留下 error 文案的，也标一下，前端至少能说「最近失败过」
        health.setdefault(name, {"error": "", "kind": "", "at": stamps.get("failed", 0)})
    return health
