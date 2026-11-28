import { appendFile } from 'node:fs/promises';
import { fixtureResponse } from './fixture-response.mjs';

if (!process.env.JIRA_SMOKE_REQUEST_LOG) throw new Error('Fixture requires JIRA_SMOKE_REQUEST_LOG');
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input);
  if (url.origin !== 'https://jira-fixture.invalid') throw new Error('Unexpected fixture host');
  const body = init.body ? JSON.parse(init.body) : null;
  await appendFile(process.env.JIRA_SMOKE_REQUEST_LOG, JSON.stringify({ path: url.pathname, body, method: init.method, authorization: new Headers(init.headers).get('authorization') }) + '\n');
  const result = fixtureResponse(url, body);
  return Response.json(result.body, { status: result.status ?? 200 });
};
