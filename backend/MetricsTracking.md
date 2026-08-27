# Backend Metrics Tracking

This document describes every metric tracked in the backend, how it is
measured, where it lives, and how to interpret it.

*Updated 2026-08-21: all nine gaps originally listed here have been
implemented (§7). This revision documents the resulting system.*

There is still **no external metrics/observability backend** (no Prometheus,
StatsD, OpenTelemetry, etc.) — that was a deliberate scope decision, not an
oversight: everything below is either a Postgres table queried through report
endpoints, or a lightweight in-process JSON endpoint. Two kinds of data now
exist side by side:

- **Domain metrics** — IFC file/conversion/grading/check performance, stored
  per `Submission` and aggregated by semester/dataset/use case. This is the
  data you use to compare datasets.
- **Durable event history** — an append-only log of every measured operation
  (`SubmissionMetricEvent`), which is what makes the domain metrics
  *reproducible*: every number in a report can be traced back to the
  individual measurements it was built from.

---

## 1. Where metrics are stored

Two places, serving different purposes:

1. **`Submission.index_meta["viewer_performance"]`** — a JSON blob on the
   `submissions` table ([models.py](app/db/models.py)), holding **running
   totals and last-values** per submission (e.g. `conversion_count`,
   `grading_time_total_s`, `last_conversion_s`). Fast to read for "what's the
   current state of this submission," cheap to keep in the same row. Written
   by [app/services/submission_metrics.py](app/services/submission_metrics.py).
   Convenience `@property` accessors on `Submission` (`model_file_size_mb`,
   `first_conversion_s`, `grading_time_s`, ...) expose it without callers
   needing to know the JSON shape.

2. **`submission_metric_events` table** (`models.SubmissionMetricEvent`,
   [models.py](app/db/models.py), migration
   [0009](alembic/versions/0009_add_submission_metric_events.py)) — an
   **append-only, immutable row per measured operation**: one XKT conversion
   attempt, one grading run, one IDS/BCF check. Unlike the JSON blob above,
   nothing here is ever overwritten, so this is what enables:
   - **Percentile stats** (median, p95) instead of just mean/min/max.
   - **Trend analysis** — did conversion time get worse over the semester?
   - **Bulk-operation accountability** — a background task's outcome (e.g.
     the XKT cache-warmup queued by `auto-grade-all-ifc`) survives past the
     point where the triggering HTTP response was already sent, tagged with
     a `batch_tag` you can look up afterwards via `GET /checker/metric-events`.

   Columns: `submission_id`, `kind` (`xkt_conversion` / `xkt_cache_hit` /
   `grading` / `ifc_analysis` / `ids_check` / `bcf_check`), `outcome`
   (`success` / `failure`), `elapsed_s`, `file_size_bytes`,
   `result_size_bytes`, `rss_delta_mb`, `error`, `batch_tag`, `extra` (JSON,
   e.g. `{"score_ratio": 0.82}` for an `ids_check`), `created_at`.
   Written via `record_metric_event()` in
   [submission_metrics.py](app/services/submission_metrics.py).

The two are complementary, not redundant: `viewer_performance` answers "what
is submission #42's state right now" in one row read; `submission_metric_events`
answers "show me every conversion attempt across the SS26 dataset, with
timestamps."

---

## 2. Metrics tracked per submission (`viewer_performance`)

