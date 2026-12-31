/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `Engine Script Importers` — a multi-statement text on SQLite is always the
 * engine's.
 *
 * WHY THIS EXISTS
 * ---------------
 * Configuration SQL (a view's `query`, a table's `constraints[].check`, an
 * index's `where`, a domain's `check` in the `postgres` block) runs as exactly
 * one statement, decided by the database: every execution goes through the
 * single-statement executor (`executeSingleStatement` and its wrappers
 * `executeSingleStatements`, `runTableDdl`, `executeBlockDdl`), and
 * `sqliteTransactionLike.unsafe` refuses a text holding several statements
 * instead of falling back to `exec` (DEC-1544 Amendments A2 point 5 and A3
 * point 5). What remains able to run several statements in one call on SQLite
 * is `execEngineScript` (`src/infrastructure/database/sql/dialect-ddl.ts`),
 * documented "engine-written text only, never configuration text". Its
 * contract is a sentence; this check makes the sentence a list.
 *
 * THE CONTRACT
 * ------------
 * Every non-test module under `src/` that imports `execEngineScript` (a named
 * import or re-export, a namespace import, an `export *`, or a dynamic
 * `import()` of the module, by `@/` alias or relative path) is one entry of
 * `ENGINE_SCRIPT_IMPORTERS`, whose reason names the engine-written script it
 * runs. The list is EMPTY today: the entry point has no production caller. An
 * entry whose file no longer imports it is stale and fails. Inside
 * `dialect-ddl.ts` itself the name appears only at its declaration, so the
 * module cannot hand it on under another name without an importer showing.
 *
 * Tests are outside the walk: `dialect-ddl.test.ts` is the entry point's own
 * proof, and a test carries no configuration into a boot.
 *
 * WHAT IT HONESTLY CANNOT DO
 * --------------------------
 * It holds the IMPORTERS. What each one passes is stated by the reason its
 * entry demands, which is the reviewable moment.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { importsGateNames, type CensusSource } from '../lib/drift/row-level-door-imports'
import { REPO_ROOT, excludeRuntimeArtefacts, walkSync } from '../lib/drift/walk'
import { toPosixPath } from '../lib/posix-path'
import { parseModule, visitAll } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-engine-script-importers'
const TAG = 'Engine Script Importers'

/** The module that defines the engine-script entry point, repo-relative. */
export const ENGINE_SCRIPT_MODULE = 'src/infrastructure/database/sql/dialect-ddl.ts'

/** The entry point's exported name. */
export const ENGINE_SCRIPT_EXPORT = 'execEngineScript'

/**
 * The engine-DDL modules allowed to import `execEngineScript`, each with the
 * engine-written script it runs. EMPTY on purpose: no production caller exists.
 * A module joins only when it runs a script the ENGINE wrote, whole, and its
 * reason says which, and that no configuration text is spliced into it.
 */
export const ENGINE_SCRIPT_IMPORTERS: ReadonlyMap<string, string> = new Map<string, string>([])

