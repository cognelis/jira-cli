import { expect, test } from 'bun:test';
import { checkAttachmentSample, checkCommentPages } from '../scripts/live-collections.mjs';

const expected = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

test.each([
  ['repeated cursor', { nextCursor: 'next' }, 'cursor'],
  ['duplicate ID', { items: [expected[0]] }, 'ID'],
  ['premature last page', { hasMore: false, nextCursor: null }, 'cursor'],
  ['changed total', { total: 4 }, 'total'],
])('comment pagination rejects %s', async (_, override, message) => {
  const pages = [
    { items: [expected[0]], hasMore: true, nextCursor: 'next' },
    { items: [expected[1]], hasMore: true, nextCursor: 'another', ...override },
  ];
  await expect(checkCommentPages(async () => pages.shift(), 'DEMO-1', expected)).rejects.toThrow(message);
});

test('automatic pagination must preserve manual comment order', async () => {
  const pages = expected.map((item, i) => ({ items: [item], hasMore: i < 2, nextCursor: i < 2 ? String(i + 1) : null }));
  pages.push({ items: expected.toReversed(), hasMore: false, nextCursor: null });
  await expect(checkCommentPages(async () => pages.shift(), 'DEMO-1', expected)).rejects.toThrow('Automatic');
});

const attachment = { id: '1', filename: 'file.pdf', mimeType: 'application/pdf', size: 0, content: 'https://jira.example/file' };
test.each([
  [{ ...attachment, filename: ' ' }], [{ ...attachment, mimeType: null }], [{ ...attachment, size: -1 }],
  [{ ...attachment, content: 'file:///tmp/private' }], [{ ...attachment, content: 'not a url' }],
])('rejects malformed attachment metadata', async row => {
  const read = async ([cmd]) => ({ items: cmd === 'search' ? [{ key: 'DEMO-2' }] : [row] });
  await expect(checkAttachmentSample(read, 'DEMO-1')).rejects.toThrow();
});

test('attachment discovery falls back to another project after empty or inaccessible samples', async () => {
  const calls = [];
  const read = async args => {
    calls.push(args);
    if (args[0] === 'search') return { items: (args[1].startsWith('project') ? ['DEMO-2', 'DEMO-3'] : ['DEMO-2', 'OTHER-1']).map(key => ({ key })) };
    if (args[2] === 'DEMO-2') throw Object.assign(new Error(), { detail: { status: 404 } });
    return { items: args[2] === 'OTHER-1' ? [attachment] : [] };
  };
  expect((await checkAttachmentSample(read, 'DEMO-1')).issueKey).toBe('OTHER-1');
  expect(calls.filter(args => args[0] === 'attachment').map(args => args[2])).toEqual(['DEMO-2', 'DEMO-3', 'OTHER-1']);
});

test('no sample is an explicit failure', async () => {
  await expect(checkAttachmentSample(async () => ({ items: [] }), 'DEMO-1')).rejects.toThrow('No readable');
});
