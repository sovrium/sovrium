/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every engine table filing its rows under a customer organisation
 * (`OWNED_ENGINE_TABLES`), and what each file storing a new row there does about
 * the erasure of that organisation. A write that commits is removed by it, or is
 * refused because it has begun (`organization-hold.ts`): there is no third
 * outcome, so a new owned table, or a new file storing one, fails here until it
 * is judged.
 *
 * The files are read from the code (`engine-table-writers-scan.ts`), and a file
 * said to hold the organisation is checked to call something that holds it.
 */

import { describe, expect, test } from 'bun:test'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { invitations, members, teams } from '@/infrastructure/auth/better-auth/schema'
import { insertersOf, sources } from '../engine-table-writers-scan'
import { OWNED_ENGINE_TABLES } from './organization-erasure-coverage'

/** The file stores the row in a transaction that holds the organisation. */
const HELD = 'held'

/** Another file opens that transaction, and calls this one inside it. */
const heldIn = (file: string): string => `held in ${file}`

/** The row goes with the organisation's own, and the database refuses one written later. */
const CASCADES = 'cascades'

/**
 * The line a delivery adds to the log once its answer is in. It is written on the
 * transaction that finds the delivery still owed, which the erasure deletes before
 * the log: written before, it goes with the log; after, it is not written.
 */
const WITH_ITS_DELIVERY = 'with its delivery, by the callers named below'
const RESEND = 'infrastructure/webhooks/webhook-delivery-resend.ts'
const SETTLEMENT = 'infrastructure/webhooks/webhook-delivery-settlement.ts'

/** What the sign-in library stores itself, through its adapter. */
const LIBRARY = 'infrastructure/auth/better-auth/open-organization-adapter.ts'
const DELIVERY_LOG = 'infrastructure/webhooks/table-webhook-dispatch.ts'

/** The writers the instrument cannot read: the library's own, and a table named without its schema. */
const UNREAD: ReadonlySet<string> = new Set([LIBRARY, DELIVERY_LOG])

const FILED = heldIn('infrastructure/storage/filed-write.ts')
/** The transaction every write of a record runs in, with its history and the evidence of a signature. */
const RECORD_WRITE = heldIn('infrastructure/webhooks/webhook-outbox-queries.ts')

