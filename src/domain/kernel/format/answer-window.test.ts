/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ANSWER_CEILING_BYTES,
  compactJson,
  filePartEnd,
  filePartRanges,
  fitsWithin,
  partsNotServed,
  shrinkToFit,
  utf8Bytes,
  windowFile,
  windowList,
  type PartialNote,
} from './answer-window'

const findings = Array.from({ length: 30 }, (_, index) => ({
  path: `tables[${String(index)}].fields[1]`,
  message: `Unknown property 'defalt' on field type 'date' in table 'crew_${String(index)}'. ${'x'.repeat(300)}`,
}))

type Part = {
  readonly findings: ReadonlyArray<{ readonly path: string }>
  readonly partial?: PartialNote
}

const part = (offset: number): Part =>
  windowList({
    items: findings,
    offset,
    build: (items, partial) => ({ valid: false, findings: items, ...(partial ? { partial } : {}) }),
    nextArgs: (next) => ({ offset: next }),
    how: 'Call again with partial.next.',
  }) as Part

describe('windowList', () => {
  test('a list that fits is answered whole, with no partial', () => {
    const whole = windowList({
      items: [1, 2, 3],
      offset: 0,
      build: (items, partial) => ({ items, ...(partial ? { partial } : {}) }),
      nextArgs: (offset) => ({ offset }),
      how: 'h',
    })
    expect(whole).toEqual({ items: [1, 2, 3] })
  })

  test('following next gives every item once, in order, each part within the ceiling', () => {
    const walk = (offset: number | undefined, seen: ReadonlyArray<Part>): ReadonlyArray<Part> => {
      if (offset === undefined) return seen
      const next = part(offset)
      return walk(next.partial?.next?.['offset'] as number | undefined, [...seen, next])
    }
    const parts = walk(0, [])
    expect(parts.length).toBeGreaterThan(1)
    parts.forEach((each) => {
      expect(utf8Bytes(compactJson(each))).toBeLessThanOrEqual(ANSWER_CEILING_BYTES)
      expect(each.partial?.total).toBe(30)
    })
    expect(parts.at(-1)?.partial?.next).toBeUndefined()
    expect(parts.flatMap((each) => each.findings.map((f) => f.path))).toEqual(
      findings.map((f) => f.path)
    )
  })

  test('an item too large for a part alone is shortened, so the window still moves on', () => {
    const answer = windowList({
      items: ['a'.repeat(10_000), 'b'],
      offset: 0,
      build: (items, partial) => ({ items, ...(partial ? { partial } : {}) }),
      nextArgs: (offset) => ({ offset }),
      how: 'h',
    }) as { readonly items: ReadonlyArray<string>; readonly partial: PartialNote }
    expect(fitsWithin(answer)).toBe(true)
    expect(answer.items).toHaveLength(1)
    expect(answer.partial.next).toEqual({ offset: 1 })
  })

  test('without nextArgs, the first items that fit and the total, with no next', () => {
    const answer = windowList({
      items: findings,
      offset: 0,
      build: (items, partial) => ({ items, ...(partial ? { partial } : {}) }),
      how: 'Fix these and send again.',
    }) as { readonly partial: PartialNote }
    expect(answer.partial).toMatchObject({ total: 30, how: 'Fix these and send again.' })
    expect(answer.partial.next).toBeUndefined()
  })
})

describe('shrinkToFit', () => {
  test('halves the longest text or list until the value fits', () => {
    const shrunk = shrinkToFit({ note: 'é'.repeat(5000), keep: 1 }, 200)
    expect(fitsWithin(shrunk, 200)).toBe(true)
    expect(shrunk).toMatchObject({ keep: 1 })
  })

  test('returns a value that fits as it is', () => {
    expect(shrinkToFit({ a: 1 }, 100)).toEqual({ a: 1 })
  })
})

describe('windowFile', () => {
  const content = Array.from(
    { length: 120 },
    (_, index) => `  - réservation n°${String(index)} — l’équipe d’enregistrement\n`
  ).join('')

  test('a small file is answered whole', () => {
    expect(
      windowFile({ path: 'a.yaml', content: 'name: a\n', sha256: 'f', offset: 0, how: 'h' })
    ).toEqual({
      path: 'a.yaml',
      content: 'name: a\n',
      sha256: 'f',
    })
  })

  test('the parts end at line ends, fit the ceiling, and put together are the exact text', () => {
    type FilePart = { readonly content: string; readonly partial: PartialNote }
    const walk = (
      offset: number | undefined,
      seen: ReadonlyArray<FilePart>
    ): ReadonlyArray<FilePart> => {
      if (offset === undefined) return seen
      const next = windowFile({
        path: 'b.yaml',
        content,
        sha256: 'whole',
        offset,
        how: 'h',
      }) as FilePart
      return walk(next.partial.next?.['offset'] as number | undefined, [...seen, next])
    }
    const parts = walk(0, [])
    expect(parts.length).toBeGreaterThan(1)
    parts.forEach((each) => {
      expect(fitsWithin(each)).toBe(true)
      expect(each.partial.total).toBe(utf8Bytes(content))
    })
    parts.slice(0, -1).forEach((each) => expect(each.content.endsWith('\n')).toBe(true))
    expect(parts.map((each) => each.content).join('')).toBe(content)
  })

  test('a line longer than a part is cut on a character, never inside one', () => {
    const line = 'é'.repeat(6000)
    const first = windowFile({ path: 'c', content: line, sha256: 's', offset: 0, how: 'h' }) as {
      readonly content: string
      readonly partial: PartialNote
    }
    expect(first.content.length).toBeGreaterThan(0)
    expect(first.content).not.toContain('\uFFFD')
    expect((first.partial.next?.['offset'] as number) % 2).toBe(0)
  })
})

describe('filePartRanges', () => {
  const content = Array.from(
    { length: 200 },
    (_, index) => `  - name: field_${String(index)}\n`
  ).join('')

  test('follows next from the start: contiguous parts that end at the file end', () => {
    const parts = filePartRanges({ path: 'b.yaml', content, sha256: 's', how: 'h' })
    expect(parts.length).toBeGreaterThan(1)
    expect(parts[0]?.start).toBe(0)
    expect(parts.at(-1)?.end).toBe(utf8Bytes(content))
    parts.slice(1).forEach((range, index) => expect(range.start).toBe(parts[index]?.end ?? -1))
  })

  test('a file answered whole has no parts', () => {
    expect(filePartRanges({ path: 'a.yaml', content: 'name: a\n', sha256: 's', how: 'h' })).toEqual(
      []
    )
    expect(filePartEnd({ path: 'a.yaml', content: 'name: a\n', sha256: 's' })).toBeUndefined()
  })
})

describe('partsNotServed', () => {
  const parts = [
    { start: 0, end: 10 },
    { start: 10, end: 20 },
    { start: 20, end: 30 },
  ]

  test('names every part no served range covers, in order', () => {
    expect(partsNotServed(parts, [{ start: 0, end: 10 }])).toEqual([
      { start: 10, end: 20 },
      { start: 20, end: 30 },
    ])
    expect(partsNotServed(parts, [])).toEqual(parts)
  })

  test('touching or overlapping served ranges cover the parts they span', () => {
    expect(
      partsNotServed(parts, [
        { start: 20, end: 30 },
        { start: 0, end: 10 },
        { start: 10, end: 20 },
      ])
    ).toEqual([])
    expect(
      partsNotServed(parts, [
        { start: 0, end: 15 },
        { start: 15, end: 25 },
      ])
    ).toEqual([{ start: 20, end: 30 }])
  })
})
