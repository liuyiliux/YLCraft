"""
YLCraft — 小红书搜索（Patchright 浏览器方案）

背景（2026-09-26 抓包实测，勿凭记忆改回）：
- 小红书搜索端点已从 `edith.../v1/search/notes` 迁移到
  `so.xiaohongshu.com/api/sns/web/v2/search/notes`（域名+版本都变了）。
- 该接口需要 `X-s`/`X-t` 签名，签名函数 `window._webmsxyw` 是混淆 JS，
  且实测**跨域调用会 406**（在 www 页面上对 so. 域 fetch 被 CORS/风控拒绝）。
- 在已登录的浏览器页面里走它自己的搜索框 → 结果渲染成 DOM
  （`section.note-item`，实测 30 条/页），可稳定解析。

结论：Python 里重写签名不可行也不必要；用 Patchright 打开搜索页读 DOM。
"""
from __future__ import annotations

import logging
from typing import Any, Dict, List
from urllib.parse import quote

from ..types import SearchResult, SearchParams
from .apis import SEARCH_PAGE

logger = logging.getLogger("ylcraft.platforms.xiaohongshu.search_pr")

SEARCH_URL = SEARCH_PAGE

# 在搜索页上下文里解析已渲染的笔记卡片
JS_PARSE_CARDS = """
() => {
  const cards = [...document.querySelectorAll('section.note-item')];
  return cards.map(c => {
    const a = c.querySelector('a.cover');
    const t = c.querySelector('.title, [class*=title]');
    const au = c.querySelector('.name, [class*=author] .name');
    const lk = c.querySelector('[class*=like] .count, .like-wrapper .count');
    // 发布时间：实测卡片里有 `.time`（内容形如 "05-25" / "06-08" / "3天前"）
    //
    // ⚠️ 选择器要精确到 `.time` —— 写成 [class*=time] 会命中
    // `.name-time-wrapper`（父元素），拿到的是"作者名 + 时间"整块文本
    // （实测踩过：时间字段混进了作者名）。
    //
    // 注意：这个字符串是 Python 普通字符串，注释里**不能写反斜杠 n**
    // （会被解释成真换行，导致 JS 语法错误 —— 实测踩过）。
    const tm = c.querySelector('.time');
    const hasVideo = !!c.querySelector('[class*=play], svg.play');
    // href 形如 /search_result/{id}?xsec_token=...&xsec_source=...
    const href = a ? (a.getAttribute('href') || '') : '';
    const m = href.match(/\\/search_result\\/([a-f0-9]+)/);

    // 封面：卡片里**第一个 img** 就是封面图（实测确认），
    // 第二个是作者头像（class 含 author-avatar），必须排除。
    // 卡片的 id 也可从 data-note-id 直接取，比正则抠 href 更稳。
    const imgs = [...c.querySelectorAll('img')];
    let cover = '';
    for (const img of imgs) {
      const cls = (img.className || '').toString();
      if (cls.indexOf('avatar') >= 0) continue;
      const src = img.getAttribute('src') || img.getAttribute('data-src') || '';
      if (src) { cover = src; break; }
    }

    return {
      id: c.getAttribute('data-note-id') || (m ? m[1] : ''),
      xsec_token: (href.match(/xsec_token=([^&]+)/) || [])[1] || '',
      title: t ? t.innerText.trim() : '',
      author: au ? au.innerText.trim() : '',
      likes: lk ? lk.innerText.trim() : '0',
      // 发布时间（实测卡片有 .time，如 "05-25"）。
      //
      // ⚠️ **收藏数在搜索列表里没有** —— 实测 30 张卡片里含"收藏"
      // 字样的为 0 个。列表只显示点赞数，收藏要进详情页才有。
      // 所以这里不抓 collects（避免给一个恒为空的字段）。
      time_text: tm ? tm.innerText.trim() : '',
      is_video: hasVideo,
      cover: cover,
      href: href,
    };
  }).filter(x => x.id);
}
"""