| Field | Type | How it's measured | Meaning |
|---|---|---|---|
| `model_file`, `source_path`, `source_mtime` | string / float | Read from the IFC file on disk (`Path.stat()`) | Identifies which physical file the metrics below belong to. If the IFC is replaced (path or mtime changes), the whole `viewer_performance` block is **reset** so stale numbers from a previous upload don't linger. |
| `file_size_bytes` / `file_size_mb` | int / float | `os.stat().st_size`, converted with `bytes/(1024*1024)`, rounded to 3 decimals | Size of the uploaded IFC source file. Larger files generally take longer to parse/convert. |
| `ifc_schema` | string | Regex `FILE_SCHEMA(('...'))` read from the first 1 MB of the IFC header (no full parse) | IFC schema version (e.g. `IFC4`, `IFC2X3`). Used both as a metric and as an auto-grading criterion (`ifc_schema` in [model_checker.py](app/services/model_checker.py)). |
| `xkt_size_bytes` / `xkt_size_mb` | int / float | Size of the cached converted `.xkt` file (xeokit binary format) on disk | Size of the file actually streamed to the 3D viewer. |
| `size_reduction_percent` | float | `(1 - xkt_size/ifc_size) * 100`, rounded to 1 decimal | How much smaller the viewer payload is vs. the source IFC — proxy for viewer load efficiency. |
| `conversion_status` | `"success"` \| `"failed"` \| `"never_attempted"` | Set deterministically by `update_submission_performance_meta` / `mark_submission_conversion_failure` | **Single source of truth** for "was this submission's XKT ready." Replaces the old opportunistic 4-way fallback guess — every report now reads this one field (with the old fallback logic kept only for rows written before this field existed). |
| `xkt_request_count` | int (cumulative) | Incremented every time `get_or_convert_xkt_with_metrics` is called for this submission | Total number of viewer/conversion requests, hit or miss. |
| `last_operation` | `"cache_hit"` \| `"converted"` \| `"failed"` | Set from the outcome of the most recent XKT request | Quick status of the last attempt. |
| `last_operation_s` | float (seconds) | `time.perf_counter()` delta around the convert/cache-lookup call | Wall-clock duration of the most recent XKT operation (hit or convert). |
| `last_operation_at` | ISO8601 UTC string (second precision) | `now_utc_iso()` — [app/core/time.py](app/core/time.py) | Timestamp of the last XKT operation. Every timestamp in the backend now goes through this one helper. |
| `first_conversion_s` | float | Set once — the elapsed time of the **first ever** real conversion (not cache hit) for this file | "Cold start" cost: how long it took to convert this specific IFC to XKT the first time. |
| `last_conversion_s` | float | Elapsed time of the most recent real conversion | Useful if the file was re-converted (e.g. after cache invalidation). |
| `conversion_count` | int (cumulative) | Incremented on every real (non-cache-hit) conversion | How many times this file actually had to be converted (ideally 1). |
| `conversion_time_total_s` | float (cumulative) | Sum of all real conversion elapsed times | Total CPU/wall time spent converting this one file across its lifetime. Preferred over `first_conversion_s` when aggregating, since it accounts for re-conversions. |
| `cached_load_s` / `last_cached_load_s` | float | Elapsed time of a cache-hit lookup (`is_xkt_cache_valid` check + return) | Should be near-zero; a much larger value would indicate disk/IO slowness. |
| `cache_hit_count` | int (cumulative) | Incremented on every cache hit | How many times the viewer was able to reuse the cached XKT instead of reconverting. |
| `cache_hit_time_total_s` | float (cumulative) | Sum of cache-hit elapsed times | Total time spent servicing cache hits. |
| `failed_count` | int (cumulative) | Incremented in `mark_submission_conversion_failure` | Number of failed XKT conversion attempts (timeout, converter crash, missing file). |
| `last_error` | string | Exception message from the failed attempt | Cleared automatically as soon as a later attempt succeeds. |
| `grading_time_s` | float | Measured with `measure_resources()` around `auto_grade_assignment1(...)` in [checker.py](app/api/routes/checker.py) | Duration of the most recent automated rubric grading pass for this submission. |
| `grading_count` | int (cumulative) | Incremented every time auto-grading runs for this submission | How many times this submission has been (re-)graded. |
| `grading_time_total_s` | float (cumulative) | Sum of all grading durations | Total time spent grading this submission across runs. |
| `last_graded_at` | ISO8601 UTC string | `now_utc_iso()` | — |
| `last_grading_error` | string | Populated if grading raised an exception | Cleared on the next successful grading run. |
| `last_grading_rss_delta_mb` | float | Process RSS delta measured by `measure_resources()` around the grading call ([resource_metrics.py](app/services/resource_metrics.py)) | Memory footprint of grading this specific file — correlates with file size/complexity; a spike flags a model worth investigating for memory use. Whole-process RSS, not perfectly request-isolated (see §6). Requires `psutil` (in requirements.txt); degrades to elapsed-time-only if it's ever missing. |
| `ids_check_count`, `last_ids_check_score_ratio`, `last_ids_check_status`, `last_ids_check_at` | int / float / bool / string | Written by `POST /checker/submissions/{id}/ids-check` after each run | IDS (IfcTester) check pass ratio for the most recent run against this submission. |
| `bcf_check_count`, `last_bcf_check_matched`, `last_bcf_check_total`, `last_bcf_check_match_ratio`, `last_bcf_check_at` | int / float / string | Written by `GET /checker/submissions/{id}/bcf-auto-grade` after each run | BCF GUID-matching check results for the most recent run. |

**Where these are recorded from:** submission import
([submissions_zip.py](app/services/imports/submissions_zip.py),
[research_zip.py](app/services/imports/research_zip.py)), the XKT viewer
endpoint ([xkt.py](app/api/routes/xkt.py)), student-facing model viewing
([students.py](app/api/routes/students.py)), and grading/check endpoints
([checker.py](app/api/routes/checker.py)). Every one of these call sites also
now writes a matching `SubmissionMetricEvent` row (§1.2).

