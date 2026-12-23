"""木偶动图（A 线）核心逻辑测试：视觉分析动态部位、分层拆件 + 补底、对位校准（旋转/锚点）、动效归一、帧合成。"""
from __future__ import annotations

import asyncio
import json
from pathlib import Path

import numpy as np
from PIL import Image

from app.db.models.puppet import PuppetProject
from app.api.v1.puppet_motion import project_to_response
from app.services.ai.types import ImageGenerationResult, LLMGenerationResult
from app.services.puppet_motion import (
    FALLBACK_PARTS,
    MAX_PARTS,
    analyze_image,
    BASE_PROMPT_MARKER,
    build_base_prompt,
    build_batch_layer_prompt,
    build_layer_prompt,
    choose_connector,
    compose_frames,
    compute_anchor,
    default_calibration,
    default_motion,
    derive_alpha,
    normalize_calibration,
    normalize_motion,
    parse_analysis,
    pick_key_color,
    split_project_layers,
)


def _solid(width: int, height: int, color: tuple[int, int, int] = (20, 20, 20)) -> Image.Image:
    return Image.new("RGB", (width, height), color)


def _green_screen_blob() -> Image.Image:
    """40×40 绿幕底，中间 20×10 红块 → 覆盖率应约 12.5%。"""
    img = Image.new("RGB", (40, 40), (0, 255, 0))
    for y in range(15, 25):
        for x in range(10, 30):
            img.putpixel((x, y), (200, 30, 30))
    return img


def _isolate_blob(offset_x: int = 0) -> Image.Image:
    """40×40 绿幕底 + 24×24 中央前景（覆盖率 36%），供拆件主流程测试用。

    offset_x 用来让不同层的蒙版略有错位，避免触发「重复层」去重。
    """
    img = Image.new("RGB", (40, 40), (0, 255, 0))
    for y in range(8, 32):
        for x in range(8 + offset_x, 32 + offset_x):
            img.putpixel((x, y), (200, 30, 30))
    return img


def _default_parts() -> list[dict]:
    return [
        {"id": "bangs", "kind": "hair", "label": "刘海", "description": "straight dark bangs covering the forehead"},
        {"id": "tassels", "kind": "accessory", "label": "流苏", "description": "white gold tassels hanging from both hairpins"},
        {"id": "sleeves", "kind": "cloth", "label": "袖口", "description": "white pleated sleeves"},
    ]


def _analysis_json(*, suitable: bool = True, parts: list[dict] | None = None, reason: str = "") -> str:
    return json.dumps(
        {
            "suitable": suitable,
            "reason": reason or ("" if suitable else "侧脸且有遮挡"),
            "parts": _default_parts() if parts is None else parts,
        },
        ensure_ascii=False,
    )


def test_choose_connector_prefers_keyword_then_fallback_flag():
    conns = [
        {"id": "1", "name": "siliconflow-Qwen-Image", "default_model": "Qwen-Image", "support_reference_image": False},
        {"id": "2", "name": "Banana-3", "default_model": "gemini-nano-banana-3", "support_reference_image": True},
        {"id": "3", "name": "edit-x", "default_model": "edit", "support_reference_image": True},
    ]
    assert choose_connector(conns, None, prefer_keywords=("banana",), fallback_flag="support_reference_image")["name"] == "Banana-3"
    # 没有关键字命中时走 fallback_flag
    assert choose_connector(conns, None, prefer_keywords=("zzz",), fallback_flag="support_reference_image")["name"] == "Banana-3"
    # 显式指定优先（按 name 或 id）
    assert choose_connector(conns, "edit-x", prefer_keywords=("banana",))["name"] == "edit-x"
    assert choose_connector(conns, "3", prefer_keywords=("banana",))["name"] == "edit-x"


def test_choose_connector_errors():
    conns = [{"id": "1", "name": "a", "default_model": "m", "support_reference_image": False}]
    try:
        choose_connector(conns, "不存在", prefer_keywords=())
    except RuntimeError as exc:
        assert "指定的连接器" in str(exc)
    else:  # pragma: no cover
        raise AssertionError("指定不存在的连接器应报错")

    try:
        choose_connector([], None, prefer_keywords=())
    except RuntimeError as exc:
        assert "没有可用" in str(exc)
    else:  # pragma: no cover
        raise AssertionError("空列表应报错")


# ---------------------------------------------------------------------------
# 视觉分析（动态部位）
# ---------------------------------------------------------------------------


def test_parse_analysis_accepts_dynamic_parts_and_code_fence():
    content = "```json\n" + _analysis_json(parts=[
        {"id": "bangs", "kind": "hair", "label": "刘海", "description": "straight dark bangs covering the forehead"},
        {"id": "cat_ears", "kind": "ear", "label": "猫耳", "description": "black fluffy cat ears on top of the head"},
    ]) + "\n```"
    out = parse_analysis(content)
    assert out["ok"] is True and out["suitable"] is True
    assert [p["id"] for p in out["parts"]] == ["bangs", "cat_ears"]
    assert out["parts"][1]["kind"] == "ear" and out["parts"][1]["label"] == "猫耳"


def test_parse_analysis_sanitizes_dynamic_parts():
    raw_parts: list = [
        {"id": "Side Locks!", "kind": "hair", "description": "dark side locks framing the cheeks"},
        {"id": "side_locks", "kind": "weird", "description": "another part with duplicate id"},
        {"id": "", "kind": "hair", "description": "part without an id"},
        {"id": "empty", "kind": "hair", "description": "   "},
        "not a dict",
    ] + [{"id": f"extra_{i}", "kind": "hair", "description": f"extra part {i}"} for i in range(10)]
    out = parse_analysis(json.dumps({"suitable": True, "parts": raw_parts}))
    ids = [p["id"] for p in out["parts"]]
    assert len(ids) == MAX_PARTS, "超出上限的层要截断"
    assert ids[0] == "side_locks" and ids[1] == "side_locks_2", "id 要 slug 化并去重"
    assert out["parts"][1]["kind"] == "other", "未知 kind 归到 other"
    assert "empty" not in ids and "not_a_dict" not in ids
    assert ids[2] == "part_3" and out["parts"][2]["label"] == "头发 / 发丝", "缺 id/label 要回落"


def test_parse_analysis_accepts_empty_parts():
    out = parse_analysis('{"suitable": true, "reason": "", "parts": []}')
    assert out["ok"] is True and out["parts"] == []


