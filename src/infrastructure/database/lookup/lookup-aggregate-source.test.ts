/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { aggregateSourceOf } from './lookup-aggregate-source'
import type { Table } from '@/domain/models/app/tables'

const tables = [
  {
    id: 1,
    name: 'companies',
    fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
  },
  {
    id: 2,
    name: 'contacts',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'employer', type: 'relationship', relatedTable: 'companies' },
    ],
  },
] as unknown as readonly Table[]

const sourceFor = (relationshipFieldDef: Readonly<Record<string, unknown>>, parent: string) =>
  aggregateSourceOf({
    relationshipFieldDef,
    relationshipFieldName: String(relationshipFieldDef['name']),
    relatedTable: String(relationshipFieldDef['relatedTable']),
    relatedRelation: String(relationshipFieldDef['relatedTable']),
    alias: 'rel',
    computedFieldName: 'linked_count',
    tableAlias: 'base',
    parentTableName: parent,
    allTables: tables,
  })

describe('aggregateSourceOf', () => {
  test('a many-to-many link reads through the link table, joined to the related rows', () => {
    const source = sourceFor(
      { name: 'contacts', relatedTable: 'contacts', relationType: 'many-to-many' },
      'companies'
    )
    expect(source.from).toContain('companies_contacts AS junction_linked_count')
    expect(source.from).toContain(
      'INNER JOIN contacts AS rel ON rel.id = junction_linked_count.contact_id'
    )
    expect(source.where).toEqual(['junction_linked_count.companie_id = base.id'])
  })

  test('a reciprocal field changes nothing for a many-to-many link: no column is guessed', () => {
    const source = sourceFor(
      {
        name: 'contacts',
        relatedTable: 'contacts',
        relationType: 'many-to-many',
        reciprocalField: 'company',
      },
      'companies'
    )
    expect(source.where.join(' ')).not.toMatch(/\bcompany\b/)
    expect(source.where).toEqual(['junction_linked_count.companie_id = base.id'])
  })

  test('a link to the same table names its related end apart', () => {
    const source = sourceFor(
      { name: 'mentors', relatedTable: 'people', relationType: 'many-to-many' },
      'people'
    )
    expect(source.from).toContain('people_people AS junction_linked_count')
    expect(source.from).toContain('junction_linked_count.related_person_id')
    expect(source.where).toEqual(['junction_linked_count.person_id = base.id'])
  })

  test('a one-to-many link matches the related key column to the base row', () => {
    const source = sourceFor(
      { name: 'staff', relatedTable: 'contacts', relationType: 'one-to-many' },
      'companies'
    )
    expect(source.from).toBe('contacts AS rel')
    expect(source.where).toEqual(['rel.employer = base.id'])
  })

  test.each(['many-to-one', 'one-to-one'])(
    'a %s link matches the related id to the base row key column',
    (relationType) => {
      const source = sourceFor(
        { name: 'employer', relatedTable: 'companies', relationType, reciprocalField: 'staff' },
        'contacts'
      )
      expect(source.from).toBe('companies AS rel')
      expect(source.where).toEqual(['rel.id = base.employer'])
    }
  )

  test('the key names both sides of the one condition, the related side first', () => {
    const throughLinks = sourceFor(
      { name: 'contacts', relatedTable: 'contacts', relationType: 'many-to-many' },
      'companies'
    )
    expect(throughLinks.key).toEqual({
      inner: 'junction_linked_count.companie_id',
      outer: 'base.id',
    })
    const reverse = sourceFor(
      { name: 'staff', relatedTable: 'contacts', relationType: 'one-to-many' },
      'companies'
    )
    expect(reverse.key).toEqual({ inner: 'rel.employer', outer: 'base.id' })
    const forward = sourceFor(
      { name: 'employer', relatedTable: 'companies', relationType: 'many-to-one' },
      'contacts'
    )
    expect(forward.key).toEqual({ inner: 'rel.id', outer: 'base.employer' })
    expect(forward.where).toEqual([`${forward.key.inner} = ${forward.key.outer}`])
  })
})
