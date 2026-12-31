/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateSync } from 'otplib'
import { test, expect, emptyAppTables } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { expectAtRest, expectInFlight, holdRequests } from '@/specs/fixtures/in-flight'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { PASSKEY_SERVER_ENV } from '@/specs/fixtures/passkeys'
import { addVirtualAuthenticator } from '@/specs/fixtures/webauthn'
import { holdAggregateReads } from '@/specs/helpers/aggregate-reads'
import { commitFilterRow } from '@/specs/helpers/filter-bar-rows'
import { serveWithoutPageData } from '@/specs/helpers/first-answers'
import type { Page } from '@playwright/test'

/**
 * E2E specs for localizing INTERPRETER-PROVIDED UI strings.
 *
 * Source story: docs/user-stories/as-developer/internationalization/interpreter-ui-strings.md
 *   → US-I18N-INTERPRETER-UI-STRINGS
 * Decision: DEC-061
 *
 * Some UI chrome is emitted by the interpreter itself, not by the app author — the record
 * drawer's Save button and default title, an inline select-editor's commit and cancel, the
 * confirm gate's dismissal, a form's default submit, the pager and the empty-grid notice.
 * Those strings resolve through the centralized `$t:` mechanism with a BUILT-IN default
 * catalog, keyed by the active language — English default, French built-in, author
 * `languages.translations` overrides win (under the reserved `sovrium.` prefix since DEC-232;
 * ten keys that shipped earlier keep their bare name with a notice).
 *
 * The bare-key criteria (AC25..AC27) read `recordDrawer.save`, one of the ten keys, on the
 * record drawer's Save button.
 */

// ============================================================================
// AC5..AC7 — the REST of the interpreter's control labels.
//
// Three writable surfaces (DEC-061): the record drawer's save button, the record drawer's default
// title, and the save and cancel of an inline select editor.
//
// Each spec below asserts BOTH an en-US and a fr-FR app. The pair is deliberate: asserting
// English alone could be satisfied by swapping one hard-coded language for another, which would
// break every French app. Together they force the string through the catalog.
//
// The specs assert the RENDERED strings, not translation keys — key naming stays
// an implementation decision (see the user story's Implementation References).
// ============================================================================

/** A record-bound `drawer` bound to a table, self-opened by `?record=<id>`. */
const drawerEnApp = {
  name: 'i18n-interpreter-strings-drawer-en',
  tables: [
    {
      id: 102,
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'en-US', title: 'Tasks', description: 'Tasks' },
      components: [
        {
          type: 'sheet' as const,
          id: 'task-detail',
          dataSource: { table: 'tasks' },
          recordFields: [
            { name: 'title', type: 'single-line-text' },
            { name: 'status', type: 'single-line-text' },
          ],
        },
      ],
    },
  ],
} as const

const drawerFrApp = {
  ...drawerEnApp,
  name: 'i18n-interpreter-strings-drawer-fr',
  pages: [
    {
      ...drawerEnApp.pages[0],
      meta: { lang: 'fr-FR', title: 'Tâches', description: 'Tâches' },
    },
  ],
} as const

/** The supported-language block of an English drawer app that declares translations. */
const ENGLISH_ONLY = {
  default: 'en',
  supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const }],
} as const

// AC25 / AC26 — the English drawer app, written for a release that read the
// drawer's save key under its bare name. `languages.default` is a 2-letter short
// code and `translations` is keyed by that code; `meta.lang: 'en-US'` normalizes
// to 'en' at resolution.
const overrideApp = {
  ...drawerEnApp,
  name: 'i18n-interpreter-strings-override',
  languages: { ...ENGLISH_ONLY, translations: { en: { 'recordDrawer.save': 'Save task' } } },
} as const

/**
 * Create one task through the records API and open the drawer on it, as
 * APP-I18N-UI-STRINGS-005 does; returns once the drawer shows the record.
 */
const openTaskDrawer = async (page: Page, title: string): Promise<void> => {
  const created = await page.request.post('/api/tables/tasks/records', {
    data: { title, status: 'todo' },
  })
  const id = String(((await created.json()) as { id?: string | number }).id)
  await page.goto(`/board?record=${id}`)
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'title' })).toHaveValue(title)
}

/** A grid whose action column carries an inline select-editor with NO `saveLabel`
 *  override — so the commit button falls through to the interpreter's own default. */
