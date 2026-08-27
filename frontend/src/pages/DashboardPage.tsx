import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, type UseCase } from "../lib/api";
import { UseCaseWizardModal } from "../components/UseCaseWizardModal";
import { useUseCase, stepsForKind } from "../state/UseCaseContext";

function UseCaseCard({
  useCase,
  onResume,
  onDelete,
}: {
  useCase: UseCase;
  onResume: () => void;
  onDelete: () => void;
}) {
  const steps = stepsForKind(useCase.kind);
  const stepIndex = steps.findIndex((s) => s.key === useCase.current_step);
  const stepLabel = stepIndex >= 0 ? steps[stepIndex].label : useCase.current_step;

  return (
    <div className="uc-card">
      <div className="uc-card__header">
        <span className={`pipeline-kind-badge pipeline-kind-badge--${useCase.kind}`}>
          {useCase.kind === "teaching" ? "Teaching" : "Research"}
        </span>
        <button className="btn-ghost uc-card__delete" title="Delete use case" onClick={onDelete}>✕</button>
      </div>
      <div className="uc-card__name">{useCase.name}</div>
      <div className="small" style={{ color: "var(--gray-400)" }}>
        {useCase.semester ?? "No semester set"} · {useCase.dataset_count} dataset{useCase.dataset_count === 1 ? "" : "s"}
      </div>
      <div className="uc-card__step small">
        Step {stepIndex >= 0 ? stepIndex + 1 : "?"} of {steps.length}: {stepLabel}
      </div>
      <button className="uc-card__resume" onClick={onResume}>Resume →</button>
    </div>
  );
}

export function DashboardPage() {
  const q = useQuery({ queryKey: ["health"], queryFn: api.health });
  const { data: rulesets = [] } = useQuery({
    queryKey: ["builtin-rulesets"],
    queryFn: api.listBuiltinRulesets,
  });

  const qc = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { activeUseCase, setActiveUseCaseId } = useUseCase();

  const activeIds = useMemo(
    () => new Set(activeUseCase?.active_ruleset_ids ?? []),
    [activeUseCase?.active_ruleset_ids]
  );
  const activeRulesets = rulesets.filter((r) => activeIds.has(r.id));

  const { data: useCases = [], isLoading: useCasesLoading } = useQuery({
    queryKey: ["use-cases"],
    queryFn: () => api.listUseCases(),
  });

  const [showWizard, setShowWizard] = useState(false);
  const [editingUseCase, setEditingUseCase] = useState<UseCase | undefined>(undefined);

  // Deep link from the sidebar's "Define Assignments" step: /?editUseCase=<id>
  useEffect(() => {
    const editId = searchParams.get("editUseCase");
    if (!editId || useCasesLoading) return;
    const found = useCases.find((u) => u.id === Number(editId));
    if (found) {
      setEditingUseCase(found);
      setShowWizard(true);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("editUseCase");
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useCasesLoading]);

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.deleteUseCase(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["use-cases"] }),
  });

  function resume(useCase: UseCase) {
    setActiveUseCaseId(useCase.id);
    const steps = stepsForKind(useCase.kind);
    const step = steps.find((s) => s.key === useCase.current_step) ?? steps[0];
    if (step.key === "define_assignments") {
      setEditingUseCase(useCase);
      setShowWizard(true);
      return;
    }
    const params = new URLSearchParams({ useCaseId: String(useCase.id), mode: useCase.kind });
    if (useCase.semester) params.set("semester", useCase.semester);
    navigate(`${step.route}?${params}`);
  }

  return (
    <div>
      <h1>Dashboard</h1>

      <div className="card">
        <div className="dashboard-rulesets-header">
          <div>
            <div className="dashboard-rulesets-title">Your Use Cases</div>
            <div className="small">Start or resume a guided Teaching or Research pipeline.</div>
          </div>
          <button onClick={() => { setEditingUseCase(undefined); setShowWizard(true); }}>
            + Start New Use Case
          </button>
        </div>
        {useCasesLoading && <div className="small" style={{ marginTop: 8 }}>Loading…</div>}
        {!useCasesLoading && useCases.length === 0 && (
          <div className="small" style={{ color: "var(--gray-400)", marginTop: 8 }}>
            No use cases yet — start one to get a guided path through import, rulesets, evaluation and results.
          </div>
        )}
        {useCases.length > 0 && (
          <div className="uc-card-grid">
            {useCases.map((uc) => (
              <UseCaseCard
                key={uc.id}
                useCase={uc}
                onResume={() => resume(uc)}
                onDelete={() => {
                  if (confirm(`Delete use case "${uc.name}"? Its uploaded datasets are kept but unlinked.`)) {
                    deleteMutation.mutate(uc.id);
                  }
                }}
              />
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="dashboard-rulesets-title" style={{ marginBottom: 10 }}>Quick Actions</div>
        <div className="row" style={{ gap: 15 }}>
          <Link to="/imports" className="btn">Import Data</Link>
          <Link to="/viewer" className="btn">Open IFC Viewer</Link>
        </div>
      </div>

      <div className="card">
        <div>API Health: {q.isLoading ? "…" : q.isError ? q.error.message : q.data?.status}</div>
        <div className="small">Backend: {import.meta.env.VITE_API_BASE_URL}</div>
      </div>

      <div className="card">
        <div className="dashboard-rulesets-header">
          <div>
            <div className="dashboard-rulesets-title">Active Rulesets</div>
            {activeUseCase ? (
              <div className="small">
                {activeRulesets.length} of {rulesets.length} rulesets enabled for{" "}
                <strong>{activeUseCase.name}</strong> —{" "}
                <Link to="/rulesets">manage in catalog →</Link>
              </div>
            ) : (
              <div className="small">Resume a use case to see its active rulesets.</div>
            )}
          </div>
        </div>
        {!activeUseCase ? (
          <div className="small" style={{ color: "var(--gray-400)", marginTop: 8 }}>
            No use case active. Resume one above to manage its rulesets.
          </div>
        ) : activeRulesets.length === 0 ? (
          <div className="small" style={{ color: "var(--gray-400)", marginTop: 8 }}>
            No rulesets active. <Link to="/rulesets">Select rulesets →</Link>
          </div>
        ) : (
          <div className="dashboard-ruleset-list">
            {activeRulesets.map((r) => (
              <Link key={r.id} to="/rulesets" className="dashboard-ruleset-item">
                <div className="dashboard-ruleset-item__name">{r.name}</div>
                <div className="dashboard-ruleset-item__meta">
                  {r.checks.length} checks · {r.checks.reduce((s, c) => s + c.maxScore, 0)} pts
                </div>
                <div className="dashboard-ruleset-item__tags">
                  {r.tags.map((t) => (
                    <span key={t} className="ruleset-tag ruleset-tag--sm">{t}</span>
                  ))}
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      {showWizard && (
        <UseCaseWizardModal
          initial={editingUseCase}
          onClose={() => { setShowWizard(false); setEditingUseCase(undefined); }}
        />
      )}
    </div>
  );
}
