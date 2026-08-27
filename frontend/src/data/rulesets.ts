export type CheckItem = {
  key: string;
  label: string;
  description: string;
  category: string;
  autoGradable: boolean;
  maxScore: number;
  checkType?: "manual" | "parameter" | "ids";
  parameterConfig?: {
    paramName: string;
    elementTypes: string[];
  };
  idsConfig?: {
    idsFileId: number;
    scoringMode: "proportional" | "all_or_nothing";
  };
};

export type Ruleset = {
  id: string;
  name: string;
  description: string;
  assignmentNo?: number | null;
  tags: string[];
  checks: CheckItem[];
  version?: number;
  versionTag?: string;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  source?: "builtin" | "custom";
};

export type CheckLibraryEntry = CheckItem & { rulesetIds: string[] };

export const ASSIGNMENT_RULESET_IDS: Record<1 | 2 | 3, string> = {
  1: "assignment-1-ifc-modeling",
  2: "assignment-2-bcf-checks",
  3: "assignment-3-rendering",
};

export const DEFAULT_ACTIVE_RULESET_IDS = Object.values(ASSIGNMENT_RULESET_IDS);

/** Converts the UseCase's `disabled_check_keys` (JSON-friendly string[] map) into the
 *  Set-based shape the ruleset UI and evaluation snapshot builder work with. */
export function toDisabledChecksMap(
  map: Record<string, string[]>
): Record<string, Set<string>> {
  return Object.fromEntries(
    Object.entries(map).map(([k, v]) => [k, new Set(v)])
  );
}

/** Converts the Set-based disabled-checks shape back into the JSON-friendly form
 *  stored on the UseCase. */
export function fromDisabledChecksMap(
  map: Record<string, Set<string>>
): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(map).map(([k, v]) => [k, [...v]])
  );
}

export function buildCheckLibrary(rulesets: Ruleset[]): CheckLibraryEntry[] {
  const map = new Map<string, CheckLibraryEntry>();
  for (const ruleset of rulesets) {
    for (const check of ruleset.checks) {
      if (map.has(check.key)) {
        map.get(check.key)!.rulesetIds.push(ruleset.id);
      } else {
        map.set(check.key, { ...check, rulesetIds: [ruleset.id] });
      }
    }
  }
  return [...map.values()];
}
