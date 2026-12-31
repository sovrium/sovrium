#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Database Proxy Census — how much of `src/` still reaches the database through
 * the module-level `db` client and asks "am I on SQLite?" by itself, instead of
 * reading the `Database` service the server's runtime provides.
 *
 * ## Why this check exists
 *
 * The database is a scoped layer (`src/infrastructure/database/drizzle/layer.ts`):
 * the server's runtime acquires the client once, carries the dialect it resolved,
 * and closes the client when it stops. A module-level `db` forwarder or an
 * `isSqliteRuntime()` would be a second way to the connection, so the census
 * holds both at zero.
 *
 * ## What it counts
 *
 * On the AST of every non-test `.ts`/`.tsx` under `src/`, outside the layer's
 * own files ({@link LAYER_FILES}):
 *
 *   1. **proxy importers** — a file with a value import of `db` (under any local
 *      name) from the database barrel, the drizzle barrel, `drizzle/db` or
 *      `drizzle/db-bun`, by alias or by relative path;
 *   2. **repository Lives over it** — in such a file, a `Layer.succeed(<X>Repository, …)`
 *      call: a repository built over the proxy rather than over the service;
 *   3. **dialect reads** — a reference to `isSqliteRuntime` other than its import,
 *      split into those outside `src/infrastructure/database/` (the ones a
 *      use-case or a repository must absorb) and those inside it;
 *   4. **unowned composition** — a file importing `DatabaseUnownedLive` or
 *      `unownedDatabase`, the database no server owns. A statement cannot say
 *      whether a runtime owns the client where it runs, so the set is frozen in
 *      {@link UNOWNED_SITES} with what each file is, and the three pure layers
 *      may never appear in it: a route, a use-case and a domain rule always run
 *      under a runtime or have no business composing a database.
 *
 * ENFORCING: any counter above zero fails, as does an unowned site outside the
 * frozen set or a frozen row that stopped being one. Skip flag:
 * `--skip-database-proxy-census`. `--list` prints the measured sites per file.
 */

import { readFileSync } from 'node:fs'
import { join, posix, relative } from 'node:path'
import ts from 'typescript'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, excludeRuntimeArtefacts, walkSync } from '../lib/drift/walk'
import { toPosixPath } from '../lib/posix-path'
import { parseModule, visitAll } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const TAG = 'Database Proxy Census'
const CHECK = 'check-database-proxy-census'

/** The layer's own files: the barrels and the client module, read by the census's other rules. */
export const LAYER_FILES: ReadonlySet<string> = new Set([
  'src/infrastructure/database/index.ts',
  'src/infrastructure/database/unsupported-in-sqlite.ts',
  'src/infrastructure/database/drizzle/index.ts',
  'src/infrastructure/database/drizzle/db.ts',
  'src/infrastructure/database/drizzle/db-bun.ts',
  'src/infrastructure/database/drizzle/layer.ts',
  'src/infrastructure/database/drizzle/database-lease.ts',
  'src/infrastructure/database/drizzle/active-dialect.ts',
])

/** The modules `db` is exported from, extensionless and repo-relative. */
const PROXY_MODULES: ReadonlySet<string> = new Set([
  'src/infrastructure/database',
  'src/infrastructure/database/index',
  'src/infrastructure/database/drizzle',
  'src/infrastructure/database/drizzle/index',
  'src/infrastructure/database/drizzle/db',
  'src/infrastructure/database/drizzle/db-bun',
])

const DATABASE_TREE = 'src/infrastructure/database/'

/** The importable names of the database no server owns. */
const UNOWNED_NAMES: ReadonlySet<string> = new Set(['DatabaseUnownedLive', 'unownedDatabase'])

/** Layers that may never compose the unowned database, whatever the frozen set says. */
const NEVER_UNOWNED = ['src/presentation/', 'src/application/', 'src/domain/'] as const

/**
 * What an unowned composition is for. `no-server` holds no runtime at all: the
 * CLI, a build, a boot step before the runtime exists. `beside-server` runs
 * while a runtime owns the client: it forwards to that client, but outside the
 * lease, so it would reopen a pool after the server stopped where a leased
 * client answers `DatabaseReleasedError`. The set is drained: a new row carries
 * the exact reason it cannot read its server's `Database`.
 */
export type UnownedKind = 'no-server' | 'beside-server'

