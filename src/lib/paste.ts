export interface PastedRow {
  cells: string[];
  rowNumber: number;
}

const normalize = (value: string) => value.replace(/^\uFEFF/, '').trim().replace(/\s+/g, '');

export function parsePastedRows(text: string, expectedHeaders: string[]): { rows: PastedRow[]; skippedHeader: boolean } {
  const rows = text
    .split(/\r?\n/)
    .map((line, index) => ({
      cells: line.split(/\t|,/).map((cell) => cell.trim()),
      rowNumber: index + 1,
    }))
    .filter((row) => row.cells.some(Boolean));
  if (!rows.length) return { rows: [], skippedHeader: false };

  const expected = new Set(expectedHeaders.map(normalize));
  const headerMatches = rows[0].cells.filter((cell) => expected.has(normalize(cell))).length;
  const skippedHeader = headerMatches >= Math.min(2, expected.size);
  return { rows: skippedHeader ? rows.slice(1) : rows, skippedHeader };
}