const editSelectEnApp = {
  name: 'i18n-interpreter-strings-editselect-en',
  tables: [
    {
      id: 103,
      name: 'accounts',
      fields: [
        { name: 'email', type: 'single-line-text' as const },
        { name: 'role', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', comment: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'accounts',
      name: 'accounts',
      path: '/accounts',
      meta: { lang: 'en-US', title: 'Accounts', description: 'Accounts' },
      components: [
        {
          type: 'table' as const,
          props: { id: 'accounts-grid' },
          dataSource: { table: 'accounts' },
          columns: [
            { field: 'email', label: 'Email' },
            { field: 'role', label: 'Role' },
            {
              type: 'actions' as const,
              actions: [
                {
                  label: 'Change role',
                  // No `saveLabel`: the commit button must fall back to the
                  // interpreter's localized default, not a hard-coded French one.
                  editSelect: {
                    field: 'role',
                    label: 'Role',
                    options: [{ value: 'member' }, { value: 'admin' }],
                  },
                  action: {
                    type: 'fetch' as const,
                    url: '/api/mock/set-role',
                    method: 'POST' as const,
                    body: { id: '$record.id', role: '$record.role' },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const editSelectFrApp = {
  ...editSelectEnApp,
  name: 'i18n-interpreter-strings-editselect-fr',
  pages: [
    {
      ...editSelectEnApp.pages[0],
      meta: { lang: 'fr-FR', title: 'Comptes', description: 'Comptes' },
    },
  ],
} as const

const ENROLMENT_PASSWORD = 'Reliure-2026-Atelier'

/** A French security page offering two-step, with an optional author translation map. */
const frenchSecurityApp = (translations: Record<string, string> = {}) => ({
  name: 'atelier-marceau-fr',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    twoFactor: true,
    passkeys: true,
  },
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
    translations: { fr: translations },
  },
  pages: [
    {
      name: 'securite',
      path: '/securite',
      meta: { lang: 'fr-FR', title: 'Sécurité', description: 'Votre compte' },
      components: [
        {
          type: 'form',
          action: {
            type: 'auth',
            method: 'enableTwoFactor',
            submitLabel: 'Activer la double étape',
          },
        },
        { type: 'form', action: { type: 'auth', method: 'registerPasskey' } },
        {
          type: 'table',
          props: { 'aria-label': 'Clés d’accès' },
          dataSource: { auth: 'passkeys' },
          columns: [
            { field: 'name', label: 'Nom' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Renommer',
                  action: { type: 'auth', method: 'renamePasskey', target: '$record.id' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
})

/** The English sentence a password sign-in shows while a two-step code is owed. */
const PENDING_SIGN_IN_EN = 'Two-step verification is on — enter your code to finish signing in'
/** Its French built-in, as the internationalization story ratifies it. */
const PENDING_SIGN_IN_FR =
  'La vérification en deux étapes est activée — saisissez votre code pour terminer la connexion'
/** What a French code page says when no sign-in waits for its code, and its link back. */
const ATTEMPT_EXPIRED_FR = 'Votre connexion a expiré — recommencez.'
const SIGN_IN_AGAIN_FR = 'Retour à la connexion'

/**
 * A French two-screen sign-in: the password on /connexion, which the app names
 * as its sign-in page, and the code alone on /double-etape.
 */
const frenchCodePageApp = (translations: Record<string, string> = {}) => ({
  name: 'atelier-marceau-double-etape',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    twoFactor: true,
    loginPage: '/connexion',
  },
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
    translations: { fr: translations },
  },
  pages: [
    {
      name: 'connexion',
      path: '/connexion',
      meta: { lang: 'fr-FR', title: 'Connexion', description: 'Connectez-vous' },
      components: [
        {
          type: 'form',
          props: { id: 'sign-in' },
          action: { type: 'auth', method: 'login', strategy: 'email', submitLabel: 'Se connecter' },
        },
      ],
    },
    {
      name: 'double-etape',
      path: '/double-etape',
      meta: { lang: 'fr-FR', title: 'Votre code', description: 'Saisissez votre code' },
      components: [
        {
          type: 'form',
          props: { id: 'second-step' },
          action: { type: 'auth', method: 'verifyTwoFactor', submitLabel: 'Vérifier' },
        },
      ],
    },
  ],
})

/** A French sign-in page with its two-step code form, and an optional author translation map. */
const frenchTwoStepSignInApp = (translations: Record<string, string> = {}) => ({
  name: 'atelier-marceau-connexion',
  auth: { strategies: [{ type: 'emailAndPassword' as const }], twoFactor: true },
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
    translations: { fr: translations },
  },
  pages: [
    {
      name: 'connexion',
      path: '/connexion',
      meta: { lang: 'fr-FR', title: 'Connexion', description: 'Connectez-vous' },
      components: [
        {
          type: 'form',
          props: { id: 'sign-in' },
          action: { type: 'auth', method: 'login', strategy: 'email', submitLabel: 'Se connecter' },
        },
        {
          type: 'form',
          props: { id: 'second-step' },
          action: { type: 'auth', method: 'verifyTwoFactor', submitLabel: 'Vérifier' },
        },
      ],
    },
  ],
})

/**
 * Give Inès an account with two-step on, sign her out, then submit her password
 * on the French sign-in page; returns the sign-in form's status banner.
 */
const signInOwingACode = async (
  page: Page,
  signUp: (data: { email: string; password: string; name: string }) => Promise<unknown>,
  email = 'ines@marceau.example'
) => {
  await signUp({
    email,
    password: ENROLMENT_PASSWORD,
    name: 'Inès Garnier',
  })
  const enabled = await page.request.post('/api/auth/two-factor/enable', {
    data: { password: ENROLMENT_PASSWORD },
  })
  expect(enabled.status()).toBe(200)
  const { totpURI } = (await enabled.json()) as { totpURI: string }
  const secret = totpURI.match(/secret=([A-Z2-7]+)/)?.[1] ?? ''
  const verified = await page.request.post('/api/auth/two-factor/verify-totp', {
    data: { code: generateSync({ secret }) },
  })
  expect(verified.status()).toBe(200)
  await page.request.post('/api/auth/sign-out')
  await page.context().clearCookies()
  await page.goto('/connexion')
  const form = page.locator('#sign-in')
  await form.locator('input[type="email"]').fill(email)
  await form.locator('input[type="password"]').fill(ENROLMENT_PASSWORD)
  await form.locator('button[type="submit"]').click()
  return form.getByRole('status')
}

/** Walk the French enrolment up to its recovery-codes screen. */
const reachRecoveryCodes = async (page: Page): Promise<void> => {
  await page.goto('/securite')
  await page.locator('input[type="password"]').first().fill(ENROLMENT_PASSWORD)
  await page.getByRole('button', { name: 'Activer la double étape' }).click()
  const secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/)
  await page.locator('input[name="code"]').fill(generateSync({ secret }))
  await page.locator('form:has(input[name="code"]) button[type="submit"]').click()
  // The recovery-codes screen is the one with the "saved them" checkbox
  await expect(page.getByRole('checkbox')).toBeVisible()
}

// ============================================================================
// The last English chrome of a French-only app (GitHub #153)
//
// Five engine strings, on an app whose only language is French: the recorder
// button of an attachment field, the file-type refusal under it, the empty
// grid, the default email and password labels of a sign-in form (and its
// submit, in-flight word and error summary), and the file preview toolbar. Each
// is in the catalogue (`form.recordAudio`, `form.fileTypeNotAccepted`,
// `datatable.noRecords`, `auth.*`, `filePreview.*`), French on a French page,
// renamed under `sovrium.<key>`. The default emails are specified with the mail
// they belong to: `specs/authentication/email-templates.spec.ts` and
// `specs/user-management/admin-user-management/invite-user.spec.ts`.
// ============================================================================

/** A plain zip archive: a file no stage can draw. */
const ARCHIVE_ZIP = Buffer.from('UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==', 'base64')

/** A 1×1 transparent PNG — a file the preview DOES draw, so it carries the toolbar. */
const FACADE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
)

/** Atelier Lumen's French-only journal: voice notes, a sign-in page, an empty grid, a file page. */
const atelierLumenApp = {
  name: 'atelier-lumen-journal',
  // The badge is opted in: its hosted form page must name it in French too.
  badge: true,
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
    translations: { fr: { 'sovrium.auth.email': 'Adresse e-mail professionnelle' } },
  },
  buckets: [
    {
      name: 'messages-vocaux',
      permissions: { upload: ['admin'], download: ['admin'], sign: ['admin'], delete: ['admin'] },
    },
  ],
  tables: [
    {
      id: 501,
      name: 'entrees',
      fields: [
        { id: 1, name: 'titre', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'enregistrement',
          type: 'single-attachment' as const,
          bucket: 'messages-vocaux',
          allowedFileTypes: ['audio/*'],
        },
        {
          id: 3,
          name: 'piece_jointe',
          type: 'single-attachment' as const,
          bucket: 'messages-vocaux',
        },
      ],
      permissions: {
        read: 'all' as const,
        create: 'all' as const,
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'entree',
      title: 'Nouvelle entrée',
      submitTo: { table: 'entrees' },
      fields: [
        { kind: 'table-field' as const, column: 'titre', label: 'Titre', required: true },
        {
          kind: 'table-field' as const,
          column: 'enregistrement',
          label: 'Message vocal',
          recordAudio: {},
        },
      ],
    },
  ],
  pages: [
    {
      name: 'connexion',
      path: '/connexion',
      meta: { lang: 'fr-FR', title: 'Connexion', description: 'Se connecter au journal' },
      components: [
        {
          type: 'form',
          props: { id: 'connexion-form' },
          action: { type: 'auth' as const, method: 'login', strategy: 'email' },
        },
      ],
    },
    {
      name: 'journal',
      path: '/journal',
      meta: { lang: 'fr-FR', title: 'Journal', description: 'Toutes les entrées' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'entrees' },
          columns: [{ field: 'titre' }],
        },
      ],
    },
    {
      name: 'entree-detail',
      path: '/entrees/:id',
      meta: { lang: 'fr-FR', title: 'Entrée', description: 'Une entrée du journal' },
      dataSource: { table: 'entrees', mode: 'single' as const, param: 'id' },
      components: [{ type: 'file-preview', field: 'piece_jointe' }],
    },
  ],
}

/** File one entry carrying `file`, uploaded first; returns its id. */
const fileEntryWith = async (
  page: Page,
  file: { readonly name: string; readonly mimeType: string; readonly buffer: Buffer },
  titre: string
): Promise<string> => {
  const upload = await page.request.post('/api/buckets/messages-vocaux/files', {
    multipart: { file },
  })
  expect(upload.status()).toBe(201)
  const key = ((await upload.json()) as { key: string }).key
  const created = await page.request.post('/api/tables/entrees/records', {
    data: { titre, piece_jointe: { key, name: file.name, type: file.mimeType } },
  })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: number | string }).id)
}

/** File one entry carrying a zip archive, which no stage can draw; returns its id. */
const fileEntryWithArchive = (page: Page): Promise<string> =>
  fileEntryWith(
    page,
    { name: 'plans-atelier.zip', mimeType: 'application/zip', buffer: ARCHIVE_ZIP },
    'Plans de l’atelier'
  )

/** File one entry carrying a picture, which the stage draws under its toolbar; returns its id. */
const fileEntryWithPicture = (page: Page): Promise<string> =>
  fileEntryWith(
    page,
    { name: 'facade.png', mimeType: 'image/png', buffer: FACADE_PNG },
    'Façade sur rue'
  )

test.describe('US-I18N-INTERPRETER-UI-STRINGS: interpreter UI strings localize to the app language', () => {
  // ==========================================================================
  // @spec tests
  // ==========================================================================

  test(
    'APP-I18N-UI-STRINGS-005: the record-drawer save button follows the app language, and a drawer with no title is named by its record in either language',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an en-US app with a table-bound record drawer (`drawer` + `dataSource`), and one record
      await startServerWithSchema(drawerEnApp)
      const created = await page.request.post('/api/tables/tasks/records', {
        data: { title: 'Write the migration', status: 'todo' },
      })
      const id = String(((await created.json()) as { id?: string | number }).id)

      // WHEN: the drawer self-opens for that record
      await page.goto(`/board?record=${id}`)

      // Control: the drawer rendered and loaded its record. It proves the assertions
      // below are reading a real, populated surface rather than an empty or
      // unmounted one. (The value lives in the input's `value`, not in text content,
      // so it is read with toHaveValue.)
      await expect(page.getByRole('dialog')).toBeVisible()
      await expect(page.getByRole('dialog').getByRole('textbox', { name: 'title' })).toHaveValue(
        'Write the migration'
      )

      // THEN: an English app gets English chrome — the drawer's save affordance —
      // and a drawer declaring no title is named by its record's first text
      // field, never by a generic phrase in either language (US-PAGES-OVERLAYS-RECORD-DRAWER-CHROME).
      await expect(page.getByRole('dialog', { name: 'Write the migration' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Enregistrer' })).toHaveCount(0)
      await expect(page.getByRole('dialog', { name: 'Record details' })).toHaveCount(0)
      await expect(page.getByRole('dialog', { name: "Détail de l'enregistrement" })).toHaveCount(0)

      // WHEN: the same drawer is served by a fr-FR app
      await startServerWithSchema(drawerFrApp)
      const frCreated = await page.request.post('/api/tables/tasks/records', {
        data: { title: 'Écrire la migration', status: 'todo' },
      })
      const frId = String(((await frCreated.json()) as { id?: string | number }).id)
      await page.goto(`/board?record=${frId}`)

      // THEN: French apps read French chrome, resolved through the catalog. Without
      // this half, an engine that wrote English everywhere would pass. The drawer is
      // named by its record here too.
      await expect(page.getByRole('dialog', { name: 'Écrire la migration' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeVisible()
    }
  )

  test(
    'APP-I18N-UI-STRINGS-007: the inline select-editor commit and cancel buttons follow the app language',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an en-US grid with an inline select-editor that declares NO
      // saveLabel — so the commit button falls through to the interpreter default
      await startServerWithSchema(editSelectEnApp)
      await executeQuery(["INSERT INTO accounts (email, role) VALUES ('a@example.com', 'member')"])
      await page.goto('/accounts')

      // WHEN: the row's editor is opened
      await page.getByRole('button', { name: 'Change role' }).first().click()

      // Control: the inline editor actually opened. Without it, a missing "Save"
      // button below would be indistinguishable from an editor that never
      // rendered — the assertion would fail for the wrong reason.
      await expect(page.getByRole('combobox', { name: 'Role' })).toBeVisible()

      // THEN: its two controls read English.
      await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Enregistrer' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Annuler' })).toHaveCount(0)

      // WHEN: the same grid is served by a fr-FR app
      await startServerWithSchema(editSelectFrApp)
      await executeQuery(["INSERT INTO accounts (email, role) VALUES ('b@example.com', 'member')"])
      await page.goto('/accounts')
      await page.getByRole('button', { name: 'Change role' }).first().click()
      await expect(page.getByRole('combobox', { name: 'Role' })).toBeVisible()

      // THEN: the French default still applies on a French app.
      await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Annuler' })).toBeVisible()
    }
  )

  // ==========================================================================
  // @regression — the interpreter's chrome localizes end-to-end
  // ==========================================================================

  test(
    'APP-I18N-UI-STRINGS-REGRESSION: the interpreter chrome localizes to the app language (English default, French built-in, author override)',
    { tag: ['@regression', '@domain:internationalization'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      createAuthenticatedUser,
      request,
      serverOutput,
      createAuthenticatedMember,
      signUp,
    }) => {
      test.setTimeout(200_000)

      // ── Story: APP-I18N-UI-STRINGS-CONTROLS-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-I18N-UI-STRINGS-CONTROLS-REGRESSION: every interpreter-supplied control label follows the app language (English default, French built-in) — APP-I18N-UI-STRINGS-005: the record-drawer reads English on an en-US app', async () => {
          await startServerWithSchema(drawerEnApp, { freshDatabase: true })
          const created = await page.request.post('/api/tables/tasks/records', {
            data: { title: 'Write the migration', status: 'todo' },
          })
          const id = String(((await created.json()) as { id?: string | number }).id)
          await page.goto(`/board?record=${id}`)
          await expect(page.getByRole('dialog', { name: 'Write the migration' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
        })

        await test.step('APP-I18N-UI-STRINGS-007: the inline select-editor buttons read English on an en-US app', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(editSelectEnApp)
          await executeQuery([
            "INSERT INTO accounts (email, role) VALUES ('a@example.com', 'member')",
          ])
          await page.goto('/accounts')
          await page.getByRole('button', { name: 'Change role' }).first().click()
          await expect(page.getByRole('combobox', { name: 'Role' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Save' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()
        })

        await test.step('a fr-FR app still reads French on both surfaces', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(drawerFrApp)
          const created = await page.request.post('/api/tables/tasks/records', {
            data: { title: 'Écrire la migration', status: 'todo' },
          })
          const id = String(((await created.json()) as { id?: string | number }).id)
          await page.goto(`/board?record=${id}`)
          await expect(page.getByRole('dialog', { name: 'Écrire la migration' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeVisible()

          await emptyAppTables(executeQuery)
          await startServerWithSchema(editSelectFrApp)
          await executeQuery([
            "INSERT INTO accounts (email, role) VALUES ('b@example.com', 'member')",
          ])
          await page.goto('/accounts')
          await page.getByRole('button', { name: 'Change role' }).first().click()
          await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Annuler' })).toBeVisible()
        })
      }

      // ── Story: APP-I18N-UI-STRINGS-REGRESSION-2 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-I18N-UI-STRINGS-REGRESSION-2: the destructive confirm gate speaks the app’s language end-to-end (English default, French built-in, author override) — APP-I18N-UI-STRINGS-008: an en-US gate dismisses in English', async () => {
          await startServerWithSchema(gateEnApp, { freshDatabase: true })
          await createAuthenticatedUser(GATE_USER)
          await page.goto('/notes')
          await page.locator('#gate-btn').click()
          const dialog = page.getByRole('alertdialog')
          await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
          await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toHaveCount(0)
        })

        await test.step('APP-I18N-UI-STRINGS-008: a fr-FR gate still dismisses in French', async () => {
          await startServerWithSchema(gateFrApp)
          await createAuthenticatedUser({ ...GATE_USER, email: 'reg-gate-fr@example.com' })
          await page.goto('/notes')
          await page.locator('#gate-btn').click()
          const dialog = page.getByRole('alertdialog')
          await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toBeVisible()
        })

        await test.step('APP-I18N-UI-STRINGS-009: an author-supplied English affirm no longer sits beside a French dismiss', async () => {
          await startServerWithSchema(objectGateEnApp)
          await createAuthenticatedUser({ ...GATE_USER, email: 'reg-object@example.com' })
          await page.goto('/runs')
          await page.locator('#object-gate-btn').click()
          const dialog = page.getByRole('alertdialog', { name: 'Retry this run?' })
          await expect(dialog.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
          await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
        })

        await test.step('APP-I18N-UI-STRINGS-010: a centralized translation overrides the built-in dismissal', async () => {
          await startServerWithSchema(gateOverrideApp)
          await createAuthenticatedUser({ ...GATE_USER, email: 'reg-override@example.com' })
          await page.goto('/notes')
          await page.locator('#gate-btn').click()
          const dialog = page.getByRole('alertdialog')
          await expect(dialog.getByRole('button', { name: 'Keep it', exact: true })).toBeVisible()
        })
      }

      // ── Story: APP-I18N-UI-STRINGS-REGRESSION-3 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { grid } =
          await test.step('APP-I18N-UI-STRINGS-REGRESSION-3: the engine chrome and $t: field labels follow the page language end-to-end', async () => {
            await startServerWithSchema(backOfficeApp, { freshDatabase: true })
            await executeQuery(CLIENT_SEED)
            const grid = page.getByTestId('client-grid')
            return { grid }
          })

        await test.step('APP-I18N-UI-STRINGS-011: the grid writes no English control caption', async () => {
          await page.goto('/fr/clients')
          await expect(grid.getByText('2 lignes', { exact: true })).toBeVisible()
          for (const english of ['Filter', 'Sort', 'Export', 'Refresh']) {
            await expect(grid.getByRole('button', { name: english, exact: true })).toHaveCount(0)
          }
        })

        await test.step('APP-I18N-UI-STRINGS-012: the grid pager reads French', async () => {
          // Twelve clients: two pages at ten, so the grid draws its pager
          await executeQuery(CLIENT_SEED_MORE)
          await page.reload()
          await expect(grid.locator('[data-pagination]')).toContainText('1–10 sur 12')
          await expect(grid.locator('[data-pagination]')).toContainText('Page 1 sur 2')
          await expect(grid.getByRole('button', { name: 'Page suivante' })).toHaveText('Suivant')
        })

        await test.step('APP-I18N-UI-STRINGS-016: the default search placeholder is French', async () => {
          await expect(page.getByRole('searchbox')).toHaveAttribute('placeholder', 'Rechercher…')
        })

        await test.step('APP-I18N-UI-STRINGS-018: a $t: field label heads its grid column', async () => {
          await expect(grid.getByRole('columnheader', { name: 'Société' })).toBeVisible()
        })

        await test.step('APP-I18N-UI-STRINGS-013: the edit form submits and refuses in French', async () => {
          await page.goto('/fr/clients/1/edit')
          const form = page.locator('#new-client-form')
          await expect(form.locator('button[type="submit"]')).toHaveText('Mettre à jour')
          await form.getByLabel('Société').fill('')
          await form.locator('button[type="submit"]').click()
          await expect(form.locator('[data-error="company"]')).toHaveText(
            'Ce champ est obligatoire'
          )
        })

        await test.step('APP-I18N-UI-STRINGS-019: a $t: field label labels its form control', async () => {
          await expect(page.locator('form#new-client-form').getByLabel('Société')).toBeVisible()
        })

        await test.step('APP-I18N-UI-STRINGS-020: a $t: field label names the field in a drawer', async () => {
          await page.goto('/fr/client-file?record=1')
          await expect(page.getByRole('dialog')).toContainText('Société')
        })

        await test.step('APP-I18N-UI-STRINGS-017: a list announces its loading in French', async () => {
          await page.route('**/api/tables/approvals/records**', (route) =>
            route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
          )
          await serveWithoutPageData(page, '/fr/queue')
          await page.goto('/fr/queue')
          await expect(page.locator('#approval-queue').getByRole('alert')).toContainText(
            'Impossible de charger la liste'
          )
          await page.unroute('**/api/tables/approvals/records**')
        })

        await test.step('APP-I18N-UI-STRINGS-015: the comment composer reads French', async () => {
          await createAuthenticatedUser(COMMENTER)
          await request.post('/api/tables/briefs/records', {
            data: { title: 'Campagne de printemps' },
          })
          await page.goto('/fr/brief')
          await expect(page.getByRole('button', { name: 'Publier le commentaire' })).toBeVisible()
        })

        await test.step('APP-I18N-UI-STRINGS-021: the default address stays English', async () => {
          await page.goto('/clients')
          await expect(grid.locator('[data-pagination]')).toContainText('Page 1 of 2')
          await expect(grid.getByRole('columnheader', { name: 'Company' })).toBeVisible()
        })

        await test.step('APP-I18N-UI-STRINGS-022: a hosted form labels its controls by column label', async () => {
          // The back office's tables hold rows; booting an app that no longer
          // declares them refuses to drop populated tables, so empty them first.
          await emptyAppTables(executeQuery)
          await startServerWithSchema(frenchContactFormApp)
          await page.goto('/forms/contact')
          await expect(page.locator('form').getByLabel('Société')).toBeVisible()
        })

        await test.step('APP-I18N-UI-STRINGS-014: a hosted form fails in French on a French app', async () => {
          await page.route('**/api/forms/contact/submissions*', (route) =>
            route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
          )
          await page.goto('/forms/contact')
          await page.locator('input[name="company"]').fill('Atelier Aubert')
          await page.locator('input[name="email"]').fill('bonjour@aubert.example')
          await page.locator('form button[type="submit"]').click()
          await expect(page.getByText("L'envoi a échoué.")).toBeVisible()
        })
      }

      // ── Story: APP-I18N-UI-STRINGS-REGRESSION-4 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        // The server log spans every boot of this test; this story reads only its own.
        const outputBefore = serverOutput().length

        await test.step('APP-I18N-UI-STRINGS-REGRESSION-4: engine strings are overridden under the sovrium. prefix, and the last English chrome follows a French page — APP-I18N-UI-STRINGS-027: the prefixed spelling of a shipped key wins', async () => {
          await startServerWithSchema(bothSpellingsApp, { freshDatabase: true })
          await openTaskDrawer(page, 'Write the migration')
          await expect(page.getByRole('button', { name: 'Store task' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Save task' })).toHaveCount(0)
          const { stderr } = await validateApp(prefixedOnlyApp)
          expect(stderr).not.toContain(UNPREFIXED_NOTICE)
        })

        await test.step('APP-I18N-UI-STRINGS-026: the server reports the bare spelling once', async () => {
          const notices = serverOutput()
            .slice(outputBefore)
            .split('\n')
            .filter((line) => line.includes(UNPREFIXED_NOTICE))
          expect(notices).toHaveLength(1)
          expect(notices[0]).toContain('sovrium.recordDrawer.save')
        })

        await test.step('APP-I18N-UI-STRINGS-025: validate keeps a bare shipped key valid and says to prefix it', async () => {
          const { exitCode, stdout, stderr } = await validateApp(overrideApp)
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid configuration')
          expect(stderr).toContain(UNPREFIXED_NOTICE)
          expect(stderr).toContain('sovrium.recordDrawer.save')
        })

        await test.step('APP-I18N-UI-STRINGS-023: the sovrium. prefix renames the engine button', async () => {
          // A fresh database: an earlier step wrote a task, and this app declares none.
          await startServerWithSchema(
            studioApp({ 'sovrium.form.submit': 'Send request', 'form.submit': 'Book a call' }),
            { freshDatabase: true }
          )
          await page.goto('/forms/contact')
          await expect(page.locator('form button[type="submit"]')).toHaveText('Send request')
        })

        await test.step('APP-I18N-UI-STRINGS-024: the author’s own form.submit stays the author’s', async () => {
          await page.goto('/')
          await expect(page.locator('#hero-cta')).toHaveText('Book a call')
        })

        await test.step('APP-I18N-UI-STRINGS-028: the edit form clears a link in French', async () => {
          await startServerWithSchema(atelierApp)
          await executeQuery(ATELIER_ROWS)
          await createAuthenticatedMember(DESIGNER)
          await page.goto('/missions/1/edit')
          await expect(
            page.locator('form#mission-form').getByRole('button', { name: 'Effacer Client' })
          ).toHaveText('Effacer')
        })

        await test.step('APP-I18N-UI-STRINGS-029: the drawer clears a link in French', async () => {
          await page.goto('/missions?record=1')
          await expect(
            page
              .getByRole('dialog', { name: 'Mission' })
              .getByRole('button', { name: 'Effacer Client' })
          ).toHaveText('Effacer')
        })

        await test.step('APP-I18N-UI-STRINGS-030: the palette creates in French', async () => {
          await page.keyboard.press('Escape')
          await page.keyboard.press('Control+k')
          await page.locator('[data-command-action="create-record:clients"]').click()
          const dialog = page.locator('[data-create-record-dialog="clients"]')
          await expect(dialog.getByRole('heading')).toHaveText('Nouvel enregistrement dans clients')
          await expect(dialog.getByLabel('Nom')).toBeVisible()
          await expect(dialog.getByRole('button', { name: 'Créer' })).toBeVisible()
        })

        await test.step('APP-I18N-UI-STRINGS-031: an automation form submits in French', async () => {
          await page.goto('/rapports')
          const submit = page.locator('#report-form button[type="submit"]')
          await expect(submit).toHaveText('Envoyer')
          await expect(submit).toBeEnabled()
        })
      }

      {
        await test.step('APP-I18N-UI-STRINGS-REGRESSION-5: the two-step enrolment and the passkey rename field follow a French page', async () => {
          await startServerWithSchema(
            frenchSecurityApp({
              'sovrium.twoFactor.done': 'C’est noté',
              'sovrium.datatable.passkeyName': 'Nom de la clé',
            }),
            { env: PASSKEY_SERVER_ENV, freshDatabase: true }
          )
          await signUp({
            email: 'ines@marceau.example',
            password: ENROLMENT_PASSWORD,
            name: 'Inès Garnier',
          })
        })

        await test.step('APP-I18N-UI-STRINGS-032: the enrolment screens are French', async () => {
          await reachRecoveryCodes(page)
          await expect(page.getByRole('list', { name: 'Recovery codes' })).toHaveCount(0)
          await expect(page.getByRole('button', { name: 'C’est noté' })).toBeVisible()
        })

        await test.step('APP-I18N-UI-STRINGS-033: the passkey rename field is French', async () => {
          await addVirtualAuthenticator(page)
          await page.goto('/securite')
          await page.locator('form').nth(1).getByRole('button').click()
          const grid = page.getByRole('table', { name: 'Clés d’accès' })
          await expect(grid.getByLabel('Nom de la clé')).toBeVisible()
        })
      }

      {
        await test.step('APP-I18N-UI-STRINGS-REGRESSION-6: the two-step sign-in message follows a French page and an author’s translation', async () => {
          await startServerWithSchema(
            frenchTwoStepSignInApp({
              'sovrium.twoFactor.pendingSignIn':
                'Mot de passe accepté — il manque le code de votre téléphone',
            }),
            { freshDatabase: true }
          )
        })

        await test.step('APP-I18N-UI-STRINGS-034: the pending-code message reads the author’s French', async () => {
          const banner = await signInOwingACode(page, signUp)
          await expect(banner).toHaveText(
            'Mot de passe accepté — il manque le code de votre téléphone'
          )
          await expect(page.getByText(PENDING_SIGN_IN_EN)).toHaveCount(0)
        })

        await test.step('APP-I18N-UI-STRINGS-035: the expired notice and its link back are French', async () => {
          await startServerWithSchema(frenchCodePageApp(), { freshDatabase: true })
          await page.context().clearCookies()
          await page.goto('/double-etape')
          const form = page.locator('#second-step')
          await expect(form.getByText(ATTEMPT_EXPIRED_FR)).toBeVisible()
          await expect(form.getByRole('link', { name: SIGN_IN_AGAIN_FR })).toHaveAttribute(
            'href',
            '/connexion'
          )
        })
      }

      {
        // Story: APP-I18N-UI-STRINGS-REGRESSION-7
        await test.step('APP-I18N-UI-STRINGS-REGRESSION-7: boot its app', async () => {
          await startServerWithSchema(atelierLumenApp, { freshDatabase: true })
        })

        await test.step('APP-I18N-UI-STRINGS-036: the recorder button and the file-type refusal are French', async () => {
          await page.goto('/forms/entree')
          await expect(page.getByTestId('record-audio-enregistrement')).toHaveText(
            'Enregistrer un audio'
          )
          await expect(page.getByTestId('sovrium-badge')).toHaveText('Construit avec Sovrium')
          await page.locator('input[type="file"][name="enregistrement"]').setInputFiles({
            name: 'notes.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('Penser à commander le lin.'),
          })
          await expect(
            page.locator('[data-field-name="enregistrement"] [data-field-error]')
          ).toHaveText('Type de fichier refusé : text/plain')
        })

        await test.step('APP-I18N-UI-STRINGS-037: the empty grid names its table in French', async () => {
          await page.goto('/journal')
          await expect(
            page.getByText('Aucun enregistrement dans Entrees pour l’instant', { exact: true })
          ).toBeVisible()
          await expect(page.getByText('No records found')).toHaveCount(0)
          await expect(page.getByText('has no records yet')).toHaveCount(0)
        })

        await test.step('APP-I18N-UI-STRINGS-038: the sign-in form is French, its email label renamed', async () => {
          await page.goto('/connexion')
          const form = page.locator('#connexion-form')
          await expect(form.getByLabel('Adresse e-mail professionnelle')).toBeVisible()
          await expect(form.getByLabel('Mot de passe', { exact: true })).toBeVisible()
          await form.locator('button[type="submit"]').click()
          await expect(form.getByRole('alert')).toContainText('Corrigez les erreurs suivantes :')
        })

        await test.step('APP-I18N-UI-STRINGS-039: the file preview toolbar and the item for an undrawable file are French', async () => {
          await createAuthenticatedAdmin()
          const picture = await fileEntryWithPicture(page)
          await page.goto(`/entrees/${picture}`)
          await expect(
            page
              .getByRole('region', { name: 'facade.png' })
              .getByRole('toolbar', { name: 'Outils pour facade.png' })
          ).toBeVisible()
          const archive = await fileEntryWithArchive(page)
          await page.goto(`/entrees/${archive}`)
          const stage = page.getByRole('region', { name: 'plans-atelier.zip' })
          await expect(stage.getByRole('button', { name: 'Télécharger' })).toBeVisible()
          await expect(stage.getByRole('button', { name: 'Download' })).toHaveCount(0)
        })
      }

      // ── Story: an endpoint form follows the page language ──
      const subscribe = async (
        lang: 'en' | 'fr',
        words: { readonly rest: string; readonly pending: string },
        email: string
      ) => {
        await startServerWithSchema(newsletterApp(lang), { freshDatabase: true })
        const held = await holdRequests(page, '**/api/newsletter/subscribers', {
          answer: { status: 201, body: { subscribed: true } },
        })
        await page.goto('/newsletter')
        const submit = page.locator('#newsletter-form button[type="submit"]')
        await expectAtRest(submit, words.rest)
        await page.getByLabel('Email').fill(email)
        await submit.click()
        await expectInFlight(submit, words.pending)
        held.release()
        await expectAtRest(submit, words.rest)
        await page.unroute('**/api/newsletter/subscribers')
      }

      await test.step('APP-I18N-UI-STRINGS-040: a French endpoint form reads Envoyer and Envoi…', async () => {
        await subscribe('fr', { rest: 'Envoyer', pending: 'Envoi…' }, 'camille.roux@fr.example')
      })

      await test.step('APP-I18N-UI-STRINGS-041: an English endpoint form reads Submit and Sending…', async () => {
        await subscribe('en', { rest: 'Submit', pending: 'Sending…' }, 'sam.taylor@uk.example')
      })

      // ── Story: APP-I18N-UI-STRINGS-REGRESSION-8 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-I18N-UI-STRINGS-REGRESSION-8: an override of a retired engine key is reported, never refused, until the key is removed — APP-I18N-UI-STRINGS-042: validate reports the retired key once, and the config stays valid', async () => {
          const { exitCode, stdout, stderr } = await validateApp(retiredKeyApp)
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid configuration')
          const notices = stderr.split('\n').filter((line) => line.includes(RETIRED_NOTICE))
          expect(notices).toHaveLength(1)
          expect(notices[0]).toContain(
            "languages.translations.fr['sovrium.filePreview.cannotShow']"
          )
          expect(notices[0]).not.toContain('recordDrawer.save')
        })

        // The server log spans every boot of this test; this story reads only its own.
        const outputBefore = serverOutput().length

        await test.step('APP-I18N-UI-STRINGS-042: the server reports the retired key once, and the rest of the translation applies', async () => {
          await startServerWithSchema(retiredKeyApp, { freshDatabase: true })
          await openTaskDrawer(page, 'Écrire la migration')
          const serverNotices = serverOutput()
            .slice(outputBefore)
            .split('\n')
            .filter((line) => line.includes(RETIRED_NOTICE))
          expect(serverNotices).toHaveLength(1)
          await expect(page.getByRole('button', { name: 'Valider la tâche' })).toBeVisible()
        })
      }

      // ── Story: APP-I18N-UI-STRINGS-REGRESSION-9 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-I18N-UI-STRINGS-REGRESSION-9: boot the French order book, holding three orders', async () => {
          await startServerWithSchema(orderBookApp('fr'), { freshDatabase: true })
          await createAuthenticatedAdmin()
          await fileOrders(page)
        })

        await test.step('APP-I18N-UI-STRINGS-043: the grid names its selection checkboxes and titles its sort control in French', async () => {
          await page.goto('/commandes')
          await expect(orderRows(page)).toHaveCount(3)
          const grid = page.getByTestId('order-grid')
          await expect(
            grid.getByRole('checkbox', { name: 'Sélectionner toutes les lignes' })
          ).toBeVisible()
          await expect(
            grid.getByRole('checkbox', { name: 'Sélectionner la ligne 1', exact: true })
          ).toBeVisible()
          const sort = clientSort(page)
          await expect(sort).toHaveAttribute('title', 'Trier par ordre croissant')
          await sort.click()
          await expect(sort).toHaveAttribute('title', 'Trier par ordre décroissant')
          await sort.click()
          await expect(sort).toHaveAttribute('title', 'Retirer le tri')
        })

        await test.step('APP-I18N-UI-STRINGS-044: the filter bar adds a filter and names a condition’s remove button in French', async () => {
          await page.goto('/commandes')
          await waitForIslandReady(page, '[data-island="filter-bar"]')
          await expect(orderRows(page)).toHaveCount(3)
          const bar = page.getByTestId('order-filters')
          await bar.getByRole('button', { name: 'Ajouter un filtre' }).click()
          await expect(bar.getByRole('dialog', { name: 'Ajouter un filtre' })).toBeVisible()
          await bar.locator('[data-filter-field-select]').last().selectOption('ville')
          await bar.locator('[data-filter-operator-select]').last().selectOption('contains')
          await bar.locator('[data-filter-value-input]').last().fill('Lyon')
          await commitFilterRow(bar)
          await expect(orderRows(page)).toHaveCount(2)
          await bar.getByRole('button', { name: 'Retirer le filtre Ville' }).click()
          await expect(orderRows(page)).toHaveCount(3)
        })

        await test.step('APP-I18N-UI-STRINGS-045: the breadcrumb landmark and the theme toggle are named in French', async () => {
          await expect(page.getByRole('navigation', { name: 'Fil d’Ariane' })).toContainText(
            'Accueil'
          )
          await expect(page.getByRole('button', { name: 'Changer de thème' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Toggle theme' })).toHaveCount(0)
        })

        await test.step('APP-I18N-UI-STRINGS-046: a KPI still loading announces its status in French', async () => {
          const release = await holdOrderCountRead(page)
          await page.goto('/tableau')
          const kpi = page.getByTestId('order-count')
          await expect(kpi).toHaveAttribute('data-kpi-state', 'loading')
          await expect(
            kpi.getByRole('status', { name: 'Chargement de l’indicateur…' })
          ).toBeVisible()
          release()
          await expect(kpi.getByRole('status')).toHaveCount(0)
          await release.stop()
        })

        await test.step('APP-I18N-UI-STRINGS-047: the English order book keeps the English names', async () => {
          await startServerWithSchema(orderBookApp('en'), { freshDatabase: true })
          await createAuthenticatedAdmin()
          await fileOrders(page)
          await page.goto('/commandes')
          await expect(orderRows(page)).toHaveCount(3)
          const grid = page.getByTestId('order-grid')
          await expect(
            grid.getByRole('checkbox', { name: 'Select all rows', exact: true })
          ).toBeVisible()
          await expect(clientSort(page)).toHaveAttribute('title', 'Sort ascending')
          await expect(
            page.getByRole('navigation', { name: 'Breadcrumb', exact: true })
          ).toBeVisible()
          await expect(
            page.getByRole('button', { name: 'Toggle theme', exact: true })
          ).toBeVisible()
        })
      }
    }
  )
})

// ============================================================================
// AC8..AC10 — THE DESTRUCTIVE CONFIRM GATE
//
// Every confirm dialog in the product takes its two labels from the catalogue
// (`confirmGate.confirm`, `confirmGate.cancel`), on each of the paths that draw
// one: the React islands (`inline-confirm-dialog.tsx`), the vanilla-DOM gates
// (`client.ts`, `confirm-gate-runtime.ts`), whose trigger the server renders and
// stamps with the resolved labels, and the last-resort constant of a trigger
// that stamps nothing, which is the ENGLISH default.
//
// Each spec below asserts BOTH halves — English on an `en-US` app, French on a
// `fr-FR` app — so one hard-coded language fails one of them.
// ============================================================================

/** A page-level confirm gate declared with NO label overrides, so both buttons fall through to the interpreter defaults. */
const gateComponents = (lang: string) =>
  [
    {
      type: 'button',
      content: lang === 'fr-FR' ? 'Supprimer la note' : 'Delete note',
      props: { id: 'gate-btn' },
      confirm: { message: lang === 'fr-FR' ? 'Action irréversible.' : 'This cannot be undone.' },
      action: {
        type: 'fetch',
        method: 'POST',
        url: '/api/tables/notes/records',
        body: { text: 'gated' },
      },
    },
  ] as const

/** en-US app carrying a standalone confirm-gated button (no label overrides). */
const gateEnApp = {
  name: 'i18n-confirm-gate-en',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    { id: 301, name: 'notes', fields: [{ name: 'text', type: 'single-line-text' as const }] },
  ],
  pages: [
    {
      id: '1',
      name: 'notes',
      path: '/notes',
      meta: { lang: 'en-US', title: 'Notes', description: 'Notes' },
      components: gateComponents('en-US'),
    },
  ],
} as const

/**
 * The same page served by a fr-FR app — the half one hard-coded language would
 * fail.
 */
const gateFrApp = {
  name: 'i18n-confirm-gate-fr',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    { id: 302, name: 'notes', fields: [{ name: 'text', type: 'single-line-text' as const }] },
  ],
  pages: [
    {
      id: '1',
      name: 'notes',
      path: '/notes',
      meta: { lang: 'fr-FR', title: 'Notes', description: 'Notes' },
      components: gateComponents('fr-FR'),
    },
  ],
} as const

/**
 * An object-form gate that overrides ONLY the confirm label, leaving the dismissal to the
 * interpreter.
 */
const objectGateComponents = (confirmLabel: string, message: string) =>
  [
    {
      type: 'button',
      content: 'Retry',
      props: { id: 'object-gate-btn' },
      confirm: { title: 'Retry this run?', message, confirmLabel },
      action: {
        type: 'fetch',
        method: 'POST',
        url: '/api/tables/notes/records',
        body: { text: 'retried' },
      },
    },
  ] as const

const objectGateEnApp = {
  name: 'i18n-confirm-object-en',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    { id: 303, name: 'notes', fields: [{ name: 'text', type: 'single-line-text' as const }] },
  ],
  pages: [
    {
      id: '1',
      name: 'runs',
      path: '/runs',
      meta: { lang: 'en-US', title: 'Runs', description: 'Runs' },
      components: objectGateComponents('Retry', 'The run will be fired again.'),
    },
  ],
} as const

/** An en-US app whose author OVERRIDES the built-in dismissal through centralized translations. */
const gateOverrideApp = {
  name: 'i18n-confirm-gate-override',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const }],
    translations: { en: { 'confirmGate.cancel': 'Keep it' } },
  },
  tables: [
    { id: 304, name: 'notes', fields: [{ name: 'text', type: 'single-line-text' as const }] },
  ],
  pages: [
    {
      id: '1',
      name: 'notes',
      path: '/notes',
      meta: { lang: 'en-US', title: 'Notes', description: 'Notes' },
      components: gateComponents('en-US'),
    },
  ],
} as const

const GATE_USER = {
  email: 'gate-user@example.com',
  password: 'GatePass123!',
  name: 'Gate User',
} as const

test.describe('US-I18N-INTERPRETER-UI-STRINGS: the destructive confirm gate follows the app language', () => {
  test(
    'APP-I18N-UI-STRINGS-008: the confirm gate’s dismiss button follows the app language on the vanilla-DOM path',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an en-US page with a confirm-gated button that overrides NEITHER
      // label, so both fall through to the interpreter defaults.
      await startServerWithSchema(gateEnApp)
      await createAuthenticatedUser(GATE_USER)
      await page.goto('/notes')

      // WHEN: the gate opens.
      await page.locator('#gate-btn').click()

      // Control: the gate actually opened. Without it, a missing "Cancel" below
      // would be indistinguishable from a dialog that never rendered — the
      // assertion would fail for the right reason by accident.
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('This cannot be undone.')

      // THEN: the dismissal reads English — its visible text AND its accessible
      // name, which are set apart and so can drift independently.
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toHaveCount(0)

      // WHEN: the same page is served by a fr-FR app.
      await startServerWithSchema(gateFrApp)
      await createAuthenticatedUser({ ...GATE_USER, email: 'gate-user-fr@example.com' })
      await page.goto('/notes')
      await page.locator('#gate-btn').click()

      // THEN: a French app reads French. This half is what one hard-coded language
      // would fail.
      const frDialog = page.getByRole('alertdialog')
      await expect(frDialog).toBeVisible()
      await expect(frDialog.getByRole('button', { name: 'Annuler', exact: true })).toBeVisible()
      await expect(frDialog.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-009: an object-form gate that overrides only the confirm label no longer renders an English affirm beside a French dismiss',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a `confirm` object naming its affirm button in English and leaving
      // the dismissal to the interpreter.
      await startServerWithSchema(objectGateEnApp)
      await createAuthenticatedUser({ ...GATE_USER, email: 'object-gate@example.com' })
      await page.goto('/runs')

      // WHEN: the gate opens.
      await page.locator('#object-gate-btn').click()

      // Control: the object gate opened with its separate title, so the button
      // assertions below are about the LABELS and not about the gate form.
      const dialog = page.getByRole('alertdialog', { name: 'Retry this run?' })
      await expect(dialog).toBeVisible()

      // THEN: both buttons speak one language.
      await expect(dialog.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-010: declaring languages.translations[lang]["confirmGate.cancel"] overrides the built-in dismissal',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an en-US app that renames the dismissal through centralized
      // translations — the same precedence rule every other interpreter string
      // obeys (author override > built-in catalog > English default).
      await startServerWithSchema(gateOverrideApp)
      await createAuthenticatedUser({ ...GATE_USER, email: 'gate-override@example.com' })
      await page.goto('/notes')

      // WHEN: the gate opens.
      await page.locator('#gate-btn').click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toBeVisible()

      // THEN: the authored string wins over the built-in English default. A gate
      // whose label were resolved but not OVERRIDABLE would satisfy AC8 and
      // still leave the author unable to say "Keep it" instead of "Cancel".
      await expect(dialog.getByRole('button', { name: 'Keep it', exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'Annuler', exact: true })).toHaveCount(0)
    }
  )
})

// ============================================================================
// AC11..AC22 — THE ENGINE CHROME
//
// Every string the engine writes on an author's page — the grid toolbar and
// pager, a form's default submit label and required-field message, the
// comment composer, a search box's default placeholder, a list's loading and
// failure notices — resolves through the server catalogue
// (`INTERPRETER_UI_STRINGS`, `resolveInterpreterString`), the same one AC1..AC10
// use, so an author can override any of them with
// `languages.translations[<lang>][<key>]`.
//
// Every spec below reads the app at its `/fr/` address, which is how a bilingual
// app is read in French: the page pins nothing French, the URL names the
// language. The `/en/`-less default address is the control
// (APP-I18N-UI-STRINGS-021): neither language is traded for the other.
//
// Where a surface carries another French string, the spec asserts it too, as a
// CONTROL: it proves the island learnt the page language, so a failure on the
// other strings is attributable to those strings and nothing else. (The grid
// draws no toolbar: its search box is a page component, and the words the grid
// writes itself are its pager's.)
//
// AC18..AC20 pin a contract rather than a string: a field's `label` written as
// a `$t:` key renders the active language's text on every surface that shows
// that field — the grid column header, the form control's label, the record
// drawer's field label. AC22 guards the hosted form's half of the same rule:
// its controls are labelled by the column's `label`, never its raw `name`. The
// specs assert rendered text only; the wording of each engine string is
// ratified in the user story.
// ============================================================================

/** The two languages every AC11..AC22 app declares, English first (the default). */
const BILINGUAL = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
  ],
  translations: {
    en: {
      'clients.company': 'Company',
      'clients.email': 'Email address',
    },
    fr: {
      'clients.company': 'Société',
      'clients.email': 'Adresse e-mail',
    },
  },
}

const OPEN_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/**
 * A bilingual back office: a client book whose field labels are `$t:` keys, a
 * grid showing every optional toolbar control, a create form, a record drawer,
 * a commented brief and an approvals list.
 */
const backOfficeApp = {
  name: 'i18n-engine-chrome',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: BILINGUAL,
  tables: [
    {
      id: 401,
      name: 'clients',
      permissions: OPEN_ACCESS,
      fields: [
        {
          name: 'company',
          type: 'single-line-text' as const,
          label: '$t:clients.company',
          required: true,
        },
        { name: 'email', type: 'single-line-text' as const, label: '$t:clients.email' },
      ],
    },
    {
      id: 402,
      name: 'briefs',
      permissions: { read: 'all', create: 'authenticated', comment: 'authenticated' } as const,
      fields: [{ name: 'title', type: 'single-line-text' as const }],
    },
    {
      id: 403,
      name: 'approvals',
      permissions: { read: 'all' } as const,
      fields: [{ name: 'request', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    {
      name: 'clients',
      path: '/clients',
      meta: { title: 'Clients', description: 'Client book' },
      components: [
        // The search box, composed above the grid with no placeholder of its
        // own: the engine writes the default one, in the page's language.
        {
          type: 'search-input' as const,
          publishes: { bindTo: 'clients', param: 'q' },
        },
        {
          type: 'table' as const,
          props: { 'data-testid': 'client-grid' },
          dataSource: { table: 'clients', bindTo: 'clients', sharedFilter: {} },
          pagination: { pageSize: 10 },
          columns: [{ field: 'company' }, { field: 'email' }],
        },
      ],
    },
    {
      // The page form edits a client; adding one is a `forms[]` entry, whose
      // French chrome APP-I18N-UI-STRINGS-014 and -022 hold.
      name: 'edit-client',
      path: '/clients/:id/edit',
      meta: { title: 'Edit client', description: 'Correct a client' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'new-client-form' },
          dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
          action: { type: 'crud' as const, operation: 'update' as const, table: 'clients' },
        },
      ],
    },
    {
      name: 'client-file',
      path: '/client-file',
      meta: { title: 'Client', description: 'One client' },
      components: [
        {
          type: 'sheet' as const,
          id: 'client-detail',
          canEdit: false,
          dataSource: { table: 'clients' },
          recordFields: [
            { name: 'company', type: 'single-line-text' },
            { name: 'email', type: 'single-line-text' },
          ],
        },
      ],
    },
    {
      name: 'brief',
      path: '/brief',
      meta: { title: 'Brief', description: 'The spring campaign brief' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Brief' },
        {
          type: 'comments' as const,
          props: { table: 'briefs', recordId: '1', limit: 20, sort: 'newest' },
        },
      ],
    },
    {
      name: 'queue',
      path: '/queue',
      meta: { title: 'Queue', description: 'Approvals waiting on you' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'approval-queue' },
          dataSource: { table: 'approvals' },
          listDisplay: { itemTemplate: { title: '$record.request' } },
        },
      ],
    },
  ],
} as const

