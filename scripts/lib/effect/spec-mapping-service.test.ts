/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, describe } from 'bun:test'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../real-tree-test-budget'
import { FileSystemService, FileSystemServiceLive } from './file-system-service'
import {
  DECLARED_SPEC_PATTERNS,
  SpecMappingServiceLive,
  getSpecsToRun,
} from './spec-mapping-service'
import { UNMAPPED_SPEC_TREES } from './spec-mapping-unmapped-trees'

/**
 * Smart-E2E SELECTION ORDER — the property under test is what survives the cap.
 *
 * `check-quality.ts` takes `slice(0, MAX_E2E_SPECS)`. Over an alphabetical order
 * the cap would be a prefix of the ALPHABET, and an entire spec tier would be
 * lost, the same one every run.
 *
 * Under the ranked order a change set over the cap loses no whole tier.
 *
 * These tests pin the three properties that make that true. They run against the
 * REAL `specs/` tree via `FileSystemServiceLive`, because what matters is how the
 * real rule table interacts with the real corpus.
 */

const CAP = 24
const PINNED_CONTRACT = 'specs/api/error-response-contract.spec.ts'

/**
 * ONE fully-resolved layer, not two chained `Effect.provide` calls.
 *
 * `SpecMappingServiceLive` requires `FileSystemService`, so the dependency is
 * wired with `Layer.provide` and the result handed to a SINGLE `Effect.provide`.
 * Chaining two provides builds two separate scopes, which under Effect 4's
 * MemoMap semantics is not guaranteed to share construction the way one
 * composed layer does — a difference that shows up as a duplicated
 * construction-time contract check (`validateGlobRoots`) rather than as a
 * failing assertion, so it would never be caught by these tests themselves.
 */
const TestLayer = Layer.provide(SpecMappingServiceLive, FileSystemServiceLive)

/** `scripts/lib/effect/` -> the repository root, for the "is it real?" guards. */
const REPO_ROOT = join(import.meta.dir, '..', '..', '..')

const select = (changedFiles: readonly string[]): Promise<readonly string[]> =>
  Effect.runPromise(getSpecsToRun(changedFiles).pipe(Effect.provide(TestLayer)))

const tierOf = (specPath: string): string => specPath.split('/').slice(0, 2).join('/')

const tiersOf = (specPaths: readonly string[]): ReadonlySet<string> =>
  new Set(specPaths.map(tierOf))

describe('pinned contract specs survive the cap', () => {
  /**
   * The six ERROR-PATH rules. Every one lists `error-response-contract.spec.ts`
   * in `specPatterns`.
   *
   * It survives the cap because `specPatterns` entries are emitted before every
   * glob result. These cases fail under a plain sort.
   */
  // The label is the RULE each row exercises, so it tracks the rule's spelling:
  // a label naming another spelling would read as coverage of a rule that is
  // not there.
  const ERROR_PATH_SOURCES: readonly (readonly [string, string])[] = [
    ['src/domain/errors/**', 'src/domain/errors/driver-failure.ts'],
    ['src/presentation/api/middleware/**', 'src/presentation/api/middleware/validation.ts'],
    ['src/presentation/api/runtime/**', 'src/presentation/api/runtime/auth-helpers.ts'],
    [
      'src/presentation/api/tables/comment-*',
      'src/presentation/api/tables/comment-create-handler.ts',
    ],
    ['src/presentation/api/tables/**', 'src/presentation/api/tables/export-handlers.ts'],
    ['src/presentation/api/** (non-table)', 'src/presentation/api/admin/audit-log-routes.ts'],
  ]

  for (const [ruleLabel, sourceFile] of ERROR_PATH_SOURCES) {
    test(`${ruleLabel} keeps the response contract inside the ${CAP}-spec cap`, async () => {
      const specs = await select([sourceFile])

      expect(specs).toContain(PINNED_CONTRACT)
      expect(specs.slice(0, CAP)).toContain(PINNED_CONTRACT)
    })
  }

  test('a directly edited spec is never capped out of its own run', async () => {
    // `specs/theming/` sorts after `specs/api/`, `specs/records-api/` AND
    // `specs/tables/`, so an alphabetical order over this change set would
    // drop the very spec the author is editing.
    const editedSpec = 'specs/theming/theme-toggle.spec.ts'
    const specs = await select([editedSpec, 'src/domain/errors/driver-failure.ts'])

    expect(specs.length).toBeGreaterThan(CAP)
    expect([...specs].sort().slice(0, CAP)).not.toContain(editedSpec) // the old order dropped it
    expect(specs.slice(0, CAP)).toContain(editedSpec) // the ranked order keeps it
  })
})

