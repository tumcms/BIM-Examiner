import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type UseCase, type UseCaseKind } from "../lib/api";
import { useUseCase, stepsForKind } from "../state/UseCaseContext";

const ASSIGNMENT_OPTIONS = [1, 2, 3];

export function UseCaseWizardModal({
  initial,
  onClose,
}: {
  initial?: UseCase;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { setActiveUseCaseId } = useUseCase();

  const [screen, setScreen] = useState<"kind" | "details">(initial ? "details" : "kind");
  const [kind, setKind] = useState<UseCaseKind>(initial?.kind ?? "teaching");
  const [name, setName] = useState(initial?.name ?? "");
  const [semester, setSemester] = useState(initial?.semester ?? "");
  const [assignmentNumbers, setAssignmentNumbers] = useState<Set<number>>(
    new Set(initial?.assignment_numbers?.length ? initial.assignment_numbers : ASSIGNMENT_OPTIONS)
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: name.trim(),
        semester: semester.trim() || null,
        assignment_numbers: kind === "teaching" ? [...assignmentNumbers].sort() : [],
      };
      let useCase = initial
        ? await api.updateUseCase(initial.id, payload)
        : await api.createUseCase({ kind, ...payload });

      // "Define Assignments" only exists as this modal — completing it (whether via
      // first creation or via a later edit) advances the pipeline to the next step.
      if (useCase.current_step === "define_assignments") {
        const steps = stepsForKind(useCase.kind);
        const nextStep = steps[1] ?? steps[0];
        useCase = await api.updateUseCase(useCase.id, { current_step: nextStep.key });
      }
      return useCase;
    },
    onSuccess: (useCase) => {
      qc.invalidateQueries({ queryKey: ["use-cases"] });
      qc.setQueryData(["use-case", useCase.id], useCase);
      setActiveUseCaseId(useCase.id);
      onClose();
      const steps = stepsForKind(useCase.kind);
      const step = steps.find((s) => s.key === useCase.current_step) ?? steps[0];
      const params = new URLSearchParams({ useCaseId: String(useCase.id), mode: useCase.kind });
      if (useCase.semester) params.set("semester", useCase.semester);
      navigate(`${step.route}?${params}`);
    },
  });

  function toggleAssignment(n: number) {
    setAssignmentNumbers((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  }

  const isValid = name.trim().length > 0 && (kind !== "teaching" || assignmentNumbers.size > 0);

  return (
    <div className="uc-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="uc-modal" role="dialog" aria-modal="true" aria-label="Start a use case">
        <div className="uc-modal__header">
          <h2 className="uc-modal__title">
            {initial ? "Edit Use Case" : "Start a New Use Case"}
          </h2>
          <button className="btn-ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {screen === "kind" && (
          <div className="uc-modal__body">
            <p className="small" style={{ marginBottom: 12 }}>
              What are you setting up?
            </p>
            <div className="uc-kind-cards">
              <button
                type="button"
                className={`uc-kind-card${kind === "teaching" ? " is-selected" : ""}`}
                onClick={() => setKind("teaching")}
              >
                <div className="uc-kind-card__title">Teaching</div>
                <div className="uc-kind-card__desc">
                  Grade a course's assignments end-to-end: define assignments, upload
                  submissions, define rulesets, evaluate, and export results.
                </div>
              </button>
              <button
                type="button"
                className={`uc-kind-card${kind === "research" ? " is-selected" : ""}`}
                onClick={() => setKind("research")}
              >
                <div className="uc-kind-card__title">Research</div>
                <div className="uc-kind-card__desc">
                  Analyse a research IFC dataset: upload models, define rulesets,
                  evaluate, and export results.
                </div>
              </button>
            </div>
            <div className="uc-modal__footer">
              <button className="btn-ghost" onClick={onClose}>Cancel</button>
              <button onClick={() => setScreen("details")}>Next →</button>
            </div>
          </div>
        )}

        {screen === "details" && (
          <div className="uc-modal__body">
            <div className="rl-field">
              <label className="small">Name *</label>
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={kind === "teaching" ? "e.g. WS2526 BIM Modeling" : "e.g. Facade Detail Dataset"}
                autoFocus
              />
            </div>
            <div className="rl-field">
              <label className="small">Semester (optional)</label>
              <input
                className="input"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                placeholder="e.g. WS2526"
              />
            </div>
            {kind === "teaching" && (
              <div className="rl-field">
                <label className="small">Assignments covered</label>
                <div className="uc-assignment-chips">
                  {ASSIGNMENT_OPTIONS.map((n) => (
                    <label key={n} className="uc-assignment-chip">
                      <input
                        type="checkbox"
                        checked={assignmentNumbers.has(n)}
                        onChange={() => toggleAssignment(n)}
                      />
                      Assignment {n}
                    </label>
                  ))}
                </div>
              </div>
            )}
            {saveMutation.isError && (
              <span className="rl-save-error">{(saveMutation.error as Error).message}</span>
            )}
            <div className="uc-modal__footer">
              {!initial && <button className="btn-ghost" onClick={() => setScreen("kind")}>← Back</button>}
              <button className="btn-ghost" onClick={onClose}>Cancel</button>
              <button disabled={!isValid || saveMutation.isPending} onClick={() => saveMutation.mutate()}>
                {saveMutation.isPending ? "Saving…" : initial ? "Save Changes" : "Start Use Case"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
