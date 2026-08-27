import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import type {
  CheckQualityMetricsRow,
  GradingMetricsReportRow,
  GradingQualityMetricsRow,
  MetricsGroupBy,
  XktMetricsReportRow,
} from "../lib/api";
import { BarChart } from "../components/BarChart";
import { RESEARCH_SUITABILITY_OPTIONS } from "../data/researchSuitability";

const ASSIGNMENT_OPTIONS = [1, 2, 3];

// Stable references so `data ?? EMPTY` doesn't hand useMemo a fresh array every
// render while a query is loading/undefined.
const EMPTY_XKT_ROWS: XktMetricsReportRow[] = [];
const EMPTY_GRADING_ROWS: GradingMetricsReportRow[] = [];
const EMPTY_QUALITY_ROWS: GradingQualityMetricsRow[] = [];
const EMPTY_CHECK_ROWS: CheckQualityMetricsRow[] = [];

function parseGroups(value: string): string[] {
  return value
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

function fmtSeconds(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "-";
  if (value < 60) return `${value.toFixed(digits)} s`;
  const mins = Math.floor(value / 60);
  const secs = Math.round(value - mins * 60);
  return `${mins} min ${secs} s`;
}

function fmtTotalSeconds(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0 s";
  const mins = Math.floor(value / 60);
  const secs = Math.round(value - mins * 60);
  return mins > 0 ? `${mins} min ${secs} s` : `${secs} s`;
}

function fmtPercent(value: number | null | undefined, digits = 0): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${(value * 100).toFixed(digits)}%`;
}

function fmtMb(value: number | null | undefined, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${value.toFixed(digits)} MB`;
}

function fmtSizeRange(range: { min: number | null; max: number | null }): string {
  if (range.min == null || range.max == null) return "-";
  return `${range.min.toFixed(1)}-${range.max.toFixed(1)} MB`;
}

function fmtMs(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return value < 1000 ? `${value.toFixed(1)} ms` : `${(value / 1000).toFixed(2)} s`;
}

function scoreColor(pct: number): string {
  if (pct >= 75) return "var(--res-green)";
  if (pct >= 50) return "var(--res-yellow)";
  return "var(--res-red)";
}

// A valid pooled mean across groups: sum(total)/sum(count) — never an average of per-group averages.
function weightedRate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

function bestWorst<T>(
  rows: T[],
  selector: (row: T) => number | null,
  better: "lower" | "higher",
): { best: T | null; worst: T | null } {
  let best: T | null = null;
  let worst: T | null = null;
  let bestVal = better === "lower" ? Infinity : -Infinity;
  let worstVal = better === "lower" ? -Infinity : Infinity;
  for (const row of rows) {
    const v = selector(row);
    if (v == null) continue;
    if (better === "lower" ? v < bestVal : v > bestVal) {
      bestVal = v;
      best = row;
    }
    if (better === "lower" ? v > worstVal : v < worstVal) {
      worstVal = v;
      worst = row;
    }
  }
  return { best, worst };
}

function StatCard({
  value,
  label,
  variant,
}: {
  value: ReactNode;
  label: string;
  variant?: "best" | "worst";
}) {
  return (
    <div className={variant ? `res-stat-card res-stat-card--${variant}` : "res-stat-card"}>
      <div className="res-stat-card__value">{value}</div>
      <div className="res-stat-card__label">{label}</div>
    </div>
  );
}

