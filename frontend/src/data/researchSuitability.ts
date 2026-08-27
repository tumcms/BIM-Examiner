export const RESEARCH_SUITABILITY_OPTIONS = [
  { value: "suitable", label: "Suitable" },
  { value: "potentially_suitable", label: "Potentially suitable" },
  { value: "needs_manual_review", label: "Needs manual review" },
  { value: "unsuitable", label: "Unsuitable" },
] as const;

export const RESEARCH_REASON_OPTIONS = [
  { value: "no_reason", label: "No reason code" },
  { value: "missing_ifc", label: "Missing IFC" },
  { value: "invalid_or_unreadable_ifc", label: "Invalid or unreadable IFC" },
  { value: "incomplete_model", label: "Incomplete model" },
  { value: "missing_required_data", label: "Missing required data" },
  { value: "quality_issues", label: "Quality issues" },
  { value: "duplicate_or_test_submission", label: "Duplicate or test submission" },
  { value: "privacy_or_identification_issue", label: "Privacy or identification issue" },
  { value: "out_of_scope", label: "Out of scope" },
  { value: "other", label: "Other" },
] as const;

export type ResearchSuitability = typeof RESEARCH_SUITABILITY_OPTIONS[number]["value"];
export type ResearchReasonCode = typeof RESEARCH_REASON_OPTIONS[number]["value"];

export function researchSuitabilityLabel(value?: string | null): string {
  return RESEARCH_SUITABILITY_OPTIONS.find((opt) => opt.value === value)?.label ?? "Not labeled";
}

export function researchReasonLabel(value?: string | null): string {
  return RESEARCH_REASON_OPTIONS.find((opt) => opt.value === value)?.label ?? "No reason code";
}
