/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { templatesDir } from '@/specs/fixtures/templates'

/**
 * E2E Tests for the old template names
 *
 * Source: docs/user-stories/as-developer/cli/init-aliases.md
 *
 * Two kinds of old name, and one table that holds both, `OLD_NAMES`: a row per
 * template that carries an old name, so a rename, or two templates merged into
 * one, is a change to one row and to nothing else in this file.
 *
 * RETIRED (`replaces`). DEC-1274 retired twenty job-named templates. They
 * opened their successor, with a notice, for one minor version; from 0.50.0 a
 * retired name is an unknown template like any other, and its old
 * `sovrium/<name>-template` address is an ordinary GitHub reference. The
 * catalogue's `replaces` lists stay, as information: the names each template
 * took over from. A retired name a template takes again (`inventory`, DEC-2071)
 * leaves the list that held it.
 *
 * RENAMED (`formerly`). A former name is not retired: it sits in its template's
 * `formerly` list and scaffolds that template, with a notice, for as long as it
 * is listed there. DEC-1909 renamed the seventeen tool templates
 * `<tool>-alternative`; DEC-2071 names each for its job, so a template has a
 * former name for every name it shipped under: `inventory` was `baserow`, then
 * `baserow-alternative`. 004 to 006 drive the binary with them, by name and by
 * old repository address.
 *
 * TWO ORACLES, AND THEY MUST AGREE. `OLD_NAMES` pins the decisions; the
 * catalogue's `replaces` and `formerly` lists are what ships. 001 and 004 drive
 * the binary with the pinned names, so a catalogue that dropped a name cannot
 * hide it; 002 and 005 hold the catalogue to the same names, no fewer and no
 * more, so a rename that forgets its row here fails.
 */

const TEMPLATES_DIR = templatesDir()

interface OldNames {
  /** The name the template ships under now. */
  readonly current: string
  /** Every name it, or a template merged into it, shipped under before: still accepted, with a notice. */
  readonly formerly: readonly string[]
  /** The retired names it took over from: refused. */
  readonly replaces: readonly string[]
}

/**
 * The old names the decisions give each template. To rename a template, change
 * `current` and add the name it leaves to `formerly`; a retired name that
 * becomes a template's name leaves `replaces`. To merge two templates, join
 * their rows into one that keeps every name of both.
 */
const OLD_NAMES: readonly OldNames[] = [
  { current: 'crm', formerly: ['airtable', 'airtable-alternative'], replaces: [] },
  { current: 'social-media', formerly: [], replaces: ['content-calendar'] },
  { current: 'inventory', formerly: ['baserow', 'baserow-alternative'], replaces: [] },
  { current: 'expenses', formerly: ['google-sheets', 'google-sheets-alternative'], replaces: [] },
  { current: 'equipment-loans', formerly: ['zite', 'zite-alternative'], replaces: ['assets'] },
  { current: 'survey', formerly: ['typeform', 'typeform-alternative'], replaces: [] },
  {
    current: 'registrations',
    formerly: ['google-forms', 'google-forms-alternative', 'tally', 'tally-alternative'],
    replaces: ['events'],
  },
  {
    current: 'client-intake',
    formerly: ['jotform', 'jotform-alternative'],
    replaces: ['helpdesk', 'people'],
  },
  { current: 'hiring', formerly: ['fillout', 'fillout-alternative'], replaces: [] },
  {
    current: 'staff-requests',
    formerly: ['microsoft-forms', 'microsoft-forms-alternative'],
    replaces: [],
  },
  {
    current: 'automations',
    formerly: [
      'zapier',
      'zapier-alternative',
      'make',
      'make-alternative',
      'n8n',
      'n8n-alternative',
    ],
    replaces: ['automation-recipes'],
  },
  {
    current: 'projects',
    formerly: ['notion', 'notion-alternative'],
    replaces: ['docs-site', 'knowledge-base', 'intranet', 'mcp-server'],
  },
  {
    current: 'website',
    formerly: ['webflow', 'webflow-alternative'],
    replaces: ['landing-page', 'marketing-site', 'blog'],
  },
  { current: 'backend', formerly: ['supabase', 'supabase-alternative'], replaces: ['api-only'] },
  {
    current: 'order-management',
    formerly: ['retool', 'retool-alternative'],
    replaces: ['app-starter', 'company-os'],
  },
]

