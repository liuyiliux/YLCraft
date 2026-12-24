"""本地 0-AI 面部精剪：从正面好拆立绘直接裁出「纯眼睛 / 实心干净脸底 / 嘴」。

为什么有这一步（省钱模式核心）：
- AI 拆五官容易串色/带杂发，且「无透明底 / 覆盖率不达标」会触发多层自动重试，单次拆层烧钱十几倍；
- 对正面、双眼无遮挡的立绘，蓝虹膜 + 眼白 + 皮肤颜色边界非常规律，纯 numpy/PIL 就能裁准；
- 纯眼睛只保留「眼裂内杏仁区」（上睫毛顶缘到下眼皮细线，左右到内外眼角），不带刘海、眉毛、脸颊皮肤；
- 脸底沿真实下巴暗线收口、上沿收在眉毛上方弧线，洞外保留原像素（鼻梁高光/眉毛/腮红不动），
  眼口洞按行两侧净肤插值填平，垫在眼睛下眨眼不露旧眼珠、不留眼线黑边。

适用边界（诚实降级，不硬凑）：
- 当前虹膜定位针对蓝/青色瞳（`B-R>30`）。非蓝瞳、刘海遮住一只眼、侧脸等场景下，检测不到成对对称蓝瞳，
  直接返回空结果（或只返回能确认的部位），由调用方决定回退 AI 还是标记 fallback，绝不把错位像素写进零件。
"""
from __future__ import annotations

from typing import Any

import numpy as np
from PIL import Image, ImageFilter


