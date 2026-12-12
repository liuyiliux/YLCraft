"""连接器近期健康的回归用例（B5）。

判据只有一条：**同一个 provider 最近一次失败是否比最近一次成功更晚**。
真正会「偷偷算错」的是两处：
  ① 时间比较方向（失败晚于成功 → 坏；成功晚于失败 → 自动恢复）；
  ② 分类顺序（内容审核的报文里同时含 403 与 Upstream request failed，
     必须先判审核，否则用户被误导去换 Key / 充钱）。

所以这里分两层测：
  · 判定逻辑用 fake session 精确驱动（不依赖真实 DB 的 loop/连接池，
    也与项目现有异步测试风格一致）；
  · 错误分类是纯函数，直接断言。
SQL 本身（GROUP BY + MAX）不是易错点，且有生产运行覆盖。
"""

from __future__ import annotations

import time

import pytest

from app.services.ai_connector import health as health_mod
from app.services.ai_connector.health import (
    HEALTH_WINDOW_SECONDS,
    classify_connector_error,
    recent_connector_health,
)


class _FakeResult:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _FakeSession:
    """按调用顺序返回预置批次：第 1 次是 (provider,status,max_at)，第 2 次是 (provider,error,at)。"""

    def __init__(self, batches):
        self._batches = list(batches)
        self._i = 0

    async def exec(self, _stmt):
        rows = self._batches[self._i] if self._i < len(self._batches) else []
        self._i += 1
        return _FakeResult(rows)


class _FakeSessionCtx:
    def __init__(self, batches):
        self._session = _FakeSession(batches)

    async def __aenter__(self):
        return self._session

    async def __aexit__(self, *exc):
        return False


def _patch(monkeypatch, batches):
    monkeypatch.setattr(health_mod, "get_async_session", lambda: _FakeSessionCtx(batches))


@pytest.mark.asyncio
async def test_failed_after_success_is_broken(monkeypatch):
    """先成功、后失败 → 判为坏，并带出失败类型。"""
    now = time.time()
    summary = [("p1", "success", now - 20), ("p1", "failed", now - 10)]
    detail = [("p1", "401 InvalidApiKey", now - 10)]
    _patch(monkeypatch, [summary, detail])

    health = await recent_connector_health({"p1"})
    assert "p1" in health
    assert health["p1"]["kind"] == "auth"
    assert "InvalidApiKey" in health["p1"]["error"]


@pytest.mark.asyncio
async def test_success_after_failure_is_healthy(monkeypatch):
    """先失败、后成功 → 自动恢复，不再出现在坏名单里（成功一次就够）。"""
    now = time.time()
    # 成功的 max_at 比失败更晚
    summary = [("p2", "failed", now - 20), ("p2", "success", now - 10)]
    _patch(monkeypatch, [summary])

    health = await recent_connector_health({"p2"})
    assert "p2" not in health, "成功一次就该自动恢复"


@pytest.mark.asyncio
async def test_only_failure_without_success_is_broken(monkeypatch):
    """从没成功过、只失败过 → 仍算坏（新配的 Key 一上手就错）。"""
    now = time.time()
    summary = [("p3", "failed", now - 5)]
    detail = [("p3", "insufficient_quota", now - 5)]
    _patch(monkeypatch, [summary, detail])

    health = await recent_connector_health({"p3"})
    assert "p3" in health
    assert health["p3"]["kind"] == "quota"


@pytest.mark.asyncio
async def test_failure_without_error_text_still_flagged(monkeypatch):
    """失败过但没留下 error 文案的，也要标坏（至少能说「最近失败过」）。"""
    now = time.time()
    summary = [("p4", "failed", now - 5)]
    detail = []  # error IS NOT NULL 过滤后为空
    _patch(monkeypatch, [summary, detail])

    health = await recent_connector_health({"p4"})
    assert "p4" in health
    assert health["p4"]["kind"] == ""


@pytest.mark.asyncio
async def test_provider_not_in_query_returns_empty(monkeypatch):
    """没被问到就不查（避免把全库日志拽出来）。"""
    _patch(monkeypatch, [])
    assert await recent_connector_health(set()) == {}


def test_window_is_twelve_hours():
    """窗口口径写死 12 小时；改了要同步改这里（否则老失败会被一直当真）。"""
    assert HEALTH_WINDOW_SECONDS == 12 * 3600


# ---------------------------------------------------------------------------
# 错误分类：纯函数，重点是顺序（审核必须先于 403）
# ---------------------------------------------------------------------------

def test_classify_content_policy_wins_over_403():
    """内容审核报文里同时含 403 与 Upstream request failed —— 必须先判审核，
    否则用户被误导去换 Key / 充钱。"""
    text = "403 Upstream request failed: content_policy violation detected"
    assert classify_connector_error(text) == "content_policy"


def test_classify_auth():
    assert classify_connector_error("401 InvalidApiKey: invalid api-key") == "auth"
    assert classify_connector_error("Unauthorized") == "auth"


def test_classify_blocked():
    assert classify_connector_error("403 Upstream request failed. Please retry later.") == "blocked"


def test_classify_quota():
    assert classify_connector_error("429 insufficient_quota") == "quota"
    assert classify_connector_error("账户欠费") == "quota"


def test_classify_network():
    assert classify_connector_error("timeout while reading response") == "network"
    assert classify_connector_error("connection reset") == "network"


def test_classify_unknown_and_empty():
    assert classify_connector_error("") == ""
    assert classify_connector_error(None) == ""
    assert classify_connector_error("something weird happened") == ""
