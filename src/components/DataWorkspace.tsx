import { useMemo, useState } from 'react';
import { Building2, Check, ChevronDown, Clock3, FileSpreadsheet, Pencil, Plus, Save, Search, School, Users, X } from 'lucide-react';
import type { ToastState } from '../App';
import { api } from '../lib/api';
import { confirmScheduleInvalidation } from '../lib/planChange';
import type { Assignment, BootstrapData, SchoolClass, SchoolClassInput, Teacher } from '../types';

type DataTab = 'classes' | 'courses' | 'teachers' | 'resources';

interface Props {
  data: BootstrapData;
  onDataChange: (data: BootstrapData) => void;
  onImport: () => void;
  notify: (message: string, type?: ToastState['type']) => void;
}

interface CourseDraft { assignmentId: string; curriculumId: string; weeklyHours: number; teacherId: string; teacherName: string }

const dayLabels = ['周一', '周二', '周三', '周四', '周五'];
const emptyClassDraft = (): SchoolClassInput => ({ grade: '', code: '', name: '', headTeacher: '', classroom: '' });
const automaticClassCode = () => `C-${Date.now().toString(36)}`;

export function DataWorkspace({ data, onDataChange, onImport, notify }: Props) {
  const [tab, setTab] = useState<DataTab>('classes');
  const [query, setQuery] = useState('');
  const [classDraft, setClassDraft] = useState<SchoolClassInput | null>(null);
  const [courseDraft, setCourseDraft] = useState<CourseDraft | null>(null);
  const [teacherDraft, setTeacherDraft] = useState<Teacher | null>(null);
  const normalized = query.trim().toLowerCase();

  const classes = useMemo(() => data.classes.filter((item) => `${item.name}${item.grade}`.toLowerCase().includes(normalized)), [data.classes, normalized]);
  const assignments = useMemo(() => data.assignments.filter((item) => `${item.grade}${item.className}${item.subject}${item.teacherName}`.toLowerCase().includes(normalized)), [data.assignments, normalized]);
  const teachers = useMemo(() => data.teachers.filter((item) => `${item.name}${item.mainGrades.join('')}${item.mainClasses.join('')}`.toLowerCase().includes(normalized)), [data.teachers, normalized]);
  const resources = useMemo(() => data.resources.filter((item) => `${item.name}${item.type}`.toLowerCase().includes(normalized)), [data.resources, normalized]);
  const classCourseCounts = useMemo(() => {
    const counts = new Map<string, number>();
    data.assignments.forEach((item) => counts.set(item.classId, (counts.get(item.classId) ?? 0) + 1));
    return counts;
  }, [data.assignments]);
  const teacherWeeklyHours = useMemo(() => {
    const hours = new Map<string, number>();
    data.assignments.forEach((item) => hours.set(item.teacherId, (hours.get(item.teacherId) ?? 0) + item.weeklyHours));
    return hours;
  }, [data.assignments]);
  const rowCount = tab === 'classes' ? classes.length : tab === 'courses' ? assignments.length : tab === 'teachers' ? teachers.length : resources.length;

  const beginClassEdit = (schoolClass: SchoolClass) => {
    setClassDraft({ id: schoolClass.id, grade: schoolClass.grade, code: schoolClass.code, name: schoolClass.name, headTeacher: schoolClass.headTeacher, classroom: schoolClass.classroom });
  };

  const saveClass = async () => {
    if (!classDraft) return;
    const grade = classDraft.grade.trim();
    const name = classDraft.name.trim();
    if (!grade || !name) { notify('年级和班级名称不能为空', 'error'); return; }
    if (!confirmScheduleInvalidation(data, classDraft.id ? '修改班级信息' : '新增班级')) return;
    try {
      onDataChange(await api.upsertClasses([{ ...classDraft, grade, name, code: classDraft.code.trim() || automaticClassCode() }]));
      setClassDraft(null);
      notify(classDraft.id ? '班级信息已更新' : '班级已添加');
    } catch (error) { notify((error as Error).message, 'error'); }
  };

  const beginCourseEdit = (assignment: Assignment) => {
    const curriculum = data.gradeCurriculum.find((item) => item.grade === assignment.grade && item.subject === assignment.subject);
    setCourseDraft({ assignmentId: assignment.id, curriculumId: curriculum?.id ?? '', weeklyHours: curriculum?.weeklyHours ?? assignment.weeklyHours, teacherId: assignment.teacherId, teacherName: assignment.teacherName });
  };

  const saveCourse = async () => {
    if (!courseDraft) return;
    const assignment = data.assignments.find((item) => item.id === courseDraft.assignmentId);
    const curriculum = data.gradeCurriculum.find((item) => item.id === courseDraft.curriculumId);
    const teacher = data.teachers.find((item) => item.id === courseDraft.teacherId);
    if (!assignment || !curriculum || !teacher) return;
    if (!courseDraft.teacherName.trim()) { notify('教师姓名不能为空', 'error'); return; }
    if (!confirmScheduleInvalidation(data, '修正课程与任课数据')) return;
    try {
      let updated = data;
      if (curriculum.weeklyHours !== Number(courseDraft.weeklyHours)) updated = await api.upsertCurriculum([{ ...curriculum, weeklyHours: Number(courseDraft.weeklyHours) }]);
      if (teacher.name !== courseDraft.teacherName.trim()) updated = await api.updateTeachers([{ id: teacher.id, name: courseDraft.teacherName.trim(), unavailable: teacher.unavailable }]);
      onDataChange(updated);
      setCourseDraft(null);
      notify('课程与任课已同步更新');
    } catch (error) { notify((error as Error).message, 'error'); }
  };

  const toggleUnavailable = (day: number, period: number) => {
    setTeacherDraft((current) => {
      if (!current) return current;
      const exists = (current.unavailable ?? []).some((slot) => slot.day === day && slot.period === period);
      return { ...current, unavailable: exists ? (current.unavailable ?? []).filter((slot) => slot.day !== day || slot.period !== period) : [...(current.unavailable ?? []), { day, period }] };
    });
  };

  const saveTeacher = async () => {
    if (!teacherDraft) return;
    const previous = data.teachers.find((item) => item.id === teacherDraft.id);
    const unavailableChanged = JSON.stringify(previous?.unavailable ?? []) !== JSON.stringify(teacherDraft.unavailable ?? []);
    if (unavailableChanged && !confirmScheduleInvalidation(data, '修改教师禁排时段')) return;
    try {
      onDataChange(await api.updateTeachers([{ id: teacherDraft.id, name: teacherDraft.name.trim(), unavailable: teacherDraft.unavailable }]));
      setTeacherDraft(null);
      notify('教师姓名和禁排时段已保存');
    } catch (error) { notify((error as Error).message, 'error'); }
  };

  return (
    <div className="workspace-page data-page">
      <div className="page-heading"><div><h1>基础数据</h1><p>按真实业务字段查看和修正班级、课程与任课；内部匹配编号已隐藏</p></div><div className="heading-actions"><button className="button primary" onClick={onImport}><Plus size={16} />从 Excel 导入</button></div></div>
      <div className="data-summary">
        <div><School size={20} /><span><strong>{data.classes.length}</strong><small>个班级</small></span></div>
        <div><FileSpreadsheet size={20} /><span><strong>{data.assignments.length}</strong><small>条课程任课</small></span></div>
        <div><Users size={20} /><span><strong>{data.teachers.length}</strong><small>名教师</small></span></div>
        <div><Building2 size={20} /><span><strong>{data.resources.length}</strong><small>个可选资源</small></span></div>
      </div>
      <section className="data-list-panel">
        <div className="data-list-toolbar">
          <div className="segmented-tabs">
            <button className={tab === 'classes' ? 'active' : ''} onClick={() => setTab('classes')}>班级</button>
            <button className={tab === 'courses' ? 'active' : ''} onClick={() => setTab('courses')}>课程与任课</button>
            <button className={tab === 'teachers' ? 'active' : ''} onClick={() => setTab('teachers')}>教师</button>
            {data.resources.length || tab === 'resources' ? <button className={tab === 'resources' ? 'active optional' : 'optional'} onClick={() => setTab('resources')}>教室与场地（选填）</button> : (
              <details className="optional-data-menu"><summary>可选数据<ChevronDown size={14} /></summary><div><button onClick={(event) => { setTab('resources'); event.currentTarget.closest('details')?.removeAttribute('open'); }}>教室与场地（选填）</button></div></details>
            )}
          </div>
          <div className="data-toolbar-actions">
            {tab === 'classes' ? <button className="button subtle compact" onClick={() => setClassDraft(emptyClassDraft())}><Plus size={14} />新增班级</button> : null}
            <label className="search-input"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索业务名称" /></label>
          </div>
        </div>
        <div className="data-table-scroll modern-data-scroll">
          <table className="data-table">
            {tab === 'classes' ? <><thead><tr><th>年级</th><th>班级名称</th><th>任课数量</th><th>状态</th><th>操作</th></tr></thead><tbody>
              {classDraft && !classDraft.id ? <tr className="inline-data-editor"><td><input aria-label="年级" autoFocus value={classDraft.grade} onChange={(event) => setClassDraft({ ...classDraft, grade: event.target.value })} placeholder="2026级" /></td><td><input aria-label="班级名称" value={classDraft.name} onChange={(event) => setClassDraft({ ...classDraft, name: event.target.value })} placeholder="2026级1班" /></td><td>—</td><td><span className="active-status pending">待保存</span></td><td><div className="plan-row-actions"><button aria-label="保存班级" onClick={() => void saveClass()}><Save size={15} /></button><button aria-label="取消新增" onClick={() => setClassDraft(null)}><X size={15} /></button></div></td></tr> : null}
              {classes.map((item) => classDraft?.id === item.id ? <tr key={item.id} className="inline-data-editor"><td><input aria-label="年级" autoFocus value={classDraft.grade} onChange={(event) => setClassDraft({ ...classDraft, grade: event.target.value })} /></td><td><input aria-label="班级名称" value={classDraft.name} onChange={(event) => setClassDraft({ ...classDraft, name: event.target.value })} /></td><td>{classCourseCounts.get(item.id) ?? 0} 门</td><td><span className="active-status pending">待保存</span></td><td><div className="plan-row-actions"><button aria-label="保存班级" onClick={() => void saveClass()}><Save size={15} /></button><button aria-label="取消编辑" onClick={() => setClassDraft(null)}><X size={15} /></button></div></td></tr> : <tr key={item.id}><td>{item.grade}</td><td><strong>{item.name}</strong></td><td>{classCourseCounts.get(item.id) ?? 0} 门</td><td><span className="active-status">已识别</span></td><td><button className="table-text-button" onClick={() => beginClassEdit(item)}><Pencil size={14} />修正</button></td></tr>)}
            </tbody></> : null}
            {tab === 'courses' ? <><thead><tr><th>年级</th><th>班级</th><th>科目</th><th>每班周课时</th><th>教师姓名</th><th>操作</th></tr></thead><tbody>{assignments.map((item) => courseDraft?.assignmentId === item.id ? <tr key={item.id} className="inline-data-editor"><td>{item.grade}</td><td>{item.className}</td><td>{item.subject}</td><td><input aria-label="每班周课时" type="number" min={1} max={20} value={courseDraft.weeklyHours} onChange={(event) => setCourseDraft({ ...courseDraft, weeklyHours: Number(event.target.value) })} /></td><td><input aria-label="教师姓名" value={courseDraft.teacherName} onChange={(event) => setCourseDraft({ ...courseDraft, teacherName: event.target.value })} /></td><td><div className="plan-row-actions"><button aria-label="保存课程任课" onClick={() => void saveCourse()}><Save size={15} /></button><button aria-label="取消编辑" onClick={() => setCourseDraft(null)}><X size={15} /></button></div></td></tr> : <tr key={item.id}><td>{item.grade}</td><td><strong>{item.className}</strong></td><td>{item.subject}</td><td>{item.weeklyHours} 节</td><td>{item.teacherName}</td><td><button className="table-text-button" onClick={() => beginCourseEdit(item)}><Pencil size={14} />修正</button></td></tr>)}</tbody></> : null}
            {tab === 'teachers' ? <><thead><tr><th>教师姓名</th><th>主要年级</th><th>主要班级</th><th>周课时</th><th>禁排时段</th><th>操作</th></tr></thead><tbody>{teachers.map((item) => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{item.mainGrades.join('、') || '—'}</td><td>{item.mainClasses.join('、') || '—'}</td><td>{teacherWeeklyHours.get(item.id) ?? 0} 节</td><td>{item.unavailable?.length ? `${item.unavailable.length} 个时段` : '无'}</td><td><button className="table-text-button" onClick={() => setTeacherDraft({ ...item, unavailable: [...(item.unavailable ?? [])] })}><Clock3 size={14} />姓名与禁排</button></td></tr>)}</tbody></> : null}
            {tab === 'resources' ? <><thead><tr><th>名称</th><th>类型</th><th>容量</th><th>不可用时段</th><th>状态</th></tr></thead><tbody>{resources.map((item) => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{item.type === 'classroom' ? '教室' : '专用场地'}</td><td>{item.capacity} 人</td><td>{item.unavailable?.length ? `${item.unavailable.length} 个时段` : '—'}</td><td><span className="active-status">可用</span></td></tr>)}</tbody></> : null}
          </table>
          {!rowCount && !(tab === 'classes' && classDraft) ? <div className="data-empty-state"><FileSpreadsheet size={28} /><strong>{normalized ? '没有匹配的数据' : tab === 'resources' ? '尚未设置教室或场地' : '尚未导入对应数据'}</strong><p>{normalized ? '请更换搜索关键词。' : tab === 'resources' ? '教室和场地是选填内容，不影响普通课表的自动排课。' : '建议下载两表模板，一次导入学期设置和课程与任课。'}</p>{!normalized && tab !== 'resources' ? <button className="button outline-primary" onClick={onImport}>进入数据导入</button> : null}</div> : null}
        </div>
      </section>

      {teacherDraft ? <div className="modal-backdrop" role="presentation"><section className="modal teacher-edit-modal" role="dialog" aria-modal="true" aria-labelledby="teacher-edit-title"><div className="modal-header"><div><h2 id="teacher-edit-title">教师姓名与禁排时段</h2><p>勾选教师不能上课的时段；保存禁排变化后需要重新自动排课</p></div><button className="icon-button" onClick={() => setTeacherDraft(null)} aria-label="关闭"><X size={19} /></button></div><div className="teacher-edit-body"><label><span>教师姓名</span><input value={teacherDraft.name} onChange={(event) => setTeacherDraft({ ...teacherDraft, name: event.target.value })} /></label><div className="unavailable-grid" style={{ gridTemplateColumns: `72px repeat(${data.periodConfig.maxPeriods}, minmax(52px, 1fr))` }}><span />{Array.from({ length: data.periodConfig.maxPeriods }, (_, index) => <b key={index}>第{index + 1}节</b>)}{dayLabels.flatMap((day, dayIndex) => [<strong key={`${day}-label`}>{day}</strong>, ...Array.from({ length: data.periodConfig.maxPeriods }, (_, index) => { const period = index + 1; const checked = (teacherDraft.unavailable ?? []).some((slot) => slot.day === dayIndex && slot.period === period); return <button type="button" key={`${day}-${period}`} className={checked ? 'selected' : ''} aria-pressed={checked} onClick={() => toggleUnavailable(dayIndex, period)}>{checked ? <Check size={14} /> : null}</button>; })])}</div></div><div className="modal-footer"><button className="button subtle" onClick={() => setTeacherDraft(null)}>取消</button><button className="button primary" onClick={() => void saveTeacher()}><Save size={16} />保存教师资料</button></div></section></div> : null}
    </div>
  );
}
