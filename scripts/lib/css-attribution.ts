/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * CSS attribution: which component TYPES need which Tailwind classes.
 *
 * The native-free compiler inside the binary is candidate-driven, and until
 * issue #199 every app was served the stylesheet of EVERY candidate the source
 * tree holds — 349,833 bytes for a page with one heading. This module computes
 * the map that lets the runtime compile only what an app declares:
 *
 *   - CORE      — classes a page needs whatever components it declares: the
 *                 page shell, the toast/dialog runtime, the synthesized
 *                 `command` palette and `favorites-button`, the types the
 *                 engine's own pages place (default home, not found, error),
 *                 every class a declaration reached by no component type
 *                 holds, and every class of a file outside `src/presentation/`.
 *   - CONSOLE   — classes only the operator console authors (`src/admin/**`,
 *                 `islands/admin/**`, the generated preset), and classes found
 *                 only in text no renderer emits (comments, import lines, an
 *                 entry an object spread overwrites). The console is served
 *                 the whole set anyway; keeping these out of CORE is what makes
 *                 a text-only app small.
 *   - GROUPS    — every other class, keyed by the exact set of types whose
 *                 renderer or island reaches the declaration that holds it (a
 *                 SIGNATURE). Page features the config switches on outside any
 *                 component list (`FEATURE_TYPES`: markdown pages, the consent
 *                 banner, presence) are pseudo-types here. A class reached by `table` and `kanban` sits in
 *                 the `{kanban, table}` group once; the runtime unions the
 *                 groups whose types intersect the app's declared types.
 *
 * Attribution unit: the LEAF MODULE. `COMPONENT_REGISTRY` is spreads of
 * spreads over forty start modules; a key whose value is an imported
 * identifier is attributed to the module that exports it, and a key declared
 * inline is attributed to the module declaring it — so the module's own
 * literals belong to every key it holds, which is the one over-approximation
 * accepted here (measured small: the 34-type SSR group is ~150 classes).
 *
 * Attribution walk ([internal ref] D3): per top-level DECLARATION, through
 * `./css-attribution-symbols.ts` — a registry entry is carved out of the
 * literal declaring it, and a reference reaches only the declaration it names.
 * The module walk below (`importsOf` / `walkPresentation`) is the coarser
 * model it replaced, kept as an exported utility and for its tests.
 *
 * Module walk: `Bun.Transpiler.scanImports` over static AND dynamic imports (islands
 * lazy-load their panels), resolved through the `@/` alias, confined to
 * `src/presentation/` and stopped at the five hubs that reach everything —
 * the registry, the dispatcher, the island registry, the island client and
 * the view-type island map. Type-only imports are elided by the transpiler,
 * which is what a CSS walk wants: a type carries no class.
 *
 * Why `scanImports` and not `Bun.build` metafile: 0.3 ms a file against 7 ms
 * an entry, and a bundler cannot stop at a node.
 *
 * Templates are NOT scanned: the YAML ones never were, and `app.ts` templates
 * author only `className` / `classes`, which `collectAppCandidates` reads at
 * runtime. The docs and skills payloads are negated: they render as HTML
 * nowhere in this binary.
 */

import { readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { Scanner } from '@tailwindcss/oxide'
import ts from 'typescript'
import { fail, type ComponentCssGroup } from './css-attribution-compile'
import {
  assertFeatureTypesMatchRuntime,
  loaderConstsOf,
  PRESENTATION,
  readEnginePageTypes,
  readFeatureModules,
  readFeatureParts,
  readIslandLoaders,
  readRegistry,
  readSynthesizedTypes,
  rel,
  repoKey,
  SRC,
  type FeaturePart,
  type IslandLoader,
} from './css-attribution-registry'
import {
  carvedName,
  dependenciesOf,
  indexUnits,
  moduleSymbols,
  parseFile,
  RESIDUAL,
  resolveImport,
  unitCandidates,
  unitKey,
  walkSymbols,
  WHOLE,
  type CarvedEntry,
  type SymbolRef,
  type UnitIndex,
} from './css-attribution-symbols'
import {
  CONSOLE_ISLANDS,
  CONSOLE_PATH_PREFIXES,
  CORE_WALK_BOUNDARY,
  FEATURE_DOORS,
  FEATURE_TYPES,
  ISLANDS_BY_TYPE,
  PAGE_LEVEL_ISLANDS,
  STOP_SET,
} from './css-attribution-tables'
import { toPosixPath } from './posix-path'

export {
  CONSOLE_ISLANDS,
  CORE_WALK_BOUNDARY,
  FEATURE_TYPES,
  ISLANDS_BY_TYPE,
  PAGE_LEVEL_ISLANDS,
  STOP_SET,
} from './css-attribution-tables'
export * from './css-attribution-compile'
export * from './css-attribution-registry'

// Path keys and the registry readers live in `./css-attribution-registry.ts`.

// =============================================================================
// Corpus — the per-file candidate scan
// =============================================================================

/**
 * Negated from the `src` scan root. Each is derived data inside `src`, never
 * markup the binary renders, and each would widen the candidate set with its
 * own identifiers: the generator's own output (a self-amplifying loop that
 * once reached 404 MB), the embedded `declare module 'sovrium'` text, the
 * default design's flat view (a duplicate of the generated theme layer, which
 * stays scanned), the `sovrium library` catalogue (copied into an author's
 * config, where `collectAppCandidates` finds it), the in-binary manual and
 * Agent Skills payloads (markdown rendered by nothing here), the manual's
 * section manifests (`src/docs/`: slugs, titles and descriptions, never a class
 * name, yet a new slug such as `grid` or `hidden` once staled the generated
 * file as a "candidate"), a booted
 * preview's data directory, the console's Claude Design reference (export
 * data and a prototype, never rendered by the binary), and the co-located unit tests.
 */
export const SCAN_NEGATIONS: readonly string[] = [
  'infrastructure/css/generated-css-assets.generated.ts',
  'infrastructure/assets/embedded-config-types.generated.ts',
  'infrastructure/assets/embedded-docs.generated.ts',
  'infrastructure/assets/embedded-docs-behaviour.generated.ts',
  'infrastructure/assets/embedded-skills.generated.ts',
  'domain/models/app/design/default-design.generated.ts',
  'library/**',
  'docs/**',
  'admin/design/**',
  '**/.sovrium/**',
  '**/.sovrium-wt/**',
  '**/*.test.ts',
  '**/*.test.tsx',
]

export interface CorpusFile {
  /** Absolute path. */
  readonly path: string
  /** Every class-shaped token oxide extracts from this file (over-extraction included). */
  readonly candidates: readonly string[]
  /**
   * The file's units, when the caller supplies them (a test fixture). Absent,
   * a presentation file is split by `unitCandidates` from its own source.
   */
  readonly units?: readonly { readonly name: string; readonly candidates: readonly string[] }[]
}

/** The oxide scan of `src`, one entry per file, in path order. */
export const scanCorpus = (): readonly CorpusFile[] => {
  const globbed = new Scanner({
    sources: [
      { base: SRC, pattern: '**/*.{ts,tsx}', negated: false },
      ...SCAN_NEGATIONS.map((pattern) => ({ base: SRC, pattern, negated: true })),
    ],
  })
  // `files` is the list the glob scan resolved (gitignore honoured); scanning
  // each by content gives the same union (proved by the unit test) with the
  // provenance a whole-tree `scan()` throws away.
  //
  // One Scanner PER FILE, never one shared: oxide's `scanFiles` is incremental
  // and returns only candidates that instance has not returned before, so a
  // shared instance credits each class to the first file in path order that
  // holds it (`src/admin/**` sorts first, which once put `rounded-md` and
  // `text-md` in the console-only set and served a text-only page no rule for
  // its skip link). The union is identical either way; the PROVENANCE is not.
  const files = [...globbed.files].map(toPosixPath).toSorted()
  return files.map((path) => ({
    path,
    candidates: new Scanner({ sources: [] }).scanFiles([
      { content: readFileSync(path, 'utf8'), extension: extname(path).slice(1) },
    ]),
  }))
}

// =============================================================================
// The import walk
// =============================================================================

const transpilers = {
  ts: new Bun.Transpiler({ loader: 'ts' }),
  tsx: new Bun.Transpiler({ loader: 'tsx' }),
}
const importsCache = new Map<string, readonly string[]>()

/**
 * The two stop files that EXPORT loaders: a module importing a named loader
 * from one of them (`loadRichTextCellEditor` from the island registry, a
 * `*Lazy` from the view-type map) reaches that loader's target, not the whole
 * registry — so the import is replaced by the targets it names.
 */
const LOADER_HUBS: readonly string[] = [
  'src/presentation/islands/island-registry.ts',
  'src/presentation/islands/view-type-islands.ts',
]

const namedLoaderTargets = (importer: string, hub: string): readonly string[] => {
  const loaders = loaderConstsOf(parseFile(hub))
  const targets: string[] = []
  for (const statement of parseFile(importer).statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) {
      continue
    }
    if (resolveImport(importer, statement.moduleSpecifier.text) !== hub) continue
    const named = statement.importClause?.namedBindings
    if (named === undefined || !ts.isNamedImports(named)) continue
    for (const element of named.elements) {
      const target = loaders.get((element.propertyName ?? element.name).text)
      if (target !== undefined) targets.push(target)
    }
  }
  return targets
}

