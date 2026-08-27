import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type {
  EvaluationSummary,
  GradingMetricDetailGroup,
  GradingMetricsReportRow,
  GradingQualityMetricsRow,
  MetricsGroupBy,
  XktMetricDetailGroup,
  XktMetricsReportRow,
} from "../lib/api";
import { BarChart } from "../components/BarChart";
import { RESEARCH_SUITABILITY_OPTIONS, researchSuitabilityLabel } from "../data/researchSuitability";

type SortKey =
  | "name"
  | "total_score"
  | "model_file_size_mb"
  | "first_conversion_s"
  | "cached_load_s"
  | "grading_time_s";
type SortDir = "asc" | "desc";

function fmtMetric(value?: number | null, digits = 3) {
  if (value === null || value === undefined) return "-";
  return value.toFixed(digits).replace(/\.?0+$/, "");
}

function pct(score: number, max: number) {
  if (max <= 0) return 0;
  return Math.round((score / max) * 100);
}

function scoreColor(p: number) {
  if (p >= 75) return "var(--res-green)";
  if (p >= 50) return "var(--res-yellow)";
  return "var(--res-red)";
}

export function ResearchPage() {
  const [semester, setSemester] = useState("");
  const [datasetFilter, setDatasetFilter] = useState("");
  const [useCaseFilter, setUseCaseFilter] = useState<number | "">("");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("total_score");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [convertMsg, setConvertMsg] = useState("");
  const [converting, setConverting] = useState(false);
  const [metricsGroupBy, setMetricsGroupBy] = useState<MetricsGroupBy>("dataset");
  const [metricsGroups, setMetricsGroups] = useState("");
  const [metricsRows, setMetricsRows] = useState<XktMetricsReportRow[]>([]);
  const [metricsDetailGroups, setMetricsDetailGroups] = useState<XktMetricDetailGroup[]>([]);
  const [gradingMetricsRows, setGradingMetricsRows] = useState<GradingMetricsReportRow[]>([]);
  const [gradingMetricsDetailGroups, setGradingMetricsDetailGroups] = useState<GradingMetricDetailGroup[]>([]);
  const [gradingQualityRows, setGradingQualityRows] = useState<GradingQualityMetricsRow[]>([]);
  const [metricsMsg, setMetricsMsg] = useState("");
  const [metricsLoading, setMetricsLoading] = useState(false);

  const { data: semesters = [] } = useQuery({
    queryKey: ["semesters"],
    queryFn: api.semesters,
  });

  const { data: useCases = [] } = useQuery({
    queryKey: ["use-cases", "research"],
    queryFn: () => api.listUseCases("research"),
  });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["research-evaluations", semester, useCaseFilter],
    queryFn: () => api.listEvaluations(1, semester || undefined, useCaseFilter || undefined),
  });

  const { data: comparisonXkt = [] } = useQuery({
    queryKey: ["research-comparison-xkt"],
    queryFn: () => api.xktMetricsReport(1, "use_case"),
  });

  const { data: comparisonGrading = [] } = useQuery({
    queryKey: ["research-comparison-grading"],
    queryFn: () => api.gradingMetricsReport(1, "use_case"),
  });

  const { data: comparisonQuality = [] } = useQuery({
    queryKey: ["research-comparison-quality"],
    queryFn: () => api.gradingQualityReport(1, "use_case"),
  });

  const datasetOptions = useMemo(() => {
    const set = new Set<string>();
    for (const ev of data ?? []) {
      const code = ev.submission?.dataset_code?.trim();
      if (code) set.add(code);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [data]);

  type ComparisonRow = {
    useCase: string;
    ifcFilesSubmitted: number;
    meanConversionTimeS: number | null;
    meanGradingTimeS: number | null;
    cacheHitRatio: number | null;
    meanTotalScore: number | null;
    evaluationsScored: number;
    suitabilityCounts: Record<string, number>;
  };

  const comparisonRows = useMemo<ComparisonRow[]>(() => {
    const useCaseNames = new Set<string>([
      ...comparisonXkt.map((r) => r.group),
      ...comparisonGrading.map((r) => r.group),
      ...comparisonQuality.map((r) => r.group),
    ]);
    return [...useCaseNames]
      .filter((name) => name !== "(none)")
      .sort((a, b) => a.localeCompare(b))
      .map((name) => {
        const xkt = comparisonXkt.find((r) => r.group === name);
        const grading = comparisonGrading.find((r) => r.group === name);
        const quality = comparisonQuality.find((r) => r.group === name);
        return {
          useCase: name,
          ifcFilesSubmitted: xkt?.ifc_files_submitted ?? 0,
          meanConversionTimeS: xkt?.mean_conversion_time_per_model_s ?? null,
          meanGradingTimeS: grading?.mean_grading_time_per_model_s ?? null,
          cacheHitRatio:
            xkt && xkt.ifc_files_submitted > 0
              ? xkt.cache_hits_on_repeat_loads / xkt.ifc_files_submitted
              : null,
          meanTotalScore: quality?.mean_total_score ?? null,
          evaluationsScored: quality?.evaluations_scored ?? 0,
          suitabilityCounts: quality?.suitability_counts ?? {},
        };
      });
  }, [comparisonXkt, comparisonGrading, comparisonQuality]);

  const rows = useMemo(() => {
    let filtered: EvaluationSummary[] = (data ?? []).filter((ev) => !!ev.submission?.dataset_code);

    if (datasetFilter) {
      filtered = filtered.filter((ev) => ev.submission?.dataset_code === datasetFilter);
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      filtered = filtered.filter((ev) => {
        const name = ev.student.full_name.toLowerCase();
        const mat = (ev.student.matriculation_id ?? "").toLowerCase();
        const code = (ev.submission?.dataset_code ?? "").toLowerCase();
        return name.includes(q) || mat.includes(q) || code.includes(q);
      });
    }

    filtered.sort((a, b) => {
      let av: number | string;
      let bv: number | string;
      if (sortKey === "name") {
        av = a.student.full_name;
        bv = b.student.full_name;
      } else if (sortKey === "total_score") {
        av = a.total_score;
        bv = b.total_score;
      } else if (sortKey === "model_file_size_mb") {
        av = a.submission?.model_file_size_mb ?? -1;
        bv = b.submission?.model_file_size_mb ?? -1;
      } else if (sortKey === "first_conversion_s") {
        av = a.submission?.first_conversion_s ?? -1;
        bv = b.submission?.first_conversion_s ?? -1;
      } else if (sortKey === "cached_load_s") {
        av = a.submission?.cached_load_s ?? -1;
        bv = b.submission?.cached_load_s ?? -1;
      } else {
        av = a.submission?.grading_time_s ?? -1;
        bv = b.submission?.grading_time_s ?? -1;
      }

      if (typeof av === "string" || typeof bv === "string") {
        const cmp = String(av).localeCompare(String(bv));
        return sortDir === "desc" ? -cmp : cmp;
      }
      return sortDir === "desc" ? Number(bv) - Number(av) : Number(av) - Number(bv);
    });

    return filtered;
  }, [data, datasetFilter, search, sortKey, sortDir]);

  const maxTotal = useMemo(() => {
    if (!rows.length) return 0;
    return Math.max(...rows.map((r) => r.total_score), 1);
  }, [rows]);

  function toggleSort(next: SortKey) {
    if (sortKey === next) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
      return;
    }
    setSortKey(next);
    setSortDir("desc");
  }

  function parseMetricGroups(value: string): string[] {
    return value
      .split(",")
      .map((v) => v.trim())
      .filter((v) => v.length > 0);
  }

  function fmtSizeRange(range: { min: number | null; max: number | null }) {
    if (range.min == null || range.max == null) return "-";
    return `${range.min.toFixed(1)}-${range.max.toFixed(1)} MB`;
  }

  function fmtSeconds(total: number) {
    if (!Number.isFinite(total) || total <= 0) return "0 s";
    const mins = Math.floor(total / 60);
    const secs = Math.round(total - mins * 60);
    return mins > 0 ? `${mins} min ${secs} s` : `${secs} s`;
  }

  async function runMetrics() {
    setMetricsLoading(true);
    setMetricsMsg("Running metrics report...");
    try {
      const groups = parseMetricGroups(metricsGroups);
      const filterGroups = groups.length > 0 ? groups : undefined;
      const [report, details, gradingReport, gradingDetails, qualityReport] = await Promise.all([
        api.xktMetricsReport(1, metricsGroupBy, filterGroups),
        api.xktMetricsReportDetails(1, metricsGroupBy, filterGroups),
        api.gradingMetricsReport(1, metricsGroupBy, filterGroups),
        api.gradingMetricsReportDetails(1, metricsGroupBy, filterGroups),
        api.gradingQualityReport(1, metricsGroupBy, filterGroups),
      ]);
      setMetricsRows(report);
      setMetricsDetailGroups(details);
      setGradingMetricsRows(gradingReport);
      setGradingMetricsDetailGroups(gradingDetails);
      setGradingQualityRows(qualityReport);
      setMetricsMsg(
        report.length === 0
          ? "No rows found for current metrics filters."
          : `Loaded ${report.length} metrics column(s).`,
      );
    } catch (e: any) {
      setMetricsMsg(e?.message ?? String(e));
    } finally {
      setMetricsLoading(false);
    }
  }

  const metricsDownloadUrl = useMemo(() => {
    const groups = parseMetricGroups(metricsGroups);
    return api.xktMetricsReportCsvUrl(1, metricsGroupBy, groups.length > 0 ? groups : undefined);
  }, [metricsGroupBy, metricsGroups]);

  const metricsDetailsDownloadUrl = useMemo(() => {
    const groups = parseMetricGroups(metricsGroups);
    return api.xktMetricsReportDetailsCsvUrl(1, metricsGroupBy, groups.length > 0 ? groups : undefined);
  }, [metricsGroupBy, metricsGroups]);

  const gradingMetricsDownloadUrl = useMemo(() => {
    const groups = parseMetricGroups(metricsGroups);
    return api.gradingMetricsReportCsvUrl(1, metricsGroupBy, groups.length > 0 ? groups : undefined);
  }, [metricsGroupBy, metricsGroups]);

  const gradingMetricsDetailsDownloadUrl = useMemo(() => {
    const groups = parseMetricGroups(metricsGroups);
    return api.gradingMetricsReportDetailsCsvUrl(1, metricsGroupBy, groups.length > 0 ? groups : undefined);
  }, [metricsGroupBy, metricsGroups]);

  const gradingQualityDownloadUrl = useMemo(() => {
    const groups = parseMetricGroups(metricsGroups);
    return api.gradingQualityReportCsvUrl(1, metricsGroupBy, groups.length > 0 ? groups : undefined);
  }, [metricsGroupBy, metricsGroups]);

  async function runConvert() {
    setConverting(true);
    setConvertMsg("Queueing XKT conversion...");
    try {
      const res = await api.convertResearchXkt(useCaseFilter || undefined, datasetFilter || undefined, 1);
      setConvertMsg(
        res.message ??
          (res.enqueued === 0
            ? "Nothing to convert."
            : `${res.enqueued} research IFC file(s) queued.`),
      );
      refetch();
    } catch (e: any) {
      setConvertMsg(e?.message ?? String(e));
    } finally {
      setConverting(false);
    }
  }

  return (
    <div>
      <div className="page-header" style={{ marginBottom: 16 }}>
        <div>
          <h1 className="page-title">Research Datasets</h1>
          <p className="page-subtitle">Research-only Assignment 1 results and model performance.</p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <div className="row" style={{ flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
          <div>
            <label className="small">Semester</label>
            <select className="input" value={semester} onChange={(e) => setSemester(e.target.value)}>
              <option value="">All semesters</option>
              {semesters.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="small">Dataset code</label>
            <select className="input" value={datasetFilter} onChange={(e) => setDatasetFilter(e.target.value)}>
              <option value="">All datasets</option>
              {datasetOptions.map((code) => (
                <option key={code} value={code}>{code}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="small">Use case</label>
            <select
              className="input"
              value={useCaseFilter}
              onChange={(e) => setUseCaseFilter(e.target.value ? Number(e.target.value) : "")}
            >
              <option value="">All use cases</option>
              {useCases.map((uc) => (
                <option key={uc.id} value={uc.id}>{uc.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="small">Search</label>
            <input
              className="input"
              placeholder="Name / ID / dataset"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button className="btn" disabled={converting} onClick={runConvert}>
            {converting ? "Queueing..." : datasetFilter ? `Convert ${datasetFilter} to XKT` : "Convert All Research to XKT"}
          </button>
          <button className="btn btn--ghost" onClick={() => refetch()}>Refresh</button>
        </div>
        {convertMsg && <div className="small" style={{ marginTop: 8 }}>{convertMsg}</div>}
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <h3 style={{ marginTop: 0 }}>Overall Comparison by Use Case</h3>
        {comparisonRows.length === 0 ? (
          <div className="small">No research use cases with data yet.</div>
        ) : (
          <>
            <div style={{ overflowX: "auto" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Use case</th>
                    <th>IFC files</th>
                    <th>Mean convert s</th>
                    <th>Mean grade s</th>
                    <th>Cache hit ratio</th>
                    <th>Mean score</th>
                    <th>Evaluations scored</th>
                    <th>Suitability</th>
                  </tr>
                </thead>
                <tbody>
                  {comparisonRows.map((r) => (
                    <tr key={r.useCase}>
                      <td>{r.useCase}</td>
                      <td>{r.ifcFilesSubmitted}</td>
                      <td>{r.meanConversionTimeS == null ? "-" : `${Math.round(r.meanConversionTimeS)} s`}</td>
                      <td>{r.meanGradingTimeS == null ? "-" : `${Math.round(r.meanGradingTimeS)} s`}</td>
                      <td>{r.cacheHitRatio == null ? "-" : `${Math.round(r.cacheHitRatio * 100)}%`}</td>
                      <td>
                        {r.meanTotalScore == null ? (
                          "-"
                        ) : (
                          <span style={{ color: scoreColor(pct(r.meanTotalScore, maxTotal)), fontWeight: 700 }}>
                            {r.meanTotalScore}
                          </span>
                        )}
                      </td>
                      <td>{r.evaluationsScored}</td>
                      <td>
                        {Object.entries(r.suitabilityCounts).length === 0
                          ? "-"
                          : Object.entries(r.suitabilityCounts)
                              .map(([key, count]) => `${researchSuitabilityLabel(key === "(unlabeled)" ? null : key)}: ${count}`)
                              .join(", ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="row" style={{ flexWrap: "wrap", gap: 24, marginTop: 20 }}>
              <BarChart
                title="Avg Total Score by Use Case"
                data={comparisonRows.map((r) => ({
                  label: r.useCase,
                  value: r.meanTotalScore,
                  color: r.meanTotalScore == null ? undefined : scoreColor(pct(r.meanTotalScore, maxTotal)),
                }))}
              />
              <BarChart
                title="Avg Conversion Time by Use Case"
                data={comparisonRows.map((r) => ({ label: r.useCase, value: r.meanConversionTimeS }))}
                formatValue={(v) => `${Math.round(v)} s`}
              />
              <BarChart
                title="Avg Grading Time by Use Case"
                data={comparisonRows.map((r) => ({ label: r.useCase, value: r.meanGradingTimeS }))}
                formatValue={(v) => `${Math.round(v)} s`}
              />
            </div>

            <div style={{ marginTop: 20 }}>
              <div className="cmp-chart__title">Research Suitability Breakdown by Use Case</div>
              {comparisonRows.map((r) => {
                const total = Object.values(r.suitabilityCounts).reduce((a, b) => a + b, 0);
                return (
                  <div className="cmp-suitability-row" key={r.useCase}>
                    <div className="cmp-chart__label" title={r.useCase}>{r.useCase}</div>
                    <div className="cmp-suitability-track">
                      {total === 0
                        ? null
                        : [...RESEARCH_SUITABILITY_OPTIONS, { value: "(unlabeled)", label: "Not labeled" }].map(
                            (opt) => {
                              const count = r.suitabilityCounts[opt.value] ?? 0;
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
                            },
                          )}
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
          </>
        )}
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <h3 style={{ marginTop: 0 }}>Conversion Metrics</h3>
        <div className="row" style={{ flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
          <div>
            <label className="small">Group by</label>
            <select
              className="input"
              value={metricsGroupBy}
              onChange={(e) => setMetricsGroupBy(e.target.value as MetricsGroupBy)}
            >
              <option value="dataset">Dataset</option>
              <option value="semester">Semester</option>
              <option value="use_case">Use Case</option>
            </select>
          </div>
          <div style={{ minWidth: 260 }}>
            <label className="small">Groups (optional, comma separated)</label>
            <input
              className="input"
              placeholder="e.g. SS25, SS26"
              value={metricsGroups}
              onChange={(e) => setMetricsGroups(e.target.value)}
            />
          </div>
          <button className="btn" disabled={metricsLoading} onClick={runMetrics}>
            {metricsLoading ? "Running..." : "Run Metrics"}
          </button>
          <a className="btn btn--ghost" href={metricsDownloadUrl} download>
            Download CSV
          </a>
          <a className="btn btn--ghost" href={metricsDetailsDownloadUrl} download>
            Download Details CSV
          </a>
        </div>
        {metricsMsg && <div className="small" style={{ marginTop: 8 }}>{metricsMsg}</div>}

        {metricsRows.length > 0 && (
          <div style={{ marginTop: 12, overflowX: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Metric</th>
                  {metricsRows.map((r) => (
                    <th key={r.group}>{r.group}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>IFC files submitted</td>
                  {metricsRows.map((r) => (
                    <td key={`ifc-${r.group}`}>{r.ifc_files_submitted}</td>
                  ))}
                </tr>
                <tr>
                  <td>Models successfully converted</td>
                  {metricsRows.map((r) => (
                    <td key={`ok-${r.group}`}>{r.models_successfully_converted}</td>
                  ))}
                </tr>
                <tr>
                  <td>File size range</td>
                  {metricsRows.map((r) => (
                    <td key={`size-${r.group}`}>{fmtSizeRange(r.file_size_range_mb)}</td>
                  ))}
                </tr>
                <tr>
                  <td>Total conversion time</td>
                  {metricsRows.map((r) => (
                    <td key={`total-${r.group}`}>{fmtSeconds(r.total_conversion_time_s)}</td>
                  ))}
                </tr>
                <tr>
                  <td>Mean conversion time per model</td>
                  {metricsRows.map((r) => (
                    <td key={`mean-${r.group}`}>
                      {r.mean_conversion_time_per_model_s == null
                        ? "-"
                        : `${Math.round(r.mean_conversion_time_per_model_s)} s`}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td>Cache hits on repeat loads</td>
                  {metricsRows.map((r) => (
                    <td key={`hit-${r.group}`}>{r.cache_hits_on_repeat_loads}</td>
                  ))}
                </tr>
                <tr>
                  <td>Cache warm-up entries queued</td>
                  {metricsRows.map((r) => (
                    <td key={`queue-${r.group}`}>{r.cache_warm_up_entries_queued}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {metricsDetailGroups.length > 0 && (
          <div style={{ marginTop: 16 }}>
            {metricsDetailGroups.map((group) => (
              <div key={group.group} style={{ marginTop: 16 }}>
                <h4 style={{ marginBottom: 8 }}>{group.group}</h4>
                <div style={{ overflowX: "auto" }}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Student</th>
                        <th>Model file</th>
                        <th>IFC size</th>
                        <th>XKT size</th>
                        <th>Conversion time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.rows.map((row) => (
                        <tr key={`${group.group}-${row.submission_id}`}>
                          <td>
                            <div>{row.student_name}</div>
                            {row.matriculation_id && <div className="small">{row.matriculation_id}</div>}
                          </td>
                          <td>{row.model_file}</td>
                          <td>{row.ifc_size_mb == null ? "-" : `${row.ifc_size_mb.toFixed(2)} MB`}</td>
                          <td>{row.xkt_size_mb == null ? "-" : `${row.xkt_size_mb.toFixed(2)} MB`}</td>
                          <td>{row.conversion_time_s == null ? "-" : `${row.conversion_time_s.toFixed(2)} s`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <h3 style={{ marginTop: 0 }}>Grading Metrics</h3>
        <div className="row" style={{ flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
          <a className="btn btn--ghost" href={gradingMetricsDownloadUrl} download>
            Download CSV
          </a>
          <a className="btn btn--ghost" href={gradingMetricsDetailsDownloadUrl} download>
            Download Details CSV
          </a>
        </div>
        <div className="small" style={{ marginTop: 8 }}>
          Uses the same group-by / filters as Conversion Metrics above — click "Run Metrics" there to refresh both.
        </div>

        {gradingMetricsRows.length > 0 && (
          <div style={{ marginTop: 12, overflowX: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Metric</th>
                  {gradingMetricsRows.map((r) => (
                    <th key={r.group}>{r.group}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>IFC files submitted</td>
                  {gradingMetricsRows.map((r) => (
                    <td key={`ifc-${r.group}`}>{r.ifc_files_submitted}</td>
                  ))}
                </tr>
                <tr>
                  <td>Models graded</td>
                  {gradingMetricsRows.map((r) => (
                    <td key={`ok-${r.group}`}>{r.models_graded}</td>
                  ))}
                </tr>
                <tr>
                  <td>Total grading time</td>
                  {gradingMetricsRows.map((r) => (
                    <td key={`total-${r.group}`}>{fmtSeconds(r.total_grading_time_s)}</td>
                  ))}
                </tr>
                <tr>
                  <td>Mean grading time per model</td>
                  {gradingMetricsRows.map((r) => (
                    <td key={`mean-${r.group}`}>
                      {r.mean_grading_time_per_model_s == null
                        ? "-"
                        : `${Math.round(r.mean_grading_time_per_model_s)} s`}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {gradingMetricsDetailGroups.length > 0 && (
          <div style={{ marginTop: 16 }}>
            {gradingMetricsDetailGroups.map((group) => (
              <div key={group.group} style={{ marginTop: 16 }}>
                <h4 style={{ marginBottom: 8 }}>{group.group}</h4>
                <div style={{ overflowX: "auto" }}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Student</th>
                        <th>Model file</th>
                        <th>Grading time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.rows.map((row) => (
                        <tr key={`${group.group}-${row.submission_id}`}>
                          <td>
                            <div>{row.student_name}</div>
                            {row.matriculation_id && <div className="small">{row.matriculation_id}</div>}
                          </td>
                          <td>{row.model_file}</td>
                          <td>{row.grading_time_s == null ? "-" : `${row.grading_time_s.toFixed(2)} s`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <h3 style={{ marginTop: 0 }}>Grading Quality Metrics</h3>
        <div className="row" style={{ flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
          <a className="btn btn--ghost" href={gradingQualityDownloadUrl} download>
            Download CSV
          </a>
        </div>
        <div className="small" style={{ marginTop: 8 }}>
          Uses the same group-by / filters as Conversion Metrics above — click "Run Metrics" there to refresh all three.
        </div>

        {gradingQualityRows.length > 0 && (
          <div style={{ marginTop: 12, overflowX: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Metric</th>
                  {gradingQualityRows.map((r) => (
                    <th key={r.group}>{r.group}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Evaluations scored</td>
                  {gradingQualityRows.map((r) => (
                    <td key={`n-${r.group}`}>{r.evaluations_scored}</td>
                  ))}
                </tr>
                <tr>
                  <td>Mean total score</td>
                  {gradingQualityRows.map((r) => (
                    <td key={`mean-${r.group}`}>{r.mean_total_score ?? "-"}</td>
                  ))}
                </tr>
                <tr>
                  <td>Score range</td>
                  {gradingQualityRows.map((r) => (
                    <td key={`range-${r.group}`}>
                      {r.min_total_score == null || r.max_total_score == null
                        ? "-"
                        : `${r.min_total_score} - ${r.max_total_score}`}
                    </td>
                  ))}
                </tr>
                {RESEARCH_SUITABILITY_OPTIONS.map((opt) => (
                  <tr key={opt.value}>
                    <td>{opt.label}</td>
                    {gradingQualityRows.map((r) => (
                      <td key={`${opt.value}-${r.group}`}>{r.suitability_counts[opt.value] ?? 0}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        {isLoading && <div style={{ padding: 24 }} className="small">Loading...</div>}
        {isError && <div style={{ padding: 24, color: "var(--red, red)" }}>Error: {(error as Error).message}</div>}
        {!isLoading && !isError && rows.length === 0 && (
          <div style={{ padding: 24 }} className="small">No research rows found.</div>
        )}

        {rows.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th style={{ cursor: "pointer" }} onClick={() => toggleSort("name")}>Student</th>
                <th>Dataset</th>
                <th>Use case</th>
                <th style={{ cursor: "pointer" }} onClick={() => toggleSort("model_file_size_mb")}>Size MB</th>
                <th style={{ cursor: "pointer" }} onClick={() => toggleSort("first_conversion_s")}>Convert s</th>
                <th style={{ cursor: "pointer" }} onClick={() => toggleSort("cached_load_s")}>Cached s</th>
                <th style={{ cursor: "pointer" }} onClick={() => toggleSort("grading_time_s")}>Grade s</th>
                <th style={{ cursor: "pointer" }} onClick={() => toggleSort("total_score")}>Score</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((ev) => {
                const totalP = pct(ev.total_score, maxTotal);
                const viewerUrl = ev.submission?.id
                  ? `/viewer?studentId=${ev.student_id}&submissionId=${ev.submission.id}`
                  : null;
                const evalUrl = `/evaluate?studentId=${ev.student_id}&assignmentNo=1`;

                return (
                  <tr key={ev.id}>
                    <td>
                      <div>{ev.student.full_name}</div>
                      {ev.student.matriculation_id && <div className="small">{ev.student.matriculation_id}</div>}
                    </td>
                    <td>{ev.submission?.dataset_code ?? "-"}</td>
                    <td>{ev.student.use_case_name ?? "-"}</td>
                    <td>{fmtMetric(ev.submission?.model_file_size_mb, 2)}</td>
                    <td>{fmtMetric(ev.submission?.first_conversion_s)}</td>
                    <td>{fmtMetric(ev.submission?.cached_load_s)}</td>
                    <td>{fmtMetric(ev.submission?.grading_time_s)}</td>
                    <td>
                      <span style={{ color: scoreColor(totalP), fontWeight: 700 }}>{ev.total_score}</span>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 8 }}>
                        {viewerUrl ? (
                          <Link className="btn btn--ghost" to={viewerUrl}>3D</Link>
                        ) : (
                          <span className="small">No IFC</span>
                        )}
                        <Link className="btn btn--ghost" to={evalUrl}>Evaluate</Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
