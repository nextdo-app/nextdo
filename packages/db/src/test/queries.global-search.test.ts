import { sql } from 'kysely';
import { searchLocal } from '../queries/global-search';
import { ulid } from '@nextdo/core';
import { addInboxItem, listInboxItems, completeInboxItem } from '../queries/inbox';
import { openTestDb, type TestDb } from './query-helpers';

let env: TestDb;
beforeEach(async () => {
  env = await openTestDb(false);
});
afterEach(async () => {
  await env.close();
});
const t = '2026-12-30T00:00:00.000Z';
const later = '2026-12-31T00:00:00.000Z';
const title = '北岸';
const find = (term = title) => searchLocal(env.db, term);
const hit = (kind: string, id: string, extra = {}) =>
  expect.objectContaining({ kind, id, ...extra });
async function put(table: string, id: string, fields: Record<string, string | null>) {
  const row = { id, created_at: t, updated_at: t, deleted_at: null, ...fields };
  await sql`insert into ${sql.table(table)} (${sql.join(Object.keys(row).map((k) => sql.ref(k)))}) values (${sql.join(Object.values(row))})`.execute(
    env.db,
  );
}
const next = (extra = {}) => put('next_actions', 'n', { title, status: 'open', ...extra });
const inbox = (name = title) => put('inbox_items', 'i', { title: name, captured_at: t });
const day = (status = 'open', date = '20261230', extra = {}) =>
  put('habit_days', date, { habit_id: 'h', local_date: date, status, ...extra });
const habit = (extra = {}) =>
  put('habits', 'h', { title: '北岸散步', action_title: '北岸散步', status: 'active', ...extra });
const done = (id: string, kind: string, at: string, deleted: string | null = null) =>
  put('completion_records', id, {
    action_id: 'n',
    action_kind: kind,
    completed_at: at,
    deleted_at: deleted,
  });

