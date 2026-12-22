"""add analysis_json to puppet_projects

Revision ID: 050_add_puppet_analysis
Revises: 049_add_puppet_projects

拆层前增加「视觉 LLM 前置分析」，分析结果（画面体检 / 各部位有无与描述）存到项目上，
供前端展示与后续重试复用。
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "050_add_puppet_analysis"
down_revision = "049_add_puppet_projects"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "puppet_projects",
        sa.Column("analysis_json", sa.String(), nullable=False, server_default="{}"),
    )


def downgrade() -> None:
    op.drop_column("puppet_projects", "analysis_json")
