from __future__ import annotations

import hashlib
import os
from pathlib import Path
from typing import Any, Literal

import ifcopenshell
from ifctester import ids as ifctester_ids
from ifctester import reporter


ScoringMode = Literal["proportional", "all_or_nothing"]


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_ids_metadata(path: Path) -> dict[str, str | None]:
    ids_doc = ifctester_ids.open(str(path), validate=True)
    info = getattr(ids_doc, "info", {}) or {}
    return {
        "title": info.get("title"),
        "description": info.get("description"),
        "version": info.get("version"),
    }


def run_ids_check(
    *,
    ifc_path: str,
    ids_path: str,
    scoring_mode: ScoringMode = "proportional",
) -> dict[str, Any]:
    ifc_file_path = Path(ifc_path)
    ids_file_path = Path(ids_path)
    if not ifc_file_path.is_file():
        raise FileNotFoundError(f"IFC file not found: {ifc_file_path}")
    if not ids_file_path.is_file():
        raise FileNotFoundError(f"IDS file not found: {ids_file_path}")

    ifc_file = ifcopenshell.open(str(ifc_file_path))
    ids_doc = ifctester_ids.open(str(ids_file_path), validate=True)
    ids_doc.validate(ifc_file, filepath=str(ifc_file_path))

    json_reporter = reporter.Json(ids_doc)
    report = json_reporter.report()

    total_checks = _as_int(report.get("total_checks"))
    total_checks_pass = _as_int(report.get("total_checks_pass"))
    status = bool(report.get("status"))

    if scoring_mode == "all_or_nothing":
        score_ratio = 1.0 if status else 0.0
    elif total_checks > 0:
        score_ratio = total_checks_pass / total_checks
    else:
        score_ratio = 1.0 if status else 0.0

    return {
        "status": status,
        "scoring_mode": scoring_mode,
        "score_ratio": round(score_ratio, 4),
        "title": report.get("title") or os.path.basename(ids_path),
        "summary": {
            "total_specifications": _as_int(report.get("total_specifications")),
            "total_specifications_pass": _as_int(report.get("total_specifications_pass")),
            "total_specifications_fail": _as_int(report.get("total_specifications_fail")),
            "total_requirements": _as_int(report.get("total_requirements")),
            "total_requirements_pass": _as_int(report.get("total_requirements_pass")),
            "total_requirements_fail": _as_int(report.get("total_requirements_fail")),
            "total_checks": total_checks,
            "total_checks_pass": total_checks_pass,
            "total_checks_fail": _as_int(report.get("total_checks_fail")),
        },
        "specifications": _simplify_specifications(report),
        "failures": _flatten_failures(report),
    }


def _as_int(value: Any) -> int:
    return value if isinstance(value, int) else 0


def _flatten_failures(report: dict[str, Any], limit: int = 100) -> list[dict[str, Any]]:
    failures: list[dict[str, Any]] = []
    for spec in report.get("specifications") or []:
        if not isinstance(spec, dict):
            continue
        for req in spec.get("requirements") or []:
            if not isinstance(req, dict) or req.get("status"):
                continue
            for failed in req.get("failed_entities") or []:
                if not isinstance(failed, dict):
                    continue
                failures.append(
                    {
                        "specification": spec.get("name"),
                        "requirement": req.get("description"),
                        "reason": failed.get("reason"),
                        "class": failed.get("class"),
                        "name": failed.get("name"),
                        "global_id": failed.get("global_id"),
                        "tag": failed.get("tag"),
                    }
                )
                if len(failures) >= limit:
                    return failures
    return failures


def _simplify_specifications(report: dict[str, Any]) -> list[dict[str, Any]]:
    simplified: list[dict[str, Any]] = []
    for spec in report.get("specifications") or []:
        if not isinstance(spec, dict):
            continue
        simplified.append(
            {
                "name": spec.get("name"),
                "description": spec.get("description"),
                "status": bool(spec.get("status")),
                "total_applicable": _as_int(spec.get("total_applicable")),
                "total_applicable_pass": _as_int(spec.get("total_applicable_pass")),
                "total_applicable_fail": _as_int(spec.get("total_applicable_fail")),
                "total_checks": _as_int(spec.get("total_checks")),
                "total_checks_pass": _as_int(spec.get("total_checks_pass")),
                "total_checks_fail": _as_int(spec.get("total_checks_fail")),
                "requirements": [
                    {
                        "description": req.get("description"),
                        "status": bool(req.get("status")),
                        "total_applicable": _as_int(req.get("total_applicable")),
                        "total_pass": _as_int(req.get("total_pass")),
                        "total_fail": _as_int(req.get("total_fail")),
                    }
                    for req in spec.get("requirements") or []
                    if isinstance(req, dict)
                ],
            }
        )
    return simplified
