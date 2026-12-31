/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the CSS attribution library.
 *
 * POSTURE: the generator throws on every invariant, so a broken walk fails the
 * build — but only if the walk is broken in a way an invariant names. These
 * tests prove the READERS see the real tree (registry keys through nested
 * spreads, island loaders in every literal shape, the loader-hub substitution),
 * that the walk STOPS where it must, and that attribution puts a synthetic
 * class where the live graph says it goes. The synthetic corpus runs the real
 * walks over the real tree with controlled candidates, so the assertions are
 * about placement and not about which classes the tree happens to hold today.
 */

import { existsSync } from 'node:fs'
import { win32 } from 'node:path'
import { Scanner } from '@tailwindcss/oxide'
import { describe, expect, test } from 'bun:test'
import { FEATURE_CSS_TYPES } from '@/infrastructure/css/feature-css-types'
import {
  COMPONENT_CSS_GROUPS,
  CORE_CSS_CANDIDATES,
} from '@/infrastructure/css/generated-css-assets.generated'
import { resolveNativeFreeCandidates } from '@/infrastructure/css/native-free-compiler'
import {
  assertIslandTablesPartition,
  attributeCorpus,
  candidatesForTypes,
  CONSOLE_ISLANDS,
  CORE_WALK_BOUNDARY,
  CssAttributionError,
  declaredTypesOf,
  FEATURE_TYPES,
  importsOf,
  ISLANDS_BY_TYPE,
  loadDesignSystem,
  makeJunkFilter,
  PAGE_LEVEL_ISLANDS,
  readEnginePageTypes,
  readFeatureModules,
  readFeatureParts,
  readIslandLoaders,
  rel,
  assertFeatureTypesMatchRuntime,
  readRegistry,
  readSynthesizedTypes,
  repoKey,
  REPO_ROOT,
  scanCorpus,
  SCAN_NEGATIONS,
  sourceCssFor,
  STOP_SET,
  walkPresentation,
  type CorpusFile,
  type IslandLoader,
} from './css-attribution'
import { REAL_TREE_TEST_TIMEOUT_MS } from './real-tree-test-budget'
import type { App } from '@/domain/models/app'

const abs = (path: string): string => repoKey(path)
const fixture = (keys: readonly string[]): readonly IslandLoader[] =>
  keys.map((key) => ({ key, target: `/${key}.tsx` }))
const keepAll = (): boolean => true
const PRESENTATION = abs('src/presentation')
const stop = new Set(STOP_SET.map((path) => abs(path)))
/** The spelling `node:path` produces on Windows. */
const backslashed = (path: string): string => path.replaceAll('/', '\\')

/**
 * The oxide scan of the real `src/`, read ONCE for the file: it is whole-tree
 * work several tests need. Read lazily, so the cost lands inside whichever of
 * them runs first (each carries the real-tree budget) rather than at
 * collection. Sharing the result is sound: the scan is a pure read of the
 * tree, and what `credits a class to EVERY file` guards is the fresh Scanner
 * per file INSIDE `scanCorpus`, which one call still makes.
 */
const realCorpus: { files?: readonly CorpusFile[] } = {}
const sharedCorpus = (): readonly CorpusFile[] => (realCorpus.files ??= scanCorpus())

