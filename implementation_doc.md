# BIM Examiner Web Application - Implementation Documentation

## 1. System Overview

The BIM Examiner Web Application is a Docker-based web tool for importing,
viewing, analysing, and evaluating BIM submissions. It is currently designed
around teaching workflows with student submissions, but the same components can
also support research-oriented dataset screening and lightweight local model
inspection.

The application consists of:

- a React frontend for imports, ruleset configuration, evaluation, results, and
  IFC viewing;
- a FastAPI backend for data import, IFC/BCF analysis, grading endpoints, XKT
  conversion, and persistence;
- a PostgreSQL database for students, submissions, import runs, evaluations,
  custom rulesets, and custom checks;
- a Docker volume mounted as `/data` for uploaded ZIP/CSV/IFC/BCF files and
  generated XKT viewer cache files.

## 2. Technology Stack

### 2.1 Frontend

The frontend is implemented in `frontend/` as a React and TypeScript
application built with Vite.

Main frontend technologies:

- React 19 for the user interface.
- TypeScript for typed frontend data structures.
- Vite for local development and bundling.
- React Router for page routing.
- TanStack React Query for API loading, caching, mutation handling, and
  invalidation.
- xeokit SDK, loaded dynamically from a CDN, for the 3D BIM viewer.
- web-ifc, loaded dynamically from a CDN, as the in-browser IFC parsing backend
  for local IFC viewing and fallback IFC loading.

Important frontend modules:

- `src/router.tsx` defines the pages: Dashboard, Students, Imports,
  Submissions, Results, Evaluation, Rulesets, and Viewer.
- `src/lib/api.ts` is the central API client and mirrors the backend endpoints.
- `src/components/IFCViewer.tsx` implements the model viewer.
- `src/components/ParameterChecker.tsx` implements configurable IFC property
  checks.
- `src/data/rulesets.ts` defines the built-in ruleset catalog and local
  activation/disablement state.
- `src/pages/EvaluationPage.tsx` combines grading, IFC/BCF checks, parameter
  checks, comments, and the embedded viewer.
- `src/pages/RulesetsPage.tsx` manages built-in and custom rulesets.

### 2.2 Backend

The backend is implemented in `backend/` as a FastAPI service.

Main backend technologies:

- Python 3.11.
- FastAPI for HTTP endpoints and OpenAPI documentation.
- Uvicorn as the ASGI server.
- Pydantic for request/response schemas and settings.
- SQLAlchemy 2.0 for database models and sessions.
- PostgreSQL with `psycopg` as the database driver.
- Alembic for database migrations, although startup also performs some
  idempotent table/column creation for development convenience.
- IfcOpenShell for server-side IFC parsing and rule checks.
- pandas and numpy for CSV-based import/generation workflows.
- Python standard-library ZIP/XML tools for BCF ZIP extraction and parsing.

Important backend modules:

- `app/main.py` creates the FastAPI app, configures CORS, registers routes, and
  initializes database tables.
- `app/db/models.py` defines students, submissions, evaluations, import runs,
  identification rows, custom rulesets, and custom checks.
- `app/api/routes/imports.py` handles Moodle CSV imports, submission ZIP
  imports, Assignment 2 identification CSV imports, and Assignment 2 IFC variant
  generation.
- `app/api/routes/students.py` serves student data and submission IFC/BCF/XKT
  downloads.
- `app/api/routes/evaluations.py` stores evaluations and exports grading CSVs.
- `app/api/routes/checker.py` exposes IFC analysis, Assignment 1 auto-grading,
  BCF topic extraction, BCF GUID auto-grading, snapshots, and adaptable
  parameter checks.
- `app/api/routes/rulesets.py` and `app/api/routes/checks.py` persist custom
  rulesets and custom check definitions.
- `app/services/model_checker.py` contains the main IfcOpenShell-based analysis
  and grading logic.
- `app/services/bcf_checker.py` extracts BCF topics, descriptions, authors,
  snapshots, duplicate-topic flags, and referenced IFC GUIDs.
- `app/services/xkt_converter.py` performs on-demand IFC-to-XKT conversion and
  cache invalidation.
- `app/services/storage.py` stores uploads and extracts ZIP files.

