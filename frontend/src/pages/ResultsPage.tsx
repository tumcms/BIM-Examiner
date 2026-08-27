import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import type { EvaluationSummary } from "../lib/api";
import { useUseCase } from "../state/UseCaseContext";
import {
  ASSIGNMENT_RULESET_IDS,
  type CheckItem,
} from "../data/rulesets";
import {
  RESEARCH_SUITABILITY_OPTIONS,
  researchReasonLabel,
  researchSuitabilityLabel,
} from "../data/researchSuitability";

// ─────────────────────────────────────────────────────────────────────────────
// Rubric metadata – derived from the shared ruleset catalog
// ─────────────────────────────────────────────────────────────────────────────

type CriterionMeta = { key: string; label: string; maxScore: number; custom?: boolean };

/** Shorten a catalog label for a compact column header. */
function shortLabel(c: CheckItem): string {
  const parts = c.label.split(" – ");
  return parts[parts.length - 1];
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function pct(score: number, max: number) {
  if (max === 0) return 0;
  return Math.round((score / max) * 100);
}

function scoreColor(p: number) {
  if (p >= 75) return "var(--res-green)";
  if (p >= 50) return "var(--res-yellow)";
  return "var(--res-red)";
}

function formatMetric(value?: number | null, digits = 3) {
  if (value === null || value === undefined) return "-";
  return value.toFixed(digits).replace(/\.?0+$/, "");
}

function performanceSortValue(ev: EvaluationSummary, key: string): number | string {
  const sub = ev.submission;
  if (key === "model_file_size_mb") return sub?.model_file_size_mb ?? -1;
  if (key === "first_conversion_s") return sub?.first_conversion_s ?? -1;
  if (key === "cached_load_s") return sub?.cached_load_s ?? -1;
  if (key === "ifc_schema") return sub?.ifc_schema ?? "";
  return "";
}

function ScoreBar({ score, max }: { score: number; max: number }) {
  const p = pct(score, max);
  return (
    <div className="res-bar">
      <div className="res-bar__fill" style={{ width: `${p}%`, background: scoreColor(p) }} />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Score cell component
// ─────────────────────────────────────────────────────────────────────────────

function ScoreCell({ score, max }: { score: number; max: number }) {
  const p = pct(score, max);
  return (
    <span className="res-score-cell" style={{ color: scoreColor(p) }}>
      {score}
    </span>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ResultsPage
// ─────────────────────────────────────────────────────────────────────────────

type SortDir = "asc" | "desc";

export function ResultsPage() {
  const [searchParams] = useSearchParams();
  const { activeUseCase, isLoading: useCaseLoading, setActiveUseCaseId } = useUseCase();

  // Deep link with ?useCaseId= but no active use case in context yet (e.g. a bookmarked link).
  useEffect(() => {
    const urlUseCaseId = searchParams.get("useCaseId");
    if (urlUseCaseId && !activeUseCase && !useCaseLoading) {
      setActiveUseCaseId(Number(urlUseCaseId));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [assignmentNo, setAssignmentNo] = useState(1);
  const [sortKey, setSortKey] = useState<string>("total_score");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [filterCriterion, setFilterCriterion] = useState<string>("all");
  const [filterPass, setFilterPass] = useState<"all" | "pass" | "fail">("all");
  const [filterSuitability, setFilterSuitability] = useState<string>("all");
  const [search, setSearch] = useState("");

  // Fetch custom rulesets so we can append assigned ones to the criteria columns
  const { data: customRulesets = [] } = useQuery({
    queryKey: ["custom-rulesets"],
    queryFn: () => api.listCustomRulesets(),
  });

  const { data: builtinRulesets = [] } = useQuery({
    queryKey: ["builtin-rulesets"],
    queryFn: () => api.listBuiltinRulesets(),
  });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["evaluations-list", assignmentNo, activeUseCase?.id],
    queryFn: () => api.listEvaluations(assignmentNo, undefined, activeUseCase!.id),
    enabled: !!activeUseCase,
  });

  // Build criteria from active rulesets, respecting per-check disable flags
  const criteria: CriterionMeta[] = useMemo(() => {
    const snapshotCriteria = new Map<string, CriterionMeta>();
    for (const ev of data ?? []) {
      for (const ruleset of ev.ruleset_snapshot?.rulesets ?? []) {
        const disabled = new Set(ruleset.disabledChecks ?? []);
        for (const check of ruleset.checks) {
          if (!disabled.has(check.key)) {
            snapshotCriteria.set(check.key, {
              key: check.key,
              label: shortLabel(check),
              maxScore: check.maxScore,
              custom: ruleset.source === "custom",
            });
          }
        }
      }
    }
    if (snapshotCriteria.size > 0) {
      return [...snapshotCriteria.values()];
    }

    const activeIds = new Set(activeUseCase?.active_ruleset_ids ?? []);
    const disabledMap = activeUseCase?.disabled_check_keys ?? {};
    const overrides = activeUseCase?.assignment_ruleset_overrides ?? {};
    const result: CriterionMeta[] = [];

    // Built-in ruleset for this assignment.
    const builtInId = ASSIGNMENT_RULESET_IDS[assignmentNo as 1 | 2 | 3];
    if (builtInId && activeIds.has(builtInId)) {
      const builtIn = builtinRulesets.find((r) => r.id === builtInId);
      if (builtIn) {
        const disabled = new Set(disabledMap[builtInId] ?? []);
        for (const check of builtIn.checks) {
          if (!disabled.has(check.key)) {
            result.push({ key: check.key, label: shortLabel(check), maxScore: check.maxScore });
          }
        }
      }
    }

    // Custom ruleset assigned to this assignment, if active
    const assignedKey = overrides[String(assignmentNo)]; // e.g. "custom-5"
    if (assignedKey && activeIds.has(assignedKey)) {
      const id = parseInt(assignedKey.replace("custom-", ""), 10);
      const ruleset = customRulesets.find((r) => r.id === id);
      if (ruleset) {
        const disabled = new Set(disabledMap[assignedKey] ?? []);
        for (const check of ruleset.checks as CheckItem[]) {
          if (!disabled.has(check.key)) {
            result.push({ key: check.key, label: shortLabel(check), maxScore: check.maxScore, custom: true });
          }
        }
      }
    }

    return result;
  }, [assignmentNo, builtinRulesets, customRulesets, data, activeUseCase]);

  const maxTotal = useMemo(
    () => criteria.reduce((s, c) => s + c.maxScore, 0),
    [criteria]
  );

  // ── Sort & filter ──────────────────────────────────────────────────────────

  const rows: EvaluationSummary[] = useMemo(() => {
    if (!data) return [];

    let filtered = data.filter((ev) => {
      // Text search on student name or matriculation ID
      if (search.trim()) {
        const q = search.toLowerCase();
        const name = ev.student.full_name.toLowerCase();
        const mat = (ev.student.matriculation_id ?? "").toLowerCase();
        if (!name.includes(q) && !mat.includes(q)) return false;
      }
      // Criterion filter
      if (filterCriterion !== "all") {
        const criterion = criteria.find((c) => c.key === filterCriterion);
        if (criterion) {
          const score = ev.data[filterCriterion] ?? 0;
          if (filterPass === "pass" && score < criterion.maxScore) return false;
          if (filterPass === "fail" && score >= criterion.maxScore) return false;
        }
      }
      // Suitability filter (assignment 1 only)
      if (assignmentNo === 1 && filterSuitability !== "all") {
        if (filterSuitability === "unlabeled") {
          if (ev.research_suitability) return false;
        } else if (ev.research_suitability !== filterSuitability) {
          return false;
        }
      }
      return true;
    });

    filtered.sort((a, b) => {
      let aVal: number | string;
      let bVal: number | string;
      if (sortKey === "total_score") {
        aVal = a.total_score;
        bVal = b.total_score;
      } else if (sortKey === "research_suitability") {
        aVal = researchSuitabilityLabel(a.research_suitability);
        bVal = researchSuitabilityLabel(b.research_suitability);
      } else if (sortKey === "research_reason_code") {
        aVal = researchReasonLabel(a.research_reason_code);
        bVal = researchReasonLabel(b.research_reason_code);
      } else if (
        sortKey === "model_file_size_mb" ||
        sortKey === "first_conversion_s" ||
        sortKey === "cached_load_s" ||
        sortKey === "ifc_schema"
      ) {
        aVal = performanceSortValue(a, sortKey);
        bVal = performanceSortValue(b, sortKey);
      } else {
        aVal = a.data[sortKey] ?? 0;
        bVal = b.data[sortKey] ?? 0;
      }
      if (typeof aVal === "string" || typeof bVal === "string") {
        const cmp = String(aVal).localeCompare(String(bVal));
        return sortDir === "desc" ? -cmp : cmp;
      }
      return sortDir === "desc" ? Number(bVal) - Number(aVal) : Number(aVal) - Number(bVal);
    });

    return filtered;
  }, [
    data,
    sortKey,
    sortDir,
    filterCriterion,
    filterPass,
    filterSuitability,
    search,
    criteria,
    assignmentNo,
  ]);

  function toggleSort(key: string) {
    if (sortKey === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  function SortIcon({ k }: { k: string }) {
    if (sortKey !== k) return <span className="res-sort-icon res-sort-icon--inactive">↕</span>;
    return <span className="res-sort-icon">{sortDir === "desc" ? "↓" : "↑"}</span>;
  }

  // ── Stats ──────────────────────────────────────────────────────────────────

  const stats = useMemo(() => {
    if (!rows.length) return null;
    const scores = rows.map((r) => r.total_score);
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    const max = Math.max(...scores);
    const min = Math.min(...scores);
    return { avg, max, min, count: rows.length };
  }, [rows]);

  // ── Rank index (based on full sorted data, not filtered) ───────────────────

  const rankMap = useMemo(() => {
    if (!data) return new Map<number, number>();
    const sorted = [...data].sort((a, b) => b.total_score - a.total_score);
    return new Map(sorted.map((r, i) => [r.id, i + 1]));
  }, [data]);

  const showPerformanceColumns =
    assignmentNo === 1 || rows.some((r) => r.submission?.ifc_schema || r.submission?.model_file_size_mb);

  // ─────────────────────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────────────────────

  if (useCaseLoading) return <div className="card">Loading…</div>;
  if (!activeUseCase) {
    return (
      <div>
        <h1>Results</h1>
        <div className="card" style={{ textAlign: "center", padding: 40 }}>
          <p>No use case selected.</p>
          <p className="small" style={{ color: "var(--gray-400)", marginBottom: 16 }}>
            Start or resume a Teaching or Research use case from the Dashboard, then continue to
            Results from there.
          </p>
          <Link to="/" className="btn">Go to Dashboard</Link>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* ── Header ──────────────────────────────────────────────────────── */}
      <div className="page-header" style={{ marginBottom: 16 }}>
        <div>
          <div className="row" style={{ alignItems: "center", gap: 10, marginBottom: 4 }}>
            <span className={`pipeline-kind-badge pipeline-kind-badge--${activeUseCase.kind}`}>
              {activeUseCase.kind === "teaching" ? "Teaching" : "Research"}
            </span>
            <span style={{ fontWeight: 700 }}>{activeUseCase.name}</span>
          </div>
          <h1 className="page-title">Results</h1>
          <p className="page-subtitle">
            Ranked overview of all evaluated submissions per assignment.
          </p>
        </div>
        <div className="res-assignment-tabs">
          {[1, 2, 3].map((n) => (
            <button
              key={n}
              className={`res-tab${assignmentNo === n ? " res-tab--active" : ""}`}
              onClick={() => {
                setAssignmentNo(n);
                setSortKey("total_score");
                setSortDir("desc");
                setFilterCriterion("all");
                setFilterPass("all");
                setFilterSuitability("all");
                setSearch("");
              }}
            >
              A{n}
            </button>
          ))}
        </div>
      </div>

      {/* ── Stats summary ────────────────────────────────────────────────── */}
      {stats && (
        <div className="res-stats-row">
          <div className="res-stat-card">
            <div className="res-stat-card__value">{stats.count}</div>
            <div className="res-stat-card__label">Evaluated</div>
          </div>
          <div className="res-stat-card">
            <div className="res-stat-card__value">{stats.avg.toFixed(2)}</div>
            <div className="res-stat-card__label">Avg score</div>
          </div>
          <div className="res-stat-card res-stat-card--best">
            <div className="res-stat-card__value">{stats.max}</div>
            <div className="res-stat-card__label">Best</div>
          </div>
          <div className="res-stat-card res-stat-card--worst">
            <div className="res-stat-card__value">{stats.min}</div>
            <div className="res-stat-card__label">Lowest</div>
          </div>
          <div className="res-stat-card">
            <div className="res-stat-card__value">{maxTotal}</div>
            <div className="res-stat-card__label">Max pts</div>
          </div>
          <button
            className="btn-ghost res-export-btn"
            style={{ marginRight: 8 }}
            onClick={() => refetch()}
          >
            ↺ Refresh
          </button>
          <a
            href={api.exportEvaluationsUrl(assignmentNo, undefined, activeUseCase.id)}
            className="btn-ghost res-export-btn"
            download
          >
            ↓ Export CSV
          </a>
          <a
            href={api.exportDetailedEvaluationsUrl(assignmentNo, undefined, activeUseCase.id)}
            className="btn-ghost res-export-btn"
            download
          >
            ↓ Detailed CSV
          </a>
          <a
            href={api.exportModelPerformanceUrl(assignmentNo, undefined, activeUseCase.id)}
            className="btn-ghost res-export-btn"
            download
          >
            ↓ Performance CSV
          </a>
        </div>
      )}

      {/* ── Filters ──────────────────────────────────────────────────────── */}
      <div className="card res-filters">
        <div className="res-filters__row">
          <div>
            <label className="small">Search student</label>
            <input
              type="text"
              placeholder="Name or matric. ID…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ minWidth: 200 }}
            />
          </div>
          <div>
            <label className="small">Filter by criterion</label>
            <select
              value={filterCriterion}
              onChange={(e) => {
                setFilterCriterion(e.target.value);
                setFilterPass("all");
              }}
            >
              <option value="all">All criteria</option>
              {criteria.map((c) => (
                <option key={c.key} value={c.key}>{c.label}</option>
              ))}
            </select>
          </div>
          {filterCriterion !== "all" && (
            <div>
              <label className="small">Pass / fail</label>
              <select
                value={filterPass}
                onChange={(e) => setFilterPass(e.target.value as typeof filterPass)}
              >
                <option value="all">Any</option>
                <option value="pass">Full marks only</option>
                <option value="fail">Below full marks</option>
              </select>
            </div>
          )}
          {assignmentNo === 1 && (
            <div>
              <label className="small">Suitability</label>
              <select
                value={filterSuitability}
                onChange={(e) => setFilterSuitability(e.target.value)}
              >
                <option value="all">All suitability</option>
                {RESEARCH_SUITABILITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
                <option value="unlabeled">Not labeled</option>
              </select>
            </div>
          )}
          <button
            className="btn-ghost"
            style={{ alignSelf: "flex-end" }}
            onClick={() => {
              setSearch("");
              setFilterCriterion("all");
              setFilterPass("all");
              setFilterSuitability("all");
              setSortKey("total_score");
              setSortDir("desc");
            }}
          >
            Reset
          </button>
        </div>
      </div>

      {/* ── Table ────────────────────────────────────────────────────────── */}
      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        {isLoading && (
          <div style={{ padding: "40px", textAlign: "center", color: "var(--gray-400)" }}>
            Loading…
          </div>
        )}
        {isError && (
          <div style={{ padding: "20px", color: "#b91c1c" }}>
            Error: {(error as Error).message}{" "}
            <button className="btn-ghost" onClick={() => refetch()}>Retry</button>
          </div>
        )}
        {!isLoading && !isError && rows.length === 0 && (
          <div style={{ padding: "40px", textAlign: "center", color: "var(--gray-400)" }}>
            {data && data.length === 0
              ? "No evaluations found for this assignment yet."
              : "No students match the current filter."}
          </div>
        )}
        {rows.length > 0 && (
          <div className="res-table-wrapper">
            <table className="table res-table">
              <thead>
                <tr>
                  <th className="res-th-rank">#</th>
                  <th className="res-th-name">Student</th>
                  {showPerformanceColumns && (
                    <>
                      <th
                        className="res-th-performance res-th--sortable"
                        onClick={() => toggleSort("model_file_size_mb")}
                      >
                        Size MB <SortIcon k="model_file_size_mb" />
                      </th>
                      <th
                        className="res-th-performance res-th--sortable"
                        onClick={() => toggleSort("first_conversion_s")}
                      >
                        Convert s <SortIcon k="first_conversion_s" />
                      </th>
                      <th
                        className="res-th-performance res-th--sortable"
                        onClick={() => toggleSort("cached_load_s")}
                      >
                        Cached s <SortIcon k="cached_load_s" />
                      </th>
                      <th
                        className="res-th-performance res-th--sortable"
                        onClick={() => toggleSort("ifc_schema")}
                      >
                        Schema <SortIcon k="ifc_schema" />
                      </th>
                    </>
                  )}
                  <th
                    className="res-th-score res-th--sortable"
                    onClick={() => toggleSort("total_score")}
                  >
                    Total <SortIcon k="total_score" />
                  </th>
                  <th className="res-th-bar"></th>
                  {assignmentNo === 1 && (
                    <>
                      <th
                        className="res-th-research res-th--sortable"
                        onClick={() => toggleSort("research_suitability")}
                      >
                        Suitability <SortIcon k="research_suitability" />
                      </th>
                      <th
                        className="res-th-reason res-th--sortable"
                        onClick={() => toggleSort("research_reason_code")}
                      >
                        Reason <SortIcon k="research_reason_code" />
                      </th>
                    </>
                  )}
                  {criteria.map((c) => (
                    <th
                      key={c.key}
                      className={`res-th-criterion res-th--sortable${c.custom ? " res-th--custom" : ""}`}
                      title={`${c.label} (max ${c.maxScore})${c.custom ? " – custom check" : ""}`}
                      onClick={() => toggleSort(c.key)}
                    >
                      {c.label} <SortIcon k={c.key} />
                    </th>
                  ))}
                  <th className="res-th-actions">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((ev) => {
                  const rank = rankMap.get(ev.id) ?? "–";
                  const hasIfc = !!ev.submission?.id;
                  const viewerUrl = hasIfc
                    ? `/viewer?studentId=${ev.student_id}&submissionId=${ev.submission!.id}`
                    : null;
                  const evalUrl = `/evaluate?studentId=${ev.student_id}&assignmentNo=${assignmentNo}&useCaseId=${activeUseCase.id}`;
                  const p = pct(ev.total_score, maxTotal);

                  return (
                    <tr key={ev.id} className="res-row">
                      <td className="res-td-rank">
                        <span className={`res-rank${typeof rank === "number" && rank <= 3 ? ` res-rank--top${rank}` : ""}`}>
                          {rank}
                        </span>
                      </td>
                      <td className="res-td-name">
                        <div className="res-student-name">{ev.student.full_name}</div>
                        {ev.student.matriculation_id && (
                          <div className="res-student-mat">{ev.student.matriculation_id}</div>
                        )}
                      </td>
                      {showPerformanceColumns && (
                        <>
                          <td
                            className="res-td-performance"
                            title={ev.submission?.model_file ?? ev.submission?.ifc_path ?? ""}
                          >
                            {formatMetric(ev.submission?.model_file_size_mb, 2)}
                          </td>
                          <td className="res-td-performance">
                            {formatMetric(ev.submission?.first_conversion_s)}
                          </td>
                          <td className="res-td-performance">
                            {formatMetric(ev.submission?.cached_load_s)}
                          </td>
                          <td className="res-td-performance">
                            {ev.submission?.ifc_schema ?? "-"}
                          </td>
                        </>
                      )}
                      <td className="res-td-score">
                        <span className="res-total-score" style={{ color: scoreColor(p) }}>
                          {ev.total_score}
                        </span>
                        <span className="res-total-max">/{maxTotal}</span>
                      </td>
                      <td className="res-td-bar">
                        <ScoreBar score={ev.total_score} max={maxTotal} />
                      </td>
                      {assignmentNo === 1 && (
                        <>
                          <td className="res-td-research">
                            <span
                              className={`res-research-badge ${
                                ev.research_suitability
                                  ? `res-research-badge--${ev.research_suitability}`
                                  : "res-research-badge--empty"
                              }`}
                            >
                              {researchSuitabilityLabel(ev.research_suitability)}
                            </span>
                          </td>
                          <td className="res-td-reason">
                            {researchReasonLabel(ev.research_reason_code)}
                          </td>
                        </>
                      )}
                      {criteria.map((c) => (
                        <td key={c.key} className="res-td-criterion">
                          <ScoreCell score={ev.data[c.key] ?? 0} max={c.maxScore} />
                          <span className="res-crit-max">/{c.maxScore}</span>
                        </td>
                      ))}
                      <td className="res-td-actions">
                        <div className="res-actions">
                          {viewerUrl ? (
                            <Link
                              to={viewerUrl}
                              className="res-action-btn res-action-btn--viewer"
                              title="Open model in IFC Viewer"
                            >
                              3D
                            </Link>
                          ) : (
                            <span
                              className="res-action-btn res-action-btn--viewer res-action-btn--disabled"
                              title="No IFC file available"
                            >
                              3D
                            </span>
                          )}
                          <Link
                            to={evalUrl}
                            className="res-action-btn res-action-btn--eval"
                            title="Open evaluation"
                          >
                            ✎
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {rows.length > 0 && (
        <div className="small" style={{ marginTop: 8, textAlign: "right" }}>
          Showing {rows.length} of {data?.length ?? 0} evaluated students
        </div>
      )}
    </div>
  );
}

