import { parseClipboard, pasteRectangle } from '../prototype/tableEditing';
import { describe, expect, it } from 'vitest';
import { parsePastedRows } from '../lib/paste';

describe('Excel 粘贴解析', () => {
  it('自动忽略班级表头并保留原始 Excel 行号', () => {
    const result = parsePastedRows(
      '年级\t班级代码\t班级名称\t班主任\t默认教室\n七年级\tC701\t七（1）班\t刘老师\t701教室',
      ['年级', '班级代码', '班级名称', '班主任', '默认教室'],
    );
    expect(result.skippedHeader).toBe(true);
    expect(result.rows).toEqual([{ cells: ['七年级', 'C701', '七（1）班', '刘老师', '701教室'], rowNumber: 2 }]);
  });

  it('没有表头时不会丢弃首条数据', () => {
    const result = parsePastedRows('七年级,C701,七（1）班', ['年级', '班级代码', '班级名称']);
    expect(result.skippedHeader).toBe(false);
    expect(result.rows[0].rowNumber).toBe(1);
  });
});

describe('工作台表格粘贴', () => {
  it('保留 Excel 单元格内的逗号、换行和引号', () => {
    expect(parseClipboard('七年级\t"备注,第一行\n第二行 ""引用"""\r\n八年级\t数学\r\n')).toEqual([
      ['七年级', '备注,第一行\n第二行 "引用"'], ['八年级', '数学'],
    ]);
  });
  it('从目标单元格扩展多行并阻止超出列数', () => {
    const source = [['七年级', '语文', '刘老师']];
    expect(pasteRectangle(source, '数学\t王老师\n英语\t陈老师', 0, 1, 3)).toEqual([
      ['七年级', '数学', '王老师'], ['', '英语', '陈老师'],
    ]);
    expect(source).toEqual([['七年级', '语文', '刘老师']]);
    expect(() => pasteRectangle(source, '数学\t王老师', 0, 2, 3)).toThrow('超出');
  });
});

it('筛选后的粘贴只修改可见行并阻止越界', () => {
  const rows = [['语文', '甲'], ['数学', '乙'], ['语文', '丙']];
  expect(pasteRectangle(rows, '王老师\n陈老师', 0, 1, 2, [0, 2])).toEqual([
    ['语文', '王老师'], ['数学', '乙'], ['语文', '陈老师'],
  ]);
  expect(() => pasteRectangle(rows, '甲\n乙\n丙', 0, 1, 2, [0, 2])).toThrow('筛选结果');
});
