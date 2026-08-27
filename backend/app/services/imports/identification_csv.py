from __future__ import annotations

import csv
from io import TextIOWrapper
from sqlalchemy.orm import Session

from app.db import models

# CSV columns that hold expected GUIDs, mapped to the score keys used in the frontend.
# CSV format:  email,Space Accessibility Check,Wrong Property Set Check,
#              Door Clearance Check,Window Area Ratio Check,Space Area Check
CHECK_COLUMNS = [
    "Space Accessibility Check",
    "Wrong Property Set Check",
    "Door Clearance Check",
    "Window Area Ratio Check",
    "Space Area Check",
]


def import_identification_csv(db: Session, csv_path: str) -> tuple[int, str]:
    """
    Import the per-student expected-GUID table for Assignment 2.

    Expected CSV format (first column is the student email, remaining columns
    are the check names whose values are the expected IFC GUIDs):

        email,Space Accessibility Check,Wrong Property Set Check,...
        student@tum.de,3fa85f64-...,1abc..., ...

    Each row is stored as one IdentificationRow where:
      - ``guid``  = student email (used as the lookup key)
      - ``meta``  = dict of {check_name: expected_guid, ...}
    """
    # Delete existing rows so a re-import replaces the data cleanly.
    db.query(models.IdentificationRow).delete()
    db.flush()

    inserted = 0

    with open(csv_path, "rb") as f:
        reader = csv.DictReader(TextIOWrapper(f, encoding="utf-8-sig", newline=""))
        for row in reader:
            # The email is always the first column; tolerate a few header spellings.
            email = (
                row.get("email")
                or row.get("Email")
                or row.get("Email address")
                or next(iter(row.values()), None)
            )
            if not email or not email.strip():
                continue

            # Build {check_name: expected_guid} – skip empty / missing values.
            check_guids: dict[str, str] = {}
            for col in CHECK_COLUMNS:
                val = row.get(col, "").strip()
                if val:
                    check_guids[col] = val

            db.add(
                models.IdentificationRow(
                    guid=email.strip().lower(),   # use email as the lookup key
                    expected_topic=None,
                    expected_description=None,
                    meta=check_guids,
                )
            )
            inserted += 1

    db.commit()
    return inserted, f"Inserted {inserted} identification rows"
