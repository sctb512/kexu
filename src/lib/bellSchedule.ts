import type { BellScheduleConfig, PeriodTime } from '../types';

export const DEFAULT_BELL_SCHEDULE: BellScheduleConfig = {
  lessonMinutes: 40,
  morningFirstStart: '08:10',
  afternoonFirstStart: '13:35',
  events: [
    { session: 'morning', beforePeriod: 1, durationMinutes: 10, label: '预备' },
    { session: 'morning', beforePeriod: 2, durationMinutes: 15, label: '眼保健操' },
    { session: 'morning', beforePeriod: 3, durationMinutes: 30, label: '大课间' },
    { session: 'morning', beforePeriod: 4, durationMinutes: 15, label: '课间休息' },
    { session: 'afternoon', beforePeriod: 1, durationMinutes: 10, label: '预备' },
    { session: 'afternoon', beforePeriod: 2, durationMinutes: 15, label: '眼保健操' },
    { session: 'afternoon', beforePeriod: 3, durationMinutes: 15, label: '课间休息' },
  ],
};

const parseMinutes = (value: string) => {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
};

const formatMinutes = (value: number) => {
  const normalized = ((value % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
};

export const buildPeriodTimes = (
  config: BellScheduleConfig,
  maxMorning: number,
  maxAfternoon: number,
): PeriodTime[] => {
  const result: PeriodTime[] = [];
  const events = new Map<string, BellScheduleConfig['events']>();
  config.events.forEach((item) => {
    const key = `${item.session}:${item.beforePeriod}`;
    events.set(key, [...(events.get(key) ?? []), item]);
  });

  const appendSession = (
    session: 'morning' | 'afternoon',
    firstStart: string,
    count: number,
    periodOffset: number,
  ) => {
    let current = parseMinutes(firstStart);
    for (let index = 1; index <= count; index += 1) {
      const periodEvents = events.get(`${session}:${index}`) ?? [];
      const eventMinutes = periodEvents.reduce((sum, item) => sum + item.durationMinutes, 0);
      const beforeStart = eventMinutes > 0
        ? (index === 1 ? current - eventMinutes : current)
        : null;
      if (index > 1) current += eventMinutes;
      const end = current + config.lessonMinutes;
      const beforeLabel = beforeStart === null
        ? ''
        : `${periodEvents.map((item) => item.label).join('、')} ${formatMinutes(beforeStart)}–${formatMinutes(current)}`;
      result.push({
        period: periodOffset + index,
        session,
        sessionPeriod: index,
        start: formatMinutes(current),
        end: formatMinutes(end),
        label: `${formatMinutes(current)}–${formatMinutes(end)}`,
        beforeStart: beforeStart === null ? null : formatMinutes(beforeStart),
        beforeLabel,
      });
      current = end;
    }
  };

  appendSession('morning', config.morningFirstStart, maxMorning, 0);
  appendSession('afternoon', config.afternoonFirstStart, maxAfternoon, maxMorning);
  return result;
};

export const periodTimeLabel = (times: PeriodTime[], period: number) =>
  (() => {
    const item = times.find((row) => row.period === period);
    return item ? [item.label, item.beforeLabel].filter(Boolean).join(' · ') : '';
  })();

export const periodBeforeLabel = (times: PeriodTime[], period: number) =>
  times.find((item) => item.period === period)?.beforeLabel ?? '';
