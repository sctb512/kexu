import type { BootstrapData, Screen, SchoolClass, Teacher } from '../types';

export type ReadinessBlockerId = 'term' | 'classes' | 'periods' | 'curriculum' | 'teaching';

export interface ReadinessBlocker {
  id: ReadinessBlockerId;
  label: string;
  detail: string;
  classicStep: number;
  modernScreen: Screen;
}

export interface LifecycleStatus {
  tone: 'neutral' | 'pending' | 'ready' | 'warning' | 'success';
  label: string;
  detail: string;
}

export const periodConfigForGrade = (data: BootstrapData, grade: string) => data.periodConfig.byGrade.find((item) => item.grade === grade);

export const periodsForGrade = (data: BootstrapData, grade: string) => periodConfigForGrade(data, grade)?.total ?? 0;

export const availablePeriodsForGrade = (data: BootstrapData, grade: string) => {
  const config = periodConfigForGrade(data, grade);
  if (!config) return [];
  return [
    ...Array.from({ length: config.morning }, (_, index) => index + 1),
    ...Array.from({ length: config.afternoon }, (_, index) => data.periodConfig.maxMorning + index + 1),
  ];
};

export function classAvailableCapacity(data: BootstrapData, classItem: SchoolClass): number {
  const periods = availablePeriodsForGrade(data, classItem.grade);
  const unavailable = new Set((classItem.unavailable ?? []).map((slot) => `${slot.day}-${slot.period}`));
  let capacity = 0;
  for (let day = 0; day < 5; day += 1) {
    for (const period of periods) {
      if (!unavailable.has(`${day}-${period}`)) capacity += 1;
    }
  }
  return capacity;
}

export function curriculumCapacity(data: BootstrapData) {
  const grades = [...new Set(data.classes.map((item) => item.grade))];
  return grades.map((grade) => {
    const hours = data.gradeCurriculum.filter((item) => item.grade === grade).reduce((sum, item) => sum + item.weeklyHours, 0);
    const gradeClasses = data.classes.filter((item) => item.grade === grade);
    const capacity = gradeClasses.length ? Math.min(...gradeClasses.map((item) => classAvailableCapacity(data, item))) : periodsForGrade(data, grade) * 5;
    return { grade, hours, capacity, valid: hours <= capacity };
  });
}

export function missingTeachingAssignments(data: BootstrapData) {
  const assigned = new Set(data.assignments.map((assignment) => `${assignment.classId}\u0000${assignment.subject}`));
  return data.classes.flatMap((classItem) => data.gradeCurriculum
    .filter((course) => course.grade === classItem.grade)
    .filter((course) => !assigned.has(`${classItem.id}\u0000${course.subject}`))
    .map((course) => ({ classId: classItem.id, className: classItem.name, grade: classItem.grade, subject: course.subject })));
}

function teacherCapacity(data: BootstrapData, teacher: Teacher, maxPeriods: number): number {
  if (!maxPeriods) return 15;
  const unavailable = new Set((teacher.unavailable ?? []).map((slot) => `${slot.day}-${slot.period}`));
  let capacity = 0;
  for (let day = 0; day < 5; day += 1) {
    let available = 0;
    for (let period = 1; period <= maxPeriods; period += 1) {
      if (!unavailable.has(`${day}-${period}`)) available += 1;
    }
    capacity += Math.min(3, available);
  }
  return capacity;
}

export function teacherLoadSummaries(data: BootstrapData) {
  const hoursByTeacher = new Map<string, number>();
  const maxPeriodsByTeacher = new Map<string, number>();
  data.assignments.forEach((item) => {
    hoursByTeacher.set(item.teacherId, (hoursByTeacher.get(item.teacherId) ?? 0) + item.weeklyHours);
    maxPeriodsByTeacher.set(item.teacherId, Math.max(maxPeriodsByTeacher.get(item.teacherId) ?? 0, periodsForGrade(data, item.grade)));
  });
  return data.teachers.map((teacher) => {
    const hours = hoursByTeacher.get(teacher.id) ?? 0;
    const capacity = teacherCapacity(data, teacher, maxPeriodsByTeacher.get(teacher.id) ?? 0);
    return { teacher, hours, capacity, overloaded: hours > capacity };
  }).sort((a, b) => (Number(b.overloaded) - Number(a.overloaded)) || (b.hours / Math.max(1, b.capacity)) - (a.hours / Math.max(1, a.capacity)));
}

