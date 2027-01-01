import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { run } from '../src/cli';
import { atomicWrite, baseUrl, connection, readConfig } from '../src/config';
import { adfText, issueCsv, issueMarkdown } from '../src/render';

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
  test('security completion follows the platform and the configured language', async () => {
    const menu = ['__complete', '--menu', 'config', 'set', 'credential-store', 'sec'];
    const mac = process.platform === 'darwin';
    expect((await cli(menu)).stdout.trim()).toBe(mac ? 'security\tmacOS keychain via security\tvalue' : '');
    await cli(['config', 'set', 'language', 'zh']);
    expect((await cli(menu)).stdout.trim()).toBe(mac ? 'security\t通过 security 访问 macOS 钥匙串\tvalue' : '');
  });
  test('help and version work offline even with broken configuration', async () => {
    await writeFile(env.JIRA_CONFIG!, 'not JSON');
    expect((await cli(['--help'])).stdout).toContain('comment list');
    expect((await cli(['version'])).json().schemaVersion).toBe('1');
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
    expect(JSON.parse(result.stderr).error.code).toBeString();
    expect(result.stderr).not.toContain('secret');
  });
  test('config set/use/show persist named profiles without secrets', async () => {
    expect((await cli(['config', 'set', 'work', '--base-url', 'https://jira.example.com', '--activate'])).code).toBe(0);
    expect((await cli(['config', 'set', 'cloud', '--base-url', 'https://org.atlassian.net', '--flavor', 'cloud', '--username', 'me@example.com'])).code).toBe(0);
    expect((await cli(['config', 'use', 'cloud'])).code).toBe(0);
    const data = (await cli(['config', 'show'])).json().data;
    expect(data.current).toBe('cloud');
    expect(data.profiles.find((p: {name: string}) => p.name === 'cloud').auth).toBe('basic');
    expect(data.profiles.find((p: {name: string}) => p.name === 'work').flavor).toBe('datacenter');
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
    expect(result.code).toBe(3);
    expect(result.stderr).not.toContain('secret');
  });
  test('config override cannot move a profile credential to another host', async () => {
    await cli(['config', 'set', 'work', '--activate', '--base-url', 'https://jira.example.com']);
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
      expect(result.stderr).toBe('');
      expect(result.json().data).toMatchObject({healthy: false, authenticated: false, error: {code: 'INVALID_RESPONSE'}});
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

test('skill maintenance uses only the selected agent directory, even with broken Jira config', async () => {
  const home = { HOME: directory, CLAUDE_CONFIG_DIR: join(directory, 'claude') };
  await writeFile(env.JIRA_CONFIG!, 'broken');
  const command = (args: string[]) => cli(args, home);
  expect((await command(['config', 'path'])).json().data.path).toBe(env.JIRA_CONFIG);
  expect((await command(['help', 'skill'])).stdout).toContain('skills install');
  expect((await command(['version', '--raw'])).json()).toEqual((await command(['version'])).json().data);
  expect((await command(['-V', '--output', 'table'])).stdout).toMatch(/^\d+\.\d+\.\d+\n$/);
  expect((await command(['-V'])).stdout.trim()).toBe((await command(['version'])).json().data.version);
  const markdown = (await command(['skill', 'show'])).stdout;
  expect(markdown).toStartWith('---\n');
  expect((await command(['skills', 'show'])).stdout).toBe(markdown);
  const status = async () => (await command(['skill', 'status', '--output', 'json'])).json().data;
  expect((await status()).map((r: {status: string}) => r.status)).toEqual(['missing', 'missing']);
  const install = () => command(['skills', 'install', '--target', 'claude']);
  const row = (await install()).json().data[0];
  expect(row.path).toBe(join(home.CLAUDE_CONFIG_DIR, 'skills', 'jira-cli'));
  expect(row.filePath).toBe(join(row.path, 'SKILL.md'));
  expect(await readFile(row.filePath, 'utf8')).toBe(markdown);
  expect((await status())[1]).toMatchObject({path: row.path, filePath: row.filePath, installedVersion: row.bundledVersion, missingFiles: [], changedFiles: []});
  expect((await status())[0]).toMatchObject({installedVersion: null, missingFiles: ['SKILL.md'], changedFiles: []});
  expect((await install()).json().data[0].status).toBe('unchanged');
  await writeFile(row.filePath, markdown.replace(/^metadata:\n  cli-version: .+$/m, 'version: 0.0.1'));
  expect((await status())[1]).toMatchObject({status: 'different', bundledVersion: row.bundledVersion, installedVersion: '0.0.1', changedFiles: ['SKILL.md'], missingFiles: []});
  expect((await install()).json().data[0].status).toBe('updated');
  expect((await command(['skill', 'status', '--output', 'table'])).stdout).toContain('current');
  expect((await command(['skill', 'install', '--target', 'invalid'])).code).toBe(2);
  expect((await command(['__complete', 'skill', 's'])).stdout).toContain('show\n');
});

test('profile editing detaches credentials when the destination changes and never deletes external files', async () => {
  const tokenFile = join(directory, 'token');
  await writeFile(tokenFile, 'fixture', { mode: 0o600 });
  const call = async (...args: string[]) => { const result = await cli(args); expect(result.code).toBe(0); return result.json().data; };
  await call('profile', 'add', 'work', '--activate', '--base-url', 'https://jira.example', '--token-file', tokenFile);
  await call('profile', 'update', 'work', '--site-url', 'https://site.example');
  expect((await call('auth', 'status')).credentialSource).toBe('file');
  await call('profile', 'update', 'work', '--base-url', 'https://other.example');
  expect((await call('auth', 'status')).credentialSource).toBe('none');
  expect((await cli(['profile', 'update', 'missing', '--username', 'test'])).code).toBe(3);
  await call('profile', 'update', 'work', '--token-file', tokenFile);
  await call('auth', 'logout');
  expect((await call('auth', 'status')).credentialSource).toBe('none');
  expect(await readFile(tokenFile, 'utf8')).toBe('fixture');
  await call('profile', 'remove', 'work');
  expect((await call('profile', 'list')).profiles).toEqual([]);
});

test('offline plans preserve the flavor-specific search request and export atomically', async () => {
  const path = join(directory, 'plan.json');
  for (const [flavor, apiPath] of [['cloud', '/rest/api/3/search/jql'], ['datacenter', '/rest/api/2/search']]) {
    const result = await cli(['--dry-run', 'search', 'project=DEMO', '--flavor', flavor, '--limit', '7', '--token-file', join(directory, 'missing'), '--out-file', path, '--raw']);
    expect(result.code).toBe(0);
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ method: 'POST', path: apiPath, executed: false, body: { jql: 'project=DEMO', maxResults: 7 } });
  }
  const before = await readFile(path, 'utf8');
  expect((await cli(['issue', 'get', 'bad/key', '--dry-run', '--out-file', path])).code).not.toBe(0);
  expect(await readFile(path, 'utf8')).toBe(before);
  expect((await cli(['config', 'use', 'bad', '--dry-run'])).code).not.toBe(0);
  expect((await cli(['__complete', '--menu', 'issue', 'g'])).stdout).toMatch(/^get\t[^\t]+\tcommand/);
});

