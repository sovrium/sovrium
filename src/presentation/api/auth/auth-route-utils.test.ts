/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  isTablesRateLimitExceeded,
  tablesBudgetOf,
  getAuthRateLimitedPaths,
  holdAuthTry,
  isAuthRateLimitExceeded,
  recordAuthRateLimitRequest,
} from './auth-route-utils'
import { admitTablesReads, admitTablesReadsReleasable } from './tables-read-admission'

const NODE_MODULES = join(import.meta.dir, '..', '..', '..', '..', 'node_modules')

/**
 * The INSTALLED dist trees of every Better Auth plugin Sovrium configures
 * (`src/infrastructure/auth/better-auth/plugins/`), plus the core routes. A
 * plugin Sovrium starts enabling joins this list in the same change.
 *
 * The scan reads `node_modules`, never `vendor/better-auth`: every CI job
 * sparse-checks out `!/vendor` (ADR-031), so a unit test that reads it fails
 * everywhere but a checkout that holds the vendored source. The dist is
 * unminified and keeps one module per source file, so the same
 * `createAuthEndpoint(` split finds the same routes — and it is the code that
 * actually runs, which the vendored snapshot only mirrors.
 */
const ENABLED_DIST_TREES = [
  'better-auth/dist/api/routes',
  'better-auth/dist/plugins/admin',
  'better-auth/dist/plugins/device-authorization',
  'better-auth/dist/plugins/email-otp',
  'better-auth/dist/plugins/jwt',
  'better-auth/dist/plugins/magic-link',
  'better-auth/dist/plugins/organization',
  'better-auth/dist/plugins/two-factor',
  '@better-auth/api-key/dist',
  '@better-auth/mcp/dist',
  '@better-auth/oauth-provider/dist',
  '@better-auth/passkey/dist',
  '@better-auth/sso/dist',
]

/**
 * Routes whose handler calls a mail sender but that need no per-address
 * budget in Sovrium's configuration, each with the reason. Anything else that
 * sends mail must have a row in the budget table.
 */
const EXEMPT_MAIL_ROUTES: Readonly<Record<string, string>> = {
  '/delete-user': 'mails only the signed-in caller, after a fresh session check',
  '/verify-email': 'mails only after a valid token from an earlier, budgeted mail',
  '/email-otp/request-email-change':
    "Sovrium leaves the one-time-code plugin's changeEmail off, so the route refuses",
  '/organization/invite-member': 'Sovrium configures no sendInvitationEmail, so nothing is sent',
  '/two-factor/send-otp': 'Sovrium configures no OTP sender for two-factor, so nothing is sent',
}

const listSourceFiles = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return listSourceFiles(path)
    return entry.name.endsWith('.mjs') ? [path] : []
  })

/**
 * Every endpoint path whose handler calls something named like a mail sender
 * (`sendMagicLink`, `sendVerificationOTP`, `canSendVerification`, …). The
 * source is split at each `createAuthEndpoint(` so a call is attributed to
 * the endpoint whose body holds it.
 */
