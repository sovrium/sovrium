/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { agentBackendRefusal } from './browser-target'

describe('the browser agent on each backend', () => {
  test('WebKit is refused, naming the fix', () => {
    const refusal = agentBackendRefusal({ kind: 'webkit' })
    expect(refusal).toStartWith('browser_backend_refused:')
    expect(refusal).toContain('BROWSER_BACKEND=chrome')
    expect(refusal).toContain('Chrome or Edge')
  })

  test('Chrome, spawned or connected, runs the agent', () => {
    expect(agentBackendRefusal({ kind: 'spawn', path: '/usr/bin/chrome' })).toBeUndefined()
    expect(agentBackendRefusal({ kind: 'connect', cdpUrl: 'ws://chrome:9222' })).toBeUndefined()
  })
})
