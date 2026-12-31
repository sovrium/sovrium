/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * PostgreSQL-only DDL must not reach the SQLite engine.
 *
 * WHY THIS EXISTS
 * ---------------
 * Sovrium is dual-dialect: SQLite is the zero-config DEFAULT and Postgres is
 * opt-in via `DATABASE_URL`. Some DDL objects exist only on Postgres —
 * `MATERIALIZED VIEW`, `CREATE EXTENSION`, `CREATE SCHEMA`, and any function
 * body declaring `LANGUAGE plpgsql`. Emitting one on SQLite is not a degraded
 * result, it is a boot-time syntax error on the engine most self-hosters run.
 *
 * The likely mistake is a DROP half that is dialect-gated and a CREATE half
 * that is not. A DROP is usually fed by a catalog query that returns nothing on
 * SQLite, so it is gated *by accident* and stays green; the CREATE is driven by
 * config and has to be gated *on purpose*. Whoever writes the pair sees the
 * DROP working and infers the CREATE is fine.
 *
 * WHY THIS IS NOT THE PAIRWISE CHECK
 * ----------------------------------
 * The obvious check — "for every `CREATE <object>` there is a matching
 * `DROP <object>` under the same guard" — is NOT decidable syntactically. The
 * two halves live in different files (`views/view-generators.ts` emits
 * `CREATE MATERIALIZED VIEW`; `table-operations/table-effects.ts` emits the
 * DROP), are reached through different call graphs, and are gated by different
 * predicates (`emitsMaterializedView` vs a catalog query that yields nothing
 * on SQLite). Pairing them needs whole-program dataflow.
 *
 * So this checks the half that is decidable: a file that EMITS Postgres-only
 * DDL must be able to tell which dialect it is on — either by consulting a
 * dialect predicate itself, or by being listed below as gated at its caller,
 * with the gate named.
 *
 * WHY IT PARSES INSTEAD OF GREPPING
 * ---------------------------------
 * A grep for `CREATE EXTENSION` over `src/` reports `drizzle/schema/ai.ts`,
 * where the phrase appears in a DOC COMMENT explaining what pgvector needs.
 * Only string and template literals are inspected, so prose about DDL is not
 * mistaken for DDL.
 *
 * WHY THE SCAN SCOPE EXCLUDES DOCUMENTATION PAYLOADS
 * --------------------------------------------------
 * Parsing rather than grepping defeats DDL-in-a-COMMENT. It does not defeat
 * DDL-in-a-STRING-that-is-prose, and Sovrium has a whole tree of exactly that:
 * the published manual lives under `src/docs/` as `.md` bodies plus
 * `sections/*.ts` manifests whose `keywords:` arrays are search terms, and
 * `scripts/build/generate-embedded-docs.ts` emits the per-article user-story
 * acceptance criteria into `embedded-docs-behaviour.generated.ts` as string
 * literals. A criterion reading "Creates materialized view" is a SENTENCE
 * ABOUT SQL rendered into a manual page — nothing in that file ever reaches a
 * database driver.
 *
 * Neither escape hatch is acceptable. Listing the payload in
 * `CALLER_GATED_EMITTERS` would assert a named caller gate that does not exist,
 * which is the one thing that map is for. Rewording the criterion, or truncating
 * a keyword, makes the published manual less true to dodge a regex.
 *
 * (The phrases are also matched CASE-SENSITIVELY — see `POSTGRES_ONLY_DDL` —
 * so a lowercase sentence about a materialized view is invisible anywhere in
 * the tree. The scope rule below matters all the same: a manual article may
 * quote real SQL in capitals.)
 *
 * So the exclusion is in the SCAN SCOPE, stated by PATH rather than inferred
 * from a header string, because a generator header is prose a future generator
 * need not repeat while a path is checkable. See `DOCUMENTATION_PAYLOADS`. The
 * exclusion is floored in both directions: a pattern that matches no file in
 * the scanned tree FAILS the check (an exemption over the empty set is how an
 * exclusion quietly becomes a lie), and the excluded files are counted in the
 * green report so a pass names the scope it passed over.
 *
 * WHAT IT HONESTLY CANNOT DO
 * --------------------------
 * It cannot verify that a dialect predicate a file references actually guards
 * the emit — a file could read `dialect.kind` for an unrelated reason and
 * still emit unguarded DDL two functions away. This is a SHAPE rule, the same
 * class as `scripts/lib/permission-blind-spot-scans.ts`: it makes an ungated
 * emitter impossible to add SILENTLY, not impossible to add. The allowlist
 * entry, and the reason it demands, are the reviewable moment.
 */

