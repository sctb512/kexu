import fs from 'node:fs/promises';
import path from 'node:path';
import { SpreadsheetFile, Workbook } from '/Users/bintang/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/@oai/artifact-tool/dist/artifact_tool.mjs';

const outputPath = process.argv[2] ?? path.resolve('electron/assets/课序排课数据模板.xlsx');
const previewDir = process.argv[3] ?? '';
const workbook = Workbook.create();
const colors = {
  navy: '#173B57', blue: '#2375A8', paleBlue: '#EAF4FA', paleGold: '#FFF6DE',
  gold: '#D9A441', text: '#20313D', muted: '#5D7180', line: '#D6E1E8', white: '#FFFFFF',
};

function titleBand(sheet, range, text) {
  sheet.getRange(range).merge();
  sheet.getRange(range).values = [[text]];
  sheet.getRange(range).format = { fill: colors.navy, font: { bold: true, color: colors.white, size: 18 }, horizontalAlignment: 'center', verticalAlignment: 'center' };
  sheet.getRange(range).format.rowHeight = 34;
}
function noteBand(sheet, range, text) {
  sheet.getRange(range).merge();
  sheet.getRange(range).values = [[text]];
  sheet.getRange(range).format = { fill: colors.paleBlue, font: { color: colors.text, size: 10 }, wrapText: true, verticalAlignment: 'center' };
  sheet.getRange(range).format.rowHeight = 42;
}
function sectionBand(sheet, range, text) {
  sheet.getRange(range).merge();
  sheet.getRange(range).values = [[text]];
  sheet.getRange(range).format = { fill: colors.blue, font: { bold: true, color: colors.white, size: 11 }, verticalAlignment: 'center' };
  sheet.getRange(range).format.rowHeight = 24;
}
function headerStyle(range) {
  range.format = { fill: colors.paleBlue, font: { bold: true, color: colors.navy }, horizontalAlignment: 'center', verticalAlignment: 'center', wrapText: true, borders: { bottom: { style: 'medium', color: colors.blue } } };
  range.format.rowHeight = 26;
}
function dataBlockStyle(range) {
  range.format = { font: { color: colors.text, size: 10 }, verticalAlignment: 'center', borders: { insideHorizontal: { style: 'thin', color: colors.line }, bottom: { style: 'thin', color: colors.line } } };
}

const settings = workbook.worksheets.add('学期设置');
settings.showGridLines = false;
titleBand(settings, 'A1:I1', '课序排课数据模板');
noteBand(settings, 'A2:I2', '只需填写两张工作表。请按顺序填写：学校与学期 → 各年级每天课节数 → 每日作息基础 → 课前与课间安排；黄色单元格为填写区域。');

sectionBand(settings, 'A4:C4', '学校与学期');
settings.getRange('A5:C5').values = [['字段', '填写内容', '说明']];
headerStyle(settings.getRange('A5:C5'));
settings.getRange('A6:C8').values = [
  ['学校名称', '示例学校', '显示在排课界面和导出课表中'],
  ['课表抬头名称', '示例学校课程表', '可填写学校正式使用的课表标题'],
  ['学期', '2026年秋季学期', '用于课表抬头和版本区分'],
];
dataBlockStyle(settings.getRange('A6:C8'));
settings.getRange('B6:B8').format.fill = colors.paleGold;

sectionBand(settings, 'A10:D10', '各年级每天课节数');
settings.getRange('A11:D11').values = [['年级', '上午节数', '下午节数', '说明']];
headerStyle(settings.getRange('A11:D11'));
settings.getRange('A12:D12').values = [['示例年级', 4, 3, '每个实际年级单独一行；上午、下午分别为 0–8 节，每日合计 1–12 节']];
dataBlockStyle(settings.getRange('A12:D22'));
settings.getRange('A12:C22').format.fill = colors.paleGold;
settings.getRange('B12:C22').dataValidation = { rule: { type: 'whole', operator: 'between', formula1: 0, formula2: 8 } };

