/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The manual automation run frames against the shared vectors, which the desktop's
 * native side reads in its own contract test.
 */

import { describe, expect, test } from 'bun:test'
import {
  DESKTOP_AUTOMATION_RUN_CHANNEL_VERSION,
  decodeDesktopAutomationRunAnswerFrame,
  decodeDesktopAutomationRunRequestFrame,
} from './desktop-automation-run'
import vectors from './desktop-automation-run-vectors.json'
import type {
  DesktopAutomationRunAnswerFrame,
  DesktopAutomationRunRequestFrame,
} from './desktop-automation-run'

interface Vector {
  readonly frame: unknown
  readonly kind: string
  readonly why: string
}

const classify = (
  decode:
    typeof decodeDesktopAutomationRunRequestFrame | typeof decodeDesktopAutomationRunAnswerFrame,
  frame: unknown,
  key: string
): string => {
  const decoded = decode(frame)
  if (decoded._tag === 'None') return 'invalid'
  const value: DesktopAutomationRunRequestFrame | DesktopAutomationRunAnswerFrame = decoded.value
  return value.k === key ? value.type : 'foreign'
}

const nonEmpty = (name: string, items: readonly Vector[]): readonly Vector[] => {
  if (items.length === 0) throw new Error(`the vectors' ${name} table is empty`)
  return items
}

describe('desktop automation run: the request', () => {
  for (const vector of nonEmpty('requests', vectors.requests)) {
    test(`${vector.kind}: ${vector.why}`, () => {
      expect(classify(decodeDesktopAutomationRunRequestFrame, vector.frame, vectors.key)).toBe(
        vector.kind
      )
    })
  }
})

describe('desktop automation run: the answer', () => {
  for (const vector of nonEmpty('answers', vectors.answers)) {
    test(`${vector.kind}: ${vector.why}`, () => {
      expect(classify(decodeDesktopAutomationRunAnswerFrame, vector.frame, vectors.key)).toBe(
        vector.kind
      )
    })
  }

  test('each table carries refused and foreign frames', () => {
    for (const table of [vectors.requests, vectors.answers]) {
      const kinds = table.map((vector) => vector.kind)
      expect(kinds).toContain('invalid')
      expect(kinds).toContain('foreign')
    }
  })
})

describe('desktop automation run: the frozen numbers', () => {
  test('version', () => {
    expect(DESKTOP_AUTOMATION_RUN_CHANNEL_VERSION).toBe(1)
  })
})
