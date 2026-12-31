/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  collectFieldsInHiddenGroups,
  fieldsUnderGroupRules,
  getDeclaredGroups,
  isGroupVisible,
  type FormGroupsShape,
} from './field-groups-flow'
import { conditionValuesOf, type FieldValue } from './visible-when-evaluator'
import type { VisibleWhenCondition } from './visible-when'

/** Answers as a condition reads them, on a form asking no time question. */
const answers = (values: Readonly<Record<string, FieldValue>>) => conditionValuesOf(values, [])

describe('field-groups-flow', () => {
  describe('getDeclaredGroups', () => {
    test('returns empty array when no fieldGroups configured', () => {
      expect(getDeclaredGroups({})).toEqual([])
    })

    test('returns the declared groups verbatim', () => {
      const form: FormGroupsShape = {
        fieldGroups: [{ label: 'A', fields: ['x'] }],
      }
      expect(getDeclaredGroups(form)).toHaveLength(1)
    })
  })

  describe('isGroupVisible', () => {
    test('a group with no visibleWhen is always visible', () => {
      expect(isGroupVisible({ label: 'A', fields: ['x'] }, answers({}))).toBe(true)
    })

    test('a conditional group is hidden when the rule is unsatisfied', () => {
      const group = {
        label: 'Relocation',
        fields: ['country'],
        visibleWhen: { field: 'visa', operator: 'eq' as const, value: 'sponsor' },
      }
      expect(isGroupVisible(group, answers({}))).toBe(false)
      expect(isGroupVisible(group, answers({ visa: 'citizen' }))).toBe(false)
    })

    test('a conditional group is visible when the rule is satisfied', () => {
      const group = {
        label: 'Relocation',
        fields: ['country'],
        visibleWhen: { field: 'visa', operator: 'eq' as const, value: 'sponsor' },
      }
      expect(isGroupVisible(group, answers({ visa: 'sponsor' }))).toBe(true)
    })
  })

  describe('collectFieldsInHiddenGroups', () => {
    test('returns empty set when no groups are hidden', () => {
      const form: FormGroupsShape = {
        fieldGroups: [{ label: 'A', fields: ['x', 'y'] }],
      }
      expect(collectFieldsInHiddenGroups(form, answers({})).size).toBe(0)
    })

    test('collects every field of a hidden conditional group', () => {
      const form: FormGroupsShape = {
        fieldGroups: [
          { label: 'About', fields: ['name'] },
          {
            label: 'Relocation',
            fields: ['country', 'budget'],
            visibleWhen: { field: 'wants', operator: 'eq', value: true },
          },
        ],
      }
      const hidden = collectFieldsInHiddenGroups(form, answers({ wants: false }))
      expect(hidden.has('country')).toBe(true)
      expect(hidden.has('budget')).toBe(true)
      expect(hidden.has('name')).toBe(false)
    })

    test('does not collect fields of a visible conditional group', () => {
      const form: FormGroupsShape = {
        fieldGroups: [
          {
            label: 'Relocation',
            fields: ['country'],
            visibleWhen: { field: 'wants', operator: 'eq', value: true },
          },
        ],
      }
      expect(collectFieldsInHiddenGroups(form, answers({ wants: true })).size).toBe(0)
    })
  })
})

describe('fieldsUnderGroupRules', () => {
  const moves = { field: 'wants_relocation', operator: 'eq' as const, value: true }
  type Question = { readonly name: string; readonly visibleWhen?: VisibleWhenCondition }
  const nameOf = (field: Question) => field.name

  test('gives each field of a conditional group its rule, and leaves the others alone', () => {
    const questions: readonly Question[] = [{ name: 'full_name' }, { name: 'country' }]
    const fields = fieldsUnderGroupRules(
      {
        fields: questions,
        fieldGroups: [
          { label: 'About you', fields: ['full_name'] },
          { label: 'Relocation', fields: ['country'], visibleWhen: moves },
        ],
      },
      nameOf
    )
    expect(fields).toEqual([{ name: 'full_name' }, { name: 'country', visibleWhen: moves }])
  })

  test("joins a field's own rule with its group's", () => {
    const own: VisibleWhenCondition = { field: 'country_known', operator: 'notEmpty' }
    const questions: readonly Question[] = [{ name: 'country', visibleWhen: own }]
    const [field] = fieldsUnderGroupRules(
      {
        fields: questions,
        fieldGroups: [{ label: 'Relocation', fields: ['country'], visibleWhen: moves }],
      },
      nameOf
    )
    expect(field).toEqual({ name: 'country', visibleWhen: { and: [own, moves] } })
  })

  test('returns the fields unchanged when no group carries a rule', () => {
    const fields: readonly Question[] = [{ name: 'full_name' }]
    expect(
      fieldsUnderGroupRules(
        { fields, fieldGroups: [{ label: 'A', fields: ['full_name'] }] },
        nameOf
      )
    ).toBe(fields)
  })
})
