import { useState } from 'react';
import { CheckCircle2, Download, FileCheck2, ShieldCheck } from 'lucide-react';
import type { ToastState } from '../App';
import type { BootstrapData } from '../types';
import { planningReadiness } from '../lib/readiness';
import { ExportDialog } from './ExportDialog';

export function ClassicPublishWorkspace({ data, notify }: { data: BootstrapData; notify: (message: string, type?: ToastState['type']) => void }) {
  const [showExport, setShowExport] = useState(false);
  const readiness = planningReadiness(data);
  const complete = readiness.curriculumReady && readiness.missing.length === 0 && data.quality.scheduled === data.quality.total;
  const checks = [
    ['硬规则冲突', data.quality.hardConflicts === 0, data.quality.hardConflicts === 0 ? '0 个冲突' : `${data.quality.hardConflicts} 个待处理`],
    ['课程覆盖与课时', complete, readiness.missing.length ? `仍缺 ${readiness.missing.length} 门任课` : `${data.quality.scheduled}/${data.quality.total} 节`],
    ['教师可排容量', readiness.overloaded.length === 0, readiness.overloaded.length ? `${readiness.overloaded.length} 名教师超载` : '已扣除禁排时段，每日不超过 3 节'],
    ['导出模板', true, data.templates.length ? `已配置 ${data.templates.length} 个模板` : '使用软件默认格式'],
  ] as const;
  const publishable = data.entries.length > 0 && checks.every(([, passed]) => passed);
  return (
    <div className="workspace-page classic-publish-page">
      <div className="page-heading"><div><h1>检查与导出</h1><p>完成最终检查后，导出全校、班级、教师、教室和场地课表</p></div></div>
      <section className="publish-summary"><span className={publishable ? 'passed' : 'pending'}>{publishable ? <CheckCircle2 size={30} /> : <ShieldCheck size={30} />}</span><div><h2>{publishable ? '课表可以导出' : '课表尚未达到导出条件'}</h2><p>{publishable ? '全部硬规则通过，可以按软件默认格式或学校模板导出。' : '请先完成自动排课并处理硬冲突。'}</p></div></section>
      <section className="publish-checks">{checks.map(([label, passed, detail]) => <div key={label}><span className={passed ? 'passed' : 'failed'}>{passed ? <CheckCircle2 size={18} /> : <FileCheck2 size={18} />}</span><strong>{label}</strong><small>{detail}</small></div>)}</section>
      <section className="publish-export-panel"><div><Download size={24} /><span><strong>导出全部课表</strong><small>默认合并到一个“全部课表.xlsx”，也可切换为五类子目录。</small></span></div><button className="button primary" disabled={!publishable} onClick={() => setShowExport(true)}><Download size={16} />选择格式并导出</button></section>
      {showExport ? <ExportDialog templates={data.templates} initialType="all" currentContext={{ view: 'all', entityId: 'all' }} onClose={() => setShowExport(false)} notify={notify} /> : null}
    </div>
  );
}