/** Every file composing the unowned database, frozen: a new one is a decision, not a default. */
export const UNOWNED_SITES: ReadonlyMap<string, UnownedKind> = new Map<string, UnownedKind>([
  ['src/cli/commands/seed/baseline.ts', 'no-server'],
  ['src/cli/commands/seed/database.ts', 'no-server'],
  ['src/cli/commands/seed/self.ts', 'no-server'],
  ['src/infrastructure/connections/connection-definition-seeder.ts', 'no-server'],
  ['src/infrastructure/database/link-shadow-sweep.ts', 'no-server'],
  // `sovrium migrate --allow-destructive` removes a dropped table's files after its commit, with no server.
  ['src/infrastructure/database/schema-migration/dropped-table-files.ts', 'no-server'],
  ['src/infrastructure/layers/app-layer.ts', 'no-server'],
  ['src/infrastructure/layers/table-layer.ts', 'no-server'],
  ['src/infrastructure/server/rag-reindex.ts', 'no-server'],
  ['src/infrastructure/server/server-factory-live.ts', 'no-server'],
  ['src/infrastructure/server/startup-database.ts', 'no-server'],
  ['src/infrastructure/server/startup-degradation-phases.ts', 'no-server'],
  ['src/infrastructure/server/startup-phase-report.ts', 'no-server'],
])

export interface CensusSource {
  readonly path: string
  readonly text: string
}

/** What one file contributes. */
export interface FileSites {
  readonly importsProxy: boolean
  /** Lines of `Layer.succeed(<X>Repository, …)` in a proxy-importing file. */
  readonly repositoryLives: readonly number[]
  /** Lines of `isSqliteRuntime` references other than its import. */
  readonly dialectReads: readonly number[]
  /** Whether it imports the database no server owns. */
  readonly composesUnowned: boolean
}

/** The repo-relative module a specifier names, or `undefined` for a package. */
export const resolveSpecifier = (fromFile: string, specifier: string): string | undefined => {
  if (specifier.startsWith('@/')) return `src/${specifier.slice(2)}`
  if (specifier.startsWith('.'))
    return posix.normalize(posix.join(posix.dirname(fromFile), specifier))
  return undefined
}

const importsProxyFrom = (path: string, node: ts.ImportDeclaration): boolean => {
  const clause = node.importClause
  if (clause === undefined || clause.isTypeOnly) return false
  if (!ts.isStringLiteral(node.moduleSpecifier)) return false
  const target = resolveSpecifier(path, node.moduleSpecifier.text)
  if (target === undefined || !PROXY_MODULES.has(target)) return false
  const bindings = clause.namedBindings
  if (bindings === undefined || !ts.isNamedImports(bindings)) return false
  return bindings.elements.some(
    (element) => !element.isTypeOnly && (element.propertyName ?? element.name).text === 'db'
  )
}

const importsUnowned = (node: ts.ImportDeclaration): boolean => {
  const bindings = node.importClause?.namedBindings
  if (bindings === undefined || !ts.isNamedImports(bindings)) return false
  return bindings.elements.some(
    (element) =>
      !element.isTypeOnly && UNOWNED_NAMES.has((element.propertyName ?? element.name).text)
  )
}

const isRepositoryLive = (node: ts.Node): boolean => {
  if (!ts.isCallExpression(node)) return false
  const callee = node.expression
  if (
    !ts.isPropertyAccessExpression(callee) ||
    callee.name.text !== 'succeed' ||
    !ts.isIdentifier(callee.expression) ||
    callee.expression.text !== 'Layer'
  ) {
    return false
  }
  const first = node.arguments[0]
  return first !== undefined && ts.isIdentifier(first) && first.text.endsWith('Repository')
}

const isDialectRead = (node: ts.Node): boolean =>
  ts.isIdentifier(node) &&
  node.text === 'isSqliteRuntime' &&
  !ts.isImportSpecifier(node.parent) &&
  !ts.isExportSpecifier(node.parent)

const PREFILTER = /\bdb\b|isSqliteRuntime|DatabaseUnownedLive|unownedDatabase/

/** The sites of one file. */
export const sitesIn = (source: CensusSource): FileSites => {
  if (!PREFILTER.test(source.text)) {
    return { importsProxy: false, repositoryLives: [], dialectReads: [], composesUnowned: false }
  }
  const sf = parseModule(source.path, source.text)
  const lineOf = (node: ts.Node): number =>
    sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
  const imports = sf.statements.filter(ts.isImportDeclaration)
  const importsProxy = imports.some((node) => importsProxyFrom(source.path, node))
  const composesUnowned = imports.some(importsUnowned)
  const repositoryLives: number[] = []
  const dialectReads: number[] = []
  visitAll(sf, (node) => {
    if (importsProxy && isRepositoryLive(node)) repositoryLives.push(lineOf(node))
    if (isDialectRead(node)) dialectReads.push(lineOf(node))
  })
  return { importsProxy, repositoryLives, dialectReads, composesUnowned }
}

