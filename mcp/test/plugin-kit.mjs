import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openZip } from '../dist/containers/zip.js';

export async function fromKit(name) {
  const data = await readFile(join(process.env.RZWEB_WASM_DIR, 'plugin-kit.zip'));
  const kit = openZip({ size: data.length, read: (at, target) => target.set(data.subarray(at, at + target.length)) });
  const member = [...kit.members()].find(entry => entry?.name === name);
  return Buffer.concat([...kit.open(member).unpack()].filter(Boolean));
}

// its init never comes back: for (volatile int i = 0;; i++);
export const endless = Buffer.from('AGFzbQEAAAAADwhkeWxpbmsuMAEEWAICAAEpBWACf38Bf2AQfn5+fn5+fn5+fn5+fn5+fgF+YAAAYAF/AGADf39/AX8CoQEHA2Vudh5yel9jb3JlX3BsdWdp' +
  'bl9jbWRfZGVzY19yZW1vdmUAAANlbnYEZnJlZQADA2Vudg9fX3N0YWNrX3BvaW50ZXIDfwEDZW52DV9fbWVtb3J5X2Jhc2UDfwADZW52DF9fdGFibGVfYmFz' +
  'ZQN/AANlbnYGbWVtb3J5AgABA2VudhlfX2luZGlyZWN0X2Z1bmN0aW9uX3RhYmxlAXAAAgMIBwICAAAEAQEGBwF/AEHIAAsHTQQRX193YXNtX2NhbGxfY3Rv' +
  'cnMAAhhfX3dhc21fYXBwbHlfZGF0YV9yZWxvY3MAAwxyaXppbl9wbHVnaW4DAwtkeW5DYWxsX2lpaQAGCQgBACMCCwIHCArrAQcDAAELWQAjASMBNgIoIwEj' +
  'AUEIajYCLCMBIwFBGWo2AjAjASMBQRZqNgI0IwEjAUEdajYCOCMBIwI2AjwjAUFAayMCQQFqNgIAIwEjAUEoajYCTCMBIwFBIWo2AlALIQAjAEEQayIAQQA2' +
  'AgwDQCAAIAAoAgxBAWo2AgwMAAsACyYAIAAgASgCABAAGiAAIAEoAgQQABogACABKAIIEAAaIAEQAUEBCyoAIAGtIAKtQgBCAEIAQgBCAEIAQgBCAEIAQgBC' +
  'AEIAQgBCACAAEQEApwsLACAApyABpxAErQsLACAApyABpxAFrQsLXgEAIwELWGVuZGxlc3MAQ291bnRzIGJsb2NrcwBtZQBNSVQAMC4zADAuMTAuMAAAAAAA' +
  'CAAAABkAAAAWAAAAHQAAAAAAAAABAAAAAAAAAA4AAAAoAAAAIQAAAAAAAAA=', 'base64');