## 3. IFC Parser and Viewer

### 3.1 Server-side IFC Parsing

The backend uses IfcOpenShell to open IFC files and extract semantic model
information. The central service is `model_checker.py`.

Current server-side IFC analysis includes:

- project name and IFC schema version;
- counts of `IfcProduct` instances by IFC class;
- spaces, including GUID, name, long name/description, detected area, and
  quality flags;
- building storeys and elevations;
- spatial hierarchy from `IfcProject` through decomposition relationships;
- object category summaries for walls, windows, doors, columns, beams, roofs,
  slabs, and stairs;
- type diversity checks per category, with schema-sensitive handling of IFC4
  and IFC2x3 type/style classes.

The Assignment 1 auto-grader currently checks:

- IFC schema, with IFC4 expected;
- spatial hierarchy;
- room setup, using `IfcSpace` count and meaningful names;
- room area availability;
- required object categories;
- object type diversity.

The area extraction logic first uses IfcOpenShell property-set utilities and
then falls back to direct traversal of `IfcRelDefinesByProperties` and
`IfcQuantityArea`. This is useful because different BIM tools export room area
data in different property or quantity structures.

### 3.2 Frontend IFC/XKT Viewer

The viewer is implemented with xeokit. It supports two loading modes:

1. Local IFC loading in the browser: the user selects an IFC file and the
   frontend parses it with web-ifc and xeokit without adding it to a student
   submission.
2. Server-backed submission loading: the frontend requests an XKT file from the
   backend. The backend converts the stored IFC to XKT on first request and
   caches it. The frontend loads the XKT through xeokit's XKT loader. If XKT
   loading fails and an IFC URL is available, the viewer can fall back to direct
   IFC loading.

Viewer capabilities include:

- model loading from local files, server files, or student submissions;
- camera navigation with a navigation cube;
- model tree display by storey;
- object picking and selection;
- property-set inspection for selected objects;
- hide selected object and show hidden objects;
- section slicing along X, Y, or Z;
- compact mode for embedding the viewer into the evaluation page.

### 3.3 IFC-to-XKT Conversion

The backend Docker image installs Node.js and `@xeokit/xeokit-convert`.
Conversion is performed by `convert2xkt`.

The XKT cache is stored below:

```text
{DATA_DIR}/xkt_cache/
```

The cache path mirrors the IFC path under the data root. A cached XKT is reused
when it exists, is non-empty, and is at least as new as the source IFC file.
This avoids repeated expensive conversions during review.

The `/xkt/convert-all` endpoint can enqueue background conversion for all
submission IFC files, optionally filtered by assignment number.

## 4. Docker Setup

The application is started with `docker-compose.yaml` and expects an external
Docker network named `bim-examiner-app`.

Services:

- `bim-examiner-database`: PostgreSQL 16, exposed on port `5432`, with the
  database volume `bim-examiner-database`.
- `bim-examiner-backend`: FastAPI backend, exposed on port `8000`, with the
  upload/cache volume mounted at `/data`.
- `bim-examiner-frontend`: Vite development server, exposed on port `5173`.

The backend container:

- starts from Python 3.11 slim;
- copies Node.js from a Node 18 base image;
- installs `@xeokit/xeokit-convert` and `web-ifc` for IFC-to-XKT conversion;
- installs Python dependencies from `requirements.txt`;
- runs `uvicorn app.main:app --host 0.0.0.0 --port 8000`.

The frontend container:

- starts from Node 22 Alpine;
- installs dependencies with npm;
- runs `npm run dev -- --host 0.0.0.0`.

Key environment variables:

- `POSTGRES_PASSWORD`: required database password.
- `DB_URL`: backend SQLAlchemy connection URL.
- `DATA_DIR`: backend data directory, defaulting to `/data` in Docker.
- `CORS_ORIGINS`: allowed browser origins.
- `VITE_API_BASE_URL`: frontend API base URL, normally `http://localhost:8000`.

## 5. Data Storage

The application stores structured metadata in PostgreSQL and uploaded/generated
files in the Docker `uploads` volume.

### 5.1 Database Storage

Main tables:

- `students`: imported student identity data, optional semester, and import-run
  reference.
