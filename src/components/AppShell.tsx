import type { ReactNode } from 'react';
import {
  BookOpenCheck,
  CircleHelp,
  ClipboardCheck,
  Database,
  FileSpreadsheet,
  History,
  ListChecks,
  LayoutGrid,
  Play,
  RotateCcw,
  Settings,
  Sparkles,
  SlidersHorizontal,
  TableProperties,
  Clock3,
  GraduationCap,
  WifiOff,
} from 'lucide-react';
import type { BootstrapData, Screen, WorkflowMode } from '../types';
import { planningReadiness } from '../lib/readiness';

interface Props {
  children: ReactNode;
  data: BootstrapData;
  screen: Screen;
  onScreenChange: (screen: Screen) => void;
  onSolve: () => void;
  onOptimize: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canSolve: boolean;
  canOptimize: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onOpenGuide: () => void;
  workflowMode: WorkflowMode;
  onWorkflowModeChange: (mode: WorkflowMode) => void;
  classicStep: number;
  onClassicStepChange: (step: number) => void;
}

const navItems: Array<{ screen: Screen; label: string; icon: typeof LayoutGrid }> = [
  { screen: 'schedule', label: '排课中心', icon: LayoutGrid },
  { screen: 'data', label: '基础数据', icon: Database },
  { screen: 'rules', label: '规则设置', icon: SlidersHorizontal },
  { screen: 'import', label: '导入导出', icon: FileSpreadsheet },
  { screen: 'history', label: '操作记录', icon: History },
  { screen: 'settings', label: '系统设置', icon: Settings },
];

const screenTitles: Record<Screen, string> = {
  schedule: '排课中心',
  data: '基础数据',
  rules: '规则设置',
  import: '数据导入与导出',
  templates: '导出模板设计器',
  history: '操作记录',
  settings: '系统设置',
};

const classicSteps = [
  { label: '年级班级', detail: '建立行政班和年级', icon: Database },
  { label: '学期与作息', detail: '设置学期、课表抬头与节次', icon: Clock3 },
  { label: '年级课程', detail: '科目与每班周课时', icon: TableProperties },
  { label: '教师任课', detail: '教师、班级与科目关联', icon: GraduationCap },
  { label: '条件排课', detail: '选择条件并自动排课', icon: Play },
  { label: '调整课表', detail: '拖动、交换与快捷键', icon: LayoutGrid },
  { label: '检查与导出', detail: '检查并导出全部课表', icon: ListChecks },
];

