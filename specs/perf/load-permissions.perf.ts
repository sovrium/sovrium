/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { measureHeavyPage } from './_load-measure'
import { loadShape } from './_load-run'
import { MEMBER_EMAIL } from './shapes/load-workspace'

/**
 * Load shape `load-permissions`: the project table with field rules (eight
 * fields an admin alone reads) and a per-user row rule, read by an admin and
 * by a member, beside a page that reads no data. Report-only.
 */
loadShape('load-permissions', { permissions: true }, async ({ fixtures, record, api, measure }) => {
  const { page, createAuthenticatedAdmin, createAuthenticatedMember } = fixtures
  const reads = async (who: string) => {
    await measureHeavyPage(page, '/projects', `projects-list-${who}`, record)
    await measureHeavyPage(page, '/dashboard', `dashboard-${who}`, record)
    await measure(`api-list-100-${who}`, () => api.get('/api/tables/projects/records?limit=100'))
    await measure(`api-count-${who}`, () =>
      api.get('/api/tables/projects/aggregate?aggregate=budget:sum')
    )
  }
  // A page that reads no data, before anyone signs in: the cost of the session alone.
  await measureHeavyPage(page, '/about', 'about-anonymous', record)
  await measure('api-list-100-anonymous', () => api.get('/api/tables/projects/records?limit=100'))
  await createAuthenticatedAdmin()
  await measureHeavyPage(page, '/about', 'about-admin', record)
  await reads('admin')
  await createAuthenticatedMember({ email: MEMBER_EMAIL })
  await measureHeavyPage(page, '/about', 'about-member', record)
  await reads('member')
})