sectionBand(settings, 'A24:C24', '每日作息基础');
settings.getRange('A25:C25').values = [['字段', '填写内容', '说明']];
headerStyle(settings.getRange('A25:C25'));
settings.getRange('A26:C28').values = [
  ['每节课分钟', 40, '用于计算每节课结束时间'],
  ['上午第一节正式开始', 490 / 1440, '第一节前的安排向前倒推，不改变本时间'],
  ['下午第一节正式开始', 815 / 1440, '第一节前的安排向前倒推，不改变本时间'],
];
dataBlockStyle(settings.getRange('A26:C28'));
settings.getRange('B26:B28').format.fill = colors.paleGold;
settings.getRange('B26').dataValidation = { rule: { type: 'whole', operator: 'between', formula1: 20, formula2: 90 } };
settings.getRange('B27:B28').format.numberFormat = 'hh:mm';

sectionBand(settings, 'A30:D30', '课前与课间安排（可多行）');
settings.getRange('A31:D31').values = [['添加在', '时长（分钟）', '名称/备注', '填写说明']];
headerStyle(settings.getRange('A31:D31'));
settings.getRange('A32:D38').values = [
  ['上午第1节前', 10, '预备', '08:00–08:10，不改变第一节正式开始时间'],
  ['上午第2节前', 15, '眼保健操', '即上午第一节下课后的休息时间'],
  ['上午第3节前', 30, '大课间', '可按学校实际删除或调整'],
  ['上午第4节前', 15, '课间休息', '普通课间'],
  ['下午第1节前', 10, '预备', '13:25–13:35，不改变第一节正式开始时间'],
  ['下午第2节前', 15, '眼保健操', '即下午第一节下课后的休息时间'],
  ['下午第3节前', 15, '课间休息', '普通课间'],
];
dataBlockStyle(settings.getRange('A32:D50'));
settings.getRange('A32:C50').format.fill = colors.paleGold;
settings.getRange('A32:A50').dataValidation = { rule: { type: 'list', formula1: "='学期设置'!$E$6:$E$21" } };
settings.getRange('B32:B50').dataValidation = { rule: { type: 'whole', operator: 'between', formula1: 1, formula2: 120 } };

sectionBand(settings, 'E4:I4', '有效课节与时间预览');
settings.getRange('E5:I5').values = [['可选位置', '时段', '正式开始', '正式结束', '课前/课间']];
headerStyle(settings.getRange('E5:I5'));
settings.getRange('E6:E13').formulas = Array.from({ length: 8 }, (_, index) => [`=IF(MAX($B$12:$B$22)>=${index + 1},"上午第${index + 1}节前","")`]);
settings.getRange('E14:E21').formulas = Array.from({ length: 8 }, (_, index) => [`=IF(MAX($C$12:$C$22)>=${index + 1},"下午第${index + 1}节前","")`]);
settings.getRange('F6:F13').formulas = Array.from({ length: 8 }, (_, index) => [`=IF(E${index + 6}="","","上午")`]);
settings.getRange('F14:F21').formulas = Array.from({ length: 8 }, (_, index) => [`=IF(E${index + 14}="","","下午")`]);
settings.getRange('G6:H13').formulas = Array.from({ length: 8 }, (_, index) => {
  const row = index + 6;
  if (index === 0) return [`=IF(E${row}="","",$B$27)`, `=IF(G${row}="","",G${row}+$B$26/1440)`];
  return [`=IF(E${row}="","",H${row - 1}+SUMIF($A$32:$A$50,E${row},$B$32:$B$50)/1440)`, `=IF(G${row}="","",G${row}+$B$26/1440)`];
});
settings.getRange('G14:H21').formulas = Array.from({ length: 8 }, (_, index) => {
  const row = index + 14;
  if (index === 0) return [`=IF(E${row}="","",$B$28)`, `=IF(G${row}="","",G${row}+$B$26/1440)`];
  return [`=IF(E${row}="","",H${row - 1}+SUMIF($A$32:$A$50,E${row},$B$32:$B$50)/1440)`, `=IF(G${row}="","",G${row}+$B$26/1440)`];
});
settings.getRange('I6:I21').formulas = Array.from({ length: 16 }, (_, index) => { const row = index + 6; return [`=IF(E${row}="","",SUMIF($A$32:$A$50,E${row},$B$32:$B$50)&" 分钟")`]; });
settings.getRange('G6:H21').format.numberFormat = 'hh:mm';
dataBlockStyle(settings.getRange('E6:I21'));
settings.getRange('E23:I27').merge(true);
settings.getRange('E23:I27').values = [
  ['填写说明：教室不是导入排课的必填信息，本模板默认不包含教室。'],
  ['班级由“课程与任课”中的年级 + 班级名称自动识别，不再填写班级数量或单独班级表。'],
  ['可选位置由各年级上午、下午节数的最大值生成；安排只对拥有该课节的年级生效。'],
  ['第1节前的安排向开始时间之前倒推；第2节前等同于第1节下课后的休息。'],
  ['同一课节前可以填写多行，时长会累加；名称/备注会进入作息与导出时间说明。'],
];
settings.getRange('E23:I27').format = { fill: colors.paleBlue, font: { color: colors.muted, size: 10 }, wrapText: true, verticalAlignment: 'center', borders: { left: { style: 'medium', color: colors.gold } } };
settings.getRange('E23:I27').format.rowHeight = 30;

