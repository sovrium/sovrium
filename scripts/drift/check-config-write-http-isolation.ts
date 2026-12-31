/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Config Write HTTP Isolation: no HTTP route can reach the code that writes an
 * app's configuration (ADR-041, ADR-022 D2, restated by ADR-092 D1: "no app
 * accepts a mutation of its own configuration over its own HTTP surface").
 *
 * The write pipeline is the stdio verb's guarded writer
 * (`src/cli/commands/mcp-config-write*.ts`); the typed edit operations of
 * ADR-092 D4 write through it, and the `sovrium op` verb is their CLI face. A
 * route that imported any of them would turn the ban from a property of the
 * code into a promise. An ESLint rule sees one file's imports; the hazard is
 * TRANSITIVE (a route imports a use case that imports the writer), so this is
 * a drift check over the import graph.
 *
 * Roots: every module that can register a Hono route (the capability homes of
 * `.claude/rules/layout.md`): `src/presentation/api/**`,
 * `src/infrastructure/server/compose-hono-app.ts` and
 * `src/infrastructure/server/route-setup/**`. Edges: static `import` and
 * `export … from` of runtime code, plus `import('literal')`; an `import type`
 * loads nothing and is not an edge. Forbidden: {@link WRITER_FILES} and
 * {@link FORBIDDEN} below.
 *
 * ENFORCING, no baseline, no ignore list. A floor on the roots, the walked
 * closure and the forbidden files present, plus canaries through the same
 * reader, make a broken instrument throw. Contract: the
 * `Config Write HTTP Isolation` paragraph of
 * `docs/architecture/quality-gates.md`.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, toRepoRelative, walkSync } from '../lib/drift/walk'
import { parseModule, resolveImportSpecifier, visitAll } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-config-write-http-isolation'

/**
 * The writers that are one file each, by path: a floor holds that each exists.
 * `config-parts-write.ts` plans and lands the files an import, a drawing or a
 * bundle adds (ADR-273 D8). It lands them through a module the patterns below
 * already guard; it is named so that it stays guarded whatever it lands through.
 */
const WRITER_FILES: readonly string[] = [
  'src/cli/commands/config-parts-write.ts',
  'src/cli/commands/op.ts',
]

/**
 * The rest of the config write pipeline, repository-relative. A module whose path
 * matches is never reachable from an HTTP root. The operations' executor joins
 * here when it lands, if it lives outside these paths.
 */
export const FORBIDDEN: ReadonlyArray<RegExp> = [
  /^src\/cli\/commands\/mcp-config-write[^/]*\.ts$/u,
  /^src\/cli\/commands\/op\/[^/]+\.ts$/u,
]

/** Every module that can register a Hono route. */
const isRoot = (path: string): boolean =>
  path.startsWith('src/presentation/api/') ||
  path === 'src/infrastructure/server/compose-hono-app.ts' ||
  path.startsWith('src/infrastructure/server/route-setup/')

export const isForbidden = (path: string): boolean =>
  WRITER_FILES.includes(path) || FORBIDDEN.some((re) => re.test(path))

// =============================================================================
// The graph (pure over a file map; the canaries run through it)
// =============================================================================

/** The repository-relative modules one source file loads at runtime. */
export const runtimeImports = (
  path: string,
  text: string,
  has: (repoRelative: string) => boolean
): ReadonlyArray<string> => {
  const sf = parseModule(path, text)
  const specifiers: string[] = []
  for (const statement of sf.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteralLike(statement.moduleSpecifier) &&
      statement.importClause?.isTypeOnly !== true
    ) {
      specifiers.push(statement.moduleSpecifier.text)
    }
    if (
      ts.isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(statement.moduleSpecifier)
    ) {
      specifiers.push(statement.moduleSpecifier.text)
    }
  }
  visitAll(sf, (node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text)
    }
  })
  return specifiers.flatMap((specifier) => {
    const resolved = resolveImportSpecifier(join(REPO_ROOT, path), specifier, (absolute) =>
      has(toRepoRelative(absolute))
    )
    return resolved === undefined ? [] : [toRepoRelative(resolved)]
  })
}

export interface GraphInput {
  readonly files: ReadonlyMap<string, string>
  readonly roots: ReadonlyArray<string>
}

export interface Reach {
  readonly visited: number
  /** Each forbidden module reached, with one import chain from a root. */
  readonly violations: ReadonlyArray<ReadonlyArray<string>>
}

/** Breadth-first from the roots; a forbidden module is recorded and not walked further. */
export const reachForbidden = (input: GraphInput): Reach => {
  const has = (path: string): boolean => input.files.has(path)
  const parent = new Map<string, string | undefined>(input.roots.map((root) => [root, undefined]))
  const queue = [...input.roots]
  const hits: string[] = []
  for (let i = 0; i < queue.length; i++) {
    const path = queue[i] ?? ''
    if (isForbidden(path)) {
      hits.push(path)
      continue
    }
    for (const next of runtimeImports(path, input.files.get(path) ?? '', has)) {
      if (parent.has(next)) continue
      parent.set(next, path)
      queue.push(next)
    }
  }
  const chain = (path: string): ReadonlyArray<string> => {
    const up = parent.get(path)
    return up === undefined ? [path] : [...chain(up), path]
  }
  return { visited: parent.size, violations: hits.map(chain) }
}

