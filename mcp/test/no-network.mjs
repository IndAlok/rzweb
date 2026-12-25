// loaded into a server under test: every way out of the process fails and leaves a line behind.
import { appendFileSync } from 'node:fs';
import dgram from 'node:dgram';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';

const { RZWEB_NETWORK_LOG: log } = process.env;
const refuse = name => () => {
  appendFileSync(log, name + '\n');
  throw new Error('network use: ' + name);
};
for (const [module, names] of [[net, ['connect', 'createConnection', 'createServer']], [tls, ['connect']],
  [dns, ['lookup', 'resolve']], [dns.promises, ['lookup', 'resolve']], [dgram, ['createSocket']]])
  for (const name of names) module[name] = refuse(name);
net.Socket.prototype.connect = refuse('socket');
net.Server.prototype.listen = refuse('listen');
globalThis.fetch = refuse('fetch');
syncBuiltinESMExports();
appendFileSync(log, 'guarded\n');