/** The modules a file imports, statically or dynamically, resolved and inside the repo. */
export const importsOf = (path: string): readonly string[] => {
  const cached = importsCache.get(path)
  if (cached) return cached
  const loader = path.endsWith('.tsx') ? transpilers.tsx : transpilers.ts
  const hubs = new Set(LOADER_HUBS.map((path) => repoKey(path)))
  const resolved = loader.scanImports(readFileSync(path, 'utf8')).flatMap(({ path: specifier }) => {
    const target = resolveImport(path, specifier)
    if (target === undefined) return []
    return hubs.has(target) ? [target, ...namedLoaderTargets(path, target)] : [target]
  })
  importsCache.set(path, resolved)
  return resolved
}

/** A walkable presentation module: under `src/presentation/`, not a `.d.ts`, not a test. */
export const isPresentationModule = (path: string): boolean =>
  path.startsWith(`${PRESENTATION}/`) &&
  !path.endsWith('.d.ts') &&
  !/\.test\.tsx?$/.test(basename(path))

/**
 * Every presentation module reachable from `roots` without crossing a stop
 * file or leaving `src/presentation/`. Roots are included when they qualify.
 */
export const walkPresentation = (
  roots: readonly string[],
  stop: ReadonlySet<string>
): ReadonlySet<string> => {
  const reached = new Set<string>()
  const queue = roots
    .map(toPosixPath)
    .filter((root) => isPresentationModule(root) && !stop.has(root))
  for (const next of queue) reached.add(next)
  while (queue.length > 0) {
    const current = queue.pop() as string
    for (const target of importsOf(current)) {
      if (reached.has(target) || stop.has(target) || !isPresentationModule(target)) continue
      reached.add(target)
      queue.push(target)
    }
  }
  return reached
}

// =============================================================================
// Attribution
// =============================================================================

const CORE = 'CORE'
const CONSOLE = 'CONSOLE'

export interface Attribution {
  readonly core: readonly string[]
  readonly console: readonly string[]
  readonly groups: readonly ComponentCssGroup[]
  /** Every registry key, synthesized ones included. */
  readonly attributedTypes: readonly string[]
  readonly stats: {
    readonly corpusFiles: number
    readonly presentationFiles: number
    readonly typeReachedFiles: number
    readonly coreFiles: number
    readonly consoleFiles: number
    readonly keptCandidates: number
    readonly droppedCandidates: number
  }
}

const underConsolePrefix = (path: string): boolean =>
  CONSOLE_PATH_PREFIXES.some((prefix) => rel(path).startsWith(prefix))