/** table → file → what it does, or why it needs nothing. */
const WRITERS: Readonly<Record<string, Readonly<Record<string, string>> | typeof CASCADES>> = {
  'system.automation_runs': {
    'infrastructure/database/repositories/automations/automation-run-repository-live.ts': HELD,
    'infrastructure/database/repositories/automations/read-model-failure-repository-live.ts': HELD,
    'infrastructure/database/repositories/automations/config-apply-repository-live.ts':
      'of nobody: a configuration applied to the whole app',
    'infrastructure/database/repositories/forms/form-opening-repository-live.ts':
      'of nobody: the opening of a form, the same for every organisation',
  },
  'system.automation_approval_requests': {
    'infrastructure/database/repositories/ai/approval-repository-live.ts': HELD,
    'infrastructure/database/repositories/automations/automation-approval-vote-repository-live.ts':
      HELD,
  },
  'system.automation_digest_buckets': {
    'infrastructure/database/repositories/automations/automation-digest-repository-live.ts': HELD,
  },
  'system.automation_state': {
    'infrastructure/database/repositories/automations/automation-state-repository-live.ts': HELD,
  },
  'system.browser_sessions': {
    'infrastructure/database/repositories/automations/browser-session-repository-live.ts': HELD,
  },
  'system.activity_logs': {
    'infrastructure/database/automation-run-write-undo.ts':
      'beside a record it holds: the erasure waits for that row, then deletes its history with it',
    'infrastructure/database/repositories/analytics/activity-log-repository-live.ts': HELD,
    'infrastructure/database/repositories/tables/record-share-repository-live.ts': HELD,
    'infrastructure/database/table-queries/query-helpers/activity-log-helpers.ts': RECORD_WRITE,
  },
  'system.record_comments': {
    'cli/commands/seed/comments.ts': HELD,
    'infrastructure/database/table-queries/mutation-helpers/comment-insert.ts': HELD,
  },
  'system.record_shares': {
    'infrastructure/database/repositories/tables/record-share-repository-live.ts': HELD,
  },
  'system.user_access': {
    'infrastructure/auth/better-auth/invitation-scope-queries.ts': HELD,
    'infrastructure/database/organizations/organization-unassigned-grants.ts': HELD,
    'infrastructure/database/repositories/auth/user-access-repository-live.ts': heldIn(
      'infrastructure/database/user-access-record-queries.ts'
    ),
  },
  'system.form_submissions': {
    'infrastructure/database/form-submission-reserve-queries.ts': heldIn(
      'infrastructure/database/repositories/forms/form-submission-repository-live.ts'
    ),
    'infrastructure/database/repositories/forms/form-submission-autosave-repository-live.ts': HELD,
    'infrastructure/database/repositories/forms/form-submission-repository-live.ts': HELD,
  },
  // The note of a record is written in the transaction that creates the record.
  'system.sample_records': { 'infrastructure/database/samples/sample-notes-sql.ts': HELD },
  'system.form_clocks': {
    'infrastructure/database/repositories/forms/form-clock-repository-live.ts': HELD,
  },
  'system.notifications': {
    'infrastructure/database/repositories/automations/notification-repository-live.ts': HELD,
  },
  'system.user_favorites': {
    'infrastructure/database/repositories/tables/user-entity-list-repository-live.ts': HELD,
  },
  'system.user_recent_items': {
    'infrastructure/database/repositories/tables/user-entity-list-repository-live.ts': HELD,
  },
  'system.template_runs': {
    'infrastructure/database/repositories/tables/template-run-repository-live.ts': HELD,
  },
  'system._admin_search_index': {
    'infrastructure/database/repositories/admin-search-repository-live.ts': HELD,
  },
  'system.ai_activity_logs': {
    'infrastructure/database/repositories/ai/ai-activity-log-repository-live.ts': HELD,
  },
  'system.ai_chat_attachments': {
    'infrastructure/database/repositories/ai/chat-attachment-repository-live.ts': HELD,
  },
  'system.ai_conversations': {
    'infrastructure/database/repositories/ai/ai-memory-repository-live.ts': HELD,
  },
  'system.ai_embeddings': {
    'infrastructure/database/repositories/ai/ai-embedding-repository-live.ts': HELD,
  },
  'system.ai_facts': {
    'infrastructure/database/repositories/ai/ai-facts-repository-live.ts': HELD,
  },
  'system.ai_tool_calls': {
    'infrastructure/database/repositories/mcp/mcp-audit-repository-live.ts': HELD,
  },
  'system.webhook_outbox': { 'infrastructure/webhooks/webhook-outbox-queries.ts': HELD },
  // No code stores a row here: the log is the table below.
  'system.webhook_deliveries': {},
  'public._webhook_deliveries': { [DELIVERY_LOG]: WITH_ITS_DELIVERY },
  'system.signature_requests': {
    'infrastructure/database/signature-evidence-recorder-live.ts': RECORD_WRITE,
    'infrastructure/database/signature-request-organization-queries.ts':
      'refused once the organisation is closed, which it is before its erasure, under the lock its closing takes',
  },
  'system.file_storage_metadata': {
    'infrastructure/storage/bytea-create-only.ts': HELD,
    'infrastructure/storage/bytea-upload.ts': HELD,
    'infrastructure/storage/catalog-guards.ts': FILED,
  },
  'system.replace_holds': { 'infrastructure/storage/replace-hold.ts': FILED },
  'system.owed_object_deletes': {
    'infrastructure/database/schema-migration/dropped-table-files.ts':
      'a delete a store owes: the erasure waits for it, and never forgets one',
    'infrastructure/storage/owed-ledger.ts':
      'a delete a store owes: the erasure waits for it, and never forgets one',
  },
  'auth.api_key': {
    [LIBRARY]: HELD,
    'infrastructure/auth/better-auth/api-key-tombstones.ts':
      'reads the key; the trace it stores names no organisation',
  },
  'auth.device_code': { [LIBRARY]: HELD },
  'auth.oauth_consent': { [LIBRARY]: HELD },
  'auth.oauth_access_token': { [LIBRARY]: HELD },
  'auth.oauth_refresh_token': { [LIBRARY]: HELD },
  'system.calendar_feed_tokens': {
    'infrastructure/database/repositories/tables/calendar-feed-token-repository-live.ts': HELD,
  },
  'auth.invitation': CASCADES,
  'auth.member': CASCADES,
  'auth.team': CASCADES,
  'auth.organization': {
    'infrastructure/auth/better-auth/org-team-seeder.ts':
      'the organisation itself, opened with an id of its own',
  },
  'system.organization_closures': {
    'infrastructure/database/repositories/auth/organization-lifecycle-repository-live.ts':
      'the closing itself, which stays and says the organisation is erased',
  },
}

/**
 * file → what it does, for each one giving a row already there to an
 * organisation, which files it under one as a new row is.
 */
