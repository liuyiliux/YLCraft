"""
YLCraft — 小红书平台适配器

登录检测 + 账号信息提取

2026-09-26 实测更正：
  原先 detect() 里 `if "/explore" in page.url or "/user/profile" in page.url: return True`
  是**错的**方向——这两个路径未登录也能打开（/user/profile 直接访问不跳转），
  会把游客误判成已登录。

  实测未登录基线（headless，干净 profile）：
    访问 /explore  → 被重定向到 /login?redirectPath=...   ← 可靠信号
    页面 [class*="login"] 命中 3 个，[class*="avatar"] 命中 0 个
    user/me 接口返回 500（网关拒绝），**不能**作为判据

  所以判据改为：
    1) URL 落在 /login → 明确未登录（最强、最稳）
    2) 出现用户头像 → 已登录
    3) 都判不出 → 未登录（宁可不保存，也不存一个假连接）
"""

from __future__ import annotations

import base64
import io
import logging
import secrets
import time
from typing import Any, Dict, Optional
from urllib.parse import urlparse

import httpx
import qrcode

from app.services.cookies.base import PlatformDetector, QrcodeAdapter

logger = logging.getLogger("ylcraft.cookies.xhs")


class XhsDetector(PlatformDetector):
    """小红书登录检测"""

    async def detect(self, page) -> bool:
        """检测用户是否已登录小红书。

        ## 判据顺序

          1. 落在 /login → False（实测未登录必被重定向到这里）
          2. 头像元素 **且** 有 `web_session` → True
          3. 其余 → False（不猜）

        ## ⚠️ 为什么加 "且有 web_session"

        用户反馈"扫码登录后关掉浏览器，再搜索就不弹浏览器了"。

        实测原因：持久化 profile 里**残留着上次的 `web_session`**，
        于是页面直接进 `/explore`（不跳登录页）、DOM 里也有
        `.reds-avatar` → 检测器判"已登录" → **4 秒内保存并关闭**，
        用户**根本来不及扫码**。

        加一层 cookie 检查能挡掉"只有残留 DOM、没有凭证"的情况。

        ## ⚠️ 试过但**行不通**的方案：接口验证（2026-09-28）

        我一度改成"调 `user/me` 验证登录态真的可用"，但实测：
        `user/me` / `config` / `homefeed` **全部返回 500
        `create invoker failed, service: jarvis-gateway-default`**
        —— 小红书网关对这些接口一律拒绝，**与登录态无关**。
        `user_selfinfo`（edith 域）则是 406 跨域。

        所以**没有可用的 HTTP 判据**，只能靠 DOM + cookie 组合。
        （本文件顶部的历史注释也早就记过"user/me 不能作为判据"。）
        """
        url = page.url or ""

        # 1. 明确未登录：被重定向到登录页（含二维码/手机号登录界面）
        if "/login" in url:
            return False

        # 2. 头像元素 + 有效凭证
        try:
            for sel in (
                ".user-info .avatar",
                '[class*="side-bar"] [class*="avatar"]',
                '[class*="user"] img[class*="avatar"]',
                ".reds-avatar",
            ):
                el = await page.query_selector(sel)
                if el:
                    # ⚠️ **光看头像 + 有 web_session 不够**（2026-09-29 修）
                    #
                    # 用户反馈"小红书扫码又获取不到 cookie 了，进度卡在 45%"。
                    # 实测原因：持久化 profile 里**残留着已失效的
                    # `web_session`** —— 页面能正常渲染（有头像元素）、
                    # cookie 里也确实有 `web_session`，但那个 session
                    # **早就过期了**（主站正文写着"电脑设备登录超限，请重新登录"）。
                    #
                    # 于是检测器判"已登录" → 保存旧 cookie → 关窗口，
                    # 用户**扫码也没用**（窗口已经关了/被判定完成）。
                    #
                    # 所以再加一道**页面文案**判据：出现登录提示词就是未登录。
                    if await self._shows_login_prompt(page):
                        logger.info(
                            "[XhsDetector] 页面出现登录提示（登录态已失效），"
                            "判为未登录 —— 请扫码重新登录"
                        )
                        return False
                    if await self._has_session_cookie(page):
                        return True
                    logger.info(
                        "[XhsDetector] 页面有头像元素但没有 web_session，"
                        "判为未登录（可能是上次登录的残留 DOM）"
                    )
                    return False
        except Exception as exc:
            logger.debug("[XhsDetector] 头像探测失败：%s", exc)

        # 3. 判不出来就是没登录——不能把"不确定"当成"已登录"，
        #    否则会保存一个没有登录凭证的废连接，后面搜索全部失败还查不出原因。
        return False

    # 页面出现这些词 → 明确是"未登录/登录态失效"
    #
    # 实测来源（2026-09-29）：
    #   · 登录态过期时主站正文："**电脑设备登录超限，请重新登录**"
    #     （小红书对同时在线设备数有限制）
    #   · 未登录时登录页正文："扫码登录 / 手机号登录 / 获取验证码"
    LOGIN_PROMPT_WORDS = (
        "电脑设备登录超限",
        "请重新登录",
        "扫码登录",
        "手机号登录",
        "获取验证码",
        "登录后查看",
    )

    @classmethod
    async def _shows_login_prompt(cls, page) -> bool:
        """页面是否出现"请登录"提示 —— 比"头像 + cookie 存在"更可靠。

        因为**过期的 web_session 依然存在**，只查存在性会误判（实测踩过）。
        """
        try:
            text = await page.evaluate(
                "() => (document.body.innerText || '').slice(0, 4000)"
            )
            if not isinstance(text, str):
                return False
            return any(w in text for w in cls.LOGIN_PROMPT_WORDS)
        except Exception as exc:
            logger.debug("[XhsDetector] 登录提示探测失败：%s", exc)
            return False

    @staticmethod
    async def _has_session_cookie(page) -> bool:
        """检查持久化 profile 里有没有 `web_session`。"""
        try:
            cookies = await page.context.cookies()
            names = {c.get("name") for c in cookies}
            return "web_session" in names
        except Exception:
            return False

    async def extract_account_info(self, page) -> dict:
        """提取小红书账号信息（DOM；接口在未登录/网关拒绝时不可用）。"""
        info = {
            "account_id": None,
            "account_name": None,
            "account_avatar": None,
            "account_url": None,
        }
        try:
            # 头像
            avatar_el = await page.query_selector(
                '.user-info .avatar img, [class*="side-bar"] [class*="avatar"] img'
            )
            if avatar_el:
                info["account_avatar"] = await avatar_el.get_attribute("src") or ""
            # 昵称
            name_el = await page.query_selector(
                '[class*="nickname"], .user-info .name, [class*="user-name"]'
            )
            if name_el:
                info["account_name"] = (await name_el.inner_text()).strip()
        except Exception as exc:
            logger.debug("[XhsDetector] 提取账号信息失败：%s", exc)
        return info


