"""Live2D 皮套拆层 / PSD 导出测试（B 线）：固定部位目录、结构层批量+五官单抠、补抠回退、失败保留旧结果、PSD 往返。"""
from __future__ import annotations

import asyncio
import json
import zipfile
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from app.services.ai.types import ImageGenerationResult
from app.services.live2d.part_splitter import (
    FEATURE_FOCUS_HINT,
    LIVE2D_PARTS,
    MANIFEST_SCHEMA,
    PART_BY_ID,
    SPLIT_ROUNDS,
    compose_layers,
    split_live2d_parts,
)
from app.services.live2d.psd_exporter import (
    LAYER_NAMES,
    build_rig_hints,
    export_psd_package,
    layer_display_name,
    write_psd,
)

SIZE = 100

#: 每个部位一块互不重叠（或低重叠）的矩形，覆盖率满足各自阈值，避免触发重复层去重
PART_BOXES: dict[str, tuple[int, int, int, int]] = {
    "back_hair": (8, 10, 34, 92),     # 26 × 82 = 2132 → 21.3%
    "body": (30, 34, 72, 96),         # 42 × 62 = 2604 → 26.0%
    "face_base": (38, 12, 66, 34),    # 28 × 22 = 616 → 6.2%
    "front_hair": (36, 4, 68, 11),    # 32 × 7 = 224 → 2.2%
    "left_eye": (40, 17, 48, 23),     # 8 × 6 = 48 → 0.48%
    "right_eye": (56, 17, 64, 23),    # 48 → 0.48%
    "mouth": (46, 27, 56, 30),        # 10 × 3 = 30 → 0.30%
    "eyebrows": (39, 13, 65, 15),     # 26 × 2 = 52 → 0.52%
}


def _prepare_source(tmp_path: Path) -> Path:
    img = Image.new("RGB", (SIZE, SIZE), (240, 240, 240))
    path = tmp_path / "source.png"
    img.save(path)
    return path


def _part_image(part_id: str, *, box: tuple[int, int, int, int] | None = None, color: tuple[int, int, int] = (180, 40, 40)) -> Image.Image:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    x0, y0, x1, y1 = box or PART_BOXES[part_id]
    for y in range(y0, y1):
        for x in range(x0, x1):
            img.putpixel((x, y), (*color, 255))
    return img


def _batch_ids_from_prompt(prompt: str) -> list[str]:
    """从批量提示词里按顺序认出这一轮要哪几个部位（测试假生成器用）。"""
    ordered = []
    for line in prompt.splitlines():
        if line.startswith("layer "):
            desc = line.split("=", 1)[1].strip().lower()
            for part in LIVE2D_PARTS:
                key = part["description"].split(":")[0].strip().lower()[:28]
                if desc.startswith(key[:24]):
                    ordered.append(part["id"])
                    break
    return ordered


def _scripted_generator(tmp_path: Path, *, overrides: dict[str, Image.Image] | None = None,
                        fail_ids: set[str] | None = None, batch_drop: int = 0,
                        fail_all: bool = False):
    """假图像生成器：批量提示词 → 该轮各部位透明图；单层提示词 → 单张图。"""
    calls: list[str] = []
    overrides = overrides or {}
    fail_ids = fail_ids or set()
    single_calls = 0
    single_offset = 0

    def _save(img: Image.Image, tag: str) -> str:
        out = tmp_path / f"{tag}-{len(calls)}.png"
        img.save(out)
        return str(out)

    async def _generate(req):
        nonlocal single_calls, single_offset
        calls.append(req.prompt)
        if fail_all:
            return ImageGenerationResult(success=False, error="模拟全挂")
        if "return EACH layer as its own separate image" in req.prompt:
            ids = _batch_ids_from_prompt(req.prompt)
            if batch_drop:
                ids = ids[:-batch_drop]
            paths = []
            for idx, part_id in enumerate(ids):
                img = overrides.get(part_id) or _part_image(part_id, color=(40 + idx * 20, 80, 120))
                paths.append(_save(img, f"batch-{part_id}"))
            return ImageGenerationResult(
                success=True, local_path=paths[0] if paths else None, all_local_paths=paths or None
            )
        # 单层：按提示词里的描述找到部位；错开几像素避免重复层去重
        desc = req.prompt.lower()
        matched = None
        for part in LIVE2D_PARTS:
            if part["description"].split(":")[0].strip().lower()[:28] in desc:
                matched = part["id"]
                break
        single_calls += 1
        if matched in fail_ids:
            return ImageGenerationResult(success=False, error="模拟单层失败")
        single_offset = (0, 2, -2)[single_calls % 3]
        img = _part_image(matched or "body", color=(30, 120, 60))
        return ImageGenerationResult(success=True, local_path=_save(img, f"single-{matched}"))

    return _generate, calls