test('generic export renders the same bytes as stdout for envelopes and literal artifacts', async () => {
  const target = join(directory, 'nested', 'result');
  for (const args of [['config', 'show'], ['version', '--raw'], ['completion', 'zsh'], ['skills', 'show', '--output', 'json'], ['-v'], ['--help']]) {
    const direct = await cli(args);
    const exported = await cli([...args, '--out-file', target]);
    expect(exported).toMatchObject({code: 0, stdout: '', stderr: ''});
    expect(await readFile(target, 'utf8')).toBe(direct.stdout);
  }
  for (const args of [['config', 'show', '--out-file', ''], ['version', '--version'], ['issue', 'get', 'ABC-1', '--timeout', '1', '--timeout-seconds', '2']]) {
    expect((await cli(args)).code).toBe(2);
  }
});

test('new profiles require explicit activation while an existing legacy name remains editable', async () => {
  const add = await cli(['profile', 'add', 'qa.eu', '--base-url', 'https://jira.example', '--description', 'Team QA']);
  expect(add.json().data).toMatchObject({name: 'qa.eu', profile: 'qa.eu', current: null});
  expect((await cli(['config', 'set', 'default-profile', 'qa.eu'])).json().data.value).toBe('qa.eu');
  expect((await cli(['profile', 'show'])).json().data).toMatchObject({name: 'qa.eu', profile: 'qa.eu', description: 'Team QA'});
  expect((await cli(['auth', 'status', '--config-file', env.JIRA_CONFIG!])).json().data).toMatchObject({profile: 'qa.eu', verified: false});
  expect((await cli(['__complete', 'config', 'show', '--config-f'])).stdout).toBe('--config-file\n');
  expect((await cli(['profile', 'add', '_qa', '--base-url', 'https://jira.example'])).code).toBe(2);
  const config = JSON.parse(await readFile(env.JIRA_CONFIG!, 'utf8'));
  config.profiles._qa = config.profiles['qa.eu'];
  await writeFile(env.JIRA_CONFIG!, JSON.stringify(config));
  expect((await cli(['profile', 'update', '_qa', '--description', 'Legacy QA'])).json().data).toMatchObject({name: '_qa', profile: '_qa'});
  expect((await cli(['profile', 'remove', 'qa.eu'])).json().data).toMatchObject({name: 'qa.eu', profile: 'qa.eu', current: null, removed: true});
  expect((await cli(['profile', 'list'])).json().data).toMatchObject({current: null, profiles: [{name: '_qa', description: 'Legacy QA'}]});
});

