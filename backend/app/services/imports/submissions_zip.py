from __future__ import annotations

import re
import zipfile
from pathlib import Path
from sqlalchemy.orm import Session

from app.db import models
from app.services.submission_metrics import update_submission_performance_meta
from app.services.storage import extract_zip, guess_primary_file

BCF_SUFFIXES = [".bcfzip", ".bcf"]
RENDERING_SUFFIXES = [".jpg", ".jpeg"]
RENDERING_KINDS = ["interior", "exterior", "overview"]


def _scan_renderings(folder: Path) -> dict[str, str | None]:
    found: dict[str, str | None] = {kind: None for kind in RENDERING_KINDS}
    for path in folder.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in RENDERING_SUFFIXES:
            continue
        stem = path.stem.strip().lower()
        if stem in found and found[stem] is None:
            found[stem] = str(path)
    return found


def _find_renderings(folder: Path) -> dict[str, str | None]:
    """Locate Interior/Exterior/Overview.jpg (case-insensitive) inside *folder*.

    Students submit a single ZIP containing the three images. Moodle's bulk
    "download all submissions" export leaves that per-student ZIP unpacked
    inside the per-student folder, so if no loose images are found, unzip any
    nested .zip file(s) in place and scan those too.
    """
    found = _scan_renderings(folder)
    if all(found.values()):
        return found

    # Snapshot the candidate zips before extracting anything — extracting
    # creates new directories under `folder`, and since some student zips
    # are double-suffixed (e.g. "Name_Assignment3.zip.zip"), Path.stem only
    # strips one ".zip", leaving an extraction folder that *itself* ends in
    # ".zip". A lazy rglob() would then walk into its own freshly-created
    # output and try to open that directory as a zip file.
    nested_zips = [p for p in folder.rglob("*.zip") if p.is_file()]

    for nested_zip in nested_zips:
        extract_to = nested_zip.parent / f"_extracted_{nested_zip.stem}_dir"
        if not extract_to.exists():
            try:
                with zipfile.ZipFile(nested_zip, "r") as zf:
                    zf.extractall(extract_to)
            except (zipfile.BadZipFile, OSError):
                continue

        nested_found = _scan_renderings(extract_to)
        for kind, path in nested_found.items():
            if found[kind] is None and path is not None:
                found[kind] = path

        if all(found.values()):
            break

    return found


# ---------------------------------------------------------------------------
# Helpers for Moodle folder-name parsing
# ---------------------------------------------------------------------------

def _participant_number(identifier: str | None) -> str | None:
    """Extract the numeric part from a Moodle identifier.

    'Participant 12345678' -> '12345678'
    '12345678'             -> '12345678'
    None / ''              -> None
    """
    if not identifier:
        return None
    m = re.search(r"\d+", identifier)
    return m.group() if m else None


def _folder_participant_number(folder_name: str) -> str | None:
    """Extract participant number from a Moodle submission folder name.

    Handles two formats:
    1. Underscore-separated (classic Moodle):
         'Full Name_12345678_assignsubmission_file_'
       → first pure-digit segment after the first underscore.
    2. Hyphen-separated (newer Moodle bulk-download):
         'CourseName-Submission Assignment 2-3816960'
       → last hyphen-separated segment when it is all digits.
    """
    # Format 1: underscore-separated
    if "_" in folder_name:
        parts = folder_name.split("_")
        for part in parts[1:]:
            if part.isdigit():
                return part

    # Format 2: hyphen-separated – take the last segment
    last_segment = folder_name.rsplit("-", 1)[-1].strip()
    if last_segment.isdigit():
        return last_segment

    return None


def _match_folder(
    folder: Path,
    subs: list,
    student_map: dict,
) -> object:
    """Return the Submission that corresponds to a Moodle submission folder.

    Strategy:
    1. Match the numeric participant ID in the folder name against
       submission_id stored in the DB (e.g. 'Participant 12345678').
    2. Fallback: case-insensitive full-name match on the prefix before the
       first underscore.
    """
    folder_pid = _folder_participant_number(folder.name)

    if folder_pid:
        for sub in subs:
            if _participant_number(sub.submission_id) == folder_pid:
                return sub

    # Fallback: name match
    folder_name_part = folder.name.split("_")[0].strip().lower()
    if folder_name_part:
        for sub in subs:
            st = student_map.get(sub.student_id)
            if st and st.full_name.strip().lower() == folder_name_part:
                return sub

    return None


