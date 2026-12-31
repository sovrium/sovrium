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
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

/**
 * E2E specs for the library blocks that mirror shadcn/ui's Blocks
 *
 * Source: docs/user-stories/as-developer/cli/commands/library-blocks-shadcn.md
 * User Story: US-CLI-COMMANDS-LIBRARY-BLOCKS-SHADCN
 *
 * A MIRRORED BLOCK IS A PROMISE IN THREE PLACES. `sovrium library add
 * block/login-03` must give what `npx shadcn add login-03` gives, so each spec
 * checks the block where an operator meets it:
 *
 *   1. the catalogue — `library list --category shadcn` lists it, and
 *      `library show --format json` names the shadcn/ui block it mirrors, by
 *      shadcn's own id;
 *   2. the install — `library add` writes a fragment `sovrium validate`
 *      accepts once a page places the block;
 *   3. the page — the running app draws the block with the `data-slot`s of
 *      the shadcn/ui family it belongs to (card, field, sidebar, chart), read
 *      off the DOM, never off a class or a pixel.
 *
 * Every project lives in its own temporary directory, and every server is
 * cleaned up in a `finally`, so a failing assertion never leaks a process.
 */

const PASSWORD = 'Reliure-2026-Atelier'

/** A project holding `app.yaml`, the block installed into it, and a page placing it. */
interface BlockProject {
  readonly app: string
  readonly slug: string
  readonly sets?: readonly string[]
  /** The YAML of `pages:` to append once the block is installed. */
  readonly pages: string
  /** `seed/<table>.yaml` files, loaded with `sovrium seed` once the server is up. */
  readonly seed?: Readonly<Record<string, string>>
}

/**
 * Install the block, validate, place it on a page, boot the app and run `fn`
 * against the running server. Every step asserts its own success, so a red
 * spec says which one failed.
 */
