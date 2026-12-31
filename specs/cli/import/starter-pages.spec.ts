/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { readConfigText } from '@/specs/helpers/app-layout'

/**
 * E2E Tests for `sovrium import --pages` — starter pages
 *
 * Source: docs/user-stories/as-developer/cli/import/starter-pages.md
 *
 * Without the flag an import writes tables and records but no page, so imported
 * data is visible only in `/_admin`. `--pages` writes one page per imported
 * table at `/<table>`: a grid of its records, a record opening in a sheet.
 *
 * The report's new keys (`starterPages`, an `unmapped` note of kind `page`) are
 * read from the raw `--json` document rather than through the report schema.
 *
 * The CSV carries its input inline; the Airtable criterion reads a snapshot
 * `sovrium import fetch` writes from the fake vendor server, which serves the
 * REAL capture of the `sovrium-fixture-airtable` sandbox base (Projects and
 * Clients). No spec calls a real vendor API.
 */

/** A CRM's contact export. */
const CONTACTS_CSV = `Full name,Email,Company size,Signed up
Inès Moreau,ines@northwind.example,240,2026-03-14
Ahmed Benali,ahmed@harbour-logistics.example,1800,2026-04-02
Clara Vogt,clara@vogt-design.example,12,2026-05-21
`

/**
 * An app with one hand-written table and no accounts. `--pages` is refused
 * here: an import never makes records public (CLI-IMPORT-STARTER-PAGES-007).
 */
const NO_AUTH_CONFIG = `# Northwind operations — hand-written, keep this comment
name: northwind-ops
tables:
  - id: 1
    name: companies
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
`

/** The same app with email-and-password sign-in: its starter pages require it. */
const AUTH_CONFIG = `${NO_AUTH_CONFIG}auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword
`

/** The same app already holding a hand-written page at `/contacts`. */
const CONFIG_WITH_CONTACTS_PAGE = `${AUTH_CONFIG}pages:
  - name: contacts-directory
    path: /contacts
    components:
      - type: text
        element: h1
        content: Our contacts, written by hand
`

/** The shell partial every page of a templated app includes first: its sidebar. */
const SHELL_PARTIAL = `type: sidebar
props:
  id: app-sidebar
groups:
  - label: Tables
    items:
      - label: Companies
        href: /companies
`

/**
 * An app whose table page includes the shell partial first, as each page of a
 * tables-base template includes `./_shell.yaml`, beside a sign-in page drawn
 * without it, which shows no table and does not count.
 */
const SHELLED_CONFIG = `${AUTH_CONFIG}pages:
  - name: sign-in
    path: /sign-in
    components:
      - type: text
        element: h1
        content: Sign in to Northwind
  - name: companies
    path: /companies
    access: authenticated
    components:
      - $ref: ./_shell.yaml
      - type: table
        dataSource:
          table: companies
        columns:
          - field: name
`

/** The same table page drawn without the shell: there is no shared shell to take. */
const UNSHELLED_CONFIG = `${AUTH_CONFIG}pages:
  - name: companies
    path: /companies
    access: authenticated
    components:
      - type: text
        element: h1
        content: Companies
      - type: table
        dataSource:
          table: companies
        columns:
          - field: name
`

/** The pinned Airtable sandbox base: two tables, Projects and Clients. */
const AIRTABLE_BASE_ID = 'appX9kQ2vLmN7'

interface RawPage {
  readonly name?: string
  readonly path: string
  readonly access?: string | readonly string[] | { readonly require?: unknown }
  readonly components?: readonly unknown[]
}

interface RawReport {
  readonly starterPages?: readonly { readonly table: string; readonly path: string }[]
  readonly unmapped: readonly { readonly kind: string; readonly source: string }[]
}

