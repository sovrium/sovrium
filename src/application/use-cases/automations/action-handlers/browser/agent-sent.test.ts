/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  NOTHING_SENT,
  approvedGesture,
  errorAfterSends,
  lastGestureTyped,
  sentBefore,
} from './agent-sent'
import type { AgentTraceEntry } from './agent-actions'

const FORM = 'POST https://portal.example.com/declarations'

/** A trace of the actions `verbs`, a fill written `secret` typing a credential. */
const traceOf = (...verbs: readonly string[]): readonly AgentTraceEntry[] =>
  verbs.map((verb, index) => ({
    step: index + 1,
    do: verb === 'secret' ? 'fill' : verb,
    ...(verb === 'secret' && { value: '***' }),
    status: 'ok',
  }))

describe('errorAfterSends', () => {
  test('an error with nothing sent before it is left as it is', () => {
    expect(errorAfterSends(NOTHING_SENT, 'step_failed: gone')).toBe('step_failed: gone')
  })

  test('opens on what was sent, then not to send it again, then why the run stopped', () => {
    expect(errorAfterSends({ sent: [FORM] }, 'the model could not be reached')).toBe(
      `Already sent after a person approved it (${FORM}). Do not send it again before checking the site. The run then stopped: the model could not be reached`
    )
  })

  test('a release that failed may have sent it, beside what surely was', () => {
    const error = errorAfterSends({ sent: ['POST https://a.example/1'], unsure: FORM }, 'late')
    expect(error).toStartWith('Already sent after a person approved it (POST https://a.example/1).')
    expect(error).toContain(`This may have been sent, after a person approved it (${FORM}).`)
    expect(errorAfterSends({ sent: [], unsure: FORM }, 'late')).not.toContain('Already sent')
  })
})

describe('approvedGesture', () => {
  test('names its requests, and never the address of one that typed a credential', () => {
    expect(approvedGesture([FORM, 'PUT https://portal.example.com/x'], false)).toBe(
      `${FORM}, PUT https://portal.example.com/x`
    )
    expect(approvedGesture([FORM], true)).not.toContain('portal.example.com')
  })
})

describe('lastGestureTyped', () => {
  test('a credential typed on the way to the last action', () => {
    expect(lastGestureTyped(traceOf('goto', 'fill', 'secret', 'check', 'click'))).toBe(true)
    expect(lastGestureTyped(traceOf('goto', 'secret'))).toBe(true)
  })

  test('not one typed in an earlier gesture, nor plain text', () => {
    expect(lastGestureTyped(traceOf('secret', 'click', 'fill', 'click'))).toBe(false)
    expect(lastGestureTyped(traceOf('fill', 'click'))).toBe(false)
    expect(lastGestureTyped([])).toBe(false)
  })
})

describe('sentBefore', () => {
  test('reads the lines a paused step kept, and nothing of an output without them', () => {
    expect(sentBefore({ sent: [FORM, 4] })).toEqual([FORM])
    expect(sentBefore({ held: [FORM] })).toEqual([])
    expect(sentBefore(undefined)).toEqual([])
  })
})
