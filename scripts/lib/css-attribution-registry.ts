/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The readers of the CSS attribution (`./css-attribution.ts`): the path keys
 * every comparison uses, the `COMPONENT_REGISTRY` keys with the entry each one
 * is carved from, the synthesized, engine-page and feature type sets read from
 * their sources, and the `ISLANDS` loaders with the module each one imports.
 * Parsed, never imported: the registry and the island registry eagerly import
 * modules that touch `document` at load.
 */

import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import ts from 'typescript'
import { fail, REPO_ROOT } from './css-attribution-compile'
import { parseFile, resolveImport, type CarvedEntry } from './css-attribution-symbols'
import {
  ENGINE_PAGES_FILE,
  FEATURE_CSS_TYPES_FILE,
  FEATURE_DOORS,
  FEATURE_PARTS,
  FEATURE_TYPES,
  SYNTHESIZED_TYPES_FILE,
} from './css-attribution-tables'
import { toPosixPath } from './posix-path'
import { findConstInitializer, unwrapExpression } from './ts-ast-reader'

// -----------------------------------------------------------------------------
// Path keys — POSIX separators, always
// -----------------------------------------------------------------------------
//
// Every path this module compares — the walk's visited set, the stop set, the
// boundary, the registry's leaf modules, the island targets, the console
// prefixes — is a key, and a key has ONE spelling: forward slashes. On Windows
// `node:path` joins and resolves with `\` while TypeScript's `sf.fileName`
// and the tables in `css-attribution-tables.ts` carry `/`, so a mixed key set
// misses every lookup: `isPresentationModule` matched nothing, the walk reached
// nothing, and the stale-entry guard on `CORE_WALK_BOUNDARY` fired (the 0.39.0
// Windows binary build). So the root is normalised once, every join is
// `posix.join` over it, and the two producers outside this module's control
// (the import resolver and oxide's file list) are normalised where they enter.
// Windows' file APIs accept forward slashes, so the keys are also valid paths.

export const ROOT = toPosixPath(REPO_ROOT)
/** A repo-relative POSIX path (`src/presentation/...`) to its absolute POSIX key. */
export const repoKey = (relPath: string): string => posix.join(ROOT, toPosixPath(relPath))

export const SRC = repoKey('src')
export const PRESENTATION = posix.join(SRC, 'presentation')
const REGISTRY_DIR = posix.join(PRESENTATION, 'render', 'registry')
const ISLANDS_DIR = posix.join(PRESENTATION, 'islands')

export const rel = (path: string): string => posix.relative(ROOT, toPosixPath(path))

// =============================================================================
// Registry keys → leaf modules
// =============================================================================

export interface RegistryKey {
  readonly key: string
  /** Absolute path of the module the key's renderer is attributed to. */
  readonly leafModule: string
  /**
   * The registry entry itself — its property initializer (or the shorthand or
   * method node) inside the object literal that declares it — which the
   * symbol walk carves out of that literal and starts the key's walk from.
   */
  readonly entry: CarvedEntry
}

/** `import { a as b, c } from 'x'` / `import d from 'x'` → local name → module path. */
const importedBindings = (sf: ts.SourceFile): ReadonlyMap<string, string> => {
  const bindings = new Map<string, string>()
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier)) {
      continue
    }
    const target = resolveImport(sf.fileName, statement.moduleSpecifier.text)
    if (target === undefined) continue
    const clause = statement.importClause
    if (clause === undefined || clause.isTypeOnly) continue
    if (clause.name) bindings.set(clause.name.text, target)
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const element of clause.namedBindings.elements) {
        if (!element.isTypeOnly) bindings.set(element.name.text, target)
      }
    }
  }
  return bindings
}

/** The object literal a `const <name> = { … }` holds, through `as` / `satisfies`. */
const objectLiteralOf = (sf: ts.SourceFile, name: string): ts.ObjectLiteralExpression => {
  const initializer = findConstInitializer(sf, name)
  if (initializer === undefined) return fail(`const '${name}' not found in ${rel(sf.fileName)}`)
  const literal = unwrapExpression(initializer)
  if (!ts.isObjectLiteralExpression(literal)) {
    return fail(`const '${name}' in ${rel(sf.fileName)} is not an object literal`)
  }
  return literal
}

