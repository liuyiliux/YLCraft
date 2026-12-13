"""审计第 8 条「最容易在线上偷偷算错的角落」回归钉。

C1 假空态 / C2 深分页 / C5 健康翻转的回归钉已分别在
test_assets_asset_hub_compat.py 与 test_connector_health.py 中；本文件补 C3/C4。

纪律：用真实临时文件 + PIL 造真图，不 mock 掉尺寸读取这条关键路径。
"""

from pathlib import Path
from types import SimpleNamespace


import pytest
from PIL import Image

from app.services.asset_hub.facade import AssetHubFacade


class _FakeNodeService:
    def __init__(self):
        self.created = []

    async def create(self, **kwargs):
        self.created.append(kwargs)
        return SimpleNamespace(id="node-1")


class _FakeVersionService:
    def __init__(self):
        self.created = []

    async def create(self, **kwargs):
        self.created.append(kwargs)
        return SimpleNamespace(id="version-1", version_number=1)


class _FakeRepService:
    def __init__(self):
        self.created = []

    async def create(self, **kwargs):
        self.created.append(kwargs)
        return SimpleNamespace(id="rep-1")


def _facade():
    facade = AssetHubFacade.__new__(AssetHubFacade)
    facade.node_service = _FakeNodeService()
    facade.version_service = _FakeVersionService()
    facade.rep_service = _FakeRepService()
    return facade


@pytest.mark.asyncio
async def test_imported_image_uses_real_pixels_not_metadata_size(tmp_path: Path):
    """C3：metadata 写 1024x1024，真实图 1024x1536 → 落库必须按真实像素。

    回归钉（审计第 8 条第 3 项 / 项目已知坑）：调用方上报的 metadata
    尺寸可能过时或写死，导入时若直接信任它，画布比例/缩略图/尺寸校验
    全按错的值走，且用户看不出来。
    """
    image_path = tmp_path / "portrait.png"
    Image.new("RGB", (1024, 1536), "red").save(image_path)

    facade = _facade()
    await facade.create_imported_file(
        file_path=str(image_path),
        source="test",
        asset_type="image",
        title="竖图",
        metadata={"width": 1024, "height": 1024, "size": "1024x1024"},
    )

    rep = facade.rep_service.created[0]
    assert (rep["width"], rep["height"]) == (1024, 1536), (
        f"应按真实像素 1024x1536 落库，实际 {rep['width']}x{rep['height']}"
    )


@pytest.mark.asyncio
async def test_imported_non_image_keeps_metadata_dimensions(tmp_path: Path):
    """C3 边界：非图片（PIL 读不出尺寸）不得被清成 None，保留调用方尺寸。"""
    video_path = tmp_path / "clip.mp4"
    video_path.write_bytes(b"not-an-image")

    facade = _facade()
    await facade.create_imported_file(
        file_path=str(video_path),
        source="test",
        asset_type="video",
        title="视频",
        metadata={"width": 1920, "height": 1080},
    )

    rep = facade.rep_service.created[0]
    assert (rep["width"], rep["height"]) == (1920, 1080)


def test_delete_asset_file_with_relative_path_removes_physical_file(monkeypatch, tmp_path: Path):
    """C4：相对存储路径必须按项目根解析后删除，不能留下物理文件。

    回归钉（审计第 8 条第 4 项 / 12-09 修过的坑）：删除函数内曾按进程 CWD
    解析相对路径（Docker 里 CWD=backend），拼成 backend/backend/app/storage/x.jpg，
    is_file() 恒 False → 数据库删了、文件永远留在盘上。
    """
    from app.api.v1 import assets as assets_api
    from app.services import asset_file_resolver as resolver

    # 只把「项目根」指针和允许根目录换到 tmp，保留 resolve_storage_path 真实逻辑
    monkeypatch.setattr(resolver, "project_root", lambda: tmp_path)
    monkeypatch.setattr(assets_api, "allowed_asset_roots", lambda: [tmp_path / "app" / "storage"])

    target_dir = tmp_path / "app" / "storage" / "images"
    target_dir.mkdir(parents=True)
    physical = target_dir / "generated.png"
    physical.write_bytes(b"png-bytes")

    relative_path = "app/storage/images/generated.png"
    assert resolver.resolve_storage_path(relative_path) == physical

    assets_api._delete_asset_file_if_exists(relative_path)

    assert not physical.exists(), "相对路径素材删除后物理文件必须消失"


def test_delete_asset_file_refuses_path_outside_allowed_roots(monkeypatch, tmp_path: Path):
    """C4 边界：白名单外的文件不能被删（防 .. 逃逸 / 误删用户文件）。"""
    from app.api.v1 import assets as assets_api

    outside = tmp_path / "outside" / "secret.png"
    outside.parent.mkdir(parents=True)
    outside.write_bytes(b"keep-me")
    monkeypatch.setattr(assets_api, "allowed_asset_roots", lambda: [tmp_path / "app" / "storage"])
    monkeypatch.setattr(assets_api, "is_allowed_temp_path", lambda _p: False)

    assets_api._delete_asset_file_if_exists(str(outside))

    assert outside.exists(), "白名单外的文件不得被删除"