def _smooth1d(v: np.ndarray, k: int) -> np.ndarray:
    k = max(3, int(k) | 1)
    pad = np.pad(v, (k // 2, k - 1 - k // 2), mode="edge")
    return np.convolve(pad, np.ones(k) / k, mode="valid")


def _roll_extreme(v: np.ndarray, k: int, is_min: bool) -> np.ndarray:
    h = k // 2
    return np.array([
        (seg.min() if is_min else seg.max())
        for seg in (v[max(0, i - h):min(len(v), i + h + 1)] for i in range(len(v)))
    ])


def _fill_nan(v: np.ndarray) -> np.ndarray:
    idx = np.arange(len(v))
    ok = ~np.isnan(v)
    if not ok.any():
        return np.zeros_like(v)
    return np.interp(idx, idx[ok], v[ok])


def _full_canvas(piece: Image.Image, pos: tuple[int, int], size: tuple[int, int]) -> Image.Image:
    canvas = Image.new("RGBA", size, (0, 0, 0, 0))
    canvas.paste(piece, pos)
    return canvas


def _find_iris_clusters(
    arr: np.ndarray, blue: np.ndarray
) -> list[tuple[float, float, float, float, float, float]] | None:
    """在上半脸找左右两个蓝虹膜簇，返回 [(cx, cy, bx0, bx1, by0, by1), ...] 按 x 从左到右排序。"""
    h, w = arr.shape[:2]
    ys, xs = np.where(blue[:int(h * 0.42), :])
    if xs.size < 60:
        return None
    order = np.argsort(xs)
    xs_s, ys_s = xs[order], ys[order]
    # 左右眼之间有鼻梁与间距，蓝像素 x 轴会断开；取所有大于阈值的分段
    gap_thr = max(20.0, w * 0.012)
    gaps = np.where(np.diff(xs_s) > gap_thr)[0]
    groups = np.split(np.arange(len(xs_s)), gaps + 1)
    clusters: list[tuple[float, float, float, float, float, float]] = []
    for g in groups:
        if len(g) < max(30, w * 0.00001):
            continue
        gx, gy = xs_s[g], ys_s[g]
        clusters.append((float(gx.mean()), float(gy.mean()), float(gx.min()), float(gx.max()), float(gy.min()), float(gy.max())))
    if len(clusters) < 2:
        return None
    # 若眼部还有其他蓝色配饰形成多余簇，选「各自像素数够多、左右配对间距合理」的一对
    clusters.sort(key=lambda c: -(c[3] - c[2] + 1) * (c[5] - c[4] + 1))
    candidates = sorted(clusters[:4], key=lambda c: c[0])
    for i in range(len(candidates) - 1):
        for j in range(i + 1, len(candidates)):
            a, b = candidates[i], candidates[j]
            dx = b[0] - a[0]
            dy = abs(b[1] - a[1])
            if dx < w * 0.04 or dx > w * 0.42:
                continue
            if dy > dx * 0.45:  # 两眼连线斜率太陡（侧脸或误检）
                continue
            return [(a[0], a[1], a[2], a[3], a[4], a[5]), (b[0], b[1], b[2], b[3], b[4], b[5])]
    return None


def _extract_one_eye(
    arr: np.ndarray,
    skin: np.ndarray,
    iris: tuple[float, float, float, float, float, float],
) -> tuple[Image.Image, tuple[int, int], float, tuple[int, int, int, int]] | None:
    """沿眼裂边界裁一只纯眼睛：返回 (全画布 RGBA, 虹膜中心, 眼裂高宽比, 眼裂框) 或 None。"""
    h, w = arr.shape[:2]
    cx_f, cy_f, bx0, bx1, by0, by1 = iris
    cx, cy = int(round(cx_f)), int(round(cy_f))
    blue_w = max(8.0, bx1 - bx0)
    max_up = max(8, int(round(blue_w * 0.78)))
    max_dn = max(10, int(round(blue_w * 0.90)))
    k_smooth = max(5, int(round(blue_w * 0.20)) | 1)

    # 横向：眼白必须「R 与 B 接近」（abs(R-B)<15），否则皮肤(R-B≈35)会被误包进鼻梁
    band = arr[cy - 10:cy + 11, cx - 65:cx + 65].mean(axis=0)
    bl = band.mean(axis=1)
    is_eye = ((np.abs(band[:, 0] - band[:, 2]) < 15) & (bl > 165)) | ((band[:, 2] - band[:, 0]) > 15) | (bl < 120)
    l_i, gap = 65, 0
    while l_i > 2:
        if is_eye[l_i - 1]:
            l_i -= 1; gap = 0
        else:
            gap += 1
            if gap > 1:
                break
            l_i -= 1
    r_i, gap = 65, 0
    while r_i < 127:
        if is_eye[r_i + 1]:
            r_i += 1; gap = 0
        else:
            gap += 1
            if gap > 1:
                break
            r_i += 1
    x_left, x_right = cx - 65 + l_i - 1, cx - 65 + r_i + 1
    cols = np.arange(x_left, x_right + 1)
    if cols.size < 12:
        return None

    yt, yb = np.zeros(len(cols)), np.zeros(len(cols))
    for i, x in enumerate(cols):
        # 向上：遇到皮肤即停（上睫毛黑线顶缘，不含上方皮肤/眉毛/刘海）
        y, s = cy, 0
        while s < max_up and not skin[y, x]:
            y -= 1; s += 1
        yt[i] = y + 0.5
        # 向下：连续 2px 皮肤停，保留 1px 下睫毛细线
        y, s, sh = cy, 0, 0
        while s < max_dn and 0 <= y < h - 1:
            if skin[y, x]:
                sh += 1
                if sh >= 2:
                    break
            else:
                sh = 0
            y += 1; s += 1
        yb[i] = y - 1.2

    yt, yb = _smooth1d(yt, k_smooth), _smooth1d(yb, k_smooth)
    ew = x_right - x_left
    eh = float(np.median(yb - yt))
    if not (blue_w * 1.05 <= ew <= blue_w * 2.5):
        return None
    ratio = eh / max(1.0, ew)
    if not (0.35 <= ratio <= 1.05):
        return None

    y0, y1 = int(np.floor(yt.min())) - 3, int(np.ceil(yb.max())) + 4
    xa, xb = int(cols[0]), int(cols[-1])
    y0, y1 = max(0, y0), min(h, y1)
    if y1 <= y0 + 4:
        return None
    sub = arr[y0:y1, xa:xb + 1]
    yy = np.mgrid[y0:y1, xa:xb + 1][0]
    yt_g = np.interp(np.arange(xa, xb + 1), cols, yt)
    yb_g = np.interp(np.arange(xa, xb + 1), cols, yb)
    a = np.clip(yy - yt_g[None, :] + 0.5, 0, 1) * np.clip(yb_g[None, :] - yy + 0.5, 0, 1)
    a = np.asarray(Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6))).astype(np.float32) / 255.0
    piece = Image.fromarray(np.dstack([np.clip(sub, 0, 255).astype(np.uint8), (a * 255).astype(np.uint8)]), "RGBA")
    # 同时返回眼裂像素框 (x_left, y0, x_right, y1)，供脸底精确挖「只盖眼睛的小洞」
    return _full_canvas(piece, (xa, y0), (w, h)), (int((xa + xb) / 2), int(cy)), ratio, (xa, y0, xb, y1)


