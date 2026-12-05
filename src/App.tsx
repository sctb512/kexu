import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, LoaderCircle, X } from 'lucide-react';
import { api } from './lib/api';
import type { BootstrapData, ExportTemplate, RuleConfig, Screen, SolveResult, WorkflowMode } from './types';
import { AppShell } from './components/AppShell';
import { ScheduleWorkspace } from './components/ScheduleWorkspace';
import { DataWorkspace } from './components/DataWorkspace';
import { RulesWorkspace } from './components/RulesWorkspace';
import { ImportWorkspace } from './components/ImportWorkspace';
import { TemplateDesigner } from './components/TemplateDesigner';
import { HistoryWorkspace } from './components/HistoryWorkspace';
import { SettingsWorkspace } from './components/SettingsWorkspace';
import { GettingStartedGuide } from './components/GettingStartedGuide';
import { TeachingPlanWorkspace } from './components/TeachingPlanWorkspace';
import { ClassicAutoScheduleWorkspace } from './components/ClassicAutoScheduleWorkspace';
import { ClassicPublishWorkspace } from './components/ClassicPublishWorkspace';
import { ClassicClassesWorkspace } from './components/ClassicClassesWorkspace';
import { ClassicPeriodWorkspace } from './components/ClassicPeriodWorkspace';
import { CurriculumWorkspace } from './components/CurriculumWorkspace';
import { PreparationDashboard } from './components/PreparationDashboard';
import { classicStepForModernContext, modernScreenForClassicContext, planningReadiness, suggestedClassicStep } from './lib/readiness';

export interface ToastState {
  message: string;
  type: 'success' | 'error';
}