def test_parse_analysis_legacy_layers_still_supported():
    legacy = json.dumps({
        "suitable": True,
        "layers": {
            "hair_front": {"present": True, "description": "purple twin-tail bangs"},
            "accessory": {"present": False, "description": ""},
            "cloth": {"present": True, "description": "white sleeves"},
        },
    })
    out = parse_analysis(legacy)
    assert out["ok"] is True
    assert [p["id"] for p in out["parts"]] == ["hair_front", "cloth"]
    assert "purple twin-tail bangs" in out["parts"][0]["description"]
    assert out["parts"][0]["kind"] == "hair"


def test_parse_analysis_rejects_garbage():
    for bad in ("", "not json", "{broken", "[]", None):
        out = parse_analysis(bad)  # type: ignore[arg-type]
        assert out["ok"] is False and out["parts"] == []


def test_analyze_image_sends_data_uri_and_parses(tmp_path: Path):
    source_path = tmp_path / "source.png"
    _solid(40, 40, (200, 180, 220)).save(source_path)
    seen: list[tuple] = []

    async def _chat(messages, backend_name):
        seen.append((messages, backend_name))
        return LLMGenerationResult(success=True, content=_analysis_json())

    out = asyncio.run(analyze_image(source_path, chat_generator=_chat))
    assert out["ok"] is True and [p["id"] for p in out["parts"]] == ["bangs", "tassels", "sleeves"]
    messages, backend = seen[0]
    assert backend == "injected"
    user_content = messages[1].content
    assert isinstance(user_content, list) and user_content[1]["type"] == "image_url"
    assert user_content[1]["image_url"]["url"].startswith("data:image/jpeg;base64,")


def test_analyze_image_never_raises(tmp_path: Path):
    source_path = tmp_path / "source.png"
    _solid(20, 20).save(source_path)

    async def _boom(messages, backend_name):
        raise RuntimeError("视觉接口挂了")

    out = asyncio.run(analyze_image(source_path, chat_generator=_boom))
    assert out["ok"] is False and out["suitable"] is True and out["parts"] == []
    assert "视觉接口挂了" in out["reason"]


# ---------------------------------------------------------------------------
# 提示词 / 抠像 / 锚点
# ---------------------------------------------------------------------------


def test_build_layer_prompt_requires_full_shape_isolation_and_position():
    prompt = build_layer_prompt("the entire front hairpiece — bangs", "#00FF00")
    assert "Extract ONLY the entire front hairpiece — bangs." in prompt
    assert "flat plain solid #00FF00 background" in prompt
    assert "full solid shape" in prompt and "do not hollow out" in prompt
    assert "EXACT same position, scale and framing" in prompt
    assert "Do not redraw" in prompt
    assert "same aspect ratio" in prompt


def test_build_base_prompt_minimal_inpaint_and_lists_parts():
    prompt = build_base_prompt([
        "the entire front hairpiece — bangs (NOT the back hair)",
        "white pleated sleeves",
    ])
    assert "minimal local edit only" in prompt
    assert BASE_PROMPT_MARKER in prompt
    # 括号里的否定约束不带进「擦除」描述
    assert "(1) the entire front hairpiece — bangs" in prompt
    assert "NOT the back hair" not in prompt
    assert "(2) white pleated sleeves" in prompt
    assert "Keep the character and every other pixel" in prompt
    assert "no beauty filter" in prompt


def test_pick_key_color_avoids_colour_present_in_source():
    green_source = Image.new("RGB", (32, 32), (0, 255, 0))
    hex_color, _ = pick_key_color(green_source)
    assert hex_color != "#00FF00"


def test_pick_key_color_ok_on_plain_source():
    hex_color, rgb = pick_key_color(_solid(32, 32, (255, 255, 255)))
    assert hex_color.startswith("#") and len(rgb) == 3


def test_compute_anchor_finds_top_attachment_point():
    alpha = np.zeros((100, 80), dtype=np.float32)
    alpha[30:90, 20:60] = 1.0
    anchor = compute_anchor(alpha)
    assert abs(anchor[0] - 0.5) < 0.05
    assert abs(anchor[1] - 30 / 99) < 0.02
    assert compute_anchor(np.zeros((10, 10), dtype=np.float32)) == [0.5, 0.5]


def test_derive_alpha_keys_green_screen_to_soft_mask():
    rgba, mask, coverage = derive_alpha(_green_screen_blob(), (0, 255, 0), (40, 40))
    assert rgba.mode == "RGBA" and mask.mode == "L"
    assert abs(coverage - 0.125) < 0.03
    assert rgba.getpixel((20, 20))[3] == 255
    assert rgba.getpixel((2, 2))[3] == 0


def test_derive_alpha_prefers_native_transparency_when_present():
    img = Image.new("RGBA", (20, 20), (0, 0, 0, 0))
    for y in range(5, 15):
        for x in range(5, 15):
            img.putpixel((x, y), (120, 80, 200, 255))
    rgba, _mask, coverage = derive_alpha(img, (0, 255, 0), (20, 20))
    assert abs(coverage - 0.25) < 0.02
    assert rgba.getpixel((10, 10))[3] == 255
    assert rgba.getpixel((0, 0))[3] == 0


def test_derive_alpha_chroma_key_removes_green_fringe():
    img = Image.new("RGB", (20, 20), (0, 255, 0))
    for y in range(6, 14):
        for x in range(6, 14):
            img.putpixel((x, y), (20, 20, 22))
    # 半透明发丝边缘：50% 深色头发 + 50% 绿幕（旧距离法会判成不透明并留绿边）
    img.putpixel((5, 10), (10, 137, 10))
    rgba, _mask, coverage = derive_alpha(img, (0, 255, 0), (20, 20))
    edge = rgba.getpixel((5, 10))
    assert 90 < edge[3] < 190, f"50% 混合像素应得到半透明 alpha，实际 {edge[3]}"
    r, g, b = edge[:3]
    assert g <= max(r, b) + 20, f"边缘应去掉绿色溢色，实际 RGB=({r},{g},{b})"
    assert rgba.getpixel((10, 10))[3] == 255
    assert rgba.getpixel((0, 0))[3] == 0
    assert abs(coverage - 64 / 400) < 0.02


def test_derive_alpha_resizes_result_to_source_size():
    big = Image.new("RGB", (80, 80), (0, 255, 0))
    for y in range(30, 50):
        for x in range(30, 50):
            big.putpixel((x, y), (250, 250, 250))
    rgba, _mask, _coverage = derive_alpha(big, (0, 255, 0), (40, 40))
    assert rgba.size == (40, 40)


def test_derive_alpha_ignores_jpeg_noise_near_key_color():
    # 实测 Banana 返回的 JPEG 绿幕不是纯 #00FF00，而是 (8,249,2) 这类轻微偏移；
    # 不能在全图背景留一层半透明噪声。
    img = Image.new("RGB", (40, 40), (8, 249, 2))
    for y in range(12, 28):
        for x in range(12, 28):
            img.putpixel((x, y), (20, 20, 22))
    rgba, _mask, coverage = derive_alpha(img, (0, 255, 0), (40, 40))
    assert rgba.getpixel((2, 2))[3] == 0
    assert rgba.getpixel((20, 20))[3] == 255
    assert abs(coverage - 256 / 1600) < 0.02


