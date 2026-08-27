import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useUseCase, stepsForKind } from "../state/UseCaseContext";

export function PipelineSidebar() {
  const { activeUseCase, setActiveUseCaseId } = useUseCase();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const stepMutation = useMutation({
    mutationFn: (stepKey: string) =>
      api.updateUseCase(activeUseCase!.id, { current_step: stepKey }),
    onSuccess: (updated) => {
      qc.setQueryData(["use-case", updated.id], updated);
      qc.invalidateQueries({ queryKey: ["use-cases"] });
    },
  });

  if (!activeUseCase) return null;

  const steps = stepsForKind(activeUseCase.kind);

  function goToStep(stepKey: string, route: string) {
    if (stepKey === "define_assignments") {
      navigate(`/?editUseCase=${activeUseCase!.id}`);
      return;
    }
    stepMutation.mutate(stepKey);
    const params = new URLSearchParams({ useCaseId: String(activeUseCase!.id), mode: activeUseCase!.kind });
    if (activeUseCase!.semester) params.set("semester", activeUseCase!.semester);
    navigate(`${route}?${params}`);
  }

  return (
    <aside className="pipeline-sidebar">
      <div className="pipeline-sidebar__header">
        <span className={`pipeline-kind-badge pipeline-kind-badge--${activeUseCase.kind}`}>
          {activeUseCase.kind === "teaching" ? "Teaching" : "Research"}
        </span>
        <div className="pipeline-sidebar__name">{activeUseCase.name}</div>
        {activeUseCase.semester && (
          <div className="small" style={{ color: "var(--gray-400)" }}>{activeUseCase.semester}</div>
        )}
      </div>

      <ol className="pipeline-steps">
        {steps.map((step, i) => {
          const isActive = step.key === activeUseCase.current_step;
          return (
            <li key={step.key}>
              <button
                type="button"
                className={`pipeline-step${isActive ? " pipeline-step--active" : ""}`}
                onClick={() => goToStep(step.key, step.route)}
              >
                <span className="pipeline-step__index">{i + 1}</span>
                <span className="pipeline-step__label">{step.label}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="pipeline-sidebar__datasets">
        <div className="pipeline-sidebar__datasets-label">
          Datasets ({activeUseCase.dataset_count})
        </div>
        {activeUseCase.import_runs.length === 0 ? (
          <div className="small" style={{ color: "var(--gray-400)" }}>None uploaded yet.</div>
        ) : (
          <ul className="pipeline-dataset-list">
            {activeUseCase.import_runs.map((run) => (
              <li key={run.id} className="pipeline-dataset-item" title={run.filename}>
                <span className="pipeline-dataset-item__kind">{run.kind}</span>
                <span className="pipeline-dataset-item__meta">
                  {run.dataset_code ?? run.semester ?? new Date(run.created_at).toLocaleDateString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <button
        type="button"
        className="btn-ghost pipeline-sidebar__switch"
        onClick={() => {
          setActiveUseCaseId(null);
          navigate("/");
        }}
      >
        ← Switch use case
      </button>
    </aside>
  );
}
