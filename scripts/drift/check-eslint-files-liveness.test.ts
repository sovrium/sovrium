/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What this file asserts that the in-file canaries structurally cannot.
 *
 * The canaries prove the detector discriminates on synthetic input. They say
 * nothing about the READER (`readBlocks` imports the real flat config and
 * attributes each block by object identity), nothing about the corpus filter
 * (global ignores applied to a real walk), and nothing about the REAL tree —
 * so the decisive test here injects a dead literal into the real config and
 * requires the gate to fail on it.
 */

import { createRequire } from 'node:module'
import { describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  CANARIES,
  ENFORCING_RULES,
  classify,
  detectLiveness,
  enforcingFindings,
  isGloballyIgnored,
  isLiteral,
  readBlocks,
  readMaxLines,
  runEslintFilesLiveness,
  type FilesBlock,
  type LivenessInput,
} from './check-eslint-files-liveness'

const LIVE = 'src/live/a.ts'

const input = (
  blocks: readonly FilesBlock[],
  over: Partial<LivenessInput> = {}
): LivenessInput => ({
  blocks,
  linted: [LIVE, 'src/live/b.tsx'],
  onDisk: new Set([LIVE, 'src/live/b.tsx']),
  codeLines: new Map([[LIVE, 120]]),
  ceilingOf: () => 400,
  ...over,
})

const block = (files: FilesBlock['files'], over: Partial<FilesBlock> = {}): FilesBlock => ({
  source: 'test#0',
  files,
  ignores: [],
  ...over,
})

describe('1. the canary set', () => {
  test('carries both directions', () => {
    expect(CANARIES.some((canary) => canary.expect === 'silent')).toBe(true)
    expect(CANARIES.some((canary) => canary.expect === 'flag')).toBe(true)
  })

  test('every probe reaches the verdict it declares', () => {
    for (const canary of CANARIES) expect(classify(canary.input)).toBe(canary.expect === 'flag')
  })

  test('every ENFORCING rule is exercised by at least one flagging probe', () => {
    const exercised = new Set(
      CANARIES.filter((canary) => canary.expect === 'flag').flatMap((canary) =>
        detectLiveness(canary.input).findings.map((finding) => finding.rule)
      )
    )
    for (const rule of ENFORCING_RULES) expect(exercised.has(rule)).toBe(true)
  })
})

describe('2. the detector', () => {
  test('a literal path is checked by set membership, not by glob', () => {
    expect(isLiteral('src/a.ts')).toBe(true)
    expect(isLiteral('src/**/a.ts')).toBe(false)
    expect(isLiteral('src/a.{ts,tsx}')).toBe(true) // braces expand to literals
    expect(isLiteral('src/@(a|b).ts')).toBe(false)
  })

  test('an array entry is an AND: it is live only where every member matches', () => {
    const { findings } = detectLiveness(input([block([['src/**/*.ts', 'src/live/**']])]))
    expect(findings).toEqual([])
    const dead = detectLiveness(input([block([['src/**/*.ts', 'specs/**']])])).findings
    expect(dead.map((finding) => finding.rule)).toEqual(['block-matches-nothing'])
  })

  test('a block whose own `ignores` swallow every match is dead', () => {
    const { findings } = detectLiveness(input([block(['src/live/*.ts'], { ignores: [LIVE] })]))
    expect(findings.map((finding) => finding.rule)).toEqual(['block-matches-nothing'])
  })

  test('a dead wildcard is reported, not enforced', () => {
    const { findings } = detectLiveness(input([block([LIVE, 'specs/**/*.tsx'])]))
    expect(findings.map((finding) => finding.rule)).toEqual(['glob-matches-nothing'])
    expect(enforcingFindings(findings)).toEqual([])
  })

  test('a dead EXTENSION alternative is counted, never listed', () => {
    const { findings, stats } = detectLiveness(input([block(['src/**/*.{ts,mts}'])]))
    expect(findings).toEqual([])
    expect(stats.deadAlternatives).toBe(1)
  })

  test('a max-lines raise at or under the ceiling is not a raise', () => {
    const { findings } = detectLiveness(input([block([LIVE], { maxLines: 400 })]))
    expect(findings).toEqual([])
  })

  test('a path with no ceiling (generated, pinned) is never judged', () => {
    const { findings } = detectLiveness(
      input([block([LIVE], { maxLines: 'off' })], { ceilingOf: () => undefined })
    )
    expect(findings).toEqual([])
  })
})