def _locate_mouth(
    arr: np.ndarray, skin: np.ndarray, mid_x: int, eye_y: float, ish: float, chin_est: float,
) -> tuple[int, int, int, int, float, float, float] | None:
    """定位嘴线窗口，返回 (x0, y0, x1, y1, 暗线中心x, 暗线中心y, 参考肤色亮度)。"""
    h, w = arr.shape[:2]
    mx0, mx1 = max(0, int(mid_x - ish * 1.7)), min(w, int(mid_x + ish * 1.7))
    my0, my1 = max(0, int(eye_y + ish * 1.45)), min(h, int(chin_est - ish * 0.35))
    if my1 - my0 < 4 or mx1 - mx0 < 8:
        return None
    sub = arr[my0:my1, mx0:mx1]
    lum = sub.mean(axis=2)
    sk_in = skin[my0:my1, mx0:mx1]
    skin_l = float(np.median(lum[sk_in])) if sk_in.any() else float(np.percentile(lum, 80))
    dark = (lum < skin_l * 0.82) & (lum < 195)
    if int(dark.sum()) < 6:
        return None
    dys, dxs = np.where(dark)
    dcx, dcy = float(np.median(dxs)), float(np.median(dys))
    sel = (np.abs(dxs - dcx) < ish * 1.5) & (np.abs(dys - dcy) < ish * 0.55)
    if int(sel.sum()) < 6:
        return None
    bx0, bx1 = int(dxs[sel].min()), int(dxs[sel].max())
    by0, by1 = int(dys[sel].min()), int(dys[sel].max())
    pad = max(4, int(ish * 0.30))
    x0, x1 = max(mx0, mx0 + bx0 - pad), min(mx1, mx0 + bx1 + pad + 1)
    y0, y1 = max(my0, my0 + by0 - pad), min(my1, my0 + by1 + pad + 1)
    return x0, y0, x1, y1, mx0 + dcx, my0 + dcy, skin_l


def _extract_mouth(
    arr: np.ndarray, mouth_info: tuple[int, int, int, int, float, float, float],
) -> Image.Image:
    """按已定位的嘴线框裁嘴部，按暗度给 alpha（不带周围皮肤）。"""
    x0, y0, x1, y1, dcx_g, dcy_g, skin_l = mouth_info
    patch = arr[y0:y1, x0:x1]
    pl = patch.mean(axis=2)
    a = np.clip((skin_l - pl) / max(1.0, skin_l * 0.35), 0.0, 1.0)
    hh = max(12.0, (y1 - y0) / 2.2)
    yy, xx = np.mgrid[y0:y1, x0:x1]
    near = ((yy - dcy_g) / max(3.0, hh * 0.5)) ** 2 + ((xx - dcx_g) / max(6.0, (x1 - x0) * 0.48)) ** 2 <= 1.0
    a = np.where(near, a, 0.0).astype(np.float32)
    a = np.asarray(Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8))).astype(np.float32) / 255.0
    h, w = arr.shape[:2]
    piece = Image.fromarray(np.dstack([np.clip(patch, 0, 255).astype(np.uint8), (a * 255).astype(np.uint8)]), "RGBA")
    return _full_canvas(piece, (x0, y0), (w, h))


