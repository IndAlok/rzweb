import type { Terminal } from '@xterm/xterm';

export interface Cell {
  row: number;
  column: number;
}

// xterm has no public function for the width of a character.
export const charWidth = (term: Terminal) => {
  const { unicodeService } = (term as unknown as { _core: { unicodeService: { wcwidth(code: number): number } } })._core;
  return (char: string) => unicodeService.wcwidth(char.codePointAt(0)!);
};

// the cell after the text, counted from the cell where it starts. a full row continues on the next.
export function endCell(text: string, columns: number, width: (char: string) => number): Cell {
  let row = 0;
  let column = 0;
  for (const char of text) {
    const cells = char === '\n' ? Infinity : width(char);
    if (column + cells > columns) {
      row++;
      column = 0;
    }
    if (char !== '\n') column += cells;
  }
  return column < columns ? { row, column } : { row: row + 1, column: 0 };
}

export function moveCursor(from: Cell, to: Cell) {
  const rows = to.row - from.row;
  return (rows ? `\x1b[${Math.abs(rows)}${rows < 0 ? 'A' : 'B'}` : '') + '\r' + (to.column ? `\x1b[${to.column}C` : '');
}