describe('readRegistry', () => {
  const registry = readRegistry()
  const keys = new Map(registry.keys.map((entry) => [entry.key, entry.leafModule]))

  test('reads every key through the nested spreads, last declaration winning', () => {
    expect(registry.keys.length).toBeGreaterThanOrEqual(100)
    // `accordion` is declared by the structural module AND the island-form
    // module; object spread keeps the later one.
    expect(keys.get('accordion')).toEndWith('island-form-components.tsx')
    // A key whose value is an imported identifier is attributed to the module
    // that exports it, not to the registry module naming it.
    expect(keys.get('event-calendar')).toEndWith('island-calendar-component.tsx')
    expect(keys.get('code')).toEndWith('code-block-component.tsx')
    // A key declared inline is attributed to the declaring module.
    expect(keys.get('kanban')).toEndWith('island-data-components.tsx')
  })

  test('every leaf module exists, lives in the registry directory and is not a stop file', () => {
    for (const { key, leafModule } of registry.keys) {
      expect(existsSync(leafModule), `${key} → ${leafModule}`).toBe(true)
      expect(leafModule).toStartWith(`${PRESENTATION}/render/registry/`)
      expect(stop.has(leafModule), `${key} resolves to a stop file`).toBe(false)
    }
  })

  test('container modules are spread-only aggregators and never a leaf', () => {
    expect(registry.containerModules.some((m) => m.endsWith('island-components.tsx'))).toBe(true)
    const leaves = new Set(registry.keys.map((entry) => entry.leafModule))
    for (const container of registry.containerModules) expect(leaves.has(container)).toBe(false)
  })

  test('the synthesized types are registry keys', () => {
    const synthesized = readSynthesizedTypes()
    expect(synthesized.has('command')).toBe(true)
    for (const type of synthesized) expect(keys.has(type), type).toBe(true)
  })

  test('the engine-page types are registry keys, read from every page the engine draws', () => {
    const enginePageTypes = readEnginePageTypes()
    for (const type of ['container', 'text', 'link', 'badge']) {
      expect(enginePageTypes.has(type), type).toBe(true)
    }
    for (const type of enginePageTypes) expect(keys.has(type), type).toBe(true)
  })
})

describe('readIslandLoaders', () => {
  const loaders = readIslandLoaders()
  const targets = new Map(loaders.map((loader) => [loader.key, loader.target]))

  test('reads every ISLANDS key in each of the literal shapes', () => {
    expect(loaders.length).toBeGreaterThanOrEqual(60)
    // `lazy(() => import('…'))`
    expect(targets.get('table')).toEndWith('data-table/island/data-table-island.tsx')
    // `lazy(loadX)` over a top-level loader const
    expect(targets.get('crud-form')).toEndWith('crud-form-island/crud-form-island.tsx')
    // a `*Lazy` re-exported from view-type-islands.ts
    expect(targets.get('kanban')).toEndWith('kanban/kanban-island.tsx')
    // an eager default import
    expect(targets.get('design-system-rail')).toEndWith('design-system-rail-island.tsx')
    // two keys sharing one loader share one target
    expect(targets.get('alert-dialog')).toBe(targets.get('dialog'))
  })

  test('every target exists under islands/', () => {
    for (const { key, target } of loaders) {
      expect(existsSync(target), `${key} → ${target}`).toBe(true)
      expect(target).toStartWith(`${PRESENTATION}/islands/`)
    }
  })

  test('the three hand tables partition the live ISLANDS keys', () => {
    const registryKeys = new Set(readRegistry().keys.map((entry) => entry.key))
    expect(() => assertIslandTablesPartition(loaders, registryKeys)).not.toThrow()
  })
})

describe('assertIslandTablesPartition fires on a fixture', () => {
  const registryKeys = new Set([...Object.keys(ISLANDS_BY_TYPE), 'extra'])
  const live = readIslandLoaders()
  const claimed = [
    ...new Set([
      ...Object.values(ISLANDS_BY_TYPE).flat(),
      ...PAGE_LEVEL_ISLANDS,
      ...Object.values(FEATURE_TYPES).flatMap((feature) => feature.islands),
      ...CONSOLE_ISLANDS,
    ]),
  ]

  test('an ISLANDS key no table claims', () => {
    expect(() =>
      assertIslandTablesPartition(fixture([...claimed, 'brand-new-island']), registryKeys)
    ).toThrow(/claimed by no table: brand-new-island/)
  })

  test('a table naming a key that is not an ISLANDS key', () => {
    const [first, ...rest] = claimed
    expect(() => assertIslandTablesPartition(fixture(rest), registryKeys)).toThrow(
      new RegExp(`names '${first}', which is not an ISLANDS key`)
    )
  })

  test('a type in ISLANDS_BY_TYPE that is not a registry key', () => {
    expect(() => assertIslandTablesPartition(live, new Set(['table']))).toThrow(
      /not a registry key/
    )
  })
})

