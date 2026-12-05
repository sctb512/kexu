import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  Download,
  FileSpreadsheet,
  Filter,
  Lightbulb,
  LoaderCircle,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import type { ToastState } from '../App';
import { api } from '../lib/api';
import { availablePeriodsForGrade } from '../lib/readiness';
import { periodTimeLabel } from '../lib/bellSchedule';
import type { BootstrapData, QualitySummary, ScheduleEntry, ScheduleView, SwapPreview, SwapSuggestion } from '../types';
import { ExportDialog } from './ExportDialog';

interface Props {
  data: BootstrapData;
  onDataChange: (data: BootstrapData) => void;
  notify: (message: string, type?: ToastState['type']) => void;
  onOpenImport: () => void;
  onDownloadTemplate: () => void;
  onUndo: () => Promise<void>;
  onRedo: () => Promise<void>;
  onNext?: () => void;
}

const dayLabels = ['周一', '周二', '周三', '周四', '周五'];
const views: Array<{ id: ScheduleView; label: string }> = [
  { id: 'all', label: '全校总览' },
  { id: 'class', label: '班级课表' },
  { id: 'teacher', label: '教师课表' },
  { id: 'classroom', label: '教室课表' },
  { id: 'venue', label: '场地课表' },
];

export function ScheduleWorkspace({ data, onDataChange, notify, onOpenImport, onDownloadTemplate, onUndo, onRedo, onNext }: Props) {
  const [view, setView] = useState<ScheduleView>('class');
  const [entityId, setEntityId] = useState('');
  const [source, setSource] = useState<ScheduleEntry | null>(null);
  const [preview, setPreview] = useState<SwapPreview | null>(null);
  const [committing, setCommitting] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [draggingId, setDraggingId] = useState('');
  const [suggestions, setSuggestions] = useState<SwapSuggestion[]>([]);
  const [suggestionWarningId, setSuggestionWarningId] = useState('');
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [narrowQualityOpen, setNarrowQualityOpen] = useState(false);

  const entityOptions = useMemo(() => {
    if (view === 'all') return [{ id: 'all', name: '全校总课表' }];
    if (view === 'class') return data.classes.map((item) => ({ id: item.id, name: item.name }));
    if (view === 'teacher') return data.teachers.map((item) => ({ id: item.id, name: item.name }));
    return data.resources.filter((item) => item.type === view).map((item) => ({ id: item.id, name: item.name }));
  }, [data.classes, data.resources, data.teachers, view]);

  const activeEntityId = entityOptions.some((item) => item.id === entityId) ? entityId : entityOptions[0]?.id ?? '';
  const activeClass = view === 'class' ? data.classes.find((item) => item.id === activeEntityId) : undefined;
  const visiblePeriodCount = data.periodConfig.maxPeriods;
  const periodNumbers = useMemo(() => Array.from({ length: visiblePeriodCount }, (_, index) => index + 1), [visiblePeriodCount]);
  const afternoonStart = data.periodConfig.maxMorning + 1;

  const visibleEntries = useMemo(() => {
    if (view === 'all') return data.entries;
    if (view === 'class') return data.entries.filter((entry) => entry.classId === activeEntityId);
    if (view === 'teacher') return data.entries.filter((entry) => entry.teacherId === activeEntityId);
    return data.entries.filter((entry) => entry.resourceId === activeEntityId);
  }, [activeEntityId, data.entries, view]);

  const lookup = useMemo(() => {
    const result = new Map<string, ScheduleEntry>();
    visibleEntries.forEach((entry) => result.set(`${entry.day}-${entry.period}`, entry));
    return result;
  }, [visibleEntries]);

  const changeView = (next: ScheduleView) => {
    setView(next);
    setPreview(null);
    setSuggestions([]);
    setSuggestionWarningId('');
    const first = next === 'all' ? { id: 'all' } : next === 'class' ? data.classes[0] : next === 'teacher' ? data.teachers[0] : data.resources.find((item) => item.type === next);
    setEntityId(first?.id ?? '');
  };

  const loadSuggestions = useCallback(async (warning: QualitySummary['warnings'][number]) => {
    setLoadingSuggestions(true);
    setSuggestionWarningId(warning.id);
    try {
      const next = await api.swapSuggestions(warning.teacherId, warning.id, 6);
      setSuggestions(next);
      if (!next.length) notify('当前没有找到能改善该问题的合法交换，可尝试深度优化或选择其他课程', 'error');
    } catch (error) {
      setSuggestions([]);
      notify((error as Error).message, 'error');
    } finally {
      setLoadingSuggestions(false);
    }
  }, [notify]);

  const openSuggestion = useCallback((suggestion: SwapSuggestion) => {
    setSource(suggestion.preview.source);
    setPreview(suggestion.preview);
  }, []);

  const selectCell = useCallback(async (entry: ScheduleEntry | undefined, day: number, period: number) => {
    if (!source) {
      if (entry) setSource(entry);
      return;
    }
    if (entry?.id === source.id) {
      setSource(null);
      setPreview(null);
      return;
    }
    try {
      const nextPreview = await api.swapPreview(source.id, entry?.id ?? null, day, period);
      setPreview(nextPreview);
    } catch (error) {
      notify((error as Error).message, 'error');
    }
  }, [notify, source]);

  const previewMove = useCallback(async (moving: ScheduleEntry, entry: ScheduleEntry | undefined, day: number, period: number) => {
    if (entry?.id === moving.id) return;
    setSource(moving);
    try {
      setPreview(await api.swapPreview(moving.id, entry?.id ?? null, day, period));
    } catch (error) {
      notify((error as Error).message, 'error');
    }
  }, [notify]);

  const commitSwap = async () => {
    if (!source || !preview) return;
    setCommitting(true);
    try {
      const updated = await api.swapCommit(
        source.id,
        preview.target?.id ?? null,
        preview.targetDay,
        preview.targetPeriod,
      );
      onDataChange(updated);
      setSource(null);
      setPreview(null);
      setSuggestions([]);
      setSuggestionWarningId('');
      notify('联动调课已完成，相关课表已同步更新');
    } catch (error) {
      notify((error as Error).message, 'error');
    } finally {
      setCommitting(false);
    }
  };

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement) return;
      const command = event.metaKey || event.ctrlKey;
      if (command && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        void (event.shiftKey ? onRedo() : onUndo());
      } else if (command && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        void onRedo();
      } else if (command && event.key === 'Enter' && preview?.valid) {
        event.preventDefault();
        void commitSwap();
      } else if (event.key === 'Escape' && (source || preview)) {
        event.preventDefault();
        setSource(null);
        setPreview(null);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  });

  const hasImportedData = data.classes.length > 0 && data.teachers.length > 0 && data.subjects.length > 0;
  if (!hasImportedData) {
    return <ScheduleEmptyState onOpenImport={onOpenImport} onDownloadTemplate={onDownloadTemplate} />;
  }

  return (
    <div className={preview ? 'schedule-page drawer-open' : 'schedule-page'}>
      <section className="schedule-content">
        <div className="workspace-tabs" role="tablist">
          {views.map((item) => (
            <button key={item.id} role="tab" aria-selected={view === item.id} className={view === item.id ? 'active' : ''} onClick={() => changeView(item.id)}>{item.label}</button>
          ))}
        </div>
        <div className="schedule-toolbar">
          <label className="select-control"><span>{view === 'class' ? data.classes.find((item) => item.id === activeEntityId)?.grade ?? '全部年级' : '全部年级'}</span><ChevronDown size={15} /></label>
          <label className="select-control wide">
            <select value={activeEntityId} onChange={(event) => { setEntityId(event.target.value); setPreview(null); }} aria-label="选择课表对象">
              {entityOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <ChevronDown size={15} />
          </label>
          <label className="select-control"><span>常规周</span><ChevronDown size={15} /></label>
          <span className="toolbar-spacer" />
          <button className="button subtle narrow-quality-toggle" aria-pressed={narrowQualityOpen} onClick={() => setNarrowQualityOpen((current) => !current)}><ShieldCheck size={16} />排课质量</button>
          <button className="button subtle" onClick={() => notify(data.quality.hardConflicts ? `发现 ${data.quality.hardConflicts} 个硬冲突` : '检查完成：当前课表硬冲突为 0', data.quality.hardConflicts ? 'error' : 'success')}><Search size={16} />检查冲突</button>
          <button className="button subtle" disabled={!data.entries.length} title={data.entries.length ? '导出当前课表或全部课表' : '完成自动排课后才能导出'} onClick={() => setShowExport(true)}><Download size={16} />导出课表</button>
        </div>

        {view === 'all' ? <MasterTimetable data={data} source={source} preview={preview} onSelect={selectCell} /> : <div className="timetable-wrap">
          <table className="timetable">
            <thead>
              <tr><th className="time-head">节次</th>{dayLabels.map((day) => <th key={day}>{day}</th>)}</tr>
            </thead>
            <tbody>
              {periodNumbers.map((period) => {
                return (
                  <tr key={period} className={period === afternoonStart ? 'afternoon-start' : ''}>
                    <th><strong>第{period}节</strong><span>{periodTimeLabel(data.periodConfig.times, period)}</span></th>
                    {dayLabels.map((_, day) => {
                      const entry = lookup.get(`${day}-${period}`);
                      const outside = Boolean(activeClass && !availablePeriodsForGrade(data, activeClass.grade).includes(period));
                      const selected = source?.id === entry?.id;
                      const target = Boolean(
                        preview
                        && preview.targetDay === day
                        && preview.targetPeriod === period
                        && (!preview.target || preview.target.id === entry?.id),
                      );
                      const candidate = Boolean(source && !selected);
                      return (
                        <td key={`${day}-${period}`} className={outside ? 'outside-grade-period' : ''}>
                          <button
                            disabled={outside}
                            className={`lesson-cell${entry ? ' occupied' : ''}${selected ? ' source' : ''}${target ? ' target' : ''}${candidate ? ' candidate' : ''}${draggingId === entry?.id ? ' dragging' : ''}`}
                            onClick={() => selectCell(entry, day, period)}
                            draggable={Boolean(entry)}
                            onDragStart={(event) => {
                              if (!entry) return;
                              event.dataTransfer.effectAllowed = 'move';
                              event.dataTransfer.setData('text/plain', entry.id);
                              setDraggingId(entry.id);
                              setSource(entry);
                              setPreview(null);
                            }}
                            onDragOver={(event) => { if (source) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }}
                            onDrop={(event) => { event.preventDefault(); if (source) void previewMove(source, entry, day, period); setDraggingId(''); }}
                            onDragEnd={() => setDraggingId('')}
                            aria-label={outside ? `${dayLabels[day]}第${period}节不在该年级作息内` : entry ? `${dayLabels[day]}第${period}节 ${entry.subject} ${entry.teacherName}` : `${dayLabels[day]}第${period}节 空课`}
                            title={entry ? '拖动到目标课节，或点击后再选择目标' : source ? '松开以预览调课影响' : '空课节'}
                          >
                            {selected ? <span className="cell-flag source-flag">源</span> : null}
                            {target ? <span className="cell-flag target-flag">目标</span> : null}
                            {outside ? <span className="empty-slot">不排</span> : entry ? (
                              <><strong>{entry.subject}</strong><span>{view === 'teacher' ? entry.className : entry.teacherName}</span><small>{entry.resourceName}</small></>
                            ) : <span className="empty-slot">{source ? '选择检查' : '—'}</span>}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>}

        <div className="schedule-legend">
          <span><i className="legend-source" />当前选择</span>
          <span><i className="legend-target" />已验证目标</span>
          <span><i className="legend-disabled" />不可排</span>
          <p>{source ? '可切换到其他班级再选目标，系统会检查两节课的时段冲突。' : '拖动课程，或点击课程再选择目标；关联课表会一起更新。'}</p>
        </div>
      </section>

      {!preview ? <QualityPanel narrowOpen={narrowQualityOpen} onNarrowClose={() => setNarrowQualityOpen(false)} data={data} source={source} onClear={() => setSource(null)} notify={notify} suggestions={suggestions} suggestionWarningId={suggestionWarningId} loadingSuggestions={loadingSuggestions} onLoadSuggestions={loadSuggestions} onOpenSuggestion={openSuggestion} /> : null}
      {preview ? <SwapDrawer preview={preview} times={data.periodConfig.times} committing={committing} onCancel={() => { setPreview(null); setSource(null); }} onReselect={() => setPreview(null)} onConfirm={commitSwap} /> : null}

      <footer className="statusbar">
        <span>已排 <strong>{data.quality.scheduled}</strong> / {data.quality.total} 节</span>
        <span><i className="status-dot teal" />已验证合法目标</span>
        <span><i className="status-dot gray" />不可排（冲突）</span>
        <span className="statusbar-spacer" />
        <span>求解器状态：<strong className={data.entries.length ? 'success-text' : ''}>{data.entries.length ? '已有合法草稿' : '等待首次排课'}</strong></span>
        <span>最后求解：{data.lastSolvedAt}</span>
        <span className="schedule-shortcuts"><kbd>Ctrl+Z</kbd>撤销 <kbd>Ctrl+Enter</kbd>确认 <kbd>Esc</kbd>取消</span>
        {onNext ? <button className="classic-next-inline" onClick={onNext}>检查并导出<ArrowRight size={14} /></button> : null}
      </footer>

      {showExport ? <ExportDialog templates={data.templates} initialType={view} currentContext={{ view, entityId: activeEntityId }} onClose={() => setShowExport(false)} notify={notify} /> : null}
    </div>
  );
}

function ScheduleEmptyState({ onOpenImport, onDownloadTemplate }: Pick<Props, 'onOpenImport' | 'onDownloadTemplate'>) {
  return (
    <div className="schedule-empty-page">
      <section className="schedule-empty-card">
        <span className="empty-card-icon"><FileSpreadsheet size={34} /></span>
        <small>首次排课准备</small>
        <h1>先导入学校排课数据</h1>
        <p>当前没有完整的班级、年级课程和教师任课数据。课序不会预置演示数据，您看到的每个科目都将来自学校填写的 Excel。</p>
        <div className="empty-steps">
          <div><b>1</b><span><strong>下载模板</strong><small>获得标准 Excel 工作簿</small></span></div>
          <div><b>2</b><span><strong>填写学校数据</strong><small>班级、作息、年级课程与教师任课</small></span></div>
          <div><b>3</b><span><strong>导入并校验</strong><small>修正错误后确认入库</small></span></div>
          <div><b>4</b><span><strong>快速排课</strong><small>生成硬冲突为 0 的草稿</small></span></div>
        </div>
        <div className="empty-card-actions">
          <button className="button outline-primary" onClick={onDownloadTemplate}><Download size={17} />下载 Excel 模板</button>
          <button className="button primary" onClick={onOpenImport}>进入数据导入<ArrowRight size={17} /></button>
        </div>
      </section>
      <p className="empty-privacy"><ShieldCheck size={15} />所有数据与排课计算均保存在这台电脑上</p>
    </div>
  );
}

function MasterTimetable({ data, source, preview, onSelect }: { data: BootstrapData; source: ScheduleEntry | null; preview: SwapPreview | null; onSelect: (entry: ScheduleEntry | undefined, day: number, period: number) => void }) {
  const [activeDay, setActiveDay] = useState(0);
  const byClass = useMemo(() => {
    const result = new Map<string, ScheduleEntry>();
    data.entries.forEach((entry) => result.set(`${entry.classId}-${entry.day}-${entry.period}`, entry));
    return result;
  }, [data.entries]);
  const periods = Array.from({ length: data.periodConfig.maxPeriods }, (_, index) => index + 1);
  return (
    <div className="master-day-view">
      <div className="master-day-tabs" role="tablist" aria-label="选择全校总览日期">{dayLabels.map((day, index) => <button key={day} role="tab" aria-selected={index === activeDay} className={index === activeDay ? 'active' : ''} onClick={() => setActiveDay(index)}>{day}</button>)}</div>
      <div className="timetable-wrap master-wrap"><table className="timetable master-timetable">
        <thead><tr><th>年级</th><th>班级</th>{periods.map((period) => <th key={period}><strong>第{period}节</strong><span>{periodTimeLabel(data.periodConfig.times, period)}</span></th>)}</tr></thead>
        <tbody>{data.classes.map((classItem) => <tr key={classItem.id}><th>{classItem.grade}</th><th>{classItem.name}</th>{periods.map((period) => {
          const entry = byClass.get(`${classItem.id}-${activeDay}-${period}`);
          const outside = !availablePeriodsForGrade(data, classItem.grade).includes(period);
          return <td key={period} className={outside ? 'outside-grade-period' : ''}><button disabled={outside} className={`lesson-cell${entry ? ' occupied' : ''}${source?.id === entry?.id ? ' source' : ''}${preview?.target?.id === entry?.id ? ' target' : ''}`} onClick={() => onSelect(entry, activeDay, period)} aria-label={outside ? `${classItem.name} 第${period}节不在该年级作息内` : entry ? `${classItem.name} ${dayLabels[activeDay]}第${period}节 ${entry.subject} ${entry.teacherName}` : `${classItem.name} ${dayLabels[activeDay]}第${period}节 空课`}>{outside ? <span className="empty-slot">不排</span> : entry ? <><strong>{entry.subject}</strong><span>{entry.teacherName}</span></> : <span className="empty-slot">—</span>}</button></td>;
        })}</tr>)}</tbody>
      </table></div>
    </div>
  );
}

function QualityPanel({ data, source, onClear, notify, suggestions, suggestionWarningId, loadingSuggestions, onLoadSuggestions, onOpenSuggestion, narrowOpen, onNarrowClose }: { data: BootstrapData; source: ScheduleEntry | null; onClear: () => void; notify: Props['notify']; suggestions: SwapSuggestion[]; suggestionWarningId: string; loadingSuggestions: boolean; onLoadSuggestions: (warning: QualitySummary['warnings'][number]) => Promise<void>; onOpenSuggestion: (suggestion: SwapSuggestion) => void; narrowOpen: boolean; onNarrowClose: () => void }) {
  if (!data.entries.length) {
    return (
      <aside className={`quality-panel presolve-panel${narrowOpen ? ' narrow-open' : ''}`}>
        <div className="panel-title"><h2>排课准备</h2><span><ShieldCheck size={19} /><button className="icon-button small narrow-quality-close" aria-label="关闭排课准备" onClick={onNarrowClose}><X size={16} /></button></span></div>
        <span className="presolve-icon"><Lightbulb size={25} /></span>
        <h3>数据已导入，等待首次排课</h3>
        <p>先在“规则设置”确认上午优先科目和均衡权重，再点击右上角“快速排课”。</p>
        <dl>
          <div><dt>班级</dt><dd>{data.classes.length} 个</dd></div>
          <div><dt>教师</dt><dd>{data.teachers.length} 名</dd></div>
          <div><dt>科目</dt><dd>{data.subjects.length} 门</dd></div>
          <div><dt>待排课时</dt><dd>{data.quality.total} 节</dd></div>
        </dl>
      </aside>
    );
  }
  return (
    <aside className={`quality-panel${narrowOpen ? ' narrow-open' : ''}`}>
      <div className="panel-title"><h2>排课质量</h2><span><ShieldCheck size={19} /><button className="icon-button small narrow-quality-close" aria-label="关闭排课质量" onClick={onNarrowClose}><X size={16} /></button></span></div>
      <div className="quality-grid">
        <div><span>硬冲突</span><strong>{data.quality.hardConflicts}</strong></div>
        <div><span>软规则满足</span><strong>{data.quality.softScore}%</strong></div>
        <div><span>教师日负荷</span><strong className="metric-word">均衡</strong><i className="mini-bars"><b /><b /><b /><b /><b /></i></div>
        <div><span>上午主科覆盖</span><strong>{data.quality.morningCoreRate}%</strong></div>
      </div>
      <div className="warning-list">
        {data.quality.warnings.map((warning) => (
          <button key={warning.id} className={suggestionWarningId === warning.id ? 'active' : ''} onClick={() => void onLoadSuggestions(warning)}><AlertTriangle size={17} /><span><strong>{warning.title}</strong><small>{warning.detail}</small></span>{loadingSuggestions && suggestionWarningId === warning.id ? <LoaderCircle className="spin" size={16} /> : <ChevronDown className="rotate-minus-90" size={16} />}</button>
        ))}
      </div>
      {suggestions.length ? <div className="swap-suggestion-list" aria-label="合法调课建议">
        <div><strong>可直接预览的合法交换</strong><small>选择后仍需确认，不会自动修改课表</small></div>
        {suggestions.slice(0, 4).map((suggestion) => <button key={suggestion.id} onClick={() => onOpenSuggestion(suggestion)}>
          <span><strong>{suggestion.preview.source.className} · {suggestion.preview.source.subject}</strong><small>{dayLabels[suggestion.preview.source.day]}第{suggestion.preview.source.period}节 → {dayLabels[suggestion.preview.targetDay]}第{suggestion.preview.targetPeriod}节</small></span>
          <span><b>{suggestion.reason}</b><small>{suggestion.improvement}</small></span>
          <ArrowRight size={15} />
        </button>)}
      </div> : null}
      <button className="button outline-primary full" disabled={loadingSuggestions || !data.quality.warnings.length} onClick={() => { const warning = data.quality.warnings.find((item) => item.teacherId) ?? data.quality.warnings[0]; if (warning) void onLoadSuggestions(warning); else notify('当前没有需要处理的优化建议'); }}><Lightbulb size={16} />{loadingSuggestions ? '正在生成合法建议…' : suggestions.length ? '重新生成建议' : '查看优化建议'}</button>
      <div className="panel-divider" />
      <div className="selection-panel">
        <div className="panel-title"><h2>当前选择</h2>{source ? <button className="icon-button small" onClick={onClear}><X size={15} /></button> : null}</div>
        {source ? (
          <dl>
            <div><dt>课程</dt><dd>{source.subject}</dd></div>
            <div><dt>教师</dt><dd>{source.teacherName}</dd></div>
            <div><dt>时间</dt><dd>{dayLabels[source.day]}第{source.period}节 · {periodTimeLabel(data.periodConfig.times, source.period)}</dd></div>
            <div><dt>教室</dt><dd>{source.resourceName}</dd></div>
            <div><dt>班级</dt><dd>{source.className}</dd></div>
          </dl>
        ) : <div className="selection-empty"><Users size={26} /><p>点击课表中的课程<br />开始联动调课</p></div>}
      </div>
    </aside>
  );
}

function SwapDrawer({ preview, times, committing, onCancel, onReselect, onConfirm }: { preview: SwapPreview; times: BootstrapData['periodConfig']['times']; committing: boolean; onCancel: () => void; onReselect: () => void; onConfirm: () => void }) {
  const targetDay = preview.targetDay;
  const targetPeriod = preview.targetPeriod;
  return (
    <aside className="swap-drawer">
      <div className="drawer-header"><div><h2>预览调课影响</h2><p>{dayLabels[targetDay]}第{targetPeriod}节 · {periodTimeLabel(times, targetPeriod)} · {preview.valid ? '可提交' : '不可提交'}</p></div><button className="icon-button" onClick={onCancel} aria-label="关闭调课预览"><X size={19} /></button></div>
      <div className="swap-comparison">
        <div><small>交换前（当前）</small><CourseSummary entry={preview.source} times={times} /></div>
        <ArrowRight size={20} />
        <div><small>交换后（生效后）</small><CourseSummary entry={{ ...preview.source, day: targetDay, period: targetPeriod }} times={times} /></div>
      </div>
      {preview.target ? (
        <div className="swap-comparison secondary">
          <div><CourseSummary entry={preview.target} times={times} accent="teal" /></div>
          <ArrowRight size={20} />
          <div><CourseSummary entry={{ ...preview.target, day: preview.source.day, period: preview.source.period }} times={times} accent="teal" /></div>
        </div>
      ) : null}
      <section className="drawer-section">
        <h3>将同步更新 {preview.impacts.length} 张课表</h3>
        <div className="impact-list">
          {preview.impacts.map((impact) => <div key={impact.label}><span><Users size={16} />{impact.label}</span><strong><Check size={15} />{impact.detail}</strong></div>)}
        </div>
      </section>
      <section className="drawer-section">
        <h3>规则影响</h3>
        <div className="rule-delta-list">
          {preview.qualityDelta.map((item) => <div key={item.label}><span>{item.label}</span><span>{item.before} <ArrowRight size={13} /> <strong className={item.positive ? 'success-text' : ''}>{item.after}</strong></span></div>)}
        </div>
      </section>
      {!preview.valid ? <div className="swap-invalid"><AlertTriangle size={17} /><span><strong>该目标不符合硬规则</strong>{preview.reasons.map((reason) => <small key={reason}>{reason}</small>)}</span></div> : null}
      <div className="undo-note"><ShieldCheck size={16} />确认后会生成一条可撤销的操作记录</div>
      <div className="drawer-footer">
        <button className="button subtle" onClick={onCancel}>取消</button>
        <button className="button subtle" onClick={onReselect}>重新选择</button>
        <button className="button primary" disabled={!preview.valid || committing} onClick={onConfirm}>{committing ? '正在交换…' : '确认交换'}</button>
      </div>
    </aside>
  );
}

function CourseSummary({ entry, times, accent = 'blue' }: { entry: ScheduleEntry; times: BootstrapData['periodConfig']['times']; accent?: 'blue' | 'teal' }) {
  return (
    <div className={`course-summary ${accent}`}>
      <strong>{dayLabels[entry.day]} 第{entry.period}节 · {periodTimeLabel(times, entry.period)}</strong>
      <span>{entry.className}　{entry.subject}</span>
      <span>{entry.teacherName}</span>
      <span>{entry.resourceName}</span>
    </div>
  );
}
