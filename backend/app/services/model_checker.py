"""
IFC model analysis and auto-grading service.
Ported from the old Streamlit ModelAnalyzer / BreakdownExtractor / ModelGrader.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

import ifcopenshell
import ifcopenshell.util.element


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _open(ifc_path: str) -> ifcopenshell.file:
    path = Path(ifc_path)
    if not path.is_file():
        raise FileNotFoundError(f"IFC file not found: {ifc_path}")
    return ifcopenshell.open(str(path))


def _count_products(model: ifcopenshell.file) -> dict[str, int]:
    counts: dict[str, int] = {}
    for el in model.by_type("IfcProduct", include_subtypes=True):
        t = el.is_a()
        counts[t] = counts.get(t, 0) + 1
    return counts


_AREA_KEYS = {
    "NetFloorArea", "GrossFloorArea", "NetArea", "GrossArea",
    "Area", "area", "Fläche", "fläche", "Flaeche", "flaeche",
}


def _get_space_area(space) -> float:
    """Return the floor area of an IfcSpace in m², or -1.0 if not found.

    Tries two strategies:
    1. get_psets() — covers IfcPropertySet values (common in Revit exports).
    2. Direct walk of IfcRelDefinesByProperties for IfcQuantityArea —
       covers IfcElementQuantity entries that get_psets may skip or
       return as nested objects rather than plain floats.
    """
    # Strategy 1: psets / quantity sets via utility
    psets = ifcopenshell.util.element.get_psets(space)
    for pset in psets.values():
        for k, v in pset.items():
            if k in _AREA_KEYS and v is not None:
                try:
                    f = float(v)
                    if f > 0:
                        return round(f, 3)
                except (TypeError, ValueError):
                    pass

    # Strategy 2: walk IfcRelDefinesByProperties, look for IfcQuantityArea
    for rel in getattr(space, "IsDefinedBy", []):
        qdef = getattr(rel, "RelatingPropertyDefinition", None)
        if qdef is None:
            continue
        for q in getattr(qdef, "Quantities", []):
            if q.is_a("IfcQuantityArea"):
                v = getattr(q, "AreaValue", None)
                if v is not None:
                    try:
                        f = float(v)
                        if f > 0:
                            return round(f, 3)
                    except (TypeError, ValueError):
                        pass

    return -1.0


def _has_meaningful_name(space) -> bool:
    """Return True if the space has a name with at least one letter.

    Rejects empty strings and purely numeric identifiers like '1', '001'.
    """
    name = (space.Name or "").strip()
    longName = (space.LongName or "").strip()
        # Check both Name and LongName for meaningful content
    if name and any(c.isalpha() for c in name):
        return bool(name) and any(c.isalpha() for c in name)
    if longName and any(c.isalpha() for c in longName):
        return bool(longName) and any(c.isalpha() for c in longName)
    
    return False
def _adaptable_parameter_checker(ifc_object, param_name: str) -> tuple[bool, str | None]:
    """Check if the object has a property named *param_name* with any non-empty value.

    Returns (found, value_str) where value_str is the stringified value or None.
    Accepts both numeric and string property values.
    """
    for p in getattr(ifc_object, "IsDefinedBy", []):
        prop_def = getattr(p, "RelatingPropertyDefinition", None)
        if prop_def is None:
            continue
        for param in getattr(prop_def, "HasProperties", []):
            if param.Name == param_name:
                v = getattr(param, "NominalValue", None)
                if v is not None:
                    # IfcSimpleValue wraps the actual value in .wrappedValue
                    raw = getattr(v, "wrappedValue", v)
                    if raw is not None and str(raw).strip():
                        return True, str(raw).strip()
    return False, None


# ---------------------------------------------------------------------------
# Public: parameter presence check across element types
# ---------------------------------------------------------------------------

_DEFAULT_PARAM_ELEMENT_TYPES = [
    "IfcWall", "IfcWallStandardCase", "IfcCurtainWall",
    "IfcBeam", "IfcColumn", "IfcSlab",
]


def check_parameter_on_elements(
    ifc_path: str,
    param_name: str,
    element_types: list[str] | None = None,
) -> dict:
    """Check whether IFC elements carry a property named *param_name*.

    Args:
        ifc_path:      Absolute path to the IFC file.
        param_name:    Name of the IFC property to look for
                       (e.g. "Construction Method").
        element_types: List of IFC class names to inspect.  Defaults to
                       walls, beams, columns and slabs.

    Returns a dict with keys:
        param_name    – echoed back
        element_types – the types that were checked
        summary       – {"total": int, "with_param": int, "missing_param": int,
                          "pass_rate": float}
        elements      – list of per-element dicts:
                          {"guid", "ifc_type", "name", "value", "passes"}
    """
    if not element_types:
        element_types = _DEFAULT_PARAM_ELEMENT_TYPES

    model = _open(ifc_path)
    elements: list[dict] = []

    for ifc_type in element_types:
        try:
            objects = model.by_type(ifc_type)
        except Exception:
            continue
        for obj in objects:
            found, value = _adaptable_parameter_checker(obj, param_name)
            elements.append({
                "guid": getattr(obj, "GlobalId", None),
                "ifc_type": obj.is_a(),
                "name": getattr(obj, "Name", None) or "",
                "value": value,
                "passes": found,
            })

    total = len(elements)
    with_param = sum(1 for e in elements if e["passes"])
    missing = total - with_param
    pass_rate = round(with_param / total, 3) if total else 0.0

    return {
        "param_name": param_name,
        "element_types": element_types,
        "summary": {
            "total": total,
            "with_param": with_param,
            "missing_param": missing,
            "pass_rate": pass_rate,
        },
        "elements": elements,
    }



# Category definitions used by both analyze_ifc and auto_grade_assignment1
_CATEGORIES: list[dict] = [
    {
        "key": "wall",
        "label": "Walls",
        "instance_types": ["IfcWall", "IfcWallStandardCase", "IfcCurtainWall"],
        "type_ifc4": ["IfcWallType", "IfcCurtainWallType"],
        "type_ifc2x3": ["IfcWallType", "IfcCurtainWallType"],
        "min_types": 3,
    },
    {
        "key": "window",
        "label": "Windows",
        "instance_types": ["IfcWindow"],
        "type_ifc4": ["IfcWindowType"],
        "type_ifc2x3": ["IfcWindowStyle"],
        "min_types": 3,
    },
    {
        "key": "door",
        "label": "Doors",
        "instance_types": ["IfcDoor"],
        "type_ifc4": ["IfcDoorType"],
        "type_ifc2x3": ["IfcDoorStyle"],
        "min_types": 3,
    },
    {
        "key": "column",
        "label": "Columns",
        "instance_types": ["IfcColumn"],
        "type_ifc4": ["IfcColumnType"],
        "type_ifc2x3": ["IfcColumnType"],
        "min_types": 3,
    },
    {
        "key": "beam",
        "label": "Beams",
        "instance_types": ["IfcBeam"],
        "type_ifc4": ["IfcBeamType"],
        "type_ifc2x3": ["IfcBeamType"],
        "min_types": 3,
    },
    {
        "key": "roof",
        "label": "Roofs",
        "instance_types": ["IfcRoof"],
        "type_ifc4": ["IfcRoofType"],
        "type_ifc2x3": [],          # no IfcRoofType in IFC2x3
        "min_types": 1,             # rubric only requires 1 type for roofs
    },
    {
        "key": "slab",
        "label": "Slabs",
        "instance_types": ["IfcSlab"],
        "type_ifc4": ["IfcSlabType"],
        "type_ifc2x3": ["IfcSlabType"],
        "min_types": 3,
    },
    {
        "key": "stair",
        "label": "Stairs",
        "instance_types": ["IfcStair"],
        "type_ifc4": ["IfcStairType"],
        "type_ifc2x3": [],          # no IfcStairType in IFC2x3
        "min_types": 3,
    },
]


def _get_object_categories(model: ifcopenshell.file) -> list[dict]:
    """Return per-category instance counts, type names, and rubric pass/fail.

    Each entry:
        key          – category key ("wall", "window", …)
        label        – display label
        instances    – number of IfcElement instances in this category
        type_names   – sorted list of type names found in the model
        type_count   – len(type_names)
        min_types    – minimum required by rubric
        passes       – True if type_count >= min_types
    """
    is_ifc4 = model.schema.startswith("IFC4")
    result = []
    for cat in _CATEGORIES:
        # Count instances (all subtypes)
        instances = sum(
            len(model.by_type(t)) for t in cat["instance_types"]
        )

        # Collect type names (deduplicated)
        type_class_list = cat["type_ifc4"] if is_ifc4 else cat["type_ifc2x3"]
        seen_names: set[str] = set()
        for tc in type_class_list:
            for t in model.by_type(tc):
                name = getattr(t, "Name", None) or t.is_a()
                seen_names.add(name)
        type_names = sorted(seen_names)
        type_count = len(type_names)
        min_types = cat["min_types"]

        result.append({
            "key": cat["key"],
            "label": cat["label"],
            "instances": instances,
            "type_names": type_names,
            "type_count": type_count,
            "min_types": min_types,
            "passes": type_count >= min_types,
        })
    return result


def _walk_spatial(ifc_object) -> dict:
    """Recursively build the spatial breakdown tree (no IfcElement leaves)."""
    ifc_type = ifc_object.is_a()
    guid = getattr(ifc_object, "GlobalId", None)
    node: dict[str, Any] = {"label": ifc_type, "value": guid}

    children: list[dict] = []

    # Decomposition (Project → Site → Building → Storey → Space)
    if hasattr(ifc_object, "IsDecomposedBy"):
        for rel in ifc_object.IsDecomposedBy:
            for child in rel.RelatedObjects:
                children.append(_walk_spatial(child))

    if children:
        node["children"] = children
    return node


# ---------------------------------------------------------------------------
# Public: full analysis
# ---------------------------------------------------------------------------

def analyze_ifc(ifc_path: str) -> dict:
    """
    Return a full analysis dict for display in the frontend.
    Keys: project_name, ifc_version, products, spaces, storeys, spatial_breakdown
    """
    model = _open(ifc_path)

    # Project info
    project_name = "Unknown"
    ifc_version = model.schema
    project_elems = model.by_type("IfcProject")
    if project_elems:
        project_name = project_elems[0].Name or "Unnamed"

    # Products
    products = _count_products(model)

    # Spaces
    spaces = []
    for space in model.by_type("IfcSpace"):
        area = _get_space_area(space)
        name = space.Name or ""
        spaces.append(
            {
                "guid": space.GlobalId,
                "name": name,
                "description": getattr(space, "LongName", "") or "",
                "area": area,
                "has_area": area > 0,
                "has_meaningful_name": _has_meaningful_name(space),
            }
        )

    # Storeys
    storeys = []
    for storey in model.by_type("IfcBuildingStorey"):
        storeys.append(
            {
                "guid": storey.GlobalId,
                "name": storey.Name or "",
                "elevation": storey.Elevation,
            }
        )

    # Spatial breakdown (lightweight – no element leaves for performance)
    spatial_breakdown: dict = {}
    if project_elems:
        spatial_breakdown = _walk_spatial(project_elems[0])

    # Object categories (instances + type diversity)
    object_categories = _get_object_categories(model)

    return {
        "project_name": project_name,
        "ifc_version": ifc_version,
        "products": products,
        "spaces": spaces,
        "storeys": storeys,
        "spatial_breakdown": spatial_breakdown,
        "object_categories": object_categories,
    }


# ---------------------------------------------------------------------------
# Public: auto-grade Assignment 1
# ---------------------------------------------------------------------------

def auto_grade_assignment1(ifc_path: str) -> dict[str, float]:
    """
    Auto-grade the 6 auto-checkable criteria for Assignment 1.
    Returns a dict of {criterion: score}.
    `overall_design` and `reviewer_comment` are NOT included (manual only).

    Rubric:
        ifc_schema        0 / 0.5
        spatial_breakdown 0 / 0.5
        room_setup        0 / 1
        room_areas        0 / 0.5
        obj_types         0 / 0.5 / 1 / 1.5 / 2
        wall_types        0 / 0.5 / 1 / 1.5 
    """
    model = _open(ifc_path)
    scores: dict[str, float] = {
        "ifc_schema": 0.0,
        "spatial_breakdown": 0.0,
        "room_setup": 0.0,
        "room_areas": 0.0,
        "obj_types": 0.0,
        "wall_types": 0.0,
    }
    notes: dict[str, str] = {}

    # ── ifc_schema ─────────────────────────────────────────────────────────
    if model.schema.startswith("IFC4"):
        scores["ifc_schema"] = 0.5
        notes["ifc_schema"] = f"Schema is {model.schema}"
    else:
        notes["ifc_schema"] = f"Schema is {model.schema} (IFC4 required)"

    # ── spatial_breakdown ──────────────────────────────────────────────────
    project_elems = model.by_type("IfcProject")
    if project_elems:
        bd = _walk_spatial(project_elems[0])
        children_0 = bd.get("children", [])
        if (
            bd.get("label") == "IfcProject"
            and children_0
            and children_0[0].get("label") == "IfcSite"
            and children_0[0].get("children")
            and children_0[0]["children"][0].get("label") == "IfcBuilding"
            and children_0[0]["children"][0].get("children")
            and children_0[0]["children"][0]["children"][0].get("label") == "IfcBuildingStorey"
        ):
            scores["spatial_breakdown"] = 0.5
            notes["spatial_breakdown"] = "Project → Site → Building → Storey hierarchy correct"
        else:
            notes["spatial_breakdown"] = "Hierarchy incomplete (expected IfcProject→IfcSite→IfcBuilding→IfcBuildingStorey)"
    else:
        notes["spatial_breakdown"] = "No IfcProject found in model"

    # ── room_setup ─────────────────────────────────────────────────────────
    spaces = model.by_type("IfcSpace")
    space_count = len(spaces)
    named_spaces = [s for s in spaces if _has_meaningful_name(s)]
    named_count = len(named_spaces)
    unnamed_count = space_count - named_count

    if space_count > 5 and named_count > 5:
        scores["room_setup"] = 1.0
        notes["room_setup"] = (
            f"{space_count} spaces, all {named_count} with meaningful names"
            if unnamed_count == 0
            else f"{space_count} spaces, {named_count} named, {unnamed_count} unnamed/numeric"
        )
    elif space_count > 5:
        # Enough rooms but naming is poor — give partial credit
        scores["room_setup"] = 0.5
        notes["room_setup"] = (
            f"{space_count} spaces but only {named_count} have meaningful names "
            f"({unnamed_count} empty/numeric — rooms need self-explaining names)"
        )
    else:
        scores["room_setup"] = 0.0
        notes["room_setup"] = f"Only {space_count} spaces found (need > 5)"

    # ── room_areas ─────────────────────────────────────────────────────────
    area_list = [_get_space_area(s) for s in spaces]
    spaces_with_area = sum(1 for a in area_list if a > 0)
    spaces_missing_area = space_count - spaces_with_area

    if area_list and all(a > 0 for a in area_list):
        scores["room_areas"] = 0.5
        notes["room_areas"] = f"All {space_count} spaces have area data"
    elif spaces_with_area > 0:
        scores["room_areas"] = 0.0
        notes["room_areas"] = (
            f"{spaces_with_area} of {space_count} spaces have area "
            f"({spaces_missing_area} missing — check property sets)"
        )
    else:
        scores["room_areas"] = 0.0
        notes["room_areas"] = (
            "No area data found in any space "
            "(expected NetFloorArea / Area in a property or quantity set)"
        )

    # ── obj_types (distinct IFC element categories used) ───────────────────
    products = _count_products(model)
    required_objects = [
        "IfcWindow", "IfcDoor", "IfcColumn", "IfcBeam", "IfcRoof", "IfcSlab", "IfcStair"
    ]
    total_used = 0
    if any(k in products for k in ("IfcWall", "IfcWallStandardCase", "IfcCurtainWall")):
        total_used += 1
    for obj in required_objects:
        if obj in products:
            total_used += 1

    if total_used >= 8:
        scores["obj_types"] = 2.0
    elif total_used == 7:
        scores["obj_types"] = 1.5
    else:
        scores["obj_types"] = 1.0
    notes["obj_types"] = f"{total_used}/8 required element categories used"

    # ── wall_types (type diversity per category) ───────────────────────────
    req_types = 3
    req_categories = 8

    wall_t = len(model.by_type("IfcWallType")) + len(model.by_type("IfcCurtainWallType"))
    col_t = len(model.by_type("IfcColumnType"))
    beam_t = len(model.by_type("IfcBeamType"))
    slab_t = len(model.by_type("IfcSlabType"))

    if model.schema == "IFC4":
        win_t = len(model.by_type("IfcWindowType"))
        door_t = len(model.by_type("IfcDoorType"))
        roof_t = len(model.by_type("IfcRoofType"))
        stair_t = len(model.by_type("IfcStairType"))
    else:
        win_t = len(model.by_type("IfcWindowStyle"))
        door_t = len(model.by_type("IfcDoorStyle"))
        roof_t = 0
        stair_t = 0

    type_counts = {
        "wall": wall_t, "window": win_t, "door": door_t, "column": col_t,
        "beam": beam_t, "roof": roof_t, "slab": slab_t, "stair": stair_t,
    }
    qualifying = 0
    for key, count in type_counts.items():
        if key == "roof" and count >= 1:
            qualifying += 1
        elif count >= req_types:
            qualifying += 1

    if qualifying >= req_categories:
        scores["wall_types"] = 1.5
    elif qualifying == req_categories - 1:
        scores["wall_types"] = 1
    else:
        scores["wall_types"] = 0.5
    notes["wall_types"] = (
        f"{qualifying}/{req_categories} categories meet type diversity "
        f"(need ≥3 types each, ≥1 for roofs); "
        + ", ".join(
            f"{cat['label']}: {type_counts[cat['key']]} type(s)"
            for cat in _CATEGORIES
        )
    )

    result: dict = dict(scores)
    result["notes"] = notes
    return result
