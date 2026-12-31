/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { CONSTRAINT_MESSAGES } from '@/domain/errors/constraint-violation-error'
import { labelOf } from '../parts/crud-form/field-def'
import { readFieldErrors } from '../runtime/write-refusal'
import { openOrganization, refusedState } from './open-organization'
import type { SubmitContext } from './types'

const LIMIT = 'You belong to as many as you may.'
const TOGETHER = 'These values are taken together.'

/** The answer an ordinary create of a value already taken gets, its field named when one holds it. */
const taken = (field?: string) => ({
  error: 'Conflict',
  code: 'CONFLICT',
  message: CONSTRAINT_MESSAGES.unique,
  ...(field === undefined ? {} : { field, errors: [{ field, message: 'Whatever it says' }] }),
})

const form = {
  fields: [{ name: 'organization_name' }, { name: 'hostname' }],
  uiStrings: { 'organizations.open.limit': LIMIT, 'organizations.open.taken': TOGETHER },
} as unknown as SubmitContext

/** What the form is told when the server refuses the opening with `body`. */
const toldOf = async (status: number, body: object): Promise<unknown> => {
  spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(body, { status }))
  try {
    const values = { organization_name: 'Atelier', hostname: 'a.example' }
    return await openOrganization(form, values, labelOf)
  } catch (error) {
    const { message, code, field } = error as Error & Record<'code' | 'field', unknown>
    return { message, code, field }
  }
}

afterEach(() => {
  spyOn(globalThis, 'fetch').mockRestore()
})

describe('a refused opening', () => {
  test('says the number of organisations is reached in the words of the page', async () => {
    const told = await toldOf(409, { message: 'This account already belongs…', code: 'CONFLICT' })
    expect(told).toMatchObject({ message: LIMIT })
  })

  test('says a value already taken under its field, by its name', async () => {
    expect(await toldOf(409, taken('hostname'))).toEqual({
      message: 'Hostname is already in use',
      code: 'VALIDATION_ERROR',
      field: 'hostname',
    })
  })

  test('says values taken only together of no field', async () => {
    const told = await toldOf(409, taken())
    expect(told).toEqual({ message: TOGETHER, code: 'VALIDATION_ERROR', field: undefined })
  })

  test('keeps the words of a conflict which is not a value already taken', async () => {
    const full = { ...taken('plan'), message: CONSTRAINT_MESSAGES['link-capacity'] }
    expect(await toldOf(409, full)).toMatchObject({ message: full.message, field: 'plan' })
  })

  test('says of a name refused why, under the first field of the form', async () => {
    const errors = [{ field: 'name', message: 'Too long' }]
    expect(await toldOf(400, { message: 'Refused', code: 'VALIDATION_ERROR', errors })).toEqual({
      message: 'Too long',
      code: 'VALIDATION_ERROR',
      field: 'organization_name',
    })
  })
})

describe('a refused opening of the form staff use', () => {
  const staff = {
    fields: ['name', 'owner', 'record.hostname'].map((name) => ({
      name,
      type: 'single-line-text',
      displayLabel: name === 'record.hostname' ? 'Nom de domaine' : name,
    })),
    uiStrings: {
      'form.takenNamed': 'Le champ {label} contient une valeur déjà utilisée',
      'organizations.open.taken': TOGETHER,
    },
  } as unknown as SubmitContext
  const shownOf = (body: unknown) =>
    refusedState(staff, body, { nameOf: labelOf, errors: readFieldErrors(body) })

  test('says a value already taken under its field, in the language of the page', () => {
    expect(shownOf(taken('hostname'))).toEqual({
      fieldError: {
        field: 'record.hostname',
        message: 'Le champ Nom de domaine contient une valeur déjà utilisée',
        named: true,
      },
      invalidFields: ['record.hostname'],
      isPending: false,
    })
  })

  test('says values taken only together above the button, and marks no field', () => {
    expect(shownOf(taken())).toEqual({ error: TOGETHER, isPending: false })
  })

  test('says of a refused value what the server says, under each field it names', () => {
    const errors = [{ field: 'hostname', message: 'Not a host name' }]
    expect(shownOf({ code: 'VALIDATION_ERROR', field: 'hostname', errors })).toEqual({
      fieldError: { field: 'record.hostname', message: 'Not a host name' },
      invalidFields: ['record.hostname'],
      isPending: false,
    })
  })

  test('has nothing of its own to show of a refusal naming no field it holds', () => {
    expect(shownOf({ code: 'FORBIDDEN', message: 'Refused' })).toBeUndefined()
    expect(
      shownOf({ code: 'BAD_REQUEST', errors: [{ field: 'plan', message: 'x' }] })
    ).toBeUndefined()
    expect(shownOf(undefined)).toBeUndefined()
  })
})