async def search_via_patchright(client, params: SearchParams) -> List[SearchResult]:
    """用 Patchright 打开小红书搜索页，读取渲染后的笔记卡片。

    两种入口：
      1. client 已注入 `_patchright_page`（复用调用方的浏览器上下文）
      2. 否则用 `search_with_runtime()` 自建浏览器 + 注入已保存的 Cookie

    **缓存加在这里**（共享入口），两条分支都受益。
    之前只加在 search_with_runtime 里是错的——实际调用走的是注入页分支
    （base._init_patchright 会先建好 page），缓存压根没生效，
    实测三次搜索耗时都是 16 秒，完全没有命中。

    因为加了缓存，这个函数不再叫 `_via_patchright` 那么"纯浏览器"了，
    但保持函数名不变以免影响既有调用面。
    """
    from .cache import get_result_cache

    cache = get_result_cache()
    nav = _cache_keys(client, params)
    cache_key = nav["key"]

    # 命中就直接返回，完全不碰浏览器
    cached = cache.get(cache_key)
    if cached is not None:
        logger.info("[xhs] 命中结果缓存，跳过浏览器 key=%s", cache_key)
        return cached

    # 优先用 base 已建好的注入页；没有时才自建（原行为）。
    #
    # ⚠️ 别改成"始终走 search_with_runtime" —— 实测那样反而搜到 0 条
    # （2026-09-28 试过并回退）。注入页分支是可用路径。
    page = getattr(client, "_patchright_page", None)
    if page is None:
        results = await search_with_runtime(client, params)
    else:
        await _warmup(page)
        results = await _search_on_page(page, params)

    # ⚠️ **必须有 return**（2026-09-29 踩过）
    #
    # 我重构时把 return 连同 cache.set 一起删掉了 → 函数返回 None →
    # 上层 `if not results` 判定"没有结果" → 用户看到"搜索 0 条"。
    # 而日志明明写着 `-> 22/30 cards`（卡片其实读到了）。
    #
    # **日志说读到了、上层说没有** —— 这两个同时出现时，
    # 先怀疑"返回值在中途丢了"，而不是"平台没给数据"。
    if results:
        cache.set(cache_key, results)
    return results


def _cache_keys(client, params: SearchParams) -> Dict[str, Any]:
    """算缓存键（含连接 ID，不同账号结果不能互相串）。"""
    from .cache import get_result_cache

    conn_id = getattr(getattr(client, "config", None), "conn_id", "") or ""
    max_n = params.max_results or 20
    page_no = max(1, int(getattr(params, "page", 1) or 1))
    search_type = str(getattr(params, "search_type", "") or "note")
    cache = get_result_cache()
    return {
        "key": cache.make_key(
            "xhs", params.keyword or "", page_no, max_n, search_type, conn_id,
        ),
        "conn_id": conn_id,
    }


async def _warmup(page) -> None:
    """访问首页预热。

    实测：直接打开搜索页会 Page.goto 超时 / 0 张卡片；
    先访问 /explore 再搜 → 27~30 张。
    搜索页依赖首页建立的会话上下文。

    预热失败只告警不中断——要走到搜索那一步才知道到底行不行。
    """
    try:
        await page.goto(
            "https://www.xiaohongshu.com/explore",
            wait_until="domcontentloaded",
            timeout=60000,
        )
        await page.wait_for_timeout(6000)
    except Exception as exc:
        logger.warning("[xhs] 首页预热未完成（继续尝试搜索）：%s", exc)


async def _search_on_page(page, params: SearchParams) -> List[SearchResult]:
    """在已就绪的 page 上打开搜索页并读卡片。

    小红书搜索页是**无限滚动**（没有 page 参数可用），所以翻页靠滚动加载：
    要第 2 页就往下滚几次，让更多卡片渲染出来，再一起读。

    实测：首屏约 10~30 张；滚到底会触发下一页请求。
    """
    url = SEARCH_URL.format(keyword=quote(params.keyword or ""))
    try:
        await page.goto(url, wait_until="domcontentloaded", timeout=60000)
    except Exception as exc:
        raise RuntimeError(
            f"[xhs] 打开搜索页超时：{type(exc).__name__}。"
            "通常是 Cookie 失效或平台限流，请重新获取小红书 Cookie 后重试。"
        ) from exc

    if "/login" in (page.url or ""):
        from app.services.platforms.types import LoginExpiredError

        raise LoginExpiredError(
            "[xhs] 被重定向到登录页：Cookie 已失效或未登录，"
            "请重新获取小红书 Cookie。"
        )

    # 等卡片渲染（实测约 5~10s）
    try:
        await page.wait_for_selector("section.note-item", timeout=15000)
    except Exception:
        logger.warning("[xhs] 等待 note-item 超时，按当前 DOM 继续")
    await page.wait_for_timeout(1500)

    max_n = params.max_results or 20
    page_no = max(1, int(getattr(params, "page", 1) or 1))
    page_size = max(1, max_n)

    # 目标：累计拿到 page_no * page_size 张，滚动到够为止
    target = page_no * page_size
    if page_no > 1:
        await _scroll_until(page, target)

    raw_cards: List[Dict[str, Any]] = await page.evaluate(JS_PARSE_CARDS)

    # 滚动后卡片是累计的，按页切片
    start = (page_no - 1) * page_size
    window = raw_cards[start:start + page_size]
    results = [parse_card(c) for c in window]

    # 把"已加载总数"当作平台总数（前端据此决定还能不能翻页）。
    # 小红书不返回真实 total，只能给"当前已渲染的条数"这个下界。
    if results and raw_cards:
        results[0].raw_data["_total"] = len(raw_cards)
    logger.info(
        "[xhs] search %r page=%d -> %d/%d cards (已加载 %d)",
        params.keyword, page_no, len(results), page_size, len(raw_cards),
    )
    return results


