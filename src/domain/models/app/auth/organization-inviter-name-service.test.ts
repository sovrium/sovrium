/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { shownInviterName } from './organization-inviter-name-service'

const email = 'priya@larkfield.example'

describe('shownInviterName', () => {
  test('is her name, without what changes how it displays', () => {
    expect(shownInviterName({ name: ' Priya\u202e Nair ', email })).toBe('Priya Nair')
  })

  test('is absent with no account, or no name', () => {
    expect(shownInviterName(undefined)).toBeUndefined()
    expect(shownInviterName({ name: '', email })).toBeUndefined()
    expect(shownInviterName({ name: ' \u200f ', email })).toBeUndefined()
  })

  test('is absent when the name is her address, or holds it', () => {
    expect(shownInviterName({ name: email, email })).toBeUndefined()
    expect(shownInviterName({ name: `Priya (${email.toUpperCase()})`, email })).toBeUndefined()
  })
})