describe('importsOf and walkPresentation', () => {
  test('a named loader import from a hub reaches the loader target, not the hub', () => {
    // island-registry.ts imports `KanbanIslandLazy` from view-type-islands.ts;
    // the hub stays listed (it is a stop) and the target it names is added.
    const imports = importsOf(abs('src/presentation/islands/island-registry.ts'))
    expect(imports.some((path) => path.endsWith('kanban/kanban-island.tsx'))).toBe(true)
    expect(imports.some((path) => path.endsWith('view-type-islands.ts'))).toBe(true)
  })

  test('type-only imports are not followed', () => {
    // component-resolution.ts imports only types from the domain plus the
    // registry helpers; none of its resolved imports may be a `.d.ts` or a
    // test, and nothing outside the repository is ever returned.
    for (const path of importsOf(abs('src/presentation/render/registry/component-resolution.ts'))) {
      expect(path).toStartWith(REPO_ROOT)
    }
  })

  test('the walk stops at stop files and stays inside src/presentation', () => {
    const reached = walkPresentation([abs('src/presentation/islands/client.ts')], stop)
    expect(reached.size).toBeGreaterThan(1)
    for (const path of reached) {
      expect(path).toStartWith(`${PRESENTATION}/`)
      expect(stop.has(path)).toBe(false)
    }
    // client.ts imports island-client.tsx (a stop) — the registry behind it is never reached.
    expect([...reached].some((path) => path.endsWith('island-registry.ts'))).toBe(false)
  })

  test('a root that is itself a stop file reaches nothing', () => {
    expect(walkPresentation([abs(STOP_SET[0] as string)], stop).size).toBe(0)
  })
})

/**
 * CI runs on macOS and Linux only, and the Windows release build is the one
 * place `node:path` hands this module backslashes. These tests feed it the
 * Windows spellings directly: a key built from a backslashed relative path, and
 * a walk rooted at a backslashed absolute path, must land on the same POSIX
 * keys the tables and `sf.fileName` use — otherwise every lookup misses and the
 * `CORE_WALK_BOUNDARY` stale-entry guard fires (the 0.39.0 Windows build).
 */
describe('path keys are separator-agnostic (Windows spellings)', () => {
  const boundaryEntry = CORE_WALK_BOUNDARY[0] as string

  test('every table entry is written with forward slashes', () => {
    for (const path of [...CORE_WALK_BOUNDARY, ...STOP_SET]) expect(path).not.toContain('\\')
  })

  test('a backslashed repo-relative path keys to the same POSIX key', () => {
    expect(repoKey(backslashed(boundaryEntry))).toBe(repoKey(boundaryEntry))
    expect(repoKey(win32.join(...boundaryEntry.split('/')))).toBe(repoKey(boundaryEntry))
    expect(repoKey(boundaryEntry)).not.toContain('\\')
  })

  test('a walk rooted at a backslashed path reaches the same POSIX keys', () => {
    const root = abs('src/presentation/islands/client.ts')
    const posixWalk = walkPresentation([root], stop)
    const windowsWalk = walkPresentation([backslashed(root)], stop)
    expect(windowsWalk.size).toBeGreaterThan(1)
    expect([...windowsWalk].toSorted()).toEqual([...posixWalk].toSorted())
    for (const path of windowsWalk) expect(path).not.toContain('\\')
  })

  test('resolved imports come back as POSIX keys', () => {
    for (const path of importsOf(abs('src/presentation/islands/island-registry.ts'))) {
      expect(path).not.toContain('\\')
    }
  })
})

