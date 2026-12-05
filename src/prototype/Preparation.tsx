import { useEffect, useState } from 'react';
import { ArrowRight, Download, FileSpreadsheet, Plus, Upload, X } from 'lucide-react';
import { pasteRectangle } from './tableEditing';
import type { Editor, State, Table, Validation } from './workbench';

const HEADERS: Record<Table, string[]> = {
  term: ['字段', '填写内容'],
  grades: ['年级', '上午节数', '下午节数'],
  daily: ['字段', '填写内容'],
  events: ['添加在', '时长（分钟）', '名称 / 备注'],
  courses: ['年级', '班级名称', '科目', '每周课时', '教师姓名', '同名教师标识', '教师不可排时段', '教室或场地'],
  resources: ['名称', '类型', '不可用时段'],
};
const TITLES: Record<Table, string> = {
  term: '课表抬头', grades: '各年级每天课节数', daily: '每日作息', events: '课前与课间安排', courses: '课程与任课', resources: '教室与场地',
};
export const blankEditor: Editor = {
  fileName: '手动录入',
  tables: {
    term: [['学校名称', ''], ['课表抬头名称', '课程表'], ['学期', '']],
    grades: [['', 4, 3]],
    daily: [['每节课分钟', 40], ['上午第一节正式开始', '08:10'], ['下午第一节正式开始', '13:35']],
    events: [
      ['上午第1节前', 10, '预备'], ['上午第2节前', 15, '眼保健操'], ['上午第3节前', 30, '大课间'], ['上午第4节前', 15, '课间休息'],
      ['下午第1节前', 10, '预备'], ['下午第2节前', 15, '眼保健操'], ['下午第3节前', 15, '课间休息'],
    ],
    courses: [['', '', '', '', '', '', '']],
  },
};

