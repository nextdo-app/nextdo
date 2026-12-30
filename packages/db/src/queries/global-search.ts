import { sql } from 'kysely';
import type { NextdoDb } from '../types';

export type SearchResult = {
  kind: 'next' | 'calendar' | 'habit' | 'project' | 'inbox' | 'reference' | 'do_now';
  group: 'action' | 'project' | 'inbox' | 'reference' | 'completed';
  id: string;
  title: string;
  status: string | null;
  note: string | null;
  outcome: string | null;
  url: string | null;
  startsAt: string | null;
  localDate: string | null;
  capturedAt: string | null;
  completedAt: string | null;
};

// List and detail share the same visibility rules and a single SQLite snapshot.
// A do_now record owns its identity. Only its label comes from the retired inbox row.
const catalog = sql`
  WITH items(kind, id, title, status, note, outcome, url, startsAt, localDate, capturedAt, finished) AS (
    SELECT 'next', id, title, status, note, NULL, NULL, NULL, NULL, NULL, NULL
    FROM next_actions WHERE deleted_at IS NULL
    UNION ALL
    SELECT 'calendar', id, title, status, note, NULL, NULL, starts_at, NULL, NULL, NULL
    FROM calendar_actions WHERE deleted_at IS NULL
    UNION ALL
    SELECT 'habit', d.id, h.title, d.status, h.action_title, NULL, NULL, NULL, d.local_date, NULL, NULL
    FROM habit_days d JOIN habits h ON h.id = d.habit_id
    WHERE d.deleted_at IS NULL AND h.deleted_at IS NULL
    UNION ALL
    SELECT 'project', id, title, status, NULL, outcome, NULL, NULL, NULL, NULL, NULL
    FROM projects WHERE deleted_at IS NULL
    UNION ALL
    SELECT 'inbox', id, title, NULL, NULL, NULL, NULL, NULL, NULL, captured_at, NULL
    FROM inbox_items WHERE deleted_at IS NULL
    UNION ALL
    SELECT 'reference', id, title, NULL, note, NULL, url, NULL, NULL, NULL, NULL
    FROM reference_items WHERE deleted_at IS NULL
    UNION ALL
    SELECT 'do_now', c.id, i.title, 'done', NULL, NULL, NULL, NULL, NULL, NULL, c.completed_at
    FROM completion_records c JOIN inbox_items i ON i.id = c.action_id
    WHERE c.action_kind = 'do_now' AND c.deleted_at IS NULL
  ), latest AS (
    SELECT action_kind, action_id, MAX(completed_at) AS at
    FROM completion_records WHERE deleted_at IS NULL AND action_kind <> 'do_now'
    GROUP BY action_kind, action_id
  )
  SELECT kind, id, title, status, note, outcome, url, startsAt, localDate, capturedAt,
    CASE WHEN kind IN ('project', 'inbox', 'reference') THEN kind
         WHEN status = 'done' THEN 'completed' ELSE 'action' END AS "group",
    COALESCE(finished, latest.at) AS completedAt
  FROM items LEFT JOIN latest ON status = 'done' AND kind = action_kind AND id = action_id
  WHERE title IS NOT NULL`;

export async function searchLocal(db: NextdoDb, term: string): Promise<SearchResult[]> {
  const needle = term.trim();
  if (!needle) return [];
  // instr treats %, _, quotes and regex metacharacters literally.
  const result = await sql<SearchResult>`${catalog}
    AND (instr(lower(title), lower(${needle})) OR instr(lower(note), lower(${needle}))
      OR instr(lower(outcome), lower(${needle})) OR instr(lower(url), lower(${needle})))
    ORDER BY "group", title, localDate DESC, kind, id`.execute(db);
  return result.rows;
}

export async function searchDetail(db: NextdoDb, kind: string, id: string) {
  const result = await sql<SearchResult>`${catalog} AND kind = ${kind} AND id = ${id}`.execute(db);
  return result.rows[0] ?? null;
}
