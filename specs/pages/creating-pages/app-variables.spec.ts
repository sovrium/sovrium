/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as httpRequest } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E specs for `$app.*` — the app's own facts, referenceable in any string.
 *
 * Source: src/domain/models/app/pages/vars.ts
 * Source: src/presentation/render/resolve/query-props-resolver.ts
 * Source: src/domain/models/app/pages/page-cacheability.ts
 *
 * What app is serving a page is a fact of its own. `vars` are fixed at author time, `$query.*`
 * reads the URL, `$t:` reads the translation catalogue — none of them can say "the name of this
 * app" or "the address this instance answers on". Without `$app.*`, a page wanting its own product
 * name in the chrome would hardcode it, and every copy would go stale independently.
 *
 * That is a mild annoyance for a standalone app and a hard block for an
 * EMBEDDED one: a console mounted into an operator's app must print the
 * OPERATOR's name and the OPERATOR's origin, neither of which its own config
 * can contain.
 *
 * Five tokens, and the set is closed for the same reason `$query`'s is — an
 * open path expression over the config would put arbitrary config values,
 * secrets included, one typo away from a rendered page:
 *
 *  - `$app.name`     — the serving app's config name (an npm-style slug)
 *  - `$app.label`    — that name in display form, title-cased
 *  - `$app.version`  — its declared version
 *  - `$app.origin`   — the scheme + host this request arrived on
 *  - `$app.basePath` — the base this app is being SERVED at
 *
 * `$app.origin` is per-REQUEST, which makes a page that references it
 * host-dependent and therefore not servable from the path-keyed page cache;
 * `-006` is that property in behavioural form.
 *
 * `$app.basePath` is the other half of that address, and it exists because a page can LINK
 * mount-portably but needs it to PRINT its own route. `mount-hrefs.ts` rewrites the head of every
 * navigation key and deliberately leaves `content` alone — a path a page prints as text is not a
 * link, and a walk that prefixed every string would corrupt prose containing a slash. `-008` is the
 * standalone half (an empty base is an ANSWER, and must substitute rather than survive as a
 * literal); `ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT-014` is the mounted half, where the two halves of
 * the claim can actually differ.
 */

const appVarsApp = {
  name: 'acme-console',
  version: '2.4.0',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'A page printing its own app facts' },
      components: [
        { type: 'text', element: 'h1', props: { id: 'brand' }, content: '$app.label' },
        { type: 'text', element: 'p', props: { id: 'slug' }, content: '$app.name' },
        { type: 'text', element: 'p', props: { id: 'release' }, content: 'Version $app.version' },
        { type: 'text', element: 'p', props: { id: 'address' }, content: 'Serving $app.origin' },
      ],
    },
  ],
} as const

/**
 * The admin this spec signs in as. It is needed for the ORACLE alone —
 * `GET /api/admin/config/version` is admin-gated — and not for the token, which
 * resolves server-side on a public page like every other `$app.*`.
 */
const ENGINE_ADMIN = {
  email: 'engine-admin@example.com',
  password: 'AdminPass123!',
  name: 'Engine Admin',
}

/** GET `/` on the fixture listener with a proxy's forwarding headers, spelled by hand. */
const getThroughProxy = async (
  page: Page,
  headers: Readonly<Record<string, string>>
): Promise<string> => {
  const { hostname, port } = new URL(page.url())
  return new Promise<string>((resolve, reject) => {
    const outgoing = httpRequest(
      { hostname, port, path: '/', method: 'GET', headers: { accept: 'text/html', ...headers } },
      (incoming) => {
        const chunks: Buffer[] = []
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
        incoming.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        incoming.on('error', reject)
      }
    )
    outgoing.on('error', reject)
    outgoing.end()
  })
}

/**
 * An app whose pages name the app in their HEAD, once directly and once through
 * the `$t:` translation their title names — two spellings resolved on two
 * paths, so -014 reads both.
 */
const headTitleApp = {
  name: 'acme-crm',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: {
        'meta.records': '$app.label — Records',
        'meta.recordsBlurb': 'Every record kept by $app.label',
      },
      fr: {
        'meta.records': '$app.label — Enregistrements',
        'meta.recordsBlurb': 'Tous les enregistrements tenus par $app.label',
      },
    },
  },
  components: [
    { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
  ],
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: {
        lang: 'en-US',
        title: '$app.label — Home',
        description: 'The front door of $app.label',
      },
      components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
    },
    {
      id: 'records',
      name: 'records',
      path: '/records',
      meta: { title: '$t:meta.records', description: '$t:meta.recordsBlurb' },
      components: [
        { component: 'language-switcher' },
        { type: 'text', element: 'h1', content: 'Records' },
      ],
    },
  ],
} as const