def test_derive_alpha_despills_opaque_green_tint():
    # 模型把深色发丝画成带绿偏色 (30,52,28)：色度差很小但叠画时会整片发绿，
    # 必须把绿通道压回到其余通道均值附近；同时接近不透明，不应被抠成透明。
    img = Image.new("RGB", (20, 20), (0, 255, 0))
    for y in range(6, 14):
        for x in range(6, 14):
            img.putpixel((x, y), (30, 52, 28))
    rgba, _mask, _coverage = derive_alpha(img, (0, 255, 0), (20, 20))
    r, g, b, alpha = rgba.getpixel((10, 10))
    assert alpha >= 240
    assert g <= (r + b) / 2 + 2, f"深色发丝的绿偏色应被去掉，实际 RGB=({r},{g},{b})"


# ---------------------------------------------------------------------------
# 分层拆件主流程（动态部位）
# ---------------------------------------------------------------------------


def _fake_chat(content: str | None, *, raises: bool = False, ok: bool = True):
    calls: list = []

    async def _chat(messages, backend_name):
        calls.append((messages, backend_name))
        if raises:
            raise RuntimeError("视觉接口挂了")
        return LLMGenerationResult(success=ok, content=content or "")

    return _chat, calls


def _scripted_generator(
    save_dir: Path,
    *,
    isolate_img_factory=None,
    base_img: Image.Image | None = None,
    fail_layer_marker: str = "",
    fail_base: bool = False,
):
    """按提示词分流：单层透明零件提示词 → 绿幕隔离图；底图补全提示词 → 干净底图。"""
    calls: list[str] = []

    async def _generate(req):
        calls.append(req.prompt)
        if BASE_PROMPT_MARKER in req.prompt:
            if fail_base:
                return ImageGenerationResult(success=False, error="模拟底图失败")
            img = base_img or Image.new("RGB", (40, 40), (10, 20, 30))
        else:
            if fail_layer_marker and fail_layer_marker in req.prompt:
                return ImageGenerationResult(success=False, error="模拟隔离失败")
            if isolate_img_factory:
                img = isolate_img_factory()
            else:
                # 每层错开几像素，模拟不同部位（全同的话会被重复层去重）；
                # 正负交错让锚点仍落在中间（测试里断言 x≈0.5）
                layer_index = sum(1 for p in calls if BASE_PROMPT_MARKER not in p) - 1
                img = _isolate_blob(offset_x=(0, 3, -3)[layer_index % 3])
        out = save_dir / f"ai-{len(calls)}.png"
        img.save(out)
        return ImageGenerationResult(success=True, local_path=str(out))

    return _generate, calls


def _prepare_source(tmp_path: Path) -> Path:
    source_path = tmp_path / "source.png"
    _solid(160, 160, (240, 240, 240)).save(source_path)
    return source_path


def test_split_dynamic_parts_and_base_plate(tmp_path: Path):
    source_path = _prepare_source(tmp_path)
    chat, chat_calls = _fake_chat(_analysis_json())
    gen, gen_calls = _scripted_generator(tmp_path)

    out_dir = tmp_path / "out"
    layers, analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=out_dir,
        url_prefix="/api/v1/puppet-motion/p1/file",
        image_generator=gen,
        chat_generator=chat,
    ))

    assert [layer["id"] for layer in layers] == ["bangs", "tassels", "sleeves"]
    assert all(layer["status"] == "ok" for layer in layers)
    assert len(chat_calls) == 1, "前置视觉分析 1 次"
    assert len(gen_calls) == 4, "3 个透明零件 + 1 张干净底图"
    assert sum(BASE_PROMPT_MARKER in p for p in gen_calls) == 1
    by_id = {layer["id"]: layer for layer in layers}
    assert by_id["bangs"]["description"] == "straight dark bangs covering the forehead"
    assert by_id["bangs"]["motion"]["preset"] == "sway_x"
    assert by_id["bangs"]["motion"]["amplitude"] == 14
    assert by_id["tassels"]["motion"]["preset"] == "swing"
    assert by_id["sleeves"]["kind"] == "cloth"
    for layer in layers:
        assert Path(layer["part_path"]).is_file()
        assert Path(layer["mask_path"]).is_file()
        assert layer["part_url"].startswith("/api/v1/puppet-motion/p1/file/parts/")
        assert layer["mask_url"].startswith("/api/v1/puppet-motion/p1/file/masks/")
        assert Image.open(layer["part_path"]).mode == "RGBA"
        assert 0 < layer["coverage"] < 1
        assert layer["message"] == "透明零件（分层叠画）"
        assert (out_dir / "raw" / f"{layer['id']}.png").is_file()
        # 锚点：中间色块的上沿中心（x≈0.5，y≈0.2）
        ax, ay = layer["anchor"]
        assert 0.4 <= ax <= 0.6 and 0.1 <= ay <= 0.3

    assert analysis["ok"] is True
    assert base["status"] == "ok"
    assert base["url"] == "/api/v1/puppet-motion/p1/file/base.png"
    assert Path(base["path"]).is_file()
    assert (out_dir / "raw" / "base.png").is_file()
    assert (out_dir / "raw" / "analysis.json").is_file()
    saved_analysis = json.loads((out_dir / "raw" / "analysis.json").read_text(encoding="utf-8"))
    assert [p["id"] for p in saved_analysis["parts"]] == ["bangs", "tassels", "sleeves"]

    # 底图：整张使用 AI 干净底图（模型返回尺寸不同会自动缩放到原图尺寸）
    final_base = Image.open(base["path"]).convert("RGB")
    assert final_base.size == (160, 160)
    assert final_base.getpixel((80, 80)) == (10, 20, 30)
    assert final_base.getpixel((2, 2)) == (10, 20, 30)


def test_split_vision_failure_falls_back_to_default_parts(tmp_path: Path):
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(None, raises=True)
    gen, gen_calls = _scripted_generator(tmp_path)

    layers, analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/p1b/file",
        image_generator=gen,
        chat_generator=chat,
    ))
    assert analysis["ok"] is False
    assert [layer["id"] for layer in layers] == [p["id"] for p in FALLBACK_PARTS]
    assert all(layer["status"] == "ok" for layer in layers)
    assert len(gen_calls) == len(FALLBACK_PARTS) + 1
    assert base["status"] == "ok"


