import { afterEach, beforeEach, expect, spyOn, test, mock } from 'bun:test';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { initProfile as interactiveInit } from '../src/init';
import { keychain } from '../src/keychain';
import { connection, readConfig, setCredentialStore } from '../src/config';
import { run } from '../src/cli';

const initProfile = (...args: Parameters<typeof interactiveInit>) =>
  interactiveInit(args[0], args[1], args[2], args[3], args[4], () => 'zh');

const site = 'https://jira.example.com';
const target = () => ({ site, name: 'work' });
const ask = () => ({ username: 'fixture-user', token: 'unique-fixture-token' });
let dir: string, path: string, env: NodeJS.ProcessEnv;
let entries: Map<string, string>;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'jira-init-'));
  path = join(dir, 'config.json');
  env = { JIRA_CONFIG: path };
  entries = new Map();
  spyOn(keychain, 'write').mockImplementation((id, token) => { entries.set(id, token); });
  spyOn(keychain, 'read').mockImplementation(id => {
    if (!entries.has(id)) throw new Error('entry missing');
    return entries.get(id)!;
  });
  spyOn(keychain, 'remove').mockImplementation(id => { entries.delete(id); });
});
afterEach(async () => { mock.restore(); await rm(dir, { recursive: true, force: true }); });

function verifyLogin() {
  spyOn(globalThis, 'fetch').mockImplementation((async (input, init) => {
    expect(String(input)).toBe(site + '/rest/api/2/myself');
    expect(init?.method).toBe('GET');
    expect(new Headers(init?.headers).get('authorization')).toBe('Basic ' + Buffer.from('fixture-user:unique-fixture-token').toString('base64'));
    return Response.json({ name: 'fixture-user' });
  }) as typeof fetch);
}

test('init verifies typed credentials, preserves other profiles and reloads work without environment secrets', async () => {
  const old = { baseUrl: 'https://other.example', flavor: 'datacenter', auth: 'none' } as const;
  await writeFile(path, JSON.stringify({ schemaVersion: 1, current: 'other', profiles: { other: old } }));
  verifyLogin();
  await initProfile({}, { ...env, JIRA_BASE_URL: 'https://other.example', JIRA_TOKEN: 'ignore-old-token' }, target, ask);
  expect(entries.size).toBe(1);
  const saved = await readConfig(path);
  expect(saved.language).toBe('zh');
  expect(saved.current).toBe('work');
  expect(saved.profiles.other).toEqual(old);
  expect(saved.profiles.work.tokenFile).toBeUndefined();
  expect(await readFile(path, 'utf8')).not.toContain(ask().token);
  expect((await connection({}, env)).token).toBe(ask().token);
  let status = '';
  const reads = spyOn(keychain, 'read').mock.calls.length;
  expect(await run(['auth', 'status'], env, { out: s => { status += s; }, err() {} })).toBe(0);
  expect(JSON.parse(status).data.credentialSource).toBe('keychain');
  expect(keychain.read).toHaveBeenCalledTimes(reads);
  expect((await connection({}, { ...env, JIRA_TOKEN: 'override' })).token).toBe('override');
  await expect(connection({username: 'someone-else'}, env)).rejects.toMatchObject({code: 'PROFILE_MISMATCH'});
  await expect(connection({'base-url': 'https://other.example'}, env)).rejects.toMatchObject({code: 'PROFILE_MISMATCH'});
  const firstId = saved.profiles.work.keychainId;
  await initProfile({}, env, target, ask);
  expect(entries.size).toBe(1);
  expect((await readConfig(path)).profiles.work.keychainId).not.toBe(firstId);
});

test.each([401, 200])('rejected or unidentified /myself (%d) never saves credentials', async status => {
  spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}, {status}));
  await expect(initProfile({}, env, target, ask)).rejects.toMatchObject({code: status === 401 ? 'UNAUTHORIZED' : 'INVALID_RESPONSE'});
  expect(keychain.write).not.toHaveBeenCalled();
  expect((await readConfig(path)).profiles).toEqual({});
});

test('a different work site is rejected before asking for a token', async () => {
  await writeFile(path, JSON.stringify({schemaVersion: 1, profiles: {work: {baseUrl: 'https://old.example', flavor: 'datacenter', auth: 'none'}}}));
  const prompt = mock(ask);
  await expect(initProfile({}, env, target, prompt)).rejects.toMatchObject({code: 'PROFILE_MISMATCH'});
  expect(prompt).not.toHaveBeenCalled();
});