- `submissions`: one submission per student and assignment, including paths to
  extracted IFC and BCF files.
- `evaluations`: saved rubric scores, total score, and reviewer comment per
  student and assignment.
- `import_runs`: upload/import history with kind, assignment, semester, source
  filename, status, and log text.
- `identification_rows`: Assignment 2 expected GUID mappings used for BCF
  auto-grading.
- `custom_rulesets`: user-created rulesets stored as JSON check arrays.
- `custom_checks`: reusable user-created check definitions.

### 5.2 File Storage

Uploaded files are saved under `DATA_DIR`, for example:

- imported Moodle CSV files;
- imported submission ZIP files;
- extracted student submission folders;
- generated Assignment 2 IFC variants;
- generated Assignment 2 ZIP downloads;
- cached XKT viewer files.

The database stores file paths, while the files themselves remain on disk in the
Docker volume. Deleting import runs can remove uploaded files and extracted
submission folders for submission ZIP imports.

## 6. Application Workflow

### 6.1 Import Workflow

1. The instructor opens the Imports page.
2. A Moodle grading CSV is imported for an assignment. This creates or updates
   student records and stores the import run.
3. A Moodle submissions ZIP is imported for the same assignment. The backend
   extracts the ZIP, indexes each student's submission, and stores pointers to
   primary IFC and BCF files.
4. For Assignment 2, an identification CSV can be imported. It maps each
   student to expected GUIDs for BCF checking.
5. Import runs are visible for auditing and can be deleted when needed.

### 6.2 IFC Checking Workflow

1. A user selects a student and assignment in the Evaluation page.
2. For Assignment 1, the user can run the IFC auto-check.
3. The backend opens the submitted IFC with IfcOpenShell.
4. The checker computes schema, hierarchy, room, area, object category, and type
   diversity results.
5. The frontend displays auto-check notes and suggested scores.
6. The reviewer can apply all auto scores or adjust individual scores manually.
7. The reviewer can open the IFC analysis panel to inspect spaces, storeys, and
   object category summaries.
8. The reviewer saves the evaluation. Scores and comments are persisted in the
   `evaluations` table.

The automatic checks support consistency, but the final evaluation remains
reviewer-controlled. Manual interpretation is still expected for design quality
and ambiguous modelling cases.

### 6.3 BCF Checking Workflow

1. A user selects an Assignment 2 submission.
2. The frontend requests BCF topics from the backend.
3. The backend extracts the BCF ZIP, reads `markup.bcf` files, and follows
   referenced `.bcfv` viewpoint files.
4. For each topic, the checker returns title, description, author, modified
   author, referenced IFC GUIDs, snapshot availability, duplicate-title flag,
   and possible parse errors.
5. The frontend displays the topics and snapshots for review.
6. If the Assignment 2 identification CSV is available, the BCF auto-grade
   endpoint compares expected GUIDs with the GUIDs referenced by each topic
   title.
7. The reviewer can use the automatic GUID results as evidence and manually
   score description quality.

Current BCF auto-grading is title-based. It expects known topic names such as
`Door Clearance Check`, `Window Area Ratio Check`, `Space Accessibility Check`,
`Space Area Check`, and `Wrong Property Set Check`.

### 6.4 Evaluation and Export Workflow

1. The reviewer navigates between students and assignment tabs.
2. Built-in assignment rubrics and any assigned custom rulesets are shown.
3. Auto-gradable checks can suggest or fill scores, while manual checks are
   scored directly by the reviewer.
4. Scores are saved per student and assignment.
5. Results can be viewed in the Results page.
6. Evaluation data can be exported as a Moodle-compatible CSV with identifier,
   full name, email address, grade, and comment.

## 7. Rule Set Format

Rulesets are collections of check items. The frontend has built-in rulesets in
`src/data/rulesets.ts`, and users can create custom rulesets that are persisted
in the backend database.

A ruleset has this conceptual shape:

```json
{
  "id": "assignment-1-ifc-modeling",
  "name": "Assignment 1 - IFC Modeling",
  "description": "Evaluates IFC model correctness and completeness.",
  "assignmentNo": 1,
  "tags": ["IFC", "Assignment 1", "Auto-gradable"],
  "checks": [
    {
      "key": "ifc_schema",
      "label": "IFC Schema Version",
      "description": "Model must be exported using IFC4.",
      "category": "Schema",
      "autoGradable": true,
      "maxScore": 0.5
    }
  ]
}
```

