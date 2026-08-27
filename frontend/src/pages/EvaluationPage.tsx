import {
  useEffect,
  useState,
  useCallback,
  useMemo,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  Student,
  Submission,
  AutoGradeResult,
  BcfTopic,
  BcfAutoGradeResult,
  IfcAnalysis,
  BuiltinRulesetOut,
  CustomRulesetOut,
  CheckItemPayload,
  ParameterCheckResult,
  IdsCheckResult,
  RulesetSnapshot,
} from "../lib/api";
import { api } from "../lib/api";
import { IFCViewer } from "../components/IFCViewer";
import { ParameterChecker } from "../components/ParameterChecker";
import {
  toDisabledChecksMap,
  ASSIGNMENT_RULESET_IDS,
  type CheckItem,
} from "../data/rulesets";
import {
  RESEARCH_REASON_OPTIONS,
  RESEARCH_SUITABILITY_OPTIONS,
} from "../data/researchSuitability";
import { useUseCase } from "../state/UseCaseContext";

// ──────────────────────────────────────────────────────────────────────────────
// Rubric definitions – derived from the shared ruleset catalog
// ──────────────────────────────────────────────────────────────────────────────

type RubricItem = {
  key: string;
  label: string;
  help: string;
  options: number[];
  autoGradable?: boolean;
};

type ScoresUpdater = Dispatch<SetStateAction<Record<string, number>>>;

/** Convert a catalog CheckItem into a RubricItem usable by the evaluation UI.
 *  Score options are generated as 0.5-point steps up to maxScore. */
function catalogToRubricItem(c: CheckItem): RubricItem {
  const steps: number[] = [];
  for (let i = 0; i * 0.5 <= c.maxScore + 0.001; i++) {
    steps.push(Math.round(i * 5) / 10); // avoids floating-point drift
  }
  return { key: c.key, label: c.label, help: c.description, options: steps, autoGradable: c.autoGradable };
}

// ──────────────────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────────────────

function rulesetForAssignment(
  rulesets: BuiltinRulesetOut[],
  assignmentNo: 1 | 2 | 3
): BuiltinRulesetOut | undefined {
  return rulesets.find((r) => r.id === ASSIGNMENT_RULESET_IDS[assignmentNo]);
}

function groupByCategory(checks: CheckItem[]): { category: string; checks: CheckItem[] }[] {
  return Object.entries(
    checks.reduce<Record<string, CheckItem[]>>((acc, c) => {
      (acc[c.category] ??= []).push(c);
      return acc;
    }, {})
  ).map(([category, items]) => ({ category, checks: items }));
}

function defaultScores(ruleset: BuiltinRulesetOut | undefined): Record<string, number> {
  return Object.fromEntries((ruleset?.checks ?? []).map((c) => [c.key, 0]));
}

function calcTotal(scores: Record<string, number>, disabledKeys?: Set<string>): number {
  return Object.entries(scores).reduce((s, [k, v]) => {
    if (disabledKeys?.has(k)) return s;
    return s + v;
  }, 0);
}

function scoreFromParameterResult(
  result: ParameterCheckResult,
  maxScore: number
): number {
  if (result.summary.total === 0) return 0;
  const raw = result.summary.pass_rate * maxScore;
  return Math.max(0, Math.min(maxScore, Math.round(raw * 2) / 2));
}

function scoreFromIdsResult(result: IdsCheckResult, maxScore: number): number {
  const raw = result.score_ratio * maxScore;
  return Math.max(0, Math.min(maxScore, Math.round(raw * 2) / 2));
}

