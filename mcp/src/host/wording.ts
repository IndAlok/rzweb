import type { Wording } from '../server.js';

export const hostedWording = (address: string, idleDays: number): Wording => ({
  about: 'This is a shared server. It cannot see the disk of its clients: files get here with file_upload_link and leave with file_download_link, '
    + `and a path is the name of such a file. After ${idleDays} days without use everything of an account is deleted. `
    + 'What the tools return goes to the client, and with a hosted model on to its provider.',
  source: 'a file of this account, given by its name',
  target: 'a file of this account',
  right: name => name === 'write' ? 'write access' : 'command access',
  grant: name => `The owner of the account can turn on ${name === 'write' ? 'changes' : 'commands'} at ${address}/account.`,
});
