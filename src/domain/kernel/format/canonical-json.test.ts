/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { canonicalJson, canonicalJsonBytes } from './canonical-json'

describe('canonicalJson', () => {
  test('sorts object members by key and drops whitespace', () => {
    expect(canonicalJson({ b: 1, a: [true, null, 'x'], c: { z: 0, y: 'é' } })).toBe(
      '{"a":[true,null,"x"],"b":1,"c":{"y":"é","z":0}}'
    )
  })

  test('spells the same value the same way whatever the member order', () => {
    expect(canonicalJson({ seq: 1, type: 'sent' })).toBe(canonicalJson({ type: 'sent', seq: 1 }))
  })

  test('sorts keys by UTF-16 code units, upper case before lower case', () => {
    expect(canonicalJson({ b: 1, B: 2, a: 3 })).toBe('{"B":2,"a":3,"b":1}')
  })

  test('leaves out a member whose value is undefined', () => {
    expect(canonicalJson({ a: 1, signer: undefined })).toBe('{"a":1}')
  })

  test('spells numbers and escapes strings as JSON.stringify does', () => {
    expect(canonicalJson([1e21, 0.1, -0, 'a"b\n'])).toBe('[1e+21,0.1,0,"a\\"b\\n"]')
    expect(canonicalJson(Number.NaN)).toBe('null')
  })

  test('round-trips through JSON.parse to the same spelling', () => {
    const value = { at: '2026-11-03T10:00:00.000Z', data: { k: ['v', 2] }, seq: 3 }
    expect(canonicalJson(JSON.parse(canonicalJson(value)))).toBe(canonicalJson(value))
  })

  test('orders keys by UTF-16 code units, so an astral character sorts before U+FFFF', () => {
    // By code point 😀 (U+1F600) comes after U+FFFF; by code unit (0xD83D) it comes first.
    expect(canonicalJson({ '\uffff': 1, '😀': 2 })).toBe('{"😀":2,"\uffff":1}')
  })

  test('keeps non-ASCII text raw and escapes control characters and lone surrogates in lowercase hex', () => {
    expect(canonicalJson(['é😀\u2028', '\u001f', '\ud800'])).toBe(
      '["é😀\u2028","\\u001f","\\ud800"]'
    )
    // A lone surrogate is spelled as an escape, so its bytes stay ASCII and never become U+FFFD.
    expect(new TextDecoder().decode(canonicalJsonBytes('\ud800'))).toBe('"\\ud800"')
  })

  test('spells a null member, and leaves out an absent one: the two hash differently', () => {
    expect(canonicalJson({ a: null })).toBe('{"a":null}')
    expect(canonicalJson({ a: undefined })).toBe('{}')
  })

  test('keeps array order and sorts the members of objects nested in arrays', () => {
    expect(canonicalJson([[{ b: 1, a: [2, 1] }], 3, [[]]])).toBe('[[{"a":[2,1],"b":1}],3,[[]]]')
  })

  test('spells integers past 2^53 and tiny fractions as ECMAScript does', () => {
    expect(canonicalJson([2 ** 53 + 2, 1e-7, 5e-324, 123.456e5])).toBe(
      '[9007199254740994,1e-7,5e-324,12345600]'
    )
  })

  test('hands the UTF-8 bytes of the spelling', () => {
    expect([...canonicalJsonBytes({ é: 1 })]).toEqual([...new TextEncoder().encode('{"é":1}')])
  })
})

/**
 * One spelling per caller, kept as oracles: this module must answer byte for
 * byte what each caller that hashes expects.
 */