def _fill_holes_from_row_skin(
    sub: np.ndarray, hole: np.ndarray, valid_skin: np.ndarray, fallback_color: np.ndarray,
) -> np.ndarray:
    """在每一行用洞左/右最近的干净皮肤颜色做线性插值填充洞（分段处理，不跨鼻梁串色）。"""
    cur = sub.copy()
    sh_, sw_ = hole.shape

    def nearby_skin(start: int, step: int) -> tuple[int, np.ndarray] | None:
        x = start
        while 0 <= x < sw_ and abs(x - start) < 60:
            if valid_skin[y, x]:
                xs = [xx for xx in range(x, x - 8 * step, -step) if 0 <= xx < sw_ and valid_skin[y, xx]][:5]
                if len(xs) >= 2:
                    return x, sub[y, xs].mean(axis=0)
                return None
            x += step
        return None

    for y in range(sh_):
        row_h = np.where(hole[y])[0]
        if row_h.size == 0:
            continue
        for seg in np.split(row_h, np.where(np.diff(row_h) > 1)[0] + 1):
            s0, s1 = int(seg[0]), int(seg[-1])
            fl, fr = nearby_skin(s0 - 1, -1), nearby_skin(s1 + 1, 1)
            xs_dst = np.arange(s0, s1 + 1)
            if fl is not None and fr is not None:
                t = np.clip((xs_dst - fl[0]) / max(1, fr[0] - fl[0]), 0, 1)[:, None]
                cur[y, s0:s1 + 1] = fl[1][None, :] * (1 - t) + fr[1][None, :] * t
            elif fl is not None:
                cur[y, s0:s1 + 1] = fl[1]
            elif fr is not None:
                cur[y, s0:s1 + 1] = fr[1]
            else:
                cur[y, s0:s1 + 1] = fallback_color
    return cur