# ---------------------------------------------------------------------------
# 部位目录 / 提示词
# ---------------------------------------------------------------------------


def test_live2d_parts_catalog_is_complete_and_ordered():
    ids = [part["id"] for part in LIVE2D_PARTS]
    assert ids == [
        "back_hair", "body", "face_base", "front_hair",
        "left_eye", "right_eye", "mouth", "eyebrows",
    ]
    zs = [part["z"] for part in LIVE2D_PARTS]
    assert len(set(zs)) == len(zs), "z 序不能重复"
    # 叠画顺序：后发 < 身体 < 脸部基底 < 五官 < 前发
    assert PART_BY_ID["back_hair"]["z"] < PART_BY_ID["body"]["z"] < PART_BY_ID["face_base"]["z"]
    assert PART_BY_ID["face_base"]["z"] < PART_BY_ID["left_eye"]["z"] < PART_BY_ID["front_hair"]["z"]
    assert [set(r) for r in SPLIT_ROUNDS] == [
        {"back_hair", "body", "face_base", "front_hair"},
        {"left_eye", "right_eye", "mouth", "eyebrows"},
    ]
    for part in LIVE2D_PARTS:
        assert part["min_coverage"] <= part["batch_min_coverage"] <= part["max_coverage"]


def test_batch_ids_parse_matches_rounds(tmp_path: Path):
    """测试辅助函数自检：批量提示词能按顺序还原出该轮部位 id。"""
    from app.services.puppet_motion.splitter import build_batch_layer_prompt

    for round_ids in SPLIT_ROUNDS:
        prompt = build_batch_layer_prompt([PART_BY_ID[i]["description"] for i in round_ids])
        assert _batch_ids_from_prompt(prompt) == list(round_ids)


# ---------------------------------------------------------------------------
# 拆层主流程
# ---------------------------------------------------------------------------


def test_split_live2d_parts_batch_structural_single_features(tmp_path: Path):
    source_path = _prepare_source(tmp_path)
    out_dir = tmp_path / "out"
    gen, calls = _scripted_generator(tmp_path)

    manifest = asyncio.run(split_live2d_parts(
        source_path=source_path,
        output_dir=out_dir,
        url_prefix="/api/v1/live2d/m1/file",
        image_generator=gen,
        native_alpha=True,
    ))

    assert manifest["schema"] == MANIFEST_SCHEMA
    assert manifest["width"] == SIZE and manifest["height"] == SIZE
    assert manifest["ok_count"] == 8
    assert len(calls) == 5, "结构层 1 次批量 + 五官层 4 次单抠，不应有批量补抠"
    assert sum("return EACH layer as its own separate image" in p for p in calls) == 1
    assert all(layer["status"] == "ok" for layer in manifest["layers"])

    for layer in manifest["layers"]:
        part_path = Path(layer["part_path"])
        assert part_path.is_file()
        assert part_path == out_dir / "parts" / f"{layer['id']}.png"
        img = Image.open(part_path)
        assert img.mode == "RGBA" and img.size == (SIZE, SIZE)
        assert layer["part_url"] == f"/api/v1/live2d/m1/file/parts/{layer['id']}.png"
        x0, y0, x1, y1 = layer["bbox"]
        assert 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1
        assert 0 <= layer["anchor"][0] <= 1 and 0 <= layer["anchor"][1] <= 1
        assert layer["coverage"] > 0

    assert (out_dir / "manifest.json").is_file()
    saved = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
    assert [l["id"] for l in saved["layers"]] == [p["id"] for p in LIVE2D_PARTS]
    assert (out_dir / "composite.png").is_file()
    comp = Image.open(out_dir / "composite.png")
    assert comp.mode == "RGBA" and comp.size == (SIZE, SIZE)
    # 合成图里应该有像素（不是全透明）
    assert float((np.asarray(comp)[..., 3] > 0).mean()) > 0.1


