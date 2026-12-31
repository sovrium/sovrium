/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { migrationHintForRemovedSidebarKey, REMOVED_SIDEBAR_KEYS } from './removed-keys'

describe('migrationHintForRemovedSidebarKey', () => {
  test('clientSideNavigation names what the engine does, the line to delete and data-no-spa', () => {
    expect(migrationHintForRemovedSidebarKey('sidebar', 'clientSideNavigation')).toBe(
      '`clientSideNavigation` has been removed from `sidebar`: every page of the app now moves to another without reloading the document, and the engine loads a page in full when it must (a page declaring `scripts` or `presence`, another site, a download). Delete the `clientSideNavigation` line. To have one link load its page in full, give it `data-no-spa` in its `props`.'
    )
  })

  test('trackNavigation names the line to delete and the event a script dispatches', () => {
    expect(migrationHintForRemovedSidebarKey('sidebar', 'trackNavigation')).toBe(
      '`trackNavigation` has been removed from `sidebar`: the engine keeps the current entry marked on every move inside the app, back and forward included. Delete the `trackNavigation` line. A script of your own that changes the address dispatches `sovrium:navigated` on `document`.'
    )
  })

  test('says nothing of the keys on another type, or of another key', () => {
    expect(REMOVED_SIDEBAR_KEYS).toEqual(['clientSideNavigation', 'trackNavigation'])
    expect(migrationHintForRemovedSidebarKey('container', 'trackNavigation')).toBeUndefined()
    expect(migrationHintForRemovedSidebarKey(undefined, 'clientSideNavigation')).toBeUndefined()
    expect(migrationHintForRemovedSidebarKey('sidebar', 'groups')).toBeUndefined()
  })
})