test('offline preview tolerates a corrupt implicit config while an explicit profile still fails', async () => {
  await writeFile(env.JIRA_CONFIG!, 'broken');
  const args = ['issue', 'get', 'ABC-1', '--dry-run', '--timeout-seconds', '2'];
  expect((await cli(args)).json().data.executed).toBe(false);
  expect((await cli([...args, '--profile', 'qa'])).code).toBe(3);
});

test('invalid table arguments produce text while raw and json request structured errors', async () => {
  const args = ['version', '--unknown-flag', '--output', 'table'];
  expect((await cli(args)).stderr).toStartWith('INVALID_ARGUMENT');
  for (const flag of ['--raw', '--json']) expect(JSON.parse((await cli([...args, flag])).stderr).error.code).toBe('INVALID_ARGUMENT');
  const report = await cli(['doctor', '--no-update-check']);
  expect(report.code).toBe(3);
  expect(report.stderr).toBe('');
  expect(report.json().data.checks).toContainEqual({name: 'configuration', status: 'fail', message: 'Set JIRA_BASE_URL or select a saved profile.'});
});

test('Skill installation preflights all targets and preserves user files when repairing a copy', async () => {
  const overrides = {HOME: directory, CLAUDE_CONFIG_DIR: join(directory, 'claude')};
  const names = ['codex', 'claude'];
  const install = async () => cli(['skills', 'install'], overrides);
  const status = async () => (await cli(['skills', 'status'], overrides)).json().data;
  const initial = await status();
  const codex = initial[0], claude = initial[1];
  const outside = join(directory, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'SKILL.md'), 'untouched');
  await mkdir(join(overrides.CLAUDE_CONFIG_DIR, 'skills'), {recursive: true});
  await symlink(outside, claude.path);
  expect((await status())[1]).toMatchObject({agent: 'claude', status: 'unreadable', unreadableFiles: ['SKILL.md']});
  expect((await install()).code).not.toBe(0);
  expect((await status())[0].status).toBe('missing');
  expect(await readFile(join(outside, 'SKILL.md'), 'utf8')).toBe('untouched');
  await rm(claude.path);
  expect((await install()).json().data.map((r: {agent: string}) => r.agent)).toEqual(names);
  const ownFile = join(codex.path, 'my-notes.md');
  await writeFile(ownFile, 'user notes');
  await writeFile(codex.filePath, 'edited');
  expect((await status())[0].changedFiles).toEqual(['SKILL.md']);
  expect((await install()).json().data.map((r: {status: string}) => r.status)).toEqual(['updated', 'unchanged']);
  expect(await readFile(ownFile, 'utf8')).toBe('user notes');
  await chmod(codex.filePath, 0o000);
  expect((await status())[0].unreadableFiles).toEqual(['SKILL.md']);
  expect((await install()).code).not.toBe(0);
  await chmod(codex.filePath, 0o600);
});