/** Assert the three island hand tables partition `ISLANDS` exactly. */
export const assertIslandTablesPartition = (
  loaders: readonly IslandLoader[],
  registryKeys: ReadonlySet<string>
): void => {
  const islandKeys = new Set(loaders.map((loader) => loader.key))
  const claimedBy = new Map<string, string>()
  const claim = (key: string, table: string): void => {
    if (!islandKeys.has(key)) fail(`${table} names '${key}', which is not an ISLANDS key`)
    const previous = claimedBy.get(key)
    if (previous !== undefined && previous !== table) {
      fail(`ISLANDS key '${key}' is claimed by both ${previous} and ${table}`)
    }
    claimedBy.set(key, table)
  }
  for (const [type, keys] of Object.entries(ISLANDS_BY_TYPE)) {
    if (!registryKeys.has(type)) fail(`ISLANDS_BY_TYPE names '${type}', not a registry key`)
    for (const key of keys) claim(key, 'ISLANDS_BY_TYPE')
  }
  for (const key of PAGE_LEVEL_ISLANDS) claim(key, 'PAGE_LEVEL_ISLANDS')
  for (const { islands } of Object.values(FEATURE_TYPES)) {
    for (const key of islands) claim(key, 'FEATURE_TYPES')
  }
  for (const key of CONSOLE_ISLANDS) claim(key, 'CONSOLE_ISLANDS')
  const unclaimed = [...islandKeys].filter((key) => !claimedBy.has(key)).toSorted()
  if (unclaimed.length > 0) {
    fail(
      `ISLANDS key(s) claimed by no table: ${unclaimed.join(', ')} — add each to ISLANDS_BY_TYPE, PAGE_LEVEL_ISLANDS, FEATURE_TYPES or CONSOLE_ISLANDS`
    )
  }
}

/** Every unit of `module`. */
const whole = (module: string): SymbolRef => ({ module, name: WHOLE })

/** Classes found only in text no renderer emits (comments, imports, dead entries). */
const UNRENDERED = 'UNRENDERED'

/** One attributed unit: a declaration of a presentation module, or a whole file elsewhere. */
interface AttributedUnit {
  readonly key: string
  readonly path: string
  readonly ref?: SymbolRef
  readonly candidates: readonly string[]
}

/**
 * Attribute every kept candidate to CORE, CONSOLE or one type-signature group.
 *
 * `keep` is the junk filter (parseable under some design, or a raw `--*`
 * token); `extraCore` are classes with no file provenance (the arbitrary-var
 * safelist) that join CORE.
 *
 * Presentation modules are attributed per top-level DECLARATION through the
 * symbol walk (`./css-attribution-symbols.ts`, [internal ref] D3); every other file
 * (domain, application, infrastructure, the stop files) stays whole and CORE.
 * A class found only in a module's residual (comments, import lines, an entry
 * an object spread overwrites) is served to the console alone.
 */