const keysOfLiteral = (
  sf: ts.SourceFile,
  literal: ts.ObjectLiteralExpression,
  depth: number
): readonly RegistryKey[] => {
  if (depth > 8) return fail(`registry spread nesting deeper than 8 at ${rel(sf.fileName)}`)
  const bindings = importedBindings(sf)
  return literal.properties.flatMap((property): readonly RegistryKey[] => {
    if (ts.isSpreadAssignment(property)) {
      const spread = unwrapExpression(property.expression)
      if (!ts.isIdentifier(spread)) return fail(`non-identifier spread in ${rel(sf.fileName)}`)
      const module = bindings.get(spread.text) ?? sf.fileName
      spreadModules.add(module)
      const target = parseFile(module)
      return keysOfLiteral(target, objectLiteralOf(target, spread.text), depth + 1)
    }
    const { name } = property
    if (name === undefined || !(ts.isIdentifier(name) || ts.isStringLiteralLike(name))) {
      return fail(`computed registry key in ${rel(sf.fileName)}`)
    }
    const key = name.text
    const module = toPosixPath(sf.fileName)
    if (ts.isPropertyAssignment(property)) {
      const value = unwrapExpression(property.initializer)
      const entry = { key, module, node: property.initializer }
      if (ts.isIdentifier(value)) {
        return [{ key, leafModule: bindings.get(value.text) ?? sf.fileName, entry }]
      }
      return [{ key, leafModule: sf.fileName, entry }]
    }
    const entry = { key, module, node: property }
    if (ts.isShorthandPropertyAssignment(property)) {
      return [{ key, leafModule: bindings.get(key) ?? sf.fileName, entry }]
    }
    return [{ key, leafModule: sf.fileName, entry }]
  })
}

export interface Registry {
  readonly keys: readonly RegistryKey[]
  /**
   * Modules visited only to resolve a spread and attributed no key of their
   * own (`island-components.tsx` is four spreads and nothing else). They reach
   * every module they spread, so a walk must not enter them: they join the
   * stop set, and their own literals (none, in practice) are CORE.
   */
  readonly containerModules: readonly string[]
  /** Every entry read, an overwritten duplicate key included: all are carved. */
  readonly entries: readonly CarvedEntry[]
}

const spreadModules = new Set<string>()

/** Every `COMPONENT_REGISTRY` key with the module its renderer is attributed to. */
export const readRegistry = (): Registry => {
  const registry = posix.join(REGISTRY_DIR, 'component-registry.ts')
  const sf = parseFile(registry)
  spreadModules.clear()
  // Object-spread semantics: a key declared twice (`accordion` is in the
  // structural AND the island-form module) is the LAST one at runtime.
  const byKey = new Map<string, RegistryKey>()
  const all = keysOfLiteral(sf, objectLiteralOf(sf, 'COMPONENT_REGISTRY'), 0)
  for (const entry of all) byKey.set(entry.key, entry)
  const keys = [...byKey.values()]
  if (keys.length < 80) return fail(`only ${keys.length} registry keys read; the spread walk broke`)
  const leaves = new Set(keys.map((entry) => entry.leafModule))
  const containerModules = [...spreadModules]
    .filter((module) => !leaves.has(module) && module !== registry)
    .toSorted()
  return { keys, containerModules, entries: all.map((key) => key.entry) }
}

/** A `const <name> = new Set([…string literals])` in `relPath`, read from its source. */
const readStringSet = (relPath: string, name: string): ReadonlySet<string> => {
  const sf = parseFile(repoKey(relPath))
  const initializer = findConstInitializer(sf, name)
  if (initializer === undefined) return fail(`${name} not found in ${relPath}`)
  const call = unwrapExpression(initializer)
  const [argument] = ts.isNewExpression(call) ? (call.arguments ?? []) : []
  if (argument === undefined || !ts.isArrayLiteralExpression(argument)) {
    return fail(`${name} is not \`new Set([…])\``)
  }
  const names = argument.elements.filter(ts.isStringLiteralLike).map((e) => e.text)
  if (names.length === 0) return fail(`${name} is empty`)
  return new Set(names)
}

