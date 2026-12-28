/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The export of one person's data, as the two doors that answer it build it:
 * the person's own export (`GET /api/account/export`) and an administrator's
 * export of that person (`GET /api/admin/users/:userId/export`).
 *
 * Both run the same `exportAccount` program over the same tables, so the body
 * is the same contract: a write-only value is exported to no one, and the rows
 * that are hers are the ones naming her as their author, or that cannot exist without her.
 * The one difference is the reader: the person's own export leaves out the fields her read
 * rules withhold from her, and the records of an organisation she no longer belongs to; an
 * administrator's keeps both — which is why each door says who reads and what it withholds.
 */

import { Effect } from 'effect'
import { exportAccount } from '@/application/use-cases/auth/account'
import { loadApprovalAnswerExport } from '@/application/use-cases/auth/account-export-approvals'
import { loadEngineSectionsExport } from '@/application/use-cases/auth/account-export-engine-sections'
import { loadRecordShareExport } from '@/application/use-cases/auth/account-export-record-shares'
import { loadSignatureExport } from '@/application/use-cases/auth/account-export-signatures'
import { loadSocialExport } from '@/application/use-cases/auth/account-export-social'
import { openOrganizationsOf } from '@/application/use-cases/auth/customer-organizations'
import { readConfirmedEmail } from '@/application/use-cases/auth/find-user-email'
import { loadConnectedAppsExport } from '@/application/use-cases/auth/oauth-connections'
import { exportInboundEmailFrom } from '@/application/use-cases/automations/inbound-email-ledger'
import { heldElsewhereOf } from '@/application/use-cases/tables/outside-personal-data-programs'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import {
  belongsToOrganizations,
  servesOrganizations,
} from '@/domain/models/app/auth/organizations-service'
import { hasReadPermission } from '@/domain/models/app/auth/permission-evaluator-service'
import { reviewedFieldsOf } from '@/domain/models/app/tables/ai-review-service'
import { sheetFieldNamesOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { fileNamingColumnsOf } from '@/domain/models/app/tables/file-naming-columns-service'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import { translatableFieldNamesOf } from '@/domain/models/app/tables/translatable-query-service'
import { writeOnlyFieldNames } from '@/domain/models/app/tables/write-only-field-service'
import {
  deletingColumnsOf,
  resolvePurgeTableAuthorship,
} from '@/infrastructure/database/account-purge-authorship'
import type { App } from '@/domain/models/app'

/**
 * The reviewed AI fields of a table whose waiting proposals an export carries:
 * those whose field and every source the export keeps (none withheld from its
 * reader, none write-only), the rule a proposal is shown by.
 */
const proposalFieldsOf = (
  app: App,
  tableName: string,
  left: ReadonlySet<string>
): readonly string[] =>
  reviewedFieldsOf(app, tableName)
    .filter((field) => [field.name, ...field.sourceFields].every((name) => !left.has(name)))
    .map((field) => field.name)

/**
 * The engine's own tables the export reads her rows from, each with the
 * columns that make a row hers, resolved from the DECLARED FIELD TYPES by the
 * definition the erasure starts from: every `created-by` field, and every
 * `user` field she cannot be removed from. Each row is listed once. An outside
 * table is named by `heldElsewhereOf`, never scanned here.
 */
const authoredTablesOf = (
  app: App,
  withheldOf: (tableName: string) => readonly string[],
  organizations: readonly string[] | undefined
) =>
  (app.tables ?? [])
    .filter((t) => !isOutsideTable(t))
    .map((t) => {
      const resolved = resolvePurgeTableAuthorship(app.tables, t.name)
      return {
        tableName: resolved.name,
        columns: deletingColumnsOf(resolved),
        ...(organizations !== undefined && belongsToOrganizations(app, t.name)
          ? { organizations }
          : {}),
        writeOnly: writeOnlyFieldNames(app, t.name),
        withheld: withheldOf(t.name),
        proposals: {
          appId: app.name,
          tableName: t.name,
          fields: proposalFieldsOf(
            app,
            t.name,
            new Set([...withheldOf(t.name), ...writeOnlyFieldNames(app, t.name)])
          ),
        },
        sheets: sheetFieldNamesOf(t.fields),
        ...(t.primaryKey?.type === 'composite' ? { keys: t.primaryKey.fields ?? [] } : {}),
        ...(app.languages === undefined
          ? {}
          : {
              translatable: {
                fields: [...translatableFieldNamesOf(app, t.name)],
                languages: app.languages,
              },
            }),
      }
    })

/** The tables whose records belong to customers, with the columns naming files. */
const tablesOfCustomers = (app: App) =>
  (app.tables ?? [])
    .filter(({ name }) => belongsToOrganizations(app, name))
    .map(({ name, fields }) => ({ name, files: fileNamingColumnsOf(fields) }))

/** Whom an export is written for, and what it leaves out of each table. */
export interface PersonExportReader {
  /**
   * `person`: her own export, which holds the records she wrote in the open
   * organisations she belongs to now, and no file a record names elsewhere:
   * both are that organisation's. `staff`: an administrator's, which holds them all.
   */
  readonly reader: 'person' | 'staff'
  readonly withheldOf: (tableName: string) => readonly string[]
}

/**
 * Export everything the instance holds about `userId`, leaving out of each
 * table the fields `withheldOf` names for it.
 */
export const exportPersonData = (
  app: App,
  userId: string,
  { reader, withheldOf }: PersonExportReader
) =>
  Effect.gen(function* () {
    // The read positions, last-seen time and notifications first: the export carries them.
    const social = yield* loadSocialExport(userId)
    // Every signature the person gave from her account, with what the evidence keeps of her.
    const { signatures } = yield* loadSignatureExport(userId)
    // Every answer the person gave to an approval request, her quorum votes included.
    const { approvalAnswers } = yield* loadApprovalAnswerExport(userId)
    // The record shares she made (with whom) and those naming her (never who made them).
    const { recordShares } = yield* loadRecordShareExport(userId)
    // The AI clients she connected, named as her connected apps page names them.
    const { connectedApps } = yield* loadConnectedAppsExport(userId)
    // Her organisation, groups, invitations, clients, changes, comments, files and grants.
    const organizations =
      reader === 'person' && servesOrganizations(app)
        ? yield* openOrganizationsOf(userId)
        : undefined
    const engineSections = yield* loadEngineSectionsExport(
      userId,
      app.tables,
      organizations && { organizations, tables: tablesOfCustomers(app) }
    )
    // Every outside table holding her rows, found by an address her account has verified (read
    // now from the account), and every other she may read. A write-only field goes to no one.
    const confirmed = yield* readConfirmedEmail(userId)
    const address = { email: confirmed ?? '', verified: confirmed !== undefined }
    // The received email that verified address sent (never an unverified one's: anyone can register one).
    const inboundEmails = confirmed === undefined ? [] : yield* exportInboundEmailFrom(confirmed)
    const role = yield* getUserRole(userId, app)
    const readable = (tableName: string) =>
      hasReadPermission(
        app.tables?.find((table) => table.name === tableName),
        role,
        app.tables
      )
    const withheldElsewhere = (tableName: string) => [
      ...withheldOf(tableName),
      ...writeOnlyFieldNames(app, tableName),
    ]
    const heldElsewhere = yield* heldElsewhereOf(app, address, withheldElsewhere, readable)
    return yield* exportAccount(userId, authoredTablesOf(app, withheldOf, organizations), {
      ...social,
      signatures,
      approvalAnswers,
      heldElsewhere,
      recordShares,
      inboundEmails,
      connectedApps,
      ...engineSections,
    })
  })
