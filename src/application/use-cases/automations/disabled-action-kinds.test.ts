/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AUTOMATION_DISABLED_ACTIONS_VAR } from '@/domain/models/process-env/automation-disabled-actions'
import {
  disabledActionsRefusal,
  dispatchRefusal,
  readDisabledActions,
} from './disabled-action-kinds'
import type { App } from '@/domain/models/app'

const appUsing = (type: string, operator: string): App =>
  ({
    name: 'disabled-kinds',
    automations: [
      {
        name: 'reach-out',
        trigger: { type: 'manual' },
        actions: [{ name: 'step-1', type, operator }],
      },
    ],
  }) as unknown as App

const env = (value: string) => ({ [AUTOMATION_DISABLED_ACTIONS_VAR]: value })

describe('disabled action kinds read the engine registry', () => {
  test.each([
    ['notification', 'sms'],
    ['http', 'search'],
    ['http', 'readPage'],
    ['data', 'parseCsv'],
    ['data', 'splitOut'],
    ['http', 'readFeed'],
    ['data', 'merge'],
    ['flow', 'commit'],
    ['transfer', 'upload'],
    ['transfer', 'list'],
  ])('%s.%s is a known kind the variable may name', (type, operator) => {
    expect(readDisabledActions(env(`${type}.${operator}`)).ok).toBe(true)
  })

  test.each([
    ['notification', 'notification', 'sms'],
    ['http', 'http', 'search'],
    ['http', 'http', 'readPage'],
    ['data', 'data', 'parseCsv'],
    ['http.readFeed', 'http', 'readFeed'],
    ['http', 'http', 'readFeed'],
    ['transfer.upload', 'transfer', 'upload'],
    ['transfer', 'transfer', 'delete'],
  ])('%s turns off %s.%s at start and at dispatch', (entry, type, operator) => {
    expect(disabledActionsRefusal(appUsing(type, operator), env(entry))).toContain(
      `${type}.${operator}`
    )
    expect(dispatchRefusal(env(entry), type, operator)).toContain(`${type}.${operator}`)
  })

  test('a kind other than the one listed still runs', () => {
    expect(disabledActionsRefusal(appUsing('http', 'search'), env('http.post'))).toBeUndefined()
    expect(
      disabledActionsRefusal(appUsing('transfer', 'list'), env('transfer.upload'))
    ).toBeUndefined()
  })
})