test('a busy config rolls back only the newly staged keychain entry', async () => {
  verifyLogin();
  await initProfile({}, env, target, ask);
  const before = await readFile(path, 'utf8');
  await writeFile(path + '.lock', '');
  await expect(initProfile({}, env, target, ask)).rejects.toMatchObject({code: 'CONFIG_BUSY'});
  expect(entries.size).toBe(1);
  expect(await readFile(path, 'utf8')).toBe(before);
  expect((await connection({}, env)).token).toBe(ask().token);
});

test('denied keychain write leaves the old profile usable', async () => {
  verifyLogin();
  await initProfile({}, env, target, ask);
  const before = await readFile(path, 'utf8');
  spyOn(keychain, 'write').mockImplementationOnce(() => { throw new Error('denied'); });
  await expect(initProfile({}, env, target, ask)).rejects.toThrow('denied');
  expect(await readFile(path, 'utf8')).toBe(before);
  expect((await connection({}, env)).token).toBe(ask().token);
});

test('migrating work keeps the old token file and overwriting the profile retires only its Keychain entry', async () => {
  const file = join(dir, 'previous-token');
  await writeFile(file, 'old-file-token', { mode: 0o600 });
  const setup = ['config', 'set', 'work', '--base-url', site, '--auth', 'basic', '--username', 'fixture-user', '--token-file', file];
  const io = { out() {}, err() {} };
  expect(await run(setup, env, io)).toBe(0);
  verifyLogin();
  await initProfile({}, env, target, ask);
  expect(await readFile(file, 'utf8')).toBe('old-file-token');
  expect((await connection({}, env)).token).toBe(ask().token);
  expect(await run([...setup, '--overwrite'], env, io)).toBe(0);
  expect(entries.size).toBe(0);
  expect((await connection({}, env)).token).toBe('old-file-token');
});

test('init validates the typed target before requesting credentials', async () => {
  const login = mock(ask);
  for (const [site, name, code] of [
    ['http://jira.example.com', 'work', 'INSECURE_URL'], ['https://jira.example.com', '../bad', 'INVALID_PROFILE'],
  ]) {
    await expect(initProfile({}, env, () => ({site, name}), login)).rejects.toMatchObject({code});
  }
  expect(login).not.toHaveBeenCalled();
});

test('initializing a second Cloud profile leaves the first Keychain login usable', async () => {
  verifyLogin();
  await initProfile({}, env, target, ask);
  const first = (await readConfig(path)).profiles.work;
  const cloud = 'https://team.atlassian.net';
  spyOn(globalThis, 'fetch').mockImplementation((async (url) => {
    expect(String(url)).toBe(cloud + '/rest/api/3/myself');
    return Response.json({accountId: 'cloud-account'});
  }) as typeof fetch);
  await initProfile({}, env, () => ({site: cloud, name: 'cloud'}), () => ({username: 'me@example.com', token: 'cloud-fixture'}));
  const config = await readConfig(path);
  expect(config.current).toBe('cloud');
  expect(config.profiles.work).toEqual(first);
  expect((await connection({profile: 'work'}, env)).token).toBe(ask().token);
  expect(entries.size).toBe(2);
});

test('auth login keeps bearer mode and the default profile; check verifies and logout retires only this key', async () => {
  await writeFile(path, JSON.stringify({schemaVersion: 1, current: 'other', profiles: {
    other: {baseUrl: 'https://other.example', flavor: 'datacenter', auth: 'none'},
    work: {baseUrl: site, flavor: 'datacenter', auth: 'bearer'},
  }}));
  spyOn(globalThis, 'fetch').mockImplementation((async (url, init) => {
    expect(String(url)).toBe(site + '/rest/api/2/myself');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture');
    return Response.json({name: 'test'});
  }) as typeof fetch);
  await initProfile({}, env, target, () => ({username: '', token: 'fixture'}), true);
  expect((await readConfig(path)).current).toBe('other');
  const io = {out() {}, err() {}};
  expect(await run(['--profile', 'work', 'auth', 'check'], env, io)).toBe(0);
  expect(await run(['--profile', 'work', 'auth', 'logout'], env, io)).toBe(0);
  expect(entries.size).toBe(0);
  expect((await readConfig(path)).profiles.work.keychainId).toBeUndefined();
});

