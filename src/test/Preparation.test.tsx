import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyBootstrap } from '../lib/mockData';
import { blankEditor, Preparation } from '../prototype/Preparation';
import type { Editor } from '../prototype/workbench';

afterEach(cleanup);

it('generates event positions from the morning and afternoon counts shared across grades', () => {
  function Draft() {
    const [editor, setEditor] = useState<Editor>(() => ({
      ...blankEditor,
      tables: { ...blankEditor.tables, grades: [['七年级', 4, 3], ['八年级', 3, 1]] },
    }));
    const noop = vi.fn();
    return <Preparation
      state={{ data: emptyBootstrap, editor: null, previous: null, binding: { status: 'unbound' },
        display: { teacher: true, className: true, classroom: true, venue: true, bellNotes: true }, canUndo: false, canRedo: false }}
      editor={editor} change={setEditor} validation={null}
      dirty busy={false} onImport={noop} onDownload={noop} onSave={noop} onNext={noop}
    />;
  }
  render(<Draft />);
  fireEvent.click(screen.getByRole('button', { name: '学期与作息' }));
  const positions = () => within(screen.getByRole('textbox', { name: '上午第1节前时长' }).closest('table')!);
  expect(positions().getByRole('rowheader', { name: '下午第3节前' })).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: '第1行 上午节数' }), { target: { value: '5' } });
  fireEvent.change(screen.getByRole('textbox', { name: '第1行 下午节数' }), { target: { value: '1' } });
  expect(positions().getByRole('textbox', { name: '上午第5节前时长' })).toBeInTheDocument();
  expect(positions().queryByRole('rowheader', { name: '下午第2节前' })).not.toBeInTheDocument();
  expect(screen.getByText('有 2 项安排超出当前课节')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '移除不适用的安排' }));
  expect(screen.queryByText('有 2 项安排超出当前课节')).not.toBeInTheDocument();
  expect(positions().getByRole('textbox', { name: '上午第1节前时长' })).toHaveValue('10');
});