/**
 * A hosted contact form on an app whose DEFAULT language is French, so
 * `/forms/contact` is read in French. No `onError` is declared: the failure
 * the reader sees is the engine's own default.
 */
const frenchContactFormApp = {
  name: 'i18n-engine-chrome-form',
  languages: {
    default: 'fr',
    supported: [
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
    ],
  },
  tables: [
    {
      id: 404,
      name: 'leads',
      fields: [
        { name: 'company', type: 'single-line-text' as const, label: 'Société', required: true },
        { name: 'email', type: 'email' as const, label: 'E-mail', required: true },
      ],
      permissions: {
        read: 'all',
        comment: 'all',
        create: 'all',
        update: 'all',
        delete: 'all',
      } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'company', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
    },
  ],
}

const CLIENT_SEED = [
  "INSERT INTO clients (company, email) VALUES ('Maison Verlaine', 'contact@verlaine.example')",
  "INSERT INTO clients (company, email) VALUES ('Atelier Aubert', 'bonjour@aubert.example')",
]

/**
 * Ten more clients: twelve in all, two pages at the client grid's ten. A grid
 * whose rows fit on one page draws a count line and no pager, so the pager's
 * own strings (`-012`, `-021`) are read on a grid that spans pages.
 */
const CLIENT_SEED_MORE = [
  "INSERT INTO clients (company, email) SELECT 'Client ' || lpad(g::text, 2, '0'), 'client' || g || '@exemple.example' FROM generate_series(3, 12) AS g",
]

