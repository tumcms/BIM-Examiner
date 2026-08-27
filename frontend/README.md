# BIM Examiner — Frontend

Instructor-facing web app for importing student BIM (IFC/BCF) submissions, auto/manually grading them against configurable rubrics, viewing models in 3D, and exporting results. This document inventories what is **currently implemented** in the frontend, as a baseline for a UI/UX redesign.

## Tech stack

- **React 19** + **TypeScript**, built with **Vite 7** (`@vitejs/plugin-react-swc`)
- **react-router-dom v7** — client-side routing, single layout route with nested children
- **@tanstack/react-query v5** — server state (queries/mutations), used on most pages
- **No component/UI library** — all UI is hand-rolled HTML + one global stylesheet (`src/styles.css`, ~435 rules) using CSS custom properties as design tokens
- **xeokit-sdk** — loaded at runtime via dynamic `import()` from a CDN (`https://cdn.jsdelivr.net/npm/@xeokit/xeokit-sdk@latest/...`) inside `IFCViewer.tsx`, not an npm dependency
- Backend base URL comes from `VITE_API_BASE_URL` (see `src/lib/api.ts`)

## Getting started

```bash
npm install
npm run dev       # Vite dev server
npm run build      # tsc -b && vite build
npm run lint
npm run preview
```

## Architecture

- **Entry**: `src/main.tsx` mounts `RouterProvider` + `QueryClientProvider`. `src/App.tsx` is dead code (bootstrapping happens via `router.tsx`, not `App`).
- **Routing**: `src/router.tsx` defines all routes under a single `AppLayout` element (`src/ui/AppLayout.tsx`), which renders a sticky top bar with nav links and an `<Outlet />`.
- **API layer**: `src/lib/api.ts` is a single typed fetch client (`http<T>()` wrapper) exporting an `api` object with one method per backend endpoint, plus all TypeScript types for the domain model (Student, Submission, Evaluation, IfcAnalysis, rulesets, IDS/parameter check results, research metrics, etc.). No auth/token handling currently.
- **Client-side ruleset config**: `src/data/rulesets.ts` and `src/data/researchSuitability.ts` hold static catalog data and `localStorage`-backed helpers (active ruleset IDs, per-check disabled flags, assignment↔ruleset overrides) — these settings are **per-browser, not synced server-side** except where a ruleset is itself stored via the backend (custom rulesets/checks).
- **Styling**: one global stylesheet `src/styles.css` with CSS variables for color/radius/shadow tokens, plus a large set of component-specific classes (`.ruleset-*`, `.ev-*`, `.res-*`, `.rl-*`). `src/App.css` is unused leftover from the Vite template. Most pages also use inline `style={{...}}` for one-off layout tweaks.

## Routes / pages (`src/pages`)

