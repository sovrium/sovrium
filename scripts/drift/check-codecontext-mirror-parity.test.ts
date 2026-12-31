/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Failure-path coverage for CodeContext Mirror Parity.
 *
 * Two things are proven here, and the second matters more than the first:
 *
 *   1. A property present in one mirror and absent from another is REPORTED,
 *      in both directions.
 *   2. A BROKEN PARSER fails rather than passing. This is the real hazard for a
 *      text-parsing guard: if an extractor stops matching, every mirror
 *      collapses to the empty set, the symmetric difference is empty, and the
 *      check goes permanently, silently green — which is worse than not having
 *      it, because it also stops anyone from writing a real one.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  PRELUDE_ASSET,
  PRELUDE_ASSET_SPECIFIER,
  readPrelude,
  VALIDATOR_SOURCE,
} from '../lib/drift/code-context-prelude'
import {
  auditMirrorParity,
  runCodeContextMirrorParity,
  topLevelPropertyNames,
  type MirrorReading,
} from './check-codecontext-mirror-parity'

const reading = (label: string, names: readonly string[]): MirrorReading => ({
  label,
  names: new Set(names),
})

const REAL_SHAPE = ['inputData', 'actions', 'env', 'log', 'run'] as const

const violations = (readings: readonly MirrorReading[]): readonly string[] =>
  auditMirrorParity(readings).violations

describe('topLevelPropertyNames — depth-aware extraction', () => {
  // `actions`, `log` and `run` nest object types whose own members are also
  // spelled `readonly …`. Counting those would make the three mirrors disagree
  // for a reason that is not drift.
  test('returns only TOP-LEVEL members, never nested ones', () => {
    const body = `
      readonly inputData: Record<string, any>;
      readonly actions: {
        readonly ref: (name: string) => Promise<any>;
      } & Record<string, unknown>;
      readonly env: Record<string, string>;
      readonly log: {
        readonly info: (...args: ReadonlyArray<unknown>) => void;
        readonly warn: (...args: ReadonlyArray<unknown>) => void;
      };
      readonly run: {
        readonly attempt: number;
      };
    `
    expect([...topLevelPropertyNames(body)].toSorted()).toEqual([...REAL_SHAPE].toSorted())
  })

  test('ignores a `readonly x:` that only appears inside a comment', () => {
    const body = `
      /** Historically this was \`readonly trigger: unknown\` — removed. */
      readonly inputData: Record<string, any>;
      // readonly steps: unknown;
      readonly env: Record<string, string>;
    `
    expect([...topLevelPropertyNames(body)].toSorted()).toEqual(['env', 'inputData'])
  })
})

describe('auditMirrorParity — reports divergence in BOTH directions', () => {
  test('agreeing mirrors produce no violations', () => {
    expect(
      violations([
        reading('one', REAL_SHAPE),
        reading('two', REAL_SHAPE),
        reading('three', REAL_SHAPE),
      ])
    ).toEqual([])
  })

  // The dangerous direction: the BOOT GATE keeps a property the published
  // surface dropped. An operator body reading it passes startup validation and
  // throws TypeError at request time.
  test('flags a property the boot gate has but the others dropped', () => {
    const found = violations([
      reading('types-package', REAL_SHAPE),
      reading('BOOT GATE', [...REAL_SHAPE, 'trigger']),
      reading('emitter', REAL_SHAPE),
    ])
    expect(found.length).toBe(1)
    expect(found[0]).toContain("'trigger'")
    expect(found[0]).toContain('BOOT GATE')
    expect(found[0]).toContain('ABSENT')
  })

  // The milder direction: autocompleted in the editor, rejected at boot.
  test('flags a property the boot gate is missing', () => {
    const found = violations([
      reading('types-package', [...REAL_SHAPE, 'secrets']),
      reading('BOOT GATE', REAL_SHAPE),
      reading('emitter', [...REAL_SHAPE, 'secrets']),
    ])
    expect(found.length).toBe(1)
    expect(found[0]).toContain("'secrets'")
    expect(found[0]).toContain('BOOT GATE')
  })

  // The memory-documented trap: editing config-types/code-context.ts alone does
  // NOT change the published output, because the emitter is a separate copy.
  test('flags the emitter drifting from the types package', () => {
    const found = violations([
      reading('types-package', [...REAL_SHAPE, 'renamedThing']),
      reading('BOOT GATE', [...REAL_SHAPE, 'renamedThing']),
      reading('emitter', REAL_SHAPE),
    ])
    expect(found.length).toBe(1)
    expect(found[0]).toContain('emitter')
  })

  test('reports every diverging property, not just the first', () => {
    const found = violations([
      reading('one', [...REAL_SHAPE, 'alpha']),
      reading('two', [...REAL_SHAPE, 'beta']),
      reading('three', REAL_SHAPE),
    ])
    expect(found.length).toBe(2)
    expect(found.join('\n')).toContain("'alpha'")
    expect(found.join('\n')).toContain("'beta'")
  })
})

