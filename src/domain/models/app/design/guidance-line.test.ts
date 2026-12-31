/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { splitGuidanceLine } from './guidance-line'

/**
 * Why this is a parser rather than a `split('.')`: the first sentence-ending
 * period sits INSIDE the quotation, so the naive split cuts after
 * "Done." and hands a reader an instruction carrying one unbalanced `"`.
 * The two halves each look plausible in isolation, which is what makes the
 * failure silent.
 */
const QUOTED =
  'Name the gesture the visitor makes: "Drag the card to Done. The board keeps ' +
  'it." A gesture reads as an instruction, and an adjective nobody can act on reads as a slogan.'

/** Every character that could leave a half unbalanced. */
const quoteCount = (text: string): number => (text.match(/["“”]/g) ?? []).length

describe('splitting a declared writing rule into its two registers', () => {
  test('splits an ordinary instruction from the reason that follows it', () => {
    expect(
      splitGuidanceLine('Lead a CTA with its verb. A verb tells the reader what happens next.')
    ).toEqual({
      instruction: 'Lead a CTA with its verb.',
      rationale: 'A verb tells the reader what happens next.',
    })
  })

  test('does NOT cut inside a quotation', () => {
    // THE CLAUSE THIS FUNCTION EXISTS FOR. The cut belongs after the closing
    // quote, not after the first period — which is four words earlier and
    // inside someone else's sentence.
    const { instruction, rationale } = splitGuidanceLine(QUOTED)

    expect(instruction).toEndWith('keeps it."')
    expect(rationale).toStartWith('A gesture reads as an instruction')
    expect(quoteCount(instruction) % 2, 'the instruction carries an unbalanced quote').toBe(0)
    expect(quoteCount(rationale ?? '') % 2, 'the rationale carries an unbalanced quote').toBe(0)
  })

  test('rejoining the halves reproduces the declaration exactly', () => {
    // Invariant 1, asserted over every shape this parser has to handle. A split
    // that drops or invents a word rewrites the operator's rule on the one page
    // whose whole claim is that it shows their own words.
    for (const line of [
      QUOTED,
      'Lead a CTA with its verb. A verb tells the reader what happens next.',
      'Never an exclamation mark in product chrome. It reads as a sales voice.',
      'Say what this is, then the one next action.',
      'Two sentences. Then a third one here. And a fourth.',
    ]) {
      const { instruction, rationale } = splitGuidanceLine(line)
      const rejoined = `${instruction} ${rationale ?? ''}`.replace(/\s+/g, ' ').trim()

      expect(rejoined, `the split rewrote: ${line}`).toBe(line.replace(/\s+/g, ' ').trim())
    }
  })

  test('leaves a single-sentence rule WHOLE, with no rationale', () => {
    // A complete rule in one sentence is a complete rule. An empty rationale
    // row would be a worse lie than no row, and a cut on something that is not
    // a sentence end would invent a boundary the author never wrote.
    expect(splitGuidanceLine('Say what this is, then the one next action.')).toEqual({
      instruction: 'Say what this is, then the one next action.',
    })
    expect(splitGuidanceLine('No stock photography, ever.').rationale).toBeUndefined()
  })

  test('splits at the FIRST boundary, so the instruction is one sentence', () => {
    // The rationale may run to several sentences; the thing a writer must obey
    // may not. A parser splitting at the last boundary would deliver the rule as
    // the tail of a paragraph about why.
    expect(splitGuidanceLine('Two sentences. Then a third one here. And a fourth.')).toEqual({
      instruction: 'Two sentences.',
      rationale: 'Then a third one here. And a fourth.',
    })
  })

  test('does not split on an abbreviation or a decimal mid-sentence', () => {
    // A boundary needs whitespace and a CAPITAL after it. Without that clause a
    // version number or a lower-case continuation becomes a sentence end.
    expect(splitGuidanceLine('Ship 1.0 before adding a second theme.').rationale).toBeUndefined()
    expect(splitGuidanceLine('Keep it short. then stop.').rationale).toBeUndefined()
  })

  test('handles a line that is only whitespace or empty without inventing halves', () => {
    expect(splitGuidanceLine('   ')).toEqual({ instruction: '' })
    expect(splitGuidanceLine('')).toEqual({ instruction: '' })
  })
})