const COMMENTER = {
  name: 'Claire Martin',
  email: 'claire@atelier.example',
  password: 'ClairePass123!',
} as const

test.describe('US-I18N-INTERPRETER-UI-STRINGS: the engine chrome follows the page language', () => {
  test(
    'APP-I18N-UI-STRINGS-011: the grid writes no English control caption at a /fr/ address',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bilingual app whose client grid is paged, with a search box
      // composed above it
      await startServerWithSchema(backOfficeApp)
      await executeQuery(CLIENT_SEED)

      // WHEN: a French reader opens the grid at its French address
      await page.goto('/fr/clients')
      const grid = page.getByTestId('client-grid')

      // THEN: the line the grid draws itself — its two clients fit one page,
      // so it counts them rather than paging — reads French, which proves the
      // island knows the language
      await expect(grid.getByText('2 lignes', { exact: true })).toBeVisible()
      await expect(grid).not.toContainText('2 rows')

      // AND: no English control caption is left in the grid
      for (const english of ['Filter', 'Sort', 'Export', 'Refresh']) {
        await expect(grid.getByRole('button', { name: english, exact: true })).toHaveCount(0)
      }
    }
  )

  test(
    'APP-I18N-UI-STRINGS-012: the grid pager reads French at a /fr/ address',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the bilingual client grid, paged by ten, holding twelve clients
      // (two pages)
      await startServerWithSchema(backOfficeApp)
      await executeQuery([...CLIENT_SEED, ...CLIENT_SEED_MORE])

      // WHEN: a French reader opens the grid at its French address
      await page.goto('/fr/clients')
      const pager = page.getByTestId('client-grid').locator('[data-pagination]')
      await expect(page.getByRole('cell', { name: 'Maison Verlaine' })).toBeVisible()

      // THEN: the range summary and the page label count in French
      await expect(pager).toContainText('1–10 sur 12')
      await expect(pager).toContainText('Page 1 sur 2')

      // AND: the step buttons are named and captioned in French
      await expect(pager.getByRole('button', { name: 'Page précédente' })).toHaveText('Précédent')
      await expect(pager.getByRole('button', { name: 'Page suivante' })).toHaveText('Suivant')
      await expect(pager).not.toContainText(' of ')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-013: an edit form names its default submit button and its required-field message in French at a /fr/ address',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bilingual app with an edit form over a client, whose company is
      // required and whose submit button declares no label of its own
      await startServerWithSchema(backOfficeApp)
      await executeQuery(CLIENT_SEED)

      // WHEN: a French reader opens the form at its French address
      await page.goto('/fr/clients/1/edit')
      const form = page.locator('form#new-client-form')

      // THEN: the default submit button reads « Mettre à jour », not "Update"
      const submit = form.locator('button[type="submit"]')
      await expect(submit).toHaveText('Mettre à jour')

      // WHEN: the reader clears the company and submits
      await form.getByLabel('Société').fill('')
      await submit.click()

      // THEN: the missing field is refused in French
      await expect(form.locator('[data-error="company"]')).toHaveText('Ce champ est obligatoire')
      await expect(form).not.toContainText('This field is required')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-014: a hosted form names its submit button, refuses a missing field and reports a failed submission in French on a French app',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted contact form on an app whose default language is French,
      // declaring no `onError`, and a server that refuses the submission
      await startServerWithSchema(frenchContactFormApp)
      // The trailing `*` admits a query string: on an app that declares
      // languages the form's action carries `?lang=<page language>`.
      await page.route('**/api/forms/contact/submissions*', (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
      )

      // WHEN: a reader opens the form
      await page.goto('/forms/contact')
      const submit = page.locator('form button[type="submit"]')

      // THEN: its default submit button reads French
      await expect(submit).toHaveText('Envoyer')

      // WHEN: the reader submits without the company
      await page.locator('input[name="email"]').fill('bonjour@aubert.example')
      await submit.click()

      // THEN: the missing field is refused in French
      await expect(page.getByText(/est obligatoire/)).toBeVisible()
      await expect(page.getByText(/is required/)).toHaveCount(0)

      // WHEN: the reader completes the form and the server refuses it
      await page.locator('input[name="company"]').fill('Atelier Aubert')
      await submit.click()

      // THEN: the engine's default failure message is French
      await expect(page.getByText("L'envoi a échoué.")).toBeVisible()
      await expect(page.getByText('Submission failed.')).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-015: the comment composer reads French at a /fr/ address',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a bilingual app with a commented brief, and a signed-in reader
      await startServerWithSchema(backOfficeApp)
      await createAuthenticatedUser(COMMENTER)
      await request.post('/api/tables/briefs/records', {
        data: { title: 'Campagne de printemps' },
      })
      await request.post('/api/tables/briefs/records/1/comments', {
        data: { content: 'Le visuel principal est validé.' },
      })

      // WHEN: the reader opens the brief at its French address
      await page.goto('/fr/brief')
      await expect(page.getByText('Le visuel principal est validé.')).toBeVisible()

      // THEN: the composer is labelled and submitted in French
      await expect(page.getByRole('textbox', { name: 'Écrire un commentaire' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Publier le commentaire' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Submit comment' })).toHaveCount(0)
      // The thread draws no sort control (DEC-1819): the order is the author's
      // `sort`, so there is no sort wording to translate.
    }
  )

  test(
    'APP-I18N-UI-STRINGS-016: a search box with no authored placeholder invites the search in French at a /fr/ address',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual client grid with a search box composed above it that
      // declares no placeholder
      await startServerWithSchema(backOfficeApp)

      // WHEN: a French reader opens the grid at its French address
      await page.goto('/fr/clients')

      // THEN: the search box's default placeholder and accessible name are French
      const search = page.getByRole('searchbox')
      await expect(search).toHaveAttribute('placeholder', 'Rechercher…')
      await expect(search).toHaveAccessibleName('Rechercher')
      await expect(page.getByPlaceholder('Search...')).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-017: a list says it is loading, and that it failed, in French at a /fr/ address',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual approvals list whose records request is held, then refused,
      // served without its data block (as when the server's own read was left
      // out) so the list reads after load, where the hold and the refusal land
      await startServerWithSchema(backOfficeApp)
      await serveWithoutPageData(page, '/fr/queue')
      const held = Promise.withResolvers<void>()
      await page.route('**/api/tables/approvals/records**', async (route) => {
        await held.promise
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"message":"indisponible"}',
        })
      })

      // WHEN: a French reader opens the queue at its French address
      await page.goto('/fr/queue')
      const list = page.locator('#approval-queue')

      // THEN: while the records are in flight, the list announces its loading in French
      await expect(list.getByRole('status', { name: 'Chargement de la liste…' })).toBeVisible()

      // WHEN: the records request fails
      held.resolve()

      // THEN: the failure is reported in French
      await expect(list.getByRole('alert')).toContainText('Impossible de charger la liste')
      await expect(list).not.toContainText('Failed to load list items')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-018: a $t: key in a field label heads its grid column in the active language',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a client book whose `company` and `email` labels are `$t:` keys,
      // shown by a grid whose columns declare no label of their own
      await startServerWithSchema(backOfficeApp)
      await executeQuery(CLIENT_SEED)

      // WHEN: a French reader opens the grid at its French address
      await page.goto('/fr/clients')
      const grid = page.getByTestId('client-grid')

      // THEN: the column headers read the French labels
      await expect(grid.getByRole('columnheader', { name: 'Société' })).toBeVisible()
      await expect(grid.getByRole('columnheader', { name: 'Adresse e-mail' })).toBeVisible()

      // AND: no key reaches the page, rendered or in the bytes
      await expect(grid).not.toContainText('clients.company')
      const html = await (await page.request.get('/fr/clients')).text()
      expect(html).not.toContain('$t:clients.company')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-019: a $t: key in a field label labels its form control in the active language',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an edit form over the client book whose field labels are `$t:` keys
      await startServerWithSchema(backOfficeApp)
      await executeQuery(CLIENT_SEED)

      // WHEN: a French reader opens the form at its French address
      await page.goto('/fr/clients/1/edit')
      const form = page.locator('form#new-client-form')

      // THEN: each control is labelled by the French text of its key
      await expect(form.getByLabel('Société')).toBeVisible()
      await expect(form.getByLabel('Adresse e-mail')).toBeVisible()

      // AND: no key reaches the page, rendered or in the bytes
      await expect(form).not.toContainText('clients.company')
      const html = await (await page.request.get('/fr/clients/1/edit')).text()
      expect(html).not.toContain('$t:clients.company')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-020: a $t: key in a field label names the field in a record drawer in the active language',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a record drawer over the client book whose record fields declare no
      // label of their own, and one client
      await startServerWithSchema(backOfficeApp)
      await executeQuery(CLIENT_SEED)

      // WHEN: a French reader opens that client from the French page's address
      await page.goto('/fr/client-file?record=1')
      const drawer = page.getByRole('dialog')
      await expect(drawer).toContainText('Maison Verlaine')

      // THEN: the drawer names each field by the French text of its key
      await expect(drawer).toContainText('Société')
      await expect(drawer).toContainText('Adresse e-mail')

      // AND: no key reaches the page, rendered or in the bytes
      await expect(drawer).not.toContainText('clients.company')
      const html = await (await page.request.get('/fr/client-file?record=1')).text()
      expect(html).not.toContain('$t:clients.company')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-021: at the default address the same engine chrome stays English',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same bilingual app, whose default language is English, its
      // client grid holding twelve clients (two pages)
      await startServerWithSchema(backOfficeApp)
      await executeQuery([...CLIENT_SEED, ...CLIENT_SEED_MORE])

      // WHEN: a reader opens the grid at its unprefixed, default-language address
      await page.goto('/clients')
      const grid = page.getByTestId('client-grid')
      await expect(grid.getByRole('cell', { name: 'Maison Verlaine' })).toBeVisible()

      // THEN: the search box, the pager and the headers read English
      await expect(page.getByRole('searchbox')).toHaveAttribute('placeholder', 'Search...')
      await expect(grid.locator('[data-pagination]')).toContainText('1–10 of 12')
      await expect(grid.locator('[data-pagination]')).toContainText('Page 1 of 2')
      await expect(grid.getByRole('columnheader', { name: 'Company' })).toBeVisible()

      // AND: the edit form's default submit button reads English
      await page.goto('/clients/1/edit')
      await expect(page.locator('#new-client-form button[type="submit"]')).toHaveText('Update')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-022: a hosted form labels each table-bound control by its column label, not its column name',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted contact form whose fields declare no label of their own,
      // over columns labelled « Société » and « E-mail »
      await startServerWithSchema(frenchContactFormApp)

      // WHEN: a reader opens the form
      await page.goto('/forms/contact')
      const form = page.locator('form')

      // THEN: each control is labelled by its column's label
      await expect(form.getByLabel('Société')).toBeVisible()
      await expect(form.getByLabel('E-mail')).toBeVisible()

      // AND: the column name labels nothing
      await expect(form.getByLabel('company')).toHaveCount(0)
    }
  )
})

