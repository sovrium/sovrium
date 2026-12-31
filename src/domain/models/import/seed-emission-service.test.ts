/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { parseSeedJsonl } from '@/domain/models/seed/seed-jsonl'
import {
  assetSegment,
  planAccountSeed,
  planSeedFiles,
  renderSeedJsonl,
} from './seed-emission-service'
import { planTables } from './table-mapper-service'
import { adaptTabularGrid } from './tabular-adapter-service'
import type { CanonicalBase } from './canonical-base'

const invoices = adaptTabularGrid('csv', 'invoices', [
  ['id', 'Number', 'Amount'],
  ['inv_1', 'F-1', '4800.00'],
  ['inv 2', 'F-2', '12'],
])

describe('planSeedFiles', () => {
  test('keys records by source id and merges on source_id', () => {
    const tables = planTables(invoices.base, { tool: 'csv', into: EMPTY_APP })
    const seed = planSeedFiles(invoices.base, tables, invoices.identities)
    expect(seed.files).toEqual([
      {
        table: 'invoices',
        path: 'seed/import/invoices.yaml',
        format: 'yaml',
        identity: 'source-id',
        mergeOn: ['source_id'],
        records: [
          { key: 'inv_1', fields: { source_id: 'inv_1', number: 'F-1', amount: 4800 } },
          { key: 'inv-2', fields: { source_id: 'inv 2', number: 'F-2', amount: 12 } },
        ],
      },
    ])
    expect(seed.section).toEqual({
      tables: [
        {
          table: 'invoices',
          records: 2,
          file: 'seed/import/invoices.yaml',
          format: 'yaml',
          identity: 'source-id',
        },
      ],
      users: 0,
    })
  })
})

describe('planSeedFiles: computed fields', () => {
  test('writes the last values of a kept formula and none for a translated one', () => {
    const base: CanonicalBase = {
      tool: 'airtable',
      sourceId: 'app1',
      name: 'Ops',
      users: [],
      neverImportable: [],
      tables: [
        {
          sourceId: 'tbl1',
          name: 'Tasks',
          views: [],
          fields: [
            { sourceId: 'h', name: 'Hours', sourceType: 'number' },
            {
              sourceId: 'c',
              name: 'Cost',
              sourceType: 'formula',
              options: { formula: '{h} * 80', result: { type: 'number' } },
            },
            {
              sourceId: 'y',
              name: 'Year',
              sourceType: 'formula',
              options: { formula: 'YEAR(TODAY())', result: { type: 'number' } },
            },
          ],
          records: [{ sourceId: 'rec1', values: { h: 2, c: 160, y: 2026 } }],
        },
      ],
    }
    const tables = planTables(base, { tool: 'airtable', into: EMPTY_APP })
    const seed = planSeedFiles(base, tables, { tbl1: 'source-id' })
    expect(seed.files[0]?.records).toEqual([
      { key: 'rec1', fields: { source_id: 'rec1', hours: 2, year: 2026 } },
    ])
  })
})

describe('planSeedFiles: selects', () => {
  test('a record holding an unnamed choice leaves the select empty', () => {
    const base: CanonicalBase = {
      tool: 'airtable',
      sourceId: 'app1',
      name: 'Ops',
      users: [],
      neverImportable: [],
      tables: [
        {
          sourceId: 'tbl1',
          name: 'Tasks',
          views: [],
          fields: [
            {
              sourceId: 's',
              name: 'Stage',
              sourceType: 'singleSelect',
              options: {
                choices: [
                  { id: 'a', name: 'Open' },
                  { id: 'b', name: '' },
                ],
              },
            },
            {
              sourceId: 't',
              name: 'Tags',
              sourceType: 'multipleSelects',
              options: {
                choices: [
                  { id: 'c', name: 'Red' },
                  { id: 'd', name: '' },
                ],
              },
            },
          ],
          records: [
            { sourceId: 'rec1', values: { s: '', t: ['Red', ''] } },
            { sourceId: 'rec2', values: { s: 'Open', t: [''] } },
          ],
        },
      ],
    }
    const tables = planTables(base, { tool: 'airtable', into: EMPTY_APP })
    const seed = planSeedFiles(base, tables, { tbl1: 'source-id' })
    expect(seed.files[0]?.records).toEqual([
      { key: 'rec1', fields: { source_id: 'rec1', tags: ['Red'] } },
      { key: 'rec2', fields: { source_id: 'rec2', stage: 'Open', tags: [] } },
    ])
  })
})

const SHA = 'a'.repeat(64)