describe('the cap never erases a whole spec tier', () => {
  /**
   * Each case pairs a source file with a tier that the SAME rule declares
   * relevant and that the alphabetical prefix wiped out completely.
   */
  const TIER_ERASURE_CASES: readonly (readonly [string, string, string])[] = [
    ['islands change', 'src/presentation/islands/data-table/frozen-columns.ts', 'specs/theming'],
    ['auth infrastructure', 'src/infrastructure/auth/agent-user-sync.ts', 'specs/user-management'],
    ['error taxonomy', 'src/domain/errors/driver-failure.ts', 'specs/tables'],
    ['table routes', 'src/presentation/api/tables/export-handlers.ts', 'specs/tables'],
  ]

  for (const [label, sourceFile, erasedTier] of TIER_ERASURE_CASES) {
    test(`${label} still runs at least one ${erasedTier} spec`, async () => {
      const specs = await select([sourceFile])

      // Precondition: this case is only meaningful while it exceeds the cap.
      expect(specs.length).toBeGreaterThan(CAP)
      // The tier IS selected by the rule table...
      expect(tiersOf(specs).has(erasedTier)).toBe(true)
      // ...and an alphabetical prefix would drop every one of its specs...
      expect(tiersOf([...specs].sort().slice(0, CAP)).has(erasedTier)).toBe(false)
      // ...whereas the ranked prefix keeps it represented.
      expect(tiersOf(specs.slice(0, CAP)).has(erasedTier)).toBe(true)
    })
  }

  test('every matched tier is represented within the cap for a multi-rule change', async () => {
    const specs = await select([
      'src/presentation/api/admin/audit-log-routes.ts',
      'src/presentation/islands/data-table/frozen-columns.ts',
    ])

    expect(specs.length).toBeGreaterThan(CAP)
    expect(tiersOf(specs.slice(0, CAP))).toEqual(tiersOf(specs))
  })
})

describe('name affinity lifts the matching spec into the run', () => {
  const AFFINITY_CASES: readonly (readonly [string, string])[] = [
    [
      'src/presentation/islands/data-table/frozen-columns.ts',
      'specs/design-system/component-types/data/data-table.spec.ts',
    ],
    [
      'src/presentation/islands/auth-form/index.tsx',
      'specs/design-system/component-types/ai/auth-form.spec.ts',
    ],
    [
      'src/presentation/api/tables/comment-create-handler.ts',
      'specs/records-api/record-history/comment-permission-enforcement.spec.ts',
    ],
  ]

  for (const [sourceFile, expectedSpec] of AFFINITY_CASES) {
    test(`${sourceFile} runs ${expectedSpec}`, async () => {
      const specs = await select([sourceFile])

      expect(specs).toContain(expectedSpec)
      expect(specs.slice(0, CAP)).toContain(expectedSpec)
    })
  }
})

describe('selection is deterministic', () => {
  /**
   * The selection never rotates across runs: a gate whose
   * selection differs between two runs of the same change makes "I fixed it,
   * re-run" unverifiable. This test is the tripwire for anyone adding it.
   */
  test('the same change set yields the identical order twice', async () => {
    const changed = [
      'src/presentation/api/tables/export-handlers.ts',
      'src/domain/models/app/tables/comments.ts',
    ]

    const first = await select(changed)
    const second = await select(changed)

    expect(second).toEqual(first)
  })

  test('membership is unchanged — only the order is', async () => {
    // The fix must not alter WHICH specs a change selects, only their priority.
    // A membership change here would mean a rule regression, not an ordering one.
    const specs = await select(['src/infrastructure/css/compiler.ts'])

    // A floor plus a named member, not an exact count: every new spec under
    // `specs/theming/**` legitimately joins this selection, and an exact pin
    // broke on each one without saying anything about ordering.
    expect(specs.length).toBeGreaterThanOrEqual(20)
    expect(specs).toContain('specs/theming/border-color-default.spec.ts')
    expect([...specs].sort()).toEqual([...new Set(specs)].sort())
  })
})

describe('admin console surfaces select the admin spec tier', () => {
  /**
   * REGRESSION PIN.
   *
   * A change to one of the three source trees below must select
   * `specs/admin/**`, asserted against the real rule table and the real `specs/`
   * tree.
   *
   * Two distinct failure shapes, which is why all three are pinned:
   *
   *   - a tree that matches NO rule selects 0 specs, and the step reports 0ms.
   *   - a tree that matches only OTHER rules runs specs and reads as covered
   *     while the tier exercising the changed surface is unreachable. That is the
   *     more dangerous half: a green run with a plausible spec list and no
   *     coverage of the change.
   *
   * Asserting `.length > 0` alone would pass on the second shape, so each case
   * asserts the ADMIN TIER specifically, and asserts it survives the cap — a
   * tier that only appears at position 40 of 98 is not selected in any sense the
   * gate acts on.
   */
  const ADMIN_SOURCES: readonly (readonly [string, string])[] = [
    [
      // A live file: a fixture naming a deleted one would still pass (the rule is a
      // regex over the string, not a stat), but would pin nothing an author can
      // reach.
      'admin dashboard use-cases',
      'src/application/use-cases/admin/buckets-overview.ts',
    ],
    ['admin islands', 'src/presentation/islands/admin/design-system-frame-island.tsx'],
    ['admin API routes', 'src/presentation/api/admin/audit-log-routes.ts'],
  ]

  for (const [label, sourceFile] of ADMIN_SOURCES) {
    test(`${label}: ${sourceFile} selects specs/admin within the cap`, async () => {
      const specs = await select([sourceFile])

      expect(specs.length).toBeGreaterThan(0)
      expect(tiersOf(specs).has('specs/admin')).toBe(true)
      // Inside the prefix the gate actually runs, not merely somewhere in the list.
      expect(tiersOf(specs.slice(0, CAP)).has('specs/admin')).toBe(true)
    })
  }

  test('an admin islands change keeps its design-system contract too', async () => {
    // Rules ACCUMULATE. The admin rule must add the console tier, never displace
    // the visual contract the generic islands rule was already selecting — that
    // would trade one blind spot for another.
    const specs = await select(['src/presentation/islands/admin/design-system-frame-island.tsx'])

    expect(tiersOf(specs).has('specs/admin')).toBe(true)
    expect(tiersOf(specs).has('specs/design-system')).toBe(true)
  })
})