/** The verdict over an already-read population. */
export const evaluateImporters = (
  sources: readonly CensusSource[],
  allowlist: ReadonlyMap<string, string> = ENGINE_SCRIPT_IMPORTERS
): DriftOutcome => {
  const importers = sources
    .filter((source) => source.path !== ENGINE_SCRIPT_MODULE)
    .filter((source) => importsGateNames(source, ENGINE_SCRIPT_MODULE, [ENGINE_SCRIPT_EXPORT]))
    .map((source) => source.path)
  const unlisted = importers.filter((file) => !allowlist.has(file))
  const stale = [...allowlist.keys()].filter((file) => !importers.includes(file))
  const module = sources.find((source) => source.path === ENGINE_SCRIPT_MODULE)
  const internalUses = module === undefined ? [] : internalReferences(module)

  if (unlisted.length === 0 && stale.length === 0 && internalUses.length === 0) {
    return {
      ok: true,
      report:
        `Engine Script Importers: ${importers.length} importer(s) of ${ENGINE_SCRIPT_EXPORT}, ` +
        `${allowlist.size} admitted engine-DDL module(s). Not covered: what an admitted module ` +
        'passes it, and whether configuration SQL reaches the database only through the ' +
        'single-statement executor (a dataflow question, recorded in the check).',
    }
  }

  const lines: string[] = ['Engine Script Importers FAILED.', '']
  if (unlisted.length > 0) {
    lines.push(
      `${unlisted.length} module(s) import ${ENGINE_SCRIPT_EXPORT} from ${ENGINE_SCRIPT_MODULE}`,
      'without an entry in ENGINE_SCRIPT_IMPORTERS. It runs every statement of its text on',
      'SQLite, so it is for scripts the engine wrote, never for configuration SQL, which goes',
      'through executeSingleStatement / runTableDdl / executeBlockDdl.',
      ''
    )
    for (const file of unlisted) lines.push(`  ${file}`)
    lines.push(
      '',
      'Fix: run the text through the single-statement executor. If the module runs a script',
      'the engine wrote whole, add it to ENGINE_SCRIPT_IMPORTERS in',
      'scripts/drift/check-engine-script-importers.ts, naming the script and saying that no',
      'configuration text is spliced into it.',
      ''
    )
  }
  if (stale.length > 0) {
    lines.push(
      `${stale.length} stale ENGINE_SCRIPT_IMPORTERS entr(y/ies): the file no longer imports`,
      `${ENGINE_SCRIPT_EXPORT}. Delete it:`,
      ''
    )
    for (const file of stale) lines.push(`  ${file}`)
    lines.push('')
  }
  if (internalUses.length > 0) {
    lines.push(
      `${ENGINE_SCRIPT_MODULE} itself uses ${ENGINE_SCRIPT_EXPORT} beyond its declaration`,
      '(an importer of the module would reach it without naming it):',
      ''
    )
    for (const line of internalUses) lines.push(`  ${line}`)
  }
  return { ok: false, report: lines.join('\n') }
}

/** References to the entry point inside its own module, its declaration excluded. */
export const internalReferences = (module: CensusSource): readonly string[] => {
  const sf = parseModule(module.path, module.text)
  const found: string[] = []
  visitAll(sf, (node) => {
    if (!ts.isIdentifier(node) || node.text !== ENGINE_SCRIPT_EXPORT) return
    const { parent } = node
    if (ts.isVariableDeclaration(parent) && parent.name === node) return
    if (ts.isFunctionDeclaration(parent) && parent.name === node) return
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
    found.push(`L${line}`)
  })
  return found
}

/** Whether the module still exports the entry point by its name. */
export const declaresEntryPoint = (module: CensusSource): boolean => {
  const sf = parseModule(module.path, module.text)
  return sf.statements.some((statement) => {
    const exported = ts
      .getModifiers(statement as ts.HasModifiers)
      ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
    if (exported !== true) return false
    if (ts.isFunctionDeclaration(statement)) return statement.name?.text === ENGINE_SCRIPT_EXPORT
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.some(
        (declaration) =>
          ts.isIdentifier(declaration.name) && declaration.name.text === ENGINE_SCRIPT_EXPORT
      )
    }
    return false
  })
}

/** What one canary input is judged by: an importer the empty list does not admit. */
const flagsUnlisted = (source: CensusSource): boolean => !evaluateImporters([source], new Map()).ok

