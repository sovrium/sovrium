/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an account erasure leaves in place where the records belong to customer
 * organisations: a person who goes takes her name off them, not the records.
 */

import {
  belongsToOrganizations,
  servesOrganizations,
  type OrganizationsAppLike,
} from '@/domain/models/app/auth/organizations-service'
import type { PurgeTableAuthorship } from './account-purge-authorship'

/**
 * `tables` as the erasure of one person reads them in `app`. The records of a
 * table held by organisations are theirs, not hers: her authorship is shed as
 * an edit's stamp is, and the record stays. One a person field that cannot hold
 * empty names her in still goes. The same list for an app without organisations.
 */
export const leavingOrganizationRecords = (
  app: OrganizationsAppLike,
  tables: readonly PurgeTableAuthorship[]
): readonly PurgeTableAuthorship[] =>
  servesOrganizations(app)
    ? tables.map((table) =>
        belongsToOrganizations(app, table.name)
          ? {
              ...table,
              createdByColumns: [],
              shedColumns: [...new Set([...table.createdByColumns, ...table.shedColumns])],
              staysWithOrganization: true,
              // Every record stays, so none waits for its years.
              kept: undefined,
            }
          : table
      )
    : tables