def test_split_no_moving_parts_skips_all_image_calls(tmp_path: Path):
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json(parts=[]))
    gen, gen_calls = _scripted_generator(tmp_path)

    layers, analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/p1c/file",
        image_generator=gen,
        chat_generator=chat,
    ))
    assert analysis["ok"] is True and analysis["parts"] == []
    assert layers == []
    assert gen_calls == [], "没有可动部位时不调图像模型"
    assert base["status"] == "" and base["url"] == ""


def test_split_single_layer_failure_becomes_fallback(tmp_path: Path):
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json())
    gen, gen_calls = _scripted_generator(tmp_path, fail_layer_marker="white gold tassels")

    layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/p3/file",
        image_generator=gen,
        chat_generator=chat,
    ))
    by_id = {layer["id"]: layer for layer in layers}
    assert by_id["bangs"]["status"] == "ok"
    assert by_id["sleeves"]["status"] == "ok"
    assert by_id["tassels"]["status"] == "fallback"
    assert by_id["tassels"]["part_url"] == ""
    # 底图只移除成功拆出的 2 个部位
    base_prompt = next(p for p in gen_calls if BASE_PROMPT_MARKER in p)
    assert "white gold tassels" not in base_prompt
    assert "straight dark bangs" in base_prompt and "white pleated sleeves" in base_prompt
    assert base["status"] == "ok"


def test_split_base_failure_uses_original_and_marks_fallback(tmp_path: Path):
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json())
    gen, _gen_calls = _scripted_generator(tmp_path, fail_base=True)

    layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/p4/file",
        image_generator=gen,
        chat_generator=chat,
    ))
    assert all(layer["status"] == "ok" for layer in layers), "底图失败不拖垮零件"
    assert base["status"] == "fallback"
    assert "底图补全失败" in base["message"]
    fallback_base = Image.open(base["path"]).convert("RGB")
    assert fallback_base.getpixel((80, 80)) == (240, 240, 240), "退回原图作底"


def test_split_all_failed_returns_no_base(tmp_path: Path):
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json())

    async def _always_fail(req):
        return ImageGenerationResult(success=False, error="模拟全挂")

    layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/p5/file",
        image_generator=_always_fail,
        chat_generator=chat,
    ))
    assert all(layer["status"] == "fallback" for layer in layers)
    assert base["status"] == ""
    assert base["url"] == ""


# ---------------------------------------------------------------------------
# 对位校准（旋转/锚点） / 动效归一 / 合成 / 响应
# ---------------------------------------------------------------------------


def test_default_calibration_includes_anchor_and_rotation():
    out = default_calibration([
        {"id": "bangs", "kind": "hair", "anchor": [0.42, 0.18]},
        {"id": "tassels", "kind": "accessory"},
        "legacy_layer",
    ])
    assert out["layers"]["bangs"] == {
        "x": 0.0, "y": 0.0, "scale": 1.0, "rotation": 0.0, "anchor_x": 0.42, "anchor_y": 0.18,
    }
    assert out["layers"]["tassels"]["anchor_x"] == 0.5 and out["layers"]["tassels"]["anchor_y"] == 0.5
    assert out["layers"]["legacy_layer"]["rotation"] == 0.0


def test_normalize_calibration_clamps_rotation_and_anchor():
    layers = [
        {"id": "bangs", "kind": "hair", "status": "ok", "anchor": [0.42, 0.18]},
        {"id": "tassels", "kind": "accessory", "status": "ok", "anchor": [0.5, 0.3]},
        {"id": "sleeves", "kind": "cloth", "status": "fallback"},
    ]
    out = normalize_calibration(
        {"layers": {
            "bangs": {"x": 999, "y": -999, "scale": 5, "rotation": 90, "anchor_x": -1, "anchor_y": 2},
            "tassels": {"rotation": "abc"},
            "sleeves": {"x": 10},
        }},
        layers,
    )
    assert set(out["layers"]) == {"bangs", "tassels"}, "fallback 层不保留"
    assert out["layers"]["bangs"] == {
        "x": 120.0, "y": -120.0, "scale": 1.25, "rotation": 30.0, "anchor_x": 0.0, "anchor_y": 1.0,
    }
    assert out["layers"]["tassels"] == {
        "x": 0.0, "y": 0.0, "scale": 1.0, "rotation": 0.0, "anchor_x": 0.5, "anchor_y": 0.3,
    }

    # list 形式 + 非法值回落（缺省锚点用该层默认锚点）
    out2 = normalize_calibration(
        {"layers": [{"layer_id": "tassels", "x": "abc", "y": 12.3, "scale": 0.5, "rotation": -99}]},
        layers,
    )
    assert out2["layers"]["tassels"] == {
        "x": 0.0, "y": 12.3, "scale": 0.8, "rotation": -30.0, "anchor_x": 0.5, "anchor_y": 0.3,
    }


def test_default_motion_uses_kind_defaults():
    motion = default_motion([
        {"id": "bangs", "kind": "hair"},
        {"id": "tassels", "kind": "accessory"},
        {"id": "mystery", "kind": "nope"},
        "plain",
    ])
    by = {item["layer_id"]: item for item in motion["layers"]}
    assert by["bangs"]["preset"] == "sway_x" and by["bangs"]["amplitude"] == 14
    assert by["tassels"]["preset"] == "swing"
    assert by["mystery"]["preset"] == "sway_x" and by["mystery"]["amplitude"] == 10
    assert "plain" in by
    assert motion["particles"]["enabled"] is True
    assert motion["duration"] == 2.0 and motion["fps"] == 24


def test_normalize_motion_clamps_and_falls_back_to_kind_default():
    layers = [
        {"id": "bangs", "kind": "hair", "status": "ok"},
        {"id": "tassels", "kind": "accessory", "status": "ok"},
    ]
    out = normalize_motion(
        {
            "layers": [
                {"layer_id": "bangs", "preset": "explode", "amplitude": 999, "speed": 0, "phase": 5},
                {"layer_id": "tassels", "preset": "swing", "amplitude": 12},
                {"layer_id": "ghost", "preset": "sway_x"},
            ],
            "particles": {"enabled": False, "count": 999},
            "duration": 99,
            "fps": 120,
        },
        layers,
    )
    by = {item["layer_id"]: item for item in out["layers"]}
    assert by["bangs"]["preset"] == "sway_x"
    assert by["bangs"]["amplitude"] == 40.0
    assert by["bangs"]["speed"] == 0.05
    assert by["bangs"]["phase"] == 1.0
    assert by["tassels"]["preset"] == "swing" and by["tassels"]["amplitude"] == 12
    assert by["tassels"]["speed"] == 0.6, "没提交的参数用该层 kind 默认值"
    assert "ghost" not in by
    assert out["particles"]["count"] == 40
    assert out["duration"] == 6.0 and out["fps"] == 30


