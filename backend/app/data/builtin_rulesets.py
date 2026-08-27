from __future__ import annotations

from copy import deepcopy
from typing import Any

BUILTIN_RULESET_VERSION = 1
BUILTIN_RULESET_VERSION_TAG = "2026.06"
BUILTIN_RULESET_EFFECTIVE_FROM = "2026-06-10"


def _ruleset(
    *,
    id: str,
    name: str,
    description: str,
    tags: list[str],
    checks: list[dict[str, Any]],
    assignment_no: int | None = None,
) -> dict[str, Any]:
    return {
        "id": id,
        "name": name,
        "description": description,
        "assignmentNo": assignment_no,
        "tags": tags,
        "checks": checks,
        "version": BUILTIN_RULESET_VERSION,
        "versionTag": BUILTIN_RULESET_VERSION_TAG,
        "effectiveFrom": BUILTIN_RULESET_EFFECTIVE_FROM,
        "effectiveTo": None,
        "source": "builtin",
    }


BUILTIN_RULESETS: list[dict[str, Any]] = [
    _ruleset(
        id="assignment-1-ifc-modeling",
        name="Assignment 1 - IFC Modeling",
        description=(
            "Evaluates the structural correctness and completeness of an IFC "
            "building model including spatial hierarchy, room setup, object "
            "diversity, and schema compliance."
        ),
        assignment_no=1,
        tags=["IFC", "Assignment 1", "Auto-gradable", "Spatial"],
        checks=[
            {
                "key": "ifc_schema",
                "label": "IFC Schema Version",
                "description": "Model must be exported using IFC4.",
                "category": "Schema",
                "autoGradable": True,
                "maxScore": 0.5,
            },
            {
                "key": "spatial_breakdown",
                "label": "Spatial Breakdown",
                "description": (
                    "Correct IFC spatial hierarchy: Project -> Site -> "
                    "Building -> Storey(s) -> Spaces -> Elements."
                ),
                "category": "Spatial",
                "autoGradable": True,
                "maxScore": 0.5,
            },
            {
                "key": "room_setup",
                "label": "Room Setup",
                "description": (
                    "At least 6 rooms (IfcSpace) with self-explaining, "
                    "non-numeric names."
                ),
                "category": "Spatial",
                "autoGradable": True,
                "maxScore": 1,
            },
            {
                "key": "room_areas",
                "label": "Areas & Spaces",
                "description": (
                    "Each IfcSpace must carry a property set containing an "
                    "'Area' property."
                ),
                "category": "Spatial",
                "autoGradable": True,
                "maxScore": 0.5,
            },
            {
                "key": "obj_types",
                "label": "Object Types Used",
                "description": (
                    "Model must include walls/curtain walls, windows, doors, "
                    "columns, beams, roofs, slabs, and stairs."
                ),
                "category": "Objects",
                "autoGradable": True,
                "maxScore": 2,
            },
            {
                "key": "wall_types",
                "label": "Object Type Diversity",
                "description": (
                    "At least 3 types per element category (>=1 for roofs); "
                    "covers all 8 element categories."
                ),
                "category": "Objects",
                "autoGradable": True,
                "maxScore": 1.5,
            },
            {
                "key": "overall_design",
                "label": "Overall Design",
                "description": (
                    "Meaningful floor plans, coherent wall/staircase placement, "
                    "and appropriate window distribution (manual review)."
                ),
                "category": "Design",
                "autoGradable": False,
                "maxScore": 2,
            },
        ],
    ),
    _ruleset(
        id="assignment-2-bcf-checks",
        name="Assignment 2 - BCF Clash Detection",
        description=(
            "Assesses the quality of BCF issues created by students during "
            "clash detection, evaluating both GUID reference accuracy and "
            "issue description quality."
        ),
        assignment_no=2,
        tags=["BCF", "Assignment 2", "Clash Detection"],
        checks=[
            {
                "key": "door_clearance_guid",
                "label": "Door Clearance - GUID Reference",
                "description": (
                    "BCF topic references the correct IFC element GUID for "
                    "door clearance violations."
                ),
                "category": "Door Clearance",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "door_clearance_description",
                "label": "Door Clearance - Description",
                "description": (
                    "BCF issue description clearly explains the door clearance "
                    "problem."
                ),
                "category": "Door Clearance",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "window_ratio_guid",
                "label": "Window Area Ratio - GUID Reference",
                "description": (
                    "BCF topic references the correct IFC element GUID for "
                    "window area ratio violations."
                ),
                "category": "Window Ratio",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "window_ratio_description",
                "label": "Window Area Ratio - Description",
                "description": (
                    "BCF issue description clearly explains the window-to-wall "
                    "area ratio problem."
                ),
                "category": "Window Ratio",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "space_access_guid",
                "label": "Space Accessibility - GUID Reference",
                "description": (
                    "BCF topic references the correct IFC element GUID for "
                    "accessibility violations."
                ),
                "category": "Space Accessibility",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "space_access_description",
                "label": "Space Accessibility - Description",
                "description": (
                    "BCF issue description clearly explains the space "
                    "accessibility problem."
                ),
                "category": "Space Accessibility",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "space_area_guid",
                "label": "Space Area Check - GUID Reference",
                "description": (
                    "BCF topic references the correct IFC element GUID for "
                    "under-sized spaces."
                ),
                "category": "Space Area",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "space_area_description",
                "label": "Space Area Check - Description",
                "description": (
                    "BCF issue description clearly explains the space area "
                    "problem."
                ),
                "category": "Space Area",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "property_set_guid",
                "label": "Property Set Check - GUID Reference",
                "description": (
                    "BCF topic references the correct IFC element GUID for "
                    "wrong or missing property sets."
                ),
                "category": "Property Set",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "property_set_description",
                "label": "Property Set Check - Description",
                "description": (
                    "BCF issue description clearly explains the property set "
                    "problem."
                ),
                "category": "Property Set",
                "autoGradable": False,
                "maxScore": 1,
            },
        ],
    ),
    _ruleset(
        id="assignment-3-rendering",
        name="Assignment 3 - Rendering Quality",
        description=(
            "Manual evaluation of three architectural renderings — interior, "
            "exterior, and bird's-eye overview — covering lighting, materials, "
            "people, context, and composition. 10 points total."
        ),
        assignment_no=3,
        tags=["Rendering", "Assignment 3", "Manual"],
        checks=[
            {
                "key": "int_light",
                "label": "Interior - Lighting & Shadows",
                "description": (
                    "Lighting and shadows are plausible and support the "
                    "intended mood."
                ),
                "category": "Interior",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "int_mat",
                "label": "Interior - Materials",
                "description": (
                    "Materials are configured convincingly (texture, scale, "
                    "reflectance)."
                ),
                "category": "Interior",
                "autoGradable": False,
                "maxScore": 0.5,
            },
            {
                "key": "int_pers",
                "label": "Interior - Camera Perspective",
                "description": (
                    "Camera perspective clearly communicates the room and "
                    "intended use."
                ),
                "category": "Interior",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "int_comp",
                "label": "Interior - Overall Composition",
                "description": (
                    "Overall composition is coherent (furniture, details, "
                    "style, and realism)."
                ),
                "category": "Interior",
                "autoGradable": False,
                "maxScore": 0.5,
            },
            {
                "key": "ext_light",
                "label": "Exterior - Lighting, Weather & Shadows",
                "description": (
                    "Exterior lighting, weather, and shadows are consistent "
                    "and realistic."
                ),
                "category": "Exterior",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "ext_mat",
                "label": "Exterior - Materials",
                "description": "Building and ground materials are plausible and well tuned.",
                "category": "Exterior",
                "autoGradable": False,
                "maxScore": 0.5,
            },
            {
                "key": "ext_people",
                "label": "Exterior - People at Scale",
                "description": (
                    "People are included at correct scale and support a "
                    "believable outdoor scene."
                ),
                "category": "Exterior",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "ext_context",
                "label": "Exterior - Surroundings / Context",
                "description": (
                    "Surroundings/context are clearly represented (adjacent "
                    "buildings, landscape, site elements)."
                ),
                "category": "Exterior",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "ext_comp",
                "label": "Exterior - Overall Visual Quality",
                "description": "Overall visual quality and composition are coherent.",
                "category": "Exterior",
                "autoGradable": False,
                "maxScore": 0.5,
            },
            {
                "key": "ovw_viewpoint",
                "label": "Overview - Viewpoint & Site Organization",
                "description": (
                    "Viewpoint clearly communicates the building and its site "
                    "organization."
                ),
                "category": "Overview",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "ovw_light",
                "label": "Overview - Lighting & Atmosphere",
                "description": (
                    "Lighting, shadows, and atmosphere are consistent with "
                    "the chosen setting."
                ),
                "category": "Overview",
                "autoGradable": False,
                "maxScore": 0.5,
            },
            {
                "key": "ovw_mat",
                "label": "Overview - Material Legibility",
                "description": "Materials are legible and support readability at overview scale.",
                "category": "Overview",
                "autoGradable": False,
                "maxScore": 0.5,
            },
            {
                "key": "ovw_comp",
                "label": "Overview - Overall Composition",
                "description": "Overall image composition is clear and informative.",
                "category": "Overview",
                "autoGradable": False,
                "maxScore": 1,
            },
        ],
    ),
    _ruleset(
        id="ifc-compliance",
        name="IFC Compliance Baseline",
        description=(
            "Lightweight ruleset checking only schema version and mandatory "
            "spatial hierarchy. Suitable as a quick first pass on any IFC "
            "submission."
        ),
        tags=["IFC", "Compliance", "Auto-gradable"],
        checks=[
            {
                "key": "ifc_schema",
                "label": "IFC Schema Version",
                "description": "Model must be exported using IFC4.",
                "category": "Schema",
                "autoGradable": True,
                "maxScore": 0.5,
            },
            {
                "key": "spatial_breakdown",
                "label": "Spatial Hierarchy",
                "description": (
                    "Project -> Site -> Building -> Storey(s) -> Spaces -> "
                    "Elements chain must be present."
                ),
                "category": "Spatial",
                "autoGradable": True,
                "maxScore": 1,
            },
        ],
    ),
    _ruleset(
        id="spatial-integrity",
        name="Spatial Integrity",
        description=(
            "Focused check on the spatial organisation of the model: room "
            "count, naming conventions, and area properties."
        ),
        tags=["IFC", "Spatial", "Auto-gradable"],
        checks=[
            {
                "key": "spatial_breakdown",
                "label": "Spatial Hierarchy",
                "description": (
                    "Project -> Site -> Building -> Storey(s) -> Spaces -> "
                    "Elements."
                ),
                "category": "Spatial",
                "autoGradable": True,
                "maxScore": 1,
            },
            {
                "key": "room_setup",
                "label": "Room Setup",
                "description": "At least 6 named rooms with self-explaining labels.",
                "category": "Spatial",
                "autoGradable": True,
                "maxScore": 1,
            },
            {
                "key": "room_areas",
                "label": "Room Areas",
                "description": "All rooms must carry an 'Area' property.",
                "category": "Spatial",
                "autoGradable": True,
                "maxScore": 0.5,
            },
        ],
    ),
    _ruleset(
        id="object-diversity",
        name="Object & Type Diversity",
        description=(
            "Verifies that the model uses all mandatory building element "
            "categories and provides sufficient type variety within each "
            "category."
        ),
        tags=["IFC", "Objects", "Auto-gradable"],
        checks=[
            {
                "key": "obj_types",
                "label": "Element Categories Present",
                "description": (
                    "Walls/curtain walls, windows, doors, columns, beams, "
                    "roofs, slabs, and stairs must all be present."
                ),
                "category": "Objects",
                "autoGradable": True,
                "maxScore": 2,
            },
            {
                "key": "wall_types",
                "label": "Type Diversity per Category",
                "description": (
                    ">=3 types per category (>=1 for roofs) across all 8 "
                    "categories."
                ),
                "category": "Objects",
                "autoGradable": True,
                "maxScore": 2,
            },
        ],
    ),
    _ruleset(
        id="bcf-door-window",
        name="BCF - Door & Window Checks",
        description=(
            "Targeted BCF check ruleset focusing on door clearance and window "
            "area ratio issues only."
        ),
        tags=["BCF", "Clash Detection"],
        checks=[
            {
                "key": "door_clearance_guid",
                "label": "Door Clearance - GUID Reference",
                "description": "BCF topic correctly references the door element GUID.",
                "category": "Door Clearance",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "door_clearance_description",
                "label": "Door Clearance - Description",
                "description": (
                    "BCF description clearly explains the door clearance "
                    "violation."
                ),
                "category": "Door Clearance",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "window_ratio_guid",
                "label": "Window Area Ratio - GUID Reference",
                "description": "BCF topic correctly references the window element GUID.",
                "category": "Window Ratio",
                "autoGradable": False,
                "maxScore": 1,
            },
            {
                "key": "window_ratio_description",
                "label": "Window Area Ratio - Description",
                "description": (
                    "BCF description clearly explains the window area ratio "
                    "violation."
                ),
                "category": "Window Ratio",
                "autoGradable": False,
                "maxScore": 1,
            },
        ],
    ),
]


def list_builtin_rulesets() -> list[dict[str, Any]]:
    return deepcopy(BUILTIN_RULESETS)


def get_builtin_ruleset(ruleset_id: str) -> dict[str, Any] | None:
    for ruleset in BUILTIN_RULESETS:
        if ruleset["id"] == ruleset_id:
            return deepcopy(ruleset)
    return None

