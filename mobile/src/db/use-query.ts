import { useFocusEffect } from 'expo-router';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/**
 * Runs a read against the local database and re-runs it whenever the screen
 * regains focus, so lists stay fresh after a pushed screen writes data.
 *
 * `key` should change whenever the query's inputs change (e.g. a route param).
 */
export function useQuery<T>(query: (db: SQLiteDatabase) => Promise<T>, key = '') {
  const db = useSQLiteContext();
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<Error | null>(null);

  const queryRef = useRef(query);
  useLayoutEffect(() => {
    queryRef.current = query;
  });

  const refetch = useCallback(async () => {
    try {
      setData(await queryRef.current(db));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    }
    // `key` is the caller's signal that the query's inputs changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, key]);

  useFocusEffect(
    useCallback(() => {
      void refetch();
    }, [refetch]),
  );

  return { data, error, refetch, loading: data === undefined && error === null };
}
