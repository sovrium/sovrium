/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whom an approval request asks: those who may answer it. One list, for the
 * accounts a request requiring several approvals counts (never anybody it would
 * wait for in vain) and for those its email reaches (`approval-email.ts`), then
 * and in each reminder.
 *
 * In an app serving customer organisations, the request of a run inside one is
 * answered by the people of that one, holding a role it names or listed by
 * address, and by the staff it names. The holders of the same role in another
 * organisation are told it does not exist, so they are left out before the
 * {@link MAX_APPROVAL_RECIPIENTS} places are counted. The request of a run of
 * none is answered by staff alone. An app serving none asks every account the
 * request names.
 *
 * Cost: one read for the holders of the roles named; in an app serving
 * organisations, two more when the request lists addresses (their roles, and
 * who is of the organisation), never one per account.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { getUserRoles } from '@/application/use-cases/tables/user-role'
import {
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { assignableRoleNames } from '@/domain/models/app/auth/roles/role'
import {
  isApprovalAdmin,
  toApproverAccounts,
  toApproverList,
  type PinnedApprovers,
} from '@/domain/models/app/automations/actions/approval/approver-validation'
import { logWarning } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'

/** The most accounts one request asks; the rest still answer it in the app. */
const MAX_APPROVAL_RECIPIENTS = 50

/** One account a request asks. */
export interface Approver {
  readonly id: string
  readonly email: string
}

type Approvers = 'all-admins' | PinnedApprovers | undefined

/** The roles a request names; every admin's for `all-admins`. */
const rolesOf = (app: App, approvers: Approvers) => {
  const list = toApproverList(approvers)
  return list === 'all-admins'
    ? [...assignableRoleNames(app)].filter((role) => isApprovalAdmin(role, app))
    : list.filter((entry) => !entry.includes('@')).map((entry) => entry.trim())
}

/** The accounts a request pinned its addresses to. */
const listedOf = (approvers: Approvers): readonly Approver[] =>
  Object.entries(toApproverAccounts(approvers) ?? {}).map(([email, id]) => ({ id, email }))

/** `accounts`, each once, in the order given. */
const eachOnce = (accounts: readonly Approver[]): readonly Approver[] =>
  accounts.filter(
    (account, index, all) => all.findIndex((other) => other.id === account.id) === index
  )

/**
 * Which of the accounts of `roles`, each with her role, may answer a request of
 * `organizationId` (`null` or absent for a run of none): staff, and the people
 * of that organisation. Every one, without a read, in an app serving none.
 */
export const answeringAmong = Effect.fn('automations.answering-among')(function* (
  app: App,
  organizationId: string | null | undefined,
  roles: ReadonlyMap<string, string>
) {
  const everyone = [...roles.keys()]
  if (!servesOrganizations(app)) return new Set(everyone)
  const staff = everyone.filter((userId) => isApprovalAdmin(roles.get(userId) ?? '', app))
  if (organizationId === null || organizationId === undefined) return new Set(staff)
  const others = everyone.filter((userId) => !staff.includes(userId))
  const inside = yield* (yield* AuthRepository)
    .colleaguesAmong(others)
    .pipe(withinReach(reachOfOrganization(app, { id: organizationId })))
  return new Set([...staff, ...inside])
})

/** Those a request raised in `reach` lists who may answer it, and whose holders of which roles may. */
const askedIn = Effect.fnUntraced(function* (
  app: App,
  approvers: Approvers,
  reach: OrganizationReach
) {
  const listed = listedOf(approvers)
  const roles = rolesOf(app, approvers)
  if (reach.kind === 'neutral') return { listed, holding: { roles } }
  const organizationId = reach.kind === 'one' ? reach.organizationId : undefined
  const named = yield* getUserRoles(
    listed.map(({ id }) => id),
    app
  )
  const answering = yield* answeringAmong(app, organizationId, named)
  const ofStaff = (role: string) => isApprovalAdmin(role, app)
  return {
    listed: listed.filter(({ id }) => answering.has(id)),
    holding: {
      roles: roles.filter((role) => ofStaff(role)),
      ...(organizationId === undefined
        ? {}
        : { inside: { organizationId, roles: roles.filter((role) => !ofStaff(role)) } }),
    },
  }
})

/**
 * The accounts a request raised here asks, each once, at most
 * {@link MAX_APPROVAL_RECIPIENTS}, in their fixed order: those it lists, then
 * the holders of the roles it names. A reminder asks only who would be emailed
 * now: a listed account since banned or erased is not.
 */
export const electorateOf = Effect.fn('automations.electorate')(function* (
  app: App,
  approvers: Approvers,
  { reminder }: { readonly reminder?: true | undefined } = {}
) {
  const { listed, holding } = yield* askedIn(app, approvers, yield* OrganizationBoundary)
  const auth = yield* AuthRepository
  const pinned =
    reminder === true ? yield* Effect.filter(listed, ({ id }) => auth.isActiveUser(id)) : listed
  const holders = yield* auth.findActiveAccountsWithRoles({
    ...holding,
    limit: MAX_APPROVAL_RECIPIENTS + 1,
  })
  const asked = eachOnce([...pinned, ...holders])
  if (asked.length > MAX_APPROVAL_RECIPIENTS) {
    logWarning(
      `[automations] an approval request names more than ${String(MAX_APPROVAL_RECIPIENTS)} accounts: only the first ${String(MAX_APPROVAL_RECIPIENTS)} are emailed`
    )
  }
  return asked.slice(0, MAX_APPROVAL_RECIPIENTS)
})
