"""眼睛精拆（果冻眼）：从已抠好的整眼透明层程序化派生眼白 / 虹膜 / 高光 / 睫毛子层。

为什么用程序化派生而不是再让 AI 抠一次：
- 虹膜、高光、睫毛都是眼睛内部的小目标，AI 单抠极易糊掉或错位，还要多花 2~4 次调用；
- 从整眼同源切分，各层 100% 像素对齐、确定性、零额外调用、可单测；
- 检测不到清晰暗色圆形虹膜时（如真人虹膜被遮挡、无美瞳、侧脸），直接返回 None
  优雅降级为整眼，不破坏已有功能；高光 / 睫毛检测不到时只少那一层，同样不破坏。

子层叠起来视觉等价于原整眼；分开驱动才有「果冻眼」：
- 眼白：眨眼压扁得最多，虹膜滑走时露出的是干净眼白；
- 虹膜：压扁幅度小、视线平移幅度大；高光已从虹膜层挖掉（用虹膜底色补平），
  所以高光单独动时不会留下重影；
- 高光：虹膜里明显偏亮的像素，压扁幅度最小（闭眼瞬间高光仍在）、随视线平移；
- 睫毛：眼睛上缘的深色描边，眨眼时收得比眼白慢 —— 闭眼时留下一条睫毛线，
  而不是整只眼睛塌成一个小点。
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
SUBLAYER_SUFFIXES = ("white", "iris", "highlight", "lash", "closed")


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
    """从整眼全画布 RGBA 派生子层（同样是全画布 RGBA）。

    Returns:
        {
          "confidence": float,
          "layers": {
            "white":     {"image": Image, "bbox": [...], "coverage": float},
            "iris":      {"image": Image, "bbox": [...], "coverage": float},
            "highlight": {...},   # 可选：检测不到明显高光时没有这一层
            "lash":      {...},   # 可选：检测不到上睫毛/眼线时没有这一层
            "closed":    {...},   # 可选：随 lash 一起生成，程序化画的闭眼弧（闭眼时替换睁眼各层）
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

    # ---- 高光：虹膜内部明显偏亮的像素（高光点 / 高光带）----
    # 只取拟合圆内部（dist <= r*0.95）：r_iris 略大于真实虹膜，外圈那一圈是眼白，
    # 不排除会把眼白当成高光。
    highlight = np.zeros_like(iris)
    inner_iris = iris & (dist <= r * 0.95)
    iris_lum = lum[inner_iris]
    if iris_lum.size > 0:
        hl_thr = max(200.0, float(np.percentile(iris_lum, 92)))
        cand = inner_iris & (lum >= hl_thr)
        hl_ratio = float(cand.sum()) / max(1, int(inner_iris.sum()))
        # 写实立绘的高光只有一个很小的白点（2×2 ~ 几十个像素），所以只要求：
        # 够亮（峰值 >= 225，排除浅色虹膜）、不是整片亮（占比 <= 45%）、至少 4 个像素
        if (
            cand.sum() >= 4
            and hl_ratio <= 0.45
            and float(lum[cand].max()) >= 225.0
        ):
            highlight = cand
    has_highlight = bool(highlight.any())

    # ---- 睫毛：眼睛上缘的深色描边（上睫毛 / 眼线）----
    lash = np.zeros_like(iris)
    if mask.any():
        band = max(2, int(round(sh * 0.16)))
        top = np.where(mask.any(axis=0), mask.argmax(axis=0), -1)
        rows = np.arange(sh)[:, None]
        near_top = mask & (top[None, :] >= 0) & (rows <= top[None, :] + band)
        # 不抢虹膜的像素：大虹膜可能顶到眼睛上缘
        cand = near_top & (~iris) & (lum < dark_thr)
        lash_ratio = float(cand.sum()) / max(1, eye_px)
        if cand.sum() >= max(24, int(eye_px * 0.02)) and lash_ratio <= 0.35:
            lash = cand
    has_lash = bool(lash.any())

    def _make_layer(
        keep: np.ndarray,
        *,
        white_fill: bool = False,
        inpaint: tuple[np.ndarray, np.ndarray] | None = None,
    ) -> Image.Image:
        layer = np.zeros((h, w, 4), dtype=np.uint8)
        region = sub.copy()
        if white_fill:
            region[..., :3][dist <= r_fill] = fill_rgb
        if inpaint is not None:
            # 把挖走的部分用同层底色补平（避免高光/睫毛单独动时露出空洞）
            hole, color = inpaint
            region[..., :3][hole] = color
        region[..., 3] = np.where(keep, sub[..., 3], 0).astype(np.uint8)
        layer[y0:y1, x0:x1] = region.astype(np.uint8)
        return Image.fromarray(layer, mode="RGBA")

    def _entry(image: Image.Image, keep: np.ndarray) -> dict[str, Any]:
        return {
            "image": image,
            "bbox": _bbox_of(np.where(keep, sa, 0.0)),
            "coverage": round(float(keep.sum()) / (h * w), 4),
        }

    white_keep = mask & ~lash if has_lash else mask.copy()
    iris_keep = iris & ~highlight if has_highlight else iris
    iris_entry = _entry(_make_layer(iris_keep), iris_keep)
    if has_highlight:
        # 虹膜层的高光位置用虹膜自身底色补平，高光单独一层
        iris_base = (
            np.median(sub[..., :3][iris & ~highlight], axis=0)
            if (iris & ~highlight).any() else np.array([60.0, 60.0, 60.0])
        )
        iris_entry = _entry(
            _make_layer(iris_keep, inpaint=(highlight, iris_base)), iris_keep
        )

    layers_out: dict[str, dict[str, Any]] = {
        "white": _entry(_make_layer(white_keep, white_fill=True), white_keep),
        "iris": iris_entry,
    }
    if has_highlight:
        layers_out["highlight"] = _entry(_make_layer(highlight), highlight)
    if has_lash:
        layers_out["lash"] = _entry(_make_layer(lash), lash)
        closed_entry = _draw_closed_arc(sub, mask, lash, sh, sw, h, w, x0, y0, y1, x1)
        if closed_entry is not None:
            layers_out["closed"] = closed_entry

    out: dict[str, Any] = {
        "confidence": round(min(1.0, dark_frac * contrast / 60.0), 3),
        "layers": layers_out,
    }
    return out


def _draw_closed_arc(
    sub: np.ndarray,
    mask: np.ndarray,
    lash: np.ndarray,
    sh: int,
    sw: int,
    h: int,
    w: int,
    x0: int,
    y0: int,
    y1: int,
    x1: int,
) -> dict[str, Any] | None:
    """用睫毛的颜色在眼睛中部画一条向下弯的闭眼线（「∪」形弧），全画布 RGBA。

    没有「闭眼」美术素材时，闭眼靠把整只眼压扁，会留下虹膜圆块；这里程序化画一条
    闭眼弧替代它（颜色取睫毛中位色、粗细按眼睛高度自适应、两端收细），
    零额外 AI 调用、像素对齐、确定性。
    """
    cols = np.where(mask.any(axis=0))[0]
    rows = np.where(mask.any(axis=1))[0]
    if cols.size < 3 or rows.size < 3 or not lash.any():
        return None
    ex0, ex1 = int(cols.min()), int(cols.max())
    ey0, ey1 = int(rows.min()), int(rows.max())
    ew = max(1, ex1 - ex0)
    eh = max(1, ey1 - ey0)
    rgb = np.median(sub[..., :3][lash], axis=0)

    p0 = (ex0 + ew * 0.10, ey0 + eh * 0.52)
    p2 = (ex1 - ew * 0.10, ey0 + eh * 0.52)
    ctrl = ((ex0 + ex1) / 2.0, ey0 + eh * 0.90)
    r_max = max(1.4, eh * 0.05)
    steps = max(24, int(ew * 1.6))
    alpha = np.zeros((sh, sw), dtype=np.float32)
    for i in range(steps + 1):
        t = i / steps
        bx = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * ctrl[0] + t * t * p2[0]
        by = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * ctrl[1] + t * t * p2[1]
        rad = r_max * (0.35 + 0.65 * float(np.sin(np.pi * t)) ** 0.6)
        ix0 = max(0, int(np.floor(bx - rad)))
        ix1 = min(sw - 1, int(np.ceil(bx + rad)))
        iy0 = max(0, int(np.floor(by - rad)))
        iy1 = min(sh - 1, int(np.ceil(by + rad)))
        if ix1 < ix0 or iy1 < iy0:
            continue
        gy, gx = np.mgrid[iy0 : iy1 + 1, ix0 : ix1 + 1]
        d = np.sqrt((gx - bx) ** 2 + (gy - by) ** 2)
        cov = np.clip(rad + 0.5 - d, 0.0, 1.0)
        block = alpha[iy0 : iy1 + 1, ix0 : ix1 + 1]
        alpha[iy0 : iy1 + 1, ix0 : ix1 + 1] = np.maximum(block, cov)

    keep = alpha > 0.02
    if int(keep.sum()) < 8:
        return None
    layer = np.zeros((h, w, 4), dtype=np.uint8)
    region = np.zeros((sh, sw, 4), dtype=np.uint8)
    region[..., :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    region[..., 3] = np.clip(alpha * 255.0, 0, 255).astype(np.uint8)
    layer[y0:y1, x0:x1] = region
    return {
        "image": Image.fromarray(layer, mode="RGBA"),
        "bbox": _bbox_of(np.where(keep, 1.0, 0.0)),
        "coverage": round(float(keep.sum()) / (h * w), 4),
    }


__all__ = ["SUBLAYER_SUFFIXES", "derive_eye_sublayers"]
