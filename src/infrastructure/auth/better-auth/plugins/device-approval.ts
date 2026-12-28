/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The limits and the organisation of a sign-in from a program, on the device
 * flow: shown to the person deciding, judged when she approves by either road,
 * and judged again before the key is minted.
 */

import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { Option, Schema } from 'effect'
import { deviceApprovalRequestSchema } from '@/domain/models/api/auth/device'
import { parseStoredApiKeyScope } from '@/domain/models/app/auth/api-key-scope-service'
import { DEVICE_ORGANIZATION_REFUSALS } from '@/domain/models/app/auth/device-approval-page-service'
import { endpointSucceeded, sessionUserId } from '@/infrastructure/auth/better-auth/hook-context'
import {
  badRequest,
  findDeviceRequest,
  invalidRequest,
  type JudgeApproval,
  type LoopbackDeviceCode,
} from './device-loopback'
import type {
  AuthHookPolicies,
  ProgramApprovalJudgement,
} from '@/application/ports/contracts/auth-hook-policies'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'

export type ProgramApprovalPolicies = Pick<
  AuthHookPolicies,
  'approvableOrganizations' | 'judgeProgramApproval'
>

/** The limits a request asked for; `undefined` when it asked for none. */
export const requestedLimitsOf = (
  record: Pick<LoopbackDeviceCode, 'scope'>
): ApiKeyScopeAnswer | undefined =>
  typeof record.scope === 'string' && record.scope !== ''
    ? parseStoredApiKeyScope(record.scope)
    : undefined

const notFound = (description: string): APIError =>
  new APIError('NOT_FOUND', { error: 'not_found', error_description: description })

/** Why an approval is refused, as both roads answer it; the request stays as it was. */
export const approvalRefusal = (
  reason: Extract<ProgramApprovalJudgement, { readonly ok: false }>['reason']
): APIError => {
  switch (reason) {
    case 'no-organizations':
    case 'unnamed-organization':
      return invalidRequest(DEVICE_ORGANIZATION_REFUSALS[reason])
    case 'unknown-organization':
      return notFound(DEVICE_ORGANIZATION_REFUSALS[reason])
    case 'unknown-name':
    case 'unreadable-record':
      return notFound('This request is limited to something you cannot open')
  }
}

/** Judge an approval of `record`, and say what it stores: the organisation it is for. */
export const judgeApprovalWith =
  (policies: ProgramApprovalPolicies | undefined): JudgeApproval =>
  async (record, userId, organization) => {
    const scope = requestedLimitsOf(record)
    const judged = await policies?.judgeProgramApproval({ userId, organization, scope })
    if (judged === undefined) throw approvalRefusal('unknown-name')
    if (!judged.ok) throw approvalRefusal(judged.reason)
    const { organization: chosen } = judged.scope
    return chosen === undefined ? {} : { organizationId: chosen }
  }

type HookCtx = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0]

const signedInUserId = async (ctx: HookCtx): Promise<string | undefined> =>
  sessionUserId(await getSessionFromCtx(ctx, { disableRefresh: true }))

const decodeApproval = Schema.decodeUnknownOption(deviceApprovalRequestSchema)

/** Whether `/device/approve` would approve `record` for this person: hers, live and pending. */
const approvableBy = (
  record: LoopbackDeviceCode | null,
  userId: string
): record is LoopbackDeviceCode =>
  record !== null &&
  record.userId === userId &&
  record.status === 'pending' &&
  new Date(record.expiresAt) >= new Date()

/**
 * Before `/device/approve` runs: judge the approval, and store the organisation
 * it is for while the request still waits. A request the plugin refuses itself
 * (nobody's, somebody else's, expired, decided) is left to it.
 */
const judgeBeforeApprove = (judge: JudgeApproval) => ({
  matcher: (ctx: { readonly path?: string }) => ctx.path === '/device/approve',
  handler: createAuthMiddleware(async (ctx) => {
    const userId = await signedInUserId(ctx)
    if (userId === undefined) return
    const { userCode } = (ctx.body ?? {}) as { readonly userCode?: unknown }
    if (typeof userCode !== 'string') return
    const approval = decodeApproval(ctx.body)
    if (Option.isNone(approval)) throw invalidRequest('organization must be the id of one')
    const record = await findDeviceRequest(ctx, userCode)
    if (!approvableBy(record, userId)) return
    const approved = await judge(record, userId, approval.value.organization)
    if (approved.organizationId === undefined) return
    await ctx.context.adapter.update({
      model: 'deviceCode',
      where: [
        { field: 'id', value: record.id },
        { field: 'status', value: 'pending' },
        { field: 'userId', value: userId },
      ],
      update: approved,
    })
  }),
})

/**
 * The lookup's answer for the person deciding: the limits written out in place
 * of their stored text, and the organisations she may choose from. Anyone else
 * is shown neither, as the plugin shows her no `client_id`.
 */
const showWhatIsApproved = (policies: ProgramApprovalPolicies | undefined) => ({
  matcher: (ctx: { readonly path?: string }) => ctx.path === '/device',
  handler: createAuthMiddleware(async (ctx) => {
    const { returned } = ctx.context
    if (!endpointSucceeded(returned)) return
    if (typeof returned !== 'object' || returned === null || !('client_id' in returned)) return
    const userId = await signedInUserId(ctx)
    if (userId === undefined) return
    const scope = requestedLimitsOf(returned as Pick<LoopbackDeviceCode, 'scope'>)
    const organizations = await policies?.approvableOrganizations(userId)
    return ctx.json({
      ...returned,
      ...(scope === undefined ? {} : { scope }),
      ...(organizations === undefined ? {} : { organizations }),
    })
  }),
})

/** The hooks the device plugin runs around its own lookup and approval. */
export const deviceApprovalHooks = (policies: ProgramApprovalPolicies | undefined) => ({
  before: [judgeBeforeApprove(judgeApprovalWith(policies))],
  after: [showWhatIsApproved(policies)],
})

/**
 * What the approved request is redeemed for: the scope its key is minted with,
 * and the organisation it works in as the program is told of it. Judged as she
 * stands now: one who left the organisation since, or can no longer read a
 * record it names, is refused with `access_denied`.
 */
export const redeemedGrantOf = async (
  policies: ProgramApprovalPolicies | undefined,
  record: LoopbackDeviceCode
) => {
  const userId = record.userId ?? ''
  const organizationId = record.organizationId ?? undefined
  const organizations = await policies?.approvableOrganizations(userId)
  const judged = await policies?.judgeProgramApproval({
    userId,
    organization: organizationId,
    scope: requestedLimitsOf(record),
  })
  // One approved before the app served organisations names none, and gets none.
  const placed = organizations === undefined || organizationId !== undefined
  if (judged?.ok !== true || !placed) return undefined
  return {
    scope: judged.scope,
    organization: organizations?.find(({ id }) => id === organizationId),
  }
}

/** The refusal of a redemption whose approval no longer holds. */
export const approvalLapsed = (): APIError =>
  badRequest('access_denied', 'This approval no longer holds: ask for a new code')