def test_split_live2d_low_coverage_batch_falls_back_to_single(tmp_path: Path):
    """批量里结构层只抠出一点（覆盖率不达标）→ 该层退回单层补抠，其余保留。"""
    source_path = _prepare_source(tmp_path)
    out_dir = tmp_path / "out"
    tiny_front = _part_image("front_hair", box=(36, 4, 38, 5))  # 2 px → 0.02% < 2%
    gen, calls = _scripted_generator(tmp_path, overrides={"front_hair": tiny_front})

    manifest = asyncio.run(split_live2d_parts(
        source_path=source_path,
        output_dir=out_dir,
        url_prefix="/api/v1/live2d/m2/file",
        image_generator=gen,
        native_alpha=True,
    ))
    by_id = {layer["id"]: layer for layer in manifest["layers"]}
    assert by_id["front_hair"]["status"] == "ok"
    assert "单层补抠" in by_id["front_hair"]["message"]
    assert all(layer["status"] == "ok" for layer in manifest["layers"])
    assert len(calls) == 6, "1 次结构批量 + 1 次前发单层补抠 + 4 次五官单抠"
    assert sum("return EACH layer as its own separate image" in p for p in calls) == 1


def test_split_live2d_batch_count_mismatch_falls_back_to_singles(tmp_path: Path):
    """批量返回张数对不上（少 1 张）→ 该轮整批弃用，退回逐层单抠。"""
    source_path = _prepare_source(tmp_path)
    out_dir = tmp_path / "out"
    gen, calls = _scripted_generator(tmp_path, batch_drop=1)

    manifest = asyncio.run(split_live2d_parts(
        source_path=source_path,
        output_dir=out_dir,
        url_prefix="/api/v1/live2d/m3/file",
        image_generator=gen,
        native_alpha=True,
    ))
    # 结构轮批量少 1 张 → 结构层 4 个走单层；五官轮本就逐层单抠 → 共 8 次单层
    assert manifest["ok_count"] == 8
    assert len(calls) == 9, "1 次结构批量 + 8 次单层"
    assert sum("return EACH layer as its own separate image" in p for p in calls) == 1


def test_split_live2d_batch_error_falls_back_to_singles(tmp_path: Path):
    """批量调用直接报错 → 整批弃用，退回单层，最终仍能拆出来。"""
    source_path = _prepare_source(tmp_path)
    out_dir = tmp_path / "out"

    async def _gen(req):
        return ImageGenerationResult(success=False, error="503 UNAVAILABLE")

    import app.services.puppet_motion.splitter as puppet_mod

    old_delay = puppet_mod.RETRY_DELAY
    puppet_mod.RETRY_DELAY = 0
    try:
        manifest = asyncio.run(split_live2d_parts(
            source_path=source_path,
            output_dir=out_dir,
            url_prefix="/api/v1/live2d/m4/file",
            image_generator=_gen,
            native_alpha=True,
        ))
    finally:
        puppet_mod.RETRY_DELAY = old_delay
    assert manifest["ok_count"] == 0
    assert all(layer["status"] == "fallback" for layer in manifest["layers"])
    assert not (out_dir / "manifest.json").exists(), "全失败不应发布新 manifest"


