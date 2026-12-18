"""小红书扫码登录（纯 HTTP 协议）回归测试 —— 2026-12-16。

覆盖：
  · `_qrcode_registry` 注册了 xhs（前端「扫码登录」tab 才不会再报"暂不支持"）
  · 创建二维码：activate → qrcode/create → 返回 PNG data URI
  · 轮询状态：0 waiting / 1 scanned / 2 confirmed（映射 session → web_session）/ 3 expired
  · 确认时没有返回登录会话 → 报错（不能把 activate 的游客 session 当登录成功）
  · 确认阶段被风控（HTTP 471）→ 抛出可读错误

网络全部用 httpx.MockTransport 拦掉，不发真实请求。
"""
from __future__ import annotations

import base64
import json

import httpx
import pytest

from app.services.cookies import platforms as platform_registry
from app.services.cookies.platforms import xiaohongshu as xhs_cookies
from app.services.cookies.platforms.xiaohongshu import XiaohongshuQrcodeAdapter


@pytest.fixture(autouse=True)
def _clean_sessions():
    xhs_cookies._QR_SESSIONS.clear()
    yield
    xhs_cookies._QR_SESSIONS.clear()


def _install_client(monkeypatch, handler):
    def _factory():
        return httpx.AsyncClient(transport=httpx.MockTransport(handler), timeout=5.0)

    monkeypatch.setattr(xhs_cookies, "_new_http_client", _factory)


def test_xhs_registered_as_qrcode_platform():
    assert "xhs" in platform_registry.get_supported_qrcode_platforms()
    assert isinstance(platform_registry.get_qrcode_adapter("xhs"), XiaohongshuQrcodeAdapter)


async def _create(monkeypatch, seen):
    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.path))
        if request.url.path == "/api/sns/web/v1/login/activate":
            return httpx.Response(
                200,
                json={
                    "success": True,
                    "code": 0,
                    "data": {
                        "user_id": "guest-user",
                        "session": "guest-session",
                        "secure_session": "Xguest-secure",
                    },
                },
            )
        if request.url.path == "/api/sns/web/v1/login/qrcode/create":
            assert json.loads(request.content) == {"qr_type": 1}
            # xhshow 签名头必须带上（小红书所有 API 都要 X-s / X-t）
            assert request.headers.get("x-s")
            assert request.headers.get("x-t")
            assert request.headers.get("cookie")
            return httpx.Response(
                200,
                json={
                    "success": True,
                    "code": 0,
                    "data": {
                        "qr_id": "qr-123",
                        "code": "code-456",
                        "url": "https://www.xiaohongshu.com/mobile/login?qrId=qr-123&xhs_code=code-456",
                    },
                },
            )
        raise AssertionError(f"未预期的请求：{request.url}")

    _install_client(monkeypatch, handler)
    adapter = XiaohongshuQrcodeAdapter()
    data = await adapter.generate_qrcode()
    assert data["qr_image_base64"].startswith("data:image/png;base64,")
    base64.b64decode(data["qr_image_base64"].split(",", 1)[1])
    assert data["session_key"]
    assert data["expires_in"] == 120
    return adapter, data["session_key"]


async def test_generate_qrcode_creates_image_and_session(monkeypatch):
    seen: list[tuple[str, str]] = []
    adapter, key = await _create(monkeypatch, seen)
    assert seen == [
        ("POST", "/api/sns/web/v1/login/activate"),
        ("POST", "/api/sns/web/v1/login/qrcode/create"),
    ]
    state = xhs_cookies._QR_SESSIONS[key]
    assert state["qr_id"] == "qr-123"
    assert state["code"] == "code-456"
    assert len(state["cookies"]["a1"]) == 52
    assert len(state["cookies"]["webId"]) == 32
    assert state["cookies"]["web_session"] == "guest-session"


