"""
Assignment 2 – IFC variant generator service.

Workflow
--------
1. Parse the Moodle grading CSV  → build a {email: participant} dict.
2. Extract all target-type GUIDs from the base IFC file.
3. Generate unique replacement GUIDs for every student.
4. Build a mapping CSV (initial-GUID → per-student GUIDs).
5. Filter to the "error" GUIDs that will be checked  → evaluation.csv.
6. Write one IFC file per student with their personalised GUIDs.

The resulting *evaluation.csv* has the format expected by
``import_identification_csv``:

    email, Space Accessibility Check, Door Clearance Check, ...
    student@tum.de, <guid>, <guid>, ...
"""
from __future__ import annotations

import csv
import itertools
import json
import os
import random
from pathlib import Path
from typing import Optional

import ifcopenshell
import numpy as np
import pandas as pd

# IFC entity types whose GUIDs are tracked.
_IFC_TARGETS = [
    "IfcWall", "IfcDoor", "IfcWindow", "IfcSlab",
    "IfcStair", "IfcSpace", "IfcColumn",
]
_GUID_LEN = 22       # IFC GUID character length
_COEF = 1            # no extra buffer GUIDs


# ─────────────────────────────────────────────────────────────────────────────
# Student parsing
# ─────────────────────────────────────────────────────────────────────────────

def _parse_gradesheet(csv_path: str) -> dict:
    """
    Return ``{email: {Identifier, Full name, matriculation-id}}`` from a
    Moodle grading-sheet CSV.  The ``Identifier`` value is cast to *int*.
    """
    df = pd.read_csv(csv_path)
    needed = ["Email address", "Identifier", "Full name", "matriculation-id"]
    df = df[needed].copy()
    df["matriculation-id"] = df["matriculation-id"].replace({float("nan"): None})
    df["Identifier"] = (
        df["Identifier"]
        .str.replace("Participant ", "", regex=False)
        .astype(int)
    )
    df = df.fillna("")
    return df.set_index("Email address").apply(lambda r: r.to_dict(), axis=1).to_dict()


# ─────────────────────────────────────────────────────────────────────────────
# GUID generation helpers
# ─────────────────────────────────────────────────────────────────────────────

def _has_duplicates(guids: list[str]) -> bool:
    return len(guids) != len(set(guids))


def _generate_new_guids(
    initial_guids: list[str],
    student_ids: list[str],
    out_csv: str,
) -> None:
    """Write *out_csv* with rows ``[student_id, guid1, guid2, …]``."""
    n_students = len(student_ids)
    all_chars = sorted(set("".join(initial_guids)))
    pairs = ["".join(c) for c in itertools.combinations(all_chars, 2)]
    n_pairs = len(pairs)
    pairs_per_guid = _GUID_LEN // 2
    pairs_per_student = pairs_per_guid * len(initial_guids) * _COEF
    total_pairs = pairs_per_student * n_students

    chosen = np.random.choice(n_pairs, total_pairs)
    char_chunks = np.reshape(
        [pairs[i] for i in chosen],
        (n_students, len(initial_guids) * _COEF, pairs_per_guid),
    )
    # each GUID = 11 two-char chunks joined → 22 chars
    all_guids = [
        ["".join(pair_row) for pair_row in student_rows]
        for student_rows in char_chunks
    ]
    rows = sorted(
        [[sid] + guids for sid, guids in zip(student_ids, all_guids)],
        key=lambda r: r[0],
    )
    with open(out_csv, "w", newline="") as f:
        csv.writer(f).writerows(rows)


def _map_guids(ini_guids_csv: str, new_guids_csv: str, mapped_csv: str) -> None:
    """
    Combine the base-IFC GUID list with the per-student GUID table into a
    mapping DataFrame (rows = students, columns = base GUIDs).
    """
    df_ini = pd.read_csv(ini_guids_csv, index_col=None, header=None)
    df_new = pd.read_csv(new_guids_csv, index_col=None, header=None).T

    df_map = pd.concat([df_ini, df_new], axis=1, join="inner", ignore_index=True)
    df_map = df_map.rename(columns=df_map.iloc[0])
    df_map = df_map.drop(df_map.index[0])
    df_map = df_map.set_index("IfcGUID").T
    df_map.to_csv(mapped_csv, index=True)


def _extract_evaluation_guids(
    mapped_csv: str, error_guids_csv: str, evaluation_csv: str
) -> None:
    """
    Filter the full mapping to only the "error" element GUIDs and rename
    columns to human-readable check names.

    *error_guids_csv* format (one data row, columns = check names)::

        Space Accessibility Check, Door Clearance Check, ...
        <base_guid_1>, <base_guid_2>, ...
    """
    valid_df = pd.read_csv(error_guids_csv, header=0)
    valid_keys: dict[str, str] = valid_df.iloc[0].to_dict()   # {check_name: base_guid}

    mapping_df = pd.read_csv(mapped_csv, index_col=0)          # rows=students, cols=base_guids
    eval_df = mapping_df[list(valid_keys.values())].copy()
    eval_df.columns = list(valid_keys.keys())
    eval_df.to_csv(evaluation_csv, index=True)