def test_split_live2d_all_fail_keeps_previous_result(tmp_path: Path):
    source_path = _prepare_source(tmp_path)
    out_dir = tmp_path / "out"
    gen, _ = _scripted_generator(tmp_path)
    manifest1 = asyncio.run(split_live2d_parts(
        source_path=source_path,
        output_dir=out_dir,
        url_prefix="/api/v1/live2d/m5/file",
        image_generator=gen,
        native_alpha=True,
    ))
    old_manifest = (out_dir / "manifest.json").read_text(encoding="utf-8")
    old_part = Path(manifest1["layers"][0]["part_path"])
    assert old_part.is_file()

    gen_fail, _ = _scripted_generator(tmp_path, fail_all=True)
    manifest2 = asyncio.run(split_live2d_parts(
        source_path=source_path,
        output_dir=out_dir,
        url_prefix="/api/v1/live2d/m5/file",
        image_generator=gen_fail,
        native_alpha=True,
    ))
    assert manifest2["ok_count"] == 0
    assert old_part.is_file(), "新拆全失败时旧零件应保留"
    assert (out_dir / "manifest.json").read_text(encoding="utf-8") == old_manifest


def test_compose_layers_follows_z_order(tmp_path: Path):
    size = (20, 20)
    bottom = Image.new("RGBA", size, (0, 0, 0, 0))
    top = Image.new("RGBA", size, (0, 0, 0, 0))
    for y in range(20):
        for x in range(20):
            bottom.putpixel((x, y), (255, 0, 0, 255))
            top.putpixel((x, y), (0, 0, 255, 255))
    p1, p2 = tmp_path / "a.png", tmp_path / "b.png"
    bottom.save(p1)
    top.save(p2)
    layers = [
        {"id": "top", "z": 50, "status": "ok", "part_path": str(p2)},
        {"id": "bottom", "z": 10, "status": "ok", "part_path": str(p1)},
        {"id": "skipped", "z": 99, "status": "fallback", "part_path": ""},
    ]
    comp = compose_layers(size, layers)
    assert comp.getpixel((5, 5)) == (0, 0, 255, 255), "z 大的盖在上面"


# ---------------------------------------------------------------------------
# 路线 1：PSD + rig_hints 导出
# ---------------------------------------------------------------------------


def _ok_manifest(tmp_path: Path) -> dict:
    layers = []
    for part in LIVE2D_PARTS:
        path = tmp_path / "parts" / f"{part['id']}.png"
        path.parent.mkdir(parents=True, exist_ok=True)
        _part_image(part["id"]).save(path)
        layers.append({
            "id": part["id"], "kind": part["kind"], "group": part["group"],
            "label": part["label"], "z": part["z"], "status": "ok", "coverage": 0.1,
            "part_path": str(path), "part_url": f"/u/{part['id']}.png",
            "mask_path": "", "mask_url": "",
            "anchor": [0.5, 0.1], "bbox": [0.1, 0.1, 0.9, 0.9],
        })
    # 故意乱序，验证导出按 z 排序
    layers = list(reversed(layers))
    return {"width": SIZE, "height": SIZE, "layers": layers}


def test_build_rig_hints_lists_layers_and_parameters(tmp_path: Path):
    hints = build_rig_hints(_ok_manifest(tmp_path))
    assert hints["schema"] == "ylcraft/live2d-rig-hints/v1"
    assert hints["canvas"] == {"width": SIZE, "height": SIZE}
    ids = [layer["id"] for layer in hints["layers"]]
    assert ids == ["back_hair", "body", "face_base", "left_eye", "right_eye", "mouth", "eyebrows", "front_hair"]
    param_ids = {p["id"] for p in hints["parameters"]}
    for expected in ("ParamAngleX", "ParamAngleY", "ParamAngleZ", "ParamEyeLOpen", "ParamEyeROpen", "ParamMouthOpenY", "ParamBreath"):
        assert expected in param_ids
    eye = next(l for l in hints["layers"] if l["id"] == "left_eye")
    assert "ParamEyeLOpen" in eye["parameters"]
    assert eye["psd_layer_name"] == LAYER_NAMES["left_eye"]


