"""
BCF zip topic extraction service.
Ported from the old Streamlit BcfAnalyzer (without session-state dependency).
"""
from __future__ import annotations

import string
import tempfile
import xml.dom.minidom as minidom
import zipfile
from pathlib import Path
from typing import Any


def _node_name(node: Any) -> str:
    return (getattr(node, "localName", None) or getattr(node, "nodeName", "")).split(":")[-1]


def _elements_by_name(doc: Any, name: str) -> list[Any]:
    return [n for n in doc.getElementsByTagName("*") if _node_name(n) == name]


def _first_child_text(node: Any, name: str) -> str:
    for child in node.childNodes:
        if child.nodeType == child.ELEMENT_NODE and _node_name(child) == name:
            if child.childNodes:
                return child.childNodes[0].nodeValue or ""
            return ""
    return ""


def _attribute_case_insensitive(node: Any, attr_name: str) -> str:
    wanted = attr_name.lower()
    if not getattr(node, "attributes", None):
        return ""
    for i in range(node.attributes.length):
        attr = node.attributes.item(i)
        if attr.name.lower() == wanted:
            return attr.value or ""
    return ""


def _append_unique(items: list[str], value: str) -> None:
    if value and value not in items:
        items.append(value)


def _viewpoint_files_from_markup(markup: Any, topic_dir: Path | None) -> list[Path]:
    if not topic_dir:
        return []

    viewpoint_files: list[Path] = []
    for viewpoint_node in _elements_by_name(markup, "ViewPoint"):
        filename = _first_child_text(viewpoint_node, "Viewpoint").strip()
        if filename:
            _append_unique(viewpoint_files, str(topic_dir / filename))

    # BCF 2.x exports often used a fixed name; BCF 3.0 usually uses UUID names.
    fixed_viewpoint = topic_dir / "viewpoint.bcfv"
    if fixed_viewpoint.exists():
        _append_unique(viewpoint_files, str(fixed_viewpoint))

    for bcfv_path in sorted(topic_dir.glob("*.bcfv")):
        _append_unique(viewpoint_files, str(bcfv_path))

    return [Path(p) for p in viewpoint_files]


def _component_guids_from_nodes(nodes: list[Any]) -> list[str]:
    guids: list[str] = []
    for node in nodes:
        guid = _attribute_case_insensitive(node, "IfcGuid")
        _append_unique(guids, guid)
    return guids


def _extract_ifc_guids_from_viewpoint(viewpoint_file: Path) -> list[str]:
    vp = minidom.parse(str(viewpoint_file))

    selected: list[Any] = []
    colored: list[Any] = []
    visibility_exceptions: list[Any] = []
    all_components: list[Any] = []

    for component in _elements_by_name(vp, "Component"):
        guid = _attribute_case_insensitive(component, "IfcGuid")
        if not guid:
            continue
        all_components.append(component)

        parent = component.parentNode
        parent_name = _node_name(parent)
        grandparent_name = _node_name(parent.parentNode) if parent and parent.parentNode else ""

        if parent_name == "Selection":
            selected.append(component)
        elif parent_name == "Exceptions":
            visibility_exceptions.append(component)
        elif parent_name == "Components" and grandparent_name == "Color":
            colored.append(component)

    # Prefer explicit selection; then colored/highlighted components; then visible exceptions.
    ordered_groups = [selected, colored, visibility_exceptions, all_components]
    guids: list[str] = []
    for group in ordered_groups:
        for guid in _component_guids_from_nodes(group):
            _append_unique(guids, guid)
    return guids


def _parse_markup(markup_path: Path, topic_id: str, topic_dir: Path | None = None) -> dict[str, Any]:
    markup = minidom.parse(str(markup_path))

    def _text(tag: str) -> str:
        nodes = _elements_by_name(markup, tag)
        if nodes and nodes[0].childNodes:
            return nodes[0].childNodes[0].nodeValue or ""
        return ""

    title = string.capwords(_text("Title"))
    description = _text("Description")
    author = _text("CreationAuthor")
    modified_author = _text("ModifiedAuthor")

    # Snapshot reference
    snap_nodes = _elements_by_name(markup, "Snapshot")
    has_snapshot = bool(snap_nodes and snap_nodes[0].childNodes)

    # IFC GUIDs from BCF viewpoint files. BCF 3.0 uses UUID-named .bcfv files
    # referenced from markup.bcf; older exports sometimes used viewpoint.bcfv.
    ifc_guids: list[str] = []
    for viewpoint_file in _viewpoint_files_from_markup(markup, topic_dir):
        try:
            for guid in _extract_ifc_guids_from_viewpoint(viewpoint_file):
                _append_unique(ifc_guids, guid)
        except Exception:
            pass

    return {
        "id": topic_id,
        "title": title,
        "description": description,
        "author": author,
        "modified_author": modified_author,
        "ifc_guids": ifc_guids,
        "has_snapshot": has_snapshot,
    }


def _parse_topic(topic_dir: Path) -> dict[str, Any]:
    return _parse_markup(topic_dir / "markup.bcf", topic_dir.name, topic_dir)


def _finalize_topics(topics: list[dict[str, Any]]) -> list[dict[str, Any]]:
    # Sort alphabetically
    topics.sort(key=lambda t: t.get("title", ""))

    # Mark duplicates
    titles = [t.get("title", "") for t in topics]
    for topic in topics:
        topic["is_duplicate"] = titles.count(topic.get("title", "")) > 1

    return topics


def extract_bcf_topics(bcfzip_path: str) -> list[dict[str, Any]]:
    """
    Extract and parse all topics from a BCF zip file.
    Returns a list of topic dicts sorted alphabetically by title.
    Flags duplicate titles with `is_duplicate: true`.
    """
    bcfzip_path = Path(bcfzip_path)
    if not bcfzip_path.is_file():
        raise FileNotFoundError(f"BCF zip not found: {bcfzip_path}")

    topics: list[dict[str, Any]] = []

    if not zipfile.is_zipfile(bcfzip_path):
        try:
            topic = _parse_markup(bcfzip_path, bcfzip_path.stem, bcfzip_path.parent)
            return _finalize_topics([topic])
        except Exception as exc:
            return _finalize_topics(
                [
                    {
                        "id": bcfzip_path.stem,
                        "title": f"[Parse error: {bcfzip_path.name}]",
                        "description": "",
                        "author": "",
                        "modified_author": "",
                        "ifc_guids": [],
                        "has_snapshot": False,
                        "parse_error": str(exc),
                    }
                ]
            )

    with tempfile.TemporaryDirectory() as tmpdir:
        with zipfile.ZipFile(bcfzip_path, "r") as zf:
            zf.extractall(tmpdir)

        tmp_path = Path(tmpdir)
        topic_markups = [
            p for p in tmp_path.rglob("markup.bcf") if p.parent != tmp_path
        ]
        if (tmp_path / "markup.bcf").exists():
            topic_markups.append(tmp_path / "markup.bcf")

        for markup_file in topic_markups:
            topic_dir = markup_file.parent
            if not markup_file.exists():
                continue
            try:
                topic = _parse_topic(topic_dir)
                topics.append(topic)
            except Exception as exc:
                topics.append(
                    {
                        "id": topic_dir.name,
                        "title": f"[Parse error: {topic_dir.name}]",
                        "description": "",
                        "author": "",
                        "modified_author": "",
                        "ifc_guids": [],
                        "has_snapshot": False,
                        "parse_error": str(exc),
                    }
                )

    return _finalize_topics(topics)
