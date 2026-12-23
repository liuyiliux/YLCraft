"""眼睛精拆（果冻眼）：从已抠好的整眼透明层程序化派生眼白 / 虹膜两个子层。

为什么用程序化派生而不是再让 AI 抠一次：
- 虹膜、高光都是眼睛内部的小目标，AI 单抠极易糊掉或错位，还要多花 2~4 次调用；
- 从整眼同源切分，两层 100% 像素对齐、确定性、零额外调用、可单测；
- 检测不到清晰暗色圆形虹膜时（如真人虹膜被遮挡、无美瞳、侧脸），直接返回 None
  优雅降级为整眼，不破坏已有功能。

子层叠起来视觉等价于原整眼（虹膜层自带瞳孔与高光）；分开驱动才有「果冻眼」：
- 眨眼：眼白压扁，虹膜压扁得更少、高光随虹膜保留，闭眼瞬间高光仍在；
- 视线：虹膜相对眼白平移，眼球转动有层次。
"""
from __future__ import annotations

from typing import Any

import numpy as np
from PIL import Image

#: 置信度门槛：低于这些值说明虹膜不是清晰暗圆，降级为整眼
MIN_IRIS_DARK_FRAC = 0.62
MIN_IRIS_CONTRAST = 18.0
MIN_IRIS_AREA_RATIO = 0.06
MAX_IRIS_AREA_RATIO = 0.60
SUBLAYER_SUFFIXES = ("white", "iris")


def _luminance(rgb: np.ndarray) -> np.ndarray:
    return 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]


def _bbox_of(alpha: np.ndarray) -> list[float]:
    ys, xs = np.where(alpha > 0.5)
    if len(ys) == 0:
        return [0.0, 0.0, 1.0, 1.0]
    h, w = alpha.shape
    return [
        round(float(xs.min()) / max(1, w), 4),
        round(float(ys.min()) / max(1, h), 4),
        round(float(xs.max() + 1) / max(1, w), 4),
        round(float(ys.max() + 1) / max(1, h), 4),
    ]


def derive_eye_sublayers(
    eye_rgba: Image.Image,
    bbox: list[float] | tuple[float, float, float, float],
) -> dict[str, Any] | None:
    """从整眼全画布 RGBA 派生三个子层（同样是全画布 RGBA）。

    Returns:
        {
          "confidence": float,
          "layers": {
            "white": {"image": Image, "bbox": [...], "coverage": float},
            "iris": {"image": Image, "bbox": [...], "coverage": float},
          }
        }
        检测不到清晰虹膜时返回 None（调用方保留整眼）。
    """
    rgba = np.asarray(eye_rgba.convert("RGBA")).astype(np.float32)
    h, w = rgba.shape[:2]
    alpha = rgba[..., 3] / 255.0
    x0 = max(0, int(round(bbox[0] * w)))
    y0 = max(0, int(round(bbox[1] * h)))
    x1 = min(w, int(round(bbox[2] * w)))
    y1 = min(h, int(round(bbox[3] * h)))
    if x1 - x0 < 8 or y1 - y0 < 8:
        return None
    sub = rgba[y0:y1, x0:x1]
    sa = sub[..., 3] / 255.0
    mask = sa > 0.7
    eye_px = int(mask.sum())
    if eye_px < 120:
        return None
    sh, sw = sa.shape
    lum = _luminance(sub[..., :3])
    Y, X = np.mgrid[0:sh, 0:sw]
    p25, p40, p75 = np.percentile(lum[mask], [25, 40, 75])
    dark_thr = p40 + (p75 - p40) * 0.35

    # 虹膜近似圆形，位于眼睛中部：搜索使「暗像素占比 + 与外环对比度」最大的圆
    best: tuple[float, float, float, float, float, float] | None = None
    for cx in np.linspace(sw * 0.34, sw * 0.66, 13):
        for cy in np.linspace(sh * 0.32, sh * 0.66, 11):
            for r in np.linspace(sh * 0.26, sh * 0.45, 9):
                dist = np.sqrt((X - cx) ** 2 + (Y - cy) ** 2)
                inner = (dist <= r) & mask
                ring = (dist > r * 1.05) & (dist <= r * 1.38) & mask
                if int(inner.sum()) < 60 or int(ring.sum()) < 60:
                    continue
                dark_frac = float((lum[inner] < dark_thr).mean())
                contrast = float(lum[ring].mean() - lum[inner].mean())
                score = dark_frac * 2 + contrast / 80.0
                if best is None or score > best[0]:
                    best = (score, float(cx), float(cy), float(r), dark_frac, contrast)
    if best is None:
        return None
    _, cx, cy, r, dark_frac, contrast = best
    # 两个独立半径：
    # - r_iris 贴合可见虹膜边缘（切分虹膜层）
    # - r_fill 略大于虹膜（眼白层在此范围内填平为眼白色）
    # 静止时虹膜层完全盖住填平区 → 三层叠起来等价原图；
    # 视线移动虹膜滑走时 → 底下露出的是干净眼白而非深灰虹膜残影。
    r_iris = r * 1.08
    r_fill = r * 1.28
    dist = np.sqrt((X - cx) ** 2 + (Y - cy) ** 2)
    iris = (dist <= r_iris) & mask
    iris_ratio = float(iris.sum()) / eye_px
    if (
        dark_frac < MIN_IRIS_DARK_FRAC
        or contrast < MIN_IRIS_CONTRAST
        or iris_ratio < MIN_IRIS_AREA_RATIO
        or iris_ratio > MAX_IRIS_AREA_RATIO
    ):
        return None

    # 眼白底色取虹膜外环的高分位（偏白，避开眼线阴影与红血丝）
    ring = (dist > r_iris * 1.05) & (dist <= r_iris * 1.55) & mask
    fill_rgb = (
        np.percentile(sub[..., :3][ring], 85, axis=0)
        if ring.any() else np.array([215.0, 215.0, 215.0])
    )

    def _make_layer(keep: np.ndarray, *, white_fill: bool = False) -> Image.Image:
        layer = np.zeros((h, w, 4), dtype=np.uint8)
        region = sub.copy()
        if white_fill:
            region[..., :3][dist <= r_fill] = fill_rgb
        region[..., 3] = np.where(keep, sub[..., 3], 0).astype(np.uint8)
        layer[y0:y1, x0:x1] = region.astype(np.uint8)
        return Image.fromarray(layer, mode="RGBA")

    white_keep = mask.copy()
    out: dict[str, Any] = {
        "confidence": round(min(1.0, dark_frac * contrast / 60.0), 3),
        "layers": {
            "white": {
                "image": _make_layer(white_keep, white_fill=True),
                "bbox": _bbox_of(np.where(white_keep, sa, 0.0)),
                "coverage": round(float(white_keep.sum()) / (h * w), 4),
            },
            "iris": {
                "image": _make_layer(iris),
                "bbox": _bbox_of(np.where(iris, sa, 0.0)),
                "coverage": round(float(iris.sum()) / (h * w), 4),
            },
        },
    }
    return out


__all__ = ["SUBLAYER_SUFFIXES", "derive_eye_sublayers"]
