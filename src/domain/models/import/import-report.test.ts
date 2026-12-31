/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { IMPORT_REPORT_FORMAT, importReportSchema } from './import-report'

/** Decoded with strict keys, as the report contract is read: an undeclared key is refused. */
const decode = (value: unknown): { readonly _tag: 'Success' | 'Failure' } => ({
  _tag: Schema.decodeUnknownResult(importReportSchema, { onExcessProperty: 'error' })(value)._tag,
})

const dryRun = {
  format: IMPORT_REPORT_FORMAT,
  version: 1,
  source: { input: './snapshots/crm', tool: 'airtable', exportKind: 'api', forced: false },
  unmapped: [
    {
      domain: 'tables',
      source: 'Deals.Health score (aiText)',
      kind: 'field-type',
      reason: 'Airtable AI fields have no Sovrium equivalent; the generated text is kept',
      fallback: 'long-text',
    },
  ],
  todo: [
    {
      domain: 'tables',
      target: 'tables.deals.fields.weighted_value',
      original: 'IF({Stage} = "Won", {Amount}, {Amount} * {Probability})',
      reason: 'The formula did not translate; the field holds its last computed values',
    },
  ],
  tables: {
    created: [{ name: 'deals', source: 'Deals', fields: 6 }],
    fields: [
      {
        table: 'deals',
        field: 'amount',
        sourceType: 'currency',
        type: 'currency',
        outcome: 'mapped',
      },
    ],
    views: [{ table: 'deals', view: 'Pipeline', kind: 'kanban', outcome: 'reported' }],
    neverImportable: [{ what: 'Airtable automations', reason: 'No API or export exposes them' }],
  },
  automations: {
    created: [
      {
        name: 'notify-won-deal',
        source: 'Notify won deal',
        enabled: false,
        sourceActive: true,
        todos: 0,
      },
    ],
    connections: [{ name: 'slack', library: 'slack' }],
    env: ['SLACK_BOT_TOKEN'],
    neverImportable: [],
  },
}

describe('importReportSchema', () => {
  test('decodes a dry run with a tables and an automations section', () => {
    expect(decode(dryRun)._tag).toBe('Success')
  })

  test('decodes a written run with seed files under seed/import and an apply summary', () => {
    const written = {
      ...dryRun,
      written: {
        config: 'app.yaml',
        sidecars: [],
        importLines: [],
        seedFiles: ['seed/import/deals.yaml'],
        assets: 3,
        gitignore: ['seed/import/'],
        unchanged: false,
        applied: [{ table: 'deals', inserted: 42, updated: 0, unchanged: 0 }],
      },
    }
    expect(decode(written)._tag).toBe('Success')
  })

  test('refuses an automation reported as enabled: every import lands disabled', () => {
    const automations = {
      ...dryRun.automations,
      created: [{ ...dryRun.automations.created[0], enabled: true }],
    }
    expect(decode({ ...dryRun, automations })._tag).toBe('Failure')
  })

  test('refuses a key the contract does not declare', () => {
    expect(decode({ ...dryRun, token: 'pat-123' })._tag).toBe('Failure')
  })

  test('accepts the pending pages notice of a binary with no page converter', () => {
    const pages = { status: 'pending', message: 'pages: pending the pages converter' }
    expect(decode({ ...dryRun, pages })._tag).toBe('Success')
  })

  test("accepts the page converter's converted section", () => {
    const pages = {
      status: 'converted',
      source: 'notion',
      facts: 'notion/2026-10-19',
      created: [{ name: 'handbook', path: '/handbook', file: 'Handbook.html', nodes: 2 }],
      refused: [],
      unbound: [],
      unmapped: [],
      offScale: [],
      forms: [],
      literalTokens: [],
      leftBehind: [],
      structure: [{ page: 'handbook', nodes: 2, depth: 1, types: { text: 2 } }],
      templates: { created: false },
    }
    expect(decode({ ...dryRun, pages })._tag).toBe('Success')
  })

  test('refuses a pages section that is neither pending nor converted', () => {
    expect(decode({ ...dryRun, pages: { created: [{ path: '/about' }] } })._tag).toBe('Failure')
  })
})

/** A Supabase run: a translated owner rule, an unmapped policy, accounts and a bucket. */
const supabaseRun = {
  ...dryRun,
  source: {
    input: 'supabase:$env.SUPABASE_DB_URL',
    tool: 'supabase',
    exportKind: 'postgres',
    forced: false,
  },
  permissions: {
    tables: [
      {
        table: 'todos',
        source: 'todos',
        rowSecurity: 'enabled',
        operations: [
          {
            operation: 'read',
            outcome: 'translated',
            grant: 'authenticated',
            ownerField: 'owner_id',
          },
          { operation: 'create', outcome: 'closed' },
          { operation: 'update', outcome: 'closed' },
          { operation: 'delete', outcome: 'closed' },
        ],
        policies: [
          {
            policy: 'Owners read their todos',
            command: 'SELECT',
            roles: ['authenticated'],
            expression: '(( SELECT auth.uid() AS uid) = owner_id)',
            outcome: 'mapped',
          },
          {
            policy: 'Team members insert',
            command: 'INSERT',
            roles: ['authenticated'],
            expression: '(team_id IN ( SELECT memberships.team_id FROM memberships))',
            outcome: 'unmapped',
            reason: 'A sub-select is not translated: the operation is closed to admins',
          },
        ],
      },
    ],
  },
  auth: {
    accounts: 2,
    invitations: 1,
    skipped: [{ reason: 'anonymous', count: 3 }],
    passwords: 'not-imported',
    message: 'No password was carried over: each person sets one by resetting it.',
  },
  buckets: {
    created: [{ name: 'avatars', source: 'avatars', public: true, files: 2, skipped: 0 }],
    storagePolicies: ['Avatar owners upload'],
  },
}

describe('importReportSchema for a source with access rules, accounts and buckets', () => {
  test('decodes the permissions, auth and buckets sections', () => {
    expect(decode(supabaseRun)._tag).toBe('Success')
  })

  test('refuses a report claiming a password was carried over', () => {
    expect(
      decode({ ...supabaseRun, auth: { ...supabaseRun.auth, passwords: 'imported' } })._tag
    ).toBe('Failure')
  })

  test('refuses an operation outcome other than translated or closed', () => {
    const [table] = supabaseRun.permissions.tables
    const bad = {
      ...supabaseRun,
      permissions: {
        tables: [{ ...table, operations: [{ operation: 'read', outcome: 'opened' }] }],
      },
    }
    expect(decode(bad)._tag).toBe('Failure')
  })
})
