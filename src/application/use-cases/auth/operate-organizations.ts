/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the operator does to customer organisations from the command line, with
 * no session: open one for an account, give the older records to one, and read
 * where they all stand. Whoever runs the binary beside the database is trusted
 * with it, so nobody's role is judged; the rules on the data are the same.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { OrganizationRecordsRepository } from '@/application/ports/repositories/auth/organization-records-repository'
import { OrganizationRepository } from '@/application/ports/repositories/auth/organization-repository'
import { ConfigOrganizationEngine } from '@/application/ports/services/config-organization-engine'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  hasRoomForOneMore,
  type OpeningBound,
} from '@/domain/models/app/auth/organization-opening-service'
import { judgeOrganizationRecord } from '@/domain/models/app/auth/organization-record-service'
import { parseOrganizationsPerPerson } from '@/domain/models/process-env/organizations-per-person'
import { createOrganization } from './open-organization'
import type {
  OrganizationDatabaseError,
  StaffOrganizationQuery,
  StaffOrganizationRecord,
} from '@/application/ports/repositories/auth/organization-repository'
import type { App } from '@/domain/models/app'

/** How many organisations one read takes. */
const PAGE = 200

/**
 * Open one for the account of an address. The number of organisations a person
 * may belong to holds here as everywhere, and the record describing it is
 * filed with nothing in it, so a table requiring a value refuses it.
 */
export const openOrganizationAsOperator = Effect.fn('auth.open-organization-as-operator')(
  function* (app: App, { name, owner }: { readonly name: string; readonly owner: string }) {
    const address = owner.trim().toLowerCase()
    const ownerId = (yield* (yield* AuthRepository).findUserIdsByEmails([address])).get(address)
    if (ownerId === undefined) return { kind: 'no-account' } as const
    const limit = parseOrganizationsPerPerson(yield* ProcessEnv)
    const theirs = yield* (yield* OrganizationRepository).listMemberships(ownerId)
    if (!hasRoomForOneMore(theirs.length, limit)) return { kind: 'at-limit' } as const
    const verdict = judgeOrganizationRecord(app, { role: 'admin', groups: [] }, undefined)
    if (verdict.kind !== 'record' && verdict.kind !== 'none') return verdict
    const bound: OpeningBound | undefined =
      limit === undefined ? undefined : { limit, past: 'at-limit' }
    const engine = yield* (yield* ConfigOrganizationEngine).engineFor(app)
    return yield* createOrganization(engine, {
      app,
      name,
      ownerId,
      bound,
      verdict,
      author: { kind: 'operator' },
    })
  }
)

/** Give every record of no organisation to one that is open. */
export const assignOlderRecords = Effect.fn('auth.assign-older-records')(function* (
  app: App,
  organizationId: string
) {
  return yield* (yield* OrganizationRecordsRepository).assign(app, organizationId)
})

const everyOrganization = (
  query: Pick<StaffOrganizationQuery, 'status'>,
  offset = 0
): Effect.Effect<
  readonly StaffOrganizationRecord[],
  OrganizationDatabaseError,
  OrganizationRepository
> =>
  Effect.gen(function* () {
    const repository = yield* OrganizationRepository
    const { organizations, total } = yield* repository.listForStaff({
      ...query,
      limit: PAGE,
      offset,
    })
    const next = offset + PAGE
    if (organizations.length === 0 || next >= total) return organizations
    return [...organizations, ...(yield* everyOrganization(query, next))]
  })

/**
 * Every organisation of the app, the tables still holding records of none, and
 * where the organisations and the records describing them do not match.
 */
export const surveyOrganizations = Effect.fn('auth.survey-organizations')(function* (app: App) {
  const records = yield* OrganizationRecordsRepository
  return {
    organizations: yield* everyOrganization({}),
    unassigned: yield* records.countUnassigned(app),
    mismatches: yield* records.findMismatches(app),
  }
})

/** Where one stands, with its name while it has one: `undefined` when no customer has that id. */
export const organizationStanding = Effect.fn('auth.organization-standing')(function* (
  organizationId: string
) {
  return yield* (yield* OrganizationLifecycleRepository).find(organizationId)
})
