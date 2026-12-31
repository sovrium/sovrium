/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { sayingNeverAnswered } from './edit-operation-never-answered-service'
import { refuse, type EditPlan, type PlanInput } from './edit-operation-plan-service'

const INPUT: PlanInput = {
  text: '',
  parts: readAppParts({
    name: 'atelier',
    tables: [
      {
        ...{ id: 1, name: 'contacts', label: 'Contacts' },
        fields: [
          { id: 1, name: 'refused', label: 'Refused', type: 'checkbox' },
          { id: 2, name: 'called', label: 'Called', type: 'checkbox' },
          { id: 3, name: 'signed', label: 'Signed', type: 'checkbox', default: false },
          { id: 4, name: 'owes', label: 'Owes', type: 'formula', resultType: 'boolean' },
        ],
      },
    ],
  }),
  roles: ['admin', 'member', 'viewer'],
  signIn: true,
}

const WRITE: EditPlan = { kind: 'write', content: '', changed: [], summary: 'Added a list.' }

const said = (
  tested: ReadonlyArray<readonly [string, string]>,
  operation: Parameters<typeof sayingNeverAnswered>[2] = 'add_page',
  is = 'equal-to'
): string => {
  const conditions = tested.map(([detail, value]) => ({ detail, is, value }))
  const plan = sayingNeverAnswered(WRITE, INPUT, operation, { entity: 'contacts', if: conditions })
  return plan.kind === 'write' ? plan.summary : ''
}

describe('sayingNeverAnswered', () => {
  test('names the records nobody answered when "no" is asked of a detail with no default', () => {
    const left = 'Added a list. Contacts where nobody ever answered Refused are not in it.'
    expect(said([['Refused', 'no']])).toBe(left)
    expect(said([['Refused', 'non']], 'add_summary')).toBe(left)
    expect(said([['Refused', 'yes']], 'add_page', 'not-equal-to')).toBe(left)
  })

  test('says an automation does not act on them', () => {
    expect(said([['Refused', 'no']], 'add_automation')).toBe(
      'Added a list. It does not act on contacts where nobody ever answered Refused.'
    )
  })

  test('names every such detail in one sentence', () => {
    const both = [
      ['Refused', 'no'],
      ['Called', 'no'],
    ] as const
    expect(said(both)).toContain('nobody ever answered Refused or Called are not in it.')
  })

  test('says nothing of a "yes", of a detail with a default, or of one the app works out', () => {
    for (const each of [
      ['Refused', 'yes'],
      ['Signed', 'no'],
      ['Owes', 'no'],
    ] as const)
      expect(said([each])).toBe('Added a list.')
  })

  test('leaves alone a refusal, and a call that selects nothing', () => {
    const refused = refuse('unknown-name', 'No.')
    const args = { entity: 'Contacts', if: [{ detail: 'Refused', is: 'equal-to', value: 'no' }] }
    expect(sayingNeverAnswered(refused, INPUT, 'add_page', args)).toBe(refused)
    expect(sayingNeverAnswered(WRITE, INPUT, 'remember', { note: 'x' })).toBe(WRITE)
  })
})