it('C01 saved capture is visible in inbox and search', async () => {
  const id = ulid(new Date(t));
  await addInboxItem(env.db, {
    id,
    title: '买牛奶',
    createdAt: t,
    updatedAt: t,
    capturedAt: t,
    deletedAt: null,
  });
  expect(await listInboxItems(env.db)).toEqual([expect.objectContaining({ id, title: '买牛奶' })]);
  expect(await find('牛奶')).toEqual([hit('inbox', id, { title: '买牛奶', capturedAt: t })]);
});
it('S01 offline, five distinct groups even with identical titles', async () => {
  await next();
  await inbox();
  await put('projects', 'p', { title, status: 'active' });
  await put('reference_items', 'r', { title });
  await put('calendar_actions', 'c', { title, status: 'done' });
  const rows = await find();
  expect(rows).toHaveLength(5);
  expect(rows).toEqual(
    expect.arrayContaining([
      hit('next', 'n', { group: 'action' }),
      hit('project', 'p'),
      hit('reference', 'r'),
      hit('inbox', 'i'),
      hit('calendar', 'c', { group: 'completed' }),
    ]),
  );
});
it('S02 snoozed note', async () => {
  await next({ title: '致电', note: title, snoozed_until: later });
  expect(await find()).toEqual([hit('next', 'n', { title: '致电', note: title })]);
});
it.each(['北岸', '码头'])('S03 future calendar %s', async (term) => {
  await put('calendar_actions', 'c', {
    title: '北岸会议',
    note: '码头',
    starts_at: later,
    status: 'open',
  });
  expect(await find(term)).toEqual([hit('calendar', 'c', { startsAt: later })]);
});
it('S04 existing habit day only', async () => {
  await habit();
  await day();
  expect(await find('散步')).toEqual([
    hit('habit', '20261230', { localDate: '20261230', group: 'action' }),
  ]);
  expect(await env.db.selectFrom('habit_days').selectAll().execute()).toHaveLength(1);
});
it.each(['搬家', title])('S05 project without actions %s', async (term) => {
  await put('projects', 'p', { title: '搬家', outcome: '入住北岸', status: 'active' });
  expect(await find(term)).toEqual([hit('project', 'p', { outcome: '入住北岸' })]);
});
it('S06 pending inbox', async () => {
  await inbox('问北岸报价');
  expect(await find('报价')).toEqual([hit('inbox', 'i', { title: '问北岸报价' })]);
});
it.each(['手册', title, 'dock42'])('S07 reference independent of settings %s', async (term) => {
  await put('reference_items', 'r', {
    title: '手册',
    note: title,
    url: 'https://example.org/Dock42',
  });
  expect(await find(term)).toEqual([hit('reference', 'r')]);
});
it.each(['next', 'calendar'])('S08 latest live completion of %s', async (kind) => {
  await put(kind === 'next' ? 'next_actions' : 'calendar_actions', 'n', { title, status: 'done' });
  await done('b', kind, later);
  await done('a', kind, t);
  await done('x', kind, '2027-01-01T00:00:00.000Z', later);
  expect(await find()).toEqual([hit(kind, 'n', { group: 'completed', completedAt: later })]);
});
it('S09 two completed days', async () => {
  await habit();
  await day('done');
  await day('done', '20261229');
  const rows = await find();
  expect(rows).toHaveLength(2);
  expect(rows).toEqual(
    expect.arrayContaining(
      ['20261229', '20261230'].map((localDate) =>
        hit('habit', localDate, { localDate, group: 'completed' }),
      ),
    ),
  );
});
it('S10 no fabricated time', async () => {
  await next({ status: 'done' });
  expect(await find()).toEqual([hit('next', 'n', { group: 'completed', completedAt: null })]);
});
async function direct() {
  await inbox('寄样');
  await completeInboxItem(env.db, { id: 'i', now: new Date(t) });
  return env.db.selectFrom('completion_records').select('id').executeTakeFirstOrThrow();
}
it('S11 do_now event identity only', async () => {
  const { id } = await direct();
  expect(await find('寄样')).toEqual([
    hit('do_now', id, { group: 'completed', title: '寄样', completedAt: t }),
  ]);
});
it.each(['event', 'source'])('S12 missing %s', async (which) => {
  await direct();
  if (which === 'event')
    await env.db.updateTable('completion_records').set({ deleted_at: later }).execute();
  else await env.db.deleteFrom('inbox_items').execute();
  expect(await find('寄样')).toEqual([]);
});
it.each([
  'next_actions',
  'calendar_actions',
  'projects',
  'inbox_items',
  'reference_items',
  'habit_days',
  'done',
])('S13 deleted %s', async (table) => {
  if (table === 'habit_days') {
    await habit();
    await day('open', '20261230', { deleted_at: t });
  } else if (table === 'done') {
    await next({ status: 'done', deleted_at: t });
    await done('a', 'next', t);
  } else
    await put(table, 'x', {
      title,
      deleted_at: t,
      ...(table.endsWith('_actions') ? { status: 'open' } : {}),
    });
  await inbox('北岸对照');
  expect(await find()).toEqual([hit('inbox', 'i', { title: '北岸对照' })]);
});
it.each(['missing', 'deleted'])('S14 %s habit parent', async (state) => {
  if (state === 'deleted') await habit({ deleted_at: t });
  await day();
  await day('done', '20261229');
  expect(await find()).toEqual([]);
});
it('S15 clarified source excluded', async () => {
  await put('inbox_items', 'i', { title: '寄样', deleted_at: t, captured_at: t });
  await next({ title: '寄样', source_inbox_id: 'i' });
  expect(await find('寄样')).toEqual([hit('next', 'n')]);
});
it('S16 transitions never duplicate', async () => {
  await next();
  for (const status of ['open', 'done', 'open']) {
    await env.db.updateTable('next_actions').set({ status }).execute();
    expect(await find()).toEqual([
      hit('next', 'n', { group: status === 'done' ? 'completed' : 'action' }),
    ]);
  }
});
it('S17 trimmed, case insensitive and unique', async () => {
  await next({ title: 'Dock42', note: 'Dock42' });
  await put('reference_items', 'r', { title, note: null });
  expect(await find('  dOcK  ')).toEqual([hit('next', 'n')]);
});
it.each(['%', '_', "'", 'a.b'])('S18 literal %s', async (term) => {
  await next({ title: 'axb' });
  await inbox('a' + term + 'b');
  expect(await find(term)).toEqual([hit('inbox', 'i')]);
});