// =============================================================================
// Canaries
// =============================================================================

const WRITER = 'src/cli/commands/mcp-config-write.ts'
const ROUTE = 'src/presentation/api/config/routes.ts'
const USE_CASE = 'src/application/use-cases/config/apply.ts'

const graph = (files: Readonly<Record<string, string>>): GraphInput => ({
  files: new Map(Object.entries({ [WRITER]: 'export const write = 1\n', ...files })),
  roots: [ROUTE],
})

export const CANARIES: readonly Canary<GraphInput>[] = [
  {
    name: 'a route reaching the writer through a use case',
    input: graph({
      [ROUTE]:
        "import { apply } from '@/application/use-cases/config/apply'\nexport const r = apply\n",
      [USE_CASE]:
        "import { write } from '@/cli/commands/mcp-config-write'\nexport const apply = write\n",
    }),
    expect: 'flag',
    why: 'the walk no longer follows a chain of imports, so only a direct import could ever be caught.',
  },
  {
    name: 'a route loading the writer lazily',
    input: graph({
      [ROUTE]: "export const r = () => import('../../../cli/commands/mcp-config-write')\n",
    }),
    expect: 'flag',
    why: 'a dynamic import() of the writer would pass: the ban held only for eager imports.',
  },
  {
    name: 'a route importing only the writer TYPES',
    input: graph({
      [ROUTE]:
        "import type { write } from '@/cli/commands/mcp-config-write'\nexport type R = typeof write\n",
    }),
    expect: 'silent',
    why: 'a type-only import loads no code, and flagging it would push a route to duplicate types instead.',
  },
  {
    name: 'a route that never reaches the writer',
    input: graph({
      [ROUTE]: "import { apply } from '@/application/use-cases/config/apply'\n",
      [USE_CASE]: 'export const apply = 1\n',
    }),
    expect: 'silent',
    why: 'the check flags every route, so a real violation is indistinguishable from noise.',
  },
]

// =============================================================================
// Run
// =============================================================================

export const runConfigWriteHttpIsolation = (
  options: { readonly root?: string } = {}
): DriftOutcome => {
  const root = options.root ?? REPO_ROOT
  runCanaries(CHECK, CANARIES, (input) => reachForbidden(input).violations.length > 0)

  const paths = walkSync({
    root: join(root, 'src'),
    extensions: ['.ts', '.tsx'],
    excludeTests: true,
  }).map((absolute) => toRepoRelative(absolute))
  const files = new Map(paths.map((path) => [path, readFileSync(join(root, path), 'utf-8')]))
  const roots = paths.filter(isRoot)
  const forbiddenPresent = paths.filter(isForbidden)
  const reach = reachForbidden({ files, roots })

  assertFloors([
    {
      check: CHECK,
      name: 'HTTP root module(s)',
      actual: roots.length,
      min: 100,
      why: 'src/presentation/api/ or compose-hono-app.ts moved, so the routes this check guards are not the ones the server mounts.',
    },
    {
      check: CHECK,
      name: 'module(s) reached from the routes',
      actual: reach.visited,
      min: 1000,
      why: 'the import resolver stopped following `@/` or relative specifiers, so the closure is the roots alone.',
    },
    {
      check: CHECK,
      name: 'config write module(s) present',
      actual: forbiddenPresent.length,
      min: 3,
      why: 'the write pipeline moved out of src/cli/commands/mcp-config-write*.ts, so FORBIDDEN names nothing: move it in the same change-set.',
    },
    {
      check: CHECK,
      name: 'writer(s) named by path present',
      actual: WRITER_FILES.filter((path) => files.has(path)).length,
      min: WRITER_FILES.length,
      why: 'A file WRITER_FILES names was renamed, so nothing guards it: rename its row in the same change-set.',
    },
  ])
  censusLine('config-write-http-isolation', [
    `${String(roots.length)} HTTP root(s), ${String(reach.visited)} module(s) reached, ${String(forbiddenPresent.length)} write-pipeline module(s) guarded`,
    `${String(reach.violations.length)} reached (ENFORCING)`,
    canaryCensus(CANARIES),
    'not covered: an import through a computed specifier, a write that bypasses the pipeline (Bun.write of the config file from a route)',
  ])
  if (reach.violations.length === 0) return { ok: true, report: '' }
  return {
    ok: false,
    report: [
      'An HTTP route can reach the config write pipeline (ADR-041: no config mutation over HTTP):',
      ...reach.violations.map((chain) => `  ${chain.join(' -> ')}`),
      'Fix: cut the import that brings the writer into the route closure (move the shared piece into a module that does not import it). Never add an exemption.',
    ].join('\n'),
  }
}

if (import.meta.main) {
  try {
    const outcome = runConfigWriteHttpIsolation()
    if (!outcome.ok) printStderr(`Error: ${outcome.report}`)
    process.exit(outcome.ok ? 0 : 1)
  } catch (error) {
    printStderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
