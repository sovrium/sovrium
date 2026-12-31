/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthListOrganizationsActionSchema } from './list-organizations'

const decode = Schema.decodeUnknownSync(AuthListOrganizationsActionSchema)
const step = { name: 'customers', type: 'auth', operator: 'listOrganizations' }

describe('AuthListOrganizationsActionSchema', () => {
  test('accepts no filter, a status, and a number of days since closure', () => {
    for (const props of [{}, { status: 'open' }, { status: 'closed', closedForDays: 30 }]) {
      expect(decode({ ...step, props }).props).toEqual(props as never)
    }
  })

  test('refuses a number of days without the closed status', () => {
    expect(() => decode({ ...step, props: { closedForDays: 30 } })).toThrow('add status: closed')
    expect(() => decode({ ...step, props: { status: 'open', closedForDays: 30 } })).toThrow(
      'add status: closed'
    )
  })

  test('refuses a partial or negative number of days', () => {
    for (const closedForDays of [-1, 1.5]) {
      expect(() => decode({ ...step, props: { status: 'closed', closedForDays } })).toThrow(
        'closedForDays'
      )
    }
  })
})
