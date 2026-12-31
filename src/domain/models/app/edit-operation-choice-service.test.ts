/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  detailChoicesOf,
  pageKindChoicesOf,
  removalChoiceOf,
  resultWithChoices,
} from './edit-operation-choice-service'
import type { AppParts, EntityPart } from './edit-operation-app-parts-service'
import type { EditOperationResult } from '@/domain/models/api/config'

const field = (display: string) => ({
  name: display.toLowerCase(),
  display,
  shown: [[display]],
  written: display,
  choices: [],
  type: 'single-line-text',
  id: undefined,
  raw: {},
  given: {},
})

const entity = (display: string, details: readonly string[]): EntityPart => ({
  name: display.toLowerCase(),
  id: undefined,
  display,
  shown: [[display]],
  label: undefined,
  labelPlural: display,
  written: { one: display, many: display },
  fields: details.map(field),
  raw: {},
  permissions: {},
})

const CUSTOMERS = entity('Customers', ['Name', 'Email'])

const parts = (entities: readonly EntityPart[]): AppParts => ({
  entities,
  pages: [],
  forms: [],
  formIds: [],
  automations: [],
})

const REFUSED: EditOperationResult = {
  status: 'refused',
  reason: 'invalid-arguments',
  summary: 'Nothing was changed.',
}

describe('detailChoicesOf', () => {
  test('one complete change per detail, with the value the call sent', () => {
    expect(detailChoicesOf(CUSTOMERS, 'unique', true)).toEqual([
      {
        label: 'Name',
        call: {
          name: 'change',
          args: { thing: 'Name', in: 'Customers', setting: 'unique', value: true },
        },
      },
      {
        label: 'Email',
        call: {
          name: 'change',
          args: { thing: 'Email', in: 'Customers', setting: 'unique', value: true },
        },
      },
    ])
  })
})

describe('pageKindChoicesOf', () => {
  test('each kind the app has, keeping the kind of page, and the asked kind as new', () => {
    const choices = pageKindChoicesOf(parts([CUSTOMERS]), 'Suppliers', 'board')
    expect(choices.map((choice) => choice.label)).toEqual(['Customers', 'Suppliers (new)'])
    expect(choices[0]?.call).toEqual({
      name: 'add_page',
      args: { entity: 'Customers', pattern: 'board' },
    })
    expect(choices[1]?.call.args).toEqual({ entities: [{ name: 'Suppliers' }] })
  })

  test('a list is what no kind of page makes, so it is left out', () => {
    expect(pageKindChoicesOf(parts([CUSTOMERS]), 'Suppliers', 'list')[0]?.call.args).toEqual({
      entity: 'Customers',
    })
  })

  test('none in an app that tracks nothing: there is one reading, so no choice', () => {
    expect(pageKindChoicesOf(parts([]), 'what they want to see', 'form')).toEqual([])
    // POSITIVE CONTROL: one kind of thing in the app, and the choices are offered
    expect(pageKindChoicesOf(parts([CUSTOMERS]), 'what they want to see', 'form')).toHaveLength(2)
  })
})

describe('removalChoiceOf', () => {
  test('the detail in its one kind of thing', () => {
    expect(removalChoiceOf(CUSTOMERS, 'Email')).toEqual({
      label: 'Email (Customers)',
      call: { name: 'remove', args: { thing: 'Email', in: 'Customers' } },
    })
  })
})

describe('resultWithChoices', () => {
  test('a refusal carries one to six choices', () => {
    const choices = detailChoicesOf(CUSTOMERS, 'unique', true)
    expect(resultWithChoices(REFUSED, choices)).toEqual({ ...REFUSED, choices })
  })

  test('more than six, or none, are not offered', () => {
    const wide = entity('Wide', ['A', 'B', 'C', 'D', 'E', 'F', 'G'])
    expect(resultWithChoices(REFUSED, detailChoicesOf(wide, 'unique', true))).toEqual(REFUSED)
    expect(resultWithChoices(REFUSED, [])).toEqual(REFUSED)
  })

  test('each label is cleaned as a name is, the call keeping the name as written', () => {
    const dirty = entity('Customers', ['Phone\u202E\nof the client'])
    const result = resultWithChoices(REFUSED, detailChoicesOf(dirty, 'unique', true))
    const choice = result.status === 'refused' ? result.choices?.[0] : undefined
    expect(choice?.label).toBe('Phone of the client')
    expect(choice?.call.args['thing']).toBe('Phone\u202E\nof the client')
  })

  test('two labels that read the same are not offered', () => {
    const twins = entity('Customers', ['Email', 'Email\u200B'])
    expect(resultWithChoices(REFUSED, detailChoicesOf(twins, 'unique', true))).toEqual(REFUSED)
  })

  test('an answer that is not a refusal is left alone', () => {
    const done: EditOperationResult = { status: 'done', summary: 'Done.', changed: [], live: false }
    expect(resultWithChoices(done, detailChoicesOf(CUSTOMERS, 'unique', true))).toEqual(done)
  })
})
