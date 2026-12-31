/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  expectAtRest,
  expectInFlight,
  holdRequests,
  pressAgain,
  recordToasts,
} from '@/specs/fixtures/in-flight'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the GENERIC `form` **custom-endpoint submit** capability.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-form.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT
 *
 * A `form` normally WRITES to its bound `app.tables` table (records API) or a referenced
 * `app.forms[]` (`formRef`). The optional `form.endpoint` block is a THIRD submit mode: the form
 * POSTs its collected field values as a JSON body (`{ [field]: value }`) to an ARBITRARY `url` —
 * NOT the records API — then fires the `onSuccess` effects (toast + `status`). In endpoint mode the
 * form is not table-bound (no `dataSource`/`formRef`), so each field names its own explicit
 * `control` (`text`/`email`/`password`/`select`/…), and a `select` field carries `options`.
 *
 * This is the generic, reusable config equivalent of the bespoke admin
 * "Ajouter un utilisateur → email/rôle → Créer le compte → POST
 * /api/auth/admin/create-user → refresh directory" gesture. It is proven here on a
 * PLAIN app (no auth) over a mocked custom endpoint, with the form refetching a
 * sibling `dataSource.system` directory grid after the write.
 *
 * The endpoint form reads `endpoint`, renders its explicit-`control` fields and POSTs the custom
 * URL; its success refreshes the sibling system grid, which gains the new row.
 */

const MOCK_ACCOUNTS_PATTERN = /\/api\/mock\/accounts/
const MOCK_CREATE_PATTERN = /\/api\/mock\/create-account/

/**
 * Press where a button is drawn, as a person would — whether or not the page
 * considers it ready. A locator click would wait for the button to be enabled,
 * which is exactly the state under test.
 */
async function pressAt(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox()
  expect(box, 'the button is drawn on the page').not.toBeNull()
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
}

/**
 * Give a submit the moment it needs to leave the page, if it is going to. A
 * mouse press or a key press does not wait for the navigation it starts, so an
 * address read straight after it would read the page BEFORE a leaking GET
 * lands — an absence that proves nothing.
 */
async function settleAfterSubmit(page: Page): Promise<void> {
  await page
    .waitForEvent('framenavigated', {
      predicate: (frame) => frame === page.mainFrame(),
      timeout: 2000,
    })
    .catch(() => undefined)
  await page.waitForLoadState('load')
}

/**
 * The page script that wires an endpoint form's submit. Aborting it models a
 * browser that has the page but has not run its script yet — the window a slow
 * connection opens between the markup arriving and the script executing.
 */
const CLIENT_SCRIPT_PATTERN = /\/assets\/client\.js(\?|$)/

/** Every request URL, from now on, that contains `needle` — a field value leaking into an address. */
function requestsNaming(page: Page, needle: string): () => readonly string[] {
  const urls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes(needle)) urls.push(`${request.method()} ${request.url()}`)
  })
  return () => urls
}

/** Every request, from now on, whose URL matches `pattern`. */
function requestsTo(page: Page, pattern: RegExp): () => readonly string[] {
  const urls: string[] = []
  page.on('request', (request) => {
    if (pattern.test(request.url())) urls.push(`${request.method()} ${request.url()}`)
  })
  return () => urls
}

/** The class list of one button, as a set, so two of them can be differenced. */
async function classSet(page: Page, name: string): Promise<ReadonlySet<string>> {
  const attribute = (await page.getByRole('button', { name }).getAttribute('class')) ?? ''
  return new Set(attribute.split(/\s+/).filter(Boolean))
}

/**
 * Choose an option of a design-system Select the way a reader does: open the
 * trigger, then take the option from the list by its role and name. A browser
 * `<select>` cannot be driven this way, which is the point: an endpoint form's
 * choice is the Select, not the browser's widget.
 */
async function pickOption(trigger: Locator, option: string): Promise<void> {
  await trigger.click()
  await trigger
    .page()
    .getByRole('listbox')
    .getByRole('option', { name: option, exact: true })
    .click()
}

/** A Select's trigger reads exactly the label of the option it holds, nothing else. */
async function expectShows(trigger: Locator, label: string): Promise<void> {
  await expect(trigger).toHaveText(new RegExp(`^\\s*${label}\\s*$`))
}

/**
 * The served markup carries a form control named after the field holding
 * `value` — what a Select shows before its script runs, and what a submit
 * reads. Attribute order is free, so both are looked for inside one tag.
 */
function servedControlHolds(html: string, name: string, value: string): boolean {
  return new RegExp(`<input(?=[^>]*\\bname="${name}")(?=[^>]*\\bvalue="${value}")[^>]*>`).test(html)
}

/**
 * Count the SERVER's document reads of one path — which is exactly what a
 * reload costs, and therefore the only observation that distinguishes a page
 * the server recomposed from one the client merely repainted.
 *
 * Collects the URLs rather than incrementing a counter: a spec file is held to
 * the repo's immutability rules like any other source, and the length of an
 * append-only list is the same number without a reassignment.
 */
function countDocumentLoads(page: Page, pathname: string): () => number {
  const loads: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() !== 'document') return
    if (new URL(request.url()).pathname === pathname) loads.push(request.url())
  })
  return () => loads.length
}

/**
 * Count the reads of `pathname` the page itself makes, from now on: a page
 * drawn again in place (`reload: true`, DEC-1667) reads itself by script, with
 * no document load.
 */
function countPageReads(page: Page, pathname: string): () => number {
  const reads: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() !== 'fetch') return
    if (new URL(request.url()).pathname === pathname) reads.push(request.url())
  })
  return () => reads.length
}

/**
 * Watch, from now on, whether the control `selector` names now leaves its
 * in-flight state while it is still on the page. A page drawn again in place
 * replaces the control with a fresh one at rest: that swap is the end of the
 * save, not a release, so only the control on screen now is watched, and it
 * counts as released only if it comes back to rest before it is replaced.
 */
async function watchOwnControlRelease(page: Page, selector: string): Promise<() => boolean> {
  let released = false
  page.on('console', (message) => {
    if (message.text() === 'sovrium-spec: own control released') released = true
  })
  await page.evaluate((watched) => {
    const control = document.querySelector(watched)
    if (control === null) throw new Error(`no control matches ${watched}`)
    new MutationObserver(() => {
      if (control.isConnected && control.getAttribute('data-pending') !== 'true') {
        console.log('sovrium-spec: own control released')
      }
    }).observe(control, { attributes: true })
  }, selector)
  return () => released
}

// A plain (no-auth) app whose single page mounts a SYSTEM-source directory grid
// fed by a mocked read endpoint, plus an ENDPOINT-bound create form. Submitting the
// form POSTs a mocked custom endpoint (NOT the records API) with the field values,
// then the write refreshes the sibling grid so the new
// account appears.
const createFormApp = {
  name: 'form-custom-endpoint-submit-app',
  pages: [
    {
      id: 'create-account',
      name: 'create-account',
      path: '/create-account',
      meta: { lang: 'fr-FR', title: 'Comptes', description: 'Create an account' },
      components: [
        {
          // The ENDPOINT-bound create form: explicit-control fields + a custom-URL submit.
          type: 'form',
          endpoint: {
            url: '/api/mock/create-account',
            method: 'POST',
            submitLabel: 'Créer le compte',
            onSuccess: { type: 'toast', message: 'Compte créé' },
            onError: { type: 'toast', variant: 'destructive', message: 'Échec de la création' },
          },
          fields: [
            { field: 'email', control: 'email', label: 'Adresse e-mail' },
            {
              field: 'role',
              control: 'select',
              label: 'Rôle',
              options: [{ value: 'member' }, { value: 'admin' }],
            },
          ],
        },
        {
          // The sibling SYSTEM-source directory grid that shows the new row once the form succeeds.
          type: 'table',
          props: { id: 'accounts-grid' },
          dataSource: {
            system: { endpoint: '/api/mock/accounts', rowsKey: 'items', idKey: 'id' },
          },
          columns: [
            { field: 'email', label: 'E-mail' },
            { field: 'role', label: 'Rôle' },
          ],
        },
      ],
    },
    {
      // -047: a form whose submit address takes the team the page is for
      id: 'team-invite',
      name: 'team-invite',
      path: '/teams/:team/invite',
      meta: { lang: 'en-GB', title: 'Invite', description: 'Invite someone to the team' },
      components: [
        {
          type: 'form',
          endpoint: {
            url: '/api/mock/teams/$param.team/invitations',
            method: 'POST',
            submitLabel: 'Send the invitation',
            onSuccess: { type: 'toast', message: 'Invitation sent' },
            onError: { type: 'toast', variant: 'destructive', message: 'Invitation not sent' },
          },
          fields: [{ field: 'email', control: 'email', label: 'Email address' }],
        },
      ],
    },
  ],
} as const

/** Record the path of every POST under a team, and answer it 200. */
async function recordTeamPosts(page: Page): Promise<string[]> {
  const posted: string[] = []
  await page.route(/\/api\/mock\/teams\/.+/, async (route) => {
    posted.push(new URL(route.request().url()).pathname)
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
  })
  return posted
}

/** Invite one address from the invite page of the team at `segment`. */
async function inviteFrom(page: Page, segment: string): Promise<void> {
  await page.goto(`/teams/${segment}/invite`)
  await page.getByRole('textbox', { name: 'Email address' }).fill('lea.dubois@example.com')
  await page.getByRole('button', { name: 'Send the invitation' }).click()
}

/**
 * Install the two mocked endpoints over a mutable in-test account list:
 *  - GET  /api/mock/accounts        → `{ items: [...] }` (reflects mutations)
 *  - POST /api/mock/create-account  → append `{ id, email, role }`, return 200
 * The closure-held `accounts` array is what makes the sibling refetch observable:
 * the POST appends, and the next GET (driven by the write's own refresh) returns the new
 * row.
 */