/** Two tables linked many-to-many, one record carrying an attachment. */
const linkedBase: CanonicalBase = {
  tool: 'airtable',
  sourceId: 'app1',
  name: 'Ops',
  users: [],
  neverImportable: [],
  tables: [
    {
      sourceId: 'tblP',
      name: 'Projects',
      views: [],
      fields: [
        { sourceId: 'n', name: 'Name', sourceType: 'singleLineText' },
        {
          sourceId: 'c',
          name: 'Client',
          sourceType: 'multipleRecordLinks',
          options: { linkedTableId: 'tblC', inverseLinkFieldId: 'p' },
        },
        { sourceId: 'f', name: 'Files', sourceType: 'multipleAttachments' },
      ],
      records: [
        {
          sourceId: 'recP1',
          values: {
            n: 'Mobile app',
            c: [
              { kind: 'link', table: 'tblC', record: 'recZ' },
              { kind: 'link', table: 'tblC', record: 'recA' },
            ],
            f: [{ kind: 'attachment', asset: `assets/${SHA}.png`, filename: 'logo final.png' }],
          },
        },
        {
          sourceId: 'recP2',
          values: { n: 'Site', c: [{ kind: 'link', table: 'tblC', record: 'recA' }] },
        },
      ],
    },
    {
      sourceId: 'tblC',
      name: 'Clients',
      views: [],
      fields: [
        {
          sourceId: 'p',
          name: 'Projects',
          sourceType: 'multipleRecordLinks',
          options: { linkedTableId: 'tblP', inverseLinkFieldId: 'c' },
        },
      ],
      records: [
        {
          sourceId: 'recA',
          values: {
            p: [
              { kind: 'link', table: 'tblP', record: 'recP1' },
              { kind: 'link', table: 'tblP', record: 'recP2' },
            ],
          },
        },
        {
          sourceId: 'recZ',
          values: { p: [{ kind: 'link', table: 'tblP', record: 'recP1' }] },
        },
      ],
    },
  ],
}

describe('planSeedFiles: links and attachments', () => {
  const tables = planTables(linkedBase, { tool: 'airtable', into: EMPTY_APP })
  const seed = planSeedFiles(linkedBase, tables, {})
  const projects = seed.files.find((file) => file.table === 'projects')

  test('a many-to-many link is a sorted list of references, even of one', () => {
    expect(projects?.records[0]?.fields['client']).toEqual(['@clients.recA', '@clients.recZ'])
    expect(projects?.records[1]?.fields['client']).toEqual(['@clients.recA'])
  })

  test('an attachment is referenced under its hash folder by its own filename', () => {
    expect(projects?.records[0]?.fields['files']).toEqual([`@asset:${SHA}/logo-final.png`])
    expect(seed.assets).toEqual([{ from: `assets/${SHA}.png`, to: `${SHA}/logo-final.png` }])
  })
})

describe('assetSegment', () => {
  test('keeps a plain filename and replaces what an asset path refuses', () => {
    expect(assetSegment('logo.png')).toBe('logo.png')
    expect(assetSegment('Q3 report (final).pdf')).toBe('Q3-report--final-.pdf')
    expect(assetSegment('.hidden')).toBe('file-.hidden')
  })
})

describe('renderSeedJsonl', () => {
  test('writes a header line the seed reader accepts', () => {
    const text = renderSeedJsonl({
      mergeOn: ['source_id'],
      records: [{ key: 'a', fields: { source_id: 'a' } }],
    })
    const parsed = parseSeedJsonl(text)
    expect(parsed.ok).toBe(true)
    expect(text.split('\n')[0]).toBe(
      '{"format":"sovrium.seed","version":1,"mergeOn":["source_id"]}'
    )
  })
})

/** The seeded value of a date-time column holding `value`. */
const seededInstant = (value: string) => {
  const base: CanonicalBase = {
    tool: 'retool-database',
    sourceId: 'db',
    name: 'db',
    users: [],
    neverImportable: [],
    tables: [
      {
        sourceId: 't',
        name: 'Events',
        fields: [{ sourceId: 'at', name: 'At', sourceType: 'timestamp with time zone' }],
        views: [],
        records: [{ sourceId: '1', values: { at: value } }],
      },
    ],
  }
  const plan = planTables(base, { tool: 'retool-database', into: EMPTY_APP })
  return planSeedFiles(base, plan, {}).files[0]?.records[0]?.fields['at']
}

