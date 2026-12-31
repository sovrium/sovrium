/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Glob } from 'bun'
import { describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  classifyEmitters,
  evaluateEmitters,
  evaluateScan,
  findDeadExclusionPatterns,
  findExcludedDocumentationEmitters,
  findPostgresOnlyDdl,
  isDialectAware,
  isDocumentationPayload,
  CALLER_GATED_EMITTERS,
  DOCUMENTATION_PAYLOADS,
  runPostgresOnlyDdlGating,
} from './check-postgres-only-ddl-gating'

const emitter = (file: string, text: string) => ({ file, text })

describe('findPostgresOnlyDdl', () => {
  test('finds PL/pgSQL in a template literal', () => {
    const sites = findPostgresOnlyDdl(
      'a.ts',
      'const sql = `CREATE FUNCTION f() RETURNS trigger AS $$ BEGIN END $$ LANGUAGE plpgsql;`'
    )
    expect(sites).toHaveLength(1)
    expect(sites[0]).toContain('LANGUAGE PLPGSQL')
  })

  test('finds MATERIALIZED VIEW and CREATE EXTENSION', () => {
    expect(
      findPostgresOnlyDdl('a.ts', 'const s = "CREATE MATERIALIZED VIEW v AS SELECT 1"')
    ).toHaveLength(1)
    expect(
      findPostgresOnlyDdl('a.ts', "const s = 'CREATE EXTENSION IF NOT EXISTS vector'")
    ).toHaveLength(1)
  })

  test.each([
    'const s = `CREATE TYPE ${name} AS ENUM (${labels})`',
    "const s = `ALTER TYPE ${name} ADD VALUE IF NOT EXISTS 'x'`",
    'const s = `DROP TYPE ${name}`',
    'const s = `CREATE DOMAIN ${name} AS text`',
    'const s = `ALTER TABLE ${t} SET ACCESS METHOD ${m}`',
    'const s = `ALTER EXTENSION ${e} UPDATE TO ${v}`',
    'const s = `DROP EXTENSION ${e} RESTRICT`',
    'const s = `alter type ${name} add value ${label}`',
    'const s = `alter table ${t} set access method ${m}`',
  ])('finds the postgres block objects: %s', (text) => {
    expect(findPostgresOnlyDdl('a.ts', text)).toHaveLength(1)
  })

  test("a sentence about a type is not DDL: 'drop type-mismatched cells'", () => {
    expect(findPostgresOnlyDdl('a.ts', "const s = 'we drop type-mismatched cells'")).toEqual([])
  })

  test('IGNORES the same phrase in a doc comment', () => {
    // The whole reason this check parses instead of grepping: a grep over src/
    // reported drizzle/schema/ai.ts, where `CREATE EXTENSION` is prose about
    // what pgvector needs, not SQL the process ever runs.
    const text = `
      /**
       * Custom vector column type for pgvector.
       * Requires: CREATE EXTENSION IF NOT EXISTS vector;
       */
      const vector = () => 1
    `
    expect(findPostgresOnlyDdl('ai.ts', text)).toEqual([])
  })

  test('IGNORES a line comment', () => {
    expect(
      findPostgresOnlyDdl('a.ts', '// DROP MATERIALIZED VIEW is gated elsewhere\nconst x = 1')
    ).toEqual([])
  })

  test('returns nothing for a file with no Postgres-only DDL', () => {
    expect(findPostgresOnlyDdl('a.ts', 'const s = `CREATE TABLE t (id INTEGER)`')).toEqual([])
  })
})

describe('isDialectAware', () => {
  test.each([
    ["dialect.kind === 'sqlite'", true],
    ['parseDatabaseDialectConfig()', true],
    ['emitsMaterializedView(view)', true],
    ['getPgDb()', true],
    ["config.dialect === 'sqlite'", true],
    ['const x = 1', false],
  ])('%s -> %s', (text, expected) => {
    expect(isDialectAware(text)).toBe(expected)
  })
})

describe('evaluateEmitters', () => {
  const gated = { file: 'src/g.ts', sites: ['L1: LANGUAGE PLPGSQL'], selfGated: true }
  const ungated = { file: 'src/u.ts', sites: ['L1: LANGUAGE PLPGSQL'], selfGated: false }

  test('passes when every emitter self-gates', () => {
    expect(evaluateEmitters([gated], new Map()).ok).toBe(true)
  })

  test('FAILS on an emitter that neither self-gates nor is allowlisted', () => {
    const outcome = evaluateEmitters([gated, ungated], new Map())
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('src/u.ts')
    expect(outcome.report).toContain('L1: LANGUAGE PLPGSQL')
  })

  test('passes when the ungated emitter is allowlisted', () => {
    const allow = new Map([['src/u.ts', 'gated at its only caller, caller.ts:61']])
    expect(evaluateEmitters([gated, ungated], allow).ok).toBe(true)
  })

  test('FAILS on a stale allowlist entry — file no longer emits', () => {
    const allow = new Map([['src/gone.ts', 'gated at the caller']])
    const outcome = evaluateEmitters([gated], allow)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('stale allowlist')
    expect(outcome.report).toContain('src/gone.ts')
  })

  test('FAILS on a stale allowlist entry — file grew its own gate', () => {
    const allow = new Map([['src/g.ts', 'gated at the caller']])
    const outcome = evaluateEmitters([gated], allow)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('src/g.ts')
  })

  test('FLOOR: an empty population FAILS rather than reporting green', () => {
    const outcome = evaluateEmitters([], new Map())
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('ZERO emitters')
  })
})

