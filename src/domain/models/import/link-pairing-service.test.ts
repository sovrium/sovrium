/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { linkKey, pairLinks } from './link-pairing-service'
import type { CanonicalBase, CanonicalValue } from './canonical-base'

const link = (record: string) => ({ kind: 'link' as const, table: 'x', record })

const baseWith = (
  projectsClient: readonly CanonicalValue[],
  clientsProjects: readonly CanonicalValue[],
  prefersSingle = false
): CanonicalBase => ({
  tool: 'airtable',
  sourceId: 'app',
  name: 'app',
  users: [],
  neverImportable: [],
  tables: [
    {
      sourceId: 'tblP',
      name: 'Projects',
      views: [],
      fields: [
        {
          sourceId: 'fldC',
          name: 'Client',
          sourceType: 'multipleRecordLinks',
          options: { linkedTableId: 'tblC', inverseLinkFieldId: 'fldP' },
        },
      ],
      records: projectsClient.map((value, index) => ({
        sourceId: `p${String(index)}`,
        values: { fldC: value },
      })),
    },
    {
      sourceId: 'tblC',
      name: 'Clients',
      views: [],
      fields: [
        {
          sourceId: 'fldP',
          name: 'Projects',
          sourceType: 'multipleRecordLinks',
          options: {
            linkedTableId: 'tblP',
            inverseLinkFieldId: 'fldC',
            prefersSingleRecordLink: prefersSingle,
          },
        },
      ],
      records: clientsProjects.map((value, index) => ({
        sourceId: `c${String(index)}`,
        values: { fldP: value },
      })),
    },
  ],
})

const isLink = () => true
const P = linkKey('tblP', 'fldC')
const C = linkKey('tblC', 'fldP')

describe('pairLinks', () => {
  test('the to-one side stores a many-to-one, the to-many side reads it', () => {
    const shapes = pairLinks(baseWith([[link('c0')]], [[link('p0'), link('p1')]]), isLink)
    expect(shapes.get(P)).toEqual({ relationType: 'many-to-one', reciprocal: C, derived: false })
    expect(shapes.get(C)).toEqual({ relationType: 'one-to-many', reciprocal: P, derived: true })
  })

  test('two to-many sides are a many-to-many stored by the first', () => {
    const shapes = pairLinks(
      baseWith([[link('c0'), link('c1')]], [[link('p0'), link('p1')]]),
      isLink
    )
    expect(shapes.get(P)?.relationType).toBe('many-to-many')
    expect(shapes.get(C)).toMatchObject({ relationType: 'many-to-many', derived: true })
  })

  test('with no data, the side preferring a single record stores the link', () => {
    const shapes = pairLinks(baseWith([], [], true), isLink)
    expect(shapes.get(C)).toMatchObject({ relationType: 'many-to-one', derived: false })
    expect(shapes.get(P)).toMatchObject({ relationType: 'one-to-many', derived: true })
  })
})

const notion = (dual: boolean): CanonicalBase => ({
  tool: 'notion',
  sourceId: 'db',
  name: 'db',
  users: [],
  neverImportable: [],
  tables: [
    {
      sourceId: 'dsP',
      name: 'Projects',
      views: [],
      fields: [
        {
          sourceId: 'cli',
          name: 'Client',
          sourceType: 'relation',
          options: {
            data_source_id: 'dsC',
            type: dual ? 'dual_property' : 'single_property',
            ...(dual ? { dual_property: { synced_property_id: 'prj' } } : {}),
          },
        },
      ],
      records: [{ sourceId: 'p1', values: { cli: [link('c1')] } }],
    },
    {
      sourceId: 'dsC',
      name: 'Clients',
      views: [],
      fields: [
        {
          sourceId: 'prj',
          name: 'Projects',
          sourceType: 'relation',
          options: {
            data_source_id: 'dsP',
            type: 'dual_property',
            dual_property: { synced_property_id: 'cli' },
          },
        },
      ],
      records: [{ sourceId: 'c1', values: { prj: [link('p1'), link('p2')] } }],
    },
  ],
})

