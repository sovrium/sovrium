/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Result, Schema } from 'effect'
import { DatabaseReplicasEnvSchema } from './database-replicas'
import type { DatabaseDialect } from './database-dialect'

/**
 * The read replicas and pool settings of one instance, read from the
 * environment at start: `DATABASE_READ_REPLICA_URLS`,
 * `DATABASE_POOL_IDLE_TIMEOUT_SECONDS`, `DATABASE_STATEMENT_TIMEOUT_MS`,
 * `DATABASE_REPLICA_MAX_LAG_SECONDS` and `DATABASE_READ_YOUR_WRITES_SECONDS`.
 *
 * A refusal names the variable and never writes a replica URL back: a URL can
 * carry a password, so a refused one is named by its position in the list.
 */

/** A replica further behind than this, in seconds, is left out when the variable is unset. */
export const DEFAULT_REPLICA_MAX_LAG_SECONDS = 5

/** Seconds a caller who wrote reads the primary, when the variable is unset. */
export const DEFAULT_READ_YOUR_WRITES_SECONDS = 10

/** The most read replicas one instance accepts. */
export const MAX_READ_REPLICAS = 8

export const READ_REPLICA_URLS_VARIABLE = 'DATABASE_READ_REPLICA_URLS'

/** The settings an instance runs with, defaults applied. */
export interface DatabaseReplicaSettings {
  readonly replicaUrls: readonly string[]
  readonly poolIdleTimeoutSeconds?: number
  readonly statementTimeoutMs?: number
  readonly replicaMaxLagSeconds: number
  readonly readYourWritesSeconds: number
}

export type DatabaseReplicaSettingsResult =
  | { readonly ok: true; readonly settings: DatabaseReplicaSettings }
  | { readonly ok: false; readonly message: string }

const INTEGER_VARIABLES = [
  ['DATABASE_POOL_IDLE_TIMEOUT_SECONDS', 'poolIdleTimeoutSeconds'],
  ['DATABASE_STATEMENT_TIMEOUT_MS', 'statementTimeoutMs'],
  ['DATABASE_REPLICA_MAX_LAG_SECONDS', 'replicaMaxLagSeconds'],
  ['DATABASE_READ_YOUR_WRITES_SECONDS', 'readYourWritesSeconds'],
] as const

type IntegerKey = (typeof INTEGER_VARIABLES)[number][1]

/** The highest lag ceiling accepted, in seconds. */
export const MAX_REPLICA_MAX_LAG_SECONDS = 60

/** The longest read-your-writes window accepted, in seconds. */
export const MAX_READ_YOUR_WRITES_SECONDS = 300

/** The variables with an upper bound, and that bound. */
const UPPER_BOUNDS: Readonly<Record<string, number>> = {
  DATABASE_REPLICA_MAX_LAG_SECONDS: MAX_REPLICA_MAX_LAG_SECONDS,
  DATABASE_READ_YOUR_WRITES_SECONDS: MAX_READ_YOUR_WRITES_SECONDS,
}

/** Why `raw` is refused for `variable`: not a whole number above zero, or above its bound. */
const integerRefusal = (variable: string, raw: string): string | undefined => {
  const value = Number(raw)
  const bound = UPPER_BOUNDS[variable]
  if (bound !== undefined && !(Number.isSafeInteger(value) && value >= 1 && value <= bound)) {
    return `${variable} must be a whole number from 1 to ${String(bound)}.`
  }
  return Number.isSafeInteger(value) && value > 0
    ? undefined
    : `${variable} must be a whole number above zero.`
}

const POSTGRES_URL = /^postgres(ql)?:\/\/.+/i

/** A value set to something: an empty string is how a shell blanks a variable it still exports. */
const setValue = (raw: string | undefined): string | undefined =>
  raw === undefined || raw.trim() === '' ? undefined : raw.trim()

/** The replica entries as written, or `undefined` when the variable is unset. */
const replicaEntriesOf = (env: Readonly<Record<string, string | undefined>>) => {
  const raw = setValue(env[READ_REPLICA_URLS_VARIABLE])
  return raw === undefined ? undefined : raw.split(',').map((entry) => entry.trim())
}

const isPostgresUrl = (entry: string): boolean => POSTGRES_URL.test(entry) && URL.canParse(entry)

/** Why the replica list is refused, by position only, or `undefined`. */
const replicaListRefusal = (entries: readonly string[]): string | undefined => {
  if (entries.length > MAX_READ_REPLICAS) {
    return `${READ_REPLICA_URLS_VARIABLE} lists ${String(entries.length)} replicas; at most ${String(MAX_READ_REPLICAS)} are accepted.`
  }
  const index = entries.findIndex((entry) => !isPostgresUrl(entry))
  return index === -1
    ? undefined
    : `${READ_REPLICA_URLS_VARIABLE}: replica ${String(index + 1)} of ${String(entries.length)} is not a postgres:// or postgresql:// URL. It is not printed here, since a database URL can carry a password.`
}

