/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  organizationInvitationToken,
  provesOrganizationInvitation,
} from '../organization-invitation-token'
import type { createAuthInstance } from './auth'
import type { OrganizationInvitationEngine } from '@/application/ports/contracts/organization-invitation-engine'

type AuthInstance = Readonly<ReturnType<typeof createAuthInstance>>

/**
 * The plugin's invitation calls, as the instance carries them at run time; see
 * `OrganizationPluginApi` in `organization-engine.ts`. The names and bodies are
 * the plugin's own (`plugins/organization/routes/crud-invites.ts`).
 */
interface InvitationPluginApi {
  readonly cancelInvitation: (input: {
    readonly headers: Headers
    readonly body: { readonly invitationId: string }
  }) => Promise<unknown>
  readonly acceptInvitation: (input: {
    readonly headers: Headers
    readonly body: { readonly invitationId: string }
  }) => Promise<unknown>
}

/**
 * Whether the library refused the request, rather than failed to answer it.
 * Its error is read by shape: this module is loaded by the composition root,
 * which must not load the library for an app without accounts.
 */
const refused = (error: unknown): boolean => {
  const status = error instanceof Error && 'statusCode' in error ? error.statusCode : undefined
  return typeof status === 'number' && status >= 400 && status < 500
}

/** The `name=value` a browser would send back for one `Set-Cookie` line. */
const sentBack = (setCookie: string): string => setCookie.split(';', 1)[0] ?? ''

/**
 * {@link OrganizationInvitationEngine} over the plugin's server-side calls.
 *
 * The acceptance is used as it is: the plugin claims the invitation in one
 * conditional write before anybody joins, and gives it back when joining fails.
 */
export const createOrganizationInvitationEngine = (
  auth: AuthInstance
): OrganizationInvitationEngine => {
  const { api }: { readonly api: InvitationPluginApi } = auth
  return {
    cancel: async ({ headers, invitationId }) => {
      await api.cancelInvitation({ headers, body: { invitationId } })
    },
    accept: async ({ headers, invitationId }) => {
      try {
        await api.acceptInvitation({ headers, body: { invitationId } })
        return true
      } catch (error) {
        if (refused(error)) return false
        throw error
      }
    },
    signIn: async ({ email, password }) => {
      const response = (await auth.api.signInEmail({
        body: { email, password, rememberMe: false },
        asResponse: true,
      })) as Response
      const cookies = response.headers.getSetCookie()
      if (!response.ok || cookies.length === 0) {
        throw new Error(`the account just opened could not be signed in: ${response.status}`)
      }
      return { cookies, headers: new Headers({ cookie: cookies.map(sentBack).join('; ') }) }
    },
    linkToken: organizationInvitationToken,
    provesMessage: provesOrganizationInvitation,
  }
}
