"""Ownership checks shared by user-scoped API routes.

2026-12-20（D2）：历史 ``owner_user_id IS NULL`` 数据已全部回填到 root，
不再有「无主资源对所有人可读/可写」的兜底 —— 资源必须有明确归属，且只能由
归属者（或不受 owner 约束的外部 API Key）访问。
"""

from __future__ import annotations

from fastapi import HTTPException

from app.core.user_auth import AuthenticatedPrincipal


def principal_owner_user_id(principal: AuthenticatedPrincipal | object) -> str | None:
    """Return a human owner, including safe direct internal function calls.

    Some Agent tools call route functions as internal services rather than via
    FastAPI dependency injection. Their existing tool authorization remains the
    gate; until keys gain an owner mapping their output is deliberately legacy
    (NULL) instead of failing with an attribute error.
    """
    user = getattr(principal, "user", None)
    return str(user.id) if user is not None else None


def require_resource_owner(
    *, owner_user_id: str | None, principal: AuthenticatedPrincipal
) -> None:
    """要求资源的归属者与当前登录用户一致。

    - 外部 API Key：尚未映射到账号主体，维持“已过 Key 鉴权即可访问”的既有语义；
    - 登录用户：只允许访问自己名下的资源。``owner_user_id`` 为空同样拒绝
      （D2 后不应再出现无主资源；若出现说明有写入路径漏写归属，不能放行）。
    """
    if principal.external_api_key is not None:
        return
    if (
        owner_user_id is not None
        and principal.user is not None
        and owner_user_id == principal.user.id
    ):
        return
    raise HTTPException(status_code=403, detail="无权访问其他用户的资源")
