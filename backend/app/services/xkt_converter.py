"""
On-demand IFC → XKT conversion using @xeokit/xeokit-convert.

XKT files are cached on disk next to the source IFC path mirror under
{DATA_DIR}/xkt_cache/. The cache entry is valid as long as the XKT is at
least as new as the IFC file, so re-importing an IFC will automatically
trigger a fresh conversion on the next viewer request.
"""

from __future__ import annotations

import asyncio
import shutil
import time
from dataclasses import dataclass
from pathlib import Path

from app.core.config import settings


@dataclass(frozen=True)
class XktConversionResult:
    path: Path
    cache_hit: bool
    elapsed_s: float


def _xkt_cache_path(ifc_path: Path) -> Path:
    """Derive a stable XKT cache path from the absolute IFC path."""
    data_root = Path(settings.data_dir).resolve()
    cache_root = data_root / "xkt_cache"

    try:
        rel = ifc_path.resolve().relative_to(data_root)
    except ValueError:
        rel = Path(ifc_path.name)

    return cache_root / rel.with_suffix(".xkt")


def get_xkt_cache_path(ifc_path: Path) -> Path:
    """Return the cache path used for the IFC's XKT conversion."""
    return _xkt_cache_path(Path(ifc_path))


def is_xkt_cache_valid(ifc_path: Path) -> bool:
    """Return True when a non-empty cached XKT exists and is fresh."""
    ifc_path = Path(ifc_path)
    if not ifc_path.is_file():
        return False

    xkt_path = _xkt_cache_path(ifc_path)
    return (
        xkt_path.is_file()
        and xkt_path.stat().st_size > 0
        and xkt_path.stat().st_mtime >= ifc_path.stat().st_mtime
    )


def _find_converter() -> str:
    """
    Find the IFC → XKT converter executable.

    The Dockerfile should provide /usr/local/bin/convert2xkt.
    """
    candidates = [
        "convert2xkt",
        "xeokit-convert",
    ]

    for name in candidates:
        path = shutil.which(name)
        if path:
            return path

    raise RuntimeError(
        "No IFC → XKT converter found. Expected 'convert2xkt' in PATH. "
        "Check Dockerfile installation and run: which convert2xkt"
    )


async def get_or_convert_xkt_with_metrics(ifc_path: Path) -> XktConversionResult:
    """
    Return the XKT path for *ifc_path*, running the converter if the cache is
    absent or stale. The result includes whether this was a cache hit and how
    long the conversion/cache lookup took.

    Raises RuntimeError on conversion failure.
    """
    start = time.perf_counter()
    ifc_path = Path(ifc_path)

    if not ifc_path.is_file():
        raise RuntimeError(f"IFC file not found: {ifc_path}")

    xkt_path = _xkt_cache_path(ifc_path)

    if is_xkt_cache_valid(ifc_path):
        return XktConversionResult(
            path=xkt_path,
            cache_hit=True,
            elapsed_s=time.perf_counter() - start,
        )

    xkt_path.parent.mkdir(parents=True, exist_ok=True)
    xkt_path.unlink(missing_ok=True)

    converter = _find_converter()

    proc = await asyncio.create_subprocess_exec(
        converter,
        "-s", str(ifc_path),
        "-o", str(xkt_path),
        "-l",
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )

    timeout_s = settings.xkt_conversion_timeout_s
    try:
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout_s)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.communicate()
        xkt_path.unlink(missing_ok=True)
        raise RuntimeError(
            f"IFC → XKT conversion timed out after {timeout_s} seconds"
        )

    stdout_text = stdout.decode(errors="replace").strip()
    stderr_text = stderr.decode(errors="replace").strip()

    if proc.returncode != 0:
        xkt_path.unlink(missing_ok=True)
        raise RuntimeError(
            f"convert2xkt failed (exit {proc.returncode}): "
            f"{stderr_text or stdout_text}"
        )

    if not xkt_path.is_file() or xkt_path.stat().st_size == 0:
        raise RuntimeError(
            "convert2xkt finished successfully but did not create a valid XKT file. "
            f"ifc_path={ifc_path} "
            f"ifc_exists={ifc_path.is_file()} "
            f"ifc_size={ifc_path.stat().st_size if ifc_path.is_file() else 'missing'} "
            f"xkt_path={xkt_path} "
            f"xkt_exists={xkt_path.is_file()} "
            f"stdout={stdout_text} "
            f"stderr={stderr_text}"
        )
    return XktConversionResult(
        path=xkt_path,
        cache_hit=False,
        elapsed_s=time.perf_counter() - start,
    )


async def get_or_convert_xkt(ifc_path: Path) -> Path:
    """
    Return the cached XKT path for *ifc_path*, running the converter if
    the cache is absent or stale.

    Raises RuntimeError on conversion failure.
    """
    return (await get_or_convert_xkt_with_metrics(ifc_path)).path


def invalidate_xkt_cache(ifc_path: Path) -> None:
    """Remove the cached XKT for *ifc_path*."""
    _xkt_cache_path(Path(ifc_path)).unlink(missing_ok=True)
