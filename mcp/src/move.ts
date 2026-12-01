import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { ToolError } from './toolError.js';

// windows errors while another program, such as a virus scanner, has the file open.
export const isHeld = (error: unknown) => process.platform === 'win32' && error instanceof Error && 'code' in error &&
  ['EPERM', 'EACCES', 'EBUSY'].includes(String(error.code));

export async function move(from: string, to: string, wait = 5000): Promise<void> {
  for (const end = Date.now() + wait; ; await delay(20)) {
    try {
      return await fs.rename(from, to);
    } catch (error) {
      if (!isHeld(error) || Date.now() > end) throw error;
    }
  }
}

// windows reserves device names, and text after a colon goes to a hidden stream.
export function checkFileName(name: string, platform = process.platform) {
  if (platform !== 'win32') return;
  const [sign] = /[<>:"/\\|?*\p{Cc}]|[. ]$/u.exec(name) ?? [];
  const device = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i.exec(name)?.[0];
  if (sign || device) throw new ToolError('invalid-path', `Windows does not allow ${device ? `the name ${device}` : `${JSON.stringify(sign)} here`} in the name of a file. Choose another one than ${name}.`);
}
