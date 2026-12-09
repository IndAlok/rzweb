import { lookup } from 'node:dns/promises';
import { BlockList, isIPv6 } from 'node:net';
import { ToolError } from './toolError.js';

const inner = new BlockList();
for (const range of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.168.0.0/16', '198.18.0.0/15', '224.0.0.0/3', '::/127', '2001::/32', 'fc00::/7', 'fe80::/10', 'ff00::/8']) {
  const [net, bits] = range.split('/');
  if (isIPv6(net)) {
    inner.addSubnet(net, Number(bits), 'ipv6');
    continue;
  }
  inner.addSubnet(net, Number(bits), 'ipv4');
  for (const prefix of ['64:ff9b::', '64:ff9b:1::']) inner.addSubnet(prefix + net, 96 + Number(bits), 'ipv6');
  const [a, b, c, d] = net.split('.').map(Number);
  inner.addSubnet(`2002:${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}::`, 16 + Number(bits), 'ipv6');
}
// the rest of nat64's local prefix can hold the ipv4 address elsewhere.
for (let bit = 48; bit < 96; bit++) {
  const groups = [0x64, 0xff9b, 1, 0, 0, 0, 0, 0];
  groups[bit >> 4] = 0x8000 >> bit % 16;
  inner.addSubnet(groups.map(group => group.toString(16)).join(':'), bit + 1, 'ipv6');
}

// an unresolvable name fails at fetch, with a better reason.
async function isInner({ hostname }: URL) {
  const found = await lookup(hostname.replace(/^\[|\]$/g, ''), { all: true }).catch(() => []);
  return found.some(({ address, family }) => inner.check(address, family === 6 ? 'ipv6' : 'ipv4'));
}

// for untrusted addresses: redirects cannot downgrade to http or reach the local network.
export const outsideFetch: typeof fetch = async (input, init) => {
  const first = new URL(input as string | URL);
  let at = first;
  for (let step = 0; step < 5; step++) {
    const response = await fetch(at, { ...init, redirect: 'manual' });
    const target = [301, 302, 303, 307, 308].includes(response.status) && response.headers.get('location');
    if (!target) return response;
    await response.body?.cancel();
    const next = URL.parse(target, at);
    const refuse = (why: string) => new ToolError('unavailable', `${at.host} sends on to ${next?.host || 'a damaged address'}. RzWeb does not follow, because ${why}.`);
    if (!next || !/^https?:$/.test(next.protocol)) throw refuse('this is no address of a web server');
    if (at.protocol === 'https:' && next.protocol === 'http:') throw refuse('the way there is not encrypted');
    if (await isInner(next) && !await isInner(first)) throw refuse('it lies in your own network');
    at = next;
  }
  throw new ToolError('unavailable', `${first.host} sends on again and again. Try again later, or ask another server.`);
};
