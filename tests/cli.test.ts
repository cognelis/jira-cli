import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { chmod, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { run } from '../src/cli';
import { atomicWrite, baseUrl, connection, readConfig } from '../src/config';
import { adfText, issueMarkdown } from '../src/render';

let directory: string;
let env: NodeJS.ProcessEnv;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'jira-tests-')); env = { JIRA_CONFIG: join(directory, 'config.json') }; });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });
async function cli(args: string[], overrides: NodeJS.ProcessEnv = {}) {
  let stdout = '', stderr = '';
  const code = await run(args, { ...env, ...overrides }, { out: text => { stdout += text; }, err: text => { stderr += text; } });
  return { code, stdout, stderr, json: () => JSON.parse(stdout) };
}

describe('CLI and configuration', () => {
  test('help and version work offline even with broken configuration', async () => {
    await writeFile(env.JIRA_CONFIG!, 'not JSON');
    expect((await cli(['--help'])).stdout).toContain('comment list');
    expect((await cli(['version'])).json().ok).toBe(true);
    expect((await cli(['--version'])).code).toBe(0);
  });
  test.each([
    ['issue', 'get'], ['issue', 'get', 'DEMO-1', '--all'], ['search', 'project=DEMO', '--limit', '0'],
    ['search', 'project=DEMO', '--limit', '2.5'], ['search', 'project=DEMO', '--all', '--max-pages', '0'],
    ['whoami', '--format', 'markdown'], ['whoami', '--format', 'ndjson'], ['whoami', '--format', 'table'],
    ['whoami', '--token', 'secret'], ['whoami', '--profile', 'one', '--profile', 'two'], ['issue', 'delete', 'DEMO-1'],
  ])('invalid command %j emits JSON on stderr with no stdout', async (...args) => {
    const result = await cli(args as string[]);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr).ok).toBe(false);
    expect(result.stderr).not.toContain('secret');
  });
  test('config set/use/show persist named profiles without secrets', async () => {
    expect((await cli(['config', 'set', 'work', '--base-url', 'https://jira.example.com', '--activate'])).code).toBe(0);
    expect((await cli(['config', 'set', 'cloud', '--base-url', 'https://org.atlassian.net', '--flavor', 'cloud', '--username', 'me@example.com'])).code).toBe(0);
    expect((await cli(['config', 'use', 'cloud'])).code).toBe(0);
    const data = (await cli(['config', 'show'])).json().data;
    expect(data.current).toBe('cloud');
    expect(data.profiles.cloud.auth).toBe('basic');
    expect(data.profiles.work.flavor).toBe('datacenter');
    expect((await stat(env.JIRA_CONFIG!)).mode & 0o777).toBe(0o600);
    expect((await cli(['config', 'set', 'work', '--base-url', 'https://other.test'])).code).toBe(2);
    expect((await readConfig(env.JIRA_CONFIG!)).profiles.work.baseUrl).toBe('https://jira.example.com');
  });
  test('invalid config update leaves existing bytes untouched', async () => {
    await cli(['config', 'set', 'work', '--base-url', 'https://jira.example.com']);
    const before = await readFile(env.JIRA_CONFIG!, 'utf8');
    expect((await cli(['config', 'set', 'bad', '--base-url', 'https://user:password@host'])).code).toBe(2);
    expect(await readFile(env.JIRA_CONFIG!, 'utf8')).toBe(before);
  });
  test('prototype names and plain-text token config are rejected', async () => {
    expect((await cli(['config', 'set', '__proto__', '--base-url', 'https://jira.example.com'])).code).toBe(2);
    await writeFile(env.JIRA_CONFIG!, JSON.stringify({ schemaVersion: 1, profiles: { a: { baseUrl: 'https://a.test', auth: 'bearer', flavor: 'datacenter', token: 'secret' } } }));
    const result = await cli(['config', 'show']);
    expect(result.code).toBe(2);
    expect(result.stderr).not.toContain('secret');
  });
  test('config override cannot move a profile credential to another host', async () => {
    await cli(['config', 'set', 'work', '--base-url', 'https://jira.example.com']);
    await expect(connection({ 'base-url': 'https://evil.test' }, { ...env, JIRA_TOKEN: 'secret' })).rejects.toMatchObject({ code: 'PROFILE_MISMATCH' });
  });
  test('auth status never displays a credential or claims server verification', async () => {
    const result = await cli(['auth', 'status'], { JIRA_BASE_URL: 'https://jira.example.com', JIRA_TOKEN: 'top-secret' });
    expect(result.code).toBe(0);
    expect(result.json().data.verified).toBe(false);
    expect(result.stdout + result.stderr).not.toContain('top-secret');
  });
  test('doctor requires a Jira identity before reporting successful authentication', async () => {
    const fetcher = spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ version: '8.20' }))
      .mockResolvedValueOnce(Response.json({ displayName: 'Guest' }));
    try {
      const result = await cli(['doctor'], { JIRA_BASE_URL: 'https://jira.example.com', JIRA_TOKEN: 'test' });
      expect(result.code).toBe(5);
      expect(result.stdout).toBe('');
      expect(JSON.parse(result.stderr).error.code).toBe('INVALID_RESPONSE');
    } finally { fetcher.mockRestore(); }
  });
  test('environment token wins over a token file without opening it', async () => {
    const c = await connection({ 'token-file': '/missing/file' }, { ...env, JIRA_BASE_URL: 'https://jira.example.com', JIRA_TOKEN: 'env-token' });
    expect(c.token).toBe('env-token');
  });
  test('token files require 0600, regular files and no symlinks', async () => {
    const token = join(directory, 'token');
    await writeFile(token, 'file-token\n', { mode: 0o600 });
    const flags = { 'base-url': 'https://jira.example.com', 'token-file': token };
    expect((await connection(flags, env)).token).toBe('file-token');
    await chmod(token, 0o644);
    await expect(connection(flags, env)).rejects.toMatchObject({ code: 'CREDENTIAL_FILE' });
    await chmod(token, 0o600);
    const link = join(directory, 'link'); await symlink(token, link);
    await expect(connection({ ...flags, 'token-file': link }, env)).rejects.toMatchObject({ code: 'CREDENTIAL_FILE' });
  });
  test('Cloud defaults to basic and requires email; explicit anonymous mode is supported', async () => {
    const cloudEnv = { ...env, JIRA_BASE_URL: 'https://org.atlassian.net', JIRA_TOKEN: 'token' };
    await expect(connection({}, cloudEnv)).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    const c = await connection({}, { ...cloudEnv, JIRA_USERNAME: 'me@example.com' });
    expect(c.flavor).toBe('cloud'); expect(c.auth).toBe('basic');
    expect((await connection({ auth: 'none', 'base-url': 'https://example.test' }, env)).token).toBeUndefined();
  });
  test.each(['https://u:p@host', 'https://host?token=s', 'https://host/#x', 'http://host', 'file:///tmp/a', 'https://host/%2e%2e/x', 'https://host/../x'])('rejects unsafe base URL %s', value => {
    expect(() => baseUrl(value)).toThrow();
  });
  test('supports context paths, scoped Cloud gateway and loopback HTTP', () => {
    expect(baseUrl('https://jira.example.com/jira/')).toBe('https://jira.example.com/jira');
    expect(baseUrl('https://api.atlassian.com/ex/jira/id')).toBe('https://api.atlassian.com/ex/jira/id');
    expect(baseUrl('http://127.0.0.1:1234')).toBe('http://127.0.0.1:1234');
  });
  test('atomic output replaces a symlink without overwriting its target', async () => {
    const target = join(directory, 'target'); const link = join(directory, 'output');
    await writeFile(target, 'keep'); await symlink(target, link);
    await atomicWrite(link, 'new');
    expect(await readFile(target, 'utf8')).toBe('keep');
    expect(await readFile(link, 'utf8')).toBe('new');
  });
  test('--out writes JSON and reports metadata', async () => {
    const out = join(directory, 'version.json');
    const result = await cli(['version', '--out', out]);
    expect(result.json().data.outputPath).toBe(out);
    expect(JSON.parse(await readFile(out, 'utf8')).command).toBe('version');
  });
});

