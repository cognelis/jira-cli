import assert from 'node:assert/strict';

// A transport fixture, never loaded by the published CLI.
export function fixtureResponse(url, body) {
  const issue = { key: 'DEMO-101', fields: { summary: '中文任务', description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: '测试需求说明' }] }] }, status: { name: 'Open' }, attachment: [{ id: '55', filename: 'design.pdf' }], comment: { total: 3, comments: [] } } };
  const path = url.pathname.replace(/^\/rest\/api\/[23]/, '');
  if (path === '/issue/DEMO-2') return { body: { fields: { attachment: [
    { id: '8', filename: 'sample.pdf', mimeType: 'application/pdf', size: 12, content: new URL('/attachment/8', url).href },
  ] } } };
  if (path === '/issue/DEMO-403') return { status: 403, body: { errorMessages: ['token-smoke denied'] } };
  if (path === '/issue/DEMO-101') return { body: issue };
  if (path === '/issue/DEMO-101/comment') {
    const start = Number(url.searchParams.get('startAt'));
    return { body: { startAt: start, maxResults: 1, total: 3, comments: [{ id: String(start + 1), body: `comment ${start + 1}` }] } };
  }
  if (path === '/issue/DEMO-101/transitions') return { body: { transitions: [{ id: '21', name: 'Done' }] } };
  if (path === '/search') {
    if (body.jql === 'project = "DEMO" AND key != DEMO-101 AND attachments IS NOT EMPTY ORDER BY updated DESC') {
      assert.deepEqual(body.fields, ['key']);
      return { body: { issues: [{ key: 'DEMO-403' }, { key: 'DEMO-2' }], total: 2 } };
    }
    if (body.jql === 'key = DEMO-101') return { body: { issues: [issue], startAt: 0, total: 1 } };
    if (body.jql === 'invalid-pagination-fixture') return { body: { issues: [{ key: 'DEMO-1' }], total: '100' } };
    return { body: { startAt: body.startAt, maxResults: 1, total: 2, issues: [{ key: `DEMO-${body.startAt + 1}` }] } };
  }
  if (path === '/search/jql') {
    assert.equal(body.startAt, undefined);
    if (body.jql === 'key = DEMO-101') return { body: { issues: [], isLast: true } };
    return { body: body.nextPageToken ? { issues: [{ key: 'DEMO-2' }], isLast: true } : { issues: [{ key: 'DEMO-1' }], nextPageToken: 'cloud-token', isLast: false } };
  }
  if (path === '/myself') return { body: url.pathname.startsWith('/rest/api/3/')
    ? { accountId: 'cloud-tester' } : { name: 'tester', displayName: 'Test User' } };
  if (path === '/serverInfo') return { body: { version: '8.20.10', deploymentType: 'Server' } };
  if (path === '/project') return { body: [{ key: 'DEMO' }] };
  if (path === '/project/search') return { body: { startAt: 0, values: [{ key: 'DEMO' }], isLast: true } };
  if (path === '/project/DEMO') return { body: { key: 'DEMO', name: 'Example' } };
  if (path === '/field') return { body: [{ id: 'customfield_10001', name: 'Example' }] };
  return { status: 404, body: {} };
}
