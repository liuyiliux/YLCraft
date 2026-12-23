"""Live2D 皮套导出（路线 1）：把拆好的透明层合成规范分层 PSD + 绑定提示。

产物（一个 ZIP，用户拿去喂 Cubism Editor 或 PSD2Live 生成 .moc3）：
- `{name}.psd`：整画布坐标的分层 PSD，自下而上 后发 → 身体 → 脸部基底 → 左眼 → 右眼 →
  嘴 → 眉毛 → 前发，图层名带英文 id（Cubism / PSD2Live 都按层名识别部位）；
- `rig_hints.json`：每层的锚点 / 包围盒 / 建议参数（AngleX/Y/Z、眨眼、张嘴、呼吸、头发摆动），
  以及推荐的图层分类；
- `parts/{id}.png`：原始透明层（整画布），方便别的工具直接吃；
- `README.txt`：导入说明。

PSD 写出用 `psd-tools`（纯 Python，不依赖 Photoshop / Cubism）。
"""
from __future__ import annotations

import json
import shutil
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any

from PIL import Image

HINTS_SCHEMA = "ylcraft/live2d-rig-hints/v1"

#: PSD 图层名：英文 id 在前（机器识别），中文名在后（人看）
LAYER_NAMES: dict[str, str] = {
    "back_hair": "back_hair 后发",
    "body": "body 身体",
    "face_base": "face_base 脸部基底",
    "left_eye": "left_eye 左眼",
    "right_eye": "right_eye 右眼",
    "mouth": "mouth 嘴",
    "eyebrows": "eyebrows 眉毛",
    "front_hair": "front_hair 前发",
}

#: 眼睛精拆子层（果冻眼）的显示名与绑定提示
EYE_SUBLAYER_NAMES: dict[str, str] = {
    "white": "眼白",
    "iris": "虹膜",
    "highlight": "高光",
    "lash": "睫毛",
    "closed": "闭眼",
}
EYE_SUBLAYER_RIG: dict[str, dict[str, Any]] = {
    "white": {
        "deformer": "warp",
        "parameters": ["ParamAngleX", "ParamAngleY", "ParamEyeLOpen", "ParamEyeBallX", "ParamEyeBallY"],
        "note": "眼白层：眨眼时纵向压扁最多，虹膜与高光在其上保持圆润（果冻眼）",
    },
    "iris": {
        "deformer": "warp",
        "parameters": ["ParamAngleX", "ParamAngleY", "ParamEyeLOpen", "ParamEyeBallX", "ParamEyeBallY"],
        "note": "虹膜+瞳孔层（高光已挖走）：眨眼压扁幅度小、视线移动相对眼白平移",
    },
    "highlight": {
        "deformer": "warp",
        "parameters": ["ParamAngleX", "ParamAngleY", "ParamEyeLOpen", "ParamEyeBallX", "ParamEyeBallY"],
        "note": "高光层：压扁幅度最小（闭眼瞬间仍在）、随视线平移；可挂闪烁动画",
    },
    "lash": {
        "deformer": "warp",
        "parameters": ["ParamAngleX", "ParamAngleY", "ParamEyeLOpen"],
        "note": "睫毛/眼线层：跟随睁眼状态；不随视线移动",
    },
    "closed": {
        "deformer": "warp",
        "parameters": ["ParamAngleX", "ParamAngleY", "ParamEyeLOpen"],
        "note": "闭眼弧：程序化画的闭眼线，ParamEyeLOpen 接近 0 时显示、替换睁眼各层",
    },
}

