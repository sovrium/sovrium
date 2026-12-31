/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  API_RUN_SITE_CEILINGS,
  AUTOMATION_COMPOSITION_NAMES,
  MIN_SOURCE_FILES,
  SCOPED_CALLEE,
  SCOPED_FLOOR,
  apiRunSiteProblems,
  apiRunSitesByDirectory,
  collectCensus,
  runEffectRuntimeDrift,
  sourceFiles,
} from './check-effect-runtime-drift'

/**
 * The load-bearing assertion here is the PARSE-versus-GREP one.
 *
 * Prose about scoping outnumbers scoping: every scoped resource carries a
 * docblock explaining the shape, and several other sites carry one explaining
 * why they cannot use it. A text-scanning version of the check would therefore
 * clear its own floor on comments alone. The `comments are not code` block
 * below pins exactly that, so a future "simplify this to a grep" refactor fails
 * here — and the integration test at the end asserts the gap is REAL on the
 * committed tree, not only on a fixture.
 *
 * No count taken from the real tree is written down here, because a comment
 * carries no assertions. The check computes and narrates both figures on every
 * run.
 *
 * Everything else is driven through a temporary tree rather than through `src/`,
 * so the fixtures state their own expectations instead of tracking a moving
 * codebase — except the integration tests at the end, which assert that the
 * committed manifest still agrees with reality.
 */

const temporaryRoots: string[] = []

const makeTree = (files: Readonly<Record<string, string>>): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-effect-runtime-drift-'))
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

/** Pad a tree to clear the walk floor, so a fixture can test one thing. */
const padded = (files: Readonly<Record<string, string>>): Readonly<Record<string, string>> => {
  const out: Record<string, string> = { ...files }
  for (let i = 0; i < MIN_SOURCE_FILES; i += 1) {
    out[`filler/f${i}.ts`] = 'export const x = 1\n'
  }
  return out
}

describe('the walk floor — an empty walk must not read as a clean tree', () => {
  test('throws below the floor rather than reporting zero findings', () => {
    const root = makeTree({ 'a.ts': 'export const x = 1\n' })
    expect(() => collectCensus(sourceFiles(root))).toThrow(/below the floor/)
  })

  test('the floor is high enough to be a real assertion about src/', () => {
    expect(sourceFiles().length).toBeGreaterThan(MIN_SOURCE_FILES)
  })
})