// ============================================================================
// AC23..AC31 — the reserved `sovrium.` prefix, and three more surfaces
// (DEC-232).
//
// An author overrides an engine string under `sovrium.<key>`, and a bare key is
// the author's own: a call to action `form.submit` on a landing page never
// renames the engine's button of that name.
//
// The ten keys a release shipped (`datatable.newRecord`, `datatable.save`,
// `datatable.cancel`, `confirmGate.*`, `recordDrawer.title`, `.save`, `.close`,
// `.relatedCreateFailed`) keep their bare name, so no released app changes a
// word — and a bare one earns a notice, from `sovrium validate` and once at
// startup, carrying the token `engine-key-unprefixed`.
//
// AC28..AC31 read three more surfaces on a French page: the Clear control of an
// optional link (edit form and editable drawer), the command palette's create
// dialog, and a form whose action runs an automation.
// ============================================================================

/** The token every deprecation notice for a bare engine key carries. */
const UNPREFIXED_NOTICE = 'engine-key-unprefixed'

/**
 * An English studio whose landing page uses a key of ITS OWN, `form.submit`,
 * for its call to action, beside a hosted contact form that declares no
 * submit label — so the form's button is the engine's `form.submit`.
 */
const studioApp = (translations: Readonly<Record<string, string>>) => ({
  name: 'i18n-engine-key-prefix',
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const }],
    translations: { en: translations },
  },
  tables: [
    {
      id: 501,
      name: 'requests',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' as const, label: 'Company' },
        { id: 2, name: 'email', type: 'email' as const, label: 'Email', required: true },
      ],
      permissions: {
        read: 'all',
        comment: 'all',
        create: 'all',
        update: 'all',
        delete: 'all',
      } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Talk to the studio',
      submitTo: { table: 'requests' },
      fields: [
        { kind: 'table-field' as const, column: 'company' },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'North Studio', description: 'Brand and product design' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'North Studio' },
        { type: 'button' as const, props: { id: 'hero-cta' }, label: '$t:form.submit' },
      ],
    },
  ],
})

