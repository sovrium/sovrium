/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateCommentReaders } from './comment-readers-validation'

const deals = (permissions: Readonly<Record<string, unknown>>) => ({
  name: 'deals',
  permissions: { read: ['admin', 'member', 'viewer'], ...permissions },
})

describe('validateCommentReaders', () => {
  test('accepts a table that declares no comment readers', () => {
    expect(validateCommentReaders({ tables: [deals({ comment: ['member', 'viewer'] })] })).toBe(
      undefined
    )
  })

  test('accepts comment readers among the readers, and commenters among them', () => {
    expect(
      validateCommentReaders({
        tables: [deals({ readComments: ['admin', 'member'], comment: ['member'] })],
      })
    ).toBe(undefined)
  })

  test('refuses comment readers naming someone read does not admit', () => {
    expect(
      validateCommentReaders({ tables: [deals({ readComments: ['member', 'editor'] })] })
    ).toBe(
      "Table 'deals' permissions.readComments names 'editor', which permissions.read does not admit"
    )
  })

  test('refuses comment readers wider than a role list read', () => {
    expect(validateCommentReaders({ tables: [deals({ readComments: 'authenticated' })] })).toBe(
      "Table 'deals' permissions.readComments names 'authenticated', which permissions.read does not admit"
    )
  })

  test('refuses a comment grant naming someone outside the comment readers', () => {
    expect(
      validateCommentReaders({
        tables: [deals({ readComments: ['member'], comment: ['member', 'viewer'] })],
      })
    ).toBe(
      "Table 'deals' permissions.comment names 'viewer', which permissions.readComments does not admit"
    )
  })

  test('admin is always among the comment readers', () => {
    expect(
      validateCommentReaders({
        tables: [deals({ read: ['member'], readComments: ['admin', 'member'] })],
      })
    ).toBe(undefined)
  })

  test('accepts comment readers with no comment grant: the grant is bounded by them at run time', () => {
    expect(validateCommentReaders({ tables: [deals({ readComments: ['admin', 'member'] })] })).toBe(
      undefined
    )
  })

  test('judges an inheriting table on the permissions it resolves to', () => {
    const lines = {
      name: 'deal_lines',
      permissions: { inherit: 'deals', comment: ['member', 'viewer'] },
    }
    expect(validateCommentReaders({ tables: [deals({ readComments: ['member'] }), lines] })).toBe(
      "Table 'deal_lines' permissions.comment names 'viewer', which permissions.readComments does not admit"
    )
  })

  test('a group entry is never admitted by a role list', () => {
    expect(validateCommentReaders({ tables: [deals({ readComments: ['group:ops'] })] })).toBe(
      "Table 'deals' permissions.readComments names 'group:ops', which permissions.read does not admit"
    )
  })
})
