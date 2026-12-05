import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Clock3, LockKeyhole, Play, Save, ShieldCheck, Sparkles, WandSparkles } from 'lucide-react';
import { planningReadiness } from '../lib/readiness';
import type { BootstrapData, RuleConfig, RuleWeight } from '../types';

interface Props {
  data: BootstrapData;
  onSolve: (mode: 'quick' | 'optimize') => Promise<void> | void;
  onUpdateRules: (rules: RuleConfig[], coreSubjects: string[]) => Promise<void> | void;
  onGoToStep: (step: number) => void;
  onNext: () => void;
}

const presets: Array<{ id: string; label: string; detail: string; enabled: string[]; high: string[] }> = [
  { id: 'balanced', label: '均衡推荐', detail: '兼顾主科连堂、下午科目、教师负荷和跨日分散', enabled: ['core_morning', 'core_double_periods', 'non_core_afternoon', 'avoid_core_last', 'unpopular_balance', 'daily_balance', 'avoid_three_consecutive', 'avoid_first_last', 'subject_spread', 'unpopular_day_spread'], high: ['core_morning', 'core_double_periods', 'avoid_core_last', 'unpopular_balance', 'avoid_three_consecutive'] },
  { id: 'teacher', label: '教师友好', detail: '重点减少连排、末节和日内空档', enabled: ['unpopular_balance', 'daily_balance', 'avoid_three_consecutive', 'avoid_first_last', 'teacher_gaps', 'unpopular_day_spread', 'subject_spread'], high: ['daily_balance', 'avoid_three_consecutive', 'teacher_gaps', 'unpopular_day_spread'] },
  { id: 'core', label: '主科优先', detail: '上午优先并尽量安排每周约两天连堂', enabled: ['core_morning', 'core_double_periods', 'non_core_afternoon', 'core_early', 'avoid_core_last', 'unpopular_balance', 'daily_balance', 'avoid_three_consecutive', 'subject_spread'], high: ['core_morning', 'core_double_periods', 'core_early', 'avoid_core_last'] },
];

function detectPreset(rules: RuleConfig[]): string {
  const softRules = rules.filter((rule) => !rule.hard);
  return presets.find((preset) => softRules.every((rule) => (
    rule.enabled === preset.enabled.includes(rule.id)
    && (!rule.enabled || rule.weight === (preset.high.includes(rule.id) ? 'high' : 'medium'))
  )))?.id ?? 'custom';
}

