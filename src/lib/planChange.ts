import type { BootstrapData } from '../types';

export function confirmScheduleInvalidation(data: BootstrapData, action: string): boolean {
  if (!data.entries.length) return true;
  return window.confirm(`当前已有排课草稿。${action}会清空现有课表并需要重新自动排课，是否继续？`);
}
