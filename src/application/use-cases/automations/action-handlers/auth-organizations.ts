/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `auth/listOrganizations`, `auth/closeOrganization` and
 * `auth/eraseOrganization`: the life of a customer organisation, run by a job
 * serving them all with nobody at the keyboard. Decoding accepts the three only
 * in an automation declaring `organizations: all`, so no customer starts one.
 *
 * Closing one already closed, and erasing one already erased, succeed and
 * change nothing, so a job run twice ends the same. The erasure FAILS on an
 * open organisation and on an id no customer has, and deletes nothing.
 */

import { Clock, Effect } from 'effect'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { closeOrganization } from '@/application/use-cases/auth/close-organization'
import { eraseOrganization } from '@/application/use-cases/auth/erase-organization'
import {
  filesLeftSentence,
  requiredLinksSentence,
  storesOutOfReachSentence,
} from '@/domain/models/app/auth/organization-erasure-service'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { logError } from '@/infrastructure/logging/logger'
import { inOrganization } from './record/step-organization'
import { actionAttributes, stringProp } from './shared'
import { stepWriter } from './signature'
import type { ActionHandler, ActionOutcome } from './shared'
import type { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import type { StaffOrganizationQuery } from '@/application/ports/repositories/auth/organization-repository'
import type { LiveConnections } from '@/application/ports/services/live-connections'

/** The services the three steps reach, beyond those every step has. */
export type OrganizationStepRequirements = OrganizationLifecycleRepository | LiveConnections

/** How many one read of the list answers; the step reads them all. */
const PAGE = 500

const DAY_MS = 24 * 60 * 60 * 1000

const propsOf = (action: Readonly<Record<string, unknown>>) =>
  (action['props'] as Readonly<Record<string, unknown>> | undefined) ?? {}

const failed = (error: string): ActionOutcome => ({ status: 'failure', error })

/** Log why the store refused, and fail the step with a sentence its author can read. */
const failingAs =
  (label: string, sentence: string) =>
  <E, R>(step: Effect.Effect<ActionOutcome, E, R>): Effect.Effect<ActionOutcome, never, R> =>
    step.pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError(`[automations] ${label} failed`, cause))
      ),
      // effect-swallow: logged above; the run fails with this sentence, and the next run of the job takes the work up again.
      Effect.orElseSucceed(() => failed(`${label}: ${sentence}`))
    )

/** Every organisation the filter keeps, a page of the list after the other. */
const listAll = (
  filter: Pick<StaffOrganizationQuery, 'status' | 'closedBy'>,
  offset = 0
): Effect.Effect<
  readonly {
    readonly id: string
    readonly name: string | null
    readonly closedAt: string | null
  }[],
  unknown,
  OrganizationRepository
> =>
  Effect.gen(function* () {
    const { organizations, total } = yield* (yield* OrganizationRepository).listForStaff({
      ...filter,
      limit: PAGE,
      offset,
    })
    const listed = organizations.map(({ id, name, closedAt }) => ({
      id,
      name,
      closedAt: closedAt === null ? null : closedAt.toISOString(),
    }))
    const next = offset + listed.length
    if (listed.length === 0 || next >= total) return listed
    return [...listed, ...(yield* listAll(filter, next))]
  })

/** `auth/listOrganizations`: the open ones, or those closed for at least so many days. */
export const handleAuthListOrganizations: ActionHandler = (action) =>
  Effect.gen(function* () {
    const { status, closedForDays } = propsOf(action)
    const now = yield* Clock.currentTimeMillis
    const organizations = yield* listAll({
      status: status === 'closed' ? 'closed' : 'open',
      ...(typeof closedForDays === 'number'
        ? { closedBy: new Date(now - closedForDays * DAY_MS) }
        : {}),
    })
    return {
      status: 'success',
      output: { organizations, count: organizations.length },
    } as const satisfies ActionOutcome
  }).pipe(
    failingAs('auth.listOrganizations', 'the organisations could not be read'),
    Effect.withSpan('automations.handle-auth-list-organizations', {
      attributes: actionAttributes(action),
    })
  )

/** `auth/closeOrganization`: end the access of its people, and keep what it holds. */
export const handleAuthCloseOrganization: ActionHandler = (action, app, automation, runContext) =>
  Effect.gen(function* () {
    const id = stringProp(propsOf(action), 'organization').trim()
    if (id === '') return failed('auth.closeOrganization requires a non-empty `organization`')
    const within = inOrganization(runContext, reachOfOrganization(app, { id }))
    const closedAt = yield* closeOrganization({ app, writer: stepWriter(within) }, id, {
      kind: 'automation',
      automation: automation.name,
    })
    return closedAt === undefined
      ? failed(`auth.closeOrganization: no organisation has the id '${id}'`)
      : ({
          status: 'success',
          output: { organization: id, closedAt: closedAt.toISOString() },
        } as const)
  }).pipe(
    failingAs('auth.closeOrganization', 'the organisation could not be closed'),
    Effect.withSpan('automations.handle-auth-close-organization', {
      attributes: actionAttributes(action),
    })
  )

/** `auth/eraseOrganization`: delete for good what a closed one holds. */
export const handleAuthEraseOrganization: ActionHandler = (action, app, automation, runContext) =>
  Effect.gen(function* () {
    const label = 'auth.eraseOrganization'
    const id = stringProp(propsOf(action), 'organization').trim()
    if (id === '') return failed(`${label} requires a non-empty \`organization\``)
    const within = inOrganization(runContext, reachOfOrganization(app, { id }))
    const erased = yield* eraseOrganization({ app, writer: stepWriter(within) }, id, {
      kind: 'automation',
      automation: automation.name,
    })
    switch (erased.kind) {
      case 'absent':
        return failed(`${label}: no organisation has the id '${id}'`)
      case 'open':
        return failed(
          `${label}: the organisation '${id}' is open. It must be closed first, with auth/closeOrganization; nothing was deleted.`
        )
      case 'held':
        return failed(
          `${label}: '${id}' was not erased and nothing was deleted: ${requiredLinksSentence(erased.links)}.`
        )
      case 'out-of-reach':
        return failed(
          `${label}: '${id}' was not erased and nothing was deleted: ${storesOutOfReachSentence(erased.stores)}.`
        )
      case 'unfinished':
        return failed(`${label}: '${id}' is not erased yet: ${filesLeftSentence(erased.files)}.`)
      case 'erased':
        return { status: 'success', output: { organization: id, erased: erased.first } } as const
    }
  }).pipe(
    failingAs(
      'auth.eraseOrganization',
      'the erasure stopped before its end. The organisation stays closed; run the step again to finish it.'
    ),
    Effect.withSpan('automations.handle-auth-erase-organization', {
      attributes: actionAttributes(action),
    })
  )

/** The three handlers, by key. */
export const ORGANIZATION_HANDLERS: ReadonlyArray<readonly [string, ActionHandler]> = [
  ['auth/listOrganizations', handleAuthListOrganizations],
  ['auth/closeOrganization', handleAuthCloseOrganization],
  ['auth/eraseOrganization', handleAuthEraseOrganization],
]
