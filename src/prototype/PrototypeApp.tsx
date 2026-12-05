import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowRight, FileSpreadsheet, Settings2 } from 'lucide-react';
import { api } from '../lib/api';
import type { BatchExportTemplates, RuleConfig, ScheduleView } from '../types';
import { TemplateDesigner } from '../components/TemplateDesigner';
import { Adjustment } from './Adjustment';
import { Preparation } from './Preparation';
import type { Binding, Bridge, Candidate, DisplayPreferences, Editor, State, Validation } from './workbench';

const STEPS = [['data', '准备数据'], ['solve', '自动排课'], ['adjust', '人工调整']] as const;
type Step = typeof STEPS[number][0];
const PRESETS = [
  ['日常排课', '兼顾上午主科、连堂与教师负担', ['core_morning', 'core_double_periods', 'non_core_afternoon', 'daily_balance', 'unpopular_balance', 'unpopular_day_spread', 'subject_spread']],
  ['主科优先', '尽量安排主科上午上课，每周约两天连堂', ['core_morning', 'core_double_periods', 'non_core_afternoon', 'subject_spread']],
  ['教师均衡', '分散首末与负担较重的课节，减少连续授课和空档', ['daily_balance', 'unpopular_balance', 'unpopular_day_spread', 'avoid_three_consecutive', 'teacher_gaps']],
] as const;
const FILE_STATUS: Record<Binding['status'], string> = {
  unbound: 'Excel 未发布', synced: 'Excel 已同步', pending: 'Excel 待更新', locked: 'Excel 暂时无法写入',
  conflict: 'Excel 需要处理', error: 'Excel 更新失败', 'other-term': '本学期尚未发布', 'awaiting-schedule': '等待新课表',
};
const TYPES: Partial<Record<ScheduleView, string>> = { all: '全校', class: '班级', teacher: '教师', classroom: '教室', venue: '场地' };
const DISPLAY_FIELDS: [Exclude<keyof DisplayPreferences, 'density'>, string][] = [
  ['teacher', '任课教师'], ['className', '上课班级'], ['classroom', '行政教室'],
  ['venue', '专用场地'], ['bellNotes', '课前与课间备注'],
];
const ruleSignature = (rules: RuleConfig[], subjects: string[]) => JSON.stringify([
  rules.map(({ id, enabled, weight }) => [id, enabled, weight]), [...subjects].sort(),
]);
const errors = (result: Validation) => result.rows.some(row => row.status === 'error');

function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={`wb-modal ${wide ? 'wide' : ''}`} aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="wb-line"><h2>{title}</h2><button className="p-text-button" onClick={onClose}>关闭</button></header>{children}
  </dialog>;
}

export function PrototypeApp() {
  const bridge = window.kexuWorkbench;
  if (!bridge) return <main className="wb-empty wb-standalone"><FileSpreadsheet size={32} /><h1>课序工作台</h1><p>请通过本地桌面工作台打开，以使用真实排课和 Excel 文件更新。</p><code>npm run workbench</code></main>;
  return <Workbench bridge={bridge} />;
}