const probe = (path: string, text: string): CensusSource => ({ path, text })

const flags = (source: CensusSource): boolean => {
  const sites = sitesIn(source)
  return sites.importsProxy || sites.dialectReads.length > 0 || sites.composesUnowned
}

export const CANARIES: readonly Canary<CensusSource>[] = [
  {
    name: 'db from the database barrel, by alias',
    input: probe(
      'src/x/a.ts',
      "import { db } from '@/infrastructure/database'\nexport const a = db\n"
    ),
    expect: 'flag',
    why: 'The commonest spelling is no longer seen, so the importer count reads a fraction of the tree.',
  },
  {
    name: 'db by a relative path, renamed',
    input: probe(
      'src/infrastructure/database/repositories/r.ts',
      "import { db as database } from '../drizzle/db'\nexport const a = database\n"
    ),
    expect: 'flag',
    why: 'A relative or renamed import hides an importer inside the database tree, where most of them are.',
  },
  {
    name: 'an isSqliteRuntime call',
    input: probe(
      'src/x/b.ts',
      "import { isSqliteRuntime } from 'x'\nexport const b = isSqliteRuntime()\n"
    ),
    expect: 'flag',
    why: 'Dialect reads stop being counted, so a handler deciding the engine itself is invisible.',
  },
  {
    name: 'the unowned layer, renamed',
    input: probe(
      'src/presentation/api/x.ts',
      "import { DatabaseUnownedLive as Db } from '@/infrastructure/database/drizzle/layer'\nexport const x = Db\n"
    ),
    expect: 'flag',
    why: 'A handler composing the unowned database reads as a clean file, outside the lease.',
  },
  {
    name: 'the service, a type, a comment',
    input: probe(
      'src/x/c.ts',
      "import { Database } from '@/infrastructure/database'\nimport type { PortableDb } from '@/infrastructure/database'\n// isSqliteRuntime() and db are mentioned here only\nexport const c = Database\n"
    ),
    expect: 'silent',
    why: 'A migrated file or a mention reads as an importer, so the count never reaches zero.',
  },
]

/** The census over an in-memory tree; layer files are skipped. */
export const censusDatabaseProxy = (
  sources: readonly CensusSource[]
): ReadonlyMap<string, FileSites> => {
  const result = new Map<string, FileSites>()
  for (const source of sources) {
    if (LAYER_FILES.has(source.path)) continue
    const sites = sitesIn(source)
    if (sites.importsProxy || sites.dialectReads.length > 0 || sites.composesUnowned) {
      result.set(source.path, sites)
    }
  }
  return result
}

/** The counters, as the report prints them. */
export interface Counters {
  readonly proxyImporters: number
  readonly proxyImportersOutsideDatabaseTree: number
  readonly repositoryLivesOverProxy: number
  readonly dialectReadsOutsideDatabaseTree: number
  readonly dialectReadFilesOutsideDatabaseTree: number
  readonly dialectReadsInsideDatabaseTree: number
}

export const countersOf = (census: ReadonlyMap<string, FileSites>): Counters => {
  const rows = [...census]
  const outside = rows.filter(([file]) => !file.startsWith(DATABASE_TREE))
  const inside = rows.filter(([file]) => file.startsWith(DATABASE_TREE))
  const reads = (list: typeof rows): number =>
    list.reduce((sum, [, sites]) => sum + sites.dialectReads.length, 0)
  return {
    proxyImporters: rows.filter(([, sites]) => sites.importsProxy).length,
    proxyImportersOutsideDatabaseTree: outside.filter(([, sites]) => sites.importsProxy).length,
    repositoryLivesOverProxy: rows.reduce(
      (sum, [, sites]) => sum + sites.repositoryLives.length,
      0
    ),
    dialectReadsOutsideDatabaseTree: reads(outside),
    dialectReadFilesOutsideDatabaseTree: outside.filter(
      ([, sites]) => sites.dialectReads.length > 0
    ).length,
    dialectReadsInsideDatabaseTree: reads(inside),
  }
}

export const summarise = (counters: Counters): string =>
  `${TAG}: ${counters.proxyImporters} file(s) import the module-level db ` +
  `(${counters.proxyImportersOutsideDatabaseTree} outside ${DATABASE_TREE}); ` +
  `${counters.repositoryLivesOverProxy} repository Live(s) built over it; ` +
  `${counters.dialectReadsOutsideDatabaseTree} isSqliteRuntime reference(s) in ` +
  `${counters.dialectReadFilesOutsideDatabaseTree} file(s) outside ${DATABASE_TREE}, ` +
  `${counters.dialectReadsInsideDatabaseTree} inside it. Held at zero.`

