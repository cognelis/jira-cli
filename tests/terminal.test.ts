import { expect, spyOn, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { run } from '../src/cli';
import { humanOutput } from '../src/render';

async function invoke(argv: string[], isTTY: boolean, env = {}) {
  let out = '', err = '';
  const code = await run(argv, env, { isTTY, out: s => { out += s; }, err: s => { err += s; } });
  return { code, out, err };
}

test('TTY is readable, explicit JSON and pipes remain machine-readable', async () => {
  expect((await invoke(['--version'], true)).out).toMatch(/^\d+\.\d+\.\d+\n$/);
  expect(JSON.parse((await invoke(['version', '--format=json'], true)).out).schemaVersion).toBe('1');
  expect(JSON.parse((await invoke(['version'], false)).out).command).toBe('version');
  expect((await invoke(['version', '--format', 'text'], false)).out).toMatch(/^jira-cli /);
  expect((await invoke(['nonesuch'], true)).err).toMatch(/^UNKNOWN_COMMAND/);
  expect(JSON.parse((await invoke(['nonesuch', '--format=json'], true)).err).error.code).toBe('UNKNOWN_COMMAND');
});

test('TTY --out defaults to a JSON file and reports its path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jira-output-'));
  try {
    const file = join(dir, 'version.json');
    expect((await invoke(['version', '--out', file], true)).out).toContain(file);
    expect(JSON.parse(await readFile(file, 'utf8')).schemaVersion).toBe('1');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('human list view includes summary, status and resumable pagination', () => {
  const text = humanOutput('search', {items: [{key: 'DEMO-1', fields: {summary: '示例', status: {name: '处理中'}}}], hasMore: true, nextCursor: 'sample-token'});
  for (const part of ['DEMO-1', '示例', '处理中', '--cursor sample-token']) expect(text).toContain(part);
  expect(humanOutput('attachment list', {items: []})).toContain('0 条');
  expect(humanOutput('comment list', {items: [{id: '1', body: {type: 'paragraph', content: [{type: 'text', text: '你好'}]}}]})).toContain('你好');
});

test('issue and comment text show the same readable comment with its link and timezone', () => {
  const comment = {id: '42', author: {displayName: '小李'}, created: '2024-01-02T03:04:05.123+0800',
    body: '参考 [文档|https://example.org/doc] 和 [https://example.org/list]'};
  const view = humanOutput('issue get', {key: 'DEMO-1', fields: {summary: '示例', description: null,
    comment: {comments: [comment], total: 3}}});
  expect(view).toStartWith('◆ DEMO-1  示例\n');
  expect(view).toContain('（无描述）');
  expect(view).toContain('1 / 3');
  expect(view).toContain('jira-cli comment list DEMO-1 --all');
  for (const text of [view, humanOutput('comment list', {items: [comment], total: 1})]) {
    expect(text).toContain('● 小李\n  2024-01-02 03:04:05 +08:00 · #42');
    expect(text).toContain('\n  参考 文档（https://example.org/doc） 和 https://example.org/list');
  }
});

test('search shares the issue heading and only shows requested metadata', () => {
  const terminal = {TERM: 'xterm-256color'};
  const issue = {key: 'DEMO-1', fields: {summary: '示例', status: {name: '完成'}, assignee: null}};
  const title = humanOutput('issue get', issue, terminal).split('\n')[0];
  const rows = {items: [issue, {key: 'DEMO-2', fields: {summary: '下一条'}}], total: 5, hasMore: true, nextCursor: 'next'};
  const output = humanOutput('search', rows, terminal);
  expect(output).toContain(title);
  const plain = humanOutput('search', rows);
  expect(plain).toContain('搜索结果（2 / 5 条）');
  expect(plain).toContain('状态 完成 · 负责人 未分配\n\n◆ DEMO-2  下一条\n\n下一页：--cursor next');
  expect(humanOutput('search', {items: []})).toBe('搜索结果（0 条）\n');
});

test('doctor groups server and verified identity, preserving plain text and diagnostic fields', () => {
  const data = {baseUrl: 'https://jira.example', flavor: 'datacenter', deploymentType: 'Server', serverVersion: '1.0',
    cliVersion: '0.4', authenticated: true, username: 'sample', displayName: '示例'};
  const colored = humanOutput('doctor', data, {TERM: 'xterm-256color'});
  expect(colored).toContain('\x1b[38;5;174m');
  const plain = humanOutput('doctor', data, {NO_COLOR: '1'});
  expect(colored.replace(/\x1b\[[\d;]+m/g, '')).toBe(plain);
  for (const part of ['Jira 连接诊断', '身份已验证', ...Object.values(data).filter(x => typeof x === 'string')]) expect(plain).toContain(String(part));
});

test('terminal styling is opt-out and never leaks into text exports or JSON', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jira-style-'));
  const env = {JIRA_CONFIG: join(dir, 'profiles.json'), JIRA_BASE_URL: 'https://jira.example', JIRA_AUTH: 'none', TERM: 'xterm-256color'};
  const fixture = {key: 'DEMO-1', fields: {summary: '任务', description: '第一段\n\n第二段'}};
  const fetcher = spyOn(globalThis, 'fetch');
  const render: typeof invoke = (...params) => {
    fetcher.mockResolvedValueOnce(Response.json(fixture));
    return invoke(...params);
  };
  const args = ['issue', 'get', 'DEMO-1'];
  try {
    const colored = await render(args, true, env);
    expect(colored.code).toBe(0);
    expect(colored.out).toContain('\x1b[38;5;174m');
    const plain = colored.out.replace(/\x1b\[[\d;]+m/g, '');
    expect(plain).toContain('  第一段\n\n  第二段');
    expect((await render(args, true, {...env, NO_COLOR: '1'})).out).toBe(plain);
    expect((await render(args, true, {...env, TERM: 'dumb'})).out).toBe(plain);
    expect((await render([...args, '--format=text'], false, env)).out).toBe(plain);
    const path = join(dir, 'task.txt');
    expect((await render([...args, '--format=text', '--out', path], true, env)).code).toBe(0);
    expect(await readFile(path, 'utf8')).toBe(plain);
    expect(JSON.parse((await render([...args, '--format=json'], true, env)).out).data.key).toBe('DEMO-1');
  } finally {
    fetcher.mockRestore();
    await rm(dir, {recursive: true, force: true});
  }
});

test('zsh menu describes commands and options without adding descriptions to inserted values', async () => {
  const menu = async (...words: string[]) => (await invoke(['__complete', '--describe', ...words], false)).out.trim().split('\n');
  expect(await menu('issue', '')).toContain('get:Show issue details');
  expect(await menu('comment', 'list', 'DEMO-1', '--a')).toContain('--all:Read all pages');
  expect(await menu('issue', 'get', 'DEMO-1', '--format', 'm')).toEqual(['markdown']);
});

test('profiles share saved configuration with config commands and work without credentials', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jira-profile-'));
  const env = {JIRA_CONFIG: join(dir, 'config.json')};
  const call = async (...args: string[]) => JSON.parse((await invoke(args, false, env)).out);
  try {
    expect((await call('config', 'show')).data.language).toBe('en');
    await call('config', 'set', 'language', 'zh');
    expect((await invoke(['__complete', '--menu', 'issue', 'g'], false, env)).out).toContain('get\t查看任务详情\tcommand');
    expect((await call('profile')).data.profiles).toEqual([]);
    await call('config', 'set', 'one', '--base-url', 'https://one.example');
    await call('profile', 'add', 'two', '--base-url', 'https://two.example', '--token-file', join(dir, 'missing'));
    expect((await call('profile', 'list')).data.profiles.map((p: {name: string}) => p.name)).toEqual(['one', 'two']);
    expect((await invoke(['profile', 'show'], false, env)).code).toBe(3);
    await call('config', 'set', 'default-profile', 'one');
    expect((await call('profile', 'show')).data.profile).toBe('one');
    expect((await call('--profile', 'one', 'profile', 'show', 'two')).data.baseUrl).toBe('https://two.example');
    expect((await call('profile', 'use', 'two')).data.current).toBe('two');
    expect((await call('config', 'show')).data.current).toBe('two');
    expect((await invoke(['profile'], true, env)).out).toContain('* two');
    expect((await invoke(['__complete', 'profile', 'use', 'tw'], false, env)).out).toBe('two\n');
    expect((await invoke(['__complete', 'profile', ''], false, env)).out).toContain('list\n');
    expect((await invoke(['profile', 'add', 'two', '--base-url', 'https://other.example'], false, env)).code).not.toBe(0);
    expect((await invoke(['profile', 'use', 'missing'], false, env)).code).not.toBe(0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('offline completion uses CLI context and the selected config for profile names', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jira-complete-'));
  try {
    const config = join(dir, 'config.json');
    const env = {JIRA_CONFIG: config};
    await invoke(['config', 'set', 'work', '--base-url', 'https://jira.example'], false, env);
    const complete = async (...args: string[]) => (await invoke(['__complete', ...args], false, {JIRA_CONFIG: join(dir, 'empty')})).out.trim().split('\n');
    expect(await complete('iss')).toEqual(['issue']);
    expect(await complete('--profile', 'work', 'issue', 'g')).toEqual(['get']);
    expect(await complete('--config', config, '--profile=w')).toEqual(['--profile=work']);
    expect(await complete('search', 'project=DEMO', '--format', 'n')).toEqual(['ndjson']);
    expect(await complete('issue', 'get', 'DEMO-1', '')).toContain('--expand');
    expect(await complete('init', '--')).not.toContain('--out');
    expect((await invoke(['completion', 'zsh'], false)).out).toStartWith('#compdef jira-cli');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Cloud status lozenges keep their visible label in readable issue and comment views', () => {
  const body = {type: 'doc', content: [{type: 'paragraph', content: [
    {type: 'text', text: 'Review: '}, {type: 'status', attrs: {text: 'Approved', color: 'green'}},
  ]}]};
  expect(humanOutput('issue get', {key: 'DEMO-1', fields: {description: body}})).toContain('Review: Approved');
  expect(humanOutput('comment list', {items: [{id: '1', body}]})).toContain('Review: Approved');
});
