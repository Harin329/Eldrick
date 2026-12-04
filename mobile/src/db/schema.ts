import type { SQLiteDatabase } from 'expo-sqlite';

export const DATABASE_NAME = 'eldrick.db';

/**
 * Ordered migrations. Each runs once; `PRAGMA user_version` records how many
 * have been applied. Never edit a shipped migration — append a new one.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE courses (
    id          TEXT PRIMARY KEY NOT NULL,
    name        TEXT NOT NULL,
    city        TEXT,
    seed_key    TEXT NOT NULL,           -- normalised name; seeds the daily challenge
    pars        TEXT NOT NULL,           -- JSON array of par per hole
    created_at  INTEGER NOT NULL
  );

  CREATE TABLE rounds (
    id                TEXT PRIMARY KEY NOT NULL,
    course_id         TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    played_on         TEXT NOT NULL,     -- local YYYY-MM-DD
    started_at        INTEGER NOT NULL,
    finished_at       INTEGER,
    challenge_hole    INTEGER NOT NULL,
    challenge_shot    TEXT NOT NULL,
    prompted_at       INTEGER,           -- when the capture prompt first fired
    condition         TEXT               -- JSON ConditionRating, set when the round is finished
  );
  CREATE INDEX rounds_course ON rounds(course_id, played_on);

  CREATE TABLE hole_scores (
    round_id   TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    hole       INTEGER NOT NULL,
    strokes    INTEGER,
    putts      INTEGER,
    fairway    TEXT,
    penalties  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (round_id, hole)
  );

  CREATE TABLE clips (
    id            TEXT PRIMARY KEY NOT NULL,
    round_id      TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    hole          INTEGER NOT NULL,
    shot          TEXT NOT NULL,
    video_file    TEXT NOT NULL,         -- path relative to the document directory
    reaction_file TEXT,
    prompted_at   INTEGER NOT NULL,
    captured_at   INTEGER NOT NULL,
    late          INTEGER NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX clips_round ON clips(round_id);

  -- Ordered list per taste dimension; position 0 is the favourite.
  CREATE TABLE rankings (
    dimension  TEXT NOT NULL,
    course_id  TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    position   INTEGER NOT NULL,
    PRIMARY KEY (dimension, course_id)
  );

  -- Every answer to "which was better?", kept so the order can later be
  -- refit with Bradley–Terry or shared with friends.
  CREATE TABLE comparisons (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    dimension   TEXT NOT NULL,
    winner_id   TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    loser_id    TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    created_at  INTEGER NOT NULL
  );

  CREATE TABLE settings (
    key    TEXT PRIMARY KEY NOT NULL,
    value  TEXT NOT NULL
  );
  `,
];

export async function migrate(db: SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let version = row?.user_version ?? 0;
  while (version < MIGRATIONS.length) {
    const sql = MIGRATIONS[version];
    await db.withExclusiveTransactionAsync(async (txn) => {
      await txn.execAsync(sql);
    });
    version += 1;
    await db.execAsync(`PRAGMA user_version = ${version}`);
  }
}
