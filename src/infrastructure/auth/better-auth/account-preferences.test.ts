/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ACCOUNT_PREFERENCE_FIELDS } from './account-preferences'

describe('account values (auth.attributes)', () => {
  test('no sign-in input writes them: a provider role mapping cannot set them, whatever claim it reads', () => {
    // An upgrade of the authentication library that let `input` default to
    // true would let a single sign-on profile, or a sign-up body, write them.
    expect(ACCOUNT_PREFERENCE_FIELDS.attributes.input).toBe(false)
    expect(ACCOUNT_PREFERENCE_FIELDS.attributes.required).toBe(false)
  })
})