/** The `SYNTHESIZED_COMPONENT_TYPES` set, read from its source. */
export const readSynthesizedTypes = (): ReadonlySet<string> =>
  readStringSet(SYNTHESIZED_TYPES_FILE, 'SYNTHESIZED_COMPONENT_TYPES')

/**
 * Assert {@link FEATURE_TYPES} names exactly the pseudo-types the runtime
 * declares (`FEATURE_CSS_TYPES`, read from its source): a feature the table
 * attributes but the runtime never declares would serve its classes to nobody.
 */
export const assertFeatureTypesMatchRuntime = (
  parts: readonly FeaturePart[] = readFeatureParts()
): void => {
  const runtime = readStringSet(FEATURE_CSS_TYPES_FILE, 'FEATURE_CSS_TYPES')
  const table = new Set([...Object.keys(FEATURE_TYPES), ...parts.map((part) => part.type)])
  const missing = [...table].filter((type) => !runtime.has(type))
  const extra = [...runtime].filter((type) => !table.has(type))
  if (missing.length > 0 || extra.length > 0) {
    fail(
      `FEATURE_TYPES + the @cssPart doors and ${FEATURE_CSS_TYPES_FILE} disagree — attributed ` +
        `only: ${missing.join(', ') || 'none'}; declared by the runtime only (a part whose ` +
        `door finds nothing): ${extra.join(', ') || 'none'}`
    )
  }
}

const transpilers = {
  ts: new Bun.Transpiler({ loader: 'ts' }),
  tsx: new Bun.Transpiler({ loader: 'tsx' }),
}

/**
 * The modules `path` loads at run time, resolved: static imports, re-exports
 * and `import()`. The transpiler elides type-only imports, which is what a
 * door wants: a type draws nothing.
 */
const runtimeImportsOf = (path: string): readonly string[] =>
  (path.endsWith('.tsx') ? transpilers.tsx : transpilers.ts)
    .scanImports(readFileSync(path, 'utf8'))
    .flatMap(({ path: specifier }) => resolveImport(path, specifier) ?? [])

/** A repo-relative directory prefix as an absolute key ending in `/`. */
const directoryKey = (prefix: string): string => `${repoKey(prefix).replace(/\/+$/, '')}/`

/** Every source module under `prefix`, tests, generated files and declarations excluded. */
const sourcesUnder = (prefix: string): readonly string[] =>
  [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: repoKey(prefix), absolute: true })]
    .map(toPosixPath)
    // A generated module embeds data, never an import of a renderer.
    .filter((path) => !/\.(test|generated)\.tsx?$/.test(path) && !path.endsWith('.d.ts'))

/**
 * The doors of one {@link FEATURE_DOORS} row: every module under `within` an
 * importer loads at run time, minus every module a presentation module outside
 * `within` ALSO loads. That second clause is what keeps the derivation on the
 * safe side: a helper the page shell or another renderer imports may be drawn
 * on a page with no form, so it stays walkable and its classes stay where the
 * walk puts them. Only the hand-listed {@link FEATURE_TYPES} modules (the
 * shell's own door, with its reason) cross that line.
 */
const doorsOf = (row: { readonly importers: readonly string[]; readonly within: string }) => {
  const target = directoryKey(row.within)
  const outside = (path: string): boolean => !path.startsWith(target)
  const reachedFrom = (paths: readonly string[]): ReadonlySet<string> =>
    new Set(
      paths
        .filter(outside)
        .flatMap(runtimeImportsOf)
        .filter((path) => !outside(path))
    )
  const entered = reachedFrom(row.importers.flatMap(sourcesUnder))
  const shared = reachedFrom(
    sourcesUnder('src/presentation').filter(
      (path) => !row.importers.some((prefix) => path.startsWith(directoryKey(prefix)))
    )
  )
  return [...entered].filter((path) => !shared.has(path))
}

/**
 * The modules of each {@link FEATURE_TYPES} entry: its listed modules plus the
 * doors {@link FEATURE_DOORS} derives, every one an absolute POSIX key. A
 * test importing a module never makes it a door. A door row that finds no
 * door throws: its importers moved, and the feature would silently go back to
 * CORE.
 */
