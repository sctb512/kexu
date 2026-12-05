import { useMemo, useState } from 'react';
import { Clock3, FileSpreadsheet, History, RotateCcw, Settings2, WandSparkles } from 'lucide-react';
import type { OperationRecord } from '../types';

const iconFor = (action: string) => action.includes('排课') ? WandSparkles : action.includes('导出') || action.includes('导入') ? FileSpreadsheet : action.includes('规则') ? Settings2 : action.includes('撤销') ? RotateCcw : History;

export function HistoryWorkspace({ operations }: { operations: OperationRecord[] }) {
  const [filter, setFilter] = useState('全部操作');
  const visible = useMemo(() => operations.filter((operation) => {
    if (filter === '全部操作') return true;
    if (filter === '数据导入') return operation.action.includes('导入');
    if (filter === '导出') return operation.action.includes('导出');
    return operation.action.includes(filter);
  }), [filter, operations]);
  return (
    <div className="workspace-page history-page">
      <div className="page-heading"><div><h1>操作记录</h1><p>自动记录导入、排课、调课、撤销和导出操作</p></div></div>
      <section className="history-panel">
        <div className="history-filter">{['全部操作', '自动排课', '联动调课', '数据导入', '导出'].map((item) => <button key={item} className={filter === item ? 'active' : ''} onClick={() => setFilter(item)}>{item}</button>)}</div>
        <div className="timeline">
          {visible.map((operation) => {
            const Icon = iconFor(operation.action);
            return <article key={operation.id}><span className="timeline-icon"><Icon size={17} /></span><div><header><strong>{operation.action}</strong>{operation.undoable ? <span>可撤销</span> : null}</header><p>{operation.detail}</p><time><Clock3 size={13} />{operation.createdAt}</time></div></article>;
          })}
        </div>
      </section>
    </div>
  );
}
