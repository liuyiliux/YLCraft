"""add base plate & calibration to puppet_projects

Revision ID: 052_add_puppet_layers_base
Revises: 051_align_ai_connector_provider_type

木偶动图拆层升级为文章路线「分层叠画」：
- 每个可动部位是一张独立 RGBA 透明零件（parts/），不再只靠蒙版扭曲原图；
- 新增一张 AI 补全的干净底图（去掉可动部位后的画面），供渲染时静态铺底；
- 新增对位校准配置（每层 x/y/scale，对应文章里的 rig-config.json）。
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "052_add_puppet_layers_base"
down_revision = "051_align_ai_connector_provider_type"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("puppet_projects", sa.Column("base_image_path", sa.String(), nullable=False, server_default=""))
    op.add_column("puppet_projects", sa.Column("base_image_url", sa.String(), nullable=False, server_default=""))
    op.add_column("puppet_projects", sa.Column("base_status", sa.String(), nullable=False, server_default=""))
    op.add_column("puppet_projects", sa.Column("base_message", sa.String(), nullable=False, server_default=""))
    op.add_column("puppet_projects", sa.Column("calibration_json", sa.String(), nullable=False, server_default="{}"))


def downgrade() -> None:
    op.drop_column("puppet_projects", "calibration_json")
    op.drop_column("puppet_projects", "base_message")
    op.drop_column("puppet_projects", "base_status")
    op.drop_column("puppet_projects", "base_image_url")
    op.drop_column("puppet_projects", "base_image_path")
