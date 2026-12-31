/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { templateForImportTool, type TemplateCatalog } from '@/cli/commands/templates-catalog'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  IMPORT_FETCH_BASE_URL_ENV,
  startImportVendorServer,
} from '@/specs/fixtures/import-vendor-server'
import { templatesDir } from '@/specs/fixtures/templates'

/**
 * E2E Tests for `sovrium init <dir> --from <tool>:<source>`
 *
 * Source: docs/user-stories/as-developer/cli/init-from-source.md
 *
 * One command from the tool being left to a running app: the template whose
 * catalogue entry lists the tool in `importFrom`, scaffolded without its demo,
 * then the source fetched read-only and converted into it, with a page per
 * imported table.
 *
 * THE TEMPLATE IS READ FROM THE CATALOGUE, NOT NAMED HERE. CLI-INIT-FROM-004 and
 * -005 resolve the crm template with `templateForImportTool` over the
 * catalogue on disk, the same rule the binary applies. The crm template
 * is the one that lists `airtable` in its `importFrom`.
 *
 * A NAMED TEMPLATE (`--template` beside `--from`, CLI-INIT-FROM-006 onwards) is
 * the one thing a test must name: every slug those tests use sits in
 * `TEMPLATES` below, so a rename in the catalogue is a change there and
 * nowhere else. The lists they compare against are read from the catalogue.
 *
 * The vendor is the fake import server, serving the REAL capture of the
 * `sovrium-fixture-airtable` sandbox base (Projects and Clients) through
 * `SOVRIUM_IMPORT_FETCH_BASE_URL`. No spec calls a real vendor API.
 */

const TEMPLATES_DIR = templatesDir()

/** The pinned Airtable sandbox base. */
const AIRTABLE_BASE_ID = 'appX9kQ2vLmN7'
const AIRTABLE_SOURCE = `airtable:${AIRTABLE_BASE_ID}`
const AIRTABLE_TOKEN = 'patEXAMPLE.not-a-real-token'

/** The one place this file names a template: a catalogue rename is a change here. */
const TEMPLATES = {
  /** Built on tables: another landing place for a base than the tool's own default. */
  stock: 'inventory',
  /** A name `stock` shipped under before, from its `formerly` list. */
  stockFormerName: 'baserow',
  /** Built for forms: it holds imported tables, each with a page. */
  requests: 'client-intake',
  /** Built for automations: it holds no imported table. */
  workflows: 'automations',
} as const

/** The pinned form of the fake vendor: a source that brings answers and no table of its own. */
const TYPEFORM_SOURCE = 'typeform:abc123XY'

/** The bare `--from` flag, never the `--from-url` or `--from-bundle` it prefixes. */
const BARE_FROM_FLAG = /--from(?![-\w])/

/** A parent directory whose `app` child does not exist yet. */
async function freshTarget(label: string): Promise<{
  readonly dir: string
  readonly cleanup: () => Promise<void>
}> {
  const parent = await mkdtemp(join(tmpdir(), `sovrium-init-from-${label}-`))
  return { dir: join(parent, 'app'), cleanup: () => rm(parent, { recursive: true, force: true }) }
}

