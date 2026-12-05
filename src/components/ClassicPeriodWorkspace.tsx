import { useEffect, useState } from 'react';
import { ArrowRight, CalendarDays, CheckCircle2, Clock3, Save } from 'lucide-react';
import type { ToastState } from '../App';
import { api } from '../lib/api';
import { confirmScheduleInvalidation } from '../lib/planChange';
import type { BootstrapData, GradePeriodConfig } from '../types';
import { BellScheduleEditor } from './BellScheduleEditor';

interface Props { data: BootstrapData; onDataChange: (data: BootstrapData) => void; onNext: () => void; notify: (message: string, type?: ToastState['type']) => void }

export function ClassicPeriodWorkspace({ data, onDataChange, onNext, notify }: Props) {
  const [schoolName, setSchoolName] = useState(data.schoolName === '未设置学校' ? '' : data.schoolName);
  const [termTitle, setTermTitle] = useState(data.termTitle === '未设置学期' ? '' : data.termTitle);
  const [scheduleTitle, setScheduleTitle] = useState(data.scheduleTitle);
  const [bellSchedule, setBellSchedule] = useState(data.bellSchedule);
  const [gradePeriods, setGradePeriods] = useState(data.periodConfig.byGrade);
  const [saved, setSaved] = useState(data.schoolName !== '未设置学校' && data.termTitle !== '未设置学期');
  useEffect(() => setSaved(false), [schoolName, termTitle, scheduleTitle, bellSchedule, gradePeriods]);

  const updatePeriod = (grade: string, field: 'morning' | 'afternoon', value: number) => {
    setGradePeriods((current) => {
      const next = current.map((item) => item.grade === grade
        ? { ...item, [field]: value, total: field === 'morning' ? value + item.afternoon : item.morning + value }
        : item);
      const maxMorning = Math.max(0, ...next.map((item) => item.morning));
      const maxAfternoon = Math.max(0, ...next.map((item) => item.afternoon));
      setBellSchedule((schedule) => ({
        ...schedule,
        events: schedule.events.filter((item) => item.beforePeriod <= (item.session === 'morning' ? maxMorning : maxAfternoon)),
      }));
      return next;
    });
  };

  const save = async (next = false) => {
    const periodChanged = JSON.stringify(gradePeriods) !== JSON.stringify(data.periodConfig.byGrade);
    if (periodChanged && !confirmScheduleInvalidation(data, '修改各年级正课节次')) return;
    try {
      const updated = await api.updateSettings({ schoolName, termTitle, scheduleTitle, bellSchedule, gradePeriods });
      onDataChange(updated);
      setSaved(true);
      notify('课表抬头、逐年级课节数、每日作息和课前/课间安排已保存');
      if (next) onNext();
    } catch (error) { notify((error as Error).message, 'error'); }
  };

  return <div className="workspace-page classic-period-page">
    <div className="page-heading"><div><span className="classic-step-kicker">经典流程 · 第 2 步</span><h1>确定每周作息和正课节次</h1><p>每周默认周一至周五；分别确定上午、下午的正课节数</p></div><button className="button primary" onClick={() => void save()}><Save size={16} />保存本步</button></div>
    <div className="classic-period-layout">
      <section className="settings-section"><div className="settings-heading"><CalendarDays size={20} /><div><h2>学校与学期</h2><p>将显示在教师课表抬头和全部 Excel 导出中</p></div></div><div className="settings-form classic-term-form"><label><span>学校名称</span><input value={schoolName} onChange={(event) => setSchoolName(event.target.value)} placeholder="请输入学校名称" /></label><label><span>课表抬头名称</span><input value={scheduleTitle} onChange={(event) => setScheduleTitle(event.target.value)} placeholder="例如：明德实验学校课程表" /></label><label><span>学期</span><input value={termTitle} onChange={(event) => setTermTitle(event.target.value)} placeholder="例如：2026年秋季学期" /></label><label><span>每周上课日</span><input value="周一至周五（5 天）" disabled /></label></div></section>
      <section className="settings-section"><div className="settings-heading"><Clock3 size={20} /><div><h2>各年级每日正课</h2><p>根据已建立的年级逐行设置；修改后原课表草稿会失效</p></div></div>{gradePeriods.length ? <table className="settings-table period-editor-table"><thead><tr><th>年级</th><th>上午节数</th><th>下午节数</th><th>每日合计</th><th>每周最大容量</th></tr></thead><tbody>{gradePeriods.map((item) => <PeriodRow key={item.grade} item={item} onChange={updatePeriod} />)}</tbody></table> : <div className="period-empty">请先在第 1 步建立年级和班级。</div>}</section>
      <section className="settings-section"><div className="settings-heading"><Clock3 size={20} /><div><h2>每日作息与课间安排</h2><p>课节数决定可选范围；也可在导入模板的“学期设置”中填写</p></div></div><BellScheduleEditor value={bellSchedule} onChange={setBellSchedule} maxMorning={Math.max(0, ...gradePeriods.map((item) => item.morning))} maxAfternoon={Math.max(0, ...gradePeriods.map((item) => item.afternoon))} /></section>
      <section className="classic-period-summary"><CheckCircle2 size={21} /><div><strong>{saved ? '作息设置已保存' : '请保存当前作息'}</strong><span>{gradePeriods.length ? gradePeriods.map((item) => `${item.grade} ${item.morning}+${item.afternoon}`).join('，') : '尚未建立年级'}</span></div><button className="button primary" disabled={!gradePeriods.length} onClick={() => void save(true)}>保存并进入年级课程<ArrowRight size={16} /></button></section>
    </div>
  </div>;
}

function PeriodRow({ item, onChange }: { item: GradePeriodConfig; onChange: (grade: string, field: 'morning' | 'afternoon', value: number) => void }) {
  const values = Array.from({ length: 9 }, (_, index) => index);
  return <tr><td><strong>{item.grade}</strong></td><td><select value={item.morning} onChange={(event) => onChange(item.grade, 'morning', Number(event.target.value))}>{values.map((value) => <option key={value} value={value}>{value} 节</option>)}</select></td><td><select value={item.afternoon} onChange={(event) => onChange(item.grade, 'afternoon', Number(event.target.value))}>{values.map((value) => <option key={value} value={value}>{value} 节</option>)}</select></td><td><strong>{item.morning + item.afternoon} 节</strong></td><td>{(item.morning + item.afternoon) * 5} 节/班</td></tr>;
}
