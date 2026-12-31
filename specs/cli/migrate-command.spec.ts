/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'
import { e2eBinaryPath } from '@/specs/fixtures/spawn-sovrium'
import { linesNaming, migrateEnv, openWorkspace } from '@/specs/helpers/migrate-workspace'
import {
  CURRENT_MIGRATIONS_PG,
  DUPLICATE_ACCOUNT_IDENTITY_ROWS,
  DUPLICATE_OAUTH_CLIENT_ID_ROWS,
  RELEASED_BASELINE_PG,
  appliedMigrationCount,
  baselineRelationExists,
  createEmptyDatabase,
  dropReleasedBaseline,
  migrationCount,
  migrationNames,
  pendingMigrationNames,
  queryBaseline,
  seedBaselineRows,
  seedReleasedBaseline,
} from '@/specs/helpers/released-baseline'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { MigrateWorkspace } from '@/specs/helpers/migrate-workspace'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for `sovrium migrate` — the standalone migrate path, in three modes
 *
 * Source: docs/user-stories/as-developer/cli/migrate-command.md
 *
 * `sovrium migrate` brings a database forward without booting the application. Without it, on
 * a platform whose deploy tree starts `web: bin/sovrium start app.ts` and nothing else,
 * migrating and booting are the SAME action.
 *
 * A database that cannot boot (US-MIGRATIONS-BOOT-MIGRATION-ORDERING) then has no route back
 * but running the migrations against it from another machine.
 *
 * The command makes a broken upgrade survivable; it does not repair a boot that fails. Its
 * load-bearing property is the one -003 pins: it must succeed on a database where `sovrium
 * start` cannot, which means it must not construct the application runtime (no auth instance,
 * no server, no port bind) to do its job.
 *
 * The command owns BOTH migration machines (DEC-107): the baked Drizzle migration set
 * (`runMigrations`) and the dynamic `app.tables[]` DDL (`initializeSchema`). A
 * migration-set-only command would leave the operator's own tables to be built inside the web
 * process, which is the coupling this command exists to break.
 *
 * `--dry-run` and `--check` write NOTHING, and that is asserted the only way it can be:
 * by reading the applied-migration count back and finding it UNCHANGED. A stdout match
 * proves the command SAID it changed nothing, which is a different claim.
 *
 * Mostly Postgres: the baseline fixtures reproduce a released Postgres schema. The exceptions
 * are -027 and -028, which plan a uniqueness change against a fresh database on EACH engine
 * in turn, because each engine enforces a unique field its own way. -029 runs on SQLite
 * alone, because only SQLite rebuilds a table to drop a field.
 *
 * See US-CLI-MIGRATE-COMMAND, DEC-100, DEC-107.
 */

/**
 * An auth-configured app, because its boot needs the auth schema an older database
 * may lack: it is the app that needs the recovery path.
 */
const APP_CONFIG = JSON.stringify({
  name: 'upgrading-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { id: 1, name: 'notes', fields: [{ id: 1, name: 'body', type: 'long-text', required: true }] },
  ],
})

/**
 * A table whose `assignee` field emits a REAL foreign key into `auth.user`
 * (`sql-key-constraints.ts:184`). That constraint is the ordering oracle for -005: it
 * cannot be created before the migration set has built `auth.user`.
 */
const USER_FK_CONFIG = JSON.stringify({
  name: 'upgrading-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ id: 1, name: 'tasks', fields: [{ id: 1, name: 'assignee', type: 'user' }] }],
})

/**
 * The pair -009 uses. `DEALS_SERIAL_CONFIG` leaves `primaryKey` unset, so the live `id`
 * column is INTEGER; `DEALS_UUID_CONFIG` declares `uuid`, which resolves to a UUID
 * column. `needsIdColumnRecreation` compares the declared type against the live one, so
 * the second config is the documented trigger of the `recreateTableWithDataEffect`
 * branch — the one operation `--dry-run` cannot faithfully simulate and must therefore
 * label.
 */
const DEALS_SERIAL_CONFIG = JSON.stringify({
  name: 'upgrading-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ id: 1, name: 'deals', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] }],
})

const DEALS_UUID_CONFIG = JSON.stringify({
  name: 'upgrading-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      primaryKey: { type: 'uuid', field: 'id' },
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
    },
  ],
})

/**
 * A config whose child table carries a `lookup`, so the engine stores it as
 * `correspondances_base` plus a `correspondances` VIEW. `--dry-run` has to
 * describe THAT topology, not the flat one the config literally reads as.
 */
const LOOKUP_CONFIG = JSON.stringify({
  name: 'upgrading-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'programmes',
      fields: [{ id: 1, name: 'nom_registre', type: 'single-line-text' }],
    },
    {
      id: 2,
      name: 'correspondances',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        {
          id: 2,
          name: 'programme',
          type: 'relationship',
          relatedTable: 'programmes',
          relationType: 'many-to-one',
          reciprocalField: 'correspondances',
        },
        {
          id: 3,
          name: 'name_target',
          type: 'lookup',
          relationshipField: 'programme',
          relatedField: 'nom_registre',
        },
      ],
    },
  ],
})

/** The same app with a SECOND lookup through the same relationship. */
const LOOKUP_SECOND_CONFIG = JSON.stringify({
  ...JSON.parse(LOOKUP_CONFIG),
  tables: [
    JSON.parse(LOOKUP_CONFIG).tables[0],
    {
      ...JSON.parse(LOOKUP_CONFIG).tables[1],
      fields: [
        ...JSON.parse(LOOKUP_CONFIG).tables[1].fields,
        {
          id: 4,
          name: 'programme_name',
          type: 'lookup',
          relationshipField: 'programme',
          relatedField: 'nom_registre',
        },
      ],
    },
  ],
})

/**
 * The lookup app plus a third, plain table nothing references. Removing it from
 * the config is a drop no foreign key blocks.
 */
const LOOKUP_WITH_ARCHIVE_CONFIG = JSON.stringify({
  ...JSON.parse(LOOKUP_CONFIG),
  tables: [
    ...JSON.parse(LOOKUP_CONFIG).tables,
    {
      id: 3,
      name: 'archived_campaigns',
      fields: [{ id: 1, name: 'code', type: 'single-line-text' }],
    },
  ],
})

/** The lookup app with one column added to the PLAIN parent table only. */
const LOOKUP_UNRELATED_EDIT_CONFIG = JSON.stringify({
  ...JSON.parse(LOOKUP_CONFIG),
  tables: [
    {
      ...JSON.parse(LOOKUP_CONFIG).tables[0],
      fields: [
        ...JSON.parse(LOOKUP_CONFIG).tables[0].fields,
        { id: 2, name: 'unrelated_note', type: 'single-line-text' },
      ],
    },
    JSON.parse(LOOKUP_CONFIG).tables[1],
  ],
})

/**
 * The lookup app BEFORE its first lookup: `correspondances` carries the same
 * relationship but no computed field, so it is an ordinary table. Moving between
 * this config and `LOOKUP_CONFIG` is the topology change -023 to -025 pin — the
 * real migration RENAMES `correspondances` to `correspondances_base` (or back)
 * rather than creating or dropping anything.
 */
const LOOKUP_PLAIN_CONFIG = JSON.stringify({
  ...JSON.parse(LOOKUP_CONFIG),
  tables: [
    JSON.parse(LOOKUP_CONFIG).tables[0],
    {
      ...JSON.parse(LOOKUP_CONFIG).tables[1],
      fields: JSON.parse(LOOKUP_CONFIG).tables[1].fields.filter(
        (field: { readonly type: string }) => field.type !== 'lookup'
      ),
    },
  ],
})

/** Seed one programme and the two rows of `correspondances` a topology change must keep. */
const seedCorrespondances = async (databaseUrl: string): Promise<void> => {
  await queryBaseline(databaseUrl, `INSERT INTO programmes (nom_registre) VALUES ('Reliure Fine')`)
  await queryBaseline(
    databaseUrl,
    `INSERT INTO correspondances (label, programme) VALUES ('ACADEMIC', 1), ('EXECUTIVE', 1)`
  )
}

/** Seed the rows the destructive-plan specs must never lose. */
const seedLookupAndArchiveRows = async (databaseUrl: string): Promise<void> => {
  await queryBaseline(databaseUrl, `INSERT INTO programmes (nom_registre) VALUES ('Reliure Fine')`)
  await queryBaseline(
    databaseUrl,
    `INSERT INTO correspondances (label, programme) VALUES ('ACADEMIC', 1), ('EXECUTIVE', 1)`
  )
  await queryBaseline(
    databaseUrl,
    `INSERT INTO archived_campaigns (code) VALUES ('CAMP-2024-A'), ('CAMP-2024-B'), ('CAMP-2025-A')`
  )
}

/**
 * The activity entries a running app left on `archived_campaigns` and on
 * `programmes` before the operator dropped the archive (CLI-MIGRATE-034): a
 * creation, and an update holding the campaign code before and after, on the
 * archive; an update holding a programme's name on the table that stays.
 */
const seedArchiveActivity = async (databaseUrl: string): Promise<void> => {
  await queryBaseline(
    databaseUrl,
    `INSERT INTO system.activity_logs (table_id, action, table_name, record_id, changes) VALUES
       ('3', 'create', 'archived_campaigns', '1', NULL),
       ('3', 'update', 'archived_campaigns', '1',
        '{"before":{"code":"CAMP-2024-A"},"after":{"code":"CAMP-2024-A-ARCHIVED"}}'::jsonb),
       ('1', 'update', 'programmes', '1',
        '{"before":{"nom_registre":"Reliure Fine"},"after":{"nom_registre":"Reliure Fine et Dorure"}}'::jsonb)`
  )
}

/** The activity entries of one table, oldest first, as the log stores them. */
const activityEntriesOf = async (
  databaseUrl: string,
  tableName: string
): Promise<readonly { readonly action: string; readonly changes: unknown }[]> => {
  const row = await queryBaseline<{ entries: { action: string; changes: unknown }[] | null }>(
    databaseUrl,
    `SELECT json_agg(json_build_object('action', action, 'changes', changes) ORDER BY seq) AS entries
       FROM system.activity_logs WHERE table_name = '${tableName}'`
  )
  return row.entries ?? []
}

/**
 * The signing requests a running app left before the operator dropped the
 * archive (CLI-MIGRATE-035): a signature captured on a campaign, a renewal offer
 * still being signed and one completed and kept until 2032, all on the archive;
 * and an offer still being signed on a programme, which the config keeps.
 */
const seedArchiveSigningRequests = async (databaseUrl: string): Promise<void> => {
  await queryBaseline(
    databaseUrl,
    `INSERT INTO system.signature_requests
       (id, flow_name, table_name, record_id, status, signing_order, statements, completed_at, keep_until)
     VALUES
       ('capture-on-archive', 'field:approval_signature', 'archived_campaigns', '1', 'completed', 'parallel',
        '{"en":"Approved"}'::jsonb, now(), NULL),
       ('open-offer-on-archive', 'renewal_offer', 'archived_campaigns', '2', 'signing', 'sequential',
        '{"en":"I accept the renewal"}'::jsonb, NULL, NULL),
       ('ended-offer-on-archive', 'renewal_offer', 'archived_campaigns', '3', 'completed', 'sequential',
        '{"en":"I accept the renewal"}'::jsonb, now(), '2032-11-29T00:00:00Z'),
       ('open-offer-on-programme', 'renewal_offer', 'programmes', '1', 'signing', 'sequential',
        '{"en":"I accept the renewal"}'::jsonb, NULL, NULL)`
  )
}

/** Each seeded request's retention: its date (`YYYY-MM-DD`) and whether it has passed. */
const signingRetentionOf = async (
  databaseUrl: string
): Promise<Record<string, { readonly keepUntil: string | null; readonly due: boolean }>> => {
  const row = await queryBaseline<{
    requests: Record<string, { keepUntil: string | null; due: boolean }> | null
  }>(
    databaseUrl,
    `SELECT json_object_agg(id, json_build_object(
              'keepUntil', to_char(keep_until AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
              'due', keep_until IS NOT NULL AND keep_until <= now())) AS requests
       FROM system.signature_requests`
  )
  return row.requests ?? {}
}

/**
 * The lookup app with the archived campaigns as a scope table, so grants name
 * them (CLI-MIGRATE-036); without `archive`, the archive and its scope are gone
 * from the config, and the grants table the first run created stays.
 */
const scopedLookupConfig = (archive: boolean): string => {
  const base = JSON.parse(archive ? LOOKUP_WITH_ARCHIVE_CONFIG : LOOKUP_CONFIG)
  return JSON.stringify({
    ...base,
    auth: {
      ...base.auth,
      roles: [{ name: 'reviewer' }],
      ...(archive ? { scopeTables: ['archived_campaigns'] } : {}),
    },
  })
}

/**
 * What people left on the first campaign of the archive and on the first
 * programme (CLI-MIGRATE-036): Lena's share and grant, a guest comment and a
 * notification to her, each.
 */
const seedRecordCompanions = async (databaseUrl: string): Promise<void> => {
  await queryBaseline(
    databaseUrl,
    `INSERT INTO auth."user" (id, name, email, email_verified, role, created_at, updated_at)
     VALUES ('lena', 'Lena Brandt', 'lena.brandt@ecole.example', true, 'member', now(), now())`
  )
  for (const table of ['archived_campaigns', 'programmes']) {
    await queryBaseline(
      databaseUrl,
      `INSERT INTO system.record_shares (id, table_name, record_id, recipient_user_id, level, shared_by)
       VALUES ('share-${table}', '${table}', '1', 'lena', 'view', 'lena')`
    )
    await queryBaseline(
      databaseUrl,
      `INSERT INTO system.user_access (user_id, table_slug, record_ids, role)
       VALUES ('lena', '${table}', ARRAY['1'], 'reviewer')`
    )
    await queryBaseline(
      databaseUrl,
      `INSERT INTO system.record_comments (id, record_id, table_id, guest_name, guest_email, content)
       VALUES ('comment-${table}', '1', '${table}', 'Lena (alumna)',
               '${table === 'archived_campaigns' ? 'lena.brandt@alumni.example' : 'lena@programmes.example'}',
               'Please keep my scholarship file on record')`
    )
    await queryBaseline(
      databaseUrl,
      `INSERT INTO system.notifications (id, recipient_id, kind, title, body, source_table, source_record_id)
       VALUES ('notice-${table}', 'lena', 'mention', 'Lena was mentioned',
               'Lena Brandt asked about her scholarship', '${table}', '1')`
    )
  }
}

/** How many shares, grants, comments and notifications still name `table`. */
const companionsNaming = async (
  databaseUrl: string,
  table: string
): Promise<{ shares: number; grants: number; comments: number; notifications: number }> =>
  queryBaseline(
    databaseUrl,
    `SELECT
       (SELECT count(*)::int FROM system.record_shares WHERE table_name = '${table}') AS shares,
       (SELECT count(*)::int FROM system.user_access WHERE table_slug = '${table}') AS grants,
       (SELECT count(*)::int FROM system.record_comments WHERE table_id = '${table}') AS comments,
       (SELECT count(*)::int FROM system.notifications WHERE source_table = '${table}') AS notifications`
  )

/**
 * A school's programmes, each with its brochure, beside the archive of past
 * campaigns, each with its brief (CLI-MIGRATE-039 and -040): both stored in the
 * `documents` bucket. Without `archive`, the archive is gone from the config.
 */
const filedCampaignsConfig = (archive: boolean): string =>
  JSON.stringify({
    name: 'upgrading-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [{ name: 'documents' }],
    tables: [
      {
        id: 1,
        name: 'programmes',
        fields: [
          { id: 1, name: 'nom_registre', type: 'single-line-text' },
          { id: 2, name: 'brochure', type: 'single-attachment', bucket: 'documents' },
        ],
      },
      ...(archive
        ? [
            {
              id: 3,
              name: 'archived_campaigns',
              fields: [
                { id: 1, name: 'code', type: 'single-line-text' },
                { id: 2, name: 'brief', type: 'single-attachment', bucket: 'documents' },
              ],
            },
          ]
        : []),
    ],
  })

/** The storage settings of a database whose files live in `directory`. */
const localStorageEnv = (databaseUrl: string, directory: string): Record<string, string> => ({
  ...migrateEnv(databaseUrl),
  STORAGE_PROVIDER: 'local',
  STORAGE_LOCAL_DIRECTORY: directory,
})

/**
 * Seed one programme and two archived campaigns as rows (CLI-MIGRATE-039),
 * with no file behind them: the trail criterion needs the records only.
 */
const seedCampaignRecords = async (databaseUrl: string): Promise<void> => {
  await queryBaseline(databaseUrl, `INSERT INTO programmes (nom_registre) VALUES ('Reliure Fine')`)
  await queryBaseline(
    databaseUrl,
    `INSERT INTO archived_campaigns (code) VALUES ('CAMP-2024-A'), ('CAMP-2024-B')`
  )
}

/**
 * A marketing team's live campaigns and the archive of past ones, each with
 * its brief in the `documents` bucket (CLI-MIGRATE-037, -038, -041, -042). The two
 * names share a prefix on purpose: a file is matched to a table exactly, never
 * by the start of its name. Without `archive`, the archive is gone.
 */
const campaignFilesApp = (archive: boolean) => ({
  name: 'campaign-files',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [{ name: 'documents' }],
  tables: [
    {
      id: 1,
      name: 'campaigns',
      fields: [
        { id: 1, name: 'code', type: 'single-line-text' as const },
        { id: 2, name: 'brief', type: 'single-attachment' as const, bucket: 'documents' },
      ],
    },
    ...(archive
      ? [
          {
            id: 2,
            name: 'campaigns_archive',
            fields: [
              { id: 1, name: 'code', type: 'single-line-text' as const },
              { id: 2, name: 'brief', type: 'single-attachment' as const, bucket: 'documents' },
            ],
          },
        ]
      : []),
  ],
})

/**
 * A buying desk's live quotes and the archive of past ones, each open to its
 * team's comments (CLI-MIGRATE-048). Without `archive`, the archive is gone.
 */
const quoteCommentsApp = (archive: boolean) => ({
  name: 'quote-comments',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [{ id: 1, name: 'supplier', type: 'single-line-text' as const }],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        comment: 'authenticated' as const,
      },
    },
    ...(archive
      ? [
          {
            id: 2,
            name: 'quotes_archive',
            fields: [{ id: 1, name: 'supplier', type: 'single-line-text' as const }],
            permissions: {
              read: 'authenticated' as const,
              create: 'authenticated' as const,
              comment: 'authenticated' as const,
            },
          },
        ]
      : []),
  ],
})

