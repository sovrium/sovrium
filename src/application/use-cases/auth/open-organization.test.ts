/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import {
  OrganizationLifecycleDatabaseError,
  OrganizationLifecycleRepository,
} from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { createOrganization, type AllowedOpening } from './open-organization'

const OPENED_FOR_BEA: AllowedOpening = {
  app: { name: 'joinery', auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} } },
  name: 'Fell Kitchens',
  ownerId: 'bea',
  bound: undefined,
  verdict: { kind: 'none' },
  author: { kind: 'automation', automation: 'new-customer' },
}

/** Open it with a store answering `workInFirst` as given; the outcome, and what was written. */
const openedWith = async (workInFirst: () => Effect.Effect<void, unknown>) => {
  const wrote: string[] = []
  const services = Layer.mergeAll(
    Layer.succeed(OrganizationLifecycleRepository, {
      workInFirst: (userId: string, organizationId: string) => {
        wrote.push(`${userId} works in ${organizationId}`)
        return workInFirst()
      },
    } as unknown as OrganizationLifecycleRepository['Service']),
    Layer.succeed(AuditLogRepository, {
      append: ({ action }: { readonly action: string }) =>
        Effect.sync(() => void wrote.push(action)),
    } as unknown as AuditLogRepository['Service'])
  )
  const engine = {
    open: () => {
      wrote.push('opened')
      return Promise.resolve({ id: 'org-1' })
    },
    rename: () => Promise.reject(new Error('not renamed here')),
    choose: () => Promise.reject(new Error('not chosen here')),
  }
  // An opening with no record to file asks for nothing but these two.
  const outcome = await Effect.runPromise(
    createOrganization(engine, OPENED_FOR_BEA).pipe(
      Effect.provide(services)
    ) as unknown as Effect.Effect<unknown>
  )
  return { outcome, wrote }
}

describe('an organisation opened for somebody else', () => {
  test('its owner works in it, and the audit log has its line', async () => {
    expect(await openedWith(() => Effect.void)).toEqual({
      outcome: { kind: 'created', id: 'org-1' },
      wrote: ['opened', 'bea works in org-1', 'organization.created'],
    })
  })

  test('is open, once and with its line, when she could not be put to work in it', async () => {
    expect(
      await openedWith(() =>
        Effect.fail(new OrganizationLifecycleDatabaseError({ cause: 'the sessions are locked' }))
      )
    ).toEqual({
      outcome: { kind: 'created', id: 'org-1' },
      wrote: ['opened', 'bea works in org-1', 'organization.created'],
    })
  })
})
