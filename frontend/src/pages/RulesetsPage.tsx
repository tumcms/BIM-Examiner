import { useState, useMemo } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  buildCheckLibrary,
  toDisabledChecksMap,
  fromDisabledChecksMap,
  type Ruleset,
  type CheckItem,
} from "../data/rulesets";
import { api, type BuiltinRulesetOut, type CustomRulesetOut, type CustomCheckOut, type CheckItemPayload } from "../lib/api";
import {
  DEFAULT_PARAMETER_GROUPS,
  ELEMENT_TYPE_OPTIONS,
  elementTypesForGroups,
  groupsForElementTypes,
} from "../components/ParameterChecker";
import { useUseCase } from "../state/UseCaseContext";

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function maxScore(ruleset: Ruleset): number {
  return ruleset.checks.reduce((s, c) => s + c.maxScore, 0);
}

function groupByCategory(checks: CheckItem[]): Record<string, CheckItem[]> {
  return checks.reduce<Record<string, CheckItem[]>>((acc, c) => {
    (acc[c.category] ??= []).push(c);
    return acc;
  }, {});
}

// ─────────────────────────────────────────────────────────────────────────────
// RulesetCard
// ─────────────────────────────────────────────────────────────────────────────

function RulesetCard({
  ruleset,
  active,
  onToggle,
  disabledCheckKeys,
  onToggleCheck,
}: {
  ruleset: Ruleset;
  active: boolean;
  onToggle: () => void;
  disabledCheckKeys: Set<string>;
  onToggleCheck: (checkKey: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const grouped = useMemo(() => groupByCategory(ruleset.checks), [ruleset]);

  const activeChecks = ruleset.checks.filter((c) => !disabledCheckKeys.has(c.key));
  const activeScore = activeChecks.reduce((s, c) => s + c.maxScore, 0);
  const autoCount = activeChecks.filter((c) => c.autoGradable).length;
  const totalScore = maxScore(ruleset);
  const someDisabled = disabledCheckKeys.size > 0 &&
    ruleset.checks.some((c) => disabledCheckKeys.has(c.key));

  return (
    <div className={`ruleset-card${active ? " ruleset-card--active" : ""}`}>
      {/* Header */}
      <div className="ruleset-card__header">
        <div className="ruleset-card__title-row">
          <h3 className="ruleset-card__name">{ruleset.name}</h3>
          <label className="ruleset-toggle" title={active ? "Deactivate ruleset" : "Activate ruleset"}>
            <input
              type="checkbox"
              checked={active}
              onChange={onToggle}
              aria-label={`Toggle ${ruleset.name}`}
            />
            <span className="ruleset-toggle__track" />
          </label>
        </div>
        <p className="ruleset-card__desc">{ruleset.description}</p>
        <div className="ruleset-card__meta">
          <span className="ruleset-meta-item">
            <span className="ruleset-meta-item__icon">✓</span>
            {someDisabled
              ? `${activeChecks.length}/${ruleset.checks.length} checks`
              : `${ruleset.checks.length} checks`}
          </span>
          <span className="ruleset-meta-item">
            <span className="ruleset-meta-item__icon">★</span>
            {someDisabled
              ? `${activeScore}/${totalScore} pts max`
              : `${totalScore} pts max`}
          </span>
          {autoCount > 0 && (
            <span className="ruleset-meta-item ruleset-meta-item--auto">
              ⚡ {autoCount} auto-gradable
            </span>
          )}
        </div>
        <div className="ruleset-card__tags">
          {ruleset.tags.map((t) => (
            <span key={t} className="ruleset-tag">{t}</span>
          ))}
        </div>
      </div>

      {/* Expand/collapse */}
      <button
        className="btn-ghost ruleset-card__expand-btn"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        {expanded ? "▲ Hide checks" : "▼ Show checks"}
      </button>

      {expanded && (
        <div className="ruleset-checks">
          {Object.entries(grouped).map(([category, items]) => (
            <div key={category} className="ruleset-checks__group">
              <div className="ruleset-checks__group-label">{category}</div>
              {items.map((item) => {
                const isDisabled = disabledCheckKeys.has(item.key);
                return (
                  <div
                    key={item.key}
                    className={`ruleset-check-row${isDisabled ? " ruleset-check-row--disabled" : ""}`}
                  >
                    <label
                      className="ruleset-check-toggle"
                      title={isDisabled ? "Enable this check" : "Disable this check"}
                    >
                      <input
                        type="checkbox"
                        checked={!isDisabled}
                        onChange={() => onToggleCheck(item.key)}
                        aria-label={`Toggle check: ${item.label}`}
                      />
                      <span className="ruleset-check-toggle__box" />
                    </label>
                    <div className="ruleset-check-row__info">
                      <span className="ruleset-check-row__label">{item.label}</span>
                      <span className="ruleset-check-row__desc">{item.description}</span>
                    </div>
                    <div className="ruleset-check-row__badges">
                      <span className="ruleset-badge ruleset-badge--score">{item.maxScore} pt{item.maxScore !== 1 ? "s" : ""}</span>
                      {item.autoGradable ? (
                        <span className="ruleset-badge ruleset-badge--auto">⚡ auto</span>
                      ) : (
                        <span className="ruleset-badge ruleset-badge--manual">manual</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// CustomRulesetCard – shows a backend-stored custom ruleset
// ─────────────────────────────────────────────────────────────────────────────

function CustomRulesetCard({
  ruleset,
  active,
  onToggle,
  disabledCheckKeys,
  onToggleCheck,
  onEdit,
  onDelete,
  assignedTo,
  onAssignChange,
}: {
  ruleset: CustomRulesetOut;
  active: boolean;
  onToggle: () => void;
  disabledCheckKeys: Set<string>;
  onToggleCheck: (checkKey: string) => void;
  onEdit: () => void;
  onDelete: () => void;
  assignedTo: number | null;
  onAssignChange: (assignment: number | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const grouped = useMemo(
    () =>
      ruleset.checks.reduce<Record<string, CheckItemPayload[]>>((acc, c) => {
        (acc[c.category] ??= []).push(c);
        return acc;
      }, {}),
    [ruleset]
  );
  const activeChecks = ruleset.checks.filter((c) => !disabledCheckKeys.has(c.key));
  const activeScore = activeChecks.reduce((s, c) => s + c.maxScore, 0);
  const totalScore = ruleset.checks.reduce((s, c) => s + c.maxScore, 0);
  const someDisabled = ruleset.checks.some((c) => disabledCheckKeys.has(c.key));

  return (
    <div className={`ruleset-card ruleset-card--custom${active ? " ruleset-card--active" : ""}`}>
      <div className="ruleset-card__header">
        <div className="ruleset-card__title-row">
          <h3 className="ruleset-card__name">
            {ruleset.name}
            <span className="ruleset-badge ruleset-badge--custom" style={{ marginLeft: 8 }}>custom</span>
          </h3>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <button className="btn-ghost ruleset-card__icon-btn" title="Edit ruleset" onClick={onEdit}>✎</button>
            <button className="btn-ghost ruleset-card__icon-btn ruleset-card__icon-btn--danger" title="Delete ruleset" onClick={onDelete}>✕</button>
            <label className="ruleset-toggle" title={active ? "Deactivate ruleset" : "Activate ruleset"}>
              <input type="checkbox" checked={active} onChange={onToggle} aria-label={`Toggle ${ruleset.name}`} />
              <span className="ruleset-toggle__track" />
            </label>
          </div>
        </div>
        {ruleset.description && <p className="ruleset-card__desc">{ruleset.description}</p>}
        {/* Assignment linkage */}
        <div className="ruleset-card__assign-row">
          <label className="small" style={{ color: "var(--gray-500)" }}>Use in evaluation:</label>
          <select
            className="ruleset-assign-select"
            value={assignedTo ?? ""}
            onChange={(e) => onAssignChange(e.target.value ? Number(e.target.value) : null)}
            title="Link this ruleset to an assignment for scoring in EvaluationPage"
          >
            <option value="">— not assigned —</option>
            <option value={1}>Assignment 1</option>
            <option value={2}>Assignment 2</option>
            <option value={3}>Assignment 3</option>
          </select>
        </div>
        <div className="ruleset-card__meta">
          <span className="ruleset-meta-item">
            <span className="ruleset-meta-item__icon">✓</span>
            {someDisabled ? `${activeChecks.length}/${ruleset.checks.length} checks` : `${ruleset.checks.length} checks`}
          </span>
          <span className="ruleset-meta-item">
            <span className="ruleset-meta-item__icon">★</span>
            {someDisabled ? `${activeScore}/${totalScore} pts max` : `${totalScore} pts max`}
          </span>
        </div>
        <div className="ruleset-card__tags">
          {ruleset.tags.map((t) => <span key={t} className="ruleset-tag">{t}</span>)}
        </div>
      </div>

      <button
        className="btn-ghost ruleset-card__expand-btn"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        {expanded ? "▲ Hide checks" : "▼ Show checks"}
      </button>

      {expanded && (
        <div className="ruleset-checks">
          {Object.entries(grouped).map(([category, items]) => (
            <div key={category} className="ruleset-checks__group">
              <div className="ruleset-checks__group-label">{category}</div>
              {items.map((item) => {
                const isDisabled = disabledCheckKeys.has(item.key);
                return (
                  <div key={item.key} className={`ruleset-check-row${isDisabled ? " ruleset-check-row--disabled" : ""}`}>
                    <label className="ruleset-check-toggle" title={isDisabled ? "Enable" : "Disable"}>
                      <input type="checkbox" checked={!isDisabled} onChange={() => onToggleCheck(item.key)} aria-label={`Toggle check: ${item.label}`} />
                      <span className="ruleset-check-toggle__box" />
                    </label>
                    <div className="ruleset-check-row__info">
                      <span className="ruleset-check-row__label">{item.label}</span>
                      <span className="ruleset-check-row__desc">{item.description}</span>
                    </div>
                    <div className="ruleset-check-row__badges">
                      <span className="ruleset-badge ruleset-badge--score">{item.maxScore} pt{item.maxScore !== 1 ? "s" : ""}</span>
                      {item.autoGradable
                        ? <span className="ruleset-badge ruleset-badge--auto">⚡ auto</span>
                        : <span className="ruleset-badge ruleset-badge--manual">manual</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// CreateRulesetModal – create or edit a custom ruleset
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// BLANK_CHECK – default state for the inline "new check" form
// ─────────────────────────────────────────────────────────────────────────────

const BLANK_CHECK = {
  key: "",
  label: "",
  description: "",
  category: "",
  autoGradable: false,
  maxScore: 1,
};

const BLANK_PARAMETER_CHECK = {
  paramName: "",
  label: "",
  category: "Parameters",
  maxScore: 1,
  selectedGroups: new Set(DEFAULT_PARAMETER_GROUPS),
};

const BLANK_IDS_CHECK = {
  idsFileId: "",
  label: "",
  category: "IDS",
  maxScore: 1,
  scoringMode: "proportional" as "proportional" | "all_or_nothing",
  uploadFile: null as File | null,
};

function checkPayloadFromCustomCheck(saved: CustomCheckOut): CheckItemPayload {
  return {
    key: saved.key,
    label: saved.label,
    description: saved.description,
    category: saved.category,
    autoGradable: saved.autoGradable,
    maxScore: saved.maxScore,
    checkType: saved.checkType ?? undefined,
    parameterConfig: saved.parameterConfig ?? undefined,
    idsConfig: saved.idsConfig ?? undefined,
  };
}

function CreateRulesetModal({
  initial,
  builtinRulesets,
  onClose,
  onSaved,
}: {
  initial?: CustomRulesetOut;
  builtinRulesets: BuiltinRulesetOut[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [tagsRaw, setTagsRaw] = useState((initial?.tags ?? []).join(", "));
  const [checkSearch, setCheckSearch] = useState("");
  const [filterCat, setFilterCat] = useState("all");

  // Inline create-check form state
  const [showNewCheckForm, setShowNewCheckForm] = useState(false);
  const [newCheck, setNewCheck] = useState({ ...BLANK_CHECK });
  const [editingCheckId, setEditingCheckId] = useState<number | null>(null);
  const [showParamCheckForm, setShowParamCheckForm] = useState(false);
  const [showIdsCheckForm, setShowIdsCheckForm] = useState(false);
  const [paramCheck, setParamCheck] = useState({
    ...BLANK_PARAMETER_CHECK,
    selectedGroups: new Set(BLANK_PARAMETER_CHECK.selectedGroups),
  });
  const [idsCheck, setIdsCheck] = useState({ ...BLANK_IDS_CHECK });

  // Fetch backend custom checks
  const { data: dbChecks = [] } = useQuery({
    queryKey: ["custom-checks"],
    queryFn: () => api.listCustomChecks(),
  });

  const { data: idsFiles = [] } = useQuery({
    queryKey: ["ids-files"],
    queryFn: () => api.listIdsFiles(),
  });

  // Full merged library: static catalog checks + backend custom checks
  const fullLibrary = useMemo<CheckItemPayload[]>(() => {
    const dbEntries: CheckItemPayload[] = dbChecks.map((c) => ({
      key: c.key,
      label: c.label,
      description: c.description,
      category: c.category,
      autoGradable: c.autoGradable,
      maxScore: c.maxScore,
      checkType: c.checkType ?? undefined,
      parameterConfig: c.parameterConfig ?? undefined,
      idsConfig: c.idsConfig ?? undefined,
    }));
    // Merge: db checks go first, then static ones (skip key duplicates)
    const dbKeys = new Set(dbEntries.map((c) => c.key));
    const staticEntries = buildCheckLibrary(builtinRulesets).filter((c) => !dbKeys.has(c.key));
    return [...dbEntries, ...staticEntries];
  }, [builtinRulesets, dbChecks]);

  // Build editable list from merged library + pre-selected from existing ruleset
  const [selectedChecks, setSelectedChecks] = useState<CheckItemPayload[]>(() => {
    if (initial?.checks?.length) return initial.checks.map((c) => ({ ...c }));
    return [];
  });

  const selectedKeys = useMemo(() => new Set(selectedChecks.map((c) => c.key)), [selectedChecks]);

  const allCategories = useMemo(
    () => ["all", ...Array.from(new Set(fullLibrary.map((c) => c.category))).sort()],
    [fullLibrary]
  );

  const filteredLibrary = useMemo(() =>
    fullLibrary.filter((c) => {
      if (filterCat !== "all" && c.category !== filterCat) return false;
      if (checkSearch) {
        const q = checkSearch.toLowerCase();
        return c.label.toLowerCase().includes(q) || c.description.toLowerCase().includes(q) || c.key.includes(q);
      }
      return true;
    }),
    [fullLibrary, checkSearch, filterCat]
  );

  function toggleLibraryCheck(check: CheckItemPayload) {
    if (selectedKeys.has(check.key)) {
      setSelectedChecks((prev) => prev.filter((c) => c.key !== check.key));
    } else {
      setSelectedChecks((prev) => [...prev, { ...check }]);
    }
  }

  function uniqueLibraryKey(baseKey: string) {
    const libraryKeys = new Set(fullLibrary.map((c) => c.key));
    let key = baseKey;
    let i = 2;
    while (selectedKeys.has(key) || libraryKeys.has(key)) {
      key = `${baseKey}_${i}`;
      i += 1;
    }
    return key;
  }

  function normalizeCheckKey(value: string) {
    return value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 48);
  }

  function toggleParamGroup(label: string) {
    setParamCheck((prev) => {
      const selectedGroups = new Set(prev.selectedGroups);
      if (selectedGroups.has(label)) selectedGroups.delete(label);
      else selectedGroups.add(label);
      return { ...prev, selectedGroups };
    });
  }

  function addParameterCheck() {
    const paramName = paramCheck.paramName.trim();
    if (!paramName || paramCheck.selectedGroups.size === 0) return;
    const keyBase = `parameter_${normalizeCheckKey(paramName) || "check"}`;
    const elementTypes = elementTypesForGroups(paramCheck.selectedGroups);
    const label = paramCheck.label.trim() || `Parameter: ${paramName}`;
    const existing = editingCheckId !== null
      ? dbChecks.find((c) => c.id === editingCheckId)
      : undefined;
    createCheckMutation.mutate({
      key: existing?.key ?? uniqueLibraryKey(keyBase),
      label,
      description: `Checks that selected IFC elements contain the "${paramName}" parameter.`,
      category: paramCheck.category.trim() || "Parameters",
      autoGradable: true,
      maxScore: paramCheck.maxScore,
      checkType: "parameter",
      parameterConfig: {
        paramName,
        elementTypes,
      },
    });
  }

  function idsFileLabel(id: number | string | undefined): string {
    const numericId = Number(id);
    const idsFile = idsFiles.find((f) => f.id === numericId);
    if (!idsFile) return id ? `IDS file #${id}` : "No IDS file";
    return idsFile.title || idsFile.original_filename;
  }

  async function addIdsCheck() {
    let idsFileId = Number(idsCheck.idsFileId);
    if (idsCheck.uploadFile) {
      const uploaded = await api.uploadIdsFile(idsCheck.uploadFile);
      idsFileId = uploaded.id;
      qc.invalidateQueries({ queryKey: ["ids-files"] });
    }
    if (!idsFileId) return;
    const idsLabel = idsFileLabel(idsFileId);
    const label = idsCheck.label.trim() || `IDS: ${idsLabel}`;
    const keyBase = `ids_${normalizeCheckKey(label) || idsFileId}`;
    const existing = editingCheckId !== null
      ? dbChecks.find((c) => c.id === editingCheckId)
      : undefined;
    createCheckMutation.mutate({
      key: existing?.key ?? uniqueLibraryKey(keyBase),
      label,
      description: `Runs IDS model check "${idsLabel}" against the submission IFC.`,
      category: idsCheck.category.trim() || "IDS",
      autoGradable: true,
      maxScore: idsCheck.maxScore,
      checkType: "ids",
      idsConfig: {
        idsFileId,
        scoringMode: idsCheck.scoringMode,
      },
    });
  }

  function updateSelectedScore(key: string, score: number) {
    setSelectedChecks((prev) =>
      prev.map((c) => (c.key === key ? { ...c, maxScore: score } : c))
    );
  }

  function removeSelected(key: string) {
    setSelectedChecks((prev) => prev.filter((c) => c.key !== key));
  }

  // Mutations for saving the ruleset
  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: name.trim(),
        description: description.trim() || null,
        tags: tagsRaw.split(",").map((t) => t.trim()).filter(Boolean),
        checks: selectedChecks,
      };
      return initial
        ? api.updateCustomRuleset(initial.id, payload)
        : api.createCustomRuleset(payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["custom-rulesets"] });
      onSaved();
    },
  });

  // Mutations for creating/updating/deleting a check
  const createCheckMutation = useMutation({
    mutationFn: (data: CheckItemPayload) =>
      editingCheckId !== null
        ? api.updateCustomCheck(editingCheckId, data)
        : api.createCustomCheck(data),
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: ["custom-checks"] });
      // Auto-select the newly created/updated check
      setSelectedChecks((prev) => {
        const entry = checkPayloadFromCustomCheck(saved);
        const exists = prev.find((c) => c.key === saved.key);
        if (exists) return prev.map((c) => c.key === saved.key ? entry : c);
        return [...prev, entry];
      });
      setShowNewCheckForm(false);
      setShowParamCheckForm(false);
      setShowIdsCheckForm(false);
      setEditingCheckId(null);
      setNewCheck({ ...BLANK_CHECK });
      setParamCheck({
        ...BLANK_PARAMETER_CHECK,
        selectedGroups: new Set(BLANK_PARAMETER_CHECK.selectedGroups),
      });
      setIdsCheck({ ...BLANK_IDS_CHECK });
    },
  });

  const deleteCheckMutation = useMutation({
    mutationFn: (id: number) => api.deleteCustomCheck(id),
    onSuccess: (_d, id) => {
      const deleted = dbChecks.find((c) => c.id === id);
      if (deleted) setSelectedChecks((prev) => prev.filter((c) => c.key !== deleted.key));
      qc.invalidateQueries({ queryKey: ["custom-checks"] });
    },
  });

  function startEditCheck(c: CustomCheckOut) {
    if (c.checkType === "parameter" && c.parameterConfig) {
      setParamCheck({
        paramName: c.parameterConfig.paramName,
        label: c.label,
        category: c.category,
        maxScore: c.maxScore,
        selectedGroups: new Set(groupsForElementTypes(c.parameterConfig.elementTypes)),
      });
      setEditingCheckId(c.id);
      setShowNewCheckForm(false);
      setShowIdsCheckForm(false);
      setShowParamCheckForm(true);
      return;
    }
    if (c.checkType === "ids" && c.idsConfig) {
      setIdsCheck({
        idsFileId: String(c.idsConfig.idsFileId),
        label: c.label,
        category: c.category,
        maxScore: c.maxScore,
        scoringMode: c.idsConfig.scoringMode ?? "proportional",
        uploadFile: null,
      });
      setEditingCheckId(c.id);
      setShowNewCheckForm(false);
      setShowParamCheckForm(false);
      setShowIdsCheckForm(true);
      return;
    }
    setNewCheck({
      key: c.key,
      label: c.label,
      description: c.description,
      category: c.category,
      autoGradable: c.autoGradable,
      maxScore: c.maxScore,
    });
    setEditingCheckId(c.id);
    setShowParamCheckForm(false);
    setShowIdsCheckForm(false);
    setShowNewCheckForm(true);
  }

  function cancelNewCheck() {
    setShowNewCheckForm(false);
    setEditingCheckId(null);
    setNewCheck({ ...BLANK_CHECK });
  }

  // Auto-generate a key from label
  function handleLabelChange(val: string) {
    setNewCheck((prev) => ({
      ...prev,
      label: val,
      key: editingCheckId !== null
        ? prev.key  // don't overwrite key when editing
        : val.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 64),
    }));
  }

  const newCheckValid =
    newCheck.key.trim().length > 0 &&
    /^[a-z0-9_]+$/.test(newCheck.key) &&
    newCheck.label.trim().length > 0 &&
    newCheck.category.trim().length > 0;

  const isValid = name.trim().length > 0 && selectedChecks.length > 0;

  return (
    <div className="rl-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="rl-modal" role="dialog" aria-modal="true" aria-label={initial ? "Edit ruleset" : "Create ruleset"}>
        {/* Modal header */}
        <div className="rl-modal__header">
          <h2 className="rl-modal__title">{initial ? "Edit Ruleset" : "Create New Ruleset"}</h2>
          <button className="btn-ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="rl-modal__body">
          {/* Left: metadata + selected checks */}
          <div className="rl-modal__left">
            <div className="rl-field">
              <label className="small">Name *</label>
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. My Custom Checks"
                maxLength={256}
              />
            </div>
            <div className="rl-field">
              <label className="small">Description</label>
              <textarea
                className="input"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional description…"
              />
            </div>
            <div className="rl-field">
              <label className="small">Tags (comma-separated)</label>
              <input
                className="input"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="e.g. IFC, Custom, Assignment 1"
              />
            </div>

            <div className="rl-selected-header">
              <span className="small">Selected checks ({selectedChecks.length})</span>
              {selectedChecks.length > 0 && (
                <span className="small" style={{ color: "var(--gray-400)" }}>
                  Max: {selectedChecks.reduce((s, c) => s + c.maxScore, 0).toFixed(1)} pts
                </span>
              )}
            </div>

            {selectedChecks.length === 0 ? (
              <p className="rl-empty-selection">Pick checks from the library →</p>
            ) : (
              <div className="rl-selected-list">
                {selectedChecks.map((c) => (
                  <div key={c.key} className="rl-selected-item">
                    <div className="rl-selected-item__info">
                      <span className="rl-selected-item__label">{c.label}</span>
                      <span className="rl-selected-item__cat">{c.category}</span>
                      {c.checkType === "parameter" && c.parameterConfig && (
                        <span className="rl-selected-item__cat">
                          Parameter: {c.parameterConfig.paramName} ·{" "}
                          {groupsForElementTypes(c.parameterConfig.elementTypes).join(", ")}
                        </span>
                      )}
                      {c.checkType === "ids" && c.idsConfig && (
                        <span className="rl-selected-item__cat">
                          IDS: {idsFileLabel(c.idsConfig.idsFileId)} ·{" "}
                          {c.idsConfig.scoringMode === "all_or_nothing" ? "all-or-nothing" : "proportional"}
                        </span>
                      )}
                    </div>
                    <div className="rl-selected-item__actions">
                      <label className="small" style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        pts
                        <input
                          type="number"
                          className="rl-score-input"
                          value={c.maxScore}
                          min={0}
                          max={10}
                          step={0.5}
                          onChange={(e) => updateSelectedScore(c.key, parseFloat(e.target.value) || 0)}
                        />
                      </label>
                      <button className="btn-ghost rl-remove-btn" onClick={() => removeSelected(c.key)} title="Remove">✕</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right: check library */}
          <div className="rl-modal__right">
            <div className="rl-library-header">
              <span className="small" style={{ fontWeight: 700 }}>Check Library</span>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className="small" style={{ color: "var(--gray-400)" }}>{fullLibrary.length} checks</span>
                <button
                  className="btn-ghost rl-new-check-btn"
                  onClick={() => {
                    setShowNewCheckForm((v) => !v);
                    setShowParamCheckForm(false);
                    setShowIdsCheckForm(false);
                    setEditingCheckId(null);
                    setNewCheck({ ...BLANK_CHECK });
                  }}
                  title="Create a new check"
                >
                  {showNewCheckForm && editingCheckId === null ? "✕ Cancel" : "+ New Check"}
                </button>
                <button
                  className="btn-ghost rl-new-check-btn"
                  onClick={() => {
                    setShowParamCheckForm((v) => !v);
                    setShowNewCheckForm(false);
                    setShowIdsCheckForm(false);
                    setEditingCheckId(null);
                  }}
                  title="Add a parameter presence check"
                >
                  {showParamCheckForm ? "Cancel" : "+ Parameter Check"}
                </button>
                <button
                  className="btn-ghost rl-new-check-btn"
                  onClick={() => {
                    setShowIdsCheckForm((v) => !v);
                    setShowNewCheckForm(false);
                    setShowParamCheckForm(false);
                    setEditingCheckId(null);
                  }}
                  title="Add an IDS model check"
                >
                  {showIdsCheckForm ? "Cancel" : "+ IDS Check"}
                </button>
              </div>
            </div>

            {showParamCheckForm && (
              <div className="rl-new-check-form">
                <div className="rl-new-check-form__title small">
                  Parameter checker
                </div>
                <div className="rl-new-check-form__grid">
                  <div className="rl-field">
                    <label className="small">Parameter name *</label>
                    <input
                      className="input"
                      value={paramCheck.paramName}
                      onChange={(e) =>
                        setParamCheck((p) => ({
                          ...p,
                          paramName: e.target.value,
                        }))
                      }
                      placeholder="e.g. Construction Method"
                    />
                  </div>
                  <div className="rl-field">
                    <label className="small">Label</label>
                    <input
                      className="input"
                      value={paramCheck.label}
                      onChange={(e) =>
                        setParamCheck((p) => ({ ...p, label: e.target.value }))
                      }
                      placeholder="Label shown in evaluation"
                    />
                  </div>
                  <div className="rl-field">
                    <label className="small">Category</label>
                    <input
                      className="input"
                      value={paramCheck.category}
                      onChange={(e) =>
                        setParamCheck((p) => ({ ...p, category: e.target.value }))
                      }
                    />
                  </div>
                  <div className="rl-field">
                    <label className="small">Max Score</label>
                    <input
                      className="input"
                      type="number"
                      value={paramCheck.maxScore}
                      min={0}
                      max={100}
                      step={0.5}
                      onChange={(e) =>
                        setParamCheck((p) => ({
                          ...p,
                          maxScore: parseFloat(e.target.value) || 0,
                        }))
                      }
                    />
                  </div>
                  <div className="rl-field" style={{ gridColumn: "1 / -1" }}>
                    <label className="small">Element types *</label>
                    <div className="ev-param-checker__types">
                      {ELEMENT_TYPE_OPTIONS.map((g) => (
                        <label key={g.label} className="ev-param-checker__type-chip">
                          <input
                            type="checkbox"
                            checked={paramCheck.selectedGroups.has(g.label)}
                            onChange={() => toggleParamGroup(g.label)}
                          />
                          {g.label}
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="rl-new-check-form__actions">
                  <button
                    className="btn-ghost"
                    onClick={() => {
                      setShowParamCheckForm(false);
                      setEditingCheckId(null);
                      setParamCheck({
                        ...BLANK_PARAMETER_CHECK,
                        selectedGroups: new Set(BLANK_PARAMETER_CHECK.selectedGroups),
                      });
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    disabled={
                      !paramCheck.paramName.trim() ||
                      paramCheck.selectedGroups.size === 0 ||
                      createCheckMutation.isPending
                    }
                    onClick={addParameterCheck}
                  >
                    {createCheckMutation.isPending
                      ? "Saving..."
                      : editingCheckId !== null
                        ? "Save Parameter Check"
                        : "Add Parameter Check"}
                  </button>
                </div>
              </div>
            )}

            {showIdsCheckForm && (
              <div className="rl-new-check-form">
                <div className="rl-new-check-form__title small">
                  IDS model checker
                </div>
                <div className="rl-new-check-form__grid">
                  <div className="rl-field">
                    <label className="small">Existing IDS file</label>
                    <select
                      className="input"
                      value={idsCheck.idsFileId}
                      onChange={(e) =>
                        setIdsCheck((p) => ({ ...p, idsFileId: e.target.value, uploadFile: null }))
                      }
                    >
                      <option value="">Select IDS file…</option>
                      {idsFiles.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.title || f.original_filename}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="rl-field">
                    <label className="small">Or upload .ids</label>
                    <input
                      className="input"
                      type="file"
                      accept=".ids"
                      onChange={(e) =>
                        setIdsCheck((p) => ({
                          ...p,
                          uploadFile: e.target.files?.[0] ?? null,
                          idsFileId: e.target.files?.[0] ? "" : p.idsFileId,
                        }))
                      }
                    />
                  </div>
                  <div className="rl-field">
                    <label className="small">Label</label>
                    <input
                      className="input"
                      value={idsCheck.label}
                      onChange={(e) =>
                        setIdsCheck((p) => ({ ...p, label: e.target.value }))
                      }
                      placeholder="Label shown in evaluation"
                    />
                  </div>
                  <div className="rl-field">
                    <label className="small">Category</label>
                    <input
                      className="input"
                      value={idsCheck.category}
                      onChange={(e) =>
                        setIdsCheck((p) => ({ ...p, category: e.target.value }))
                      }
                    />
                  </div>
                  <div className="rl-field">
                    <label className="small">Max Score</label>
                    <input
                      className="input"
                      type="number"
                      value={idsCheck.maxScore}
                      min={0}
                      max={100}
                      step={0.5}
                      onChange={(e) =>
                        setIdsCheck((p) => ({
                          ...p,
                          maxScore: parseFloat(e.target.value) || 0,
                        }))
                      }
                    />
                  </div>
                  <div className="rl-field">
                    <label className="small">Scoring</label>
                    <select
                      className="input"
                      value={idsCheck.scoringMode}
                      onChange={(e) =>
                        setIdsCheck((p) => ({
                          ...p,
                          scoringMode: e.target.value as "proportional" | "all_or_nothing",
                        }))
                      }
                    >
                      <option value="proportional">Proportional</option>
                      <option value="all_or_nothing">All-or-nothing</option>
                    </select>
                  </div>
                </div>
                <div className="rl-new-check-form__actions">
                  <button
                    className="btn-ghost"
                    onClick={() => {
                      setShowIdsCheckForm(false);
                      setEditingCheckId(null);
                      setIdsCheck({ ...BLANK_IDS_CHECK });
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    disabled={
                      (!idsCheck.idsFileId && !idsCheck.uploadFile) ||
                      createCheckMutation.isPending
                    }
                    onClick={addIdsCheck}
                  >
                    {createCheckMutation.isPending
                      ? "Saving..."
                      : editingCheckId !== null
                        ? "Save IDS Check"
                        : "Add IDS Check"}
                  </button>
                </div>
              </div>
            )}

            {/* Inline new/edit check form */}
            {showNewCheckForm && (
              <div className="rl-new-check-form">
                <div className="rl-new-check-form__title small">
                  {editingCheckId !== null ? "Edit check" : "New check"}
                </div>
                <div className="rl-new-check-form__grid">
                  <div className="rl-field">
                    <label className="small">Label *</label>
                    <input
                      className="input"
                      value={newCheck.label}
                      onChange={(e) => handleLabelChange(e.target.value)}
                      placeholder="e.g. Roof Pitch Check"
                    />
                  </div>
                  <div className="rl-field">
                    <label className="small">Key * <span style={{ color: "var(--gray-400)", fontWeight: 400 }}>(lowercase, underscores)</span></label>
                    <input
                      className="input"
                      value={newCheck.key}
                      onChange={(e) => setNewCheck((p) => ({ ...p, key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") }))}
                      placeholder="e.g. roof_pitch"
                    />
                  </div>
                  <div className="rl-field">
                    <label className="small">Category *</label>
                    <input
                      className="input"
                      value={newCheck.category}
                      onChange={(e) => setNewCheck((p) => ({ ...p, category: e.target.value }))}
                      placeholder="e.g. Roof"
                      list="rl-category-list"
                    />
                    <datalist id="rl-category-list">
                      {Array.from(new Set(fullLibrary.map((c) => c.category))).sort().map((cat) => (
                        <option key={cat} value={cat} />
                      ))}
                    </datalist>
                  </div>
                  <div className="rl-field">
                    <label className="small">Max Score</label>
                    <input
                      className="input"
                      type="number"
                      value={newCheck.maxScore}
                      min={0}
                      max={100}
                      step={0.5}
                      onChange={(e) => setNewCheck((p) => ({ ...p, maxScore: parseFloat(e.target.value) || 0 }))}
                    />
                  </div>
                  <div className="rl-field" style={{ gridColumn: "1 / -1" }}>
                    <label className="small">Description</label>
                    <input
                      className="input"
                      value={newCheck.description}
                      onChange={(e) => setNewCheck((p) => ({ ...p, description: e.target.value }))}
                      placeholder="What does this check evaluate?"
                    />
                  </div>
                  <div className="rl-field" style={{ gridColumn: "1 / -1", flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <input
                      type="checkbox"
                      id="rl-auto-gradable"
                      checked={newCheck.autoGradable}
                      onChange={(e) => setNewCheck((p) => ({ ...p, autoGradable: e.target.checked }))}
                    />
                    <label htmlFor="rl-auto-gradable" className="small" style={{ cursor: "pointer" }}>Auto-gradable</label>
                  </div>
                </div>
                {createCheckMutation.isError && (
                  <span className="rl-save-error">{(createCheckMutation.error as Error).message}</span>
                )}
                <div className="rl-new-check-form__actions">
                  <button className="btn-ghost" onClick={cancelNewCheck}>Cancel</button>
                  <button
                    disabled={!newCheckValid || createCheckMutation.isPending}
                    onClick={() => createCheckMutation.mutate(newCheck)}
                  >
                    {createCheckMutation.isPending
                      ? "Saving…"
                      : editingCheckId !== null ? "Save Check" : "Add to Library"}
                  </button>
                </div>
              </div>
            )}

            <div className="rl-library-filters">
              <input
                className="input"
                placeholder="Search checks…"
                value={checkSearch}
                onChange={(e) => setCheckSearch(e.target.value)}
              />
              <select value={filterCat} onChange={(e) => setFilterCat(e.target.value)}>
                {allCategories.map((cat) => (
                  <option key={cat} value={cat}>{cat === "all" ? "All categories" : cat}</option>
                ))}
              </select>
            </div>
            <div className="rl-library-list">
              {filteredLibrary.map((c) => {
                const selected = selectedKeys.has(c.key);
                const dbEntry = dbChecks.find((d) => d.key === c.key);
                return (
                  <div
                    key={c.key}
                    className={`rl-library-item${selected ? " rl-library-item--selected" : ""}`}
                    onClick={() => toggleLibraryCheck(c)}
                  >
                    <div className="rl-library-item__check">
                      <span className={`rl-library-item__checkbox${selected ? " is-checked" : ""}`}>
                        {selected ? "✓" : ""}
                      </span>
                    </div>
                    <div className="rl-library-item__info">
                      <span className="rl-library-item__label">{c.label}</span>
                      <span className="rl-library-item__desc">{c.description}</span>
                      {c.checkType === "parameter" && c.parameterConfig && (
                        <span className="rl-library-item__desc">
                          Parameter: {c.parameterConfig.paramName} ·{" "}
                          {groupsForElementTypes(c.parameterConfig.elementTypes).join(", ")}
                        </span>
                      )}
                      {c.checkType === "ids" && c.idsConfig && (
                        <span className="rl-library-item__desc">
                          IDS: {idsFileLabel(c.idsConfig.idsFileId)} ·{" "}
                          {c.idsConfig.scoringMode === "all_or_nothing" ? "all-or-nothing" : "proportional"}
                        </span>
                      )}
                      <div className="rl-library-item__meta">
                        <span className="rl-library-item__cat">{c.category}</span>
                        {c.checkType === "parameter" && <span className="ruleset-badge ruleset-badge--auto">parameter</span>}
                        {c.checkType === "ids" && <span className="ruleset-badge ruleset-badge--auto">IDS</span>}
                        {c.autoGradable && <span className="ruleset-badge ruleset-badge--auto">⚡ auto</span>}
                        <span className="ruleset-badge ruleset-badge--score">{c.maxScore} pt{c.maxScore !== 1 ? "s" : ""}</span>
                        {dbEntry && <span className="ruleset-badge ruleset-badge--custom">custom</span>}
                      </div>
                    </div>
                    {/* Edit / delete actions for custom (DB) checks only */}
                    {dbEntry && (
                      <div className="rl-library-item__actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          className="btn-ghost rl-library-action-btn"
                          title="Edit check"
                          onClick={() => startEditCheck(dbEntry)}
                        >✎</button>
                        <button
                          className="btn-ghost rl-library-action-btn rl-library-action-btn--danger"
                          title="Delete check"
                          disabled={deleteCheckMutation.isPending}
                          onClick={() => {
                            if (confirm(`Delete check "${c.label}"?`)) deleteCheckMutation.mutate(dbEntry.id);
                          }}
                        >✕</button>
                      </div>
                    )}
                  </div>
                );
              })}
              {filteredLibrary.length === 0 && (
                <p className="rl-empty-selection" style={{ padding: 12 }}>No checks match the filter.</p>
              )}
            </div>
          </div>
        </div>

        {/* Modal footer */}
        <div className="rl-modal__footer">
          {saveMutation.isError && (
            <span className="rl-save-error">Error: {(saveMutation.error as Error).message}</span>
          )}
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button
            disabled={!isValid || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? "Saving…" : initial ? "Save Changes" : "Create Ruleset"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// RulesetsPage
// ─────────────────────────────────────────────────────────────────────────────

export default function RulesetsPage() {
  const qc = useQueryClient();
  const { activeUseCase, isLoading: useCaseLoading } = useUseCase();
  const [filterTag, setFilterTag] = useState<string>("all");
  const [filterMode, setFilterMode] = useState<"all" | "active" | "inactive">("all");
  const [showModal, setShowModal] = useState(false);
  const [editingRuleset, setEditingRuleset] = useState<CustomRulesetOut | undefined>(undefined);

  const { data: builtinRulesets = [], isLoading: builtinLoading } = useQuery({
    queryKey: ["builtin-rulesets"],
    queryFn: () => api.listBuiltinRulesets(),
  });

  const allTags = useMemo(
    () => Array.from(new Set(builtinRulesets.flatMap((r) => r.tags))).sort(),
    [builtinRulesets]
  );

  // Ruleset selection lives on the active Usecase (backend), not localStorage,
  // so switching Usecases switches which rulesets/checks are active.
  const activeIds = useMemo(
    () => new Set(activeUseCase?.active_ruleset_ids ?? []),
    [activeUseCase?.active_ruleset_ids]
  );
  const disabledChecks = useMemo(
    () => toDisabledChecksMap(activeUseCase?.disabled_check_keys ?? {}),
    [activeUseCase?.disabled_check_keys]
  );
  const assignmentOverrides = useMemo(() => {
    const raw = activeUseCase?.assignment_ruleset_overrides ?? {};
    return Object.fromEntries(Object.entries(raw).map(([a, k]) => [Number(a), k]));
  }, [activeUseCase?.assignment_ruleset_overrides]);

  const updateUseCaseMutation = useMutation({
    mutationFn: (payload: Partial<{
      active_ruleset_ids: string[];
      disabled_check_keys: Record<string, string[]>;
      assignment_ruleset_overrides: Record<string, string>;
    }>) => api.updateUseCase(activeUseCase!.id, payload),
    onSuccess: (updated) => {
      qc.setQueryData(["use-case", updated.id], updated);
      qc.invalidateQueries({ queryKey: ["use-cases"] });
    },
  });

  function handleAssignChange(rulesetKey: string, assignment: number | null) {
    // Remove any existing mapping to this ruleset key
    const next: Record<string, string> = {};
    for (const [a, k] of Object.entries(assignmentOverrides)) {
      if (k !== rulesetKey) next[a] = k;
    }
    // Add new mapping if not "unassign"
    if (assignment !== null) next[String(assignment)] = rulesetKey;
    updateUseCaseMutation.mutate({ assignment_ruleset_overrides: next });
  }

  // Fetch custom rulesets from backend
  const { data: customRulesets = [], isLoading: customLoading } = useQuery({
    queryKey: ["custom-rulesets"],
    queryFn: () => api.listCustomRulesets(),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.deleteCustomRuleset(id),
    onSuccess: (_data, id) => {
      // also clean up active / disabled state for this ruleset
      const key = `custom-${id}`;
      const nextActive = new Set(activeIds);
      nextActive.delete(key);
      const nextDisabled = { ...disabledChecks };
      delete nextDisabled[key];
      updateUseCaseMutation.mutate({
        active_ruleset_ids: [...nextActive],
        disabled_check_keys: fromDisabledChecksMap(nextDisabled),
      });
      qc.invalidateQueries({ queryKey: ["custom-rulesets"] });
    },
  });

  function toggle(id: string) {
    const next = new Set(activeIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    updateUseCaseMutation.mutate({ active_ruleset_ids: [...next] });
  }

  function toggleCheck(rulesetId: string, checkKey: string) {
    const next = { ...disabledChecks };
    const set = new Set(next[rulesetId] ?? []);
    if (set.has(checkKey)) set.delete(checkKey);
    else set.add(checkKey);
    next[rulesetId] = set;
    updateUseCaseMutation.mutate({ disabled_check_keys: fromDisabledChecksMap(next) });
  }

  function openCreate() {
    setEditingRuleset(undefined);
    setShowModal(true);
  }

  function openEdit(r: CustomRulesetOut) {
    setEditingRuleset(r);
    setShowModal(true);
  }

  function handleDelete(r: CustomRulesetOut) {
    if (confirm(`Delete ruleset "${r.name}"? This cannot be undone.`)) {
      deleteMutation.mutate(r.id);
    }
  }

  const filtered = builtinRulesets.filter((r) => {
    if (filterTag !== "all" && !r.tags.includes(filterTag)) return false;
    if (filterMode === "active" && !activeIds.has(r.id)) return false;
    if (filterMode === "inactive" && activeIds.has(r.id)) return false;
    return true;
  });

  const filteredCustom = customRulesets.filter((r) => {
    const key = `custom-${r.id}`;
    if (filterMode === "active" && !activeIds.has(key)) return false;
    if (filterMode === "inactive" && activeIds.has(key)) return false;
    return true;
  });

  const activeCount = activeIds.size;

  if (useCaseLoading) return <div className="card">Loading…</div>;
  if (!activeUseCase) {
    return (
      <div>
        <h1 className="page-title">Ruleset Catalog</h1>
        <div className="card" style={{ textAlign: "center", padding: 40 }}>
          <p>No use case selected.</p>
          <p className="small" style={{ color: "var(--gray-400)", marginBottom: 16 }}>
            Start or resume a Teaching or Research use case from the Dashboard, then continue to
            Define Rulesets from there.
          </p>
          <Link to="/" className="btn">Go to Dashboard</Link>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Page header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Ruleset Catalog</h1>
          <p className="page-subtitle">
            Select which check collections are active. Active rulesets appear on the{" "}
            <Link to="/">Dashboard</Link> and drive the evaluation workflow.
          </p>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <button onClick={openCreate}>+ New Ruleset</button>
          <div className="ruleset-status-badge">
            <span className="ruleset-status-badge__count">{activeCount}</span>
            <span className="ruleset-status-badge__label">active</span>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="card ruleset-filters">
        <div className="ruleset-filters__row">
          <div>
            <label className="small">Filter by tag</label>
            <select
              value={filterTag}
              onChange={(e) => setFilterTag(e.target.value)}
            >
              <option value="all">All tags</option>
              {allTags.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="small">Show</label>
            <select
              value={filterMode}
              onChange={(e) => setFilterMode(e.target.value as typeof filterMode)}
            >
              <option value="all">All rulesets</option>
              <option value="active">Active only</option>
              <option value="inactive">Inactive only</option>
            </select>
          </div>
          <button
            className="btn-ghost"
            style={{ alignSelf: "flex-end" }}
            onClick={() => {
              setFilterTag("all");
              setFilterMode("all");
            }}
          >
            Reset
          </button>
        </div>
      </div>

      {/* Built-in catalog grid */}
      {filtered.length === 0 && filteredCustom.length === 0 ? (
        <div className="card" style={{ textAlign: "center", color: "var(--gray-400)", padding: "40px" }}>
          No rulesets match the current filter.
        </div>
      ) : (
        <div className="ruleset-catalog">
          {filtered.map((r) => (
            <RulesetCard
              key={r.id}
              ruleset={r}
              active={activeIds.has(r.id)}
              onToggle={() => toggle(r.id)}
              disabledCheckKeys={disabledChecks[r.id] ?? new Set()}
              onToggleCheck={(key) => toggleCheck(r.id, key)}
            />
          ))}
          {builtinLoading && (
            <div className="card" style={{ color: "var(--gray-400)", padding: "24px", textAlign: "center" }}>
              Loading built-in rulesets...
            </div>
          )}
          {customLoading && (
            <div className="card" style={{ color: "var(--gray-400)", padding: "24px", textAlign: "center" }}>
              Loading custom rulesets…
            </div>
          )}
          {filteredCustom.map((r) => {
            const key = `custom-${r.id}`;
            const assignedTo = Object.entries(assignmentOverrides).find(([, k]) => k === key)?.[0];
            return (
              <CustomRulesetCard
                key={key}
                ruleset={r}
                active={activeIds.has(key)}
                onToggle={() => toggle(key)}
                disabledCheckKeys={disabledChecks[key] ?? new Set()}
                onToggleCheck={(ck) => toggleCheck(key, ck)}
                onEdit={() => openEdit(r)}
                onDelete={() => handleDelete(r)}
                assignedTo={assignedTo ? Number(assignedTo) : null}
                onAssignChange={(a) => handleAssignChange(key, a)}
              />
            );
          })}
        </div>
      )}

      {/* Create / Edit modal */}
      {showModal && (
        <CreateRulesetModal
          initial={editingRuleset}
          builtinRulesets={builtinRulesets}
          onClose={() => setShowModal(false)}
          onSaved={() => setShowModal(false)}
        />
      )}
    </div>
  );
}