# ---------------------------------------------------------------------------
# Main entry point
# ---------------------------------------------------------------------------

def index_submissions_zip(
    db: Session, assignment_no: int, zip_path: str, target_dir: str
) -> tuple[int, str]:
    """Extract a Moodle submissions ZIP and map each per-student folder to the
    corresponding Submission row, then record the path to the primary IFC / BCF
    file inside that folder.

    Moodle produces one sub-directory per student:
        Full Name_participantId_assignsubmission_file_/
            model.ifc   (or model.bcfzip)

    The participantId in the folder name matches the number embedded in the
    'Identifier' column of the Moodle grading sheet (stored as submission_id).
    """
    zip_p = Path(zip_path)
    target = Path(target_dir)
    extract_zip(zip_p, target)

    subs = (
        db.query(models.Submission)
        .filter(models.Submission.assignment_no == assignment_no)
        .all()
    )

    # Eager-load students so we can do name matching without N+1 queries
    student_ids = {s.student_id for s in subs}
    student_map = {
        st.id: st
        for st in db.query(models.Student)
        .filter(models.Student.id.in_(student_ids))
        .all()
    }

    log_lines: list[str] = []
    updated = 0

    top_dirs = [d for d in target.iterdir() if d.is_dir()]

    if top_dirs:
        # Moodle per-student folder layout
        for folder in sorted(top_dirs):
            sub = _match_folder(folder, subs, student_map)
            if sub is None:
                log_lines.append(f"  [skip] no DB match for folder: {folder.name}")
                continue

            st = student_map.get(sub.student_id)
            st_label = st.full_name if st else f"student#{sub.student_id}"

            sub.original_archive_path = str(zip_p)
            sub.extracted_dir = str(folder)

            if assignment_no == 1:
                ifc = guess_primary_file(folder, [".ifc"])
                sub.ifc_path = str(ifc) if ifc else None
                if ifc:
                    update_submission_performance_meta(sub)
                log_lines.append(
                    f"  OK {st_label}: {ifc.name if ifc else '(no .ifc found)'}"
                )
            elif assignment_no == 2:
                bcf = guess_primary_file(folder, BCF_SUFFIXES)
                sub.bcfzip_path = str(bcf) if bcf else None
                log_lines.append(
                    f"  OK {st_label}: {bcf.name if bcf else '(no .bcf/.bcfzip found)'}"
                )
            elif assignment_no == 3:
                renderings = _find_renderings(folder)
                meta = dict(sub.index_meta or {})
                meta["renderings"] = renderings
                sub.index_meta = meta
                missing = [k for k, v in renderings.items() if not v]
                log_lines.append(
                    f"  OK {st_label}: "
                    + (
                        "Interior/Exterior/Overview found"
                        if not missing
                        else f"missing {', '.join(missing)}"
                    )
                )
            else:
                log_lines.append(f"  OK {st_label}: {folder.name}")

            updated += 1

    else:
        # Flat ZIP (no sub-directories)
        # Best effort: assign the same single file to all unlinked submissions.
        for sub in subs:
            if sub.extracted_dir:
                continue
            sub.original_archive_path = str(zip_p)
            sub.extracted_dir = str(target)
            if assignment_no == 1:
                ifc = guess_primary_file(target, [".ifc"])
                sub.ifc_path = str(ifc) if ifc else None
                if ifc:
                    update_submission_performance_meta(sub)
            elif assignment_no == 2:
                bcf = guess_primary_file(target, BCF_SUFFIXES)
                sub.bcfzip_path = str(bcf) if bcf else None
            elif assignment_no == 3:
                meta = dict(sub.index_meta or {})
                meta["renderings"] = _find_renderings(target)
                sub.index_meta = meta
            updated += 1
        log_lines.append(f"Flat ZIP - updated {updated} submissions (no per-student folders found)")

    db.commit()

    summary = f"Matched {updated} / {len(subs)} submissions"
    return updated, summary + "\n" + "\n".join(log_lines)
