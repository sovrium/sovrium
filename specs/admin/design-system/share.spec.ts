/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { signInConsoleViewer } from '@/specs/admin/console/_helpers'
import { test, expect, createTempConfigFile, cleanupTempConfigFile } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import { ZIP_PATH, downloadBundle, readZip, sha256Of } from './_bundle'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E specs for the revocable public share link over the Design System
 *
 * User Story: US-ADMIN-DESIGN-SYSTEM-SHARE
 *
 * Three surfaces, one feature:
 *
 * POST /api/admin/design-system/shares — mint (admin-guarded)
 *
 * GET /api/admin/design-system/shares — list (admin-guarded)
 *
 * DELETE /api/admin/design-system/shares/:id — revoke (admin-guarded)
 *
 * GET /s/design-system/{token} — READ (ANONYMOUS)
 *
 * ─── THE AUTHORISATION, AND ITS CONDITIONS ───
 *
 * ADR-022 amendment A3 authorises this anonymous reader under conditions, and this file
 * exists to assert them.
 *
 * A3 states the confidentiality condition in these words: a share reader that emits an
 * env value or a table row "is not a defective implementation of an authorised surface
 * — it is an unauthorised surface." `-033` asserts that condition, and `-029` the
 * disclosure.
 *
 * The tokens can be reconstructed from a stylesheet; the prose cannot. `principles`,
 * `voice`, `colorRoles` and `components` are the operator's authoring guidance,
 * per-component `dont` entries included. A3 decides to publish them, and makes the
 * operator's INFORMED act the thing that legitimises it. Hence `-029`: the disclosure
 * is on screen before the link exists, not in a confirmation shown after minting.
 *
 * ─── THE TOKEN ───
 *
 * 256 bits, as `bootstrap-token.ts` does it: `randomBytes(32).toString('hex')`, a
 * SHA-256 digest at rest, the plaintext returned once. Uniqueness is enforced on the
 * digest column, the only column that exists at rest.
 *
 * `-036` asserts the observable half of this: a length floor, a URL-safe charset,
 * pairwise distinctness, and no shared prefix across mints. The bit-count itself is a
 * unit-test claim.
 *
 * ─── THE CONTROL IS NAMED "CREATE", NOT "PUBLISH" ───
 *
 * The console page carries zero buttons matching
 * `/save|set|apply|edit|update|reset|publish/i`. "Create" is the accurate word for
 * minting: A3 says "Minting a token is creating a record", which D1 authorises by name,
 * while "publish" in D1's refused list means `draft → publish` of CONFIGURATION.
 *
 * `-031` re-asserts that page's three absences with the dialog open and with the token
 * minted, the two states this feature adds. A `<input readonly>` holding the minted URL
 * for copy-to-clipboard would be a `textbox`, and would break it.
 *
 * ─── THE GROUND THIS LANDS ON ───
 *
 * The console is not a React page. `/_admin/design-system` is a config page, and an
 * island carries its content escaped inside `data-island-props`, where
 * `locator('form')` cannot see it. That is why `-031` asserts the bound after
 * HYDRATION.
 *
 * `-035` asserts the admin guard on `/api/admin/design-system/shares`.
 *
 * `-040` asserts that the shares table is registered as an internal table with its
 * digest column denylisted: a short-link row holds a slug that is public by design,
 * while a share row holds the digest of a secret.
 *
 * ─── VACUITY, AND HOW EACH SPEC BELOW DEFEATS IT ───
 *
 * Every absence assertion in this file is trivially true against a server that never
 * mounted `/s/`. A 404 renders real HTML, and a missing route and a revoked token are
 * byte-identical, which is the anti-enumeration property working as designed. So:
 *
 * -033: "no env value in the body" is meaningless on an empty body. It is preceded by
 * four POSITIVE controls proving the design system's prose IS present in the same
 * response.
 *
 * -034: "404 after revoke" is true without any route. It is preceded by a 200 on the
 * SAME token.
 *
 * -035: "unknown token → 404" is true of any server. A valid token returning 200 sits
 * beside it in the same test.
 *
 * -038: a validator that refused every config would pass the refusal half. A
 * near-identical config outside `/s` must still validate.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Design Share Admin' }

const CONSOLE_PATH = '/_admin/design-system'

/**
 * The page that HOSTS the share island.
 *
 * The share link sits beside its three siblings: the DTCG JSON, the markdown brief, and
 * the CLI. All four are the same act — handing this design system to someone who is not
 * signed in to this instance — so together they are findable, and the link is legible
 * as one option among four.
 *
 * `ADMIN-DESIGN-SYSTEM-054` asserts the four sit together; the specs below assert the
 * island behaves there.
 */
/**
 * Where the share affordance lives: the console root, which IS the Overview.
 *
 * `ADMIN-DESIGN-SYSTEM-054` asserts the hand-over has exactly one home and that
 * `/design-system/agents` answers 404 for an admin.
 */
const SHARE_HOST_PATH = CONSOLE_PATH
const SHARES_API = '/api/admin/design-system/shares'
const readerPath = (token: string) => `/s/design-system/${token}`
/** The share's bundle download — the admin zip, served to the reader. */
const readerZipPath = (token: string) => `/s/design-system/${token}.zip`

/** Testids the console's share affordance exposes. */
const MINT_BUTTON = 'design-system-share-mint'
/**
 * The section's one sentence, which comes in two variants by capability: an
 * operator who can mint and revoke reads that a link "can be revoked here"; a
 * read-only operator reads who creates and revokes one instead. Exactly one of
 * the two reaches the page.
 */
const SHARE_BLURB = 'design-system-share-blurb'
const SHARE_BLURB_EDITOR = 'A share link is unlisted, needs no account, and can be revoked here.'
const SHARE_BLURB_READ_ONLY =
  'Share links are created and revoked by an operator who can make changes.'
/**
 * The mint disclosure and its confirm, addressed by ROLE rather than by testid.
 *
 * Minting is a `button.confirm` gate rendered by `inline-confirm-dialog.tsx`, which
 * emits no test ids.
 *
 * The accessible surface is also the better anchor: an `alertdialog` named by its own
 * title and buttons named by their own labels are what a screen-reader user meets, so a
 * copy change that would confuse a person fails a test. The copy is read from
 * `src/admin/config/pages/design-system/overview.ts` and quoted exactly.
 *
 * ─── THE BUTTON IS NOT NAMED "PUBLISH", AND THAT IS A CONSTRAINT ───
 *
 * `-031` runs `assertNoEditAffordance()` while this dialog is OPEN, and that sweep
 * refuses any button named `/publish/i` — D1 keeps `publish` for the `draft → publish`
 * of configuration, which this console may not do. So the confirm is `Create the link`:
 * minting a token is creating a record, which D1 authorises by name.
 *
 * The dialog's TITLE still asks "Publish this design system?" and that is fine — the
 * sweep reads button names, and the title is the one place the plain word is the honest
 * one, because publishing is exactly what the reader is being asked to weigh.
 */
const mintDialog = (page: Page) =>
  page.getByRole('alertdialog', { name: /publish this design system\?/i })

const confirmMint = (page: Page) =>
  mintDialog(page).getByRole('button', { name: 'Create the link' })

/**
 * The revoke confirmation.
 *
 * Revoking opens its own `alertdialog`, so every revoke in this file is two clicks —
 * the trigger, then the confirm. The confirm is scoped INSIDE the dialog deliberately:
 * the row's trigger is also labelled `Revoke`, and an unscoped `getByRole('button', {
 * name: 'Revoke' })` would match both and resolve to whichever came first.
 *
 * ─── IT TAKES THE DIALOG, NOT THE PAGE, AND THAT IS THE POINT ───
 *
 * A caller has to resolve the gate before it can confirm it, so inspecting and
 * confirming are two separate acts in the test's own text. A helper that resolved the
 * dialog itself would let a test confirm first and then assert on a dialog that is
 * already closed.
 */
const revokeDialog = (page: Page) => page.getByRole('alertdialog', { name: /revoke this link\?/i })

const confirmRevoke = (dialog: Locator) =>
  dialog.getByRole('button', { name: 'Revoke', exact: true })
const SHARE_URL = 'design-system-share-url'

/**
 * The token of the link just minted, read only once the address is really there.
 *
 * The span is filled by the mint's own `status` action out of `$response.url`,
 * so it is EMPTY — and `empty:hidden`, so not even rendered — until that
 * response lands. `innerText()` is not a retrying assertion: reading it on the
 * line after the click returns `''` whenever the round trip has not finished,
 * and the test then fails on a token of length zero several lines later, which
 * reads as "minting is broken" rather than as "the test did not wait".
 *
 * Waiting for the address SHAPE rather than for visibility is what makes the
 * wait mean something: a span made visible by any other write would satisfy
 * `toBeVisible()` while still carrying no link to take a token from.
 *
 * ─── `previous` IS REQUIRED ON A SECOND MINT ───────────────────────────────
 *
 * The shape wait is sufficient for the FIRST mint and silently wrong for every
 * one after it. The span is not cleared between mints, so on the second it
 * still holds the first address — `toContainText('/s/design-system/')` is
 * already true, resolves on the first poll, and returns the PREVIOUS token.
 *
 * Passing the previous token makes the wait wait for the CHANGE rather than for
 * the shape, which is the event the caller actually depends on.
 */
const mintedToken = async (page: Page, previous?: string): Promise<string> => {
  const url = page.getByTestId(SHARE_URL)
  await expect(url).toContainText('/s/design-system/')
  if (previous !== undefined) await expect(url).not.toContainText(previous)
  return (await url.innerText()).trim().split('/').pop() ?? ''
}
const REVOKE_BUTTON = 'design-system-share-revoke'

/**
 * SENTINELS. Every string below is distinctive enough that `toContain` /
 * `not.toContain` on a whole HTML document means what it says — no substring of
 * any of them occurs in Sovrium's own chrome, in Tailwind output, or in each
 * other.
 */
const SECRET_ENV_VALUE = 'sk_live_ZZQ_never_publish_this_9f31'
const SECRET_RECORD_VALUE = 'Marguerite Sentinelle du Dossier'

