import type { BatchExportTemplates, BootstrapData, ImportValidationRow, RuleConfig, ScheduleView, SolveResult } from '../types';

export type Table = 'term' | 'grades' | 'daily' | 'events' | 'courses' | 'resources';
export type Editor = { fileName: string; demoResources?: boolean; tables: Partial<Record<Table, (string | number)[][]>> };
export type Validation = { resourceCount?: number; rows: (ImportValidationRow & { editorTable?: Table; editorIndex?: number; sourceCell?: string })[] };
export type Candidate = SolveResult & {
  changedLessons?: number | null;
  diagnostics?: { message: string; query: string; page: 'courses' | 'settings' }[];
  frozenLessons?: number;
  changes?: { className: string; subject: string; teacherName: string; removed: [number, number][]; added: [number, number][] }[];
  preferences?: { label: string; met: number; total: number }[];
};
export type SolveProgress = { running: boolean; candidate?: Candidate | null; error?: string };
export type Binding = {
  status: 'unbound' | 'pending' | 'synced' | 'locked' | 'conflict' | 'error' | 'other-term' | 'awaiting-schedule';
  path?: string;
  updatedAt?: string;
  message?: string;
  sheetCount?: number;
  revision?: string;
  currentRevision?: string | null;
  exportTypes?: ScheduleView[];
  includeIndex?: boolean;
};
export type DisplayPreferences = Record<'teacher' | 'className' | 'classroom' | 'venue' | 'bellNotes', boolean> & { density?: 'compact' | 'detailed' };

export type State = {
  data: BootstrapData & { pendingCandidate?: Candidate | null };
  previous: BootstrapData | null;
  editor: Editor | null;
  binding: Binding;
  display: DisplayPreferences;
  canUndo: boolean;
  canRedo: boolean;
};
export type Target = { targetDay: number; targetPeriod: number; targetId?: string };
export type Bridge = {
  state(): Promise<State>;
  saveDisplay(args: { display: DisplayPreferences }): Promise<Pick<State, 'display' | 'binding'>>;
  openImport(): Promise<{ editor: Editor; validation: Validation } | null>;
  saveData(args: { editor: Editor; commit?: boolean; confirmed?: boolean }): Promise<{ validation: Validation; state: State | null; confirmation?: { replan: boolean; warnings: number } }>;
  generate(args: { mode: 'quick' | 'optimize' | 'local'; rules: RuleConfig[]; subjects: string[] }): Promise<Candidate>;
  startSolve(args: { mode: 'quick' | 'optimize' | 'local'; rules: RuleConfig[]; subjects: string[] }): Promise<SolveProgress>;
  solveProgress(): Promise<SolveProgress>;
  cancelSolve(): Promise<{ cancelled: boolean }>;
  mutate(args: { action: 'accept' | 'undo' | 'redo' } | (Target & { action: 'swap'; sourceId: string })): Promise<State>;
  targets(args: { source_id: string; cells: Target[]; explain: true }): Promise<(Target & { reasons: string[] })[]>;
  publish(): Promise<Binding>;
  bind(options: { templates: BatchExportTemplates; exportTypes: ScheduleView[]; includeIndex: boolean }): Promise<Binding | null>;
};

declare global {
  interface Window {
    kexuWorkbench?: Bridge;
  }
}
