from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from fastapi.testclient import TestClient

from app.api.v1 import assets as assets_api
from app.core.user_auth import AuthenticatedPrincipal
from app.db.models.asset_hub import AssetNode, AssetType


class _FakeService:
    def __init__(self, session=None, legacy_asset=None):
        self.session = session or SimpleNamespace()
        self.legacy_asset = legacy_asset

    async def get_by_id(self, asset_id: str):
        if self.legacy_asset and self.legacy_asset.id == asset_id:
            return self.legacy_asset
        return None

    async def list_assets(self, **_kwargs):
        return ([self.legacy_asset] if self.legacy_asset else []), 1 if self.legacy_asset else 0


def _assets_test_client(service):
    app = FastAPI()
    app.include_router(assets_api.router, prefix="/api/v1/assets")

    async def override_asset_service():
        return service

    app.dependency_overrides[assets_api.get_asset_session] = override_asset_service
    # Uploads and asset mutations require a credential; tests that assert on
    # upload behavior supply a session principal here so they keep exercising
    # the real route instead of the auth rejection path.
    user_principal = AuthenticatedPrincipal(user=SimpleNamespace(id="test-user"))
    app.dependency_overrides[assets_api.get_authenticated_principal] = lambda: user_principal
    app.dependency_overrides[assets_api.get_authenticated_principal_optional] = lambda: user_principal
    return TestClient(app)


@pytest.mark.asyncio
async def test_asset_hub_card_supports_downloaded_text_assets(monkeypatch, tmp_path):
    text_file = tmp_path / "novel.txt"
    text_file.write_text("content", encoding="utf-8")
    now = datetime.utcnow()
    node = SimpleNamespace(
        id="hub-node-1",
        name="测试小说",
        asset_type=AssetType.TEXT,
        metadata_json={
            "source": "novel_download",
            "source_url": "https://example.test/book",
            "author": "作者",
        },
        tags_json=["novel"],
        thumbnail_url="",
        created_at=now,
        updated_at=now,
    )
    version = SimpleNamespace(
        id="hub-version-1",
        version_number=1,
        prompt_used="",
        model_used="",
        params_json={},
        lineage_json={"source": "novel_download"},
        created_at=now,
    )
    rep = SimpleNamespace(
        id="hub-rep-1",
        file_path=str(text_file),
        mime_type="text/plain",
        file_size=text_file.stat().st_size,
        width=None,
        height=None,
        duration=None,
    )

    class FakeVersionService:
        def __init__(self, _session):
            pass

        async def get_latest_version(self, _node_id):
            return version

    class FakeRepresentationService:
        def __init__(self, _session):
            pass

        async def get_primary(self, _version_id):
            return rep

    monkeypatch.setattr(assets_api, "AssetVersionService", FakeVersionService)
    monkeypatch.setattr(assets_api, "AssetRepresentationService", FakeRepresentationService)

    card = await assets_api._asset_hub_card(_FakeService(), node, include_metadata=True)

    assert card["type"] == "text"
    assert card["source_type"] == "novel_download"
    assert card["source_url"] == "https://example.test/book"
    assert card["author"] == "作者"
    assert card["file_path"] == str(text_file)


@pytest.mark.asyncio
async def test_soft_delete_asset_hub_node_marks_legacy_asset_deleted(monkeypatch):
    node = SimpleNamespace(
        id="hub-node-1",
        metadata_json={"legacy_asset_id": "legacy-1"},
        updated_at=datetime.utcnow(),
    )

    class FakeSession:
        def __init__(self):
            self.added = []
            self.committed = False

        async def get(self, model, asset_id):
            if model is AssetNode and asset_id == node.id:
                return node
            return None

        def add(self, obj):
            self.added.append(obj)

        async def commit(self):
            self.committed = True

    async def fake_primary(_service, asset_id):
        assert asset_id == node.id
        return node, SimpleNamespace(id="version"), SimpleNamespace(file_path="")

    session = FakeSession()
    monkeypatch.setattr(assets_api, "_get_asset_hub_primary", fake_primary)

    deleted = await assets_api._soft_delete_asset_hub_node(
        session,
        node.id,
        mode="soft",
    )

    assert deleted is True
    assert session.committed is True
    assert node.metadata_json["status"] == "DELETED"
    assert node.metadata_json["deleted_at"]


