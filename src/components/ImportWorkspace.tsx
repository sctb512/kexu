import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  CircleAlert,
  Download,
  FileSpreadsheet,
  LayoutTemplate,
  RotateCw,
  Upload,
  X,
} from 'lucide-react';
import type { ToastState } from '../App';
import { api } from '../lib/api';
import { confirmScheduleInvalidation } from '../lib/planChange';
import type { BootstrapData, ImportDiff, ImportValidationRow } from '../types';
import { ExportDialog } from './ExportDialog';

interface Props {
  data: BootstrapData;
  onDataChange: (data: BootstrapData) => void;
  onOpenTemplates: () => void;
  notify: (message: string, type?: ToastState['type']) => void;
  initialSection?: 'import' | 'export';
  importOnly?: boolean;
  onImportCommitted?: (data: BootstrapData) => void;
  onContinueAfterImport?: (data: BootstrapData) => void;
  onSectionChange?: (section: 'import' | 'export') => void;
}

const statusLabel = { passed: '通过', warning: '警告', error: '错误' };

export function ImportWorkspace({ data, onDataChange, onOpenTemplates, notify, initialSection = 'import', importOnly = false, onImportCommitted, onContinueAfterImport, onSectionChange }: Props) {
  const [section, setSection] = useState<'import' | 'export'>(initialSection);
  const [rows, setRows] = useState<ImportValidationRow[]>([]);
  const [fileName, setFileName] = useState('尚未选择文件');
  const [filter, setFilter] = useState<'all' | ImportValidationRow['status']>('all');
  const [working, setWorking] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [templateDownloaded, setTemplateDownloaded] = useState(false);
  const [inferredClasses, setInferredClasses] = useState<Array<{ grade: string; className: string }>>([]);
  const [diff, setDiff] = useState<ImportDiff | null>(null);
  const [diffConfirmed, setDiffConfirmed] = useState(false);
  const [committedData, setCommittedData] = useState<BootstrapData | null>(null);
  const counts = useMemo(() => ({
    passed: rows.filter((row) => row.status === 'passed').length,
    warning: rows.filter((row) => row.status === 'warning').length,
    error: rows.filter((row) => row.status === 'error').length,
  }), [rows]);
  const visibleRows = filter === 'all' ? rows : rows.filter((row) => row.status === filter);
  const hasValidation = rows.length > 0;
  const importStep = committedData ? 4 : hasValidation ? (counts.error > 0 ? 2 : 3) : templateDownloaded ? 1 : 0;

  const downloadTemplate = async () => {
    try {
      const result = await api.downloadImportTemplate();
      if (!result.cancelled) {
        setTemplateDownloaded(true);
        notify(`模板已保存：${result.path}`);
      }
    } catch (error) { notify((error as Error).message, 'error'); }
  };

  const validate = async () => {
    setWorking(true);
    try {
      const result = await api.validateImport();
      if (!result.cancelled) {
        setCommittedData(null);
        setRows(result.rows);
        setInferredClasses(result.inferredClasses ?? []);
        setDiff(result.diff ?? null);
        setDiffConfirmed(false);
        setFileName(result.fileName ?? '已选择文件.xlsx');
        notify('Excel 校验完成');
      }
    } catch (error) { notify((error as Error).message, 'error'); }
    finally { setWorking(false); }
  };

  const commit = async () => {
    if (!hasValidation || counts.error > 0) return;
    if (diff && !diff.isInitialImport && (diff.summary.modified > 0 || diff.summary.removed > 0) && !diffConfirmed) {
      notify('请先确认导入差异，再写入当前学期', 'error');
      return;
    }
    if (!confirmScheduleInvalidation(data, '导入新的完整工作簿')) return;
    try {
      const updated = await api.commitImport();
      setCommittedData(updated);
      onDataChange(updated);
      onImportCommitted?.(updated);
      notify('排课数据已确认入库');
    } catch (error) { notify((error as Error).message, 'error'); }
  };

  const needsDiffConfirmation = Boolean(diff && !diff.isInitialImport && (diff.summary.modified > 0 || diff.summary.removed > 0));

  if (section === 'export' && !importOnly) {
    return <div className="workspace-page import-page export-hub-page">
      <div className="page-heading"><div><h1>导入与导出</h1><p>导入数据和导出课表各自独立，避免在同一长页面反复查找入口</p></div></div>
      <div className="import-hub-tabs" role="tablist"><button role="tab" aria-selected={false} onClick={() => { setSection('import'); onSectionChange?.('import'); }}><Upload size={16} />数据导入</button><button role="tab" aria-selected className="active"><Download size={16} />课表导出</button></div>
      <section className={data.entries.length ? 'export-hub-card ready' : 'export-hub-card'}><span className="excel-icon"><FileSpreadsheet size={34} /></span><div><small>排课结果</small><h2>{data.entries.length ? '课表已经可以导出' : '等待生成合法课表'}</h2><p>{data.entries.length ? '默认一键导出为一个 Excel 工作簿、不同课表放在不同 Sheet；也可选择按类型分子目录。' : '导出不会使用未完成或存在硬冲突的课表。请先完成数据准备和自动排课。'}</p><div className="export-hub-metrics"><span><strong>{data.entries.length}</strong> 已排课节</span><span><strong>{data.quality.hardConflicts}</strong> 硬冲突</span><span><strong>{data.templates.length}</strong> 自定义模板</span></div><div className="export-hub-actions"><button className="button primary" disabled={!data.entries.length || data.quality.hardConflicts > 0} onClick={() => setShowExport(true)}>选择导出内容</button><button className="button subtle" onClick={onOpenTemplates}><LayoutTemplate size={16} />上传 Excel 格式模板</button></div></div></section>
      <section className="export-hub-explain"><div><strong>软件默认格式</strong><span>未指定模板时始终使用软件生成的清晰表格格式</span></div><div><strong>自定义 Excel 模板</strong><span>保留合并、字体、边框、行列尺寸和打印设置，再把实际课表写入映射区域</span></div><div><strong>两种批量方式</strong><span>单工作簿多 Sheet，或按课表类型生成多个子目录</span></div></section>
      {showExport ? <ExportDialog templates={data.templates} currentContext={{ view: 'class', entityId: data.classes[0]?.id ?? '' }} onClose={() => setShowExport(false)} notify={notify} /> : null}
    </div>;
  }

  return (
    <div className="workspace-page import-page">
      <div className="page-heading"><div><h1>{data.termTitle === '未设置学期' ? '新学期' : data.termTitle} · 数据导入</h1><p>按模板准备基础数据，校验通过后再写入当前学期</p></div></div>
      {!importOnly ? <div className="import-hub-tabs" role="tablist"><button role="tab" aria-selected className="active"><Upload size={16} />数据导入</button><button role="tab" aria-selected={false} onClick={() => { setSection('export'); onSectionChange?.('export'); }}><Download size={16} />课表导出</button></div> : null}
      <div className="stepper" aria-label="导入步骤">
        {['下载模板', '填写数据', '导入校验', '确认入库'].map((step, index) => <div key={step} className={index === importStep ? 'active' : index < importStep ? 'done' : ''}><span>{index < importStep ? <Check size={15} /> : index + 1}</span><strong>{step}</strong></div>)}
      </div>
      <section className="import-file-panel">
        <div className="template-download">
          <span className="excel-icon"><FileSpreadsheet size={32} /></span>
          <div><h2>两表排课数据模板</h2><p>只填写“学期设置”和“课程与任课”；无需代码、班主任或教室，只有同名教师才填写区分标识</p><button className="button outline-primary" onClick={downloadTemplate}><Download size={16} />下载 Excel 模板</button></div>
        </div>
        <div className="selected-file">
          <span>已选择文件</span>
          <button className="file-row" onClick={validate}>
            <FileSpreadsheet size={22} />
            <span><strong>{fileName}</strong><small>点击选择 Excel 文件并执行校验</small></span>
            {working ? <RotateCw className="spin" size={18} /> : <Upload size={18} />}
          </button>
        </div>
      </section>

      <div className="validation-layout">
        <section className="validation-table-panel">
          <div className="validation-tabs">
            <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>全部 <b>{rows.length}</b></button>
            <button className={filter === 'passed' ? 'active success-tab' : ''} onClick={() => setFilter('passed')}>通过 <b>{counts.passed}</b></button>
            <button className={filter === 'warning' ? 'active warning-tab' : ''} onClick={() => setFilter('warning')}>警告 <b>{counts.warning}</b></button>
            <button className={filter === 'error' ? 'active error-tab' : ''} onClick={() => setFilter('error')}>错误 <b>{counts.error}</b></button>
          </div>
          <div className="data-table-scroll">
            <table className="data-table validation-table">
              <thead><tr><th>状态</th><th>工作表</th><th>行号</th><th>年级</th><th>班级</th><th>学科</th><th>教师</th><th>周课时</th><th>问题说明</th></tr></thead>
              <tbody>
                {visibleRows.map((row, index) => (
                  <tr key={`${row.sheet}-${row.row}-${index}`} className={row.status}>
                    <td><span className={`row-status ${row.status}`}>{row.status === 'passed' ? <Check size={14} /> : row.status === 'warning' ? <AlertTriangle size={14} /> : <X size={14} />}{statusLabel[row.status]}</span></td>
                    <td>{row.sheet}</td><td>{row.row}</td><td>{row.grade}</td><td>{row.className}</td><td>{row.subject}</td><td>{row.teacher}</td><td>{row.weeklyHours}</td><td className="message-cell">{row.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!hasValidation ? <div className="validation-empty"><Upload size={26} /><strong>尚未执行数据校验</strong><p>选择填写完成的 Excel 文件后，问题会按工作表和行号显示在这里。</p></div> : null}
          </div>
          <div className="table-footer"><span>共 {rows.length} 条</span><div><span>已显示全部校验结果</span></div></div>
        </section>

        <aside className="import-summary">
          <h2>导入结果</h2>
          <div className="result-metrics">
            <div className="passed"><Check size={17} /><strong>{counts.passed}</strong><span>条可导入</span></div>
            <div className="warning"><AlertTriangle size={17} /><strong>{counts.warning}</strong><span>条需确认</span></div>
            <div className="error"><CircleAlert size={17} /><strong>{counts.error}</strong><span>条必须修正</span></div>
          </div>
          <div className="check-list">
            {['逐年级课节数', '课程周课时', '教师数据'].map((label) => <div key={label}><span>{label}</span><strong>{hasValidation ? <Check size={14} /> : <CircleAlert size={14} />}{hasValidation ? '通过' : '待校验'}</strong></div>)}
            <div><span>任课关系</span><strong className={hasValidation && counts.error ? 'warning-text' : ''}>{!hasValidation ? <CircleAlert size={14} /> : counts.error ? <AlertTriangle size={14} /> : <Check size={14} />}{!hasValidation ? '待校验' : counts.error ? `错误 ${counts.error}` : '通过'}</strong></div>
            <div><span>作息与禁排</span><strong>{hasValidation ? <Check size={14} /> : <CircleAlert size={14} />}{hasValidation ? '通过' : '待校验'}</strong></div>
          </div>
          {hasValidation ? <div className="inferred-classes"><strong>系统识别到 {inferredClasses.length} 个班级</strong><p>{inferredClasses.map((item) => `${item.grade} · ${item.className}`).join('，') || '尚未识别到班级'}</p></div> : null}
          {diff && counts.error === 0 ? <div className="import-diff" aria-label="导入差异预览">
            <div className="import-diff-heading"><strong>{diff.isInitialImport ? '首次导入内容' : '本次导入将如何变更'}</strong><small>{diff.isInitialImport ? '当前学期为空，不会覆盖已有课程' : '按班级、教师和课程名称匹配当前数据'}</small></div>
            <div className="import-diff-metrics">
              <span className="added"><b>+{diff.summary.added}</b>新增</span>
              <span className="modified"><b>{diff.summary.modified}</b>修改</span>
              <span className="removed"><b>−{diff.summary.removed}</b>删除</span>
              <span><b>{diff.summary.unchanged}</b>不变</span>
            </div>
            <div className="import-diff-groups">
              {diff.groups.filter((group) => group.items.length > 0).map((group) => <details key={group.entityType}>
                <summary><span>{group.label}</span><small>{group.added ? `+${group.added}` : ''}{group.modified ? `　改${group.modified}` : ''}{group.removed ? `　−${group.removed}` : ''}</small></summary>
                <div>{group.items.slice(0, 8).map((item, index) => <p key={`${item.action}-${item.name}-${index}`} className={item.action}><b>{item.action === 'added' ? '新增' : item.action === 'modified' ? '修改' : '删除'}</b><span><strong>{item.name}</strong><small>{item.detail}</small></span></p>)}{group.items.length > 8 ? <em>另有 {group.items.length - 8} 项，导入后可在基础数据中查看</em> : null}</div>
              </details>)}
            </div>
            {needsDiffConfirmation ? <label className="import-diff-confirm"><input type="checkbox" checked={diffConfirmed} onChange={(event) => setDiffConfirmed(event.target.checked)} /><span>我已确认以上修改和删除项；导入后原课表需要重新生成</span></label> : null}
          </div> : null}
          <button className="button primary full" disabled={!hasValidation || counts.error > 0 || Boolean(committedData) || (needsDiffConfirmation && !diffConfirmed)} onClick={commit}>{committedData ? '已完成导入' : needsDiffConfirmation ? '确认覆盖并导入' : '确认导入'}</button>
          <p>修正 Excel 后可直接重新上传，已通过数据会自动匹配。</p>
        </aside>
      </div>

      {committedData && !importOnly && onContinueAfterImport ? <section className="import-success-next"><Check size={22} /><div><strong>数据已经写入当前学期</strong><span>已识别 {committedData.classes.length} 个班级、{committedData.teachers.length} 名教师和 {committedData.assignments.length} 条课程任课。下一步可直接选择排课条件。</span></div><button className="button primary" onClick={() => onContinueAfterImport(committedData)}>设置条件并排课<ArrowRight size={16} /></button></section> : null}

      <section className="field-help"><button><ChevronDown size={16} /><strong>模板字段说明</strong></button><span>学校与学期</span><span>逐年级课节数</span><span>课时长度与上午/下午开始时间</span><span>课前与课间安排（可多行）</span><span>课程、周课时、教师一表</span><span>班级自动识别</span><span>教师禁排（选填）</span></section>

    </div>
  );
}
