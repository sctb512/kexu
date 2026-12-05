import type {
  Assignment,
  BootstrapData,
  ExportTemplate,
  ImportValidationRow,
  ScheduleEntry,
  TemplatePreview,
} from '../types';
import { buildPeriodTimes, DEFAULT_BELL_SCHEDULE } from './bellSchedule';

export const defaultBellSchedule = DEFAULT_BELL_SCHEDULE;

const teachers = [
  ['t-liu', 'T001', '刘老师'],
  ['t-zhang', 'T002', '张老师'],
  ['t-li', 'T003', '李老师'],
  ['t-wang', 'T004', '王老师'],
  ['t-chen', 'T005', '陈老师'],
  ['t-zhou', 'T006', '周老师'],
  ['t-zhao', 'T007', '赵老师'],
  ['t-sun', 'T008', '孙老师'],
  ['t-wu', 'T009', '吴老师'],
  ['t-lin', 'T010', '林老师'],
].map(([id, code, name]) => ({ id, code, name, mainGrades: ['七年级'], mainClasses: ['七（1）班'] }));

const subjectRows = [
  ['语文', '英语', '语文', '数学', '英语'],
  ['数学', '语文', '英语', '语文', '数学'],
  ['物理', '数学', '生物', '英语', '语文'],
  ['道德与法治', '物理', '体育', '历史', '物理'],
  ['地理', '生物', '历史', '物理', '美术'],
  ['体育', '音乐', '地理', '生物', '信息技术'],
  ['班会', '信息技术', '数学', '体育', '音乐'],
];

const subjectMeta: Record<string, [string, string, string, string]> = {
  语文: ['t-liu', '刘老师', 'r-201', '201教室'],
  数学: ['t-zhang', '张老师', 'r-201', '201教室'],
  英语: ['t-li', '李老师', 'r-201', '201教室'],
  物理: ['t-wang', '王老师', 'r-lab', '实验室1'],
  道德与法治: ['t-chen', '陈老师', 'r-201', '201教室'],
  体育: ['t-zhou', '周老师', 'r-gym', '体育馆'],
  地理: ['t-zhao', '赵老师', 'r-201', '201教室'],
  生物: ['t-sun', '孙老师', 'r-lab', '实验室1'],
  历史: ['t-chen', '陈老师', 'r-201', '201教室'],
  音乐: ['t-sun', '孙老师', 'r-music', '音乐室'],
  信息技术: ['t-wu', '吴老师', 'r-computer', '机房1'],
  美术: ['t-lin', '林老师', 'r-201', '201教室'],
  班会: ['t-liu', '刘老师', 'r-201', '201教室'],
};

export const mockAssignments: Assignment[] = Object.entries(subjectMeta)
  .filter(([subject]) => subject !== '班会')
  .map(([subject, [teacherId, teacherName, resourceId, resourceName]], index) => ({
    id: `assignment-${index + 1}`,
    classId: 'c-701',
    className: '七（1）班',
    grade: '七年级',
    subject,
    teacherId,
    teacherName,
    weeklyHours: ['语文', '数学', '英语'].includes(subject) ? 5 : ['物理', '体育'].includes(subject) ? 3 : 2,
    resourceId,
    resourceName,
  }));

export const mockEntries: ScheduleEntry[] = subjectRows.flatMap((subjects, periodIndex) =>
  subjects.map((subject, day) => {
    const [teacherId, teacherName, resourceId, resourceName] = subjectMeta[subject];
    return {
      id: `lesson-${day}-${periodIndex + 1}`,
      day,
      period: periodIndex + 1,
      subject,
      teacherId,
      teacherName,
      classId: 'c-701',
      className: '七（1）班',
      grade: '七年级',
      resourceId,
      resourceName,
    };
  }),
);