export const readFeatureModules = (): ReadonlyMap<string, readonly string[]> => {
  const modules = new Map<string, Set<string>>(
    Object.entries(FEATURE_TYPES).map(([feature, { modules: listed }]) => [
      feature,
      new Set(listed.map((path) => repoKey(path))),
    ])
  )
  for (const [feature, row] of Object.entries(FEATURE_DOORS)) {
    const own =
      modules.get(feature) ?? fail(`FEATURE_DOORS names '${feature}', not a FEATURE_TYPES key`)
    const doors = doorsOf(row)
    if (doors.length === 0) {
      fail(`FEATURE_DOORS '${feature}' found no door under ${row.within}: its importers moved`)
    }
    for (const door of doors) own.add(door)
  }
  return new Map([...modules].map(([feature, set]) => [feature, [...set].toSorted()]))
}

/** One part of a feature: its pseudo-type, its parent feature, and its door declarations. */
export interface FeaturePart {
  readonly type: string
  readonly parent: string
  readonly doors: readonly { readonly module: string; readonly name: string }[]
}

const CSS_PART_TAG = 'cssPart'

/** The `@cssPart <type>` values on a top-level statement's JSDoc. */
const cssPartTagsOf = (statement: ts.Statement): readonly string[] =>
  ts
    .getJSDocTags(statement)
    .filter((tag) => tag.tagName.text === CSS_PART_TAG)
    .map((tag) => (ts.getTextOfJSDocComment(tag.comment) ?? '').trim().split(/\s+/)[0] ?? '')

/** The names a top-level statement declares, for a door. */
const declaredNamesOf = (statement: ts.Statement): readonly string[] => {
  if (ts.isFunctionDeclaration(statement) && statement.name) return [statement.name.text]
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((d) =>
      ts.isIdentifier(d.name) ? [d.name.text] : []
    )
  }
  return []
}

/**
 * Every {@link FEATURE_PARTS} part, read from the `@cssPart` tags under each
 * row's `within`. Throws on a tag whose type lacks the row's prefix, a tag on
 * a statement that declares no function or const, and a tag with no type: each
 * would put a door nobody serves in front of a subtree.
 */
export const readFeatureParts = (): readonly FeaturePart[] => {
  const parts = new Map<string, { parent: string; doors: { module: string; name: string }[] }>()
  for (const [parent, { within, prefix }] of Object.entries(FEATURE_PARTS)) {
    for (const path of sourcesUnder(within).toSorted()) {
      const sf = parseFile(path)
      if (!sf.text.includes(`@${CSS_PART_TAG}`)) continue
      for (const statement of sf.statements) {
        for (const type of cssPartTagsOf(statement)) {
          const line = sf.getLineAndCharacterOfPosition(statement.getStart(sf)).line + 1
          const where = `${rel(path)}:${line}`
          if (!type.startsWith(prefix) || type.length === prefix.length) {
            fail(`@${CSS_PART_TAG} '${type}' at ${where} does not name a '${prefix}<part>' type`)
          }
          const names = declaredNamesOf(statement)
          if (names.length !== 1) {
            fail(`@${CSS_PART_TAG} at ${where} must sit on one function or const declaration`)
          }
          const row = parts.get(type) ?? { parent, doors: [] }
          if (row.parent !== parent) fail(`@${CSS_PART_TAG} '${type}' names two parent features`)
          row.doors.push({ module: path, name: names[0] as string })
          parts.set(type, row)
        }
      }
    }
  }
  return [...parts]
    .map(([type, { parent, doors }]) => ({ type, parent, doors }))
    .toSorted((a, b) => a.type.localeCompare(b.type))
}

/**
 * The component types the engine's own pages (default home, not found, error)
 * place through the dispatcher: every `type: '<literal>'` property assignment
 * in {@link ENGINE_PAGES_FILE}, across every function in it.
 */