def test_normalize_motion_fills_missing_dynamic_layers_with_defaults():
    layers = [
        {"id": "bangs", "kind": "hair", "status": "ok"},
        {"id": "cat_ears", "kind": "ear", "status": "ok"},
    ]
    out = normalize_motion({}, layers)
    by = {item["layer_id"]: item for item in out["layers"]}
    assert set(by) == {"bangs", "cat_ears"}
    assert by["bangs"]["preset"] == "sway_x"
    assert by["cat_ears"]["preset"] == "swing"


def test_compose_frames_writes_gif_and_webp(tmp_path: Path):
    frames = [Image.new("RGB", (64, 96), (i * 20, 40, 80)) for i in range(6)]
    result = asyncio.run(compose_frames(frames, tmp_path, fps=12, write_mp4=False))
    assert result["frames"] == 6
    assert Path(result["gif_path"]).is_file()
    assert Path(result["webp_path"]).is_file()
    assert result["mp4_path"] == ""
    assert result["revision"]
    assert result["output_size"] == [64, 96]


def test_compose_frames_rejects_empty_and_huge():
    try:
        asyncio.run(compose_frames([], Path("unused")))
    except ValueError as exc:
        assert "没有可合成" in str(exc)
    else:  # pragma: no cover
        raise AssertionError("空帧应报 ValueError")

    frames = [Image.new("RGB", (8, 8)) for _ in range(241)]
    try:
        asyncio.run(compose_frames(frames, Path("unused")))
    except ValueError as exc:
        assert "帧数过多" in str(exc)
    else:  # pragma: no cover
        raise AssertionError("超帧数应报 ValueError")


def test_project_to_response_parses_json_safely():
    project = PuppetProject(
        id="p1", name="场照",
        layers_json='[{"id":"hair_front","status":"ok"}]',
        analysis_json='{"ok":true,"suitable":true}',
        motion_json='{"layers":[]}',
        calibration_json='{"layers":{"hair_front":{"x":1,"y":2,"scale":1,"rotation":3,"anchor_x":0.4,"anchor_y":0.2}}}',
        base_image_url="/api/v1/puppet-motion/p1/file/base.png",
        base_status="ok",
        output_revision="abc123",
    )
    resp = project_to_response(project)
    assert resp.layers[0]["id"] == "hair_front"
    assert resp.analysis["ok"] is True
    assert resp.motion == {"layers": []}
    assert resp.status_label == "待拆层"
    assert resp.base_image_url.endswith("/base.png")
    assert resp.base_status == "ok"
    assert resp.calibration["layers"]["hair_front"]["rotation"] == 3

    broken = PuppetProject(id="p2", name="x", layers_json="not-json", motion_json="", calibration_json="")
    resp2 = project_to_response(broken)
    assert resp2.layers == [] and resp2.motion == {} and resp2.analysis == {} and resp2.calibration == {}


# ---------------------------------------------------------------------------
# 2026-12-22 优化：NB3 原生透明阈值 / 耳朵锚点 / 重试 / staging / 脏值容错
# ---------------------------------------------------------------------------


def test_derive_alpha_accepts_mostly_transparent_native_rgba():
    # 实测 NB3 透明刘海 96.4% 透明：不能被 0.95 老上限拒绝后掉进色键分支
    img = Image.new("RGBA", (100, 100), (0, 0, 0, 0))
    for y in range(10, 46):
        for x in range(40, 49):
            img.putpixel((x, y), (60, 40, 30, 255))
    rgba, _mask, coverage = derive_alpha(img, (0, 255, 0), (100, 100))
    assert abs(coverage - 0.036) < 0.01
    assert rgba.getpixel((0, 0))[3] == 0
    assert rgba.getpixel((44, 20))[3] == 255


def test_compute_anchor_ear_uses_bottom_attachment():
    alpha = np.zeros((100, 80), dtype=np.float32)
    alpha[10:70, 20:60] = 1.0
    anchor = compute_anchor(alpha, "ear")
    assert abs(anchor[0] - 0.5) < 0.05
    assert abs(anchor[1] - 69 / 99) < 0.02


def test_build_layer_prompt_native_alpha_asks_transparent():
    prompt = build_layer_prompt("the bangs", "#00FF00", native_alpha=True)
    assert "transparent background" in prompt
    assert "RGBA PNG" in prompt
    assert "#00FF00" not in prompt
    assert "EXACT same position, scale and framing" in prompt


def test_choose_connector_prefers_nb3_over_nb_pro():
    conns = [
        {"id": "pro", "name": "Banana Pro", "default_model": "gemini-3-pro-image", "support_reference_image": True},
        {"id": "nb3", "name": "Banana-3", "default_model": "gemini-nano-banana-3", "support_reference_image": True},
    ]
    picked = choose_connector(
        conns,
        None,
        prefer_keywords=("nano-banana-3", "banana-3", "banana"),
        fallback_flag="support_reference_image",
    )
    assert picked["id"] == "nb3"


def test_normalize_motion_tolerates_dirty_values():
    layers = [{"id": "bangs", "kind": "hair", "status": "ok"}]
    out = normalize_motion(
        {
            "layers": [{"layer_id": "bangs", "amplitude": "abc", "speed": None, "phase": {}}],
            "particles": {"count": "many"},
            "duration": "long",
            "fps": "fast",
        },
        layers,
    )
    item = out["layers"][0]
    assert item["amplitude"] == 14.0 and item["speed"] == 0.45 and item["phase"] == 0.0
    assert out["duration"] == 2.0 and out["fps"] == 24 and out["particles"]["count"] == 14


def test_split_unsuitable_analysis_skips_all_image_calls(tmp_path: Path):
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json(suitable=False, reason="侧脸遮挡"))
    gen, gen_calls = _scripted_generator(tmp_path)

    layers, analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/p6/file",
        image_generator=gen,
        chat_generator=chat,
    ))
    assert analysis["ok"] is True and analysis["suitable"] is False
    assert layers == [] and gen_calls == [], "判定不适合时不再调用图像模型"
    assert base["status"] == "" and base["url"] == ""


