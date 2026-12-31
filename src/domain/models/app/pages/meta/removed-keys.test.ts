/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REMOVED_PAGE_META_HINTS, migrationHintForRemovedPageMetaKey } from './removed-keys'

describe('migrationHintForRemovedPageMetaKey', () => {
  test('says nothing about a key it does not list', () => {
    expect(migrationHintForRemovedPageMetaKey('pages[0].meta', 'title')).toBeUndefined()
    expect(migrationHintForRemovedPageMetaKey('pages[1].meta', 'description')).toBeUndefined()
  })

  test('names the engine-derived hint and `meta.customElements` for each removed hint key', () => {
    expect(migrationHintForRemovedPageMetaKey('pages[0].meta', 'preload')).toContain(
      'preloads the font file'
    )
    expect(migrationHintForRemovedPageMetaKey('pages[2].meta', 'dnsPrefetch')).toContain(
      'connects early'
    )
    for (const key of ['preload', 'dnsPrefetch']) {
      expect(migrationHintForRemovedPageMetaKey('pages[0].meta', key)).toContain(
        '`meta.customElements`'
      )
    }
  })

  test('says nothing about those keys elsewhere', () => {
    expect(migrationHintForRemovedPageMetaKey('pages[0].meta.openGraph', 'preload')).toBeUndefined()
  })

  test('every removed key has a message that names the key and says it was removed', () => {
    for (const [key, hint] of REMOVED_PAGE_META_HINTS) {
      expect(hint).toContain(`\`${key}\``)
      expect(hint).toContain('has been removed')
    }
  })
})
