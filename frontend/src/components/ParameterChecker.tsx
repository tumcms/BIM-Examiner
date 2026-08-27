import { useCallback, useEffect, useState } from "react";
import { api, type ParameterCheckResult } from "../lib/api";

// IFC element types the user can select; mirrored from the backend defaults
export const ELEMENT_TYPE_OPTIONS = [
  { label: "Walls", types: ["IfcWall", "IfcWallStandardCase", "IfcCurtainWall"] },
  { label: "Beams", types: ["IfcBeam"] },
  { label: "Columns", types: ["IfcColumn"] },
  { label: "Slabs", types: ["IfcSlab"] },
  { label: "Doors", types: ["IfcDoor"] },
  { label: "Windows", types: ["IfcWindow"] },
  { label: "Stairs", types: ["IfcStair"] },
  { label: "Roofs", types: ["IfcRoof"] },
];

// Default selection: walls, beams, columns, slabs (matches backend defaults)
export const DEFAULT_PARAMETER_GROUPS = ["Walls", "Beams", "Columns", "Slabs"];

export function elementTypesForGroups(groupLabels: Iterable<string>): string[] {
  const selected = new Set(groupLabels);
  return ELEMENT_TYPE_OPTIONS.filter((g) => selected.has(g.label)).flatMap(
    (g) => g.types
  );
}

export function groupsForElementTypes(elementTypes?: string[]): string[] {
  if (!elementTypes?.length) return DEFAULT_PARAMETER_GROUPS;
  const typeSet = new Set(elementTypes);
  return ELEMENT_TYPE_OPTIONS.filter((g) =>
    g.types.some((type) => typeSet.has(type))
  ).map((g) => g.label);
}

export function ParameterChecker({
  submissionId,
  defaultParamName = "",
  defaultElementTypes,
  autoRun = false,
}: {
  submissionId: number;
  defaultParamName?: string;
  defaultElementTypes?: string[];
  autoRun?: boolean;
}) {
  const [paramName, setParamName] = useState(defaultParamName);
  const [selectedGroups, setSelectedGroups] = useState<Set<string>>(
    new Set(groupsForElementTypes(defaultElementTypes))
  );
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ParameterCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(true);

  function toggleGroup(label: string) {
    setSelectedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  }

  const runCheck = useCallback(async () => {
    const name = paramName.trim();
    if (!name) return;
    const element_types = elementTypesForGroups(selectedGroups);
    if (!element_types.length) return;

    setRunning(true);
    setError(null);
    setResult(null);
    setShowAll(true);
    try {
      const res = await api.checkParameter(submissionId, {
        param_name: name,
        element_types,
      });
      setResult(res);
    } catch (e: any) {
      setError(e.message ?? "Unknown error");
    } finally {
      setRunning(false);
    }
  }, [paramName, selectedGroups, submissionId]);

  useEffect(() => {
    if (!autoRun || !paramName.trim()) return;
    runCheck();
  }, [autoRun, runCheck, paramName]);

  const passRate = result
    ? Math.round(result.summary.pass_rate * 100)
    : null;

  const visibleElements = result
    ? showAll
      ? result.elements
      : result.elements.filter((e) => !e.passes)
    : [];

  return (
    <div className="ev-param-checker">
      <h4 className="ev-param-checker__title">Parameter Presence Check</h4>

      {/* Input row */}
      <div className="ev-param-checker__form">
        <input
          type="text"
          className="ev-param-checker__input"
          placeholder='Property name, e.g. "Construction Method"'
          value={paramName}
          onChange={(e) => setParamName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && runCheck()}
        />
        <button
          type="button"
          disabled={running || !paramName.trim() || selectedGroups.size === 0}
          onClick={runCheck}
        >
          {running ? "Running…" : "Run Check"}
        </button>
      </div>

      {/* Element type selector */}
      <div className="ev-param-checker__types">
        {ELEMENT_TYPE_OPTIONS.map((g) => (
          <label key={g.label} className="ev-param-checker__type-chip">
            <input
              type="checkbox"
              checked={selectedGroups.has(g.label)}
              onChange={() => toggleGroup(g.label)}
            />
            {g.label}
          </label>
        ))}
      </div>

      {/* Error */}
      {error && <p className="ev-warn">{error}</p>}

      {/* Results */}
      {result && (
        <div className="ev-param-checker__results">
          {/* Summary bar */}
          <div className="ev-param-checker__summary">
            <span
              className={`ev-issue-chip ${
                passRate === 100 ? "is-ok" : "is-warn"
              }`}
            >
              {result.summary.with_param} / {result.summary.total} elements
              have &ldquo;{result.param_name}&rdquo; &mdash; {passRate}%
            </span>
            {result.summary.missing_param > 0 && (
              <span className="ev-issue-chip is-warn">
                {result.summary.missing_param} missing
              </span>
            )}
          </div>

          {/* Toggle view */}
          {result.summary.with_param > 0 &&
            result.summary.missing_param > 0 && (
              <div style={{ marginBottom: 6 }}>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => setShowAll((v) => !v)}
                >
                  {showAll ? "Show missing only" : "Show all elements"}
                </button>
              </div>
            )}

          {/* Per-element table */}
          {visibleElements.length > 0 ? (
            <table className="table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Name</th>
                  <th>Value</th>
                  <th style={{ textAlign: "center" }}>Pass</th>
                </tr>
              </thead>
              <tbody>
                {visibleElements.map((el, i) => (
                  <tr
                    key={el.guid ?? i}
                    className={!el.passes ? "ev-row-warn" : ""}
                  >
                    <td>{el.ifc_type}</td>
                    <td>{el.name || <span className="ev-cell-muted">—</span>}</td>
                    <td>
                      {el.value ? (
                        <span className="ev-param-value">{el.value}</span>
                      ) : (
                        <span className="ev-cell-issue">missing</span>
                      )}
                    </td>
                    <td style={{ textAlign: "center" }}>
                      {el.passes ? (
                        <span className="ev-pass-chip">✓</span>
                      ) : (
                        <span className="ev-fail-chip">✗</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            result.summary.total > 0 && (
              <p className="ev-param-checker__all-pass">
                All {result.summary.total} elements have the parameter.
              </p>
            )
          )}

          {result.summary.total === 0 && (
            <p className="ev-warn">
              No elements of the selected types found in this model.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