| Route | Component | Purpose |
|---|---|---|
| `/` | `DashboardPage` | Backend health check, list of currently active rulesets (from localStorage config) with links to manage them. |
| `/students` | `StudentPage` (`StudentsPage`) | Searchable/filterable (name/email/matriculation, semester) student table; per-student delete and bulk delete-by-semester. |
| `/students/:id` | `StudentDetailPage` | Single student profile, per-assignment evaluation viewer/editor with a **raw JSON textarea** for rubric data (older/simplified editor than `/evaluate`), and a list of the student's submissions. |
| `/imports` | `ImportsPage` | Largest page. Two import modes: **Standard** (Moodle CSV + submissions ZIP upload, per assignment/semester/dataset code) and **Research** (IFC-only ZIP with auto-created students). Also: Assignment-2 IFC variant generator (per-student GUID-personalized IFC + identification CSV import), bulk IFC auto-grade for Assignment 1, bulk IFC→XKT conversion, and an import-run history table with delete. |
| `/submissions` | `SubmissionsPage` (default export) | Simple per-student/per-assignment submissions list. Notably **does not use react-query** (raw `useEffect` + `api.*` calls + local state) — inconsistent with the rest of the app. |
| `/results` | `ResultsPage` | Ranked results table per assignment with sorting, search, criterion pass/fail filter, research-suitability filter, semester filter, rank badges, score bars/colors, stats row (avg/min/max/count), CSV export links (summary/detailed/performance), and quick links into the 3D viewer / evaluation editor per row. Criteria columns are derived dynamically from each evaluation's stored `ruleset_snapshot`. |
| `/research` | `ResearchPage` | Research-dataset-only view of Assignment 1 evaluations: dataset/semester filters, XKT conversion trigger, "Conversion Metrics" and "Grading Metrics" report panels (grouped by semester/dataset, with CSV export + per-row detail tables), and a results table similar to `/results`. |
| `/evaluate` | `EvaluationPage` (default export) | The main grading workspace. Student pager (prev/next, semester filter, URL-param preselect from `/results` links), assignment tabs (1/2/3), and per-assignment rubric panels: **Assignment 1** — IFC auto-check, "apply all auto scores", IFC analysis viewer (spaces/storeys/object categories with pass/fail chips), research-suitability labeling, parameter-presence checker; **Assignment 2** — BCF topic viewer (with snapshot images, duplicate/GUID-match badges), BCF auto-grade, category-grouped rubric; **Assignment 3** — manual scoring against interior/exterior/overview rendering images. Also renders any assigned **custom ruleset** checks (including live "parameter" and "IDS" auto-checks), a comment field, PDF export, Moodle CSV export links, and an embedded compact `IFCViewer` for the Assignment 1 model. |
| `/rulesets` | `RulesetsPage` (default export) | Ruleset catalog/management UI. Built-in ruleset cards (expand to see grouped checks, toggle active/inactive, toggle individual checks on/off) plus custom ruleset cards (same, + edit/delete/assign-to-assignment). A large modal (`CreateRulesetModal`) lets instructors build custom rulesets from a merged check library (static catalog + backend-stored custom checks) or author new checks inline, including two auto-gradable check types: **Parameter presence** (element-type + parameter name) and **IDS** (upload/select an `.ids` file, proportional or all-or-nothing scoring). |
| `/viewer` | `ViewerPage` (`IFCViewer` default export) | Thin wrapper reading `?studentId=&submissionId=` and rendering the full-page `IFCViewer`. |

## Key components (`src/components`)

- **`IFCViewer.tsx`** (`@ts-nocheck`) — the 3D model viewer. Lazily loads `xeokit-sdk` + `WebIFC` from a CDN, converts/loads XKT (falling back to raw IFC), supports slicing plane, per-property visibility preferences (persisted to `localStorage`), GUID→"Construction Method" annotation mapping (also `localStorage`-persisted), and property-set inspection on click. Has a `compact` mode used when embedded inside `EvaluationPage`.
- **`ParameterChecker.tsx`** — reusable panel to run a "does element type X have parameter Y" check against a submission's IFC and show pass/fail counts; also exports the element-type group constants shared with the ruleset builder.
- **`NavBar.tsx`** — **currently unused / dead code.** A near-duplicate of the nav rendered inline inside `AppLayout.tsx` (missing the `/results`, `/research`, `/evaluate`, `/rulesets` links). Not imported anywhere.

## Notable inconsistencies to resolve during redesign

- `App.tsx` and `App.css` are unused leftovers from the Vite template.
- `NavBar.tsx` duplicates (and lags behind) the nav markup hardcoded in `AppLayout.tsx`.
- Data-fetching pattern is inconsistent: most pages use `@tanstack/react-query`; `SubmissionsPage` uses manual `useEffect`/state instead.
- Two different evaluation editors exist for the same data: the rich rubric UI on `/evaluate` and a raw JSON-textarea editor on `/students/:id`.
- No design system/component library — buttons, tables, badges, and form controls are all bespoke CSS classes with a lot of inline `style={{}}` sprinkled through pages (especially `ImportsPage`, `SubmissionsPage`, `ResultsPage`, `ResearchPage`).
- Styling is one large flat `styles.css` with page-prefixed class names (`ev-*`, `res-*`, `rl-*`, `ruleset-*`) rather than co-located/scoped styles.
- All user-facing errors are surfaced via `alert()` or plain inline text — no toast/notification system.
- Instructor ruleset preferences (active rulesets, disabled checks, assignment overrides) live in `localStorage` only, so they don't follow the instructor across browsers/devices.
