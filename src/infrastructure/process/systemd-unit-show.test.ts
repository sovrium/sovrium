/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseRunFacts, parseShow } from './systemd-unit-show'

describe('parseShow', () => {
  test('reads how the last run ended by name, in whatever order systemd prints it', () => {
    expect(
      parseShow(
        'InvocationID=6f1c2a9e4b7d4e0c9a3b5d8f2e1c4a7b\nExecMainStatus=1\nResult=exit-code\nNRestarts=3\nMainPID=0\nSubState=failed\nActiveState=failed\nMemoryCurrent=[not set]\n'
      )
    ).toEqual({
      active: 'failed',
      sub: 'failed',
      restarts: 3,
      unitResult: 'exit-code',
      execMainStatus: 1,
      invocationId: '6f1c2a9e4b7d4e0c9a3b5d8f2e1c4a7b',
    })
  })

  test('leaves out the invocation of a unit that never ran', () => {
    const status = parseShow(
      'ActiveState=inactive\nSubState=dead\nResult=success\nExecMainStatus=0\nInvocationID=\n'
    )
    expect(status).toMatchObject({ unitResult: 'success', execMainStatus: 0 })
    expect(status.invocationId).toBeUndefined()
  })

  test('leaves out an invocation id that is not 32 hex digits', () => {
    expect(parseShow('ActiveState=active\nInvocationID=--since=yesterday\n').invocationId).toBe(
      undefined
    )
  })

  test('leaves the three out when systemd reports none of them', () => {
    expect(parseShow('ActiveState=active\nSubState=running\nMainPID=4242\n')).toEqual({
      active: 'active',
      sub: 'running',
      mainPid: 4242,
      restarts: 0,
    })
  })
})

describe('parseRunFacts', () => {
  test('reads the main process start time --timestamp=unix prints, in seconds', () => {
    expect(
      parseRunFacts(
        'ActiveState=failed\nSubState=failed\nResult=exit-code\nExecMainStatus=1\nInvocationID=6f1c2a9e4b7d4e0c9a3b5d8f2e1c4a7b\nExecMainStartTimestamp=@1791450843\n'
      )
    ).toEqual({
      active: 'failed',
      sub: 'failed',
      result: 'exit-code',
      execMainStatus: 1,
      invocationId: '6f1c2a9e4b7d4e0c9a3b5d8f2e1c4a7b',
      startedAtSeconds: 1_791_450_843,
    })
  })

  test('has no start time for a unit that never started', () => {
    expect(
      parseRunFacts('ActiveState=inactive\nSubState=dead\nInvocationID=\nExecMainStartTimestamp=\n')
    ).toEqual({ active: 'inactive', sub: 'dead' })
  })
})