describe('classifyEmitters', () => {
  test('keeps only modules that actually emit', () => {
    const result = classifyEmitters([
      emitter('src/a.ts', 'const s = `... LANGUAGE plpgsql;`'),
      emitter('src/b.ts', 'const s = `CREATE TABLE t (id INTEGER)`'),
    ])
    expect(result.map((r) => r.file)).toEqual(['src/a.ts'])
    expect(result[0]?.selfGated).toBe(false)
  })
})

/**
 * THE CANARY for the documentation-payload scan-scope rule.
 *
 * The rule was provoked by two acceptance criteria of
 * `US-MIGRATIONS-SCHEMA-EVOLUTION-INDEXES-VIEWS` ("Creates materialized view",
 * "Refreshes materialized view") rendered into
 * `embedded-docs-behaviour.generated.ts`. Since the keywords are matched
 * case-sensitively, that lowercase prose is invisible on its own (see
 * `PROSE_SPELLING_IS_INVISIBLE`), so the canary now carries what a manual
 * payload can still hold and the case rule cannot dismiss: SQL QUOTED in
 * capitals inside a sentence.
 *
 * The pair of assertions is the whole point, and neither half is redundant:
 * the SAME bytes must be invisible at a documentation path and still fail at a
 * source path. An exclusion proven only in the first direction is a mute
 * button, not a scope rule.
 */
const PAYLOAD_PROSE = `
  export const EMBEDDED_DOCS_BEHAVIOUR = {
    migrations: [
      {
        id: "US-MIGRATIONS-SCHEMA-EVOLUTION-INDEXES-VIEWS",
        title: "a developer evolves indexes and views",
        criteria: ["Creates the view with CREATE MATERIALIZED VIEW", "Refreshes materialized view"],
      },
    ],
  }
`

/**
 * PROSE_SPELLING_IS_INVISIBLE — the case-sensitivity trade, pinned.
 *
 * Lowercase sentences about these objects are operator-facing copy (a refusal
 * fixed word for word by a decision record, a `--help` line) and must not read
 * as DDL at a SOURCE path. The other half is pinned beside it: text in
 * STATEMENT shape (a DDL verb right before the object) is DDL in any case.
 */
describe('PROSE_SPELLING_IS_INVISIBLE', () => {
  test.each([
    'const m = `The materialized view "${id}" refreshes concurrently, which needs refresh.key.`',
    "const h = ['Recompute the materialized views the config declares, then exit.']",
    "const s = 'the Materialized View tab'",
    'const r = \'Refreshed the materialized view "x".\'',
    "const c = 'Creates materialized view'",
  ])('%s -> no site', (text) => {
    expect(findPostgresOnlyDdl('src/cli/runtime/x.ts', text)).toEqual([])
  })

  test.each([
    "const e = 'create extension vector'",
    "const e = 'Create Extension IF NOT EXISTS vector'",
    'const s = `create schema if not exists ${name}`',
    'const v = `refresh materialized view concurrently ${id}`',
    "const v = 'drop materialized view if exists v'",
  ])('%s -> one site (statement shape, any case)', (text) => {
    expect(findPostgresOnlyDdl('src/cli/runtime/x.ts', text)).toHaveLength(1)
  })

  test('the procedural-language name is still matched in any case', () => {
    expect(findPostgresOnlyDdl('a.ts', 'const s = `$$ LANGUAGE PLPGSQL;`')).toHaveLength(1)
    expect(findPostgresOnlyDdl('a.ts', 'const s = `$$ LANGUAGE plpgsql;`')).toHaveLength(1)
  })
})

