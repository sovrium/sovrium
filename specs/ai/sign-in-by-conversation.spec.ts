/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { readAppText } from '@/specs/helpers/app-layout'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for sign-in made and found by conversation
 *
 * Source: docs/user-stories/as-business-owner/ai/sign-in-by-conversation.md
 *         (US-AI-SIGN-IN-BY-CONVERSATION)
 * The operations that turn sign-in on (`set_access`, `add_page`, `add_entities`):
 *         specs/ai/edit-operations.spec.ts (CLI-OP-038 to CLI-OP-041)
 *
 * A person asks for "a page of my suppliers that I see after signing in". Each
 * test makes the one call the weakest supported model would make, through
 * `sovrium op <name> --json`, and proves what the app then does: sign-in on
 * with the plain default, nothing opened to more people on the way.
 */

test.use({ serverMode: 'inprocess' })

const APP_NAME = 'atelier'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Atelier Lune, whose people sign in, with its clients. */
const SIGNED_IN_YAML = `# Atelier Lune: the clients of a two-person design studio.
name: ${APP_NAME}
version: 1.0.0
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
    permissions:
      read: authenticated
`

/** A studio's bookings in an app nobody signs in to: no `auth` at all. */
const NO_SIGN_IN_YAML = `# Studio Sonore: who booked which room, and when. Nobody signs in yet.
name: ${APP_NAME}
version: 1.0.0
description: Room bookings of a two-room recording studio
tables:
  - id: 1
    name: bookings
    label: Booking
    labelPlural: Bookings
    fields:
      - { id: 1, name: client, label: Client, type: single-line-text, required: true }
      - { id: 2, name: room, label: Room, type: single-line-text }
`

/**
 * Studio Sonore again, nobody signing in, with the catalogue of microphones visitors
 * browse before they book: the public part sign-in must never close.
 */
const PUBLIC_CATALOGUE_YAML = `${NO_SIGN_IN_YAML}  - id: 2
    name: microphones
    label: Microphone
    labelPlural: Microphones
    fields:
      - { id: 1, name: model, label: Model, type: single-line-text, required: true }
    permissions:
      read: all
pages:
  - name: catalogue
    path: /catalogue
    components:
      - type: table
        dataSource:
          table: microphones
`

/** Studio Sonore's bookings, left open to anyone by a public page. */
const PUBLIC_BOOKINGS_YAML = `${NO_SIGN_IN_YAML}    permissions:
      read: all
pages:
  - name: bookings
    path: /bookings
    components:
      - type: table
        dataSource:
          table: bookings
`

/** Studio Sonore's bookings, already kept for signed-in people although nobody signs in yet. */
const KEPT_BOOKINGS_YAML = `${NO_SIGN_IN_YAML}    permissions:
      read: authenticated
`

/** The longest name an operation takes, nearly. */
const LONG_BOOKINGS = 'Saturday sectional room bookings of the Chœur des Marais'

/**
 * A choir's Saturday bookings, under a long name and left open to anyone by a
 * public page: the answer about a page of them for signed-in people runs past
 * its 500 bytes and is cut.
 */
const LONG_NAMES_YAML = `# Chœur des Marais: who books which room on Saturdays. Nobody signs in yet.
name: ${APP_NAME}
version: 1.0.0
tables:
  - id: 1
    name: sectional_bookings
    label: Saturday sectional room booking of the Chœur des Marais
    labelPlural: ${LONG_BOOKINGS}
    fields:
      - { id: 1, name: section, label: Section, type: single-line-text, required: true }
    permissions:
      read: all
`

/** A community choir's members: people the choir keeps track of, nobody signing in yet. */
const MEMBERS_YAML = `# Chœur des Marais: the singers of a community choir. Nobody signs in yet.
name: ${APP_NAME}
version: 1.0.0
tables:
  - id: 1
    name: members
    label: Member
    labelPlural: Members
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text, required: true }
`

/** The first sentence of a summary. */
/** The blank app `sovrium init` writes: nothing tracked yet, and people sign in. */
const BLANK_WITH_SIGN_IN_YAML = `name: ${APP_NAME}
description: A Sovrium application
auth:
  strategies:
    - type: emailAndPassword
`

const firstSentenceOf = (summary: string): string => summary.split(/(?<=[.!?])\s/)[0] ?? ''

/** Two sessions already booked at Studio Sonore. */
const TWO_BOOKINGS = `records:
  - { key: lumen, fields: { client: Lumen Quartet, room: Live room } }
  - { key: okafor, fields: { client: Ada Okafor, room: Booth B } }
`

/**
 * Atelier Lune again, where anyone can sign up: every signed-in member is anyone
 * who made an account (DEC-1950).
 */
const OPEN_SIGN_UP_YAML = SIGNED_IN_YAML.replace(
  'auth:\n  strategies:',
  'auth:\n  allowSignUp: true\n  defaultRole: member\n  strategies:'
)

/** Atelier Lune's suppliers, whose portal code every signed-in member reads. */
const SUPPLIER_CODES_YAML = `${SIGNED_IN_YAML}  - id: 2
    name: suppliers
    label: Supplier
    labelPlural: Suppliers
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
      - { id: 2, name: portal_code, label: Portal code, type: single-line-text }
    permissions:
      read: authenticated
`

interface FieldRead {
  readonly label?: string
  readonly writeOnly?: boolean
}

/** The details of `table` as the operation left them on disk. */
const detailsOf = async (root: string, table: string): Promise<readonly FieldRead[]> =>
  ((await appOf(root)).tables?.find((candidate) => candidate.name === table)?.fields ??
    []) as readonly FieldRead[]

/** Whether the detail labelled `label` of `table` is kept write-only. */
const isWriteOnly = async (root: string, table: string, label: string): Promise<boolean> =>
  (await detailsOf(root, table)).find((field) => field.label === label)?.writeOnly === true

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/** A one-file project holding `yaml` as its `app.yaml`. */
async function makeProject(yaml: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-sign-in-'))
  await writeFile(join(root, 'app.yaml'), yaml, 'utf-8')
  return root
}

const configOf = (root: string): string => join(root, 'app.yaml')