test('Skill target catalog, custom roots, previews and compatibility aliases work offline', async () => {
  const local = { HOME: directory, CLAUDE_CONFIG_DIR: join(directory, 'claude') };
  const skills = (...args: string[]) => cli(['skills', ...args], local);
  const roots = (await skills('targets')).json().data;
  expect(roots).toContainEqual({ target: 'agents', path: join(directory, '.agents/skills') });
  expect(roots).toContainEqual({ target: 'claude', path: join(directory, 'claude/skills') });
  expect((await skills('status', '--target', 'both')).json().data).toHaveLength(2);
  const dir = join(directory, 'custom root');
  expect((await skills('install', '--dir', dir, '--target', 'all')).code).toBe(2);
  expect((await skills('install', '--dir', dir, '--dry-run')).json().command).toBe('skills.plan');
  const preview = await skills('install', '--dir', dir, '--dry-run', '--output', 'table');
  expect(preview.stdout).toBe(`custom  missing  ${join(dir, 'jira-cli')}\n`);
  expect(await Bun.file(join(dir, 'jira-cli/SKILL.md')).exists()).toBe(false);
  expect((await skills('install', '--dir', dir)).json().data[0].agent).toBe('custom');
  expect((await skills('status', '--dir', dir)).json().data[0].status).toBe('current');
  expect((await skills('install', '--target', 'cursor')).json().data[0].path).toBe(join(directory, '.agents/skills/jira-cli'));
  expect((await skills('install', '--target', 'codex')).json().data[0].status).toBe('unchanged');
  expect((await skills('install', '--target', 'trae-cn')).json().data[0].path).toBe(join(directory, '.trae-cn/skills/jira-cli'));
  const link = join(directory, 'link');
  await symlink(dir, link);
  expect((await skills('install', '--dir', link)).code).not.toBe(0);
  expect((await skills('status', '--target', 'claude')).json().data[0].status).toBe('missing');
});

test('exports reject the active configuration before profile changes', async () => {
  const path = env.JIRA_CONFIG!;
  await writeFile(path, '{"schemaVersion":1,"profiles":{}}');
  const alias = join(directory, 'alias.json');
  await symlink(path, alias);
  const nested = join(directory, 'nested');
  await mkdir(nested);
  const link = join(nested, 'link');
  await symlink(nested, link);
  for (const flag of ['--out-file', '--out']) {
    for (const destination of [path, path + '.lock', path + '.credentials/report', directory, link + '/../config.json.lock']) {
      const result = await cli(['profile', 'add', 'demo', '--base-url', 'https://example.invalid', flag, destination]);
      expect(result.code).toBe(2);
      expect(result.stdout).toBe('');
      expect(await readFile(path, 'utf8')).toBe('{"schemaVersion":1,"profiles":{}}');
    }
  }
  expect((await cli(['version', '--out-file', alias])).code).toBe(2);
  expect(await readFile(path, 'utf8')).toBe('{"schemaVersion":1,"profiles":{}}');
});