test('init retries verification or edits draft credentials before saving and installs only the chosen Skill', async () => {
  const { guidedInit } = await import('../src/init');
  const fetcher = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({}, {status: 401}))
    .mockResolvedValueOnce(Response.json({}, {status: 401}))
    .mockResolvedValueOnce(Response.json({name: 'fixture-user'}));
  const answers = ['zh', 'claude', site, 'fixture-user', 'old-token', 'retry', 'edit', site, 'fixture-user', 'new-token'];
  const result = await guidedInit({profile: 'qa.eu'}, {...env, HOME: dir}, () => {
    expect(entries.size).toBe(0);
    const answer = answers.shift();
    if (answer === undefined) throw new Error('unexpected prompt');
    return answer;
  });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(result).toMatchObject({profile: 'qa.eu', language: 'zh', verified: true, skills: [{agent: 'claude', status: 'installed'}]});
  expect([...entries.values()]).toEqual(['new-token']);
  expect(await readFile(path, 'utf8')).not.toContain('new-token');
});

test('stdin login validates one secret, and explicit verification opt-out never connects', async () => {
  const { readTokenStdin } = await import('../src/init');
  async function* input(value: string) { yield value; }
  expect(await readTokenStdin(input('test-token\r\n'))).toBe('test-token');
  async function* split() { yield Buffer.from([0xc3]); yield Buffer.from([0xa9, 10]); }
  expect(await readTokenStdin(split())).toBe('é');
  const long = 'x'.repeat(65536);
  expect(await readTokenStdin(input(long + '\r\n'))).toBe(long);
  for (const value of ['', 'one\ntwo\n', long + 'x', long + '\r\nextra']) {
    await expect(readTokenStdin(input(value))).rejects.toMatchObject({code: 'INVALID_CREDENTIAL'});
  }
  const fetcher = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network'));
  await writeFile(path, JSON.stringify({schemaVersion: 1, profiles: {work: {baseUrl: site, auth: 'bearer', flavor: 'datacenter'}}}));
  await expect(initProfile({}, env, target, () => ({username: '', token: long + 'x'}), true))
    .rejects.toMatchObject({code: 'INVALID_CREDENTIAL'});
  const result = await initProfile({'no-verify': true}, env, target, () => ({username: '', token: long}), true);
  expect(result.verified).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
  expect([...entries.values()]).toEqual([long]);
});

test('security is macOS-only and reuses existing Keychain items without requesting access', async () => {
  const command = async (...args: string[]) => {
    let out = '';
    expect(await run(args, env, {out: s => { out += s; }, err() {}})).toBe(0);
    return JSON.parse(out).data;
  };
  const set = ['config', 'set', 'credential-store'];
  if (process.platform !== 'darwin') {
    expect(await run([...set, 'security'], env, {out() {}, err() {}})).toBe(2);
    expect(await readdir(dir)).toEqual([]);
    return;
  }
  await initProfile({'no-verify': true}, env, target, ask);
  const id = (await readConfig(path)).profiles.work.keychainId;
  await command(...set, 'security');
  expect((await command('auth', 'status')).credentialSource).toBe('keychain');
  for (const store of ['security', 'security', 'keychain', 'security']) {
    expect(await command(...set, store, '--migrate')).toMatchObject({credentialStore: store, migrated: 0});
    const show = await command('config', 'show');
    expect(show.profiles[0]).toMatchObject({credentialStore: store, credentialSource: store});
    expect(show.profiles[0]).not.toHaveProperty('keychainId');
    expect((await command('auth', 'status')).credentialSource).toBe(store);
    expect((await readConfig(path)).profiles.work.keychainId).toBe(id);
  }
  expect(keychain.read).toHaveBeenCalledTimes(1);
  expect(keychain.write).toHaveBeenCalledTimes(1);
  expect(keychain.remove).not.toHaveBeenCalled();
  expect((await setCredentialStore(path, 'file', true, () => {})).migrated).toBe(1);
  expect(entries.size).toBe(0);
  expect((await command(...set, 'security', '--migrate')).migrated).toBe(1);
  expect((await connection({}, env)).token).toBe(ask().token);
  await initProfile({'no-verify': true}, env, target, ask);
  expect((await command('profile', 'show')).credentialStore).toBe('security');
  expect(entries.size).toBe(1);
  await command('profile', 'update', 'work', '--username', 'other-account');
  expect((await command('profile', 'show')).credentialStore).toBeNull();
  expect(entries.size).toBe(0);
  await initProfile({'no-verify': true}, env, target, ask);
  await command('auth', 'logout');
  expect((await command('auth', 'status')).credentialSource).toBe('none');
  expect(entries.size).toBe(0);
});