# ─────────────────────────────────────────────────────────────────────────────
# IFC file processing
# ─────────────────────────────────────────────────────────────────────────────

def _get_all_guids(ifc_path: str, out_csv: str) -> None:
    """Write every target-entity GUID from *ifc_path* to *out_csv*."""
    model = ifcopenshell.open(ifc_path)
    guids = [
        el.GlobalId
        for ifc_type in _IFC_TARGETS
        for el in model.by_type(ifc_type)
    ]
    pd.DataFrame(guids, columns=["IfcGUID"]).to_csv(out_csv, index=False)


def _write_student_ifc(
    student_id: str,
    base_ifc: str,
    out_ifc: str,
    df_mapping: pd.DataFrame,
) -> None:
    model = ifcopenshell.open(base_ifc)
    base_guids = set(
        el.GlobalId
        for ifc_type in _IFC_TARGETS
        for el in model.by_type(ifc_type)
    )
    for base_guid in df_mapping.columns:
        if base_guid in base_guids:
            model.by_guid(base_guid).GlobalId = df_mapping.at[student_id, base_guid]
    model.write(out_ifc)


def _process_one_ifc(args: tuple) -> None:
    student_id, base_ifc, out_ifc, df_mapping = args
    _write_student_ifc(student_id, base_ifc, out_ifc, df_mapping)


# ─────────────────────────────────────────────────────────────────────────────
# Public entry point
# ─────────────────────────────────────────────────────────────────────────────

def generate_assign2_ifcs(
    gradesheet_csv_path: str,
    ini_ifc_path: str,
    error_guids_csv_path: str,
    output_dir: str,
    random_seed: int = 2024,
) -> tuple[str, str]:
    """
    Generate per-student IFC variants for Assignment 2.

    Parameters
    ----------
    gradesheet_csv_path:
        Moodle grading-sheet CSV (Assignment 2).
    ini_ifc_path:
        Base IFC file that contains the planted errors.
    error_guids_csv_path:
        CSV with one data row mapping check-names → base GUIDs, e.g.::

            Space Accessibility Check, Door Clearance Check, ...
            <base_guid_1>, <base_guid_2>, ...

    output_dir:
        Directory where generated IFC files and intermediate CSVs are stored.
    random_seed:
        Seed for reproducibility.

    Returns
    -------
    (evaluation_csv_path, log_text)
        *evaluation_csv_path* can be fed directly to
        ``import_identification_csv``.
    """
    random.seed(random_seed)
    np.random.seed(random_seed)

    out = Path(output_dir)
    ifc_out_dir = out / "ifc_variants"
    ifc_out_dir.mkdir(parents=True, exist_ok=True)

    ini_guids_csv   = str(out / "ini_ifc_guids.csv")
    new_guids_csv   = str(out / "new_variation_guids.csv")
    mapped_csv      = str(out / "map_ini_new_guids.csv")
    evaluation_csv  = str(out / "evaluation.csv")

    # 1. Parse students
    participants = _parse_gradesheet(gradesheet_csv_path)
    student_ids = list(participants.keys())
    n_students = len(student_ids)

    # 2. Extract all target GUIDs from base IFC
    _get_all_guids(ini_ifc_path, ini_guids_csv)

    with open(ini_guids_csv, newline="") as f:
        reader = csv.reader(f)
        csv_data = list(reader)
    ini_guids = [row[0] for row in csv_data[1:]]   # skip header

    # 3. Generate new GUIDs (one set per student)
    _generate_new_guids(ini_guids, student_ids, new_guids_csv)

    # 4. Build mapping table
    _map_guids(ini_guids_csv, new_guids_csv, mapped_csv)

    # 5. Extract evaluation GUIDs (only the error-check columns)
    _extract_evaluation_guids(mapped_csv, error_guids_csv_path, evaluation_csv)

    # 6. Write per-student IFC files.
    # Sequential loop avoids fork-in-multithreaded-process deadlocks that
    # occur when multiprocessing.Pool is used inside a FastAPI/ASGI worker.
    df_mapping = pd.read_csv(mapped_csv, index_col=0)
    args = [
        (
            sid,
            ini_ifc_path,
            str(ifc_out_dir / f"{sid}.ifc"),
            df_mapping,
        )
        for sid in df_mapping.index
    ]
    for arg in args:
        _process_one_ifc(arg)

    log = (
        f"Participants parsed: {n_students}\n"
        f"IFC variants written: {len(args)}\n"
        f"Evaluation CSV: {evaluation_csv}"
    )
    return evaluation_csv, log