describe('documentation-payload scan scope', () => {
  test.each([
    ['src/docs/sections/tables.ts', true],
    ['src/docs/sections/operations.ts', true],
    ['src/infrastructure/assets/embedded-docs.generated.ts', true],
    ['src/infrastructure/assets/embedded-docs-behaviour.generated.ts', true],
    // Neighbours that must STAY in the scan — the pattern is anchored to the
    // `embedded-docs` prefix, not to `.generated.ts`, and not to `assets/`.
    ['src/infrastructure/assets/embedded-static-assets.generated.ts', false],
    ['src/infrastructure/assets/embedded-admin-preset.generated.ts', false],
    ['src/infrastructure/database/views/view-generators.ts', false],
    // Not `src/docs/`: a same-named directory deeper in the tree is code.
    ['src/presentation/docs/renderer.ts', false],
  ])('%s -> documentation payload: %s', (file, expected) => {
    expect(isDocumentationPayload(file)).toBe(expected)
  })

  test('(a) the real criterion prose at the payload path is NOT an emitter', () => {
    const excluded = classifyEmitters([
      emitter('src/infrastructure/assets/embedded-docs-behaviour.generated.ts', PAYLOAD_PROSE),
    ])
    expect(excluded).toEqual([])
  })

  test('(b) the SAME bytes at a source path STILL flag as an ungated emitter', () => {
    const emitters = classifyEmitters([
      emitter('src/infrastructure/database/views/view-generators.ts', PAYLOAD_PROSE),
    ])
    expect(emitters.map((e) => e.file)).toEqual([
      'src/infrastructure/database/views/view-generators.ts',
    ])
    expect(emitters[0]?.selfGated).toBe(false)

    const outcome = evaluateEmitters(emitters, new Map())
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('view-generators.ts')
    expect(outcome.report).toContain('MATERIALIZED VIEW')
  })

  test('a keyword manifest may say `materialized view` in full again', () => {
    // What C2b had to truncate to `'materialized'` in src/docs/sections/tables.ts.
    expect(
      classifyEmitters([
        emitter('src/docs/sections/tables.ts', "const k = ['saved views', 'materialized view']"),
      ])
    ).toEqual([])
  })

  test('the excluded population is REPORTED, not merely dropped', () => {
    const averted = findExcludedDocumentationEmitters([
      emitter('src/infrastructure/assets/embedded-docs-behaviour.generated.ts', PAYLOAD_PROSE),
      emitter('src/infrastructure/database/x.ts', 'const s = `... LANGUAGE plpgsql;`'),
    ])
    expect(averted.map((e) => e.file)).toEqual([
      'src/infrastructure/assets/embedded-docs-behaviour.generated.ts',
    ])

    const outcome = evaluateEmitters([], new Map(), averted)
    // The empty-population FLOOR still wins: an exclusion never buys a green.
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('ZERO emitters')
  })

  test('the green report names the scope it passed over', () => {
    const gated = { file: 'src/g.ts', sites: ['L1: LANGUAGE PLPGSQL'], selfGated: true }
    const averted = [
      {
        file: 'src/infrastructure/assets/embedded-docs-behaviour.generated.ts',
        sites: ['L4: MATERIALIZED VIEW'],
        selfGated: false,
      },
    ]
    const outcome = evaluateEmitters([gated], new Map(), averted)
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain('Scan scope excludes')
    expect(outcome.report).toContain('embedded-docs-behaviour.generated.ts')
  })
})

describe('findDeadExclusionPatterns — the anti-vacuity floor', () => {
  test('a pattern matching no walked file is DEAD', () => {
    expect(findDeadExclusionPatterns(['src/infrastructure/database/x.ts'])).toHaveLength(
      DOCUMENTATION_PAYLOADS.length
    )
  })

  test('nothing is dead when every pattern matches', () => {
    expect(
      findDeadExclusionPatterns([
        'src/docs/sections/tables.ts',
        'src/infrastructure/assets/embedded-docs-behaviour.generated.ts',
      ])
    ).toEqual([])
  })

  test('a dead exclusion FAILS the scan, and the failure names what it covered', () => {
    // A tree with real emitters and NO documentation payload at all: the
    // gating population is healthy, so only the dead exclusion can fail it.
    const outcome = evaluateScan([
      emitter('src/infrastructure/database/x.ts', 'const s = `... LANGUAGE plpgsql;`'),
    ])
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('DEAD scan-scope exclusion')
    expect(outcome.report).toContain('src\\/docs\\/')
    expect(outcome.report).toContain('the published manual')
  })

  test('the scan passes when the payloads are present', () => {
    const outcome = evaluateScan([
      emitter('src/infrastructure/database/x.ts', 'const s = `dialect.kind; LANGUAGE plpgsql;`'),
      emitter('src/docs/sections/tables.ts', "const k = ['materialized view']"),
      emitter(
        'src/infrastructure/assets/embedded-docs-behaviour.generated.ts',
        'const c = ["Creates materialized view"]'
      ),
    ])
    expect(outcome.ok).toBe(false) // stale CALLER_GATED_EMITTERS in this synthetic tree
    expect(outcome.report).not.toContain('DEAD scan-scope exclusion')
    expect(outcome.report).not.toContain('embedded-docs-behaviour')
    expect(outcome.report).not.toContain('src/docs/sections/tables.ts')
  })
})

describe('the live tree', () => {
  test('every allowlisted path exists and still emits', async () => {
    for (const file of CALLER_GATED_EMITTERS.keys()) {
      expect(await Bun.file(file).exists()).toBe(true)
    }
  })

  test(
    'src/ passes today',
    async () => {
      const outcome = await runPostgresOnlyDdlGating()
      expect(outcome.report).toContain('emitter(s)')
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('every documentation-payload pattern still matches a real file', async () => {
    const files: string[] = []
    for await (const relative of new Glob('src/**/*.ts').scan('.')) files.push(relative)
    // Same floor the check runs, asserted here so a rename fails the UNIT test
    // too — the drift gate is the slower of the two feedback loops.
    expect(findDeadExclusionPatterns(files)).toEqual([])
  })
})