test('a security binding requires a Keychain identifier', async () => {
  const work = {baseUrl: site, flavor: 'datacenter', auth: 'bearer', credentialStore: 'security'};
  await writeFile(path, JSON.stringify({schemaVersion: 1, profiles: {work}}));
  await expect(readConfig(path)).rejects.toMatchObject({code: 'INVALID_CONFIG'});
});

test('switching stores pins existing managed credentials and migrates only managed profiles', async () => {
  const confirm = mock(() => {});
  const config = {schemaVersion: 1, current: 'external', profiles: {
    external: {baseUrl: site, flavor: 'datacenter', auth: 'bearer', tokenFile: join(dir, 'external')},
    envOnly: {baseUrl: site, flavor: 'datacenter', auth: 'bearer'},
    first: {baseUrl: site, flavor: 'datacenter', auth: 'bearer'},
    second: {baseUrl: site, flavor: 'datacenter', auth: 'bearer'},
  }};
  await writeFile(path, JSON.stringify(config));
  await writeFile(config.profiles.external.tokenFile, 'external-fixture-secret', {mode: 0o600});
  const login = (name: string, token: string) => initProfile({'no-verify': true}, env, () => ({name, site}), () => ({username: '', token}), true);
  await login('first', 'first-fixture-secret');
  const keys = [...entries.keys()];
  expect(await setCredentialStore(path, 'file', false, confirm)).toMatchObject({credentialStore: 'file', migrated: 0});
  expect([...entries.keys()]).toEqual(keys);
  expect(await connection({profile: 'first'}, env)).toMatchObject({token: 'first-fixture-secret'});
  expect((await login('second', 'second-fixture-secret')).credentialSource).toBe('file');
  const files = await readdir(path + '.credentials');
  expect(files).toHaveLength(1);
  expect((await stat(path + '.credentials')).mode & 0o777).toBe(0o700);
  expect((await stat(join(path + '.credentials', files[0]))).mode & 0o777).toBe(0o600);
  expect((await setCredentialStore(path, 'file', true, confirm)).migrated).toBe(1);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(entries.size).toBe(0);
  expect((await setCredentialStore(path, 'file', true, confirm)).migrated).toBe(0);
  expect(await readdir(path + '.credentials')).toHaveLength(2);
  const receipt = {out: '', err: ''};
  expect(await run(['config', 'set', 'credential-store', 'keychain', '--migrate'],
    {...env, JIRA_TOKEN: 'env-fixture-secret', JIRA_TOKEN_FILE: config.profiles.external.tokenFile},
    {out: text => { receipt.out += text; }, err: text => { receipt.err += text; }})).toBe(0);
  expect(JSON.parse(receipt.out).data).toMatchObject({credentialStore: 'keychain', migrated: 2});
  expect([...entries.values()].sort()).toEqual(['first-fixture-secret', 'second-fixture-secret']);
  expect(await readdir(path + '.credentials')).toHaveLength(0);
  expect((await connection({profile: 'external'}, env)).token).toBe('external-fixture-secret');
  expect((await connection({profile: 'envOnly'}, {...env, JIRA_TOKEN: 'env-fixture-secret'})).token).toBe('env-fixture-secret');
  expect((await readConfig(path)).current).toBe('external');
  expect(receipt.out + receipt.err + await readFile(path, 'utf8')).not.toContain('fixture-secret');
});