/**
 * The AC25 drawer app with BOTH spellings of the drawer's save key: the
 * prefixed one must win, and the bare one still earns its notice.
 */
const bothSpellingsApp = {
  ...drawerEnApp,
  name: 'i18n-interpreter-strings-both-spellings',
  languages: {
    ...ENGLISH_ONLY,
    translations: {
      en: { 'sovrium.recordDrawer.save': 'Store task', 'recordDrawer.save': 'Save task' },
    },
  },
} as const

/** The AC25 drawer app with the save key written the new way only. */
const prefixedOnlyApp = {
  ...drawerEnApp,
  name: 'i18n-interpreter-strings-prefixed',
  languages: {
    ...ENGLISH_ONLY,
    translations: { en: { 'sovrium.recordDrawer.save': 'Store task' } },
  },
} as const

/** The greppable token of the notice that reports an override of a retired engine key. */
const RETIRED_NOTICE = 'engine-key-retired'

/**
 * A French studio whose config, written for an earlier release, still words
 * the file preview's "cannot be shown" sentence — a key the engine no longer
 * draws anywhere, retired with one release of warning.
 */
const retiredKeyApp = {
  ...drawerFrApp,
  name: 'i18n-interpreter-strings-retired-key',
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
    translations: {
      fr: {
        'sovrium.filePreview.cannotShow': '{name} ne s’affiche pas ici : téléchargez-le.',
        'sovrium.recordDrawer.save': 'Valider la tâche',
      },
    },
  },
} as const

/** Run `sovrium validate` against a config written out as JSON. */
const validateApp = async (
  app: unknown
): Promise<Awaited<ReturnType<typeof captureCliCommand>>> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * A French design studio's back office: missions linked to a client, edited on
 * a form and in a drawer; a client book the command palette can add to; and a
 * report request that runs an automation. Every page is French and no key is
 * translated by the author — each French word below is the engine's own.
 */