function readCatalog(): TemplateCatalog {
  return JSON.parse(readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')) as TemplateCatalog
}

/** Every file under a directory, relative and sorted. */
async function listFiles(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .toSorted()
}

/** The concatenated YAML config of a project: app.yaml and every file under config/. */
async function configText(dir: string): Promise<string> {
  const files = (await listFiles(dir)).filter(
    (file) => file === 'app.yaml' || (file.startsWith('config/') && file.endsWith('.yaml'))
  )
  const texts = await Promise.all(files.map((file) => readFile(join(dir, file), 'utf-8')))
  return texts.join('\n')
}

/** CLI-INIT-FROM-001: each conflicting flag is refused, naming both, and nothing is written. */
async function expectConflictingFlagsRefused(): Promise<void> {
  const conflicts: readonly (readonly [string, readonly string[]])[] = [
    ['--from-url', ['--from-url', 'https://example.com/app.yaml']],
    ['--from-bundle', ['--from-bundle', './northwind.sovrium-bundle']],
    ['--typescript', ['--typescript']],
  ]
  for (const [flag, extra] of conflicts) {
    const target = await freshTarget('conflict')
    try {
      const { stdout, stderr, exitCode } = await captureCliCommand(
        'init',
        [target.dir, '--from', AIRTABLE_SOURCE, ...extra],
        { env: { AIRTABLE_TOKEN } }
      )
      expect(exitCode, `--from with ${flag}`).toBe(1)
      const output = `${stdout}\n${stderr}`
      expect(output, `--from with ${flag}: --from is not named`).toMatch(BARE_FROM_FLAG)
      expect(output, `--from with ${flag}: ${flag} is not named`).toContain(flag)
      expect(existsSync(target.dir), `--from with ${flag} wrote the target`).toBe(false)
    } finally {
      await target.cleanup()
    }
  }
}

/** CLI-INIT-FROM-002: a tool `sovrium import fetch` does not read is refused, nothing written. */
async function expectUnknownToolRefused(): Promise<void> {
  const target = await freshTarget('unknown-tool')
  try {
    const { stdout, stderr, exitCode } = await captureCliCommand('init', [
      target.dir,
      '--from',
      'salesforce:00D5g000004ABCD',
    ])
    expect(exitCode).toBe(1)
    expect(`${stdout}\n${stderr}`).toContain('salesforce')
    expect(existsSync(target.dir), 'a refused init wrote the target').toBe(false)
  } finally {
    await target.cleanup()
  }
}

/** CLI-INIT-FROM-003: an unset token variable is refused, naming it, nothing written. */
async function expectMissingTokenRefused(): Promise<void> {
  const target = await freshTarget('no-token')
  try {
    const { stdout, stderr, exitCode } = await captureCliCommand(
      'init',
      [target.dir, '--from', AIRTABLE_SOURCE],
      { env: { AIRTABLE_TOKEN: '' } }
    )
    expect(exitCode).toBe(1)
    expect(`${stdout}\n${stderr}`).toContain('AIRTABLE_TOKEN')
    expect(existsSync(target.dir), 'a refused init wrote the target').toBe(false)
  } finally {
    await target.cleanup()
  }
}

/** The `name` of the app a project or template directory holds: no two templates share one. */
function appNameIn(dir: string): string {
  const app = Bun.YAML.parse(readFileSync(join(dir, 'app.yaml'), 'utf-8')) as {
    readonly name: string
  }
  expect(app.name.length, `${dir}/app.yaml has no name`).toBeGreaterThan(0)
  return app.name
}

/** The template an Airtable import lands in, read from the catalogue as the binary reads it. */
function airtableTemplate(): string {
  const slug = templateForImportTool(readCatalog(), 'airtable')
  expect(slug, 'no catalogued template lists airtable in its importFrom yet').toBeDefined()
  return slug!
}

/** What a finished run printed. */
interface PrintedRun {
  readonly stdout: string
  readonly stderr: string
}

/**
 * The base lands in `slug`, which `extra` names when it is not the tool's
 * default: the template without its demo, the snapshot kept, tables, records
 * and pages written, and a config that validates. Returns what the run printed.
 */
async function expectBaseLandsIn(slug: string, extra: readonly string[] = []): Promise<PrintedRun> {
  const manifest = Bun.YAML.parse(
    readFileSync(join(TEMPLATES_DIR, slug, 'template.yaml'), 'utf-8')
  ) as { readonly demo?: { readonly seed: boolean; readonly paths?: readonly string[] } }
  const vendor = await startImportVendorServer()
  const target = await freshTarget('airtable')
  try {
    // WHEN: the app is started from the Airtable base in one command
    const { stdout, stderr, exitCode } = await captureCliCommand(
      'init',
      [target.dir, '--from', AIRTABLE_SOURCE, ...extra],
      { env: { ...vendor.env, AIRTABLE_TOKEN }, timeout: 180_000 }
    )
    expect(exitCode, `${stdout}\n${stderr}`).toBe(0)

    // THEN: the app written is that template's
    expect(appNameIn(target.dir), `the app is not the ${slug} template's`).toBe(
      appNameIn(join(TEMPLATES_DIR, slug))
    )

    // AND: the snapshot is kept under .sovrium/import/airtable/
    const files = await listFiles(target.dir)
    expect(files.some((file) => file.startsWith('.sovrium/import/airtable/'))).toBe(true)

    // AND: the template's demo is not there: no demo seed (only the import's
    // own seed/import/), and no demo-only path
    if (manifest.demo?.seed === true) {
      const demoSeeds = files.filter(
        (file) => file.startsWith('seed/') && !file.startsWith('seed/import/')
      )
      expect(demoSeeds, `${slug}: demo seed files were written`).toEqual([])
    }
    for (const path of manifest.demo?.paths ?? []) {
      expect(
        files.some((file) => file === path || file.startsWith(`${path.replace(/\/$/, '')}/`)),
        `${slug}: demo path ${path} was written`
      ).toBe(false)
    }

    // AND: the base's tables, their records and a page for each are in the app
    const config = await configText(target.dir)
    for (const table of ['projects', 'clients']) {
      expect(config, `table ${table}`).toMatch(new RegExp(`name: ${table}\\b`))
      expect(config, `page /${table}`).toMatch(new RegExp(`path: /${table}\\b`))
      expect(
        files.some((file) => file.startsWith(`seed/import/${table}.`)),
        `records of ${table}`
      ).toBe(true)
    }

    // AND: the result validates
    const validated = await captureCliCommand('validate', [join(target.dir, 'app.yaml')], {
      timeout: 60_000,
    })
    expect(validated.exitCode, validated.stderr).toBe(0)
    return { stdout, stderr }
  } finally {
    await target.cleanup()
    await vendor.close()
  }
}

/** CLI-INIT-FROM-004: the base lands in the tool's default template. */
async function expectAirtableBaseLands(): Promise<PrintedRun> {
  return expectBaseLandsIn(airtableTemplate())
}

/** CLI-INIT-FROM-005: a fetch failing after the scaffold keeps it and prints the commands to finish. */
async function expectResumeCommandsOnFetchFailure(): Promise<void> {
  airtableTemplate()
  const vendor = await startImportVendorServer({
    refuse: [{ tool: 'airtable', path: '/v0/meta/bases/{baseId}/tables', status: 403 }],
  })
  const target = await freshTarget('refused-fetch')
  try {
    // WHEN: the vendor refuses the token once the scaffold is written
    const { stdout, stderr, exitCode } = await captureCliCommand(
      'init',
      [target.dir, '--from', AIRTABLE_SOURCE],
      { env: { ...vendor.env, AIRTABLE_TOKEN }, timeout: 180_000 }
    )

    // THEN: the command fails, the scaffold stays, and the two commands that
    // finish the job by hand are printed
    expect(exitCode).toBe(1)
    expect(existsSync(join(target.dir, 'app.yaml')), 'the scaffold was not kept').toBe(true)
    const output = `${stdout}\n${stderr}`
    expect(output).toContain(`sovrium import fetch ${AIRTABLE_SOURCE}`)
    expect(output).toMatch(/sovrium import \.sovrium\/import\/airtable\b[^\n]*--write/)
  } finally {
    await target.cleanup()
    await vendor.close()
  }
}

/** CLI-INIT-FROM-006: a named template receives the base, one built on tables and one built for forms. */
async function expectNamedTemplateReceivesBase(): Promise<void> {
  for (const slug of [TEMPLATES.stock, TEMPLATES.requests]) {
    expect(slug, 'the named template is the default, so naming it proves nothing').not.toBe(
      airtableTemplate()
    )
    await expectBaseLandsIn(slug, ['--template', slug])
  }
}

/**
 * CLI-INIT-FROM-007: the default template is named, with the way to choose
 * another. `defaultRun` is a run already made with `--from` alone, if there is one.
 */
async function expectDefaultTemplateAnnounced(defaultRun?: PrintedRun): Promise<void> {
  const slug = airtableTemplate()
  // GIVEN: the run lands the base in the tool's default template
  const { stdout, stderr } = defaultRun ?? (await expectBaseLandsIn(slug))

  // THEN: the output names that template, the flag that picks another and the
  // command that lists them
  const output = `${stdout}\n${stderr}`
  expect(output).toContain(slug)
  expect(output, 'the output does not say how to choose another template').toContain('--template')
  expect(output, 'the output does not say where the templates are listed').toContain(
    'sovrium templates'
  )
}

/** Every catalogued template built on one of these archetypes, in gallery order. */
function templatesBuiltOn(...archetypes: readonly string[]): readonly string[] {
  const slugs = Object.entries(readCatalog())
    .filter(([, entry]) => archetypes.includes(entry.archetype ?? 'starter'))
    .map(([slug]) => slug)
  expect(slugs.length, `no template is built on ${archetypes.join(', ')}`).toBeGreaterThan(0)
  return slugs
}

/** The whole-word names in `output`: `order-management` is one, `order` alone is not. */
function namesIn(output: string): ReadonlySet<string> {
  return new Set(output.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? [])
}

/**
 * `--from <source> --template <named>` is refused: exit 1, the name and every
 * template that can receive the source in the output, none that cannot, no
 * request sent and nothing written.
 */
async function expectTemplateRefused(options: {
  readonly source: string
  readonly named: string
  readonly receivers: readonly string[]
  readonly others: readonly string[]
}): Promise<void> {
  const { source, named, receivers, others } = options
  const vendor = await startImportVendorServer()
  const target = await freshTarget('refused-template')
  try {
    const { stdout, stderr, exitCode } = await captureCliCommand(
      'init',
      [target.dir, '--from', source, '--template', named],
      {
        env: {
          ...vendor.env,
          AIRTABLE_TOKEN,
          TYPEFORM_TOKEN: 'tfp_EXAMPLE_not_a_real_token',
          // A repository asked for as a template would be counted here, never on GitHub
          SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
          SOVRIUM_TEMPLATE_HOST: vendor.env[IMPORT_FETCH_BASE_URL_ENV] ?? '',
        },
        timeout: 60_000,
      }
    )
    const output = `${stdout}\n${stderr}`
    expect(exitCode, output).toBe(1)
    expect(output, 'the refused name is not in the output').toContain(named)
    expect(output, 'the tool is not in the output').toContain(source.split(':')[0])
    const listed = namesIn(output)
    for (const slug of receivers) {
      expect(listed.has(slug), `${slug} can receive ${source} and is not listed:\n${output}`).toBe(
        true
      )
    }
    for (const slug of others.filter((other) => other !== named)) {
      expect(listed.has(slug), `${slug} cannot receive ${source} and is listed`).toBe(false)
    }
    expect(vendor.requests(), 'a refused init sent a request').toEqual([])
    expect(existsSync(target.dir), 'a refused init wrote the target').toBe(false)
  } finally {
    await target.cleanup()
    await vendor.close()
  }
}

/** CLI-INIT-FROM-008: a template with no place for what the tool brings is refused. */
async function expectUnfitTemplateRefused(): Promise<void> {
  // WHEN: a base, which brings tables, is sent to a template built for automations
  await expectTemplateRefused({
    source: AIRTABLE_SOURCE,
    named: TEMPLATES.workflows,
    receivers: templatesBuiltOn('tables-base', 'forms', 'none'),
    others: templatesBuiltOn('automations', 'starter'),
  })
  // WHEN: a form, which brings its questions and answers, is sent to a template built on tables
  await expectTemplateRefused({
    source: TYPEFORM_SOURCE,
    named: TEMPLATES.stock,
    receivers: templatesBuiltOn('forms'),
    others: templatesBuiltOn('tables-base', 'automations', 'none', 'starter'),
  })
}

/** CLI-INIT-FROM-009: a former name beside --from opens the renamed template, with the notice. */
async function expectFormerNameReceivesBase(): Promise<void> {
  const former = TEMPLATES.stockFormerName
  expect(readCatalog()[TEMPLATES.stock]?.formerly, 'the former name is not in formerly').toContain(
    former
  )
  const { stderr } = await expectBaseLandsIn(TEMPLATES.stock, ['--template', former])
  expect(stderr).toContain(`"${former}" is now named "${TEMPLATES.stock}"`)
  expect(stderr).toContain(`--template ${TEMPLATES.stock}`)
}

/** CLI-INIT-FROM-010: beside --from, only a bundled template's name is accepted. */
async function expectUnknownTemplateRefused(): Promise<void> {
  for (const named of ['stock-room', 'northwind-traders/stock-room']) {
    await expectTemplateRefused({
      source: AIRTABLE_SOURCE,
      named,
      receivers: templatesBuiltOn('tables-base', 'forms', 'none'),
      others: templatesBuiltOn('automations', 'starter'),
    })
  }
}

/** A printed report: its first line, and all it says from there up to what was written. */
function readReport(stdout: string): { readonly heading: string; readonly body: string } {
  const start = stdout.indexOf('Import from ')
  const bodyStart = stdout.indexOf('\n', start)
  const end = stdout.search(/\n(?:Wrote|Nothing written) /)
  expect(start, `no report in:\n${stdout}`).toBeGreaterThanOrEqual(0)
  expect(end, `the report never reaches what was written:\n${stdout}`).toBeGreaterThan(bodyStart)
  return { heading: stdout.slice(start, bodyStart), body: stdout.slice(bodyStart, end) }
}

/**
 * What the sandbox base holds is all told: the 3 records of each of its two
 * lists, its one collaborator, and what was simplified. A template with an
 * `import.yaml` tells the records in sentences, any other by its seed files.
 */
function expectWholeBaseTold(slug: string, body: string): void {
  const told = existsSync(join(TEMPLATES_DIR, slug, 'import.yaml'))
    ? [
        'Your records (6):',
        /\b3 records are (?:now )?in [^\n]*\bProjects\b/,
        /\b3 records are (?:now )?in [^\n]*\bClients\b/,
        /\b1 person has an account now\b/,
      ]
    : [
        'Records (2 seed files):',
        /\/projects\.\w+: 3 records\b/,
        /\/clients\.\w+: 3 records\b/,
        /\/users\.yaml: 1 account\b/,
      ]
  for (const part of [...told, 'Tables (2):', 'Simplified or left out (']) {
    expect(body, `the report into ${slug} does not tell ${String(part)}`).toMatch(part)
  }
}

/** `sovrium init --from <base>` into `dir`, with its standard output. */
async function initFromBase(
  dir: string,
  env: Readonly<Record<string, string>>,
  extra: readonly string[] = []
): Promise<string> {
  const { stdout, stderr, exitCode } = await captureCliCommand(
    'init',
    [dir, '--from', AIRTABLE_SOURCE, ...extra],
    { env: { ...env, AIRTABLE_TOKEN }, timeout: 180_000 }
  )
  expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
  return stdout
}

/** What `sovrium import` prints when it puts `snapshot` in a fresh `slug` template at `dir`. */
async function importByHand(dir: string, slug: string, snapshot: string): Promise<string> {
  const scaffolded = await captureCliCommand('init', [dir, '--template', slug, '--no-demo'], {
    timeout: 60_000,
  })
  expect(scaffolded.exitCode, scaffolded.stderr).toBe(0)
  const { stdout, stderr, exitCode } = await captureCliCommand(
    'import',
    [snapshot, '--write', '--apply', '--pages'],
    { cwd: dir, timeout: 120_000 }
  )
  expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
  return stdout
}

/**
 * CLI-INIT-FROM-011: the report names the template, and otherwise says what a
 * plain import says when it puts the same snapshot in the same template: the
 * wording depends on the template, so each run has its own to compare with.
 * `defaultRun` is a run already made with `--from` alone, if there is one.
 */
async function expectReportNamesTemplate(defaultRun?: PrintedRun): Promise<void> {
  const vendor = await startImportVendorServer()
  const byDefault = await freshTarget('report-default')
  const named = await freshTarget('report-named')
  const defaultByHand = await freshTarget('report-default-by-hand')
  const namedByHand = await freshTarget('report-named-by-hand')
  try {
    // WHEN: the base is brought into the tool's default template
    const defaultReport = readReport(
      defaultRun?.stdout ?? (await initFromBase(byDefault.dir, vendor.env))
    )

    // THEN: the report's heading names it
    expect(defaultReport.heading).toContain(airtableTemplate())

    // WHEN: the same base is brought into a named template
    const namedReport = readReport(
      await initFromBase(named.dir, vendor.env, ['--template', TEMPLATES.stock])
    )

    // THEN: the heading names that one, and not the default
    expect(namedReport.heading).toContain(TEMPLATES.stock)
    expect(namedReport.heading).not.toContain(airtableTemplate())

    // AND: each tells all the base brought, in the words `sovrium import` has
    // for the same snapshot put by hand in the same template
    const snapshot = join(named.dir, '.sovrium/import/airtable')
    for (const { slug, report, byHand } of [
      { slug: airtableTemplate(), report: defaultReport, byHand: defaultByHand },
      { slug: TEMPLATES.stock, report: namedReport, byHand: namedByHand },
    ]) {
      expectWholeBaseTold(slug, report.body)
      const plain = readReport(await importByHand(byHand.dir, slug, snapshot))
      expect(report.body, `the reports into ${slug} differ`).toBe(plain.body)
    }
  } finally {
    await byDefault.cleanup()
    await named.cleanup()
    await defaultByHand.cleanup()
    await namedByHand.cleanup()
    await vendor.close()
  }
}

/** CLI-INIT-FROM-012: `sovrium import` has no template to choose, and says which command does. */
async function expectImportRefusesTemplate(): Promise<void> {
  const project = await mkdtemp(join(tmpdir(), 'sovrium-import-template-'))
  const config = 'name: copper-kettle\n'
  try {
    // GIVEN: an app that exists, and a stock list exported from a spreadsheet
    await writeFile(join(project, 'app.yaml'), config, 'utf-8')
    await writeFile(
      join(project, 'stock.csv'),
      'SKU,Item,On hand\nKT-014,Copper kettle 1.5 L,24\nTM-203,Tea strainer,180\n',
      'utf-8'
    )

    // WHEN: the list is imported with a template named beside --from
    const { stdout, stderr, exitCode } = await captureCliCommand(
      'import',
      ['stock.csv', '--from', 'csv', '--template', TEMPLATES.stock, '--write'],
      { cwd: project, timeout: 60_000 }
    )

    // THEN: the run is refused, naming the flag and the command that takes it
    const output = `${stdout}\n${stderr}`
    expect(exitCode, output).toBe(1)
    expect(output).toContain('--template')
    expect(output).toContain('sovrium init')

    // AND: the app is untouched
    expect(await readFile(join(project, 'app.yaml'), 'utf-8')).toBe(config)
    expect(existsSync(join(project, 'seed')), 'a refused import wrote seed files').toBe(false)
  } finally {
    await rm(project, { recursive: true, force: true })
  }
}

test.describe('US-CLI-INIT-FROM-SOURCE: sovrium init --from', () => {
  test(
    'CLI-INIT-FROM-001: --from beside --from-url, --from-bundle or --typescript is refused before anything is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a target directory that does not exist yet
      // WHEN: --from is combined with each other way to choose a starting config
      // THEN: each run is refused, names --from and the other flag, and writes nothing
      await expectConflictingFlagsRefused()
    }
  )

  test(
    'CLI-INIT-FROM-002: a --from naming a tool sovrium import fetch does not read is refused before anything is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a source in a tool the importer does not read
      // WHEN: a project is started from it
      // THEN: the run is refused, naming the tool, and writes nothing
      await expectUnknownToolRefused()
    }
  )

  test(
    'CLI-INIT-FROM-003: a --from whose token variable is unset is refused before anything is written, naming the variable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an Airtable base, and no AIRTABLE_TOKEN in the environment
      // WHEN: a project is started from it
      // THEN: the run is refused, naming AIRTABLE_TOKEN, and writes nothing
      await expectMissingTokenRefused()
    }
  )

  test(
    'CLI-INIT-FROM-004: init --from airtable:<base> scaffolds the crm template without its demo, with the base tables, records and a page each',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: the Airtable sandbox base on the fake vendor, and a token
      // WHEN: a project is started from it in one command
      // THEN: the template whose importFrom lists airtable is written without
      // its demo, the snapshot is kept, the base's tables arrive with their
      // records and a page each, and the result validates
      await expectAirtableBaseLands()
    }
  )

  test(
    'CLI-INIT-FROM-005: a fetch failing after the scaffold keeps it, exits 1 and prints the commands that finish the job',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: a vendor that refuses the token on the base's schema
      // WHEN: a project is started from the base
      // THEN: the scaffold is kept, the run exits 1, and it prints the
      // import fetch and import commands to run by hand
      await expectResumeCommandsOnFetchFailure()
    }
  )

  test(
    'CLI-INIT-FROM-006: should land the base in the template named with --template, with a page per table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(600_000)
      // GIVEN: the Airtable sandbox base, and two templates that are not the tool's default
      // WHEN: a project is started from the base with each one named in --template
      // THEN: that template is written without its demo, and the base's tables,
      // records and pages are in it, a template built for forms included
      await expectNamedTemplateReceivesBase()
    }
  )

  test(
    'CLI-INIT-FROM-007: should say which template it chose and how to choose another when --from is alone',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: the Airtable sandbox base, and no --template
      // WHEN: a project is started from it
      // THEN: the output names the tool's default template, --template and
      // the command that lists the templates
      await expectDefaultTemplateAnnounced()
    }
  )

  test(
    'CLI-INIT-FROM-008: should refuse a --template with no place for what the tool brings, listing the templates that have one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a base, which brings tables, and a form, which brings answers
      // WHEN: each is sent to a template built for something else
      // THEN: the run is refused before any request or write, and lists every
      // template that can receive it and none that cannot
      await expectUnfitTemplateRefused()
    }
  )

  test(
    'CLI-INIT-FROM-009: should open the renamed template for a former name beside --from, with the notice',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: a former name, in the formerly list of the template that carries it now
      // WHEN: a project is started from the base with that name in --template
      // THEN: the base lands in the renamed template, and stderr names both
      await expectFormerNameReceivesBase()
    }
  )

  test(
    'CLI-INIT-FROM-010: should refuse a --template beside --from that is no bundled template, a GitHub repository included',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a name no template answers to, and a GitHub repository
      // WHEN: a project is started from the base with each one in --template
      // THEN: the run is refused before any request or write, and lists the
      // templates that can receive the base
      await expectUnknownTemplateRefused()
    }
  )

  test(
    'CLI-INIT-FROM-011: should name the template in the import report, whose sections stay those of sovrium import',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(600_000)
      // GIVEN: the Airtable sandbox base
      // WHEN: it is brought into the default template, then into a named one
      // THEN: each report's heading names its template, and the rest is what
      // sovrium import prints for the same snapshot in the same template
      await expectReportNamesTemplate()
    }
  )

  test(
    'CLI-INIT-FROM-012: should refuse --template on sovrium import, naming the sovrium init command that takes it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app that exists, and a stock list to bring into it
      // WHEN: sovrium import is run with --from and --template
      // THEN: the run is refused, names sovrium init, and writes nothing
      await expectImportRefusesTemplate()
    }
  )

  // ── @regression test ───────────────────────────────────────────────────────

  test(
    'CLI-INIT-FROM-REGRESSION: a developer starts an app from an Airtable base in one command, and can finish by hand when the fetch fails',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(600_000)

      await test.step('CLI-INIT-FROM-001: conflicting flags are refused', async () => {
        await expectConflictingFlagsRefused()
      })

      await test.step('CLI-INIT-FROM-002: an unknown tool is refused', async () => {
        await expectUnknownToolRefused()
      })

      await test.step('CLI-INIT-FROM-003: an unset token is refused', async () => {
        await expectMissingTokenRefused()
      })

      const defaultRun =
        await test.step('CLI-INIT-FROM-004: the base lands in the crm template', async () => {
          return expectAirtableBaseLands()
        })

      await test.step('CLI-INIT-FROM-005: a failed fetch prints the commands to finish', async () => {
        await expectResumeCommandsOnFetchFailure()
      })

      await test.step('CLI-INIT-FROM-006: a named template receives the base', async () => {
        await expectNamedTemplateReceivesBase()
      })

      await test.step('CLI-INIT-FROM-007: the default template is announced', async () => {
        await expectDefaultTemplateAnnounced(defaultRun)
      })

      await test.step('CLI-INIT-FROM-008: an unfit template is refused', async () => {
        await expectUnfitTemplateRefused()
      })

      await test.step('CLI-INIT-FROM-009: a former name opens the renamed template', async () => {
        await expectFormerNameReceivesBase()
      })

      await test.step('CLI-INIT-FROM-010: an unknown template is refused', async () => {
        await expectUnknownTemplateRefused()
      })

      await test.step('CLI-INIT-FROM-011: the report names the template', async () => {
        await expectReportNamesTemplate(defaultRun)
      })

      await test.step('CLI-INIT-FROM-012: sovrium import refuses --template', async () => {
        await expectImportRefusesTemplate()
      })
    }
  )
})
