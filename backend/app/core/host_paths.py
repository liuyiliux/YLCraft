"""宿主机路径解析（给 Docker 容器里的「打开文件夹」用）。

## 为什么需要它

后端跑在 Docker 容器里时，看到的文件路径是容器内路径，例如：

    /app/backend/downloads/bilibili/豆&奶（一拜天地）.mp4

宿主机（Windows）上的同一个文件在：

    F:\\PycharmProjects\\YLCraft\\backend\\downloads\\bilibili\\豆&奶（一拜天地）.mp4

容器里既没有 `explorer.exe`，也无法直接打开 Windows 资源管理器，
所以「打开文件夹」只能把宿主机上的真实路径告诉用户去复制。

## 怎么从容器里知道宿主机路径

Docker Desktop（Windows / WSL2 后端）把宿主机的绑定挂载（bind mount）以 9p
文件系统挂进容器，`/proc/self/mountinfo` 里同时带着两侧信息，例如：

    1636 1600 0:89 /PycharmProjects/YLCraft/backend/downloads /app/backend/downloads
         rw,noatime - 9p F:\\134 rw,dirsync,aname=drvfs;path=F:\\;...

    ↑ mount root = 宿主机该挂载内的相对路径        ↑ 源盘符（\\134 是 '\\' 的八进制转义）

组合起来：盘符 + mount root + 容器内相对路径 = 宿主机绝对路径。
其他平台/普通 Linux bind mount 推导不出宿主机路径时返回 None，由调用方给出降级文案。
"""
from __future__ import annotations

import os
import re
from typing import Optional

_MOUNTINFO_UNESCAPE_RE = re.compile(r"\\([0-7]{3})")
_DRIVE_RE = re.compile(r"^([A-Za-z]):")


def _unescape_mountinfo(value: str) -> str:
    """还原 mountinfo 里的八进制转义（如 `\\134` → `\\`）。"""
    return _MOUNTINFO_UNESCAPE_RE.sub(lambda m: chr(int(m.group(1), 8)), value)


def resolve_host_path(
    container_path: str,
    mountinfo_path: str = "/proc/self/mountinfo",
) -> Optional[str]:
    """把容器内路径换算成 Docker Desktop Windows 宿主机的路径。

    识别不了（非绑定挂载 / 非 Docker Desktop / 文件不存在）时返回 None。
    """
    if not container_path:
        return None
    try:
        real = os.path.realpath(container_path)
    except OSError:
        real = container_path

    try:
        with open(mountinfo_path, "r", encoding="utf-8") as f:
            lines = f.readlines()
    except OSError:
        return None

    best = None  # (mountpoint_len, mountpoint, mount_root, fstype, source, superopts)
    for raw in lines:
        left, sep, right = raw.strip().partition(" - ")
        if not sep:
            continue
        fields = left.split()
        if len(fields) < 5:
            continue
        mount_root = _unescape_mountinfo(fields[3])
        mount_point = _unescape_mountinfo(fields[4])
        if not mount_point.startswith("/"):
            continue
        base = mount_point.rstrip("/")
        if real != base and not real.startswith(base + "/"):
            continue
        right_fields = right.split()
        if len(right_fields) < 2:
            continue
        fstype = right_fields[0]
        source = _unescape_mountinfo(right_fields[1])
        superopts = right_fields[2] if len(right_fields) > 2 else ""
        if best is None or len(mount_point) > best[0]:
            best = (len(mount_point), mount_point, mount_root, fstype, source, superopts)

    if best is None:
        return None
    _, mount_point, mount_root, fstype, source, superopts = best

    # 仅 Docker Desktop 的 drvfs/9p 挂载能可靠还原盘符
    if fstype != "9p":
        return None
    drive = ""
    m = _DRIVE_RE.match(source)
    if m:
        drive = m.group(1)
    else:
        m = re.search(r"(?:^|;)path=([A-Za-z]):", superopts)
        if m:
            drive = m.group(1)
    if not drive:
        return None

    rel = os.path.relpath(real, mount_point.rstrip("/") or "/")
    if rel == ".":
        rel = ""
    parts = [p for p in mount_root.split("/") if p]
    if rel and rel != ".":
        parts.extend([p for p in rel.split("/") if p and p != "."])
    return f"{drive.upper()}:\\" + "\\".join(parts)