const callerSpelling = {
  /** The kernel's own spelling, typed to JSON values. */
  kernel: (value: unknown): string => {
    if (value === null || typeof value === 'boolean' || typeof value === 'number') {
      return JSON.stringify(value)
    }
    if (typeof value === 'string') return JSON.stringify(value)
    if (Array.isArray(value)) return `[${value.map(callerSpelling.kernel).join(',')}]`
    const record = value as Readonly<Record<string, unknown>>
    const members = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .toSorted((left, right) => (left === right ? 0 : left < right ? -1 : 1))
      .map((key) => `${JSON.stringify(key)}:${callerSpelling.kernel(record[key])}`)
    return `{${members.join(',')}}`
  },
  /** The boot ledger's config hash. */
  bootLedger: (value: unknown): string => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
    if (Array.isArray(value))
      return `[${value.map((item) => callerSpelling.bootLedger(item)).join(',')}]`
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${callerSpelling.bootLedger(item)}`)
    return `{${entries.join(',')}}`
  },
  /** The reader-state stamp of a page partial. */
  pagePartial: (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(callerSpelling.pagePartial).join(',')}]`
    if (value !== null && typeof value === 'object') {
      const record = value as Readonly<Record<string, unknown>>
      const entries = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .toSorted()
        .map((key) => `${JSON.stringify(key)}:${callerSpelling.pagePartial(record[key])}`)
      return `{${entries.join(',')}}`
    }
    return JSON.stringify(value) ?? 'null'
  },
  /** The seed replay's equality key, never hashed. */
  seedReplay: (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(callerSpelling.seedReplay).join(',')}]`
    if (value !== null && typeof value === 'object') {
      const entries = Object.entries(value).toSorted(([a], [b]) => a.localeCompare(b))
      return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${callerSpelling.seedReplay(inner)}`).join(',')}}`
    }
    return JSON.stringify(value) ?? 'null'
  },
}

/** JSON values of every shape the callers hash: config snapshots, signature events, reader states. */
const CORPUS: readonly unknown[] = [
  null,
  true,
  0,
  -0,
  1e21,
  Number.NaN,
  'é😀 \u001f\ud800',
  [],
  {},
  [null, [[]], { b: 1, a: 2 }],
  { b: 1, B: 2, a: 3, '￿': 4, '😀': 5, '10': 6, '2': 7, '': 8 },
  { absent: undefined, present: null, nested: { z: [{ y: 1, x: undefined }], a: 'x' } },
  {
    type: 'signed',
    seq: 3,
    at: '2026-11-03T10:00:00.000Z',
    data: { field: 'signature', salt: 'c2FsdA', value: { email: 'a@b.example', phone: '' } },
    previous: 'f'.repeat(64),
  },
  {
    tables: [
      { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
    ],
    pages: [{ name: 'home', path: '/', sections: [] }],
    auth: { strategies: [{ type: 'emailAndPassword' }] },
  },
  { role: 'member', userId: 'u_1', groups: ['b', 'a'], prefs: { theme: 'dark', lang: undefined } },
]

describe('canonicalJson, against the spelling each caller expects', () => {
  test('spells every JSON value byte for byte as the kernel does', () => {
    CORPUS.forEach((value) => {
      expect(canonicalJson(value)).toBe(callerSpelling.kernel(value))
    })
  })

  test('spells every value byte for byte as the boot ledger does, undefined included', () => {
    ;[...CORPUS, undefined, [undefined, () => 1], { f: () => 1 }, new Date(0)].forEach((value) => {
      expect(canonicalJson(value)).toBe(callerSpelling.bootLedger(value))
    })
  })

  test('spells every value byte for byte as the page partials do, undefined included', () => {
    ;[...CORPUS, undefined, [undefined], new Date(0)].forEach((value) => {
      expect(canonicalJson(value)).toBe(callerSpelling.pagePartial(value))
    })
  })

  test('gives the seed-replay comparison the same verdict on JSON values', () => {
    const pairs: readonly (readonly [unknown, unknown])[] = [
      [
        { en: 'Hello', fr: 'Bonjour' },
        { fr: 'Bonjour', en: 'Hello' },
      ],
      [
        { B: 1, a: 2 },
        { a: 2, B: 1 },
      ],
      [{ a: [1, 2] }, { a: [2, 1] }],
      [{ a: { b: 1 } }, { a: { b: 2 } }],
      [{ a: null }, { a: null }],
      [[{ x: 1, y: 2 }], [{ y: 2, x: 1 }]],
    ]
    pairs.forEach(([left, right]) => {
      expect(canonicalJson(left) === canonicalJson(right)).toBe(
        callerSpelling.seedReplay(left) === callerSpelling.seedReplay(right)
      )
    })
  })

  test('sorts keys by code units where the seed-replay spelling sorts by locale', () => {
    // The spelling differs (an equality key, never hashed); the verdict above does not.
    expect(canonicalJson({ a: 1, B: 2 })).toBe('{"B":2,"a":1}')
    expect(callerSpelling.seedReplay({ a: 1, B: 2 })).toBe('{"a":1,"B":2}')
  })
})
