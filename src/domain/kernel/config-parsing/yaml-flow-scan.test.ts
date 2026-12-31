/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { scanFlow, type FlowCollection } from './yaml-flow-scan'

/** The entries as written: the key, then the value. */
const written = (text: string, flow: FlowCollection | undefined) =>
  flow?.entries.map(({ key, value }) =>
    [key, value].flatMap((span) => (span === undefined ? [] : [text.slice(span.start, span.end)]))
  )

describe('scanFlow', () => {
  test('reads each entry of a mapping as it is written', () => {
    const text = `x: { id: 1, 'name': "a, b: }", "on":[1, { b: 2 }], url: http://a.b/c#d } # end`
    const flow = scanFlow(text, 3)
    expect(written(text, flow)).toEqual([
      ['id', '1'],
      [`'name'`, `"a, b: }"`],
      [`"on"`, '[1, { b: 2 }]'],
      ['url', 'http://a.b/c#d'],
    ])
    expect(text.slice(flow?.end)).toBe(' # end')
  })

  test('reads the items of a list over several lines, with a trailing comma', () => {
    const text = "[\n  it's here,\n  {\n    a: 1\n  },\n]"
    expect(written(text, scanFlow(text, 0))).toEqual([["it's here"], ['{\n    a: 1\n  }']])
  })

  test('keeps each comment with the entry it was written with', () => {
    const text = [
      '[ # open',
      '  # one',
      '  1, # first, [',
      '',
      '  2 # second',
      '  # after',
      ']',
    ].join('\n')
    const flow = scanFlow(text, 0)
    expect(flow?.entries.map(({ above, beside }) => ({ above, beside }))).toEqual([
      { above: ['# open', '# one'], beside: '# first, [' },
      { above: [''], beside: '# second' },
    ])
    expect(flow?.below).toEqual(['# after'])
  })

  test('answers undefined for what is not a collection, or never closes', () => {
    expect(scanFlow('a: 1', 0)).toBeUndefined()
    expect(scanFlow('[1, 2', 0)).toBeUndefined()
    expect(scanFlow('[1, 2}', 0)).toBeUndefined()
    expect(scanFlow('["1, 2]', 0)).toBeUndefined()
  })
})
