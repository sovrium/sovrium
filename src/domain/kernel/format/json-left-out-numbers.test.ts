/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  createLeftOutNumbersCounter,
  LEFT_OUT_NUMBERS_LIMIT,
  leavesOutTooManyNumbers,
} from './json-left-out-numbers'

const encoder = new TextEncoder()

const countOfBytes = (...parts: readonly Uint8Array[]): number => {
  const counter = createLeftOutNumbersCounter()
  parts.forEach((part) => counter.take(part))
  return counter.leftOut()
}

const countOf = (text: string): number => countOfBytes(encoder.encode(text))

/** A small, repeatable source of numbers in [0, 1). */
const seeded = (seed: number) => {
  const state = { value: seed }
  return (): number => {
    state.value = (state.value * 1_103_515_245 + 12_345) % 2_147_483_648
    return state.value / 2_147_483_648
  }
}

type Tree =
  | { readonly kind: 'object'; readonly entries: readonly (readonly [string, Tree])[] }
  | { readonly kind: 'list'; readonly items: readonly Tree[] }
  | { readonly kind: 'text'; readonly text: string }

/** What a tree leaves out, worked out object by object with sets and recursion. */
const slowCountOf = (tree: Tree): number => {
  if (tree.kind === 'text') return 0
  if (tree.kind === 'list') return tree.items.reduce((sum, item) => sum + slowCountOf(item), 0)
  const keys = new Set(
    tree.entries.map(([key]) => key).filter((key) => /^(0|[1-9]\d{0,2})$/.test(key))
  )
  const highest = Math.max(-1, ...[...keys].map(Number))
  const inside = tree.entries.reduce((sum, [, value]) => sum + slowCountOf(value), 0)
  return highest + 1 - keys.size + inside
}

const KEYS = [
  ...['0', '1', '2', '3', '7', '19', '99', '100', '500', '998', '999', '1000', '40017'],
  ...['0999', '-0', '-5', '1e2', '4294967295', 'qty', '', ' 9', '9 ', '９', 'a"b', '\\', '{', '9}'],
]

const treeFrom = (next: () => number, depth: number): Tree => {
  const pick = next()
  const size = Math.floor(next() * 6)
  if (depth === 0 || pick < 0.2) {
    const text = KEYS[Math.floor(next() * KEYS.length)] ?? ''
    return { kind: 'text', text: `${text}{"999":0}\\"` }
  }
  if (pick < 0.45) {
    return { kind: 'list', items: Array.from({ length: size }, () => treeFrom(next, depth - 1)) }
  }
  return {
    kind: 'object',
    entries: Array.from({ length: size }, () => {
      const key =
        next() < 0.5
          ? String(Math.floor(next() * 1100))
          : (KEYS[Math.floor(next() * KEYS.length)] ?? '')
      return [key, treeFrom(next, depth - 1)] as const
    }),
  }
}

/** A JSON string, some of its characters written with `\u` escapes. */
const written = (text: string, next: () => number): string =>
  `"${[...text]
    .map((character) =>
      next() < 0.3
        ? [...Array(character.length).keys()]
            .map((at) => `\\u${character.charCodeAt(at).toString(16).padStart(4, '0')}`)
            .join('')
        : JSON.stringify(character).slice(1, -1)
    )
    .join('')}"`

const textOf = (tree: Tree, next: () => number): string => {
  const gap = (): string => (next() < 0.2 ? ' \n\t' : '')
  if (tree.kind === 'text') return written(tree.text, next)
  if (tree.kind === 'list') {
    return `[${tree.items.map((item) => `${gap()}${textOf(item, next)}${gap()}`).join(',')}]`
  }
  return `{${tree.entries
    .map(([key, value]) => `${gap()}${written(key, next)}${gap()}:${gap()}${textOf(value, next)}`)
    .join(',')}}`
}

