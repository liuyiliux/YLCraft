"""木偶动图：可动部位类别、动效预设、对位校准与锚点。

文章路线「分层叠画」：视觉 LLM 自己列出画面里可摆动的部位（不再写死 3 类），
每个部位抠成 RGBA 透明零件 + 一张干净底图；每层以根部锚点为中心、
由阻尼弹簧驱动（摇头波形），前端按各自的网格/权重叠画。
"""
from __future__ import annotations

from copy import deepcopy
from typing import Any, Iterable

#: 部位类别：LLM 自由起 id，但 kind 必须归到这些类别之一（决定默认动效与说明）
PART_KINDS: list[dict[str, Any]] = [
    {
        "kind": "hair",
        "label": "头发 / 发丝",
        "motion": {"preset": "sway_x", "amplitude": 14, "speed": 0.45, "phase": 0.0},
    },
    {
        "kind": "accessory",
        "label": "垂坠饰品",
        "motion": {"preset": "swing", "amplitude": 10, "speed": 0.6, "phase": 0.3},
    },
    {
        "kind": "cloth",
        "label": "衣摆 / 袖口",
        "motion": {"preset": "sway_x", "amplitude": 12, "speed": 0.38, "phase": 0.15},
    },
    {
        "kind": "ear",
        "label": "耳朵 / 兽耳",
        "motion": {"preset": "swing", "amplitude": 7, "speed": 0.55, "phase": 0.45},
    },
    {
        "kind": "tail",
        "label": "尾巴",
        "motion": {"preset": "swing", "amplitude": 14, "speed": 0.4, "phase": 0.2},
    },
    {
        "kind": "prop",
        "label": "手持道具",
        "motion": {"preset": "swing", "amplitude": 8, "speed": 0.5, "phase": 0.35},
    },
    {
        "kind": "other",
        "label": "其它可动部位",
        "motion": {"preset": "sway_x", "amplitude": 10, "speed": 0.5, "phase": 0.0},
    },
]

KIND_BY_NAME: dict[str, dict[str, Any]] = {spec["kind"]: spec for spec in PART_KINDS}

#: 视觉分析不可用时的兜底部位（旧版固定三类，保证没有视觉 LLM 也能拆）
FALLBACK_PARTS: list[dict[str, str]] = [
    {
        "id": "hair_front",
        "kind": "hair",
        "label": "刘海 / 额前碎发",
        "description": (
            "the front bangs / fringe covering the forehead and short loose wisps on the forehead "
            "(NOT the long hair flowing behind the shoulders or down the back, NOT the long side locks "
            "beside the cheeks, NOT headwear or cat ears, NOT the face, eyes, body or clothes)"
        ),
    },
    {
        "id": "accessory",
        "kind": "accessory",
        "label": "发饰 / 流苏 / 飘带",
        "description": (
            "loose dangling hair accessories that hang freely — tassels, ribbons, streamers, pendants "
            "(NOT rigid headbands or cat-ear headwear, NOT the hair itself and NOT the body)"
        ),
    },
    {
        "id": "cloth",
        "kind": "cloth",
        "label": "衣摆 / 袖口 / 披风",
        "description": (
            "loose cloth parts of the outfit — sleeves, hem, cape, large ribbons on the clothes "
            "(NOT the body, NOT the skin and NOT the hair)"
        ),
    },
]

#: 单张图最多拆几层（防止 LLM 拆太碎把耗时和调用次数拉爆；4 层 = 最多 5 次图像调用）
MAX_PARTS = 4

#: 预设：前端网格渲染器按 preset 决定位移/旋转方向
# - sway_x: 左右摆动（发丝 / 衣摆 / 饰品）
# - sway_y: 上下浮动（呼吸感、发尾摆动）
# - swing : 绕该层根部锚点旋转（流苏 / 兽耳 / 尾巴 / 道具）
# - pulse : 沿零件中心径向轻微缩放
MOTION_PRESETS: list[dict[str, str]] = [
    {"value": "sway_x", "label": "左右摆动"},
    {"value": "sway_y", "label": "上下浮动"},
    {"value": "swing", "label": "绕锚点摆动"},
    {"value": "pulse", "label": "缩放抖动"},
]

_PRESET_VALUES = {p["value"] for p in MOTION_PRESETS}