describe('comments are not code — the reason this check parses', () => {
  test('a docblock naming the callee contributes NOTHING to the count', () => {
    const root = makeTree(
      padded({
        'cron.ts': [
          '/**',
          ' * ## Why `Effect.runFork` and not a scoped layer',
          ' * An `Effect.acquireRelease` finalizer would fire the moment the start program',
          ' * returns, so disposal is explicit. See also `Effect.acquireRelease`.',
          ' */',
          'export const start = () => Effect.runFork(loop())',
        ].join('\n'),
      })
    )
    const census = collectCensus(sourceFiles(root))
    expect(census.scopedResources).toEqual([])
    // …and the grep-side number the narration reports DOES see them, which is
    // the whole demonstration: two figures from one corpus, only one of which
    // is the truth.
    expect(census.scopedTextOccurrences).toBe(2)
  })

  test(
    'a real call IS counted',
    () => {
      const root = makeTree(
        padded({ 'res.ts': 'export const r = Effect.acquireRelease(open, close)\n' })
      )
      expect(collectCensus(sourceFiles(root)).scopedResources.map((s) => s.symbol)).toEqual([
        SCOPED_CALLEE,
      ])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('a string literal is not a call either', () => {
    const root = makeTree(
      padded({ 'a.ts': 'export const hint = "use Effect.acquireRelease here"\n' })
    )
    expect(collectCensus(sourceFiles(root)).scopedResources).toEqual([])
  })

  test('`Layer.scoped` is NOT a second spelling — it does not exist in Effect 4', () => {
    // Pinned so that reintroducing the dead pattern is a deliberate edit with a
    // failing test attached, rather than a plausible-looking "restore the alias"
    // that puts the wrong narration back. The premise — that the export is
    // genuinely gone from the dependency — is probed separately below.
    const root = makeTree(padded({ 'live.ts': 'export const L = Layer.scoped(Tag, acquire)\n' }))
    expect(collectCensus(sourceFiles(root)).scopedResources).toEqual([])
  })
})

describe('the premise: `Layer.effect` is already scoped, so there is no `Layer.scoped`', () => {
  const layerDts = join(import.meta.dir, '..', '..', 'node_modules', 'effect', 'dist', 'Layer.d.ts')

  test('the probe has something to read — otherwise both assertions below are vacuous', () => {
    expect(existsSync(layerDts)).toBe(true)
  })

  test('`Layer.effect` exists and strips `Scope` from its requirement channel', () => {
    // POSITIVE CONTROL. Without it, a `.d.ts` that moved or changed declaration
    // style would make the negative assertion below pass for the wrong reason.
    // The `Exclude<R, Scope.Scope>` return is the evidence that the constructor
    // runs its effect under the layer's own scope — upstream implements it as
    // `fromBuildMemo((_, scope) => Scope.provide(effect, scope))`
    // (`vendor/effect/packages/effect/src/Layer.ts:1075`).
    const text = readFileSync(layerDts, 'utf8')
    expect(text).toMatch(/^export declare const effect: \{/m)
    expect(text).toMatch(/^export declare const effectContext: .*Exclude<R, Scope\.Scope>/m)
  })

  test('`Layer.scoped` is absent — if an Effect bump reinstates it, this is the tripwire', () => {
    // The detector counts ONE callee. That is only correct while this holds; a
    // reinstated `Layer.scoped` would be an uncounted way to scope a resource,
    // and the floor would then be defended by a detector blind to half of it.
    // Restore the second pattern in `check-effect-runtime-drift.ts` if this
    // ever goes red.
    expect(readFileSync(layerDts, 'utf8')).not.toMatch(/declare const scoped\b/)
  })
})

describe('ManagedRuntime.make detection', () => {
  test('finds a call and attributes it to its enclosing function', () => {
    const root = makeTree(
      padded({
        'rt.ts': 'const bootstrapRuntime = () => ManagedRuntime.make(buildLayer(false))\n',
      })
    )
    const [site] = collectCensus(sourceFiles(root)).managedRuntimeSites
    expect(site?.symbol).toBe('bootstrapRuntime')
    expect(site?.file).toContain('rt.ts')
  })

  test('a module-scope runtime is attributed as such — the shape that breaks in-process E2E', () => {
    const root = makeTree(padded({ 'rt.ts': 'export const rt = ManagedRuntime.make(AppLayer)\n' }))
    expect(collectCensus(sourceFiles(root)).managedRuntimeSites[0]?.symbol).toBe('<module scope>')
  })

  test('SILENT on a mention that is not a call', () => {
    const root = makeTree(padded({ 'rt.ts': 'export type R = typeof ManagedRuntime\n' }))
    expect(collectCensus(sourceFiles(root)).managedRuntimeSites).toEqual([])
  })

  test('test files are excluded from the walk', () => {
    const root = makeTree(padded({ 'rt.test.ts': 'const r = ManagedRuntime.make(L)\n' }))
    expect(collectCensus(sourceFiles(root)).managedRuntimeSites).toEqual([])
  })
})

describe('automation compositions — a declaration, not a mention', () => {
  test('counts the Layer.mergeAll declaration', () => {
    const root = makeTree(
      padded({ 'rl.ts': 'export const AutomationRuntimeLayer = Layer.mergeAll(A, B)\n' })
    )
    expect(collectCensus(sourceFiles(root)).automationCompositions.map((c) => c.symbol)).toEqual([
      'AutomationRuntimeLayer',
    ])
  })

  test('an IMPORT of the same name is not a second composition', () => {
    const root = makeTree(
      padded({
        'rl.ts': 'export const AutomationRuntimeLayer = Layer.mergeAll(A, B)\n',
        'use.ts': [
          "import { AutomationRuntimeLayer } from './rl'",
          'export const provided = Effect.provide(p, AutomationRuntimeLayer)',
        ].join('\n'),
      })
    )
    expect(collectCensus(sourceFiles(root)).automationCompositions).toHaveLength(1)
  })

  test('a same-named const built some other way is not counted', () => {
    const root = makeTree(padded({ 'rl.ts': 'const TableWithAutomationsLive = somethingElse()\n' }))
    expect(collectCensus(sourceFiles(root)).automationCompositions).toEqual([])
  })

  test('the watched names are the two the plan names', () => {
    expect([...AUTOMATION_COMPOSITION_NAMES].sort()).toEqual([
      'AutomationRuntimeLayer',
      'TableWithAutomationsLive',
    ])
  })
})

const site = (file: string) => ({ file, symbol: 'Effect.runPromise', line: 1 })

describe('Effect.run* sites under the API tree, per directory', () => {
  test('counts them by the directory under src/presentation/api/', () => {
    const counts = apiRunSitesByDirectory([
      site('src/presentation/api/tables/a.ts'),
      site('src/presentation/api/tables/b.ts'),
      site('src/presentation/api/agents/c.ts'),
    ])
    expect([...counts]).toEqual([
      ['agents', 1],
      ['tables', 2],
    ])
  })

  test('a directory with a ceiling fails above it', () => {
    expect(API_RUN_SITE_CEILINGS.agents).toBe(0)
    const [problem] = apiRunSiteProblems([site('src/presentation/api/agents/c.ts')])
    expect(problem).toContain('api/agents/')
  })

  test('a directory without one is only counted', () => {
    expect(apiRunSiteProblems([site('src/presentation/api/tables/a.ts')])).toEqual([])
  })

  test(
    'the real tree holds the agents directory at its ceiling',
    () => {
      expect(apiRunSiteProblems(collectCensus().apiRunSites)).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

describe('the committed manifest still agrees with the real tree', () => {
  test(
    'the check passes on src/ as committed',
    () => {
      expect(runEffectRuntimeDrift().ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('the scoped floor is the three scoped resources', () => {
    expect(SCOPED_FLOOR).toBe(3)
  })

  test(
    'the scoped floor is ENFORCING, and met',
    () => {
      // Enforcement is on in the committed manifest and the tree satisfies it:
      // three scoped resources (the cron registry, and the two pg `LISTEN`
      // clients).
      const outcome = runEffectRuntimeDrift({ enforceScoped: true })
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('a tree below the floor is still refused — the gate is not vacuous', () => {
    // A POSITIVE CONTROL for the test above. Without it, a detector that silently
    // stopped matching would make every assertion here green while enforcing
    // nothing.
    const root = makeTree(padded({ 'nothing-scoped.ts': 'export const x = 1\n' }))
    const census = collectCensus(sourceFiles(root))
    expect(census.scopedResources).toEqual([])
    expect(census.scopedResources.length).toBeLessThan(SCOPED_FLOOR)
  })

  test('the three scoped resources are the ones counted', () => {
    // The two pg `LISTEN` listeners share one factory,
    // `makePgNotifyListenerLayer` in `pg-notify-listener.ts`, so the single
    // `Effect.acquireRelease` the census sees for them lives THERE, and each
    // listener is a user of it. Both halves are asserted: the factory is
    // counted and the listeners are not (a listener acquiring its own client
    // would be a duplication), and each listener builds its layer through the
    // factory — otherwise one of the three resources has silently stopped being
    // scoped while the count stays met.
    const files = collectCensus().scopedResources.map((site) => site.file)
    expect(files).toContain('src/infrastructure/scheduling/cron-scheduler-live.ts')
    expect(files).toContain('src/infrastructure/database/pg-notify-listener.ts')
    const repoRoot = join(import.meta.dir, '..', '..')
    for (const listener of [
      'src/infrastructure/database/ai-compute-listener.ts',
      'src/infrastructure/database/ai-knowledge-listener.ts',
    ]) {
      expect(files).not.toContain(listener)
      expect(readFileSync(join(repoRoot, listener), 'utf8')).toMatch(
        /\bmakePgNotifyListenerLayer\(/
      )
    }
  })

  test('every counted site is the one callee the detector looks for', () => {
    const symbols = new Set(collectCensus().scopedResources.map((site) => site.symbol))
    expect([...symbols]).toEqual([SCOPED_CALLEE])
  })

  test(
    'the parse-versus-grep gap is real on the COMMITTED tree, not just a fixture',
    () => {
      // The reason this check parses. Each converted resource carries a docblock
      // naming the callee it uses, and several unconverted sites carry one naming
      // the callee they cannot use — so a text scan over-counts, and the size of
      // the excess is exactly what the narration reports. Asserted as a strict
      // inequality rather than a figure: the numbers move with every docblock,
      // and a number written here is a number that rots.
      const census = collectCensus()
      expect(census.scopedTextOccurrences).toBeGreaterThan(census.scopedResources.length)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