export function Preparation({ state, editor, change, validation, dirty, busy, onImport, onDownload, onSave, onNext, initialFocus }: {
  initialFocus?: { page: 'courses' | 'settings'; query: string } | null;
  state: State; editor: Editor | null; change: (editor: Editor) => void; validation: Validation | null;
  dirty: boolean; busy: boolean; onImport: () => void; onDownload: (includeResources?: boolean) => void; onSave: () => void; onNext: () => void;
}) {
  const [page, setPage] = useState<'courses' | 'settings' | 'resources'>('courses');
  const [query, setQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState('');
  const [offset, setOffset] = useState(0);
  const [focusedRow, setFocusedRow] = useState<{ key: Table; index: number } | null>(null);
  const [editError, setEditError] = useState('');
  const [bulk, setBulk] = useState({ field: '4', value: '' });
  const [undoRows, setUndoRows] = useState<Editor['tables'] | null>(null);
  useEffect(() => {
    if (initialFocus) { setPage(initialFocus.page); setQuery(initialFocus.query); setOffset(0); }
  }, [initialFocus]);
  const issues = validation?.rows.filter((row) => row.status !== 'passed') ?? [];
  const errors = issues.filter((row) => row.status === 'error').length;
  const classrooms = state.data.resources.filter(item => item.type === 'classroom').length;
  const venues = state.data.resources.filter(item => item.type === 'venue').length;
  const grades = (editor?.tables.grades ?? []).flatMap(([grade, am, pm]) => {
    const counts = [Number(am), Number(pm)];
    if (!String(grade ?? '').trim() || String(am ?? '').trim() === '' || String(pm ?? '').trim() === ''
      || counts.some(count => !Number.isInteger(count) || count < 0 || count > 8)
      || counts[0] + counts[1] < 1 || counts[0] + counts[1] > 12) return [];
    return [counts];
  });
  const maxMorning = Math.max(0, ...grades.map(([am]) => am));
  const maxAfternoon = Math.max(0, ...grades.map(([, pm]) => pm));
  const slots = [
    ...Array.from({ length: maxMorning }, (_, i) => `上午第${i + 1}节前`),
    ...Array.from({ length: maxAfternoon }, (_, i) => `下午第${i + 1}节前`),
  ];

  function eventsTable() {
    if (!editor) return null;
    const events = editor.tables.events ?? [];
    const update = (rows: typeof events) => change({ ...editor, tables: { ...editor.tables, events: rows } });
    const invalid = events.map((row, index) => ({ row, index })).filter(({ row }) => !slots.includes(String(row[0])));
    const changeDetail = (slot: string, index: number | null, column: number, value: string) => {
      if (index === null) {
        if (value.trim()) update([...events, [slot, column === 1 ? value : '', column === 2 ? value : '']]);
      } else {
        update(events.map((row, i) => i === index ? row.map((cell, col) => col === column ? value : cell) : row));
      }
    };
    const remove = (index: number) => update(events.filter((_, i) => i !== index));

    return <section className="wb-table-section">
      <h2>{TITLES.events}</h2>
      <p className="wb-muted">课节根据各年级的上午、下午节数自动列出，多个年级时各取最多节数。只填写需要的时长和备注，同一课节可添加多项安排。</p>
      {slots.length ? <div className="wb-data-scroll"><table className="wb-editor wb-events"><thead><tr>
        {HEADERS.events.map(label => <th scope="col" key={label}>{label}</th>)}<th scope="col">操作</th>
      </tr></thead><tbody>{slots.flatMap(slot => {
        const matching = events.map((row, index) => ({ row, index })).filter(({ row }) => row[0] === slot);
        const rows = matching.length ? matching : [{ row: [slot, '', ''], index: null }];
        return rows.map(({ row, index }, itemIndex) => {
          const rowLabel = itemIndex ? `${slot}安排${itemIndex + 1}` : slot;
          return <tr key={`${slot}:${itemIndex}`} className={focusedRow?.key === 'events' && focusedRow.index === index ? 'wb-focus-row' : ''}>
            <th scope="row">{itemIndex ? <small>安排 {itemIndex + 1}</small> : slot}</th>
            <td><input aria-label={`${rowLabel}时长`} id={index === null ? undefined : `wb-events-${index}-1`} disabled={busy}
              value={row[1] ?? ''} inputMode="numeric" placeholder="分钟" onChange={event => changeDetail(slot, index, 1, event.target.value)} /></td>
            <td><input aria-label={`${rowLabel}名称或备注`} disabled={busy}
              value={row[2] ?? ''} placeholder="按需填写" onChange={event => changeDetail(slot, index, 2, event.target.value)} /></td>
            <td><div className="wb-actions">
              {itemIndex === rows.length - 1 && <button className="p-text-button" type="button" disabled={busy || index === null || (!row[1] && !row[2])}
                onClick={() => update([...events, [slot, '', '']])}><Plus size={15} />添加安排</button>}
              {index !== null && <button className="p-icon-button" type="button" disabled={busy} aria-label={`删除${rowLabel}安排`}
                onClick={() => remove(index)}><X size={16} /></button>}
            </div></td>
          </tr>;
        });
      })}</tbody></table></div> : <p className="wb-muted">填写年级和有效的上午、下午节数后，这里会自动列出课节。</p>}
      {!!invalid.length && slots.length > 0 && <div className="wb-alert">
        <div className="wb-line"><strong>有 {invalid.length} 项安排超出当前课节</strong>
          <button className="p-text-button" type="button" disabled={busy} onClick={() => update(events.filter(row => slots.includes(String(row[0]))))}>移除不适用的安排</button>
        </div>
        <ul>{invalid.map(({ row, index }) => <li className="wb-line" key={index}>
          <span>{row[0] || '未选课节'} · {row[2] || '未填备注'}{row[1] ? ` · ${row[1]} 分钟` : ''}</span>
          <div className="wb-actions"><select id={`wb-events-${index}-1`} aria-label={`移动第${index + 1}项安排`} disabled={busy} value="" onChange={event => changeDetail('', index, 0, event.target.value)}>
            <option value="" disabled>改到其他课节</option>{slots.map(slot => <option value={slot} key={slot}>{slot}</option>)}
          </select><button className="p-icon-button" type="button" aria-label={`删除第${index + 1}项安排`} disabled={busy} onClick={() => remove(index)}><X size={16} /></button></div>
        </li>)}</ul>
      </div>}
    </section>;
  }

  function table(key: Exclude<Table, 'events'>) {
    if (!editor) return null;
    const rows = editor.tables[key] ?? [];
    const fixed = key === 'term' || key === 'daily';
    const headers = key === 'courses' && !editor.tables.resources ? HEADERS.courses.slice(0, 7) : HEADERS[key];
    const filtered = rows.map((row, index) => ({ row, index })).filter(({ row }) => key !== 'courses' || row.join(' ').includes(query.trim()) && (!gradeFilter || row[0] === gradeFilter));
    const displayed = key === 'courses' ? filtered.slice(offset, offset + 40) : filtered;
    const update = (next: Editor['tables'][Table]) => {
      setUndoRows(editor.tables);
      change({ ...editor, tables: { ...editor.tables, [key]: next } });
    };
    const resourceNames = key === 'courses' ? [...new Set((editor.tables.resources ?? []).map(([name]) => String(name ?? '')).filter(Boolean))] : [];
    return <section className="wb-table-section" key={key}>
      {!!resourceNames.length && <datalist id="wb-resource-names">{resourceNames.map(name => <option key={name} value={name} />)}</datalist>}
      <div className="wb-line"><h2>{TITLES[key]}</h2>{!fixed && <button className="p-text-button" disabled={busy} onClick={() => {
        setQuery(''); setGradeFilter(''); setOffset(key === 'courses' ? Math.floor(rows.length / 40) * 40 : 0);
        update([...rows, headers.map(() => '')]);
      }}><Plus size={16} />添加一行</button>}</div>
      {key === 'courses' && <div className="wb-actions wb-table-filters">
        <input className="wb-search" aria-label="搜索任课" placeholder="搜索班级、科目或教师" value={query} onChange={event => { setQuery(event.target.value); setOffset(0); }} />
        <select aria-label="筛选年级" value={gradeFilter} onChange={event => { setGradeFilter(event.target.value); setOffset(0); }}>
          <option value="">全部年级</option>{[...new Set(rows.map(row => String(row[0] ?? '')).filter(Boolean))].map(grade => <option key={grade}>{grade}</option>)}
        </select>
      </div>}
      {key === 'courses' && <details className="wb-bulk"><summary>批量修改与粘贴</summary>
        <p className="wb-muted">可从 Excel 复制多行，从目标单元格粘贴。批量修改作用于当前筛选的全部 {filtered.length} 行。</p>
        <div className="wb-actions">
          <select aria-label="批量修改字段" value={bulk.field} onChange={event => setBulk({ ...bulk, field: event.target.value })}>
            <option value="4">教师姓名</option><option value="3">每周课时</option><option value="2">科目</option>
            {editor.tables.resources && <option value="7">教室或场地</option>}
          </select>
          <input aria-label="批量修改值" value={bulk.value} onChange={event => setBulk({ ...bulk, value: event.target.value })} placeholder="新的值" />
          <button className="p-button" disabled={busy || !filtered.length || !bulk.value.trim()} onClick={() => {
            const selected = new Set(filtered.map(item => item.index));
            const field = Number(bulk.field);
            update(rows.map((row, index) => {
              if (!selected.has(index)) return row;
              const cells = headers.map((_, column) => row[column] ?? '');
              cells[field] = bulk.value.trim();
              return cells;
            }));
          }}>应用到筛选结果</button>
          <button className="p-text-button" disabled={busy || !undoRows} onClick={() => {
            if (undoRows) change({ ...editor, tables: undoRows });
            setUndoRows(null);
          }}>撤销上次表格修改</button>
        </div>
      </details>}
      {editError && <p role="alert" className="wb-alert">{editError}</p>}
      {key === 'resources' && <p className="wb-muted">场地选填。添加后，在「课程与任课」中按名称指定，排课时会检查占用和禁排时段。</p>}
      <div className="wb-data-scroll"><table className="wb-editor"><thead><tr><th scope="col">行</th>{headers.map(label => <th scope="col" key={label}>{label}</th>)}{!fixed && <th scope="col"><span className="wb-sr">删除</span></th>}</tr></thead>
        <tbody>{displayed.map(({ row, index }) => <tr key={index} className={focusedRow?.key === key && focusedRow.index === index ? 'wb-focus-row' : ''}>
          <th scope="row">{index + 1}</th>
          {headers.map((label, column) => {
            const edit = (value: string) => update(rows.map((item, i) => {
              if (i !== index) return item;
              const updated = headers.map((_, j) => item[j] ?? '');
              updated[column] = value;
              return updated;
            }));
            const cellId = `wb-${key}-${index}-${column}`;
            const value = row[column] ?? '';
            if (fixed && column === 0) return <td key={label}>{value}</td>;
            if (key === 'resources' && column === 1) return <td key={label}><select id={cellId} aria-label={`第${index + 1}行 类型`} disabled={busy} value={value} onChange={event => edit(event.target.value)}>
              <option value="">请选择</option><option>教室</option><option>场地</option>
            </select></td>;
            return <td key={label}><input id={cellId} list={key === 'courses' && column === 7 && resourceNames.length ? 'wb-resource-names' : undefined}
              onPaste={event => {
                const text = event.clipboardData.getData('text');
                if (fixed || (!text.includes('\t') && !text.includes('\n'))) return;
                event.preventDefault();
                try {
                  const targets = key === 'courses' && (query.trim() || gradeFilter)
                    ? filtered.slice(filtered.findIndex(item => item.index === index)).map(item => item.index) : undefined;
                  update(pasteRectangle(rows, text, index, column, headers.length, targets));
                  setEditError('');
                } catch (error) { setEditError((error as Error).message); }
              }}
              aria-label={`第${index + 1}行 ${fixed ? row[0] : label}`} disabled={busy} value={value} onChange={event => edit(event.target.value)} /></td>;
          })}
          {!fixed && <td><button className="p-icon-button" aria-label={`删除第 ${index + 1} 行`} disabled={busy} onClick={() => { setOffset(0); update(rows.filter((_, i) => i !== index)); }}><X size={16} /></button></td>}
        </tr>)}</tbody></table></div>
      {!displayed.length && <p className="wb-muted">{query && key === 'courses' ? '没有匹配的任课记录。' : '当前没有记录。'}</p>}
      {key === 'courses' && filtered.length > 40 && <div className="wb-pagination">
        <button className="p-text-button" disabled={!offset} onClick={() => setOffset(offset - 40)}>上一页</button>
        <span>{offset + 1}–{Math.min(offset + 40, filtered.length)} / {filtered.length} 行</span>
        <button className="p-text-button" disabled={offset + 40 >= filtered.length} onClick={() => setOffset(offset + 40)}>下一页</button>
      </div>}
    </section>;
  }

  return <>
    <div className="wb-heading"><div><h1>准备数据</h1>{state.editor && <p>{state.data.classes.length} 个班级 · {state.data.teachers.length} 位教师 · 每周 {state.data.assignments.reduce((total, row) => total + row.weeklyHours, 0)} 节{classrooms > 0 && ` · ${classrooms} 间教室`}{venues > 0 && ` · ${venues} 处场地`}</p>}</div>
      <div className="wb-actions"><button className="p-text-button" disabled={busy} onClick={() => onDownload()}><Download size={16} />下载模板</button>{editor && <button className="p-button" disabled={busy} onClick={onImport}><Upload size={16} />导入 Excel</button>}</div>
    </div>
    {!editor ? <div className="wb-empty">
      <FileSpreadsheet size={32} strokeWidth={1.4} /><h2>从一份任课表开始</h2><p>上传填写好的模板，或直接在课序里录入。</p>
      <div className="wb-actions"><button className="p-button primary" disabled={busy} onClick={onImport}>选择 Excel <ArrowRight size={16} /></button><button className="p-button" disabled={busy} onClick={() => change(structuredClone(blankEditor))}>手动录入</button></div>
      <button className="p-text-button" disabled={busy} onClick={() => onDownload(true)}>下载含场地模板</button>
    </div> : <>
      <div className="wb-line wb-inline-tabs"><div className="wb-actions">
        <button className={page === 'courses' ? 'wb-tab active' : 'wb-tab'} aria-pressed={page === 'courses'} onClick={() => setPage('courses')}>课程与任课</button>
        <button className={page === 'settings' ? 'wb-tab active' : 'wb-tab'} aria-pressed={page === 'settings'} onClick={() => setPage('settings')}>学期与作息</button>
        <button className={page === 'resources' ? 'wb-tab active' : 'wb-tab'} aria-pressed={page === 'resources'} onClick={() => setPage('resources')}>教室与场地</button>
      </div><small>{editor.fileName}</small></div>
      {validation?.resourceCount !== undefined && editor.tables.resources && <p className="wb-muted">本次识别 {validation.resourceCount} 处教室与场地。</p>}
      {!!issues.length && <details className="wb-issues" open={errors > 0 || undefined}><summary>{errors} 项错误 · {issues.length - errors} 项提醒</summary>
        <ul>{issues.map((issue, index) => <li key={index}>
          <button className="p-text-button" onClick={() => {
            setQuery(''); setGradeFilter('');
            setPage(issue.sheet === '课程与任课' ? 'courses' : issue.sheet === '教室场地' ? 'resources' : 'settings');
            const key = issue.editorTable;
            const row = issue.editorIndex;
            if (!key || row == null) return;
            if (key === 'courses') setOffset(Math.floor(row / 40) * 40);
            setFocusedRow({ key, index: row });
            requestAnimationFrame(() => document.getElementById(`wb-${key}-${row}-${key === 'term' || key === 'daily' || key === 'events' ? 1 : issue.message.includes('禁排时段') && key === 'courses' ? 6 : issue.message.includes('未匹配') && key === 'courses' ? 7 : 0}`)?.focus());
          }}>{issue.sheet}{issue.sourceCell ? ` · ${issue.sourceCell}` : issue.editorIndex != null ? ` · 第 ${issue.editorIndex + 1} 行` : ''}</button>{issue.message}</li>)}</ul>
      </details>}
      {page === 'resources' ? <>
        <div className="wb-actions"><button className="p-text-button" disabled={busy} onClick={() => onDownload(true)}><Download size={16} />下载含场地模板</button></div>
        {editor.tables.resources ? table('resources') : <div className="wb-empty"><p>如果需要排教室或共享场地，可在这里添加。</p>
          <button className="p-button" disabled={busy} onClick={() => change({ ...editor, tables: { ...editor.tables, resources: [['', '', '']] } })}>添加教室或场地</button>
        </div>}
      </> : page === 'courses' ? table('courses') : <>{(['term', 'grades', 'daily'] as const).map(table)}{eventsTable()}</>}
      <div className="wb-sticky">
        <span role="status">{dirty ? '有未保存的修改' : state.editor ? '数据已保存' : ''}</span>
        <div className="wb-actions">{dirty ? <>
          <button className="p-button primary" disabled={busy} onClick={onSave}>保存并继续 <ArrowRight size={16} /></button>
        </> : <button className="p-button primary" disabled={busy || !state.editor} onClick={onNext}>下一步 · 自动排课 <ArrowRight size={16} /></button>}</div>
      </div>
    </>}
  </>;
}