def test_export_psd_package_roundtrip(tmp_path: Path):
    from psd_tools import PSDImage

    manifest = _ok_manifest(tmp_path)
    out_dir = tmp_path / "export"
    composite = tmp_path / "composite.png"
    Image.new("RGBA", (SIZE, SIZE), (10, 20, 30, 255)).save(composite)

    result = export_psd_package(manifest, out_dir, "测试 角色 v1", composite_path=composite)
    assert [name for name in result["layers"]] == [
        "back_hair", "body", "face_base", "left_eye", "right_eye", "mouth", "eyebrows", "front_hair",
    ]
    assert result["layer_names"] == [layer_display_name(PART_BY_ID[i]) for i in result["layers"]]
    psd_path = Path(result["psd_path"])
    assert psd_path.is_file() and psd_path.suffix == ".psd"
    assert Path(result["hints_path"]).is_file()
    assert Path(result["zip_path"]).is_file()

    # 读回 PSD：画布尺寸、图层数量、顺序、Unicode 名、透明通道都在
    psd = PSDImage.open(str(psd_path))
    assert psd.size == (SIZE, SIZE)
    assert psd.pil_mode == "RGBA"
    layers = list(psd)
    assert [layer.name for layer in layers] == result["layer_names"]
    assert [layer.name for layer in layers][0].startswith("back_hair")
    assert [layer.name for layer in layers][-1].startswith("front_hair")
    for layer in layers:
        img = layer.topil()
        assert img.mode == "RGBA" and img.size == (SIZE, SIZE)
        # 透明底保留（不是被压成不透明背景）
        assert img.getpixel((0, 0))[3] == 0
    # 图层内容对应部位：前发图层在它自己的矩形里有不透明像素
    front = layers[-1].topil()
    assert front.getpixel((40, 6))[3] == 255
    assert front.getpixel((90, 90))[3] == 0

    # ZIP 内容齐全
    with zipfile.ZipFile(result["zip_path"]) as zf:
        names = set(zf.namelist())
        assert psd_path.name in names
        assert "rig_hints.json" in names
        assert "README.txt" in names
        assert "composite.png" in names
        for part in LIVE2D_PARTS:
            assert f"parts/{part['id']}.png" in names
        hints = json.loads(zf.read("rig_hints.json").decode("utf-8"))
        assert len(hints["layers"]) == 8


def test_write_psd_rejects_empty_layers(tmp_path: Path):
    manifest = {"width": SIZE, "height": SIZE, "layers": [{"id": "body", "status": "fallback"}]}
    try:
        write_psd(manifest, tmp_path / "empty.psd")
    except ValueError as exc:
        assert "没有可写入" in str(exc)
    else:  # pragma: no cover
        raise AssertionError("空层应报错")


# ---------------------------------------------------------------------------
# 阶段 1-A：五官拆不全时聚焦补抠
# ---------------------------------------------------------------------------


def test_feature_focus_retry_recovers_low_coverage(tmp_path: Path):
    """五官首次拆不全（非瞬态失败）→ 换聚焦提示词重抠，第二次成功后采纳。"""
    import app.services.puppet_motion.splitter as puppet_mod

    old_delay = puppet_mod.RETRY_DELAY
    puppet_mod.RETRY_DELAY = 0
    try:
        source_path = _prepare_source(tmp_path)
        out_dir = tmp_path / "out"
        gen, calls = _scripted_generator(tmp_path)
        eyebrow_attempts = {"n": 0}

        # 眉毛首次返回「拆不全」（非瞬态，不触发 _call_images 内部重试），
        # 聚焦重试（prompt 带 FEATURE_FOCUS_HINT）时走正常假生成器成功。
        async def _gen(req):
            if "the eyebrows only" in req.prompt.lower():
                eyebrow_attempts["n"] += 1
                if "Focus on ONLY" not in req.prompt:
                    return ImageGenerationResult(success=False, error="模拟五官拆不全")
            return await gen(req)

        manifest = asyncio.run(split_live2d_parts(
            source_path=source_path,
            output_dir=out_dir,
            url_prefix="/api/v1/live2d/f1/file",
            image_generator=_gen,
            native_alpha=True,
        ))
    finally:
        puppet_mod.RETRY_DELAY = old_delay

    by_id = {l["id"]: l for l in manifest["layers"]}
    assert by_id["eyebrows"]["status"] == "ok"
    assert "聚焦补抠" in by_id["eyebrows"]["message"]
    assert eyebrow_attempts["n"] >= 2, "眉毛应至少调用两次（首次 + 聚焦重试）"
    assert any("Focus on ONLY" in p for p in calls)
    assert manifest["ok_count"] == 8