settings.getRange('A1:I50').format.font.name = 'Microsoft YaHei';
settings.getRange('A:A').format.columnWidth = 22;
settings.getRange('B:B').format.columnWidth = 24;
settings.getRange('C:C').format.columnWidth = 38;
settings.getRange('D:D').format.columnWidth = 28;
settings.getRange('E:E').format.columnWidth = 15;
settings.getRange('F:F').format.columnWidth = 11;
settings.getRange('G:H').format.columnWidth = 14;
settings.getRange('I:I').format.columnWidth = 11;
settings.freezePanes.freezeRows(2);

const courses = workbook.worksheets.add('课程与任课');
courses.showGridLines = false;
titleBand(courses, 'A1:G1', '课程与任课');
noteBand(courses, 'A2:G2', '每行表示一个班级的一门课程。无需任何代码；只有学校存在同名教师时，才填写“同名教师标识”，同一教师的所有行保持一致。');
courses.getRange('A4:G4').values = [['年级', '班级名称', '科目', '每周课时', '教师姓名', '同名教师标识（选填）', '教师不可排时段（选填）']];
headerStyle(courses.getRange('A4:G4'));
courses.getRange('A5:G6').values = [
  ['示例年级', '示例年级1班', '语文', 5, '刘老师', '', '周二:1;周五:7'],
  ['示例年级', '示例年级2班', '语文', 5, '陈老师', '', ''],
];
dataBlockStyle(courses.getRange('A5:G200'));
courses.getRange('A5:G200').format.fill = colors.paleGold;
courses.getRange('D5:D200').dataValidation = { rule: { type: 'whole', operator: 'between', formula1: 1, formula2: 20 } };
courses.getRange('A1:G200').format.font.name = 'Microsoft YaHei';
courses.getRange('A:A').format.columnWidth = 16;
courses.getRange('B:B').format.columnWidth = 20;
courses.getRange('C:C').format.columnWidth = 16;
courses.getRange('D:D').format.columnWidth = 14;
courses.getRange('E:E').format.columnWidth = 18;
courses.getRange('F:F').format.columnWidth = 20;
courses.getRange('G:G').format.columnWidth = 30;
courses.freezePanes.freezeRows(4);

const checks = [];
checks.push((await workbook.inspect({ kind: 'sheet', include: 'id,name', maxChars: 3000 })).ndjson);
checks.push((await workbook.inspect({ kind: 'table', sheetId: '学期设置', range: 'A1:I50', include: 'values,formulas', tableMaxRows: 50, tableMaxCols: 9, maxChars: 10000 })).ndjson);
checks.push((await workbook.inspect({ kind: 'table', sheetId: '课程与任课', range: 'A1:G8', include: 'values,formulas', tableMaxRows: 8, tableMaxCols: 7, maxChars: 5000 })).ndjson);
checks.push((await workbook.inspect({ kind: 'match', searchTerm: '#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A', options: { useRegex: true, maxResults: 100 }, summary: 'final formula error scan' })).ndjson);

await fs.mkdir(path.dirname(outputPath), { recursive: true });
const output = await SpreadsheetFile.exportXlsx(workbook);
await output.save(outputPath);
if (previewDir) {
  await fs.mkdir(previewDir, { recursive: true });
  for (const name of ['学期设置', '课程与任课']) {
    const preview = await workbook.render({ sheetName: name, autoCrop: 'all', scale: 1.2, format: 'png' });
    await fs.writeFile(path.join(previewDir, `${name}.png`), new Uint8Array(await preview.arrayBuffer()));
  }
}
process.stdout.write(JSON.stringify({ outputPath, sheets: ['学期设置', '课程与任课'], verified: checks.every(Boolean) }, null, 2));