def test_split_retries_transient_error_once(tmp_path: Path, monkeypatch):
    import app.services.puppet_motion.splitter as splitter_mod

    monkeypatch.setattr(splitter_mod, "RETRY_DELAY", 0)
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json(parts=[
        {"id": "bangs", "kind": "hair", "label": "刘海", "description": "straight dark bangs"},
    ]))
    calls: list[str] = []
    layer_failures = 0

    async def _gen(req):
        nonlocal layer_failures
        calls.append(req.prompt)
        if BASE_PROMPT_MARKER in req.prompt:
            img = Image.new("RGB", (40, 40), (10, 20, 30))
        else:
            if layer_failures == 0:
                layer_failures += 1
                return ImageGenerationResult(success=False, error="503 UNAVAILABLE: upstream overloaded")
            img = _isolate_blob()
        out = tmp_path / f"r-{len(calls)}.png"
        img.save(out)
        return ImageGenerationResult(success=True, local_path=str(out))

    layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/p7/file",
        image_generator=_gen,
        chat_generator=chat,
    ))
    assert layers[0]["status"] == "ok"
    assert base["status"] == "ok"
    assert len(calls) == 3, "503 失败 1 次 + 重试成功 1 次 + 底图 1 次"


def test_split_retries_disconnect_twice_then_succeeds(tmp_path: Path, monkeypatch):
    """中转站 503 后重试又被掐断连接：应继续重试到第 3 次尝试并成功（实测 2026-12-22）。"""
    import app.services.puppet_motion.splitter as splitter_mod

    monkeypatch.setattr(splitter_mod, "RETRY_DELAY", 0)
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json(parts=[
        {"id": "bangs", "kind": "hair", "label": "刘海", "description": "straight dark bangs"},
    ]))
    calls: list[str] = []

    async def _gen(req):
        calls.append(req.prompt)
        if BASE_PROMPT_MARKER in req.prompt:
            img = Image.new("RGB", (40, 40), (10, 20, 30))
        else:
            layer_attempts = sum(1 for p in calls if BASE_PROMPT_MARKER not in p)
            if layer_attempts == 1:
                return ImageGenerationResult(success=False, error="Gemini API 错误: 503 UNAVAILABLE")
            if layer_attempts == 2:
                return ImageGenerationResult(
                    success=False, error="Gemini API 错误: Server disconnected without sending a response."
                )
            img = _isolate_blob()
        out = tmp_path / f"r-{len(calls)}.png"
        img.save(out)
        return ImageGenerationResult(success=True, local_path=str(out))

    layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/p7/file",
        image_generator=_gen,
        chat_generator=chat,
    ))
    assert layers[0]["status"] == "ok"
    assert base["status"] == "ok"
    assert len(calls) == 4, "503 + 断连 + 第 3 次成功 + 底图 1 次"


def test_split_dedupes_identical_layers(tmp_path: Path, monkeypatch):
    """两层抠出同一块区域（实测左右长发束撞过）：保留第一层，第二层标 fallback 并跳过。"""
    import app.services.puppet_motion.splitter as splitter_mod

    monkeypatch.setattr(splitter_mod, "RETRY_DELAY", 0)
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json(parts=[
        {"id": "hair_left", "kind": "hair", "label": "左侧长发束", "description": "long hair on the left side"},
        {"id": "hair_right", "kind": "hair", "label": "右侧长发束", "description": "long hair on the right side"},
    ]))
    gen, gen_calls = _scripted_generator(tmp_path, isolate_img_factory=lambda: _isolate_blob())

    out_dir = tmp_path / "out"
    layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=out_dir,
        url_prefix="/api/v1/puppet-motion/p8/file",
        image_generator=gen,
        chat_generator=chat,
    ))
    assert layers[0]["status"] == "ok"
    assert layers[1]["status"] == "fallback"
    assert "重复" in layers[1]["message"] and "左侧长发束" in layers[1]["message"]
    assert layers[1]["part_url"] == "" and layers[1]["coverage"] == 0.0
    assert not (out_dir / "parts" / "hair_right.png").exists()
    assert (out_dir / "parts" / "hair_left.png").is_file()
    assert base["status"] == "ok"
    # 底图提示词只擦一次这块区域（重复层不参与）
    base_prompt = next(p for p in gen_calls if BASE_PROMPT_MARKER in p)
    assert "left side" in base_prompt and "right side" not in base_prompt


def test_resplit_failure_keeps_previous_parts(tmp_path: Path, monkeypatch):
    import app.services.puppet_motion.splitter as splitter_mod

    monkeypatch.setattr(splitter_mod, "RETRY_DELAY", 0)
    source_path = _prepare_source(tmp_path)
    out_dir = tmp_path / "out"
    chat, _ = _fake_chat(_analysis_json())
    gen, _ = _scripted_generator(tmp_path)
    layers1, _, _ = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=out_dir,
        url_prefix="/api/v1/puppet-motion/p8/file",
        image_generator=gen,
        chat_generator=chat,
    ))
    old_part = Path(layers1[0]["part_path"])
    assert old_part.is_file()

    async def _always_fail(req):
        return ImageGenerationResult(success=False, error="模拟全挂")

    layers2, _, base2 = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=out_dir,
        url_prefix="/api/v1/puppet-motion/p8/file",
        image_generator=_always_fail,
        chat_generator=chat,
    ))
    assert all(layer["status"] == "fallback" for layer in layers2)
    assert base2["status"] == ""
    assert old_part.is_file(), "新拆全失败时旧零件应保留（staging 不覆盖正式目录）"
    assert (out_dir / "raw" / "analysis.json").is_file()


# ---------------------------------------------------------------------------
# 批量多层（NB3 一次请求返回多张透明层）
# ---------------------------------------------------------------------------


def _rgba_blob(offset_x: int = 0, box: tuple[int, int, int, int] = (8, 8, 32, 32)) -> Image.Image:
    """40×40 原生透明底 + 指定矩形实色（默认 24×24 = 覆盖率 36%）。"""
    img = Image.new("RGBA", (40, 40), (0, 0, 0, 0))
    x0, y0, x1, y1 = box
    for y in range(y0, y1):
        for x in range(x0 + offset_x, x1 + offset_x):
            img.putpixel((x, y), (200, 30, 30, 255))
    return img


def _batch_generator(tmp_path: Path, *, batch_images_factory, single_img_factory=None, batch_error: str = ""):
    """按提示词分流：批量多层提示词 → 多张 RGBA 层；单层提示词 → 一张图；底图 → 干净底。"""
    calls: list[str] = []
    single_calls = 0

    async def _generate(req):
        nonlocal single_calls
        calls.append(req.prompt)
        if BASE_PROMPT_MARKER in req.prompt:
            img = Image.new("RGB", (40, 40), (10, 20, 30))
            out = tmp_path / f"b-{len(calls)}.png"
            img.save(out)
            return ImageGenerationResult(success=True, local_path=str(out))
        if "return EACH layer as its own separate image" in req.prompt:
            if batch_error:
                return ImageGenerationResult(success=False, error=batch_error)
            paths: list[str] = []
            for index, img in enumerate(batch_images_factory()):
                out = tmp_path / f"batch-{len(calls)}-{index}.png"
                img.save(out)
                paths.append(str(out))
            return ImageGenerationResult(
                success=True, local_path=paths[0] if paths else None, all_local_paths=paths or None
            )
        # 单层：每次错开几像素，避免多个单层因蒙版相同被去重
        img = single_img_factory() if single_img_factory else _rgba_blob(offset_x=(0, 3, -3)[single_calls % 3])
        single_calls += 1
        out = tmp_path / f"s-{len(calls)}.png"
        img.save(out)
        return ImageGenerationResult(success=True, local_path=str(out))

    return _generate, calls


