"""align ai_connectors.provider_type to varchar

Revision ID: 051_align_ai_connector_provider_type
Revises: 050_add_puppet_analysis

`AIConnector.provider_type` 曾在模型里声明为 PG 原生枚举 `aiprovidertype`，
但实际库里这列一直是 varchar（001 的 enum 声明只在重放建库时生效）。
两种形态混用导致 asyncpg 下任何 `AIConnector.provider_type == 'xxx'` 都会被
SQLAlchemy 加 `::aiprovidertype` 强转并报
`operator does not exist: character varying = aiprovidertype`，
历史上因此在 8 个文件里打了 10 处 `cast(..., String)` 补丁。

本迁移把列统一成 varchar(32) 并删除孤立的原生枚举类型，
配合模型改回 String 后可一次性删掉全部 cast 补丁。
"""

from __future__ import annotations

from alembic import op

revision = "051_align_ai_connector_provider_type"
down_revision = "050_add_puppet_analysis"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 现有库本来就是 varchar，这条是幂等的；新库从 001 重放时会走 enum -> varchar。
    op.execute(
        "ALTER TABLE ai_connectors ALTER COLUMN provider_type TYPE varchar(32) "
        "USING provider_type::text"
    )
    op.execute("ALTER TABLE ai_connectors ALTER COLUMN provider_type SET DEFAULT 'llm'")
    # 原生枚举已无列依赖，删掉遗留类型（现网库里是孤儿类型，没有任何列引用它）。
    op.execute("DROP TYPE IF EXISTS aiprovidertype")


def downgrade() -> None:
    op.execute(
        "DO $$ BEGIN "
        "CREATE TYPE aiprovidertype AS ENUM ('llm','image','video','3d','tts','stt','embedding'); "
        "EXCEPTION WHEN duplicate_object THEN NULL; END $$"
    )
    op.execute(
        "ALTER TABLE ai_connectors ALTER COLUMN provider_type TYPE aiprovidertype "
        "USING provider_type::aiprovidertype"
    )
    op.execute("ALTER TABLE ai_connectors ALTER COLUMN provider_type SET DEFAULT 'llm'::aiprovidertype")
