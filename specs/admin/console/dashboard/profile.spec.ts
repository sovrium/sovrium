/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E Tests for the operator profile page — `/_admin/profile`
 *
 * Source: docs/user-stories/as-business-admin/admin/console/dashboard/profile.md
 *
 * ─── WHAT THIS FILE IS THE HOME OF, AND WHAT IT IS NOT ──────────────────────
 *
 * The console auto-mounts on any auth-enabled app (ADR-021), so the fixture
 * below is a plain host app with `auth.strategies` — there is no "mount the
 * console" switch to set. What this file owns is the profile SURFACE: the page
 * an operator opens to read and change what is theirs.
 *
 * It deliberately does NOT own the four engine capabilities the page sits on.
 * Each of those is specced where it belongs, because each is usable by any app
 * and none may be tested only here:
 *
 *   - session bindings refilled after a console SPA swap
 *     → `specs/admin/console/dashboard/shell-spa.spec.ts` (-015)
 *   - a session-bound marker refilled over a region swapped in after load
 *     → `specs/pages/interactivity/interactive-patterns/session-bound-text.spec.ts` (-008)
 *   - an endpoint-form field honouring `defaultValue`, `$session.*` included
 *     → `specs/pages/data-components/data-form/custom-endpoint-submit.spec.ts` (-004..-006)
 *   - a signed-in operator's saved language outranking the cookie
 *     → `specs/internationalization/basic-language-configuration.spec.ts` (-058..-060)
 *   - an avatar stored and served with no `avatars` bucket declared
 *     → `specs/account/avatar-upload.spec.ts` (-008..-010)
 *
 * ─── THE DOM CONTRACT THIS FILE PINS ────────────────────────────────────────
 *
 * Read off `src/admin/config/pages/profile.ts`. Where an address follows a schema limit
 * rather than a config choice, the limit is written beside it:
 *
 *   profile-identity-email      the identity line's address
 *   profile-identity-role       the role chip beside the name
 *   profile-avatar              the header avatar. `[data-avatar-image]` when the
 *                               account has a picture, `[data-avatar-initials]`
 *                               when it does not — one rung, never both
 *   profile-picture-upload      the upload ISLAND HOST, not the input. The island
 *                               renders a visible « Change » trigger and its own
 *                               `sr-only` `<input type=file>`. This file presses
 *                               the visible trigger and answers the browser's
 *                               file chooser (`choosePicture`), never the input:
 *                               setting the file on the input passes over a
 *                               trigger that opens nothing
 *   profile-picture-remove      the Remove button (behind a confirm dialog)
 *   profile-picture-status      the picture row's status line
 *   profile-language            the language FORM, not the `select`. A form FIELD
 *                               carries no `props` bag — the schema enumerates its
 *                               keys and `props` is not one — so a testid cannot
 *                               reach the control. It is `select[name="language"]`,
 *                               and its option VALUES are locales (`en-US` /
 *                               `fr-FR`), which is what `$session.language` reads
 *                               back and what `/api/auth/update-user` accepts
 *   profile-language-status     the language row's status line — which NEVER
 *                               fills. The row's `onSuccess` carries
 *                               `reload: true`, and the schema refuses `reload`
 *                               beside `status`, because a reload destroys the
 *                               document a status region lives in. The node is
 *                               kept deliberately: `-005` reads it empty as its
 *                               negative control, proving the NAME row reports
 *                               on itself rather than writing every target on
 *                               the page
 *   #profile-{name,email,password}-status   one status line per form row
 *   profile-automation-alerts   the Automation alerts FORM (same reason as
 *                               `profile-language`: a field carries no `props`).
 *                               The control inside is its `role="switch"`
 *   profile-weekly-digest       the Weekly summary FORM, same shape
 *
 * Every status line is `empty:hidden!` while it has nothing to say, so these
 * assert on TEXT and never on presence.
 *
 * ─── AND THE LANGUAGE IS SAVED BY A FORM, AND SAVING IT RELOADS THE PAGE ────
 *
 * The language row is an endpoint form that sends on change (`submitOn: 'change'`), as the
 * two notification rows do: the choice is the commit, and no Save button is drawn (`-023`,
 * `-024`, `-025`). {@link saveConsoleLanguage} exists rather than four copies of
 * `selectOption`, because the barrier is the reload and the round trip, not the gesture —
 * and it serves a row with a button too, so the criteria about TRANSLATION do not depend on
 * how the row commits.
 *
 * And the submit RELOADS. The console's language is read by the server at render
 * time, so nothing on the page can show the choice taking effect; `refetch`
 * cannot either, since it skips any region holding a mounted island and the
 * sidebar is one. So the helper's barrier is the new document, not a status
 * line — and {@link navigationType} is how `-006` states that as a criterion
 * rather than leaving it as an implementation detail of a helper.
 *
 * ─── WHY EVERY LANGUAGE ASSERTION READS RESPONSE BYTES ──────────────────────
 *
 * A client repaint can make the DOM say `fr-FR` on its own, so it is not the criterion. The
 * criterion is what the SERVER composes for this operator on their NEXT request, which is
 * the only thing that survives a new browser. So every language THEN goes through
 * `page.request.get(...)` and reads the bytes, never the live document. `firstElementText`
 * rather than a substring sweep, for the reason its own JSDoc gives: every translatable node
 * ships EVERY locale in `data-translations`, so `html.includes('Bienvenue')` is true of an
 * English render and `not.toContain(<french>)` can never fail.
 */

import {
  CONSOLE_LANGUAGE_SELECT,
  CONSOLE_LANGUAGE_VALUE,
  chooseConsoleLanguage,
  consoleLanguageOptions,
  openOperatorMenu,
  saveConsoleLanguage,
} from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { expectAtRest, expectInFlight, holdRequests, pressAgain } from '@/specs/fixtures/in-flight'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Profile Admin' }

/** A second operator, so "per-account" can fail rather than being assumed. */
const SECOND = { email: 'second@example.com', password: 'SecondPass123!', name: 'Second Operator' }

/** A minimal, genuinely-decodable 1x1 PNG (not a renamed text file). */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** A file as the browser's chooser hands it over. */
interface PickedFile {
  readonly name: string
  readonly mimeType: string
  readonly buffer: Buffer
}

/**
 * Choose a picture the way an operator does: press the row's visible « Change »
 * and pick the file in the chooser it opens. The visible trigger is the island's
 * `<label>` for its input — the input itself also answers to the button role and
 * the name "Change", so the press is addressed by the drawn text instead.
 *
 * The chooser wait starts BEFORE the press, or a fast chooser fires before it is
 * listened for. Setting the file on the island's `sr-only` input instead would
 * pass over a trigger that opens nothing.
 */
async function choosePicture(page: Page, file: PickedFile): Promise<void> {
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('profile-picture-upload').getByText('Change', { exact: true }).click()
  await (await chooser).setFiles(file)
}

/**
 * The page's ONE landmark — the `<section aria-label>` holding every settings
 * row — and the four `<form>`s inside it that name themselves.
 *
 * Together these are the page's whole structural story, and the reason no row
 * carries a `region` of its own: a `region` per row would put the landmark list
 * where the page is, and on four of these rows it would additionally nest a
 * same-named landmark inside the `form` that already carries that name. The
 * naming a settings list needs went to the heading ladder instead — see
 * `docs/user-stories/as-business-admin/admin/dashboard/gdpr.md`, which states the decision
 * the rows of `src/admin/config/pages/dashboard-profile.page.json` carry out, and the sibling
 * `specs/admin/dashboard/gdpr.spec.ts`, which reads the same structure on the
 * other half of this one cluster.
 */
const SETTINGS_REGION = 'Account settings'
const FORM_LANDMARKS = [
  'Change your display name',
  'Change your email address',
  'Change your password',
  'Change the console language',
] as const

/**
 * The per-test server's base URL, read off the DEFAULT context.
 *
 * The harness pins it there at runtime, and `browser.newContext()` inherits
 * none of it — so a relative `goto('/login')` in a second context fails as an
 * INVALID URL rather than as a missed assertion. Same read as
 * `links/on-page-click-tracking.spec.ts`.
 */
function contextBaseURL(page: Page): string | undefined {
  return (page.context() as unknown as { _options?: { baseURL?: string } })._options?.baseURL
}

/**
 * The host app. Two declared languages, because a language SELECT offering one
 * option is a label rather than a choice — and because the clamp that refuses an
 * undeclared value needs something to be outside of.
 *
 * It declares NO `avatars` bucket, deliberately: an embedded console cannot
 * assume the host declared one, and that absence is exactly the condition the
 * picture criteria have to work under.
 */
const profileApp = {
  name: 'admin-dashboard-profile-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
    },
  ],
} as const

/** The console's read-only operator, holding its own `admin-viewer` role. */
const ADMIN_VIEWER = { email: 'reader@example.com', password: 'ReaderPass123!' }

/** An auditor, holding a role the app declares and labels. */
const AUDITOR = { email: 'ines@example.com', password: 'InesPass123!' }

/**
 * `profileApp` with one declared role: `auditor`, which reaches the console
 * read-only (`dashboardTier: admin-viewer`) and is labelled through a
 * translation key the app translates into English and French.
 */
const auditedApp = {
  ...profileApp,
  name: 'admin-dashboard-profile-audited-app',
  auth: {
    ...profileApp.auth,
    roles: [
      { name: 'auditor', label: '$t:roles.auditor', level: 20, dashboardTier: 'admin-viewer' },
    ],
  },
  languages: {
    ...profileApp.languages,
    translations: {
      en: { 'roles.auditor': 'Compliance auditor' },
      fr: { 'roles.auditor': 'Auditrice conformité' },
    },
  },
} as const

/** The auth `user` table on the engine this test runs on. */
function authUserTable(): string {
  return (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
    ? 'auth_user'
    : 'auth."user"'
}

/** Extract the `lang` attribute of the document's `<html>` element. */
function documentLang(html: string): string | undefined {
  return /<html[^>]*\slang="([^"]*)"/.exec(html)?.[1]
}

/**
 * Extract the TEXT CONTENT of the first `<tag>` in a raw SSR document.
 *
 * Borrowed verbatim from `language-url-routing.spec.ts`, and a copy rather than
 * an import for the reason that file records: a spec helper travelling between
 * suites is a dependency between suites.
 */