#: 每层建议挂的参数与变形器类型（Cubism 里的常见做法）
LAYER_RIG_HINTS: dict[str, dict[str, Any]] = {
    "back_hair": {
        "deformer": "warp",
        "parameters": ["ParamAngleX", "ParamAngleY", "ParamAngleZ", "ParamHairBack"],
        "note": "头部转动时跟随，挂摆动物理（摆锤）",
    },
    "body": {
        "deformer": "warp",
        "parameters": ["ParamBodyAngleX", "ParamBodyAngleZ", "ParamBreath"],
        "note": "躯干呼吸 + 身体左右倾",
    },
    "face_base": {
        "deformer": "rotation",
        "parameters": ["ParamAngleX", "ParamAngleY", "ParamAngleZ"],
        "note": "头部转动/点头/歪头的主层，建议挂旋转变形器",
    },
    "left_eye": {
        "deformer": "warp",
        "parameters": ["ParamAngleX", "ParamAngleY", "ParamEyeLOpen", "ParamEyeBallX", "ParamEyeBallY"],
        "note": "眨眼用 ParamEyeLOpen 纵向压扁；眼球可另做高光/瞳孔层",
    },
    "right_eye": {
        "deformer": "warp",
        "parameters": ["ParamAngleX", "ParamAngleY", "ParamEyeROpen", "ParamEyeBallX", "ParamEyeBallY"],
        "note": "眨眼用 ParamEyeROpen 纵向压扁",
    },
    "mouth": {
        "deformer": "warp",
        "parameters": ["ParamAngleX", "ParamAngleY", "ParamMouthOpenY", "ParamMouthForm"],
        "note": "张嘴用 ParamMouthOpenY 纵向拉伸",
    },
    "eyebrows": {
        "deformer": "warp",
        "parameters": ["ParamAngleX", "ParamAngleY", "ParamBrowLY", "ParamBrowRY"],
        "note": "眉头上/下/内收",
    },
    "front_hair": {
        "deformer": "warp",
        "parameters": ["ParamAngleX", "ParamAngleY", "ParamAngleZ", "ParamHairFront"],
        "note": "刘海跟随头部 + 摆动物理",
    },
}

#: 建议参数表（参数 id 用 Cubism 标准名，VTube Studio 面捕直接可用）
PARAMETERS: list[dict[str, Any]] = [
    {"id": "ParamAngleX", "label": "头部左右转", "min": -30, "max": 30, "default": 0},
    {"id": "ParamAngleY", "label": "头部上下", "min": -30, "max": 30, "default": 0},
    {"id": "ParamAngleZ", "label": "头部歪头", "min": -30, "max": 30, "default": 0},
    {"id": "ParamBodyAngleX", "label": "身体左右倾", "min": -10, "max": 10, "default": 0},
    {"id": "ParamBodyAngleZ", "label": "身体歪斜", "min": -10, "max": 10, "default": 0},
    {"id": "ParamEyeLOpen", "label": "左眼开合", "min": 0, "max": 1, "default": 1},
    {"id": "ParamEyeROpen", "label": "右眼开合", "min": 0, "max": 1, "default": 1},
    {"id": "ParamEyeBallX", "label": "视线左右", "min": -1, "max": 1, "default": 0},
    {"id": "ParamEyeBallY", "label": "视线上下", "min": -1, "max": 1, "default": 0},
    {"id": "ParamMouthOpenY", "label": "张嘴", "min": 0, "max": 1, "default": 0},
    {"id": "ParamMouthForm", "label": "嘴形（笑/撇嘴）", "min": -1, "max": 1, "default": 0},
    {"id": "ParamBrowLY", "label": "左眉上下", "min": -1, "max": 1, "default": 0},
    {"id": "ParamBrowRY", "label": "右眉上下", "min": -1, "max": 1, "default": 0},
    {"id": "ParamBreath", "label": "呼吸", "min": 0, "max": 1, "default": 0},
    {"id": "ParamHairFront", "label": "前发摆动", "min": -1, "max": 1, "default": 0},
    {"id": "ParamHairBack", "label": "后发摆动", "min": -1, "max": 1, "default": 0},
]

