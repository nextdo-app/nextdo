import type { NextdoDb } from '../types';

export async function searchLocal(_db: NextdoDb, _term: string): Promise<unknown[]> {
  void [_db, _term];
  throw new Error('Local cross-entity search is not implemented');
}
