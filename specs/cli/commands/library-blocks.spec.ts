/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { generateSync } from 'otplib'
import * as prettier from 'prettier'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext, Browser, BrowserContext, Locator, Page } from '@playwright/test'

/**
 * E2E specs for the application blocks: auth, dashboard, settings, record pages and data grids
 *
 * Source: docs/user-stories/as-developer/cli/commands/library-blocks.md
 * User Story: US-CLI-COMMANDS-LIBRARY-BLOCKS
 *
 * ONE CONTRACT PER BLOCK, AND IT IS THE INSTALL, NOT THE DRAWING. Each spec
 * installs one block into a small but real project with `sovrium library add
 * block/<slug>`, passing the block's parameters with `--set`, then proves:
 *
 *   1. the install succeeds and `sovrium validate` accepts the result — a block
 *      that installs into a config the engine refuses is no block at all;
 *   2. once a page places the block (`- component: <slug>`), the running app
 *      draws the block's KEY REGIONS — the heading, the form, the list, the
 *      action — read by role, never by class or pixel.
 *
 * The parameter names (`table`, `titleField`, `dateField`, ...) are the contract the block
 * entries are written against; the regions are the ones the design canvases name per block.
 *
 * Every project lives in its own temporary directory; every server is cleaned
 * up in a `finally`, so a failing assertion never leaks a process.
 */

const PASSWORD = 'Reliure-2026-Atelier'

/** A project holding `app.yaml`, the block installed into it, and a page placing it. */
interface BlockProject {
  readonly app: string
  readonly slug: string
  readonly sets?: readonly string[]
  /** The YAML of `pages:` to append once the block is installed. */
  readonly pages: string
  /** Values for the variables the app declares in `env:`, given to the server only. */
  readonly env?: Readonly<Record<string, string>>
  /** Further blocks installed after the first, each with its own parameters. */
  readonly alsoInstall?: readonly { readonly slug: string; readonly sets?: readonly string[] }[]
  /**
   * `seed/<table>.yaml` files, loaded with `sovrium seed` once the server is up
   * — rows written by no person, as an import writes them.
   */
  readonly seed?: Readonly<Record<string, string>>
}

/**
 * An outgoing-mail configuration. The sign-in block offers its reset link only
 * on an instance that can send the reset mail; no mail is sent where this is
 * used, so nothing needs to listen on the port.
 */
