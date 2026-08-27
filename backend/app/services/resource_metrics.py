"""
Lightweight in-process resource measurement for CPU-heavy IFC operations
(analysis, auto-grading, IDS checking) that run inside the API process
rather than as a subprocess.

Uses psutil when available; degrades to elapsed-time-only measurement
when it isn't (e.g. not yet installed), so callers never have to branch
on availability.

Caveat: this measures the whole process's RSS, not a hard isolation of
a single request. Under concurrent load the delta can include memory
churn from other in-flight requests. It is a lightweight signal for
spotting which operations/files correlate with high memory use, not a
precise per-request profiler.
"""

from __future__ import annotations

import time
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Iterator

try:
    import psutil

    _process: "psutil.Process | None" = psutil.Process()
except Exception:  # noqa: BLE001 - psutil not installed or unsupported platform
    psutil = None  # type: ignore[assignment]
    _process = None


@dataclass
class ResourceUsage:
    elapsed_s: float = 0.0
    rss_before_mb: float | None = None
    rss_after_mb: float | None = None
    rss_delta_mb: float | None = None

    def as_dict(self) -> dict[str, float | None]:
        return {
            "elapsed_s": round(self.elapsed_s, 3),
            "rss_before_mb": self.rss_before_mb,
            "rss_after_mb": self.rss_after_mb,
            "rss_delta_mb": self.rss_delta_mb,
        }


def _rss_mb() -> float | None:
    if _process is None:
        return None
    return round(_process.memory_info().rss / (1024 * 1024), 2)


@contextmanager
def measure_resources() -> Iterator[ResourceUsage]:
    """Measure wall-clock time and process RSS delta around a block of code.

    Usage::

        with measure_resources() as usage:
            do_expensive_thing()
        usage.elapsed_s, usage.rss_delta_mb, ...
    """
    usage = ResourceUsage(rss_before_mb=_rss_mb())
    start = time.perf_counter()
    try:
        yield usage
    finally:
        usage.elapsed_s = time.perf_counter() - start
        usage.rss_after_mb = _rss_mb()
        if usage.rss_before_mb is not None and usage.rss_after_mb is not None:
            usage.rss_delta_mb = round(usage.rss_after_mb - usage.rss_before_mb, 2)
