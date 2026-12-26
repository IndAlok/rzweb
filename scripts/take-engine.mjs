// the weekly step of .github/workflows/newest-engine.yml.
// take-engine.mjs look : prints the engine that rzwasi published last as manifest= and commit=, nothing when engine.json names it already.
// take-engine.mjs take <manifest> <commit> : writes it into engine.json.
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export async function newer(pin, request = fetch) {
  if (!pin.manifest) return { reason: 'engine.json names no engine yet. The first one is entered by hand.' };
  const place = `${pin.url}/newest.json`;
  const response = await request(place, { redirect: 'error', cache: 'no-store' });
  if (response.status === 404) return { reason: `${place} does not exist yet.` };
  if (!response.ok) throw new Error(`${place} answered with HTTP ${response.status}.`);
  const { manifest, commit } = await response.json();
  if (!/^[0-9a-f]{64}$/.test(manifest) || !/^[0-9a-f]{40}$/.test(commit)) throw new Error(`${place} names no engine.`);
  if (manifest === pin.manifest) return { reason: 'The page has the newest engine.' };
  return { manifest, commit };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = new URL('../engine.json', import.meta.url);
  const pin = JSON.parse(await readFile(file, 'utf8'));
  const [what, manifest, commit] = process.argv.slice(2);
  if (what === 'take') {
    await writeFile(file, JSON.stringify({ ...pin, manifest, commit }, null, 2) + '\n');
  } else {
    // a host that is away is no fault of anybody. the next week asks again.
    const found = await newer(pin).catch(error => ({ reason: `The newest engine could not be read: ${error.message}` }));
    console.log(found.reason ?? `manifest=${found.manifest}\ncommit=${found.commit}`);
    if (found.reason && process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, found.reason + '\n');
    if (!found.reason && process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `manifest=${found.manifest}\ncommit=${found.commit}\n`);
  }
}
