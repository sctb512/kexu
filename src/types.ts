export type Screen = 'schedule' | 'data' | 'rules' | 'import' | 'templates' | 'history' | 'settings';
export type ScheduleView = 'all' | 'class' | 'teacher' | 'classroom' | 'venue';
export type ExportType = 'all' | 'class' | 'teacher' | 'classroom' | 'venue' | 'current';
export type BatchExportTemplates = Partial<Record<ScheduleView, string>>;
export type BatchExportLayout = 'workbook' | 'directories';
export type RuleWeight = 'low' | 'medium' | 'high';
export type WorkflowMode = 'classic' | 'modern';

export interface Teacher {
  id: string;
  code: string;
  name: string;
  mainGrades: string[];
  mainClasses: string[];
  unavailable?: Array<{ day: number; period: number }>;
}

export type TeacherUpdateInput = Pick<Teacher, 'id' | 'name'> & { unavailable?: Teacher['unavailable'] };

export interface SchoolClass {
  id: string;
  code: string;
  name: string;
  grade: string;
  headTeacher: string;
  classroom: string;
  unavailable?: Array<{ day: number; period: number }>;
}

export type SchoolClassInput = Pick<SchoolClass, 'code' | 'name' | 'grade' | 'headTeacher' | 'classroom'> & { id?: string };

export interface GradeCurriculum {
  id: string;
  grade: string;
  subject: string;
  weeklyHours: number;
}

export type GradeCurriculumInput = Omit<GradeCurriculum, 'id'> & { id?: string };

export interface Resource {
  id: string;
  code: string;
  name: string;
  type: 'classroom' | 'venue';
  capacity: number;
  unavailable?: Array<{ day: number; period: number }>;
}

export interface Assignment {
  id: string;
  classId: string;
  className: string;
  grade: string;
  subject: string;
  teacherId: string;
  teacherName: string;
  weeklyHours: number;
  resourceId?: string;
  resourceName?: string;
}

export type AssignmentInput = Pick<Assignment, 'classId' | 'subject' | 'teacherId' | 'weeklyHours'> & {
  id?: string;
  resourceId?: string;
};

export interface TeachingPlanInput {
  id?: string;
  classId: string;
  subject: string;
  teacherCode: string;
  teacherName: string;
  resourceId?: string;
}

export interface ScheduleEntry {
  id: string;
  day: number;
  period: number;
  subject: string;
  teacherId: string;
  teacherName: string;
  classId: string;
  className: string;
  grade: string;
  resourceId?: string;
  resourceName?: string;
}

export interface RuleConfig {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
  hard: boolean;
  weight: RuleWeight;
}

export interface QualitySummary {
  hardConflicts: number;
  softScore: number;
  morningCoreRate: number;
  teacherBalance: number;
  scheduled: number;
  total: number;
  warnings: Array<{
    id: string;
    title: string;
    detail: string;
    kind?: 'core-morning' | 'teacher-unpopular' | 'teacher-consecutive';
    teacherId?: string;
    day?: number;
  }>;
}

export interface ExportTemplate {
  id: string;
  name: string;
  exportType: ExportType;
  fileName: string;
  active: boolean;
  createdAt: string;
  mapping: TemplateMapping;
}

export interface TemplateMapping {
  sheetName: string;
  fields: Record<string, string>;
  grid: {
    anchor: string;
    dayLabelAnchor?: string;
    periodLabelAnchor?: string;
    orientation: 'days-columns' | 'days-rows';
    cellFormat: 'subject' | 'subject-teacher' | 'subject-class-room';
  };
  cloneStrategy: 'single' | 'sheet-per-entity';
  sheetNamePattern: string;
  fileNamePattern: string;
}

export interface TemplatePreview {
  sheetNames: string[];
  selectedSheet: string;
  cells: Array<Array<{ address: string; value: string; merged?: boolean }>>;
  merges: string[];
  warnings: string[];
}

export interface ImportValidationRow {
  status: 'passed' | 'warning' | 'error';
  sheet: string;
  row: number;
  grade: string;
  className: string;
  subject: string;
  teacher: string;
  weeklyHours: number | string;
  message: string;
}

export type ImportDiffAction = 'added' | 'modified' | 'removed';

export interface ImportDiffItem {
  action: ImportDiffAction;
  entityType: 'settings' | 'class' | 'teacher' | 'assignment' | 'resource';
  name: string;
  detail: string;
}

export interface ImportDiffGroup {
  entityType: ImportDiffItem['entityType'];
  label: string;
  added: number;
  modified: number;
  removed: number;
  unchanged: number;
  items: ImportDiffItem[];
}

export interface ImportDiff {
  isInitialImport: boolean;
  summary: { added: number; modified: number; removed: number; unchanged: number };
  groups: ImportDiffGroup[];
}

export interface SwapPreview {
  source: ScheduleEntry;
  target: ScheduleEntry | null;
  targetDay: number;
  targetPeriod: number;
  valid: boolean;
  reasons: string[];
  impacts: Array<{ label: string; status: 'ok' | 'warning'; detail: string }>;
  qualityDelta: Array<{ label: string; before: string; after: string; positive?: boolean }>;
}

export interface SwapSuggestion {
  id: string;
  teacherId?: string;
  teacherName?: string;
  reason: string;
  improvement: string;
  preview: SwapPreview;
}

export interface OperationRecord {
  id: string;
  action: string;
  detail: string;
  createdAt: string;
  undoable: boolean;
}

export interface RecoveryPoint {
  id: string;
  reason: string;
  createdAt: string;
  summary: {
    schoolName: string;
    termTitle: string;
    classes: number;
    teachers: number;
    assignments: number;
    lessons: number;
  };
}

