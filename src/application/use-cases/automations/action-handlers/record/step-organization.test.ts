/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { reachOfInstanceJob } from '@/domain/models/app/auth/organization-reach-service'
import { inStepOrganization, type StepAccess } from './step-organization'
import type { ActionHandler, ActionOutcome } from '../shared'
import type { App } from '@/domain/models/app'

const APP = {
  name: 'studio',
  auth: { organizations: {} },
  tables: [{ id: 1, name: 'projects', fields: [] }],
} as unknown as App

const STEP = { name: 'plan', props: { table: 'projects', organization: 'org-a' } }
const REFUSED = {
  status: 'failure',
  error: "Step 'plan' names an organisation that is being erased. Nothing was saved.",
  retryable: false,
} as const

/** What the step answers; `standings`, how the closed organisation reads each time it is asked. */
const answered = async (
  access: StepAccess,
  outcome: ActionOutcome,
  standings: readonly { readonly status: 'closed' | 'erased'; readonly erasing: boolean }[]
) => {
  const calls = { handled: 0, asked: 0 }
  const handler: ActionHandler = () =>
    Effect.sync(() => {
      calls.handled += 1
      return outcome
    })
  const lifecycle = {
    find: (id: string) =>
      Effect.sync(() => ({ id, name: undefined, ...standings[calls.asked++]! })),
  } as unknown as typeof OrganizationLifecycleRepository.Service
  const organizations = {
    exists: () => Effect.succeed(false),
  } as unknown as typeof OrganizationRepository.Service
  const answer = await Effect.runPromise(
    inStepOrganization(access, handler)(STEP, APP, {} as never).pipe(
      withinReach(reachOfInstanceJob(APP)),
      Effect.provideService(OrganizationLifecycleRepository, lifecycle),
      Effect.provideService(OrganizationRepository, organizations)
    ) as unknown as Effect.Effect<ActionOutcome>
  )
  return { answer, ...calls }
}

const CLOSED = { status: 'closed', erasing: false } as const
const ERASING = { status: 'closed', erasing: true } as const
const SAVED = { status: 'success', output: { id: '7' } } as const
const FAILED = { status: 'failure', error: 'Failed to create record in projects' } as const

describe('inStepOrganization, in a closed organisation', () => {
  test('a step writes there until its erasure begins, then is refused before it does anything', async () => {
    expect(await answered('writes', SAVED, [CLOSED])).toEqual({
      ...{ answer: SAVED, handled: 1, asked: 1 },
    })
    expect(await answered('writes', SAVED, [ERASING])).toEqual({
      ...{ answer: REFUSED, handled: 0, asked: 1 },
    })
  })

  test('a write refused because the erasure began meanwhile is answered the same', async () => {
    for (const later of [ERASING, { status: 'erased', erasing: false } as const])
      expect((await answered('writes', FAILED, [CLOSED, later])).answer).toEqual(REFUSED)
  })

  test('any other failure keeps its own words', async () => {
    expect((await answered('writes', FAILED, [CLOSED, CLOSED])).answer).toEqual(FAILED)
  })

  test('a step that only reads goes on while it is erased, and finds none once it is', async () => {
    expect((await answered('reads', SAVED, [ERASING])).answer).toEqual(SAVED)
    const { answer, handled } = await answered('reads', SAVED, [
      { status: 'erased', erasing: false },
    ])
    expect(answer.error).toBe("Step 'plan' names an organisation the app does not have")
    expect(handled).toBe(0)
  })
})
