/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateSync } from 'otplib'
import { CODE_SCROLL_REGION_SCRIPT } from '@/presentation/render/scripts/code-scroll-region-script'
import { SIDEBAR_CURRENT_REVEAL_SCRIPT } from '@/presentation/render/scripts/sidebar-current-reveal-script'
import { TABLE_SCROLL_REGION_SCRIPT } from '@/presentation/render/scripts/table-scroll-region-script'
import { test, expect } from '@/specs/fixtures'
import {
  expectAtRest,
  expectInFlight,
  holdRequests,
  pressAgain,
  recordArrivalOrder,
} from '@/specs/fixtures/in-flight'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * Resolve the computed `cursor` for the first element matching `selector`.
 * Hoisted to module scope (no closure over the test body) per
 * unicorn/consistent-function-scoping.
 */
const cursorOf = (page: Page, selector: string): Promise<string> =>
  page.locator(selector).evaluate((el) => getComputedStyle(el).cursor)

/**
 * The class list of the button named exactly `name`, as a set — the oracle
 * APP-PAGES-AUTH-NATIVE-008 compares a submit against: a `button` component's
 * own drawing of the same variant word, read off the live page.
 */
async function submitClassSet(page: Page, name: string): Promise<ReadonlySet<string>> {
  const attribute =
    (await page.getByRole('button', { name, exact: true }).getAttribute('class')) ?? ''
  return new Set(attribute.split(/\s+/).filter(Boolean))
}

/**
 * Assert that the form at `formSelector` is laid out by the SHARED form-layout
 * contract (`src/presentation/design/form-layout-classes.ts`), by
 * MEASURING the geometry that contract produces rather than by matching the
 * Tailwind class strings that produce it.
 *
 * ─── WHY GEOMETRY AND NOT A CLASS-STRING REGEX ──────────────────────────────
 *
 * The step this backs names a BEHAVIOUR — "renders through the shared
 * form-layout contract" — and a class regex asserts the MECHANISM instead. The two come apart in
 * both directions:
 *
 *  - A class regex FAILS on a rename that changes nothing a reader can see.
 *    A utility renamed for the same 14px rung would turn the spec red with nothing moved on screen.
 *  - A class regex PASSES on a real regression: classes hardcoded in the auth
 *    renderer instead of imported from the contract still match the literal, so
 *    the assertion cannot tell a genuinely shared form from a coincidentally
 *    identical one.
 *
 * Measured geometry removes the first failure — a rename that preserves the rendering keeps this
 * green — while holding the line the step exists for: an app never has to inject its own `<style>`
 * block to lay out an auth form. Drop the contract and the `<form>` is `display: block` and the
 * `<label>` is `inline`, so `row-gap` does not apply at all and every assertion below fails.
 *
 * It also catches a failure a class regex structurally cannot: a class that is
 * SPELLED but INERT. Every utility here has to survive the scan-free CSS
 * pipeline (`BUILTIN_CSS_CANDIDATES`) and resolve against the theme's spacing
 * and `--text-*` ladders. A value with no candidate entry, or a spacing step
 * with no variable behind it, emits no rule at all — the class list still
 * matches, and the form still renders with no gap.
 *
 * ─── WHAT THIS CANNOT SEE ────────────────────────
 *
 * Geometry cannot distinguish an IMPORTED class from a COPIED one. Neither can
 * a class regex, and no E2E can — the browser only ever sees the output. That
 * half of "shared" is pinned by
 * `src/presentation/design/form-layout-classes.test.ts`, which fixes each
 * helper's literal value together with its reasoning, and by the fact that
 * every renderer and island reaches these values through a `computeForm*Classes`
 * import. The E2E proves the contract REACHES the browser; the unit test proves
 * there is a single contract for it to reach. Neither is redundant.
 *
 * ─── WHERE THE NUMBERS COME FROM ────────────────────────────────────────────
 *
 * Not from this file. They are the rendered values of the contract, whose own
 * docstring cites the drawings that set them: a 14px form body, a 4px
 * label→control row, and a label on the same type rung as the control it
 * introduces (shadcn/ui's `Label` and `Input` both draw at `text-sm`).
 * A design change that moves a drawing SHOULD fail here — that is a deliberate
 * value change, and the pixel in the failure message is directly checkable
 * against the new drawing and against the unit test. A change that only respells
 * a utility does not.
 */
const expectSharedFormLayoutGeometry = async (page: Page, formSelector: string): Promise<void> => {
  await expect(page.locator(formSelector)).toBeVisible()

  const geometry = await page.evaluate((selector) => {
    const form = document.querySelector(selector)
    const field = form?.querySelector('[data-field="email"] label')
    const labelText = form?.querySelector('[data-field="email"] label > span')
    const control = form?.querySelector('[data-field="email"] input')
    if (!form || !field || !labelText || !control) {
      throw new Error(`shared form-layout probe: missing element under \`${selector}\``)
    }
    // `Number.parseFloat` is inlined rather than factored into a local helper:
    // this body is serialized and evaluated IN THE BROWSER, so it cannot close
    // over anything at module scope — which is where
    // unicorn/consistent-function-scoping would otherwise insist a local arrow
    // belongs. An unresolved `row-gap` computes to the string `normal`, which
    // parses to NaN and fails the assertion, so nothing is silently coerced to
    // a passing number.
    return {
      formDisplay: getComputedStyle(form).display,
      formDirection: getComputedStyle(form).flexDirection,
      fieldDisplay: getComputedStyle(field).display,
      fieldDirection: getComputedStyle(field).flexDirection,
      interFieldGap: Number.parseFloat(getComputedStyle(form).rowGap),
      intraFieldGap: Number.parseFloat(getComputedStyle(field).rowGap),
      labelSize: Number.parseFloat(getComputedStyle(labelText).fontSize),
      controlSize: Number.parseFloat(getComputedStyle(control).fontSize),
    }
  }, formSelector)

  // THE CONTROL for everything below: the form and each field are real column
  // flex containers. A bare `<form>` is `block` and a bare `<label>` is
  // `inline`, where `row-gap` is inert and computes to `normal` — so without
  // these four the gap assertions could go quietly vacuous rather than fail.
  expect(geometry.formDisplay).toBe('flex')
  expect(geometry.formDirection).toBe('column')
  expect(geometry.fieldDisplay).toBe('flex')
  expect(geometry.fieldDirection).toBe('column')

  // The rhythm, as rendered: 14px between stacked fields, 4px between a label
  // and the control it introduces.
  expect(geometry.interFieldGap).toBe(14)
  expect(geometry.intraFieldGap).toBe(4)

  // The type, as rendered: shadcn/ui draws a field's label (`text-sm`) and its
  // control (`md:text-sm`) on the SAME rung, so the label never out-ranks the
  // value it introduces and never shrinks below it either. The rung itself is
  // not pinned: it is the type ladder's to move, and the relation is what the
  // contract owns.
  expect(geometry.labelSize).toBeGreaterThan(0)
  expect(geometry.controlSize).toBe(geometry.labelSize)

  // …and the RELATION the two gaps exist to express, asserted in its own
  // right. A later change may rescale the whole form; it may not make a field
  // stop reading as one unit.
  expect(geometry.intraFieldGap).toBeLessThan(geometry.interFieldGap)
}

