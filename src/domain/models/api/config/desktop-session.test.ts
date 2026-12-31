/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The desktop session frames against the shared vectors, which the desktop's
 * native side reads in its own contract test.
 */

import { describe, expect, test } from 'bun:test'
import {
  DESKTOP_SESSION_CHANNEL_VERSION,
  DESKTOP_SESSION_MAX_AGE_MS,
  DESKTOP_FIRST_ACCOUNT_PATH,
  decodeDesktopFirstAccountAnswerFrame,
  decodeDesktopFirstAccountRequestFrame,
  decodeDesktopSessionAnswerFrame,
  decodeDesktopSessionRequestFrame,
} from './desktop-session'
import vectors from './desktop-session-vectors.json'
import type {
  DesktopFirstAccountAnswerFrame,
  DesktopFirstAccountRequestFrame,
  DesktopSessionAnswerFrame,
  DesktopSessionRequestFrame,
} from './desktop-session'
import type { Option } from 'effect'

/** Every frame of the contract, in both directions. */
type ContractFrame =
  | DesktopSessionRequestFrame
  | DesktopSessionAnswerFrame
  | DesktopFirstAccountRequestFrame
  | DesktopFirstAccountAnswerFrame

interface Vector {
  readonly frame: unknown
  readonly kind: string
  readonly why: string
}

const classify = (
  decode: (frame: unknown) => Option.Option<ContractFrame>,
  frame: unknown,
  key: string
): string => {
  const decoded = decode(frame)
  if (decoded._tag === 'None') return 'invalid'
  return decoded.value.k === key ? decoded.value.type : 'foreign'
}

const nonEmpty = (name: string, items: readonly Vector[]): readonly Vector[] => {
  if (items.length === 0) throw new Error(`the vectors' ${name} table is empty`)
  return items
}

describe('desktop session: the request', () => {
  for (const vector of nonEmpty('requests', vectors.requests)) {
    test(`${vector.kind}: ${vector.why}`, () => {
      expect(classify(decodeDesktopSessionRequestFrame, vector.frame, vectors.key)).toBe(
        vector.kind
      )
    })
  }
})

describe('desktop session: the answer', () => {
  for (const vector of nonEmpty('answers', vectors.answers)) {
    test(`${vector.kind}: ${vector.why}`, () => {
      expect(classify(decodeDesktopSessionAnswerFrame, vector.frame, vectors.key)).toBe(vector.kind)
    })
  }

  test('each table carries refused and foreign frames', () => {
    for (const table of [
      vectors.requests,
      vectors.answers,
      vectors.firstAccountRequests,
      vectors.firstAccountAnswers,
    ]) {
      const kinds = table.map((vector) => vector.kind)
      expect(kinds).toContain('invalid')
      expect(kinds).toContain('foreign')
    }
  })
})

describe("desktop session: the owner's first account", () => {
  for (const vector of nonEmpty('firstAccountRequests', vectors.firstAccountRequests)) {
    test(`${vector.kind}: ${vector.why}`, () => {
      expect(classify(decodeDesktopFirstAccountRequestFrame, vector.frame, vectors.key)).toBe(
        vector.kind
      )
    })
  }
  for (const vector of nonEmpty('firstAccountAnswers', vectors.firstAccountAnswers)) {
    test(`${vector.kind}: ${vector.why}`, () => {
      expect(classify(decodeDesktopFirstAccountAnswerFrame, vector.frame, vectors.key)).toBe(
        vector.kind
      )
    })
  }

  test("the page an address opens is the engine's own", () => {
    expect(DESKTOP_FIRST_ACCOUNT_PATH).toBe('/auth/first-account')
  })
})

describe('desktop session: the frozen numbers', () => {
  test('version and the longest a session lives without being extended', () => {
    expect(DESKTOP_SESSION_CHANNEL_VERSION).toBe(1)
    expect(DESKTOP_SESSION_MAX_AGE_MS).toBe(43_200_000)
  })
})
