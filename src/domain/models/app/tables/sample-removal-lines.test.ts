/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { nothingToRemoveLines, removalPlanLines, removedLine } from './sample-removal-lines'
import type { AccountVerdict, SampleRemovalReport, StayingReason } from './sample-removal-service'

const report = (more: Partial<SampleRemovalReport> = {}): SampleRemovalReport => ({
  dryRun: false,
  removed: 24,
  changed: 2,
  staying: 3,
  tables: [
    { table: 'deals', removed: 16, changed: 2, staying: 0 },
    { table: 'companies', removed: 5, changed: 0, staying: 2 },
    { table: 'people', removed: 3, changed: 0, staying: 1 },
  ],
  accounts: { removed: 5, staying: 0, named: 2 },
  ...more,
})

const NONE = { removed: 0, staying: 0, named: 0 }

const staying = (stays: StayingReason, requiredBy = 0): AccountVerdict => ({
  stays,
  account: {
    id: 'u1',
    email: 'nora@quillmoor.example',
    notedEmail: 'nora@quillmoor.example',
    administers: true,
    elsewhere: false,
    soleOwnerOf: ['Harbour', 'Quay'],
    requiredBy,
  },
})

describe('removalPlanLines', () => {
  test('says what goes, what stays and why, before the question', () => {
    expect(removalPlanLines(report(), [])).toEqual([
      'Remove 24 sample records and 5 sample accounts?',
      '  deals: 16 (2 changed since they were added)',
      '  companies: 5',
      '  people: 3',
      '  accounts: 5 (they can no longer sign in)',
      '3 stay, because records of yours are linked to them (companies: 2, people: 1). They become yours.',
      '2 of your records name one of these people, and will name nobody.',
      'Your own records stay. This cannot be undone: `sovrium backup` first keeps a copy.',
    ])
  })

  test('says why each account stays, and nothing of one that is somebody’s own', () => {
    const verdicts = [
      staying('administrator'),
      staying('required', 1),
      staying('required', 2),
      staying('owner'),
      staying('elsewhere'),
      staying('renamed'),
    ]
    expect(removalPlanLines(report(), verdicts).slice(7, -1)).toEqual([
      'nora@quillmoor.example stays: the app would have no administrator. Make yours with sovrium admin create, then run this again.',
      'nora@quillmoor.example stays: 1 record of yours must name somebody. Name someone else on it, then run this again.',
      'nora@quillmoor.example stays: 2 records of yours must name somebody. Name someone else on them, then run this again.',
      'nora@quillmoor.example stays: Harbour, Quay would have no owner. Give it another one, then run this again.',
      'nora@quillmoor.example stays: this account belongs to another organisation too.',
    ])
  })

  test('says how many accounts an app without sign-in keeps, before the question', () => {
    const several = [staying('no-sign-in'), staying('renamed'), staying('no-sign-in')]
    expect(removalPlanLines(report({ accounts: NONE }), several).slice(-2)).toEqual([
      '2 sample accounts stay: the app has no sign-in. Put it back, then run this again.',
      'Your own records stay. This cannot be undone: `sovrium backup` first keeps a copy.',
    ])
  })

  test('speaks of one as one', () => {
    const one = report({
      removed: 1,
      staying: 1,
      tables: [{ table: 'deals', removed: 1, changed: 0, staying: 1 }],
      accounts: { removed: 1, staying: 0, named: 1 },
    })
    const lines = removalPlanLines(one, [])
    expect(lines[0]).toBe('Remove 1 sample record and 1 sample account?')
    expect(lines).toContain(
      '1 stays, because records of yours are linked to it (deals: 1). It becomes yours.'
    )
    expect(lines).toContain('1 of your records names one of these people, and will name nobody.')
  })
})

describe('removedLine', () => {
  test('leaves out the half that counts none', () => {
    expect(removedLine(report())).toBe('Removed 24 sample records and 5 sample accounts.')
    expect(removedLine(report({ accounts: NONE }))).toBe('Removed 24 sample records.')
    expect(removedLine(report({ removed: 0 }))).toBe('Removed 5 sample accounts.')
  })
})

describe('nothingToRemoveLines', () => {
  const empty = report({ removed: 0, changed: 0, staying: 0, tables: [], accounts: NONE })

  test('says so, and why when no seed left a note', () => {
    expect(nothingToRemoveLines(empty, [], true)).toEqual(['No sample records to remove.'])
    expect(nothingToRemoveLines(empty, [], false)).toEqual([
      'No sample records to remove.',
      'Records seeded by an earlier version of Sovrium cannot be told from yours, so they are never removed here.',
    ])
  })

  test('says that the accounts of an app without sign-in are still there', () => {
    expect(nothingToRemoveLines(empty, [staying('no-sign-in')], true)).toEqual([
      'No sample records to remove.',
      '1 sample account stays: the app has no sign-in. Put it back, then run this again.',
    ])
  })

  test('says what stays, without giving it to the person: nothing was written', () => {
    const kept = {
      ...empty,
      staying: 1,
      tables: [{ table: 'deals', removed: 0, changed: 0, staying: 1 }],
    }
    expect(nothingToRemoveLines(kept, [staying('administrator')], true).slice(1)).toEqual([
      '1 stays, because records of yours are linked to it (deals: 1).',
      'nora@quillmoor.example stays: the app would have no administrator. Make yours with sovrium admin create, then run this again.',
    ])
  })
})