describe('the numbers the objects of a JSON text leave out', () => {
  test.each([
    ['{"999":0}', 999],
    ['{"0":1,"1":1,"2":1}', 0],
    ['{"2":1,"1":1,"0":1}', 0],
    [`{${Array.from({ length: 20 }, (_, i) => `"${i}":0`).join(',')}}`, 0],
    ['{"200":1,"404":1,"503":1}', 501],
    ['{"998":0,"999":0}', 998],
    ['{"999":0,"999":0}', 999],
    ['{"qty":0,"999":0}', 999],
    ['{"999":[]}', 999],
    ['{"999":{"999":{"999":0}}}', 2997],
    ['[{"99":0},{"99":0}]', 198],
    ['{"5":{"5":0},"4":0,"5":0}', 4 + 5],
    ['{"40017":0,"1000":0}', 0],
    ['{}', 0],
    ['', 0],
  ])('%s leaves out %d', (text, expected) => {
    expect(countOf(text)).toBe(expected)
  })

  test.each(['0999', '-0', '-5', '1e2', '4294967295', '1000', '00', '01', '9.0', '+9', ' 9', ''])(
    'a key spelt %p is no whole number under a thousand',
    (key) => {
      expect(countOf(`{${JSON.stringify(key)}:0}`)).toBe(0)
    }
  )

  test('a key counts as it reads once its escapes are undone', () => {
    expect(countOf('{"\\u0039\\u0039\\u0039":0}')).toBe(999)
    expect(countOf('{"9\\u00399":0}')).toBe(999)
    expect(countOf('{"\\u0039\\n":0}')).toBe(0)
    expect(countOf('{"\\u0660":0}')).toBe(0)
    expect(countOf('{"\\\\u0039":0}')).toBe(0)
    expect(countOf('{"99\\u000A":0}')).toBe(0)
  })

  test('a string is only a string: braces, quotes, escapes and digits in it count nothing', () => {
    expect(countOf('{"note":"{\\"999\\":0}","b":"\\\\","c":"999"}')).toBe(0)
    expect(countOf('["999","\\\\",{"9":"}"}]')).toBe(9)
    expect(countOf('{"a":"\\\\\\"{","9":1}')).toBe(9)
  })

  test('a text cut short, or broken further on, counts what stands before', () => {
    expect(countOf('[{"999":0},{"999":0')).toBe(1998)
    expect(countOf('[{"999":')).toBe(999)
    expect(countOf('{"999":0}}}}{"9":0}')).toBe(1008)
    expect(countOf(':::"999":')).toBe(0)
  })

  test('bytes that are no UTF-8, and a byte order mark, change no count', () => {
    const text = encoder.encode('{"999":"x"}')
    expect(countOfBytes(new Uint8Array([0xef, 0xbb, 0xbf]), text)).toBe(999)
    expect(countOfBytes(encoder.encode('{"a":"'), new Uint8Array([0xff, 0xc3, 0xe2, 0x28]))).toBe(0)
    // An overlong nine reads as no digit.
    expect(
      countOfBytes(encoder.encode('{"'), new Uint8Array([0xc0, 0xb9]), encoder.encode('9":0}'))
    ).toBe(0)
    expect(
      countOfBytes(encoder.encode('{"a'), new Uint8Array([0xff]), encoder.encode('":0,"9":0}'))
    ).toBe(9)
  })

  test('a UTF-16 text, which nothing here parses, counts nothing', () => {
    const utf16 = new Uint8Array(Buffer.from('\uFEFF[{"999":0},{"999":0}]', 'utf16le'))
    expect(countOfBytes(utf16)).toBe(0)
  })

  test('every split of a text into two parts gives the same answer', () => {
    const text = '[{"\\u0039\\u00399":{"5":0,"é":"\\"{"},"3":[{"99":0}],"qty":0},{"7":"\\\\"}]'
    const bytes = encoder.encode(text)
    const whole = countOfBytes(bytes)
    expect(whole).toBeGreaterThan(0)
    Array.from({ length: bytes.length + 1 }, (_, at) =>
      expect(countOfBytes(bytes.subarray(0, at), bytes.subarray(at)), `split at ${at}`).toBe(whole)
    )
    expect(countOfBytes(...Array.from(bytes, (byte) => new Uint8Array([byte])))).toBe(whole)
  })

  test('objects nested by the hundred thousand are counted without recursion', () => {
    const depth = 200_000
    expect(countOf(`${'{"0":'.repeat(depth)}0${'}'.repeat(depth)}`)).toBe(0)
    expect(countOf(`${'{"2":'.repeat(depth)}0`)).toBe(2 * depth)
    expect(countOf('['.repeat(1_000_000))).toBe(0)
  })

  test('generated texts count as a slow reading of them does', () => {
    const next = seeded(20_261_224)
    Array.from({ length: 1500 }, () => {
      const tree = treeFrom(next, 5)
      const text = textOf(tree, next)
      expect(() => JSON.parse(text)).not.toThrow()
      expect(countOf(text), text).toBe(slowCountOf(tree))
      return undefined
    })
  })
})

/** Objects leaving out exactly `total` numbers. */
const leavingOut = (total: number): string => {
  const whole = Math.floor(total / 999)
  const rest = total % 999
  return `[${[...Array.from({ length: whole }, () => '{"999":0}'), `{"${rest}":0}`].join(',')}]`
}

describe('the limit', () => {
  test('a text at the limit passes, and one number more is over', () => {
    expect(countOf(leavingOut(LEFT_OUT_NUMBERS_LIMIT))).toBe(LEFT_OUT_NUMBERS_LIMIT)
    expect(leavesOutTooManyNumbers(leavingOut(LEFT_OUT_NUMBERS_LIMIT))).toBe(false)
    expect(leavesOutTooManyNumbers(leavingOut(LEFT_OUT_NUMBERS_LIMIT + 1))).toBe(true)
    expect(leavesOutTooManyNumbers(encoder.encode(leavingOut(LEFT_OUT_NUMBERS_LIMIT)))).toBe(false)
    expect(leavesOutTooManyNumbers(encoder.encode(leavingOut(LEFT_OUT_NUMBERS_LIMIT + 1)))).toBe(
      true
    )
  })

  test('the shortest texts over the limit are read, objects left open included', () => {
    expect(leavesOutTooManyNumbers('{"999":'.repeat(2100))).toBe(true)
    expect(leavesOutTooManyNumbers('{"999":'.repeat(2099))).toBe(false)
  })

  test('the reading stops at the part that passes the limit', () => {
    const counter = createLeftOutNumbersCounter(2000)
    const part = encoder.encode('{"999":0},')
    expect([part, part, part].map((bytes) => counter.take(bytes))).toEqual([false, false, true])
  })

  test('a number supplied later is not left out: an open object is judged when it closes', () => {
    const counter = createLeftOutNumbersCounter(8)
    expect(counter.take(encoder.encode('{"9":0'))).toBe(false)
    expect(counter.isOver()).toBe(true)
    expect(counter.take(encoder.encode(',"8":0}'))).toBe(false)
    expect(counter.isOver()).toBe(false)
  })

  test('two texts add up, and neither reads as part of the other', () => {
    const counter = createLeftOutNumbersCounter()
    counter.take(encoder.encode('{"9":"'))
    counter.nextText()
    counter.take(encoder.encode('{"5":0,"4":0}'))
    expect(counter.leftOut()).toBe(9 + 4)
    expect(counter.takeText(encoder.encode('{"9":0}'))).toBe(false)
    expect(counter.leftOut()).toBe(9 + 4 + 9)
  })
})