README_TEXT = """YLCraft Live2D 皮套导出包
========================

内容：
  {psd_name}        规范分层 PSD（整画布对齐，图层自下而上按 z 序排列）
  rig_hints.json    每层锚点 / 包围盒 / 建议参数与变形器类型
  parts/*.png       原始透明层（整画布坐标，可单独使用）
  composite.png     按 z 序叠好的合成预览

两条落地路线：
1) 真 Live2D（.moc3，可进 VTube Studio / OBS / 系统摄像头）
   把 {psd_name} 拖进 PSD2Live（https://github.com/tsunehimatoi/psd2live）自动绑定，
   导出 Cubism 5 的 .moc3 + .model3.json，再导入 VTube Studio。
   也可以在官方 Cubism Editor 里新建工程导入该 PSD，手动加网格/变形器/参数。
2) 网页皮套
   在 YLCraft 的 /live2d 页面直接预览：支持转头、眨眼、张嘴、呼吸、头发摆动、
   摄像头面捕与快照/录制，无需导出任何文件。

图层说明（自下而上）：
{layer_lines}

参数建议见 rig_hints.json 的 parameters 字段（参数名与 Cubism 标准一致）。
"""


def layer_display_name(layer: dict[str, Any]) -> str:
    if layer.get("_sublayer_role"):
        return f"{layer['id']} {EYE_SUBLAYER_NAMES.get(layer['_sublayer_role'], layer['_sublayer_role'])}"
    return LAYER_NAMES.get(layer["id"], layer["id"])


