import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { CliError } from './errors';
import type { Profile } from './config';

const service = 'com.cognelis.jira-cli';

export function accountFor(path: string, name: string, p: Profile): string {
  return createHash('sha256').update(JSON.stringify([path, name, p.baseUrl, p.auth, p.username, p.keychainId])).digest('hex');
}

function security(args: string[], input?: string, allowMissing = false): string {
  if (process.platform !== 'darwin') throw new CliError('KEYCHAIN_UNAVAILABLE', 'This profile requires macOS Keychain.', 3);
  const result = spawnSync('/usr/bin/security', args, { input, encoding: 'utf8', stdio: 'pipe', timeout: 60000 });
  if (allowMissing && result.status === 44) return '';
  if (result.status !== 0) throw new CliError('KEYCHAIN_ERROR', 'macOS Keychain operation failed.', 3,
    'Unlock the login keychain and allow access. If the entry was removed, run jira-cli init again.');
  return result.stdout.replace(/\n$/, '');
}

export const keychain = {
  read(account: string): string {
    return security(['find-generic-password', '-s', service, '-a', account, '-w']);
  },
  write(account: string, token: string): void {
    // security -i accepts one 4096-byte command line. Hex keeps the secret out of argv and its command grammar.
    const line = `add-generic-password -s ${service} -a ${account} -X ${Buffer.from(token).toString('hex')}\n`;
    if (line.length >= 4096) throw new CliError('INVALID_CREDENTIAL', 'Token exceeds the macOS security input limit.', 3);
    security(['-i'], line);
  },
  remove(account: string): void {
    security(['delete-generic-password', '-s', service, '-a', account], undefined, true);
  },
};

export function retireKeychainEntry(path: string, name: string, previous?: Profile): void {
  if (!previous?.keychainId) return;
  try { keychain.remove(accountFor(path, name, previous)); }
  catch { throw new CliError('KEYCHAIN_CLEANUP', 'Profile saved, but its previous Keychain entry could not be removed.', 3); }
}