import { Glob } from 'bun'
import * as ts from 'typescript'
import { lineOf, parseModule, visitAll } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

/**
 * DDL fragments that only PostgreSQL understands.
 *
 * `LANGUAGE plpgsql` rather than `CREATE FUNCTION`: SQLite has no stored
 * functions at all, so the procedural-language clause is the reliable marker
 * and it survives the `CREATE OR REPLACE FUNCTION` / `CREATE FUNCTION IF NOT
 * EXISTS` spelling variants that a verb-anchored pattern would miss.
 *
 * CASE-SENSITIVE on the keywords, on purpose. Every SQL literal under `src/`
 * spells its keywords in capitals, and every lowercase occurrence of these
 * phrases is a SENTENCE: a refusal ("The materialized view "revenue" refreshes
 * concurrently, which needs refresh.key…"), a `--help` line, a log message.
 * Matched case-insensitively, each operator-facing message about materialized
 * views would be an ungated "emitter" with no honest remedy —
 * `CALLER_GATED_EMITTERS` would name a gate for SQL that does not exist, and
 * rewording a sentence fixed by a decision record is not on the table. The
 * procedural-language name stays case-insensitive (`plpgsql` is written in
 * lowercase by convention); only the keyword words are anchored to capitals.
 *
 * Case alone would let a lowercase emitter through (`create extension vector`
 * is valid SQL), so `POSTGRES_ONLY_STATEMENT` below closes that half in ANY
 * case, on statement SHAPE: a DDL verb immediately followed by the object. A
 * sentence names the object without its verb right in front of it ("Refreshed
 * the materialized view", "Creates materialized view": `Creates` is not the
 * verb `create`), so the prose stays invisible while real lowercase DDL fails.
 * `PROSE_SPELLING_IS_INVISIBLE` in the unit test pins both halves.
 *
 * The `postgres` config block adds the rest of the objects SQLite has no word
 * for, emitted at boot outside any migration file: `CREATE` / `ALTER` /
 * `DROP TYPE` (enums and composites, `ALTER TYPE … ADD VALUE`),
 * `CREATE DOMAIN`, `ALTER TABLE … SET ACCESS METHOD`, and `ALTER` /
 * `DROP EXTENSION`. Each is a syntax error on SQLite exactly as
 * `CREATE EXTENSION` is, so each is matched here too.
 */
const POSTGRES_ONLY_DDL =
  /\b(MATERIALIZED\s+VIEW|(?:CREATE|ALTER|DROP)\s+EXTENSION|CREATE\s+SCHEMA|(?:CREATE|ALTER|DROP)\s+TYPE|CREATE\s+DOMAIN|SET\s+ACCESS\s+METHOD|LANGUAGE\s+[Pp][Ll][Pp][Gg][Ss][Qq][Ll])\b/

/** The same objects in statement shape, in any case: see `POSTGRES_ONLY_DDL`. */
const POSTGRES_ONLY_STATEMENT =
  /\b((?:create|drop|alter|refresh)\s+materialized\s+view|(?:create|alter|drop)\s+extension|create\s+schema|(?:create|alter|drop)\s+type(?!-)|create\s+domain|set\s+access\s+method)\b/i

/** The first Postgres-only DDL fragment in a text, by either spelling rule. */
const matchPostgresOnlyDdl = (text: string): RegExpMatchArray | null =>
  text.match(POSTGRES_ONLY_DDL) ?? text.match(POSTGRES_ONLY_STATEMENT)

