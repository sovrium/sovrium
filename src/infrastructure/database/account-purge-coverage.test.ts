/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test, expect } from 'bun:test'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { ACCOUNT_HOLD_CALL, BARE_USER_COLUMNS } from './account-purge-bare-columns'
import {
  ERASURE_COVERAGE,
  PURGED_AUTH_TABLES,
  PURGED_SYSTEM_TABLES,
} from './account-purge-coverage'
import { EXPORT_COVERAGE } from './account-purge-export-coverage'

/**
 * The mechanical guard behind {@link ERASURE_COVERAGE}.
 *
 * `purgeAccount`'s enumeration is a hand-maintained list against a schema that
 * grows. A warning in prose cannot fail a build; this can.
 *
 * The check walks the LIVE Drizzle schema (not a copy, not a regex over the
 * source) via `getTableConfig`, flags every table that references a user, and
 * asserts each one carries an explicit verdict. `exempt` is a passing verdict:
 * the point is not that everything is purged, it is that nothing is
 * unclassified.
 */

const SCHEMA_DIRS = [
  join(import.meta.dir, 'drizzle/schema'),
  join(import.meta.dir, '../auth/better-auth'),
] as const

/**
 * Column names that carry a user identity without a foreign key to prove it.
 *
 * The FK scan alone is not enough: `form_submissions.submitter_user_id`,
 * `links.created_by`, `ai_tool_calls.caller_id`, `user_access.user_id` and
 * `ai_activity_logs.actor_name` are all bare `TEXT`. Nothing cascades off them,
 * and only a name finds them.
 *
 * `.*_by` deliberately matches `created_by` / `updated_by` / `deleted_by` /
 * `moderated_by`. A false positive costs one manifest entry saying "not a
 * person".
 *
 * `actor_email` is the audit trail's copy of an actor's address: a bare column,
 * found only by name.
 *
 * `guest_email` is the address a person typed without signing in (a guest
 * comment, a saved draft): erasure matches it against the erased address.
 */
const USER_SHAPED_COLUMN =
  /^(.*user_id|user_email|actor_email|actor_name|guest_email|caller_id|inviter_id|.*_by|.*_by_id)$/

interface ScannedTable {
  readonly qualified: string
  readonly userColumns: readonly string[]
  /** The ones no foreign key ties to an account. */
  readonly bareColumns: readonly string[]
}

/** Every table in the Drizzle schema that references a user, however weakly. */
async function scanUserReferencingTables(): Promise<readonly ScannedTable[]> {
  const modulePaths = SCHEMA_DIRS.flatMap((dir) =>
    readdirSync(dir)
      .filter((file) => file.endsWith('.ts') && !file.includes('.test.'))
      .map((file) => join(dir, file))
  )

  const modules = await Promise.all(
    modulePaths.map(async (path) => {
      try {
        return (await import(path)) as Record<string, unknown>
      } catch {
        // A module that cannot be imported in isolation (a relations file, a
        // helper) contributes no tables. Import failure is not a coverage claim.
        return {}
      }
    })
  )

  const scanned = modules.flatMap((mod) =>
    Object.values(mod).flatMap((exported) => {
      const config = (() => {
        try {
          return getTableConfig(exported as Parameters<typeof getTableConfig>[0])
        } catch {
          return undefined
        }
      })()
      if (!config) return []

      const userForeignKeyColumns = config.foreignKeys.flatMap((fk) => {
        const ref = fk.reference()
        const target = getTableConfig(ref.foreignTable)
        return `${target.schema}.${target.name}` === 'auth.user'
          ? ref.columns.map((column) => column.name)
          : []
      })
      const bareColumns = config.columns
        .map((column) => column.name)
        .filter((name) => USER_SHAPED_COLUMN.test(name) && !userForeignKeyColumns.includes(name))

      const userColumns = [...userForeignKeyColumns, ...bareColumns]
      if (userColumns.length === 0) return []

      // Every engine table outside `auth` is in `system` (the audit trail,
      // `system.audit_log`, included); one declared without a schema reads as such.
      const namespace = config.schema ?? 'system'
      return [{ qualified: `${namespace}.${config.name}`, userColumns, bareColumns }]
    })
  )

  // The auth schema is re-exported from more than one barrel, so the same table
  // can be scanned twice. De-duplicate by qualified name.
  return [...new Map(scanned.map((entry) => [entry.qualified, entry])).values()]
}