export const IMPORTER_CANARIES: readonly Canary<CensusSource>[] = [
  {
    name: 'relative named import',
    input: {
      path: 'src/infrastructure/database/schema/a.ts',
      text: "import { execEngineScript } from '../sql/dialect-ddl'\n",
    },
    expect: 'flag',
    why: 'A sibling importing the entry point by relative path is no longer seen.',
  },
  {
    name: 'alias import under another local name',
    input: {
      path: 'src/application/b.ts',
      text: "import { execEngineScript as run } from '@/infrastructure/database/sql/dialect-ddl'\n",
    },
    expect: 'flag',
    why: 'An `@/` or renamed import is no longer resolved, so a caller outside sql/ hides.',
  },
  {
    name: 'namespace import',
    input: {
      path: 'src/infrastructure/database/c.ts',
      text: "import * as ddl from './sql/dialect-ddl'\nexport const c = ddl\n",
    },
    expect: 'flag',
    why: 'A namespace import reaches every export; missing it lets `ddl.execEngineScript` through.',
  },
  {
    name: 're-export through a barrel',
    input: {
      path: 'src/infrastructure/database/sql/index.ts',
      text: "export * from './dialect-ddl'\n",
    },
    expect: 'flag',
    why: 'A barrel re-exporting the module would hand the entry point on with no importer named.',
  },
  {
    name: 'dynamic import',
    input: {
      path: 'src/infrastructure/database/d.ts',
      text: "export const load = () => import('./sql/dialect-ddl')\n",
    },
    expect: 'flag',
    why: 'A lazily loaded module no longer counts, so a caller can hide behind `import()`.',
  },
  {
    name: 'another export of the same module',
    input: {
      path: 'src/infrastructure/database/e.ts',
      text: "import { sqliteTransactionLike } from './sql/dialect-ddl'\n",
    },
    expect: 'silent',
    why: 'Every one of the module’s many importers would read as an engine-script caller.',
  },
  {
    name: 'a mention in a comment',
    input: {
      path: 'src/infrastructure/database/f.ts',
      text: "// never import { execEngineScript } from './sql/dialect-ddl' here\nexport const f = 1\n",
    },
    expect: 'silent',
    why: 'A comment is not an import; a text scan would turn every explanation into a caller.',
  },
  {
    name: 'use inside the defining module',
    input: {
      path: ENGINE_SCRIPT_MODULE,
      text:
        'export const execEngineScript = async (): Promise<void> => {}\n' +
        'export const runAll = execEngineScript\n',
    },
    expect: 'flag',
    why: 'The module could hand the entry point on under another name, unseen by the import walk.',
  },
]

/** Read every non-test module under `src/` of the tree at `root`. */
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

/** Drift-gate entry point. */
export const runEngineScriptImporters = (): DriftOutcome => {
  runCanaries(CHECK, IMPORTER_CANARIES, flagsUnlisted)
  const sources = readSources(REPO_ROOT)
  const module = sources.find((source) => source.path === ENGINE_SCRIPT_MODULE)
  assertFloors([
    {
      check: CHECK,
      name: 'non-test module(s) under src/',
      actual: sources.length,
      min: 1000,
      why: 'The src/ walk collapsed, so "every importer is listed" would hold over nothing.',
    },
    {
      check: CHECK,
      name: `exported ${ENGINE_SCRIPT_EXPORT} in ${ENGINE_SCRIPT_MODULE}`,
      actual:
        module !== undefined &&
        existsSync(join(REPO_ROOT, ENGINE_SCRIPT_MODULE)) &&
        declaresEntryPoint(module)
          ? 1
          : 0,
      min: 1,
      why: 'The entry point moved or was renamed, so its importers are no longer counted: repoint ENGINE_SCRIPT_MODULE / ENGINE_SCRIPT_EXPORT.',
    },
  ])
  censusLine(TAG, [
    `${sources.length} module(s) under src/ read`,
    `${ENGINE_SCRIPT_IMPORTERS.size} admitted engine-DDL module(s)`,
    canaryCensus(IMPORTER_CANARIES),
    'not covered: what an admitted module passes the entry point, tests (dialect-ddl.test.ts is its own proof), and whether configuration SQL reaches the database only through the single-statement executor (dataflow; recorded in the header of the check)',
  ])
  return evaluateImporters(sources)
}

if (import.meta.main) {
  const outcome = runEngineScriptImporters()
  console.log(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
