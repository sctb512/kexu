import { useMemo, useState } from 'react';
import { AlertTriangle, Check, ClipboardPaste, Copy, FileSpreadsheet, Pencil, Plus, Save, Search, Trash2, X } from 'lucide-react';
import type { ToastState } from '../App';
import { api } from '../lib/api';
import { parsePastedRows } from '../lib/paste';
import { confirmScheduleInvalidation } from '../lib/planChange';
import { planningReadiness } from '../lib/readiness';
import type { Assignment, BootstrapData, TeachingPlanInput } from '../types';

interface Props { data: BootstrapData; onDataChange: (data: BootstrapData) => void; onNext: () => void; notify: (message: string, type?: ToastState['type']) => void }

const emptyDraft = (data: BootstrapData): TeachingPlanInput => ({ classId: data.classes[0]?.id ?? '', subject: '', teacherCode: '', teacherName: '', resourceId: '' });

export function TeachingPlanWorkspace({ data, onDataChange, onNext, notify }: Props) {
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<TeachingPlanInput>(() => emptyDraft(data));
  const [showPaste, setShowPaste] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState('');
  const filtered = useMemo(() => data.assignments.filter((item) => `${item.grade}${item.className}${item.subject}${item.teacherName}`.toLowerCase().includes(query.trim().toLowerCase())), [data.assignments, query]);
  const readiness = useMemo(() => planningReadiness(data), [data]);
  const { teacherLoads, overloaded, missing } = readiness;
  const teacherFor = (item: Assignment) => data.teachers.find((teacher) => teacher.id === item.teacherId);
  const teacherCodeForName = (name: string, fallback = '') => data.teachers.find((teacher) => teacher.name === name.trim())?.code || fallback || `T-${Date.now().toString(36)}`;

  const edit = (item: Assignment) => {
    const teacher = teacherFor(item);
    setEditingId(item.id);
    setDraft({ id: item.id, classId: item.classId, subject: item.subject, teacherCode: teacher?.code ?? '', teacherName: item.teacherName, resourceId: item.resourceId ?? '' });
  };
  const save = async () => {
    if (!confirmScheduleInvalidation(data, draft.id ? '修改教师任课' : '新增教师任课')) return;
    try {
      const currentAssignment = draft.id ? data.assignments.find((item) => item.id === draft.id) : undefined;
      const currentTeacher = currentAssignment ? data.teachers.find((item) => item.id === currentAssignment.teacherId) : undefined;
      if (currentTeacher && currentTeacher.name !== draft.teacherName.trim()) {
        await api.updateTeachers([{ id: currentTeacher.id, name: draft.teacherName.trim(), unavailable: currentTeacher.unavailable }]);
      }
      onDataChange(await api.upsertTeachingPlan([{ ...draft, subject: draft.subject.trim(), teacherCode: teacherCodeForName(draft.teacherName, draft.teacherCode.trim()), teacherName: draft.teacherName.trim() }]));
      setEditingId(null); setDraft(emptyDraft(data)); notify(draft.id ? '教师任课已更新，周课时按年级课程同步' : '教师任课已添加');
    } catch (error) { notify((error as Error).message, 'error'); }
  };
  const remove = async (item: Assignment) => {
    const scheduleWarning = data.entries.length ? '\n\n当前已有排课草稿，删除后会清空现有课表并需要重新自动排课。' : '';
    if (!window.confirm(`确认删除“${item.className} · ${item.subject} · ${item.teacherName}”？${scheduleWarning}`)) return;
    try { onDataChange(await api.deleteAssignment(item.id)); notify('教师任课已删除'); }
    catch (error) { notify((error as Error).message, 'error'); }
  };
  const commitPaste = async () => {
    try {
      const parsed = parsePastedRows(pasteText, ['班级', '班级名称', '科目', '教师', '教师姓名']);
      const rows = parsed.rows.map(({ cells, rowNumber }, index) => {
        const [classValue, subject, teacherName] = cells;
        const classItem = data.classes.find((item) => item.code === classValue || item.name === classValue);
        if (!classItem) throw new Error(`第 ${rowNumber} 行班级“${classValue || '空'}”不存在`);
        if (!subject || !teacherName) throw new Error(`第 ${rowNumber} 行科目和教师姓名不能为空`);
        if (!data.gradeCurriculum.some((item) => item.grade === classItem.grade && item.subject === subject)) throw new Error(`第 ${rowNumber} 行${classItem.grade}${subject}尚未设置周课时`);
        return { classId: classItem.id, subject, teacherCode: teacherCodeForName(teacherName, `T-${Date.now().toString(36)}-${index + 1}`), teacherName };
      });
      if (!rows.length) throw new Error('请先粘贴教师任课表格内容');
      if (!confirmScheduleInvalidation(data, '批量导入教师任课')) return;
      onDataChange(await api.upsertTeachingPlan(rows)); setShowPaste(false); setPasteText(''); notify(`已导入 ${rows.length} 条教师任课${parsed.skippedHeader ? '，已自动忽略表头' : ''}`);
    } catch (error) { setPasteError((error as Error).message); }
  };
  const copy = async (item: Assignment) => {
    await navigator.clipboard?.writeText([item.className, item.subject, item.teacherName].join('\t'));
    notify('已复制选中任课');
  };

  const editorRow = (key: string) => {
    const classItem = data.classes.find((item) => item.id === draft.classId);
    const availableSubjects = data.gradeCurriculum.filter((item) => item.grade === classItem?.grade);
    return <tr key={key} className="plan-edit-row"><td>{classItem?.grade ?? '—'}</td><td><select aria-label="班级" value={draft.classId} onChange={(event) => setDraft((current) => ({ ...current, classId: event.target.value, subject: '' }))}>{data.classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></td><td><select aria-label="科目" autoFocus value={draft.subject} onChange={(event) => setDraft((current) => ({ ...current, subject: event.target.value }))}><option value="">请选择</option>{availableSubjects.map((item) => <option key={item.id} value={item.subject}>{item.subject}（{item.weeklyHours}节）</option>)}</select></td><td><input aria-label="教师姓名" value={draft.teacherName} onChange={(event) => { const name = event.target.value; const teacher = data.teachers.find((item) => item.name === name); setDraft((current) => ({ ...current, teacherName: name, teacherCode: teacher?.code ?? current.teacherCode })); }} list="teacher-name-options" placeholder="直接填写姓名" /></td><td><div className="plan-row-actions"><button aria-label="保存任课" onClick={save}><Save size={15} /></button><button aria-label="取消" onClick={() => setEditingId(null)}><X size={15} /></button></div></td></tr>;
  };

  return <div className="classic-plan-page">
    <section className="classic-plan-main"><div className="page-heading classic-plan-heading"><div><span className="classic-step-kicker">经典流程 · 第 4 步</span><h1>设置教师任课</h1><p>只填写班级、科目和教师姓名；周课时自动取自上一步</p></div><label className="search-input"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索班级、科目或教师" /></label></div><div className="classic-plan-toolbar"><button className="button primary" disabled={!data.classes.length || !data.gradeCurriculum.length} onClick={() => { setEditingId('new'); setDraft(emptyDraft(data)); }}><Plus size={16} />新增任课</button><button className="button subtle" disabled={!data.classes.length || !data.gradeCurriculum.length} onClick={() => { setPasteError(''); setShowPaste(true); }}><ClipboardPaste size={16} />从 Excel 粘贴</button><span>{data.teachers.length} 名教师 · {data.assignments.length} 条任课 · {data.assignments.reduce((sum, item) => sum + item.weeklyHours, 0)} 节/周</span></div><div className="classic-plan-table-wrap"><table className="classic-plan-table teaching-table"><thead><tr><th>年级</th><th>班级</th><th>科目/周课时</th><th>教师姓名</th><th>操作</th></tr></thead><tbody>{editingId === 'new' ? editorRow('new') : null}{filtered.map((item) => editingId === item.id ? editorRow(item.id) : <tr key={item.id}><td>{item.grade}</td><td><strong>{item.className}</strong></td><td>{item.subject} <small className="derived-hours">{item.weeklyHours}节</small></td><td>{item.teacherName}</td><td><div className="plan-row-actions"><button aria-label="编辑任课" onClick={() => edit(item)}><Pencil size={14} /></button><button aria-label="复制任课" onClick={() => void copy(item)}><Copy size={14} /></button><button aria-label="删除任课" onClick={() => void remove(item)}><Trash2 size={14} /></button></div></td></tr>)}</tbody></table>{!filtered.length && editingId !== 'new' ? <div className="plan-empty"><FileSpreadsheet size={28} /><strong>{query ? '没有匹配的教师任课' : '尚未导入教师任课'}</strong><p>{query ? '请更换搜索关键词。' : '从 Excel 粘贴“班级、科目、教师姓名”三列即可。'}</p></div> : null}</div><datalist id="teacher-name-options">{data.teachers.map((teacher) => <option key={teacher.id} value={teacher.name} />)}</datalist></section>
    <aside className="plan-validation-rail"><div className="panel-title"><h2>任课完整性预检</h2><Check size={19} /></div><div className={missing.length ? 'plan-check-count error' : 'plan-check-count passed'}><AlertTriangle size={18} /><span><strong>{missing.length ? '仍有课程未分配教师' : '所有课程均已分配教师'}</strong><small>{missing.length ? missing.slice(0, 2).map((item) => `${item.className}·${item.subject}`).join('、') + (missing.length > 2 ? '…' : '') : '可以继续检查教师负荷'}</small></span><b>{missing.length}</b></div><div className={overloaded.length ? 'plan-check-count error' : 'plan-check-count passed'}><AlertTriangle size={18} /><span><strong>{overloaded.length ? '存在超载教师' : '教师周容量可行'}</strong><small>容量已扣除教师禁排时段，且每日最多 3 节</small></span><b>{overloaded.length}</b></div><div className="teacher-load-list">{teacherLoads.slice(0, 8).map(({ teacher, hours, capacity, overloaded: isOverloaded }) => <div key={teacher.id} className={isOverloaded ? 'overload' : ''}><span>{teacher.name}</span><b>{hours}/{capacity}</b></div>)}</div><div className="classic-tip"><AlertTriangle size={16} /><p>教室或场地为选填；只有实验室、音乐室等专用资源需要指定。</p></div><button className="button primary full plan-next" disabled={!readiness.teachingReady} title={readiness.teachingReady ? '进入排课条件设置' : '请先补齐全部课程任课并处理超载教师'} onClick={onNext}>下一步：选择条件并排课<Check size={16} /></button></aside>
    {showPaste ? <div className="modal-backdrop" role="presentation"><section className="modal paste-modal" role="dialog" aria-modal="true"><div className="modal-header"><div><h2>粘贴教师任课</h2><p>列顺序：班级、科目、教师姓名</p></div><button className="icon-button" onClick={() => setShowPaste(false)} aria-label="关闭"><X size={19} /></button></div><div className="paste-body"><textarea autoFocus value={pasteText} onChange={(event) => { setPasteText(event.target.value); setPasteError(''); }} placeholder={'班级\t科目\t教师姓名\n2026级1班\t语文\t刘老师'} />{pasteError ? <p><AlertTriangle size={15} />{pasteError}</p> : <small>可直接连同 Excel 表头一起粘贴；同名教师会自动合并，内部编号由系统生成。</small>}</div><div className="modal-footer"><button className="button subtle" onClick={() => setShowPaste(false)}>取消</button><button className="button primary" onClick={commitPaste}><ClipboardPaste size={16} />校验并保存</button></div></section></div> : null}
  </div>;
}
