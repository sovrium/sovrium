/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for US-AUTH-ADMIN-PLANE-ROLE-GUARD.
 *
 * Source story: docs/user-stories/as-developer/authentication/admin-plane-role-guard.md
 * Decision: DEC-081 (docs/user-stories/decisions.md)
 *
 * Every plane answers "is this caller an operator?" from the roles the app
 * declares. `resolveAdminRole` returns the highest-`level` role of the committed
 * config, so an app declaring engineer 80 / customer-admin 40 /
 * customer-member 20 resolves to `engineer`; `AUTH_ADMIN_ROLE` only seeds which
 * role the bootstrap admin is provisioned into.
 *
 *   - the `/_admin` console + Sovrium's own `/api/admin/*` read the admin TIER
 *     (`resolveDashboardTier`);
 *   - `applyAdminRoleCheckMiddleware` (all `/api/auth/admin/*`) and
 *     `requireAdminCaller` (`invite-user` / `accept-invitation`) read
 *     `isAdminEquivalent(role, app)` (`domain/models/app/auth/roles/index.ts`):
 *     the app's resolved top role, and the built-in `admin` while its level 80
 *     still dominates.
 *
 * Why not `isAdminTier` on the admin plane: it admits `admin-viewer`,
 * `operator` and `admin-editor` (`ADMIN_TIER_ROLE_NAMES`), and this plane
 * carries `set-role`, `ban-user`, `impersonate-user`, `create-user`. Why the
 * console is not narrowed to strict `admin`: the operator an app designated
 * (`engineer`) reads it too.
 *
 * ── TWO CONSEQUENCES THE SPECS BELOW PIN ────────────────────────────────────
 *
 * A. **Every denial is 404.** Both guards refuse alike, so neither discloses
 *    that the endpoint exists. `-003` and `-006` assert `not 403` explicitly: a
 *    spec asserting only "not 200" would miss it.
 *
 * B. **The affordance agrees with the permission.** A caller who is admin-TIER
 *    but not admin-EQUIVALENT keeps console READ (ADR-022) and is painted no
 *    write control whose endpoint would 404 them. And the role picker offers
 *    exactly `assignableRoleNames(app)`, the set `validateAssignableRole`
 *    accepts.
 *
 * ── SECOND CONTRACT: THE READ-ONLY TIER ON OPERATIONAL WRITES (DEC-293) ────
 *
 * `-008`..`-016` pin that `admin-viewer` (and the legacy `operator` alias) is
 * refused every operational write under `/api/admin/*` with the anonymous 404,
 * keeps the documented bucket upload (`-013`), leaves `admin-editor` whole
 * (`-015`), and that resending one invitation is budgeted (`-016`). Their
 * roll-up is the second story of the one regression.
 */

import { accountItem, items, usersDirectory } from '@/specs/admin/_items'
import { openRowAction, rowActionNames } from '@/specs/admin/_row-actions'
import { test, expect, findConnectionByName } from '@/specs/fixtures'
import type { APIResponse, Page } from '@playwright/test'

// Stays on the spawned server: its regression fails in-process (accounts or sessions across its re-boots diverge from the spawned server).

const OPERATOR = {
  email: 'operator@example.com',
  password: 'OperatorPass123!',
  name: 'Custom Top Role Operator',
}

const BUILTIN_ADMIN = {
  email: 'builtin-admin@example.com',
  password: 'BuiltinPass123!',
  name: 'Built-in Admin',
}

const ADMIN_VIEWER = {
  email: 'read-only-operator@example.com',
  password: 'ViewerPass123!',
  name: 'Read Only Operator',
}

/**
 * Every role assignable in {@link customTopRoleApp} — `BUILT_IN_ROLES` ∪
 * `ADMIN_TIER_ROLE_NAMES` ∪ the two declared roles, i.e.
 * `assignableRoleNames(app)` — as the console's Change role picker names them:
 * by their labels (the console's words for a built-in role or a console tier,
 * the name made readable otherwise), while the value it writes stays the name.
 */
const ASSIGNABLE_LABELS_IN_CUSTOM_TOP_ROLE_APP = [
  'Admin',
  'Admin editor',
  'Admin (read-only)',
  'Customer member',
  'Engineer',
  'Member',
  'Operator',
  'Viewer',
].toSorted()

/**
 * An app whose TOP operator role is the custom `engineer`
 * (level 80), NOT the built-in `admin`. That role is the app's operator on every plane.
 */
const customTopRoleApp = {
  name: 'admin-plane-role-guard-custom-top-role-app',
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

/** The default shape: the only operator role IS the built-in `admin`. */
const builtInAdminApp = {
  name: 'admin-plane-role-guard-builtin-admin-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

// ============================================================================
// THE TIER CONTRACT ON OPERATIONAL WRITES (DEC-293)
//
// `admin-viewer` is documented read-only (`roles/role.ts`, `DashboardTierSchema`:
// "read routes only; write routes 404"). None of these writes edits configuration (ADR-022 holds);
// all of them change what the running app does, so they belong to the editor tier. The specs below
// pin ONE refusal shape for every such write: the read-only tier gets the 404 an anonymous caller
// gets, byte for byte, so the route's existence is no more visible to a viewer than to a stranger
// (S1). Each test also proves the viewer is ADMITTED to the read beside the write — without that
// control, a 404 is indistinguishable from "this caller is not an operator". The bucket upload is
// the one write the viewer tier keeps (documented, and kept by decision), and `-013` pins it so the
// guard cannot over-reach.
// ============================================================================

const CONSOLE_OWNER = {
  email: 'console-owner@example.com',
  password: 'OwnerPass123!',
  name: 'Console Owner',
}

const NIGHT_SHIFT_VIEWER = {
  email: 'night-shift@example.com',
  password: 'NightShift123!',
  name: 'Night Shift Viewer',
}

const LEGACY_OPERATOR = {
  email: 'legacy-operator@example.com',
  password: 'LegacyOp123!',
  name: 'Legacy Operator',
}

const DUTY_EDITOR = {
  email: 'duty-editor@example.com',
  password: 'DutyEditor123!',
  name: 'Duty Editor',
}

/** Fires on a webhook and fails at once, leaving a `failed` run to retry. */
const FAILING_SYNC = 'sync-crm-contacts'
/** Active until someone pauses it. */
const ACTIVE_AUTOMATION = 'weekly-cleanup'
/** Paused by the console owner in setup, so a resume has something to undo. */
const PAUSED_AUTOMATION = 'nightly-export'
const OAUTH_CONNECTION = 'google-drive'

/**
 * One app carrying every operational write the console exposes: automations to
 * retry, pause and resume; a short link; an OAuth connection; and (implicitly)
 * the `system` bucket and the design system. It declares NO custom roles, so the
 * legacy `operator` keeps its alias meaning (`admin-viewer`), and the built-in
 * `admin` is the editor tier.
 */
const tierWritesApp = {
  name: 'admin-plane-tier-writes-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'contacts',
      fields: [
        { name: 'email', type: 'single-line-text' },
        { name: 'score', type: 'number' },
        { name: 'synced', type: 'single-line-text' },
      ],
    },
  ],
  links: [{ slug: 'pricing', to: 'https://example.com/pricing', title: 'Pricing page' }],
  connections: [
    {
      name: OAUTH_CONNECTION,
      type: 'oauth2',
      label: 'Google — Drive (OAuth2)',
      props: {
        provider: 'google',
        clientId: 'tier-writes-client-id',
        clientSecret: 'tier-writes-client-secret',
        authorizationUrl: 'https://accounts.example.com/o/oauth2/auth',
        tokenUrl: 'https://oauth2.example.com/token',
        scopes: ['https://www.googleapis.com/auth/drive.file'],
        redirectUri: 'https://myapp.example.com/api/admin/connections/google-drive/callback',
        grantType: 'authorizationCode',
        pkce: 'S256',
        scope: 'app',
        authenticationMethod: 'body',
      },
    },
  ],
  automations: [
    {
      name: FAILING_SYNC,
      trigger: { type: 'webhook', method: 'POST' },
      // One attempt, so the run's terminal status is `failed` (retryable).
      retry: { maxAttempts: 1 },
      actions: [
        {
          name: 'pushToCrm',
          type: 'http',
          operator: 'request',
          // Port 99999 is out of range: the request errors at once.
          props: { url: 'http://localhost:99999/crm/contacts', method: 'GET' },
        },
      ],
    },
    {
      name: ACTIVE_AUTOMATION,
      trigger: { type: 'record', table: 'contacts', events: ['delete'] },
      actions: [
        {
          name: 'resetScores',
          type: 'record',
          operator: 'update',
          props: {
            table: 'contacts',
            data: { score: 0 },
            filter: { conditions: [{ field: 'score', operator: 'greaterThanOrEqual', value: 0 }] },
          },
        },
      ],
    },
    {
      name: PAUSED_AUTOMATION,
      trigger: { type: 'record', table: 'contacts', events: ['update'], watchFields: ['score'] },
      actions: [
        {
          name: 'markSynced',
          type: 'record',
          operator: 'update',
          props: {
            table: 'contacts',
            data: { synced: 'yes' },
            filter: { conditions: [{ field: 'score', operator: 'greaterThanOrEqual', value: 0 }] },
          },
        },
      ],
    },
  ],
} as const

