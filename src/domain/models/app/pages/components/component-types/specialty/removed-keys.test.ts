/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { migrationHintForRemovedCommentsKey, REMOVED_COMMENTS_KEYS } from './removed-keys'

describe('migrationHintForRemovedCommentsKey', () => {
  test('refreshMode says an open thread follows its record, and the line to delete', () => {
    expect(REMOVED_COMMENTS_KEYS).toEqual(['refreshMode'])
    expect(migrationHintForRemovedCommentsKey('comments', 'refreshMode')).toBe(
      '`refreshMode` has been removed from `comments`: an open thread now follows its record live for every signed-in reader. Delete the `refreshMode` line.'
    )
  })

  test('says nothing of the key on another type', () => {
    expect(migrationHintForRemovedCommentsKey('table', 'refreshMode')).toBeUndefined()
    expect(migrationHintForRemovedCommentsKey(undefined, 'refreshMode')).toBeUndefined()
  })
})