async def _scroll_until(page, target: int, max_rounds: int = 12) -> None:
    """向下滚动直到卡片数 >= target（或到达上限）。

    小红书搜索页无限滚动，滚到底会异步加载下一页。
    """
    prev = 0
    for i in range(max_rounds):
        count = await page.evaluate(
            "() => document.querySelectorAll('section.note-item').length"
        )
        if count >= target:
            logger.info("[xhs] 滚动到 %d 张（目标 %d）", count, target)
            return
        if count == prev and i > 2:
            # 连续两轮没增长，可能要等加载，再多等一会儿
            await page.wait_for_timeout(1500)
        prev = count
        await page.evaluate("() => window.scrollBy(0, window.innerHeight * 2)")
        await page.wait_for_timeout(1800)
    logger.info("[xhs] 滚动结束，共 %d 张（目标 %d）", prev, target)
    logger.info("[xhs] search %r -> %d cards", params.keyword, len(results))
    return results


async def search_with_runtime(client, params: SearchParams) -> List[SearchResult]:
    """自建浏览器执行搜索：**结果缓存 → 会话复用 → 预热 → 搜索**。

    ## 为什么要缓存（用户实测反馈）

    "小红书应该加个缓存，这样切换分页再切回来时候不用重新打开浏览器查询"

    原实现每次搜索的代价：开浏览器(2~3s) → 预热首页(6s) → 开搜索页(5~10s)
    → 读卡片 → 关浏览器，单次 15~20 秒。翻页、切回、重复搜都要重来，
    用户看到的就是"又弹了个浏览器窗口"。

    结果缓存加在 **search_via_patchright**（共享入口），两条分支都受益；
    这里负责**会话复用**（按连接复用浏览器，省掉开浏览器 + 预热 ~9 秒）。

    ## 三个实测要点（都是踩过才知道的）

    1. **必须用 `add_cookies` 注入，不能用请求头传 Cookie。**
       对照实测：`fetch_page(headers={"Cookie": ...})` → 0 张卡片；
       `ctx.add_cookies(...)` → 27~30 张。
    2. **必须先访问首页"预热"，不能直接打开搜索页。**
       先 goto /explore 再搜 → ✅ 27 张；直接搜 → ❌ 超时 / 0 张。
    3. **不能用无头模式。** 实测无头会被甩到验证码/登录页。
    """
    cookie = getattr(getattr(client, "config", None), "cookie", "") or ""
    if not cookie:
        # ⚠️ 与 `search_api.py` 对齐：缺 cookie 是登录态问题（映射 401），
        # 不是服务端故障（原来抛 RuntimeError 会变成 HTTP 500）。
        from app.services.platforms.types import LoginExpiredError

        raise LoginExpiredError(
            "[xhs] 小红书搜索需要登录 Cookie：请先在平台连接里用『浏览器』方式"
            "保存小红书（未登录时该站会重定向到 /login，搜不到结果）。"
        )

    conn_id = getattr(getattr(client, "config", None), "conn_id", "") or ""

    # ---- 复用浏览器会话（省掉开浏览器 + 预热首页那 ~9 秒）----
    #
    # 用**跨平台的** session_pool（platforms/session_pool.py）。
    # 注意 key 必须与 base._init_patchright 用的一致，
    # 否则两边各自建会话，复用的收益就没了。
    from app.services.browser.patchright_runtime import get_patchright_runtime
    from app.services.platforms.session_pool import PooledSession, get_session_pool

    pool = get_session_pool()
    session_key = f"xhs|{conn_id or '-'}"

    async with pool.lock_for(session_key):
        session = pool.get(session_key)

        if session is None:
            runtime = get_patchright_runtime()
            ctx = await runtime.new_context(
                headless=False,  # 无头会被甩验证码页（实测）
                viewport={"width": 1440, "height": 900},
            )
            # 要点 1：显式注入 cookie jar（Header 方式实测无效）
            pairs = [p for p in cookie.split("; ") if "=" in p]
            if pairs:
                await ctx.add_cookies([
                    {
                        "name": p.split("=", 1)[0],
                        "value": p.split("=", 1)[1],
                        "domain": ".xiaohongshu.com",
                        "path": "/",
                    }
                    for p in pairs
                ])
            page = await ctx.new_page()
            session = PooledSession(ctx=ctx, page=page)
            pool.put(session_key, session)
            logger.info("[xhs] 新建浏览器会话 key=%s", session_key)
        else:
            logger.info(
                "[xhs] 复用浏览器会话 key=%s（空闲 %.0fs）",
                session_key, session.idle_seconds(),
            )

        try:
            # 要点 2：预热只需一次（复用时跳过，省 ~6 秒）
            if not session.warmed:
                await _warmup(session.page)
                session.warmed = True
            session.touch()

            results = await _search_on_page(session.page, params)
            session.touch()
        except Exception:
            # 出错就丢掉这个会话，避免把坏状态留给下一次
            await pool.close(session_key)
            raise

    return results


