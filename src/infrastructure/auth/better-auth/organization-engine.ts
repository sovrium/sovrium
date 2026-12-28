/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { logError } from '@/infrastructure/logging/logger'
import type { createAuthInstance } from './auth'
import type { OrganizationEngine } from '@/application/ports/contracts/organization-engine'

type AuthInstance = Readonly<ReturnType<typeof createAuthInstance>>

/**
 * The organisation plugin's calls, as the instance carries them at run time.
 *
 * `createAuthInstance` widens its plugin list, so the `api` type does not name
 * a plugin's endpoints; the names and bodies are the plugin's own
 * (`plugins/organization/routes/crud-org.ts`).
 */
interface OrganizationPluginApi {
  readonly createOrganization: (input: {
    readonly body: { readonly name: string; readonly slug: string; readonly userId: string }
  }) => Promise<{ readonly id: string } | null>
  readonly updateOrganization: (input: {
    readonly headers: Headers
    readonly body: { readonly organizationId: string; readonly data: { readonly name: string } }
  }) => Promise<unknown>
  readonly setActiveOrganization: (input: {
    readonly headers: Headers
    readonly body: { readonly organizationId: string }
  }) => Promise<unknown>
}

/** Remove what a failed opening left behind; the opening's own failure is the one reported. */
const removeBySlug = async (auth: AuthInstance, slug: string): Promise<void> => {
  try {
    const { adapter } = await auth.$context
    await adapter.delete({ model: 'organization', where: [{ field: 'slug', value: slug }] })
  } catch (error) {
    logError('[organizations] an organisation opened by halves could not be removed', error)
  }
}

/**
 * {@link OrganizationEngine} over the plugin's server-side calls.
 *
 * Opening is made without a session, which the plugin reads as an act of the
 * server: `allowUserToCreateOrganization` stays off, and who may open one is
 * the use-case's decision. The slug the plugin requires is random: a readable
 * one would have to be unique, and tell a stranger whether a name is taken.
 *
 * The plugin writes the organisation and its first member one after the other,
 * outside any transaction, and takes none from its caller. So an opening whose
 * second write failed is removed here, by its slug; and nothing written beside
 * them can share a transaction, so one that fails later is undone by a removal
 * (`open-organization.ts`).
 */
export const createOrganizationEngine = (auth: AuthInstance): OrganizationEngine => {
  const { api }: { readonly api: OrganizationPluginApi } = auth
  return {
    open: async ({ name, ownerId }) => {
      const slug = `org-${crypto.randomUUID()}`
      try {
        const created = await api.createOrganization({ body: { name, slug, userId: ownerId } })
        if (created === null) throw new Error('the organisation plugin created nothing')
        return { id: created.id }
      } catch (error) {
        await removeBySlug(auth, slug)
        throw error
      }
    },
    rename: async ({ headers, organizationId, name }) => {
      await api.updateOrganization({ headers, body: { organizationId, data: { name } } })
    },
    choose: async ({ headers, organizationId }) => {
      await api.setActiveOrganization({ headers, body: { organizationId } })
    },
  }
}
