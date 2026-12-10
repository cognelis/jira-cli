import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { checkAttachmentSample, checkCommentPages } from './live-collections.mjs';

const exec = promisify(execFile);
const bin = resolve(import.meta.dirname, '../bin/jira-cli.mjs');
const report = { checks: [], warnings: [] };
let format = process.stdout.isTTY ? 'text' : 'json';
try {
  const { values } = parseArgs({ options: {
    issue: { type: 'string' }, profile: { type: 'string' }, config: { type: 'string' },
    'base-url': { type: 'string' }, flavor: { type: 'string' }, extended: { type: 'boolean' }, format: { type: 'string' },
  }, strict: true, allowPositionals: false });
  format = values.format ?? format;
  if (!['text', 'json'].includes(format)) throw new Error('Invalid report format.');
  if (!values.issue) throw new Error('Usage: npm run test:live -- --issue KEY_OR_URL [--profile NAME]');
  const { issue: ref, extended, format: reportFormat, ...connection } = values;
  const globalArgs = Object.entries(connection).flatMap(([k, v]) => [`--${k}`, v]);
  async function check(command, action) {
    const started = performance.now();
    let outputBytes = 0;
    async function read(args, json = true) {
      let result;
      try {
        result = await exec(process.execPath, [bin, ...globalArgs, '--retries', '0', '--timeout', '10', ...args], {
          env: process.env, timeout: 60000, maxBuffer: 16 * 1024 * 1024,
        });
      } catch (error) {
        // Never propagate execFile output or server-supplied messages.
        const failure = new Error('CLI command failed.');
        try {
          const details = error.stderr.trim() ? JSON.parse(error.stderr.trim()).error : JSON.parse(error.stdout.trim()).data.error;
          const { code, status, reason, hint } = details;
          failure.detail = { code, status, reason, hint };
        } catch {}
        throw failure;
      }
      outputBytes += Buffer.byteLength(result.stdout);
      return json ? JSON.parse(result.stdout).data : result.stdout;
    }
    try {
      const data = await action(read);
      report.checks.push({ command, ok: true, elapsedMs: Math.round(performance.now() - started), outputBytes });
      return data;
    } catch (error) {
      const detail = error instanceof assert.AssertionError ? { code: 'LIVE_CHECK_CONTRACT', message: error.message } :
        error.detail ?? { code: 'LIVE_CHECK_FAILED', message: 'CLI failed, timed out or returned invalid output.' };
      report.checks.push({ command, ok: false, elapsedMs: Math.round(performance.now() - started), error: detail });
      throw error;
    }
  }
  function invoke(command, args, verify, json = true) {
    return check(command, async read => {
      const data = await read(args, json);
      verify(data);
      return data;
    });
  }
  await invoke('doctor', ['doctor'], data =>
    assert(data?.authenticated === true, 'Doctor did not verify an authenticated identity.'));
  const issue = await invoke('issue get', ['issue', 'get', ref], data =>
    assert(typeof data?.key === 'string' && /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(data.key), 'Issue response has no valid key.'));
  await invoke('search by issue key', ['search', `key = ${issue.key}`, '--fields', 'summary,status'], data =>
    assert(Array.isArray(data?.items) && data.items.length === 1 && data.items[0]?.key === issue.key,
      'Exact search did not return the expected issue. Check search permissions or indexing delay.'));
  const comments = await invoke('comment list', ['comment', 'list', issue.key, '--all', '--max-pages', '5'], data =>
    assert(Array.isArray(data?.items) && data.hasMore === false && data.nextCursor === null, 'Comment pagination did not finish.'));
  const attachments = await invoke('attachment list', ['attachment', 'list', issue.key], data =>
    assert(Array.isArray(data?.items) && data.items.every(row => row?.id != null && typeof row.filename === 'string'),
      'Attachment response is missing metadata.'));
  await invoke('issue Markdown', ['issue', 'get', issue.key, '--format', 'markdown'], markdown =>
    assert(markdown.startsWith(`# ${issue.key}: `), 'Markdown heading has no matching issue key.'), false);
  report.issueKey = issue.key;
  report.commentCount = comments.items.length;
  report.attachmentCount = attachments.items.length;
  if (extended) {
    report.commentPagination = await check('comment pagination', read => checkCommentPages(read, issue.key, comments.items));
    report.attachmentSample = await check('attachment metadata', read => checkAttachmentSample(read, issue.key));
  }
  report.ok = true;
} catch {
  report.ok = false;
  report.message = report.checks.length ? 'Live checks did not complete; inspect the failed check.' : 'Usage: npm run test:live -- --issue KEY_OR_URL [--profile NAME] [--config FILE] [--base-url URL] [--flavor cloud|datacenter] [--extended] [--format text|json]';
  process.exitCode = 1;
}
// No issue descriptions, comments, attachment URLs or credential values are saved.
if (format === 'text') {
  console.log(`Jira 实测${report.issueKey ? ' · ' + report.issueKey : ''}  ${report.ok ? '通过' : '失败'}`);
  for (const check of report.checks) {
    console.log(`  ${check.ok ? '✓' : '✗'} ${check.command}  ${check.elapsedMs} ms`);
    if (!check.ok) console.log(`    ${check.error.code}  ${check.error.hint ?? check.error.message ?? ''}`);
  }
  if (report.commentCount !== undefined) console.log(`主任务：${report.commentCount} 条评论，${report.attachmentCount} 个附件`);
  if (report.commentPagination) console.log(`逐页评论数：${report.commentPagination.pageSizes.join(' / ')}，与自动翻页一致`);
  if (report.attachmentSample) console.log(`附件样本：${report.attachmentSample.issueKey}，${report.attachmentSample.attachmentCount} 个，${report.attachmentSample.verifiedFields.join(', ')} 已验证`);
  if (!report.checks.length) console.log(report.message);
} else process.stdout.write(JSON.stringify(report, null, 2) + '\n');
