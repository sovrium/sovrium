/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The oldest PostgreSQL the engine runs on, and the refusal of an older one.
 * The migration set declares `UNIQUE NULLS NOT DISTINCT`, which PostgreSQL has
 * had since 15: an older server refuses that statement. A start asks before it
 * writes anything, and `sovrium migrate --check` before it says a database is safe.
 */

/** The first `server_version_num` accepted: PostgreSQL 15.0. */
const OLDEST_ACCEPTED = 150_000

/** `140012` as people write it, `14.12`; before 10, two numbers name the major: `9.6.24`. */
const versionName = (versionNumber: number): string => {
  const major = Math.floor(versionNumber / 10_000)
  const rest = versionNumber % 10_000
  return major >= 10
    ? `${String(major)}.${String(rest)}`
    : `${String(major)}.${String(Math.floor(rest / 100))}.${String(rest % 100)}`
}

/**
 * Why the engine does not start on a server whose `SHOW server_version_num`
 * answered `answered`, or `undefined` when it does. An answer that is no
 * number refuses nothing: it says nothing of the version.
 */
export const postgresVersionRefusal = (answered: unknown): string | undefined => {
  const versionNumber = Number.parseInt(String(answered), 10)
  return Number.isNaN(versionNumber) || versionNumber >= OLDEST_ACCEPTED
    ? undefined
    : `Sovrium needs PostgreSQL 15 or later, and this server runs ${versionName(versionNumber)}. ` +
        'Nothing was written. Upgrade the database, or point DATABASE_URL at a newer one.'
}

/** {@link postgresVersionRefusal} for the server `query` reaches, in one statement. */
export const readPostgresVersionRefusal = async (
  query: (sql: string) => Promise<unknown>
): Promise<string | undefined> => {
  const [row] = (await query('SHOW server_version_num')) as readonly {
    readonly server_version_num?: unknown
  }[]
  return postgresVersionRefusal(row?.server_version_num)
}
