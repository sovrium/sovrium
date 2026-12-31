/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The import detection of the Row-Level Door Census
 * (`scripts/drift/check-row-level-door-census.ts`): which modules under `src/`
 * import a gate, by `@/` alias or relative path, statically or by `import()`,
 * and the canaries that prove it every run. Split out of the census so the
 * census stays under its size ceiling; the census and its test both read it.
 */

import { dirname, join } from 'node:path'
import ts from 'typescript'
import { toPosixPath } from '../posix-path'
import { moduleReferencesIn, parseModule, visitAll } from '../ts-ast-reader'
import type { Canary } from './canaries'

/** One module a gate accounts importers of; with `names`, only importers of those exports. */
export interface GateSurface {
  readonly module: string
  readonly names?: readonly string[]
}

/** A gate as the census reads it: any id, any module(s). */
export interface CensusGate extends GateSurface {
  readonly id: string
  /** Further modules the same gate spans; a door importing several is one row. */
  readonly also?: readonly GateSurface[]
  /** The spec whose `test.step` ids this gate's `matrix` rows name (the door matrix by default). */
  readonly matrixSpec?: string
}

/** Every module a gate spans, with the exports it counts. */
export const gateSurfaces = (gate: CensusGate): readonly GateSurface[] => [
  { module: gate.module, ...(gate.names === undefined ? {} : { names: gate.names }) },
  ...(gate.also ?? []),
]
/** One source module under the census root, repo-relative, with its text. */
export interface CensusSource {
  readonly path: string
  readonly text: string
}

// =============================================================================
// Import detection
// =============================================================================

const stripTsExtension = (path: string): string => path.replace(/\.tsx?$/, '')

/**
 * The repo-relative module paths a specifier may name, in the forms Bun
 * resolves. Pure: no filesystem probe, so a fixture tree needs no real files
 * behind its imports. `undefined` for a bare package specifier.
 */
export const specifierCandidates = (
  fromFile: string,
  specifier: string
): readonly string[] | undefined => {
  const base = specifier.startsWith('@/')
    ? join('src', specifier.slice(2))
    : specifier.startsWith('.')
      ? join(dirname(fromFile), specifier)
      : undefined
  if (base === undefined) return undefined
  const posix = toPosixPath(base)
  return [posix, `${posix}.ts`, `${posix}.tsx`, `${posix}/index.ts`, `${posix}/index.tsx`]
}

/** Every module specifier a file names: `import`, `export … from`, `import()`. */
export const specifiersIn = (path: string, text: string): readonly string[] => {
  const sf = parseModule(path, text)
  const statements = moduleReferencesIn(sf).map((reference) => reference.specifier)
  const dynamic: string[] = []
  visitAll(sf, (node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      dynamic.push(node.arguments[0].text)
    }
  })
  return [...statements, ...dynamic]
}

/** Whether `source` imports the gate module `gateModule` (both repo-relative). */
export const importsGate = (source: CensusSource, gateModule: string): boolean => {
  // Cheap pre-filter: a file that never spells the module's basename cannot
  // import it, and parsing every file under `src/` would cost seconds.
  const stem = stripTsExtension(gateModule).split('/').pop() ?? gateModule
  if (!source.text.includes(stem)) return false
  return specifiersIn(source.path, source.text).some(
    (specifier) => specifierCandidates(source.path, specifier)?.includes(gateModule) ?? false
  )
}

const resolvesTo = (source: CensusSource, specifier: string, module: string): boolean =>
  specifierCandidates(source.path, specifier)?.includes(module) ?? false

/**
 * Whether `source` imports, from `module`, one of `names`: a named import or a
 * named re-export of one of them, a namespace import, an `export *`, or a
 * dynamic `import()` of the module (which reaches every export). A type-only
 * import counts, as it does for a whole-module gate.
 */
export const importsGateNames = (
  source: CensusSource,
  module: string,
  names: readonly string[]
): boolean => {
  // `importsGate` carries the cheap pre-filter and settles that some reference
  // resolves to the module; what follows asks which exports it takes.
  if (!importsGate(source, module)) return false
  const sf = parseModule(source.path, source.text)
  const statementHit = sf.statements.some((statement) => {
    if (ts.isImportDeclaration(statement)) {
      if (!ts.isStringLiteralLike(statement.moduleSpecifier)) return false
      if (!resolvesTo(source, statement.moduleSpecifier.text, module)) return false
      const bindings = statement.importClause?.namedBindings
      if (bindings === undefined) return false
      if (ts.isNamespaceImport(bindings)) return true
      return bindings.elements.some((element) =>
        names.includes((element.propertyName ?? element.name).text)
      )
    }
    if (ts.isExportDeclaration(statement)) {
      const specifier = statement.moduleSpecifier
      if (specifier === undefined || !ts.isStringLiteralLike(specifier)) return false
      if (!resolvesTo(source, specifier.text, module)) return false
      const clause = statement.exportClause
      if (clause === undefined || ts.isNamespaceExport(clause)) return true
      return clause.elements.some((element) =>
        names.includes((element.propertyName ?? element.name).text)
      )
    }
    return false
  })
  if (statementHit) return true
  let dynamic = false
  visitAll(sf, (node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      resolvesTo(source, node.arguments[0].text, module)
    ) {
      dynamic = true
    }
  })
  return dynamic
}

/** Whether `source` imports any surface of `gate`. */
export const importsAnySurface = (source: CensusSource, gate: CensusGate): boolean =>
  gateSurfaces(gate).some((surface) =>
    surface.names === undefined
      ? importsGate(source, surface.module)
      : importsGateNames(source, surface.module, surface.names)
  )

export const IMPORT_CANARIES: readonly Canary<CensusSource>[] = [
  {
    name: 'relative import',
    input: {
      path: 'src/presentation/api/tables/a.ts',
      text: "import { guard } from './row-level-guard'\n",
    },
    expect: 'flag',
    why: 'A sibling importing the guard by relative path is no longer seen as a door.',
  },
  {
    name: 'alias type-only import',
    input: {
      path: 'src/application/b.ts',
      text: "import type { Guard } from '@/presentation/api/tables/row-level-guard'\n",
    },
    expect: 'flag',
    why: 'An `@/` import of the guard is no longer resolved, so doors outside its directory vanish.',
  },
  {
    name: 'dynamic import',
    input: {
      path: 'src/presentation/api/tables/c.ts',
      text: "export const load = () => import('./row-level-guard')\n",
    },
    expect: 'flag',
    why: 'A lazily loaded guard no longer counts, so a door can hide behind `import()`.',
  },
  {
    name: 'a longer module with the same prefix',
    input: {
      path: 'src/presentation/api/tables/d.ts',
      text: "import { x } from './row-level-guard-helpers'\n",
    },
    expect: 'silent',
    why: 'Matching on a prefix would invent doors the registry cannot honestly list.',
  },
  {
    name: 'a mention in a comment',
    input: {
      path: 'src/presentation/api/tables/e.ts',
      text: "// see import { guard } from './row-level-guard'\nexport const e = 1\n",
    },
    expect: 'silent',
    why: 'A comment is not an import; a text scan would make every explanation a door.',
  },
]

export const ROW_LEVEL_GUARD_MODULE = 'src/presentation/api/tables/row-level-guard.ts'
export const flagsGuardImport = (source: CensusSource): boolean =>
  importsGate(source, ROW_LEVEL_GUARD_MODULE)
