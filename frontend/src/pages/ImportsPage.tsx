import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { RegradeUseCaseResult } from "../lib/api";
import { api } from "../lib/api";
import { useUseCase } from "../state/UseCaseContext";

function metricRows(result: RegradeUseCaseResult): { metric: string; value: string }[] {
  return [
    { metric: "Students in use case", value: String(result.students_total) },
    { metric: "Evaluations updated", value: String(result.evaluations_updated) },
    { metric: "Auto-grade issues", value: String(result.failures.length) },
  ];
}

function formatBulkAutoGradeMessage(result: RegradeUseCaseResult): string {
  const rows = metricRows(result)
    .map((row) => `${row.metric}: ${row.value}`)
    .join("\n");
  return `${result.message}\n\n${rows}`;
}

export function ImportsPage() {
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

  const allowedAssignments =
    activeUseCase?.kind === "teaching" && activeUseCase.assignment_numbers.length > 0
      ? activeUseCase.assignment_numbers
      : [1, 2, 3];

  const [aNo, setANo] = useState(allowedAssignments[0] ?? 1);

  // The active use case can load after mount, or change — keep aNo within its allowed set.
  useEffect(() => {
    if (allowedAssignments.length > 0 && !allowedAssignments.includes(aNo)) {
      setANo(allowedAssignments[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUseCase?.id, activeUseCase?.assignment_numbers?.join(",")]);

  const [datasetCode, setDatasetCode] = useState("");
  const [moodleFile, setMoodleFile] = useState<File | null>(null);
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [researchZipFile, setResearchZipFile] = useState<File | null>(null);
  const [idFile, setIdFile] = useState<File | null>(null);
  const [msg, setMsg] = useState<string>("");
  const [bulkAutoGrade, setBulkAutoGrade] = useState<RegradeUseCaseResult | null>(null);
  const [autoGradeRunning, setAutoGradeRunning] = useState(false);

  // Assignment 2 IFC generator
  const [gradesheetFile, setGradesheetFile] = useState<File | null>(null);
  const [iniIfcFile, setIniIfcFile] = useState<File | null>(null);
  const [errorGuidsFile, setErrorGuidsFile] = useState<File | null>(null);
  const [generationDone, setGenerationDone] = useState(false);

  const queryClient = useQueryClient();

  function invalidateUseCase() {
    if (activeUseCase) {
      queryClient.invalidateQueries({ queryKey: ["use-case", activeUseCase.id] });
      queryClient.invalidateQueries({ queryKey: ["use-cases"] });
    }
  }

  async function run(fn: () => Promise<any>) {
    setMsg("Working…");
    try {
      const res = await fn();
      setMsg(JSON.stringify(res, null, 2));
      invalidateUseCase();
    } catch (e: any) {
      setMsg(e?.message ?? String(e));
    }
  }

  async function runGenerate() {
    setGenerationDone(false);
    setMsg("Generating IFC variants… this may take a few minutes.");
    try {
      const res = await api.generateAssign2Ifcs(
        gradesheetFile!,
        iniIfcFile!,
        errorGuidsFile!,
        cleanDatasetCode(datasetCode),
      );
      setMsg(JSON.stringify(res, null, 2));
      if (res.status === "ok") setGenerationDone(true);
    } catch (e: any) {
      setMsg(e?.message ?? String(e));
    }
  }

  function cleanDatasetCode(value: string): string | undefined {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  async function handleDeleteRun(id: number) {
    if (!confirm("Delete this import run and all students created by it?")) return;
    try {
      await api.deleteImportRun(id);
      invalidateUseCase();
      queryClient.invalidateQueries({ queryKey: ["students"] });
      setMsg(`Import run ${id} deleted.`);
    } catch (e: any) {
      setMsg(e?.message ?? String(e));
    }
  }

  async function runBulkIfcAutoGrade() {
    setBulkAutoGrade(null);
    setAutoGradeRunning(true);
    setMsg("Running auto-grade with the use case's selected rulesets...");
    try {
      const res = await api.regradeUseCase(activeUseCase!.id, aNo as 1 | 2 | 3);
      setBulkAutoGrade(res);
      setMsg(formatBulkAutoGradeMessage(res));
      queryClient.invalidateQueries({ queryKey: ["evaluation"] });
      queryClient.invalidateQueries({ queryKey: ["evaluations-list"] });
    } catch (e: any) {
      setMsg(e?.message ?? String(e));
    } finally {
      setAutoGradeRunning(false);
    }
  }

  if (useCaseLoading) {
    return <div className="card">Loading…</div>;
  }

  if (!activeUseCase) {
    return (
      <div>
        <h1>Imports</h1>
        <div className="card" style={{ textAlign: "center", padding: 40 }}>
          <p>No use case selected.</p>
          <p className="small" style={{ color: "var(--gray-400)", marginBottom: 16 }}>
            Start or resume a Teaching or Research use case from the Dashboard, then continue to
            Upload Data from there.
          </p>
          <Link to="/" className="btn">Go to Dashboard</Link>
        </div>
      </div>
    );
  }

  const kind = activeUseCase.kind;
  const semester = activeUseCase.semester ?? undefined;

  return (
    <div>
      <h1>Imports</h1>

      <div className="card">
        <div className="row" style={{ alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <span className={`pipeline-kind-badge pipeline-kind-badge--${kind}`}>
            {kind === "teaching" ? "Teaching" : "Research"}
          </span>
          <span style={{ fontWeight: 700 }}>{activeUseCase.name}</span>
          <span className="small" style={{ color: "var(--gray-400)" }}>
            {semester ?? "No semester set"}
          </span>
        </div>

        <div className="row" style={{ alignItems: "center", flexWrap: "wrap", gap: 12, marginTop: 14 }}>
          {kind === "teaching" && (
            <div className="res-assignment-tabs">
              {allowedAssignments.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`res-tab${aNo === n ? " res-tab--active" : ""}`}
                  onClick={() => setANo(n)}
                >
                  Assignment {n}
                </button>
              ))}
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <label className="small">Dataset code</label>
            <input
              className="input"
              placeholder="e.g. DS26A"
              value={datasetCode}
              onChange={(e) => setDatasetCode(e.target.value)}
              style={{ minWidth: 140 }}
            />
          </div>
        </div>
      </div>

      {kind === "teaching" && (
      <div className="card">
        <h3>Moodle CSV</h3>
        <p className="small">
          The Moodle grading-sheet export for this assignment (.csv). Needs a full name column
          plus an email or matriculation-ID column — used to create or match each student and
          open their submission slot for Assignment {aNo}.
        </p>
        <div className="row">
          <input
            className="input"
            type="file"
            accept=".csv"
            onChange={(e) => setMoodleFile(e.target.files?.[0] ?? null)}
          />
          <button
            className="btn"
            disabled={!moodleFile}
            onClick={() =>
              run(() =>
                api.importMoodleCsv(
                  aNo,
                  moodleFile!,
                  semester,
                  cleanDatasetCode(datasetCode),
                  activeUseCase.id,
                ),
              )
            }
          >
            Upload
          </button>
        </div>
      </div>
      )}

      {kind === "teaching" && (
      <div className="card">
        <h3>Submissions ZIP</h3>
        <p className="small">
          Moodle's bulk "Download all submissions" export (.zip), one folder per student
          (e.g. <code>Name_ParticipantID_assignsubmission_file_</code>). Each folder must contain{" "}
          {aNo === 1 && "an .ifc file."}
          {aNo === 2 && "a .bcf or .bcfzip file."}
          {aNo === 3 && "Interior.jpg, Exterior.jpg and Overview.jpg renderings."}
        </p>
        <div className="row">
          <input
            className="input"
            type="file"
            accept=".zip"
            onChange={(e) => setZipFile(e.target.files?.[0] ?? null)}
          />
          <button
            className="btn"
            disabled={!zipFile}
            onClick={() =>
              run(() =>
                api.importSubmissionsZip(
                  aNo,
                  zipFile!,
                  semester,
                  cleanDatasetCode(datasetCode),
                  activeUseCase.id,
                ),
              )
            }
          >
            Upload
          </button>
        </div>
      </div>
      )}

      {kind === "research" && (
        <div className="card">
          <h3>Research IFC ZIP</h3>
          <p className="small">
            One ZIP (.zip) containing .ifc files — flat or in subfolders, no Moodle export or
            per-student naming required. Each IFC file found becomes its own auto-created
            student and submission for this dataset.
          </p>
          <div className="row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
            <label className="small">ZIP with IFC files</label>
            <input
              className="input"
              type="file"
              accept=".zip"
              onChange={(e) => setResearchZipFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <button
              className="btn"
              disabled={!researchZipFile || !cleanDatasetCode(datasetCode)}
              onClick={() =>
                run(() =>
                  api.importResearchIfcZip(
                    researchZipFile!,
                    cleanDatasetCode(datasetCode)!,
                    semester,
                    activeUseCase.id,
                  ),
                )
              }
            >
              Upload Research ZIP
            </button>
            <button
              className="btn"
              disabled={!cleanDatasetCode(datasetCode)}
              onClick={() =>
                run(() =>
                  api.convertResearchXkt(activeUseCase.id, cleanDatasetCode(datasetCode), 1).then((r) => ({
                    enqueued: r.enqueued,
                    status: r.status,
                    message:
                      r.message ??
                      (r.enqueued === 0
                        ? "Nothing to convert."
                        : `${r.enqueued} file(s) queued for research dataset.`),
                  })),
                )
              }
            >
              Convert Dataset to XKT
            </button>
          </div>
        </div>
      )}
      {kind === "teaching" && aNo === 2 && (
        <div className="card">
          <h3>Generate Assignment 2 IFC Variants</h3>
          <p className="small">
            Generates a unique IFC file per student with personalised GUIDs and
            automatically imports the evaluation mapping into the database.
          </p>
          <div className="row" style={{ flexDirection: "column", gap: 8 }}>
            <label className="small">Moodle grading-sheet CSV (Assignment 2)</label>
            <input
              className="input"
              type="file"
              accept=".csv"
              onChange={(e) => setGradesheetFile(e.target.files?.[0] ?? null)}
            />
            <label className="small">Base IFC file (ini.ifc)</label>
            <input
              className="input"
              type="file"
              accept=".ifc"
              onChange={(e) => setIniIfcFile(e.target.files?.[0] ?? null)}
            />
            <label className="small">
              Error GUIDs CSV{" "}
              <span style={{ fontWeight: "normal" }}>
                (one row: check-name columns → base IFC GUID values)
              </span>
            </label>
            <input
              className="input"
              type="file"
              accept=".csv"
              onChange={(e) => setErrorGuidsFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <button
              className="btn"
              disabled={!gradesheetFile || !iniIfcFile || !errorGuidsFile}
              onClick={runGenerate}
            >
              Generate IFC Variants
            </button>
            {generationDone && (
              <a
                className="btn"
                href={api.downloadAssign2IfcsZipUrl()}
                download="assignment2_ifc_variants.zip"
              >
                Download IFC ZIP
              </a>
            )}
          </div>
        </div>
      )}

      {kind === "teaching" && aNo === 2 && (
        <div className="card">
          <h3>Assignment 2 Identification CSV</h3>
          <p className="small">
            One row per student, first column the student's email, followed by one column per
            error check (Space Accessibility, Wrong Property Set, Door Clearance, Window Area
            Ratio, Space Area) holding that student's expected IFC GUID for the planted error.
            Produced automatically by the IFC-variant generator above, or upload one separately.
          </p>
          <div className="row">
            <input
              className="input"
              type="file"
              accept=".csv"
              onChange={(e) => setIdFile(e.target.files?.[0] ?? null)}
            />
            <button
              className="btn"
              disabled={!idFile}
              onClick={() =>
                run(() => api.importIdentificationCsv(idFile!, cleanDatasetCode(datasetCode), activeUseCase.id))
              }
            >
              Upload
            </button>
          </div>
        </div>
      )}
      {kind === "teaching" && aNo === 1 && (
        <div className="card">
          <h3>Run IFC Auto-Grade</h3>
          <p className="small">
            Re-runs auto-grading for every student in this use case using
            whichever rulesets are currently selected in the Ruleset Catalog
            (built-in + custom, respecting disabled checks). Auto-gradable
            criteria are overwritten; manually-graded criteria are left untouched.
          </p>
          <div className="row">
            <button
              className="btn"
              disabled={autoGradeRunning}
              onClick={runBulkIfcAutoGrade}
            >
              {autoGradeRunning ? "Running..." : `Run Auto-Grade Assignment ${aNo}`}
            </button>
          </div>
          {bulkAutoGrade && (
            <div style={{ marginTop: 14 }}>
              <div
                className="small"
                style={{
                  marginBottom: 8,
                  color:
                    bulkAutoGrade.failures.length === 0
                      ? "var(--green, green)"
                      : "var(--red, red)",
                }}
              >
                {bulkAutoGrade.message}
              </div>
              <table className="table">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>Value</th>
                  </tr>
                </thead>
                <tbody>
                  {metricRows(bulkAutoGrade).map((row) => (
                    <tr key={row.metric}>
                      <td>{row.metric}</td>
                      <td>{row.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {bulkAutoGrade.failures.length > 0 && (
                <div className="small" style={{ marginTop: 8, color: "var(--red, red)" }}>
                  {bulkAutoGrade.failures.length} file issue
                  {bulkAutoGrade.failures.length === 1 ? "" : "s"} recorded.
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {kind === "teaching" && aNo === 1 && (
        <div className="card">
          <h3>Convert All IFC → XKT</h3>
          <p className="small">
            Pre-generates cached XKT files for every submission in this use case
            {cleanDatasetCode(datasetCode) ? ` matching dataset '${cleanDatasetCode(datasetCode)}'` : ""}.
            Runs in the background — the viewer will be faster on first open afterwards.
          </p>
          <div className="row">
            <button
              className="btn"
              onClick={() =>
                run(() =>
                  api.convertAllXkt(activeUseCase.id, aNo, cleanDatasetCode(datasetCode)).then((r) => ({
                    enqueued: r.enqueued,
                    status: r.status,
                    message:
                      r.message ??
                      (r.enqueued === 0
                        ? "Nothing to convert."
                        : `${r.enqueued} file(s) queued.`),
                  })),
                )
              }
            >
              Convert Assignment {aNo}
            </button>
            <button
              className="btn"
              onClick={() =>
                run(() =>
                  api.convertAllXkt(activeUseCase.id, undefined, cleanDatasetCode(datasetCode)).then((r) => ({
                    enqueued: r.enqueued,
                    status: r.status,
                    message:
                      r.message ??
                      (r.enqueued === 0
                        ? "Nothing to convert."
                        : `${r.enqueued} file(s) queued.`),
                  })),
                )
              }
            >
              Convert All Assignments
            </button>
          </div>
        </div>
      )}

      <div className="card">
        <h3>Datasets in this Use Case</h3>
        {activeUseCase.import_runs.length === 0 && (
          <div className="small" style={{ color: "var(--gray-400)" }}>No imports yet.</div>
        )}
        {activeUseCase.import_runs.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Assignment</th>
                <th>Dataset</th>
                <th>Students</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {activeUseCase.import_runs.map((r) => (
                <tr key={r.id}>
                  <td className="small">{new Date(r.created_at).toLocaleString()}</td>
                  <td className="small">{r.kind}</td>
                  <td>{r.assignment_no ?? "-"}</td>
                  <td>{r.dataset_code ?? "-"}</td>
                  <td>{r.student_count}</td>
                  <td>
                    <span style={{ color: r.status === "ok" ? "var(--green, green)" : "var(--red, red)" }}>
                      {r.status}
                    </span>
                  </td>
                  <td>
                    <button
                      className="btn btn--danger"
                      style={{ padding: "2px 10px", fontSize: "0.8rem" }}
                      onClick={() => handleDeleteRun(r.id)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <div className="small">Result / Error</div>
        <textarea
          className="input"
          style={{ width: "100%", minHeight: 220 }}
          value={msg}
          readOnly
        />
      </div>
    </div>
  );
}