async function installAccountMocks(
  page: Page,
  accounts: Array<{ id: string; email: string; role: string }>
): Promise<void> {
  let nextId = accounts.length + 1
  // Regex routes (NOT a glob) so the mock intercepts the grid's request even when
  // it appends sort/pagination/search query params (a `**/path` glob would miss a
  // `?…` suffix and the request would 404 against the real server).
  await page.route(MOCK_ACCOUNTS_PATTERN, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: accounts }),
    })
  )
  await page.route(MOCK_CREATE_PATTERN, async (route) => {
    const payload = route.request().postDataJSON() as { email?: string; role?: string }
    if (typeof payload.email === 'string') {
      accounts.push({
        id: `u${nextId++}`,
        email: payload.email,
        role: typeof payload.role === 'string' ? payload.role : 'member',
      })
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
}

/** A team page whose "Invite a member" dialog holds an endpoint form. */
const inviteDialogApp = (onSuccess: Record<string, unknown>) => ({
  name: 'form-endpoint-dialog-app',
  pages: [
    {
      id: 'team',
      name: 'team',
      path: '/team',
      meta: { lang: 'en-GB', title: 'Team', description: 'Who works here' },
      components: [
        {
          type: 'button',
          props: {
            id: 'open-invite',
            label: 'Invite a member',
            interactions: { click: { modal: 'invite-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'invite-dialog', title: 'Invite a member' },
          children: [
            {
              type: 'form',
              endpoint: {
                url: '/api/mock/invite',
                method: 'POST',
                submitLabel: 'Send the invitation',
                onSuccess: {
                  type: 'toast',
                  variant: 'success',
                  message: 'Invitation sent',
                  ...onSuccess,
                },
                onError: {
                  type: 'toast',
                  variant: 'destructive',
                  message: 'The invitation could not be sent',
                },
              },
              fields: [{ field: 'email', control: 'email', label: 'Email' }],
            },
          ],
        },
      ],
    },
  ],
})

/** A page whose one standalone fetch button refreshes the exchange rates, with extra onSuccess keys. */
const ratesButtonApp = (onSuccess: Record<string, unknown>) => ({
  name: 'fetch-button-close-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-GB', title: 'Home', description: 'Home' },
      components: [
        {
          type: 'button',
          content: 'Refresh the rates',
          action: {
            type: 'fetch',
            url: '/api/mock/rates',
            onSuccess: { type: 'toast', message: 'Rates refreshed', ...onSuccess },
          },
        },
      ],
    },
  ],
})

/** A newsletter page whose endpoint form clears itself, beside one that does not. */
const newsletterApp = {
  name: 'form-endpoint-reset-app',
  pages: [
    {
      id: 'newsletter',
      name: 'newsletter',
      path: '/newsletter',
      meta: { lang: 'en-GB', title: 'Newsletter', description: 'Stay in touch' },
      components: [
        {
          type: 'form',
          props: { id: 'subscribe-form' },
          endpoint: {
            url: '/api/mock/subscribe',
            method: 'POST',
            submitLabel: 'Subscribe',
            onSuccess: { type: 'toast', message: 'You are subscribed', reset: true },
          },
          fields: [
            { field: 'email', control: 'email', label: 'Your email' },
            { field: 'city', control: 'text', label: 'Your city', defaultValue: 'Nantes' },
          ],
        },
        {
          type: 'form',
          props: { id: 'feedback-form' },
          endpoint: {
            url: '/api/mock/feedback',
            method: 'POST',
            submitLabel: 'Send feedback',
            onSuccess: { type: 'toast', message: 'Thanks for the feedback' },
          },
          fields: [{ field: 'comment', control: 'text', label: 'Comment' }],
        },
      ],
    },
  ],
}

// ── The endpoint form while its request is on its way ────────────────────────
//
// While its request is on its way, an endpoint form says so and sends nothing more. Each spec
// answers the request itself, held at a gate, so the state lasts exactly as long as the spec looks
// at it.

/** A partner-referral page whose form posts to the partner programme's own endpoint. */
const referralApp = {
  name: 'referral-app',
  pages: [
    {
      name: 'refer',
      path: '/refer',
      meta: { lang: 'en-GB', title: 'Refer a client', description: 'Refer a client to us' },
      components: [
        {
          type: 'form',
          props: { id: 'referral-form' },
          endpoint: {
            url: '/api/partners/referrals',
            method: 'POST',
            submitLabel: 'Send the referral',
            onSuccess: { type: 'toast', message: 'Referral received' },
            onError: { type: 'toast', message: 'The referral could not be sent' },
          },
          fields: [
            { field: 'company', control: 'text', label: 'Client company' },
            { field: 'contact', control: 'email', label: 'Contact email' },
          ],
        },
      ],
    },
  ],
} as const

const REFERRALS = '**/api/partners/referrals'

/**
 * The member-email field of the check-in form, in the shapes the hidden and
 * read-only specs give it: shown, hidden, read-only, or bare (what -029 refuses).
 */
type MemberEmailField = {
  readonly field: 'member_email'
  readonly control: 'email'
  readonly label: string
  readonly required?: true
  readonly hidden?: true
  readonly readOnly?: true
  readonly defaultValue?: string
}

/**
 * A coworking check-in form: the member's email travels with the request
 * but is not theirs to edit, beside the one choice they do make. The form
 * resets on success, so the next check-in starts clean.
 */
const checkInApp = (memberEmail: MemberEmailField) =>
  ({
    name: 'form-endpoint-checkin-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    pages: [
      {
        id: 'check-in',
        name: 'check-in',
        path: '/check-in',
        meta: { lang: 'en-GB', title: 'Check in', description: 'Check in to the space' },
        components: [
          {
            type: 'form',
            props: { id: 'checkin-form' },
            endpoint: {
              url: '/api/mock/checkins',
              method: 'POST',
              submitLabel: 'Check in',
              onSuccess: { type: 'toast', message: 'Checked in', reset: true },
            },
            fields: [
              memberEmail,
              {
                field: 'duration',
                control: 'select',
                label: 'Duration',
                options: [
                  { value: 'full', label: 'Full day' },
                  { value: 'half', label: 'Half day' },
                ],
              },
            ],
          },
        ],
      },
    ],
  }) as const

/** Answer a mocked write endpoint so a submit completes. */
async function acceptWrites(page: Page, pattern: RegExp): Promise<void> {
  await page.route(pattern, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  )
}

/** The next POST to `pattern`, as the JSON body it carried. */
async function postedBody(page: Page, pattern: RegExp, submit: Locator): Promise<unknown> {
  const posted = page.waitForRequest((req) => pattern.test(req.url()) && req.method() === 'POST')
  await submit.click()
  return (await posted).postDataJSON() as unknown
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT: form custom-endpoint submit', () => {
  test(
    'APP-PAGES-FORM-ENDPOINT-001: an endpoint-bound form renders its explicit-control fields and the custom submit button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with an endpoint-bound create form (no table binding)
      await startServerWithSchema(createFormApp)
      await installAccountMocks(page, [{ id: 'u1', email: 'alice@example.com', role: 'member' }])

      // WHEN: the operator opens the endpoint-bound create-account page
      await page.goto('/create-account')

      // THEN: the form renders the explicit-control fields (email control + a role dropdown) and
      // the custom submit label.
      await expect(page.getByRole('textbox', { name: 'Adresse e-mail' })).toBeVisible()
      await expect(page.getByRole('combobox', { name: 'Rôle' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Créer le compte' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-002: submitting the form POSTs the custom endpoint with the collected field values as JSON',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the endpoint-bound create form
      await startServerWithSchema(createFormApp)
      await installAccountMocks(page, [{ id: 'u1', email: 'alice@example.com', role: 'member' }])
      await page.goto('/create-account')

      // WHEN: the operator fills the typed controls and submits
      await page.getByRole('textbox', { name: 'Adresse e-mail' }).fill('newbie@example.com')
      await pickOption(page.getByRole('combobox', { name: 'Rôle' }), 'admin')
      const createReq = page.waitForRequest(
        (req) => MOCK_CREATE_PATTERN.test(req.url()) && req.method() === 'POST'
      )
      await page.getByRole('button', { name: 'Créer le compte' }).click()

      // THEN: the form POSTs the ARBITRARY endpoint (NOT the records API) with the
      // collected field values as a JSON body.
      const request = await createReq
      expect(request.postDataJSON()).toMatchObject({ email: 'newbie@example.com', role: 'admin' })
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-047: a form whose submit address takes the page’s segment posts to the address its author wrote with the segment as one segment, and a segment that cannot be one sends nothing and shows onError',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the invite page of a team whose name holds a space
      await startServerWithSchema(createFormApp)
      const posted = await recordTeamPosts(page)

      // WHEN: someone is invited to it
      await inviteFrom(page, 'field%20sales')

      // THEN: the form posted to the address the author wrote, the team in its
      // place as one segment
      await expect(page.locator('[data-toast]', { hasText: 'Invitation sent' })).toBeVisible()
      expect(posted).toEqual(['/api/mock/teams/field%20sales/invitations'])

      // WHEN: someone is invited from the page of a team written with a slash
      await inviteFrom(page, 'sales%2Fnorth')

      // THEN: the submit fails as a refused request does, and nothing more was
      // sent — a value is one segment of the address, never two
      await expect(page.locator('[data-toast]', { hasText: 'Invitation not sent' })).toBeVisible()
      expect(posted).toHaveLength(1)
    }
  )

  // ==========================================================================
  // PREFILL (-004 .. -006)
  //
  // `defaultValue` is declared on the SHARED form-field schema and documented there as supporting
  // "static values or $variable references". The CRUD island honours it (`APP-PAGES-FORM-010`), and
  // so does an endpoint form.
  //
  // ─── WHY A SESSION TOKEN IS NOT JUST ANOTHER STATIC VALUE ─────────────────
  //
  // A static default belongs in the served bytes; an identity does not. SSR is
  // session-less BY DESIGN — that is what lets a rendered page be cached without
  // carrying one reader's name to the next — so `$session.name` must leave the
  // server as a MARKER the client resolves, never as a resolved value. `-005`
  // therefore asserts both halves: the bytes are clean AND the control is
  // filled. Either alone is satisfiable by an implementation that gets the
  // other one wrong, and the wrong one leaks across users behind any cache.
  // ==========================================================================

  /**
   * An auth-enabled app whose endpoint form declares both kinds of default: a
   * static string, and a `$session.*` token. No table binding — these are
   * endpoint fields, so nothing derives them from a column.
   */
  const prefilledFormApp = {
    name: 'form-endpoint-prefill-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [{ name: 'notes', fields: [{ name: 'body', type: 'long-text' }] }],
    pages: [
      {
        id: 'invite',
        name: 'invite',
        path: '/invite',
        meta: { lang: 'en-US', title: 'Invite', description: 'Invite a teammate' },
        components: [
          {
            type: 'form',
            endpoint: {
              url: '/api/mock/invite',
              method: 'POST',
              submitLabel: 'Send the invitation',
            },
            fields: [
              // A STATIC default: safe in the served bytes, and the control.
              { field: 'role', control: 'text', label: 'Role', defaultValue: 'member' },
              // An IDENTITY default: must NOT reach the served bytes.
              {
                field: 'invitedBy',
                control: 'text',
                label: 'Invited by',
                defaultValue: '$session.name',
              },
              // A SELECT default — its own case, because a select does not
              // carry a `value` attribute: the default has to become `selected`
              // on one `<option>`, which is a different emission from every
              // other control. This is the shape the console's language row
              // needs (it must SHOW the language currently in force), so a
              // `defaultValue` honoured on inputs and dropped on selects would
              // leave that row lying about the state it reports.
              {
                field: 'locale',
                control: 'select',
                label: 'Language',
                defaultValue: 'fr',
                options: [
                  { value: 'en', label: 'English' },
                  { value: 'fr', label: 'Français' },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as const

  const INVITER = {
    email: 'inviter@example.com',
    password: 'InviterPass123!',
    name: 'Ada Lovelace',
  }

  test(
    'APP-PAGES-FORM-ENDPOINT-004: an endpoint field renders its static defaultValue as the control’s value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an endpoint-bound form declaring a static default
      await startServerWithSchema(prefilledFormApp)

      // WHEN: a visitor opens the page
      await page.goto('/invite')

      // THEN: the control arrives carrying it.
      await expect(page.getByRole('textbox', { name: 'Role' })).toHaveValue('member')

      // AND: a SELECT arrives on its default option — the design-system
      // Select, never the browser's own drop-down, its trigger reading the
      // option's label and the form control named after the field holding its
      // value. Its own assertion because a choice carries its default
      // differently from a text box. The console's language row is exactly
      // this shape: it has to SHOW the language currently in force, and a row
      // that always reads "English" is a control lying about the state it
      // reports.
      await expect(page.locator('form select')).toHaveCount(0)
      await expectShows(page.getByRole('combobox', { name: 'Language' }), 'Français')
      await expect(page.locator('form [name="locale"]')).toHaveValue('fr')

      // AND: a static default IS allowed in the served bytes — it is the same
      // for every reader, so it costs the page nothing. This is the control
      // that keeps `-005`'s byte assertion from being read as a blanket ban on
      // rendering defaults server-side. The select's default is there too, in
      // the control named after the field, so it is visible before the script
      // runs and is what a submit reads.
      const served = await (await page.request.get('/invite')).text()
      expect(served).toContain('value="member"')
      expect(servedControlHolds(served, 'locale', 'fr')).toBe(true)
      expect(served).not.toContain('<select')
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-005: a $session.* defaultValue fills the control client-side while the served bytes carry no identity',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in visitor on that form
      await startServerWithSchema(prefilledFormApp)
      await createAuthenticatedUser(INVITER)

      // WHEN: they open the page
      await page.goto('/invite')

      // THEN: the control carries their own name, resolved in the browser
      await expect(page.getByRole('textbox', { name: 'Invited by' })).toHaveValue(INVITER.name)

      // AND — THE HALF THAT MATTERS MORE. The document the server composed names
      // nobody. An implementation resolving the token during SSR satisfies the
      // line above and makes every cached copy of this page carry the identity
      // of whoever happened to request it first.
      const served = await (await page.request.get('/invite')).text()
      expect(served).not.toContain(INVITER.name)

      // AND: the token itself did not survive into the value either — a control
      // showing the literal `$session.name` would satisfy both lines above.
      expect(await page.getByRole('textbox', { name: 'Invited by' }).inputValue()).not.toContain(
        '$session.'
      )
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-006: an anonymous visitor gets an empty control, never the literal token',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same form, and NO sign-in
      await startServerWithSchema(prefilledFormApp)

      // WHEN: an anonymous visitor opens it
      await page.goto('/invite')

      // THEN: the identity default resolves to nothing — the anon-safe path the
      // session resolver already takes for text (`-SESSION-TEXT-003`). A visitor
      // reading `$session.name` in a form box is the failure this pins, and it
      // is what an unresolved marker looks like when nothing fills it.
      await expect(page.getByRole('textbox', { name: 'Invited by' })).toHaveValue('')

      // CONTROL: the STATIC default is unaffected. Without it, an
      // implementation that dropped every default for anonymous callers — or
      // failed to render the form at all — passes.
      await expect(page.getByRole('textbox', { name: 'Role' })).toHaveValue('member')
    }
  )

  // ==========================================================================
  // SUBMIT WEIGHT (-007)
  //
  // An endpoint form's submit is by default the `default` variant, the page's primary fill. That is
  // right for a page whose main action is the form and wrong for a page that stacks several small
  // ones: a settings page of one-row forms would draw a column of primary buttons, none of which is
  // the page's main action.
  //
  // `endpoint.submitVariant` says it once, in the button vocabulary. The oracle
  // below is DERIVED FROM THE LIVE PAGE rather than from hard-coded Tailwind
  // strings: it reads what a `button` asking for `secondary` is actually
  // painted, and requires the submit asking for the same word to wear it. That
  // is what "reuse the enum, do not invent a second vocabulary" means in an
  // assertion, and it survives the next design change, which a literal class
  // list would not.
  // ==========================================================================

  /**
   * One page, four buttons: a submit that names its weight, a submit that names
   * none, and the two `button` components that define what each word paints.
   */
  const submitWeightApp = {
    name: 'form-endpoint-submit-weight-app',
    pages: [
      {
        id: 'settings',
        name: 'settings',
        path: '/settings',
        meta: { lang: 'fr-FR', title: 'Réglages', description: 'Réglages du compte' },
        components: [
          {
            type: 'form',
            endpoint: {
              url: '/api/mock/name',
              method: 'POST',
              submitLabel: 'Enregistrer le nom',
              submitVariant: 'secondary',
            },
            fields: [{ field: 'name', control: 'text', label: 'Nom' }],
          },
          {
            // The CONTROL form: names no weight, so it paints the default weight. Without it, a
            // change that painted every submit `secondary` would pass the assertion above.
            type: 'form',
            endpoint: {
              url: '/api/mock/bio',
              method: 'POST',
              submitLabel: 'Enregistrer la bio',
            },
            fields: [{ field: 'bio', control: 'text', label: 'Bio' }],
          },
          // The two reference buttons — the vocabulary's own drawings.
          { type: 'button', variant: 'secondary', content: 'Bouton secondaire' },
          { type: 'button', content: 'Bouton principal' },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-FORM-ENDPOINT-007: endpoint.submitVariant paints the submit in the button vocabulary’s own words, and omitting it changes nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page holding both submits and both reference buttons
      await startServerWithSchema(submitWeightApp)
      await page.goto('/settings')

      // The vocabulary, read off the page: what `secondary` adds, and what
      // `default` adds, relative to each other.
      const secondaryButton = await classSet(page, 'Bouton secondaire')
      const defaultButton = await classSet(page, 'Bouton principal')
      const secondaryOnly = [...secondaryButton].filter((c) => !defaultButton.has(c))
      const defaultOnly = [...defaultButton].filter((c) => !secondaryButton.has(c))

      // VACUITY GUARD: if the two recipes were indistinguishable, every
      // assertion below would hold on any implementation at all, including one
      // that ignores the key entirely.
      expect(secondaryOnly.length).toBeGreaterThan(0)
      expect(defaultOnly.length).toBeGreaterThan(0)

      // WHEN: the submit that named `secondary` is read off the rendered page
      const namedSubmit = await classSet(page, 'Enregistrer le nom')

      // THEN: it wears the secondary recipe and none of the primary one.
      expect(secondaryOnly.filter((c) => !namedSubmit.has(c))).toEqual([])
      expect(defaultOnly.filter((c) => namedSubmit.has(c))).toEqual([])

      // AND: the submit that named nothing wears the default recipe — the control that keeps the
      // lines above from being satisfied by repainting every submit.
      const bareSubmit = await classSet(page, 'Enregistrer la bio')
      expect(defaultOnly.filter((c) => !bareSubmit.has(c))).toEqual([])
      expect(secondaryOnly.filter((c) => bareSubmit.has(c))).toEqual([])
    }
  )

  // ==========================================================================
  // A SELECT ON AN ABSENT IDENTITY (-008)
  //
  // An absent session field resolves to the EMPTY STRING. On an `<input>` that is right: an empty
  // box is what "we do not know" looks like. On a select it is not — no option carries `""`, so
  // assigning it would render the control BLANK, showing neither the authored default nor anything
  // a reader can act on. The console's Language row, for an operator who has never chosen one, is
  // that case.
  //
  // The two assertions are a PAIR and neither works alone: "leave the select
  // alone" is satisfiable by never touching a select at all, which would break
  // the row that CAN resolve. So the same page carries one select whose token
  // resolves to nothing and one whose token resolves to a real option.
  // ==========================================================================

  const OPERATOR = {
    email: 'operator@example.com',
    password: 'OperatorPass123!',
    name: 'Grace Hopper',
  }

  /**
   * Two selects, two outcomes. `locale` is not a field of the session envelope
   * (`email` / `name` / `role` / `id`), so its token resolves to nothing;
   * `email` is, and its value is the SECOND option, so resolving it is a real
   * move rather than a no-op that a broken resolver would also produce.
   */
  const sessionSelectApp = {
    name: 'form-endpoint-session-select-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [{ name: 'notes', fields: [{ name: 'body', type: 'long-text' }] }],
    pages: [
      {
        id: 'preferences',
        name: 'preferences',
        path: '/preferences',
        meta: { lang: 'en-US', title: 'Preferences', description: 'Account preferences' },
        components: [
          {
            type: 'form',
            endpoint: {
              url: '/api/mock/preferences',
              method: 'POST',
              submitLabel: 'Save preferences',
            },
            fields: [
              {
                field: 'locale',
                control: 'select',
                label: 'Language',
                defaultValue: '$session.locale',
                options: [
                  { value: 'en', label: 'English' },
                  { value: 'fr', label: 'Français' },
                ],
              },
              {
                field: 'owner',
                control: 'select',
                label: 'Owner',
                defaultValue: '$session.email',
                options: [
                  { value: 'someone-else@example.com', label: 'Someone else' },
                  { value: OPERATOR.email, label: 'Me' },
                ],
              },
            ],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-FORM-ENDPOINT-008: a select whose $session.* default resolves to nothing keeps its authored option instead of going blank',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in operator whose session carries an email and no locale
      await startServerWithSchema(sessionSelectApp)
      await createAuthenticatedUser(OPERATOR)

      // WHEN: they open the preferences form
      await page.goto('/preferences')

      // THE RESOLVABLE SELECT IS ASSERTED FIRST, AND THE ORDER IS LOAD-BEARING.
      // `hydrateSessionBindings` fills every `[data-session-value]` element in ONE pass, after one
      // awaited `GET /api/auth/get-session`. Until that resolves, a select still sits on its first
      // option — which is the value the next assertion expects — so asserting it first lets a
      // retrying matcher succeed at t=0, before the code under test has run at all. This line is
      // what proves the pass HAS run; it also carries the other half of the contract, since "never
      // touch a select" would otherwise satisfy everything below.
      await expectShows(page.getByRole('combobox', { name: 'Owner' }), 'Me')
      await expect(page.locator('form [name="owner"]')).toHaveValue(OPERATOR.email)

      // THEN: the select whose token resolves to NOTHING is still on the option
      // the author wrote first, because a dropdown showing nothing reports no
      // state at all — neither on its trigger nor in the value a submit reads.
      await expectShows(page.getByRole('combobox', { name: 'Language' }), 'English')
      await expect(page.locator('form [name="locale"]')).toHaveValue('en')
    }
  )

  // ==========================================================================
  // RELOAD ON SUCCESS (-009)
  //
  // A setting the SERVER read at render time — the page's language, say — can only be shown again
  // by a page the server composes again: `onSuccess.reload` asks for that.
  //
  // The oracle is the SERVER's own second read of the page, not a client-side
  // symptom: `reload` claims the server recomposes the document, so counting
  // the document requests to the page path is the thing that claim predicts. A
  // control form on the SAME page, identical but for the key, is what makes the
  // count discriminating — without it, any extra navigation would pass.
  // ==========================================================================

  const reloadApp = {
    name: 'form-endpoint-reload-app',
    pages: [
      {
        id: 'account',
        name: 'account',
        path: '/account',
        meta: { lang: 'fr-FR', title: 'Compte', description: 'Réglages du compte' },
        components: [
          {
            type: 'form',
            endpoint: {
              url: '/api/mock/language',
              method: 'POST',
              submitLabel: 'Enregistrer la langue',
              // The whole point: the server read the page language before it
              // composed a byte, so only a server recompose can show the change.
              onSuccess: { type: 'toast', message: 'Langue enregistrée', reload: true },
            },
            fields: [{ field: 'language', control: 'text', label: 'Langue' }],
          },
          {
            // CONTROL: same form, same endpoint, no `reload`.
            type: 'form',
            endpoint: {
              url: '/api/mock/nickname',
              method: 'POST',
              submitLabel: 'Enregistrer le surnom',
              onSuccess: { type: 'toast', message: 'Surnom enregistré' },
            },
            fields: [{ field: 'nickname', control: 'text', label: 'Surnom' }],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-FORM-ENDPOINT-009: onSuccess.reload makes the server recompose the page, and a form without it does not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: two endpoint forms on one page, differing only in `reload`
      await startServerWithSchema(reloadApp)
      await page.route(/\/api\/mock\/(language|nickname)/, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
      )
      const documentLoads = countDocumentLoads(page, '/account')
      const pageReads = countPageReads(page, '/account')
      await page.goto('/account')
      expect(documentLoads()).toBe(1)

      // WHEN: the operator submits the form that declares NO reload
      await page.getByRole('textbox', { name: 'Surnom' }).fill('Amazing Grace')
      await page.getByRole('button', { name: 'Enregistrer le surnom' }).click()
      await expect(page.getByText('Surnom enregistré')).toBeVisible()

      // THEN: nothing is re-read. This is the control, and it runs FIRST so a
      // stray navigation cannot be mistaken for the effect under test.
      expect(documentLoads()).toBe(1)
      expect(pageReads()).toBe(0)

      // WHEN: they submit the form that declares `reload: true`
      await page.getByRole('textbox', { name: 'Langue' }).fill('fr')
      await page.getByRole('button', { name: 'Enregistrer la langue' }).click()

      // THEN: the browser re-requests the page and the SERVER composes it again, drawn in place,
      // with no document loaded (DEC-1667)
      await expect.poll(pageReads, { timeout: 10_000 }).toBe(1)
      expect(documentLoads()).toBe(1)
      await expect(page.getByRole('button', { name: 'Enregistrer la langue' })).toBeVisible()
    }
  )

  // ==========================================================================
  // SWITCH CONTROL (-010 .. -012)
  //
  // `control: switch` is the on/off member of the endpoint control vocabulary.
  // Two properties make it more than a styled checkbox, and each has a
  // criterion of its own:
  //
  //   - it posts a JSON BOOLEAN, not the string "on" a native checkbox submits
  //     through `FormData`, so the receiving route can store it as it is;
  //   - an UNCHECKED switch still posts its key, as `false`. A native checkbox
  //     that is off contributes nothing to `FormData`, so the endpoint would be
  //     told nothing — and "absent" means "leave it alone" to a partial update
  //     such as `/api/auth/update-user`. Switching a preference off would then
  //     be a request that changes nothing.
  //
  // ==========================================================================

  const MOCK_PREFERENCES_PATTERN = /\/api\/mock\/preferences/

  /** An endpoint form carrying one switch, default OFF (no `defaultValue`). */
  const switchFormApp = {
    name: 'form-endpoint-switch-app',
    pages: [
      {
        id: 'preferences',
        name: 'preferences',
        path: '/preferences',
        meta: { lang: 'en-US', title: 'Preferences', description: 'Mailing preferences' },
        components: [
          {
            type: 'form',
            endpoint: {
              url: '/api/mock/preferences',
              method: 'POST',
              submitLabel: 'Save preferences',
            },
            fields: [{ field: 'newsletter', control: 'switch', label: 'Monthly newsletter' }],
          },
        ],
      },
    ],
  } as const

  /** Answer the preferences endpoint so the submit completes. */
  async function acceptPreferences(page: Page): Promise<void> {
    await page.route(MOCK_PREFERENCES_PATTERN, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    )
  }

  test(
    'APP-PAGES-FORM-ENDPOINT-010: an endpoint-bound form with a switch field posts a JSON boolean',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an endpoint form with one switch, currently off
      await startServerWithSchema(switchFormApp)
      await acceptPreferences(page)
      await page.goto('/preferences')
      const toggle = page.getByRole('switch', { name: 'Monthly newsletter' })
      await expect(toggle).toHaveAttribute('aria-checked', 'false')

      // WHEN: the reader switches it on and saves
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-checked', 'true')
      const posted = page.waitForRequest(
        (req) => MOCK_PREFERENCES_PATTERN.test(req.url()) && req.method() === 'POST'
      )
      await page.getByRole('button', { name: 'Save preferences' }).click()

      // THEN: the body carries a BOOLEAN `true` under the field name — not the
      // string "on" a native checkbox submits, and not the string "true"
      const body = (await posted).postDataJSON() as Record<string, unknown>
      expect(body).toEqual({ newsletter: true })
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-011: an unchecked switch posts false, never omits the key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same form, the switch left off
      await startServerWithSchema(switchFormApp)
      await acceptPreferences(page)
      await page.goto('/preferences')
      await expect(page.getByRole('switch', { name: 'Monthly newsletter' })).toHaveAttribute(
        'aria-checked',
        'false'
      )

      // WHEN: the reader saves without touching it
      const posted = page.waitForRequest(
        (req) => MOCK_PREFERENCES_PATTERN.test(req.url()) && req.method() === 'POST'
      )
      await page.getByRole('button', { name: 'Save preferences' }).click()

      // THEN: the key is PRESENT and `false`. `toHaveProperty` rather than
      // `toEqual({ newsletter: false })` alone, because the failure this pins is
      // the key going missing — which is what an unchecked native checkbox does
      // to `FormData`, and what a partial update reads as "leave it alone".
      const body = (await posted).postDataJSON() as Record<string, unknown>
      expect(body).toHaveProperty('newsletter', false)
      expect(body).toEqual({ newsletter: false })
    }
  )

  /**
   * A switch whose default is the caller's own saved preference. The field is
   * the engine-owned `notifyAutomationAlerts` user column — on (`true`) for
   * every account until its owner switches it off — which is what makes the
   * signed-in reader's switch arrive checked.
   */
  const sessionSwitchApp = {
    name: 'form-endpoint-session-switch-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    pages: [
      {
        id: 'alerts',
        name: 'alerts',
        path: '/alerts',
        meta: { lang: 'en-US', title: 'Alerts', description: 'Alert preferences' },
        components: [
          {
            type: 'form',
            endpoint: {
              url: '/api/auth/update-user',
              method: 'POST',
              responseEnvelope: 'better-auth',
              submitLabel: 'Save',
            },
            fields: [
              {
                field: 'notifyAutomationAlerts',
                control: 'switch',
                label: 'Automation alerts',
                defaultValue: '$session.notifyAutomationAlerts',
              },
            ],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-FORM-ENDPOINT-012: a switch whose defaultValue is a $session reference opens pre-checked from the caller’s own session',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the form, read first by an ANONYMOUS visitor — the control. There
      // is no session to read, so the switch must arrive OFF; a switch drawn on
      // regardless would satisfy the signed-in assertion below by accident.
      await startServerWithSchema(sessionSwitchApp)
      await page.goto('/alerts')
      await expect(page.getByRole('switch', { name: 'Automation alerts' })).toHaveAttribute(
        'aria-checked',
        'false'
      )

      // WHEN: a signed-in reader, whose saved preference is on, opens it
      await createAuthenticatedUser({
        email: 'switch-reader@example.com',
        password: 'SwitchReader123!',
        name: 'Switch Reader',
      })
      await page.goto('/alerts')

      // THEN: the switch arrives checked, filled from their own session
      await expect(page.getByRole('switch', { name: 'Automation alerts' })).toHaveAttribute(
        'aria-checked',
        'true'
      )

      // AND: the served bytes carry no resolved preference — the same
      // cache-safety rule `-005` pins for a text default: the server emits the
      // template and the browser fills it
      const served = await (await page.request.get('/alerts')).text()
      expect(served).not.toMatch(/aria-checked="true"/)
    }
  )

  // ==========================================================================
  // HELP TEXT (APP-PAGES-FORM-ENDPOINT-013)
  //
  // A field's `description` is the only way to say anything beside a control on an endpoint-bound
  // form: there is no table field whose own description could be resolved instead. The operator
  // console's notification switches rely on it for the sentence explaining them.
  //
  // ==========================================================================

  /** An endpoint form whose text field and switch each carry a description. */
  const describedFormApp = {
    name: 'form-endpoint-described-app',
    pages: [
      {
        id: 'billing',
        name: 'billing',
        path: '/billing',
        meta: { lang: 'en-US', title: 'Billing', description: 'Billing settings' },
        components: [
          {
            type: 'form',
            endpoint: {
              url: '/api/mock/preferences',
              method: 'POST',
              submitLabel: 'Save billing settings',
            },
            fields: [
              {
                field: 'vatNumber',
                control: 'text',
                label: 'VAT number',
                description: 'Format: two-letter country code, then digits, no spaces.',
              },
              {
                field: 'paperInvoices',
                control: 'switch',
                label: 'Paper invoices',
                description: 'We post a printed copy of every invoice to your billing address.',
              },
            ],
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-FORM-ENDPOINT-013: a field’s description renders as help text linked to the control by aria-describedby',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an endpoint form with a described text field and a described switch
      await startServerWithSchema(describedFormApp)

      // WHEN: a reader opens it
      await page.goto('/billing')

      // THEN (control): both controls are drawn and named — so a missing
      // description below is the renderer dropping it, not a missing field
      const vat = page.getByRole('textbox', { name: 'VAT number' })
      const paper = page.getByRole('switch', { name: 'Paper invoices' })
      await expect(vat).toBeVisible()
      await expect(paper).toBeVisible()

      // AND: each description is visible on the page as help text
      await expect(
        page.getByText('Format: two-letter country code, then digits, no spaces.')
      ).toBeVisible()
      await expect(
        page.getByText('We post a printed copy of every invoice to your billing address.')
      ).toBeVisible()

      // AND: each control is DESCRIBED by its own sentence — the association a
      // screen reader announces, which only `aria-describedby` pointing at the
      // help text's id produces. A sentence merely placed near the control
      // would pass the visibility lines above and fail these.
      await expect(vat).toHaveAccessibleDescription(
        'Format: two-letter country code, then digits, no spaces.'
      )
      await expect(paper).toHaveAccessibleDescription(
        'We post a printed copy of every invoice to your billing address.'
      )

      // AND: the description comes from `aria-describedby`, not from a
      // `title`, which would also produce an accessible description
      await expect(vat).toHaveAttribute('aria-describedby', /\S/)
      await expect(paper).toHaveAttribute('aria-describedby', /\S/)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-014: a submit made before the page script has run puts no value in the address and sends nothing, and the form works once the script runs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the endpoint-bound create form, opened by a browser whose copy of
      // the page script has not run yet — a slow connection, or a blocked asset.
      // The form only submits through that script, so until it runs the form
      // must refuse a submit rather than fall back to the browser's default: a
      // GET to the page's own address, carrying every field in the URL.
      await startServerWithSchema(createFormApp)
      await installAccountMocks(page, [{ id: 'u1', email: 'alice@example.com', role: 'member' }])
      const leaked = requestsNaming(page, 'newbie')
      const posted = requestsTo(page, MOCK_CREATE_PATTERN)
      await page.route(CLIENT_SCRIPT_PATTERN, (route) => route.abort())
      await page.goto('/create-account')

      const email = page.getByRole('textbox', { name: 'Adresse e-mail' })
      const submit = page.getByRole('button', { name: 'Créer le compte' })
      await email.fill('newbie@example.com')
      // (the role is left on the option the served page holds: whether the
      // Select can be opened before the script runs is not what is asked here,
      // and the leak would carry its value as much as the email's)
      const roleLeaked = requestsNaming(page, 'role=')

      // WHEN: the operator presses the submit button
      await pressAt(page, submit)
      await settleAfterSubmit(page)

      // THEN: the address carries no field value — it would otherwise sit in
      // the browser history and in every server and proxy log on the way
      expect(new URL(page.url()).search).toBe('')

      // WHEN: they press Enter in a field instead, the browser's other way of
      // submitting a form on its own
      await email.press('Enter')
      await settleAfterSubmit(page)

      // THEN: still no value in the address, and no request of any kind named it
      expect(new URL(page.url()).search).toBe('')
      expect(leaked()).toEqual([])
      expect(roleLeaked()).toEqual([])

      // AND: the endpoint received nothing — a half-sent submit is not a submit
      expect(posted()).toEqual([])

      // AND: the page says the form cannot be sent yet, rather than appearing
      // to accept it: the form is a POST form and its submit is disabled
      await expect(page.locator('form').filter({ has: submit })).toHaveAttribute(
        'method',
        /^post$/i
      )
      await expect(submit).toBeDisabled()

      // WHEN (control): the script arrives and the page is opened again
      await page.unroute(CLIENT_SCRIPT_PATTERN)
      await page.goto('/create-account')

      // THEN: the submit is live and sends the values as JSON, exactly as
      // APP-PAGES-FORM-ENDPOINT-002 does — the guard above is a wait, not a lock
      await expect(submit).toBeEnabled()
      await email.fill('newbie@example.com')
      await pickOption(page.getByRole('combobox', { name: 'Rôle' }), 'admin')
      const createReq = page.waitForRequest(
        (req) => MOCK_CREATE_PATTERN.test(req.url()) && req.method() === 'POST'
      )
      await submit.click()
      expect((await createReq).postDataJSON()).toMatchObject({
        email: 'newbie@example.com',
        role: 'admin',
      })
    }
  )

  // ==========================================================================
  // REQUIRED AND LENGTH RULES (APP-PAGES-FORM-ENDPOINT-015 .. -018)
  //
  // A password-change form posts to an endpoint, so it has no table column to inherit `required` or
  // a length from. A field says `required`, `minLength` and `maxLength` itself: the control carries
  // the native attributes, and a submit that breaks one is stopped in the browser and announced
  // under the field — the way a table-bound form announces it — with nothing sent.
  // ==========================================================================

  const MOCK_PASSWORD_PATTERN = /\/api\/mock\/change-password/

  /** A password-change form: both fields required, the new one 12 to 128 characters long. */
  const passwordFormApp = {
    name: 'form-endpoint-rules-app',
    pages: [
      {
        id: 'security',
        name: 'security',
        path: '/account/security',
        meta: { lang: 'en-US', title: 'Security', description: 'Change your password' },
        components: [
          {
            type: 'form',
            endpoint: {
              url: '/api/mock/change-password',
              method: 'POST',
              submitLabel: 'Change password',
              onSuccess: { type: 'toast', message: 'Password changed' },
            },
            fields: [
              {
                field: 'currentPassword',
                control: 'password',
                label: 'Current password',
                required: true,
              },
              {
                field: 'newPassword',
                control: 'password',
                label: 'New password',
                required: true,
                minLength: 12,
                maxLength: 128,
              },
              { field: 'hint', control: 'text', label: 'Password hint' },
            ],
          },
        ],
      },
    ],
  } as const

  /** Answer the password endpoint so a valid submit completes. */
  async function acceptPasswordChange(page: Page): Promise<void> {
    await page.route(MOCK_PASSWORD_PATTERN, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    )
  }

  test(
    'APP-PAGES-FORM-ENDPOINT-015: a required field and a length range reach the control as its native attributes, and a field without them carries none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a password-change form whose two password fields are required,
      // the new one 12 to 128 characters long, beside an optional hint
      await startServerWithSchema(passwordFormApp)

      // WHEN: the page is opened
      await page.goto('/account/security')

      // THEN: each rule is on its control, as the browser's own attribute
      const current = page.getByLabel('Current password')
      await expect(current).toHaveAttribute('required', '')
      const next = page.getByLabel('New password')
      await expect(next).toHaveAttribute('required', '')
      await expect(next).toHaveAttribute('minlength', '12')
      await expect(next).toHaveAttribute('maxlength', '128')

      // AND: the field that declares nothing stays optional and unbounded
      const hint = page.getByLabel('Password hint')
      await expect(hint).not.toHaveAttribute('required')
      await expect(hint).not.toHaveAttribute('minlength')
      await expect(hint).not.toHaveAttribute('maxlength')
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-016: an empty required field stops the submit, is announced under the field, and sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the password-change form, its endpoint answering
      await startServerWithSchema(passwordFormApp)
      await acceptPasswordChange(page)
      const sent = requestsTo(page, MOCK_PASSWORD_PATTERN)
      await page.goto('/account/security')

      // WHEN: the reader fills the new password only and submits
      await page.getByLabel('New password').fill('correct-horse-battery')
      await page.getByRole('button', { name: 'Change password' }).click()

      // THEN: the empty required field is marked invalid, and its reason is
      // the field's accessible description, naming it by its label
      const current = page.getByLabel('Current password')
      await expect(current).toHaveAttribute('aria-invalid', 'true')
      await expect(current).toHaveAccessibleDescription(/Current password is required/)
      await expect(
        page.getByRole('alert').filter({ hasText: 'Current password is required' })
      ).toBeVisible()

      // AND: the filled field is not marked
      await expect(page.getByLabel('New password')).not.toHaveAttribute('aria-invalid', 'true')

      // AND: nothing left for the endpoint
      expect(sent()).toEqual([])

      // WHEN: the reader fills it and submits again
      await current.fill('old-secret-2024')
      const posted = page.waitForRequest(
        (req) => MOCK_PASSWORD_PATTERN.test(req.url()) && req.method() === 'POST'
      )
      await page.getByRole('button', { name: 'Change password' }).click()

      // THEN: the form sends, and the reason is gone
      expect((await posted).postDataJSON()).toMatchObject({ currentPassword: 'old-secret-2024' })
      await expect(current).not.toHaveAttribute('aria-invalid', 'true')
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-017: a value shorter than minLength stops the submit, is announced under the field with the minimum, and sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the password-change form, its endpoint answering
      await startServerWithSchema(passwordFormApp)
      await acceptPasswordChange(page)
      const sent = requestsTo(page, MOCK_PASSWORD_PATTERN)
      await page.goto('/account/security')

      // WHEN: the reader types a new password of 7 characters and submits
      await page.getByLabel('Current password').fill('old-secret-2024')
      const next = page.getByLabel('New password')
      await next.fill('hunter2')
      await page.getByRole('button', { name: 'Change password' }).click()

      // THEN: the new password is marked invalid, its reason names the field
      // and the minimum it missed
      await expect(next).toHaveAttribute('aria-invalid', 'true')
      await expect(next).toHaveAccessibleDescription(/New password.*12/)

      // AND: nothing left for the endpoint
      expect(sent()).toEqual([])
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-018: a form whose rules are met sends its values, and a value cannot grow past maxLength',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the password-change form, its endpoint answering
      await startServerWithSchema(passwordFormApp)
      await acceptPasswordChange(page)
      await page.goto('/account/security')

      // WHEN: the reader types 140 characters into the new password
      const next = page.getByLabel('New password')
      await next.pressSequentially('a'.repeat(140), { delay: 0 })

      // THEN: the control holds 128 of them
      await expect(next).toHaveValue('a'.repeat(128))

      // WHEN: the reader fills both passwords within their rules and submits,
      // leaving the optional hint empty
      await page.getByLabel('Current password').fill('old-secret-2024')
      await next.fill('correct-horse-battery')
      const posted = page.waitForRequest(
        (req) => MOCK_PASSWORD_PATTERN.test(req.url()) && req.method() === 'POST'
      )
      await page.getByRole('button', { name: 'Change password' }).click()

      // THEN: the endpoint receives every value as JSON, the empty hint included
      expect((await posted).postDataJSON()).toEqual({
        currentPassword: 'old-secret-2024',
        newPassword: 'correct-horse-battery',
        hint: '',
      })
      await expect(page.getByText('Password changed')).toBeVisible()
    }
  )

  // ==========================================================================
  // HIDDEN AND READ-ONLY FIELDS (-026 .. -029)
  //
  // The common pattern "prefill the caller's own email and post it" has to show that value
  // somewhere, and two field keys say how: `hidden` and `readOnly`. A hidden field is an `<input
  // type="hidden">` with no label, still sent. A read-only text control carries `readonly`, never
  // `disabled`, so it stays in the form data and in the tab order. A read-only select or switch has
  // no `readonly` of its own in HTML, so it is inert — `disabled` with `aria-readonly` saying why —
  // and its value still reaches the body. None of this is a security boundary: the endpoint's own
  // rules protect the data; these protect the visitor from a box they were never meant to type in.
  //
  // ==========================================================================

  const MOCK_CHECKINS_PATTERN = /\/api\/mock\/checkins/
  const MOCK_BOOKINGS_PATTERN = /\/api\/mock\/bookings/

  /** The member checking in: the form carries their email; they do not type it. */
  const MEMBER = {
    email: 'nora.benali@coworking.example',
    password: 'MemberPass123!',
    name: 'Nora Benali',
  }

  /** The member's own email, required and read from their session — how it is shown is the field under test. */
  const MEMBER_EMAIL_FIELD = {
    field: 'member_email',
    control: 'email',
    label: 'Member email',
    required: true,
    defaultValue: '$session.email',
  } as const

  /** The same field with nothing to carry: hidden, required, and no default — what -029 refuses. */
  const BARE_HIDDEN_REQUIRED_FIELD = {
    field: 'member_email',
    control: 'email',
    label: 'Member email',
    hidden: true,
    required: true,
  } as const

  /**
   * A desk-booking form whose plan, room and confirmation are fixed by the
   * page — two dropdowns and a switch the visitor can read but not move —
   * beside a note they write themselves. The plan names its default; the room
   * names none, so what it shows is its FIRST option, and that is what it
   * must send.
   */
  const fixedPlanApp = {
    name: 'form-endpoint-fixed-plan-app',
    pages: [
      {
        id: 'book',
        name: 'book',
        path: '/book',
        meta: { lang: 'en-GB', title: 'Book a desk', description: 'Book a desk for the day' },
        components: [
          {
            type: 'form',
            props: { id: 'booking-form' },
            endpoint: { url: '/api/mock/bookings', method: 'POST', submitLabel: 'Book the desk' },
            fields: [
              {
                field: 'plan',
                control: 'select',
                label: 'Plan',
                readOnly: true,
                defaultValue: 'half',
                options: [
                  { value: 'full', label: 'Full day' },
                  { value: 'half', label: 'Half day' },
                ],
              },
              {
                field: 'room',
                control: 'select',
                label: 'Room',
                readOnly: true,
                options: [
                  { value: 'open-space', label: 'Open space' },
                  { value: 'quiet-room', label: 'Quiet room' },
                ],
              },
              {
                field: 'confirmation',
                control: 'switch',
                label: 'Email confirmation',
                readOnly: true,
                defaultValue: true,
              },
              { field: 'note', control: 'text', label: 'Note for the host' },
            ],
          },
        ],
      },
    ],
  } as const

  /** -026: the hidden field draws nothing, is attached, names nobody in the served bytes, and is posted. */
  async function expectHiddenMemberEmailPosted(page: Page): Promise<void> {
    await page.goto('/check-in')
    const form = page.locator('form#checkin-form')

    // THEN: nothing is drawn for the field — no box to type in, no label
    // naming it — and the duration beside it is the only control
    await expect(form.getByRole('combobox', { name: 'Duration' })).toBeVisible()
    await expect(form.getByRole('textbox')).toHaveCount(0)
    await expect(form.getByText('Member email')).toHaveCount(0)

    // AND: the value travels as a hidden input, attached but not shown
    const hidden = form.locator('input[type="hidden"][name="member_email"]')
    await expect(hidden).toBeAttached()
    await expect(hidden).toBeHidden()

    // AND: the served bytes still name nobody — the identity is filled in the
    // browser, as on any other control (-005), never printed into the markup
    expect(await (await page.request.get('/check-in')).text()).not.toContain(MEMBER.email)

    // WHEN: the member checks in
    // THEN: the body carries their email under the hidden field's name, beside
    // the duration they left on its first option
    expect(
      await postedBody(page, MOCK_CHECKINS_PATTERN, form.getByRole('button', { name: 'Check in' }))
    ).toEqual({ member_email: MEMBER.email, duration: 'full' })
  }

  /** -027: the read-only text control shows, refuses typing, is sent, and survives the reset. */
  async function expectReadOnlyMemberEmailKept(page: Page): Promise<void> {
    await page.goto('/check-in')
    const form = page.locator('form#checkin-form')
    const email = form.getByRole('textbox', { name: 'Member email' })
    const duration = form.getByRole('combobox', { name: 'Duration' })

    // THEN: the control shows the caller's email, carries `readonly` and is NOT
    // `disabled` — a disabled control drops out of the form data and out of the
    // tab order; a read-only one stays in both
    await expect(email).toHaveValue(MEMBER.email)
    await expect(email).toHaveAttribute('readonly', '')
    await expect(email).toBeEnabled()
    await expect(email).not.toHaveAttribute('disabled')

    // WHEN: the member tries to type over it
    await email.focus()
    await page.keyboard.type('intruder@elsewhere.example')

    // THEN: the value does not move
    await expect(email).toHaveValue(MEMBER.email)

    // WHEN: they pick a half day, from the Select, and check in
    await pickOption(duration, 'Half day')

    // THEN: the read-only value is in the body, beside their choice
    expect(
      await postedBody(page, MOCK_CHECKINS_PATTERN, form.getByRole('button', { name: 'Check in' }))
    ).toEqual({ member_email: MEMBER.email, duration: 'half' })

    // AND: once the success resets the form, the duration goes back to its
    // first option while the read-only email keeps the caller's value — a reset
    // that emptied it would leave the next check-in without its member
    await expect(page.locator('[data-toast]', { hasText: 'Checked in' })).toBeVisible()
    await expectShows(duration, 'Full day')
    await expect(form.locator('[name="duration"]')).toHaveValue('full')
    await expect(email).toHaveValue(MEMBER.email)
  }

  /** -028: the read-only selects and switch are inert, and the posted body — not the DOM — carries what each shows. */
  async function expectFixedPlanInertAndPosted(page: Page): Promise<void> {
    await page.goto('/book')
    const form = page.locator('form#booking-form')
    const plan = form.getByRole('combobox', { name: 'Plan' })
    const room = form.getByRole('combobox', { name: 'Room' })
    const confirmation = form.getByRole('switch', { name: 'Email confirmation' })

    // THEN: all three show their value and none can be moved — the Select's
    // trigger and the switch cannot be opened or turned, and each says why
    // with `aria-readonly`; no browser drop-down is drawn
    await expect(form.locator('select')).toHaveCount(0)
    await expectShows(plan, 'Half day')
    await expect(plan).toBeDisabled()
    await expect(plan).toHaveAttribute('aria-readonly', 'true')

    // AND: the room, which names no default, shows its FIRST option — an
    // endpoint Select with nothing chosen holds its first option, as the
    // browser's drop-down did — so there is no such thing as a read-only
    // select with no value
    await expectShows(room, 'Open space')
    await expect(room).toBeDisabled()
    await expect(room).toHaveAttribute('aria-readonly', 'true')

    await expect(confirmation).toHaveAttribute('aria-checked', 'true')
    await expect(confirmation).toBeDisabled()
    await expect(confirmation).toHaveAttribute('aria-readonly', 'true')

    // WHEN: the visitor writes their note and books
    await form
      .getByRole('textbox', { name: 'Note for the host' })
      .fill('A desk by the window, please')

    // THEN: the body carries the fixed plan, the room and the confirmation as a
    // boolean, beside the note. An inert control may contribute nothing to the
    // browser's own form data, so the POSTED BODY — not a twin in the DOM — is
    // what proves the values survived being made inert. The room is the
    // sharper half: it posts `open-space`, the option it SHOWS, never `''` —
    // a body that said nothing where the visitor read "Open space" would be a
    // form lying about what it sent
    expect(
      await postedBody(
        page,
        MOCK_BOOKINGS_PATTERN,
        form.getByRole('button', { name: 'Book the desk' })
      )
    ).toEqual({
      plan: 'half',
      room: 'open-space',
      confirmation: true,
      note: 'A desk by the window, please',
    })
  }

  const HIDDEN_REQUIRED_REFUSAL =
    /hidden field 'member_email' is required but has no defaultValue: give it a defaultValue or drop required/

  test(
    'APP-PAGES-FORM-ENDPOINT-026: a hidden field draws no control and no label, and its value — the caller’s own, filled in the browser — still reaches the endpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a check-in form whose member email is hidden, required and read
      // from the caller's session, opened by a signed-in member
      await startServerWithSchema(checkInApp({ ...MEMBER_EMAIL_FIELD, hidden: true }))
      await createAuthenticatedUser(MEMBER)
      await acceptWrites(page, MOCK_CHECKINS_PATTERN)

      // WHEN: the page is opened and the form sent
      // THEN: no control, no label, a hidden input, and the email in the body
      await expectHiddenMemberEmailPosted(page)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-027: a read-only text field shows the caller’s own value, refuses typing, is sent, and keeps its value through onSuccess.reset',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the same form, the member email shown but read-only
      await startServerWithSchema(checkInApp({ ...MEMBER_EMAIL_FIELD, readOnly: true }))
      await createAuthenticatedUser(MEMBER)
      await acceptWrites(page, MOCK_CHECKINS_PATTERN)

      // WHEN: the member tries to type over it, then checks in
      // THEN: readonly and enabled, unchanged, posted, and kept through the reset
      await expectReadOnlyMemberEmailKept(page)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-028: a read-only select and a read-only switch are inert — disabled and aria-readonly — their values still reach the body, and a read-only select with no defaultValue posts the first option it shows, not an empty string',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a booking form whose plan, room and confirmation are fixed by
      // the page — the room with no default of its own — beside a note the
      // visitor writes
      await startServerWithSchema(fixedPlanApp)
      await acceptWrites(page, MOCK_BOOKINGS_PATTERN)

      // WHEN: the visitor books
      // THEN: all three controls are inert, and the body carries `half`,
      // `open-space` and `true`
      await expectFixedPlanInertAndPosted(page)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-029: a hidden required field with no defaultValue is refused when the configuration is read, naming the field and the fix, and the same field with a default boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a hidden required field nothing fills — the visitor cannot,
      // and a browser does not check `required` on a hidden input
      // THEN: refused at config read, naming the field and both ways out
      await expect(startServerWithSchema(checkInApp(BARE_HIDDEN_REQUIRED_FIELD))).rejects.toThrow(
        HIDDEN_REQUIRED_REFUSAL
      )

      // GIVEN/WHEN: the same field given something to carry
      // THEN: accepted — the default is what makes the requirement meetable
      await startServerWithSchema(
        checkInApp({ ...BARE_HIDDEN_REQUIRED_FIELD, defaultValue: 'walk-in@coworking.example' })
      )
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the custom-endpoint
  // submit. Single-dialect (postgres): the grid reads from MOCKED endpoints and the
  // typed controls + custom POST + sibling system refetch are all client-side/mocked,
  // so the workflow is dialect-agnostic. Behaviour-only.
  // ==========================================================================
  test(
    'APP-PAGES-FORM-ENDPOINT-REGRESSION: an endpoint-bound form renders explicit controls, POSTs the custom endpoint, and refetches the sibling dataSource.system grid',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      await startServerWithSchema(createFormApp)
      await installAccountMocks(page, [{ id: 'u1', email: 'alice@example.com', role: 'member' }])
      await page.goto('/create-account')
      await waitForIslandReady(page, '[data-island="table"]')

      await test.step('APP-PAGES-FORM-ENDPOINT-001: the endpoint-bound form renders its explicit controls + custom submit', async () => {
        await expect(page.getByRole('textbox', { name: 'Adresse e-mail' })).toBeVisible()
        await expect(page.getByRole('combobox', { name: 'Rôle' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Créer le compte' })).toBeVisible()
      })

      await test.step('APP-PAGES-FORM-ENDPOINT-002: submitting POSTs the custom endpoint with the field values', async () => {
        await page.getByRole('textbox', { name: 'Adresse e-mail' }).fill('newbie@example.com')
        await pickOption(page.getByRole('combobox', { name: 'Rôle' }), 'admin')
        const createReq = page.waitForRequest(
          (req) => MOCK_CREATE_PATTERN.test(req.url()) && req.method() === 'POST'
        )
        await page.getByRole('button', { name: 'Créer le compte' }).click()
        const request = await createReq
        expect(request.postDataJSON()).toMatchObject({
          email: 'newbie@example.com',
          role: 'admin',
        })
      })

      await test.step('APP-PAGES-FORM-ENDPOINT-047: the page’s segment is one segment of the submit address, or nothing is sent', async () => {
        // Same boot: the app also serves a team's invite page
        const posted = await recordTeamPosts(page)
        await inviteFrom(page, 'field%20sales')
        await expect(page.locator('[data-toast]', { hasText: 'Invitation sent' })).toBeVisible()
        await inviteFrom(page, 'sales%2Fnorth')
        await expect(page.locator('[data-toast]', { hasText: 'Invitation not sent' })).toBeVisible()
        expect(posted).toEqual(['/api/mock/teams/field%20sales/invitations'])
      })

      {
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-FORM-ENDPOINT-REGRESSION-2: an endpoint form arrives prefilled — statics from the server, the caller’s own identity from the browser', async () => {
          await startServerWithSchema(prefilledFormApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-006: anonymous — the static fills, the identity does not', async () => {
          await page.goto('/invite')
          await expect(page.getByRole('textbox', { name: 'Role' })).toHaveValue('member')
          await expect(page.getByRole('textbox', { name: 'Invited by' })).toHaveValue('')
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-004: the static default is in the served bytes', async () => {
          const served = await (await page.request.get('/invite')).text()
          expect(served).toContain('value="member"')
          expect(servedControlHolds(served, 'locale', 'fr')).toBe(true)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-005: signed in, the identity fills in the browser only', async () => {
          await createAuthenticatedUser(INVITER)
          await page.goto('/invite')
          await expect(page.getByRole('textbox', { name: 'Invited by' })).toHaveValue(INVITER.name)
          expect(await (await page.request.get('/invite')).text()).not.toContain(INVITER.name)
        })
      }

      {
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-FORM-ENDPOINT-REGRESSION-3: an endpoint form names its submit’s weight, keeps a select on its option, and recomposes the page — APP-PAGES-FORM-ENDPOINT-007: the submit wears the weight it named', async () => {
          await startServerWithSchema(submitWeightApp, { freshDatabase: true })
          await page.goto('/settings')
          const secondary = await classSet(page, 'Bouton secondaire')
          const primary = await classSet(page, 'Bouton principal')
          const secondaryOnly = [...secondary].filter((c) => !primary.has(c))
          expect(secondaryOnly.length).toBeGreaterThan(0)
          const submit = await classSet(page, 'Enregistrer le nom')
          expect(secondaryOnly.filter((c) => !submit.has(c))).toEqual([])
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-008: an unresolved select keeps its option', async () => {
          await startServerWithSchema(sessionSelectApp)
          await createAuthenticatedUser(OPERATOR)
          await page.goto('/preferences')
          // Resolvable select first — it is what proves the fill pass has run.
          await expectShows(page.getByRole('combobox', { name: 'Owner' }), 'Me')
          await expect(page.locator('form [name="owner"]')).toHaveValue(OPERATOR.email)
          await expectShows(page.getByRole('combobox', { name: 'Language' }), 'English')
          await expect(page.locator('form [name="locale"]')).toHaveValue('en')
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-009: reload recomposes the page', async () => {
          await startServerWithSchema(reloadApp)
          await page.route(/\/api\/mock\/language/, (route) =>
            route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
          )
          const documentLoads = countDocumentLoads(page, '/account')
          const pageReads = countPageReads(page, '/account')
          await page.goto('/account')
          await page.getByRole('textbox', { name: 'Langue' }).fill('fr')
          await page.getByRole('button', { name: 'Enregistrer la langue' }).click()
          await expect.poll(pageReads, { timeout: 10_000 }).toBe(1)
          expect(documentLoads()).toBe(1)
        })
      }

      {
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { toggle } =
          await test.step('APP-PAGES-FORM-ENDPOINT-REGRESSION-4: a switch posts a boolean either way, and opens on the caller’s own saved state', async () => {
            await startServerWithSchema(switchFormApp, { freshDatabase: true })
            await acceptPreferences(page)
            await page.goto('/preferences')
            const toggle = page.getByRole('switch', { name: 'Monthly newsletter' })

            return { toggle }
          })

        await test.step('APP-PAGES-FORM-ENDPOINT-011: left off, the switch posts false', async () => {
          await expect(toggle).toHaveAttribute('aria-checked', 'false')
          const posted = page.waitForRequest(
            (req) => MOCK_PREFERENCES_PATTERN.test(req.url()) && req.method() === 'POST'
          )
          await page.getByRole('button', { name: 'Save preferences' }).click()
          expect((await posted).postDataJSON()).toEqual({ newsletter: false })
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-010: switched on, it posts true', async () => {
          await toggle.click()
          const posted = page.waitForRequest(
            (req) => MOCK_PREFERENCES_PATTERN.test(req.url()) && req.method() === 'POST'
          )
          await page.getByRole('button', { name: 'Save preferences' }).click()
          expect((await posted).postDataJSON()).toEqual({ newsletter: true })
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-012: a $session default opens it pre-checked', async () => {
          await startServerWithSchema(sessionSwitchApp)
          await page.goto('/alerts')
          const alerts = page.getByRole('switch', { name: 'Automation alerts' })
          await expect(alerts).toHaveAttribute('aria-checked', 'false')
          await createAuthenticatedUser({
            email: 'switch-reader@example.com',
            password: 'SwitchReader123!',
            name: 'Switch Reader',
          })
          await page.goto('/alerts')
          await expect(alerts).toHaveAttribute('aria-checked', 'true')
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-041: the session-bound switch is inert until the session answers, then turns', async () => {
          const { promise: held, resolve: release } = Promise.withResolvers<void>()
          await page.route('**/api/auth/get-session**', async (route) => {
            await held
            await route.continue()
          })
          const sessionRead = page.waitForResponse((response) =>
            response.url().includes('/api/auth/get-session')
          )
          await page.goto('/alerts')
          const alerts = page.getByRole('switch', { name: 'Automation alerts' })
          await expect(alerts).toBeDisabled()
          release()
          await sessionRead
          await expect(alerts).toHaveAttribute('aria-checked', 'true')
          await expect(alerts).toBeEnabled()
          await alerts.click()
          await expect(alerts).toHaveAttribute('aria-checked', 'false')
          await page.unroute('**/api/auth/get-session**')
        })
      }

      {
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-FORM-ENDPOINT-REGRESSION-5: an endpoint form describes its controls', async () => {
          await startServerWithSchema(describedFormApp, { freshDatabase: true })
          await page.goto('/billing')
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-013: each description is help text the control is described by', async () => {
          await expect(
            page.getByRole('textbox', { name: 'VAT number' })
          ).toHaveAccessibleDescription('Format: two-letter country code, then digits, no spaces.')
          await expect(
            page.getByRole('switch', { name: 'Paper invoices' })
          ).toHaveAccessibleDescription(
            'We post a printed copy of every invoice to your billing address.'
          )
        })
      }

      {
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { email, submit } =
          await test.step('APP-PAGES-FORM-ENDPOINT-REGRESSION-6: an endpoint form submitted before its script runs leaks nothing and works once the script runs', async () => {
            await startServerWithSchema(createFormApp, { freshDatabase: true })
            await installAccountMocks(page, [
              { id: 'u1', email: 'alice@example.com', role: 'member' },
            ])
            const email = page.getByRole('textbox', { name: 'Adresse e-mail' })
            const submit = page.getByRole('button', { name: 'Créer le compte' })

            return { email, submit }
          })

        await test.step('APP-PAGES-FORM-ENDPOINT-014: before the script, no value reaches an address; after it, the form posts', async () => {
          const leaked = requestsNaming(page, 'newbie')
          await page.route(CLIENT_SCRIPT_PATTERN, (route) => route.abort())
          await page.goto('/create-account')
          await email.fill('newbie@example.com')
          await pressAt(page, submit)
          await settleAfterSubmit(page)
          await email.press('Enter')
          await settleAfterSubmit(page)
          expect(new URL(page.url()).search).toBe('')
          expect(leaked()).toEqual([])
          await expect(submit).toBeDisabled()

          await page.unroute(CLIENT_SCRIPT_PATTERN)
          await page.goto('/create-account')
          await email.fill('newbie@example.com')
          const createReq = page.waitForRequest(
            (req) => MOCK_CREATE_PATTERN.test(req.url()) && req.method() === 'POST'
          )
          await submit.click()
          expect((await createReq).postDataJSON()).toMatchObject({ email: 'newbie@example.com' })
        })
      }

      {
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { current, next, submit, sent } =
          await test.step('APP-PAGES-FORM-ENDPOINT-REGRESSION-7: a password-change form stops an empty or too-short submit with a reason under the field, then sends once its rules are met', async () => {
            await startServerWithSchema(passwordFormApp, { freshDatabase: true })
            await acceptPasswordChange(page)
            const sent = requestsTo(page, MOCK_PASSWORD_PATTERN)
            await page.goto('/account/security')
            const current = page.getByLabel('Current password')
            const next = page.getByLabel('New password')
            const submit = page.getByRole('button', { name: 'Change password' })

            return { current, next, submit, sent }
          })

        await test.step('APP-PAGES-FORM-ENDPOINT-015: the rules are the controls’ native attributes', async () => {
          await expect(current).toHaveAttribute('required', '')
          await expect(next).toHaveAttribute('minlength', '12')
          await expect(next).toHaveAttribute('maxlength', '128')
          await expect(page.getByLabel('Password hint')).not.toHaveAttribute('required')
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-016: an empty required field is announced and nothing is sent', async () => {
          await next.fill('correct-horse-battery')
          await submit.click()
          await expect(current).toHaveAttribute('aria-invalid', 'true')
          await expect(current).toHaveAccessibleDescription(/Current password is required/)
          expect(sent()).toEqual([])
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-017: a too-short value is announced with its minimum and nothing is sent', async () => {
          await current.fill('old-secret-2024')
          await next.fill('hunter2')
          await submit.click()
          await expect(next).toHaveAttribute('aria-invalid', 'true')
          await expect(next).toHaveAccessibleDescription(/New password.*12/)
          expect(sent()).toEqual([])
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-018: within its rules the form sends every value, and a value stops at maxLength', async () => {
          await next.fill('')
          await next.pressSequentially('a'.repeat(140), { delay: 0 })
          await expect(next).toHaveValue('a'.repeat(128))
          await next.fill('correct-horse-battery')
          const posted = page.waitForRequest(
            (req) => MOCK_PASSWORD_PATTERN.test(req.url()) && req.method() === 'POST'
          )
          await submit.click()
          expect((await posted).postDataJSON()).toEqual({
            currentPassword: 'old-secret-2024',
            newPassword: 'correct-horse-battery',
            hint: '',
          })
        })
      }

      // story: an author asks an endpoint form to close its dialog AND reload,
      // and is told at boot which one to keep
      await test.step('APP-PAGES-FORM-ENDPOINT-021: close and reset are refused beside reload, and a fetch button takes close but not reset', async () => {
        await expect(
          startServerWithSchema(inviteDialogApp({ reload: true, close: true }))
        ).rejects.toThrow(/'reload' and 'close'/)
        await expect(
          startServerWithSchema(inviteDialogApp({ reload: true, reset: true }))
        ).rejects.toThrow(/'reload' and 'reset'/)
        await expect(startServerWithSchema(ratesButtonApp({ reset: true }))).rejects.toThrow(
          /reset/
        )
        await startServerWithSchema(ratesButtonApp({ close: true }))
      })

      await test.step('APP-PAGES-FORM-ENDPOINT-019: onSuccess.close closes the dialog once the request succeeds', async () => {
        await startServerWithSchema(inviteDialogApp({ close: true }), { freshDatabase: true })
        await page.route(/\/api\/mock\/invite/, (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
        )
        await page.goto('/team')
        await page.locator('#open-invite').click()
        const dialog = page.getByRole('dialog', { name: 'Invite a member' })
        await expect(dialog).toBeVisible()
        await dialog.getByRole('textbox', { name: 'Email' }).fill('lea.martin@atelier.example')
        await dialog.getByRole('button', { name: 'Send the invitation' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Invitation sent' })).toBeVisible()
        await expect(dialog).toBeHidden()
      })

      await test.step('APP-PAGES-FORM-ENDPOINT-020: onSuccess.reset puts the form back to its defaults', async () => {
        await startServerWithSchema(newsletterApp, { freshDatabase: true })
        await page.route(/\/api\/mock\/subscribe/, (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
        )
        await page.goto('/newsletter')
        const subscribe = page.locator('form#subscribe-form')
        await subscribe.getByRole('textbox', { name: 'Your email' }).fill('hugo.petit@example.org')
        await subscribe.getByRole('textbox', { name: 'Your city' }).fill('Rennes')
        await subscribe.getByRole('button', { name: 'Subscribe' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'You are subscribed' })).toBeVisible()
        await expect(subscribe.getByRole('textbox', { name: 'Your email' })).toHaveValue('')
        await expect(subscribe.getByRole('textbox', { name: 'Your city' })).toHaveValue('Nantes')
      })

      {
        // ── Story 8: a field the visitor must not change ─────────────────────
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-FORM-ENDPOINT-REGRESSION-8: a check-in form carries the member’s own email without letting them edit it', async () => {
          await startServerWithSchema(checkInApp({ ...MEMBER_EMAIL_FIELD, hidden: true }), {
            freshDatabase: true,
          })
          await createAuthenticatedUser(MEMBER)
          await acceptWrites(page, MOCK_CHECKINS_PATTERN)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-026: hidden — no control, no label, the value posted', async () => {
          await expectHiddenMemberEmailPosted(page)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-027: read-only text — readonly, never disabled, sent, kept through the reset', async () => {
          await startServerWithSchema(checkInApp({ ...MEMBER_EMAIL_FIELD, readOnly: true }), {
            freshDatabase: true,
          })
          await createAuthenticatedUser(MEMBER)
          await expectReadOnlyMemberEmailKept(page)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-028: read-only selects and switch are inert, the body carries them, and a select with no default posts the option it shows', async () => {
          await startServerWithSchema(fixedPlanApp, { freshDatabase: true })
          await acceptWrites(page, MOCK_BOOKINGS_PATTERN)
          await expectFixedPlanInertAndPosted(page)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-029: a hidden required field with nothing to carry is refused at boot, and boots once given a default', async () => {
          await expect(
            startServerWithSchema(checkInApp(BARE_HIDDEN_REQUIRED_FIELD), { freshDatabase: true })
          ).rejects.toThrow(HIDDEN_REQUIRED_REFUSAL)
          await startServerWithSchema(
            checkInApp({
              ...BARE_HIDDEN_REQUIRED_FIELD,
              defaultValue: 'walk-in@coworking.example',
            }),
            { freshDatabase: true }
          )
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-044: a max beside a control other than rating is refused at boot', async () => {
          await expect(
            startServerWithSchema(maxOnNumberApp, { freshDatabase: true })
          ).rejects.toThrow(MAX_ON_NUMBER_REFUSAL)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-042: a rating field is a scale of max ranks that sends the rank as a number', async () => {
          await startServerWithSchema(feedbackFormApp, { freshDatabase: true })
          await page.route(FEEDBACK_ENDPOINT, (route) =>
            route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
          )
          await page.goto('/feedback')
          const venue = page.getByRole('radiogroup', { name: 'Venue' })
          await expect(
            page.getByRole('radiogroup', { name: 'Workshop' }).getByRole('radio')
          ).toHaveCount(5)
          await expect(venue.getByRole('radio')).toHaveCount(10)
          await expect(venue.getByRole('radio', { name: '7 of 10' })).toBeChecked()
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-043: a required rating stops the submit until a rank is picked', async () => {
          const workshop = page.getByRole('radiogroup', { name: 'Workshop' })
          await page.getByRole('button', { name: 'Send feedback' }).click()
          await expect(workshop).toHaveAttribute('aria-invalid', 'true')
          await expect(
            page.getByRole('alert').filter({ hasText: 'Workshop is required' })
          ).toBeVisible()
          await workshop.getByRole('radio', { name: '4 of 5' }).click()
          const posted = page.waitForRequest(
            (request) => FEEDBACK_ENDPOINT.test(request.url()) && request.method() === 'POST'
          )
          await page.getByRole('button', { name: 'Send feedback' }).click()
          expect((await posted).postDataJSON()).toEqual({ score: 4, venue: 7, comment: '' })
          await page.unroute(FEEDBACK_ENDPOINT)
        })
      }

      {
        // ── Story 9: settings that save as they change ───────────────────────
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        const digest = postedBodies(page, /\/api\/mock\/autosave\/digest/)
        const timezone = postedBodies(page, /\/api\/mock\/autosave\/timezone/)
        const signature = postedBodies(page, /\/api\/mock\/autosave\/signature/)

        await test.step('APP-PAGES-FORM-ENDPOINT-REGRESSION-9: a reader changes their preferences and each saves as it changes, with no button', async () => {
          await startServerWithSchema(autosavePreferencesApp, { freshDatabase: true })
          await acceptAutosaves(page)
          await openOnPausedClock(page, '/preferences')
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-030: the switch sends the whole form at once, no button drawn', async () => {
          await expectSwitchSendsAtOnce(page, digest)
          await page.clock.pauseAt(Date.now() + 1000)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-031: the select sends at once', async () => {
          await expectSelectSendsAtOnce(page, timezone)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-046: typing ahead onto the held option sends nothing; taking it from the list sends once', async () => {
          // A fresh page, whose row holds Paris only because the page showed it
          // (an option already saved is not sent again). The list's closing
          // runs on timers: the clock runs while the row is driven, then pauses
          // again for the typed control
          await page.clock.resume()
          await page.goto('/preferences')
          await expectTypeAheadOnHeldSendsNothing(page, { value: 'Europe/Paris', label: 'Paris' })
          await page.clock.pauseAt(Date.now() + 1000)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-032: typing sends once it pauses; Enter and leaving send at once, never twice', async () => {
          await expectTypedControlSendsOncePaused(page, signature)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-036: an emptied required field shows its reason and sends nothing', async () => {
          const before = signature().length
          await expectBrokenRuleSendsNothing(page, () => signature().slice(before))
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-031: the language select reloads the page and toasts on the new one', async () => {
          await page.clock.resume()
          await expectSelectReloadsAndToasts(page)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-033: a refused change puts the switch and the select back and keeps typed text', async () => {
          await page.unrouteAll({ behavior: 'ignoreErrors' })
          await page.goto('/preferences')
          await expectRefusalRestoresSwitchKeepsText(page)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-034: changes made in flight leave as one request with the latest values', async () => {
          await page.unrouteAll({ behavior: 'ignoreErrors' })
          await expectChangesInFlightCoalesce(page)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-037: a button key or a reset beside submitOn change is refused at boot', async () => {
          for (const extra of AUTOSAVE_REFUSALS) {
            await expect(
              startServerWithSchema(autosaveWith(extra), { freshDatabase: true })
            ).rejects.toThrow(/submitOn: 'change'/)
          }
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-035: the page’s own session fill sends nothing; the reader’s change sends once', async () => {
          await page.unrouteAll({ behavior: 'ignoreErrors' })
          await startServerWithSchema(sessionAutosaveApp, { freshDatabase: true })
          await createAuthenticatedUser(AUTOSAVE_READER)
          await expectSessionFillIsNotAChange(page)
        })
      }

      {
        // ── Story 10: a password field that says what it needs ───────────────
        await test.step('APP-PAGES-FORM-ENDPOINT-REGRESSION-10: a reader changing their password reads the rule first and is told which field was wrong', async () => {
          await startServerWithSchema(passwordRuleApp, { freshDatabase: true })
          await page.goto('/security')
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-038: each new-password field states its rule; the current one none', async () => {
          await expectNewPasswordRule(page)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-039: a wrong current password and a too-short new one each mark their field; another refusal marks none', async () => {
          await expectInvalidPasswordMarksCurrentField(page)
        })
      }

      {
        // APP-PAGES-FORM-ENDPOINT-PENDING-REGRESSION: the in-flight state, on its own app
        const submit = page.locator('#referral-form button[type="submit"]')

        await test.step('APP-PAGES-FORM-ENDPOINT-PENDING-REGRESSION: boot the referral page', async () => {
          await startServerWithSchema(referralApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-022: one press, one request, Sending… meanwhile', async () => {
          const referrals = await holdRequests(page, REFERRALS, {
            answer: { status: 201, body: { id: 'ref_301' } },
          })
          await page.goto('/refer')
          await expect(submit).toBeEnabled()
          await page.getByLabel('Client company').fill('Atelier Dupont')
          await page.getByLabel('Contact email').fill('marie@atelier-dupont.example')
          await submit.click()
          await expectInFlight(submit, 'Sending…')
          await pressAgain(page, submit)
          await referrals.reached(1)
          referrals.release()
          await expectAtRest(submit, 'Send the referral')
          expect(referrals.count()).toBe(1)
          await page.unroute(REFERRALS)
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-023: a refusal gives the submit back focused', async () => {
          const refusal = await holdRequests(page, REFERRALS, {
            answer: { status: 409, body: { error: 'This client is already referred' } },
          })
          await page.goto('/refer')
          await expect(submit).toBeEnabled()
          await page.getByLabel('Client company').fill('Boulangerie Martin')
          await page.getByLabel('Contact email').fill('paul@boulangerie-martin.example')
          await submit.click()
          refusal.release()
          await expectAtRest(submit, 'Send the referral')
          await expect(submit).toBeFocused()
        })

        await test.step('APP-PAGES-FORM-ENDPOINT-024: a reloading form keeps its submit in flight until the page is drawn again in place', async () => {
          await startServerWithSchema(languageSettingsApp, { freshDatabase: true })
          const language = await holdRequests(page, '**/api/mock/language', {
            answer: { status: 200, body: {} },
          })
          await page.goto('/settings')
          const documentLoads = countDocumentLoads(page, '/settings')
          const pageReads = countPageReads(page, '/settings')
          const languageSubmit = page.locator(LANGUAGE_SUBMIT)
          await expect(languageSubmit).toBeEnabled()
          await page.getByLabel('Language').fill('fr')
          await languageSubmit.click()
          await expectInFlight(languageSubmit, 'Sending…')
          const released = await watchOwnControlRelease(page, LANGUAGE_SUBMIT)
          language.release()
          await expect.poll(pageReads, { timeout: 10_000 }).toBe(1)
          await expect(page.locator('[data-toast]', { hasText: 'Language saved' })).toBeVisible()
          await expectAtRest(languageSubmit, 'Save the language')
          expect(released()).toBe(false)
          expect(documentLoads()).toBe(0)
        })
      }

      await test.step('APP-PAGES-FORM-ENDPOINT-OUTCOME-REGRESSION + APP-PAGES-FORM-ENDPOINT-025: the form goes to the address built from the body, and a refusal stays', async () => {
        await startServerWithSchema(newClientEndpointApp, { freshDatabase: true })
        await page.route(CLIENTS_ENDPOINT, (route) =>
          route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({ id: 'cl_812', company: 'Atelier Moreau' }),
          })
        )
        await page.goto('/clients/new')
        await page.getByRole('textbox', { name: 'Company' }).fill('Atelier Moreau')
        await page.getByRole('button', { name: 'Create the client' }).click()
        await expect(page.locator('[data-toast]', { hasText: 'Client created' })).toBeVisible()
        await expect(page).toHaveURL('/clients/cl_812')
        await page.unroute(CLIENTS_ENDPOINT)
        await page.route(CLIENTS_ENDPOINT, (route) =>
          route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'This company is already a client' }),
          })
        )
        await page.goto('/clients/new')
        await page.getByRole('textbox', { name: 'Company' }).fill('Atelier Moreau')
        await page.getByRole('button', { name: 'Create the client' }).click()
        await expect(
          page.locator('[data-toast]', { hasText: 'The client could not be created' })
        ).toBeVisible()
        await expect(page).toHaveURL('/clients/new')
        await page.unroute(CLIENTS_ENDPOINT)
      })

      await test.step('APP-PAGES-FORM-ENDPOINT-040: a late $session.* default keeps the typed text and fills the untouched control', async () => {
        await startServerWithSchema(sessionPrefillApp, { freshDatabase: true })
        await createAuthenticatedUser({
          email: 'ada.lovelace@example.com',
          password: 'AdaPass123!',
          name: 'Ada Lovelace',
        })
        const { promise: held, resolve: release } = Promise.withResolvers<void>()
        await page.route('**/api/auth/get-session**', async (route) => {
          await held
          await route.continue()
        })
        const sessionRead = page.waitForResponse((response) =>
          response.url().includes('/api/auth/get-session')
        )
        await page.goto('/account')
        const name = page.getByRole('textbox', { name: 'Name' })
        await expect(name).toBeEditable()
        await name.fill('Augusta Ada King')
        release()
        await sessionRead
        await expect(page.getByRole('textbox', { name: 'Email' })).toHaveValue(
          'ada.lovelace@example.com'
        )
        await expect(name).toHaveValue('Augusta Ada King')
        await page.unroute('**/api/auth/get-session**')
      })

      await test.step('APP-PAGES-FORM-ENDPOINT-045: a refusal naming a field is drawn on it, with no toast; one naming none keeps the toast', async () => {
        await startServerWithSchema(shortLinkApp, { freshDatabase: true })
        await page.goto('/campaigns')
        const slug = page.getByLabel('Slug')
        await refuseShortLink(page, 409, {
          success: false,
          code: 'SLUG_TAKEN',
          message: "Link 'spring-sale' already exists.",
          errors: [{ field: 'slug', message: 'This slug is already taken. Choose another one.' }],
        })
        await slug.fill('spring-sale')
        await page.getByLabel('Destination').fill('https://shop.example/spring')
        await page.getByRole('button', { name: 'Create link' }).click()
        await expect(slug).toHaveAccessibleDescription(
          'This slug is already taken. Choose another one.'
        )
        await expect(slug).toBeFocused()
        await expect(page.locator('[data-toast]')).toHaveCount(0)
        await refuseShortLink(page, 409, {
          success: false,
          code: 'QUOTA_REACHED',
          message: 'This workspace holds its maximum of links.',
          errors: [{ field: 'workspace', message: 'This workspace holds its maximum of links.' }],
        })
        await page.getByRole('button', { name: 'Create link' }).click()
        await expect(
          page.locator('[data-toast][data-variant="destructive"]', {
            hasText: 'The link was not created',
          })
        ).toBeVisible()
        await expect(slug).not.toHaveAttribute('aria-invalid', 'true')
        await page.unroute(MOCK_SHORT_LINKS)
      })
    }
  )

  // ── Closing the dialog and clearing the form on success ──────
  //
  // `onSuccess.close` closes the dialog an endpoint form sits in, and `onSuccess.reset` clears its
  // fields: without the first, an "Invite a member" dialog would stay open over the address just
  // sent. `reset` is the endpoint form's own success effect — not the shared fetch slot's, so a
  // standalone fetch button does not gain a key it could not honour.

  test(
    'APP-PAGES-FORM-ENDPOINT-019: onSuccess.close closes the dialog an endpoint form sits in once the request succeeds, and a failed request leaves it open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an invite dialog whose endpoint form closes it on success, over an
      // endpoint that refuses the first invitation and accepts the second
      await startServerWithSchema(inviteDialogApp({ close: true }))
      const answers = [503, 200]
      await page.route(/\/api\/mock\/invite/, (route) =>
        route.fulfill({
          status: answers.shift() ?? 200,
          contentType: 'application/json',
          body: '{}',
        })
      )
      await page.goto('/team')
      await page.locator('#open-invite').click()
      const dialog = page.getByRole('dialog', { name: 'Invite a member' })
      await expect(dialog).toBeVisible()

      // WHEN: the first invitation is sent and the endpoint refuses it
      await dialog.getByRole('textbox', { name: 'Email' }).fill('lea.martin@atelier.example')
      const refused = page.waitForResponse(/\/api\/mock\/invite/)
      await dialog.getByRole('button', { name: 'Send the invitation' }).click()
      expect((await refused).status()).toBe(503)

      // THEN (control): the error is announced, and the dialog stays open on the
      // address that was sent — close runs on success only
      await expect(
        page.locator('[data-toast]', { hasText: 'The invitation could not be sent' })
      ).toBeVisible()
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('textbox', { name: 'Email' })).toHaveValue(
        'lea.martin@atelier.example'
      )

      // WHEN: the invitation is sent again and accepted
      const accepted = page.waitForResponse(/\/api\/mock\/invite/)
      await dialog.getByRole('button', { name: 'Send the invitation' }).click()
      expect((await accepted).status()).toBe(200)

      // THEN: the success is announced and the dialog has closed
      await expect(page.locator('[data-toast]', { hasText: 'Invitation sent' })).toBeVisible()
      await expect(dialog).toBeHidden()
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-020: onSuccess.reset puts an endpoint form back to its defaults once the request succeeds, and a form without it keeps its values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a subscribe form that clears itself on success, beside a feedback
      // form that does not, over endpoints that accept everything
      await startServerWithSchema(newsletterApp)
      await page.route(/\/api\/mock\/(subscribe|feedback)/, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
      )
      await page.goto('/newsletter')
      const subscribe = page.locator('form#subscribe-form')
      const feedback = page.locator('form#feedback-form')

      // WHEN: a reader subscribes, having changed both fields
      await subscribe.getByRole('textbox', { name: 'Your email' }).fill('hugo.petit@example.org')
      await subscribe.getByRole('textbox', { name: 'Your city' }).fill('Rennes')
      const subscribed = page.waitForRequest(/\/api\/mock\/subscribe/)
      await subscribe.getByRole('button', { name: 'Subscribe' }).click()

      // THEN: what was typed is what was sent (the reset comes after, not before)
      expect((await subscribed).postDataJSON()).toMatchObject({
        email: 'hugo.petit@example.org',
        city: 'Rennes',
      })

      // AND: once the success is announced, every field is back to its default —
      // the empty email, and the city's own authored default
      await expect(page.locator('[data-toast]', { hasText: 'You are subscribed' })).toBeVisible()
      await expect(subscribe.getByRole('textbox', { name: 'Your email' })).toHaveValue('')
      await expect(subscribe.getByRole('textbox', { name: 'Your city' })).toHaveValue('Nantes')

      // WHEN (control): the form without reset is sent
      await feedback.getByRole('textbox', { name: 'Comment' }).fill('The map is lovely')
      await feedback.getByRole('button', { name: 'Send feedback' }).click()

      // THEN: its value stays — reset is opt-in, not a new default
      await expect(
        page.locator('[data-toast]', { hasText: 'Thanks for the feedback' })
      ).toBeVisible()
      await expect(feedback.getByRole('textbox', { name: 'Comment' })).toHaveValue(
        'The map is lovely'
      )
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-021: close and reset are refused beside reload, and on a standalone fetch button reset is refused while close is accepted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an endpoint form asking to reload the page AND close its dialog
      // THEN: the configuration is refused, naming both keys — the reload replaces
      // the page the dialog is drawn on
      await expect(
        startServerWithSchema(inviteDialogApp({ reload: true, close: true }))
      ).rejects.toThrow(/'reload' and 'close'/)

      // GIVEN/WHEN: the same, asking to clear its fields
      // THEN: refused too
      await expect(
        startServerWithSchema(inviteDialogApp({ reload: true, reset: true }))
      ).rejects.toThrow(/'reload' and 'reset'/)

      // GIVEN/WHEN: a standalone fetch button asking to clear its fields — it
      // has none
      // THEN: the key is refused rather than accepted and ignored
      await expect(startServerWithSchema(ratesButtonApp({ reset: true }))).rejects.toThrow(/reset/)

      // GIVEN/WHEN: the same button asking to close the overlay it sits in
      // THEN: accepted — any control can sit in a dialog, a drawer or a popover
      await startServerWithSchema(ratesButtonApp({ close: true }))
    }
  )
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT: the submit while the request is on its way', () => {
  test(
    'APP-PAGES-FORM-ENDPOINT-022: an endpoint form submit is disabled, busy, spinning and reads Sending… until answered, and a second press or Enter sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the referral page, its request held and then answered with success
      await startServerWithSchema(referralApp)
      const referrals = await holdRequests(page, REFERRALS, {
        answer: { status: 201, body: { id: 'ref_301' } },
      })
      await page.goto('/refer')
      const submit = page.locator('#referral-form button[type="submit"]')
      await expect(submit).toBeEnabled()

      // WHEN: a partner fills it, sends it, then presses again and hits Enter
      await page.getByLabel('Client company').fill('Atelier Dupont')
      await page.getByLabel('Contact email').fill('marie@atelier-dupont.example')
      await submit.click()
      await expectInFlight(submit, 'Sending…')
      await pressAgain(page, submit)
      await page.getByLabel('Contact email').press('Enter')

      // THEN: one request left the page
      expect(referrals.count()).toBe(1)

      // WHEN: the answer arrives
      referrals.release()

      // THEN: the submit reads its own label again and the success toast shows
      await expectAtRest(submit, 'Send the referral')
      await expect(page.locator('[data-toast]', { hasText: 'Referral received' })).toBeVisible()
      expect(referrals.count()).toBe(1)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-023: a refused endpoint request gives the submit back with focus on it, then shows onError',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the referral page, whose endpoint refuses the referral
      await startServerWithSchema(referralApp)
      const refusal = await holdRequests(page, REFERRALS, {
        answer: { status: 409, body: { error: 'This client is already referred' } },
      })
      await page.goto('/refer')
      const submit = page.locator('#referral-form button[type="submit"]')
      await expect(submit).toBeEnabled()
      const toasts = await recordToasts(page)

      // WHEN: a partner sends it and the refusal comes back
      await page.getByLabel('Client company').fill('Atelier Dupont')
      await page.getByLabel('Contact email').fill('marie@atelier-dupont.example')
      await submit.click()
      await expectInFlight(submit, 'Sending…')
      refusal.release()

      // THEN: the submit is given back with the focus on it, and only onError showed
      await expectAtRest(submit, 'Send the referral')
      await expect(submit).toBeFocused()
      await expect(
        page.locator('[data-toast]', { hasText: 'The referral could not be sent' })
      ).toBeVisible()
      expect(await toasts()).toEqual(['The referral could not be sent'])
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-024: an endpoint form whose success reloads the page keeps its submit in flight until the page is drawn again in place',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the settings page, whose language form reloads the page once the
      // language is saved, with that save held open
      await startServerWithSchema(languageSettingsApp)
      const language = await holdRequests(page, '**/api/mock/language', {
        answer: { status: 200, body: {} },
      })
      await page.goto('/settings')
      const documentLoads = countDocumentLoads(page, '/settings')
      const pageReads = countPageReads(page, '/settings')
      const submit = page.locator(LANGUAGE_SUBMIT)
      await expect(submit).toBeEnabled()

      // WHEN: the reader saves a new language
      await page.getByLabel('Language').fill('fr')
      await submit.click()
      await expectInFlight(submit, 'Sending…')
      const released = await watchOwnControlRelease(page, LANGUAGE_SUBMIT)

      // WHEN: the save is answered
      language.release()

      // THEN: the page reads itself once and is drawn again in place, with no
      // document loaded, and shows the success toast
      await expect.poll(pageReads, { timeout: 10_000 }).toBe(1)
      await expect(page.locator('[data-toast]', { hasText: 'Language saved' })).toBeVisible()
      expect(documentLoads()).toBe(0)

      // AND: the submit drawn again is at rest, and the one in flight never came
      // back to rest before the page was drawn again
      await expectAtRest(submit, 'Save the language')
      expect(released()).toBe(false)
    }
  )
})

/** A settings page whose language form reloads the page once the language is saved. */
const languageSettingsApp = {
  name: 'language-settings-app',
  pages: [
    {
      name: 'settings',
      path: '/settings',
      meta: { lang: 'en-GB', title: 'Settings', description: 'Your settings' },
      components: [
        {
          type: 'form',
          props: { id: 'language-form' },
          endpoint: {
            url: '/api/mock/language',
            method: 'POST',
            submitLabel: 'Save the language',
            onSuccess: { type: 'toast', message: 'Language saved', reload: true },
          },
          fields: [{ field: 'language', control: 'text', label: 'Language' }],
        },
      ],
    },
  ],
} as const

const LANGUAGE_SUBMIT = '#language-form button[type="submit"]'

// ── What an endpoint form does once it is answered ──────────────────────────
//
// An endpoint form's success slot is the shared fetch slot, so it takes the same `navigate` every
// page action takes, and can read the body the endpoint returned through `$response.<field>`.

const CLIENTS_ENDPOINT = /\/api\/mock\/clients(\?|$)/

/** A "New client" page whose endpoint form opens the client the endpoint created. */
const newClientEndpointApp = {
  name: 'agency-crm',
  pages: [
    {
      id: 'new-client',
      name: 'new-client',
      path: '/clients/new',
      meta: { lang: 'en-GB', title: 'New client', description: 'Add a client' },
      components: [
        {
          type: 'form',
          props: { id: 'new-client-form' },
          endpoint: {
            url: '/api/mock/clients',
            method: 'POST',
            submitLabel: 'Create the client',
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Client created',
              navigate: '/clients/$response.id',
            },
            onError: {
              type: 'toast',
              variant: 'destructive',
              message: 'The client could not be created',
            },
          },
          fields: [{ field: 'company', control: 'text', label: 'Company' }],
        },
      ],
    },
    {
      id: 'client',
      name: 'client',
      path: '/clients/:id',
      meta: { lang: 'en-GB', title: 'Client', description: 'One client' },
      components: [{ type: 'text', element: 'h1', content: 'Client file' }],
    },
  ],
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT: once the endpoint has answered', () => {
  test(
    'APP-PAGES-FORM-ENDPOINT-025: an endpoint form whose onSuccess.navigate reads $response goes to the address built from the body the endpoint returned, and a refused request stays on the form',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the New client page, whose endpoint answers with the created client's id
      await startServerWithSchema(newClientEndpointApp)
      await page.route(CLIENTS_ENDPOINT, (route) =>
        route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ id: 'cl_812', company: 'Atelier Moreau' }),
        })
      )
      await page.goto('/clients/new')

      // WHEN: the visitor creates the client
      await page.getByRole('textbox', { name: 'Company' }).fill('Atelier Moreau')
      await page.getByRole('button', { name: 'Create the client' }).click()

      // THEN: the success is confirmed, then the browser goes to the client the
      // endpoint created, its id read from the body
      await expect(page.locator('[data-toast]', { hasText: 'Client created' })).toBeVisible()
      await expect(page).toHaveURL('/clients/cl_812')
      await expect(page.getByRole('heading', { name: 'Client file' })).toBeVisible()

      // GIVEN: the same page, whose endpoint now refuses
      await page.unroute(CLIENTS_ENDPOINT)
      await page.route(CLIENTS_ENDPOINT, (route) =>
        route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'This company is already a client' }),
        })
      )
      await page.goto('/clients/new')

      // WHEN: the visitor sends it again
      await page.getByRole('textbox', { name: 'Company' }).fill('Atelier Moreau')
      await page.getByRole('button', { name: 'Create the client' }).click()

      // THEN: the refusal is shown and the visitor stays on the form, values kept
      await expect(
        page.locator('[data-toast]', { hasText: 'The client could not be created' })
      ).toBeVisible()
      await expect(page).toHaveURL('/clients/new')
      await expect(page.getByRole('textbox', { name: 'Company' })).toHaveValue('Atelier Moreau')
    }
  )
})

