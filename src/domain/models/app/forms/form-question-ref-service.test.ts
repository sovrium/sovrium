/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { expandQuestionReferences } from './form-question-ref-service'

const allergies = {
  kind: 'standalone',
  name: 'allergies',
  inputType: 'radio',
  label: 'Allergies?',
  options: [{ value: 'none', label: 'None' }],
}

const config = (dentalFields: readonly unknown[], extra: readonly unknown[] = []) => ({
  name: 'clinic',
  forms: [
    { name: 'intake', fields: [{ kind: 'table-field', column: 'patient_name' }, allergies] },
    { name: 'dental', fields: dentalFields },
    ...extra,
  ],
})

const ref = (form: string, field: string, extra: Record<string, unknown> = {}) => ({
  kind: 'question-ref',
  form,
  field,
  ...extra,
})

const formsOf = (expanded: unknown) =>
  (expanded as { forms: ReadonlyArray<{ fields: readonly unknown[] }> }).forms

describe('expandQuestionReferences', () => {
  test('replaces a reference by its home question, with its local required and visibleWhen', () => {
    const condition = { field: 'reason', operator: 'eq', value: 'injection' }
    const { config: expanded, refusals } = expandQuestionReferences(
      config([ref('intake', 'allergies', { required: true, visibleWhen: condition })])
    )
    expect(refusals).toEqual([])
    expect(formsOf(expanded)[1]?.fields[0]).toEqual({
      ...allergies,
      required: true,
      visibleWhen: condition,
    })
    expect(formsOf(expanded)[0]?.fields[1]).toEqual(allergies)
  })

  test('returns a config with no reference unchanged', () => {
    const plain = config([allergies])
    expect(expandQuestionReferences(plain).config).toBe(plain)
    expect(expandQuestionReferences('not a config').config).toBe('not a config')
  })

  test.each([
    ['an unknown form', ref('pharmacy', 'allergies'), /pharmacy/],
    ['an unknown field', ref('intake', 'blood_type'), /blood_type/],
    ['a table field', ref('intake', 'patient_name'), /table-field/],
  ])('refuses %s, naming the referencing form', (_label, reference, names) => {
    const { refusals } = expandQuestionReferences(config([reference]))
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain('"dental"')
    expect(refusals[0]).toMatch(names)
  })

  test('refuses a reference to a reference: no chains', () => {
    const { refusals } = expandQuestionReferences(
      config(
        [ref('triage', 'allergies')],
        [{ name: 'triage', fields: [ref('intake', 'allergies')] }]
      )
    )
    expect(refusals.join()).toMatch(/dental[\s\S]*question-ref/)
  })

  test('refuses a question that names another field of its form', () => {
    const where = {
      kind: 'standalone',
      name: 'pain_where',
      inputType: 'short-text',
      label: 'Where, {{pain_now}}?',
      visibleWhen: { and: [{ field: 'pain_now', operator: 'gt', value: 3 }] },
    }
    const { refusals } = expandQuestionReferences(
      config(
        [ref('triage', 'pain_where')],
        [{ name: 'triage', fields: [{ kind: 'standalone', name: 'pain_now' }, where] }]
      )
    )
    expect(refusals.join()).toMatch(/pain_where[\s\S]*"pain_now"/)
  })

  test('refuses a name the form already uses', () => {
    const { refusals } = expandQuestionReferences(
      config([{ kind: 'standalone', name: 'allergies' }, ref('intake', 'allergies')])
    )
    expect(refusals.join()).toMatch(/"dental"[\s\S]*allergies/)
  })
})

describe('expandQuestionReferences, at scale', () => {
  test('8,000 references over 400 forms expand within one second', () => {
    // One question library of 8,000 questions, and 400 forms placing 20 of them each
    // beside 20 local questions: a cost per reference that grew with its form or its
    // home would take far longer here.
    const library = {
      name: 'library',
      fields: Array.from({ length: 8000 }, (_, index) => ({
        kind: 'standalone',
        name: `question_${String(index)}`,
        inputType: 'text',
        label: `Question ${String(index)}`,
      })),
    }
    const forms = Array.from({ length: 400 }, (_, form) => ({
      name: `form_${String(form)}`,
      fields: [
        ...Array.from({ length: 20 }, (_, local) => ({
          kind: 'standalone',
          name: `local_${String(local)}`,
          inputType: 'text',
        })),
        ...Array.from({ length: 20 }, (_, placed) =>
          ref('library', `question_${String(form * 20 + placed)}`)
        ),
      ],
    }))
    const started = performance.now()
    const { config: expanded, refusals } = expandQuestionReferences({
      name: 'catalogue',
      forms: [library, ...forms],
    })
    const elapsed = performance.now() - started
    expect(refusals).toEqual([])
    expect(formsOf(expanded)[400]?.fields.at(-1)).toMatchObject({ name: 'question_7999' })
    expect(elapsed).toBeLessThan(1000)
  })
})