/** The app as one text, whichever files its parts are kept in. */
const readConfig = readAppText

const utf8Bytes = (text: string): number => Buffer.byteLength(text, 'utf-8')

/** The decoded configuration the operation left on disk, ready to boot. */
const appOf = async (root: string): Promise<AppEncoded> =>
  Bun.YAML.parse(await readConfig(root)) as AppEncoded

interface OpResult {
  readonly status: string
  readonly summary: string
  readonly reason?: string
  readonly places?: ReadonlyArray<Record<string, unknown>>
  readonly showMe?: string
  readonly changed?: ReadonlyArray<{
    readonly kind: string
    readonly name: string
    readonly showMe?: string
  }>
  readonly losses?: ReadonlyArray<{ readonly what: string; readonly count: number | null }>
}

interface OpRun {
  readonly exitCode: number | null
  readonly result: OpResult
}

/** Run `sovrium op <name> --json '<arguments>' --project <root>` and read its one result. */
async function runOp(root: string, name: string, args: Record<string, unknown>): Promise<OpRun> {
  const run = await captureCliCommand('op', [
    name,
    '--json',
    JSON.stringify(args),
    '--project',
    root,
  ])
  let parsed: unknown
  try {
    parsed = JSON.parse(run.stdout.trim())
  } catch {
    throw new Error(
      `sovrium op ${name} did not print one JSON result.\nexit ${String(run.exitCode)}\n` +
        `stdout: ${run.stdout}\nstderr: ${run.stderr}`
    )
  }
  return { exitCode: run.exitCode, result: parsed as OpResult }
}