export interface GradePeriodConfig {
  grade: string;
  morning: number;
  afternoon: number;
  total: number;
}

export interface BellScheduleEvent {
  session: 'morning' | 'afternoon';
  beforePeriod: number;
  durationMinutes: number;
  label: string;
}

export interface BellScheduleConfig {
  lessonMinutes: number;
  morningFirstStart: string;
  afternoonFirstStart: string;
  events: BellScheduleEvent[];
}

export interface PeriodTime {
  period: number;
  session: 'morning' | 'afternoon';
  sessionPeriod: number;
  start: string;
  end: string;
  label: string;
  beforeStart?: string | null;
  beforeLabel?: string;
}

export interface BootstrapData {
  schoolName: string;
  termTitle: string;
  scheduleTitle: string;
  status: string;
  teachers: Teacher[];
  classes: SchoolClass[];
  resources: Resource[];
  gradeCurriculum: GradeCurriculum[];
  assignments: Assignment[];
  entries: ScheduleEntry[];
  rules: RuleConfig[];
  quality: QualitySummary;
  templates: ExportTemplate[];
  operations: OperationRecord[];
  recoveryPoints: RecoveryPoint[];
  pendingCandidate?: SolveResult | null;
  coreSubjects: string[];
  periodConfig: {
    byGrade: GradePeriodConfig[];
    maxPeriods: number;
    maxMorning: number;
    maxAfternoon: number;
    times: PeriodTime[];
  };
  bellSchedule: BellScheduleConfig;
  lastSolvedAt: string;
  subjects: string[];
  workflowMode: WorkflowMode;
}

export interface SolveResult {
  status: 'optimal' | 'feasible' | 'infeasible' | 'cancelled' | 'timeout';
  entries: ScheduleEntry[];
  quality: QualitySummary;
  messages: string[];
  elapsedMs: number;
  candidate?: boolean;
  beforeQuality?: QualitySummary;
}

export interface ExportResult {
  cancelled: boolean;
  paths: string[];
  rootPath?: string;
  layout?: BatchExportLayout;
  directories?: string[];
  sheetNames?: string[];
  sheetCount?: number;
  omittedTypes?: string[];
}

export interface BackendApi {
  getBootstrap(): Promise<BootstrapData>;
  solve(mode?: 'quick' | 'optimize'): Promise<SolveResult>;
  cancelSolve(): Promise<{ cancelled: boolean }>;
  acceptSolveCandidate(): Promise<BootstrapData>;
  discardSolveCandidate(): Promise<{ discarded: boolean }>;
  swapPreview(sourceId: string, targetId: string | null, targetDay?: number, targetPeriod?: number): Promise<SwapPreview>;
  swapSuggestions(teacherId?: string, warningId?: string, limit?: number): Promise<SwapSuggestion[]>;
  swapCommit(sourceId: string, targetId: string | null, targetDay?: number, targetPeriod?: number): Promise<BootstrapData>;
  undo(): Promise<BootstrapData>;
  redo(): Promise<BootstrapData>;
  restoreRecoveryPoint(pointId: string): Promise<BootstrapData>;
  updateRules(rules: RuleConfig[], coreSubjects?: string[]): Promise<RuleConfig[]>;
  updateSettings(settings: {
    schoolName: string;
    termTitle: string;
    scheduleTitle: string;
    bellSchedule: BellScheduleConfig;
    gradePeriods?: Array<{ grade: string; morning: number; afternoon: number }>;
  }): Promise<BootstrapData>;
  updateWorkflowMode(mode: WorkflowMode): Promise<BootstrapData>;
  updateTeachers(teachers: TeacherUpdateInput[]): Promise<BootstrapData>;
  upsertClasses(classes: SchoolClassInput[]): Promise<BootstrapData>;
  deleteClass(classId: string): Promise<BootstrapData>;
  upsertCurriculum(items: GradeCurriculumInput[]): Promise<BootstrapData>;
  deleteCurriculum(curriculumId: string): Promise<BootstrapData>;
  upsertTeachingPlan(items: TeachingPlanInput[]): Promise<BootstrapData>;
  upsertAssignments(assignments: AssignmentInput[]): Promise<BootstrapData>;
  deleteAssignment(assignmentId: string): Promise<BootstrapData>;
  downloadImportTemplate(includeResources?: boolean): Promise<{ cancelled: boolean; path?: string }>;
  validateImport(): Promise<{ cancelled: boolean; fileName?: string; rows: ImportValidationRow[]; inferredClasses?: Array<{ grade: string; className: string }>; diff?: ImportDiff }>;
  commitImport(): Promise<BootstrapData>;
  importExportTemplate(exportType: ExportType): Promise<{ cancelled: boolean; template?: ExportTemplate; preview?: TemplatePreview }>;
  previewExportTemplate(templateId: string, renderData?: boolean, sheetName?: string): Promise<TemplatePreview>;
  saveExportTemplate(template: ExportTemplate): Promise<ExportTemplate[]>;
  copyExportTemplate(templateId: string): Promise<{ template: ExportTemplate; templates: ExportTemplate[]; preview: TemplatePreview }>;
  deleteExportTemplate(templateId: string): Promise<ExportTemplate[]>;
  runExport(exportType: ExportType, templateId?: string, context?: { view: ScheduleView; entityId: string }): Promise<ExportResult>;
  runBatchExport(templateIds?: BatchExportTemplates, layout?: BatchExportLayout, includeEmptyTypes?: boolean): Promise<ExportResult>;
  revealPath(path: string): Promise<void>;
  backup(): Promise<{ cancelled: boolean; path?: string }>;
  restore(): Promise<{ cancelled: boolean; data?: BootstrapData }>;
}

declare global {
  interface Window {
    kexu?: BackendApi;
  }
}
