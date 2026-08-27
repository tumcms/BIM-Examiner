const BASE = import.meta.env.VITE_API_BASE_URL as string;

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${res.status} ${res.statusText} ${text}`.trim());
  }
  // 204 etc.
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export type Student = {
  id: number;
  matriculation_id?: string | null;
  full_name: string;
  email?: string | null;
  semester?: string | null;
  import_run_id?: number | null;
  use_case_id?: number | null;
};

export type ImportRun = {
  id: number;
  kind: string;
  assignment_no?: number | null;
  semester?: string | null;
  dataset_code?: string | null;
  filename: string;
  status: string;
  log_text?: string | null;
  student_count: number;
  created_at: string;
  updated_at: string;
};

export type UseCaseKind = "teaching" | "research";

export type UseCase = {
  id: number;
  kind: UseCaseKind;
  name: string;
  semester?: string | null;
  assignment_numbers: number[];
  current_step: string;
  active_ruleset_ids: string[];
  disabled_check_keys: Record<string, string[]>;
  assignment_ruleset_overrides: Record<string, string>;
  import_runs: ImportRun[];
  dataset_count: number;
  created_at: string;
  updated_at: string;
};

export type Submission = {
  id: number;
  assignment_no: number;
  student_id: number;
  submission_id?: string | null;
  original_archive_path?: string | null;
  extracted_dir?: string | null;
  ifc_path?: string | null;
  bcfzip_path?: string | null;
  render_interior_path?: string | null;
  render_exterior_path?: string | null;
  render_overview_path?: string | null;
  index_meta: Record<string, any>;
  created_at: string;
  updated_at: string;
};

export type Evaluation = {
  id: number;
  assignment_no: number;
  student_id: number;
  data: Record<string, number>;
  ruleset_snapshot: RulesetSnapshot;
  total_score: number;
  research_suitability?: string | null;
  research_reason_code?: string | null;
  comment?: string | null;
  created_at: string;
  updated_at: string;
};

export type IfcSpace = {
  guid: string;
  name: string;
  description: string;
  area: number;
  has_area: boolean;
  has_meaningful_name: boolean;
};

export type ObjectCategory = {
  key: string;
  label: string;
  instances: number;
  type_names: string[];
  type_count: number;
  min_types: number;
  passes: boolean;
};

export type IfcAnalysis = {
  project_name: string;
  ifc_version: string;
  products: Record<string, number>;
  spaces: IfcSpace[];
  storeys: { guid: string; name: string; elevation: number }[];
  spatial_breakdown: object;
  object_categories: ObjectCategory[];
};

export type AutoGradeResult = {
  ifc_schema: number;
  spatial_breakdown: number;
  room_setup: number;
  room_areas: number;
  obj_types: number;
  wall_types: number;
  notes?: Record<string, string>;
};

export type BulkIfcAutoGradeResult = {
  status: string;
  message: string;
  assignment_no: number;
  models_analyzed: number;
  ifc_files: number;
  evaluations_updated: number;
  file_size_mb: { min: number; max: number } | null;
  conversion_time_s: { min: number; max: number };
  cached_load_time_s?: { min: number; max: number };
  average_conversion_time_s: number;
  grading_time_s: { min: number; max: number };
  average_grading_time_s: number;
  average_size_reduction_percent: number;
  cache_hits: number;
  conversion_failures: number;
  cache_warmup_enqueued?: number;
  cache_warmup_status?: "queued" | "already_warm" | string;
  failures: { submission_id: number; stage: string; message: string }[];
};

export type RegradeUseCaseResult = {
  status: string;
  message: string;
  use_case_id: number;
  assignment_no: number;
  students_total: number;
  evaluations_updated: number;
  batch_tag?: string;
  failures: { submission_id: number; stage: string; message: string }[];
};

export type BcfTopic = {
  id: string;
  title: string;
  description: string;
  author: string;
  modified_author: string;
  ifc_guids: string[];
  has_snapshot: boolean;
  is_duplicate: boolean;
  parse_error?: string;
};

export type BcfAutoGradeResult = {
  door_clearance_guid: number;
  window_ratio_guid: number;
  space_access_guid: number;
  space_area_guid: number;
  property_set_guid: number;
  missing_identification: boolean;
  details: Record<string, { expected_guid: string | null; found_guids: string[]; matched: boolean }>;
};

export type ParameterCheckRequest = {
  param_name: string;
  element_types?: string[];
};

export type ParameterElementResult = {
  guid: string | null;
  ifc_type: string;
  name: string;
  value: string | null;
  passes: boolean;
};

export type ParameterCheckResult = {
  param_name: string;
  element_types: string[];
  summary: {
    total: number;
    with_param: number;
    missing_param: number;
    pass_rate: number;
  };
  elements: ParameterElementResult[];
};

export type ParameterCheckConfig = {
  paramName: string;
  elementTypes: string[];
};

export type EvaluationSummary = {
  id: number;
  assignment_no: number;
  student_id: number;
  data: Record<string, number>;
  ruleset_snapshot: RulesetSnapshot;
  total_score: number;
  research_suitability?: string | null;
  research_reason_code?: string | null;
  comment?: string | null;
  created_at: string;
  updated_at: string;
  student: {
    id: number;
    full_name: string;
    matriculation_id?: string | null;
    email?: string | null;
    use_case_id?: number | null;
    use_case_name?: string | null;
  };
  submission?: {
    id: number;
    assignment_no: number;
    ifc_path?: string | null;
    bcfzip_path?: string | null;
    model_file?: string | null;
    model_file_size_mb?: number | null;
    first_conversion_s?: number | null;
    cached_load_s?: number | null;
    grading_time_s?: number | null;
    ifc_schema?: string | null;
    dataset_code?: string | null;
    xkt_size_mb?: number | null;
    size_reduction_percent?: number | null;
  } | null;
};

export type MetricsGroupBy = "semester" | "dataset" | "use_case";

export type XktMetricsReportRow = {
  group: string;
  ifc_files_submitted: number;
  models_successfully_converted: number;
  models_failed: number;
  models_never_attempted: number;
  file_size_range_mb: { min: number | null; max: number | null };
  total_conversion_time_s: number;
  mean_conversion_time_per_model_s: number | null;
  median_conversion_time_per_model_s: number | null;
  p95_conversion_time_per_model_s: number | null;
  size_reduction_percent_mean: number | null;
  cache_hits_on_repeat_loads: number;
  cache_warm_up_entries_queued: number;
};

export type XktMetricDetailRow = {
  group: string;
  submission_id: number;
  student_id: number;
  student_name: string;
  matriculation_id?: string | null;
  model_file: string;
  ifc_size_mb: number | null;
  xkt_size_mb: number | null;
  conversion_time_s: number | null;
};

export type XktMetricDetailGroup = {
  group: string;
  rows: XktMetricDetailRow[];
};

export type GradingMetricsReportRow = {
  group: string;
  ifc_files_submitted: number;
  models_graded: number;
  total_grading_time_s: number;
  mean_grading_time_per_model_s: number | null;
  median_grading_time_per_model_s: number | null;
  p95_grading_time_per_model_s: number | null;
};

export type GradingMetricDetailRow = {
  group: string;
  submission_id: number;
  student_id: number;
  student_name: string;
  matriculation_id?: string | null;
  model_file: string;
  grading_time_s: number | null;
};

export type GradingMetricDetailGroup = {
  group: string;
  rows: GradingMetricDetailRow[];
};

export type GradingQualityMetricsRow = {
  group: string;
  evaluations_scored: number;
  mean_total_score: number | null;
  median_total_score: number | null;
  p95_total_score: number | null;
  min_total_score: number | null;
  max_total_score: number | null;
  suitability_counts: Record<string, number>;
};

export type CheckQualityMetricsRow = {
  group: string;
  ids_checks_run: number;
  ids_submissions_checked: number;
  ids_score_ratio_mean: number | null;
  ids_score_ratio_median: number | null;
  ids_score_ratio_p95: number | null;
  bcf_checks_run: number;
  bcf_submissions_checked: number;
  bcf_match_ratio_mean: number | null;
  bcf_match_ratio_median: number | null;
  bcf_match_ratio_p95: number | null;
};

export type StatsSummary = {
  count: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  median: number | null;
  p95: number | null;
};

export type HttpRouteMetrics = {
  method: string;
  route: string;
  request_count: number;
  error_count: number;
  error_rate: number;
  status_counts: Record<string, number>;
  latency_ms: StatsSummary;
};

export type HttpMetricsSnapshot = {
  process_uptime_s: number;
  routes: HttpRouteMetrics[];
};

export type CheckItemPayload = {
  key: string;
  label: string;
  description: string;
  category: string;
  autoGradable: boolean;
  maxScore: number;
  checkType?: "manual" | "parameter" | "ids";
  parameterConfig?: ParameterCheckConfig;
  idsConfig?: IdsCheckConfig;
};

export type BuiltinRulesetOut = {
  id: string;
  name: string;
  description: string;
  assignmentNo?: number | null;
  tags: string[];
  checks: CheckItemPayload[];
  version: number;
  versionTag: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  source: "builtin";
};

export type RulesetSnapshotEntry = {
  id: string;
  name: string;
  source: "builtin" | "custom";
  version?: number;
  versionTag?: string;
  effectiveFrom?: string;
  assignmentNo?: number | null;
  disabledChecks?: string[];
  checks: CheckItemPayload[];
};

export type RulesetSnapshot = {
  capturedAt?: string;
  assignmentNo?: number;
  rulesets?: RulesetSnapshotEntry[];
};

export type CustomRulesetPayload = {
  name: string;
  description?: string | null;
  tags: string[];
  checks: CheckItemPayload[];
};

export type CustomRulesetOut = {
  id: number;
  name: string;
  description?: string | null;
  tags: string[];
  checks: CheckItemPayload[];
  created_at: string;
  updated_at: string;
};

export type CustomCheckOut = {
  id: number;
  key: string;
  label: string;
  description: string;
  category: string;
  autoGradable: boolean;
  maxScore: number;
  checkType?: "manual" | "parameter" | "ids" | null;
  parameterConfig?: ParameterCheckConfig | null;
  idsConfig?: IdsCheckConfig | null;
  created_at: string;
  updated_at: string;
};

export type CustomCheckPayload = {
  key: string;
  label: string;
  description: string;
  category: string;
  autoGradable: boolean;
  maxScore: number;
  checkType?: "manual" | "parameter" | "ids";
  parameterConfig?: ParameterCheckConfig;
  idsConfig?: IdsCheckConfig;
};

export type IdsFile = {
  id: number;
  original_filename: string;
  sha256: string;
  size_bytes: number;
  title?: string | null;
  description?: string | null;
  version?: string | null;
  created_at: string;
  updated_at: string;
};

export type IdsCheckConfig = {
  idsFileId: number;
  scoringMode: "proportional" | "all_or_nothing";
};

export type IdsCheckResult = {
  status: boolean;
  scoring_mode: "proportional" | "all_or_nothing";
  score_ratio: number;
  title: string;
  summary: {
    total_specifications: number;
    total_specifications_pass: number;
    total_specifications_fail: number;
    total_requirements: number;
    total_requirements_pass: number;
    total_requirements_fail: number;
    total_checks: number;
    total_checks_pass: number;
    total_checks_fail: number;
  };
  failures: {
    specification?: string | null;
    requirement?: string | null;
    reason?: string | null;
    class?: string | null;
    name?: string | null;
    global_id?: string | null;
    tag?: string | null;
  }[];
  specifications: any[];
};

export const api = {
  health: () => http<{ status: string }>("/health"),

  students: (q?: string, semester?: string, hasSubmissionFor?: number, useCaseId?: number) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (semester) params.set("semester", semester);
    if (hasSubmissionFor !== undefined) params.set("has_submission_for", String(hasSubmissionFor));
    if (useCaseId !== undefined) params.set("use_case_id", String(useCaseId));
    const qs = params.toString();
    return http<Student[]>(`/students${qs ? `?${qs}` : ""}`);
  },

  semesters: () => http<string[]>("/students/semesters"),

  deleteStudent: (id: number) => http<void>(`/students/${id}`, { method: "DELETE" }),

  deleteStudentsBySemester: (semester: string) =>
    http<{ deleted: number }>(`/students?semester=${encodeURIComponent(semester)}`, { method: "DELETE" }),

  student: (id: number) => http<Student>(`/students/${id}`),

  importRuns: (kind?: string) =>
    http<ImportRun[]>(`/imports/runs${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`),

  deleteImportRun: (id: number) => http<void>(`/imports/runs/${id}`, { method: "DELETE" }),

  studentSubmissions: (id: number) =>
    http<Submission[]>(`/students/${id}/submissions`),

  getEvaluation: (studentId: number, assignmentNo: number) =>
    http<Evaluation>(
      `/evaluations?student_id=${studentId}&assignment_no=${assignmentNo}`
    ),

  putEvaluation: (
    studentId: number,
    assignmentNo: number,
    payload: {
      data: any;
      ruleset_snapshot?: RulesetSnapshot;
      total_score: number;
      research_suitability?: string | null;
      research_reason_code?: string | null;
      comment?: string | null;
    }
  ) =>
    http<Evaluation>(
      `/evaluations?student_id=${studentId}&assignment_no=${assignmentNo}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }
    ),

  importMoodleCsv: (
    assignmentNo: number,
    file: File,
    semester?: string,
    datasetCode?: string,
    useCaseId?: number
  ) => {
    const fd = new FormData();
    fd.append("file", file);
    const params = new URLSearchParams({ assignment_no: String(assignmentNo) });
    if (semester) params.set("semester", semester);
    if (datasetCode) params.set("dataset_code", datasetCode);
    if (useCaseId) params.set("use_case_id", String(useCaseId));
    return fetch(`${BASE}/imports/moodle-csv?${params}`, { method: "POST", body: fd }).then(
      async (r) => {
        if (!r.ok) throw new Error(await r.text());
        return r.json();
      }
    );
  },

  importSubmissionsZip: (
    assignmentNo: number,
    file: File,
    semester?: string,
    datasetCode?: string,
    useCaseId?: number
  ) => {
    const fd = new FormData();
    fd.append("file", file);
    const params = new URLSearchParams({ assignment_no: String(assignmentNo) });
    if (semester) params.set("semester", semester);
    if (datasetCode) params.set("dataset_code", datasetCode);
    if (useCaseId) params.set("use_case_id", String(useCaseId));
    return fetch(`${BASE}/imports/submissions-zip?${params}`, { method: "POST", body: fd }).then(
      async (r) => {
        if (!r.ok) throw new Error(await r.text());
        return r.json();
      }
    );
  },

  importIdentificationCsv: (file: File, datasetCode?: string, useCaseId?: number) => {
    const fd = new FormData();
    fd.append("file", file);
    const params = new URLSearchParams();
    if (datasetCode) params.set("dataset_code", datasetCode);
    if (useCaseId) params.set("use_case_id", String(useCaseId));
    const qs = params.toString();
    return fetch(`${BASE}/imports/assignment2-identification${qs ? `?${qs}` : ""}`, {
      method: "POST",
      body: fd,
    }).then(async (r) => {
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    });
  },

  generateAssign2Ifcs: (gradesheetCsv: File, iniIfc: File, errorGuidsCsv: File, datasetCode?: string) => {
    const fd = new FormData();
    fd.append("gradesheet_csv", gradesheetCsv);
    fd.append("ini_ifc", iniIfc);
    fd.append("error_guids_csv", errorGuidsCsv);
    const params = new URLSearchParams();
    if (datasetCode) params.set("dataset_code", datasetCode);
    const qs = params.toString();
    return fetch(`${BASE}/imports/generate-assign2-ifcs${qs ? `?${qs}` : ""}`, {
      method: "POST",
      body: fd,
    }).then(async (r) => {
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    });
  },

  importResearchIfcZip: (file: File, datasetCode: string, semester?: string, useCaseId?: number) => {
    const fd = new FormData();
    fd.append("file", file);
    const params = new URLSearchParams({ dataset_code: datasetCode });
    if (semester) params.set("semester", semester);
    if (useCaseId) params.set("use_case_id", String(useCaseId));
    return fetch(`${BASE}/imports/research-ifc-zip?${params}`, {
      method: "POST",
      body: fd,
    }).then(async (r) => {
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    });
  },

  listUseCases: (kind?: UseCaseKind) =>
    http<UseCase[]>(`/use-cases${kind ? `?kind=${kind}` : ""}`),

  getUseCase: (id: number) => http<UseCase>(`/use-cases/${id}`),

  createUseCase: (payload: {
    kind: "teaching" | "research";
    name: string;
    semester?: string | null;
    assignment_numbers?: number[];
  }) =>
    http<UseCase>("/use-cases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  updateUseCase: (
    id: number,
    payload: Partial<{
      name: string;
      semester: string | null;
      current_step: string;
      assignment_numbers: number[];
      active_ruleset_ids: string[];
      disabled_check_keys: Record<string, string[]>;
      assignment_ruleset_overrides: Record<string, string>;
    }>
  ) =>
    http<UseCase>(`/use-cases/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  deleteUseCase: (id: number) => http<void>(`/use-cases/${id}`, { method: "DELETE" }),

  downloadAssign2IfcsZipUrl: (): string =>
    `${BASE}/imports/generate-assign2-ifcs/download-zip`,

  submissionIfcUrl: (studentId: number, submissionId: number): string =>
    `${BASE}/students/${studentId}/submissions/${submissionId}/ifc`,

  /** XKT endpoint – backend converts IFC→XKT on first call, then caches. */
  submissionXktUrl: (studentId: number, submissionId: number): string =>
    `${BASE}/students/${studentId}/submissions/${submissionId}/xkt`,

  submissionBcfUrl: (studentId: number, submissionId: number): string =>
    `${BASE}/students/${studentId}/submissions/${submissionId}/bcf`,

  submissionRenderingUrl: (
    studentId: number,
    submissionId: number,
    kind: "interior" | "exterior" | "overview",
  ): string =>
    `${BASE}/students/${studentId}/submissions/${submissionId}/rendering/${kind}`,

  ifcAnalysis: (submissionId: number) =>
    http<IfcAnalysis>(`/checker/submissions/${submissionId}/ifc-analysis`),

  autoGradeAssignment1: (submissionId: number) =>
    http<AutoGradeResult>(`/checker/submissions/${submissionId}/auto-grade`),

  autoGradeAllIfc: (assignmentNo = 1) =>
    http<BulkIfcAutoGradeResult>(
      `/checker/submissions/auto-grade-all-ifc?assignment_no=${assignmentNo}`,
      { method: "POST" }
    ),

  regradeUseCase: (useCaseId: number, assignmentNo: 1 | 2 | 3) =>
    http<RegradeUseCaseResult>(
      `/checker/use-cases/${useCaseId}/regrade?assignment_no=${assignmentNo}`,
      { method: "POST" }
    ),

  bcfTopics: (submissionId: number) =>
    http<BcfTopic[]>(`/checker/submissions/${submissionId}/bcf-topics`),

  bcfTopicSnapshotUrl: (submissionId: number, topicId: string): string =>
    `${BASE}/checker/submissions/${submissionId}/bcf-topics/${encodeURIComponent(topicId)}/snapshot`,

  bcfAutoGrade: (submissionId: number) =>
    http<BcfAutoGradeResult>(`/checker/submissions/${submissionId}/bcf-auto-grade`),

  checkParameter: (submissionId: number, body: ParameterCheckRequest) =>
    http<ParameterCheckResult>(
      `/checker/submissions/${submissionId}/parameter-check`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),

  checkIds: (submissionId: number, body: IdsCheckConfig) =>
    http<IdsCheckResult>(
      `/checker/submissions/${submissionId}/ids-check`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    ),

  listEvaluations: (assignmentNo: number, semester?: string, useCaseId?: number) => {
    const params = new URLSearchParams({ assignment_no: String(assignmentNo) });
    if (semester) params.set("semester", semester);
    if (useCaseId !== undefined) params.set("use_case_id", String(useCaseId));
    return http<EvaluationSummary[]>(`/evaluations/list?${params}`);
  },

  exportEvaluationsUrl: (assignmentNo: number, semester?: string, useCaseId?: number): string => {
    const params = new URLSearchParams({ assignment_no: String(assignmentNo) });
    if (semester) params.set("semester", semester);
    if (useCaseId !== undefined) params.set("use_case_id", String(useCaseId));
    return `${BASE}/evaluations/export?${params}`;
  },

  exportDetailedEvaluationsUrl: (assignmentNo: number, semester?: string, useCaseId?: number): string => {
    const params = new URLSearchParams({ assignment_no: String(assignmentNo) });
    if (semester) params.set("semester", semester);
    if (useCaseId !== undefined) params.set("use_case_id", String(useCaseId));
    return `${BASE}/evaluations/detailed-export?${params}`;
  },

  exportEvaluationPdfUrl: (studentId: number, assignmentNo: number): string => {
    const params = new URLSearchParams({
      student_id: String(studentId),
      assignment_no: String(assignmentNo),
    });
    return `${BASE}/evaluations/export-pdf?${params}`;
  },

  exportModelPerformanceUrl: (assignmentNo: number, semester?: string, useCaseId?: number): string => {
    const params = new URLSearchParams({ assignment_no: String(assignmentNo) });
    if (semester) params.set("semester", semester);
    if (useCaseId !== undefined) params.set("use_case_id", String(useCaseId));
    return `${BASE}/evaluations/performance-export?${params}`;
  },

  convertAllXkt: (useCaseId?: number, assignmentNo?: number, datasetCode?: string) => {
    const params = new URLSearchParams();
    if (useCaseId != null) params.set("use_case_id", String(useCaseId));
    if (assignmentNo != null) params.set("assignment_no", String(assignmentNo));
    if (datasetCode) params.set("dataset_code", datasetCode);
    return http<{ enqueued: number; status: string; message?: string }>(
      `/xkt/convert-all?${params}`,
      { method: "POST" }
    );
  },

  convertResearchXkt: (useCaseId?: number, datasetCode?: string, assignmentNo = 1) => {
    const params = new URLSearchParams({ assignment_no: String(assignmentNo) });
    if (useCaseId != null) params.set("use_case_id", String(useCaseId));
    if (datasetCode) params.set("dataset_code", datasetCode);
    return http<{ enqueued: number; status: string; message?: string }>(
      `/xkt/convert-all?${params}`,
      { method: "POST" }
    );
  },

  xktMetricsReport: (
    assignmentNo = 1,
    groupBy: MetricsGroupBy = "dataset",
    groups?: string[],
  ) => {
    const params = new URLSearchParams({
      assignment_no: String(assignmentNo),
      group_by: groupBy,
      format: "json",
    });
    for (const group of groups ?? []) {
      if (group.trim()) params.append("groups", group.trim());
    }
    return http<XktMetricsReportRow[]>(`/xkt/metrics-report?${params}`);
  },

  xktMetricsReportCsvUrl: (
    assignmentNo = 1,
    groupBy: MetricsGroupBy = "dataset",
    groups?: string[],
  ): string => {
    const params = new URLSearchParams({
      assignment_no: String(assignmentNo),
      group_by: groupBy,
      format: "csv",
    });
    for (const group of groups ?? []) {
      if (group.trim()) params.append("groups", group.trim());
    }
    return `${BASE}/xkt/metrics-report?${params}`;
  },

  xktMetricsReportDetails: (
    assignmentNo = 1,
    groupBy: MetricsGroupBy = "dataset",
    groups?: string[],
  ) => {
    const params = new URLSearchParams({
      assignment_no: String(assignmentNo),
      group_by: groupBy,
      format: "json",
    });
    for (const group of groups ?? []) {
      if (group.trim()) params.append("groups", group.trim());
    }
    return http<XktMetricDetailGroup[]>(`/xkt/metrics-report-details?${params}`);
  },

  xktMetricsReportDetailsCsvUrl: (
    assignmentNo = 1,
    groupBy: MetricsGroupBy = "dataset",
    groups?: string[],
  ): string => {
    const params = new URLSearchParams({
      assignment_no: String(assignmentNo),
      group_by: groupBy,
      format: "csv",
    });
    for (const group of groups ?? []) {
      if (group.trim()) params.append("groups", group.trim());
    }
    return `${BASE}/xkt/metrics-report-details?${params}`;
  },

  gradingMetricsReport: (
    assignmentNo = 1,
    groupBy: MetricsGroupBy = "dataset",
    groups?: string[],
  ) => {
    const params = new URLSearchParams({
      assignment_no: String(assignmentNo),
      group_by: groupBy,
      format: "json",
    });
    for (const group of groups ?? []) {
      if (group.trim()) params.append("groups", group.trim());
    }
    return http<GradingMetricsReportRow[]>(`/checker/grading-metrics-report?${params}`);
  },

  gradingMetricsReportCsvUrl: (
    assignmentNo = 1,
    groupBy: MetricsGroupBy = "dataset",
    groups?: string[],
  ): string => {
    const params = new URLSearchParams({
      assignment_no: String(assignmentNo),
      group_by: groupBy,
      format: "csv",
    });
    for (const group of groups ?? []) {
      if (group.trim()) params.append("groups", group.trim());
    }
    return `${BASE}/checker/grading-metrics-report?${params}`;
  },

  gradingMetricsReportDetails: (
    assignmentNo = 1,
    groupBy: MetricsGroupBy = "dataset",
    groups?: string[],
  ) => {
    const params = new URLSearchParams({
      assignment_no: String(assignmentNo),
      group_by: groupBy,
      format: "json",
    });
    for (const group of groups ?? []) {
      if (group.trim()) params.append("groups", group.trim());
    }
    return http<GradingMetricDetailGroup[]>(`/checker/grading-metrics-report-details?${params}`);
  },

  gradingMetricsReportDetailsCsvUrl: (
    assignmentNo = 1,
    groupBy: MetricsGroupBy = "dataset",
    groups?: string[],
  ): string => {
    const params = new URLSearchParams({
      assignment_no: String(assignmentNo),
      group_by: groupBy,
      format: "csv",
    });
    for (const group of groups ?? []) {
      if (group.trim()) params.append("groups", group.trim());
    }
    return `${BASE}/checker/grading-metrics-report-details?${params}`;
  },

  gradingQualityReport: (
    assignmentNo = 1,
    groupBy: MetricsGroupBy = "dataset",
    groups?: string[],
  ) => {
    const params = new URLSearchParams({
      assignment_no: String(assignmentNo),
      group_by: groupBy,
      format: "json",
    });
    for (const group of groups ?? []) {
      if (group.trim()) params.append("groups", group.trim());
    }
    return http<GradingQualityMetricsRow[]>(`/checker/grading-quality-report?${params}`);
  },

  gradingQualityReportCsvUrl: (
    assignmentNo = 1,
    groupBy: MetricsGroupBy = "dataset",
    groups?: string[],
  ): string => {
    const params = new URLSearchParams({
      assignment_no: String(assignmentNo),
      group_by: groupBy,
      format: "csv",
    });
    for (const group of groups ?? []) {
      if (group.trim()) params.append("groups", group.trim());
    }
    return `${BASE}/checker/grading-quality-report?${params}`;
  },

  checkQualityReport: (
    assignmentNo = 1,
    groupBy: MetricsGroupBy = "dataset",
    groups?: string[],
  ) => {
    const params = new URLSearchParams({
      assignment_no: String(assignmentNo),
      group_by: groupBy,
      format: "json",
    });
    for (const group of groups ?? []) {
      if (group.trim()) params.append("groups", group.trim());
    }
    return http<CheckQualityMetricsRow[]>(`/checker/check-quality-report?${params}`);
  },

  checkQualityReportCsvUrl: (
    assignmentNo = 1,
    groupBy: MetricsGroupBy = "dataset",
    groups?: string[],
  ): string => {
    const params = new URLSearchParams({
      assignment_no: String(assignmentNo),
      group_by: groupBy,
      format: "csv",
    });
    for (const group of groups ?? []) {
      if (group.trim()) params.append("groups", group.trim());
    }
    return `${BASE}/checker/check-quality-report?${params}`;
  },

  httpMetrics: () => http<HttpMetricsSnapshot>("/metrics/http"),

  // ── Custom rulesets ──────────────────────────────────────────────────────
  listBuiltinRulesets: () =>
    http<BuiltinRulesetOut[]>("/rulesets/builtin"),

  listCustomRulesets: () =>
    http<CustomRulesetOut[]>("/rulesets"),

  createCustomRuleset: (body: CustomRulesetPayload) =>
    http<CustomRulesetOut>("/rulesets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),

  updateCustomRuleset: (id: number, body: CustomRulesetPayload) =>
    http<CustomRulesetOut>(`/rulesets/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),

  deleteCustomRuleset: (id: number) =>
    http<void>(`/rulesets/${id}`, { method: "DELETE" }),

  // ── Custom checks ────────────────────────────────────────────────────────
  listCustomChecks: () =>
    http<CustomCheckOut[]>("/checks"),

  createCustomCheck: (body: CustomCheckPayload) =>
    http<CustomCheckOut>("/checks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),

  updateCustomCheck: (id: number, body: CustomCheckPayload) =>
    http<CustomCheckOut>(`/checks/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),

  deleteCustomCheck: (id: number) =>
    http<void>(`/checks/${id}`, { method: "DELETE" }),

  // ── IDS files ────────────────────────────────────────────────────────────
  listIdsFiles: () =>
    http<IdsFile[]>("/ids-files"),

  uploadIdsFile: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return fetch(`${BASE}/ids-files`, {
      method: "POST",
      body: fd,
    }).then(async (r) => {
      if (!r.ok) throw new Error(await r.text());
      return r.json() as Promise<IdsFile>;
    });
  },

  deleteIdsFile: (id: number) =>
    http<void>(`/ids-files/${id}`, { method: "DELETE" }),
};
