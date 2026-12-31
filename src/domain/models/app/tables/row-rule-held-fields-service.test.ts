/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readerContextOf, readerRowRule } from './reader-row-rule-service'
import {
  evaluateRecordAgainstPredicate,
  projectPredicateToFilter,
  type CurrentUserContext,
} from './row-level-evaluator-service'
import { createAllowed, existingRowWriteAllowed } from './row-level-write-decision-service'
import { chainLeafKey } from './row-rule-chain-service'
import { heldFieldOf, heldFieldsOf, withHeldFields } from './row-rule-held-fields-service'
import type { RowLevelPredicate } from './permissions'
import type { Table } from '@/domain/models/app'

const entries = {
  id: 1,
  name: 'entries',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'owner', type: 'user' },
    { id: 3, name: 'reviewers', type: 'user', allowMultiple: true },
    {
      id: 4,
      name: 'labels',
      type: 'relationship',
      relatedTable: 'labels',
      relationType: 'many-to-many',
    },
  ],
} as unknown as Table

const links = { sourceTable: 'entries', relatedTable: 'labels', linkTable: 'entries_labels' }

const reader: CurrentUserContext = withHeldFields(
  {
    userId: 'ines',
    email: undefined,
    role: 'member',
    isUnrestricted: false,
    assignments: new Map<string, readonly string[]>(),
  },
  entries,
  { tables: [entries] }
)

const on = (field: string, operator: 'eq' | 'neq' | 'in', value: RowLevelPredicate['value']) =>
  ({ field, operator, value }) as RowLevelPredicate

/** The reader once the door looked up the rows `leaf` admits. */
const havingLookedUp = (leaf: RowLevelPredicate, ids: readonly unknown[]): CurrentUserContext => ({
  ...reader,
  chainMatches: new Map([[chainLeafKey(leaf), ids]]),
})

const ruledBy = (operation: 'write' | 'create', when: RowLevelPredicate): Table =>
  ({ ...entries, rowLevelPermissions: { [operation]: { when } } }) as unknown as Table

describe('the kinds of a table', () => {
  test('are worked out once, however many records and readers ask', () => {
    const reads = { count: 0 }
    const field = (name: string, formula: string) => ({
      name,
      type: 'formula',
      resultType: 'number',
      get formula() {
        reads.count = reads.count + 1
        return formula
      },
    })
    const link = { name: 'link', type: 'relationship', relatedTable: 'sums' }
    const copy = {
      name: 'copy',
      type: 'lookup',
      relationshipField: 'link',
      relatedField: 'title',
    }
    const chain = Array.from({ length: 10 }, (_, at) =>
      field(`f${at}`, at === 0 ? 'copy' : `f${at - 1}`)
    )
    const sums = {
      name: 'sums',
      fields: [{ name: 'title', type: 'single-line-text' }, link, copy, ...chain],
      rowLevelPermissions: { read: { when: on('f9', 'eq', 1) } },
    }
    const tables = [sums]
    const person = { userId: 'ines', role: 'member' }
    const facts = readerContextOf(person, new Map())
    const judged = (rows: number) => {
      const rule = readerRowRule(sums, person, { tables })
      return Array.from({ length: rows }, (_, at) =>
        rule.kind === 'check' ? rule.admits({ f9: at === 0 ? 1 : 2 }, facts) : undefined
      ).filter((passed) => passed === true).length
    }
    expect(judged(1)).toBe(1)
    const once = reads.count
    expect(once).toBeGreaterThan(0)
    expect(judged(100)).toBe(1)
    withHeldFields(facts, sums, { tables })
    expect(reads.count).toBe(once)
    // Read through other tables, the answer is another one.
    withHeldFields(facts, sums, { tables: [sums] })
    expect(reads.count).toBeLessThanOrEqual(once + chain.length)
  })
})