async def test_check_status_waiting_and_scanned(monkeypatch):
    seen: list[tuple[str, str]] = []
    adapter, key = await _create(monkeypatch, seen)
    status = {"value": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/sns/web/v1/login/qrcode/status"
        assert request.url.params.get("qr_id") == "qr-123"
        assert request.url.params.get("code") == "code-456"
        assert request.headers.get("x-s")
        return httpx.Response(
            200,
            json={"success": True, "code": 0, "data": {"code_status": status["value"]}},
        )

    _install_client(monkeypatch, handler)
    assert (await adapter.check_status(key))["status"] == "waiting"
    status["value"] = 1
    assert (await adapter.check_status(key))["status"] == "scanned"


async def test_check_status_confirmed_maps_session_to_web_session(monkeypatch):
    seen: list[tuple[str, str]] = []
    adapter, key = await _create(monkeypatch, seen)

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/sns/web/v1/login/qrcode/status":
            return httpx.Response(
                200,
                json={
                    "success": True,
                    "code": 0,
                    "data": {
                        "code_status": 2,
                        "login_info": {
                            "session": "real-session",
                            "secure_session": "Xreal-secure",
                            "user_id": "user-789",
                        },
                    },
                },
            )
        if request.url.path == "/api/sns/web/v2/user/me":
            return httpx.Response(
                200,
                json={
                    "success": True,
                    "data": {
                        "user_id": "user-789",
                        "nickname": "测试猫",
                        "imageb": "https://img.example/a.jpg",
                    },
                },
            )
        raise AssertionError(f"未预期的请求：{request.url}")

    _install_client(monkeypatch, handler)
    result = await adapter.check_status(key)
    assert result["status"] == "confirmed"
    cookies = {c["name"]: c for c in result["cookies"]}
    assert cookies["web_session"]["value"] == "real-session"
    assert cookies["web_session_sec"]["value"] == "Xreal-secure"
    assert cookies["a1"]["value"] and len(cookies["a1"]["value"]) == 52
    assert all(c["domain"] == ".xiaohongshu.com" for c in result["cookies"])
    info = result["account_info"]
    assert info["account_id"] == "user-789"
    assert info["account_name"] == "测试猫"
    assert info["account_avatar"] == "https://img.example/a.jpg"
    # 确认后会话清理掉，避免复用
    assert (await adapter.check_status(key))["status"] == "expired"


async def test_check_status_expired(monkeypatch):
    seen: list[tuple[str, str]] = []
    adapter, key = await _create(monkeypatch, seen)

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"success": True, "code": 0, "data": {"code_status": 3}},
        )

    _install_client(monkeypatch, handler)
    assert (await adapter.check_status(key))["status"] == "expired"
    assert key not in xhs_cookies._QR_SESSIONS


async def test_confirm_without_real_session_is_rejected(monkeypatch):
    """确认时没返回新会话 → 报错；不能把 activate 的游客 session 当登录成功。"""
    seen: list[tuple[str, str]] = []
    adapter, key = await _create(monkeypatch, seen)

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"success": True, "code": 0, "data": {"code_status": 2, "login_info": {}}},
        )

    _install_client(monkeypatch, handler)
    with pytest.raises(RuntimeError, match="web_session"):
        await adapter.check_status(key)


async def test_confirm_risk_control_471_is_readable(monkeypatch):
    seen: list[tuple[str, str]] = []
    adapter, key = await _create(monkeypatch, seen)

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(471, json={"success": False, "code": 471, "msg": "需要验证"})

    _install_client(monkeypatch, handler)
    with pytest.raises(RuntimeError, match="471|人机验证"):
        await adapter.check_status(key)


def test_create_qrcode_url_rejects_unexpected_domain(monkeypatch):
    """二维码内容必须是小红书域名，防止意外链接被画成二维码。"""

    async def run():
        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path.endswith("/activate"):
                return httpx.Response(200, json={"success": True, "data": {}})
            return httpx.Response(
                200,
                json={
                    "success": True,
                    "data": {
                        "qr_id": "q",
                        "code": "c",
                        "url": "https://evil.example/login",
                    },
                },
            )

        _install_client(monkeypatch, handler)
        with pytest.raises(RuntimeError, match="域名"):
            await XiaohongshuQrcodeAdapter().generate_qrcode()

    import asyncio

    asyncio.run(run())
