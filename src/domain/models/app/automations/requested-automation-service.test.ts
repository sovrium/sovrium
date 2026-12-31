/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { requestedAutomation } from './requested-automation-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'field-notes',
  automations: [
    { name: 'summarise', triggers: [{ type: 'webhook', path: 'summarise-note' }] },
    { name: 'print', triggers: [{ type: 'manual' }] },
  ],
} as unknown as App

describe('requestedAutomation', () => {
  test('reads the automation a request starts, by its name', () => {
    expect(requestedAutomation(app, '/api/automations/print/trigger')).toBe('print')
    expect(requestedAutomation(app, '/api/automations/sum%20up/webhook')).toBe('sum up')
  })

  test('reads the automation behind a function endpoint', () => {
    expect(requestedAutomation(app, '/fn/summarise-note')).toBe('summarise')
    expect(requestedAutomation(app, '/fn/unknown')).toBeUndefined()
  })

  test('says nothing of a request that starts none', () => {
    expect(requestedAutomation(app, '/api/automations/runs')).toBeUndefined()
    expect(requestedAutomation(app, '/api/tables/notes/records')).toBeUndefined()
  })
})
