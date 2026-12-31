/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { countPhysicalLines } from '../lib/drift/code-lines'
import {
  ceilingOf,
  compareToBaseline,
  measure,
  runFileSizeCeilings,
} from './check-file-size-ceilings'

const lines = (n: number): string => 'x\n'.repeat(n)

const SRC = 'src/infrastructure/server/thing.ts'
const ISLAND = 'src/presentation/islands/probe/probe-island.tsx'

describe('countPhysicalLines', () => {
  test('counts like wc -l, with or without a trailing newline', () => {
    expect(countPhysicalLines('')).toBe(0)
    expect(countPhysicalLines('a')).toBe(1)
    expect(countPhysicalLines('a\n')).toBe(1)
    expect(countPhysicalLines('a\nb')).toBe(2)
    expect(countPhysicalLines('a\nb\n')).toBe(2)
    expect(countPhysicalLines('\n\n\n')).toBe(3)
  })

  test('comments and blank lines count', () => {
    expect(countPhysicalLines('// a\n\n/* b */\nconst c = 1\n')).toBe(4)
  })
})

describe('ceilingOf', () => {
  test('reads the one ceiling table', () => {
    expect(ceilingOf(SRC)).toBe(400)
    expect(ceilingOf(ISLAND)).toBe(250)
    expect(ceilingOf('src/domain/models/app/tables/thing.ts')).toBe(800)
    expect(ceilingOf('scripts/drift/thing.ts')).toBe(820)
  })

  test('barrels are left to barrel-over-60', () => {
    expect(ceilingOf('src/domain/models/api/index.ts')).toBeUndefined()
  })

  test('tests and generated files have none', () => {
    expect(ceilingOf('src/infrastructure/server/thing.test.ts')).toBeUndefined()
    expect(ceilingOf('src/infrastructure/assets/x.generated.ts')).toBeUndefined()
  })
})

describe('compareToBaseline', () => {
  test('a new file over its ceiling fails', () => {
    const result = compareToBaseline(measure([{ path: SRC, text: lines(401) }]), {})
    expect(result.added).toEqual([{ path: SRC, now: 401, ceiling: 400 }])
    expect(result.overage).toBe(1)
  })

  test('a file at its ceiling is not over', () => {
    const result = compareToBaseline(measure([{ path: SRC, text: lines(400) }]), {})
    expect(result.added).toEqual([])
    expect(result.over).toEqual({})
  })

  test('a baselined file that grows fails, one that holds or shrinks does not', () => {
    const grow = compareToBaseline(measure([{ path: SRC, text: lines(501) }]), { [SRC]: 500 })
    expect(grow.rises).toEqual([{ path: SRC, frozen: 500, now: 501, ceiling: 400 }])

    const hold = compareToBaseline(measure([{ path: SRC, text: lines(500) }]), { [SRC]: 500 })
    expect(hold.rises).toEqual([])

    const shrink = compareToBaseline(measure([{ path: SRC, text: lines(450) }]), { [SRC]: 500 })
    expect(shrink.rises).toEqual([])
    expect(shrink.slack).toBe(50)
    expect(shrink.over).toEqual({ [SRC]: 450 })
  })

  test('a baselined file under its ceiling, or deleted, is drained', () => {
    const result = compareToBaseline(measure([{ path: SRC, text: lines(300) }]), {
      [SRC]: 500,
      'src/gone.ts': 900,
    })
    expect(result.drained).toEqual(['src/gone.ts', SRC])
    expect(result.over).toEqual({})
  })
})

describe('runFileSizeCeilings', () => {
  let dir: string
  let baselinePath: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sovrium-ceilings-'))
    baselinePath = join(dir, 'baseline.json')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const readJson = (): unknown => JSON.parse(readFileSync(baselinePath, 'utf8'))

  test('fails on a rise and passes on the frozen length', () => {
    writeFileSync(baselinePath, JSON.stringify({ [SRC]: 500 }))
    const rise = runFileSizeCeilings({ baselinePath, entries: [{ path: SRC, text: lines(510) }] })
    expect(rise.ok).toBe(false)
    expect(rise.report).toContain('500 -> 510')
    expect(rise.overage).toBe(110)

    const held = runFileSizeCeilings({ baselinePath, entries: [{ path: SRC, text: lines(500) }] })
    expect(held.ok).toBe(true)
    expect(held.overFiles).toBe(1)
  })

  test('--update-baseline lowers and drops, never raises', () => {
    writeFileSync(baselinePath, JSON.stringify({ [SRC]: 500, [ISLAND]: 300 }))
    const lowered = runFileSizeCeilings({
      baselinePath,
      rewriteBaseline: true,
      entries: [
        { path: SRC, text: lines(450) },
        { path: ISLAND, text: lines(200) },
      ],
    })
    expect(lowered.ok).toBe(true)
    expect(readJson()).toEqual({ [SRC]: 450 })

    const raised = runFileSizeCeilings({
      baselinePath,
      rewriteBaseline: true,
      entries: [{ path: SRC, text: lines(460) }],
    })
    expect(raised.ok).toBe(false)
    expect(raised.report).toContain('Refusing to write the baseline')
    expect(readJson()).toEqual({ [SRC]: 450 })
  })

  test('--update-baseline refuses to admit a new file', () => {
    writeFileSync(baselinePath, JSON.stringify({}))
    const result = runFileSizeCeilings({
      baselinePath,
      rewriteBaseline: true,
      entries: [{ path: ISLAND, text: lines(251) }],
    })
    expect(result.ok).toBe(false)
    expect(readJson()).toEqual({})
  })

  test('a missing baseline is a hard failure, not an empty one', () => {
    expect(() =>
      runFileSizeCeilings({ baselinePath, entries: [{ path: SRC, text: lines(10) }] })
    ).toThrow(/missing/)
  })
})