export const readEnginePageTypes = (registryKeys?: ReadonlySet<string>): ReadonlySet<string> => {
  const sf = parseFile(repoKey(ENGINE_PAGES_FILE))
  const types = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
      node.name.text === 'type' &&
      ts.isStringLiteralLike(node.initializer)
    ) {
      types.add(node.initializer.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  if (types.size < 3)
    return fail(`only ${types.size} engine-page type(s) read from ${ENGINE_PAGES_FILE}`)
  const keys = registryKeys ?? new Set(readRegistry().keys.map((entry) => entry.key))
  for (const type of types) {
    if (!keys.has(type)) fail(`engine-page type '${type}' is not a registry key`)
  }
  return types
}

// =============================================================================
// Island loaders → entry modules
// =============================================================================

export interface IslandLoader {
  readonly key: string
  /** Absolute path of the island's entry module. */
  readonly target: string
}

/** The string literal a `() => import('…')` arrow loads, or undefined. */
const dynamicImportTarget = (node: ts.Node, from: string): string | undefined => {
  const body = ts.isArrowFunction(node) ? unwrapExpression(node.body as ts.Expression) : node
  if (!ts.isCallExpression(body) || body.expression.kind !== ts.SyntaxKind.ImportKeyword) {
    return undefined
  }
  const [specifier] = body.arguments
  if (specifier === undefined || !ts.isStringLiteralLike(specifier)) return undefined
  return resolveImport(from, specifier.text)
}

/** `const loadX = () => import('…')` and `export const XLazy = lazy(() => import('…'))`. */
export const loaderConstsOf = (sf: ts.SourceFile): ReadonlyMap<string, string> => {
  const loaders = new Map<string, string>()
  for (const statement of sf.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) continue
      const init = unwrapExpression(declaration.initializer)
      const direct = dynamicImportTarget(init, sf.fileName)
      if (direct !== undefined) {
        loaders.set(declaration.name.text, direct)
        continue
      }
      if (ts.isCallExpression(init) && init.arguments[0] !== undefined) {
        const inner = dynamicImportTarget(unwrapExpression(init.arguments[0]), sf.fileName)
        if (inner !== undefined) loaders.set(declaration.name.text, inner)
      }
    }
  }
  return loaders
}

/**
 * Every `ISLANDS` key with the module its loader imports, parsed from the
 * three literal shapes the registry uses — `lazy(() => import('…'))`,
 * `lazy(loadX)` over a top-level `const loadX = () => import('…')`, and an
 * imported identifier (a `*Lazy` from `view-type-islands.ts`, or an eager
 * default import). Parsed, never imported: the registry eagerly imports an
 * island that touches `document` at module scope.
 */
export const readIslandLoaders = (): readonly IslandLoader[] => {
  const registryPath = posix.join(ISLANDS_DIR, 'island-registry.ts')
  const sf = parseFile(registryPath)
  const localLoaders = loaderConstsOf(sf)
  const bindings = importedBindings(sf)
  const resolveIdentifier = (name: string): string | undefined => {
    const local = localLoaders.get(name)
    if (local !== undefined) return local
    const module = bindings.get(name)
    if (module === undefined) return undefined
    // A default import of the island itself (eager), or a named export that
    // is itself a `lazy(() => import('…'))` in the exporting module.
    const exported = loaderConstsOf(parseFile(module)).get(name)
    return exported ?? module
  }
  const literal = objectLiteralOf(sf, 'ISLANDS')
  const loaders = literal.properties.map((property): IslandLoader => {
    if (!ts.isPropertyAssignment(property) || property.name === undefined) {
      return fail('ISLANDS holds a non-assignment property')
    }
    const { name } = property
    if (!(ts.isIdentifier(name) || ts.isStringLiteralLike(name))) {
      return fail('ISLANDS holds a computed key')
    }
    const value = unwrapExpression(property.initializer)
    const target = ts.isIdentifier(value)
      ? resolveIdentifier(value.text)
      : ts.isCallExpression(value) && value.arguments[0] !== undefined
        ? (() => {
            const argument = unwrapExpression(value.arguments[0])
            return ts.isIdentifier(argument)
              ? resolveIdentifier(argument.text)
              : dynamicImportTarget(argument, registryPath)
          })()
        : undefined
    if (target === undefined) {
      return fail(`ISLANDS key '${name.text}' has a loader shape this reader does not know`)
    }
    return { key: name.text, target }
  })
  if (loaders.length < 50) return fail(`only ${loaders.length} ISLANDS keys read`)
  return loaders
}