test.describe('US-PAGES-CREATING-PAGES-APP-VARS: App Variables', () => {
  test(
    'APP-PAGES-APP-VARS-001: $app.label and $app.name print the app serving the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app that names itself once, in config
      await startServerWithSchema(appVarsApp)

      // WHEN: a page referencing $app.name is served
      await page.goto('/')

      // THEN: the heading carries the app's own name in its DISPLAY form, and
      // the raw identifier is available separately. Two tokens because a config
      // `name` is an npm-style slug — right in a URL or an id, wrong in chrome —
      // and title-casing it at every call site is the copy-paste this ends.
      await expect(page.locator('#brand')).toHaveText('Acme Console')
      await expect(page.locator('#slug')).toHaveText('acme-console')
    }
  )

  test(
    'APP-PAGES-APP-VARS-013: $app.label prints the declared display name while $app.name keeps the identifier',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same page, served by an app that declares how people read
      // its name — a casing title-casing cannot produce
      await startServerWithSchema({ ...appVarsApp, displayName: 'ACME Operations Console' })

      // WHEN: the page is served
      await page.goto('/')

      // THEN: the display form is the declared one, and the slug is untouched
      await expect(page.locator('#brand')).toHaveText('ACME Operations Console')
      await expect(page.locator('#slug')).toHaveText('acme-console')
    }
  )

  test(
    'APP-PAGES-APP-VARS-014: $app.* resolves in a page’s meta title and description, including inside the $t: translation they name, in every language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app that names itself once, in config, and two pages whose
      // head names the app:
      //
      //  - `/` spells the reference DIRECTLY in `meta.title` / `meta.description`
      //  - `/records` names a `$t:` key whose TRANSLATION carries the reference,
      //    in both languages — the shape an embedded console is authored in,
      //    where one catalogue serves every host and only the host's name differs
      //
      // ─── WHY BOTH SPELLINGS ARE ONE CRITERION ───────────────────────────────
      //
      // A `$t:` title is translated LATE — after the page tree's `$app` pass has
      // run — so a fix that widened the walk to `page.meta` would satisfy the
      // direct page and still ship `$app.label — Records` to every tab of the
      // second. The reader cannot tell the two authoring shapes apart; neither
      // may the engine.
      //
      // ─── WHY THREE CHANNELS ARE READ ────────────────────────────────────────
      //
      // A page's title reaches the reader three ways: the server's `<title>`, the
      // client's language repaint (`document.title` set from the page's i18n
      // metadata after a switch), and the meta description. Each is built on a
      // different path, so each is asserted — a server-only fix leaves the
      // literal in the tab the moment the reader picks French.
      await startServerWithSchema(headTitleApp)

      // WHEN: the page spelling the reference directly is requested
      const home = await (await page.request.get('/')).text()

      // THEN: the SERVER's head names the app — read off the response body, so a
      // client repaint cannot make it pass
      expect(home).toContain('<title>Acme Crm — Home</title>')
      expect(home).toMatch(/<meta name="description" content="The front door of Acme Crm"/)
      expect(home).not.toContain('$app.')

      // WHEN: the page whose title is a translation is requested
      const records = await (await page.request.get('/records')).text()

      // THEN: the translation's reference resolved too, and no literal is left
      // anywhere in the document — not in the head, not in the i18n metadata the
      // client repaints from
      expect(records).toContain('<title>Acme Crm — Records</title>')
      expect(records).toMatch(/<meta name="description" content="Every record kept by Acme Crm"/)
      expect(records).not.toContain('$app.')

      // AND: the document the reader holds says the same once the client has run
      await page.goto('/records')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Records')
      await expect(page).toHaveTitle('Acme Crm — Records')

      // WHEN: the reader switches to French in place
      await page.getByTestId('language-switcher').click()
      await page.getByTestId('language-option-fr-FR').click()

      // THEN: the client's repaint names the app as well — the French sentence,
      // the same name
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      await expect(page).toHaveTitle('Acme Crm — Enregistrements')
      await expect(page.locator('meta[name="description"]')).toHaveAttribute(
        'content',
        'Tous les enregistrements tenus par Acme Crm'
      )
    }
  )

  test(
    'APP-PAGES-APP-VARS-002: $app.version prints the declared version, and resolves to nothing when there is none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app declaring a version
      await startServerWithSchema(appVarsApp)
      await page.goto('/')

      // THEN: it is printed
      await expect(page.locator('#release')).toHaveText('Version 2.4.0')

      // WHEN: the same page is served by an app that declares no version
      await startServerWithSchema({
        name: 'unversioned-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'No version declared' },
            components: [
              {
                type: 'text',
                element: 'p',
                props: { id: 'release' },
                content: 'Version $app.version',
              },
            ],
          },
        ],
      })
      await page.goto('/')

      // THEN: the token resolves to nothing rather than surviving as a literal.
      // `version` is the ONE name in the closed set whose absence is a legal,
      // permanent property of a VALID config — so a surviving `$app.version`
      // would fire on correct input, which is noise rather than a signal. The
      // other three keep surviving; -003 and -004 hold that line.
      await expect(page.locator('#release')).toHaveText('Version')
    }
  )

  test(
    'APP-PAGES-APP-VARS-007: an undeclared $app.version leaves a structured island prop parseable, not poisoned by the literal',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a console shell authored as CONFIG, which is how the admin
      // dashboard passes the OPERATOR's version to its sidebar island: the
      // token sits inside a JSON string, not in page copy. This is the case a
      // surviving literal cannot teach anyone anything — there is no reader,
      // only a `JSON.parse` and a downstream "no version declared" fall-back.
      await startServerWithSchema({
        name: 'unversioned-console',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'A console shell with no version' },
            components: [
              {
                type: 'container',
                props: {
                  id: 'shell',
                  'data-island-props':
                    '{"appName":"$app.name","appVersion":"$app.version","collapsed":true}',
                },
                children: [{ type: 'text', element: 'p', content: 'Loading' }],
              },
            ],
          },
        ],
      })

      // WHEN: the page is served
      await page.goto('/')
      const raw = await page.locator('#shell').getAttribute('data-island-props')

      // THEN: the prop parses, and the version reads as UNSET — an empty string,
      // the value every consumer's fall-back already tests for. A literal `$app.version` would
      // arrive as a non-empty string each consumer takes for a real version, and a console with no
      // declared version would render the token itself in its brand chip.
      const props = JSON.parse(raw ?? '{}') as Record<string, unknown>
      expect(props['appVersion']).toBe('')
      expect(props['appName']).toBe('unversioned-console')

      // AND: the literal never reaches the document at all
      expect(await page.content()).not.toContain('$app.version')
    }
  )

  test(
    'APP-PAGES-APP-VARS-003: $app.origin prints the address this request arrived on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app printing its own origin
      await startServerWithSchema(appVarsApp)

      // WHEN: the page is served
      await page.goto('/')

      // THEN: it prints the origin the browser actually used — the value only
      // the live request knows, which is why it cannot be a config constant
      const { origin } = new URL(page.url())
      await expect(page.locator('#address')).toHaveText(`Serving ${origin}`)
    }
  )

  test(
    'APP-PAGES-APP-VARS-004: an undeclared $app token is left verbatim',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page reaching for a fact outside the closed set
      await startServerWithSchema({
        name: 'acme-console',
        description: 'A secret-adjacent field the page must not be able to read',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Reaching outside the set' },
            components: [
              { type: 'text', element: 'p', props: { id: 'probe' }, content: '$app.description' },
            ],
          },
        ],
      })

      // WHEN: the page is served
      await page.goto('/')

      // THEN: nothing is substituted. The four tokens are a vocabulary, not a
      // path expression over the config — an open one would put any config
      // value, secrets included, one typo away from a rendered page.
      await expect(page.locator('#probe')).toHaveText('$app.description')
    }
  )

  test(
    'APP-PAGES-APP-VARS-008: $app.basePath resolves to the empty string for an app served at the root',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page that PRINTS one of its own routes as text rather than
      // linking it — a docs page showing the address of an endpoint, the shape
      // `mount-hrefs.ts` deliberately never rewrites.
      await startServerWithSchema({
        name: 'acme-console',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Printing its own route' },
            components: [
              { type: 'text', element: 'p', props: { id: 'route' }, content: '$app.basePath/docs' },
              {
                type: 'text',
                element: 'p',
                props: { id: 'absolute' },
                content: '$app.origin$app.basePath/docs',
              },
            ],
            // A second page at the printed address, so the criterion is about a
            // route that RESOLVES. Printing a path that 404s would satisfy a
            // string assertion while teaching the reader a dead address.
          },
          {
            id: 'docs',
            name: 'docs',
            path: '/docs',
            meta: { lang: 'en-US', title: 'Docs', description: 'The printed route' },
            components: [
              { type: 'text', element: 'h1', props: { id: 'docs-heading' }, content: 'Docs' },
            ],
          },
        ],
      })

      // WHEN: the page is served by a standalone app, at the site root
      await page.goto('/')

      // THEN: the empty base SUBSTITUTES rather than surviving. An app at the
      // root has a base, and it is the empty string — a legitimate answer, not
      // a missing one — so a page printing `$app.basePath/docs` must show
      // `/docs`. Leaving the literal here would be the token failing on the
      // ordinary case, which is what rules out treating an absent base the way
      // `$app.description` is treated.
      await expect(page.locator('#route')).toHaveText('/docs')

      // AND: it composes with `$app.origin` into an absolute URL. That
      // composition is the reason the base sits in `$app.*` beside the origin
      // rather than in a `$mount.*` namespace of its own: they are two halves
      // of one address and only resolve together if they share a vocabulary.
      const origin = new URL(page.url()).origin
      await expect(page.locator('#absolute')).toHaveText(`${origin}/docs`)

      // AND: the address it printed is real — the positive control that stops
      // this passing on a well-formed path to nowhere.
      const docs = await page.goto('/docs')
      expect(docs?.status()).toBe(200)
      await expect(page.locator('#docs-heading')).toHaveText('Docs')
    }
  )

  test(
    'APP-PAGES-APP-VARS-005: substitution reaches props and hrefs, not only text content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the tokens used where a string is a prop rather than page copy
      await startServerWithSchema({
        name: 'acme-console',
        version: '2.4.0',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Home', description: 'Tokens in props' },
            components: [
              {
                type: 'link',
                props: { id: 'docs-link', title: '$app.label docs', href: '/docs/$app.version' },
                children: ['Docs'],
              },
            ],
          },
        ],
      })

      // WHEN: the page is served
      await page.goto('/')

      // THEN: both resolve — substitution runs before rendering, so a token
      // works anywhere a string does rather than in the handful of places a
      // renderer happens to walk
      await expect(page.locator('#docs-link')).toHaveAttribute('href', '/docs/2.4.0')
      await expect(page.locator('#docs-link')).toHaveAttribute('title', 'Acme Console docs')
    }
  )

  test(
    'APP-PAGES-APP-VARS-006: a page referencing $app.origin is never served from another host cached copy',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page whose HTML embeds the request origin, served behind one
      // declared proxy (a forwarded host is believed only then —
      // API-SECURITY-FORWARDED-HOST-001 is the other half)
      await startServerWithSchema(appVarsApp, { env: { TRUSTED_PROXY_HOPS: '1' } })

      // WHEN: the same path is fetched twice behind two different front hosts
      const first = await page.request.get('/', {
        headers: { 'X-Forwarded-Host': 'console.first.test', 'X-Forwarded-Proto': 'https' },
      })
      const second = await page.request.get('/', {
        headers: { 'X-Forwarded-Host': 'console.second.test', 'X-Forwarded-Proto': 'https' },
      })

      // THEN: each answer carries its OWN host. Serving the second from a
      // path-keyed cache entry minted for the first would print the wrong
      // address to every visitor of the second host — which is why the
      // reference makes the page dynamic rather than static.
      expect(await first.text()).toContain('https://console.first.test')
      expect(await second.text()).toContain('https://console.second.test')
      expect(await second.text()).not.toContain('console.first.test')
    }
  )

  test(
    'APP-PAGES-APP-VARS-REGRESSION: an app prints its own name, version and address across a page',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // Behind one declared proxy, so step -006's forwarded hosts are believed.
      await startServerWithSchema(appVarsApp, { env: { TRUSTED_PROXY_HOPS: '1' } })

      await test.step('APP-PAGES-APP-VARS-001: $app.label and $app.name print the serving app', async () => {
        await page.goto('/')
        await expect(page.locator('#brand')).toHaveText('Acme Console')
        await expect(page.locator('#slug')).toHaveText('acme-console')
      })

      await test.step('APP-PAGES-APP-VARS-002: $app.version prints the declared version', async () => {
        await expect(page.locator('#release')).toHaveText('Version 2.4.0')
      })

      await test.step('APP-PAGES-APP-VARS-003: $app.origin prints the address of this request', async () => {
        const { origin } = new URL(page.url())
        await expect(page.locator('#address')).toHaveText(`Serving ${origin}`)
      })

      await test.step('APP-PAGES-APP-VARS-006: two front hosts get their own address', async () => {
        const first = await page.request.get('/', {
          headers: { 'X-Forwarded-Host': 'console.first.test', 'X-Forwarded-Proto': 'https' },
        })
        const second = await page.request.get('/', {
          headers: { 'X-Forwarded-Host': 'console.second.test', 'X-Forwarded-Proto': 'https' },
        })
        expect(await first.text()).toContain('https://console.first.test')
        expect(await second.text()).not.toContain('console.first.test')
      })

      await test.step('APP-PAGES-APP-VARS-005: the tokens resolve in props and hrefs too', async () => {
        await startServerWithSchema({
          name: 'acme-console',
          version: '2.4.0',
          pages: [
            {
              id: 'home',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Tokens in props' },
              components: [
                {
                  type: 'link',
                  props: {
                    id: 'docs-link',
                    title: '$app.label docs',
                    href: '/docs/$app.version',
                  },
                  children: ['Docs'],
                },
              ],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('#docs-link')).toHaveAttribute('href', '/docs/2.4.0')
      })

      await test.step('APP-PAGES-APP-VARS-004: a token outside the closed set is left verbatim', async () => {
        await startServerWithSchema({
          name: 'acme-console',
          description: 'Not reachable from a page',
          pages: [
            {
              id: 'home',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Reaching outside the set' },
              components: [
                { type: 'text', element: 'p', props: { id: 'probe' }, content: '$app.description' },
              ],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('#probe')).toHaveText('$app.description')
      })

      await test.step('APP-PAGES-APP-VARS-008: $app.basePath resolves to the empty string at the root', async () => {
        await startServerWithSchema({
          name: 'acme-console',
          pages: [
            {
              id: 'home',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Printing its own route' },
              components: [
                {
                  type: 'text',
                  element: 'p',
                  props: { id: 'route' },
                  content: '$app.basePath/docs',
                },
              ],
            },
            {
              id: 'docs',
              name: 'docs',
              path: '/docs',
              meta: { lang: 'en-US', title: 'Docs', description: 'The printed route' },
              components: [
                { type: 'text', element: 'h1', props: { id: 'docs-heading' }, content: 'Docs' },
              ],
            },
          ],
        })
        await page.goto('/')
        await expect(page.locator('#route')).toHaveText('/docs')
        const docs = await page.goto('/docs')
        expect(docs?.status()).toBe(200)
      })

      await test.step('APP-PAGES-APP-VARS-007: an undeclared version leaves a structured island prop parseable', async () => {
        await startServerWithSchema({
          name: 'unversioned-console',
          pages: [
            {
              id: 'home',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'A console shell, no version' },
              components: [
                {
                  type: 'container',
                  props: {
                    id: 'shell',
                    'data-island-props':
                      '{"appName":"$app.name","appVersion":"$app.version","collapsed":true}',
                  },
                  children: [{ type: 'text', element: 'p', content: 'Loading' }],
                },
              ],
            },
          ],
        })
        await page.goto('/')
        const raw = await page.locator('#shell').getAttribute('data-island-props')
        const props = JSON.parse(raw ?? '{}') as Record<string, unknown>
        expect(props['appVersion']).toBe('')
        expect(props['appName']).toBe('unversioned-console')
      })

      {
        await test.step('APP-PAGES-APP-VARS-REGRESSION-2: a page composes the full app-and-engine identity line', async () => {
          await startServerWithSchema(
            {
              name: 'acme-console',
              version: '2.4.0',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              pages: [
                {
                  id: 'home',
                  name: 'home',
                  path: '/',
                  meta: { lang: 'en-US', title: 'Home', description: 'Printing both versions' },
                  components: [
                    {
                      type: 'text',
                      element: 'p',
                      props: { id: 'identity' },
                      content: '$app.label v$app.version (Sovrium v$app.engineVersion)',
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true, adminBootstrap: ENGINE_ADMIN }
          )
          await signIn({ email: ENGINE_ADMIN.email, password: ENGINE_ADMIN.password })
        })

        await test.step('APP-PAGES-APP-VARS-009: the engine half agrees with the engine endpoint', async () => {
          await page.goto('/')
          const reported = await page.request.get('/api/admin/config/version')
          expect(reported.ok()).toBeTruthy()
          const { version: engineVersion } = (await reported.json()) as { version: string }
          expect(engineVersion).not.toBe('2.4.0')
          await expect(page.locator('#identity')).toHaveText(
            `Acme Console v2.4.0 (Sovrium v${engineVersion})`
          )
        })

        await test.step('APP-PAGES-APP-VARS-015: $app.engineVersion and $app.label resolve on the /404 page exactly as on a page that exists', async () => {
          const identity = {
            type: 'text' as const,
            element: 'p' as const,
            props: { id: 'identity' },
            content: '$app.label (Sovrium v$app.engineVersion)',
          }
          await startServerWithSchema(
            {
              name: 'acme-console',
              version: '2.4.0',
              pages: [
                {
                  name: 'home',
                  path: '/',
                  meta: { lang: 'en-US', title: 'Home', description: 'Home' },
                  components: [identity],
                },
                {
                  name: 'not-found',
                  path: '/404',
                  meta: { lang: 'en-US', title: 'Not found', description: 'Missing route' },
                  components: [
                    { type: 'text' as const, element: 'h1' as const, content: 'Page not found' },
                    identity,
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/')
          const onHome = (await page.locator('#identity').textContent()) ?? ''
          expect(onHome).toMatch(/^Acme Console \(Sovrium v\d+\.\d+\.\d+/)
          expect((await page.goto('/reports/quarterly'))?.status()).toBe(404)
          await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
          await expect(page.locator('#identity')).toHaveText(onHome)
          expect(await page.content()).not.toContain('$app.engineVersion')
        })
      }

      {
        await test.step('APP-PAGES-APP-VARS-REGRESSION-3: a missing route tells the developer which address it was', async () => {
          await startServerWithSchema(firstRunApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-APP-VARS-010: /about is named on the missing-route page', async () => {
          expect((await page.goto('/about'))?.status()).toBe(404)
          await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nothing at /about yet.')
        })

        await test.step('APP-PAGES-APP-VARS-011: a markup address inside an HTML template stays text', async () => {
          await startServerWithSchema(htmlMissingRouteApp)
          expect((await page.goto('/%3Cimg%20src=x%20onerror=alert(1)%3E'))?.status()).toBe(404)
          await expect(page.locator('#missing-route')).toHaveText(
            'Nothing at /<img src=x onerror=alert(1)>'
          )
          await expect(page.locator('#missing-route img')).toHaveCount(0)
        })
      }

      {
        await test.step('APP-PAGES-APP-VARS-REGRESSION-4: a request header never writes markup into a page', async () => {
          await startServerWithSchema(originBadgeApp, {
            freshDatabase: true,
            env: { TRUSTED_PROXY_HOPS: '1' },
          })
          await page.goto('/')
        })

        await test.step('APP-PAGES-APP-VARS-012: a forwarded scheme carrying markup stays out of the page', async () => {
          const forged = await getThroughProxy(page, {
            host: 'status.acme.example',
            'x-forwarded-proto': '<img src=x onerror=alert(1)>',
          })
          expect(forged).not.toContain('<img src=x onerror=alert(1)>')
        })
      }

      await test.step('APP-PAGES-APP-VARS-013: $app.label prints the declared display name', async () => {
        await startServerWithSchema(
          { ...appVarsApp, displayName: 'ACME Operations Console' },
          { freshDatabase: true }
        )
        await page.goto('/')
        await expect(page.locator('#brand')).toHaveText('ACME Operations Console')
        await expect(page.locator('#slug')).toHaveText('acme-console')
      })

      await test.step('APP-PAGES-APP-VARS-014: $app.* resolves in the head, through $t:, in every language', async () => {
        await startServerWithSchema(headTitleApp, { freshDatabase: true })
        const home = await (await page.request.get('/')).text()
        expect(home).toContain('<title>Acme Crm — Home</title>')
        const records = await (await page.request.get('/records')).text()
        expect(records).toContain('<title>Acme Crm — Records</title>')
        expect(records).toMatch(/<meta name="description" content="Every record kept by Acme Crm"/)
        expect(records).not.toContain('$app.')
        await page.goto('/records')
        await expect(page).toHaveTitle('Acme Crm — Records')
        await page.getByTestId('language-switcher').click()
        await page.getByTestId('language-option-fr-FR').click()
        await expect(page).toHaveTitle('Acme Crm — Enregistrements')
      })
    }
  )

  /**
   * THE ENGINE'S HALF OF THE IDENTITY ROW.
   *
   * Operator chrome names the app and then the engine under it —
   * `<app> v<ver> (Sovrium v<engine>)`. The first half is `-002`'s; the second is a token of its
   * own, because no other source can give it:
   *
   *   1. `$app.version` is the SERVING app's declared version, which under a
   *      mount is the OPERATOR's — the opposite of what the parenthesis names.
   *   2. `GET /api/admin/instance` reports that same app version, so binding it
   *      would print the operator's number inside the engine's parentheses and
   *      look right.
   *   3. `GET /api/admin/config/version` IS the engine read, and no shell surface
   *      can bind it: a page binds ONE system record and the sidebar belongs to
   *      all thirty-odd of them, so a `kpi` pointed at the endpoint would draw a
   *      loading skeleton in the sidebar head of every full page load.
   *
   * That third endpoint is what this spec uses as its ORACLE rather than as its
   * source: the criterion is that the token and the endpoint agree, which is a
   * statement nothing in the render path can satisfy by accident.
   *
   * It needs auth for the oracle alone — the endpoint is admin-gated — and NOT
   * for the token, which resolves server-side on a public page like every other
   * `$app.*`. That distinction is the whole reason the token is worth having.
   */
  test(
    "APP-PAGES-APP-VARS-009: $app.engineVersion prints the running engine version, not the app's own",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app that declares its OWN version and prints both halves of the
      // identity row. The two numbers must be allowed to differ, which is why the
      // app declares one at all: a page printing only the engine's would pass
      // against an implementation that aliased the token to `app.version`.
      await startServerWithSchema(
        {
          name: 'acme-console',
          version: '2.4.0',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              id: 'home',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Printing both versions' },
              components: [
                {
                  type: 'text',
                  element: 'p',
                  props: { id: 'app-version' },
                  content: '$app.version',
                },
                {
                  type: 'text',
                  element: 'p',
                  props: { id: 'engine-version' },
                  content: '$app.engineVersion',
                },
                {
                  type: 'text',
                  element: 'p',
                  props: { id: 'identity' },
                  content: '$app.label v$app.version (Sovrium v$app.engineVersion)',
                },
              ],
            },
          ],
        },
        { adminBootstrap: ENGINE_ADMIN }
      )
      await signIn({ email: ENGINE_ADMIN.email, password: ENGINE_ADMIN.password })

      // WHEN: the page is served
      await page.goto('/')

      // THEN: the engine token carries what the engine reports about itself.
      //
      // The oracle is fetched with NO headers: any header on `page.request`
      // replaces the context's own, drops the session cookie, and the admin-gated
      // endpoint would 404 — which would look like the criterion failing rather
      // than like the spec mis-calling it.
      const reported = await page.request.get('/api/admin/config/version')
      expect(reported.ok(), 'the engine version endpoint did not answer').toBeTruthy()
      const { version: engineVersion } = (await reported.json()) as { version: string }
      expect(engineVersion, 'the endpoint reported no engine version').toMatch(/^\d+\.\d+\.\d+/)

      await expect(page.locator('#engine-version')).toHaveText(engineVersion)

      // AND — THE CONTROL: it is not the app's own version wearing the engine's
      // name. `/api/admin/instance` reports the serving app's version; a token wired to the same
      // place would satisfy every assertion above on a standalone app and print the operator's
      // number under a mount.
      await expect(page.locator('#app-version')).toHaveText('2.4.0')
      expect(engineVersion, 'the fixture cannot tell the two versions apart').not.toBe('2.4.0')

      // AND: the two compose into one sentence in a single substitution pass,
      // which is the reason the engine version is in `$app.*` instead of opening an `$engine.*`
      // namespace of its own.
      await expect(page.locator('#identity')).toHaveText(
        `Acme Console v2.4.0 (Sovrium v${engineVersion})`
      )
    }
  )

  /**
   * APP-PAGES-APP-VARS-010 — the hello-world template's missing-route page, drawn as "Nothing at
   * /about yet." `$app.path` is the address the reader asked for. It is a fact about the request
   * like `$app.origin`, so it is in the same set rather than in a namespace of its own.
   */
  const firstRunApp = {
    name: 'hello-world',
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Hello', description: 'Hello' },
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'Hello, world' }],
      },
      {
        name: 'not-found',
        path: '/404',
        meta: { lang: 'en-US', title: 'Nothing here yet', description: 'Missing route' },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Nothing at $app.path yet.' },
        ],
      },
    ],
  }

  test(
    'APP-PAGES-APP-VARS-010: $app.path prints the address the visitor asked for, on the page that answers a missing one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app with a home page and a page for missing routes
      await startServerWithSchema(firstRunApp)

      // WHEN: a developer opens a route they have not written yet
      const about = await page.goto('/about')

      // THEN: the page answers 404 and names that route
      expect(about?.status()).toBe(404)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nothing at /about yet.')

      // WHEN: they open another one
      await page.goto('/pricing')

      // THEN: it names the new route, not the first one answered
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nothing at /pricing yet.')

      // AND: an address carrying markup prints as text, never as markup
      await page.goto('/%3Cb%3Ebold%3C%2Fb%3E')
      const heading = page.getByRole('heading', { level: 1 })
      await expect(heading).toHaveText('Nothing at /<b>bold</b> yet.')
      await expect(heading.locator('b')).toHaveCount(0)
    }
  )

  /**
   * APP-PAGES-APP-VARS-011 — the same address inside an author HTML template.
   * A text component whose content is markup reaches the page as markup, so a
   * value substituted into it must arrive escaped: `$app.path` is whatever a
   * visitor typed, decoded.
   */
  const htmlMissingRouteApp = {
    name: 'hello-world',
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Hello', description: 'Hello' },
        components: [{ type: 'text' as const, element: 'h1' as const, content: 'Hello, world' }],
      },
      {
        name: 'not-found',
        path: '/404',
        meta: { lang: 'en-US', title: 'Nothing here yet', description: 'Missing route' },
        components: [
          { type: 'container' as const, content: '<p id="missing-route">Nothing at $app.path</p>' },
        ],
      },
    ],
  }

  test(
    'APP-PAGES-APP-VARS-011: $app.path inside an HTML template prints a markup address as text, never as an element',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a missing-route page whose message is an HTML template
      await startServerWithSchema(htmlMissingRouteApp)

      // AND (positive control): an ordinary address is printed inside the template's paragraph
      await page.goto('/about')
      await expect(page.locator('#missing-route')).toHaveText('Nothing at /about')

      // WHEN: a visitor opens an address that spells an image with an error handler
      const dialogs: string[] = []
      page.on('dialog', (dialog) => {
        dialogs.push(dialog.message())
        void dialog.dismiss()
      })
      const response = await page.goto('/%3Cimg%20src=x%20onerror=alert(1)%3E')

      // THEN: the page answers 404 and prints the address as text
      expect(response?.status()).toBe(404)
      await expect(page.locator('#missing-route')).toHaveText(
        'Nothing at /<img src=x onerror=alert(1)>'
      )

      // AND: no image element was built from it, and no script ran
      await expect(page.locator('#missing-route img')).toHaveCount(0)
      expect(dialogs).toEqual([])
    }
  )

  /**
   * APP-PAGES-APP-VARS-012 — `$app.origin` is built from request headers, so a
   * value must never decide which branch a component renders through. A bare
   * `$app.origin` template does not start with `<`, so it is left unescaped; a
   * forwarded scheme that starts with `<` then turns the whole content into
   * markup. Behind a declared proxy the scheme is believed, which is exactly
   * when it must still be only `http` or `https`.
   */
  const originBadgeApp = {
    name: 'acme-status',
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Acme status', description: 'Where this lives' },
        components: [
          { type: 'container' as const, props: { id: 'origin-badge' }, content: '$app.origin' },
        ],
      },
    ],
  }

  test(
    'APP-PAGES-APP-VARS-012: a forwarded scheme carrying markup never turns $app.origin into an element',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page whose only content is `$app.origin`, behind one declared proxy
      await startServerWithSchema(originBadgeApp, { env: { TRUSTED_PROXY_HOPS: '1' } })
      await page.goto('/')

      // AND (positive control): an honest proxy's scheme and host are printed
      const honest = await getThroughProxy(page, {
        host: 'status.acme.example',
        'x-forwarded-proto': 'https',
      })
      expect(honest).toContain('https://status.acme.example')

      // WHEN: a request arrives whose forwarded scheme spells an image with an error handler
      const forged = await getThroughProxy(page, {
        host: 'status.acme.example',
        'x-forwarded-proto': '<img src=x onerror=alert(1)>',
      })

      // THEN: no element is built from it — the markup never reaches the page raw
      expect(forged).not.toContain('<img src=x onerror=alert(1)>')
    }
  )
})

