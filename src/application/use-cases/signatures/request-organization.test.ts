/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { inRequestOrganization } from '@/application/use-cases/signatures/request-organization'
import { DatabaseError } from '@/domain/errors'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import type { App } from '@/domain/models/app'

const tables = [{ id: 1, name: 'contracts', fields: [] }]
const TENANT = { name: 'hr', auth: { organizations: {} }, tables } as unknown as App
const PLAIN = { name: 'hr', auth: {}, tables } as unknown as App

/** The reach a program runs in once wrapped, over a store answering `organizationOf`. */
const reachOver = (
  app: App,
  organizationOf: () => Effect.Effect<string | undefined, DatabaseError>
) =>
  Effect.runPromise(
    Effect.map(OrganizationBoundary, (reach) => reach).pipe(
      inRequestOrganization(app, { signerId: 's-1' }),
      withinReach(NEUTRAL_REACH),
      Effect.provideService(SignatureRequestRepository, {
        organizationOf,
      } as unknown as typeof SignatureRequestRepository.Service)
    )
  )

const failing = () => Effect.fail(new DatabaseError('down', undefined))

describe('inRequestOrganization', () => {
  test('works inside the organisation the request was sent in', async () => {
    const reach = await reachOver(TENANT, () => Effect.succeed('org-a'))
    expect(reach).toMatchObject({ kind: 'one', organizationId: 'org-a' })
  })

  test('reaches no customer record for a request of none, or one it could not read', async () => {
    expect((await reachOver(TENANT, () => Effect.void as never)).kind).toBe('none')
    expect((await reachOver(TENANT, failing)).kind).toBe('none')
  })

  test('asks nothing in an app serving no organisations', async () => {
    const asked: string[] = []
    const reach = await reachOver(PLAIN, () =>
      Effect.sync(() => {
        asked[asked.length] = 'asked'
        return 'org-a'
      })
    )
    expect(reach).toEqual(NEUTRAL_REACH)
    expect(asked).toEqual([])
  })
})