def test_build_batch_layer_prompt_lists_layers_in_order():
    prompt = build_batch_layer_prompt(["bangs covering the forehead", "long hair on the left", "cat ears"])
    assert "layer 1 = bangs covering the forehead" in prompt
    assert "layer 2 = long hair on the left" in prompt
    assert "layer 3 = cat ears" in prompt
    assert "Return 3 separate images" in prompt
    assert "transparent" in prompt.lower() and "RGBA" in prompt


def test_split_batch_multi_layer_in_one_call(tmp_path: Path):
    """NB3 一次请求返回 3 张透明层：只花 1 次零件调用（+1 次底图）。"""
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json())
    offsets = [0, 3, -3]
    gen, calls = _batch_generator(
        tmp_path, batch_images_factory=lambda: [_rgba_blob(offset_x=o) for o in offsets]
    )

    layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/p9/file",
        image_generator=gen,
        chat_generator=chat,
        native_alpha=True,
    ))
    assert [layer["id"] for layer in layers] == ["bangs", "tassels", "sleeves"]
    assert all(layer["status"] == "ok" for layer in layers)
    assert len(calls) == 2, "批量多层 1 次 + 底图 1 次"
    assert sum("return EACH layer as its own separate image" in p for p in calls) == 1
    assert sum(BASE_PROMPT_MARKER in p for p in calls) == 1
    for layer in layers:
        assert Path(layer["part_path"]).is_file()
        assert Image.open(layer["part_path"]).mode == "RGBA"
        assert 0.3 <= layer["coverage"] <= 0.4
    assert base["status"] == "ok"


def test_split_batch_partial_layer_falls_back_to_single(tmp_path: Path):
    """批量层只抠出一小部分（猫耳只抠到耳尖，覆盖率 1%）：该层退回单层重抠，其余保留。"""
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json(parts=[
        {"id": "hair_left", "kind": "hair", "label": "左侧长发", "description": "long hair on the left"},
        {"id": "cat_ears", "kind": "ear", "label": "猫耳", "description": "fluffy cat ears on top of the head"},
    ]))
    gen, calls = _batch_generator(
        tmp_path,
        batch_images_factory=lambda: [
            _rgba_blob(),
            _rgba_blob(box=(8, 8, 12, 12)),  # 16/1600 = 1% < BATCH_MIN_COVERAGE
        ],
        single_img_factory=lambda: _rgba_blob(offset_x=3),
    )
    out_dir = tmp_path / "out"
    layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=out_dir,
        url_prefix="/api/v1/puppet-motion/p9/file",
        image_generator=gen,
        chat_generator=chat,
        native_alpha=True,
    ))
    assert all(layer["status"] == "ok" for layer in layers)
    assert len(calls) == 3, "批量 1 次 + 猫耳单层补抠 1 次 + 底图 1 次"
    single_prompts = [p for p in calls if "Extract ONLY" in p]
    assert len(single_prompts) == 1 and "fluffy cat ears" in single_prompts[0]
    assert layers[1]["coverage"] >= 0.3, "猫耳用的是单层重抠结果，而不是批量的 1% 小碎片"
    assert base["status"] == "ok"


def test_split_batch_count_mismatch_falls_back_to_singles(tmp_path: Path):
    """批量返回张数和部位数对不上：不能按顺序映射，整批弃用、逐层单抠。"""
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json(parts=[
        {"id": "hair_left", "kind": "hair", "label": "左侧长发", "description": "long hair on the left"},
        {"id": "cat_ears", "kind": "ear", "label": "猫耳", "description": "fluffy cat ears"},
    ]))
    gen, calls = _batch_generator(tmp_path, batch_images_factory=lambda: [_rgba_blob()])
    layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/p9/file",
        image_generator=gen,
        chat_generator=chat,
        native_alpha=True,
    ))
    assert all(layer["status"] == "ok" for layer in layers)
    assert len(calls) == 4, "批量 1 次（张数不对）+ 单层 2 次 + 底图 1 次"
    assert sum("Extract ONLY" in p for p in calls) == 2
    assert base["status"] == "ok"


def test_split_batch_failure_falls_back_to_singles(tmp_path: Path):
    """批量请求失败（如中转站 400）：退回逐层单抠，不丢层。"""
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json(parts=[
        {"id": "hair_left", "kind": "hair", "label": "左侧长发", "description": "long hair on the left"},
        {"id": "cat_ears", "kind": "ear", "label": "猫耳", "description": "fluffy cat ears"},
    ]))
    gen, calls = _batch_generator(
        tmp_path, batch_images_factory=lambda: [], batch_error="模拟批量失败"
    )
    layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/p9/file",
        image_generator=gen,
        chat_generator=chat,
        native_alpha=True,
    ))
    assert all(layer["status"] == "ok" for layer in layers)
    assert len(calls) == 4, "批量失败 1 次 + 单层 2 次 + 底图 1 次"
    assert base["status"] == "ok"


def test_base_prompt_uses_neutral_wording_to_avoid_content_policy():
    """底图提示词用中性措辞，不写擦除皮肤/延伸邻近皮肤（会触发 451 内容安全审核）。"""
    prompt = build_base_prompt(["white pleated sleeves"])
    assert BASE_PROMPT_MARKER in prompt
    assert "Erase" not in prompt
    assert "extending the neighbouring skin" not in prompt
    assert "inpaint" not in prompt.lower()
    assert "Keep the character" in prompt


def test_content_policy_error_is_not_transient():
    """451 content_policy 必须被排除在瞬态错误外，否则会用同一提示词白重试 3 次。"""
    from app.services.puppet_motion import splitter as splitter_mod

    msg = "Gemini API 错误: 451 INVALID_ARGUMENT. {'error': {'code': 451, 'type': 'content_policy'}}"
    assert splitter_mod._is_content_policy_error(msg)
    assert not splitter_mod._is_transient_error(msg)
    # 真正的瞬态错误仍要重试
    assert splitter_mod._is_transient_error("503 UNAVAILABLE")
    assert splitter_mod._is_transient_error("400 INVALID_ARGUMENT: invalid or corrupted reference image")