def test_assets_api_serves_asset_hub_list_detail_thumbnail_and_download(monkeypatch, tmp_path):
    hub_file = tmp_path / "hub-image.png"
    hub_file.write_bytes(b"png-bytes")
    hub_card = {
        "id": "hub-node-1",
        "type": "image",
        "title": "Hub Image",
        "platform": "asset_hub",
        "author": "Asset Hub",
        "status": "READY",
        "source_type": "ai_generated",
        "source_url": "/api/v1/assets/download?path=hub-image.png",
        "cover_url": str(hub_file),
        "thumbnail_url": str(hub_file),
        "tags": ["ai-generated"],
        "created_at": "2026-06-30 10:00:00",
        "updated_at": "2026-06-30 10:00:00",
        "downloaded_at": "2026-06-30 10:00:00",
        "duration": 0,
        "width": 1,
        "height": 1,
        "file_size": len(b"png-bytes"),
        "resolution": "1x1",
        "metadata": {"asset_hub": True},
    }
    rep = SimpleNamespace(file_path=str(hub_file), mime_type="image/png")

    async def fake_list_hub_cards(*_args, **_kwargs):
        return [hub_card], 1

    async def fake_hub_card(_service, asset_id, include_metadata=True):
        return hub_card if asset_id == "hub-node-1" else None

    async def fake_hub_primary(_service, asset_id):
        if asset_id == "hub-node-1":
            return SimpleNamespace(thumbnail_url=str(hub_file)), SimpleNamespace(id="version"), rep
        return None

    async def fake_fetch_image(image_source: str, platform: str = ""):
        assert image_source == str(hub_file)
        return Response(content=b"thumb", media_type="image/png")

    monkeypatch.setattr(assets_api, "_list_asset_hub_cards", fake_list_hub_cards)
    monkeypatch.setattr(assets_api, "_get_asset_hub_card", fake_hub_card)
    monkeypatch.setattr(assets_api, "_get_asset_hub_primary", fake_hub_primary)
    monkeypatch.setattr(assets_api, "_resolve_asset_file_path", lambda value: Path(value))
    monkeypatch.setattr(assets_api, "_fetch_image", fake_fetch_image)

    with _assets_test_client(_FakeService()) as client:
        list_response = client.get("/api/v1/assets")
        detail_response = client.get("/api/v1/assets/hub-node-1")
        thumbnail_response = client.get("/api/v1/assets/hub-node-1/thumbnail")
        download_response = client.get("/api/v1/assets/hub-node-1/download")

    assert list_response.status_code == 200
    assert list_response.json()["data"][0]["id"] == "hub-node-1"
    assert detail_response.status_code == 200
    assert detail_response.json()["data"]["metadata"]["asset_hub"] is True
    assert thumbnail_response.status_code == 200
    assert thumbnail_response.content == b"thumb"
    assert download_response.status_code == 200
    assert download_response.content == b"png-bytes"


def test_list_model_sidecar_files_lists_obj_mtl_and_texture(tmp_path):
    (tmp_path / "model.obj").write_bytes(b"obj")
    (tmp_path / "material.mtl").write_bytes(b"mtl")
    (tmp_path / "tex.png").write_bytes(b"png")

    files = assets_api._list_model_sidecar_files(str(tmp_path / "model.obj"), "asset-1")
    assert {f["name"] for f in files} == {"model.obj", "material.mtl", "tex.png"}
    assert {f["url"] for f in files} == {
        "/api/v1/assets/asset-1/files/model.obj",
        "/api/v1/assets/asset-1/files/material.mtl",
        "/api/v1/assets/asset-1/files/tex.png",
    }


