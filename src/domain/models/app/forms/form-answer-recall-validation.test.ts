/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormAnswerRecalls } from './form-answer-recall-validation'

const registration = (
  fields: ReadonlyArray<Record<string, unknown>>,
  steps?: ReadonlyArray<Record<string, unknown>>
) => [
  {
    name: 'conference-registration',
    fields: [{ kind: 'table-field', column: 'email' }, ...fields] as never,
    ...(steps === undefined ? {} : { steps: steps as never }),
  },
]

/** The refusal of a form whose `diet` label quotes `name`, an answer of `field`. */
const quoting = (field: Record<string, unknown>, name: string) =>
  validateFormAnswerRecalls(
    registration([field, { kind: 'standalone', name: 'diet', label: `{{${name}}}` }])
  )

/** The refusal of the tasting form opening on `welcome`. */
const welcoming = (welcome: Record<string, string>) =>
  validateFormAnswerRecalls([
    {
      name: 'tasting',
      fields: [{ kind: 'table-field', column: 'email' }] as never,
      display: { welcome },
    },
  ])

describe('validateFormAnswerRecalls', () => {
  test('accepts a label quoting another field', () => {
    expect(
      validateFormAnswerRecalls(
        registration([
          { kind: 'standalone', name: 'first_name' },
          { kind: 'standalone', name: 'diet', label: 'Thanks, {{first_name}}' },
        ])
      )
    ).toBeUndefined()
  })

  test('refuses a name that is not a field, naming form, field and name', () => {
    const refusal = validateFormAnswerRecalls(
      registration([{ kind: 'standalone', name: 'diet', helpText: 'For {{frist_name}}' }])
    )
    expect(refusal).toContain('conference-registration')
    expect(refusal).toContain('diet')
    expect(refusal).toContain('frist_name')
  })

  test('refuses a field quoting itself', () => {
    expect(
      validateFormAnswerRecalls(registration([{ kind: 'standalone', name: 'n', label: '{{n}}' }]))
    ).toContain("'n'")
  })

  test('checks step titles and descriptions too', () => {
    expect(
      validateFormAnswerRecalls(
        registration(
          [{ kind: 'standalone', name: 'first_name' }],
          [{ id: 'meals', title: 'Meals for {{first_name}}', description: 'For {{nobody}}' }]
        )
      )
    ).toContain('nobody')
  })

  test('refuses a recall inside a link or image address, naming form, field and name', () => {
    const fields = [{ kind: 'standalone', name: 'website', inputType: 'url' }]
    const link = validateFormAnswerRecalls(
      registration([
        ...fields,
        { kind: 'standalone', name: 'diet', helpText: '[site]({{website}})' },
      ])
    )
    expect(link).toContain('conference-registration')
    expect(link).toContain('diet')
    expect(link).toContain('website')
    expect(
      validateFormAnswerRecalls(
        registration([
          ...fields,
          { kind: 'standalone', name: 'd', label: '![x]({{website}}/a.png)' },
        ])
      )
    ).toContain('address')
    expect(
      validateFormAnswerRecalls(
        registration([
          ...fields,
          { kind: 'standalone', name: 'd', helpText: '{{website}} and [menu](/menu)' },
        ])
      )
    ).toBeUndefined()
  })

  test('refuses a recall of an answer with no text, naming its kind', () => {
    expect(quoting({ kind: 'standalone', name: 'm', inputType: 'matrix' }, 'm')).toContain('matrix')
    expect(quoting({ kind: 'standalone', name: 'f', inputType: 'attachment' }, 'f')).toContain(
      'attachment'
    )
    expect(quoting({ kind: 'standalone', name: 'c', inputType: 'checkbox' }, 'c')).toContain(
      'checkbox'
    )
    expect(quoting({ kind: 'signature', name: 's' }, 's')).toContain('signature')
    expect(quoting({ kind: 'standalone', name: 'n', inputType: 'scale' }, 'n')).toBeUndefined()
    expect(quoting({ kind: 'calculation', name: 't' }, 't')).toBeUndefined()
  })

  test('reads a table field by its column type', () => {
    const forms = [
      {
        name: 'f',
        submitTo: { table: 'people' },
        fields: [
          { kind: 'table-field', column: 'notes' },
          { kind: 'table-field', column: 'team' },
          { kind: 'standalone', name: 'x', label: '{{notes}} {{team}}' },
        ],
      },
    ]
    const tables = [
      {
        name: 'people',
        fields: [
          { name: 'notes', type: 'long-text' },
          { name: 'team', type: 'relationship' },
        ],
      },
    ]
    expect(validateFormAnswerRecalls(forms, tables)).toContain('link to other records')
  })

  test('refuses any recall in the welcome screen, naming the form, the key and the name', () => {
    expect(welcoming({ description: 'Welcome back, {{email}}.' })).toContain(
      "forms 'tasting' display.welcome description quotes {{email}}"
    )
    expect(welcoming({ title: 'Hello {{email}}' })).toContain('welcome title')
    expect(welcoming({ title: 'Taste the new menu', startLabel: 'Begin' })).toBeUndefined()
  })
})
