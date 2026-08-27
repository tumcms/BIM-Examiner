"""
Minimal in-process HTTP request metrics: no Prometheus/StatsD dependency,
just enough to answer "is the API slow right now / which route errors most"
from a JSON endpoint.

Limitation: counters live in this process's memory only. If the API ever
runs with multiple worker processes, each worker has its own independent
counters (a request landing on worker 2 doesn't show up in worker 1's
/metrics/http). Fine for the current single-process deployment; swap to
prometheus-fastapi-instrumentator (or similar, scraped by a real
multi-process-aware backend) if that changes.
"""

from __future__ import annotations

import time
from collections import defaultdict
from threading import Lock

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from app.services.metrics_reporting import stats_from_values

_START_TIME = time.time()
_lock = Lock()
_durations_ms: dict[tuple[str, str], list[float]] = defaultdict(list)
_status_counts: dict[tuple[str, str, int], int] = defaultdict(int)
_MAX_SAMPLES_PER_ROUTE = 2000


class HttpMetricsMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        started = time.perf_counter()
        status_code = 500
        response: Response | None = None
        try:
            response = await call_next(request)
            status_code = response.status_code
            return response
        finally:
            elapsed_ms = (time.perf_counter() - started) * 1000
            # Routing happens inside call_next(), so scope["route"] is only
            # populated once that has run (or raised past the matched route).
            route = request.scope.get("route")
            route_template = route.path if route is not None and getattr(route, "path", None) else request.url.path
            key = (request.method, route_template)
            with _lock:
                samples = _durations_ms[key]
                samples.append(elapsed_ms)
                if len(samples) > _MAX_SAMPLES_PER_ROUTE:
                    del samples[: len(samples) - _MAX_SAMPLES_PER_ROUTE]
                _status_counts[(request.method, route_template, status_code)] += 1


def snapshot() -> dict:
    """Return per-route request counts, latency stats, and error rate."""
    with _lock:
        durations_copy = {k: list(v) for k, v in _durations_ms.items()}
        status_copy = dict(_status_counts)

    rows = []
    for (method, route), samples in sorted(durations_copy.items()):
        statuses = {
            code: count
            for (m, r, code), count in status_copy.items()
            if m == method and r == route
        }
        total = sum(statuses.values())
        errors = sum(count for code, count in statuses.items() if code >= 500)
        rows.append(
            {
                "method": method,
                "route": route,
                "request_count": total,
                "error_count": errors,
                "error_rate": round(errors / total, 4) if total else 0.0,
                "status_counts": statuses,
                "latency_ms": stats_from_values(samples, digits=1),
            }
        )

    return {
        "process_uptime_s": round(time.time() - _START_TIME, 1),
        "routes": rows,
    }
