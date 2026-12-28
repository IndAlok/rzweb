import type { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';

type Cell = { width: number; height: number };
type Core = { _core: { _renderService: { dimensions: { css: { cell: Cell }; device: { cell: Cell } } } } };

// xterm rounds cell width by the current column count, so a box could fit a column less after being narrow.
// device pixel sizes are not rounded.
export class SteadyFit extends FitAddon {
  private terminal: Terminal | null = null;

  activate(terminal: Terminal) {
    this.terminal = terminal;
    super.activate(terminal);
  }

  proposeDimensions() {
    if (!this.terminal) return undefined;
    const { css, device } = (this.terminal as unknown as Core)._core._renderService.dimensions;
    const rounded = css.cell;
    css.cell = { width: device.cell.width / devicePixelRatio, height: device.cell.height / devicePixelRatio };
    try {
      return super.proposeDimensions();
    } finally {
      css.cell = rounded;
    }
  }
}
