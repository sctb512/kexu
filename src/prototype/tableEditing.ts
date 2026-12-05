export function parseClipboard(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"' && (quoted || value === '')) {
      if (quoted && text[index + 1] === '"') { value += '"'; index += 1; }
      else quoted = !quoted;
    } else if (!quoted && (char === '\t' || char === '\n' || char === '\r')) {
      row.push(value);
      value = '';
      if (char !== '\t') {
        rows.push(row);
        row = [];
        if (char === '\r' && text[index + 1] === '\n') index += 1;
      }
    } else value += char;
  }
  row.push(value);
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

export function pasteRectangle(rows: (string | number)[][], text: string, startRow: number, startColumn: number, width: number, targetRows?: number[]) {
  const pasted = parseClipboard(text);
  if (!pasted.length || pasted.some(row => startColumn + row.length > width)) {
    throw new Error('粘贴内容超出表格列数，请从对应的第一列开始。');
  }
  if (targetRows && pasted.length > targetRows.length) {
    throw new Error('粘贴行数超过当前筛选结果，请减少行数或先清除筛选。');
  }
  const next = rows.map(row => Array.from({ length: width }, (_, index) => row[index] ?? ''));
  pasted.forEach((row, offset) => {
    const target = targetRows ? targetRows[offset] : startRow + offset;
    next[target] ??= Array.from({ length: width }, () => '');
    row.forEach((value, column) => { next[target][startColumn + column] = value; });
  });
  return next;
}