_DEFAULT_LAYER_MOTION: dict[str, Any] = {
    "preset": "sway_x",
    "amplitude": 10,
    "speed": 0.5,
    "phase": 0.0,
}


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _safe_float(value: Any, default: float) -> float:
    """前端脏值（"abc" / None / 对象）不能把整个接口打成 500，统一回落默认值。"""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    if number != number or number in (float("inf"), float("-inf")):
        return default
    return number


def motion_for_kind(kind: str | None) -> dict[str, Any]:
    """该部位类别的默认动效（未知类别回落 sway_x）。"""
    spec = KIND_BY_NAME.get(str(kind or ""))
    return deepcopy(spec["motion"] if spec else _DEFAULT_LAYER_MOTION)


def _layer_refs(
    layers: Iterable[dict[str, Any] | str],
) -> list[tuple[str, str, Any]]:
    """把 layers（dict 或 id 字符串）统一成 (layer_id, kind, anchor) 列表，去重保序。"""
    refs: list[tuple[str, str, Any]] = []
    seen: set[str] = set()
    for item in layers:
        if isinstance(item, dict):
            layer_id = str(item.get("id") or item.get("layer_id") or item.get("kind") or "").strip()
            if not layer_id or layer_id in seen:
                continue
            kind = str(item.get("kind") or layer_id)
            anchor = item.get("anchor")
        else:
            layer_id = str(item or "").strip()
            if not layer_id or layer_id in seen:
                continue
            kind = layer_id
            anchor = None
        seen.add(layer_id)
        refs.append((layer_id, kind, anchor))
    return refs


def _layer_anchor(anchor: Any) -> tuple[float, float]:
    """部位默认锚点（归一化 0~1）：拆层时算出，缺失/非法回落画面中心。"""
    if isinstance(anchor, (list, tuple)) and len(anchor) == 2:
        try:
            ax = _clamp(float(anchor[0]), 0.0, 1.0)
            ay = _clamp(float(anchor[1]), 0.0, 1.0)
            return ax, ay
        except (TypeError, ValueError):
            pass
    return 0.5, 0.5


def default_motion(layers: Iterable[dict[str, Any] | str]) -> dict[str, Any]:
    """按已拆出的层生成默认动效配置（按 kind 取默认）。"""
    items = [
        {"layer_id": layer_id, **motion_for_kind(kind)}
        for layer_id, kind, _anchor in _layer_refs(layers)
    ]
    return {
        "layers": items,
        "particles": {"enabled": True, "count": 14},
        "duration": 2.0,
        "fps": 24,
    }


#: 对位校准的取值范围（单位：预览画布像素 / 倍率 / 度）
CALIB_OFFSET_LIMIT = 120.0
CALIB_SCALE_MIN = 0.8
CALIB_SCALE_MAX = 1.25
CALIB_ROTATION_LIMIT = 30.0


def default_calibration(layers: Iterable[dict[str, Any] | str]) -> dict[str, Any]:
    """按层生成默认对位配置：不偏移不旋转、缩放 1、锚点用该层根部默认点。"""
    out: dict[str, dict[str, float]] = {}
    for layer_id, _kind, anchor in _layer_refs(layers):
        ax, ay = _layer_anchor(anchor)
        out[layer_id] = {
            "x": 0.0,
            "y": 0.0,
            "scale": 1.0,
            "rotation": 0.0,
            "anchor_x": round(ax, 3),
            "anchor_y": round(ay, 3),
        }
    return {"layers": out}


