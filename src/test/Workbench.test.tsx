import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyBootstrap } from '../lib/mockData';
import { blankEditor } from '../prototype/Preparation';
import { PrototypeApp } from '../prototype/PrototypeApp';
import type { Bridge, State } from '../prototype/workbench';

afterEach(() => { cleanup(); delete window.kexuWorkbench; });

it('requires regeneration after changing the rules of a candidate', async () => {
  const state: State = {
    data: {
      ...emptyBootstrap,
      pendingCandidate: { candidate: true, status: 'feasible', entries: [], elapsedMs: 12,
        quality: { ...emptyBootstrap.quality, scheduled: 10, total: 10 }, messages: [],
      },
    },
    editor: blankEditor, previous: null, binding: { status: 'unbound' }, canUndo: false, canRedo: false,
    display: { teacher: true, className: true, classroom: true, venue: true, bellNotes: true },
  };
  const mutate = vi.fn();
  window.kexuWorkbench = { state: async () => state, mutate } as unknown as Bridge;
  render(<PrototypeApp />);
  expect(await screen.findByRole('button', { name: '采用此方案' })).toBeInTheDocument();
  fireEvent.click(screen.getByText('排课目标与规则'));
  fireEvent.click(screen.getByRole('radio', { name: /教师均衡/ }));
  expect(screen.queryByRole('button', { name: '采用此方案' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '按新条件重新生成' })).toBeEnabled();
  expect(screen.getByRole('heading', { name: '按上一次条件生成的方案' })).toBeInTheDocument();
  expect(mutate).not.toHaveBeenCalled();
});

it('warns before closing an unsynced workbook and uses the latest binding after a delayed sync', async () => {
  let resolvePublish!: (value: State['binding']) => void;
  const waiting = new Promise<State['binding']>(resolve => { resolvePublish = resolve; });
  const state: State = {
    data: { ...emptyBootstrap },
    editor: null, previous: null, binding: { status: 'locked', path: '/tmp/school.xlsx', revision: 'old' },
    canUndo: false, canRedo: false,
    display: { teacher: true, className: true, classroom: true, venue: true, bellNotes: true },
  };
  window.kexuWorkbench = { state: async () => structuredClone(state), publish: () => waiting } as Bridge;
  render(<PrototypeApp />);
  await screen.findByRole('button', { name: '正在更新 Excel…' });
  const closing = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(closing);
  expect(closing.defaultPrevented).toBe(true);

  state.binding = { status: 'conflict', path: '/tmp/school.xlsx', revision: 'old', currentRevision: 'new' };
  await act(async () => {
    resolvePublish({ status: 'synced', path: '/tmp/school.xlsx', revision: 'old' });
    await waiting;
  });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Excel 需要处理' })).toBeInTheDocument());
  expect(screen.queryByRole('button', { name: 'Excel 已同步' })).not.toBeInTheDocument();
});