const PRINCIPLE = 'Colour is spent on error, and nowhere else.'
const TONE_DESTRUCTIVE = 'Name what is deleted, how many, and whether it is reversible.'
const COLOR_ROLE_USAGE = 'Primary CTA fill only. Never body text, never a border.'
const COMPONENT_DONT = 'Never nest one inside another — the heading levels collide.'

/**
 * The app under test: a fully-declared design system, PLUS the two things the
 * reader must never emit — a declared env var carrying a real value, and a
 * table holding a real row.
 */
const buildShareApp = () => ({
  name: 'design-system-share-app',
  // `apiKeys` is on because the MCP step below authenticates with one, and an API key
  // is a Better Auth plugin.
  auth: { strategies: [{ type: 'emailAndPassword' }] as const, apiKeys: true },
  env: [{ key: 'STRIPE_KEY', description: 'Payment provider key', required: false }],
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
    },
  ],
  components: [
    {
      name: 'section-header',
      type: 'container' as const,
      guidance: { dont: COMPONENT_DONT },
      children: [{ type: 'text' as const, element: 'h2' as const, content: '$title' }],
    },
  ],
  design: {
    colors: { background: '#101418', foreground: '#f2f4f3', primary: '#6b7f5e' },
    principles: [PRINCIPLE],
    voice: {
      personality: ['warm', 'direct', 'never condescending'],
      pronoun: 'tu',
      tone: { destructive: TONE_DESTRUCTIVE },
    },
    colorRoles: { primary: { usage: COLOR_ROLE_USAGE, pairsWith: 'foreground' } },
  },
})

/** The env the server boots with — the secret the reader must never emit. */
const SHARE_ENV = { STRIPE_KEY: SECRET_ENV_VALUE }

