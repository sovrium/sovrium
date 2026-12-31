/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComponentSchema } from '../..'
import { EXCLUDED_TYPES } from '../catalog'
import { SPECIMEN_REFUSED_TYPES, refusesUndrawableType } from './specimen-refusal'

/**
 * The filter ALONE, applied to a bare `Schema.Unknown`.
 *
 * `specimen.test.ts` already decodes through the real component union, which is
 * the right oracle for the FIELD. This file is about the leaf module itself, so
 * it exercises the predicate with nothing else in the way: a refusal that is
 * only ever observed through a ninety-branch union cannot be told apart from a
 * union that happened to reject the input for a reason of its own.
 */
const filtered = Schema.Unknown.pipe(Schema.check(refusesUndrawableType))
const decodeFilter = Schema.decodeUnknownSync(filtered)

/** The message the filter produces for one component, or `''` when it passes. */
const messageFor = (component: unknown): string => {
  try {
    decodeFilter(component)
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

describe('SPECIMEN_REFUSED_TYPES', () => {
  test('names the write-path types and the unbounded one, and nothing else', () => {
    // Exact in BOTH directions. Losing one ships a live submit control into a
    // preview frame (ADR-022 A3 clause 2); adding a third silently stops an author
    // drawing a type nobody decided to refuse. `form` covers a table-bound form
    // too.
    expect([...SPECIMEN_REFUSED_TYPES].toSorted()).toEqual([
      'form',
      'questionnaire',
      'specimen',
      'spreadsheet',
    ])
  })

  test('covers every type the catalogue refuses to draw, so the two cannot drift apart', () => {
    // The catalogue owns the refusal for the types it declines to DRAW; this
    // list decides what may be DECLARED. They are two hand-written lists of one
    // safety property, and the module's own doc says the stricter wins — which
    // is only true while this list is a SUPERSET. It is asserted here rather
    // than derived, because deriving it would make the leaf module import the
    // catalogue and give a decode-time safety rule an initialization order to
    // get wrong: the whole reason this file has no imports but `effect`.
    const refused = new Set<string>(SPECIMEN_REFUSED_TYPES)
    expect(Object.keys(EXCLUDED_TYPES).filter((type) => !refused.has(type))).toEqual([])
  })

  test('the catalogue does NOT refuse `specimen`, which is why this list is the stricter one', () => {
    // The negative half of the superset above. Without it, the assertion would
    // still pass if the two lists were made identical — and identical is wrong:
    // nesting a specimen is unbounded rather than unsafe, so the catalogue has
    // no reason to carry it and this list must.
    expect(Object.keys(EXCLUDED_TYPES)).not.toContain('specimen')
  })
})

describe('refusesUndrawableType', () => {
  test('refuses `form` by naming the decision, not just failing', () => {
    // An author told only "invalid" tries a different spelling; one told why
    // moves the form to a page of its own.
    expect(() => decodeFilter({ type: 'form' })).toThrow(
      /preview frame may carry no write path \(ADR-022 A3 clause 2\)/
    )
  })

  test('names the offending type in its own message', () => {
    expect(messageFor({ type: 'form' })).toContain('`form`')
  })

  test('refuses `specimen` for the OTHER reason — unbounded, not unsafe', () => {
    expect(() => decodeFilter({ type: 'specimen' })).toThrow(/cannot draw another `specimen`/)
  })

  test('gives each refusal its own sentence', () => {
    // A sentence written once and pasted across N refusals goes false on all N
    // together, and no reader can tell which one it stopped describing.
    const messages = SPECIMEN_REFUSED_TYPES.map((type) => messageFor({ type }))
    expect(messages.filter((message) => message === '')).toEqual([])
    expect(new Set(messages).size).toBe(messages.length)
  })

  test('accepts a plain `button` — the positive control', () => {
    // Without this, every assertion above passes identically against a filter
    // that refuses everything it is handed.
    expect(() => decodeFilter({ type: 'button', label: 'Save' })).not.toThrow()
  })

  test('accepts a node that declares no readable `type`, leaving that to the union', () => {
    // The filter's job is the refusal list. A malformed component is the
    // union's business, and answering `false` here would report a write-path
    // refusal for a config whose defect is something else entirely.
    expect(() => decodeFilter({})).not.toThrow()
    expect(() => decodeFilter({ type: 42 })).not.toThrow()
    expect(() => decodeFilter('form')).not.toThrow()
  })
})

describe('the refusal reaches every depth — a property of WHERE it is applied', () => {
  /**
   * Decoded through the real union, deliberately.
   *
   * Depth-independence is not a property of the predicate above — it reads the
   * outermost node and nothing else. It comes from the check sitting on the
   * union a specimen's `children` recurse THROUGH, so this is the only oracle
   * that can observe it, and it is what would go quiet if the check were moved
   * onto the specimen branch instead.
   */
  const decode = Schema.decodeUnknownSync(ComponentSchema)

  test('refuses a write path nested three levels inside the drawn component', () => {
    expect(() =>
      decode({
        type: 'specimen',
        component: {
          type: 'card',
          children: [{ type: 'container', children: [{ type: 'form' }] }],
        },
      })
    ).toThrow(/preview frame may carry no write path/)
  })

  test('still draws the same nesting when the leaf is a type it MAY draw', () => {
    expect(() =>
      decode({
        type: 'specimen',
        component: {
          type: 'card',
          children: [{ type: 'container', children: [{ type: 'button', label: 'Fine' }] }],
        },
      })
    ).not.toThrow()
  })
})
