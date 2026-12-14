import { describe, test, expect } from 'bun:test';
import { JiraClient, type ListOptions } from '../src/client';
import type { Connection } from '../src/config';
import { CliError } from '../src/errors';

const options: ListOptions = { limit: 2, all: false, maxPages: 10 };
const config: Connection = { baseUrl: 'https://jira.example.com/jira', flavor: 'datacenter', auth: 'bearer', token: 'private-token', timeout: 1000, retries: 0 };
function fake(handler: (url: URL, init: RequestInit) => Response | Promise<Response>): typeof fetch {
  return ((input: string | URL | Request, init?: RequestInit) => Promise.resolve(handler(new URL(String(input)), init ?? {}))) as typeof fetch;
}
const json = (value: unknown, init?: ResponseInit) => Response.json(value, init);

describe('Jira API contract', () => {
  test('Data Center issue URL preserves context path, fields and PAT authentication', async () => {
    const client = new JiraClient(config, fake((url, init) => {
      expect(url.pathname).toBe('/jira/rest/api/2/issue/DEMO-101');
      expect(url.searchParams.get('fields')).toBe('summary,description');
      expect(init.redirect).toBe('manual');
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer private-token');
      return json({ key: 'DEMO-101', fields: { summary: '中文任务' } });
    }));
    expect((await client.issue('https://jira.example.com/jira/browse/DEMO-101?focusedCommentId=1', 'summary,description')).key).toBe('DEMO-101');
  });
  test('issue keys and numeric IDs are accepted; arbitrary URLs and paths are rejected', () => {
    const client = new JiraClient(config);
    expect(client.issueKey('demo-101')).toBe('DEMO-101');
    expect(client.issueKey('1234')).toBe('1234');
    for (const value of ['../myself', 'DEMO-1/../../x', 'https://evil.test/jira/browse/DEMO-1', 'https://jira.example.com/other/browse/DEMO-1', 'https://u:p@jira.example.com/jira/browse/DEMO-1']) {
      expect(() => client.issueKey(value)).toThrow(CliError);
    }
  });
  test('scoped Cloud gateway uses a separately configured browser site', async () => {
    const client = new JiraClient({ ...config, baseUrl: 'https://api.atlassian.com/ex/jira/cloud-id', siteUrl: 'https://org.atlassian.net', flavor: 'cloud', auth: 'basic', username: 'me@example.com' }, fake((url, init) => {
      expect(url.pathname).toBe('/ex/jira/cloud-id/rest/api/3/issue/DEMO-1');
      expect(new Headers(init.headers).get('authorization')).toBe(`Basic ${Buffer.from('me@example.com:private-token').toString('base64')}`);
      return json({ key: 'DEMO-1', fields: {} });
    }));
    await client.issue('https://org.atlassian.net/browse/DEMO-1');
  });
  test('Data Center search uses POST and follows actual row counts, not requested limits', async () => {
    const offsets: number[] = [];
    const client = new JiraClient(config, fake((url, init) => {
      expect(url.pathname).toBe('/jira/rest/api/2/search');
      expect(init.method).toBe('POST');
      const body = JSON.parse(String(init.body));
      expect(body.jql).toBe('project = DEMO ORDER BY key ASC');
      expect(body.fields).toEqual(['summary', 'status']);
      offsets.push(body.startAt);
      return json({ startAt: body.startAt, maxResults: 1, total: 3, issues: [{ key: `DEMO-${body.startAt + 1}` }] });
    }));
    const page = await client.search('project = DEMO ORDER BY key ASC', { ...options, all: true }, 'summary,status');
    expect(offsets).toEqual([0, 1, 2]);
    expect(page.items).toHaveLength(3);
    expect(page.hasMore).toBe(false);
  });
  test('cursor resumes a page but cannot be reused with another query or server', async () => {
    const client = new JiraClient(config, fake((_url, init) => {
      const body = JSON.parse(String(init.body));
      return json({ startAt: body.startAt, total: 3, issues: [{ key: `DEMO-${body.startAt + 1}` }] });
    }));
    const first = await client.search('project = DEMO', options);
    expect(first.hasMore).toBe(true);
    const second = await client.search('project = DEMO', { ...options, cursor: first.nextCursor! });
    expect(second.items).toEqual([{ key: 'DEMO-2' }]);
    await expect(client.search('project = OTHER', { ...options, cursor: first.nextCursor! })).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
    await expect(new JiraClient({ ...config, baseUrl: 'https://other.test' }).search('project = DEMO', { ...options, cursor: first.nextCursor! })).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
  });
  test('Cloud uses enhanced search with nextPageToken and no startAt', async () => {
    let call = 0;
    const client = new JiraClient({ ...config, flavor: 'cloud', auth: 'basic', username: 'me@example.com' }, fake((url, init) => {
      expect(url.pathname).toBe('/jira/rest/api/3/search/jql');
      const body = JSON.parse(String(init.body));
      expect(body.startAt).toBeUndefined();
      call++;
      if (call === 1) { expect(body.nextPageToken).toBeUndefined(); return json({ issues: [{ key: 'DEMO-1' }], nextPageToken: 'opaque/+=token', isLast: false }); }
      expect(body.nextPageToken).toBe('opaque/+=token');
      return json({ issues: [{ key: 'DEMO-2' }], isLast: true });
    }));
    expect((await client.search('project = DEMO', { ...options, all: true })).items).toHaveLength(2);
  });
  test('Cloud comments still use offset pagination and preserve ADF', async () => {
    let call = 0;
    const client = new JiraClient({ ...config, flavor: 'cloud' }, fake((url) => {
      expect(url.pathname).toBe('/jira/rest/api/3/issue/DEMO-1/comment');
      expect(url.searchParams.get('startAt')).toBe(String(call++));
      return json({ startAt: call - 1, total: 2, comments: [{ id: String(call), body: { type: 'doc', content: [] } }] });
    }));
    expect((await client.comments('DEMO-1', { ...options, all: true })).items).toHaveLength(2);
  });
  test('Data Center projects are an array; Cloud projects are paginated values', async () => {
    const dc = new JiraClient(config, fake(url => { expect(url.pathname.endsWith('/project')).toBe(true); return json([{ key: 'DEMO' }]); }));
    expect((await dc.projects(options)).items).toHaveLength(1);
    const cloud = new JiraClient({ ...config, flavor: 'cloud' }, fake(url => { expect(url.pathname.endsWith('/project/search')).toBe(true); return json({ values: [], isLast: true }); }));
    expect((await cloud.projects(options)).hasMore).toBe(false);
  });
  test('explicit isLast=false keeps following short project pages', async () => {
    const offsets: string[] = [];
    const client = new JiraClient({ ...config, flavor: 'cloud' }, fake(url => {
      const offset = url.searchParams.get('startAt')!; offsets.push(offset);
      return json({ startAt: Number(offset), maxResults: 50, values: [{ key: offset === '0' ? 'ONE' : 'TWO' }], isLast: offset !== '0' });
    }));
    expect((await client.projects({ ...options, all: true })).items).toHaveLength(2);
    expect(offsets).toEqual(['0', '1']);
  });
});