function StatusBreakdownBar({
  label,
  success,
  failed,
  pending,
}: {
  label: string;
  success: number;
  failed: number;
  pending: number;
}) {
  const total = success + failed + pending;
  return (
    <div className="cmp-suitability-row">
      <div className="cmp-chart__label" title={label}>{label}</div>
      <div className="cmp-suitability-track">
        {total === 0 ? null : (
          <>
            {success > 0 && (
              <div
                className="cmp-suitability-segment"
                style={{ width: `${(success / total) * 100}%`, background: "var(--res-green)" }}
                title={`Converted: ${success}`}
              />
            )}
            {failed > 0 && (
              <div
                className="cmp-suitability-segment"
                style={{ width: `${(failed / total) * 100}%`, background: "var(--res-red)" }}
                title={`Failed: ${failed}`}
              />
            )}
            {pending > 0 && (
              <div
                className="cmp-suitability-segment"
                style={{ width: `${(pending / total) * 100}%`, background: "var(--gray-300)" }}
                title={`Never attempted: ${pending}`}
              />
            )}
          </>
        )}
      </div>
      <div className="cmp-chart__value">{total}</div>
    </div>
  );
}

function SectionHeader({ title, csvUrl }: { title: string; csvUrl?: string }) {
  return (
    <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
      <h3 style={{ marginTop: 0 }}>{title}</h3>
      {csvUrl && (
        <a className="btn btn-ghost" href={csvUrl} download>
          Download CSV
        </a>
      )}
    </div>
  );
}