---

## 3. Grading / evaluation metrics (`Evaluation` table)

| Field | How measured | Meaning |
|---|---|---|
| `total_score` | Sum of per-criterion scores in `Evaluation.data` (`_sum_scores`) | The student's total rubric score for an assignment. Combines auto-graded criteria (schema, spatial breakdown, room setup, room areas, object types, wall types — see [model_checker.py](app/services/model_checker.py)) with manually entered ones. |
| `research_suitability` | Manually set label (`suitable`, `potentially_suitable`, `needs_manual_review`, `unsuitable`, or unset) | Instructor/researcher judgment on whether a submission is usable as research data. |
| `research_reason_code` | Manually set free-form code | Explains *why* a suitability label was chosen. |

These aren't "measured" by a stopwatch — they're computed/entered values, but
are aggregated the same way as the performance metrics (see below).

---

## 4. Aggregate report endpoints

All group by **semester**, **dataset**, or **use case** (`?group_by=`), take
an optional `?groups=A&groups=B` filter, and support `?format=csv` for
export. Every stats object below (`{count, min, max, mean, median, p95}`) is
produced by the single shared `stats_from_values()` helper in
[app/services/metrics_reporting.py](app/services/metrics_reporting.py).

- **`GET /xkt/metrics-report`** (+ `-details`) — IFC file size and IFC→XKT
  conversion performance: `ifc_files_submitted`, `models_successfully_converted`,
  `models_failed`, `models_never_attempted` (from `conversion_status`),
  `file_size_range_mb`, `total_conversion_time_s`,
  `mean_conversion_time_per_model_s` plus the additive
  `median_conversion_time_per_model_s` / `p95_conversion_time_per_model_s`,
  `size_reduction_percent_mean`, `cache_hits_on_repeat_loads`,
  `cache_warm_up_entries_queued`. **This is the primary endpoint for
  comparing datasets/semesters on conversion performance.**
- **`GET /checker/grading-metrics-report`** (+ `-details`) — `ifc_files_submitted`,
  `models_graded`, `total_grading_time_s`, `mean_grading_time_per_model_s`,
  plus `median_grading_time_per_model_s` / `p95_grading_time_per_model_s`.
- **`GET /checker/grading-quality-report`** — `evaluations_scored`,
  `mean_total_score`, `median_total_score`, `p95_total_score`,
  `min_total_score`, `max_total_score`, and `suitability_counts` (a histogram
  over the `research_suitability` buckets).
- **`GET /checker/check-quality-report`** *(new)* — IDS score-ratio and BCF
  GUID-match-ratio stats per group, sourced from the `last_ids_check_*` /
  `last_bcf_check_*` fields in §2. Complements grading-quality with
  check-level accuracy, not just overall rubric score.
- **`GET /checker/metric-events`** *(new)* — raw `SubmissionMetricEvent` rows,
  filterable by `batch_tag`, `submission_id`, `kind`, `outcome`. Use this to
  look up a bulk operation's outcome after its triggering request already
  returned (see next bullet), or to build your own time-series view.
- **`POST /checker/submissions/auto-grade-all-ifc`** — bulk re-grade +
  cache-warm every IFC for an assignment. Returns a run summary with
  `file_size_mb` / `conversion_time_s` / `cached_load_time_s` /
  `grading_time_s` as full stats objects (still readable as `.min`/`.max` by
  existing callers — median/p95/count are additive), plus `batch_tag`. Fixed:
  **`conversion_failures` used to be hardcoded to `0`**; it now counts
  failures actually observed during the request (cache-hit-lookup failures).
  Fresh conversions for previously-unconverted files are still queued to a
  background warmup task and can't be known synchronously — look those up via
  `GET /checker/metric-events?batch_tag=<the returned batch_tag>` once the
  background task finishes (or per-submission `failed_count`).
- **`GET /metrics/http`** *(new)* — per-route HTTP request count, latency
  stats, and error rate ([http_metrics.py](app/core/http_metrics.py)). Not
  domain data — this is "is the API itself slow/erroring," in-process only
  (see §6 caveat).

## 5. Standalone analysis scripts (backend/scripts/)

Both scripts now call the **same aggregation functions** the API endpoints
use (`app/services/metrics_reporting.py`), so the CLI and the API can no
longer silently compute different numbers from the same submissions:

- **[xkt_metrics_report.py](scripts/xkt_metrics_report.py)** — thin CLI
  wrapper around `collect_xkt_conversion_metrics()`, the same function behind
  `GET /xkt/metrics-report`. Prints a text table (with median/p95) or
  `--json`. Supports `--group-by semester|dataset|use_case`.
