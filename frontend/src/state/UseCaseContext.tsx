import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type UseCase, type UseCaseKind } from "../lib/api";

const STORAGE_KEY = "bim-examiner:active-use-case-id";

export type PipelineStep = {
  key: string;
  label: string;
  route: string;
};

export const TEACHING_STEPS: PipelineStep[] = [
  { key: "define_assignments", label: "Define Assignments", route: "/" },
  { key: "upload_data", label: "Upload Data", route: "/imports" },
  { key: "define_rulesets", label: "Define Rulesets", route: "/rulesets" },
  { key: "evaluate", label: "Evaluate", route: "/evaluate" },
  { key: "results", label: "Results", route: "/results" },
];

export const RESEARCH_STEPS: PipelineStep[] = [
  { key: "upload_data", label: "Upload Data", route: "/imports" },
  { key: "define_rulesets", label: "Define Rulesets", route: "/rulesets" },
  { key: "evaluate", label: "Evaluate", route: "/evaluate" },
  { key: "results", label: "Results", route: "/results" },
];

export function stepsForKind(kind: UseCaseKind): PipelineStep[] {
  return kind === "teaching" ? TEACHING_STEPS : RESEARCH_STEPS;
}

function readStoredId(): number | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  const id = raw ? Number(raw) : NaN;
  return Number.isFinite(id) ? id : null;
}

type UseCaseContextValue = {
  activeUseCaseId: number | null;
  activeUseCase: UseCase | undefined;
  isLoading: boolean;
  setActiveUseCaseId: (id: number | null) => void;
};

const UseCaseContext = createContext<UseCaseContextValue | undefined>(undefined);

export function UseCaseProvider({ children }: { children: ReactNode }) {
  const [activeUseCaseId, setActiveUseCaseIdState] = useState<number | null>(readStoredId);
  const qc = useQueryClient();

  const setActiveUseCaseId = useCallback((id: number | null) => {
    setActiveUseCaseIdState(id);
    if (id) localStorage.setItem(STORAGE_KEY, String(id));
    else localStorage.removeItem(STORAGE_KEY);
  }, []);

  const query = useQuery({
    queryKey: ["use-case", activeUseCaseId],
    queryFn: () => api.getUseCase(activeUseCaseId!),
    enabled: activeUseCaseId != null,
    retry: false,
  });

  // If the active use case was deleted elsewhere, drop the stale pointer.
  useEffect(() => {
    if (query.isError && activeUseCaseId != null) {
      qc.removeQueries({ queryKey: ["use-case", activeUseCaseId] });
      // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing localStorage pointer to a failed fetch, not derivable render state
      setActiveUseCaseId(null);
    }
  }, [query.isError, activeUseCaseId, qc, setActiveUseCaseId]);

  const value = useMemo<UseCaseContextValue>(
    () => ({
      activeUseCaseId,
      activeUseCase: query.data,
      isLoading: query.isLoading,
      setActiveUseCaseId,
    }),
    [activeUseCaseId, query.data, query.isLoading, setActiveUseCaseId]
  );

  return <UseCaseContext.Provider value={value}>{children}</UseCaseContext.Provider>;
}

export function useUseCase(): UseCaseContextValue {
  const ctx = useContext(UseCaseContext);
  if (!ctx) throw new Error("useUseCase must be used within a UseCaseProvider");
  return ctx;
}