export const attributeCorpus = (
  corpus: readonly CorpusFile[],
  keep: (candidate: string) => boolean,
  extraCore: readonly string[]
): Attribution => {
  const { keys: registry, containerModules, entries } = readRegistry()
  const registryKeys = new Set(registry.map((entry) => entry.key))
  const synthesized = readSynthesizedTypes()
  for (const type of synthesized) {
    if (!registryKeys.has(type)) fail(`synthesized type '${type}' is not a registry key`)
  }
  const enginePageTypes = readEnginePageTypes(registryKeys)
  const loaders = readIslandLoaders()
  assertIslandTablesPartition(loaders, registryKeys)
  const islandTarget = new Map(loaders.map((loader) => [loader.key, loader.target] as const))
  const stop = new Set([...STOP_SET.map((path) => repoKey(path)), ...containerModules])
  const parts = readFeatureParts()
  assertFeatureTypesMatchRuntime(parts)
  // Each feature's modules: its table row plus the doors read off the tree
  // (`FEATURE_DOORS`), all absolute keys.
  const featureModules = readFeatureModules()
  const boundary = [
    ...CORE_WALK_BOUNDARY.map((path) => repoKey(path)),
    ...[...featureModules.values()].flat(),
  ]
  const coreStop = new Set([...stop, ...boundary])
  const index = indexUnits(entries)
  const hubLoaders = new Map(
    LOADER_HUBS.map((path) => [repoKey(path), loaderConstsOf(parseFile(repoKey(path)))] as const)
  )
  const expand = (ref: SymbolRef): readonly SymbolRef[] => {
    const target = hubLoaders.get(ref.module)?.get(ref.name)
    return target === undefined ? [] : [{ module: target, name: WHOLE }]
  }
  const walk = (
    roots: readonly SymbolRef[],
    stopSet: ReadonlySet<string>,
    stopUnits?: ReadonlySet<string>
  ) =>
    walkSymbols(roots, {
      index,
      walkable: (module) => isPresentationModule(module) && !stopSet.has(module),
      resolvable: isPresentationModule,
      expand,
      ...(stopUnits === undefined ? {} : { stopUnits }),
    })
  // The doors of each parent feature, by unit key.
  const partDoorsOf = (feature: string): ReadonlySet<string> =>
    new Set(parts.filter((part) => part.parent === feature).flatMap(doorKeys))

  const marks = new Map<string, Set<string>>()
  const mark = (units: Iterable<string>, label: string): void => {
    for (const unit of units) {
      const set = marks.get(unit) ?? new Set<string>()
      set.add(label)
      marks.set(unit, set)
    }
  }
  const targetsOf = (keys: readonly string[]): readonly string[] =>
    keys.map((key) => islandTarget.get(key) ?? fail(`no island target for '${key}'`))

  // 1. Type walks — from the registry ENTRY (carved out of the literal that
  //    declares it, so `container` no longer carries the `sidebar` renderer
  //    sharing its module) plus the islands the type mounts. A synthesized or
  //    engine-page type is marked CORE and walks with the CORE boundary.
  const live = new Set(registry.map((entry) => entry.entry.node))
  for (const { key, leafModule, entry } of registry) {
    if (stop.has(leafModule)) {
      fail(`registry key '${key}' resolves to the stop file ${rel(leafModule)} — no leaf module`)
    }
    const symbols = moduleSymbols(entry.module)
    const roots = [
      { module: entry.module, name: carvedName(entry) },
      ...dependenciesOfEntry(symbols, entry, index.carved),
      ...targetsOf(ISLANDS_BY_TYPE[key] ?? []).map(whole),
    ]
    const core = synthesized.has(key) || enginePageTypes.has(key)
    mark(walk(roots, core ? coreStop : stop), core ? CORE : key)
  }
  for (const entry of entries) {
    if (!live.has(entry.node))
      mark([unitKey({ module: entry.module, name: carvedName(entry) })], UNRENDERED)
  }
  // 2. Page features → their pseudo-type, walked like a type from the feature's
  //    module(s) and island(s). Page-level islands → CORE; console islands and
  //    console paths → CONSOLE.
  for (const [feature, { islands }] of Object.entries(FEATURE_TYPES)) {
    if (registryKeys.has(feature)) fail(`feature type '${feature}' collides with a registry key`)
    const own = new Set(featureModules.get(feature) ?? [])
    const roots = [...own, ...targetsOf(islands)].map(whole)
    // A feature walk does not enter ANOTHER feature's module or a one-type
    // resolver: the invalid signing-link page renders through the page shell,
    // and reaching the markdown article from there would not mean it draws one.
    const featureStop = new Set([...coreStop].filter((module) => !own.has(module)))
    const doors = partDoorsOf(feature)
    // A feature read off the tree also mounts the islands its own markup names
    // (`data-island="form-field"`): derived, so a new island in a hosted form
    // is served with the feature rather than with whichever type owns the key.
    const within = FEATURE_DOORS[feature]?.within
    const walkFeature = (from: readonly SymbolRef[], stopUnits?: ReadonlySet<string>) => {
      const reached = walk(from, featureStop, stopUnits)
      if (within === undefined) return reached
      const islands = islandsMountedBy(reached, repoKey(within), index.nodesOf)
      return new Set([...reached, ...walk(targetsOf(islands).map(whole), featureStop, stopUnits)])
    }
    if (doors.size === 0) {
      mark(walkFeature(roots), feature)
      continue
    }
    // A feature with parts ([internal ref] Amendment 3): the base walk stops at every
    // door; each part walks from its own doors and stops at the others'. A door
    // the whole feature walk no longer reaches is stale: the renderer stopped
    // calling it, and its part would be served for nothing.
    const reachable = walk(roots, featureStop)
    for (const part of parts.filter((row) => row.parent === feature)) {
      for (const door of part.doors) {
        if (index.nodesOf(door).length === 0) {
          fail(`@cssPart '${part.type}' door ${rel(door.module)}#${door.name} declares nothing`)
        }
        if (!reachable.has(unitKey(door))) {
          fail(
            `@cssPart '${part.type}' door ${rel(door.module)}#${door.name} is not drawn by ` +
              `'${feature}': its renderer no longer reaches it (a stale tag)`
          )
        }
      }
    }
    mark(walkFeature(roots, doors), feature)
    for (const part of parts.filter((row) => row.parent === feature)) {
      const mine = new Set(doorKeys(part))
      const others = new Set([...doors].filter((key) => !mine.has(key)))
      mark(walkFeature(part.doors, others), part.type)
    }
  }
  mark(walk(targetsOf(PAGE_LEVEL_ISLANDS).map(whole), stop), CORE)
  mark(walk(targetsOf(CONSOLE_ISLANDS).map(whole), stop), CONSOLE)

  // Every file is split into its declarations and its residual. Outside the
  // walked tree a declaration stays CORE (no `ref`: it is never a walk unit);
  // only the residual — comments, import lines — drops out of CORE.
  const units: AttributedUnit[] = corpus.flatMap((file): readonly AttributedUnit[] => {
    const walked = isPresentationModule(file.path) && !stop.has(file.path)
    const split =
      file.units?.map(({ name, candidates }) => ({
        ref: { module: file.path, name },
        candidates,
      })) ?? unitCandidates(file.path, file.candidates, index)
    return split.map(({ ref, candidates }) => ({
      key: unitKey(ref),
      path: file.path,
      ...(walked || ref.name === RESIDUAL ? { ref } : {}),
      candidates,
    }))
  })
  for (const unit of units) if (underConsolePrefix(unit.path)) mark([unit.key], CONSOLE)
  const isTypeLabel = (label: string): boolean =>
    label !== CORE && label !== CONSOLE && label !== UNRENDERED
  for (const path of boundary) {
    const typed = index
      .unitsOf(path)
      .some((ref) => [...(marks.get(unitKey(ref)) ?? [])].some(isTypeLabel))
    if (!typed) {
      fail(`CORE_WALK_BOUNDARY entry ${rel(path)} is reached by no component type — stale entry`)
    }
  }
  // 3. Every declaration reached by nothing is a CORE root: the page shell,
  //    the resolvers, the API routes — and what they reference is CORE too,
  //    even when a type also reaches it (a recipe the shell uses always ships).
  //    A root is CORE itself even where the walk may not enter its module.
  const coreRoots = units
    .filter((unit) => unit.ref !== undefined && unit.ref.name !== RESIDUAL && !marks.has(unit.key))
    .map((unit) => unit.ref as SymbolRef)
  mark(
    coreRoots.map((ref) => unitKey(ref)),
    CORE
  )
  mark(walk(coreRoots, coreStop), CORE)
  const marksOf = (unit: AttributedUnit): ReadonlySet<string> =>
    marks.get(unit.key) ??
    (unit.ref === undefined
      ? new Set([CORE])
      : unit.ref.name === RESIDUAL
        ? new Set([UNRENDERED])
        : fail(`unmarked unit ${rel(unit.key)}`))

  // 4. Per class: the union of the marks of every unit holding it.
  const classMarks = new Map<string, Set<string>>()
  let dropped = 0
  for (const unit of units) {
    const unitMarks = marksOf(unit)
    for (const candidate of unit.candidates) {
      if (!keep(candidate)) {
        dropped += 1
        continue
      }
      const set = classMarks.get(candidate) ?? new Set<string>()
      for (const label of unitMarks) set.add(label)
      classMarks.set(candidate, set)
    }
  }
  for (const candidate of extraCore) {
    const set = classMarks.get(candidate) ?? new Set<string>()
    set.add(CORE)
    classMarks.set(candidate, set)
  }

  const core: string[] = []
  const consoleOnly: string[] = []
  const groupsBySignature = new Map<string, { types: readonly string[]; classes: string[] }>()
  for (const [candidate, labels] of classMarks) {
    if (labels.has(CORE)) {
      core.push(candidate)
      continue
    }
    const types = [...labels].filter(isTypeLabel).toSorted()
    if (types.length === 0) {
      consoleOnly.push(candidate)
      continue
    }
    const signature = types.join('\u0000')
    const group = groupsBySignature.get(signature) ?? { types, classes: [] }
    group.classes.push(candidate)
    groupsBySignature.set(signature, group)
  }
  const groups = [...groupsBySignature.values()]
    .map((group) => ({ types: group.types, classes: group.classes.toSorted() }))
    .toSorted((a, b) => a.types.join(' ').localeCompare(b.types.join(' ')))
  for (const group of groups) {
    const leaked = group.types.filter((type) => synthesized.has(type))
    if (leaked.length > 0) fail(`synthesized type(s) ${leaked.join(', ')} outside CORE`)
    const enginePage = group.types.filter((type) => enginePageTypes.has(type))
    if (enginePage.length > 0) fail(`engine-page type(s) ${enginePage.join(', ')} outside CORE`)
  }

  const filesWith = (test: (labels: ReadonlySet<string>) => boolean): number =>
    new Set(units.filter((unit) => test(marksOf(unit))).map((unit) => unit.path)).size
  return {
    core: core.toSorted(),
    console: consoleOnly.toSorted(),
    groups,
    attributedTypes: [
      ...registryKeys,
      ...Object.keys(FEATURE_TYPES),
      ...parts.map((part) => part.type),
    ].toSorted(),
    stats: {
      corpusFiles: corpus.length,
      presentationFiles: corpus.filter((file) => isPresentationModule(file.path)).length,
      typeReachedFiles: filesWith((labels) => [...labels].some(isTypeLabel)),
      coreFiles: filesWith((labels) => labels.has(CORE)),
      consoleFiles: filesWith((labels) => labels.has(CONSOLE)),
      keptCandidates: classMarks.size,
      droppedCandidates: dropped,
    },
  }
}