/** Each retired name, with the template that took it over. */
const RETIRED: ReadonlyArray<readonly [string, string]> = OLD_NAMES.flatMap(
  ({ current, replaces }) => replaces.map((name) => [name, current] as const)
)

/** Each former name, with the template it opens. */
const FORMER: ReadonlyArray<readonly [string, string]> = OLD_NAMES.flatMap(
  ({ current, formerly }) => formerly.map((name) => [name, current] as const)
)

interface CatalogEntry {
  readonly replaces?: readonly string[]
  readonly formerly?: readonly string[]
}

function readCatalog(): Readonly<Record<string, CatalogEntry>> {
  return JSON.parse(readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')) as Record<
    string,
    CatalogEntry
  >
}

/**
 * The catalogue's own map, inverted from its `replaces` lists: retired name → every template claiming it.
 */
function catalogAliases(): ReadonlyMap<string, readonly string[]> {
  const aliases = new Map<string, string[]>()
  for (const [slug, entry] of Object.entries(readCatalog())) {
    for (const retired of entry.replaces ?? []) {
      aliases.set(retired, [...(aliases.get(retired) ?? []), slug])
    }
  }
  return aliases
}

/** The catalogue's rename map, inverted from its `formerly` lists: former name → every template claiming it. */
function catalogFormerNames(): ReadonlyMap<string, readonly string[]> {
  const formerly = new Map<string, string[]>()
  for (const [slug, entry] of Object.entries(readCatalog())) {
    for (const former of entry.formerly ?? []) {
      formerly.set(former, [...(formerly.get(former) ?? []), slug])
    }
  }
  return formerly
}

/** The slugs listed after `Available templates:` in an `init` refusal. */
function availableTemplatesIn(stderr: string): readonly string[] {
  const line = stderr.split('\n').find((candidate) => candidate.includes('Available templates:'))
  expect(line, `no "Available templates:" line in:\n${stderr}`).toBeDefined()
  return (line ?? '')
    .slice((line ?? '').indexOf(':') + 1)
    .split(',')
    .map((slug) => slug.trim())
    .filter((slug) => slug.length > 0)
}

/** The slugs an unknown `--template` lists after `Available templates:`. */
async function slugsInitOffers(): Promise<readonly string[]> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-alias-unknown-'))
  try {
    const { stderr, exitCode } = await captureCliCommand('init', [
      '--template',
      'no-such-template-cli-init-aliases',
      join(parent, 'app'),
    ])
    expect(exitCode).toBe(1)
    return availableTemplatesIn(stderr)
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
}

/** CLI-INIT-ALIASES-002: retired names are never listed, and each sits in one successor's replaces. */
async function expectAliasesNeverListed(): Promise<void> {
  // The catalogue carries the decision's map: each retired name in exactly one
  // replaces list, the successor's, and no name in one that is not retired
  const aliases = catalogAliases()
  for (const [retired, successor] of RETIRED) {
    expect(aliases.get(retired), retired).toEqual([successor])
  }
  expect([...aliases.keys()].toSorted()).toEqual(RETIRED.map(([name]) => name).toSorted())

  // AND: no retired name is a template the binary lists, in either form
  const human = await captureCliCommand('templates')
  expect(human.exitCode, human.stderr).toBe(0)
  const json = await captureCliCommand('templates', ['--json'])
  expect(json.exitCode, json.stderr).toBe(0)
  const rows = (JSON.parse(json.stdout) as { readonly templates: readonly { slug: string }[] })
    .templates
  const listed = rows.map((row) => row.slug)
  expect(listed.length).toBeGreaterThan(10)
  const offered = await slugsInitOffers()
  expect(offered.length).toBeGreaterThan(10)
  for (const [retired] of RETIRED) {
    expect(listed, `${retired} is listed by sovrium templates --json`).not.toContain(retired)
    expect(
      human.stdout.split('\n').some((line) => line.trimStart().startsWith(`${retired} `)),
      `${retired} has a line in sovrium templates`
    ).toBe(false)
    expect(offered, `${retired} is offered by an unknown --template`).not.toContain(retired)
  }
}

/** A GitHub tarball host that knows no repository: every request answers 404, and is counted. */
function startEmptyTarballHost(): Promise<{
  readonly server: Server
  readonly origin: string
  readonly requests: () => number
}> {
  return new Promise((resolve) => {
    let count = 0
    const server = createServer((_req, res) => {
      count += 1
      res.writeHead(404)
      res.end('Not Found')
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({ server, origin: `http://127.0.0.1:${port}`, requests: () => count })
    })
  })
}

/**
 * Two retired templates' old repository addresses: GitHub references like any
 * other now. Neither name is one DEC-2071 gives a template again.
 */
const RETIRED_ADDRESSES: readonly string[] = [
  'sovrium/helpdesk-template',
  'https://github.com/sovrium/blog-template',
]

/**
 * CLI-INIT-ALIASES-001: a retired name is an unknown template (exit 1, the
 * list shown, nothing written, no download), and its old repository address
 * is fetched from GitHub like any other reference.
 */
async function expectRetiredNamesAreUnknown(): Promise<void> {
  const { server, origin, requests } = await startEmptyTarballHost()
  const env = { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1', SOVRIUM_TEMPLATE_HOST: origin }
  try {
    for (const [retired, successor] of RETIRED) {
      const parent = await mkdtemp(join(tmpdir(), `sovrium-alias-${retired}-`))
      const dir = join(parent, 'app')
      try {
        // WHEN: the retired name is passed to init --template
        const { stdout, stderr, exitCode } = await captureCliCommand(
          'init',
          ['--template', retired, dir],
          { env, timeout: 60_000 }
        )

        // THEN: it is refused as an unknown template, with the list of templates
        expect(exitCode, `${retired}: ${stdout}\n${stderr}`).toBe(1)
        expect(stderr, retired).toContain(`Unknown template "${retired}"`)
        const offered = availableTemplatesIn(stderr)
        expect(offered, `${retired}: the list lacks its successor`).toContain(successor)
        expect(offered, `${retired}: the list offers the retired name`).not.toContain(retired)

        // AND: no project was written (the refusal is not a scaffold with a warning)
        expect(existsSync(join(dir, 'app.yaml')), `${retired}: app.yaml was written`).toBe(false)
      } finally {
        await rm(parent, { recursive: true, force: true })
      }
    }
    // AND: a retired name is refused locally, without asking GitHub
    expect(requests(), 'a retired --template name reached the tarball host').toBe(0)

    for (const address of RETIRED_ADDRESSES) {
      const parent = await mkdtemp(join(tmpdir(), 'sovrium-alias-retired-remote-'))
      const dir = join(parent, 'app')
      const before = requests()
      try {
        // WHEN: the old repository address of a retired template is passed to init
        const { stdout, stderr, exitCode } = await captureCliCommand(
          'init',
          ['--template', address, dir],
          { env, timeout: 60_000 }
        )

        // THEN: it is fetched like any GitHub reference, and fails because the
        // repository does not exist; no bundled template opens in its place
        expect(requests(), `${address}: the tarball host was never asked`).toBeGreaterThan(before)
        expect(exitCode, `${address}: ${stdout}\n${stderr}`).toBe(1)
        expect(stderr, address).toMatch(/not found/i)
        expect(`${stdout}\n${stderr}`, address).not.toContain('scaffolds the bundled')
        expect(existsSync(join(dir, 'app.yaml')), `${address}: app.yaml was written`).toBe(false)
      } finally {
        await rm(parent, { recursive: true, force: true })
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

/**
 * Old repository addresses of a LIVE slug, in each accepted form, and the
 * bundled template each opens: the starter's, and that of a retired job name
 * that is a template's name again (`inventory`).
 */
const OLD_ADDRESSES: ReadonlyArray<readonly [string, string]> = [
  ['sovrium/hello-world-template', 'hello-world'],
  ['gh:sovrium/hello-world-template', 'hello-world'],
  ['https://github.com/sovrium/hello-world-template', 'hello-world'],
  ['sovrium/inventory-template', 'inventory'],
]

/**
 * A template's bundled `app.yaml`, which `init` copies as it is. The whole file,
 * because most templates open on the same comment: only what follows (the demo's
 * name first) tells one from another.
 */
function bundledConfig(slug: string): string {
  return readFileSync(join(TEMPLATES_DIR, slug, 'app.yaml'), 'utf-8')
}

/**
 * CLI-INIT-ALIASES-003: an old `sovrium/<live slug>-template` address
 * scaffolds the bundled template, with no download, and says to use
 * `--template <slug>`.
 */
async function expectOldRepositoryIsLocalAlias(): Promise<void> {
  const { server, origin, requests } = await startEmptyTarballHost()
  try {
    for (const [address, slug] of OLD_ADDRESSES) {
      const parent = await mkdtemp(join(tmpdir(), 'sovrium-alias-remote-'))
      const dir = join(parent, 'app')
      try {
        // WHEN: the old address is passed to init, with a tarball host that has nothing
        const { stdout, stderr, exitCode } = await captureCliCommand(
          'init',
          ['--template', address, dir],
          {
            env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1', SOVRIUM_TEMPLATE_HOST: origin },
            timeout: 60_000,
          }
        )

        // THEN: it succeeds with the bundled template's config
        expect(exitCode, `${address}: ${stderr}`).toBe(0)
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8'), address).toBe(bundledConfig(slug))

        // AND: it says to pass the template's name, and names no repository
        const output = `${stdout}\n${stderr}`
        expect(output, address).toContain(`--template ${slug}`)
        expect(output, address).not.toMatch(/sovrium\/[\w.-]+-template/)
      } finally {
        await rm(parent, { recursive: true, force: true })
      }
    }
    // AND: nothing was downloaded
    expect(requests(), 'an old address reached the tarball host').toBe(0)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

/**
 * CLI-INIT-ALIASES-004: a former name scaffolds the template it was renamed
 * to, with a notice on stderr naming both and saying when the old name stops
 * working.
 */
async function expectFormerNameScaffoldsSuccessor(): Promise<void> {
  for (const [former, current] of FORMER) {
    const parent = await mkdtemp(join(tmpdir(), `sovrium-alias-former-${former}-`))
    const dir = join(parent, 'app')
    try {
      // WHEN: the former name is passed to init --template
      const { stdout, stderr, exitCode } = await captureCliCommand(
        'init',
        [dir, '--template', former],
        { timeout: 60_000 }
      )

      // THEN: it succeeds with the renamed template's config
      expect(exitCode, `${former}: ${stdout}\n${stderr}`).toBe(0)
      expect(await readFile(join(dir, 'app.yaml'), 'utf-8'), former).toBe(bundledConfig(current))

      // AND: stderr names the old and the new name, says to pass the new one,
      // and says the old one stops working at the next minor release
      expect(stderr, former).toContain(`"${former}" is now named "${current}"`)
      expect(stderr, former).toContain(`--template ${current}`)
      expect(stderr, former).toMatch(/next minor release/)
    } finally {
      await rm(parent, { recursive: true, force: true })
    }
  }
}

/**
 * CLI-INIT-ALIASES-005: no former name is listed, and each sits in the
 * `formerly` of exactly the template it was renamed to, never in a `replaces`.
 */
async function expectFormerNamesNeverListed(): Promise<void> {
  // The catalogue carries the renames: each former name in exactly one formerly
  // list, its template's, and no name in one that is missing here
  const formerly = catalogFormerNames()
  for (const [former, current] of FORMER) {
    expect(formerly.get(former), former).toEqual([current])
  }
  expect([...formerly.keys()].toSorted()).toEqual(FORMER.map(([name]) => name).toSorted())
  // AND: no name is both renamed (still accepted) and retired (refused)
  const retired = catalogAliases()
  for (const [former] of FORMER) {
    expect(retired.has(former), `${former} is in a replaces list too`).toBe(false)
  }

  // AND: the binary lists every current name and no former one, in either form
  const human = await captureCliCommand('templates')
  expect(human.exitCode, human.stderr).toBe(0)
  const json = await captureCliCommand('templates', ['--json'])
  expect(json.exitCode, json.stderr).toBe(0)
  const listed = (
    JSON.parse(json.stdout) as { readonly templates: readonly { slug: string }[] }
  ).templates.map((row) => row.slug)
  const offered = await slugsInitOffers()
  for (const [former, current] of FORMER) {
    expect(listed, `${current} is missing from sovrium templates --json`).toContain(current)
    expect(offered, `${current} is missing from an unknown --template`).toContain(current)
    expect(listed, `${former} is listed by sovrium templates --json`).not.toContain(former)
    expect(
      human.stdout.split('\n').some((line) => line.trimStart().startsWith(`${former} `)),
      `${former} has a line in sovrium templates`
    ).toBe(false)
    expect(offered, `${former} is offered by an unknown --template`).not.toContain(former)
  }
}

/**
 * Old repository addresses of renamed templates, in each accepted form, and the
 * former name in each. The template it opens is read from `OLD_NAMES`. A
 * template renamed twice answers to the address of both its former names.
 */
const RENAMED_ADDRESSES: ReadonlyArray<readonly [string, string]> = [
  ['sovrium/airtable-template', 'airtable'],
  ['sovrium/airtable-alternative-template', 'airtable-alternative'],
  ['gh:sovrium/notion-template', 'notion'],
  ['https://github.com/sovrium/google-forms-template', 'google-forms'],
  ['sovrium/baserow-template', 'baserow'],
  ['gh:sovrium/baserow-alternative-template', 'baserow-alternative'],
]

/** The template a former name opens. */
function currentNameOf(former: string): string {
  const current = FORMER.find(([name]) => name === former)?.[1]
  if (current === undefined) throw new Error(`${former} is no template's former name in OLD_NAMES`)
  return current
}

/**
 * CLI-INIT-ALIASES-006: the old `sovrium/<former name>-template` address
 * scaffolds the renamed template with no download, and says to use
 * `--template <current name>`.
 */
async function expectRenamedRepositoryIsLocalAlias(): Promise<void> {
  const { server, origin, requests } = await startEmptyTarballHost()
  try {
    for (const [address, former] of RENAMED_ADDRESSES) {
      const current = currentNameOf(former)
      const parent = await mkdtemp(join(tmpdir(), 'sovrium-alias-renamed-remote-'))
      const dir = join(parent, 'app')
      try {
        // WHEN: the old address is passed to init, with a tarball host that has nothing
        const { stdout, stderr, exitCode } = await captureCliCommand(
          'init',
          ['--template', address, dir],
          {
            env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1', SOVRIUM_TEMPLATE_HOST: origin },
            timeout: 60_000,
          }
        )

        // THEN: it succeeds with the renamed template's config
        expect(exitCode, `${address}: ${stdout}\n${stderr}`).toBe(0)
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8'), address).toBe(bundledConfig(current))

        // AND: it says to pass the current name
        expect(`${stdout}\n${stderr}`, address).toContain(`--template ${current}`)
      } finally {
        await rm(parent, { recursive: true, force: true })
      }
    }
    // AND: nothing was downloaded
    expect(requests(), 'an old address of a renamed template reached the tarball host').toBe(0)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

test.describe('US-CLI-INIT-ALIASES: old template names', () => {
  test(
    'CLI-INIT-ALIASES-001: should refuse a retired template name as unknown, and fetch its old repository address like any other',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: the names DEC-1274 retired and no template carries again, past their alias period
      // WHEN: each is passed to init --template, by name and as its old repository address
      // THEN: a name exits 1 as an unknown template, lists the templates and
      // writes nothing; an address is fetched from GitHub and fails as missing
      await expectRetiredNamesAreUnknown()
    }
  )

  test(
    'CLI-INIT-ALIASES-002: should list no retired name in sovrium templates or an unknown --template, and keep each in one replaces',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the names DEC-1274 retired and no template carries again
      // WHEN: the templates are listed, as text, as JSON and in init's refusal
      // THEN: none of them is listed, and each one is in the replaces of
      // exactly the template the decision names
      await expectAliasesNeverListed()
    }
  )

  test(
    'CLI-INIT-ALIASES-003: should scaffold the bundled template for sovrium/<live slug>-template with no download and say to use --template <slug>',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a GitHub tarball host that holds no repository
      // WHEN: a developer passes an old sovrium/<slug>-template address of a live template, in each form
      // THEN: the bundled template is scaffolded, the host is never asked, and
      // the output says to use --template <slug> and names no repository
      await expectOldRepositoryIsLocalAlias()
    }
  )

  test(
    'CLI-INIT-ALIASES-004: should scaffold the renamed template for a former name, with a notice naming both and when the old name stops working',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      // GIVEN: the renamed templates, one of them renamed twice
      // WHEN: each former name is passed to init --template
      // THEN: init exits 0 with the renamed template's tree, and stderr says
      // the old name is now the new one, to pass --template <new name>, and
      // that the old name stops working at the next minor release
      await expectFormerNameScaffoldsSuccessor()
    }
  )

  test(
    'CLI-INIT-ALIASES-005: should list only the current template names, and keep each former name in exactly one template formerly list and in no replaces',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: every former name, and the name its template ships under now
      // WHEN: the templates are listed, as text, as JSON and in init's refusal
      // THEN: every current name is listed and no former one; each former name
      // is in the formerly list of exactly its renamed template, and in no replaces
      await expectFormerNamesNeverListed()
    }
  )

  test(
    'CLI-INIT-ALIASES-006: should scaffold the renamed template for sovrium/<former name>-template with no download and say to use --template <current name>',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a GitHub tarball host that holds no repository
      // WHEN: a developer passes the old address of a renamed template, in each form
      // THEN: the renamed template is scaffolded, the host is never asked, and
      // the output says to use --template <current name>
      await expectRenamedRepositoryIsLocalAlias()
    }
  )

  // ── @regression test ───────────────────────────────────────────────────────

  test(
    'CLI-INIT-ALIASES-REGRESSION: a developer passing a retired template name is shown the current list, and a live template opens from its old address',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)

      await test.step('CLI-INIT-ALIASES-002: the retired names are never listed', async () => {
        await expectAliasesNeverListed()
      })

      await test.step('CLI-INIT-ALIASES-001: a retired name is an unknown template', async () => {
        await expectRetiredNamesAreUnknown()
      })

      await test.step('CLI-INIT-ALIASES-003: a live template opens from its old address', async () => {
        await expectOldRepositoryIsLocalAlias()
      })

      await test.step('CLI-INIT-ALIASES-005: the former names are never listed, each in one formerly', async () => {
        await expectFormerNamesNeverListed()
      })

      await test.step('CLI-INIT-ALIASES-004: a former name scaffolds its renamed template, with a notice', async () => {
        await expectFormerNameScaffoldsSuccessor()
      })

      await test.step('CLI-INIT-ALIASES-006: a renamed template opens from its old address', async () => {
        await expectRenamedRepositoryIsLocalAlias()
      })
    }
  )
})