test('multi-profile migration verifies all destinations and can retry after failure without destroying a source', async () => {
  await setCredentialStore(path, 'file', false, () => {});
  for (const name of ['first', 'second']) {
    await initProfile({'no-verify': true}, env, () => ({name, site}), () => ({username: 'account', token: name + '-secret'}));
  }
  const before = await readFile(path, 'utf8');
  const fileRefs = await readdir(path + '.credentials');
  const read = spyOn(keychain, 'read');
  read.mockImplementation(id => entries.get(id) === 'second-secret' ? 'wrong' : entries.get(id)!);
  await expect(setCredentialStore(path, 'keychain', true, () => {})).rejects.toMatchObject({code: 'CREDENTIAL_VERIFICATION'});
  expect(entries.size).toBe(0);
  expect(await readFile(path, 'utf8')).toBe(before);
  expect(await readdir(path + '.credentials')).toEqual(fileRefs);
  for (const name of ['first', 'second']) expect((await connection({profile: name}, env)).token).toBe(name + '-secret');
  read.mockImplementation(id => entries.get(id)!);
  expect((await setCredentialStore(path, 'keychain', true, () => {})).migrated).toBe(2);
  expect(await readdir(path + '.credentials')).toEqual([]);
  const cleanup = spyOn(keychain, 'remove').mockImplementationOnce(() => { throw new Error('denied'); });
  await expect(setCredentialStore(path, 'file', true, () => {})).rejects.toMatchObject({code: 'CREDENTIAL_CLEANUP'});
  expect((await readConfig(path)).pendingCredentialCleanup).toHaveLength(2);
  expect((await readConfig(path)).credentialStore).toBe('file');
  for (const name of ['first', 'second']) expect((await connection({profile: name}, env)).token).toBe(name + '-secret');
  cleanup.mockImplementation(id => {entries.delete(id);});
  expect((await setCredentialStore(path, 'file', true, () => {})).migrated).toBe(0);
  expect(entries.size).toBe(0);
  expect((await readConfig(path)).pendingCredentialCleanup).toBeUndefined();
});

test('declining file storage or supplying an unsupported migration flag never changes the config', async () => {
  const original = JSON.stringify({schemaVersion: 1, profiles: {}});
  await writeFile(path, original);
  await expect(setCredentialStore(path, 'file', true, () => {throw new Error('cancelled');})).rejects.toThrow('cancelled');
  for (const args of [['config', 'set', 'language', 'zh', '--migrate'], ['config', 'set', 'credential-store', 'other']]) {
    expect(await run(args, env, {out() {}, err() {}})).toBe(2);
  }
  expect(await readFile(path, 'utf8')).toBe(original);
});

test.each(['json', 'raw', 'text'])('init keeps the verified connection after optional Skill failure (%s)', async mode => {
  verifyLogin();
  const claudeConfig = join(dir, 'not-a-directory');
  await writeFile(claudeConfig, 'unmodified');
  const environment = {...env, HOME: dir, CLAUDE_CONFIG_DIR: claudeConfig};
  const selection = mode === 'json' ? '' : 'claude';
  const target = selection || 'all';
  const answers = ['en', selection, site, ask().username, ask().token];
  let output = '', errors = '';
  const result = await run(['init', 'work', '--output', mode], environment, {
    prompt: () => answers.shift()!, out: s => {output += s;}, err: s => {errors += s;},
  });
  expect(result).toBe(0);
  expect((await connection({}, environment)).token).toBe(ask().token);
  expect((await readConfig(path)).current).toBe('work');
  expect(await readFile(claudeConfig, 'utf8')).toBe('unmodified');
  const warning = 'Profile saved. Retry Skill installation with jira-cli skills install --target ' + target;
  if (mode === 'json') {
    expect(JSON.parse(output)).toMatchObject({data: {profile: 'work', verified: true}, meta: {warnings: [warning]}});
    expect(errors).toBe('');
  } else {
    expect(errors).toContain(warning);
    if (mode === 'raw') expect(JSON.parse(output)).toMatchObject({profile: 'work', verified: true});
  }
  expect(await run(['skills', 'install', '--target', target], environment, {out() {}, err() {}})).not.toBe(0);
  expect(output + errors).not.toContain(ask().token);
});

test.each([['', 2], ['skip', 0]] as const)('init installs both Skill targets by default and honors skip (%s)', async (selection, count) => {
  verifyLogin();
  const answers = ['en', selection, site, ask().username, ask().token];
  let output = '';
  expect(await run(['init', 'work', '--json'], {...env, HOME: dir, CLAUDE_CONFIG_DIR: join(dir, 'claude')}, {
    prompt: () => answers.shift()!, out: s => {output += s;}, err() {},
  })).toBe(0);
  expect(JSON.parse(output).data.skills).toHaveLength(count);
  expect(JSON.parse(output).meta.warnings).toBeUndefined();
});
