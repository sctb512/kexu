import { ArrowRight, Check, Download, FileSpreadsheet, Settings, ShieldCheck, TableProperties, Users } from 'lucide-react';
import { planningReadiness } from '../lib/readiness';
import type { BootstrapData, Screen } from '../types';

interface Props {
  data: BootstrapData;
  onOpenImport: () => void;
  onDownloadTemplate: () => void;
  onNavigate: (screen: Screen) => void;
}

export function PreparationDashboard({ data, onOpenImport, onDownloadTemplate, onNavigate }: Props) {
  const readiness = planningReadiness(data);
  const checks = [
    { label: '年级与班级', detail: readiness.classesReady ? `${data.classes.length} 个班级已识别` : '可从课程与任课表自动识别，也可手动添加', ready: readiness.classesReady, icon: Users, action: () => onNavigate('data') },
    { label: '学期与逐年级作息', detail: readiness.termReady && readiness.periodsReady ? `${data.periodConfig.byGrade.length} 个年级已设置课节` : '填写学校、学期、课表抬头和各年级上午/下午课节', ready: readiness.termReady && readiness.periodsReady, icon: Settings, action: () => onNavigate('settings') },
    { label: '课程与每周课时', detail: readiness.curriculumReady ? `${data.gradeCurriculum.length} 条年级课程容量可行` : '每个年级的科目和每班周课时必须完整', ready: readiness.curriculumReady, icon: TableProperties, action: () => onNavigate('data') },
    { label: '教师任课预检', detail: readiness.teachingReady ? `${data.teachers.length} 名教师，任课关系完整` : readiness.missing.length ? `还有 ${readiness.missing.length} 门班级课程未指定教师` : '需要补齐教师任课并处理超载', ready: readiness.teachingReady, icon: ShieldCheck, action: () => onNavigate('data') },
  ];
  return <div className="workspace-page preparation-page">
    <div className="page-heading"><div><h1>排课准备</h1><p>系统会逐项检查真实排课所需数据，全部通过后才能生成合法课表</p></div><span className={`preparation-state ${readiness.lifecycle.tone}`}>{readiness.lifecycle.label}</span></div>
    <section className="preparation-hero"><div><small>当前最先需要处理</small><h2>{readiness.blockers[0]?.label ?? '准备数据已通过'}</h2><p>{readiness.blockers[0]?.detail ?? '可以点击右上角“快速排课”生成首个合法草稿。'}</p></div><div className="preparation-progress"><strong>{readiness.completedPreparationSteps}<small>/4</small></strong><span>准备项已完成</span></div></section>
    <section className="preparation-checks">{checks.map(({ label, detail, ready, icon: Icon, action }, index) => <button key={label} className={ready ? 'ready' : index === checks.findIndex((item) => !item.ready) ? 'current' : ''} onClick={action}><i>{ready ? <Check size={17} /> : index + 1}</i><Icon size={20} /><span><strong>{label}</strong><small>{detail}</small></span><b>{ready ? '已完成' : '去完善'}<ArrowRight size={14} /></b></button>)}</section>
    <section className="preparation-import"><span className="excel-icon"><FileSpreadsheet size={30} /></span><div><strong>推荐：用两表 Excel 模板一次准备数据</strong><p>只包含“学期设置”和“课程与任课”，班级与教师自动识别；教室和场地不要求填写。</p></div><button className="button subtle" onClick={onDownloadTemplate}><Download size={16} />下载模板</button><button className="button primary" onClick={onOpenImport}>导入并校验</button></section>
  </div>;
}
