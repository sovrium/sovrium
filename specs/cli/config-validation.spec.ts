/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for CLI Config Validation
 *
 * Source: docs/user-stories/as-developer/cli/config-validation.md
 */

/**
 * A one-page, one-table config whose only variable is the table's
 * `onRowClick` value.
 *
 * Everything else is held constant on purpose: CLI-VALIDATE-011 compares an
 * accepted run against a rejected one, and that comparison only attributes the
 * failure to `onRowClick` if literally nothing else differs between them.
 */
const rowClickConfig = (onRowClick: Record<string, unknown>): string =>
  JSON.stringify({
    name: 'row-click-app',
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        path: '/deals',
        name: 'Deals',
        components: [{ type: 'table', dataSource: { table: 'deals' }, onRowClick }],
      },
    ],
  })

/**
 * A one-page config whose only variable is the extra key carried by its single
 * `text` component.
 *
 * `text` declares `element`, never `tag`. It is an easy mistake to make, so it
 * is the canonical example throughout CLI-VALIDATE-013..016 rather than an
 * invented one.
 */
const textComponentConfig = (extra: Record<string, unknown>): string =>
  JSON.stringify({
    name: 'text-component-app',
    pages: [
      { path: '/', name: 'Home', components: [{ type: 'text', content: 'Hello', ...extra }] },
    ],
  })

/**
 * The same one-automation config with only the manual trigger's extra key varying.
 */
const manualTriggerConfig = (trigger: Record<string, unknown>): string =>
  JSON.stringify({
    name: 'trigger-app',
    automations: [
      {
        name: 'notify-owner',
        trigger: { type: 'manual', ...trigger },
        actions: [
          {
            name: 'noop',
            type: 'code',
            operator: 'runTypescript',
            props: { code: 'async function execute() { return {} }' },
          },
        ],
      },
    ],
  })

/**
 * Write a two-file config: an `app.json` whose `pages` is an array of `$ref`
 * elements, and the `config/home.json` partial holding the page.
 *
 * The array-element form is deliberate: `collectRefSources` keys top-level
 * `$ref`s by property name and array elements as `key[index]`, so this shape
 * produces the `pages[0]` key the reporter needs to attribute the error back to
 * `home.json`.
 */
