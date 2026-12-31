/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { sendOrganizationWrite } from './organization-block'

const answers = () => spyOn(globalThis, 'fetch')

afterEach(() => {
  answers().mockRestore()
})

/** Whether a write the server refuses with `body` was said before its dialog reads it. */
const toldOf = async (status: number, body: object): Promise<boolean> => {
  answers().mockResolvedValue(Response.json(body, { status }))
  const address = '/api/auth/api-key/create'
  const { ok, told } = await sendOrganizationWrite({ method: 'POST', address, changes: address })
  expect(ok).toBe(false)
  return told
}

describe('the refusal of a write to an organisation', () => {
  const changed = { success: false, error: 'organization_changed', code: 'CONFLICT' }

  test('was said once the page showed that she works in another one', async () => {
    expect(await toldOf(409, { ...changed, message: '' })).toBe(true)
  })

  test('is left to the dialog when the page could not show it', async () => {
    expect(await toldOf(409, { ...changed, message: 'You now work in Moorside' })).toBe(false)
  })

  test('is left to the dialog for any other conflict', async () => {
    const conflict = { success: false, message: 'Conflict', code: 'CONFLICT' }
    expect(await toldOf(409, conflict)).toBe(false)
    expect(await toldOf(409, { ...conflict, message: '' })).toBe(false)
    expect(await toldOf(409, { ...conflict, reason: 'last-owner' })).toBe(false)
  })

  test('was said after too many writes, unless the answer names what there were too many of', async () => {
    expect(await toldOf(429, { message: 'Too many requests' })).toBe(true)
    expect(await toldOf(429, { message: 'Too many requests', reason: 'address' })).toBe(false)
  })
})