describe('readable rendering', () => {
  test('ADF preserves nested text, paragraphs, mentions and attachment placeholders', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '你好 ' }, { type: 'mention', attrs: { text: '@张三' } }, { type: 'hardBreak' }, { type: 'media' }] }] };
    expect(adfText(doc)).toContain('你好 @张三\n[attachment:');
  });
  test('Markdown discloses lossy rendering and embedded comment limits', () => {
    const text = issueMarkdown({ key: 'DEMO-1', fields: { summary: '需求', description: '原始 wiki 文本', comment: { comments: [], total: 100 } } });
    expect(text).toContain('原始 wiki 文本');
    expect(text).toContain('comment list --all');
    expect(text).toContain('有损');
  });
  test('terminal control characters are stripped from Markdown', () => {
    expect(adfText('a\u001b[31mb')).not.toContain('\u001b');
  });
});

test('bundled Jira Skill is available offline without loading profile configuration', async () => {
  await writeFile(env.JIRA_CONFIG!, 'invalid JSON');
  const result = await cli(['skills', 'show']);
  expect(result.code).toBe(0);
  expect(result.stdout).toBe(await readFile(new URL('../skills/jira-cli/SKILL.md', import.meta.url), 'utf8'));
  expect(result.stdout).toContain('comment list');
  expect(result.stderr).toBe('');
});