# =============================================================================
# 扫码登录（纯 HTTP 协议）—— 2026-12-16
# =============================================================================
#
# ## 为什么不用无头浏览器截登录页二维码
#
# 实测（2026-12-16）：容器里 Patchright 无头打开 `www.xiaohongshu.com/login`
# 和 `/explore` 都被重定向到 `/website-login/error?error_code=300012
# 「当前网络存在风险，请切换可靠网络后重试」` —— 被风控拦在登录页之前，
# 拿不到二维码 DOM，而且不稳定（同一条链接下午还能打开，几小时后就 300012）。
#
# 小红书网页自己的扫码登录走的是纯 HTTP 协议（三个接口，xhshow 签名即可），
# 不需要浏览器、不依赖图形界面，容器里也能用：
#
#   1. POST /api/sns/web/v1/login/activate
#        → 建立游客会话（返回 session / secure_session，Set-Cookie 种 web_session）
#   2. POST /api/sns/web/v1/login/qrcode/create  body {"qr_type": 1}
#        → 返回 qr_id / code / url（url 就是二维码内容，本地用 qrcode 库画图）
#   3. GET  /api/sns/web/v1/login/qrcode/status?qr_id=...&code=...
#        → data.code_status：0 未扫 / 1 已扫待确认 / 2 已确认 / 3 已失效
#        → 2 时返回 login_info{session, secure_session, user_id}
#
# 实测（2026-12-16）：第 1、2、3 步（未扫码态）都返回 200 可用。
#
# ## 已知风险（真机扫码才能确认的最后一步）
#
# 社区记录（xhs-api / catbus）：确认登录这一步可能被平台要求人机验证
# （HTTP 471），且纯 HTTP 拿不到 `id_token` / `websectiga` 等浏览器侧 Cookie。
# 若真机扫码后报 471 或健康检查提示缺少 id_token，请回退到「Cookie 手动导入」。
# 这里把平台返回的 Set-Cookie 全量收下（有 id_token 就带上），不硬编码只留 4 个。