const reachableSpecFiles = async (): Promise<ReadonlySet<string>> => {
  const expand = Effect.gen(function* () {
    const fs = yield* FileSystemService
    const found: string[] = []
    for (const pattern of DECLARED_SPEC_PATTERNS) {
      const matches = yield* fs
        .glob(pattern)
        .pipe(Effect.orElseSucceed(() => [] as readonly string[]))
      found.push(...matches)
    }
    return found
  })

  const files = await Effect.runPromise(expand.pipe(Effect.provide(FileSystemServiceLive)))
  return new Set(files.map((f) => f.replaceAll('\\', '/')))
}

const specTrees = async (): Promise<ReadonlyMap<string, readonly string[]>> => {
  const all = await Effect.runPromise(
    FileSystemService.pipe(
      Effect.flatMap((fs) => fs.glob('specs/**/*.spec.ts')),
      Effect.provide(FileSystemServiceLive)
    )
  )

  const trees = new Map<string, string[]>()
  for (const raw of all) {
    const file = raw.replaceAll('\\', '/')
    const segments = file.split('/')
    // Root-level specs (e.g. `specs/bootstrap-no-config.spec.ts`) belong to no
    // tree and are deliberately out of scope — the unit here is a DIRECTORY.
    if (segments.length < 3) continue
    const tree = segments[1] as string
    const bucket = trees.get(tree)
    if (bucket) bucket.push(file)
    else trees.set(tree, [file])
  }
  return trees
}

describe('no spec tree is silently unselectable', () => {
  /**
   * CANARY — the other direction of `validateGlobRoots`.
   *
   * `validateGlobRoots` fails when a rule's glob points at a root that does not
   * exist. Nothing asked the converse: whether a spec tree that DOES exist is
   * pointed at by any rule. A tree in that state can never be selected however
   * correct the filter, the ranking and the cap are — which is exactly how
   * `specs/admin/**` (54 specs) stayed invisible while every existing guard
   * stayed green.
   *
   * The check is a two-way ratchet against `UNMAPPED_SPEC_TREES`:
   *
   *   - a NEW unreachable tree fails, so the next spec tree cannot be added
   *     without either a rule or a written reason;
   *   - a LISTED tree that becomes reachable ALSO fails, forcing the entry to be
   *     deleted. Without that direction an exemption outlives its cause and the
   *     list quietly becomes a permanent excuse rather than a shrinking backlog.
   *
   * Reachability is computed by expanding the declared patterns through the SAME
   * `FileSystemService.glob` the service uses at runtime. Matching the patterns
   * textually would test a reimplementation instead of the real behaviour, and
   * the original defect was precisely a gap between a declared intent and what
   * the glob actually produced.
   */
  test('every top-level specs/<dir>/ is reachable, or listed with a reason', async () => {
    const reachable = await reachableSpecFiles()
    const trees = await specTrees()

    // Guard the guard: an empty corpus would make every assertion below vacuous.
    expect(trees.size).toBeGreaterThan(10)

    const unreachable = [...trees]
      .filter(([, files]) => !files.some((f) => reachable.has(f)))
      .map(([tree]) => tree)

    const undocumented = unreachable.filter((tree) => !UNMAPPED_SPEC_TREES.has(tree))

    expect(undocumented).toEqual([])
  })

  test('every listed exemption is still genuinely unreachable', async () => {
    const reachable = await reachableSpecFiles()
    const trees = await specTrees()

    const stale = [...UNMAPPED_SPEC_TREES.keys()].filter((tree) => {
      const files = trees.get(tree)
      // A tree that no longer exists is stale too — the entry outlived its subject.
      if (files === undefined) return true
      return files.some((f) => reachable.has(f))
    })

    expect(stale).toEqual([])
  })

  /**
   * SELECTION, which is not the same property as reachability.
   *
   * The two-way ratchet above measures only reachability: it expands rule globs
   * and never asks whether any changed file could reach a rule in the first
   * place. A source root the gate in `getSpecsToRun` does not read selects ZERO
   * specs while its spec directory sits fully mapped. This case is what asks:
   * what it catches is a rule that stops SELECTING —
   * which is orthogonal to where the tree happens to live.
   */
  test('a src/admin config edit selects the console tier', async () => {
    const specs = await select(['src/admin/config/pages/gdpr.ts'])

    // Positive control first: a zero-length result would satisfy every
    // `every(...)` assertion below without proving anything.
    expect(specs.length).toBeGreaterThan(0)
    expect(specs.every((spec) => spec.startsWith('specs/admin/'))).toBe(true)
  })

  /**
   * The console's pages are JSON sidecars and its shared blocks partly JSON
   * templates, and `.json` is on the extension ignore list. An edit to a sidecar
   * changes what `/_admin` draws exactly as its `.ts` sibling does, so it must
   * select the same tier — and an ordinary `.json` elsewhere must stay ignored.
   */
  test('a src/admin page sidecar or JSON template edit selects the console tier', async () => {
    for (const file of [
      'src/admin/config/pages/dashboard-gdpr.page.json',
      'src/admin/config/pages/data/dashboard-data-users.page.json',
      'src/admin/config/components/console-dashboard-content.template.json',
    ]) {
      const specs = await select([file])
      expect(specs.length).toBeGreaterThan(0)
      expect(specs.every((spec) => spec.startsWith('specs/admin/'))).toBe(true)
    }
    expect(await select(['src/admin/config/pages/not-a-sidecar.json'])).toEqual([])
  })

  /**
   * BOTH console halves.
   *
   * The specs whose subject is the RENDERED preset UX are in
   * `specs/admin/console/**`, and the platform half (mount, guards, endpoints,
   * pagination, the D4 cascade) in the rest of `specs/admin/**`. A rule naming
   * one half would leave the other unrun on the very edit most likely to break
   * it — a config-page rewrite — so this asks for one file from each side.
   *
   * `brand.spec.ts` is named specifically: it is the spec for the page the
   * changed file authors, so a rule that selects the tier but drops this file
   * would still be wrong.
   */
  test('a src/admin design-system page edit selects that page spec, in both console trees', async () => {
    const specs = await select(['src/admin/config/pages/design-system/brand.ts'])

    expect(specs).toContain('specs/admin/console/design-system/brand.spec.ts')
    expect(
      specs.some(
        (spec) => spec.startsWith('specs/admin/') && !spec.startsWith('specs/admin/console/')
      )
    ).toBe(true)
    expect(specs.some((spec) => spec.startsWith('specs/admin/console/'))).toBe(true)
  })

  /**
   * An app's specs live with the app, outside this repository (ADR-038); the
   * console's are in `specs/admin/console/`, where the `src/admin/` rule reaches them.
   */
  test('there is no specs/apps tree and no apps exemption', async () => {
    const trees = await specTrees()
    expect(trees.has('apps')).toBe(false)
    expect(UNMAPPED_SPEC_TREES.has('apps')).toBe(false)
    const reachable = await reachableSpecFiles()
    expect(reachable.has('specs/admin/console/design-system/brand.spec.ts')).toBe(true)
  })

  /**
   * There is no `demo` exemption, and its absence is pinned the same way: the
   * dev-mode notice is under `specs/cli/commands/`, where the CLI rules reach
   * it.
   */
  test('there is no specs/demo tree and no demo exemption', async () => {
    const trees = await specTrees()
    expect(trees.has('demo')).toBe(false)
    expect(UNMAPPED_SPEC_TREES.has('demo')).toBe(false)
    const reachable = await reachableSpecFiles()
    expect(reachable.has('specs/cli/commands/dev-notice.spec.ts')).toBe(true)
  })

  test('specs/admin is mapped and therefore NOT exempt', async () => {
    // The specific tree this change closed. Pinned separately so that deleting
    // the admin rules and adding an `admin` exemption — which would keep both
    // tests above green — fails here instead.
    const reachable = await reachableSpecFiles()
    const trees = await specTrees()

    expect(UNMAPPED_SPEC_TREES.has('admin')).toBe(false)
    const adminSpecs = trees.get('admin') ?? []
    expect(adminSpecs.length).toBeGreaterThan(0)
    expect(adminSpecs.every((f) => reachable.has(f))).toBe(true)
  })
})