def _extract_face_base(
    arr: np.ndarray, clean_skin: np.ndarray, lum: np.ndarray,
    eyes_cx: tuple[float, float], eye_y: float, ish: float,
    eye_alphas: list[np.ndarray],
    mouth_info: tuple[int, int, int, int, float, float, float] | None,
) -> tuple[Image.Image, dict[str, Any]] | None:
    """沿真实下巴暗线收口的光滑实心脸底。

    只把「左右眼裂」「嘴线」两小块椭圆洞填成周围肤色；洞以外的原图像素（鼻梁高光、腮红阴影、
    眉毛、额头明暗）原样保留 —— 省钱模式不单独发眉毛层时，脸底自带眉毛也不会缺席。
    """
    h, w = arr.shape[:2]
    mid_x = int(round((eyes_cx[0] + eyes_cx[1]) / 2.0))

    fy_top = max(2, int(round(eye_y - ish * 3.2)))
    fy_bot = min(h - 2, int(round(eye_y + ish * 4.4)))
    if fy_top < 2 or fy_bot <= fy_top + 20:
        return None
    ys_f = np.arange(fy_top, fy_bot)
    half_win = max(40, int(ish * 3.5))
    xl_arr, xr_arr = [], []
    for y in ys_f:
        row = clean_skin[y, max(0, mid_x - half_win):min(w, mid_x + half_win)]
        xs_c = np.where(row)[0] + max(0, mid_x - half_win)
        runs = np.split(xs_c, np.where(np.diff(xs_c) > 3)[0] + 1) if len(xs_c) else []
        runs = [r for r in runs if len(r) >= 8]
        if runs:
            allr = np.concatenate(runs)
            xl_arr.append(allr.min()); xr_arr.append(allr.max())
        else:
            xl_arr.append(np.nan); xr_arr.append(np.nan)
    xl_arr, xr_arr = _fill_nan(np.array(xl_arr, float)), _fill_nan(np.array(xr_arr, float))
    if np.max(xr_arr) - np.min(xl_arr) < ish * 2.2:
        return None

    bridge_k = max(11, int(ish * 0.9) | 1)
    sm_k = max(11, int(ish * 0.7) | 1)
    xl_s = _smooth1d(_roll_extreme(xl_arr, bridge_k, True), sm_k)
    xr_s = _smooth1d(_roll_extreme(xr_arr, bridge_k, False), sm_k)
    jaw_start = eye_y + ish * 2.45
    w_jaw = np.clip((ys_f - jaw_start) / max(1.0, ish * 0.85), 0.0, 1.0)
    xl_s = xl_s * (1 - w_jaw) + _smooth1d(xl_arr, sm_k) * w_jaw
    xr_s = xr_s * (1 - w_jaw) + _smooth1d(xr_arr, sm_k) * w_jaw

    y_scan0, y_scan1 = int(eye_y + ish * 3.3), min(h, int(eye_y + ish * 4.15))
    fallback_chin = int(eye_y + ish * 3.7)
    xs_c = np.arange(int(xl_s[ys_f >= jaw_start].min()), int(xr_s[ys_f >= jaw_start].max()) + 1)
    if xs_c.size < 8:
        return None
    chin_bot = np.zeros(len(xs_c))
    for i, x in enumerate(xs_c):
        hits = np.where(lum[y_scan0:y_scan1, x] < 180)[0]
        chin_bot[i] = y_scan0 + hits[0] if len(hits) else fallback_chin
    coef = np.polyfit(xs_c - mid_x, _smooth1d(chin_bot, 11), 2)
    chin_vertex = float(np.polyval(coef, 0))
    if not (eye_y + ish * 2.8 <= chin_vertex <= eye_y + ish * 4.4):
        return None

    # 上沿收在眉毛弧顶上方（eye_y - ish*1.95 附近）的一条平缓弧线，把两条眉毛完整包进脸底；
    # 上方窄条刘海由叠在上面的 front_hair 盖住。脸底保持实心（不镂空），避免刘海摆动时从洞里透出底色。
    hx0 = max(0, int(xl_s.min()) - 8)
    hx1 = min(w, int(xr_s.max()) + 8)
    hy0 = max(0, int(round(eye_y - ish * 1.95)))
    hy1 = min(h, int(np.ceil(max(chin_bot.max(), chin_vertex))) + 6)
    yy, xx = np.mgrid[hy0:hy1, hx0:hx1]
    xl_map = np.interp(yy[:, 0], ys_f, xl_s)
    xr_map = np.interp(yy[:, 0], ys_f, xr_s)
    top_y = hy0 + 4 * ((xx - mid_x) / max(30.0, (hx1 - hx0) * 0.48)) ** 2
    bot_y = np.polyval(coef, xx - mid_x)
    fmask = (xx >= xl_map[:, None]) & (xx <= xr_map[:, None]) & (yy >= top_y) & (yy <= bot_y)
    if int(fmask.sum()) < 200:
        return None

    sub = arr[hy0:hy1, hx0:hx1].copy()
    sh_, sw_ = sub.shape[:2]
    ly, lx = np.mgrid[0:sh_, 0:sw_]

    # 只在眼裂轮廓（按真实眼层 alpha 外扩 ~8px，保证睫毛外角也挖进洞）和嘴线处挖洞；
    # 其余像素全部保留原图（鼻梁高光/眉毛/腮红不动）
    hole = np.zeros((sh_, sw_), dtype=bool)
    pad_px = max(4, int(round(ish * 0.24)))
    for ea in eye_alphas:
        ea_sub = (np.clip(ea[hy0:hy1, hx0:hx1], 0, 1) * 255).astype(np.uint8)
        if ea_sub.shape == (sh_, sw_):
            dil = Image.fromarray(ea_sub).filter(ImageFilter.MaxFilter(pad_px * 2 + 1))
            hole |= np.asarray(dil) > 40
    if mouth_info is not None:
        mcx, mcy = mouth_info[4] - hx0, mouth_info[5] - hy0
        mrx = max(6.0, (mouth_info[2] - mouth_info[0]) * 0.55)
        mry = max(5.0, (mouth_info[3] - mouth_info[1]) * 0.62)
        hole |= (((lx - mcx) / mrx) ** 2 + ((ly - mcy) / mry) ** 2) <= 1.0
    hole &= fmask
    if int(hole.sum()) > int(fmask.sum()) * 0.55:
        return None

    # 洞填色只用「同一行左右两侧的干净皮肤」线性插值：绝不把洞外黑眼线/发色平均进来。
    # 左右眼分段处理，两段之间不会跨过鼻梁互相串色。
    valid_skin = clean_skin[hy0:hy1, hx0:hx1] & fmask & ~hole
    sk_near = valid_skin
    skin_color = np.median(sub[sk_near], axis=0) if sk_near.any() else np.median(sub[fmask], axis=0)
    fill_zone = hole
    cur = _fill_holes_from_row_skin(sub, fill_zone, valid_skin, skin_color)

    # 只在洞边缘做 ~3px 过渡柔化；洞外的原图像素 blend_w=0 → 100% 保留原像素
    blend_w = np.asarray(
        Image.fromarray((fill_zone * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(max(1.2, ish * 0.07)))
    ).astype(np.float32) / 255.0
    blend_w = np.clip(np.clip(blend_w * 1.5, 0.0, 1.0) * fmask, 0.0, 1.0)
    out_rgb = sub * (1.0 - blend_w[..., None]) + cur * blend_w[..., None]

    blur_r = max(1.0, ish * 0.04)
    fa = np.asarray(Image.fromarray((fmask * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(blur_r))).astype(np.float32) / 255.0
    rgba = Image.fromarray(np.dstack([np.clip(out_rgb, 0, 255).astype(np.uint8), (fa * 255).astype(np.uint8)]), "RGBA")
    return _full_canvas(rgba, (hx0, hy0), (w, h)), {"chin_vertex_y": round(chin_vertex, 1), "mid_x": mid_x}


def extract_local_face_parts(source: Image.Image) -> dict[str, dict[str, Any]]:
    """0-AI 提取本地可确认的面部零件。

    Returns:
        ``{part_id: {"image": 全画布RGBA, "source_method": "local", "message": "..."}}``，
        只包含通过校验的部位；两眼定位失败时直接返回空 dict（绝不输出错位五官）。
    """
    rgb = np.asarray(source.convert("RGB")).astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    lum = rgb.mean(axis=2)
    skin = (r - g > 15) & (r - b > 25) & (r > 180)
    clean_skin = (r > 235) & (r - g > 12) & (r - b > 25) & (g - b > 6)
    blue = (b - r > 30) & (b > 80) & (b - g > 8)

    pair = _find_iris_clusters(rgb, blue)
    if pair is None:
        return {}
    left, right = _extract_one_eye(rgb, skin, pair[0]), _extract_one_eye(rgb, skin, pair[1])
    if left is None or right is None:
        return {}

    # 两眼位置合理性：左在左、右在右，间距适中、高度接近
    (lcx, lcy), (rcx, rcy) = left[1], right[1]
    span_x = rcx - lcx
    if span_x < max(1.0, (pair[0][3] - pair[0][2])) * 1.2 or abs(rcy - lcy) > span_x * 0.35:
        return {}

    out: dict[str, dict[str, Any]] = {
        "left_eye": {
            "image": left[0], "source_method": "local",
            "message": "本地精剪·纯眼裂（0 次 AI，不带头发/眉毛/皮肤）",
        },
        "right_eye": {
            "image": right[0], "source_method": "local",
            "message": "本地精剪·纯眼裂（0 次 AI，不带头发/眉毛/皮肤）",
        },
    }

    ish = max(pair[0][5] - pair[0][4], pair[1][5] - pair[1][4], 12.0)
    eye_y = (lcy + rcy) / 2.0
    mid_x = int(round((lcx + rcx) / 2.0))
    mouth_info = _locate_mouth(rgb, skin, mid_x, eye_y, ish, eye_y + ish * 3.7)
    eye_alphas = [np.asarray(left[0])[..., 3].astype(np.float32) / 255.0,
                  np.asarray(right[0])[..., 3].astype(np.float32) / 255.0]
    face_res = _extract_face_base(rgb, clean_skin, lum, (lcx, rcx), eye_y, ish, eye_alphas, mouth_info)
    if face_res is not None:
        face_im, _info = face_res
        out["face_base"] = {
            "image": face_im, "source_method": "local",
            "message": "本地脸底·保留鼻梁高光与眉毛，只填眼口小洞（0 次 AI，垫底不露旧眼）",
        }
        if mouth_info is not None:
            out["mouth"] = {
                "image": _extract_mouth(rgb, mouth_info), "source_method": "local",
                "message": "本地精剪·唇线（0 次 AI，不含周围皮肤）",
            }
    return out


__all__ = ["extract_local_face_parts"]