/** Upload one brief to the `documents` bucket as a signed-in user would, and answer its key. */
const uploadBrief = async (request: APIRequestContext, name: string): Promise<string> => {
  const upload = await request.post('/api/buckets/documents/files', {
    multipart: {
      file: { name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.7 ${name}`) },
    },
  })
  expect(upload.status(), await upload.text()).toBe(201)
  return String(((await upload.json()) as { key: string }).key)
}

/** Create a record of `table` holding `brief`, through the records API. */
const fileBrief = async (
  request: APIRequestContext,
  table: string,
  code: string,
  brief: string
): Promise<void> => {
  const created = await request.post(`/api/tables/${table}/records`, {
    data: { fields: { code, brief } },
  })
  expect(created.status(), await created.text()).toBe(201)
}

/**
 * The live campaign SPRING-2027 with its brief; the archived AUTUMN-2024 and
 * WINTER-2024 each with theirs; and the live campaign SPRING-2025-RERUN
 * reusing the archived AUTUMN-2024 brief. All uploaded through the bucket and
 * filed through the records API, as a user does. Answers the keys.
 */
const fileCampaigns = async (
  request: APIRequestContext
): Promise<{ live: string; autumn: string; winter: string }> => {
  const live = await uploadBrief(request, 'brief-spring-2027.pdf')
  const autumn = await uploadBrief(request, 'brief-autumn-2024.pdf')
  const winter = await uploadBrief(request, 'brief-winter-2024.pdf')
  await fileBrief(request, 'campaigns', 'SPRING-2027', live)
  await fileBrief(request, 'campaigns_archive', 'AUTUMN-2024', autumn)
  await fileBrief(request, 'campaigns_archive', 'WINTER-2024', winter)
  await fileBrief(request, 'campaigns', 'SPRING-2025-RERUN', autumn)
  return { live, autumn, winter }
}

/** Run `migrate` with the archive removed and the one-shot consent, on the running app's database. */
const dropCampaignArchive = async (
  databaseUrl: string,
  storage: Record<string, string>
): Promise<{ exitCode: number | null; stdout: string; stderr: string }> => {
  const removedPath = await createTempConfigFile(JSON.stringify(campaignFilesApp(false)), 'json')
  try {
    return await captureCliCommand('migrate', [removedPath, '--allow-destructive'], {
      env: { ...migrateEnv(databaseUrl), ...storage },
    })
  } finally {
    await cleanupTempConfigFile(removedPath)
  }
}

/** The keys the object catalog still lists, sorted. */
const cataloguedKeys = async (databaseUrl: string): Promise<readonly string[]> => {
  const row = await queryBaseline<{ keys: string[] | null }>(
    databaseUrl,
    `SELECT array_agg(key ORDER BY key) AS keys FROM system.file_storage_metadata`
  )
  return row.keys ?? []
}

/**
 * The first migration that lists, beside each MCP tool call, the records it
 * named or answered (CLI-MIGRATE-040): a database migrated only up to the one
 * before it is a database of the release before the upgrade.
 */
const TRAIL_RECORDS_MIGRATION = '20261212080433_ai_tool_call_records'

/** A copy of the shipped PostgreSQL migrations, stopped before {@link TRAIL_RECORDS_MIGRATION}. */
const migrationsBeforeTrailRecords = async (): Promise<string> => {
  const folder = await mkdtemp(join(tmpdir(), 'sovrium-before-trail-records-'))
  await cp(CURRENT_MIGRATIONS_PG, folder, {
    recursive: true,
    filter: (source) => {
      const top = relative(CURRENT_MIGRATIONS_PG, source).split(sep)[0] ?? ''
      return top === '' || (top !== 'sqlite' && top < TRAIL_RECORDS_MIGRATION)
    },
  })
  return folder
}

/** One MCP tool call in the trail, as the server records it, with the values it kept. */
const trailCallRow = (id: string, toolName: string, input: unknown, output: unknown): string =>
  `INSERT INTO system.ai_tool_calls
     (id, tool_name, caller_type, caller_id, caller_role, input, output, latency_ms, transport)
   VALUES ('${id}', '${toolName}', 'api-key', 'admin-ines', 'admin',
           '${JSON.stringify(input)}', '${JSON.stringify(output)}', 11, 'streamable-http')`

/** The trail's calls, by id: their tool, caller and kept values. */
const trailCalls = async (
  databaseUrl: string
): Promise<Record<string, { tool: string; caller: string; input: unknown; output: unknown }>> => {
  const row = await queryBaseline<{ calls: Record<string, never> | null }>(
    databaseUrl,
    `SELECT jsonb_object_agg(id, jsonb_build_object('tool', tool_name, 'caller', caller_id,
              'input', input, 'output', output)) AS calls
       FROM system.ai_tool_calls`
  )
  return row.calls ?? {}
}

/**
 * Replace the installed `correspondances` view with an older-looking definition
 * that reads the same rows — what a database migrated by an earlier release
 * holds when a later one writes the view differently. The stored checksum is
 * left alone, exactly as an engine upgrade with an unchanged config leaves it.
 */
const installOlderLookupView = async (databaseUrl: string): Promise<void> => {
  const { definition } = await queryBaseline<{ definition: string }>(
    databaseUrl,
    `SELECT pg_get_viewdef('public.correspondances'::regclass) AS definition`
  )
  await queryBaseline(
    databaseUrl,
    `CREATE OR REPLACE VIEW correspondances AS SELECT * FROM (${definition.replace(/;\s*$/, '')}) AS older WHERE true`
  )
}

/** A one-table config whose `api_token` field has the given type (CLI-MIGRATE-032's regression step). */
const appsConfig = (apiTokenType: string): string =>
  JSON.stringify({
    name: 'deploy-console',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 3,
        name: 'apps',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 20, name: 'api_token', type: apiTokenType },
        ],
      },
    ],
  })

/**
 * The migrations the current build ships that the v0.22.2 baseline has NOT applied,
 * named the way the command prints them (`20260830063526_perpetual_karma`).
 *
 * The baseline fixture is still in the pre-v1 flat layout and names the same migrations
 * the old way, so the helper reconciles the two by label rather than by string equality
 * — and throws if the baseline ever stops being the leading run of the current tree.
 */
const pendingNames = (): readonly string[] =>
  pendingMigrationNames(CURRENT_MIGRATIONS_PG, RELEASED_BASELINE_PG)

/** The live `data_type` of one column, read from `information_schema`. */
const columnType = async (
  databaseUrl: string,
  table: string,
  column: string
): Promise<string | undefined> => {
  const row = await queryBaseline<{ data_type: string } | undefined>(
    databaseUrl,
    `SELECT data_type FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = '${table}' AND column_name = '${column}'`
  )
  return row?.data_type
}

/** Whether `public.<table>` carries a FOREIGN KEY into `auth.user`. */
const hasUserForeignKey = async (databaseUrl: string, table: string): Promise<boolean> => {
  const row = await queryBaseline<{ present: boolean }>(
    databaseUrl,
    `SELECT EXISTS (
       SELECT 1
       FROM pg_constraint c
       JOIN pg_class child ON child.oid = c.conrelid
       JOIN pg_class parent ON parent.oid = c.confrelid
       JOIN pg_namespace parent_ns ON parent_ns.oid = parent.relnamespace
       WHERE c.contype = 'f'
         AND child.relname = '${table}'
         AND parent_ns.nspname = 'auth'
         AND parent.relname = 'user'
     ) AS present`
  )
  return row.present
}

/** How many rows a seeded fixture left behind — a `--check` must never change this. */
const rowCount = async (databaseUrl: string, qualifiedTable: string): Promise<number> => {
  const row = await queryBaseline<{ n: number }>(
    databaseUrl,
    `SELECT count(*)::int AS n FROM ${qualifiedTable}`
  )
  return Number(row.n)
}

/** Whether `public.<name>` is a table, a view, or absent — read from `information_schema`. */
const relationKind = async (
  databaseUrl: string,
  name: string
): Promise<'table' | 'view' | 'absent'> => {
  const row = await queryBaseline<{ kind: string } | undefined>(
    databaseUrl,
    `SELECT CASE table_type WHEN 'VIEW' THEN 'view' ELSE 'table' END AS kind
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = '${name}'`
  )
  return row?.kind === 'view' ? 'view' : row?.kind === 'table' ? 'table' : 'absent'
}

/**
 * The members directory -027 and -028 migrate. `unique` and `withPhone` vary per
 * edit; `phone` is a field ADDED to the populated table, which is a column ALTER.
 */
const membersConfig = (flags: { readonly emailUnique: boolean; readonly withPhone: boolean }) =>
  JSON.stringify({
    name: 'members-app',
    tables: [
      {
        id: 1,
        name: 'members',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text', required: true },
          { id: 2, name: 'email', type: 'email', unique: flags.emailUnique },
          ...(flags.withPhone
            ? [{ id: 3, name: 'phone', type: 'single-line-text', unique: true }]
            : []),
        ],
        permissions: { read: 'all' },
      },
    ],
  })

/**
 * CLI-MIGRATE-030 — the `Migrations:` line names something the operator can
 * use once the command has exited.
 *
 * From source, the command reads the `drizzle/` folder of the checkout, and the
 * line names it: the folder is still there afterwards. The compiled binary
 * carries its migrations inside the executable and unpacks them into a
 * temporary folder for the length of one run, removed when the run ends, so a
 * path would name a folder that no longer exists: the line says where they
 * really are instead. Which runtime this run spawns is the harness's
 * (`SOVRIUM_E2E_BINARY`, set by CI and the release preflight); either way the
 * dialect line is unchanged.
 */
async function expectMigrationsLineToNameWhatOutlivesTheRun(): Promise<void> {
  const workspace = await openWorkspace('sqlite')
  const configPath = await createTempConfigFile(APP_CONFIG, 'json')
  try {
    // WHEN: the operator asks where the database stands
    const { exitCode, stdout, stderr } = await captureCliCommand(
      'migrate',
      [configPath, '--check'],
      {
        env: workspace.env,
      }
    )
    expect(exitCode, `${stdout}\n${stderr}`).toBe(0)

    // THEN: the dialect line is the one it always was
    expect(stdout).toMatch(/^\s*Dialect: sqlite$/m)

    // AND: the migrations line names what outlives the run
    const line = /^\s*Migrations: (.+)$/m.exec(stdout)?.[1]?.trim()
    expect(line, stdout).toBeDefined()
    if (e2eBinaryPath() !== undefined) {
      // The binary: the migrations it carries, never the folder it unpacked them into
      expect(line).toBe('embedded in this binary')
    } else {
      // From source: the checkout's folder, which is still there
      expect(line).toMatch(/drizzle[\\/]sqlite$/)
      expect(existsSync(line as string), `${line} does not exist after the run`).toBe(true)
    }
  } finally {
    await cleanupTempConfigFile(configPath)
    await workspace.dispose()
  }
}

/** Seed the members -027 and -028 plan over: Ana twice when `duplicateAna`. */
const seedMembers = async (
  workspace: MigrateWorkspace,
  options: { readonly duplicateAna: boolean }
): Promise<void> => {
  await workspace.firstRow(
    `INSERT INTO members (full_name, email) VALUES ('Ana Lima', 'ana@acme.test')`
  )
  await workspace.firstRow(
    `INSERT INTO members (full_name, email) VALUES ('Ben Okafor', 'ben@acme.test')`
  )
  if (options.duplicateAna) {
    await workspace.firstRow(
      `INSERT INTO members (full_name, email) VALUES ('Ana Lima (old account)', 'ana@acme.test')`
    )
  }
}

/** The plan lines that say a unique constraint or index will be created on `column`. */
const uniqueLinesNaming = (stdout: string, column: string): readonly string[] =>
  linesNaming(stdout, column).filter((line) => /unique/i.test(line))

/** Whether `members` has a column named `phone`, on either engine. */
const hasPhoneColumn = async (workspace: MigrateWorkspace): Promise<boolean> => {
  const row = await workspace.firstRow(
    workspace.dialect === 'postgres'
      ? `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'members' AND column_name = 'phone'`
      : `SELECT count(*) AS n FROM pragma_table_info('members') WHERE name = 'phone'`
  )
  return Number(row?.['n']) === 1
}

/**
 * CLI-MIGRATE-027, on both engines in turn: the plan of an edit that adds a unique
 * field and turns `unique` on for another names the constraint or index each one
 * gets, writes nothing, and names neither once applied.
 *
 * The apply path runs the unique, foreign key, CHECK and index sync after the
 * column ALTERs, so the plan reports that sync too, not only the ALTERs.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by the
 * `@spec` test and its regression step.
 */
const expectDryRunToListTheUniqueConstraints = async (): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    const workspace = await openWorkspace(dialect)
    const v1Path = await createTempConfigFile(
      membersConfig({ emailUnique: false, withPhone: false }),
      'json'
    )
    const v2Path = await createTempConfigFile(
      membersConfig({ emailUnique: true, withPhone: true }),
      'json'
    )
    try {
      // GIVEN: a migrated members directory with two distinct emails
      const applied = await captureCliCommand('migrate', [v1Path], { env: workspace.env })
      expect(applied.exitCode, `first migrate (${dialect}): ${applied.stderr}`).toBe(0)
      await seedMembers(workspace, { duplicateAna: false })

      // WHEN: the operator dry-runs an edit adding a unique `phone` and making `email` unique
      const plan = await captureCliCommand('migrate', [v2Path, '--dry-run'], {
        env: workspace.env,
      })

      // THEN: the plan is accepted and names a unique constraint or index for each field
      expect(plan.exitCode, `dry run (${dialect}): ${plan.stderr}`).toBe(0)
      expect(uniqueLinesNaming(plan.stdout, 'phone'), `plan for phone (${dialect})`).not.toEqual([])
      expect(uniqueLinesNaming(plan.stdout, 'email'), `plan for email (${dialect})`).not.toEqual([])

      // AND: the dry run wrote nothing
      expect(await hasPhoneColumn(workspace), `phone column after the dry run (${dialect})`).toBe(
        false
      )

      // AND: once applied, the plan has no unique constraint left to create
      const migrated = await captureCliCommand('migrate', [v2Path], { env: workspace.env })
      expect(migrated.exitCode, `second migrate (${dialect}): ${migrated.stderr}`).toBe(0)
      const after = await captureCliCommand('migrate', [v2Path, '--dry-run'], {
        env: workspace.env,
      })
      expect(uniqueLinesNaming(after.stdout, 'phone'), `plan after applying (${dialect})`).toEqual(
        []
      )
      expect(uniqueLinesNaming(after.stdout, 'email'), `plan after applying (${dialect})`).toEqual(
        []
      )
    } finally {
      await cleanupTempConfigFile(v1Path)
      await cleanupTempConfigFile(v2Path)
      await workspace.dispose()
    }
  }
}

/**
 * CLI-MIGRATE-028, on both engines in turn: turning `unique` on over duplicate
 * values is refused by the plan AND by the apply, each naming the table, the field
 * and a duplicated value, and the apply changes nothing.
 *
 * The driver's own message names no value, so the refusal does.
 */
const expectDuplicatesToRefuseThePlanAndTheApply = async (): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    const workspace = await openWorkspace(dialect)
    const v1Path = await createTempConfigFile(
      membersConfig({ emailUnique: false, withPhone: false }),
      'json'
    )
    const v2Path = await createTempConfigFile(
      membersConfig({ emailUnique: true, withPhone: true }),
      'json'
    )
    try {
      // GIVEN: a migrated members directory where two members share 'ana@acme.test'
      const applied = await captureCliCommand('migrate', [v1Path], { env: workspace.env })
      expect(applied.exitCode, `first migrate (${dialect}): ${applied.stderr}`).toBe(0)
      await seedMembers(workspace, { duplicateAna: true })

      // WHEN: the operator dry-runs the edit that makes `email` unique
      const plan = await captureCliCommand('migrate', [v2Path, '--dry-run'], {
        env: workspace.env,
      })

      // THEN: the plan is refused, naming the table, the field and the duplicated value
      expect(plan.exitCode, `dry run exit (${dialect})`).toBe(1)
      expect(plan.stdout, `dry run closing line (${dialect})`).toMatch(/would be refused/)
      expect(plan.stderr, `dry run names the table (${dialect})`).toMatch(/members/)
      expect(plan.stderr, `dry run names the field (${dialect})`).toMatch(/\bemail\b/)
      expect(plan.stderr, `dry run names the value (${dialect})`).toMatch(/ana@acme\.test/)
      expect(plan.stderr, `dry run names a unique value (${dialect})`).not.toMatch(/ben@acme\.test/)

      // WHEN: the operator applies it anyway
      const refused = await captureCliCommand('migrate', [v2Path], { env: workspace.env })

      // THEN: the apply is refused with the same three facts
      expect(refused.exitCode, `apply exit (${dialect})`).toBe(1)
      expect(refused.stderr, `apply names the table (${dialect})`).toMatch(/members/)
      expect(refused.stderr, `apply names the field (${dialect})`).toMatch(/\bemail\b/)
      expect(refused.stderr, `apply names the value (${dialect})`).toMatch(/ana@acme\.test/)

      // AND: nothing changed — `phone` was not added and all three members are kept
      expect(await hasPhoneColumn(workspace), `phone column after the refusal (${dialect})`).toBe(
        false
      )
      const members = await workspace.firstRow(`SELECT count(*) AS n FROM members`)
      expect(Number(members?.['n']), `members after the refusal (${dialect})`).toBe(3)
    } finally {
      await cleanupTempConfigFile(v1Path)
      await cleanupTempConfigFile(v2Path)
      await workspace.dispose()
    }
  }
}

/**
 * The tracker -029 plans over: `items` names its owner through a `user` field, and
 * `withOwner: false` removes that field under `allowDestructive`. On SQLite that
 * drop is applied by rebuilding the table, since the column's own foreign key
 * names it.
 */
const trackerConfig = (flags: { readonly withOwner: boolean }) =>
  JSON.stringify({
    name: 'tracker-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'items',
        ...(flags.withOwner ? {} : { allowDestructive: true }),
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', unique: true },
          ...(flags.withOwner ? [{ id: 2, name: 'owner', type: 'user' }] : []),
        ],
      },
    ],
  })

/**
 * CLI-MIGRATE-029, on SQLite: the plan of a field drop that rebuilds `items` names,
 * under the rebuild line, each index or trigger the operator created by hand that
 * the rebuild will not recreate because it names the removed column — and only
 * those. The dry run writes nothing: the hand-made index is still there afterwards.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by the
 * `@spec` test and its regression step.
 */
const expectDryRunToNameTheHandMadeObjectsItWillNotRecreate = async (): Promise<void> => {
  const workspace = await openWorkspace('sqlite')
  const v1Path = await createTempConfigFile(trackerConfig({ withOwner: true }), 'json')
  const v2Path = await createTempConfigFile(trackerConfig({ withOwner: false }), 'json')
  try {
    // GIVEN: a migrated tracker with one item
    const applied = await captureCliCommand('migrate', [v1Path], { env: workspace.env })
    expect(applied.exitCode, `first migrate: ${applied.stderr}`).toBe(0)
    await workspace.firstRow(`INSERT INTO items (title) VALUES ('Draft the brief')`)

    // AND: two indexes and a trigger the operator created by hand, outside the config
    await workspace.firstRow(`CREATE INDEX items_title_by_hand ON items (title)`)
    await workspace.firstRow(`CREATE INDEX items_owner_by_hand ON items (owner)`)
    await workspace.firstRow(
      `CREATE TRIGGER items_refuse_forbidden BEFORE INSERT ON items WHEN NEW.title = 'Forbidden' BEGIN SELECT RAISE(ABORT, 'forbidden title'); END`
    )

    // WHEN: the operator dry-runs the edit that removes the owner field
    const plan = await captureCliCommand('migrate', [v2Path, '--dry-run'], {
      env: workspace.env,
    })

    // THEN: the plan is accepted and announces the rebuild of items
    expect(plan.exitCode, `dry run: ${plan.stderr}`).toBe(0)
    const lines = plan.stdout.split('\n').map((line) => line.trim())
    const rebuild = lines.findIndex((line) => line.startsWith('would recreate table items '))
    expect(rebuild, `the rebuild line in:\n${plan.stdout}`).toBeGreaterThanOrEqual(0)

    // AND: under it, the one hand-made object that names owner is listed as not recreated
    const skipped = lines.indexOf(
      'not recreated: index items_owner_by_hand, which names the removed column owner'
    )
    expect(skipped, `the skipped index line in:\n${plan.stdout}`).toBeGreaterThan(rebuild)

    // AND: the hand-made objects that do not name owner are not listed as skipped
    expect(plan.stdout).not.toMatch(/not recreated: \w+ items_title_by_hand/)
    expect(plan.stdout).not.toMatch(/not recreated: \w+ items_refuse_forbidden/)

    // AND: the dry run wrote nothing — the index on owner is still there
    const stillThere = await workspace.firstRow(
      `SELECT count(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'items_owner_by_hand'`
    )
    expect(Number(stillThere?.['n']), 'items_owner_by_hand after the dry run').toBe(1)
  } finally {
    await cleanupTempConfigFile(v1Path)
    await cleanupTempConfigFile(v2Path)
    await workspace.dispose()
  }
}

/** A `notes` app; `withSummary` adds a required `summary` field with no default. */
const notesConfig = (flags: { readonly withSummary: boolean }) =>
  JSON.stringify({
    name: 'notes-app',
    tables: [
      {
        id: 1,
        name: 'notes',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text', required: true },
          ...(flags.withSummary
            ? [{ id: 2, name: 'summary', type: 'long-text', required: true }]
            : []),
        ],
        permissions: { read: 'all' },
      },
    ],
  })

/** Whether `notes` has a column named `summary`, on either engine. */
const hasSummaryColumn = async (workspace: MigrateWorkspace): Promise<boolean> => {
  const row = await workspace.firstRow(
    workspace.dialect === 'postgres'
      ? `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'notes' AND column_name = 'summary'`
      : `SELECT count(*) AS n FROM pragma_table_info('notes') WHERE name = 'summary'`
  )
  return Number(row?.['n']) === 1
}

/**
 * CLI-MIGRATE-031, on both engines in turn: adding a `required` field with no
 * `default` to a table that holds a row is refused by the plan AND by the apply,
 * each naming the table, the field and the row count, and the apply changes nothing.
 *
 * Neither engine can apply a bare `ADD COLUMN summary TEXT NOT NULL` over existing
 * rows, and the driver's own message names no row count, so the plan refuses first
 * and says it.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions.
 */
const expectRequiredFieldWithoutDefaultToRefuseThePlanAndTheApply = async (): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    const workspace = await openWorkspace(dialect)
    const v1Path = await createTempConfigFile(notesConfig({ withSummary: false }), 'json')
    const v2Path = await createTempConfigFile(notesConfig({ withSummary: true }), 'json')
    try {
      // GIVEN: a migrated notes table holding one note
      const applied = await captureCliCommand('migrate', [v1Path], { env: workspace.env })
      expect(applied.exitCode, `first migrate (${dialect}): ${applied.stderr}`).toBe(0)
      await workspace.firstRow(`INSERT INTO notes (title) VALUES ('Quarterly review')`)

      // WHEN: the operator dry-runs the edit that adds a required `summary` with no default
      const plan = await captureCliCommand('migrate', [v2Path, '--dry-run'], {
        env: workspace.env,
      })

      // THEN: the plan is refused, naming the table, the field and the row count
      expect(plan.exitCode, `dry run exit (${dialect})`).toBe(1)
      expect(plan.stdout, `dry run closing line (${dialect})`).toMatch(/would be refused/)
      expect(plan.stderr, `dry run names the table (${dialect})`).toMatch(/\bnotes\b/)
      expect(plan.stderr, `dry run names the field (${dialect})`).toMatch(/\bsummary\b/)
      expect(plan.stderr, `dry run names the row count (${dialect})`).toMatch(/\b1 row\b/)

      // WHEN: the operator applies it anyway
      const refused = await captureCliCommand('migrate', [v2Path], { env: workspace.env })

      // THEN: the apply is refused with the same three facts
      expect(refused.exitCode, `apply exit (${dialect})`).toBe(1)
      expect(refused.stderr, `apply names the table (${dialect})`).toMatch(/\bnotes\b/)
      expect(refused.stderr, `apply names the field (${dialect})`).toMatch(/\bsummary\b/)
      expect(refused.stderr, `apply names the row count (${dialect})`).toMatch(/\b1 row\b/)

      // AND: nothing changed — `summary` was not added and the note is kept
      expect(
        await hasSummaryColumn(workspace),
        `summary column after the refusal (${dialect})`
      ).toBe(false)
      const notes = await workspace.firstRow(`SELECT count(*) AS n FROM notes`)
      expect(Number(notes?.['n']), `notes after the refusal (${dialect})`).toBe(1)
    } finally {
      await cleanupTempConfigFile(v1Path)
      await cleanupTempConfigFile(v2Path)
      await workspace.dispose()
    }
  }
}

/**
 * The disk-usage table of GitHub #1109 and #1110: a formula field reads two byte
 * counts, so PostgreSQL stores it as a generated column over them.
 *
 * `usedBytes` and `quotaBytes` are the two counts' field types; `formula` is the
 * text of `used_pct`. Changing that text in the same edit as a type change is what
 * makes the engine rebuild the table instead of altering its columns in place.
 */
const disksConfig = (flags: {
  readonly usedBytes: 'single-line-text' | 'integer' | 'number'
  readonly quotaBytes: 'integer' | 'number'
  readonly formula: string
}) =>
  JSON.stringify({
    name: 'disk-usage',
    tables: [
      {
        id: 1,
        name: 'disks',
        fields: [
          { id: 1, name: 'label', type: 'single-line-text' },
          { id: 2, name: 'used_bytes', type: flags.usedBytes },
          { id: 3, name: 'quota_bytes', type: flags.quotaBytes },
          {
            id: 4,
            name: 'used_pct',
            type: 'formula',
            formula: flags.formula,
            resultType: 'decimal',
          },
        ],
        permissions: { read: 'all' },
      },
    ],
  })

/** A numeric column's value as a number, NULL kept. */
const asNumber = (value: unknown): number | null => (value === null ? null : Number(value))

/** Every disk, in insertion order, with its numbers read as numbers. */
const disksOf = async (
  workspace: MigrateWorkspace
): Promise<
  readonly {
    readonly label: string
    readonly used: string | number | null
    readonly quota: number | null
    readonly pct: number | null
  }[]
> => {
  const row = await workspace.firstRow(
    `SELECT coalesce(json_agg(json_build_object(
       'label', label, 'used', used_bytes, 'quota', quota_bytes, 'pct', used_pct
     ) ORDER BY id), '[]'::json) AS disks FROM disks`
  )
  const disks = (row?.['disks'] ?? []) as readonly Record<string, unknown>[]
  return disks.map((disk) => ({
    label: String(disk['label']),
    used: typeof disk['used'] === 'string' ? disk['used'] : asNumber(disk['used']),
    quota: asNumber(disk['quota']),
    pct: asNumber(disk['pct']),
  }))
}

/** The live `data_type` of a `disks` column on PostgreSQL. */
const disksColumnType = async (
  workspace: MigrateWorkspace,
  column: string
): Promise<string | undefined> => {
  const row = await workspace.firstRow(
    `SELECT data_type FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'disks' AND column_name = '${column}'`
  )
  return row?.['data_type'] as string | undefined
}

/** The SQL statements a `--dry-run` / `--check` plan prints, one per line. */
const plannedStatements = (stdout: string): readonly string[] =>
  stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^(ALTER|CREATE|DROP|INSERT|UPDATE|DELETE)\s/i.test(line))

/**
 * The invoicing table of CLI-MIGRATE-051: a formula reads the expenses,
 * and `note` is the field an edit renames (another name) or removes (undefined).
 */
const invoicesConfig = (
  note: string | undefined,
  rebilled: string,
  /** The note becomes a number while the expenses get a ceiling. */
  retyped = false
) =>
  JSON.stringify({
    name: 'invoicing',
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text' },
          { id: 2, name: 'expenses', type: 'integer', ...(retyped ? { max: 5000 } : {}) },
          ...(note === undefined
            ? []
            : [{ id: 3, name: note, type: retyped ? 'integer' : 'single-line-text' }]),
          { id: 4, name: 'rebilled', type: 'formula', formula: rebilled, resultType: 'number' },
        ],
        permissions: { read: 'all' },
      },
    ],
  })

/**
 * Migrate the invoicing table on one engine, give it one invoice, then hand the
 * edited config to `check` with the workspace.
 */
const withEditedInvoices = async (
  dialect: 'sqlite' | 'postgres',
  edited: string,
  check: (workspace: MigrateWorkspace, editedPath: string) => Promise<void>
): Promise<void> => {
  const workspace = await openWorkspace(dialect)
  const firstPath = await createTempConfigFile(invoicesConfig('note', 'expenses * 2'), 'json')
  const editedPath = await createTempConfigFile(edited, 'json')
  try {
    const applied = await captureCliCommand('migrate', [firstPath], { env: workspace.env })
    expect(applied.exitCode, applied.stderr).toBe(0)
    await workspace.firstRow(
      `INSERT INTO invoices (client, expenses, note) VALUES ('Maison Lefevre', 40, 'Paid by transfer')`
    )
    await check(workspace, editedPath)
  } finally {
    await cleanupTempConfigFile(firstPath)
    await cleanupTempConfigFile(editedPath)
    await workspace.dispose()
  }
}

/** CLI-MIGRATE-051 on one engine: the plan names the rename, and the apply keeps the note. */
const expectRenameBesideAChangedFormulaToBePlannedAndCarried = async (
  dialect: 'sqlite' | 'postgres'
): Promise<void> => {
  await withEditedInvoices(
    dialect,
    invoicesConfig('remark', 'expenses * 3'),
    async (workspace, editedPath) => {
      // WHEN: the operator dry-runs an edit renaming the note beside a changed formula
      const plan = await captureCliCommand('migrate', [editedPath, '--dry-run'], {
        env: workspace.env,
      })

      // THEN: the plan is safe, names the table and says the note is renamed
      expect(plan.exitCode, plan.stderr).toBe(0)
      expect(linesNaming(plan.stdout, 'invoices').length).toBeGreaterThan(0)
      const renames = plan.stdout
        .split('\n')
        .filter((line) => /rename/i.test(line) && /\bnote\b/.test(line) && /\bremark\b/.test(line))
      expect(renames, `the plan names no rename of note:\n${plan.stdout}`).not.toEqual([])

      // AND: the migration it planned carries the note to its new name
      const applied = await captureCliCommand('migrate', [editedPath], { env: workspace.env })
      expect(applied.exitCode, applied.stderr).toBe(0)
      const invoice = await workspace.firstRow('SELECT remark, rebilled FROM invoices')
      expect(invoice?.remark).toBe('Paid by transfer')
      expect(Number(invoice?.rebilled)).toBe(120)
    }
  )
}

/** CLI-MIGRATE-051 on one engine: the plan, the check and the apply refuse the removal alike. */
const expectRemovalBesideAChangedFormulaToBeRefused = (
  dialect: 'sqlite' | 'postgres'
): Promise<void> =>
  withEditedInvoices(
    dialect,
    invoicesConfig(undefined, 'expenses * 3'),
    async (workspace, editedPath) => {
      for (const flags of [['--dry-run'], ['--check'], []]) {
        // WHEN: the operator plans, checks, then applies the removal of the note
        const result = await captureCliCommand('migrate', [editedPath, ...flags], {
          env: workspace.env,
        })

        // THEN: it is refused, naming the table, the field and the way to allow it
        const said = `${result.stdout}\n${result.stderr}`
        expect(result.exitCode, `migrate ${flags.join(' ')}:\n${said}`).toBe(1)
        expect(said).toMatch(/\binvoices\b/)
        expect(said).toMatch(/\bnote\b/)
        expect(said).toContain('allowDestructive')
      }

      // AND: the invoice is as it was
      const invoice = await workspace.firstRow('SELECT note, rebilled FROM invoices')
      expect(invoice?.note).toBe('Paid by transfer')
      expect(Number(invoice?.rebilled)).toBe(80)
    }
  )

/**
 * CLI-MIGRATE-051 on SQLite, where a new ceiling rebuilds the table after its
 * columns changed: the plan refuses the value the new type cannot hold, as the
 * apply does.
 */
const expectLateRebuildRefusalToBePlanned = (): Promise<void> =>
  withEditedInvoices(
    'sqlite',
    invoicesConfig('remark', 'expenses * 2', true),
    async (workspace, editedPath) => {
      for (const flags of [['--dry-run'], ['--check'], []]) {
        // WHEN: the operator plans, checks, then applies a note renamed and
        // turned into a number beside the new ceiling
        const result = await captureCliCommand('migrate', [editedPath, ...flags], {
          env: workspace.env,
        })

        // THEN: it is refused each time, naming the table and the renamed field
        const said = `${result.stdout}\n${result.stderr}`
        expect(result.exitCode, `migrate ${flags.join(' ')}:\n${said}`).toBe(1)
        expect(said).toMatch(/\binvoices\b/)
        expect(said).toMatch(/\b(note|remark)\b/)
      }

      // AND: the note is as it was
      const invoice = await workspace.firstRow('SELECT note FROM invoices')
      expect(invoice?.note).toBe('Paid by transfer')
    }
  )

/**
 * A disk-usage table whose formula reads two integer byte counts, both changed to `number`
 * (CLI-MIGRATE-043): `--check` calls it safe, and `migrate` keeps every value and
 * recomputes the formula.
 */
/** What CLI-MIGRATE-048 reaches: the request, a server boot, an admin, and SQL on the boot's database. */
type CommentFilesDropFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'executeQuery'
> & { readonly request: APIRequestContext }

/**
 * CLI-MIGRATE-048, on SQLite then PostgreSQL: dropping a table whose comments
 * carry files removes those comments, their file rows, catalogue entries and
 * bytes, and leaves a declared table's comment files whole.
 */
const expectDroppedTableCommentFilesRemoved = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  executeQuery,
}: CommentFilesDropFixtures): Promise<void> => {
  const count = async (sql: string): Promise<number> =>
    Number((await executeQuery(sql)).rows[0]?.['n'])
  for (const dialect of ['sqlite', 'postgres'] as const) {
    const sys = (name: string) => (dialect === 'sqlite' ? `system_${name}` : `system.${name}`)
    // GIVEN: a buying desk whose files live in a local folder, with live
    // quotes and an archive of past ones; Odile comments on one of each,
    // attaching a file to each comment
    const directory = await mkdtemp(join(tmpdir(), 'sovrium-migrate-comment-files-'))
    const storage = { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: directory }
    try {
      const app = await startServerWithSchema(quoteCommentsApp(true), {
        env: storage,
        databaseEngine: dialect,
        ...(dialect === 'postgres' ? { freshDatabase: true } : {}),
      })
      await createAuthenticatedAdmin()
      for (const table of ['quotes', 'quotes_archive']) {
        const created = await request.post(`/api/tables/${table}/records`, {
          data: { fields: { supplier: `Ravel (${table})` } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const posted = await request.post(`/api/tables/${table}/records/1/comments`, {
          multipart: {
            content: `Signed quote for ${table}`,
            files: {
              name: `${table}-signed.pdf`,
              mimeType: 'application/pdf',
              buffer: Buffer.from(`%PDF-1.4\n% ${table}\n%%EOF\n`),
            },
          },
        })
        expect(posted.status(), await posted.text()).toBe(201)
      }
      const keyOf = async (name: string): Promise<string> =>
        String(
          (
            await executeQuery(
              `SELECT storage_key AS k FROM ${sys('record_comment_attachments')} WHERE name = '${name}'`
            )
          ).rows[0]?.['k']
        )
      const archived = await keyOf('quotes_archive-signed.pdf')
      const live = await keyOf('quotes-signed.pdf')
      // Positive control: both files are stored, as bytes and in the catalogue
      expect(existsSync(join(directory, archived)), dialect).toBe(true)
      expect(existsSync(join(directory, live)), dialect).toBe(true)

      // WHEN: the operator removes the archive from the config and applies
      // it with the one-shot consent
      const removedPath = await createTempConfigFile(
        JSON.stringify(quoteCommentsApp(false)),
        'json'
      )
      const applied = await captureCliCommand('migrate', [removedPath, '--allow-destructive'], {
        env: {
          ...migrateEnv(app.databaseUrl ?? ''),
          ...storage,
          ...(app.dataDir === undefined ? {} : { SOVRIUM_DATA_DIR: app.dataDir }),
        },
      })
      await cleanupTempConfigFile(removedPath)

      // THEN: the drop completes
      expect(applied.exitCode, `${dialect}: ${applied.stdout}\n${applied.stderr}`).toBe(0)

      // AND: the archive's comment, its file row, its catalogue entry and
      // its bytes are all gone
      expect(
        await count(
          `SELECT count(*) AS n FROM ${sys('record_comments')} WHERE table_id IN ('2', 'quotes_archive')`
        ),
        dialect
      ).toBe(0)
      expect(
        await count(
          `SELECT count(*) AS n FROM ${sys('record_comment_attachments')} WHERE name = 'quotes_archive-signed.pdf'`
        ),
        dialect
      ).toBe(0)
      expect(
        await count(
          `SELECT count(*) AS n FROM ${sys('file_storage_metadata')} WHERE filename = 'quotes_archive-signed.pdf'`
        ),
        dialect
      ).toBe(0)
      expect(existsSync(join(directory, archived)), dialect).toBe(false)

      // AND: the live quote's comment and its file stay whole
      expect(
        await count(
          `SELECT count(*) AS n FROM ${sys('record_comment_attachments')} WHERE name = 'quotes-signed.pdf'`
        ),
        dialect
      ).toBe(1)
      expect(existsSync(join(directory, live)), dialect).toBe(true)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
}

const expectFormulaReadFieldToBecomeNumber = async (): Promise<void> => {
  const workspace = await openWorkspace('postgres')
  const formula = 'used_bytes * 100 / quota_bytes'
  const v1Path = await createTempConfigFile(
    disksConfig({ usedBytes: 'integer', quotaBytes: 'integer', formula }),
    'json'
  )
  const v2Path = await createTempConfigFile(
    disksConfig({ usedBytes: 'number', quotaBytes: 'number', formula }),
    'json'
  )
  try {
    // GIVEN: a migrated disks table whose formula reads two integer byte
    // counts, holding two disks a quarter full
    const applied = await captureCliCommand('migrate', [v1Path], { env: workspace.env })
    expect(applied.exitCode, applied.stderr).toBe(0)
    await workspace.firstRow(
      `INSERT INTO disks (label, used_bytes, quota_bytes)
       VALUES ('system volume', 50, 200), ('backup volume', 10, 40)`
    )

    // WHEN: the operator pre-flights the edit that makes both counts `number`
    const check = await captureCliCommand('migrate', [v2Path, '--check'], {
      env: workspace.env,
    })

    // THEN: the change is named and judged safe: it is lossless
    expect(linesNaming(check.stdout, 'disks').length).toBeGreaterThan(0)
    expect(check.exitCode, check.stderr).toBe(0)

    // WHEN: the operator applies it
    const migrated = await captureCliCommand('migrate', [v2Path], { env: workspace.env })

    // THEN: the apply succeeds, as the check promised
    expect(migrated.exitCode, migrated.stderr).toBe(0)

    // AND: both columns took the new type
    expect(await disksColumnType(workspace, 'used_bytes')).toBe('numeric')
    expect(await disksColumnType(workspace, 'quota_bytes')).toBe('numeric')

    // AND: every value is kept and the formula is recomputed from them
    expect(await disksOf(workspace)).toEqual([
      { label: 'system volume', used: 50, quota: 200, pct: 25 },
      { label: 'backup volume', used: 10, quota: 40, pct: 25 },
    ])
  } finally {
    await cleanupTempConfigFile(v1Path)
    await cleanupTempConfigFile(v2Path)
    await workspace.dispose()
  }
}

/**
 * The same edit dry-run (CLI-MIGRATE-044): every statement the plan prints runs on the
 * database as it stands, tried in a transaction that is rolled back.
 */
const expectDryRunStatementsToRunOnTheDatabase = async (): Promise<void> => {
  const workspace = await openWorkspace('postgres')
  const formula = 'used_bytes * 100 / quota_bytes'
  const v1Path = await createTempConfigFile(
    disksConfig({ usedBytes: 'integer', quotaBytes: 'integer', formula }),
    'json'
  )
  const v2Path = await createTempConfigFile(
    disksConfig({ usedBytes: 'number', quotaBytes: 'number', formula }),
    'json'
  )
  try {
    // GIVEN: the migrated, populated disks table of CLI-MIGRATE-043
    const applied = await captureCliCommand('migrate', [v1Path], { env: workspace.env })
    expect(applied.exitCode, applied.stderr).toBe(0)
    await workspace.firstRow(
      `INSERT INTO disks (label, used_bytes, quota_bytes)
       VALUES ('system volume', 50, 200), ('backup volume', 10, 40)`
    )

    // WHEN: the operator dry-runs the edit that makes both counts `number`
    const plan = await captureCliCommand('migrate', [v2Path, '--dry-run'], {
      env: workspace.env,
    })

    // THEN: the plan names the table, either with its statements or as a
    // rebuild it says it cannot render ahead of time
    expect(plan.exitCode, plan.stderr).toBe(0)
    const statements = plannedStatements(plan.stdout)
    const rebuilds = linesNaming(plan.stdout, 'disks').some((line) =>
      /would recreate table/i.test(line)
    )
    expect(
      statements.length > 0 || rebuilds,
      `plan names no change to disks:\n${plan.stdout}`
    ).toBe(true)

    // AND: every statement it prints runs on this database as it stands.
    // They run inside a transaction that is rolled back, so the database
    // the next assertion reads is the one the plan was made for.
    const refusal =
      statements.length === 0
        ? undefined
        : await workspace
            .firstRow(
              `BEGIN; ${statements.map((s) => s.replace(/;\s*$/, '')).join('; ')}; ROLLBACK`
            )
            .then(
              () => undefined,
              (error: unknown) => (error instanceof Error ? error.message : String(error))
            )
    expect(refusal, `PostgreSQL refused a planned statement:\n${statements.join('\n')}`).toBe(
      undefined
    )

    // AND: the dry run and the trial wrote nothing: both counts are still integers
    expect(await disksColumnType(workspace, 'used_bytes')).toBe('integer')
  } finally {
    await cleanupTempConfigFile(v1Path)
    await cleanupTempConfigFile(v2Path)
    await workspace.dispose()
  }
}

/**
 * A rebuild that makes a free-text field an integer over a value written in words
 * (CLI-MIGRATE-045): `--check`, `--dry-run` and `migrate` all refuse, naming the table and
 * the field, and every value is kept.
 */
const expectUnconvertibleRebuildToRefuseThePlanAndTheApply = async (): Promise<void> => {
  const workspace = await openWorkspace('postgres')
  const v1Path = await createTempConfigFile(
    disksConfig({
      usedBytes: 'single-line-text',
      quotaBytes: 'integer',
      formula: 'quota_bytes / 4',
    }),
    'json'
  )
  // The formula's text changes too: that is what turns the edit into a rebuild
  const v2Path = await createTempConfigFile(
    disksConfig({ usedBytes: 'integer', quotaBytes: 'integer', formula: '(quota_bytes / 4)' }),
    'json'
  )
  try {
    // GIVEN: a migrated disks table whose `used_bytes` is free text, one disk
    // recorded as a number and one in words
    const applied = await captureCliCommand('migrate', [v1Path], { env: workspace.env })
    expect(applied.exitCode, applied.stderr).toBe(0)
    await workspace.firstRow(
      `INSERT INTO disks (label, used_bytes, quota_bytes)
       VALUES ('system volume', '50', 200), ('backup volume', 'about fifty', 40)`
    )

    for (const mode of ['--check', '--dry-run'] as const) {
      // WHEN: the operator pre-flights the edit that makes `used_bytes` an integer
      const plan = await captureCliCommand('migrate', [v2Path, mode], {
        env: workspace.env,
      })
      const output = `${plan.stdout}\n${plan.stderr}`

      // THEN: the plan is refused, never called safe
      expect(plan.exitCode, `${mode} exit`).toBe(1)
      expect(plan.stdout, `${mode} verdict`).not.toMatch(/Safe to migrate/)

      // AND: it names what the operator must clean or revert
      expect(output, `${mode} names the table`).toMatch(/\bdisks\b/)
      expect(output, `${mode} names the field`).toMatch(/\bused_bytes\b/)
      expect(output, `${mode} names the value`).toMatch(/about fifty/)
    }

    // WHEN: the operator applies it anyway
    const refused = await captureCliCommand('migrate', [v2Path], { env: workspace.env })

    // THEN: the apply is refused, naming the table and the field
    expect(refused.exitCode, 'apply exit').toBe(1)
    expect(refused.stderr).toMatch(/\bdisks\b/)
    expect(refused.stderr).toMatch(/\bused_bytes\b/)

    // AND: nothing changed: the column is still text and every value is kept
    expect(await disksColumnType(workspace, 'used_bytes')).not.toBe('integer')
    expect((await disksOf(workspace)).map((disk) => disk.used)).toEqual(['50', 'about fifty'])
  } finally {
    await cleanupTempConfigFile(v1Path)
    await cleanupTempConfigFile(v2Path)
    await workspace.dispose()
  }
}

/**
 * A short-text field holding only whole numbers changed to `integer` (CLI-MIGRATE-046):
 * `--check` calls it safe, and `migrate` converts every value.
 */
const expectWholeNumberTextToBecomeInteger = async (): Promise<void> => {
  const workspace = await openWorkspace('postgres')
  // The formula is unchanged and reads only `quota_bytes`: the type change
  // is an in-place ALTER, not a rebuild
  const formula = 'quota_bytes / 4'
  const v1Path = await createTempConfigFile(
    disksConfig({ usedBytes: 'single-line-text', quotaBytes: 'integer', formula }),
    'json'
  )
  const v2Path = await createTempConfigFile(
    disksConfig({ usedBytes: 'integer', quotaBytes: 'integer', formula }),
    'json'
  )
  try {
    // GIVEN: a migrated disks table whose `used_bytes` is free text, every
    // disk's value written as a whole number (one with a leading sign and
    // spaces, which PostgreSQL's integer input accepts)
    const applied = await captureCliCommand('migrate', [v1Path], { env: workspace.env })
    expect(applied.exitCode, applied.stderr).toBe(0)
    await workspace.firstRow(
      `INSERT INTO disks (label, used_bytes, quota_bytes)
       VALUES ('system volume', '50', 200), ('backup volume', ' +12 ', 40)`
    )

    // WHEN: the operator pre-flights the edit that makes `used_bytes` an integer
    const check = await captureCliCommand('migrate', [v2Path, '--check'], {
      env: workspace.env,
    })

    // THEN: the change is named and judged safe: every value converts
    expect(linesNaming(check.stdout, 'disks').length).toBeGreaterThan(0)
    expect(check.exitCode, check.stderr).toBe(0)

    // WHEN: the operator applies it
    const migrated = await captureCliCommand('migrate', [v2Path], { env: workspace.env })

    // THEN: the apply succeeds, as the check promised
    expect(migrated.exitCode, migrated.stderr).toBe(0)

    // AND: the column is an integer and every value was converted
    expect(await disksColumnType(workspace, 'used_bytes')).toBe('integer')
    expect((await disksOf(workspace)).map((disk) => disk.used)).toEqual([50, 12])
  } finally {
    await cleanupTempConfigFile(v1Path)
    await cleanupTempConfigFile(v2Path)
    await workspace.dispose()
  }
}

/**
 * An in-place type change over a value it cannot survive (CLI-MIGRATE-047): the
 * formula is unchanged and reads only `quota_bytes`, so nothing calls for a rebuild.
 * `--check`, `--dry-run` and `migrate` all refuse, naming the table and the field,
 * and every value is kept. The apply's refusal names the field as well as the
 * driver's own wording: `invalid input syntax for type integer` names neither.
 */
const expectUnconvertibleInPlaceChangeToRefuseThePlanAndTheApply = async (): Promise<void> => {
  const workspace = await openWorkspace('postgres')
  const formula = 'quota_bytes / 4'
  const v1Path = await createTempConfigFile(
    disksConfig({ usedBytes: 'single-line-text', quotaBytes: 'integer', formula }),
    'json'
  )
  const v2Path = await createTempConfigFile(
    disksConfig({ usedBytes: 'integer', quotaBytes: 'integer', formula }),
    'json'
  )
  try {
    // GIVEN: a migrated disks table whose `used_bytes` is free text, one disk
    // recorded as a number and one in words
    const applied = await captureCliCommand('migrate', [v1Path], { env: workspace.env })
    expect(applied.exitCode, applied.stderr).toBe(0)
    await workspace.firstRow(
      `INSERT INTO disks (label, used_bytes, quota_bytes)
       VALUES ('system volume', '50', 200), ('backup volume', 'about fifty', 40)`
    )

    for (const mode of ['--check', '--dry-run'] as const) {
      // WHEN: the operator pre-flights the edit that makes `used_bytes` an integer
      const plan = await captureCliCommand('migrate', [v2Path, mode], {
        env: workspace.env,
      })
      const output = `${plan.stdout}\n${plan.stderr}`

      // THEN: the plan is refused, never called safe, naming what to clean or revert
      expect(plan.exitCode, `${mode} exit`).toBe(1)
      expect(plan.stdout, `${mode} verdict`).not.toMatch(/Safe to migrate/)
      expect(output, `${mode} names the table`).toMatch(/\bdisks\b/)
      expect(output, `${mode} names the field`).toMatch(/\bused_bytes\b/)
      expect(output, `${mode} names the value`).toMatch(/about fifty/)
    }

    // WHEN: the operator applies it anyway
    const refused = await captureCliCommand('migrate', [v2Path], { env: workspace.env })

    // THEN: the apply is refused, naming the table and the field
    expect(refused.exitCode, 'apply exit').toBe(1)
    expect(refused.stderr, 'apply names the table').toMatch(/\bdisks\b/)
    expect(refused.stderr, 'apply names the field').toMatch(/\bused_bytes\b/)

    // AND: nothing changed: the column is still text and every value is kept
    expect(await disksColumnType(workspace, 'used_bytes')).not.toBe('integer')
    expect((await disksOf(workspace)).map((disk) => disk.used)).toEqual(['50', 'about fifty'])
  } finally {
    await cleanupTempConfigFile(v1Path)
    await cleanupTempConfigFile(v2Path)
    await workspace.dispose()
  }
}

test.describe('US-CLI-MIGRATE-COMMAND: Migrate a database without booting the application', () => {
  test(
    'CLI-MIGRATE-001: should apply every pending migration to a database left at the previous release baseline and exit 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Postgres database at the exact schema the previous release shipped.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')

      try {
        expect(await appliedMigrationCount(databaseUrl)).toBe(migrationCount(RELEASED_BASELINE_PG))

        // WHEN: the operator runs the standalone migrate command against it.
        const { exitCode, stdout } = await captureCliCommand('migrate', [configPath], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: it succeeds and the database carries every migration the current build
        // ships — the end state running the migrations by hand would produce.
        expect(exitCode).toBe(0)
        expect(await appliedMigrationCount(databaseUrl)).toBe(migrationCount(CURRENT_MIGRATIONS_PG))

        // AND: it reports what it did, so the operator can tell "migrated" from
        // "silently did nothing" — a run that left the migration set untouched must
        // never look like one that drained it.
        expect(stdout).toMatch(/migrat/i)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-002: should be idempotent — a second run over an already-current database exits 0 and applies nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a database the migrate command has already brought fully forward.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')

      try {
        const first = await captureCliCommand('migrate', [configPath], {
          env: migrateEnv(databaseUrl),
        })
        expect(first.exitCode).toBe(0)
        const afterFirst = await appliedMigrationCount(databaseUrl)
        expect(afterFirst).toBe(migrationCount(CURRENT_MIGRATIONS_PG))

        // WHEN: it runs again — what a platform does on every redeploy once a
        // `postdeploy` hook is wired to it.
        const second = await captureCliCommand('migrate', [configPath], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: it succeeds and changes nothing. A redeploy hook that failed on a
        // no-op would block every deploy after the first.
        expect(second.exitCode).toBe(0)
        expect(await appliedMigrationCount(databaseUrl)).toBe(afterFirst)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-003: should migrate with DATABASE_URL alone, because it constructs no application runtime',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a previous-release baseline with an auth-configured app, the pair
      // whose boot needs a schema the database does not have yet.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')

      try {
        // WHEN: migrate runs with DATABASE_URL and NOTHING else — no AUTH_SECRET,
        // no BASE_URL. Those are the inputs the application runtime needs; a
        // command that builds the auth instance cannot get through this.
        //
        // `clearEnv` is what makes that claim true rather than merely written.
        // captureCliCommand's default spreads `process.env`, so an `env` entry ADDS a
        // variable and can never remove one: passing `{ DATABASE_URL }` alone leaves
        // any AUTH_SECRET already exported in the runner's shell visible to the child.
        // This spec is DEC-100's stated behavioural pin, so it must not rest on an
        // ambient condition. With `clearEnv` the child sees PATH/HOME/TMPDIR and this
        // map, so their absence is provable.
        const { exitCode } = await captureCliCommand('migrate', [configPath], {
          clearEnv: true,
          env: { DATABASE_URL: databaseUrl },
        })

        // THEN: it succeeds and the migration set is drained. This is the recovery
        // guarantee stated as a behaviour: migrating touches only the Drizzle migration
        // set — it constructs no auth instance, starts no server and binds no port — so
        // it stays available on exactly the databases where booting is not. Building
        // the app layer here would hit the same missing relation the boot does.
        expect(exitCode).toBe(0)
        expect(await appliedMigrationCount(databaseUrl)).toBe(migrationCount(CURRENT_MIGRATIONS_PG))
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-004: should also bring app.tables[] forward — user tables from the config exist after the run',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a previous-release database and a config declaring a `notes` table.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')

      try {
        // The positive control for the assertion below: `notes` is a config table, so
        // nothing in the baseline migration set creates it. Without this, "the table exists
        // afterwards" could be satisfied by a table that was already there.
        expect(await baselineRelationExists(databaseUrl, 'public.notes')).toBe(false)

        // WHEN: the operator migrates.
        const { exitCode } = await captureCliCommand('migrate', [configPath], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: BOTH machines ran. The migration set drained AND the operator's own table
        // exists — so `sovrium start` afterwards has no schema work left to do inside
        // the web process, which is the coupling this command exists to break.
        expect(exitCode).toBe(0)
        expect(await appliedMigrationCount(databaseUrl)).toBe(migrationCount(CURRENT_MIGRATIONS_PG))
        expect(await baselineRelationExists(databaseUrl, 'public.notes')).toBe(true)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    "CLI-MIGRATE-005: should apply the migration set before the dynamic tables, so a type: 'user' field's FK into auth.user resolves",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an EMPTY database — a fresh install, nothing applied. This is the only
      // state in which the ordering is observable: on a released baseline `auth.user`
      // already exists, so the dynamic DDL would succeed in either order and an
      // ordering assertion made there would prove nothing.
      const databaseUrl = await createEmptyDatabase()
      const configPath = await createTempConfigFile(USER_FK_CONFIG, 'json')

      try {
        // The positive control: `auth.user` is genuinely absent, so the foreign key
        // asserted below cannot pre-exist and cannot be created out of order.
        expect(await baselineRelationExists(databaseUrl, 'auth.user')).toBe(false)

        // WHEN: the operator migrates.
        const { exitCode } = await captureCliCommand('migrate', [configPath], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: the FK from `tasks.assignee` into `auth.user` exists. That constraint
        // is the ordering evidence — `CREATE TABLE tasks (... REFERENCES auth.user(id))`
        // fails outright if the dynamic DDL runs before the migration set has built the auth
        // schema, so its presence is only possible in the correct order.
        expect(exitCode).toBe(0)
        expect(await appliedMigrationCount(databaseUrl)).toBe(migrationCount(CURRENT_MIGRATIONS_PG))
        expect(await hasUserForeignKey(databaseUrl, 'tasks')).toBe(true)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-006: --dry-run should name each pending migration by folder name and leave the applied count unchanged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a previous-release database with a known set of pending migrations,
      // derived from the two trees rather than hardcoded — appending a migration is the
      // normal way to evolve the schema and must not break this spec.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')
      const pending = pendingNames()

      try {
        // Guards the loop below against becoming vacuous if the two trees ever
        // converge: with an empty `pending`, every assertion inside it is skipped.
        expect(pending.length).toBeGreaterThan(0)
        const before = await appliedMigrationCount(databaseUrl)

        // WHEN: the operator asks what would change.
        const { exitCode, stdout } = await captureCliCommand('migrate', [configPath, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: every pending migration is named — an operator deciding whether to open
        // a maintenance window needs the list, not a count. The expected strings are
        // FOLDER names (`20260830063526_perpetual_karma`), which is both what drizzle
        // records in `__drizzle_migrations.name` and what the command prints, so the
        // assertion needs no translation step between the two.
        expect(exitCode).toBe(0)
        for (const name of pending) {
          expect(stdout).toContain(name)
        }

        // AND: nothing was written. This read-back is the ONLY thing that proves it;
        // a `[dry-run] no changes written` line in stdout is the command's own claim
        // about itself.
        expect(await appliedMigrationCount(databaseUrl)).toBe(before)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-007: --dry-run should report the dynamic-table DDL it would run and create no table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a previous-release database and a config declaring a `notes` table that
      // does not exist yet.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')

      try {
        expect(await baselineRelationExists(databaseUrl, 'public.notes')).toBe(false)

        // WHEN: the operator dry-runs.
        const { exitCode, stdout } = await captureCliCommand('migrate', [configPath, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: the dynamic half is reported too, not just the migration set. Layer B is
        // simulated by read-only introspection — `getExistingColumns` runs outside a
        // write transaction because `TransactionLike` is a one-method structural
        // interface — so the report costs no locks.
        expect(exitCode).toBe(0)
        expect(stdout).toContain('notes')

        // AND: the table was NOT created. A dry run that takes write locks or creates
        // objects is not a dry run.
        expect(await baselineRelationExists(databaseUrl, 'public.notes')).toBe(false)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-008: --dry-run over an already-current database should report nothing pending and exit 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a database the migrate command has already brought fully forward — what
      // a platform sees on the second and every later deploy.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')

      try {
        const applied = await captureCliCommand('migrate', [configPath], {
          env: migrateEnv(databaseUrl),
        })
        expect(applied.exitCode).toBe(0)
        const before = await appliedMigrationCount(databaseUrl)
        expect(before).toBe(migrationCount(CURRENT_MIGRATIONS_PG))

        // WHEN: the operator dry-runs the current database.
        const { exitCode, stdout } = await captureCliCommand('migrate', [configPath, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: it says so positively rather than printing an empty report — "nothing
        // pending" and "the command produced no output" must be distinguishable.
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(/no pending|nothing to (apply|migrate)|up to date/i)

        // AND: none of the names -006 saw printed over a stale database appear here. The
        // assertion is meaningful only because -006 proves those same names DO appear
        // when they are genuinely pending.
        for (const name of pendingNames()) {
          expect(stdout).not.toContain(name)
        }

        expect(await appliedMigrationCount(databaseUrl)).toBe(before)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-018: --dry-run should not plan statements against a lookup-backed table that the migration would never run',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a database whose `correspondances` table carries a `lookup` field, so
      // the engine stores its rows in `correspondances_base` behind a
      // `correspondances` VIEW. A second config adds one more lookup through the
      // same relationship.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')
      const secondConfigPath = await createTempConfigFile(LOOKUP_SECOND_CONFIG, 'json')

      try {
        await captureCliCommand('migrate', [configPath], { env: migrateEnv(databaseUrl) })

        // WHEN: the operator dry-runs the second config to decide whether the change
        // needs a maintenance window.
        const { exitCode, stdout } = await captureCliCommand(
          'migrate',
          [secondConfigPath, '--dry-run'],
          { env: migrateEnv(databaseUrl) }
        )
        expect(exitCode).toBe(0)

        // THEN: it does not claim it would ALTER the view. `correspondances` is a VIEW,
        // and `ALTER TABLE` against it is not a statement any engine accepts.
        expect(stdout).not.toMatch(/ALTER TABLE correspondances ADD COLUMN/)

        // AND: it plans no physical column for a computed field. `name_target` and
        // `programme_name` are `lookup` fields: the view body produces them, and they
        // must never become stored columns, on the view or on the base table.
        expect(stdout).not.toMatch(/ADD COLUMN (name_target|programme_name)/)

        // AND: it plans nothing against the physical table. A second lookup changes
        // NOTHING about `correspondances_base` — no column is added, dropped or
        // retyped there — so no alter and no rebuild of it may appear.
        expect(stdout).not.toMatch(/would (alter|recreate) table correspondances_base/)

        // AND: it names the one thing that does change: the view is rebuilt with the
        // new lookup column. The correct plan is `correspondances_base` unchanged plus
        // `would rebuild view correspondances`.
        expect(stdout).toMatch(/would rebuild view correspondances/)
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(secondConfigPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-026: --dry-run should list the view rebuild an engine upgrade performs on an unchanged config',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a database migrated with a lookup-backed table, whose installed view
      // is not the one this version writes, while the config and its checksum are
      // unchanged — the state an engine upgrade leaves behind.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')

      try {
        await captureCliCommand('migrate', [configPath], { env: migrateEnv(databaseUrl) })
        const current = await captureCliCommand('migrate', [configPath, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })
        expect(current.stdout).not.toMatch(/would rebuild view correspondances/)
        await installOlderLookupView(databaseUrl)

        // WHEN: the operator dry-runs the unchanged config
        const { exitCode, stdout } = await captureCliCommand('migrate', [configPath, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: the plan names the rebuild the real run performs
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(/would rebuild view correspondances/)

        // AND: once migrated, the plan has nothing left to rebuild
        await captureCliCommand('migrate', [configPath], { env: migrateEnv(databaseUrl) })
        const after = await captureCliCommand('migrate', [configPath, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })
        expect(after.stdout).not.toMatch(/would rebuild view correspondances/)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-027: --dry-run should name the unique constraint or index it would create for an added field and for a field turned unique, on both engines',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a migrated, populated members directory, on each engine in turn
      // WHEN: the operator dry-runs an edit adding a unique phone and making email unique
      // THEN: the plan names a unique constraint or index for each, writes nothing, and
      // names neither once the edit is applied
      await expectDryRunToListTheUniqueConstraints()
    }
  )

  test(
    'CLI-MIGRATE-028: --dry-run and migrate should both refuse to turn unique on over duplicate values, naming the table, the field and a duplicated value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two members share an email, on each engine in turn
      // WHEN: the operator dry-runs, then applies, the edit that makes email unique
      // THEN: both exit 1 naming members, email and the duplicated value, and nothing changes
      await expectDuplicatesToRefuseThePlanAndTheApply()
    }
  )

  test(
    'CLI-MIGRATE-029: --dry-run of a field drop that rebuilds a SQLite table should list each hand-made index or trigger it will not recreate because it names the removed column',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a migrated SQLite tracker carrying hand-made indexes on title and owner
      // and a hand-made trigger that does not name owner
      // WHEN: the operator dry-runs the edit that removes the owner field
      // THEN: under the rebuild line, the index on owner is listed as not recreated,
      // the other two are not, and nothing is written
      await expectDryRunToNameTheHandMadeObjectsItWillNotRecreate()
    }
  )

  test(
    'CLI-MIGRATE-030: --check should name the migrations by something that outlives the run: the checkout folder from source, and the binary itself from the compiled binary, never the temporary folder it unpacked them into',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app on a fresh SQLite database
      // WHEN: the operator runs `sovrium migrate --check`
      // THEN: the dialect line is unchanged, and the migrations line names the
      // checkout's folder (from source) or reads "embedded in this binary"
      // (compiled), never a temporary folder removed when the run ends
      await expectMigrationsLineToNameWhatOutlivesTheRun()
    }
  )

  test(
    'CLI-MIGRATE-031: --dry-run and migrate should both refuse to add a required field with no default to a populated table, naming the table, the field and the row count',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a notes table holding one note, on each engine in turn
      // WHEN: the operator dry-runs, then applies, the edit that adds a required summary with no default
      // THEN: both exit 1 naming notes, summary and "1 row", and nothing changes
      await expectRequiredFieldWithoutDefaultToRefuseThePlanAndTheApply()
    }
  )

  test(
    'CLI-MIGRATE-019: --dry-run over a config that removes a populated table should print the real DROP TABLE and exit 1 with the refusal',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a migrated database whose `archived_campaigns` table holds three rows
      // and is referenced by nothing, and a new config that no longer declares it.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(LOOKUP_WITH_ARCHIVE_CONFIG, 'json')
      const removedPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')

      try {
        await captureCliCommand('migrate', [configPath], { env: migrateEnv(databaseUrl) })
        await seedLookupAndArchiveRows(databaseUrl)

        // WHEN: the operator dry-runs the new config.
        const { exitCode, stdout, stderr } = await captureCliCommand(
          'migrate',
          [removedPath, '--dry-run'],
          { env: migrateEnv(databaseUrl) }
        )

        // THEN: the plan shows the statement that would really run — the report
        // exists so the operator never meets a DROP they were not shown — with the
        // row count beside it.
        expect(stdout).toMatch(/would drop table archived_campaigns \(3 rows\)/)
        expect(stdout).toMatch(/DROP TABLE archived_campaigns/)

        // AND: the plan is refused, on stderr and with exit 1, naming the table, the
        // rows it holds and the one-shot consent that would apply it.
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/archived_campaigns/)
        expect(stderr).toMatch(/3 rows/)
        expect(stderr).toMatch(/--allow-destructive/)

        // A removed table is no longer among the CONFIG tables, so the plan must read
        // the database to name it: a dry run exiting 0 here would hide a plan that
        // destroys three rows.

        // AND: a dry run wrote nothing.
        expect(await rowCount(databaseUrl, 'archived_campaigns')).toBe(3)
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(removedPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-020: migrate should refuse to drop a populated table unless run with --allow-destructive, and then apply only that drop',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the same database — three rows in `archived_campaigns`, two in the
      // view-backed `correspondances`, one in `programmes` — and the new config.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(LOOKUP_WITH_ARCHIVE_CONFIG, 'json')
      const removedPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')

      try {
        await captureCliCommand('migrate', [configPath], { env: migrateEnv(databaseUrl) })
        await seedLookupAndArchiveRows(databaseUrl)

        // WHEN: the operator applies the new config WITHOUT the flag.
        const refused = await captureCliCommand('migrate', [removedPath], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: it refuses and the rows are intact.
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toMatch(/archived_campaigns/)
        expect(await rowCount(databaseUrl, 'archived_campaigns')).toBe(3)

        // WHEN: the operator repeats it with the one-shot consent.
        const applied = await captureCliCommand('migrate', [removedPath, '--allow-destructive'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: it succeeds, the table is gone, and every other table keeps its rows —
        // the consent covers the drop that was shown, not the rest of the database.
        expect(applied.exitCode).toBe(0)
        expect(await baselineRelationExists(databaseUrl, 'public.archived_campaigns')).toBe(false)
        expect(await rowCount(databaseUrl, 'programmes')).toBe(1)
        expect(await rowCount(databaseUrl, 'correspondances')).toBe(2)
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(removedPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-021: --check should exit 1 naming the table when the plan would drop a populated table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the same database and the config that no longer declares
      // `archived_campaigns`.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(LOOKUP_WITH_ARCHIVE_CONFIG, 'json')
      const removedPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')

      try {
        await captureCliCommand('migrate', [configPath], { env: migrateEnv(databaseUrl) })
        await seedLookupAndArchiveRows(databaseUrl)

        // WHEN: the operator asks whether the upgrade is safe to attempt.
        const { exitCode, stdout, stderr } = await captureCliCommand(
          'migrate',
          [removedPath, '--check'],
          { env: migrateEnv(databaseUrl) }
        )

        // THEN: it is not safe — a boot would refuse — so `--check` says so with exit
        // 1 and names the table and its rows.
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/archived_campaigns/)
        expect(stderr).toMatch(/3 rows/)
        expect(stdout).not.toMatch(/Safe to migrate|at the current schema/)

        // AND: it wrote nothing.
        expect(await rowCount(databaseUrl, 'archived_campaigns')).toBe(3)
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(removedPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-022: --dry-run of an edit to an unrelated plain table should plan nothing against a lookup-backed table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the lookup app, migrated, with rows in the view-backed
      // `correspondances`. The new config adds one column to `programmes` and leaves
      // `correspondances` byte-identical.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')
      const editedPath = await createTempConfigFile(LOOKUP_UNRELATED_EDIT_CONFIG, 'json')

      try {
        await captureCliCommand('migrate', [configPath], { env: migrateEnv(databaseUrl) })
        await queryBaseline(
          databaseUrl,
          `INSERT INTO programmes (nom_registre) VALUES ('Reliure Fine')`
        )
        await queryBaseline(
          databaseUrl,
          `INSERT INTO correspondances (label, programme) VALUES ('ACADEMIC', 1), ('EXECUTIVE', 1)`
        )

        // WHEN: the operator dry-runs it.
        const { exitCode, stdout } = await captureCliCommand('migrate', [editedPath, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })
        expect(exitCode).toBe(0)

        // THEN (positive control): the real change is planned, so the report is not
        // silent for some unrelated reason.
        expect(stdout).toMatch(/would alter table programmes/)
        expect(stdout).toMatch(/ADD COLUMN unrelated_note/)

        // AND: nothing is planned against `correspondances_base` — no ALTER, no
        // rebuild; a line naming it may only say it is unchanged. Rebuilding the VIEW
        // is allowed: it is DDL on the view, not on the rows.
        expect(
          linesNaming(stdout, 'correspondances_base').every((line) => /unchanged/.test(line))
        ).toBe(true)
        expect(stdout).not.toMatch(/ALTER TABLE correspondances(_base)? /)
        expect(stdout).not.toMatch(/ADD COLUMN name_target/)

        // The computed lookup is not a physical column of `correspondances_base`, and
        // must not be read as a missing one: an ALTER here would be DDL against a
        // table the edit never touched.
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(editedPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-023: --dry-run of the first lookup on a populated plain table should plan a rename to the base table, never a new one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a migrated database where `correspondances` is an ORDINARY table —
      // no lookup yet — holding two rows, and a new config that adds its first
      // lookup field.
      const databaseUrl = await seedReleasedBaseline()
      const plainPath = await createTempConfigFile(LOOKUP_PLAIN_CONFIG, 'json')
      const lookupPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')

      try {
        await captureCliCommand('migrate', [plainPath], { env: migrateEnv(databaseUrl) })
        await seedCorrespondances(databaseUrl)
        expect(await relationKind(databaseUrl, 'correspondances')).toBe('table')

        // WHEN: the operator dry-runs the new config.
        const { exitCode, stdout } = await captureCliCommand('migrate', [lookupPath, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: the plan describes what Step 5.5 really does — it RENAMES the table
        // that holds the rows to `correspondances_base`, keeping every row, and then
        // rebuilds the `correspondances` view over it. The plan is not refused.
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(
          /would rename table correspondances to correspondances_base \(rows kept\)/
        )
        expect(stdout).toContain('ALTER TABLE correspondances RENAME TO correspondances_base')
        expect(stdout).toMatch(/would rebuild view correspondances/)

        // AND: it never announces a NEW base table: an operator reading that would
        // conclude the two rows stay behind in a table the view is about to replace.
        expect(stdout).not.toMatch(/would create table correspondances_base/)
        expect(stdout).not.toMatch(/CREATE TABLE[^\n]*correspondances_base/)
        expect(stdout).not.toMatch(/would drop table correspondances\b/)

        // AND: a dry run wrote nothing — the table is still a plain table with its
        // two rows, and no base table exists.
        expect(await relationKind(databaseUrl, 'correspondances')).toBe('table')
        expect(await relationKind(databaseUrl, 'correspondances_base')).toBe('absent')
        expect(await rowCount(databaseUrl, 'correspondances')).toBe(2)
      } finally {
        await cleanupTempConfigFile(plainPath)
        await cleanupTempConfigFile(lookupPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-024: --dry-run of removing the last lookup should plan dropping the view and renaming the base table back, and nothing against the view',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a migrated database where `correspondances` is view-backed — its two
      // rows in `correspondances_base` behind a `correspondances` VIEW — and a new
      // config that removes its only lookup field.
      const databaseUrl = await seedReleasedBaseline()
      const lookupPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')
      const plainPath = await createTempConfigFile(LOOKUP_PLAIN_CONFIG, 'json')

      try {
        await captureCliCommand('migrate', [lookupPath], { env: migrateEnv(databaseUrl) })
        await seedCorrespondances(databaseUrl)
        expect(await relationKind(databaseUrl, 'correspondances')).toBe('view')

        // WHEN: the operator dry-runs the new config.
        const { exitCode, stdout } = await captureCliCommand('migrate', [plainPath, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: the plan names the two statements Step 5.5 runs, in the order it
        // runs them — the view goes first, because the base table cannot take its
        // name while the view still holds it — and it is not refused.
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(
          /would rename table correspondances_base to correspondances \(rows kept\)/
        )
        const dropView = stdout.indexOf('DROP VIEW IF EXISTS correspondances')
        const rename = stdout.indexOf('ALTER TABLE correspondances_base RENAME TO correspondances')
        expect(dropView).toBeGreaterThanOrEqual(0)
        expect(rename).toBeGreaterThan(dropView)

        // AND: nothing is planned against the VIEW, whose columns include the computed
        // `name_target` and which is not the table.
        expect(stdout).not.toMatch(/would (create|alter|recreate) table correspondances\b/)
        expect(stdout).not.toMatch(/ALTER TABLE correspondances (ADD|DROP|ALTER)/)
        expect(stdout).not.toMatch(/name_target/)

        // AND: the table stops being view-backed, so no view is rebuilt for it.
        expect(stdout).not.toMatch(/would rebuild view correspondances/)

        // AND: a dry run wrote nothing — the view and its base table still stand.
        expect(await relationKind(databaseUrl, 'correspondances')).toBe('view')
        expect(await rowCount(databaseUrl, 'correspondances_base')).toBe(2)
      } finally {
        await cleanupTempConfigFile(lookupPath)
        await cleanupTempConfigFile(plainPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-025: the planned rename of a table becoming or ceasing to be view-backed should be what the migration runs, with every row kept',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a migrated database where `correspondances` is a plain table holding
      // two rows.
      const databaseUrl = await seedReleasedBaseline()
      const plainPath = await createTempConfigFile(LOOKUP_PLAIN_CONFIG, 'json')
      const lookupPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')

      try {
        await captureCliCommand('migrate', [plainPath], { env: migrateEnv(databaseUrl) })
        await seedCorrespondances(databaseUrl)
        expect(await rowCount(databaseUrl, 'correspondances')).toBe(2)

        // WHEN: the operator dry-runs, then applies, the first lookup.
        const toViewPlan = await captureCliCommand('migrate', [lookupPath, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })
        const toView = await captureCliCommand('migrate', [lookupPath], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: the plan named the rename, and the migration did exactly that — the
        // same two rows now sit in `correspondances_base`, read through the view.
        // A plan announcing `would create table correspondances_base` over a run
        // that renamed the table is a plan that described a different migration.
        expect(toViewPlan.stdout).toMatch(
          /would rename table correspondances to correspondances_base \(rows kept\)/
        )
        expect(toView.exitCode).toBe(0)
        expect(await relationKind(databaseUrl, 'correspondances')).toBe('view')
        expect(await rowCount(databaseUrl, 'correspondances_base')).toBe(2)
        expect(await rowCount(databaseUrl, 'correspondances')).toBe(2)

        // WHEN: the operator dry-runs, then applies, removing that lookup again.
        const toPlainPlan = await captureCliCommand('migrate', [plainPath, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })
        const toPlain = await captureCliCommand('migrate', [plainPath], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: the plan named the reverse rename, and the migration ran it — a plain
        // `correspondances` table with the same two rows, and no base table left.
        expect(toPlainPlan.stdout).toMatch(
          /would rename table correspondances_base to correspondances \(rows kept\)/
        )
        expect(toPlain.exitCode).toBe(0)
        expect(await relationKind(databaseUrl, 'correspondances')).toBe('table')
        expect(await relationKind(databaseUrl, 'correspondances_base')).toBe('absent')
        expect(await rowCount(databaseUrl, 'correspondances')).toBe(2)
      } finally {
        await cleanupTempConfigFile(plainPath)
        await cleanupTempConfigFile(lookupPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-009: --dry-run should label an operation it cannot faithfully simulate rather than omitting it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a database carrying a `deals` table built with the default INTEGER `id`,
      // and a second config that declares a `uuid` primary key over the same table.
      // `needsIdColumnRecreation` compares the declared type against the live one, so
      // this is the documented trigger of the `recreateTableWithDataEffect` branch —
      // the one operation whose statement list depends on runtime state.
      const databaseUrl = await seedReleasedBaseline()
      const serialConfig = await createTempConfigFile(DEALS_SERIAL_CONFIG, 'json')
      const uuidConfig = await createTempConfigFile(DEALS_UUID_CONFIG, 'json')

      try {
        const applied = await captureCliCommand('migrate', [serialConfig], {
          env: migrateEnv(databaseUrl),
        })
        expect(applied.exitCode).toBe(0)
        expect(await columnType(databaseUrl, 'deals', 'id')).toBe('integer')

        // WHEN: the operator dry-runs the type change.
        const { exitCode, stdout } = await captureCliCommand('migrate', [uuidConfig, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: the recreate is NAMED and marked as not simulated. Omitting it would
        // make the dry run under-report, which is worse than not shipping one at all:
        // the operator uses this output to decide whether the upgrade needs a
        // maintenance window, and a silent table rebuild with a row copy is exactly the
        // cost that decision turns on.
        expect(exitCode).toBe(0)
        expect(stdout).toContain('deals')
        expect(stdout).toMatch(/not simulated|unsimulated|cannot be simulated/i)

        // AND: the dry run really did nothing — the live column is still INTEGER, so no
        // recreate was executed under the cover of "simulating" one.
        expect(await columnType(databaseUrl, 'deals', 'id')).toBe('integer')
      } finally {
        await cleanupTempConfigFile(serialConfig)
        await cleanupTempConfigFile(uuidConfig)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-010: --check should report dialect, resolved migrations folder and applied-vs-pending counts, and write nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a previous-release database — pending work, but nothing that blocks it.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')
      const applied = migrationCount(RELEASED_BASELINE_PG)
      const pending = pendingNames().length

      try {
        expect(await appliedMigrationCount(databaseUrl)).toBe(applied)

        // WHEN: the operator asks whether it is safe to upgrade.
        const { exitCode, stdout } = await captureCliCommand('migrate', [configPath, '--check'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: safe, and the operator can see where the database actually stands —
        // the three facts an operator needs without opening a database tunnel.
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(/postgres/i)
        expect(stdout).toContain('drizzle')
        expect(stdout).toMatch(/applied/i)
        expect(stdout).toMatch(/pending/i)
        expect(stdout).toContain(String(applied))
        expect(stdout).toContain(String(pending))

        // AND: it wrote nothing. `--check` is the mode whose whole contract is "safe to
        // run against production", so both machines are read back: the migration set is
        // untouched and no config table was created behind the report.
        expect(await appliedMigrationCount(databaseUrl)).toBe(applied)
        expect(await baselineRelationExists(databaseUrl, 'public.notes')).toBe(false)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-050: --check and --dry-run given a value should still only report, and migrate nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      const pending = pendingNames()
      expect(pending.length).toBeGreaterThan(0)
      const cases = [
        { asked: '--check=true', says: /safe to upgrade|pending/i },
        { asked: '--check=false', says: /safe to upgrade|pending/i },
        { asked: '--dry-run=true', says: new RegExp(pending[0]!) },
        { asked: '--dry-run=false', says: new RegExp(pending[0]!) },
      ]
      for (const { asked, says } of cases) {
        // GIVEN: a previous-release database with engine migrations pending, and a
        // config whose `notes` table does not exist yet
        const databaseUrl = await seedReleasedBaseline()
        const configPath = await createTempConfigFile(APP_CONFIG, 'json')
        try {
          const before = await appliedMigrationCount(databaseUrl)
          expect(await baselineRelationExists(databaseUrl, 'public.notes'), asked).toBe(false)

          // WHEN: the operator asks for the report, its flag given a value
          const { exitCode, stdout, stderr } = await captureCliCommand(
            'migrate',
            [configPath, asked],
            { env: migrateEnv(databaseUrl) }
          )

          // THEN: neither migration machine ran, read back from the database itself
          expect(await appliedMigrationCount(databaseUrl), asked).toBe(before)
          expect(await baselineRelationExists(databaseUrl, 'public.notes'), asked).toBe(false)

          // THEN: it answered with the report the bare flag gives
          const bare = await captureCliCommand('migrate', [configPath, asked.split('=')[0]!], {
            env: migrateEnv(databaseUrl),
          })
          expect(bare.stdout, asked).toMatch(says)
          expect(stdout, `${asked}: ${stderr}`).toBe(bare.stdout)
          expect(exitCode, `${asked}: ${stderr}`).toBe(0)
        } finally {
          await cleanupTempConfigFile(configPath)
          await dropReleasedBaseline(databaseUrl)
        }
      }
    }
  )

  test(
    'CLI-MIGRATE-011: --check should exit 1 naming the offending rows when duplicate account identities would block the upgrade',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a previous-release database holding two accounts that collide on (provider_id,
      // account_id). `drizzle/20260826115558_crazy_beyonder/migration.sql` backfills `issuer` and
      // adds a UNIQUE index over (issuer, account_id); the backfill maps `provider_id` injectively,
      // so these rows collide after it iff they collide before it. The pre-flight says so before
      // the upgrade starts.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')

      try {
        await seedBaselineRows(databaseUrl, DUPLICATE_ACCOUNT_IDENTITY_ROWS)
        const before = await appliedMigrationCount(databaseUrl)

        // WHEN: the operator pre-flights.
        const { exitCode, stderr } = await captureCliCommand('migrate', [configPath, '--check'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: unsafe, and the offending rows are named. A bare "UNIQUE constraint
        // failed" gives the operator nothing to act on; the identity of the colliding
        // group is the entire value of the check.
        //
        // On STDERR: an unsafe verdict is a refusal, and refusals go to stderr behind
        // the literal `Error:` prefix. The `--check` REPORT (dialect, folder, counts)
        // is the command's answer and stays on stdout — see -010.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('11223344')
        expect(stderr).toContain('google')

        // AND: it changed nothing — neither the migration set nor the rows. Never
        // de-duplicating is deliberate: deleting one of two colliding authentication
        // rows silently severs a person's login or drops a live password, so the
        // operator decides which row survives.
        expect(await appliedMigrationCount(databaseUrl)).toBe(before)
        expect(await rowCount(databaseUrl, '"auth"."account"')).toBe(2)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-012: --check should exit 1 naming the offending rows when duplicate OAuth client_ids would block the upgrade',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a previous-release database holding two OAuth clients sharing a
      // `client_id`. The baseline carries only the plain `oauthClient_clientId_idx`
      // btree index; `drizzle/20260826115558_crazy_beyonder/migration.sql` adds the UNIQUE constraint that
      // rejects them.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')

      try {
        await seedBaselineRows(databaseUrl, DUPLICATE_OAUTH_CLIENT_ID_ROWS)
        const before = await appliedMigrationCount(databaseUrl)

        // WHEN: the operator pre-flights.
        const { exitCode, stderr } = await captureCliCommand('migrate', [configPath, '--check'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: unsafe, and the duplicated identifier is named — on stderr, where a
        // refusal belongs.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('shared-client-id')

        // AND: it changed nothing.
        expect(await appliedMigrationCount(databaseUrl)).toBe(before)
        expect(await rowCount(databaseUrl, '"auth"."oauth_client"')).toBe(2)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    "CLI-MIGRATE-013: --check should exit 1 when a released migration's stored hash no longer matches the shipped file",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a database at the CURRENT schema whose newest `__drizzle_migrations` row
      // carries a hash that no longer matches its file — what a rewritten released
      // migration looks like from the database's side. Drizzle stores that sha256 and
      // then decides what to apply by NAME, never reading the hash back, so a rewritten
      // migration breaks every existing install while passing on fresh ones.
      //
      // The frozen `drizzle/` and `__fixtures__/` trees are NOT touched to set this up —
      // a migration's name and the sha256 of its SQL are the property under test
      // elsewhere. The drift is introduced in the database, at runtime.
      //
      // `max(created_at)` still selects the newest row: drizzle records `created_at` as
      // the folder's own timestamp prefix, so the newest row is the last folder in the
      // `localeCompare` order `migrationNames` returns — which is what `.at(-1)` names.
      const databaseUrl = await seedReleasedBaseline(CURRENT_MIGRATIONS_PG)
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')
      const driftedName = migrationNames(CURRENT_MIGRATIONS_PG).at(-1)

      try {
        expect(driftedName).toBeDefined()
        await seedBaselineRows(databaseUrl, [
          `UPDATE drizzle.__drizzle_migrations
             SET hash = 'not-the-hash-of-the-shipped-file'
             WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations)`,
        ])
        const before = await appliedMigrationCount(databaseUrl)

        // WHEN: the operator pre-flights.
        const { exitCode, stderr } = await captureCliCommand('migrate', [configPath, '--check'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: unsafe, and the drifted migration is named on stderr. -014 runs
        // `--check` over the same construction WITHOUT the corruption and exits 0, so
        // this exit code is attributable to the drift rather than to the database
        // being current.
        expect(exitCode).toBe(1)
        expect(stderr).toContain(driftedName!)

        // AND: it wrote nothing — a check that "repaired" the stored hash would erase
        // the only evidence the operator has.
        expect(await appliedMigrationCount(databaseUrl)).toBe(before)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-014: --check should exit 0 on a healthy database at the current schema',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a database at the current schema, with no collisions and no hash drift —
      // the same construction -013 corrupts, left intact. This pairing is what makes
      // -013's exit 1 mean "the drift was detected" rather than "`--check` fails on a
      // current database". The config's own tables are brought forward first: a
      // database whose engine migrations are current but whose `notes` table does not
      // exist yet is NOT at the current schema, and -032 pins that `--check` says so.
      const databaseUrl = await seedReleasedBaseline(CURRENT_MIGRATIONS_PG)
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')
      const full = migrationCount(CURRENT_MIGRATIONS_PG)

      try {
        expect(await appliedMigrationCount(databaseUrl)).toBe(full)
        const migrated = await captureCliCommand('migrate', [configPath], {
          env: migrateEnv(databaseUrl),
        })
        expect(migrated.exitCode).toBe(0)
        expect(await baselineRelationExists(databaseUrl, 'public.notes')).toBe(true)

        // WHEN: the operator pre-flights.
        const { exitCode, stdout } = await captureCliCommand('migrate', [configPath, '--check'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: safe, and it says the migration set is current.
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(/no pending|nothing to (apply|migrate)|up to date/i)

        // AND: it wrote nothing.
        expect(await appliedMigrationCount(databaseUrl)).toBe(full)
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-032: --check should list a pending change to a config table, such as a field whose type changed, and never call that database current',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a database the migrate command brought fully forward with an `apps` table
      // whose `api_token` is a short text (a `varchar(255)` column on PostgreSQL)…
      const before = JSON.stringify({
        name: 'deploy-console',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 3,
            name: 'apps',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 20, name: 'api_token', type: 'single-line-text' },
            ],
          },
        ],
      })
      // …and the next release of the config, where `api_token` became a long text
      const after = JSON.stringify({
        ...JSON.parse(before),
        tables: [
          {
            id: 3,
            name: 'apps',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 20, name: 'api_token', type: 'long-text' },
            ],
          },
        ],
      })
      const databaseUrl = await seedReleasedBaseline(CURRENT_MIGRATIONS_PG)
      const beforePath = await createTempConfigFile(before, 'json')
      const afterPath = await createTempConfigFile(after, 'json')

      try {
        const migrated = await captureCliCommand('migrate', [beforePath], {
          env: migrateEnv(databaseUrl),
        })
        expect(migrated.exitCode).toBe(0)
        expect(await columnType(databaseUrl, 'apps', 'api_token')).toBe('character varying')

        // AND (control): `--dry-run` over the new config plans the type change, so the
        // database really is behind the config the operator is about to deploy
        const planned = await captureCliCommand('migrate', [afterPath, '--dry-run'], {
          env: migrateEnv(databaseUrl),
        })
        expect(planned.exitCode).toBe(0)
        expect(planned.stdout).toMatch(/ALTER COLUMN "?api_token"? TYPE TEXT/i)

        // WHEN: the operator pre-flights the deploy with `--check`
        const { exitCode, stdout } = await captureCliCommand('migrate', [afterPath, '--check'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: the planned change is named, table and statement, as `--dry-run` names it
        expect(linesNaming(stdout, 'apps').join('\n')).toMatch(/would alter table/i)
        expect(stdout).toMatch(/ALTER COLUMN "?api_token"? TYPE TEXT/i)

        // AND: the verdict no longer claims the database is at the current schema
        expect(stdout).not.toContain('This database is at the current schema')

        // AND: a non-destructive pending change is safe to apply: exit 0, as a pending
        // engine migration is
        expect(exitCode).toBe(0)

        // AND: it wrote nothing — the column is still the short text
        expect(await columnType(databaseUrl, 'apps', 'api_token')).toBe('character varying')
      } finally {
        await cleanupTempConfigFile(beforePath)
        await cleanupTempConfigFile(afterPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-033: migrate --help should state that --check exits 0 when the pending changes are safe to apply, config-table changes included',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an operator wiring `sovrium migrate --check` into a deploy pipeline,
      // who needs to know whether a pending, non-destructive change fails the step

      // WHEN: she reads the command's help
      const { exitCode, stdout } = await captureCliCommand('migrate', ['--help'])

      // THEN: the help says the pre-flight covers the config tables, and that a pending
      // change it can apply safely exits 0, a blocking one 1
      expect(exitCode).toBe(0)
      const help = stdout.replace(/\s+/g, ' ')
      expect(help).toMatch(/--check[^.]*config tables?/i)
      expect(help).toMatch(/0 [^.]*pending[^.]*safe/i)
    }
  )

  test(
    'CLI-MIGRATE-034: migrate --allow-destructive dropping a populated table should keep the activity entries of its records without the values they held, and leave every other table entries whole',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the lookup app with its three archived campaigns, and the activity
      // the running app logged: one campaign created and then recoded, one
      // programme renamed
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(LOOKUP_WITH_ARCHIVE_CONFIG, 'json')
      const removedPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')

      try {
        await captureCliCommand('migrate', [configPath], { env: migrateEnv(databaseUrl) })
        await seedLookupAndArchiveRows(databaseUrl)
        await seedArchiveActivity(databaseUrl)

        // WHEN: the operator removes the archive from the config and applies it
        // with the one-shot consent
        const applied = await captureCliCommand('migrate', [removedPath, '--allow-destructive'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: the archive is gone
        expect(applied.exitCode).toBe(0)
        expect(await baselineRelationExists(databaseUrl, 'public.archived_campaigns')).toBe(false)

        // AND: its entries stay, naming what was done, but hold no campaign code
        const archived = await activityEntriesOf(databaseUrl, 'archived_campaigns')
        expect(archived.map((entry) => entry.action)).toEqual(['create', 'update'])
        for (const entry of archived) {
          const changes = (entry.changes ?? {}) as { before?: unknown; after?: unknown }
          expect(changes.before).toBeUndefined()
          expect(changes.after).toBeUndefined()
        }
        expect(JSON.stringify(archived)).not.toContain('CAMP-2024-A')

        // AND: the programme, which the config still declares, keeps its trail whole
        expect(await activityEntriesOf(databaseUrl, 'programmes')).toEqual([
          {
            action: 'update',
            changes: {
              before: { nom_registre: 'Reliure Fine' },
              after: { nom_registre: 'Reliure Fine et Dorure' },
            },
          },
        ])
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(removedPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-035: migrate --allow-destructive dropping a populated table should set the retention of its signing requests that had none, and leave the retention of a request that already ended as its flow set it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the lookup app with its archived campaigns, and the signing requests
      // the running app left on them: a signature captured on a campaign, a renewal
      // offer still being signed, and one completed and kept until 2032; plus an
      // offer still being signed on a programme, which stays
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(LOOKUP_WITH_ARCHIVE_CONFIG, 'json')
      const removedPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')

      try {
        await captureCliCommand('migrate', [configPath], { env: migrateEnv(databaseUrl) })
        await seedLookupAndArchiveRows(databaseUrl)
        await seedArchiveSigningRequests(databaseUrl)

        // WHEN: the operator removes the archive from the config and applies it
        // with the one-shot consent
        const applied = await captureCliCommand('migrate', [removedPath, '--allow-destructive'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: the archive is gone
        expect(applied.exitCode).toBe(0)
        expect(await baselineRelationExists(databaseUrl, 'public.archived_campaigns')).toBe(false)

        // AND: the captured signature and the open offer now have a retention that has
        // already passed, so the next retention pass lets their signers' names,
        // addresses and devices go
        const kept = await signingRetentionOf(databaseUrl)
        expect(kept['capture-on-archive']?.due).toBe(true)
        expect(kept['open-offer-on-archive']?.due).toBe(true)

        // AND: the completed offer keeps the retention its flow set
        expect(kept['ended-offer-on-archive']?.keepUntil).toBe('2032-11-29')

        // AND: the offer on a programme the config still declares is untouched
        expect(kept['open-offer-on-programme']?.keepUntil).toBeNull()
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(removedPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-036: migrate --allow-destructive dropping a populated table should delete the shares, grants, comments and notifications of its records, and leave those of every other table whole',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the lookup app, with its archive scoped, and what people left on a
      // campaign of the archive and on a programme: a share, a grant, a guest
      // comment and a notification each
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(scopedLookupConfig(true), 'json')
      const removedPath = await createTempConfigFile(scopedLookupConfig(false), 'json')

      try {
        await captureCliCommand('migrate', [configPath], { env: migrateEnv(databaseUrl) })
        await seedLookupAndArchiveRows(databaseUrl)
        await seedRecordCompanions(databaseUrl)

        // WHEN: the operator removes the archive from the config and applies it
        // with the one-shot consent
        const applied = await captureCliCommand('migrate', [removedPath, '--allow-destructive'], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: the archive is gone
        expect(applied.exitCode, applied.stderr).toBe(0)
        expect(await baselineRelationExists(databaseUrl, 'public.archived_campaigns')).toBe(false)

        // AND: nothing the engine kept about its records is left: no share, no
        // grant, no comment (nor the guest's address), no notification
        expect(await companionsNaming(databaseUrl, 'archived_campaigns')).toEqual({
          shares: 0,
          grants: 0,
          comments: 0,
          notifications: 0,
        })
        const leftovers = await queryBaseline<{ text: string | null }>(
          databaseUrl,
          `SELECT string_agg(guest_email, ',') AS text FROM system.record_comments`
        )
        expect(leftovers.text ?? '').not.toContain('lena.brandt@alumni.example')

        // AND: the programme, which the config still declares, keeps all of its own
        expect(await companionsNaming(databaseUrl, 'programmes')).toEqual({
          shares: 1,
          grants: 1,
          comments: 1,
          notifications: 1,
        })
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(removedPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-037: migrate --allow-destructive dropping a table whose records hold files should remove those files from storage, and leave every file a declared table still holds',
    { tag: ['@spec', '@domain:cli'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a marketing team whose files live in a local folder, with live
      // campaigns and an archive of past ones, each brief uploaded and filed as
      // a user does; one live campaign reuses an archived campaign's brief
      const directory = await mkdtemp(join(tmpdir(), 'sovrium-migrate-files-'))
      const storage = { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: directory }
      try {
        const app = await startServerWithSchema(campaignFilesApp(true), { env: storage })
        await createAuthenticatedAdmin()
        const { live, autumn, winter } = await fileCampaigns(request)
        expect(existsSync(join(directory, winter))).toBe(true)

        // WHEN: the operator removes the archive from the config and applies it
        // with the one-shot consent
        const applied = await dropCampaignArchive(app.databaseUrl ?? '', storage)

        // THEN: the archive is gone
        expect(applied.exitCode, applied.stderr).toBe(0)
        expect(
          await baselineRelationExists(app.databaseUrl ?? '', 'public.campaigns_archive')
        ).toBe(false)

        // AND: the brief only the archive held is gone, from the folder and the catalog
        expect(existsSync(join(directory, winter))).toBe(false)

        // AND: the live campaign's brief stays, and so does the archived brief
        // a live campaign still holds
        expect(existsSync(join(directory, live))).toBe(true)
        expect(existsSync(join(directory, autumn))).toBe(true)
        expect(await cataloguedKeys(app.databaseUrl ?? '')).toEqual([autumn, live].sort())
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MIGRATE-038: when one file of a dropped table cannot be removed, migrate --allow-destructive should still complete the drop, remove the others, and report the file it left for a later retry',
    { tag: ['@spec', '@domain:cli'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same team, with a second brief only the archive holds, whose
      // place on disk is then taken by a folder, so removing it fails
      const directory = await mkdtemp(join(tmpdir(), 'sovrium-migrate-files-'))
      const storage = { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: directory }
      try {
        const app = await startServerWithSchema(campaignFilesApp(true), { env: storage })
        await createAuthenticatedAdmin()
        const { live, winter } = await fileCampaigns(request)
        const stuck = await uploadBrief(request, 'brief-summer-2024.pdf')
        await fileBrief(request, 'campaigns_archive', 'SUMMER-2024', stuck)
        await rm(join(directory, stuck))
        await mkdir(join(directory, stuck, 'held'), { recursive: true })

        // WHEN: the operator removes the archive and applies it with the one-shot consent
        const applied = await dropCampaignArchive(app.databaseUrl ?? '', storage)

        // THEN: the drop is done, not left half-way: the table and the catalog
        // entries of its files are gone
        expect(applied.exitCode, applied.stderr).toBe(0)
        expect(
          await baselineRelationExists(app.databaseUrl ?? '', 'public.campaigns_archive')
        ).toBe(false)
        expect(await cataloguedKeys(app.databaseUrl ?? '')).not.toContain(stuck)
        expect(await cataloguedKeys(app.databaseUrl ?? '')).not.toContain(winter)

        // AND: the brief that could be removed is gone, the live one stays
        expect(existsSync(join(directory, winter))).toBe(false)
        expect(existsSync(join(directory, live))).toBe(true)

        // AND: the operator is told which file was left behind
        expect(`${applied.stdout}\n${applied.stderr}`).toContain(stuck)

        // AND: the engine keeps it owed, so a later retry removes it
        const owed = await queryBaseline<{ keys: string[] | null }>(
          app.databaseUrl ?? '',
          `SELECT array_agg(key) AS keys FROM system.owed_object_deletes`
        )
        expect(owed.keys ?? []).toContain(stuck)
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MIGRATE-041: migrate --allow-destructive dropping a table whose files the database itself holds should remove those files, and leave every file a declared table still holds',
    { tag: ['@spec', '@domain:cli'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same team on PostgreSQL's default store, which keeps the
      // bytes of each file in the database itself
      const app = await startServerWithSchema(campaignFilesApp(true), {
        env: { STORAGE_PROVIDER: 'bytea' },
      })
      await createAuthenticatedAdmin()
      const { live, autumn, winter } = await fileCampaigns(request)
      const heldBytes = async (): Promise<readonly string[]> =>
        (
          await queryBaseline<{ keys: string[] | null }>(
            app.databaseUrl ?? '',
            `SELECT array_agg(m.key ORDER BY m.key) AS keys
               FROM system.file_storage_bytea b
               JOIN system.file_storage_metadata m ON m.id = b.metadata_id`
          )
        ).keys ?? []
      expect(await heldBytes()).toContain(winter)

      // WHEN: the operator removes the archive and applies it with the one-shot consent
      const applied = await dropCampaignArchive(app.databaseUrl ?? '', {
        STORAGE_PROVIDER: 'bytea',
      })

      // THEN: the archive is gone, and so is the brief only it held, catalog and bytes
      expect(applied.exitCode, applied.stderr).toBe(0)
      expect(await baselineRelationExists(app.databaseUrl ?? '', 'public.campaigns_archive')).toBe(
        false
      )
      expect(await cataloguedKeys(app.databaseUrl ?? '')).toEqual([autumn, live].sort())

      // AND: the live brief and the archived brief a live campaign reuses keep their bytes
      expect(await heldBytes()).toEqual([autumn, live].sort())
    }
  )

  test(
    'CLI-MIGRATE-042: migrate --allow-destructive dropping a table whose files an object store holds should remove those objects, and leave every file a declared table still holds',
    { tag: ['@spec', '@domain:cli'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: the same team, its files kept in an S3-compatible object store
      await storage.setup()
      const app = await startServerWithSchema(campaignFilesApp(true), { env: storage.getEnv() })
      await createAuthenticatedAdmin()
      const { live, autumn, winter } = await fileCampaigns(request)
      await storage.assertFileExists(winter)

      // WHEN: the operator removes the archive and applies it with the one-shot consent
      const applied = await dropCampaignArchive(app.databaseUrl ?? '', storage.getEnv())

      // THEN: the archive is gone, and so is the brief only it held, catalog and object
      expect(applied.exitCode, applied.stderr).toBe(0)
      expect(await baselineRelationExists(app.databaseUrl ?? '', 'public.campaigns_archive')).toBe(
        false
      )
      await storage.assertFileNotExists(winter)
      expect(await cataloguedKeys(app.databaseUrl ?? '')).toEqual([autumn, live].sort())

      // AND: the live brief and the archived brief a live campaign reuses stay in the store
      await storage.assertFileExists(live)
      await storage.assertFileExists(autumn)
    }
  )

  test(
    "CLI-MIGRATE-048: migrate --allow-destructive dropping a table whose comments carry files should remove those comments, their files and the files' bytes, on SQLite and PostgreSQL, and leave the comments and files of every declared table whole",
    { tag: ['@spec', '@domain:cli'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a buying desk whose live and archived quotes each carry a comment with a file
      // WHEN: the operator drops the archive with --allow-destructive, on SQLite then PostgreSQL
      // THEN: the archive's comments, file rows, catalogue entries and bytes are gone, the live ones whole
      await expectDroppedTableCommentFilesRemoved({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'CLI-MIGRATE-039: migrate --allow-destructive dropping a table should clear the arguments and answers of the MCP tool calls about its records, and keep the calls about other tables',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the school, whose assistant read an archived campaign and a
      // programme over MCP, each call listed against the record it answered
      const databaseUrl = await seedReleasedBaseline()
      const directory = await mkdtemp(join(tmpdir(), 'sovrium-migrate-files-'))
      const configPath = await createTempConfigFile(filedCampaignsConfig(true), 'json')
      const removedPath = await createTempConfigFile(filedCampaignsConfig(false), 'json')

      try {
        const env = localStorageEnv(databaseUrl, directory)
        const created = await captureCliCommand('migrate', [configPath], { env })
        expect(created.exitCode, created.stderr).toBe(0)
        await seedCampaignRecords(databaseUrl)
        await seedBaselineRows(databaseUrl, [
          trailCallRow(
            'call-campaign',
            'upgrading-app_archived_campaigns_read',
            { id: '1' },
            { id: '1', code: 'CAMP-2024-A', brief: 'brief-camp-2024-a.pdf' }
          ),
          trailCallRow(
            'call-programme',
            'upgrading-app_programmes_read',
            { id: '1' },
            { id: '1', nom_registre: 'Reliure Fine' }
          ),
          `INSERT INTO system.ai_tool_call_records (call_id, table_name, record_id) VALUES
             ('call-campaign', 'archived_campaigns', '1'), ('call-programme', 'programmes', '1')`,
        ])

        // WHEN: the operator removes the archive and applies it with the one-shot consent
        const applied = await captureCliCommand('migrate', [removedPath, '--allow-destructive'], {
          env,
        })
        expect(applied.exitCode, applied.stderr).toBe(0)
        expect(await baselineRelationExists(databaseUrl, 'public.archived_campaigns')).toBe(false)

        // THEN: the campaign's call stays, naming its tool and caller, without
        // the arguments and answer it kept
        const calls = await trailCalls(databaseUrl)
        expect(calls['call-campaign']).toEqual({
          tool: 'upgrading-app_archived_campaigns_read',
          caller: 'admin-ines',
          input: null,
          output: null,
        })

        // AND: the programme's call, about a table the config still declares, keeps them
        expect(calls['call-programme']?.output).toEqual({ id: '1', nom_registre: 'Reliure Fine' })
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(removedPath)
        await rm(directory, { recursive: true, force: true })
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-040: upgrading should clear the arguments and answers of the MCP tool calls logged before the trail listed their records, and keep who called which tool and when',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a database of the release before the trail listed the records of
      // each call, whose trail holds a contact the assistant read then
      const folder = await migrationsBeforeTrailRecords()
      const databaseUrl = await seedReleasedBaseline(folder)
      const configPath = await createTempConfigFile(filedCampaignsConfig(true), 'json')

      try {
        await seedBaselineRows(databaseUrl, [
          trailCallRow(
            'call-before-upgrade',
            'upgrading-app_programmes_read',
            { id: '1' },
            { id: '1', nom_registre: 'Reliure Fine', contact: 'Lena Brandt' }
          ),
        ])
        const before = await queryBaseline<{ created_at: string }>(
          databaseUrl,
          `SELECT created_at::text FROM system.ai_tool_calls WHERE id = 'call-before-upgrade'`
        )

        // WHEN: the operator upgrades the database
        const applied = await captureCliCommand('migrate', [configPath], {
          env: migrateEnv(databaseUrl),
        })
        expect(applied.exitCode, applied.stderr).toBe(0)
        expect(await baselineRelationExists(databaseUrl, 'system.ai_tool_call_records')).toBe(true)

        // THEN: the call stays, naming its tool, its caller and its time…
        const calls = await trailCalls(databaseUrl)
        expect(calls['call-before-upgrade']).toMatchObject({
          tool: 'upgrading-app_programmes_read',
          caller: 'admin-ines',
        })
        const after = await queryBaseline<{ created_at: string }>(
          databaseUrl,
          `SELECT created_at::text FROM system.ai_tool_calls WHERE id = 'call-before-upgrade'`
        )
        expect(after.created_at).toBe(before.created_at)

        // AND: without the arguments and the answer, which no later delete for
        // good could find to clear
        expect(calls['call-before-upgrade']?.input).toBeNull()
        expect(calls['call-before-upgrade']?.output).toBeNull()
      } finally {
        await cleanupTempConfigFile(configPath)
        await rm(folder, { recursive: true, force: true })
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-015: a failure should report the driver own message, not drizzle Failed query wrapper',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a previous-release database whose upgrade is obstructed: a relation a pending
      // migration will CREATE is already present, so
      // `drizzle/20260826115558_crazy_beyonder/migration.sql` fails with `already exists`. A
      // stringified `DrizzleQueryError` reads `Failed query: …`, with the driver's real message
      // two `.cause` hops away.
      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')

      try {
        await seedBaselineRows(databaseUrl, [
          `CREATE TABLE "auth"."oauth_resource" (id text PRIMARY KEY)`,
        ])

        // WHEN: the operator migrates into the obstruction.
        const { exitCode, stderr } = await captureCliCommand('migrate', [configPath], {
          env: migrateEnv(databaseUrl),
        })

        // THEN: it fails, and the message names WHAT went wrong and WHERE — the driver's
        // own words, which is the only form an operator can act on. On stderr, because
        // `printFailure` writes there by contract; asserting this on stdout would match
        // against an empty string and could never fail.
        expect(exitCode).not.toBe(0)
        expect(stderr).toMatch(/already exists/i)
        expect(stderr).toContain('oauth_resource')

        // AND: the failure was real, not a message printed over a successful run — the
        // migration set did not reach the current build's entry count.
        expect(await appliedMigrationCount(databaseUrl)).toBeLessThan(
          migrationCount(CURRENT_MIGRATIONS_PG)
        )
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-016: should refuse when no config path is given and none can be discovered',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a migratable database, and a working directory holding no config at all.
      // `APP_SCHEMA` / `APP_SCHEMA_FILE` outrank discovery and the child inherits the
      // parent environment wholesale, so both are scrubbed explicitly — one leaked
      // variable in a developer shell would make this pass without the refusal existing.
      const databaseUrl = await seedReleasedBaseline()
      const emptyDir = await mkdtemp(join(tmpdir(), 'sovrium-migrate-noconfig-'))
      const before = await appliedMigrationCount(databaseUrl)

      try {
        // WHEN: migrate runs with no positional config, from a directory with none.
        // `clearEnv` rather than `APP_SCHEMA: ''`: both variables outrank discovery,
        // and an empty-string override only works because the loader happens to treat
        // it as absent. Scrubbing the environment makes them provably unset, which is
        // what "none can be discovered" actually claims.
        const { exitCode, stderr } = await captureCliCommand('migrate', [], {
          cwd: emptyDir,
          clearEnv: true,
          env: { DATABASE_URL: databaseUrl },
        })

        // THEN: it refuses by naming the path it looked for, rather than guessing. The
        // config is the app's identity; the dynamic half of the migration cannot be
        // derived without it. The shape is `Error: File not found: ./app.yaml`, on
        // stderr via `refuse`.
        expect(exitCode).not.toBe(0)
        expect(stderr).toMatch(/not found/i)
        expect(stderr).toMatch(/app\.(yaml|yml|ts)/)

        // AND: it refused BEFORE touching the database, so a mistyped invocation on a
        // production box is inert rather than half-applied.
        expect(await appliedMigrationCount(databaseUrl)).toBe(before)
      } finally {
        await rm(emptyDir, { recursive: true, force: true })
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'CLI-MIGRATE-017: should refuse with the driver message when the database is unreachable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a valid config and a DATABASE_URL pointing at a port nothing listens on.
      // Port 1 is privileged and unbound, so the connect is refused immediately rather
      // than hanging until the harness watchdog fires.
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')
      const password = 'unreachable-secret-pw'

      try {
        // WHEN: the operator migrates against it.
        const { exitCode, stdout, stderr } = await captureCliCommand('migrate', [configPath], {
          env: {
            DATABASE_URL: `postgres://postgres:${password}@127.0.0.1:1/postgres`,
            AUTH_SECRET: 'spec-auth-secret-spec-auth-secret-000000',
            BASE_URL: 'http://localhost:3000',
          },
        })

        // THEN: it refuses with the driver's own connection error, on stderr. `Failed
        // to connect` is what `bun:sql` emits (`PostgresError: Failed to connect`);
        // the other spellings are tolerance for a driver change and name the same
        // signal. What must NOT appear is a bare `Failed query:` wrapper with the
        // cause swallowed.
        expect(exitCode).not.toBe(0)
        expect(stderr).toMatch(/failed to connect|ECONNREFUSED|connection refused/i)

        // AND: the credential in the connection string is not echoed back, on EITHER
        // stream — a leak is a leak wherever it lands, and a refusal writes to stderr
        // while a report writes to stdout. `--check` and `migrate` are the two
        // commands an operator runs against production and pastes the output of into
        // an issue tracker. The match above is the positive control that keeps these
        // two assertions from passing on empty output.
        expect(stderr).not.toContain(password)
        expect(stdout).not.toContain(password)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // A PLAN IS WHAT POSTGRESQL WILL RUN (DEC-1815; GitHub #1109, #1110)
  //
  // PostgreSQL refuses a bare `ALTER COLUMN … TYPE DECIMAL` on a field a formula
  // reads (`cannot alter type of a column used by a generated column`), a
  // rebuild must carry the retyped column's values, and a short-text field of
  // whole numbers needs a `USING` conversion to become an integer (`cannot be
  // cast automatically`). Each plan below prints what PostgreSQL will really
  // run, and its verdict matches what `migrate` then does.
  //
  // Over a value that cannot convert, `--check`, `--dry-run` and the apply all
  // refuse, naming the table, the field and the row (-045).
  // ==========================================================================

  test(
    'CLI-MIGRATE-043: should apply a field changed from integer to number while a formula reads it, keeping every value and recomputing the formula, after --check called it safe',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a migrated disks table whose formula reads two integer byte counts
      // WHEN: the operator checks, then applies, the edit that makes both counts `number`
      // THEN: the check calls it safe, the apply succeeds, and every value is kept
      await expectFormulaReadFieldToBecomeNumber()
    }
  )

  test(
    'CLI-MIGRATE-044: --dry-run should print, for a field type change a formula reads, only statements the database accepts as it stands',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the migrated, populated disks table of CLI-MIGRATE-043
      // WHEN: the operator dry-runs the edit that makes both counts `number`
      // THEN: every statement printed runs on the database, and nothing is written
      await expectDryRunStatementsToRunOnTheDatabase()
    }
  )

  test(
    'CLI-MIGRATE-045: --check and --dry-run should refuse, naming the table, the field and the value, a table rebuild that changes a field to a type one of its values cannot hold, and migrate should refuse it keeping every value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a migrated disks table whose `used_bytes` holds one value written in words
      // WHEN: the operator plans, then applies, a rebuild that makes it an integer
      // THEN: the plan and the apply refuse, naming table and field, and nothing changes
      await expectUnconvertibleRebuildToRefuseThePlanAndTheApply()
    }
  )

  test(
    'CLI-MIGRATE-046: should apply a short-text field changed to integer when every value it holds is a whole number, after --check called it safe',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a migrated disks table whose `used_bytes` text holds only whole numbers
      // WHEN: the operator checks, then applies, the edit that makes it an integer
      // THEN: the check calls it safe and every value is converted
      await expectWholeNumberTextToBecomeInteger()
    }
  )

  test(
    'CLI-MIGRATE-047: --check, --dry-run and migrate should all refuse, naming the table and the field, an in-place field type change that one of its values cannot survive, keeping every value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a migrated disks table whose `used_bytes` holds one value written in words
      // WHEN: the operator plans, then applies, the in-place change that makes it an integer
      // THEN: the plan and the apply refuse, naming table and field, and nothing changes
      await expectUnconvertibleInPlaceChangeToRefuseThePlanAndTheApply()
    }
  )

  test(
    'CLI-MIGRATE-051: beside a changed formula, --dry-run should name a renamed field and migrate carry its values, and every mode should refuse removing a field that holds values, on SQLite and PostgreSQL',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a migrated invoice carrying a note, and expenses a formula reads
      // WHEN: the operator plans, then applies, a rename of the note beside a changed formula
      // THEN: the plan names the rename, and the invoice has its note under the new name
      await expectRenameBesideAChangedFormulaToBePlannedAndCarried('sqlite')
      await expectRenameBesideAChangedFormulaToBePlannedAndCarried('postgres')

      // WHEN: the operator plans, checks, then applies a removal of the note instead
      // THEN: each refuses, naming table and field, and the invoice keeps its note
      await expectRemovalBesideAChangedFormulaToBeRefused('sqlite')
      await expectRemovalBesideAChangedFormulaToBeRefused('postgres')

      // WHEN: on SQLite, the note is renamed and turned into a number beside a new ceiling
      // THEN: the plan, the check and the apply refuse alike, and the invoice keeps its note
      await expectLateRebuildRefusalToBePlanned()
    }
  )

  // ============================================================================
  // @regression — the recovery workflow end to end: a stranded operator diagnoses
  // the database, dry-runs the repair, migrates, re-checks clean, then boots.
  // ============================================================================
  //
  // This test runs in THREE PHASES, and the split is the point.
  //
  // PHASE 1 — the recovery narrative. One operator, one database, in order: -016 and
  // -017 (the two refusals a stranded operator hits FIRST, before anything is
  // repaired), -010 and -014 (diagnose, then re-diagnose), -006/-007/-008 (plan the
  // repair, then confirm there is nothing left to plan), -001/-002/-003/-004/-005
  // (apply it). These steps SHARE `databaseUrl` and each depends on the state the
  // previous one left. That dependency is what makes it a workflow.
  //
  // PHASE 2 — the pre-flight refusals: -009, -011, -012, -013, -015. Each needs a
  // database deliberately put into a state Phase 1's cannot be in — duplicate identity
  // rows, a drifted migration hash, a relation squatting on a pending CREATE — or a
  // second config read against a live column type. Interleaving them into Phase 1
  // would stop it being a workflow (each obstruction would have to be injected and
  // then undone), so they run AFTER it, each on its own freshly-seeded baseline,
  // sharing nothing with Phase 1 or with each other. Cross-contamination is the real
  // hazard here: two blockers on one database means `--check` reports whichever it
  // reaches first, and the other assertion would pass or fail for the wrong reason.
  //
  // PHASE 3 — the plan an operator prices a lookup-table or table-removal change
  // from: -018, -022, -019, -021, -020, on one more fresh baseline that carries a
  // view-backed table. These steps DO share their database, in order: the drop
  // refused by -019/-021 is the drop -020 then consents to.
  test(
    'CLI-MIGRATE-REGRESSION: operator diagnoses a stranded database, dry-runs the repair, migrates, re-checks clean, the app boots and serves, and every pre-flight refusal fires on its own obstruction',
    { tag: ['@regression', '@domain:cli'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage,
      executeQuery,
    }) => {
      // Phase 2 seeds five more databases after Phase 1's full recovery, each with its
      // own `drizzle migrate` over a frozen tree. Well past the 180s default.
      test.setTimeout(600_000)

      const databaseUrl = await seedReleasedBaseline()
      const configPath = await createTempConfigFile(APP_CONFIG, 'json')

      try {
        await test.step('CLI-MIGRATE-016, CLI-MIGRATE-017: the stranded operator first mistypes the invocation and reaches for a dead tunnel', async () => {
          const before = await appliedMigrationCount(databaseUrl)

          // No config, from a directory with none — under `clearEnv`, so the vars
          // that outrank discovery are provably unset rather than merely overridden.
          const emptyDir = await mkdtemp(join(tmpdir(), 'sovrium-migrate-regression-'))
          try {
            const noConfig = await captureCliCommand('migrate', [], {
              cwd: emptyDir,
              clearEnv: true,
              env: { DATABASE_URL: databaseUrl },
            })
            expect(noConfig.exitCode).not.toBe(0)
            expect(noConfig.stderr).toMatch(/not found/i)
          } finally {
            await rm(emptyDir, { recursive: true, force: true })
          }

          // Right config, unreachable database — the tunnel is not up yet.
          const unreachable = await captureCliCommand('migrate', [configPath], {
            env: {
              ...migrateEnv(databaseUrl),
              DATABASE_URL: 'postgres://postgres:pw@127.0.0.1:1/postgres',
            },
          })
          expect(unreachable.exitCode).not.toBe(0)
          expect(unreachable.stderr).toMatch(/failed to connect|ECONNREFUSED|connection refused/i)

          // Neither refusal touched the database it could not reach or was not told about.
          expect(await appliedMigrationCount(databaseUrl)).toBe(before)
        })

        await test.step('CLI-MIGRATE-010: --check tells the operator where the database actually stands, and writes nothing', async () => {
          const applied = migrationCount(RELEASED_BASELINE_PG)
          expect(await appliedMigrationCount(databaseUrl)).toBe(applied)

          const { exitCode, stdout } = await captureCliCommand('migrate', [configPath, '--check'], {
            env: migrateEnv(databaseUrl),
          })

          // Safe to upgrade, with the three facts an operator needs without opening a
          // database tunnel by hand.
          expect(exitCode).toBe(0)
          expect(stdout).toMatch(/postgres/i)
          expect(stdout).toMatch(/applied/i)
          expect(stdout).toMatch(/pending/i)
          expect(stdout).toContain(String(applied))

          expect(await appliedMigrationCount(databaseUrl)).toBe(applied)
        })

        await test.step('CLI-MIGRATE-006, CLI-MIGRATE-007: --dry-run names every pending migration and the config table it would build, and writes nothing', async () => {
          const before = await appliedMigrationCount(databaseUrl)
          const pending = pendingNames()
          expect(pending.length).toBeGreaterThan(0)
          expect(await baselineRelationExists(databaseUrl, 'public.notes')).toBe(false)

          const { exitCode, stdout } = await captureCliCommand(
            'migrate',
            [configPath, '--dry-run'],
            { env: migrateEnv(databaseUrl) }
          )

          expect(exitCode).toBe(0)
          for (const name of pending) {
            expect(stdout).toContain(name)
          }
          expect(stdout).toContain('notes')

          // Both machines untouched — the migration set AND the config tables.
          expect(await appliedMigrationCount(databaseUrl)).toBe(before)
          expect(await baselineRelationExists(databaseUrl, 'public.notes')).toBe(false)
        })

        await test.step('CLI-MIGRATE-050: --check and --dry-run given a value answer as the bare flag does, and migrate nothing', async () => {
          const before = await appliedMigrationCount(databaseUrl)
          for (const flag of ['--check', '--dry-run']) {
            const bare = await captureCliCommand('migrate', [configPath, flag], {
              env: migrateEnv(databaseUrl),
            })
            for (const asked of [`${flag}=true`, `${flag}=false`]) {
              const valued = await captureCliCommand('migrate', [configPath, asked], {
                env: migrateEnv(databaseUrl),
              })
              expect(await appliedMigrationCount(databaseUrl), asked).toBe(before)
              expect(await baselineRelationExists(databaseUrl, 'public.notes'), asked).toBe(false)
              expect(valued.stdout, `${asked}: ${valued.stderr}`).toBe(bare.stdout)
              expect(valued.exitCode, `${asked}: ${valued.stderr}`).toBe(0)
            }
          }
        })

        await test.step('CLI-MIGRATE-001, CLI-MIGRATE-004: the migrate command brings the previous-release database fully forward, migration set AND config tables', async () => {
          expect(await appliedMigrationCount(databaseUrl)).toBe(
            migrationCount(RELEASED_BASELINE_PG)
          )

          const { exitCode, stdout } = await captureCliCommand('migrate', [configPath], {
            env: migrateEnv(databaseUrl),
          })

          expect(exitCode).toBe(0)
          expect(stdout).toMatch(/migrat/i)
          expect(await appliedMigrationCount(databaseUrl)).toBe(
            migrationCount(CURRENT_MIGRATIONS_PG)
          )
          expect(await baselineRelationExists(databaseUrl, 'public.notes')).toBe(true)
        })

        await test.step('CLI-MIGRATE-002, CLI-MIGRATE-008, CLI-MIGRATE-014: running it again changes nothing, and both read-only modes now report a current database', async () => {
          const again = await captureCliCommand('migrate', [configPath], {
            env: migrateEnv(databaseUrl),
          })
          expect(again.exitCode).toBe(0)
          expect(await appliedMigrationCount(databaseUrl)).toBe(
            migrationCount(CURRENT_MIGRATIONS_PG)
          )

          const dryRun = await captureCliCommand('migrate', [configPath, '--dry-run'], {
            env: migrateEnv(databaseUrl),
          })
          expect(dryRun.exitCode).toBe(0)
          expect(dryRun.stdout).toMatch(/no pending|nothing to (apply|migrate)|up to date/i)

          const check = await captureCliCommand('migrate', [configPath, '--check'], {
            env: migrateEnv(databaseUrl),
          })
          expect(check.exitCode).toBe(0)
          expect(check.stdout).toMatch(/no pending|nothing to (apply|migrate)|up to date/i)

          expect(await appliedMigrationCount(databaseUrl)).toBe(
            migrationCount(CURRENT_MIGRATIONS_PG)
          )
        })

        await test.step('CLI-MIGRATE-005: a separate fresh install proves the migration set ran before the dynamic tables — the user FK resolves', async () => {
          // On the baseline above, `auth.user` already existed, so the ordering is
          // invisible there. An EMPTY database is the only state that discriminates.
          const freshUrl = await createEmptyDatabase()
          const fkConfig = await createTempConfigFile(USER_FK_CONFIG, 'json')
          try {
            expect(await baselineRelationExists(freshUrl, 'auth.user')).toBe(false)

            const { exitCode } = await captureCliCommand('migrate', [fkConfig], {
              env: migrateEnv(freshUrl),
            })

            expect(exitCode).toBe(0)
            expect(await hasUserForeignKey(freshUrl, 'tasks')).toBe(true)
          } finally {
            await cleanupTempConfigFile(fkConfig)
            await dropReleasedBaseline(freshUrl)
          }
        })

        await test.step('CLI-MIGRATE-003: migrating needed only DATABASE_URL, and the migrated database now serves', async () => {
          // A third run with DATABASE_URL alone — no AUTH_SECRET, no BASE_URL —
          // still succeeds, which is the "no application runtime" property.
          const bare = await captureCliCommand('migrate', [configPath], {
            env: { DATABASE_URL: databaseUrl },
          })
          expect(bare.exitCode).toBe(0)

          // AND the operator is unstranded: the app boots over the database the
          // command repaired.
          await startServerWithSchema(
            {
              name: 'upgrading-app',
              // `as const` on the WHOLE object: `auth.strategies` is a non-empty
              // TUPLE in AppSchema, which a widened array does not satisfy.
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  id: 1,
                  name: 'notes',
                  fields: [{ id: 1, name: 'body', type: 'long-text', required: true }],
                },
              ],
            } as const,
            { rawDatabaseUrl: databaseUrl }
          )

          const response = await page.goto('/')
          expect(response?.status()).toBe(200)
        })

        // ====================================================================
        // PHASE 2 — THE PRE-FLIGHT REFUSALS
        //
        // Phase 1's database is now fully migrated and healthy, which is
        // precisely why none of the following can run on it. Each step below
        // seeds its OWN baseline, obstructs it, asserts the refusal names the
        // obstruction, and asserts the refusal wrote nothing — then drops it.
        // ====================================================================

        await test.step('CLI-MIGRATE-009: --dry-run labels the one operation it cannot faithfully simulate rather than omitting it', async () => {
          // A `deals` table built with the default INTEGER `id`, then a second
          // config declaring a `uuid` primary key over it. `needsIdColumnRecreation`
          // compares declared against live, so this is the documented trigger of
          // the `recreateTableWithDataEffect` branch — the one operation whose
          // statement list depends on runtime state.
          const dryRunUrl = await seedReleasedBaseline()
          const serialConfig = await createTempConfigFile(DEALS_SERIAL_CONFIG, 'json')
          const uuidConfig = await createTempConfigFile(DEALS_UUID_CONFIG, 'json')
          try {
            const applied = await captureCliCommand('migrate', [serialConfig], {
              env: migrateEnv(dryRunUrl),
            })
            expect(applied.exitCode).toBe(0)
            expect(await columnType(dryRunUrl, 'deals', 'id')).toBe('integer')

            const { exitCode, stdout } = await captureCliCommand(
              'migrate',
              [uuidConfig, '--dry-run'],
              { env: migrateEnv(dryRunUrl) }
            )

            // Named AND marked unsimulated. Omitting it would make the dry run
            // under-report, which is worse than shipping no dry run at all: a
            // silent table rebuild with a row copy is exactly the cost the
            // maintenance-window decision turns on.
            expect(exitCode).toBe(0)
            expect(stdout).toContain('deals')
            expect(stdout).toMatch(/not simulated|unsimulated|cannot be simulated/i)

            // And it really did nothing — still INTEGER, so no recreate ran
            // under the cover of "simulating" one.
            expect(await columnType(dryRunUrl, 'deals', 'id')).toBe('integer')
          } finally {
            await cleanupTempConfigFile(serialConfig)
            await cleanupTempConfigFile(uuidConfig)
            await dropReleasedBaseline(dryRunUrl)
          }
        })

        await test.step('CLI-MIGRATE-011: --check exits 1 naming the offending rows when duplicate account identities would block the upgrade', async () => {
          // Two accounts colliding on (provider_id, account_id).
          // `drizzle/20260826115558_crazy_beyonder/migration.sql` backfills `issuer` and adds a UNIQUE
          // index over (issuer, account_id); the backfill maps `provider_id`
          // injectively, so these rows collide after it iff they collide before it.
          const blockedUrl = await seedReleasedBaseline()
          try {
            await seedBaselineRows(blockedUrl, DUPLICATE_ACCOUNT_IDENTITY_ROWS)
            const before = await appliedMigrationCount(blockedUrl)

            const { exitCode, stderr } = await captureCliCommand(
              'migrate',
              [configPath, '--check'],
              { env: migrateEnv(blockedUrl) }
            )

            // Unsafe, and the colliding group is NAMED — a bare "UNIQUE constraint failed"
            // gives the operator nothing to act on. On stderr, because a refusal is a
            // refusal; the `--check` REPORT stays on stdout, as Phase 1's -010 step
            // asserts.
            expect(exitCode).toBe(1)
            expect(stderr).toContain('11223344')
            expect(stderr).toContain('google')

            // Changed nothing — neither the migration set nor the rows. Never
            // de-duplicating is deliberate: deleting one of two colliding auth
            // rows silently severs a login, so the operator picks the survivor.
            expect(await appliedMigrationCount(blockedUrl)).toBe(before)
            expect(await rowCount(blockedUrl, '"auth"."account"')).toBe(2)
          } finally {
            await dropReleasedBaseline(blockedUrl)
          }
        })

        await test.step('CLI-MIGRATE-012: --check exits 1 naming the offending rows when duplicate OAuth client_ids would block the upgrade', async () => {
          // Its own database, not -011's: with both blockers present `--check`
          // would report whichever it reached first and this assertion could
          // pass or fail for the wrong reason.
          const blockedUrl = await seedReleasedBaseline()
          try {
            await seedBaselineRows(blockedUrl, DUPLICATE_OAUTH_CLIENT_ID_ROWS)
            const before = await appliedMigrationCount(blockedUrl)

            const { exitCode, stderr } = await captureCliCommand(
              'migrate',
              [configPath, '--check'],
              { env: migrateEnv(blockedUrl) }
            )

            expect(exitCode).toBe(1)
            expect(stderr).toContain('shared-client-id')

            expect(await appliedMigrationCount(blockedUrl)).toBe(before)
            expect(await rowCount(blockedUrl, '"auth"."oauth_client"')).toBe(2)
          } finally {
            await dropReleasedBaseline(blockedUrl)
          }
        })

        await test.step("CLI-MIGRATE-013: --check exits 1 when a released migration's stored hash no longer matches the shipped file", async () => {
          // A database at the CURRENT schema whose newest `__drizzle_migrations` row
          // carries a hash that no longer matches its file — what a rewritten released
          // migration looks like from the database's side. Drizzle stores that sha256
          // and then decides what to apply by NAME, never reading the hash back, so a
          // rewritten migration breaks every existing install while passing on fresh
          // ones. The frozen trees are NOT touched: the drift is introduced in the
          // database, at runtime.
          const driftedUrl = await seedReleasedBaseline(CURRENT_MIGRATIONS_PG)
          const driftedName = migrationNames(CURRENT_MIGRATIONS_PG).at(-1)
          try {
            expect(driftedName).toBeDefined()

            // Positive control: the SAME construction, uncorrupted, exits 0. That
            // is what makes the exit 1 below attributable to the drift rather
            // than to `--check` failing on a current database.
            const healthy = await captureCliCommand('migrate', [configPath, '--check'], {
              env: migrateEnv(driftedUrl),
            })
            expect(healthy.exitCode).toBe(0)

            await seedBaselineRows(driftedUrl, [
              `UPDATE drizzle.__drizzle_migrations
                 SET hash = 'not-the-hash-of-the-shipped-file'
                 WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations)`,
            ])
            const before = await appliedMigrationCount(driftedUrl)

            const { exitCode, stderr } = await captureCliCommand(
              'migrate',
              [configPath, '--check'],
              { env: migrateEnv(driftedUrl) }
            )

            expect(exitCode).toBe(1)
            expect(stderr).toContain(driftedName!)

            // Wrote nothing — a check that "repaired" the stored hash would erase
            // the only evidence the operator has.
            expect(await appliedMigrationCount(driftedUrl)).toBe(before)
          } finally {
            await dropReleasedBaseline(driftedUrl)
          }
        })

        await test.step('CLI-MIGRATE-032: --check lists a pending config-table change and never calls that database current', async () => {
          const pendingUrl = await seedReleasedBaseline(CURRENT_MIGRATIONS_PG)
          const beforePath = await createTempConfigFile(appsConfig('single-line-text'), 'json')
          const afterPath = await createTempConfigFile(appsConfig('long-text'), 'json')
          try {
            const migrated = await captureCliCommand('migrate', [beforePath], {
              env: migrateEnv(pendingUrl),
            })
            expect(migrated.exitCode).toBe(0)

            const { exitCode, stdout } = await captureCliCommand(
              'migrate',
              [afterPath, '--check'],
              { env: migrateEnv(pendingUrl) }
            )
            expect(linesNaming(stdout, 'apps').join('\n')).toMatch(/would alter table/i)
            expect(stdout).toMatch(/ALTER COLUMN "?api_token"? TYPE TEXT/i)
            expect(stdout).not.toContain('This database is at the current schema')
            expect(exitCode).toBe(0)
            expect(await columnType(pendingUrl, 'apps', 'api_token')).toBe('character varying')
          } finally {
            await cleanupTempConfigFile(beforePath)
            await cleanupTempConfigFile(afterPath)
            await dropReleasedBaseline(pendingUrl)
          }
        })

        await test.step('CLI-MIGRATE-033: the help says --check covers config tables and exits 0 on safe pending changes', async () => {
          const { exitCode, stdout } = await captureCliCommand('migrate', ['--help'])
          expect(exitCode).toBe(0)
          const help = stdout.replace(/\s+/g, ' ')
          expect(help).toMatch(/--check[^.]*config tables?/i)
          expect(help).toMatch(/0 [^.]*pending[^.]*safe/i)
        })

        await test.step('CLI-MIGRATE-015: a failure reports the driver own message, not the drizzle Failed query wrapper', async () => {
          // A previous-release database whose upgrade is obstructed: a relation a pending
          // migration will CREATE is already present, so
          // `drizzle/20260826115558_crazy_beyonder/migration.sql` fails with `already exists`. A
          // `catch:` that stringifies the `DrizzleQueryError` yields `Failed query: …` with the
          // driver's real message two `.cause` hops away.
          const obstructedUrl = await seedReleasedBaseline()
          try {
            await seedBaselineRows(obstructedUrl, [
              `CREATE TABLE "auth"."oauth_resource" (id text PRIMARY KEY)`,
            ])

            const { exitCode, stderr } = await captureCliCommand('migrate', [configPath], {
              env: migrateEnv(obstructedUrl),
            })

            // Names WHAT went wrong and WHERE, in the driver's own words — the
            // only form an operator can act on. On stderr, because `printFailure`
            // writes there by contract; asserting this on stdout would match
            // against an empty string and could never fail.
            expect(exitCode).not.toBe(0)
            expect(stderr).toMatch(/already exists/i)
            expect(stderr).toContain('oauth_resource')

            // The failure was real, not a message printed over a successful run —
            // the migration set did not reach the current build's entry count.
            expect(await appliedMigrationCount(obstructedUrl)).toBeLessThan(
              migrationCount(CURRENT_MIGRATIONS_PG)
            )
          } finally {
            await dropReleasedBaseline(obstructedUrl)
          }
        })

        // PHASE 3 — pricing lookup-table and table-removal changes from the plan
        // (-018, -022, -019, -021, -020). It runs on its OWN freshly-seeded baseline,
        // like each Phase 2 refusal, because it needs a lookup-backed table and a
        // populated table the config later drops — states Phase 1's database is never
        // in.
        const lookupUrl = await seedReleasedBaseline()
        const lookupPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')
        const secondLookupPath = await createTempConfigFile(LOOKUP_SECOND_CONFIG, 'json')
        const unrelatedEditPath = await createTempConfigFile(LOOKUP_UNRELATED_EDIT_CONFIG, 'json')
        const withArchivePath = await createTempConfigFile(LOOKUP_WITH_ARCHIVE_CONFIG, 'json')
        try {
          await test.step('CLI-MIGRATE-018: a second lookup plans a view rebuild and nothing against the base table', async () => {
            await captureCliCommand('migrate', [lookupPath], { env: migrateEnv(lookupUrl) })

            const { exitCode, stdout } = await captureCliCommand(
              'migrate',
              [secondLookupPath, '--dry-run'],
              { env: migrateEnv(lookupUrl) }
            )

            expect(exitCode).toBe(0)
            expect(stdout).not.toMatch(/ALTER TABLE correspondances ADD COLUMN/)
            expect(stdout).not.toMatch(/ADD COLUMN (name_target|programme_name)/)
            expect(stdout).not.toMatch(/would (alter|recreate) table correspondances_base/)
            expect(stdout).toMatch(/would rebuild view correspondances/)
          })

          await test.step('CLI-MIGRATE-026: a view the engine now writes differently is named in the plan, then rebuilt', async () => {
            await installOlderLookupView(lookupUrl)
            const { exitCode, stdout } = await captureCliCommand(
              'migrate',
              [lookupPath, '--dry-run'],
              { env: migrateEnv(lookupUrl) }
            )
            expect(exitCode).toBe(0)
            expect(stdout).toMatch(/would rebuild view correspondances/)
            await captureCliCommand('migrate', [lookupPath], { env: migrateEnv(lookupUrl) })
          })

          await test.step('CLI-MIGRATE-022: an edit to the plain parent plans nothing against the lookup-backed table', async () => {
            const { exitCode, stdout } = await captureCliCommand(
              'migrate',
              [unrelatedEditPath, '--dry-run'],
              { env: migrateEnv(lookupUrl) }
            )

            expect(exitCode).toBe(0)
            expect(stdout).toMatch(/ADD COLUMN unrelated_note/)
            expect(
              linesNaming(stdout, 'correspondances_base').every((line) => /unchanged/.test(line))
            ).toBe(true)
            expect(stdout).not.toMatch(/ADD COLUMN name_target/)
          })

          await test.step('CLI-MIGRATE-019: removing a populated table shows the DROP and refuses the plan', async () => {
            await captureCliCommand('migrate', [withArchivePath], { env: migrateEnv(lookupUrl) })
            await seedLookupAndArchiveRows(lookupUrl)

            const { exitCode, stdout, stderr } = await captureCliCommand(
              'migrate',
              [lookupPath, '--dry-run'],
              { env: migrateEnv(lookupUrl) }
            )

            expect(stdout).toMatch(/would drop table archived_campaigns \(3 rows\)/)
            expect(stdout).toMatch(/DROP TABLE archived_campaigns/)
            expect(exitCode).toBe(1)
            expect(stderr).toMatch(/--allow-destructive/)
          })

          await test.step('CLI-MIGRATE-021: --check refuses the same plan', async () => {
            const { exitCode, stderr } = await captureCliCommand(
              'migrate',
              [lookupPath, '--check'],
              {
                env: migrateEnv(lookupUrl),
              }
            )

            expect(exitCode).toBe(1)
            expect(stderr).toMatch(/archived_campaigns/)
            expect(stderr).toMatch(/3 rows/)
          })

          await test.step('CLI-MIGRATE-020, CLI-MIGRATE-034, CLI-MIGRATE-035: the drop applies only with --allow-destructive, nothing else is lost, the archive entries keep no values, and its open signing requests are let go', async () => {
            await seedArchiveActivity(lookupUrl)
            await seedArchiveSigningRequests(lookupUrl)
            const refused = await captureCliCommand('migrate', [lookupPath], {
              env: migrateEnv(lookupUrl),
            })
            expect(refused.exitCode).toBe(1)
            expect(await rowCount(lookupUrl, 'archived_campaigns')).toBe(3)

            const applied = await captureCliCommand(
              'migrate',
              [lookupPath, '--allow-destructive'],
              {
                env: migrateEnv(lookupUrl),
              }
            )
            expect(applied.exitCode).toBe(0)
            expect(await baselineRelationExists(lookupUrl, 'public.archived_campaigns')).toBe(false)
            expect(await rowCount(lookupUrl, 'correspondances')).toBe(2)

            const archived = await activityEntriesOf(lookupUrl, 'archived_campaigns')
            expect(archived.map((entry) => entry.action)).toEqual(['create', 'update'])
            for (const entry of archived) {
              const changes = (entry.changes ?? {}) as { before?: unknown; after?: unknown }
              expect(changes.before).toBeUndefined()
              expect(changes.after).toBeUndefined()
            }
            expect(JSON.stringify(archived)).not.toContain('CAMP-2024-A')
            expect(await activityEntriesOf(lookupUrl, 'programmes')).toEqual([
              {
                action: 'update',
                changes: {
                  before: { nom_registre: 'Reliure Fine' },
                  after: { nom_registre: 'Reliure Fine et Dorure' },
                },
              },
            ])

            const kept = await signingRetentionOf(lookupUrl)
            expect(kept['capture-on-archive']?.due).toBe(true)
            expect(kept['open-offer-on-archive']?.due).toBe(true)
            expect(kept['ended-offer-on-archive']?.keepUntil).toBe('2032-11-29')
            expect(kept['open-offer-on-programme']?.keepUntil).toBeNull()
          })

          await test.step('CLI-MIGRATE-036: on its own baseline, a drop deletes the shares, grants, comments and notifications of the dropped table and leaves those of another', async () => {
            const scopedUrl = await seedReleasedBaseline()
            const scopedPath = await createTempConfigFile(scopedLookupConfig(true), 'json')
            const unscopedPath = await createTempConfigFile(scopedLookupConfig(false), 'json')
            try {
              await captureCliCommand('migrate', [scopedPath], { env: migrateEnv(scopedUrl) })
              await seedLookupAndArchiveRows(scopedUrl)
              await seedRecordCompanions(scopedUrl)
              const applied = await captureCliCommand(
                'migrate',
                [unscopedPath, '--allow-destructive'],
                { env: migrateEnv(scopedUrl) }
              )
              expect(applied.exitCode, applied.stderr).toBe(0)
              expect(await baselineRelationExists(scopedUrl, 'public.archived_campaigns')).toBe(
                false
              )
              expect(await companionsNaming(scopedUrl, 'archived_campaigns')).toEqual({
                shares: 0,
                grants: 0,
                comments: 0,
                notifications: 0,
              })
              const leftovers = await queryBaseline<{ text: string | null }>(
                scopedUrl,
                `SELECT string_agg(guest_email, ',') AS text FROM system.record_comments`
              )
              expect(leftovers.text ?? '').not.toContain('lena.brandt@alumni.example')
              expect(await companionsNaming(scopedUrl, 'programmes')).toEqual({
                shares: 1,
                grants: 1,
                comments: 1,
                notifications: 1,
              })
            } finally {
              await cleanupTempConfigFile(scopedPath)
              await cleanupTempConfigFile(unscopedPath)
              await dropReleasedBaseline(scopedUrl)
            }
          })

          await test.step('CLI-MIGRATE-039: on its own baseline, a drop clears the arguments and answers of the MCP calls about the dropped table and keeps those about another', async () => {
            const trailUrl = await seedReleasedBaseline()
            const folder = await mkdtemp(join(tmpdir(), 'sovrium-migrate-files-'))
            const filedPath = await createTempConfigFile(filedCampaignsConfig(true), 'json')
            const unfiledPath = await createTempConfigFile(filedCampaignsConfig(false), 'json')
            try {
              const env = localStorageEnv(trailUrl, folder)
              await captureCliCommand('migrate', [filedPath], { env })
              await seedCampaignRecords(trailUrl)
              await seedBaselineRows(trailUrl, [
                trailCallRow(
                  'call-campaign',
                  'upgrading-app_archived_campaigns_read',
                  { id: '1' },
                  { id: '1', code: 'CAMP-2024-A', brief: 'brief-camp-2024-a.pdf' }
                ),
                trailCallRow(
                  'call-programme',
                  'upgrading-app_programmes_read',
                  { id: '1' },
                  { id: '1', nom_registre: 'Reliure Fine' }
                ),
                `INSERT INTO system.ai_tool_call_records (call_id, table_name, record_id) VALUES
                   ('call-campaign', 'archived_campaigns', '1'), ('call-programme', 'programmes', '1')`,
              ])
              const applied = await captureCliCommand(
                'migrate',
                [unfiledPath, '--allow-destructive'],
                { env }
              )
              expect(applied.exitCode, applied.stderr).toBe(0)
              const calls = await trailCalls(trailUrl)
              expect(calls['call-campaign']).toEqual({
                tool: 'upgrading-app_archived_campaigns_read',
                caller: 'admin-ines',
                input: null,
                output: null,
              })
              expect(calls['call-programme']?.output).toEqual({
                id: '1',
                nom_registre: 'Reliure Fine',
              })
            } finally {
              await cleanupTempConfigFile(filedPath)
              await cleanupTempConfigFile(unfiledPath)
              await rm(folder, { recursive: true, force: true })
              await dropReleasedBaseline(trailUrl)
            }
          })

          await test.step('CLI-MIGRATE-040: on a database of the release before, the upgrade clears the arguments and answers of the calls logged then, and keeps who called which tool and when', async () => {
            const beforeFolder = await migrationsBeforeTrailRecords()
            const upgradeUrl = await seedReleasedBaseline(beforeFolder)
            const upgradePath = await createTempConfigFile(filedCampaignsConfig(true), 'json')
            try {
              await seedBaselineRows(upgradeUrl, [
                trailCallRow(
                  'call-before-upgrade',
                  'upgrading-app_programmes_read',
                  { id: '1' },
                  { id: '1', nom_registre: 'Reliure Fine', contact: 'Lena Brandt' }
                ),
              ])
              const timeOf = () =>
                queryBaseline<{ created_at: string }>(
                  upgradeUrl,
                  `SELECT created_at::text FROM system.ai_tool_calls WHERE id = 'call-before-upgrade'`
                )
              const before = await timeOf()
              const applied = await captureCliCommand('migrate', [upgradePath], {
                env: migrateEnv(upgradeUrl),
              })
              expect(applied.exitCode, applied.stderr).toBe(0)
              const calls = await trailCalls(upgradeUrl)
              expect(calls['call-before-upgrade']).toEqual({
                tool: 'upgrading-app_programmes_read',
                caller: 'admin-ines',
                input: null,
                output: null,
              })
              expect((await timeOf()).created_at).toBe(before.created_at)
            } finally {
              await cleanupTempConfigFile(upgradePath)
              await rm(beforeFolder, { recursive: true, force: true })
              await dropReleasedBaseline(upgradeUrl)
            }
          })
        } finally {
          await cleanupTempConfigFile(lookupPath)
          await cleanupTempConfigFile(secondLookupPath)
          await cleanupTempConfigFile(unrelatedEditPath)
          await cleanupTempConfigFile(withArchivePath)
          await dropReleasedBaseline(lookupUrl)
        }

        // PHASE 4 — a table becoming view-backed, and back, read off the dry-run plan
        // and applied (-023, -025, -024, -025). It runs on its OWN freshly-seeded
        // baseline, like Phase 3, because it needs `correspondances` to start as a
        // populated PLAIN table — a state no earlier phase leaves.
        const topologyUrl = await seedReleasedBaseline()
        const plainPath = await createTempConfigFile(LOOKUP_PLAIN_CONFIG, 'json')
        const topologyLookupPath = await createTempConfigFile(LOOKUP_CONFIG, 'json')
        try {
          await captureCliCommand('migrate', [plainPath], { env: migrateEnv(topologyUrl) })
          await seedCorrespondances(topologyUrl)

          await test.step('CLI-MIGRATE-023: the first lookup plans a rename to the base table, never a new one', async () => {
            const { exitCode, stdout } = await captureCliCommand(
              'migrate',
              [topologyLookupPath, '--dry-run'],
              { env: migrateEnv(topologyUrl) }
            )

            expect(exitCode).toBe(0)
            expect(stdout).toMatch(
              /would rename table correspondances to correspondances_base \(rows kept\)/
            )
            expect(stdout).toContain('ALTER TABLE correspondances RENAME TO correspondances_base')
            expect(stdout).toMatch(/would rebuild view correspondances/)
            expect(stdout).not.toMatch(/would create table correspondances_base/)
            expect(await relationKind(topologyUrl, 'correspondances')).toBe('table')
          })

          await test.step('CLI-MIGRATE-025: applying that plan renames the table and keeps both rows', async () => {
            const { exitCode } = await captureCliCommand('migrate', [topologyLookupPath], {
              env: migrateEnv(topologyUrl),
            })

            expect(exitCode).toBe(0)
            expect(await relationKind(topologyUrl, 'correspondances')).toBe('view')
            expect(await rowCount(topologyUrl, 'correspondances_base')).toBe(2)
            expect(await rowCount(topologyUrl, 'correspondances')).toBe(2)
          })

          await test.step('CLI-MIGRATE-024: removing the last lookup plans the view drop and the rename back, nothing against the view', async () => {
            const { exitCode, stdout } = await captureCliCommand(
              'migrate',
              [plainPath, '--dry-run'],
              { env: migrateEnv(topologyUrl) }
            )

            expect(exitCode).toBe(0)
            expect(stdout).toMatch(
              /would rename table correspondances_base to correspondances \(rows kept\)/
            )
            const dropView = stdout.indexOf('DROP VIEW IF EXISTS correspondances')
            const rename = stdout.indexOf(
              'ALTER TABLE correspondances_base RENAME TO correspondances'
            )
            expect(dropView).toBeGreaterThanOrEqual(0)
            expect(rename).toBeGreaterThan(dropView)
            expect(stdout).not.toMatch(/would (create|alter|recreate) table correspondances\b/)
            expect(stdout).not.toMatch(/name_target/)
            expect(await relationKind(topologyUrl, 'correspondances')).toBe('view')
          })

          await test.step('CLI-MIGRATE-025: applying the reverse plan leaves a plain table with both rows', async () => {
            const { exitCode } = await captureCliCommand('migrate', [plainPath], {
              env: migrateEnv(topologyUrl),
            })

            expect(exitCode).toBe(0)
            expect(await relationKind(topologyUrl, 'correspondances')).toBe('table')
            expect(await relationKind(topologyUrl, 'correspondances_base')).toBe('absent')
            expect(await rowCount(topologyUrl, 'correspondances')).toBe(2)
          })
        } finally {
          await cleanupTempConfigFile(plainPath)
          await cleanupTempConfigFile(topologyLookupPath)
          await dropReleasedBaseline(topologyUrl)
        }

        // PHASE 5 — a uniqueness change, planned and applied on EACH engine against
        // its own fresh database (-027, -028): the phases above are Postgres-only.
        await test.step('CLI-MIGRATE-027: the plan names the unique constraint or index each field gets, then none once applied', async () => {
          await expectDryRunToListTheUniqueConstraints()
        })

        await test.step('CLI-MIGRATE-028: duplicate values refuse the plan and the apply, naming table, field and value', async () => {
          await expectDuplicatesToRefuseThePlanAndTheApply()
        })

        await test.step('CLI-MIGRATE-031: a required field with no default over existing rows refuses the plan and the apply, naming table, field and row count', async () => {
          await expectRequiredFieldWithoutDefaultToRefuseThePlanAndTheApply()
        })

        await test.step('CLI-MIGRATE-029: a SQLite rebuild plan names each hand-made index or trigger it will not recreate', async () => {
          await expectDryRunToNameTheHandMadeObjectsItWillNotRecreate()
        })

        await test.step('CLI-MIGRATE-030: --check names the migrations by the checkout folder from source, and as embedded from the binary', async () => {
          await expectMigrationsLineToNameWhatOutlivesTheRun()
        })

        // PHASE 6 — the files of a dropped table, uploaded and filed as a user
        // does, on each store (-037, -038, -041, -042): each boots its own app.
        await test.step('CLI-MIGRATE-037, CLI-MIGRATE-038: on a local folder, a drop removes the files only the dropped table held, keeps the ones a declared table holds, and names the one it could not remove', async () => {
          const directory = await mkdtemp(join(tmpdir(), 'sovrium-migrate-files-'))
          const local = { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: directory }
          try {
            const app = await startServerWithSchema(campaignFilesApp(true), {
              env: local,
              freshDatabase: true,
            })
            await createAuthenticatedAdmin()
            const { live, autumn, winter } = await fileCampaigns(request)
            const stuck = await uploadBrief(request, 'brief-summer-2024.pdf')
            await fileBrief(request, 'campaigns_archive', 'SUMMER-2024', stuck)
            await rm(join(directory, stuck))
            await mkdir(join(directory, stuck, 'held'), { recursive: true })

            const applied = await dropCampaignArchive(app.databaseUrl ?? '', local)

            expect(applied.exitCode, applied.stderr).toBe(0)
            expect(
              await baselineRelationExists(app.databaseUrl ?? '', 'public.campaigns_archive')
            ).toBe(false)
            expect(existsSync(join(directory, winter))).toBe(false)
            expect(existsSync(join(directory, live))).toBe(true)
            expect(existsSync(join(directory, autumn))).toBe(true)
            expect(await cataloguedKeys(app.databaseUrl ?? '')).toEqual([autumn, live].sort())
            expect(`${applied.stdout}\n${applied.stderr}`).toContain(stuck)
            const owed = await queryBaseline<{ keys: string[] | null }>(
              app.databaseUrl ?? '',
              `SELECT array_agg(key) AS keys FROM system.owed_object_deletes`
            )
            expect(owed.keys ?? []).toContain(stuck)
          } finally {
            await rm(directory, { recursive: true, force: true })
          }
        })

        await test.step("CLI-MIGRATE-041: on the database's own store, a drop removes the catalog entry and bytes of the files only the dropped table held", async () => {
          const app = await startServerWithSchema(campaignFilesApp(true), {
            env: { STORAGE_PROVIDER: 'bytea' },
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          const { live, autumn } = await fileCampaigns(request)

          const applied = await dropCampaignArchive(app.databaseUrl ?? '', {
            STORAGE_PROVIDER: 'bytea',
          })

          expect(applied.exitCode, applied.stderr).toBe(0)
          const held = await queryBaseline<{ keys: string[] | null }>(
            app.databaseUrl ?? '',
            `SELECT array_agg(m.key ORDER BY m.key) AS keys
               FROM system.file_storage_bytea b
               JOIN system.file_storage_metadata m ON m.id = b.metadata_id`
          )
          expect(held.keys ?? []).toEqual([autumn, live].sort())
          expect(await cataloguedKeys(app.databaseUrl ?? '')).toEqual([autumn, live].sort())
        })

        await test.step('CLI-MIGRATE-042: on an S3-compatible store, a drop removes the objects only the dropped table held and keeps the others', async () => {
          await storage.setup()
          const app = await startServerWithSchema(campaignFilesApp(true), {
            env: storage.getEnv(),
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          const { live, autumn, winter } = await fileCampaigns(request)

          const applied = await dropCampaignArchive(app.databaseUrl ?? '', storage.getEnv())

          expect(applied.exitCode, applied.stderr).toBe(0)
          await storage.assertFileNotExists(winter)
          await storage.assertFileExists(live)
          await storage.assertFileExists(autumn)
          expect(await cataloguedKeys(app.databaseUrl ?? '')).toEqual([autumn, live].sort())
        })

        await test.step("CLI-MIGRATE-048: a drop removes the dropped table's comments, their files and the files' bytes, on SQLite and PostgreSQL, and keeps a declared table's comment files", async () => {
          await expectDroppedTableCommentFilesRemoved({
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            executeQuery,
          })
        })

        // PHASE 7 — a field type change is planned as what PostgreSQL will run, and
        // applied keeping every value (-043 to -047): each on its own workspace.
        await test.step('CLI-MIGRATE-043: a field a formula reads, changed from integer to number, is called safe and applied keeping every value', async () => {
          await expectFormulaReadFieldToBecomeNumber()
        })

        await test.step('CLI-MIGRATE-044: every statement the dry run prints for that change runs on the database as it stands', async () => {
          await expectDryRunStatementsToRunOnTheDatabase()
        })

        await test.step('CLI-MIGRATE-045: a rebuild over a value the new type cannot hold refuses the plan and the apply, naming table and field, keeping every value', async () => {
          await expectUnconvertibleRebuildToRefuseThePlanAndTheApply()
        })

        await test.step('CLI-MIGRATE-046: short text holding whole numbers changed to integer is called safe and converted', async () => {
          await expectWholeNumberTextToBecomeInteger()
        })

        await test.step('CLI-MIGRATE-047: an in-place type change over a value it cannot survive refuses the plan and the apply, naming table and field, keeping every value', async () => {
          await expectUnconvertibleInPlaceChangeToRefuseThePlanAndTheApply()
        })

        // PHASE 8 — a rename and a removal beside a changed formula, on each engine
        // (-051): each on its own workspace.
        await test.step('CLI-MIGRATE-051: beside a changed formula, a rename is named by the plan and carried, and a removal of a filled field is refused by every mode', async () => {
          for (const dialect of ['sqlite', 'postgres'] as const) {
            await expectRenameBesideAChangedFormulaToBePlannedAndCarried(dialect)
            await expectRemovalBesideAChangedFormulaToBeRefused(dialect)
          }
          await expectLateRebuildRefusalToBePlanned()
        })
      } finally {
        await cleanupTempConfigFile(configPath)
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )
})