/**
 * ISLAND DIRECTORY COVERAGE — derived from the filesystem, never hardcoded.
 *
 * `src/presentation/islands/` is the client runtime of every interactive page
 * component, and `specs/pages/**` is the tier where an island's behaviour is
 * asserted. A rule that declared only the visual tier
 * (`specs/design-system/component-types/**`) and the theming tier would select
 * the same specs for every island, and hide a red `@regression` under
 * `specs/pages/data-components/**`.
 *
 * The island directory list below is read off disk on every run rather than
 * written out here, so a NEW island directory is covered by these assertions the
 * moment its first file lands. Hardcoding it would make the canary describe the
 * tree as it was on the day it was written.
 */
const ISLANDS_ROOT = 'src/presentation/islands'

const islandSourceFiles = async (): Promise<readonly string[]> => {
  const files = await Effect.runPromise(
    FileSystemService.pipe(
      Effect.flatMap((fs) =>
        Effect.map(
          Effect.all([fs.glob(`${ISLANDS_ROOT}/**/*.ts`), fs.glob(`${ISLANDS_ROOT}/**/*.tsx`)]),
          ([ts, tsx]) => [...ts, ...tsx]
        )
      ),
      Effect.provide(FileSystemServiceLive)
    )
  )
  return files
    .map((f) => f.replaceAll('\\', '/'))
    .filter((f) => !f.includes('.test.'))
    .sort()
}

/**
 * island directory -> one representative changed file inside it.
 *
 * Files sitting directly in `islands/` (`island-registry.ts`,
 * `island-client.tsx`) belong to no directory and are excluded: the unit here is
 * a DIRECTORY, matching the `specTrees()` convention in the canary above.
 */
const islandDirectories = async (): Promise<ReadonlyMap<string, string>> => {
  const dirs = new Map<string, string>()
  for (const file of await islandSourceFiles()) {
    const segments = file.split('/')
    // src / presentation / islands / <dir> / <...>
    if (segments.length < 5) continue
    const dir = segments[3] as string
    if (!dirs.has(dir)) dirs.set(dir, file)
  }
  return dirs
}

/**
 * island directory -> the specs that declare a file in it as their `Source:`.
 *
 * This is the ground truth the mapping is measured against, and it lives in the
 * spec corpus rather than in this file. A spec author who points a `Source:`
 * header at an island is asserting that the spec covers that island; if a change
 * to the island does not select that spec, the mapping is wrong — by the spec
 * author's own declaration, not by a judgement made here.
 */
