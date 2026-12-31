/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Open a customer organisation: who may, whose it is, and the record
 * describing it.
 *
 * Every refusal but one is decided before anything is written, those of the
 * record included (`organization-opening-record.ts`). Then the organisation
 * and its owner are written by the sign-in library, and the record by the one
 * road every record takes, so its automations and webhooks run. The two cannot
 * share a transaction: the library takes none from its caller. So the
 * organisation is removed when its record cannot be written, and an
 * organisation never outlives the failure of the record describing it. How many
 * its owner may belong to is checked again once it is written, before anything
 * else reads it.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { OrganizationMemberRepository } from '@/application/ports/repositories/auth/organization-member-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { buildSystemSession } from '@/application/use-cases/automations/build-guest-session'
import { createRecordWithSideEffects } from '@/application/use-cases/tables/record-write-roads'
import { getUserGroups } from '@/application/use-cases/tables/user-groups'
import {
  hasRoomForOneMore,
  openingBound,
  organizationCreationMode,
  type OpeningBound,
} from '@/domain/models/app/auth/organization-opening-service'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import {
  judgeOrganizationRecordNames,
  openerRoleOf,
  type OrganizationRecordVerdict,
} from '@/domain/models/app/auth/organization-record-service'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import {
  OrganizationEngineError,
  standingToOpen,
  workIn,
  type OrganizationChange,
} from './customer-organizations'
import { recordOpening, type LifecycleAuthor } from './organization-lifecycle-trail'
import {
  givingFilesTo,
  judgeOpeningRecord,
  withFilesOfOpening,
  type JudgedRecord,
  type OpeningRecord,
} from './organization-opening-record'
import type { OrganizationEngine } from '@/application/ports/contracts/organization-engine'
import type { App } from '@/domain/models/app'

/** What a person asks for when she opens one. */
export interface OrganizationOpening {
  readonly app: App
  readonly userId: string
  /** How she opened her session: standing as staff may ask for a passkey. */
  readonly signInMethod: string | null | undefined
  /** Her request's headers, which name the session to work in it. */
  readonly headers: Headers
  readonly name: string
  readonly record: Readonly<Record<string, unknown>> | undefined
  /** The address of the account that becomes its owner, instead of her. */
  readonly owner: string | undefined
}

/**
 * Whose organisation it will be, or why nobody's: the refusals a caller is told
 * apart. With it, the role the values of its record are judged as.
 */
const futureOwner = Effect.fnUntraced(function* (opening: OrganizationOpening) {
  const repository = yield* OrganizationRepository
  const mine = yield* repository.listMemberships(opening.userId)
  const stands = yield* standingToOpen(opening.app, opening, mine.length)
  const { staff, limit, standing } = stands
  const role = openerRoleOf(opening.app, stands.role, staff)
  const bound = openingBound(organizationCreationMode(opening.app), staff, limit)
  if (opening.owner === undefined) return { role, standing, ownerId: opening.userId, bound }
  // Naming somebody else is staff's; the number is then the owner's, not hers.
  if (!staff) return { role, standing: 'refused' as const, ownerId: opening.userId, bound }
  const address = opening.owner.trim().toLowerCase()
  const accounts = yield* (yield* AuthRepository).findUserIdsByEmails([address])
  const ownerId = accounts.get(address)
  // Staff read every account there is, so an address without one is told as it is.
  if (ownerId === undefined) {
    return { role, standing: 'no-account' as const, ownerId: opening.userId, bound }
  }
  const theirs = ownerId === opening.userId ? mine : yield* repository.listMemberships(ownerId)
  const room = hasRoomForOneMore(theirs.length, limit)
  return { role, standing: room ? ('allowed' as const) : ('at-limit' as const), ownerId, bound }
})

/** The files judged as hers before the opening, and moved with it: no other may be named. */
const onlyFilesGiven = (files: JudgedRecord['given']['files']) =>
  ({ asks: 'nobody', because: 'stored-by-the-engine', files }) as const

/**
 * File the record describing `organizationId`. The engine writes it, so the
 * author is the system. One somebody sent was judged as hers beforehand, and the
 * files it names become the organisation's (`given`): it may name those alone.
 * One the operator opens from his command holds what the app's configuration writes.
 */
const fileRecord = (
  app: App,
  organizationId: string,
  { table, values, given }: OpeningRecord & Partial<Pick<JudgedRecord, 'given'>>
) =>
  createRecordWithSideEffects({
    session: buildSystemSession(),
    app,
    tableName: table,
    fields: values,
    ...(given === undefined
      ? { filesNamedBy: { asks: 'nobody', because: 'configured' } as const }
      : { rulesJudged: true as const, filesNamedBy: onlyFilesGiven(given.files) }),
  }).pipe(
    (filed) => (given === undefined ? filed : givingFilesTo({ app, organizationId, given }, filed)),
    // The record is the new organisation's own, so it is the one it is written in.
    withinReach(reachOfOrganization(app, { id: organizationId, opening: true })),
    Effect.withSpan('auth.file-organization-record', {
      attributes: { 'sovrium.organization.id': organizationId },
    })
  )

/** Take back an organisation whose opening did not finish. */
const takeBack = (organizationId: string) =>
  OrganizationRepository.use((repository) => repository.remove(organizationId)).pipe(
    // effect-swallow: the opening's own failure is the one the caller is told; an organisation left behind is logged with its id for the operator.
    Effect.catchCause((cause) =>
      Effect.sync(() =>
        logError('[organizations] an organisation without its record could not be removed', cause, {
          'sovrium.organization.id': organizationId,
        })
      )
    )
  )

