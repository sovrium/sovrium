/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildConditionValueMap,
  formTimeQuestions,
  fieldSubmitIdentifier,
  isAbsentValue,
  isFieldRequired,
  isFieldVisible,
  isReferenceDefaultValue,
  toFieldValue,
  type FormFieldHelperShape,
} from './form-field-helpers'
import { conditionValuesOf, type FieldValue } from './visible-when-evaluator'

/** Answers as a condition reads them, on a form asking no time question. */
const answers = (values: Readonly<Record<string, FieldValue>>) => conditionValuesOf(values, [])

describe('fieldSubmitIdentifier', () => {
  test('returns column for table-field kind', () => {
    expect(fieldSubmitIdentifier({ kind: 'table-field', column: 'email' })).toBe('email')
  })

  test('returns name for standalone kind', () => {
    expect(fieldSubmitIdentifier({ kind: 'standalone', name: 'comment' })).toBe('comment')
  })

  test('returns name for signature kind', () => {
    expect(fieldSubmitIdentifier({ kind: 'signature', name: 'consent' })).toBe('consent')
  })

  test('returns undefined for calculation kind (server-computed, no submitter input)', () => {
    expect(fieldSubmitIdentifier({ kind: 'calculation', name: 'total' })).toBeUndefined()
  })

  test('returns undefined for section kind (no input)', () => {
    expect(fieldSubmitIdentifier({ kind: 'section', name: 'header' })).toBeUndefined()
  })
})

describe('isAbsentValue', () => {
  test('true for undefined / null', () => {
    expect(isAbsentValue(undefined)).toBe(true)
    expect(isAbsentValue(null)).toBe(true)
  })

  test('true for empty string and whitespace-only string', () => {
    expect(isAbsentValue('')).toBe(true)
    expect(isAbsentValue('   ')).toBe(true)
  })

  test('true for empty array', () => {
    expect(isAbsentValue([])).toBe(true)
  })

  test('false for non-empty values', () => {
    expect(isAbsentValue('hello')).toBe(false)
    expect(isAbsentValue(0)).toBe(false)
    expect(isAbsentValue(false)).toBe(false)
    expect(isAbsentValue(['x'])).toBe(false)
  })
})

describe('toFieldValue', () => {
  test('passes through scalar primitives', () => {
    expect(toFieldValue('hello')).toBe('hello')
    expect(toFieldValue(42)).toBe(42)
    expect(toFieldValue(true)).toBe(true)
  })

  test('returns undefined for nullish inputs', () => {
    expect(toFieldValue(undefined)).toBeUndefined()
    expect(toFieldValue(null)).toBeUndefined()
  })

  test('coerces array entries to scalars (File / Date / etc. → string)', () => {
    expect(toFieldValue(['a', 1, true])).toEqual(['a', 1, true])
    // Non-scalar entries collapse to their string form.
    const date = new Date(0)
    const result = toFieldValue([date])
    expect(Array.isArray(result)).toBe(true)
    expect((result as ReadonlyArray<unknown>)[0]).toBe(String(date))
  })

  test('coerces non-scalar non-array values to string', () => {
    expect(toFieldValue({ a: 1 })).toBe(String({ a: 1 }))
  })
})

describe('buildConditionValueMap', () => {
  test('keys by submitter-facing identifier', () => {
    const form = {
      fields: [
        { kind: 'table-field', column: 'email' } as FormFieldHelperShape,
        { kind: 'standalone', name: 'comment' } as FormFieldHelperShape,
      ],
    }
    const values = buildConditionValueMap(form, { email: 'a@b.c', comment: 'hi' }, [])
    expect(values).toEqual({ email: 'a@b.c', comment: 'hi', $clocks: [] })
  })

  test('skips fields whose identifier is not present in the body', () => {
    const form = {
      fields: [
        { kind: 'table-field', column: 'email' } as FormFieldHelperShape,
        { kind: 'standalone', name: 'comment' } as FormFieldHelperShape,
      ],
    }
    expect(buildConditionValueMap(form, { email: 'a@b.c' }, [])).toEqual({
      email: 'a@b.c',
      $clocks: [],
    })
  })

  test('skips fields without a submitter-facing identifier (calculation, section)', () => {
    const form = {
      fields: [
        { kind: 'calculation', name: 'total' } as FormFieldHelperShape,
        { kind: 'section', name: 'header' } as FormFieldHelperShape,
      ],
    }
    expect(buildConditionValueMap(form, { total: 99, header: 'x' }, [])).toEqual({ $clocks: [] })
  })
})