/**
 * The erasure's source as one text: the ordering in `account-purge.ts` and the
 * statements it runs, which live in its `account-purge-steps.ts` and
 * `account-purge-verification.ts` siblings.
 */
const readPurgeSource = (): string =>
  [
    'account-purge.ts',
    'account-purge-steps.ts',
    'account-purge-verification.ts',
    'account-purge-inbound-emails.ts',
    'account-purge-derived-entries.ts',
    'account-purge-email-suppressions.ts',
    'account-purge-webhooks.ts',
  ]
    .map((file) => readFileSync(join(import.meta.dir, file), 'utf8'))
    .join('\n')

describe('GDPR Art. 17 erasure coverage census', () => {
  test('every user-referencing table carries an explicit verdict', async () => {
    const scanned = await scanUserReferencingTables()

    // Positive control. A scan that silently found nothing would make every
    // assertion below vacuously true — the exact failure this file exists to
    // prevent, reproduced inside the guard itself.
    expect(scanned.length).toBeGreaterThan(20)

    const unclassified = scanned
      .filter((entry) => ERASURE_COVERAGE[entry.qualified] === undefined)
      .map((entry) => `${entry.qualified} (${entry.userColumns.join(', ')})`)

    expect(unclassified).toEqual([])
  })

  test('every column naming a person with no foreign key says who confirms her account', async () => {
    const bare = (await scanUserReferencingTables()).flatMap(({ qualified, bareColumns }) =>
      bareColumns.map((column) => `${qualified}.${column}`)
    )
    // Positive control: the scan still tells a bare column from a foreign key.
    expect(bare).toContain('system.links.created_by')
    expect(bare).not.toContain('system.activity_logs.user_id')
    // Both ways: a new bare column is a decision, and one given a foreign key leaves the list.
    expect(bare.toSorted()).toEqual(Object.keys(BARE_USER_COLUMNS).toSorted())
  })

  test.each(
    Object.entries(BARE_USER_COLUMNS).flatMap(([column, { confirmedIn }]) =>
      (confirmedIn ?? []).map((file) => [column, file] as const)
    )
  )('%s is written while the account is held, in %s', (_column, file) => {
    const source = readFileSync(join(import.meta.dir, '..', file), 'utf8')
    expect(source).toMatch(ACCOUNT_HOLD_CALL)
  })

  test('every classified column still exists on its table', async () => {
    const scanned = await scanUserReferencingTables()
    const byTable = new Map(scanned.map((entry) => [entry.qualified, entry.userColumns]))

    // A verdict naming a column the schema no longer has is a stale claim: the
    // manifest would keep asserting "shed" about a column nothing can shed.
    const stale = Object.entries(ERASURE_COVERAGE).flatMap(([qualified, entry]) => {
      // `system.record_comments.moderated_by` is a deliberate column-scoped key
      // (one table, two opposite verdicts) — resolve it back to its table.
      const tableKey = byTable.has(qualified)
        ? qualified
        : qualified.split('.').slice(0, 2).join('.')
      const columns = byTable.get(tableKey)
      if (!columns) return []
      return entry.columns
        .filter((column) => !columns.includes(column))
        .map((column) => `${qualified}.${column}`)
    })

    expect(stale).toEqual([])
  })

  test('no verdict names a table the schema no longer has', async () => {
    const scanned = await scanUserReferencingTables()
    const known = new Set(scanned.map((entry) => entry.qualified))

    // `_admin_search_index`, `email_suppressions` (keyed by address),
    // `file_storage_bytea`, `ai_embeddings` and `verification` are listed deliberately despite carrying no user-shaped
    // column, so they are exempt from the rot check by name rather than by accident.
    const listedWithoutUserColumn = new Set([
      'system._admin_search_index',
      'system.email_suppressions',
      'system.inbound_emails',
      'auth.verification',
      'system.file_storage_bytea',
      'system.ai_embeddings',
      'system.ai_compute_status',
      'system.record_translations',
      'auth.oauth_client_resource',
      'system.user_access.created_by',
      'system.webhook_deliveries',
      'system.record_comments.moderated_by',
      // Reached through `signer_id`, a signer row, not a user column.
      'system.signature_subjects',
      // A note of an account keeps its id in `record_id`, as a note of a record does.
      'system.sample_records',
    ])

    const rotted = Object.keys(ERASURE_COVERAGE).filter(
      (qualified) => !known.has(qualified) && !listedWithoutUserColumn.has(qualified)
    )

    expect(rotted).toEqual([])
  })

  test('every `delete` verdict is actually reachable from the purge', () => {
    const purgeSource = readPurgeSource()
    const manifestTables = new Set([
      ...PURGED_SYSTEM_TABLES.map((entry) => entry.table),
      ...PURGED_AUTH_TABLES.map((entry) => entry.table),
    ])

    // The manifest drives the sweep, so every table in it must be consumed by
    // `purgeAccount` — either through the manifest import or by name for the
    // compound-predicate cases.
    const consumesManifest =
      purgeSource.includes('PURGED_SYSTEM_TABLES') && purgeSource.includes('PURGED_AUTH_TABLES')
    expect(consumesManifest).toBe(true)

    const bespoke = Object.entries(ERASURE_COVERAGE)
      .filter(([qualified, entry]) => {
        const table = qualified.split('.')[1] ?? ''
        return entry.verdict === 'delete' && !manifestTables.has(table as never)
      })
      .map(([qualified]) => qualified.split('.')[1] ?? '')

    const missing = bespoke.filter((table) => !purgeSource.includes(table))
    expect(missing).toEqual([])
  })

  test('every `shed` verdict with no FK is actually shed by a statement', () => {
    const purgeSource = readPurgeSource()

    // A `shed` verdict is honoured one of two ways: an FK declared
    // `onDelete: 'set null'`, which fires on commit when the user row goes, or
    // an explicit UPDATE in `purgeAccount`. Only the FK-backed ones are free. A
    // column the census itself describes as bare — no FK — has nothing to fire,
    // so it needs a statement, and without one the verdict is documentation
    // rather than behaviour.
    //
    // The sibling test above proves reachability for `delete` verdicts only;
    // this one proves it for `shed`.
    //
    // The discriminator is the census's own reason text. That is a heuristic and
    // it weakens (never inverts) if the wording drifts — the alternative,
    // resolving each column's FK out of both Drizzle schemas, is a parser this
    // test does not justify. Keep saying "no FK" or "bare column" in the reason
    // when that is the situation.
    const unbackedShedColumns = Object.entries(ERASURE_COVERAGE)
      .filter(([, entry]) => entry.verdict === 'shed')
      .filter(([, entry]) => /no FK|bare column/i.test(entry.reason))
      .flatMap(([qualified, entry]) =>
        (entry.columns ?? []).map((column) => ({ qualified, column }))
      )

    // Non-vacuity: at least one entry must match, or a wording drift would
    // silently turn this into an assertion about the empty set.
    expect(unbackedShedColumns.length).toBeGreaterThan(0)

    const missing = unbackedShedColumns
      .filter(({ column }) => !purgeSource.includes(column))
      .map(({ qualified, column }) => `${qualified}.${column}`)

    expect(missing).toEqual([])
  })

  test('every entry states a reason', () => {
    const reasonless = Object.entries(ERASURE_COVERAGE)
      .filter(([, entry]) => entry.reason.trim().length < 20)
      .map(([qualified]) => qualified)

    expect(reasonless).toEqual([])
  })
})