export function MetricsDashboardPage() {
  const [assignmentNo, setAssignmentNo] = useState(1);
  const [groupBy, setGroupBy] = useState<MetricsGroupBy>("dataset");
  const [groupsInput, setGroupsInput] = useState("");

  const groups = useMemo(() => parseGroups(groupsInput), [groupsInput]);
  const groupsKey = groups.join(",");
  const filterGroups = groups.length > 0 ? groups : undefined;

  const xktQuery = useQuery({
    queryKey: ["metrics-dashboard-xkt", assignmentNo, groupBy, groupsKey],
    queryFn: () => api.xktMetricsReport(assignmentNo, groupBy, filterGroups),
  });
  const gradingQuery = useQuery({
    queryKey: ["metrics-dashboard-grading", assignmentNo, groupBy, groupsKey],
    queryFn: () => api.gradingMetricsReport(assignmentNo, groupBy, filterGroups),
  });
  const qualityQuery = useQuery({
    queryKey: ["metrics-dashboard-quality", assignmentNo, groupBy, groupsKey],
    queryFn: () => api.gradingQualityReport(assignmentNo, groupBy, filterGroups),
  });
  const checkQuery = useQuery({
    queryKey: ["metrics-dashboard-check-quality", assignmentNo, groupBy, groupsKey],
    queryFn: () => api.checkQualityReport(assignmentNo, groupBy, filterGroups),
  });
  const httpQuery = useQuery({
    queryKey: ["metrics-dashboard-http"],
    queryFn: api.httpMetrics,
    refetchOnWindowFocus: false,
  });

  const xktRows: XktMetricsReportRow[] = xktQuery.data ?? EMPTY_XKT_ROWS;
  const gradingRows: GradingMetricsReportRow[] = gradingQuery.data ?? EMPTY_GRADING_ROWS;
  const qualityRows: GradingQualityMetricsRow[] = qualityQuery.data ?? EMPTY_QUALITY_ROWS;
  const checkRows: CheckQualityMetricsRow[] = checkQuery.data ?? EMPTY_CHECK_ROWS;

  const isLoading = xktQuery.isLoading || gradingQuery.isLoading || qualityQuery.isLoading || checkQuery.isLoading;
  const anyError = xktQuery.isError || gradingQuery.isError || qualityQuery.isError || checkQuery.isError;

  function refetchAll() {
    xktQuery.refetch();
    gradingQuery.refetch();
    qualityQuery.refetch();
    checkQuery.refetch();
    httpQuery.refetch();
  }

  const totals = useMemo(() => {
    const filesSubmitted = xktRows.reduce((sum, r) => sum + r.ifc_files_submitted, 0);
    const converted = xktRows.reduce((sum, r) => sum + r.models_successfully_converted, 0);
    const failed = xktRows.reduce((sum, r) => sum + r.models_failed, 0);
    const neverAttempted = xktRows.reduce((sum, r) => sum + r.models_never_attempted, 0);
    const totalConversionS = xktRows.reduce((sum, r) => sum + r.total_conversion_time_s, 0);
    const totalGradingS = gradingRows.reduce((sum, r) => sum + r.total_grading_time_s, 0);
    const modelsGraded = gradingRows.reduce((sum, r) => sum + r.models_graded, 0);
    const evaluationsScored = qualityRows.reduce((sum, r) => sum + r.evaluations_scored, 0);

    return {
      filesSubmitted,
      converted,
      failed,
      neverAttempted,
      conversionRate: weightedRate(converted, filesSubmitted),
      meanConversionS: weightedRate(totalConversionS, converted),
      meanGradingS: weightedRate(totalGradingS, modelsGraded),
      evaluationsScored,
    };
  }, [xktRows, gradingRows, qualityRows]);

  const conversionBestWorst = useMemo(
    () => bestWorst(xktRows, (r) => r.median_conversion_time_per_model_s, "lower"),
    [xktRows],
  );
  const gradingBestWorst = useMemo(
    () => bestWorst(gradingRows, (r) => r.median_grading_time_per_model_s, "lower"),
    [gradingRows],
  );

  const maxScore = useMemo(() => {
    if (qualityRows.length === 0) return 0;
    return Math.max(...qualityRows.map((r) => r.max_total_score ?? 0), 1);
  }, [qualityRows]);

  const xktCsvUrl = useMemo(() => {
    const g = parseGroups(groupsInput);
    return api.xktMetricsReportCsvUrl(assignmentNo, groupBy, g.length > 0 ? g : undefined);
  }, [assignmentNo, groupBy, groupsInput]);
  const gradingCsvUrl = useMemo(() => {
    const g = parseGroups(groupsInput);
    return api.gradingMetricsReportCsvUrl(assignmentNo, groupBy, g.length > 0 ? g : undefined);
  }, [assignmentNo, groupBy, groupsInput]);
  const qualityCsvUrl = useMemo(() => {
    const g = parseGroups(groupsInput);
    return api.gradingQualityReportCsvUrl(assignmentNo, groupBy, g.length > 0 ? g : undefined);
  }, [assignmentNo, groupBy, groupsInput]);
  const checkCsvUrl = useMemo(() => {
    const g = parseGroups(groupsInput);
    return api.checkQualityReportCsvUrl(assignmentNo, groupBy, g.length > 0 ? g : undefined);
  }, [assignmentNo, groupBy, groupsInput]);

  const groupByLabel = groupBy === "dataset" ? "Dataset" : groupBy === "semester" ? "Semester" : "Use case";
  const groupByLower = groupByLabel.toLowerCase();

  const httpRoutes = useMemo(() => {
    const rows = httpQuery.data?.routes ?? [];
    return [...rows].sort((a, b) => b.request_count - a.request_count).slice(0, 8);
  }, [httpQuery.data]);

  return (
    <div>
      <div className="page-header" style={{ marginBottom: 16 }}>
        <div>
          <h1 className="page-title">Metrics Dashboard</h1>
          <p className="page-subtitle">
            Conversion, grading, and check performance compared across {groupByLower}s — the same numbers behind
            the CSV exports, read live from the backend's grouped metrics reports.
          </p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <div className="row" style={{ flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
          <div>
            <label className="small">Assignment</label>
            <select className="input" value={assignmentNo} onChange={(e) => setAssignmentNo(Number(e.target.value))}>
              {ASSIGNMENT_OPTIONS.map((n) => (
                <option key={n} value={n}>Assignment {n}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="small">Group by</label>
            <select className="input" value={groupBy} onChange={(e) => setGroupBy(e.target.value as MetricsGroupBy)}>
              <option value="dataset">Dataset</option>
              <option value="semester">Semester</option>
              <option value="use_case">Use case</option>
            </select>
          </div>
          <div style={{ minWidth: 240 }}>
            <label className="small">Groups (optional, comma separated)</label>
            <input
              className="input"
              placeholder="e.g. SS25, SS26"
              value={groupsInput}
              onChange={(e) => setGroupsInput(e.target.value)}
            />
          </div>
          <button className="btn" onClick={refetchAll} disabled={isLoading}>
            {isLoading ? "Loading..." : "Refresh"}
          </button>
        </div>
        {anyError && (
          <div className="small" style={{ marginTop: 8, color: "var(--res-red)" }}>
            Failed to load one or more reports. Try Refresh.
          </div>
        )}
      </div>

      <div className="res-stats-row">
        <StatCard value={totals.filesSubmitted} label="IFC files submitted" />
        <StatCard value={totals.converted} label="Converted" variant={totals.failed === 0 && totals.converted > 0 ? "best" : undefined} />
        <StatCard value={totals.failed} label="Failed" variant={totals.failed > 0 ? "worst" : undefined} />
        <StatCard value={totals.neverAttempted} label="Never attempted" />
        <StatCard value={fmtPercent(totals.conversionRate)} label="Conversion success rate" />
        <StatCard value={fmtSeconds(totals.meanConversionS)} label="Mean conversion time" />
        <StatCard value={fmtSeconds(totals.meanGradingS)} label="Mean grading time" />
        <StatCard value={totals.evaluationsScored} label="Evaluations scored" />
      </div>

      {conversionBestWorst.best && conversionBestWorst.worst && conversionBestWorst.best !== conversionBestWorst.worst && (
        <div className="small" style={{ marginBottom: 12 }}>
          Fastest to convert: <strong>{conversionBestWorst.best.group}</strong> (median{" "}
          {fmtSeconds(conversionBestWorst.best.median_conversion_time_per_model_s)}) · Slowest:{" "}
          <strong>{conversionBestWorst.worst.group}</strong> (median{" "}
          {fmtSeconds(conversionBestWorst.worst.median_conversion_time_per_model_s)})
        </div>
      )}

      {/* ── Conversion performance ─────────────────────────────────────── */}
      <div className="card" style={{ marginBottom: 12 }}>
        <SectionHeader title="Conversion Performance" csvUrl={xktCsvUrl} />

        {xktQuery.isLoading ? (
          <div className="small">Loading...</div>
        ) : xktRows.length === 0 ? (
          <div className="small">No IFC submissions found for the current filters.</div>
        ) : (
          <>
            <div className="row" style={{ flexWrap: "wrap", gap: 24, marginTop: 8 }}>
              <BarChart
                title={`Median conversion time by ${groupByLower}`}
                data={xktRows.map((r) => ({ label: r.group, value: r.median_conversion_time_per_model_s }))}
                formatValue={(v) => fmtSeconds(v)}
              />
              <BarChart
                title={`P95 conversion time by ${groupByLower}`}
                data={xktRows.map((r) => ({ label: r.group, value: r.p95_conversion_time_per_model_s }))}
                formatValue={(v) => fmtSeconds(v)}
              />
              <BarChart
                title={`Largest file by ${groupByLower}`}
                data={xktRows.map((r) => ({ label: r.group, value: r.file_size_range_mb.max }))}
                formatValue={(v) => fmtMb(v)}
              />
            </div>

            <div style={{ marginTop: 20 }}>
              <div className="cmp-chart__title">Conversion status by {groupByLower}</div>
              {xktRows.map((r) => (
                <StatusBreakdownBar
                  key={r.group}
                  label={r.group}
                  success={r.models_successfully_converted}
                  failed={r.models_failed}
                  pending={r.models_never_attempted}
                />
              ))}
              <div className="cmp-suitability-legend">
                <span><span className="cmp-suitability-legend__swatch" style={{ background: "var(--res-green)" }} />Converted</span>
                <span><span className="cmp-suitability-legend__swatch" style={{ background: "var(--res-red)" }} />Failed</span>
                <span><span className="cmp-suitability-legend__swatch" style={{ background: "var(--gray-300)" }} />Never attempted</span>
              </div>
            </div>

            <div style={{ marginTop: 20, overflowX: "auto" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>{groupByLabel}</th>
                    <th>Files</th>
                    <th>Converted</th>
                    <th>Failed</th>
                    <th>Size range</th>
                    <th>Mean</th>
                    <th>Median</th>
                    <th>P95</th>
                    <th>Total time</th>
                    <th>Size reduction</th>
                    <th>Cache hits</th>
                    <th>Warm-up queued</th>
                  </tr>
                </thead>
                <tbody>
                  {xktRows.map((r) => (
                    <tr key={r.group}>
                      <td>{r.group}</td>
                      <td>{r.ifc_files_submitted}</td>
                      <td>{r.models_successfully_converted}</td>
                      <td>{r.models_failed}</td>
                      <td>{fmtSizeRange(r.file_size_range_mb)}</td>
                      <td>{fmtSeconds(r.mean_conversion_time_per_model_s)}</td>
                      <td>{fmtSeconds(r.median_conversion_time_per_model_s)}</td>
                      <td>{fmtSeconds(r.p95_conversion_time_per_model_s)}</td>
                      <td>{fmtTotalSeconds(r.total_conversion_time_s)}</td>
                      <td>{r.size_reduction_percent_mean == null ? "-" : `${r.size_reduction_percent_mean.toFixed(1)}%`}</td>
                      <td>{r.cache_hits_on_repeat_loads}</td>
                      <td>{r.cache_warm_up_entries_queued}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* ── Grading performance ────────────────────────────────────────── */}
      <div className="card" style={{ marginBottom: 12 }}>
        <SectionHeader title="Grading Performance" csvUrl={gradingCsvUrl} />

        {gradingQuery.isLoading ? (
          <div className="small">Loading...</div>
        ) : gradingRows.length === 0 ? (
          <div className="small">No graded submissions found for the current filters.</div>
        ) : (
          <>
            <div className="row" style={{ flexWrap: "wrap", gap: 24, marginTop: 8 }}>
              <BarChart
                title={`Median grading time by ${groupByLower}`}
                data={gradingRows.map((r) => ({ label: r.group, value: r.median_grading_time_per_model_s }))}
                formatValue={(v) => fmtSeconds(v)}
              />
              <BarChart
                title={`P95 grading time by ${groupByLower}`}
                data={gradingRows.map((r) => ({ label: r.group, value: r.p95_grading_time_per_model_s }))}
                formatValue={(v) => fmtSeconds(v)}
              />
            </div>

            {gradingBestWorst.best && gradingBestWorst.worst && gradingBestWorst.best !== gradingBestWorst.worst && (
              <div className="small" style={{ marginTop: 12 }}>
                Fastest to grade: <strong>{gradingBestWorst.best.group}</strong> (median{" "}
                {fmtSeconds(gradingBestWorst.best.median_grading_time_per_model_s)}) · Slowest:{" "}
                <strong>{gradingBestWorst.worst.group}</strong> (median{" "}
                {fmtSeconds(gradingBestWorst.worst.median_grading_time_per_model_s)})
              </div>
            )}

            <div style={{ marginTop: 20, overflowX: "auto" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>{groupByLabel}</th>
                    <th>Files submitted</th>
                    <th>Models graded</th>
                    <th>Mean</th>
                    <th>Median</th>
                    <th>P95</th>
                    <th>Total time</th>
                  </tr>
                </thead>
                <tbody>
                  {gradingRows.map((r) => (
                    <tr key={r.group}>
                      <td>{r.group}</td>
                      <td>{r.ifc_files_submitted}</td>
                      <td>{r.models_graded}</td>
                      <td>{fmtSeconds(r.mean_grading_time_per_model_s)}</td>
                      <td>{fmtSeconds(r.median_grading_time_per_model_s)}</td>
                      <td>{fmtSeconds(r.p95_grading_time_per_model_s)}</td>
                      <td>{fmtTotalSeconds(r.total_grading_time_s)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* ── Grading quality ────────────────────────────────────────────── */}
      <div className="card" style={{ marginBottom: 12 }}>
        <SectionHeader title="Grading Quality" csvUrl={qualityCsvUrl} />

        {qualityQuery.isLoading ? (
          <div className="small">Loading...</div>
        ) : qualityRows.length === 0 ? (
          <div className="small">No scored evaluations found for the current filters.</div>
        ) : (
          <>
            <div className="row" style={{ flexWrap: "wrap", gap: 24, marginTop: 8 }}>
              <BarChart
                title={`Mean total score by ${groupByLower}`}
                data={qualityRows.map((r) => ({
                  label: r.group,
                  value: r.mean_total_score,
                  color: r.mean_total_score == null ? undefined : scoreColor((r.mean_total_score / maxScore) * 100),
                }))}
              />
              <BarChart
                title={`Median total score by ${groupByLower}`}
                data={qualityRows.map((r) => ({
                  label: r.group,
                  value: r.median_total_score,
                  color: r.median_total_score == null ? undefined : scoreColor((r.median_total_score / maxScore) * 100),
                }))}
              />
            </div>

            <div style={{ marginTop: 20 }}>
              <div className="cmp-chart__title">Research suitability by {groupByLower}</div>
              {qualityRows.map((r) => {
                const total = Object.values(r.suitability_counts).reduce((a, b) => a + b, 0);
                return (
                  <div className="cmp-suitability-row" key={r.group}>
                    <div className="cmp-chart__label" title={r.group}>{r.group}</div>
                    <div className="cmp-suitability-track">
                      {total === 0
                        ? null
                        : [...RESEARCH_SUITABILITY_OPTIONS, { value: "(unlabeled)", label: "Not labeled" }].map((opt) => {
                            const count = r.suitability_counts[opt.value] ?? 0;
                            if (count === 0) return null;
                            const cssKey = opt.value === "(unlabeled)" ? "empty" : opt.value;
                            return (
                              <div
                                key={opt.value}
                                className={`cmp-suitability-segment res-research-badge--${cssKey}`}
                                style={{ width: `${(count / total) * 100}%` }}
                                title={`${opt.label}: ${count}`}
                              />
                            );
                          })}
                    </div>
                    <div className="cmp-chart__value">{total}</div>
                  </div>
                );
              })}
              <div className="cmp-suitability-legend">
                {RESEARCH_SUITABILITY_OPTIONS.map((opt) => (
                  <span key={opt.value}>
                    <span className={`cmp-suitability-legend__swatch res-research-badge--${opt.value}`} />
                    {opt.label}
                  </span>
                ))}
              </div>
            </div>

            <div style={{ marginTop: 20, overflowX: "auto" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>{groupByLabel}</th>
                    <th>Evaluations scored</th>
                    <th>Mean</th>
                    <th>Median</th>
                    <th>P95</th>
                    <th>Range</th>
                    {RESEARCH_SUITABILITY_OPTIONS.map((opt) => (
                      <th key={opt.value}>{opt.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {qualityRows.map((r) => (
                    <tr key={r.group}>
                      <td>{r.group}</td>
                      <td>{r.evaluations_scored}</td>
                      <td>{r.mean_total_score ?? "-"}</td>
                      <td>{r.median_total_score ?? "-"}</td>
                      <td>{r.p95_total_score ?? "-"}</td>
                      <td>{r.min_total_score == null || r.max_total_score == null ? "-" : `${r.min_total_score}-${r.max_total_score}`}</td>
                      {RESEARCH_SUITABILITY_OPTIONS.map((opt) => (
                        <td key={opt.value}>{r.suitability_counts[opt.value] ?? 0}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* ── Check quality (IDS / BCF) ──────────────────────────────────── */}
      <div className="card" style={{ marginBottom: 12 }}>
        <SectionHeader title="Automated Check Quality (IDS / BCF)" csvUrl={checkCsvUrl} />
        <div className="small" style={{ marginTop: 4 }}>
          Only reflects submissions that have had an IDS or BCF check run through the API.
        </div>

        {checkQuery.isLoading ? (
          <div className="small">Loading...</div>
        ) : checkRows.every((r) => r.ids_submissions_checked === 0 && r.bcf_submissions_checked === 0) ? (
          <div className="small" style={{ marginTop: 8 }}>No IDS/BCF checks recorded yet for the current filters.</div>
        ) : (
          <>
            <div className="row" style={{ flexWrap: "wrap", gap: 24, marginTop: 8 }}>
              <BarChart
                title={`IDS mean score ratio by ${groupByLower}`}
                data={checkRows.map((r) => ({ label: r.group, value: r.ids_score_ratio_mean }))}
                formatValue={(v) => fmtPercent(v)}
              />
              <BarChart
                title={`BCF mean GUID match ratio by ${groupByLower}`}
                data={checkRows.map((r) => ({ label: r.group, value: r.bcf_match_ratio_mean }))}
                formatValue={(v) => fmtPercent(v)}
              />
            </div>

            <div style={{ marginTop: 20, overflowX: "auto" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>{groupByLabel}</th>
                    <th>IDS checks run</th>
                    <th>IDS submissions</th>
                    <th>IDS mean</th>
                    <th>IDS median</th>
                    <th>IDS p95</th>
                    <th>BCF checks run</th>
                    <th>BCF submissions</th>
                    <th>BCF mean</th>
                    <th>BCF median</th>
                    <th>BCF p95</th>
                  </tr>
                </thead>
                <tbody>
                  {checkRows.map((r) => (
                    <tr key={r.group}>
                      <td>{r.group}</td>
                      <td>{r.ids_checks_run}</td>
                      <td>{r.ids_submissions_checked}</td>
                      <td>{fmtPercent(r.ids_score_ratio_mean)}</td>
                      <td>{fmtPercent(r.ids_score_ratio_median)}</td>
                      <td>{fmtPercent(r.ids_score_ratio_p95)}</td>
                      <td>{r.bcf_checks_run}</td>
                      <td>{r.bcf_submissions_checked}</td>
                      <td>{fmtPercent(r.bcf_match_ratio_mean)}</td>
                      <td>{fmtPercent(r.bcf_match_ratio_median)}</td>
                      <td>{fmtPercent(r.bcf_match_ratio_p95)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* ── System health ──────────────────────────────────────────────── */}
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <h3 style={{ marginTop: 0 }}>System Health</h3>
          <button className="btn btn-ghost" onClick={() => httpQuery.refetch()}>Refresh</button>
        </div>
        <div className="small" style={{ marginTop: 4 }}>
          Live API request counts and latency for this backend process only — resets on restart, and does not
          aggregate across multiple worker processes.
          {httpQuery.data && ` Process uptime: ${Math.round(httpQuery.data.process_uptime_s / 60)} min.`}
        </div>

        {httpQuery.isLoading ? (
          <div className="small" style={{ marginTop: 8 }}>Loading...</div>
        ) : httpRoutes.length === 0 ? (
          <div className="small" style={{ marginTop: 8 }}>No requests recorded yet.</div>
        ) : (
          <div style={{ marginTop: 12, overflowX: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Route</th>
                  <th>Requests</th>
                  <th>Errors</th>
                  <th>Error rate</th>
                  <th>Median latency</th>
                  <th>P95 latency</th>
                </tr>
              </thead>
              <tbody>
                {httpRoutes.map((r) => (
                  <tr key={`${r.method}-${r.route}`}>
                    <td>{r.method} {r.route}</td>
                    <td>{r.request_count}</td>
                    <td>{r.error_count}</td>
                    <td>{fmtPercent(r.error_rate)}</td>
                    <td>{fmtMs(r.latency_ms.median)}</td>
                    <td>{fmtMs(r.latency_ms.p95)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
