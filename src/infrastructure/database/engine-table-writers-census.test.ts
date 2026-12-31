/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every statement that stores something in an engine table keeping either
 *
 * - the name of a file ({@link FILE_COLUMNS}): may whoever writes it name this
 *   file here?
 * - a person no foreign key ties to her account (`BARE_USER_COLUMNS`): is her
 *   account held while it is written?
 *
 * listed from the code (`engine-table-writers-scan.ts`), one line per statement.
 * A new statement on such a table fails here until it is added with its reason,
 * in a file already listed too.
 *
 * The app's own tables have their census in
 * `application/use-cases/tables/file-naming-census.test.ts`. They are written in
 * SQL: a Drizzle write whose table is not one of the engine's fails here.
 *
 * Not seen: a statement whose table is only known as it runs, which copies rows
 * as they stand (a move to PostgreSQL, a restored seed), and what the sign-in
 * library writes itself.
 */

import { describe, expect, test } from 'bun:test'
import { BARE_USER_COLUMNS } from './account-purge-bare-columns'
import { insertersOf, writersOf, writes, writesIn } from './engine-table-writers-scan'

const HELD = 'insert: the account it names is held first'
const ERASURE = 'update: an erasure, which only removes'

/** The columns of an engine table that keep the name of a stored file. */
const FILE_COLUMNS: readonly string[] = [
  'system.ai_chat_attachments.storage_key',
  'system.automation_run_writes.previous',
  'system.form_submissions.data',
  'system.record_comment_attachments.storage_key',
]

/** table → file → `verb: why`, one line for each statement of the file, in source order. */
const WRITERS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  // ── Tables keeping a person ───────────────────────────────────────────────
  // Its rows are the library's own; who impersonates is confirmed right after.
  'auth.session': {
    'infrastructure/database/account-purge.ts': [ERASURE],
    'infrastructure/database/organizations/organization-access-end.ts': [
      'update: leaves the organisation that closes, and names nobody',
    ],
    'infrastructure/database/repositories/auth/organization-lifecycle-repository-live.ts': [
      'update: the organisation her own sessions work in, and names nobody',
    ],
    'infrastructure/database/repositories/auth/organization-member-repository-live.ts': [
      'update: leaves the organisation she is no longer in, and names nobody',
    ],
  },
  'system.ai_activity_logs': {
    'infrastructure/database/account-address-change.ts': [
      'update: the address the account now has, her row held by the change',
    ],
    'infrastructure/database/repositories/ai/ai-activity-log-repository-live.ts': [HELD],
  },
  'system.ai_tool_calls': {
    'infrastructure/database/record-activity-values-sql.ts': ['update: empties the values kept'],
    'infrastructure/database/repositories/mcp/mcp-audit-repository-live.ts': [HELD],
    'infrastructure/database/schema-migration/table-activity-entries.ts': [
      'update: empties the values kept',
    ],
  },
  'system.comment_read_state': {
    'infrastructure/database/table-queries/query-helpers/comment-read-state-queries.ts': [HELD],
  },
  'system.design_system_shares': {
    'infrastructure/database/account-purge-steps.ts': [ERASURE],
    'infrastructure/database/repositories/design-system/design-system-share-repository-live.ts': [
      HELD,
      'update: revokes it',
    ],
  },
  'system.links': {
    'infrastructure/database/account-purge-steps.ts': [ERASURE],
    'infrastructure/database/repositories/links/link-repository-live.ts': [
      HELD,
      'update: what a change may set, never who made it',
      'update: removes it',
      'update: switches it off or on',
      HELD,
      'update: hides it behind a link of the config',
      'update: shows it again',
    ],
  },
  'system.user_access': {
    'infrastructure/auth/better-auth/invitation-scope-queries.ts': [HELD],
    'infrastructure/database/account-purge-steps.ts': [ERASURE],
    'infrastructure/database/organizations/organization-unassigned-grants.ts': [
      'insert: a grant made again in another organisation, both people it names held first',
      'update: adds records to a grant she has there',
      'update: the organisation a grant is filed under, and its records there',
    ],
    'infrastructure/database/repositories/auth/user-access-repository-live.ts': [
      HELD,
      'update: adds records to a grant',
      'update: takes records out of a grant',
      'update: its records or its role',
      'update: joins two grants of one person',
    ],
  },
  'system.webhook_outbox_subjects': {
    'infrastructure/webhooks/webhook-outbox-queries.ts': [HELD],
  },

  // ── Tables keeping the name of a file ─────────────────────────────────────
  'system.ai_chat_attachments': {
    'infrastructure/database/repositories/ai/chat-attachment-repository-live.ts': [
      'insert: the file its sender has just uploaded',
      'update: the conversation it was sent in',
    ],
  },
  'system.automation_run_writes': {
    'infrastructure/database/automation-run-write-restamp.ts': [
      'update: the stamps an undo left, in the values already kept',
    ],
    'infrastructure/database/repositories/automations/automation-run-write-journal-repository-live.ts':
      [
        'insert: the values a judged write replaced and left',
        'update: the same, once the write is known',
      ],
  },
  'system.record_comment_attachments': {
    'infrastructure/database/table-queries/mutation-helpers/comment-insert.ts': [
      'insert: the files stored with the comment itself',
    ],
  },
  // Also a person: `submitter_user_id`.
  'system.form_submissions': {
    'infrastructure/database/form-submission-reserve-queries.ts': [
      'insert: judged answers; the repository that runs it holds the account first',
    ],
    'infrastructure/database/repositories/forms/form-submission-access-repository-live.ts': [
      'update: the link to edit it',
      'update: judged answers, of an edit',
      'update: the record it made',
    ],
    'infrastructure/database/repositories/forms/form-submission-autosave-repository-live.ts': [
      'insert: judged answers of a draft, the account held first',
    ],
    'infrastructure/database/repositories/forms/form-submission-repository-live.ts': [
      'insert: judged answers, the account held first',
      'insert: judged answers of a repeating row, the account held first',
      'update: its status',
    ],
    'infrastructure/database/repositories/forms/form-submission-result-token-repository-live.ts': [
      'update: the link to its result',
    ],
    'infrastructure/database/samples/sample-removal.ts': [
      'update: leaves a sample record that goes, and names nobody',
    ],
  },
}