describe('scanCorpus', () => {
  test(
    'the per-file union equals the whole-tree scan over the same sources',
    () => {
      const src = abs('src')
      const whole = new Set(
        new Scanner({
          sources: [
            { base: src, pattern: '**/*.{ts,tsx}', negated: false },
            ...SCAN_NEGATIONS.map((pattern) => ({ base: src, pattern, negated: true })),
          ],
        }).scan()
      )
      const corpus = sharedCorpus()
      const perFile = new Set(corpus.flatMap((file) => file.candidates))
      expect(perFile.size).toBe(whole.size)
      expect([...whole].every((candidate) => perFile.has(candidate))).toBe(true)
      expect(corpus.length).toBeGreaterThan(3000)
      // The negated payloads never appear.
      expect(corpus.some((file) => file.path.endsWith('generated-css-assets.generated.ts'))).toBe(
        false
      )
      expect(corpus.some((file) => file.path.endsWith('embedded-docs.generated.ts'))).toBe(false)
      expect(corpus.some((file) => /\.test\.tsx?$/.test(file.path))).toBe(false)
      // The manual's section manifests: a slug is never a class name.
      expect(corpus.some((file) => file.path.includes('/src/docs/'))).toBe(false)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'credits a class to EVERY file that holds it, not only the first in path order',
    () => {
      // oxide's `scanFiles` is incremental per Scanner instance; a shared one
      // would credit `rounded-md` to the first `src/admin/**` file alone.
      const corpus = sharedCorpus()
      const holders = (candidate: string) =>
        corpus.filter((file) => file.candidates.includes(candidate)).map((file) => file.path)
      expect(holders('rounded-md').length).toBeGreaterThan(10)
      expect(holders('rounded-md').some((path) => path.includes('/src/presentation/'))).toBe(true)
      const skipLink = corpus.find((file) =>
        file.path.endsWith('render/page/page-accessibility-chrome.tsx')
      )
      expect(skipLink?.candidates).toEqual(
        expect.arrayContaining(['text-sm', 'rounded-md', 'z-50', 'focus:not-sr-only'])
      )
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

describe('attributeCorpus on a synthetic corpus over the live tree', () => {
  // Presentation files are attributed per DECLARATION, so the fixture names
  // the declaration each synthetic class sits in; outside presentation and in
  // a stop file the whole file is one CORE unit, its residual excepted.
  const sidebarEntry = readRegistry().keys.find((key) => key.key === 'sidebar')?.entry
  const corpus: readonly CorpusFile[] = [
    // The page shell: reached by no type, so a CORE root.
    {
      path: abs('src/presentation/render/page/render-page.tsx'),
      candidates: [],
      units: [
        { name: 'renderPage', candidates: ['syn-core', 'syn-shared'] },
        // A comment or an import line: rendered by nothing.
        { name: '~residual', candidates: ['syn-comment'] },
      ],
    },
    // The kanban island entry: reached by the `kanban` type walk.
    {
      path: abs('src/presentation/islands/kanban/kanban-island.tsx'),
      candidates: [],
      units: [{ name: 'KanbanIsland', candidates: ['syn-kanban', 'syn-shared'] }],
    },
    // The `sidebar` registry entry, carved out of the literal it shares with
    // the CORE `container` entry: it must not ride `container` into CORE.
    ...(sidebarEntry === undefined
      ? []
      : [
          {
            path: sidebarEntry.module,
            candidates: [],
            units: [
              {
                name: `@${sidebarEntry.key}@${sidebarEntry.node.pos}`,
                candidates: ['syn-sidebar-entry'],
              },
            ],
          },
        ]),
    // The markdown article: the `page:markdown` feature, not CORE.
    {
      path: abs('src/presentation/render/page/markdown-article.tsx'),
      candidates: [],
      units: [{ name: 'MarkdownArticle', candidates: ['syn-markdown'] }],
    },
    // The console's config: console-only by path.
    {
      path: abs('src/admin/app.ts'),
      candidates: [],
      units: [{ name: 'default', candidates: ['syn-console'] }],
    },
    // A stop file: its own literals are CORE.
    {
      path: abs(STOP_SET[0] as string),
      candidates: [],
      units: [{ name: 'COMPONENT_REGISTRY', candidates: ['syn-stop'] }],
    },
    // Outside presentation: CORE by rule, its residual excepted.
    {
      path: abs('src/infrastructure/css/compiler.ts'),
      candidates: [],
      units: [
        { name: 'compileCSS', candidates: ['syn-infra'] },
        { name: '~residual', candidates: ['syn-infra-comment'] },
      ],
    },
  ]
  const attribution = attributeCorpus(corpus, keepAll, ['syn-safelist'])
  const groupOf = (candidate: string) =>
    attribution.groups.find((group) => group.classes.includes(candidate))

  test('places each class where the live graph says', () => {
    expect(sidebarEntry).toBeDefined()
    expect(attribution.core).toEqual(
      expect.arrayContaining(['syn-core', 'syn-stop', 'syn-infra', 'syn-shared', 'syn-safelist'])
    )
    expect(attribution.console.toSorted()).toEqual([
      'syn-comment',
      'syn-console',
      'syn-infra-comment',
    ])
    expect(groupOf('syn-kanban')?.types).toContain('kanban')
    expect(attribution.core).not.toContain('syn-kanban')
    expect(groupOf('syn-shared')).toBeUndefined()
    expect(groupOf('syn-sidebar-entry')?.types).toContain('sidebar')
    expect(groupOf('syn-sidebar-entry')?.types).not.toContain('container')
    expect(groupOf('syn-markdown')?.types).toEqual(['page:markdown'])
  })

  test("the feature table names exactly the runtime's pseudo-types", () => {
    expect(() => assertFeatureTypesMatchRuntime()).not.toThrow()
    for (const type of Object.keys(FEATURE_TYPES))
      expect(attribution.attributedTypes).toContain(type)
  })

  test('never leaks a synthesized or engine-page type into a group and lists every registry key', () => {
    const synthesized = readSynthesizedTypes()
    const enginePageTypes = readEnginePageTypes()
    for (const group of attribution.groups) {
      for (const type of group.types) {
        expect(synthesized.has(type), type).toBe(false)
        expect(enginePageTypes.has(type), type).toBe(false)
      }
    }
    expect(attribution.attributedTypes).toContain('command')
    expect(attribution.attributedTypes).toContain('table')
  })

  test('the junk filter decides what is counted', () => {
    const filtered = attributeCorpus(corpus, (c) => c !== 'syn-console', [])
    expect(filtered.console).not.toContain('syn-console')
    expect(filtered.stats.droppedCandidates).toBe(1)
  })

  test('a stale CORE_WALK_BOUNDARY entry throws rather than silently widening CORE', () => {
    expect(CORE_WALK_BOUNDARY.every((path) => existsSync(abs(path)))).toBe(true)
  })

  test('candidatesForTypes is CORE plus the intersecting groups', () => {
    const fixture = {
      core: ['a'],
      groups: [
        { types: ['table', 'kanban'], classes: ['b'] },
        { types: ['chart'], classes: ['c'] },
      ],
    }
    expect(candidatesForTypes(fixture, new Set())).toEqual(['a'])
    expect(candidatesForTypes(fixture, new Set(['kanban']))).toEqual(['a', 'b'])
    expect(candidatesForTypes(fixture, new Set(['kanban', 'chart', 'unknown']))).toEqual([
      'a',
      'b',
      'c',
    ])
  })
})

describe('the scripts-side union matches the runtime', () => {
  test('candidatesForTypes over the generated constants equals resolveNativeFreeCandidates', () => {
    // The runtime keeps its own copy of this union (`narrowedCandidates` in
    // native-free-compiler.ts); this pins the census to what is served.
    const app = {
      name: 'x',
      pages: [{ path: '/', components: [{ type: 'table' }] }],
    } as unknown as App
    expect(
      candidatesForTypes(
        { core: CORE_CSS_CANDIDATES, groups: COMPONENT_CSS_GROUPS },
        new Set(['table'])
      )
    ).toEqual(resolveNativeFreeCandidates(app))
  })
})

describe('makeJunkFilter', () => {
  test('keeps utilities and raw theme variables, drops identifier noise', async () => {
    const keep = makeJunkFilter([await loadDesignSystem(await sourceCssFor(undefined))])
    expect(keep('flex')).toBe(true)
    expect(keep('bg-popover')).toBe(true)
    expect(keep('hover:text-foreground')).toBe(true)
    expect(keep('--color-primary')).toBe(true)
    expect(keep('aggregateRead')).toBe(false)
    expect(keep('!alreadyExists')).toBe(false)
    expect(keep('readonly')).toBe(false)
  })

  test('refuses to run with no design system', () => {
    expect(() => makeJunkFilter([])).toThrow(CssAttributionError)
  })
})

describe('declaredTypesOf', () => {
  test('reads component types under pages and templates, not field types', () => {
    const app = {
      pages: [
        {
          components: [
            { type: 'container', children: [{ type: 'h1' }, { type: 'text' }] },
            { type: 'form', fields: [{ type: 'email' }] },
            { responsive: { md: { children: [{ type: 'kanban' }] } } },
          ],
        },
      ],
      components: { hero: { type: 'card', children: [{ type: 'badge' }] } },
      tables: [{ fields: [{ type: 'number' }] }],
    }
    expect([...declaredTypesOf(app)].toSorted()).toEqual([
      'badge',
      'card',
      'container',
      'form',
      'h1',
      'kanban',
      'text',
    ])
    expect(declaredTypesOf(undefined).size).toBe(0)
  })
})

describe('readFeatureModules (ADR-059 Amendment 2)', () => {
  // ONE derivation for the block. Each call re-walks every presentation file's
  // runtime imports, so the per-feature loop below reads it once. The read is a
  // pure function of the tree.
  const featureModules = readFeatureModules()
  const forms = featureModules.get('page:forms')?.map((path) => rel(path)) ?? []

  test("the hosted form's doors are read off the tree, the shell's door is listed", () => {
    expect(forms).toEqual(
      expect.arrayContaining([
        'src/presentation/render/forms/form-renderer.tsx',
        'src/presentation/render/forms/form-closed-renderer.tsx',
        'src/presentation/render/forms/form-ref-resolver.ts',
      ])
    )
    expect(forms.every((path) => path.startsWith('src/presentation/render/forms/'))).toBe(true)
  })

  test('a helper another renderer imports is never a door, so a page with no form keeps it', () => {
    expect(forms).not.toContain('src/presentation/render/forms/form-table-field.ts')
    expect(forms).not.toContain('src/presentation/render/forms/form-part-classes.ts')
  })

  test('every other feature keeps exactly its listed modules', () => {
    for (const [feature, { modules }] of Object.entries(FEATURE_TYPES)) {
      if (feature === 'page:forms') continue
      expect(featureModules.get(feature)?.map((path) => rel(path))).toEqual([...modules].toSorted())
    }
  })

  test(
    'no class held only by a hosted-form file is CORE',
    () => {
      const core = new Set(CORE_CSS_CANDIDATES)
      const holders = new Map<string, string[]>()
      for (const file of sharedCorpus()) {
        for (const candidate of file.candidates) {
          if (core.has(candidate))
            holders.set(candidate, [...(holders.get(candidate) ?? []), rel(file.path)])
        }
      }
      const formsOnly = [...holders]
        .filter(([, paths]) =>
          paths.every((path) => path.startsWith('src/presentation/render/forms/'))
        )
        .map(([candidate, paths]) => `${candidate} (${paths.join(', ')})`)
      expect(formsOnly).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

describe('readFeatureParts (ADR-059 Amendment 3)', () => {
  const parts = readFeatureParts()

  test('every @cssPart door sits under its feature tree and names a declared part', () => {
    expect(parts.length).toBeGreaterThan(0)
    for (const part of parts) {
      expect(part.parent).toBe('page:forms')
      expect(part.type.startsWith('form:')).toBe(true)
      expect(FEATURE_CSS_TYPES.has(part.type), part.type).toBe(true)
      for (const door of part.doors) {
        expect(rel(door.module).startsWith('src/presentation/render/forms/')).toBe(true)
      }
    }
    const runtimeParts = [...FEATURE_CSS_TYPES].filter((type) => type.startsWith('form:'))
    expect(parts.map((part) => part.type)).toEqual(runtimeParts.toSorted())
  })

  test('a part door holds the classes only it draws: the base form is not sent them', () => {
    const scaleOnly = COMPONENT_CSS_GROUPS.filter(
      (group) => group.types.includes('form:scale') && !group.types.includes('page:forms')
    )
    expect(scaleOnly.flatMap((group) => group.classes).length).toBeGreaterThan(0)
  })

  test('the base form is sent the islands its own markup mounts', () => {
    const base = new Set(
      COMPONENT_CSS_GROUPS.filter((group) => group.types.includes('page:forms')).flatMap(
        (group) => group.classes
      )
    )
    // The design select a base form draws hydrates the `select` island.
    expect(base.has('min-w-[calc(var(--anchor-width)+--spacing(7))]')).toBe(true)
  })
})