def normalize_calibration(
    body: dict[str, Any] | None,
    layers: Iterable[dict[str, Any]],
) -> dict[str, Any]:
    """把前端提交的对位配置收敛到合法范围。

    只保留实际存在且拆成功的层；缺省层补默认值（含该层根部锚点）；
    非法值回落到默认值。支持 dict（{layer_id: {...}}）或 list（[{layer_id, ...}]）。
    """
    available: dict[str, dict[str, Any]] = {}
    for layer in layers:
        if layer.get("status") != "ok":
            continue
        layer_id = str(layer.get("id") or layer.get("kind") or "")
        if layer_id:
            available[layer_id] = layer

    raw_layers = (body or {}).get("layers") if isinstance(body, dict) else None
    if isinstance(raw_layers, list):
        items = {
            str(item.get("layer_id") or item.get("id") or ""): item
            for item in raw_layers
            if isinstance(item, dict)
        }
    elif isinstance(raw_layers, dict):
        items = {str(k): v for k, v in raw_layers.items() if isinstance(v, dict)}
    else:
        items = {}

    out_layers: dict[str, dict[str, float]] = {}
    for layer_id in sorted(available):
        item = items.get(layer_id) or {}
        default_ax, default_ay = _layer_anchor(available[layer_id].get("anchor"))
        try:
            x = _clamp(float(item.get("x", 0.0)), -CALIB_OFFSET_LIMIT, CALIB_OFFSET_LIMIT)
        except (TypeError, ValueError):
            x = 0.0
        try:
            y = _clamp(float(item.get("y", 0.0)), -CALIB_OFFSET_LIMIT, CALIB_OFFSET_LIMIT)
        except (TypeError, ValueError):
            y = 0.0
        try:
            scale = _clamp(float(item.get("scale", 1.0)), CALIB_SCALE_MIN, CALIB_SCALE_MAX)
        except (TypeError, ValueError):
            scale = 1.0
        try:
            rotation = _clamp(
                float(item.get("rotation", 0.0)),
                -CALIB_ROTATION_LIMIT,
                CALIB_ROTATION_LIMIT,
            )
        except (TypeError, ValueError):
            rotation = 0.0
        try:
            anchor_x = _clamp(float(item.get("anchor_x", default_ax)), 0.0, 1.0)
        except (TypeError, ValueError):
            anchor_x = default_ax
        try:
            anchor_y = _clamp(float(item.get("anchor_y", default_ay)), 0.0, 1.0)
        except (TypeError, ValueError):
            anchor_y = default_ay
        out_layers[layer_id] = {
            "x": round(x, 2),
            "y": round(y, 2),
            "scale": round(scale, 3),
            "rotation": round(rotation, 2),
            "anchor_x": round(anchor_x, 3),
            "anchor_y": round(anchor_y, 3),
        }
    return {"layers": out_layers}


def normalize_motion(body: dict[str, Any] | None, layers: Iterable[dict[str, Any]]) -> dict[str, Any]:
    """把前端提交的动效配置收敛到合法范围（不信任前端参数）。

    - 只保留实际存在的层；
    - preset / amplitude / speed / phase 非法值回落到该层 kind 的默认值；
    - duration 限制在 1~6 秒、fps 限制在 8~30。
    """
    available: dict[str, str] = {}
    for layer in layers:
        layer_id = str(layer.get("id") or layer.get("kind") or "")
        if layer_id and layer_id not in available:
            available[layer_id] = str(layer.get("kind") or layer_id)

    defaults = default_motion(layers)
    default_by_layer = {item["layer_id"]: item for item in defaults["layers"]}

    raw_layers = (body or {}).get("layers") or []
    if not isinstance(raw_layers, list):
        raw_layers = []

    normalized_layers: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw_layers:
        if not isinstance(item, dict):
            continue
        layer_id = str(item.get("layer_id") or "")
        if layer_id not in available or layer_id in seen:
            continue
        seen.add(layer_id)
        base = default_by_layer.get(
            layer_id, {"preset": "sway_x", "amplitude": 10.0, "speed": 0.5, "phase": 0.0}
        )
        preset = str(item.get("preset") or base["preset"])
        if preset not in _PRESET_VALUES:
            preset = base["preset"]
        normalized_layers.append({
            "layer_id": layer_id,
            "preset": preset,
            "amplitude": round(
                _clamp(_safe_float(item.get("amplitude"), float(base["amplitude"])), 0.0, 40.0), 2
            ),
            "speed": round(
                _clamp(_safe_float(item.get("speed"), float(base["speed"])), 0.05, 2.0), 3
            ),
            "phase": round(
                _clamp(_safe_float(item.get("phase"), float(base["phase"])), -1.0, 1.0), 3
            ),
        })

    # 未提交的层补默认值
    for layer_id, base in default_by_layer.items():
        if layer_id not in seen:
            normalized_layers.append({"layer_id": layer_id, **base})

    particles_raw = (body or {}).get("particles") or {}
    if not isinstance(particles_raw, dict):
        particles_raw = {}
    particles = {
        "enabled": bool(particles_raw.get("enabled", True)),
        "count": int(_clamp(_safe_float(particles_raw.get("count"), 14.0), 0, 40)),
    }

    duration = float(_clamp(_safe_float((body or {}).get("duration"), 2.0), 1.0, 6.0))
    fps = int(_clamp(_safe_float((body or {}).get("fps"), 24.0), 8, 30))

    return {
        "layers": normalized_layers,
        "particles": particles,
        "duration": round(duration, 2),
        "fps": fps,
    }
