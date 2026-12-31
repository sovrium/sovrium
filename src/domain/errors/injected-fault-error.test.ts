/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { InjectedFaultError } from './injected-fault-error'

describe('InjectedFaultError', () => {
  test('names the value, the command, the directory and the detail', () => {
    const error = new InjectedFaultError({
      value: 'crash',
      command: 'validate',
      cwd: '/srv/app',
      detail: 'while signing',
    })
    expect(error.name).toBe('InjectedFaultError')
    expect(error.message).toBe(
      'Injected fault (crash) while running "validate" in /srv/app: while signing'
    )
  })

  test('ends at the directory with no detail', () => {
    const error = new InjectedFaultError({ value: 'start', command: 'start', cwd: '/srv/app' })
    expect(error.message).toBe('Injected fault (start) while running "start" in /srv/app')
  })
})