/** The integer settings as numbers, or the first variable that is not a positive whole number. */
const integerSettingsOf = (
  env: Readonly<Record<string, string | undefined>>
):
  | { readonly ok: true; readonly values: Partial<Record<IntegerKey, number>> }
  | { readonly ok: false; readonly message: string } => {
  const refusal = INTEGER_VARIABLES.map(([variable]) => {
    const raw = setValue(env[variable])
    return raw === undefined ? undefined : integerRefusal(variable, raw)
  }).find((message) => message !== undefined)
  if (refusal !== undefined) return { ok: false, message: refusal }
  const values = Object.fromEntries(
    INTEGER_VARIABLES.flatMap(([variable, key]) => {
      const raw = setValue(env[variable])
      return raw === undefined ? [] : [[key, Number(raw)] as const]
    })
  )
  return { ok: true, values }
}

/**
 * Read the replica and pool settings of `env`, or the refusal naming the first
 * variable that is wrong. The values pass {@link DatabaseReplicasEnvSchema}
 * once the readable refusals above are behind them.
 */
export const parseDatabaseReplicaSettings = (
  env: Readonly<Record<string, string | undefined>>
): DatabaseReplicaSettingsResult => {
  const entries = replicaEntriesOf(env)
  const listRefusal = entries === undefined ? undefined : replicaListRefusal(entries)
  if (listRefusal !== undefined) return { ok: false, message: listRefusal }
  const integers = integerSettingsOf(env)
  if (!integers.ok) return integers
  const decoded = Schema.decodeResult(DatabaseReplicasEnvSchema)({
    ...(entries === undefined ? {} : { readReplicaUrls: entries }),
    ...integers.values,
  })
  // Unreachable after the checks above; its message would quote the values, so it is not used.
  if (Result.isFailure(decoded)) {
    return {
      ok: false,
      message: `${READ_REPLICA_URLS_VARIABLE} or a DATABASE_* pool setting is invalid.`,
    }
  }
  const { readReplicaUrls, replicaMaxLagSeconds, readYourWritesSeconds, ...pool } = decoded.success
  const settings: DatabaseReplicaSettings = {
    replicaUrls: readReplicaUrls ?? [],
    ...pool,
    replicaMaxLagSeconds: replicaMaxLagSeconds ?? DEFAULT_REPLICA_MAX_LAG_SECONDS,
    readYourWritesSeconds: readYourWritesSeconds ?? DEFAULT_READ_YOUR_WRITES_SECONDS,
  }
  const shortWindow = windowShorterThanCeiling(settings)
  return shortWindow === undefined ? { ok: true, settings } : { ok: false, message: shortWindow }
}

/**
 * A read-your-writes window shorter than the lag ceiling would send a writer
 * back to a replica that may not hold the write yet: refused, naming both.
 */
const windowShorterThanCeiling = (settings: DatabaseReplicaSettings): string | undefined =>
  settings.readYourWritesSeconds >= settings.replicaMaxLagSeconds
    ? undefined
    : `DATABASE_READ_YOUR_WRITES_SECONDS (${String(settings.readYourWritesSeconds)}) must be at least DATABASE_REPLICA_MAX_LAG_SECONDS (${String(settings.replicaMaxLagSeconds)}), so a writer never reads a replica that may not hold the write yet.`

/**
 * Replicas are PostgreSQL only: on SQLite, setting any is a refusal naming
 * `DATABASE_URL`, read before the URLs themselves so a SQLite deployment is
 * told the one thing it must change.
 */
export const replicaDialectRefusal = (
  dialect: DatabaseDialect,
  env: Readonly<Record<string, string | undefined>>
): string | undefined =>
  dialect === 'sqlite' && replicaEntriesOf(env) !== undefined
    ? `${READ_REPLICA_URLS_VARIABLE} is set, but this instance runs on SQLite because DATABASE_URL names no PostgreSQL database: read replicas are PostgreSQL only. Set DATABASE_URL to the primary PostgreSQL database, or unset ${READ_REPLICA_URLS_VARIABLE}.`
    : undefined

/** The replica URLs of `env`, none when the settings are refused (the start refuses them first). */
export const readReplicaUrlsOf = (
  env: Readonly<Record<string, string | undefined>>
): readonly string[] => {
  const parsed = parseDatabaseReplicaSettings(env)
  return parsed.ok ? parsed.settings.replicaUrls : []
}
