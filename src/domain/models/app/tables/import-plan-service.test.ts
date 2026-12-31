/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { planImport, settledFields, type ImportToPlan } from './import-plan-service'
import type { ImportedLink, NamesFound } from './import-links-service'

const keyOf = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '')

const company: ImportedLink = {
  field: 'company',
  relatedTable: 'companies',
  many: false,
  shownFields: ['name'],
}
const manager: ImportedLink = { ...company, field: 'manager', relatedTable: 'contacts' }

const names = (found: Partial<NamesFound> = {}): NamesFound => ({
  holders: new Map(),
  ids: new Map(),
  writtenAsId: () => false,
  refused: new Map(),
  ...found,
})

const inputOf = (over: Partial<ImportToPlan> & Pick<ImportToPlan, 'rows'>): ImportToPlan => ({
  keyOf,
  tableName: 'contacts',
  links: [company, manager],
  found: new Map([
    ['company', names({ holders: new Map([['horizon', { total: 1, id: 7 }]]) })],
    ['manager', names()],
  ]),
  strategy: 'match',
  verdicts: over.rows.map(() => ({ kind: 'added' })),
  recogniser: 'name',
  refused: new Set(),
  translatable: new Set(),
  ...over,
})

describe('planImport', () => {
  test('ties the names it finds, adds the others once as first written, and drops empty cells', () => {
    const plan = planImport(
      inputOf({
        rows: [
          { name: 'Ana', company: 'HORIZON' },
          { name: 'Bo', company: 'Nordic Timber' },
          { name: 'Cy', company: 'nordic-timber' },
          { name: 'Di', company: '' },
        ],
      })
    )
    expect(plan.links).toEqual([{ field: 'company', tied: 3, added: ['Nordic Timber'] }])
    expect(plan.newNames.map(({ name }) => name)).toEqual(['Nordic Timber'])
    expect(plan.added[0]?.fields).toEqual({ name: 'Ana', company: 7 })
    expect(plan.added[3]).toEqual({ row: 3, fields: { name: 'Di' }, pending: [] })
    const [pending] = plan.added[1]?.pending ?? []
    const id = pending?.to.kind === 'new' ? pending.to.name : ''
    const ids = { rows: new Map(), names: new Map([[id, 12]]) }
    expect(settledFields(plan.added[2]!, ids)).toEqual({ name: 'Cy', company: 12 })
  })

  test('ties a row to every record its cell names, found, added or in the file, and counts it once', () => {
    const looksAfter = { ...company, field: 'looks_after', many: true }
    const knows = { ...manager, field: 'knows', many: true }
    const held = new Map([
      ['horizon', { total: 1, id: 7 }],
      ['twin', { total: 2, id: 8 }],
    ])
    const plan = planImport(
      inputOf({
        links: [looksAfter, knows],
        found: new Map([['looks_after', names({ holders: held })]]),
        rows: [
          { name: 'Ana', looks_after: 'Horizon, Nordic Timber; Twin', knows: 'Bo, Cy' },
          { name: 'Bo', looks_after: 'Twin' },
          { name: 'Cy' },
        ],
      })
    )
    expect(plan.links).toEqual([
      { field: 'looks_after', tied: 1, added: ['Nordic Timber'] },
      { field: 'knows', tied: 1, added: [] },
    ])
    expect(plan.notes).toEqual([
      { row: 0, field: 'looks_after', value: 'Twin', reason: 'several', count: 2 },
      { row: 1, field: 'looks_after', value: 'Twin', reason: 'several', count: 2 },
    ])
    const ana = plan.added.find(({ row }) => row === 0)!
    const added = ana.pending.flatMap(({ to }) => (to.kind === 'new' ? [to.name] : []))
    const ids = {
      rows: new Map([
        [1, 21],
        [2, 22],
      ]),
      names: new Map([[added[0]!, 12]]),
    }
    expect(settledFields(ana, ids)).toEqual({ name: 'Ana', looks_after: [7, 12], knows: [21, 22] })
  })

  test('leaves a refused row out of everything but the notes, which repeat the file', () => {
    const plan = planImport(
      inputOf({
        rows: [{ name: 'Ana' }, { name: 'Bo', weight: '1,250', company: 'Nordic Timber' }],
        written: [{ name: 'Ana' }, { name: 'Bo', weight: '1,250 kg', company: 'Nordic Timber' }],
        verdicts: [
          { kind: 'added' },
          { kind: 'refused', why: [{ row: 1, reason: 'unclear', field: 'weight' }] },
        ],
      })
    )
    expect(plan.outcomes.added).toBe(1)
    expect(plan.added.map(({ row }) => row)).toEqual([0])
    expect(plan.links).toEqual([])
    expect(plan.newNames).toEqual([])
    expect(plan.notes).toEqual([{ row: 1, field: 'weight', value: '1,250 kg', reason: 'unclear' }])
  })

  test('repeats the words of the rule that refuses a row', () => {
    const why = { row: 0, reason: 'rule', message: 'At least one box.' } as const
    const plan = planImport(
      inputOf({ rows: [{ name: 'Ana' }], verdicts: [{ kind: 'refused', why: [why] }] })
    )
    expect(plan.notes).toEqual([why])
    expect(plan.added).toEqual([])
  })

  test('ties a row to another row of the file, written before it', () => {
    const plan = planImport(
      inputOf({
        rows: [{ name: 'Ana', manager: 'Bo' }, { name: 'Bo', manager: 'Cy' }, { name: 'Cy' }],
      })
    )
    expect(plan.added.map(({ row }) => row)).toEqual([2, 1, 0])
    expect(plan.newNames).toEqual([])
    expect(plan.links).toEqual([{ field: 'manager', tied: 2, added: [] }])
  })

  test('two people who manage each other are tied to neither, and both are reported', () => {
    const plan = planImport(
      inputOf({
        rows: [
          { name: 'Ana', manager: 'Bo' },
          { name: 'Bo', manager: 'Ana' },
        ],
      })
    )
    expect(plan.notes).toEqual([
      { row: 0, field: 'manager', value: 'Bo', reason: 'not-tied' },
      { row: 1, field: 'manager', value: 'Ana', reason: 'not-tied' },
    ])
    expect(plan.added.every(({ pending }) => pending.length === 0)).toBe(true)
  })

  test('adds no company for a row it does not write', () => {
    const plan = planImport(
      inputOf({
        rows: [
          { name: 'Ana', company: 'Nordic Timber', email: 'a@x.example' },
          { name: 'Bo', company: 'Nordic Timber' },
        ],
        verdicts: [
          { kind: 'kept', id: '1', differs: ['email'] },
          { kind: 'left-out', reason: 'several-records', count: 2 },
        ],
      })
    )
    expect(plan.newNames).toEqual([])
    expect(plan.notes).toEqual([
      { row: 0, field: 'email', value: 'a@x.example', reason: 'differs' },
      { row: 1, field: 'name', value: 'Bo', reason: 'several-records', count: 2 },
    ])
    expect(plan.outcomes).toEqual({ added: 0, alreadyHere: 0, completed: 0, kept: 1, leftOut: 1 })
  })

  test('a record completes with its empty fields only, unless she may not change it', () => {
    const over = {
      rows: [{ name: 'Ana', title: 'Site manager', company: 'Horizon' }],
      verdicts: [{ kind: 'completed', id: '1', fills: ['title', 'company'] }] as const,
    }
    const plan = planImport(inputOf(over))
    expect(plan.completed).toEqual([
      { row: 0, id: '1', fields: { title: 'Site manager', company: 7 }, pending: [] },
    ])
    const refused = planImport(inputOf({ ...over, refused: new Set([0]) }))
    expect(refused.completed).toEqual([])
    expect(refused.outcomes.alreadyHere).toBe(1)
    expect(refused.notes.map(({ reason, value }) => [reason, value])).toEqual([
      ['not-changed', 'Site manager'],
      ['not-changed', 'Horizon'],
    ])
  })

  test('fills one language of a field stored per language', () => {
    const plan = planImport(
      inputOf({
        rows: [{ name: { en: 'Shirt', fr: 'Chemise' } }],
        translatable: new Set(['name']),
        verdicts: [{ kind: 'completed', id: '1', fills: ['name.fr'] }],
      })
    )
    expect(plan.completed[0]?.fields).toEqual({ name: { fr: 'Chemise' } })
  })
})
