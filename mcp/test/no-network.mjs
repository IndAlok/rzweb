// loaded into a server under test: every way out of the process fails and leaves a line behind. a hosted server may listen.
import { appendFileSync } from 'node:fs';
import dgram from 'node:dgram';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';

const { RZWEB_NETWORK_LOG: log, RZWEB_NETWORK_LISTEN: listens } = process.env;
const untouched = { ...dns };
const refuse = name => () => {
  appendFileSync(log, name + '\n');
  throw new Error('network use: ' + name);
};
for (const [module, names] of [[net, ['connect', 'createConnection', ...listens ? [] : ['createServer']]], [tls, ['connect']],
  [dns, ['lookup', 'resolve']], [dns.promises, ['lookup', 'resolve']], [dgram, ['createSocket']]])
  for (const name of names) module[name] = refuse(name);
net.Socket.prototype.connect = refuse('socket');
if (!listens) net.Server.prototype.listen = refuse('listen');
globalThis.fetch = refuse('fetch');
// a server looks up its own address, which is a number.
if (listens) {
  const { lookup } = untouched;
  dns.lookup = (name, ...rest) => name === '127.0.0.1' ? lookup(name, ...rest) : refuse('lookup')();
}
syncBuiltinESMExports();
appendFileSync(log, 'guarded\n');