const findMailSendingRoutes = (): ReadonlyMap<string, string> =>
  new Map(
    ENABLED_DIST_TREES.flatMap((tree) => listSourceFiles(join(NODE_MODULES, tree))).flatMap(
      (file) =>
        readFileSync(file, 'utf8')
          .split('createAuthEndpoint(')
          .slice(1)
          .flatMap((body): readonly (readonly [string, string])[] => {
            const path = body.match(/^\s*["'`]([^"'`]+)["'`]/)?.[1]
            const sendsMail = /\b\w*[sS]end[A-Z]\w*\s*\(/.test(body)
            return path !== undefined && sendsMail
              ? [[path, relative(NODE_MODULES, file)] as const]
              : []
          })
    )
  )

/** How many requests from one address the path admits before refusing. */
const measureBudget = (path: string, ip: string): number => {
  const admitted = Array.from({ length: 50 }).findIndex(() => {
    if (isAuthRateLimitExceeded(path, ip, process.env)) return true
    recordAuthRateLimitRequest(path, ip, process.env)
    return false
  })
  return admitted === -1 ? Infinity : admitted
}

describe('auth rate-limit budget table', () => {
  test('the scan finds the mail-sending routes it is meant to find', () => {
    const routes = findMailSendingRoutes()
    expect(routes.has('/sign-in/magic-link')).toBe(true)
    expect(routes.has('/email-otp/send-verification-otp')).toBe(true)
    expect(routes.has('/change-email')).toBe(true)
    expect(routes.has('/send-verification-email')).toBe(true)
  })

  test('every mail-sending Better Auth route has a budget or a recorded exemption', () => {
    const budgeted = new Set(getAuthRateLimitedPaths())
    const unbudgeted = [...findMailSendingRoutes()]
      .filter(([path]) => !budgeted.has(`/api/auth${path}`))
      .filter(([path]) => EXEMPT_MAIL_ROUTES[path] === undefined)
      .map(([path, file]) => `${path} (${file})`)
    expect(unbudgeted).toEqual([])
  })

  test('every exemption still names a route that sends mail', () => {
    const routes = findMailSendingRoutes()
    expect(Object.keys(EXEMPT_MAIL_ROUTES).filter((path) => !routes.has(path))).toEqual([])
  })

  test('the invitation routes Sovrium owns are budgeted too', () => {
    expect(getAuthRateLimitedPaths()).toContain('/api/auth/admin/invite-user')
    expect(getAuthRateLimitedPaths()).toContain('/api/admin/invitations/:id/resend')
  })

  test('the mail-sending routes carry the documented budgets', () => {
    const expected: Readonly<Record<string, number>> = {
      '/api/auth/sign-in/magic-link': 5,
      '/api/auth/email-otp/send-verification-otp': 3,
      '/api/auth/email-otp/request-password-reset': 3,
      '/api/auth/forget-password/email-otp': 3,
      '/api/auth/send-verification-email': 3,
      '/api/auth/change-email': 3,
      '/api/auth/admin/invite-user': 10,
      '/api/auth/sign-in/email': 20,
      '/api/auth/sign-up/email': 20,
      '/api/auth/request-password-reset': 10,
      '/api/auth/oauth2/register': 20,
      '/api/admin/invitations/:id/resend': 10,
      '/api/auth/device': 5,
    }
    const measured = Object.fromEntries(
      Object.keys(expected).map((path) => [path, measureBudget(path, '203.0.113.10')])
    )
    expect(measured).toEqual(expected)
  })

  test('the mounted paths are exactly the budget table, and each one is capped', () => {
    const paths = getAuthRateLimitedPaths()
    expect(new Set(paths).size).toBe(paths.length)
    const uncapped = paths.filter((path) => measureBudget(path, '203.0.113.20') === Infinity)
    expect(uncapped).toEqual([])
  })

  test('every Sovrium-owned sign-in route has a row of its own: the wallet routes take 20', () => {
    // A sign-in route without a row would be capped by nothing but the window.
    const SOVRIUM_SIGN_IN_ROUTES = ['/api/auth/wallet/nonce', '/api/auth/sign-in/wallet']
    const paths = getAuthRateLimitedPaths()
    expect(SOVRIUM_SIGN_IN_ROUTES.filter((path) => !paths.includes(path))).toEqual([])
    expect(SOVRIUM_SIGN_IN_ROUTES.map((path) => measureBudget(path, '203.0.113.40'))).toEqual([
      20, 20,
    ])
  })

  test('a path outside the table is never limited', () => {
    expect(measureBudget('/api/auth/get-session', '203.0.113.30')).toBe(Infinity)
  })
})

/** The size of the records budget a request draws on. */
const size = (method: string, path: string, caller: string) =>
  tablesBudgetOf(method, path, caller, process.env)?.config.maxRequests

describe('records rate-limit budgets', () => {
  test('the four write methods share one budget of 120 per caller', () => {
    const buckets = ['POST', 'PATCH', 'PUT', 'DELETE'].map(
      (method) =>
        tablesBudgetOf(method, '/api/tables/orders/records/1', 'user:u-1', process.env)?.bucket
    )
    expect(new Set(buckets)).toEqual(new Set(['write']))
    expect(size('DELETE', '/api/tables/orders/records/1', 'user:u-1')).toBe(120)
  })

  test('a signed-in person reads up to 600, a visitor up to 100', () => {
    expect(size('GET', '/api/tables/orders/records', 'user:u-1')).toBe(600)
    expect(size('GET', '/api/tables/orders/records', 'ip:203.0.113.4')).toBe(100)
  })

  test('an API key has one budget of its own for every method', () => {
    expect(tablesBudgetOf('GET', '/api/tables', 'key:abc', process.env)).toEqual(
      tablesBudgetOf('DELETE', '/api/tables/orders/records/1', 'key:abc', process.env)
    )
    expect(size('POST', '/api/tables/orders/records', 'key:abc')).toBe(300)
  })

  test('a HEAD draws on the read budget it runs, whatever the case of the method', () => {
    expect(
      tablesBudgetOf('HEAD', '/api/tables/orders/records', 'ip:203.0.113.4', process.env)
    ).toEqual(tablesBudgetOf('GET', '/api/tables/orders/records', 'ip:203.0.113.4', process.env))
    expect(
      tablesBudgetOf('delete', '/api/tables/orders/records/1', 'user:u-1', process.env)?.bucket
    ).toBe('write')
  })

  test('the check of an import spends nothing of the write budget', () => {
    const check = '/api/tables/orders/records/import/check'
    expect(tablesBudgetOf('POST', check, 'user:u-1', process.env)).toEqual({
      ...tablesBudgetOf('GET', '/api/tables/orders/records', 'user:u-1', process.env)!,
      bucket: 'check',
    })
    expect(size('POST', check, 'ip:203.0.113.4')).toBe(100)
  })

  test('a call of a database function draws on a call budget the size of the read budget, never on the write budget', () => {
    const call = tablesBudgetOf(
      'POST',
      '/api/database-functions/customer_revenue',
      'user:u-1',
      process.env
    )
    expect(call?.bucket).toBe('call')
    expect(call?.config.maxRequests).toBe(600)
    expect(call?.bucket).not.toBe(
      tablesBudgetOf('POST', '/api/tables/orders/records', 'user:u-1', process.env)?.bucket
    )
    expect(
      tablesBudgetOf('POST', '/api/database-functions/top_customers', 'user:u-1', process.env)
        ?.bucket
    ).toBe('call')
  })

  test('the call budget follows RATE_LIMIT_READS', () => {
    const previous = process.env['RATE_LIMIT_READS']
    process.env['RATE_LIMIT_READS'] = '4'
    try {
      expect(size('POST', '/api/database-functions/customer_revenue', 'user:u-1')).toBe(4)
    } finally {
      if (previous === undefined) delete process.env['RATE_LIMIT_READS']
      else process.env['RATE_LIMIT_READS'] = previous
    }
  })

  test("an API key's calls draw on the key's own budget", () => {
    expect(
      tablesBudgetOf('POST', '/api/database-functions/customer_revenue', 'key:abc', process.env)
    ).toEqual(tablesBudgetOf('GET', '/api/tables', 'key:abc', process.env))
  })

  test('a preflight is not counted', () => {
    expect(
      tablesBudgetOf('OPTIONS', '/api/tables/orders/records', 'ip:203.0.113.4', process.env)
    ).toBeUndefined()
    expect(
      tablesBudgetOf('OPTIONS', '/api/database-functions/customer_revenue', 'user:u-1', process.env)
    ).toBeUndefined()
  })
})

/** Run `body` with `RATE_LIMIT_READS` set to `reads`. */
const withReads = (reads: string, body: () => void): void => {
  const previous = process.env['RATE_LIMIT_READS']
  process.env['RATE_LIMIT_READS'] = reads
  try {
    body()
  } finally {
    if (previous === undefined) delete process.env['RATE_LIMIT_READS']
    else process.env['RATE_LIMIT_READS'] = previous
  }
}

describe('a batch of reads spends the read budget at once', () => {
  test('a batch that fits is spent whole, on the budget the GETs draw on', () => {
    withReads('5', () => {
      const caller = `user:batch-${crypto.randomUUID()}`
      expect(admitTablesReads(caller, 3, process.env)).toBeUndefined()
      expect(admitTablesReads(caller, 2, process.env)).toBeUndefined()
      expect(
        isTablesRateLimitExceeded('GET', '/api/tables/deals/records', caller, process.env)
      ).toBe(true)
      expect(
        isTablesRateLimitExceeded('POST', '/api/tables/deals/records', caller, process.env)
      ).toBe(false)
    })
  })

  test('a batch that does not fit spends nothing and says when it would', () => {
    withReads('5', () => {
      const caller = `user:batch-${crypto.randomUUID()}`
      const now = 1_000_000
      expect(admitTablesReads(caller, 4, process.env, now)).toBeUndefined()
      expect(admitTablesReads(caller, 2, process.env, now + 10_000)).toBe(50)
      // Nothing was spent: the one read left still fits.
      expect(admitTablesReads(caller, 1, process.env, now + 10_000)).toBeUndefined()
    })
  })

  test('a batch larger than the whole budget waits a whole window, and no read is free', () => {
    withReads('5', () => {
      const caller = `user:batch-${crypto.randomUUID()}`
      expect(admitTablesReads(caller, 6, process.env, 2_000_000)).toBe(60)
      expect(admitTablesReads(caller, 0, process.env, 2_000_000)).toBeUndefined()
    })
  })
})

const admitted = (caller: string, reads: number, now: number) => {
  const verdict = admitTablesReadsReleasable(caller, reads, process.env, now)
  if (!verdict.admitted) throw new Error('refused')
  return verdict.admission
}
/** How many more single reads the caller fits at `now`. */
const room = (caller: string, now: number): number =>
  Array.from({ length: 20 }).filter(
    () => admitTablesReads(caller, 1, process.env, now) === undefined
  ).length

describe('an admission hands back only what it recorded', () => {
  test('a bound of 12 admitted and 5 reads made leaves 5 of that request in the window', () => {
    withReads('20', () => {
      const caller = `user:release-${crypto.randomUUID()}`
      const now = 3_000_000
      const admission = admitted(caller, 12, now)
      expect(admission.release(12 - 5)).toBe(7)
      expect(room(caller, now)).toBe(15)
    })
  })

  test('releasing more than was admitted releases only what was admitted, once', () => {
    withReads('20', () => {
      const caller = `user:release-${crypto.randomUUID()}`
      const now = 4_000_000
      expect(admitTablesReads(caller, 4, process.env, now)).toBeUndefined()
      const admission = admitted(caller, 3, now)
      expect(admission.release(50)).toBe(3)
      expect(admission.release(50)).toBe(0)
      // The 4 recorded by the other admission stay spent.
      expect(room(caller, now)).toBe(16)
    })
  })

  test('two concurrent admissions never release each other’s units', () => {
    withReads('20', () => {
      const caller = `user:release-${crypto.randomUUID()}`
      const now = 5_000_000
      // Both recorded at the same instant: the release counts, it never takes more.
      const first = admitted(caller, 5, now)
      const second = admitted(caller, 5, now)
      expect(first.release(5)).toBe(5)
      expect(first.release(5)).toBe(0)
      expect(second.release(1)).toBe(1)
      // The second's four other units are still in the window.
      expect(room(caller, now)).toBe(16)
    })
  })

  test('a release after the window moved is harmless', () => {
    withReads('5', () => {
      const caller = `user:release-${crypto.randomUUID()}`
      const now = 6_000_000
      const admission = admitted(caller, 5, now)
      const later = now + 61_000
      expect(admitTablesReads(caller, 5, process.env, later)).toBeUndefined()
      expect(admission.release(5)).toBe(0)
      expect(admitTablesReads(caller, 1, process.env, later)).toBe(60)
    })
  })

  test('a refused admission records nothing and has nothing to release', () => {
    withReads('5', () => {
      const caller = `user:release-${crypto.randomUUID()}`
      expect(admitTablesReadsReleasable(caller, 6, process.env, 7_000_000)).toEqual({
        admitted: false,
        retryAfterSeconds: 60,
      })
      expect(room(caller, 7_000_000)).toBe(5)
    })
  })
})

describe('holdAuthTry', () => {
  const lookup = '/api/auth/device'

  test('refuses past the budget, and counts beside the requests of the route itself', () => {
    const ip = '203.0.113.71'
    recordAuthRateLimitRequest(lookup, ip, process.env)
    const held = Array.from({ length: 5 }, () => holdAuthTry(lookup, ip, process.env))
    expect(held.map((giveBack) => giveBack !== undefined)).toEqual([true, true, true, true, false])
    expect(isAuthRateLimitExceeded(lookup, ip, process.env)).toBe(true)
  })

  test('hands back one try, and no more than it took', () => {
    const ip = '203.0.113.72'
    const held = Array.from({ length: 5 }, () => holdAuthTry(lookup, ip, process.env))
    held[0]?.()
    expect(holdAuthTry(lookup, ip, process.env)).toBeDefined()
    expect(holdAuthTry(lookup, ip, process.env)).toBeUndefined()
  })
})
