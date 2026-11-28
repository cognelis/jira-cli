import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { run } from '../src/cli';
import { JiraClient } from '../src/client';
import type { Connection } from '../src/config';

let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'jira-iteration-test-')); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });
const config: Connection = { baseUrl: 'https://jira.example.com', flavor: 'datacenter', auth: 'bearer', token: 'never-print-this', timeout: 1000, retries: 0 };
const listOptions = { limit: 50, maxPages: 2 };
const fake = (response: unknown) => async () => Response.json(response);

describe('configuration iteration', () => {
  test.each(['https://team.atlassian.net', 'https://api.atlassian.com/ex/jira/cloud-id'])('config set infers Cloud consistently for %s', async base => {
    const file = join(directory, 'config.json');
    const result = await run(['config', 'set', 'cloud', '--base-url', base, '--username', 'me@example.com'], { JIRA_CONFIG: file }, { out() {}, err() {} });
    expect(result).toBe(0);
    const saved = JSON.parse(await readFile(file, 'utf8'));
    expect(saved.profiles.cloud.flavor).toBe('cloud');
    expect(saved.profiles.cloud.auth).toBe('basic');
  });
  test('an explicit deployment flavor still takes precedence', async () => {
    const file = join(directory, 'config.json');
    expect(await run(['config', 'set', 'custom', '--base-url', 'https://custom.example.com', '--flavor', 'cloud'], { JIRA_CONFIG: file }, { out() {}, err() {} })).toBe(0);
    expect(JSON.parse(await readFile(file, 'utf8')).profiles.custom.flavor).toBe('cloud');
  });
  (process.platform === 'win32' ? test.skip : test)('token FIFO fails promptly instead of hanging until another process writes', async () => {
    const fifo = join(directory, 'credential.fifo');
    expect(spawnSync('mkfifo', [fifo]).status).toBe(0);
    const script = `import {connection} from './src/config.ts';
      try { await connection({'base-url':'https://jira.example.com','token-file':process.argv[1]}, {JIRA_CONFIG:process.argv[2]}); process.exit(99); }
      catch(e) { console.log(e.code); process.exit(e.exitCode); }`;
    const child = spawnSync(process.execPath, ['-e', script, fifo, join(directory, 'none.json')], { cwd: resolve(import.meta.dirname, '..'), timeout: 1500, encoding: 'utf8' });
    expect(child.error).toBeUndefined();
    expect(child.status).toBe(3);
    expect(child.stdout.trim()).toBe('CREDENTIAL_FILE');
  });
});

describe('pagination iteration', () => {
  test.each([
    { total: '100' }, { total: -1 }, { maxResults: '50' }, { maxResults: -1 },
    { isLast: 'false' }, { startAt: '0' },
  ])('rejects malformed offset metadata %j instead of reporting completion', async metadata => {
    const client = new JiraClient(config, fake({ issues: [{ key: 'DEMO-1' }], ...metadata }));
    await expect(client.search('project=DEMO', listOptions)).rejects.toMatchObject({ code: 'INVALID_PAGINATION' });
  });
  test.each([{ nextPageToken: 123 }, { nextPageToken: {} }, { isLast: 'false' }])('rejects malformed Cloud pagination metadata %j', async metadata => {
    const client = new JiraClient({ ...config, flavor: 'cloud' }, fake({ issues: [{ key: 'DEMO-1' }], ...metadata }));
    await expect(client.search('project=DEMO', listOptions)).rejects.toMatchObject({ code: 'INVALID_PAGINATION' });
  });
  test('last Cloud page may omit both optional pagination properties', async () => {
    const client = new JiraClient({ ...config, flavor: 'cloud' }, fake({ issues: [{ key: 'DEMO-1' }] }));
    expect((await client.search('project=DEMO', listOptions)).hasMore).toBe(false);
  });
  test('empty offset page with total=0 remains valid', async () => {
    const client = new JiraClient(config, fake({ issues: [], startAt: 0, maxResults: 0, total: 0 }));
    expect((await client.search('project=DEMO', listOptions)).hasMore).toBe(false);
  });
});

describe('network diagnosis iteration', () => {
  test.each([
    ['ENOTFOUND', 'dns'], ['EAI_AGAIN', 'dns'], ['ECONNREFUSED', 'connection'],
    ['EHOSTUNREACH', 'connection'], ['CERT_HAS_EXPIRED', 'tls'],
    ['DEPTH_ZERO_SELF_SIGNED_CERT', 'tls'], ['UND_ERR_CONNECT_TIMEOUT', 'timeout'],
    ['UNKNOWN_PRIVATE_DATA', 'network'],
  ])('classifies %s without echoing exception messages', async (code, reason) => {
    const failure = new Error('never-print-this request', { cause: Object.assign(new Error('never-print-this cause'), { code }) });
    const client = new JiraClient(config, async () => { throw failure; });
    try { await client.request('/myself'); throw new Error('expected rejection'); } catch (error) {
      expect(error).toMatchObject({ code: 'NETWORK_ERROR', exitCode: 4, reason });
      expect(JSON.stringify(error)).not.toContain('never-print-this');
    }
  });
  test('AbortSignal timeout has a useful diagnosis while retaining exit 4', async () => {
    const client = new JiraClient(config, async () => { throw new DOMException('private data', 'TimeoutError'); });
    await expect(client.request('/myself')).rejects.toMatchObject({ code: 'NETWORK_ERROR', exitCode: 4, reason: 'timeout' });
  });
});