/** A fresh scratch project per spec: the config, the CSV, nothing else. */
async function project(config = AUTH_CONFIG): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly csvPath: string
  readonly dataDir: string
  readonly cleanup: () => Promise<void>
}> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-import-starter-pages-'))
  const configPath = join(dir, 'app.yaml')
  const csvPath = join(dir, 'contacts.csv')
  await writeFile(configPath, config, 'utf-8')
  await writeFile(csvPath, CONTACTS_CSV, 'utf-8')
  return {
    dir,
    configPath,
    csvPath,
    dataDir: join(dir, 'data'),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  }
}

async function runImport(
  args: readonly string[],
  options: { readonly cwd: string; readonly env?: Record<string, string> }
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number | null }> {
  return captureCliCommand('import', args, { cwd: options.cwd, env: options.env, timeout: 90_000 })
}

/** Run an import with `--json` and parse the whole of stdout as the report. */
async function rawReport(
  args: readonly string[],
  options: { readonly cwd: string; readonly env?: Record<string, string> }
): Promise<RawReport> {
  const result = await runImport([...args, '--json'], options)
  expect(result.exitCode, result.stderr).toBe(0)
  return JSON.parse(result.stdout) as RawReport
}

/** `value`, written in a file of `folder`, each partial it includes named from the config's folder. */
function includedFromConfig(value: unknown, folder: string): unknown {
  if (Array.isArray(value)) return value.map((each) => includedFromConfig(each, folder))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, each]) =>
      key === '$ref' && typeof each === 'string' && each.startsWith('.')
        ? [key, `./${posix.normalize(posix.join(folder, each))}`]
        : [key, includedFromConfig(each, folder)]
    )
  )
}

/** The config's `pages[]`, as written, each read from the file it is kept in. */
async function readPages(configPath: string): Promise<readonly RawPage[]> {
  const config = Bun.YAML.parse(await readFile(configPath, 'utf-8')) as {
    readonly pages?: readonly (RawPage & { readonly $ref?: string })[]
  }
  return Promise.all(
    (config.pages ?? []).map(async (page) => {
      if (page.$ref === undefined) return page
      const text = await readFile(join(dirname(configPath), page.$ref), 'utf-8')
      return includedFromConfig(Bun.YAML.parse(text), posix.dirname(page.$ref)) as RawPage
    })
  )
}

/** The access requirement of a page: `all` when it declares none. */
function accessOf(page: RawPage): unknown {
  if (page.access === undefined) return 'all'
  if (typeof page.access === 'string' || Array.isArray(page.access)) return page.access
  return (page.access as { readonly require?: unknown }).require
}

/** Every file under a directory, relative, sorted — to prove nothing was written. */
async function listTree(dir: string): Promise<readonly string[]> {
  return (await readdir(dir, { recursive: true })).map(String).toSorted()
}

