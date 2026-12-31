/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The figures of the console for a caller held to one organisation (a key naming
 * it), where the figure staff read is of the whole app. Each is `undefined` for
 * anybody else, who is told of the whole, and then no statement is run.
 */

import { Effect } from 'effect'
import { OrganizationInvitationRepository } from '@/application/ports/repositories/auth/organization-invitation-repository'
import {
  OrganizationMemberRepository,
  type OrganizationMemberDatabaseError,
} from '@/application/ports/repositories/auth/organization-member-repository'
import { AdminBucketFilesRepository } from '@/application/ports/repositories/buckets/admin-bucket-files-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { isHeldToOrganization } from '@/domain/models/app/auth/organization-reach-service'

/** What a caller held to one organisation is counted from. */
export type OneOrganizationCounts =
  | OrganizationBoundary
  | OrganizationMemberRepository
  | OrganizationInvitationRepository
  | AdminBucketFilesRepository

/** `read` for the organisation the caller is held to, and `nothing` once she reaches none. */
const figureOfOne = <A, E, R>(
  nothing: A,
  read: (organizationId: string) => Effect.Effect<A, E, R>
): Effect.Effect<A | undefined, E, R | OrganizationBoundary> =>
  Effect.gen(function* () {
    const reach = yield* OrganizationBoundary
    if (!isHeldToOrganization(reach)) return undefined
    return reach.kind === 'one' ? yield* read(reach.organizationId) : nothing
  })

/** How many people it has. */
export const peopleOfOneOrganization = figureOfOne(0, (organizationId) =>
  Effect.flatMap(OrganizationMemberRepository, (people) => people.count(organizationId))
).pipe(Effect.withSpan('admin.overview.people-of-one-organization'))

/** How many of its people have their account banned. */
export const bannedOfOneOrganization = figureOfOne(0, (organizationId) =>
  Effect.flatMap(OrganizationMemberRepository, (people) => people.countBanned(organizationId))
).pipe(Effect.withSpan('admin.attention.banned-of-one-organization'))

/** The invitations into it still waiting at `now`: an invitation to the app is none of them. */
export const invitationsOfOneOrganization = (now: Readonly<Date>) =>
  figureOfOne({ count: 0, oldest: undefined }, (organizationId) =>
    Effect.flatMap(OrganizationInvitationRepository, (invitations) =>
      invitations.summariseWaiting(organizationId, now)
    )
  ).pipe(Effect.withSpan('admin.attention.invitations-of-one-organization'))

/** The bytes of its files. The storage quota counts every file, and is not read here. */
export const bytesOfOneOrganization = figureOfOne(0, () =>
  Effect.flatMap(AdminBucketFilesRepository, (files) =>
    Effect.map(files.summariseCatalog, ({ bytes }) => bytes)
  )
).pipe(Effect.withSpan('admin.overview.bytes-of-one-organization'))

/** Those of `rows` about its people, and every row for a caller held to none. */
export const aboutPeopleOfOneOrganization = <Row extends { readonly userId: string }>(
  rows: readonly Row[]
) =>
  figureOfOne<readonly string[], OrganizationMemberDatabaseError, OrganizationMemberRepository>(
    [],
    (organizationId) =>
      rows.length === 0
        ? Effect.succeed([])
        : Effect.flatMap(OrganizationMemberRepository, (people) =>
            people.among(
              organizationId,
              rows.map(({ userId }) => userId)
            )
          )
  ).pipe(
    Effect.map((hers) => {
      if (hers === undefined) return rows
      const named = new Set(hers)
      return rows.filter(({ userId }) => named.has(userId))
    }),
    Effect.withSpan('admin.about-people-of-one-organization')
  )