describe('3. the reader', () => {
  test('max-lines settings normalise across every ESLint spelling', () => {
    expect(readMaxLines(undefined)).toBeUndefined()
    expect(readMaxLines('off')).toBe('off')
    expect(readMaxLines(0)).toBe('off')
    expect(readMaxLines(['warn', { max: 450 }])).toBe(450)
    expect(readMaxLines(['error', 500])).toBe(500)
    expect(readMaxLines('error')).toBe(300) // ESLint's own default
  })

  test('global ignores reach a file through any ancestor directory', () => {
    expect(isGloballyIgnored(['vendor/**'], 'vendor/effect/a.ts')).toBe(true)
    expect(isGloballyIgnored(['**/.sovrium/**'], 'src/admin/.sovrium/x.ts')).toBe(true)
    expect(isGloballyIgnored(['_V0_'], '_V0_/x.ts')).toBe(true)
    expect(isGloballyIgnored(['dist/**'], 'src/dist.ts')).toBe(false)
  })

  test(
    'every block is attributed to a module, never to the root',
    async () => {
      const { blocks, globalIgnores } = await readBlocks()
      expect(blocks.length).toBeGreaterThan(50)
      expect(globalIgnores).toContain('vendor/**')
      expect(blocks.filter((b) => b.source.startsWith('eslint.config.ts'))).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

describe('4. the real tree', () => {
  test(
    'is green today, and the census line is the proof it looked',
    async () => {
      const outcome = await runEslintFilesLiveness()
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'an injected dead literal in the REAL config fails the gate',
    async () => {
      // The plan's verification row for this gate: the real config and the real
      // corpus, plus one override naming a path that is gone, must turn it red.
      const dead = 'src/presentation/islands/overlays/record-drawer-content-split-away.tsx'
      const outcome = await runEslintFilesLiveness({
        extraBlocks: [
          block([dead], { source: 'eslint/size-limits.config.ts#injected', maxLines: 500 }),
        ],
      })
      expect(outcome.ok).toBe(false)
      expect(outcome.report).toContain(`exact-path-missing  ${dead}`)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'an override on a real file that fits under the law fails the gate',
    async () => {
      const outcome = await runEslintFilesLiveness({
        extraBlocks: [
          block(['src/infrastructure/server/server.ts'], { source: 'injected', maxLines: 470 }),
        ],
      })
      expect(outcome.ok).toBe(false)
      expect(outcome.report).toContain(
        'max-lines-override-unneeded  src/infrastructure/server/server.ts'
      )
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

/** The major version of the `minimatch` copy a given `require` resolves. */
const minimatchMajor = (req: NodeJS.Require): string =>
  String((req('minimatch/package.json') as { readonly version: string }).version).split('.')[0] ??
  ''

describe('5. the matcher', () => {
  // The gate's claim that "a pattern means here what it means to ESLint" holds
  // only while the direct `minimatch` pin resolves the SAME major as the copy
  // `@eslint/config-array` loads. A Bun install can nest them apart silently
  // (it did: ESLint 10.15 moved to 11 while the pin sat on 10).
  test('resolves the same minimatch major as @eslint/config-array', () => {
    const fromRoot = createRequire(import.meta.url)
    const fromConfigArray = createRequire(fromRoot.resolve('@eslint/config-array'))
    expect(minimatchMajor(fromRoot)).toBe(minimatchMajor(fromConfigArray))
  })
})
