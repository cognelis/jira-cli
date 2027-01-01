import { constants } from 'node:fs';
import { lstat, mkdir, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { accountFor, keychain } from './keychain';
import { CliError } from './errors';
import type { Profile } from './config';

export type CredentialStore = 'keychain' | 'security' | 'file';
export type Binding = {name: string; profile: Profile};

export function parseStore(value: unknown): CredentialStore {
  if (value !== 'file' && value !== 'keychain' && value !== 'security') throw new CliError('INVALID_ARGUMENT', 'Expected credential-store keychain, security or file.');
  if (value === 'security' && process.platform !== 'darwin') throw new CliError('INVALID_ARGUMENT', 'The security credential store requires macOS.');
  return value;
}

export function storedIn(profile: Profile | undefined): CredentialStore | undefined {
  if (profile?.keychainId) return profile.credentialStore ?? 'keychain';
  if (profile?.managedFileId) return 'file';
}

export function withoutCredentials(profile: Profile) {
  const {keychainId, managedFileId, tokenFile, credentialStore, ...settings} = profile;
  return settings;
}

export function newBinding(profile: Profile, store: CredentialStore): Profile {
  const settings = withoutCredentials(profile);
  if (store === 'file') return {...settings, managedFileId: randomUUID()};
  return {...settings, keychainId: randomUUID(), ...(store === 'security' ? {credentialStore: store} : {})};
}

async function privateDirectory(path: string, create = false) {
  if (process.platform === 'win32') throw new CliError('CREDENTIAL_FILE', 'Managed file storage requires POSIX owner-only directory and file permissions.', 3);
  const dir = path + '.credentials';
  if (create) await mkdir(dir, {mode: 0o700}).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const stat = await lstat(dir);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()) {
    throw new CliError('CREDENTIAL_FILE', 'Managed credential directory must be owned by you and accessible only to you.', 3);
  }
  return dir;
}

export async function readManaged(path: string, binding: Binding) {
  const {name, profile} = binding;
  const id = accountFor(path, name, profile);
  if (profile.keychainId) return keychain.read(id);
  try {
    const dir = await privateDirectory(path);
    const file = await open(join(dir, id), constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 65536 || (process.platform !== 'win32' && ((stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()))) throw new Error();
      return await file.readFile('utf8');
    } finally { await file.close(); }
  } catch { throw new CliError('CREDENTIAL_FILE', 'Cannot read the managed Jira credential file.', 3); }
}

export async function writeManaged(path: string, binding: Binding, token: string, onCreated: () => void) {
  if (!token.trim() || /[\r\n\0]/.test(token) || Buffer.byteLength(token) > 65536) throw new CliError('INVALID_CREDENTIAL', 'The saved token is empty or invalid.', 3);
  const id = accountFor(path, binding.name, binding.profile);
  if (binding.profile.keychainId) { keychain.write(id, token); onCreated(); }
  else {
    try {
      const dir = await privateDirectory(path, true);
      const file = await open(join(dir, id), 'wx', 0o600);
      onCreated();
      try { await file.writeFile(token); await file.sync(); } finally { await file.close(); }
    } catch { throw new CliError('CREDENTIAL_FILE', 'Cannot write the managed Jira credential file.', 3); }
  }
  if (await readManaged(path, binding) !== token) throw new CliError('CREDENTIAL_VERIFICATION', 'Could not verify the staged Jira credential.', 3);
}

export async function removeManaged(path: string, {name, profile}: Binding) {
  const id = accountFor(path, name, profile);
  if (profile.keychainId) { keychain.remove(id); return; }
  try { await unlink(join(await privateDirectory(path), id)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}