const specsBySourceIsland = async (): Promise<ReadonlyMap<string, readonly string[]>> => {
  const read = Effect.gen(function* () {
    const fs = yield* FileSystemService
    const specs = yield* fs.glob('specs/**/*.spec.ts')
    const index = new Map<string, string[]>()
    for (const raw of specs) {
      const spec = raw.replaceAll('\\', '/')
      const text = yield* fs.readFile(spec).pipe(Effect.orElseSucceed(() => ''))
      for (const line of text.split('\n')) {
        const match = line.match(/^\s*\*\s*Source:.*\bislands\/([a-z0-9-]+)\//i)
        if (!match) continue
        const dir = match[1] as string
        const bucket = index.get(dir)
        if (bucket) {
          if (!bucket.includes(spec)) bucket.push(spec)
        } else index.set(dir, [spec])
      }
    }
    return index
  })

  return Effect.runPromise(read.pipe(Effect.provide(FileSystemServiceLive)))
}

describe('every island directory reaches its spec coverage', () => {
  /**
   * A floor, and it is WEAK on purpose, so read the reason before treating a
   * green here as coverage.
   *
   * The islands rule keys on the PREFIX `^src/presentation/islands/`, so every
   * directory under it matches by construction and this assertion cannot
   * discover a newly-added island that nobody mapped. It is kept because it
   * fails loudly in the one way that matters: if the prefix rule is ever
   * narrowed to an enumeration of directories, or the islands rule is deleted,
   * the directories left outside it go to zero and this names them.
   *
   * The assertion that actually discovers a gap is the `Source:` one below.
   */
  // Walks the real tree once per island directory, so it needs headroom on a loaded CI runner.
  test(
    'no island directory selects zero specs',
    async () => {
      const dirs = await islandDirectories()

      // Guard the guard: an empty map makes every loop below vacuous.
      expect(dirs.size).toBeGreaterThan(20)

      const empty: string[] = []
      for (const [dir, file] of dirs) {
        const specs = await select([file])
        if (specs.length === 0) empty.push(dir)
      }

      expect(empty).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  /**
   * REGRESSION PIN: this fails the moment the `specs/pages/**` glob is removed
   * from the islands rule.
   *
   * `slice(0, CAP)` is the point: the gate runs the capped prefix, so a tier that
   * appears only at position 40 of 357 is not selected in any sense the gate acts
   * on.
   */
  test(
    'every island directory runs behavioural page specs inside the cap',
    async () => {
      const dirs = await islandDirectories()
      expect(dirs.size).toBeGreaterThan(20)

      const withoutPages: string[] = []
      for (const [dir, file] of dirs) {
        const capped = (await select([file])).slice(0, CAP)
        if (!capped.some((spec) => spec.startsWith('specs/pages/'))) withoutPages.push(dir)
      }

      expect(withoutPages).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  /**
   * THE DISCOVERY CANARY — the only assertion here that a new gap can fail.
   *
   * Both tests above are structurally satisfied by the prefix rule. This one is
   * not: it reads every `Source:` header in `specs/**` and demands that a change
   * to the named island actually selects the spec that claims to cover it. A
   * spec pointed at an island whose coverage lives in a tree no glob names — say
   * `specs/security/` or `specs/infrastructure/` — fails here and forces either a
   * rule or a written exemption, which is the same ratchet shape as
   * `UNMAPPED_SPEC_TREES`.
   *
   * Measured on the pre-fix rule table, 8 of the 12 `Source:`-declared islands
   * had at least one such spec unselected (`data-table` 5 of 7, `chart` 2 of 2,
   * `hooks` 1 of 1, `navigation` 1 of 1, `pages` 1 of 1, `admin` 1 of 1,
   * `kanban` 1 of 2, `search` 1 of 2).
   *
   * It asserts SELECTION, not survival of the cap. `data-table` alone declares 7
   * source specs against 8 behavioural slots shared with every other page spec,
   * so demanding all of them inside the cap would be a demand on the cap rather
   * than on the mapping — a different argument, and one that belongs to
   * MAX_E2E_SPECS.
   */
  test(
    'a spec that names an island as its Source is selected by a change to it',
    async () => {
      const bySource = await specsBySourceIsland()
      const dirs = await islandDirectories()

      // Guard the guard: a broken header regex would silently empty this map and
      // make the assertion pass while checking nothing.
      expect(bySource.size).toBeGreaterThan(5)
      expect([...bySource.values()].flat().length).toBeGreaterThan(10)

      const unselected: string[] = []
      for (const [dir, specs] of bySource) {
        const representative = dirs.get(dir)
        // A header naming a directory that does not exist is a spec-side defect, not a
        // mapping one, and is out of scope here.
        if (representative === undefined) continue
        const selected = await select([representative])
        for (const spec of specs) {
          if (!selected.includes(spec)) unselected.push(`${dir} -> ${spec}`)
        }
      }

      expect(unselected).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  /**
   * The `list` island, pinned by name.
   *
   * The `list` island declares no `Source:` header anywhere — its specs are tied
   * to it by the component TYPE (`type: 'list'`), which happens to equal the
   * directory name — so the header canary above cannot see it, and it would
   * regress invisibly without this.
   *
   * Two levels, because the cap cannot hold every list spec. Dozens of page specs
   * declare `type: 'list'`, and more of them carry the `list` path token that
   * affinity ranks by than the cap leaves slots for the `specs/pages/**` group
   * (count both off the tree, never off this comment). So:
   *
   *   - INSIDE THE CAP: the list island's own behavioural home,
   *     `specs/pages/data-components/data-list/`, read off the disk so a new file
   *     there is pinned the day it lands, plus the two cross-cutting list specs
   *     (`table-bound-list`, `reorderable-list`) that sit outside that directory.
   *   - SELECTED, not capped: `search/index/list-component-search-first-display`,
   *     whose subject is the search index's first display. The mapping reaches it,
   *     which is the property this file owns. That it runs on a list change is a
   *     demand on MAX_E2E_SPECS, not on the mapping.
   *
   * The assertion is membership rather than position, because the positions move
   * with the corpus and the property under test is that the gate runs them.
   */
  test(
    'a list island change runs the list specs inside the cap',
    async () => {
      const selected = await select(['src/presentation/islands/list/list-island.tsx'])
      const capped = selected.slice(0, CAP)

      const dataListDir = join(REPO_ROOT, 'specs', 'pages', 'data-components', 'data-list')
      const dataListSpecs = readdirSync(dataListDir)
        .filter((name) => name.endsWith('.spec.ts'))
        .map((name) => `specs/pages/data-components/data-list/${name}`)
      // Guard the guard: an emptied or moved directory would make the loop vacuous.
      expect(dataListSpecs.length).toBeGreaterThanOrEqual(4)

      for (const spec of dataListSpecs) expect(capped).toContain(spec)
      expect(capped).toContain('specs/pages/data-components/data-binding/table-bound-list.spec.ts')
      expect(capped).toContain('specs/pages/interactivity/reorderable-list.spec.ts')
      expect(selected).toContain(
        'specs/pages/search/index/list-component-search-first-display.spec.ts'
      )
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  /**
   * The visual tier must not be traded away for the behavioural one.
   *
   * Adding `specs/pages/**` splits the cap three ways instead of two. Round-robin
   * is what stops the new group swallowing the run, and this is the tripwire for
   * anyone replacing it with a sort.
   */
  test('adding the behavioural tier did not displace the visual one', async () => {
    const capped = (await select(['src/presentation/islands/data-table/action-cell.tsx'])).slice(
      0,
      CAP
    )

    expect(capped.some((s) => s.startsWith('specs/design-system/component-types/'))).toBe(true)
    expect(capped.some((s) => s.startsWith('specs/theming/'))).toBe(true)
    expect(capped.some((s) => s.startsWith('specs/pages/'))).toBe(true)
  })
})

describe('every domain model segment is reachable', () => {
  /**
   * REGRESSION PIN.
   *
   * `DOMAIN_MODEL_SEGMENT_SPECS` is keyed on the directory under
   * `src/domain/models/app/`, and there is NO fallback rule: a source matching
   * no rule selects zero specs, and zero selected specs makes `shouldRunE2E`
   * false. So a missing key is not a smaller run — it is a green quality gate
   * that ran no E2E at all for that change.
   *
   * Membership, not position: these assert that the segment selects its tier at
   * all. The cap and the ranking are covered above.
   */
  const SEGMENT_CASES: readonly (readonly [string, string])[] = [
    ['src/domain/models/app/design/token-value-schemas.ts', 'specs/design-system/'],
    ['src/domain/models/app/links/qr-code-service.ts', 'specs/links/'],
    ['src/domain/models/app/admin/admin-developer-nav.ts', 'specs/admin/'],
    ['src/domain/models/app/redirects/redirects-validation.ts', 'specs/pages/redirects'],
  ]

  for (const [sourceFile, tier] of SEGMENT_CASES) {
    test(`${sourceFile} selects ${tier}`, async () => {
      // The case is only meaningful while the source it names is real: a rule
      // keyed on a path string never asks whether the file exists, which is how
      // the retired `route-setup/table-routes.ts` case above read as coverage
      // for a source nobody could edit.
      expect(existsSync(join(REPO_ROOT, sourceFile))).toBe(true)

      const specs = await select([sourceFile])

      expect(specs.length).toBeGreaterThan(0)
      expect(specs.some((spec) => spec.startsWith(tier))).toBe(true)
    })
  }

  test('`redirects` selects its two files and not the whole pages tier', async () => {
    // A directory glob would have been the obvious spelling and is the wrong
    // one: `specs/pages/**` is 313 specs for a 2-spec contract, and a segment
    // that selects everything is indistinguishable from no smart selection.
    const specs = await select(['src/domain/models/app/redirects/redirects-validation.ts'])

    expect(specs).toContain('specs/pages/redirects.spec.ts')
    expect(specs).toContain('specs/pages/redirects-non-localized.spec.ts')
    expect(specs.length).toBeLessThan(20)
  })

  test('no rule names a `models/app/ai/` directory', async () => {
    // A top-level directory under `models/app/` is an AppSchema property and
    // `app.ai` is not one, so a row for `ai` would be a selector over a path
    // that cannot exist.
    expect(existsSync(join(REPO_ROOT, 'src/domain/models/app/ai'))).toBe(false)
    const specs = await select(['src/domain/models/app/agents/ai-chat-tools.ts'])
    expect(specs.some((spec) => spec.startsWith('specs/ai/agents/'))).toBe(true)
  })
})

/**
 * The document-generation schema directories. `assets/` is a new AppSchema
 * property with its own segment row; `document/` and `pdf/` are action
 * families under `automations/actions/`, reached by the `automations` row,
 * whose ranking must still put their own specs inside the cap.
 */
describe('the document-generation schema directories select their specs', () => {
  const CASES: readonly (readonly [string, string])[] = [
    ['src/domain/models/app/assets/asset.ts', 'specs/assets/'],
    [
      'src/domain/models/app/automations/actions/document/generate-pdf.ts',
      'specs/automations/actions/document/',
    ],
    ['src/domain/models/app/automations/actions/pdf/merge.ts', 'specs/automations/actions/pdf'],
  ]

  for (const [sourceFile, tier] of CASES) {
    test(`${sourceFile} selects ${tier} inside the cap`, async () => {
      expect(existsSync(join(REPO_ROOT, sourceFile))).toBe(true)
      const capped = (await select([sourceFile])).slice(0, CAP)
      expect(capped.some((spec) => spec.startsWith(tier))).toBe(true)
    })
  }
})

/**
 * TEMPLATES — the fifth DATA tree, `src/templates/` (ADR-035 A4).
 *
 * `specs/templates/<slug>/` boots `src/templates/<slug>/app.yaml`, so its
 * source is the template: YAML config, JSON seeds, content markdown,
 * `template.yaml`. Every one of those extensions sits on `IGNORE_PATTERNS`, and
 * the tree is INSIDE `src/`, so the template rule has to be consulted before
 * that list — otherwise a template edit selects nothing.
 *
 * `crm` stands for any template with specs; the selection is per
 * slug, so these hold for every other template unchanged. Its spec directory still
 * carries the tool's name, which the catalogue gives (`scripts/lib/template-names.ts`);
 * `hello-world`'s carries its own slug.
 */
/** Loads every template of the catalogue on SQLite and PostgreSQL; any template file selects it. */
const CATALOGUE_SPEC = 'specs/templates/catalogue-on-both-databases.spec.ts'

/** A template's selection without the spec that reads all of them. */
const ownSpecs = (specs: readonly string[]): readonly string[] =>
  specs.filter((spec) => spec !== CATALOGUE_SPEC)

describe('a template change selects its own template specs', () => {
  test('any file of one template also selects the catalogue spec, kept by the cap', async () => {
    expect(existsSync(join(REPO_ROOT, CATALOGUE_SPEC))).toBe(true)
    const files = [
      'src/templates/crm/app.yaml',
      'src/templates/crm/seed/deals.json',
      'src/templates/crm/config/tables/deals.yaml',
      'src/templates/crm/template.yaml',
      'src/templates/backend/app.postgres.yaml',
      'src/templates/hello-world/app.yaml',
    ]
    const lost: string[] = []
    for (const file of files) {
      const capped = (await select([file])).slice(0, CAP)
      if (!capped.includes(CATALOGUE_SPEC)) lost.push(file)
    }
    expect(lost).toEqual([])
    // Several templates at once exceed the cap: the spec is pinned, so it is not what goes.
    const many = await select(
      ['crm', 'hiring', 'backend'].map((s) => `src/templates/${s}/app.yaml`)
    )
    expect(many.length).toBeGreaterThan(CAP)
    expect(many.slice(0, CAP)).toContain(CATALOGUE_SPEC)
  })

  test('the catalogue keeps that spec inside the cap', async () => {
    const specs = await select(['src/templates/catalog.json'])
    expect(specs.length).toBeGreaterThan(CAP)
    expect(specs.slice(0, CAP)).toContain(CATALOGUE_SPEC)
  })

  test('three rules pinning that spec at once put it first, once', async () => {
    const specs = await select([
      'src/templates/crm/app.yaml',
      'src/infrastructure/database/lookup/lookup-expressions.ts',
      'src/templates/catalog.json',
    ])
    expect(specs[0]).toBe(CATALOGUE_SPEC)
    expect(specs.filter((spec) => spec === CATALOGUE_SPEC)).toHaveLength(1)
  })

  test('a config edit under src/templates/crm selects specs/templates/crm and no other template', async () => {
    expect(existsSync(join(REPO_ROOT, 'src/templates/crm/app.yaml'))).toBe(true)
    const specs = await select(['src/templates/crm/config/x.yaml'])

    // `specs/templates/crm/crm.spec.ts` is also the path `check-progress.ts`'s
    // `deriveExpectedSpecPath` gives `template-apps/crm/stories.md` — the story,
    // the spec and the selection agree on one slug grammar.
    expect(specs).toContain('specs/templates/crm/crm.spec.ts')
    expect(ownSpecs(specs).every((spec) => spec.startsWith('specs/templates/crm/'))).toBe(true)
  })

  test('seeds, the entry config and content select it too, whatever the extension', async () => {
    for (const file of [
      'src/templates/crm/app.yaml',
      'src/templates/crm/seed/deals.json',
      'src/templates/crm/public/notes.md',
    ]) {
      const specs = await select([file])
      expect({
        file,
        selected: specs.includes('specs/templates/crm/crm.spec.ts'),
      }).toEqual({
        file,
        selected: true,
      })
    }
  })

  test("a template's template.yaml selects its specs and the CLI scaffold specs", async () => {
    const specs = await select(['src/templates/crm/template.yaml'])
    expect(specs).toContain('specs/templates/crm/crm.spec.ts')
    expect(specs).toContain('specs/cli/template-claude-bundle.spec.ts')
    expect(
      ownSpecs(specs).every(
        (s) => s.startsWith('specs/templates/crm/') || s.startsWith('specs/cli/')
      )
    ).toBe(true)
  })

  test('the catalogue and the index README select the whole tier and the two verbs reading it', async () => {
    for (const file of ['src/templates/catalog.json', 'src/templates/README.md']) {
      const specs = await select([file])
      expect(specs).toContain('specs/templates/crm/crm.spec.ts')
      expect(specs).toContain('specs/cli/templates-command.spec.ts')
      expect(
        specs.every((s) => s.startsWith('specs/templates/') || s.startsWith('specs/cli/'))
      ).toBe(true)
    }
  })

  test('hello-world selects the directory of its own slug', async () => {
    expect(existsSync(join(REPO_ROOT, 'src/templates/hello-world/app.yaml'))).toBe(true)
    const specs = await select(['src/templates/hello-world/app.yaml'])
    expect(specs).toContain('specs/templates/hello-world/hello-world.spec.ts')
    expect(ownSpecs(specs).every((spec) => spec.startsWith('specs/templates/hello-world/'))).toBe(
      true
    )
  })

  test('every shipped template selects a spec directory that exists', async () => {
    // The canary for the resolution: were a template renamed and its spec directory
    // lost sight of, its whole suite would go silently unselected.
    const slugs = readdirSync(join(REPO_ROOT, 'src/templates'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
    expect(slugs.length).toBeGreaterThanOrEqual(15)
    const unselected: string[] = []
    for (const slug of slugs) {
      const specs = await select([`src/templates/${slug}/app.yaml`])
      // Its OWN specs: the catalogue spec answers for any slug, known or not.
      if (ownSpecs(specs).length === 0) unselected.push(slug)
    }
    expect(unselected).toEqual([])
  })

  test('a template with no spec directory yet selects the catalogue spec alone, and does not throw', async () => {
    // A SYNTHETIC slug, never a real one: this fixture used `hello-world` until
    // that template gained its own `specs/templates/hello-world/`, at which point
    // the assertion silently stopped describing anything. No template will ever
    // be named `zzz-no-specs`, so the premise holds by construction.
    const slug = 'zzz-no-specs'
    expect(existsSync(join(REPO_ROOT, 'specs/templates', slug))).toBe(false)
    const specs = await select([`src/templates/${slug}/app.yaml`])
    expect(specs).toEqual([CATALOGUE_SPEC])
  })

  test('the extension bypass is scoped to the template tree — a stray yaml elsewhere stays ignored', async () => {
    expect(await select(['docs/user-stories/template-apps/crm/parity/x.yaml'])).toEqual([])
    // Inside `src/` too: only `src/templates/` bypasses the ignore list.
    expect(await select(['src/infrastructure/templates/x.yaml'])).toEqual([])
  })

  test('specs/templates is reachable and therefore NOT exempt', async () => {
    const reachable = await reachableSpecFiles()
    expect(UNMAPPED_SPEC_TREES.has('templates')).toBe(false)
    expect(reachable.has('specs/templates/crm/crm.spec.ts')).toBe(true)
  })
})

describe('a source outside the first-match rules still selects its tier', () => {
  const EMAIL_SPECS = [
    'specs/authentication/password-recovery.spec.ts',
    'specs/authentication/magic-link-auth.spec.ts',
    'specs/authentication/email-templates.spec.ts',
    'specs/authentication/email-password-auth/email-verification-lifecycle.spec.ts',
    'specs/automations/actions/email.spec.ts',
  ]

  test('an email infrastructure change selects the delivered-message specs', async () => {
    // This exact file must select specs.
    const specs = await select(['src/infrastructure/email/system-notification-template.ts'])
    // Pinned specs a rule names but that do not exist are dropped SILENTLY, so
    // existence is asserted here rather than inferred from the selection.
    for (const spec of EMAIL_SPECS) expect(existsSync(join(REPO_ROOT, spec))).toBe(true)
    expect([...specs].sort()).toEqual([...EMAIL_SPECS].sort())
  })

  test('the slug rows select their feature tier', async () => {
    // Each of these selects its specs through the slug table.
    const cases: readonly (readonly [string, string])[] = [
      ['src/application/use-cases/automations/action-handlers/ai.ts', 'specs/automations/'],
      ['src/application/use-cases/tables/batch-operations.ts', 'specs/tables/'],
      ['src/infrastructure/storage/image-processor.ts', 'specs/buckets/'],
      ['src/domain/models/api/forms/forms.ts', 'specs/forms/'],
      ['src/cli/commands/validate.ts', 'specs/cli/'],
      ['src/library/connection/brevo.ts', 'specs/cli/'],
      // A non-TypeScript shipped file reaches the table now.
      ['src/library/generated/brevo.json.gz', 'specs/cli/'],
      // The migration import's schemas select the import verb's specs.
      ['src/domain/models/import/canonical-base.ts', 'specs/cli/import/'],
      ['src/presentation/render/scripts/client/scroll-animation.js', 'specs/pages/'],
    ]
    for (const [source, tier] of cases) {
      const specs = await select([source])
      expect({ source, hit: specs.some((s) => s.startsWith(tier)) }).toEqual({ source, hit: true })
    }
  })
})

describe('the shared Chrome lifecycle selects both action families', () => {
  const BROWSER_DIR = 'specs/automations/actions/browser/'
  const DOCUMENT_DIR = 'specs/automations/actions/document/'

  test('an export/ change selects the document AND the browser action specs', async () => {
    // `export/webview-lifecycle.ts` is the Chrome lifecycle the browser driver
    // runs on too, so it selects both action families.
    const specs = await select(['src/infrastructure/export/webview-lifecycle.ts'])
    expect(specs.some((s) => s.startsWith(DOCUMENT_DIR))).toBe(true)
    expect(specs.some((s) => s.startsWith(BROWSER_DIR))).toBe(true)
    expect(specs).toContain('specs/account/data-export.spec.ts')
  })

  test('a browser/ change selects the browser action specs and nothing wider', async () => {
    const specs = await select(['src/infrastructure/browser/browser-session-open.ts'])
    expect(specs.length).toBeGreaterThan(0)
    expect(specs.filter((s) => !s.startsWith(BROWSER_DIR))).toEqual([])
  })
})
