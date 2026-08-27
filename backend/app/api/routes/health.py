from fastapi import APIRouter

from app.core import http_metrics

router = APIRouter(tags=["health"])


@router.get("/health")
def health():
    return {"status": "ok"}


@router.get("/metrics/http")
def http_request_metrics():
    """Per-route request count, latency stats (mean/median/p95), and error rate.

    In-process only — see app/core/http_metrics.py for the single-worker
    caveat. Not a Prometheus endpoint; returns plain JSON.
    """
    return http_metrics.snapshot()
