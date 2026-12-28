/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readOrganizationPages } from '@/application/use-cases/auth/organization-pages'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import type { ReadOrganizationPages } from '@/application/ports/services/organization-pages-reader'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * The organisations of the page's reader, read on this request's services when
 * a page sends her to choose or open one, or is one of those two pages. A read
 * that fails fails the page: an empty list would tell her she belongs to none.
 */
const organizationPagesReader =
  (c: Context, app: App): ReadOrganizationPages =>
  async (ask) => {
    const answer = await runOnRequest(c, readOrganizationPages(app, ask))
    return answer._tag === 'Success' ? answer.success : Promise.reject(answer.failure)
  }

/**
 * What a page render carries of this request on an app serving organisations:
 * the reader above, and the address asked for, language prefix and query
 * included, which is where she comes back. Nothing on any other app.
 */
export const organizationPagesReaders = (
  c: Context,
  app: App
): { readonly readOrganizationPages?: ReadOrganizationPages; readonly askedAddress?: string } => {
  if (!servesOrganizations(app)) return {}
  const { pathname, search } = new URL(c.req.url)
  return {
    readOrganizationPages: organizationPagesReader(c, app),
    askedAddress: `${pathname}${search}`,
  }
}
