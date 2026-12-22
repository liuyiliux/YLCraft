"""add puppet_projects table (木偶动图)

Revision ID: 049_add_puppet_projects
Revises: 048_add_patchright_acquisition_method

木偶动图是 Live2D 之外的另一条轻量线：单张场照 → AI 拆出少量部位蒙版 →
前端网格变形 + 导出 GIF/WebP/MP4。独立建表，不复用 `live2d_models`。
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "049_add_puppet_projects"
down_revision = "048_add_patchright_acquisition_method"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "puppet_projects",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False, server_default=""),
        sa.Column("source_image_path", sa.String(), nullable=False, server_default=""),
        sa.Column("source_image_url", sa.String(), nullable=False, server_default=""),
        sa.Column("width", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("height", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("layers_json", sa.String(), nullable=False, server_default="[]"),
        sa.Column("motion_json", sa.String(), nullable=False, server_default="{}"),
        sa.Column("status", sa.String(), nullable=False, server_default="draft"),
        sa.Column("error_message", sa.String(), nullable=False, server_default=""),
        sa.Column("output_gif_path", sa.String(), nullable=False, server_default=""),
        sa.Column("output_webp_path", sa.String(), nullable=False, server_default=""),
        sa.Column("output_mp4_path", sa.String(), nullable=False, server_default=""),
        sa.Column("output_revision", sa.String(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_puppet_projects_status", "puppet_projects", ["status"], unique=False)
    op.create_index("ix_puppet_projects_created_at", "puppet_projects", ["created_at"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_puppet_projects_created_at", table_name="puppet_projects")
    op.drop_index("ix_puppet_projects_status", table_name="puppet_projects")
    op.drop_table("puppet_projects")
