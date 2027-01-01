import { constants } from 'node:fs';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CliError, integer, object } from './errors';
import { newBinding, parseStore, readManaged, removeManaged, storedIn, withoutCredentials, writeManaged, type Binding, type CredentialStore } from './credentials';

export type Flavor = 'datacenter' | 'cloud';
export type Auth = 'bearer' | 'basic' | 'none';
export interface Profile { baseUrl: string; flavor: Flavor; auth: Auth; username?: string; tokenFile?: string; keychainId?: string; credentialStore?: 'security'; managedFileId?: string; siteUrl?: string; description?: string }
export function completionLanguage(value: unknown): 'en' | 'zh' {
  if (value === 'en' || value === 'zh') return value;
  throw new CliError('INVALID_ARGUMENT', 'Expected language en or zh.');
}
export interface Config { credentialStore?: CredentialStore; pendingCredentialCleanup?: Binding[]; language?: 'en' | 'zh'; schemaVersion: 1; current?: string; profiles: Record<string, Profile> }
export interface Connection extends Profile { profile?: string; token?: string; timeout: number; retries: number }
export type Flags = Record<string, string | boolean | undefined>;

export function stringFlag(flags: Flags, key: string): string | undefined {
  return typeof flags[key] === 'string' ? flags[key] as string : undefined;
}

export function configPath(flags: Flags, env: NodeJS.ProcessEnv): string {
  return resolve(stringFlag(flags, 'config-file') ?? stringFlag(flags, 'config') ?? env.JIRA_CONFIG ?? join(homedir(), '.config/jira-cli/config.json'));
}

export function baseUrl(value: string): string {
  if (/[\\%\s]/.test(value)) throw new CliError('INVALID_URL', 'Base URL must not contain whitespace, backslashes or encoded segments.');
  let url: URL;
  try { url = new URL(value); } catch { throw new CliError('INVALID_URL', 'Base URL must be an absolute HTTPS URL.'); }
  if (url.username || url.password || url.search || url.hash || !['https:', 'http:'].includes(url.protocol)) {
    throw new CliError('INVALID_URL', 'Base URL cannot contain credentials, query parameters or a fragment.');
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new CliError('INSECURE_URL', 'HTTPS is required except for loopback test servers.');
  }
  if (/%|\\/.test(url.pathname) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(value.split('://')[1] ?? '')) {
    throw new CliError('INVALID_URL', 'Base URL path must not contain encoded or traversal segments.');
  }
  return url.href.replace(/\/+$/, '');
}

export function inferFlavor(value: string): Flavor {
  const host = new URL(baseUrl(value)).hostname;
  return host.endsWith('.atlassian.net') || host === 'api.atlassian.com' ? 'cloud' : 'datacenter';
}

export function profile(value: unknown): Profile {
  const p = object(value);
  const allowed = ['baseUrl', 'flavor', 'auth', 'username', 'tokenFile', 'siteUrl', 'keychainId', 'credentialStore', 'managedFileId', 'description'];
  if (Object.keys(p).some(k => !allowed.includes(k))) throw new CliError('INVALID_CONFIG', 'Unknown profile field; credentials must not be stored in config.');
  if (typeof p.baseUrl !== 'string' || !['datacenter', 'cloud'].includes(String(p.flavor)) || !['bearer', 'basic', 'none'].includes(String(p.auth))) {
    throw new CliError('INVALID_CONFIG', 'Profile requires baseUrl, flavor (datacenter/cloud) and auth (bearer/basic/none).');
  }
  for (const key of ['username', 'tokenFile', 'siteUrl']) {
    if (p[key] !== undefined && (typeof p[key] !== 'string' || !(p[key] as string).trim())) throw new CliError('INVALID_CONFIG', `${key} must be a nonempty string.`);
  }
  if (p.description !== undefined && (typeof p.description !== 'string' || /[\u0000-\u001f\u007f]/.test(p.description) || [...p.description].length > 200))
    throw new CliError('INVALID_ARGUMENT', 'Description must be one line of at most 200 characters.');
  if (p.username && /[:\r\n]/.test(p.username as string)) throw new CliError('INVALID_CONFIG', 'Username cannot contain a colon or newline.');
  if (p.flavor === 'cloud' && p.auth === 'bearer') throw new CliError('INVALID_CONFIG', 'Cloud uses email + API token with auth=basic; OAuth is not implemented.');
  if (p.tokenFile && !String(p.tokenFile).startsWith('/')) throw new CliError('INVALID_CONFIG', 'tokenFile must be an absolute path.');
  const id = p.keychainId ?? p.managedFileId;
  if (p.credentialStore !== undefined && (!p.keychainId || parseStore(p.credentialStore) !== 'security'))
    throw new CliError('INVALID_CONFIG', 'Invalid Keychain access method.');
  if (id !== undefined && (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
    || (p.keychainId !== undefined && p.managedFileId !== undefined) || p.auth === 'none' || (p.auth === 'basic' && !p.username) || p.tokenFile))
    throw new CliError('INVALID_CONFIG', 'Invalid managed credential binding.');
  return { ...p, baseUrl: baseUrl(p.baseUrl), ...(p.siteUrl ? { siteUrl: baseUrl(p.siteUrl as string) } : {}) } as unknown as Profile;
}

