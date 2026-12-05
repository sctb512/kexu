import { useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ClipboardPaste, FileSpreadsheet, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import type { ToastState } from '../App';
import { api } from '../lib/api';
import { parsePastedRows } from '../lib/paste';
import type { BootstrapData, SchoolClass, SchoolClassInput } from '../types';

interface Props {
  data: BootstrapData;
  onDataChange: (data: BootstrapData) => void;
  onImport: () => void;
  onNext: () => void;
  notify: (message: string, type?: ToastState['type']) => void;
}

const emptyDraft = (): SchoolClassInput => ({ grade: '', code: '', name: '', headTeacher: '', classroom: '' });
const automaticCode = (index = 0) => `C-${Date.now().toString(36)}-${index + 1}`;

export function ClassicClassesWorkspace({ data, onDataChange, onImport, onNext, notify }: Props) {
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<SchoolClassInput>(emptyDraft());
  const [showPaste, setShowPaste] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState('');
  const grades = useMemo(() => [...new Set(data.classes.map((item) => item.grade))], [data.classes]);

  const edit = (item: SchoolClass) => {
    setEditingId(item.id);
    setDraft({ id: item.id, grade: item.grade, code: item.code, name: item.name, headTeacher: item.headTeacher, classroom: item.classroom });
  };

  const save = async () => {
    try {
      onDataChange(await api.upsertClasses([{ ...draft, grade: draft.grade.trim(), code: draft.code.trim() || automaticCode(), name: draft.name.trim() }]));
      setEditingId(null);
      setDraft(emptyDraft());
      notify(draft.id ? '班级信息已更新' : '班级已添加');
    } catch (error) { notify((error as Error).message, 'error'); }
  };

  const remove = async (item: SchoolClass) => {
    if (!window.confirm(`确认删除“${item.name}”？`)) return;
    try { onDataChange(await api.deleteClass(item.id)); notify('班级已删除'); }
    catch (error) { notify((error as Error).message, 'error'); }
  };

  const commitPaste = async () => {
    try {
      const parsed = parsePastedRows(pasteText, ['年级', '班级名称']);
      const rows = parsed.rows.map(({ cells, rowNumber }, index) => {
        const [grade, name] = cells;
        if (!grade || !name) throw new Error(`第 ${rowNumber} 行年级和班级名称不能为空`);
        return { grade, code: automaticCode(index), name, headTeacher: '', classroom: '' };
      });
      if (!rows.length) throw new Error('请先粘贴班级表格内容');
      onDataChange(await api.upsertClasses(rows));
      setShowPaste(false);
      setPasteText('');
      notify(`已批量添加 ${rows.length} 个班级${parsed.skippedHeader ? '，已自动忽略表头' : ''}`);
    } catch (error) { setPasteError((error as Error).message); }
  };

  const editorRow = (key: string) => (
    <tr key={key} className="plan-edit-row">
      <td><input aria-label="年级" autoFocus value={draft.grade} onChange={(event) => setDraft((current) => ({ ...current, grade: event.target.value }))} placeholder="2026级" /></td>
      <td><input aria-label="班级名称" value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} placeholder="2026级1班" /></td>
      <td><div className="plan-row-actions"><button aria-label="保存班级" onClick={save}><Save size={15} /></button><button aria-label="取消" onClick={() => setEditingId(null)}><X size={15} /></button></div></td>
    </tr>
  );

  return (
    <div className="classic-plan-page classic-entry-page">
      <section className="classic-plan-main">
        <div className="page-heading classic-plan-heading"><div><span className="classic-step-kicker">经典流程 · 第 1 步</span><h1>添加年级和班级</h1><p>先确定需要排课的行政班；教师和科目在后续步骤关联</p></div></div>
        <div className="classic-plan-toolbar">
          <button className="button primary" onClick={onImport}><FileSpreadsheet size={16} />导入 Excel 模板</button>
          <button className="button subtle" onClick={() => { setEditingId('new'); setDraft(emptyDraft()); }}><Plus size={16} />手工新增</button>
          <details className="toolbar-more-menu">
            <summary className="button subtle">更多录入方式<ChevronDown size={15} /></summary>
            <div><button onClick={(event) => { setPasteError(''); setShowPaste(true); event.currentTarget.closest('details')?.removeAttribute('open'); }}><ClipboardPaste size={15} />从 Excel/WPS 粘贴</button></div>
          </details>
          {data.classes.length ? <span>{grades.length} 个年级 · {data.classes.length} 个班级</span> : null}
        </div>
        <div className="classic-plan-table-wrap">
          <table className="classic-plan-table classic-class-table">
            <thead><tr><th>年级</th><th>班级名称</th><th>操作</th></tr></thead>
            <tbody>
              {editingId === 'new' ? editorRow('new') : null}
              {data.classes.map((item) => editingId === item.id ? editorRow(item.id) : (
                <tr key={item.id}><td>{item.grade}</td><td><strong>{item.name}</strong></td><td><div className="plan-row-actions"><button aria-label={`编辑 ${item.name}`} onClick={() => edit(item)}><Pencil size={14} /></button><button aria-label={`删除 ${item.name}`} onClick={() => void remove(item)}><Trash2 size={14} /></button></div></td></tr>
              ))}
            </tbody>
          </table>
          {!data.classes.length && editingId !== 'new' ? <div className="plan-empty"><FileSpreadsheet size={28} /><strong>尚未添加班级</strong><p>可以逐个新增，也可以直接从 Excel/WPS 复制粘贴。</p></div> : null}
        </div>
      </section>
      <aside className="plan-validation-rail classic-step-rail">
        <div className="panel-title"><h2>本步完成情况</h2><Check size={19} /></div>
        <div className={data.classes.length ? 'step-completion ready' : 'step-completion'}><strong>{data.classes.length ? '班级已建立' : '等待添加班级'}</strong><span>{data.classes.length ? `${grades.length} 个年级，${data.classes.length} 个班级` : '导入模板或手工添加后即可继续'}</span></div>
        <div className="classic-tip"><AlertTriangle size={16} /><p>只需填写年级和班级名称；内部匹配编号由系统自动生成，不会出现在日常操作中。</p></div>
        <button className="button primary full plan-next" disabled={!data.classes.length} onClick={onNext}>下一步：学期与作息<Check size={16} /></button>
      </aside>

      {showPaste ? <div className="modal-backdrop" role="presentation"><section className="modal paste-modal" role="dialog" aria-modal="true"><div className="modal-header"><div><h2>粘贴年级班级</h2><p>列顺序：年级、班级名称</p></div><button className="icon-button" onClick={() => setShowPaste(false)} aria-label="关闭"><X size={19} /></button></div><div className="paste-body"><textarea autoFocus value={pasteText} onChange={(event) => { setPasteText(event.target.value); setPasteError(''); }} placeholder={'2026级\t2026级1班\n2026级\t2026级2班'} />{pasteError ? <p><AlertTriangle size={15} />{pasteError}</p> : <small>可以连同 Excel 表头一起复制；系统会自动生成内部编号。</small>}</div><div className="modal-footer"><button className="button subtle" onClick={() => setShowPaste(false)}>取消</button><button className="button primary" onClick={commitPaste}><ClipboardPaste size={16} />校验并保存</button></div></section></div> : null}
    </div>
  );
}
