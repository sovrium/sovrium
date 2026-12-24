/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE seam where `auth.sessions` ends a session: the auth library's own
 * read of a stored session.
 *
 * Every road that carries a session credential reads it through the library
 * (`getSession`, its session middleware, the list of an account's sessions): a page, the records
 * API, `get-session`, a bearer session token, an MCP request, the account
 * gate, the handshake of a realtime connection. Each of those reads goes
 * through the adapter's `findOne` / `findMany` on the `session` model, so the
 * limits are judged there, once, for all of them, and for any road the library
 * gains later. A session the limits have ended is handed back EXPIRED
 * (`expiresAt` in the past): the library then answers exactly as for no
 * session, deletes the row and its cookie, and the session-delete hook closes
 * the realtime connections it opened.
 *
 * The judgement is `session-limits-service.ts`'s: idle past `idleTimeout`
 * (last use is the row's `updatedAt`), opened longer ago than
 * `absoluteTimeout`, or, with `single`, replaced by a newer session of the
 * same account (an impersonation and the desktop app's own session neither
 * replace nor are replaced). A session
 * opened before the limits were set is judged by them from its next read.
 * API keys and OAuth tokens are not session rows and keep their own lifetimes.
 *
 * A session the desktop app asked for is also judged here, with or without
 * limits: it ends 12 hours after its last use (`desktop-session-reads.ts`).
 */

import { DESKTOP_SIGN_IN_METHOD } from '@/domain/models/app/auth/passkeys-service'
import {
  sessionEnded,
  sessionTimedOut,
  type LimitedSession,
  type SessionLimits,
} from '@/domain/models/app/auth/session-limits-service'
import { buildAuthDatabaseAdapter } from './auth-drizzle-adapter'
import { processDesktopSessionLedger, type DesktopSessionLedger } from './desktop-session-ledger'
import { isDesktopSessionRow, judgedDesktopRead } from './desktop-session-reads'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

type AuthAdapterFactory = ReturnType<typeof buildAuthDatabaseAdapter>

/** What the wrapper calls on the library's adapter. */
interface SessionReads {
  readonly findMany: (query: {
    readonly model: string
    readonly where?: readonly {
      readonly field: string
      readonly value: unknown
      readonly operator?: string
      readonly connector?: 'AND' | 'OR'
    }[]
    readonly limit?: number
  }) => Promise<readonly Record<string, unknown>[]>
}

/** A session row as the adapter answers it. */
type SessionRow = Readonly<Record<string, unknown>> & LimitedSession

/**
 * The one question the one-per-account rule asks: does the account hold a
 * session opened after `row` that is neither an impersonation nor the desktop
 * app's own (`outsideOneSessionRule`)? The two `OR` clauses are one group the
 * library ANDs with the rest: no sign-in method recorded, or one that is not
 * the desktop's. One row read at most, whatever the number of sessions the
 * account holds.
 */
const newerOwnSessionQuery = (row: SessionRow & { readonly userId: string }) => ({
  model: 'session',
  where: [
    { field: 'userId', value: row.userId },
    { field: 'createdAt', value: row.createdAt, operator: 'gt' },
    { field: 'impersonatedBy', value: null },
    { field: 'signInMethod', value: null, connector: 'OR' as const },
    {
      field: 'signInMethod',
      value: DESKTOP_SIGN_IN_METHOD,
      operator: 'ne',
      connector: 'OR' as const,
    },
  ],
  limit: 1,
})

const EXPIRED = new Date(0)

const isSessionRow = (row: unknown): row is SessionRow =>
  typeof row === 'object' &&
  row !== null &&
  'createdAt' in row &&
  'updatedAt' in row &&
  'expiresAt' in row

/** Whether `limits` have ended `row` now, reading the account's sessions for `single`. */
const hasEnded = async (
  limits: SessionLimits,
  row: SessionRow,
  reads: SessionReads,
  now: number
): Promise<boolean> => {
  if (sessionTimedOut(limits, row, now)) return true
  const { userId } = row
  if (!limits.single || typeof userId !== 'string') return false
  const newer = await reads.findMany(newerOwnSessionQuery({ ...row, userId }))
  return sessionEnded(limits, row, newer.length > 0, now)
}

/**
 * The row, handed back expired when the limits (when the app sets any) or the
 * desktop rule have ended it. `byToken` is the read of one session.
 */
const judged = async (
  limits: SessionLimits | undefined,
  row: unknown,
  reads: SessionReads,
  read: {
    readonly now: () => number
    readonly byToken: boolean
    readonly ledger: DesktopSessionLedger
  }
): Promise<unknown> => {
  if (!isSessionRow(row)) return row
  const now = read.now()
  if (limits !== undefined && (await hasEnded(limits, row, reads, now)))
    return { ...row, expiresAt: EXPIRED }
  return isDesktopSessionRow(row) ? judgedDesktopRead(row, now, read.byToken, read.ledger) : row
}

const isSessionQuery = (args: readonly unknown[]): boolean =>
  (args[0] as { readonly model?: unknown } | undefined)?.model === 'session'

/** The adapter factory, its session reads judged by `limits` and the desktop rule. */
export const withSessionLimits = (
  factory: AuthAdapterFactory,
  limits: SessionLimits | undefined,
  now: () => number = Date.now,
  ledger: DesktopSessionLedger = processDesktopSessionLedger
): AuthAdapterFactory => {
  return (options) => {
    const adapter = factory(options)
    // eslint-disable-next-line sovrium/no-double-assertion -- the library types its adapter's reads generically per model; only the session reads below are made through it
    const reads = adapter as unknown as SessionReads
    return new Proxy(adapter, {
      get(target, property, receiver): unknown {
        const value: unknown = Reflect.get(target, property, receiver)
        if ((property !== 'findOne' && property !== 'findMany') || typeof value !== 'function') {
          return value
        }
        const read = value as (...a: readonly unknown[]) => Promise<unknown>
        return async (...args: readonly unknown[]): Promise<unknown> => {
          const found = await read.apply(target, [...args])
          if (!isSessionQuery(args)) return found
          return Array.isArray(found)
            ? Promise.all(
                found.map((row: unknown) =>
                  judged(limits, row, reads, { now, byToken: false, ledger })
                )
              )
            : judged(limits, found, reads, { now, byToken: property === 'findOne', ledger })
        }
      },
    })
  }
}

/** The auth library's adapter over `database`, its session reads judged by `limits`. */
export const limitedAuthAdapter = (
  database: DatabaseService,
  limits: SessionLimits | undefined
): AuthAdapterFactory => withSessionLimits(buildAuthDatabaseAdapter(database), limits)