/** `sovrium validate` over an ad-hoc config, mirroring `specs/links/short-links.spec.ts:31`. */
const validateConfig = async (
  config: object
): Promise<{ exitCode: number | null; stderr: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stderr } = await captureCliCommand('validate', [configPath])
    return { exitCode, stderr }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-ADMIN-DESIGN-SYSTEM-SHARE: the design system, published behind a revocable link', () => {
  test(
    'ADMIN-DESIGN-SYSTEM-029: should name the prose it is about to publish before the link exists',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the design-system console of an app whose `design`
      // block carries all four prose categories
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(SHARE_HOST_PATH)

      // AND: No share exists yet. Asserted, not assumed — the whole spec is
      // about what the operator sees BEFORE one exists, so a leftover share
      // from a previous state would invalidate every step below.
      const before = await page.request.get(SHARES_API)
      expect(before.status()).toBe(200)
      expect(await before.json()).toEqual({ items: [], total: 0 })

      // WHEN: The admin reaches for the share affordance
      const mint = page.getByTestId(MINT_BUTTON)
      await expect(mint).toBeVisible()
      await mint.click()

      // THEN — THE A3 CONDITION. The disclosure names all four prose
      // categories, not merely "your design system".
      //
      // A2's "nothing to redact" argument covers the TOKENS, which a stranger
      // can reconstruct from a stylesheet. It does not cover these four, which
      // are mirrored nowhere public and are the operator's private authoring
      // guidance. An operator who wrote `dont` entries as notes to their own
      // team must not learn they were public from a stranger quoting them back.
      const disclosure = mintDialog(page)
      await expect(disclosure).toBeVisible()
      await expect(disclosure).toContainText(/principles/i)
      await expect(disclosure).toContainText(/voice|tone/i)
      await expect(disclosure).toContainText(/colou?r role/i)
      await expect(disclosure).toContainText(/component/i)

      // AND: It says the exposure is WIDER than the visual tokens. Naming the
      // four categories while implying they are "just the theme" would satisfy
      // the four assertions above and defeat their purpose.
      await expect(disclosure).toContainText(/not only|more than|as well as|beyond/i)

      // AND: It says who will be able to read it — "publishes" is meaningless
      // to an operator who assumes the link is somehow internal
      await expect(disclosure).toContainText(/anyone with the link|public|anonymous/i)

      // AND — THE ORDERING, WHICH IS THE ACTUAL CONDITION. "Before the link
      // exists" is the load-bearing half of A3's sentence: a disclosure shown
      // in a post-mint confirmation informs the operator of a decision already
      // taken. At this instant the dialog is open and NOTHING has been minted.
      const during = await page.request.get(SHARES_API)
      expect(await during.json()).toEqual({ items: [], total: 0 })

      // The region is EMPTY, not absent. `onSuccess.status` writes into
      // `document.getElementById(status.target)`, so the element it fills has to be on
      // the page BEFORE the action runs; a target that did not yet exist could never be
      // written to.
      //
      // What the criterion claims is that no ADDRESS has been handed out yet, and an
      // empty region says exactly that. The server-side check above is the stronger
      // half of the same claim.
      await expect(page.getByTestId(SHARE_URL)).toHaveText('')

      // WHEN: The admin confirms — and only then
      //
      // Awaited on the mint RESPONSE. The read below is a `page.request` call
      // with no auto-retry, so without this it races the POST it is measuring
      // and reports an empty list for a reason that has nothing to do with the
      // ordering this criterion is about.
      //
      // `toBeVisible()` on the region cannot stand in for the wait: the region
      // carries padding, so it has a box and is visible while still empty.
      const minted = page.waitForResponse(
        (res) => res.url().endsWith(SHARES_API) && res.request().method() === 'POST'
      )
      await confirmMint(page).click()
      expect((await minted).status(), 'the mint did not succeed').toBe(201)

      // THEN: The share now exists. The POSITIVE CONTROL for the ordering
      // above: without it, a build whose mint button is inert satisfies every
      // "nothing has been minted yet" assertion in this test.
      await expect(page.getByTestId(SHARE_URL)).not.toHaveText('')
      const after = (await (await page.request.get(SHARES_API)).json()) as {
        readonly items: readonly unknown[]
        readonly total: number
      }
      expect(after.items).toHaveLength(1)
      expect(after.total).toBe(1)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-030: should return the plaintext token exactly once and never re-serve it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed into the console
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: A share is minted
      const minted = await page.request.post(SHARES_API, { data: {} })
      expect(minted.status()).toBe(201)
      const body = (await minted.json()) as { id: string; token: string; url: string }

      // THEN: The mint response carries the plaintext — the one and only time
      // it is ever emitted
      expect(typeof body.token).toBe('string')
      expect(body.token.length).toBeGreaterThan(0)
      expect(body.url).toContain(body.token)

      // AND: The token WORKS. The positive control that makes every "the token
      // is not here" assertion below a statement about disclosure rather than
      // about a build that minted nothing usable.
      expect((await page.request.get(readerPath(body.token))).status()).toBe(200)

      // AND — THE DIGEST-ONLY PROPERTY, OBSERVED FROM OUTSIDE. Re-listing the
      // shares returns metadata and never the secret. A row that stored the
      // plaintext would almost certainly serve it here, because the list
      // endpoint is the natural place for a "copy the link again" affordance —
      // and a re-servable token is not revocable in any meaningful sense, since
      // an operator who can re-read it never learns it was compromised.
      const listed = await page.request.get(SHARES_API)
      const listText = await listed.text()
      expect(listText).not.toContain(body.token)

      // AND: Nor is the digest served — publishing SHA-256(token) hands an
      // offline verifier to anyone who reaches the admin API, and the whole
      // point of a fast hash over a high-entropy secret is that it is stored,
      // not shown.
      const rows = (
        (await listed.json()) as {
          readonly items: ReadonlyArray<Record<string, unknown>>
        }
      ).items
      expect(rows).toHaveLength(1)
      expect(rows[0]?.['id']).toBe(body.id)
      for (const key of ['token', 'tokenHash', 'token_hash', 'digest', 'hash']) {
        expect(rows[0]?.[key]).toBeUndefined()
      }

      // AND: Reloading the console does not re-surface it either — the console
      // reads the same list endpoint, so a leak there is a leak on every page
      // view rather than once
      await page.goto(SHARE_HOST_PATH)
      expect(await page.content()).not.toContain(body.token)

      // AND: Nor does an error payload. A 404 body that echoed the requested
      // token would put it in every proxy log between the reader and the
      // server, which is the leak this condition exists to prevent.
      const missed = await page.request.get(readerPath('definitely-not-a-real-token'))
      expect(missed.status()).toBe(404)
      expect(await missed.text()).not.toContain(body.token)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-031: should keep the console free of edit affordances in every share state',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the console
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(SHARE_HOST_PATH)

      // A LOCAL RESTATEMENT of `ADMIN-DESIGN-SYSTEM-003`'s three absences.
      // `003` asserts them on a console with no share affordance at all; this
      // asserts them in the two states the affordance introduces, which is
      // where they actually break.
      const assertNoEditAffordance = async () => {
        await expect(page.getByRole('textbox')).toHaveCount(0)
        await expect(page.locator('form')).toHaveCount(0)
        await expect(
          page.getByRole('button', { name: /save|set|apply|edit|update|reset|publish/i })
        ).toHaveCount(0)
      }

      // THEN — STATE 1: at rest, with the share affordance present.
      //
      // The positive control first: the page rendered AND carries the mint control, so
      // the three absences are not being satisfied by a blank page.
      //
      // Both halves are asserted rather than just the mint button: the host page's own
      // `h1` proves a real page rendered, and `design-system-share` proves the
      // affordance is on THIS page — which is the claim `-054` makes about the
      // hand-over having exactly one home.
      await expect(
        page.getByRole('heading', { level: 1, name: 'Design system', exact: true })
      ).toBeVisible()
      await expect(page.getByTestId('design-system-share')).toBeVisible()
      await expect(page.getByTestId(MINT_BUTTON)).toBeVisible()
      await assertNoEditAffordance()

      // AND: The mint control is named outside the refused verb set, and named
      // ACCURATELY. A3: "Minting a token is creating a record" — which D1
      // authorises by name. "Publish" is the word D1 refuses for `draft →
      // publish` of configuration, and spending it here would collide two
      // verbs the ADR spends a paragraph separating.
      await expect(page.getByTestId(MINT_BUTTON)).toHaveAccessibleName(/create|share/i)

      // WHEN — STATE 2: the mint dialog is open, carrying the A3 disclosure
      await page.getByTestId(MINT_BUTTON).click()
      await expect(mintDialog(page)).toBeVisible()

      // THEN: Still no edit affordance. A disclosure dialog is prose and two
      // buttons; wrapping it in a `<form>` for the submit semantics would be
      // the ordinary way to build it and would break `003`.
      await assertNoEditAffordance()

      // WHEN — STATE 3: a share exists and its URL is on screen
      await confirmMint(page).click()
      const url = page.getByTestId(SHARE_URL)
      await expect(url).toBeVisible()

      // THEN: The URL is rendered as TEXT, not in a form control.
      //
      // THE PREDICTABLE BREAK. `<input readonly value={url}>` is the
      // conventional copy-to-clipboard pattern and is a `textbox` — it would
      // fail `003` on a page that acquired nothing resembling an editor. The
      // affordance is a static element plus a copy button.
      await expect(url).not.toHaveJSProperty('tagName', 'INPUT')
      await expect(url).not.toHaveJSProperty('tagName', 'TEXTAREA')
      await assertNoEditAffordance()

      // AND: The revoke control is likewise outside the refused verb set
      await expect(page.getByTestId(REVOKE_BUTTON).first()).toHaveAccessibleName(/revoke|delete/i)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-032: should serve the design system to an anonymous reader holding the token',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut }) => {
      // GIVEN: An admin has minted a share
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { token } = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
        token: string
      }

      // WHEN: Every trace of the session is gone and an anonymous reader — the
      // agency, the client stakeholder, the person who will never have a login
      // on this instance — follows the link
      await signOut()
      await page.context().clearCookies()
      await page.goto(readerPath(token))

      // THEN: They get the design system, with no account and no 404.
      //
      // This is the case A3 exists to serve.
      await expect(page.getByRole('heading', { name: /design system/i }).first()).toBeVisible()

      // AND: The tokens are there, rendered rather than described
      const html = await page.content()
      expect(html).toContain('#6b7f5e')

      // AND: The PROSE is there — the half A3 had to decide about, and the half
      // that makes the artifact worth sending to an agency at all. A share
      // emitting swatches without the rules for using them would be the
      // value-free half of the charter.
      expect(html).toContain(PRINCIPLE)
      expect(html).toContain(TONE_DESTRUCTIVE)
      expect(html).toContain(COLOR_ROLE_USAGE)
      expect(html).toContain(COMPONENT_DONT)

      // AND: The reader is still anonymous afterwards — no session was issued.
      // A3: "nobody gets an account."
      //
      // Asserted on SESSION cookies specifically, not on an empty cookie jar. A
      // bare `toEqual([])` would break on any unrelated locale or analytics
      // cookie the platform legitimately sets on a page view, and a spec that
      // fails for a reason it does not name gets "fixed" by weakening it.
      const cookies = await page.context().cookies()
      expect(cookies.filter((cookie) => /session|auth/i.test(cookie.name))).toEqual([])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-033: should emit design and theme only — never an env value, never a table row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut }) => {
      // GIVEN: An app whose env carries a real secret and whose table holds a
      // real row
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const created = await page.request.post('/api/tables/contacts/records', {
        data: { name: SECRET_RECORD_VALUE },
      })
      expect(created.status()).toBe(201)

      // AND: Both are genuinely reachable elsewhere for this admin. THE
      // SENTINEL CONTROL: if the record insert silently failed or the env var
      // never reached the process, every `not.toContain` below would pass
      // against a server that leaks freely.
      const records = await page.request.get('/api/tables/contacts/records')
      expect(await records.text()).toContain(SECRET_RECORD_VALUE)

      const { token } = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
        token: string
      }

      // WHEN: An anonymous reader loads the share
      await signOut()
      await page.context().clearCookies()
      const response = await page.request.get(readerPath(token))
      expect(response.status()).toBe(200)
      const body = await response.text()

      // THEN — THE POSITIVE CONTROLS, FIRST AND DELIBERATELY.
      //
      // "No env value in the body" is satisfied by an empty body, by a 404, and
      // by a build that never mounted the route. These four prove the response
      // is a real design system before a single absence is asserted.
      expect(body).toContain(PRINCIPLE)
      expect(body).toContain(TONE_DESTRUCTIVE)
      expect(body).toContain(COLOR_ROLE_USAGE)
      expect(body).toContain(COMPONENT_DONT)

      // AND — THE CONDITION OF THE AUTHORISATION. A3, quoting A1: a reader that
      // emits an env value or a table row "is not a defective implementation of
      // an authorised surface — it is an unauthorised surface."
      expect(body).not.toContain(SECRET_ENV_VALUE)
      expect(body).not.toContain(SECRET_RECORD_VALUE)

      // AND: Not the env KEY either. `env` is an A1 surface with an A1 masking
      // condition attached; re-implementing any part of it here without that
      // condition is A1's own definition of unauthorised, and the key alone
      // tells a stranger which providers this instance integrates with.
      expect(body).not.toContain('STRIPE_KEY')

      // AND: No session-derived content. The reader has no session, so the
      // admin's identity has no business appearing in a document rendered for
      // a stranger.
      expect(body).not.toContain(ADMIN.email)

      // AND: The token does not name itself back in its own document — it would
      // land in every referrer header and analytics row the page generates
      expect(body).not.toContain(token)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-034: should turn a working link into a 404 when the share is revoked',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut }) => {
      // GIVEN: An admin has minted a share
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { id, token } = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
        id: string
        token: string
      }

      // WHEN: An anonymous reader loads it BEFORE revocation
      await signOut()
      await page.context().clearCookies()

      // THEN — THE CONTROL THAT MAKES THIS SPEC MEAN ANYTHING. "404 after
      // revoke" is trivially true of a server with no `/s/` route at all, and
      // stays true forever if revocation is never implemented. The only thing
      // that distinguishes revocation from absence is the 200 that came first,
      // on the SAME token, over the SAME path.
      const live = await page.request.get(readerPath(token))
      expect(live.status()).toBe(200)
      expect(await live.text()).toContain(PRINCIPLE)

      // WHEN: The admin revokes it
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const revoked = await page.request.delete(`${SHARES_API}/${id}`)
      expect([200, 204]).toContain(revoked.status())

      // THEN: The same reader is refused — immediately, with no cached grace
      // window. A revocation an operator cannot trust to be instant is not a
      // revocation; it is a request.
      await signOut()
      await page.context().clearCookies()
      const dead = await page.request.get(readerPath(token))
      expect(dead.status()).toBe(404)

      // AND: The body does not confirm that a token ever existed. "This link
      // has been revoked" is a different answer from "no such link", and the
      // difference is exactly what an enumerator harvests.
      //
      // Matched against the text a reader SEES, not the document's source.
      // The claim is about what the page tells a reader, and markup tells them
      // nothing: the 404's own "Go back home" link carries the utility classes
      // `aria-disabled:pointer-events-none aria-disabled:opacity-50`, and the
      // page's inline form-submit `<script>` names `disabled` in code — so both
      // the raw document and a tag-stripped copy of it (which keeps script
      // bodies) match `/disabled/i` while disclosing nothing. `innerText` of the
      // rendered body excludes scripts, styles and attributes.
      const deadBody = await dead.text()
      expect(deadBody).not.toContain(PRINCIPLE)
      const shown = await page.goto(readerPath(token))
      expect(shown?.status()).toBe(404)
      const deadText = await page.locator('body').innerText()
      // positive control: the text read is the 404 page, not an empty body
      expect(deadText.trim().length).toBeGreaterThan(0)
      expect(deadText).not.toContain(PRINCIPLE)
      expect(deadText).not.toMatch(/revoked|expired|no longer|disabled/i)

      // AND: Re-minting issues a DIFFERENT token. Re-issuing the revoked one
      // would make revocation reversible by an attacker who kept the old link.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const second = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
        token: string
      }
      expect(second.token).not.toBe(token)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-035: should answer an unknown or malformed token with 404, never 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut }) => {
      // GIVEN: A minted share, so the route demonstrably resolves something
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { token } = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
        token: string
      }
      await signOut()
      await page.context().clearCookies()

      // THE POSITIVE CONTROL. Every refusal below is satisfied by a server that
      // never mounted `/s/design-system/:token`; proving one token returns 200
      // is what turns them into statements about token validation.
      expect((await page.request.get(readerPath(token))).status()).toBe(200)

      // WHEN/THEN: Every shape of a bad token is answered identically — 404,
      // and never 403. Standing rule S1: a 403 confirms the resource exists,
      // which converts a guessing attack into a two-phase one.
      const badTokens = [
        'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', // well-formed, unknown
        `${token}x`, // a near-miss on a REAL token
        token.slice(0, -1), // a truncated real token
        token.toUpperCase(), // a case-folded real token: lookup must be exact
        'short',
        '../../../etc/passwd',
        '%2e%2e%2f',
      ]

      for (const bad of badTokens) {
        const response = await page.request.get(readerPath(bad))
        expect(response.status()).toBe(404)
        expect(response.status()).not.toBe(403)
        expect(await response.text()).not.toContain(PRINCIPLE)
      }

      // AND: The admin endpoints stay behind the D4 guard while the reader is
      // open. A3 widens exactly one surface to anonymous; mint, revoke and list
      // are unchanged, and a build that opened the reader by opening the whole
      // namespace would pass every assertion above.
      expect((await page.request.get(SHARES_API)).status()).toBe(404)
      expect((await page.request.post(SHARES_API, { data: {} })).status()).toBe(404)
      expect((await page.request.get(CONSOLE_PATH)).status()).toBe(404)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-036: should mint high-entropy tokens that no two mints make guessable',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Eight shares are minted back to back — the adversarial case,
      // because a counter-with-random-suffix or a timestamp seed only becomes
      // visible across mints taken close together
      const tokens: string[] = []
      for (let i = 0; i < 8; i += 1) {
        const response = await page.request.post(SHARES_API, { data: {} })
        expect(response.status()).toBe(201)
        tokens.push(((await response.json()) as { token: string }).token)
      }

      // THEN: Each is long enough and drawn from a URL-safe alphabet.
      //
      // A FLOOR, NOT A FORMAT. 32 chars admits both the hex spelling this
      // feature follows from `bootstrap-token.ts` (64 chars, 256 bits) and the
      // base64url spelling used elsewhere, so the assertion constrains the
      // security property without dictating the encoding.
      for (const token of tokens) {
        expect(token.length).toBeGreaterThanOrEqual(32)
        expect(token).toMatch(/^[A-Za-z0-9_-]+$/)
      }

      // AND: They are pairwise distinct
      expect(new Set(tokens).size).toBe(tokens.length)

      // AND: No two share a long prefix. THE ASSERTION THAT CATCHES THE REAL
      // FAILURE — a `${shareId}-${random}` or `${timestamp}${random}` scheme
      // produces distinct, long, URL-safe tokens that pass every check above
      // while handing an attacker most of the search space for free.
      for (let i = 0; i < tokens.length; i += 1) {
        for (let j = i + 1; j < tokens.length; j += 1) {
          const a = tokens[i] ?? ''
          const b = tokens[j] ?? ''
          let shared = 0
          while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared += 1
          expect(shared).toBeLessThan(8)
        }
      }

      // AND: Every one of them actually resolves — without this, a build
      // returning eight random strings bound to nothing passes the whole test
      for (const token of tokens) {
        expect((await page.request.get(readerPath(token))).status()).toBe(200)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-037: should write mint and revoke to the audit log',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: A share is minted and then revoked
      const { id, token } = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
        id: string
        token: string
      }
      const revoked = await page.request.delete(`${SHARES_API}/${id}`)
      expect([200, 204]).toContain(revoked.status())

      // THEN: Both appear in the audit log, keyed on one resource type so a
      // single filter answers "what happened to this share?" — the `link.*`
      // precedent (`action-catalog.ts:219`), for the same reason.
      //
      // These are WRITES, and `emitAuditEvent` DROPS an unregistered action
      // with a warning rather than throwing: an action missing from the catalog
      // succeeds silently and leaves no trace. Publishing to the anonymous
      // internet is at least as consequential as minting a redirect.
      const log = await page.request.get('/api/admin/audit-log')
      expect(log.status()).toBe(200)
      const entries = (await log.json()) as {
        items: ReadonlyArray<{ action: string; resource: { type: string } }>
      }
      const actions = entries.items.map((entry) => entry.action)

      expect(actions).toContain('design.share.created')
      expect(actions).toContain('design.share.revoked')

      // AND: Both key on ONE resource type, so a single filter answers "what
      // happened to this share?" — the question an operator actually asks, and
      // the reason `link.*` put create, delete and the overlay on one type.
      //
      // The type STRING is read from the entries rather than hardcoded: which
      // noun the catalog picks is the schema owner's call, and a spec that
      // pinned it would be dictating vocabulary while pretending to assert
      // behaviour. What matters is that the two agree and that the filter works.
      const mintEntry = entries.items.find((entry) => entry.action === 'design.share.created')
      const revokeEntry = entries.items.find((entry) => entry.action === 'design.share.revoked')
      expect(mintEntry?.resource.type).toBeDefined()
      expect(revokeEntry?.resource.type).toBe(mintEntry?.resource.type)

      const filtered = await page.request.get(
        `/api/admin/audit-log?resourceType=${mintEntry?.resource.type ?? ''}`
      )
      expect(filtered.status()).toBe(200)
      const filteredActions = (
        (await filtered.json()) as { items: ReadonlyArray<{ action: string }> }
      ).items.map((entry) => entry.action)
      expect(filteredActions).toContain('design.share.created')
      expect(filteredActions).toContain('design.share.revoked')

      // AND: Both action codes are catalog-legal. `action-catalog.test.ts:43`
      // pins `/^[a-z]+(\.[a-z]+)+$/` — lowercase, dot-separated, NO HYPHENS. A
      // `design.share-link.created` would read naturally and fail that test.
      for (const action of ['design.share.created', 'design.share.revoked']) {
        expect(action).toMatch(/^[a-z]+(\.[a-z]+)+$/)
      }

      // AND: The audit trail does not carry the plaintext token. An audit log
      // is precisely the artifact an operator exports and forwards, so a token
      // recorded here is a token published a second time.
      expect(await log.text()).not.toContain(token)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-038: should reserve /s against pages, forms and redirects at decode time',
    { tag: ['@spec', '@domain:admin'] },
    async () => {
      // GIVEN: A page declared inside `/s`. The share route is a platform route
      // matched ahead of `pages[]`, so this page would exist in the config,
      // render nowhere, and give no clue why — the silent shadowing the `/l`
      // reservation (`links-validation.ts:46`) already refuses to boot with.
      // WHEN/THEN: It is rejected at decode time rather than shipped
      const pageCollision = await validateConfig({
        name: 'share-page-collision',
        pages: [{ id: '1', name: 'styleguide', path: '/s/styleguide', components: [] }],
      })
      expect(pageCollision.exitCode).not.toBe(0)
      expect(pageCollision.stderr).toContain('/s')

      // AND: A form under `/s` is refused on the same grounds.
      //
      // THE SHAPE HERE IS LOAD-BEARING: the config must be valid but for its path. A
      // form carrying an unknown property is refused for a reason that has nothing to
      // do with `/s`, and would be refused whether or not the namespace were reserved.
      // The control at the bottom of this test is what proves the shape is valid.
      const formCollision = await validateConfig({
        name: 'share-form-collision',
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'signup',
            title: 'Sign up',
            path: '/s/signup',
            submitTo: { table: 'contacts' },
            fields: [{ kind: 'table-field', column: 'name', required: true }],
          },
        ],
      })
      expect(formCollision.exitCode).not.toBe(0)

      // AND: So is a redirect claiming a path inside it
      const redirectCollision = await validateConfig({
        name: 'share-redirect-collision',
        redirects: [{ from: '/s/old', to: '/', status: 301 }],
      })
      expect(redirectCollision.exitCode).not.toBe(0)

      // AND: The check sees through a language prefix. `/fr/s/charte` resolves
      // to `/s/charte` once the locale segment is stripped, which is exactly
      // what the share route answers — comparing raw strings would miss it.
      //
      // `supported[]` entries are `{ code, locale, label, direction }` —
      // `{ code, name }` is the OTHER shape that validates for the wrong
      // reason ("Unknown property 'name' at languages.supported[0]").
      const LOCALES = {
        default: 'en',
        supported: [
          { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
          { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
        ],
      }
      const localized = await validateConfig({
        name: 'share-locale-collision',
        languages: LOCALES,
        pages: [{ id: '1', name: 'charte', path: '/fr/s/charte', components: [] }],
      })
      expect(localized.exitCode).not.toBe(0)

      // AND — THE POSITIVE CONTROLS, one per refusal above.
      //
      // A validator that refused every config would pass all four assertions
      // so far, and so would four configs that were independently invalid. Each control
      // is the SAME config with the path moved one segment out of the namespace, so the
      // only difference between it and its refusal is `/s`.
      //
      // `/styleguide` is the right page probe precisely because a naive
      // `startsWith('/s')` accepts it.
      const okPage = await validateConfig({
        name: 'share-no-collision',
        pages: [{ id: '1', name: 'styleguide', path: '/styleguide', components: [] }],
      })
      expect(okPage.exitCode).toBe(0)

      const okForm = await validateConfig({
        name: 'share-form-ok',
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'signup',
            title: 'Sign up',
            path: '/signup',
            submitTo: { table: 'contacts' },
            fields: [{ kind: 'table-field', column: 'name', required: true }],
          },
        ],
      })
      expect(okForm.exitCode).toBe(0)

      const okRedirect = await validateConfig({
        name: 'share-redirect-ok',
        redirects: [{ from: '/old', to: '/', status: 301 }],
      })
      expect(okRedirect.exitCode).toBe(0)

      const okLocalized = await validateConfig({
        name: 'share-locale-ok',
        languages: LOCALES,
        pages: [{ id: '1', name: 'charte', path: '/fr/charte', components: [] }],
      })
      expect(okLocalized.exitCode).toBe(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-039: should answer no write verb and carry no edit affordance on the reader',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut }) => {
      // GIVEN: A minted share
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { token } = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
        token: string
      }
      await signOut()
      await page.context().clearCookies()

      // THE POSITIVE CONTROL. The read path works for this anonymous caller, so
      // every 404/405 below means "no write route" rather than "no route", as
      // `API-ADMIN-DESIGN-SYSTEM-009` does for the exports.
      expect((await page.request.get(readerPath(token))).status()).toBe(200)

      // WHEN/THEN: No mutating verb is answered on the reader path. A3: the
      // share reader is a READER — no comment, no annotation, no feedback
      // control, no upload, and no reader-supplied content of any kind. It is
      // the surface with the widest audience and the weakest authentication, so
      // it is the last place a write should be reachable.
      for (const status of [
        (await page.request.post(readerPath(token), { data: {} })).status(),
        (await page.request.put(readerPath(token), { data: {} })).status(),
        (await page.request.patch(readerPath(token), { data: {} })).status(),
        (await page.request.delete(readerPath(token))).status(),
      ]) {
        expect([404, 405]).toContain(status)
      }

      // AND: The rendered document carries no edit affordance and no input of
      // any kind — the A2 bound, restated on the anonymous surface, where A3
      // notes the Save button is MORE tempting rather than less
      await page.goto(readerPath(token))
      await expect(page.getByRole('heading', { name: /design system/i }).first()).toBeVisible()
      await expect(page.locator('form')).toHaveCount(0)
      await expect(page.getByRole('textbox')).toHaveCount(0)
      await expect(
        page.getByRole('button', { name: /save|set|apply|edit|update|reset|publish|comment/i })
      ).toHaveCount(0)

      // AND: It is unlisted by construction — out of the sitemap, which walks
      // `pages[]` only, and out of robots. A permanent public style guide at a
      // stable path is a different decision A3 explicitly declines to take.
      const sitemap = await page.request.get('/sitemap.xml')
      if (sitemap.status() === 200) {
        expect(await sitemap.text()).not.toContain('/s/design-system')
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-040: should register the shares table for MCP with the digest denylisted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: MCP with internals exposed to an admin token — the surface that
      // turns every `system.*` table into a read-only tool
      await startServerWithSchema({ name: 'crm', auth: MCP_AUTH }, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: An admin MCP client enumerates the tools it has been granted
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: The table is registered. An unregistered `system.*` table breaks
      // the companion test over `internal-tables.ts` — this asserts the same
      // invariant from the outside, where a registry entry that never became a
      // tool would still be caught.
      expect(mcpClient.findTool(tools, 'crm_system_design_system_shares_list')).toBeDefined()
      expect(mcpClient.findTool(tools, 'crm_system_design_system_shares_read')).toBeDefined()

      // AND: No write tool. Internal tables are strictly observational, and a
      // `_create` here would be a second, unaudited mint path onto the
      // anonymous internet.
      for (const op of ['create', 'update', 'delete']) {
        expect(mcpClient.findTool(tools, `crm_system_design_system_shares_${op}`)).toBeUndefined()
      }

      // AND: The digest column is denylisted. Registering the table without a
      // denylist hands SHA-256(token) to any MCP client — an offline verifier
      // against which a leaked candidate token can be checked without touching
      // the server, which is the one thing digest-at-rest is meant to prevent.
      const result = await mcpClient.callTool('crm_system_design_system_shares_list', { limit: 10 })
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      for (const column of ['token_hash', 'tokenHash', '"token"']) {
        expect(text).not.toContain(column)
      }
    }
  )

  // ── @regression ───────────────────────────────────────────────────────────

  test(
    'ADMIN-DESIGN-SYSTEM-117: should list every live link under a named panel by its id tail and creation date',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the page that hosts the share link
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(SHARE_HOST_PATH)

      // WHEN: A share link is minted and the panel beneath it is read.
      //
      // TWO clicks, because minting takes two: the first opens the A3
      // disclosure and the second confirms it. Nothing calls `POST` until the
      // confirm, which is the condition that legitimises publishing the prose —
      // `ADMIN-DESIGN-SYSTEM-029` asserts the disclosure appears BEFORE
      // anything is minted, and every other spec here that needs a live link
      // clicks both.
      await page.getByTestId(MINT_BUTTON).click()
      await confirmMint(page).click()
      await expect(page.getByTestId(REVOKE_BUTTON).first()).toBeVisible()

      // THEN — THE PANEL IS NAMED "Active links", so a reader meets a link with a
      // statement of what the list is. The word ACTIVE is the load-bearing half: a
      // revoked link leaves the list, and a list that never said it held only live ones
      // cannot say that by disappearing.
      const panel = page.getByTestId('design-system-share-active')
      await expect(panel, 'the share list carries no named panel').toBeVisible()
      await expect(panel).toContainText(/active links/i)

      // AND: Each row identifies its link by the TAIL of the id.
      //
      // This is what a reader has to recognise a link by, and it is all they
      // can have: the URL is the token and the token is not recoverable — the
      // list route returns `{ id, createdAt }` and says so in terms. A tail is
      // enough to match against a link someone was sent, and short enough not
      // to read as a credential.
      const row = panel.locator('[data-design-share]').first()
      await expect(row).toBeVisible()
      const label = ((await row.textContent()) ?? '').trim()
      expect(label, 'the row does not identify the link at all').toMatch(/[0-9a-f]{4}/i)

      // AND: The creation date, so two links can be told apart by more than a
      // hex tail.
      await expect(row).toContainText(/\d/)

      // AND — THE BOUND THAT MUST NEVER MOVE. No token material reaches the
      // list, on the wire or on the page.
      //
      // The token is returned in plaintext exactly once, at mint, and stored
      // only as a SHA-256 digest. A list route that could show it would mean it
      // had been kept, which is the whole design undone.
      const listed = (await (await page.request.get('/api/admin/design-system/shares')).json()) as {
        readonly items?: readonly Record<string, unknown>[]
      }
      const serialised = JSON.stringify(listed)
      expect(serialised, 'the list route returned a share URL').not.toContain('/s/design-system/')
      // Reads `items`, the read family's shared envelope (ADMIN-DESIGN-SYSTEM-124). The
      // BOUND is what this line is here for: the envelope must not widen the row.
      expect(Object.keys(listed.items?.[0] ?? {}).toSorted()).toEqual(['createdAt', 'id'])

      // AND: Both affordances a reader needs are on the panel — revoke this
      // one, and create another.
      await expect(row.getByTestId(REVOKE_BUTTON)).toBeVisible()
      await expect(page.getByTestId(MINT_BUTTON)).toBeVisible()
    }
  )

  /**
   * The listing endpoint answers the envelope the rest of its family answers.
   *
   * `facets.ts` states the contract for the whole design-system read family: "Every
   * response is `{ items, total }` — the shared envelope the rest of the console binds
   * through `dataSource.system`, with `rowsKey` defaulting to `items`."
   *
   * That is not cosmetic. `page-endpoint-readers.ts` (`fetchSystemPage`) reads rows with
   * a flat `body[rowsKey]` lookup defaulting to `items`, so a bare array would resolve
   * `undefined` and a config page would bind ZERO ROWS — with no error, no empty state
   * and no way for the author to tell a broken binding from a genuinely empty list.
   *
   * Asserted on the WIRE rather than through the panel, because the envelope is the
   * contract every binding relies on.
   */
  test(
    'ADMIN-DESIGN-SYSTEM-124: should publish the live shares in the read family’s { items, total } envelope',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on an app with the share surface
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // AND: Two live links, so a total of 1 cannot pass by coincidence
      await page.request.post(SHARES_API, { data: {} })
      await page.request.post(SHARES_API, { data: {} })

      // WHEN: The listing is read
      const body = (await (await page.request.get(SHARES_API)).json()) as {
        readonly items?: readonly { readonly id: string; readonly createdAt: string }[]
        readonly total?: number
      }

      // THEN: It is the family's envelope, not a bare array.
      expect(
        Array.isArray(body),
        'GET /shares still answers a bare array, which `body[rowsKey]` cannot read'
      ).toBe(false)

      // AND: The rows are where every other read in this family puts them, so
      // `dataSource.system`'s default `rowsKey` resolves without configuration
      expect(Array.isArray(body.items), 'the rows are not under `items`').toBe(true)
      expect(body.items).toHaveLength(2)

      // AND: `total` counts the rows THIS response carried, the rule the coverage and
      // usage reads follow — a tally can never disagree with the list under it
      expect(body.total).toBe(2)

      // AND — THE BOUND THAT MUST NOT MOVE. The envelope must not widen the ROW. The
      // token is emitted once at mint and kept only as a digest, so a row carrying
      // anything but its id and its creation date would be the design undone. `-117`
      // pins this from the panel; it is pinned here on the wire.
      expect(Object.keys(body.items?.[0] ?? {}).toSorted()).toEqual(['createdAt', 'id'])
      expect(JSON.stringify(body), 'the list route returned a share URL').not.toContain(
        '/s/design-system/'
      )
    }
  )

  // ── The share-reader zip ──────────────────────────────────────────────────
  //
  // The share link also serves the portable bundle — the same archive an admin
  // downloads from `/api/admin/design-system.zip` — at `{token}.zip`. It hands
  // a stranger more than the reader page does: the token documents for both
  // modes, the stylesheet and the rendered component kit beside the prose. So
  // the A3 conditions the reader page was authorised under are re-asserted on
  // the zip, each as its own criterion.

  test(
    'ADMIN-DESIGN-SYSTEM-294: should serve the same bundle the admin downloads at the share link .zip',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut }) => {
      // GIVEN: An admin who mints a share, and the bundle the admin downloads
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { token } = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
        token: string
      }
      const adminBundle = await downloadBundle(page.request)

      // WHEN: Every trace of the session is gone and an anonymous reader asks
      // for the share's zip
      await signOut()
      await page.context().clearCookies()
      const response = await page.request.get(readerZipPath(token))

      // THEN: It is an archive, served to a reader with no account
      expect(response.status()).toBe(200)
      expect(response.headers()['content-type']).toContain('application/zip')
      const shared = readZip(new Uint8Array(await response.body()))

      // AND: It is the SAME bundle, file for file — one builder, so the
      // stranger and the operator cannot be handed two design systems
      expect([...shared.keys()].toSorted()).toEqual([...adminBundle.keys()].toSorted())
      for (const [name, bytes] of adminBundle) {
        expect(sha256Of(shared.get(name) ?? new Uint8Array()), `${name} differs`).toBe(
          sha256Of(bytes)
        )
      }

      // AND: It carries the kit and the tokens, not only the brief
      for (const name of ['manifest.json', 'tokens/base.tokens.json', 'components/index.html']) {
        expect(shared.has(name), `${name} is not in the shared zip`).toBe(true)
      }

      // AND: The reader is still anonymous afterwards — no session was issued
      const cookies = await page.context().cookies()
      expect(cookies.filter((cookie) => /session|auth/i.test(cookie.name))).toEqual([])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-295: should name the downloadable bundle in the mint disclosure before the link exists',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the console, with no share yet
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(SHARE_HOST_PATH)
      expect(await (await page.request.get(SHARES_API)).json()).toEqual({ items: [], total: 0 })

      // WHEN: The admin reaches for the share affordance
      await page.getByTestId(MINT_BUTTON).click()

      // THEN — THE A3 CONDITION, WIDENED WITH THE SURFACE. The disclosure names the
      // four prose categories a share publishes. A link that also serves a download
      // hands over files a stranger keeps: the disclosure has to say so before the
      // operator creates it, or the operator learns it from a stranger who already has
      // the archive.
      const disclosure = mintDialog(page)
      await expect(disclosure).toBeVisible()
      await expect(disclosure).toContainText(/download|\.zip|archive/i)
      await expect(disclosure).toContainText(/component kit|rendered components/i)

      // AND: The four prose categories are still named — widening the
      // disclosure must not trade them for the new sentence
      await expect(disclosure).toContainText(/principles/i)
      await expect(disclosure).toContainText(/voice|tone/i)
      await expect(disclosure).toContainText(/colou?r role/i)

      // AND: Still nothing minted while the operator reads it
      expect(await (await page.request.get(SHARES_API)).json()).toEqual({ items: [], total: 0 })
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-296: should answer a revoked or unknown token at the .zip with the same 404 the reader page gives',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut }) => {
      // GIVEN: An admin who mints a share
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { id, token } = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
        id: string
        token: string
      }

      // THE CONTROL THAT MAKES THIS SPEC MEAN ANYTHING: the zip answers on this
      // token BEFORE revocation. "404 after revoke" is trivially true of a
      // server that never mounted the zip at all.
      await signOut()
      await page.context().clearCookies()
      expect((await page.request.get(readerZipPath(token))).status()).toBe(200)

      // WHEN: The admin revokes the share
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const revokedDelete = await page.request.delete(`${SHARES_API}/${id}`)
      expect([200, 204]).toContain(revokedDelete.status())
      await signOut()
      await page.context().clearCookies()

      // THEN: The zip is refused immediately, and with the same 404 as an
      // unknown token and a malformed one — a distinct answer would tell a
      // prober which tokens once existed
      const answers = await Promise.all(
        [token, 'a'.repeat(token.length), '..%2Fadmin'].map(async (candidate) => {
          const response = await page.request.get(readerZipPath(candidate))
          return { status: response.status(), body: await response.text() }
        })
      )
      for (const answer of answers) {
        expect(answer.status).toBe(404)
        expect(answer.body).toBe(answers[0]?.body)
        expect(answer.body).not.toMatch(/revoked|expired|no longer/i)
      }

      // AND: The reader page agrees — the zip did not outlive the link
      expect((await page.request.get(readerPath(token))).status()).toBe(404)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-297: should carry no env value and no table data in any file of the shared zip',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut }) => {
      // GIVEN: An app whose env carries a real secret and whose table holds a
      // real row, both genuinely reachable by the admin — THE SENTINEL CONTROL,
      // so the absences below cannot pass against a server that never had them
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(
        (
          await page.request.post('/api/tables/contacts/records', {
            data: { name: SECRET_RECORD_VALUE },
          })
        ).status()
      ).toBe(201)
      expect(await (await page.request.get('/api/tables/contacts/records')).text()).toContain(
        SECRET_RECORD_VALUE
      )
      const { token } = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
        token: string
      }

      // WHEN: An anonymous reader downloads the share's zip
      await signOut()
      await page.context().clearCookies()
      const response = await page.request.get(readerZipPath(token))
      expect(response.status()).toBe(200)
      const files = [...readZip(new Uint8Array(await response.body())).entries()].map(
        ([name, bytes]) => ({ name, text: new TextDecoder('latin1').decode(bytes) })
      )

      // THEN — THE POSITIVE CONTROL: the archive IS the design system, prose
      // included, so the absences are not satisfied by an empty archive
      expect(files.some(({ text }) => text.includes(PRINCIPLE))).toBe(true)
      expect(files.some(({ text }) => text.includes('#6b7f5e'))).toBe(true)

      // AND — THE CONDITION OF THE AUTHORISATION. No file carries the env
      // value, the env key, a table row, the admin's identity, or the token
      // itself
      for (const { name, text } of files) {
        expect(text, `${name} carries the env value`).not.toContain(SECRET_ENV_VALUE)
        expect(text, `${name} names the env variable`).not.toContain('STRIPE_KEY')
        expect(text, `${name} carries a table row`).not.toContain(SECRET_RECORD_VALUE)
        expect(text, `${name} carries the admin identity`).not.toContain(ADMIN.email)
        expect(text, `${name} names its own token`).not.toContain(token)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-310: should never carry the pages in the share link .zip, even when the admin zip is asked for them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut }) => {
      // GIVEN: A shared app with a contacts page, and an admin who mints a link
      await startServerWithSchema(
        {
          ...buildShareApp(),
          pages: [
            {
              name: 'contacts',
              path: '/contacts',
              components: [
                {
                  type: 'text' as const,
                  key: 'contacts-title',
                  element: 'h1' as const,
                  content: 'Contacts',
                },
                {
                  type: 'table' as const,
                  key: 'contact-grid',
                  dataSource: { table: 'contacts' },
                  columns: [{ field: 'name' }],
                },
              ],
            },
          ],
        },
        { adminBootstrap: ADMIN, env: SHARE_ENV }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const { token } = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
        token: string
      }

      // THE POSITIVE CONTROL: the admin's own download carries the pages when
      // asked, so their absence below is the boundary, not an app without pages
      const adminPaged = readZip(
        new Uint8Array(await (await page.request.get(`${ZIP_PATH}?pages=true`)).body())
      )
      expect(adminPaged.has('pages/contacts.tree.json')).toBe(true)
      await signOut()
      await page.context().clearCookies()

      // WHEN: An anonymous reader downloads the share zip, plainly and with the lens
      for (const path of [readerZipPath(token), `${readerZipPath(token)}?pages=true`]) {
        const response = await page.request.get(path)

        // THEN: It is the design system, without a single page file or page
        // adapter, and its manifest lists no page
        expect(response.status(), path).toBe(200)
        const shared = readZip(new Uint8Array(await response.body()))
        expect(shared.has('tokens/base.tokens.json'), path).toBe(true)
        const names = [...shared.keys()]
        expect(
          names.filter((name) => name.startsWith('pages/')),
          path
        ).toEqual([])
        expect(
          names.filter((name) => /\/canvas\/|\/figma\/pages\/|\.penpot$/.test(name)),
          path
        ).toEqual([])
        const manifest = JSON.parse(new TextDecoder().decode(shared.get('manifest.json'))) as {
          files: readonly { role: string }[]
        }
        expect(
          manifest.files.filter((file) => file.role === 'page'),
          path
        ).toEqual([])
        expect(
          names.some((name) => new TextDecoder().decode(shared.get(name)).includes('contact-grid')),
          `${path} names a page node`
        ).toBe(false)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-SHARE-REGRESSION: an operator publishes the design system, a stranger reads it, and revocation ends it',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signOut,
      signUp,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      test.setTimeout(75_000)

      // GIVEN: An app with a full design system, a secret env value and a real
      // record — the whole confidentiality surface in one config.
      //
      // MCP is enabled on the SAME boot so the registry step below needs no
      // second server: the digest denylist is a property of the row this
      // workflow creates, and asserting it against a differently-configured
      // instance would test a different row.
      await startServerWithSchema(buildShareApp(), {
        adminBootstrap: ADMIN,
        env: {
          ...SHARE_ENV,
          MCP_ENABLED: 'true',
        },
      })
      await createAuthenticatedAdmin()
      const mcpKey = await createApiKey({ name: 'mcp-admin' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await page.request.post('/api/tables/contacts/records', {
        data: { name: SECRET_RECORD_VALUE },
      })

      let token = ''
      let shareId = ''

      await test.step('ADMIN-DESIGN-SYSTEM-029: the disclosure names the prose before the link exists', async () => {
        await page.goto(SHARE_HOST_PATH)
        expect(await (await page.request.get(SHARES_API)).json()).toEqual({
          items: [],
          total: 0,
        })

        await page.getByTestId(MINT_BUTTON).click()
        const disclosure = mintDialog(page)
        await expect(disclosure).toBeVisible()
        await expect(disclosure).toContainText(/principles/i)
        await expect(disclosure).toContainText(/voice|tone/i)
        await expect(disclosure).toContainText(/colou?r role/i)
        await expect(disclosure).toContainText(/component/i)
        await expect(disclosure).toContainText(/not only|more than|as well as|beyond/i)

        // Still nothing minted at the moment the disclosure is read
        expect(await (await page.request.get(SHARES_API)).json()).toEqual({
          items: [],
          total: 0,
        })
      })

      await test.step('ADMIN-DESIGN-SYSTEM-295: the disclosure names the downloadable bundle before the link exists', async () => {
        const disclosure = mintDialog(page)
        await expect(disclosure).toContainText(/download|\.zip|archive/i)
        await expect(disclosure).toContainText(/component kit|rendered components/i)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-031: the console keeps its no-edit bound with the dialog open', async () => {
        await expect(page.getByRole('textbox')).toHaveCount(0)
        await expect(page.locator('form')).toHaveCount(0)
        await expect(
          page.getByRole('button', { name: /save|set|apply|edit|update|reset|publish/i })
        ).toHaveCount(0)
        await expect(page.getByTestId(MINT_BUTTON)).toHaveAccessibleName(/create|share/i)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-030 + ADMIN-DESIGN-SYSTEM-036: minting returns one high-entropy plaintext, once', async () => {
        await confirmMint(page).click()
        // The ADDRESS, not mere visibility. An empty `design-system-share-url`
        // span is stamped `min-height:1px;display:inline-block` by the
        // contentless-element rule, so it has a 1x1 box and satisfies
        // `toBeVisible()` before the mint's response has written anything into
        // it — and the list read below would then race the POST it is meant to follow.
        await expect(page.getByTestId(SHARE_URL)).toContainText('/s/design-system/')

        const rows = (
          (await (await page.request.get(SHARES_API)).json()) as {
            readonly items: ReadonlyArray<{ id: string }>
          }
        ).items
        expect(rows).toHaveLength(1)
        shareId = rows[0]?.id ?? ''

        // A second mint gives us a plaintext to assert on through the API,
        // and a second sample for the distinctness check
        const minted = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
          id: string
          token: string
        }
        token = minted.token
        shareId = minted.id

        expect(token.length).toBeGreaterThanOrEqual(32)
        expect(token).toMatch(/^[A-Za-z0-9_-]+$/)

        // Never re-served
        expect(await (await page.request.get(SHARES_API)).text()).not.toContain(token)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-124: the shares listing speaks { items, total }', async () => {
        const response = await page.request.get(SHARES_API)
        const body = (await response.json()) as {
          readonly items?: readonly { readonly id: string; readonly createdAt: string }[]
          readonly total?: number
        }

        // The two shares minted above (one from the UI, one via the API)
        // give a total that cannot pass by coincidence
        expect(
          Array.isArray(body),
          'GET /shares still answers a bare array, which `body[rowsKey]` cannot read'
        ).toBe(false)
        expect(Array.isArray(body.items), 'the rows are not under `items`').toBe(true)
        expect(body.items).toHaveLength(2)
        expect(body.total).toBe(2)
        expect(Object.keys(body.items?.[0] ?? {}).toSorted()).toEqual(['createdAt', 'id'])
      })

      await test.step('ADMIN-DESIGN-SYSTEM-032 + ADMIN-DESIGN-SYSTEM-033: a stranger reads the design system and nothing else', async () => {
        await signOut()
        await page.context().clearCookies()
        const response = await page.request.get(readerPath(token))
        expect(response.status()).toBe(200)
        const body = await response.text()

        // Positive controls first
        expect(body).toContain(PRINCIPLE)
        expect(body).toContain(TONE_DESTRUCTIVE)
        expect(body).toContain(COLOR_ROLE_USAGE)
        expect(body).toContain(COMPONENT_DONT)
        expect(body).toContain('#6b7f5e')

        // The condition of the authorisation
        expect(body).not.toContain(SECRET_ENV_VALUE)
        expect(body).not.toContain(SECRET_RECORD_VALUE)
        expect(body).not.toContain('STRIPE_KEY')
        expect(body).not.toContain(ADMIN.email)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-294 + ADMIN-DESIGN-SYSTEM-297: the share zip is the bundle, and carries nothing else', async () => {
        const response = await page.request.get(readerZipPath(token))
        expect(response.status()).toBe(200)
        expect(response.headers()['content-type']).toContain('application/zip')
        const files = [...readZip(new Uint8Array(await response.body())).entries()].map(
          ([name, bytes]) => ({ name, text: new TextDecoder('latin1').decode(bytes) })
        )
        expect(files.map((file) => file.name)).toContain('components/index.html')
        expect(files.some(({ text }) => text.includes(PRINCIPLE))).toBe(true)
        for (const { name, text } of files) {
          expect(text, `${name} carries the env value`).not.toContain(SECRET_ENV_VALUE)
          expect(text, `${name} carries a table row`).not.toContain(SECRET_RECORD_VALUE)
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-039: the reader answers no write verb', async () => {
        for (const status of [
          (await page.request.post(readerPath(token), { data: {} })).status(),
          (await page.request.put(readerPath(token), { data: {} })).status(),
          (await page.request.delete(readerPath(token))).status(),
        ]) {
          expect([404, 405]).toContain(status)
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-035: the admin endpoints stay 404 for the anonymous reader', async () => {
        expect((await page.request.get(SHARES_API)).status()).toBe(404)
        expect((await page.request.get(CONSOLE_PATH)).status()).toBe(404)
        expect((await page.request.get(readerPath(`${token}x`))).status()).toBe(404)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-034: revocation ends it, and says nothing about what was there', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const revoked = await page.request.delete(`${SHARES_API}/${shareId}`)
        expect([200, 204]).toContain(revoked.status())

        await signOut()
        await page.context().clearCookies()
        const dead = await page.request.get(readerPath(token))
        expect(dead.status()).toBe(404)
        expect(await dead.text()).not.toContain(PRINCIPLE)
        expect(await dead.text()).not.toMatch(/revoked|expired|no longer/i)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-296: the share zip dies with the link', async () => {
        expect((await page.request.get(readerZipPath(token))).status()).toBe(404)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-037: both verbs are in the audit log, without the token', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const log = await page.request.get('/api/admin/audit-log')
        expect(log.status()).toBe(200)
        const actions = (
          (await log.json()) as { items: ReadonlyArray<{ action: string }> }
        ).items.map((entry) => entry.action)
        expect(actions).toContain('design.share.created')
        expect(actions).toContain('design.share.revoked')
        expect(await log.text()).not.toContain(token)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-040: the shares row is MCP-visible with its digest denylisted', async () => {
        await mcpClient.connect('http', asApiKey(mcpKey.key))
        const { tools } = await mcpClient.listTools()

        // The tool is found by SUFFIX, not by a hardcoded full name. Tool names
        // are `{appName}_system_{table}_{op}`, and this app's name carries
        // hyphens — guessing how they are folded into an identifier would make
        // the step fail for a naming reason while reporting a registry one.
        const listTool = tools.find((tool) =>
          tool.name.endsWith('_system_design_system_shares_list')
        )
        expect(listTool).toBeDefined()

        const result = await mcpClient.callTool(listTool?.name ?? '', { limit: 10 })
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')

        // The row minted above is visible — the positive control, without which
        // the denylist assertions pass against an empty result set
        expect(text).toContain(shareId)
        for (const column of ['token_hash', 'tokenHash', '"token"']) {
          expect(text).not.toContain(column)
        }
        expect(text).not.toContain(token)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-038: /s stays reserved against the config namespace', async () => {
        const { exitCode } = await validateConfig({
          name: 'share-rg-namespace',
          pages: [{ id: '1', name: 'charte', path: '/s/charte', components: [] }],
        })
        expect(exitCode).not.toBe(0)

        // The positive control for the whole workflow — a validator that
        // refused everything would pass every step above
        const ok = await validateConfig({
          name: 'share-rg-ok',
          pages: [{ id: '1', name: 'styleguide', path: '/styleguide', components: [] }],
        })
        expect(ok.exitCode).toBe(0)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-310: the share zip never carries the pages, even asked for them', async () => {
        await startServerWithSchema(
          {
            ...buildShareApp(),
            pages: [
              {
                name: 'contacts',
                path: '/contacts',
                components: [
                  {
                    type: 'table' as const,
                    key: 'contact-grid',
                    dataSource: { table: 'contacts' },
                    columns: [{ field: 'name' }],
                  },
                ],
              },
            ],
          },
          { freshDatabase: true, adminBootstrap: ADMIN, env: SHARE_ENV }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const minted = (await (await page.request.post(SHARES_API, { data: {} })).json()) as {
          token: string
        }
        const adminPaged = readZip(
          new Uint8Array(await (await page.request.get(`${ZIP_PATH}?pages=true`)).body())
        )
        expect(adminPaged.has('pages/contacts.tree.json')).toBe(true)
        await signOut()
        await page.context().clearCookies()
        for (const path of [
          readerZipPath(minted.token),
          `${readerZipPath(minted.token)}?pages=true`,
        ]) {
          const shared = readZip(new Uint8Array(await (await page.request.get(path)).body()))
          expect(
            [...shared.keys()].filter((name) => name.startsWith('pages/')),
            path
          ).toEqual([])
        }
      })

      // ── Story: ADMIN-DESIGN-SYSTEM-117-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('ADMIN-DESIGN-SYSTEM-117-REGRESSION: an admin reads the active-links panel and finds no token in it', async () => {
          await startServerWithSchema(buildShareApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-DESIGN-SYSTEM-117: the panel names itself and identifies the link', async () => {
          await page.goto(SHARE_HOST_PATH)
          // Both clicks — the first opens the A3 disclosure, the second mints.
          await page.getByTestId(MINT_BUTTON).click()
          await confirmMint(page).click()
          const panel = page.getByTestId('design-system-share-active')
          await expect(panel).toContainText(/active links/i)
          await expect(panel.locator('[data-design-share]').first()).toBeVisible()
          const listed = await (await page.request.get('/api/admin/design-system/shares')).json()
          expect(JSON.stringify(listed)).not.toContain('/s/design-system/')
        })
      }

      // ── Story: ADMIN-DESIGN-SYSTEM-REVOKE-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { token } =
          await test.step('ADMIN-DESIGN-SYSTEM-REVOKE-REGRESSION: an admin cancels a revoke and keeps the link, then confirms one and loses it, and a refused revoke never reports success', async () => {
            await startServerWithSchema(buildShareApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
              env: SHARE_ENV,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto(SHARE_HOST_PATH)
            await page.getByTestId(MINT_BUTTON).click()
            await confirmMint(page).click()
            const token = await mintedToken(page)
            return { token }
          })

        await test.step('ADMIN-DESIGN-SYSTEM-042: Revoke confirms, names the consequence, and Cancel keeps the link', async () => {
          await page.getByTestId(REVOKE_BUTTON).first().click()
          const confirmation = revokeDialog(page)
          await expect(confirmation).toContainText(/cannot be restored|cannot be undone|permanent/i)
          await confirmation.getByRole('button', { name: /cancel|keep/i }).click()
          expect((await page.request.get(readerPath(token))).status()).toBe(200)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-043: confirming kills the link', async () => {
          await page.getByTestId(REVOKE_BUTTON).first().click()
          await confirmRevoke(revokeDialog(page)).click()
          await expect
            .poll(async () => (await page.request.get(readerPath(token))).status())
            .toBe(404)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-319: the revoked link leaves the active list', async () => {
          await expect(
            page.getByTestId('design-system-share-active').locator('[data-design-share]')
          ).toHaveCount(0)
        })
      }

      // ── Story: ADMIN-DESIGN-SYSTEM-SHARE-VIEWER-REGRESSION ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('ADMIN-DESIGN-SYSTEM-SHARE-VIEWER-REGRESSION: a read-only operator reads the live links without a mint or revoke control', async () => {
          await startServerWithSchema(buildShareApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          expect((await page.request.post(SHARES_API, { data: {} })).status()).toBe(201)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-265: no mint and no revoke for the viewer', async () => {
          await signInConsoleViewer({ signUp, signIn, executeQuery })
          await page.goto(SHARE_HOST_PATH)
          await expect(page.getByTestId('design-system-share-active')).toBeVisible()
          await expect(page.getByTestId(MINT_BUTTON)).toHaveCount(0)
          await expect(page.getByTestId(REVOKE_BUTTON)).toHaveCount(0)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-293: the viewer reads who creates and revokes a link, and the admin reads that it is revoked here', async () => {
          const blurb = page.getByTestId(SHARE_BLURB)
          await expect(blurb).toHaveCount(1)
          await expect(blurb).toContainText(SHARE_BLURB_READ_ONLY)
          await expect(blurb).not.toContainText(SHARE_BLURB_EDITOR)

          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto(SHARE_HOST_PATH)
          await expect(page.getByTestId(MINT_BUTTON)).toBeVisible()
          await expect(blurb).toHaveCount(1)
          await expect(blurb).toContainText(SHARE_BLURB_EDITOR)
          await expect(blurb).not.toContainText(SHARE_BLURB_READ_ONLY)
        })
      }
    }
  )
})

