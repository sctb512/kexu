import type { BackendApi, BatchExportLayout, BootstrapData, ExportTemplate, RuleConfig, ScheduleEntry } from '../types';
import { createDemoTemplate, demoTemplatePreview, demoValidationRows, emptyBootstrap, mockBootstrap } from './mockData';
import { buildPeriodTimes } from './bellSchedule';

const clone = <T,>(value: T): T => structuredClone(value);
const qaDemo = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('qa') === 'demo';
const initialMockState = clone(qaDemo ? mockBootstrap : emptyBootstrap);
if (qaDemo) {
  initialMockState.classes = initialMockState.classes.slice(0, 1);
  const activeGrades = new Set(initialMockState.classes.map((item) => item.grade));
  initialMockState.periodConfig.byGrade = initialMockState.periodConfig.byGrade.filter((item) => activeGrades.has(item.grade));
  initialMockState.quality = {
    ...initialMockState.quality,
    scheduled: initialMockState.entries.length,
    total: initialMockState.assignments.reduce((sum, item) => sum + item.weeklyHours, 0),
  };
}
let state = initialMockState;
let lastImportValid = false;
let redoEntries: ScheduleEntry[] | null = null;
let solveCancelled = false;

const mockApi: BackendApi = {
  async getBootstrap() {
    return clone(state);
  },
  async solve(mode = 'quick') {
    solveCancelled = false;
    await new Promise((resolve) => setTimeout(resolve, mode === 'optimize' ? 1200 : 850));
    if (solveCancelled) throw new Error('排课已取消');
    state.status = '草稿 · 已保存';
    const softScore = mode === 'optimize' ? 98 : 96;
    const quality = { ...state.quality, softScore, teacherBalance: mode === 'optimize' ? 96 : 94, warnings: state.quality.warnings.slice(0, 1) };
    if (mode === 'optimize' && state.entries.length) {
      const candidate = { status: 'optimal' as const, entries: clone(state.entries), quality: clone(quality), beforeQuality: clone(state.quality), candidate: true, messages: ['深度优化候选已生成，请比较各项指标后决定是否采用'], elapsedMs: 1190 };
      state.pendingCandidate = clone(candidate);
      return candidate;
    }
    state.quality = quality;
    state.operations.unshift({
      id: `op-${Date.now()}`,
      action: '自动排课',
      detail: `${mode === 'optimize' ? '深度优化' : '快速排课'}已生成新的合法草稿，软规则满足度 ${softScore}%`,
      createdAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      undoable: false,
    });
    return { status: 'optimal', entries: clone(state.entries), quality: clone(state.quality), messages: ['已满足全部硬规则'], elapsedMs: mode === 'optimize' ? 1190 : 842 };
  },
  async cancelSolve() {
    solveCancelled = true;
    return { cancelled: true };
  },
  async acceptSolveCandidate() {
    if (!state.pendingCandidate) throw new Error('没有等待采用的优化候选');
    state.entries = clone(state.pendingCandidate.entries);
    state.quality = clone(state.pendingCandidate.quality);
    state.recoveryPoints.unshift({ id: `recovery-${Date.now()}`, reason: '采用深度优化候选前', createdAt: new Date().toLocaleString('zh-CN', { hour12: false }), summary: { schoolName: state.schoolName, termTitle: state.termTitle, classes: state.classes.length, teachers: state.teachers.length, assignments: state.assignments.length, lessons: state.entries.length } });
    state.operations.unshift({ id: `op-${Date.now()}`, action: '自动排课', detail: `已采用深度优化候选，软规则满足度 ${state.quality.softScore}%`, createdAt: new Date().toLocaleString('zh-CN', { hour12: false }), undoable: false });
    state.pendingCandidate = null;
    return clone(state);
  },
  async discardSolveCandidate() {
    state.pendingCandidate = null;
    return { discarded: true };
  },
  async swapPreview(sourceId, targetId, targetDay, targetPeriod) {
    const source = state.entries.find((entry) => entry.id === sourceId);
    const target = targetId ? state.entries.find((entry) => entry.id === targetId) : null;
    if (!source) throw new Error('源课程不存在');
    const destinationDay = target?.day ?? targetDay;
    const destinationPeriod = target?.period ?? targetPeriod;
    if (destinationDay === undefined || destinationPeriod === undefined) throw new Error('请选择目标课程');
    return {
      source: clone(source),
      target: target ? clone(target) : null,
      targetDay: destinationDay,
      targetPeriod: destinationPeriod,
      valid: true,
      reasons: [],
      impacts: [
        { label: `${source.className}班级课表`, status: 'ok', detail: '无冲突' },
        { label: `${source.teacherName}个人课表`, status: 'ok', detail: '无冲突' },
        { label: `${target?.teacherName ?? source.teacherName}个人课表`, status: 'ok', detail: '无冲突' },
        ...(source.resourceName ? [{ label: `${source.resourceName}占用表`, status: 'ok' as const, detail: '无冲突' }] : []),
      ],
      qualityDelta: [
        { label: '硬冲突', before: '0', after: '0' },
        { label: '软规则满足度', before: '94%', after: '94%', positive: true },
        { label: '语数外上午比例', before: '96%', after: '96%' },
        { label: '教师不利时段均匀度', before: '91%', after: '93%', positive: true },
        { label: '教师日负荷', before: '合法', after: '无变化' },
      ],
    };
  },
  async swapSuggestions(teacherId, warningId, limit = 6) {
    const warning = state.quality.warnings.find((item) => item.id === warningId);
    const selectedTeacherId = teacherId || warning?.teacherId;
    const source = state.entries.find((entry) => !selectedTeacherId || entry.teacherId === selectedTeacherId);
    if (!source) return [];
    const target = state.entries.find((entry) => entry.classId === source.classId && entry.id !== source.id);
    if (!target) return [];
    const preview = await mockApi.swapPreview(source.id, target.id, target.day, target.period);
    return [{
      id: `suggestion-${source.id}-${target.id}`,
      teacherId: selectedTeacherId || source.teacherId,
      teacherName: source.teacherName,
      reason: warning?.kind === 'teacher-consecutive' ? `分散${source.teacherName}连续授课` : `改善${source.teacherName}课表均衡`,
      improvement: '教师均衡 +2',
      preview,
    }].slice(0, limit);
  },
  async swapCommit(sourceId, targetId, targetDay, targetPeriod) {
    const before = clone(state.entries);
    const source = state.entries.find((entry) => entry.id === sourceId);
    const target = targetId ? state.entries.find((entry) => entry.id === targetId) : null;
    if (!source) throw new Error('源课程不存在');
    const oldDay = source.day;
    const oldPeriod = source.period;
    source.day = target?.day ?? targetDay ?? source.day;
    source.period = target?.period ?? targetPeriod ?? source.period;
    if (target) {
      target.day = oldDay;
      target.period = oldPeriod;
    }
    state.operations.unshift({
      id: `op-${Date.now()}`,
      action: '联动调课',
      detail: `${source.subject} 已调整，相关课表同步更新`,
      createdAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      undoable: true,
    });
    (state as BootstrapData & { _undo?: ScheduleEntry[] })._undo = before;
    return clone(state);
  },
  async undo() {
    const stored = (state as BootstrapData & { _undo?: ScheduleEntry[] })._undo;
    if (stored) { redoEntries = clone(state.entries); state.entries = clone(stored); }
    state.operations.unshift({
      id: `op-${Date.now()}`,
      action: '撤销操作',
      detail: '已撤销上一次联动调课',
      createdAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      undoable: false,
    });
    return clone(state);
  },
  async redo() {
    if (redoEntries) state.entries = clone(redoEntries);
    state.operations.unshift({ id: `op-${Date.now()}`, action: '恢复操作', detail: '已恢复上一次联动调课', createdAt: new Date().toLocaleString('zh-CN', { hour12: false }), undoable: false });
    return clone(state);
  },
  async restoreRecoveryPoint(pointId) {
    const point = state.recoveryPoints.find((item) => item.id === pointId);
    if (!point) throw new Error('自动恢复点不存在或已被清理');
    state.operations.unshift({ id: `op-${Date.now()}`, action: '恢复自动保护点', detail: `已恢复：${point.reason}`, createdAt: new Date().toLocaleString('zh-CN', { hour12: false }), undoable: false });
    return clone(state);
  },
  async updateRules(rules: RuleConfig[], coreSubjects) {
    state.rules = clone(rules);
    if (coreSubjects) state.coreSubjects = clone(coreSubjects);
    return clone(rules);
  },
  async updateSettings(settings) {
    state.schoolName = settings.schoolName;
    state.termTitle = settings.termTitle;
    state.scheduleTitle = settings.scheduleTitle;
    state.bellSchedule = clone(settings.bellSchedule);
    const byGrade = (settings.gradePeriods ?? state.periodConfig.byGrade).map((item) => ({
      ...item,
      total: item.morning + item.afternoon,
    }));
    const maxMorning = Math.max(0, ...byGrade.map((item) => item.morning));
    const maxAfternoon = Math.max(0, ...byGrade.map((item) => item.afternoon));
    state.periodConfig = {
      byGrade,
      maxPeriods: Math.max(1, maxMorning + maxAfternoon),
      maxMorning,
      maxAfternoon,
      times: buildPeriodTimes(state.bellSchedule, maxMorning, maxAfternoon),
    };
    return clone(state);
  },
  async updateWorkflowMode(mode) {
    state.workflowMode = mode;
    return clone(state);
  },
  async updateTeachers(teachers) {
    let scheduleAffected = false;
    teachers.forEach((input) => {
      const teacher = state.teachers.find((item) => item.id === input.id);
      if (!teacher) throw new Error('教师不存在');
      const nextUnavailable = clone(input.unavailable ?? teacher.unavailable ?? []);
      if (JSON.stringify(nextUnavailable) !== JSON.stringify(teacher.unavailable ?? [])) scheduleAffected = true;
      teacher.name = input.name.trim();
      teacher.unavailable = nextUnavailable;
    });
    if (scheduleAffected) {
      state.entries = [];
      state.status = '数据已更新 · 待重新排课';
    }
    return clone(state);
  },
  async upsertClasses(classes) {
    classes.forEach((input) => {
      const index = input.id ? state.classes.findIndex((item) => item.id === input.id) : -1;
      if (index >= 0 && state.classes[index].grade !== input.grade && state.assignments.some((item) => item.classId === input.id)) {
        throw new Error(`${state.classes[index].name}已有教师任课，修改年级前请先删除对应任课`);
      }
      const next = { ...input, id: index >= 0 ? state.classes[index].id : `class-${Date.now()}-${Math.random()}` };
      if (index >= 0) state.classes[index] = next;
      else state.classes.push(next);
    });
    const grades = [...new Set(state.classes.map((item) => item.grade))];
    state.periodConfig.byGrade = grades.map((grade) => state.periodConfig.byGrade.find((item) => item.grade === grade) ?? { grade, morning: 4, afternoon: 3, total: 7 });
    state.periodConfig.maxMorning = Math.max(0, ...state.periodConfig.byGrade.map((item) => item.morning));
    state.periodConfig.maxAfternoon = Math.max(0, ...state.periodConfig.byGrade.map((item) => item.afternoon));
    state.periodConfig.maxPeriods = Math.max(1, state.periodConfig.maxMorning + state.periodConfig.maxAfternoon);
    state.periodConfig.times = buildPeriodTimes(state.bellSchedule, state.periodConfig.maxMorning, state.periodConfig.maxAfternoon);
    return clone(state);
  },
  async deleteClass(classId) {
    if (state.assignments.some((item) => item.classId === classId)) throw new Error('该班级已有教师任课，请先删除对应任课');
    state.classes = state.classes.filter((item) => item.id !== classId);
    return clone(state);
  },
  async upsertCurriculum(items) {
    let scheduleAffected = false;
    items.forEach((input) => {
      const index = input.id ? state.gradeCurriculum.findIndex((item) => item.id === input.id) : -1;
      const previous = index >= 0 ? state.gradeCurriculum[index] : undefined;
      const linked = previous ? state.assignments.some((assignment) => assignment.grade === previous.grade && assignment.subject === previous.subject) : false;
      if (previous && linked && (previous.grade !== input.grade || previous.subject !== input.subject)) {
        throw new Error(`${previous.grade}${previous.subject}已有教师任课，只能修改周课时；如需改科目请先删除对应任课`);
      }
      if (previous && linked && previous.weeklyHours !== input.weeklyHours) scheduleAffected = true;
      const next = { ...input, id: index >= 0 ? state.gradeCurriculum[index].id : `curriculum-${Date.now()}-${Math.random()}` };
      if (index >= 0) state.gradeCurriculum[index] = next;
      else state.gradeCurriculum.push(next);
      state.assignments = state.assignments.map((assignment) => assignment.grade === input.grade && assignment.subject === input.subject ? { ...assignment, weeklyHours: input.weeklyHours } : assignment);
    });
    state.subjects = [...new Set(state.gradeCurriculum.map((item) => item.subject))].sort();
    if (scheduleAffected) {
      state.entries = [];
      state.quality = { ...state.quality, scheduled: 0, total: state.assignments.reduce((sum, item) => sum + item.weeklyHours, 0) };
      state.status = '数据已更新 · 待重新排课';
    }
    return clone(state);
  },
  async deleteCurriculum(curriculumId) {
    const item = state.gradeCurriculum.find((row) => row.id === curriculumId);
    if (item && state.assignments.some((assignment) => assignment.grade === item.grade && assignment.subject === item.subject)) throw new Error('该课程已有教师任课，请先删除对应任课');
    state.gradeCurriculum = state.gradeCurriculum.filter((row) => row.id !== curriculumId);
    return clone(state);
  },
  async upsertTeachingPlan(items) {
    items.forEach((input) => {
      const classItem = state.classes.find((item) => item.id === input.classId);
      const curriculum = state.gradeCurriculum.find((item) => item.grade === classItem?.grade && item.subject === input.subject);
      if (!classItem || !curriculum) throw new Error(`${classItem?.grade ?? ''}${input.subject}尚未设置每周课时`);
      let teacher = state.teachers.find((item) => item.code === input.teacherCode);
      if (!teacher) {
        teacher = { id: `teacher-${Date.now()}-${Math.random()}`, code: input.teacherCode, name: input.teacherName, mainGrades: [], mainClasses: [] };
        state.teachers.push(teacher);
      }
      const resource = state.resources.find((item) => item.id === input.resourceId);
      const index = input.id ? state.assignments.findIndex((item) => item.id === input.id) : -1;
      const next = {
        id: index >= 0 ? state.assignments[index].id : `assignment-${Date.now()}-${Math.random()}`,
        classId: classItem.id,
        className: classItem.name,
        grade: classItem.grade,
        subject: input.subject,
        teacherId: teacher.id,
        teacherName: teacher.name,
        weeklyHours: curriculum.weeklyHours,
        resourceId: resource?.id,
        resourceName: resource?.name,
      };
      if (index >= 0) state.assignments[index] = next;
      else state.assignments.push(next);
    });
    state.entries = [];
    state.quality = { ...state.quality, scheduled: 0, total: state.assignments.reduce((sum, item) => sum + item.weeklyHours, 0) };
    state.status = '数据已更新 · 待重新排课';
    return clone(state);
  },
  async upsertAssignments(assignments) {
    assignments.forEach((input) => {
      const classItem = state.classes.find((item) => item.id === input.classId);
      const teacher = state.teachers.find((item) => item.id === input.teacherId);
      const resource = state.resources.find((item) => item.id === input.resourceId);
      if (!classItem || !teacher || !input.subject.trim()) throw new Error('班级、科目和教师不能为空');
      const index = input.id ? state.assignments.findIndex((item) => item.id === input.id) : -1;
      const next = {
        id: index >= 0 ? state.assignments[index].id : `assignment-${Date.now()}-${Math.random()}`,
        classId: classItem.id,
        className: classItem.name,
        grade: classItem.grade,
        subject: input.subject.trim(),
        teacherId: teacher.id,
        teacherName: teacher.name,
        weeklyHours: Number(input.weeklyHours),
        resourceId: resource?.id,
        resourceName: resource?.name,
      };
      if (index >= 0) state.assignments[index] = next;
      else state.assignments.push(next);
    });
    state.entries = [];
    state.subjects = [...new Set(state.assignments.map((item) => item.subject))].sort();
    state.quality = { ...state.quality, scheduled: 0, total: state.assignments.reduce((sum, item) => sum + item.weeklyHours, 0) };
    state.status = '数据已更新 · 待重新排课';
    return clone(state);
  },
  async deleteAssignment(assignmentId) {
    state.assignments = state.assignments.filter((item) => item.id !== assignmentId);
    state.entries = [];
    state.subjects = [...new Set(state.assignments.map((item) => item.subject))].sort();
    state.quality = { ...state.quality, scheduled: 0, total: state.assignments.reduce((sum, item) => sum + item.weeklyHours, 0) };
    state.status = '数据已更新 · 待重新排课';
    return clone(state);
  },
  async downloadImportTemplate() {
    return { cancelled: false, path: '课序排课数据模板.xlsx' };
  },
  async validateImport() {
    const validationRows = qaDemo ? demoValidationRows.filter((row) => row.status !== 'error') : demoValidationRows;
    lastImportValid = !validationRows.some((row) => row.status === 'error');
    return {
      cancelled: false,
      fileName: '2026秋季教师任课.xlsx',
      rows: clone(validationRows),
      inferredClasses: [...new Map(validationRows.filter((row) => row.className).map((row) => [`${row.grade}\u0000${row.className}`, { grade: row.grade, className: row.className }])).values()],
      diff: {
        isInitialImport: state.assignments.length === 0,
        summary: { added: 3, modified: 1, removed: state.resources.length, unchanged: 0 },
        groups: [
          { entityType: 'settings', label: '学期与作息', added: 0, modified: 1, removed: 0, unchanged: 0, items: [{ action: 'modified', entityType: 'settings', name: '学期与作息', detail: '当前设置 → Excel 设置' }] },
          { entityType: 'assignment', label: '课程与任课', added: 3, modified: 0, removed: 0, unchanged: 0, items: demoValidationRows.filter((row) => row.status !== 'error').slice(0, 3).map((row) => ({ action: 'added' as const, entityType: 'assignment' as const, name: `${row.className} · ${row.subject}`, detail: `${row.teacher} · 每周 ${row.weeklyHours} 节` })) },
          { entityType: 'resource', label: '教室与场地（可选）', added: 0, modified: 0, removed: state.resources.length, unchanged: 0, items: state.resources.map((resource) => ({ action: 'removed' as const, entityType: 'resource' as const, name: resource.name, detail: resource.type === 'classroom' ? '教室' : '场地' })) },
        ],
      },
    };
  },
  async commitImport() {
    if (!lastImportValid) return clone(state);
    return clone(state);
  },
  async importExportTemplate(exportType) {
    const template = createDemoTemplate(exportType);
    state.templates.unshift(template);
    return { cancelled: false, template: clone(template), preview: clone(demoTemplatePreview) };
  },
  async previewExportTemplate(_templateId, renderData = false) {
    const result = clone(demoTemplatePreview);
    if (renderData && result.cells[5]?.[1]) result.cells[5][1].value = '语文\n刘老师';
    return result;
  },
  async copyExportTemplate(templateId) {
    const original = state.templates.find((item) => item.id === templateId);
    if (!original) throw new Error('模板不存在');
    const template = { ...clone(original), id: `demo-${Date.now()}`, name: `${original.name} 副本` };
    state.templates.unshift(template);
    return { template: clone(template), templates: clone(state.templates), preview: clone(demoTemplatePreview) };
  },
  async saveExportTemplate(template: ExportTemplate) {
    const index = state.templates.findIndex((item) => item.id === template.id);
    if (index >= 0) state.templates[index] = clone(template);
    else state.templates.unshift(clone(template));
    return clone(state.templates);
  },
  async deleteExportTemplate(templateId) {
    state.templates = state.templates.filter((item) => item.id !== templateId);
    return clone(state.templates);
  },
  async runExport(exportType) {
    return { cancelled: false, paths: [`${exportType === 'all' ? '全校总' : '当前'}课表.xlsx`] };
  },
  async runBatchExport(_templateIds, layout: BatchExportLayout = 'workbook', includeEmptyTypes = true) {
    const omittedTypes = includeEmptyTypes ? [] : [
      ...(state.resources.some((item) => item.type === 'classroom') ? [] : ['教室课表']),
      ...(state.resources.some((item) => item.type === 'venue') ? [] : ['场地课表']),
    ];
    const directories = ['全校总课表', '班级课表', '教师课表', '教室课表', '场地课表'].filter((item) => !omittedTypes.includes(item));
    if (layout === 'workbook') {
      const sheetNames = [
        '全校总课表',
        '班级-2026级1班',
        '教师-刘老师',
        ...(omittedTypes.includes('教室课表') ? [] : ['教室-A101']),
        ...(omittedTypes.includes('场地课表') ? [] : ['场地-实验室']),
      ];
      return {
        cancelled: false,
        layout,
        rootPath: '课序批量导出',
        sheetNames,
        sheetCount: sheetNames.length,
        omittedTypes,
        paths: ['课序批量导出/全部课表.xlsx'],
      };
    }
    return {
      cancelled: false,
      layout,
      rootPath: '课序批量导出',
      directories,
      omittedTypes,
      paths: directories.map((directory) => `课序批量导出/${directory}/${directory}.xlsx`),
    };
  },
  async revealPath() {},
  async backup() {
    return { cancelled: false, path: '课序备份-2026-08-25.paike-backup' };
  },
  async restore() {
    return { cancelled: false, data: clone(state) };
  },
};

export const api: BackendApi = window.kexu ?? mockApi;
