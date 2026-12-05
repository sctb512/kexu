import { useMemo, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, FolderDown, FolderOpen, FolderTree, LayoutTemplate, X } from 'lucide-react';
import { api } from '../lib/api';
import type { BatchExportLayout, BatchExportTemplates, ExportResult, ExportTemplate, ExportType, ScheduleView } from '../types';
import type { ToastState } from '../App';

interface Props {
  templates: ExportTemplate[];
  initialType?: ExportType;
  onClose: () => void;
  notify: (message: string, type?: ToastState['type']) => void;
  currentContext: { view: ScheduleView; entityId: string };
}

type ExportSelection = ExportType | 'batch';

const batchTypes: Array<{ id: ScheduleView; label: string }> = [
  { id: 'all', label: '全校总课表' },
  { id: 'class', label: '班级课表' },
  { id: 'teacher', label: '教师课表' },
  { id: 'classroom', label: '教室课表' },
  { id: 'venue', label: '场地课表' },
];

const exportTypes: Array<{ id: ExportSelection; label: string; detail: string }> = [
  { id: 'batch', label: '一键导出全部', detail: '默认合并为一个 Excel，也可按类型建目录' },
  { id: 'all', label: '全校总课表', detail: '全校班级与全部时段总览' },
  { id: 'class', label: '班级课表', detail: '每个班级一个工作表' },
  { id: 'teacher', label: '教师课表', detail: '包含教师姓名和主要任教班级' },
  { id: 'classroom', label: '教室课表', detail: '行政班固定教室占用情况' },
  { id: 'venue', label: '场地课表', detail: '实验室、音乐室、体育馆等' },
  { id: 'current', label: '当前筛选结果', detail: '仅导出当前课表视图' },
];