/**
 * Identifiers that mean "this file knows which dialect it is running on".
 *
 * `getPgDb` counts because it THROWS on SQLite — a hard gate, not a branch.
 * `emitsMaterializedView` counts because it is the purpose-built predicate that
 * closed the original materialized-view defect.
 */
const DIALECT_AWARENESS =
  /\bdialect\.kind\b|\bparseDatabaseDialectConfig\b|\bemitsMaterializedView\b|\bresolveDialectSchema\b|\bisPgDialect\b|\bgetPgDb\b|\bdialect\s*===/

/**
 * Paths that are DOCUMENTATION PAYLOADS: prose about the product, not code the
 * product runs. Excluded from the scan entirely — see the header.
 *
 * This is a scan-SCOPE rule and deliberately NOT a third gating category: a
 * file here is not "gated somewhere", it emits no SQL at all, so it has no
 * dialect to be right or wrong about. Keep it to paths whose ENTIRE contents
 * are documentation; a mixed module — prose beside a real generator — belongs
 * in the scan with the generator gated.
 */
export const DOCUMENTATION_PAYLOADS: readonly {
  readonly pattern: RegExp
  readonly why: string
}[] = [
  {
    pattern: /^src\/docs\//,
    why: 'the published manual: `.md` article bodies plus `sections/*.ts` manifests carrying titles, descriptions and `keywords:` search terms. The tree holds no runtime code and issues no query',
  },
  {
    pattern: /^src\/infrastructure\/assets\/embedded-docs[\w-]*\.generated\.ts$/,
    why: 'the generated manual payloads written by scripts/build/generate-embedded-docs.ts — the article file-import manifest, and the per-article user-story acceptance criteria embedded as string literals',
  },
]

/** True when a path is a documentation payload and therefore outside the scan. */
export const isDocumentationPayload = (file: string): boolean =>
  DOCUMENTATION_PAYLOADS.some((entry) => entry.pattern.test(file))

/**
 * Files that emit Postgres-only DDL and are gated at the CALLER instead.
 *
 * Deliberately a short map with a NAMED GATE per entry, never a directory glob.
 * "Gated somewhere upstream" is the belief that produced the original defect;
 * naming the file and line is what makes it checkable by a reviewer.
 */