A check item contains:

- `key`: stable machine-readable score key. Backend custom checks require
  lowercase letters, digits, and underscores.
- `label`: human-readable check name.
- `description`: explanation shown to the reviewer.
- `category`: grouping label in the UI.
- `autoGradable`: whether the system can compute or suggest a score.
- `maxScore`: maximum score for the item.
- `checkType`: optional custom-check type, currently used for parameter checks.
- `parameterConfig`: optional configuration for parameter checks.

Built-in rulesets include:

- Assignment 1 IFC Modeling.
- Assignment 2 BCF Clash Detection.
- Assignment 3 Rendering Quality.
- IFC Compliance Baseline.
- Spatial Integrity.
- Object and Type Diversity.
- BCF Door and Window Checks.

The Rulesets page lets users:

- activate or deactivate complete rulesets;
- disable individual checks inside a ruleset;
- create reusable custom checks;
- create custom rulesets from built-in and custom checks;
- create parameter-based checks;
- assign a custom ruleset to Assignment 1, 2, or 3.

Some ruleset activation and disabled-check state is stored in browser
`localStorage`, while custom rulesets and custom checks are stored in
PostgreSQL.

## 8. Adaptable Parameters

Adaptable parameter checks allow a user to define a property name and a set of
IFC element classes to inspect. This is useful when an assignment, research
question, or BIM execution requirement depends on a project-specific parameter
rather than a fixed built-in rule.

Example parameter check configuration:

```json
{
  "checkType": "parameter",
  "parameterConfig": {
    "paramName": "Construction Method",
    "elementTypes": ["IfcWall", "IfcBeam", "IfcColumn", "IfcSlab"]
  }
}
```

The frontend lets users choose element groups such as:

- Walls: `IfcWall`, `IfcWallStandardCase`, `IfcCurtainWall`.
- Beams: `IfcBeam`.
- Columns: `IfcColumn`.
- Slabs: `IfcSlab`.
- Doors: `IfcDoor`.
- Windows: `IfcWindow`.
- Stairs: `IfcStair`.
- Roofs: `IfcRoof`.

The backend then:

1. Opens the IFC model with IfcOpenShell.
2. Iterates over all elements of the selected IFC types.
3. Traverses each element's `IsDefinedBy` relationships.
4. Searches property definitions for a property whose `Name` exactly matches
   the configured parameter name.
5. Counts an element as passing when the property exists and has a non-empty
   value.
6. Returns a summary and a per-element table with GUID, IFC type, name, value,
   and pass/fail status.

The frontend converts the pass rate into a score for parameter ruleset rows:

```text
score = pass_rate * maxScore
```

The result is rounded to 0.5 point steps and can still be adjusted manually.

## 9. Use Cases

### 9.1 Teaching Use Case: Student Model Assessment

In a teaching setting, the instructor defines or selects rulesets that match the
assignment rubric. For Assignment 1, the instructor can use the built-in IFC
modeling ruleset to check schema, spatial hierarchy, rooms, areas, object
categories, and type diversity. For Assignment 2, the instructor can use the BCF
ruleset to review whether students documented the expected issues and referenced
the correct IFC objects. For Assignment 3, the system supports manual rendering
assessment.

Typical workflow:

1. Import the Moodle grading CSV to create the student list.
2. Import the Moodle submissions ZIP for the relevant assignment.
3. Select or adapt the active rulesets in the Rulesets page.
4. Open the Evaluation page.
5. Move through students one by one.
6. Run auto-checks where available.
7. Inspect the IFC model and semantic analysis where needed.
8. Adjust scores manually for design quality, unclear modelling intent, or
   partial-credit cases.
9. Save evaluations and export a Moodle-compatible grading CSV.

This supports consistent evaluation because all students are checked against
the same criteria. At the same time, the instructor remains responsible for the
final interpretation. The tool suggests evidence and scores, but does not force
a fully automatic grade.

### 9.2 Research Use Case: Dataset Selection

