/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for alternating a page BODY on whether a declared capability can
 * actually RUN on this deployment.
 *
 * Source: src/domain/models/app/pages/components/visibility.ts — `runtime`, `unlessRuntime`
 * Source: src/domain/models/app/requires-ai.ts — `appRequiresAi`
 * Source: src/domain/models/process-env/ai/ai-providers.ts — `isAiProviderConfigured`
 *
 * Validates: US-PAGES-ACCESS-COMPONENT-RUNTIME-GATE
 *
 * `declares` asks what the app DECLARES, and its purity is what lets the gate
 * run inside a synchronous render pass. It is also not enough for one shape: an
 * app declaring three agents on a host with no `AI_PROVIDER` has declared AI and
 * cannot run it, so `declares: 'agents'` renders a composer whose only possible
 * outcome is a panel saying it is unavailable.
 *
 * The engine already draws this line. `startup-degradation-phases.ts` opens its
 * AI phase with `if (!appRequiresAi(app) || isAiProviderConfigured(process.env))
 * return []` — the DEC-057 "inert vs active" signal, and the source of the
 * `⚠ AI disabled` startup warning. This key surfaces that conjunction to config;
 * it does not invent it.
 *
 * ─── WHICH ASSERTIONS DISCRIMINATE ─────────────────────────────────────────
 *
 * `-001` and `-002` are a PAIR over the same page definition, and neither is meaningful alone: a
 * page that ignored the gate would render both halves on both deployments. `-003` pins that the
 * predicate is the ENVIRONMENT alone: every app carries the built-in System Agent, so an app
 * declaring no AI surface still has
 * something a provider can run. `-005` is the criterion that justifies the key existing at all: it
 * serves ONE page carrying a `declares` component beside a `runtime` component
 * to ONE app and asserts they DISAGREE.
 *
 * ─── HOW THE TWO DEPLOYMENTS DIFFER ────────────────────────────────────────
 *
 * `AI_PROVIDER` is set by DEFAULT in every E2E server: `startCliServer` spreads
 * `new AiTestHelper().getEnv()` into the child environment. The unconfigured case is `{ env: {
 * AI_PROVIDER: '' } }`, which wins because
 * `...options?.env` is spread AFTER `...aiEnv` — the same idiom
 * `specs/ai/chat/cross-cutting.spec.ts` already uses for its 503 step.
 */

const AGENT = {
  name: 'assistant',
  role: 'member',
  systemPrompt: 'You answer questions about this instance.',
} as const

/** The env override that leaves the mock server running but names no provider. */
const NO_PROVIDER = { env: { AI_PROVIDER: '' } } as const

/**
 * One page, two heroes. The composer where AI can run, the search trigger where
 * it cannot — which is exactly the Welcome page of the operator console, and the
 * shape `declares: 'agents'` alone gets wrong on a provider-less host.
 */
const alternatingPage = {
  id: 'welcome',
  name: 'welcome',
  path: '/welcome',
  meta: { lang: 'en-US', title: 'Welcome', description: 'Console home' },
  components: [
    { type: 'text', element: 'h1', props: { id: 'greeting' }, content: 'Good afternoon' },
    {
      type: 'text',
      props: { id: 'composer' },
      content: 'Ask the assistant about this instance',
      visibility: { runtime: 'ai' },
    },
    {
      type: 'text',
      props: { id: 'search-hero' },
      content: 'Search this instance',
      visibility: { unlessRuntime: 'ai' },
    },
  ],
} as const

/** Declares AI (one agent is enough for `appRequiresAi`). */
const declaringApp = {
  name: 'runtime-gate-declaring-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  agents: [AGENT],
  pages: [alternatingPage],
} as const

/** Declares no AI surface at all: no agents, no ai fields, no ai actions. */
const bareApp = {
  name: 'runtime-gate-bare-app',
  pages: [alternatingPage],
} as const

