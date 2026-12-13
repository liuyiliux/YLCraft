"""统一错误信封：内部异常不外泄 + 稳定的 machine code。

背景（2026-12-11 深度审计第 7/10 条）：
    项目里有 135 处把 ``str(e)`` 拼进 HTTPException.detail。其中 500/501 那批
    会把内部异常原文（文件路径 / SQL / 栈信息）吐给前端，既泄露实现又误导用户，
    而且**不留任何日志**——用户报错时后端一片空白。

设计取舍：
    - 不全局拦截 HTTPException。400/404 的 detail 多为参数校验友好文案
      （"标题不能为空"），且有 20+ 测试与前端直接断言它，一刀切会制造回归。
    - 只收敛「5xx 内部异常」这一类：原文进日志（带 request id 可追），
      对外给 ``code / message / hint`` 三段式，且**不含 detail 字段**。
    - 4xx 参数错误仍走普通 HTTPException（保留 detail）——那本来就是给人看的
      友好文案，不是内部异常，无需也不该套 5xx 信封。

响应体：
    {"code": "INTERNAL_ERROR", "message": "...", "hint": "..."}

用法：
    from app.core.error_envelope import internal_error

    except Exception as e:
        raise internal_error("导出素材", e) from e
"""

from __future__ import annotations

import logging
from typing import Optional

from fastapi import HTTPException

logger = logging.getLogger("ylcraft.error")

# 稳定机器码：供外部 Agent / 前端按 code 分支，不依赖文案。
CODE_INTERNAL = "INTERNAL_ERROR"
CODE_NOT_IMPLEMENTED = "NOT_IMPLEMENTED"
CODE_UPSTREAM = "UPSTREAM_ERROR"

_SAFE_500 = "{action}失败（服务器内部错误，请稍后重试）"
_SAFE_501 = "{action}暂未实现，请稍后再试"
_SAFE_502 = "{action}失败（上游服务异常，请稍后重试）"


class ApiError(HTTPException):
    """带三段式信封的异常；由 main.py 注册的 handler 统一渲染。

    与原生 HTTPException 的区别：响应体是 ``code/message/hint`` 而非 ``detail``。
    这样内部异常原文永远不会进入响应。
    """

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        hint: Optional[str] = None,
    ) -> None:
        super().__init__(status_code=status_code, detail=message)
        self.api_code = code
        self.api_message = message
        self.api_hint = hint


def _safe_message(action: str, status_code: int) -> str:
    """按状态码选安全文案，绝不拼异常原文。"""
    if status_code == 501:
        return _SAFE_501.format(action=action)
    if status_code == 502:
        return _SAFE_502.format(action=action)
    return _SAFE_500.format(action=action)


def _code_for(status_code: int) -> str:
    if status_code == 501:
        return CODE_NOT_IMPLEMENTED
    if status_code == 502:
        return CODE_UPSTREAM
    return CODE_INTERNAL


def internal_error(
    action: str,
    exc: Optional[BaseException] = None,
    *,
    status_code: int = 500,
    hint: Optional[str] = None,
    log_level: int = logging.ERROR,
) -> ApiError:
    """构造一个对外安全的 5xx 异常。

    - 完整异常（含栈）只进日志，带当前 request id，便于串联 A1 的链路 id。
    - 对外 message 不含异常原文；响应体无 ``detail`` 字段。
    - 原 ``HTTPException`` 语义保留（继承之），未装 handler 时也不会崩。

    Args:
        action: 人类可读的动作名，如"导出素材"，仅用于安全文案与日志前缀。
        exc: 原始异常；会被完整记录到日志，但内容绝不进入响应。
        status_code: 500 / 501 / 502。
        hint: 给用户的下一步建议；缺省按状态码给通用提示。
        log_level: 日志级别，非关键路径可降为 WARNING。

    Returns:
        ApiError: 可直接 ``raise``。
    """
    message = _safe_message(action, status_code)
    code = _code_for(status_code)
    default_hint = (
        "该功能尚未开放，可先使用其它方式完成"
        if status_code == 501
        else "请稍后重试；若持续出现，请带上响应头 X-Request-ID 反馈"
    )

    if exc is not None:
        logger.log(
            log_level,
            "[%s] 失败: %s: %s",
            action,
            type(exc).__name__,
            exc,
            exc_info=exc,
        )
    else:
        logger.log(log_level, "[%s] 失败（无异常对象）", action)

    return ApiError(
        status_code=status_code,
        code=code,
        message=message,
        hint=hint or default_hint,
    )
