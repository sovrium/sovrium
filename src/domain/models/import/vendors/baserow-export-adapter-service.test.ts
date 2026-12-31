/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { planTables } from '../table-mapper-service'
import { adaptBaserowExport, isBaserowDatabase } from './baserow-export-adapter-service'
import type { Json } from './baserow-field-service'

/** The real workspace export members the Baserow fixture folder pins. */
const SAMPLES = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '..',
  '..',
  'scripts',
  'baselines',
  'import-sources',
  'baserow',
  '2.4.1',
  'samples',
  'export-zip-real'
)

const member = (prefix: string): Json => {
  const file = readdirSync(SAMPLES).find((name) => name.startsWith(prefix)) ?? ''
  return JSON.parse(readFileSync(join(SAMPLES, file), 'utf-8')) as Json
}

const DATABASE = member('database__')
const ASSET = `assets/${'a'.repeat(64)}.png`
const read = adaptBaserowExport([DATABASE], {
  assetOf: (name) => (name.endsWith('.png') ? ASSET : undefined),
})
const table = (name: string) => read.base.tables.find((one) => one.name === name)

describe('adaptBaserowExport', () => {
  test('reads both tables of the pinned export, every field and row', () => {
    expect(isBaserowDatabase(DATABASE)).toBe(true)
    expect(read.base.tables.map((one) => one.name)).toEqual(['Companies', 'Contacts'])
    expect(table('Contacts')?.fields).toHaveLength(18)
    expect(table('Contacts')?.records.map((record) => record.sourceId)).toEqual(['3', '4', '5'])
    expect(read.identities).toEqual({ '1271918': 'source-id', '1271919': 'source-id' })
  })

  test('converts the export cells: numbers, booleans, options, links and files', () => {
    const ada = table('Contacts')?.records[0]?.values ?? {}
    expect(ada['11693140']).toBe(true)
    expect(ada['11693153']).toEqual(['vip', 'lead'])
    expect(ada['11693154']).toBe(5400)
    expect(ada['11693156']).toEqual([{ kind: 'link', table: '1271918', record: '3' }])
    expect(ada['11693155']).toEqual([
      { kind: 'attachment', filename: 'logo.png', asset: ASSET },
      { kind: 'attachment', filename: 'brief.pdf' },
    ])
    expect(ada['11693165']).toBe(4.5)
    const acme = table('Companies')?.records[0]?.values ?? {}
    expect(acme['11693146']).toBe(1_250_000.5)
    expect(acme['11693148']).toBe('Software')
  })

  test('keeps no value for a computed cell, which the export writes as null', () => {
    const acme = table('Companies')?.records[0]?.values ?? {}
    expect(acme['11693166']).toBeUndefined()
    expect(acme['11693171']).toBeUndefined()
  })

  test('types a date with a time by its own option, and names link and result types', () => {
    const fields = new Map((table('Contacts')?.fields ?? []).map((one) => [one.name, one]))
    expect(fields.get('Birthday')?.sourceType).toBe('date')
    expect(fields.get('Last call')?.sourceType).toBe('date_include_time')
    expect(fields.get('Company')?.options?.['linkedTableId']).toBe('1271918')
    expect(fields.get('Greeting')?.options?.['result']).toEqual({ type: 'text' })
    expect(fields.get('Company sector')?.options).toMatchObject({
      recordLinkFieldId: '11693156',
      fieldIdInLinkedTable: '11693148',
    })
  })

  test('shows every field a grid view does not hide, the primary first', () => {
    const grid = table('Contacts')?.views.find((view) => view.kind === 'grid')
    expect(grid?.visibleFields[0]).toBe('11693138')
    expect(grid?.visibleFields).toHaveLength(18)
    expect(table('Contacts')?.views.map((view) => view.kind)).toEqual(['grid', 'form'])
  })

  test('names collaborators by email only, never the creator of a row', () => {
    expect(read.base.users).toEqual([])
  })

  test('maps through the table mapper: a link, a date-time, a rollup and a formula TODO', () => {
    const plan = planTables(read.base, { tool: 'baserow', into: EMPTY_APP })
    const fields = new Map(plan.section.fields.map((one) => [`${one.table}.${one.field}`, one]))
    expect(fields.get('contacts.company')?.type).toBe('relationship')
    expect(fields.get('contacts.last_call')?.type).toBe('datetime')
    expect(fields.get('companies.total_score')).toMatchObject({ type: 'rollup', outcome: 'mapped' })
    expect(fields.get('contacts.key_field')?.type).toBe('single-line-text')
    expect(plan.todo).toContainEqual(
      expect.objectContaining({
        target: 'tables.contacts.fields.greeting',
        original: "concat('Hello ', field('Name'))",
      })
    )
  })
})
