/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { BreachedPasswordList } from '@/application/ports/services/breached-password-list'
import { SecurityEventPublisher } from '@/infrastructure/telemetry/security-events/security-event-stream'
import { reportBreachedPassword } from './breached-password-event'
import { BreachedPasswordListLive } from './breached-password-list-live'
import type { SecurityEventInput } from '@/infrastructure/telemetry/security-events/security-event'

/** A publisher that keeps what it is handed. */
const recording = () => {
  const published: SecurityEventInput[] = []
  return {
    published,
    publisher: { streaming: true, publish: (event: SecurityEventInput) => published.push(event) },
  }
}

/**
 * `auth.password.breached` is raised once for each refused password on every
 * road that refuses one. Each road below is held to calling the one reporter
 * where it refuses; a road added without it, or a call removed, fails here.
 */
const ROADS: readonly { readonly road: string; readonly file: string; readonly call: string }[] = [
  {
    road: "the auth library's endpoints (sign-up, change, resets, the administrator's)",
    file: 'src/infrastructure/auth/better-auth/breached-password-guard.ts',
    call: 'reportBreachedPassword(',
  },
  {
    road: 'an accepted invitation, to the app',
    file: 'src/application/use-cases/auth/accept-invitation.ts',
    call: 'refusalOfChosenPassword(',
  },
  {
    road: 'an accepted invitation, to a customer organisation',
    file: 'src/application/use-cases/auth/accept-organization-invitation.ts',
    call: 'refusalOfChosenPassword(',
  },
  {
    road: 'the password either of the two chooses',
    file: 'src/application/use-cases/auth/chosen-password.ts',
    call: 'reportBreachedPassword()',
  },
  {
    road: "the invitation engine's reporter",
    file: 'src/infrastructure/auth/better-auth/invitation-services.ts',
    call: 'reportBreachedPassword(eventPublisherOf(',
  },
  {
    road: 'the `auth/createUser` automation action',
    file: 'src/infrastructure/auth/better-auth/config-account-provisioner-live.ts',
    call: 'reportBreachedPassword(publisher)',
  },
  {
    road: '`sovrium seed`',
    file: 'src/cli/commands/seed/account-plan.ts',
    call: 'reportBreachedPasswords(',
  },
  {
    road: "the first administrator's claim",
    file: 'src/application/use-cases/auth/bootstrap-token.ts',
    call: 'list.reportBreached()',
  },
]

const ROOT = join(import.meta.dir, '..', '..', '..')

describe('every road that refuses a breached password raises the event', () => {
  for (const { road, file, call } of ROADS) {
    test(road, () => {
      expect(readFileSync(join(ROOT, file), 'utf8')).toContain(call)
    })
  }
})

describe('reportBreachedPassword', () => {
  test('raises one failure, with the account id when there is one and nothing else', () => {
    const { published, publisher } = recording()
    reportBreachedPassword(publisher, 'account-7')
    reportBreachedPassword(publisher)
    expect(published).toEqual([
      { name: 'auth.password.breached', outcome: 'failure', userId: 'account-7', surface: 'auth' },
      { name: 'auth.password.breached', outcome: 'failure', surface: 'auth' },
    ])
  })

  test("the port's reporter raises it on the running server's stream", async () => {
    const { published, publisher } = recording()
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* (yield* BreachedPasswordList).reportBreached()
      }).pipe(
        Effect.provide(BreachedPasswordListLive),
        Effect.provideService(SecurityEventPublisher, publisher)
      )
    )
    expect(published.map((event) => event.name)).toEqual(['auth.password.breached'])
  })
})