const atelierApp = {
  name: 'i18n-engine-chrome-atelier',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 602,
      name: 'clients',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', label: 'Nom', required: true }],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
    {
      id: 601,
      name: 'missions',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', label: 'Titre', required: true },
        {
          id: 2,
          name: 'client',
          type: 'relationship',
          label: 'Client',
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: { read: 'authenticated', update: 'authenticated' },
    },
    {
      id: 603,
      name: 'report_requests',
      fields: [{ id: 1, name: 'period', type: 'single-line-text', label: 'Période' }],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
  automations: [
    {
      name: 'generate-report',
      trigger: { type: 'manual' },
      actions: [{ name: 'done', type: 'flow', operator: 'stop', props: {} }],
    },
  ],
  pages: [
    {
      name: 'mission-edit',
      path: '/missions/:id/edit',
      meta: { lang: 'fr-FR', title: 'Modifier la mission', description: 'Une mission' },
      components: [
        {
          type: 'form',
          props: { id: 'mission-form' },
          dataSource: { table: 'missions', mode: 'single', param: 'id' },
          fields: [
            { field: 'title', label: 'Titre' },
            { field: 'client', label: 'Client' },
          ],
          action: {
            type: 'crud',
            operation: 'update',
            table: 'missions',
            submitLabel: 'Enregistrer',
          },
        },
      ],
    },
    {
      name: 'missions',
      path: '/missions',
      meta: { lang: 'fr-FR', title: 'Missions', description: 'Les missions du studio' },
      components: [
        {
          type: 'sheet',
          id: 'mission-drawer',
          props: { title: 'Mission' },
          dataSource: { table: 'missions' },
          recordFields: [
            { name: 'title', type: 'single-line-text', label: 'Titre' },
            { name: 'client', type: 'relationship', label: 'Client' },
          ],
        },
      ],
    },
    {
      name: 'reports',
      path: '/rapports',
      meta: { lang: 'fr-FR', title: 'Rapports', description: 'Demander un rapport' },
      components: [
        {
          type: 'form',
          props: { id: 'report-form' },
          dataSource: { table: 'report_requests' },
          action: {
            type: 'automation',
            name: 'generate-report',
            inputData: { period: '$form.period' },
            await: true,
          },
        },
      ],
    },
  ],
} as const

/** One client, and one mission linked to it. */
const ATELIER_ROWS = [
  "INSERT INTO clients (id, name) VALUES (1, 'Brightwater Café')",
  "INSERT INTO missions (id, title, client) VALUES (1, 'Refonte de marque', 1)",
]

const DESIGNER = { email: 'maya@atelier.example', name: 'Maya Duval' } as const

test.describe('US-I18N-INTERPRETER-UI-STRINGS: the engine owns the sovrium. prefix, and three more surfaces follow the page language', () => {
  test(
    'APP-I18N-UI-STRINGS-023: an author overrides an engine string by writing its key under the sovrium. prefix',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an English studio that renames the engine's default submit under
      // its reserved name, and a hosted form that declares no submit label
      await startServerWithSchema(studioApp({ 'sovrium.form.submit': 'Send request' }))

      // WHEN: a visitor opens the hosted contact form
      await page.goto('/forms/contact')
      const submit = page.locator('form button[type="submit"]')

      // THEN: the engine's button reads the author's wording, not its own
      await expect(submit).toHaveText('Send request')
      await expect(page.getByRole('button', { name: 'Submit', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-024: an author key that shares an engine name stays the author’s and no longer renames the engine’s button',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a studio whose OWN vocabulary names its landing-page call to
      // action `form.submit` — the same name as the engine's default submit
      await startServerWithSchema(studioApp({ 'form.submit': 'Book a call' }))

      // WHEN: a visitor opens the landing page
      await page.goto('/')

      // THEN: the author's `$t:form.submit` still resolves to the author's words
      await expect(page.locator('#hero-cta')).toHaveText('Book a call')

      // WHEN: the visitor opens the hosted contact form
      await page.goto('/forms/contact')

      // THEN: the engine's button keeps the engine's word — the author's key
      // renamed only what the author wrote
      await expect(page.locator('form button[type="submit"]')).toHaveText('Submit')
      await expect(page.getByRole('button', { name: 'Book a call' })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-025: a key that shipped under its bare name still renames the engine string, and sovrium validate says to prefix it',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an English drawer app written for a release that read
      // `recordDrawer.save` under its bare name
      await startServerWithSchema(overrideApp)

      // WHEN: a reader opens the drawer on a task
      await openTaskDrawer(page, 'Write the migration')

      // THEN: the bare name still renames the drawer's Save button — no
      // released app changes a word
      await expect(page.getByRole('button', { name: 'Save task' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0)

      // WHEN: the author validates the same config
      const { exitCode, stdout, stderr } = await validateApp(overrideApp)

      // THEN: it is valid, and the verdict is still the one line on stdout
      expect(exitCode).toBe(0)
      expect(stdout).toContain('Valid configuration')
      expect(stdout).not.toContain(UNPREFIXED_NOTICE)

      // AND: a notice on stderr names the bare key and the spelling to use
      expect(stderr).toContain(UNPREFIXED_NOTICE)
      expect(stderr).toContain("['recordDrawer.save']")
      expect(stderr).toContain('sovrium.recordDrawer.save')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-026: the server says once, when it starts, that a bare engine key is deprecated',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, serverOutput }) => {
      // GIVEN: the app from AC25, overriding `recordDrawer.save` by its bare name
      await startServerWithSchema(overrideApp)

      // WHEN: the operator reads what the server printed while it booted and served a page
      await openTaskDrawer(page, 'Write the migration')
      const notices = serverOutput()
        .split('\n')
        .filter((line) => line.includes(UNPREFIXED_NOTICE))

      // THEN: exactly one notice, naming the spelling that replaces the bare one
      expect(notices).toHaveLength(1)
      expect(notices[0]).toContain('sovrium.recordDrawer.save')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-027: a shipped key written under the sovrium. prefix wins over its bare name and earns no notice',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app that writes the drawer's save key both ways, with two wordings
      await startServerWithSchema(bothSpellingsApp)

      // WHEN: a reader opens the drawer on a task
      await openTaskDrawer(page, 'Write the migration')

      // THEN: the prefixed wording wins
      await expect(page.getByRole('button', { name: 'Store task' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Save task' })).toHaveCount(0)

      // WHEN: the author validates the config written the new way only
      const { exitCode, stderr } = await validateApp(prefixedOnlyApp)

      // THEN: it is valid and nothing about the key is reported
      expect(exitCode).toBe(0)
      expect(stderr).not.toContain(UNPREFIXED_NOTICE)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-028: on a French edit form, the control that clears an optional link reads and is named in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a French edit form over a mission linked to Brightwater Café,
      // opened by a designer who may update missions
      await startServerWithSchema(atelierApp)
      await executeQuery(ATELIER_ROWS)
      await createAuthenticatedMember(DESIGNER)

      // WHEN: she opens the mission's edit form
      await page.goto('/missions/1/edit')
      const form = page.locator('form#mission-form')
      await expect(form.getByLabel('Titre')).toHaveValue('Refonte de marque')

      // THEN: the link's clear control is captioned and named in French
      const clear = form.getByRole('button', { name: 'Effacer Client' })
      await expect(clear).toHaveText('Effacer')
      await expect(form.getByRole('button', { name: /^Clear/ })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-029: in a French editable drawer, the control that clears an optional link reads and is named in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a French page whose editable drawer shows a mission linked to
      // Brightwater Café, opened by a designer who may update missions
      await startServerWithSchema(atelierApp)
      await executeQuery(ATELIER_ROWS)
      await createAuthenticatedMember(DESIGNER)

      // WHEN: she opens the mission in the drawer
      await page.goto('/missions?record=1')
      const drawer = page.getByRole('dialog', { name: 'Mission' })
      await expect(drawer.getByRole('combobox', { name: 'Client' })).toHaveValue('Brightwater Café')

      // THEN: the link's clear control is captioned and named in French
      const clear = drawer.getByRole('button', { name: 'Effacer Client' })
      await expect(clear).toHaveText('Effacer')
      await expect(drawer.getByRole('button', { name: /^Clear/ })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-030: on a French page, the command palette’s create dialog reads French and labels each control by its column label',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a French page of an app whose client book labels its name column « Nom »
      await startServerWithSchema(atelierApp)
      await createAuthenticatedMember(DESIGNER)
      await page.goto('/missions')

      // WHEN: the designer opens the palette and picks "create a client"
      await page.keyboard.press('Control+k')
      await page.locator('[data-command-action="create-record:clients"]').click()

      // THEN: the dialog is titled, labelled and actioned in French
      const dialog = page.locator('[data-create-record-dialog="clients"]')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('heading')).toHaveText('Nouvel enregistrement dans clients')
      await expect(dialog.getByLabel('Nom')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Créer' })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Annuler' })).toBeVisible()

      // AND: none of its English words remain
      await expect(dialog).not.toContainText('New clients record')
      await expect(dialog.getByRole('button', { name: 'Create', exact: true })).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-031: on a French page, a form that runs an automation names its default submit in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a French page whose report form runs an automation and declares
      // no submit label
      await startServerWithSchema(atelierApp)
      await createAuthenticatedMember(DESIGNER)

      // WHEN: the designer opens the report page
      await page.goto('/rapports')
      const submit = page.locator('#report-form button[type="submit"]')

      // THEN: the default submit reads the engine's French « Envoyer »
      await expect(submit).toHaveText('Envoyer')
      await expect(submit).toBeEnabled()
      await expect(page.getByRole('button', { name: 'Submit', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-042: an override of the retired sovrium.filePreview.cannotShow key still validates, and validate and the server say once that it is retired',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, serverOutput }) => {
      // GIVEN: a French studio's config that still words the file preview's
      // "cannot be shown" sentence, beside a live override of the drawer's Save
      // WHEN: the author validates it
      const { exitCode, stdout, stderr } = await validateApp(retiredKeyApp)

      // THEN: it is valid, and the verdict is still the one line on stdout
      expect(exitCode).toBe(0)
      expect(stdout).toContain('Valid configuration')
      expect(stdout).not.toContain(RETIRED_NOTICE)

      // AND: one notice on stderr names the language path and the retired key,
      // and says the override changes nothing — the live override earns none
      const notices = stderr.split('\n').filter((line) => line.includes(RETIRED_NOTICE))
      expect(notices).toHaveLength(1)
      expect(notices[0]).toContain("languages.translations.fr['sovrium.filePreview.cannotShow']")
      expect(notices[0]).toContain('retired')
      expect(notices[0]).not.toContain('recordDrawer.save')
      expect(stderr).not.toContain(UNPREFIXED_NOTICE)

      // WHEN: the operator starts the same config and a reader opens the drawer
      await startServerWithSchema(retiredKeyApp)
      await openTaskDrawer(page, 'Écrire la migration')

      // THEN: the server printed the same notice exactly once while it started
      const serverNotices = serverOutput()
        .split('\n')
        .filter((line) => line.includes(RETIRED_NOTICE))
      expect(serverNotices).toHaveLength(1)
      expect(serverNotices[0]).toContain('sovrium.filePreview.cannotShow')

      // AND: the rest of the translation still applies — nothing was refused
      await expect(page.getByRole('button', { name: 'Valider la tâche' })).toBeVisible()
    }
  )
})

// ============================================================================
// The account islands — two-step enrolment and the passkey rename field
//
// The words these islands write: the scan screen (its Verify button, "Or enter
// this key", the code field), the recovery-codes screen (its list name, "I
// have saved these codes", Done) and the grid's "Passkey name" field. They are
// in the catalogue under `twoFactor.*` and `datatable.passkeyName`, resolved
// like every other engine string: French on a French page, overridable under
// `sovrium.<key>`.
// ============================================================================

test.describe('US-I18N-INTERPRETER-UI-STRINGS: the account islands speak the page language', () => {
  test(
    'APP-I18N-UI-STRINGS-032: on a French page, the two-step enrolment screens read French, and an author translation renames one of their strings',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Inès, signed in, on a French security page whose author renamed Done
      await startServerWithSchema(frenchSecurityApp({ 'sovrium.twoFactor.done': 'C’est noté' }))
      await signUp({
        email: 'ines@marceau.example',
        password: ENROLMENT_PASSWORD,
        name: 'Inès Garnier',
      })

      // WHEN: she confirms her password and reaches the scan screen
      await page.goto('/securite')
      await page.locator('input[type="password"]').first().fill(ENROLMENT_PASSWORD)
      await page.getByRole('button', { name: 'Activer la double étape' }).click()
      await expect(page.getByTestId('totp-secret')).toBeVisible()

      // THEN: none of the scan screen's own words is English
      await expect(page.getByText('Or enter this key', { exact: false })).toHaveCount(0)
      await expect(page.getByLabel('Verification code', { exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Verify', exact: true })).toHaveCount(0)
      await expect(
        page.getByRole('img', { name: 'QR code for your authenticator app' })
      ).toHaveCount(0)

      // WHEN: she types the first code and reaches the recovery codes
      await reachRecoveryCodes(page)

      // THEN: the recovery-codes screen is not English either
      await expect(page.getByRole('list', { name: 'Recovery codes' })).toHaveCount(0)
      await expect(page.getByRole('checkbox', { name: 'I have saved these codes' })).toHaveCount(0)

      // AND: the author's translation names the closing button
      await expect(page.getByRole('button', { name: 'C’est noté' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Done', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-033: on a French page, the passkey rename field is not labelled in English, and an author translation names it',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: Inès registered a passkey from a French page whose author named the rename field
      await startServerWithSchema(
        frenchSecurityApp({ 'sovrium.datatable.passkeyName': 'Nom de la clé' }),
        { env: PASSKEY_SERVER_ENV }
      )
      await signUp({
        email: 'ines@marceau.example',
        password: ENROLMENT_PASSWORD,
        name: 'Inès Garnier',
      })
      await addVirtualAuthenticator(page)
      await page.goto('/securite')
      await page.locator('form').nth(1).getByRole('button').click()

      // WHEN: the passkeys list draws the rename field on its row
      const grid = page.getByRole('table', { name: 'Clés d’accès' })
      await expect(grid.getByRole('row')).toHaveCount(2)

      // THEN: the field is named by the author's translation, not "Passkey name",
      // and the button that added the key was not "Add a passkey" either
      await expect(grid.getByLabel('Nom de la clé')).toBeVisible()
      await expect(grid.getByLabel('Passkey name')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Add a passkey' })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-034: on a French page, the message a password sign-in shows while a two-step code is owed is not English, and an author translation renames it',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: a French sign-in page, and Inès with two-step on
      await startServerWithSchema(frenchTwoStepSignInApp())

      // WHEN: she submits her password and a code is still owed
      const banner = await signInOwingACode(page, signUp)

      // THEN: the form says so in French, not in English
      await expect(banner).toHaveText(PENDING_SIGN_IN_FR)
      await expect(page.getByText(PENDING_SIGN_IN_EN)).toHaveCount(0)

      // GIVEN: the same page on an app whose author renamed that message
      await startServerWithSchema(
        frenchTwoStepSignInApp({
          'sovrium.twoFactor.pendingSignIn':
            'Mot de passe accepté — il manque le code de votre téléphone',
        })
      )

      // WHEN: Inès, on that app, submits her password
      const renamed = await signInOwingACode(page, signUp, 'ines.garnier@marceau.example')

      // THEN: the form uses the author's words
      await expect(renamed).toHaveText(
        'Mot de passe accepté — il manque le code de votre téléphone'
      )
    }
  )

  test(
    'APP-I18N-UI-STRINGS-035: on a French code page with no sign-in waiting, the expired notice and its link back are French, and an author translation renames the notice',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a French two-screen sign-in whose code sits alone on /double-etape
      await startServerWithSchema(frenchCodePageApp())

      // WHEN: a visitor who never typed a password opens the code page
      await page.goto('/double-etape')

      // THEN: the form says in French that the sign-in has expired, and its
      // link back, in French too, leads to the app's sign-in page
      const form = page.locator('#second-step')
      await expect(form.getByText(ATTEMPT_EXPIRED_FR)).toBeVisible()
      await expect(form.getByRole('link', { name: SIGN_IN_AGAIN_FR })).toHaveAttribute(
        'href',
        '/connexion'
      )
      await expect(page.getByText('Your sign-in has expired — start again.')).toHaveCount(0)

      // GIVEN: the same pages on an app whose author renamed that notice
      await startServerWithSchema(
        frenchCodePageApp({
          'sovrium.twoFactor.attemptExpired': 'Ce lien de connexion n’est plus valable.',
        })
      )

      // WHEN: the visitor opens the code page there
      await page.goto('/double-etape')

      // THEN: the form uses the author's words
      await expect(
        page.locator('#second-step').getByText('Ce lien de connexion n’est plus valable.')
      ).toBeVisible()
    }
  )
})

test.describe('US-I18N-INTERPRETER-UI-STRINGS: the last English chrome of a French-only app', () => {
  test(
    'APP-I18N-UI-STRINGS-036: on a French app, the recorder button of an attachment field and the refusal of a file of the wrong type read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Atelier Lumen's journal, whose voice-note field records audio and takes audio only
      await startServerWithSchema(atelierLumenApp)

      // WHEN: a member of the atelier opens the new entry form
      await page.goto('/forms/entree')

      // THEN: the recorder button reads French
      await expect(page.getByTestId('record-audio-enregistrement')).toHaveText(
        'Enregistrer un audio'
      )
      await expect(page.getByRole('button', { name: 'Record audio' })).toHaveCount(0)

      // AND: the form page's badge reads French, as the app's pages do
      await expect(page.getByTestId('sovrium-badge')).toHaveText('Construit avec Sovrium')

      // WHEN: she picks a text file for the voice note
      await page.locator('input[type="file"][name="enregistrement"]').setInputFiles({
        name: 'notes.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Penser à commander le lin.'),
      })

      // THEN: the refusal under the field is French and names the type
      const refusal = page.locator('[data-field-name="enregistrement"] [data-field-error]')
      await expect(refusal).toHaveText('Type de fichier refusé : text/plain')
      await expect(page.getByText(/File type not accepted/)).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-037: on a French app, an empty table-bound grid names its table in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the journal, with no entry yet
      await startServerWithSchema(atelierLumenApp)

      // WHEN: a visitor opens the journal page
      await page.goto('/journal')

      // THEN: the grid says, in French and naming its table, that there is nothing yet
      await expect(
        page.getByText('Aucun enregistrement dans Entrees pour l’instant', { exact: true })
      ).toBeVisible()
      await expect(page.getByText('No records found')).toHaveCount(0)
      await expect(page.getByText('has no records yet')).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-038: on a French app, a sign-in form labels its password, submits and lists its errors in French, and sovrium.auth.email renames the email label',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the journal sign-in page, whose author renamed the email label only
      await startServerWithSchema(atelierLumenApp)

      // WHEN: a member opens it
      await page.goto('/connexion')
      const form = page.locator('#connexion-form')

      // THEN: the email field reads the author's words, the password field the built-in French
      await expect(form.getByLabel('Adresse e-mail professionnelle')).toBeVisible()
      await expect(form.getByLabel('Mot de passe', { exact: true })).toBeVisible()
      await expect(form.getByLabel('Password', { exact: true })).toHaveCount(0)

      // AND: the default submit reads French
      const submit = form.locator('button[type="submit"]')
      await expect(submit).toHaveText('Se connecter')

      // WHEN: she submits the form empty
      await submit.click()

      // THEN: the error summary opens with its French sentence
      await expect(form.getByRole('alert')).toContainText('Corrigez les erreurs suivantes :')
      await expect(form).not.toContainText('Please fix the following errors')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-039: on a French app, the file preview toolbar and the item drawn for a file it cannot show read French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // The file preview draws a file the browser cannot show as an outlined item —
      // its name, its type and the download — with no toolbar and no "cannot be
      // shown here" line. The toolbar appears only above a file the stage draws, so
      // its French name is read off a picture; the undrawable file's French is its
      // buttons.

      // GIVEN: two entries — a picture the stage draws, and a zip archive no
      // stage can draw
      await startServerWithSchema(atelierLumenApp)
      await createAuthenticatedAdmin()
      const picture = await fileEntryWithPicture(page)
      const archive = await fileEntryWithArchive(page)

      // WHEN: the admin opens the picture's entry page
      await page.goto(`/entrees/${picture}`)
      const drawn = page.getByRole('region', { name: 'facade.png' })
      await expect(drawn).toBeVisible()

      // THEN: its toolbar is named in French and offers « Télécharger » and « Ouvrir »
      const toolbar = drawn.getByRole('toolbar', { name: 'Outils pour facade.png' })
      await expect(toolbar).toBeVisible()
      await expect(toolbar.getByRole('button', { name: 'Télécharger' })).toBeVisible()
      await expect(toolbar.getByRole('button', { name: 'Ouvrir' })).toBeVisible()
      await expect(drawn.getByRole('toolbar', { name: 'facade.png tools' })).toHaveCount(0)

      // WHEN: the admin opens the archive's entry page
      await page.goto(`/entrees/${archive}`)
      const item = page.getByRole('region', { name: 'plans-atelier.zip' })
      await expect(item).toBeVisible()

      // THEN: the item names the file and offers the download in French
      await expect(item).toContainText('plans-atelier.zip')
      await expect(item.getByRole('button', { name: 'Télécharger' })).toBeVisible()
      await expect(item.getByRole('button', { name: 'Ouvrir' })).toBeVisible()
      await expect(item.getByRole('button', { name: 'Download' })).toHaveCount(0)
      await expect(item.getByRole('button', { name: 'Open' })).toHaveCount(0)
    }
  )
})

// ============================================================================
// An endpoint form names its submit and its in-flight word in the page language
// (APP-I18N-UI-STRINGS-040, -041)
//
// The default submit and the in-flight word of a form posting to an endpoint
// are the catalogue's `form.submit` and `form.sending`, read in the page
// language like every other form.
// ============================================================================

/** A newsletter page in `lang` whose form posts an address to an endpoint, with no submitLabel. */
const newsletterApp = (lang: 'en' | 'fr') =>
  ({
    name: `newsletter-${lang}`,
    languages: {
      default: lang,
      supported: [
        lang === 'fr'
          ? ({ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const)
          : ({ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' } as const),
      ],
    },
    pages: [
      {
        name: 'newsletter',
        path: '/newsletter',
        meta: {
          lang: lang === 'fr' ? 'fr-FR' : 'en-GB',
          title: 'Newsletter',
          description: lang === 'fr' ? 'Recevoir la lettre' : 'Receive the letter',
        },
        components: [
          {
            type: 'form',
            props: { id: 'newsletter-form' },
            endpoint: { url: '/api/newsletter/subscribers', method: 'POST' },
            fields: [{ field: 'email', control: 'text', label: 'Email' }],
          },
        ],
      },
    ],
  }) as const

test.describe('US-I18N-INTERPRETER-UI-STRINGS: an endpoint form follows the page language', () => {
  test(
    'APP-I18N-UI-STRINGS-040: on a French page an endpoint form with no submitLabel reads Envoyer at rest and Envoi… in flight',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a French newsletter form, its post held at a gate and answered
      // as accepted when released
      await startServerWithSchema(newsletterApp('fr'))
      const held = await holdRequests(page, '**/api/newsletter/subscribers', {
        answer: { status: 201, body: { subscribed: true } },
      })
      await page.goto('/newsletter')
      const submit = page.locator('#newsletter-form button[type="submit"]')
      await expectAtRest(submit, 'Envoyer')

      // WHEN: a visitor subscribes
      await page.getByLabel('Email').fill('camille.roux@fr.example')
      await submit.click()

      // THEN: the submit in flight reads the French built-in word
      await expectInFlight(submit, 'Envoi…')
      held.release()
      await expectAtRest(submit, 'Envoyer')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-041: on an English page an endpoint form with no submitLabel reads Submit at rest and Sending… in flight',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same form on an English page
      await startServerWithSchema(newsletterApp('en'))
      const held = await holdRequests(page, '**/api/newsletter/subscribers', {
        answer: { status: 201, body: { subscribed: true } },
      })
      await page.goto('/newsletter')
      const submit = page.locator('#newsletter-form button[type="submit"]')

      // THEN: the default submit is the English catalogue word, never « Envoyer »
      await expectAtRest(submit, 'Submit')

      // WHEN: a visitor subscribes
      await page.getByLabel('Email').fill('sam.taylor@uk.example')
      await submit.click()

      // THEN: the submit in flight reads the English built-in word
      await expectInFlight(submit, 'Sending…')
      held.release()
      await expectAtRest(submit, 'Submit')
    }
  )
})

// ============================================================================
// The grid, its filter bar, the breadcrumb, the theme toggle and the loading
// states follow the page language (APP-I18N-UI-STRINGS-043..047)
//
// These engine strings read the built-in catalogue in the page language: the
// grid's selection checkboxes and the title of its sort control, the filter
// bar's add button, its popover and each condition's remove button, the
// breadcrumb's landmark name, the theme toggle's name, and the `role="status"`
// name a component wears while it loads. The French criteria each also assert
// the English word is gone, and -047 holds the English page to the exact English
// words, so swapping one hard-coded language for the other fails one half or the
// other.
// ============================================================================

/** Atelier Lumen's order book, in `lang`: a grid with its filter bar, a breadcrumb, a theme toggle, a KPI. */
const orderBookApp = (lang: 'en' | 'fr') => {
  const fr = lang === 'fr'
  const pageLang = fr ? 'fr-FR' : 'en-GB'
  return {
    name: `atelier-lumen-orders-${lang}`,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    languages: {
      default: lang,
      supported: [
        fr
          ? ({ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' } as const)
          : ({ code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' } as const),
      ],
    },
    tables: [
      {
        id: 601,
        name: 'commandes',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text', required: true },
          { id: 2, name: 'ville', type: 'single-line-text' },
        ],
        permissions: { read: 'all', create: ['admin'], update: ['admin'], delete: ['admin'] },
        views: [{ id: 'toutes', name: fr ? 'Toutes les commandes' : 'All orders' }],
      },
    ],
    pages: [
      {
        name: 'commandes',
        path: '/commandes',
        meta: {
          lang: pageLang,
          title: fr ? 'Commandes' : 'Orders',
          description: fr ? 'Le carnet de commandes' : 'The order book',
        },
        components: [
          {
            type: 'breadcrumb',
            breadcrumbItems: [
              { label: fr ? 'Accueil' : 'Home', href: '/' },
              { label: fr ? 'Commandes' : 'Orders' },
            ],
          },
          { type: 'theme-toggle' },
          {
            type: 'filter-bar',
            props: { 'data-testid': 'order-filters' },
            publishes: { bindTo: 'commandes' },
            fields: [{ name: 'ville', label: fr ? 'Ville' : 'City', kind: 'text' }],
          },
          {
            type: 'table',
            props: { 'data-testid': 'order-grid' },
            dataSource: { table: 'commandes', bindTo: 'commandes', sharedFilter: {} },
            selection: { mode: 'multiple' },
            columns: [
              { field: 'client', label: 'Client' },
              { field: 'ville', label: fr ? 'Ville' : 'City' },
            ],
          },
        ],
      },
      {
        name: 'tableau',
        path: '/tableau',
        meta: {
          lang: pageLang,
          title: fr ? 'Tableau de bord' : 'Dashboard',
          description: fr ? 'Les commandes en un chiffre' : 'The orders in one figure',
        },
        components: [
          {
            type: 'kpi',
            label: fr ? 'Commandes' : 'Orders',
            props: { 'data-testid': 'order-count' },
            // Bound to a view, so the server does not draw its figure (a table-bound KPI
            // starts from the server-drawn figure and never shows a loading state).
            dataSource: { table: 'commandes', view: 'toutes' },
            kpiAggregate: { function: 'count' },
          },
        ],
      },
    ],
  } as const
}

const ORDERS = [
  { client: 'Maison Ferrand', ville: 'Lyon' },
  { client: 'Brasserie Aubert', ville: 'Nantes' },
  { client: 'Librairie Colline', ville: 'Lyon' },
] as const

/** File the three orders through the records API, as the signed-in admin. */
const fileOrders = async (page: Page): Promise<void> => {
  for (const order of ORDERS) {
    const created = await page.request.post('/api/tables/commandes/records', { data: order })
    expect(created.status()).toBe(201)
  }
}

/** The order grid's data rows. */
const orderRows = (page: Page) => page.getByTestId('order-grid').locator('tbody tr[data-row-id]')

/** The sort control in the header of the Client column (every column of the grid is sortable). */
const clientSort = (page: Page) =>
  page
    .getByTestId('order-grid')
    .getByRole('columnheader', { name: /^Client/ })
    .locator('[data-sort-control="true"]')

/** The KPI's reads — its aggregate or its page of records — so a spec can hold the KPI loading. */
/**
 * Hold the order KPI's read at a gate, whichever door it takes: the KPI is
 * bound to a view, so the server does not draw its figure and the browser reads
 * it on load, by the aggregate read of the view, alone or in a batch.
 */
/**
 * Hold the order count's read at a gate. The dashboard is served without its
 * data block, as when the server's own read was left out, so the KPI reads after
 * load and is seen loading; otherwise it starts from the answer drawn in the page.
 */
const holdOrderCountRead = async (page: Page) => {
  await serveWithoutPageData(page, '/tableau')
  return holdAggregateReads(page, 'commandes')
}

test.describe('US-I18N-INTERPRETER-UI-STRINGS: the grid, its filter bar, the breadcrumb, the theme toggle and the loading states follow the page language', () => {
  test(
    'APP-I18N-UI-STRINGS-043: on a French page, the grid names its selection checkboxes and titles its sort control in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the French order book, holding three orders, opened by the admin
      await startServerWithSchema(orderBookApp('fr'))
      await createAuthenticatedAdmin()
      await fileOrders(page)

      // WHEN: she opens the orders page
      await page.goto('/commandes')
      await expect(orderRows(page)).toHaveCount(3)
      const grid = page.getByTestId('order-grid')

      // THEN: the select-all checkbox and each row's checkbox are named in French
      await expect(
        grid.getByRole('checkbox', { name: 'Sélectionner toutes les lignes' })
      ).toBeVisible()
      await expect(
        grid.getByRole('checkbox', { name: 'Sélectionner la ligne 1', exact: true })
      ).toBeVisible()
      await expect(grid.getByRole('checkbox', { name: 'Select all rows' })).toHaveCount(0)
      await expect(grid.getByRole('checkbox', { name: /^Select row/ })).toHaveCount(0)

      // AND: the sort control of the Client column offers, in French, to sort it ascending
      const sort = clientSort(page)
      await expect(sort).toHaveCount(1)
      await expect(sort).toHaveAttribute('title', 'Trier par ordre croissant')

      // WHEN: she sorts it, then sorts it again
      await sort.click()

      // THEN: the control then offers the descending order, then to clear the sort, in French
      await expect(sort).toHaveAttribute('title', 'Trier par ordre décroissant')
      await sort.click()
      await expect(sort).toHaveAttribute('title', 'Retirer le tri')
      await expect(
        grid.locator('[title="Sort ascending"], [title="Sort descending"], [title="Clear sort"]')
      ).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-044: on a French page, the filter bar adds a filter and names the remove button of a condition in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the French order book, holding three orders
      await startServerWithSchema(orderBookApp('fr'))
      await createAuthenticatedAdmin()
      await fileOrders(page)
      await page.goto('/commandes')
      await waitForIslandReady(page, '[data-island="filter-bar"]')
      await expect(orderRows(page)).toHaveCount(3)
      const bar = page.getByTestId('order-filters')

      // THEN: the bar's add button reads French
      const add = bar.getByRole('button', { name: 'Ajouter un filtre' })
      await expect(add).toHaveText('Ajouter un filtre')
      await expect(bar.getByRole('button', { name: 'Add filter' })).toHaveCount(0)

      // WHEN: she opens it
      await add.click()

      // THEN: the condition builder is a dialog named in French
      await expect(bar.getByRole('dialog', { name: 'Ajouter un filtre' })).toBeVisible()
      await expect(bar.getByRole('dialog', { name: 'Add filter' })).toHaveCount(0)

      // WHEN: she keeps the orders whose city contains « Lyon »
      await bar.locator('[data-filter-field-select]').last().selectOption('ville')
      await bar.locator('[data-filter-operator-select]').last().selectOption('contains')
      await bar.locator('[data-filter-value-input]').last().fill('Lyon')
      await commitFilterRow(bar)
      await expect(orderRows(page)).toHaveCount(2)

      // THEN: the condition's remove button is named in French after the field
      const remove = bar.getByRole('button', { name: 'Retirer le filtre Ville' })
      await expect(remove).toBeVisible()
      await expect(bar.getByRole('button', { name: 'Remove Ville filter' })).toHaveCount(0)

      // AND: it lifts the condition
      await remove.click()
      await expect(orderRows(page)).toHaveCount(3)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-045: on a French page, the breadcrumb landmark and the theme toggle are named in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the French order book
      await startServerWithSchema(orderBookApp('fr'))

      // WHEN: a visitor opens the orders page
      await page.goto('/commandes')

      // THEN: the breadcrumb is a navigation landmark named in French, holding the trail
      const trail = page.getByRole('navigation', { name: 'Fil d’Ariane' })
      await expect(trail).toBeVisible()
      await expect(trail).toContainText('Accueil')
      await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveCount(0)

      // AND: the theme toggle is named in French
      await expect(page.getByRole('button', { name: 'Changer de thème' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Toggle theme' })).toHaveCount(0)
    }
  )

  test(
    'APP-I18N-UI-STRINGS-046: on a French page, a KPI still loading announces its status in French',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the French order book, holding three orders, its KPI's read held at a gate
      await startServerWithSchema(orderBookApp('fr'))
      await createAuthenticatedAdmin()
      await fileOrders(page)
      const release = await holdOrderCountRead(page)

      // WHEN: the admin opens the dashboard, and the KPI mounts while its read is in flight
      await page.goto('/tableau')
      const kpi = page.getByTestId('order-count')
      await expect(kpi).toHaveAttribute('data-kpi-state', 'loading')

      // THEN: its loading status is named in French
      await expect(kpi.getByRole('status', { name: 'Chargement de l’indicateur…' })).toBeVisible()
      await expect(page.getByRole('status', { name: 'Loading KPI...' })).toHaveCount(0)

      // AND: once the read answers, the status gives way to the figure
      release()
      await expect(kpi.getByRole('status')).toHaveCount(0)
      await expect(kpi).toContainText('3')
    }
  )

  test(
    'APP-I18N-UI-STRINGS-047: on an English page, the grid, the filter bar, the breadcrumb and the theme toggle keep their English names',
    { tag: ['@spec', '@domain:internationalization'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same order book in English, holding three orders
      await startServerWithSchema(orderBookApp('en'))
      await createAuthenticatedAdmin()
      await fileOrders(page)

      // WHEN: the admin opens the orders page
      await page.goto('/commandes')
      await expect(orderRows(page)).toHaveCount(3)
      const grid = page.getByTestId('order-grid')

      // THEN: the grid's controls read the English catalogue, word for word
      await expect(
        grid.getByRole('checkbox', { name: 'Select all rows', exact: true })
      ).toBeVisible()
      await expect(grid.getByRole('checkbox', { name: 'Select row 1', exact: true })).toBeVisible()
      await expect(clientSort(page)).toHaveAttribute('title', 'Sort ascending')
      await expect(
        page.getByTestId('order-filters').getByRole('button', { name: 'Add filter', exact: true })
      ).toBeVisible()

      // AND: the breadcrumb and the theme toggle keep their English names
      await expect(page.getByRole('navigation', { name: 'Breadcrumb', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Toggle theme', exact: true })).toBeVisible()

      // AND: no French word reached the English page
      await expect(page.getByRole('checkbox', { name: /^Sélectionner/ })).toHaveCount(0)
      await expect(page.getByRole('navigation', { name: 'Fil d’Ariane' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Changer de thème' })).toHaveCount(0)
    }
  )
})
