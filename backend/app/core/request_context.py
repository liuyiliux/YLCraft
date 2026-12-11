"""请求级上下文：让同一次请求产生的所有日志能串成一条线。

为什么需要
----------
线上排障的第一问永远是「是哪一次调用出的问题」。没有 request_id 时只能靠时间戳猜，
一次并发就把线索冲散；跨层调用（路由 → 服务 → 上游 HTTP）更是无从关联。

做法
----
用 ``contextvars`` 存请求级字段，由 :class:`RequestContextFilter` 在**格式化阶段**
注入到每条 ``LogRecord``。这样业务代码里成千上万个 ``logger.warning(...)`` 一个字
都不用改 —— 这是本模块存在的全部意义。

注意
----
``contextvars`` 在 asyncio 里是「每个 Task 一份」，中间件里 ``set`` 的值对本次请求
后续的 ``await`` 链可见；但**新建的裸线程/子进程拿不到**（那里会退化成 ``-``）。
这是刻意的取舍：宁可显示 ``-``，也不要伪造一个串不起来的 id。
"""

from __future__ import annotations

import logging
import uuid
from contextvars import ContextVar
from logging.handlers import RotatingFileHandler

#: 客户端可传入此头复用同一个 id（便于前端/外部 Agent 把自己的日志对上后端）。
REQUEST_ID_HEADER = "X-Request-ID"

_request_id: ContextVar[str] = ContextVar("ylcraft_request_id", default="-")
_user_id: ContextVar[str] = ContextVar("ylcraft_user_id", default="-")
_path: ContextVar[str] = ContextVar("ylcraft_path", default="-")


def new_request_id() -> str:
    """生成短 request_id：16 位十六进制，够短能一眼扫，够长不撞车。"""
    return uuid.uuid4().hex[:16]


def set_request_context(
    request_id: str,
    *,
    user_id: str | None = None,
    path: str | None = None,
) -> None:
    """写入当前请求的上下文。由中间件调用。

    ``user_id`` / ``path`` 传 ``None`` 表示**保持原值**——中间件先设 path，
    认证依赖拿到用户后再补 user_id，两者互不覆盖。
    """
    _request_id.set(request_id or "-")
    if user_id is not None:
        _user_id.set(user_id or "-")
    if path is not None:
        _path.set(path or "-")


def get_request_id() -> str:
    """当前请求 id；不在请求上下文中（如启动期、后台线程）返回 ``-``。"""
    return _request_id.get()


def get_user_id() -> str:
    return _user_id.get()


def get_path() -> str:
    return _path.get()


class RequestContextFilter(logging.Filter):
    """把请求级字段注入每条 ``LogRecord``。

    必须挂在 **handler** 上且早于 formatter 生效，否则格式串里的
    ``%(request_id)s`` 会直接 ``KeyError`` 把日志系统打挂。
    """

    def filter(self, record: logging.LogRecord) -> bool:
        # 用 setattr 而非直接赋值：第三方库可能给 record 加过同名属性，
        # 覆盖要显式，且避免 LogRecord.__dict__ 与 __slots__ 混用出怪问题。
        record.request_id = _request_id.get()
        record.user_id = _user_id.get()
        record.path = _path.get()
        return True


#: 与 :func:`setup_request_logging` 共用的格式串。五个字段缺一不可：
#: 谁触发（req/user）、在哪（path）、什么级别与来源（level/name）、正文（message）。
LOG_FORMAT = (
    "%(asctime)s %(levelname)-7s %(name)s "
    "[req=%(request_id)s user=%(user_id)s path=%(path)s] %(message)s"
)


def _attach(handler: logging.Handler) -> logging.Handler:
    """给 handler 挂上上下文过滤器与统一格式。"""
    handler.addFilter(RequestContextFilter())
    handler.setFormatter(logging.Formatter(LOG_FORMAT))
    return handler


def setup_request_logging(*, level: int = logging.INFO) -> None:
    """给 root logger 的所有 handler 统一挂上 request_id。

    为什么遍历已有 handler 而不是 ``basicConfig``：入口文件已经装过
    ``RotatingFileHandler``（运行日志 Tab 依赖它）。``basicConfig`` 在
    root 已有 handler 时**什么都不做**，会导致文件日志拿不到 request_id，
    出现「控制台有 id、文件里没有」的双轨 —— 排障时照样抓瞎。
    """
    root = logging.getLogger()
    for handler in root.handlers:
        _attach(handler)
    root.setLevel(level)


def make_file_handler(log_file, *, max_bytes: int, backup_count: int) -> logging.Handler:
    """构造带 request_id 的滚动文件 handler（供入口文件复用）。"""
    handler = RotatingFileHandler(
        log_file, maxBytes=max_bytes, backupCount=backup_count, encoding="utf-8"
    )
    return _attach(handler)
