/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, describe, afterAll } from 'bun:test'
import * as Schema from 'effect/Schema'
import {
  BASELINE_UPDATE_FLAG,
  BASELINE_UPDATE_FLAGS,
  BaselineError,
  baselineUpdateRequested,
  diffAgainstBaseline,
  oneLineObjectPaths,
  readBaseline,
  writeBaseline,
} from './baseline'

const WORKDIR = mkdtempSync(join(tmpdir(), 'sovrium-baseline-'))

afterAll(() => {
  rmSync(WORKDIR, { recursive: true, force: true })
})

/** `{ "specs/x.spec.ts": ["src/gone.ts"] }` — the shape most baselines use. */
const BaselineShape = Schema.Record(Schema.String, Schema.Array(Schema.String))

const CONTEXT = {
  check: 'check-probe',
  updateCommand: 'bun run scripts/check-probe.ts --write-baseline',
} as const

const at = (name: string, body: string): string => {
  const path = join(WORKDIR, name)
  writeFileSync(path, body, 'utf8')
  return path
}

describe('readBaseline', () => {
  test('decodes a well-formed baseline', () => {
    const path = at('good.json', JSON.stringify({ 'a.spec.ts': ['src/x.ts'] }))

    expect(readBaseline(path, BaselineShape, CONTEXT)).toEqual({ 'a.spec.ts': ['src/x.ts'] })
  })

  test('a MISSING baseline is a hard failure naming the regenerate command', () => {
    // Never "assume empty": an empty baseline and an absent one differ by every
    // finding in the tree, and a gate that cannot tell them apart is unusable.
    try {
      readBaseline(join(WORKDIR, 'absent.json'), BaselineShape, CONTEXT)
      throw new Error('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(BaselineError)
      expect((error as Error).message).toContain('is missing')
      expect((error as Error).message).toContain(CONTEXT.updateCommand)
    }
  })

  test('unparseable JSON fails at the boundary', () => {
    const path = at('broken.json', '{ not json')

    expect(() => readBaseline(path, BaselineShape, CONTEXT)).toThrow(/not valid JSON/)
  })

  test('a WRONG SHAPE fails at the boundary, not as undefined deep in a comparison', () => {
    // The seven hand-written readers all did `JSON.parse(...) as Baseline`, so a
    // hand-edit that changed the shape surfaced as `undefined`s inside the diff.
    const path = at('wrong.json', JSON.stringify({ 'a.spec.ts': 'not-an-array' }))

    expect(() => readBaseline(path, BaselineShape, CONTEXT)).toThrow(BaselineError)
    expect(() => readBaseline(path, BaselineShape, CONTEXT)).toThrow(/does not match the shape/)
  })
})

describe('writeBaseline', () => {
  test('sorts keys and array members, and ends with a newline', () => {
    // Not cosmetic: these files are regenerated from a walk whose order is
    // filesystem-dependent, so an unsorted rewrite diffs as a reshuffle and
    // hides the one entry that actually changed.
    const path = join(WORKDIR, 'sorted.json')
    writeBaseline(path, { z: ['b', 'a'], a: ['c'] })

    const written = readFileSync(path, 'utf8')
    expect(written.endsWith('\n')).toBe(true)
    expect(written.indexOf('"a"')).toBeLessThan(written.indexOf('"z"'))
    expect(JSON.parse(written)).toEqual({ a: ['c'], z: ['a', 'b'] })
  })

  test('round-trips through readBaseline', () => {
    const path = join(WORKDIR, 'roundtrip.json')
    writeBaseline(path, { 'b.spec.ts': ['src/y.ts'], 'a.spec.ts': ['src/x.ts'] })

    expect(readBaseline(path, BaselineShape, CONTEXT)).toEqual({
      'a.spec.ts': ['src/x.ts'],
      'b.spec.ts': ['src/y.ts'],
    })
  })

  test('a rewrite of unchanged content is byte-identical', () => {
    const first = join(WORKDIR, 'stable-1.json')
    const second = join(WORKDIR, 'stable-2.json')
    const value = { b: ['2', '1'], a: ['1'] }

    writeBaseline(first, value)
    writeBaseline(second, JSON.parse(readFileSync(first, 'utf8')))

    expect(readFileSync(second, 'utf8')).toBe(readFileSync(first, 'utf8'))
  })
})

describe('diffAgainstBaseline', () => {
  test('added entries are the findings that FAIL the gate', () => {
    const diff = diffAgainstBaseline(['a', 'b', 'c'], ['a'])

    expect(diff.added).toEqual(['b', 'c'])
  })

  test('removed entries are DRAINED work, reported separately and never a failure', () => {
    // A baseline is a drain. A check that failed on a shrinking baseline would
    // go red for the exact work it exists to encourage.
    const diff = diffAgainstBaseline(['a'], ['a', 'b'])

    expect(diff.added).toEqual([])
    expect(diff.removed).toEqual(['b'])
  })

  test('an unchanged corpus produces neither', () => {
    expect(diffAgainstBaseline(['a', 'b'], ['b', 'a'])).toEqual({ added: [], removed: [] })
  })
})

describe('baselineUpdateRequested', () => {
  test('accepts all THREE spellings the tree actually uses', () => {
    // `--update-baseline`, `--update-manifest` and `--write-baseline`. A helper
    // that covered only two of them would silently ignore the third, which looks
    // exactly like a check that ignores its own flag.
    for (const flag of BASELINE_UPDATE_FLAGS) {
      expect(baselineUpdateRequested([flag])).toBe(true)
      expect(baselineUpdateRequested(['--other', flag])).toBe(true)
    }
    expect(BASELINE_UPDATE_FLAGS).toHaveLength(3)
  })

  test('an unrelated argv does not request an update', () => {
    expect(baselineUpdateRequested(['--baseline', '--update'])).toBe(false)
    expect(baselineUpdateRequested([])).toBe(false)
  })

  test('the flag new checks should print is one of the accepted ones', () => {
    expect(BASELINE_UPDATE_FLAGS).toContain(BASELINE_UPDATE_FLAG)
  })
})

describe('writeBaseline emits what Prettier would', () => {
  test('collapses a short array and leaves a long one expanded', () => {
    // `JSON.stringify` puts every element on its own line, Prettier collapses an
    // array that fits in 100 columns. Written the first way, every
    // `--update-baseline` would need a follow-up `bun run format`.
    const path = join(WORKDIR, 'wrap.json')
    writeBaseline(path, {
      short: ['src/a.ts'],
      long: [`src/${'x'.repeat(120)}.ts`],
    })
    const written = readFileSync(path, 'utf8')
    // Keys are sorted, so `short` lands last and carries no trailing comma.
    expect(written).toContain('"short": ["src/a.ts"]')
    expect(written).toContain('"long": [\n')
  })

  test('measures each entry against its OWN key, not the first identical one', () => {
    // Two entries can render an identical array block. Measuring the second
    // against the first one's key is how exactly one entry of 104 collapsed
    // into a 105-column line — a near-miss a spot check does not find.
    const path = join(WORKDIR, 'twin.json')
    const value = ['src/domain/models/app/page/meta.ts']
    writeBaseline(path, { a: value, [`b${'y'.repeat(70)}`]: value })
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      expect(line.length).toBeLessThanOrEqual(100)
    }
  })

  test('keeps an object the EXISTING file writes on one line on one line', () => {
    // Lowering three numbers in `instruction-budget.json` must not diff as fifty
    // lines: `JSON.stringify` expands every hand-formatted
    // `{ "ceiling": n, "target": m }`. Both layouts pass the Format gate, so the
    // writer keeps the one the file already had, path by path.
    const path = at(
      'layout.json',
      [
        '{',
        '  "a": {',
        '    "total": { "ceiling": 9, "target": 1 }',
        '  },',
        '  "b": {',
        '    "total": {',
        '      "ceiling": 9,',
        '      "target": 1',
        '    }',
        '  }',
        '}',
        '',
      ].join('\n')
    )
    writeBaseline(path, {
      a: { total: { ceiling: 5, target: 1 } },
      b: { total: { ceiling: 5, target: 1 } },
    })
    const written = readFileSync(path, 'utf8')
    // `a.total` was one line and stays one; `b.total` (same key, other parent) stays expanded.
    expect(written).toContain('  "a": {\n    "total": { "ceiling": 5, "target": 1 }\n  },')
    expect(written).toContain('  "b": {\n    "total": {\n      "ceiling": 5,')
  })

  test('a one-line object that outgrew printWidth is expanded, as Prettier would', () => {
    const path = at('grown.json', '{\n  "row": { "note": "short" }\n}\n')
    writeBaseline(path, { row: { note: 'z'.repeat(120) } })
    expect(readFileSync(path, 'utf8')).toContain('"row": {\n')
  })

  test('a file with no one-line object is written exactly as before', () => {
    expect(oneLineObjectPaths('{\n  "a": {\n    "b": 1\n  }\n}\n').size).toBe(0)
    const path = join(WORKDIR, 'fresh.json')
    writeBaseline(path, { a: { b: 1 } })
    expect(readFileSync(path, 'utf8')).toBe('{\n  "a": {\n    "b": 1\n  }\n}\n')
  })
})