/**
 * E2E Tests for Native Auth-Form Styling + Localization (Pages)
 *
 * Source: docs/user-stories/as-developer/pages/auth-form-native-styling.md
 *         + docs/architecture/patterns/auth-form-native-styling.md
 * User Story: US-PAGES-AUTH-FORM-NATIVE-STYLING
 *
 * These specs assert that an embedded `{ type: 'form', action: { type: 'auth' } }`
 * renders through the SHARED form-layout contract
 * (`src/presentation/design/form-layout-classes.ts`) and is fully
 * configurable + localizable from config — so no app needs CSS injection,
 * `::before` label hacks, or a MutationObserver to make its login form look
 * designed and speak the right language.
 *
 * A French sign-in page therefore needs no `<style>` block, no CSS `::before` trick faking French
 * labels, and no placeholder-injecting MutationObserver.
 *
 * AUTH-NATIVE-002 (submitLabel) and AUTH-NATIVE-003/004 (configured + localized
 * labels/placeholders) cover the action-level `submitLabel` / `fields[]` overrides and the built-in
 * strings localized through `meta.lang` + app `languages`; AUTH-NATIVE-001 (shared layout classes)
 * and AUTH-NATIVE-005 (no CSS injection / no MutationObserver) anchor the design contract.
 */

/**
 * The page HTML with the platform's shared page runtimes taken out. Each of them
 * watches the document for its own purpose (the theme toggle's `aria-pressed`,
 * a code block or table becoming scrollable, the sidebar revealing its current
 * link) and none touches a form field. The "no MutationObserver" contract is
 * about every observer left once they are removed: one there is a form-styling
 * script, which is the anti-pattern this file forbids.
 */
const withoutPlatformPageRuntimes = (html: string): string =>
  [CODE_SCROLL_REGION_SCRIPT, TABLE_SCROLL_REGION_SCRIPT, SIDEBAR_CURRENT_REVEAL_SCRIPT]
    .reduce((rest, runtime) => rest.replaceAll(runtime, ''), html)
    // The theme-toggle runtime is concatenated into the body-end script and not
    // exported on its own: its two observers are the `sync` ones.
    .replaceAll('new MutationObserver(sync)', '')

/**
 * Sign Inès out, then type her password through the auth API: with two-step on,
 * the browser now holds a sign-in waiting for its code — the state in which a
 * code page shows its field.
 */
const holdSignInWaitingForCode = async (page: Page): Promise<void> => {
  await page.request.post('/api/auth/sign-out')
  await page.context().clearCookies()
  const owing = await page.request.post('/api/auth/sign-in/email', {
    data: { email: 'ines@marceau.example', password: 'Reliure-2026-Atelier' },
  })
  expect(((await owing.json()) as { twoFactorRedirect?: boolean }).twoFactorRedirect).toBe(true)
}

// ── The sign-in submit while the sign-in is on its way ───────────────────────
//
// While it is on its way, the sign-in form disables its submit, swaps in its pending word, draws a
// spinner and carries a busy mark; on a refusal it shows the error before the onError toast and
// puts the focus back on the submit. Each spec holds the sign-in at a gate.

/** A members' sign-in page whose form tells the reader when a sign-in fails. */
const membersSignInApp = {
  name: 'members-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      name: 'login',
      path: '/login',
      meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the members area' },
      components: [
        {
          type: 'form',
          props: { id: 'login-form' },
          action: {
            type: 'auth',
            method: 'login',
            strategy: 'email',
            submitLabel: 'Sign in',
            onError: { toast: { message: 'Sign-in failed', variant: 'error' } },
          },
        },
      ],
    },
  ],
} as const

const SIGN_IN = '**/api/auth/sign-in/email'