/** A response reduced to what a caller can observe of it: status and body bytes. */
type Answer = { readonly status: number; readonly body: string }

const answerOf = async (response: APIResponse): Promise<Answer> => ({
  status: response.status(),
  body: await response.text(),
})

/** Drop every credential, so the next request is a stranger's. */
async function becomeAnonymous(page: Page): Promise<void> {
  await page.request.post('/api/auth/sign-out')
  await page.context().clearCookies()
}

/**
 * The refusal shape: the read-only tier receives the anonymous 404 — same
 * status, same bytes. Asserting the anonymous half too keeps the comparison
 * honest: two identical 200s would otherwise "match".
 */
function expectRefusedLikeAnonymous(actual: Answer, anonymous: Answer): void {
  expect(anonymous.status).toBe(404)
  expect(actual.status).toBe(404)
  expect(actual.body).toBe(anonymous.body)
}

/** Fire the failing webhook automation and return the id of its `failed` run. */
async function failedSyncRunId(page: Page): Promise<string> {
  await page.request.post(`/api/automations/${FAILING_SYNC}/webhook`, {
    data: { contact: 'ada@example.com' },
  })
  let runId = ''
  await expect
    .poll(async () => {
      const res = await page.request.get(
        `/api/admin/automations/runs?automationName=${FAILING_SYNC}&status=failed`
      )
      if (!res.ok()) return ''
      const body = (await res.json()) as { readonly items?: ReadonlyArray<{ id?: string }> }
      runId = String(body.items?.[0]?.id ?? '')
      return runId
    })
    .not.toBe('')
  return runId
}

/** How many runs an automation has recorded, read through the console API. */
async function runCountOf(page: Page, automation: string): Promise<number> {
  const res = await page.request.get(`/api/admin/automations/runs?automationName=${automation}`)
  expect(res.status()).toBe(200)
  const body = (await res.json()) as { readonly items?: readonly unknown[] }
  return body.items?.length ?? 0
}

/** The operator-visible state of one automation (`active` / `paused` / `disabled`). */
async function automationState(page: Page, name: string): Promise<string> {
  const res = await page.request.get('/api/admin/automations')
  expect(res.status()).toBe(200)
  const body = (await res.json()) as {
    readonly items: ReadonlyArray<{ readonly name: string; readonly state: string }>
  }
  return body.items.find((item) => item.name === name)?.state ?? 'missing'
}

/** Where a short link sends a visitor, or its refusal status. */
async function shortLinkAnswer(page: Page, slug: string): Promise<string> {
  const res = await page.request.get(`/l/${slug}`, { maxRedirects: 0 })
  return res.status() === 302 ? `302 ${res.headers()['location']}` : String(res.status())
}

/** Every message Mailpit holds for one address of this test. */
async function mailsTo(
  mailpit: { getEmails: () => Promise<ReadonlyArray<{ To: ReadonlyArray<{ Address: string }> }>> },
  address: string
): Promise<number> {
  const emails = await mailpit.getEmails()
  return emails.filter((email) => email.To.some((to) => to.Address === address)).length
}