export const CALLER_GATED_EMITTERS: ReadonlyMap<string, string> = new Map([
  [
    'src/infrastructure/database/formula/formula-trigger-generators.ts',
    'pure SQL generator; its only importer is table-operations/table-features.ts, which returns early on SQLite before applying any trigger effect',
  ],
  [
    'src/infrastructure/database/generators/ai-field-triggers.ts',
    'the shared PL/pgSQL scaffold behind every ai-* trigger generator; all of them are applied from table-operations/table-features.ts, behind the same SQLite early return',
  ],
  [
    'src/infrastructure/database/postgres-restore-target.ts',
    'PostgreSQL by construction: never touches the `Database` client. Its DDL takes two routes, both reached only through the BackupWorkspace port (filesystem/backup-workspace-live.ts) and both only when `request.postgresUrl !== undefined`, i.e. DATABASE_URL names PostgreSQL. (1) A SQLite backup restored into PostgreSQL: dropRestoredObjects (port method dropCreatedObjects, called from application/use-cases/server/restore-cross-dialect.ts) opens its own Bun.SQL connection to that URL and drops what a failed cross-dialect restore created; the cross-dialect target exists only when checkDatabaseTarget (restore-database-target.ts) sees `manifest.database.path === SQLITE_ENTRY`. (2) `sovrium restore --force` over a populated PostgreSQL database: REPLACE_APP_OBJECTS_SQL is prepended to the dump by withAppObjectsReplaced and fed to `psql` against the same URL, never executed by the engine (port method startPostgresReplay, called from application/use-cases/server/restore-postgres-replay.ts and run by startReplay in postgres-replay.ts, whose script dumpReplay builds in postgres-dump-replay.ts; `replace` is the `replacePostgres` that checkDatabaseTarget takes from checkPostgresTargetIsReplaceable, and only a backup holding a PostgreSQL dump is replayed). A SQLite target never reaches either',
  ],
  [
    'src/infrastructure/database/schema/postgres-extensions-step.ts',
    "the `postgres` block's extensions and their schemas. Its exports (preflightExtensions, applyExtensions, refuseExtensionsStillUsed, dropUndeclaredExtensions) are all it offers, and its one importer is schema/postgres-objects-step.ts, which calls them in applyPostgresObjectsBeforeTables and runBeforeViews, each of which returns first unless `hasPostgresWork`, false whenever `tx.dialect !== 'postgres'`. Every statement it writes runs through `executeBlockDdl`, which wraps the single-statement executor `executeSingleStatement`; both, and `refuseBoot`, live in sql/single-statement-execution.ts and emit no DDL of their own. A SQLite boot carrying a `postgres` block is refused before migration by `postgresBlockEngineRefusal` (schema-initializer.ts)",
  ],
  [
    'src/infrastructure/database/schema/postgres-types-step.ts',
    "the `postgres` block's types (CREATE/ALTER/DROP TYPE, CREATE DOMAIN). Every statement runs as one statement: the type statements through `executeBlockDdl`, which wraps `executeSingleStatement`, and a domain's statement, which carries its configured check, through `executeSingleStatement` directly, so a refusal names the domain. Its exports (preflightDomainBases, applyDeclaredTypes, preflightColumnTypes, dropUndeclaredTypes) are called only from schema/postgres-objects-step.ts, in applyPostgresObjectsBeforeTables and runBeforeViews, each of which returns first unless `hasPostgresWork`, false whenever `tx.dialect !== 'postgres'`",
  ],
  [
    'src/infrastructure/database/schema/postgres-triggers-ddl.ts',
    "pure SQL generator for the `postgres` block's triggers and the guard functions around them (PL/pgSQL). The two guard generators that carry the procedural-language clause (guardStartFunctionDdl, guardEndFunctionDdl) have two importers. (1) schema/postgres-triggers-step.ts applies them in one place, createTriggers, reached only through buildPlanned from buildDatabaseTriggers, which returns first when `tx.dialect !== 'postgres'`; that file's other entry points are gated the same way (clearDatabaseTriggers returns first on the same test, triggersCurrent answers before opening a connection unless `config.dialect === 'postgres'`). (2) schema/postgres-triggers-plan.ts hashes their text into triggersPlanHash and runs none of it. Its other importers take constants only (engine-write.ts the upkeep setting's name, schema/postgres-triggers-catalog.ts the guard functions' names)",
  ],
  [
    'src/infrastructure/database/views/materialized-view-refresh.ts',
    "takes a `PgDb`, which only `getPgDb` produces. Two callers: (1) scheduling/register-materialized-view-refresh.ts returns before arming unless `database.dialect.kind === 'postgres'`, and its `getPgDb` throws on SQLite besides; (2) cli/commands/app-prelude.ts `refreshMaterializedViews` checks the engine itself, whatever its caller checked: it returns every view as current, before opening the database, unless `parseDatabaseDialectConfig(process.env).dialect === 'postgres'` (its caller, cli/commands/refresh.ts, checks the same before it, so the literal `{ kind: 'postgres' }` it hands `getPgDb` is reached only on PostgreSQL)",
  ],
])

/** One file that emits Postgres-only DDL. */
export interface DdlEmitter {
  readonly file: string
  /** Line numbers and the matched fragment, for the report. */
  readonly sites: readonly string[]
  readonly selfGated: boolean
}

/** Collect the Postgres-only DDL literals in one module. */
export const findPostgresOnlyDdl = (file: string, text: string): readonly string[] => {
  if (matchPostgresOnlyDdl(text) === null) return []
  const sf = parseModule(file, text)
  const sites = new Set<string>()
  visitAll(sf, (node) => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateExpression(node) ||
      ts.isNoSubstitutionTemplateLiteral(node)
    ) {
      const match = matchPostgresOnlyDdl(node.getText(sf))
      if (match) {
        sites.add(`L${lineOf(sf, node)}: ${match[0].replace(/\s+/g, ' ').toUpperCase()}`)
      }
    }
  })
  return [...sites]
}