describe('pairLinks with Notion relations', () => {
  test('reads the target from data_source_id and pairs a dual relation through its synced property', () => {
    const shapes = pairLinks(notion(true), isLink)
    expect(shapes.get(linkKey('dsP', 'cli'))).toEqual({
      relationType: 'many-to-one',
      reciprocal: linkKey('dsC', 'prj'),
      derived: false,
    })
    expect(shapes.get(linkKey('dsC', 'prj'))?.derived).toBe(true)
  })

  test('a single-property relation stores itself, with no reciprocal', () => {
    const shapes = pairLinks(notion(false), isLink)
    expect(shapes.get(linkKey('dsP', 'cli'))).toEqual({
      relationType: 'many-to-one',
      derived: false,
    })
  })
})

/** One table with one one-way link to a second, its options and records given. */
const oneWay = (
  sourceType: string,
  options: Readonly<Record<string, unknown>>,
  values: readonly CanonicalValue[] = []
): CanonicalBase => ({
  tool: 'airtable',
  sourceId: 'app',
  name: 'app',
  users: [],
  neverImportable: [],
  tables: [
    {
      sourceId: 'tblO',
      name: 'Orders',
      views: [],
      fields: [
        {
          sourceId: 'fldI',
          name: 'Items',
          sourceType,
          options: { linkedTableId: 'tblI', ...options },
        },
      ],
      records: values.map((value, index) => ({
        sourceId: `o${String(index)}`,
        values: { fldI: value },
      })),
    },
    { sourceId: 'tblI', name: 'Items', views: [], fields: [], records: [] },
  ],
})

const O = linkKey('tblO', 'fldI')

describe('pairLinks: the declared multiplicity wins over the data', () => {
  test('a link declared multiple is many-to-many with no record holding several', () => {
    const shapes = pairLinks(
      oneWay('multipleRecordLinks', { prefersSingleRecordLink: false }),
      isLink
    )
    expect(shapes.get(O)?.relationType).toBe('many-to-many')
  })

  test('a link declared multiple stays many-to-many when every record holds one', () => {
    const base = oneWay('multipleRecordLinks', { prefersSingleRecordLink: false }, [[link('i0')]])
    expect(pairLinks(base, isLink).get(O)?.relationType).toBe('many-to-many')
  })

  test('a link declared single is many-to-one', () => {
    const base = oneWay('multipleRecordLinks', { prefersSingleRecordLink: true }, [[link('i0')]])
    expect(pairLinks(base, isLink).get(O)?.relationType).toBe('many-to-one')
  })

  test('a link declared single that a record fills with several keeps them all', () => {
    const base = oneWay('multipleRecordLinks', { prefersSingleRecordLink: true }, [
      [link('i0'), link('i1')],
    ])
    expect(pairLinks(base, isLink).get(O)?.relationType).toBe('many-to-many')
  })

  test('a link whose source states nothing is read from the records', () => {
    expect(pairLinks(oneWay('relation', {}), isLink).get(O)?.relationType).toBe('many-to-one')
    const filled = oneWay('relation', {}, [[link('i0'), link('i1')]])
    expect(pairLinks(filled, isLink).get(O)?.relationType).toBe('many-to-many')
  })

  test.each([
    ['link_row', { link_row_multiple_relationships: true }, 'many-to-many'],
    ['link_row', { link_row_multiple_relationships: false }, 'many-to-one'],
    ['linked_record', { allowMultiple: true }, 'many-to-many'],
    ['MultiReference', {}, 'many-to-many'],
    ['Reference', {}, 'many-to-one'],
    ['FOREIGN KEY', {}, 'many-to-one'],
  ] as const)('%s %o declares %s', (sourceType, options, expected) => {
    expect(pairLinks(oneWay(sourceType, options), isLink).get(O)?.relationType).toBe(expected)
  })

  test('a two-way pair both declared multiple is many-to-many with no records', () => {
    const base = baseWith([], [], false)
    const both: CanonicalBase = {
      ...base,
      tables: base.tables.map((table) => ({
        ...table,
        fields: table.fields.map((field) => ({
          ...field,
          options: { ...field.options, prefersSingleRecordLink: false },
        })),
      })),
    }
    const shapes = pairLinks(both, isLink)
    expect(shapes.get(P)?.relationType).toBe('many-to-many')
    expect(shapes.get(C)).toMatchObject({ relationType: 'many-to-many', derived: true })
  })
})