export const defaultRules = [
  { id: 'exact_weekly_hours', label: '课程周课时准确', description: '每个班级、每门科目必须排满课程与任课中填写的实际周课时', enabled: true, hard: true, weight: 'high' as const },
  { id: 'teacher_daily_limit', label: '教师每日正课上限', description: '每位教师每天正课不得超过 3 节', enabled: true, hard: true, weight: 'high' as const },
  { id: 'resource_conflict', label: '班级、教师和场地不冲突', description: '同一时段的班级、教师、教室和场地必须唯一', enabled: true, hard: true, weight: 'high' as const },
  { id: 'unavailable_slots', label: '禁排时段不可占用', description: '教师、班级、教室和场地的不可用时段不得安排课程', enabled: true, hard: true, weight: 'high' as const },
  { id: 'grade_schedule_boundary', label: '年级作息边界', description: '课程不得超出该年级设置的上午和下午正课节次', enabled: true, hard: true, weight: 'high' as const },
  { id: 'core_morning', label: '语数外上午优先', description: '上午优先科目尽量安排在各年级设置的上午课节', enabled: true, hard: false, weight: 'high' as const },
  { id: 'core_double_periods', label: '主科每周约两次连堂', description: '上午优先科目每周尽量安排约两天连续两节，课时不足时自动降低目标', enabled: true, hard: false, weight: 'high' as const },
  { id: 'non_core_afternoon', label: '其他科目下午优先', description: '未列入上午优先科目的课程尽量安排在下午', enabled: true, hard: false, weight: 'medium' as const },
  { id: 'core_early', label: '上午前三节优先主科', description: '上午优先科目尽量安排在精力更集中的第 1–3 节', enabled: false, hard: false, weight: 'medium' as const },
  { id: 'avoid_core_last', label: '主科避开当日末节', description: '上午优先科目尽量不安排在各年级当日最后一节', enabled: true, hard: false, weight: 'high' as const },
  { id: 'unpopular_balance', label: '不利时段均匀', description: '上午末节和当日末节按教师课时比例均匀分配', enabled: true, hard: false, weight: 'high' as const },
  { id: 'daily_balance', label: '教师日负荷均衡', description: '减少连续 3 节和单日课时过度集中', enabled: true, hard: false, weight: 'medium' as const },
  { id: 'avoid_three_consecutive', label: '避免教师连续 3 节', description: '尽量避免同一教师连续上 3 节正课，给自习和课后服务留出余量', enabled: true, hard: false, weight: 'high' as const },
  { id: 'avoid_first_last', label: '避免首末节落在同一天', description: '尽量避免同一教师同一天既上第一节又上最后一节', enabled: true, hard: false, weight: 'medium' as const },
  { id: 'subject_spread', label: '同科跨日分散', description: '同一班级同一科目尽量分散到不同日期', enabled: true, hard: false, weight: 'medium' as const },
  { id: 'teacher_gaps', label: '减少教师空档', description: '在不增加连续授课的前提下减少日内空档', enabled: false, hard: false, weight: 'low' as const },
  { id: 'unpopular_day_spread', label: '不利课节跨日分散', description: '同一教师的上午末节和当日末节尽量分散到不同日期', enabled: true, hard: false, weight: 'medium' as const },
  { id: 'subject_period_variety', label: '同科课节位置多样', description: '同一班级同一科目避免整周固定在同一个课节位置', enabled: false, hard: false, weight: 'low' as const },
];

export const emptyBootstrap: BootstrapData = {
  schoolName: '未设置学校',
  termTitle: '未设置学期',
  scheduleTitle: '课程表',
  status: '等待导入数据',
  teachers: [],
  classes: [],
  resources: [],
  gradeCurriculum: [],
  assignments: [],
  entries: [],
  rules: defaultRules,
  quality: {
    hardConflicts: 0,
    softScore: 0,
    morningCoreRate: 0,
    teacherBalance: 0,
    scheduled: 0,
    total: 0,
    warnings: [],
  },
  templates: [],
  operations: [],
  recoveryPoints: [],
  pendingCandidate: null,
  coreSubjects: ['语文', '数学', '英语'],
  periodConfig: { byGrade: [], maxPeriods: 7, maxMorning: 4, maxAfternoon: 3, times: buildPeriodTimes(defaultBellSchedule, 4, 3) },
  bellSchedule: defaultBellSchedule,
  lastSolvedAt: '—',
  subjects: [],
  workflowMode: 'classic',
};

