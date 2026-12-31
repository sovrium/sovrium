/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CanonicalBaseSchema, CanonicalValueSchema } from './canonical-base'

const decodeBase = Schema.decodeUnknownResult(CanonicalBaseSchema)
const decodeValue = Schema.decodeUnknownResult(CanonicalValueSchema)

const crmBase = {
  tool: 'airtable',
  sourceId: 'appX9kQ2vLmN7',
  name: 'Northwind CRM',
  tables: [
    {
      sourceId: 'tblCompanies',
      name: 'Companies',
      fields: [
        { sourceId: 'fldName', name: 'Name', sourceType: 'singleLineText', primary: true },
        {
          sourceId: 'fldTier',
          name: 'Tier',
          sourceType: 'singleSelect',
          options: { choices: [{ name: 'Enterprise' }, { name: 'Growth' }] },
        },
      ],
      views: [
        {
          sourceId: 'viwAll',
          name: 'All companies',
          kind: 'grid',
          filters: [{ field: 'fldTier', operator: 'is', value: 'Enterprise' }],
          sorts: [{ field: 'fldName', direction: 'asc' }],
          visibleFields: ['fldName', 'fldTier'],
        },
      ],
      records: [
        {
          sourceId: 'rec8kQ2',
          values: { fldName: 'Acme Corporation', fldTier: 'Enterprise' },
          createdAt: '2025-03-04T09:12:00.000Z',
        },
      ],
    },
  ],
  users: [{ email: 'ines@northwind.example', name: 'Inès Moreau' }],
  neverImportable: [{ what: 'Airtable automations', reason: 'No API or export exposes them' }],
}

describe('CanonicalBaseSchema', () => {
  test('decodes a base with a table, a grid view and a record', () => {
    expect(decodeBase(crmBase)._tag).toBe('Success')
  })

  test('refuses a view kind outside the closed list', () => {
    const table = {
      ...crmBase.tables[0],
      views: [{ ...crmBase.tables[0]!.views[0], kind: 'gantt' }],
    }
    expect(decodeBase({ ...crmBase, tables: [table] })._tag).toBe('Failure')
  })
})

describe('CanonicalValueSchema', () => {
  test('decodes scalars, links, attachments, users and lists of them', () => {
    for (const value of [
      'Acme',
      42.5,
      true,
      null,
      { kind: 'link', table: 'tblCompanies', record: 'rec8kQ2' },
      { kind: 'user', email: 'ines@northwind.example' },
      [
        {
          kind: 'attachment',
          asset: 'assets/' + 'c'.repeat(64) + '.pdf',
          filename: 'contract.pdf',
        },
        { kind: 'attachment', filename: 'skipped.png' },
      ],
    ])
      expect(decodeValue(value)._tag).toBe('Success')
  })

  test('refuses an attachment pointing outside the snapshot assets', () => {
    expect(
      decodeValue({ kind: 'attachment', asset: '../secrets.txt', filename: 'secrets.txt' })._tag
    ).toBe('Failure')
  })

  test('refuses a non-finite number', () => {
    expect(decodeValue(Number.POSITIVE_INFINITY)._tag).toBe('Failure')
  })
})

/** A Supabase project: one owned table under RLS, its accounts and a public bucket. */
const supabaseProject = {
  tool: 'supabase',
  sourceId: 'public',
  name: 'Tasks app',
  tables: [
    {
      sourceId: 'public.todos',
      name: 'todos',
      fields: [
        { sourceId: 'id', name: 'id', sourceType: 'bigint', primary: true },
        { sourceId: 'owner_id', name: 'owner_id', sourceType: 'auth.users' },
      ],
      views: [],
      records: [],
      rowSecurity: {
        enabled: true,
        policies: [
          {
            name: 'Owners read their todos',
            permissive: true,
            roles: ['authenticated'],
            command: 'SELECT',
            using: '(( SELECT auth.uid() AS uid) = owner_id)',
          },
        ],
      },
    },
  ],
  users: [
    { email: 'maya@tasks.example', name: 'Maya Chen' },
    { email: 'leo@tasks.example', state: 'invited' },
  ],
  skippedUsers: [{ reason: 'anonymous', count: 3 }],
  buckets: [
    {
      sourceId: 'avatars',
      name: 'avatars',
      public: true,
      maxFileSize: 2_097_152,
      allowedMimeTypes: ['image/png'],
      objects: [
        {
          path: 'maya/face.png',
          asset: `assets/${'d'.repeat(64)}.png`,
          mimeType: 'image/png',
          size: 5120,
        },
        { path: 'leo/face.png' },
      ],
    },
  ],
  neverImportable: [],
}

describe('CanonicalBaseSchema for a source with its own accounts, security and files', () => {
  test('decodes row-level security, account states, skipped accounts and buckets', () => {
    expect(decodeBase(supabaseProject)._tag).toBe('Success')
  })

  test('keeps every other source valid without them', () => {
    expect(decodeBase(crmBase)._tag).toBe('Success')
  })

  test('refuses a policy command outside the five PostgreSQL ones', () => {
    const [table] = supabaseProject.tables
    const bad = {
      ...supabaseProject,
      tables: [
        {
          ...table,
          rowSecurity: {
            enabled: true,
            policies: [{ ...table?.rowSecurity.policies[0], command: 'TRUNCATE' }],
          },
        },
      ],
    }
    expect(decodeBase(bad)._tag).toBe('Failure')
  })

  test('refuses an object whose bytes point outside the snapshot assets', () => {
    const [bucket] = supabaseProject.buckets
    const bad = {
      ...supabaseProject,
      buckets: [{ ...bucket, objects: [{ path: 'x.png', asset: '../.env' }] }],
    }
    expect(decodeBase(bad)._tag).toBe('Failure')
  })

  test('refuses an account state other than unclaimed or invited', () => {
    const bad = { ...supabaseProject, users: [{ email: 'a@b.example', state: 'confirmed' }] }
    expect(decodeBase(bad)._tag).toBe('Failure')
  })
})

const valueTag = (value: unknown) => Schema.decodeUnknownExit(CanonicalValueSchema)(value)._tag

describe('CanonicalValueSchema, user email', () => {
  test('refuses an undotted or over-long collaborator email', () => {
    expect(valueTag({ kind: 'user', email: 'ines@northwind.example' })).toBe('Success')
    expect(valueTag({ kind: 'user', email: 'ines@localhost' })).toBe('Failure')
    expect(valueTag({ kind: 'user', email: `${'a'.repeat(250)}@example.org` })).toBe('Failure')
  })
})