export function AppShell({ children, data, screen, onScreenChange, onSolve, onOptimize, onUndo, onRedo, canSolve, canOptimize, canUndo, canRedo, onOpenGuide, workflowMode, onWorkflowModeChange, classicStep, onClassicStepChange }: Props) {
  const hasTerm = data.termTitle !== '未设置学期';
  const termLabel = hasTerm ? data.termTitle : '尚未设置';
  const readiness = planningReadiness(data);
  const classicCompleted = [
    readiness.classesReady,
    readiness.termReady && readiness.periodsReady,
    readiness.curriculumReady,
    readiness.teachingReady,
    readiness.scheduleReady,
    readiness.scheduleReady,
    readiness.exportReady && data.operations.some((item) => item.action.includes('导出')),
  ];
  return (
    <div className={`app-shell ${workflowMode === 'classic' ? 'classic-mode' : 'modern-mode'}`}>
      <header className="topbar">
        <div className="brand-area">
          <div className="brand-symbol"><BookOpenCheck size={24} strokeWidth={2.2} /></div>
          <span className="brand-mark">课序</span>
        </div>
        <div className="topbar-title">
          <strong>{hasTerm ? data.termTitle : '新学期排课'}</strong>
          <span className="school-name">{data.schoolName === '未设置学校' ? '尚未设置学校' : data.schoolName}</span>
          <span className={`save-status ${readiness.lifecycle.tone}`} title={readiness.lifecycle.detail}><i />{readiness.lifecycle.label}</span>
        </div>
        <div className="topbar-actions">
          <div className="workflow-mode-switch" role="group" aria-label="工作方式">
            <button className={workflowMode === 'classic' ? 'active' : ''} aria-pressed={workflowMode === 'classic'} onClick={() => onWorkflowModeChange('classic')}>经典流程</button>
            <button className={workflowMode === 'modern' ? 'active' : ''} aria-pressed={workflowMode === 'modern'} onClick={() => onWorkflowModeChange('modern')}>现代工作台</button>
          </div>
          {(workflowMode === 'modern' && screen === 'schedule') || (workflowMode === 'classic' && classicStep === 6) ? (
            <>
              {canOptimize ? <>
                <button className="button subtle" disabled={!canUndo} onClick={onUndo} title={canUndo ? '撤销最近一次联动调课' : '没有可撤销的调课'}><RotateCcw size={16} />撤销上一步</button>
                <button className="button subtle" disabled={!canRedo} onClick={onRedo} title={canRedo ? '恢复最近一次已撤销的调课' : '没有可恢复的调课'}><RotateCcw className="redo-icon" size={16} />恢复</button>
                <button className="button subtle" onClick={onOptimize} title="复用当前合法草稿继续优化，最长约 3 分钟"><Sparkles size={16} />深度优化</button>
              </> : null}
              <button className={`button primary${canSolve ? '' : ' needs-data'}`} onClick={onSolve} title={canSolve ? '生成硬冲突为 0 的课表草稿' : `查看开始排课前还缺少的 ${readiness.blockers.length} 项数据`}><Play size={16} fill="currentColor" />{canSolve ? '快速排课' : '查看缺失项'}</button>
            </>
          ) : null}
          <span className="offline-badge"><WifiOff size={14} />单机离线</span>
          <button className="icon-button" aria-label="打开使用引导" title="使用引导" onClick={onOpenGuide}><CircleHelp size={20} /></button>
        </div>
      </header>

      <aside className="sidebar">
        {workflowMode === 'modern' ? (
          <nav aria-label="主导航">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = screen === item.screen || (screen === 'templates' && item.screen === 'import');
              return (
                <button key={item.screen} className={isActive ? 'nav-item active' : 'nav-item'} onClick={() => onScreenChange(item.screen)}>
                  <Icon size={19} strokeWidth={1.9} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        ) : (
          <nav className="classic-step-nav" aria-label="经典排课步骤">
            {classicSteps.map((item, index) => {
              const Icon = item.icon;
              const step = index + 1;
              return (
                <button key={item.label} className={classicStep === step ? 'classic-step active' : classicCompleted[index] ? 'classic-step done' : 'classic-step'} onClick={() => onClassicStepChange(step)}>
                  <i>{classicCompleted[index] && classicStep !== step ? <ClipboardCheck size={15} /> : step}</i><span><strong>{item.label}</strong><small>{item.detail}</small></span><Icon size={17} />
                </button>
              );
            })}
          </nav>
        )}
        <div className="sidebar-term">
          <ClipboardCheck size={18} />
          <div><span>当前学期</span><strong>{termLabel}</strong></div>
        </div>
        {workflowMode === 'modern' && screen !== 'schedule' ? <div className="sidebar-readiness"><span><strong>排课准备度</strong><b>{readiness.completedPreparationSteps}/4</b></span><i><em style={{ width: `${readiness.completedPreparationSteps * 25}%` }} /></i><small>{readiness.lifecycle.detail}</small></div> : null}
        {workflowMode === 'classic' ? <p className="classic-shared-note">经典流程与现代工作台共享同一套学校数据和课表草稿</p> : null}
      </aside>

      <main className="main-area" aria-label={workflowMode === 'classic' ? classicSteps[classicStep - 1]?.label : screenTitles[screen]}>{children}</main>
    </div>
  );
}