describe('isFieldVisible', () => {
  test('true when visibleWhen is undefined', () => {
    expect(isFieldVisible({ kind: 'standalone', name: 'x' }, answers({}))).toBe(true)
  })

  test('evaluates visibleWhen against the value record', () => {
    const field: FormFieldHelperShape = {
      kind: 'standalone',
      name: 'priority',
      visibleWhen: { field: 'wantsPriority', operator: 'eq', value: true },
    }
    expect(isFieldVisible(field, answers({ wantsPriority: true }))).toBe(true)
    expect(isFieldVisible(field, answers({ wantsPriority: false }))).toBe(false)
  })
})

describe('isFieldRequired', () => {
  test('true when required: true and no requiredWhen', () => {
    expect(isFieldRequired({ kind: 'standalone', name: 'x', required: true }, answers({}))).toBe(
      true
    )
  })

  test('false when required: undefined and no requiredWhen', () => {
    expect(isFieldRequired({ kind: 'standalone', name: 'x' }, answers({}))).toBe(false)
  })

  test('requiredWhen wins over required: true (APP-FORMS-029)', () => {
    const field: FormFieldHelperShape = {
      kind: 'standalone',
      name: 'reason',
      required: true,
      requiredWhen: { field: 'category', operator: 'eq', value: 'other' },
    }
    expect(isFieldRequired(field, answers({ category: 'other' }))).toBe(true)
    // category != other → not required even though required: true is set.
    expect(isFieldRequired(field, answers({ category: 'tech' }))).toBe(false)
  })

  test('requiredWhen also flips an unset required flag into required', () => {
    const field: FormFieldHelperShape = {
      kind: 'standalone',
      name: 'reason',
      requiredWhen: { field: 'category', operator: 'eq', value: 'other' },
    }
    expect(isFieldRequired(field, answers({ category: 'other' }))).toBe(true)
    expect(isFieldRequired(field, answers({ category: 'tech' }))).toBe(false)
  })
})

describe('isReferenceDefaultValue', () => {
  test('recognises $query., $user., $parent. references and $now', () => {
    for (const value of ['$query.plan', '$user.email', '$parent.id', '$now'])
      expect(isReferenceDefaultValue(value)).toBe(true)
  })

  test('reads anything else as a literal', () => {
    for (const value of ['plan', '$plan', '$nowish', 3, true, undefined])
      expect(isReferenceDefaultValue(value)).toBe(false)
  })
})

describe('buildConditionValueMap lists the time questions', () => {
  test('a standalone time and a table field over a time column, read as clocks', () => {
    const form = {
      fields: [
        { kind: 'standalone' as const, name: 'quiet_from', inputType: 'time' },
        { kind: 'table-field' as const, column: 'arrival_time' },
        { kind: 'standalone' as const, name: 'note', inputType: 'short-text' },
      ],
      submitTo: { table: 'stays' },
    }
    const tables = [{ name: 'stays', fields: [{ name: 'arrival_time', type: 'time' }] }]
    const values = buildConditionValueMap(
      form,
      { quiet_from: '22:00', note: '22:00' },
      formTimeQuestions(form, tables)
    )
    expect(values['$clocks']).toEqual(['quiet_from', 'arrival_time'])
    expect(
      isFieldVisible(
        {
          kind: 'standalone',
          name: 'x',
          visibleWhen: { field: 'quiet_from', operator: 'gt', value: '21:00' },
        },
        values
      )
    ).toBe(true)
    expect(
      isFieldVisible(
        {
          kind: 'standalone',
          name: 'x',
          visibleWhen: { field: 'note', operator: 'gt', value: '21:00' },
        },
        values
      )
    ).toBe(false)
  })
})