/** True when the module itself consults a dialect predicate. */
export const isDialectAware = (text: string): boolean => DIALECT_AWARENESS.test(text)

/** One already-read module. Injected so the unit tests need no disk. */
export interface SourceModule {
  readonly file: string
  readonly text: string
}

const classify = (modules: readonly SourceModule[]): readonly DdlEmitter[] =>
  modules
    .map((module) => ({
      file: module.file,
      sites: findPostgresOnlyDdl(module.file, module.text),
      selfGated: isDialectAware(module.text),
    }))
    .filter((emitter) => emitter.sites.length > 0)

/**
 * Scan a set of already-read modules, SKIPPING documentation payloads.
 *
 * The skip happens here rather than at the glob so the exclusion is a stated,
 * unit-testable predicate over a path rather than an invisible property of the
 * file walk.
 */
export const classifyEmitters = (modules: readonly SourceModule[]): readonly DdlEmitter[] =>
  classify(modules.filter((module) => !isDocumentationPayload(module.file)))

/**
 * The documentation payloads that DO carry a Postgres-only DDL phrase — the
 * spurious findings the scope rule averted. Reported, never failed on.
 */
export const findExcludedDocumentationEmitters = (
  modules: readonly SourceModule[]
): readonly DdlEmitter[] =>
  classify(modules.filter((module) => isDocumentationPayload(module.file)))

/**
 * FLOOR: every documentation-payload pattern must match at least one file in
 * the tree that was actually walked.
 *
 * An exclusion over the empty set permits nothing and reports nothing, so a
 * renamed generator output or a moved docs tree would silently re-admit the
 * prose and resurrect the spurious finding — while this file went on claiming
 * the collision was handled. Returns the entries that matched nothing, each
 * carrying its stated reason so the failure names what the pattern was for
 * rather than only its source text.
 */
export const findDeadExclusionPatterns = (
  files: readonly string[]
): readonly { readonly pattern: string; readonly why: string }[] =>
  DOCUMENTATION_PAYLOADS.filter((entry) => !files.some((file) => entry.pattern.test(file))).map(
    (entry) => ({ pattern: entry.pattern.source, why: entry.why })
  )

/**
 * Build the outcome from a classified population.
 *
 * TWO failure directions, and the second matters as much as the first:
 *
 *  1. an emitter that neither self-gates nor appears in the allowlist;
 *  2. an allowlist entry that has gone STALE — the file no longer emits
 *     Postgres-only DDL, or has since grown its own gate. A permanent
 *     allowlist is how a check quietly stops checking.
 */
