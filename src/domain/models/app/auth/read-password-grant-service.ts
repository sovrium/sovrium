/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A table's `readPassword`: a visitor who is not signed in, and who has
 * unlocked a page asking the same `$env.NAME` password, reads the table as if
 * its `read` admitted her.
 *
 * Which passwords a request has unlocked is decided at the HTTP edge, from the
 * pages' own unlock cookies, and reaches the read verdict as a set of `$env.NAME`
 * references. Nothing a request sends (a header, a query, a body) is ever such
 * a set. This module answers only the table-level read question: it is asked
 * by the one read verdict (`table-read-grant-service`), so a write, a field
 * rule or a session never hears of it.
 */

import { getEffectivePermissions } from '@/domain/models/app/auth/permission-inheritance-service'
import { buildEnvLookup } from '@/domain/models/app/env-reference-service'
import type {
  TableGateScope,
  TableList,
} from '@/domain/models/app/auth/permission-inheritance-service'

/** The `$env.NAME` passwords a request carries the unlock of, as the read verdict reads them. */
export interface ReadPasswordCaller {
  /** The caller is a visitor who is not signed in (the guest identity). */
  readonly signedOut: boolean
  /** The passwords whose page this visitor has unlocked; absent, none. */
  readonly unlockedReadPasswords?: ReadonlySet<string>
}

/**
 * A table's own `readPassword` once `inherit` and `override` are resolved,
 * when it declares one. A broken inheritance chain resolves to none.
 */
export const readPasswordOfTable = (
  table: Readonly<{ name: string; permissions?: unknown }> | undefined,
  scope?: TableGateScope
): string | undefined => {
  const effective = getEffectivePermissions(table, scope)
  if (effective === null || typeof effective !== 'object') return undefined
  const { readPassword } = effective as { readonly readPassword?: unknown }
  return typeof readPassword === 'string' ? readPassword : undefined
}

/**
 * Whether the table's `readPassword` admits this caller: she is signed out,
 * and she unlocked a page asking the very password the table names.
 */
export const readPasswordAdmits = (
  table: Readonly<{ name: string; permissions?: unknown }> | undefined,
  caller: ReadPasswordCaller,
  scope?: TableGateScope
): boolean => {
  const unlocked = caller.unlockedReadPasswords
  if (!caller.signedOut || unlocked === undefined || unlocked.size === 0) return false
  const password = readPasswordOfTable(table, scope)
  return password !== undefined && unlocked.has(password)
}

/**
 * Whether the table's `readPassword` also lets this caller take its records out
 * in bulk (the CSV export): it admits her ({@link readPasswordAdmits}) and the
 * table declares no `export` audience of its own, which then IS the read
 * audience. A declared `export` names who exports, and a password names nobody.
 */
export const readPasswordExports = (
  table: Readonly<{ name: string; permissions?: unknown }> | undefined,
  caller: ReadPasswordCaller,
  scope?: TableGateScope
): boolean => {
  if (!readPasswordAdmits(table, caller, scope)) return false
  const effective = getEffectivePermissions(table, scope) as
    { readonly export?: unknown } | undefined
  return effective?.export === undefined
}

/** The `readPassword` references the app's tables name, each once. */
export const declaredReadPasswords = (tables: TableList | undefined): ReadonlySet<string> =>
  new Set(
    (tables ?? []).flatMap((table) => {
      const password = readPasswordOfTable(table, tables)
      return password === undefined ? [] : [password]
    })
  )

/**
 * The fewest characters a `readPassword` variable may hold. A page password
 * opens one page; a table password opens every record of the table and its
 * download, so it is held to a longer value.
 */
export const MIN_READ_PASSWORD_LENGTH = 12

/**
 * Why a start or a reload is refused for a table password too short to keep
 * the table, or `undefined`. The sentence names the variable and the table,
 * never the value nor its length. A variable left unset is the required-env
 * check's to refuse; `sovrium validate`, which reads no values, never asks this.
 */
export const readPasswordLengthRefusal = (
  app: Readonly<{
    tables?: TableList
    env?: Parameters<typeof buildEnvLookup>[0]
  }>,
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const values = buildEnvLookup(app.env, env)
  return (app.tables ?? []).flatMap((table) => {
    const password = readPasswordOfTable(table, app.tables)
    if (password === undefined) return []
    const variable = password.replace(/^\$env\./, '')
    const value = values[variable] ?? env[variable] ?? ''
    if (value === '' || value.length >= MIN_READ_PASSWORD_LENGTH) return []
    const minimum = String(MIN_READ_PASSWORD_LENGTH)
    return [
      `${variable} holds fewer than ${minimum} characters, and as the readPassword of table "${table.name}" it opens every record of it and its download: give it at least ${minimum} characters.`,
    ]
  })[0]
}
