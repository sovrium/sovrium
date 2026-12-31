/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The organisation a connected client works in, in an app serving several
 * (`auth.organizations`).
 *
 * The consent screen posts it beside Allow (`organization` on
 * `POST /oauth2/consent`). It is judged before the provider runs: one she does
 * not belong to answers 404 like one that does not exist, none named while she
 * belongs to several answers 400, and either way no consent is written and no
 * code is sent. The provider then stores it as the consent's reference
 * (`postLogin.consentReferenceId`), which every code, token and refresh of the
 * connection repeats, so it never follows her to another organisation.
 */

import { defineRequestState } from '@better-auth/core/context'
import { createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { Option, Schema } from 'effect'
import { approvedOrganizationIdSchema } from '@/domain/models/api/auth/device'
import { CONNECTION_ORGANIZATION_CLAIM } from '@/domain/models/app/auth/oauth-connection-organization-service'
import { sessionUserId } from '@/infrastructure/auth/better-auth/hook-context'
import { approvalRefusal, type ProgramApprovalPolicies } from './device-approval'
import { invalidRequest } from './device-loopback'
import { skipsConsent } from './oauth-grant-standing'
import type { Auth } from '@/domain/models/app/auth'
import type { BetterAuthPlugin } from 'better-auth'

/** The organisation the consent being answered is for. */
const consentedOrganization = defineRequestState<{ readonly id?: string }>(() => ({}))

/**
 * Whether the client being authorised skips consent, read only when somebody
 * asks. The provider runs every authorisation, one resumed after a sign-in
 * included, through its authorise endpoint, so the hook below always sets it.
 */
const authorizedClient = defineRequestState<{ readonly skips?: () => Promise<boolean> }>(() => ({}))

/**
 * A reference no consent carries: the provider finds none, and so opens the
 * consent screen. Never stored: the consent she then gives names her choice.
 */
const ASK_HER = 'unchosen'

/** The client an authorisation names: the query, or the form body of a `POST`. */
const clientAuthorized = (ctx: {
  readonly method?: string
  readonly query?: unknown
  readonly body?: unknown
}): string | undefined => {
  const source = ctx.method === 'POST' ? ctx.body : ctx.query
  const value = (source as { readonly client_id?: unknown } | undefined)?.client_id
  return typeof value === 'string' ? value : undefined
}

const decodeOrganization = Schema.decodeUnknownOption(
  Schema.UndefinedOr(approvedOrganizationIdSchema)
)

/** The plugin judging the organisation of a consent, before the provider writes it. */
export const buildOauthOrganizationPlugin = (
  policies: ProgramApprovalPolicies | undefined
): BetterAuthPlugin => ({
  id: 'sovrium-oauth-organization',
  hooks: {
    before: [
      {
        matcher: (ctx) => ctx.path === '/oauth2/authorize',
        handler: createAuthMiddleware(async (ctx) => {
          const clientId = clientAuthorized(ctx)
          if (clientId === undefined) return
          await authorizedClient.set({ skips: () => skipsConsent(ctx, clientId) })
        }),
      },
      {
        matcher: (ctx) => ctx.path === '/oauth2/consent',
        handler: createAuthMiddleware(async (ctx) => {
          const body = (ctx.body ?? {}) as {
            readonly accept?: unknown
            readonly organization?: unknown
          }
          if (body.accept !== true) return
          const userId = sessionUserId(await getSessionFromCtx(ctx, { disableRefresh: true }))
          if (userId === undefined) return
          const named = decodeOrganization(body.organization)
          if (Option.isNone(named)) throw invalidRequest('organization must be the id of one')
          const judged = await policies?.judgeProgramApproval({
            userId,
            organization: named.value,
            scope: undefined,
          })
          if (judged === undefined) throw approvalRefusal('unknown-organization')
          if (!judged.ok) throw approvalRefusal(judged.reason)
          await consentedOrganization.set({ id: judged.scope.organization })
        }),
      },
    ],
  },
})

/** What `consentReferenceId` is asked with, as far as it is read here. */
interface ReferenceQuestion {
  readonly user: { readonly id: string }
  readonly session: Readonly<Record<string, unknown>>
}

/**
 * The provider's settings tying a connection to one organisation; nothing for
 * an app serving none. The reference is the organisation just consented to.
 * Without one (an authorisation asked again), it is her only one: a consent
 * already given for it is found again. A person of several is asked each time,
 * on the consent screen: the one she works in says nothing of which one she
 * connects the client to. A client that skips consent has no screen to ask on,
 * and takes the one she works in.
 */
export const connectionOrganizationOptions = (
  authConfig: Auth,
  policies: ProgramApprovalPolicies | undefined,
  consentPage: string
) =>
  authConfig.organizations === undefined
    ? {}
    : {
        postLogin: {
          page: consentPage,
          // The consent screen asks: no page of its own comes before it.
          shouldRedirect: () => false,
          consentReferenceId: async ({
            user,
            session,
          }: ReferenceQuestion): Promise<string | undefined> => {
            const consented = (await consentedOrganization.get()).id
            if (consented !== undefined) return consented
            const hers = (await policies?.approvableOrganizations(user.id)) ?? []
            if (hers.length <= 1) return hers[0]?.id
            const skips = (await (await authorizedClient.get()).skips?.()) ?? false
            return skips
              ? hers.find(({ id }) => id === session['activeOrganizationId'])?.id
              : ASK_HER
          },
        },
        customAccessTokenClaims: ({ referenceId }: { readonly referenceId?: string }) =>
          referenceId === undefined ? {} : { [CONNECTION_ORGANIZATION_CLAIM]: referenceId },
      }