def test_list_model_sidecar_files_empty_for_single_file(tmp_path):
    (tmp_path / "model.glb").write_bytes(b"glb")
    assert assets_api._list_model_sidecar_files(str(tmp_path / "model.glb"), "asset-1") == []


def test_assets_api_serves_model_sidecar_files(monkeypatch, tmp_path):
    obj = tmp_path / "model.obj"
    obj.write_bytes(b"obj-bytes")
    (tmp_path / "material.mtl").write_bytes(b"mtl-bytes")
    rep = SimpleNamespace(file_path=str(obj), mime_type="text/plain")

    async def fake_hub_primary(_service, asset_id):
        if asset_id == "hub-model-1":
            return SimpleNamespace(), SimpleNamespace(id="version"), rep
        return None

    monkeypatch.setattr(assets_api, "_get_asset_hub_primary", fake_hub_primary)
    monkeypatch.setattr(assets_api, "_resolve_asset_file_path", lambda value: Path(value))

    with _assets_test_client(_FakeService()) as client:
        ok = client.get("/api/v1/assets/hub-model-1/files/material.mtl")
        missing = client.get("/api/v1/assets/hub-model-1/files/nope.mtl")

    assert ok.status_code == 200
    assert ok.content == b"mtl-bytes"
    assert missing.status_code == 404


def test_assets_api_upload_model3d_zip(monkeypatch, tmp_path):
    import io
    import zipfile

    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, "w") as archive:
        archive.writestr("model.obj", b"obj-bytes")
        archive.writestr("material.mtl", b"mtl-bytes")
        archive.writestr("tex.png", b"png-bytes")
    zip_bytes = zip_buf.getvalue()

    captured: dict = {}

    class FakeFacade:
        def __init__(self, session):
            self.session = session

        async def create_imported_file(self, **kwargs):
            captured.update(kwargs)
            return SimpleNamespace(node_id="uploaded-model-1")

    monkeypatch.setattr(assets_api, "AssetHubFacade", FakeFacade)
    monkeypatch.setattr(assets_api, "_model3d_upload_dir", lambda: tmp_path)

    with _assets_test_client(_FakeService()) as client:
        resp = client.post(
            "/api/v1/assets/upload-model3d",
            files={"file": ("model.zip", zip_bytes, "application/zip")},
            data={"title": "Test Model"},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["success"] is True
    assert body["asset_id"] == "uploaded-model-1"
    assert captured["file_path"].endswith("model.obj")
    assert captured["asset_type"] == AssetType.THREE_D_MODEL
    assert captured["title"] == "Test Model"


def test_assets_api_upload_model3d_rejects_missing_model(monkeypatch, tmp_path):
    import io
    import zipfile

    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, "w") as archive:
        archive.writestr("notes.txt", b"no model here")
    zip_bytes = zip_buf.getvalue()

    monkeypatch.setattr(assets_api, "_model3d_upload_dir", lambda: tmp_path)

    with _assets_test_client(_FakeService()) as client:
        resp = client.post(
            "/api/v1/assets/upload-model3d",
            files={"file": ("bad.zip", zip_bytes, "application/zip")},
        )

    assert resp.status_code == 400


