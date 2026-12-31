/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  definitionNamesOf,
  forgetDefinitionName,
  rememberDefinitionName,
} from './automation-definition-names'

describe('the definition names of a database client', () => {
  test('are kept per client, so one database never names another database’s definition', () => {
    const first = {}
    const second = {}
    rememberDefinitionName(first, 'd-1', 'order-intake')
    expect(definitionNamesOf(first).get('d-1')).toBe('order-intake')
    expect(definitionNamesOf(second).get('d-1')).toBeUndefined()
  })

  test('a forgotten definition is read again, and an empty name is never kept', () => {
    const client = {}
    rememberDefinitionName(client, 'd-2', 'nightly-digest')
    forgetDefinitionName(client, 'd-2')
    rememberDefinitionName(client, 'd-3', '')
    rememberDefinitionName(client, 'd-4', null)
    expect(definitionNamesOf(client).size).toBe(0)
  })
})