export function App() {
  const [data, setData] = useState<BootstrapData | null>(null);
  const [screen, setScreen] = useState<Screen>('schedule');
  const [busy, setBusy] = useState<{ message: string; mode: 'quick' | 'optimize'; startedAt: number } | null>(null);
  const [solveElapsed, setSolveElapsed] = useState(0);
  const [solveCandidate, setSolveCandidate] = useState<SolveResult | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [classicStep, setClassicStep] = useState(1);
  const [classicImportOpen, setClassicImportOpen] = useState(false);
  const [modernImportSection, setModernImportSection] = useState<'import' | 'export'>('import');

  const notify = useCallback((message: string, type: ToastState['type'] = 'success') => {
    setToast({ message, type });
    window.setTimeout(() => setToast(null), 3600);
  }, []);

  useEffect(() => {
    api.getBootstrap().then((result) => {
      setData(result);
      setSolveCandidate(result.pendingCandidate ?? null);
      setClassicStep(suggestedClassicStep(result));
      setShowGuide(result.classes.length === 0 && result.teachers.length === 0);
    }).catch((error: Error) => notify(error.message, 'error'));
  }, [notify]);

  useEffect(() => {
    if (!busy) { setSolveElapsed(0); return undefined; }
    const tick = () => setSolveElapsed(Math.floor((Date.now() - busy.startedAt) / 1000));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  const downloadTemplate = useCallback(async () => {
    try {
      const result = await api.downloadImportTemplate();
      if (!result.cancelled) notify(`模板已保存：${result.path}`);
    } catch (error) {
      notify((error as Error).message, 'error');
    }
  }, [notify]);

  const solve = useCallback(async (mode: 'quick' | 'optimize' = 'quick') => {
    if (!data) return;
    const readiness = planningReadiness(data);
    if (!readiness.dataReady) {
      if (data.workflowMode === 'classic') setClassicStep(readiness.blockers[0]?.classicStep ?? suggestedClassicStep(data));
      else setScreen('schedule');
      notify(readiness.blockers[0] ? `${readiness.blockers[0].label}：${readiness.blockers[0].detail}` : '请先完善排课数据', 'error');
      return;
    }
    setBusy({ mode, startedAt: Date.now(), message: mode === 'optimize' ? '正在基于当前课表深度优化，最多约 3 分钟…' : '正在寻找首个高质量合法课表，最多约 35 秒…' });
    try {
      const result = await api.solve(mode);
      if (result.status === 'infeasible') {
        notify(result.messages.join('；'), 'error');
      } else if (result.status === 'cancelled' || result.status === 'timeout') {
        notify(result.messages.join('；'), 'error');
      } else if (result.candidate) {
        setSolveCandidate(result);
        notify('深度优化候选已生成，请比较后决定是否采用');
      } else {
        setData(await api.getBootstrap());
        notify(`${mode === 'optimize' ? '深度优化' : '快速排课'}完成：硬冲突 0，软规则满足度 ${result.quality.softScore}%`);
      }
    } catch (error) {
      const message = (error as Error).message;
      notify(message, message.includes('已取消') ? 'success' : 'error');
    } finally {
      setBusy(null);
    }
  }, [data, notify]);

  const cancelSolve = useCallback(async () => {
    try {
      await api.cancelSolve();
      setBusy(null);
      notify('排课已取消，原有课表未被修改');
    } catch (error) { notify((error as Error).message, 'error'); }
  }, [notify]);

  const acceptSolveCandidate = useCallback(async () => {
    try {
      setData(await api.acceptSolveCandidate());
      setSolveCandidate(null);
      notify('已采用深度优化候选，原课表已保存为自动保护点');
    } catch (error) { notify((error as Error).message, 'error'); }
  }, [notify]);

  const discardSolveCandidate = useCallback(async () => {
    try { await api.discardSolveCandidate(); }
    finally { setSolveCandidate(null); }
  }, []);

  const updateRules = useCallback(async (rules: RuleConfig[], coreSubjects: string[]) => {
    try {
      const saved = await api.updateRules(rules, coreSubjects);
      setData((current) => current ? { ...current, rules: saved, coreSubjects } : current);
      notify('排课规则已保存');
    } catch (error) {
      notify((error as Error).message, 'error');
    }
  }, [notify]);

  const saveRulesAndSolve = useCallback(async (rules: RuleConfig[], coreSubjects: string[]) => {
    try {
      const saved = await api.updateRules(rules, coreSubjects);
      setData((current) => current ? { ...current, rules: saved, coreSubjects } : current);
      setScreen('schedule');
      await solve('quick');
    } catch (error) {
      notify((error as Error).message, 'error');
    }
  }, [notify, solve]);

  const updateTemplates = useCallback((templates: ExportTemplate[]) => {
    setData((current) => current ? { ...current, templates } : current);
  }, []);

  const updateWorkflowMode = useCallback(async (mode: WorkflowMode) => {
    if (!data || mode === data.workflowMode) return;
    try {
      const updated = await api.updateWorkflowMode(mode);
      setData(updated);
      if (mode === 'classic') {
        setClassicStep(screen === 'import' && modernImportSection === 'export' ? 7 : classicStepForModernContext(screen, updated));
      } else {
        const nextScreen = modernScreenForClassicContext(classicStep, classicImportOpen);
        setScreen(nextScreen);
        if (classicStep === 7) setModernImportSection('export');
      }
      setClassicImportOpen(false);
    } catch (error) {
      notify((error as Error).message, 'error');
    }
  }, [classicImportOpen, classicStep, data, modernImportSection, notify, screen]);

  if (!data) {
    return (
      <div className="app-loading">
        <div className="brand-mark small">课序</div>
        <LoaderCircle className="spin" size={22} />
        <span>正在打开本地课表…</span>
      </div>
    );
  }

  const readiness = planningReadiness(data);
  const hasImportedData = readiness.dataReady;
  const hasSchedule = data.entries.length > 0;
  const canUndo = data.operations.some((operation) => operation.undoable);
  const canRedo = hasSchedule && !canUndo && data.operations.some((operation) => operation.action === '撤销操作');

  return (
    <>
      <div className="app-host" inert={showGuide ? true : undefined} aria-hidden={showGuide}>
        <AppShell
        screen={screen}
        onScreenChange={(next) => { if (next === 'import') setModernImportSection('import'); setScreen(next); }}
        data={data}
        onSolve={() => solve('quick')}
        onOptimize={() => solve('optimize')}
        canSolve={hasImportedData}
        canOptimize={hasSchedule}
        canUndo={canUndo}
        canRedo={canRedo}
        onOpenGuide={() => setShowGuide(true)}
        onUndo={async () => {
          try {
            setData(await api.undo());
            notify('已撤销上一次调课');
          } catch (error) {
            notify((error as Error).message, 'error');
          }
        }}
        onRedo={async () => {
          try {
            setData(await api.redo());
            notify('已恢复上一次调课');
          } catch (error) {
            notify((error as Error).message, 'error');
          }
        }}
        workflowMode={data.workflowMode}
        onWorkflowModeChange={updateWorkflowMode}
        classicStep={classicStep}
        onClassicStepChange={(step) => { setClassicImportOpen(false); setClassicStep(step); }}
      >
        {data.workflowMode === 'classic' ? (
          <>
            {classicImportOpen ? <ImportWorkspace data={data} onDataChange={setData} importOnly onImportCommitted={() => { setClassicImportOpen(false); setClassicStep(5); }} onOpenTemplates={() => { setClassicImportOpen(false); void updateWorkflowMode('modern'); setScreen('templates'); }} notify={notify} /> : (
              <>
                {classicStep === 1 ? <ClassicClassesWorkspace data={data} onDataChange={setData} onImport={() => setClassicImportOpen(true)} onNext={() => setClassicStep(2)} notify={notify} /> : null}
                {classicStep === 2 ? <ClassicPeriodWorkspace data={data} onDataChange={setData} onNext={() => setClassicStep(3)} notify={notify} /> : null}
                {classicStep === 3 ? <CurriculumWorkspace data={data} onDataChange={setData} onNext={() => setClassicStep(4)} notify={notify} /> : null}
                {classicStep === 4 ? <TeachingPlanWorkspace data={data} onDataChange={setData} onNext={() => setClassicStep(5)} notify={notify} /> : null}
                {classicStep === 5 ? <ClassicAutoScheduleWorkspace data={data} onSolve={solve} onUpdateRules={updateRules} onGoToStep={setClassicStep} onNext={() => setClassicStep(6)} /> : null}
                {classicStep === 6 ? <ScheduleWorkspace data={data} onDataChange={setData} onOpenImport={() => setClassicImportOpen(true)} onDownloadTemplate={downloadTemplate} notify={notify} onUndo={async () => { setData(await api.undo()); notify('已撤销上一次调课'); }} onRedo={async () => { setData(await api.redo()); notify('已恢复上一次调课'); }} onNext={() => setClassicStep(7)} /> : null}
                {classicStep === 7 ? <ClassicPublishWorkspace data={data} notify={notify} /> : null}
              </>
            )}
          </>
        ) : (
          <>
            {screen === 'schedule' ? readiness.dataReady ? <ScheduleWorkspace data={data} onDataChange={setData} onOpenImport={() => { setModernImportSection('import'); setScreen('import'); }} onDownloadTemplate={downloadTemplate} notify={notify} onUndo={async () => { setData(await api.undo()); notify('已撤销上一次调课'); }} onRedo={async () => { setData(await api.redo()); notify('已恢复上一次调课'); }} /> : <PreparationDashboard data={data} onOpenImport={() => { setModernImportSection('import'); setScreen('import'); }} onDownloadTemplate={downloadTemplate} onNavigate={setScreen} /> : null}
            {screen === 'data' ? <DataWorkspace data={data} onDataChange={setData} onImport={() => { setModernImportSection('import'); setScreen('import'); }} notify={notify} /> : null}
            {screen === 'rules' ? <RulesWorkspace rules={data.rules} coreSubjects={data.coreSubjects} subjects={data.subjects} onSave={updateRules} onSaveAndSolve={saveRulesAndSolve} onPrepareData={() => setScreen('schedule')} /> : null}
            {screen === 'import' ? <ImportWorkspace key={modernImportSection} initialSection={modernImportSection} onSectionChange={setModernImportSection} data={data} onDataChange={setData} onContinueAfterImport={() => setScreen('rules')} onOpenTemplates={() => setScreen('templates')} notify={notify} /> : null}
            {screen === 'templates' ? <TemplateDesigner templates={data.templates} onTemplatesChange={updateTemplates} notify={notify} /> : null}
            {screen === 'history' ? <HistoryWorkspace operations={data.operations} /> : null}
            {screen === 'settings' ? <SettingsWorkspace data={data} onDataChange={setData} notify={notify} /> : null}
          </>
        )}
        </AppShell>
      </div>

      {showGuide ? (
        <GettingStartedGuide
          hasImportedData={hasImportedData}
          onClose={() => setShowGuide(false)}
          onDownloadTemplate={downloadTemplate}
          onOpenImport={() => { setShowGuide(false); if (data.workflowMode === 'classic') setClassicImportOpen(true); else setScreen('import'); }}
          onOpenSchedule={() => { setShowGuide(false); if (data.workflowMode === 'classic') setClassicStep(data.entries.length ? 6 : 5); else setScreen('schedule'); }}
          workflowMode={data.workflowMode}
          onChooseMode={(mode) => { void updateWorkflowMode(mode); if (mode === 'classic') setClassicStep(suggestedClassicStep(data)); }}
        />
      ) : null}

      {busy ? (
        <div className="busy-backdrop" role="status" aria-live="polite">
          <div className="busy-panel">
            <div className="solver-orbit"><LoaderCircle className="spin" size={30} /></div>
            <h2>正在自动排课</h2>
            <p>{busy.message}</p>
            <div className="progress-track"><span /></div>
            <div className="solver-phase"><strong>{solveElapsed < 3 ? '正在建立约束模型' : solveElapsed < (busy.mode === 'quick' ? 25 : 70) ? '正在搜索合法组合' : '正在比较并优化候选'}</strong><span>已用 {solveElapsed} 秒 · 当前课表保持不变</span></div>
            <div className="solver-facts"><span>硬规则优先</span><span>候选确认后才替换</span><span>本地离线求解</span></div>
            <button className="button subtle cancel-solve" onClick={() => void cancelSolve()}>取消排课</button>
          </div>
        </div>
      ) : null}

      {solveCandidate?.beforeQuality ? <div className="modal-backdrop"><section className="modal solve-candidate-modal" role="dialog" aria-modal="true" aria-labelledby="candidate-title"><header className="modal-header"><div><h2 id="candidate-title">深度优化候选已生成</h2><p>系统尚未替换当前课表；候选已保存，关闭软件后也可继续比较。</p></div><button className="icon-button" aria-label="关闭" onClick={() => void discardSolveCandidate()}><X size={18} /></button></header><div className="candidate-body"><div className="candidate-summary"><CheckCircle2 size={24} /><span><strong>硬冲突保持为 0</strong><small>采用前会自动保存当前完整数据和课表</small></span></div><div className="candidate-metrics">{([['软规则满足', 'softScore'], ['上午主科覆盖', 'morningCoreRate'], ['教师均衡', 'teacherBalance'], ['已排课节', 'scheduled']] as const).map(([label, key]) => { const before = solveCandidate.beforeQuality![key]; const after = solveCandidate.quality[key]; return <div key={key}><span>{label}</span><b>{before}{key === 'scheduled' ? '' : '%'}</b><i>→</i><strong className={after >= before ? 'positive' : 'negative'}>{after}{key === 'scheduled' ? '' : '%'}</strong><small>{after === before ? '保持' : `${after > before ? '+' : ''}${after - before}`}</small></div>; })}</div><p className="candidate-note">综合分提高不代表每项都会提高；下降的指标会用红色标出，是否采用由你决定。</p></div><footer className="modal-footer"><button className="button subtle" onClick={() => void discardSolveCandidate()}>保留当前课表</button><button className="button primary" onClick={() => void acceptSolveCandidate()}><CheckCircle2 size={16} />采用优化候选</button></footer></section></div> : null}

      {toast ? (
        <div className={`toast ${toast.type}`} role="status">
          {toast.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
          <span>{toast.message}</span>
          <button aria-label="关闭提示" onClick={() => setToast(null)}><X size={16} /></button>
        </div>
      ) : null}
    </>
  );
}
