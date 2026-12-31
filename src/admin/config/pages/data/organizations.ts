/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// The customers of an app serving several: the list, and the page of one. Both
// exist only in an app declaring `auth.organizations`, and so do their menu
// line and their palette line. Not to be confused with `organisation.ts`, the
// "Access" page, which draws who reaches what in every app.

import dashboardDataOrganization from './dashboard-data-organization.page.json'
import dashboardDataOrganizations from './dashboard-data-organizations.page.json'
import type { Page as PageConfig } from '@/domain/models/app'

export default [
  dashboardDataOrganizations as PageConfig,
  dashboardDataOrganization as PageConfig,
] satisfies readonly PageConfig[]