XHS_EDITH = "https://edith.xiaohongshu.com"
XHS_QR_ACTIVATE_URI = "/api/sns/web/v1/login/activate"
XHS_QR_CREATE_URI = "/api/sns/web/v1/login/qrcode/create"
XHS_QR_STATUS_URI = "/api/sns/web/v1/login/qrcode/status"
XHS_SELF_INFO_URI = "/api/sns/web/v2/user/me"

_XHS_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36"
)

# 进行中的扫码会话：session_key -> state
# 只存内存（与 QrcodeManager 的会话一样是内存态，后端重启即失效）。
_QR_SESSIONS: Dict[str, Dict[str, Any]] = {}
_QR_SESSION_TTL = 600  # 超过 10 分钟的残留清理掉


def _new_http_client() -> httpx.AsyncClient:
    """可被测试替换的 httpx 客户端工厂（单测用 MockTransport 注入）。"""
    return httpx.AsyncClient(timeout=15.0, follow_redirects=True)


def _generate_a1() -> str:
    """合成设备指纹 cookie `a1`（52 位十六进制，内嵌毫秒时间戳）。

    与参考实现一致（xhs-cli：52 位 hex，内嵌毫秒时间戳）。
    实测：用它签名的扫码创建/状态接口都返回 200。
    """
    ts_hex = format(int(time.time() * 1000), "x")
    raw = "19" + ts_hex + "".join(secrets.choice("0123456789abcdef") for _ in range(39))
    return raw[:52]


def _generate_webid() -> str:
    """合成匿名访客 ID `webId`（32 位十六进制）。"""
    return "".join(secrets.choice("0123456789abcdef") for _ in range(32))


def _header_cookie(cookies: Dict[str, str]) -> str:
    return "; ".join(f"{k}={v}" for k, v in cookies.items() if v)


def _base_headers(cookie: str) -> Dict[str, str]:
    return {
        "user-agent": _XHS_UA,
        "accept": "application/json, text/plain, */*",
        "accept-language": "zh-CN,zh;q=0.9",
        "content-type": "application/json;charset=UTF-8",
        "origin": "https://www.xiaohongshu.com",
        "referer": "https://www.xiaohongshu.com/",
        "cookie": cookie,
    }


def _merge_response_cookies(cookies: Dict[str, str], resp: httpx.Response) -> None:
    """把响应 Set-Cookie 里的小红书 cookie 并入会话（有 id_token 也保留）。"""
    try:
        for name, value in resp.cookies.items():
            if name and value:
                cookies[name] = value
    except Exception as exc:  # pragma: no cover - 极端响应
        logger.debug("[XhsQrcode] 合并响应 Cookie 失败：%s", exc)


def _make_qr_data_uri(url: str) -> str:
    """把二维码内容 URL 画成 PNG data URI（前端 <img src> 直接显示）。"""
    if not url:
        raise RuntimeError("小红书扫码接口没有返回二维码链接")
    img = qrcode.make(url)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode()
    return f"data:image/png;base64,{b64}"


def _cleanup_old_sessions() -> None:
    now = time.time()
    stale = [
        k for k, v in _QR_SESSIONS.items()
        if now - float(v.get("created_at") or 0) > _QR_SESSION_TTL
    ]
    for k in stale:
        _QR_SESSIONS.pop(k, None)


