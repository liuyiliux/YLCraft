"""木偶动图合成：前端逐帧渲染的 PNG 帧 → GIF / WebP / MP4。

复用 `services/image/motion_gif.py` 的产物指纹（`output_revision`）与 ffmpeg 链路，
但帧序列直接来自前端渲染结果，不经过多格图切片。
"""
from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Sequence

from PIL import Image

from app.services.image.motion_gif import output_revision

logger = logging.getLogger("ylcraft.puppet_motion.composer")

#: 输出长边上限：动图是发抖音/小红书的，540 长边足够清晰且体积可控。
MAX_OUTPUT_WIDTH = 540

#: 帧数上限：2 秒 × 30fps = 60，留足余量；防止误传超大帧包打爆内存。
MAX_FRAMES = 240


def _resize_frames(frames: Sequence[Image.Image], max_width: int) -> list[Image.Image]:
    resized: list[Image.Image] = []
    for frame in frames:
        rgb = frame.convert("RGB")
        longest = max(rgb.size)
        if longest > max_width:
            scale = max_width / longest
            rgb = rgb.resize(
                (max(1, round(rgb.width * scale)), max(1, round(rgb.height * scale))),
                Image.LANCZOS,
            )
        resized.append(rgb)
    return resized


async def compose_frames(
    frames: Sequence[Image.Image],
    output_dir: Path,
    *,
    fps: int = 24,
    max_width: int = MAX_OUTPUT_WIDTH,
    write_webp: bool = True,
    write_mp4: bool = True,
) -> dict[str, Any]:
    """把帧序列合成为循环动图，返回产物路径与体积摘要。"""
    if not frames:
        raise ValueError("没有可合成的帧")
    if len(frames) > MAX_FRAMES:
        raise ValueError(f"帧数过多：{len(frames)}（上限 {MAX_FRAMES}）")

    output_dir.mkdir(parents=True, exist_ok=True)
    scaled = _resize_frames(frames, max_width)
    duration_ms = max(20, int(round(1000 / max(1, fps))))
    durations = [duration_ms] * len(scaled)

    # GIF：共享调色板（从中间帧取），避免逐帧各自量化导致闪色
    gif_path = output_dir / "animation.gif"
    palette = scaled[len(scaled) // 2].quantize(colors=255)
    p_frames = [f.quantize(palette=palette, dither=Image.FLOYDSTEINBERG) for f in scaled]
    first, *rest = p_frames
    first.save(
        gif_path,
        save_all=True,
        append_images=rest,
        duration=durations,
        loop=0,
        optimize=True,
        disposal=2,
    )

    webp_path: Path | None = None
    if write_webp:
        webp_path = output_dir / "animation.webp"
        first_rgb, *rest_rgb = scaled
        first_rgb.save(
            webp_path,
            save_all=True,
            append_images=rest_rgb,
            duration=durations,
            loop=0,
            quality=82,
            method=4,
        )

    mp4_path: Path | None = None
    mp4_skipped_reason = ""
    if write_mp4:
        mp4_path = output_dir / "animation.mp4"
        mp4_skipped_reason = await _export_mp4(scaled, mp4_path, fps)

    revision = output_revision(gif_path, webp_path, mp4_path)

    result = {
        "frames": len(scaled),
        "fps": fps,
        "output_size": list(scaled[0].size),
        "duration_ms": duration_ms,
        "gif_path": str(gif_path),
        "webp_path": str(webp_path) if webp_path else "",
        "mp4_path": str(mp4_path) if mp4_path else "",
        "mp4_skipped_reason": mp4_skipped_reason,
        "revision": revision,
    }
    logger.info(
        "[puppet] composed frames=%s size=%s mp4=%s rev=%s",
        result["frames"], result["output_size"], bool(mp4_path), revision,
    )
    return result


async def _export_mp4(frames: Sequence[Image.Image], path: Path, fps: int) -> str:
    """导出 MP4，失败不拖垮 GIF（返回非空为跳过原因）。"""
    from app.core.ffmpeg import get_ffmpeg_service

    service = get_ffmpeg_service()
    frames_dir = path.parent / "_mp4_frames"
    frames_dir.mkdir(parents=True, exist_ok=True)
    try:
        width, height = frames[0].size
        for index, frame in enumerate(frames, 1):
            img = frame.convert("RGB")
            if img.size != (width, height):
                img = img.resize((width, height), Image.LANCZOS)
            img.save(frames_dir / f"frame_{index:04d}.jpg", format="JPEG", quality=92)
        await service.images_to_video(
            frames_dir=frames_dir,
            output_path=path,
            fps=max(1, fps),
        )
    except Exception as exc:  # noqa: BLE001 - MP4 可选产物
        logger.warning("[puppet] MP4 导出失败: %s", exc)
        path.unlink(missing_ok=True)
        text = str(exc)
        if "ffmpeg" in text.lower() and ("No such file" in text or "not found" in text.lower()):
            return "当前后端环境未安装 ffmpeg，MP4 未生成（GIF / WebP 可用）"
        return f"MP4 导出异常：{exc}"
    finally:
        for leftover in frames_dir.glob("*.jpg"):
            leftover.unlink(missing_ok=True)
        try:
            frames_dir.rmdir()
        except OSError:
            pass
    return ""
