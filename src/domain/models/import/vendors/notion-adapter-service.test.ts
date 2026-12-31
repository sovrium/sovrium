/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adaptNotionSnapshot, NOTION_ATTACHMENT_INDEX } from './notion-adapter-service'
import { notionAssetKey, notionPropertyFileKey } from './notion-cells-service'

const ASSET = `assets/${'d'.repeat(64)}.png`
const text = (value: string) => [{ plain_text: value }]

const schema = (title: string, properties: Record<string, unknown>) => ({
  object: 'data_source',
  title: text(title),
  properties,
})

const projects = schema('Projects', {
  Name: { id: 'title', name: 'Name', type: 'title', title: {} },
  Due: { id: 'due', name: 'Due', type: 'date', date: {} },
  Client: {
    id: 'cli',
    name: 'Client',
    type: 'relation',
    relation: { data_source_id: 'dsC', type: 'single_property', single_property: {} },
  },
  Twice: { id: 'calc', name: 'Twice', type: 'formula', formula: { expression: 'prop("Due")' } },
  Files: { id: 'file', name: 'Files', type: 'files', files: {} },
  Owner: { id: 'own', name: 'Owner', type: 'people', people: {} },
  Notify: { id: 'btn', name: 'Notify', type: 'button', button: {} },
})

const row = (id: string, created: string, extra: Record<string, unknown> = {}) => ({
  object: 'page',
  id,
  created_time: created,
  properties: {
    Name: { id: 'title', type: 'title', title: text(id) },
    Due: { id: 'due', type: 'date', date: { start: '2026-01-01T09:00:00.000Z' } },
    Client: { id: 'cli', type: 'relation', relation: [{ id: 'c1' }], has_more: true },
    Twice: { id: 'calc', type: 'formula', formula: { type: 'string', string: 'x' } },
    Files: {
      id: 'file',
      type: 'files',
      files: [{ name: 'a.png', type: 'file', file: { url: 'https://s3/a.png' } }],
    },
    Owner: {
      id: 'own',
      type: 'people',
      people: [{ object: 'user', id: 'u', name: 'Ada', person: { email: 'ada@example.com' } }],
    },
    ...extra,
  },
})

const files = new Map<string, unknown>([
  [
    'raw/databases/db1.json',
    { title: text('Workspace'), data_sources: [{ id: 'dsP', name: 'All projects' }] },
  ],
  ['raw/data_sources/dsP/schema.json', projects],
  ['raw/data_sources/dsP/query-0001.json', { results: [row('p1', '2026-01-01T00:00:00.000Z')] }],
  [
    'raw/data_sources/dsP/query-0002.json',
    {
      results: [
        row('p1', '2026-01-01T00:00:00.000Z'),
        row('p2', '2026-01-02T00:00:00.000Z'),
        { ...row('p3', '2026-01-03T00:00:00.000Z'), in_trash: true },
      ],
    },
  ],
  [
    `raw/data_sources/dsP/properties/p1/${notionPropertyFileKey('cli')}-0001.json`,
    {
      object: 'list',
      results: [{ type: 'relation', relation: { id: 'c1' } }],
      property_item: { id: 'cli', type: 'relation', relation: {} },
    },
  ],
  [
    `raw/data_sources/dsP/properties/p1/${notionPropertyFileKey('cli')}-0002.json`,
    {
      object: 'list',
      results: [{ type: 'relation', relation: { id: 'c2' } }],
      property_item: { id: 'cli', type: 'relation', relation: {} },
    },
  ],
  [
    'raw/data_sources/dsC/schema.json',
    schema('Clients', { Name: { id: 'title', name: 'Name', type: 'title', title: {} } }),
  ],
  ['raw/data_sources/dsC/query-0001.json', { results: [{ id: 'c1', properties: {} }] }],
  [
    NOTION_ATTACHMENT_INDEX,
    [{ source: notionAssetKey('p1', 'file', 0), asset: ASSET, filename: 'a.png' }],
  ],
])

const read = adaptNotionSnapshot({ databaseId: 'db1', dataSourceIds: ['dsP', 'dsC'], files })
const [table, clients] = read.base.tables

describe('adaptNotionSnapshot', () => {
  test('makes one table per data source, named as the database lists it', () => {
    expect(read.base.name).toBe('Workspace')
    expect(read.base.tables.map((one) => [one.sourceId, one.name])).toEqual([
      ['dsP', 'All projects'],
      ['dsC', 'Clients'],
    ])
    expect(clients?.records.map((record) => record.sourceId)).toEqual(['c1'])
  })

  test("keeps each property's type and options, and reports the button instead of a field", () => {
    expect(table?.fields.map((field) => [field.name, field.sourceType])).toEqual([
      ['Name', 'title'],
      ['Due', 'date_time'],
      ['Client', 'relation'],
      ['Twice', 'formula'],
      ['Files', 'files'],
      ['Owner', 'people'],
    ])
    expect(table?.fields[0]?.primary).toBe(true)
    expect(table?.fields[3]?.options).toEqual({ expression: 'prop("Due")', resultType: 'string' })
    expect(read.base.neverImportable.map((item) => item.what)).toContain(
      'Notion buttons in All projects: "Notify"'
    )
    expect(read.automationsNeverImportable[0]?.what).toBe('Notion automations')
    const pages = read.base.neverImportable.find((item) => item.what === 'Notion page content')
    expect(pages?.reason).toContain("does not convert a row's page body yet")
    expect(pages?.reason).not.toContain('convert its pages instead')
  })

  test('keeps each row once, leaves trashed rows out, and reads a walked relation in full', () => {
    expect(table?.records.map((record) => record.sourceId)).toEqual(['p1', 'p2'])
    const [first, second] = table?.records ?? []
    expect(first?.values['cli']).toEqual([
      { kind: 'link', table: 'dsC', record: 'c1' },
      { kind: 'link', table: 'dsC', record: 'c2' },
    ])
    expect(second?.values['cli']).toEqual([{ kind: 'link', table: 'dsC', record: 'c1' }])
    expect(first?.values['file']).toEqual([{ kind: 'attachment', filename: 'a.png', asset: ASSET }])
    expect(first?.createdAt).toBe('2026-01-01T00:00:00.000Z')
  })

  test('collects the people the rows name, once each', () => {
    expect(read.base.users).toEqual([{ email: 'ada@example.com', name: 'Ada' }])
    expect(read.identities).toEqual({ dsP: 'source-id', dsC: 'source-id' })
  })
})