/**
 * APP-PAGES-APP-VARS-015 — the page that answers a missing address is a page
 * like any other.
 *
 * The console's sidebar footer reads `Sovrium v$app.engineVersion`, on every 404 as on any page:
 * the not-found render gives the page the same facts a page render does, the engine version and the
 * session included. `-010` proves `$app.path` reaches the `/404` page; this proves the token that
 * needs the engine does too.
 */
test.describe('$app.* on the page that answers a missing address', () => {
  test(
    'APP-PAGES-APP-VARS-015: $app.engineVersion and $app.label resolve on the /404 page exactly as on a page that exists',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app whose home page and whose /404 page both print the
      // identity row
      const identity = {
        type: 'text' as const,
        element: 'p' as const,
        props: { id: 'identity' },
        content: '$app.label (Sovrium v$app.engineVersion)',
      }
      await startServerWithSchema(
        {
          name: 'acme-console',
          version: '2.4.0',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home' },
              components: [identity],
            },
            {
              name: 'not-found',
              path: '/404',
              meta: { lang: 'en-US', title: 'Not found', description: 'Missing route' },
              components: [
                { type: 'text' as const, element: 'h1' as const, content: 'Page not found' },
                identity,
              ],
            },
          ],
        },
        { adminBootstrap: ENGINE_ADMIN }
      )
      await signIn({ email: ENGINE_ADMIN.email, password: ENGINE_ADMIN.password })
      const reported = await page.request.get('/api/admin/config/version')
      expect(reported.ok(), 'the engine version endpoint did not answer').toBeTruthy()
      const { version: engineVersion } = (await reported.json()) as { version: string }

      // WHEN: a visitor opens the home page (the control)
      await page.goto('/')

      // THEN: the row resolves
      await expect(page.locator('#identity')).toHaveText(`Acme Console (Sovrium v${engineVersion})`)

      // WHEN: they open an address no page declares
      const missing = await page.goto('/reports/quarterly')

      // THEN: the answer is the app's 404 page, with the same row resolved —
      // never the token text
      expect(missing?.status()).toBe(404)
      await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
      await expect(page.locator('#identity')).toHaveText(`Acme Console (Sovrium v${engineVersion})`)
      expect(await page.content()).not.toContain('$app.engineVersion')
    }
  )
})
