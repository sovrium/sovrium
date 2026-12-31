/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REMOVED_CONNECTIONS_HINTS, migrationHintForRemovedConnectionsKey } from './removed-keys'

describe('migrationHintForRemovedConnectionsKey', () => {
  test('says nothing about a key it does not list', () => {
    expect(migrationHintForRemovedConnectionsKey('connections[0]', 'name')).toBeUndefined()
    expect(migrationHintForRemovedConnectionsKey('connections[0].props', 'host')).toBeUndefined()
  })

  test('refuses `_test` on connection props, saying nothing replaces it', () => {
    const hint = migrationHintForRemovedConnectionsKey('connections[2].props', '_test')
    expect(hint).toContain('`_test` has been removed')
    expect(hint).toContain('nothing replaces it')
  })

  test("refuses `pool` on connection props, naming the engine's own limits", () => {
    const hint = migrationHintForRemovedConnectionsKey('connections[0].props', 'pool')
    expect(hint).toContain('`pool` (`max`, `idleTimeoutSeconds`) has been removed')
    expect(hint).toContain('at most 5 connections')
  })

  test("says nothing about `_test` outside a connection's props", () => {
    expect(migrationHintForRemovedConnectionsKey('connections[0]', '_test')).toBeUndefined()
    expect(migrationHintForRemovedConnectionsKey('tables[0]', '_test')).toBeUndefined()
  })

  test('refuses `statementTimeoutMs` on connection props, naming the operator variable', () => {
    const hint = migrationHintForRemovedConnectionsKey('connections[1].props', 'statementTimeoutMs')
    expect(hint).toContain('`statementTimeoutMs` has been removed')
    expect(hint).toContain('`SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS`')
  })

  test('every removed key has a message that names the key and says it was removed', () => {
    for (const [key, hint] of REMOVED_CONNECTIONS_HINTS) {
      expect(hint).toContain(`\`${key}\``)
      expect(hint).toContain('has been removed')
    }
  })
})
