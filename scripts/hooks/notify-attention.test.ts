/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { notifierCommand } from './notify-attention'

describe('notifierCommand', () => {
  test('macOS with terminal-notifier', () => {
    expect(notifierCommand('Hi', (b) => b === 'terminal-notifier')).toEqual([
      'terminal-notifier',
      '-message',
      'Hi',
      '-title',
      'Claude Code',
      '-sound',
      'Ping',
    ])
  })

  test('a Linux desktop with notify-send; the message is never read as an option', () => {
    expect(notifierCommand('-x', (b) => b === 'notify-send')).toEqual([
      'notify-send',
      '--',
      'Claude Code',
      '-x',
    ])
  })

  test('neither: nothing runs', () => {
    expect(notifierCommand('Hi', () => false)).toBeUndefined()
  })
})