const createRefConfigFixture = async (
  component: Record<string, unknown>
): Promise<{ readonly appPath: string; readonly cleanup: () => Promise<void> }> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-ref-config-'))
  await mkdir(join(dir, 'config'))
  await writeFile(
    join(dir, 'config', 'home.json'),
    JSON.stringify({ path: '/', name: 'Home', components: [component] })
  )
  const appPath = join(dir, 'app.json')
  await writeFile(
    appPath,
    JSON.stringify({ name: 'ref-app', pages: [{ $ref: './config/home.json' }] })
  )
  return { appPath, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

/**
 * The marker Effect's `TreeFormatter` prints once per traversed refinement.
 *
 * A report that prints it buries the name of the offending property under the
 * decoder's own traversal, so no report may contain it.
 */
const DECODER_TREE_NOISE = 'From side refinement failure'

/**
 * Upper bound on a single-property report, deliberately generous.
 *
 * The designed report is 5 lines (`Validation failed:` plus four). Twelve leaves
 * room for wording changes and a second error while still separating decisively
 * from a raw decoder tree, without pinning prose. It is a ceiling, not a target.
 */
const MAX_REPORT_LINES = 12

const nonEmptyLines = (stderr: string): readonly string[] =>
  stderr.split('\n').filter((line) => line.trim().length > 0)

// ---------------------------------------------------------------------------
// Array-valued field references (CLI-VALIDATE-020..028)
// ---------------------------------------------------------------------------

/**
 * The one table every array-field-reference spec below binds to.
 *
 * Held constant on purpose: each of those specs compares a rejected run against
 * an accepted one whose ONLY difference is a single misspelled field name, and
 * that comparison attributes the failure to the field reference only if nothing
 * else varies. The four fields cover the shapes the assertions need — a text
 * field to spell wrong, a select to group by, and a number to aggregate.
 *
 * Verified to decode as written: a `currency` field would additionally require
 * an ISO-4217 `currency` code, and a bare `{ value }` select option is rejected,
 * so `decimal` and fully-formed options are used instead. Without that check the
 * specs below would fail on a structural decode error while appearing to prove
 * something about field references.
 */
const CONTACTS_TABLE = {
  id: 1,
  name: 'contacts',
  fields: [
    { id: 1, name: 'full_name', type: 'single-line-text' },
    { id: 2, name: 'email', type: 'email' },
    {
      id: 3,
      name: 'stage',
      type: 'single-select',
      options: [
        { value: 'new', label: 'New' },
        { value: 'won', label: 'Won' },
      ],
    },
    { id: 4, name: 'amount', type: 'decimal' },
  ],
  permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

/** Every field name `contacts` declares, in the order the report lists them. */
const CONTACTS_FIELDS = 'full_name, email, stage, amount'

/** A one-page config carrying `components`, bound to {@link CONTACTS_TABLE}. */
const contactsPageConfig = (...components: readonly Record<string, unknown>[]): string =>
  JSON.stringify({
    name: 'field-reference-app',
    tables: [CONTACTS_TABLE],
    pages: [{ path: '/p', name: 'Contacts', components }],
  })

/** The crud action a table-bound page form carries: it edits a contact. */
const EDIT_CONTACT = { type: 'crud', operation: 'update', table: 'contacts' } as const

/** A crud create, legal on a button (never on a page form, which edits). */
const CREATE_CONTACT = { type: 'crud', operation: 'create', table: 'contacts' } as const

/**
 * Run `sovrium validate` against a config string, always cleaning up.
 *
 * Every spec below runs the command two or three times over near-identical
 * configs, and the try/finally that keeps temp dirs from leaking is the same
 * eight lines each time.
 */
const validateConfig = async (
  config: string
): Promise<Awaited<ReturnType<typeof captureCliCommand>>> => {
  const configPath = await createTempConfigFile(config, 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * Assert that `stderr` reports a field-name reference the bound table does not declare, in the form
 * the scalar sweep uses:
 *
 * ```
 * form.fields[1].field: field 'emial' not found in table 'contacts'. Available: full_name, email, stage, amount
 * ```
 *
 * `path` is asserted because a form carrying twenty inputs is not searchable by
 * field name alone — the author needs the index. `Available:` is asserted
 * because naming only the mistake leaves them guessing at the correction; it is
 * what makes the report actionable rather than merely correct.
 */
const expectUnresolvedFieldReport = (stderr: string, path: string, value: string): void => {
  expect(stderr).toContain(path)
  expect(stderr).toContain(`'${value}'`)
  expect(stderr).toContain("not found in table 'contacts'")
  expect(stderr).toContain(`Available: ${CONTACTS_FIELDS}`)
}

/**
 * Assert that `stderr` reports a TABLE name `app.tables` does not declare —
 * the sibling of {@link expectUnresolvedFieldReport} one level up.
 *
 * Three assertions, none of them decorative:
 *
 *  - the OFFENDING NAME, so the report is searchable by the typo;
 *  - the COMPONENT TYPE, because a dashboard carrying nine tiles is not
 *    searchable by table name alone — every tile on it binds a table;
 *  - `Available:`, because naming only the mistake leaves the author guessing
 *    at the correction. That is the wording `validateDbTableColumns` uses for a
 *    `table`.
 *
 * Named `expect*` deliberately: a factored assertion helper that does not start
 * with `expect` reads as a plain call at its use site, and one whose assertions
 * silently stopped running would leave every caller green.
 */
const expectUnresolvedTableReport = (
  stderr: string,
  componentType: string,
  table: string
): void => {
  expect(stderr).toContain(`'${table}'`)
  expect(stderr).toContain(componentType)
  expect(stderr).toContain('Available: contacts')
}

// ─── The machine-readable channel (CLI-VALIDATE-039..042) ────────────────────

/** One structured finding, read defensively — the shape is what is under test. */
interface JsonFinding {
  readonly path?: unknown
  readonly message?: unknown
  readonly accepted?: readonly unknown[]
  readonly sourceFile?: unknown
  readonly severity?: unknown
}

/** The whole document `sovrium validate --json` writes to stdout. */
interface JsonReport {
  readonly valid?: unknown
  readonly files?: readonly unknown[]
  readonly findings?: readonly JsonFinding[]
  readonly notices?: readonly unknown[]
}

type CliResult = Awaited<ReturnType<typeof captureCliCommand>>

/**
 * A travel blog whose only mistake is a 66-character home page title — a
 * length check, the class of finding CLI-VALIDATE-051 covers.
 */
const OVERLONG_TITLE_CONFIG = JSON.stringify({
  name: 'alpine-trails',
  pages: [
    {
      name: 'Home',
      path: '/',
      meta: { title: 'The complete guide to planning a three-day hiking trip in the Alps' },
      components: [{ type: 'text', element: 'h1', content: 'Alpine trails' }],
    },
  ],
})

/** Run `sovrium validate <config> --json` over `config`, cleaning up after. */
const validateConfigAsJson = async (config: string): Promise<CliResult> => {
  const configPath = await createTempConfigFile(config, 'json')
  try {
    return await captureCliCommand('validate', [configPath, '--json'])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * Assert that stdout is exactly one JSON document, and hand it back.
 *
 * This is the FIRST assertion of every `--json` criterion, deliberately. The
 * whole promise of the flag is that a program can read the verdict, and a
 * program's first act is `JSON.parse` — so "stdout did not parse" is the
 * failure that describes what is actually missing. Asserting the exit code
 * first would report `expected 0, received 1` and say nothing about why.
 *
 * Both streams ride along in the message because every interesting failure is
 * on the other one: a refused flag, a prose report where JSON belongs, a notice
 * that leaked off stderr. None of them is visible from the parse result alone.
 *
 * Named `expect*` deliberately — see `expectUnresolvedTableReport` above.
 */
const expectJsonReport = (result: CliResult, why: string): JsonReport => {
  const parsed = ((): JsonReport | undefined => {
    try {
      const value: unknown = JSON.parse(result.stdout)
      return typeof value === 'object' && value !== null ? (value as JsonReport) : undefined
    } catch {
      return undefined
    }
  })()

  expect(
    parsed,
    `${why}\n--- stdout ---\n${result.stdout || '(empty)'}\n--- stderr ---\n${result.stderr || '(empty)'}`
  ).toBeDefined()

  return parsed ?? {}
}

/** A config with nothing wrong with it. */
const JSON_REPORT_VALID_CONFIG = JSON.stringify({
  name: 'json-report-app',
  pages: [{ path: '/', name: 'Home', components: [{ type: 'text', content: 'Hello' }] }],
})

/** The same config with one mistake: no component type is spelled `headline`. */
const JSON_REPORT_UNKNOWN_TYPE_CONFIG = JSON.stringify({
  name: 'json-report-app',
  pages: [{ path: '/', name: 'Home', components: [{ type: 'headline', content: 'Hello' }] }],
})

/**
 * A VALID config that nonetheless has something to say: a face field that
 * decodes and then reaches no renderer (`collectSupersededDesignNotices`).
 */
const JSON_REPORT_NOTICE_CONFIG = JSON.stringify({
  name: 'json-report-app',
  design: { typeScale: { families: { body: { family: 'Inter', lineHeight: '1.5' } } } },
  pages: [{ path: '/', name: 'Home', components: [{ type: 'text', content: 'Hello' }] }],
})

/** Every string entry of `files`, which is the only form this asserts on. */
const reportedFiles = (report: JsonReport): readonly string[] =>
  (report.files ?? []).filter((file): file is string => typeof file === 'string')

/**
 * CLI-VALIDATE-039 — a valid config reports as one JSON document and nothing else.
 *
 * GIVEN a one-page config with nothing wrong with it
 * WHEN `sovrium validate <config> --json` runs
 * THEN stdout parses as a single JSON document reading `valid: true` with an
 *      empty `findings`, the prose success line is absent from stdout, and the
 *      exit code is still 0.
 *
 * ## The control comes first, and it is not ceremony
 *
 * The same config is validated WITHOUT the flag before anything else. Without
 * that, a later `valid: false` would be ambiguous between "the channel is
 * wrong" and "the fixture was never valid" — and the second is the easier
 * mistake to make, since this config is the baseline every other criterion
 * here perturbs.
 *
 * ## Why "nothing else on stdout" is the assertion rather than a preference
 *
 * The caller is a program running this command and parsing what comes back.
 * One stray human-readable line — a success banner, a discovered-config notice,
 * an update nag — and the parse throws for a reason that has nothing to do with
 * the config. `JSON.parse` succeeding over the WHOLE stream is what proves the
 * stream is clean; asserting on a substring would not.
 */
const expectValidConfigToReportAsJson = async (): Promise<void> => {
  // Control: the fixture really is valid in the mode that already works.
  const prose = await validateConfig(JSON_REPORT_VALID_CONFIG)
  expect(
    prose.exitCode,
    `the baseline fixture does not validate even in prose mode, so this run could not tell a ` +
      `broken channel from a broken fixture:\n${prose.stderr}`
  ).toBe(0)
  expect(prose.stdout).toContain('Valid configuration')

  const result = await validateConfigAsJson(JSON_REPORT_VALID_CONFIG)
  const report = expectJsonReport(
    result,
    'stdout is not a JSON document, so there is no machine-readable channel: a caller has ' +
      'nothing to parse and must go back to scraping prose'
  )

  expect(report.valid, `a config that validates in prose mode reports \`valid: false\``).toBe(true)
  expect(report.findings, `a valid config carries findings`).toEqual([])
  expect(report.notices).toEqual([])

  // The prose line must not ride along on the same stream.
  expect(
    result.stdout,
    `the human success line is still on stdout beside the JSON, so the stream is not parseable`
  ).not.toContain('Valid configuration')

  expect(result.exitCode, `--json changed the exit code of a valid config`).toBe(0)
}

/**
 * CLI-VALIDATE-040 — a finding carries the path, the message, the severity and
 * the real accepted values.
 *
 * GIVEN a config whose only mistake is a component `type` that does not exist
 * WHEN `--json` runs
 * THEN `valid` is `false`, the exit code is still 1, and a finding names
 *      `pages[0].components[0]`, says `headline`, reads `severity: "error"`,
 *      and lists the accepted `type` values read off the schema.
 *
 * ## `accepted` is the field that has to be right
 *
 * `path` tells the caller where to look; `accepted` is the only field that
 * tells it what to write instead. CLI-VALIDATE-031 already pins that the prose
 * report enumerates those values IN FULL, because a truncated list reads as an
 * exhaustive one and sends an author — or an AI acting on it unattended — away
 * from a legal value with confidence. The same argument is stronger here, since
 * the reader cannot notice that a list looks suspiciously short. So this asserts
 * both a real value the schema accepts and an absence of elision, over a list
 * whose length is checked rather than assumed.
 *
 * The values are read off the AST (`collectDecodeFindings`), so an assertion on
 * two of them is an assertion that the walk ran at all — a hand-built stub
 * would have to reproduce the catalogue to pass.
 */
const expectUnknownTypeToReportAsJsonFinding = async (): Promise<void> => {
  const result = await validateConfigAsJson(JSON_REPORT_UNKNOWN_TYPE_CONFIG)
  const report = expectJsonReport(
    result,
    'stdout is not a JSON document, so a refusal reaches its caller only as prose'
  )

  expect(report.valid).toBe(false)

  const findings = report.findings ?? []
  expect(
    findings.length,
    `the refusal published no findings, so the caller learns only that SOMETHING was wrong:\n` +
      `${JSON.stringify(report)}`
  ).toBeGreaterThan(0)

  const finding = findings[0] ?? {}
  expect(
    finding.path,
    `the finding does not locate the mistake; published findings were ${JSON.stringify(findings)}`
  ).toBe('pages[0].components[0]')
  expect(typeof finding.message).toBe('string')
  expect(String(finding.message)).toContain('headline')
  expect(finding.severity).toBe('error')

  const accepted = (finding.accepted ?? []).filter(
    (value): value is string => typeof value === 'string'
  )
  expect(
    accepted,
    `the finding lists no accepted values, so the caller is told what is wrong and not what ` +
      `to write instead`
  ).toContain('text')
  expect(accepted).toContain('customHTML')
  expect(
    accepted.length,
    `the accepted list is suspiciously short (${accepted.length}) — a truncated list reads as ` +
      `the complete set and sends a caller away from a legal value`
  ).toBeGreaterThan(20)
  expect(accepted, `the accepted list is elided`).not.toContain('...')

  expect(result.exitCode, `--json changed the exit code of an invalid config`).toBe(1)
}

/**
 * CLI-VALIDATE-041 — a finding inside a `$ref` partial names that partial, and
 * `files` lists the whole graph.
 *
 * GIVEN `app.json` whose `pages[0]` is a `$ref` to `config/home.json`, and the
 *       mistake lives in the partial
 * WHEN `--json` runs against the root
 * THEN the finding carries `sourceFile: "home.json"`, and `files` lists both
 *      the root and the partial.
 *
 * ## Why `sourceFile` is not redundant with `path`
 *
 * `pages[0].components[0]` is a position in the RESOLVED document — a document
 * that exists in no file and that the author never opened. In a split config
 * the path alone sends the reader to the root, where there is nothing to fix.
 * This is the same attribution CLI-VALIDATE-015 pins for the prose report,
 * carried into the channel rather than re-derived, so an editor can open the
 * right buffer without parsing a sentence.
 *
 * ## Why `files` is asserted here and not on the single-file criteria
 *
 * A one-file config makes `files` true by accident: any implementation that
 * echoes the argument passes. The split config is the first shape where the
 * field carries information the caller could not already compute — which is
 * also what it is for, since a caller that wants to watch the right set has no
 * other way to learn what the root pulled in.
 */
const expectRefFindingToNameItsPartial = async (): Promise<void> => {
  const fixture = await createRefConfigFixture({ type: 'headline', content: 'Hello' })
  try {
    const result = await captureCliCommand('validate', [fixture.appPath, '--json'])
    const report = expectJsonReport(
      result,
      'stdout is not a JSON document, so a split config cannot tell its caller which partial ' +
        'to open'
    )

    expect(report.valid).toBe(false)

    const findings = report.findings ?? []
    expect(findings.length, `the refusal published no findings`).toBeGreaterThan(0)
    expect(
      findings[0]?.sourceFile,
      `the finding does not name the $ref partial the mistake lives in, so its path points at ` +
        `a resolved document the author never opened:\n${JSON.stringify(findings)}`
    ).toBe('home.json')

    const files = reportedFiles(report)
    expect(
      files.some((file) => file.endsWith('app.json')),
      `\`files\` does not list the config root; published files were ${JSON.stringify(files)}`
    ).toBe(true)
    expect(
      files.some((file) => file.endsWith('home.json')),
      `\`files\` does not list the $ref partial the verdict actually covered, so a caller ` +
        `cannot learn what to watch without re-resolving the graph itself`
    ).toBe(true)

    expect(result.exitCode).toBe(1)
  } finally {
    await fixture.cleanup()
  }
}

/**
 * CLI-VALIDATE-042 — a notice is published without failing the run.
 *
 * GIVEN a VALID config declaring `design.typeScale.families.body.lineHeight` —
 *       a field that decodes and then reaches no renderer
 * WHEN `--json` runs
 * THEN `valid` is `true`, the exit code is 0, `findings` is empty, `notices`
 *      names the superseded path, and the prose `Notice:` header is absent
 *      from stdout.
 *
 * ## The two channels must not collapse into one
 *
 * A notice is not a refusal: the config is valid, it ships, and it keeps
 * shipping. Folding it into `findings` would make a caller that treats findings
 * as failures reject a working config, and a deploy gate that fails on a
 * working config is the one thing this command must never do — which is
 * precisely why `ValidationOutcome` keeps `errors` and `notices` apart all the
 * way to the print site.
 *
 * ## Why the `Notice:` header is asserted absent
 *
 * In prose mode the notice prints on stderr specifically so stdout stays one
 * clean line. The same discipline is what keeps stdout parseable here, and it
 * is the likeliest thing to be lost: the notice already has a printer, and
 * reusing it is a one-line change that would corrupt every `--json` caller
 * while leaving the human output perfect.
 */
const expectSupersededKeyToReportAsNotice = async (): Promise<void> => {
  const result = await validateConfigAsJson(JSON_REPORT_NOTICE_CONFIG)
  const report = expectJsonReport(
    result,
    'stdout is not a JSON document for a config that is merely noticed, not refused'
  )

  expect(
    report.valid,
    `a superseded key was treated as a refusal — a deploy gate would now fail on a working config`
  ).toBe(true)
  expect(report.findings, `a notice was published as a finding`).toEqual([])

  const notices = (report.notices ?? []).filter(
    (notice): notice is string => typeof notice === 'string'
  )
  expect(
    notices.length,
    `the superseded key produced no notice, so the channel is silent about a declaration that ` +
      `validates and then reaches nothing:\n${JSON.stringify(report)}`
  ).toBeGreaterThan(0)
  expect(notices.join('\n')).toContain('design.typeScale.families.body.lineHeight')

  expect(
    result.stdout,
    `the prose notice header leaked onto stdout beside the JSON, so the stream is not parseable`
  ).not.toContain('Notice:')

  expect(result.exitCode, `a notice changed the exit code of a valid config`).toBe(0)
}

/**
 * A component type nothing is spelled like — the everyday typo, whose value
 * the finding is ALLOWED to name.
 *
 * `no-such-component-type` rather than a secret-shaped string, because this
 * config is the control for the carve-out rather than a leak case.
 */
const unknownComponentTypeConfig = (): string =>
  JSON.stringify({
    name: 'machine-channel-app',
    pages: [{ path: '/', name: 'Home', components: [{ type: 'no-such-component-type' }] }],
  })

/** Every finding message the report carries, joined for substring checks. */
const findingText = (report: JsonReport): string =>
  (report.findings ?? []).map((finding) => String(finding.message ?? '')).join('\n')

/**
 * The credential a mistyped config hands the decoder.
 *
 * `EXAMPLE` rather than a realistic-looking key: the string has to be
 * greppable in a failure message and must never read as a real secret that
 * escaped into a repository.
 */
const LEAKED_SECRET = 'sk_live_EXAMPLE'

/**
 * `env:` written as a MAPPING instead of a list — the everyday mistake, and
 * the one whose value is a credential by definition.
 *
 * `validate --json` names the expected type and the offending key, never the
 * value.
 */
const envAsObjectConfig = (): string =>
  JSON.stringify({
    name: 'machine-channel-app',
    env: { STRIPE_SECRET_KEY: LEAKED_SECRET },
    pages: [{ path: '/', name: 'Home', components: [{ type: 'text', content: 'Hello' }] }],
  })

/**
 * An `onRowClick` whose value fits neither accepted variant, carrying the
 * secret inside it.
 *
 * A different PRODUCER from the config above, which is why it is a separate
 * criterion: this one reaches the structured `UnionMismatchFinding` and is
 * echoed by `findingMessage` → `mismatchLines`, while the config above falls
 * through to `messageAsConfigFinding` over the decoder's own message. A single
 * test would exercise only one of the two.
 *
 * `RowClickAction` is titled all the way through, so `accepted` comes back as
 * `["Navigate Action", "Open Sheet Action"]` — human names, NOT values an
 * author may write. That is precisely why the rejected input here is data
 * rather than a failed member name, and so why it is stripped while -047's is
 * kept.
 */
const secretInRejectedUnionValueConfig = (): string =>
  JSON.stringify({
    name: 'machine-channel-app',
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        path: '/deals',
        name: 'Deals',
        components: [
          {
            type: 'table',
            dataSource: { table: 'deals' },
            onRowClick: { type: LEAKED_SECRET },
          },
        ],
      },
    ],
  })

/**
 * CLI-VALIDATE-045 — `--json` names the expected shape, never the value.
 *
 * GIVEN a config whose `env:` is a mapping holding `sk_live_EXAMPLE`
 * WHEN the same config is validated twice — once for a person, once with
 *      `--json` for a program
 * THEN the PROSE run still echoes the value (`reportInput` is unchanged),
 *      and the `--json` document does not contain it anywhere — while its
 *      findings still name the expected type and the offending key.
 *
 * ## Why the prose assertion is the first one
 *
 * Without it, this criterion passes for the wrong reason forever. A config
 * that never reached the decoder, a flag that stopped being accepted, a
 * `--json` run that printed `{}` — each produces a document with no secret in
 * it and none of them is the behaviour under test. Asserting the value IS
 * present on the channel that is allowed to have it proves the value made it
 * as far as a message, so its absence from the other channel means it was
 * removed rather than never produced.
 *
 * ## Why `--json` counts as a machine channel even though a person can run it
 *
 * The flag exists so a program can read the verdict, and the header of
 * `printJsonReport` says so: "the caller is a program running this command
 * and parsing what comes back". Where that output then goes — a CI log, a
 * shell's error panel, an AI's transcript — is chosen by the caller, not by
 * the operator holding the terminal. The prose report is the channel with a
 * known reader; this one is not.
 */
const expectJsonFindingsToOmitTheConfigValue = async (): Promise<void> => {
  const config = envAsObjectConfig()

  // Positive control: the value genuinely reaches a message, on the one
  // channel whose reader is the operator who wrote the file.
  const prose = await validateConfig(config)
  expect(prose.exitCode).toBe(1)
  expect(
    prose.stderr,
    `the prose report no longer echoes the offending value, so this run cannot say whether ` +
      `the JSON channel stripped it or the decoder simply stopped reporting input at all ` +
      `(reportInput in decode-app-config.ts)`
  ).toContain(LEAKED_SECRET)

  const result = await validateConfigAsJson(config)
  const report = expectJsonReport(
    result,
    'validate --json did not write one JSON document for a refused config'
  )
  expect(report.valid).toBe(false)
  expect(
    (report.findings ?? []).length,
    `the refusal was published with no findings, so its emptiness — rather than any ` +
      `stripping — would explain the absence asserted below`
  ).toBeGreaterThan(0)

  // THEN: the credential is absent from the WHOLE document, not merely from
  // the first finding. The fallback path splits one decoder message across
  // two findings, so a check scoped to `findings[0]` would miss the copy.
  expect(
    result.stdout,
    `validate --json published the config's own value: a credential written at the wrong ` +
      `key now travels wherever this document travels — a CI log, the shell's error panel, ` +
      `an AI transcript. Findings were:\n${JSON.stringify(report.findings, undefined, 2)}`
  ).not.toContain(LEAKED_SECRET)

  // AND: what remains is still actionable. Stripping the value must not
  // degrade the finding to "something is wrong somewhere".
  const text = findingText(report)
  expect(
    text,
    `the findings no longer name the expected type, so the reader learns neither the value ` +
      `nor the shape:\n${text}`
  ).toContain('Expected array')
  expect(
    text,
    `the findings no longer name the offending key, so an editor has nothing to underline ` +
      `and an AI has nothing to re-open:\n${text}`
  ).toContain('env')
}

/**
 * CLI-VALIDATE-046 — a rejected union value is not echoed either.
 *
 * GIVEN a `table` whose `onRowClick` is `{ "type": "sk_live_EXAMPLE" }` —
 *       neither accepted variant
 * WHEN the config is validated with `--json`
 * THEN the document does not contain the value, while the finding still sits
 *      at `pages[0].components[0].onRowClick`, still names
 *      `Expected RowClickAction`, and still lists both accepted variants —
 *      with the prose run echoing it as the control.
 *
 * ## Why this value is data where -047's is a member name
 *
 * `accepted` decides it, and it is the finding's own field rather than a
 * judgement about the string. Here it comes back as
 * `["Navigate Action", "Open Sheet Action"]` — human titles, which no author
 * can write into a config. So the rejected input was not compared against an
 * enumerated set of writable literals; it was compared against two SHAPES,
 * and what fits neither is an arbitrary object whose leaves are whatever
 * happened to be in the file. That is the definition of free-form data.
 *
 * ## Why this is a second criterion and not a second assertion
 *
 * It travels a different producer. CLI-VALIDATE-045 exercises
 * `messageAsConfigFinding`, the fallback over the decoder's own message; this
 * one exercises `findingMessage` → `mismatchLines` over a structured
 * `UnionMismatchFinding` whose `got` is built by `renderInput`.
 */
const expectJsonUnionMismatchFindingToOmitTheValue = async (): Promise<void> => {
  const config = secretInRejectedUnionValueConfig()

  // Positive control, for the reason spelled out on -045.
  const prose = await validateConfig(config)
  expect(prose.exitCode).toBe(1)
  expect(
    prose.stderr,
    `the prose report no longer echoes the rejected union value, so the absence below ` +
      `proves nothing about the JSON channel`
  ).toContain(LEAKED_SECRET)

  const result = await validateConfigAsJson(config)
  const report = expectJsonReport(
    result,
    'validate --json did not write one JSON document for a rejected union value'
  )
  expect(report.valid).toBe(false)

  // Control: the finding under test is the located one about `onRowClick`,
  // not some unrelated complaint that happens to carry no value.
  const located = (report.findings ?? []).find(
    (finding) => finding.path === 'pages[0].components[0].onRowClick'
  )
  expect(
    located,
    `no finding is located at the offending binding; published paths were ` +
      `${JSON.stringify((report.findings ?? []).map((finding) => finding.path))}`
  ).toBeDefined()
  expect(
    String(located?.message ?? ''),
    `the finding no longer names the union it expected, so stripping the value has left the ` +
      `reader with neither what was written nor what was wanted`
  ).toContain('RowClickAction')
  expect(
    located?.accepted,
    `the finding no longer lists the accepted variants — the one field that says what may be ` +
      `written instead`
  ).toContain('Navigate Action')

  // THEN: the value itself is gone from the whole document.
  expect(
    result.stdout,
    `validate --json echoed the rejected value verbatim, so whatever an AI put at a union ` +
      `binding travels on the machine channel:\n${result.stdout}`
  ).not.toContain(LEAKED_SECRET)
}

/**
 * CLI-VALIDATE-047 — the everyday typo IS still named. The over-stripping
 * control.
 *
 * GIVEN a component whose `type` is `no-such-component-type`
 * WHEN the config is validated with `--json`
 * THEN the finding still NAMES that value, alongside the closed list of
 *      accepted `type` values it was checked against.
 *
 * ## Why this criterion exists
 *
 * Deleting every value from every message would satisfy -045 and -046, and
 * would also delete the one fact the browser error overlay is built around:
 * CLI-START-WATCH-DEV-015 asserts the overlay paints `no-such-component-type`,
 * and a reader told only "unknown component type" has to go back to the file
 * to find out which one.
 *
 * So this is the line drawn from the other side. A value compared against a
 * closed set of writable literals the finding publishes in full is a failed
 * member name, and naming it is what makes the diagnosis usable. The two
 * criteria above cover every position where that is not true.
 */
const expectJsonFindingToNameARejectedComponentType = async (): Promise<void> => {
  const result = await validateConfigAsJson(unknownComponentTypeConfig())
  const report = expectJsonReport(
    result,
    'validate --json did not write one JSON document for an unknown component type'
  )
  expect(report.valid).toBe(false)

  const located = (report.findings ?? []).find(
    (finding) => finding.path === 'pages[0].components[0]'
  )
  expect(
    located,
    `no finding is located at the offending component; published paths were ` +
      `${JSON.stringify((report.findings ?? []).map((finding) => finding.path))}`
  ).toBeDefined()

  // THEN: the value is named. This is the control for -045 and -046.
  expect(
    String(located?.message ?? ''),
    `the finding no longer names the type that was written, so the browser overlay ` +
      `(CLI-START-WATCH-DEV-015) can no longer show a reader which of their component types ` +
      `was rejected`
  ).toContain('no-such-component-type')

  // AND: the closed list it was checked against travels with it — which is
  // what makes naming the value safe rather than merely helpful.
  expect(
    located?.accepted,
    `the finding does not publish the accepted type values, so the value it names is not ` +
      `demonstrably a failed member of a closed set`
  ).toContain('text')
}

/**
 * CLI-VALIDATE-048..050 — every automation surface that names a table is
 * checked against the declared tables, including in a config that declares NO
 * tables, where every name is wrong, and on the `comment` trigger, which names
 * a table the way `record` does.
 */
const orderDeskConfig = (withTable: boolean): string =>
  JSON.stringify({
    name: 'order-desk',
    ...(withTable
      ? {
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
            },
          ],
        }
      : {}),
    automations: [
      {
        name: 'announce-order',
        trigger: { type: 'record', table: 'orders', events: ['create'] },
        actions: [
          {
            name: 'logOrder',
            type: 'http',
            operator: 'post',
            props: {
              url: 'https://hooks.example.com/orders',
              body: { id: '{{trigger.data.record.id}}' },
            },
          },
        ],
      },
    ],
  })

const supportDeskConfig = (table: string): string =>
  JSON.stringify({
    name: 'support-desk',
    tables: [
      {
        id: 1,
        name: 'tickets',
        fields: [{ id: 1, name: 'subject', type: 'single-line-text' }],
        permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    automations: [
      {
        name: 'notify-on-comment',
        trigger: { type: 'comment', table },
        actions: [
          {
            name: 'logComment',
            type: 'record',
            operator: 'create',
            props: { table: 'tickets', data: { subject: 'New comment' } },
          },
        ],
      },
    ],
  })

const expectRecordTriggerTableCheckedWithoutTables = async (): Promise<void> => {
  const { exitCode, stderr } = await validateConfig(orderDeskConfig(false))
  expect(exitCode).toBe(1)
  expect(stderr).toContain("'announce-order'")
  expect(stderr).toContain("'orders'")
  // The same automation validates once the table is declared: the refusal is
  // about the missing table, not about the automation's shape.
  expect((await validateConfig(orderDeskConfig(true))).exitCode).toBe(0)
}

const expectRecordActionTableCheckedWithoutTables = async (): Promise<void> => {
  const { exitCode, stderr } = await validateConfig(
    JSON.stringify({
      name: 'order-desk',
      automations: [
        {
          name: 'daily-summary',
          trigger: { type: 'cron', expression: '0 7 * * *' },
          actions: [
            {
              name: 'writeSummary',
              type: 'record',
              operator: 'create',
              props: { table: 'daily_summaries', data: { day: '{{trigger.data.date}}' } },
            },
          ],
        },
      ],
    })
  )
  expect(exitCode).toBe(1)
  expect(stderr).toContain("'daily-summary'")
  expect(stderr).toContain("'writeSummary'")
  expect(stderr).toContain("'daily_summaries'")
}

const expectCommentTriggerTableChecked = async (): Promise<void> => {
  const { exitCode, stderr } = await validateConfig(supportDeskConfig('ticket'))
  expect(exitCode).toBe(1)
  expect(stderr).toContain("'notify-on-comment'")
  expect(stderr).toContain("'ticket'")
  // The declared spelling validates: the check must not over-reject.
  expect((await validateConfig(supportDeskConfig('tickets'))).exitCode).toBe(0)
}

test.describe('US-CLI-CONFIG-VALIDATION: Validate Configuration Files via CLI', () => {
  test.describe('Validate Valid Configuration Files', () => {
    test(
      'CLI-VALIDATE-001: validates a valid JSON config and exits 0',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid JSON configuration file with required name field
        const configPath = await createTempConfigFile(JSON.stringify({ name: 'test-app' }), 'json')

        try {
          // WHEN: The validate command is executed with the config file
          const { exitCode, stdout } = await captureCliCommand('validate', [configPath])

          // THEN: It exits successfully and reports the config as valid
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-VALIDATE-002: validates a valid YAML config and exits 0',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid YAML configuration file with required name field
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          // WHEN: The validate command is executed with the YAML config file
          const { exitCode, stdout } = await captureCliCommand('validate', [configPath])

          // THEN: It exits successfully and reports the config as valid
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-VALIDATE-003: validates a valid .yml config and exits 0',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid .yml configuration file with required name field
        const configPath = await createTempConfigFile('name: test-app', 'yml')

        try {
          // WHEN: The validate command is executed with the .yml config file
          const { exitCode, stdout } = await captureCliCommand('validate', [configPath])

          // THEN: It exits successfully and reports the config as valid
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )
  })

  test.describe('Report Validation Errors', () => {
    test(
      'CLI-VALIDATE-004: reports validation error for missing required field and exits 1',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A JSON configuration file missing the required name field
        const configPath = await createTempConfigFile(JSON.stringify({}), 'json')

        try {
          // WHEN: The validate command is executed with the invalid config
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])

          // THEN: It exits with error and reports validation failure
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Validation failed')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-VALIDATE-005: reports validation error for invalid field value and exits 1',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A JSON configuration file with an empty name (invalid value)
        const configPath = await createTempConfigFile(JSON.stringify({ name: '' }), 'json')

        try {
          // WHEN: The validate command is executed with the invalid config
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])

          // THEN: It exits with error and reports validation failure
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Validation failed')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )
  })

  test.describe('Handle File and Format Errors', () => {
    test(
      'CLI-VALIDATE-006: reports parse error for malformed JSON and exits 1',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A file containing malformed JSON syntax
        const configPath = await createTempConfigFile('{invalid json', 'json')

        try {
          // WHEN: The validate command is executed with the malformed file
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])

          // THEN: It exits with error and reports a parse error
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Error')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-VALIDATE-007: reports parse error for malformed YAML and exits 1',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A file containing malformed YAML syntax
        const configPath = await createTempConfigFile(': : : invalid', 'yaml')

        try {
          // WHEN: The validate command is executed with the malformed file
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])

          // THEN: It exits with error and reports a parse error
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Error')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-VALIDATE-008: reports file not found error and exits 1',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A path to a nonexistent configuration file
        // WHEN: The validate command is executed with the nonexistent path
        const { exitCode, stderr } = await captureCliCommand('validate', [
          '/tmp/nonexistent-sovrium-config.json',
        ])

        // THEN: It exits with error and reports file not found
        expect(exitCode).toBe(1)
        expect(stderr).toContain('File not found')
      }
    )

    test(
      'CLI-VALIDATE-009: reports unsupported file format error and exits 1',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A file with an unsupported extension (.txt)
        const configPath = await createTempConfigFile('some content', 'txt')

        try {
          // WHEN: The validate command is executed with the unsupported file
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])

          // THEN: It exits with error and reports unsupported format
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Unsupported')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )
  })

  test.describe('Validate Configs Declaring Every Documented Field Type', () => {
    test(
      'CLI-VALIDATE-010: validates a config declaring a deleted-by field and exits 0',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A soft-delete audit table using the documented `deleted-at` +
        // `deleted-by` pair — a shape AppSchema itself decodes without error
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'soft-delete-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'documents',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                  { id: 3, name: 'removed_by', type: 'deleted-by' },
                ],
              },
            ],
          }),
          'json'
        )

        try {
          // WHEN: The validate command runs against it
          const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])

          // THEN: The config is accepted — the post-decode field-type sweep
          // must not reject a type the schema's own field union accepts
          expect(stderr).not.toContain('Unknown field type')
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(configPath)
        }

        // AND: The sweep still rejects a genuinely unknown multi-segment type.
        // Control — without it, deleting the sweep outright would green the
        // assertions above.
        const bogusPath = await createTempConfigFile(
          JSON.stringify({
            name: 'bogus-field-type-app',
            tables: [
              {
                id: 1,
                name: 'documents',
                fields: [{ id: 1, name: 'removed_by', type: 'web-site' }],
                permissions: {
                  read: 'all',
                  comment: 'all',
                  create: 'all',
                  update: 'all',
                  delete: 'all',
                },
              },
            ],
          }),
          'json'
        )

        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [bogusPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Unknown field type "web-site"')
        } finally {
          await cleanupTempConfigFile(bogusPath)
        }
      }
    )
  })

  test.describe('Reject Action Variants a Handler Does Not Implement', () => {
    test(
      'CLI-VALIDATE-011: rejects an onRowClick action variant the row-click handler ignores',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A config whose table binds `onRowClick` to `fetch` — a well-formed
        // `Action` that the row-click handler does not implement, so it would silently
        // do nothing on every click.
        const ignoredPath = await createTempConfigFile(
          rowClickConfig({ type: 'fetch', url: '/api/ping' }),
          'json'
        )

        try {
          // WHEN: The validate command runs against it
          const { exitCode, stderr } = await captureCliCommand('validate', [ignoredPath])

          // THEN: Validation fails and the report names the property at fault.
          //
          // This test pins the narrowing itself — exit code, offending property,
          // the union it belongs to, and the path. WHICH variants the author may
          // write instead is CLI-VALIDATE-030's subject, kept separate so a
          // regression in either guarantee names itself rather than hiding
          // behind the other.
          //
          // The path is asserted in the report's own dotted form, which CLI-VALIDATE-013
          // and -015 already pin for every other finding.
          expect(exitCode).toBe(1)
          expect(stderr).toContain('onRowClick')
          expect(stderr).toContain('RowClickAction')
          expect(stderr).toContain('pages[0].components[0].onRowClick')
        } finally {
          await cleanupTempConfigFile(ignoredPath)
        }

        // AND: The SAME config with only the `onRowClick` value swapped for a
        // supported variant is accepted. Control — it pins the rejection above
        // to `onRowClick` specifically. Without it the test would still pass if
        // the config were rejected for any unrelated reason, which is exactly
        // how a narrowing regression would hide.
        const supportedPath = await createTempConfigFile(
          rowClickConfig({ type: 'navigate', path: '/deals/$record.id' }),
          'json'
        )

        try {
          const { exitCode, stdout } = await captureCliCommand('validate', [supportedPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(supportedPath)
        }
      }
    )

    test(
      'CLI-VALIDATE-030: names the accepted variants when a union-typed property is rejected',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The same config CLI-VALIDATE-011 rejects — an `onRowClick`
        // bound to a variant the row-click handler does not implement.
        const ignoredPath = await createTempConfigFile(
          rowClickConfig({ type: 'fetch', url: '/api/ping' }),
          'json'
        )

        try {
          // WHEN: The validate command runs against it
          const { exitCode, stderr } = await captureCliCommand('validate', [ignoredPath])

          // THEN: The report names the variants the author MAY write, not just
          // the internal union identifier.
          //
          // Effect's default formatter reports `Expected RowClickAction` instead — a
          // type name that appears nowhere in the config format or the published docs,
          // so the author is told what is wrong but not what to write. The member titles
          // are on the AST, and `excess-property-report.ts` reads them back off
          // `AnyOf.ast.types[].annotations.title`.
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Navigate Action')
          expect(stderr).toContain('Open Sheet Action')

          // AND: no false line buries it. The decoder reports every failing union
          // member, so it would add `Unexpected key with value "table"` once per
          // `Component Reference` branch — each of them wrong, because `type: "table"`
          // is exactly right for the component the author wrote. Those branches simply
          // do not declare `type`. A false error printed above a true one is worse than
          // a verbose one.
          expect(stderr).not.toContain('Unexpected key')
          expect(nonEmptyLines(stderr).length).toBeLessThanOrEqual(MAX_REPORT_LINES)
        } finally {
          await cleanupTempConfigFile(ignoredPath)
        }
      }
    )

    test(
      'CLI-VALIDATE-031: names the legal type values when a component type is unknown',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A config whose only mistake is a component `type` that does not
        // exist. Unlike CLI-VALIDATE-030's `onRowClick`, the component union
        // carries NO member titles, so the titles path cannot answer this one.
        const badPath = await createTempConfigFile(
          JSON.stringify({
            name: 'badcomp-app',
            pages: [
              { path: '/', name: 'Home', components: [{ type: 'badcomp', content: 'hello' }] },
            ],
          }),
          'json'
        )

        try {
          // WHEN: The validate command runs against it
          const { exitCode, stderr } = await captureCliCommand('validate', [badPath])

          // THEN: The author is told which `type` values are legal — the actual
          // strings they have to type — and where.
          //
          // Effect's default formatter would expand every member structurally onto one
          // line, naming neither the legal values nor `type` as the thing at fault. The
          // members are untitled but they all pin a `type` literal, so those literals
          // are reported instead.
          expect(exitCode).toBe(1)
          expect(stderr).toContain("Unknown component type 'badcomp'")
          expect(stderr).toContain('pages[0].components[0]')
          expect(stderr).toContain('table')
          expect(stderr).toContain('customHTML')

          // AND: the list is EXHAUSTIVE, never elided. A truncated list reads as the
          // complete set and sends an author away from a legal value, so a trailing
          // marker here would mislead.
          expect(stderr).not.toContain('...')

          // AND: no false line follows, and no schema shapes are dumped. `readonly`
          // appears only inside a structural expansion.
          expect(stderr).not.toContain('Unexpected key')
          expect(stderr).not.toContain('readonly')
          expect(nonEmptyLines(stderr).length).toBeLessThanOrEqual(MAX_REPORT_LINES)
        } finally {
          await cleanupTempConfigFile(badPath)
        }

        // AND: the same holds when the value OVERLAPS the sibling branch.
        //
        // This second config is not redundant, it is the one that actually
        // discriminates. `pages[0].components[0]` is `PageComponent | Component
        // Reference`, and the reference branch accepts `$ref`, `vars` and `component`
        // but declares no `type`. A bare `content: 'hello'` overlaps none of those, so
        // both branches tie at zero and the right one wins on declaration order alone
        // — the choice is untested. `vars` gives the reference branch real overlap, so
        // it wins on score unless recognising the discriminant outranks it, and the
        // author is told `Unknown property 'type'` — advice that is wrong, since
        // `type` is legal on every real component.
        const overlapPath = await createTempConfigFile(
          JSON.stringify({
            name: 'badcomp-app',
            pages: [
              { path: '/', name: 'Home', components: [{ type: 'badcomp', vars: { a: 'b' } }] },
            ],
          }),
          'json'
        )

        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [overlapPath])

          expect(exitCode).toBe(1)
          expect(stderr).toContain("Unknown component type 'badcomp'")
          expect(stderr).not.toContain("Unknown property 'type'")
        } finally {
          await cleanupTempConfigFile(overlapPath)
        }
      }
    )

    test(
      'CLI-VALIDATE-032: refuses a timeline declaring both children and dataSource, and accepts each shape alone',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: `timeline` is one type whose `dataSource` decides the shape — a
        // structural rail of authored children, or a Gantt of bound records. Declaring
        // BOTH is the one combination refused rather than left inert.
        //
        // Why refused where every other cross-variant key is merely ignored:
        // an ignored `format` on a comments thread costs nothing, but ignored
        // `children` means an author wrote components, laid them out, and will
        // find none of them on the page. The binding wins and the subtree is
        // dropped with no visible symptom, so silence would be a trap.
        //
        // The rule lives in `component-xor-rules.ts` rather than in the schema:
        // `buildComponentUnion` injects `children` per consumer and has no
        // per-branch refinement hook, so an XOR relating an injected key to a
        // declared one is not expressible on the branch at all.
        const bothPath = await createTempConfigFile(
          JSON.stringify({
            name: 'timeline-xor-app',
            tables: [
              {
                name: 'projects',
                fields: [
                  { name: 'name', type: 'single-line-text' },
                  { name: 'start_date', type: 'date' },
                ],
                permissions: {
                  read: 'all',
                  comment: 'all',
                  create: 'all',
                  update: 'all',
                  delete: 'all',
                },
              },
            ],
            pages: [
              {
                path: '/',
                name: 'Home',
                components: [
                  {
                    type: 'timeline',
                    dataSource: { table: 'projects' },
                    props: { startField: 'start_date', labelField: 'name' },
                    children: [{ type: 'text', content: 'Kickoff' }],
                  },
                ],
              },
            ],
          }),
          'json'
        )

        try {
          // WHEN: The validate command runs against it
          const { exitCode, stderr } = await captureCliCommand('validate', [bothPath])

          // THEN: It is refused, at the offending node, naming BOTH keys — an
          // author who is told only "invalid timeline" has to guess which of
          // the two they meant to keep.
          expect(exitCode).toBe(1)
          expect(stderr).toContain('pages[0].components[0]')
          expect(stderr).toContain('`timeline` declares both `children` and `dataSource`')
          expect(stderr).toContain('mutually exclusive')

          // AND: the remedy is stated in BOTH directions, because the config
          // alone cannot say which shape was intended.
          expect(stderr).toContain('drop `dataSource` to keep the authored rail')
          expect(stderr).toContain('drop `children` to keep the record binding')
        } finally {
          await cleanupTempConfigFile(bothPath)
        }

        // AND — THE TWO POSITIVE CONTROLS. Without these the refusal above
        // proves nothing: a rule that rejected every `timeline` outright would
        // satisfy it just as well. Each shape ALONE has to still validate, and
        // both are asserted because the rule names two keys and could be
        // mis-wired to fire on either one on its own.
        const shapesThatMustValidate: readonly (readonly [string, Record<string, unknown>])[] = [
          [
            // The structural rail: authored children, no binding, mounts nothing.
            'timeline-children-app',
            {
              name: 'timeline-children-app',
              pages: [
                {
                  path: '/',
                  name: 'Home',
                  components: [
                    { type: 'timeline', children: [{ type: 'text', content: 'Kickoff' }] },
                  ],
                },
              ],
            },
          ],
          [
            // The record-bound Gantt: a binding, no children.
            'timeline-source-app',
            {
              name: 'timeline-source-app',
              tables: [
                {
                  name: 'projects',
                  fields: [
                    { name: 'name', type: 'single-line-text' },
                    { name: 'start_date', type: 'date' },
                  ],
                  permissions: {
                    read: 'all',
                    comment: 'all',
                    create: 'all',
                    update: 'all',
                    delete: 'all',
                  },
                },
              ],
              pages: [
                {
                  path: '/',
                  name: 'Home',
                  components: [
                    {
                      type: 'timeline',
                      dataSource: { table: 'projects' },
                      props: { startField: 'start_date', labelField: 'name' },
                    },
                  ],
                },
              ],
            },
          ],
        ]

        for (const [appName, config] of shapesThatMustValidate) {
          const configPath = await createTempConfigFile(JSON.stringify(config), 'json')

          try {
            const { exitCode, stdout } = await captureCliCommand('validate', [configPath])

            expect(exitCode, `${appName} must validate`).toBe(0)
            expect(stdout).toContain('Valid')
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        }
      }
    )

    test(
      'CLI-VALIDATE-012: accepts both onRowClick variants the row-click handler implements',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: Each of the two variants the row-click handler actually
        // dispatches on. They are discriminated by DIFFERENT keys (`type` vs
        // `action`), so a narrowing that collapsed them onto one discriminator
        // would over-reject exactly one of the two — which is why both are
        // asserted here, not just one.
        for (const onRowClick of [
          { type: 'navigate', path: '/deals/$record.id' },
          { action: 'openSheet', component: 'deal-detail', props: { width: 620 } },
        ]) {
          const configPath = await createTempConfigFile(rowClickConfig(onRowClick), 'json')

          try {
            // WHEN: The validate command runs against the config
            const { exitCode, stdout } = await captureCliCommand('validate', [configPath])

            // THEN: The config is accepted — narrowing `onRowClick` must not cost an
            // author either of the shapes that work
            expect(exitCode).toBe(0)
            expect(stdout).toContain('Valid')
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        }
      }
    )
  })

  test.describe('Report Unrecognised Properties Usably', () => {
    test(
      'CLI-VALIDATE-013: names the unrecognised property and its config path, without the decoder union-tree noise',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A config whose single mistake is `tag` on a `text` component —
        // the component declares `element`, and `tag` has never existed on it
        const configPath = await createTempConfigFile(textComponentConfig({ tag: 'h1' }), 'json')

        try {
          // WHEN: The validate command runs against it
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])

          // THEN: It is rejected, and the report answers the author's two questions —
          // which property, and where — directly.
          expect(exitCode).toBe(1)
          expect(stderr).toContain('tag')
          expect(stderr).toContain('pages[0].components[0]')

          // AND: none of the decoder's internal traversal reaches the author.
          // Both assertions are guarded by the path assertion above: a reporter
          // that emitted nothing at all would fail there first, so neither can
          // pass by producing silence.
          expect(stderr).not.toContain(DECODER_TREE_NOISE)
          expect(nonEmptyLines(stderr).length).toBeLessThanOrEqual(MAX_REPORT_LINES)
        } finally {
          await cleanupTempConfigFile(configPath)
        }

        // AND: the SAME config with the extra key removed is accepted. Control —
        // it pins the rejection above to `tag` specifically. Without it the test
        // would still pass if the config were rejected for any unrelated reason.
        const cleanPath = await createTempConfigFile(textComponentConfig({}), 'json')

        try {
          const { exitCode, stdout } = await captureCliCommand('validate', [cleanPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(cleanPath)
        }
      }
    )

    test(
      'CLI-VALIDATE-014: suggests the accepted property a near-miss was meant to be and lists the accepted properties',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: `elemnt` — a one-character slip for the accepted `element`
        const typoPath = await createTempConfigFile(textComponentConfig({ elemnt: 'h1' }), 'json')

        try {
          // WHEN: The validate command runs against it
          const { exitCode, stderr } = await captureCliCommand('validate', [typoPath])

          // THEN: The report names the property the author reached for, and
          // lists what the node accepts. Both `responsive` and `visibility` are
          // accepted keys absent from the config itself, so matching them proves
          // an accepted-key LIST rather than an echo of what was written.
          expect(exitCode).toBe(1)
          expect(stderr).toContain("Did you mean 'element'")
          expect(stderr).toContain('Accepted')
          expect(stderr).toContain('responsive')
          expect(stderr).toContain('visibility')
        } finally {
          await cleanupTempConfigFile(typoPath)
        }

        // AND: `tag` — which is close to nothing the node accepts — gets the
        // accepted-key list and NO invented suggestion. Suggestions are
        // edit-distance only; a suggester that always produces something sends
        // the author to the wrong property, which is worse than staying quiet.
        const noMatchPath = await createTempConfigFile(textComponentConfig({ tag: 'h1' }), 'json')

        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [noMatchPath])
          expect(exitCode).toBe(1)
          // Positive first: proves the reporter ran on this config, so the
          // absence assertion below cannot be satisfied by empty output.
          expect(stderr).toContain('Accepted')
          expect(stderr).toContain('element')
          expect(stderr).not.toContain('Did you mean')
        } finally {
          await cleanupTempConfigFile(noMatchPath)
        }
      }
    )

    test(
      'CLI-VALIDATE-015: attributes an unrecognised property to the $ref file the partial came from',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The offending component lives in a `$ref` partial, not in the
        // entry file — so the path alone points at a line the author cannot find
        const broken = await createRefConfigFixture({
          type: 'text',
          content: 'Hello',
          tag: 'h1',
        })

        try {
          // WHEN: The validate command runs against the entry file
          const { exitCode, stderr } = await captureCliCommand('validate', [broken.appPath])

          // THEN: The report names the partial the node actually came from, alongside
          // the property and its path. The `refSources` map that makes this possible is
          // collected at parse time.
          //
          // The source-file assertion comes first deliberately: the path is
          // shared with CLI-VALIDATE-013, so leading with it would make this
          // test's failure indistinguishable from that one's.
          expect(exitCode).toBe(1)
          expect(stderr).toContain('home.json')
          expect(stderr).toContain('tag')
          expect(stderr).toContain('pages[0].components[0]')
        } finally {
          await broken.cleanup()
        }

        // AND: the same two-file `$ref` shape with a clean component validates.
        // Control — it pins the rejection to `tag` rather than to `$ref`
        // resolution being broken, which would produce the same exit code.
        const clean = await createRefConfigFixture({ type: 'text', content: 'Hello' })

        try {
          const { exitCode, stdout } = await captureCliCommand('validate', [clean.appPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await clean.cleanup()
        }
      }
    )

    test(
      'CLI-VALIDATE-016: accepts an unrecognised key inside props and rejects the same key outside props',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: `language` inside `props` — an open passthrough for HTML and
        // ARIA attributes that Sovrium forwards without interpreting
        const insidePath = await createTempConfigFile(
          textComponentConfig({ props: { language: 'ts' } }),
          'json'
        )

        try {
          // WHEN: The validate command runs against it
          const { exitCode, stdout } = await captureCliCommand('validate', [insidePath])

          // THEN: It is accepted — the one deliberate exception to the contract
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(insidePath)
        }

        // AND: the SAME key one level up, outside `props`, is rejected and
        // reported. Control — without it the carve-out above is
        // indistinguishable from the reporter simply not running on this node,
        // which is exactly how the exception would quietly widen into a hole.
        const outsidePath = await createTempConfigFile(
          textComponentConfig({ language: 'ts' }),
          'json'
        )

        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [outsidePath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('language')
          expect(stderr).toContain('pages[0].components[0]')
        } finally {
          await cleanupTempConfigFile(outsidePath)
        }
      }
    )

    test(
      'CLI-VALIDATE-017: reports an unrecognised trigger property in the same named, located, readable format',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: `roles` on a manual trigger, where the property is `requiredRole`.
        // The boot path catches this with a hand-rolled per-trigger allow-list;
        // `validate` reaches it through the strict decode.
        const badPath = await createTempConfigFile(
          manualTriggerConfig({ roles: ['admin'] }),
          'json'
        )

        try {
          // WHEN: The validate command runs against it
          const { exitCode, stderr } = await captureCliCommand('validate', [badPath])

          // THEN: The trigger gets the same treatment a component does. This is
          // the generality assertion: a reporter special-cased to the component
          // union would satisfy CLI-VALIDATE-013 and fail here.
          expect(exitCode).toBe(1)
          expect(stderr).toContain('roles')
          expect(stderr).toContain('automations[0].trigger')
          expect(stderr).toContain('requiredRole')
          expect(stderr).not.toContain(DECODER_TREE_NOISE)
          expect(nonEmptyLines(stderr).length).toBeLessThanOrEqual(MAX_REPORT_LINES)
        } finally {
          await cleanupTempConfigFile(badPath)
        }

        // AND: the same automation with the property spelled correctly is
        // accepted. Control — it pins the rejection to `roles` rather than to
        // the surrounding automation shape.
        const goodPath = await createTempConfigFile(
          manualTriggerConfig({ requiredRole: 'admin' }),
          'json'
        )

        try {
          const { exitCode, stdout } = await captureCliCommand('validate', [goodPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(goodPath)
        }
      }
    )
  })

  test.describe('Check Field References Inside Arrays', () => {
    test(
      'CLI-VALIDATE-020: rejects a form.fields[].field naming an undeclared column, reporting the index and the available fields',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a table-bound edit form whose second input names `emial`. The form
        // decodes, boots and renders that input; it is simply wired to nothing, which on
        // screen is indistinguishable from an input whose record value happens to be
        // empty.
        const typo = contactsPageConfig({
          type: 'form',
          dataSource: { table: 'contacts' },
          fields: [{ field: 'full_name' }, { field: 'emial' }],
          action: EDIT_CONTACT,
        })

        // WHEN: the validate command runs against it
        const { exitCode, stderr } = await validateConfig(typo)

        // THEN: it is refused, and the report is actionable — it names the
        // offending value, the array position, and what the author could have
        // written instead
        expect(exitCode).toBe(1)
        expectUnresolvedFieldReport(stderr, 'form.fields[1].field', 'emial')

        // AND: the same form spelled correctly is accepted. Control — without
        // it, a checker that rejected every table-bound form would pass the
        // assertions above.
        const correct = contactsPageConfig({
          type: 'form',
          dataSource: { table: 'contacts' },
          fields: [{ field: 'full_name' }, { field: 'email' }],
          action: EDIT_CONTACT,
        })
        const accepted = await validateConfig(correct)
        expect(accepted.exitCode).toBe(0)
        expect(accepted.stdout).toContain('Valid')
      }
    )

    test(
      'CLI-VALIDATE-021: refuses the retired data-form spelling by name and sends the author to form',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // `data-form` is a retired spelling: one `form` covers both modes — table-bound when it
        // declares a `dataSource`, static when it does not. A config still spelling it is refused
        // BY NAME, with a migration naming `form`. This is the end-to-end coverage of the
        // `retired-types.ts` table at the CLI seam, which is what an author holding an unmigrated
        // config meets.
        //
        // GIVEN: the same table-bound edit form as `-020`, correctly spelled
        // in every respect EXCEPT that its `type` is the retired literal
        const retired = contactsPageConfig({
          type: 'data-form',
          dataSource: { table: 'contacts' },
          fields: [{ field: 'email' }],
          action: EDIT_CONTACT,
        })

        // WHEN: the validate command runs against it
        const { exitCode, stderr } = await validateConfig(retired)

        // THEN: it is refused, at the offending node, and told where the type
        // went. Naming the DESTINATION is the whole point of the table: without
        // it the author holds a config the product no longer reads and has no
        // way to know which of the remaining names is the one they wanted.
        expect(exitCode).toBe(1)
        expect(stderr).toContain("Unknown component type 'data-form'")
        expect(stderr).toContain('pages[0].components[0]')
        expect(stderr).toContain('`data-form` is now `form`.')
        expect(stderr).toContain('rename the `type` to `form`')

        // AND: the accepted-values list is SUPPRESSED for a retired name.
        //
        // This is the clause that pins the retirement branch rather than the
        // generic unknown-discriminant one. The generic branch prints every
        // legal `type` on one line — a wall of names, none of which answers the
        // question the author is holding, since they did not mistype.
        expect(stderr).not.toContain('Accepted type values:')

        // AND — THE POSITIVE CONTROL for that absence, without which it proves
        // nothing. The same config under a name that is a plain TYPO still gets
        // the list, so the silence above is a decision keyed on `data-form` and
        // not a reporter that stopped printing. Shape-identical on purpose:
        // branch selection scores on key overlap, so holding every key fixed
        // and moving only the `type` string is what isolates the name.
        const typo = await validateConfig(
          contactsPageConfig({
            type: 'data-frm',
            dataSource: { table: 'contacts' },
            fields: [{ field: 'email' }],
            action: EDIT_CONTACT,
          })
        )
        expect(typo.exitCode).toBe(1)
        expect(typo.stderr).toContain("Unknown component type 'data-frm'")
        expect(typo.stderr).toContain('Accepted type values:')

        // AND: the migration the message prescribes actually completes. The
        // same config with the `type` renamed and NOTHING else changed
        // validates — which is the claim the message makes in as many words,
        // and the one that would move an author from one invalid config to
        // another if it were false.
        const migrated = await validateConfig(
          contactsPageConfig({
            type: 'form',
            dataSource: { table: 'contacts' },
            fields: [{ field: 'email' }],
            action: EDIT_CONTACT,
          })
        )
        expect(migrated.exitCode).toBe(0)
        expect(migrated.stdout).toContain('Valid')
      }
    )

    test(
      'CLI-VALIDATE-022: rejects a kanban card footer field naming an undeclared column',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a kanban whose card footer displays `amont`. The board renders, the
        // cards render, and the footer line is simply blank. The sibling
        // `card.coverImage` is a `$record.*` template and is deliberately NOT checked;
        // `card.footer[]` is a bare field name and is.
        const typo = contactsPageConfig({
          type: 'kanban',
          dataSource: { table: 'contacts' },
          kanbanGroupBy: { field: 'stage' },
          card: { footer: [{ field: 'amont' }] },
        })

        // WHEN: the validate command runs against it
        const { exitCode, stderr } = await validateConfig(typo)

        // THEN: it is refused, naming the nested array position
        expect(exitCode).toBe(1)
        expectUnresolvedFieldReport(stderr, 'kanban.card.footer[0].field', 'amont')

        // AND: the correctly-spelled footer is accepted — the check must not
        // reject a kanban merely for declaring a footer
        const accepted = await validateConfig(
          contactsPageConfig({
            type: 'kanban',
            dataSource: { table: 'contacts' },
            kanbanGroupBy: { field: 'stage' },
            card: { footer: [{ field: 'amount' }] },
          })
        )
        expect(accepted.exitCode).toBe(0)
      }
    )

    test(
      'CLI-VALIDATE-023: rejects a table-bound sheet recordFields entry naming an undeclared column',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a drawer bound to a declared table whose detail pane lists `emial`.
        // Note the key is `name`, not `field` — the same rule, a different spelling. A
        // sheet carrying a `dataSource` IS the record-bound one, and the reported path
        // follows the type literal: `sheet.recordFields[0].name`.
        const typo = contactsPageConfig({
          type: 'sheet',
          id: 'contact-detail',
          dataSource: { table: 'contacts' },
          recordFields: [{ name: 'emial', type: 'email' }],
        })

        // WHEN: the validate command runs against it
        const { exitCode, stderr } = await validateConfig(typo)

        // THEN: it is refused
        expect(exitCode).toBe(1)
        expectUnresolvedFieldReport(stderr, 'sheet.recordFields[0].name', 'emial')

        // AND: the correct spelling is accepted
        const accepted = await validateConfig(
          contactsPageConfig({
            type: 'sheet',
            id: 'contact-detail',
            dataSource: { table: 'contacts' },
            recordFields: [{ name: 'email', type: 'email' }],
          })
        )
        expect(accepted.exitCode).toBe(0)
      }
    )

    /**
     * CARVE-OUT GUARD, not a gap spec.
     *
     * What makes it meaningful is CLI-VALIDATE-023: the SAME `recordFields[].name`
     * path is refused when a table resolves, so this run exercises the
     * system-source short-circuit rather than an absent rule. It is the assertion
     * that stops that checker from breaking the shipped
     * ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-004 spec.
     */
    test(
      'CLI-VALIDATE-024: accepts a system-source-bound sheet whose recordFields name endpoint-envelope keys',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a drawer bound to a system read endpoint rather than a table.
        // Its `recordFields` describe the ENDPOINT envelope — `automationName`
        // and `durationMs` are fields of no declared table, and never will be.
        // A checker that reported them would not be over-strict, it would be
        // wrong: there is no table to check against.
        const systemBound = contactsPageConfig({
          type: 'sheet',
          id: 'run-detail',
          dataSource: {
            system: { endpoint: '/api/admin/automations/runs/:runId', param: 'runId' },
          },
          canEdit: false,
          recordFields: [
            { name: 'automationName', type: 'single-line-text' },
            { name: 'durationMs', type: 'number' },
          ],
        })

        // WHEN: the validate command runs against it
        const { exitCode, stderr } = await validateConfig(systemBound)

        // THEN: it validates, and says nothing about fields not being found.
        // The shipped ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-004 spec
        // asserts the running page carries no such message; this is the same
        // contract one step earlier, at the gate that would have to break it.
        expect(exitCode).toBe(0)
        expect(stderr).not.toContain('not found in table')
      }
    )

    test(
      'CLI-VALIDATE-025: rejects chart series, chartAggregate and kpiAggregate fields naming undeclared columns',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a chart whose series plots `amont`. A chart bound to a missing
        // field draws an empty plot area, which is what a chart over an empty
        // table also draws.
        const seriesConfig = contactsPageConfig({
          type: 'chart',
          chartType: 'bar',
          dataSource: { table: 'contacts' },
          series: [{ field: 'amont' }],
        })

        // WHEN: the validate command runs against it
        const seriesTypo = await validateConfig(seriesConfig)

        // THEN: it is refused
        expect(seriesTypo.exitCode).toBe(1)
        expectUnresolvedFieldReport(seriesTypo.stderr, 'chart.series[0].field', 'amont')

        // AND: `chartAggregate` is checked too. This is the shape the shipped charts use, so a pass
        // that covered only `series[]` would miss the one authors hit.
        const aggregateTypo = await validateConfig(
          contactsPageConfig({
            type: 'chart',
            chartType: 'bar',
            dataSource: { table: 'contacts' },
            chartAggregate: { function: 'sum', field: 'amont', groupBy: 'stage' },
          })
        )
        expect(aggregateTypo.exitCode).toBe(1)
        expectUnresolvedFieldReport(aggregateTypo.stderr, 'chart.chartAggregate.field', 'amont')

        const groupByTypo = await validateConfig(
          contactsPageConfig({
            type: 'chart',
            chartType: 'bar',
            dataSource: { table: 'contacts' },
            chartAggregate: { function: 'count', groupBy: 'staeg' },
          })
        )
        expect(groupByTypo.exitCode).toBe(1)
        expectUnresolvedFieldReport(groupByTypo.stderr, 'chart.chartAggregate.groupBy', 'staeg')

        // AND: the kpi's own aggregate binding is the same grammar and is checked the
        // same way. A pass that covered `chart` and skipped `kpi` would leave the
        // commoner of the two silent.
        const kpiTypo = await validateConfig(
          contactsPageConfig({
            type: 'kpi',
            dataSource: { table: 'contacts' },
            kpiAggregate: { function: 'sum', field: 'amont' },
          })
        )
        expect(kpiTypo.exitCode).toBe(1)
        expectUnresolvedFieldReport(kpiTypo.stderr, 'kpi.kpiAggregate.field', 'amont')

        // AND: a correctly-spelled chart and kpi are accepted
        const accepted = await validateConfig(
          contactsPageConfig(
            {
              type: 'chart',
              chartType: 'bar',
              dataSource: { table: 'contacts' },
              series: [{ field: 'amount' }],
              chartAggregate: { function: 'sum', field: 'amount', groupBy: 'stage' },
            },
            {
              type: 'kpi',
              dataSource: { table: 'contacts' },
              kpiAggregate: { function: 'sum', field: 'amount' },
            }
          )
        )
        expect(accepted.exitCode).toBe(0)
      }
    )

    test(
      'CLI-VALIDATE-026: checks bare-string field arrays — dataSource.fields[]',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: `dataSource.fields` — the fetch projection shared by every data-bound
        // component — names a member as a bare string. A misspelled projection member
        // silently narrows what the server returns, so every consumer of that row
        // renders blank while the config that caused it sits elsewhere.
        //
        // WHEN: the validate command runs against it
        const projectionTypo = await validateConfig(
          contactsPageConfig({
            type: 'table',
            dataSource: { table: 'contacts', fields: ['full_name', 'emial'] },
            columns: [{ field: 'full_name', label: 'Name' }],
          })
        )

        // THEN: the bare-string element is checked exactly as an object one is
        expect(projectionTypo.exitCode).toBe(1)
        expectUnresolvedFieldReport(projectionTypo.stderr, 'dataSource.fields[1]', 'emial')

        // AND: spelled correctly it is accepted
        const accepted = await validateConfig(
          contactsPageConfig({
            type: 'table',
            dataSource: { table: 'contacts', fields: ['full_name', 'email'] },
            columns: [{ field: 'full_name', label: 'Name' }],
          })
        )
        expect(accepted.exitCode).toBe(0)
      }
    )

    /**
     * CARVE-OUT GUARD, not a gap spec — see the note on CLI-VALIDATE-024.
     * Meaningful only alongside CLI-VALIDATE-020, which proves the same
     * `fields[].field` path IS refused once a `dataSource.table` resolves.
     */
    test(
      'CLI-VALIDATE-027: accepts an endpoint-bound form whose fields name JSON request-body keys',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a form posting to an endpoint rather than a table. The schema
        // documents `fields[].field` as "a table column name (table-bound form)
        // OR the JSON body key (endpoint-bound form)" — so here `emailAddress`
        // and `utmSource` are body keys, correct by construction, and belong to
        // no table. The form declares no `dataSource` at all, which is what
        // makes this decidable rather than a guess.
        const endpointBound = contactsPageConfig({
          type: 'form',
          endpoint: { url: '/api/subscribe', method: 'POST' },
          fields: [{ field: 'emailAddress' }, { field: 'utmSource' }],
        })

        // WHEN: the validate command runs against it
        const { exitCode, stderr } = await validateConfig(endpointBound)

        // THEN: it validates. A `contacts` table is declared in this same
        // config, so a checker that fell back to "some table" rather than "the
        // bound table" would reject both body keys here.
        expect(exitCode).toBe(0)
        expect(stderr).not.toContain('not found in table')
      }
    )

    test(
      'CLI-VALIDATE-028: resolves system columns in array positions exactly as in scalar ones',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a form and a kanban footer naming the columns that exist
        // WITHOUT appearing in `fields[]` — the intrinsic primary key, the DDL
        // timestamp in its server spelling, and its camelCase promotion on the
        // client row. All three are real, addressable columns.
        //
        // Consulting `fields[]` alone would reject `dataSource.filter: field 'id'`,
        // the implicit auto-increment primary key. The set of system columns is
        // derived from the DDL generator once, never re-listed by a checker.
        const systemColumns = contactsPageConfig(
          {
            type: 'form',
            dataSource: { table: 'contacts' },
            fields: [{ field: 'email' }, { field: 'created_at' }, { field: 'createdAt' }],
            action: EDIT_CONTACT,
          },
          {
            type: 'kanban',
            dataSource: { table: 'contacts' },
            kanbanGroupBy: { field: 'stage' },
            card: { footer: [{ field: 'id' }, { field: 'updatedAt' }] },
          }
        )

        // WHEN: the validate command runs against it
        const { exitCode, stderr } = await validateConfig(systemColumns)

        // THEN: every one of them resolves
        expect(exitCode).toBe(0)
        expect(stderr).not.toContain('not found in table')

        // AND: a name that is neither declared nor a system column is still refused
        // from the same array position. Control — without it, a checker that skipped
        // array elements entirely would pass the assertions above.
        const stillChecked = await validateConfig(
          contactsPageConfig({
            type: 'form',
            dataSource: { table: 'contacts' },
            fields: [{ field: 'created_at' }, { field: 'creted_at' }],
            action: EDIT_CONTACT,
          })
        )
        expect(stillChecked.exitCode).toBe(1)
        expectUnresolvedFieldReport(stillChecked.stderr, 'form.fields[1].field', 'creted_at')
      }
    )

    test(
      'CLI-VALIDATE-029: checks dataSource filter and sort fields on every data-bound component, not only on table',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: the SAME three-line `dataSource.filter` binding — the same
        // shared `DataSourceSchema` both components spread — written once under
        // a `table` and once under a `kpi`. Only the component type
        // differs, which is what makes the pair of runs below attributable.
        const filter = [{ field: 'staeg', operator: 'eq', value: 'won' }]

        // WHEN: the validate command runs against the table form
        const onDataTable = await validateConfig(
          contactsPageConfig({
            type: 'table',
            dataSource: { table: 'contacts', filter },
            columns: [{ field: 'full_name', label: 'Name' }],
          })
        )

        // THEN: it is refused — this half is the control that proves the rule exists
        // and that `staeg` is genuinely unresolvable rather than accidentally valid
        expect(onDataTable.exitCode).toBe(1)
        expect(onDataTable.stderr).toContain("field 'staeg' not found in table 'contacts'")

        // WHEN: the identical binding is read by a kpi instead
        const onKpi = await validateConfig(
          contactsPageConfig({
            type: 'kpi',
            dataSource: { table: 'contacts', filter },
            kpiAggregate: { function: 'count' },
          })
        )

        // THEN: it is refused too. The rule belongs to the data it describes, not to the component:
        // otherwise one typo would fail loudly under a grid and silently return every row under a
        // KPI tile.
        expect(onKpi.exitCode).toBe(1)
        expectUnresolvedFieldReport(onKpi.stderr, 'kpi.dataSource.filter[0].field', 'staeg')

        // AND: `sort` on a third component type is covered by the same rule
        const onKanban = await validateConfig(
          contactsPageConfig({
            type: 'kanban',
            dataSource: { table: 'contacts', sort: [{ field: 'amont', direction: 'desc' }] },
            kanbanGroupBy: { field: 'stage' },
          })
        )
        expect(onKanban.exitCode).toBe(1)
        expectUnresolvedFieldReport(onKanban.stderr, 'kanban.dataSource.sort[0].field', 'amont')

        // AND: the same bindings spelled correctly are accepted on both. Control
        // — without it, a checker that rejected every non-data-table component
        // carrying a filter would pass every assertion above.
        const accepted = await validateConfig(
          contactsPageConfig(
            {
              type: 'kpi',
              dataSource: {
                table: 'contacts',
                filter: [{ field: 'stage', operator: 'eq', value: 'won' }],
              },
              kpiAggregate: { function: 'count' },
            },
            {
              type: 'kanban',
              dataSource: { table: 'contacts', sort: [{ field: 'amount', direction: 'desc' }] },
              kanbanGroupBy: { field: 'stage' },
            }
          )
        )
        expect(accepted.exitCode).toBe(0)
      }
    )
  })

  // ─── The `field-id-implicit` notice ───────────────────────────────────────
  //
  // A field `id` is optional in config and filled in by ARRAY POSITION when
  // omitted (`autoGenerateFieldIds`). The migration engine diffs by id
  // (`rename-detection.ts`), so inserting a field anywhere but the end shifts
  // every id after it and manufactures a rename cascade between fields nobody
  // renamed. Nobody writes that by hand; an AI asked to "add a field before
  // status" writes it every time.
  //
  // So `validate` says so as a NOTICE — the config is valid, it ships, exit
  // stays 0, stdout stays the single success line, and the guidance goes to
  // stderr where a deploy gate piping stdout never sees it.

  test.describe('Report Implicit Field Ids', () => {
    /** The same table twice, differing ONLY in whether its fields carry ids. */
    const tableWithoutFieldIds = {
      id: 1,
      name: 'contacts',
      fields: [
        { name: 'full_name', type: 'single-line-text' },
        { name: 'email', type: 'email' },
      ],
      permissions: {
        read: 'all',
        comment: 'all',
        create: 'all',
        update: 'all',
        delete: 'all',
      } as const,
    }

    const tableWithFieldIds = {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' },
        { id: 2, name: 'email', type: 'email' },
      ],
      permissions: {
        read: 'all',
        comment: 'all',
        create: 'all',
        update: 'all',
        delete: 'all',
      } as const,
    }

    test(
      'CLI-VALIDATE-043: a table whose fields omit id validates and earns a field-id-implicit notice',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a config whose table declares no field ids
        // WHEN: validate runs against it
        const { exitCode, stdout, stderr } = await validateConfig(
          JSON.stringify({ name: 'implicit-field-ids', tables: [tableWithoutFieldIds] })
        )

        // THEN: it is VALID — refusing would break every config written before
        // ids were explicit, in exchange for no behaviour change on the configs
        // that never insert a field
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid configuration')

        // AND: the notice is on stderr, carries the greppable token, and names
        // the table and a field without an id. "Some field somewhere has no id"
        // is not actionable in a config split across a dozen $ref files.
        expect(stderr).toContain('field-id-implicit')
        expect(stderr).toContain('contacts')
        expect(stderr).toMatch(/full_name|email/)

        // AND: the success line is still the only thing on stdout, so a gate piping it
        // reads nothing new
        expect(stdout).not.toContain('field-id-implicit')
      }
    )

    test(
      'CLI-VALIDATE-044: the same table with explicit field ids earns no such notice',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: the identical table with an id on every field
        //
        // This is the CONTROL for CLI-VALIDATE-043 — a notice implemented as "any
        // config with a table" would fire on every shipped template and teach its
        // readers to ignore notices.
        // WHEN: validate runs against it
        const { exitCode, stdout, stderr } = await validateConfig(
          JSON.stringify({ name: 'explicit-field-ids', tables: [tableWithFieldIds] })
        )

        // THEN: valid, and silent. This control is what stops the notice being
        // implemented as "any config with a table", which would fire on every
        // shipped template and teach its readers to ignore notices.
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid configuration')
        expect(stderr).not.toContain('field-id-implicit')
      }
    )
  })

  // ─── The machine channels never echo a config VALUE (CLI-VALIDATE-045/046) ──
  //
  // `decodeAppConfigObject` decodes with `reportInput: true`, so a type failure
  // renders as `Expected array | undefined, got {…}` — the offending VALUE, which
  // is the part the author acts on.
  //
  // The same refusal also leaves the terminal on
  // four channels a person is not reading: `<lockDir>/status.json`, the
  // unauthenticated `/__sovrium_dev/reload` SSE stream, `validate --json`, and
  // the `_config_validate` MCP tool an AI calls. An `env:`
  // block is where the credentials are, so those four carry the shape and
  // never the value.
  //
  // THE RULE, stated once so all four channels can share it. A
  // `ConfigFinding.message` may name a rejected value ONLY where that value was
  // checked against a closed set of WRITABLE string literals which the same
  // finding publishes in full under `accepted`. Everywhere else the echo is
  // stripped. In the code that is exactly three producers:
  //
  //   unknown-discriminant  KEPT    `Unknown component type 'txt'` — `accepted`
  //                                 lists every legal `type`, so the value is a
  //                                 failed member name, not data (-047).
  //   union-mismatch        STRIPPED `Expected RowClickAction, got {…}` —
  //                                 `accepted` holds human TITLES ("Navigate
  //                                 Action"), not writable values, and the
  //                                 rejected input is an arbitrary shape (-046).
  //   fallback message      STRIPPED `Expected array | undefined, got {…}` — the
  //                                 decoder's own text, any position, any value
  //                                 (-045).
  //
  // The prose `errors` array keeps `reportInput` untouched on all three. An
  // excess-property finding still names the offending KEY, which is structural
  // rather than a value and is the thing the author has to delete;
  // CLI-COMMANDS-MCP-006 and CLI-INIT-REMOTE-009 both pin that.
  //
  // WHY THE CARVE-OUT IS A LINE AND NOT A HEURISTIC. `unionDiscriminantValues`
  // is all-or-nothing by construction: it yields a discriminant only when EVERY
  // member of the union pins a string literal under the SAME property name. So a
  // value reaching that branch was, provably, compared against an enumerated
  // list of names the finding also carries. Where a position accepts free-form
  // data — `env:`, a component's `content`, any struct — the finding takes one of
  // the other two branches and is stripped. Nothing has to guess whether a string
  // "looks like a secret".
  //
  // The carve-out is also load-bearing for CLI-START-WATCH-DEV-015, which asserts
  // that the browser overlay paints the rejected component type: that is the fact
  // which makes the panel worth having for the everyday typo. -047 is the control
  // that stops -045 and -046 being implemented as "remove every value from every
  // message", which would red that criterion and gut the overlay.
  //
  // STRIP RATHER THAN REDACT for the two that are stripped, and the reason is not
  // a preference. Redaction needs a classifier, and the only one in the codebase
  // — `redactAppConfigForReflection` — is PATH-based over a DECODED `App`. A
  // finding exists precisely because the decode FAILED, so there is no decoded
  // `App` to walk and no declared path that applies to an arbitrary rejected
  // value. The value-matching redactor cannot stand in either: in the case below
  // the secret is in no env lookup at all, because the malformed block never
  // became `EnvVar[]`. Stripping needs no classifier and so cannot drift.
  test.describe('Machine-Readable Findings Never Echo a Config Value', () => {
    test(
      'CLI-VALIDATE-045: validate --json names the expected type but not the offending value, while the prose report still echoes it',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(60_000)
        // GIVEN: a config whose `env:` is a mapping holding `sk_live_EXAMPLE`.
        // WHEN: it is validated for a person, then for a program.
        // THEN: the prose run echoes the value (the control proving
        //       `reportInput` still works) and the `--json` document does not —
        //       while still naming `Expected array` and the `env` key.
        await expectJsonFindingsToOmitTheConfigValue()
      }
    )

    test(
      'CLI-VALIDATE-046: a rejected union value is not echoed on the JSON channel, and the accepted variants survive',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(60_000)
        // GIVEN: a `table` whose `onRowClick` fits neither accepted variant and
        //        carries the secret inside it.
        // WHEN: the config is validated with `--json`.
        // THEN: the finding still sits at `…onRowClick`, still names
        //       `RowClickAction` and still lists `Navigate Action`, and the
        //       document does not carry the value — the prose run being the
        //       control.
        await expectJsonUnionMismatchFindingToOmitTheValue()
      }
    )

    test(
      'CLI-VALIDATE-047: a rejected component type is still named, alongside the closed set it was checked against',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        test.setTimeout(60_000)
        // GIVEN: a component whose `type` is `no-such-component-type`.
        //
        // This is the over-stripping CONTROL.
        // WHEN: the config is validated with `--json`.
        // THEN: the finding NAMES the rejected type and publishes the closed list
        //       of accepted values — the fact CLI-START-WATCH-DEV-015's overlay
        //       is built around.
        await expectJsonFindingToNameARejectedComponentType()
      }
    )
  })

  test.describe('Table Names Are Checked Wherever They Appear', () => {
    test(
      'CLI-VALIDATE-033: rejects a kpi whose dataSource.table names an undeclared table',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A dashboard tile counting contacts, with the table name misspelled by
        // one transposed letter. Rendered, the tile would read `0`, which is
        // indistinguishable from a real count of zero.
        //
        // WHEN: The validate command runs against it
        const { exitCode, stderr } = await validateConfig(
          contactsPageConfig({
            type: 'kpi',
            label: 'Total contacts',
            dataSource: { table: 'contatcs' },
            kpiAggregate: { function: 'count' },
          })
        )

        // THEN: Validation fails, naming the component and the real tables
        expect(exitCode).toBe(1)
        expectUnresolvedTableReport(stderr, 'kpi', 'contatcs')

        // AND: The identical tile bound to the DECLARED name still validates. Without
        // this half the test above passes on any rejection at all — a malformed
        // `kpiAggregate`, a reserved path — and would keep passing if every kpi were
        // rejected.
        const accepted = await validateConfig(
          contactsPageConfig({
            type: 'kpi',
            label: 'Total contacts',
            dataSource: { table: 'contacts' },
            kpiAggregate: { function: 'count' },
          })
        )
        expect(accepted.exitCode).toBe(0)
      }
    )

    test(
      'CLI-VALIDATE-034: checks dataSource.table on every component spreading the shared schema',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: One page carrying every component that spreads the shared
        // `DataSourceSchema`, each bound to a DIFFERENT undeclared name.
        //
        // Distinct names on purpose: a rule keyed on the component TYPE rather than on
        // the shared schema would catch the first and miss the rest, and a single
        // shared typo could not tell those two outcomes apart. CLI-VALIDATE-029 pins
        // the same one level down — `dataSource` is one schema spread by eleven types,
        // so the rule has to live on the data it describes, not at the component
        // boundary.
        //
        // WHEN: The validate command runs against it
        const { exitCode, stderr } = await validateConfig(
          contactsPageConfig(
            {
              type: 'chart',
              chartType: 'bar',
              dataSource: { table: 'chart_typo' },
              chartAggregate: { function: 'count', groupBy: 'stage' },
            },
            {
              type: 'kanban',
              dataSource: { table: 'kanban_typo' },
              kanbanGroupBy: { field: 'stage' },
            },
            {
              type: 'event-calendar',
              dataSource: { table: 'calendar_typo' },
              dateField: 'created_at',
            },
            { type: 'gallery', dataSource: { table: 'gallery_typo' } },
            { type: 'list', dataSource: { table: 'list_typo' } },
            {
              type: 'timeline',
              dataSource: { table: 'timeline_typo' },
              props: { startField: 'created_at', labelField: 'full_name' },
            },
            {
              type: 'container',
              dataSource: { table: 'container_typo' },
              children: [{ type: 'text', content: 'row' }],
            },
            {
              type: 'form',
              dataSource: { table: 'form_typo' },
              fields: [{ field: 'email' }],
              action: EDIT_CONTACT,
            },
            {
              type: 'record-field',
              dataSource: { table: 'record_field_typo' },
              props: { field: 'email' },
            }
          )
        )

        // THEN: Every one is reported — stopping at the first is not enough, because
        // an author correcting one typo would meet the next on the following run
        expect(exitCode).toBe(1)
        for (const [componentType, table] of [
          ['chart', 'chart_typo'],
          ['kanban', 'kanban_typo'],
          ['calendar', 'calendar_typo'],
          ['gallery', 'gallery_typo'],
          ['list', 'list_typo'],
          ['timeline', 'timeline_typo'],
          ['container', 'container_typo'],
          ['form', 'form_typo'],
          ['record-field', 'record_field_typo'],
        ] as const) {
          expectUnresolvedTableReport(stderr, componentType, table)
        }
      }
    )

    test(
      'CLI-VALIDATE-035: rejects the bespoke source schemas shaped after the shared one',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A record picker and a detail drawer. Neither spreads
        // `DataSourceSchema` — each declares its own `{ table, ... }` struct shaped
        // after it — so a rule written against the shared schema alone would miss
        // both. `RecordPickerSourceSchema.table` is the surface whose own
        // `description` reads "validated against app.tables", a promise that ships
        // into `sovrium.d.ts` and the public JSON Schema.
        //
        // WHEN: The validate command runs against it
        const { exitCode, stderr } = await validateConfig(
          contactsPageConfig(
            {
              type: 'record-picker',
              dataSource: { table: 'picker_typo', displayField: 'full_name' },
              props: { id: 'owner', label: 'Owner' },
            },
            {
              type: 'sheet',
              id: 'contact-detail',
              dataSource: { table: 'drawer_typo' },
              recordFields: [{ name: 'email', type: 'email' }],
            }
          )
        )

        // THEN: Both are reported
        expect(exitCode).toBe(1)
        expectUnresolvedTableReport(stderr, 'record-picker', 'picker_typo')
        expectUnresolvedTableReport(stderr, 'sheet', 'drawer_typo')

        // AND: Both still validate against the declared table
        const accepted = await validateConfig(
          contactsPageConfig(
            {
              type: 'record-picker',
              dataSource: { table: 'contacts', displayField: 'full_name' },
              props: { id: 'owner', label: 'Owner' },
            },
            {
              type: 'sheet',
              id: 'contact-detail',
              dataSource: { table: 'contacts' },
              recordFields: [{ name: 'email', type: 'email' }],
            }
          )
        )
        expect(accepted.exitCode).toBe(0)
      }
    )

    test(
      'CLI-VALIDATE-036: checks the page-level table bindings the component walk cannot see',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: Three bindings that sit on the PAGE rather than on a component. A
        // page has no `type`, so `collectComponents` never yields one — and a rule
        // that walks only components would not see them.
        //
        // WHEN: The validate command runs against it
        const { exitCode, stderr } = await validateConfig(
          JSON.stringify({
            name: 'page-level-app',
            tables: [CONTACTS_TABLE],
            pages: [
              {
                path: '/detail/:id',
                name: 'Detail',
                dataSource: { table: 'page_source_typo', mode: 'single', param: 'id' },
                components: [{ type: 'text', content: 'Detail' }],
              },
              {
                path: '/profile/:slug',
                name: 'Profile',
                collection: { table: 'collection_typo', slugField: 'full_name' },
                components: [{ type: 'text', content: 'Profile' }],
              },
              {
                path: '/nav',
                name: 'Nav',
                layout: {
                  sidebar: [
                    {
                      dataSource: { table: 'sidebar_typo' },
                      template: { label: 'full_name', href: '/nav/$record.id' },
                    },
                  ],
                },
                components: [{ type: 'text', content: 'Nav' }],
              },
            ],
          })
        )

        // THEN: All three are reported, each naming its own surface
        expect(exitCode).toBe(1)
        expect(stderr).toContain("'page_source_typo'")
        expect(stderr).toContain("'collection_typo'")
        expect(stderr).toContain("'sidebar_typo'")
        expect(stderr).toContain('Available: contacts')
      }
    )

    test(
      'CLI-VALIDATE-037: rejects a crud action table naming an undeclared table',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A button whose crud action writes to a misspelled table. The binding
        // rides on an ACTION rather than on a `dataSource`, so neither the
        // shared-schema rule nor the page-level one reaches it.
        //
        // It also fails differently from a read binding: a misspelled read
        // renders an empty tile, but a misspelled WRITE means a submitted form
        // silently persists nothing the author can find.
        //
        // WHEN: The validate command runs against it
        const { exitCode, stderr } = await validateConfig(
          contactsPageConfig({
            type: 'button',
            content: 'New contact',
            action: { type: 'crud', operation: 'create', table: 'crud_typo' },
          })
        )

        // THEN: The action's table is reported
        expect(exitCode).toBe(1)
        expect(stderr).toContain("'crud_typo'")
        expect(stderr).toContain('Available: contacts')

        // AND: The same button writing to the declared table validates
        const accepted = await validateConfig(
          contactsPageConfig({
            type: 'button',
            content: 'New contact',
            action: CREATE_CONTACT,
          })
        )
        expect(accepted.exitCode).toBe(0)
      }
    )

    test(
      'CLI-VALIDATE-038: accepts every checked surface bound to a declared table, and keeps accepting a $param route reference',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The over-rejection control. Every surface CLI-VALIDATE-033..037
        // teaches to reject, bound correctly this time, in ONE config — so a rule that
        // over-reaches fails here.
        //
        // WHEN: The validate command runs against it
        const accepted = await validateConfig(
          contactsPageConfig(
            {
              type: 'kpi',
              label: 'Total',
              dataSource: { table: 'contacts' },
              kpiAggregate: { function: 'count' },
            },
            {
              type: 'chart',
              chartType: 'bar',
              dataSource: { table: 'contacts' },
              chartAggregate: { function: 'count', groupBy: 'stage' },
            },
            {
              type: 'kanban',
              dataSource: { table: 'contacts' },
              kanbanGroupBy: { field: 'stage' },
            },
            { type: 'event-calendar', dataSource: { table: 'contacts' }, dateField: 'created_at' },
            { type: 'gallery', dataSource: { table: 'contacts' } },
            { type: 'list', dataSource: { table: 'contacts' } },
            {
              type: 'timeline',
              dataSource: { table: 'contacts' },
              props: { startField: 'created_at', labelField: 'full_name' },
            },
            {
              type: 'container',
              dataSource: { table: 'contacts' },
              children: [{ type: 'text', content: 'row' }],
            },
            {
              type: 'form',
              dataSource: { table: 'contacts' },
              fields: [{ field: 'email' }],
              action: EDIT_CONTACT,
            },
            { type: 'record-field', dataSource: { table: 'contacts' }, props: { field: 'email' } },
            {
              type: 'record-picker',
              dataSource: { table: 'contacts', displayField: 'full_name' },
              props: { id: 'owner', label: 'Owner' },
            },
            {
              type: 'sheet',
              id: 'contact-detail',
              dataSource: { table: 'contacts' },
              recordFields: [{ name: 'email', type: 'email' }],
            },
            { type: 'button', content: 'New', action: CREATE_CONTACT }
          )
        )

        // THEN: Every correctly-bound surface still validates
        expect(accepted.exitCode).toBe(0)

        // AND: A `$param.<name>` route reference stays accepted. Which table
        // `/records/:table` binds to is a fact about the REQUEST, not about the
        // config, so there is nothing offline to resolve it against — and a page whose
        // one definition serves every declared table depends on it. A rule keyed on
        // "this name is not in `app.tables`" would break this by construction.
        const routeReference = await validateConfig(
          JSON.stringify({
            name: 'records-explorer',
            tables: [CONTACTS_TABLE],
            pages: [
              {
                path: '/records/:table',
                name: 'Records',
                components: [
                  { type: 'table', dataSource: { table: '$param.table' }, columnsFrom: 'table' },
                  {
                    type: 'kpi',
                    label: 'Rows',
                    dataSource: { table: '$param.table' },
                    kpiAggregate: { function: 'count' },
                  },
                ],
              },
            ],
          })
        )
        expect(routeReference.exitCode).toBe(0)
      }
    )

    test(
      'CLI-VALIDATE-048: rejects a record trigger naming a table when the config declares no tables at all',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: An automation announcing each new order, in a config with no `tables`
        //        key — booted, it would never fire, silently.
        // WHEN: The validate command runs against it, then against the same
        //       config with `orders` declared.
        // THEN: The first run names the automation and the table and exits 1;
        //       the second validates.
        await expectRecordTriggerTableCheckedWithoutTables()
      }
    )

    test(
      'CLI-VALIDATE-049: rejects a record action naming a table when the config declares no tables at all',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A daily job writing a summary row into a table the config never
        //        declares, because it declares none — the run would report
        //        success and the row would never be found.
        // WHEN: The validate command runs against it
        // THEN: It exits 1 naming the automation, the action and the table.
        await expectRecordActionTableCheckedWithoutTables()
      }
    )

    test(
      'CLI-VALIDATE-050: rejects a comment trigger naming an undeclared table',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A notification on each new comment of the support tickets,
        //        spelled `ticket` where the table is `tickets`.
        // WHEN: The validate command runs against it, then against the right
        //       spelling.
        // THEN: The misspelling is refused naming the automation and the table,
        //       exactly as a record trigger's is; the right spelling validates.
        await expectCommentTriggerTableChecked()
      }
    )
  })

  test.describe('Report the Same Verdict to a Program', () => {
    test(
      'CLI-VALIDATE-039: writes one JSON document and nothing else for a valid config',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a one-page config with nothing wrong with it, proven valid in
        //        prose mode first so a later `valid: false` cannot be the fixture.
        // WHEN: `sovrium validate <config> --json` runs.
        // THEN: stdout parses as a single JSON document reading `valid: true`
        //       with an empty `findings`, the prose success line is absent from
        //       stdout, and the exit code is still 0.
        await expectValidConfigToReportAsJson()
      }
    )

    test(
      'CLI-VALIDATE-040: carries the path, message, severity and real accepted values in a finding',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a config whose only mistake is a component `type` that does
        //        not exist.
        // WHEN: `--json` runs.
        // THEN: `valid` is false, the exit code is still 1, and a finding names
        //       `pages[0].components[0]`, says `headline`, reads
        //       `severity: "error"`, and lists the accepted `type` values in
        //       full — the only field that tells the caller what to write.
        await expectUnknownTypeToReportAsJsonFinding()
      }
    )

    test(
      'CLI-VALIDATE-041: attributes a finding to its $ref partial and lists the whole graph',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: `app.json` whose `pages[0]` is a `$ref` to `config/home.json`,
        //        with the mistake living in the partial.
        // WHEN: `--json` runs against the root.
        // THEN: the finding carries `sourceFile: "home.json"` — the file the
        //       author has to open, which the resolved path never names — and
        //       `files` lists both the root and the partial.
        await expectRefFindingToNameItsPartial()
      }
    )

    test(
      'CLI-VALIDATE-042: publishes a superseded-key notice without failing the run',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a VALID config declaring `design.typeScale.families.body.lineHeight`,
        //        which decodes and then reaches no renderer.
        // WHEN: `--json` runs.
        // THEN: `valid` is true with exit 0 and no findings, `notices` names the
        //       superseded path, and the prose `Notice:` header stays off stdout.
        await expectSupersededKeyToReportAsNotice()
      }
    )
  })

  test(
    'CLI-CONFIG-VALIDATION-REGRESSION: complete config validation workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-VALIDATE-001: validates a valid JSON config', async () => {
        const configPath = await createTempConfigFile(JSON.stringify({ name: 'test-app' }), 'json')
        try {
          const { exitCode, stdout } = await captureCliCommand('validate', [configPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-VALIDATE-002: validates a valid YAML config', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yaml')
        try {
          const { exitCode, stdout } = await captureCliCommand('validate', [configPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-VALIDATE-003: validates a valid .yml config', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yml')
        try {
          const { exitCode, stdout } = await captureCliCommand('validate', [configPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-VALIDATE-004: reports error for missing required field', async () => {
        const configPath = await createTempConfigFile(JSON.stringify({}), 'json')
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Validation failed')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-VALIDATE-005: reports error for invalid field value', async () => {
        const configPath = await createTempConfigFile(JSON.stringify({ name: '' }), 'json')
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Validation failed')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-VALIDATE-006: reports parse error for malformed JSON', async () => {
        const configPath = await createTempConfigFile('{invalid json', 'json')
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Error')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-VALIDATE-007: reports parse error for malformed YAML', async () => {
        const configPath = await createTempConfigFile(': : : invalid', 'yaml')
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Error')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-VALIDATE-008: reports file not found error', async () => {
        const { exitCode, stderr } = await captureCliCommand('validate', [
          '/tmp/nonexistent-sovrium-config.json',
        ])
        expect(exitCode).toBe(1)
        expect(stderr).toContain('File not found')
      })

      await test.step('CLI-VALIDATE-009: reports unsupported file format error', async () => {
        const configPath = await createTempConfigFile('some content', 'txt')
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Unsupported')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-VALIDATE-010: validates a config declaring a deleted-by field', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'soft-delete-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'documents',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' },
                  { id: 3, name: 'removed_by', type: 'deleted-by' },
                ],
              },
            ],
          }),
          'json'
        )
        try {
          const { exitCode, stdout } = await captureCliCommand('validate', [configPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-VALIDATE-011: rejects an onRowClick variant the handler ignores', async () => {
        const ignoredPath = await createTempConfigFile(
          rowClickConfig({ type: 'fetch', url: '/api/ping' }),
          'json'
        )
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [ignoredPath])
          // The accepted-variant names are CLI-VALIDATE-030's subject.
          expect(exitCode).toBe(1)
          expect(stderr).toContain('onRowClick')
          expect(stderr).toContain('RowClickAction')
        } finally {
          await cleanupTempConfigFile(ignoredPath)
        }
      })

      await test.step('CLI-VALIDATE-012: accepts both onRowClick variants the handler implements', async () => {
        for (const onRowClick of [
          { type: 'navigate', path: '/deals/$record.id' },
          { action: 'openSheet', component: 'deal-detail', props: { width: 620 } },
        ]) {
          const configPath = await createTempConfigFile(rowClickConfig(onRowClick), 'json')
          try {
            const { exitCode, stdout } = await captureCliCommand('validate', [configPath])
            expect(exitCode).toBe(0)
            expect(stdout).toContain('Valid')
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        }
      })

      {
        await test.step('CLI-CONFIG-VALIDATION-REGRESSION-8: the JSON channel publishes the shape and the position, never the value — CLI-VALIDATE-045: a mistyped env block does not publish its credential', async () => {
          await expectJsonFindingsToOmitTheConfigValue()
        })

        await test.step('CLI-VALIDATE-046: a rejected union value is not echoed, and the accepted variants survive', async () => {
          await expectJsonUnionMismatchFindingToOmitTheValue()
        })

        await test.step('CLI-VALIDATE-047: the everyday typo is still named, with its closed accepted set', async () => {
          await expectJsonFindingToNameARejectedComponentType()
        })
      }

      {
        await test.step('CLI-CONFIG-VALIDATION-REGRESSION-9: every automation surface naming a table is checked, with or without declared tables — CLI-VALIDATE-048: a record trigger is checked when no tables are declared', async () => {
          await expectRecordTriggerTableCheckedWithoutTables()
        })

        await test.step('CLI-VALIDATE-049: a record action is checked when no tables are declared', async () => {
          await expectRecordActionTableCheckedWithoutTables()
        })

        await test.step('CLI-VALIDATE-050: a comment trigger is checked like a record trigger', async () => {
          await expectCommentTriggerTableChecked()
        })
      }

      {
        await test.step('CLI-CONFIG-VALIDATION-REGRESSION-6: the JSON channel reports a verdict, a finding, its source file and a notice — CLI-VALIDATE-039: a valid config is one JSON document and nothing else', async () => {
          await expectValidConfigToReportAsJson()
        })

        await test.step('CLI-VALIDATE-040: a finding carries path, message, severity and the real accepted values', async () => {
          await expectUnknownTypeToReportAsJsonFinding()
        })

        await test.step('CLI-VALIDATE-041: a finding inside a $ref partial names it, and files lists the graph', async () => {
          await expectRefFindingToNameItsPartial()
        })

        await test.step('CLI-VALIDATE-042: a superseded key is a notice, not a failure', async () => {
          await expectSupersededKeyToReportAsNotice()
        })
      }

      {
        await test.step('CLI-CONFIG-VALIDATION-REGRESSION-2: unrecognised properties are reported usably — CLI-VALIDATE-013: should name the unrecognised property and its config path', async () => {
          const configPath = await createTempConfigFile(textComponentConfig({ tag: 'h1' }), 'json')
          try {
            const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
            expect(exitCode).toBe(1)
            expect(stderr).toContain('tag')
            expect(stderr).toContain('pages[0].components[0]')
            expect(stderr).not.toContain(DECODER_TREE_NOISE)
            expect(nonEmptyLines(stderr).length).toBeLessThanOrEqual(MAX_REPORT_LINES)
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })

        await test.step('CLI-VALIDATE-014: suggests the accepted property a near-miss was meant to be', async () => {
          const typoPath = await createTempConfigFile(textComponentConfig({ elemnt: 'h1' }), 'json')
          try {
            const { exitCode, stderr } = await captureCliCommand('validate', [typoPath])
            expect(exitCode).toBe(1)
            expect(stderr).toContain("Did you mean 'element'")
            expect(stderr).toContain('Accepted')
            expect(stderr).toContain('responsive')
          } finally {
            await cleanupTempConfigFile(typoPath)
          }
        })

        await test.step('CLI-VALIDATE-015: attributes the property to the $ref file it came from', async () => {
          const broken = await createRefConfigFixture({ type: 'text', content: 'Hello', tag: 'h1' })
          try {
            const { exitCode, stderr } = await captureCliCommand('validate', [broken.appPath])
            expect(exitCode).toBe(1)
            expect(stderr).toContain('home.json')
            expect(stderr).toContain('pages[0].components[0]')
          } finally {
            await broken.cleanup()
          }
        })

        await test.step('CLI-VALIDATE-016: accepts an unrecognised key inside props and rejects it outside', async () => {
          const insidePath = await createTempConfigFile(
            textComponentConfig({ props: { language: 'ts' } }),
            'json'
          )
          try {
            const { exitCode, stdout } = await captureCliCommand('validate', [insidePath])
            expect(exitCode).toBe(0)
            expect(stdout).toContain('Valid')
          } finally {
            await cleanupTempConfigFile(insidePath)
          }

          const outsidePath = await createTempConfigFile(
            textComponentConfig({ language: 'ts' }),
            'json'
          )
          try {
            const { exitCode, stderr } = await captureCliCommand('validate', [outsidePath])
            expect(exitCode).toBe(1)
            expect(stderr).toContain('language')
            expect(stderr).toContain('pages[0].components[0]')
          } finally {
            await cleanupTempConfigFile(outsidePath)
          }
        })

        await test.step('CLI-VALIDATE-017: reports an unrecognised trigger property in the same format', async () => {
          const badPath = await createTempConfigFile(
            manualTriggerConfig({ roles: ['admin'] }),
            'json'
          )
          try {
            const { exitCode, stderr } = await captureCliCommand('validate', [badPath])
            expect(exitCode).toBe(1)
            expect(stderr).toContain('roles')
            expect(stderr).toContain('automations[0].trigger')
            expect(stderr).not.toContain(DECODER_TREE_NOISE)
          } finally {
            await cleanupTempConfigFile(badPath)
          }
        })
      }

      {
        await test.step('CLI-CONFIG-VALIDATION-REGRESSION-4: array-valued field references are checked wherever they appear, and the two non-table bindings stay accepted — CLI-VALIDATE-020: should reject a form.fields[].field naming an undeclared column', async () => {
          const { exitCode, stderr } = await validateConfig(
            contactsPageConfig({
              type: 'form',
              dataSource: { table: 'contacts' },
              fields: [{ field: 'full_name' }, { field: 'emial' }],
              action: EDIT_CONTACT,
            })
          )
          expect(exitCode).toBe(1)
          expectUnresolvedFieldReport(stderr, 'form.fields[1].field', 'emial')
        })

        // `data-form` is a retired spelling of `form`: this guards the migration
        // message an author with an unmigrated config meets.
        await test.step('CLI-VALIDATE-021: the retired data-form spelling is refused by name, naming form', async () => {
          const { exitCode, stderr } = await validateConfig(
            contactsPageConfig({
              type: 'data-form',
              dataSource: { table: 'contacts' },
              fields: [{ field: 'email' }],
              action: EDIT_CONTACT,
            })
          )
          expect(exitCode).toBe(1)
          expect(stderr).toContain("Unknown component type 'data-form'")
          expect(stderr).toContain('`data-form` is now `form`.')

          const migrated = await validateConfig(
            contactsPageConfig({
              type: 'form',
              dataSource: { table: 'contacts' },
              fields: [{ field: 'email' }],
              action: EDIT_CONTACT,
            })
          )
          expect(migrated.exitCode).toBe(0)
        })

        await test.step('CLI-VALIDATE-022: rejects a kanban card footer field naming an undeclared column', async () => {
          const { exitCode, stderr } = await validateConfig(
            contactsPageConfig({
              type: 'kanban',
              dataSource: { table: 'contacts' },
              kanbanGroupBy: { field: 'stage' },
              card: { footer: [{ field: 'amont' }] },
            })
          )
          expect(exitCode).toBe(1)
          expectUnresolvedFieldReport(stderr, 'kanban.card.footer[0].field', 'amont')
        })

        await test.step('CLI-VALIDATE-023: rejects a table-bound sheet recordFields entry', async () => {
          const { exitCode, stderr } = await validateConfig(
            contactsPageConfig({
              type: 'sheet',
              id: 'contact-detail',
              dataSource: { table: 'contacts' },
              recordFields: [{ name: 'emial', type: 'email' }],
            })
          )
          expect(exitCode).toBe(1)
          expectUnresolvedFieldReport(stderr, 'sheet.recordFields[0].name', 'emial')
        })

        await test.step('CLI-VALIDATE-024: accepts a system-source-bound sheet', async () => {
          const { exitCode, stderr } = await validateConfig(
            contactsPageConfig({
              type: 'sheet',
              id: 'run-detail',
              dataSource: {
                system: { endpoint: '/api/admin/automations/runs/:runId', param: 'runId' },
              },
              canEdit: false,
              recordFields: [{ name: 'automationName', type: 'single-line-text' }],
            })
          )
          expect(exitCode).toBe(0)
          expect(stderr).not.toContain('not found in table')
        })

        await test.step('CLI-VALIDATE-025: rejects chart series, chartAggregate and kpiAggregate fields', async () => {
          const series = await validateConfig(
            contactsPageConfig({
              type: 'chart',
              chartType: 'bar',
              dataSource: { table: 'contacts' },
              series: [{ field: 'amont' }],
            })
          )
          expect(series.exitCode).toBe(1)
          expectUnresolvedFieldReport(series.stderr, 'chart.series[0].field', 'amont')

          const kpi = await validateConfig(
            contactsPageConfig({
              type: 'kpi',
              dataSource: { table: 'contacts' },
              kpiAggregate: { function: 'sum', field: 'amont' },
            })
          )
          expect(kpi.exitCode).toBe(1)
          expectUnresolvedFieldReport(kpi.stderr, 'kpi.kpiAggregate.field', 'amont')

          const aggregate = await validateConfig(
            contactsPageConfig({
              type: 'chart',
              chartType: 'bar',
              dataSource: { table: 'contacts' },
              chartAggregate: { function: 'count', groupBy: 'staeg' },
            })
          )
          expect(aggregate.exitCode).toBe(1)
          expectUnresolvedFieldReport(aggregate.stderr, 'chart.chartAggregate.groupBy', 'staeg')
        })

        await test.step('CLI-VALIDATE-026: checks bare-string field arrays', async () => {
          const { exitCode, stderr } = await validateConfig(
            contactsPageConfig({
              type: 'table',
              dataSource: { table: 'contacts', fields: ['full_name', 'emial'] },
              columns: [{ field: 'full_name', label: 'Name' }],
            })
          )
          expect(exitCode).toBe(1)
          expectUnresolvedFieldReport(stderr, 'dataSource.fields[1]', 'emial')
        })

        await test.step('CLI-VALIDATE-027: accepts an endpoint-bound form', async () => {
          const { exitCode, stderr } = await validateConfig(
            contactsPageConfig({
              type: 'form',
              endpoint: { url: '/api/subscribe', method: 'POST' },
              fields: [{ field: 'emailAddress' }, { field: 'utmSource' }],
            })
          )
          expect(exitCode).toBe(0)
          expect(stderr).not.toContain('not found in table')
        })

        await test.step('CLI-VALIDATE-029: checks dataSource filter and sort on components other than table', async () => {
          const filter = [{ field: 'staeg', operator: 'eq', value: 'won' }]

          // The table half is the control that proves the rule exists and `staeg` is
          // genuinely unresolvable.
          const onDataTable = await validateConfig(
            contactsPageConfig({
              type: 'table',
              dataSource: { table: 'contacts', filter },
              columns: [{ field: 'full_name', label: 'Name' }],
            })
          )
          expect(onDataTable.exitCode).toBe(1)

          const onKpi = await validateConfig(
            contactsPageConfig({
              type: 'kpi',
              dataSource: { table: 'contacts', filter },
              kpiAggregate: { function: 'count' },
            })
          )
          expect(onKpi.exitCode).toBe(1)
          expectUnresolvedFieldReport(onKpi.stderr, 'kpi.dataSource.filter[0].field', 'staeg')
        })

        await test.step('CLI-VALIDATE-028: resolves system columns in array positions', async () => {
          const { exitCode, stderr } = await validateConfig(
            contactsPageConfig({
              type: 'form',
              dataSource: { table: 'contacts' },
              fields: [{ field: 'email' }, { field: 'created_at' }, { field: 'createdAt' }],
              action: EDIT_CONTACT,
            })
          )
          expect(exitCode).toBe(0)
          expect(stderr).not.toContain('not found in table')
        })

        await test.step('CLI-VALIDATE-030: a rejected union-typed property names the accepted VARIANTS', async () => {
          const ignoredPath = await createTempConfigFile(
            rowClickConfig({ type: 'fetch', url: '/api/ping' }),
            'json'
          )
          try {
            const { exitCode, stderr } = await captureCliCommand('validate', [ignoredPath])
            expect(exitCode).toBe(1)

            // The variants the author MAY WRITE, not the internal union identifier
            // -- `RowClickAction` appears nowhere in the config format or the docs.
            expect(stderr).toContain('Navigate Action')
            expect(stderr).toContain('Open Sheet Action')

            // ...and no false line buries it. The decoder reports every failing union
            // member, which would add `Unexpected key with value "table"` lines -- each of
            // them wrong, because that type is exactly right for the component written.
            expect(stderr).not.toContain('Unexpected key')
            expect(nonEmptyLines(stderr).length).toBeLessThanOrEqual(MAX_REPORT_LINES)
          } finally {
            await cleanupTempConfigFile(ignoredPath)
          }

          // Control: the SAME config with only the value swapped for a supported
          // variant is accepted, which pins the rejection to `onRowClick`.
          const supportedPath = await createTempConfigFile(
            rowClickConfig({ type: 'navigate', path: '/deals/$record.id' }),
            'json'
          )
          try {
            const { exitCode, stdout } = await captureCliCommand('validate', [supportedPath])
            expect(exitCode).toBe(0)
            expect(stdout).toContain('Valid')
          } finally {
            await cleanupTempConfigFile(supportedPath)
          }
        })

        await test.step('CLI-VALIDATE-031: an unknown component type names the legal type VALUES', async () => {
          const badPath = await createTempConfigFile(
            JSON.stringify({
              name: 'badcomp-app',
              pages: [
                { path: '/', name: 'Home', components: [{ type: 'badcomp', content: 'hello' }] },
              ],
            }),
            'json'
          )
          try {
            const { exitCode, stderr } = await captureCliCommand('validate', [badPath])
            expect(exitCode).toBe(1)

            // The component union carries no member titles, so the literals each
            // member pins are reported instead -- the actual strings to type.
            expect(stderr).toContain("Unknown component type 'badcomp'")
            expect(stderr).toContain('pages[0].components[0]')
            expect(stderr).toContain('table')
            expect(stderr).toContain('customHTML')

            // EXHAUSTIVE, never elided: a truncated list reads as the complete set
            // and sends an author away from a legal value.
            expect(stderr).not.toContain('...')
            expect(stderr).not.toContain('Unexpected key')
            expect(stderr).not.toContain('readonly')
            expect(nonEmptyLines(stderr).length).toBeLessThanOrEqual(MAX_REPORT_LINES)
          } finally {
            await cleanupTempConfigFile(badPath)
          }
        })

        await test.step('CLI-VALIDATE-032: a timeline declaring both children and dataSource is refused, each shape alone accepted', async () => {
          const bothPath = await createTempConfigFile(
            JSON.stringify({
              name: 'timeline-xor-app',
              tables: [
                {
                  name: 'projects',
                  fields: [
                    { name: 'name', type: 'single-line-text' },
                    { name: 'start_date', type: 'date' },
                  ],
                  permissions: {
                    read: 'all',
                    comment: 'all',
                    create: 'all',
                    update: 'all',
                    delete: 'all',
                  },
                },
              ],
              pages: [
                {
                  path: '/',
                  name: 'Home',
                  components: [
                    {
                      type: 'timeline',
                      dataSource: { table: 'projects' },
                      props: { startField: 'start_date', labelField: 'name' },
                      children: [{ type: 'text', content: 'Kickoff' }],
                    },
                  ],
                },
              ],
            }),
            'json'
          )

          try {
            const { exitCode, stderr } = await captureCliCommand('validate', [bothPath])

            expect(exitCode).toBe(1)
            expect(stderr).toContain('pages[0].components[0]')
            expect(stderr).toContain('`timeline` declares both `children` and `dataSource`')
            expect(stderr).toContain('drop `dataSource` to keep the authored rail')
            expect(stderr).toContain('drop `children` to keep the record binding')
          } finally {
            await cleanupTempConfigFile(bothPath)
          }

          // The control that makes the refusal above non-vacuous: the record
          // binding ALONE still validates, so the rule fires on the pair rather
          // than on `dataSource`.
          const sourceOnlyPath = await createTempConfigFile(
            JSON.stringify({
              name: 'timeline-source-app',
              tables: [
                {
                  name: 'projects',
                  fields: [
                    { name: 'name', type: 'single-line-text' },
                    { name: 'start_date', type: 'date' },
                  ],
                  permissions: {
                    read: 'all',
                    comment: 'all',
                    create: 'all',
                    update: 'all',
                    delete: 'all',
                  },
                },
              ],
              pages: [
                {
                  path: '/',
                  name: 'Home',
                  components: [
                    {
                      type: 'timeline',
                      dataSource: { table: 'projects' },
                      props: { startField: 'start_date', labelField: 'name' },
                    },
                  ],
                },
              ],
            }),
            'json'
          )

          try {
            const { exitCode, stdout } = await captureCliCommand('validate', [sourceOnlyPath])

            expect(exitCode).toBe(0)
            expect(stdout).toContain('Valid')
          } finally {
            await cleanupTempConfigFile(sourceOnlyPath)
          }
        })
      }

      {
        await test.step('CLI-CONFIG-VALIDATION-REGRESSION-5: undeclared table names are refused wherever they are bound, and every correct binding still validates — CLI-VALIDATE-033: a kpi whose dataSource.table names an undeclared table is rejected', async () => {
          const { exitCode, stderr } = await validateConfig(
            contactsPageConfig({
              type: 'kpi',
              label: 'Total contacts',
              dataSource: { table: 'contatcs' },
              kpiAggregate: { function: 'count' },
            })
          )
          expect(exitCode).toBe(1)
          expectUnresolvedTableReport(stderr, 'kpi', 'contatcs')

          // Without this half the rejection above passes on ANY failure — a malformed
          // `kpiAggregate`, a reserved path — and would keep passing if every kpi were
          // rejected.
          const accepted = await validateConfig(
            contactsPageConfig({
              type: 'kpi',
              label: 'Total contacts',
              dataSource: { table: 'contacts' },
              kpiAggregate: { function: 'count' },
            })
          )
          expect(accepted.exitCode).toBe(0)
        })

        await test.step('CLI-VALIDATE-034: every component spreading the shared dataSource schema is checked', async () => {
          // DISTINCT undeclared names per component: a rule keyed on the component TYPE
          // rather than on the shared schema catches the first and misses the rest, and
          // one shared typo could not tell those two outcomes apart.
          const { exitCode, stderr } = await validateConfig(
            contactsPageConfig(
              {
                type: 'chart',
                chartType: 'bar',
                dataSource: { table: 'chart_typo' },
                chartAggregate: { function: 'count', groupBy: 'stage' },
              },
              {
                type: 'kanban',
                dataSource: { table: 'kanban_typo' },
                kanbanGroupBy: { field: 'stage' },
              },
              {
                type: 'event-calendar',
                dataSource: { table: 'calendar_typo' },
                dateField: 'created_at',
              },
              { type: 'gallery', dataSource: { table: 'gallery_typo' } },
              { type: 'list', dataSource: { table: 'list_typo' } },
              {
                type: 'timeline',
                dataSource: { table: 'timeline_typo' },
                props: { startField: 'created_at', labelField: 'full_name' },
              },
              {
                type: 'container',
                dataSource: { table: 'container_typo' },
                children: [{ type: 'text', content: 'row' }],
              },
              {
                type: 'form',
                dataSource: { table: 'form_typo' },
                fields: [{ field: 'email' }],
                action: EDIT_CONTACT,
              },
              {
                type: 'record-field',
                dataSource: { table: 'record_field_typo' },
                props: { field: 'email' },
              }
            )
          )

          // EVERY one reported: stopping at the first is not enough, because an author
          // correcting one typo meets the next on the next run.
          expect(exitCode).toBe(1)
          for (const [componentType, table] of [
            ['chart', 'chart_typo'],
            ['kanban', 'kanban_typo'],
            ['calendar', 'calendar_typo'],
            ['gallery', 'gallery_typo'],
            ['list', 'list_typo'],
            ['timeline', 'timeline_typo'],
            ['container', 'container_typo'],
            ['form', 'form_typo'],
            ['record-field', 'record_field_typo'],
          ] as const) {
            expectUnresolvedTableReport(stderr, componentType, table)
          }
        })

        await test.step('CLI-VALIDATE-035: the bespoke source schemas shaped after the shared one are rejected too', async () => {
          // Neither spreads `DataSourceSchema` — each declares its own `{ table, ... }`
          // struct — so a rule written against the shared schema alone would miss both.
          const { exitCode, stderr } = await validateConfig(
            contactsPageConfig(
              {
                type: 'record-picker',
                dataSource: { table: 'picker_typo', displayField: 'full_name' },
                props: { id: 'owner', label: 'Owner' },
              },
              {
                type: 'sheet',
                id: 'contact-detail',
                dataSource: { table: 'drawer_typo' },
                recordFields: [{ name: 'email', type: 'email' }],
              }
            )
          )
          expect(exitCode).toBe(1)
          expectUnresolvedTableReport(stderr, 'record-picker', 'picker_typo')
          expectUnresolvedTableReport(stderr, 'sheet', 'drawer_typo')
        })

        await test.step('CLI-VALIDATE-036: the page-level bindings the component walk cannot see are checked', async () => {
          // A page has no `type`, so `collectComponents` never yields one — a rule that
          // walks only components would not see them.
          const { exitCode, stderr } = await validateConfig(
            JSON.stringify({
              name: 'page-level-app',
              tables: [CONTACTS_TABLE],
              pages: [
                {
                  path: '/detail/:id',
                  name: 'Detail',
                  dataSource: { table: 'page_source_typo', mode: 'single', param: 'id' },
                  components: [{ type: 'text', content: 'Detail' }],
                },
                {
                  path: '/profile/:slug',
                  name: 'Profile',
                  collection: { table: 'collection_typo', slugField: 'full_name' },
                  components: [{ type: 'text', content: 'Profile' }],
                },
                {
                  path: '/nav',
                  name: 'Nav',
                  layout: {
                    sidebar: [
                      {
                        dataSource: { table: 'sidebar_typo' },
                        template: { label: 'full_name', href: '/nav/$record.id' },
                      },
                    ],
                  },
                  components: [{ type: 'text', content: 'Nav' }],
                },
              ],
            })
          )
          expect(exitCode).toBe(1)
          expect(stderr).toContain("'page_source_typo'")
          expect(stderr).toContain("'collection_typo'")
          expect(stderr).toContain("'sidebar_typo'")
          expect(stderr).toContain('Available: contacts')
        })

        await test.step('CLI-VALIDATE-037: a crud action naming an undeclared table is rejected', async () => {
          // The binding rides on an ACTION rather than a `dataSource`, so neither
          // the shared-schema rule nor the page-level one reaches it — and a
          // misspelled WRITE means a submitted form silently persists nothing.
          const { exitCode, stderr } = await validateConfig(
            contactsPageConfig({
              type: 'button',
              content: 'New contact',
              action: { type: 'crud', operation: 'create', table: 'crud_typo' },
            })
          )
          expect(exitCode).toBe(1)
          expect(stderr).toContain("'crud_typo'")
          expect(stderr).toContain('Available: contacts')
        })

        await test.step('CLI-VALIDATE-038: every correctly-bound surface still validates, and a $param route reference stays accepted', async () => {
          // The over-rejection control: every surface the five steps above teach
          // the checker to refuse, bound correctly this time, in ONE config.
          const accepted = await validateConfig(
            contactsPageConfig(
              {
                type: 'kpi',
                label: 'Total',
                dataSource: { table: 'contacts' },
                kpiAggregate: { function: 'count' },
              },
              {
                type: 'chart',
                chartType: 'bar',
                dataSource: { table: 'contacts' },
                chartAggregate: { function: 'count', groupBy: 'stage' },
              },
              {
                type: 'kanban',
                dataSource: { table: 'contacts' },
                kanbanGroupBy: { field: 'stage' },
              },
              {
                type: 'event-calendar',
                dataSource: { table: 'contacts' },
                dateField: 'created_at',
              },
              { type: 'gallery', dataSource: { table: 'contacts' } },
              { type: 'list', dataSource: { table: 'contacts' } },
              {
                type: 'timeline',
                dataSource: { table: 'contacts' },
                props: { startField: 'created_at', labelField: 'full_name' },
              },
              {
                type: 'container',
                dataSource: { table: 'contacts' },
                children: [{ type: 'text', content: 'row' }],
              },
              {
                type: 'form',
                dataSource: { table: 'contacts' },
                fields: [{ field: 'email' }],
                action: EDIT_CONTACT,
              },
              {
                type: 'record-field',
                dataSource: { table: 'contacts' },
                props: { field: 'email' },
              },
              {
                type: 'record-picker',
                dataSource: { table: 'contacts', displayField: 'full_name' },
                props: { id: 'owner', label: 'Owner' },
              },
              {
                type: 'sheet',
                id: 'contact-detail',
                dataSource: { table: 'contacts' },
                recordFields: [{ name: 'email', type: 'email' }],
              },
              { type: 'button', content: 'New', action: CREATE_CONTACT }
            )
          )
          expect(accepted.exitCode).toBe(0)

          // Which table `/records/:table` binds to is a fact about the REQUEST, not
          // about the config, so there is nothing offline to resolve it against. A rule
          // keyed on "this name is not in `app.tables`" would break this by
          // construction.
          const routeReference = await validateConfig(
            JSON.stringify({
              name: 'records-explorer',
              tables: [CONTACTS_TABLE],
              pages: [
                {
                  path: '/records/:table',
                  name: 'Records',
                  components: [
                    { type: 'table', dataSource: { table: '$param.table' }, columnsFrom: 'table' },
                    {
                      type: 'kpi',
                      label: 'Rows',
                      dataSource: { table: '$param.table' },
                      kpiAggregate: { function: 'count' },
                    },
                  ],
                },
              ],
            })
          )
          expect(routeReference.exitCode).toBe(0)
        })
      }

      {
        await test.step('CLI-CONFIG-VALIDATION-REGRESSION-7: an omitted field id earns a notice, an explicit one earns silence — CLI-VALIDATE-043: an omitted field id is reported on stderr, exit 0', async () => {
          const { exitCode, stdout, stderr } = await validateConfig(
            JSON.stringify({
              name: 'reg-implicit-field-ids',
              tables: [
                {
                  id: 1,
                  name: 'contacts',
                  fields: [
                    { name: 'full_name', type: 'single-line-text' },
                    { name: 'email', type: 'email' },
                  ],
                  permissions: {
                    read: 'all',
                    comment: 'all',
                    create: 'all',
                    update: 'all',
                    delete: 'all',
                  },
                },
              ],
            })
          )
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid configuration')
          expect(stderr).toContain('field-id-implicit')
          expect(stderr).toContain('contacts')
        })

        await test.step('CLI-VALIDATE-044: explicit field ids earn no notice', async () => {
          const { exitCode, stderr } = await validateConfig(
            JSON.stringify({
              name: 'reg-explicit-field-ids',
              tables: [
                {
                  id: 1,
                  name: 'contacts',
                  fields: [
                    { id: 1, name: 'full_name', type: 'single-line-text' },
                    { id: 2, name: 'email', type: 'email' },
                  ],
                  permissions: {
                    read: 'all',
                    comment: 'all',
                    create: 'all',
                    update: 'all',
                    delete: 'all',
                  },
                },
              ],
            })
          )
          expect(exitCode).toBe(0)
          expect(stderr).not.toContain('field-id-implicit')
        })
      }

      {
        await test.step('CLI-CONFIG-VALIDATION-REGRESSION-10: every --json finding can be located by its path alone — CLI-VALIDATE-051: a length finding carries pages[0].meta.title', async () => {
          const result = await validateConfigAsJson(OVERLONG_TITLE_CONFIG)
          const report = expectJsonReport(result, 'stdout is not a JSON document')
          const findings = report.findings ?? []
          expect(findings.every((finding) => finding.path !== '')).toBe(true)
          expect(findings.some((finding) => finding.path === 'pages[0].meta.title')).toBe(true)
        })
      }
    }
  )

  // ── Every finding locatable by its path ─────────────────────

  test(
    'CLI-VALIDATE-051: a --json finding raised by a length check carries its JSON path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a travel blog whose home page title runs past the 60-character limit — the
      // commonest mistake an AI editor makes when it writes a descriptive title
      // WHEN: the config is validated for a program
      const result = await validateConfigAsJson(OVERLONG_TITLE_CONFIG)
      const report = expectJsonReport(result, 'stdout is not a JSON document')

      // THEN: the config is refused (the positive control)…
      expect(report.valid).toBe(false)
      expect(result.exitCode).toBe(1)

      // …and every finding says where it is, so none needs its message parsed to be located
      const findings = report.findings ?? []
      expect(findings.length).toBeGreaterThan(0)
      for (const finding of findings) {
        expect(
          finding.path,
          `a finding has no path; published findings were ${JSON.stringify(findings)}`
        ).not.toBe('')
        expect(String(finding.message)).not.toMatch(/^\s*at \[/)
      }

      // AND: the length finding names the title's own path
      expect(findings.some((finding) => finding.path === 'pages[0].meta.title')).toBe(true)
    }
  )
})