def test_feature_focus_hint_has_complete_outline_constraint():
    assert "COMPLETE outline" in FEATURE_FOCUS_HINT
    assert "other eye" in FEATURE_FOCUS_HINT


# ---------------------------------------------------------------------------
# 阶段 1-B：眼睛精拆（果冻眼）
# ---------------------------------------------------------------------------


def _synthetic_eye_image(has_iris: bool = True) -> tuple[Image.Image, list[float]]:
    """合成一张 100x100 全画布透明眼图：中央白色眼白 + 可选深色圆形虹膜。"""
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    arr = np.zeros((SIZE, SIZE, 4), dtype=np.uint8)
    yy, xx = np.mgrid[0:SIZE, 0:SIZE]
    eye = ((xx - 50) / 30) ** 2 + ((yy - 50) / 18) ** 2 <= 1
    arr[eye] = (225, 225, 225, 255)
    iris = ((xx - 50) ** 2 + (yy - 50) ** 2) <= 14 ** 2
    if has_iris:
        arr[iris] = (55, 55, 55, 255)
        arr[((xx - 50) ** 2 + (yy - 50) ** 2) <= 4 ** 2] = (15, 15, 15, 255)
    return Image.fromarray(arr, "RGBA"), [0.2, 0.32, 0.8, 0.68]


def test_derive_eye_sublayers_white_and_iris_recompose_original():
    from app.services.live2d.eye_detail import derive_eye_sublayers

    eye, bbox = _synthetic_eye_image(has_iris=True)
    result = derive_eye_sublayers(eye, bbox)
    assert result is not None
    assert set(result["layers"]) == {"white", "iris"}
    assert 0 < result["confidence"] <= 1.0
    # 眼白层虹膜中心已填成浅色（不是深灰），虹膜层对应位置仍是深色
    white = result["layers"]["white"]["image"]
    iris = result["layers"]["iris"]["image"]
    assert white.getpixel((50, 50))[0] > 170
    assert iris.getpixel((50, 50))[0] < 100
    # 两层叠起来等价原整眼
    recomposed = Image.alpha_composite(white, iris)
    assert np.abs(np.asarray(eye).astype(int) - np.asarray(recomposed).astype(int)).mean() < 1.0


def _synthetic_eye_with_detail() -> tuple[Image.Image, list[float]]:
    """合成一张带「高光点 + 上睫毛描边」的眼睛：验证高光/睫毛子层能被单独拆出。"""
    arr = np.zeros((SIZE, SIZE, 4), dtype=np.uint8)
    yy, xx = np.mgrid[0:SIZE, 0:SIZE]
    ellipse = ((xx - 50) / 30) ** 2 + ((yy - 50) / 18) ** 2
    eye = ellipse <= 1
    arr[eye] = (225, 225, 225, 255)
    iris = ((xx - 50) ** 2 + (yy - 50) ** 2) <= 14 ** 2
    arr[iris] = (55, 55, 55, 255)
    arr[((xx - 50) ** 2 + (yy - 50) ** 2) <= 4 ** 2] = (15, 15, 15, 255)
    # 高光点：虹膜内左上方一小块亮斑
    arr[((xx - 44) ** 2 + (yy - 44) ** 2) <= 3.5 ** 2] = (250, 250, 250, 255)
    # 上睫毛：眼睛上缘一圈深色描边
    lash = eye & (ellipse >= 0.8) & (yy < 50)
    arr[lash] = (25, 25, 25, 255)
    return Image.fromarray(arr, "RGBA"), [0.2, 0.32, 0.8, 0.68]