/** Why the unowned set is not what it was frozen at: empty when it is. */
export const unownedFailures = (
  census: ReadonlyMap<string, FileSites>,
  frozen: ReadonlyMap<string, UnownedKind> = UNOWNED_SITES
): readonly string[] => {
  const found = [...census].filter(([, sites]) => sites.composesUnowned).map(([file]) => file)
  const measured = new Set(found)
  const placed = found.flatMap((file) => {
    if (NEVER_UNOWNED.some((layer) => file.startsWith(layer))) {
      return [`${file}: this layer never composes the unowned database; read \`Database\` instead`]
    }
    return frozen.has(file)
      ? []
      : [`${file}: composes the unowned database, and is not in UNOWNED_SITES`]
  })
  const stale = [...frozen.keys()]
    .filter((file) => !measured.has(file))
    .map((file) => `${file}: no longer composes the unowned database; remove its UNOWNED_SITES row`)
  return [...placed, ...stale].sort()
}

/** Whether every counter is at zero: nothing reaches the connection around the service. */
export const isClean = (counters: Counters): boolean =>
  counters.proxyImporters === 0 &&
  counters.repositoryLivesOverProxy === 0 &&
  counters.dialectReadsOutsideDatabaseTree === 0 &&
  counters.dialectReadsInsideDatabaseTree === 0

/** Every non-test `.ts`/`.tsx` under `<root>/src`, repo-relative. */
export const readSources = (root: string): readonly CensusSource[] =>
  walkSync({
    root: join(root, 'src'),
    extensions: ['.ts', '.tsx'],
    excludeTests: true,
    filter: (absolute) => !absolute.endsWith('.d.ts') && excludeRuntimeArtefacts(absolute),
  }).map((absolute) => ({
    path: toPosixPath(relative(root, absolute)),
    text: readFileSync(absolute, 'utf8'),
  }))

export const runDatabaseProxyCensus = (): DriftOutcome => {
  runCanaries(CHECK, CANARIES, flags)
  const sources = readSources(REPO_ROOT)
  assertFloors([
    {
      check: CHECK,
      name: 'non-test module(s) under src/',
      actual: sources.length,
      min: 1000,
      why: 'The src/ walk collapsed, so every counter would read zero over nothing.',
    },
  ])
  const census = censusDatabaseProxy(sources)
  const counters = countersOf(census)
  const beside = [...UNOWNED_SITES.values()].filter((kind) => kind === 'beside-server').length
  censusLine(TAG, [
    `${sources.length} module(s) under src/ read, ${LAYER_FILES.size} layer file(s) excluded`,
    canaryCensus(CANARIES),
    `${UNOWNED_SITES.size} unowned composition(s) frozen, ${beside} of them beside a server runtime`,
    'not covered: a `getDb()` call (the memo itself), a dialect read through `parseDatabaseDialectConfig` or a memo of its own, whether a frozen unowned site still runs where its kind says, and whether a repository reads the service it was given',
  ])
  const unowned = unownedFailures(census)
  return {
    ok: isClean(counters) && unowned.length === 0,
    report: [summarise(counters), ...unowned].join('\n'),
  }
}

const USAGE = `Usage: bun run scripts/drift/check-database-proxy-census.ts [--list | --help]

Enforcing census: the module-level db client and isSqliteRuntime stay at zero, and
the set of files composing the unowned database stays frozen.
  --list   print the measured sites per file and exit 0
  --help   print this message`

if (import.meta.main) {
  if (process.argv.includes('--help')) {
    console.log(USAGE)
    process.exit(0)
  }
  if (process.argv.includes('--list')) {
    const census = censusDatabaseProxy(readSources(REPO_ROOT))
    for (const [file, sites] of [...census].sort(([a], [b]) => a.localeCompare(b))) {
      const parts = [
        sites.importsProxy ? 'db' : '',
        sites.repositoryLives.length > 0 ? `Live:${sites.repositoryLives.join(',')}` : '',
        sites.dialectReads.length > 0 ? `isSqliteRuntime:${sites.dialectReads.join(',')}` : '',
        sites.composesUnowned ? (UNOWNED_SITES.get(file) ?? 'unowned:unfrozen') : '',
      ].filter((part) => part.length > 0)
      console.log(`${file}\t${parts.join(' ')}`)
    }
    process.exit(0)
  }
  const outcome = runDatabaseProxyCensus()
  console.log(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