describe('planSeedFiles: values the database reads back', () => {
  test('a date-time is one UTC instant, a JSON document is parsed, a list stays a list', () => {
    const base: CanonicalBase = {
      tool: 'retool-database',
      sourceId: 'db',
      name: 'db',
      users: [],
      neverImportable: [],
      tables: [
        {
          sourceId: 't',
          name: 'Events',
          fields: [
            { sourceId: 'at', name: 'At', sourceType: 'timestamp with time zone' },
            { sourceId: 'meta', name: 'Meta', sourceType: 'jsonb' },
            { sourceId: 'tags', name: 'Tags', sourceType: 'ARRAY' },
          ],
          views: [],
          records: [
            {
              sourceId: '1',
              values: { at: '2026-10-01T11:30:00+02:00', meta: '{"a":1}', tags: ['x', 'y'] },
            },
          ],
        },
      ],
    }
    const plan = planTables(base, { tool: 'retool-database', into: EMPTY_APP })
    expect(planSeedFiles(base, plan, {}).files[0]?.records[0]?.fields).toEqual({
      source_id: '1',
      at: '2026-10-01T09:30:00.000Z',
      meta: { a: 1 },
      tags: ['x', 'y'],
    })
  })

  test('a date-time of a year below 100 stays in its year, never 1900 or 2000 plus it', () => {
    expect(seededInstant('0050-06-15 10:00:30.5Z')).toBe('0050-06-15T10:00:30.500Z')
    expect(seededInstant('0001-01-01 10:00+02:00')).toBe('0001-01-01T08:00:00.000Z')
    expect(seededInstant('2026-03-01 10:00:30.1239')).toBe('2026-03-01T10:00:30.123Z')
  })
})

describe('planSeedFiles: what a record keeps from its source', () => {
  const base: CanonicalBase = {
    tool: 'airtable',
    sourceId: 'app1',
    name: 'Ops',
    users: [{ email: 'ada@example.com', name: 'Ada Lovelace' }, { email: 'bob@example.com' }],
    neverImportable: [],
    tables: [
      {
        sourceId: 'tbl1',
        name: 'Projects',
        views: [],
        fields: [
          { sourceId: 'n', name: 'Name', sourceType: 'singleLineText' },
          { sourceId: 'c', name: 'Code', sourceType: 'autoNumber' },
          { sourceId: 't', name: 'Created', sourceType: 'createdTime' },
        ],
        records: [
          {
            sourceId: 'rec2',
            values: { n: 'Mobile app', c: 2, t: '2026-10-19T22:23:05.000Z' },
            createdAt: '2026-10-19T22:23:05.000Z',
          },
          { sourceId: 'rec1', values: { n: 'Website', c: 1 }, createdAt: 'not an instant' },
        ],
      },
    ],
  }

  test('writes the creation instant as created_at and keeps the autonumber value', () => {
    const tables = planTables(base, { tool: 'airtable', into: EMPTY_APP })
    const seed = planSeedFiles(base, tables, { tbl1: 'source-id' })
    expect(seed.files[0]?.records).toEqual([
      {
        key: 'rec2',
        fields: {
          source_id: 'rec2',
          name: 'Mobile app',
          code: 2,
          created_at: '2026-10-19T22:23:05.000Z',
        },
      },
      { key: 'rec1', fields: { source_id: 'rec1', name: 'Website', code: 1 } },
    ])
  })

  test('names an account after its source name, or the local part of its email', () => {
    const tables = planTables(base, { tool: 'airtable', into: EMPTY_APP })
    expect(planSeedFiles(base, tables, { tbl1: 'source-id' }).users).toEqual([
      { email: 'ada@example.com', name: 'Ada Lovelace' },
      { email: 'bob@example.com', name: 'bob' },
    ])
  })
})

describe('planAccountSeed', () => {
  const accounts: CanonicalBase = {
    tool: 'supabase',
    sourceId: 'supabase',
    name: 'Supabase',
    tables: [],
    users: [
      { email: 'maya@tasks.example', name: 'Maya Chen', state: 'unclaimed' },
      { email: 'nora@tasks.example', state: 'invited' },
    ],
    skippedUsers: [],
    neverImportable: [],
  }

  test('seeds the accounts alone, a pending invitation marked invited', () => {
    expect(planAccountSeed(accounts)).toEqual({
      files: [],
      users: [
        { email: 'maya@tasks.example', name: 'Maya Chen' },
        { email: 'nora@tasks.example', name: 'nora', invited: true },
      ],
      assets: [],
      section: { tables: [], users: 2 },
    })
  })
})