export function updateProfile(saved: Profile, flags: Flags): Profile {
  const fields = { 'base-url': 'baseUrl', 'site-url': 'siteUrl', auth: 'auth', flavor: 'flavor', username: 'username', 'token-file': 'tokenFile', description: 'description' };
  const changes: Record<string, string> = {};
  for (const [option, field] of Object.entries(fields)) {
    const value = stringFlag(flags, option);
    if (value === undefined) continue;
    if (field !== 'description' && !value.trim()) throw new CliError('INVALID_ARGUMENT', `--${option} requires a nonempty value.`);
    changes[field] = field === 'tokenFile' ? resolve(value) : value;
  }
  if (!Object.keys(changes).length) throw new CliError('INVALID_ARGUMENT', 'Provide a profile setting to update.');
  const next = { ...saved, ...changes, baseUrl: baseUrl(changes.baseUrl ?? saved.baseUrl) };
  if (!next.description) delete next.description;
  if (next.baseUrl !== saved.baseUrl || next.auth !== saved.auth || next.username !== saved.username || changes.tokenFile) {
    return profile({...withoutCredentials(next), ...(changes.tokenFile ? {tokenFile: changes.tokenFile} : {})});
  }
  return profile(next);
}

export async function readConfig(path: string): Promise<Config> {
  try {
    const parsed = object(JSON.parse(await readFile(path, 'utf8')));
    if (parsed.schemaVersion !== 1) throw new Error('version');
    const profiles = object(parsed.profiles);
    const validated: Record<string, Profile> = Object.create(null);
    for (const [name, value] of Object.entries(profiles)) {
      checkName(name, true);
      validated[name] = profile(value);
    }
    if (parsed.current !== undefined && (typeof parsed.current !== 'string' || !Object.hasOwn(validated, parsed.current))) throw new Error('current');
    let pendingCredentialCleanup: Binding[] | undefined;
    if (parsed.pendingCredentialCleanup !== undefined) {
      if (!Array.isArray(parsed.pendingCredentialCleanup)) throw new Error();
      pendingCredentialCleanup = parsed.pendingCredentialCleanup.map(value => {
        const entry = object(value);
        if (typeof entry.name !== 'string') throw new Error();
        checkName(entry.name, true);
        const saved = profile(entry.profile);
        if (!storedIn(saved)) throw new Error();
        return {name: entry.name, profile: saved};
      });
    }
    return { schemaVersion: 1, credentialStore: parseStore(parsed.credentialStore ?? 'keychain'), ...(pendingCredentialCleanup?.length ? {pendingCredentialCleanup} : {}), language: completionLanguage(parsed.language ?? 'en'), current: parsed.current as string | undefined, profiles: validated };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { schemaVersion: 1, credentialStore: 'keychain', language: 'en', profiles: Object.create(null) };
    throw new CliError('INVALID_CONFIG', 'Cannot read a valid jira-cli configuration.', 3, 'Check the JSON schema, profile fields and file permissions; existing data was not changed.');
  }
}

export function checkName(name: string, existing = false): void {
  if (!(existing ? /^[a-zA-Z0-9._-]{1,64}$/ : /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/).test(name) || ['__proto__', 'constructor', 'prototype'].includes(name)) {
    throw new CliError('INVALID_PROFILE', 'Profile names must be 1–64 letters, digits, dots, underscores or hyphens.');
  }
}

