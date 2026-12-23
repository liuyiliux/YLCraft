"""YLCraft — 木偶动图服务层。

- layers: 可动部位类别、动效预设、对位校准（含旋转/锚点）
- splitter: 文章路线「分层叠画」——视觉分析自由列部位 + 逐层 RGBA 透明零件 + AI 补全干净底图
- composer: 前端逐帧渲染结果 → GIF / WebP / MP4
"""

from app.services.puppet_motion.layers import (
    FALLBACK_PARTS,
    MAX_PARTS,
    PART_KINDS,
    MOTION_PRESETS,
    default_calibration,
    default_motion,
    motion_for_kind,
    normalize_calibration,
    normalize_motion,
)
from app.services.puppet_motion.splitter import (
    BASE_PROMPT_MARKER,
    analyze_image,
    build_analysis_prompt,
    build_base_prompt,
    build_batch_layer_prompt,
    build_layer_prompt,
    choose_connector,
    compute_anchor,
    derive_alpha,
    list_connectors_for_puppet,
    parse_analysis,
    pick_key_color,
    split_project_layers,
)
from app.services.puppet_motion.composer import compose_frames

__all__ = [
    "FALLBACK_PARTS",
    "MAX_PARTS",
    "PART_KINDS",
    "MOTION_PRESETS",
    "default_calibration",
    "default_motion",
    "motion_for_kind",
    "normalize_calibration",
    "normalize_motion",
    "BASE_PROMPT_MARKER",
    "analyze_image",
    "build_analysis_prompt",
    "build_base_prompt",
    "build_batch_layer_prompt",
    "build_layer_prompt",
    "choose_connector",
    "compute_anchor",
    "list_connectors_for_puppet",
    "derive_alpha",
    "parse_analysis",
    "pick_key_color",
    "split_project_layers",
    "compose_frames",
]