describe('auditMirrorParity — a broken parser must FAIL, not pass', () => {
  // Without this floor, an extractor that stops matching yields three empty
  // sets, whose symmetric difference is empty, and the check goes permanently
  // green while checking nothing.
  test('rejects an empty parse rather than comparing empty to empty', () => {
    const found = violations([reading('one', []), reading('two', []), reading('three', [])])
    expect(found.length).toBe(3)
    expect(found.join('\n')).toContain('The extractor broke')
  })

  test('rejects a partial parse even when all three agree', () => {
    const found = violations([
      reading('one', ['inputData']),
      reading('two', ['inputData']),
      reading('three', ['inputData']),
    ])
    expect(found.length).toBe(3)
    expect(found.join('\n')).toContain('below the floor of')
  })

  test('the floor pre-empts the parity report — a broken parse is not reported as drift', () => {
    const found = violations([
      reading('one', ['inputData']),
      reading('two', REAL_SHAPE),
      reading('three', REAL_SHAPE),
    ])
    expect(found.every((v) => v.includes('The extractor broke'))).toBe(true)
  })
})

describe('runCodeContextMirrorParity — the real three mirrors', () => {
  test('all three copies currently agree', () => {
    const outcome = runCodeContextMirrorParity()
    expect(outcome.report).toBe('')
    expect(outcome.ok).toBe(true)
  })
})

describe('runCodeContextMirrorParity — mirror 2 read from its text asset', () => {
  const REPO_ROOT = join(import.meta.dir, '..', '..')
  const WIRED_LAYER = `import CODE_CONTEXT_PRELUDE from '${PRELUDE_ASSET_SPECIFIER}' with { type: 'text' }\n`

  /** A root holding the real mirrors 1 and 3, and mirror 2 moved to the asset. */
  const withAssetRoot = (layerSource: string, run: () => void): void => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-codecontext-parity-'))
    const previous = process.env['CWD_OVERRIDE']
    try {
      const prelude = readPrelude(REPO_ROOT)
      if (!prelude.ok) throw new Error(prelude.reason)
      for (const path of [
        'src/domain/models/config-types/code-context.ts',
        'scripts/build/build-types.ts',
      ]) {
        mkdirSync(dirname(join(root, path)), { recursive: true })
        writeFileSync(join(root, path), readFileSync(join(REPO_ROOT, path), 'utf8'))
      }
      mkdirSync(dirname(join(root, VALIDATOR_SOURCE)), { recursive: true })
      writeFileSync(join(root, VALIDATOR_SOURCE), layerSource)
      writeFileSync(join(root, PRELUDE_ASSET), prelude.text)
      process.env['CWD_OVERRIDE'] = root
      run()
    } finally {
      if (previous === undefined) delete process.env['CWD_OVERRIDE']
      else process.env['CWD_OVERRIDE'] = previous
      rmSync(root, { recursive: true, force: true })
    }
  }

  test('a wired asset is read in place of the inline binding, and agrees', () => {
    withAssetRoot(WIRED_LAYER, () => {
      const outcome = runCodeContextMirrorParity()
      expect(outcome.report).toBe('')
      expect(outcome.ok).toBe(true)
    })
  })

  test('an asset layer.ts does not import FAILS, naming the unwired asset', () => {
    withAssetRoot('export const unrelated = 1\n', () => {
      const outcome = runCodeContextMirrorParity()
      expect(outcome.ok).toBe(false)
      expect(outcome.report).toContain('does not import it')
    })
  })
})