export function ExportDialog({ templates, initialType = 'class', onClose, notify, currentContext }: Props) {
  const [type, setType] = useState<ExportSelection>(initialType);
  const [templateId, setTemplateId] = useState('');
  const [batchTemplateIds, setBatchTemplateIds] = useState<BatchExportTemplates>({});
  const [batchLayout, setBatchLayout] = useState<BatchExportLayout>('workbook');
  const [omitEmptyTypes, setOmitEmptyTypes] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [completed, setCompleted] = useState<ExportResult | null>(null);
  const availableTemplates = useMemo(
    () => type === 'batch' ? [] : templates.filter((template) => template.active && (template.exportType === type || (type === 'current' && template.exportType === currentContext.view))),
    [currentContext.view, templates, type],
  );

  const runExport = async () => {
    setExporting(true);
    try {
      const result = type === 'batch'
        ? await api.runBatchExport(batchTemplateIds, batchLayout, !omitEmptyTypes)
        : await api.runExport(type, templateId || undefined, currentContext);
      if (!result.cancelled) {
        notify(type === 'batch'
          ? result.layout === 'directories'
            ? `已按 ${result.directories?.length ?? 5} 类目录导出 ${result.paths.length} 个 Excel 文件${result.omittedTypes?.length ? `，已省略 ${result.omittedTypes.join('、')}` : ''}`
            : `已导出 1 个 Excel 文件，包含 ${result.sheetCount ?? result.sheetNames?.length ?? 0} 个工作表`
          : `已导出 ${result.paths.length} 个 Excel 文件`);
        setCompleted(result);
      }
    } catch (error) {
      notify((error as Error).message, 'error');
    } finally {
      setExporting(false);
    }
  };

  const revealCompleted = async () => {
    if (!completed) return;
    const target = completed.layout === 'directories' ? completed.rootPath : completed.paths[0] ?? completed.rootPath;
    if (!target) return;
    try { await api.revealPath(target); }
    catch (error) { notify((error as Error).message, 'error'); }
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal export-modal" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <div className="modal-header">
          <div><h2 id="export-title">导出 Excel 课表</h2><p>选择导出范围和本次使用的格式模板</p></div>
          <button className="icon-button" onClick={onClose} aria-label="关闭"><X size={19} /></button>
        </div>
        {completed ? (
          <div className="export-success-panel" role="status">
            <span><CheckCircle2 size={34} /></span>
            <h3>课表导出完成</h3>
            <p>{type === 'batch'
              ? completed.layout === 'directories'
                ? `已生成 ${completed.directories?.length ?? 5} 个分类目录和 ${completed.paths.length} 个 Excel 工作簿。`
                : `${5 - (completed.omittedTypes?.length ?? 0)} 类课表已合并为 1 个 Excel 工作簿，共 ${completed.sheetCount ?? completed.sheetNames?.length ?? 0} 个工作表。`
              : `已生成 ${completed.paths.length} 个 Excel 工作簿。`}</p>
            <div className="export-result-path">
              <small>{type === 'batch' && completed.layout === 'directories' ? '导出根目录' : '文件位置'}</small>
              <strong>{type === 'batch' && completed.layout !== 'directories' ? completed.paths[0] : completed.rootPath ?? completed.paths[0]}</strong>
            </div>
            {type === 'batch' && completed.layout === 'directories' ? <div className="export-result-folders">{completed.directories?.map((directory) => <span key={directory}>✓ {directory}</span>)}</div> : null}
            {type === 'batch' && completed.layout !== 'directories' ? <div className="export-result-folders">{completed.sheetNames?.slice(0, 8).map((sheetName) => <span key={sheetName}>✓ {sheetName}</span>)}</div> : null}
            {completed.omittedTypes?.length ? <p className="export-omitted-note">已按设置省略无数据类型：{completed.omittedTypes.join('、')}</p> : null}
            <p className="export-result-note">导出窗口会保留结果位置，便于您确认后再关闭。</p>
          </div>
        ) : <div className="export-layout">
          <div className="export-type-list">
            {exportTypes.map((item) => (
              <button key={item.id} className={type === item.id ? 'export-type active' : 'export-type'} onClick={() => { setType(item.id); setTemplateId(''); }}>
                <FileSpreadsheet size={18} />
                <span><strong>{item.label}</strong><small>{item.detail}</small></span>
              </button>
            ))}
          </div>
          <div className="export-options">
            {type === 'batch' ? (
              <div className="batch-export-panel">
                <div className="batch-layout-choices" role="radiogroup" aria-label="全部课表导出方式">
                  <label className={batchLayout === 'workbook' ? 'active' : ''}>
                    <input type="radio" name="batch-layout" checked={batchLayout === 'workbook'} onChange={() => setBatchLayout('workbook')} />
                    <FileSpreadsheet size={18} />
                    <span><strong>单个 Excel</strong><small>默认方式 · 不同内容放在不同 Sheet</small></span>
                  </label>
                  <label className={batchLayout === 'directories' ? 'active' : ''}>
                    <input type="radio" name="batch-layout" checked={batchLayout === 'directories'} onChange={() => setBatchLayout('directories')} />
                    <FolderTree size={18} />
                    <span><strong>分类目录</strong><small>按五种课表类型建立子目录</small></span>
                  </label>
                </div>
                <div className="batch-export-heading">
                  <span className="choice-icon">{batchLayout === 'workbook' ? <FileSpreadsheet size={20} /> : <FolderTree size={20} />}</span>
                  <span><strong>{batchLayout === 'workbook' ? '五类课表合并到一个工作簿' : '按类型建立五个子目录'}</strong><small>{batchLayout === 'workbook' ? '全校、班级、教师、教室和场地课表分别建立工作表，便于集中查看和传递。' : '每类生成一个 Excel 工作簿；班级、教师、教室和场地仍为每个对象一个工作表。'}</small></span>
                </div>
                <div className="batch-folder-tree" aria-label={batchLayout === 'workbook' ? '合并导出结构' : '批量导出目录结构'}>
                  <strong>{batchLayout === 'workbook' ? '所选目录 / 全部课表.xlsx' : '所选根目录'}</strong>
                  {batchLayout === 'workbook' ? (
                    <>
                      <span>├─ 全校总课表</span>
                      <span>├─ 班级-班级名称…（每班一个 Sheet）</span>
                      <span>├─ 教师-教师姓名…（每人一个 Sheet）</span>
                      <span>├─ 教室-教室名称…（每间一个 Sheet）</span>
                      <span>└─ 场地-场地名称…（每处一个 Sheet）</span>
                    </>
                  ) : batchTypes.map((item) => <span key={item.id}>└─ {item.label} / {item.label}.xlsx</span>)}
                </div>
                <label className="batch-empty-option">
                  <input type="checkbox" checked={omitEmptyTypes} onChange={(event) => setOmitEmptyTypes(event.target.checked)} />
                  <span><strong>省略无数据的课表类型</strong><small>例如未维护教室或场地时，不生成“暂无数据”Sheet 或空目录；默认关闭以保留完整五类结构。</small></span>
                </label>
                <div className="batch-template-list">
                  <h3>每类使用的格式模板</h3>
                  {batchTypes.map((item) => {
                    const typeTemplates = templates.filter((template) => template.active && template.exportType === item.id);
                    return (
                      <label key={item.id}>
                        <span>{item.label}</span>
                        <select
                          value={batchTemplateIds[item.id] ?? ''}
                          onChange={(event) => setBatchTemplateIds((current) => ({ ...current, [item.id]: event.target.value }))}
                        >
                          <option value="">软件默认格式</option>
                          {typeTemplates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
                        </select>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="field-group">
                <label>Excel 格式模板</label>
                <label className={templateId === '' ? 'template-choice active' : 'template-choice'}>
                  <input type="radio" name="template" checked={templateId === ''} onChange={() => setTemplateId('')} />
                  <span className="choice-icon"><FileSpreadsheet size={20} /></span>
                  <span><strong>软件默认格式</strong><small>未指定自定义模板时始终使用此格式</small></span>
                </label>
                {availableTemplates.map((template) => (
                  <label key={template.id} className={templateId === template.id ? 'template-choice active' : 'template-choice'}>
                    <input type="radio" name="template" checked={templateId === template.id} onChange={() => setTemplateId(template.id)} />
                    <span className="choice-icon"><LayoutTemplate size={20} /></span>
                    <span><strong>{template.name}</strong><small>{template.fileName}</small></span>
                  </label>
                ))}
                {availableTemplates.length === 0 ? <p className="empty-inline">该类型尚未配置自定义模板，当前将使用软件默认格式。</p> : null}
              </div>
            )}
            <div className="export-note">
              <FolderDown size={18} />
              <span>{type === 'batch'
                ? batchLayout === 'workbook'
                  ? '下一步选择保存目录。五类内容全部验证并成功合并后才会写入“全部课表.xlsx”；同名文件将被替换。'
                  : '下一步选择根目录。全部五类文件验证成功后才会写入；同名文件将被替换。'
                : '下一步将选择保存文件夹。自定义模板失败时系统不会静默降级。'}</span>
            </div>
          </div>
        </div>}
        <div className="modal-footer">
          {completed ? <><button className="button subtle" onClick={() => void revealCompleted()}><FolderOpen size={16} />在文件夹中查看</button><button className="button primary" onClick={onClose}>完成</button></> : (
            <>
              <button className="button subtle" onClick={onClose}>取消</button>
              <button className="button primary" disabled={exporting} onClick={runExport}><FolderDown size={16} />{exporting ? '正在导出…' : type === 'batch' ? batchLayout === 'workbook' ? '选择目录并导出全部' : '选择根目录并导出全部' : '选择目录并导出'}</button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
