import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { CliError } from './errors';
import type { Profile } from './config';

const service = 'com.cognelis.jira-cli';

export function accountFor(path: string, name: string, p: Profile): string {
  return createHash('sha256').update(JSON.stringify([path, name, p.baseUrl, p.auth, p.username, p.keychainId ?? p.managedFileId])).digest('hex');
}

// security -i splits lines at 4096 bytes. Pass longer values to Security.framework on stdin.
const writeLongSecret = `ObjC.import("Security")
function run([service, account]) {
  const key = ObjC.castRefToObject
  const item = $.NSMutableDictionary.alloc.init
  item.setObjectForKey(key($.kSecClassGenericPassword), key($.kSecClass))
  item.setObjectForKey($(service), key($.kSecAttrService))
  item.setObjectForKey($(account), key($.kSecAttrAccount))
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  item.setObjectForKey(data, key($.kSecValueData))
  if ($.SecItemAdd(item, Ref()) !== 0) throw Error("Keychain write failed")
}`;

function security(args: string[], input?: string, allowMissing = false, program = '/usr/bin/security'): string {
  if (process.platform !== 'darwin') throw new CliError('KEYCHAIN_UNAVAILABLE', 'This profile requires macOS Keychain.', 3);
  const result = spawnSync(program, args, { input, encoding: 'utf8', stdio: 'pipe', timeout: 60000 });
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
    if (line.length < 4096) security(['-i'], line);
    else security(['-l', 'JavaScript', '-e', writeLongSecret, '--', service, account], token, false, '/usr/bin/osascript');
  },
  remove(account: string): void {
    security(['delete-generic-password', '-s', service, '-a', account], undefined, true);
  },
};