test.describe('US-AUTH-ADMIN-PLANE-ROLE-GUARD: the console guard and the admin-plane guard agree on what "admin" means', () => {
  test(
    'API-AUTH-ADMIN-PLANE-GUARD-001: an operator whose role is the app custom TOP role reaches GET /api/auth/admin/list-users (the plane admits every admin-EQUIVALENT role)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app whose top operator role is the custom `engineer`, with the
      // bootstrap operator provisioned into that role
      await startServerWithSchema(customTopRoleApp, {
        adminBootstrap: OPERATOR,
        env: { AUTH_ADMIN_ROLE: 'engineer' },
      })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // Positive control: this operator IS admin-tier by Sovrium's own guard —
      // the console's read endpoint already serves them 200. Without this the
      // assertion below cannot distinguish "the plane refuses its operator" from "this caller is
      // simply not an operator".
      const consoleRead = await page.request.get('/api/admin/users')
      expect(consoleRead.status()).toBe(200)

      // WHEN: the same operator calls the Better-Auth admin plane
      const planeRead = await page.request.get('/api/auth/admin/list-users')

      // THEN: the plane admits them too — `isAdminEquivalent('engineer', app)` is
      // true because `engineer` IS the app's resolved top role.
      expect(planeRead.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-002: the same operator reaches POST /api/auth/admin/invite-user through BOTH guards (the middleware and requireAdminCaller)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the custom-top-role operator signed in
      await startServerWithSchema(customTopRoleApp, {
        adminBootstrap: OPERATOR,
        env: { AUTH_ADMIN_ROLE: 'engineer' },
      })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // WHEN: they invite a teammate — the operation such an app's
      // whole member-onboarding flow depends on
      const invite = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: 'newcomer@example.com', name: 'New Comer', role: 'customer-member' },
      })

      // THEN: the invitation is accepted. This endpoint is guarded TWICE — by
      // `applyAdminRoleCheckMiddleware` and by `requireAdminCaller` — and both read the same
      // predicate.
      expect(invite.status()).not.toBe(404)
      expect(invite.status()).not.toBe(403)
      expect(invite.ok()).toBe(true)
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-003: a non-admin-equivalent role still receives 404 — never 403, never 200 — on the same endpoints (the guard is ALIGNED, not widened)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signUp }) => {
      // GIVEN: the same app, and a plain `customer-member` (the app default role)
      await startServerWithSchema(customTopRoleApp, {
        adminBootstrap: OPERATOR,
        env: { AUTH_ADMIN_ROLE: 'engineer' },
      })
      await signUp({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Plain Member',
      })

      // WHEN: that member reaches for the admin plane
      const planeRead = await page.request.get('/api/auth/admin/list-users')
      const planeWrite = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: 'someone@example.com', name: 'Some One', role: 'customer-member' },
      })

      // THEN: both are 404 — the plane admits its operators, not any authenticated caller.
      expect(planeRead.status()).toBe(404)
      expect(planeWrite.status()).toBe(404)

      // AND: specifically NOT 403 on the write. A 403 would confirm that the endpoint exists (S1).
      // Asserted as its own line because a `not.toBe(200)` would sail straight through it.
      expect(planeWrite.status()).not.toBe(403)
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-004: the built-in admin role is unaffected on an app that declares no custom roles',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the default shape — the only operator role is the built-in `admin`
      await startServerWithSchema(builtInAdminApp, { adminBootstrap: OPERATOR })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // WHEN: the built-in admin uses the plane
      const planeRead = await page.request.get('/api/auth/admin/list-users')
      const planeWrite = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: 'newcomer@example.com', name: 'New Comer', role: 'member' },
      })

      // THEN: unchanged. `resolveAdminRole` returns `'admin'` for an app with no
      // declared roles, so `isAdminEquivalent` admits it on the first clause: an app that never
      // renamed its top role keeps its `admin`.
      expect(planeRead.status()).toBe(200)
      expect(planeWrite.ok()).toBe(true)
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-005: the admin-equivalent operator is painted the "Change role" action, its picker offers every role the app declares, and the change takes effect',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: a teammate to act on (signed up first, so the fixture's own
      // session churn happens before the operator signs in) …
      await startServerWithSchema(customTopRoleApp, {
        adminBootstrap: OPERATOR,
        env: { AUTH_ADMIN_ROLE: 'engineer' },
      })
      await signUp({
        email: 'teammate@example.com',
        password: 'TeammatePass123!',
        name: 'Team Mate',
      })

      // … and the custom-top-role operator on the Users directory
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })
      await page.goto('/_admin/users')
      const directory = usersDirectory(page)
      await expect(directory).toBeVisible()

      // Positive control: the directory populated and the teammate's row is
      // there. A directory that failed to render would satisfy every assertion
      // below vacuously.
      const teammateRow = accountItem(directory, 'teammate@example.com')
      await expect(teammateRow).toHaveCount(1)

      // WHEN: the operator opens the row action the console offers them — an
      // item of the row's action menu, which `openRowAction` fails on, naming
      // it, when no menu on the row offers it

      // THEN: it IS painted. This operator is admin-equivalent, so the affordance
      // and the permission agree by being BOTH present; in -006 both are absent.
      const roleAction = await openRowAction(teammateRow, 'Change role')
      await expect(roleAction).toHaveCount(1)
      await roleAction.click()

      // AND: the picker offers exactly `assignableRoleNames(app)` — the set the
      // set-role write boundary already accepts and already enumerates back in
      // its 400 message: the app's own roles, its default role included.
      // The picker is the item's submenu, named for the field, listing the roles
      // as radio items.
      const picker = page.getByRole('menu', { name: 'Role' })
      // Polled: the submenu and its options mount after the item is chosen.
      await expect
        .poll(async () =>
          (await picker.getByRole('menuitemradio').allTextContents())
            .map((text) => text.trim())
            .toSorted()
        )
        .toEqual(ASSIGNABLE_LABELS_IN_CUSTOM_TOP_ROLE_APP)

      // WHEN: the operator commits a role the app actually declares — picking
      // IS the commit
      const setRole = page.waitForResponse((res) => res.url().includes('/api/auth/admin/set-role'))
      await picker.getByRole('menuitemradio', { name: 'Engineer', exact: true }).click()
      const response = await setRole

      // THEN: the plane accepted it — and the EFFECT landed. Asserting only the
      // status would pass on a request that reached the handler and changed
      // nothing; the refetched cell is what proves the role actually moved.
      expect(response.status()).not.toBe(404)
      await expect(teammateRow).toContainText('Engineer')
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-006: an admin-TIER but non-admin-equivalent operator keeps console READ, is 404d (never 403) on the plane, and is painted no write control',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, adminCreateUser }) => {
      // GIVEN: the custom-roles app whose bootstrap operator holds the BUILT-IN
      // `admin` (no AUTH_ADMIN_ROLE override)…
      await startServerWithSchema(customTopRoleApp, { adminBootstrap: BUILTIN_ADMIN })
      await signIn({ email: BUILTIN_ADMIN.email, password: BUILTIN_ADMIN.password })

      // … who provisions an `admin-viewer`: admin-TIER by `resolveDashboardTier`
      // rule 2, but NOT admin-equivalent (it is neither the resolved top role
      // `engineer` nor the built-in `admin`). This role reads the console and never reaches
      // `ban-user`.
      await adminCreateUser({
        email: ADMIN_VIEWER.email,
        name: ADMIN_VIEWER.name,
        password: ADMIN_VIEWER.password,
        role: 'admin-viewer',
      })

      // WHEN: that read-only operator signs in and exercises both planes
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      await signIn({ email: ADMIN_VIEWER.email, password: ADMIN_VIEWER.password })

      // THEN: console READ is intact — a read-only operational data console is
      // exactly what this role is for (ADR-022). This is also the positive
      // control for everything below: without it, the 404s and the absent
      // buttons are indistinguishable from "this caller is not an operator".
      expect((await page.request.get('/api/admin/users')).status()).toBe(200)

      // AND: the plane refuses them, as 404 — never 403. The `invite-user` line holds the second
      // guard to the same answer.
      const planeRead = await page.request.get('/api/auth/admin/list-users')
      const planeWrite = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: 'nobody@example.com', name: 'No Body', role: 'customer-member' },
      })
      expect(planeRead.status()).toBe(404)
      expect(planeWrite.status()).toBe(404)
      expect(planeWrite.status()).not.toBe(403)

      // AND: the directory paints them NO write affordance. Asserted against a
      // directory proven to have rendered rows first — "the bad thing is absent"
      // is otherwise satisfied by a page that failed to render at all.
      await page.goto('/_admin/users')
      const directory = usersDirectory(page)
      await expect(directory).toBeVisible()
      await expect(accountItem(directory, ADMIN_VIEWER.email)).toHaveCount(1)

      // Row actions are menu items, so an absent write control is read by
      // opening every menu on every account row — a query for a button would
      // pass whether or not the menu offers the gesture.
      const accountRows = items(directory).filter({ hasText: '@' })
      const rowCount = await accountRows.count()
      expect(rowCount).toBeGreaterThan(0)
      for (let index = 0; index < rowCount; index += 1) {
        const offered = await rowActionNames(accountRows.nth(index))
        expect(offered).not.toContain('Change role')
        expect(offered).not.toContain('Ban')
        expect(offered).not.toContain('Lift ban')
      }
      await expect(page.getByRole('button', { name: /Invite|Inviter/i })).toHaveCount(0)
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-007: the write-boundary rails hold for the custom-top-role operator (403 impersonating an admin-tier target, 400 unassignable role, 409 last admin)',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, adminCreateUser }) => {
      // GIVEN: the custom-top-role operator, now admitted to the plane …
      await startServerWithSchema(customTopRoleApp, {
        adminBootstrap: OPERATOR,
        env: { AUTH_ADMIN_ROLE: 'engineer' },
      })
      await signIn({ email: OPERATOR.email, password: OPERATOR.password })

      // … who provisions an admin-tier teammate. `admin-viewer` is admin-TIER but is NOT in
      // `adminRoleNamesFor(app)` (= engineer, admin), so it does not change the active-admin count
      // the 409 below depends on.
      const created = await adminCreateUser({
        email: ADMIN_VIEWER.email,
        name: ADMIN_VIEWER.name,
        password: ADMIN_VIEWER.password,
        role: 'admin-viewer',
      })
      const targetId = String((created.user as { id?: string }).id ?? '')
      expect(targetId).not.toBe('')

      // WHEN: the operator reaches for each of the three rails in turn
      const impersonate = await page.request.post('/api/auth/admin/impersonate-user', {
        data: { userId: targetId },
      })

      // THEN: impersonating an admin-tier target is refused with 403. Better
      // Auth only protects the roles in its `adminRoles` (pinned to ['admin']),
      // so this rail is Sovrium's own and must survive the caller changing.
      // 403 OK: the caller is an ALREADY-ADMITTED admin, so the endpoint's existence is no secret from them — S1 guards enumeration by outsiders. API-AUTH-ADMIN-IMPERSONATE-USER-007 asserts the same code.
      expect(impersonate.status()).toBe(403)

      // AND: a role the app does not know is still 400, with the valid set named
      // back. That enumeration is safe precisely because the caller has already
      // passed the admin gate — and it is the same set the picker in -005 offers.
      const badRole = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: targetId, role: 'not-a-role' },
      })
      expect(badRole.status()).toBe(400)
      expect(await badRole.text()).toContain('customer-member')

      // AND: the last-admin lockout still fires. The operator is the ONLY
      // `engineer`, so demoting themselves would lock the app out of its own
      // admin plane. `countActiveAdmins` counts the holders of every admin-equivalent role, the
      // same set the plane admits.
      const session = (await (await page.request.get('/api/auth/get-session')).json()) as {
        user?: { id?: string }
      }
      const selfId = String(session.user?.id ?? '')
      expect(selfId).not.toBe('')
      const selfDemotion = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: selfId, role: 'customer-member' },
      })
      expect(selfDemotion.status()).toBe(409)
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-008: an admin-viewer reads a failed run but its retry is refused with the anonymous 404, and no second run is recorded',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, adminCreateUser }) => {
      // GIVEN: a console owner, a read-only operator, and a sync that failed
      await startServerWithSchema(tierWritesApp, { adminBootstrap: CONSOLE_OWNER })
      await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
      await adminCreateUser({ ...NIGHT_SHIFT_VIEWER, role: 'admin-viewer' })
      const runId = await failedSyncRunId(page)
      const retryPath = `/api/admin/automations/runs/${runId}/retry`

      // AND: what a stranger is told about the retry route
      await becomeAnonymous(page)
      const anonymous = await answerOf(await page.request.post(retryPath))

      // WHEN: the read-only operator opens the failed run, then presses Retry
      await signIn({ email: NIGHT_SHIFT_VIEWER.email, password: NIGHT_SHIFT_VIEWER.password })
      const detail = await page.request.get(`/api/admin/automations/runs/${runId}`)
      const retry = await answerOf(await page.request.post(retryPath))

      // THEN: the read is theirs — the positive control that makes the 404
      // below a statement about the WRITE, not about whether they are an operator
      expect(detail.status()).toBe(200)

      // AND: the retry is refused exactly as it is refused to a stranger
      expectRefusedLikeAnonymous(retry, anonymous)

      // AND: nothing was re-fired — a retry that answered 404 after queueing a
      // run would still have changed what the app does
      expect(await runCountOf(page, FAILING_SYNC)).toBe(1)
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-009: an admin-viewer cannot pause or resume an automation; both answer the anonymous 404 and both states stay as they were',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, adminCreateUser }) => {
      // GIVEN: one automation running and one the console owner paused
      await startServerWithSchema(tierWritesApp, { adminBootstrap: CONSOLE_OWNER })
      await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
      await adminCreateUser({ ...NIGHT_SHIFT_VIEWER, role: 'admin-viewer' })
      expect(
        (await page.request.post(`/api/admin/automations/${PAUSED_AUTOMATION}/pause`)).status()
      ).toBe(200)

      // AND: what a stranger is told about both routes
      await becomeAnonymous(page)
      const anonymousPause = await answerOf(
        await page.request.post(`/api/admin/automations/${ACTIVE_AUTOMATION}/pause`)
      )
      const anonymousResume = await answerOf(
        await page.request.post(`/api/admin/automations/${PAUSED_AUTOMATION}/resume`)
      )

      // WHEN: the read-only operator pauses the running one and resumes the paused one
      await signIn({ email: NIGHT_SHIFT_VIEWER.email, password: NIGHT_SHIFT_VIEWER.password })
      const pause = await answerOf(
        await page.request.post(`/api/admin/automations/${ACTIVE_AUTOMATION}/pause`)
      )
      const resume = await answerOf(
        await page.request.post(`/api/admin/automations/${PAUSED_AUTOMATION}/resume`)
      )

      // THEN: both are refused as to a stranger
      expectRefusedLikeAnonymous(pause, anonymousPause)
      expectRefusedLikeAnonymous(resume, anonymousResume)

      // AND: the catalog — which the viewer may read — shows nothing moved
      expect(await automationState(page, ACTIVE_AUTOMATION)).toBe('active')
      expect(await automationState(page, PAUSED_AUTOMATION)).toBe('paused')
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-010: an admin-viewer cannot create, edit, disable, enable or delete a short link; each answers the anonymous 404 and every link still resolves as before',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, adminCreateUser }) => {
      // GIVEN: a live campaign link and a retired one, both minted by the owner
      await startServerWithSchema(tierWritesApp, { adminBootstrap: CONSOLE_OWNER })
      await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
      await adminCreateUser({ ...NIGHT_SHIFT_VIEWER, role: 'admin-viewer' })
      const minted = await page.request.post('/api/admin/links', {
        data: { slug: 'spring-sale', destination: 'https://example.com/spring' },
      })
      expect(minted.status()).toBe(201)
      expect(
        (
          await page.request.post('/api/admin/links', {
            data: { slug: 'winter-sale', destination: 'https://example.com/winter' },
          })
        ).status()
      ).toBe(201)
      expect((await page.request.post('/api/admin/links/winter-sale/disable')).status()).toBe(200)

      // The five writes, each as (method, path, body)
      const writes = [
        {
          label: 'create',
          send: (p: Page) =>
            p.request.post('/api/admin/links', {
              data: { slug: 'viewer-made', destination: 'https://evil.example.com' },
            }),
        },
        {
          label: 'edit',
          send: (p: Page) =>
            p.request.patch('/api/admin/links/spring-sale', {
              data: { destination: 'https://evil.example.com' },
            }),
        },
        {
          label: 'disable',
          send: (p: Page) => p.request.post('/api/admin/links/spring-sale/disable'),
        },
        {
          label: 'enable',
          send: (p: Page) => p.request.post('/api/admin/links/winter-sale/enable'),
        },
        { label: 'delete', send: (p: Page) => p.request.delete('/api/admin/links/spring-sale') },
      ] as const

      // AND: what a stranger is told about each
      await becomeAnonymous(page)
      const anonymous: Answer[] = []
      for (const write of writes) anonymous.push(await answerOf(await write.send(page)))

      // WHEN: the read-only operator opens the links list, then tries each write
      await signIn({ email: NIGHT_SHIFT_VIEWER.email, password: NIGHT_SHIFT_VIEWER.password })
      expect((await page.request.get('/api/admin/links')).status()).toBe(200)
      const attempts: Answer[] = []
      for (const write of writes) attempts.push(await answerOf(await write.send(page)))

      // THEN: every write is refused exactly as to a stranger
      writes.forEach((write, index) => {
        expect(attempts[index]!.status, `${write.label} status`).toBe(404)
        expectRefusedLikeAnonymous(attempts[index]!, anonymous[index]!)
      })

      // AND: visitors see the links exactly as the owner left them
      expect(await shortLinkAnswer(page, 'spring-sale')).toBe('302 https://example.com/spring')
      expect(await shortLinkAnswer(page, 'winter-sale')).toBe('410')
      expect(await shortLinkAnswer(page, 'viewer-made')).toBe('404')
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-011: an admin-viewer reads a connection but cannot start its authorization or disconnect it; both answer the anonymous 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, adminCreateUser, executeQuery }) => {
      // GIVEN: an OAuth connection declared by the app
      await startServerWithSchema(tierWritesApp, { adminBootstrap: CONSOLE_OWNER })
      await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
      await adminCreateUser({ ...NIGHT_SHIFT_VIEWER, role: 'admin-viewer' })
      const connection = await findConnectionByName(executeQuery, OAUTH_CONNECTION)
      expect(connection).toBeDefined()
      const connectionId = connection!.id

      // AND: what a stranger is told about both actions
      await becomeAnonymous(page)
      const anonymousAuthorize = await answerOf(
        await page.request.post(`/api/admin/connections/${connectionId}/authorize`)
      )
      const anonymousDisconnect = await answerOf(
        await page.request.post(`/api/admin/connections/${connectionId}/disconnect`)
      )

      // WHEN: the read-only operator opens the connection, then reaches for both actions
      await signIn({ email: NIGHT_SHIFT_VIEWER.email, password: NIGHT_SHIFT_VIEWER.password })
      const detail = await page.request.get(`/api/admin/connections/${connectionId}`)
      const authorize = await answerOf(
        await page.request.post(`/api/admin/connections/${connectionId}/authorize`)
      )
      const disconnect = await answerOf(
        await page.request.post(`/api/admin/connections/${connectionId}/disconnect`)
      )

      // THEN: the connection is theirs to read (the id is real — the 404s below
      // are not a missing-connection 404)
      expect(detail.status()).toBe(200)

      // AND: neither action is open to them. Authorize mints OAuth state bound
      // to the caller; disconnect deletes the shared token every cron job uses.
      expectRefusedLikeAnonymous(authorize, anonymousAuthorize)
      expectRefusedLikeAnonymous(disconnect, anonymousDisconnect)
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-012: an admin-viewer cannot publish or revoke a design-system share; both answer the anonymous 404 and the owner share survives',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, adminCreateUser }) => {
      // GIVEN: one share the console owner already published
      await startServerWithSchema(tierWritesApp, { adminBootstrap: CONSOLE_OWNER })
      await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
      await adminCreateUser({ ...NIGHT_SHIFT_VIEWER, role: 'admin-viewer' })
      const owned = await page.request.post('/api/admin/design-system/shares', { data: {} })
      expect(owned.status()).toBe(201)
      const { id: shareId } = (await owned.json()) as { id: string }

      // AND: what a stranger is told about minting and revoking
      await becomeAnonymous(page)
      const anonymousMint = await answerOf(
        await page.request.post('/api/admin/design-system/shares', { data: {} })
      )
      const anonymousRevoke = await answerOf(
        await page.request.delete(`/api/admin/design-system/shares/${shareId}`)
      )

      // WHEN: the read-only operator tries to publish a share and to revoke the owner's
      await signIn({ email: NIGHT_SHIFT_VIEWER.email, password: NIGHT_SHIFT_VIEWER.password })
      const mint = await answerOf(
        await page.request.post('/api/admin/design-system/shares', { data: {} })
      )
      const revoke = await answerOf(
        await page.request.delete(`/api/admin/design-system/shares/${shareId}`)
      )

      // THEN: both are refused as to a stranger — publishing the design system
      // to anyone holding a link is not a read
      expectRefusedLikeAnonymous(mint, anonymousMint)
      expectRefusedLikeAnonymous(revoke, anonymousRevoke)

      // AND: the share list — readable by the viewer — still holds exactly the
      // owner's share: nothing minted, nothing revoked
      const listed = await page.request.get('/api/admin/design-system/shares')
      expect(listed.status()).toBe(200)
      const body = (await listed.json()) as { items: ReadonlyArray<{ id: string }>; total: number }
      expect(body.total).toBe(1)
      expect(body.items.map((item) => item.id)).toEqual([shareId])
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-013: an admin-viewer keeps the documented bucket upload — the one operational write the read-only tier is allowed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, adminCreateUser }) => {
      // GIVEN: a read-only operator
      await startServerWithSchema(tierWritesApp, { adminBootstrap: CONSOLE_OWNER })
      await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
      await adminCreateUser({ ...NIGHT_SHIFT_VIEWER, role: 'admin-viewer' })
      await becomeAnonymous(page)
      await signIn({ email: NIGHT_SHIFT_VIEWER.email, password: NIGHT_SHIFT_VIEWER.password })

      // WHEN: they upload a file from the console's Files page
      const upload = await page.request.post('/api/admin/buckets/system/files', {
        multipart: {
          file: {
            name: 'shift-handover.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('Night shift handover: CRM sync failed twice at 02:10.'),
          },
        },
      })

      // THEN: it is accepted. The editor guard must stop at the writes it
      // names; an over-broad guard would 404 this documented allowance too.
      expect(upload.status()).toBe(201)

      // AND: the file is really there
      const files = await page.request.get('/api/admin/buckets/system/files')
      expect(files.status()).toBe(200)
      expect(await files.text()).toContain('shift-handover.txt')
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-014: the legacy operator role is held to the read-only tier: it reads the catalog, and its pause answers the anonymous 404',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, adminCreateUser }) => {
      // GIVEN: an account holding the legacy `operator` role, on an app that
      // does not claim that name (so it means `admin-viewer`)
      await startServerWithSchema(tierWritesApp, { adminBootstrap: CONSOLE_OWNER })
      await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
      await adminCreateUser({ ...LEGACY_OPERATOR, role: 'operator' })

      // AND: what a stranger is told about pausing
      await becomeAnonymous(page)
      const anonymous = await answerOf(
        await page.request.post(`/api/admin/automations/${ACTIVE_AUTOMATION}/pause`)
      )

      // WHEN: the legacy operator reads the catalog, then pauses an automation
      await signIn({ email: LEGACY_OPERATOR.email, password: LEGACY_OPERATOR.password })
      const catalog = await page.request.get('/api/admin/automations')
      const pause = await answerOf(
        await page.request.post(`/api/admin/automations/${ACTIVE_AUTOMATION}/pause`)
      )

      // THEN: the read is theirs, the write is refused exactly as to a
      // stranger, and the automation keeps running
      expect(catalog.status()).toBe(200)
      expectRefusedLikeAnonymous(pause, anonymous)
      expect(await automationState(page, ACTIVE_AUTOMATION)).toBe('active')
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-015: an admin-editor still pauses an automation — the editor tier keeps every operational write',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, adminCreateUser }) => {
      // GIVEN: an account holding the per-user `admin-editor` tier
      await startServerWithSchema(tierWritesApp, { adminBootstrap: CONSOLE_OWNER })
      await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
      await adminCreateUser({ ...DUTY_EDITOR, role: 'admin-editor' })
      await becomeAnonymous(page)
      await signIn({ email: DUTY_EDITOR.email, password: DUTY_EDITOR.password })

      // WHEN: they pause an automation from the console
      const pause = await page.request.post(`/api/admin/automations/${ACTIVE_AUTOMATION}/pause`)

      // THEN: it is accepted and the automation is paused — the control that
      // proves the guard admits the editor tier rather than only `admin`
      expect(pause.status()).toBe(200)
      expect(await automationState(page, ACTIVE_AUTOMATION)).toBe('paused')
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-016: resending one invitation is budgeted at 10 per window per client address; the 11th answers 429 and sends no mail',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, mailpit }) => {
      // GIVEN: one pending invitation, issued by the console owner
      await startServerWithSchema(tierWritesApp, { adminBootstrap: CONSOLE_OWNER })
      await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
      const invitee = mailpit.email('pending-hire')
      const invited = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: invitee, name: 'Pending Hire', role: 'member' },
      })
      expect(invited.status()).toBe(200)
      const listed = (await (await page.request.get('/api/admin/invitations')).json()) as {
        items?: ReadonlyArray<{ id?: string; email?: string }>
      }
      const invitationId = String(listed.items?.find((row) => row.email === invitee)?.id ?? '')
      expect(invitationId).not.toBe('')

      // WHEN: the same caller resends it ten times — the budget — and then once more
      const statuses: number[] = []
      for (let attempt = 0; attempt < 11; attempt += 1) {
        statuses.push(
          (await page.request.post(`/api/admin/invitations/${invitationId}/resend`)).status()
        )
      }

      // THEN: the first ten are delivered and the eleventh is refused with 429.
      // The budget bounds what one inbox can receive, whoever asks.
      expect(statuses.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 200))
      expect(statuses[10]).toBe(429)

      // AND: the inbox holds exactly the invitation plus ten resends — the
      // refused request sent nothing. Waited for, then re-read after a pause,
      // so a late eleventh delivery cannot slip past the count.
      await expect
        .poll(() => mailsTo(mailpit, invitee), { timeout: 30_000 })
        .toBeGreaterThanOrEqual(11)
      await new Promise((resolve) => setTimeout(resolve, 2000))
      expect(await mailsTo(mailpit, invitee)).toBe(11)
    }
  )

  // ==========================================================================
  // THE TWO STORAGE WRITES
  //
  // Clearing the image transform cache is an operational write like a pause:
  // it throws away work every later image request pays to redo. It belongs to the editor tier.
  //
  // The console upload is the one write the read-only tier keeps (-013). It holds the bucket's own
  // `maxFileSize` and `allowedMimeTypes`, and answers what the public upload answers.
  // ==========================================================================

  /** A minimal valid 1×1 JPEG — real image bytes for the transform route to resize and cache. */
  const STOREFRONT_JPEG = Buffer.from(
    '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCDgB1If//Z',
    'base64'
  )

  /** A signed-in account that is not an operator: the console answers it as for a route that does not exist. */
  const FRONT_DESK_MEMBER = {
    email: 'front-desk@example.com',
    password: 'FrontDesk123!',
    name: 'Front Desk Member',
  }

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-017: an admin-viewer clearing the image transform cache is answered as a signed-in non-operator is, and the cache keeps its variants',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn, adminCreateUser }) => {
      // GIVEN: a storefront photo, resized once so the transform cache holds a variant
      await startServerWithSchema(tierWritesApp, { adminBootstrap: CONSOLE_OWNER })
      await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
      await adminCreateUser({ ...NIGHT_SHIFT_VIEWER, role: 'admin-viewer' })
      await adminCreateUser({ ...FRONT_DESK_MEMBER, role: 'member' })
      const photo = await page.request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'storefront.jpg', mimeType: 'image/jpeg', buffer: STOREFRONT_JPEG },
        },
      })
      expect(photo.status()).toBe(201)
      const { key } = (await photo.json()) as { key: string }
      expect((await page.request.get(`/api/buckets/system/files/${key}?width=120`)).status()).toBe(
        200
      )

      // AND: what a signed-in member, who is no operator, is told about clearing it.
      // A stranger is answered 401 on this route, so the member's answer is the
      // refusal the read-only tier must not be told apart from.
      await becomeAnonymous(page)
      await signIn({ email: FRONT_DESK_MEMBER.email, password: FRONT_DESK_MEMBER.password })
      const nonOperator = await answerOf(
        await page.request.delete('/api/admin/storage/transform-cache')
      )

      // WHEN: the read-only operator reads the storage status, then clears the cache
      await becomeAnonymous(page)
      await signIn({ email: NIGHT_SHIFT_VIEWER.email, password: NIGHT_SHIFT_VIEWER.password })
      const status = await page.request.get('/api/admin/storage/status')
      const clear = await answerOf(await page.request.delete('/api/admin/storage/transform-cache'))

      // THEN: the read is theirs and the write is refused exactly as to a non-operator
      expect(status.status()).toBe(200)
      expect(nonOperator.status).toBe(404)
      expect(clear).toEqual(nonOperator)

      // AND: the variant is still cached — the owner's own clear finds it
      await becomeAnonymous(page)
      await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
      const ownerClear = await page.request.delete('/api/admin/storage/transform-cache')
      expect(ownerClear.status()).toBe(200)
      const { clearedEntries } = (await ownerClear.json()) as { clearedEntries: number }
      expect(clearedEntries).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'API-AUTH-ADMIN-PLANE-GUARD-018: the console upload holds the size and type rules the bucket declares, answering what the public upload answers',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a contracts bucket that takes PDFs of at most 1 KiB
      await startServerWithSchema(
        {
          name: 'admin-plane-contracts-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [
            { name: 'contracts', maxFileSize: 1024, allowedMimeTypes: ['application/pdf'] },
          ],
        },
        { adminBootstrap: CONSOLE_OWNER }
      )
      await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
      const oversized = {
        name: 'master-services-agreement.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.concat([Buffer.from('%PDF-1.7 '), Buffer.alloc(2039, 0x20)]),
      }
      const wrongType = {
        name: 'meeting-notes.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Renewal call with Atelier Marceau, 14 October.'),
      }

      // AND: what the app's public upload answers for each file
      const publicOversized = await page.request.post('/api/buckets/contracts/files', {
        multipart: { file: oversized },
      })
      const publicWrongType = await page.request.post('/api/buckets/contracts/files', {
        multipart: { file: wrongType },
      })
      expect(publicOversized.status()).toBe(413)
      expect(publicWrongType.status()).toBe(400)

      // WHEN: the owner uploads the same two files from the console's Files page
      const consoleOversized = await page.request.post('/api/admin/buckets/contracts/files', {
        multipart: { file: oversized },
      })
      const consoleWrongType = await page.request.post('/api/admin/buckets/contracts/files', {
        multipart: { file: wrongType },
      })

      // THEN: the console answers as the public upload does, and stores neither
      expect(consoleOversized.status()).toBe(413)
      expect(consoleWrongType.status()).toBe(400)
      const listing = await (await page.request.get('/api/admin/buckets/contracts/files')).text()
      expect(listing).not.toContain('master-services-agreement.pdf')
      expect(listing).not.toContain('meeting-notes.txt')

      // AND (control): a PDF within the limit goes in through the console
      const accepted = await page.request.post('/api/admin/buckets/contracts/files', {
        multipart: {
          file: {
            name: 'signed-amendment.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 amendment no. 2, signed 2026-10-02'),
          },
        },
      })
      expect(accepted.status()).toBe(201)
      expect(await (await page.request.get('/api/admin/buckets/contracts/files')).text()).toContain(
        'signed-amendment.pdf'
      )
    }
  )

  // ==========================================================================
  // REGRESSION — ONE workflow over the aligned guard: the custom-top-role
  // operator reaches the plane and its rails, a member and a read-only operator
  // are still refused as 404, and the console paints exactly the controls each
  // caller can actually invoke.
  // ==========================================================================
  test(
    'API-AUTH-ADMIN-PLANE-GUARD-REGRESSION: a custom-top-role operator reaches the admin plane with its rails intact, lesser roles are still 404d, and no caller is painted a control they cannot invoke',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      startServerWithSchema,
      page,
      signIn,
      signUp,
      adminCreateUser,
      executeQuery,
      mailpit,
    }) => {
      await test.step('API-AUTH-ADMIN-PLANE-GUARD-001: the custom TOP role reaches GET /api/auth/admin/list-users, as its console guard already allows', async () => {
        await startServerWithSchema(customTopRoleApp, {
          adminBootstrap: OPERATOR,
          env: { AUTH_ADMIN_ROLE: 'engineer' },
        })
        await signUp({
          email: 'teammate@example.com',
          password: 'TeammatePass123!',
          name: 'Team Mate',
        })
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        expect((await page.request.get('/api/admin/users')).status()).toBe(200)
        expect((await page.request.get('/api/auth/admin/list-users')).status()).toBe(200)
      })

      await test.step('API-AUTH-ADMIN-PLANE-GUARD-002: the same operator passes BOTH invite-user guards', async () => {
        const invite = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: 'newcomer@example.com', name: 'New Comer', role: 'customer-member' },
        })
        expect(invite.status()).not.toBe(403)
        expect(invite.ok()).toBe(true)
      })

      await test.step('API-AUTH-ADMIN-PLANE-GUARD-005: the Users directory paints "Change role", offers every assignable role, and the change lands', async () => {
        await page.goto('/_admin/users')
        const directory = usersDirectory(page)
        await expect(directory).toBeVisible()
        const teammateRow = accountItem(directory, 'teammate@example.com')
        await expect(teammateRow).toHaveCount(1)

        const roleAction = await openRowAction(teammateRow, 'Change role')
        await expect(roleAction).toHaveCount(1)
        await roleAction.click()

        const picker = page.getByRole('menu', { name: 'Role' })
        await expect
          .poll(async () =>
            (await picker.getByRole('menuitemradio').allTextContents())
              .map((text) => text.trim())
              .toSorted()
          )
          .toEqual(ASSIGNABLE_LABELS_IN_CUSTOM_TOP_ROLE_APP)

        const setRole = page.waitForResponse((res) =>
          res.url().includes('/api/auth/admin/set-role')
        )
        await picker.getByRole('menuitemradio', { name: 'Engineer', exact: true }).click()
        expect((await setRole).status()).not.toBe(404)
        await expect(teammateRow).toContainText('Engineer')
      })

      await test.step('API-AUTH-ADMIN-PLANE-GUARD-007: the write-boundary rails hold (403 / 400)', async () => {
        const created = await adminCreateUser({
          email: ADMIN_VIEWER.email,
          name: ADMIN_VIEWER.name,
          password: ADMIN_VIEWER.password,
          role: 'admin-viewer',
        })
        const targetId = String((created.user as { id?: string }).id ?? '')
        const impersonate = await page.request.post('/api/auth/admin/impersonate-user', {
          data: { userId: targetId },
        })
        // 403 OK: an already-admitted admin — the established impersonation contract (API-AUTH-ADMIN-IMPERSONATE-USER-007).
        expect(impersonate.status()).toBe(403)
        expect(
          (
            await page.request.post('/api/auth/admin/set-role', {
              data: { userId: targetId, role: 'not-a-role' },
            })
          ).status()
        ).toBe(400)
      })

      await test.step('API-AUTH-ADMIN-PLANE-GUARD-006: the admin-tier read-only operator keeps console READ, is 404d on the plane, and is painted no write control', async () => {
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        await signIn({ email: ADMIN_VIEWER.email, password: ADMIN_VIEWER.password })
        expect((await page.request.get('/api/admin/users')).status()).toBe(200)
        const planeWrite = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: 'nobody@example.com', name: 'No Body', role: 'customer-member' },
        })
        expect(planeWrite.status()).toBe(404)
        expect(planeWrite.status()).not.toBe(403)

        await page.goto('/_admin/users')
        const directory = usersDirectory(page)
        await expect(directory).toBeVisible()
        await expect(accountItem(directory, ADMIN_VIEWER.email)).toHaveCount(1)
        const accountRows = items(directory).filter({ hasText: '@' })
        const rowCount = await accountRows.count()
        expect(rowCount).toBeGreaterThan(0)
        for (let index = 0; index < rowCount; index += 1) {
          const offered = await rowActionNames(accountRows.nth(index))
          expect(offered).not.toContain('Change role')
          expect(offered).not.toContain('Ban')
        }
      })

      await test.step('API-AUTH-ADMIN-PLANE-GUARD-003: a plain member is STILL 404d — never 403 — on the plane', async () => {
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        await signUp({
          email: 'member@example.com',
          password: 'MemberPass123!',
          name: 'Plain Member',
        })
        expect((await page.request.get('/api/auth/admin/list-users')).status()).toBe(404)
        const planeWrite = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: 'someone@example.com', name: 'Some One', role: 'customer-member' },
        })
        expect(planeWrite.status()).toBe(404)
        expect(planeWrite.status()).not.toBe(403)
      })

      await test.step('API-AUTH-ADMIN-PLANE-GUARD-004: the built-in admin role works on an app with no custom role', async () => {
        // SETUP, not subject. `startServerWithSchema` REUSES the per-test
        // database across restarts (`_testDatabaseName` in `fixtures.ts`), and
        // the env-var admin bootstrap deliberately no-ops once any human user
        // exists (APP-SCHEMA-BOOTSTRAP-002, `bootstrap-admin.ts`). So the
        // restarted server seeds nothing and the operator arrives still holding
        // `engineer` — a name `builtInAdminApp` does not declare. It is then
        // correctly 404ed, but by a role the app never heard of rather than by
        // the built-in-admin behaviour this step exists to pin. Promote the
        // operator to the BUILT-IN `admin` on the app that still recognises
        // them, so the restarted app is exercised with the role it is named
        // for. (`admin` ∈ `adminRoleNamesFor(customTopRoleApp)`, so the
        // last-admin 409 correctly does not fire — this is not a demotion.)
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        const session = (await (await page.request.get('/api/auth/get-session')).json()) as {
          user?: { id?: string }
        }
        const promoted = await page.request.post('/api/auth/admin/set-role', {
          data: { userId: String(session.user?.id ?? ''), role: 'admin' },
        })
        expect(promoted.status()).toBe(200)

        await startServerWithSchema(builtInAdminApp, { adminBootstrap: OPERATOR })
        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        expect((await page.request.get('/api/auth/admin/list-users')).status()).toBe(200)
      })

      await test.step('API-AUTH-ADMIN-PLANE-GUARD-013: the read-only tier keeps the documented bucket upload (re-boots on the tier-writes app)', async () => {
        await startServerWithSchema(tierWritesApp, {
          adminBootstrap: CONSOLE_OWNER,
          freshDatabase: true,
        })
        await becomeAnonymous(page)
        await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
        await adminCreateUser({ ...NIGHT_SHIFT_VIEWER, role: 'admin-viewer' })
        await adminCreateUser({ ...DUTY_EDITOR, role: 'admin-editor' })
        await becomeAnonymous(page)
        await signIn({ email: NIGHT_SHIFT_VIEWER.email, password: NIGHT_SHIFT_VIEWER.password })
        const upload = await page.request.post('/api/admin/buckets/system/files', {
          multipart: {
            file: {
              name: 'shift-handover.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('Night shift handover: CRM sync failed twice at 02:10.'),
            },
          },
        })
        expect(upload.status()).toBe(201)
      })

      await test.step('API-AUTH-ADMIN-PLANE-GUARD-015: the editor tier still pauses an automation', async () => {
        await becomeAnonymous(page)
        await signIn({ email: DUTY_EDITOR.email, password: DUTY_EDITOR.password })
        expect(
          (await page.request.post(`/api/admin/automations/${ACTIVE_AUTOMATION}/pause`)).status()
        ).toBe(200)
        expect(await automationState(page, ACTIVE_AUTOMATION)).toBe('paused')
      })

      // ── Story 2: API-AUTH-ADMIN-PLANE-GUARD-REGRESSION-2 — the read-only tier on every
      // operational write, on a fresh tier-writes app
      {
        const { runId, connectionId, writes, anonymous } =
          await test.step('API-AUTH-ADMIN-PLANE-GUARD-REGRESSION-2: a read-only operator reads every console surface but is refused every operational write as a stranger is, and invitation resends are budgeted', async () => {
            await startServerWithSchema(tierWritesApp, {
              adminBootstrap: CONSOLE_OWNER,
              freshDatabase: true,
            })
            await becomeAnonymous(page)
            await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
            await adminCreateUser({ ...NIGHT_SHIFT_VIEWER, role: 'admin-viewer' })
            await adminCreateUser({ ...LEGACY_OPERATOR, role: 'operator' })
            const runId = await failedSyncRunId(page)
            expect(
              (
                await page.request.post(`/api/admin/automations/${PAUSED_AUTOMATION}/pause`)
              ).status()
            ).toBe(200)
            expect(
              (
                await page.request.post('/api/admin/links', {
                  data: { slug: 'spring-sale', destination: 'https://example.com/spring' },
                })
              ).status()
            ).toBe(201)
            const connectionId = (await findConnectionByName(executeQuery, OAUTH_CONNECTION))!.id
            const share = (await (
              await page.request.post('/api/admin/design-system/shares', { data: {} })
            ).json()) as { id: string }

            const writes = {
              retry: (p: Page) => p.request.post(`/api/admin/automations/runs/${runId}/retry`),
              pause: (p: Page) =>
                p.request.post(`/api/admin/automations/${ACTIVE_AUTOMATION}/pause`),
              resume: (p: Page) =>
                p.request.post(`/api/admin/automations/${PAUSED_AUTOMATION}/resume`),
              createLink: (p: Page) =>
                p.request.post('/api/admin/links', {
                  data: { slug: 'viewer-made', destination: 'https://evil.example.com' },
                }),
              editLink: (p: Page) =>
                p.request.patch('/api/admin/links/spring-sale', {
                  data: { destination: 'https://evil.example.com' },
                }),
              deleteLink: (p: Page) => p.request.delete('/api/admin/links/spring-sale'),
              authorize: (p: Page) =>
                p.request.post(`/api/admin/connections/${connectionId}/authorize`),
              disconnect: (p: Page) =>
                p.request.post(`/api/admin/connections/${connectionId}/disconnect`),
              mintShare: (p: Page) =>
                p.request.post('/api/admin/design-system/shares', { data: {} }),
              revokeShare: (p: Page) =>
                p.request.delete(`/api/admin/design-system/shares/${share.id}`),
            } as const
            await becomeAnonymous(page)
            const anonymous: Record<string, Answer> = {}
            for (const [name, send] of Object.entries(writes)) {
              anonymous[name] = await answerOf(await send(page))
            }
            await signIn({ email: NIGHT_SHIFT_VIEWER.email, password: NIGHT_SHIFT_VIEWER.password })
            return { runId, connectionId, writes, anonymous }
          })

        await test.step('API-AUTH-ADMIN-PLANE-GUARD-008: the viewer reads the failed run; its retry answers the anonymous 404 and re-fires nothing', async () => {
          expect((await page.request.get(`/api/admin/automations/runs/${runId}`)).status()).toBe(
            200
          )
          expectRefusedLikeAnonymous(await answerOf(await writes.retry(page)), anonymous['retry']!)
          expect(await runCountOf(page, FAILING_SYNC)).toBe(1)
        })

        await test.step('API-AUTH-ADMIN-PLANE-GUARD-009: pause and resume answer the anonymous 404; both states hold', async () => {
          expectRefusedLikeAnonymous(await answerOf(await writes.pause(page)), anonymous['pause']!)
          expectRefusedLikeAnonymous(
            await answerOf(await writes.resume(page)),
            anonymous['resume']!
          )
          expect(await automationState(page, ACTIVE_AUTOMATION)).toBe('active')
          expect(await automationState(page, PAUSED_AUTOMATION)).toBe('paused')
        })

        await test.step('API-AUTH-ADMIN-PLANE-GUARD-010: link create, edit and delete answer the anonymous 404; the link still resolves', async () => {
          expect((await page.request.get('/api/admin/links')).status()).toBe(200)
          for (const name of ['createLink', 'editLink', 'deleteLink'] as const) {
            expectRefusedLikeAnonymous(await answerOf(await writes[name](page)), anonymous[name]!)
          }
          expect(await shortLinkAnswer(page, 'spring-sale')).toBe('302 https://example.com/spring')
          expect(await shortLinkAnswer(page, 'viewer-made')).toBe('404')
        })

        await test.step('API-AUTH-ADMIN-PLANE-GUARD-011: connection authorize and disconnect answer the anonymous 404', async () => {
          expect((await page.request.get(`/api/admin/connections/${connectionId}`)).status()).toBe(
            200
          )
          for (const name of ['authorize', 'disconnect'] as const) {
            expectRefusedLikeAnonymous(await answerOf(await writes[name](page)), anonymous[name]!)
          }
        })

        await test.step('API-AUTH-ADMIN-PLANE-GUARD-012: share mint and revoke answer the anonymous 404; the owner share survives alone', async () => {
          for (const name of ['mintShare', 'revokeShare'] as const) {
            expectRefusedLikeAnonymous(await answerOf(await writes[name](page)), anonymous[name]!)
          }
          const listed = (await (
            await page.request.get('/api/admin/design-system/shares')
          ).json()) as {
            total: number
          }
          expect(listed.total).toBe(1)
        })

        await test.step('API-AUTH-ADMIN-PLANE-GUARD-014: the legacy operator role is held to the same refusal', async () => {
          await becomeAnonymous(page)
          await signIn({ email: LEGACY_OPERATOR.email, password: LEGACY_OPERATOR.password })
          expect((await page.request.get('/api/admin/automations')).status()).toBe(200)
          expectRefusedLikeAnonymous(await answerOf(await writes.pause(page)), anonymous['pause']!)
        })

        await test.step('API-AUTH-ADMIN-PLANE-GUARD-016: the eleventh resend of one invitation answers 429 and sends nothing', async () => {
          await becomeAnonymous(page)
          await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
          const invitee = mailpit.email('pending-hire')
          expect(
            (
              await page.request.post('/api/auth/admin/invite-user', {
                data: { email: invitee, name: 'Pending Hire', role: 'member' },
              })
            ).status()
          ).toBe(200)
          const listed = (await (await page.request.get('/api/admin/invitations')).json()) as {
            items?: ReadonlyArray<{ id?: string; email?: string }>
          }
          const invitationId = String(listed.items?.find((row) => row.email === invitee)?.id ?? '')
          const statuses: number[] = []
          for (let attempt = 0; attempt < 11; attempt += 1) {
            statuses.push(
              (await page.request.post(`/api/admin/invitations/${invitationId}/resend`)).status()
            )
          }
          expect(statuses.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 200))
          expect(statuses[10]).toBe(429)
          await expect
            .poll(() => mailsTo(mailpit, invitee), { timeout: 30_000 })
            .toBeGreaterThanOrEqual(11)
          await new Promise((resolve) => setTimeout(resolve, 2000))
          expect(await mailsTo(mailpit, invitee)).toBe(11)
        })
      }

      // ── Story 3: API-AUTH-ADMIN-PLANE-GUARD-REGRESSION-3 — the storage writes, on a fresh
      // tier-writes app with a capped contracts bucket
      {
        await test.step('API-AUTH-ADMIN-PLANE-GUARD-REGRESSION-3: the storage writes hold the tier contract and the bucket rules', async () => {
          await startServerWithSchema(
            {
              ...tierWritesApp,
              buckets: [
                { name: 'contracts', maxFileSize: 1024, allowedMimeTypes: ['application/pdf'] },
              ],
            },
            { adminBootstrap: CONSOLE_OWNER, freshDatabase: true }
          )
          await becomeAnonymous(page)
          await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
          await adminCreateUser({ ...NIGHT_SHIFT_VIEWER, role: 'admin-viewer' })
          await adminCreateUser({ ...FRONT_DESK_MEMBER, role: 'member' })
        })

        await test.step('API-AUTH-ADMIN-PLANE-GUARD-018: the console upload answers what the public upload answers', async () => {
          const oversized = {
            name: 'master-services-agreement.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.concat([Buffer.from('%PDF-1.7 '), Buffer.alloc(2039, 0x20)]),
          }
          const wrongType = {
            name: 'meeting-notes.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('Renewal call with Atelier Marceau, 14 October.'),
          }
          for (const [file, status] of [
            [oversized, 413],
            [wrongType, 400],
          ] as const) {
            const response = await page.request.post('/api/admin/buckets/contracts/files', {
              multipart: { file },
            })
            expect(response.status(), file.name).toBe(status)
          }
        })

        await test.step('API-AUTH-ADMIN-PLANE-GUARD-017: the read-only operator cannot clear the transform cache', async () => {
          const photo = await page.request.post('/api/buckets/system/files', {
            multipart: {
              file: { name: 'storefront.jpg', mimeType: 'image/jpeg', buffer: STOREFRONT_JPEG },
            },
          })
          const { key } = (await photo.json()) as { key: string }
          await page.request.get(`/api/buckets/system/files/${key}?width=120`)
          await becomeAnonymous(page)
          await signIn({ email: FRONT_DESK_MEMBER.email, password: FRONT_DESK_MEMBER.password })
          const nonOperator = await answerOf(
            await page.request.delete('/api/admin/storage/transform-cache')
          )
          await becomeAnonymous(page)
          await signIn({ email: NIGHT_SHIFT_VIEWER.email, password: NIGHT_SHIFT_VIEWER.password })
          expect(
            await answerOf(await page.request.delete('/api/admin/storage/transform-cache'))
          ).toEqual(nonOperator)
          await becomeAnonymous(page)
          await signIn({ email: CONSOLE_OWNER.email, password: CONSOLE_OWNER.password })
          const ownerClear = await page.request.delete('/api/admin/storage/transform-cache')
          const { clearedEntries } = (await ownerClear.json()) as { clearedEntries: number }
          expect(clearedEntries).toBeGreaterThanOrEqual(1)
        })
      }
    }
  )
})
