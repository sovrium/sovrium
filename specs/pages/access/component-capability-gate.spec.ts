/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for gating a component on what the CALLER may do.
 *
 * Source: src/domain/models/app/pages/components/visibility.ts — `capability`
 * Source: src/domain/models/app/auth/roles/index.ts — `isAdminTier`, `isAdminEquivalent`
 *
 * `page.requires` asks what the app being SERVED declares; `visibility.capability` asks what the
 * person ASKING may do. It is how an action column or an Invite affordance is drawn only for an
 * account administrator.
 *
 * WHY NOT `visibility.roles`. It is the wrong instrument twice over. It only
 * CSS-hides, and a role NAME is not a power: whether a given role may re-role
 * someone is a computation over the whole auth config — the level it declares,
 * whether a higher one exists, whether the built-ins were renamed. On an app that declares its own
 * roles, a hand-written list of role names can share no member with the roles that hold the power.
 *
 * The set is closed at two, and they are genuinely different: an `admin-viewer`
 * satisfies `admin-console`, reaches the console, and is 404ed by the
 * admin-route middleware on every account WRITE. `-002` is the test that tells
 * them apart, and the reason a surface must not paint Change-role for a viewer.
 *
 * EXCLUSION, NOT DISABLING (S1). `-004` is the load-bearing one: an unmet
 * capability removes the component from the SSR output entirely. A CSS-hidden
 * action column would ship every row action's endpoint to a caller forbidden to
 * call it, which is a disclosure and not a style; and a greyed-out control
 * advertises a power the backend will answer with 404.
 *
 * WHICH ASSERTIONS DISCRIMINATE. `-001` is the positive control: it stops the gate from hiding the
 * components from their rightful audience. `-002`, `-003` and `-004` are the ones that only pass
 * when the gate is evaluated.
 */

const OWNER = { email: 'owner@example.com', password: 'OwnerPass123!', name: 'Console Owner' }
const VIEWER = { email: 'viewer@example.com', password: 'ViewerPass123!', name: 'Console Viewer' }
const MEMBER = { email: 'member@example.com', password: 'MemberPass123!', name: 'Plain Member' }

/**
 * Promote the viewer to the console-read tier, in whichever dialect the run
 * uses.
 *
 * The auth tables are NOT in the default namespace: Postgres puts them in the
 * `auth` schema (`auth."user"`) and SQLite flattens the same tables into one
 * file with an `auth_` prefix (`auth_user`). A bare `UPDATE "user"` resolves
 * under neither — the same dialect split `invitation-lifecycle.spec.ts`
 * documents for `auth.verification`.
 */
const promoteToViewerSql = (email: string): string =>
  (test.info() as unknown as { _databaseEngine?: string })._databaseEngine === 'sqlite'
    ? `UPDATE auth_user SET role = 'admin-viewer' WHERE email = '${email}'`
    : `UPDATE auth."user" SET role = 'admin-viewer' WHERE email = '${email}'`

/**
 * A members directory whose action column and Invite button are reserved to a
 * caller who may actually administer accounts, and whose console frame is
 * reserved to anyone who may reach the console at all.
 *
 * `admin-viewer` is deliberately NOT declared in `auth.roles[]`. It is already
 * an admin-TIER name the engine knows app-independently (`ADMIN_TIER_ROLE_NAMES`
 * / `resolveBuiltInTier`), so it reaches the console without any declaration —
 * and declaring it would invert the very split this file exists to pin:
 * `resolveAdminRole` returns the highest-level DECLARED role, so a lone
 * `{ name: 'admin-viewer', level: 60 }` would make it the app's TOP role and
 * therefore admin-EQUIVALENT, satisfying both capabilities at once.
 */