export async function atomicWrite(path: string, data: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, 'wx', 0o600);
    try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

type Stage = (name: string, settings: Profile, store: CredentialStore, token: string) => Promise<Profile>;

async function purge(path: string, entries: Binding[]) {
  const results = await Promise.allSettled(entries.map(entry => removeManaged(path, entry)));
  if (results.some(result => result.status === 'rejected')) throw new CliError('CREDENTIAL_CLEANUP', 'Could not remove a retired Jira credential. Retry the configuration update after checking credential-store access.', 3);
}

// The lock covers local config and managed secret changes. Remote verification and interactive prompts happen first.
export async function updateConfig(path: string, change: (config: Config, stage: Stage) => void | Promise<void>): Promise<Config> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const lock = path + '.lock';
  const handle = await open(lock, 'wx', 0o600).catch(error => {
    if (error.code === 'EEXIST') throw new CliError('CONFIG_BUSY', 'Another profile update is in progress.', 2,
      'Retry after it finishes. If the writer exited unexpectedly, remove the stale config .lock file.');
    throw error;
  });
  const staged: Binding[] = [];
  let original: Config | undefined;
  let committed = false;
  try {
    const config = await readConfig(path);
    original = structuredClone(config);
    const previous = Object.entries(config.profiles).filter(([, value]) => storedIn(value));
    const stage: Stage = async (name, settings, store, token) => {
      const profile = newBinding(settings, store);
      const binding = {name, profile};
      await writeManaged(path, binding, token, () => staged.push(binding));
      return profile;
    };
    await change(config, stage);
    const retired = (config.pendingCredentialCleanup ?? []).filter(({name, profile}) => {
      const active = config.profiles[name];
      return profile.keychainId !== active?.keychainId || profile.managedFileId !== active?.managedFileId;
    });
    delete config.pendingCredentialCleanup;
    for (const [name, profile] of previous) {
      const current = config.profiles[name];
      if (profile.keychainId !== current?.keychainId || profile.managedFileId !== current?.managedFileId) retired.push({name, profile});
    }
    if (retired.length) config.pendingCredentialCleanup = retired;
    await atomicWrite(path, JSON.stringify(config, null, 2) + '\n');
    committed = true;
    if (retired.length) {
      await purge(path, retired);
      delete config.pendingCredentialCleanup;
      await atomicWrite(path, JSON.stringify(config, null, 2) + '\n');
    }
    return config;
  } catch (error) {
    if (!committed && staged.length && original) {
      try { await purge(path, staged); }
      catch (cleanupError) {
        original.pendingCredentialCleanup = [...(original.pendingCredentialCleanup ?? []), ...staged];
        await atomicWrite(path, JSON.stringify(original, null, 2) + '\n');
        throw cleanupError;
      }
    }
    throw error;
  } finally { await handle.close(); await rm(lock); }
}

export async function setCredentialStore(path: string, store: CredentialStore, migrate: boolean, confirmFile: () => void) {
  if (store === 'file' && process.platform === 'win32') throw new CliError('CREDENTIAL_FILE', 'Managed file storage requires POSIX owner-only permissions.', 3);
  const snapshot = await readConfig(path);
  if (store === 'file' && snapshot.credentialStore !== 'file') confirmFile();
  let migrated = 0;
  await updateConfig(path, async (config, stage) => {
    if (store === 'file' && snapshot.credentialStore === 'file' && config.credentialStore !== 'file') throw new CliError('CONFIG_BUSY', 'The default store changed. Retry this command.');
    if (migrate) {
      for (const [name, saved] of Object.entries(config.profiles)) {
        const backend = storedIn(saved);
        if (!backend || backend === store) continue;
        // Both methods use /usr/bin/security with the same account and Keychain item.
        if (saved.keychainId && store !== 'file') {
          if (store === 'security') saved.credentialStore = store;
          else delete saved.credentialStore;
          continue;
        }
        const token = await readManaged(path, {name, profile: saved});
        config.profiles[name] = await stage(name, saved, store, token);
        migrated++;
      }
    }
    config.credentialStore = store;
  });
  return {key: 'credential-store', value: store, credentialStore: store, migrated};
}

