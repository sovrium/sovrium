/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { describeError, errorText, unhandledErrorLog, withoutSourceLines } from './unhandled-error'

/** The described lines, without the stack frames a thrown error adds. */
const textsOf = (error: unknown) => describeError(error).filter((line) => !line.startsWith('at '))

describe('errorText', () => {
  test('is the message of an error, an empty one included, and the text of anything else', () => {
    expect(errorText(new Error('Badge printer offline'))).toBe('Badge printer offline')
    expect(errorText(new AggregateError([new Error('one')], ''))).toBe('')
    expect(errorText({ desk: 'Front desk 4' })).toBe('[object Object]')
    expect(errorText(undefined)).toBe('undefined')
  })

  test('names nothing when what was thrown has no text', () => {
    expect(errorText(Object.create(null))).toBe('code action failed')
  })
})

describe('describeError', () => {
  test('tells the error and every error inside it', () => {
    const cause = new Error('Failed to update record 101')
    expect(textsOf(Object.assign(new Error('The desk could not finish'), { cause }))).toEqual([
      'Error: The desk could not finish',
      'cause: Error: Failed to update record 101',
    ])
    expect(textsOf(new AggregateError([cause, 'closed'], ''))).toEqual([
      'AggregateError: ',
      'one of: Error: Failed to update record 101',
      'one of: closed',
    ])
  })

  test('tells what a thrown object holds, each text as it was written', () => {
    expect(describeError({ desk: 'Front "4"', drawer: { key: 'D-7731' }, open: null })).toEqual([
      'desk: Front "4"',
      'drawer.key: D-7731',
      'open: null',
    ])
  })

  test('ends on an error that holds itself, or that cannot be read', () => {
    const looped: Record<string, unknown> = {}
    looped['self'] = looped
    expect(describeError(looped)).toEqual(['self.self.self.self.self: …'])
    const unreadable = {
      get desk() {
        throw new Error('no')
      },
    }
    expect(describeError(unreadable)).toEqual(['[object Object]'])
  })
})

describe('the server log text', () => {
  test('masks each entry on its own, under the automation it came from', () => {
    expect(
      unhandledErrorLog('pair-printer', ['Error: token abc123', 'cause: Error: abc123'], (text) =>
        text.replaceAll('abc123', '***')
      )
    ).toBe(
      "[code step] an error the script of 'pair-printer' never handled ended its step\n  Error: token ***\n  cause: Error: ***"
    )
  })

  test('leaves out the lines a crash quotes from the script', () => {
    expect(
      withoutSourceLines(
        "12 | const token = 'abc123'\n        ^\nerror: Offline\n      at x.js:1:2\n"
      )
    ).toBe('error: Offline\n      at x.js:1:2')
  })
})
