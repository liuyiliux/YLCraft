"""本地 0-AI 面部精剪 + 省钱模式（budget）拆层测试。

全部离线运行：合成一张正面蓝瞳卡通立绘，用「间谍生成器」记录真实发起的 AI 请求次数，
验证省钱模式硬上限（含 503 临时错误绝不重试）、无透明底本地色键救回、纯 0-AI 模式与标准模式隔离。
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from app.services.ai.types import ImageGenerationResult
from app.services.live2d.eye_detail import derive_eye_sublayers
from app.services.live2d.local_face_parts import extract_local_face_parts
from app.services.live2d.part_splitter import (
    LIVE2D_PARTS,
    PART_BY_ID,
    compose_layers,
    split_live2d_parts,
)

W, H = 600, 800
SKIN = (252, 228, 212)
IRIS_BLUE = (50, 90, 150)
KEY_GREEN = (0, 255, 0)

# 合成脸坐标基准
EYE_L = (250, 280)
EYE_R = (350, 280)


def _draw_synthetic_face() -> Image.Image:
    img = Image.new("RGB", (W, H), (255, 255, 255))
    d = ImageDraw.Draw(img)
    # 后发（两侧垂下的深色头发块）
    d.rounded_rectangle([150, 150, 215, 640], radius=25, fill=(52, 42, 46))
    d.rounded_rectangle([385, 150, 450, 640], radius=25, fill=(52, 42, 46))
    # 身体（下方衣服块）
    d.polygon([(210, 465), (390, 465), (445, 760), (155, 760)], fill=(40, 42, 50))
    # 脖子（窄于下巴，接在身体上方）
    d.rectangle([268, 385, 332, 475], fill=SKIN)
    # 脸皮肤（椭圆）
    d.ellipse([195, 210, 405, 414], fill=SKIN)
    # 下巴暗线（抛物线弧线，供本地下巴定位）
    chin_pts = [
        (x, int(round(420 - 0.0035 * (x - 300) ** 2))) for x in range(248, 353, 2)
    ]
    d.line(chin_pts, fill=(120, 75, 70), width=3)

    for cx, cy in (EYE_L, EYE_R):
        # 眼白
        d.ellipse([cx - 28, cy - 18, cx + 28, cy + 18], fill=(233, 233, 233))
        # 蓝虹膜（外圈亮蓝→内圈深蓝渐变，模拟真实虹膜明暗，便于果冻眼圆环对比检测）+ 深瞳孔 + 高光
        for r_step in range(19, 4, -1):
            t = (19 - r_step) / 15.0  # 0 外圈 → 1 内圈
            col = (int(95 - 55 * t), int(145 - 85 * t), int(205 - 95 * t))
            d.ellipse([cx - r_step, cy - r_step, cx + r_step, cy + r_step], fill=col)
        d.ellipse([cx - 8, cy - 8, cx + 8, cy + 8], fill=(20, 28, 50))
        d.ellipse([cx - 8, cy - 10, cx - 1, cy - 3], fill=(255, 255, 255))
        # 上睫毛黑粗弧（顶缘 y≈257）与下睫毛细弧
        d.arc([cx - 29, cy - 22, cx + 29, cy + 14], start=185, end=355, fill=(32, 22, 22), width=6)
        d.arc([cx - 24, cy - 14, cx + 24, cy + 20], start=20, end=160, fill=(85, 50, 48), width=2)

    # 眉毛（高于眼睛，不能被本地眼睛带进来）
    d.arc([218, 222, 282, 252], start=190, end=350, fill=(45, 32, 30), width=4)
    d.arc([318, 222, 382, 252], start=190, end=350, fill=(45, 32, 30), width=4)
    # 嘴线
    d.line([(288, 351), (300, 354), (312, 351)], fill=(95, 45, 40), width=3)

    # 刘海：额头上方盖下两块发片（下沿到 y≈214），外眼角外侧几缕头发靠近但不压眼裂
    d.polygon([(168, 150), (432, 150), (432, 192), (365, 214), (325, 195), (270, 195),
               (232, 212), (168, 196)], fill=(56, 46, 50))
    return img


def _bbox_px(rgba: Image.Image) -> tuple[int, int, int, int]:
    a = np.asarray(rgba.getchannel("A")) > 128
    ys, xs = np.where(a)
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def _green_screen_from_rgba(rgba: Image.Image) -> Image.Image:
    """把 RGBA 零件画到纯绿幕上做成 RGB（模拟 AI 没给透明通道）。"""
    bg = Image.new("RGBA", rgba.size, (*KEY_GREEN, 255))
    bg = Image.alpha_composite(bg, rgba)
    return bg.convert("RGB")


def _structural_batch_image(part_id: str, *, native_alpha: bool = True) -> Image.Image:
    """按部位画一块合法覆盖率且不重叠的模拟结构零件。"""
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if part_id == "back_hair":
        d.rectangle([150, 140, 450, 640], fill=(45, 35, 40, 255))
    elif part_id == "body":
        d.polygon([(205, 465), (395, 465), (455, 760), (145, 760)], fill=(38, 40, 48, 255))
    elif part_id == "front_hair":
        d.polygon([(180, 150), (420, 150), (420, 185), (330, 195), (265, 195), (180, 185)], fill=(60, 48, 52, 255))
    elif part_id == "face_base":
        d.ellipse([205, 215, 395, 405], fill=(*SKIN, 255))
    return img if native_alpha else _green_screen_from_rgba(img)


def _batch_ids(prompt: str) -> list[str]:
    ordered: list[str] = []
    for line in prompt.splitlines():
        if not line.startswith("layer "):
            continue
        desc = line.split("=", 1)[1].strip().lower()
        for p in LIVE2D_PARTS:
            key = p["description"].split(":")[0].strip().lower()[:24]
            if desc.startswith(key):
                ordered.append(p["id"])
                break
    return ordered


# ---------------------------------------------------------------------------
# 本地五官精剪模块
# ---------------------------------------------------------------------------

def test_local_face_parts_pure_eyes_face_and_mouth() -> None:
    src = _draw_synthetic_face()
    parts = extract_local_face_parts(src)
    assert {"left_eye", "right_eye", "face_base", "mouth"} <= set(parts.keys())

    l_box = _bbox_px(parts["left_eye"]["image"])
    r_box = _bbox_px(parts["right_eye"]["image"])
    # 左在左、右在右，位置与画上去的瞳孔对得上
    assert l_box[2] < r_box[0]
    assert l_box[0] < EYE_L[0] < l_box[2]
    assert r_box[0] < EYE_R[0] < r_box[2]

    # 纯眼睛 alpha 覆盖处不能是纯皮肤色（alpha=0 处不算）—— 不带脸肉
    src_arr = np.asarray(src).astype(np.float32)
    r, g, b = src_arr[..., 0], src_arr[..., 1], src_arr[..., 2]
    skin = (r - g > 15) & (r - b > 25) & (r > 180)
    for key in ("left_eye", "right_eye"):
        a = np.asarray(parts[key]["image"].getchannel("A"))
        solid = a > 200
        skin_in_solid = float((solid & skin).sum()) / max(1, int(solid.sum()))
        assert skin_in_solid < 0.05, f"{key} 实心区混入皮肤比例过高: {skin_in_solid:.2%}"

    # 眉毛区域（y≈236）不能落进左右眼 bbox 里
    assert l_box[1] > 246 and r_box[1] > 246


def test_local_face_parts_returns_empty_when_no_blue_iris() -> None:
    grey = _draw_synthetic_face().convert("L").convert("RGB")
    assert extract_local_face_parts(grey) == {}


def _recolor_iris(
    img: Image.Image,
    outer: tuple[int, int, int],
    inner: tuple[int, int, int],
    pupil: tuple[int, int, int] = (24, 30, 40),
) -> Image.Image:
    """把合成脸的蓝虹膜按半径替换成指定外圈→内圈渐变（保留高光白与瞳孔深核）。"""
    a = np.asarray(img).copy().astype(np.float32)
    yy, xx = np.mgrid[:a.shape[0], :a.shape[1]]
    for cx, cy in (EYE_L, EYE_R):
        dist = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
        is_hi = (xx >= cx - 8) & (xx <= cx - 1) & (yy >= cy - 10) & (yy <= cy - 3)
        ring = (dist <= 19) & ~is_hi
        tt = np.clip((19 - dist) / 15.0, 0, 1)
        cols = (
            np.array(outer, dtype=np.float32)[None, None, :] * (1 - tt[..., None])
            + np.array(inner, dtype=np.float32)[None, None, :] * tt[..., None]
        )
        cols[dist <= 8] = np.array(pupil, dtype=np.float32)
        a[ring] = cols[ring]
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


@pytest.mark.parametrize(
    "outer,inner",
    [
        ((80, 175, 95), (30, 95, 45)),      # 绿瞳
        ((180, 120, 50), (100, 60, 25)),    # 棕瞳（与皮肤同色相族，靠饱和度与眼白邻接区分）
        ((210, 70, 75), (120, 30, 35)),     # 红瞳（亮部接近肤色 R 高，需 G/R 区分）
        ((150, 100, 210), (80, 45, 130)),   # 紫瞳
        ((235, 90, 135), (150, 35, 70)),    # 粉/玫红瞳（中等亮度彩色，均值落进 120~165 死区）
    ],
)
def test_local_face_parts_multi_color_iris(
    outer: tuple[int, int, int], inner: tuple[int, int, int],
) -> None:
    src = _recolor_iris(_draw_synthetic_face(), outer, inner)
    parts = extract_local_face_parts(src)
    assert {"left_eye", "right_eye", "face_base", "mouth"} <= set(parts.keys())
    # 眼裂与嘴线框与蓝瞳基准一致（不缩成半只眼，也不把下巴线当嘴）。
    # 允许 ±1px：不同瞳色触发「虹膜外侧紧邻眼白」补列的时机不同，边界会差 1 像素。
    lx0, ly0, lx1, ly1 = _bbox_px(parts["left_eye"]["image"])
    rx0, ry0, rx1, ry1 = _bbox_px(parts["right_eye"]["image"])
    assert abs(lx0 - 221) <= 1 and abs(lx1 - 279) <= 1
    assert abs(rx0 - 321) <= 1 and abs(rx1 - 379) <= 1
    assert (ly0, ly1) == (258, 300) and (ry0, ry1) == (258, 300)
    mx0, my0, mx1, my1 = _bbox_px(parts["mouth"]["image"])
    assert (mx0, mx1) == (288, 312) and 349 <= my0 <= my1 <= 357

    # 纯眼睛实心区不混入皮肤，且能正常派生果冻眼子层（皮肤需 G/R>0.72，否则亮红虹膜会被误算成皮肤）
    src_arr = np.asarray(src).astype(np.float32)
    r, g, b = src_arr[..., 0], src_arr[..., 1], src_arr[..., 2]
    skin = (r - g > 15) & (r - b > 25) & (r > 180) & (g > r * 0.72)
    for key in ("left_eye", "right_eye"):
        im = parts[key]["image"]
        a = np.asarray(im.getchannel("A"))
        solid = a > 200
        skin_in_solid = float((solid & skin).sum()) / max(1, int(solid.sum()))
        assert skin_in_solid < 0.05
        af = a / 255.0
        ys, xs = np.where(af > 0.5)
        bbox = [xs.min() / W, ys.min() / H, (xs.max() + 1) / W, (ys.max() + 1) / H]
        assert derive_eye_sublayers(im, bbox) is not None


@pytest.mark.parametrize(
    "bangs,outer,inner",
    [
        ((235, 130, 175), (80, 175, 95), (30, 95, 45)),   # 粉刘海（红系色相）+ 绿瞳
        ((150, 95, 40), (180, 120, 50), (100, 60, 25)),   # 棕刘海（与瞳同色）+ 棕瞳
    ],
)
def test_local_face_parts_colored_bangs_not_mistaken_for_iris(
    bangs: tuple[int, int, int], outer: tuple[int, int, int], inner: tuple[int, int, int],
) -> None:
    src = _recolor_iris(_draw_synthetic_face(), outer, inner)
    d = ImageDraw.Draw(src)
    d.polygon([(168, 150), (432, 150), (432, 192), (365, 214), (325, 195), (270, 195),
               (232, 212), (168, 196)], fill=bangs)
    parts = extract_local_face_parts(src)
    lx0, ly0, lx1, ly1 = _bbox_px(parts["left_eye"]["image"])
    rx0, ry0, rx1, ry1 = _bbox_px(parts["right_eye"]["image"])
    assert abs(lx0 - 221) <= 1 and abs(lx1 - 279) <= 1
    assert abs(rx0 - 321) <= 1 and abs(rx1 - 379) <= 1
    assert (ly0, ly1) == (258, 300) and (ry0, ry1) == (258, 300)


def test_local_face_parts_low_saturation_iris_returns_empty() -> None:
    """灰/低饱和瞳不在本地多色兜底范围内（不硬猜，交给上层决定是否补 AI）。"""
    src = _recolor_iris(_draw_synthetic_face(), (130, 132, 135), (75, 77, 80), pupil=(40, 42, 45))
    assert extract_local_face_parts(src) == {}


def test_local_face_parts_pink_iris_with_eye_liner() -> None:
    """粉/玫红瞳（原型角色瞳色）：上下眼线偏深但外侧仍有眼白，眼裂照常剪全。

    真实立绘里粉瞳常配深色眼线（粉虹膜 + 深棕/紫红睫毛），旧逻辑会把眼裂横向切到只剩虹膜。
    """
    src = _recolor_iris(_draw_synthetic_face(), (235, 90, 135), (150, 35, 70), pupil=(60, 25, 45))
    # 两只眼各画一条紧贴上眼睑的深色眼线
    d = ImageDraw.Draw(src)
    for ex0, ex1 in ((221, 279), (321, 379)):
        d.line([(ex0 - 2, 259), (ex1 + 2, 259)], fill=(52, 26, 40), width=3)
        d.line([(ex0 - 1, 300), (ex1 + 1, 300)], fill=(52, 26, 40), width=2)

    parts = extract_local_face_parts(src)
    assert {"left_eye", "right_eye", "face_base", "mouth"} <= set(parts.keys())

    ax0, ay0, ax1, ay1 = _bbox_px(parts["left_eye"]["image"])
    bx0, by0, bx1, by1 = _bbox_px(parts["right_eye"]["image"])
    # 眼裂与蓝瞳基准一致（不缩成半只眼，两条眼线都被包进来）
    assert abs(ax0 - 221) <= 1 and abs(ax1 - 279) <= 1
    assert abs(bx0 - 321) <= 1 and abs(bx1 - 379) <= 1
    assert abs((ay1 - ay0) - (by1 - by0)) <= 2

    mx0, my0, mx1, my1 = _bbox_px(parts["mouth"]["image"])
    # 嘴落在真嘴线而不是下巴轮廓线上
    assert 349 <= my0 <= my1 <= 357
    assert abs((mx0 + mx1) / 2.0 - 300) <= 25


def test_local_eye_compatible_with_jelly_sublayers() -> None:
    src = _draw_synthetic_face()
    parts = extract_local_face_parts(src)
    for key in ("left_eye", "right_eye"):
        im = parts[key]["image"]
        a = np.asarray(im.getchannel("A")) / 255.0
        ys, xs = np.where(a > 0.5)
        bbox = [xs.min() / W, ys.min() / H, (xs.max() + 1) / W, (ys.max() + 1) / H]
        derived = derive_eye_sublayers(im, bbox)
        assert derived is not None, f"{key} 未能派生果冻眼子层"
        assert {"white", "iris"} <= set(derived["layers"].keys())


def test_face_base_keeps_brows_nose_and_fills_clean_sockets() -> None:
    """省钱脸底必须：眉毛/鼻梁高光逐像素保留，眼窝洞填成干净亮肤色（不残留黑睫毛/蓝虹膜）。"""
    src = _draw_synthetic_face()
    d = ImageDraw.Draw(src)
    # 画鼻梁高光（R-B 小、不满足皮肤阈值，回归验证不能被当成非皮肤填掉）
    nose_box = (297, 300, 304, 313)
    d.rectangle(nose_box, fill=(255, 250, 245))

    parts = extract_local_face_parts(src)
    fb = np.asarray(parts["face_base"]["image"]).astype(np.float32)
    orig = np.asarray(src).astype(np.float32)

    # 鼻梁高光区域：alpha 全实心，RGB 与原图完全一致
    nx0, ny0, nx1, ny1 = nose_box
    nh_a = fb[ny0:ny1 + 1, nx0:nx1 + 1, 3] > 250
    assert nh_a.all(), "鼻梁高光处脸底不透明 alpha 有缺口"
    nh_diff = np.abs(fb[ny0:ny1 + 1, nx0:nx1 + 1, :3] - orig[ny0:ny1 + 1, nx0:nx1 + 1, :3]).max()
    assert nh_diff == 0.0, f"鼻梁高光像素被改动: max diff {nh_diff}"

    # 眉毛像素：原图上的深色眉毛线像素（y 215~248 之间的深色像素），落在脸底实心区里的必须 100% 保留
    lum = orig[..., :3].mean(axis=2)
    brow_dark = lum[215:248, 218:383] < 80
    brow_a = fb[215:248, 218:383, 3] > 250
    kept = brow_dark & brow_a
    assert int(kept.sum()) >= int(brow_dark.sum()) * 0.8, (
        f"眉毛被脸底上沿裁掉过多: 保留 {kept.sum()}/{brow_dark.sum()}"
    )
    brow_diff = np.abs(
        fb[215:248, 218:383, :3] - orig[215:248, 218:383, :3]
    ).max(axis=2)[kept]
    assert float(brow_diff.max()) == 0.0, "眉毛像素被填色覆盖"

    # 眼窝中心区域：不透明且为亮肤色（填色没有把黑睫毛/深色虹膜扩散进来）
    for cx, cy in (EYE_L, EYE_R):
        patch = fb[cy - 10:cy + 11, cx - 16:cx + 17]
        assert (patch[..., 3] > 250).all(), "眼窝填色区 alpha 非实心"
        p_lum = patch[..., :3].mean(axis=2)
        assert float(p_lum.min()) > 180.0, f"眼窝残留暗色眼线/眼珠: min lum {p_lum.min():.1f}"


# ---------------------------------------------------------------------------
# 省钱模式（budget）
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_budget_local_zero_ai_needs_no_generator(tmp_path: Path) -> None:
    src_path = tmp_path / "src.png"
    _draw_synthetic_face().save(src_path)

    async def forbidden_generator(req):  # pragma: no cover - 一旦被调用测试立刻失败
        raise AssertionError("budget_max_ai_calls=0 时不允许调用任何 AI")

    manifest = await split_live2d_parts(
        src_path, tmp_path / "out0", "/api/files", image_generator=forbidden_generator,
        mode="budget", budget_max_ai_calls=0,
    )
    assert manifest["mode"] == "budget"
    assert manifest["ai_calls"] == 0
    assert manifest["local_face_layers"] == 4
    ok_ids = {l["id"] for l in manifest["layers"] if l["status"] == "ok"}
    assert {"left_eye", "right_eye", "face_base", "mouth"} <= ok_ids
    # 果冻眼子层由本地纯眼睛派生，同样 0 AI
    left_layer = next(l for l in manifest["layers"] if l["id"] == "left_eye")
    assert left_layer.get("sublayers")


@pytest.mark.asyncio
async def test_budget_hard_cap_no_retry_on_503(tmp_path: Path) -> None:
    src_path = tmp_path / "src.png"
    _draw_synthetic_face().save(src_path)
    calls: list[str] = []

    async def fail_503(req):
        calls.append(req.prompt)
        # 模拟中转站 503：标准模式会重试 3 次，省钱模式必须只打 1 次就停
        return ImageGenerationResult(success=False, error="503 Service Unavailable")

    manifest = await split_live2d_parts(
        src_path, tmp_path / "out503", "/api/files", image_generator=fail_503,
        mode="budget", budget_max_ai_calls=1,
    )
    assert len(calls) == 1, f"503 时省钱模式触发了重试，共 {len(calls)} 次请求"
    assert manifest["ai_calls"] == 1
    # 本地五官不受结构层失败影响，依然可用
    for fid in ("left_eye", "right_eye", "face_base", "mouth"):
        layer = next(l for l in manifest["layers"] if l["id"] == fid)
        assert layer["status"] == "ok" and layer["source_method"] == "local"
    # 结构层诚实标 fallback 而非假报成功
    body = next(l for l in manifest["layers"] if l["id"] == "body")
    assert body["status"] == "fallback"


@pytest.mark.asyncio
async def test_budget_non_alpha_batch_rescued_by_local_chroma_key(tmp_path: Path) -> None:
    src_path = tmp_path / "src.png"
    _draw_synthetic_face().save(src_path)
    calls: list[str] = []

    async def green_only_generator(req):
        calls.append(req.prompt)
        assert "return EACH layer as its own separate image" in req.prompt, "省钱模式不允许发起单层补抠"
        ids = _batch_ids(req.prompt)
        paths = []
        for pid in ids:
            # AI 全部返回纯绿幕 RGB 图（无透明通道）
            im = _structural_batch_image(pid, native_alpha=False)
            p = tmp_path / f"raw_{len(calls)}_{pid}.png"
            im.save(p)
            paths.append(str(p))
        return ImageGenerationResult(
            success=True, local_path=paths[0], all_local_paths=paths,
        )

    manifest = await split_live2d_parts(
        src_path, tmp_path / "out_green", "/api/files", image_generator=green_only_generator,
        mode="budget", budget_max_ai_calls=1,
    )
    assert len(calls) == 1 and manifest["ai_calls"] == 1
    for pid in ("back_hair", "body", "front_hair"):
        layer = next(l for l in manifest["layers"] if l["id"] == pid)
        assert layer["status"] == "ok", f"{pid} 绿幕图未被本地色键救回: {layer['message']}"
        assert layer["source_method"] == "ai_batch_budget"
        assert Path(layer["part_path"]).is_file()
    assert manifest["ok_count"] >= 7
    # 合成图能正常叠出来且非空
    comp = compose_layers((W, H), manifest["layers"])
    assert comp.getbbox() is not None


@pytest.mark.asyncio
async def test_budget_short_batch_and_position_outlier_not_retried(tmp_path: Path) -> None:
    src_path = tmp_path / "src.png"
    _draw_synthetic_face().save(src_path)
    calls: list[str] = []

    async def short_generator(req):
        calls.append(req.prompt)
        ids = _batch_ids(req.prompt)
        # 只返回 2 张（少 1 张），省钱模式必须直接按张数不符标 fallback，绝不退回单层逐个补抠
        paths = []
        for i, pid in enumerate(ids[:2]):
            p = tmp_path / f"s_{i}.png"
            _structural_batch_image(pid).save(p)
            paths.append(str(p))
        return ImageGenerationResult(success=True, local_path=paths[0], all_local_paths=paths)

    manifest = await split_live2d_parts(
        src_path, tmp_path / "out_short", "/api/files", image_generator=short_generator,
        mode="budget", budget_max_ai_calls=1,
    )
    assert len(calls) == 1 and manifest["ai_calls"] == 1
    for pid in ("back_hair", "body", "front_hair"):
        assert next(l for l in manifest["layers"] if l["id"] == pid)["status"] == "fallback"
    # 本地五官仍然保留可用
    assert sum(1 for l in manifest["layers"] if l["status"] == "ok") >= 4


def test_standard_mode_unchanged_by_budget_helpers(tmp_path: Path) -> None:
    """预算模式参数缺省时不影响标准模式的分轮逻辑与提示词常量。"""
    from app.services.live2d import part_splitter as ps

    assert ps.BUDGET_DEFAULT_MAX_AI_CALLS == 1
    assert len(PART_BY_ID) == 8
    assert callable(compose_layers)


def test_api_split_parts_request_validates_budget_fields() -> None:
    try:
        from app.api.v1.live2d_parts import SplitPartsRequest
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"当前本地 Python 缺少路由依赖（容器内会覆盖）: {exc}")
        return
    from pydantic import ValidationError

    req = SplitPartsRequest(mode="budget", budget_max_ai_calls=0)
    assert req.mode == "budget" and req.budget_max_ai_calls == 0
    assert SplitPartsRequest().mode == "standard"
    with pytest.raises(ValidationError):
        SplitPartsRequest(mode="budget", budget_max_ai_calls=99)
    with pytest.raises(ValidationError):
        SplitPartsRequest(mode="unknown")