test.describe('US-PAGES-ACCESS-COMPONENT-RUNTIME-GATE: component runtime gate', () => {
  test(
    'APP-PAGES-RUNTIME-GATE-001: an app declaring AI on a host with a provider gets the runtime half',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app declaring one agent, on a host whose AI_PROVIDER is set
      // (the fixture's default)
      await startServerWithSchema(declaringApp)

      // WHEN: the alternating page is served
      await page.goto('/welcome')

      // THEN: the page is reachable — not the 404 `page.requires` would give —
      // and carries the composer only
      await expect(page.locator('#greeting')).toBeVisible()
      await expect(page.locator('#composer')).toBeVisible()
      await expect(page.locator('#search-hero')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RUNTIME-GATE-002: the same page with no provider configured swaps to the unlessRuntime half',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the SAME app and the SAME page — only the environment differs.
      // This is the case `declares: 'agents'` cannot answer: the app declares an agent, so
      // `declares` renders a composer that can only fail.
      await startServerWithSchema(declaringApp, NO_PROVIDER)

      // WHEN: the page is served
      await page.goto('/welcome')

      // THEN: still reachable, still greeted, and the heroes have swapped
      await expect(page.locator('#greeting')).toBeVisible()
      await expect(page.locator('#search-hero')).toBeVisible()
      await expect(page.locator('#composer')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RUNTIME-GATE-003: an app declaring no AI surface still gets the runtime half on a host with a provider, because the built-in System Agent can answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a provider IS configured, and the app declares nothing that
      // needs one — no agent, no AI field, no AI action. Every app carries the built-in System
      // Agent (a prompt describing the app, read-only tools over its tables), so there IS something
      // to run: the gate reads
      // the environment alone. An implementation ANDing in `appRequiresAi(app)` would serve the
      // search hero here.
      await startServerWithSchema(bareApp)

      // WHEN: the page is served
      await page.goto('/welcome')

      // THEN: the composer, not the search hero.
      await expect(page.locator('#composer')).toBeVisible()
      await expect(page.locator('#search-hero')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RUNTIME-GATE-004: the unmet half is EXCLUDED from the HTML, not hidden',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the declaring app on a provider-less host
      await startServerWithSchema(declaringApp, NO_PROVIDER)

      // WHEN: the document is fetched
      await page.goto('/welcome')
      const html = await page.content()

      // THEN: the composer's copy is absent from the source, not shipped with
      // `display: none`. Two reasons it must exclude: a CSS-hidden composer
      // tells a reader-of-source the instance can run AI when it cannot, and
      // the real composer is an ISLAND — hiding it still ships the mount and
      // its `data-island-props` payload to a host that can never serve it.
      expect(html).toContain('Search this instance')
      expect(html).not.toContain('Ask the assistant about this instance')
    }
  )

  test(
    'APP-PAGES-RUNTIME-GATE-005: declares renders where runtime does not — the discriminating control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: ONE page carrying both gates, on ONE app: an agent is declared,
      // no provider is configured. This is the whole case for the key existing: the two questions
      // have different answers.
      await startServerWithSchema(
        {
          name: 'runtime-vs-declares-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          agents: [AGENT],
          pages: [
            {
              id: 'compare',
              name: 'compare',
              path: '/compare',
              meta: { lang: 'en-US', title: 'Compare', description: 'Two gates, one host' },
              components: [
                {
                  type: 'text',
                  props: { id: 'by-declaration' },
                  content: 'This instance declares an agent',
                  visibility: { declares: 'agents' },
                },
                {
                  type: 'text',
                  props: { id: 'by-runtime' },
                  content: 'This instance can run an agent',
                  visibility: { runtime: 'ai' },
                },
              ],
            },
          ],
        },
        NO_PROVIDER
      )

      // WHEN: the page is served
      await page.goto('/compare')

      // THEN: they disagree. `declares` is satisfied by the declaration alone;
      // `runtime` demands that the declaration be runnable here.
      await expect(page.locator('#by-declaration')).toBeVisible()
      await expect(page.locator('#by-runtime')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-RUNTIME-GATE-006: an unknown runtime capability is refused at boot rather than never being met',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a value outside the closed set. `storage` is not a member of the set, so it
      // names nothing.
      const boot = startServerWithSchema({
        name: 'unknown-runtime-app',
        pages: [
          {
            id: 'ops',
            name: 'ops',
            path: '/ops',
            meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
            components: [{ type: 'text', content: 'Reserved', visibility: { runtime: 'storage' } }],
          },
        ],
      })

      // THEN: refused offline, naming the closed set. An open string would make
      // this a component that silently never renders with nothing saying why.
      // The assertion names `RuntimeCapability`, so an unknown-KEY refusal does not satisfy it.
      await expect(boot).rejects.toThrow(/RuntimeCapability/)
    }
  )

  test(
    'APP-PAGES-RUNTIME-GATE-007: naming the same capability in both halves is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: both polarities of the same capability on ONE component.
      // AI either runs here or it does not, so this renders on no instance at
      // all — the opposite of what its author wrote, and invisible at runtime.
      // Same shape as the `declares` + `unlessDeclares` rule.
      const boot = startServerWithSchema({
        name: 'contradictory-runtime-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        agents: [AGENT],
        pages: [
          {
            id: 'ops',
            name: 'ops',
            path: '/ops',
            meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
            components: [
              {
                type: 'text',
                content: 'Never',
                visibility: { runtime: 'ai', unlessRuntime: 'ai' },
              },
            ],
          },
        ],
      })

      // THEN: refused at boot, naming the capability that can never be both
      await expect(boot).rejects.toThrow(/ai/)
    }
  )

  test(
    'APP-PAGES-RUNTIME-GATE-008: runtime email draws its component only where outgoing mail is configured, and unlessRuntime email only where it is not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a studio's newsletter page, whose sign-up form can only end in a
      // confirmation email, beside the line that replaces it where no mail can
      // leave. The SAME page serves both deployments; only the env differs.
      const newsletterApp = {
        name: 'runtime-gate-email-app',
        pages: [
          {
            id: 'newsletter',
            name: 'newsletter',
            path: '/newsletter',
            meta: { lang: 'en-US', title: 'Newsletter', description: 'Studio news' },
            components: [
              { type: 'text', element: 'h1', props: { id: 'title' }, content: 'Studio news' },
              {
                type: 'text',
                props: { id: 'mail-signup' },
                content: 'Get the monthly letter by email',
                visibility: { runtime: 'email' },
              },
              {
                type: 'text',
                props: { id: 'no-mail-note' },
                content: 'The monthly letter is posted on this page',
                visibility: { unlessRuntime: 'email' },
              },
            ],
          },
        ],
      } as const

      // WHEN: it is served on a host whose outgoing mail is configured (the
      // fixture wires an SMTP host by default)
      await startServerWithSchema(newsletterApp)
      await page.goto('/newsletter')

      // THEN: the sign-up half is drawn, and the alternative is not in the HTML
      await expect(page.locator('#title')).toBeVisible()
      await expect(page.locator('#mail-signup')).toBeVisible()
      await expect(page.locator('#no-mail-note')).toHaveCount(0)

      // WHEN: the same page is served on a host with no outgoing mail
      await startServerWithSchema(newsletterApp, { env: { SMTP_HOST: '' } })
      await page.goto('/newsletter')

      // THEN: the halves have swapped, the page itself still answering
      await expect(page.locator('#title')).toBeVisible()
      await expect(page.locator('#no-mail-note')).toBeVisible()
      await expect(page.locator('#mail-signup')).toHaveCount(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-RUNTIME-GATE-REGRESSION: one page serves a provider-backed host and a bare one with opposite bodies, disagrees with declares, and refuses a typo and a contradiction',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the declaring app on a host with a provider
      await startServerWithSchema(declaringApp)

      await test.step('APP-PAGES-RUNTIME-GATE-001: the runnable host gets the composer', async () => {
        await page.goto('/welcome')
        await expect(page.locator('#composer')).toBeVisible()
        await expect(page.locator('#search-hero')).toHaveCount(0)
      })

      await test.step('APP-PAGES-RUNTIME-GATE-003: an app declaring no AI still gets the composer, through the System Agent', async () => {
        await startServerWithSchema(bareApp)
        await page.goto('/welcome')
        await expect(page.locator('#composer')).toBeVisible()
        await expect(page.locator('#search-hero')).toHaveCount(0)
      })

      await test.step('APP-PAGES-RUNTIME-GATE-002 + APP-PAGES-RUNTIME-GATE-004: no provider swaps the heroes, by exclusion', async () => {
        await startServerWithSchema(declaringApp, NO_PROVIDER)
        await page.goto('/welcome')
        await expect(page.locator('#search-hero')).toBeVisible()
        await expect(page.locator('#composer')).toHaveCount(0)
        expect(await page.content()).not.toContain('Ask the assistant about this instance')
      })

      await test.step('APP-PAGES-RUNTIME-GATE-005: `declares` and `runtime` disagree on the same host', async () => {
        await startServerWithSchema(
          {
            name: 'runtime-vs-declares-regression-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            agents: [AGENT],
            pages: [
              {
                id: 'compare',
                name: 'compare',
                path: '/compare',
                meta: { lang: 'en-US', title: 'Compare', description: 'Two gates, one host' },
                components: [
                  {
                    type: 'text',
                    props: { id: 'by-declaration' },
                    content: 'This instance declares an agent',
                    visibility: { declares: 'agents' },
                  },
                  {
                    type: 'text',
                    props: { id: 'by-runtime' },
                    content: 'This instance can run an agent',
                    visibility: { runtime: 'ai' },
                  },
                ],
              },
            ],
          },
          NO_PROVIDER
        )
        await page.goto('/compare')
        await expect(page.locator('#by-declaration')).toBeVisible()
        await expect(page.locator('#by-runtime')).toHaveCount(0)
      })

      await test.step('APP-PAGES-RUNTIME-GATE-006: a value outside the closed set is refused at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'unknown-runtime-regression-app',
            pages: [
              {
                id: 'ops',
                name: 'ops',
                path: '/ops',
                meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
                components: [
                  { type: 'text', content: 'Reserved', visibility: { runtime: 'storage' } },
                ],
              },
            ],
          })
        ).rejects.toThrow(/RuntimeCapability/)
      })

      await test.step('APP-PAGES-RUNTIME-GATE-007: both polarities of one capability are refused at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'contradictory-runtime-regression-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            agents: [AGENT],
            pages: [
              {
                id: 'ops',
                name: 'ops',
                path: '/ops',
                meta: { lang: 'en-US', title: 'Ops', description: 'Operations' },
                components: [
                  {
                    type: 'text',
                    content: 'Never',
                    visibility: { runtime: 'ai', unlessRuntime: 'ai' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/ai/)
      })

      await test.step('APP-PAGES-RUNTIME-GATE-008: runtime email swaps a page body with the outgoing-mail configuration', async () => {
        const newsletterApp = {
          name: 'runtime-gate-email-regression-app',
          pages: [
            {
              id: 'newsletter',
              name: 'newsletter',
              path: '/newsletter',
              meta: { lang: 'en-US', title: 'Newsletter', description: 'Studio news' },
              components: [
                {
                  type: 'text',
                  props: { id: 'mail-signup' },
                  content: 'Get the monthly letter by email',
                  visibility: { runtime: 'email' },
                },
                {
                  type: 'text',
                  props: { id: 'no-mail-note' },
                  content: 'The monthly letter is posted on this page',
                  visibility: { unlessRuntime: 'email' },
                },
              ],
            },
          ],
        } as const
        await startServerWithSchema(newsletterApp)
        await page.goto('/newsletter')
        await expect(page.locator('#mail-signup')).toBeVisible()
        await expect(page.locator('#no-mail-note')).toHaveCount(0)

        await startServerWithSchema(newsletterApp, { env: { SMTP_HOST: '' } })
        await page.goto('/newsletter')
        await expect(page.locator('#no-mail-note')).toBeVisible()
        await expect(page.locator('#mail-signup')).toHaveCount(0)
      })
    }
  )
})