describe('export ⊇ erasure', () => {
  /** Everything erasure hard-deletes, keyed as `EXPORT_COVERAGE` keys it. */
  const deletedCategories = Object.entries(ERASURE_COVERAGE)
    .filter(([, entry]) => entry.verdict === 'delete')
    .map(([qualified]) => qualified)

  test('every category erasure deletes has a declared export status', () => {
    // Every category erasure deletes states what the export does with it, so
    // adding a table to one side only cannot pass silently.
    const undeclared = deletedCategories.filter(
      (qualified) => EXPORT_COVERAGE[qualified] === undefined
    )

    expect(undeclared).toEqual([])
  })

  test('no export status names a category erasure does not delete', () => {
    const orphaned = Object.keys(EXPORT_COVERAGE).filter(
      (qualified) => !deletedCategories.includes(qualified)
    )

    expect(orphaned).toEqual([])
  })

  test('every category erasure deletes is exported or withheld: none is left out unsaid', () => {
    // The engine owns these tables, so the export states each one: in a section, or
    // withheld for a credential or a pure derivation. A third status would be an
    // export that answers a person with less than erasure deletes as hers.
    const unsaid = deletedCategories.filter(
      (qualified) => !['exported', 'withheld'].includes(EXPORT_COVERAGE[qualified] ?? '')
    )

    expect(unsaid).toEqual([])
  })

  test('her memberships, invitations, clients, changes, comments, files and grants are exported', () => {
    // The sections the export carries from the engine's own tables: a literal list, so
    // turning one back to `withheld` is a decision this test makes visible.
    const sections = [
      'auth.invitation',
      'auth.member',
      'auth.oauth_client',
      'auth.oauth_consent',
      'auth.team_member',
      'system.activity_logs',
      'system.comment_read_state',
      'system.file_storage_metadata',
      'system.record_comments',
      'system.user_access',
    ]

    expect(sections.filter((qualified) => EXPORT_COVERAGE[qualified] !== 'exported')).toEqual([])
  })
})

