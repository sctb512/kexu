import { useEffect, useState } from 'react';
import { AlertCircle, Check, FileSpreadsheet, LockKeyhole, Play, Save, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import type { RuleConfig, RuleWeight } from '../types';

interface Props {
  rules: RuleConfig[];
  coreSubjects: string[];
  subjects: string[];
  onSave: (rules: RuleConfig[], coreSubjects: string[]) => Promise<void> | void;
  onSaveAndSolve?: (rules: RuleConfig[], coreSubjects: string[]) => Promise<void> | void;
  onPrepareData?: () => void;
}

export function RulesWorkspace({ rules, coreSubjects, subjects, onSave, onSaveAndSolve, onPrepareData }: Props) {
  const [draft, setDraft] = useState(rules);
  const [draftCoreSubjects, setDraftCoreSubjects] = useState(coreSubjects);
  const [savingAction, setSavingAction] = useState<'save' | 'solve' | null>(null);
  useEffect(() => setDraft(rules), [rules]);
  useEffect(() => setDraftCoreSubjects(coreSubjects), [coreSubjects]);
  const update = (id: string, patch: Partial<RuleConfig>) => setDraft((current) => current.map((rule) => rule.id === id ? { ...rule, ...patch } : rule));
  const hardRules = draft.filter((rule) => rule.hard);
  const softRules = draft.filter((rule) => !rule.hard);
  const runAction = async (action: 'save' | 'solve') => {
    setSavingAction(action);
    try {
      if (action === 'solve' && onSaveAndSolve) await onSaveAndSolve(draft, draftCoreSubjects);
      else await onSave(draft, draftCoreSubjects);
    } finally { setSavingAction(null); }
  };

  return (
    <div className="workspace-page rules-page">
      <div className="page-heading"><div><h1>排课规则</h1><p>硬规则保证课表合法，软规则按优先级寻找更合理的安排</p></div><div className="heading-actions"><button className="button subtle" disabled={Boolean(savingAction)} onClick={() => void runAction('save')}><Save size={16} />{savingAction === 'save' ? '保存中…' : '仅保存'}</button>{onSaveAndSolve ? <button className="button primary" disabled={!subjects.length || Boolean(savingAction)} title={subjects.length ? '保存当前条件并立即生成合法课表' : '请先准备课程数据'} onClick={() => void runAction('solve')}><Play size={16} fill="currentColor" />{savingAction === 'solve' ? '正在开始…' : '保存并开始排课'}</button> : null}</div></div>
      {!subjects.length ? <section className="rules-data-notice"><FileSpreadsheet size={20} /><div><strong>请先准备课程数据</strong><span>上午优先科目会直接使用学校导入的科目名称；导入后再配置更准确。</span></div><button className="button subtle" onClick={onPrepareData}>去准备数据</button></section> : null}
      <div className="rule-summary-bar"><ShieldCheck size={21} /><div><strong>硬规则永不放宽</strong><span>自动排课和人工调课均使用同一套冲突校验</span></div><span>{hardRules.length} 项硬规则</span><span>{softRules.filter((rule) => rule.enabled).length} 项软规则已启用</span></div>
      <section className="rule-section">
        <div className="section-heading"><div><LockKeyhole size={19} /><span><h2>硬规则</h2><p>这些规则用于保证课表数据正确，不能关闭</p></span></div></div>
        <div className="rule-list">
          {hardRules.map((rule) => (
            <div className="rule-row" key={rule.id}><span className="rule-icon hard"><LockKeyhole size={18} /></span><div><strong>{rule.label}</strong><p>{rule.description}</p></div><span className="hard-tag"><Check size={13} />强制执行</span></div>
          ))}
        </div>
      </section>
      <section className="rule-section">
        <div className="section-heading"><div><SlidersHorizontal size={19} /><span><h2>软规则与优化目标</h2><p>高优先级规则会在合法方案中获得更大优化权重</p></span></div><span className="info-note"><AlertCircle size={14} />调整后需重新自动排课才会生效</span></div>
        <div className="rule-list">
          {softRules.map((rule) => (
            <div className={rule.enabled ? 'rule-row' : 'rule-row disabled'} key={rule.id}>
              <label className="switch"><input type="checkbox" checked={rule.enabled} onChange={(event) => update(rule.id, { enabled: event.target.checked })} /><span /></label>
              <div><strong>{rule.label}</strong><p>{rule.description}</p></div>
              <WeightControl value={rule.weight} disabled={!rule.enabled} onChange={(weight) => update(rule.id, { weight })} />
            </div>
          ))}
        </div>
      </section>
      <section className="core-subjects"><div><strong>上午优先科目</strong><p>科目名称来自当前学期导入数据，不会被系统改名</p></div><div className="subject-options">{subjects.map((subject) => <label key={subject}><input type="checkbox" checked={draftCoreSubjects.includes(subject)} onChange={(event) => setDraftCoreSubjects((current) => event.target.checked ? [...current, subject] : current.filter((item) => item !== subject))} />{subject}</label>)}</div></section>
    </div>
  );
}

function WeightControl({ value, disabled, onChange }: { value: RuleWeight; disabled: boolean; onChange: (value: RuleWeight) => void }) {
  return <div className="weight-control" aria-label="优先级">{(['low', 'medium', 'high'] as RuleWeight[]).map((weight) => <button key={weight} disabled={disabled} className={value === weight ? 'active' : ''} onClick={() => onChange(weight)}>{weight === 'low' ? '低' : weight === 'medium' ? '中' : '高'}</button>)}</div>;
}