def test_pick_base_fallback_connector_prefers_gpt_image_2(monkeypatch):
    """底图兜底连接器优先挑 gpt-image-2 系，跳过主连接器。"""
    from app.services.puppet_motion import splitter as splitter_mod

    async def _fake_query(provider_type):
        return [
            {"name": "NB3-Main", "default_model": "gemini-nano-banana-3", "support_reference_image": True},
            {"name": "Qwen-Edit", "default_model": "qwen-image-edit", "support_reference_image": True},
            {"name": "GPT-Image-2", "default_model": "gpt-image-2", "support_reference_image": True},
        ]

    monkeypatch.setattr(splitter_mod, "_query_ai_connectors", _fake_query)
    assert asyncio.run(splitter_mod._pick_base_fallback_connector(exclude="NB3-Main")) == "GPT-Image-2"
    # 排除掉 gpt-image-2 后不随便挑非 gpt-image 系（避免又选到另一个中转站）
    assert asyncio.run(splitter_mod._pick_base_fallback_connector(exclude="GPT-Image-2")) is None


def test_pick_base_fallback_connector_requires_reference_image(monkeypatch):
    """库里若有不支持参考图的 gpt-image-2.6，兜底要挑支持参考图的 gpt-image-2。"""
    from app.services.puppet_motion import splitter as splitter_mod

    async def _fake_query(provider_type):
        return [
            {"name": "T2I-gpt-image-2.6", "default_model": "gpt-image-2.6", "support_reference_image": False},
            {"name": "Edit-gpt-image-2", "default_model": "gpt-image-2", "support_reference_image": True},
        ]

    monkeypatch.setattr(splitter_mod, "_query_ai_connectors", _fake_query)
    assert asyncio.run(splitter_mod._pick_base_fallback_connector(exclude="NB3")) == "Edit-gpt-image-2"


def test_split_base_451_falls_back_to_gpt_image_2_without_retrying_same_prompt(
    tmp_path: Path, monkeypatch
):
    """底图被 451 内容安全拦下：不重试原提示词，直接切 gpt-image-2 补全成功。"""
    from app.services.puppet_motion import splitter as splitter_mod

    async def _fake_fallback(exclude=None):
        return "GPT-Image-2"

    monkeypatch.setattr(splitter_mod, "_pick_base_fallback_connector", _fake_fallback)
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json(parts=[
        {"id": "bangs", "kind": "hair", "label": "刘海", "description": "straight dark bangs"},
    ]))
    providers: list[str] = []
    base_calls = 0

    def _gen_factory():
        return Image.new("RGB", (40, 40), (10, 20, 30))

    async def _generate(req):
        providers.append(req.provider or "")
        if BASE_PROMPT_MARKER in req.prompt:
            nonlocal base_calls
            base_calls += 1
            if req.provider != "GPT-Image-2":
                return ImageGenerationResult(
                    success=False,
                    error="Gemini API 错误: 451 INVALID_ARGUMENT. content_policy",
                )
            img = _gen_factory()
        else:
            img = _rgba_blob()
        out = tmp_path / f"ai-{len(providers)}.png"
        img.save(out)
        return ImageGenerationResult(success=True, local_path=str(out))

    layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/pb/file",
        image_generator=_generate,
        chat_generator=chat,
        native_alpha=True,
    ))
    assert all(layer["status"] == "ok" for layer in layers)
    assert base["status"] == "ok"
    assert "GPT-Image-2" in base["message"]
    assert base_calls == 2, "NB3 451 不重试（1 次）+ gpt-image-2 兜底（1 次）"
    assert "GPT-Image-2" in providers


def test_split_base_explicit_provider(tmp_path: Path, monkeypatch):
    """页面显式指定底图模型时，只用该连接器，不额外查兜底。"""
    from app.services.puppet_motion import splitter as splitter_mod

    def _boom(*_args, **_kwargs):
        raise AssertionError("显式指定底图模型时不应查兜底连接器")

    monkeypatch.setattr(splitter_mod, "_pick_base_fallback_connector", _boom)
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json(parts=[
        {"id": "bangs", "kind": "hair", "label": "刘海", "description": "straight dark bangs"},
    ]))
    base_providers: list[str] = []

    async def _generate(req):
        if BASE_PROMPT_MARKER in req.prompt:
            base_providers.append(req.provider or "")
            img = Image.new("RGB", (40, 40), (10, 20, 30))
        else:
            img = _rgba_blob()
        out = tmp_path / f"img-{id(req)}.png"
        img.save(out)
        return ImageGenerationResult(success=True, local_path=str(out))

    _layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=tmp_path / "out",
        url_prefix="/api/v1/puppet-motion/pc/file",
        image_generator=_generate,
        chat_generator=chat,
        native_alpha=True,
        base_provider="My-Custom-Base",
    ))
    assert base["status"] == "ok"
    assert base_providers == ["My-Custom-Base"]


def test_split_records_prompts_and_supports_base_extra(tmp_path: Path):
    """拆层把实际提示词落盘 raw/prompts.json，并支持底图补充词。"""
    source_path = _prepare_source(tmp_path)
    chat, _ = _fake_chat(_analysis_json(parts=[
        {"id": "bangs", "kind": "hair", "label": "刘海", "description": "straight dark bangs"},
    ]))
    gen, calls = _scripted_generator(tmp_path)
    out_dir = tmp_path / "out"
    _layers, _analysis, base = asyncio.run(split_project_layers(
        source_path=source_path,
        output_dir=out_dir,
        url_prefix="/api/v1/puppet-motion/prompt/file",
        image_generator=gen,
        chat_generator=chat,
        native_alpha=True,
        base_prompt_extra="Keep the collar embroidery unchanged",
    ))
    assert base["status"] == "ok"
    base_prompt = next(p for p in calls if BASE_PROMPT_MARKER in p)
    assert "Additional user instructions: Keep the collar embroidery unchanged" in base_prompt
    prompts_file = out_dir / "raw" / "prompts.json"
    assert prompts_file.is_file()
    data = json.loads(prompts_file.read_text(encoding="utf-8"))
    assert data["schema"] == "puppet-prompts-v1"
    steps = data["steps"]
    assert any(step["step"] == "视觉分析" for step in steps)
    assert any(BASE_PROMPT_MARKER in step["prompt"] for step in steps)
    assert all(step["ok"] for step in steps)


def test_build_base_prompt_extra_truncated():
    """底图补充词最多 600 字，避免超长注入。"""
    prompt = build_base_prompt(["bangs"], extra="x" * 1000)
    assert "Additional user instructions:" in prompt
    assert "x" * 600 in prompt
    assert "x" * 601 not in prompt
