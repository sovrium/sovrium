/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for SESSION-BOUND OPERATOR IDENTITY — an app chrome naming the
 * person it is serving, declaratively.
 *
 * User Story: US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SESSION-IDENTITY
 * Source: src/domain/models/app/pages/components/session-binding.ts
 *   src/presentation/render/registry/text-components.tsx
 *   src/presentation/render/registry/island-overlay-props-builders.ts
 *
 * ─── THE BINDING AND ITS REACH ─────────────────────────────────────────────
 *
 * `session-binding.ts` publishes `SessionFieldSchema` (`email | name | role |
 * id`) and documents `$session.<field>` as a string convention resolved
 * client-side. `session-resolver.ts` fetches `GET /api/auth/get-session` and
 * resolves every token, with an anonymous caller resolving to the EMPTY string.
 * `session-bound-text.spec.ts` holds it for text.
 *
 * Two more surfaces an app chrome is built from carry it:
 *
 *   1. `dropdown-menu.triggerLabel` — so the affordance that opens an account menu names its
 *   holder;
 *   2. `avatar.src` / `avatar.label` — so the one component whose whole job is "a person as a
 *   picture" can be pointed at the person who is signed in.
 *
 * Neither needs a schema change. Both fields are already `Schema.String`, and
 * `session-binding.ts` says so in terms: *"No schema change is needed for the
 * token: the host fields are already `Schema.String` / `Schema.Unknown`."*
 *
 * ─── THE SECURITY POSTURE THIS PINS ────────────────────────────────────────
 *
 * Resolution stays CLIENT-side, from the caller's own session, and the SSR
 * placeholder is identity-free. That is not an implementation detail to be
 * optimised into a server render later: a page carrying a server-resolved
 * identity is cacheable, and a cached identity is one user's name served to the
 * next. `-004` asserts the served bytes, before any script runs, name nobody —
 * so the invariant is pinned from outside the implementation that keeps it.
 */

const OPERATOR = {
  email: 'ada@example.com',
  password: 'OperatorPass123!',
  name: 'Ada Lovelace',
}

/**
 * A console chrome whose footer names its operator.
 *
 * The trigger is a LABEL bound to the session and the avatar is its sibling,
 * which is the shape that needs no new schema — see the user story for the composition alternative.
 *
 * The page is PUBLIC on purpose. An anonymous visit must reach the same markup
 * so `-004` proves the identity is absent rather than merely gated.
 */