describe('heldFieldsOf', () => {
  test('names the list columns, the many-to-many fields, and the kind of every other one', () => {
    expect([...heldFieldsOf(entries, { tables: [entries] })]).toEqual([
      ['id', { kind: 'plain', stored: 'number' }],
      ['title', { kind: 'plain', stored: 'text' }],
      ['owner', { kind: 'plain', stored: 'text' }],
      ['reviewers', { kind: 'list' }],
      ['labels', { kind: 'links', ends: links }],
    ])
    expect(heldFieldOf(entries, 'owner')).toBeUndefined()
    expect(heldFieldOf(undefined, 'labels')).toBeUndefined()
  })

  test('a link and the record id follow the key of their table', () => {
    const link = { name: 'site', type: 'relationship', relatedTable: 'sites' }
    const sites = { name: 'sites', primaryKey: { type: 'text' }, fields: [link] }
    const visits = { name: 'visits', fields: [link] }
    const text = { kind: 'plain', stored: 'text' } as const
    const number = { kind: 'plain', stored: 'number' } as const
    expect([...heldFieldsOf(sites, { tables: [sites] })]).toEqual([
      ['id', text],
      ['site', text],
    ])
    expect([...heldFieldsOf(visits, { tables: [sites, visits] })]).toEqual([
      ['id', number],
      ['site', text],
    ])
    expect([
      ...heldFieldsOf({ ...sites, source: { connection: 'shop' } }, { tables: [sites] }),
    ]).toEqual([])
  })

  test('an undeclared key is a text on a table accounts are assigned to, else a whole number', () => {
    const regions = { name: 'regions', fields: [] }
    const link = { name: 'region', type: 'relationship', relatedTable: 'regions' }
    const visits = { name: 'visits', fields: [link] }
    const tables = [regions, visits]
    const kindsIn = (scopeTables: readonly string[] | undefined) => {
      const held = heldFieldsOf(visits, { tables, auth: { scopeTables } })
      return ['id', 'region'].map((name) => held.get(name))
    }
    const text = { kind: 'plain', stored: 'text' } as const
    const number = { kind: 'plain', stored: 'number' } as const
    // Asked of the same tables in turn: what was found for one app is not kept for another.
    expect(kindsIn(undefined)).toEqual([number, number])
    expect(kindsIn(['regions'])).toEqual([number, text])
    expect(kindsIn(['visits'])).toEqual([text, number])
  })

  test('a context says a table holds one value per field, and says so of no unnamed table', () => {
    const notes = { name: 'notes', fields: [{ name: 'title' }] }
    expect(withHeldFields({ userId: 'ines' }, notes, { tables: [notes] })).toEqual({
      userId: 'ines',
      heldFields: new Map([['id', { kind: 'plain', stored: 'number' }]]),
    })
    expect(withHeldFields({ userId: 'ines' }, undefined, { tables: [entries] }).heldFields).toBe(
      'unknown'
    )
  })

  test('a rule read without its table admits no row, whatever the comparison', () => {
    const facts = readerContextOf({ userId: 'ines', role: 'member' }, new Map())
    const unnamed = withHeldFields(facts, undefined, { tables: [entries] })
    for (const operator of ['eq', 'neq', 'in'] as const) {
      const leaf = on('owner', operator, operator === 'neq' ? 'sam' : 'ines')
      expect(evaluateRecordAgainstPredicate({ owner: 'ines' }, leaf, unnamed)).toBe(false)
      expect(projectPredicateToFilter(leaf, unnamed)).toBeUndefined()
      expect(
        evaluateRecordAgainstPredicate(
          { owner: 'ines' },
          leaf,
          withHeldFields(facts, entries, { tables: [entries] })
        )
      ).toBe(true)
    }
  })
})

describe('a rule on a user field holding several people', () => {
  const rows = [
    // reviewers, eq / in her id, neq her id
    [['ines'], true, false],
    [['nadia', 'ines'], true, false],
    ['["nadia","ines"]', true, false],
    [['nadia'], false, true],
    ['["nadia"]', false, true],
    [[], false, false],
    ['[]', false, false],
    [null, false, false],
    [undefined, false, false],
  ] as const

  test.each(rows)('%p: eq and in %p, neq %p', (reviewers, holds, holdsNone) => {
    const judged = (operator: 'eq' | 'neq' | 'in') =>
      evaluateRecordAgainstPredicate(
        { reviewers },
        on('reviewers', operator, '$currentUser.id'),
        reader
      )
    expect(judged('eq')).toBe(holds)
    expect(judged('in')).toBe(holds)
    expect(judged('neq')).toBe(holdsNone)
  })

  test('the list asks the database the same question', () => {
    const asked = (['eq', 'in', 'neq'] as const).map((operator) =>
      projectPredicateToFilter(on('reviewers', operator, '$currentUser.id'), reader)
    )
    expect(asked).toEqual([
      { field: 'reviewers', operator: 'holdsListMember', value: ['ines'] },
      { field: 'reviewers', operator: 'holdsListMember', value: ['ines'] },
      { field: 'reviewers', operator: 'holdsNoListMember', value: ['ines'] },
    ])
  })

  test('a value the reader does not have admits no row, neq included', () => {
    const leaf = on('reviewers', 'neq', '$currentUser.email')
    expect(projectPredicateToFilter(leaf, reader)).toBeUndefined()
    expect(evaluateRecordAgainstPredicate({ reviewers: ['nadia'] }, leaf, reader)).toBe(false)
  })

  test('a field holding one person is asked exactly as it was', () => {
    expect(projectPredicateToFilter(on('owner', 'neq', '$currentUser.id'), reader)).toEqual({
      field: 'owner',
      operator: 'notEquals',
      value: 'ines',
    })
  })
})

