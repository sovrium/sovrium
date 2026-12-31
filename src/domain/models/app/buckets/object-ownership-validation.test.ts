/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mayReplaceOrRemoveObject, ownershipGovernsAction } from './object-ownership-validation'

describe('ownershipGovernsAction', () => {
  test('governs an undeclared delete or upload', () => {
    expect(ownershipGovernsAction({ permissions: undefined, action: 'delete' })).toBe(true)
    expect(ownershipGovernsAction({ permissions: {}, action: 'upload' })).toBe(true)
    expect(ownershipGovernsAction({ permissions: { download: ['admin'] }, action: 'delete' })).toBe(
      true
    )
  })

  test('leaves every declared grant its declared meaning', () => {
    for (const declared of ['authenticated', 'all', ['member'], ['admin']] as const) {
      expect(ownershipGovernsAction({ permissions: { delete: declared }, action: 'delete' })).toBe(
        false
      )
      expect(ownershipGovernsAction({ permissions: { upload: declared }, action: 'upload' })).toBe(
        false
      )
    }
  })
})

describe('mayReplaceOrRemoveObject', () => {
  test('admits the recorded uploader', () => {
    expect(
      mayReplaceOrRemoveObject({ uploadedBy: 'anna', callerId: 'anna', callerIsAdmin: false })
    ).toBe(true)
  })

  test('refuses another member', () => {
    expect(
      mayReplaceOrRemoveObject({ uploadedBy: 'anna', callerId: 'bruno', callerIsAdmin: false })
    ).toBe(false)
  })

  test("admits an admin on another member's object", () => {
    expect(
      mayReplaceOrRemoveObject({ uploadedBy: 'anna', callerId: 'owner', callerIsAdmin: true })
    ).toBe(true)
  })

  test('reserves an object with no recorded uploader to an admin', () => {
    expect(
      mayReplaceOrRemoveObject({ uploadedBy: undefined, callerId: 'bruno', callerIsAdmin: false })
    ).toBe(false)
    expect(
      mayReplaceOrRemoveObject({ uploadedBy: undefined, callerId: 'owner', callerIsAdmin: true })
    ).toBe(true)
  })

  test('refuses a caller nobody signed in, whoever uploaded the object', () => {
    expect(
      mayReplaceOrRemoveObject({ uploadedBy: undefined, callerId: undefined, callerIsAdmin: false })
    ).toBe(false)
    expect(
      mayReplaceOrRemoveObject({ uploadedBy: 'anna', callerId: undefined, callerIsAdmin: false })
    ).toBe(false)
  })
})
