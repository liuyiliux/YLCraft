"""「打开文件夹」在 Docker 容器里的宿主机路径换算回归测试（2026-12-17）。"""
from __future__ import annotations

import asyncio

import pytest
from fastapi import HTTPException

from app.core.host_paths import resolve_host_path

# 真实格式摘录（Docker Desktop Windows，9p drvfs 绑定挂载）
_MOUNTINFO = (
    "1636 1600 0:89 /PycharmProjects/YLCraft/backend/downloads "
    "/app/backend/downloads rw,noatime - 9p F:\\134 "
    "rw,dirsync,aname=drvfs;path=F:\\;uid=0;gid=0;metadata;"
    "symlinkroot=/mnt/host/,mmap,access=client,msize=65536,trans=fd,rfd=4,wfd=4\n"
    "1630 1600 0:88 / / rw,noatime - overlay overlay rw,lowerdir=/var/lib/docker\n"
)


def test_resolve_host_path_windows_bind_mount(tmp_path):
    mi = tmp_path / "mountinfo"
    mi.write_text(_MOUNTINFO, encoding="utf-8")
    host = resolve_host_path(
        "/app/backend/downloads/bilibili/豆&奶（一拜天地）.mp4",
        mountinfo_path=str(mi),
    )
    assert host == "F:\\PycharmProjects\\YLCraft\\backend\\downloads\\bilibili\\豆&奶（一拜天地）.mp4"


def test_resolve_host_path_mount_root_itself(tmp_path):
    mi = tmp_path / "mountinfo"
    mi.write_text(_MOUNTINFO, encoding="utf-8")
    host = resolve_host_path("/app/backend/downloads", mountinfo_path=str(mi))
    assert host == "F:\\PycharmProjects\\YLCraft\\backend\\downloads"


def test_resolve_host_path_non_drvfs_returns_none(tmp_path):
    mi = tmp_path / "mountinfo"
    mi.write_text(_MOUNTINFO, encoding="utf-8")
    assert resolve_host_path("/etc/hostname", mountinfo_path=str(mi)) is None


def test_resolve_host_path_missing_mountinfo_returns_none(tmp_path):
    assert resolve_host_path("/app/backend/downloads/a.mp4", mountinfo_path=str(tmp_path / "nope")) is None


def test_open_folder_in_container_returns_readable_400(monkeypatch):
    """容器里不能弹资源管理器：返回 400（不是 500）+ 宿主机路径，前端才能显示。"""
    from app.api.v1 import download as download_mod
    import app.core.host_paths as host_paths

    monkeypatch.setattr(download_mod.sys, "platform", "linux")
    monkeypatch.delenv("DISPLAY", raising=False)
    monkeypatch.delenv("WAYLAND_DISPLAY", raising=False)
    monkeypatch.setattr(
        host_paths,
        "resolve_host_path",
        lambda p: "F:\\PycharmProjects\\YLCraft\\backend\\downloads\\demo\\猫.mp4",
    )
    with pytest.raises(HTTPException) as ei:
        asyncio.run(download_mod.open_folder({"file_path": __file__}))
    err = ei.value
    assert err.status_code == 400
    assert "Docker" in err.detail and "F:\\PycharmProjects" in err.detail
    assert "demo\\猫.mp4" in err.detail


def test_open_folder_missing_file_is_404(monkeypatch):
    from app.api.v1 import download as download_mod

    with pytest.raises(HTTPException) as ei:
        asyncio.run(download_mod.open_folder({"file_path": "/no/such/file.mp4"}))
    assert ei.value.status_code == 404
