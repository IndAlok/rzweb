import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export async function alteredBuild(source, folder, script, stylesheet = text => text, policy) {
  const [from, to] = [resolve(source), resolve(folder)];
  await rm(to, { recursive: true, force: true });
  await mkdir(to, { recursive: true });
  const digests = {};
  for (const entry of await readdir(from, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const path = join(entry.parentPath ?? entry.path, entry.name);
    const name = path.slice(from.length + 1);
    const target = join(to, name);
    await mkdir(dirname(target), { recursive: true });
    const change = name.endsWith('.css') ? stylesheet
      : name.endsWith('.html') ? text => (policy?.(text) ?? text).replace(/<head>/i, found => `${found}<script nonce="suite">${script}</script>`)
        : /^(assets\/\w+\.worker-.*|offline)\.js$/.test(name) ? text => script + text
          // an extension frame has its own policy.
          : name.endsWith('.js') ? policy : undefined;
    if (!change) await symlink(path, target);
    else {
      const text = change(await readFile(path, 'utf8'));
      await writeFile(target, text);
      digests[name] = createHash('sha256').update(text).digest('hex');
    }
  }
  // the offline worker refuses a file with an unknown digest.
  const worker = await readFile(join(to, 'offline.js'), 'utf8');
  const [, base] = /src="([^"]*)register-offline\.js"/.exec(await readFile(join(to, 'index.html'), 'utf8'));
  await writeFile(join(to, 'offline.js'), worker.replace(/^const resources = (.*);$/m, (_, listed) => {
    const resources = JSON.parse(listed);
    for (const [name, digest] of Object.entries(digests)) if (base + name in resources) resources[base + name] = digest;
    return `const resources = ${JSON.stringify(resources)};`;
  }));
}