describe('a rule on a many-to-many', () => {
  const unlabelled = on('labels', 'neq', '1')

  test('the list asks for the links as stored', () => {
    const value = { ...links, ids: ['1'], stored: true }
    expect(projectPredicateToFilter(unlabelled, reader)).toEqual({
      field: 'labels',
      operator: 'matchesLinkedRecords',
      value: { ...value, operator: 'notIn' },
    })
    expect(projectPredicateToFilter(on('labels', 'in', ['1']), reader)).toEqual({
      field: 'labels',
      operator: 'matchesLinkedRecords',
      value: { ...value, operator: 'in' },
    })
  })

  test('one record is judged by the rows looked up, whichever type its id reads as', () => {
    const ctx = havingLookedUp(unlabelled, [3])
    expect(evaluateRecordAgainstPredicate({ id: '3' }, unlabelled, ctx)).toBe(true)
    expect(evaluateRecordAgainstPredicate({ id: 4 }, unlabelled, ctx)).toBe(false)
  })

  test('with no lookup made it admits no record', () => {
    expect(evaluateRecordAgainstPredicate({ id: 3, labels: ['2'] }, unlabelled, reader)).toBe(false)
  })

  const updates = [
    // what the change sends, whether it replaces the links, and the verdict
    [{ title: 'New title' }, false, true],
    [{ labels: ['2'] }, false, true],
    [{ labels: [2, 1] }, false, false],
    [{ labels: [] }, false, false],
    [{ labels: null }, false, false],
    [{ labels: ['2'] }, true, true],
    [{ labels: ['1'] }, true, false],
    [{ labels: [] }, true, false],
    [{ labels: null }, true, false],
    [{ labels: [{ name: 'Confidential' }, '2'] }, true, false],
  ] as const

  test.each(updates)('an update sending %p (replacing: %p): %p', (change, replacesLinks, kept) => {
    const table = ruledBy('write', unlabelled)
    const allowed = existingRowWriteAllowed({
      instanceZone: 'UTC',
      table,
      op: 'write',
      existing: { id: 3 },
      change,
      replacesLinks,
      ctx: havingLookedUp(unlabelled, [3]),
    })
    expect(allowed).toBe(kept)
  })

  test('a record outside the rule as it stands is not opened by the links an update sends', () => {
    const table = ruledBy('write', unlabelled)
    const allowed = existingRowWriteAllowed({
      instanceZone: 'UTC',
      table,
      op: 'write',
      existing: { id: 4 },
      change: { labels: ['2'] },
      replacesLinks: true,
      ctx: havingLookedUp(unlabelled, [3]),
    })
    expect(allowed).toBe(false)
  })
})

describe('a create rule on a field holding several values', () => {
  test.each([
    [['nadia'], true],
    [['nadia', 'ines'], false],
    [[], false],
    [undefined, false],
  ])('neq her id, creating with reviewers %p: %p', (reviewers, allowed) => {
    const table = ruledBy('create', on('reviewers', 'neq', '$currentUser.id'))
    expect(createAllowed(table, { title: 'Audit', reviewers }, reader, 'UTC')).toBe(allowed)
  })

  test.each([
    [['2'], true, false],
    [[1, 2], false, true],
    [[], false, false],
    [undefined, false, false],
  ])('creating with labels %p: neq %p, in %p', (labels, holdsNone, holds) => {
    const sent = { title: 'Audit', labels }
    const created = (when: RowLevelPredicate) =>
      createAllowed(ruledBy('create', when), sent, reader, 'UTC')
    expect(created(on('labels', 'neq', '1'))).toBe(holdsNone)
    expect(created(on('labels', 'in', ['1']))).toBe(holds)
  })
})
