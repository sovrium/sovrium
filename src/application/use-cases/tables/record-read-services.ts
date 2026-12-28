/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/** What judging a row for one reader asks: her roles, her grants, and whose records she reaches. */
export type RowJudgingServices = AuthRepository | DataSourceRepository | OrganizationBoundary

/** What reading records as one reader asks: the rows, and what judges each of them for her. */
export type RecordReadServices = TableRepository | RowJudgingServices
