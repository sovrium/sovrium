/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { systemPrompt } from './assist-prompt'

/**
 * Every example of the builder's system prompt, as `[request, answer]`: the
 * request quoted, the answer up to the next quoted request.
 */
const examplesOf = (prompt: string): readonly (readonly [string, string])[] => {
  const from = prompt.indexOf('Examples.')
  if (from === -1) return []
  const tail = prompt.slice(from + 'Examples.'.length)
  const end = tail.search(/\. (?:When|No tool|Answer) /)
  const block = end === -1 ? tail : tail.slice(0, end + 1)
  return [...block.matchAll(/"([^"]+)":\s*([^"]*)/g)].map(
    (match) => [match[1] ?? '', (match[2] ?? '').trim()] as const
  )
}

/**
 * A stand-in a small model takes as a name: "what they want to see",
 * "something", "X". An example names the real things of a business.
 */
const STAND_IN =
  /\bwhat (?:they|you|the person|people) (?:want|wants|need|needs)\b|\b(?:something|anything|whatever|stuff|foo|bar)\b|\b[XYZ]\b|<[^>]+>|\.\.\.|…/i

const SIGN_IN = /\blog ?in\b|\bsign[- ]?in\b|\bconnexion\b/i

/** Whether an answer to a sign-in request adds something instead of pointing at what exists. */
const addsOne = (answer: string): boolean =>
  /\b(?:a|an) [^.;]*\bpage\b|\bturns sign-in on\b/i.test(answer) ||
  !/\balready\b|\badd nothing\b/i.test(answer)

/** A small model reads the whole system prompt on every call: it stays short. */
const SYSTEM_PROMPT_BYTE_CEILING = 1400

describe('systemPrompt size', () => {
  for (const locale of ['en', 'fr'] as const) {
    test(`${locale}: stays under ${SYSTEM_PROMPT_BYTE_CEILING} bytes`, () => {
      expect(new TextEncoder().encode(systemPrompt(locale)).length).toBeLessThanOrEqual(
        SYSTEM_PROMPT_BYTE_CEILING
      )
    })
  }
})

describe('systemPrompt examples', () => {
  for (const locale of ['en', 'fr'] as const) {
    const examples = examplesOf(systemPrompt(locale))

    test(`${locale}: the examples are read (positive control)`, () => {
      expect(examples.length).toBeGreaterThan(0)
    })

    test(`${locale}: no example holds a stand-in a model can take as a name`, () => {
      expect(examples.filter(([request, answer]) => STAND_IN.test(`${request} ${answer}`))).toEqual(
        []
      )
    })

    test(`${locale}: no example adds a page or a kind of thing for signing in`, () => {
      // A new app already has sign-in, and the app's description then says
      // "Never add a page or a kind of thing for signing in": an example asking
      // for a sign-in page answers with the page the app already has.
      const signIn = examples.filter(([request]) => SIGN_IN.test(request))
      expect(signIn.filter(([, answer]) => addsOne(answer))).toEqual([])
    })

    test(`${locale}: no example adds a list page for a kind of thing it adds`, () => {
      // Adding a kind of thing in an app people sign in to already makes its list page.
      expect(
        examples.filter(([, answer]) =>
          /\badd (?:them|it)\b[^.]*\b(?:then|and)\b[^.]*\blist page\b/i.test(answer)
        )
      ).toEqual([])
    })

    test(`${locale}: an example making a list page says adding the kind of thing makes it`, () => {
      // "Show me my suppliers" in an app with no suppliers: adding them makes
      // their list page; a list page asked for after it is a second one.
      const listPages = examples.filter(([, answer]) => /\blist page\b/i.test(answer))
      expect(listPages.filter(([, answer]) => !/\badd [^.]*\bmakes\b/i.test(answer))).toEqual([])
    })
  }
})