/**
 * Check again, on what is written, that its owner belongs to no more than she
 * may: `undefined` when she does not, else the refusal, and then the
 * organisation is gone. Two requests of hers at the same moment both find room
 * before either is written; here they are judged one after the other.
 */
const refusedOnceOpen = Effect.fnUntraced(function* (
  organizationId: string,
  userId: string,
  bound: OpeningBound | undefined
) {
  if (bound === undefined) return undefined
  const settled = yield* (yield* OrganizationMemberRepository)
    .settleOpening({ organizationId, userId, limit: bound.limit })
    .pipe(Effect.onError(() => takeBack(organizationId)))
  return settled === 'full' ? bound.past : undefined
})

/** Work in the one just opened. It is open whether or not this succeeds, and she can choose it. */
const workInIt = (engine: OrganizationEngine, change: OrganizationChange) =>
  workIn(engine, change).pipe(
    // effect-swallow: the organisation is open and listed; the choice is one request away, so a failure here is only logged.
    Effect.catchCause((cause) =>
      Effect.sync(() =>
        logWarning('[organizations] the organisation just opened was not made the active one', {
          'sovrium.organization.id': change.organizationId,
          cause: String(cause),
        })
      )
    )
  )

/**
 * Have the owner somebody else opened it for work in it. It is open whether or
 * not this succeeds, and she can choose it: the caller is not told it failed,
 * or asking again would open a second one.
 */
const ownerWorksInIt = (ownerId: string, organizationId: string) =>
  OrganizationLifecycleRepository.use((repository) =>
    repository.workInFirst(ownerId, organizationId)
  ).pipe(
    // effect-swallow: the organisation is open and listed to its owner; working in it is one choice away, so a failure here is only logged.
    Effect.catchCause((cause) =>
      Effect.sync(() =>
        logWarning(
          '[organizations] the owner of the organisation just opened does not work in it',
          {
            'sovrium.organization.id': organizationId,
            cause: String(cause),
          }
        )
      )
    )
  )

/** An organisation whose opening was judged and allowed. */
export interface AllowedOpening {
  readonly app: App
  readonly name: string
  readonly ownerId: string
  readonly bound: OpeningBound | undefined
  readonly verdict: Extract<OrganizationRecordVerdict, { readonly kind: 'record' | 'none' }>
  readonly author: LifecycleAuthor
}

/**
 * Write one whose opening is allowed: the organisation and its owner, the number
 * she may belong to judged again on what was written, and the `record` describing
 * it. A refusal or a failure leaves nothing written.
 */
const writeOrganization = Effect.fnUntraced(function* (
  engine: OrganizationEngine,
  { app, name, ownerId, bound }: Omit<AllowedOpening, 'verdict' | 'author'>,
  record: Parameters<typeof fileRecord>[2] | undefined
) {
  const { id } = yield* Effect.tryPromise({
    try: () => engine.open({ name, ownerId }),
    catch: (cause) => new OrganizationEngineError({ cause }),
  })
  const refused = yield* refusedOnceOpen(id, ownerId, bound)
  if (refused !== undefined) return { kind: refused } as const
  if (record !== undefined) {
    yield* fileRecord(app, id, record).pipe(Effect.onError(() => takeBack(id)))
  }
  return { kind: 'created', id } as const
})

/** What follows once it is written: its owner finds it, and the audit log says who opened it. */
const settleOpened = Effect.fnUntraced(function* (
  id: string,
  { ownerId, author }: Pick<AllowedOpening, 'ownerId' | 'author'>
) {
  // Opened for her by somebody else: she finds it on the page she already has open.
  if (author.kind !== 'user' || author.userId !== ownerId) {
    yield* ownerWorksInIt(ownerId, id)
  }
  yield* recordOpening(id, author)
})

/**
 * Create one whose opening is allowed, its record holding the values of the
 * verdict as they are. A refusal or a failure leaves nothing written.
 */
export const createOrganization = Effect.fn('auth.create-organization')(function* (
  engine: OrganizationEngine,
  opening: AllowedOpening
) {
  const { verdict } = opening
  const record = verdict.kind === 'record' ? verdict : undefined
  const written = yield* writeOrganization(engine, opening, record)
  if (written.kind === 'created') yield* settleOpened(written.id, opening)
  return written
})

/**
 * Open one. The outcome is the organisation, or the one reason it was not
 * opened; a refusal has left nothing written.
 */
export const openOrganization = Effect.fn('auth.open-organization')(function* (
  engine: OrganizationEngine,
  opening: OrganizationOpening
) {
  const { app, userId, name } = opening
  const { role, standing, ownerId, bound } = yield* futureOwner(opening)
  // Apart from the others: its answer is worded in the language staff read.
  if (standing === 'no-account') return { kind: standing } as const
  if (standing !== 'allowed') return { kind: standing } as const

  const sender = { app, userId, role, groups: yield* getUserGroups(userId), ownerId }
  const verdict = judgeOrganizationRecordNames(app, sender, opening.record)
  if (verdict.kind !== 'record' && verdict.kind !== 'none') return verdict

  const allowed = { app, name, ownerId, bound }
  const opened =
    verdict.kind === 'none'
      ? yield* writeOrganization(engine, allowed, undefined)
      : yield* withFilesOfOpening(sender, yield* judgeOpeningRecord(sender, verdict), (record) =>
          writeOrganization(engine, allowed, record)
        )
  if (opened.kind !== 'created') return opened
  const { id } = opened
  yield* settleOpened(id, { ownerId, author: { kind: 'user', userId } })
  // Staff opening one for somebody else goes on working where she was.
  if (ownerId === userId) {
    yield* workInIt(engine, { userId, headers: opening.headers, organizationId: id })
  }
  return { kind: 'opened', organization: { id, name, role: 'owner' as const } } as const
})
