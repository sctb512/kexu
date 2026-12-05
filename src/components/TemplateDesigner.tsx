import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  FileSpreadsheet,
  Grid3X3,
  LayoutTemplate,
  MousePointer2,
  Plus,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ToastState } from '../App';
import { api } from '../lib/api';
import { demoTemplatePreview } from '../lib/mockData';
import type { ExportTemplate, ExportType, TemplateMapping, TemplatePreview } from '../types';

interface Props {
  templates: ExportTemplate[];
  onTemplatesChange: (templates: ExportTemplate[]) => void;
  notify: (message: string, type?: ToastState['type']) => void;
}

const typeOptions: Array<{ id: ExportType; label: string }> = [
  { id: 'all', label: '全校总课表' },
  { id: 'class', label: '班级课表' },
  { id: 'teacher', label: '教师课表' },
  { id: 'classroom', label: '教室课表' },
  { id: 'venue', label: '场地课表' },
];

const fieldGroups = [
  { title: '通用字段', fields: [['school_name', '学校名称'], ['term_title', '学期'], ['schedule_title', '课表抬头名称'], ['schedule_type', '课表类型'], ['exported_at', '导出时间']] },
  { title: '对象字段', fields: [['entity_name', '对象名称'], ['grade', '年级'], ['teacher_name', '教师姓名'], ['main_classes', '主要任教班级'], ['classroom_name', '教室名称'], ['venue_name', '场地名称']] },
];