/**
 * REVOKE — the console's one IRREVERSIBLE action.
 *
 * The contract: an action confirms in proportion to its consequence, and an
 * irreversible action always confirms — naming what breaks ("Name what is deleted, how
 * many, and whether it is reversible", asserted as `TONE_DESTRUCTIVE` in this file).
 * The URL is shown once and cannot be shown again, so recovering from a mis-click means
 * minting a DIFFERENT link and re-distributing it.
 *
 * -042 asserts the other direction: when the server refuses the revoke, the operator is
 * told the link is still live.
 *
 * The confirm gate is the `ActionSchema` `confirm` config the mint disclosure and the
 * automation pause use.
 */
test.describe('US-ADMIN-DESIGN-SYSTEM-SHARE: revoking a share link is confirmed and verified', () => {
  test(
    'ADMIN-DESIGN-SYSTEM-042: clicking Revoke asks for confirmation naming what breaks, and cancelling leaves the link working',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with a minted, working share link
      await startServerWithSchema(buildShareApp(), {
        adminBootstrap: ADMIN,
        env: SHARE_ENV,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(SHARE_HOST_PATH)
      await page.getByTestId(MINT_BUTTON).click()
      await confirmMint(page).click()
      const token = await mintedToken(page)
      expect(token.length).toBeGreaterThan(0)

      // WHEN: the admin clicks Revoke
      await page.getByTestId(REVOKE_BUTTON).first().click()

      // THEN: a confirmation appears FIRST, and it names the consequence — that
      // readers lose access at once and the link cannot be brought back. The
      // wording matters as much as the gate: "Are you sure?" would satisfy a
      // literal confirm-gate assertion while telling the operator nothing they
      // did not already know.
      const confirmation = page.getByRole('alertdialog').or(page.getByRole('dialog')).last()
      await expect(confirmation).toBeVisible()
      // `loses? access` — the copy reads "Anyone holding it loses access
      // immediately", and a criterion about whether the operator is TOLD the
      // consequence must not turn on the verb's inflection.
      await expect(confirmation).toContainText(/loses? access|stop working|no longer/i)
      await expect(confirmation).toContainText(/cannot be restored|cannot be undone|permanent/i)

      // WHEN: the admin backs out
      await confirmation.getByRole('button', { name: /cancel|keep/i }).click()

      // THEN: nothing was destroyed — the public reader still resolves. A confirm
      // dialog that fires the action anyway is worse than none, because the
      // operator now believes Cancel protects them.
      const stillLive = await page.request.get(readerPath(token))
      expect(stillLive.status()).toBe(200)
    }
  )

  /**
   * A REVOKE THAT THE SERVER REFUSES IS SAID OUT LOUD
   *
   * The revoke button in `src/admin/config/pages/design-system/overview.ts` declares an
   * `onError` carrying `variant: 'error'`, and the config's `refetch` sits on the
   * success slot only, so a refused DELETE leaves the link listed and tells the
   * operator why.
   *
   * ─── THE VARIANT IS THE POINT, NOT THE COLOUR ───
   *
   * `variant: 'error'` makes the toast PERSIST: `runtime/toast-duration.ts` arms no
   * timer for `error` and for `destructive`.
   *
   * The persistence itself is NOT asserted here: proving a toast never leaves means
   * waiting for a timer that was never armed, which is a sleep pretending to be an
   * assertion. The policy is pinned where it is decided, in `toast-duration.test.ts`.
   * What this spec owns is that the operator is TOLD.
   *
   * ─── THE EXPECTED SENTENCE ───
   *
   * The message names the STATE the operator is in ("still active") rather than the
   * event that did not happen. The assertion is on the clause carrying the safety claim
   * rather than on the whole string, so a copy pass may improve the advice that
   * follows.
   */
  test(
    'ADMIN-DESIGN-SYSTEM-043: confirming Revoke kills the link, and a revoke the server REFUSES leaves the panel showing the link as live',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with a minted, working share link
      await startServerWithSchema(buildShareApp(), {
        adminBootstrap: ADMIN,
        env: SHARE_ENV,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(SHARE_HOST_PATH)
      await page.getByTestId(MINT_BUTTON).click()
      await confirmMint(page).click()
      const token = await mintedToken(page)

      // WHEN: the admin revokes THROUGH THE UI and confirms
      await page.getByTestId(REVOKE_BUTTON).first().click()
      const confirmation = revokeDialog(page)
      await confirmRevoke(confirmation).click()

      // THEN: the link is genuinely dead — the public reader 404s
      await expect.poll(async () => (await page.request.get(readerPath(token))).status()).toBe(404)

      // GIVEN: a SECOND share, and a server that refuses the revoke.
      //
      // The previous token is handed to the reader so it waits for the address
      // to CHANGE — see {@link mintedToken}. Without it the span still holds the
      // first address, and every assertion below would be made about the link
      // this test had already destroyed.
      await page.getByTestId(MINT_BUTTON).click()
      await confirmMint(page).click()
      const secondToken = await mintedToken(page, token)
      await page.route(`**${SHARES_API}/**`, async (route) => {
        if (route.request().method() === 'DELETE') {
          await route.fulfill({ status: 500, body: '{"success":false}' })
          return
        }
        await route.fallback()
      })

      // WHEN: the admin revokes and the DELETE fails
      await page.getByTestId(REVOKE_BUTTON).first().click()
      await confirmRevoke(revokeDialog(page)).click()

      // THEN: the operator is told, and the panel keeps showing the link. For a
      // share control the safe failure mode is "we could not revoke it", never
      // a silent success — an operator who saw the dialog close has every
      // reason to believe the link is dead, and it is not.
      await expect(page.getByTestId(SHARE_URL)).toBeVisible()
      await expect(page.getByRole('alert').or(page.getByRole('status')).last()).toContainText(
        'still active'
      )

      // AND: the link really is still live, matching what the panel now says.
      await page.unroute(`**${SHARES_API}/**`)
      const stillLive = await page.request.get(readerPath(secondToken))
      expect(stillLive.status()).toBe(200)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-319: a link revoked from the panel leaves the active list at once, on the same page, and the other links stay listed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with two live share links, on the page that lists them
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN, env: SHARE_ENV })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await page.request.post(SHARES_API, { data: {} })).status()).toBe(201)
      expect((await page.request.post(SHARES_API, { data: {} })).status()).toBe(201)
      await page.goto(SHARE_HOST_PATH)
      const rows = page.getByTestId('design-system-share-active').locator('[data-design-share]')
      await expect(rows).toHaveCount(2)
      const kept = ((await rows.nth(1).textContent()) ?? '').trim()
      await page.evaluate(() => {
        ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
      })

      // WHEN: she revokes the first one from the panel and confirms
      await rows.first().getByTestId(REVOKE_BUTTON).click()
      await confirmRevoke(revokeDialog(page)).click()

      // THEN: the revoked link leaves the list without a reload, and the other one stays
      await expect(rows).toHaveCount(1)
      await expect(rows.first()).toHaveText(kept)
      expect(
        await page.evaluate(
          () => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true
        ),
        'the page was reloaded'
      ).toBe(true)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-265: should show a read-only operator the live links with no mint and no revoke control, which an admin sees',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: An admin who has minted one live link
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await page.request.post(SHARES_API, { data: {} })).status()).toBe(201)

      // AND (control): the admin is offered the mint button and the link's Revoke
      await page.goto(SHARE_HOST_PATH)
      await expect(page.getByTestId(MINT_BUTTON)).toBeVisible()
      await expect(page.getByTestId(REVOKE_BUTTON).first()).toBeVisible()

      // WHEN: A read-only operator, whom both writes answer 404, opens the page
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await page.goto(SHARE_HOST_PATH)

      // THEN: She reads the active-links panel and the one link in it
      const panel = page.getByTestId('design-system-share-active')
      await expect(panel).toBeVisible()
      await expect(panel.getByRole('listitem')).toHaveCount(1)

      // AND: Nothing offers to mint a link or revoke one
      await expect(page.getByTestId(MINT_BUTTON)).toHaveCount(0)
      await expect(page.getByTestId(REVOKE_BUTTON)).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-293: should tell an admin a share link can be revoked here, and tell a read-only operator who creates and revokes one instead',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: An app whose design system an admin can share
      await startServerWithSchema(buildShareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin, who holds the mint and revoke controls, opens the page
      await page.goto(SHARE_HOST_PATH)

      // THEN: Exactly one share sentence reaches the page, and it is the one that
      // points at the controls she has
      const blurb = page.getByTestId(SHARE_BLURB)
      await expect(blurb).toHaveCount(1)
      await expect(blurb).toContainText(SHARE_BLURB_EDITOR)
      await expect(blurb).not.toContainText(SHARE_BLURB_READ_ONLY)
      // Positive control: the controls the sentence points at are on the page
      await expect(page.getByTestId(MINT_BUTTON)).toBeVisible()

      // WHEN: A read-only operator, whom both share writes answer 404, opens it
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await page.goto(SHARE_HOST_PATH)

      // THEN: She reads one sentence too, naming who can create and revoke a
      // link, and nothing tells her a link can be revoked here
      await expect(page.getByTestId(MINT_BUTTON)).toHaveCount(0)
      await expect(blurb).toHaveCount(1)
      await expect(blurb).toContainText(SHARE_BLURB_READ_ONLY)
      await expect(blurb).toContainText('unlisted and needs no account')
      await expect(blurb).not.toContainText(SHARE_BLURB_EDITOR)
    }
  )
})