const verbsOf = (
  listed: Readonly<Record<string, readonly string[]>> = {}
): Readonly<Record<string, readonly string[]>> =>
  Object.fromEntries(
    Object.entries(listed).map(([file, lines]) => [
      file,
      lines.map((line) => line.slice(0, line.indexOf(':'))),
    ])
  )

const tableOf = (column: string): string => column.slice(0, column.lastIndexOf('.'))

const watched = [
  ...new Set([
    ...FILE_COLUMNS.map(tableOf),
    ...Object.entries(BARE_USER_COLUMNS)
      .filter(([, { confirmedIn }]) => confirmedIn !== undefined)
      .map(([column]) => tableOf(column)),
  ]),
].toSorted()

describe('the census of what writes a table keeping a file name or a person', () => {
  test('every table that keeps one is listed, and no other', () => {
    expect(Object.keys(WRITERS).toSorted()).toEqual(watched)
  })

  test.each(watched)('every statement storing something in %s is reviewed', (table) => {
    expect(writersOf(table)).toEqual(verbsOf(WRITERS[table]))
  })

  test('every file storing a new row that keeps a person is one that holds her account', () => {
    const unheld = Object.entries(BARE_USER_COLUMNS).flatMap(([column, { confirmedIn = [] }]) =>
      confirmedIn.length === 0
        ? []
        : insertersOf(tableOf(column))
            .filter((file) => !confirmedIn.some((held) => file === `infrastructure/${held}`))
            .map((file) => `${column} in ${file}`)
    )
    // It only builds the statement; the submissions repository runs it, the account held.
    expect(unheld).toEqual([
      'system.form_submissions.submitter_user_id in infrastructure/database/form-submission-reserve-queries.ts',
    ])
  })

  test('a Drizzle write is one of an engine table, never of the app', () => {
    const unknown = writes.filter(({ drizzle, tables }) => drizzle && tables.length === 0)
    expect(unknown.map(({ file, target }) => `${file}: ${target}`)).toEqual([])
  })

  // Canaries: an instrument that no longer reads the code would pass on a list left as it is.
  test('the instrument follows a table to its name', () => {
    const aliased = [
      "import { links as linksPg } from '@/infrastructure/database/drizzle/schema/links'",
      'const table = resolveDialectSchema(linksPg, linksSqlite)',
      'await tx.insert(table).values(row)',
    ].join('\n')
    expect(writesIn(aliased).map(({ verb, tables }) => [verb, tables])).toEqual([
      ['insert', ['system.links']],
    ])
    const tablesIn = (source: string) => writesIn(source).map(({ tables }) => tables)
    expect(tablesIn('db.update(formSubmissionsTable()).set(row)')).toEqual([
      ['system.form_submissions'],
    ])
    expect(tablesIn("sql`UPDATE ${dialect.sql.systemTableRef('links')} SET a = 1`")).toEqual([
      ['system.links'],
    ])
    expect(tablesIn('sql`INSERT INTO system.user_access (id) VALUES (1)`')).toEqual([
      ['system.user_access'],
    ])
    expect(tablesIn('db.insert(appTable(name)).values(row)')).toEqual([[]])
    expect(tablesIn('hash.update(bytes)')).toEqual([])
  })
})
