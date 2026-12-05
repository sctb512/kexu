import { describe, expect, it } from 'vitest';
import { planningReadiness } from '../lib/readiness';
import { emptyBootstrap } from '../lib/mockData';

describe('经典流程排课预检', () => {
  it('同时识别缺失任课和扣除禁排后的教师容量', () => {
    const data = structuredClone(emptyBootstrap);
    data.classes = [
      { id: 'c1', code: 'C1', name: '七（1）班', grade: '七年级', headTeacher: '', classroom: '' },
      { id: 'c2', code: 'C2', name: '七（2）班', grade: '七年级', headTeacher: '', classroom: '' },
    ];
    data.periodConfig = { byGrade: [{ grade: '七年级', morning: 4, afternoon: 3, total: 7 }], maxPeriods: 7, maxMorning: 4, maxAfternoon: 3, times: data.periodConfig.times };
    data.gradeCurriculum = [
      { id: 'g1', grade: '七年级', subject: '语文', weeklyHours: 5 },
      { id: 'g2', grade: '七年级', subject: '数学', weeklyHours: 5 },
    ];
    data.teachers = [{
      id: 't1', code: 'T1', name: '刘老师', mainGrades: ['七年级'], mainClasses: ['七（1）班'],
      unavailable: Array.from({ length: 4 }, (_, day) => Array.from({ length: 6 }, (__, period) => ({ day, period: period + 1 }))).flat(),
    }];
    data.assignments = [
      { id: 'a1', classId: 'c1', className: '七（1）班', grade: '七年级', subject: '语文', teacherId: 't1', teacherName: '刘老师', weeklyHours: 14 },
    ];
    const readiness = planningReadiness(data);
    expect(readiness.missing).toHaveLength(3);
    expect(readiness.teacherLoads[0].capacity).toBe(7);
    expect(readiness.overloaded).toHaveLength(1);
    expect(readiness.teachingReady).toBe(false);
  });

  it('空项目、准备完成和合法草稿使用明确的生命周期状态', () => {
    const empty = structuredClone(emptyBootstrap);
    expect(planningReadiness(empty).lifecycle.label).toBe('尚未设置');
    const data = structuredClone(emptyBootstrap);
    data.schoolName = '实验学校';
    data.termTitle = '2026年秋季学期';
    data.classes = [{ id: 'c1', code: 'C1', name: '一班', grade: '一年级', headTeacher: '', classroom: '' }];
    data.periodConfig.byGrade = [{ grade: '一年级', morning: 4, afternoon: 2, total: 6 }];
    data.gradeCurriculum = [{ id: 'g1', grade: '一年级', subject: '语文', weeklyHours: 5 }];
    data.teachers = [{ id: 't1', code: 'T1', name: '刘老师', mainGrades: ['一年级'], mainClasses: ['一班'] }];
    data.assignments = [{ id: 'a1', classId: 'c1', className: '一班', grade: '一年级', subject: '语文', teacherId: 't1', teacherName: '刘老师', weeklyHours: 5 }];
    expect(planningReadiness(data).lifecycle.label).toBe('可以开始排课');
    data.entries = [{ id: 'e1', day: 0, period: 1, classId: 'c1', className: '一班', grade: '一年级', subject: '语文', teacherId: 't1', teacherName: '刘老师' }];
    expect(planningReadiness(data).lifecycle.label).toBe('合法草稿 · 已保存');
  });
});