function buildRulesetSnapshot(
  assignmentNo: 1 | 2 | 3,
  builtinRuleset: BuiltinRulesetOut | undefined,
  assignedRuleset: CustomRulesetOut | null,
  disabledChecksMap: Record<string, Set<string>>
): RulesetSnapshot {
  const rulesets: RulesetSnapshot["rulesets"] = [];
  if (builtinRuleset) {
    rulesets.push({
      id: builtinRuleset.id,
      name: builtinRuleset.name,
      source: "builtin",
      version: builtinRuleset.version,
      versionTag: builtinRuleset.versionTag,
      effectiveFrom: builtinRuleset.effectiveFrom,
      assignmentNo: builtinRuleset.assignmentNo,
      disabledChecks: [...(disabledChecksMap[builtinRuleset.id] ?? new Set())],
      checks: builtinRuleset.checks,
    });
  }
  if (assignedRuleset) {
    const key = `custom-${assignedRuleset.id}`;
    rulesets.push({
      id: key,
      name: assignedRuleset.name,
      source: "custom",
      assignmentNo,
      disabledChecks: [...(disabledChecksMap[key] ?? new Set())],
      checks: assignedRuleset.checks,
    });
  }
  return {
    capturedAt: new Date().toISOString(),
    assignmentNo,
    rulesets,
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// Sub-components
// ──────────────────────────────────────────────────────────────────────────────

function ScoreSteps({
  options,
  value,
  onChange,
  highlighted,
}: {
  options: number[];
  value: number;
  onChange: (v: number) => void;
  highlighted?: boolean;
}) {
  return (
    <div className="ev-score-steps">
      {options.map((opt) => (
        <button
          key={opt}
          type="button"
          className={`ev-step-btn${value === opt ? " is-active" : ""}${highlighted && value === opt ? " is-auto" : ""}`}
          onClick={() => onChange(opt)}
        >
          {opt}
        </button>
      ))}
    </div>
  );
}

function RubricRow({
  item,
  value,
  onChange,
  autoValue,
}: {
  item: RubricItem;
  value: number;
  onChange: (v: number) => void;
  autoValue?: number;
}) {
  return (
    <div className="ev-rubric-row">
      <div className="ev-rubric-meta">
        <span className="ev-rubric-label">
          {item.label}
          {item.autoGradable && (
            <span className="badge ev-auto-badge">auto</span>
          )}
        </span>
        <span className="ev-rubric-help">{item.help}</span>
        {autoValue !== undefined && autoValue !== value && (
          <button
            type="button"
            className="ev-apply-auto"
            onClick={() => onChange(autoValue)}
          >
            Apply auto ({autoValue})
          </button>
        )}
      </div>
      <ScoreSteps
        options={item.options}
        value={value}
        onChange={onChange}
        highlighted={autoValue !== undefined && value === autoValue}
      />
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// Assignment 1 panel
// ──────────────────────────────────────────────────────────────────────────────

function Assignment1Panel({
  submission,
  rubric,
  scores,
  setScores,
  disabledKeys,
  researchSuitability,
  setResearchSuitability,
  researchReasonCode,
  setResearchReasonCode,
}: {
  submission: Submission | undefined;
  rubric: RubricItem[];
  scores: Record<string, number>;
  setScores: (s: Record<string, number>) => void;
  disabledKeys: Set<string>;
  researchSuitability: string;
  setResearchSuitability: (value: string) => void;
  researchReasonCode: string;
  setResearchReasonCode: (value: string) => void;
}) {
  const activeRubric = rubric.filter((r) => !disabledKeys.has(r.key));
  const [autoGrade, setAutoGrade] = useState<AutoGradeResult | null>(null);
  const [analysis, setAnalysis] = useState<IfcAnalysis | null>(null);
  const [checking, setChecking] = useState(false);
  const [analysing, setAnalysing] = useState(false);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [showParamChecker, setShowParamChecker] = useState(false);

  const runAutoGrade = useCallback(async () => {
    if (!submission) return;
    setChecking(true);
    try {
      const result = await api.autoGradeAssignment1(submission.id);
      setAutoGrade(result);
    } catch (e: any) {
      alert("Auto-grade failed: " + e.message);
    } finally {
      setChecking(false);
    }
  }, [submission]);

  const applyAll = useCallback(() => {
    if (!autoGrade) return;
    const next = { ...scores };
    for (const [k, v] of Object.entries(autoGrade)) {
      if (k !== "notes" && k in next) next[k] = v as number;
    }
    setScores(next);
  }, [autoGrade, scores, setScores]);

  const runAnalysis = useCallback(async () => {
    if (!submission) return;
    setAnalysing(true);
    try {
      const result = await api.ifcAnalysis(submission.id);
      setAnalysis(result);
      setShowAnalysis(true);
    } catch (e: any) {
      alert("IFC analysis failed: " + e.message);
    } finally {
      setAnalysing(false);
    }
  }, [submission]);

  return (
    <div className="ev-panel-body">
      {!submission && (
        <p className="ev-empty">
          No Assignment 1 submission found for this student.
        </p>
      )}
      {submission && (
        <>
          {/* Auto-grade toolbar */}
          <div className="ev-checker-bar">
            <button
              type="button"
              disabled={!submission.ifc_path || checking}
              onClick={runAutoGrade}
            >
              {checking ? "Running…" : "Run IFC Auto-Check"}
            </button>
            {autoGrade && (
              <button type="button" className="btn-ghost" onClick={applyAll}>
                Apply All Auto Scores
              </button>
            )}
            <button
              type="button"
              className="btn-ghost"
              disabled={!submission.ifc_path || analysing}
              onClick={runAnalysis}
            >
              {analysing ? "Loading…" : "View IFC Analysis"}
            </button>
            {!submission.ifc_path && (
              <span className="ev-warn">No IFC file for this submission</span>
            )}
          </div>

          <div className="ev-research-row">
            <div className="ev-rubric-meta">
              <span className="ev-rubric-label">Research dataset suitability</span>
              <span className="ev-rubric-help">
                Label whether this Assignment 1 submission can be used in research datasets.
              </span>
            </div>
            <div className="ev-research-controls">
              <label className="small" htmlFor="research-suitability">
                Suitability
              </label>
              <select
                id="research-suitability"
                className="ifc-select"
                value={researchSuitability}
                onChange={(e) => setResearchSuitability(e.target.value)}
              >
                <option value="">Not labeled</option>
                {RESEARCH_SUITABILITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <label className="small" htmlFor="research-reason-code">
                Reason code
              </label>
              <select
                id="research-reason-code"
                className="ifc-select"
                value={researchReasonCode}
                onChange={(e) => setResearchReasonCode(e.target.value)}
              >
                <option value="">No reason code</option>
                {RESEARCH_REASON_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Auto-grade notes */}
          {autoGrade?.notes && (
            <div className="ev-auto-notes">
              {activeRubric.filter((r) => r.autoGradable).map((item) => {
                const note = autoGrade.notes![item.key];
                if (!note) return null;
                const score = autoGrade[
                  item.key as keyof AutoGradeResult
                ] as number;
                const maxScore = Math.max(...item.options);
                const isOk = score === maxScore;
                return (
                  <div
                    key={item.key}
                    className={`ev-note-row ${isOk ? "is-ok" : "is-warn"}`}
                  >
                    <span className="ev-note-key">{item.label}</span>
                    <span className="ev-note-text">{note}</span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Rubric */}
          {activeRubric.map((item) => (
            <RubricRow
              key={item.key}
              item={item}
              value={scores[item.key] ?? 0}
              onChange={(v) => setScores({ ...scores, [item.key]: v })}
              autoValue={
                item.autoGradable && autoGrade
                  ? (autoGrade[
                      item.key as keyof Omit<AutoGradeResult, "notes">
                    ] as number)
                  : undefined
              }
            />
          ))}

          {/* IFC Analysis panel */}
          {analysis &&
            showAnalysis &&
            (() => {
              const missingArea = analysis.spaces.filter(
                (s) => !s.has_area,
              ).length;
              const missingName = analysis.spaces.filter(
                (s) => !s.has_meaningful_name,
              ).length;
              return (
                <div className="ev-analysis">
                  <div className="ev-analysis-header">
                    <span>
                      IFC Analysis — {analysis.project_name} (
                      {analysis.ifc_version})
                    </span>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => setShowAnalysis(false)}
                    >
                      Close
                    </button>
                  </div>
                  {(missingArea > 0 || missingName > 0) && (
                    <div className="ev-analysis-issues">
                      {missingArea > 0 && (
                        <span className="ev-issue-chip is-warn">
                          {missingArea} space{missingArea > 1 ? "s" : ""}{" "}
                          missing area
                        </span>
                      )}
                      {missingName > 0 && (
                        <span className="ev-issue-chip is-warn">
                          {missingName} space{missingName > 1 ? "s" : ""} with
                          empty/numeric name
                        </span>
                      )}
                    </div>
                  )}
                  <div className="ev-analysis-cols">
                    <div>
                      <h3>Spaces ({analysis.spaces.length})</h3>
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Name</th>
                            <th>Description</th>
                            <th>Area m²</th>
                          </tr>
                        </thead>
                        <tbody>
                          {analysis.spaces.map((sp) => (
                            <tr
                              key={sp.guid}
                              className={
                                !sp.has_area || !sp.has_meaningful_name
                                  ? "ev-row-warn"
                                  : ""
                              }
                            >
                              <td>
                                {sp.has_meaningful_name ? (
                                  sp.name || "—"
                                ) : (
                                  <span className="ev-cell-issue">
                                    {sp.name || "(empty)"}
                                  </span>
                                )}
                              </td>
                              <td>{sp.description || "—"}</td>
                              <td>
                                {sp.has_area ? (
                                  sp.area
                                ) : (
                                  <span className="ev-cell-issue">missing</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div>
                      <h3>Storeys ({analysis.storeys.length})</h3>
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Name</th>
                            <th>Elevation</th>
                          </tr>
                        </thead>
                        <tbody>
                          {analysis.storeys.map((st) => (
                            <tr key={st.guid}>
                              <td>{st.name || "—"}</td>
                              <td>{st.elevation}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      <h3 style={{ marginTop: 16 }}>Object Categories</h3>
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Category</th>
                            <th style={{ textAlign: "right" }}>Instances</th>
                            <th style={{ textAlign: "right" }}>Types</th>
                            <th style={{ textAlign: "center" }}>Pass</th>
                          </tr>
                        </thead>
                        <tbody>
                          {analysis.object_categories.map((cat) => (
                            <tr
                              key={cat.key}
                              className={
                                cat.instances === 0 ? "ev-row-warn" : ""
                              }
                            >
                              <td>
                                <span>{cat.label}</span>
                              </td>
                              <td style={{ textAlign: "right" }}>
                                {cat.instances === 0 ? (
                                  <span className="ev-cell-issue">0</span>
                                ) : (
                                  cat.instances
                                )}
                              </td>
                              <td style={{ textAlign: "right" }}>
                                <span title={cat.type_names.join(", ") || "—"}>
                                  {cat.type_count === 0 ? (
                                    <span className="ev-cell-issue">0</span>
                                  ) : (
                                    cat.type_count
                                  )}
                                </span>
                              </td>
                              <td style={{ textAlign: "center" }}>
                                {cat.passes ? (
                                  <span className="ev-pass-chip">✓</span>
                                ) : (
                                  <span className="ev-fail-chip">
                                    ✗ (need ≥{cat.min_types})
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      {/* Type names tooltip — expandable list */}
                      <div className="ev-type-names-list">
                        {analysis.object_categories
                          .filter((c) => c.type_count > 0)
                          .map((cat) => (
                            <details key={cat.key} className="ev-type-detail">
                              <summary>
                                {cat.label} types ({cat.type_count})
                              </summary>
                              <ul>
                                {cat.type_names.map((n) => (
                                  <li key={n}>{n}</li>
                                ))}
                              </ul>
                            </details>
                          ))}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

          {/* Parameter presence checker */}
          <div className="ev-param-checker-toggle">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setShowParamChecker((v) => !v)}
            >
              {showParamChecker ? "▲ Hide Parameter Check" : "▼ Parameter Check"}
            </button>
          </div>
          {showParamChecker && <ParameterChecker submissionId={submission.id} />}
        </>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// Assignment 2 panel
// ──────────────────────────────────────────────────────────────────────────────

function Assignment2Panel({
  submission,
  ruleset,
  scores,
  setScores,
  disabledKeys,
}: {
  submission: Submission | undefined;
  ruleset: BuiltinRulesetOut | undefined;
  scores: Record<string, number>;
  setScores: (s: Record<string, number>) => void;
  disabledKeys: Set<string>;
}) {
  // Only show groups where at least one check is enabled
  const bcfGroups = useMemo(() => groupByCategory(ruleset?.checks ?? []), [ruleset]);
  const activeGroups = bcfGroups.filter((g) =>
    g.checks.some((c) => !disabledKeys.has(c.key))
  );
  const totalMax = (ruleset?.checks ?? []).reduce((s, c) => s + c.maxScore, 0);

  const [topics, setTopics] = useState<BcfTopic[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [autoGrade, setAutoGrade] = useState<BcfAutoGradeResult | null>(null);

  const loadTopics = useCallback(async () => {
    if (!submission) return;
    setLoading(true);
    try {
      const [topicResult, gradeResult] = await Promise.all([
        api.bcfTopics(submission.id),
        api.bcfAutoGrade(submission.id).catch(() => null),
      ]);
      setTopics(topicResult);
      if (gradeResult && !gradeResult.missing_identification) {
        setAutoGrade(gradeResult);
        // Apply auto-graded GUID scores (only fill zeros, don't overwrite manual edits)
        const guidKeys = [
          "door_clearance_guid",
          "window_ratio_guid",
          "space_access_guid",
          "space_area_guid",
          "property_set_guid",
        ] as const;
        const updates: Record<string, number> = {};
        for (const key of guidKeys) {
          const autoVal = gradeResult[key];
          if (autoVal > 0 && (scores[key] ?? 0) === 0) {
            updates[key] = autoVal;
          }
        }
        if (Object.keys(updates).length > 0) {
          setScores({ ...scores, ...updates });
        }
      } else {
        setAutoGrade(null);
      }
    } catch (e: any) {
      alert("BCF extraction failed: " + e.message);
    } finally {
      setLoading(false);
    }
  }, [submission, scores, setScores]);

  // Auto-load BCF topics as soon as a submission with a BCF file is available.
  useEffect(() => {
    setTopics(null);
    setAutoGrade(null);
    if (submission?.bcfzip_path) {
      loadTopics();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submission?.id, submission?.bcfzip_path]);

  return (
    <div className="ev-panel-body">
      {!submission && (
        <p className="ev-empty">
          No Assignment 2 submission found for this student.
        </p>
      )}
      {submission && (
        <>
          <div className="ev-checker-bar">
            <button
              type="button"
              disabled={!submission.bcfzip_path || loading}
              onClick={loadTopics}
            >
              {loading ? "Extracting…" : topics ? "Reload BCF Topics" : "Load BCF Topics"}
            </button>
            {!submission.bcfzip_path && (
              <span className="ev-warn">No BCF file for this submission</span>
            )}
          </div>

          {/* BCF Topics display */}
          {topics && (
            <div className="ev-bcf-topics">
              {topics.map((topic, i) => (
                <div
                  key={topic.id}
                  className={`ev-bcf-topic${topic.is_duplicate ? " is-duplicate" : ""}`}
                >
                  <div className="ev-bcf-topic-layout">
                    <div className="ev-bcf-topic-content">
                      <div className="ev-bcf-topic-header">
                        <span className="ev-bcf-topic-num">Topic {i + 1}</span>
                        <span className="ev-bcf-topic-title">
                          {topic.title}
                          {topic.is_duplicate && (
                            <span className="badge ev-dup-badge">duplicate</span>
                          )}
                        </span>
                        {autoGrade && autoGrade.details[topic.title] && (
                          <span
                            className={`badge ${
                              autoGrade.details[topic.title].matched
                                ? "ev-guid-match"
                                : "ev-guid-miss"
                            }`}
                          >
                            {autoGrade.details[topic.title].matched
                              ? "✓ GUID matched"
                              : "✗ GUID mismatch"}
                          </span>
                        )}
                        {topic.parse_error && (
                          <span className="ev-warn">⚠ {topic.parse_error}</span>
                        )}
                      </div>
                      {topic.description && (
                        <p className="ev-bcf-desc">{topic.description}</p>
                      )}
                      <div className="ev-bcf-meta">
                        <span>Author: {topic.author}</span>
                        {topic.ifc_guids.length > 0 && (
                          <span>
                            Referenced GUIDs:{" "}
                            <code className="ev-guid">
                              {topic.ifc_guids.join(", ")}
                            </code>
                          </span>
                        )}
                      </div>
                    </div>
                    {topic.has_snapshot && (
                      <div className="ev-bcf-snapshot">
                        <img
                          src={api.bcfTopicSnapshotUrl(submission.id, topic.id)}
                          alt={`Snapshot for ${topic.title}`}
                          className="ev-bcf-snapshot-img"
                        />
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Grading per criterion (from catalog) */}
          <div className="ev-a2-rubric">
            <p className="small" style={{ marginBottom: 8 }}>
              Score each criterion per the catalog definitions (max {totalMax} pts total).
              {autoGrade && !autoGrade.missing_identification && (
                <span className="ev-auto-note"> GUID scores auto-filled from identification CSV.</span>
              )}
              {autoGrade?.missing_identification && (
                <span className="ev-warn"> Student not found in identification CSV – GUID scores set to 0.</span>
              )}
            </p>
            {activeGroups.map((g) => (
              <div key={g.category} className="ev-a2-criterion">
                <span className="ev-rubric-label">{g.category}</span>
                {g.checks.filter((c) => !disabledKeys.has(c.key)).map((c) => {
                  const subLabel = c.label.includes(" – ")
                    ? c.label.split(" – ").slice(1).join(" – ")
                    : c.label;
                  const rubricItem = catalogToRubricItem(c);
                  const isGuidKey = c.key.endsWith("_guid");
                  const autoVal = isGuidKey && autoGrade
                    ? (autoGrade as unknown as Record<string, number>)[c.key]
                    : undefined;
                  return (
                    <div key={c.key} className="ev-a2-sub">
                      <label className="small">
                        {subLabel}
                        {autoVal !== undefined && (
                          <span
                            className={`badge ${autoVal === 1 ? "ev-guid-match" : "ev-guid-miss"}`}
                            style={{ marginLeft: 6 }}
                          >
                            {autoVal === 1 ? "auto ✓" : "auto ✗"}
                          </span>
                        )}
                      </label>
                      <ScoreSteps
                        options={rubricItem.options}
                        value={scores[c.key] ?? 0}
                        onChange={(v) => setScores({ ...scores, [c.key]: v })}
                        highlighted={autoVal !== undefined && (scores[c.key] ?? 0) === autoVal}
                      />
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// Assignment 3 panel
// ──────────────────────────────────────────────────────────────────────────────

function RenderingImage({
  studentId,
  submissionId,
  kind,
  path,
  label,
}: {
  studentId: number | undefined;
  submissionId: number | undefined;
  kind: "interior" | "exterior" | "overview";
  path: string | null | undefined;
  label: string;
}) {
  if (!studentId || !submissionId || !path) {
    return (
      <div className="ev-a3-render-missing small ev-warn">
        No {label.toLowerCase()} image uploaded
      </div>
    );
  }
  return (
    <img
      src={api.submissionRenderingUrl(studentId, submissionId, kind)}
      alt={`${label} rendering`}
      className="ev-a3-render-img"
    />
  );
}

function Assignment3Panel({
  submission,
  studentId,
  rubric,
  scores,
  setScores,
  disabledKeys,
}: {
  submission: Submission | undefined;
  studentId: number | undefined;
  rubric: RubricItem[];
  scores: Record<string, number>;
  setScores: (s: Record<string, number>) => void;
  disabledKeys: Set<string>;
}) {
  const activeRubric = rubric.filter((r) => !disabledKeys.has(r.key));

  function section(
    label: string,
    kind: "interior" | "exterior" | "overview",
    path: string | null | undefined,
    prefix: string
  ) {
    return (
      <div className="ev-a3-section">
        <div className="ev-a3-section-image">
          <div className="ev-a3-section-label">{label}</div>
          <RenderingImage
            studentId={studentId}
            submissionId={submission?.id}
            kind={kind}
            path={path}
            label={label}
          />
        </div>
        <div className="ev-a3-section-criteria">
          {activeRubric.filter((r) => r.key.startsWith(prefix)).map((item) => (
            <RubricRow
              key={item.key}
              item={item}
              value={scores[item.key] ?? 0}
              onChange={(v) => setScores({ ...scores, [item.key]: v })}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="ev-panel-body">
      <p className="small" style={{ marginBottom: 12 }}>
        Manual rendering evaluation — interior (4 criteria) + exterior (5
        criteria) + overview (4 criteria), 10 points total.
      </p>

      {section("Interior Rendering", "interior", submission?.render_interior_path, "int_")}
      {section("Exterior Rendering", "exterior", submission?.render_exterior_path, "ext_")}
      {section("Overview / Bird's-Eye Rendering", "overview", submission?.render_overview_path, "ovw_")}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// Custom checks panel – renders checks from an assigned custom ruleset
// ──────────────────────────────────────────────────────────────────────────────

function ParameterRulesetRow({
  check,
  submission,
  scores,
  setScores,
}: {
  check: CheckItemPayload;
  submission: Submission | undefined;
  scores: Record<string, number>;
  setScores: ScoresUpdater;
}) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ParameterCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const config = check.parameterConfig;
  const rubricItem = catalogToRubricItem(check);

  const run = useCallback(async () => {
    if (!submission || !config?.paramName) return;
    setRunning(true);
    setError(null);
    try {
      const res = await api.checkParameter(submission.id, {
        param_name: config.paramName,
        element_types: config.elementTypes,
      });
      setResult(res);
      const autoScore = scoreFromParameterResult(res, check.maxScore);
      setScores((prev) => ({ ...prev, [check.key]: autoScore }));
    } catch (e: any) {
      setError(e.message ?? "Parameter check failed");
    } finally {
      setRunning(false);
    }
  }, [check.key, check.maxScore, config, setScores, submission]);

  useEffect(() => {
    if (!submission || !config?.paramName) return;
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submission?.id, check.key]);

  const passRate = result ? Math.round(result.summary.pass_rate * 100) : null;

  return (
    <div className="ev-rubric-row">
      <div className="ev-rubric-meta">
        <span className="ev-rubric-label">{check.label}</span>
        <span className="ev-rubric-help">
          Parameter: {config?.paramName || "not configured"}
        </span>
        {!submission && (
          <span className="ev-warn">No IFC submission available for this assignment.</span>
        )}
        {error && <span className="ev-warn">{error}</span>}
        {result && (
          <span className={`ev-issue-chip ${passRate === 100 ? "is-ok" : "is-warn"}`}>
            {result.summary.with_param} / {result.summary.total} elements have "{result.param_name}" - {passRate}%
          </span>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn-ghost"
          disabled={!submission || !config?.paramName || running}
          onClick={run}
        >
          {running ? "Running..." : "Run"}
        </button>
        <ScoreSteps
          options={rubricItem.options}
          value={scores[check.key] ?? 0}
          onChange={(v) => setScores({ ...scores, [check.key]: v })}
          highlighted={!!result}
        />
      </div>
    </div>
  );
}

function IdsRulesetRow({
  check,
  submission,
  scores,
  setScores,
}: {
  check: CheckItemPayload;
  submission: Submission | undefined;
  scores: Record<string, number>;
  setScores: ScoresUpdater;
}) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<IdsCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const config = check.idsConfig;
  const rubricItem = catalogToRubricItem(check);

  const run = useCallback(async () => {
    if (!submission || !config?.idsFileId) return;
    setRunning(true);
    setError(null);
    try {
      const res = await api.checkIds(submission.id, config);
      setResult(res);
      const autoScore = scoreFromIdsResult(res, check.maxScore);
      setScores((prev) => ({ ...prev, [check.key]: autoScore }));
    } catch (e: any) {
      setError(e.message ?? "IDS check failed");
    } finally {
      setRunning(false);
    }
  }, [check.key, check.maxScore, config, setScores, submission]);

  const summary = result?.summary;
  const percent = result ? Math.round(result.score_ratio * 100) : null;

  return (
    <div className="ev-rubric-row">
      <div className="ev-rubric-meta">
        <span className="ev-rubric-label">{check.label}</span>
        <span className="ev-rubric-help">
          IDS model check · {config?.scoringMode === "all_or_nothing" ? "all-or-nothing" : "proportional"} scoring
        </span>
        {!submission && (
          <span className="ev-warn">No IFC submission available for this assignment.</span>
        )}
        {error && <span className="ev-warn">{error}</span>}
        {result && summary && (
          <span className={`ev-issue-chip ${result.status ? "is-ok" : "is-warn"}`}>
            {summary.total_checks_pass} / {summary.total_checks} IDS checks passed — {percent}%
          </span>
        )}
        {result && result.failures.length > 0 && (
          <details className="ev-type-detail">
            <summary>Show IDS failures ({result.failures.length})</summary>
            <table className="table">
              <thead>
                <tr>
                  <th>Specification</th>
                  <th>Requirement</th>
                  <th>Element</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {result.failures.slice(0, 25).map((failure, i) => (
                  <tr key={`${failure.global_id ?? "failure"}-${i}`} className="ev-row-warn">
                    <td>{failure.specification || "—"}</td>
                    <td>{failure.requirement || "—"}</td>
                    <td>
                      {failure.class || "—"}
                      {failure.name ? ` · ${failure.name}` : ""}
                      {failure.global_id && (
                        <>
                          <br />
                          <code className="ev-guid">{failure.global_id}</code>
                        </>
                      )}
                    </td>
                    <td>{failure.reason || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {result.failures.length > 25 && (
              <p className="small">Showing first 25 failures.</p>
            )}
          </details>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn-ghost"
          disabled={!submission || !config?.idsFileId || running}
          onClick={run}
        >
          {running ? "Running..." : "Run IDS"}
        </button>
        <ScoreSteps
          options={rubricItem.options}
          value={scores[check.key] ?? 0}
          onChange={(v) => setScores({ ...scores, [check.key]: v })}
          highlighted={!!result}
        />
      </div>
    </div>
  );
}

function CustomChecksPanel({
  ruleset,
  submission,
  scores,
  setScores,
  disabledKeys,
}: {
  ruleset: CustomRulesetOut;
  submission: Submission | undefined;
  scores: Record<string, number>;
  setScores: ScoresUpdater;
  disabledKeys: Set<string>;
}) {
  const activeChecks = ruleset.checks.filter((c) => !disabledKeys.has(c.key));
  if (activeChecks.length === 0) return null;
  return (
    <div className="ev-custom-checks-panel">
      <div className="ev-custom-checks-header">
        <span className="ev-custom-checks-title">Custom: {ruleset.name}</span>
        <span className="small" style={{ color: "var(--gray-400)" }}>
          {activeChecks.reduce((s, c) => s + (scores[c.key] ?? 0), 0).toFixed(1)}
          {" / "}
          {activeChecks.reduce((s, c) => s + c.maxScore, 0).toFixed(1)} pts
        </span>
      </div>
      {activeChecks.map((c) => {
        if (c.checkType === "parameter") {
          return (
            <ParameterRulesetRow
              key={c.key}
              check={c}
              submission={submission}
              scores={scores}
              setScores={setScores}
            />
          );
        }
        if (c.checkType === "ids") {
          return (
            <IdsRulesetRow
              key={c.key}
              check={c}
              submission={submission}
              scores={scores}
              setScores={setScores}
            />
          );
        }
        const rubricItem = catalogToRubricItem(c);
        return (
          <div key={c.key} className="ev-rubric-row">
            <div className="ev-rubric-meta">
              <span className="ev-rubric-label">{c.label}</span>
              {c.description && <span className="ev-rubric-help">{c.description}</span>}
            </div>
            <ScoreSteps
              options={rubricItem.options}
              value={scores[c.key] ?? 0}
              onChange={(v) => setScores({ ...scores, [c.key]: v })}
            />
          </div>
        );
      })}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// Main page
// ──────────────────────────────────────────────────────────────────────────────

export default function EvaluationPage() {
  const qc = useQueryClient();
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

  const [studentIdx, setStudentIdx] = useState(0);
  const [assignmentNo, setAssignmentNo] = useState<1 | 2 | 3>(1);

  const { data: builtinRulesets = [], isLoading: rulesetsLoading } = useQuery({
    queryKey: ["builtin-rulesets"],
    queryFn: () => api.listBuiltinRulesets(),
  });

  const activeRulesetIds = useMemo(
    () => new Set(activeUseCase?.active_ruleset_ids ?? []),
    [activeUseCase?.active_ruleset_ids]
  );

  const assignmentRuleset = useMemo(() => {
    const ruleset = rulesetForAssignment(builtinRulesets, assignmentNo);
    return ruleset && activeRulesetIds.has(ruleset.id) ? ruleset : undefined;
  }, [assignmentNo, builtinRulesets, activeRulesetIds]);
  const assignmentDefaults = useMemo(
    () => defaultScores(assignmentRuleset),
    [assignmentRuleset]
  );
  const assignmentRubric = useMemo(
    () => (assignmentRuleset?.checks ?? []).map(catalogToRubricItem),
    [assignmentRuleset]
  );

  // Student list — filtered to this use case, and to those with a submission for the
  // current assignment
  const { data: students = [], isLoading: studentsLoading } = useQuery({
    queryKey: ["students", activeUseCase?.id, assignmentNo],
    queryFn: () => api.students(undefined, undefined, assignmentNo, activeUseCase!.id),
    enabled: !!activeUseCase,
  });

  // Reset student index when the use case or assignment tab changes
  useEffect(() => { setStudentIdx(0); }, [activeUseCase?.id, assignmentNo]);

  // Pre-select student + assignment from URL params (e.g. from Results page)
  const [paramsApplied, setParamsApplied] = useState(false);
  useEffect(() => {
    if (paramsApplied || students.length === 0) return;
    const sid = searchParams.get("studentId");
    const ano = searchParams.get("assignmentNo");
    if (sid) {
      const idx = students.findIndex((s) => s.id === Number(sid));
      if (idx >= 0) setStudentIdx(idx);
    }
    if (ano && ["1", "2", "3"].includes(ano)) {
      setAssignmentNo(Number(ano) as 1 | 2 | 3);
    }
    setParamsApplied(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [students]);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [comment, setComment] = useState("");
  const [researchSuitability, setResearchSuitability] = useState("");
  const [researchReasonCode, setResearchReasonCode] = useState("");
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const student: Student | undefined = students[studentIdx];

  // Disabled checks from the active Usecase's ruleset selection
  const disabledChecksMap = useMemo(
    () => toDisabledChecksMap(activeUseCase?.disabled_check_keys ?? {}),
    [activeUseCase?.disabled_check_keys]
  );
  const disabledKeys: Set<string> =
    disabledChecksMap[ASSIGNMENT_RULESET_IDS[assignmentNo]] ?? new Set();

  // Custom ruleset assigned to this assignment
  const { data: customRulesets = [] } = useQuery({
    queryKey: ["custom-rulesets"],
    queryFn: () => api.listCustomRulesets(),
  });
  const assignedRuleset = useMemo<CustomRulesetOut | null>(() => {
    const overrides = activeUseCase?.assignment_ruleset_overrides ?? {};
    const key = overrides[String(assignmentNo)]; // e.g. "custom-5"
    if (!key || !activeRulesetIds.has(key)) return null;
    const id = parseInt(key.replace("custom-", ""), 10);
    return customRulesets.find((r) => r.id === id) ?? null;
  }, [assignmentNo, customRulesets, activeUseCase?.assignment_ruleset_overrides, activeRulesetIds]);

  // Disabled checks from the assigned custom ruleset, and the combined set used for
  // totals/saving so a deactivated custom check stops counting toward the score.
  const customDisabledKeys: Set<string> = assignedRuleset
    ? disabledChecksMap[`custom-${assignedRuleset.id}`] ?? new Set()
    : new Set();
  const evalDisabledKeys = useMemo(
    () => new Set([...disabledKeys, ...customDisabledKeys]),
    [disabledKeys, customDisabledKeys]
  );

  // Seed zero scores for custom check keys when the assigned ruleset loads
  useEffect(() => {
    if (!assignedRuleset) return;
    setScores((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const c of assignedRuleset.checks) {
        if (!(c.key in next)) { next[c.key] = 0; changed = true; }
      }
      return changed ? next : prev;
    });
  }, [assignedRuleset?.id]);

  // Reset scores when switching student or assignment
  useEffect(() => {
    setScores(assignmentDefaults);
    setComment("");
    setResearchSuitability("");
    setResearchReasonCode("");
    setSaveMsg(null);
  }, [studentIdx, assignmentNo, assignmentDefaults]);

  // Load student submissions
  const { data: submissions = [] } = useQuery({
    queryKey: ["submissions", student?.id],
    queryFn: () => api.studentSubmissions(student!.id),
    enabled: !!student,
  });

  const currentSub = submissions.find((s) => s.assignment_no === assignmentNo);

  // Load existing evaluation and populate form
  const { data: evaluation } = useQuery({
    queryKey: ["evaluation", student?.id, assignmentNo],
    queryFn: () => api.getEvaluation(student!.id, assignmentNo),
    enabled: !!student,
    staleTime: 0,
  });

  useEffect(() => {
    if (evaluation) {
      const merged = { ...assignmentDefaults, ...evaluation.data };
      setScores(merged);
      setComment(evaluation.comment ?? "");
      setResearchSuitability(evaluation.research_suitability ?? "");
      setResearchReasonCode(evaluation.research_reason_code ?? "");
    }
  }, [evaluation, assignmentNo, assignmentDefaults]);

  // Save mutation
  const saveMutation = useMutation({
    mutationFn: () => {
      const total = calcTotal(scores, evalDisabledKeys);
      return api.putEvaluation(student!.id, assignmentNo, {
        data: scores,
        ruleset_snapshot: buildRulesetSnapshot(
          assignmentNo,
          assignmentRuleset,
          assignedRuleset,
          disabledChecksMap
        ),
        total_score: total,
        research_suitability:
          assignmentNo === 1 ? researchSuitability || null : null,
        research_reason_code:
          assignmentNo === 1 ? researchReasonCode || null : null,
        comment: comment || null,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({
        queryKey: ["evaluation", student?.id, assignmentNo],
      });
      setSaveMsg("Saved ✓");
      setTimeout(() => setSaveMsg(null), 3000);
    },
    onError: (e: any) => {
      setSaveMsg("Error: " + e.message);
    },
  });

  // Bulk regrade — re-runs auto-grading for every student in this use case for the
  // currently open assignment tab, using whatever ruleset is active for it.
  const regradeMutation = useMutation({
    mutationFn: () => api.regradeUseCase(activeUseCase!.id, assignmentNo),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["evaluation"] });
      qc.invalidateQueries({ queryKey: ["evaluations-list"] });
      setSaveMsg(
        res.failures.length > 0
          ? `${res.message} (${res.failures.length} failure${res.failures.length === 1 ? "" : "s"})`
          : res.message
      );
    },
    onError: (e: any) => {
      setSaveMsg("Error: " + e.message);
    },
  });

  function handleRegrade() {
    if (
      !confirm(
        `Redo auto-grading for every student in this use case for Assignment ${assignmentNo}? ` +
          `This overwrites auto-gradable scores for all of them; manually-entered scores are left untouched.`
      )
    ) {
      return;
    }
    regradeMutation.mutate();
  }

  const total = calcTotal(scores, evalDisabledKeys);

  // The IFC viewer shows the Assignment 1 model — only relevant on the Assignment 1 tab.
  const a1Sub = submissions.find((s) => s.assignment_no === 1);
  const viewerXktUrl =
    a1Sub?.ifc_path && student
      ? api.submissionXktUrl(student.id, a1Sub.id)
      : undefined;
  // IFC fallback — used by IFCViewer when XKT conversion fails on the backend.
  const viewerIfcUrl =
    a1Sub?.ifc_path && student
      ? api.submissionIfcUrl(student.id, a1Sub.id)
      : undefined;

  // Auto-save the current evaluation before navigating away from it (Prev/Next/student
  // picker/assignment tabs). Navigation is held back if the save fails, so a failed save
  // is never silently skipped.
  async function saveThenGo(action: () => void) {
    if (student) {
      try {
        await saveMutation.mutateAsync();
      } catch {
        return;
      }
    }
    action();
  }

  if (useCaseLoading) return <div className="card">Loading…</div>;
  if (!activeUseCase) {
    return (
      <div>
        <h1>Evaluate</h1>
        <div className="card" style={{ textAlign: "center", padding: 40 }}>
          <p>No use case selected.</p>
          <p className="small" style={{ color: "var(--gray-400)", marginBottom: 16 }}>
            Start or resume a Teaching or Research use case from the Dashboard, then continue to
            Evaluate from there.
          </p>
          <Link to="/" className="btn">Go to Dashboard</Link>
        </div>
      </div>
    );
  }
  if (rulesetsLoading) return <div className="card">Loading rulesets...</div>;
  if (studentsLoading) return <div className="card">Loading students…</div>;
  if (students.length === 0)
    return (
      <div className="card">
        <p>No students found for this use case yet. Upload data first.</p>
      </div>
    );

  return (
    <div className="ev-page">
      {/* ── Top navigation bar ── */}
      <div className="ev-nav card">
        <div className="ev-nav-left">
          <span className={`pipeline-kind-badge pipeline-kind-badge--${activeUseCase.kind}`}>
            {activeUseCase.kind === "teaching" ? "Teaching" : "Research"}
          </span>
          <span style={{ fontWeight: 700 }}>{activeUseCase.name}</span>
          <button
            type="button"
            className="btn-ghost"
            disabled={studentIdx === 0 || saveMutation.isPending}
            onClick={() => saveThenGo(() => setStudentIdx((i) => i - 1))}
          >
            ← Prev
          </button>
          <select
            className="ifc-select"
            value={studentIdx}
            disabled={saveMutation.isPending}
            onChange={(e) => {
              const idx = Number(e.target.value);
              saveThenGo(() => setStudentIdx(idx));
            }}
          >
            {students.map((s, i) => (
              <option key={s.id} value={i}>
                {s.full_name}
                {s.matriculation_id ? ` (${s.matriculation_id})` : ""}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-ghost"
            disabled={studentIdx === students.length - 1 || saveMutation.isPending}
            onClick={() => saveThenGo(() => setStudentIdx((i) => i + 1))}
          >
            Next →
          </button>
        </div>

        {/* Save + total in the nav bar */}
        <div className="ev-nav-right ev-nav-actions">
          <span className="ev-total small">
            Total: <strong>{total.toFixed(1)}</strong>
          </span>
          {student && (
            <a
              href={api.exportEvaluationPdfUrl(student.id, assignmentNo)}
              download={`evaluation_assignment${assignmentNo}_${student.matriculation_id ?? student.id}.pdf`}
              className="btn ev-pdf-export-btn"
              title="Export saved evaluation report"
            >
              Export PDF
            </a>
          )}
          <button
            type="button"
            className="btn-ghost"
            disabled={saveMutation.isPending || regradeMutation.isPending}
            title={`Re-run auto-grading for every student in this use case for Assignment ${assignmentNo}`}
            onClick={handleRegrade}
          >
            {regradeMutation.isPending ? "Regrading…" : "Redo Auto-Grade"}
          </button>
          <button
            type="button"
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? "Saving…" : "Save Evaluation"}
          </button>
          {saveMsg && <span className="ev-save-msg">{saveMsg}</span>}
          <span className="small" style={{ color: "var(--gray-400)" }}>
            {studentIdx + 1} / {students.length}
          </span>
        </div>
      </div>

      {/* ── Student info ── */}
      {student && (
        <div className="ev-student-info card">
          <div>
            <strong>{student.full_name}</strong>
            {student.matriculation_id && (
              <span className="small" style={{ marginLeft: 8 }}>
                Matr. {student.matriculation_id}
              </span>
            )}
            {student.email && (
              <span className="small" style={{ marginLeft: 8 }}>
                {student.email}
              </span>
            )}
          </div>
          <div className="ev-sub-info small">
            {submissions.length === 0
              ? "No submissions"
              : submissions.map((s) => (
                  <span key={s.id} className="badge" style={{ marginRight: 4 }}>
                    A{s.assignment_no}
                    {s.ifc_path ? " 🏗" : ""}
                    {s.bcfzip_path ? " 📋" : ""}
                  </span>
                ))}
          </div>
        </div>
      )}

      {/* ── Assignment tabs ── */}
      <div className="ev-tabs">
        {([1, 2, 3] as const).map((n) => (
          <button
            key={n}
            type="button"
            disabled={saveMutation.isPending}
            className={`ev-tab${assignmentNo === n ? " is-active" : ""}`}
            onClick={() => saveThenGo(() => setAssignmentNo(n))}
          >
            Assignment {n}
          </button>
        ))}
      </div>

      {/* ── Custom ruleset checks + comment, shared by every assignment's rubric panel ── */}
      {(() => {
        const rubricFooter = (
          <>
            {assignedRuleset && (
              <CustomChecksPanel
                ruleset={assignedRuleset}
                submission={currentSub}
                scores={scores}
                setScores={setScores}
                disabledKeys={customDisabledKeys}
              />
            )}
            <div className="ev-footer">
              <div className="ev-comment-row">
                <label className="small">Reviewer Comment</label>
                <textarea
                  className="input"
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Optional comment for this student…"
                />
              </div>
            </div>
          </>
        );

        if (assignmentNo === 1) {
          return (
            <div className="ev-a1-split">
              <div className="ev-a1-split__viewer">
                {viewerXktUrl ? (
                  <IFCViewer compact xktUrl={viewerXktUrl} ifcUrl={viewerIfcUrl} key="eval-viewer" />
                ) : (
                  <div className="ev-viewer-empty small">
                    No IFC model available for this student's Assignment 1 submission.
                  </div>
                )}
              </div>
              <div className="ev-a1-split__criteria">
                <div className="card ev-rubric-card">
                  <Assignment1Panel
                    submission={currentSub}
                    rubric={assignmentRubric}
                    scores={scores}
                    setScores={setScores}
                    disabledKeys={disabledKeys}
                    researchSuitability={researchSuitability}
                    setResearchSuitability={setResearchSuitability}
                    researchReasonCode={researchReasonCode}
                    setResearchReasonCode={setResearchReasonCode}
                  />
                  {rubricFooter}
                </div>
              </div>
            </div>
          );
        }

        return (
          <div className="card ev-rubric-card">
            {assignmentNo === 2 && (
              <Assignment2Panel
                submission={currentSub}
                ruleset={assignmentRuleset}
                scores={scores}
                setScores={setScores}
                disabledKeys={disabledKeys}
              />
            )}
            {assignmentNo === 3 && (
              <Assignment3Panel
                submission={currentSub}
                studentId={student?.id}
                rubric={assignmentRubric}
                scores={scores}
                setScores={setScores}
                disabledKeys={disabledKeys}
              />
            )}
            {rubricFooter}
          </div>
        );
      })()}

      {/* ── Export bar ── */}
      <div className="card ev-export-bar">
        <span className="small">Export Moodle grading CSV:</span>
        {([1, 2, 3] as const).map((n) => (
          <a
            key={n}
            href={api.exportEvaluationsUrl(n)}
            download={`evaluations_assignment${n}.csv`}
            className="btn-ghost"
            style={{ textDecoration: "none", display: "inline-flex", alignItems: "center" }}
          >
            Assignment {n}
          </a>
        ))}
      </div>
      
    </div>
  );
}