/** CLI-IMPORT-STARTER-PAGES-001 (CSV half): one page at /contacts, none without the flag. */
async function expectCsvStarterPage(): Promise<void> {
  // The control: the same import without --pages writes the table and no page
  const without = await project()
  try {
    const plain = await runImport([without.csvPath, '--config', without.configPath, '--write'], {
      cwd: without.dir,
    })
    expect(plain.exitCode, plain.stderr).toBe(0)
    expect(await readPages(without.configPath)).toEqual([])
  } finally {
    await without.cleanup()
  }

  const ws = await project()
  try {
    const written = await runImport([ws.csvPath, '--config', ws.configPath, '--write', '--pages'], {
      cwd: ws.dir,
    })
    expect(written.exitCode, written.stderr).toBe(0)

    const pages = await readPages(ws.configPath)
    expect(pages.map((page) => page.path)).toEqual(['/contacts'])
    expect(
      JSON.stringify(pages[0]?.components ?? []),
      'the page is not bound to its table'
    ).toContain('contacts')

    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    // AND: the hand-written table and its comment are untouched
    const text = await readFile(ws.configPath, 'utf-8')
    expect(text).toContain('# Northwind operations — hand-written, keep this comment')
    expect(pages.some((page) => page.path === '/companies')).toBe(false)
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-STARTER-PAGES-001 (Airtable half): a page per table of a two-table base. */
async function expectAirtableStarterPages(): Promise<void> {
  const vendor = await startImportVendorServer()
  const ws = await project()
  try {
    const snapshot = join(ws.dir, 'snapshot')
    const fetched = await runImport(['fetch', `airtable:${AIRTABLE_BASE_ID}`, '--out', snapshot], {
      cwd: ws.dir,
      env: { ...vendor.env, AIRTABLE_TOKEN: 'patEXAMPLE.not-a-real-token' },
    })
    expect(fetched.exitCode, fetched.stderr).toBe(0)

    const written = await runImport(
      [snapshot, '--config', ws.configPath, '--only', 'tables', '--write', '--pages'],
      { cwd: ws.dir }
    )
    expect(written.exitCode, written.stderr).toBe(0)

    const paths = (await readPages(ws.configPath)).map((page) => page.path).toSorted()
    expect(paths).toEqual(['/clients', '/projects'])
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)
  } finally {
    await ws.cleanup()
    await vendor.close()
  }
}

/** CLI-IMPORT-STARTER-PAGES-002: an existing page at the path wins, and the skip is reported. */
async function expectExistingPageKept(): Promise<void> {
  const ws = await project(CONFIG_WITH_CONTACTS_PAGE)
  try {
    const report = await rawReport([ws.csvPath, '--config', ws.configPath, '--write', '--pages'], {
      cwd: ws.dir,
    })

    // THEN: the hand-written page is still the only page at /contacts, as written
    const pages = await readPages(ws.configPath)
    const atContacts = pages.filter((page) => page.path === '/contacts')
    expect(atContacts).toHaveLength(1)
    expect(atContacts[0]?.name).toBe('contacts-directory')
    expect(await readFile(ws.configPath, 'utf-8')).toContain('Our contacts, written by hand')

    // AND: the table itself was imported
    const config = Bun.YAML.parse(await readConfigText(ws.configPath)) as {
      readonly tables: readonly { readonly name: string }[]
    }
    expect(config.tables.map((table) => table.name)).toContain('contacts')

    // AND: the skipped starter page is reported, not silently dropped
    expect(report.starterPages ?? []).toEqual([])
    const note = report.unmapped.find((entry) => entry.kind === 'page')
    expect(note, 'no unmapped note of kind page').toBeDefined()
    expect(note?.source).toContain('/contacts')
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-STARTER-PAGES-003: --pages with an --only writing no table is refused, nothing written. */
async function expectPagesWithoutTablesRefused(): Promise<void> {
  const ws = await project()
  try {
    const before = await listTree(ws.dir)
    const configBefore = await readFile(ws.configPath, 'utf-8')
    const refused = await runImport(
      [ws.csvPath, '--config', ws.configPath, '--only', 'data', '--write', '--pages'],
      { cwd: ws.dir }
    )
    expect(refused.exitCode).toBe(1)
    const output = `${refused.stdout}\n${refused.stderr}`
    expect(output).toContain('--pages')
    expect(output).toContain('--only')
    expect(await listTree(ws.dir)).toEqual(before)
    expect(await readFile(ws.configPath, 'utf-8')).toBe(configBefore)
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-STARTER-PAGES-004: starterPages in the report, dry run and write alike. */
async function expectStarterPagesReported(): Promise<void> {
  const ws = await project()
  try {
    // The control: no --pages, no starterPages key
    const plain = await rawReport([ws.csvPath, '--config', ws.configPath], { cwd: ws.dir })
    expect(plain).not.toHaveProperty('starterPages')

    // WHEN: the dry run asks for pages
    const dryRun = await rawReport([ws.csvPath, '--config', ws.configPath, '--pages'], {
      cwd: ws.dir,
    })
    expect(dryRun.starterPages).toEqual([{ table: 'contacts', path: '/contacts' }])
    // AND: the dry run wrote no page
    expect(await readPages(ws.configPath)).toEqual([])

    // WHEN: the same import is written
    const written = await rawReport([ws.csvPath, '--config', ws.configPath, '--write', '--pages'], {
      cwd: ws.dir,
    })
    expect(written.starterPages).toEqual(dryRun.starterPages)
  } finally {
    await ws.cleanup()
  }
}

/**
 * CLI-IMPORT-STARTER-PAGES-005: the starter page requires sign-in, and the
 * import widens no table's read.
 */
async function expectStarterPageRequiresSignIn(): Promise<void> {
  const ws = await project(AUTH_CONFIG)
  try {
    const result = await runImport([ws.csvPath, '--config', ws.configPath, '--write', '--pages'], {
      cwd: ws.dir,
    })
    expect(result.exitCode, result.stderr).toBe(0)

    // THEN: the page asks for a signed-in visitor
    const starterPage = (await readPages(ws.configPath)).find((p) => p.path === '/contacts')
    expect(starterPage, 'no starter page in the app').toBeDefined()
    expect(accessOf(starterPage!)).toBe('authenticated')

    // AND: the imported table keeps the app's default access, with no read grant added
    const config = Bun.YAML.parse(await readConfigText(ws.configPath)) as {
      readonly tables: readonly { readonly name: string; readonly permissions?: unknown }[]
    }
    const contacts = config.tables.find((table) => table.name === 'contacts')
    expect(contacts, 'the contacts table was not imported').toBeDefined()
    expect(contacts!.permissions, 'the import widened the table read').toBeUndefined()
  } finally {
    await ws.cleanup()
  }
}

/**
 * CLI-IMPORT-STARTER-PAGES-008: when the pages showing the config's own tables
 * all include the same shell partial first, the starter page includes it too;
 * when they share none, the starter page stays bare.
 */
async function expectStarterPageTakesTheShell(): Promise<void> {
  // The control: a table page with no shell gives the starter page none to take
  const bare = await project(UNSHELLED_CONFIG)
  try {
    const plain = await runImport(
      [bare.csvPath, '--config', bare.configPath, '--write', '--pages'],
      {
        cwd: bare.dir,
      }
    )
    expect(plain.exitCode, plain.stderr).toBe(0)
    const starter = (await readPages(bare.configPath)).find((p) => p.path === '/contacts')
    expect(starter, 'no starter page in the app').toBeDefined()
    expect(JSON.stringify(starter!.components ?? [])).not.toContain('$ref')
  } finally {
    await bare.cleanup()
  }

  const ws = await project(SHELLED_CONFIG)
  try {
    await writeFile(join(ws.dir, '_shell.yaml'), SHELL_PARTIAL, 'utf-8')
    const written = await runImport([ws.csvPath, '--config', ws.configPath, '--write', '--pages'], {
      cwd: ws.dir,
    })
    expect(written.exitCode, written.stderr).toBe(0)

    // THEN: the starter page opens with the same partial, in the same place
    const starter = (await readPages(ws.configPath)).find((p) => p.path === '/contacts')
    expect(starter, 'no starter page in the app').toBeDefined()
    expect(starter!.components?.[0]).toEqual({ $ref: './_shell.yaml' })

    // AND: its grid of contacts follows, and the written config validates
    expect(JSON.stringify(starter!.components ?? [])).toContain('contacts')
    const validated = await captureCliCommand('validate', [ws.configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)

    // AND: the sign-in page is left as it was written, without the shell
    const signIn = (await readPages(ws.configPath)).find((p) => p.path === '/sign-in')
    expect(JSON.stringify(signIn?.components ?? [])).not.toContain('$ref')
  } finally {
    await ws.cleanup()
  }
}

/**
 * CLI-IMPORT-STARTER-PAGES-009: in the inventory template every table page nests
 * `./_shell.yaml` as the first child of one full-height frame, so the starter page
 * reproduces that frame with the shell in the same place and its grid beside it.
 */
async function expectStarterPageTakesTheNestedShell(): Promise<void> {
  const vendor = await startImportVendorServer()
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-import-nested-shell-'))
  const dir = join(parent, 'app')
  try {
    const scaffolded = await captureCliCommand(
      'init',
      ['--template', 'inventory', '--no-demo', dir],
      {
        timeout: 60_000,
      }
    )
    expect(scaffolded.exitCode, scaffolded.stderr).toBe(0)
    const configPath = join(dir, 'app.yaml')

    const snapshot = join(dir, 'snapshot')
    const fetched = await runImport(['fetch', `airtable:${AIRTABLE_BASE_ID}`, '--out', snapshot], {
      cwd: dir,
      env: { ...vendor.env, AIRTABLE_TOKEN: 'patEXAMPLE.not-a-real-token' },
    })
    expect(fetched.exitCode, fetched.stderr).toBe(0)

    const written = await runImport(
      [snapshot, '--config', configPath, '--only', 'tables', '--write', '--pages'],
      { cwd: dir }
    )
    expect(written.exitCode, written.stderr).toBe(0)

    // The frame every table page of the template opens with, as the template writes it
    const products = Bun.YAML.parse(
      await readFile(join(dir, 'config', 'pages', 'products.yaml'), 'utf-8')
    ) as { readonly components: readonly { readonly props?: unknown }[] }
    const frameProps = products.components[0]?.props

    // THEN: the starter page opens with the same frame, the shell its first child
    const starter = (await readPages(configPath)).find((p) => p.path === '/projects')
    expect(starter, 'no starter page at /projects').toBeDefined()
    const frame = starter!.components?.[0] as
      | { readonly type?: string; readonly props?: unknown; readonly children?: readonly unknown[] }
      | undefined
    expect(frame?.type).toBe('container')
    expect(frame?.props).toEqual(frameProps)
    expect(frame?.children?.[0]).toEqual({ $ref: './config/pages/_shell.yaml' })

    // AND: the grid of projects sits in that frame, after the shell, not outside it
    expect(JSON.stringify(frame?.children?.slice(1) ?? [])).toContain('"projects"')
    expect(starter!.components).toHaveLength(1)

    // AND: the written config validates
    const validated = await captureCliCommand('validate', [configPath], { timeout: 60_000 })
    expect(validated.exitCode, validated.stderr).toBe(0)
  } finally {
    await rm(parent, { recursive: true, force: true })
    await vendor.close()
  }
}

/** Sign up through a CLI-started server, which signs the page's context in. */
async function signUpOn(page: Page, url: string): Promise<void> {
  const response = await page.request.post(`${url}/api/auth/sign-up/email`, {
    data: {
      email: 'odile@northwind.example',
      password: 'Northwind-Ops-2026!',
      name: 'Odile Ferrand',
    },
  })
  expect(response.status(), await response.text()).toBe(200)
}

/**
 * CLI-IMPORT-STARTER-PAGES-007: without `auth`, `--pages` is refused before
 * anything is written, naming the fix; the same import without `--pages` runs.
 */
async function expectPagesRefusedWithoutAuth(): Promise<void> {
  const ws = await project(NO_AUTH_CONFIG)
  try {
    const before = await listTree(ws.dir)
    const configBefore = await readFile(ws.configPath, 'utf-8')

    // WHEN: the import asks for pages, as a dry run and as a write
    for (const args of [
      [ws.csvPath, '--config', ws.configPath, '--pages'],
      [ws.csvPath, '--config', ws.configPath, '--write', '--pages'],
    ]) {
      const refused = await runImport(args, { cwd: ws.dir })
      // THEN: it is refused, naming --pages and the auth block that would allow it
      expect(refused.exitCode, refused.stdout).toBe(1)
      const output = `${refused.stdout}\n${refused.stderr}`
      expect(output).toContain('--pages')
      expect(output).toContain('auth')
      // AND: nothing was written
      expect(await listTree(ws.dir)).toEqual(before)
      expect(await readFile(ws.configPath, 'utf-8')).toBe(configBefore)
    }

    // The control: the same import without --pages writes the table, and no page
    const plain = await runImport([ws.csvPath, '--config', ws.configPath, '--write'], {
      cwd: ws.dir,
    })
    expect(plain.exitCode, plain.stderr).toBe(0)
    expect(await readPages(ws.configPath)).toEqual([])
    const config = Bun.YAML.parse(await readConfigText(ws.configPath)) as {
      readonly tables: readonly { readonly name: string }[]
    }
    expect(config.tables.map((table) => table.name)).toContain('contacts')
  } finally {
    await ws.cleanup()
  }
}

/** CLI-IMPORT-STARTER-PAGES-006: the running app shows the imported records, and a record's fields. */
async function expectBrowsableStarterPage(page: Page): Promise<void> {
  const ws = await project()
  try {
    const env = { SOVRIUM_DATA_DIR: ws.dataDir }
    const written = await runImport(
      [ws.csvPath, '--config', ws.configPath, '--write', '--apply', '--pages'],
      { cwd: ws.dir, env }
    )
    expect(written.exitCode, written.stderr).toBe(0)

    const server = await startCliWithConfigFile(ws.configPath, { port: 0, dataDir: ws.dataDir })
    try {
      // The auth fixtures reach the spec's own server, not a CLI-started one:
      // sign up through this server, which signs the page's context in
      await signUpOn(page, server.url)
      await page.goto(`${server.url}/contacts`)
      // THEN: the grid holds the three imported contacts
      for (const name of ['Inès Moreau', 'Ahmed Benali', 'Clara Vogt']) {
        await expect(page.getByText(name).first()).toBeVisible()
      }
      // AND: opening one shows its fields (a signed-in member may edit them,
      // so the sheet holds them as form values)
      await page.getByText('Ahmed Benali').first().click()
      const sheet = page.getByRole('dialog')
      await expect(sheet).toBeVisible()
      await expect(sheet.getByLabel('Email')).toHaveValue('ahmed@harbour-logistics.example')
    } finally {
      await server.cleanup()
    }
  } finally {
    await ws.cleanup()
  }
}

test.describe('US-CLI-IMPORT-STARTER-PAGES: sovrium import --pages', () => {
  test(
    'CLI-IMPORT-STARTER-PAGES-001: --write --pages adds a page at /<table> for every imported table, and none without the flag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a CSV export of one table, and the Airtable sandbox base of two
      // WHEN: each is imported with --write --pages (the CSV also without --pages)
      // THEN: the config gains one page per imported table at /<table>, bound to
      // its table, and validates; without --pages it gains no page
      await expectCsvStarterPage()
      await expectAirtableStarterPages()
    }
  )

  test(
    'CLI-IMPORT-STARTER-PAGES-002: a page already at a starter path is kept, the starter page is skipped and reported as an unmapped page',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app that already serves a hand-written page at /contacts
      // WHEN: a contacts CSV is imported with --write --pages
      // THEN: the hand-written page is kept as written, the table is imported,
      // and the report names /contacts under an unmapped note of kind page
      await expectExistingPageKept()
    }
  )

  test(
    'CLI-IMPORT-STARTER-PAGES-003: --pages beside an --only that names no tables is refused before anything is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project and a CSV
      // WHEN: the import asks for pages but only for the data
      // THEN: it is refused, naming --pages and --only, and the project is unchanged
      await expectPagesWithoutTablesRefused()
    }
  )

  test(
    'CLI-IMPORT-STARTER-PAGES-004: the --json report carries starterPages in the dry run and the write, and none without --pages',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a contacts CSV
      // WHEN: it is imported as a dry run without and with --pages, then written
      // THEN: starterPages is absent without the flag, lists /contacts for the
      // contacts table with it, and is the same in the dry run and the write
      await expectStarterPagesReported()
    }
  )

  test(
    'CLI-IMPORT-STARTER-PAGES-005: a starter page requires sign-in, and the import widens no table read',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app with an auth block
      // WHEN: a CSV is imported into it with --write --pages
      // THEN: the page requires an authenticated visitor, and the imported
      // table declares no read grant the app did not already give it
      await expectStarterPageRequiresSignIn()
    }
  )

  test(
    'CLI-IMPORT-STARTER-PAGES-006: after --write --apply --pages the running app shows the imported records at /<table> and opens one',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: an app with sign-in and a contacts CSV, imported and seeded with --pages
      // WHEN: the app is started, a person signs up and opens /contacts
      // THEN: the three contacts are in the grid, and opening one shows its email
      await expectBrowsableStarterPage(page)
    }
  )

  test(
    'CLI-IMPORT-STARTER-PAGES-007: --pages in an app with no auth block is refused before anything is written, naming the fix',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an app with no auth block, and a contacts CSV
      // WHEN: the import asks for starter pages, as a dry run and as a write
      // THEN: it is refused, naming --pages and auth, and nothing is written;
      // the same import without --pages still writes the table
      await expectPagesRefusedWithoutAuth()
    }
  )

  test(
    'CLI-IMPORT-STARTER-PAGES-008: a starter page includes the shell partial every table page of the app includes first, and stays bare when they share none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an app whose companies page includes ./_shell.yaml first, beside a
      // sign-in page without it; and the same app whose table page has no shell
      // WHEN: a contacts CSV is imported into each with --write --pages
      // THEN: the starter page opens with the same partial when the table pages
      // share one, and is bare when they do not; the config validates
      await expectStarterPageTakesTheShell()
    }
  )

  test(
    'CLI-IMPORT-STARTER-PAGES-009: when the table pages nest the shared shell inside one frame, the starter page reproduces that frame with the shell in the same place',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the inventory template scaffolded with --no-demo, whose table pages each
      // open with one full-height container holding ./_shell.yaml as its first child
      // WHEN: an Airtable base (Projects, Clients) is imported into it with --write --pages
      // THEN: the /projects starter page opens with the same container, the shell its
      // first child and the grid of projects after it inside the frame; the config validates
      await expectStarterPageTakesTheNestedShell()
    }
  )

  // ── @regression test ───────────────────────────────────────────────────────

  test(
    'CLI-IMPORT-STARTER-PAGES-REGRESSION: a developer imports a CSV with starter pages and browses the records in the app',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('CLI-IMPORT-STARTER-PAGES-003: --pages without tables is refused', async () => {
        await expectPagesWithoutTablesRefused()
      })

      await test.step('CLI-IMPORT-STARTER-PAGES-007: --pages without auth is refused', async () => {
        await expectPagesRefusedWithoutAuth()
      })

      await test.step('CLI-IMPORT-STARTER-PAGES-004: starterPages in the report', async () => {
        await expectStarterPagesReported()
      })

      await test.step('CLI-IMPORT-STARTER-PAGES-001: a page per imported table', async () => {
        await expectCsvStarterPage()
        await expectAirtableStarterPages()
      })

      await test.step('CLI-IMPORT-STARTER-PAGES-002: an existing page wins', async () => {
        await expectExistingPageKept()
      })

      await test.step('CLI-IMPORT-STARTER-PAGES-008: the starter page takes the shared shell', async () => {
        await expectStarterPageTakesTheShell()
      })

      await test.step('CLI-IMPORT-STARTER-PAGES-009: the starter page reproduces the frame the shell is nested in', async () => {
        await expectStarterPageTakesTheNestedShell()
      })

      await test.step('CLI-IMPORT-STARTER-PAGES-005: the page requires sign-in', async () => {
        await expectStarterPageRequiresSignIn()
      })

      await test.step('CLI-IMPORT-STARTER-PAGES-006: the records in the running app', async () => {
        await expectBrowsableStarterPage(page)
      })
    }
  )
})