test.describe('US-PAGES-AUTH-FORM-NATIVE-STYLING: Native auth-form styling and localization', () => {
  test(
    'APP-PAGES-AUTH-NATIVE-001: auth form renders through the shared form-layout contract',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a login form with no styling overrides at all
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'login',
            path: '/login',
            meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
            components: [
              {
                type: 'form',
                props: { id: 'login-form' },
                action: { type: 'auth', method: 'login', strategy: 'email' },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the login page
      await page.goto('/login')

      // THEN: the form is laid out by the shared contract — never bare, never
      // needing an app-side <style> block to lay out its fields. Asserted as
      // rendered geometry rather than as class strings; see
      // `expectSharedFormLayoutGeometry` above for why, and for what that
      // deliberately does not cover.
      await expectSharedFormLayoutGeometry(page, '#login-form')
    }
  )

  test(
    'APP-PAGES-AUTH-NATIVE-002: action submitLabel overrides the built-in submit-button text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a login form with a custom submit label in config
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'login',
            path: '/login',
            meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
            components: [
              {
                type: 'form',
                props: { id: 'login-form' },
                action: {
                  type: 'auth',
                  method: 'login',
                  strategy: 'email',
                  submitLabel: 'Access console',
                },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the login page
      await page.goto('/login')

      // THEN: the submit button shows the configured label, not the built-in
      // hardcoded "Sign In"
      const submit = page.locator('#login-form button[type="submit"]')
      await expect(submit).toHaveText('Access console')
      await expect(submit).not.toHaveText(/Sign In/i)
    }
  )

  test(
    'APP-PAGES-AUTH-NATIVE-003: action fields override the built-in labels and placeholders',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a login form that overrides the email + password field labels and
      // placeholders from config (no bound table — purely action-level fields)
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'login',
            path: '/login',
            meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
            components: [
              {
                type: 'form',
                props: { id: 'login-form' },
                action: {
                  type: 'auth',
                  method: 'login',
                  strategy: 'email',
                  fields: [
                    { name: 'email', label: 'Work email', placeholder: 'you@company.example' },
                    { name: 'password', label: 'Your password', placeholder: 'At least 12 chars' },
                  ],
                },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the login page
      await page.goto('/login')

      // THEN: the visible labels reflect the configured overrides
      const form = page.locator('#login-form')
      await expect(form.locator('[data-field="email"] label > span')).toHaveText('Work email')
      await expect(form.locator('[data-field="password"] label > span')).toHaveText('Your password')

      // AND: the inputs carry the configured placeholders
      await expect(form.locator('[data-field="email"] input')).toHaveAttribute(
        'placeholder',
        'you@company.example'
      )
      await expect(form.locator('[data-field="password"] input')).toHaveAttribute(
        'placeholder',
        'At least 12 chars'
      )
    }
  )

  test(
    'APP-PAGES-AUTH-NATIVE-004: built-in strings localize through page meta.lang + app languages',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a French login page whose auth form relies on $t:key references
      // resolved server-side via the app-level centralized translations. The
      // built-in submit label + field labels must come out French — with NO
      // per-app CSS ::before trick faking the French text over hardcoded English.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        languages: {
          default: 'fr',
          supported: [
            { code: 'fr', locale: 'fr-FR', label: 'Français' },
            { code: 'en', locale: 'en-US', label: 'English' },
          ],
          translations: {
            fr: {
              'auth.email.label': 'Adresse e-mail',
              'auth.password.label': 'Mot de passe',
              'auth.submit': 'Se connecter',
            },
            en: {
              'auth.email.label': 'Email address',
              'auth.password.label': 'Password',
              'auth.submit': 'Sign in',
            },
          },
        },
        pages: [
          {
            name: 'connexion',
            path: '/connexion',
            meta: { lang: 'fr', title: 'Connexion', description: 'Connectez-vous à votre compte' },
            components: [
              {
                type: 'form',
                props: { id: 'login-form' },
                action: {
                  type: 'auth',
                  method: 'login',
                  strategy: 'email',
                  submitLabel: '$t:auth.submit',
                  fields: [
                    { name: 'email', label: '$t:auth.email.label' },
                    { name: 'password', label: '$t:auth.password.label' },
                  ],
                },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the French login page
      await page.goto('/connexion')

      // THEN: the labels and submit button are rendered in French, resolved
      // server-side from the centralized translations
      const form = page.locator('#login-form')
      await expect(form.locator('[data-field="email"] label > span')).toHaveText('Adresse e-mail')
      await expect(form.locator('[data-field="password"] label > span')).toHaveText('Mot de passe')
      await expect(form.locator('button[type="submit"]')).toHaveText('Se connecter')
    }
  )

  test(
    'APP-PAGES-AUTH-NATIVE-005: a styled localized auth form needs no style injection or MutationObserver',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a fully-configured native French login form.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        languages: {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
          translations: {
            fr: {
              'auth.email.label': 'Adresse e-mail',
              'auth.password.label': 'Mot de passe',
              'auth.submit': 'Se connecter',
            },
          },
        },
        pages: [
          {
            name: 'connexion',
            path: '/connexion',
            meta: { lang: 'fr', title: 'Connexion', description: 'Connectez-vous à votre compte' },
            components: [
              {
                type: 'form',
                props: { id: 'login-form' },
                action: {
                  type: 'auth',
                  method: 'login',
                  strategy: 'email',
                  submitLabel: '$t:auth.submit',
                  fields: [
                    {
                      name: 'email',
                      label: '$t:auth.email.label',
                      placeholder: 'vous@example.com',
                    },
                    { name: 'password', label: '$t:auth.password.label' },
                  ],
                },
              },
            ],
          },
        ],
      })

      // WHEN: requesting the page HTML
      const response = await page.goto('/connexion')
      const html = (await response?.text()) ?? ''

      // THEN: the rendered page contains NO app-injected form-styling CSS and NO
      // MutationObserver script — the native styling + localization contract
      // makes per-app hacks unnecessary. (The platform legitimately emits a tiny LTR/RTL direction
      // `<style>` in <head>; we assert only the absence of the auth-form CSS-injection
      // anti-pattern: a scoped `[data-field]` CSS rule and a placeholder-injecting
      // MutationObserver.)
      expect(html).not.toContain('[data-field]')
      // The platform's shared page runtimes observe the document for their own
      // purposes and touch no form field; any OTHER MutationObserver is the
      // anti-pattern.
      expect(withoutPlatformPageRuntimes(html)).not.toContain('MutationObserver')

      // AND: the form is fully visible and the French submit label is present
      const form = page.locator('#login-form')
      await expect(form).toBeVisible()
      await expect(form.locator('button[type="submit"]')).toHaveText('Se connecter')
    }
  )

  test(
    'APP-PAGES-AUTH-NATIVE-006: enabled buttons and a[href] links resolve cursor:pointer; disabled buttons keep cursor:not-allowed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page rendering the three design-system-wide cursor cases — an
      // enabled auth submit button (the `.btn` recipe carries NO cursor of its
      // own, so it relies entirely on the base-layer rule), an `<a href>` link,
      // and a disabled button carrying `cursor-not-allowed`.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'login',
            path: '/login',
            meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
            components: [
              {
                type: 'form',
                props: { id: 'login-form' },
                action: { type: 'auth', method: 'login', strategy: 'email' },
              },
              {
                type: 'link',
                props: { id: 'help-link', href: '/help' },
                content: 'Need help signing in?',
              },
              {
                type: 'button',
                content: 'Disabled action',
                props: { id: 'disabled-btn', disabled: true, className: 'cursor-not-allowed' },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the page
      await page.goto('/login')

      const cursorOf = (selector: string): Promise<string> =>
        page.locator(selector).evaluate((el) => getComputedStyle(el).cursor)

      // THEN: the enabled submit button resolves `cursor: pointer` — restored at
      // the CSS base layer (`button:not(:disabled) { cursor: pointer }`) after
      // Tailwind v4 dropped the browser default. The `.btn` recipe adds no cursor
      // utility, so on a broken base layer this would be the default arrow.
      expect(await cursorOf('#login-form button[type="submit"]')).toBe('pointer')

      // AND: an `<a href>` link resolves `cursor: pointer` (same base-layer rule,
      // `a[href]` selector).
      expect(await cursorOf('#help-link')).toBe('pointer')

      // AND: a DISABLED button does NOT resolve pointer — the base rule is scoped
      // to `:not(:disabled)`, and the `cursor-not-allowed` utility wins.
      expect(await cursorOf('#disabled-btn')).toBe('not-allowed')
    }
  )

  test(
    'APP-PAGES-AUTH-NATIVE-007: action pendingLabel drives the in-flight submit-button text (never a hardcoded "Loading...")',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a login form with a custom in-flight (pending) label in config,
      // threaded to the shared auth-form island exactly like `submitLabel`.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'login',
            path: '/login',
            meta: { lang: 'en-US', title: 'Login', description: 'Sign in to your account' },
            components: [
              {
                type: 'form',
                props: { id: 'login-form' },
                action: {
                  type: 'auth',
                  method: 'login',
                  strategy: 'email',
                  submitLabel: 'Sign in',
                  pendingLabel: 'Signing you in',
                },
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the login page
      await page.goto('/login')

      // Hold the sign-in request open so the in-flight button state is
      // observable deterministically (no timing race): the island stays pending
      // until we release the gate.
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route('**/api/auth/sign-in/email', async (route) => {
        await gate
        await route.continue()
      })

      const submit = page.locator('#login-form button[type="submit"]')

      // Idle: the button shows the configured submit label
      await expect(submit).toHaveText('Sign in')

      // Submit valid-format credentials so client validation passes and the
      // request fires (it is then held by the route gate).
      await page.locator('#login-form [data-field="email"] input').fill('user@example.com')
      await page.locator('#login-form [data-field="password"] input').fill('SomePass123!')
      await submit.click()

      // THEN: while the request is in flight, the button shows the CONFIGURED
      // pending label — not the built-in "Signing in…" default and never a hardcoded "Loading...".
      await expect(submit).toHaveText('Signing you in')
      await expect(submit).not.toHaveText(/Loading/i)

      // Release the held request so the page settles cleanly.
      release()
    }
  )

  test(
    'APP-PAGES-AUTH-NATIVE-008: action submitVariant paints the auth submit in the button vocabulary’s own words, and omitting it keeps the primary fill',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sign-in page whose password form is the main action and whose
      // magic-link form is the lesser alternative, asking for `secondary`;
      // beside them, the two `button` components that define what each word
      // paints — the oracle is read off the live page, never a class literal
      await startServerWithSchema({
        name: 'atelier-marceau',
        auth: { strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }] },
        pages: [
          {
            name: 'sign-in',
            path: '/sign-in',
            meta: { lang: 'en-GB', title: 'Sign in', description: 'Sign in to the back office' },
            components: [
              {
                type: 'form',
                props: { id: 'password-sign-in' },
                action: {
                  type: 'auth',
                  method: 'login',
                  strategy: 'email',
                  submitLabel: 'Sign in',
                },
              },
              {
                type: 'form',
                props: { id: 'link-sign-in' },
                action: {
                  type: 'auth',
                  method: 'login',
                  strategy: 'magicLink',
                  submitLabel: 'Email me a sign-in link',
                  submitVariant: 'secondary',
                },
              },
              { type: 'button', variant: 'secondary', content: 'Secondary reference' },
              { type: 'button', content: 'Primary reference' },
            ],
          },
        ],
      })

      // WHEN: the page is opened and both auth forms are drawn
      await page.goto('/sign-in')
      await expect(page.getByRole('button', { name: 'Email me a sign-in link' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()

      // The vocabulary, read off the page: what `secondary` adds and what
      // `default` adds, relative to each other
      const secondaryButton = await submitClassSet(page, 'Secondary reference')
      const defaultButton = await submitClassSet(page, 'Primary reference')
      const secondaryOnly = [...secondaryButton].filter((c) => !defaultButton.has(c))
      const defaultOnly = [...defaultButton].filter((c) => !secondaryButton.has(c))

      // VACUITY GUARD: two indistinguishable recipes would let every assertion
      // below hold on an implementation that ignores the key entirely
      expect(secondaryOnly.length).toBeGreaterThan(0)
      expect(defaultOnly.length).toBeGreaterThan(0)

      // THEN: the submit that named `secondary` wears the secondary recipe and
      // none of the primary one
      const namedSubmit = await submitClassSet(page, 'Email me a sign-in link')
      expect(secondaryOnly.filter((c) => !namedSubmit.has(c))).toEqual([])
      expect(defaultOnly.filter((c) => namedSubmit.has(c))).toEqual([])

      // AND: the submit that named nothing keeps the primary fill — the control
      // that keeps the lines above from passing by repainting every submit
      const bareSubmit = await submitClassSet(page, 'Sign in')
      expect(defaultOnly.filter((c) => !bareSubmit.has(c))).toEqual([])
      expect(secondaryOnly.filter((c) => bareSubmit.has(c))).toEqual([])
    }
  )

  test(
    'APP-PAGES-AUTH-NATIVE-009: a checkbox in an auth form keeps its own size beside its label instead of stretching to the width of the form',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: a bindery whose second sign-in step offers "Trust this device",
      // and whose security page turns two-step on (ending on "I have saved
      // these codes")
      await startServerWithSchema({
        name: 'atelier-marceau',
        auth: { strategies: [{ type: 'emailAndPassword' }], twoFactor: true },
        pages: [
          {
            name: 'second-step',
            path: '/second-step',
            meta: { lang: 'en-GB', title: 'Two-step', description: 'Enter your code' },
            components: [
              {
                type: 'form',
                props: { id: 'second-step' },
                action: {
                  type: 'auth',
                  method: 'verifyTwoFactor',
                  trustDevice: true,
                  submitLabel: 'Verify',
                },
              },
            ],
          },
          {
            name: 'security',
            path: '/security',
            meta: { lang: 'en-GB', title: 'Security', description: 'Your account' },
            components: [
              {
                type: 'form',
                props: { id: 'turn-on-two-step' },
                action: { type: 'auth', method: 'enableTwoFactor', submitLabel: 'Enable' },
              },
            ],
          },
        ],
      })

      // WHEN: Inès turns two-step on and reaches her recovery codes
      await signUp({
        email: 'ines@marceau.example',
        password: 'Reliure-2026-Atelier',
        name: 'Inès Garnier',
      })
      await page.goto('/security')
      await page.getByLabel('Password', { exact: true }).fill('Reliure-2026-Atelier')
      await page.getByRole('button', { name: 'Enable' }).click()
      const secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
      await page.getByLabel('Verification code').fill(generateSync({ secret }))
      await page.getByRole('button', { name: 'Verify' }).click()
      const saved = page.getByRole('checkbox', { name: 'I have saved these codes' })
      await expect(saved).toBeVisible()

      // THEN: that confirmation is a checkbox-sized box
      const savedBox = await saved.boundingBox()
      expect(savedBox?.width ?? Number.POSITIVE_INFINITY).toBeLessThan(32)

      // WHEN: she signs in again, her sign-in waiting for its code, and the
      // second-step page is drawn
      await holdSignInWaitingForCode(page)
      await page.goto('/second-step')
      const form = page.locator('#second-step')
      const trust = page.getByRole('checkbox', { name: 'Trust this device' })
      await expect(trust).toBeVisible()

      // THEN: the form is a full-width column (the control the measure needs)…
      const formBox = await form.boundingBox()
      expect(formBox?.width ?? 0).toBeGreaterThan(200)
      // …and the checkbox inside it is a checkbox-sized box, not a bar the width of the form
      const trustBox = await trust.boundingBox()
      expect(trustBox?.width ?? Number.POSITIVE_INFINITY).toBeLessThan(32)
    }
  )

  test(
    'APP-PAGES-AUTH-NATIVE-010: a className on an auth form stays on the form the reader uses once the page scripts have run',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: a sign-in form and a two-step form, each narrowed by its author
      // with a class and marked with one the engine never writes itself
      await startServerWithSchema({
        name: 'atelier-marceau',
        auth: { strategies: [{ type: 'emailAndPassword' }], twoFactor: true },
        pages: [
          {
            name: 'sign-in',
            path: '/sign-in',
            meta: { lang: 'en-GB', title: 'Sign in', description: 'Sign in' },
            components: [
              {
                type: 'form',
                props: { id: 'sign-in', className: 'max-w-xs bindery-sign-in' },
                action: {
                  type: 'auth',
                  method: 'login',
                  strategy: 'email',
                  submitLabel: 'Sign in',
                },
              },
            ],
          },
          {
            name: 'security',
            path: '/security',
            meta: { lang: 'en-GB', title: 'Security', description: 'Your account' },
            components: [
              {
                type: 'form',
                props: { id: 'turn-on-two-step', className: 'max-w-xs bindery-two-step' },
                action: { type: 'auth', method: 'enableTwoFactor', submitLabel: 'Enable' },
              },
            ],
          },
        ],
      })

      // WHEN: the sign-in page is open and its scripts have taken over (the
      // live submit is enabled; the first paint's is not)
      await page.goto('/sign-in')
      await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled()

      // THEN: the live form still carries the author's classes, and the
      // narrowing applies
      const signInForm = page.locator('#sign-in')
      await expect(signInForm).toHaveClass(/\bbindery-sign-in\b/)
      expect(await signInForm.evaluate((form) => getComputedStyle(form).maxWidth)).not.toBe('none')

      // WHEN: Inès opens her security page once signed in
      await signUp({
        email: 'ines@marceau.example',
        password: 'Reliure-2026-Atelier',
        name: 'Inès Garnier',
      })
      await page.goto('/security')
      await expect(page.getByRole('button', { name: 'Enable' })).toBeEnabled()

      // THEN: the two-step form keeps its author's classes too
      const twoStepForm = page.locator('#turn-on-two-step')
      await expect(twoStepForm).toHaveClass(/\bbindery-two-step\b/)
      expect(await twoStepForm.evaluate((form) => getComputedStyle(form).maxWidth)).not.toBe('none')
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test exercising the full native-styling + configurability +
  // localization workflow. Consolidates the 5 @spec tests above as test.step()
  // sections. Each step reuses the same configured French login form so the
  // shared-layout, submitLabel, configured-fields, localization, and
  // no-injection criteria are all asserted against one running surface.
  //
  // ==========================================================================
  test(
    'APP-PAGES-AUTH-NATIVE-REGRESSION: native, configurable, localized auth form end-to-end',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp }) => {
      await test.step('Setup: boot a French login page with submitLabel + localized fields', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          languages: {
            default: 'fr',
            supported: [
              { code: 'fr', locale: 'fr-FR', label: 'Français' },
              { code: 'en', locale: 'en-US', label: 'English' },
            ],
            translations: {
              fr: {
                'auth.email.label': 'Adresse e-mail',
                'auth.password.label': 'Mot de passe',
                'auth.submit': 'Se connecter',
                'auth.pending': 'Connexion…',
              },
              en: {
                'auth.email.label': 'Email address',
                'auth.password.label': 'Password',
                'auth.submit': 'Sign in',
                'auth.pending': 'Signing in…',
              },
            },
          },
          pages: [
            {
              name: 'connexion',
              path: '/connexion',
              meta: {
                lang: 'fr',
                title: 'Connexion',
                description: 'Connectez-vous à votre compte',
              },
              components: [
                {
                  type: 'form',
                  props: { id: 'login-form' },
                  action: {
                    type: 'auth',
                    method: 'login',
                    strategy: 'email',
                    submitLabel: '$t:auth.submit',
                    pendingLabel: '$t:auth.pending',
                    fields: [
                      {
                        name: 'email',
                        label: '$t:auth.email.label',
                        placeholder: 'vous@example.com',
                      },
                      { name: 'password', label: '$t:auth.password.label' },
                    ],
                  },
                },
                {
                  type: 'link',
                  props: { id: 'help-link', href: '/aide' },
                  content: "Besoin d'aide ?",
                },
                {
                  type: 'button',
                  content: 'Action désactivée',
                  props: { id: 'disabled-btn', disabled: true, className: 'cursor-not-allowed' },
                },
              ],
            },
          ],
        })
        await page.goto('/connexion')
      })

      await test.step('APP-PAGES-AUTH-NATIVE-001: renders through the shared form-layout contract', async () => {
        // Same measured geometry as the @spec test, on the localized form: the
        // contract is language-independent, so French labels must land on the
        // identical rhythm and type hierarchy.
        await expectSharedFormLayoutGeometry(page, '#login-form')
      })

      await test.step('APP-PAGES-AUTH-NATIVE-002: configured submitLabel overrides the built-in text', async () => {
        // $t:auth.submit resolves to the configured French label, not the
        // hardcoded English "Sign In".
        await expect(page.locator('#login-form button[type="submit"]')).toHaveText('Se connecter')
      })

      await test.step('APP-PAGES-AUTH-NATIVE-003: configured fields override labels and placeholder', async () => {
        const form = page.locator('#login-form')
        await expect(form.locator('[data-field="email"] label > span')).toHaveText('Adresse e-mail')
        await expect(form.locator('[data-field="password"] label > span')).toHaveText(
          'Mot de passe'
        )
        await expect(form.locator('[data-field="email"] input')).toHaveAttribute(
          'placeholder',
          'vous@example.com'
        )
      })

      await test.step('APP-PAGES-AUTH-NATIVE-004: built-in strings localize through meta.lang + languages', async () => {
        // The labels + submit are resolved server-side from the centralized
        // fr translations via the page meta.lang — French, not English.
        const form = page.locator('#login-form')
        await expect(form.locator('[data-field="email"] label > span')).toHaveText('Adresse e-mail')
        await expect(form.locator('[data-field="password"] label > span')).toHaveText(
          'Mot de passe'
        )
        await expect(form.locator('button[type="submit"]')).toHaveText('Se connecter')
      })

      await test.step('APP-PAGES-AUTH-NATIVE-006: enabled button + a[href] resolve cursor:pointer; disabled button keeps cursor:not-allowed', async () => {
        expect(await cursorOf(page, '#login-form button[type="submit"]')).toBe('pointer')
        expect(await cursorOf(page, '#help-link')).toBe('pointer')
        expect(await cursorOf(page, '#disabled-btn')).toBe('not-allowed')
      })

      await test.step('APP-PAGES-AUTH-NATIVE-007: the localized pendingLabel is threaded to the auth-form island', async () => {
        // The resolved French in-flight label ("Connexion…") is serialized into
        // the island props, wired exactly like submitLabel — so a localized
        // console never falls back to a hardcoded "Loading...".
        const islandProps = await page
          .locator('[data-island="auth-form"]')
          .getAttribute('data-island-props')
        expect(islandProps).toContain('Connexion')
      })

      await test.step('APP-PAGES-AUTH-NATIVE-005: no [data-field] CSS injection and no MutationObserver', async () => {
        const response = await page.goto('/connexion')
        const html = (await response?.text()) ?? ''
        expect(html).not.toContain('[data-field]')
        expect(withoutPlatformPageRuntimes(html)).not.toContain('MutationObserver')
      })

      // Story 2: the submit's variant and the checkbox's box
      {
        await test.step('APP-PAGES-AUTH-NATIVE-REGRESSION-2: a sign-in page weighs its alternative submit below its main one', async () => {
          await startServerWithSchema(
            {
              name: 'atelier-marceau',
              auth: { strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }] },
              pages: [
                {
                  name: 'sign-in',
                  path: '/sign-in',
                  meta: {
                    lang: 'en-GB',
                    title: 'Sign in',
                    description: 'Sign in to the back office',
                  },
                  components: [
                    {
                      type: 'form',
                      action: {
                        type: 'auth',
                        method: 'login',
                        strategy: 'email',
                        submitLabel: 'Sign in',
                      },
                    },
                    {
                      type: 'form',
                      action: {
                        type: 'auth',
                        method: 'login',
                        strategy: 'magicLink',
                        submitLabel: 'Email me a sign-in link',
                        submitVariant: 'secondary',
                      },
                    },
                    { type: 'button', variant: 'secondary', content: 'Secondary reference' },
                    { type: 'button', content: 'Primary reference' },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/sign-in')
          await expect(page.getByRole('button', { name: 'Email me a sign-in link' })).toBeVisible()
        })

        await test.step('APP-PAGES-AUTH-NATIVE-008: submitVariant secondary paints the secondary recipe, omission keeps the primary fill', async () => {
          const secondaryButton = await submitClassSet(page, 'Secondary reference')
          const defaultButton = await submitClassSet(page, 'Primary reference')
          const secondaryOnly = [...secondaryButton].filter((c) => !defaultButton.has(c))
          const defaultOnly = [...defaultButton].filter((c) => !secondaryButton.has(c))
          expect(secondaryOnly.length).toBeGreaterThan(0)
          const namedSubmit = await submitClassSet(page, 'Email me a sign-in link')
          expect(secondaryOnly.filter((c) => !namedSubmit.has(c))).toEqual([])
          const bareSubmit = await submitClassSet(page, 'Sign in')
          expect(defaultOnly.filter((c) => !bareSubmit.has(c))).toEqual([])
        })
      }

      // Story 3: the author's classes on the live form
      {
        await test.step('APP-PAGES-AUTH-NATIVE-REGRESSION-3: an auth form keeps its checkboxes at their own size and its author’s classes once its scripts run', async () => {
          await startServerWithSchema(
            {
              name: 'atelier-marceau',
              auth: { strategies: [{ type: 'emailAndPassword' }], twoFactor: true },
              pages: [
                {
                  name: 'second-step',
                  path: '/second-step',
                  meta: { lang: 'en-GB', title: 'Two-step', description: 'Enter your code' },
                  components: [
                    {
                      type: 'form',
                      props: { id: 'second-step', className: 'max-w-xs bindery-second-step' },
                      action: {
                        type: 'auth',
                        method: 'verifyTwoFactor',
                        trustDevice: true,
                        submitLabel: 'Verify',
                      },
                    },
                  ],
                },
                {
                  name: 'security',
                  path: '/security',
                  meta: { lang: 'en-GB', title: 'Security', description: 'Your account' },
                  components: [
                    {
                      type: 'form',
                      props: { id: 'turn-on-two-step', className: 'max-w-xs bindery-two-step' },
                      action: { type: 'auth', method: 'enableTwoFactor', submitLabel: 'Enable' },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-PAGES-AUTH-NATIVE-010: the live auth form keeps its author’s classes', async () => {
          await signUp({
            email: 'ines@marceau.example',
            password: 'Reliure-2026-Atelier',
            name: 'Inès Garnier',
          })
          await page.goto('/security')
          await expect(page.getByRole('button', { name: 'Enable' })).toBeEnabled()
          await expect(page.locator('#turn-on-two-step')).toHaveClass(/\bbindery-two-step\b/)
        })

        await test.step('APP-PAGES-AUTH-NATIVE-009: the "I have saved these codes" checkbox keeps its own size', async () => {
          await page.getByLabel('Password', { exact: true }).fill('Reliure-2026-Atelier')
          await page.getByRole('button', { name: 'Enable' }).click()
          const secret = (await page.getByTestId('totp-secret').textContent())?.trim() ?? ''
          await page.getByLabel('Verification code').fill(generateSync({ secret }))
          await page.getByRole('button', { name: 'Verify' }).click()
          const saved = page.getByRole('checkbox', { name: 'I have saved these codes' })
          await expect(saved).toBeVisible()
          const savedBox = await saved.boundingBox()
          expect(savedBox?.width ?? Number.POSITIVE_INFINITY).toBeLessThan(32)
        })

        await test.step('APP-PAGES-AUTH-NATIVE-009: the "Trust this device" checkbox keeps its own size', async () => {
          await holdSignInWaitingForCode(page)
          await page.goto('/second-step')
          const trust = page.getByRole('checkbox', { name: 'Trust this device' })
          await expect(trust).toBeVisible()
          const trustBox = await trust.boundingBox()
          expect(trustBox?.width ?? Number.POSITIVE_INFINITY).toBeLessThan(32)
        })
      }
      {
        // APP-PAGES-AUTH-NATIVE-PENDING-REGRESSION: the in-flight state, on its own app
        const submit = page.locator('#login-form button[type="submit"]')

        await test.step('APP-PAGES-AUTH-NATIVE-PENDING-REGRESSION: boot the members sign-in page', async () => {
          await startServerWithSchema(membersSignInApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-AUTH-NATIVE-011: one sign-in, a spinner beside Signing in…', async () => {
          const signIn = await holdRequests(page, SIGN_IN)
          await page.goto('/login')
          await page.locator('#login-form [data-field="email"] input').fill('reader@example.com')
          await page.locator('#login-form [data-field="password"] input').fill('ReaderPass123!')
          await submit.click()
          await expectInFlight(submit, 'Signing in\u2026')
          await pressAgain(page, submit)
          await signIn.reached(1)
          signIn.release()
          await expectAtRest(submit, 'Sign in')
          expect(signIn.count()).toBe(1)
          await page.unroute(SIGN_IN)
        })

        await test.step('APP-PAGES-AUTH-NATIVE-012: a refusal gives the submit back focused, error before toast', async () => {
          const refusal = await holdRequests(page, SIGN_IN, {
            answer: {
              status: 401,
              body: { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' },
            },
          })
          await page.goto('/login')
          const arrivals = await recordArrivalOrder(page, {
            error: '#login-form [role="alert"]',
            toast: '[data-toast]',
          })
          await page.locator('#login-form [data-field="email"] input').fill('reader@example.com')
          await page.locator('#login-form [data-field="password"] input').fill('ReaderPass124!')
          await submit.click()
          refusal.release()
          await expectAtRest(submit, 'Sign in')
          await expect(submit).toBeFocused()
          await expect(page.locator('[data-toast]', { hasText: 'Sign-in failed' })).toBeVisible()
          expect(await arrivals()).toEqual(['error', 'toast'])
        })
      }
      {
        // APP-PAGES-AUTH-NATIVE-013: a refused password with its next step, mail or no mail
        const alert = page.locator('#login-form [role="alert"][data-error]')
        const mistype = async () => {
          await signUp({ email: 'reader@example.com', password: 'ReaderPass123!', name: 'Reader' })
          await page.context().clearCookies()
          await page.goto('/login')
          await page.locator('#login-form [data-field="email"] input').fill('reader@example.com')
          await page.locator('#login-form [data-field="password"] input').fill('ReaderPass124!')
          await page.locator('#login-form button[type="submit"]').click()
        }

        await test.step('APP-PAGES-AUTH-NATIVE-013: where mail can leave, the title, the next step and the reset link', async () => {
          await startServerWithSchema(credentialErrorApp, { freshDatabase: true })
          await mistype()
          await expect(alert).toContainText('Email or password didn’t match.')
          await expect(alert).toContainText('Check both, or reset your password.')
          await expect(alert.getByRole('link', { name: 'Reset password' })).toHaveAttribute(
            'href',
            '/forgot-password'
          )
        })

        await test.step('APP-PAGES-AUTH-NATIVE-013: with no outgoing mail, a person as the next step and no link', async () => {
          await startServerWithSchema(credentialErrorApp, {
            mode: 'spawn',
            freshDatabase: true,
            env: { SMTP_HOST: '' },
          })
          await mistype()
          await expect(alert).toContainText('Email or password didn’t match.')
          await expect(alert).toContainText(
            'Check both, or ask an administrator to reset your password.'
          )
          await expect(alert.getByRole('link')).toHaveCount(0)
        })
      }
    }
  )
})

/**
 * The members' sign-in page, saying what to do after a refused password. Which
 * second line is drawn, and whether the reset link is, follows whether this
 * instance can send mail.
 */
const credentialErrorApp = {
  ...membersSignInApp,
  pages: [
    {
      ...membersSignInApp.pages[0],
      components: [
        {
          type: 'form',
          props: { id: 'login-form' },
          action: {
            type: 'auth',
            method: 'login',
            strategy: 'email',
            submitLabel: 'Sign in',
            credentialError: {
              title: 'Email or password didn’t match.',
              description: 'Check both, or reset your password.',
              descriptionWithoutMail: 'Check both, or ask an administrator to reset your password.',
              recovery: { label: 'Reset password', href: '/forgot-password' },
            },
          },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-AUTH-FORM-NATIVE-STYLING: a refused password says what to do next', () => {
  test(
    'APP-PAGES-AUTH-NATIVE-013: a sign-in form declaring credentialError answers a refused password with its title and next step, with the reset link only where mail can leave',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp }) => {
      // GIVEN: a member, and the sign-in page on an instance that sends mail
      await startServerWithSchema(credentialErrorApp)
      await signUp({ email: 'reader@example.com', password: 'ReaderPass123!', name: 'Reader' })
      await page.context().clearCookies()
      await page.goto('/login')

      // WHEN: the member mistypes the password
      await page.locator('#login-form [data-field="email"] input').fill('reader@example.com')
      await page.locator('#login-form [data-field="password"] input').fill('ReaderPass124!')
      await page.locator('#login-form button[type="submit"]').click()

      // THEN: the alert states the failure, then the next step, and links the reset
      const alert = page.locator('#login-form [role="alert"][data-error]')
      await expect(alert).toContainText('Email or password didn’t match.')
      await expect(alert).toContainText('Check both, or reset your password.')
      await expect(alert.getByRole('link', { name: 'Reset password' })).toHaveAttribute(
        'href',
        '/forgot-password'
      )

      // GIVEN: the same page on an instance with no outgoing mail
      await startServerWithSchema(credentialErrorApp, {
        mode: 'spawn',
        freshDatabase: true,
        env: { SMTP_HOST: '' },
      })
      await signUp({ email: 'reader@example.com', password: 'ReaderPass123!', name: 'Reader' })
      await page.context().clearCookies()
      await page.goto('/login')

      // WHEN: the member mistypes the password again
      await page.locator('#login-form [data-field="email"] input').fill('reader@example.com')
      await page.locator('#login-form [data-field="password"] input').fill('ReaderPass124!')
      await page.locator('#login-form button[type="submit"]').click()

      // THEN: the next step is a person, and no link leads to a form that sends nothing
      await expect(alert).toContainText('Email or password didn’t match.')
      await expect(alert).toContainText(
        'Check both, or ask an administrator to reset your password.'
      )
      await expect(alert.getByRole('link')).toHaveCount(0)
    }
  )
})

test.describe('US-PAGES-AUTH-FORM-NATIVE-STYLING: the sign-in submit while the sign-in is on its way', () => {
  test(
    'APP-PAGES-AUTH-NATIVE-011: a sign-in in flight is disabled, busy, and draws a spinner beside Signing in…, and a second press or Enter sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the members' sign-in page, its sign-in held at a gate
      await startServerWithSchema(membersSignInApp)
      const signIn = await holdRequests(page, SIGN_IN)
      await page.goto('/login')
      const submit = page.locator('#login-form button[type="submit"]')
      await expectAtRest(submit, 'Sign in')

      // WHEN: the reader signs in, then presses again and hits Enter in the password
      await page.locator('#login-form [data-field="email"] input').fill('reader@example.com')
      await page.locator('#login-form [data-field="password"] input').fill('ReaderPass123!')
      await submit.click()
      await expectInFlight(submit, 'Signing in\u2026')
      await pressAgain(page, submit)
      await page.locator('#login-form [data-field="password"] input').press('Enter')

      // THEN: one sign-in left the page
      expect(signIn.count()).toBe(1)
      signIn.release()
    }
  )

  test(
    'APP-PAGES-AUTH-NATIVE-012: a refused sign-in gives the submit back with focus on it, shows the error, and only then the onError toast',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the members' sign-in page, whose sign-in the server refuses
      await startServerWithSchema(membersSignInApp)
      const refusal = await holdRequests(page, SIGN_IN, {
        answer: {
          status: 401,
          body: { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' },
        },
      })
      await page.goto('/login')
      const submit = page.locator('#login-form button[type="submit"]')
      await expectAtRest(submit, 'Sign in')
      const arrivals = await recordArrivalOrder(page, {
        error: '#login-form [role="alert"]',
        toast: '[data-toast]',
      })

      // WHEN: the reader signs in with a mistyped password and the refusal comes back
      await page.locator('#login-form [data-field="email"] input').fill('reader@example.com')
      await page.locator('#login-form [data-field="password"] input').fill('ReaderPass124!')
      await submit.click()
      await expectInFlight(submit, 'Signing in\u2026')
      refusal.release()

      // THEN: the submit is given back with the focus on it, the error shows,
      // and the onError toast came after the error
      await expectAtRest(submit, 'Sign in')
      await expect(submit).toBeFocused()
      await expect(page.locator('#login-form [role="alert"][data-error]')).toBeVisible()
      await expect(page.locator('[data-toast]', { hasText: 'Sign-in failed' })).toBeVisible()
      expect(await arrivals()).toEqual(['error', 'toast'])
    }
  )
})
