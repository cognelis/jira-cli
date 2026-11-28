import { afterEach, beforeEach, expect, spyOn, test, mock } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { initProfile } from '../src/init';
import { keychain } from '../src/keychain';
import { connection, readConfig } from '../src/config';
import { run } from '../src/cli';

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
