import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import { buildPeriodTimes, DEFAULT_BELL_SCHEDULE } from '../lib/bellSchedule';
import { emptyBootstrap } from '../lib/mockData';
import { Adjustment } from '../prototype/Adjustment';
import type { State } from '../prototype/workbench';
import type { ScheduleEntry } from '../types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('keeps the source when switching to the all-school view, with an explanation for blocked cross-grade lessons', async () => {
  const lower = { id: 'c1', code: 'c1', grade: '六年级', name: '六年级1班', headTeacher: '', classroom: '' };
  const upper = { ...lower, id: 'c2', code: 'c2', grade: '七年级', name: '七年级1班' };
  const first: ScheduleEntry = { id: 'first', classId: lower.id, className: lower.name, grade: lower.grade, day: 0, period: 1, subject: '数学', teacherId: 't1', teacherName: '陈老师' };
  const second: ScheduleEntry = { ...first, id: 'second', classId: upper.id, className: upper.name, grade: upper.grade, period: 2, subject: '英语' };
  const blocked: ScheduleEntry = { ...second, id: 'late', period: 7, subject: '美术' };
  const state: State = {
    data: { ...emptyBootstrap, classes: [lower, upper], entries: [first, second, blocked],
      periodConfig: { maxMorning: 4, maxAfternoon: 3, maxPeriods: 7,
        byGrade: [{ grade: lower.grade, morning: 4, afternoon: 2, total: 6 }, { grade: upper.grade, morning: 4, afternoon: 3, total: 7 }],
        times: buildPeriodTimes(DEFAULT_BELL_SCHEDULE, 4, 3),
      },
    },
    previous: null, editor: null, binding: { status: 'unbound' }, canUndo: false, canRedo: false,
    display: { teacher: true, className: true, classroom: true, venue: true, bellNotes: true },
  };
  const targets = vi.fn<import('../prototype/workbench').Bridge['targets']>(async ({ cells }) => cells.map(cell => ({
    ...cell, reasons: cell.targetId === 'late' ? ['六年级1班的作息没有这一课节'] : [],
  })));
  vi.spyOn(api, 'swapPreview').mockResolvedValue({ source: first, target: second, targetDay: 0, targetPeriod: 2,
    valid: true, reasons: [], impacts: [], qualityDelta: [],
  });
  const mutate = vi.fn();
  render(<Adjustment state={state} bridge={{ targets }} busy={false} mutate={mutate}
    publish={vi.fn()} configureDisplay={vi.fn()} report={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /六年级1班 数学/ }));
  fireEvent.click(screen.getByRole('button', { name: '全校' }));
  const destination = await screen.findByRole('button', { name: /七年级1班 英语，可调整/ });
  expect(targets).toHaveBeenLastCalledWith(expect.objectContaining({ source_id: first.id }));
  fireEvent.click(screen.getByRole('button', { name: /七年级1班 美术/ }));
  const inspector = within(screen.getByRole('complementary', { name: '调课详情' }));
  expect(inspector.getByText('六年级1班的作息没有这一课节')).toBeInTheDocument();
  fireEvent.click(destination);
  fireEvent.click(await inspector.findByRole('button', { name: '确认调整' }));
  expect(mutate).toHaveBeenCalledWith({ action: 'swap', sourceId: 'first', targetId: 'second', targetDay: 0, targetPeriod: 2 });
});
