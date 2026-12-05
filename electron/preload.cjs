const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('kexu', {
  getBootstrap: () => invoke('bootstrap:get'),
  solve: (mode = 'quick') => invoke('schedule:solve', mode),
  cancelSolve: () => invoke('schedule:cancel'),
  acceptSolveCandidate: () => invoke('schedule:accept-candidate'),
  discardSolveCandidate: () => invoke('schedule:discard-candidate'),
  swapPreview: (sourceId, targetId, targetDay, targetPeriod) => invoke('schedule:swap-preview', { sourceId, targetId, targetDay, targetPeriod }),
  swapSuggestions: (teacherId, warningId, limit = 6) => invoke('schedule:swap-suggestions', { teacherId, warningId, limit }),
  swapCommit: (sourceId, targetId, targetDay, targetPeriod) => invoke('schedule:swap-commit', { sourceId, targetId, targetDay, targetPeriod }),
  undo: () => invoke('schedule:undo'),
  redo: () => invoke('schedule:redo'),
  restoreRecoveryPoint: (pointId) => invoke('recovery:restore', pointId),
  updateRules: (rules, coreSubjects) => invoke('rules:update-with-subjects', { rules, coreSubjects }),
  updateSettings: (settings) => invoke('settings:update', settings),
  updateWorkflowMode: (mode) => invoke('workflow:update-mode', mode),
  updateTeachers: (teachers) => invoke('teachers:update', teachers),
  upsertClasses: (classes) => invoke('classes:upsert', classes),
  deleteClass: (classId) => invoke('classes:delete', classId),
  upsertCurriculum: (items) => invoke('curriculum:upsert', items),
  deleteCurriculum: (curriculumId) => invoke('curriculum:delete', curriculumId),
  upsertTeachingPlan: (items) => invoke('teaching-plan:upsert', items),
  upsertAssignments: (assignments) => invoke('assignments:upsert', assignments),
  deleteAssignment: (assignmentId) => invoke('assignments:delete', assignmentId),
  downloadImportTemplate: (includeResources = false) => invoke('excel:download-template', includeResources),
  validateImport: () => invoke('excel:validate-import'),
  commitImport: () => invoke('excel:commit-import'),
  importExportTemplate: (exportType) => invoke('export-template:import', exportType),
  previewExportTemplate: (templateId, renderData = false, sheetName) => invoke('export-template:preview', { templateId, renderData, sheetName }),
  saveExportTemplate: (template) => invoke('export-template:save', template),
  copyExportTemplate: (templateId) => invoke('export-template:copy', templateId),
  deleteExportTemplate: (templateId) => invoke('export-template:delete', templateId),
  runExport: (exportType, templateId, context) => invoke('schedule-export:run', { exportType, templateId, context }),
  runBatchExport: (templateIds, layout = 'workbook', includeEmptyTypes = true) => invoke('schedule-export:run-all', { templateIds, layout, includeEmptyTypes }),
  revealPath: (filePath) => invoke('system:reveal-path', filePath),
  backup: () => invoke('backup:export'),
  restore: () => invoke('backup:restore'),
});

contextBridge.exposeInMainWorld('kexuWorkbench', Object.fromEntries(
  ['state', 'openImport', 'saveData', 'saveDisplay', 'generate', 'startSolve', 'solveProgress', 'cancelSolve', 'mutate', 'targets', 'publish', 'bind']
    .map((action) => [action, (args) => invoke(`workbench:${action}`, args)]),
));
