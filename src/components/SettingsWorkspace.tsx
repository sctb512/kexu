import { useEffect, useState } from 'react';
import { ArchiveRestore, DatabaseBackup, HardDrive, Info, Laptop, Save, ShieldCheck, X } from 'lucide-react';
import type { ToastState } from '../App';
import { api } from '../lib/api';
import type { BootstrapData, RecoveryPoint } from '../types';
import { BellScheduleEditor } from './BellScheduleEditor';

interface Props { data: BootstrapData; onDataChange: (data: BootstrapData) => void; notify: (message: string, type?: ToastState['type']) => void }

export function SettingsWorkspace({ data, onDataChange, notify }: Props) {
  const [schoolName, setSchoolName] = useState(data.schoolName);
  const [termTitle, setTermTitle] = useState(data.termTitle);
  const [scheduleTitle, setScheduleTitle] = useState(data.scheduleTitle);
  const [bellSchedule, setBellSchedule] = useState(data.bellSchedule);
  const [gradePeriods, setGradePeriods] = useState(data.periodConfig.byGrade);
  const [pendingRecovery, setPendingRecovery] = useState<RecoveryPoint | null>(null);
  useEffect(() => { setSchoolName(data.schoolName); setTermTitle(data.termTitle); setScheduleTitle(data.scheduleTitle); setBellSchedule(data.bellSchedule); setGradePeriods(data.periodConfig.byGrade); }, [data]);
  const updatePeriod = (grade: string, field: 'morning' | 'afternoon', value: number) => setGradePeriods((current) => {
    const next = current.map((item) => item.grade === grade ? { ...item, [field]: value, total: field === 'morning' ? value + item.afternoon : item.morning + value } : item);
    const maxMorning = Math.max(0, ...next.map((item) => item.morning));
    const maxAfternoon = Math.max(0, ...next.map((item) => item.afternoon));
    setBellSchedule((schedule) => ({
      ...schedule,
      events: schedule.events.filter((item) => item.beforePeriod <= (item.session === 'morning' ? maxMorning : maxAfternoon)),
    }));
    return next;
  });
  const save = async () => {
    try {
      onDataChange(await api.updateSettings({ schoolName, termTitle, scheduleTitle, bellSchedule, gradePeriods }));
      notify('学校信息和作息设置已保存');
    } catch (error) { notify((error as Error).message, 'error'); }
  };
  const backup = async () => {
    try { const result = await api.backup(); if (!result.cancelled) notify(`完整备份已保存：${result.path}`); }
    catch (error) { notify((error as Error).message, 'error'); }
  };
  const restore = async () => {
    try { const result = await api.restore(); if (!result.cancelled && result.data) { onDataChange(result.data); notify('备份已恢复'); } }
    catch (error) { notify((error as Error).message, 'error'); }
  };
  const restoreRecoveryPoint = async () => {
    if (!pendingRecovery) return;
    try {
      onDataChange(await api.restoreRecoveryPoint(pendingRecovery.id));
      notify(`已恢复到：${pendingRecovery.reason}`);
      setPendingRecovery(null);
    } catch (error) { notify((error as Error).message, 'error'); }
  };
  return (
    <>
    <div className="workspace-page settings-page">
      <div className="page-heading"><div><h1>系统设置</h1><p>管理学校信息、作息模板和本地数据</p></div><button className="button primary" onClick={save}><Save size={16} />保存设置</button></div>
      <div className="settings-layout">
        <section className="settings-section"><div className="settings-heading"><Laptop size={20} /><div><h2>学校与学期</h2><p>这些信息会显示在课表和 Excel 导出文件中</p></div></div><div className="settings-form"><label><span>学校名称</span><input value={schoolName} onChange={(event) => setSchoolName(event.target.value)} /></label><label><span>课表抬头名称</span><input value={scheduleTitle} onChange={(event) => setScheduleTitle(event.target.value)} /></label><label><span>当前学期</span><input value={termTitle} onChange={(event) => setTermTitle(event.target.value)} /></label><label><span>每周上课日</span><input defaultValue="周一至周五" disabled /></label></div></section>
        <section className="settings-section"><div className="settings-heading"><HardDrive size={20} /><div><h2>作息设置</h2><p>每个已建立的年级单独配置上午和下午正课节数</p></div></div>{gradePeriods.length ? <table className="settings-table"><thead><tr><th>年级</th><th>上午节数</th><th>下午节数</th><th>每日总节数</th></tr></thead><tbody>{gradePeriods.map((item) => <tr key={item.grade}><td><strong>{item.grade}</strong></td><td><select value={item.morning} onChange={(event) => updatePeriod(item.grade, 'morning', Number(event.target.value))}>{Array.from({ length: 9 }, (_, value) => <option key={value}>{value}</option>)}</select></td><td><select value={item.afternoon} onChange={(event) => updatePeriod(item.grade, 'afternoon', Number(event.target.value))}>{Array.from({ length: 9 }, (_, value) => <option key={value}>{value}</option>)}</select></td><td>{item.morning + item.afternoon}</td></tr>)}</tbody></table> : <div className="period-empty">建立年级和班级后，将在这里逐年级显示作息。</div>}</section>
        <section className="settings-section"><div className="settings-heading"><HardDrive size={20} /><div><h2>每日作息与课间安排</h2><p>各年级课节数在前，所有安排只能选择实际存在的课节</p></div></div><BellScheduleEditor value={bellSchedule} onChange={setBellSchedule} maxMorning={Math.max(0, ...gradePeriods.map((item) => item.morning))} maxAfternoon={Math.max(0, ...gradePeriods.map((item) => item.afternoon))} /></section>
        <section className="settings-section"><div className="settings-heading"><DatabaseBackup size={20} /><div><h2>备份与恢复</h2><p>系统在重新导入、修改课时和重新排课前自动创建保护点，也可手动导出完整备份</p></div></div><div className="backup-actions"><button className="button outline-primary" onClick={backup}><DatabaseBackup size={17} />导出完整备份</button><button className="button subtle" onClick={restore}><ArchiveRestore size={17} />从备份恢复</button><span><Info size={15} />最多保留最近 8 个自动保护点。</span></div>{data.recoveryPoints.length ? <div className="recovery-list"><header><ShieldCheck size={17} /><strong>自动保护点</strong><span>恢复会同时还原班级、任课、规则和课表</span></header>{data.recoveryPoints.map((point) => <button key={point.id} onClick={() => setPendingRecovery(point)}><span><strong>{point.reason}</strong><small>{point.createdAt} · {point.summary.termTitle}</small></span><b>{point.summary.classes} 班 · {point.summary.teachers} 教师 · {point.summary.lessons} 节</b><ArchiveRestore size={16} /></button>)}</div> : <div className="recovery-empty"><ShieldCheck size={16} />首次重新导入或重新排课前将自动建立保护点</div>}</section>
      </div>
    </div>
    {pendingRecovery ? <div className="modal-backdrop" role="presentation"><section className="modal recovery-confirm" role="dialog" aria-modal="true" aria-labelledby="recovery-title"><header className="modal-header"><div><h2 id="recovery-title">确认恢复自动保护点</h2><p>当前数据也会先自动保存为新的保护点，因此本次操作仍可找回。</p></div><button className="icon-button" aria-label="关闭" onClick={() => setPendingRecovery(null)}><X size={18} /></button></header><div className="recovery-confirm-body"><ShieldCheck size={26} /><div><strong>{pendingRecovery.reason}</strong><span>{pendingRecovery.createdAt}</span><p>{pendingRecovery.summary.schoolName} · {pendingRecovery.summary.termTitle}</p><dl><div><dt>班级</dt><dd>{pendingRecovery.summary.classes}</dd></div><div><dt>教师</dt><dd>{pendingRecovery.summary.teachers}</dd></div><div><dt>任课</dt><dd>{pendingRecovery.summary.assignments}</dd></div><div><dt>课表节数</dt><dd>{pendingRecovery.summary.lessons}</dd></div></dl></div></div><footer className="modal-footer"><button className="button subtle" onClick={() => setPendingRecovery(null)}>取消</button><button className="button primary" onClick={() => void restoreRecoveryPoint()}><ArchiveRestore size={16} />确认恢复</button></footer></section></div> : null}
    </>
  );
}