// ── A form that sends as its control changes (`submitOn: change`) ───────────
//
// A settings page is a column of one-control forms, and a Save button under a
// switch asks the reader to confirm a choice they already made by flipping it.
// `endpoint.submitOn: 'change'` makes the change the commit: no submit button is
// drawn, a switch / select sends at once, a typed control once typing pauses.
//
// TIME IS CONTROLLED, NOT WAITED ON. Every criterion below that separates "at
// once" from "once typing pauses" runs on Playwright's fake clock, paused after
// the page has loaded. A switch must send with the clock still paused — no
// timer may stand between the change and the request — and a typed control must
// send nothing until the clock is moved on. A wall-clock threshold would turn
// both into a race with the machine's load.

const AUTOSAVE_PATTERN = /\/api\/mock\/autosave\//

/** A preferences page whose four rows each send as they change. */
const autosavePreferencesApp = {
  name: 'autosave-preferences-app',
  pages: [
    {
      id: 'preferences',
      name: 'preferences',
      path: '/preferences',
      meta: { lang: 'en-GB', title: 'Preferences', description: 'Your preferences' },
      components: [
        {
          type: 'form',
          props: { id: 'digest-form' },
          endpoint: {
            url: '/api/mock/autosave/digest',
            method: 'POST',
            submitOn: 'change',
            onSuccess: { type: 'toast', variant: 'success', message: 'Preference saved' },
            onError: {
              type: 'toast',
              variant: 'destructive',
              message: 'The preference could not be saved',
            },
          },
          fields: [
            {
              field: 'weeklyDigest',
              control: 'switch',
              label: 'Weekly digest',
              defaultValue: true,
            },
          ],
        },
        {
          type: 'form',
          props: { id: 'timezone-form' },
          endpoint: {
            url: '/api/mock/autosave/timezone',
            method: 'POST',
            submitOn: 'change',
            onSuccess: { type: 'toast', variant: 'success', message: 'Time zone saved' },
            onError: {
              type: 'toast',
              variant: 'destructive',
              message: 'The time zone could not be saved',
            },
          },
          fields: [
            {
              field: 'timezone',
              control: 'select',
              label: 'Time zone',
              defaultValue: 'Europe/Paris',
              options: [
                { value: 'Europe/Paris', label: 'Paris' },
                { value: 'Europe/London', label: 'London' },
                { value: 'America/New_York', label: 'New York' },
              ],
            },
          ],
        },
        {
          type: 'form',
          props: { id: 'signature-form' },
          endpoint: {
            url: '/api/mock/autosave/signature',
            method: 'POST',
            submitOn: 'change',
            onSuccess: { type: 'toast', variant: 'success', message: 'Signature saved' },
            onError: {
              type: 'toast',
              variant: 'destructive',
              message: 'The signature could not be saved',
            },
          },
          fields: [
            {
              field: 'signature',
              control: 'text',
              label: 'Email signature',
              required: true,
              defaultValue: 'Marie',
            },
            {
              field: 'team',
              control: 'text',
              label: 'Team',
              defaultValue: 'Support',
              hidden: true,
            },
          ],
        },
        {
          type: 'form',
          props: { id: 'language-form' },
          endpoint: {
            url: '/api/mock/autosave/language',
            method: 'POST',
            submitOn: 'change',
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Language saved',
              reload: true,
            },
          },
          fields: [
            {
              field: 'language',
              control: 'select',
              label: 'Language',
              defaultValue: 'en-GB',
              options: [
                { value: 'en-GB', label: 'English' },
                { value: 'fr-FR', label: 'Français' },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** Every POST body, from now on, sent to a URL matching `pattern`, in order. */
function postedBodies(page: Page, pattern: RegExp): () => readonly unknown[] {
  const bodies: unknown[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && pattern.test(request.url())) {
      bodies.push(request.postDataJSON())
    }
  })
  return () => bodies
}

/** Answer every autosave endpoint with success. */
async function acceptAutosaves(page: Page): Promise<void> {
  await page.route(AUTOSAVE_PATTERN, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  )
}

/**
 * Open the preferences page on a fake clock, and pause it once the page has
 * loaded and its script has wired the forms — from here no timer fires unless
 * the spec moves the clock on.
 */
async function openOnPausedClock(page: Page, path: string): Promise<void> {
  await page.clock.install()
  await page.goto(path)
  await page.clock.pauseAt(Date.now() + 1000)
}

/** A form that sends on change draws no button, and one with a submit draws its button. */
async function expectNoSubmitButton(form: Locator): Promise<void> {
  await expect(form).toBeVisible()
  await expect(form.getByRole('button')).toHaveCount(0)
  await expect(form.locator('button[type="submit"]:visible')).toHaveCount(0)
}

/** -030: the switch row sends the moment it is turned, with the clock still paused. */
async function expectSwitchSendsAtOnce(page: Page, digest: () => readonly unknown[]) {
  const form = page.locator('#digest-form')
  await expectNoSubmitButton(form)
  const toggle = form.getByRole('switch', { name: 'Weekly digest' })
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  // CONTROL: opening the page sent nothing
  expect(digest()).toEqual([])

  await toggle.click()
  await expect.poll(() => digest().length).toBe(1)
  expect(digest()[0]).toEqual({ weeklyDigest: false })
  await page.clock.resume()
  await expect(page.locator('[data-toast]', { hasText: 'Preference saved' })).toBeVisible()
  expect(digest()).toHaveLength(1)
}

/**
 * -031: the select row sends the option chosen at once — and only the option
 * chosen. Opening the list and moving the highlight through it are not
 * changes: a send on either would be a request carrying an option the reader
 * never took, and it would stand first in the list of bodies.
 */
async function expectSelectSendsAtOnce(page: Page, timezone: () => readonly unknown[]) {
  const form = page.locator('#timezone-form')
  await expectNoSubmitButton(form)
  const trigger = form.getByRole('combobox', { name: 'Time zone' })
  await expect(form.locator('select')).toHaveCount(0)
  await expectShows(trigger, 'Paris')

  // WHEN: the reader opens the list and moves the highlight down it
  await trigger.click()
  const listbox = page.getByRole('listbox')
  await expect(listbox.getByRole('option', { name: 'New York' })).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')

  // AND: takes London
  await listbox.getByRole('option', { name: 'London', exact: true }).click()

  // THEN: exactly one request left, carrying London
  await expect.poll(() => timezone().length).toBe(1)
  expect(timezone()).toEqual([{ timezone: 'Europe/London' }])
  await expectShows(trigger, 'London')
}

/**
 * -046: typing ahead on the closed trigger onto the option the row already
 * holds is no choice — no request, the value unchanged — while taking that
 * same option from the list is one, and sends once (the language row relies
 * on it). Every autosave request of the page is logged in order, and the
 * digest switch is turned right after the keystroke: a send from the
 * keystroke would stand ahead of the switch's. Counting the time zone's
 * requests alone cannot tell: once the keystroke had saved the option, the
 * list pick of that same option would send nothing, and the count would
 * still read one.
 */
async function expectTypeAheadOnHeldSendsNothing(
  page: Page,
  held: { readonly value: string; readonly label: string }
): Promise<void> {
  const sent: { readonly path: string; readonly body: unknown }[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && AUTOSAVE_PATTERN.test(request.url())) {
      sent.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() })
    }
  })
  const form = page.locator('#timezone-form')
  const trigger = form.getByRole('combobox', { name: 'Time zone' })
  const control = form.locator('input[name="timezone"]')
  await expectShows(trigger, held.label)

  // GIVEN: the reader has looked at the list once and dismissed it — which
  // sends nothing — so the closed trigger knows the options' labels
  await trigger.click()
  await expect(page.getByRole('listbox').getByRole('option', { name: 'New York' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(trigger).toBeFocused()

  // WHEN: the reader types the first letter of the held option on the closed
  // trigger, then turns the digest switch off
  await page.keyboard.press(held.label.charAt(0).toLowerCase())
  await page.getByRole('switch', { name: 'Weekly digest' }).click()

  // THEN: the switch's request is the first and only one — none for the
  // keystroke — and the row still holds the same option
  await expect.poll(() => sent.length).toBeGreaterThan(0)
  expect(sent).toEqual([{ path: '/api/mock/autosave/digest', body: { weeklyDigest: false } }])
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expectShows(trigger, held.label)
  await expect(control).toHaveValue(held.value)

  // WHEN: the reader takes that same option from the list
  await pickOption(trigger, held.label)

  // THEN: it is sent, exactly once
  await expect.poll(() => sent.length).toBe(2)
  expect(sent[1]).toEqual({ path: '/api/mock/autosave/timezone', body: { timezone: held.value } })
  await expectShows(trigger, held.label)
}

/** -031: a select whose success reloads the page reloads it and toasts on the new one. */
async function expectSelectReloadsAndToasts(page: Page) {
  const documentLoads = countDocumentLoads(page, '/preferences')
  const pageReads = countPageReads(page, '/preferences')
  await expectNoSubmitButton(page.locator('#language-form'))
  await pickOption(page.getByRole('combobox', { name: 'Language' }), 'Français')
  // Recomposed by the server and drawn in place, with no document loaded (DEC-1667)
  await expect.poll(pageReads, { timeout: 10_000 }).toBe(1)
  expect(documentLoads()).toBe(0)
  await expect(page.locator('[data-toast]', { hasText: 'Language saved' })).toBeVisible()
}

/** -032: a typed control waits for the pause, then sends once with the whole form. */
async function expectTypedControlSendsOncePaused(
  page: Page,
  signature: () => readonly unknown[]
): Promise<void> {
  const field = page.getByRole('textbox', { name: 'Email signature' })
  await expectNoSubmitButton(page.locator('#signature-form'))

  // WHEN: the reader types, keystroke by keystroke, with no time passing
  await field.clear()
  await field.pressSequentially('Marie Dubois, Support')
  // THEN: nothing has left — not one request per keystroke, not one per word
  expect(signature()).toEqual([])

  // WHEN: typing pauses
  await page.clock.runFor(2000)
  // THEN: exactly one request, carrying the whole form as it now reads
  await expect.poll(() => signature().length).toBe(1)
  expect(signature()[0]).toEqual({ signature: 'Marie Dubois, Support', team: 'Support' })

  // WHEN: the reader types again and presses Enter before any time passes
  await field.pressSequentially(' team')
  await field.press('Enter')
  // THEN: it leaves at once …
  await expect.poll(() => signature().length).toBe(2)
  expect(signature()[1]).toEqual({ signature: 'Marie Dubois, Support team', team: 'Support' })
  // … and the pause that was pending sends nothing more
  await page.clock.runFor(2000)
  expect(signature()).toHaveLength(2)

  // WHEN: the reader types and leaves the field before any time passes
  await field.pressSequentially('!')
  await field.press('Tab')
  // THEN: leaving sends it at once, and only once
  await expect.poll(() => signature().length).toBe(3)
  expect(signature()[2]).toEqual({ signature: 'Marie Dubois, Support team!', team: 'Support' })
  await page.clock.runFor(2000)
  expect(signature()).toHaveLength(3)
}

/** -036: a typed field whose rule is broken shows the reason and sends nothing. */
async function expectBrokenRuleSendsNothing(
  page: Page,
  signature: () => readonly unknown[]
): Promise<void> {
  const field = page.getByRole('textbox', { name: 'Email signature' })
  await field.clear()
  await field.press('Tab')
  await page.clock.runFor(2000)
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('#signature-form [data-field-error]')).toHaveText(
    'Email signature is required'
  )
  expect(signature()).toEqual([])
}

/** The signed-in reader whose saved preferences a switch opens on. */
const AUTOSAVE_READER = {
  email: 'autosave-reader@example.com',
  password: 'AutosaveReader123!',
  name: 'Autosave Reader',
}

/** One switch, opened on the caller's own saved preference, saved on change. */
const sessionAutosaveApp = {
  name: 'form-endpoint-session-autosave-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'alerts',
      name: 'alerts',
      path: '/alerts',
      meta: { lang: 'en-US', title: 'Alerts', description: 'Alert preferences' },
      components: [
        {
          type: 'form',
          props: { id: 'alerts-form' },
          endpoint: {
            url: '/api/auth/update-user',
            method: 'POST',
            responseEnvelope: 'better-auth',
            submitOn: 'change',
            onSuccess: { type: 'toast', variant: 'success', message: 'Alerts saved' },
          },
          fields: [
            {
              field: 'notifyAutomationAlerts',
              control: 'switch',
              label: 'Automation alerts',
              defaultValue: '$session.notifyAutomationAlerts',
            },
          ],
        },
        {
          // A Select the page fills from the same session: who reviews the
          // reader's changes by default, opening on the reader themself.
          type: 'form',
          props: { id: 'reviewer-form' },
          endpoint: {
            url: '/api/mock/autosave/reviewer',
            method: 'POST',
            submitOn: 'change',
            onSuccess: { type: 'toast', variant: 'success', message: 'Reviewer saved' },
          },
          fields: [
            {
              field: 'reviewer',
              control: 'select',
              label: 'Default reviewer',
              defaultValue: '$session.email',
              options: [
                { value: 'team-lead@example.com', label: 'Team lead' },
                { value: AUTOSAVE_READER.email, label: 'Me' },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const UPDATE_USER_PATTERN = /\/api\/auth\/update-user/

/** -035: the page's own session fill sends nothing; the reader's change sends once. */
async function expectSessionFillIsNotAChange(page: Page): Promise<void> {
  const updates = postedBodies(page, UPDATE_USER_PATTERN)
  const reviewers = postedBodies(page, /\/api\/mock\/autosave\/reviewer/)
  await page.clock.install()
  await page.goto('/alerts')
  const toggle = page.getByRole('switch', { name: 'Automation alerts' })
  // The fill has run: the switch opens on the reader's saved state (on), and
  // the reviewer Select on the reader themself
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expectShows(page.getByRole('combobox', { name: 'Default reviewer' }), 'Me')
  // THEN: and that fill, however long the page then sits, sent nothing from
  // either form
  await page.clock.runFor(5000)
  expect(updates()).toEqual([])
  expect(reviewers()).toEqual([])

  // WHEN: the reader turns it off
  await toggle.click()
  // THEN: that, and only that, is sent
  await expect.poll(() => updates().length).toBe(1)
  expect(updates()[0]).toEqual({ notifyAutomationAlerts: false })
}

/** A refusal that a held request answers with. */
const AUTOSAVE_REFUSAL = { status: 503, body: { error: 'Preferences are read-only for now' } }

/** -033: a refused change rolls a switch and a select back and leaves typed text alone. */
async function expectRefusalRestoresSwitchKeepsText(page: Page): Promise<void> {
  await page.route(AUTOSAVE_PATTERN, (route) =>
    route.fulfill({
      status: AUTOSAVE_REFUSAL.status,
      contentType: 'application/json',
      body: JSON.stringify(AUTOSAVE_REFUSAL.body),
    })
  )
  const toggle = page.getByRole('switch', { name: 'Weekly digest' })
  await expect(toggle).toHaveAttribute('aria-checked', 'true')

  // WHEN: the reader turns the switch off and the endpoint refuses
  await toggle.click()
  // THEN: the refusal is said, and the switch shows the state last saved
  await expect(
    page.locator('[data-toast]', { hasText: 'The preference could not be saved' })
  ).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(toggle).toBeChecked()

  // WHEN: the reader picks New York in the time zone Select and it is refused
  const zone = page.locator('#timezone-form').getByRole('combobox', { name: 'Time zone' })
  await expectShows(zone, 'Paris')
  const refused = page.waitForResponse((response) =>
    /\/api\/mock\/autosave\/timezone/.test(response.url())
  )
  await pickOption(zone, 'New York')
  await refused
  // THEN: the refusal is said, and the Select shows the option last saved —
  // on its trigger and in the value the next send would read
  await expect(
    page.locator('[data-toast]', { hasText: 'The time zone could not be saved' })
  ).toBeVisible()
  await expectShows(zone, 'Paris')
  await expect(page.locator('#timezone-form [name="timezone"]')).toHaveValue('Europe/Paris')

  // WHEN: the reader types a signature and leaves the field, refused too
  const field = page.getByRole('textbox', { name: 'Email signature' })
  await field.fill('Marie, on leave until Monday')
  await field.press('Tab')
  // THEN: the refusal is said, and what they typed is still there to correct
  await expect(
    page.locator('[data-toast]', { hasText: 'The signature could not be saved' })
  ).toBeVisible()
  await expect(field).toHaveValue('Marie, on leave until Monday')
}

/** -034: one request at a time; the changes made meanwhile leave once, latest values. */
async function expectChangesInFlightCoalesce(page: Page): Promise<void> {
  const digest = postedBodies(page, /\/api\/mock\/autosave\/digest/)
  const held = await holdRequests(page, '**/api/mock/autosave/digest', {
    answer: { status: 200, body: {} },
  })
  await page.goto('/preferences')
  const form = page.locator('#digest-form')
  const toggle = form.getByRole('switch', { name: 'Weekly digest' })
  await expect(toggle).toHaveAttribute('aria-checked', 'true')

  // WHEN: the reader turns it off — the request is held on its way
  await toggle.click()
  await expect.poll(() => held.count()).toBe(1)
  // THEN: the form says it is busy, and the switch is still the reader's
  await expect(form).toHaveAttribute('aria-busy', 'true')
  await expect(toggle).toBeEnabled()

  // WHEN: they turn it on, off and on again while the first is still open
  await toggle.click()
  await toggle.click()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  // THEN: nothing more has left
  expect(held.count()).toBe(1)

  // WHEN: the first answer arrives
  held.release()
  // THEN: exactly one more request leaves, carrying the state the switch shows
  // NOW (on) — the off-then-on in between is never sent
  await expect.poll(() => digest().length).toBe(2)
  expect(digest()).toEqual([{ weeklyDigest: false }, { weeklyDigest: true }])
  await expect(form).not.toHaveAttribute('aria-busy', 'true')
  expect(held.count()).toBe(2)
}

/** The keys a form that sends on change refuses, each with the fix it names. */
const AUTOSAVE_REFUSALS = [
  { submitLabel: 'Save' },
  { submitVariant: 'secondary' },
  { onSuccess: { type: 'toast', message: 'Saved', reset: true } },
] as const

/** A one-switch preferences app whose endpoint carries `extra` beside `submitOn: change`. */
const autosaveWith = (extra: Record<string, unknown>) => ({
  name: 'autosave-refusal-app',
  pages: [
    {
      id: 'preferences',
      name: 'preferences',
      path: '/preferences',
      meta: { lang: 'en-GB', title: 'Preferences', description: 'Your preferences' },
      components: [
        {
          type: 'form',
          endpoint: { url: '/api/mock/autosave/digest', submitOn: 'change' as const, ...extra },
          fields: [{ field: 'weeklyDigest', control: 'switch', label: 'Weekly digest' }],
        },
      ],
    },
  ],
})

// ── The password rule, and a wrong current password ─────────────────────────
//
// A field that SETS a password is the one the browser is told is a
// `new-password`. It states the app's rule under it, composed by the server;
// a `current-password` field states none. And a Better Auth refusal saying the
// current password is wrong marks that field, not only the toast.

const MOCK_CHANGE_PASSWORD = /\/api\/mock\/account\/change-password/

/** A security page on an app whose minimum is 10, with two password forms. */
const passwordRuleApp = {
  name: 'form-endpoint-password-rule-app',
  auth: { strategies: [{ type: 'emailAndPassword', minPasswordLength: 10 }] },
  pages: [
    {
      id: 'security',
      name: 'security',
      path: '/security',
      meta: { lang: 'en-GB', title: 'Security', description: 'Your password' },
      components: [
        {
          type: 'form',
          props: { id: 'change-password-form' },
          endpoint: {
            url: '/api/mock/account/change-password',
            method: 'POST',
            responseEnvelope: 'better-auth',
            submitLabel: 'Change password',
            onSuccess: { type: 'toast', variant: 'success', message: 'Password changed' },
            onError: {
              type: 'toast',
              variant: 'destructive',
              message: 'The password was not changed',
            },
          },
          fields: [
            {
              field: 'currentPassword',
              control: 'password',
              label: 'Current password',
              autocomplete: 'current-password',
            },
            {
              field: 'newPassword',
              control: 'password',
              label: 'New password',
              autocomplete: 'new-password',
              description: 'Use a phrase you do not use anywhere else.',
            },
          ],
        },
        {
          type: 'form',
          props: { id: 'vault-form' },
          endpoint: {
            url: '/api/mock/account/vault-password',
            method: 'POST',
            submitLabel: 'Set the vault password',
          },
          fields: [
            {
              field: 'vaultPassword',
              control: 'password',
              label: 'Vault password',
              autocomplete: 'new-password',
              minLength: 14,
            },
          ],
        },
      ],
    },
  ],
} as const

/** -038: the rule under a new-password field, after the author's own sentence. */
async function expectNewPasswordRule(page: Page): Promise<void> {
  // THEN: the new password states the app's minimum, after the author's sentence
  await expect(page.getByLabel('New password')).toHaveAccessibleDescription(
    /^Use a phrase you do not use anywhere else\.\s+At least 10 characters$/
  )
  // AND: a field asking for a longer minimum states its own, larger number
  await expect(page.getByLabel('Vault password')).toHaveAccessibleDescription(
    'At least 14 characters'
  )
  // AND: the current password asks for one the reader has — no rule
  await expect(page.getByLabel('Current password')).toHaveAccessibleDescription('')
  // AND: the sentence is composed by the server, in the served page
  const served = await (await page.request.get('/security')).text()
  expect(served).toContain('At least 10 characters')
}

/** Answer the change-password endpoint the way Better Auth refuses: 400 + `code`. */
async function refuseChangePassword(page: Page, code: string, message: string): Promise<void> {
  await page.unroute(MOCK_CHANGE_PASSWORD)
  await page.route(MOCK_CHANGE_PASSWORD, (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ code, message }),
    })
  )
}

/** -039: INVALID_PASSWORD marks the current-password field, PASSWORD_TOO_SHORT the new one; another code marks none. */
async function expectInvalidPasswordMarksCurrentField(page: Page): Promise<void> {
  const current = page.getByLabel('Current password')
  const next = page.getByLabel('New password')
  const submit = page.getByRole('button', { name: 'Change password' })

  // GIVEN: the endpoint refuses the current password, the way Better Auth does
  await refuseChangePassword(page, 'INVALID_PASSWORD', 'Invalid password')
  // WHEN: the reader sends a wrong current password
  await current.fill('not-my-password')
  await next.fill('a-brand-new-phrase')
  await submit.click()
  // THEN: the toast says it failed …
  await expect(
    page.locator('[data-toast]', { hasText: 'The password was not changed' })
  ).toBeVisible()
  // … and the field that was wrong says why, and has the focus
  await expect(current).toHaveAttribute('aria-invalid', 'true')
  await expect(current).toHaveAccessibleDescription(/The current password is incorrect/)
  await expect(current).toBeFocused()
  // CONTROL: the new password, which was fine, is not marked
  await expect(next).not.toHaveAttribute('aria-invalid', 'true')

  // GIVEN: the endpoint now refuses the NEW password as too short
  await refuseChangePassword(page, 'PASSWORD_TOO_SHORT', 'Password too short')
  // WHEN: the reader sends the right current password and a short new one
  await current.fill('my-current-password')
  await next.fill('short')
  const tooShort = page.waitForResponse((res) => MOCK_CHANGE_PASSWORD.test(res.url()))
  await submit.click()
  expect((await tooShort).status()).toBe(400)
  // THEN: the new password is marked with the rule, and has the focus; the
  // current password's mark from the last answer is gone
  await expect(next).toHaveAttribute('aria-invalid', 'true')
  await expect(next).toHaveAccessibleDescription(/At least 10 characters/)
  await expect(next).toBeFocused()
  await expect(current).not.toHaveAttribute('aria-invalid', 'true')

  // GIVEN: a refusal that is about no field
  await refuseChangePassword(page, 'SESSION_EXPIRED', 'Session expired')
  // WHEN: the reader sends again
  const refused = page.waitForResponse((res) => MOCK_CHANGE_PASSWORD.test(res.url()))
  await submit.click()
  expect((await refused).status()).toBe(400)
  // THEN: the submit is given back, and no field is marked — the last mark is
  // cleared and nothing replaces it
  await expect(submit).toBeEnabled()
  await expect(current).not.toHaveAttribute('aria-invalid', 'true')
  await expect(next).not.toHaveAttribute('aria-invalid', 'true')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT: a form that sends as it changes', () => {
  test(
    'APP-PAGES-FORM-ENDPOINT-030: an endpoint form that sends on change draws no submit button, and its switch sends the whole form at once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a preferences page whose rows send on change, the clock paused
      await startServerWithSchema(autosavePreferencesApp)
      await acceptAutosaves(page)
      const digest = postedBodies(page, /\/api\/mock\/autosave\/digest/)
      await openOnPausedClock(page, '/preferences')

      // WHEN: the reader turns the Weekly digest switch off
      // THEN: no button was drawn, the request left at once with the whole form,
      // and the success toast follows
      await expectSwitchSendsAtOnce(page, digest)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-031: a select on a form that sends on change sends at once, and one whose success reloads recomposes the page and toasts on it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the preferences page, the clock paused
      await startServerWithSchema(autosavePreferencesApp)
      await acceptAutosaves(page)
      const timezone = postedBodies(page, /\/api\/mock\/autosave\/timezone/)
      await openOnPausedClock(page, '/preferences')

      // WHEN: the reader picks London
      // THEN: it is sent at once, no time passing
      await expectSelectSendsAtOnce(page, timezone)

      // WHEN: the clock runs again and the reader picks Français in the
      // language row, whose success reloads the page
      // THEN: the page is recomposed and the toast shows on the new page
      await page.clock.resume()
      await expectSelectReloadsAndToasts(page)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-032: a typed control sends nothing while the reader types and once when typing pauses, and Enter or leaving the field sends at once, never twice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the preferences page, the clock paused
      await startServerWithSchema(autosavePreferencesApp)
      await acceptAutosaves(page)
      const signature = postedBodies(page, /\/api\/mock\/autosave\/signature/)
      await openOnPausedClock(page, '/preferences')

      // WHEN: the reader types, pauses, then presses Enter, then leaves the field
      // THEN: typing sends nothing, the pause sends once, Enter and Tab send at
      // once without a second request behind them
      await expectTypedControlSendsOncePaused(page, signature)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-033: a refused change says so, puts a switch or a select back to the state last saved, and leaves typed text to correct',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the preferences page, whose endpoints refuse every change
      await startServerWithSchema(autosavePreferencesApp)
      await page.goto('/preferences')

      // WHEN: the reader turns the switch off, picks another time zone, then
      // types a signature
      // THEN: each refusal is said; the switch returns to on, the Select to
      // Paris, the text stays
      await expectRefusalRestoresSwitchKeepsText(page)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-034: while a change is on its way the form is busy and usable, and the changes made meanwhile leave as one request with the latest values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the preferences page, the digest endpoint held at a gate
      await startServerWithSchema(autosavePreferencesApp)

      // WHEN: the reader flips the switch, then flips it three more times while
      // the first request is held
      // THEN: one request on its way, then exactly one follow-up, latest state
      await expectChangesInFlightCoalesce(page)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-035: a switch or a select the page fills from the caller’s own session sends nothing, and the reader’s own change then sends once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in reader whose automation alerts are on, and a switch
      // that opens on that saved state and sends on change
      await startServerWithSchema(sessionAutosaveApp)
      await createAuthenticatedUser(AUTOSAVE_READER)

      // WHEN: the page opens and fills the switch, then the reader turns it off
      // THEN: the fill sends nothing; turning it off sends exactly that
      await expectSessionFillIsNotAChange(page)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-036: on a form that sends on change, a typed field whose rule is broken shows the reason and sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the preferences page, the clock paused, the signature required
      await startServerWithSchema(autosavePreferencesApp)
      await acceptAutosaves(page)
      const signature = postedBodies(page, /\/api\/mock\/autosave\/signature/)
      await openOnPausedClock(page, '/preferences')

      // WHEN: the reader empties the signature and leaves the field
      // THEN: the reason is under the field and nothing was sent
      await expectBrokenRuleSendsNothing(page, signature)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-037: submitLabel, submitVariant or onSuccess.reset beside submitOn change is refused when the configuration is read, and the form without them boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: three forms that send on change, each with one key that does not
      // belong beside it — a button label, a button weight, a reset
      // WHEN: each configuration is read
      // THEN: each is refused, naming the mode and the fix
      for (const extra of AUTOSAVE_REFUSALS) {
        await expect(startServerWithSchema(autosaveWith(extra))).rejects.toThrow(
          /submitOn: 'change'/
        )
      }

      // AND: the same form without them boots
      await startServerWithSchema(autosaveWith({}))
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-046: typing ahead on a closed select onto the option it already holds sends nothing and keeps the value, while taking that option from the list sends once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the preferences page, whose time zone row holds Paris and sends
      // on change
      await startServerWithSchema(autosavePreferencesApp)
      await acceptAutosaves(page)
      await page.goto('/preferences')

      // WHEN: the reader focuses the closed trigger and types the first letter
      // of Paris, landing on the option already held
      // THEN: nothing is sent and the row still holds Paris; taking Paris from
      // the list then sends it exactly once
      await expectTypeAheadOnHeldSendsNothing(page, { value: 'Europe/Paris', label: 'Paris' })
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-038: a new-password field shows the app’s password rule after the author’s description, a larger field minimum raises it, and a current-password field shows none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app whose minimum is 10, and a security page with two forms
      await startServerWithSchema(passwordRuleApp)

      // WHEN: the reader opens it
      await page.goto('/security')

      // THEN: each new-password field states its rule; the current one none
      await expectNewPasswordRule(page)
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-039: a Better Auth INVALID_PASSWORD refusal marks the current-password field and PASSWORD_TOO_SHORT the new-password field, each taking the focus, and any other refusal marks no field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the security page
      await startServerWithSchema(passwordRuleApp)
      await page.goto('/security')

      // WHEN: the reader sends a wrong current password, then a too-short new
      // one, then meets a refusal that names no field
      // THEN: each password refusal marks its own field; the last marks none
      await expectInvalidPasswordMarksCurrentField(page)
    }
  )
})

/**
 * A settings form whose two text fields both default to the caller's own
 * session: the name and the email address.
 */
const sessionPrefillApp = {
  name: 'form-endpoint-session-prefill-race-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'account',
      name: 'account',
      path: '/account',
      meta: { lang: 'en-US', title: 'Account', description: 'Your account' },
      components: [
        {
          type: 'form',
          endpoint: { url: '/api/mock/account', method: 'POST', submitLabel: 'Save' },
          fields: [
            { field: 'name', control: 'text', label: 'Name', defaultValue: '$session.name' },
            { field: 'email', control: 'text', label: 'Email', defaultValue: '$session.email' },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT: a session default never overwrites what the reader typed', () => {
  test(
    'APP-PAGES-FORM-ENDPOINT-040: a $session.* default that arrives after the reader typed in its control leaves the typed text, and still fills a control the reader has not touched',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in reader on the settings form, whose session read is
      // held back — the slow answer that lets a fast reader type first
      await startServerWithSchema(sessionPrefillApp)
      await createAuthenticatedUser({
        email: 'ada.lovelace@example.com',
        password: 'AdaPass123!',
        name: 'Ada Lovelace',
      })
      const { promise: held, resolve: release } = Promise.withResolvers<void>()
      await page.route('**/api/auth/get-session**', async (route) => {
        await held
        await route.continue()
      })
      const sessionRead = page.waitForResponse((response) =>
        response.url().includes('/api/auth/get-session')
      )
      await page.goto('/account')
      const name = page.getByRole('textbox', { name: 'Name' })
      const email = page.getByRole('textbox', { name: 'Email' })
      await expect(name).toBeEditable()

      // WHEN: the reader types a new name before the session has answered,
      // and only then does the session answer
      await name.fill('Augusta Ada King')
      release()
      await sessionRead

      // THEN: the control she left alone fills from her session — the session
      // read did land, so what follows is not a fill that never ran
      await expect(email).toHaveValue('ada.lovelace@example.com')

      // AND: the control she typed in keeps what she typed
      await expect(name).toHaveValue('Augusta Ada King')
    }
  )
})

/**
 * An alerts form whose one switch opens on the caller's own saved preference
 * (`-041`). A new account's automation alerts are on.
 */
const sessionSwitchRaceApp = {
  name: 'form-endpoint-session-switch-race-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'alerts',
      name: 'alerts',
      path: '/alerts',
      meta: { lang: 'en-US', title: 'Alerts', description: 'Alert preferences' },
      components: [
        {
          type: 'form',
          endpoint: { url: '/api/mock/alerts', method: 'POST', submitLabel: 'Save' },
          fields: [
            {
              field: 'notifyAutomationAlerts',
              control: 'switch',
              label: 'Automation alerts',
              defaultValue: '$session.notifyAutomationAlerts',
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT: a session-bound switch waits for its value', () => {
  test(
    'APP-PAGES-FORM-ENDPOINT-041: a switch whose default is a $session.* reference cannot be turned until the session has answered, then opens on the saved value and turns normally',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in reader whose automation alerts are saved on, on the alerts form, whose
      // session read is held back: a fast reader could otherwise turn the switch off, and the late
      // fill turn it back on
      await startServerWithSchema(sessionSwitchRaceApp)
      await createAuthenticatedUser({
        email: 'grace.hopper@example.com',
        password: 'GracePass123!',
        name: 'Grace Hopper',
      })
      const { promise: held, resolve: release } = Promise.withResolvers<void>()
      await page.route('**/api/auth/get-session**', async (route) => {
        await held
        await route.continue()
      })
      const sessionRead = page.waitForResponse((response) =>
        response.url().includes('/api/auth/get-session')
      )
      await page.goto('/alerts')
      const alerts = page.getByRole('switch', { name: 'Automation alerts' })
      await expect(alerts).toBeVisible()

      // WHEN: the page is up but the session has not answered
      // THEN: the switch is inert — its value is not known yet, so it cannot be turned
      await expect(alerts).toBeDisabled()

      // WHEN: the session answers
      release()
      await sessionRead

      // THEN: the switch opens on the saved preference and takes input
      await expect(alerts).toHaveAttribute('aria-checked', 'true')
      await expect(alerts).toBeEnabled()

      // AND: the reader's own turn sticks
      await alerts.click()
      await expect(alerts).toHaveAttribute('aria-checked', 'false')
    }
  )
})

// ── A rating control on an endpoint form ─────────────────────
//
// An endpoint form draws `control: rating` as the same scale a table-bound form draws for a
// `rating` column, sized by the field's own `max`, and sends the rank as a number.

const FEEDBACK_ENDPOINT = /\/api\/mock\/feedback/

/** A session feedback form: a required score out of 5, and an optional one out of 10. */
const feedbackFormApp = {
  name: 'form-endpoint-rating-app',
  pages: [
    {
      id: 'feedback',
      name: 'feedback',
      path: '/feedback',
      meta: { lang: 'en-US', title: 'Feedback', description: 'Rate the workshop' },
      components: [
        {
          type: 'form',
          endpoint: { url: '/api/mock/feedback', method: 'POST', submitLabel: 'Send feedback' },
          fields: [
            { field: 'score', control: 'rating', label: 'Workshop', required: true },
            {
              field: 'venue',
              control: 'rating',
              label: 'Venue',
              max: 10,
              defaultValue: 7,
            },
            { field: 'comment', control: 'textarea', label: 'Comment' },
          ],
        },
      ],
    },
  ],
} as const

/** The feedback form with a `max` on a number field, which only a rating scale reads (`-044`). */
const maxOnNumberApp = {
  ...feedbackFormApp,
  name: 'form-endpoint-rating-max-refusal-app',
  pages: [
    {
      id: 'feedback',
      name: 'feedback',
      path: '/feedback',
      meta: { lang: 'en-US', title: 'Feedback', description: 'Rate the workshop' },
      components: [
        {
          type: 'form',
          endpoint: { url: '/api/mock/feedback', method: 'POST' },
          fields: [{ field: 'attendees', control: 'number', label: 'Attendees', max: 5 }],
        },
      ],
    },
  ],
} as const

const MAX_ON_NUMBER_REFUSAL =
  /max on field 'attendees' applies to a rating control only: set control: rating or drop max/

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT: a rating control on an endpoint form', () => {
  test(
    'APP-PAGES-FORM-ENDPOINT-042: a rating field draws a scale of `max` choices (5 when omitted), opens on its defaultValue, and sends the rank picked as a number',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the workshop feedback form, its endpoint answering
      await startServerWithSchema(feedbackFormApp)
      await page.route(FEEDBACK_ENDPOINT, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
      )
      await page.goto('/feedback')

      // THEN: each rating field is a scale named by its label — five ranks for
      // the workshop (no max declared), ten for the venue — and no text box
      const workshop = page.getByRole('radiogroup', { name: 'Workshop' })
      const venue = page.getByRole('radiogroup', { name: 'Venue' })
      await expect(workshop.getByRole('radio')).toHaveCount(5)
      await expect(venue.getByRole('radio')).toHaveCount(10)
      await expect(page.locator('input[type="rating"]')).toHaveCount(0)

      // AND: the venue opens on its default rank, the workshop on none
      await expect(venue.getByRole('radio', { name: '7 of 10' })).toBeChecked()
      await expect(workshop.getByRole('radio', { checked: true })).toHaveCount(0)

      // WHEN: the reader gives the workshop four out of five and sends
      await workshop.getByRole('radio', { name: '4 of 5' }).click()
      await page.getByLabel('Comment').fill('Clear and well paced.')
      const posted = page.waitForRequest(
        (request) => FEEDBACK_ENDPOINT.test(request.url()) && request.method() === 'POST'
      )
      await page.getByRole('button', { name: 'Send feedback' }).click()

      // THEN: each rank is sent as a number, never as text
      expect((await posted).postDataJSON()).toEqual({
        score: 4,
        venue: 7,
        comment: 'Clear and well paced.',
      })
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-043: a required rating with no rank picked stops the submit with a reason under the scale, and sends once a rank is picked',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the workshop feedback form, whose workshop score is required
      await startServerWithSchema(feedbackFormApp)
      await page.route(FEEDBACK_ENDPOINT, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
      )
      const sent = requestsTo(page, FEEDBACK_ENDPOINT)
      await page.goto('/feedback')
      const workshop = page.getByRole('radiogroup', { name: 'Workshop' })
      await expect(workshop).toBeVisible()

      // WHEN: the reader sends without rating the workshop
      await page.getByRole('button', { name: 'Send feedback' }).click()

      // THEN: the scale is marked invalid, its reason names it and is announced
      await expect(workshop).toHaveAttribute('aria-invalid', 'true')
      await expect(
        page.getByRole('alert').filter({ hasText: 'Workshop is required' })
      ).toBeVisible()

      // AND: nothing left for the endpoint
      expect(sent()).toEqual([])

      // WHEN: the reader picks a rank and sends again
      await workshop.getByRole('radio', { name: '5 of 5' }).click()
      const posted = page.waitForRequest(
        (request) => FEEDBACK_ENDPOINT.test(request.url()) && request.method() === 'POST'
      )
      await page.getByRole('button', { name: 'Send feedback' }).click()

      // THEN: the form sends the rank, and the reason is gone
      expect((await posted).postDataJSON()).toMatchObject({ score: 5 })
      await expect(workshop).not.toHaveAttribute('aria-invalid', 'true')
    }
  )

  test(
    'APP-PAGES-FORM-ENDPOINT-044: `max` beside a control other than rating is refused when the configuration is read, naming the field and the fix',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a number field given a `max`, which only sizes a rating scale
      // THEN: refused at config read, naming the field and both ways out
      await expect(startServerWithSchema(maxOnNumberApp)).rejects.toThrow(MAX_ON_NUMBER_REFUSAL)

      // AND (control): the same `max` on a rating field boots
      await startServerWithSchema(feedbackFormApp)
    }
  )
})

// ── A refusal that names the form's own fields (-045) ────────────────────────
//
// A refused answer whose body carries `errors: [{ field, message }]` naming
// controls of the form is drawn ON those controls — each marked invalid and
// described by an alert line holding its message, the first taking the focus —
// and the form's onError toast is not raised, because the field already says
// it and the toast would cover it. A refusal that names no control of the form
// keeps the onError toast.

const MOCK_SHORT_LINKS = /\/api\/mock\/short-links/

/** A campaign page whose form mints a short link and says so when it cannot. */
const shortLinkApp = {
  name: 'form-endpoint-field-refusal-app',
  pages: [
    {
      id: 'campaigns',
      name: 'campaigns',
      path: '/campaigns',
      meta: { lang: 'en-GB', title: 'Campaigns', description: 'Short links for campaigns' },
      components: [
        {
          type: 'form',
          props: { id: 'short-link-form' },
          endpoint: {
            url: '/api/mock/short-links',
            method: 'POST',
            submitLabel: 'Create link',
            onSuccess: { type: 'toast', variant: 'success', message: 'Link created' },
            onError: { type: 'toast', variant: 'destructive', message: 'The link was not created' },
          },
          fields: [
            { field: 'slug', control: 'text', label: 'Slug' },
            { field: 'destination', control: 'text', label: 'Destination' },
          ],
        },
      ],
    },
  ],
} as const

/** Answer the next short-link mint with `status` and `body`. */
async function refuseShortLink(page: Page, status: number, body: unknown): Promise<void> {
  await page.unroute(MOCK_SHORT_LINKS)
  await page.route(MOCK_SHORT_LINKS, (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  )
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT: a refusal naming a field is drawn on it', () => {
  test(
    'APP-PAGES-FORM-ENDPOINT-045: a refusal whose errors name controls of the form marks each one with its message and raises no onError toast, and a refusal naming none keeps the toast',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the campaign page, and an endpoint that refuses the slug as taken
      await startServerWithSchema(shortLinkApp)
      await page.goto('/campaigns')
      const slug = page.getByLabel('Slug')
      const destination = page.getByLabel('Destination')
      const submit = page.getByRole('button', { name: 'Create link' })
      await refuseShortLink(page, 409, {
        success: false,
        code: 'SLUG_TAKEN',
        message: "Link 'spring-sale' already exists.",
        errors: [{ field: 'slug', message: 'This slug is already taken. Choose another one.' }],
      })

      // WHEN: the marketer mints a link on a slug already in use
      await slug.fill('spring-sale')
      await destination.fill('https://shop.example/spring')
      const refused = page.waitForResponse((res) => MOCK_SHORT_LINKS.test(res.url()))
      await submit.click()
      expect((await refused).status()).toBe(409)

      // THEN: the slug says why, in an alert line under it, and takes the focus
      await expect(slug).toHaveAttribute('aria-invalid', 'true')
      await expect(slug).toHaveAccessibleDescription(
        'This slug is already taken. Choose another one.'
      )
      await expect(
        page
          .locator('#short-link-form')
          .getByRole('alert')
          .filter({ hasText: 'This slug is already taken. Choose another one.' })
      ).toBeVisible()
      await expect(slug).toBeFocused()

      // AND: no toast covers it, and the destination keeps what was typed, unmarked
      await expect(submit).toBeEnabled()
      await expect(page.locator('[data-toast]')).toHaveCount(0)
      await expect(destination).toHaveValue('https://shop.example/spring')
      await expect(destination).not.toHaveAttribute('aria-invalid', 'true')

      // GIVEN: a refusal whose errors name no control of this form
      await refuseShortLink(page, 409, {
        success: false,
        code: 'QUOTA_REACHED',
        message: 'This workspace holds its maximum of links.',
        errors: [{ field: 'workspace', message: 'This workspace holds its maximum of links.' }],
      })

      // WHEN: the marketer tries another slug
      await slug.fill('spring-sale-2026')
      const again = page.waitForResponse((res) => MOCK_SHORT_LINKS.test(res.url()))
      await submit.click()
      expect((await again).status()).toBe(409)

      // THEN: the onError toast says the link was not created, and no field is marked
      await expect(
        page.locator('[data-toast][data-variant="destructive"]', {
          hasText: 'The link was not created',
        })
      ).toBeVisible()
      await expect(slug).not.toHaveAttribute('aria-invalid', 'true')
      await expect(destination).not.toHaveAttribute('aria-invalid', 'true')
    }
  )
})
