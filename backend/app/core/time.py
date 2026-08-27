from __future__ import annotations

from datetime import datetime


def now_utc_iso() -> str:
    """Return the current UTC time as a second-precision ISO8601 string with a Z suffix.

    Used for every metric timestamp so they are produced identically project-wide.
    """
    return datetime.utcnow().isoformat(timespec="seconds") + "Z"
