import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  FileCheck2,
  FileSpreadsheet,
  LayoutGrid,
  ListOrdered,
  PanelsTopLeft,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { WorkflowMode } from '../types';

interface Props {
  hasImportedData: boolean;
  onClose: () => void;
  onDownloadTemplate: () => void;
  onOpenImport: () => void;
  onOpenSchedule: () => void;
  workflowMode: WorkflowMode;
  onChooseMode: (mode: WorkflowMode) => void;
}

const steps = [
  { title: '欢迎使用课序', short: '开始' },
  { title: '按经典流程准备数据', short: '准备数据' },
  { title: '选择条件自动排课', short: '条件排课' },
  { title: '调整并导出课表', short: '调课导出' },
];

export function GettingStartedGuide({ hasImportedData, onClose, onDownloadTemplate, onOpenImport, onOpenSchedule, workflowMode, onChooseMode }: Props) {
  const [step, setStep] = useState(0);

  return (
    <div className="modal-backdrop guide-backdrop" role="presentation">
      <section className="modal guide-modal" role="dialog" aria-modal="true" aria-labelledby="guide-title">
        <aside className="guide-steps" aria-label="使用引导步骤">
          <div className="guide-brand"><span>课序</span><small>首次使用引导</small></div>
          {steps.map((item, index) => (
            <button key={item.title} className={index === step ? 'active' : index < step ? 'done' : ''} onClick={() => setStep(index)}>
              <i>{index < step ? <CheckCircle2 size={16} /> : index + 1}</i>
              <span><strong>{item.short}</strong><small>{item.title}</small></span>
            </button>
          ))}
          <p><ShieldCheck size={15} />学校数据仅保存在本机，不会上传到网络。</p>
        </aside>

        <div className="guide-content">
          <button className="icon-button guide-close" onClick={onClose} aria-label="关闭使用引导"><X size={20} /></button>
          {step === 0 ? (
            <div className="guide-scene">
              <span className="guide-hero-icon"><LayoutGrid size={34} /></span>
              <small>通用学校排课助手</small>
              <h1 id="guide-title">从学校自己的数据开始</h1>
              <p>软件安装后没有内置学校、教师或演示课表。先下载 Excel 模板并导入真实数据，再由系统检查冲突、自动排课和联动调课。</p>
              <div className="guide-mode-choice" role="group" aria-label="选择工作方式">
                <button className={workflowMode === 'classic' ? 'active' : ''} onClick={() => onChooseMode('classic')}>
                  <ListOrdered size={23} /><span><strong>经典流程 · 推荐</strong><small>按班级、作息、年级课程、教师任课、条件排课连续操作，是主要使用方式。</small></span>
                </button>
                <button className={workflowMode === 'modern' ? 'active' : ''} onClick={() => onChooseMode('modern')}>
                  <PanelsTopLeft size={23} /><span><strong>现代工作台</strong><small>按任务自由切换排课、数据、规则和导出；适合熟悉课序的新用户。</small></span>
                </button>
              </div>
              <p className="guide-mode-note">两种方式共享同一套数据和课表，可随时切换，不需要重复导入。</p>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="guide-scene guide-action-scene">
              <span className="guide-hero-icon"><FileSpreadsheet size={34} /></span>
              <small>第 1 步</small>
              <h1 id="guide-title">按五个关键步骤准备排课</h1>
              <p>经典流程可逐步建立班级、作息、课程和教师任课；也可以下载只有“学期设置”和“课程与任课”的 Excel 模板一次导入，班级会自动识别。</p>
              <div className="guide-checklist">
                <span><CheckCircle2 size={16} />每个年级单独设置上午、下午节数</span>
                <span><CheckCircle2 size={16} />年级与科目名称按学校原文使用</span>
                <span><CheckCircle2 size={16} />教师每日正课最多 3 节</span>
              </div>
              <button className="button outline-primary" onClick={onDownloadTemplate}><Download size={17} />下载排课数据模板</button>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="guide-scene guide-action-scene">
              <span className="guide-hero-icon"><FileCheck2 size={34} /></span>
              <small>第 2 步</small>
              <h1 id="guide-title">先选条件，再自动排课</h1>
              <p>可直接选择“均衡推荐、教师友好、主科优先”，也可以逐项启用条件并设置高、中、低优先级。</p>
              <div className="guide-validation-example">
                <span className="passed">硬规则</span><strong>冲突、课时、禁排和作息边界不可突破</strong>
                <span className="warning">软条件</span><strong>主科上午、末节均匀、避免连排和空档</strong>
                <span className="error">预检</span><strong>超载或缺少任课时不启动求解</strong>
              </div>
              <button className="button primary" onClick={onOpenSchedule}><FileSpreadsheet size={17} />进入条件排课</button>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="guide-scene guide-action-scene">
              <span className="guide-hero-icon"><LayoutGrid size={34} /></span>
              <small>第 3–4 步</small>
              <h1 id="guide-title">排课 → 联动调课 → 一键导出</h1>
              <p>生成合法草稿后，只高亮可调整目标；确认一次调课，相关班级、教师和场地课表会同步变化。</p>
              <ol className="guide-flow">
                <li><b>1</b><span><strong>设置规则</strong><small>硬规则不可突破，软规则可调权重</small></span></li>
                <li><b>2</b><span><strong>快速排课</strong><small>先得到硬冲突为 0 的草稿</small></span></li>
                <li><b>3</b><span><strong>联动调课</strong><small>预览影响后一次性提交，可撤销</small></span></li>
                <li><b>4</b><span><strong>一键导出</strong><small>默认合并到一个 Excel，也可使用分类目录</small></span></li>
              </ol>
              <button className="button primary" disabled={!hasImportedData} onClick={onOpenSchedule}><ArrowRight size={17} />{hasImportedData ? '进入排课中心' : '导入数据后即可开始'}</button>
            </div>
          ) : null}

          <footer className="guide-footer">
            <button className="button subtle" onClick={onClose}>稍后查看空工作台</button>
            <div>
              <button className="button subtle" disabled={step === 0} onClick={() => setStep((current) => current - 1)}><ArrowLeft size={16} />上一步</button>
              {step < steps.length - 1 ? <button className="button primary" onClick={() => setStep((current) => current + 1)}>下一步<ArrowRight size={16} /></button> : null}
            </div>
          </footer>
        </div>
      </section>
    </div>
  );
}