function firstElementText(html: string, tag: string): string | undefined {
  return new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`).exec(html)?.[1]
}

/**
 * How the browser itself says it arrived at the document currently loaded —
 * `'navigate'` for a `goto` or a followed link, `'reload'` for a document it
 * fetched again in place.
 *
 * THE ONE LIVE READING THIS FILE TRUSTS, and it is trusted for the same reason
 * every other live reading here is not. The console's DOM ships every locale in
 * `data-translations`, so any client-side repaint can make the page LOOK
 * French — which is why every language THEN in this file reads response bytes.
 * A navigation type cannot be repainted: an SPA swap leaves whatever the
 * document arrived as, and so does a repaint. Only the server composing the
 * document again turns it into `'reload'`.
 */
async function navigationType(page: Page): Promise<string | undefined> {
  return page.evaluate(
    () =>
      (
        globalThis.performance.getEntriesByType('navigation')[0] as
          PerformanceNavigationTiming | undefined
      )?.type
  )
}

/** The two preference rows, as the page names them and the column names them. */
const PREFERENCES = [
  {
    testId: 'profile-automation-alerts',
    name: /automation alerts/i,
    key: 'notifyAutomationAlerts',
  },
  { testId: 'profile-weekly-digest', name: /weekly summary/i, key: 'notifyWeeklyDigest' },
] as const

/**
 * Switch one preference row and save it, whichever way the row saves: a row
 * that submits on change needs no click, a row with a submit button needs
 * one. Either way the barrier is the `update-user` response, not a status
 * line, so a row that says "saved" without writing cannot pass.
 */
async function toggleAndSave(page: Page, testId: string, name: RegExp): Promise<void> {
  const form = page.getByTestId(testId)
  const saved = page.waitForResponse(
    (res) => res.url().includes('/api/auth/update-user') && res.request().method() === 'POST'
  )
  await form.getByRole('switch', { name }).click()
  const submit = form.locator('button[type="submit"]')
  if ((await submit.count()) > 0) await submit.click()
  expect((await saved).status()).toBe(200)
}

/** The three rows that send as they change, by the testid on their form. */
const SAVES_ON_CHANGE = ['profile-language', 'profile-automation-alerts', 'profile-weekly-digest']

/** The three rows the operator types into, by a field each one holds. */
const SAVES_ON_SUBMIT = ['name', 'newEmail', 'currentPassword']

/**
 * How a control is drawn at rest: its ground and its edge. Two controls of the
 * same button variant agree on both; `secondary` beside `outline` differs on
 * both (a filled muted ground, against the page ground under a drawn border).
 */
const restingDraw = (control: Locator) =>
  control.evaluate((node) => {
    const style = getComputedStyle(node)
    return {
      background: style.backgroundColor,
      border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
    }
  })

/**
 * `-023`: the rows that send on change draw no Save; the typed rows keep theirs,
 * each submit drawn as the picture row's Change is (one variant for the row
 * actions of a settings list, none of them primary), and the password's submit
 * named for what it changes rather than a second bare "Change".
 */
async function expectOnlyTypedRowsDrawSave(page: Page): Promise<void> {
  for (const testId of SAVES_ON_CHANGE) {
    const form = page.getByTestId(testId)
    await expect(form).toBeVisible()
    await expect(form.getByRole('button')).toHaveCount(0)
  }
  // The reference: the picture row's Change, the row action the page already
  // draws `outline`. It lives in the file-upload island, whose mount replaces
  // the server-rendered button: a draw read before the mount can land on the
  // detached node, whose computed style is empty. So the read waits for every
  // island on the page to have mounted (`data-island-ready`) first.
  await expect(page.locator('[data-island]:not([data-island-ready])')).toHaveCount(0)
  const change = page.getByTestId('profile-picture-upload').locator('[data-variant="outline"]')
  await expect(change).toHaveCount(1)
  await expect(change).toBeVisible()
  const reference = await restingDraw(change)
  for (const field of SAVES_ON_SUBMIT) {
    const form = page.locator('form', { has: page.locator(`input[name="${field}"]`) })
    const submit = form.locator('button[type="submit"]')
    await expect(submit).toBeVisible()
    expect(await restingDraw(submit), `the ${field} row's submit is drawn unlike Change`).toEqual(
      reference
    )
  }
  // The password row's submit says what it changes: the picture row already
  // owns a "Change", and two controls of one name on a page are one address.
  await expect(passwordForm(page).locator('button[type="submit"]')).toHaveAccessibleName(
    'Change password'
  )
}

/**
 * How a button is drawn at rest, with its box: ground, edge, height and corner.
 *
 * "At rest" is literal: a scheme flip starts the button recipe's
 * `transition-colors`, so a ground read the instant `emulateMedia` returns is a
 * frame of that transition, not the scheme's colour. The read lets two frames
 * pass (the flip's style recalc creates the transitions), then waits for every
 * transition still running on the control to finish before reading.
 */
const restingButtonDraw = (control: Locator) =>
  control.evaluate(async (node) => {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    await frame()
    await frame()
    await Promise.all(
      node.getAnimations().map((animation) =>
        animation.finished.then(
          () => undefined,
          () => undefined
        )
      )
    )
    const style = getComputedStyle(node)
    return {
      background: style.backgroundColor,
      border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
      height: style.height,
      radius: style.borderTopLeftRadius,
    }
  })

/**
 * `-023`: the data row's `Open My data` link is drawn as the outline button the
 * row actions above it are — the same ground, edge, height and corner as the
 * Display name row's Save — in the light scheme AND the dark one. A link dressed
 * by hand drifts from the recipe in exactly one of the two.
 */
async function expectDataLinkDrawnAsRowActions(page: Page): Promise<void> {
  const link = page.getByTestId('profile-gdpr-link')
  const save = page
    .locator('form', { has: page.locator('input[name="name"]') })
    .locator('button[type="submit"]')
  await page.mouse.move(0, 0)
  const grounds: string[] = []
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(link).toBeVisible()
    await expect(save).toBeVisible()
    const reference = await restingButtonDraw(save)
    grounds.push(reference.background)
    expect(
      await restingButtonDraw(link),
      `Open My data is drawn unlike Save in the ${colorScheme} scheme`
    ).toEqual(reference)
  }
  // CONTROL: the scheme really changed, so the dark half compared dark draws
  expect(grounds[0], 'the Save ground is the same in both schemes').not.toBe(grounds[1])
  await page.emulateMedia({ colorScheme: null })
}

/** `-024`: flipping Automation alerts off saves it — no button pressed — and it stays off. */
async function expectAlertsSavedByTheSwitchAlone(page: Page): Promise<void> {
  const form = page.getByTestId('profile-automation-alerts')
  const toggle = form.getByRole('switch', { name: /automation alerts/i })
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(form.getByRole('button')).toHaveCount(0)
  const saved = page.waitForResponse(
    (res) => res.url().includes('/api/auth/update-user') && res.request().method() === 'POST'
  )
  await toggle.click()
  const response = await saved
  expect(response.status()).toBe(200)
  expect(response.request().postDataJSON()).toEqual({ notifyAutomationAlerts: false })
  await expect(page.locator('[data-toast]').first()).toBeVisible()
  expect((await sessionUser(page))?.['notifyAutomationAlerts']).toBe(false)
  await page.reload()
  await expect(
    page.getByTestId('profile-automation-alerts').getByRole('switch', {
      name: /automation alerts/i,
    })
  ).toHaveAttribute('aria-checked', 'false')
}

/**
 * `-025`: choosing Français saves it — no button pressed — and the reloaded page
 * is French and confirms it. The identity line is the session-fill barrier, for
 * the reason {@link saveConsoleLanguage} gives.
 */
async function expectLanguageSavedByTheChoiceAlone(page: Page): Promise<void> {
  await expect(page.getByTestId('profile-identity-email')).not.toHaveText('')
  const form = page.getByTestId('profile-language')
  await expect(form.getByRole('button')).toHaveCount(0)
  const reloaded = page.waitForEvent('load')
  await chooseConsoleLanguage(page, 'fr-FR')
  await reloaded
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
  await expect(page.locator('[data-toast]').first()).toBeVisible()
  await expect(page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_VALUE)).toHaveValue(
    'fr-FR'
  )
}

/** `-026`: the new password states the rule; the current one states none. */
async function expectNewPasswordStatesTheRule(page: Page): Promise<void> {
  await expect(page.locator('input[name="newPassword"]')).toHaveAccessibleDescription(
    'At least 8 characters'
  )
  await expect(page.locator('input[name="currentPassword"]')).toHaveAccessibleDescription('')
}

/** The password row's own form. */
const passwordForm = (page: Page) =>
  page.locator('form', { has: page.locator('input[name="currentPassword"]') })

/** `-027` (first half): a wrong current password is refused ON its field, and focused. */
async function expectWrongCurrentPasswordMarked(page: Page): Promise<void> {
  const current = page.locator('input[name="currentPassword"]')
  await current.fill('NotMyPassword123!')
  await page.locator('input[name="newPassword"]').fill('BrandNewPass456!')
  const refused = page.waitForResponse((res) => res.url().includes('/api/auth/change-password'))
  await passwordForm(page).locator('button[type="submit"]').click()
  expect((await refused).status()).toBe(400)
  await expect(current).toHaveAttribute('aria-invalid', 'true')
  await expect(current).toHaveAccessibleDescription(/The current password is incorrect/)
  await expect(current).toBeFocused()
  await expect(page.locator('input[name="newPassword"]')).not.toHaveAttribute(
    'aria-invalid',
    'true'
  )
  await expect(page.locator('#profile-password-status')).toHaveText('')
}

/** The signed-in caller's own session user, as `get-session` returns it. */
async function sessionUser(page: Page): Promise<Record<string, unknown> | undefined> {
  const body = (await (await page.request.get('/api/auth/get-session')).json()) as {
    user?: Record<string, unknown>
  } | null
  return body?.user
}

/**
 * `-007`: with French saved on the first operator's account, a second operator
 * who saved nothing is served English, and the first one is still served French.
 *
 * The two share one browser, and the first signs out before the second signs in:
 * an account that saved nothing is served the language this browser remembers,
 * and a sign-out is what makes the browser forget it. With no cookie left, only
 * the account, or a language kept for the whole instance, can decide.
 */