const MAIL_CONFIGURED = { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1025', SMTP_SECURE: 'false' } as const

/**
 * Install the block, validate, place it on a page, boot the app and run `fn`
 * against the running server. Every step asserts its own success, so a red
 * spec says which one failed.
 */
async function withInstalledBlock(
  project: BlockProject,
  fn: (server: { readonly url: string; readonly dir: string }) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-blocks-'))
  try {
    await writeFile(join(dir, 'app.yaml'), project.app, 'utf-8')
    const sets = (project.sets ?? []).flatMap((set) => ['--set', set])

    const installed = await captureCliCommand(
      'library',
      ['add', `block/${project.slug}`, ...sets],
      { cwd: dir }
    )
    expect(installed.exitCode, installed.stderr).toBe(0)

    for (const extra of project.alsoInstall ?? []) {
      const extraSets = (extra.sets ?? []).flatMap((set) => ['--set', set])
      const added = await captureCliCommand(
        'library',
        ['add', `block/${extra.slug}`, ...extraSets],
        { cwd: dir }
      )
      expect(added.exitCode, added.stderr).toBe(0)
    }

    await appendFile(join(dir, 'app.yaml'), project.pages, 'utf-8')
    const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
    expect(validation.exitCode, validation.stderr).toBe(0)

    // A seeded project shares one data directory between the server and the
    // `seed` command, so both read and write the same database.
    const dataDir = join(dir, 'data')
    if (project.seed !== undefined) {
      await mkdir(dataDir, { recursive: true })
      await mkdir(join(dir, 'seed'), { recursive: true })
    }
    await Promise.all(
      Object.entries(project.seed ?? {}).map(([table, yaml]) =>
        writeFile(join(dir, 'seed', `${table}.yaml`), yaml, 'utf-8')
      )
    )

    const server = await startCliWithConfigFile(join(dir, 'app.yaml'), {
      ...(project.seed === undefined ? {} : { dataDir }),
      ...(project.env === undefined ? {} : { env: { ...project.env } }),
    })
    try {
      if (project.seed !== undefined) {
        const seeded = await captureCliCommand('seed', ['app.yaml'], {
          cwd: dir,
          env: { SOVRIUM_DATA_DIR: dataDir },
        })
        expect(seeded.exitCode, seeded.stderr).toBe(0)
      }
      await fn({ url: server.url, dir })
    } finally {
      await server.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Sign up through the running server, which signs the page's context in. */
async function signUpOn(page: Page, url: string, email: string, name: string): Promise<void> {
  const response = await page.request.post(`${url}/api/auth/sign-up/email`, {
    data: { email, password: PASSWORD, name },
  })
  expect(response.status()).toBe(200)
}

/** Sign in through the running server, which signs the page's context in. */
async function signInOn(page: Page, url: string, email: string): Promise<void> {
  const response = await page.request.post(`${url}/api/auth/sign-in/email`, {
    data: { email, password: PASSWORD },
  })
  expect(response.status()).toBe(200)
}

/**
 * Give `email` an account with two-step on, sign it out, then type its password
 * through the running server: the page's context now holds a sign-in waiting
 * for its code, as it does once a sign-in form sends it to the code page.
 */
async function signInOwingACode(page: Page, url: string, email: string): Promise<void> {
  await signUpOn(page, url, email, 'Inès Garnier')
  const enabled = await page.request.post(`${url}/api/auth/two-factor/enable`, {
    data: { password: PASSWORD },
  })
  expect(enabled.status()).toBe(200)
  const { totpURI } = (await enabled.json()) as { totpURI: string }
  const secret = totpURI.match(/secret=([A-Z2-7]+)/)?.[1] ?? ''
  const verified = await page.request.post(`${url}/api/auth/two-factor/verify-totp`, {
    data: { code: generateSync({ secret }) },
  })
  expect(verified.status()).toBe(200)
  await page.request.post(`${url}/api/auth/sign-out`)
  await page.context().clearCookies()
  const owing = await page.request.post(`${url}/api/auth/sign-in/email`, {
    data: { email, password: PASSWORD },
  })
  expect(((await owing.json()) as { twoFactorRedirect?: boolean }).twoFactorRedirect).toBe(true)
}

/** One page placing the block at `path`, optionally bound to a record. */
const placingPage = (slug: string, path: string, extra = ''): string => `
pages:
  - name: ${slug}
    path: ${path}
    meta:
      lang: en-GB
      title: ${slug}
      description: The ${slug} block placed on a page
${extra}    components:
      - component: ${slug}
`

/** A public app with no table, for the blocks that only lay out content. */
const JOURNAL_APP = `# Atelier Marceau — the bindery's journal
name: atelier-marceau

components: []
`

/**
 * An app with email-and-password sign-in, plus whatever auth options a block
 * needs. Sign-up is open unless `extra` says otherwise.
 */
const authApp = (extra = ''): string => `# Atelier Marceau — the bindery's back office
name: atelier-marceau

auth:
${extra.includes('allowSignUp') ? '' : '  allowSignUp: true\n'}  strategies:
    - type: emailAndPassword
${extra}
components: []
`

/** One OpenID provider owning marceau.example, its two variables declared. */
const SSO_AUTH = `  sso:
    - id: okta
      type: oidc
      label: Sign in with Okta
      domains: [marceau.example]
      oidc:
        issuer: https://idp.marceau.example
        clientId: $env.OKTA_CLIENT_ID
        clientSecret: $env.OKTA_CLIENT_SECRET
env:
  - key: OKTA_CLIENT_ID
  - key: OKTA_CLIENT_SECRET
`

/** Values for the provider's variables, given to the server only. */
const SSO_ENV = { OKTA_CLIENT_ID: 'marceau-back-office', OKTA_CLIENT_SECRET: 'okta-test-secret' }

/**
 * Run `sovrium library add` for each block in a fresh project holding `app`,
 * then hand `fn` the directory — for the criteria about what an install
 * WRITES, which need no server.
 */
async function withInstalls(
  app: string,
  installs: readonly { readonly slug: string; readonly sets?: readonly string[] }[],
  fn: (dir: string, outputs: readonly string[]) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-blocks-params-'))
  try {
    await writeFile(join(dir, 'app.yaml'), app, 'utf-8')
    const outputs: string[] = []
    for (const install of installs) {
      const sets = (install.sets ?? []).flatMap((set) => ['--set', set])
      const added = await captureCliCommand('library', ['add', `block/${install.slug}`, ...sets], {
        cwd: dir,
      })
      expect(added.exitCode, `${install.slug}: ${added.stderr}`).toBe(0)
      outputs.push(added.stdout)
    }
    await fn(dir, outputs)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The fragment `library add` wrote for a block. */
const fragmentOf = (dir: string, slug: string): Promise<string> =>
  readFile(join(dir, 'library', 'block', `${slug}.yaml`), 'utf-8')

/** The auth blocks installed with no `--set` into an app that sets `auth.loginPage`. */
const AUTH_BLOCKS_WITHOUT_SETS = [
  { slug: 'auth-password-reset' },
  { slug: 'auth-sign-up' },
  { slug: 'auth-magic-link' },
  { slug: 'auth-two-factor' },
  { slug: 'auth-sso' },
  { slug: 'auth-invitation-accept' },
] as const

/** Every fragment those installs write that links back to the sign-in page. */
const SIGN_IN_LINKING_FRAGMENTS = [
  'auth-password-reset',
  'auth-password-reset-new',
  'auth-sign-up',
  'auth-magic-link',
  'auth-two-factor',
  'auth-sso',
  'auth-invitation-accept',
] as const

/** An email-and-password app whose own sign-in page is /connexion, with the SSO provider. */
const CONNEXION_APP = authApp(`  loginPage: /connexion\n${SSO_AUTH}`)

/** An orders app: the table every dashboard block reads. */
const ORDERS_APP = `# Atelier Marceau — orders and their activity
name: atelier-marceau

auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword

tables:
  - id: 1
    name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text }
      - { id: 2, name: client, type: single-line-text }
      - { id: 3, name: amount, type: currency, currency: EUR }
      - { id: 4, name: ordered_at, type: date }
      - { id: 5, name: category, type: single-select, options: [{ value: Binding }, { value: Restoration }, { value: Gilding }] }
      - { id: 6, name: status, type: status, options: [{ value: Open }, { value: Late }, { value: Done }] }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
    views:
      - id: open-orders
        name: Open orders
        filters: { field: status, operator: equals, value: Open }
  - id: 2
    name: activity
    fields:
      - { id: 1, name: actor, type: single-line-text }
      - { id: 2, name: summary, type: single-line-text }
      - { id: 3, name: happened_at, type: datetime }
    permissions:
      read: authenticated

components: []
`

/** A projects app with tasks under each project: the record-page blocks bind it. */
const PROJECTS_APP = `# Atelier Marceau — projects and their tasks
name: atelier-marceau

auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword

tables:
  - id: 1
    name: projects
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: status, type: status, options: [{ value: Active }, { value: On hold }, { value: Closed }] }
      - { id: 3, name: client, type: single-line-text }
      - { id: 4, name: budget, type: currency, currency: EUR }
      - { id: 5, name: due_date, type: date }
      - { id: 6, name: description, type: long-text }
      - { id: 7, name: priority, type: single-select, options: [{ value: low }, { value: medium }, { value: high }] }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: authenticated
      comment: authenticated
  - id: 2
    name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: project, type: relationship, relatedTable: projects }
      - { id: 3, name: done, type: checkbox }
    permissions:
      read: authenticated
      create: authenticated

components: []
`

/**
 * The projects app with creation reserved to admins (CLI-LIBRARY-BLOCKS-040):
 * a member reads and edits projects but may not create one.
 */
const ADMIN_CREATES_PROJECTS_APP = PROJECTS_APP.replace(
  '      create: authenticated\n      update: authenticated\n      delete: authenticated\n      comment: authenticated',
  '      create: [admin]\n      update: authenticated\n      delete: authenticated\n      comment: authenticated'
)

/**
 * The projects app drawing large controls (CLI-LIBRARY-BLOCKS-041): its density
 * ladder sizes the controls at 48px with 17px body text, the scale an app read
 * on a phone, or by someone who never read a manual, may choose.
 */
const LARGE_CONTROLS_PROJECTS_APP = PROJECTS_APP.replace(
  '\ntables:\n',
  `
design:
  typeScale:
    steps:
      body: { size: 17px, lineHeight: 1.53 }
      bodySmall: { size: 15px, lineHeight: 1.47 }
  density:
    controls: scaled
    default: cozy
    steps:
      compact: { rowY: 8px, controlH: 44px, buttonH: 44px, gap: 8px, text: 15px }
      cozy: { rowY: 12px, controlH: 48px, buttonH: 48px, gap: 8px, text: 15px }
      roomy: { rowY: 16px, controlH: 56px, buttonH: 48px, gap: 16px, text: 17px }

tables:
`
)

/** The operator account the server bootstraps as admin. */
const PROJECTS_ADMIN = { email: 'claire@marceau.example', password: PASSWORD }

/**
 * CLI-LIBRARY-BLOCKS-040: the toolbar's New button is drawn for a reader the
 * table lets create, and not for one it refuses, with no parameter saying so.
 */
async function expectNewWithheldFromNonCreators(page: Page, url: string): Promise<void> {
  // GIVEN: a member, who may read the projects but not create one
  await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
  await page.goto(`${url}/projects`)
  const controls = page.getByRole('group', { name: 'Table controls' })
  // Control: the toolbar itself is drawn for her, and the table refuses her a new project
  await expect(controls.getByRole('searchbox')).toBeVisible()
  const refused = await page.request.post(`${url}/api/tables/projects/records`, {
    data: { title: 'Winter catalogue', status: 'Active' },
  })
  expect(refused.ok()).toBe(false)

  // THEN: no New button is drawn, nor its label sent in the page
  await expect(controls.getByRole('button', { name: 'New project' })).toHaveCount(0)
  expect(await page.content()).not.toContain('New project')

  // WHEN: the admin opens the same page
  await page.context().clearCookies()
  await signInOn(page, url, PROJECTS_ADMIN.email)
  await page.goto(`${url}/projects`)

  // THEN: the New button is hers
  await expect(controls.getByRole('button', { name: 'New project' })).toBeVisible()
}

/**
 * How wide a word is drawn inside a button: the width of the leaf holding
 * it, 1px or less when it is only announced (screen-reader text).
 */
const drawnWordWidth = (button: Locator, word: string): Promise<number> =>
  button.evaluate((element, text) => {
    const holder = [...element.querySelectorAll('*')].find(
      (node) => node.textContent?.trim() === text && node.children.length === 0
    )
    return holder?.getBoundingClientRect().width ?? 0
  }, word)

/** The parameters binding the data-table block to the projects table. */
const DATA_TABLE_SETS = [
  'table=projects',
  'referenceField=title',
  'clientField=client',
  'statusField=status',
  'amountField=budget',
  'dateField=due_date',
]

/** The parameters binding the row-actions block to the projects table. */
const ROW_ACTIONS_SETS = [
  'table=projects',
  'titleField=title',
  'statusField=status',
  'doneValue=Closed',
  'priorityField=priority',
  'priorityChoices=low,medium,high',
]

/** The record-page binding every record block is placed under. */
const RECORD_BINDING = `    dataSource:
      table: projects
      mode: single
      param: id
`

/** Create the Spring rebrand project through the API; returns its id. */
async function createProject(page: Page, url: string): Promise<number> {
  const created = await page.request.post(`${url}/api/tables/projects/records`, {
    data: {
      title: 'Spring rebrand',
      status: 'Active',
      client: 'Maison Lefort',
      budget: 12_400,
      due_date: '2026-11-30',
    },
  })
  expect(created.status()).toBe(201)
  return ((await created.json()) as { id: number }).id
}

/**
 * The parameters binding the composed toolbar to the projects table and its
 * channel, with the New button opening the page's `project-sheet`.
 */
const TOOLBAR_SETS = [
  'table=projects',
  'channel=projects-filter',
  'facetField=status',
  'newSheet=project-sheet',
]

/**
 * The parameter holding Export CSV back until the bound table holds a record.
 * Left unset, the block draws Export CSV on an empty table too.
 */
const EXPORT_WHEN_RECORDS = ['hideExportWhenEmpty=true']

/** A board of the projects by status, on the toolbar's channel. */
const BOARD_ON_CHANNEL = `      - type: kanban
        props: { data-testid: projects-board }
        dataSource: { table: projects, bindTo: projects-filter, sharedFilter: {} }
        kanbanGroupBy: { field: status }
        card: { children: [{ type: text, element: h3, content: $record.title }] }
`

/** The page placing the composed toolbar above a grid on its channel, plus `extra`. */
const toolbarPage = (extra = ''): string => `
pages:
  - name: projects
    path: /projects
    meta:
      lang: en-GB
      title: Projects
      description: The composed toolbar above the projects
    components:
      - component: data-table-toolbar
      - type: table
        props: { data-testid: projects-grid }
        dataSource: { table: projects, bindTo: projects-filter, sharedFilter: {} }
        columns:
          - { field: title, label: Title }
          - { field: client, label: Client }
          - { field: status, label: Status }
      - type: sheet
        props: { id: project-sheet }
        dataSource: { table: projects }
        title: New project
        description: Name the project and its client.
        children:
          - { type: text, element: p, content: The project form goes here. }
${extra}`

/** Create the Autumn catalogue project, a second client on hold. */
async function createSecondProject(page: Page, url: string): Promise<void> {
  const created = await page.request.post(`${url}/api/tables/projects/records`, {
    data: { title: 'Autumn catalogue', status: 'On hold', client: 'Éditions Vaillant' },
  })
  expect(created.status()).toBe(201)
}

const PROJECT_SETS = [
  'table=projects',
  'titleField=title',
  'statusField=status',
  'fact1=client',
  'fact2=budget',
  'fact3=due_date',
] as const

const DASHBOARD_SETS = [
  'table=orders',
  'dateField=ordered_at',
  'amountField=amount',
  'categoryField=category',
  'currency=EUR',
  'activityTable=activity',
  'actorField=actor',
] as const

/** The period window a dashboard page declares for its blocks to read. */
const DASHBOARD_WINDOW = `    window:
      default: 30d
      presets:
        - { id: 7d }
        - { id: 30d }
        - { id: 90d }
`

// ─── pinned-messages ────────────────────────────────────────────────────────
//
// The bindery's #atelier chat: a messages table every member reads and writes,
// whose `update` permission names the administrator alone — the moderator the
// block's buttons are drawn for. A member who signed up is never offered the
// buttons, and the records API refuses their update the way it refuses any
// write the caller may not make: 404, never 403.

const CHAT_APP = `# Atelier Marceau — the bindery's chat
name: atelier-marceau

auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword

tables:
  - id: 1
    name: messages
    fields:
      - { id: 1, name: body, type: long-text, required: true }
      - { id: 2, name: author, type: created-by }
      - { id: 3, name: created_at, type: created-at }
      - { id: 4, name: pinned, type: checkbox }
    permissions:
      read: authenticated
      create: authenticated
      update: [admin]

components: []
`

/** The administrator the server seeds at boot — the channel's moderator. */
const MODERATOR_ENV = {
  AUTH_ADMIN_EMAIL: 'ines@marceau.example',
  AUTH_ADMIN_PASSWORD: PASSWORD,
  AUTH_ADMIN_NAME: 'Inès Garnier',
}

const PINNED_PROJECT = {
  app: CHAT_APP,
  slug: 'pinned-messages',
  pages: placingPage('pinned-messages', '/channels/atelier'),
  env: MODERATOR_ENV,
} as const

/** A member at another desk: a context of its own, signed up as Yanis. The caller closes it. */
async function memberDesk(browser: Browser, url: string): Promise<BrowserContext> {
  const desk = await browser.newContext()
  const signedUp = await desk.request.post(`${url}/api/auth/sign-up/email`, {
    data: { email: 'yanis@marceau.example', password: PASSWORD, name: 'Yanis Benali' },
  })
  expect(signedUp.status()).toBe(200)
  return desk
}

/** Post a message through the records API as whoever `request` is signed in as. */
async function postChatMessage(
  request: APIRequestContext,
  url: string,
  body: string
): Promise<string> {
  const created = await request.post(`${url}/api/tables/messages/records`, {
    data: { fields: { body } },
  })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

test.describe('US-CLI-COMMANDS-LIBRARY-BLOCKS: Application blocks for auth, dashboards, settings and record pages', () => {
  // ─── Auth pages ───────────────────────────────────────────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-001: should install auth-sign-in and draw the sign-in form with only the strategies the app offers',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: an app with email and passkey sign-in, and no single sign-on
      await withInstalledBlock(
        {
          app: authApp('  passkeys: true\n'),
          slug: 'auth-sign-in',
          pages: placingPage('auth-sign-in', '/sign-in'),
        },
        async ({ url }) => {
          // WHEN: the sign-in page is opened
          await page.goto(`${url}/sign-in`)

          // THEN: one h1, the email form and the passkey alternative are drawn
          await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
          await expect(page.getByLabel('Email')).toHaveAttribute(
            'autocomplete',
            'username webauthn'
          )
          await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible()

          // AND: the single sign-on link the app did not configure is absent
          await expect(page.getByRole('link', { name: 'Use single sign-on' })).toHaveCount(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-002: should install auth-sso and route a work email to the provider owning its domain',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: an app with one OpenID provider owning marceau.example
      await withInstalledBlock(
        {
          app: authApp(SSO_AUTH),
          slug: 'auth-sso',
          pages: placingPage('auth-sso', '/sso'),
          env: SSO_ENV,
        },
        async ({ url }) => {
          // WHEN: the page is opened
          await page.goto(`${url}/sso`)

          // THEN: the heading, the work-email field and the provider button are drawn
          await expect(
            page.getByRole('heading', { name: 'Sign in with single sign-on' })
          ).toBeVisible()
          await expect(page.getByLabel('Work email')).toBeVisible()
          await expect(page.getByRole('button', { name: /Okta/ })).toBeVisible()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-003: should install auth-sign-up and draw the closed variant when the app closed sign-up',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: an app that closed self-registration
      await withInstalledBlock(
        {
          app: authApp('  allowSignUp: false\n'),
          slug: 'auth-sign-up',
          pages: placingPage('auth-sign-up', '/sign-up'),
        },
        async ({ url }) => {
          // WHEN: the sign-up page is opened
          await page.goto(`${url}/sign-up`)

          // THEN: no account form is drawn, and the page says how to get access
          await expect(page.getByRole('button', { name: 'Create account' })).toHaveCount(0)
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
          await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-004: should install auth-magic-link and replace the form with the sent state after a request',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: an app offering a magic link, which can send emails
      await withInstalledBlock(
        {
          app: authApp('    - type: magicLink\n'),
          slug: 'auth-magic-link',
          pages: placingPage('auth-magic-link', '/magic-link'),
          env: new MailpitHelper().getSmtpEnv(),
        },
        async ({ url }) => {
          // WHEN: the reader asks for a link
          await page.goto(`${url}/magic-link`)
          await page.getByLabel('Email').fill('ines@marceau.example')
          await page.getByRole('button', { name: 'Send me a link' }).click()

          // THEN: the form is replaced by the sent state naming the address
          await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible()
          await expect(page.getByText('ines@marceau.example')).toBeVisible()
          await expect(page.getByLabel('Email')).toHaveCount(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-005: should install auth-password-reset with its request and choose-a-new-password pages',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: an email-and-password app with the block placed on two pages
      await withInstalledBlock(
        {
          app: authApp(),
          slug: 'auth-password-reset',
          pages: `${placingPage('auth-password-reset', '/reset-password')}  - name: auth-password-reset-new
    path: /reset-password/new
    meta: { lang: en-GB, title: New password, description: Choose a new password }
    components:
      - component: auth-password-reset-new
`,
        },
        async ({ url }) => {
          // WHEN: the request page is opened
          await page.goto(`${url}/reset-password`)

          // THEN: it asks for the email
          await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible()
          await expect(page.getByLabel('Email')).toBeVisible()

          // WHEN: the set-new page is opened
          await page.goto(`${url}/reset-password/new?token=sample`)

          // THEN: it asks for the new password
          await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible()
          await expect(page.getByLabel('New password')).toHaveAttribute(
            'autocomplete',
            'new-password'
          )
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-023: should install auth-sign-in and offer "Forgot password?" only when the app has a page asking for a reset link',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the sign-in block alone, in an app with no password-reset page
      await withInstalledBlock(
        {
          app: authApp(),
          slug: 'auth-sign-in',
          pages: placingPage('auth-sign-in', '/sign-in'),
        },
        async ({ url }) => {
          // WHEN: the sign-in page is opened
          await page.goto(`${url}/sign-in`)

          // THEN: the form is drawn without a "Forgot your password?" link, which
          // would lead to a page that does not exist
          await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
          await expect(page.getByRole('link', { name: 'Forgot your password?' })).toHaveCount(0)
          expect((await page.request.get(`${url}/reset-password`)).status()).toBe(404)
        }
      )

      // GIVEN: the same block beside the password-reset block, placed on
      // /reset-password, on an instance that can send the reset mail — the
      // link is drawn only where a reset mail can leave
      await withInstalledBlock(
        {
          app: authApp(),
          slug: 'auth-sign-in',
          env: MAIL_CONFIGURED,
          alsoInstall: [{ slug: 'auth-password-reset' }],
          pages: `${placingPage('auth-sign-in', '/sign-in')}  - name: auth-password-reset
    path: /reset-password
    meta: { lang: en-GB, title: Reset your password, description: Ask for a reset link }
    components:
      - component: auth-password-reset
`,
        },
        async ({ url }) => {
          // WHEN: the reader who forgot her password follows the link
          await page.goto(`${url}/sign-in`)
          await page.getByRole('link', { name: 'Forgot your password?' }).click()

          // THEN: she lands on the page that asks for her email
          await expect(page).toHaveURL(/\/reset-password$/)
          await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Send reset link' })).toBeVisible()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-006: should install auth-two-factor and draw the code entry with the recovery-code swap',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: an app with two-step on, and a reader whose sign-in waits for its code
      await withInstalledBlock(
        {
          app: authApp('  twoFactor: true\n'),
          slug: 'auth-two-factor',
          pages: placingPage('auth-two-factor', '/two-step'),
        },
        async ({ url }) => {
          await signInOwingACode(page, url, 'ines@marceau.example')

          // WHEN: the code page is opened
          await page.goto(`${url}/two-step`)

          // THEN: one code input autofillable from the device, and the swap link
          await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible()
          const code = page.getByLabel('Verification code')
          await expect(code).toHaveAttribute('autocomplete', 'one-time-code')
          await expect(code).toHaveAttribute('inputmode', 'numeric')
          await page.getByRole('button', { name: 'Use a recovery code instead' }).click()
          await expect(page.getByLabel('Recovery code')).toBeVisible()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-007: should install auth-invitation-accept and say a link that matches no invitation is not valid',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the block placed on an invitation page
      await withInstalledBlock(
        {
          app: authApp(),
          slug: 'auth-invitation-accept',
          pages: placingPage('auth-invitation-accept', '/invite', '    invitation: {}\n'),
        },
        async ({ url }) => {
          // WHEN: the page is opened with a token that matches nothing
          await page.goto(`${url}/invite?token=not-a-real-token`)

          // THEN: the page says the link is not valid and offers no accept
          await expect(page.getByText(/not valid/i)).toBeVisible()
          await expect(page.getByRole('button', { name: 'Accept and join' })).toHaveCount(0)
        }
      )
    }
  )

  // ─── Dashboard pages ──────────────────────────────────────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-008: should install dashboard-overview and draw the period selector, four KPIs, the chart, the activity and the latest orders as a read-only grid',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: ORDERS_APP,
          slug: 'dashboard-overview',
          sets: DASHBOARD_SETS,
          pages: placingPage('dashboard-overview', '/dashboard', DASHBOARD_WINDOW),
        },
        async ({ url }) => {
          // GIVEN: a signed-in reader
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')

          // WHEN: the dashboard is opened
          await page.goto(`${url}/dashboard`)

          // THEN: the period selector, four KPIs, one chart, the activity list and the orders grid
          await expect(page.getByRole('link', { name: /30 days/ })).toHaveAttribute(
            'aria-current',
            'page'
          )
          await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(4)
          await expect(page.locator('[data-component-type="chart"]')).toHaveCount(1)
          await expect(page.getByRole('list', { name: 'Activity' })).toBeVisible()
          // AND: the latest orders are a reading — the block declares its grid readOnly,
          // so a reader who may create orders is offered no create or edit control there
          const orders = page.getByRole('table', { name: 'Latest orders' })
          await expect(orders).toBeVisible()
          await expect(page.getByRole('grid', { name: 'Latest orders' })).toHaveCount(0)
          await expect(page.locator('tr[data-add-row]')).toHaveCount(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-009: should install dashboard-metrics and draw three KPIs with sparklines, a bar breakdown and a share donut',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: ORDERS_APP,
          slug: 'dashboard-metrics',
          sets: DASHBOARD_SETS,
          pages: placingPage('dashboard-metrics', '/metrics', DASHBOARD_WINDOW),
        },
        async ({ url }) => {
          // GIVEN: a signed-in reader
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')

          // WHEN: the metrics page is opened
          await page.goto(`${url}/metrics`)

          // THEN: three KPIs and two charts are drawn
          await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(3)
          await expect(page.locator('[data-component-type="chart"]')).toHaveCount(2)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-010: should install dashboard-worklist and draw one tab per view, the KPI strip, the grid and the New button',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: ORDERS_APP,
          slug: 'dashboard-worklist',
          sets: [...DASHBOARD_SETS, 'view=open-orders'],
          pages: placingPage('dashboard-worklist', '/worklist'),
        },
        async ({ url }) => {
          // GIVEN: a signed-in reader
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')

          // WHEN: the worklist is opened
          await page.goto(`${url}/worklist`)

          // THEN: the tab strip, three KPIs, the grid and the New action are drawn
          await expect(page.getByRole('tablist')).toBeVisible()
          await expect(page.locator('[data-component-type="kpi"]')).toHaveCount(3)
          await expect(page.getByRole('table')).toBeVisible()
          await page.getByRole('button', { name: 'New [order]', exact: true }).click()
          await expect(page.getByRole('dialog')).toBeVisible()
        }
      )
    }
  )

  // ─── Settings and profile pages ───────────────────────────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-011: should install settings-account and draw the profile groups and a delete dialog needing the typed email',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: authApp(),
          slug: 'settings-account',
          pages: placingPage('settings-account', '/settings'),
        },
        async ({ url }) => {
          // GIVEN: a signed-in reader
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')

          // WHEN: the account settings are opened
          await page.goto(`${url}/settings`)

          // THEN: the name, email and password groups are drawn
          for (const group of ['Profile', 'Email', 'Password']) {
            await expect(page.getByRole('heading', { level: 2, name: group })).toBeVisible()
          }

          // AND: deleting the account needs the reader's email typed
          await page.getByRole('button', { name: 'Delete account…' }).click()
          const dialog = page.getByRole('alertdialog')
          await expect(dialog.getByRole('button', { name: 'Delete account' })).toBeDisabled()
          await dialog.getByRole('textbox').fill('ines@marceau.example')
          await expect(dialog.getByRole('button', { name: 'Delete account' })).toBeEnabled()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-039: should install settings-account and offer a signed-in reader "Download my data" in its own group above "Delete account", saving the account export holding that reader\'s data alone, and offer a signed-out visitor no download',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: authApp(),
          slug: 'settings-account',
          pages: placingPage('settings-account', '/settings'),
        },
        async ({ url }) => {
          // GIVEN: a second member, so an export holding everyone would show it
          await signUpOn(page, url, 'paul@marceau.example', 'Paul Lemaire')
          await page.request.post(`${url}/api/auth/sign-out`)
          await page.context().clearCookies()

          // AND: a signed-in reader on the account settings
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          await page.goto(`${url}/settings`)

          // THEN: "Download my data" is a group of its own, placed above "Delete account"
          const download = page.getByRole('heading', { level: 2, name: 'Download my data' })
          const deletion = page.getByRole('heading', { level: 2, name: 'Delete account' })
          await expect(download).toBeVisible()
          const [downloadBox, deletionBox] = [
            await download.boundingBox(),
            await deletion.boundingBox(),
          ]
          expect(downloadBox?.y ?? Number.POSITIVE_INFINITY).toBeLessThan(
            deletionBox?.y ?? Number.NEGATIVE_INFINITY
          )

          // WHEN: the reader presses the download button
          const saved = page.waitForEvent('download')
          await page.getByRole('button', { name: 'Download my data', exact: true }).click()
          const file = await saved

          // THEN: the browser saves the account export as a JSON file
          expect(file.suggestedFilename()).toMatch(/\.json$/)
          const path = await file.path()
          const exported = JSON.parse(await readFile(path, 'utf8')) as {
            readonly profile?: { readonly email?: string }
          }

          // AND: it holds the reader's own data, and nobody else's
          expect(exported.profile?.email).toBe('ines@marceau.example')
          expect(JSON.stringify(exported)).not.toContain('paul@marceau.example')

          // WHEN: the reader signs out and opens the same page
          await page.request.post(`${url}/api/auth/sign-out`)
          await page.context().clearCookies()
          await page.goto(`${url}/settings`)

          // THEN: no download is offered
          await expect(
            page.getByRole('button', { name: 'Download my data', exact: true })
          ).toHaveCount(0)

          // AND: the export answers a signed-out caller with no data
          const signedOut = await page.request.get(`${url}/api/account/export`)
          expect(signedOut.status()).toBe(401)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-012: should install settings-security and draw passkeys, two-step and signed-in devices',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: authApp('  passkeys: true\n  twoFactor: true\n'),
          slug: 'settings-security',
          pages: placingPage('settings-security', '/settings/security'),
        },
        async ({ url }) => {
          // GIVEN: a signed-in reader
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')

          // WHEN: the security settings are opened
          await page.goto(`${url}/settings/security`)

          // THEN: the three groups, the add-passkey action and this device are drawn
          for (const group of ['Passkeys', 'Two-step verification', 'Signed-in devices']) {
            await expect(page.getByRole('heading', { level: 2, name: group })).toBeVisible()
          }
          await expect(page.getByRole('button', { name: 'Add a passkey' })).toBeVisible()
          await expect(page.locator('[data-session-current="true"]')).toHaveCount(1)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-013: should install settings-api-keys and create a key revealed once',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: authApp('  apiKeys: true\n'),
          slug: 'settings-api-keys',
          pages: placingPage('settings-api-keys', '/settings/api-keys'),
        },
        async ({ url }) => {
          // GIVEN: a signed-in reader
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')

          // WHEN: she creates a key from the create dialog
          await page.goto(`${url}/settings/api-keys`)
          await page.getByRole('button', { name: 'Create key' }).click()
          await page.getByRole('dialog').getByLabel('Name').fill('Invoicing export')
          await page.getByRole('dialog').getByRole('button', { name: 'Create key' }).click()

          // THEN: the key is revealed once and listed by name
          await expect(page.getByTestId('api-key-secret')).toBeVisible()
          await page.getByRole('checkbox', { name: /copied/i }).check()
          await page.getByRole('button', { name: 'Done' }).click()
          await expect(page.getByRole('row', { name: /Invoicing export/ })).toBeVisible()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-014: should install settings-team and draw the members with their roles and the invite dialog',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: authApp(),
          slug: 'settings-team',
          pages: placingPage('settings-team', '/settings/team'),
          // A sign-up gets the default role, and the members list is withheld from
          // a non-admin, so the reader is the administrator the server seeds at boot.
          env: {
            AUTH_ADMIN_EMAIL: 'ines@marceau.example',
            AUTH_ADMIN_PASSWORD: PASSWORD,
            AUTH_ADMIN_NAME: 'Inès Garnier',
          },
        },
        async ({ url }) => {
          // GIVEN: the administrator seeded through the AUTH_ADMIN_* bootstrap, signed in
          await signInOn(page, url, 'ines@marceau.example')

          // WHEN: the team settings are opened
          await page.goto(`${url}/settings/team`)

          // THEN: the members list names her with her role, and Invite opens its dialog
          await expect(page.getByRole('row', { name: /Inès Garnier/ })).toBeVisible()
          await page.getByRole('button', { name: 'Invite' }).click()
          await expect(page.getByRole('dialog').getByLabel('Email')).toBeVisible()
        }
      )
    }
  )

  test.fixme(
    'CLI-LIBRARY-BLOCKS-015: should install settings-notifications and draw the event-by-channel switches with security events locked',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: authApp(),
          slug: 'settings-notifications',
          pages: placingPage('settings-notifications', '/settings/notifications'),
        },
        async ({ url }) => {
          // GIVEN: a signed-in reader
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')

          // WHEN: the notification settings are opened
          await page.goto(`${url}/settings/notifications`)

          // THEN: switches are drawn per event and channel, and a security event is locked on
          await expect(page.getByRole('switch').first()).toBeVisible()
          await expect(page.getByRole('switch', { name: /New sign-in.*Email/ })).toBeDisabled()
          await expect(page.getByRole('switch', { name: /New sign-in.*Email/ })).toBeChecked()
        }
      )
    }
  )

  // ─── Record pages ─────────────────────────────────────────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-016: should install record-header and draw the trail, the record title, its status, three facts and the actions',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'record-header',
          sets: PROJECT_SETS,
          pages: placingPage('record-header', '/projects/:id', RECORD_BINDING),
        },
        async ({ url }) => {
          // GIVEN: a signed-in reader and the Spring rebrand project
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          const id = await createProject(page, url)

          // WHEN: its page is opened
          await page.goto(`${url}/projects/${id}`)

          // THEN: the trail ends in the title, the h1 is the title, and status and facts read
          const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
          await expect(trail.getByText('Spring rebrand')).toHaveAttribute('aria-current', 'page')
          await expect(
            page.getByRole('heading', { level: 1, name: 'Spring rebrand' })
          ).toBeVisible()
          await expect(page.getByText('Active')).toBeVisible()
          await expect(page.getByText('Maison Lefort')).toBeVisible()

          // AND: Edit opens the edit dialog, and the menu offers Delete
          await page.getByRole('button', { name: 'Edit' }).click()
          await expect(page.getByRole('dialog')).toBeVisible()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-017: should install record-meta-sidebar and draw the record facts by type, with "Not set" for an empty one',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'record-meta-sidebar',
          sets: PROJECT_SETS,
          pages: placingPage('record-meta-sidebar', '/projects/:id', RECORD_BINDING),
        },
        async ({ url }) => {
          // GIVEN: the project, with no description
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          const id = await createProject(page, url)

          // WHEN: its page is opened
          await page.goto(`${url}/projects/${id}`)

          // THEN: a description list of facts, the due date formatted, created and updated lines
          const facts = page.locator('dl')
          await expect(facts).toContainText('Maison Lefort')
          await expect(facts).toContainText('30 Nov 2026')
          await expect(page.getByText(/Created/)).toBeVisible()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-018: should install record-related-list and add a child already linked to the record',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'record-related-list',
          sets: [
            'table=projects',
            'childTable=tasks',
            'parentField=project',
            'childTitleField=title',
          ],
          pages: placingPage('record-related-list', '/projects/:id', RECORD_BINDING),
        },
        async ({ url }) => {
          // GIVEN: the project and its page
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          const id = await createProject(page, url)
          await page.goto(`${url}/projects/${id}`)

          // WHEN: the reader adds a task from the related list
          await page.getByRole('button', { name: /^Add a/ }).click()
          const dialog = page.getByRole('dialog')
          await dialog.getByLabel('Title').fill('Proof the new logo')
          await dialog.getByRole('button', { name: /Add|Create|Save/ }).click()

          // THEN: the task is listed under the project, linked to it
          await expect(page.getByRole('row', { name: /Proof the new logo/ })).toBeVisible()
          const tasks = await page.request.get(`${url}/api/tables/tasks/records`)
          const body = (await tasks.json()) as {
            records: readonly { fields: { project?: unknown } }[]
          }
          expect(body.records.map((record) => String(record.fields.project))).toEqual([String(id)])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-019: should install record-comments and draw the composer bound to the record, newest first, the thread its only frame',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'record-comments',
          sets: ['table=projects'],
          pages: placingPage('record-comments', '/projects/:id', RECORD_BINDING),
        },
        async ({ url }) => {
          // GIVEN: the project page
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          const id = await createProject(page, url)
          await page.goto(`${url}/projects/${id}`)

          // WHEN: the reader posts two comments
          const thread = page.getByRole('list').getByRole('listitem')
          for (const text of ['Logo sent to the client', 'Client approved the logo']) {
            await page.getByRole('textbox', { name: /comment/i }).fill(text)
            await page.getByRole('button', { name: 'Submit comment', exact: true }).click()
            // the composer clears once the comment is saved: wait for it in the thread
            await expect(thread.filter({ hasText: text })).toHaveCount(1)
          }

          // THEN: both comments are listed, the newest first
          await expect(thread).toHaveCount(2)
          await expect(thread.first()).toContainText('Client approved the logo')
          await expect(thread.last()).toContainText('Logo sent to the client')

          // AND: the thread is the block's only framed surface — no bordered
          // panel of the block wraps it, so the page never draws a card inside
          // a card. Read as the computed border of every element on the way up
          // from the first comment to the block's root, the root included.
          const framedOnTheWayUp = await page
            .locator('[data-component="record-comments"]')
            .evaluate((root) => {
              const path = (element: Element | null): readonly Element[] =>
                element === null
                  ? []
                  : element === root
                    ? [root]
                    : [element, ...path(element.parentElement)]
              return path(root.querySelector('li')?.parentElement ?? null).map((element) =>
                ['top', 'right', 'bottom', 'left'].some(
                  (side) =>
                    getComputedStyle(element).getPropertyValue(`border-${side}-width`) !== '0px'
                )
              )
            })
          // one frame — the thread's own, nearest the comments — and none above it
          expect(framedOnTheWayUp.filter(Boolean)).toHaveLength(1)
          expect(framedOnTheWayUp.at(-1)).toBe(false)
        }
      )
    }
  )

  test.fixme(
    'CLI-LIBRARY-BLOCKS-020: should install record-timeline and read the record’s changes as sentences',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'record-timeline',
          sets: ['table=projects'],
          pages: placingPage('record-timeline', '/projects/:id', RECORD_BINDING),
        },
        async ({ url }) => {
          // GIVEN: the project, whose status the reader changes
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          const id = await createProject(page, url)
          await page.request.patch(`${url}/api/tables/projects/records/${id}`, {
            data: { status: 'On hold' },
          })

          // WHEN: its page is opened
          await page.goto(`${url}/projects/${id}`)

          // THEN: the change reads as one sentence naming who, what, from and to
          await expect(
            page.getByText('Inès Garnier changed Status from Active to On hold')
          ).toBeVisible()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-021: should install record-edit-sections and save the record from the sticky bar with its change count',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'record-edit-sections',
          sets: PROJECT_SETS,
          pages: placingPage('record-edit-sections', '/projects/:id/edit', RECORD_BINDING),
        },
        async ({ url }) => {
          // GIVEN: the project's edit page
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          const id = await createProject(page, url)
          await page.goto(`${url}/projects/${id}/edit`)

          // THEN: the form is grouped into titled sections
          await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible()

          // WHEN: the title changes
          await page.getByLabel('Title').fill('Spring rebrand 2027')

          // THEN: the bar counts one change, and saving stores it
          await expect(page.getByText('1 unsaved change')).toBeVisible()
          await page.getByRole('button', { name: 'Save' }).click()
          await expect
            .poll(async () => {
              const record = await page.request.get(`${url}/api/tables/projects/records/${id}`)
              return ((await record.json()) as { fields: { title?: string } }).fields.title
            })
            .toBe('Spring rebrand 2027')
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-022: should install record-sheet with previous, next, the full-page link and the first related rows',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'record-sheet',
          sets: [
            'table=projects',
            'titleField=title',
            'statusField=status',
            'fullPagePath=/projects/$record.id',
            'childTable=tasks',
            'parentField=project',
          ],
          pages: placingPage('record-sheet', '/projects'),
        },
        async ({ url }) => {
          // GIVEN: two projects listed
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          await createProject(page, url)
          await page.request.post(`${url}/api/tables/projects/records`, {
            data: { title: 'Autumn catalogue', status: 'On hold' },
          })

          // WHEN: the list loads
          await page.goto(`${url}/projects`)

          // THEN: no sheet is open before a row is clicked
          await expect(page.getByRole('dialog')).toHaveCount(0)

          // WHEN: the first project is opened
          await page.getByRole('row', { name: /Spring rebrand/ }).click()

          // THEN: the sheet shows its title, Next, and the full-page link
          const sheet = page.getByRole('dialog', { name: /Spring rebrand/ })
          await expect(sheet).toBeVisible()
          await expect(sheet.getByRole('link', { name: 'Open full page' })).toBeVisible()
          await sheet.getByRole('button', { name: 'Next' }).click()
          await expect(page.getByRole('dialog', { name: /Autumn catalogue/ })).toBeVisible()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-027: should install data-table with a search box, labelled columns read by field type, and a bulk delete that names its count',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table',
          sets: DATA_TABLE_SETS,
          pages: placingPage('data-table', '/projects'),
        },
        async ({ url }) => {
          // GIVEN: two projects
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          await createProject(page, url)
          await page.request.post(`${url}/api/tables/projects/records`, {
            data: { title: 'Autumn catalogue', status: 'On hold', client: 'Éditions Vaillant' },
          })

          // WHEN: the grid loads
          await page.goto(`${url}/projects`)
          const grid = page.getByRole('table')

          // THEN: its columns carry their labels, and the budget reads as an amount
          await expect(grid.getByRole('columnheader', { name: /Title/ })).toBeVisible()
          await expect(grid.getByRole('columnheader', { name: /Budget/ })).toBeVisible()
          await expect(grid.getByRole('row', { name: /Spring rebrand/ })).toContainText('12,400')

          // WHEN: the reader searches for one client
          await page.getByRole('searchbox').fill('Vaillant')

          // THEN: only that project is left
          await expect(grid.getByRole('row', { name: /Autumn catalogue/ })).toBeVisible()
          await expect(grid.getByRole('row', { name: /Spring rebrand/ })).toHaveCount(0)

          // WHEN: the search is cleared and both rows are selected for the bulk delete
          await page.getByRole('searchbox').fill('')
          await expect(grid.getByRole('row', { name: /Spring rebrand/ })).toBeVisible()
          await grid
            .getByRole('row', { name: /Spring rebrand/ })
            .getByRole('checkbox')
            .check()
          await grid
            .getByRole('row', { name: /Autumn catalogue/ })
            .getByRole('checkbox')
            .check()
          await page.getByRole('button', { name: 'Delete' }).click()

          // THEN: the confirmation names how many records it removes, and nothing
          // is removed before it is answered
          await expect(page.getByText('Delete 2 records? This cannot be undone.')).toBeVisible()
          await expect(grid.getByRole('row', { name: /Spring rebrand/ })).toBeVisible()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-028: should install row-actions as one menu per row, leaving out an action its row does not allow and asking before the delete',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'row-actions',
          sets: ROW_ACTIONS_SETS,
          pages: placingPage('row-actions', '/projects'),
        },
        async ({ url }) => {
          // GIVEN: an active project and a closed one
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          await createProject(page, url)
          await page.request.post(`${url}/api/tables/projects/records`, {
            data: { title: 'Autumn catalogue', status: 'Closed' },
          })
          await page.goto(`${url}/projects`)
          const grid = page.getByRole('table')

          // WHEN: the active project's menu is opened
          await grid
            .getByRole('row', { name: /Spring rebrand/ })
            .getByRole('button', { name: 'Actions for Spring rebrand' })
            .click()

          // THEN: it lists the three actions, the priority as a submenu
          const menu = page.getByRole('menu')
          await expect(menu.getByRole('menuitem', { name: 'Mark as done' })).toBeVisible()
          await expect(menu.getByRole('menuitem', { name: /Priority/ })).toBeVisible()
          await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeVisible()

          // WHEN: it is marked as done
          await menu.getByRole('menuitem', { name: 'Mark as done' }).click()

          // THEN: the project now reads as closed
          await expect(grid.getByRole('row', { name: /Spring rebrand/ })).toContainText('Closed')

          // WHEN: its priority is set to high from the submenu
          await grid
            .getByRole('row', { name: /Spring rebrand/ })
            .getByRole('button', { name: 'Actions for Spring rebrand' })
            .click()
          await page.getByRole('menu').getByRole('menuitem', { name: 'Priority' }).click()
          await page.getByRole('menu').last().getByRole('menuitemradio', { name: 'high' }).click()

          // THEN: the project reads as high priority
          await expect(grid.getByRole('row', { name: /Spring rebrand/ })).toContainText('high')

          // WHEN: the closed project's menu is opened
          await grid
            .getByRole('row', { name: /Autumn catalogue/ })
            .getByRole('button', { name: 'Actions for Autumn catalogue' })
            .click()

          // THEN: it no longer offers "Mark as done"
          await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
          await expect(page.getByRole('menuitem', { name: 'Mark as done' })).toHaveCount(0)

          // WHEN: Delete is chosen
          await page.getByRole('menuitem', { name: 'Delete' }).click()

          // THEN: a dialog names the record, and nothing is removed until it is confirmed
          const confirm = page.getByRole('alertdialog')
          await expect(confirm).toContainText('Delete Autumn catalogue?')
          const listed = await page.request.get(`${url}/api/tables/projects/records`)
          expect(((await listed.json()) as { records: unknown[] }).records).toHaveLength(2)

          // WHEN: the delete is confirmed
          await confirm.getByRole('button', { name: 'Delete' }).click()

          // THEN: the row is gone
          await expect(grid.getByRole('row', { name: /Autumn catalogue/ })).toHaveCount(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-029: should install data-table, row-actions and record-sheet with column labels taken from parameters, never a bracketed placeholder',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the projects app, with data-table bound to it and its amount
      // column relabelled through a parameter, row-actions and record-sheet beside it
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table',
          sets: [...DATA_TABLE_SETS, 'amountLabel=Budget'],
          alsoInstall: [
            { slug: 'row-actions', sets: ROW_ACTIONS_SETS },
            {
              slug: 'record-sheet',
              sets: [
                'table=projects',
                'titleField=title',
                'statusField=status',
                'childTable=tasks',
                'parentField=project',
              ],
            },
          ],
          pages: placingPage('data-table', '/projects'),
        },
        async ({ url, dir }) => {
          // THEN: no installed fragment labels a column or a field with bracketed fill-in text
          for (const slug of ['data-table', 'row-actions', 'record-sheet']) {
            const fragment = await readFile(join(dir, 'library', 'block', `${slug}.yaml`), 'utf-8')
            expect(fragment, `${slug} writes a bracketed label`).not.toMatch(/label:\s*['"]?\[/)
          }

          // WHEN: the grid is opened over a project
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          await createProject(page, url)
          await page.goto(`${url}/projects`)
          const headers = page.getByRole('table').getByRole('columnheader')

          // THEN: the relabelled column reads as the parameter says, a column
          // left to its default reads as its field, and no header holds a bracket
          await expect(headers.filter({ hasText: 'Budget' })).toHaveCount(1)
          await expect(headers.filter({ hasText: 'Client' })).toHaveCount(1)
          for (const text of await headers.allTextContents()) {
            expect(text).not.toContain('[')
          }
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-030: should write fragments that Prettier, at its default options, leaves unchanged, in a YAML project and in a TypeScript one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-blocks-prettier-'))
      try {
        // GIVEN: a YAML project holding the projects tables, and a TypeScript project
        const yamlProject = join(dir, 'yaml')
        const tsProject = join(dir, 'typescript')
        await mkdir(yamlProject, { recursive: true })
        await mkdir(tsProject, { recursive: true })
        await writeFile(join(yamlProject, 'app.yaml'), PROJECTS_APP, 'utf-8')
        await writeFile(
          join(tsProject, 'app.ts'),
          "export default {\n  name: 'atelier-marceau',\n}\n",
          'utf-8'
        )

        // WHEN: data-table is added to the YAML project and auth-sign-in to the TypeScript one
        const yamlAdded = await captureCliCommand(
          'library',
          ['add', 'block/data-table', ...DATA_TABLE_SETS.flatMap((set) => ['--set', set])],
          { cwd: yamlProject }
        )
        expect(yamlAdded.exitCode, yamlAdded.stderr).toBe(0)
        const tsAdded = await captureCliCommand('library', ['add', 'block/auth-sign-in'], {
          cwd: tsProject,
        })
        expect(tsAdded.exitCode, tsAdded.stderr).toBe(0)

        // THEN: Prettier, with no configuration of the operator's own, would change neither fragment
        for (const fragment of [
          join(yamlProject, 'library', 'block', 'data-table.yaml'),
          join(tsProject, 'library', 'block', 'auth-sign-in.ts'),
        ]) {
          const source = await readFile(fragment, 'utf-8')
          expect(await prettier.check(source, { filepath: fragment }), fragment).toBe(true)
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-024: should install record-history and read the record’s twenty latest changes newest first, one sentence each naming who and when, or its empty message when none is recorded',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(120_000)
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'record-history',
          sets: ['table=projects'],
          pages: placingPage('record-history', '/projects/:id', RECORD_BINDING),
          // A project loaded by `sovrium seed`, which writes no change log
          seed: {
            projects: `records:
  - key: autumn
    fields:
      title: Autumn catalogue
      status: On hold
`,
          },
        },
        async ({ url }) => {
          // GIVEN: Inès creates the Spring rebrand project, then puts it on hold
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          const id = await createProject(page, url)
          const held = await page.request.patch(`${url}/api/tables/projects/records/${id}`, {
            data: { status: 'On hold' },
          })
          expect(held.status()).toBe(200)

          // WHEN: the project's page is opened
          await page.goto(`${url}/projects/${id}`)

          // THEN: the History panel lists both changes, the newest first, each
          // as one sentence naming who made it, and when, in words
          const history = page.getByRole('region', { name: 'History' })
          const changes = history.getByRole('listitem')
          await expect(changes).toHaveCount(2)
          await expect(changes.first()).toContainText('Inès Garnier edited this record')
          await expect(changes.last()).toContainText('Inès Garnier created this record')
          await expect(changes.first()).toContainText('today')

          // AND: nothing of the raw answer leaks into the sentences
          await expect(history).not.toContainText('[object Object]')
          await expect(history).not.toContainText(/\d{4}-\d{2}-\d{2}T\d{2}:/)

          // WHEN: the seeded project, whose loading wrote no change, is opened
          const listed = await page.request.get(`${url}/api/tables/projects/records`)
          const { records } = (await listed.json()) as {
            records: { id: number | string; fields: { title?: string } }[]
          }
          const imported = records.find((record) => record.fields.title === 'Autumn catalogue')
          expect(imported).toBeDefined()
          await page.goto(`${url}/projects/${imported?.id}`)

          // THEN: its panel lists no change and says so in words, with the
          // block's empty message — seeding is an operator loading data, not a
          // change anyone made to the record. The same list drew Inès's two
          // changes above, so an empty one here is the seed's silence, not a
          // list that never loaded
          const importedHistory = page.getByRole('region', { name: 'History' })
          await expect(importedHistory).toBeVisible()
          await expect(importedHistory.getByRole('listitem')).toHaveCount(0)
          await expect(importedHistory).toContainText('No change recorded yet.')
          await expect(importedHistory).not.toContainText('Created')
          await expect(importedHistory).not.toContainText('Inès Garnier')

          // WHEN: the Spring rebrand project changes twenty-one more times
          for (const step of Array.from({ length: 21 }, (_, index) => index + 1)) {
            const renamed = await page.request.patch(`${url}/api/tables/projects/records/${id}`, {
              data: { title: `Spring rebrand, round ${step}` },
            })
            expect(renamed.status()).toBe(200)
          }
          await page.goto(`${url}/projects/${id}`)

          // THEN: of its twenty-three changes, the panel lists the twenty latest,
          // newest first — the last rename leads, and the creation, the oldest,
          // is not among them
          await expect(changes).toHaveCount(20)
          await expect(changes.first()).toContainText('Inès Garnier edited this record')
          await expect(history).not.toContainText('created this record')

          // AND: it is a recent-history view: no button offers the older changes
          await expect(history.getByRole('button', { name: /load more/i })).toHaveCount(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-025: should install auth-password-reset-new as a requirement with the app mark set for auth-password-reset, and name the default it used',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an email-and-password app
      // WHEN: the password-reset block is installed with its app mark and
      // sign-in path set — the reproduction of GitHub issue #154
      await withInstalls(
        authApp(),
        [{ slug: 'auth-password-reset', sets: ['iconName=key', 'signInPath=/connexion'] }],
        async (dir, [output]) => {
          // THEN: both screens of the flow carry the app mark asked for — the
          // requirement declares iconName too, so it takes the value
          expect(await fragmentOf(dir, 'auth-password-reset')).toMatch(/name: key$/m)
          const requirement = await fragmentOf(dir, 'auth-password-reset-new')
          expect(requirement, 'the requirement was installed with its own default mark').toMatch(
            /name: key$/m
          )
          expect(requirement).not.toMatch(/name: box$/m)

          // AND: the line announcing the requirement says which value it took
          // for the parameter nobody set, and where each value came from
          const line =
            (output ?? '').split('\n').find((l) => l.includes('auth-password-reset-new')) ?? ''
          expect(line).toContain('iconName=key')
          expect(line).toContain('successPath=/sign-in')
          expect(line).toContain('(default)')
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-026: should link every auth block to the sign-in page the app sets in auth.loginPage when no path is given',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app whose sign-in page is /connexion, with the provider the
      // SSO block reads
      // WHEN: every auth block that links to the sign-in page is installed with no --set
      await withInstalls(CONNEXION_APP, AUTH_BLOCKS_WITHOUT_SETS, async (dir) => {
        // THEN: each fragment links to /connexion and none to /sign-in
        for (const slug of SIGN_IN_LINKING_FRAGMENTS) {
          const fragment = await fragmentOf(dir, slug)
          expect(fragment, `${slug} still links to /sign-in`).not.toContain('/sign-in')
          expect(fragment, `${slug} does not link to the app's sign-in page`).toContain(
            '/connexion'
          )
        }
      })
    }
  )

  // ─── pinned-messages ──────────────────────────────────────────────────────
  //
  // The buttons carry the moderator's role, and the table's update permission
  // refuses anyone else.

  test(
    'CLI-LIBRARY-BLOCKS-036: should install pinned-messages, and a message the moderator pins shows in the pinned list for every member',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, browser }) => {
      await withInstalledBlock(PINNED_PROJECT, async ({ url }) => {
        // GIVEN: Yanis, a member, posted a notice in the channel
        const desk = await memberDesk(browser, url)
        try {
          await postChatMessage(desk.request, url, 'The bindery closes at 4pm on Friday.')

          // WHEN: Inès, the moderator, opens the channel and pins it
          await signInOn(page, url, 'ines@marceau.example')
          await page.goto(`${url}/channels/atelier`)
          const conversation = page.getByRole('log')
          await expect(conversation.getByText('The bindery closes at 4pm on Friday.')).toBeVisible()
          await conversation.getByRole('button', { name: 'Pin', exact: true }).click()

          // THEN: it shows in her pinned list
          const pinned = page.getByRole('region', { name: 'Pinned' })
          await expect(pinned.getByText('The bindery closes at 4pm on Friday.')).toBeVisible()

          // AND: in Yanis's too, on his own desk
          const yanisPage = await desk.newPage()
          await yanisPage.goto(`${url}/channels/atelier`)
          await expect(
            yanisPage
              .getByRole('region', { name: 'Pinned' })
              .getByText('The bindery closes at 4pm on Friday.')
          ).toBeVisible()
        } finally {
          await desk.close()
        }
      })
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-037: should offer pinning to the moderator only, and the records API refuse a member who pins anyway with a 404',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page, browser }) => {
      await withInstalledBlock(PINNED_PROJECT, async ({ url }) => {
        const desk = await memberDesk(browser, url)
        try {
          // GIVEN: a message Yanis posted
          const id = await postChatMessage(desk.request, url, 'Can someone pin the opening hours?')

          // WHEN: Yanis opens the channel
          const yanisPage = await desk.newPage()
          await yanisPage.goto(`${url}/channels/atelier`)
          const conversation = yanisPage.getByRole('log')

          // THEN: his message is drawn — the control the absences stand on —
          // with no Pin and no Unpin button
          await expect(conversation.getByText('Can someone pin the opening hours?')).toBeVisible()
          await expect(conversation.getByRole('button', { name: 'Pin', exact: true })).toHaveCount(
            0
          )
          await expect(
            conversation.getByRole('button', { name: 'Unpin', exact: true })
          ).toHaveCount(0)

          // WHEN: he sends the update the button would have sent
          const attempt = await desk.request.patch(`${url}/api/tables/messages/records/${id}`, {
            data: { fields: { pinned: true } },
          })

          // THEN: it is refused as a write he may not make — 404, not 403
          expect(attempt.status()).toBe(404)

          // AND: the moderator still finds the message unpinned, and still has the button
          await signInOn(page, url, 'ines@marceau.example')
          const read = await page.request.get(`${url}/api/tables/messages/records/${id}`)
          expect(read.status()).toBe(200)
          expect(JSON.stringify(await read.json())).toMatch(/"pinned":\s*(false|null|0)/)
          await page.goto(`${url}/channels/atelier`)
          await expect(
            page.getByRole('log').getByRole('button', { name: 'Pin', exact: true })
          ).toBeVisible()
        } finally {
          await desk.close()
        }
      })
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-038: should take a message off the pinned list when the moderator unpins it',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(PINNED_PROJECT, async ({ url }) => {
        // GIVEN: two messages pinned by the moderator
        await signInOn(page, url, 'ines@marceau.example')
        for (const body of ['Opening hours: 9am to 6pm.', 'Order paper by Wednesday noon.']) {
          const id = await postChatMessage(page.request, url, body)
          const pinnedIt = await page.request.patch(`${url}/api/tables/messages/records/${id}`, {
            data: { fields: { pinned: true } },
          })
          expect(pinnedIt.status()).toBe(200)
        }
        await page.goto(`${url}/channels/atelier`)
        const pinned = page.getByRole('region', { name: 'Pinned' })
        await expect(pinned.getByText('Order paper by Wednesday noon.')).toBeVisible()

        // WHEN: she unpins the paper reminder from its turn in the conversation
        const turn = page
          .getByRole('log')
          .locator('[data-component-type="message"]')
          .filter({ hasText: 'Order paper by Wednesday noon.' })
        await turn.getByRole('button', { name: 'Unpin', exact: true }).click()

        // THEN: it leaves the pinned list, which keeps the other one, and stays
        // out of it once the page is opened again
        await expect(pinned.getByText('Order paper by Wednesday noon.')).toHaveCount(0)
        await expect(pinned.getByText('Opening hours: 9am to 6pm.')).toBeVisible()
        await page.reload()
        await expect(pinned.getByText('Opening hours: 9am to 6pm.')).toBeVisible()
        await expect(pinned.getByText('Order paper by Wednesday noon.')).toHaveCount(0)
      })
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test.fixme(
    'CLI-LIBRARY-BLOCKS-REGRESSION: a developer assembles a back office from the application blocks, and every block installs, validates and renders',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page, browser }) => {
      test.setTimeout(240_000)

      await test.step('CLI-LIBRARY-BLOCKS-001: auth-sign-in', async () => {
        await withInstalledBlock(
          { app: authApp(), slug: 'auth-sign-in', pages: placingPage('auth-sign-in', '/sign-in') },
          async ({ url }) => {
            await page.goto(`${url}/sign-in`)
            await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible()
          }
        )
      })

      const authBlock = (
        slug: string,
        path: string,
        auth = '',
        env?: Readonly<Record<string, string>>
      ) =>
        withInstalledBlock(
          { app: authApp(auth), slug, pages: placingPage(slug, path), env },
          async ({ url }) => {
            await page.goto(`${url}${path}`)
            await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
          }
        )
      const dashboardBlock = (slug: string, path: string) =>
        withInstalledBlock(
          {
            app: ORDERS_APP,
            slug,
            sets: [...DASHBOARD_SETS, 'view=open-orders'],
            pages: placingPage(slug, path, DASHBOARD_WINDOW),
          },
          async ({ url }) => {
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            await page.goto(`${url}${path}`)
            await expect(page.locator('[data-component-type="kpi"]').first()).toBeVisible()
          }
        )
      const settingsBlock = (slug: string, path: string, auth = '') =>
        withInstalledBlock(
          { app: authApp(auth), slug, pages: placingPage(slug, path) },
          async ({ url }) => {
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            await page.goto(`${url}${path}`)
            await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible()
          }
        )
      const recordBlock = (slug: string, path: string) =>
        withInstalledBlock(
          {
            app: PROJECTS_APP,
            slug,
            sets: [
              ...PROJECT_SETS,
              'childTable=tasks',
              'parentField=project',
              'childTitleField=title',
            ],
            pages: placingPage(slug, path, RECORD_BINDING),
          },
          async ({ url }) => {
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            const recordId = await createProject(page, url)
            await page.goto(`${url}${path.replace(':id', String(recordId))}`)
            await expect(page.getByText('Spring rebrand').first()).toBeVisible()
          }
        )

      await test.step('CLI-LIBRARY-BLOCKS-002: auth-sso', () =>
        authBlock('auth-sso', '/sso', SSO_AUTH, SSO_ENV))

      await test.step('CLI-LIBRARY-BLOCKS-003: auth-sign-up', () =>
        authBlock('auth-sign-up', '/sign-up'))

      await test.step('CLI-LIBRARY-BLOCKS-004: auth-magic-link', () =>
        authBlock('auth-magic-link', '/magic-link', '    - type: magicLink\n'))

      await test.step('CLI-LIBRARY-BLOCKS-005: auth-password-reset', () =>
        authBlock('auth-password-reset', '/reset-password'))

      await test.step('CLI-LIBRARY-BLOCKS-006: auth-two-factor', () =>
        authBlock('auth-two-factor', '/two-step', '  twoFactor: true\n'))

      await test.step('CLI-LIBRARY-BLOCKS-007: auth-invitation-accept', () =>
        authBlock('auth-invitation-accept', '/invite'))

      await test.step('CLI-LIBRARY-BLOCKS-008: dashboard-overview', () =>
        dashboardBlock('dashboard-overview', '/dashboard'))

      await test.step('CLI-LIBRARY-BLOCKS-009: dashboard-metrics', () =>
        dashboardBlock('dashboard-metrics', '/metrics'))

      await test.step('CLI-LIBRARY-BLOCKS-010: dashboard-worklist', () =>
        dashboardBlock('dashboard-worklist', '/worklist'))

      await test.step('CLI-LIBRARY-BLOCKS-011: settings-account', () =>
        settingsBlock('settings-account', '/settings'))

      await test.step('CLI-LIBRARY-BLOCKS-039: settings-account offers a signed-in reader their own data', () =>
        withInstalledBlock(
          {
            app: authApp(),
            slug: 'settings-account',
            pages: placingPage('settings-account', '/settings'),
          },
          async ({ url }) => {
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            await page.goto(`${url}/settings`)
            const saved = page.waitForEvent('download')
            await page.getByRole('button', { name: 'Download my data', exact: true }).click()
            const file = await saved
            const exported = JSON.parse(await readFile(await file.path(), 'utf8')) as {
              readonly profile?: { readonly email?: string }
            }
            expect(exported.profile?.email).toBe('ines@marceau.example')
          }
        ))

      await test.step('CLI-LIBRARY-BLOCKS-012: settings-security', () =>
        settingsBlock(
          'settings-security',
          '/settings/security',
          '  passkeys: true\n  twoFactor: true\n'
        ))

      await test.step('CLI-LIBRARY-BLOCKS-013: settings-api-keys', () =>
        settingsBlock('settings-api-keys', '/settings/api-keys', '  apiKeys: true\n'))

      await test.step('CLI-LIBRARY-BLOCKS-014: settings-team', () =>
        settingsBlock('settings-team', '/settings/team'))

      await test.step('CLI-LIBRARY-BLOCKS-015: settings-notifications', () =>
        settingsBlock('settings-notifications', '/settings/notifications'))

      await test.step('CLI-LIBRARY-BLOCKS-016: record-header', () =>
        recordBlock('record-header', '/projects/:id'))

      await test.step('CLI-LIBRARY-BLOCKS-046: record-header draws its heading at 20px on a phone and 24px from a laptop', () =>
        withInstalledBlock(
          {
            app: PROJECTS_APP,
            slug: 'record-header',
            sets: PROJECT_SETS,
            pages: placingPage('record-header', '/projects/:id', RECORD_BINDING),
          },
          async ({ url }) => {
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            const id = await createProject(page, url)
            const heading = page.getByRole('heading', { level: 1, name: 'Spring rebrand' })
            await page.setViewportSize({ width: 390, height: 844 })
            await page.goto(`${url}/projects/${id}`)
            await expect(heading).toHaveCSS('font-size', '20px')
            await page.setViewportSize({ width: 1280, height: 800 })
            await expect(heading).toHaveCSS('font-size', '24px')
          }
        ))

      await test.step('CLI-LIBRARY-BLOCKS-017: record-meta-sidebar', () =>
        recordBlock('record-meta-sidebar', '/projects/:id'))

      await test.step('CLI-LIBRARY-BLOCKS-018: record-related-list', () =>
        recordBlock('record-related-list', '/projects/:id'))

      await test.step('CLI-LIBRARY-BLOCKS-019: record-comments', () =>
        recordBlock('record-comments', '/projects/:id'))

      await test.step('CLI-LIBRARY-BLOCKS-020: record-timeline', () =>
        recordBlock('record-timeline', '/projects/:id'))

      await test.step('CLI-LIBRARY-BLOCKS-021: record-edit-sections', () =>
        recordBlock('record-edit-sections', '/projects/:id/edit'))

      await test.step('CLI-LIBRARY-BLOCKS-022: record-sheet', async () => {
        await withInstalledBlock(
          {
            app: PROJECTS_APP,
            slug: 'record-sheet',
            sets: [
              'table=projects',
              'titleField=title',
              'statusField=status',
              'fullPagePath=/projects/$record.id',
            ],
            pages: placingPage('record-sheet', '/projects'),
          },
          async ({ url }) => {
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            await createProject(page, url)
            await page.goto(`${url}/projects`)
            await expect(page.getByRole('dialog')).toHaveCount(0)
            await page.getByRole('row', { name: /Spring rebrand/ }).click()
            await expect(page.getByRole('link', { name: 'Open full page' })).toBeVisible()
          }
        )
      })

      await test.step('CLI-LIBRARY-BLOCKS-023: auth-sign-in links to the reset page only when there is one', async () => {
        await withInstalledBlock(
          { app: authApp(), slug: 'auth-sign-in', pages: placingPage('auth-sign-in', '/sign-in') },
          async ({ url }) => {
            await page.goto(`${url}/sign-in`)
            await expect(page.getByRole('link', { name: 'Forgot your password?' })).toHaveCount(0)
          }
        )
      })

      await test.step('CLI-LIBRARY-BLOCKS-024: record-history', async () => {
        await withInstalledBlock(
          {
            app: PROJECTS_APP,
            slug: 'record-history',
            sets: ['table=projects'],
            pages: placingPage('record-history', '/projects/:id', RECORD_BINDING),
          },
          async ({ url }) => {
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            const id = await createProject(page, url)
            await page.goto(`${url}/projects/${id}`)
            await expect(
              page.getByRole('region', { name: 'History' }).getByRole('listitem').first()
            ).toContainText('Inès Garnier created this record')
          }
        )
      })

      await test.step('CLI-LIBRARY-BLOCKS-025: the requirement takes the shared app mark and names its default', async () => {
        await withInstalls(
          authApp(),
          [{ slug: 'auth-password-reset', sets: ['iconName=key'] }],
          async (dir, [output]) => {
            expect(await fragmentOf(dir, 'auth-password-reset-new')).toMatch(/name: key$/m)
            expect(output ?? '').toContain('successPath=/sign-in')
          }
        )
      })

      await test.step('CLI-LIBRARY-BLOCKS-026: every auth block links to auth.loginPage', async () => {
        await withInstalls(CONNEXION_APP, AUTH_BLOCKS_WITHOUT_SETS, async (dir) => {
          for (const slug of SIGN_IN_LINKING_FRAGMENTS) {
            expect(await fragmentOf(dir, slug), slug).not.toContain('/sign-in')
          }
        })
      })

      await test.step('CLI-LIBRARY-BLOCKS-027: data-table', async () => {
        await withInstalledBlock(
          {
            app: PROJECTS_APP,
            slug: 'data-table',
            sets: DATA_TABLE_SETS,
            pages: placingPage('data-table', '/projects'),
          },
          async ({ url }) => {
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            await createProject(page, url)
            await page.goto(`${url}/projects`)
            await expect(page.getByRole('columnheader', { name: /Budget/ })).toBeVisible()
            await expect(page.getByRole('row', { name: /Spring rebrand/ })).toContainText('12,400')
          }
        )
      })

      await test.step('CLI-LIBRARY-BLOCKS-028: row-actions', async () => {
        await withInstalledBlock(
          {
            app: PROJECTS_APP,
            slug: 'row-actions',
            sets: ROW_ACTIONS_SETS,
            pages: placingPage('row-actions', '/projects'),
          },
          async ({ url }) => {
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            await createProject(page, url)
            await page.goto(`${url}/projects`)
            await page
              .getByRole('row', { name: /Spring rebrand/ })
              .getByRole('button', { name: 'Actions for Spring rebrand' })
              .click()
            await expect(page.getByRole('menuitem', { name: 'Mark as done' })).toBeVisible()
          }
        )
      })

      await test.step('CLI-LIBRARY-BLOCKS-029: column labels come from parameters', async () => {
        await withInstalledBlock(
          {
            app: PROJECTS_APP,
            slug: 'data-table',
            sets: [...DATA_TABLE_SETS, 'amountLabel=Budget'],
            pages: placingPage('data-table', '/projects'),
          },
          async ({ url, dir }) => {
            const fragment = await readFile(
              join(dir, 'library', 'block', 'data-table.yaml'),
              'utf-8'
            )
            expect(fragment).not.toMatch(/label:\s*['"]?\[/)
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            await page.goto(`${url}/projects`)
            await expect(page.getByRole('columnheader').filter({ hasText: 'Budget' })).toHaveCount(
              1
            )
          }
        )
      })

      await test.step('CLI-LIBRARY-BLOCKS-030: a TypeScript fragment is Prettier-clean', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-blocks-prettier-'))
        try {
          await writeFile(
            join(dir, 'app.ts'),
            "export default {\n  name: 'atelier-marceau',\n}\n",
            'utf-8'
          )
          const added = await captureCliCommand('library', ['add', 'block/auth-sign-in'], {
            cwd: dir,
          })
          expect(added.exitCode, added.stderr).toBe(0)
          const fragment = join(dir, 'library', 'block', 'auth-sign-in.ts')
          const source = await readFile(fragment, 'utf-8')
          expect(await prettier.check(source, { filepath: fragment })).toBe(true)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-LIBRARY-BLOCKS-034: content-prose sets its article as one Typeset container', async () => {
        await withInstalledBlock(
          {
            app: JOURNAL_APP,
            slug: 'content-prose',
            sets: ['headline=Why we still sew by hand'],
            pages: placingPage('content-prose', '/journal/hand-sewing'),
          },
          async ({ url }) => {
            await page.setViewportSize({ width: 1280, height: 900 })
            await page.goto(`${url}/journal/hand-sewing`)
            const article = page.locator('article').filter({
              has: page.getByRole('heading', { level: 1, name: 'Why we still sew by hand' }),
            })
            await expect(article).toHaveClass(/(^|\s)typeset(\s|$)/)
            await expect(article).not.toHaveCSS('display', 'flex')
            const metrics = await article.evaluate((root) => {
              const paragraph = [...root.querySelectorAll('p')].find((el) =>
                (el.textContent ?? '').trim().startsWith('[Body paragraph')
              )!
              const heading = root.querySelector('h2')!
              return {
                textSize: parseFloat(getComputedStyle(paragraph).fontSize),
                paragraphTop: parseFloat(getComputedStyle(paragraph).marginBlockStart),
                headingSize: parseFloat(getComputedStyle(heading).fontSize),
              }
            })
            expect(metrics.paragraphTop).toBeCloseTo(metrics.textSize * 1.25, 1)
            expect(metrics.headingSize).toBeCloseTo(metrics.textSize * 1.25, 1)
          }
        )
      })

      await test.step('CLI-LIBRARY-BLOCKS-036 + CLI-LIBRARY-BLOCKS-037 + CLI-LIBRARY-BLOCKS-038: pinned-messages — the moderator pins and unpins, a member sees the list and is refused the write', async () => {
        await withInstalledBlock(PINNED_PROJECT, async ({ url }) => {
          const desk = await memberDesk(browser, url)
          try {
            const id = await postChatMessage(
              desk.request,
              url,
              'The bindery closes at 4pm on Friday.'
            )
            const yanisPage = await desk.newPage()
            await yanisPage.goto(`${url}/channels/atelier`)
            await expect(
              yanisPage.getByRole('log').getByText('The bindery closes at 4pm on Friday.')
            ).toBeVisible()
            await expect(
              yanisPage.getByRole('log').getByRole('button', { name: 'Pin', exact: true })
            ).toHaveCount(0)
            const attempt = await desk.request.patch(`${url}/api/tables/messages/records/${id}`, {
              data: { fields: { pinned: true } },
            })
            expect(attempt.status()).toBe(404)

            await signInOn(page, url, 'ines@marceau.example')
            await page.goto(`${url}/channels/atelier`)
            await page.getByRole('log').getByRole('button', { name: 'Pin', exact: true }).click()
            const pinned = page.getByRole('region', { name: 'Pinned' })
            await expect(pinned.getByText('The bindery closes at 4pm on Friday.')).toBeVisible()
            await yanisPage.reload()
            await expect(
              yanisPage
                .getByRole('region', { name: 'Pinned' })
                .getByText('The bindery closes at 4pm on Friday.')
            ).toBeVisible()

            await page.getByRole('log').getByRole('button', { name: 'Unpin', exact: true }).click()
            await expect(pinned.getByText('The bindery closes at 4pm on Friday.')).toHaveCount(0)
          } finally {
            await desk.close()
          }
        })
      })

      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: TOOLBAR_SETS,
          pages: toolbarPage(BOARD_ON_CHANNEL),
        },
        async ({ url }) => {
          const controls = page.getByRole('group', { name: 'Table controls' })
          const grid = page.getByTestId('projects-grid')

          await test.step('CLI-LIBRARY-BLOCKS-REGRESSION-2: a developer installs the composed toolbar above a grid and a board, and one search narrows both — CLI-LIBRARY-BLOCKS-031: the block draws its controls and narrows the grid', async () => {
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            await createProject(page, url)
            await createSecondProject(page, url)
            await page.goto(`${url}/projects`)
            await expect(controls.getByRole('button', { name: 'Export CSV' })).toBeVisible()
            await expect(controls.getByRole('button', { name: 'New project' })).toBeVisible()
            await controls.getByRole('searchbox').fill('Vaillant')
            await expect(grid.getByRole('row', { name: /Spring rebrand/ })).toHaveCount(0)
          })

          await test.step('CLI-LIBRARY-BLOCKS-032: the board on the same channel narrows too', async () => {
            await expect(page.getByTestId('projects-board').locator('[data-card]')).toHaveCount(1)
          })

          await test.step('CLI-LIBRARY-BLOCKS-033: the facet offers the declared statuses and keeps the active project only', async () => {
            await controls.getByRole('searchbox').fill('')
            await expect(grid.getByRole('row', { name: /Spring rebrand/ })).toBeVisible()
            await controls.getByRole('combobox', { name: /Status/ }).click()
            await expect(page.getByRole('option')).toHaveText(['Active', 'On hold', 'Closed'])
            await page.getByRole('option', { name: 'Active', exact: true }).click()
            await page.keyboard.press('Escape')
            await expect(grid.getByRole('row', { name: /Spring rebrand/ })).toBeVisible()
            await expect(grid.getByRole('row', { name: /Autumn catalogue/ })).toHaveCount(0)
          })
        }
      )

      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: [...TOOLBAR_SETS, ...EXPORT_WHEN_RECORDS],
          pages: toolbarPage(),
        },
        async ({ url }) => {
          await test.step('CLI-LIBRARY-BLOCKS-035: Export CSV is held back on an empty table and drawn once it holds a record', async () => {
            const controls = page.getByRole('group', { name: 'Table controls' })
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            await page.goto(`${url}/projects`)
            await expect(controls.getByRole('button', { name: 'New project' })).toBeVisible()
            await expect(controls.getByRole('button', { name: 'Export CSV' })).toHaveCount(0)
            await createProject(page, url)
            await page.goto(`${url}/projects`)
            await expect(controls.getByRole('button', { name: 'Export CSV' })).toBeVisible()
          })
        }
      )

      await withInstalledBlock(
        {
          app: ADMIN_CREATES_PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: TOOLBAR_SETS,
          pages: toolbarPage(),
          env: {
            AUTH_ADMIN_EMAIL: PROJECTS_ADMIN.email,
            AUTH_ADMIN_PASSWORD: PROJECTS_ADMIN.password,
          },
        },
        async ({ url }) => {
          await test.step('CLI-LIBRARY-BLOCKS-040: New is withheld from a reader the table refuses to create for', async () => {
            await expectNewWithheldFromNonCreators(page, url)
          })
        }
      )

      await withInstalledBlock(
        {
          app: LARGE_CONTROLS_PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: [...TOOLBAR_SETS, 'newLabel=Start a new project'],
          pages: toolbarPage(),
        },
        async ({ url }) => {
          await test.step('CLI-LIBRARY-BLOCKS-041: at large controls on a phone every toolbar action stays on screen', async () => {
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            await createProject(page, url)
            await page.setViewportSize({ width: 390, height: 844 })
            await page.goto(`${url}/projects`)
            const controls = page.getByRole('group', { name: 'Table controls' })
            await expect(controls.getByRole('searchbox')).toBeVisible()
            for (const name of ['Export CSV', 'Import CSV', 'Start a new project']) {
              await expect(controls.getByRole('button', { name }), name).toBeInViewport({
                ratio: 1,
              })
            }
            const overflow = await page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth
            )
            expect(overflow).toBeLessThanOrEqual(0)
          })
        }
      )

      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: [...TOOLBAR_SETS, 'moreLabel=More'],
          pages: toolbarPage(),
        },
        async ({ url }) => {
          await test.step('CLI-LIBRARY-BLOCKS-042: moreLabel gathers Export CSV and Import CSV in one menu, each still working', async () => {
            await page.setViewportSize({ width: 1280, height: 800 })
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            await createProject(page, url)
            await page.goto(`${url}/projects`)
            const controls = page.getByRole('group', { name: 'Table controls' })
            const more = controls.getByRole('button', { name: 'More', exact: true })
            await expect(controls.getByRole('button', { name: 'Export CSV' })).toHaveCount(0)
            await more.click()
            const download = page.waitForEvent('download')
            await page.getByRole('menuitem', { name: 'Export CSV' }).click()
            expect((await download).suggestedFilename()).toBe('projects.csv')
            await more.click()
            await page.getByRole('menuitem', { name: 'Import CSV' }).click()
            await expect(page.getByRole('dialog', { name: /import/i })).toBeVisible()
          })
        }
      )

      await page.goto('about:blank')
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: [...TOOLBAR_SETS, ...EXPORT_WHEN_RECORDS, 'moreLabel=More'],
          pages: toolbarPage(),
        },
        async ({ url }) => {
          await test.step('CLI-LIBRARY-BLOCKS-044: the gathered menu keeps the buttons’ holds', async () => {
            await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
            await page.goto(`${url}/projects`)
            const more = page
              .getByRole('group', { name: 'Table controls' })
              .getByRole('button', { name: 'More', exact: true })
            await more.click()
            await expect(page.getByRole('menuitem', { name: 'Import CSV' })).toBeVisible()
            await expect(page.getByRole('menuitem', { name: 'Export CSV' })).toHaveCount(0)
            await page.keyboard.press('Escape')
            await page.route('**/api/tables/projects/records**', (route) =>
              route.fulfill({ status: 503, body: '{"error":"unavailable"}' })
            )
            await page.goto(`${url}/projects`)
            await more.click()
            await expect(page.getByRole('menuitem', { name: 'Import CSV' })).toBeDisabled()
            await page.keyboard.press('Escape')
            await page.unroute('**/api/tables/projects/records**')
          })
        }
      )

      await page.goto('about:blank')
      await withInstalledBlock(
        {
          app: JOURNAL_APP,
          slug: 'console-shell',
          sets: ['showMenuLabel=true'],
          pages: placingPage('console-shell', '/desk'),
        },
        async ({ url }) => {
          await test.step('CLI-LIBRARY-BLOCKS-043: showMenuLabel draws the phone menu button’s word, and it opens the navigation', async () => {
            await page.setViewportSize({ width: 390, height: 844 })
            await page.goto(`${url}/desk`)
            const menu = page.getByRole('button', { name: 'Menu', exact: true })
            expect(await drawnWordWidth(menu, 'Menu')).toBeGreaterThan(20)
            await menu.click()
            await expect(page.getByRole('dialog')).toBeVisible()
          })
        }
      )
    }
  )

  // ==========================================================================
  // block/data-table-toolbar (DEC-610): a grid's toolbar, composed on the page
  // from controls that publish on a channel the grid — and any other data
  // component — subscribes to.
  // ==========================================================================

  test(
    'CLI-LIBRARY-BLOCKS-040: should not draw the toolbar New button for a reader the table refuses to create for, and draw it for one it lets create',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: ADMIN_CREATES_PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: TOOLBAR_SETS,
          pages: toolbarPage(),
          env: {
            AUTH_ADMIN_EMAIL: PROJECTS_ADMIN.email,
            AUTH_ADMIN_PASSWORD: PROJECTS_ADMIN.password,
          },
        },
        async ({ url }) => {
          // GIVEN: the composed toolbar over projects only an admin may create
          // WHEN: a member, then the admin, opens the projects page
          // THEN: the New button is withheld from the member and drawn for the admin
          await expectNewWithheldFromNonCreators(page, url)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-031: should install data-table-toolbar for a table and a channel, draw its controls, and its search box narrow the grid subscribed to that channel',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: TOOLBAR_SETS,
          pages: toolbarPage(),
        },
        async ({ url }) => {
          // GIVEN: two projects, one per client and status
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          await createProject(page, url)
          await createSecondProject(page, url)
          await page.goto(`${url}/projects`)
          const grid = page.getByTestId('projects-grid')
          await expect(grid.getByRole('row', { name: /Spring rebrand/ })).toBeVisible()
          await expect(grid.getByRole('row', { name: /Autumn catalogue/ })).toBeVisible()

          // THEN: the block draws its controls above the grid, in its own
          // named group — the search box, the status facet, the filter bar,
          // Export CSV, Import CSV and New, which names the table's record
          const controls = page.getByRole('group', { name: 'Table controls' })
          await expect(controls.getByRole('searchbox')).toBeVisible()
          await expect(controls.getByRole('combobox', { name: /Status/ })).toBeVisible()
          await expect(controls.locator('[data-component-type="filter-bar"]')).toHaveCount(1)
          await expect(controls.getByRole('button', { name: 'Export CSV' })).toBeVisible()
          await expect(controls.getByRole('button', { name: 'Import CSV' })).toBeVisible()
          await expect(controls.getByRole('button', { name: 'New project' })).toBeVisible()

          // WHEN: the reader searches for one client
          await controls.getByRole('searchbox').fill('Vaillant')

          // THEN: the grid, which is not inside the block, keeps that project
          await expect(grid.getByRole('row', { name: /Autumn catalogue/ })).toBeVisible()
          await expect(grid.getByRole('row', { name: /Spring rebrand/ })).toHaveCount(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-041: should keep every action of data-table-toolbar on a 390px screen when the app draws large controls, wrapping them under the search box rather than past the edge',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: LARGE_CONTROLS_PROJECTS_APP,
          slug: 'data-table-toolbar',
          // The New button named in words a first-time reader understands
          sets: [...TOOLBAR_SETS, 'newLabel=Start a new project'],
          pages: toolbarPage(),
        },
        async ({ url }) => {
          // GIVEN: an app drawing large controls, with one project, so the
          // toolbar draws all three of its actions, the last one named
          // "Start a new project"
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          await createProject(page, url)

          // WHEN: the reader opens the projects on a phone
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto(`${url}/projects`)
          const controls = page.getByRole('group', { name: 'Table controls' })
          await expect(controls.getByRole('searchbox')).toBeVisible()

          // THEN: Export CSV, Import CSV and Start a new project are each
          // wholly on screen, and the page does not scroll sideways
          for (const name of ['Export CSV', 'Import CSV', 'Start a new project']) {
            await expect(controls.getByRole('button', { name }), name).toBeInViewport({ ratio: 1 })
          }
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth
          )
          expect(overflow, 'the page scrolls sideways').toBeLessThanOrEqual(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-032: should narrow every data component on the block’s channel, a board beside the grid included',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: TOOLBAR_SETS,
          pages: toolbarPage(BOARD_ON_CHANNEL),
        },
        async ({ url }) => {
          // GIVEN: the two projects, on a page holding the block, the grid and
          // a board, both subscribed to the block's channel
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          await createProject(page, url)
          await createSecondProject(page, url)
          await page.goto(`${url}/projects`)
          const board = page.getByTestId('projects-board')
          await expect(board.locator('[data-card]')).toHaveCount(2)

          // WHEN: the reader searches for one client
          await page.getByRole('searchbox').fill('Vaillant')

          // THEN: the board narrows too — what a toolbar inside the grid could
          // never do
          await expect(board.locator('[data-card]')).toHaveCount(1)
          await expect(board.locator('[data-card]')).toContainText('Autumn catalogue')
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-033: should offer the declared options of the facet field in the block facet, and keep only the records holding the one picked',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: TOOLBAR_SETS,
          pages: toolbarPage(),
        },
        async ({ url }) => {
          // GIVEN: an active project and a project on hold, on a page holding
          // the block above a grid subscribed to its channel
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          await createProject(page, url)
          await createSecondProject(page, url)
          await page.goto(`${url}/projects`)
          const grid = page.getByTestId('projects-grid')
          await expect(grid.getByRole('row', { name: /Autumn catalogue/ })).toBeVisible()
          const facet = page
            .getByRole('group', { name: 'Table controls' })
            .getByRole('combobox', { name: /Status/ })

          // WHEN: the reader opens the status facet
          await facet.click()

          // THEN: it offers the three statuses the field declares, in order
          await expect(page.getByRole('option')).toHaveText(['Active', 'On hold', 'Closed'])

          // WHEN: the reader picks Active and closes the list
          await page.getByRole('option', { name: 'Active', exact: true }).click()
          await page.keyboard.press('Escape')

          // THEN: the grid keeps the active project only
          await expect(grid.getByRole('row', { name: /Spring rebrand/ })).toBeVisible()
          await expect(grid.getByRole('row', { name: /Autumn catalogue/ })).toHaveCount(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-035: should install data-table-toolbar with Export CSV held back until the table holds a record, when told to',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: [...TOOLBAR_SETS, ...EXPORT_WHEN_RECORDS],
          pages: toolbarPage(),
        },
        async ({ url }) => {
          // GIVEN: the block installed to hold its export back on an empty
          // table, above the projects grid — and no project yet
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')

          // WHEN: the reader opens the page
          await page.goto(`${url}/projects`)
          const controls = page.getByRole('group', { name: 'Table controls' })

          // THEN: the controls are drawn — Import CSV and New, the positive
          // control the absence below stands on — and there is no Export CSV:
          // a download of nothing is a control with no outcome
          await expect(controls.getByRole('button', { name: 'Import CSV' })).toBeVisible()
          await expect(controls.getByRole('button', { name: 'New project' })).toBeVisible()
          await expect(controls.getByRole('button', { name: 'Export CSV' })).toHaveCount(0)

          // WHEN: the first project is created and the page reloaded
          await createProject(page, url)
          await page.goto(`${url}/projects`)

          // THEN: Export CSV joins Import CSV and New, and downloads the table
          const exportButton = controls.getByRole('button', { name: 'Export CSV' })
          await expect(exportButton).toBeVisible()
          const download = page.waitForEvent('download')
          await exportButton.click()
          expect((await download).suggestedFilename()).toBe('projects.csv')
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-042: should install data-table-toolbar with Export CSV and Import CSV gathered in one menu named by `moreLabel`, each item still downloading or importing, and keep them as buttons when it is empty',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: [...TOOLBAR_SETS, 'moreLabel=More'],
          pages: toolbarPage(),
        },
        async ({ url }) => {
          // GIVEN: the block installed with its secondary actions gathered under
          // « More », above a projects grid holding one project
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          await createProject(page, url)

          // WHEN: the reader opens the page
          await page.goto(`${url}/projects`)
          const controls = page.getByRole('group', { name: 'Table controls' })

          // THEN: the toolbar shows its search, New and one « More », and no
          // Export or Import button of its own
          await expect(controls.getByRole('searchbox')).toBeVisible()
          await expect(controls.getByRole('button', { name: 'New project' })).toBeVisible()
          const more = controls.getByRole('button', { name: 'More', exact: true })
          await expect(more).toBeVisible()
          await expect(controls.getByRole('button', { name: 'Export CSV' })).toHaveCount(0)
          await expect(controls.getByRole('button', { name: 'Import CSV' })).toHaveCount(0)

          // WHEN: the reader opens « More » and chooses Export CSV
          await more.click()
          await expect(page.getByRole('menuitem', { name: 'Import CSV' })).toBeVisible()
          const download = page.waitForEvent('download')
          await page.getByRole('menuitem', { name: 'Export CSV' }).click()

          // THEN: the table is saved, as the button saves it
          expect((await download).suggestedFilename()).toBe('projects.csv')

          // WHEN: the reader opens « More » again and chooses Import CSV
          await more.click()
          await page.getByRole('menuitem', { name: 'Import CSV' }).click()

          // THEN: the table's import opens, as the button opens it
          await expect(page.getByRole('dialog', { name: /import/i })).toBeVisible()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-044: should hold back the gathered menu’s Export CSV on an empty table when told to, disable its items while the grid’s read fails, and draw no « More » when it holds nothing to offer',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: [...TOOLBAR_SETS, ...EXPORT_WHEN_RECORDS, 'moreLabel=More'],
          pages: toolbarPage(),
        },
        async ({ url }) => {
          // GIVEN: the toolbar gathering its export and import under « More »,
          // its export held back on an empty table, and no project yet
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          await page.goto(`${url}/projects`)
          const controls = page.getByRole('group', { name: 'Table controls' })
          const more = controls.getByRole('button', { name: 'More', exact: true })

          // WHEN: the reader opens « More » on the empty table
          await more.click()

          // THEN: it offers Import CSV and no Export CSV, as the buttons do
          await expect(page.getByRole('menuitem', { name: 'Import CSV' })).toBeVisible()
          await expect(page.getByRole('menuitem', { name: 'Export CSV' })).toHaveCount(0)
          await page.keyboard.press('Escape')

          // WHEN: the first project is created and the page reloaded
          await createProject(page, url)
          await page.goto(`${url}/projects`)
          await more.click()

          // THEN: Export CSV joins the menu
          await expect(page.getByRole('menuitem', { name: 'Export CSV' })).toBeVisible()
          await page.keyboard.press('Escape')

          // WHEN: the grid's read of the projects fails
          await page.route('**/api/tables/projects/records**', (route) =>
            route.fulfill({ status: 503, body: '{"error":"unavailable"}' })
          )
          await page.goto(`${url}/projects`)
          await more.click()

          // THEN: the import stays in place but cannot be chosen, as the button it
          // replaces cannot be pressed
          await expect(page.getByRole('menuitem', { name: 'Import CSV' })).toBeDisabled()
          await page.keyboard.press('Escape')
          await page.unroute('**/api/tables/projects/records**')
        }
      )

      // GIVEN: the same toolbar with no import, on an empty table, so the one
      // item it could hold is held back
      await page.goto('about:blank')
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'data-table-toolbar',
          sets: [...TOOLBAR_SETS, ...EXPORT_WHEN_RECORDS, 'moreLabel=More', 'importLabel='],
          pages: toolbarPage(),
        },
        async ({ url }) => {
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          await page.goto(`${url}/projects`)
          const controls = page.getByRole('group', { name: 'Table controls' })

          // THEN: no « More » is drawn, since it would open on nothing (the
          // search box is the positive control: the toolbar is drawn)
          await expect(controls.getByRole('searchbox')).toBeVisible()
          await expect(controls.getByRole('button', { name: 'More', exact: true })).toHaveCount(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-043: should install console-shell with its phone menu button showing its word when `showMenuLabel` is set, and an icon alone when it is not',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the shell installed asking for the menu button's word
      await withInstalledBlock(
        {
          app: JOURNAL_APP,
          slug: 'console-shell',
          sets: ['showMenuLabel=true'],
          pages: placingPage('console-shell', '/desk'),
        },
        async ({ url }) => {
          // WHEN: the reader opens the page on a phone
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto(`${url}/desk`)

          // THEN: the menu button shows « Menu » beside its icon, and still opens
          // the navigation
          const menu = page.getByRole('button', { name: 'Menu', exact: true })
          await expect(menu).toBeVisible()
          expect((await drawnWordWidth(menu, 'Menu')) > 20, 'the word is drawn').toBe(true)
          await menu.click()
          await expect(page.getByRole('dialog')).toBeVisible()
        }
      )

      // GIVEN: the same shell installed without it (the control), read from a
      // fresh page since the first server has stopped
      await page.goto('about:blank')
      await withInstalledBlock(
        { app: JOURNAL_APP, slug: 'console-shell', pages: placingPage('console-shell', '/desk') },
        async ({ url }) => {
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto(`${url}/desk`)

          // THEN: the button is the icon alone, still named Menu
          const menu = page.getByRole('button', { name: 'Menu', exact: true })
          await expect(menu).toBeVisible()
          expect(await drawnWordWidth(menu, 'Menu')).toBeLessThanOrEqual(1)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-034: should install content-prose and set its article as one Typeset container, the body and section heading on the Typeset scale and rhythm',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the journal of a bindery, with the article block installed under
      // its own title and standfirst
      await withInstalledBlock(
        {
          app: JOURNAL_APP,
          slug: 'content-prose',
          sets: [
            'headline=Why we still sew by hand',
            'standfirst=A sewn spine opens flat and outlives the glue of a perfect binding.',
          ],
          pages: placingPage('content-prose', '/journal/hand-sewing'),
        },
        async ({ url }) => {
          // WHEN: a reader opens the article on a wide screen
          await page.setViewportSize({ width: 1280, height: 900 })
          await page.goto(`${url}/journal/hand-sewing`)
          const article = page.locator('article').filter({
            has: page.getByRole('heading', { level: 1, name: 'Why we still sew by hand' }),
          })
          await expect(article).toBeVisible()

          // THEN: the article is one Typeset container, laid out as a flow of
          // blocks rather than a flex column with a fixed gap
          await expect(article).toHaveClass(/(^|\s)typeset(\s|$)/)
          await expect(article).not.toHaveCSS('display', 'flex')

          // AND: the body paragraph and the section heading follow the Typeset
          // scale and rhythm
          const metrics = await article.evaluate((root) => {
            const find = (selector: string, opening: string): Element =>
              [...root.querySelectorAll(selector)].find((el) =>
                (el.textContent ?? '').trim().startsWith(opening)
              )!
            const paragraph = find('p', '[Body paragraph')
            const heading = find('h2', '[Section heading]')
            return {
              textSize: parseFloat(getComputedStyle(paragraph).fontSize),
              paragraphTop: parseFloat(getComputedStyle(paragraph).marginBlockStart),
              paragraphBottom: parseFloat(getComputedStyle(paragraph).marginBlockEnd),
              headingSize: parseFloat(getComputedStyle(heading).fontSize),
            }
          })
          expect(metrics.paragraphTop).toBeCloseTo(metrics.textSize * 1.25, 1)
          expect(metrics.paragraphBottom).toBe(0)
          expect(metrics.headingSize).toBeCloseTo(metrics.textSize * 1.25, 1)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-046: should draw the page heading of record-header at 20px on a phone and 24px from a laptop, as the console draws its own',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the projects app with record-header installed on a project's page,
      // declaring no type scale, so the engine's own ladder draws it
      await withInstalledBlock(
        {
          app: PROJECTS_APP,
          slug: 'record-header',
          sets: PROJECT_SETS,
          pages: placingPage('record-header', '/projects/:id', RECORD_BINDING),
        },
        async ({ url }) => {
          await signUpOn(page, url, 'ines@marceau.example', 'Inès Garnier')
          const id = await createProject(page, url)
          const heading = page.getByRole('heading', { level: 1, name: 'Spring rebrand' })

          // WHEN: the project is opened on a 390px phone
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto(`${url}/projects/${id}`)

          // THEN: its heading is drawn at 20px, one step under the laptop's,
          // so a long project name keeps to two lines beside its actions
          await expect(heading).toHaveCSS('font-size', '20px')

          // WHEN: the same page is read at 1280 wide
          await page.setViewportSize({ width: 1280, height: 800 })

          // THEN: the heading is 24px, the page heading of shadcn/ui's dashboard
          // (CONTROL: the phone step is a narrowing, not a smaller heading everywhere)
          await expect(heading).toHaveCSS('font-size', '24px')
        }
      )
    }
  )
})