export const evaluateEmitters = (
  emitters: readonly DdlEmitter[],
  allowlist: ReadonlyMap<string, string> = CALLER_GATED_EMITTERS,
  excludedDocumentationEmitters: readonly DdlEmitter[] = []
): DriftOutcome => {
  const ungated = emitters.filter((emitter) => !emitter.selfGated && !allowlist.has(emitter.file))
  const emitterFiles = new Map(emitters.map((emitter) => [emitter.file, emitter]))
  const staleEntries = [...allowlist.keys()].filter((file) => {
    const emitter = emitterFiles.get(file)
    return emitter === undefined || emitter.selfGated
  })

  // FLOOR: a scan that found NO emitter at all has not verified anything. The
  // repo demonstrably contains PL/pgSQL trigger generators, so an empty
  // population means the glob or the parse broke, not that the tree is clean.
  if (emitters.length === 0) {
    return {
      ok: false,
      report:
        'Postgres-only DDL gating: found ZERO emitters under src/. This repo ships PL/pgSQL ' +
        'trigger generators and a MATERIALIZED VIEW path, so an empty population means the ' +
        'scan is broken (bad glob, parse failure, or a moved directory) — not that the tree ' +
        'is clean. Refusing to report green on a vacuous scan.',
    }
  }

  if (ungated.length === 0 && staleEntries.length === 0) {
    const averted =
      excludedDocumentationEmitters.length === 0
        ? 'no documentation payload currently carries one of the phrases'
        : `${excludedDocumentationEmitters.length} documentation payload(s) carry a ` +
          `phrase and were NOT reported (${excludedDocumentationEmitters
            .map((e) => e.file)
            .join(', ')})`
    return {
      ok: true,
      report:
        `Postgres-only DDL gating: ${emitters.length} emitter(s), ` +
        `${emitters.filter((e) => e.selfGated).length} self-gated, ` +
        `${allowlist.size} gated at the caller (allowlisted with a named gate). ` +
        `Scan scope excludes ${DOCUMENTATION_PAYLOADS.length} documentation-payload ` +
        'path pattern(s), because prose about SQL is not SQL; ' +
        `${averted}. ` +
        'Not covered: whether a referenced dialect predicate actually guards the emit ' +
        '(shape rule, not dataflow); and the CREATE/DROP PAIR, which is not decidable ' +
        'syntactically — the halves live in different files behind different predicates.',
    }
  }

  const lines: string[] = ['Postgres-only DDL gating FAILED.', '']
  if (ungated.length > 0) {
    lines.push(
      `${ungated.length} file(s) emit PostgreSQL-only DDL without consulting a dialect predicate.`,
      'On the default SQLite engine this is a boot-time syntax error, not a degraded result.',
      ''
    )
    for (const emitter of ungated) {
      lines.push(`  ${emitter.file}`)
      for (const site of emitter.sites) lines.push(`      ${site}`)
    }
    lines.push(
      '',
      "Fix by gating the emit on the `Database` service's `dialect.kind` — or, if the caller already gates it, add the file to",
      'CALLER_GATED_EMITTERS in scripts/drift/check-postgres-only-ddl-gating.ts NAMING the gate.',
      ''
    )
  }
  if (staleEntries.length > 0) {
    lines.push(
      `${staleEntries.length} stale allowlist entr(y/ies) — the file no longer needs the`,
      'exemption (it stopped emitting Postgres-only DDL, or grew its own gate). Delete it:',
      ''
    )
    for (const file of staleEntries) lines.push(`  ${file}`)
  }
  return { ok: false, report: lines.join('\n') }
}

/** Read every non-test module under `src/`. */
const readSourceModules = async (): Promise<readonly SourceModule[]> => {
  const modules: SourceModule[] = []
  for await (const relative of new Glob('src/**/*.ts').scan('.')) {
    if (relative.includes('.test.')) continue
    modules.push({ file: relative, text: await Bun.file(relative).text() })
  }
  return modules
}

/**
 * Evaluate the whole thing from an already-read population.
 *
 * Split out from the entry point so the DEAD-exclusion branch is reachable
 * from a unit test: it can only fire when the tree moves, which is precisely
 * the moment nobody will be reading this file.
 */
export const evaluateScan = (modules: readonly SourceModule[]): DriftOutcome => {
  const dead = findDeadExclusionPatterns(modules.map((module) => module.file))
  if (dead.length > 0) {
    return {
      ok: false,
      report:
        'Postgres-only DDL gating: DEAD scan-scope exclusion.\n\n' +
        `${dead.length} documentation-payload pattern(s) matched no file under src/:\n` +
        dead.map((entry) => `  /${entry.pattern}/\n      covered: ${entry.why}`).join('\n') +
        '\n\nAn exclusion over the empty set is not protection, it is a stale claim: the\n' +
        'docs tree moved or a generator output was renamed, so the prose it named is\n' +
        'back in the scan and the next acceptance criterion mentioning MATERIALIZED VIEW\n' +
        'will be reported as an ungated emitter. Re-point DOCUMENTATION_PAYLOADS in\n' +
        'scripts/drift/check-postgres-only-ddl-gating.ts, or delete the entry if the\n' +
        'payload is gone for good.',
    }
  }

  return evaluateEmitters(
    classifyEmitters(modules),
    CALLER_GATED_EMITTERS,
    findExcludedDocumentationEmitters(modules)
  )
}

/** Drift-gate entry point. */
export const runPostgresOnlyDdlGating = async (): Promise<DriftOutcome> =>
  evaluateScan(await readSourceModules())

if (import.meta.main) {
  const outcome = await runPostgresOnlyDdlGating()
  console.log(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