export const mockBootstrap: BootstrapData = {
  schoolName: '实验学校',
  termTitle: '2026年秋季学期',
  scheduleTitle: '实验学校课程表',
  status: '草稿 · 已保存',
  teachers,
  classes: [
    { id: 'c-701', code: 'C701', name: '七（1）班', grade: '七年级', headTeacher: '刘老师', classroom: '201教室' },
    { id: 'c-702', code: 'C702', name: '七（2）班', grade: '七年级', headTeacher: '陈老师', classroom: '202教室' },
    { id: 'c-801', code: 'C801', name: '八（1）班', grade: '八年级', headTeacher: '王老师', classroom: '301教室' },
  ],
  resources: [
    { id: 'r-201', code: 'R201', name: '201教室', type: 'classroom', capacity: 45 },
    { id: 'r-202', code: 'R202', name: '202教室', type: 'classroom', capacity: 45 },
    { id: 'r-lab', code: 'LAB1', name: '实验室1', type: 'venue', capacity: 48 },
    { id: 'r-music', code: 'MUSIC', name: '音乐室', type: 'venue', capacity: 45 },
    { id: 'r-gym', code: 'GYM', name: '体育馆', type: 'venue', capacity: 120 },
    { id: 'r-computer', code: 'PC1', name: '机房1', type: 'venue', capacity: 50 },
  ],
  gradeCurriculum: mockAssignments.map((item, index) => ({ id: `curriculum-${index + 1}`, grade: item.grade, subject: item.subject, weeklyHours: item.weeklyHours })),
  assignments: mockAssignments,
  entries: mockEntries,
  rules: defaultRules,
  quality: {
    hardConflicts: 0,
    softScore: 94,
    morningCoreRate: 96,
    teacherBalance: 91,
    scheduled: 438,
    total: 452,
    warnings: [
      { id: 'w1', kind: 'teacher-unpopular', teacherId: 't-wang', title: '王老师 上午末节偏多', detail: '不利课节占比偏高，建议继续均衡' },
      { id: 'w2', kind: 'teacher-consecutive', teacherId: 't-li', day: 3, title: '李老师 周四连续3节', detail: '已安排第 1–3 节，建议不超过 2 节' },
    ],
  },
  templates: [],
  operations: [
    { id: 'op1', action: '自动排课', detail: '生成草稿 v3，硬冲突 0，软规则满足 94%', createdAt: '2026-08-25 10:32:18', undoable: false },
    { id: 'op2', action: '修改规则', detail: '语数外上午优先调整为高优先级', createdAt: '2026-08-25 10:18:43', undoable: false },
    { id: 'op3', action: '导入数据', detail: '导入 126 条任课安排，通过 119 条', createdAt: '2026-08-25 09:46:05', undoable: false },
  ],
  recoveryPoints: [
    { id: 'recovery-demo', reason: '重新自动排课前', createdAt: '2026-08-25 10:18:40', summary: { schoolName: '实验学校', termTitle: '2026年秋季学期', classes: 3, teachers: 10, assignments: 12, lessons: 35 } },
  ],
  pendingCandidate: null,
  coreSubjects: ['语文', '数学', '英语'],
  periodConfig: {
    byGrade: [
      { grade: '七年级', morning: 4, afternoon: 3, total: 7 },
      { grade: '八年级', morning: 4, afternoon: 3, total: 7 },
    ],
    maxPeriods: 7,
    maxMorning: 4,
    maxAfternoon: 3,
    times: buildPeriodTimes(defaultBellSchedule, 4, 3),
  },
  bellSchedule: defaultBellSchedule,
  lastSolvedAt: '2026-08-25 10:32:18',
  subjects: ['语文', '数学', '英语', '物理', '道德与法治', '体育', '地理', '生物', '历史', '音乐', '信息技术', '美术'],
  workflowMode: 'classic',
};

export const demoValidationRows: ImportValidationRow[] = [
  { status: 'passed', sheet: '课程与任课', row: 2, grade: '七年级', className: '七（1）班', subject: '语文', teacher: '张晓华', weeklyHours: 5, message: '-' },
  { status: 'passed', sheet: '课程与任课', row: 3, grade: '七年级', className: '七（1）班', subject: '数学', teacher: '李明', weeklyHours: 5, message: '-' },
  { status: 'passed', sheet: '课程与任课', row: 4, grade: '七年级', className: '七（1）班', subject: '英语', teacher: '王丽', weeklyHours: 4, message: '-' },
  { status: 'warning', sheet: '学期设置', row: 36, grade: '', className: '', subject: '', teacher: '', weeklyHours: '', message: '下午第2节前未设置休息时间，相邻两节课将连续开始' },
  { status: 'error', sheet: '课程与任课', row: 8, grade: '八年级', className: '八（1）班', subject: '数学', teacher: '李明', weeklyHours: 5, message: '同一班级的同一科目只能填写一次' },
];

export const demoTemplatePreview: TemplatePreview = {
  sheetNames: ['课表模板'],
  selectedSheet: '课表模板',
  merges: ['A1:F1', 'A2:F2'],
  warnings: [],
  cells: Array.from({ length: 14 }, (_, row) =>
    Array.from({ length: 8 }, (_, col) => ({
      address: `${String.fromCharCode(65 + col)}${row + 1}`,
      value:
        row === 0 && col === 0
          ? '实验学校 2026年秋季学期'
          : row === 1 && col === 0
            ? '班级课表'
            : row === 4 && col === 0
              ? '节次'
              : row === 4 && col > 0 && col < 6
                ? `周${['一', '二', '三', '四', '五'][col - 1]}`
                : row > 4 && col === 0
                  ? `第${row - 4}节`
                  : '',
    })),
  ),
};

export function createDemoTemplate(exportType: ExportTemplate['exportType']): ExportTemplate {
  return {
    id: `demo-${Date.now()}`,
    name: '学校标准课表模板',
    exportType,
    fileName: '学校标准课表模板.xlsx',
    active: true,
    createdAt: new Date().toLocaleString('zh-CN', { hour12: false }),
    mapping: {
      sheetName: '课表模板',
      fields: { school_name: 'A1', term_title: 'A2', schedule_title: 'A3', entity_name: 'A4' },
      grid: { anchor: 'B6', dayLabelAnchor: 'B5', periodLabelAnchor: 'A6', orientation: 'days-columns', cellFormat: 'subject-teacher' },
      cloneStrategy: 'sheet-per-entity',
      sheetNamePattern: '{对象名称}',
      fileNamePattern: '{学期}-{课表类型}.xlsx',
    },
  };
}
