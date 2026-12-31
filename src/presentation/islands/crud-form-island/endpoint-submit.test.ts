/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { labelOf } from '../parts/crud-form/field-def'
import { submitToEndpoint } from './endpoint-submit'
import type { SubmitContext } from './types'

const fields = ['name', 'owner', 'record.hostname'].map((name) => ({ name, type: 'text' }))

const tools = {
  toWireFields: (_fields: unknown, values: Readonly<Record<string, string>>) => values,
  showSuccessToast: () => undefined,
  formString: (_strings: unknown, _key: string, english: string) => english,
  labelOf,
} as unknown as Parameters<typeof submitToEndpoint>[2]

/** What the form is told when the server refuses it with `body`. */
const toldOf = async (status: number, body: object): Promise<unknown> => {
  spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(body, { status }))
  const told: unknown[] = []
  const form = {
    fields,
    values: { name: 'Atelier', owner: 'ada@example.com', 'record.hostname': 'a.example' },
    setState: (state: unknown) => told.push(state),
  } as unknown as SubmitContext
  await submitToEndpoint(form, { url: '/api/organizations', method: 'POST' }, tools)
  return told.at(-1)
}

const page = globalThis as { location?: unknown }

beforeEach(() => {
  page.location = {
    href: 'https://app.example/_admin/organizations',
    origin: 'https://app.example',
    pathname: '/_admin/organizations',
    search: '',
  }
})

afterEach(() => {
  spyOn(globalThis, 'fetch').mockRestore()
  delete page.location
})

describe('a refused form', () => {
  test('says a refused value of the record under its field', async () => {
    const errors = [{ field: 'hostname', message: 'Not a host name' }]
    const refusal = { code: 'VALIDATION_ERROR', message: 'Refused', field: 'hostname', errors }
    expect(await toldOf(400, refusal)).toEqual({
      fieldError: { field: 'record.hostname', message: 'Not a host name' },
      invalidFields: ['record.hostname'],
      isPending: false,
    })
  })

  test('says a value already taken under its field, by its name', async () => {
    const taken = { message: 'Resource already exists', code: 'CONFLICT', field: 'hostname' }
    expect(await toldOf(409, { error: 'Conflict', ...taken })).toEqual({
      fieldError: {
        field: 'record.hostname',
        message: 'Record.hostname is already in use',
        named: true,
      },
      invalidFields: ['record.hostname'],
      isPending: false,
    })
  })

  test('says an owner without an account under the owner, not under the record', async () => {
    const errors = [{ field: 'owner', message: 'No account has this address' }]
    const refusal = { code: 'BAD_REQUEST', reason: 'no-account', message: 'Refused', errors }
    expect(await toldOf(400, refusal)).toEqual({
      fieldError: { field: 'owner', message: 'No account has this address' },
      invalidFields: ['owner'],
      isPending: false,
    })
  })
})