def test_derive_eye_sublayers_extracts_highlight_and_lash():
    from app.services.live2d.eye_detail import derive_eye_sublayers

    eye, bbox = _synthetic_eye_with_detail()
    result = derive_eye_sublayers(eye, bbox)
    assert result is not None
    assert set(result["layers"]) == {"white", "iris", "highlight", "lash", "closed"}

    white = np.asarray(result["layers"]["white"]["image"])
    iris = np.asarray(result["layers"]["iris"]["image"])
    highlight = np.asarray(result["layers"]["highlight"]["image"])
    lash = np.asarray(result["layers"]["lash"]["image"])
    closed = np.asarray(result["layers"]["closed"]["image"])

    # 高光点被单独拆出；虹膜层对应位置已用底色补平（不再是亮斑）
    assert highlight[44, 44, 3] == 255 and highlight[44, 44, 0] > 200
    assert iris[44, 44, 0] < 120
    # 睫毛描边被单独拆出；眼白层该处不再重复画（避免闭眼时双重描边）
    assert lash[33, 50, 3] == 255 and lash[33, 50, 0] < 60
    assert white[33, 50, 3] == 0
    # 闭眼弧随睫毛一起生成：有像素、颜色接近睫毛（深色），且不参与睁眼叠画
    closed_px = closed[closed[..., 3] > 0]
    assert closed_px.shape[0] >= 8
    assert float(closed_px[:, :3].mean()) < 90
    # 四层按 眼白→虹膜→高光→睫毛 叠起来等价原整眼（闭眼弧只在闭眼时显示）
    recomposed = Image.alpha_composite(
        Image.alpha_composite(
            Image.alpha_composite(
                result["layers"]["white"]["image"], result["layers"]["iris"]["image"]
            ),
            result["layers"]["highlight"]["image"],
        ),
        result["layers"]["lash"]["image"],
    )
    assert np.abs(np.asarray(eye).astype(int) - np.asarray(recomposed).astype(int)).mean() < 1.0


def test_derive_eye_sublayers_degrades_when_no_clear_iris():
    from app.services.live2d.eye_detail import derive_eye_sublayers

    eye, bbox = _synthetic_eye_image(has_iris=False)
    assert derive_eye_sublayers(eye, bbox) is None


def test_split_live2d_parts_creates_eye_sublayers_and_psd_expands(tmp_path: Path):
    """拆层自动派生眼睛子层，且 PSD 导出把子层写进图层与 rig_hints（不重复叠加整眼）。"""
    from psd_tools import PSDImage

    source_path = _prepare_source(tmp_path)
    out_dir = tmp_path / "out"
    eye_img, _ = _synthetic_eye_image(has_iris=True)
    gen, _ = _scripted_generator(tmp_path)

    # 左右眼单抠直接返回合成眼图（构造带清晰虹膜的真实输入），其余走默认生成器
    async def _gen(req):
        if "the single eye on the left" in req.prompt.lower() or "the single eye on the right" in req.prompt.lower():
            out = tmp_path / f"synth-eye-{len(req.prompt)}.png"
            eye_img.save(out)
            return ImageGenerationResult(success=True, local_path=str(out))
        return await gen(req)

    manifest = asyncio.run(split_live2d_parts(
        source_path=source_path,
        output_dir=out_dir,
        url_prefix="/api/v1/live2d/e1/file",
        image_generator=_gen,
        native_alpha=True,
    ))
    by_id = {l["id"]: l for l in manifest["layers"]}
    assert manifest["eye_detail_layers"] == 4, "左右眼各派生眼白+虹膜 2 层"
    for eye_id in ("left_eye", "right_eye"):
        subs = by_id[eye_id].get("sublayers") or []
        assert {s["role"] for s in subs} == {"white", "iris"}
        eye_box = by_id[eye_id]["bbox"]
        for s in subs:
            assert Path(s["part_path"]).is_file()
            # 子层 bbox 必须是整画布坐标（落在整眼 bbox 内），前端才能正确算缩放中心
            bx0, by0, bx1, by1 = s["bbox"]
            assert eye_box[0] - 2e-3 <= bx0 < bx1 <= eye_box[2] + 2e-3
            assert eye_box[1] - 2e-3 <= by0 < by1 <= eye_box[3] + 2e-3

    # PSD 导出：8 大部位 - 2 整眼 + 4 子层 = 10 层
    psd_result = export_psd_package(manifest, tmp_path / "export", "果冻眼 测试")
    assert len(psd_result["layers"]) == 10
    assert any("left_eye__white" in name for name in psd_result["layer_names"])
    assert any("right_eye__iris" in name for name in psd_result["layer_names"])
    psd = PSDImage.open(psd_result["psd_path"])
    assert len(list(psd)) == 10
    hints = json.loads(Path(psd_result["hints_path"]).read_text(encoding="utf-8"))
    assert len(hints["layers"]) == 10
    iris_hint = next(l for l in hints["layers"] if l["id"] == "left_eye__iris")
    assert "ParamEyeBallX" in iris_hint["parameters"]