/** Record `rows` in `table` of the app in `root`, as `sovrium seed` reads them. */
async function seedRecords(root: string, table: string, rows: string): Promise<void> {
  await mkdir(join(root, 'seed'), { recursive: true })
  await writeFile(join(root, 'seed', `${table}.yaml`), rows, 'utf-8')
  const dataDir = join(root, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const seeded = await captureCliCommand('seed', [configOf(root)], {
    env: {
      DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'atelier-lune-spec-secret-0001',
    },
  })
  expect(seeded.exitCode, `seeding ${table} failed: ${seeded.stderr}`).toBe(0)
}

// ---------------------------------------------------------------------------

test.describe('US-AI-SIGN-IN-BY-CONVERSATION: people sign in, then see what the owner asked for', () => {
  test(
    'CLI-OP-087: should turn sign-in on without opening anything, sending a signed-out visitor of the new page to sign in while the public catalogue still opens',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A studio nobody signs in to, whose catalogue of microphones visitors
      //        browse, and two bookings already recorded
      const root = await makeProject(PUBLIC_CATALOGUE_YAML)
      await seedRecords(root, 'bookings', TWO_BOOKINGS)
      try {
        // WHEN: The owner asks for a page of the bookings for signed-in people
        const run = await runOp(root, 'add_page', {
          pattern: 'list',
          entity: 'Bookings',
          who: 'signed-in',
        })

        // THEN: Done, never held, although bookings exist: nobody can sign up by
        //       themselves, so nobody new can see them
        expect(run.result.status).toBe('done')
        expect(run.result.losses).toBeUndefined()
        const app = await appOf(root)
        expect(app.auth?.allowSignUp === true).toBe(false)

        // AND: What visitors could open stays open, and nothing else changed
        const microphones = app.tables?.find((table) => table.name === 'microphones')
        expect(microphones?.permissions?.read).toBe('all')
        const catalogue = app.pages?.find((candidate) => candidate.path === '/catalogue')
        expect(catalogue?.access).toBeUndefined()

        // AND: In the running app, a signed-out visitor of the bookings page is sent to
        //      the sign-in page
        await startServerWithSchema(app)
        await executeQuery("INSERT INTO microphones (model) VALUES ('Neumann U 87')")
        await page.goto('/bookings')
        await expect(page).toHaveURL(/\/login/)

        // AND: POSITIVE CONTROL: the same visitor still browses the public catalogue
        await page.goto('/catalogue')
        await expect(page).toHaveURL(/\/catalogue$/)
        await expect(page.getByText('Neumann U 87')).toBeVisible()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-088: should add a page for signed-in people over bookings anyone sees without narrowing them, handing over the rule that does',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Bookings anyone may see, as a public page left them, in an app
      //        nobody signs in to
      const root = await makeProject(PUBLIC_BOOKINGS_YAML)
      try {
        // WHEN: The owner asks for a page of the bookings for signed-in people
        const run = await runOp(root, 'add_page', {
          pattern: 'list',
          entity: 'Bookings',
          who: 'signed-in',
        })

        // THEN: The page is added, and the bookings stay visible to anyone: a page
        //       never narrows a rule another page may rely on
        expect(run.result.status).toBe('done')
        expect((await appOf(root)).tables?.[0]?.permissions?.read).toBe('all')

        // AND: The summary says so and hands over the rule that keeps them for
        //      signed-in people
        expect(run.result.summary).toMatch(/anyone/i)
        const handed = /set_access, as in (\{[^}]*\})/.exec(run.result.summary)
        expect(handed, `no set_access call in: ${run.result.summary}`).not.toBeNull()
        expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

        // AND: The call it hands over, made as written, keeps them for signed-in people
        const narrowed = await runOp(root, 'set_access', JSON.parse(handed?.[1] ?? '{}'))
        expect(narrowed.result.status).toBe('done')
        expect((await appOf(root)).tables?.[0]?.permissions?.read).toBe('authenticated')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-089: should refuse a kind of thing for the accounts of people who sign in, saying they are built in, and still add employees',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: A studio's bookings, in an app nobody signs in to
      const root = await makeProject(NO_SIGN_IN_YAML)
      try {
        // WHEN: A model, told that people sign in, adds a kind of thing called Users
        const users = await runOp(root, 'add_entities', {
          entities: [
            {
              name: 'Users',
              fields: [
                { name: 'Email', kind: 'email' },
                { name: 'Password', kind: 'text' },
              ],
            },
          ],
        })

        // THEN: Refused and nothing written: the accounts are built into the app
        expect(users.result.status).toBe('refused')
        expect(users.result.reason).toBe('already-exists')
        expect(users.result.summary).toMatch(/built in/i)
        expect(users.result.summary).toMatch(/sign in/i)
        expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)

        // AND: The French word gets the same answer
        const utilisateurs = await runOp(root, 'add_entities', {
          entities: [{ name: 'Utilisateurs' }],
        })
        expect(utilisateurs.result.reason).toBe('already-exists')
        expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)

        // AND: POSITIVE CONTROL: people the studio keeps track of are a kind of thing
        const employees = await runOp(root, 'add_entities', {
          entities: [{ name: 'Employees', fields: [{ name: 'Name', kind: 'text' }] }],
        })
        expect(employees.result.status).toBe('done')
        expect((await appOf(root)).tables?.some((table) => table.name === 'employees')).toBe(true)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-090: should answer a search for the login page with the sign-in page, or say how a page for signed-in people turns sign-in on',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: The design studio, whose people sign in, and a studio nobody signs in to
      const signedIn = await makeProject(SIGNED_IN_YAML)
      const noSignIn = await makeProject(NO_SIGN_IN_YAML)
      try {
        // WHEN: The owner of the first asks where the login page is
        const login = await runOp(signedIn, 'where_is', { query: 'login' })

        // THEN: Found, with the built-in sign-in page to open
        expect(login.result.status).toBe('found')
        expect(login.result.showMe).toBe('/login')

        // WHEN: The owner of the second asks for "connexion"
        const connexion = await runOp(noSignIn, 'where_is', { query: 'connexion' })

        // THEN: Found with no places, saying nobody signs in yet and how a page for
        //       signed-in people turns it on, never "add it as a kind of thing"
        expect(connexion.result.status).toBe('found')
        expect(connexion.result.places ?? []).toHaveLength(0)
        expect(connexion.result.summary).toMatch(/nobody signs in/i)
        expect(connexion.result.summary).toContain('add_page')
        expect(connexion.result.summary).not.toMatch(/kind of thing of its own/i)

        // AND: Nothing was written to either app
        expect(await readConfig(signedIn)).toBe(SIGNED_IN_YAML)
        expect(await readConfig(noSignIn)).toBe(NO_SIGN_IN_YAML)
      } finally {
        await rm(signedIn, { recursive: true, force: true })
        await rm(noSignIn, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-030: a bare init writes an app people sign in to with email and password, where nobody signs up by themselves, in app.yaml and in app.ts',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: two empty folders, for a florist's first app written in YAML and in TypeScript
      const yamlDir = await mkdtemp(join(tmpdir(), 'sovrium-init-030-yaml-'))
      const tsDir = await mkdtemp(join(tmpdir(), 'sovrium-init-030-ts-'))

      try {
        // WHEN: the person makes a blank app, with no template
        expect((await captureCliCommand('init', [yamlDir])).exitCode).toBe(0)

        // THEN: the app has sign-in with email and password, and sign-up stays closed
        const app = Bun.YAML.parse(await readAppText(yamlDir)) as {
          readonly auth?: {
            readonly strategies?: ReadonlyArray<{ readonly type: string }>
            readonly allowSignUp?: boolean
          }
        }
        expect(app.auth?.strategies?.map((strategy) => strategy.type)).toEqual(['emailAndPassword'])
        expect(app.auth?.allowSignUp === true).toBe(false)

        // AND: the app it wrote validates
        const validated = await captureCliCommand('validate', [join(yamlDir, 'app.yaml')])
        expect(validated.exitCode, validated.stderr).toBe(0)

        // WHEN: the same blank app is made in TypeScript
        expect((await captureCliCommand('init', [tsDir, '--typescript'])).exitCode).toBe(0)

        // THEN: it carries the same sign-in, sign-up still closed
        const ts = await readFile(join(tsDir, 'app.ts'), 'utf-8')
        expect(ts).toContain('emailAndPassword')
        expect(ts).not.toMatch(/allowSignUp:\s*true/)
      } finally {
        await rm(yamlDir, { recursive: true, force: true })
        await rm(tsDir, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE test replaying the 5 @spec tests above
  // ============================================================================

  test(
    'CLI-SIGN-IN-REGRESSION: the owner asks for what signed-in people see, and the app asks them to sign in',
    { tag: ['@regression', '@domain:ai'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const roots: string[] = []
      const project = async (yaml: string): Promise<string> => {
        const root = await makeProject(yaml)
        roots.push(root)
        return root
      }
      try {
        await test.step('CLI-OP-087: turning sign-in on opens nothing', async () => {
          const root = await project(PUBLIC_CATALOGUE_YAML)
          await seedRecords(root, 'bookings', TWO_BOOKINGS)
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Bookings',
            who: 'signed-in',
          })
          expect(run.result.status).toBe('done')
          const app = await appOf(root)
          expect(app.auth?.allowSignUp === true).toBe(false)
          await startServerWithSchema(app)
          await executeQuery("INSERT INTO microphones (model) VALUES ('Neumann U 87')")
          await page.goto('/bookings')
          await expect(page).toHaveURL(/\/login/)
          await page.goto('/catalogue')
          await expect(page.getByText('Neumann U 87')).toBeVisible()
        })

        await test.step('CLI-OP-088: a page never narrows a rule', async () => {
          const root = await project(PUBLIC_BOOKINGS_YAML)
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Bookings',
            who: 'signed-in',
          })
          expect(run.result.status).toBe('done')
          expect((await appOf(root)).tables?.[0]?.permissions?.read).toBe('all')
          const handed = /set_access, as in (\{[^}]*\})/.exec(run.result.summary)
          expect(handed).not.toBeNull()
          const narrowed = await runOp(root, 'set_access', JSON.parse(handed?.[1] ?? '{}'))
          expect(narrowed.result.status).toBe('done')
        })

        await test.step('CLI-OP-089: the accounts are built in', async () => {
          const root = await project(NO_SIGN_IN_YAML)
          const users = await runOp(root, 'add_entities', { entities: [{ name: 'Users' }] })
          expect(users.result.reason).toBe('already-exists')
          expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)
          const employees = await runOp(root, 'add_entities', { entities: [{ name: 'Employees' }] })
          expect(employees.result.status).toBe('done')
        })

        await test.step('CLI-OP-090: the sign-in page can be found', async () => {
          const signedIn = await project(SIGNED_IN_YAML)
          const login = await runOp(signedIn, 'where_is', { query: 'login' })
          expect(login.result.showMe).toBe('/login')
          const noSignIn = await project(NO_SIGN_IN_YAML)
          const connexion = await runOp(noSignIn, 'where_is', { query: 'connexion' })
          expect(connexion.result.status).toBe('found')
          expect(connexion.result.summary).toContain('add_page')
          expect(utf8Bytes(connexion.result.summary)).toBeLessThanOrEqual(500)
        })

        await test.step('CLI-INIT-030: a blank app starts with sign-in', async () => {
          const dir = await mkdtemp(join(tmpdir(), 'sovrium-sign-in-init-'))
          roots.push(dir)
          expect((await captureCliCommand('init', [dir])).exitCode).toBe(0)
          const app = Bun.YAML.parse(await readAppText(dir)) as AppEncoded
          expect(app.auth?.strategies).toEqual([{ type: 'emailAndPassword' }])
          expect(app.auth?.allowSignUp === true).toBe(false)
        })

        await test.step('CLI-OP-092: sign-in said first, then the terminal ways to a first administrator', async () => {
          const root = await project(NO_SIGN_IN_YAML)
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Bookings',
            who: 'signed-in',
          })
          expect(run.result.status).toBe('done')
          const { summary } = run.result
          expect(firstSentenceOf(summary)).toMatch(/sign-in is (now )?on/i)
          expect(summary).toContain('sovrium dev')
          expect(summary).toMatch(/one-time token/i)
          expect(summary).toContain('sovrium admin create')
          expect(summary).not.toMatch(/first time the app opens/i)
          expect(utf8Bytes(summary)).toBeLessThanOrEqual(500)
        })

        await test.step('CLI-OP-093: sign-in listed first among what changed, never nothing changed', async () => {
          const root = await project(KEPT_BOOKINGS_YAML)
          const run = await runOp(root, 'set_access', {
            entity: 'Bookings',
            can: 'see',
            who: 'signed-in',
          })
          expect(run.result.status).toBe('done')
          expect((await appOf(root)).auth?.strategies).toEqual([{ type: 'emailAndPassword' }])
          expect(run.result.changed?.[0]).toEqual({
            kind: 'sign-in',
            name: 'Sign-in',
            showMe: '/login',
          })
          expect(firstSentenceOf(run.result.summary)).toMatch(/sign-in is (now )?on/i)
          expect(run.result.summary).not.toMatch(/nothing was changed/i)
          const again = await runOp(root, 'set_access', {
            entity: 'Bookings',
            can: 'see',
            who: 'signed-in',
          })
          expect(again.result.status).toBe('done')
          expect(again.result.changed).toEqual([])
          expect(again.result.summary).toMatch(/nothing was changed/i)
        })

        await test.step('CLI-OP-094: the sign-in sentence and the handed call survive the cut', async () => {
          const root = await project(LONG_NAMES_YAML)
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: LONG_BOOKINGS,
            title: LONG_BOOKINGS,
            who: 'signed-in',
          })
          expect(run.result.status).toBe('done')
          expect((await appOf(root)).auth).toBeDefined()
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(firstSentenceOf(run.result.summary)).toMatch(/sign-in is (now )?on/i)
          expect(run.result.summary).not.toMatch(/nothing was changed/i)
          const handed = /set_access, as in (\{[^}]*\})/.exec(run.result.summary)
          expect(handed, `no whole set_access call in: ${run.result.summary}`).not.toBeNull()
          expect(JSON.parse(handed?.[1] ?? '{}')).toEqual({
            entity: LONG_BOOKINGS,
            can: 'see',
            who: 'signed-in',
          })
        })

        await test.step('CLI-OP-095: account names refused at add and at rename, Members still added', async () => {
          const studio = await project(NO_SIGN_IN_YAML)
          const choir = await project(MEMBERS_YAML)
          const english = await runOp(studio, 'add_entities', {
            entities: [{ name: 'User accounts' }],
          })
          const french = await runOp(studio, 'add_entities', {
            entities: [{ name: 'Comptes utilisateurs' }],
          })
          expect(english.result.reason).toBe('already-exists')
          expect(english.result.summary).toMatch(/built in/i)
          expect(french.result.reason).toBe('already-exists')
          expect(await readConfig(studio)).toBe(NO_SIGN_IN_YAML)
          const renamed = await runOp(choir, 'rename_label', { from: 'Members', to: 'Users' })
          expect(renamed.result.status).toBe('refused')
          expect(renamed.result.reason).toBe('already-exists')
          expect(await readConfig(choir)).toBe(MEMBERS_YAML)
          const members = await runOp(studio, 'add_entities', { entities: [{ name: 'Members' }] })
          expect(members.result.status).toBe('done')
        })

        await test.step('CLI-OP-096: password details stored and never shown back, a passport number as usual', async () => {
          const root = await project(NO_SIGN_IN_YAML)
          const run = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Suppliers',
                fields: [
                  { name: 'Company', kind: 'text' },
                  { name: 'Portal password', kind: 'text' },
                  { name: 'Mot de passe Wi-Fi', kind: 'text' },
                  { name: 'Passport number', kind: 'text' },
                ],
              },
            ],
          })
          expect(run.result.status).toBe('done')
          const suppliers = (await appOf(root)).tables?.find((table) => table.name === 'suppliers')
          const detail = (label: string) =>
            suppliers?.fields.find((field) => field.label === label) as
              { readonly writeOnly?: boolean } | undefined
          expect(detail('Portal password')?.writeOnly).toBe(true)
          expect(detail('Mot de passe Wi-Fi')?.writeOnly).toBe(true)
          expect(run.result.summary).toMatch(/never shown/i)
          expect(detail('Passport number')).toBeDefined()
          expect(detail('Passport number')?.writeOnly === true).toBe(false)
        })

        await test.step('CLI-OP-098: a new kind of thing said open to anyone where anyone can sign up', async () => {
          const open = await project(OPEN_SIGN_UP_YAML)
          const closed = await project(SIGNED_IN_YAML)
          const call = {
            entities: [{ name: 'Suppliers', fields: [{ name: 'Company', kind: 'text' }] }],
          }
          const run = await runOp(open, 'add_entities', call)
          expect(run.result.status).toBe('done')
          expect(
            (run.result as OpResult & { readonly openToAnyone?: readonly string[] }).openToAnyone
          ).toEqual(['sign-up'])
          expect(run.result.summary).toMatch(/anyone can get in/i)
          const control = await runOp(closed, 'add_entities', call)
          expect(control.result.status).toBe('done')
          expect(
            (control.result as OpResult & { readonly openToAnyone?: readonly string[] })
              .openToAnyone
          ).toBeUndefined()
          expect(control.result.summary).not.toMatch(/anyone can get in/i)
        })

        await test.step('CLI-OP-099: password words in the plural, hyphenated or joined, a passage as usual', async () => {
          const root = await project(NO_SIGN_IN_YAML)
          const run = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Suppliers',
                fields: [
                  { name: 'Company', kind: 'text' },
                  { name: 'Passwords', kind: 'text' },
                  { name: 'Wi-Fi passwords', kind: 'text' },
                  { name: 'Passport number', kind: 'text' },
                  { name: 'Passage', kind: 'text' },
                ],
              },
              {
                name: 'Venues',
                fields: [
                  { name: 'Name', kind: 'text' },
                  { name: 'Mots de passe', kind: 'text' },
                  { name: 'MotDePasse', kind: 'text' },
                ],
              },
              {
                name: 'Rooms',
                fields: [
                  { name: 'Name', kind: 'text' },
                  { name: 'Mot-de-passe', kind: 'text' },
                ],
              },
            ],
          })
          expect(run.result.status).toBe('done')
          expect(await isWriteOnly(root, 'suppliers', 'Passwords')).toBe(true)
          expect(await isWriteOnly(root, 'suppliers', 'Wi-Fi passwords')).toBe(true)
          expect(await isWriteOnly(root, 'venues', 'Mots de passe')).toBe(true)
          expect(await isWriteOnly(root, 'venues', 'MotDePasse')).toBe(true)
          expect(await isWriteOnly(root, 'rooms', 'Mot-de-passe')).toBe(true)
          expect(await isWriteOnly(root, 'suppliers', 'Passport number')).toBe(false)
          expect(await isWriteOnly(root, 'suppliers', 'Passage')).toBe(false)
        })

        await test.step('CLI-OP-100: a detail renamed for a password is kept write-only', async () => {
          const root = await project(SUPPLIER_CODES_YAML)
          const run = await runOp(root, 'rename_label', {
            from: 'Portal code',
            to: 'Portal password',
          })
          expect(run.result.status).toBe('done')
          expect(await isWriteOnly(root, 'suppliers', 'Portal password')).toBe(true)
          expect(run.result.summary).toMatch(/never shown/i)
          expect(run.result.summary).toMatch(/already kept/i)
          const control = await runOp(root, 'rename_label', {
            from: 'Company',
            to: 'Company name',
            in: 'Suppliers',
          })
          expect(control.result.status).toBe('done')
          expect(await isWriteOnly(root, 'suppliers', 'Company name')).toBe(false)
        })

        await test.step('CLI-OP-101: people who sign in already have their own password', async () => {
          const root = await project(NO_SIGN_IN_YAML)
          const run = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Suppliers',
                fields: [
                  { name: 'Company', kind: 'text' },
                  { name: 'Portal password', kind: 'text' },
                ],
              },
            ],
          })
          expect(run.result.status).toBe('done')
          expect(run.result.summary).toMatch(/never shown/i)
          expect(run.result.summary).toMatch(/already have their own password/i)
          const control = await runOp(root, 'add_entities', {
            entities: [{ name: 'Rooms', fields: [{ name: 'Name', kind: 'text' }] }],
          })
          expect(control.result.status).toBe('done')
          expect(control.result.summary).not.toMatch(/already have their own password/i)
        })

        await test.step('CLI-OP-114: a page with no kind of thing names what is missing, a sign-in page the one the app has', async () => {
          const blank = await project(BLANK_WITH_SIGN_IN_YAML)
          const form = await runOp(blank, 'add_page', { pattern: 'form' })
          expect(form.result.status).not.toBe('done')
          expect(form.result.summary).toMatch(/already sign in/i)
          expect(form.result.summary).toMatch(/entity[^.]*missing|missing[^.]*entity/i)
          expect(form.result.summary).toContain('add_entities')
          const login = await runOp(blank, 'add_page', { pattern: 'form', entity: 'login' })
          expect(login.result.summary).toContain('/login')
          expect(login.result.summary).not.toMatch(/has no "login"/)
          const invented = await runOp(blank, 'add_page', {
            pattern: 'form',
            entity: 'what they want to see',
          })
          expect(invented.result.summary).toContain('add_entities')
          expect(await readConfig(blank)).toBe(BLANK_WITH_SIGN_IN_YAML)
          const studio = await project(NO_SIGN_IN_YAML)
          const list = await runOp(studio, 'add_page', { pattern: 'list' })
          expect(list.result.summary).toMatch(/bookings/i)
          expect(list.result.summary).not.toMatch(/already sign in/i)
        })

        await test.step('CLI-INIT-032: a blank app made in French reads in French', async () => {
          const dir = await mkdtemp(join(tmpdir(), 'sovrium-init-032-'))
          roots.push(dir)
          expect((await captureCliCommand('init', [dir, '--language', 'fr'])).exitCode).toBe(0)
          const app = Bun.YAML.parse(await readAppText(dir)) as AppEncoded
          expect(app.description).not.toBe('A Sovrium application')
          expect(app.languages?.default).toBe('fr')
          await startServerWithSchema(app, { freshDatabase: true })
          await page.goto('/')
          await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
          await expect(page.getByTestId('app-description')).toHaveText(app.description ?? '')
        })
      } finally {
        for (const root of roots) await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // Criteria of DEC-1942, DEC-1943 and DEC-1944
  // ============================================================================

  test(
    'CLI-OP-092: should say first that sign-in is on, then how a first administrator is made from the terminal, never that the owner makes it the first time the app opens',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: A studio's bookings, in an app nobody signs in to
      const root = await makeProject(NO_SIGN_IN_YAML)
      try {
        // WHEN: The owner asks, from the terminal, for a page of the bookings for
        //       signed-in people
        const run = await runOp(root, 'add_page', {
          pattern: 'list',
          entity: 'Bookings',
          who: 'signed-in',
        })

        // THEN: Done, and the answer opens on sign-in being on
        expect(run.result.status).toBe('done')
        const { summary } = run.result
        expect(firstSentenceOf(summary)).toMatch(/sign-in is (now )?on/i)

        // AND: It says how a first administrator is made where this door is: the
        //      account dev prints, the one-time token a started app prints, admin create
        expect(summary).toContain('sovrium dev')
        expect(summary).toMatch(/one-time token/i)
        expect(summary).toContain('sovrium admin create')

        // AND: Never a promise nothing keeps
        expect(summary).not.toMatch(/first time the app opens/i)
        expect(utf8Bytes(summary)).toBeLessThanOrEqual(500)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-093: should list sign-in first among what changed, with its page, when a rule already in place turns it on, and never say nothing was changed',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Bookings already kept for signed-in people, in an app nobody signs in to
      const root = await makeProject(KEPT_BOOKINGS_YAML)
      try {
        // WHEN: The owner asks again that signed-in people see the bookings
        const run = await runOp(root, 'set_access', {
          entity: 'Bookings',
          can: 'see',
          who: 'signed-in',
        })

        // THEN: Sign-in is written, and named first among what changed, with the
        //       sign-in page to open
        expect(run.result.status).toBe('done')
        expect((await appOf(root)).auth?.strategies).toEqual([{ type: 'emailAndPassword' }])
        expect(run.result.changed?.[0]).toEqual({
          kind: 'sign-in',
          name: 'Sign-in',
          showMe: '/login',
        })

        // AND: The answer opens on it, and never says nothing was changed
        expect(firstSentenceOf(run.result.summary)).toMatch(/sign-in is (now )?on/i)
        expect(run.result.summary).not.toMatch(/nothing was changed/i)

        // AND: POSITIVE CONTROL: asked once more, with sign-in on, nothing is written
        //      and nothing is listed
        const again = await runOp(root, 'set_access', {
          entity: 'Bookings',
          can: 'see',
          who: 'signed-in',
        })
        expect(again.result.status).toBe('done')
        expect(again.result.changed).toEqual([])
        expect(again.result.summary).toMatch(/nothing was changed/i)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-094: should keep the sentence saying sign-in is on, and the call it hands over, in an answer cut to fit its 500 bytes',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: A choir's Saturday bookings under a long name, open to anyone, nobody
      //        signing in yet
      const root = await makeProject(LONG_NAMES_YAML)
      try {
        // WHEN: The choir asks for a page of them for signed-in people, under the same
        //       long title
        const run = await runOp(root, 'add_page', {
          pattern: 'list',
          entity: LONG_BOOKINGS,
          title: LONG_BOOKINGS,
          who: 'signed-in',
        })

        // THEN: Done, sign-in written, the answer within its budget
        expect(run.result.status).toBe('done')
        expect((await appOf(root)).auth).toBeDefined()
        expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

        // AND: The sentence saying sign-in is on opens it, whatever the cut removed
        expect(firstSentenceOf(run.result.summary)).toMatch(/sign-in is (now )?on/i)
        expect(run.result.summary).not.toMatch(/nothing was changed/i)

        // AND: The call that keeps the bookings for signed-in people survives whole
        const handed = /set_access, as in (\{[^}]*\})/.exec(run.result.summary)
        expect(handed, `no whole set_access call in: ${run.result.summary}`).not.toBeNull()
        expect(JSON.parse(handed?.[1] ?? '{}')).toEqual({
          entity: LONG_BOOKINGS,
          can: 'see',
          who: 'signed-in',
        })
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-095: should refuse a kind of thing named User accounts or Comptes utilisateurs, and a kind of thing renamed Users, while still adding Members',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: A studio nobody signs in to, and a choir that keeps its members
      const studio = await makeProject(NO_SIGN_IN_YAML)
      const choir = await makeProject(MEMBERS_YAML)
      try {
        // WHEN: A model adds a kind of thing called User accounts, then Comptes utilisateurs
        const english = await runOp(studio, 'add_entities', {
          entities: [{ name: 'User accounts' }],
        })
        const french = await runOp(studio, 'add_entities', {
          entities: [{ name: 'Comptes utilisateurs' }],
        })

        // THEN: Both are refused as built in, and nothing is written
        expect(english.result.reason).toBe('already-exists')
        expect(english.result.summary).toMatch(/built in/i)
        expect(french.result.reason).toBe('already-exists')
        expect(await readConfig(studio)).toBe(NO_SIGN_IN_YAML)

        // WHEN: A model renames the choir's members to Users
        const renamed = await runOp(choir, 'rename_label', { from: 'Members', to: 'Users' })

        // THEN: Refused the same way, and the members keep their name
        expect(renamed.result.status).toBe('refused')
        expect(renamed.result.reason).toBe('already-exists')
        expect(await readConfig(choir)).toBe(MEMBERS_YAML)

        // AND: POSITIVE CONTROL: Members are a kind of thing like any other
        const members = await runOp(studio, 'add_entities', { entities: [{ name: 'Members' }] })
        expect(members.result.status).toBe('done')
      } finally {
        await rm(studio, { recursive: true, force: true })
        await rm(choir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-096: should store a portal password and a mot de passe Wi-Fi added with suppliers and never show them back, saying so, while a passport number detail is shown as usual',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: A studio nobody signs in to
      const root = await makeProject(NO_SIGN_IN_YAML)
      try {
        // WHEN: The studio adds its equipment suppliers with the passwords of their
        //       portals and of the Wi-Fi, and a passport number
        const run = await runOp(root, 'add_entities', {
          entities: [
            {
              name: 'Suppliers',
              fields: [
                { name: 'Company', kind: 'text' },
                { name: 'Portal password', kind: 'text' },
                { name: 'Mot de passe Wi-Fi', kind: 'text' },
                { name: 'Passport number', kind: 'text' },
              ],
            },
          ],
        })

        // THEN: Done, in one call
        expect(run.result.status).toBe('done')
        const suppliers = (await appOf(root)).tables?.find((table) => table.name === 'suppliers')
        const detail = (label: string) =>
          suppliers?.fields.find((field) => field.label === label) as
            { readonly writeOnly?: boolean } | undefined

        // AND: Both passwords are stored and never shown back
        expect(detail('Portal password')?.writeOnly).toBe(true)
        expect(detail('Mot de passe Wi-Fi')?.writeOnly).toBe(true)
        // AND: The answer says so
        expect(run.result.summary).toMatch(/never shown/i)

        // AND: POSITIVE CONTROL: the passport number is an ordinary detail
        expect(detail('Passport number')).toBeDefined()
        expect(detail('Passport number')?.writeOnly === true).toBe(false)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // Criteria of DEC-1950
  // ============================================================================

  test(
    'CLI-OP-098: should say a new kind of thing is open to anyone in an app anyone can sign up to, listing sign-up as what stays open, and say neither where nobody signs up by themselves',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Atelier Lune, where anyone can make an account, and the same studio
      //        where nobody signs up by themselves
      const open = await makeProject(OPEN_SIGN_UP_YAML)
      const closed = await makeProject(SIGNED_IN_YAML)
      try {
        // WHEN: The studio adds the suppliers it buys fabric from, from the terminal
        const call = {
          entities: [{ name: 'Suppliers', fields: [{ name: 'Company', kind: 'text' }] }],
        }
        const run = await runOp(open, 'add_entities', call)

        // THEN: They are added, in one call, nothing held
        expect(run.result.status).toBe('done')
        // AND: The answer lists sign-up as what stays open to anyone
        const answer = run.result as OpResult & { readonly openToAnyone?: readonly string[] }
        expect(answer.openToAnyone).toEqual(['sign-up'])
        // AND: Its summary says anyone can get in, and so see and change them
        expect(run.result.summary).toMatch(/anyone can get in/i)

        // AND: POSITIVE CONTROL: where nobody signs up by themselves, the same call says
        //      neither
        const control = await runOp(closed, 'add_entities', call)
        expect(control.result.status).toBe('done')
        expect(
          (control.result as OpResult & { readonly openToAnyone?: readonly string[] }).openToAnyone
        ).toBeUndefined()
        expect(control.result.summary).not.toMatch(/anyone can get in/i)
      } finally {
        await rm(open, { recursive: true, force: true })
        await rm(closed, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-099: should keep write-only a detail named for passwords in the plural, with hyphens or as one joined word, while a passport number and a passage are shown as usual',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: A studio nobody signs in to
      const root = await makeProject(NO_SIGN_IN_YAML)
      try {
        // WHEN: The studio adds its suppliers, the venues it records in and its rooms,
        //       each with the passwords it keeps for them, as a model may name them
        const run = await runOp(root, 'add_entities', {
          entities: [
            {
              name: 'Suppliers',
              fields: [
                { name: 'Company', kind: 'text' },
                { name: 'Passwords', kind: 'text' },
                { name: 'Wi-Fi passwords', kind: 'text' },
                { name: 'Passport number', kind: 'text' },
                { name: 'Passage', kind: 'text' },
              ],
            },
            {
              name: 'Venues',
              fields: [
                { name: 'Name', kind: 'text' },
                { name: 'Mots de passe', kind: 'text' },
                { name: 'MotDePasse', kind: 'text' },
              ],
            },
            {
              name: 'Rooms',
              fields: [
                { name: 'Name', kind: 'text' },
                { name: 'Mot-de-passe', kind: 'text' },
              ],
            },
          ],
        })

        // THEN: Done, in one call
        expect(run.result.status).toBe('done')
        // AND: Every password detail is stored and never shown back
        expect(await isWriteOnly(root, 'suppliers', 'Passwords')).toBe(true)
        expect(await isWriteOnly(root, 'suppliers', 'Wi-Fi passwords')).toBe(true)
        expect(await isWriteOnly(root, 'venues', 'Mots de passe')).toBe(true)
        expect(await isWriteOnly(root, 'venues', 'MotDePasse')).toBe(true)
        expect(await isWriteOnly(root, 'rooms', 'Mot-de-passe')).toBe(true)

        // AND: POSITIVE CONTROL: a passport number and a passage are other words, shown
        //      as usual
        const suppliers = await detailsOf(root, 'suppliers')
        expect(suppliers.map((field) => field.label)).toEqual(
          expect.arrayContaining(['Passport number', 'Passage'])
        )
        expect(await isWriteOnly(root, 'suppliers', 'Passport number')).toBe(false)
        expect(await isWriteOnly(root, 'suppliers', 'Passage')).toBe(false)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-100: should keep write-only a portal code renamed portal password, saying the values already kept stay stored and are no longer shown',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Atelier Lune's suppliers, whose portal code every signed-in member reads
      const root = await makeProject(SUPPLIER_CODES_YAML)
      try {
        // WHEN: The studio renames the portal code to what it is, a portal password
        const run = await runOp(root, 'rename_label', {
          from: 'Portal code',
          to: 'Portal password',
        })

        // THEN: Done, and the detail is stored and never shown back from now on
        expect(run.result.status).toBe('done')
        expect(await isWriteOnly(root, 'suppliers', 'Portal password')).toBe(true)
        // AND: The answer says so, and that the values already kept stay stored
        expect(run.result.summary).toMatch(/never shown/i)
        expect(run.result.summary).toMatch(/already kept/i)

        // AND: POSITIVE CONTROL: renaming another detail leaves it shown as usual
        const control = await runOp(root, 'rename_label', {
          from: 'Company',
          to: 'Company name',
          in: 'Suppliers',
        })
        expect(control.result.status).toBe('done')
        expect(await isWriteOnly(root, 'suppliers', 'Company name')).toBe(false)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-101: should say, when a password detail is kept write-only, that people who sign in to the app already have their own password',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: A studio nobody signs in to
      const root = await makeProject(NO_SIGN_IN_YAML)
      try {
        // WHEN: The studio adds its suppliers with the password of their portal
        const run = await runOp(root, 'add_entities', {
          entities: [
            {
              name: 'Suppliers',
              fields: [
                { name: 'Company', kind: 'text' },
                { name: 'Portal password', kind: 'text' },
              ],
            },
          ],
        })

        // THEN: The answer says the password is never shown back
        expect(run.result.status).toBe('done')
        expect(run.result.summary).toMatch(/never shown/i)
        // AND: That people who sign in already have their own password, built in
        expect(run.result.summary).toMatch(/already have their own password/i)

        // AND: POSITIVE CONTROL: an addition with no password detail says neither
        const control = await runOp(root, 'add_entities', {
          entities: [{ name: 'Rooms', fields: [{ name: 'Name', kind: 'text' }] }],
        })
        expect(control.result.status).toBe('done')
        expect(control.result.summary).not.toMatch(/already have their own password/i)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-114: should answer a page asked for with no kind of thing by naming what is missing and what the app holds, and a sign-in page by the one the app already has',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a blank app where people sign in and nothing is tracked yet, and a studio
      //        nobody signs in to that tracks its bookings
      const blank = await makeProject(BLANK_WITH_SIGN_IN_YAML)
      const studio = await makeProject(NO_SIGN_IN_YAML)
      try {
        // WHEN: a weak model asks the blank app for a form page and names no kind of thing, for «
        // une page de connexion »
        const form = await runOp(blank, 'add_page', { pattern: 'form' })

        // THEN: nothing is added, and the answer says people already sign in, at their page
        expect(form.result.status).not.toBe('done')
        expect(form.result.summary).toMatch(/already sign in/i)
        expect(form.result.summary).toContain('/login')
        // AND: it names the missing argument and that the app tracks nothing yet, with the
        //      call that makes a kind of thing to copy
        expect(form.result.summary).toMatch(/entity[^.]*missing|missing[^.]*entity/i)
        expect(form.result.summary).toMatch(/tracks nothing yet/i)
        expect(form.result.summary).toContain('add_entities')
        expect(form.result.summary).not.toMatch(
          /a value is missing, too long, or of the wrong type/
        )

        // WHEN: the model names the kind of thing after signing in
        const connexion = await runOp(blank, 'add_page', { pattern: 'form', entity: 'Connexion' })

        // THEN: the answer points at the sign-in page the app has, never at a missing "Connexion"
        expect(connexion.result.status).not.toBe('done')
        expect(connexion.result.summary).toMatch(/already sign in/i)
        expect(connexion.result.summary).toContain('/login')
        expect(connexion.result.summary).not.toMatch(/has no "Connexion"/)
        // WHEN: the model names the kind of thing "login"
        const login = await runOp(blank, 'add_page', {
          pattern: 'form',
          entity: 'login',
          title: 'Connexion',
          who: 'anyone',
        })

        // THEN: the same answer: sign-in is already on, at its page, nothing to add
        expect(login.result.status).not.toBe('done')
        expect(login.result.summary).toMatch(/already sign in/i)
        expect(login.result.summary).toContain('/login')
        expect(login.result.summary).not.toMatch(/has no "login"/)

        // WHEN: the model names a kind of thing the app does not track, in an app that tracks nothing
        const invented = await runOp(blank, 'add_page', {
          pattern: 'form',
          entity: 'what they want to see',
          title: 'Connexion',
          who: 'anyone',
        })

        // THEN: the answer names the call that adds it first, then the page again
        expect(invented.result.status).not.toBe('done')
        expect(invented.result.summary).toMatch(/tracks nothing yet/i)
        expect(invented.result.summary).toContain('add_entities')
        expect(invented.result.summary).toContain('add_page')
        // AND: nothing was written
        expect(await readConfig(blank)).toBe(BLANK_WITH_SIGN_IN_YAML)

        // WHEN: in the studio nobody signs in to, a list page is asked for with no kind of thing
        const list = await runOp(studio, 'add_page', { pattern: 'list' })

        // THEN: the answer names the missing argument and the bookings the studio tracks,
        //       and says nothing of a sign-in page
        expect(list.result.status).not.toBe('done')
        expect(list.result.summary).toMatch(/entity[^.]*missing|missing[^.]*entity/i)
        expect(list.result.summary).toMatch(/bookings/i)
        expect(list.result.summary).not.toMatch(/already sign in/i)
        expect(await readConfig(studio)).toBe(NO_SIGN_IN_YAML)
      } finally {
        await rm(blank, { recursive: true, force: true })
        await rm(studio, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-INIT-032: should write a blank app's description in the language asked for, declare it as the app's language, and serve its home page in it",
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an empty folder, for the first app of a person whose window is in French
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-init-032-'))
      try {
        // WHEN: the person makes a blank app in French
        const made = await captureCliCommand('init', [dir, '--language', 'fr'])
        expect(made.exitCode, made.stderr).toBe(0)

        // THEN: its description is in French and French is the app's language
        const app = Bun.YAML.parse(await readAppText(dir)) as AppEncoded
        expect(app.description).toBeDefined()
        expect(app.description).not.toBe('A Sovrium application')
        expect(app.languages?.default).toBe('fr')
        // AND: it still starts with sign-in, and validates
        expect(app.auth?.strategies).toEqual([{ type: 'emailAndPassword' }])
        const validated = await captureCliCommand('validate', [join(dir, 'app.yaml')])
        expect(validated.exitCode, validated.stderr).toBe(0)

        // WHEN: the app is served and its home page opened
        await startServerWithSchema(app)
        await page.goto('/')

        // THEN: the home page is French and shows the French description
        await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
        await expect(page.getByTestId('app-description')).toHaveText(app.description ?? '')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )
})