describe('failure boundaries', () => {
  test.each([401, 403, 404, 429, 500])('HTTP %d is structured and redacts credentials', async (status) => {
    const client = new JiraClient(config, fake(() => json({ errorMessages: ['problem private-token'] }, { status })));
    try { await client.request('/myself'); throw new Error('expected rejection'); } catch (e) {
      expect(e).toBeInstanceOf(CliError);
      expect((e as CliError).status).toBe(status);
      expect((e as Error).message).not.toContain('private-token');
    }
  });
  test.each(['none', 'basic', 'bearer'] as const)('401 identifies the attempted %s authentication mode', async auth => {
    const client = new JiraClient({ ...config, auth }, fake(() => json({}, { status: 401 })));
    await expect(client.request('/myself')).rejects.toMatchObject({
      code: 'UNAUTHORIZED', status: 401, exitCode: 3, hint: expect.stringContaining(`auth=${auth}`),
    });
  });
  test('Basic base64 credential is also removed from error messages', async () => {
    const secret = Buffer.from('me:private-token').toString('base64');
    const client = new JiraClient({ ...config, auth: 'basic', username: 'me' }, fake(() => json({ errorMessages: [secret] }, { status: 400 })));
    await expect(client.request('/myself')).rejects.toMatchObject({ message: 'Jira returned HTTP 400: [REDACTED]' });
  });
  test('does not follow SSO or cross-origin redirects', async () => {
    let calls = 0;
    const client = new JiraClient(config, fake((_url, init) => { calls++; expect(init.redirect).toBe('manual'); return new Response('', { status: 302, headers: { location: 'https://evil.test/?token=secret' } }); }));
    await expect(client.request('/myself')).rejects.toMatchObject({ code: 'AUTH_REDIRECT' });
    expect(calls).toBe(1);
  });
  test('HTML login and malformed JSON are not successful API responses', async () => {
    for (const r of [new Response('<html>login</html>'), new Response('{oops', { headers: { 'content-type': 'application/json' } })]) {
      await expect(new JiraClient(config, fake(() => r)).request('/myself')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    }
  });
  test('network failures do not expose request headers or raw exception text', async () => {
    const client = new JiraClient(config, fake(() => { throw new Error('private-token'); }));
    await expect(client.request('/myself')).rejects.toMatchObject({ code: 'NETWORK_ERROR', message: 'Jira request failed or timed out.' });
  });
  test('429 retry is bounded and honors Retry-After=0', async () => {
    let calls = 0;
    const client = new JiraClient({ ...config, retries: 2 }, fake(() => { calls++; return calls < 3 ? json({}, { status: 429, headers: { 'retry-after': '0' } }) : json({ ok: true }); }));
    expect(await client.request('/myself')).toEqual({ ok: true });
    expect(calls).toBe(3);
  });
  test('long Retry-After does not cause an unbounded wait', async () => {
    let calls = 0;
    const client = new JiraClient({ ...config, retries: 2 }, fake(() => { calls++; return json({}, { status: 429, headers: { 'retry-after': '120' } }); }));
    await expect(client.request('/myself')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(calls).toBe(1);
  });
  test('offset mismatch and empty incomplete page fail instead of losing results', async () => {
    for (const data of [{ startAt: 9, total: 20, issues: [{ key: 'DEMO-1' }] }, { startAt: 0, total: 2, issues: [] }]) {
      await expect(new JiraClient(config, fake(() => json(data))).search('project=DEMO', options)).rejects.toMatchObject({ code: 'INVALID_PAGINATION' });
    }
  });
  test('Cloud repeated token or missing next token fails', async () => {
    for (const data of [{ issues: [], nextPageToken: 'same', isLast: false }, { issues: [], isLast: false }]) {
      const client = new JiraClient({ ...config, flavor: 'cloud' }, fake(() => json(data)));
      await expect(client.search('project=DEMO', { ...options, all: true })).rejects.toMatchObject({ code: 'INVALID_PAGINATION' });
    }
  });
  test('page cap is an explicit error, not a partial success', async () => {
    const client = new JiraClient(config, fake(() => json({ startAt: 0, total: 10, issues: [{}] })));
    await expect(client.search('project=DEMO', { ...options, all: true, maxPages: 1 })).rejects.toMatchObject({ code: 'PAGE_LIMIT' });
  });
  test('oversized response is rejected', async () => {
    const client = new JiraClient(config, fake(() => new Response('x'.repeat(10 * 1024 * 1024 + 1))));
    await expect(client.request('/myself')).rejects.toMatchObject({ code: 'RESPONSE_TOO_LARGE' });
  });
});

test('numeric custom fields retain integer tokens through JSON serialization', async () => {
  const body = '{"fields":{"large":9007199254740993,"negative":-9007199254740993,"small":12,"text":"9007199254740993"}}';
  const client = new JiraClient(config, fake(() => new Response(body, {headers:{'content-type':'application/json'}})));
  expect(JSON.stringify(await client.issue('DEMO-1'))).toBe(body);
});

test('a final page cannot contradict a total or continuation token', async () => {
  for (const flavor of ['cloud', 'datacenter'] as const) {
    const page = flavor === 'cloud' ? {nextPageToken: 'another'} : {startAt: 0, total: 3};
    const client = new JiraClient({...config, flavor}, fake(() => json({...page, issues: [{}], isLast: true})));
    await expect(client.search('project=DEMO', {...options, all:true})).rejects.toMatchObject({code:'INVALID_PAGINATION'});
  }
});
