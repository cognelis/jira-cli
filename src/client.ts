import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { CliError, clean, items, object, networkError } from './errors';
import type { Connection } from './config';
import manifest from '../package.json';

export interface Page { items: unknown[]; nextCursor: string | null; hasMore: boolean; total?: number }
export interface ListOptions { limit: number; cursor?: string; all?: boolean; maxPages: number }
type Position = number | string;
export const searchFields = 'summary,status,assignee,priority,issuetype,project,updated';

export const defaultFields = 'summary,description,status,assignee,reporter,priority,issuetype,project,created,updated,labels,components,attachment,issuelinks,subtasks,duedate,comment';

export class RequestPreview extends Error {
  constructor(readonly plan: { executed: false; method: string; path: string; query: Record<string, string>; body?: unknown }) { super('Offline request preview'); }
}

export class JiraClient {
  readonly prefix: string;
  constructor(readonly config: Connection, private fetcher: (url: URL, init: RequestInit) => Promise<Response> = fetch, private preview = false) {
    this.prefix = `/rest/api/${config.flavor === 'cloud' ? '3' : '2'}`;
  }
  private redact(message: string): string {
    let result = clean(message);
    if (this.config.token) {
      result = result.replaceAll(this.config.token, '[REDACTED]');
      result = result.replaceAll(Buffer.from(`${this.config.username ?? ''}:${this.config.token}`).toString('base64'), '[REDACTED]');
    }
    return result.slice(0, 1000);
  }
  async request(path: string, query: Record<string, string> = {}, body?: unknown): Promise<unknown> {
    // Routes are constructed internally; callers cannot select another host or arbitrary writes.
    if (!/^\/[a-zA-Z0-9/_-]+$/.test(path)) throw new CliError('INVALID_ROUTE', 'Invalid Jira API route.');
    const url = new URL(`${this.config.baseUrl}${this.prefix}${path}`);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    if (this.preview) throw new RequestPreview({ executed: false, method: body === undefined ? 'GET' : 'POST', path: url.pathname, query, body });
    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': `jira-cli/${manifest.version}` };
    if (this.config.auth === 'bearer') headers.authorization = `Bearer ${this.config.token}`;
    if (this.config.auth === 'basic') headers.authorization = `Basic ${Buffer.from(`${this.config.username}:${this.config.token}`).toString('base64')}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      let text: string;
      try {
        response = await this.fetcher(url, {
          method: body === undefined ? 'GET' : 'POST', headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: 'manual', signal: AbortSignal.timeout(this.config.timeout),
        });
        // Do not print/forward redirect locations: SSO links may contain sensitive state.
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel();
          throw new CliError('AUTH_REDIRECT', 'Jira redirected the API request.', 3, 'Check the base URL and API authentication; browser SSO cookies are not reused.', response.status);
        }
        if ([429, 502, 503, 504].includes(response.status) && attempt < this.config.retries) {
          const retry = response.headers.get('retry-after');
          const seconds = retry === null ? (2 ** attempt) : /^\d+$/.test(retry) ? Number(retry) : Math.max(0, (Date.parse(retry) - Date.now()) / 1000);
          if (Number.isFinite(seconds) && seconds <= 10) {
            await response.body?.cancel();
            await delay(seconds * 1000);
            continue;
          }
        }
        const reader = response.body?.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        if (reader) {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > 10 * 1024 * 1024) { await reader.cancel(); throw new CliError('RESPONSE_TOO_LARGE', 'Response exceeds 10 MiB; request fewer fields or a smaller page.', 5); }
            chunks.push(value);
          }
        }
        text = Buffer.concat(chunks).toString('utf8');
      } catch (error) {
        if (error instanceof CliError) throw error;
        throw networkError(error);
      }
      let data: unknown;
      try {
        // Node 22+ provides the original number token. Keep oversized integers
        // numeric in JSON and NDJSON without rounding them through a JS Number.
        data = JSON.parse(text, (_key, value, context?: { source?: string }) => {
          if (typeof value === 'number' && !Number.isSafeInteger(value) && context?.source && /^-?\d+$/.test(context.source)) {
            return (JSON as typeof JSON & { rawJSON(source: string): unknown }).rawJSON(context.source);
          }
          return value;
        });
      } catch { data = undefined; }
      if (!response.ok) {
        const code = response.status === 401 ? 'UNAUTHORIZED' : response.status === 403 ? 'FORBIDDEN' : response.status === 404 ? 'NOT_FOUND' : response.status === 429 ? 'RATE_LIMITED' : 'HTTP_ERROR';
        let detail = '';
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          const d = data as Record<string, unknown>;
          const messages = Array.isArray(d.errorMessages) ? d.errorMessages.filter(v => typeof v === 'string') : [];
          if (d.errors && typeof d.errors === 'object') messages.push(...Object.values(d.errors).filter(v => typeof v === 'string'));
          detail = messages.join('; ');
        }
        const hints: Record<number, string> = {
          401: {
            none: 'auth=none sent no credential. Configure a Jira-specific REST credential for this site.',
            basic: 'auth=basic was rejected. Check the Jira username and credential, and confirm the site permits REST Basic authentication.',
            bearer: 'auth=bearer was rejected. Check the Jira token and site support. Native Jira PATs require 8.14+.',
          }[this.config.auth],
          404: 'The issue may not exist or may be hidden by project/issue security permissions.',
          429: 'Wait before retrying; server Retry-After may exceed the automatic retry budget.',
        };
        throw new CliError(code, this.redact(`Jira returned HTTP ${response.status}${detail ? `: ${detail}` : '.'}`),
          [401, 403].includes(response.status) ? 3 : 5, hints[response.status], response.status);
      }
      if (!response.headers.get('content-type')?.includes('json') || data === undefined) {
        throw new CliError('INVALID_RESPONSE', 'Jira returned non-JSON content, possibly an SSO login page.', 5, 'Use a REST API credential supported by this Jira instance.');
      }
      return data;
    }
  }

  async identity() {
    const user = object(await this.request('/myself'));
    const username = [user.name, user.accountId, user.key].find(id => typeof id === 'string' && id.trim());
    if (!username) throw new CliError('INVALID_RESPONSE', 'Jira /myself returned no account identifier.', 5);
    return { username, displayName: user.displayName ?? null };
  }

  issueKey(ref: string): string {
    if (/^\d+$/.test(ref) || /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(ref)) return ref.toUpperCase();
    let url: URL;
    try { url = new URL(ref); } catch { throw new CliError('INVALID_ISSUE', 'Expected an issue key, numeric ID or Jira /browse/KEY URL.'); }
    const site = new URL(this.config.siteUrl ?? this.config.baseUrl);
    if (url.origin !== site.origin || url.username || url.password) throw new CliError('ISSUE_HOST_MISMATCH', 'Issue URL does not match the configured Jira site.', 2, 'Select the matching profile; scoped Cloud API profiles need --site-url when configured.');
    const prefix = site.pathname.replace(/\/$/, '');
    const expected = url.pathname.slice(prefix.length);
    if (!url.pathname.startsWith(prefix) || !/^\/browse\/[A-Za-z][A-Za-z0-9_]*-\d+\/?$/.test(expected)) throw new CliError('INVALID_ISSUE', 'Expected a /browse/KEY URL within the configured site path.');
    return expected.split('/')[2].toUpperCase();
  }

  async issue(ref: string, fields = defaultFields, expand?: string): Promise<Record<string, unknown>> {
    return object(await this.request(`/issue/${this.issueKey(ref)}`, { fields, ...(expand ? { expand } : {}) }));
  }

  private fingerprint(path: string, query: unknown): string {
    return createHash('sha256').update(JSON.stringify([this.config.baseUrl, this.config.flavor, path, query])).digest('hex').slice(0, 24);
  }

  private decode(cursor: string | undefined, scope: string, tokenMode: boolean): Position {
    if (!cursor) return tokenMode ? '' : 0;
    try {
      if (cursor.length > 16384 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new Error();
      const c = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
      if (c.v !== 1 || c.scope !== scope || (tokenMode ? typeof c.pos !== 'string' || !c.pos : !Number.isSafeInteger(c.pos) || c.pos < 0)) throw new Error();
      return c.pos;
    } catch { throw new CliError('INVALID_CURSOR', 'Cursor does not belong to this server, query or command.'); }
  }

  async paginate(path: string, key: string, params: Record<string, unknown>, options: ListOptions, post = false, tokenMode = false): Promise<Page> {
    const scope = this.fingerprint(path, params);
    let pos = this.decode(options.cursor, scope, tokenMode);
    const seen = new Set<Position>([pos]);
    const collected: unknown[] = [];
    for (let pageNumber = 0; pageNumber < options.maxPages; pageNumber++) {
      const pagination = tokenMode ? (pos ? { nextPageToken: pos } : {}) : { startAt: pos };
      const payload = { ...params, ...pagination, maxResults: options.limit };
      const result = object(await this.request(path, post ? {} : Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, String(v)])), post ? payload : undefined));
      const rows = items(result[key]);
      // Optional metadata may be absent, but malformed metadata must not be
      // interpreted as end-of-results and silently truncate an --all request.
      for (const field of ['total', 'startAt', 'maxResults']) {
        if (result[field] !== undefined && (typeof result[field] !== 'number' || !Number.isSafeInteger(result[field]) || (result[field] as number) < 0)) {
          throw new CliError('INVALID_PAGINATION', `Server returned invalid ${field} pagination metadata.`, 5);
        }
      }
      if (result.isLast !== undefined && typeof result.isLast !== 'boolean') throw new CliError('INVALID_PAGINATION', 'Server returned invalid isLast pagination metadata.', 5);
      if (tokenMode && result.nextPageToken !== undefined && result.nextPageToken !== null && typeof result.nextPageToken !== 'string') throw new CliError('INVALID_PAGINATION', 'Server returned invalid nextPageToken pagination metadata.', 5);
      const total = typeof result.total === 'number' && Number.isSafeInteger(result.total) && result.total >= 0 ? result.total : undefined;
      let next: Position | null;
      if (tokenMode) {
        next = typeof result.nextPageToken === 'string' && result.nextPageToken ? result.nextPageToken : null;
        if (result.isLast === true && next !== null) throw new CliError('INVALID_PAGINATION', 'Cloud reported a final page with a continuation token.', 5);
        if (result.isLast === false && next === null) throw new CliError('INVALID_PAGINATION', 'Cloud reports more results but provides no nextPageToken.', 5);
      } else {
        if (result.startAt !== undefined && result.startAt !== pos) throw new CliError('INVALID_PAGINATION', 'Server returned a different pagination offset.', 5);
        const end = (pos as number) + rows.length;
        if (result.isLast === true && total !== undefined && end < total) {
          throw new CliError('INVALID_PAGINATION', 'Server reported a final page before the stated total was reached.', 5);
        }
        const pageSize = typeof result.maxResults === 'number' && result.maxResults > 0 ? result.maxResults : options.limit;
        next = result.isLast === true ? null : result.isLast === false ? end : (total !== undefined ? end >= total : rows.length < pageSize) ? null : end;
        if (rows.length === 0 && (result.isLast === false || (total !== undefined && end < total))) throw new CliError('INVALID_PAGINATION', 'Server returned an empty page while reporting more results.', 5);
      }
      collected.push(...rows);
      if (next !== null && seen.has(next)) throw new CliError('INVALID_PAGINATION', 'Server repeated a pagination position.', 5);
      const cursor = next === null ? null : Buffer.from(JSON.stringify({ v: 1, scope, pos: next })).toString('base64url');
      if (!options.all || next === null) return { items: collected, hasMore: next !== null, nextCursor: cursor, ...(total === undefined ? {} : { total }) };
      seen.add(next);
      pos = next;
    }
    throw new CliError('PAGE_LIMIT', 'Reached --max-pages before exhausting the results; no partial result was emitted.', 5, 'Narrow the JQL, increase --max-pages, or consume one page at a time with --cursor.');
  }

  search(jql: string, options: ListOptions, fields = searchFields): Promise<Page> {
    return this.paginate(this.config.flavor === 'cloud' ? '/search/jql' : '/search', 'issues', { jql, fields: fields.split(',') }, options, true, this.config.flavor === 'cloud');
  }
  comments(ref: string, options: ListOptions): Promise<Page> {
    return this.paginate(`/issue/${this.issueKey(ref)}/comment`, 'comments', {}, options);
  }
  async projects(options: ListOptions): Promise<Page> {
    if (this.config.flavor === 'cloud') return this.paginate('/project/search', 'values', {}, options);
    if (options.cursor) throw new CliError('INVALID_CURSOR', 'Data Center project list is unpaginated.');
    return { items: items(await this.request('/project')), nextCursor: null, hasMore: false };
  }
}