def _expand_layers(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    """按 z 序展开 ok 层：带眼睛子层的层用 white/iris 两个虚拟层替代整眼（避免重复叠加）。

    子层继承父层 z 并附 `_sublayer_role`，用稳定排序保证 white 在 iris 之下、
    两层都仍在父眼原来的层级位置（前发之前）。没有子层时行为与旧版完全一致。
    """
    ok = [layer for layer in manifest.get("layers", []) if layer.get("status") == "ok"]
    expanded: list[dict[str, Any]] = []
    for layer in ok:
        sublayers = layer.get("sublayers") or []
        if sublayers:
            for sub in sublayers:
                expanded.append({
                    "id": sub["id"],
                    "kind": layer.get("kind", "eye"),
                    "label": f"{layer.get('label', '眼')}·{EYE_SUBLAYER_NAMES.get(sub.get('role'), sub.get('role', ''))}",
                    "z": int(layer.get("z", 0)),
                    "anchor": sub.get("anchor") or [0.5, 0.5],
                    "bbox": sub.get("bbox") or [0.0, 0.0, 1.0, 1.0],
                    "coverage": sub.get("coverage", 0.0),
                    "part_path": sub.get("part_path", ""),
                    "part_url": sub.get("part_url", ""),
                    "status": "ok",
                    "_sublayer_role": sub.get("role"),
                    "_parent_id": layer["id"],
                })
        else:
            expanded.append(layer)
    rank = {"white": 0, "iris": 1, "highlight": 2, "lash": 3, "closed": 4}
    expanded.sort(key=lambda layer: (int(layer.get("z", 0)), rank.get(layer.get("_sublayer_role"), 2)))
    return expanded


def _rig_hint_for(layer: dict[str, Any]) -> dict[str, Any]:
    role = layer.get("_sublayer_role")
    if role:
        return EYE_SUBLAYER_RIG.get(role, {})
    return LAYER_RIG_HINTS.get(layer["id"], {})


def build_rig_hints(manifest: dict[str, Any]) -> dict[str, Any]:
    """根据拆层 manifest 生成绑定提示（纯数据，便于单测）。"""
    layers = _expand_layers(manifest)
    hinted_layers: list[dict[str, Any]] = []
    for layer in layers:
        layer_id = layer["id"]
        hint = _rig_hint_for(layer)
        hinted_layers.append({
            "id": layer_id,
            "psd_layer_name": layer_display_name(layer),
            "label": layer.get("label") or layer_id,
            "z": int(layer.get("z", 0)),
            "anchor": layer.get("anchor") or [0.5, 0.5],
            "bbox": layer.get("bbox") or [0.0, 0.0, 1.0, 1.0],
            "coverage": layer.get("coverage", 0.0),
            "deformer": hint.get("deformer", "warp"),
            "parameters": hint.get("parameters", []),
            "note": hint.get("note", ""),
        })
    return {
        "schema": HINTS_SCHEMA,
        "canvas": {
            "width": int(manifest.get("width", 0)),
            "height": int(manifest.get("height", 0)),
        },
        "created_at": datetime.now().isoformat(timespec="seconds"),
        "layers": hinted_layers,
        "parameters": PARAMETERS,
        "notes": (
            "PSD 图层顺序自下而上 = z 序；图层名英文 id 在前、中文在后。"
            "参数 id 使用 Cubism 标准名，VTube Studio 面捕与 PSD2Live 可直接识别。"
        ),
    }


def write_psd(manifest: dict[str, Any], psd_path: Path) -> list[str]:
    """把 ok 层写成整画布分层 PSD，返回按自下而上顺序的图层名。"""
    from psd_tools import PSDImage

    width = int(manifest["width"])
    height = int(manifest["height"])
    layers = _expand_layers(manifest)
    if not layers:
        raise ValueError("没有可写入 PSD 的透明层")

    psd = PSDImage.new("RGBA", (width, height), color=(0, 0, 0, 0))
    written: list[str] = []
    for layer in layers:
        part_path = Path(str(layer.get("part_path") or ""))
        if not part_path.is_file():
            raise FileNotFoundError(f"透明层文件不存在：{part_path}")
        with Image.open(part_path) as img:
            rgba = img.convert("RGBA")
            if rgba.size != (width, height):
                rgba = rgba.resize((width, height), Image.LANCZOS)
        name = layer_display_name(layer)
        # create_pixel_layer 的 name 走 mac_roman Pascal 字符串，中文会炸；
        # 先用 ASCII 占位创建，再通过 name setter 写 luni（Unicode 图层名）块。
        created = psd.create_pixel_layer(rgba, name=layer["id"].replace("__", "_"), top=0, left=0)
        created.name = name
        written.append(name)

    psd_path.parent.mkdir(parents=True, exist_ok=True)
    psd.save(str(psd_path))
    return written


def export_psd_package(
    manifest: dict[str, Any],
    output_dir: Path,
    name: str,
    *,
    composite_path: Path | None = None,
) -> dict[str, Any]:
    """生成 PSD + rig_hints + ZIP 包。

    Returns:
        {psd_path, hints_path, zip_path, layer_names, layers, size_bytes, psd_size}
    """
    safe_name = "".join(ch for ch in (name or "live2d_model") if ch.isalnum() or ch in "-_") or "live2d_model"
    output_dir.mkdir(parents=True, exist_ok=True)
    psd_path = output_dir / f"{safe_name}.psd"
    hints = build_rig_hints(manifest)
    hints_path = output_dir / "rig_hints.json"
    hints_path.write_text(json.dumps(hints, ensure_ascii=False, indent=2), encoding="utf-8")

    layer_names = write_psd(manifest, psd_path)

    ok_layers = _expand_layers(manifest)
    layer_lines = "\n".join(
        f"  {i + 1}. {layer_display_name(layer)}（{layer.get('label', '')}，z={layer.get('z')}）"
        for i, layer in enumerate(ok_layers)
    )
    readme = README_TEXT.format(psd_name=psd_path.name, layer_lines=layer_lines)
    readme_path = output_dir / "README.txt"
    readme_path.write_text(readme, encoding="utf-8")

    zip_path = output_dir / f"{safe_name}_psd_package.zip"
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.write(psd_path, arcname=psd_path.name)
        zf.write(hints_path, arcname="rig_hints.json")
        zf.write(readme_path, arcname="README.txt")
        for layer in ok_layers:
            part_path = Path(str(layer.get("part_path") or ""))
            if part_path.is_file():
                zf.write(part_path, arcname=f"parts/{layer['id']}.png")
        if composite_path and composite_path.is_file():
            zf.write(composite_path, arcname="composite.png")

    return {
        "psd_path": str(psd_path),
        "psd_name": psd_path.name,
        "psd_size": psd_path.stat().st_size,
        "hints_path": str(hints_path),
        "readme_path": str(readme_path),
        "zip_path": str(zip_path),
        "zip_size": zip_path.stat().st_size,
        "layer_names": layer_names,
        "layers": [layer["id"] for layer in ok_layers],
    }


__all__ = [
    "HINTS_SCHEMA",
    "LAYER_NAMES",
    "PARAMETERS",
    "build_rig_hints",
    "export_psd_package",
    "layer_display_name",
    "write_psd",
]
