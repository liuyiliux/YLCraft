"""YLCraft — 木偶动图（Puppet Motion）数据模型。

「木偶动图」= 把一张 cos 场照按部位（前发 / 饰品 / 衣摆）拆出蒙版，
前端用网格变形让这些部位自然摆动，再导出 GIF / WebP / MP4 循环动图。

⚠️ 它不是 Live2D：不拆 40 层、不绑骨、不导出 moc3。老的 `live2d_models`
是另一条线（真皮套 / 实验），两者不共表，避免概念混在一起。
"""
from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Optional

from sqlmodel import Field, SQLModel


class PuppetStatus(str, Enum):
    DRAFT = "draft"           # 刚上传，还没拆层
    SPLITTING = "splitting"   # 正在调 AI 拆层
    SPLIT = "split"           # 已拆层，可配动效
    RENDERED = "rendered"     # 已导出至少一种产物
    ERROR = "error"           # 出错


class PuppetProject(SQLModel, table=True):
    """木偶动图项目。"""

    __tablename__ = "puppet_projects"

    id: str = Field(primary_key=True)
    name: str = Field(default="")

    # 原图（相对 backend 的路径 + 可直接访问的 /uploads/... URL）
    source_image_path: str = Field(default="")
    source_image_url: str = Field(default="")
    width: int = Field(default=0)
    height: int = Field(default=0)

    # 拆层结果（分层叠画版）：[{id, kind, label, status, mask_path, mask_url, part_path, part_url, coverage, message}]
    # part_* 是该部位的 RGBA 透明零件（分层叠画用）；mask_* 是它的 alpha 蒙版
    layers_json: str = Field(default="[]")

    # 干净底图（原图去掉可动部位、由 AI 补全被挡区域）：渲染时静态铺底
    base_image_path: str = Field(default="")
    base_image_url: str = Field(default="")
    base_status: str = Field(default="")   # ok / fallback
    base_message: str = Field(default="")

    # 视觉 LLM 前置分析：{ok, suitable, reason, layers: {kind: {present, description}}}
    analysis_json: str = Field(default="{}")

    # 对位校准（类似文章里的 rig-config.json）：{layers: {kind: {x, y, scale}}}
    calibration_json: str = Field(default="{}")

    # 动效配置：{layers: [{layer_id, preset, amplitude, speed, phase}], particles: {enabled, count}, duration, fps}
    motion_json: str = Field(default="{}")

    status: str = Field(default=PuppetStatus.DRAFT.value)
    error_message: str = Field(default="")

    # 导出产物
    output_gif_path: str = Field(default="")
    output_webp_path: str = Field(default="")
    output_mp4_path: str = Field(default="")
    output_revision: str = Field(default="")

    created_at: datetime = Field(default_factory=datetime.now)
    updated_at: datetime = Field(default_factory=datetime.now)