async function expectSecondOperatorServedEnglish(
  page: Page,
  auth: Pick<ServerFixtures, 'signIn' | 'signOut' | 'createAuthenticatedAdmin'>
): Promise<void> {
  const rememberedLanguage = async () =>
    (await page.context().cookies()).find((cookie) => cookie.name === 'sovrium_language')

  // WHEN: the first operator signs out, and a second ADMIN signs in
  await auth.signOut()
  expect(await rememberedLanguage()).toBeUndefined()
  await auth.createAuthenticatedAdmin(SECOND)

  // CONTROL: the caller is the second operator, an admin who saved no language.
  const second = await sessionUser(page)
  expect(second?.['email']).toBe(SECOND.email)
  expect(second?.['role']).toBe('admin')
  expect(second?.['language'] ?? null).toBeNull()

  // THEN: the console admits them, in English. The status is read first, and no
  // redirect is followed: a not-found page and a sign-in page have a `lang` too.
  const forSecond = await page.request.get('/_admin', { maxRedirects: 0 })
  expect(forSecond.status()).toBe(200)
  expect(documentLang(await forSecond.text())).toBe('en-US')

  // AND: the first operator's French is on their account all along. They sign
  // back in on a browser that remembers no language, and are served French.
  await auth.signOut()
  await auth.signIn({ email: ADMIN.email, password: ADMIN.password })
  expect(await rememberedLanguage()).toBeUndefined()
  const forFirst = await page.request.get('/_admin', { maxRedirects: 0 })
  expect(forFirst.status()).toBe(200)
  expect(documentLang(await forFirst.text())).toBe('fr-FR')
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-PROFILE: the operator profile page', () => {
  // ==========================================================================
  // IDENTITY — the line that says who you are, on both ways in
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-PROFILE-001: a full load fills the identity line with the operator’s own email and an admin’s Admin chip, and the settings rows under it are named by their own h2s inside the page’s one region, beside the four forms that still name themselves',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator signed into the console
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open the profile page by a full document load
      await page.goto('/_admin/profile')

      // THEN: the identity line names them. `session: 'email'` renders nothing
      // server-side by design — the SSR pass is session-less so a cached page
      // never carries one reader's identity to the next — so this is a claim
      // about the CLIENT fill having run, and it is the cheap half of the pair
      // below.
      await expect(page.getByTestId('profile-identity-email')).toHaveText(ADMIN.email)

      // AND: the role chip beside the name names the operator's TIER, in the
      // words the sidebar's account row uses. It is the one value on this page
      // nobody can edit, and the reason the header is worth having at all — an
      // operator reading "Admin" beside their name knows why the console let
      // them in. Exactly one chip: the two tiers' chips are mutually exclusive.
      await expect(page.getByTestId('profile-identity-role')).toHaveCount(1)
      await expect(page.getByTestId('profile-identity-role')).toHaveText('Admin')

      // AND: the settings list HAS a structure, and it is a heading ladder.
      //
      // Every row's label is an `h2` (every row of
      // `src/admin/config/pages/dashboard-profile.page.json` draws one), so a reader
      // navigating by heading lands on the page title (My profile) and then travels the
      // properties of that account, one per row.
      //
      // Scoped to the page's ONE landmark — the `<section>` that holds the rows
      // — because the chrome around it may carry headings of its own (the
      // sidebar's group labels are fold buttons, DEC-1689 point 10, but a later chrome change
      // could bring a heading back), and an unscoped lookup would let the chrome answer for the
      // page. `exact: true` throughout: an accessible name matches case-insensitively by
      // SUBSTRING, so a loose lookup starts matching a neighbour the day a label grows a word.
      //
      // Two rows are asserted, not six, and deliberately: `Display name` is a
      // form row and `Your data` is a link row, so between them they cover both
      // shapes the list is built from. A row-by-row roll-call would restate the
      // config.
      const settings = page.getByRole('region', { name: SETTINGS_REGION, exact: true })
      await expect(settings).toBeVisible()
      await expect(
        page.getByRole('heading', { level: 1, name: 'My profile', exact: true })
      ).toBeVisible()
      await expect(
        page.locator('#admin-surface-content').getByText(ADMIN.name, { exact: true })
      ).toBeVisible()
      await expect(
        settings.getByRole('heading', { level: 2, name: 'Display name', exact: true })
      ).toBeVisible()
      await expect(
        settings.getByRole('heading', { level: 2, name: 'Your data', exact: true })
      ).toBeVisible()

      // AND: the four editable rows still NAME their own `<form>`. It is asserted
      // beside the headings rather than separately because the two are one decision:
      // these names are exactly why no row got a `region` of its own. A same-named
      // `region` wrapping a named `form` would nest two landmarks under one name — so
      // if a later change ever does add row regions, this assertion is what says the
      // forms were already carrying that job.
      for (const name of FORM_LANDMARKS) {
        await expect(settings.getByRole('form', { name, exact: true })).toBeVisible()
      }

      // CONTROL: the served bytes carry no identity. Without this the assertion
      // above is satisfied by an implementation that inlines the email into the
      // HTML — which would work here and leak across users behind any cache.
      const served = await (await page.request.get('/_admin/profile')).text()
      expect(served).not.toContain(ADMIN.email)
      //
      // The read-only operator's chip is `-030`'s: it reads the role
      // as the app calls it, from the session.
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-002: arriving by the operator menu fills the same line — the SPA swap re-runs the fill',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator signed into the console, on its root
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: they follow the operator menu to their profile. This is an SPA
      // navigation: the shell replaces `#admin-surface-content` without a
      // document load, so the markers arriving in the swapped region are only
      // filled if the swap re-runs `hydrateSessionBindings` — which is the
      // engine criterion `SHELL-SPA-015` owns and this one consumes.
      await openOperatorMenu(page)
      await page.getByRole('menuitem', { name: 'My profile' }).click()
      await expect(page).toHaveURL(/\/_admin\/profile$/)

      // Stamp the shell so the assertion below cannot be satisfied by a full
      // reload — the defect this pins is specific to the SWAP, and a page that
      // reloaded would fill the line correctly while proving nothing.
      const aside = page.locator('[data-testid="admin-sidebar"]')
      await expect(aside).toBeVisible()

      // THEN: the line names the operator, arrived at this way too
      await expect(page.getByTestId('profile-identity-email')).toHaveText(ADMIN.email)
    }
  )

  // ==========================================================================
  // PREFILL — the fields arrive carrying what they are about to change
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-PROFILE-003: the display-name field arrives carrying the operator’s current name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator whose account carries a display name
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open the profile page
      await page.goto('/_admin/profile')

      // THEN: the control is prefilled, so the operator edits what they have
      // rather than retyping it from memory into an empty box.
      await expect(page.locator('input[name="name"]')).toHaveValue(ADMIN.name)

      // CONTROL: and the served bytes still carry no identity — the fill is the
      // client's, so the page stays cacheable.
      const served = await (await page.request.get('/_admin/profile')).text()
      expect(served).not.toContain(ADMIN.name)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-004: the email field arrives carrying the operator’s current email',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator signed into the console
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open the profile page
      await page.goto('/_admin/profile')

      // THEN: the change-email control shows what it is about to change, rather
      // than an empty box the operator has to remember the contents of
      await expect(page.locator('input[name="newEmail"]')).toHaveValue(ADMIN.email)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-005: saving a name reports under its own control, and the session then returns the new name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator on their profile page
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')

      // CONTROL: every status line on the page is empty before the save, so the
      // assertions below report this gesture rather than a message that was
      // always there.
      await expect(page.locator('#profile-name-status')).toHaveText('')
      await expect(page.locator('#profile-language-status')).toHaveText('')

      // WHEN: they rename themselves. The submit is located through the field it
      // sits beside rather than by its label: "Save" is also the email and
      // password rows' submit, and a page-wide match would be ambiguous.
      const nameForm = page.locator('form', { has: page.locator('input[name="name"]') })
      // The box is filled from the session when its read answers: type only
      // once it holds the session's name, so the rename is what gets saved.
      await expect(page.locator('input[name="name"]')).toHaveValue(ADMIN.name)
      await page.locator('input[name="name"]').fill('Renamed Operator')
      await nameForm.getByRole('button', { name: /save/i }).click()

      // THEN: the confirmation is written by the control that produced it …
      await expect(page.locator('#profile-name-status')).not.toHaveText('')

      // … and by that one ALONE. This is the placement claim in the form the
      // page can actually make it: a settings list has one status target per
      // row, so a page-level banner — or a handler writing every target — is a
      // different thing from a row reporting on itself, and this is what tells
      // them apart.
      await expect(page.locator('#profile-language-status')).toHaveText('')
      await expect(page.locator('#profile-email-status')).toHaveText('')
      await expect(page.locator('#profile-password-status')).toHaveText('')

      // AND — the discriminating half. A status message is a claim about the
      // server, so read the server. A toast that fired on a request the backend
      // rejected satisfies everything above.
      const session = await (await page.request.get('/api/auth/get-session')).json()
      expect((session as { user?: { name?: string } }).user?.name).toBe('Renamed Operator')
    }
  )

  // ==========================================================================
  // LANGUAGE — per ACCOUNT, asserted on the bytes the server composes next
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-PROFILE-006: saving Français reloads the page the operator is on, and the server composes their next console document in French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator on their profile page, served English
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // CONTROL: English first. Without it, a console that had been French from
      // the first byte satisfies every THEN below.
      const before = await (await page.request.get('/_admin')).text()
      expect(documentLang(before)).toBe('en-US')

      await page.goto('/_admin/profile')

      // CONTROL for the reload claim: the operator arrived here by NAVIGATING.
      // Without it, reading `'reload'` after the save says nothing about the
      // save — a page that had been reloaded for any other reason, at any
      // earlier moment, would satisfy it just as well.
      expect(await navigationType(page)).toBe('navigate')

      // WHEN: they choose Français on their own profile and save it, the setting's only
      // home
      await saveConsoleLanguage(page, 'fr-FR')

      // THEN, FIRST: the document the OPERATOR is looking at has been replaced
      // by one the server composed again.
      //
      // This is the half a `page.request.get` cannot state, and the reason this
      // row spends a reload. The console's language is read by the SERVER at
      // render time, so nothing the page could do on its own would show the
      // choice taking hold: without `onSuccess.reload`, an operator who saved Français
      // would sit on an English console with a toast and no other sign anything had
      // happened. The byte read below proves the server WOULD answer in French on a
      // request the test fabricates; this proves the operator actually gets one.
      //
      // Read as a navigation type rather than as French copy on the live page,
      // for the reason {@link navigationType} gives: `data-translations` makes a
      // convincing client-side repaint free, and this is the one live signal a
      // repaint cannot produce.
      expect(await navigationType(page)).toBe('reload')

      // AND: the NEXT document the server composes for this operator is
      // French — sidebar rows included. Those labels live in the nav island's
      // own field and are resolved server-side, so they are precisely what a
      // client-side repaint leaves in English: a criterion stopping at `lang`
      // would pass on a console whose whole navigation was still English.
      const after = await (await page.request.get('/_admin')).text()
      expect(documentLang(after)).toBe('fr-FR')
      expect(firstElementText(after, 'h1')).toBe('Vue d’ensemble')
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-007: a second operator who chose nothing is still served English',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signOut, createAuthenticatedAdmin }) => {
      // GIVEN: one operator who has chosen French
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      expect(documentLang(await (await page.request.get('/_admin')).text())).toBe('fr-FR')

      // WHEN: a SECOND operator, who saved nothing, signs in on the same instance
      // THEN: they are served English. The preference is a column on a row, so
      // an implementation that stored it per-INSTANCE — in a process global, or
      // in the app's own `languages.default` — turns one operator's choice into
      // everybody's, and passes -006 while doing it.
      await expectSecondOperatorServedEnglish(page, { signIn, signOut, createAuthenticatedAdmin })
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-008: the same operator in a second browser context is served French with no gesture',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, browser }) => {
      // GIVEN: an operator who chose French once
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      expect(documentLang(await (await page.request.get('/_admin')).text())).toBe('fr-FR')

      // WHEN: the SAME operator signs in from a different browser — a fresh
      // context, so no cookie and no `localStorage` travels with them. This is
      // the whole reason the store is a user column: both existing stores are
      // per-browser and would leave this second machine English.
      const baseURL = contextBaseURL(page)
      const second = await browser.newContext(baseURL === undefined ? {} : { baseURL })
      try {
        // `/_admin/login`, not `/login`: console page paths are MOUNT-RELATIVE,
        // so `login.ts` authors `/login` and an operator visits it under the
        // base. The host app here declares no `/login` of its own, so the bare
        // path is not a shorter spelling of the same page — it is a different
        // one.
        const fresh = await second.newPage()
        await fresh.goto('/_admin/login')
        await fresh.getByLabel(/email/i).fill(ADMIN.email)
        await fresh.getByLabel(/password/i).fill(ADMIN.password)
        await fresh.getByRole('button', { name: /sign in|log in/i }).click()

        // CONTROL, and the one this test cannot do without. An ANONYMOUS
        // caller is served the app's default language, which is English — so a
        // sign-in that silently failed satisfies the THEN below by having no
        // account at all, and the test would report the feature working on an
        // instance where it never ran. Polled rather than asserted once,
        // because the session cookie lands on a navigation this does not await.
        await expect
          .poll(
            async () =>
              (
                (await (await fresh.request.get('/api/auth/get-session')).json()) as {
                  user?: { email?: string }
                } | null
              )?.user?.email
          )
          .toBe(ADMIN.email)

        // THEN: the console is French on arrival, with nothing chosen here
        const served = await (await fresh.request.get('/_admin')).text()
        expect(documentLang(served)).toBe('fr-FR')
      } finally {
        await second.close()
      }
    }
  )

  // ==========================================================================
  // PICTURE — on an app declaring no `avatars` bucket
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-PROFILE-009: with no picture the avatar draws initials, and an upload replaces them with the image',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator with no picture, on a host declaring NO avatars
      // bucket — the condition an embedded console always runs under
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')

      // CONTROL: initials first. The fall-back chain's third rung — derived
      // from the display name — so the image assertion below reports the
      // upload rather than a picture that was always there.
      const avatar = page.getByTestId('profile-avatar')
      await expect(avatar.locator('[data-avatar-initials]')).toBeVisible()
      await expect(avatar.locator('[data-avatar-image]')).toHaveCount(0)

      // WHEN: they press « Change » and pick a picture in the file chooser.
      // Picking a file IS the upload — the island POSTs it as soon as the input
      // changes, with no second confirming press.
      await choosePicture(page, {
        name: 'me.png',
        mimeType: 'image/png',
        buffer: PNG_1X1,
      })

      // THEN: the row says so, in its own status line …
      await expect(page.getByTestId('profile-picture-status')).not.toHaveText('')

      // … and the avatar draws the image instead of the initials. The header is
      // a different region from the control, so this is also the claim that the
      // picture appears WITHOUT a navigation: an operator who had to reload to
      // see their own choice would read the upload as having failed.
      await expect(avatar.locator('[data-avatar-image]')).toBeVisible()
      await expect(avatar.locator('[data-avatar-initials]')).toHaveCount(0)

      // AND: the bytes are actually retrievable. A `src` assertion alone passes
      // over a column set to a path nothing serves.
      const src = await avatar.locator('[data-avatar-image]').getAttribute('src')
      expect(src).toMatch(/^\/api\/buckets\//)
      const fetched = await page.request.get(String(src))
      expect(fetched.status()).toBe(200)
      expect(fetched.headers()['content-type']).toContain('image/')
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-010: a second upload replaces the first rather than adding one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator who already set a picture
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      const avatar = page.getByTestId('profile-avatar')
      await choosePicture(page, { name: 'first.png', mimeType: 'image/png', buffer: PNG_1X1 })
      await expect(avatar.locator('[data-avatar-image]')).toBeVisible()
      const firstSrc = await avatar.locator('[data-avatar-image]').getAttribute('src')

      // WHEN: they choose a different one
      await choosePicture(page, { name: 'second.png', mimeType: 'image/png', buffer: PNG_1X1 })

      // THEN: there is still exactly ONE picture, and it is a different object.
      // A page that appended would satisfy a bare visibility check, and the old
      // object would stay in storage as personal data nobody can reach.
      await expect(avatar.locator('[data-avatar-image]')).toHaveCount(1)
      await expect
        .poll(() => avatar.locator('[data-avatar-image]').getAttribute('src'))
        .not.toBe(firstSrc)
      expect((await page.request.get(String(firstSrc))).status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-011: removing the picture returns the avatar to initials',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator with a picture in place
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      const avatar = page.getByTestId('profile-avatar')
      await choosePicture(page, { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 })
      await expect(avatar.locator('[data-avatar-image]')).toBeVisible()
      const src = await avatar.locator('[data-avatar-image]').getAttribute('src')

      // WHEN: they remove it, and confirm. The question is asked because the
      // control sits one tab stop from "Change" and names no target of its own,
      // so an accidental press is a plausible way to lose a picture.
      await page.getByTestId('profile-picture-remove').click()
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: /remove/i })
        .click()

      // THEN: the avatar falls back to initials …
      await expect(avatar.locator('[data-avatar-initials]')).toBeVisible()
      await expect(avatar.locator('[data-avatar-image]')).toHaveCount(0)

      // … AND the stored object is gone. Clearing only the column would leave
      // an orphan in the bucket: a personal-data object nobody can see and
      // nobody will ever delete.
      expect((await page.request.get(String(src))).status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-012: a file above the size cap is refused before it is sent, and the avatar is unchanged',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator with no picture
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      const avatar = page.getByTestId('profile-avatar')
      await expect(avatar.locator('[data-avatar-initials]')).toBeVisible()

      // WHEN: they choose a 6 MiB file — over the declared 5 MiB cap
      await choosePicture(page, {
        name: 'huge.png',
        mimeType: 'image/png',
        buffer: Buffer.concat([PNG_1X1, Buffer.alloc(6 * 1024 * 1024)]),
      })

      // THEN: the refusal is reported where the gesture was made, and it SAYS
      // what is wrong. `maxFileSize` is enforced client-side, so this one never
      // reaches the network — which is the point of declaring it at all, and
      // why the message is the island's own live region rather than the row's
      // status line (that one is written by a server response there is none of).
      const upload = page.getByTestId('profile-picture-upload')
      await expect(upload.getByRole('alert')).toContainText(/too large|size limit/i)

      // AND: nothing changed. A page that reported an error AND set the image
      // would satisfy the line above while leaving the operator worse off.
      await expect(avatar.locator('[data-avatar-image]')).toHaveCount(0)
      await expect(avatar.locator('[data-avatar-initials]')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-013: a file that is not an image is refused and the avatar is unchanged',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator with no picture
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      const avatar = page.getByTestId('profile-avatar')

      // WHEN: they choose a text file wearing an image MIME type. The lie is
      // the point: a content-type check alone accepts this, and the route
      // decodes the real container instead.
      await choosePicture(page, {
        name: 'not-an-image.png',
        mimeType: 'image/png',
        buffer: Buffer.from('this is plainly not a PNG', 'utf8'),
      })

      // THEN: the operator is told. This refusal comes from the SERVER, and an
      // `onError` handler can only raise a toast — it carries no `status`
      // target — so the report is a destructive toast rather than the row's
      // own line. A `destructive` toast never expires, so it waits to be read.
      await expect(page.locator('[data-toast][data-variant="destructive"]')).toBeVisible()

      // AND: the avatar is untouched
      await expect(avatar.locator('[data-avatar-image]')).toHaveCount(0)
      await expect(avatar.locator('[data-avatar-initials]')).toBeVisible()
    }
  )

  // ==========================================================================
  // THE SIDEBAR DOES NOT CARRY IT
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-PROFILE-014: the console aside carries no language control — the setting lives here only',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator signed into the console
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open any console surface — the root will do, since the claim
      // is about the persistent chrome rather than about a page
      await page.goto('/_admin')

      // THEN: nothing in the aside offers a language. A per-browser toggle and a
      // per-account setting cannot both be the answer, so there is one control and it
      // is on the profile page.
      //
      // ⚠️ VIEWPORT. A sidebar control hidden from 768px up to but not including 1280px
      // (`md:max-xl:hidden`) WOULD be visible at exactly 1280, where the suite runs,
      // which is what makes this absence meaningful. A `test.use({ viewport })`
      // narrowing this file would make the assertion pass on a console that shipped a
      // switcher.
      await expect(page.locator('[data-testid="admin-sidebar"]')).toBeVisible()
      await expect(
        page.locator('[data-testid="admin-sidebar"] [data-testid="language-switcher"]')
      ).toHaveCount(0)

      // AND: nowhere else in the chrome either — a control moved from the aside
      // into the header would satisfy the line above.
      await expect(page.getByTestId('language-switcher')).toHaveCount(0)

      // AND — THE POSITIVE HALF, and the reason this is not a bare absence
      // sweep. The setting EXISTS, on the profile page. Without this, deleting the
      // feature outright passes. Both languages, because a control offering one option
      // is a label rather than a choice.
      await page.goto('/_admin/profile')
      const control = page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_SELECT)
      await expect(control).toBeVisible()
      expect(await consoleLanguageOptions(page)).toHaveLength(2)
    }
  )

  // ==========================================================================
  // NOTIFICATIONS — two per-account switches (-015 .. -019)
  //
  // Each is a one-field endpoint form over `/api/auth/update-user` whose control
  // is a `switch` pre-checked from `$session.<field>`. The preferences are
  // engine-owned `auth.user` columns, `NOT NULL DEFAULT true`, so every account
  // starts with both on.
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-PROFILE-015: the profile shows an Automation alerts switch, on by default',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator who has never touched their notification settings
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open their profile
      await page.goto('/_admin/profile')

      // THEN: the Notifications row offers an Automation alerts switch, and it
      // is ON — the column's default, read back through `$session`
      const toggle = page.getByTestId('profile-automation-alerts').getByRole('switch', {
        name: /automation alerts/i,
      })
      await expect(toggle).toBeVisible()
      await expect(toggle).toHaveAttribute('aria-checked', 'true')
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-016: switching automation alerts off persists across reloads',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator on their profile, alerts on
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')

      // WHEN: they switch automation alerts off and save
      await toggleAndSave(page, 'profile-automation-alerts', /automation alerts/i)

      // THEN: the account says so — the preference is stored, not only painted
      expect((await sessionUser(page))?.['notifyAutomationAlerts']).toBe(false)

      // AND: a fresh document opens the switch OFF. A switch that merely stayed
      // where the click left it would satisfy a check made before the reload.
      await page.reload()
      await expect(
        page.getByTestId('profile-automation-alerts').getByRole('switch', {
          name: /automation alerts/i,
        })
      ).toHaveAttribute('aria-checked', 'false')

      // CONTROL: the OTHER preference is untouched — one row writes one field
      expect((await sessionUser(page))?.['notifyWeeklyDigest']).toBe(true)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-017: a Weekly summary switch behaves the same',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator on their profile
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      const toggle = page.getByTestId('profile-weekly-digest').getByRole('switch', {
        name: /weekly summary/i,
      })

      // THEN (first): it is on by default
      await expect(toggle).toHaveAttribute('aria-checked', 'true')

      // WHEN: they switch it off and save
      await toggleAndSave(page, 'profile-weekly-digest', /weekly summary/i)

      // THEN: it is stored, and still off on a fresh document
      expect((await sessionUser(page))?.['notifyWeeklyDigest']).toBe(false)
      await page.reload()
      await expect(
        page.getByTestId('profile-weekly-digest').getByRole('switch', { name: /weekly summary/i })
      ).toHaveAttribute('aria-checked', 'false')

      // CONTROL: automation alerts stayed on
      expect((await sessionUser(page))?.['notifyAutomationAlerts']).toBe(true)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-018: a member cannot write either preference through update-user, refused like the language guard refuses',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedMember }) => {
      // GIVEN: the app, its admin, and a member
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })

      // CONTROL FIRST: the admin CAN write the field. Without it, a door that
      // refused everybody — or a field that did not exist — would satisfy the
      // refusal below.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const adminWrite = await page.request.post('/api/auth/update-user', {
        data: { notifyAutomationAlerts: false },
      })
      expect(adminWrite.status()).toBe(200)
      expect((await sessionUser(page))?.['notifyAutomationAlerts']).toBe(false)

      // WHEN: a member asks to write each preference for themselves
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Plain Member',
      })
      // The oracle: what the language guard answers when IT refuses a value.
      const languageRefusal = await page.request.post('/api/auth/update-user', {
        data: { language: 'xx-XX' },
      })
      expect(languageRefusal.status()).toBe(400)
      const languageBody = (await languageRefusal.json()) as Record<string, unknown>

      for (const { key } of PREFERENCES) {
        const refused = await page.request.post('/api/auth/update-user', {
          data: { [key]: false },
        })

        // THEN: refused with the same status, in the same error envelope — one
        // vocabulary for "this door does not take that from you"
        expect(refused.status()).toBe(languageRefusal.status())
        const body = (await refused.json()) as Record<string, unknown>
        expect(Object.keys(body).sort()).toEqual(Object.keys(languageBody).sort())
        expect(body['code']).toBe(languageBody['code'])
      }

      // AND: nothing was written — the member's row still carries the defaults
      const member = await sessionUser(page)
      expect(member?.['notifyAutomationAlerts']).toBe(true)
      expect(member?.['notifyWeeklyDigest']).toBe(true)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-019: the account export includes both notification preferences',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator who switched the weekly summary off and left alerts on
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const write = await page.request.post('/api/auth/update-user', {
        data: { notifyWeeklyDigest: false },
      })
      expect(write.status()).toBe(200)

      // WHEN: they export their own account
      const exported = await page.request.get('/api/account/export')
      expect(exported.status()).toBe(200)
      const body = (await exported.json()) as { profile?: Record<string, unknown> }

      // THEN: the profile section carries both preferences with their real
      // values — two DIFFERENT values, so an export hard-coding `true` fails
      expect(body.profile?.['notifyAutomationAlerts']).toBe(true)
      expect(body.profile?.['notifyWeeklyDigest']).toBe(false)
    }
  )

  // ==========================================================================
  // IN FLIGHT — a save is one request, whatever the operator's hands do
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-PROFILE-020: a Save held in flight is busy and keeps the focus, and three presses send one request',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator on their profile page, the rename request held at a
      // gate so its in-flight state can be read for as long as it lasts
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      const held = await holdRequests(page, '**/api/auth/update-user')
      const nameForm = page.locator('form', { has: page.locator('input[name="name"]') })
      const save = nameForm.locator('button[type="submit"]')
      // CONTROL: the submit is at rest before the press, so "busy" below is the
      // press's doing and not the way it was drawn
      await expectAtRest(save, 'Save')

      // WHEN: they rename themselves and press Save three times, fast
      await page.locator('input[name="name"]').fill('Hurried Operator')
      await save.click()
      await pressAgain(page, save)
      await pressAgain(page, save)

      // THEN: the submit is in flight — aria-disabled, aria-busy, the spinner,
      // the pending word — and the focus is still on it
      await expectInFlight(save, 'Sending…')
      await expect(save).toHaveAttribute('aria-disabled', 'true')
      await expect(save).toBeFocused()
      // AND: only the first press left the page
      expect(held.count()).toBe(1)

      // WHEN: the server answers
      held.release()

      // THEN: the submit is given back, still focused, and the one request was
      // the one that renamed them
      await expectAtRest(save, 'Save')
      await expect(save).toBeFocused()
      expect(held.count()).toBe(1)
      await expect(page.locator('#profile-name-status')).not.toHaveText('')
      expect((await sessionUser(page))?.['name']).toBe('Hurried Operator')
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-021: in a French console a Save in flight reads the French pending word',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator who chose French, on their profile page
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const chose = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(chose.status()).toBe(200)
      await page.goto('/_admin/profile')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      const held = await holdRequests(page, '**/api/auth/update-user')
      const nameForm = page.locator('form', { has: page.locator('input[name="name"]') })
      const save = nameForm.locator('button[type="submit"]')
      // CONTROL: the rest label is already French, so a pending word in English
      // is the runtime's fallback and not the page's language
      await expectAtRest(save, 'Enregistrer')

      // WHEN: they save a new name
      await page.locator('input[name="name"]').fill('Opératrice pressée')
      await save.click()

      // THEN: the in-flight word is the French built-in one, never "Sending…"
      await expectInFlight(save, 'Envoi…')

      // WHEN: the server answers
      held.release()

      // THEN: the rest label returns
      await expectAtRest(save, 'Enregistrer')
    }
  )

  // The name box is filled from the operator's session when the session read answers,
  // and an answer arriving after the operator typed leaves what they typed. The
  // platform rule is APP-PAGES-FORM-ENDPOINT-040.
  test(
    'ADMIN-DASHBOARD-PROFILE-029: a session read that answers after the operator typed a new name leaves the typed name, and still fills the email they did not touch',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator opening their profile while the session read is held
      // back, so they can type before it answers
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { promise: held, resolve: release } = Promise.withResolvers<void>()
      await page.route('**/api/auth/get-session**', async (route) => {
        await held
        await route.continue()
      })
      const sessionRead = page.waitForResponse((response) =>
        response.url().includes('/api/auth/get-session')
      )
      await page.goto('/_admin/profile')
      const name = page.locator('input[name="name"]')
      const email = page.locator('input[name="newEmail"]')
      await expect(name).toBeEditable()

      // WHEN: they type a new name, and only then does the session answer
      await name.fill('Renamed Operator')
      release()
      await sessionRead

      // THEN: the field they left alone fills from their session — the read did
      // land, so what follows is not a fill that never ran
      await expect(email).toHaveValue(ADMIN.email)

      // AND: the name they typed is still there
      await expect(name).toHaveValue('Renamed Operator')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one walk through the whole surface
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-PROFILE-022: the account menu holds exactly My profile, My data, Open app, Keyboard shortcuts, the three themes and Sign out',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator signed into the console, on its root — on an app
      // that declares API keys, so the absence of an API-keys entry below is a
      // placement decision rather than a capability the app lacks
      await startServerWithSchema(
        { ...profileApp, auth: { ...profileApp.auth, apiKeys: true } },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: they open the account menu at the foot of the sidebar
      await openOperatorMenu(page)

      // THEN: it holds the things about the ACCOUNT and the operator's own
      // session, in this order — and nothing else. API keys live in the
      // sidebar's Developers group, beside the API they unlock; feedback links
      // are not about this account.
      await expect(page.getByRole('menuitem')).toHaveText([
        'My profile',
        'My data',
        'Open app',
        'Keyboard shortcuts',
        'Sign out',
      ])

      // AND: the colour theme is one radio group of three, the current choice
      // checked — nothing stored yet, so System
      await expect(page.getByRole('menuitemradio')).toHaveText(['Light', 'Dark', 'System'])
      await expect(page.getByRole('menuitemradio', { name: 'System' })).toHaveAttribute(
        'aria-checked',
        'true'
      )

      // WHEN: the operator chooses Dark
      await page.getByRole('menuitemradio', { name: 'Dark' }).click()

      // THEN: the console turns dark at once
      await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/)

      // WHEN: they choose Open app, from a menu opened afresh
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
      await openOperatorMenu(page)
      await expect(page.getByRole('menuitem', { name: 'Open app' })).toBeVisible()
      const appTab = page.waitForEvent('popup')
      await page.getByRole('menuitem', { name: 'Open app' }).click()

      // THEN: the app itself opens beside the console, in a tab of its own —
      // its root, outside the mount
      const opened = await appTab
      await expect.poll(() => opened.url()).toBe(`${new URL(page.url()).origin}/`)
      await expect(page).toHaveURL(/\/_admin$/)
      await opened.close()

      // AND: My data leads to the page where the operator exports or erases
      // what the instance holds about them
      await openOperatorMenu(page)
      await expect(page.getByRole('menuitem', { name: 'My data' })).toBeVisible()
      await page.getByRole('menuitem', { name: 'My data' }).click()
      await expect(page).toHaveURL(/\/_admin\/gdpr$/)

      // WHEN: they choose Keyboard shortcuts
      await openOperatorMenu(page)
      await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click()

      // THEN: a dialog of that name lists the console's three shortcuts, each
      // beside its keys
      const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
      await expect(shortcuts).toBeVisible()
      await expect(shortcuts.getByTestId('admin-shortcuts').locator(':scope > *')).toHaveText([
        /^Search everything\s*⌘\s*K$/,
        /^Show or hide the sidebar\s*⌘\s*B$/,
        /^Close a menu or dialog\s*Esc$/,
      ])

      // AND: Escape closes it, leaving the operator where they were
      await page.keyboard.press('Escape')
      await expect(shortcuts).toBeHidden()
      await expect(page).toHaveURL(/\/_admin\/gdpr$/)

      // WHEN: the operator reads the console in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      await page.reload()
      await openOperatorMenu(page)
      await page.getByRole('menuitem', { name: 'Raccourcis clavier' }).click()

      // THEN: the item and its dialog read in French
      await expect(page.getByRole('dialog', { name: 'Raccourcis clavier' })).toBeVisible()
      await expect(page.getByTestId('admin-shortcuts')).toContainText('Tout rechercher')
    }
  )

  // ==========================================================================
  // SAVED AS THEY CHANGE, AND A PASSWORD ROW THAT EXPLAINS ITSELF (DEC-627)
  //
  // The language and the two notification rows send on change: a Save under a switch
  // would ask the operator to confirm a choice already made. The rows an operator types
  // into keep their Save. The password row states its minimum before the operator fails
  // it, and a wrong current password marks that field.
  //
  // The capabilities are the engine's and are specced in the platform tree
  // (`custom-endpoint-submit.spec.ts` -030..-039, `auth-components.spec.ts`
  // -038/-039); these criteria hold the console's config to them.
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-PROFILE-023: the Language and both Notifications rows draw no Save button, and the Display name, Email and Password rows keep theirs',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator on their profile page
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open it
      await page.goto('/_admin/profile')

      // THEN: the three rows that commit by their choice draw no button, and
      // the three rows typed into still offer their Save
      await expectOnlyTypedRowsDrawSave(page)

      // AND: the data row's link to My data is drawn as those row actions are,
      // in both schemes
      await expectDataLinkDrawnAsRowActions(page)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-024: switching Automation alerts off saves it at once with no button pressed, confirms it, and it is still off on a fresh document',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator on their profile page, alerts on
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')

      // WHEN: they flip the switch, and do nothing else
      // THEN: one request saved it, a toast confirmed it, and a reload reads it off
      await expectAlertsSavedByTheSwitchAlone(page)

      // CONTROL: the other preference was not written by this row
      expect((await sessionUser(page))?.['notifyWeeklyDigest']).toBe(true)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-025: choosing Français saves it at once with no button pressed, and the page reloads in French with the confirmation shown on it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator on their profile page, served English
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')

      // WHEN: they choose Français, and do nothing else
      // THEN: the page reloads in French, confirming the save on the new page
      await expectLanguageSavedByTheChoiceAlone(page)

      // AND: the server keeps it for the next document too
      expect(documentLang(await (await page.request.get('/_admin')).text())).toBe('fr-FR')
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-026: the new-password field states the password rule under it, and the current-password field states none',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator on an app with the default minimum of 8
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open their profile
      await page.goto('/_admin/profile')

      // THEN: the new password reads "At least 8 characters"; the current none
      await expectNewPasswordStatesTheRule(page)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-027: a wrong current password is marked on its field with the focus on it and changes nothing, and the right one then changes the password and clears the mark',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator on their profile page
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')

      // WHEN: they try to change their password with a wrong current one
      // THEN: the current-password field says why, and has the focus
      await expectWrongCurrentPasswordMarked(page)

      // WHEN: they type the right current password and send again
      await page.locator('input[name="currentPassword"]').fill(ADMIN.password)
      const changed = page.waitForResponse((res) => res.url().includes('/api/auth/change-password'))
      await passwordForm(page).locator('button[type="submit"]').click()

      // THEN: it is accepted — which also proves the refused attempt changed
      // nothing, since the original password is what it was checked against —
      // the row confirms it, and the mark is gone
      expect((await changed).status()).toBe(200)
      await expect(page.locator('#profile-password-status')).not.toHaveText('')
      await expect(page.locator('input[name="currentPassword"]')).not.toHaveAttribute(
        'aria-invalid',
        'true'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-028: on an app requiring 12 characters, the new-password field states "At least 12 characters" — the rule the app declares, not the default',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an operator on an app whose email-and-password strategy requires
      // at least 12 characters — a minimum the server enforces on every change
      await startServerWithSchema(
        {
          ...profileApp,
          auth: { strategies: [{ type: 'emailAndPassword', minPasswordLength: 12 }] },
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open their profile to change their password
      const served = await (await page.request.get('/_admin/profile')).text()
      await page.goto('/_admin/profile')

      // THEN: the rule under the new password is the app's: 12, not the default 8
      await expect(page.locator('input[name="newPassword"]')).toHaveAccessibleDescription(
        'At least 12 characters'
      )
      expect(served).toContain('At least 12 characters')
      expect(served).not.toContain('At least 8 characters')

      // AND: the current-password field still states no rule — it checks a
      // password that already exists
      await expect(page.locator('input[name="currentPassword"]')).toHaveAccessibleDescription('')
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-030: the role chip, the account badge and the read-only line read the role as the app calls it — Admin (read-only) for an admin-viewer, a declared role’s translated label in English and French — and never another role’s word',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: an app that declares an `auditor` role reaching the console read-only,
      // labelled through a translation key
      await startServerWithSchema(auditedApp, { adminBootstrap: ADMIN })
      const account = page.getByRole('button', { name: /(Account|Compte)$/ })
      const topBar = page.getByTestId('design-system-topbar')
      const chip = page.getByTestId('profile-identity-role')

      // WHEN: a read-only operator holding the console's own `admin-viewer` role
      // opens their profile
      await signUp({ ...ADMIN_VIEWER, name: 'Read-only Operator' })
      await executeQuery(
        `UPDATE ${authUserTable()} SET role = 'admin-viewer' WHERE email = '${ADMIN_VIEWER.email}'`
      )
      await signIn(ADMIN_VIEWER)
      await page.goto('/_admin/profile')
      await expect(page.getByTestId('profile-identity-email')).toHaveText(ADMIN_VIEWER.email)

      // THEN: the chip, the account badge and the read-only line all read the
      // role's own words — never « Viewer », the word of another role
      await expect(chip).toHaveCount(1)
      await expect(chip).toHaveText('Admin (read-only)')
      await expect(account.locator('[data-slot="badge"]')).toHaveText('Admin (read-only)')
      await expect(topBar).toContainText(
        'You can read, not change — your role is Admin (read-only)'
      )

      // AND: a reader who switched to French by the language cookie alone, with
      // no saved preference, reads the role in French too — the label follows
      // the language the console is served in, never half a sentence in English
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      await page.goto('/_admin/profile')
      await expect(chip).toHaveText('Administrateur (lecture seule)')
      await expect(topBar).toContainText(
        'Tu peux lire, pas modifier — ton rôle est Administrateur (lecture seule)'
      )
      await page.context().clearCookies({ name: 'sovrium_language' })
      await page.goto('/_admin/profile')
      await expect(chip).toHaveText('Admin (read-only)')

      // AND: the session the three read from carries those words
      const session = (await (await page.request.get('/api/auth/get-session')).json()) as {
        readonly user?: { readonly roleLabel?: string }
      }
      expect(session.user?.roleLabel).toBe('Admin (read-only)')

      // WHEN: an auditor — the app's own read-only role — opens their profile
      await signUp({ ...AUDITOR, name: 'Ines Auditor' })
      await executeQuery(
        `UPDATE ${authUserTable()} SET role = 'auditor' WHERE email = '${AUDITOR.email}'`
      )
      await signIn(AUDITOR)
      await page.goto('/_admin/profile')
      await expect(page.getByTestId('profile-identity-email')).toHaveText(AUDITOR.email)

      // THEN: all three read the label the app declares for the role
      await expect(chip).toHaveText('Compliance auditor')
      await expect(account.locator('[data-slot="badge"]')).toHaveText('Compliance auditor')
      await expect(topBar).toContainText(
        'You can read, not change — your role is Compliance auditor'
      )

      // WHEN: the auditor reads the console in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)
      await page.goto('/_admin/profile')

      // THEN: the label is the French translation of the same key
      await expect(chip).toHaveText('Auditrice conformité')
      await expect(account.locator('[data-slot="badge"]')).toHaveText('Auditrice conformité')
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-031: a French console names the admin tiers in French — Administrateur on the role chip and the account badge, never the English Admin',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: the app's admin, who reads the console in French by the language
      // cookie alone
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      const account = page.getByRole('button', { name: /(Account|Compte)$/ })
      const chip = page.getByTestId('profile-identity-role')

      // WHEN: the admin opens their profile
      await page.goto('/_admin/profile')
      await expect(page.getByTestId('profile-identity-email')).toHaveText(ADMIN.email)

      // THEN: the chip and the account badge name the tier in French
      await expect(chip).toHaveText('Administrateur')
      await expect(account.locator('[data-slot="badge"]')).toHaveText('Administrateur')

      // WHEN: an operator holding the console's editing tier opens theirs
      await signUp({ ...ADMIN_VIEWER, name: 'Editing Operator' })
      await executeQuery(
        `UPDATE ${authUserTable()} SET role = 'admin-editor' WHERE email = '${ADMIN_VIEWER.email}'`
      )
      await signIn(ADMIN_VIEWER)
      await page.goto('/_admin/profile')
      await expect(page.getByTestId('profile-identity-email')).toHaveText(ADMIN_VIEWER.email)

      // THEN: that tier reads in French too
      await expect(chip).toHaveText('Administrateur (édition)')
      await expect(chip).not.toHaveText(/^Admin\b/)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-032: the Language select says the choice applies as soon as it is made, on every browser the operator signs in from, in the operator’s language',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on their profile, served English
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const select = page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_SELECT)

      // WHEN: they open their profile
      await page.goto('/_admin/profile')

      // THEN: the select is described by when the choice applies — at once —
      // and where — on every browser the operator signs in from
      await expect(select).toHaveAccessibleDescription(
        'Applies as soon as you choose, on every browser you sign in from.'
      )

      // WHEN: the browser asks for French by the language cookie alone
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      await page.goto('/_admin/profile')

      // THEN: the description reads in French, the English one gone
      await expect(select).toHaveAccessibleDescription(
        'S’applique dès que tu choisis, sur tous les navigateurs où tu te connectes.'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-033: while the account has saved no language, the Language select shows the language the console is rendered in, never its first option',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin whose account has saved no language, on a browser that
      // asks for French by the language cookie
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await sessionUser(page))?.['language'] ?? null).toBeNull()
      await page.goto('/_admin/profile')
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])

      // WHEN: they open their profile
      await page.goto('/_admin/profile')
      await expect(page.getByTestId('profile-identity-email')).toHaveText(ADMIN.email)

      // THEN: the console is French, and the select says so — not « English »,
      // its first option, under a French page
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      const select = page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_VALUE)
      await expect(select).toHaveValue('fr-FR')

      // AND: nothing was saved by showing it
      expect((await sessionUser(page))?.['language'] ?? null).toBeNull()

      // WHEN: the cookie is gone, the console falls back to English
      await page.context().clearCookies({ name: 'sovrium_language' })
      await page.goto('/_admin/profile')

      // THEN: the select follows it
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
      await expect(select).toHaveValue('en-US')
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-034: saving a language on the profile writes it to the account and to this browser’s language cookie',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on their profile, with no language saved and no cookie
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      await expect(page.getByTestId('profile-identity-email')).toHaveText(ADMIN.email)
      const languageCookie = async () =>
        (await page.context().cookies()).find((cookie) => cookie.name === 'sovrium_language')
      expect(await languageCookie()).toBeUndefined()

      // WHEN: they choose Français, which saves it
      const reloaded = page.waitForEvent('load')
      await chooseConsoleLanguage(page, 'fr-FR')
      await reloaded

      // THEN: the account holds French
      expect((await sessionUser(page))?.['language']).toBe('fr-FR')

      // AND: so does this browser's language cookie, so a page that reads the
      // cookie before the session agrees with the account
      expect((await languageCookie())?.value).toMatch(/^fr/)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-035: an account whose language is saved as a bare language code reads it in the Language select as the option of that language, never a blank select',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin whose account saved its language as the bare code
      // « fr », as `update-user` accepts it and an automation or a script writes it
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr' },
      })
      expect(saved.status(), await saved.text()).toBe(200)

      // WHEN: they open their profile
      await page.goto('/_admin/profile')

      // CONTROL: the console is composed in French for it
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      await expect(page.getByTestId('profile-identity-email')).toHaveText(ADMIN.email)

      // THEN: the select shows Français — the option of that language — not an
      // empty control
      await expect(
        page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_VALUE)
      ).toHaveValue('fr-FR')
      await expect(
        page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_SELECT)
      ).toHaveText(/^\s*Français\s*$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-036: the Language row says a choice applies at once, on every browser, which is why it has no Save',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the profile
      await page.goto('/_admin/profile')

      // THEN: the row explains what its neighbours' Save would otherwise leave open
      await expect(
        page.getByText('Applies as soon as you choose, on every browser you sign in from.')
      ).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-037: the Picture row shows one Change',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the profile and sets a picture
      await page.goto('/_admin/profile')
      const upload = page.getByTestId('profile-picture-upload')
      await expect(upload).toBeVisible()
      await choosePicture(page, { name: 'portrait.png', mimeType: 'image/png', buffer: PNG_1X1 })
      await expect(page.getByTestId('profile-picture-status')).not.toBeEmpty()

      // THEN: a sighted reader finds one trigger, and a screen reader one too
      await expect(
        upload.getByText('Change', { exact: true }).filter({ visible: true })
      ).toHaveCount(1)
      await expect(upload.getByRole('button', { name: 'Change' })).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-PROFILE-REGRESSION: an operator reads their identity, renames, sets a picture, and switches the console to French',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      signOut,
      browser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signUp,
      executeQuery,
    }) => {
      test.setTimeout(80_000)

      await startServerWithSchema(profileApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const before = await (await page.request.get('/_admin')).text()
      expect(documentLang(before)).toBe('en-US')

      // The ORDER is the design, not the order the criteria are numbered in.
      // Three of these change state the ones after them read: the language is
      // saved late because every English assertion above it would then be
      // reading a console that speaks French, and `-007` comes LAST
      // on this database because it signs the operator out of this browser,
      // which forgets the language cookie `-034` reads.
      await test.step('ADMIN-DASHBOARD-PROFILE-001: a full load fills the identity line', async () => {
        await page.goto('/_admin/profile')
        await expect(page.getByTestId('profile-identity-email')).toHaveText(ADMIN.email)
        await expect(page.getByTestId('profile-identity-role')).toHaveText('Admin')
        expect(await (await page.request.get('/_admin/profile')).text()).not.toContain(ADMIN.email)
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-032: the Language select says the choice applies at once, on every browser, in English and in French', async () => {
        const select = page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_SELECT)
        await expect(select).toHaveAccessibleDescription(
          'Applies as soon as you choose, on every browser you sign in from.'
        )
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
        await page.goto('/_admin/profile')
        await expect(select).toHaveAccessibleDescription(
          'S’applique dès que tu choisis, sur tous les navigateurs où tu te connectes.'
        )
        await page.context().clearCookies({ name: 'sovrium_language' })
        await page.goto('/_admin/profile')
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-033: with no saved language, the select shows the language the console renders in', async () => {
        const select = page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_VALUE)
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
        await page.goto('/_admin/profile')
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
        await expect(select).toHaveValue('fr-FR')
        expect((await sessionUser(page))?.['language'] ?? null).toBeNull()
        await page.context().clearCookies({ name: 'sovrium_language' })
        await page.goto('/_admin/profile')
        await expect(select).toHaveValue('en-US')
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-023: only the typed rows draw a Save', async () => {
        await expectOnlyTypedRowsDrawSave(page)
        await expectDataLinkDrawnAsRowActions(page)
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-026: the new password states the rule', async () => {
        await expectNewPasswordStatesTheRule(page)
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-027: a wrong current password is marked on its field', async () => {
        await expectWrongCurrentPasswordMarked(page)
        await page.goto('/_admin/profile')
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-029: a late session read keeps the typed name and fills the untouched email', async () => {
        const { promise: held, resolve: release } = Promise.withResolvers<void>()
        await page.route('**/api/auth/get-session**', async (route) => {
          await held
          await route.continue()
        })
        const sessionRead = page.waitForResponse((response) =>
          response.url().includes('/api/auth/get-session')
        )
        await page.goto('/_admin/profile')
        const name = page.locator('input[name="name"]')
        await expect(name).toBeEditable()
        await name.fill('Renamed Operator')
        release()
        await sessionRead
        await expect(page.locator('input[name="newEmail"]')).toHaveValue(ADMIN.email)
        await expect(name).toHaveValue('Renamed Operator')
        await page.unroute('**/api/auth/get-session**')
        await page.goto('/_admin/profile')
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-003: the name field arrives prefilled', async () => {
        await expect(page.locator('input[name="name"]')).toHaveValue(ADMIN.name)
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-004: the email field arrives prefilled', async () => {
        await expect(page.locator('input[name="newEmail"]')).toHaveValue(ADMIN.email)
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-005: renaming reports under its own control', async () => {
        const nameForm = page.locator('form', { has: page.locator('input[name="name"]') })
        // Type only once the box holds the session's name (see -029).
        await expect(page.locator('input[name="name"]')).toHaveValue(ADMIN.name)
        await page.locator('input[name="name"]').fill('Renamed Operator')
        await nameForm.locator('button[type="submit"]').click()
        await expect(page.locator('#profile-name-status')).not.toHaveText('')
        // The row reports on ITSELF: a page-level banner, or a handler writing
        // every target, is a different thing and this is what tells them apart.
        await expect(page.locator('#profile-language-status')).toHaveText('')
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-020: three fast presses send one request', async () => {
        const held = await holdRequests(page, '**/api/auth/update-user')
        const save = page
          .locator('form', { has: page.locator('input[name="name"]') })
          .locator('button[type="submit"]')
        await save.click()
        await pressAgain(page, save)
        await pressAgain(page, save)
        await expectInFlight(save, 'Sending…')
        await expect(save).toBeFocused()
        expect(held.count()).toBe(1)
        held.release()
        await expectAtRest(save, 'Save')
        await expect(save).toBeFocused()
        expect(held.count()).toBe(1)
        await page.unroute('**/api/auth/update-user')
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-037: the Picture row shows one Change', async () => {
        const upload = page.getByTestId('profile-picture-upload')
        await expect(
          upload.getByText('Change', { exact: true }).filter({ visible: true })
        ).toHaveCount(1)
        await expect(upload.getByRole('button', { name: 'Change' })).toHaveCount(1)
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-009: a picture replaces the initials', async () => {
        const avatar = page.getByTestId('profile-avatar')
        await expect(avatar.locator('[data-avatar-initials]')).toBeVisible()
        await choosePicture(page, { name: 'me.png', mimeType: 'image/png', buffer: PNG_1X1 })
        await expect(avatar.locator('[data-avatar-image]')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-010: a second upload replaces the first', async () => {
        const image = page.getByTestId('profile-avatar').locator('[data-avatar-image]')
        const firstSrc = await image.getAttribute('src')
        await choosePicture(page, { name: 'second.png', mimeType: 'image/png', buffer: PNG_1X1 })
        await expect(image).toHaveCount(1)
        await expect.poll(() => image.getAttribute('src')).not.toBe(firstSrc)
        expect((await page.request.get(String(firstSrc))).status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-012: an oversize file is refused before it is sent', async () => {
        await choosePicture(page, {
          name: 'huge.png',
          mimeType: 'image/png',
          buffer: Buffer.concat([PNG_1X1, Buffer.alloc(6 * 1024 * 1024)]),
        })
        await expect(page.getByTestId('profile-picture-upload').getByRole('alert')).toContainText(
          /too large|size limit/i
        )
        // And the picture set above survived the refusal.
        await expect(
          page.getByTestId('profile-avatar').locator('[data-avatar-image]')
        ).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-013: a file that is not an image is refused', async () => {
        await choosePicture(page, {
          name: 'not-an-image.png',
          mimeType: 'image/png',
          buffer: Buffer.from('this is plainly not a PNG', 'utf8'),
        })
        await expect(page.locator('[data-toast][data-variant="destructive"]')).toBeVisible()
        await expect(
          page.getByTestId('profile-avatar').locator('[data-avatar-image]')
        ).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-011: removing it restores the initials', async () => {
        const src = await page
          .getByTestId('profile-avatar')
          .locator('[data-avatar-image]')
          .getAttribute('src')
        await page.getByTestId('profile-picture-remove').click()
        await page
          .getByRole('alertdialog')
          .getByRole('button', { name: /remove/i })
          .click()
        await expect(
          page.getByTestId('profile-avatar').locator('[data-avatar-initials]')
        ).toBeVisible()
        expect((await page.request.get(String(src))).status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-002: the operator menu leads to a filled identity line', async () => {
        await page.goto('/_admin')
        await openOperatorMenu(page)
        await page.getByRole('menuitem', { name: 'My profile' }).click()
        await expect(page).toHaveURL(/\/_admin\/profile$/)
        await expect(page.locator('[data-testid="admin-sidebar"]')).toBeVisible()
        await expect(page.getByTestId('profile-identity-email')).toHaveText(ADMIN.email)
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-022: the account menu holds exactly My profile, My data, Open app, Keyboard shortcuts, the three themes and Sign out', async () => {
        await page.goto('/_admin')
        await openOperatorMenu(page)
        await expect(page.getByRole('menuitem')).toHaveText([
          'My profile',
          'My data',
          'Open app',
          'Keyboard shortcuts',
          'Sign out',
        ])
        await expect(page.getByRole('menuitemradio')).toHaveText(['Light', 'Dark', 'System'])
        await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click()
        const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
        await expect(shortcuts.getByTestId('admin-shortcuts')).toContainText('Search everything')
        await page.keyboard.press('Escape')
        await expect(shortcuts).toBeHidden()
        // Back to the profile, where the walk continues
        await page.goto('/_admin/profile')
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-014: the aside never offered a language; this page does', async () => {
        await expect(
          page.locator('[data-testid="admin-sidebar"] [data-testid="language-switcher"]')
        ).toHaveCount(0)
        await expect(page.getByTestId('language-switcher')).toHaveCount(0)
        const control = page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_SELECT)
        await expect(control).toBeVisible()
        expect(await consoleLanguageOptions(page)).toHaveLength(2)
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-006 + ADMIN-DASHBOARD-PROFILE-025: choosing Français alone reloads this page in French, confirms it, and reaches the next composed document', async () => {
        expect(await navigationType(page)).toBe('navigate')
        await expectLanguageSavedByTheChoiceAlone(page)
        // The operator's own document was recomposed by the server, not just
        // the one the byte read below asks for.
        expect(await navigationType(page)).toBe('reload')
        const after = await (await page.request.get('/_admin')).text()
        expect(documentLang(after)).toBe('fr-FR')
        expect(firstElementText(after, 'h1')).toBe('Vue d’ensemble')
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-034: the saved language is this browser’s language cookie too', async () => {
        const cookie = (await page.context().cookies()).find(
          (candidate) => candidate.name === 'sovrium_language'
        )
        expect(cookie?.value).toMatch(/^fr/)
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-021: in the French console a Save in flight reads Envoi…', async () => {
        await page.goto('/_admin/profile')
        const held = await holdRequests(page, '**/api/auth/update-user')
        const save = page
          .locator('form', { has: page.locator('input[name="name"]') })
          .locator('button[type="submit"]')
        await expectAtRest(save, 'Enregistrer')
        await page.locator('input[name="name"]').fill('Opératrice pressée')
        await save.click()
        await expectInFlight(save, 'Envoi…')
        held.release()
        await expectAtRest(save, 'Enregistrer')
        await page.unroute('**/api/auth/update-user')
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-035: a language saved as a bare code reads as the option of that language', async () => {
        const saved = await page.request.post('/api/auth/update-user', {
          data: { language: 'fr' },
        })
        expect(saved.status(), await saved.text()).toBe(200)
        await page.goto('/_admin/profile')
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
        await expect(
          page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_VALUE)
        ).toHaveValue('fr-FR')
        await expect(
          page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_SELECT)
        ).toHaveText(/^\s*Français\s*$/)
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-008: a second browser is served French with no gesture', async () => {
        const baseURL = contextBaseURL(page)
        const second = await browser.newContext(baseURL === undefined ? {} : { baseURL })
        try {
          const fresh = await second.newPage()
          await fresh.goto('/_admin/login')
          await fresh.getByLabel(/email/i).fill(ADMIN.email)
          await fresh.getByLabel(/password/i).fill(ADMIN.password)
          await fresh.getByRole('button', { name: /sign in|log in/i }).click()
          // The sign-in must be PROVEN: an anonymous caller is served English,
          // so a silent failure satisfies nothing and looks like success.
          await expect
            .poll(
              async () =>
                (
                  (await (await fresh.request.get('/api/auth/get-session')).json()) as {
                    user?: { email?: string }
                  } | null
                )?.user?.email
            )
            .toBe(ADMIN.email)
          expect(documentLang(await (await fresh.request.get('/_admin')).text())).toBe('fr-FR')
        } finally {
          await second.close()
        }
      })

      // LAST on this database: it signs the first operator out and a DIFFERENT
      // one into this browser, and the steps above read the first one's account
      // and the language cookie a sign-out forgets.
      await test.step('ADMIN-DASHBOARD-PROFILE-007: a second operator who chose nothing is served English', async () => {
        await expectSecondOperatorServedEnglish(page, { signIn, signOut, createAuthenticatedAdmin })
      })

      // ── Story: ADMIN-DASHBOARD-PROFILE-REGRESSION-2 ──
      {
        await test.step('ADMIN-DASHBOARD-PROFILE-REGRESSION-2: an operator switches their notifications off, finds them off on reload and in their export, and a member cannot', async () => {
          await startServerWithSchema(profileApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/profile')
        })

        await test.step('ADMIN-DASHBOARD-PROFILE-015: automation alerts are on by default', async () => {
          await expect(
            page.getByTestId('profile-automation-alerts').getByRole('switch', {
              name: /automation alerts/i,
            })
          ).toHaveAttribute('aria-checked', 'true')
        })

        await test.step('ADMIN-DASHBOARD-PROFILE-016 + ADMIN-DASHBOARD-PROFILE-024: switching alerts off saves it with no button and persists across a reload', async () => {
          await expectAlertsSavedByTheSwitchAlone(page)
        })

        await test.step('ADMIN-DASHBOARD-PROFILE-017: the weekly summary switch does the same', async () => {
          const digest = page
            .getByTestId('profile-weekly-digest')
            .getByRole('switch', { name: /weekly summary/i })
          await expect(digest).toHaveAttribute('aria-checked', 'true')
          await toggleAndSave(page, 'profile-weekly-digest', /weekly summary/i)
          await page.reload()
          await expect(digest).toHaveAttribute('aria-checked', 'false')
        })

        await test.step('ADMIN-DASHBOARD-PROFILE-019: the export carries both preferences', async () => {
          const body = (await (await page.request.get('/api/account/export')).json()) as {
            profile?: Record<string, unknown>
          }
          expect(body.profile?.['notifyAutomationAlerts']).toBe(false)
          expect(body.profile?.['notifyWeeklyDigest']).toBe(false)
        })

        // LAST: it signs a different account into this browser.
        await test.step('ADMIN-DASHBOARD-PROFILE-018: a member is refused like the language guard refuses', async () => {
          await createAuthenticatedMember({
            email: 'member@example.com',
            password: 'MemberPass123!',
            name: 'Plain Member',
          })
          const languageRefusal = await page.request.post('/api/auth/update-user', {
            data: { language: 'xx-XX' },
          })
          const refused = await page.request.post('/api/auth/update-user', {
            data: { notifyAutomationAlerts: false },
          })
          expect(refused.status()).toBe(languageRefusal.status())
          expect((await sessionUser(page))?.['notifyAutomationAlerts']).toBe(true)
        })
      }

      // ── Story: the new-password rule is the one the app declares ──
      await test.step('ADMIN-DASHBOARD-PROFILE-028: on an app requiring 12 characters, the new password states "At least 12 characters"', async () => {
        await startServerWithSchema(
          {
            ...profileApp,
            auth: { strategies: [{ type: 'emailAndPassword', minPasswordLength: 12 }] },
          },
          { adminBootstrap: ADMIN, freshDatabase: true }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const served = await (await page.request.get('/_admin/profile')).text()
        await page.goto('/_admin/profile')
        await expect(page.locator('input[name="newPassword"]')).toHaveAccessibleDescription(
          'At least 12 characters'
        )
        expect(served).toContain('At least 12 characters')
        expect(served).not.toContain('At least 8 characters')
        await expect(page.locator('input[name="currentPassword"]')).toHaveAccessibleDescription('')
      })

      // ── Story: the role reads as the app calls it, in the reader's language ──
      await test.step('ADMIN-DASHBOARD-PROFILE-030: the chip, badge and read-only line read the role as the app calls it, in English and French', async () => {
        await startServerWithSchema(auditedApp, { adminBootstrap: ADMIN, freshDatabase: true })
        const account = page.getByRole('button', { name: /(Account|Compte)$/ })
        const topBar = page.getByTestId('design-system-topbar')
        const chip = page.getByTestId('profile-identity-role')
        await signUp({ ...ADMIN_VIEWER, name: 'Read-only Operator' })
        await executeQuery(
          `UPDATE ${authUserTable()} SET role = 'admin-viewer' WHERE email = '${ADMIN_VIEWER.email}'`
        )
        await signIn(ADMIN_VIEWER)
        await page.goto('/_admin/profile')
        await expect(chip).toHaveText('Admin (read-only)')
        await expect(account.locator('[data-slot="badge"]')).toHaveText('Admin (read-only)')
        await expect(topBar).toContainText(
          'You can read, not change — your role is Admin (read-only)'
        )
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
        await page.goto('/_admin/profile')
        await expect(chip).toHaveText('Administrateur (lecture seule)')
        await expect(topBar).toContainText(
          'Tu peux lire, pas modifier — ton rôle est Administrateur (lecture seule)'
        )
        await page.context().clearCookies({ name: 'sovrium_language' })
        await signUp({ ...AUDITOR, name: 'Ines Auditor' })
        await executeQuery(
          `UPDATE ${authUserTable()} SET role = 'auditor' WHERE email = '${AUDITOR.email}'`
        )
        await signIn(AUDITOR)
        await page.goto('/_admin/profile')
        await expect(chip).toHaveText('Compliance auditor')
        await page.request.post('/api/auth/update-user', { data: { language: 'fr-FR' } })
        await page.goto('/_admin/profile')
        await expect(account.locator('[data-slot="badge"]')).toHaveText('Auditrice conformité')
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-031: a French console names the admin tiers in French', async () => {
        const account = page.getByRole('button', { name: /(Account|Compte)$/ })
        const chip = page.getByTestId('profile-identity-role')
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page
          .context()
          .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
        await page.goto('/_admin/profile')
        await expect(page.getByTestId('profile-identity-email')).toHaveText(ADMIN.email)
        await expect(chip).toHaveText('Administrateur')
        await expect(account.locator('[data-slot="badge"]')).toHaveText('Administrateur')
        await executeQuery(
          `UPDATE ${authUserTable()} SET role = 'admin-editor' WHERE email = '${ADMIN_VIEWER.email}'`
        )
        await signIn(ADMIN_VIEWER)
        await page.goto('/_admin/profile')
        await expect(page.getByTestId('profile-identity-email')).toHaveText(ADMIN_VIEWER.email)
        await expect(chip).toHaveText('Administrateur (édition)')
      })

      await test.step('ADMIN-DASHBOARD-PROFILE-036: the Language row says a choice applies at once, on every browser, which is why it has no Save', async () => {
        // GIVEN: an admin signed in, on a fresh database and an English
        // browser: the steps above leave a French language behind
        await startServerWithSchema(profileApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await page.context().clearCookies({ name: 'sovrium_language' })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        // WHEN: the admin opens the profile
        await page.goto('/_admin/profile')

        // THEN: the row explains what its neighbours' Save would otherwise leave open
        await expect(
          page.getByText('Applies as soon as you choose, on every browser you sign in from.')
        ).toBeVisible()
      })
    }
  )
})