def test_assets_api_upload_generic_image(monkeypatch, tmp_path):
    captured: dict = {}

    class FakeFacade:
        def __init__(self, session):
            self.session = session

        async def create_imported_file(self, **kwargs):
            captured.update(kwargs)
            return SimpleNamespace(node_id="uploaded-img-1")

    monkeypatch.setattr(assets_api, "AssetHubFacade", FakeFacade)
    monkeypatch.setattr(assets_api, "_upload_assets_dir", lambda: tmp_path)

    with _assets_test_client(_FakeService()) as client:
        resp = client.post(
            "/api/v1/assets/upload",
            files={"file": ("photo.png", b"png-bytes", "image/png")},
            data={"title": "My Photo"},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["success"] is True
    assert body["asset_id"] == "uploaded-img-1"
    assert captured["asset_type"] == AssetType.IMAGE
    assert captured["title"] == "My Photo"


def test_assets_api_upload_video_sets_first_frame_thumbnail(monkeypatch, tmp_path):
    captured: dict = {}

    class FakeFacade:
        def __init__(self, session):
            self.session = session

        async def create_imported_file(self, **kwargs):
            captured.update(kwargs)
            return SimpleNamespace(node_id="uploaded-vid-1")

    monkeypatch.setattr(assets_api, "AssetHubFacade", FakeFacade)
    monkeypatch.setattr(assets_api, "_upload_assets_dir", lambda: tmp_path)

    async def fake_thumb(video_path):
        return str(tmp_path / "thumb.jpg")

    monkeypatch.setattr(assets_api, "_video_thumbnail_file", fake_thumb)

    with _assets_test_client(_FakeService()) as client:
        resp = client.post(
            "/api/v1/assets/upload",
            files={"file": ("clip.mp4", b"video-bytes", "video/mp4")},
        )

    assert resp.status_code == 200
    assert captured["asset_type"] == AssetType.VIDEO
    assert captured["thumbnail_url"] == str(tmp_path / "thumb.jpg")


def test_delete_asset_file_if_exists_skips_missing_and_deletes_existing(monkeypatch, tmp_path):
    monkeypatch.setattr(assets_api, "allowed_asset_roots", lambda: [tmp_path])

    # 文件已不存在时不抛错（回归：之前会 404「文件不存在」导致删不掉）
    missing = tmp_path / "already-gone.glb"
    assets_api._delete_asset_file_if_exists(str(missing))

    # 文件存在时正常删除
    existing = tmp_path / "model.glb"
    existing.write_bytes(b"glb")
    assets_api._delete_asset_file_if_exists(str(existing))
    assert not existing.exists()


def test_assets_api_no_longer_serves_legacy_fallback_assets():
    with _assets_test_client(_FakeService()) as client:
        detail_response = client.get("/api/v1/assets/legacy-1")
        download_response = client.get("/api/v1/assets/legacy-1/download")

    assert detail_response.status_code == 404
    assert download_response.status_code == 404


@pytest.mark.asyncio
async def test_project_asset_context_reads_all_asset_hub_metadata_layers():
    card = {
        "metadata": {
            "node_metadata": {"project_id": "project-node", "content_type": "novel_body"},
            "lineage": {"project_title": "不应覆盖节点项目", "role": "text"},
            "ai_params": {"chapter_number": 3, "content_version": 2},
        }
    }

    assert assets_api._project_asset_context(card) == {
        "project_id": "project-node",
        "project_title": "不应覆盖节点项目",
        "asset_role": "text",
        "source_stage": "novel_body",
        "content_id": "",
        "content_version": 2,
        "chapter_number": 3,
    }


def test_assets_api_passes_project_filters_to_asset_hub(monkeypatch):
    captured = {}

    async def fake_list_hub_cards(*_args, **kwargs):
        captured.update(kwargs)
        # 2026-12-11：原来返回 []（单个空列表），而真实实现返回 (cards, total) 二元组。
        # 之前这个错误被「查询失败也返回空列表」的静默吞异常掩盖，测试看似通过；
        # B1 修掉假成功后它才暴露成 502。这里按真实契约返回二元组。
        return [], 0

    monkeypatch.setattr(assets_api, "_list_asset_hub_cards", fake_list_hub_cards)

    with _assets_test_client(_FakeService()) as client:
        response = client.get(
            "/api/v1/assets?project_id=project-1&asset_role=text&source_stage=novel_body"
        )

    assert response.status_code == 200
    assert captured["project_id"] == "project-1"
    assert captured["asset_role"] == "text"
    assert captured["source_stage"] == "novel_body"


def test_project_text_asset_defaults_to_text_role_when_link_is_not_loaded():
    context = assets_api._project_asset_context({
        "type": "text",
        "metadata": {
            "node_metadata": {"project_id": "project-1", "content_type": "script"},
        },
    })

    assert context["asset_role"] == "text"
    assert context["source_stage"] == "script"


@pytest.mark.asyncio
async def test_asset_hub_list_without_type_uses_one_global_page(monkeypatch):
    """无类型且无后置过滤：只做一次跨类型分页，不按 13 个 AssetType 各查一遍。"""
    calls = {"all": 0, "nodes": 0}

    class FakeNodeService:
        def __init__(self, _session):
            pass

        async def list_all_types(self, **kwargs):
            calls["all"] += 1
            assert kwargs["page"] == 1
            assert kwargs["page_size"] == 24
            assert kwargs["require_renderable"] is True
            return [], 0

        async def list_nodes(self, **_kwargs):
            calls["nodes"] += 1
            return [], 0

    monkeypatch.setattr(assets_api, "AssetNodeService", FakeNodeService)

    cards, total = await assets_api._list_asset_hub_cards(
        SimpleNamespace(), page=1, page_size=24
    )

    assert cards == []
    assert total == 0
    assert calls == {"all": 1, "nodes": 0}


@pytest.mark.asyncio
async def test_asset_hub_list_with_post_filter_uses_single_multi_type_query(monkeypatch):
    """有后置过滤时，候选阶段必须覆盖所有类型且一次查完。

    原实现按类型逐个调 `list_nodes` 并在 Python 合并，类型越多 SQL 往返越多；
    2026-12-12 改为 `asset_type IN (...)` 一条查询。这条测试钉住两件事：
    1. 只发一条查询（不能退化成逐类型查询）；
    2. 候选仍从第 1 页开始、page_size = page*page_size —— 否则 Python 过滤后
       会缺数据（这正是原测试要防的「过滤前先截断全局第一页」）。
    """
    calls = []

    class FakeNodeService:
        def __init__(self, _session):
            pass

        async def list_all_types(self, **_kwargs):
            raise AssertionError("post-filtered request must not use the global fast path")

        async def list_nodes(self, **kwargs):
            calls.append(kwargs)
            assert kwargs["require_renderable"] is True
            return [], 0

    monkeypatch.setattr(assets_api, "AssetNodeService", FakeNodeService)

    cards, total = await assets_api._list_asset_hub_cards(
        SimpleNamespace(), platform="asset_hub", page=2, page_size=24
    )

    assert cards == []
    assert total == 0
    assert len(calls) == 1, f"应当只发一条多类型查询，实际 {len(calls)} 条"
    assert "asset_type" not in calls[0], "多类型分支应使用 asset_types 而非单个 asset_type"
    assert set(calls[0]["asset_types"]) == set(AssetType), "候选必须覆盖所有类型"
    assert calls[0]["page"] == 1, "候选必须从第 1 页取，不能被 page 截断"
    assert calls[0]["page_size"] == 2 * 24, "候选量应等于 page*page_size"


@pytest.mark.asyncio
async def test_asset_hub_list_excludes_unrenderable_nodes_before_pagination(monkeypatch):
    """分页条件必须和卡片口径一致，不能等组装阶段再跳过无版本/无表示的节点。"""
    calls = []

    class FakeNodeService:
        def __init__(self, _session):
            pass

        async def list_all_types(self, **kwargs):
            calls.append(kwargs)
            return [], 0

    monkeypatch.setattr(assets_api, "AssetNodeService", FakeNodeService)

    cards, total = await assets_api._list_asset_hub_cards(
        SimpleNamespace(), page=3, page_size=24
    )

    assert cards == []
    assert total == 0
    assert calls[0]["require_renderable"] is True
    assert calls[0]["page"] == 3


@pytest.mark.asyncio
async def test_asset_hub_list_failure_returns_502_not_empty_success(monkeypatch):
    """素材列表查询失败必须报错，不能伪装成「空素材库 + success」。

    回归钉（审计第 8 条第 1 项）：原来 except 里返回 `([], 0) + success=True`，
    用户看到的是「素材库空了」，而 DB 超时 / 连接池耗尽 / SQL 错误全都不可见。
    """
    async def _boom(*_args, **_kwargs):
        raise RuntimeError("connection pool exhausted")

    monkeypatch.setattr(assets_api, "_list_asset_hub_cards", _boom)

    with pytest.raises(HTTPException) as exc_info:
        await assets_api.list_assets(
            session=SimpleNamespace(),
            asset_type=None,
            platform=None,
            source_type=None,
            project_id=None,
            asset_role=None,
            source_stage=None,
            status=None,
            search=None,
            tags=None,
            sort_by="created_at",
            sort_order="desc",
            page=1,
            page_size=20,
            # D2：匿名请求在入口直接返回空列表，不到查询层；这里要走到爆炸点，
            # 所以带上登录主体。
            principal=AuthenticatedPrincipal(user=SimpleNamespace(id="test-user")),
        )

    assert exc_info.value.status_code == 502
    assert "素材列表查询失败" in exc_info.value.detail


@pytest.mark.asyncio
async def test_multi_type_deep_page_candidates_are_capped(monkeypatch):
    """多类型深分页候选量必须有硬上限，不能 page*page_size 线性放大。

    回归钉（审计第 1/8 条第 2 项）：`page=100 & page_size=100` 原本要拉
    10000 条/类型，单个请求就能打爆 DB 与内存。
    """
    seen: list[int] = []

    class FakeNodeService:
        def __init__(self, _session):
            pass

        async def list_nodes(self, **kwargs):
            seen.append(kwargs["page_size"])
            return [], 0

    monkeypatch.setattr(assets_api, "AssetNodeService", FakeNodeService)

    # platform 触发 post-filter，走多类型候选分支（而非全局快路径）
    cards, total = await assets_api._list_asset_hub_cards(
        SimpleNamespace(), platform="asset_hub", page=100, page_size=100
    )

    assert cards == []
    assert total == 0
    assert seen, "多类型分支应当按类型各查一次"
    assert max(seen) == 2000, f"候选量应被截到 2000，实际 {max(seen)}"


@pytest.mark.asyncio
async def test_asset_hub_list_pushes_equivalent_filters_into_sql(monkeypatch):
    """平台 / 项目 / 来源阶段必须下沉到 SQL（card_filters）。

    回归钉：这三项能和 Python 逐字等价表达（已用真实数据逐个 platform 值验证
    28/28 一致），下沉后候选量在 SQL 阶段就缩小；若退回只在 Python 过滤，
    深页又会按 page*page_size 拉全量候选。
    """
    calls = []

    class FakeNodeService:
        def __init__(self, _session):
            pass

        async def list_nodes(self, **kwargs):
            calls.append(kwargs)
            return [], 0

    monkeypatch.setattr(assets_api, "AssetNodeService", FakeNodeService)

    await assets_api._list_asset_hub_cards(
        SimpleNamespace(),
        asset_type="image",
        status="ready",
        platform="canvas_image_transform",
        project_id="proj-1",
        source_stage="storyboard",
        page=1,
        page_size=24,
    )

    assert len(calls) == 1
    card_filters = calls[0]["card_filters"]
    assert card_filters["status"] == "ready"
    assert card_filters["platform"] == "canvas_image_transform"
    assert card_filters["project_id"] == "proj-1"
    assert card_filters["source_stage"] == "storyboard"