const operatorChromeApp = {
  name: 'operator-identity-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: '1',
      name: 'console',
      path: '/',
      meta: { lang: 'en-US', title: 'Console', description: 'An operator console' },
      components: [
        {
          type: 'container',
          props: { 'data-testid': 'operator-chip' },
          children: [
            {
              type: 'avatar',
              size: 'sm',
              src: '$session.image',
              label: '$session.name',
              props: { 'data-testid': 'operator-avatar' },
            },
            {
              type: 'text',
              element: 'span',
              session: 'email',
              props: { 'data-testid': 'operator-email' },
            },
            {
              type: 'dropdown-menu',
              props: { 'data-testid': 'operator-menu' },
              triggerLabel: '$session.name',
              menuItems: [
                { label: 'My account', action: { type: 'navigate', path: '/profile' } },
                { label: 'Sign out', action: { type: 'auth', method: 'logout' } },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The COMPOSED trigger (DEC-141).
 *
 * `dropdown-menu` joins `CONTAINER_TYPES`, so its `children` are its trigger —
 * and there is no ambiguity about which slot they fill, because the popup is
 * `menuItems`, a structured field of its own. This is the shape the console's sidebar
 * draws: avatar, name and email inside the affordance, over
 * a caret.
 */
const composedChromeApp = {
  name: 'operator-identity-composed-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: '1',
      name: 'console',
      path: '/',
      meta: { lang: 'en-US', title: 'Console', description: 'An operator console' },
      components: [
        {
          type: 'dropdown-menu',
          props: { 'data-testid': 'operator-menu' },
          // The accessible NAME stays a verb. A trigger announced as a person
          // tells a screen-reader user who they are, not what the control does.
          triggerLabel: 'Account',
          children: [
            {
              type: 'avatar',
              size: 'sm',
              src: '$session.image',
              label: '$session.name',
              props: { 'data-testid': 'composed-avatar' },
            },
            {
              type: 'text',
              element: 'span',
              session: 'name',
              props: { 'data-testid': 'composed-name' },
            },
            {
              type: 'text',
              element: 'span',
              session: 'email',
              props: { 'data-testid': 'composed-email' },
            },
          ],
          menuItems: [
            { label: 'My account', action: { type: 'navigate', path: '/profile' } },
            { label: 'Sign out', action: { type: 'auth', method: 'logout' } },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The console's own shape, in miniature: session-bound chrome drawn in the
 * page itself (a header naming the operator), AND a composed account menu —
 * an island mounted on its own — whose trigger carries a session-bound avatar,
 * name and email. Two places on one page asking the same question: who is
 * signed in.
 */
const twoPlacesChromeApp = {
  ...composedChromeApp,
  name: 'operator-identity-two-places-app',
  pages: [
    {
      ...composedChromeApp.pages[0],
      components: [
        {
          type: 'container',
          element: 'header',
          props: { 'data-testid': 'console-header' },
          children: [
            {
              type: 'text',
              element: 'span',
              session: 'name',
              props: { 'data-testid': 'header-name' },
            },
          ],
        },
        ...composedChromeApp.pages[0].components,
      ],
    },
  ],
} as const

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SESSION-IDENTITY: an app chrome names the caller it is serving', () => {
  test(
    'APP-PAGES-INTERACTIVE-SESSION-IDENTITY-001: a dropdown trigger bound to the session names the signed-in caller',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in operator on a console whose account menu is labelled
      // by its holder rather than by the word "Account"
      await startServerWithSchema(operatorChromeApp)
      await createAuthenticatedUser(OPERATOR)

      // WHEN: the console loads
      await page.goto('/')

      // THEN: the trigger carries their own name.
      const trigger = page.getByTestId('operator-menu').getByRole('button').first()
      await expect(trigger).toHaveText(OPERATOR.name)

      // AND — THE FAILURE THIS RULES OUT. An unresolved token must never reach
      // the reader. A trigger reading `$session.name` is worse than one reading
      // "Account": it looks like a bug to the operator and tells them nothing.
      await expect(trigger).not.toContainText('$session.')

      // AND: it is still a trigger. A label that grew a binding must not have
      // stopped opening the menu underneath it.
      await trigger.click()
      await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SESSION-IDENTITY-002: an avatar bound to the session degrades to the caller’s own initials',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in operator who has never uploaded a picture — the
      // common case, and the one a chrome has to survive
      await startServerWithSchema(operatorChromeApp)
      await createAuthenticatedUser(OPERATOR)

      // WHEN: the console loads
      await page.goto('/')

      // THEN: the avatar resolves its binding against the caller's own session
      // and lands on the rung of its own fall-back chain that fits. `avatar`
      // already declares that chain — `src` → `initials` → initials derived
      // from `label` → an empty disc — precisely so a null picture renders
      // something readable; binding the session to it is what makes the chain
      // do this job instead of a record's.
      const avatar = page.getByTestId('operator-avatar')
      await expect(avatar).toBeVisible()
      await expect(avatar).toHaveText('AL')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SESSION-IDENTITY-003: an unresolved picture token never reaches an image source',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the same operator, whose session carries no picture
      await startServerWithSchema(operatorChromeApp)
      await createAuthenticatedUser(OPERATOR)

      // WHEN: the console loads
      await page.goto('/')

      // THEN — THE FAILURE MODE A TOKEN IN AN ATTRIBUTE CREATES. A `$session.`
      // token in visible text is merely ugly; the same token in `src` is
      // requested as a relative URL and drawn as a broken image. The chain must
      // treat "no picture" as an ABSENCE, never as a literal, which is the one
      // thing `text`'s existing token handling does not have to get right.
      const avatar = page.getByTestId('operator-avatar')
      expect(
        await avatar.innerHTML(),
        'an unresolved token survived into the markup'
      ).not.toContain('$session.')
      await expect(avatar.locator('img')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SESSION-IDENTITY-004: the served bytes name nobody, so a cached page cannot leak one caller to the next',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an operator who HAS signed in, so an identity is genuinely
      // resolvable and this assertion is not passing on an empty database
      await startServerWithSchema(operatorChromeApp)
      await createAuthenticatedUser(OPERATOR)
      await page.goto('/')
      await expect(page.getByTestId('operator-email')).toHaveText(OPERATOR.email)

      // WHEN: the same route is read as BYTES, with no script run — which is
      // what a cache stores and what a crawler reads
      const served = await (await page.request.get('/')).text()

      // THEN: no identity is in them. Every value here is resolved client-side
      // from the caller's own session precisely so this holds; a server-rendered
      // name would be one user's identity sitting in another user's cache entry.
      expect(served, 'the served HTML carries the signed-in email').not.toContain(OPERATOR.email)
      expect(served, 'the served HTML carries the signed-in name').not.toContain(OPERATOR.name)

      // AND: the chrome is still drawn. The identity is absent, not the menu —
      // an anonymous caller meets a calm surface rather than a hole.
      expect(served).toContain('operator-menu')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SESSION-IDENTITY-REGRESSION: an operator sees their own identity in the chrome, and the served bytes never carry it',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      await test.step('Setup: a console chrome bound to the caller’s own session', async () => {
        await startServerWithSchema(operatorChromeApp)
      })

      await test.step('APP-PAGES-INTERACTIVE-SESSION-IDENTITY-004: the served bytes name nobody', async () => {
        const served = await (await page.request.get('/')).text()
        expect(served).toContain('operator-menu')
        expect(served).not.toContain(OPERATOR.email)
      })

      await test.step('APP-PAGES-INTERACTIVE-SESSION-IDENTITY-001: the trigger names the caller and still opens', async () => {
        await createAuthenticatedUser(OPERATOR)
        await page.goto('/')
        const trigger = page.getByTestId('operator-menu').getByRole('button').first()
        await expect(trigger).toHaveText(OPERATOR.name)
        await trigger.click()
        await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible()
        await page.keyboard.press('Escape')
      })

      await test.step('APP-PAGES-INTERACTIVE-SESSION-IDENTITY-002: the avatar degrades to derived initials', async () => {
        await expect(page.getByTestId('operator-avatar')).toHaveText('AL')
      })

      await test.step('APP-PAGES-INTERACTIVE-SESSION-IDENTITY-003: no unresolved token survives into the markup', async () => {
        expect(await page.getByTestId('operator-avatar').innerHTML()).not.toContain('$session.')
      })

      {
        await test.step('APP-PAGES-INTERACTIVE-SESSION-IDENTITY-REGRESSION-2: a composed trigger carries the operator, and a bare one draws the same chevron throughout — APP-PAGES-INTERACTIVE-SESSION-IDENTITY-005: the composed trigger holds avatar, name and email, and stays a trigger', async () => {
          await startServerWithSchema(composedChromeApp, { freshDatabase: true })
          await createAuthenticatedUser(OPERATOR)
          await page.goto('/')

          // Containment is the criterion — the same three nodes rendered as
          // siblings look identical and are a different control.
          const trigger = page.getByTestId('operator-menu').getByRole('button').first()
          await expect(trigger.getByTestId('composed-name')).toHaveText(OPERATOR.name)
          await expect(trigger.getByTestId('composed-email')).toHaveText(OPERATOR.email)
          await expect(trigger.getByTestId('composed-avatar')).toHaveText('AL')

          // The accessible name stays a verb even though it is no longer visible.
          await expect(trigger).toHaveAccessibleName(/account/i)

          // Still a trigger, and `children` did not leak into `menuItems`.
          await trigger.click()
          await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible()
          await expect(page.getByRole('menu').getByTestId('composed-avatar')).toHaveCount(0)
          await page.keyboard.press('Escape')
        })

        await test.step('APP-PAGES-INTERACTIVE-SESSION-IDENTITY-006: a trigger with no label draws the same chevron before and after hydration', async () => {
          await startServerWithSchema({
            name: 'bare-trigger-app',
            pages: [
              {
                id: '1',
                name: 'home',
                path: '/',
                meta: { lang: 'en-US', title: 'Home', description: 'Home' },
                components: [
                  {
                    type: 'dropdown-menu',
                    props: { 'data-testid': 'bare-menu' },
                    menuItems: [{ label: 'Sign out', action: { type: 'auth', method: 'logout' } }],
                  },
                ],
              },
            ],
          } as never)

          const CHEVRON = 'M4 6l4 4 4-4'
          const served = await (await page.request.get('/')).text()
          const ssrChevrons = served.split(CHEVRON).length - 1

          await page.goto('/')
          await expect(page.getByTestId('bare-menu').getByRole('button').first()).toBeVisible()

          // SSR and island must agree. The invariant lives upstream of both, in
          // `buildDropdownMenuProps` defaulting the label to 'Menu'.
          await expect(
            page.locator(`svg path[d="${CHEVRON}"]`),
            'the trigger gained or lost a chevron on hydration'
          ).toHaveCount(ssrChevrons)
        })

        await test.step('APP-PAGES-INTERACTIVE-SESSION-IDENTITY-007: the header and the account menu name the caller from one session read', async () => {
          await startServerWithSchema(twoPlacesChromeApp, { freshDatabase: true })
          await createAuthenticatedUser(OPERATOR)
          const sessionReads: string[] = []
          page.on('request', (request) => {
            if (new URL(request.url()).pathname === '/api/auth/get-session')
              sessionReads.push(request.url())
          })
          await page.goto('/')
          await expect(page.getByTestId('header-name')).toHaveText(OPERATOR.name)
          const trigger = page.getByTestId('operator-menu').getByRole('button').first()
          await expect(trigger.getByTestId('composed-name')).toHaveText(OPERATOR.name)
          await expect(trigger.getByTestId('composed-avatar')).toHaveText('AL')
          // A quiet window rather than networkidle: a late reader (a lazily mounted
          // island, ~400 ms after load) is what this count exists to catch.
          await page.waitForTimeout(1500)
          expect(sessionReads).toHaveLength(1)
        })
      }
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SESSION-IDENTITY-005: a composed trigger holds the operator’s avatar, name and email, and stays a trigger',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in operator on a console whose account menu is authored
      // as a composition rather than a label
      await startServerWithSchema(composedChromeApp)
      await createAuthenticatedUser(OPERATOR)

      // WHEN: the console loads
      await page.goto('/')

      // THEN: all three are drawn INSIDE the trigger, not beside it. The
      // containment is the criterion — a chrome that renders the same three
      // nodes as siblings looks identical in a screenshot and is a different
      // control, because only one of them opens the menu.
      const trigger = page.getByTestId('operator-menu').getByRole('button').first()
      await expect(trigger.getByTestId('composed-avatar')).toBeVisible()
      await expect(trigger.getByTestId('composed-name')).toHaveText(OPERATOR.name)
      await expect(trigger.getByTestId('composed-email')).toHaveText(OPERATOR.email)

      // AND: the session reaches every one of them. The avatar lands on its
      // derived-initials rung for an operator with no picture, which is the
      // rung most operators land on.
      await expect(trigger.getByTestId('composed-avatar')).toHaveText('AL')

      // AND — THE ACCESSIBLE NAME IS STILL A VERB. Composing content into a
      // button ordinarily REPLACES its accessible name with that content, so a
      // screen reader would announce "Ada Lovelace ada@example.com" where the
      // reader needs "Account". The authored `triggerLabel` must survive as the
      // name even though it is no longer the visible text.
      await expect(trigger).toHaveAccessibleName(/account/i)

      // AND: it is still a trigger. Children must not have cost it its job.
      await trigger.click()
      await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible()

      // AND: the popup is still the popup. `menuItems` and `children` name two
      // different slots, and a renderer that merged them would put the avatar
      // in the menu.
      await expect(page.getByRole('menu').getByTestId('composed-avatar')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SESSION-IDENTITY-006: a trigger with no label draws the same chevron before and after hydration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a dropdown declaring NEITHER a triggerLabel nor children. The
      // schema permits it — `triggerLabel` is `Schema.optional` — and the
      // renderer defaults the visible text to "Menu".
      await startServerWithSchema({
        name: 'bare-trigger-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Home' },
            components: [
              {
                type: 'dropdown-menu',
                props: { 'data-testid': 'bare-menu' },
                menuItems: [{ label: 'Sign out', action: { type: 'auth', method: 'logout' } }],
              },
            ],
          },
        ],
      } as never)

      // WHEN: the served bytes are read, before any script runs
      const served = await (await page.request.get('/')).text()
      // The chevron carries no marker of its own, so it is counted by its
      // path geometry — the one part of it that is stable across both
      // renderers and not shared with any other glyph in the trigger.
      const CHEVRON = 'M4 6l4 4 4-4'
      const ssrChevrons = served.split(CHEVRON).length - 1

      // AND: the same page is loaded and hydrated
      await page.goto('/')
      const trigger = page.getByTestId('bare-menu').getByRole('button').first()
      await expect(trigger).toBeVisible()

      // THEN — SSR AND ISLAND MUST AGREE.
      //
      // The server draws the chevron unconditionally (`island-overlay-components.tsx`) while the
      // hydrated trigger draws it only when `triggerLabel !== undefined`
      // (`menu-trigger-content.tsx`), and `dropdown-menu.ts` declares the label `Schema.optional`.
      //
      // They agree because `buildDropdownMenuProps` DEFAULTS the label to 'Menu' before the island
      // ever sees it.
      //
      // Delete that default, a reasonable-looking cleanup since the schema says the field is
      // optional, and a label-less dropdown would paint a chevron and then lose it, silently.
      //
      // WHICH of the two is right is not asserted here, deliberately: a chevron
      // on a bare "Menu" button and no chevron are both defensible. What is not
      // defensible is drawing one and then removing it under the reader.
      await expect(
        page.locator(`svg path[d="${CHEVRON}"]`),
        'the trigger gained or lost a chevron on hydration'
      ).toHaveCount(ssrChevrons)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-SESSION-IDENTITY-007: the page chrome and an account menu mounted on its own both name the caller from one session read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in operator on a console naming them twice — once in
      // the page's own header, once inside the account menu's trigger
      await startServerWithSchema(twoPlacesChromeApp)
      await createAuthenticatedUser(OPERATOR)
      const sessionReads: string[] = []
      page.on('request', (request) => {
        if (new URL(request.url()).pathname === '/api/auth/get-session')
          sessionReads.push(request.url())
      })

      // WHEN: the console loads and both places have drawn the operator
      await page.goto('/')
      await expect(page.getByTestId('header-name')).toHaveText(OPERATOR.name)
      const trigger = page.getByTestId('operator-menu').getByRole('button').first()
      await expect(trigger.getByTestId('composed-name')).toHaveText(OPERATOR.name)
      await expect(trigger.getByTestId('composed-avatar')).toHaveText('AL')
      // A quiet window rather than networkidle: a late reader (a lazily mounted
      // island, ~400 ms after load) is what this count exists to catch.
      await page.waitForTimeout(1500)

      // THEN: the session was read ONCE for the page. The caller does not change
      // between the header and the menu; a second read is a second round trip
      // and a second session lookup for an answer the page already holds.
      expect(sessionReads, 'one session read per page load').toHaveLength(1)
    }
  )
})