async function withInstalledBlock(
  project: BlockProject,
  fn: (server: { readonly url: string }) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-shadcn-blocks-'))
  try {
    await writeFile(join(dir, 'app.yaml'), project.app, 'utf-8')
    const sets = (project.sets ?? []).flatMap((set) => ['--set', set])

    const installed = await captureCliCommand(
      'library',
      ['add', `block/${project.slug}`, ...sets],
      { cwd: dir }
    )
    expect(installed.exitCode, installed.stderr).toBe(0)

    await appendFile(join(dir, 'app.yaml'), project.pages, 'utf-8')
    const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
    expect(validation.exitCode, validation.stderr).toBe(0)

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

    const server = await startCliWithConfigFile(
      join(dir, 'app.yaml'),
      project.seed === undefined ? {} : { dataDir }
    )
    try {
      if (project.seed !== undefined) {
        const seeded = await captureCliCommand('seed', ['app.yaml'], {
          cwd: dir,
          env: { SOVRIUM_DATA_DIR: dataDir },
        })
        expect(seeded.exitCode, seeded.stderr).toBe(0)
      }
      await fn(server)
    } finally {
      await server.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The catalogue half of the promise: the entry is listed under the `shadcn`
 * category and names the shadcn/ui block it mirrors by shadcn's own id.
 */
async function expectMirrorsShadcnBlock(slug: string, shadcnId: string): Promise<void> {
  const listed = await captureCliCommand('library', ['list', '--category', 'shadcn'])
  expect(listed.exitCode, listed.stderr).toBe(0)
  expect(listed.stdout).toMatch(new RegExp(`^block/${slug}\\s+block\\s+shadcn\\s`, 'm'))

  const shown = await captureCliCommand('library', ['show', `block/${slug}`, '--format', 'json'])
  expect(shown.exitCode, shown.stderr).toBe(0)
  const entry = JSON.parse(shown.stdout) as { shadcnBlock?: string | null; category?: string }
  expect(entry.shadcnBlock).toBe(shadcnId)
  expect(entry.category).toBe('shadcn')
}

/**
 * The catalogue half for a Sovrium console block: the entry is listed under
 * the `console` category and states it has no shadcn/ui block counterpart.
 */
async function expectConsoleBlockWithoutCounterpart(slug: string): Promise<void> {
  const listed = await captureCliCommand('library', ['list', '--category', 'console'])
  expect(listed.exitCode, listed.stderr).toBe(0)
  expect(listed.stdout).toMatch(new RegExp(`^block/${slug}\\s+block\\s+console\\s`, 'm'))

  const shown = await captureCliCommand('library', ['show', `block/${slug}`, '--format', 'json'])
  expect(shown.exitCode, shown.stderr).toBe(0)
  const entry = JSON.parse(shown.stdout) as { shadcnBlock?: string | null; category?: string }
  expect(entry.shadcnBlock).toBeNull()
  expect(entry.category).toBe('console')
}

/** Every `data-slot` in `slots` is drawn at least once in `scope`, its root included. */
async function expectSlots(
  scope: ReturnType<Page['locator']>,
  slots: readonly string[]
): Promise<void> {
  for (const slot of slots) {
    await expect(
      scope.locator(`:scope[data-slot="${slot}"], [data-slot="${slot}"]`).first()
    ).toBeAttached()
  }
}

/** One page placing the block at `path`. */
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

/** The bindery's back office, signing its readers in with an email and a password. */
const AUTH_APP = `# Atelier Marceau — the bindery's back office
name: atelier-marceau

auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword

components: []
`

/** The same back office with sign-up closed: new accounts come by invitation. */
const CLOSED_AUTH_APP = `# Atelier Marceau — sign-up by invitation only
name: atelier-marceau

auth:
  strategies:
    - type: emailAndPassword
  allowSignUp: false

components: []
`

/** A docs site with no sign-in: the frame every mirrored sidebar block is drawn in. */
const DOCS_APP = `# Atelier Marceau — the bindery's handbook
name: atelier-marceau-handbook

components: []
`

/**
 * The bindery's code repository: its back office with the `files` table
 * `sidebar-11` reads by default, each record naming its folder through
 * `parent`, a relationship back to the same table.
 */
const FILES_APP = `# Atelier Marceau — the bindery's code repository
name: atelier-marceau-code

auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword

tables:
  - id: 1
    name: files
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: parent, type: relationship, relatedTable: files, relationType: many-to-one }
    permissions:
      read: authenticated

components: []
`

/**
 * A small project's files, as `sidebar-11` reads them under its default
 * `files` table: three roots (`app`, `components`, `lib`), a `ui` folder
 * inside `components`, and `button.tsx` inside `ui`, three levels deep. Each
 * record names its folder through `parent`, a relationship back to `files`.
 */
const FILES_SEED = `records:
  - key: app
    fields:
      name: app
  - key: components
    fields:
      name: components
  - key: lib
    fields:
      name: lib
  - key: layout
    fields:
      name: layout.tsx
      parent: '@files.app'
  - key: ui
    fields:
      name: ui
      parent: '@files.components'
  - key: utils
    fields:
      name: utils.ts
      parent: '@files.lib'
  - key: button
    fields:
      name: button.tsx
      parent: '@files.ui'
`

/**
 * The bindery's intake: its back office with the `intake_answers` table the
 * questionnaire block saves into by default — the team size and the first goal
 * as text, the optional note as long text — readable by a signed-in reader so
 * the spec can read the saved answers back through the API.
 */
const INTAKE_APP = `# Atelier Marceau — the bindery's intake
name: atelier-marceau-intake

auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword

tables:
  - id: 1
    name: intake_answers
    fields:
      - { id: 1, name: team_size, type: single-line-text }
      - { id: 2, name: main_goal, type: single-line-text }
      - { id: 3, name: note, type: long-text }
    permissions:
      read: authenticated

components: []
`

/** The answers the questionnaire block saved, read back through the records API. */
async function intakeAnswers(
  page: Page,
  url: string
): Promise<readonly Readonly<Record<string, unknown>>[]> {
  const response = await page.request.get(`${url}/api/tables/intake_answers/records`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    records: readonly { fields: Readonly<Record<string, unknown>> }[]
  }
  return body.records.map((record) => record.fields)
}

/** The card parts every card-framed sign-in and sign-up block draws. */
const CARD_SLOTS = ['card', 'card-header', 'card-title', 'card-description', 'card-content']

/** The field parts every sign-in and sign-up block draws its column with. */
const FIELD_SLOTS = ['field-group', 'field-description']

/** The sidebar parts every mirrored app-frame sidebar block draws. */
const SIDEBAR_SLOTS = [
  'sidebar',
  'sidebar-content',
  'sidebar-group',
  'sidebar-menu',
  'sidebar-menu-item',
  'sidebar-menu-button',
  'sidebar-trigger',
]

/** The breadcrumb the inset header of a mirrored sidebar block opens with. */
const BREADCRUMB_SLOTS = ['breadcrumb', 'breadcrumb-list', 'breadcrumb-item', 'breadcrumb-page']

/** The chart parts every mirrored chart block draws in its card. */
const CHART_SLOTS = [
  'card',
  'card-header',
  'card-title',
  'card-description',
  'card-content',
  'chart',
]

// ─── The visits fixture the chart blocks read ──────────────────────────────

/**
 * A website's daily visits: one record per day with the total, the desktop
 * and mobile split, and the browser most readers used. Every chart block of
 * the gallery reads this one table under its default field names.
 */
const VISITS_APP = `# Atelier Marceau — the shop's daily visits
name: atelier-marceau-analytics

auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword

tables:
  - id: 1
    name: visits
    fields:
      - { id: 1, name: day, type: date }
      - { id: 2, name: visitors, type: decimal }
      - { id: 3, name: desktop, type: decimal }
      - { id: 4, name: mobile, type: decimal }
      - { id: 5, name: browser, type: single-select, options: [{ value: Chrome }, { value: Safari }, { value: Firefox }] }
    permissions:
      read: authenticated

components: []
`

/** `YYYY-MM-DD` of the UTC day `daysAgo` days before today. */
const dayAgo = (daysAgo: number): string =>
  new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)

/**
 * Ten days of visits spread over the last five months, two of them this
 * week, so the six-month charts, the weekly chart and the period chart all
 * have records to draw. Dated from today, so the seed never ages out.
 */
const visitsSeed = (): string => {
  const days: readonly (readonly [number, number, number, string])[] = [
    [1, 186, 80, 'Chrome'],
    [3, 305, 200, 'Safari'],
    [9, 237, 120, 'Chrome'],
    [20, 73, 190, 'Firefox'],
    [35, 209, 130, 'Safari'],
    [50, 214, 140, 'Chrome'],
    [70, 160, 95, 'Firefox'],
    [95, 280, 170, 'Chrome'],
    [120, 120, 60, 'Safari'],
    [150, 190, 110, 'Chrome'],
  ]
  return `records:\n${days
    .map(
      ([ago, desktop, mobile, browser]) => `  - key: day-${ago}
    fields:
      day: ${dayAgo(ago)}
      visitors: ${desktop + mobile}
      desktop: ${desktop}
      mobile: ${mobile}
      browser: ${browser}
`
    )
    .join('')}`
}

/** The period a page placing `chart-area-interactive` declares. */
const VISITS_WINDOW = `    window:
      default: 90d
      presets:
        - { id: 7d }
        - { id: 30d }
        - { id: 90d }
`

/** One block of a shared project, placed alone on its own page. */
interface PlacedBlock {
  readonly slug: string
  readonly path: string
  readonly sets?: readonly string[]
  /** Page-level YAML written above the page's `components`, e.g. a `window`. */
  readonly extra?: string
}

/**
 * The regression's form of {@link withInstalledBlock}: several blocks installed
 * into ONE project, each on its own page, so a family boots one server.
 */
async function withInstalledBlocks(
  app: string,
  blocks: readonly PlacedBlock[],
  fn: (server: { readonly url: string }) => Promise<void>,
  seed?: Readonly<Record<string, string>>
): Promise<void> {
  const [first, ...rest] = blocks
  if (first === undefined) return
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-shadcn-family-'))
  try {
    await writeFile(join(dir, 'app.yaml'), app, 'utf-8')
    for (const block of blocks) {
      const sets = (block.sets ?? []).flatMap((set) => ['--set', set])
      const added = await captureCliCommand('library', ['add', `block/${block.slug}`, ...sets], {
        cwd: dir,
      })
      expect(added.exitCode, added.stderr).toBe(0)
    }
    const pages = rest.reduce(
      (yaml, block) =>
        yaml + placingPage(block.slug, block.path, block.extra).replace('\npages:\n', '\n'),
      placingPage(first.slug, first.path, first.extra)
    )
    await appendFile(join(dir, 'app.yaml'), pages, 'utf-8')
    const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
    expect(validation.exitCode, validation.stderr).toBe(0)

    const dataDir = join(dir, 'data')
    if (seed !== undefined) {
      await mkdir(join(dir, 'seed'), { recursive: true })
      await mkdir(dataDir, { recursive: true })
      await Promise.all(
        Object.entries(seed).map(([table, yaml]) =>
          writeFile(join(dir, 'seed', `${table}.yaml`), yaml, 'utf-8')
        )
      )
    }
    const server = await startCliWithConfigFile(
      join(dir, 'app.yaml'),
      seed === undefined ? {} : { dataDir }
    )
    try {
      if (seed !== undefined) {
        const seeded = await captureCliCommand('seed', ['app.yaml'], {
          cwd: dir,
          env: { SOVRIUM_DATA_DIR: dataDir },
        })
        expect(seeded.exitCode, seeded.stderr).toBe(0)
      }
      await fn(server)
    } finally {
      await server.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Sign up through the running server, which signs the page's context in. */
async function signUpOn(page: Page, url: string): Promise<void> {
  const response = await page.request.post(`${url}/api/auth/sign-up/email`, {
    data: { email: 'ines@marceau.example', password: PASSWORD, name: 'Inès Garnier' },
  })
  expect(response.status()).toBe(200)
}

/** A chart block placed over the visits: its slug, the title it is given, and page-level YAML. */
interface VisitsChart {
  readonly slug: string
  readonly title: string
  readonly extra?: string
}

/**
 * Install a chart block over the visits, sign in, open its page and hand the
 * block's root back once the chart has drawn.
 */
async function withVisitsChart(
  page: Page,
  { slug, title, extra = '' }: VisitsChart,
  fn: (block: ReturnType<Page['locator']>) => Promise<void>
): Promise<void> {
  await withInstalledBlock(
    {
      app: VISITS_APP,
      slug,
      sets: [`title=${title}`],
      pages: placingPage(slug, '/analytics', extra),
      seed: { visits: visitsSeed() },
    },
    async ({ url }) => {
      await signUpOn(page, url)
      await page.goto(`${url}/analytics`)
      const block = page.locator(`[data-testid="component-${slug}"]`)
      await expect(block.getByText(title, { exact: true })).toBeVisible()
      await expect(block.locator('[data-island-ready]').first()).toBeAttached()
      await expect(block.locator('[data-slot="chart"] svg').first()).toBeVisible()
      await fn(block)
    }
  )
}

/** base-nova's outline button: its edge in the border colour, its fill the page background. */
const OUTLINE_BORDER = ['--color-border', '--border'] as const
const OUTLINE_GROUND = ['--color-background', '--background'] as const

test.describe('US-CLI-COMMANDS-LIBRARY-BLOCKS-SHADCN: Library blocks that mirror shadcn/ui Blocks', () => {
  // ─── Login ────────────────────────────────────────────────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-001: should list login-01 under shadcn, install it, and draw the sign-in card',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists login-01 as the mirror of shadcn's login-01
      await expectMirrorsShadcnBlock('login-01', 'login-01')

      // WHEN: it is installed into the back office and placed on /sign-in
      await withInstalledBlock(
        { app: AUTH_APP, slug: 'login-01', pages: placingPage('login-01', '/sign-in') },
        async ({ url }) => {
          await page.goto(`${url}/sign-in`)

          // THEN: one card holds the heading and the email-and-password form
          const block = page.locator('[data-testid="component-login-01"]')
          await expect(block.getByText('Sign in to your account')).toBeVisible()
          await expect(block.getByRole('textbox', { name: /email/i })).toBeVisible()
          await expect(block.locator('input[type="password"]')).toBeVisible()
          await expect(block.getByRole('button', { name: 'Sign in' })).toBeVisible()
          await expectSlots(block, [...CARD_SLOTS, ...FIELD_SLOTS])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-002: should list login-02 under shadcn, install it, and draw the form beside its cover',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists login-02 as the mirror of shadcn's login-02
      await expectMirrorsShadcnBlock('login-02', 'login-02')

      // WHEN: it is installed and placed on /sign-in
      await withInstalledBlock(
        { app: AUTH_APP, slug: 'login-02', pages: placingPage('login-02', '/sign-in') },
        async ({ url }) => {
          await page.goto(`${url}/sign-in`)

          // THEN: the bare column holds the heading and the form, with no card
          const block = page.locator('[data-testid="component-login-02"]')
          await expect(block.getByText('Sign in to your account')).toBeVisible()
          await expect(block.locator('input[type="password"]')).toBeVisible()
          await expect(block.getByRole('button', { name: 'Sign in' })).toBeVisible()
          await expectSlots(block, FIELD_SLOTS)
          await expect(block.locator('[data-slot="card"]')).toHaveCount(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-003: should list login-03 under shadcn, install it, and draw the welcome card on a muted ground',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists login-03 as the mirror of shadcn's login-03
      await expectMirrorsShadcnBlock('login-03', 'login-03')

      // WHEN: it is installed and placed on /sign-in
      await withInstalledBlock(
        { app: AUTH_APP, slug: 'login-03', pages: placingPage('login-03', '/sign-in') },
        async ({ url }) => {
          await page.goto(`${url}/sign-in`)

          // THEN: the card opens with "Welcome back" over the password form
          const block = page.locator('[data-testid="component-login-03"]')
          await expect(block.getByText('Welcome back')).toBeVisible()
          await expect(block.locator('input[type="password"]')).toBeVisible()
          await expect(block.getByRole('button', { name: 'Sign in' })).toBeVisible()
          await expectSlots(block, [...CARD_SLOTS, ...FIELD_SLOTS])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-004: should list login-04 under shadcn, install it, and draw the wide card split with its cover',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists login-04 as the mirror of shadcn's login-04
      await expectMirrorsShadcnBlock('login-04', 'login-04')

      // WHEN: it is installed and placed on /sign-in
      await withInstalledBlock(
        { app: AUTH_APP, slug: 'login-04', pages: placingPage('login-04', '/sign-in') },
        async ({ url }) => {
          await page.goto(`${url}/sign-in`)

          // THEN: one card holds the column and the cover side by side
          const block = page.locator('[data-testid="component-login-04"]')
          await expect(block.getByText('Welcome back')).toBeVisible()
          await expect(block.locator('input[type="password"]')).toBeVisible()
          await expectSlots(block, ['card', 'card-content', ...FIELD_SLOTS])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-005: should list login-05 under shadcn, install it, and draw the email-link form',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists login-05 as the mirror of shadcn's login-05
      await expectMirrorsShadcnBlock('login-05', 'login-05')

      // WHEN: it is installed into an app that sends sign-in links, on /magic-link
      await withInstalledBlock(
        {
          app: AUTH_APP.replace(
            '    - type: emailAndPassword\n',
            '    - type: emailAndPassword\n    - type: magicLink\n'
          ),
          slug: 'login-05',
          pages: placingPage('login-05', '/magic-link'),
        },
        async ({ url }) => {
          await page.goto(`${url}/magic-link`)

          // THEN: the bare column asks for an email only, and links back to the password sign-in
          const block = page.locator('[data-testid="component-login-05"]')
          await expect(block.getByRole('textbox', { name: /email/i })).toBeVisible()
          await expect(block.locator('input[type="password"]')).toHaveCount(0)
          await expect(block.getByRole('button', { name: 'Send me a link' })).toBeVisible()
          await expect(block.getByRole('link', { name: 'Sign in with a password' })).toBeVisible()
          await expectSlots(block, FIELD_SLOTS)
        }
      )
    }
  )

  // ─── Signup ───────────────────────────────────────────────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-006: should list signup-01 under shadcn, install it, and draw the sign-up card',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists signup-01 as the mirror of shadcn's signup-01
      await expectMirrorsShadcnBlock('signup-01', 'signup-01')

      // WHEN: it is installed into the back office and placed on /sign-up
      await withInstalledBlock(
        { app: AUTH_APP, slug: 'signup-01', pages: placingPage('signup-01', '/sign-up') },
        async ({ url }) => {
          await page.goto(`${url}/sign-up`)

          // THEN: one card holds "Create an account" and the sign-up form
          const block = page.locator('[data-testid="component-signup-01"]')
          await expect(block.getByRole('heading', { name: 'Create an account' })).toBeVisible()
          await expect(block.getByRole('textbox', { name: /email/i })).toBeVisible()
          await expect(block.locator('input[type="password"]').first()).toBeVisible()
          await expect(block.getByRole('button', { name: 'Create account' })).toBeVisible()
          await expectSlots(block, [...CARD_SLOTS, ...FIELD_SLOTS])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-007: should list signup-02 under shadcn, install it, and draw the form beside its cover',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists signup-02 as the mirror of shadcn's signup-02
      await expectMirrorsShadcnBlock('signup-02', 'signup-02')

      // WHEN: it is installed and placed on /sign-up
      await withInstalledBlock(
        { app: AUTH_APP, slug: 'signup-02', pages: placingPage('signup-02', '/sign-up') },
        async ({ url }) => {
          await page.goto(`${url}/sign-up`)

          // THEN: the bare column holds "Create your account" and the form, with no card
          const block = page.locator('[data-testid="component-signup-02"]')
          await expect(block.getByRole('heading', { name: 'Create your account' })).toBeVisible()
          await expect(block.getByRole('button', { name: 'Create account' })).toBeVisible()
          await expectSlots(block, FIELD_SLOTS)
          await expect(block.locator('[data-slot="card"]')).toHaveCount(0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-008: should list signup-03 under shadcn, install it, and draw the closed notice in its card once sign-up is closed',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists signup-03 as the mirror of shadcn's signup-03
      await expectMirrorsShadcnBlock('signup-03', 'signup-03')

      // WHEN: it is installed into an app whose accounts come by invitation only
      await withInstalledBlock(
        { app: CLOSED_AUTH_APP, slug: 'signup-03', pages: placingPage('signup-03', '/sign-up') },
        async ({ url }) => {
          await page.goto(`${url}/sign-up`)

          // THEN: the card says sign-up is closed, draws no form, and links to sign-in
          const block = page.locator('[data-testid="component-signup-03"]')
          await expect(block.getByText('Sign-up is closed')).toBeVisible()
          await expect(block.getByRole('button', { name: 'Create account' })).toHaveCount(0)
          await expect(block.locator('input[type="password"]')).toHaveCount(0)
          await expect(block.getByRole('link', { name: /sign in/i }).first()).toHaveAttribute(
            'href',
            '/sign-in'
          )
          await expectSlots(block, ['card', 'card-content'])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-009: should list signup-04 under shadcn, install it, and draw the wide card split with its cover',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists signup-04 as the mirror of shadcn's signup-04
      await expectMirrorsShadcnBlock('signup-04', 'signup-04')

      // WHEN: it is installed and placed on /sign-up
      await withInstalledBlock(
        { app: AUTH_APP, slug: 'signup-04', pages: placingPage('signup-04', '/sign-up') },
        async ({ url }) => {
          await page.goto(`${url}/sign-up`)

          // THEN: one card holds the form column and the cover
          const block = page.locator('[data-testid="component-signup-04"]')
          await expect(block.getByRole('heading', { name: 'Create your account' })).toBeVisible()
          await expect(block.getByRole('button', { name: 'Create account' })).toBeVisible()
          await expectSlots(block, ['card', 'card-content', ...FIELD_SLOTS])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-010: should list signup-05 under shadcn, install it, and draw the bare sign-up column',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists signup-05 as the mirror of shadcn's signup-05
      await expectMirrorsShadcnBlock('signup-05', 'signup-05')

      // WHEN: it is installed and placed on /sign-up
      await withInstalledBlock(
        { app: AUTH_APP, slug: 'signup-05', pages: placingPage('signup-05', '/sign-up') },
        async ({ url }) => {
          await page.goto(`${url}/sign-up`)

          // THEN: no card: the app mark, the form and the line back to sign-in
          const block = page.locator('[data-testid="component-signup-05"]')
          await expect(block.getByRole('button', { name: 'Create account' })).toBeVisible()
          await expect(block.getByRole('link', { name: /sign in/i }).first()).toBeVisible()
          await expectSlots(block, FIELD_SLOTS)
          await expect(block.locator('[data-slot="card"]')).toHaveCount(0)
        }
      )
    }
  )

  // ─── Sidebar ──────────────────────────────────────────────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-011: should list sidebar-01 under shadcn, install it, and draw the sections as labelled groups',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists sidebar-01 as the mirror of shadcn's sidebar-01
      await expectMirrorsShadcnBlock('sidebar-01', 'sidebar-01')

      // WHEN: it is installed into the handbook and placed on /docs
      await withInstalledBlock(
        { app: DOCS_APP, slug: 'sidebar-01', pages: placingPage('sidebar-01', '/docs') },
        async ({ url }) => {
          await page.goto(`${url}/docs`)

          // THEN: the sidebar draws "Getting Started" as a group label over its links,
          // and the main region opens with the breadcrumb
          const block = page.locator('[data-testid="component-sidebar-01"]')
          await expect(
            block.locator('[data-slot="sidebar-group-label"]', { hasText: 'Getting Started' })
          ).toBeVisible()
          await expect(block.getByRole('link', { name: 'Installation' })).toBeVisible()
          await expectSlots(block, [...SIDEBAR_SLOTS, 'sidebar-group-label', ...BREADCRUMB_SLOTS])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-012: should list sidebar-03 under shadcn, install it, and draw each section with its pages as a sub-menu',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists sidebar-03 as the mirror of shadcn's sidebar-03
      await expectMirrorsShadcnBlock('sidebar-03', 'sidebar-03')

      // WHEN: it is installed and placed on /docs
      await withInstalledBlock(
        { app: DOCS_APP, slug: 'sidebar-03', pages: placingPage('sidebar-03', '/docs') },
        async ({ url }) => {
          await page.goto(`${url}/docs`)

          // THEN: every section row holds its pages in a sub-menu
          const block = page.locator('[data-testid="component-sidebar-03"]')
          await expectSlots(block, [
            ...SIDEBAR_SLOTS,
            'sidebar-menu-sub',
            'sidebar-menu-sub-item',
            'sidebar-menu-sub-button',
            ...BREADCRUMB_SLOTS,
          ])
        }
      )
    }
  )

  test.fixme(
    // ENGINE GAP (APP-PAGES-SIDEBAR-MENU-001): sidebar-06 lists its sections as sidebar menu items,
    // but each row is the dropdown's own trigger (`dropdown-menu-trigger`), not a
    // `sidebar-menu-button` opening the menu as shadcn's sidebar-06 draws it.
    'CLI-LIBRARY-BLOCKS-SHADCN-013: should list sidebar-06 under shadcn, install it, and draw each section row as a menu button opening its pages',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists sidebar-06 as the mirror of shadcn's sidebar-06
      await expectMirrorsShadcnBlock('sidebar-06', 'sidebar-06')

      // WHEN: it is installed and placed on /docs
      await withInstalledBlock(
        { app: DOCS_APP, slug: 'sidebar-06', pages: placingPage('sidebar-06', '/docs') },
        async ({ url }) => {
          await page.goto(`${url}/docs`)

          // THEN: each section is a sidebar menu button, and the opt-in card sits at the foot
          const block = page.locator('[data-testid="component-sidebar-06"]')
          await expect(
            block.locator('[data-slot="sidebar-menu-button"]', { hasText: 'Getting Started' })
          ).toBeVisible()
          await expect(block.getByRole('link', { name: 'Subscribe' })).toBeVisible()
          await expectSlots(block, [...SIDEBAR_SLOTS, 'card', ...BREADCRUMB_SLOTS])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-014: should list sidebar-10 under shadcn, install it, and draw the sidebar with its badge and the page title',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists sidebar-10 as the mirror of shadcn's sidebar-10
      await expectMirrorsShadcnBlock('sidebar-10', 'sidebar-10')

      // WHEN: it is installed and placed on /docs
      await withInstalledBlock(
        { app: DOCS_APP, slug: 'sidebar-10', pages: placingPage('sidebar-10', '/docs') },
        async ({ url }) => {
          await page.goto(`${url}/docs`)

          // THEN: the menus carry a badge and the header opens with the breadcrumb page
          const block = page.locator('[data-testid="component-sidebar-10"]')
          await expectSlots(block, [
            ...SIDEBAR_SLOTS,
            'sidebar-menu-badge',
            'breadcrumb',
            'breadcrumb-list',
            'breadcrumb-page',
          ])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-015: should list sidebar-13 under shadcn, install it, and open the settings dialog holding the sidebar',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists sidebar-13 as the mirror of shadcn's sidebar-13
      await expectMirrorsShadcnBlock('sidebar-13', 'sidebar-13')

      // WHEN: it is installed, placed on /settings, and its button is pressed
      await withInstalledBlock(
        { app: DOCS_APP, slug: 'sidebar-13', pages: placingPage('sidebar-13', '/settings') },
        async ({ url }) => {
          await page.goto(`${url}/settings`)
          await page.getByRole('button', { name: 'Open Dialog' }).click()

          // THEN: the Settings dialog holds the sidebar of sections beside the panel
          const dialog = page.getByRole('dialog', { name: 'Settings' })
          await expect(dialog).toBeVisible()
          await expect(dialog.getByRole('link', { name: 'Notifications' })).toBeVisible()
          await expectSlots(dialog, [
            'sidebar',
            'sidebar-content',
            'sidebar-group',
            'sidebar-menu',
            'sidebar-menu-item',
            'sidebar-menu-button',
          ])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-016: should list sidebar-16 under shadcn, install it, and draw the sidebar with its sub-menus and user row',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists sidebar-16 as the mirror of shadcn's sidebar-16
      await expectMirrorsShadcnBlock('sidebar-16', 'sidebar-16')

      // WHEN: it is installed and placed on /docs
      await withInstalledBlock(
        { app: DOCS_APP, slug: 'sidebar-16', pages: placingPage('sidebar-16', '/docs') },
        async ({ url }) => {
          await page.goto(`${url}/docs`)

          // THEN: the sidebar carries its sub-menus and the user row's avatar
          const block = page.locator('[data-testid="component-sidebar-16"]')
          await expectSlots(block, [
            ...SIDEBAR_SLOTS,
            'sidebar-menu-sub',
            'sidebar-menu-action',
            'avatar',
            ...BREADCRUMB_SLOTS,
          ])
        }
      )
    }
  )

  // ─── The chart gallery subset ─────────────────────────────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-017: should install chart-area-interactive over the visits and draw the stacked areas under a period selector',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: ten days of visits over the last five months
      // WHEN: chart-area-interactive is installed over them, on a page declaring a period
      await withVisitsChart(
        page,
        { slug: 'chart-area-interactive', title: 'Visitors per day', extra: VISITS_WINDOW },
        async (block) => {
          // THEN: the header holds the period selector, the card draws the
          // chart with a legend naming both stacked figures
          await expect(block.getByRole('navigation', { name: 'Period' })).toBeVisible()
          await expectSlots(block, [...CHART_SLOTS, 'chart-legend'])
          const legend = block.locator('[data-slot="chart-legend"]')
          await expect(legend).toContainText('Desktop')
          await expect(legend).toContainText('Mobile')
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-018: should install chart-bar-default over the visits and draw the visitors summed by month as bars',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: ten days of visits over the last five months
      // WHEN: chart-bar-default is installed over them
      await withVisitsChart(
        page,
        { slug: 'chart-bar-default', title: 'Visitors by month' },
        async (block) => {
          // THEN: the card draws one bar chart with the card's title and line
          await expect(block.getByText('The last six months')).toBeVisible()
          await expectSlots(block, CHART_SLOTS)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-019: should install chart-line-default over the visits and draw the visitors summed by month as a line',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: ten days of visits over the last five months
      // WHEN: chart-line-default is installed over them
      await withVisitsChart(
        page,
        { slug: 'chart-line-default', title: 'Visitors over six months' },
        async (block) => {
          // THEN: the card draws one line chart with the card's title and line
          await expect(block.getByText('The last six months')).toBeVisible()
          await expectSlots(block, CHART_SLOTS)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-020: should install chart-pie-simple over the visits and draw the visitors shared by browser',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: visits from Chrome, Safari and Firefox readers
      // WHEN: chart-pie-simple is installed over them
      await withVisitsChart(
        page,
        { slug: 'chart-pie-simple', title: 'Visitors by browser' },
        async (block) => {
          // THEN: the card draws one pie chart
          await expectSlots(block, CHART_SLOTS)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-021: should install chart-pie-donut over the visits and draw the browser shares as a donut',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: visits from Chrome, Safari and Firefox readers
      // WHEN: chart-pie-donut is installed over them
      await withVisitsChart(
        page,
        { slug: 'chart-pie-donut', title: 'Browser share' },
        async (block) => {
          // THEN: the card draws one donut chart
          await expectSlots(block, CHART_SLOTS)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-022: should install chart-tooltip-default over the visits and read both figures of a day in the chart tooltip',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: two days of visits this week
      // WHEN: chart-tooltip-default is installed over them and the reader points at a bar
      await withVisitsChart(
        page,
        { slug: 'chart-tooltip-default', title: 'Visitors this week' },
        async (block) => {
          await expectSlots(block, CHART_SLOTS)
          const bars = block.locator('[data-slot="chart"] rect[data-bar-key]')
          await expect(bars).not.toHaveCount(0)
          await bars.first().hover()

          // THEN: the chart tooltip names the desktop and the mobile figure of that day
          const tooltip = block.locator('[data-slot="chart-tooltip"]')
          await expect(tooltip).toBeVisible()
          await expect(tooltip).toContainText('Desktop')
          await expect(tooltip).toContainText('Mobile')
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-023: should install chart-scatter over the visits and draw the desktop figure against the mobile one',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: ten days of visits, each with a desktop and a mobile figure
      // WHEN: chart-scatter, the Sovrium block with no shadcn counterpart, is installed over them
      await withVisitsChart(
        page,
        { slug: 'chart-scatter', title: 'Desktop against mobile' },
        async (block) => {
          // THEN: the card draws one scatter chart in the gallery's card parts
          await expectSlots(block, CHART_SLOTS)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-024: should list the six chart mirrors under shadcn by their shadcn ids, and state that chart-scatter has no shadcn counterpart',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the six chart blocks that mirror shadcn/ui's chart gallery
      const mirrors = [
        'chart-area-interactive',
        'chart-bar-default',
        'chart-line-default',
        'chart-pie-simple',
        'chart-pie-donut',
        'chart-tooltip-default',
      ]

      // WHEN: the operator reads the catalogue
      // THEN: each is listed under shadcn and names the shadcn chart it mirrors
      for (const slug of mirrors) {
        await expectMirrorsShadcnBlock(slug, slug)
      }

      // AND: chart-scatter is not listed under shadcn, and says it mirrors none
      const listed = await captureCliCommand('library', ['list', '--category', 'shadcn'])
      expect(listed.stdout).not.toContain('block/chart-scatter')
      expect(listed.stdout).toContain('block/chart-bar-default')
      const shown = await captureCliCommand('library', [
        'show',
        'block/chart-scatter',
        '--format',
        'json',
      ])
      const scatter = JSON.parse(shown.stdout) as { shadcnBlock?: string | null }
      expect(scatter.shadcnBlock).toBeNull()
    }
  )

  // ─── Installing by shadcn's own id ────────────────────────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-025: should install a mirrored block by the bare shadcn id, as npx shadcn add does',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the bindery's back office, with no sign-in screen yet
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-shadcn-bare-id-'))
      try {
        await writeFile(join(dir, 'app.yaml'), AUTH_APP, 'utf-8')

        // WHEN: the operator types the id shadcn/ui's own command takes
        const installed = await captureCliCommand('library', ['add', 'login-03'], { cwd: dir })

        // THEN: the block installs exactly as `block/login-03` would, and validates
        expect(installed.exitCode, installed.stderr).toBe(0)
        const app = await readFile(join(dir, 'app.yaml'), 'utf-8')
        expect(app).toContain('$ref: ./library/block/login-03.yaml')
        await appendFile(join(dir, 'app.yaml'), placingPage('login-03', '/sign-in'), 'utf-8')
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode, validation.stderr).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  // ─── Sovrium-only blocks beside the mirrors ───────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-026: should install the item block, state it has no shadcn counterpart, and draw a row of item parts',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue states item has no shadcn/ui block counterpart
      const shown = await captureCliCommand('library', ['show', 'block/item', '--format', 'json'])
      expect(shown.exitCode, shown.stderr).toBe(0)
      expect((JSON.parse(shown.stdout) as { shadcnBlock?: string | null }).shadcnBlock).toBeNull()

      // WHEN: it is installed into the handbook and placed on /team
      await withInstalledBlock(
        { app: DOCS_APP, slug: 'item', pages: placingPage('item', '/team') },
        async ({ url }) => {
          await page.goto(`${url}/team`)

          // THEN: the page draws shadcn's item parts
          await expectSlots(page.locator('[data-testid="component-item"]'), ['item'])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-027: should install the empty block, state it has no shadcn counterpart, and draw the empty state parts',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue states empty has no shadcn/ui block counterpart
      const shown = await captureCliCommand('library', ['show', 'block/empty', '--format', 'json'])
      expect(shown.exitCode, shown.stderr).toBe(0)
      expect((JSON.parse(shown.stdout) as { shadcnBlock?: string | null }).shadcnBlock).toBeNull()

      // WHEN: it is installed into the handbook and placed on /projects
      await withInstalledBlock(
        { app: DOCS_APP, slug: 'empty', pages: placingPage('empty', '/projects') },
        async ({ url }) => {
          await page.goto(`${url}/projects`)

          // THEN: the page draws shadcn's empty parts: the header, its title and its line
          await expectSlots(page.locator('[data-testid="component-empty"]'), [
            'empty',
            'empty-header',
            'empty-title',
            'empty-description',
          ])
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-028: should list table-static under console, state it has no shadcn counterpart, and draw a static table',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists table-static as a console block with no shadcn counterpart
      const shown = await captureCliCommand('library', [
        'show',
        'block/table-static',
        '--format',
        'json',
      ])
      expect(shown.exitCode, shown.stderr).toBe(0)
      const entry = JSON.parse(shown.stdout) as { shadcnBlock?: string | null; category?: string }
      expect(entry.shadcnBlock).toBeNull()
      expect(entry.category).toBe('console')

      // WHEN: it is installed into the handbook and placed on /reference
      await withInstalledBlock(
        { app: DOCS_APP, slug: 'table-static', pages: placingPage('table-static', '/reference') },
        async ({ url }) => {
          await page.goto(`${url}/reference`)

          // THEN: the page draws shadcn's table parts: header, rows and cells
          await expectSlots(page.locator('[data-testid="component-table-static"]'), [
            'table',
            'table-header',
            'table-row',
            'table-cell',
          ])
        }
      )
    }
  )

  // ─── Sidebar with a file tree ─────────────────────────────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-029: should list sidebar-11 under shadcn, install it with its files table, and draw the changes over a file tree that opens with the arrow keys',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists sidebar-11 as the mirror of shadcn's sidebar-11
      await expectMirrorsShadcnBlock('sidebar-11', 'sidebar-11')

      // WHEN: it is installed over the repository's `files` table, the files are
      // seeded three levels deep, and /code is opened
      await withInstalledBlock(
        {
          app: FILES_APP,
          slug: 'sidebar-11',
          pages: placingPage('sidebar-11', '/code'),
          seed: { files: FILES_SEED },
        },
        async ({ url }) => {
          await signUpOn(page, url)
          await page.goto(`${url}/code`)
          const block = page.locator('[data-testid="component-sidebar-11"]')

          // THEN: the Changes group lists the three changed files, each with its
          // file icon and the letter its version control gives it
          const changes = block.locator('[data-slot="sidebar-group"]').filter({
            has: page.locator('[data-slot="sidebar-group-label"]', { hasText: 'Changes' }),
          })
          const rows = changes.locator('[data-slot="sidebar-menu-item"]')
          await expect(rows).toHaveCount(3)
          await expect(rows.nth(0)).toContainText('README.md')
          await expect(rows.nth(1)).toContainText('api/hello/route.ts')
          await expect(rows.nth(2)).toContainText('app/layout.tsx')
          await expect(changes.locator('[data-slot="sidebar-menu-badge"]')).toHaveText([
            'M',
            'U',
            'M',
          ])
          for (const row of await rows.all()) {
            await expect(
              row.locator('[data-slot="sidebar-menu-button"] svg').first()
            ).toBeAttached()
          }

          // AND: the Files group draws the files table as a tree: the three folders
          // are its roots, and the first level is open on what they hold
          await expect(block.getByText('Files', { exact: true })).toBeVisible()
          const tree = block.getByRole('tree')
          await expect(tree.locator('[role="treeitem"][aria-level="1"]')).toHaveCount(3)
          const ui = tree.getByRole('treeitem', { name: /^ui/ })
          await expect(ui).toHaveAttribute('aria-level', '2')
          await expect(ui).toHaveAttribute('aria-expanded', 'false')
          await expect(tree.getByRole('treeitem', { name: /^layout\.tsx/ })).toBeVisible()
          await expect(tree.getByRole('treeitem', { name: /^button\.tsx/ })).toBeHidden()

          // AND: the block composes the tree component's own parts
          await expect(tree).toHaveAttribute('data-slot', 'tree')
          await expectSlots(tree, ['tree', 'tree-item', 'tree-item-button'])

          // WHEN: the reader focuses the closed `ui` folder and presses ArrowRight
          await ui.focus()
          await page.keyboard.press('ArrowRight')

          // THEN: `ui` opens on `button.tsx`, at the third level
          await expect(ui).toHaveAttribute('aria-expanded', 'true')
          const button = tree.getByRole('treeitem', { name: /^button\.tsx/ })
          await expect(button).toBeVisible()
          await expect(button).toHaveAttribute('aria-level', '3')

          // AND: the frame is shadcn's sidebar, and the inset opens with the breadcrumb
          await expectSlots(block, [...SIDEBAR_SLOTS, 'sidebar-group-label', ...BREADCRUMB_SLOTS])
        }
      )
    }
  )

  // ─── Console blocks with no shadcn counterpart ────────────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-030: should list page-header under console, state it has no shadcn counterpart, and draw the h1 and its sentence, the h1 staying the heading when kept for screen readers only',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists page-header as a console block with no shadcn counterpart
      await expectConsoleBlockWithoutCounterpart('page-header')

      // WHEN: it is installed into the handbook with its defaults and placed on /invoices
      await withInstalledBlock(
        { app: DOCS_APP, slug: 'page-header', pages: placingPage('page-header', '/invoices') },
        async ({ url }) => {
          await page.goto(`${url}/invoices`)
          const block = page.locator('[data-testid="component-page-header"]')

          // THEN: the page's one h1 names it, and the sentence under it says what it is for
          const heading = page.getByRole('heading', { level: 1 })
          await expect(heading).toHaveCount(1)
          await expect(heading).toHaveText('Invoices')
          await expect(heading).toBeVisible()
          const sentence = block.getByText('Every invoice sent this year, newest first.', {
            exact: true,
          })
          await expect(sentence).toBeVisible()
          const headingBox = await heading.boundingBox()
          const sentenceBox = await sentence.boundingBox()
          expect(headingBox?.y ?? 0).toBeLessThan(sentenceBox?.y ?? 0)
        }
      )

      // WHEN: it is installed again with its title kept for screen readers only
      await withInstalledBlock(
        {
          app: DOCS_APP,
          slug: 'page-header',
          sets: ['titleVisibility=sr-only'],
          pages: placingPage('page-header', '/invoices'),
        },
        async ({ url }) => {
          await page.goto(`${url}/invoices`)
          const block = page.locator('[data-testid="component-page-header"]')

          // THEN: the h1 is still the page's heading by role, named by the title
          const heading = page.getByRole('heading', { level: 1, name: 'Invoices' })
          await expect(heading).toHaveCount(1)

          // AND: it is clipped to sr-only, so nothing of it is drawn
          await expect(heading).toHaveClass(/(^|\s)sr-only(\s|$)/)
          await expect(heading).toHaveCSS('position', 'absolute')
          await expect(heading).toHaveCSS('width', '1px')
          await expect(heading).toHaveCSS('height', '1px')

          // AND: the sentence is still drawn
          await expect(
            block.getByText('Every invoice sent this year, newest first.', { exact: true })
          ).toBeVisible()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-031: should list tabs-line under console, state it has no shadcn counterpart, and draw a line tab list that switches panels',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists tabs-line as a console block with no shadcn counterpart
      await expectConsoleBlockWithoutCounterpart('tabs-line')

      // WHEN: it is installed into the handbook and placed on /workshop
      await withInstalledBlock(
        { app: DOCS_APP, slug: 'tabs-line', pages: placingPage('tabs-line', '/workshop') },
        async ({ url }) => {
          await page.goto(`${url}/workshop`)

          // THEN: the page draws one tab list in shadcn's line variant, naming three sections
          const list = page.getByRole('tablist', { name: 'Sections' })
          await expect(list).toBeVisible()
          await expect(list).toHaveAttribute('data-slot', 'tabs-list')
          await expect(list).toHaveAttribute('data-variant', 'line')
          await expect(list.getByRole('tab')).toHaveText(['Overview', 'Activity', 'Settings'])

          // AND: the first section is open
          const overview = page.getByRole('tab', { name: 'Overview' })
          await expect(overview).toHaveAttribute('aria-selected', 'true')
          await expect(page.getByText('[What this page is about, at a glance.]')).toBeVisible()

          // WHEN: the reader picks the Activity tab
          await page.getByRole('tab', { name: 'Activity' }).click()

          // THEN: the Activity panel replaces the Overview panel
          await expect(page.getByRole('tab', { name: 'Activity' })).toHaveAttribute(
            'aria-selected',
            'true'
          )
          await expect(page.getByText('[What happened, newest first.]')).toBeVisible()
          await expect(page.getByText('[What this page is about, at a glance.]')).toBeHidden()

          // WHEN: the reader presses ArrowRight from the Activity tab
          await page.keyboard.press('ArrowRight')

          // THEN: focus moves to the Settings tab
          await expect(page.getByRole('tab', { name: 'Settings' })).toBeFocused()
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-032: should list kit-specimen-frame under console, state it has no shadcn counterpart, and draw the mono label over the bordered frame holding the button',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists kit-specimen-frame as a console block with no shadcn counterpart
      await expectConsoleBlockWithoutCounterpart('kit-specimen-frame')

      // WHEN: it is installed into the handbook and placed on /buttons
      await withInstalledBlock(
        {
          app: DOCS_APP,
          slug: 'kit-specimen-frame',
          pages: placingPage('kit-specimen-frame', '/buttons'),
        },
        async ({ url }) => {
          await page.goto(`${url}/buttons`)
          const block = page.locator('[data-testid="component-kit-specimen-frame"]')

          // THEN: the config line that makes the drawing is shown in a monospace face
          const label = block.getByText('variant: outline', { exact: true })
          await expect(label).toBeVisible()
          await expect(label).toHaveCSS('font-family', /mono/i)

          // AND: a bordered frame holds the outline button
          const button = block.getByRole('button', { name: 'Button' })
          await expect(button).toBeVisible()
          // an outline button, as base-nova's buttonVariants draws it: a 1px
          // border in the border colour over the page background
          // (`border-border bg-background`; `bg-input/30` in the dark scheme)
          await expect(button).toHaveAttribute('data-variant', 'outline')
          await expect(button).toHaveCSS('border-top-width', '1px')
          await expectTokenBound(button, 'border-top-color', OUTLINE_BORDER)
          await expectTokenBound(button, 'background-color', OUTLINE_GROUND)
          const frame = block
            .locator(':scope > div')
            .filter({ has: page.getByRole('button', { name: 'Button' }) })
          await expect(frame).toHaveCount(1)
          await expect(frame).toHaveCSS('border-top-style', 'solid')
          await expect(frame).toHaveCSS('border-top-width', '1px')

          // AND: the label sits over the frame, not inside it
          await expect(frame.getByText('variant: outline')).toHaveCount(0)
          const labelBox = await label.boundingBox()
          const frameBox = await frame.boundingBox()
          expect((labelBox?.y ?? 0) + (labelBox?.height ?? 0)).toBeLessThanOrEqual(frameBox?.y ?? 0)
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-033: should list questionnaire under console, state it has no shadcn counterpart, install its form beside it, and save the three answers as one record once the last screen is sent',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists questionnaire as a console block with no shadcn counterpart
      await expectConsoleBlockWithoutCounterpart('questionnaire')

      // WHEN: it is installed into the intake back office and placed on /intake
      await withInstalledBlock(
        { app: INTAKE_APP, slug: 'questionnaire', pages: placingPage('questionnaire', '/intake') },
        async ({ url }) => {
          await signUpOn(page, url)
          await page.goto(`${url}/intake`)

          // THEN: the first screen asks one question, with a count of how many remain
          // (the questionnaire is an island: wait on the question, not the skeleton)
          await expect(page.getByText('Question 1 of 3')).toBeVisible()
          const first = page.getByRole('group', { name: '[How many people will use it?]' })
          await expect(first).toBeVisible()
          await expect(page.getByText('[What do you want to do first?]')).toBeHidden()

          // WHEN: the reader picks "6 to 20"
          await first.getByRole('radio', { name: '[6 to 20]' }).click()

          // THEN: the questionnaire moves on to the second question by itself
          await expect(page.getByText('Question 2 of 3')).toBeVisible()
          const second = page.getByRole('group', { name: '[What do you want to do first?]' })
          await expect(second).toBeVisible()

          // WHEN: the reader picks "Plan projects"
          await second.getByRole('radio', { name: '[Plan projects]' }).click()

          // THEN: the last screen asks for an optional note, offering Previous, Skip and the send button
          await expect(page.getByText('Question 3 of 3')).toBeVisible()
          const note = page.getByRole('textbox', { name: '[Note]' })
          await expect(note).toBeVisible()
          await expect(page.getByRole('button', { name: 'Previous' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible()
          const send = page.getByRole('button', { name: 'Send answers' })
          await expect(send).toBeVisible()

          // AND: nothing is saved before the last screen is sent
          expect(await intakeAnswers(page, url)).toHaveLength(0)

          // WHEN: the reader types a note and sends the answers
          await note.fill('We start in January')
          await send.click()

          // THEN: the questionnaire is replaced by a line saying the answers were sent
          await expect(
            page.getByRole('status').filter({ hasText: 'Your answers were sent.' })
          ).toBeVisible()
          await expect(page.getByText('Question 3 of 3')).toHaveCount(0)

          // AND: the three answers are saved as ONE record of the table, under the form's fields
          const answers = await intakeAnswers(page, url)
          expect(answers).toHaveLength(1)
          expect(answers[0]).toMatchObject({
            team_size: '6-20',
            main_goal: 'plan-projects',
            note: 'We start in January',
          })
        }
      )
    }
  )

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-034: should list sidebar-09 under shadcn, install it, and fold the mail pane away while the folder rail stays',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the catalogue lists sidebar-09 as the mirror of shadcn's sidebar-09
      await expectMirrorsShadcnBlock('sidebar-09', 'sidebar-09')

      // WHEN: it is installed and placed on /mail
      await withInstalledBlock(
        { app: DOCS_APP, slug: 'sidebar-09', pages: placingPage('sidebar-09', '/mail') },
        async ({ url }) => {
          await page.goto(`${url}/mail`)

          // THEN: the rail lists the five folders, Inbox marked as the open one
          // (each folder sits in a tooltip island: wait on the links, not the SSR)
          const block = page.locator('[data-testid="component-sidebar-09"]')
          const folders = block.getByRole('navigation', { name: 'Folders' })
          for (const folder of ['Inbox', 'Drafts', 'Sent', 'Junk', 'Trash']) {
            await expect(folders.getByRole('link', { name: folder })).toBeVisible()
          }
          await expect(folders.getByRole('link', { name: 'Inbox' })).toHaveAttribute(
            'aria-current',
            'page'
          )

          // AND: the pane beside it lists the open folder's mails
          const firstMail = block.getByRole('link', { name: /^Meeting Tomorrow/ })
          await expect(firstMail).toBeVisible()
          await expect(firstMail).toBeInViewport()
          await expect(firstMail).toContainText('William Smith')
          await expect(firstMail).toContainText('09:34 AM')
          await expect(block.getByPlaceholder('Type to search...')).toBeVisible()

          // WHEN: the reader folds the sidebar with its trigger
          const trigger = block.getByRole('button', { name: 'Toggle sidebar' })
          await trigger.click()
          await expect(trigger).toHaveAttribute('aria-expanded', 'false')

          // THEN: the sidebar narrows to the rail, clipping the mail pane out of view,
          // and the five folders stay in the rail
          await expect(firstMail).not.toBeInViewport()
          for (const folder of ['Inbox', 'Drafts', 'Sent', 'Junk', 'Trash']) {
            await expect(folders.getByRole('link', { name: folder })).toBeInViewport()
          }
        }
      )
    }
  )

  // ─── @regression ──────────────────────────────────────────────────────────

  test(
    'CLI-LIBRARY-BLOCKS-SHADCN-REGRESSION: a developer builds sign-in, sign-up, app-frame and analytics pages from the mirrored shadcn blocks',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      const AUTH_WITH_LINKS = AUTH_APP.replace(
        '    - type: emailAndPassword\n',
        '    - type: emailAndPassword\n    - type: magicLink\n'
      )

      await test.step('CLI-LIBRARY-BLOCKS-SHADCN-024: the chart mirrors name their shadcn ids', async () => {
        for (const slug of [
          'chart-area-interactive',
          'chart-bar-default',
          'chart-line-default',
          'chart-pie-simple',
          'chart-pie-donut',
          'chart-tooltip-default',
        ]) {
          await expectMirrorsShadcnBlock(slug, slug)
        }
        const shown = await captureCliCommand('library', [
          'show',
          'block/chart-scatter',
          '--format',
          'json',
        ])
        expect((JSON.parse(shown.stdout) as { shadcnBlock?: string | null }).shadcnBlock).toBeNull()
      })

      await test.step('CLI-LIBRARY-BLOCKS-SHADCN-025: login-03 installs by its bare id', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-shadcn-bare-id-'))
        try {
          await writeFile(join(dir, 'app.yaml'), AUTH_APP, 'utf-8')
          const installed = await captureCliCommand('library', ['add', 'login-03'], { cwd: dir })
          expect(installed.exitCode, installed.stderr).toBe(0)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await withInstalledBlocks(
        AUTH_WITH_LINKS,
        [
          { slug: 'login-01', path: '/login-01' },
          { slug: 'login-02', path: '/login-02' },
          { slug: 'login-03', path: '/login-03' },
          { slug: 'login-04', path: '/login-04' },
          { slug: 'login-05', path: '/login-05' },
          { slug: 'signup-01', path: '/signup-01' },
          { slug: 'signup-02', path: '/signup-02' },
          { slug: 'signup-04', path: '/signup-04' },
          { slug: 'signup-05', path: '/signup-05' },
        ],
        async ({ url }) => {
          const opened = async (slug: string) => {
            await page.goto(`${url}/${slug}`)
            return page.locator(`[data-testid="component-${slug}"]`)
          }

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-001: login-01', async () => {
            await expectMirrorsShadcnBlock('login-01', 'login-01')
            const block = await opened('login-01')
            await expect(block.getByText('Sign in to your account')).toBeVisible()
            await expectSlots(block, [...CARD_SLOTS, ...FIELD_SLOTS])
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-002: login-02', async () => {
            await expectMirrorsShadcnBlock('login-02', 'login-02')
            const block = await opened('login-02')
            await expect(block.getByRole('button', { name: 'Sign in' })).toBeVisible()
            await expectSlots(block, FIELD_SLOTS)
            await expect(block.locator('[data-slot="card"]')).toHaveCount(0)
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-003: login-03', async () => {
            await expectMirrorsShadcnBlock('login-03', 'login-03')
            const block = await opened('login-03')
            await expect(block.getByText('Welcome back')).toBeVisible()
            await expectSlots(block, [...CARD_SLOTS, ...FIELD_SLOTS])
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-004: login-04', async () => {
            await expectMirrorsShadcnBlock('login-04', 'login-04')
            const block = await opened('login-04')
            await expect(block.locator('input[type="password"]')).toBeVisible()
            await expectSlots(block, ['card', 'card-content', ...FIELD_SLOTS])
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-005: login-05', async () => {
            await expectMirrorsShadcnBlock('login-05', 'login-05')
            const block = await opened('login-05')
            await expect(block.getByRole('button', { name: 'Send me a link' })).toBeVisible()
            await expect(block.locator('input[type="password"]')).toHaveCount(0)
            await expectSlots(block, FIELD_SLOTS)
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-006: signup-01', async () => {
            await expectMirrorsShadcnBlock('signup-01', 'signup-01')
            const block = await opened('signup-01')
            await expect(block.getByRole('heading', { name: 'Create an account' })).toBeVisible()
            await expectSlots(block, [...CARD_SLOTS, ...FIELD_SLOTS])
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-007: signup-02', async () => {
            await expectMirrorsShadcnBlock('signup-02', 'signup-02')
            const block = await opened('signup-02')
            await expect(block.getByRole('button', { name: 'Create account' })).toBeVisible()
            await expectSlots(block, FIELD_SLOTS)
            await expect(block.locator('[data-slot="card"]')).toHaveCount(0)
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-009: signup-04', async () => {
            await expectMirrorsShadcnBlock('signup-04', 'signup-04')
            const block = await opened('signup-04')
            await expect(block.getByRole('button', { name: 'Create account' })).toBeVisible()
            await expectSlots(block, ['card', 'card-content', ...FIELD_SLOTS])
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-010: signup-05', async () => {
            await expectMirrorsShadcnBlock('signup-05', 'signup-05')
            const block = await opened('signup-05')
            await expect(block.getByRole('button', { name: 'Create account' })).toBeVisible()
            await expectSlots(block, FIELD_SLOTS)
          })
        }
      )

      await withInstalledBlocks(
        CLOSED_AUTH_APP,
        [{ slug: 'signup-03', path: '/sign-up' }],
        async ({ url }) => {
          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-008: signup-03 once sign-up is closed', async () => {
            await expectMirrorsShadcnBlock('signup-03', 'signup-03')
            await page.goto(`${url}/sign-up`)
            const block = page.locator('[data-testid="component-signup-03"]')
            await expect(block.getByText('Sign-up is closed')).toBeVisible()
            await expect(block.getByRole('button', { name: 'Create account' })).toHaveCount(0)
            await expectSlots(block, ['card', 'card-content'])
          })
        }
      )

      await withInstalledBlocks(
        DOCS_APP,
        [
          { slug: 'sidebar-01', path: '/sidebar-01' },
          { slug: 'sidebar-03', path: '/sidebar-03' },
          { slug: 'sidebar-10', path: '/sidebar-10' },
          { slug: 'sidebar-13', path: '/sidebar-13' },
          { slug: 'sidebar-16', path: '/sidebar-16' },
          { slug: 'sidebar-09', path: '/sidebar-09' },
          { slug: 'item', path: '/team' },
          { slug: 'empty', path: '/projects' },
          { slug: 'table-static', path: '/reference' },
        ],
        async ({ url }) => {
          const opened = async (slug: string) => {
            await page.goto(`${url}/${slug}`)
            return page.locator(`[data-testid="component-${slug}"]`)
          }

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-011: sidebar-01', async () => {
            await expectMirrorsShadcnBlock('sidebar-01', 'sidebar-01')
            const block = await opened('sidebar-01')
            await expectSlots(block, [...SIDEBAR_SLOTS, 'sidebar-group-label', ...BREADCRUMB_SLOTS])
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-012: sidebar-03', async () => {
            await expectMirrorsShadcnBlock('sidebar-03', 'sidebar-03')
            const block = await opened('sidebar-03')
            await expectSlots(block, [...SIDEBAR_SLOTS, 'sidebar-menu-sub', ...BREADCRUMB_SLOTS])
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-014: sidebar-10', async () => {
            await expectMirrorsShadcnBlock('sidebar-10', 'sidebar-10')
            const block = await opened('sidebar-10')
            await expectSlots(block, [...SIDEBAR_SLOTS, 'sidebar-menu-badge'])
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-015: sidebar-13', async () => {
            await expectMirrorsShadcnBlock('sidebar-13', 'sidebar-13')
            await opened('sidebar-13')
            await page.getByRole('button', { name: 'Open Dialog' }).click()
            const dialog = page.getByRole('dialog', { name: 'Settings' })
            await expect(dialog.getByRole('link', { name: 'Notifications' })).toBeVisible()
            await expectSlots(dialog, ['sidebar', 'sidebar-menu', 'sidebar-menu-button'])
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-016: sidebar-16', async () => {
            await expectMirrorsShadcnBlock('sidebar-16', 'sidebar-16')
            const block = await opened('sidebar-16')
            await expectSlots(block, [...SIDEBAR_SLOTS, 'sidebar-menu-sub', 'avatar'])
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-034: sidebar-09 folds to its rail', async () => {
            await expectMirrorsShadcnBlock('sidebar-09', 'sidebar-09')
            const block = await opened('sidebar-09')
            const folders = block.getByRole('navigation', { name: 'Folders' })
            const firstMail = block.getByRole('link', { name: /^Meeting Tomorrow/ })
            await expect(folders.getByRole('link', { name: 'Inbox' })).toBeVisible()
            await expect(firstMail).toBeInViewport()
            await block.getByRole('button', { name: 'Toggle sidebar' }).click()
            await expect(firstMail).not.toBeInViewport()
            await expect(folders.getByRole('link', { name: 'Trash' })).toBeInViewport()
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-026: item', async () => {
            const shown = await captureCliCommand('library', [
              'show',
              'block/item',
              '--format',
              'json',
            ])
            expect(
              (JSON.parse(shown.stdout) as { shadcnBlock?: string | null }).shadcnBlock
            ).toBeNull()
            await page.goto(`${url}/team`)
            await expectSlots(page.locator('[data-testid="component-item"]'), ['item'])
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-027: empty', async () => {
            const shown = await captureCliCommand('library', [
              'show',
              'block/empty',
              '--format',
              'json',
            ])
            expect(
              (JSON.parse(shown.stdout) as { shadcnBlock?: string | null }).shadcnBlock
            ).toBeNull()
            await page.goto(`${url}/projects`)
            await expectSlots(page.locator('[data-testid="component-empty"]'), [
              'empty',
              'empty-header',
              'empty-title',
              'empty-description',
            ])
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-028: table-static', async () => {
            const shown = await captureCliCommand('library', [
              'show',
              'block/table-static',
              '--format',
              'json',
            ])
            const entry = JSON.parse(shown.stdout) as {
              shadcnBlock?: string | null
              category?: string
            }
            expect(entry.shadcnBlock).toBeNull()
            expect(entry.category).toBe('console')
            await page.goto(`${url}/reference`)
            await expectSlots(page.locator('[data-testid="component-table-static"]'), [
              'table',
              'table-header',
              'table-row',
              'table-cell',
            ])
          })
        }
      )

      await test.step('CLI-LIBRARY-BLOCKS-SHADCN-029: sidebar-11 opens its file tree', async () => {
        await expectMirrorsShadcnBlock('sidebar-11', 'sidebar-11')
        await withInstalledBlocks(
          FILES_APP,
          [{ slug: 'sidebar-11', path: '/code' }],
          async ({ url }) => {
            await signUpOn(page, url)
            await page.goto(`${url}/code`)
            const block = page.locator('[data-testid="component-sidebar-11"]')
            await expect(block.locator('[data-slot="sidebar-menu-badge"]')).toHaveText([
              'M',
              'U',
              'M',
            ])
            const tree = block.getByRole('tree')
            await expect(tree.locator('[role="treeitem"][aria-level="1"]')).toHaveCount(3)
            const ui = tree.getByRole('treeitem', { name: /^ui/ })
            await ui.focus()
            await page.keyboard.press('ArrowRight')
            await expect(tree.getByRole('treeitem', { name: /^button\.tsx/ })).toHaveAttribute(
              'aria-level',
              '3'
            )
            await expectSlots(block, [...SIDEBAR_SLOTS, 'tree', 'tree-item', 'tree-item-button'])
          },
          { files: FILES_SEED }
        )
      })

      await withInstalledBlocks(
        DOCS_APP,
        [
          { slug: 'page-header', path: '/invoices', sets: ['titleVisibility=sr-only'] },
          { slug: 'tabs-line', path: '/workshop' },
          { slug: 'kit-specimen-frame', path: '/buttons' },
        ],
        async ({ url }) => {
          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-030: page-header', async () => {
            await expectConsoleBlockWithoutCounterpart('page-header')
            await page.goto(`${url}/invoices`)
            const heading = page.getByRole('heading', { level: 1, name: 'Invoices' })
            await expect(heading).toHaveCount(1)
            await expect(heading).toHaveClass(/(^|\s)sr-only(\s|$)/)
            await expect(heading).toHaveCSS('width', '1px')
            await expect(
              page
                .locator('[data-testid="component-page-header"]')
                .getByText('Every invoice sent this year, newest first.', { exact: true })
            ).toBeVisible()
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-031: tabs-line', async () => {
            await expectConsoleBlockWithoutCounterpart('tabs-line')
            await page.goto(`${url}/workshop`)
            const list = page.getByRole('tablist', { name: 'Sections' })
            await expect(list).toHaveAttribute('data-variant', 'line')
            await page.getByRole('tab', { name: 'Activity' }).click()
            await expect(page.getByText('[What happened, newest first.]')).toBeVisible()
            await expect(page.getByText('[What this page is about, at a glance.]')).toBeHidden()
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-032: kit-specimen-frame', async () => {
            await expectConsoleBlockWithoutCounterpart('kit-specimen-frame')
            await page.goto(`${url}/buttons`)
            const block = page.locator('[data-testid="component-kit-specimen-frame"]')
            await expect(block.getByText('variant: outline', { exact: true })).toHaveCSS(
              'font-family',
              /mono/i
            )
            const button = block.getByRole('button', { name: 'Button' })
            await expect(button).toHaveCSS('border-top-width', '1px')
            await expectTokenBound(button, 'background-color', OUTLINE_GROUND)
            await expect(
              block
                .locator(':scope > div')
                .filter({ has: page.getByRole('button', { name: 'Button' }) })
            ).toHaveCSS('border-top-width', '1px')
          })
        }
      )

      await withInstalledBlocks(
        INTAKE_APP,
        [{ slug: 'questionnaire', path: '/intake' }],
        async ({ url }) => {
          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-033: questionnaire', async () => {
            await expectConsoleBlockWithoutCounterpart('questionnaire')
            await signUpOn(page, url)
            await page.goto(`${url}/intake`)
            await expect(page.getByText('Question 1 of 3')).toBeVisible()
            await page.getByRole('radio', { name: '[6 to 20]' }).click()
            await expect(page.getByText('Question 2 of 3')).toBeVisible()
            await page.getByRole('radio', { name: '[Plan projects]' }).click()
            await expect(page.getByText('Question 3 of 3')).toBeVisible()
            await page.getByRole('textbox', { name: '[Note]' }).fill('We start in January')
            await page.getByRole('button', { name: 'Send answers' }).click()
            await expect(
              page.getByRole('status').filter({ hasText: 'Your answers were sent.' })
            ).toBeVisible()
            const answers = await intakeAnswers(page, url)
            expect(answers).toHaveLength(1)
            expect(answers[0]).toMatchObject({
              team_size: '6-20',
              main_goal: 'plan-projects',
              note: 'We start in January',
            })
          })
        }
      )

      const CHARTS: readonly PlacedBlock[] = [
        {
          slug: 'chart-area-interactive',
          path: '/area',
          sets: ['title=Visitors per day'],
          extra: VISITS_WINDOW,
        },
        { slug: 'chart-bar-default', path: '/bar', sets: ['title=Visitors by month'] },
        { slug: 'chart-line-default', path: '/line', sets: ['title=Visitors over six months'] },
        { slug: 'chart-pie-simple', path: '/pie', sets: ['title=Visitors by browser'] },
        { slug: 'chart-pie-donut', path: '/donut', sets: ['title=Browser share'] },
        { slug: 'chart-tooltip-default', path: '/tooltip', sets: ['title=Visitors this week'] },
        { slug: 'chart-scatter', path: '/scatter', sets: ['title=Desktop against mobile'] },
      ]
      await withInstalledBlocks(
        VISITS_APP,
        CHARTS,
        async ({ url }) => {
          await signUpOn(page, url)
          const charted = async (path: string, slug: string, title: string) => {
            await page.goto(`${url}${path}`)
            const block = page.locator(`[data-testid="component-${slug}"]`)
            await expect(block.getByText(title, { exact: true })).toBeVisible()
            await expect(block.locator('[data-slot="chart"] svg').first()).toBeVisible()
            await expectSlots(block, CHART_SLOTS)
            return block
          }

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-017: chart-area-interactive', async () => {
            const block = await charted('/area', 'chart-area-interactive', 'Visitors per day')
            await expect(block.getByRole('navigation', { name: 'Period' })).toBeVisible()
            await expect(block.locator('[data-slot="chart-legend"]')).toContainText('Mobile')
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-018: chart-bar-default', async () => {
            await charted('/bar', 'chart-bar-default', 'Visitors by month')
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-019: chart-line-default', async () => {
            await charted('/line', 'chart-line-default', 'Visitors over six months')
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-020: chart-pie-simple', async () => {
            await charted('/pie', 'chart-pie-simple', 'Visitors by browser')
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-021: chart-pie-donut', async () => {
            await charted('/donut', 'chart-pie-donut', 'Browser share')
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-022: the stacked bars answer a hover', async () => {
            const block = await charted('/tooltip', 'chart-tooltip-default', 'Visitors this week')
            await block.locator('[data-slot="chart"] rect[data-bar-key]').first().hover()
            const tooltip = block.locator('[data-slot="chart-tooltip"]')
            await expect(tooltip).toContainText('Desktop')
            await expect(tooltip).toContainText('Mobile')
          })

          await test.step('CLI-LIBRARY-BLOCKS-SHADCN-023: chart-scatter', async () => {
            await charted('/scatter', 'chart-scatter', 'Desktop against mobile')
          })
        },
        { visits: visitsSeed() }
      )
    }
  )

  // REGRESSION-SPLIT: red-rollup CLI-LIBRARY-BLOCKS-SHADCN-013 — sidebar-06's section rows need a dropdown-menu trigger that can be a sidebar menu button (an engine capability, US-PAGES-COMPONENTS-NAVIGATION-SIDEBAR-MENU-TRIGGER); folds into CLI-LIBRARY-BLOCKS-SHADCN-REGRESSION once its criterion is green
  test.fixme(
    'CLI-LIBRARY-BLOCKS-SHADCN-PENDING-REGRESSION: a developer installs sidebar-06 beside the shipped mirrors',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('CLI-LIBRARY-BLOCKS-SHADCN-013: sidebar-06 rows are sidebar menu buttons', async () => {
        await expectMirrorsShadcnBlock('sidebar-06', 'sidebar-06')
        await withInstalledBlocks(
          DOCS_APP,
          [{ slug: 'sidebar-06', path: '/docs' }],
          async ({ url }) => {
            await page.goto(`${url}/docs`)
            const block = page.locator('[data-testid="component-sidebar-06"]')
            await expect(
              block.locator('[data-slot="sidebar-menu-button"]', { hasText: 'Getting Started' })
            ).toBeVisible()
            await expectSlots(block, [...SIDEBAR_SLOTS, 'card'])
          }
        )
      })
    }
  )
})
