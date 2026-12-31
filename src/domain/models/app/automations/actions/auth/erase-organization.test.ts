/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthEraseOrganizationActionSchema } from './erase-organization'

const decode = Schema.decodeUnknownSync(AuthEraseOrganizationActionSchema)
const step = { name: 'end', type: 'auth', operator: 'eraseOrganization' }

describe('AuthEraseOrganizationActionSchema', () => {
  test('accepts the organisation, written or templated', () => {
    for (const organization of ['org_7f2c', '{{loop.item.id}}']) {
      expect(decode({ ...step, props: { organization } }).props).toEqual({ organization })
    }
  })

  test('refuses a missing or empty organisation', () => {
    expect(() => decode({ ...step, props: {} })).toThrow('organization')
    expect(() => decode({ ...step, props: { organization: '' } })).toThrow('organization')
  })
})