const gatedApp = {
  name: 'component-capability-gate-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
  },
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'role', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      id: 'members',
      name: 'members',
      path: '/members',
      meta: { lang: 'en-US', title: 'Members', description: 'Members directory' },
      components: [
        {
          type: 'text',
          props: { id: 'console-frame' },
          content: 'Operator console',
          visibility: { capability: 'admin-console' },
        },
        {
          type: 'button',
          props: { id: 'invite-button' },
          content: 'Invite a member',
          visibility: { capability: 'administer-accounts' },
        },
        {
          type: 'table',
          props: { id: 'members-grid' },
          dataSource: { table: 'members' },
          columns: [{ field: 'name', label: 'Name' }],
        },
        {
          type: 'container',
          props: { id: 'danger-zone' },
          visibility: { capability: 'administer-accounts' },
          children: [
            {
              type: 'link',
              props: { id: 'ban-link', href: '/api/auth/admin/ban-user' },
              content: 'Ban a member',
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-ACCESS-COMPONENT-CAPABILITY-GATE: component capability gate', () => {
  test(
    'APP-PAGES-CAPABILITY-GATE-001: an account administrator receives the gated components',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the bootstrap admin, who is admin-equivalent for this app
      await startServerWithSchema(gatedApp, { adminBootstrap: OWNER })
      await signIn({ email: OWNER.email, password: OWNER.password })

      // WHEN: the directory is opened
      await page.goto('/members')

      // THEN: both gates are satisfied
      await expect(page.locator('#console-frame')).toBeVisible()
      await expect(page.locator('#invite-button')).toBeVisible()
      await expect(page.locator('#ban-link')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CAPABILITY-GATE-002: a console viewer keeps the frame and loses the account-write affordances',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: a caller who may READ the console but not write accounts
      await startServerWithSchema(gatedApp, { adminBootstrap: OWNER })
      await signUp({ email: VIEWER.email, password: VIEWER.password, name: VIEWER.name })
      await executeQuery([promoteToViewerSql(VIEWER.email)])
      await signIn({ email: VIEWER.email, password: VIEWER.password })

      // WHEN: the directory is opened
      await page.goto('/members')

      // THEN: the two capabilities separate — which is the whole reason there
      // are two. Painting Change-role here would advertise a write the
      // admin-route middleware answers with 404.
      await expect(page.locator('#console-frame')).toBeVisible()
      await expect(page.locator('#invite-button')).toHaveCount(0)
      await expect(page.locator('#ban-link')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CAPABILITY-GATE-003: an ordinary member receives neither, and an anonymous visitor receives neither',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      // GIVEN: an authenticated caller holding no console power
      await startServerWithSchema(gatedApp, { adminBootstrap: OWNER })
      await signUp({ email: MEMBER.email, password: MEMBER.password, name: MEMBER.name })
      await signIn({ email: MEMBER.email, password: MEMBER.password })

      // WHEN: the directory is opened
      await page.goto('/members')

      // THEN: nothing gated renders, though the ungated grid still does
      await expect(page.locator('#members-grid')).toBeVisible()
      await expect(page.locator('#console-frame')).toHaveCount(0)
      await expect(page.locator('#invite-button')).toHaveCount(0)

      // WHEN: the session is dropped entirely
      await page.context().clearCookies()
      await page.goto('/members')

      // THEN: an anonymous caller holds no capability either — no `when:
      // authenticated` is needed beside the gate to make that true.
      await expect(page.locator('#console-frame')).toHaveCount(0)
      await expect(page.locator('#invite-button')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CAPABILITY-GATE-004: an unmet capability EXCLUDES from the HTML rather than hiding or disabling',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      // GIVEN: a caller holding neither capability
      await startServerWithSchema(gatedApp, { adminBootstrap: OWNER })
      await signUp({ email: MEMBER.email, password: MEMBER.password, name: MEMBER.name })
      await signIn({ email: MEMBER.email, password: MEMBER.password })

      // WHEN: the page is fetched
      await page.goto('/members')
      const html = await page.content()

      // THEN: the gated markup is ABSENT, not shipped with `display: none` and
      // not shipped disabled. A hidden action column still carries every row
      // action's endpoint to a caller forbidden to call it (S1/S4).
      expect(html).not.toContain('/api/auth/admin/ban-user')
      expect(html).not.toContain('Invite a member')
      expect(html).not.toContain('Operator console')
      // And no disabled stand-in was left behind advertising the power.
      await expect(page.getByRole('button', { name: 'Invite a member' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-CAPABILITY-GATE-005: the gate composes with when and roles by AND',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a component requiring BOTH a role name and a capability, where
      // the caller holds the capability but not the role
      await startServerWithSchema(
        {
          name: 'capability-and-roles-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              id: 'ops',
              name: 'ops',
              path: '/ops',
              meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
              components: [
                {
                  type: 'text',
                  props: { id: 'both-gates' },
                  content: 'Both gates',
                  visibility: { roles: ['auditor'], capability: 'administer-accounts' },
                },
                {
                  type: 'text',
                  props: { id: 'capability-only' },
                  content: 'Capability only',
                  visibility: { capability: 'administer-accounts' },
                },
              ],
            },
          ],
        },
        { adminBootstrap: OWNER }
      )
      await signIn({ email: OWNER.email, password: OWNER.password })

      // WHEN: the page is opened by the account administrator
      await page.goto('/ops')

      // THEN: the capability-only component renders and the AND-composed one
      // does not — the same composition `when` and `roles` already have.
      await expect(page.locator('#capability-only')).toBeVisible()
      await expect(page.locator('#both-gates')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-CAPABILITY-GATE-006: an unknown capability is refused at boot rather than never being met',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a typo in the capability name. An open string here would
      // make this a component that silently never renders, with nothing
      // anywhere saying why — which is the whole reason the set is closed.
      const boot = startServerWithSchema({
        name: 'unknown-capability-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            id: 'ops',
            name: 'ops',
            path: '/ops',
            meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
            components: [
              {
                type: 'text',
                content: 'Reserved',
                visibility: { capability: 'administer-account' },
              },
            ],
          },
        ],
      })

      // THEN: refused offline, naming the offending value and where it sits.
      // Asserted on the offender rather than on a list of accepted values,
      // matching what the decoder actually says — the same shape the
      // `page.requires` unknown-capability spec asserts.
      await expect(boot).rejects.toThrow(/CallerCapability/)
      await expect(boot).rejects.toThrow(/administer-account"/)
    }
  )

  test(
    'APP-PAGES-CAPABILITY-GATE-REGRESSION: a gated directory separates console access from account administration, excludes rather than hides, and refuses an unknown capability',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      await startServerWithSchema(gatedApp, { adminBootstrap: OWNER })

      await test.step('APP-PAGES-CAPABILITY-GATE-001: the administrator receives everything', async () => {
        await signIn({ email: OWNER.email, password: OWNER.password })
        await page.goto('/members')
        await expect(page.locator('#invite-button')).toBeVisible()
      })

      await test.step('APP-PAGES-CAPABILITY-GATE-002: a console viewer keeps the frame, loses the writes', async () => {
        await signUp({ email: VIEWER.email, password: VIEWER.password, name: VIEWER.name })
        await executeQuery([promoteToViewerSql(VIEWER.email)])
        await signIn({ email: VIEWER.email, password: VIEWER.password })
        await page.goto('/members')
        await expect(page.locator('#console-frame')).toBeVisible()
        await expect(page.locator('#invite-button')).toHaveCount(0)
      })

      await test.step('APP-PAGES-CAPABILITY-GATE-003: an anonymous visitor receives neither', async () => {
        await page.context().clearCookies()
        await page.goto('/members')
        await expect(page.locator('#console-frame')).toHaveCount(0)
        await expect(page.locator('#invite-button')).toHaveCount(0)
      })

      await test.step('APP-PAGES-CAPABILITY-GATE-004: the gated markup is absent, not hidden', async () => {
        expect(await page.content()).not.toContain('/api/auth/admin/ban-user')
      })

      await test.step('APP-PAGES-CAPABILITY-GATE-005: the gate composes with roles by AND', async () => {
        await startServerWithSchema(
          {
            name: 'capability-and-roles-regression-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            pages: [
              {
                id: 'ops',
                name: 'ops',
                path: '/ops',
                meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
                components: [
                  {
                    type: 'text',
                    props: { id: 'both-gates' },
                    content: 'Both gates',
                    visibility: { roles: ['auditor'], capability: 'administer-accounts' },
                  },
                  {
                    type: 'text',
                    props: { id: 'capability-only' },
                    content: 'Capability only',
                    visibility: { capability: 'administer-accounts' },
                  },
                ],
              },
            ],
          },
          { adminBootstrap: OWNER }
        )
        await signIn({ email: OWNER.email, password: OWNER.password })
        await page.goto('/ops')
        await expect(page.locator('#capability-only')).toBeVisible()
        await expect(page.locator('#both-gates')).toBeHidden()
      })

      await test.step('APP-PAGES-CAPABILITY-GATE-006: an unknown capability is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'unknown-capability-regression-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              id: 'ops',
              name: 'ops',
              path: '/ops',
              meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
              components: [
                {
                  type: 'text',
                  content: 'Reserved',
                  visibility: { capability: 'administer-account' },
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/CallerCapability/)
      })
    }
  )
})
