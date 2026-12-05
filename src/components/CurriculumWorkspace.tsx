import { useMemo, useState } from 'react';
import { AlertTriangle, Check, ClipboardPaste, Copy, FileSpreadsheet, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import type { ToastState } from '../App';
import { api } from '../lib/api';
import { parsePastedRows } from '../lib/paste';
import { confirmScheduleInvalidation } from '../lib/planChange';
import { curriculumCapacity } from '../lib/readiness';
import type { BootstrapData, GradeCurriculum, GradeCurriculumInput } from '../types';

interface Props { data: BootstrapData; onDataChange: (data: BootstrapData) => void; onNext: () => void; notify: (message: string, type?: ToastState['type']) => void }

const emptyDraft = (data: BootstrapData): GradeCurriculumInput => ({ grade: data.classes[0]?.grade ?? '', subject: '', weeklyHours: 1 });

export function CurriculumWorkspace({ data, onDataChange, onNext, notify }: Props) {
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<GradeCurriculumInput>(() => emptyDraft(data));
  const [showPaste, setShowPaste] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState('');
  const [showCopy, setShowCopy] = useState(false);
  const [copySource, setCopySource] = useState(data.classes[0]?.grade ?? '');
  const [copyTargets, setCopyTargets] = useState<string[]>([]);
  const [copyError, setCopyError] = useState('');
  const grades = useMemo(() => [...new Set(data.classes.map((item) => item.grade))], [data.classes]);
  const totals = useMemo(() => curriculumCapacity(data), [data]);
  const curriculumReady = totals.length > 0 && totals.every((item) => item.hours > 0 && item.valid);

  const edit = (item: GradeCurriculum) => { setEditingId(item.id); setDraft({ ...item }); };
  const save = async () => {
    try {
      const original = draft.id ? data.gradeCurriculum.find((item) => item.id === draft.id) : undefined;
      const changesLinkedHours = original && original.weeklyHours !== Number(draft.weeklyHours) && data.assignments.some((item) => item.grade === original.grade && item.subject === original.subject);
      if (changesLinkedHours && !confirmScheduleInvalidation(data, '修改已关联教师任课的课程周课时')) return;
      onDataChange(await api.upsertCurriculum([{ ...draft, grade: draft.grade.trim(), subject: draft.subject.trim(), weeklyHours: Number(draft.weeklyHours) }]));
      setEditingId(null); setDraft(emptyDraft(data)); notify(draft.id ? '年级课程已更新，对应任课课时已同步' : '年级课程已添加');
    } catch (error) { notify((error as Error).message, 'error'); }
  };
  const remove = async (item: GradeCurriculum) => {
    if (!window.confirm(`确认删除“${item.grade} · ${item.subject}”？`)) return;
    try { onDataChange(await api.deleteCurriculum(item.id)); notify('年级课程已删除'); }
    catch (error) { notify((error as Error).message, 'error'); }
  };
  const commitPaste = async () => {
    try {
      const parsed = parsePastedRows(pasteText, ['年级', '科目', '每班周课时', '周课时']);
      const rows = parsed.rows.map(({ cells, rowNumber }) => {
        const [grade, subject, hoursText] = cells;
        const weeklyHours = Number(hoursText);
        if (!grade || !subject || !Number.isInteger(weeklyHours) || weeklyHours < 1) throw new Error(`第 ${rowNumber} 行应为：年级、科目、正整数周课时`);
        return { grade, subject, weeklyHours };
      });
      if (!rows.length) throw new Error('请先粘贴年级课程表格内容');
      onDataChange(await api.upsertCurriculum(rows)); setShowPaste(false); setPasteText(''); notify(`已导入 ${rows.length} 条年级课程${parsed.skippedHeader ? '，已自动忽略表头' : ''}`);
    } catch (error) { setPasteError((error as Error).message); }
  };

  const commitCopy = async () => {
    try {
      const sourceRows = data.gradeCurriculum.filter((item) => item.grade === copySource);
      if (!sourceRows.length) throw new Error('源年级尚未设置课程');
      if (!copyTargets.length) throw new Error('请至少选择一个目标年级');
      const rows = copyTargets.flatMap((grade) => sourceRows
        .filter((source) => !data.gradeCurriculum.some((item) => item.grade === grade && item.subject === source.subject))
        .map((source) => ({ grade, subject: source.subject, weeklyHours: source.weeklyHours })));
      if (!rows.length) throw new Error('目标年级已经包含源年级的全部科目，没有需要补充的课程');
      onDataChange(await api.upsertCurriculum(rows));
      setShowCopy(false); setCopyTargets([]); setCopyError('');
      notify(`已复制 ${rows.length} 条课程；目标年级已有的同名科目保持不变`);
    } catch (error) { setCopyError((error as Error).message); }
  };

  const editorRow = (key: string) => <tr key={key} className="plan-edit-row"><td><select aria-label="年级" value={draft.grade} onChange={(event) => setDraft((current) => ({ ...current, grade: event.target.value }))}>{grades.map((grade) => <option key={grade}>{grade}</option>)}</select></td><td><input aria-label="科目" autoFocus value={draft.subject} onChange={(event) => setDraft((current) => ({ ...current, subject: event.target.value }))} placeholder="按学校实际名称填写" /></td><td><input aria-label="每班周课时" type="number" min={1} max={20} value={draft.weeklyHours} onChange={(event) => setDraft((current) => ({ ...current, weeklyHours: Number(event.target.value) }))} /></td><td>自动应用到该年级全部班级</td><td><div className="plan-row-actions"><button aria-label="保存年级课程" onClick={save}><Save size={15} /></button><button aria-label="取消" onClick={() => setEditingId(null)}><X size={15} /></button></div></td></tr>;

  return <div className="classic-plan-page classic-entry-page">
    <section className="classic-plan-main"><div className="page-heading classic-plan-heading"><div><span className="classic-step-kicker">经典流程 · 第 3 步</span><h1>导入年级课程与每周课时</h1><p>同一年级的科目周课时只维护一次，教师任课会自动带入</p></div></div><div className="classic-plan-toolbar"><button className="button primary" disabled={!grades.length} onClick={() => { setEditingId('new'); setDraft(emptyDraft(data)); }}><Plus size={16} />新增课程</button><button className="button subtle" disabled={!grades.length} onClick={() => { setPasteError(''); setShowPaste(true); }}><ClipboardPaste size={16} />从 Excel 粘贴</button><button className="button subtle" disabled={grades.length < 2 || !data.gradeCurriculum.length} onClick={() => { setCopySource(grades.find((grade) => data.gradeCurriculum.some((item) => item.grade === grade)) ?? grades[0] ?? ''); setCopyTargets([]); setCopyError(''); setShowCopy(true); }}><Copy size={16} />复制年级课程</button><span>{data.gradeCurriculum.length} 条年级课程</span></div><div className="classic-plan-table-wrap"><table className="classic-plan-table curriculum-table"><thead><tr><th>年级</th><th>科目</th><th>每班周课时</th><th>应用范围</th><th>操作</th></tr></thead><tbody>{editingId === 'new' ? editorRow('new') : null}{data.gradeCurriculum.map((item) => editingId === item.id ? editorRow(item.id) : <tr key={item.id}><td>{item.grade}</td><td><strong>{item.subject}</strong></td><td className="hours-cell">{item.weeklyHours}</td><td>{data.classes.filter((classItem) => classItem.grade === item.grade).length} 个班级</td><td><div className="plan-row-actions"><button aria-label={`编辑 ${item.grade}${item.subject}`} onClick={() => edit(item)}><Pencil size={14} /></button><button aria-label={`删除 ${item.grade}${item.subject}`} onClick={() => void remove(item)}><Trash2 size={14} /></button></div></td></tr>)}</tbody></table>{!data.gradeCurriculum.length && editingId !== 'new' ? <div className="plan-empty"><FileSpreadsheet size={28} /><strong>尚未设置年级课程</strong><p>从 Excel 粘贴“年级、科目、每班周课时”三列最快。</p></div> : null}</div></section>
    <aside className="plan-validation-rail"><div className="panel-title"><h2>年级容量检查</h2><Check size={19} /></div>{totals.map((item) => <div key={item.grade} className={item.hours > 0 && item.valid ? 'curriculum-capacity ready' : 'curriculum-capacity error'}><span><strong>{item.grade}</strong><small>{item.hours}/{item.capacity} 节/班/周</small></span><b>{item.hours === 0 ? '未设置' : item.valid ? '可容纳' : `超出 ${item.hours - item.capacity}`}</b></div>)}<div className="classic-tip"><AlertTriangle size={16} /><p>容量会扣除班级不可排时段；这里填写的是每个班的周课时，不是整个年级合计。</p></div><button className="button primary full plan-next" disabled={!curriculumReady} onClick={onNext}>下一步：教师任课<Check size={16} /></button></aside>
    {showPaste ? <div className="modal-backdrop" role="presentation"><section className="modal paste-modal" role="dialog" aria-modal="true"><div className="modal-header"><div><h2>粘贴年级课程</h2><p>列顺序：年级、科目、每班周课时</p></div><button className="icon-button" onClick={() => setShowPaste(false)} aria-label="关闭"><X size={19} /></button></div><div className="paste-body"><textarea autoFocus value={pasteText} onChange={(event) => { setPasteText(event.target.value); setPasteError(''); }} placeholder={'2026级\t语文\t5\n2026级\t数学\t5\n2026级\t英语\t5'} />{pasteError ? <p><AlertTriangle size={15} />{pasteError}</p> : <small>可以连同 Excel 表头一起复制；科目名称按原文进入课表。</small>}</div><div className="modal-footer"><button className="button subtle" onClick={() => setShowPaste(false)}>取消</button><button className="button primary" onClick={commitPaste}><ClipboardPaste size={16} />校验并保存</button></div></section></div> : null}
    {showCopy ? <div className="modal-backdrop" role="presentation"><section className="modal copy-curriculum-modal" role="dialog" aria-modal="true" aria-labelledby="copy-curriculum-title"><div className="modal-header"><div><h2 id="copy-curriculum-title">复制年级课程</h2><p>适合相邻年级课程结构相近的学校，已有同名科目不会被覆盖</p></div><button className="icon-button" onClick={() => setShowCopy(false)} aria-label="关闭"><X size={19} /></button></div><div className="copy-curriculum-body"><label><span>源年级</span><select value={copySource} onChange={(event) => { setCopySource(event.target.value); setCopyTargets([]); setCopyError(''); }}>{grades.map((grade) => <option key={grade} value={grade}>{grade}（{data.gradeCurriculum.filter((item) => item.grade === grade).length} 门）</option>)}</select></label><fieldset><legend>复制到</legend><div>{grades.filter((grade) => grade !== copySource).map((grade) => <label key={grade}><input type="checkbox" checked={copyTargets.includes(grade)} onChange={(event) => setCopyTargets((current) => event.target.checked ? [...current, grade] : current.filter((item) => item !== grade))} />{grade}</label>)}</div></fieldset><p className="copy-note">只补充目标年级尚未存在的科目；已有科目的周课时保持原值。</p>{copyError ? <p className="copy-error"><AlertTriangle size={15} />{copyError}</p> : null}</div><div className="modal-footer"><button className="button subtle" onClick={() => setShowCopy(false)}>取消</button><button className="button primary" onClick={() => void commitCopy()}><Copy size={16} />复制课程</button></div></section></div> : null}
  </div>;
}
