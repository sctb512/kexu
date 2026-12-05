import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import { buildPeriodTimes, DEFAULT_BELL_SCHEDULE } from '../lib/bellSchedule';
import type { BellScheduleConfig, BellScheduleEvent } from '../types';

interface Props {
  value: BellScheduleConfig;
  onChange: (value: BellScheduleConfig) => void;
  maxMorning: number;
  maxAfternoon: number;
}

const slotLabel = (item: Pick<BellScheduleEvent, 'session' | 'beforePeriod'>) =>
  `${item.session === 'morning' ? '上午' : '下午'}第${item.beforePeriod}节前`;

const eventsWithinPeriods = (events: BellScheduleEvent[], maxMorning: number, maxAfternoon: number) =>
  events.filter((item) => item.beforePeriod <= (item.session === 'morning' ? maxMorning : maxAfternoon));

export function BellScheduleEditor({ value, onChange, maxMorning, maxAfternoon }: Props) {
  const times = buildPeriodTimes(value, maxMorning, maxAfternoon);
  const slots: Array<Pick<BellScheduleEvent, 'session' | 'beforePeriod'>> = [
    ...Array.from({ length: maxMorning }, (_, index) => ({ session: 'morning' as const, beforePeriod: index + 1 })),
    ...Array.from({ length: maxAfternoon }, (_, index) => ({ session: 'afternoon' as const, beforePeriod: index + 1 })),
  ];
  const updateEvent = (index: number, patch: Partial<BellScheduleEvent>) => {
    onChange({ ...value, events: value.events.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) });
  };
  const addEvent = () => {
    const slot = slots[0];
    if (!slot) return;
    onChange({ ...value, events: [...value.events, { ...slot, durationMinutes: 10, label: '课间安排' }] });
  };
  const removeEvent = (index: number) => onChange({ ...value, events: value.events.filter((_, itemIndex) => itemIndex !== index) });
  const restoreDefault = () => onChange({
    ...DEFAULT_BELL_SCHEDULE,
    events: eventsWithinPeriods(DEFAULT_BELL_SCHEDULE.events, maxMorning, maxAfternoon).map((item) => ({ ...item })),
  });

  return <div className="bell-editor">
    <div className="bell-editor-toolbar">
      <p>只设置课时长度以及上午、下午第一节的正式开始时间。预备、大课间、眼保健操等统一作为“课前与课间安排”添加；第2节前即第1节下课后的休息时间。</p>
      <button className="button subtle compact" type="button" onClick={restoreDefault}><RotateCcw size={14} />恢复默认</button>
    </div>
    <div className="bell-form-grid compact-three">
      <label><span>每节课</span><div className="number-suffix"><input type="number" min="20" max="90" value={value.lessonMinutes} onChange={(event) => onChange({ ...value, lessonMinutes: Number(event.target.value) || 0 })} /><em>分钟</em></div></label>
      <label><span>上午第一节正式开始</span><input type="time" value={value.morningFirstStart} onChange={(event) => onChange({ ...value, morningFirstStart: event.target.value })} /></label>
      <label><span>下午第一节正式开始</span><input type="time" value={value.afternoonFirstStart} onChange={(event) => onChange({ ...value, afternoonFirstStart: event.target.value })} /></label>
    </div>

    <div className="schedule-event-editor">
      <div className="schedule-event-heading"><div><strong>课前与课间安排</strong><span>同一课节前可添加多行，时长会累加；名称/备注会显示在作息预览和导出的课表时间中。</span></div><button type="button" className="button subtle compact" disabled={!slots.length} onClick={addEvent}><Plus size={14} />添加安排</button></div>
      {value.events.length ? <div className="schedule-event-table">
        <div className="schedule-event-header"><span>添加在</span><span>时长</span><span>名称/备注</span><span>操作</span></div>
        {value.events.map((item, index) => <div className="schedule-event-row" key={`${item.session}-${item.beforePeriod}-${index}`}>
          <select aria-label={`第${index + 1}条安排位置`} value={`${item.session}:${item.beforePeriod}`} onChange={(event) => { const [session, period] = event.target.value.split(':'); updateEvent(index, { session: session as BellScheduleEvent['session'], beforePeriod: Number(period) }); }}>
            {slots.map((slot) => <option key={`${slot.session}:${slot.beforePeriod}`} value={`${slot.session}:${slot.beforePeriod}`}>{slotLabel(slot)}</option>)}
          </select>
          <div className="number-suffix"><input aria-label={`第${index + 1}条安排时长`} type="number" min="1" max="120" value={item.durationMinutes} onChange={(event) => updateEvent(index, { durationMinutes: Number(event.target.value) || 0 })} /><em>分钟</em></div>
          <input aria-label={`第${index + 1}条安排名称`} value={item.label} maxLength={40} onChange={(event) => updateEvent(index, { label: event.target.value })} placeholder="例如：预备、眼保健操、大课间" />
          <button type="button" className="icon-button" aria-label={`删除第${index + 1}条安排`} onClick={() => removeEvent(index)}><Trash2 size={15} /></button>
        </div>)}
      </div> : <p className="preparation-empty">当前没有课前或课间安排；相邻课节会连续开始。</p>}
      {!slots.length ? <p className="preparation-empty">请先设置各年级每天课节数。</p> : null}
    </div>

    <div className="bell-preview" aria-label="上课时间预览">
      {times.map((item, index) => <div key={item.period} className={index === maxMorning ? 'afternoon-start' : ''}>
        <strong>第{item.period}节</strong>
        <span>{item.label}</span>
        <small>{item.beforeLabel || (item.session === 'morning' ? '上午' : '下午')}</small>
      </div>)}
      {!times.length ? <span>设置年级节数后显示时间预览</span> : null}
    </div>
  </div>;
}
