import { useMemo, useState } from 'react';
import { usePowerSync } from '@powersync/react';
import { searchDetail, searchLocal, wrapDb } from '@nextdo/db';

export function useGlobalSearch() {
  const powersync = usePowerSync();
  const [revision, setRevision] = useState(0);
  const queries = useMemo(() => {
    const db = wrapDb(powersync);
    return {
      search: (term: string) => searchLocal(db, term),
      detail: (kind: string, id: string) => searchDetail(db, kind, id),
      watch: () =>
        powersync.onChange(
          { onChange: () => setRevision((n) => n + 1) },
          {
            tables: [
              'next_actions',
              'calendar_actions',
              'habits',
              'habit_days',
              'projects',
              'inbox_items',
              'reference_items',
              'completion_records',
            ],
          },
        ),
    };
  }, [powersync]);
  return { ...queries, revision };
}
