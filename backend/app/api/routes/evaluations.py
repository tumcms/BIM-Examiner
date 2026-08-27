import csv
import io
import math
import re
import textwrap
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.deps import db_dep
from app.data.builtin_rulesets import list_builtin_rulesets
from app.db import models
from app.schemas.evaluation import EvaluationOut, EvaluationUpsert, EvaluationSummary
from app.services.bcf_checker import extract_bcf_topics
from app.services.model_checker import analyze_ifc, auto_grade_assignment1
from app.services.submission_metrics import update_submission_performance_meta

router = APIRouter(prefix="/evaluations", tags=["evaluations"])


_A2_TITLE_TO_SCORE_KEY: dict[str, str] = {
    "Space Accessibility Check": "space_access_guid",
    "Wrong Property Set Check": "property_set_guid",
    "Door Clearance Check": "door_clearance_guid",
    "Window Area Ratio Check": "window_ratio_guid",
    "Space Area Check": "space_area_guid",
}


class SimplePdf:
    """Small styled PDF writer using built-in PDF fonts."""

    def __init__(self) -> None:
        self._pages: list[list[str]] = [[]]
        self._page_w = 595
        self._page_h = 842
        self._margin = 36
        self._content_w = self._page_w - 2 * self._margin
        self._y = 806

    def add_blank(self, height: float = 10) -> None:
        self._y -= height
        self._ensure_space(1)

    def add_heading(self, text: str) -> None:
        self._ensure_space(34)
        self.add_blank(8)
        self._text(self._margin, self._y, text.upper(), size=11, bold=True)
        self._y -= 13
        self._line(self._margin, self._y, self._margin + self._content_w, self._y, (0.86, 0.89, 0.93))
        self._y -= 12

    def add_line(self, text: object = "", indent: int = 0) -> None:
        x = self._margin + indent
        max_chars = max(30, int((self._content_w - indent) / 5.4))
        lines = textwrap.wrap(_pdf_text(text), width=max_chars) or [""]
        self._ensure_space(len(lines) * 13 + 2)
        for line in lines:
            self._text(x, self._y, line, size=9, color=(0.10, 0.16, 0.25))
            self._y -= 13

    def add_kv(self, key: str, value: object) -> None:
        self._ensure_space(16)
        self._text(self._margin, self._y, f"{key}:", size=8.5, color=(0.38, 0.45, 0.55))
        self._text(self._margin + 100, self._y, _display(value), size=8.5, color=(0.05, 0.09, 0.16))
        self._y -= 14

    def add_header(
        self,
        student: models.Student,
        assignment_no: int,
        total_score: float,
        max_score: float,
    ) -> None:
        self._ensure_space(82)
        self._rect(
            self._margin,
            self._y - 38,
            self._content_w,
            42,
            fill=(0.94, 0.97, 1.0),
            stroke=(0.81, 0.87, 0.94),
        )
        self._text(self._margin + 14, self._y - 16, student.full_name, size=12, bold=True)
        x = self._margin + 14 + min(220, len(student.full_name) * 6.5)
        if student.matriculation_id:
            self._text(x, self._y - 16, f"Matr. {student.matriculation_id}", size=8, color=(0.38, 0.45, 0.55))
            x += 82
        if student.email:
            self._text(x, self._y - 16, student.email, size=8, color=(0.38, 0.45, 0.55))
        self._pill(self._margin + self._content_w - 118, self._y - 26, f"A{assignment_no}", selected=True)
        self._pill(
            self._margin + self._content_w - 76,
            self._y - 26,
            f"{_score(total_score)} / {_score(max_score)} pts",
            selected=False,
            width=66,
        )
        self._y -= 60

    def add_tabs(self, assignment_no: int) -> None:
        self._ensure_space(30)
        labels = ["Assignment 1", "Assignment 2", "Assignment 3"]
        x = self._margin
        for index, label in enumerate(labels, start=1):
            color = (0.10, 0.36, 0.95) if index == assignment_no else (0.23, 0.29, 0.36)
            self._text(x + 10, self._y, label, size=9, color=color)
            if index == assignment_no:
                self._line(x, self._y - 9, x + 104, self._y - 9, (0.10, 0.36, 0.95), width=2)
            x += 112
        self._y -= 22

    def add_toolbar(self, labels: list[str]) -> None:
        self._ensure_space(48)
        self._rect(self._margin, self._y - 38, self._content_w, 42, fill=(0.99, 1.0, 1.0), stroke=(0.85, 0.88, 0.92))
        x = self._margin + 12
        for index, label in enumerate(labels):
            selected = index == 0
            width = max(72, len(label) * 5.8 + 24)
            self._button(x, self._y - 25, label, width=width, selected=selected)
            x += width + 8
        self._y -= 54

    def add_research_row(self, suitability: object, reason_code: object) -> None:
        self._ensure_space(54)
        self._text(self._margin, self._y, "Research dataset suitability", size=9, bold=True)
        self._text(
            self._margin,
            self._y - 14,
            "Label whether this Assignment 1 submission can be used in research datasets.",
            size=8,
            color=(0.38, 0.45, 0.55),
        )
        self._text(self._margin + 330, self._y, f"Suitability  {_display(suitability)}", size=8, color=(0.23, 0.29, 0.36))
        self._text(self._margin + 330, self._y - 18, f"Reason code  {_display(reason_code)}", size=8, color=(0.23, 0.29, 0.36))
        self._y -= 46

    def add_auto_notes(self, notes: list[tuple[str, str, bool]]) -> None:
        if not notes:
            return
        row_h = 24
        self._ensure_space(row_h * len(notes) + 10)
        for label, note, ok in notes:
            fill = (0.92, 0.98, 0.94) if ok else (1.0, 0.97, 0.88)
            stroke = (0.76, 0.91, 0.81) if ok else (0.95, 0.86, 0.62)
            self._rect(self._margin, self._y - row_h + 4, self._content_w, row_h, fill=fill, stroke=stroke)
            self._text(self._margin + 8, self._y - 11, label, size=8, color=(0.05, 0.09, 0.16))
            self._text(self._margin + 134, self._y - 11, note, size=8, color=(0.05, 0.09, 0.16))
            self._y -= row_h
        self._y -= 8

    def add_rule_row(
        self,
        label: str,
        description: str,
        awarded: object,
        max_score: float,
        auto_gradable: bool = False,
    ) -> None:
        options = _score_options(max_score)
        desc_lines = textwrap.wrap(_pdf_text(description), width=92) or [""]
        row_h = max(34, 18 + len(desc_lines[:3]) * 10)
        self._ensure_space(row_h + 6)
        y_top = self._y
        self._text(self._margin + 2, y_top - 12, label, size=8.5, bold=True)
        if auto_gradable:
            self._pill(self._margin + 2 + min(230, len(label) * 5.3 + 8), y_top - 21, "auto", selected=False, width=24, green=True)
        for i, line in enumerate(desc_lines[:3]):
            self._text(self._margin + 2, y_top - 25 - i * 10, line, size=7.5, color=(0.38, 0.45, 0.55))
        x = self._margin + self._content_w - 6
        for option in reversed(options):
            selected = abs(_float_or_zero(awarded) - option) < 0.001
            label_text = _score(option)
            w = max(22, len(label_text) * 5 + 16)
            x -= w
            self._score_chip(x, y_top - 25, label_text, width=w, selected=selected)
            x -= 4
        self._line(self._margin, self._y - row_h, self._margin + self._content_w, self._y - row_h, (0.91, 0.93, 0.95))
        self._y -= row_h

    def add_custom_header(self, title: str, awarded: float, max_score: float) -> None:
        self._ensure_space(36)
        self._line(self._margin, self._y, self._margin + self._content_w, self._y, (0.86, 0.89, 0.93), width=1)
        self._y -= 18
        self._text(self._margin + 2, self._y, title.upper(), size=9, bold=True)
        self._text(
            self._margin + self._content_w - 62,
            self._y,
            f"{_score(awarded)} / {_score(max_score)} pts",
            size=8,
            color=(0.38, 0.45, 0.55),
        )
        self._y -= 18

    def add_comment(self, comment: str) -> None:
        self.add_heading("Reviewer Comment")
        lines = textwrap.wrap(_pdf_text(comment), width=100) or [""]
        box_h = max(48, 18 + len(lines) * 11)
        self._ensure_space(box_h + 8)
        self._rect(self._margin, self._y - box_h, self._content_w, box_h, fill=(1, 1, 1), stroke=(0.82, 0.86, 0.91))
        y = self._y - 15
        for line in lines:
            self._text(self._margin + 10, y, line, size=8, color=(0.23, 0.29, 0.36))
            y -= 11
        self._y -= box_h + 8

    def render(self) -> bytes:
        objects: list[bytes] = []

        def add_obj(body: bytes) -> int:
            objects.append(body)
            return len(objects)

        font_regular_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
        font_bold_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
        font_mono_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>")
        page_ids: list[int] = []
        content_ids: list[int] = []
        for commands in self._pages:
            content = "\n".join(commands).encode("latin-1", errors="replace")
            content_id = add_obj(
                b"<< /Length "
                + str(len(content)).encode("ascii")
                + b" >>\nstream\n"
                + content
                + b"\nendstream"
            )
            content_ids.append(content_id)
            page_ids.append(0)

        pages_id = len(objects) + len(page_ids) + 1
        for index, content_id in enumerate(content_ids):
            page_body = (
                f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 {self._page_w} {self._page_h}] "
                "/Resources << /Font << "
                f"/F1 {font_regular_id} 0 R /F2 {font_bold_id} 0 R /F3 {font_mono_id} 0 R "
                ">> >> "
                f"/Contents {content_id} 0 R >>"
            ).encode("ascii")
            page_ids[index] = add_obj(page_body)

        kids = " ".join(f"{page_id} 0 R" for page_id in page_ids)
        pages_id = add_obj(
            f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii")
        )
        catalog_id = add_obj(f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("ascii"))

        buffer = io.BytesIO()
        buffer.write(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets = [0]
        for number, body in enumerate(objects, start=1):
            offsets.append(buffer.tell())
            buffer.write(f"{number} 0 obj\n".encode("ascii"))
            buffer.write(body)
            buffer.write(b"\nendobj\n")
        xref_offset = buffer.tell()
        buffer.write(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
        buffer.write(b"0000000000 65535 f \n")
        for offset in offsets[1:]:
            buffer.write(f"{offset:010d} 00000 n \n".encode("ascii"))
        buffer.write(
            (
                "trailer\n"
                f"<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
                "startxref\n"
                f"{xref_offset}\n"
                "%%EOF\n"
            ).encode("ascii")
        )
        return buffer.getvalue()

    def _ensure_space(self, height: float) -> None:
        if self._y - height < 42:
            self._pages.append([])
            self._y = 806

    def _cmd(self, command: str) -> None:
        self._pages[-1].append(command)

    def _text(
        self,
        x: float,
        y: float,
        text: object,
        size: float = 9,
        color: tuple[float, float, float] = (0.05, 0.09, 0.16),
        bold: bool = False,
        mono: bool = False,
    ) -> None:
        font = "F3" if mono else "F2" if bold else "F1"
        self._cmd(
            f"BT {color[0]:.3f} {color[1]:.3f} {color[2]:.3f} rg "
            f"/{font} {size:.2f} Tf {x:.2f} {y:.2f} Td ({_pdf_escape(text)}) Tj ET"
        )

    def _rect(
        self,
        x: float,
        y: float,
        w: float,
        h: float,
        fill: tuple[float, float, float],
        stroke: tuple[float, float, float] | None = None,
    ) -> None:
        if stroke:
            self._cmd(
                f"q {fill[0]:.3f} {fill[1]:.3f} {fill[2]:.3f} rg "
                f"{stroke[0]:.3f} {stroke[1]:.3f} {stroke[2]:.3f} RG "
                f"{x:.2f} {y:.2f} {w:.2f} {h:.2f} re B Q"
            )
        else:
            self._cmd(f"q {fill[0]:.3f} {fill[1]:.3f} {fill[2]:.3f} rg {x:.2f} {y:.2f} {w:.2f} {h:.2f} re f Q")

    def _line(
        self,
        x1: float,
        y1: float,
        x2: float,
        y2: float,
        color: tuple[float, float, float],
        width: float = 0.6,
    ) -> None:
        self._cmd(f"q {color[0]:.3f} {color[1]:.3f} {color[2]:.3f} RG {width:.2f} w {x1:.2f} {y1:.2f} m {x2:.2f} {y2:.2f} l S Q")

    def _pill(
        self,
        x: float,
        y: float,
        text: str,
        selected: bool,
        width: float = 34,
        green: bool = False,
    ) -> None:
        fill = (0.05, 0.54, 0.24) if selected else (0.86, 0.92, 1.0) if not green else (0.86, 0.98, 0.90)
        color = (1, 1, 1) if selected else (0.10, 0.36, 0.95) if not green else (0.04, 0.49, 0.22)
        self._rect(x, y, width, 16, fill=fill, stroke=None)
        self._text(x + 6, y + 5, text, size=7, color=color, bold=True)

    def _button(self, x: float, y: float, text: str, width: float, selected: bool) -> None:
        fill = (0.10, 0.36, 0.95) if selected else (1, 1, 1)
        stroke = (0.10, 0.36, 0.95) if selected else (0.82, 0.86, 0.91)
        color = (1, 1, 1) if selected else (0.05, 0.09, 0.16)
        self._rect(x, y, width, 24, fill=fill, stroke=stroke)
        self._text(x + 10, y + 8, text, size=8, color=color, bold=True)

    def _score_chip(self, x: float, y: float, text: str, width: float, selected: bool) -> None:
        fill = (0.05, 0.54, 0.24) if selected else (1, 1, 1)
        stroke = None if selected else (0.82, 0.86, 0.91)
        color = (1, 1, 1) if selected else (0.05, 0.09, 0.16)
        self._rect(x, y, width, 20, fill=fill, stroke=stroke)
        self._text(x + 8, y + 6, text, size=8, color=color, bold=True)


def _pdf_text(value: object) -> str:
    text = "" if value is None else str(value)
    replacements = {
        "\u2013": "-",
        "\u2014": "-",
        "\u2192": "->",
        "\u2026": "...",
        "\u00b2": "2",
        "\u00a0": " ",
    }
    for source, target in replacements.items():
        text = text.replace(source, target)
    return text.encode("latin-1", errors="replace").decode("latin-1")


def _pdf_escape(value: object) -> str:
    text = _pdf_text(value)
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _page_stream(lines: list[str]) -> bytes:
    commands = ["BT", "/F1 10 Tf", "13 TL", "48 796 Td"]
    for line in lines:
        commands.append(f"({_pdf_escape(line)}) Tj")
        commands.append("T*")
    commands.append("ET")
    return "\n".join(commands).encode("latin-1", errors="replace")


def _display(value: object) -> str:
    if value is None or value == "":
        return "-"
    if isinstance(value, float):
        if math.isfinite(value):
            return f"{value:.2f}".rstrip("0").rstrip(".")
        return "-"
    return str(value)


def _score(value: object) -> str:
    try:
        return f"{float(value):.1f}".rstrip("0").rstrip(".")
    except (TypeError, ValueError):
        return _display(value)



def _float_or_zero(value: object) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def _score_options(max_score: float) -> list[float]:
    max_value = max(0.0, float(max_score or 0))
    if max_value == 0:
        return [0.0]
    steps = [round(index * 0.5, 1) for index in range(int(max_value / 0.5) + 1)]
    if not steps or abs(steps[-1] - max_value) > 0.001:
        steps.append(round(max_value, 1))
    return steps


def _safe_filename(value: object) -> str:
    text = _pdf_text(value).strip().lower()
    text = re.sub(r"[^a-z0-9._-]+", "_", text)
    return text.strip("._") or "student"


def _submission_for_evaluation(
    db: Session,
    student_id: int,
    assignment_no: int,
) -> models.Submission | None:
    return (
        db.query(models.Submission)
        .filter(
            models.Submission.student_id == student_id,
            models.Submission.assignment_no == assignment_no,
        )
        .first()
    )


def _a2_bcf_auto_grade(
    db: Session,
    student: models.Student,
    sub: models.Submission,
) -> dict:
    if not sub.bcfzip_path:
        return {"status": "skipped", "message": "No BCF file associated with this submission."}
    bcf_path = Path(sub.bcfzip_path)
    if not bcf_path.is_file():
        return {"status": "skipped", "message": "BCF file not found on disk."}
    if not student.email:
        return {"status": "skipped", "message": "Student email missing; identification row cannot be matched."}

    id_row = (
        db.query(models.IdentificationRow)
        .filter(models.IdentificationRow.guid == student.email.strip().lower())
        .first()
    )
    if not id_row:
        return {
            "status": "missing_identification",
            **{score_key: 0 for score_key in _A2_TITLE_TO_SCORE_KEY.values()},
            "details": {},
        }

    topics = extract_bcf_topics(str(bcf_path))
    title_to_guids = {topic["title"]: topic.get("ifc_guids", []) for topic in topics}
    expected_guids: dict[str, str] = id_row.meta or {}
    scores: dict[str, float] = {}
    details: dict[str, dict] = {}
    for check_name, score_key in _A2_TITLE_TO_SCORE_KEY.items():
        expected = expected_guids.get(check_name, "")
        found_guids = title_to_guids.get(check_name, [])
        matched = bool(expected and expected in found_guids)
        scores[score_key] = 1 if matched else 0
        details[check_name] = {
            "expected_guid": expected or None,
            "found_guids": found_guids,
            "matched": matched,
        }
    return {"status": "ok", **scores, "details": details}


def _auto_notes_for_rules(
    criteria: list[dict[str, object]],
    auto_grade: dict | None,
) -> list[tuple[str, str, bool]]:
    if not auto_grade or not isinstance(auto_grade.get("notes"), dict):
        return []
    notes = auto_grade["notes"]
    rows: list[tuple[str, str, bool]] = []
    for criterion in criteria:
        key = str(criterion.get("key") or "")
        if not criterion.get("auto_gradable") or key not in notes:
            continue
        max_score = _float_or_zero(criterion.get("max_score"))
        awarded = _float_or_zero(auto_grade.get(key))
        rows.append((str(criterion.get("label") or key), str(notes[key]), awarded >= max_score))
    return rows


def _add_rule_scores(
    pdf: SimplePdf,
    ev: models.Evaluation,
    assignment_no: int,
    auto_grade: dict | None = None,
) -> None:
    criteria = _criteria_for_evaluation(ev, assignment_no)
    data = ev.data if isinstance(ev.data, dict) else {}
    if not criteria:
        pdf.add_heading("Active Rules")
        pdf.add_line("No active rules are available for this saved evaluation.")
        return

    pdf.add_auto_notes(_auto_notes_for_rules(criteria, auto_grade))

    previous_ruleset_id = None
    for criterion in criteria:
        ruleset_id = str(criterion.get("ruleset_id") or "")
        ruleset_name = str(criterion.get("ruleset_name") or "Ruleset")
        ruleset_source = str(criterion.get("ruleset_source") or "builtin")
        if ruleset_id != previous_ruleset_id:
            previous_ruleset_id = ruleset_id
            if ruleset_source == "custom":
                keys_for_group = [str(c.get("key")) for c in criteria if c.get("ruleset_id") == ruleset_id]
                awarded = sum(_float_or_zero(data.get(key)) for key in keys_for_group)
                max_score = sum(_float_or_zero(c.get("max_score")) for c in criteria if c.get("ruleset_id") == ruleset_id)
                pdf.add_custom_header(f"Custom: {ruleset_name}", awarded, max_score)

        key = str(criterion["key"])
        pdf.add_rule_row(
            label=str(criterion.get("label") or key),
            description=str(criterion.get("description") or ""),
            awarded=data.get(key, 0),
            max_score=_float_or_zero(criterion.get("max_score")),
            auto_gradable=bool(criterion.get("auto_gradable")),
        )


def _run_ifc_auto_grade(sub: models.Submission | None) -> dict | None:
    if not sub or not sub.ifc_path:
        return None
    ifc_path = Path(sub.ifc_path)
    if not ifc_path.is_file():
        return {"_error": "IFC file not found on disk."}
    try:
        return auto_grade_assignment1(str(ifc_path))
    except Exception as exc:  # noqa: BLE001
        return {"_error": f"Auto grading failed: {exc}"}


def _add_ifc_auto_grade(
    pdf: SimplePdf,
    sub: models.Submission | None,
    result: dict | None = None,
) -> None:
    pdf.add_heading("Auto IFC Grading")
    if not sub or not sub.ifc_path:
        pdf.add_line("No IFC file associated with this submission.")
        return
    result = result if result is not None else _run_ifc_auto_grade(sub)
    if not result:
        pdf.add_line("No IFC auto grading result available.")
        return
    if result.get("_error"):
        pdf.add_line(result["_error"])
        return

    notes = result.get("notes", {})
    for key, value in result.items():
        if key == "notes":
            continue
        note = notes.get(key) if isinstance(notes, dict) else None
        suffix = f" - {note}" if note else ""
        pdf.add_line(f"{key}: {_score(value)}{suffix}")


def _add_bcf_auto_grade(
    pdf: SimplePdf,
    db: Session,
    student: models.Student,
    sub: models.Submission | None,
    assignment_no: int,
) -> None:
    if assignment_no != 2:
        return
    pdf.add_heading("Assignment 2 BCF Auto Grading")
    if not sub:
        pdf.add_line("No submission found.")
        return
    try:
        result = _a2_bcf_auto_grade(db, student, sub)
    except Exception as exc:  # noqa: BLE001
        pdf.add_line(f"BCF auto grading failed: {exc}")
        return

    status = result.get("status")
    if status and status != "ok":
        pdf.add_line(result.get("message") or status)
    for key, value in result.items():
        if key in {"status", "message", "details"}:
            continue
        pdf.add_line(f"{key}: {_score(value)}")
    details = result.get("details")
    if isinstance(details, dict) and details:
        pdf.add_line("GUID matching details:")
        for title, detail in details.items():
            if not isinstance(detail, dict):
                continue
            expected = detail.get("expected_guid") or "-"
            found = ", ".join(detail.get("found_guids") or []) or "-"
            matched = "matched" if detail.get("matched") else "not matched"
            pdf.add_line(f"{title}: {matched}; expected {expected}; found {found}", indent=2)


def _spatial_lines(node: object, depth: int = 0, max_depth: int = 4) -> list[str]:
    if not isinstance(node, dict) or depth > max_depth:
        return []
    label = node.get("label") or "Node"
    name = node.get("name") or ""
    line = f"{'  ' * depth}{label}{f' - {name}' if name else ''}"
    lines = [line]
    children = node.get("children") or []
    if isinstance(children, list):
        for child in children[:12]:
            lines.extend(_spatial_lines(child, depth + 1, max_depth))
        if len(children) > 12:
            lines.append(f"{'  ' * (depth + 1)}... {len(children) - 12} more")
    return lines


def _add_ifc_analysis(pdf: SimplePdf, sub: models.Submission | None) -> None:
    pdf.add_heading("IFC Analysis")
    if not sub or not sub.ifc_path:
        pdf.add_line("No IFC file associated with this submission.")
        return
    ifc_path = Path(sub.ifc_path)
    if not ifc_path.is_file():
        pdf.add_line("IFC file not found on disk.")
        return

    try:
        analysis = analyze_ifc(str(ifc_path))
    except Exception as exc:  # noqa: BLE001
        pdf.add_line(f"IFC analysis failed: {exc}")
        return

    pdf.add_kv("Project", analysis.get("project_name"))
    pdf.add_kv("IFC version", analysis.get("ifc_version"))

    products = analysis.get("products") or {}
    if isinstance(products, dict) and products:
        pdf.add_line("Products:")
        for key, value in sorted(products.items(), key=lambda item: str(item[0])):
            pdf.add_line(f"{key}: {value}", indent=2)

    spaces = analysis.get("spaces") or []
    if isinstance(spaces, list):
        missing_area = sum(1 for space in spaces if isinstance(space, dict) and not space.get("has_area"))
        missing_name = sum(
            1
            for space in spaces
            if isinstance(space, dict) and not space.get("has_meaningful_name")
        )
        pdf.add_line(f"Spaces: {len(spaces)} total, {missing_area} missing area, {missing_name} missing meaningful name")
        for space in spaces[:80]:
            if not isinstance(space, dict):
                continue
            name = space.get("name") or "-"
            desc = space.get("description") or "-"
            area = _score(space.get("area"))
            flags = []
            if not space.get("has_area"):
                flags.append("missing area")
            if not space.get("has_meaningful_name"):
                flags.append("weak name")
            suffix = f" ({', '.join(flags)})" if flags else ""
            pdf.add_line(f"{name} | {desc} | {area} m2{suffix}", indent=2)
        if len(spaces) > 80:
            pdf.add_line(f"... {len(spaces) - 80} more spaces omitted", indent=2)

    storeys = analysis.get("storeys") or []
    if isinstance(storeys, list) and storeys:
        pdf.add_line("Storeys:")
        for storey in storeys:
            if not isinstance(storey, dict):
                continue
            pdf.add_line(
                f"{storey.get('name') or '-'} | elevation {_display(storey.get('elevation'))}",
                indent=2,
            )

    categories = analysis.get("object_categories") or []
    if isinstance(categories, list) and categories:
        pdf.add_line("Object categories:")
        for category in categories:
            if not isinstance(category, dict):
                continue
            status = "pass" if category.get("passes") else "check"
            pdf.add_line(
                f"{category.get('label') or category.get('key')}: "
                f"{category.get('instances', 0)} instances, "
                f"{category.get('type_count', 0)} types ({status})",
                indent=2,
            )

    spatial = analysis.get("spatial_breakdown")
    if spatial:
        pdf.add_line("Spatial breakdown:")
        for line in _spatial_lines(spatial):
            pdf.add_line(line, indent=2)


def _build_evaluation_pdf(
    db: Session,
    ev: models.Evaluation,
    student: models.Student,
    sub: models.Submission | None,
) -> bytes:
    pdf = SimplePdf()
    max_score = _ruleset_max_grade(ev.ruleset_snapshot, ev.assignment_no)
    ifc_auto_grade = _run_ifc_auto_grade(sub) if ev.assignment_no == 1 else None

    pdf.add_header(student, ev.assignment_no, ev.total_score, max_score)
    pdf.add_tabs(ev.assignment_no)
    toolbar = ["Run IFC Auto-Check", "View IFC Analysis"] if ev.assignment_no == 1 else ["Load BCF Topics"] if ev.assignment_no == 2 else []
    if toolbar:
        pdf.add_toolbar(toolbar)
    if ev.assignment_no == 1:
        pdf.add_research_row(ev.research_suitability or "Not labeled", ev.research_reason_code or "No reason code")

    _add_rule_scores(pdf, ev, ev.assignment_no, ifc_auto_grade)
    pdf.add_heading("Evaluation Metadata")
    pdf.add_kv("Generated", datetime.utcnow().strftime("%Y-%m-%d %H:%M UTC"))
    pdf.add_kv("Submission ID", sub.submission_id if sub else None)
    pdf.add_kv("Model file", _submission_model_file(sub))
    pdf.add_kv("Last saved", _format_csv_datetime(ev.updated_at))
    if ev.comment:
        pdf.add_comment(ev.comment)
    _add_ifc_auto_grade(pdf, sub, ifc_auto_grade)
    _add_bcf_auto_grade(pdf, db, student, sub, ev.assignment_no)
    _add_ifc_analysis(pdf, sub)
    return pdf.render()


def _format_csv_score(value: object) -> str:
    if value is None:
        return ""
    try:
        return f"{float(value):.2f}"
    except (TypeError, ValueError):
        return str(value)


def _format_csv_datetime(value) -> str:
    if value is None:
        return "-"
    return value.strftime("%Y-%m-%d %H:%M:%S")


def _submission_status(sub: models.Submission | None) -> str:
    if sub and (
        sub.ifc_path
        or sub.bcfzip_path
        or sub.original_archive_path
        or sub.extracted_dir
    ):
        return "Submitted for grading"
    return "No submission -  - "


def _ruleset_max_grade(ruleset_snapshot: dict | None, assignment_no: int) -> float:
    snapshot = ruleset_snapshot or {}
    rulesets = snapshot.get("rulesets")
    if not isinstance(rulesets, list) or not rulesets:
        rulesets = [
            ruleset
            for ruleset in list_builtin_rulesets()
            if ruleset.get("assignmentNo") == assignment_no
        ]

    total = 0.0
    for ruleset in rulesets:
        if not isinstance(ruleset, dict):
            continue
        disabled = set(ruleset.get("disabledChecks") or [])
        checks = ruleset.get("checks") or []
        for check in checks:
            if not isinstance(check, dict) or check.get("key") in disabled:
                continue
            total += float(check.get("maxScore") or 0)
    return total


def _rulesets_for_export(ruleset_snapshot: dict | None, assignment_no: int) -> list[dict]:
    snapshot = ruleset_snapshot or {}
    rulesets = snapshot.get("rulesets")
    if isinstance(rulesets, list) and rulesets:
        return [ruleset for ruleset in rulesets if isinstance(ruleset, dict)]
    return [
        ruleset
        for ruleset in list_builtin_rulesets()
        if ruleset.get("assignmentNo") == assignment_no
    ]


def _criteria_for_evaluation(
    ev: models.Evaluation,
    assignment_no: int,
) -> list[dict[str, object]]:
    criteria: list[dict[str, object]] = []
    for ruleset in _rulesets_for_export(ev.ruleset_snapshot, assignment_no):
        disabled = set(ruleset.get("disabledChecks") or [])
        ruleset_id = str(ruleset.get("id") or "ruleset")
        ruleset_name = str(ruleset.get("name") or ruleset_id)
        ruleset_source = str(ruleset.get("source") or "builtin")
        for check in ruleset.get("checks") or []:
            if not isinstance(check, dict):
                continue
            key = check.get("key")
            if not key or key in disabled:
                continue
            criteria.append(
                {
                    "key": str(key),
                    "label": str(check.get("label") or key),
                    "description": str(check.get("description") or ""),
                    "category": str(check.get("category") or ""),
                    "max_score": float(check.get("maxScore") or 0),
                    "auto_gradable": bool(check.get("autoGradable") or check.get("auto_gradable")),
                    "ruleset_id": ruleset_id,
                    "ruleset_name": ruleset_name,
                    "ruleset_source": ruleset_source,
                }
            )
    return criteria


def _detailed_export_criteria(
    rows: list[tuple[models.Evaluation, models.Student, models.Submission | None]],
    assignment_no: int,
) -> list[dict[str, float | str]]:
    criteria_by_key: dict[str, dict[str, float | str]] = {}
    for ev, _student, _sub in rows:
        for criterion in _criteria_for_evaluation(ev, assignment_no):
            criteria_by_key.setdefault(str(criterion["key"]), criterion)

    for ev, _student, _sub in rows:
        data = ev.data if isinstance(ev.data, dict) else {}
        for key in data:
            criteria_by_key.setdefault(
                str(key),
                {"key": str(key), "label": str(key), "max_score": 0.0},
            )
    return list(criteria_by_key.values())


def _submission_model_file(sub: models.Submission | None) -> str:
    if not sub:
        return ""
    if sub.model_file:
        return sub.model_file
    for path in (sub.ifc_path, sub.bcfzip_path, sub.original_archive_path):
        if path:
            return Path(path).name
    return ""


def _submission_file_size_mb(sub: models.Submission | None) -> float | None:
    if not sub:
        return None
    if sub.model_file_size_mb is not None:
        return float(sub.model_file_size_mb)
    for path in (sub.ifc_path, sub.bcfzip_path, sub.original_archive_path):
        if path:
            file_path = Path(path)
            if file_path.is_file():
                return round(file_path.stat().st_size / (1024 * 1024), 3)
    return None


@router.get("/list", response_model=list[EvaluationSummary])
def list_evaluations(
    assignment_no: int = Query(..., description="Assignment number (1, 2 or 3)"),
    semester: str | None = Query(default=None, description="Filter by student semester"),
    use_case_id: int | None = Query(default=None, description="Filter by student use case"),
    db: Session = Depends(db_dep),
):
    """Return all evaluations for an assignment, enriched with student and submission data."""
    query = (
        db.query(models.Evaluation)
        .join(models.Student, models.Evaluation.student_id == models.Student.id)
        .filter(models.Evaluation.assignment_no == assignment_no)
    )
    if semester:
        query = query.filter(models.Student.semester == semester)
    if use_case_id is not None:
        query = query.filter(models.Student.use_case_id == use_case_id)
    rows = query.order_by(models.Evaluation.total_score.desc(), models.Student.full_name.asc()).all()

    result = []
    for ev in rows:
        sub = (
            db.query(models.Submission)
            .filter(
                models.Submission.student_id == ev.student_id,
                models.Submission.assignment_no == assignment_no,
            )
            .first()
        )
        if sub and sub.ifc_path:
            update_submission_performance_meta(sub)
        result.append(
            EvaluationSummary(
                id=ev.id,
                assignment_no=ev.assignment_no,
                student_id=ev.student_id,
                data=ev.data,
                ruleset_snapshot=ev.ruleset_snapshot or {},
                total_score=ev.total_score,
                research_suitability=ev.research_suitability,
                research_reason_code=ev.research_reason_code,
                comment=ev.comment,
                created_at=ev.created_at,
                updated_at=ev.updated_at,
                student=ev.student,
                submission=sub,
            )
        )
    db.commit()
    return result


@router.get("", response_model=EvaluationOut)
def get_evaluation(
    student_id: int = Query(...),
    assignment_no: int = Query(...),
    db: Session = Depends(db_dep),
):
    ev = (
        db.query(models.Evaluation)
        .filter(
            models.Evaluation.student_id == student_id,
            models.Evaluation.assignment_no == assignment_no,
        )
        .first()
    )
    if not ev:
        ev = models.Evaluation(
            student_id=student_id,
            assignment_no=assignment_no,
            data={},
            ruleset_snapshot={},
            total_score=0.0,
        )
        db.add(ev)
        db.commit()
        db.refresh(ev)
    return ev


@router.put("", response_model=EvaluationOut)
def upsert_evaluation(
    payload: EvaluationUpsert,
    student_id: int = Query(...),
    assignment_no: int = Query(...),
    db: Session = Depends(db_dep),
):
    ev = (
        db.query(models.Evaluation)
        .filter(
            models.Evaluation.student_id == student_id,
            models.Evaluation.assignment_no == assignment_no,
        )
        .first()
    )
    if not ev:
        ev = models.Evaluation(
            student_id=student_id,
            assignment_no=assignment_no,
            data={},
            ruleset_snapshot={},
            total_score=0.0,
        )
        db.add(ev)
        db.flush()

    ev.data = payload.data
    ev.ruleset_snapshot = payload.ruleset_snapshot
    ev.total_score = payload.total_score
    ev.research_suitability = payload.research_suitability
    ev.research_reason_code = payload.research_reason_code
    ev.comment = payload.comment

    db.commit()
    db.refresh(ev)
    return ev


@router.get("/export-pdf")
def export_evaluation_pdf(
    student_id: int = Query(..., description="Student database id"),
    assignment_no: int = Query(..., description="Assignment number (1, 2 or 3)"),
    db: Session = Depends(db_dep),
):
    """Export one saved evaluation report as a PDF for a student and assignment."""
    row = (
        db.query(models.Evaluation, models.Student)
        .join(models.Student, models.Evaluation.student_id == models.Student.id)
        .filter(
            models.Evaluation.student_id == student_id,
            models.Evaluation.assignment_no == assignment_no,
        )
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Evaluation not found")

    ev, student = row
    sub = _submission_for_evaluation(db, student_id, assignment_no)
    if sub and sub.ifc_path:
        update_submission_performance_meta(sub)
        db.commit()

    pdf_bytes = _build_evaluation_pdf(db, ev, student, sub)
    student_part = _safe_filename(student.matriculation_id or student.full_name or student.id)
    filename = f"evaluation_assignment{assignment_no}_{student_part}.pdf"
    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/export")
def export_evaluations_csv(
    assignment_no: int = Query(..., description="Assignment number (1, 2 or 3)"),
    semester: str | None = Query(default=None, description="Filter by student semester"),
    use_case_id: int | None = Query(default=None, description="Filter by student use case"),
    db: Session = Depends(db_dep),
):
    """
    Export all evaluations for a given assignment as a Moodle-compatible CSV.
    The column order matches Moodle grading sheet exports.
    """
    query = (
        db.query(models.Evaluation, models.Student, models.Submission)
        .join(models.Student, models.Evaluation.student_id == models.Student.id)
        .outerjoin(
            models.Submission,
            (models.Submission.student_id == models.Evaluation.student_id)
            & (models.Submission.assignment_no == models.Evaluation.assignment_no),
        )
        .filter(models.Evaluation.assignment_no == assignment_no)
    )
    if semester:
        query = query.filter(models.Student.semester == semester)
    if use_case_id is not None:
        query = query.filter(models.Student.use_case_id == use_case_id)
    rows = query.order_by(models.Student.full_name.asc()).all()

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "Identifier",
            "Full name",
            "matriculation-id",
            "Email address",
            "Status",
            "Grade",
            "Maximum grade",
            "Grade can be changed",
            "Last modified (submission)",
            "Last modified (grade)",
        ]
    )
    for ev, student, sub in rows:
        identifier = (
            sub.submission_id
            if sub and sub.submission_id
            else f"Participant {student.id}"
        )
        writer.writerow(
            [
                identifier,
                student.full_name,
                student.matriculation_id or "",
                student.email or "",
                _submission_status(sub),
                _format_csv_score(ev.total_score),
                _format_csv_score(_ruleset_max_grade(ev.ruleset_snapshot, assignment_no)),
                "Yes",
                _format_csv_datetime(sub.updated_at if sub else None),
                _format_csv_datetime(ev.updated_at),
            ]
        )

    csv_bytes = output.getvalue().encode("utf-8")
    return StreamingResponse(
        io.BytesIO(csv_bytes),
        media_type="text/csv",
        headers={
            "Content-Disposition": f"attachment; filename=evaluations_assignment{assignment_no}.csv"
        },
    )


@router.get("/detailed-export")
def export_detailed_evaluations_csv(
    assignment_no: int = Query(..., description="Assignment number (1, 2 or 3)"),
    semester: str | None = Query(default=None, description="Filter by student semester"),
    use_case_id: int | None = Query(default=None, description="Filter by student use case"),
    db: Session = Depends(db_dep),
):
    """
    Export a wide, analysis-friendly CSV matching the Results page.

    Each rule gets a points column and a max-points column so later analysis can
    keep awarded score and rubric weight separate.
    """
    query = (
        db.query(models.Evaluation, models.Student, models.Submission)
        .join(models.Student, models.Evaluation.student_id == models.Student.id)
        .outerjoin(
            models.Submission,
            (models.Submission.student_id == models.Evaluation.student_id)
            & (models.Submission.assignment_no == models.Evaluation.assignment_no),
        )
        .filter(models.Evaluation.assignment_no == assignment_no)
    )
    if semester:
        query = query.filter(models.Student.semester == semester)
    if use_case_id is not None:
        query = query.filter(models.Student.use_case_id == use_case_id)
    rows = query.order_by(models.Student.full_name.asc()).all()

    for _ev, _student, sub in rows:
        if sub and sub.ifc_path:
            update_submission_performance_meta(sub)
    db.commit()

    criteria = _detailed_export_criteria(rows, assignment_no)

    output = io.StringIO()
    writer = csv.writer(output)
    header = [
        "submission_db_id",
        "submission_id",
        "student_db_id",
        "student",
        "matriculation_id",
        "email",
        "assignment_no",
        "model_file",
        "file_size_mb",
        "total_points",
        "max_points",
        "research_suitability",
        "research_reason_code",
        "comment",
    ]
    for criterion in criteria:
        label = criterion["label"]
        key = criterion["key"]
        header.append(f"{label} ({key}) points")
        header.append(f"{label} ({key}) max_points")
    writer.writerow(header)

    for ev, student, sub in rows:
        data = ev.data if isinstance(ev.data, dict) else {}
        row = [
            sub.id if sub else "",
            sub.submission_id if sub and sub.submission_id else "",
            student.id,
            student.full_name,
            student.matriculation_id or "",
            student.email or "",
            ev.assignment_no,
            _submission_model_file(sub),
            _format_csv_score(_submission_file_size_mb(sub)),
            _format_csv_score(ev.total_score),
            _format_csv_score(_ruleset_max_grade(ev.ruleset_snapshot, assignment_no)),
            ev.research_suitability or "",
            ev.research_reason_code or "",
            ev.comment or "",
        ]
        for criterion in criteria:
            key = str(criterion["key"])
            row.append(_format_csv_score(data.get(key)))
            row.append(_format_csv_score(float(criterion["max_score"])))
        writer.writerow(row)

    csv_bytes = output.getvalue().encode("utf-8")
    return StreamingResponse(
        io.BytesIO(csv_bytes),
        media_type="text/csv",
        headers={
            "Content-Disposition": (
                f"attachment; filename=evaluation_details_assignment{assignment_no}.csv"
            )
        },
    )


@router.get("/performance-export")
def export_model_performance_csv(
    assignment_no: int = Query(..., description="Assignment number (1, 2 or 3)"),
    semester: str | None = Query(default=None, description="Filter by student semester"),
    use_case_id: int | None = Query(default=None, description="Filter by student use case"),
    db: Session = Depends(db_dep),
):
    """
    Export model/cache measurements for research reporting.

    This is intentionally separate from /evaluations/export, which remains
    Moodle-compatible.
    """
    query = (
        db.query(models.Submission, models.Student)
        .join(models.Student, models.Submission.student_id == models.Student.id)
        .filter(models.Submission.assignment_no == assignment_no)
    )
    if semester:
        query = query.filter(models.Student.semester == semester)
    if use_case_id is not None:
        query = query.filter(models.Student.use_case_id == use_case_id)
    rows = query.order_by(models.Student.full_name.asc()).all()

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(
        [
            "Model",
            "File Size (MB)",
            "First Conversion (s)",
            "Cached Load (s)",
            "IFC Schema",
            "XKT Size (MB)",
            "Size Reduction (%)",
            "Student",
            "Matriculation ID",
            "Assignment",
            "Submission ID",
        ]
    )

    for sub, student in rows:
        if sub.ifc_path:
            update_submission_performance_meta(sub)

        model_name = sub.model_file
        if not model_name and sub.ifc_path:
            model_name = Path(sub.ifc_path).name

        writer.writerow(
            [
                model_name or "",
                sub.model_file_size_mb if sub.model_file_size_mb is not None else "",
                sub.first_conversion_s if sub.first_conversion_s is not None else "",
                sub.cached_load_s if sub.cached_load_s is not None else "",
                sub.ifc_schema or "",
                sub.xkt_size_mb if sub.xkt_size_mb is not None else "",
                (
                    sub.size_reduction_percent
                    if sub.size_reduction_percent is not None
                    else ""
                ),
                student.full_name,
                student.matriculation_id or "",
                sub.assignment_no,
                sub.submission_id or sub.id,
            ]
        )

    db.commit()
    csv_bytes = output.getvalue().encode("utf-8")
    return StreamingResponse(
        io.BytesIO(csv_bytes),
        media_type="text/csv",
        headers={
            "Content-Disposition": (
                f"attachment; filename=model_performance_assignment{assignment_no}.csv"
            )
        },
    )
