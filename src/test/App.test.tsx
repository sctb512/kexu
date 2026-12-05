import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ExportDialog } from '../components/ExportDialog';
import { ImportWorkspace } from '../components/ImportWorkspace';
import { ScheduleWorkspace } from '../components/ScheduleWorkspace';
import { SettingsWorkspace } from '../components/SettingsWorkspace';
import { api } from '../lib/api';
import { emptyBootstrap, mockBootstrap } from '../lib/mockData';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('课序应用', () => {
  it('首次启动不带学校数据并展示使用引导', async () => {
    render(<App />);
    const guide = await screen.findByRole('dialog', { name: '从学校自己的数据开始' });
    expect(within(guide).getByText(/软件安装后没有内置学校、教师或演示课表/)).toBeInTheDocument();
    expect(screen.queryByText('刘老师')).not.toBeInTheDocument();
    fireEvent.click(within(guide).getByRole('button', { name: '稍后查看空工作台' }));
    expect(await screen.findByRole('heading', { name: '添加年级和班级' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /下一步：学期与作息/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: '导入 Excel 模板' })).toHaveClass('primary');
    expect(screen.getByRole('button', { name: '手工新增' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '经典流程' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('尚未设置学校')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '打开使用引导' }));
    const reopened = await screen.findByRole('dialog', { name: '从学校自己的数据开始' });
    expect(within(reopened).getByRole('button', { name: /^经典流程 · 推荐/ })).toBeInTheDocument();
    expect(within(reopened).getByRole('button', { name: /现代工作台/ })).toBeInTheDocument();
    fireEvent.click(within(reopened).getByRole('button', { name: /^经典流程 · 推荐/ }));
    fireEvent.click(within(reopened).getByRole('button', { name: '关闭使用引导' }));
    expect(await screen.findByRole('navigation', { name: '经典排课步骤' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '经典流程' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '现代工作台' }));
    expect(await screen.findByRole('heading', { name: '基础数据' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '排课中心' }));
    expect(await screen.findByRole('heading', { name: '排课准备' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看缺失项' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '撤销上一步' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '深度优化' })).not.toBeInTheDocument();
    expect(screen.queryByText('排课准备度')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '基础数据' }));
    expect(await screen.findByRole('heading', { name: '基础数据' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新增班级' })).toBeInTheDocument();
    expect(screen.getByText('可选数据')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '完整维护' })).not.toBeInTheDocument();
  });

  it('批量导出默认合并为单个工作簿，并可切换五类子目录', () => {
    render(
      <ExportDialog
        templates={[]}
        currentContext={{ view: 'class', entityId: 'c-1' }}
        onClose={() => undefined}
        notify={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /一键导出全部/ }));
    const dialog = screen.getByRole('dialog', { name: '导出 Excel 课表' });
    expect(within(dialog).getByRole('radio', { name: /单个 Excel/ })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /省略无数据的课表类型/ })).not.toBeChecked();
    expect(within(dialog).getByLabelText('合并导出结构')).toBeInTheDocument();
    expect(within(dialog).getByText('所选目录 / 全部课表.xlsx')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('radio', { name: /分类目录/ }));
    expect(within(dialog).getByLabelText('批量导出目录结构')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('combobox')).toHaveLength(5);
    expect(within(dialog).getByRole('button', { name: /选择根目录并导出全部/ })).toBeInTheDocument();
  });

  it('导出完成后保留结果目录供确认', async () => {
    render(
      <ExportDialog
        templates={[]}
        currentContext={{ view: 'class', entityId: 'c-1' }}
        onClose={() => undefined}
        notify={() => undefined}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: '导出 Excel 课表' });
    fireEvent.click(within(dialog).getByRole('button', { name: /一键导出全部/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /选择目录并导出全部/ }));
    expect(await screen.findByText('课表导出完成')).toBeInTheDocument();
    expect(screen.getByText('课序批量导出/全部课表.xlsx')).toBeInTheDocument();
    expect(screen.getByText(/5 类课表已合并为 1 个 Excel 工作簿/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '在文件夹中查看' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '完成' })).toBeInTheDocument();
  });

  it('现代导入成功后明确引导设置条件并排课', async () => {
    const imported = structuredClone(mockBootstrap);
    vi.spyOn(api, 'validateImport').mockResolvedValueOnce({
      cancelled: false,
      fileName: '学校排课数据.xlsx',
      inferredClasses: [{ grade: '七年级', className: '七（1）班' }],
      rows: [{ status: 'passed', sheet: '课程与任课', row: 2, grade: '七年级', className: '七（1）班', subject: '语文', teacher: '刘老师', weeklyHours: 5, message: '-' }],
    });
    vi.spyOn(api, 'commitImport').mockResolvedValueOnce(imported);
    const continueAfterImport = vi.fn();

    render(<ImportWorkspace data={structuredClone(emptyBootstrap)} onDataChange={() => undefined} onOpenTemplates={() => undefined} onContinueAfterImport={continueAfterImport} notify={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /尚未选择文件/ }));
    expect(await screen.findByText('学校排课数据.xlsx')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认导入' }));
    expect(await screen.findByText('数据已经写入当前学期')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /设置条件并排课/ }));
    expect(continueAfterImport).toHaveBeenCalledWith(imported);
  });

  it('覆盖已有学期前展示新增修改删除差异并要求确认', async () => {
    vi.spyOn(api, 'validateImport').mockResolvedValueOnce({
      cancelled: false,
      fileName: '新学期.xlsx',
      inferredClasses: [{ grade: '七年级', className: '七（1）班' }],
      rows: [{ status: 'passed', sheet: '课程与任课', row: 5, grade: '七年级', className: '七（1）班', subject: '语文', teacher: '刘老师', weeklyHours: 5, message: '-' }],
      diff: {
        isInitialImport: false,
        summary: { added: 1, modified: 2, removed: 1, unchanged: 8 },
        groups: [{ entityType: 'assignment', label: '课程与任课', added: 1, modified: 1, removed: 1, unchanged: 8, items: [
          { action: 'added', entityType: 'assignment', name: '七（1）班 · 语文', detail: '刘老师 · 每周 5 节' },
          { action: 'modified', entityType: 'assignment', name: '七（1）班 · 数学', detail: '每周 4 节 → 每周 5 节' },
          { action: 'removed', entityType: 'assignment', name: '七（1）班 · 书法', detail: '王老师 · 每周 1 节' },
        ] }],
      },
    });
    vi.spyOn(api, 'commitImport').mockResolvedValueOnce(structuredClone(mockBootstrap));
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    render(<ImportWorkspace data={structuredClone(mockBootstrap)} onDataChange={() => undefined} onOpenTemplates={() => undefined} notify={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /尚未选择文件/ }));
    expect(await screen.findByLabelText('导入差异预览')).toBeInTheDocument();
    expect(screen.getByText('本次导入将如何变更')).toBeInTheDocument();
    const commit = screen.getByRole('button', { name: '确认覆盖并导入' });
    expect(commit).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /我已确认以上修改和删除项/ }));
    expect(commit).toBeEnabled();
    fireEvent.click(commit);
    expect(await screen.findByRole('button', { name: '已完成导入' })).toBeDisabled();
  });

  it('质量提醒可以生成合法调课建议并进入影响预览', async () => {
    const data = structuredClone(mockBootstrap);
    const source = data.entries.find((entry) => entry.teacherId === 't-wang')!;
    const target = data.entries.find((entry) => entry.classId === source.classId && entry.id !== source.id)!;
    const preview = {
      source,
      target,
      targetDay: target.day,
      targetPeriod: target.period,
      valid: true,
      reasons: [],
      impacts: [{ label: `${source.className}班级课表`, status: 'ok' as const, detail: '无冲突' }],
      qualityDelta: [{ label: '硬冲突', before: '0', after: '0' }],
    };
    vi.spyOn(api, 'swapSuggestions').mockResolvedValueOnce([{ id: 'suggestion-1', teacherId: 't-wang', teacherName: '王老师', reason: '减少王老师末节或不利课节', improvement: '教师均衡 +2', preview }]);

    render(<ScheduleWorkspace data={data} onDataChange={() => undefined} notify={() => undefined} onOpenImport={() => undefined} onDownloadTemplate={() => undefined} onUndo={async () => undefined} onRedo={async () => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /王老师 上午末节偏多/ }));
    expect(await screen.findByLabelText('合法调课建议')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /七（1）班 · 物理/ }));
    expect(await screen.findByRole('heading', { name: '预览调课影响' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认交换' })).toBeEnabled();
  });

  it('深度优化先展示多指标候选，确认后才替换当前课表', async () => {
    const current = structuredClone(mockBootstrap);
    current.classes = current.classes.filter((item) => item.id === 'c-701');
    current.periodConfig.byGrade = current.periodConfig.byGrade.filter((item) => item.grade === '七年级');
    const candidateQuality = { ...current.quality, softScore: 97, morningCoreRate: 98, teacherBalance: 89 };
    vi.spyOn(api, 'getBootstrap').mockResolvedValue(current);
    vi.spyOn(api, 'solve').mockResolvedValue({ status: 'optimal', entries: current.entries, quality: candidateQuality, beforeQuality: current.quality, candidate: true, messages: ['候选已生成'], elapsedMs: 1200 });
    const accept = vi.spyOn(api, 'acceptSolveCandidate').mockResolvedValue({ ...current, quality: candidateQuality });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /调整课表/ }));
    fireEvent.click(await screen.findByRole('button', { name: '深度优化' }));
    const dialog = await screen.findByRole('dialog', { name: '深度优化候选已生成' });
    expect(within(dialog).getByText(/下降的指标会用红色标出/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /采用优化候选/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /采用优化候选/ }));
    expect(accept).toHaveBeenCalledTimes(1);
  });

  it('重启后继续展示已持久化的深度优化候选', async () => {
    const current = structuredClone(mockBootstrap);
    current.pendingCandidate = {
      status: 'feasible',
      entries: current.entries,
      quality: { ...current.quality, softScore: 97 },
      beforeQuality: current.quality,
      candidate: true,
      messages: ['已恢复候选'],
      elapsedMs: 1200,
    };
    vi.spyOn(api, 'getBootstrap').mockResolvedValue(current);
    render(<App />);
    const dialog = await screen.findByRole('dialog', { name: '深度优化候选已生成' });
    expect(within(dialog).getByText(/关闭软件后也可继续比较/)).toBeInTheDocument();
  });

  it('自动保护点恢复前展示完整影响范围', async () => {
    const data = structuredClone(mockBootstrap);
    const restore = vi.spyOn(api, 'restoreRecoveryPoint').mockResolvedValue(data);
    render(<SettingsWorkspace data={data} onDataChange={() => undefined} notify={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /重新自动排课前/ }));
    const dialog = screen.getByRole('dialog', { name: '确认恢复自动保护点' });
    expect(within(dialog).getByText('课表节数')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /确认恢复/ }));
    expect(restore).toHaveBeenCalledWith('recovery-demo');
  });
});
