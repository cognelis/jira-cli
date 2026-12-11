import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { fixtureResponse } from './fixture-response.mjs';
const exec = promisify(execFile);
const root = resolve(import.meta.dirname, '..');
const temporary = await mkdtemp(join(tmpdir(), 'jira-package-'));
const requests = [];
const mocked = process.argv.includes('--mock-transport');
const requestLog = join(temporary, 'requests.ndjson');
const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
  requests.push({ path: url.pathname, query: url.searchParams, body, method: request.method, authorization: request.headers.authorization });
  response.setHeader('content-type', 'application/json');
  const result = fixtureResponse(url, body);
  response.statusCode = result.status ?? 200;
  response.end(JSON.stringify(result.body));
});
try {
  // Even during a publish dry run, the local install test needs a real tarball.
  const npmEnv = { ...process.env, npm_config_dry_run: 'false', npm_config_cache: join(temporary, 'npm-cache'), npm_config_update_notifier: 'false' };
  const packed = await exec('npm', ['pack', '--json', '--pack-destination', temporary], { cwd: root, env: npmEnv });
  // npm 11 returns an array and npm 12 returns an object keyed by package name.
  const packages = Object.values(JSON.parse(packed.stdout));
  assert.equal(packages.length, 1, 'Expected npm pack to produce one package');
  const [pack] = packages;
  assert.equal(pack.name, '@cognelis/jira-cli');
  assert(pack.files.some(f => f.path === 'dist/cli.js'));
  assert(pack.files.some(f => f.path === 'skills/jira-cli/SKILL.md'));
  assert(pack.files.some(f => f.path === 'bin/jira-cli.mjs'));
  assert(pack.files.every(f => !/^(src|tests|node_modules)\//.test(f.path)));
  assert(pack.files.every(f => !/\.env|config\.json|token/.test(f.path)));
  const install = join(temporary, 'install');
  await exec('npm', ['install', '--prefix', install, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', join(temporary, pack.filename)], { env: npmEnv });
  const installedPackage = join(install, 'node_modules/@cognelis/jira-cli');
  const bin = join(installedPackage, 'bin/jira-cli.mjs');
  assert.equal(JSON.parse(await readFile(join(installedPackage, 'package.json'))).license, 'MIT');
  const license = await readFile(join(installedPackage, 'LICENSE'), 'utf8');
  assert.match(license, /^MIT License/);
  assert.equal(license, await readFile(join(root, 'LICENSE'), 'utf8'));
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('JIRA_')) delete env[key];
  env.JIRA_CONFIG = join(temporary, 'config.json');
  env.JIRA_TOKEN = 'token-smoke';
  env.NO_PROXY = '127.0.0.1,localhost';
  if (!mocked) await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const base = mocked ? 'https://jira-fixture.invalid' : `http://127.0.0.1:${server.address().port}`;
  env.JIRA_BASE_URL = base;
  env.JIRA_SMOKE_REQUEST_LOG = requestLog;
  const preload = mocked ? ['--import', pathToFileURL(join(root, 'scripts/fixture-preload.mjs')).href] : [];
  function run(args, overrides = {}, input) {
    const child = exec(process.execPath, [...preload, bin, ...args], {env: {...env, ...overrides}, cwd: temporary, timeout: 10000});
    if (input !== undefined) child.child.stdin.end(input);
    return child;
  }
  async function data(args, overrides) { return JSON.parse((await run(args, overrides)).stdout).data; }
  assert.equal((await data(['version'])).version, JSON.parse(await readFile(join(root, 'package.json'))).version);
  assert.equal((await run(['skill', 'show'])).stdout, await readFile(join(root, 'skills/jira-cli/SKILL.md'), 'utf8'));
  const genericFile = join(temporary, 'nested', 'profile-list.json');
  assert.equal((await run(['profile', 'list', '--out-file', genericFile])).stdout, '');
  assert.deepEqual(JSON.parse(await readFile(genericFile, 'utf8')), {
    schemaVersion: '1', command: 'profile.list', data: {current: null, profiles: []}, meta: {},
  });
  assert.equal((await run(['-v'])).stdout.trim(), (await data(['version'])).version);
  const skillEnv = {HOME: temporary, CLAUDE_CONFIG_DIR: join(temporary, 'claude')};
  const installed = await data(['skills', 'install'], skillEnv);
  assert.deepEqual(installed.map(row => row.status), ['installed', 'installed']);
  await writeFile(join(installed[0].path, 'user.md'), 'keep me');
  await writeFile(installed[0].filePath, 'modified');
  assert.deepEqual((await data(['skills', 'status'], skillEnv))[0].changedFiles, ['SKILL.md']);
  assert.deepEqual((await data(['skills', 'install'], skillEnv)).map(row => row.status), ['updated', 'unchanged']);
  assert.equal(await readFile(join(installed[0].path, 'user.md'), 'utf8'), 'keep me');
  if (process.platform !== 'win32') {
    const managedConfig = join(temporary, 'managed.json');
    const isolated = {JIRA_CONFIG: managedConfig, JIRA_TOKEN: undefined, JIRA_BASE_URL: undefined};
    await assert.rejects(run(['config', 'set', 'credential-store', 'file'], isolated),
      error => JSON.parse(error.stderr).error.code === 'CONFIRMATION_REQUIRED');
    // A previously confirmed file-backed installation. This fixture never accesses a real keychain.
    await writeFile(managedConfig, JSON.stringify({schemaVersion: 1, credentialStore: 'file', profiles: {}}), {mode: 0o600});
    await run(['profile', 'add', 'managed', '--base-url', base, '--auth', 'bearer', '--activate'], isolated);
    const login = await run(['auth', 'login', '--token-stdin'], isolated, 'fixture-managed-token\n');
    assert.equal(JSON.parse(login.stdout).data.verified, true);
    assert(!login.stdout.includes('fixture-managed-token'));
    assert.equal((await data(['auth', 'status'], isolated)).credentialSource, 'file');
    assert.equal((await data(['config', 'set', 'credential-store', 'keychain'], isolated)).migrated, 0);
    assert.equal((await data(['auth', 'check'], isolated)).authenticated, true);
    assert(!(await readFile(managedConfig, 'utf8')).includes('fixture-managed-token'));
    await run(['auth', 'logout'], isolated);
    assert.equal((await readdir(managedConfig + '.credentials')).length, 0);
  }
  const help = (await run(['--help'])).stdout;
  assert(help.includes('issue get') && help.includes('jira-cli init'));
  assert((await run(['completion', 'zsh'])).stdout.startsWith('#compdef jira-cli'));
  assert.match((await run(['version', '--format', 'text'])).stdout, /^jira-cli /);
  await assert.rejects(run(['init']), error => {
    assert.equal(JSON.parse(error.stderr).error.code, 'TTY_REQUIRED');
    assert.equal(error.stdout, '');
    return true;
  });
  assert.equal((await data(['issue', 'get', `${base}/browse/DEMO-101`])).fields.description.type, 'doc');
  const markdown = await run(['issue', 'get', 'DEMO-101', '--format', 'markdown']);
  assert(markdown.stdout.includes('测试需求说明'));
  assert(markdown.stderr.includes('incomplete'));
  assert.equal((await data(['comment', 'list', 'DEMO-101', '--all'])).items.length, 3);
  const first = await run(['search', 'project=DEMO', '--format', 'ndjson']);
  assert.deepEqual(JSON.parse(first.stdout), { key: 'DEMO-1' });
  const cursor = JSON.parse(first.stderr)._notice.pagination.nextCursor;
  const second = await run(['search', 'project=DEMO', '--format', 'ndjson', '--cursor', cursor]);
  assert.deepEqual(JSON.parse(second.stdout), { key: 'DEMO-2' });
  assert.equal(second.stderr, '');
  assert.equal((await data(['search', 'project=DEMO', '--all'])).items.length, 2);
  assert.equal((await data(['search', 'project=DEMO', '--all'], { JIRA_FLAVOR: 'cloud', JIRA_USERNAME: 'me@example.com' })).items.length, 2);
  assert.equal((await data(['attachment', 'list', 'DEMO-101'])).items[0].filename, 'design.pdf');
  assert.equal((await data(['issue', 'transitions', 'DEMO-101'])).items[0].id, '21');
  assert.equal((await data(['project', 'list'])).items[0].key, 'DEMO');
  assert.equal((await data(['project', 'list', '--all'], { JIRA_FLAVOR: 'cloud', JIRA_USERNAME: 'me@example.com' })).items[0].key, 'DEMO');
  assert.equal((await data(['project', 'get', 'DEMO'])).name, 'Example');
  assert.equal((await data(['field', 'list'])).items[0].id, 'customfield_10001');
  assert.equal((await data(['whoami'])).name, 'tester');
  assert.equal((await data(['doctor'])).authenticated, true);
  const output = join(temporary, 'output.json'); await writeFile(output, 'keep');
  await assert.rejects(run(['issue', 'get', 'DEMO-403', '--out', output]), e => {
    assert.equal(e.code, 3); assert.equal(e.stdout, '');
    assert.equal(JSON.parse(e.stderr).error.code, 'FORBIDDEN');
    assert(!e.stderr.includes('token-smoke')); return true;
  });
  assert.equal(await readFile(output, 'utf8'), 'keep');
  await assert.rejects(run(['search', 'invalid-pagination-fixture', '--all', '--out', output]), e => {
    assert.equal(e.code, 5); assert.equal(e.stdout, '');
    assert.equal(JSON.parse(e.stderr).error.code, 'INVALID_PAGINATION'); return true;
  });
  assert.equal(await readFile(output, 'utf8'), 'keep');
  const inferredConfig = join(temporary, 'inferred-config.json');
  await run(['config', 'set', 'cloud', '--base-url', 'https://org.atlassian.net', '--username', 'me@example.com'], { JIRA_CONFIG: inferredConfig });
  const inferred = JSON.parse(await readFile(inferredConfig, 'utf8')).profiles.cloud;
  assert.equal(inferred.flavor, 'cloud'); assert.equal(inferred.auth, 'basic');
  if (process.platform !== 'win32') {
    const fifo = join(temporary, 'credential.fifo');
    await exec('mkfifo', [fifo]);
    await assert.rejects(run(['whoami'], { JIRA_TOKEN: undefined, JIRA_TOKEN_FILE: fifo }), e => {
      assert.equal(e.code, 3);
      assert.equal(JSON.parse(e.stderr).error.code, 'CREDENTIAL_FILE'); return true;
    });
  }
  if (mocked) requests.push(...(await readFile(requestLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line)));
  assert(requests.some(r => r.path.endsWith('/search/jql') && r.authorization === `Basic ${Buffer.from('me@example.com:token-smoke').toString('base64')}`));
  assert(requests.some(r => r.authorization === 'Bearer token-smoke'));
  assert(requests.every(r => r.method === 'GET' || (r.method === 'POST' && /\/search(?:\/jql)?$/.test(r.path))));
  const packageRequestCount = requests.length;
  // Exercise the repository's live runner against the same fixture without contacting Jira.
  const liveEnv = { ...env, ...(mocked ? { NODE_OPTIONS: `--import=${preload[1]}` } : {}) };
  const live = (issue, overrides = {}, args = []) => exec(process.execPath, [join(root, 'scripts/live-smoke.mjs'), '--issue', issue, ...args], {
    env: { ...liveEnv, ...overrides }, cwd: temporary, timeout: 15000,
  });
  const passed = JSON.parse((await live('DEMO-101')).stdout);
  assert.equal(passed.ok, true);
  assert.equal(passed.checks.length, 6);
  const readable = await live('DEMO-101', {}, ['--format', 'text']);
  assert(readable.stdout.includes('✓ doctor'));
  assert(readable.stdout.includes('3 条评论'));
  assert(!readable.stdout.includes('comment 1'));
  const tokenFile = join(temporary, 'work-token');
  await writeFile(tokenFile, 'test-profile-token', { mode: 0o600 });
  await run(['config', 'set', 'work', '--base-url', base, '--auth', 'basic', '--username', 'fixture-user', '--token-file', tokenFile]);
  const extended = await live('DEMO-101', { JIRA_TOKEN: undefined, JIRA_BASE_URL: undefined }, ['--profile', 'work', '--extended']);
  const report = JSON.parse(extended.stdout);
  assert.equal(report.ok, true);
  assert.deepEqual(report.commentPagination, { issueKey: 'DEMO-101', pageSizes: [1, 1, 1], distinctComments: 3, autoPaginationMatched: true });
  assert.deepEqual(report.attachmentSample, { issueKey: 'DEMO-2', attachmentCount: 1, verifiedFields: ['id', 'filename', 'mimeType', 'size', 'content'] });
  for (const sensitive of ['sample.pdf', '/attachment/8', 'test-profile-token', 'fixture-user', 'comment 1']) assert(!extended.stdout.includes(sensitive));
  await assert.rejects(live('DEMO-101', { JIRA_FLAVOR: 'cloud', JIRA_USERNAME: 'me@example.com' }), error => {
    const report = JSON.parse(error.stdout);
    const failed = report.checks.at(-1);
    assert.equal(error.code, 1);
    assert.equal(report.ok, false);
    assert.equal(failed.command, 'search by issue key');
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'LIVE_CHECK_CONTRACT');
    return true;
  });
  await assert.rejects(live('DEMO-403'), error => {
    const failed = JSON.parse(error.stdout).checks.at(-1);
    assert.equal(failed.error.status, 403);
    assert.equal(failed.error.code, 'FORBIDDEN');
    assert(!error.stdout.includes('denied'));
    return true;
  });
  if (process.env.TESTED_PACKAGE_DIR) {
    await copyFile(join(temporary, pack.filename), join(process.env.TESTED_PACKAGE_DIR, pack.filename));
  }
  console.log(`Package smoke passed: installed npm tarball, Node runtime, ${packageRequestCount} ${mocked ? 'mocked fetch' : 'real loopback HTTP'} requests, Data Center + Cloud, pagination and error redaction. Live runner fixture checks passed.`);
} finally {
  server.closeAllConnections();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await rm(temporary, { recursive: true, force: true });
}