test('Skill checks keep the status report and protect the files being inspected', async () => {
  const root = join(directory, 'project');
  const file = join(root, 'jira-cli', 'SKILL.md');
  const status = ['skill', 'status', '--dir', root];
  const install = ['skills', 'install', '--dir', root];
  const checked = await cli([...status, '--check']);
  expect(checked.code).toBe(1);
  expect(checked.stderr).toBe('');
  expect(checked.json()).toEqual((await cli(status)).json());
  expect((await cli([...install, '--check'])).code).toBe(2);
  expect((await cli([...install, '--out-file', file])).code).toBe(2);
  expect(await stat(root).catch(() => null)).toBeNull();
  expect((await cli(install)).code).toBe(0);
  expect((await cli([...status, '--check'])).code).toBe(0);
  const alias = join(directory, 'alias');
  await symlink(root, alias);
  await writeFile(file, 'local');
  for (const args of [status, install, [...install, '--dry-run']]) {
    for (const flag of ['--out', '--out-file']) {
      expect((await cli([...args, flag, join(alias, 'jira-cli/SKILL.md')])).code).toBe(2);
      expect(await readFile(file, 'utf8')).toBe('local');
    }
  }
  const report = join(root, 'report.json');
  const result = await cli([...status, '--check', '--out-file', report]);
  expect(result.code).toBe(1);
  expect(result.stdout).toBe('');
  expect(JSON.parse(await readFile(report, 'utf8')).data[0].changedFiles).toEqual(['SKILL.md']);
});

test.each(['cloud', 'datacenter'])('CSV export for %s follows pages and quotes spreadsheet cells', async flavor => {
  const args = ['--base-url', 'https://jira.example.com', '--auth', 'none', '--flavor', flavor, 'search', 'project=DEMO',
    '--format', 'csv', '--fields', 'summary,status,assignee,labels,customfield_1', '--all', '--limit', '1'];
  const first = { key: 'DEMO-1', fields: { summary: '修复 "A",\nB', status: {name:'Done'}, assignee: {displayName:'Tom'},
    labels: ['a','b'], customfield_1: ' =1+1' } };
  const last = { key: 'DEMO-2', fields: { summary: '@test', assignee:null } };
  const page = (i: number) => Response.json({issues:[i ? last : first], ...(flavor === 'cloud'
    ? (i ? {isLast:true} : {nextPageToken:'next'}) : {startAt:i, total:2, maxResults:1})});
  const mock = spyOn(globalThis, 'fetch').mockResolvedValueOnce(page(0)).mockResolvedValueOnce(page(1));
  try {
    const result = await cli(args);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe('"key","summary","status","assignee","labels","customfield_1"\r\n' +
      '"DEMO-1","修复 ""A"",\nB","Done","Tom","a, b","\' =1+1"\r\n"DEMO-2","\'@test","","","",""\r\n');
    expect(result.stderr).toBe('');
    mock.mockResolvedValueOnce(page(0));
    const one = await cli(args.filter(arg => arg !== '--all'));
    expect(JSON.parse(one.stderr)._notice.pagination.hasMore).toBe(true);
    expect(one.stdout).not.toContain('nextCursor');
    const target = join(directory, 'search.csv');
    await writeFile(target, 'existing');
    mock.mockResolvedValueOnce(page(0));
    expect((await cli([...args, '--out-file', target, '--max-pages', '1'])).code).toBe(5);
    expect(await readFile(target,'utf8')).toBe('existing');
  } finally { mock.mockRestore(); }
});

test('CSV keeps cascading options in a single escaped spreadsheet cell', () => {
  const rows = [
    { key: 'DEMO-1', fields: { region: { value: '=Asia', child: { value: '杭州, "HQ"' } } } },
    { key: 'DEMO-2', fields: { region: { value: 'Europe', child: null } } },
  ];
  expect(issueCsv(rows, ['region'])).toBe(
    '"key","region"\r\n"DEMO-1","\'=Asia / 杭州, ""HQ"""\r\n"DEMO-2","Europe"\r\n',
  );
});

test('CSV rejects ambiguous fields, previews and incompatible output modes', async () => {
  for (const extra of [['--fields','*all'], ['--fields','a,a'], ['--fields','a,,b'], ['--raw'], ['--json'], ['--dry-run']]) {
    expect((await cli(['search','project=DEMO','--format','csv', ...extra])).code).toBe(2);
  }
});
