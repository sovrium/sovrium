/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The table passwords (`permissions.readPassword: $env.NAME`) a request has
 * unlocked, read off the pages' own unlock cookies.
 *
 * A password counts as unlocked when the request carries the unlock cookie of a
 * page whose `access.password` names that very reference, checked as the page
 * door checks it (`isDoorUnlocked`: the seal of that door under the password's
 * current value). Each page has its own door and its own cookie, so the
 * cookie of a page asking another password unlocks nothing here. Nothing the
 * request sends besides those cookies is read: a password in a header, a query
 * or a body unlocks no table.
 *
 * The answer is a set of references handed to the one read verdict, which
 * honours it only for a visitor who is not signed in, and only for reading.
 * It is computed once per request.
 */

import { declaredReadPasswords } from '@/domain/models/app/auth/read-password-grant-service'
import { pagePasswordDoor } from '@/presentation/api/forms/page-password-routes'
import { isDoorUnlocked } from '@/presentation/api/forms/shared-password-door'
import {
  injectGuestPrincipal,
  isPublicTableRecordReadRequest,
  resolveRequestedTableGrants,
  type ContextWithSession,
} from './auth'
import type { App } from '@/domain/models/app'
import type { Context, Next } from 'hono'

const NONE: ReadonlySet<string> = new Set()

/** The context key the request's answer is kept under. */
const UNLOCKS_KEY = 'unlockedReadPasswords'

/** Whether this request carries the unlock of a page asking for `password`. */
const pageUnlocks = (c: Context, app: App, password: string): boolean =>
  (app.pages ?? []).some((page) => {
    const door = pagePasswordDoor(page)
    return door !== undefined && door.password === password && isDoorUnlocked(c, app, door)
  })

/**
 * The `readPassword` references this request has unlocked by typing them on a
 * page. Empty for an app whose tables name none.
 */
export const unlockedReadPasswordsOf = (c: Context, app: App): ReadonlySet<string> => {
  const known = c.get(UNLOCKS_KEY as never) as ReadonlySet<string> | undefined
  if (known !== undefined) return known
  const declared = declaredReadPasswords(app.tables)
  const unlocked =
    declared.size === 0
      ? NONE
      : new Set([...declared].filter((password) => pageUnlocks(c, app, password)))
  c.set(UNLOCKS_KEY as never, unlocked as never)
  return unlocked
}

/**
 * The unlocked passwords a records-API read may count: only on the reads a
 * table everyone may read opens to a visitor — its list (a `listBody` read
 * included, its body then prepared as for any signed-out reader), a record,
 * its figures (`isPublicTableRecordReadRequest`, the trash and deleted rows
 * excluded). Every other route under `/api/tables` counts none.
 */
export const readPasswordsForRecordsRead = (c: Context, app: App): ReadonlySet<string> =>
  isPublicTableRecordReadRequest(c) ? unlockedReadPasswordsOf(c, app) : NONE

/** The unlocked passwords a view's records read may count, a `listBody` read included. */
export const readPasswordsForViewRead = (c: Context, app: App): ReadonlySet<string> =>
  unlockedReadPasswordsOf(c, app)

/** Whether this request unlocked the `readPassword` of the table its path names. */
const unlocksRequestedTable = (c: Context, app: App): boolean => {
  const grants = resolveRequestedTableGrants(c, app)
  if (grants === 'closed' || grants?.readPassword === undefined) return false
  return readPasswordsForRecordsRead(c, app).has(grants.readPassword)
}

/**
 * On an app with sign-in, let a visitor who is not signed in through to the
 * reads a table everyone may read opens to her (its list, a record, its
 * figures) when she has unlocked that table's `readPassword`: she is let in
 * as the signed-out visitor, exactly as on such a table, and the table's read
 * verdict decides again downstream. Mounted ahead of the `/api/tables/*`
 * session gate; every other request goes on unchanged.
 */
export const admitUnlockedVisitor =
  (app: App) =>
  async (c: ContextWithSession, next: Next): Promise<void> => {
    if (c.var.session === undefined && unlocksRequestedTable(c, app)) injectGuestPrincipal(c)
    await next()
  }
