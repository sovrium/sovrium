/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { availableParallelism } from 'node:os'
import { dirname } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import {
  defaultSqliteReaders,
  parseSqliteReaders,
} from '@/domain/models/process-env/database/sqlite-readers'
import { statementTimeoutOf } from '@/domain/models/process-env/database/statement-timeout'
import {
  ensurePrivateDirectory,
  restrictSqliteFiles,
} from '@/infrastructure/filesystem/private-modes'
import { applySqlitePragmas, SQLITE_BUSY_TIMEOUT_MS } from '../sql/sqlite-pragmas'
import { primeSqliteVec } from '../sql/sqlite-vec-extension'
import { countingLogger } from './counting-logger'
import { openSqliteReaderPool, type SqliteReaderFigures } from './sqlite-reader-pool'
import { makeSerializedSqliteClient } from './sqlite-serialized-client'
import type { PortableDb } from './portable-db'
import type { SqliteGateFigures } from './sqlite-connection-gate'

/** The SQLite client `db-bun.ts` memoises, with what closing and reading it beside the client takes. */
export interface BuiltSqliteClient {
  readonly client: PortableDb
  /** The readers first, then the writer, which closing last checkpoints what they read. */
  readonly close: () => Promise<void>
  /** `PRAGMA data_version` on the writer, gated and uncounted. */
  readonly dataVersion: () => Promise<number>
  /** The readers' figures (none on `:memory:`, which no other connection can open). */
  readonly readers: () => SqliteReaderFigures
  /** What waits at the writer's gate now, and the most at once. */
  readonly gate: () => SqliteGateFigures
}

/**
 * How many reads the readers run at once: `DATABASE_SQLITE_READERS`, or the
 * machine's default. A refused value stops the start before any read; a verb
 * with no start takes the default.
 */
export const sqliteReaderLimit = (): number => {
  const cores = availableParallelism()
  const sized = parseSqliteReaders(process.env, cores)
  return sized.ok ? sized.readers : defaultSqliteReaders(cores)
}

/**
 * The readers of the file at `path` (ADR-074), sized by `DATABASE_SQLITE_READERS`
 * or the machine, under `DATABASE_STATEMENT_TIMEOUT_MS` when it is set; none
 * for `:memory:`, a database this connection alone holds.
 */
const readersFor = (path: string) => {
  if (path === ':memory:') return undefined
  const timeout = statementTimeoutOf(process.env)
  return openSqliteReaderPool({
    path,
    busyTimeoutMs: SQLITE_BUSY_TIMEOUT_MS,
    limit: sqliteReaderLimit(),
    // A read of a request outliving `DATABASE_STATEMENT_TIMEOUT_MS` is answered 504 at it.
    ...(timeout.by === 'DATABASE_STATEMENT_TIMEOUT_MS' ? { statementTimeoutMs: timeout.ms } : {}),
  })
}

/**
 * Open the SQLite database at `path` (creating it on first boot), harden the
 * connection, and wrap it with the serialised client and its readers.
 */
export const buildSqliteClient = (path: string): BuiltSqliteClient => {
  // Create the parent dir first; `{ create: true }` makes the file but not its
  // directory, and the zero-config default nests under `./.sovrium/`. Skip
  // the in-memory sentinel (no filesystem path).
  if (path !== ':memory:') ensurePrivateDirectory(dirname(path))
  // When `RAG_SQLITE_VEC=on`, the sqlite-vec connection opens FIRST:
  // `Database.setCustomSQLite` (needed on macOS for native extension loading)
  // is process-global, one-shot, and must run before any other `Database` opens.
  primeSqliteVec(path)
  const client = new BunSqlite(path, { create: true })
  // Private before the WAL switch below, so the journal SQLite creates there
  // takes the same mode; a journal left by an earlier run is set after it.
  if (path !== ':memory:') restrictSqliteFiles(path)
  // Foreign keys, WAL journaling and the busy timeout, from the one module that
  // spells them. A local copy is a trap: with `busy_timeout` LAST, the WAL
  // switch runs unprotected against the very lock the timeout exists for.
  applySqlitePragmas(client)
  if (path !== ':memory:') restrictSqliteFiles(path)
  // Not the stock `drizzle-orm/bun-sqlite` client: its `transaction()` is
  // synchronous, so an async body committed at its first `await`. This client
  // opens transactions by hand and serialises them against every other
  // statement on the one shared connection — see `sqlite-serialized-client.ts`.
  // Plain reads outside any transaction run on readers beside the server.
  const readers = readersFor(path)
  const sqliteDb = makeSerializedSqliteClient(client, countingLogger, readers)
  return {
    // The one place the portable claim is made for SQLite: its builders share the
    // subset `PortableDb` names, but drizzle types them per dialect, so no
    // assignment can state it. `schema-column-parity.test.ts` holds the tables.
    // eslint-disable-next-line sovrium/no-double-assertion -- the portable claim above: no single assignment can state it
    client: sqliteDb as unknown as PortableDb,
    close: async () => {
      await readers?.close()
      client.close()
    },
    dataVersion: sqliteDb.$dataVersion,
    readers: () =>
      readers?.figures() ?? { active: 0, limit: 0, setAside: 0, waiting: 0, exhausted: false },
    gate: sqliteDb.$gateFigures,
  }
}
