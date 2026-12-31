/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  accountVerdicts,
  heldSamples,
  recordKey,
  removesNothing,
  sampleRemovalReport,
  verdictsWithoutSignIn,
  type NotedAccount,
  type RecordAddress,
} from './sample-removal-service'

const at = (table: string, id: string): RecordAddress => ({ table, id })
const link = (holder: RecordAddress, target: RecordAddress) => ({ holder, target })

const account = (name: string, more: Partial<NotedAccount> = {}): NotedAccount => ({
  id: name,
  email: `${name}@quillmoor.example`,
  notedEmail: `${name}@quillmoor.example`,
  administers: false,
  elsewhere: false,
  soleOwnerOf: [],
  requiredBy: 0,
  ...more,
})

const reasons = (accounts: readonly NotedAccount[], own = 1) =>
  accountVerdicts(accounts, own).map(({ stays }) => stays)

describe('heldSamples', () => {
  const company = at('companies', '1')
  const person = at('people', '1')
  const other = at('people', '2')
  const deal = at('deals', '9')

  test('a record of a person’s own keeps what it links to, and what that is linked to', () => {
    const held = heldSamples(
      [company, person, other],
      [link(deal, person), link(person, company), link(other, company)]
    )
    expect([...held].toSorted()).toEqual([company, person].map(recordKey))
  })

  test('samples linked among themselves, in a circle or to themselves, keep nothing', () => {
    const links = [link(person, other), link(other, person), link(person, person)]
    expect(heldSamples([person, other], links).size).toBe(0)
  })

  test('a circle a person’s own record reaches is kept whole', () => {
    const links = [link(deal, person), link(person, other), link(other, person)]
    expect(heldSamples([person, other], links).size).toBe(2)
  })

  test('the same id in another table is another record', () => {
    expect(heldSamples([at('people', '9')], [link(deal, deal)]).size).toBe(0)
  })
})

describe('accountVerdicts', () => {
  test('a sample account goes', () => {
    expect(reasons([account('paul')])).toEqual([undefined])
  })

  test('every sample administrator stays while the app has no other', () => {
    const accounts = [
      account('nora', { administers: true }),
      account('ines', { administers: true }),
      account('paul'),
    ]
    expect(reasons(accounts, 0)).toEqual(['administrator', 'administrator', undefined])
    expect(reasons(accounts, 1)).toEqual([undefined, undefined, undefined])
  })

  test('a sample administrator given another address is somebody’s own, and lets the others go', () => {
    const accounts = [
      account('nora', { administers: true, email: 'me@harbour.example' }),
      account('ines', { administers: true }),
    ]
    expect(reasons(accounts, 0)).toEqual(['renamed', undefined])
  })

  test('an administrator that stays for a reason of its own does not let the others go', () => {
    const accounts = [
      account('nora', { administers: true, requiredBy: 1 }),
      account('ines', { administers: true }),
    ]
    expect(reasons(accounts, 0)).toEqual(['required', 'administrator'])
  })

  test('an account of another organisation, its only owner, or one a record must name stays', () => {
    const accounts = [
      account('a', { elsewhere: true }),
      account('b', { soleOwnerOf: ['Harbour'] }),
      account('c', { requiredBy: 2 }),
    ]
    expect(reasons(accounts)).toEqual(['elsewhere', 'owner', 'required'])
  })
})

describe('verdictsWithoutSignIn', () => {
  const accounts = [
    account('nora', { administers: true }),
    account('paul'),
    account('ines', { email: 'me@harbour.example' }),
  ]

  test('every sample account stays, one given another address as somebody’s own', () => {
    const reasonsNow = verdictsWithoutSignIn(accounts).map(({ stays }) => stays)
    expect(reasonsNow).toEqual(['no-sign-in', 'no-sign-in', 'renamed'])
  })

  test('the report counts them as staying, and there is nothing to remove', () => {
    const report = sampleRemovalReport({
      ...{ dryRun: false, order: [], samples: [], held: new Set<string>(), named: 0 },
      verdicts: verdictsWithoutSignIn(accounts.slice(0, 2)),
    })
    expect(report.accounts).toEqual({ removed: 0, staying: 2, named: 0 })
    expect(removesNothing(report)).toBe(true)
  })
})

describe('sampleRemovalReport', () => {
  const samples = [
    { ...at('deals', '1'), changed: true },
    { ...at('deals', '2'), changed: false },
    { ...at('companies', '1'), changed: true },
  ]

  test('counts per table in the order of the config, without the tables holding no sample', () => {
    const report = sampleRemovalReport({
      dryRun: true,
      order: ['companies', 'people', 'deals'],
      samples,
      held: new Set([recordKey(at('companies', '1'))]),
      verdicts: accountVerdicts([account('nora', { administers: true }), account('paul')], 0),
      named: 3,
    })
    expect(report).toEqual({
      dryRun: true,
      removed: 2,
      changed: 1,
      staying: 1,
      tables: [
        { table: 'companies', removed: 0, changed: 0, staying: 1 },
        { table: 'deals', removed: 2, changed: 1, staying: 0 },
      ],
      accounts: { removed: 1, staying: 1, named: 3 },
    })
    expect(removesNothing(report)).toBe(false)
  })

  test('removes nothing when every sample stays', () => {
    const report = sampleRemovalReport({
      ...{ dryRun: false, order: ['deals'], samples, verdicts: [], named: 0 },
      held: new Set(samples.map(recordKey)),
    })
    expect(removesNothing(report)).toBe(true)
  })
})