/** A part's door declarations, by unit key. */
const doorKeys = (part: FeaturePart): readonly string[] => part.doors.map((door) => unitKey(door))

/** `data-island="key"` / `data-island={'key'}`, and any other `data-island=` value. */
const ISLAND_LITERAL = /data-island=(?:"([a-z0-9-]+)"|\{\s*'([a-z0-9-]+)'\s*\})/g
const ISLAND_ATTRIBUTE = /data-island=[^\]\s>]/g

/**
 * The island keys the markup of `reached` names. Under `within` (the feature's
 * own tree) every `data-island=` must be a literal key, or the derivation
 * could miss an island the feature mounts; elsewhere a computed key belongs to
 * the component type that owns that renderer and is skipped.
 */
const islandsMountedBy = (
  reached: ReadonlySet<string>,
  within: string,
  nodesOf: UnitIndex['nodesOf']
): readonly string[] => {
  const prefix = `${within.replace(/\/+$/, '')}/`
  const keys = new Set<string>()
  for (const key of reached) {
    const at = key.lastIndexOf('#')
    const ref = { module: key.slice(0, at), name: key.slice(at + 1) }
    const { sf } = moduleSymbols(ref.module)
    for (const node of nodesOf(ref)) {
      const text = node.getText(sf)
      const literals = [...text.matchAll(ISLAND_LITERAL)].map((m) => m[1] ?? m[2] ?? '')
      for (const literal of literals) keys.add(literal)
      const attributes = text.match(ISLAND_ATTRIBUTE)?.length ?? 0
      if (attributes > literals.length && ref.module.startsWith(prefix)) {
        fail(`${rel(ref.module)}#${ref.name} mounts an island whose key is not a literal`)
      }
    }
  }
  return [...keys].toSorted()
}

/** The units a registry entry's own node references (it may sit in a stop file). */
const dependenciesOfEntry = (
  symbols: ReturnType<typeof moduleSymbols>,
  entry: CarvedEntry,
  carved: ReadonlySet<ts.Node>
): readonly SymbolRef[] => dependenciesOf(symbols, [entry.node], carved, isPresentationModule)