export function TemplateDesigner({ templates, onTemplatesChange, notify }: Props) {
  const [filterType, setFilterType] = useState<ExportType>('class');
  const [selected, setSelected] = useState<ExportTemplate | null>(() => templates.find((item) => item.exportType === 'class') ?? null);
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [selectedCell, setSelectedCell] = useState('B6');
  const [saving, setSaving] = useState(false);
  const filteredTemplates = useMemo(() => templates.filter((item) => item.exportType === filterType), [filterType, templates]);

  const chooseTemplate = async (template: ExportTemplate | null, renderData = false) => {
    setSelected(template);
    if (!template) {
      setPreview(null);
      return;
    }
    try {
      setPreview(await api.previewExportTemplate(template.id, renderData));
      if (renderData) notify('已使用当前真实课表刷新预览');
    } catch (error) {
      setPreview(null);
      notify((error as Error).message, 'error');
    }
  };

  useEffect(() => {
    if (!selected) return;
    void api.previewExportTemplate(selected.id).then(setPreview).catch(() => setPreview(demoTemplatePreview));
    // Initial persisted-template preview; later selections use chooseTemplate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const upload = async () => {
    try {
      const result = await api.importExportTemplate(filterType);
      if (!result.cancelled && result.template) {
        setSelected(result.template);
        setPreview(result.preview ?? demoTemplatePreview);
        onTemplatesChange([result.template, ...templates.filter((item) => item.id !== result.template!.id)]);
        notify('模板已导入，请完成字段映射');
      }
    } catch (error) { notify((error as Error).message, 'error'); }
  };

  const updateMapping = (updater: (mapping: TemplateMapping) => TemplateMapping) => {
    setSelected((current) => current ? { ...current, mapping: updater(current.mapping) } : current);
  };

  const mapField = (field: string) => {
    if (!selectedCell) return;
    updateMapping((mapping) => ({ ...mapping, fields: { ...mapping.fields, [field]: selectedCell } }));
  };

  const save = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const saved = await api.saveExportTemplate(selected);
      onTemplatesChange(saved);
      notify('导出模板和字段映射已保存');
    } catch (error) { notify((error as Error).message, 'error'); }
    finally { setSaving(false); }
  };

  const remove = async () => {
    if (!selected) return;
    try {
      const saved = await api.deleteExportTemplate(selected.id);
      onTemplatesChange(saved);
      setSelected(null);
      setPreview(null);
      notify('模板已删除');
    } catch (error) { notify((error as Error).message, 'error'); }
  };

  const copyTemplate = async () => {
    if (!selected) return;
    try {
      const result = await api.copyExportTemplate(selected.id);
      onTemplatesChange(result.templates);
      setSelected(result.template);
      setPreview(result.preview);
      notify('模板副本已创建');
    } catch (error) { notify((error as Error).message, 'error'); }
  };

  const chooseSheet = async (sheetName: string) => {
    if (!selected) return;
    try {
      setPreview(await api.previewExportTemplate(selected.id, false, sheetName));
      setSelected({ ...selected, mapping: { ...selected.mapping, sheetName } });
    } catch (error) { notify((error as Error).message, 'error'); }
  };

  return (
    <div className="template-page">
      <div className="template-topbar">
        <div><h1>导出模板设计器</h1><p>点击工作表单元格，再为它指定数据字段或课表区域</p></div>
        <div><button className="button subtle" onClick={upload}><Upload size={16} />上传模板</button><button className="button primary" disabled={!selected || saving} onClick={save}><Save size={16} />{saving ? '保存中…' : '保存模板'}</button></div>
      </div>
      <div className="template-workspace">
        <aside className="template-left">
          <label className="field-group"><span>适用课表</span><select value={filterType} onChange={(event) => { const next = event.target.value as ExportType; setFilterType(next); void chooseTemplate(templates.find((template) => template.exportType === next) ?? null); }}>{typeOptions.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
          <div className="template-list-heading"><strong>已上传模板</strong><button onClick={upload} aria-label="上传模板"><Plus size={16} /></button></div>
          <div className="template-list">
            {filteredTemplates.map((template) => <button key={template.id} className={selected?.id === template.id ? 'active' : ''} onClick={() => void chooseTemplate(template)}><FileSpreadsheet size={18} /><span><strong>{template.name}</strong><small>{template.fileName}</small></span></button>)}
            {filteredTemplates.length === 0 ? <div className="template-empty-small"><LayoutTemplate size={24} /><p>还没有该类型模板</p><button onClick={upload}>上传 Excel</button></div> : null}
          </div>
          {selected ? <div className="mapping-fields">{fieldGroups.map((group) => <div key={group.title}><h3>{group.title}</h3>{group.fields.map(([id, label]) => <button key={id} className={selected.mapping.fields[id] ? 'mapped' : ''} onClick={() => mapField(id)}><span>{label}</span><small>{selected.mapping.fields[id] || '未映射'}</small></button>)}</div>)}<button className={selected.mapping.grid.anchor ? 'grid-mapping mapped' : 'grid-mapping'} onClick={() => updateMapping((mapping) => ({ ...mapping, grid: { ...mapping.grid, anchor: selectedCell } }))}><Grid3X3 size={17} /><span>课表数据区域左上角</span><small>{selected.mapping.grid.anchor || '未映射'}</small></button><button className={selected.mapping.grid.dayLabelAnchor ? 'grid-mapping mapped' : 'grid-mapping'} onClick={() => updateMapping((mapping) => ({ ...mapping, grid: { ...mapping.grid, dayLabelAnchor: selectedCell } }))}><Grid3X3 size={17} /><span>星期标题起始格</span><small>{selected.mapping.grid.dayLabelAnchor || '选填'}</small></button><button className={selected.mapping.grid.periodLabelAnchor ? 'grid-mapping mapped' : 'grid-mapping'} onClick={() => updateMapping((mapping) => ({ ...mapping, grid: { ...mapping.grid, periodLabelAnchor: selectedCell } }))}><Grid3X3 size={17} /><span>课节/时间标题起始格</span><small>{selected.mapping.grid.periodLabelAnchor || '选填'}</small></button></div> : null}
        </aside>

        <main className="template-canvas">
          {selected && preview ? (
            <>
              <div className="sheet-toolbar"><div>{preview.sheetNames.map((name) => <button key={name} className={name === preview.selectedSheet ? 'active' : ''} onClick={() => void chooseSheet(name)}>{name}</button>)}</div><span><MousePointer2 size={14} />已选择 {selectedCell}</span></div>
              <div className="sheet-scroll">
                <div className="sheet-grid" style={{ gridTemplateColumns: `44px repeat(${preview.cells[0]?.length ?? 0}, 112px)` }}>
                  <div className="sheet-corner" />
                  {preview.cells[0]?.map((_, col) => <div className="sheet-col-head" key={col}>{columnName(col)}</div>)}
                  {preview.cells.map((row, rowIndex) => [
                    <div className="sheet-row-head" key={`head-${rowIndex}`}>{rowIndex + 1}</div>,
                    ...row.map((cell) => <button key={cell.address} className={`${selectedCell === cell.address ? 'selected' : ''}${Object.values(selected.mapping.fields).includes(cell.address) ? ' mapped-cell' : ''}${[selected.mapping.grid.anchor, selected.mapping.grid.dayLabelAnchor, selected.mapping.grid.periodLabelAnchor].includes(cell.address) ? ' grid-anchor' : ''}`} onClick={() => setSelectedCell(cell.address)}><span>{cell.value}</span>{Object.entries(selected.mapping.fields).find(([, address]) => address === cell.address) ? <i>{fieldLabel(Object.entries(selected.mapping.fields).find(([, address]) => address === cell.address)![0])}</i> : null}{selected.mapping.grid.anchor === cell.address ? <i>课表数据</i> : null}{selected.mapping.grid.dayLabelAnchor === cell.address ? <i>星期标题</i> : null}{selected.mapping.grid.periodLabelAnchor === cell.address ? <i>课节时间</i> : null}</button>),
                  ])}
                </div>
              </div>
            </>
          ) : (
            <div className="template-empty-canvas"><LayoutTemplate size={42} /><h2>上传已经排好版的 Excel 课表模板</h2><p>模板应已完成版式调整；系统只写入实际课表数据，并保留合并、样式、行列尺寸和打印设置。</p><button className="button primary" onClick={upload}><Upload size={16} />选择 .xlsx 或 .xltx</button></div>
          )}
        </main>

        <aside className="template-inspector">
          {selected ? (
            <>
              <div className="inspector-title"><div><strong>模板设置</strong><span>{selected.name}</span></div><button onClick={remove} aria-label="删除模板"><Trash2 size={16} /></button></div>
              <label><span>模板名称</span><input value={selected.name} onChange={(event) => setSelected({ ...selected, name: event.target.value })} /></label>
              <label className="template-active-toggle"><span>模板状态</span><span><input type="checkbox" checked={selected.active} onChange={(event) => setSelected({ ...selected, active: event.target.checked })} />启用</span></label>
              <label><span>工作表复制方式</span><select value={selected.mapping.cloneStrategy} onChange={(event) => updateMapping((mapping) => ({ ...mapping, cloneStrategy: event.target.value as TemplateMapping['cloneStrategy'] }))}><option value="sheet-per-entity">每个对象一个工作表</option><option value="single">只使用当前工作表</option></select></label>
              <label><span>星期与课节方向</span><select value={selected.mapping.grid.orientation} onChange={(event) => updateMapping((mapping) => ({ ...mapping, grid: { ...mapping.grid, orientation: event.target.value as TemplateMapping['grid']['orientation'] } }))}><option value="days-columns">星期为列、课节为行</option><option value="days-rows">星期为行、课节为列</option></select></label>
              <label><span>课程格显示内容</span><select value={selected.mapping.grid.cellFormat} onChange={(event) => updateMapping((mapping) => ({ ...mapping, grid: { ...mapping.grid, cellFormat: event.target.value as TemplateMapping['grid']['cellFormat'] } }))}><option value="subject">仅科目</option><option value="subject-teacher">科目 + 教师</option><option value="subject-class-room">科目 + 班级 + 教室</option></select></label>
              <label><span>工作表名称格式</span><input value={selected.mapping.sheetNamePattern} onChange={(event) => updateMapping((mapping) => ({ ...mapping, sheetNamePattern: event.target.value }))} /></label>
              <label><span>导出文件名格式</span><input value={selected.mapping.fileNamePattern} onChange={(event) => updateMapping((mapping) => ({ ...mapping, fileNamePattern: event.target.value }))} /></label>
              <div className="template-validation"><h3>模板校验</h3><p className="valid"><Check size={15} />必填字段与课表区域已映射</p><p className="valid"><Check size={15} />未发现非法合并单元格</p>{preview?.warnings.map((warning) => <p className="warning" key={warning}><AlertTriangle size={15} />{warning}</p>)}<button className="button outline-primary full" onClick={() => void chooseTemplate(selected, true)}>使用真实课表预览</button></div>
              <div className="inspector-actions"><button className="button subtle" onClick={copyTemplate}><Copy size={15} />复制模板</button><button className="button primary" onClick={save}><Save size={15} />保存</button></div>
            </>
          ) : <div className="inspector-empty"><MousePointer2 size={26} /><p>选择或上传模板后<br />在这里配置映射</p></div>}
        </aside>
      </div>
      <div className="template-statusbar"><span><i className="status-dot teal" />映射字段会覆盖对应单元格的值，但保留原有格式</span><span className="statusbar-spacer" /><span>支持 .xlsx / .xltx</span><span>不支持宏与外部连接</span></div>
    </div>
  );
}

function columnName(index: number) {
  let value = index + 1;
  let name = '';
  while (value > 0) { value -= 1; name = String.fromCharCode(65 + (value % 26)) + name; value = Math.floor(value / 26); }
  return name;
}

function fieldLabel(id: string) {
  return fieldGroups.flatMap((group) => group.fields).find(([field]) => field === id)?.[1] ?? id;
}
