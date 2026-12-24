/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How many reads run at once on SQLite, each on a read-only connection of its
 * own beside the server (`DATABASE_SQLITE_READERS`). PostgreSQL ignores it.
 *
 * Unset, the engine decides from the machine: its cores less one (one is left
 * to the thread that serves requests and writes), at least
 * {@link MIN_DEFAULT_SQLITE_READERS} and at most
 * {@link DEFAULT_SQLITE_READERS_CEILING}. Set, it is a whole number from 1 to
 * {@link MAX_SQLITE_READERS}; any other value stops the start, naming the
 * variable.
 */

export const SQLITE_READERS_VARIABLE = 'DATABASE_SQLITE_READERS'

/** The most readers an operator may ask for. */
export const MAX_SQLITE_READERS = 64

/** The fewest readers the default gives, whatever the machine. */
export const MIN_DEFAULT_SQLITE_READERS = 2

/**
 * The most readers the default gives, whatever the machine. Each reader costs
 * a connection and a thread of its own: about 22 MB resident, about 40 MB once
 * it has read a large result, and a slot can hold two readers while one is set
 * aside, so a slot is priced at 32 MB.
 */
export const DEFAULT_SQLITE_READERS_CEILING = 4

export type SqliteReadersResult =
  { readonly ok: true; readonly readers: number } | { readonly ok: false; readonly message: string }

/** The default reader count on a machine of `cores` cores. */
export const defaultSqliteReaders = (cores: number): number =>
  Math.min(DEFAULT_SQLITE_READERS_CEILING, Math.max(MIN_DEFAULT_SQLITE_READERS, cores - 1))

const WHOLE_NUMBER = /^\d+$/

/**
 * The reader count of `env` on a machine of `cores` cores, or the refusal
 * naming the variable. An empty value is how a shell blanks a variable it
 * still exports: it reads as unset.
 */
export const parseSqliteReaders = (
  env: Readonly<Record<string, string | undefined>>,
  cores: number
): SqliteReadersResult => {
  const raw = env[SQLITE_READERS_VARIABLE]?.trim() ?? ''
  if (raw === '') return { ok: true, readers: defaultSqliteReaders(cores) }
  const value = WHOLE_NUMBER.test(raw) ? Number(raw) : Number.NaN
  return value >= 1 && value <= MAX_SQLITE_READERS
    ? { ok: true, readers: value }
    : {
        ok: false,
        message: `${SQLITE_READERS_VARIABLE} must be a whole number from 1 to ${String(MAX_SQLITE_READERS)}.`,
      }
}

/** Why `DATABASE_SQLITE_READERS` stops the start, or `undefined`: the default never does. */
export const sqliteReadersRefusal = (
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const parsed = parseSqliteReaders(env, MIN_DEFAULT_SQLITE_READERS)
  return parsed.ok ? undefined : parsed.message
}