@pytest.mark.asyncio
async def test_model_file_route_sets_no_cache_headers(tmp_path, monkeypatch) -> None:
    """重拆覆盖同名 PNG 后，浏览器必须先回源校验，不能拿旧缓存零件混画。"""
    from app.api.v1 import live2d_parts as lp_mod

    parts_dir = tmp_path / "m1" / "parts"
    parts_dir.mkdir(parents=True)
    png_path = parts_dir / "face_base.png"
    png_path.write_bytes(b"\x89PNG\r\n\x1a\nfake")
    monkeypatch.setattr(lp_mod, "UPLOAD_ROOT", tmp_path)

    resp = await lp_mod.get_model_file("m1", "parts/face_base.png")
    assert resp.headers.get("cache-control") == "no-cache"


def test_budget_mode_back_hair_fullbody_coverage_accepted_and_tiny_rejected(tmp_path: Path):
    """全身立绘后发 1.92% 应放行，极小碎块（0.5%）仍应拒收且不重试（硬预算 1 次 AI）。"""
    source_path = _prepare_source(tmp_path)
    # 16 × 12 = 192 px → 1.92%（旧门槛 2.0% 会误拒，新门槛 1.0% 应放行）
    ok_back = _part_image("back_hair", box=(40, 8, 56, 20))
    gen_ok, calls_ok = _scripted_generator(tmp_path, overrides={"back_hair": ok_back})
    manifest_ok = asyncio.run(split_live2d_parts(
        source_path=source_path,
        output_dir=tmp_path / "out_ok",
        url_prefix="/api/v1/live2d/b1/file",
        image_generator=gen_ok,
        native_alpha=True,
        mode="budget",
        budget_max_ai_calls=1,
    ))
    by_id_ok = {layer["id"]: layer for layer in manifest_ok["layers"]}
    assert by_id_ok["back_hair"]["status"] == "ok"
    assert abs(by_id_ok["back_hair"]["coverage"] - 0.0192) < 1e-4
    assert manifest_ok["ai_calls"] == 1
    assert len(calls_ok) == 1

    # 10 × 5 = 50 px → 0.50% < 1.0%，仍应拒收为 fallback 且不触发重试
    tiny_back = _part_image("back_hair", box=(40, 8, 50, 13))
    gen_tiny, calls_tiny = _scripted_generator(tmp_path, overrides={"back_hair": tiny_back})
    manifest_tiny = asyncio.run(split_live2d_parts(
        source_path=source_path,
        output_dir=tmp_path / "out_tiny",
        url_prefix="/api/v1/live2d/b2/file",
        image_generator=gen_tiny,
        native_alpha=True,
        mode="budget",
        budget_max_ai_calls=1,
    ))
    by_id_tiny = {layer["id"]: layer for layer in manifest_tiny["layers"]}
    assert by_id_tiny["back_hair"]["status"] == "fallback"
    assert "1.00%" in by_id_tiny["back_hair"]["message"]
    assert manifest_tiny["ai_calls"] == 1
    assert len(calls_tiny) == 1