class XiaohongshuQrcodeAdapter(QrcodeAdapter):
    """小红书扫码登录适配器（纯 HTTP + xhshow 签名，无需浏览器）。

    流程：
      generate_qrcode() → activate（游客会话）→ qrcode/create → 本地画二维码
      check_status(key) → GET qrcode/status 轮询状态；确认时返回 Cookie 与账号信息
    """

    async def generate_qrcode(self) -> dict:
        from app.services.platforms.xiaohongshu.signing import sign_post

        _cleanup_old_sessions()
        cookies: Dict[str, str] = {
            "a1": _generate_a1(),
            "webId": _generate_webid(),
        }
        state: Dict[str, Any] = {
            "cookies": cookies,
            "created_at": time.time(),
            "qr_id": "",
            "code": "",
        }

        async with _new_http_client() as client:
            # 1) 游客会话（xhs-cli 里是可选步骤；能拿到 web_session 更稳）
            try:
                cookie_str = _header_cookie(cookies)
                sign = sign_post(XHS_QR_ACTIVATE_URI, cookie_str, {}, x_rap=True)
                resp = await client.post(
                    XHS_EDITH + XHS_QR_ACTIVATE_URI,
                    json={},
                    headers=_base_headers(cookie_str) | sign,
                )
                if resp.status_code == 200:
                    body = resp.json()
                    data = body.get("data") or {}
                    if data.get("session"):
                        cookies["web_session"] = str(data["session"])
                    if data.get("secure_session"):
                        cookies["web_session_sec"] = str(data["secure_session"])
                    _merge_response_cookies(cookies, resp)
                else:
                    logger.warning(
                        "[XhsQrcode] activate 失败（HTTP %s），继续尝试创建二维码",
                        resp.status_code,
                    )
            except Exception as exc:
                logger.warning("[XhsQrcode] activate 异常（继续创建二维码）：%s", exc)

            # 2) 创建登录二维码
            cookie_str = _header_cookie(cookies)
            payload = {"qr_type": 1}
            try:
                sign = sign_post(XHS_QR_CREATE_URI, cookie_str, payload, x_rap=True)
            except Exception as exc:
                raise RuntimeError(f"小红书扫码签名失败：{exc}") from exc
            try:
                resp = await client.post(
                    XHS_EDITH + XHS_QR_CREATE_URI,
                    json=payload,
                    headers=_base_headers(cookie_str) | sign,
                )
            except httpx.HTTPError as exc:
                raise RuntimeError(
                    f"连不上小红书扫码接口：{type(exc).__name__}: {exc}"
                ) from exc

        if resp.status_code == 461 or resp.status_code == 471:
            raise RuntimeError(
                f"小红书扫码接口被风控拦截（HTTP {resp.status_code}），"
                "请稍后重试或改用「Cookie」方式导入。"
            )
        if resp.status_code != 200:
            raise RuntimeError(
                f"小红书创建二维码失败：HTTP {resp.status_code} "
                f"（{resp.text[:120]!r}）"
            )
        try:
            body = resp.json()
        except Exception as exc:
            raise RuntimeError(f"小红书创建二维码返回非 JSON：{resp.text[:120]!r}") from exc
        if not body.get("success"):
            raise RuntimeError(
                f"小红书创建二维码失败：code={body.get('code')} msg={body.get('msg')!r}"
            )
        data = body.get("data") or {}
        qr_url = str(data.get("url") or "")
        qr_id = str(data.get("qr_id") or "")
        code = str(data.get("code") or "")
        if not qr_url or not qr_id or not code:
            raise RuntimeError(f"小红书创建二维码返回缺字段：{list(data.keys())}")
        # 链接域必须是小红书（防止把意外内容画成二维码）
        host = (urlparse(qr_url).hostname or "").lower()
        if not host.endswith("xiaohongshu.com") and not host.endswith("rednote.com"):
            raise RuntimeError(f"小红书返回了意外的二维码域名：{host!r}")

        _merge_response_cookies(cookies, resp)
        state["qr_id"] = qr_id
        state["code"] = code
        state["cookies"] = cookies

        session_key = secrets.token_urlsafe(16)
        _QR_SESSIONS[session_key] = state
        logger.info("[XhsQrcode] 二维码已生成（qr_id=%s）", qr_id)

        return {
            "qr_image_base64": _make_qr_data_uri(qr_url),
            "session_key": session_key,
            "expires_in": 120,
        }

    async def check_status(self, session_key: str) -> dict:
        from app.services.platforms.xiaohongshu.signing import sign_get

        state = _QR_SESSIONS.get(session_key)
        if not state:
            return {"status": "expired"}

        cookies: Dict[str, str] = state["cookies"]
        params = {"qr_id": state["qr_id"], "code": state["code"]}
        cookie_str = _header_cookie(cookies)
        try:
            sign = sign_get(XHS_QR_STATUS_URI, cookie_str, params)
        except Exception as exc:
            raise RuntimeError(f"小红书扫码状态签名失败：{exc}") from exc

        try:
            async with _new_http_client() as client:
                resp = await client.get(
                    XHS_EDITH + XHS_QR_STATUS_URI,
                    params=params,
                    headers=_base_headers(cookie_str) | sign,
                )
        except httpx.HTTPError as exc:
            # 轮询期间偶发网络抖动不直接判死，下一次轮询继续（总时长到点由管理器标过期）
            logger.warning("[XhsQrcode] 状态查询网络异常（继续轮询）：%s", exc)
            return {"status": "waiting"}

        if resp.status_code in (461, 471):
            _QR_SESSIONS.pop(session_key, None)
            raise RuntimeError(
                f"小红书扫码确认被风控拦截（HTTP {resp.status_code}，可能需要人机验证）。"
                "请稍后重试，或改用「Cookie」方式导入登录态。"
            )
        if resp.status_code != 200:
            # 轮询期间偶发网关错误不直接判死；QrcodeManager 会在总时长到点后标过期
            logger.warning("[XhsQrcode] 状态查询 HTTP %s：%s", resp.status_code, resp.text[:120])
            return {"status": "waiting"}
        try:
            body = resp.json()
        except Exception:
            logger.warning("[XhsQrcode] 状态查询返回非 JSON：%s", resp.text[:120])
            return {"status": "waiting"}

        if not body.get("success"):
            code = body.get("code")
            msg = body.get("msg")
            # 二维码失效在部分实现里用 success=false 表达
            if code == -100 or code == 300011 or code == 300012:
                raise RuntimeError(f"小红书扫码被拒绝：code={code} msg={msg!r}")
            logger.warning("[XhsQrcode] 状态查询失败：code=%s msg=%s", code, msg)
            return {"status": "waiting"}

        data = body.get("data") or {}
        code_status = data.get("code_status", data.get("codeStatus"))
        if code_status == 0:
            return {"status": "waiting"}
        if code_status == 1:
            return {"status": "scanned"}
        if code_status == 3:
            _QR_SESSIONS.pop(session_key, None)
            return {"status": "expired"}
        if code_status != 2:
            raise RuntimeError(f"小红书扫码返回未知状态：code_status={code_status!r}")

        # ---- 已确认：拿最终登录会话 ----
        _merge_response_cookies(cookies, resp)
        login_info: Dict[str, Any] = (
            data.get("login_info")
            or data.get("loginInfo")
            or body.get("login_info")
            or {}
        )
        new_session = (
            resp.cookies.get("web_session")
            or login_info.get("session")
            or data.get("session")
            or data.get("web_session")
        )
        new_secure = (
            resp.cookies.get("web_session_sec")
            or login_info.get("secure_session")
            or login_info.get("secureSession")
            or data.get("secure_session")
            or data.get("web_session_sec")
        )
        user_id = str(
            login_info.get("user_id")
            or data.get("user_id")
            or body.get("user_id")
            or ""
        )
        if not new_session:
            # 不能把 activate 阶段的游客 session 当成登录成功 —— 那会让保存的连接
            # 看起来有 web_session，实际是游客态（"显示正常、搜索一直失败"的老坑）
            raise RuntimeError(
                "扫码已确认，但接口没有返回登录会话（缺少 web_session）。"
                "请刷新二维码重试，或改用「Cookie」方式导入。"
            )
        cookies["web_session"] = str(new_session)
        if new_secure:
            cookies["web_session_sec"] = str(new_secure)

        account_info = await self._fetch_account_info(cookies, user_id)
        cookie_list = [
            {
                "name": name,
                "value": value,
                "domain": ".xiaohongshu.com",
                "path": "/",
                "secure": name in ("web_session", "web_session_sec", "id_token"),
                "expires": int(time.time()) + 86400 * 365,
            }
            for name, value in cookies.items()
            if name and value
        ]
        _QR_SESSIONS.pop(session_key, None)
        logger.info(
            "[XhsQrcode] 扫码登录确认成功（user_id=%s，cookie 字段=%s）",
            user_id or "未知", sorted(cookies.keys()),
        )
        return {
            "status": "confirmed",
            "cookies": cookie_list,
            "account_info": account_info,
        }

    async def _fetch_account_info(self, cookies: Dict[str, str], user_id: str) -> dict:
        """登录成功后尽量补昵称/头像；失败只留 user_id，不阻断保存。"""
        info = {
            "account_id": user_id or None,
            "account_name": None,
            "account_avatar": None,
            "account_url": None,
        }
        if not cookies.get("web_session"):
            return info
        from app.services.platforms.xiaohongshu.signing import sign_get

        try:
            cookie_str = _header_cookie(cookies)
            sign = sign_get(XHS_SELF_INFO_URI, cookie_str, {})
            async with _new_http_client() as client:
                resp = await client.get(
                    XHS_EDITH + XHS_SELF_INFO_URI,
                    headers=_base_headers(cookie_str) | sign,
                )
            if resp.status_code != 200:
                return info
            body = resp.json()
            me = body.get("data") or {}
            if not body.get("success") or not isinstance(me, dict):
                return info
            uid = str(me.get("user_id") or user_id or "")
            if uid:
                info["account_id"] = uid
                info["account_url"] = f"https://www.xiaohongshu.com/user/profile/{uid}"
            if me.get("nickname"):
                info["account_name"] = str(me["nickname"])
            avatar = me.get("imageb") or me.get("images") or me.get("avatar")
            if avatar:
                info["account_avatar"] = str(avatar)
        except Exception as exc:
            logger.debug("[XhsQrcode] 补账号资料失败（保留 user_id）：%s", exc)
        return info