const GIVERS: Readonly<Record<string, string>> = {
  'infrastructure/database/organizations/organization-unassigned-grants.ts': HELD,
  'infrastructure/database/organizations/organization-unassigned-records.ts': HELD,
  'infrastructure/database/repositories/auth/organization-lifecycle-repository-live.ts':
    'not an owned row: the organisation her own sessions work in',
  'infrastructure/database/repositories/auth/organization-repository-live.ts':
    'not an owned row: the organisation an account worked in last',
  'infrastructure/database/repositories/auth/user-access-repository-live.ts': heldIn(
    'infrastructure/database/user-access-record-queries.ts'
  ),
  'infrastructure/storage/organization-files.ts': FILED,
  'infrastructure/storage/store-rekey.ts': 'a delete a store owes: it keeps whose the file was',
}

/** What takes the organisation's row, or hands the write to what does. */
const HOLDS =
  /\b(?:holdOrganization|holdOrganizationNamed|organizationStillOpen|openOrganizationsAmong|openWrite|holdAuthor|holdingAuthor|holdFiledUnder|writeWhileAccountExists|writeWhileOrganizationOpen|writeRowsStillOpen)\(/

const owned = OWNED_ENGINE_TABLES.map(({ namespace, table }) => `${namespace}.${table}`)

/** The file that must call what holds the organisation, for a writer said to hold it. */
const holderOf = (file: string, said: string): readonly string[] =>
  said === HELD ? [file] : said.startsWith('held in ') ? [said.slice('held in '.length)] : []

const judged = Object.entries(WRITERS).flatMap(([table, files]) =>
  files === CASCADES
    ? []
    : Object.entries(files).map(([file, said]) => ({ table, file, said }) as const)
)

describe('the census of what files a row under an organisation', () => {
  test('every owned table is judged, and no other', () => {
    expect(Object.keys(WRITERS).toSorted()).toEqual(owned.toSorted())
  })

  test.each(owned.filter((table) => WRITERS[table] !== CASCADES))(
    'every file storing a new row in %s is judged',
    (table) => {
      const files = Object.keys(WRITERS[table] ?? {}).filter((file) => !UNREAD.has(file))
      expect(files.toSorted()).toEqual(insertersOf(table).toSorted())
    }
  )

  test('a file said to hold the organisation calls what holds it', () => {
    const holding = [
      ...judged.flatMap(({ file, said }) => holderOf(file, said)),
      ...Object.entries(GIVERS).flatMap(([file, said]) => holderOf(file, said)),
    ]
    expect(holding.filter((file) => !HOLDS.test(sources.get(file) ?? ''))).toEqual([])
  })

  test('a table said to go with the organisation does, in the database', () => {
    const cascading = [invitations, members, teams].map((table) => {
      const { schema, name, foreignKeys } = getTableConfig(table)
      const tied = foreignKeys.some(
        (key) =>
          key.onDelete === 'cascade' &&
          getTableConfig(key.reference().foreignTable).name === 'organization'
      )
      return { table: `${schema ?? 'system'}.${name}`, tied }
    })
    expect(
      cascading
        .filter(({ tied }) => tied)
        .map(({ table }) => table)
        .toSorted()
    ).toEqual(owned.filter((table) => WRITERS[table] === CASCADES).toSorted())
  })

  test('nothing is still to judge', () => {
    expect(judged.filter(({ said }) => said.startsWith('to judge'))).toEqual([])
  })

  test('a delivery is logged by what finds it still owed, and deleted before its log', () => {
    const callers = [...sources].filter(([, source]) => /\blogDelivery\(/.test(source))
    // The dispatch logs the test of a webhook itself: a sample, filed under nobody.
    expect(callers.map(([file]) => file).toSorted()).toEqual(
      [DELIVERY_LOG, RESEND, SETTLEMENT].toSorted()
    )
    expect(sources.get(SETTLEMENT)).toContain(
      'if (isSettled && log !== undefined) await logDelivery('
    )
    expect(sources.get(RESEND)).toContain('held.length === 0 ? undefined : logDelivery(')
    expect(sources.get(RESEND)).toContain('open.has(organization) ? logDelivery(')
    expect(owned.indexOf('system.webhook_outbox')).toBeGreaterThan(-1)
    expect(owned.indexOf('system.webhook_outbox')).toBeLessThan(
      owned.indexOf('public._webhook_deliveries')
    )
  })

  // Canary: a file the instrument cannot read is still the one that writes.
  test('the writers it cannot read are where they are said to be', () => {
    expect(sources.get(LIBRARY)).toContain('ORGANIZATION_ACCESS_MODELS')
    expect(sources.get(DELIVERY_LOG)).toContain('INSERT INTO _webhook_deliveries')
  })

  // The table of such a write may only be known as it runs, so all of them are listed.
  test('every file giving a row to an organisation later is judged', () => {
    const givers = [...sources].filter(([, source]) =>
      /\.set\(\{[^}]*\borganizationId\b|SET (?:organization_id|\$\{COLUMN\}) =/.test(source)
    )
    expect(givers.map(([file]) => file)).toEqual(Object.keys(GIVERS))
  })
})