def _parse_cards_from_html(html: str) -> List[Dict[str, Any]]:
    """从渲染后的 HTML 里抽出卡片 id / xsec_token（不依赖浏览器 evaluate）。

    只取稳定可得的两项：note id 与 xsec_token。
    标题/作者/点赞在 HTML 里的结构随版本变化大，交给调用方按需再取，
    避免在这里写死易碎的 HTML 结构。
    """
    import re

    cards: List[Dict[str, Any]] = []
    seen: set[str] = set()
    # href 形如 /search_result/{24位hex}?xsec_token=...&xsec_source=
    for m in re.finditer(
        r'/search_result/([a-f0-9]{24})\?xsec_token=([^&"\']+)', html
    ):
        note_id, token = m.group(1), m.group(2)
        if note_id in seen:
            continue
        seen.add(note_id)
        cards.append({"id": note_id, "xsec_token": token})
    return cards


def parse_card(c: Dict[str, Any]) -> SearchResult:
    """把 DOM 卡片转成统一 SearchResult。

    xsec_token 是小红书详情/跳转的必要参数，放进 raw_data 和 URL；
    author_id 取不到（搜索卡片 DOM 不含，详情页才有）。

    封面：实测卡片里**第一个 img 就是封面图**（sns-webpic-qc.xhscdn.com），
    第二个是作者头像。前端要经 /api/v1/proxy/image 代理才能显示
    （xhscdn.com 有防盗链）。
    """
    note_id = c.get("id") or ""
    likes_raw = str(c.get("likes") or "0")
    token = c.get("xsec_token") or ""
    return SearchResult(
        id=note_id,
        title=c.get("title") or "",
        author=c.get("author") or "",
        author_id="",  # 搜索卡片 DOM 不含作者 id，详情页才有
        cover=c.get("cover") or "",
        url=(f"https://www.xiaohongshu.com/search_result/{note_id}"
             f"?xsec_token={token}&xsec_source="),
        platform="xiaohongshu",
        type="video" if c.get("is_video") else "note",
        likes=parse_count(likes_raw),
        # 发布时间：卡片只给 "05-25" 这种短格式（没有年份），
        # 原样透出（**不编造年份**）。详情页有完整时间。
        create_time=str(c.get("time_text") or ""),
        raw_data={"card": c, "xsec_token": token},
    )


def parse_count(s: str) -> int:
    """'2.3万' -> 23000；'1128' -> 1128。"""
    s = (s or "").strip()
    try:
        if "万" in s:
            return int(float(s.replace("万", "")) * 10000)
        return int(s)
    except (ValueError, TypeError):
        return 0