export function planningReadiness(data: BootstrapData) {
  const curriculum = curriculumCapacity(data);
  const missing = missingTeachingAssignments(data);
  const teacherLoads = teacherLoadSummaries(data);
  const grades = [...new Set(data.classes.map((item) => item.grade))];
  const termReady = Boolean(
    data.schoolName.trim()
    && data.schoolName !== '未设置学校'
    && data.termTitle.trim()
    && data.termTitle !== '未设置学期'
    && data.scheduleTitle.trim(),
  );
  const classesReady = data.classes.length > 0;
  const periodsReady = classesReady && grades.every((grade) => {
    const config = periodConfigForGrade(data, grade);
    return Boolean(config && config.morning >= 0 && config.afternoon >= 0 && config.total > 0);
  });
  const curriculumReady = classesReady && curriculum.length > 0 && curriculum.every((item) => item.hours > 0 && item.valid);
  const teachingReady = data.assignments.length > 0 && missing.length === 0 && teacherLoads.every((item) => !item.overloaded);
  const blockers: ReadinessBlocker[] = [];
  if (!classesReady) blockers.push({ id: 'classes', label: '添加年级与班级', detail: '至少需要一个班级，系统才能建立排课对象。', classicStep: 1, modernScreen: 'data' });
  if (!termReady) blockers.push({ id: 'term', label: '完善学期信息', detail: '请填写学校名称、学期标题和课表抬头。', classicStep: 2, modernScreen: 'settings' });
  if (classesReady && !periodsReady) blockers.push({ id: 'periods', label: '设置逐年级作息', detail: '每个已使用年级都需要设置上午、下午课节数。', classicStep: 2, modernScreen: 'settings' });
  if (classesReady && periodsReady && !curriculumReady) blockers.push({ id: 'curriculum', label: '补齐课程周课时', detail: '每个年级需要有可容纳的课程与每班周课时。', classicStep: 3, modernScreen: 'data' });
  if (curriculumReady && !teachingReady) blockers.push({ id: 'teaching', label: '补齐教师任课', detail: missing.length ? `还有 ${missing.length} 门班级课程未指定教师。` : '请处理教师超载或缺失的任课关系。', classicStep: 4, modernScreen: 'data' });
  const preparationChecks = [classesReady, termReady && periodsReady, curriculumReady, teachingReady];
  const completedPreparationSteps = preparationChecks.filter(Boolean).length;
  const dataReady = blockers.length === 0;
  const scheduleReady = data.entries.length > 0 && data.quality.hardConflicts === 0;
  let lifecycle: LifecycleStatus;
  if (!data.classes.length && !data.gradeCurriculum.length && !data.assignments.length) {
    lifecycle = { tone: 'neutral', label: '尚未设置', detail: '下载模板或从经典流程开始录入' };
  } else if (!dataReady) {
    lifecycle = { tone: 'pending', label: `数据准备中 · ${completedPreparationSteps}/4`, detail: blockers[0]?.detail ?? '继续完善排课数据' };
  } else if (scheduleReady) {
    lifecycle = { tone: 'success', label: '合法草稿 · 已保存', detail: '硬冲突为 0，可以调整或导出' };
  } else if (data.status.includes('重新排课') || data.operations.some((item) => item.action.includes('自动排课'))) {
    lifecycle = { tone: 'warning', label: '需要重新排课', detail: '基础数据已变化，原课表草稿已失效' };
  } else {
    lifecycle = { tone: 'ready', label: '可以开始排课', detail: '准备数据已通过预检' };
  }
  return {
    curriculum,
    missing,
    teacherLoads,
    overloaded: teacherLoads.filter((item) => item.overloaded),
    termReady,
    classesReady,
    periodsReady,
    curriculumReady,
    teachingReady,
    dataReady,
    scheduleReady,
    exportReady: scheduleReady,
    blockers,
    preparationChecks,
    completedPreparationSteps,
    lifecycle,
  };
}

export function suggestedClassicStep(data: BootstrapData): number {
  const readiness = planningReadiness(data);
  if (readiness.blockers.length) return readiness.blockers[0].classicStep;
  return readiness.scheduleReady ? 6 : 5;
}

export function modernScreenForClassicContext(step: number, importOpen = false): Screen {
  if (importOpen) return 'import';
  if (step === 2) return 'settings';
  if (step === 5) return 'rules';
  if (step === 6) return 'schedule';
  if (step === 7) return 'import';
  return 'data';
}

export function classicStepForModernContext(screen: Screen, data: BootstrapData): number {
  if (screen === 'settings') return 2;
  if (screen === 'rules') return 5;
  if (screen === 'schedule') return data.entries.length ? 6 : suggestedClassicStep(data);
  if (screen === 'templates' || screen === 'history') return data.entries.length ? 7 : suggestedClassicStep(data);
  if (screen === 'import') return suggestedClassicStep(data);
  return suggestedClassicStep(data);
}