function Workbench({ bridge }: { bridge: Bridge }) {
  const [state, setState] = useState<State | null>(null);
  const [step, setStep] = useState<Step>('data');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [validation, setValidation] = useState<Validation | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [notice, report] = useState('');
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [candidateSignature, setCandidateSignature] = useState('');
  const [rules, setRules] = useState<RuleConfig[]>([]);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [preset, setPreset] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [solving, setSolving] = useState(false);
  const [solveMode, setSolveMode] = useState<'quick' | 'optimize' | 'local'>('quick');
  const [exportTypes, setExportTypes] = useState<ScheduleView[]>(['all', 'class', 'teacher']);
  const [includeIndex, setIncludeIndex] = useState(true);
  const [prepareFocus, setPrepareFocus] = useState<{ page: 'courses' | 'settings'; query: string } | null>(null);
  const retryCount = useRef(0);
  const [modal, setModal] = useState<'status' | 'bind' | 'templates' | 'display' | null>(null);
  const [draftDisplay, setDraftDisplay] = useState<DisplayPreferences | null>(null);
  const [templates, setTemplates] = useState<BatchExportTemplates>({});
  const syncInFlight = useRef(false);
  const retried = useRef(false);
  const attemptedRevision = useRef<string | null>(null);
  const locked = useRef(false);

  const setBinding = useCallback((binding: Binding) => {
    setState(current => current ? { ...current, binding } : current);
  }, []);
  const sync = useCallback(async () => {
    if (syncInFlight.current) return;
    syncInFlight.current = true;
    setSyncing(true);
    try {
      const published = await bridge.publish();
      // Another adjustment may finish while the file task is returning.
      const current = await bridge.state();
      setBinding(current.binding.path ? current.binding : published);
    }
    catch (error) { report((error as Error).message); }
    finally { syncInFlight.current = false; setSyncing(false); }
  }, [bridge, setBinding]);

  useEffect(() => {
    let mounted = true;
    void bridge.state().then(result => {
      if (!mounted) return;
      setState(result);
      setEditor(result.editor);
      setSolveMode(result.previous && !result.data.entries.length ? 'local' : 'quick');
      setRules(result.data.rules);
      setSubjects(result.data.coreSubjects);
      setCandidate(result.data.pendingCandidate ?? null);
      setCandidateSignature(ruleSignature(result.data.rules, result.data.coreSubjects));
      setStep(result.data.pendingCandidate ? 'solve' : result.data.entries.length ? 'adjust' : 'data');
      if (!retried.current && result.binding.status === 'locked') { retried.current = true; void sync(); }
    }).catch(error => { if (mounted) report(error.message); });
    return () => { mounted = false; };
  }, [bridge, sync]);

  useEffect(() => {
    const revision = state?.binding.currentRevision;
    if (state?.binding.status !== 'pending' || !revision || attemptedRevision.current === revision || busy || syncing) return;
    const timer = setTimeout(() => {
      attemptedRevision.current = revision;
      void sync();
    }, 450);
    return () => clearTimeout(timer);
  }, [state?.binding, busy, syncing, sync]);

  useEffect(() => {
    if (!solving) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const progress = await bridge.solveProgress();
        if (!active) return;
        if (progress.candidate) setCandidate(progress.candidate);
        if (!progress.running) {
          setSolving(false);
          if (progress.error) report(progress.error);
        } else timer = setTimeout(poll, 800);
      } catch (error) {
        if (active) { setSolving(false); report((error as Error).message); }
      }
    };
    timer = setTimeout(poll, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [solving, bridge]);

  useEffect(() => {
    if (state?.binding.status !== 'locked' || syncing || retryCount.current >= 3) return;
    const timer = setTimeout(() => { retryCount.current += 1; void sync(); }, 2500 * (retryCount.current + 1));
    return () => clearTimeout(timer);
  }, [state?.binding, syncing, sync]);

  useEffect(() => {
    const pendingFile = syncing || (state?.binding.path && ['pending', 'locked', 'conflict', 'error'].includes(state.binding.status));
    if (!dirty && !busy && !solving && !pendingFile) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy, solving, syncing, state?.binding]);

  async function run(label: string, action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    report('');
    setBusy(label);
    try { await action(); }
    catch (error) { report((error as Error).message); }
    finally { locked.current = false; setBusy(''); }
  }

  function navigate(next: Step) {
    if (busy || solving || (next === 'solve' && (!state?.editor || dirty))) return;
    if (next === 'adjust' && !state?.data.entries.length && !state?.previous) return;
    setStep(next);
    report('');
  }

  async function changeSchedule(args: Parameters<Bridge['mutate']>[0]) {
    await run(args.action === 'accept' ? '正在采用课表' : '正在保存调课', async () => {
      if (solving) { await bridge.cancelSolve(); setSolving(false); }
      const next = await bridge.mutate(args);
      setState(next);
      setCandidate(next.data.pendingCandidate ?? null);
      setStep('adjust');
      report(args.action === 'accept' ? '已采用新课表' : '课表已保存');
    });
  }

  if (!state) return <main className="wb-empty wb-standalone"><h1>课序工作台</h1><p role="status">{notice || '正在打开本地工作台…'}</p></main>;
  const { data, binding } = state;
  const candidateStale = !!candidate?.candidate && candidateSignature !== ruleSignature(rules, subjects);
  const showBind = () => {
    setTemplates({}); setExportTypes(state.binding.exportTypes ?? ['all', 'class', 'teacher']);
    setIncludeIndex(state.binding.includeIndex ?? true); setModal('bind');
  };
  const fileStatus = syncing ? '正在更新 Excel…' : FILE_STATUS[binding.status];
  const types = (Object.keys(TYPES) as ScheduleView[]).filter(type => !['classroom', 'venue'].includes(type) || data.resources.some(item => item.type === type));
  return <div className="wb-app">
    <header className="wb-top">
      <span className="p-brand">课序</span>
      <span className="wb-term">{state.editor?.demoResources ? '演示学校 · ' + data.termTitle : data.termTitle === '未设置学期' ? '排课工作台' : data.termTitle}</span>
      <nav aria-label="排课步骤">{STEPS.map(([value, label]) => <button className={step === value ? 'wb-tab active' : 'wb-tab'} key={value}
        aria-current={step === value ? 'step' : undefined}
        disabled={!!busy || solving || (value === 'solve' && (!state.editor || dirty)) || (value === 'adjust' && !data.entries.length && !state.previous)}
        onClick={() => navigate(value)}>{label}</button>)}</nav>
      <button className={`p-text-button wb-file-status ${binding.status}`} onClick={() => setModal('status')}><FileSpreadsheet size={16} /><span>{fileStatus}</span></button>
    </header>
    <main className={`wb-body ${step === 'adjust' ? 'wb-adjust' : ''}`}>
      {step === 'data' && <Preparation state={state} editor={editor} validation={validation} dirty={dirty} busy={!!busy || solving} initialFocus={prepareFocus}
        change={next => { setEditor(next); setValidation(null); setDirty(true); }}
        onImport={() => {
          if (dirty && !window.confirm('要用新选取的工作簿替换当前未保存的修改吗？')) return;
          void run('正在读取 Excel', async () => {
            const incoming = await bridge.openImport();
            if (!incoming) return;
            setEditor(incoming.editor);
            setValidation(incoming.validation);
            setDirty(true);
          });
        }}
        onDownload={includeResources => void run('正在保存模板', async () => {
          const result = await api.downloadImportTemplate(includeResources);
          if (!result.cancelled) report('导入模板已保存');
        })}
        onSave={() => editor && void run('正在校验并保存数据', async () => {
          let result = await bridge.saveData({ editor, commit: true });
          setValidation(result.validation);
          if (errors(result.validation)) { report('请修正表格中的错误后再继续'); return; }
          if (result.confirmation) {
            const { warnings, replan } = result.confirmation;
            const messages = [
              replan ? '将先尝试局部重排，保留未修改课程的时间。上次课表可继续查看。' : '',
              warnings ? `还有 ${warnings} 项提醒，请确认表格中的内容。` : '',
            ];
            if (!window.confirm(messages.filter(Boolean).join('\n') + '\n继续保存？')) return;
            result = await bridge.saveData({ editor, commit: true, confirmed: true });
            setValidation(result.validation);
          }
          if (result.state) {
            setState(result.state); setCandidate(result.state.data.pendingCandidate ?? null); setDirty(false);
            setSolveMode(result.state.previous ? 'local' : 'quick');
            setStep(result.state.data.entries.length ? 'adjust' : 'solve');
          }
        })}
        onNext={() => navigate('solve')} />}
      {step === 'solve' && <div className="wb-solve">
        <div className="wb-heading"><div><h1>自动排课</h1><p>每位教师每天最多 3 节正课。下方偏好用于比较满足硬规则的方案。</p></div></div>
        <div className="wb-current-goal"><div><small>排课目标</small><h2>{preset === null ? '日常排课与当前规则' : PRESETS[preset][0]}</h2>
          <p>{preset === null ? '兼顾上午主科、连堂和教师负担，可展开调整。' : PRESETS[preset][1]}</p></div></div>
        <details className="wb-rules"><summary><Settings2 size={16} />排课目标与规则</summary>
          <fieldset className="wb-presets"><legend>目标预设</legend>{PRESETS.map(([title, description, enabled], index) => <label className={preset === index ? 'active' : ''} key={title}>
            <input type="radio" name="preset" checked={preset === index} disabled={!!busy || solving} onChange={() => {
              setPreset(index);
              setRules(current => current.map(rule => rule.hard ? rule : { ...rule, enabled: (enabled as readonly string[]).includes(rule.id), weight: 'high' }));
            }} /><span><strong>{title}</strong><small>{description}</small></span>
          </label>)}</fieldset>
          <fieldset disabled={!!busy || solving}><legend>上午优先与连堂科目</legend><div className="wb-actions">{data.subjects.map(subject => <label key={subject}><input type="checkbox" checked={subjects.includes(subject)} onChange={event => {
            setPreset(null); setSubjects(current => event.target.checked ? [...current, subject] : current.filter(item => item !== subject));
          }} />{subject}</label>)}</div></fieldset>
          <div className="wb-rule-list">{rules.filter(rule => !rule.hard).map(rule => <div key={rule.id} className="wb-line">
            <label><input type="checkbox" disabled={!!busy} checked={rule.enabled} onChange={event => {
              setPreset(null); setRules(list => list.map(item => item.id === rule.id ? { ...item, enabled: event.target.checked } : item));
            }} /> <strong>{rule.label}</strong><small>{rule.description}</small></label>
            <select aria-label={`${rule.label}权重`} disabled={!!busy || solving || !rule.enabled} value={rule.weight} onChange={event => {
              const weight = event.target.value as RuleConfig['weight'];
              setPreset(null); setRules(list => list.map(item => item.id === rule.id ? { ...item, weight } : item));
            }}><option value="low">低</option><option value="medium">中</option><option value="high">高</option></select>
          </div>)}</div>
        </details>
        {candidate && <section className="wb-result" aria-label="排课结果">
          <div className="wb-line"><h2>{candidateStale ? '按上一次条件生成的方案' : candidate.candidate ? '找到可用方案' : '本次未生成课表'}</h2>
            {candidate.candidate && !candidateStale && <button className="p-button primary" disabled={!!busy} onClick={() => void changeSchedule({ action: 'accept' })}>采用此方案 <ArrowRight size={16} /></button>}</div>
          {candidate.candidate && <><p>{candidate.quality.scheduled}/{candidate.quality.total} 节已排 · {candidate.quality.hardConflicts} 项硬冲突{candidate.changedLessons != null ? ` · 相比当前课表调整 ${candidate.changedLessons} 节` : ''}</p>
            {!!candidate.changes?.length && <details className="wb-result-details"><summary>查看变动课程（{candidate.changes.length} 项）</summary>
              <div className="wb-change-list">{candidate.changes.map((change, index) => <p key={index}>
                <strong>{change.className} · {change.subject} · {change.teacherName}</strong><br />
                {change.removed.length ? change.removed.map(([day, period]) => `${['周一','周二','周三','周四','周五'][day]}第${period}节`).join('、') : '新增'}
                {' → '}
                {change.added.length ? change.added.map(([day, period]) => `${['周一','周二','周三','周四','周五'][day]}第${period}节`).join('、') : '移除'}
              </p>)}</div>
            </details>}
            {!!candidate.frozenLessons && <p>已保留 {candidate.frozenLessons} 节未修改课程的时间</p>}
            <details className="wb-result-details"><summary>查看偏好与待优化项</summary><p>主科上午 {candidate.quality.morningCoreRate}% · 教师负荷均衡 {candidate.quality.teacherBalance}%</p>
            {candidate.preferences?.map(item => <p key={item.label}>{item.label} {item.met}/{item.total}</p>)}
            {!!candidate.quality.warnings.length && <details><summary>查看待优化项（{candidate.quality.warnings.length}）</summary><ul>{candidate.quality.warnings.map(item => <li key={item.id}>{item.title} · {item.detail}</li>)}</ul></details>}</details></>}
          {!candidate.candidate && <ul>{(candidate.diagnostics ?? candidate.messages.map(message => ({ message, query: '', page: 'settings' as const }))).map((item, index) => <li key={index}>
            {item.message} <button className="p-text-button" onClick={() => {
              setPrepareFocus({ page: item.page, query: item.query }); setStep('data');
            }}>检查相关数据</button></li>)}</ul>}
        </section>}
        <div className="wb-sticky"><span role="status">{busy || (solving ? '正在搜索，找到方案后可随时采用' : state.previous ? '上次课表仍可查看' : '')}</span>
          <div className="wb-actions">
            {solving ? <button className="p-button" onClick={() => void run('正在停止排课', async () => {
              await bridge.cancelSolve(); setSolving(false); report('已停止，找到的方案仍可采用');
            })}>停止搜索</button> : <>
              {(candidate || data.entries.length > 0) && <button className="p-button" disabled={!!busy || syncing}
                onClick={() => generate('optimize')}>继续优化</button>}
              {state.previous && <button className="p-button" disabled={!!busy || syncing} onClick={() => generate('quick')}>全校重新排课</button>}
              <button className={`p-button ${candidate?.candidate && !candidateStale ? '' : 'primary'}`} disabled={!!busy || syncing}
                onClick={() => generate(solveMode)}>{candidateStale ? '按新条件重新生成' : solveMode === 'local' ? '局部重排' : candidate ? '重新生成' : '生成课表'}</button>
            </>}

          </div>
        </div>
      </div>}
      {step === 'adjust' && <Adjustment state={state} bridge={bridge} busy={!!busy} mutate={args => void changeSchedule(args)} publish={showBind}
        configureDisplay={() => { setDraftDisplay(state.display); setModal('display'); }} report={report} />}
    </main>
    <footer className={notice ? 'wb-bottom' : 'wb-sr'} role="status">{notice || busy}</footer>
    {modal === 'display' && draftDisplay && <Modal title="课表显示" onClose={() => setModal(null)}>
      <p>勾选要显示的附加信息。科目、节次和上课时间始终显示。</p>
      <label className="wb-line wb-density-label">课表密度<select aria-label="课表密度" value={draftDisplay.density ?? 'compact'}
        onChange={event => setDraftDisplay({ ...draftDisplay, density: event.target.value as 'compact' | 'detailed' })}>
        <option value="compact">简洁</option><option value="detailed">详细</option>
      </select></label>
      <div className="wb-display-fields">{DISPLAY_FIELDS.map(([key, label]) => <label key={key}>
        <input type="checkbox" disabled={!!busy} checked={draftDisplay[key]}
          onChange={event => setDraftDisplay({ ...draftDisplay, [key]: event.target.checked })} />{label}
      </label>)}</div>
      <p className="wb-muted">设置适用于工作台和软件默认 Excel 格式。自定义模板按自身的字段映射显示。</p>
      <div className="wb-actions"><button className="p-button primary" disabled={!!busy} onClick={() => void run('正在保存显示设置', async () => {
        const result = await bridge.saveDisplay({ display: draftDisplay });
        setState(current => current ? { ...current, ...result } : current);
        setModal(null);
        report('课表显示设置已保存');
      })}>保存显示设置</button></div>
      {notice && <p className="wb-alert" role="alert">{notice}</p>}
    </Modal>}
    {modal === 'status' && <Modal title="Excel 发布状态" onClose={() => setModal(null)}>
      <p><strong>{fileStatus}</strong></p>
      {binding.path && <p className="wb-path">{binding.path}</p>}
      {binding.revision && <p className="wb-muted">课表版本 {binding.currentRevision?.slice(0, 8) ?? '待排课'} · 已同步版本 {binding.revision.slice(0, 8)}</p>}
      {binding.updatedAt && <p>上次写入 {binding.updatedAt.replace('T', ' ')} · {binding.sheetCount} 张工作表</p>}
      <p className="wb-muted">{binding.message || '课序保存每次调课。成功发布后，后续调整会更新同一份工作簿。'}</p>
      <div className="wb-actions">
        {binding.path && <button className="p-button" disabled={syncing} onClick={() => void run('正在定位文件', () => api.revealPath(binding.path!))}>查看位置</button>}
        {binding.path && !['other-term', 'awaiting-schedule'].includes(binding.status) && <button className="p-button" disabled={syncing || !!busy} onClick={() => void sync()}>{binding.status === 'synced' ? '检查文件' : '重试同步'}</button>}
        <button className="p-button primary" disabled={syncing || !!busy || !data.entries.length} onClick={showBind}>{binding.path ? '改选发布位置' : '首次发布'}</button>
      </div>
    </Modal>}
    {modal === 'bind' && <Modal title="确认并发布 Excel" onClose={() => setModal(null)}>
      <p>选择需要的课表，保存到同一份 Excel。</p>
      <div className="wb-display-fields">{types.map(type => <label key={type}><input type="checkbox" checked={exportTypes.includes(type)}
        onChange={event => setExportTypes(current => event.target.checked ? [...current, type] : current.filter(value => value !== type))} />{TYPES[type]}课表</label>)}</div>
      <label className="wb-index-choice"><input type="checkbox" checked={includeIndex} onChange={event => setIncludeIndex(event.target.checked)} /> 添加可点击的课表目录</label>
      <details className="wb-format"><summary>工作簿格式 · {Object.values(templates).some(Boolean) ? '已选自定义模板' : '软件默认格式'}</summary>
        {types.filter(type => exportTypes.includes(type)).map(type => <label className="wb-line" key={type}>{TYPES[type]}课表<select value={templates[type] ?? ''} onChange={event => setTemplates(current => ({ ...current, [type]: event.target.value }))}>
          <option value="">软件默认格式</option>{data.templates.filter(item => item.active && item.exportType === type).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>)}
        <button className="p-text-button" onClick={() => setModal('templates')}>管理 Excel 模板</button>
      </details>
      <div className="wb-actions"><button className="p-button primary" disabled={syncing || !!busy || !exportTypes.length} onClick={() => void run('正在写入 Excel', async () => {
        const binding = await bridge.bind({ templates, exportTypes, includeIndex });
        if (binding) { retryCount.current = 0; setBinding(binding); setModal(null); report('已发布，后续调课将更新同一份 Excel'); }
      })}>选择保存位置并发布 <ArrowRight size={16} /></button></div>
      {notice && <p className="wb-alert" role="alert">{notice}</p>}
    </Modal>}
    {modal === 'templates' && <Modal title="导出模板" wide onClose={() => setModal('bind')}>
      <TemplateDesigner templates={data.templates} onTemplatesChange={next => {
        setState(current => current ? { ...current, data: { ...current.data, templates: next } } : current);
        void bridge.state().then(latest => setBinding(latest.binding)).catch(error => report((error as Error).message));
      }} notify={report} />
      {notice && <p role="status">{notice}</p>}
    </Modal>}
  </div>;

  function generate(mode: 'quick' | 'optimize' | 'local') {
    void run('正在开始排课', async () => {
      setCandidate(null);
      setCandidateSignature(ruleSignature(rules, subjects));
      setSolveMode(mode);
      await bridge.startSolve({ mode, rules, subjects });
      setSolving(true);
    });
  }
}