- **[measure_xkt_conversions.py](scripts/measure_xkt_conversions.py)** — a
  benchmarking tool: iterates every submission for an assignment, optionally
  deletes the cached XKT first (`--force`) to force a cold conversion, times
  each conversion, and writes a CSV. Each run now tags itself with a
  `batch_tag` (printed at start) and writes a matching
  `SubmissionMetricEvent` row per submission, so a benchmark run's results
  are durably queryable afterwards via `GET /checker/metric-events?batch_tag=...`,
  not just sitting in a local CSV file.

---

## 6. How to read the numbers (quick reference)

- **`*_total_s` fields** are cumulative sums across the submission's whole
  history — they grow every time the operation runs again, they are **not**
  reset per request.
- **`*_count` fields** are simple counters, paired with the `*_total_s`
  field to derive a mean (`total / count`).
- **`last_*` fields** reflect only the most recent event and get overwritten
  each time — for history, use `submission_metric_events` (§1.2), not these.
- **`conversion_status`** is the one field to check for "did this submission's
  XKT conversion succeed" — don't re-derive it from `first_conversion_s`/
  `xkt_size_mb` presence in new code, since `conversion_status` is now written
  deterministically at every write site.
- **Cache hit vs. conversion** — a "conversion" means the IFC→XKT converter
  subprocess actually ran (expensive, seconds); a "cache hit" means the
  on-disk `.xkt` was reused because it's newer than the source IFC (cheap,
  near-instant). A high `cache_hit_count` relative to `xkt_request_count` is
  good. A resubmission of the IFC resets the whole block, so the next load is
  always a genuine first conversion again.
- **`size_reduction_percent`** close to 0% or negative would flag an
  unusually inefficient conversion — worth investigating for that model.
- **Stats objects (`{min, max, mean, median, p95, count}`)** — prefer
  `median`/`p95` over `mean` when comparing datasets: conversion time is
  right-skewed (most files fast, a handful of huge ones slow), so a couple of
  outliers can move the mean a lot more than they move the median. `count`
  tells you how many samples backed the stat — a `p95` from 3 samples is not
  as trustworthy as one from 300.
- **`rss_delta_mb`** is whole-process memory delta, not a hard per-request
  isolation — under concurrent requests it can include churn from other
  in-flight work. Treat it as a signal for "which files/operations correlate
  with high memory," not a precise profiler.
- **`GET /metrics/http`** counters live in this process's memory only and
  reset on restart; if the API ever runs multiple worker processes, each
  worker has independent counters.
- **Report stats with `null`/`-`** simply mean no submissions in that group
  had the relevant field populated yet (e.g. never viewed / never graded /
  never checked).

---

## 7. 2026-08-21 improvements (resolved)

All nine gaps previously listed here are implemented:

1. **`conversion_failures` accuracy bug** — fixed in `auto_grade_all_ifc`; see §4.
2. **Event history** — added `submission_metric_events` table + `record_metric_event()`; see §1.2.
3. **HTTP/API-level metrics** — added `HttpMetricsMiddleware` + `GET /metrics/http`; see §4, §6.
4. **Process/resource metrics** — added `measure_resources()` (psutil-backed, degrades gracefully without it) around grading, IFC analysis, and IDS checks; see §2 (`last_grading_rss_delta_mb`), [resource_metrics.py](app/services/resource_metrics.py).
5. **Median/p95 statistics** — `stats_from_values()` now backs every report; see §4.
6. **`conversion_status` field** — written deterministically instead of guessed; see §2, §6.
7. **Grading-quality metrics for IDS/BCF checks** — persisted per submission and exposed via `GET /checker/check-quality-report`; see §2, §4.
8. **Shared timestamp helper** — `now_utc_iso()` in [app/core/time.py](app/core/time.py), used everywhere a metric timestamp is written.
9. **Scripts vs. API duplication** — both `xkt_metrics_report.py` and `GET /xkt/metrics-report` (previously two *different* near-duplicate implementations, plus the API one had subtly different "successfully converted" logic than the script) now call one shared `collect_xkt_conversion_metrics()`; see §5.

### Known remaining limitations

- `GET /metrics/http` is single-process only (no aggregation across workers).
- `rss_delta_mb` is whole-process, not request-isolated (see §6).
- IDS/BCF quality data only exists for submissions that have had a check run
  through the API since this change — there's no backfill for historical runs.
- XKT conversion itself runs as an external Node subprocess
  (`convert2xkt`), so `measure_resources()` can't see *its* memory use, only
  the Python process's overhead around invoking it.