export function ClassicAutoScheduleWorkspace({ data, onSolve, onUpdateRules, onGoToStep, onNext }: Props) {
  const [draft, setDraft] = useState(data.rules);
  const [coreSubjects, setCoreSubjects] = useState(data.coreSubjects);
  const [selectedPreset, setSelectedPreset] = useState(() => detectPreset(data.rules));
  const [saving, setSaving] = useState(false);
  useEffect(() => { setDraft(data.rules); setSelectedPreset(detectPreset(data.rules)); }, [data.rules]);
  useEffect(() => setCoreSubjects(data.coreSubjects), [data.coreSubjects]);
  const softRules = draft.filter((rule) => !rule.hard);

  const precheck = useMemo(() => {
    const readiness = planningReadiness(data);
    return readiness.blockers.map((item) => ({ label: item.label, detail: item.detail, step: item.classicStep }));
  }, [data]);
  const ready = precheck.length === 0;

  const update = (id: string, patch: Partial<RuleConfig>) => setDraft((current) => current.map((rule) => rule.id === id ? { ...rule, ...patch } : rule));
  const applyPreset = (preset: typeof presets[number]) => {
    setSelectedPreset(preset.id);
    setDraft((current) => current.map((rule) => rule.hard ? rule : { ...rule, enabled: preset.enabled.includes(rule.id), weight: preset.high.includes(rule.id) ? 'high' : 'medium' }));
  };
  const saveAndSolve = async (mode: 'quick' | 'optimize') => {
    setSaving(true);
    try { await onUpdateRules(draft, coreSubjects); await onSolve(mode); }
    finally { setSaving(false); }
  };

  return <div className="workspace-page classic-solver-page">
    <div className="page-heading"><div><span className="classic-step-kicker">经典流程 · 第 5 步</span><h1>选择条件并自动排课</h1><p>先选接近学校习惯的预设，再微调具体条件；系统始终优先保证硬冲突为 0</p></div><button className="button subtle" onClick={() => void onUpdateRules(draft, coreSubjects)}><Save size={16} />仅保存条件</button></div>
    <div className="classic-solver-layout">
      <section className="solver-rule-panel">
        <div className="solver-section-heading"><WandSparkles size={20} /><div><h2>快速选择排课倾向</h2><p>预设只是条件组合，选择后仍可逐项修改</p></div></div>
        <div className="rule-preset-grid">{presets.map((preset) => <button key={preset.id} className={selectedPreset === preset.id ? 'active' : ''} onClick={() => applyPreset(preset)}><strong>{preset.label}</strong><span>{preset.detail}</span><i>{selectedPreset === preset.id ? <Check size={14} /> : null}</i></button>)}</div>
        {selectedPreset === 'custom' ? <p className="custom-preset-note"><Sparkles size={15} />当前为自定义条件组合；保存后会保留全部选择。</p> : null}
        <div className="solver-section-heading compact"><Sparkles size={19} /><div><h2>可选优化条件</h2><p>{softRules.filter((rule) => rule.enabled).length}/{softRules.length} 项已启用，可设置高、中、低优先级</p></div></div>
        <div className="classic-rule-grid">{softRules.map((rule) => <div key={rule.id} className={rule.enabled ? 'classic-rule-card enabled' : 'classic-rule-card'}><label className="switch"><input type="checkbox" checked={rule.enabled} onChange={(event) => { setSelectedPreset('custom'); update(rule.id, { enabled: event.target.checked }); }} /><span /></label><div><strong>{rule.label}</strong><p>{rule.description}</p></div><WeightControl value={rule.weight} disabled={!rule.enabled} onChange={(weight) => { setSelectedPreset('custom'); update(rule.id, { weight }); }} /></div>)}</div>
        <div className="classic-core-picker"><div><strong>上午优先科目</strong><span>科目名称来自年级课程，课表中保持原文</span></div><div>{data.subjects.map((subject) => <label key={subject}><input type="checkbox" checked={coreSubjects.includes(subject)} onChange={(event) => { setSelectedPreset('custom'); setCoreSubjects((current) => event.target.checked ? [...current, subject] : current.filter((item) => item !== subject)); }} />{subject}</label>)}</div></div>
      </section>

      <aside className="solver-start-rail">
        <section className="classic-readiness"><header><div><ShieldCheck size={22} /><span><strong>排课前预检</strong><small>{ready ? '数据容量与关联关系可行' : `${precheck.length} 项需要处理`}</small></span></div><b className={ready ? 'ready' : 'blocked'}>{ready ? '可以开始' : '暂不能排课'}</b></header><div className="readiness-grid compact"><div><CheckCircle2 size={18} /><span><strong>{data.classes.length} 个班级</strong><small>{data.gradeCurriculum.length} 条年级课程</small></span></div><div><CheckCircle2 size={18} /><span><strong>{data.teachers.length} 名教师</strong><small>{data.assignments.length} 条任课</small></span></div><div><LockKeyhole size={18} /><span><strong>{data.rules.filter((rule) => rule.hard).length} 条硬规则</strong><small>始终强制执行</small></span></div><div><Sparkles size={18} /><span><strong>{softRules.filter((rule) => rule.enabled).length} 项优化</strong><small>当前条件组合</small></span></div></div></section>
        {precheck.length ? <div className="precheck-issues">{precheck.map((issue) => <button key={`${issue.step}-${issue.label}`} onClick={() => onGoToStep(issue.step)}><AlertCircle size={16} /><span><strong>{issue.label}</strong><small>{issue.detail}</small></span><b>去处理</b></button>)}</div> : null}
        <div className="solve-choice-stack"><button disabled={!ready || saving} onClick={() => void saveAndSolve('quick')}><span><Play size={22} fill="currentColor" /></span><div><strong>保存条件并快速排课</strong><p>最多约 35 秒获得首个硬冲突为 0 的方案</p><small><Clock3 size={14} />推荐先使用</small></div></button><button disabled={!ready || saving} onClick={() => void saveAndSolve('optimize')}><span><Sparkles size={22} /></span><div><strong>保存条件并深度优化</strong><p>最多约 3 分钟，基于当前课表继续优化所选条件</p><small><Clock3 size={14} />适合正式出表前</small></div></button></div>
        {data.entries.length ? <section className="solve-result-strip vertical"><CheckCircle2 size={21} /><span><strong>已有合法草稿</strong><small>已排 {data.quality.scheduled}/{data.quality.total} 节 · 硬冲突 {data.quality.hardConflicts} · 满足度 {data.quality.softScore}%</small></span><button className="button primary full" onClick={onNext}>下一步：调整课表</button></section> : null}
      </aside>
    </div>
  </div>;
}

function WeightControl({ value, disabled, onChange }: { value: RuleWeight; disabled: boolean; onChange: (value: RuleWeight) => void }) {
  return <div className="weight-control compact" aria-label="优先级">{(['low', 'medium', 'high'] as RuleWeight[]).map((weight) => <button key={weight} disabled={disabled} className={value === weight ? 'active' : ''} onClick={() => onChange(weight)}>{weight === 'low' ? '低' : weight === 'medium' ? '中' : '高'}</button>)}</div>;
}