async function readToken(path: string): Promise<string> {
  try {
    // A FIFO can block on open before fstat ever checks that it is a regular
    // file. Nonblocking open allows that check to reject special files promptly.
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 65536 || (process.platform !== 'win32' && ((stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()))) {
        throw new Error('permissions');
      }
      return (await file.readFile('utf8')).trim();
    } finally { await file.close(); }
  } catch { throw new CliError('CREDENTIAL_FILE', 'Cannot read the token file.', 3, 'Use a regular file owned by you with mode 0600; symlinks are rejected.'); }
}

export async function connection(flags: Flags, env: NodeJS.ProcessEnv, authenticate = true): Promise<Connection> {
  const path = configPath(flags, env);
  const config = await readConfig(path).catch(error => {
    if (!authenticate && flags['dry-run'] && error instanceof CliError && error.code === 'INVALID_CONFIG' &&
        !stringFlag(flags, 'profile') && !env.JIRA_PROFILE) return { schemaVersion: 1, profiles: {} } as Config;
    throw error;
  });
  const name = stringFlag(flags, 'profile') ?? env.JIRA_PROFILE ?? config.current;
  if (name && !Object.hasOwn(config.profiles, name)) throw new CliError('UNKNOWN_PROFILE', 'Selected Jira profile does not exist.', 3);
  const saved = name ? config.profiles[name] : undefined;
  const base = stringFlag(flags, 'base-url') ?? env.JIRA_BASE_URL ?? saved?.baseUrl ?? (flags['dry-run'] ? 'https://jira.invalid' : undefined);
  if (!base) throw new CliError('CONFIG_REQUIRED', 'Set JIRA_BASE_URL or select a saved profile.', 3);
  const normalized = baseUrl(base);
  if (saved && normalized !== saved.baseUrl) {
    throw new CliError('PROFILE_MISMATCH', 'Base URL override differs from the selected profile.', 2, 'Use a separate profile so credentials cannot silently move to another server.');
  }
  const flavor = stringFlag(flags, 'flavor') ?? env.JIRA_FLAVOR ?? saved?.flavor ?? inferFlavor(normalized);
  const p = profile({
    baseUrl: normalized, flavor,
    auth: stringFlag(flags, 'auth') ?? env.JIRA_AUTH ?? saved?.auth ?? (flavor === 'cloud' ? 'basic' : 'bearer'),
    ...(saved?.siteUrl ? { siteUrl: saved.siteUrl } : {}),
    ...((stringFlag(flags, 'username') ?? env.JIRA_USERNAME ?? saved?.username) ? { username: stringFlag(flags, 'username') ?? env.JIRA_USERNAME ?? saved?.username } : {}),
    ...((stringFlag(flags, 'token-file') ?? env.JIRA_TOKEN_FILE ?? saved?.tokenFile) ? { tokenFile: resolve(stringFlag(flags, 'token-file') ?? env.JIRA_TOKEN_FILE ?? saved!.tokenFile!) } : {}),
  });
  if (saved && storedIn(saved) && !p.tokenFile && p.auth !== 'none') {
    if (p.auth === saved.auth && p.username === saved.username) {
      p.keychainId = saved.keychainId;
      p.credentialStore = saved.credentialStore;
      p.managedFileId = saved.managedFileId;
    } else if (!env.JIRA_TOKEN) throw new CliError('PROFILE_MISMATCH', 'Managed credential belongs to a different login identity.');
  }
  let token: string | undefined;
  if (authenticate && p.auth !== 'none') {
    token = env.JIRA_TOKEN;
    if (token === undefined && p.tokenFile) token = await readToken(p.tokenFile);
    if (token === undefined && storedIn(p)) token = await readManaged(path, {name: name!, profile: p});
    if (!token || /[\r\n]/.test(token)) throw new CliError('AUTH_REQUIRED', 'A nonempty Jira credential is required.', 3, 'Set JIRA_TOKEN in the process environment or use --token-file; do not pass secrets as command arguments.');
    if (p.auth === 'basic' && !p.username) throw new CliError('AUTH_REQUIRED', 'Basic authentication requires JIRA_USERNAME (Cloud: account email).', 3);
  }
  return { ...p, ...(name ? {profile: name} : {}), token, timeout: integer(stringFlag(flags, 'timeout') ?? env.JIRA_TIMEOUT ?? '30', 'timeout', 1, 300) * 1000, retries: integer(stringFlag(flags, 'retries') ?? '2', 'retries', 0, 3) };
}