In a research setting, the BIM Examiner can be used as a filtering and
documentation tool for selecting IFC models from a larger dataset. Researchers
can define requirements as rulesets and parameter checks, for example:

- IFC schema must be IFC4.
- The model must contain spaces with areas.
- The model must include specific element classes.
- Required project-specific parameters must exist on selected element groups.
- BCF topics must reference valid IFC GUIDs.
- The model must have enough semantic richness for benchmarking or validation.

Typical workflow:

1. Import or index candidate models as submissions.
2. Create a custom research ruleset with the required model criteria.
3. Add adaptable parameter checks for study-specific metadata.
4. Run IFC analysis and parameter checks for each model.
5. Review BCF topics if issue datasets are part of the research material.
6. Save scores/comments that document why each model is suitable, partially
   suitable, or unsuitable.
7. Export results for later analysis.

The current system can already support basic dataset screening, but it would
benefit from stronger batch evaluation and dataset-label features. Suggested
research improvements are listed in Section 10.

### 9.3 Lightweight Model Inspection Use Case

For lightweight model inspection, a user can open the Viewer page and load an
IFC file locally. This path is useful when the user wants to quickly inspect a
model without importing a full class or dataset.

Typical workflow:

1. Open the Viewer page.
2. Load a local `.ifc` file from the browser.
3. Navigate the model with xeokit controls and the navigation cube.
4. Open the model tree to understand the storey structure.
5. Select objects to inspect names, types, GUIDs, and property sets.
6. Hide selected objects or use the section slicer to reveal hidden geometry.
7. Use the visual and semantic information to quickly judge model quality.

For server-backed submissions, the same viewer can load cached XKT files for
faster repeated inspection.

## 10. Future Improvements

### 10.1 BCF Checker Improvements for Research Use Cases

The BCF checker currently extracts topics, descriptions, snapshots, duplicate
titles, and IFC GUIDs from viewpoint components. It can also compare expected
GUIDs with topic GUIDs for a known Assignment 2 workflow. For research use
cases, the following improvements would make it more robust and reusable:

- Add a generic BCF ruleset format instead of hard-coded title-to-score-key
  mappings. Researchers should be able to define expected topic types,
  required GUIDs, allowed title variants, and scoring weights.
- Store parsed BCF topics in the database so topic-level results can be queried,  compared, exported, and reused without reparsing ZIP files.
- Add batch BCF analysis across many submissions or datasets.
- Add CSV/JSON export for topic metadata, referenced GUIDs, snapshot presence,  comments, status, priority, labels, authorship, and dates.
- Support more BCF versions and optional fields, including richer BCF 3.0
  metadata.
- Validate whether referenced IFC GUIDs actually exist in the associated IFC
  model.
- Link BCF topics to viewer selection so a reviewer can click a topic and zoom to referenced components.
- Add topic similarity checks to detect duplicate or near-duplicate issues
  beyond exact title duplicates.
- Add configurable text checks for topic descriptions, such as minimum length,  required keywords, missing explanation, or issue-type classification.
- Add inter-rater review support so multiple researchers can score the same BCF  topic and compare agreement.
- Add provenance tracking for BCF exports, authoring tool, import date, source dataset, and preprocessing steps.
- Add anonymisation support for student or participant metadata before research export.

### 10.2 IFC and Ruleset Improvements

- Move all built-in rulesets from frontend TypeScript into backend-managed
  versioned definitions so evaluations are reproducible over time.
- Store active ruleset selection and disabled checks in the database instead of   only in browser `localStorage`.
- Add version numbers and validity dates to rulesets.
- Record which ruleset version was used for each saved evaluation.
- Add batch IFC checking and batch export of analysis results.
- Add suitability labels for research datasets, such as suitable, unsuitable,
  needs manual review, and reason codes.
- Add richer IFC validation checks for georeferencing, units, material data,
  property-set completeness, classification references, and spatial containment.
- Add configurable thresholds, for example minimum number of spaces, required
  element classes, minimum property coverage, or schema requirements.
- Add model comparison features for repeated submissions or longitudinal
  research studies.
- Add authentication and role-based permissions before using the system in a
  multi-user production environment.
- Improve deletion and lifecycle management for submissions, generated files,
  cache entries, and evaluations.
