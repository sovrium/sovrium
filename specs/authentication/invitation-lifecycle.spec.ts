/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for US-AUTH-INVITATION-LIFECYCLE — list / resend / revoke.
 *
 * Source story: docs/user-stories/as-developer/authentication/invitation-lifecycle.md
 * Decision: DEC-081 (docs/user-stories/decisions.md)
 *
 * An operator reads the outstanding invitations, sends one again, or takes one back.
 * Invitations live as rows in Better Auth's `verification` table with `identifier =
 * 'invitation:<token>'` and `value = <userId>`.
 *
 * Who may use these routes is US-AUTH-ADMIN-PLANE-ROLE-GUARD's (DEC-081: both
 * guards align on `isAdminEquivalent`, and a refused caller reads a 404).
 *
 * -007 holds that an invitation names an assignable role: `invite-user` is a
 * Sovrium-owned route, so `validateInviteInput` (`admin-invitation.ts`) checks
 * `isAssignableRole` itself and answers 400 naming the valid set, before any
 * user record or token is minted.
 *
 * An invitation is addressed by an opaque `id` (the `verification.id` uuid), never by its token.
 * The token is a bearer credential that only ever reaches the invitee's inbox, so a token-keyed
 * mutation route would be uncallable from the very list that must omit it — the two requirements
 * cannot both hold, and the security one wins. Holding an id lets an already-admin-tier caller
 * list, resend and revoke; it can never be exchanged for an accepted account. Full reasoning:
 * `src/domain/models/api/admin/invitations/lifecycle.ts`.
 *
 * The resend token policy (reuse vs rotate) is invisible to these specs by construction: they
 * assert that the link the invitee most recently received works.
 */

import { request as httpRequest } from 'node:http'
import { clickRowAction } from '@/specs/admin/_row-actions'
import { test, expect } from '@/specs/fixtures'
import type { MailpitEmail } from '@/specs/fixtures'
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Invite Admin' }

const inviteApp = {
  name: 'auth-invitation-lifecycle-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/**
 * The same app with a mailed sign-in link beside the password: every mailed road
 * an anonymous caller can start (a sign-in link, a password reset) is open, so
 * an invited account that is not accepted yet has somewhere to be refused.
 *
 * The link opens no account (`allowSignUp: false` on the strategy, the default
 * of a deployed app): the harness opens sign-up when a config leaves
 * `auth.allowSignUp` unset, which would mail a sign-up link to any unknown
 * address, a revoked invitee's included.
 */
const inviteWithMailedRoadsApp = {
  name: 'auth-invitation-mailed-roads-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink', allowSignUp: false }],
  },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/**
 * A team notebook: members write notes under their own name. An account here
 * may hold records of its own before anyone invites it.
 */
const notebookApp = {
  name: 'auth-invitation-notebook-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink', allowSignUp: false }],
  },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
} as const

/** The same app with sign-up open to everyone, by password and by mailed link. */
const inviteWithOpenSignUpApp = {
  name: 'auth-invitation-open-sign-up-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink', allowSignUp: true }],
  },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/**
 * An app that declares its own roles, so "which roles may an
 * invitation carry?" has a non-trivial answer.
 */
const customRolesInviteApp = {
  name: 'auth-invitation-lifecycle-custom-roles-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [
      { name: 'engineer', level: 80, description: 'Unrestricted operator.' },
      { name: 'customer-member', level: 20 },
    ],
    defaultRole: 'customer-member',
  },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/**
 * `assignableRoleNames(customRolesInviteApp)` spelled out: `BUILT_IN_ROLES` ∪
 * `ADMIN_TIER_ROLE_NAMES` ∪ the two declared roles, sorted. The invitation role
 * vocabulary must be this set — the same one `validateAssignableRole` already
 * enforces on `set-role`, and the same one the console picker must offer
 * (US-AUTH-ADMIN-PLANE-ROLE-GUARD AC-005).
 */
const ASSIGNABLE_ROLES = [
  'admin',
  'admin-editor',
  'admin-viewer',
  'customer-member',
  'engineer',
  'member',
  'operator',
  'viewer',
]

/**
 * The Mailpit surface these helpers need — narrowed so the fixture type stays internal.
 *
 * Only the testId-scoped half of the fixture, on purpose. Mailpit is ONE mailbox
 * shared by every worker, and every copy of a test in this file sends to the
 * same recipients: read with the unfiltered `waitForAnyEmail`, a fixed address
 * such as `keeper@example.com` returns the NEWEST message to it in the whole
 * mailbox — under parallel workers, often another test server's invitation,
 * whose token this server has never issued, so the accept that follows fails in
 * whichever step reads it first. Each address is therefore `mailpit.email(<local>)`
 * (unique to this test) and is read with `waitForEmail`, which only sees this
 * test's messages.
 */
type Mailbox = {
  email: (localPart: string) => string
  waitForEmail: (predicate: (email: MailpitEmail) => boolean) => Promise<MailpitEmail>
  searchMessages: (query: string) => Promise<MailpitEmail[]>
}

/**
 * The stored values a design-system Select offers, sorted, read from the list
 * it opens — which is left open for {@link takeValue}.
 */
async function openOfferedValues(trigger: Locator): Promise<readonly string[]> {
  await trigger.click()
  const options = trigger.page().getByRole('listbox').getByRole('option')
  await expect(options.first()).toBeVisible()
  const values = await options.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('data-value') ?? '')
  )
  return values.toSorted()
}

/** Take the option holding `value` from the open list. */
async function takeValue(page: Page, value: string): Promise<void> {
  await page.getByRole('listbox').locator(`[role="option"][data-value="${value}"]`).click()
}

/** Choose the option holding `value` in a design-system Select: open it, then take it. */
async function pickValue(trigger: Locator, value: string): Promise<void> {
  await trigger.click()
  await takeValue(trigger.page(), value)
}

/**
 * Open the console's invite dialog from the page already loaded, and wait until
 * it is on screen.
 *
 * "Invite" opens a DIALOG on the Users page (`interactions.click.modal`) rather
 * than navigating anywhere. The dialog is opened by its own hydrated
 * island, not by `/assets/client.js`, so it opens even while the client runtime
 * is blocked — which is what lets `-010` reach the form before the script that
 * sends it has run.
 */
async function openInviteDialog(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^(Invite|Inviter)$/ }).click()
  await expect(
    page.getByRole('dialog', { name: /Invite a teammate|Inviter un coéquipier/ })
  ).toBeVisible()
}

/**
 * Load the Users page on its invitations half — where the pending list the
 * dialog's `refetch` refreshes is on screen — then open its invite dialog.
 *
 * `goto` resolves on the document's `load` event, so `/assets/client.js` — whose
 * document-level delegate turns the endpoint form's submit into a JSON POST — has
 * run before the form is touched. A submit landing before it would be a native
 * submit of plain SSR markup (the race `-010` pins); waiting for `load` makes the
 * order structural.
 */
async function openInviteForm(page: Page): Promise<void> {
  await page.goto('/_admin/users?tab=invitations')
  await openInviteDialog(page)
}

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
 * The client runtime (`/assets/client.js` and its chunks), whose document-level
 * delegate is what sends the invite form. Aborting it models a browser that has
 * the console page but has not run that script yet — the window a slow
 * connection opens between the markup arriving and the form being wired. The
 * island bundle is left to load: the invite form lives in a hydrated dialog, so
 * an operator can only reach it once the island has run, and the race this
 * pins is a submit landing between the two.
 */
const PAGE_SCRIPT_PATTERN = /\/assets\/client[^/]*\.js(\?|$)/

/** Every request, from now on, whose URL contains `needle` — an address leaking into a URL. */
function requestsNaming(page: Page, needle: string): () => readonly string[] {
  const urls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes(needle)) urls.push(`${request.method()} ${request.url()}`)
  })
  return () => urls
}

/** The newest message delivered to `address`, among this test's own messages. */
function mailTo(mailpit: Mailbox, address: string, except?: string): Promise<MailpitEmail> {
  return mailpit.waitForEmail((m) => m.To.some((t) => t.Address === address) && m.ID !== except)
}

/** Pull the opaque invitation token out of an `/accept-invitation?token=…` link. */
function tokenFromInvitationEmail(email: MailpitEmail): string {
  const token = email.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]
  expect(token).toBeDefined()
  return token!
}

/**
 * Issue an invitation and return the token the invitee ACTUALLY receives.
 *
 * Two things this has to get right, neither of them guessable from the
 * endpoint's name:
 *
 * 1. `name` is REQUIRED. `validateInviteInput` (`admin-invitation.ts`) refuses a
 *    missing or blank name with 400 before any user record or token is minted,
 *    so an invite posting only `{ email, role }` creates NOTHING — and every
 *    downstream assertion in this file would then run against an empty store,
 *    failing for a reason unrelated to what it is testing.
 * 2. The token is NOT in the response. `invite-user` answers
 *    `{ user, invitationSent: true }` and withholds the token deliberately: it
 *    is a bearer credential, and the invitee's inbox is the only place it is
 *    allowed to land. Every green invitation spec therefore extracts it from the
 *    EMAIL (`specs/user-management/admin-user-management/invite-user.spec.ts`),
 *    which is the authoritative pattern this follows.
 *
 * Race-free by construction: the route AWAITS the e-mail send before responding,
 * so the message is already in Mailpit when this resolves. `email` must be a
 * `mailpit.email(...)` address (see `Mailbox`).
 */
async function inviteEmail(
  page: Page,
  mailpit: Mailbox,
  email: string,
  options: { role?: string; name?: string } = {}
): Promise<MailpitEmail> {
  const res = await page.request.post('/api/auth/admin/invite-user', {
    data: { email, name: options.name ?? 'Invited Person', role: options.role ?? 'member' },
  })
  expect(res.status()).toBe(200)
  return mailTo(mailpit, email)
}

/** `inviteEmail`, reduced to the token the invitee holds. */
async function invite(
  page: Page,
  mailpit: Mailbox,
  email: string,
  options: { role?: string; name?: string } = {}
): Promise<string> {
  return tokenFromInvitationEmail(await inviteEmail(page, mailpit, email, options))
}

/** Read the operator's pending-invitation list. */
async function listInvitations(page: Page): Promise<ReadonlyArray<Record<string, unknown>>> {
  const res = await page.request.get('/api/admin/invitations')
  const body = (await res.json()) as { items?: ReadonlyArray<Record<string, unknown>> }
  return body.items ?? []
}

/**
 * The opaque id of the outstanding invitation for `email` — the handle resend
 * and revoke take.
 *
 * Deliberately read back OUT of the list rather than captured at issue time:
 * the list is the operator's only enumeration surface, so an id it cannot supply
 * is an id no console could act on. Fetching it this way makes every mutation
 * below exercise the same path the console does.
 */
async function invitationIdFor(page: Page, email: string): Promise<string> {
  const row = (await listInvitations(page)).find((r) => r['email'] === email)
  expect(row, `no outstanding invitation listed for ${email}`).toBeDefined()
  return String(row?.['id'])
}

/**
 * `POST` a JSON `body` to `path` on the server `page` talks to, carrying the
 * signed-in session `page` holds and exactly the addressing `headers` given
 * (`host`, `x-forwarded-*`, `origin`). Sent with `node:http`, so the `Host`
 * reaches the server as written; the session's cookies and the user agent it
 * was created under are copied in, so the call is the same signed-in person.
 */
async function postAddressedAs(
  page: Page,
  path: string,
  headers: Readonly<Record<string, string>>,
  body: unknown
): Promise<number> {
  const target = new URL(path, (await page.request.get('/api/health')).url())
  const cookie = (await page.context().cookies(target.origin))
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ')
  const session = (await (await page.request.get('/api/auth/get-session')).json()) as {
    readonly session?: { readonly userAgent?: string | null }
  } | null
  const payload = JSON.stringify(body)
  return new Promise<number>((resolve, reject) => {
    const outgoing = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(payload)),
          'user-agent': session?.session?.userAgent ?? '',
          cookie,
          ...headers,
        },
      },
      (incoming) => {
        incoming.resume()
        resolve(incoming.statusCode ?? 0)
      }
    )
    outgoing.on('error', reject)
    outgoing.end(payload)
  })
}

/**
 * Assert that `link` opens on the server bound at `bound`: its port, on a
 * loopback name (the harness reaches the server as `127.0.0.1`, the server
 * names itself `localhost`; both are the same listener).
 */
function expectOpensOnBoundServer(link: string | undefined, bound: string): void {
  expect(link, 'the email carries an absolute accept link').toBeDefined()
  const opened = new URL(link ?? 'about:blank')
  expect(opened.protocol).toBe('http:')
  expect(opened.port).toBe(new URL(bound).port)
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(opened.hostname)
}

/** The absolute accept link an invitation email carries, or `undefined`. */
function acceptLinkIn(email: MailpitEmail): string | undefined {
  return email.Text.match(/https?:\/\/\S+\/accept-invitation\?token=[\w-]+/)?.[0]
}

/**
 * SQL that ages every outstanding invitation past its expiry, on either dialect.
 *
 * Two traps, both of which silently make the aging a no-op:
 *
 *   - the table is `auth.verification` on Postgres and `auth_verification` on
 *     SQLite (Better Auth tables live in a dedicated `auth` schema on PG, and
 *     SQLite has no schemas, so the prefix is flattened). A bare `verification`
 *     exists under NEITHER.
 *   - `expires_at` is `timestamptz` on Postgres but an INTEGER of epoch
 *     milliseconds on SQLite (`integer(..., { mode: 'timestamp_ms' })`), so an
 *     ISO string written there does not compare as a past date — it is coerced,
 *     and the row stays live. Epoch `0` is unambiguously past.
 */
function expireAllInvitationsSql(): string {
  const isSqlite =
    (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
  return isSqlite
    ? `UPDATE auth_verification SET expires_at = 0 WHERE identifier LIKE 'invitation:%'`
    : `UPDATE auth.verification SET expires_at = '2020-01-01T00:00:00Z' WHERE identifier LIKE 'invitation:%'`
}

/** Whether the run is on SQLite, where the auth tables are flattened and booleans are integers. */
function onSqlite(): boolean {
  return (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
}

/**
 * SQL that marks one invited account's address as confirmed: the exact trace a
 * mailed sign-in link left on an account that slipped in before its invitation
 * was accepted (following such a link confirms the address). It stands in for an
 * account that found another way in.
 */
function confirmAddressSql(email: string): string {
  return onSqlite()
    ? `UPDATE auth_user SET email_verified = 1 WHERE email = '${email}'`
    : `UPDATE auth."user" SET email_verified = true WHERE email = '${email}'`
}

/**
 * SQL that takes away an account's only way in, its password, and leaves its
 * address unconfirmed: what an account looks like once the one way it signed
 * in by is gone (a removed passkey, an unlinked provider).
 */
function removeOnlyWayInSql(email: string): readonly string[] {
  return onSqlite()
    ? [
        `DELETE FROM auth_account WHERE provider_id = 'credential' AND user_id = (SELECT id FROM auth_user WHERE email = '${email}')`,
        `UPDATE auth_user SET email_verified = 0 WHERE email = '${email}'`,
      ]
    : [
        `DELETE FROM auth.account WHERE provider_id = 'credential' AND user_id = (SELECT id FROM auth."user" WHERE email = '${email}')`,
        `UPDATE auth."user" SET email_verified = false WHERE email = '${email}'`,
      ]
}

/** SQL that bans one account, standing in for an administrator who can no longer sign in. */
function banAddressSql(email: string): string {
  return onSqlite()
    ? `UPDATE auth_user SET banned = 1 WHERE email = '${email}'`
    : `UPDATE auth."user" SET banned = true WHERE email = '${email}'`
}

/**
 * SQL that rewrites one invitation as a row written before an invitation
 * recorded whether it created its account: its value is the bare account id.
 */
function legacyInvitationValueSql(token: string, userId: string): string {
  return onSqlite()
    ? `UPDATE auth_verification SET value = '${userId}' WHERE identifier = 'invitation:${token}'`
    : `UPDATE auth.verification SET value = '${userId}' WHERE identifier = 'invitation:${token}'`
}

/** One `user.banned` entry of the trail, as `GET /api/admin/audit-log` answers it. */
interface BanEntry {
  readonly actor: { readonly id: string | null; readonly type: string }
  readonly resource: { readonly type: string; readonly id: string }
  readonly metadata?: Readonly<Record<string, unknown>>
}

/** Every `user.banned` entry of the trail, read by the administrator signed in on `page`. */
async function bansOnTrail(page: Page): Promise<readonly BanEntry[]> {
  const response = await page.request.get('/api/admin/audit-log?action=user.banned')
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { readonly items: BanEntry[] }).items
}

/** The id of the account the administrator's directory lists at `email`. */
async function accountIdOf(page: Page, email: string): Promise<string> {
  const body = (await (
    await page.request.get('/api/auth/admin/list-users', { params: { limit: '100' } })
  ).json()) as { users: ReadonlyArray<{ id: string; email: string }> }
  const id = body.users.find((user) => user.email === email)?.id
  expect(id, `an account is listed at ${email}`).toBeDefined()
  return id!
}

/**
 * The account at `email` is untouched: not banned, still holding `role`, and
 * the session `holder` opened still reads the app's data.
 */
async function expectAccountIntact(
  page: Page,
  holder: APIRequestContext,
  email: string,
  role: string
): Promise<void> {
  const body = (await (
    await page.request.get('/api/auth/admin/list-users', { params: { limit: '100' } })
  ).json()) as { users: ReadonlyArray<{ email: string; role?: string; banned?: boolean | null }> }
  const account = body.users.find((user) => user.email === email)
  expect(account?.banned ?? false).toBe(false)
  expect(account?.role).toBe(role)
  expect((await holder.get('/api/tables/contacts/records')).status()).toBe(200)
}

/** A browser with an empty cookie jar on this instance: somebody who holds nothing but a mailbox. */
async function stranger(browser: Browser, page: Page): Promise<APIRequestContext> {
  // The page may never have navigated (these criteria speak to the API), so the
  // instance's origin is read from a request the page's own context resolves.
  const origin = new URL((await page.request.get('/')).url()).origin
  const context = await browser.newContext({ baseURL: origin })
  return context.request
}

/**
 * Start the two mailed roads an anonymous caller can start for an address: a
 * sign-in link and a password reset. Both must answer 200 whatever the address,
 * so the answer never tells whether an account sits behind it.
 */
async function askMailedRoads(request: APIRequestContext, email: string): Promise<void> {
  const link = await request.post('/api/auth/sign-in/magic-link', {
    data: { email, callbackURL: '/' },
  })
  expect(link.status(), 'a sign-in link request answers alike for every address').toBe(200)
  const reset = await request.post('/api/auth/request-password-reset', { data: { email } })
  expect(reset.status(), 'a reset request answers alike for every address').toBe(200)
}

/**
 * Prove the mailed roads work on this instance, for an account that may use
 * them: its sign-in link arrives and opens a session. Without this control, an
 * invitee's empty mailbox below would pass just as well on an instance whose
 * mail never left.
 */
async function expectMailedRoadsOpenFor(
  request: APIRequestContext,
  mailpit: Mailbox,
  email: string
): Promise<void> {
  // The link asked for now, never one an earlier step already followed: mail
  // leaves after the answer, so the newest one in the box may still be the old.
  const earlier = new Set((await mailpit.searchMessages(`to:${email}`)).map((m) => m.ID))
  await askMailedRoads(request, email)
  const link = await mailpit.waitForEmail(
    (m) => m.To.some((t) => t.Address === email) && isSignInLinkMail(m) && !earlier.has(m.ID)
  )
  await followMagicLink(request, link)
  const session = (await (await request.get('/api/auth/get-session')).json()) as {
    user?: { email?: string }
  } | null
  expect(session?.user?.email, 'the control is signed in by its link').toBe(email)
}

/**
 * The invitee's address received nothing but its invitations: no sign-in link,
 * no reset link. Read after the control's own link has arrived, so a mail sent to
 * the invitee in the same breath would already be there.
 */
async function expectOnlyInvitationsMailed(
  mailpit: Mailbox,
  email: string,
  invitations: number
): Promise<void> {
  const received = await mailpit.searchMessages(`to:${email}`)
  expect(
    received.map((m) => m.Subject),
    'the invitee was mailed nothing but its invitations'
  ).toHaveLength(invitations)
}

/**
 * Whether a listed message is a mailed sign-in link, read off its subject: the
 * mailbox list carries no body, so the body is fetched only once one matched.
 */
function isSignInLinkMail(message: MailpitEmail): boolean {
  return /^sign in/i.test(message.Subject)
}

/** The token of a mailed sign-in link, or `undefined` when the message carries none. */
function magicLinkToken(message: MailpitEmail): string | undefined {
  const body = `${message.HTML ?? ''}\n${message.Text ?? ''}`
  return body.match(/magic-link\/verify\?token=([^"&\s<]+)/)?.[1]
}

/**
 * Follow a mailed sign-in link the way its recipient would, from this context.
 * The session cookie comes with the link's own answer, so its redirect is not
 * followed: without `BASE_URL` it points at the address the server was
 * configured with before it bound, which no request can reach.
 */
async function followMagicLink(request: APIRequestContext, message: MailpitEmail): Promise<void> {
  await request.get(`/api/auth/magic-link/verify?token=${magicLinkToken(message)}`, {
    maxRedirects: 0,
  })
}

/** The request context holds no session. */
async function expectSignedOut(request: APIRequestContext): Promise<void> {
  const body = (await (await request.get('/api/auth/get-session')).json()) as {
    user?: unknown
  } | null
  expect(body?.user ?? null).toBeNull()
}

/** The accounts the administrator's directory lists, by address. */
async function listedAddresses(page: Page): Promise<readonly string[]> {
  const res = await page.request.get('/api/auth/admin/list-users', {
    params: { limit: '100' },
  })
  expect(res.status()).toBe(200)
  const body = (await res.json()) as { users: ReadonlyArray<{ email: string }> }
  return body.users.map((user) => user.email)
}

test.describe('US-AUTH-INVITATION-LIFECYCLE: an operator can see, resend, and revoke pending invitations', () => {
  test(
    'API-AUTH-INVITE-LIFECYCLE-001: GET /api/admin/invitations lists a pending invitation with email, role, issuer, issued-at and expiry — and never the token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, mailpit }) => {
      // GIVEN: an admin who has invited someone
      await startServerWithSchema(inviteApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const newcomer = mailpit.email('newcomer')
      await invite(page, mailpit, newcomer)

      // WHEN: the operator asks what is outstanding
      const list = await page.request.get('/api/admin/invitations')
      expect(list.status()).toBe(200)
      const body = (await list.json()) as {
        items: ReadonlyArray<Record<string, unknown>>
      }

      // THEN: the invitation is there, described well enough to act on
      expect(body.items).toHaveLength(1)
      const row = body.items[0] ?? {}
      expect(row['email']).toBe(newcomer)
      expect(row['role']).toBe('member')
      expect(row['invitedBy']).toBe(ADMIN.email)
      expect(typeof row['expiresAt']).toBe('string')
      expect(typeof row['createdAt']).toBe('string')

      // AND: the token is NOT in the payload. This list is an operator surface —
      // a token in it becomes a credential in a log, a screenshot and a browser
      // history entry. Asserted on the serialized body so a token cannot ride
      // along under a differently-named key.
      expect(JSON.stringify(body)).not.toContain('invitation:')
      expect(row['token']).toBeUndefined()

      // AND: the row carries the opaque `id` that resend and revoke take. This
      // list is the operator's ONLY enumeration surface, so a row it cannot
      // address is a row no console could act on — which is exactly why the
      // mutation routes are keyed by this id and not by the token the assertion
      // above just forbade.
      expect(typeof row['id']).toBe('string')
      expect(String(row['id'] ?? '').length).toBeGreaterThan(0)
    }
  )

  test(
    'API-AUTH-INVITE-LIFECYCLE-002: an accepted invitation leaves the pending list',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, mailpit }) => {
      // GIVEN: an admin with one outstanding invitation
      await startServerWithSchema(inviteApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const token = await invite(page, mailpit, mailpit.email('accept-consumes'))

      // Positive control: it IS listed before acceptance, so the emptiness below
      // proves consumption rather than a list that never worked.
      const before = (await (await page.request.get('/api/admin/invitations')).json()) as {
        items: ReadonlyArray<unknown>
      }
      expect(before.items).toHaveLength(1)

      // WHEN: the invitee accepts
      await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token, password: 'NewcomerPass123!', name: 'Newcomer' },
      })

      // Accept SIGNS THE INVITEE IN — it forwards Better Auth's `Set-Cookie` so
      // the newcomer lands authenticated (`buildPostAcceptResponse`). That
      // replaces the admin's session on this request context, so the admin has
      // to be re-authenticated before reading an admin surface again; otherwise
      // the read below 404s as the newcomer and "empty list" would be indistinguishable
      // from "not allowed to see the list". The REGRESSION spec does the same.
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THEN: the pending list is empty — accept consumes the single-use row
      const after = (await (await page.request.get('/api/admin/invitations')).json()) as {
        items: ReadonlyArray<unknown>
      }
      expect(after.items).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-INVITE-LIFECYCLE-003: an expired invitation is listed AS expired, not silently omitted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, mailpit, executeQuery }) => {
      // GIVEN: an invitation whose expiry has passed (aged directly in the store,
      // since the TTL is measured in days)
      await startServerWithSchema(inviteApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await invite(page, mailpit, mailpit.email('stale-listed'))
      await executeQuery(expireAllInvitationsSql())

      // WHEN: the operator reads the list
      const body = (await (await page.request.get('/api/admin/invitations')).json()) as {
        items: ReadonlyArray<Record<string, unknown>>
      }

      // THEN: it is still shown, marked expired. "It expired" and "it was never
      // sent" are different operator problems with different next actions, and a
      // list that omits expired rows collapses them into one.
      expect(body.items).toHaveLength(1)
      expect(body.items[0]?.['status']).toBe('expired')
    }
  )

  test(
    'API-AUTH-INVITE-LIFECYCLE-004: POST /api/admin/invitations/:id/resend re-issues delivery and the invitation stays acceptable',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, mailpit }) => {
      // GIVEN: an invitation that (as far as the operator knows) never arrived
      await startServerWithSchema(inviteApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const target = mailpit.email('resend-target')
      const original = await inviteEmail(page, mailpit, target)
      const id = await invitationIdFor(page, target)

      // WHEN: the operator resends it, addressing it the only way the console
      // can — by the opaque id the list gave them
      const resend = await page.request.post(`/api/admin/invitations/${id}/resend`)
      expect(resend.ok()).toBe(true)

      // THEN: exactly ONE invitation is still outstanding for that address — a
      // resend must not fan out into duplicate standing grants…
      const items = await listInvitations(page)
      expect(items.filter((r) => r['email'] === target)).toHaveLength(1)

      // …and the resend hands back no token: it is a bearer credential, and an
      // operator-facing response is a log line and a browser history entry. Same
      // rule that keeps it out of the list.
      expect(JSON.stringify(await resend.json())).not.toContain('invitation:')

      // …and the invitation the invitee now holds is genuinely acceptable. This
      // is the behavioural half: a resend that leaves an unusable link is the
      // failure being guarded against. Read from the RESENT e-mail (any message
      // but the original) rather than a response body, so the assertion holds
      // whichever way DEC-081 settles reuse vs rotation of the token — the spec
      // never has to know.
      const delivered = tokenFromInvitationEmail(await mailTo(mailpit, target, original.ID))
      const accept = await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token: delivered, password: 'NewcomerPass123!', name: 'Newcomer' },
      })
      expect(accept.ok()).toBe(true)
    }
  )

  test(
    'API-AUTH-INVITE-LIFECYCLE-005: DELETE /api/admin/invitations/:id revokes it and a subsequent accept is refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, mailpit }) => {
      // GIVEN: an invitation sent to the wrong address
      await startServerWithSchema(inviteApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const wrongAddress = mailpit.email('wrong-address')
      const token = await invite(page, mailpit, wrongAddress)
      const id = await invitationIdFor(page, wrongAddress)

      // WHEN: the operator takes it back
      const revoke = await page.request.delete(`/api/admin/invitations/${id}`)
      expect(revoke.ok()).toBe(true)

      // THEN: it is gone from the list…
      expect(await listInvitations(page)).toHaveLength(0)

      // …and the link is INERT. Disappearing from an operator list while the
      // emailed link still works would make revoke cosmetic — an outstanding
      // standing grant the operator believes they cancelled.
      const accept = await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token, password: 'WrongPass123!', name: 'Wrong Person' },
      })
      expect(accept.ok()).toBe(false)
    }
  )

  test(
    'API-AUTH-INVITE-LIFECYCLE-006: a non-admin-tier caller receives 404 on all three endpoints',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, signUp, mailpit }) => {
      // GIVEN: a REAL outstanding invitation, and the id an operator would act on.
      //
      // This setup is what makes the test mean anything. A route that does not
      // exist answers 404 identically to one that is refusing an unauthorized
      // caller, so asserting 404 against a made-up id proves NOTHING — it passes
      // just as happily against a server with no invitation surface at all. The
      // admin's 200 below is the positive control that separates "denied" from
      // "absent", and the id is genuinely resolvable, so the member's 404 cannot
      // be explained away as "no such invitation".
      await startServerWithSchema(inviteApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const newcomer = mailpit.email('newcomer')
      await invite(page, mailpit, newcomer)
      expect((await page.request.get('/api/admin/invitations')).status()).toBe(200)
      const id = await invitationIdFor(page, newcomer)

      // WHEN: a plain member (no admin tier) reaches for the same surface
      await signUp({ email: 'member@example.com', password: 'MemberPass123!', name: 'Member' })

      // THEN: every invitation endpoint answers 404 — never 403, which would
      // confirm the surface exists (S1 anti-enumeration)
      expect((await page.request.get('/api/admin/invitations')).status()).toBe(404)
      expect((await page.request.post(`/api/admin/invitations/${id}/resend`)).status()).toBe(404)
      expect((await page.request.delete(`/api/admin/invitations/${id}`)).status()).toBe(404)

      // AND: the refusal was a REFUSAL, not a silent success reported as absent.
      // A DELETE that revoked the invitation and then answered 404 would satisfy
      // the assertion above while being the worst possible outcome.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(await listInvitations(page)).toHaveLength(1)

      // AND: the id the member was 404'd on is one the admin can genuinely act
      // on — closing the loop on "denied, not absent".
      expect((await page.request.delete(`/api/admin/invitations/${id}`)).ok()).toBe(true)
    }
  )

  test(
    'API-AUTH-INVITE-LIFECYCLE-007: an invitation may only carry a role the app knows — an unassignable role is refused before any token is minted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app that declares its own role vocabulary
      await startServerWithSchema(customRolesInviteApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Positive control: a role the app DOES declare is accepted, so the refusal
      // below cannot be "invitations are broken for this app".
      const good = await page.request.post('/api/auth/admin/invite-user', {
        data: {
          email: 'declared-role@example.com',
          name: 'Declared Role',
          role: 'customer-member',
        },
      })
      expect(good.ok()).toBe(true)

      // WHEN: an invitation names a role the app never declared
      const bad = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: 'typo-role@example.com', name: 'Typo Role', role: 'custmer-member' },
      })

      // THEN: refused with 400. `invite-user` is a Sovrium-owned Hono route, so
      // Better Auth's `before` hook — and therefore `validateAssignableRole` —
      // never runs on it, and the route enforces the
      // closed role vocabulary itself, through `isAssignableRole`: a typo is
      // refused rather than stored.
      expect(bad.status()).toBe(400)

      // AND: no invitation was minted for that address — a refusal that still
      // leaves a pending grant is not a refusal.
      const body = (await (await page.request.get('/api/admin/invitations')).json()) as {
        items: ReadonlyArray<Record<string, unknown>>
      }
      expect(body.items.filter((r) => r['email'] === 'typo-role@example.com')).toHaveLength(0)
    }
  )

  test(
    'API-AUTH-INVITE-LIFECYCLE-008: the operator invites from the console with a role picker offering exactly the app assignable roles, sees the invitation pending, and revoking it makes the emailed link inert',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, mailpit }) => {
      // GIVEN: an operator on the console's invitation surface
      await startServerWithSchema(customRolesInviteApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open the invite affordance
      await openInviteForm(page)

      // THEN: the role picker offers exactly `assignableRoleNames(app)` — the set
      // the write boundary accepts. A picker narrower than the boundary hides legitimate roles; a
      // wider one offers a value guaranteed to be refused by API-AUTH-INVITE-LIFECYCLE-007.
      const picker = page.getByRole('combobox', { name: /Role|Rôle/i })
      const offered = await openOfferedValues(picker)
      expect(offered).toEqual(ASSIGNABLE_ROLES)

      // WHEN: the operator invites a teammate into a role the app declares
      await takeValue(page, 'customer-member')
      const invitee = mailpit.email('console-invitee')
      await page.getByLabel(/Email/i).fill(invitee)
      await page.getByRole('button', { name: /Send invitation|Envoyer/i }).click()

      // THEN: the invitation is visible as pending, with the role it was issued
      // for — read by its label, as the directory shows it. An operator who
      // invites someone and hears nothing otherwise cannot tell whether it was
      // sent, expired, or already accepted.
      const pending = page.getByRole('row').filter({ hasText: invitee })
      await expect(pending).toHaveCount(1)
      await expect(pending).toContainText('Customer member')

      // AND: the emailed link is real. Captured now, BEFORE the revoke, so the
      // inertness asserted below is proved against a link that genuinely worked.
      const email = await mailTo(mailpit, invitee)
      const inviteUrl = email.Text.match(/\/accept-invitation\?token=[A-Za-z0-9_-]+/)?.[0]
      expect(inviteUrl).toBeDefined()

      // WHEN: the operator takes the invitation back from the console
      await clickRowAction(pending, 'Revoke')
      await page.getByRole('button', { name: /Revoke invitation|Révoquer l’invitation/i }).click()

      // THEN: it leaves the pending list …
      await expect(page.getByRole('row').filter({ hasText: invitee })).toHaveCount(0)

      // … AND the link the invitee holds no longer works. Asserted as an EFFECT
      // on the recipient's actual path — a revoke that only clears the operator's
      // list is cosmetic: an outstanding standing grant they believe they
      // cancelled. The account must not exist afterwards either.
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      await page.goto(inviteUrl!)
      await expect(page.getByRole('alert')).toBeVisible()
      const session = await page.request.get('/api/auth/get-session')
      expect((await session.json())?.user).toBeFalsy()
    }
  )

  // The link an invitee receives names this instance, whatever the inviter's
  // client claims. The link is never built from the request's `Origin` or `Referer`, whoever sent
  // them.
  test(
    'API-AUTH-INVITE-LIFECYCLE-009: the emailed invitation link names this instance, never the Origin or Referer the inviter sent',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, mailpit }) => {
      // GIVEN: an admin signed in to an instance with no BASE_URL
      await startServerWithSchema(inviteApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const own = new URL((await page.request.get('/')).url()).origin

      // AND: a script carrying the admin's session and a foreign Origin and Referer
      const cookie = (await page.context().cookies())
        .map(({ name, value }) => `${name}=${value}`)
        .join('; ')
      const forged = {
        cookie,
        origin: 'https://phish.example',
        referer: 'https://phish.example/welcome',
      }

      // WHEN: it invites a newcomer
      const newcomer = mailpit.email('newcomer')
      const issued = await page.request.post('/api/auth/admin/invite-user', {
        headers: forged,
        data: { email: newcomer, name: 'New Comer', role: 'member' },
      })
      expect(issued.status(), 'the scripted call is the admin, authenticated').toBe(200)

      // THEN: the emailed link opens on this instance, not on the claimed origin
      const first = await mailTo(mailpit, newcomer)
      const firstLink = first.Text.match(/https?:\/\/\S+\/accept-invitation\?token=[\w-]+/)?.[0]
      expect(firstLink, 'the email carries an absolute accept link').toBeDefined()
      expectOpensOnBoundServer(firstLink, own)
      expect(first.Text).not.toContain('phish.example')

      // AND WHEN: the same script resends it
      const id = await invitationIdFor(page, newcomer)
      const resent = await page.request.post(`/api/admin/invitations/${id}/resend`, {
        headers: forged,
      })
      expect(resent.ok()).toBe(true)

      // THEN: the resent link names this instance too
      const second = await mailTo(mailpit, newcomer, first.ID)
      expect(second.Text).not.toContain('phish.example')
      const secondLink = second.Text.match(/https?:\/\/\S+\/accept-invitation\?token=[\w-]+/)?.[0]
      expectOpensOnBoundServer(secondLink, own)
    }
  )

  // The link an invitee receives opens on the address the engine itself
  // answers on, the one every other mail of the engine names: the declared
  // BASE_URL, else the address the server is bound to. The host a request was
  // addressed to is text its sender writes, so it never chooses the link.
  test(
    'API-AUTH-INVITE-LIFECYCLE-023: with no BASE_URL, an invitation link, sent or resent, carries the address the server is bound to, whatever host the request that sent it was addressed to, behind a declared proxy or not',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, mailpit }) => {
      // GIVEN: an admin signed in to an instance with no BASE_URL and no proxy
      await startServerWithSchema(inviteApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const bound = new URL((await page.request.get('/api/health')).url()).origin

      // WHEN: she invites a newcomer through a request addressed to another
      // name of the machine
      const newcomer = mailpit.email('newcomer')
      const issued = await postAddressedAs(
        page,
        '/api/auth/admin/invite-user',
        { host: 'welcome.localhost', origin: 'http://welcome.localhost' },
        { email: newcomer, name: 'Léa Fontaine', role: 'member' }
      )
      expect(issued, 'the call is the admin, authenticated').toBe(200)

      // THEN: the emailed link opens on the address the server is bound to
      const first = await mailTo(mailpit, newcomer)
      expectOpensOnBoundServer(acceptLinkIn(first), bound)
      expect(first.Text).not.toContain('welcome.localhost')

      // WHEN: she resends it through a request addressed the same way
      const id = await invitationIdFor(page, newcomer)
      const resent = await postAddressedAs(
        page,
        `/api/admin/invitations/${id}/resend`,
        { host: 'welcome.localhost', origin: 'http://welcome.localhost' },
        {}
      )
      expect(resent).toBe(200)

      // THEN: the resent link opens on the bound address too
      const second = await mailTo(mailpit, newcomer, first.ID)
      expectOpensOnBoundServer(acceptLinkIn(second), bound)
      expect(second.Text).not.toContain('welcome.localhost')

      // GIVEN: the same instance behind one declared proxy, still with no BASE_URL
      await startServerWithSchema(inviteApp, {
        adminBootstrap: ADMIN,
        env: { TRUSTED_PROXY_HOPS: '1' },
        freshDatabase: true,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const boundBehindProxy = new URL((await page.request.get('/api/health')).url()).origin
      const forwarded = {
        'x-forwarded-host': 'team.example.org',
        'x-forwarded-proto': 'https',
        origin: 'https://team.example.org',
      }

      // WHEN: she invites a second newcomer through a request the proxy
      // forwarded for another public host
      const colleague = mailpit.email('colleague')
      expect(
        await postAddressedAs(page, '/api/auth/admin/invite-user', forwarded, {
          email: colleague,
          name: 'Malik Benali',
          role: 'member',
        })
      ).toBe(200)

      // THEN: the link opens on the bound address, never the forwarded host
      const third = await mailTo(mailpit, colleague)
      expectOpensOnBoundServer(acceptLinkIn(third), boundBehindProxy)
      expect(third.Text).not.toContain('team.example.org')

      // WHEN: she resends it the same way
      const colleagueId = await invitationIdFor(page, colleague)
      expect(
        await postAddressedAs(page, `/api/admin/invitations/${colleagueId}/resend`, forwarded, {})
      ).toBe(200)

      // THEN: the resent link opens on the bound address too
      const fourth = await mailTo(mailpit, colleague, third.ID)
      expectOpensOnBoundServer(acceptLinkIn(fourth), boundBehindProxy)
      expect(fourth.Text).not.toContain('team.example.org')
    }
  )

  // The console's invite form only sends through the page script.
  test(
    'API-AUTH-INVITE-LIFECYCLE-010: an invitation sent from the console before its scripts have run puts no address in the URL and invites nobody, and invites once they run',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, mailpit }) => {
      // GIVEN: an operator on the console's invitation surface, whose browser
      // has the page but has not run its scripts yet — a slow connection or a
      // blocked asset
      await startServerWithSchema(inviteApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const invitee = mailpit.email('early-invitee')
      const leaked = requestsNaming(page, invitee.split('@')[0]!)
      await page.route(PAGE_SCRIPT_PATTERN, (route) => route.abort())
      await page.goto('/_admin/users?tab=invitations')
      await openInviteDialog(page)

      const address = page.getByLabel(/Email/i)
      const send = page.getByRole('button', { name: /Send invitation|Envoyer/i })
      await address.fill(invitee)
      // (the role is left on the option the served page holds: whether the
      // Select can be opened before the scripts run is not what is asked here)

      // WHEN: they press "Send invitation"
      await pressAt(page, send)
      await settleAfterSubmit(page)

      // THEN: the address bar carries no invitee address — it would otherwise
      // sit in the browser history and in every server and proxy log
      expect(new URL(page.url()).searchParams.get('email')).toBeNull()

      // WHEN: they press Enter in the address box instead
      await address.press('Enter')
      await settleAfterSubmit(page)

      // THEN: still no address in the URL, and no request of any kind named it
      expect(new URL(page.url()).searchParams.get('email')).toBeNull()
      expect(leaked()).toEqual([])

      // AND: nobody was invited, and the form showed it could not be sent yet:
      // a POST form whose submit is disabled, instead of one that seemed to work
      expect((await listInvitations(page)).map((row) => row['email'])).not.toContain(invitee)
      await expect(page.locator('form').filter({ has: send })).toHaveAttribute('method', /^post$/i)
      await expect(send).toBeDisabled()

      // WHEN (control): the scripts arrive and the operator sends it again
      await page.unroute(PAGE_SCRIPT_PATTERN)
      await openInviteForm(page)
      await address.fill(invitee)
      await pickValue(page.getByRole('combobox', { name: /Role|Rôle/i }), 'member')
      await send.click()

      // THEN: the invitation is pending — the guard above is a wait, not a lock
      await expect(page.getByRole('row').filter({ hasText: invitee })).toHaveCount(1)
    }
  )

  // An invitation provisions the account the moment it is sent: the account
  // holds the invited role but no way in, and accepting the invitation is the
  // only way in until then. Taking the invitation back takes the access with it.
  test(
    'API-AUTH-INVITE-LIFECYCLE-011: an account whose invitation is not accepted yet cannot be signed in to by a mailed sign-in link or a password reset, and accepting the invitation still works',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, signUp, mailpit }) => {
      // GIVEN: an app offering a password and a mailed sign-in link, an admin
      // who invited somebody, and an ordinary account as the control
      await startServerWithSchema(inviteWithMailedRoadsApp, { adminBootstrap: ADMIN })
      const control = mailpit.email('control')
      await signUp({ email: control, password: 'ControlPass123!', name: 'Control' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const invitee = mailpit.email('not-yet-accepted')
      const token = await invite(page, mailpit, invitee, { role: 'member' })

      // WHEN: somebody holding only the invitee's mailbox asks for a sign-in
      // link and a password reset for that address
      const outsider = await stranger(browser, page)
      await askMailedRoads(outsider, invitee)

      // THEN: the same roads do work for an account that may use them…
      await expectMailedRoadsOpenFor(await stranger(browser, page), mailpit, control)

      // …but the invitee's mailbox received nothing beyond its invitation, and
      // no session was opened for it
      await expectOnlyInvitationsMailed(mailpit, invitee, 1)
      await expectSignedOut(outsider)

      // AND: the invitation itself is still the way in
      const accept = await outsider.post('/api/auth/admin/accept-invitation', {
        data: { token, password: 'InviteePass123!', name: 'Invitee' },
      })
      expect(accept.ok()).toBe(true)
      const session = (await (await outsider.get('/api/auth/get-session')).json()) as {
        user?: { email?: string; role?: string }
      } | null
      expect(session?.user?.email).toBe(invitee)
      expect(session?.user?.role).toBe('member')
    }
  )

  test(
    'API-AUTH-INVITE-LIFECYCLE-012: revoking or declining an invitation removes the account it provisioned, so its address has no account, no mailed road opens one, and it can be invited afresh',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, signUp, mailpit }) => {
      // GIVEN: two invitations, one sent to a wrong address and one the invitee
      // will turn down, and an ordinary account as the control
      await startServerWithSchema(inviteWithMailedRoadsApp, { adminBootstrap: ADMIN })
      const control = mailpit.email('control')
      await signUp({ email: control, password: 'ControlPass123!', name: 'Control' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const wrongAddress = mailpit.email('wrong-address')
      const turnedDown = mailpit.email('turned-down')
      await invite(page, mailpit, wrongAddress, { role: 'member' })
      const declinedToken = await invite(page, mailpit, turnedDown, { role: 'member' })

      // Positive control: both accounts exist while their invitations stand, so
      // their absence below proves removal rather than a list that never held them
      expect(await listedAddresses(page)).toEqual(
        expect.arrayContaining([wrongAddress, turnedDown])
      )

      // WHEN: the operator revokes the first, and the invitee declines the second
      const id = await invitationIdFor(page, wrongAddress)
      expect((await page.request.delete(`/api/admin/invitations/${id}`)).ok()).toBe(true)
      const outsider = await stranger(browser, page)
      const decline = await outsider.post('/api/auth/decline-invitation', {
        data: { token: declinedToken },
      })
      expect(decline.ok()).toBe(true)

      // THEN: neither address has an account any more: nothing holds the role
      // the invitation carried
      const listed = await listedAddresses(page)
      expect(listed).not.toContain(wrongAddress)
      expect(listed).not.toContain(turnedDown)

      // AND: a sign-in link or a reset for either address mails nothing and
      // opens no session, while the same roads still work for the control
      await askMailedRoads(outsider, wrongAddress)
      await askMailedRoads(outsider, turnedDown)
      await expectMailedRoadsOpenFor(await stranger(browser, page), mailpit, control)
      await expectOnlyInvitationsMailed(mailpit, wrongAddress, 1)
      await expectOnlyInvitationsMailed(mailpit, turnedDown, 1)
      await expectSignedOut(outsider)

      // AND: the corrected invitation can be sent again and accepted as usual
      const again = await invite(page, mailpit, wrongAddress, { role: 'viewer' })
      const accept = await outsider.post('/api/auth/admin/accept-invitation', {
        data: { token: again, password: 'RightPerson123!', name: 'Right Person' },
      })
      expect(accept.ok()).toBe(true)
      const session = (await (await outsider.get('/api/auth/get-session')).json()) as {
        user?: { role?: string }
      } | null
      expect(session?.user?.role).toBe('viewer')
    }
  )

  // An expired invitation must stay what -003 says it is, whatever other sign-in
  // tokens the instance has served in the meantime.
  test(
    'API-AUTH-INVITE-LIFECYCLE-013: an expired invitation stays listed as expired and its link answers 410 whatever else ran meanwhile, its account stays closed to every mailed road, and a resend makes it acceptable again',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, signUp, mailpit, executeQuery }) => {
      // GIVEN: an invitation past its expiry, and an ordinary account as the control
      await startServerWithSchema(inviteWithMailedRoadsApp, { adminBootstrap: ADMIN })
      const control = mailpit.email('control')
      await signUp({ email: control, password: 'ControlPass123!', name: 'Control' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const lapsed = mailpit.email('lapsed')
      const firstMail = await inviteEmail(page, mailpit, lapsed, { role: 'member' })
      const token = tokenFromInvitationEmail(firstMail)
      await executeQuery(expireAllInvitationsSql())

      // WHEN: the instance goes on serving other sign-in roads (a stale reset
      // link is tried), and the lapsed invitee's mailbox asks for a sign-in link
      // and a reset
      const outsider = await stranger(browser, page)
      const staleReset = await outsider.post('/api/auth/reset-password', {
        data: { token: 'no-such-reset-token', newPassword: 'Whatever123!' },
      })
      expect(staleReset.ok()).toBe(false)
      await askMailedRoads(outsider, lapsed)
      await expectMailedRoadsOpenFor(await stranger(browser, page), mailpit, control)

      // THEN: the operator still sees the invitation, marked expired
      const items = await listInvitations(page)
      const row = items.find((item) => item['email'] === lapsed)
      expect(row?.['status']).toBe('expired')

      // AND: the invitee's link says it expired, rather than that it never existed
      const accept = await outsider.post('/api/auth/admin/accept-invitation', {
        data: { token, password: 'LapsedPass123!', name: 'Lapsed' },
      })
      expect(accept.status()).toBe(410)

      // AND: nothing but the invitation was mailed, and no session opened
      await expectOnlyInvitationsMailed(mailpit, lapsed, 1)
      await expectSignedOut(outsider)

      // WHEN: the operator resends it
      const resend = await page.request.post(`/api/admin/invitations/${String(row?.['id'])}/resend`)
      expect(resend.ok()).toBe(true)

      // THEN: the link the invitee now holds accepts as usual
      const fresh = tokenFromInvitationEmail(await mailTo(mailpit, lapsed, firstMail.ID))
      const accepted = await outsider.post('/api/auth/admin/accept-invitation', {
        data: { token: fresh, password: 'LapsedPass123!', name: 'Lapsed' },
      })
      expect(accepted.ok()).toBe(true)
    }
  )

  test(
    'API-AUTH-INVITE-LIFECYCLE-014: revoking an invitation whose account already got in another way bans that account, ends every session it holds and refuses its next sign-in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, mailpit, executeQuery }) => {
      // GIVEN: an invitation whose account was signed in to before it was
      // accepted: its address is confirmed, as a mailed sign-in link leaves it,
      // and that link opened a session that reads the app's data
      await startServerWithSchema(inviteWithMailedRoadsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const slippedIn = mailpit.email('slipped-in')
      await inviteEmail(page, mailpit, slippedIn, { role: 'member' })
      await executeQuery(confirmAddressSql(slippedIn))
      const holder = await stranger(browser, page)
      await expectMailedRoadsOpenFor(holder, mailpit, slippedIn)
      expect((await holder.get('/api/tables/contacts/records')).status()).toBe(200)

      // WHEN: the operator revokes the invitation
      const id = await invitationIdFor(page, slippedIn)
      expect((await page.request.delete(`/api/admin/invitations/${id}`)).ok()).toBe(true)

      // THEN: the open session no longer reads anything
      expect((await holder.get('/api/tables/contacts/records')).status()).toBe(401)
      await expectSignedOut(holder)

      // AND: the account is kept, banned, so what it made stays attributable
      const users = (await (
        await page.request.get('/api/auth/admin/list-users', { params: { limit: '100' } })
      ).json()) as { users: ReadonlyArray<{ email: string; banned?: boolean | null }> }
      expect(users.users.find((user) => user.email === slippedIn)?.banned).toBe(true)

      // AND: a new sign-in link opens nothing
      const outsider = await stranger(browser, page)
      const earlier = new Set(
        (await mailpit.searchMessages(`to:${slippedIn}`)).map((message) => message.ID)
      )
      await outsider.post('/api/auth/sign-in/magic-link', {
        data: { email: slippedIn, callbackURL: '/' },
      })
      const fresh = (await mailpit.searchMessages(`to:${slippedIn}`)).filter(
        (message) => !earlier.has(message.ID) && isSignInLinkMail(message)
      )
      for (const listed of fresh) {
        await followMagicLink(outsider, await mailpit.waitForEmail((m) => m.ID === listed.ID))
      }
      await expectSignedOut(outsider)
    }
  )

  // Declining is the invitee's answer, given with the token alone. It ends the
  // invitation; it never closes an account that can already be signed in to.
  test(
    'API-AUTH-INVITE-LIFECYCLE-015: declining an invitation from its link, for an account that can already be signed in to, removes only the invitation: the account keeps its role and its open sessions, and can still sign in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, mailpit, executeQuery }) => {
      // GIVEN: an invitation whose account already has a way in and an open session
      await startServerWithSchema(inviteWithMailedRoadsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const settled = mailpit.email('settled')
      const token = await invite(page, mailpit, settled, { role: 'member' })
      await executeQuery(confirmAddressSql(settled))
      const holder = await stranger(browser, page)
      await expectMailedRoadsOpenFor(holder, mailpit, settled)

      // WHEN: somebody holding the invitation e-mail declines it
      const outsider = await stranger(browser, page)
      const decline = await outsider.post('/api/auth/decline-invitation', { data: { token } })
      expect(decline.ok()).toBe(true)

      // THEN: the invitation is gone from the operator's list
      expect((await listInvitations(page)).map((row) => row['email'])).not.toContain(settled)

      // AND: the account is untouched: not banned, same role, its session still reads
      await expectAccountIntact(page, holder, settled, 'member')

      // AND: it can still be signed in to
      await expectMailedRoadsOpenFor(await stranger(browser, page), mailpit, settled)
    }
  )

  test(
    'API-AUTH-INVITE-LIFECYCLE-016: declining through an expired invitation link, for an account that can already be signed in to, leaves the account untouched as well',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, mailpit, executeQuery }) => {
      // GIVEN: an old invitation e-mail, long expired, to an account that has a way in
      await startServerWithSchema(inviteWithMailedRoadsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const settled = mailpit.email('settled-expired')
      const token = await invite(page, mailpit, settled, { role: 'member' })
      await executeQuery(confirmAddressSql(settled))
      const holder = await stranger(browser, page)
      await expectMailedRoadsOpenFor(holder, mailpit, settled)
      await executeQuery(expireAllInvitationsSql())

      // WHEN: its decline link is followed
      const outsider = await stranger(browser, page)
      await outsider.post('/api/auth/decline-invitation', { data: { token } })

      // THEN: the account is untouched: not banned, same role, its session still reads
      await expectAccountIntact(page, holder, settled, 'member')
      await expectMailedRoadsOpenFor(await stranger(browser, page), mailpit, settled)
    }
  )

  test(
    'API-AUTH-INVITE-LIFECYCLE-017: revoking an invitation whose account is the last administrator able to sign in is refused with 409 and bans nobody',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, mailpit, executeQuery }) => {
      // GIVEN: an administrator whose own invitation was never accepted (she got
      // in another way), and who is now the only administrator able to sign in
      await startServerWithSchema(inviteWithMailedRoadsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const lastAdmin = mailpit.email('last-admin')
      await invite(page, mailpit, lastAdmin, { role: 'admin' })
      await executeQuery(confirmAddressSql(lastAdmin))
      const her = await stranger(browser, page)
      await expectMailedRoadsOpenFor(her, mailpit, lastAdmin)
      await executeQuery(banAddressSql(ADMIN.email))

      // WHEN: she revokes her own lingering invitation
      const id = String(
        (
          (await (await her.get('/api/admin/invitations')).json()) as {
            items: ReadonlyArray<Record<string, unknown>>
          }
        ).items.find((row) => row['email'] === lastAdmin)?.['id']
      )
      const revoke = await her.delete(`/api/admin/invitations/${id}`)

      // THEN: the revoke is refused as a conflict, and she is still in
      expect(revoke.status()).toBe(409)
      expect((await her.get('/api/admin/invitations')).status()).toBe(200)
      const session = (await (await her.get('/api/auth/get-session')).json()) as {
        user?: { email?: string; role?: string; banned?: boolean | null }
      } | null
      expect(session?.user?.email).toBe(lastAdmin)
      expect(session?.user?.role).toBe('admin')
      expect(session?.user?.banned ?? false).toBe(false)
    }
  )

  // With sign-up open to everyone, an address whose invitation was revoked is
  // an address like any other: it may sign up, and gets nothing the
  // invitation carried.
  test(
    'API-AUTH-INVITE-LIFECYCLE-018: with sign-up open, a revoked invitee who signs up gets a new account with the default role, not the invited role or the account the invitation provisioned',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, mailpit }) => {
      // GIVEN: an app open to sign-up, and an invitation as administrator taken back
      await startServerWithSchema(inviteWithOpenSignUpApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const revoked = mailpit.email('revoked-then-signed-up')
      await invite(page, mailpit, revoked, { role: 'admin' })
      const provisionedId = await accountIdOf(page, revoked)
      const id = await invitationIdFor(page, revoked)
      expect((await page.request.delete(`/api/admin/invitations/${id}`)).ok()).toBe(true)

      // WHEN: the address signs up through a mailed sign-in link
      const newcomer = await stranger(browser, page)
      await expectMailedRoadsOpenFor(newcomer, mailpit, revoked)

      // THEN: the session belongs to a new account with the app's default role
      const session = (await (await newcomer.get('/api/auth/get-session')).json()) as {
        user?: { id?: string; role?: string }
      } | null
      expect(session?.user?.id).toBeDefined()
      expect(session?.user?.id).not.toBe(provisionedId)
      expect(session?.user?.role).toBe('member')

      // AND: it does not reach what the invited role would have opened
      expect((await newcomer.get('/api/admin/invitations')).status()).toBe(404)
    }
  )

  // A sign-in link or code issued for an address before it was invited must
  // not become a way into the account the invitation then provisions.
  test(
    'API-AUTH-INVITE-LIFECYCLE-019: a sign-in link issued for an address before it was invited, followed once the invitation is pending, opens no session and leaves the address unconfirmed, and the invitation still accepts',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, mailpit }) => {
      // GIVEN: an app open to sign-up, where an address asked for a sign-in link
      // before any account existed for it
      await startServerWithSchema(inviteWithOpenSignUpApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const early = mailpit.email('early-link')
      const outsider = await stranger(browser, page)
      const asked = await outsider.post('/api/auth/sign-in/magic-link', {
        data: { email: early, callbackURL: '/' },
      })
      expect(asked.status()).toBe(200)
      const earlyLink = await mailpit.waitForEmail(
        (m) => m.To.some((t) => t.Address === early) && isSignInLinkMail(m)
      )

      // AND: the address is then invited, and the invitation is pending
      const token = await invite(page, mailpit, early, { role: 'admin' })

      // WHEN: the early link is followed
      await followMagicLink(outsider, earlyLink)

      // THEN: no session opened, and the address is still unconfirmed
      await expectSignedOut(outsider)
      const listed = (await (
        await page.request.get('/api/auth/admin/list-users', { params: { limit: '100' } })
      ).json()) as { users: ReadonlyArray<{ email: string; emailVerified?: boolean }> }
      expect(listed.users.find((user) => user.email === early)?.emailVerified).toBe(false)

      // AND: the invitation is still the way in
      const accept = await outsider.post('/api/auth/admin/accept-invitation', {
        data: { token, password: 'EarlyLinkPass123!', name: 'Early' },
      })
      expect(accept.ok()).toBe(true)
    }
  )

  // Only an account an invitation created is the invitation's to remove. An
  // account that was already there before it was invited outlives the
  // invitation, whoever takes it back and however old the link.
  test(
    'API-AUTH-INVITE-LIFECYCLE-020: an account that existed before it was invited survives a decline through the invitation link, live or expired, and a revoke, with its records: only the invitation goes',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, signUp, mailpit, executeQuery }) => {
      // GIVEN: Lina's account, made before anyone invited her, with a note of her
      // own, whose only way in (its password) has since gone
      await startServerWithSchema(notebookApp, { adminBootstrap: ADMIN })
      const lina = mailpit.email('lina')
      await signUp({ email: lina, password: 'LinaNotebook123!', name: 'Lina Haddad' })
      const wrote = await page.request.post('/api/tables/notes/records', {
        headers: { 'Content-Type': 'application/json' },
        data: { fields: { title: 'Field notes, March' } },
      })
      expect(wrote.ok()).toBe(true)
      for (const statement of removeOnlyWayInSql(lina)) await executeQuery(statement)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const linaId = await accountIdOf(page, lina)

      /** Lina is still listed under the same id, not banned, and her note is still there. */
      const expectLinaKept = async (): Promise<void> => {
        expect(await accountIdOf(page, lina)).toBe(linaId)
        const listed = (await (
          await page.request.get('/api/auth/admin/list-users', { params: { limit: '100' } })
        ).json()) as { users: ReadonlyArray<{ email: string; banned?: boolean | null }> }
        expect(listed.users.find((user) => user.email === lina)?.banned ?? false).toBe(false)
        const notes = (await (await page.request.get('/api/tables/notes/records')).json()) as {
          records: ReadonlyArray<{ fields: { title?: string } }>
        }
        expect(notes.records.map((record) => record.fields.title)).toContain('Field notes, March')
      }

      // WHEN: she is invited, and declines through the link
      const outsider = await stranger(browser, page)
      const first = await invite(page, mailpit, lina, { role: 'member' })
      expect(
        (await outsider.post('/api/auth/decline-invitation', { data: { token: first } })).ok()
      ).toBe(true)

      // THEN: only the invitation went
      expect((await listInvitations(page)).map((row) => row['email'])).not.toContain(lina)
      await expectLinaKept()

      // WHEN: she is invited again, the invitation expires, and its link is declined
      const second = await invite(page, mailpit, lina, { role: 'member' })
      await executeQuery(expireAllInvitationsSql())
      await outsider.post('/api/auth/decline-invitation', { data: { token: second } })

      // THEN: she is kept again
      await expectLinaKept()

      // WHEN: she is invited a third time, and the operator revokes it
      await invite(page, mailpit, lina, { role: 'member' })
      const id = await invitationIdFor(page, lina)
      expect((await page.request.delete(`/api/admin/invitations/${id}`)).ok()).toBe(true)

      // THEN: the invitation is gone, and Lina with her note is kept
      expect((await listInvitations(page)).map((row) => row['email'])).not.toContain(lina)
      await expectLinaKept()
    }
  )

  // DEC-1731 A1: a ban an invitation's withdrawal writes is on the audit trail,
  // as every other ban that stands is.
  test(
    'API-AUTH-INVITE-LIFECYCLE-021: revoking an invitation whose account already got in another way writes one "banned" entry on the audit trail, acted by the administrator, with no end and the cause "invitation_revoked"; a revoke that erases the account writes none',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, mailpit, executeQuery }) => {
      // GIVEN: two invitations: one whose account slipped in by a mailed
      // sign-in link before accepting, one whose account never got in
      await startServerWithSchema(inviteWithMailedRoadsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const adminId = await accountIdOf(page, ADMIN.email)
      const slippedIn = mailpit.email('slipped-in-audit')
      const neverIn = mailpit.email('never-in-audit')
      await inviteEmail(page, mailpit, slippedIn, { role: 'member' })
      await inviteEmail(page, mailpit, neverIn, { role: 'member' })
      await executeQuery(confirmAddressSql(slippedIn))
      const holder = await stranger(browser, page)
      await expectMailedRoadsOpenFor(holder, mailpit, slippedIn)
      const slippedInId = await accountIdOf(page, slippedIn)
      const neverInId = await accountIdOf(page, neverIn)

      // WHEN: the operator revokes both invitations
      for (const email of [slippedIn, neverIn]) {
        const id = await invitationIdFor(page, email)
        expect((await page.request.delete(`/api/admin/invitations/${id}`)).ok()).toBe(true)
      }

      // THEN: the account that got in is banned (the positive control)
      const users = (await (
        await page.request.get('/api/auth/admin/list-users', { params: { limit: '100' } })
      ).json()) as { users: ReadonlyArray<{ email: string; banned?: boolean | null }> }
      expect(users.users.find((user) => user.email === slippedIn)?.banned).toBe(true)

      // AND: its ban is on the trail, acted by the administrator, without end,
      // saying the revoke made it
      const bans = await bansOnTrail(page)
      const aboutSlippedIn = bans.filter((entry) => entry.resource.id === slippedInId)
      expect(aboutSlippedIn).toHaveLength(1)
      expect(aboutSlippedIn[0]!.resource.type).toBe('user')
      expect(aboutSlippedIn[0]!.actor).toMatchObject({ id: adminId, type: 'user' })
      expect(aboutSlippedIn[0]!.metadata).toMatchObject({
        expiresAt: null,
        cause: 'invitation_revoked',
      })

      // AND: the account the revoke erased was not banned, and has no such entry
      expect(bans.some((entry) => entry.resource.id === neverInId)).toBe(false)
    }
  )

  test(
    'API-AUTH-INVITE-LIFECYCLE-022: declining an invitation whose account the decline bans writes one "banned" entry on the audit trail, acted by that account, with no end and the cause "invitation_declined"',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, mailpit, executeQuery }) => {
      // GIVEN: an invitation written before an invitation recorded whether it
      // created its account, whose account has no way in: declining it bans
      // the account rather than erasing it
      await startServerWithSchema(inviteWithMailedRoadsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const invitee = mailpit.email('declined-audit')
      const token = await invite(page, mailpit, invitee, { role: 'member' })
      const inviteeId = await accountIdOf(page, invitee)
      await executeQuery(legacyInvitationValueSql(token, inviteeId))

      // WHEN: the invitee declines from her link, holding nothing but its token
      const outsider = await stranger(browser, page)
      const declined = await outsider.post('/api/auth/decline-invitation', { data: { token } })
      expect(declined.ok(), await declined.text()).toBe(true)

      // THEN: the account is banned (the positive control)
      const users = (await (
        await page.request.get('/api/auth/admin/list-users', { params: { limit: '100' } })
      ).json()) as { users: ReadonlyArray<{ email: string; banned?: boolean | null }> }
      expect(users.users.find((user) => user.email === invitee)?.banned).toBe(true)

      // AND: the ban is on the trail, acted by the account the link was for,
      // without end, saying the decline made it
      const bans = (await bansOnTrail(page)).filter((entry) => entry.resource.id === inviteeId)
      expect(bans).toHaveLength(1)
      expect(bans[0]!.actor).toMatchObject({ id: inviteeId, type: 'user' })
      expect(bans[0]!.metadata).toMatchObject({ expiresAt: null, cause: 'invitation_declined' })
    }
  )

  // ==========================================================================
  // REGRESSION — ONE workflow across the whole lifecycle.
  // ==========================================================================
  test(
    'API-AUTH-INVITE-LIFECYCLE-REGRESSION: an operator invites two people, lists both, resends one, revokes the other, accepts the resent one, and the list empties',
    { tag: ['@regression', '@domain:auth'] },
    async ({ startServerWithSchema, page, browser, signIn, signUp, executeQuery, mailpit }) => {
      test.setTimeout(180_000)

      // Tokens are the CREDENTIAL (what the invitee holds, read from their
      // e-mail); ids are the operator's HANDLE (what the list hands back and the
      // mutation routes take). Kept apart deliberately — the whole surface turns
      // on the two never being the same value.
      const tokens: Record<string, string> = {}
      const ids: Record<string, string> = {}
      const keeper = mailpit.email('keeper')
      const mistake = mailpit.email('mistake')
      const invitee = mailpit.email('console-invitee')
      // The message that carried keeper's FIRST link — the resend step waits for any other.
      let keeperFirstMessage = ''

      await test.step('API-AUTH-INVITE-LIFECYCLE-001: two invitations are listed with email/role/issuer/expiry and no token', async () => {
        await startServerWithSchema(inviteApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const keeperMail = await inviteEmail(page, mailpit, keeper)
        keeperFirstMessage = keeperMail.ID
        tokens['keeper'] = tokenFromInvitationEmail(keeperMail)
        tokens['mistake'] = await invite(page, mailpit, mistake)
        const items = await listInvitations(page)
        expect(items).toHaveLength(2)
        expect(items.map((r) => r['email']).sort()).toEqual([keeper, mistake].sort())
        expect(JSON.stringify({ items })).not.toContain('invitation:')
        ids['keeper'] = await invitationIdFor(page, keeper)
        ids['mistake'] = await invitationIdFor(page, mistake)
      })

      await test.step('API-AUTH-INVITE-LIFECYCLE-004: resending the kept invitation leaves exactly one outstanding for that address', async () => {
        const resend = await page.request.post(`/api/admin/invitations/${ids['keeper']}/resend`)
        expect(resend.ok()).toBe(true)
        const items = await listInvitations(page)
        expect(items.filter((r) => r['email'] === keeper)).toHaveLength(1)
        // Re-read the token the invitee now holds — from the RESENT message, not
        // the original — so the accept below works whichever way DEC-081 settles
        // reuse vs rotation.
        tokens['keeper'] = tokenFromInvitationEmail(
          await mailTo(mailpit, keeper, keeperFirstMessage)
        )
      })

      await test.step('API-AUTH-INVITE-LIFECYCLE-005: revoking the mistaken invitation removes it AND makes its link inert', async () => {
        expect((await page.request.delete(`/api/admin/invitations/${ids['mistake']}`)).ok()).toBe(
          true
        )
        const accept = await page.request.post('/api/auth/admin/accept-invitation', {
          data: { token: tokens['mistake'], password: 'WrongPass123!', name: 'Wrong Person' },
        })
        expect(accept.ok()).toBe(false)
      })

      await test.step('API-AUTH-INVITE-LIFECYCLE-002: accepting the resent invitation consumes it and empties the list', async () => {
        const accept = await page.request.post('/api/auth/admin/accept-invitation', {
          data: { token: tokens['keeper'], password: 'KeeperPass123!', name: 'Keeper' },
        })
        expect(accept.ok()).toBe(true)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect(await listInvitations(page)).toHaveLength(0)
      })

      await test.step('API-AUTH-INVITE-LIFECYCLE-003: a newly issued invitation aged past its expiry is listed AS expired', async () => {
        await invite(page, mailpit, mailpit.email('stale-listed'))
        await executeQuery(expireAllInvitationsSql())
        const items = await listInvitations(page)
        expect(items).toHaveLength(1)
        expect(items[0]?.['status']).toBe('expired')
        ids['stale'] = String(items[0]?.['id'])
      })

      await test.step('API-AUTH-INVITE-LIFECYCLE-006: a plain member is 404d on the whole lifecycle surface', async () => {
        // Addressed with the REAL id of the row the step above just listed: a
        // 404 on a made-up id is indistinguishable from a 404 on a route that
        // does not exist, and would pass against a server with no invitation
        // surface at all.
        await signUp({ email: 'member@example.com', password: 'MemberPass123!', name: 'Member' })
        expect((await page.request.get('/api/admin/invitations')).status()).toBe(404)
        expect((await page.request.delete(`/api/admin/invitations/${ids['stale']}`)).status()).toBe(
          404
        )
        // …and the refusal did not quietly succeed: the row is still there.
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect(await listInvitations(page)).toHaveLength(1)
      })

      await test.step('API-AUTH-INVITE-LIFECYCLE-007: on an app declaring its own roles, an invitation carrying an unassignable role is refused and mints nothing', async () => {
        await startServerWithSchema(customRolesInviteApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        expect(
          (
            await page.request.post('/api/auth/admin/invite-user', {
              data: {
                email: 'declared-role@example.com',
                name: 'Declared Role',
                role: 'customer-member',
              },
            })
          ).ok()
        ).toBe(true)
        expect(
          (
            await page.request.post('/api/auth/admin/invite-user', {
              data: { email: 'typo-role@example.com', name: 'Typo Role', role: 'custmer-member' },
            })
          ).status()
        ).toBe(400)
        const body = (await (await page.request.get('/api/admin/invitations')).json()) as {
          items: ReadonlyArray<Record<string, unknown>>
        }
        expect(body.items.filter((r) => r['email'] === 'typo-role@example.com')).toHaveLength(0)
      })

      await test.step('API-AUTH-INVITE-LIFECYCLE-008: the console invite picker offers exactly the assignable roles and a console revoke makes the emailed link inert', async () => {
        await openInviteForm(page)
        const picker = page.getByRole('combobox', { name: /Role|Rôle/i })
        const offered = await openOfferedValues(picker)
        expect(offered).toEqual(ASSIGNABLE_ROLES)

        await takeValue(page, 'customer-member')
        await page.getByLabel(/Email/i).fill(invitee)
        await page.getByRole('button', { name: /Send invitation|Envoyer/i }).click()

        const pending = page.getByRole('row').filter({ hasText: invitee })
        await expect(pending).toHaveCount(1)
        const email = await mailTo(mailpit, invitee)
        const inviteUrl = email.Text.match(/\/accept-invitation\?token=[A-Za-z0-9_-]+/)?.[0]
        expect(inviteUrl).toBeDefined()

        await clickRowAction(pending, 'Revoke')
        await page.getByRole('button', { name: /Revoke invitation|Révoquer l’invitation/i }).click()
        await expect(page.getByRole('row').filter({ hasText: invitee })).toHaveCount(0)

        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        await page.goto(inviteUrl!)
        await expect(page.getByRole('alert')).toBeVisible()
      })

      // ── Story: API-AUTH-INVITE-LIFECYCLE-REGRESSION-2 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { own, cookie, newcomer } =
          await test.step('API-AUTH-INVITE-LIFECYCLE-REGRESSION-2: an invitee always receives a link to this instance', async () => {
            await startServerWithSchema(inviteApp, { freshDatabase: true, adminBootstrap: ADMIN })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const own = new URL((await page.request.get('/')).url()).origin
            const cookie = (await page.context().cookies())
              .map(({ name, value }) => `${name}=${value}`)
              .join('; ')

            const newcomer = mailpit.email('newcomer')
            return { own, cookie, newcomer }
          })

        await test.step('API-AUTH-INVITE-LIFECYCLE-009: a foreign Origin and Referer do not reach the link', async () => {
          const issued = await page.request.post('/api/auth/admin/invite-user', {
            headers: { cookie, origin: 'https://phish.example', referer: 'https://phish.example/' },
            data: { email: newcomer, name: 'New Comer', role: 'member' },
          })
          expect(issued.status()).toBe(200)
          const email = await mailTo(mailpit, newcomer)
          const link = email.Text.match(/https?:\/\/\S+\/accept-invitation\?token=[\w-]+/)?.[0]
          expectOpensOnBoundServer(link, own)
        })

        await test.step('API-AUTH-INVITE-LIFECYCLE-023: the host a request was addressed to, forwarded or not, never reaches a sent or resent link', async () => {
          const bound = new URL((await page.request.get('/api/health')).url()).origin
          const renamed = { host: 'welcome.localhost', origin: 'http://welcome.localhost' }
          const newcomerToo = mailpit.email('newcomer-too')
          expect(
            await postAddressedAs(page, '/api/auth/admin/invite-user', renamed, {
              email: newcomerToo,
              name: 'Léa Fontaine',
              role: 'member',
            })
          ).toBe(200)
          const first = await mailTo(mailpit, newcomerToo)
          expectOpensOnBoundServer(acceptLinkIn(first), bound)
          expect(first.Text).not.toContain('welcome.localhost')
          const id = await invitationIdFor(page, newcomerToo)
          expect(
            await postAddressedAs(page, `/api/admin/invitations/${id}/resend`, renamed, {})
          ).toBe(200)
          const second = await mailTo(mailpit, newcomerToo, first.ID)
          expectOpensOnBoundServer(acceptLinkIn(second), bound)
          expect(second.Text).not.toContain('welcome.localhost')

          // Reboot: the same instance behind one declared proxy, still with no BASE_URL.
          await startServerWithSchema(inviteApp, {
            adminBootstrap: ADMIN,
            env: { TRUSTED_PROXY_HOPS: '1' },
            freshDatabase: true,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const boundBehindProxy = new URL((await page.request.get('/api/health')).url()).origin
          const forwarded = {
            'x-forwarded-host': 'team.example.org',
            'x-forwarded-proto': 'https',
            origin: 'https://team.example.org',
          }
          const colleague = mailpit.email('colleague')
          expect(
            await postAddressedAs(page, '/api/auth/admin/invite-user', forwarded, {
              email: colleague,
              name: 'Malik Benali',
              role: 'member',
            })
          ).toBe(200)
          const third = await mailTo(mailpit, colleague)
          expectOpensOnBoundServer(acceptLinkIn(third), boundBehindProxy)
          expect(third.Text).not.toContain('team.example.org')
          const colleagueId = await invitationIdFor(page, colleague)
          expect(
            await postAddressedAs(
              page,
              `/api/admin/invitations/${colleagueId}/resend`,
              forwarded,
              {}
            )
          ).toBe(200)
          const fourth = await mailTo(mailpit, colleague, third.ID)
          expectOpensOnBoundServer(acceptLinkIn(fourth), boundBehindProxy)
          expect(fourth.Text).not.toContain('team.example.org')
        })
      }

      // ── Story: API-AUTH-INVITE-LIFECYCLE-REGRESSION-3 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        const { invitee, address, role, send } =
          await test.step('API-AUTH-INVITE-LIFECYCLE-REGRESSION-3: a console invitation sent before the scripts run leaks no address, and goes out once they run', async () => {
            await startServerWithSchema(inviteApp, { freshDatabase: true, adminBootstrap: ADMIN })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const invitee = mailpit.email('early-invitee')
            const address = page.getByLabel(/Email/i)
            const role = page.getByRole('combobox', { name: /Role|Rôle/i })
            const send = page.getByRole('button', { name: /Send invitation|Envoyer/i })
            return { invitee, address, role, send }
          })

        await test.step('API-AUTH-INVITE-LIFECYCLE-010: before the scripts, no address reaches a URL and nobody is invited; after them, the invitation is pending', async () => {
          const leaked = requestsNaming(page, invitee.split('@')[0]!)
          await page.route(PAGE_SCRIPT_PATTERN, (route) => route.abort())
          await page.goto('/_admin/users?tab=invitations')
          await openInviteDialog(page)
          await address.fill(invitee)
          await pressAt(page, send)
          await settleAfterSubmit(page)
          await address.press('Enter')
          await settleAfterSubmit(page)
          expect(new URL(page.url()).searchParams.get('email')).toBeNull()
          expect(leaked()).toEqual([])
          expect((await listInvitations(page)).map((row) => row['email'])).not.toContain(invitee)
          await expect(send).toBeDisabled()

          await page.unroute(PAGE_SCRIPT_PATTERN)
          await openInviteForm(page)
          await address.fill(invitee)
          await pickValue(role, 'member')
          await send.click()
          await expect(page.getByRole('row').filter({ hasText: invitee })).toHaveCount(1)
        })
      }

      // ── Story: API-AUTH-INVITE-LIFECYCLE-REGRESSION-4 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        /**
         * A fresh boot for a step: the mailed roads are budgeted per client
         * address, and every step asks them several times.
         */
        const bootMailedRoadsApp = async (): Promise<void> => {
          await startServerWithSchema(inviteWithMailedRoadsApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        }

        /** A fresh ordinary account, proving the mailed roads work, then the admin back. */
        const controlAccount = async (local: string): Promise<string> => {
          const control = mailpit.email(local)
          await signUp({ email: control, password: 'ControlPass123!', name: 'Control' })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          return control
        }

        await test.step('API-AUTH-INVITE-LIFECYCLE-REGRESSION-4: an invitation is the only way into the account it provisions until accepted, and taking it back takes the account with it', async () => {
          await bootMailedRoadsApp()
        })

        await test.step('API-AUTH-INVITE-LIFECYCLE-011: no mailed road reaches an invitee not accepted yet, and accepting still works', async () => {
          const control = await controlAccount('control-011')
          const invitee = mailpit.email('not-yet-accepted')
          const token = await invite(page, mailpit, invitee, { role: 'member' })
          const outsider = await stranger(browser, page)
          await askMailedRoads(outsider, invitee)
          await expectMailedRoadsOpenFor(await stranger(browser, page), mailpit, control)
          await expectOnlyInvitationsMailed(mailpit, invitee, 1)
          await expectSignedOut(outsider)
          const accept = await outsider.post('/api/auth/admin/accept-invitation', {
            data: { token, password: 'InviteePass123!', name: 'Invitee' },
          })
          expect(accept.ok()).toBe(true)
          const session = (await (await outsider.get('/api/auth/get-session')).json()) as {
            user?: { email?: string; role?: string }
          } | null
          expect(session?.user?.email).toBe(invitee)
          expect(session?.user?.role).toBe('member')
        })

        await test.step('API-AUTH-INVITE-LIFECYCLE-012: a revoke or a decline removes the provisioned account, and the address can be invited afresh', async () => {
          await bootMailedRoadsApp()
          const control = await controlAccount('control-012')
          const wrongAddress = mailpit.email('wrong-address')
          const turnedDown = mailpit.email('turned-down')
          await invite(page, mailpit, wrongAddress, { role: 'member' })
          const declinedToken = await invite(page, mailpit, turnedDown, { role: 'member' })
          expect(await listedAddresses(page)).toEqual(
            expect.arrayContaining([wrongAddress, turnedDown])
          )
          const id = await invitationIdFor(page, wrongAddress)
          expect((await page.request.delete(`/api/admin/invitations/${id}`)).ok()).toBe(true)
          const outsider = await stranger(browser, page)
          const decline = await outsider.post('/api/auth/decline-invitation', {
            data: { token: declinedToken },
          })
          expect(decline.ok()).toBe(true)
          const listed = await listedAddresses(page)
          expect(listed).not.toContain(wrongAddress)
          expect(listed).not.toContain(turnedDown)
          await askMailedRoads(outsider, wrongAddress)
          await askMailedRoads(outsider, turnedDown)
          await expectMailedRoadsOpenFor(await stranger(browser, page), mailpit, control)
          await expectOnlyInvitationsMailed(mailpit, wrongAddress, 1)
          await expectOnlyInvitationsMailed(mailpit, turnedDown, 1)
          await expectSignedOut(outsider)
          const again = await invite(page, mailpit, wrongAddress, { role: 'viewer' })
          const accept = await outsider.post('/api/auth/admin/accept-invitation', {
            data: { token: again, password: 'RightPerson123!', name: 'Right Person' },
          })
          expect(accept.ok()).toBe(true)
          const session = (await (await outsider.get('/api/auth/get-session')).json()) as {
            user?: { role?: string }
          } | null
          expect(session?.user?.role).toBe('viewer')
        })

        await test.step('API-AUTH-INVITE-LIFECYCLE-013: an expired invitation stays listed as expired, answers 410, keeps its account closed, and a resend re-arms it', async () => {
          await bootMailedRoadsApp()
          const control = await controlAccount('control-013')
          const lapsed = mailpit.email('lapsed')
          const firstMail = await inviteEmail(page, mailpit, lapsed, { role: 'member' })
          const token = tokenFromInvitationEmail(firstMail)
          await executeQuery(expireAllInvitationsSql())
          const outsider = await stranger(browser, page)
          const staleReset = await outsider.post('/api/auth/reset-password', {
            data: { token: 'no-such-reset-token', newPassword: 'Whatever123!' },
          })
          expect(staleReset.ok()).toBe(false)
          await askMailedRoads(outsider, lapsed)
          await expectMailedRoadsOpenFor(await stranger(browser, page), mailpit, control)
          const row = (await listInvitations(page)).find((item) => item['email'] === lapsed)
          expect(row?.['status']).toBe('expired')
          const accept = await outsider.post('/api/auth/admin/accept-invitation', {
            data: { token, password: 'LapsedPass123!', name: 'Lapsed' },
          })
          expect(accept.status()).toBe(410)
          await expectOnlyInvitationsMailed(mailpit, lapsed, 1)
          await expectSignedOut(outsider)
          const resend = await page.request.post(
            `/api/admin/invitations/${String(row?.['id'])}/resend`
          )
          expect(resend.ok()).toBe(true)
          const fresh = tokenFromInvitationEmail(await mailTo(mailpit, lapsed, firstMail.ID))
          const accepted = await outsider.post('/api/auth/admin/accept-invitation', {
            data: { token: fresh, password: 'LapsedPass123!', name: 'Lapsed' },
          })
          expect(accepted.ok()).toBe(true)
        })

        await test.step('API-AUTH-INVITE-LIFECYCLE-014: revoking an invitation whose account already got in bans it and ends its sessions', async () => {
          await bootMailedRoadsApp()
          const slippedIn = mailpit.email('slipped-in')
          await inviteEmail(page, mailpit, slippedIn, { role: 'member' })
          await executeQuery(confirmAddressSql(slippedIn))
          const holder = await stranger(browser, page)
          await expectMailedRoadsOpenFor(holder, mailpit, slippedIn)
          expect((await holder.get('/api/tables/contacts/records')).status()).toBe(200)
          const id = await invitationIdFor(page, slippedIn)
          expect((await page.request.delete(`/api/admin/invitations/${id}`)).ok()).toBe(true)
          expect((await holder.get('/api/tables/contacts/records')).status()).toBe(401)
          await expectSignedOut(holder)
          const users = (await (
            await page.request.get('/api/auth/admin/list-users', { params: { limit: '100' } })
          ).json()) as { users: ReadonlyArray<{ email: string; banned?: boolean | null }> }
          expect(users.users.find((user) => user.email === slippedIn)?.banned).toBe(true)
        })

        // -021 and -022 ride -014's boot, before -017 bans the administrator.
        await test.step('API-AUTH-INVITE-LIFECYCLE-021: a revoke that bans writes one "banned" entry acted by the administrator, with the cause "invitation_revoked"; a revoke that erases writes none', async () => {
          const adminId = await accountIdOf(page, ADMIN.email)
          const slippedIn = mailpit.email('slipped-in-audit')
          const neverIn = mailpit.email('never-in-audit')
          await inviteEmail(page, mailpit, slippedIn, { role: 'member' })
          await inviteEmail(page, mailpit, neverIn, { role: 'member' })
          await executeQuery(confirmAddressSql(slippedIn))
          await expectMailedRoadsOpenFor(await stranger(browser, page), mailpit, slippedIn)
          const slippedInId = await accountIdOf(page, slippedIn)
          const neverInId = await accountIdOf(page, neverIn)
          for (const email of [slippedIn, neverIn]) {
            const id = await invitationIdFor(page, email)
            expect((await page.request.delete(`/api/admin/invitations/${id}`)).ok()).toBe(true)
          }
          const bans = await bansOnTrail(page)
          const aboutSlippedIn = bans.filter((entry) => entry.resource.id === slippedInId)
          expect(aboutSlippedIn).toHaveLength(1)
          expect(aboutSlippedIn[0]!.actor).toMatchObject({ id: adminId, type: 'user' })
          expect(aboutSlippedIn[0]!.metadata).toMatchObject({
            expiresAt: null,
            cause: 'invitation_revoked',
          })
          expect(bans.some((entry) => entry.resource.id === neverInId)).toBe(false)
        })

        await test.step('API-AUTH-INVITE-LIFECYCLE-022: a decline that bans writes one "banned" entry acted by the account the link was for, with the cause "invitation_declined"', async () => {
          const invitee = mailpit.email('declined-audit')
          const token = await invite(page, mailpit, invitee, { role: 'member' })
          const inviteeId = await accountIdOf(page, invitee)
          await executeQuery(legacyInvitationValueSql(token, inviteeId))
          const declined = await (
            await stranger(browser, page)
          ).post('/api/auth/decline-invitation', { data: { token } })
          expect(declined.ok(), await declined.text()).toBe(true)
          const bans = (await bansOnTrail(page)).filter((entry) => entry.resource.id === inviteeId)
          expect(bans).toHaveLength(1)
          expect(bans[0]!.actor).toMatchObject({ id: inviteeId, type: 'user' })
          expect(bans[0]!.metadata).toMatchObject({ expiresAt: null, cause: 'invitation_declined' })
        })

        // One boot with sign-up open serves -018 (and -019 once it is folded in).
        await test.step('API-AUTH-INVITE-LIFECYCLE-017: a revoke that would leave no administrator able to sign in answers 409 and bans nobody', async () => {
          const lastAdmin = mailpit.email('last-admin')
          await invite(page, mailpit, lastAdmin, { role: 'admin' })
          await executeQuery(confirmAddressSql(lastAdmin))
          const her = await stranger(browser, page)
          await expectMailedRoadsOpenFor(her, mailpit, lastAdmin)
          await executeQuery(banAddressSql(ADMIN.email))
          const listed = (await (await her.get('/api/admin/invitations')).json()) as {
            items: ReadonlyArray<Record<string, unknown>>
          }
          const id = String(listed.items.find((row) => row['email'] === lastAdmin)?.['id'])
          expect((await her.delete(`/api/admin/invitations/${id}`)).status()).toBe(409)
          const session = (await (await her.get('/api/auth/get-session')).json()) as {
            user?: { email?: string; role?: string; banned?: boolean | null }
          } | null
          expect(session?.user?.email).toBe(lastAdmin)
          expect(session?.user?.role).toBe('admin')
          expect(session?.user?.banned ?? false).toBe(false)
        })

        await test.step('API-AUTH-INVITE-LIFECYCLE-015: a decline, for an account that can already be signed in to, removes only the invitation', async () => {
          await bootMailedRoadsApp()
          const settled = mailpit.email('settled')
          const token = await invite(page, mailpit, settled, { role: 'member' })
          await executeQuery(confirmAddressSql(settled))
          const holder = await stranger(browser, page)
          await expectMailedRoadsOpenFor(holder, mailpit, settled)
          const outsider = await stranger(browser, page)
          expect(
            (await outsider.post('/api/auth/decline-invitation', { data: { token } })).ok()
          ).toBe(true)
          expect((await listInvitations(page)).map((row) => row['email'])).not.toContain(settled)
          await expectAccountIntact(page, holder, settled, 'member')
          await expectMailedRoadsOpenFor(await stranger(browser, page), mailpit, settled)
        })

        await test.step('API-AUTH-INVITE-LIFECYCLE-016: a decline through an expired link leaves an account that can already be signed in to untouched', async () => {
          const settled = mailpit.email('settled-expired')
          const token = await invite(page, mailpit, settled, { role: 'member' })
          await executeQuery(confirmAddressSql(settled))
          const holder = await stranger(browser, page)
          await expectMailedRoadsOpenFor(holder, mailpit, settled)
          await executeQuery(expireAllInvitationsSql())
          await (
            await stranger(browser, page)
          ).post('/api/auth/decline-invitation', {
            data: { token },
          })
          await expectAccountIntact(page, holder, settled, 'member')
        })

        await test.step('API-AUTH-INVITE-LIFECYCLE-018: with sign-up open, a revoked invitee who signs up gets a new account with the default role', async () => {
          await startServerWithSchema(inviteWithOpenSignUpApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const revoked = mailpit.email('revoked-then-signed-up')
          await invite(page, mailpit, revoked, { role: 'admin' })
          const provisionedId = await accountIdOf(page, revoked)
          const id = await invitationIdFor(page, revoked)
          expect((await page.request.delete(`/api/admin/invitations/${id}`)).ok()).toBe(true)
          const newcomer = await stranger(browser, page)
          await expectMailedRoadsOpenFor(newcomer, mailpit, revoked)
          const session = (await (await newcomer.get('/api/auth/get-session')).json()) as {
            user?: { id?: string; role?: string }
          } | null
          expect(session?.user?.id).not.toBe(provisionedId)
          expect(session?.user?.role).toBe('member')
          expect((await newcomer.get('/api/admin/invitations')).status()).toBe(404)
        })

        await test.step('API-AUTH-INVITE-LIFECYCLE-019: a sign-in link issued before the address was invited opens nothing once the invitation is pending', async () => {
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const early = mailpit.email('early-link')
          const outsider = await stranger(browser, page)
          const asked = await outsider.post('/api/auth/sign-in/magic-link', {
            data: { email: early, callbackURL: '/' },
          })
          expect(asked.status()).toBe(200)
          const earlyLink = await mailpit.waitForEmail(
            (m) => m.To.some((t) => t.Address === early) && isSignInLinkMail(m)
          )
          const token = await invite(page, mailpit, early, { role: 'admin' })
          await followMagicLink(outsider, earlyLink)
          await expectSignedOut(outsider)
          const listed = (await (
            await page.request.get('/api/auth/admin/list-users', { params: { limit: '100' } })
          ).json()) as { users: ReadonlyArray<{ email: string; emailVerified?: boolean }> }
          expect(listed.users.find((user) => user.email === early)?.emailVerified).toBe(false)
          const accept = await outsider.post('/api/auth/admin/accept-invitation', {
            data: { token, password: 'EarlyLinkPass123!', name: 'Early' },
          })
          expect(accept.ok()).toBe(true)
        })

        await test.step('API-AUTH-INVITE-LIFECYCLE-020: an account that existed before it was invited survives a live decline, an expired decline and a revoke, with its records', async () => {
          await startServerWithSchema(notebookApp, { freshDatabase: true, adminBootstrap: ADMIN })
          const lina = mailpit.email('lina')
          await signUp({ email: lina, password: 'LinaNotebook123!', name: 'Lina Haddad' })
          const wrote = await page.request.post('/api/tables/notes/records', {
            headers: { 'Content-Type': 'application/json' },
            data: { fields: { title: 'Field notes, March' } },
          })
          expect(wrote.ok()).toBe(true)
          for (const statement of removeOnlyWayInSql(lina)) await executeQuery(statement)
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const linaId = await accountIdOf(page, lina)
          const expectLinaKept = async (): Promise<void> => {
            expect(await accountIdOf(page, lina)).toBe(linaId)
            const listed = (await (
              await page.request.get('/api/auth/admin/list-users', { params: { limit: '100' } })
            ).json()) as { users: ReadonlyArray<{ email: string; banned?: boolean | null }> }
            expect(listed.users.find((user) => user.email === lina)?.banned ?? false).toBe(false)
            const notes = (await (await page.request.get('/api/tables/notes/records')).json()) as {
              records: ReadonlyArray<{ fields: { title?: string } }>
            }
            expect(notes.records.map((record) => record.fields.title)).toContain(
              'Field notes, March'
            )
          }
          const outsider = await stranger(browser, page)
          const first = await invite(page, mailpit, lina, { role: 'member' })
          expect(
            (await outsider.post('/api/auth/decline-invitation', { data: { token: first } })).ok()
          ).toBe(true)
          expect((await listInvitations(page)).map((row) => row['email'])).not.toContain(lina)
          await expectLinaKept()
          const second = await invite(page, mailpit, lina, { role: 'member' })
          await executeQuery(expireAllInvitationsSql())
          await outsider.post('/api/auth/decline-invitation', { data: { token: second } })
          await expectLinaKept()
          await invite(page, mailpit, lina, { role: 'member' })
          const id = await invitationIdFor(page, lina)
          expect((await page.request.delete(`/api/admin/invitations/${id}`)).ok()).toBe(true)
          expect((await listInvitations(page)).map((row) => row['email'])).not.toContain(lina)
          await expectLinaKept()
        })
      }
    }
  )
})