/** One purge module's source. */
const read = (file: string) => readFileSync(join(import.meta.dir, file), 'utf8')

describe('what erasure removes beyond her own rows', () => {
  test('the operator search and the AI index lose the entries of every record erasure removes', () => {
    const derived = read('account-purge-derived-entries.ts')
    // Both stores are swept by the record they were drawn from, on both engines.
    expect(derived).toContain("systemTableRef('_admin_search_index')")
    expect(derived).toContain("type = 'record'")
    expect(derived).toContain("systemTableRef('ai_embeddings')")
    expect(derived).toContain("source_type = 'table'")
    // And the erasure runs it, inside its transaction, with the records it reached.
    expect(read('account-purge.ts')).toContain('eraseRecordsOf(')
    expect(read('account-purge-records.ts')).toContain('forgetDerivedEntriesOf(')
    expect(ERASURE_COVERAGE['system.ai_embeddings']?.verdict).toBe('delete')
    expect(ERASURE_COVERAGE['system._admin_search_index']?.verdict).toBe('delete')
    // A record's AI-field statuses and translation memory go with it, by app and table name.
    expect(derived).toContain("systemTableRef('ai_compute_status')")
    expect(derived).toContain("systemTableRef('record_translations')")
    expect(ERASURE_COVERAGE['system.ai_compute_status']?.verdict).toBe('delete')
    expect(ERASURE_COVERAGE['system.record_translations']?.verdict).toBe('delete')
  })

  test('every invitation addressed to her address is deleted with her account', () => {
    const addressKeyed = read('account-purge-email-suppressions.ts')
    expect(addressKeyed).toContain("authTableRef('invitation')")
    expect(addressKeyed).toContain('await deleteInvitationsTo(')
    // Those she sent go by her id, through the auth census.
    expect(PURGED_AUTH_TABLES.find((entry) => entry.table === 'invitation')?.column).toBe(
      'inviter_id'
    )
  })
})
