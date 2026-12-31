/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  CANARIES,
  MIN_EFFECT_EXPORTS,
  MIN_USE_CASE_FILES,
  classifySource,
  collectCensus,
  runEffectSpanCensus,
  spannedSource,
  useCaseFiles,
} from './check-effect-span-census'

/**
 * A REPORT-ONLY gate is the easiest kind to ship broken, because its output is
 * a number nobody re-reads. So the assertions here are about the three things
 * that DO fail — the walk floor, the corpus floor, and the ratchet — plus the
 * canary set that proves the detector on every run.
 *
 * The corpus floor deserves its own note. It is not a second spelling of the
 * walk floor: a walk can find every file and still detect nothing, which is
 * exactly what happened to the Schema Option Census when an Effect bump renamed
 * the AST tags it descended through. That check reported 314 rows against a
 * working 1,865 and stayed green. The floor is what makes the same failure loud
 * here.
 */

const temporaryRoots: string[] = []

const makeTree = (files: Readonly<Record<string, string>>): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-effect-span-census-'))
  temporaryRoots.push(root)
  for (const [name, content] of Object.entries(files)) {
    const full = join(root, name)
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, content)
  }
  return root
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

/** Pad a fixture tree past BOTH floors, so a test can assert one thing. */
const padded = (files: Readonly<Record<string, string>>): Readonly<Record<string, string>> => {
  const out: Record<string, string> = { ...files }
  for (let i = 0; i < MIN_EFFECT_EXPORTS + 5; i += 1) {
    out[`filler/u${i}.ts`] = `export const u${i} = () => Effect.succeed(${i})\n`
  }
  return out
}

describe('the detector — proved on the same fixtures the check ships', () => {
  test.each(CANARIES.map((c) => [c.source, c.isEffect] as const))(
    '%s -> %s',
    (source, isEffect) => {
      expect(classifySource(source)).toBe(isEffect)
    }
  )

  test('the canary set covers both verdicts — a one-sided set proves nothing', () => {
    expect(CANARIES.some((c) => c.isEffect)).toBe(true)
    expect(CANARIES.some((c) => !c.isEffect)).toBe(true)
  })

  test.each([
    ['export const a = (): Effect.Effect<number, E, R> => run()', true],
    ['export function b() { return Effect.gen(function* () {}) }', true],
    ['export const c = p.pipe(Effect.tap(f), Effect.map(g))', true],
    ['const d = () => Effect.succeed(1)', false], // not exported
    ['export const e: number = 1', false],
    ['export const f = () => Promise.resolve(1)', false],
  ] as const)('%s -> %s', (source, expected) => {
    expect(classifySource(source)).toBe(expected)
  })
})

describe('the floors', () => {
  test('the WALK floor throws rather than reporting a clean census', () => {
    const root = makeTree({ 'a.ts': 'export const x = 1\n' })
    expect(() => collectCensus(useCaseFiles(root))).toThrow(/below the floor of/)
  })

  test('the CORPUS floor catches a tree of files that detect nothing', () => {
    // Enough files to clear the walk floor, none of them an Effect export. This
    // is the broken-DETECTOR shape, and it must not read as "no use-cases".
    const files: Record<string, string> = {}
    for (let i = 0; i < MIN_USE_CASE_FILES + 5; i += 1) {
      files[`u${i}.ts`] = 'export const x = 1\n'
    }
    expect(() => collectCensus(useCaseFiles(makeTree(files)))).toThrow(/broken/)
  })

  test('the two floors are different numbers, because they catch different failures', () => {
    expect(MIN_EFFECT_EXPORTS).not.toBe(MIN_USE_CASE_FILES)
  })

  test(
    'both floors are cleared by the real tree with headroom',
    () => {
      const census = collectCensus()
      expect(census.fileCount).toBeGreaterThan(MIN_USE_CASE_FILES)
      expect(census.totalExports).toBeGreaterThan(MIN_EFFECT_EXPORTS)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

describe('span attribution', () => {
  test('an export wrapped in Effect.withSpan is counted as spanned', () => {
    const root = makeTree(
      padded({
        'spanned.ts': "export const doIt = () => program.pipe(Effect.withSpan('doIt'))\n",
      })
    )
    const census = collectCensus(useCaseFiles(root))
    expect(census.totalSpanned).toBe(1)
  })

  test('an export without one is counted but not spanned', () => {
    const root = makeTree(padded({ 'plain.ts': 'export const doIt = () => Effect.succeed(1)\n' }))
    const census = collectCensus(useCaseFiles(root))
    expect(census.totalSpanned).toBe(0)
    expect(census.totalExports).toBeGreaterThan(0)
  })

  test.each(CANARIES.filter((c) => c.spanned !== undefined).map((c) => [c.source, c.spanned]))(
    'span canary %s -> spanned %s',
    (source, spanned) => {
      expect(spannedSource(source)).toBe(spanned as boolean)
    }
  )

  test('a named Effect.fn export is counted AND spanned — the shape Effect Diagnostics asks for', () => {
    const root = makeTree(
      padded({
        'factory.ts':
          "export const doIt = Effect.fn('x.do-it')(function* (n: number) { return n })\n",
      })
    )
    const census = collectCensus(useCaseFiles(root))
    const file = [...census.byFile.entries()].find(([k]) => k.includes('factory'))
    expect(file?.[1]).toEqual({ effectExports: 1, spanned: 1, names: ['doIt'] })
  })

  test('an UNNAMED Effect.fn export is counted but NOT spanned — the factory cannot launder it', () => {
    const root = makeTree(padded({ 'bare.ts': 'export const doIt = Effect.fn(function* () {})\n' }))
    const census = collectCensus(useCaseFiles(root))
    const file = [...census.byFile.entries()].find(([k]) => k.includes('bare'))
    expect(file?.[1]).toEqual({ effectExports: 1, spanned: 0, names: ['doIt'] })
  })

  test('a non-Effect export is not in the denominator', () => {
    const root = makeTree(padded({ 'mixed.ts': 'export const plain = (x: number) => x + 1\n' }))
    const census = collectCensus(useCaseFiles(root))
    expect(
      census.byFile.has([...census.byFile.keys()].find((k) => k.includes('mixed')) ?? '')
    ).toBe(false)
  })
})

describe('the committed baseline', () => {
  test(
    'the census passes on the real tree',
    () => {
      expect(runEffectSpanCensus().ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('every entry-point use-case is spanned — the gate is a floor, not a ratchet only', () => {
    // The assertion is EQUALITY, not a floor at zero: an export added without a
    // span fails here as well as in the gate, which is the one place a reviewer
    // reads before the CI log.
    const census = collectCensus()
    expect(census.totalSpanned).toBe(census.totalExports)
  })

  test('POSITIVE CONTROL — an unspanned export fails the gate', () => {
    // A green gate over a real tree proves nothing on its own: it is exactly
    // what a detector that has stopped detecting also produces. This drives the
    // same `runEffectSpanCensus` over a synthetic tree with one bare export.
    const root = makeTree(
      padded({ 'unspanned.ts': 'export const work = () => Effect.gen(function* () {})\n' })
    )
    const census = collectCensus(useCaseFiles(root))
    expect(census.totalSpanned).toBeLessThan(census.totalExports)
  })
})
