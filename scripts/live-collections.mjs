import assert from 'node:assert/strict';

export async function checkCommentPages(read, key, expected) {
  const count = expected.length;
  assert(count >= 2 && count <= 5, 'Choose an issue with 2–5 visible comments for the extended pagination check.');
  const args = ['comment', 'list', key, '--limit', '1'];
  const ids = new Set();
  const cursors = new Set();
  const pageSizes = [];
  let cursor;
  for (const [index, comment] of expected.entries()) {
    const page = await read(cursor ? [...args, '--cursor', cursor] : args);
    assert(Array.isArray(page?.items) && page.items.length === 1, 'Each comment page must contain one item.');
    const id = page.items[0]?.id;
    assert(typeof id === 'string' && id.trim() && !ids.has(id) && id === comment?.id,
      'Comment ID is missing, duplicated or differs from the initial result.');
    ids.add(id);
    pageSizes.push(page.items.length);
    assert(page.total === undefined || page.total === count, 'Comment total changed during pagination.');
    cursor = page.nextCursor;
    if (index + 1 === count) {
      assert(page.hasMore === false && cursor === null, 'Last comment page still has a continuation.');
    } else {
      assert(page.hasMore === true && typeof cursor === 'string' && cursor.length && !cursors.has(cursor),
        'Missing or repeated comment cursor.');
      cursors.add(cursor);
    }
  }
  const auto = await read([...args, '--all', '--max-pages', String(count)]);
  assert(auto?.hasMore === false && auto.nextCursor === null && Array.isArray(auto.items) && auto.items.length === count
    && auto.items.every((row, i) => row?.id === expected[i].id), 'Automatic and manual pagination differ.');
  return { issueKey: key, pageSizes, distinctComments: ids.size, autoPaginationMatched: true };
}

export async function checkAttachmentSample(read, key) {
  const project = key.split('-')[0];
  const seen = new Set([key]);
  for (const scope of [`project = "${project}" AND `, '']) {
    const query = `${scope}key != ${key} AND attachments IS NOT EMPTY ORDER BY updated DESC`;
    const candidates = await read(['search', query, '--fields', 'key', '--limit', '5']);
    assert(Array.isArray(candidates?.items), 'Attachment search returned no issue list.');
    for (const candidate of candidates.items) {
      const sample = candidate?.key;
      assert(typeof sample === 'string' && /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(sample), 'Invalid attachment sample issue key.');
      if (seen.has(sample)) continue;
      seen.add(sample);
      let page;
      try { page = await read(['attachment', 'list', sample]); }
      catch (error) {
        if ([403, 404].includes(error.detail?.status)) continue;
        throw error;
      }
      assert(Array.isArray(page?.items), 'Attachment response is missing the items array.');
      if (!page.items.length) continue;
      const ids = new Set();
      for (const row of page.items) {
        assert(['id', 'filename', 'mimeType', 'content'].every(field => typeof row?.[field] === 'string' && row[field].trim()),
          'Attachment metadata contains a missing or empty string field.');
        assert(!ids.has(row.id), 'Duplicate attachment ID.');
        ids.add(row.id);
        assert(Number.isSafeInteger(row.size) && row.size >= 0, 'Invalid attachment size.');
        const url = URL.canParse(row.content) ? new URL(row.content) : null;
        assert(url?.hostname && ['http:', 'https:'].includes(url.protocol), 'Invalid attachment content URL.');
      }
      return { issueKey: sample, attachmentCount: ids.size, verifiedFields: ['id', 'filename', 'mimeType', 'size', 'content'] };
    }
  }
  assert.fail('No readable nonempty attachment sample found among the searched issues.');
}
