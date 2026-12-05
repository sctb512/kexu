import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, ChevronDown, FileSpreadsheet, Redo2, Settings2, Undo2, X } from 'lucide-react';
import { api } from '../lib/api';
import { availablePeriodsForGrade } from '../lib/readiness';
import type { BootstrapData, ScheduleEntry, ScheduleView, SwapPreview } from '../types';
import type { Bridge, State, Target } from './workbench';

const DAYS = ['周一', '周二', '周三', '周四', '周五'];
const VIEWS: Record<ScheduleView, string> = { class: '班级', teacher: '教师', all: '全校', classroom: '教室', venue: '场地' };
const pos = (day: number, period: number) => `${day}:${period}`;
const targetKey = (target: Target) => target.targetId ?? pos(target.targetDay, target.targetPeriod);
const slot = (data: BootstrapData, day: number, period: number) => {
  const time = data.periodConfig.times.find(item => item.period === period);
  return `${DAYS[day]} · ${time?.session === 'morning' ? '上午' : '下午'}第 ${time?.sessionPeriod ?? period} 节${time ? ` · ${time.start}–${time.end}` : ''}`;
};

function EntityPicker({ label, options, selected, onChange }: {
  label: string;
  options: { id: string; name: string; grade?: string }[];
  selected?: string;
  onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const matching = options.filter(item => `${item.name} ${item.grade ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <details className="wb-picker" onToggle={event => {
    if (event.currentTarget.open) event.currentTarget.querySelector('input')?.focus();
    else setQuery('');
  }}>
    <summary aria-label={`选择${label}`}>{options.find(item => item.id === selected)?.name ?? label}<ChevronDown size={15} /></summary>
    <div className="wb-picker-panel" onKeyDown={event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.currentTarget.closest('details')?.removeAttribute('open');
        event.currentTarget.closest('details')?.querySelector('summary')?.focus();
      }
    }}>
      <input aria-label={`搜索${label}`} placeholder={`搜索${label}`} value={query} onChange={event => setQuery(event.target.value)} />
      <div className="wb-picker-results">{matching.length ? matching.map(item => <button key={item.id} type="button"
        aria-pressed={item.id === selected} className="p-text-button"
        onClick={event => {
          onChange(item.id);
          const picker = event.currentTarget.closest('details');
          picker?.removeAttribute('open');
          picker?.querySelector('summary')?.focus();
        }}>{item.name}</button>) : <p className="wb-muted">没有匹配结果</p>}</div>
    </div>
  </details>;
}

export function Adjustment({ state, bridge, busy, mutate, publish, configureDisplay, report }: {
  state: State; bridge: Pick<Bridge, 'targets'>; busy: boolean; mutate: (args: Parameters<Bridge['mutate']>[0]) => void;
  publish: () => void; configureDisplay: () => void; report: (message: string) => void;
}) {
  const stale = !state.data.entries.length;
  const data = stale ? state.previous! : state.data;
  const [view, setView] = useState<ScheduleView>('class');
  const [entity, setEntity] = useState('');
  const [source, setSource] = useState<ScheduleEntry | null>(null);
  const [checks, setChecks] = useState<Map<string, string[]>>(new Map());
  const [blocked, setBlocked] = useState<string[]>([]);
  const [checking, setChecking] = useState(false);
  const [preview, setPreview] = useState<SwapPreview | null>(null);
  const [day, setDay] = useState(0);
  const [query, setQuery] = useState('');
  const [onlyLegal, setOnlyLegal] = useState(false);
  const [request, setRequest] = useState(0);
  const options = view === 'class' ? data.classes : view === 'teacher' ? data.teachers : data.resources.filter(item => item.type === view);
  const current = options.find(item => item.id === entity) ?? options[0];
  const teacher = view === 'teacher' ? data.teachers.find(item => item.id === current?.id) : null;
  const currentClass = view === 'class' ? data.classes.find(item => item.id === current?.id) : null;
  const periods = useMemo(() => {
    const allowed = currentClass ? new Set(availablePeriodsForGrade(data, currentClass.grade)) : null;
    return data.periodConfig.times.filter(item => !allowed || allowed.has(item.period));
  }, [data, currentClass]);
  const entries = useMemo(() => new Map(data.entries.filter(item => view === 'teacher' ? item.teacherId === current?.id : view === 'class'
    ? item.classId === current?.id : item.resourceId === current?.id).map(item => [pos(item.day, item.period), item])), [data.entries, view, current?.id]);
  const schoolEntries = useMemo(() => new Map(data.entries.filter(item => item.day === day)
    .map(item => [`${item.classId}:${item.period}`, item])), [data.entries, day]);
  const classesByGrade = useMemo(() => {
    const groups = new Map<string, typeof data.classes>();
    for (const item of data.classes) {
      const group = groups.get(item.grade) ?? [];
      group.push(item);
      groups.set(item.grade, group);
    }
    return groups;
  }, [data.classes]);
  const periodsByGrade = useMemo(() => new Map([...classesByGrade.keys()].map(
    grade => [grade, new Set(availablePeriodsForGrade(data, grade))],
  )), [classesByGrade, data]);
  const cells = useMemo(() => {
    if (view !== 'all') return periods.flatMap(({ period }) => DAYS.flatMap((_, index) => {
      const entry = entries.get(pos(index, period));
      if (!entry && view === 'class' && current?.id !== source?.classId) return [];
      return [{ targetDay: index, targetPeriod: period, targetId: entry?.id }];
    }));
    return data.classes.flatMap(item => periods.flatMap(({ period }) => {
      const entry = schoolEntries.get(`${item.id}:${period}`);
      if (!entry && (item.id !== source?.classId || !periodsByGrade.get(item.grade)?.has(period))) return [];
      return [{ targetDay: day, targetPeriod: period, targetId: entry?.id }];
    }));
  }, [entries, periods, view, day, schoolEntries, data.classes, source?.classId, periodsByGrade, current?.id]);

  useEffect(() => {
    let live = true;
    setChecks(new Map());
    if (!source || stale) { setChecking(false); return; }
    setChecking(true);
    void bridge.targets({ source_id: source.id, cells, explain: true }).then(targets => {
      if (live) setChecks(new Map(targets.map(cell => [targetKey(cell), cell.reasons])));
    }).catch(error => { if (live) report(error.message); }).finally(() => { if (live) setChecking(false); });
    return () => { live = false; };
  }, [source, cells, bridge, stale, view, report]);

  function cancel() { setSource(null); setOnlyLegal(false); setPreview(null); setBlocked([]); setRequest(value => value + 1); }
  useEffect(() => {
    cancel();
  }, [data.entries]);

  function commit() {
    if (!source || !preview?.valid || busy) return;
    mutate({ action: 'swap', sourceId: source.id, targetId: preview.target?.id, targetDay: preview.targetDay, targetPeriod: preview.targetPeriod });
  }

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || stale || busy || document.querySelector('dialog[open]')) return;
      if (event.key === 'Escape') cancel();
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey ? state.canRedo : state.canUndo) mutate({ action: event.shiftKey ? 'redo' : 'undo' });
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [stale, busy, state.canRedo, state.canUndo, mutate]);

  // Ignore a preview response if the user changes view, target, or selection meanwhile.
  useEffect(() => {
    return () => { previewToken.current += 1; };
  }, [request, source, view, current?.id, day, data.entries]);

  const previewToken = useMemo(() => ({ current: 0 }), []);
  const choose = async (target: Target, lesson?: ScheduleEntry, emptyOtherClass = false) => {
    if (busy || stale) return;
    if (!source) { if (lesson) setSource(lesson); return; }
    if (source.id === lesson?.id) { cancel(); return; }
    const reasons = emptyOtherClass ? ['换课需要选择另一个班已排的课程。移动到空课节请在原班课表操作。'] : checks.get(targetKey(target));
    if (!reasons) return;
    const token = ++previewToken.current;
    setPreview(null);
    setBlocked(reasons);
    if (reasons.length) return;
    try {
      const next = await api.swapPreview(source.id, target.targetId ?? null, target.targetDay, target.targetPeriod);
      if (previewToken.current === token) {
        if (next.valid) setPreview(next);
        else setBlocked(next.reasons);
      }
    } catch (error) { if (previewToken.current === token) report((error as Error).message); }
  };

  function clearTarget() {
    setPreview(null);
    setBlocked([]);
    setRequest(value => value + 1);
  }

  const resourceType = new Map(data.resources.map(item => [item.id, item.type]));
  const { display } = state;
  function lessonDetails(entry: ScheduleEntry) {
    const showClass = display.className && (view === 'teacher' || view === 'classroom' || view === 'venue');
    const people = [showClass && entry.className, display.teacher && view !== 'teacher' && entry.teacherName].filter(Boolean);
    const resource = entry.resourceName && view !== 'classroom' && view !== 'venue'
      && display[resourceType.get(entry.resourceId ?? '') ?? 'classroom'] ? entry.resourceName : null;
    return <>{people.length > 0 && <small title={people.join(' · ')}>{people.join(' · ')}</small>}{resource && <small title={resource}>{resource}</small>}</>;
  }

  const legalCount = Array.from(checks.values()).filter(reasons => !reasons.length).length;
  const visibleClasses = data.classes.filter(item => {
    if (!`${item.grade}${item.name}`.includes(query.trim())) return false;
    if (!source || !onlyLegal || checking || item.id === source.classId) return true;
    return periods.some(({ period }) => {
      const entry = schoolEntries.get(`${item.id}:${period}`);
      return entry && checks.get(entry.id)?.length === 0;
    });
  });
  function lessonCell(day: number, period: number, entry?: ScheduleEntry, classId?: string, outside = false) {
    const target = { targetDay: day, targetPeriod: period, targetId: entry?.id };
    const emptyOtherClass = !!source && !entry && !!classId && classId !== source.classId;
    const isSource = !!entry && source?.id === entry.id;
    const possible = !emptyOtherClass && checks.get(targetKey(target))?.length === 0;
    const isTarget = preview?.targetDay === day && preview.targetPeriod === period
      && (preview.target?.id ?? null) === (entry?.id ?? null) && !emptyOtherClass;
    const reasons = checks.get(targetKey(target));
    const blockedTarget = !!source && !isSource && !possible && (!!reasons?.length || emptyOtherClass);
    const disabled = outside || stale || busy || (!source && !entry) || (!!source && !isSource && checking);
    return <button className={`wb-lesson ${isSource ? 'selected' : isTarget ? 'target' : possible ? 'possible' : blockedTarget ? 'blocked' : ''}`}
      disabled={disabled} title={blockedTarget ? reasons?.join('；') || '请选择另一个班已经排好的课' : undefined} aria-pressed={isSource || Boolean(isTarget)}
      aria-label={`${slot(data, day, period)}，${entry ? `${entry.className} ${entry.subject}` : outside ? '此班不排' : '空课节'}${possible ? '，可调整' : ''}`}
      draggable={!!entry && !stale && !busy && (!source || isSource)}
      onDragStart={event => { if (entry) { event.dataTransfer.setData('application/x-kexu-course', entry.id); setSource(entry); } }}
      onDragOver={event => { if (possible && event.dataTransfer.types.includes('application/x-kexu-course')) event.preventDefault(); }}
      onDrop={event => {
        event.preventDefault();
        if (possible && source && event.dataTransfer.getData('application/x-kexu-course') === source.id) void choose(target, entry);
      }}
      onClick={() => void choose(target, entry, emptyOtherClass)}>
      <strong title={entry?.subject}>{entry?.subject ?? '—'}</strong>{entry && lessonDetails(entry)}
    </button>;
  }

  return <div className={`wb-adjust-content ${display.density === 'detailed' ? 'density-detailed' : 'density-compact'}`}>
    <div className="wb-heading"><div><h1>{data.scheduleTitle}</h1><p>{data.schoolName} · {data.termTitle}</p></div><div className="wb-actions">
      <button className="p-text-button" disabled={stale || busy || !state.canUndo} onClick={() => mutate({ action: 'undo' })}><Undo2 size={16} />撤销</button>
      <button className="p-text-button" disabled={stale || busy || !state.canRedo} onClick={() => mutate({ action: 'redo' })}><Redo2 size={16} />恢复</button>
      {['unbound', 'other-term'].includes(state.binding.status) && <button className="p-button primary" disabled={stale || busy} onClick={publish}><FileSpreadsheet size={16} />确认并发布 Excel</button>}
    </div></div>
    {stale && <p className="wb-alert">排课数据已更新。下方保留上次课表供参考，采用新方案后可继续调课。</p>}
    <div className="wb-line wb-grid-tools"><div className="wb-actions">{(Object.keys(VIEWS) as ScheduleView[])
      .filter(key => key !== 'classroom' && key !== 'venue' || data.resources.some(item => item.type === key))
      .map(key => <button key={key} className={view === key ? 'wb-tab active' : 'wb-tab'} aria-pressed={view === key} onClick={() => {
        setView(key); setEntity(''); clearTarget();
      }}>{VIEWS[key]}</button>)}</div>
      <div className="wb-actions">
      {view === 'all' ? <><input className="wb-search" placeholder="搜索班级或年级" aria-label="搜索班级或年级" value={query} onChange={event => setQuery(event.target.value)} />
        <select aria-label="查看星期" value={day} onChange={event => { setDay(Number(event.target.value)); clearTarget(); }}>{DAYS.map((label, i) => <option value={i} key={label}>{label}</option>)}</select></>
        : <EntityPicker key={view} label={VIEWS[view]} options={options} selected={current?.id}
            onChange={id => { setEntity(id); clearTarget(); }} />}
        <button className="p-text-button" disabled={busy} onClick={configureDisplay}><Settings2 size={16} />课表显示</button>
      </div>
    </div>
    {teacher && <p className="wb-muted">{teacher.name} · {teacher.mainGrades.join('、')} · {teacher.mainClasses.join('、')}</p>}
    <div className="wb-line wb-grid-summary">
      <span>{source ? checking ? '正在检查目标…' : `${legalCount} 个可换目标 · 点灰色课程查看原因`
        : `${data.quality.scheduled}/${data.quality.total} 节 · ${data.quality.hardConflicts} 项硬冲突`}</span>
      {view === 'all' && source && <label><input type="checkbox" checked={onlyLegal} onChange={event => setOnlyLegal(event.target.checked)} /> 只看可换班级</label>}
    </div>
    <div className="wb-schedule-layout">
      <div className="wb-grid-scroll">
      {view === 'all' ? <table className="wb-grid wb-school"><thead><tr><th scope="col">班级</th>{periods.map(({ period, start, end, beforeLabel }) => <th scope="col" key={period}>第 {period} 节<small>{start}–{end}</small>{display.bellNotes && beforeLabel && <small title={beforeLabel}>{beforeLabel}</small>}</th>)}</tr></thead>
        <tbody>{visibleClasses.map(item => <tr key={item.id}>
          <th scope="row"><button className="p-text-button" onClick={() => { setView('class'); setEntity(item.id); clearTarget(); }}>{item.name}</button></th>
          {periods.map(({ period }) => <td key={period}>{lessonCell(
            day, period, schoolEntries.get(`${item.id}:${period}`), item.id, !periodsByGrade.get(item.grade)?.has(period),
          )}</td>)}
        </tr>)}</tbody></table>
      : <table className="wb-grid"><thead><tr><th scope="col">节次 / 时间</th>{DAYS.map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{periods.map((time, index) => <tr className={index > 0 && time.sessionPeriod === 1 ? 'wb-session-start' : ''} key={time.period}>
          <th scope="row"><small>{time.session === 'morning' ? '上午' : '下午'}第 {time.sessionPeriod} 节</small><strong>{time.start}–{time.end}</strong>{display.bellNotes && time.beforeLabel && <small title={time.beforeLabel}>{time.beforeLabel}</small>}</th>
          {DAYS.map((label, index) => <td key={label}>{lessonCell(
            index, time.period, entries.get(pos(index, time.period)), currentClass?.id,
          )}</td>)}</tr>)}</tbody></table>}
      </div>
      {source && !stale && <aside className="wb-inspector" aria-label="调课详情">
        <div className="wb-line"><h2>{preview ? '调整预览' : '选择目标'}</h2><button className="p-icon-button" onClick={cancel} aria-label="取消调课"><X size={17} /></button></div>
        <div className="wb-move"><strong>{source.subject} · {source.className}</strong><small>{slot(data, source.day, source.period)}</small></div>
        {preview ? <><ArrowLeftRight size={17} /><div className="wb-move"><strong>{preview.target ? `${preview.target.subject} · ${preview.target.className}` : '移动到空课节'}</strong><small>{slot(data, preview.targetDay, preview.targetPeriod)}</small></div>
          <p className="wb-muted">{preview.impacts.map(item => item.label).join('、')}</p>
          {preview.qualityDelta.filter(item => item.before !== item.after).map(item => <small key={item.label}>{item.label} {item.before} → {item.after}</small>)}
          <button className="p-button primary" disabled={busy} onClick={commit}>确认调整</button>
        </> : blocked.length ? <div className="wb-alert" role="status"><strong>此目标不可换</strong><ul>
          {blocked.map(reason => <li key={reason}>{reason}</li>)}
        </ul></div> : <p className="wb-muted">{checking ? '正在检查课程和资源冲突。' : '切换到其他年级班级，或在全校视图选择课程。交换后两门课各自留在原班。'}</p>}
      </aside>}
    </div>
  </div>;
}
