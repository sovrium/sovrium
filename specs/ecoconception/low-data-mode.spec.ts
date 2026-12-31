/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the operator-controlled low-data render variant.
 *
 * **Source story**: docs/user-stories/as-business-admin/ecoconception/low-data-mode.md
 * **Pattern**: docs/architecture/patterns/ecoconception.md
 * **Decision**: docs/architecture/decisions/013-ecoconception-as-platform-property.md
 *
 * Low-data mode is the operator's lever for serving a deliberately lighter
 * render. The lever is exclusively env-var-controlled (per ADR 013 D2):
 * `ECO_LOW_DATA_DEFAULT` accepts `on` (always low-data), `respect-client`
 * (server inspects `Save-Data` and `Sec-CH-Prefers-Reduced-Data` per
 * request), or `off` (full variant always — the default). End-users can
 * always opt out per-session via a `sovrium_low_data=off` cookie that the
 * footer toggle sets.
 *
 * What the seed declares
 * ----------------------
 * The seed declares only a `name`. The render contract under test (island budget, WebP
 * transcoding, footer badge, EcoIndex grade delta) comes from the render pipeline and
 * the eco env-var resolver, not from anything declared in the AppSchema, so the app
 * stays deliberately minimal.
 *
 * ADMIN-ECO-LOW-DATA-MODE-005 — WHAT ITS NUMBER IS ABOUT
 * -------------------------------------------------------
 * The byte budget below weighs the render this file's seed actually produces: the
 * `DefaultHomePage` fallback of a bare `{ name: 'test-app' }` config, which has no
 * pages, no images and no islands. Most of those bytes are the compiled stylesheet,
 * which low-data mode does not touch. The number is DECODED body bytes, up to `load`,
 * read through the shared {@link weighPageLoad} so both eco byte budgets state one
 * basis.
 *
 * `ADMIN-ECO-PAGE-WEIGHT-001` budgets the DEFAULT render of a near-identical
 * island-free shell. What only THIS spec asserts is the comparison: the same seed,
 * weighed in both postures, with the low-data variant strictly lighter. It is
 * deliberately a RELATIVE assertion with no floor on the delta: low-data saving MORE
 * must never fail it.
 *
 * `ECO_MODE` is the master posture and the low-data default is the one knob
 * it actually moves: `strict` resolves the low-data default to `on` when the
 * operator set no explicit `ECO_LOW_DATA_DEFAULT`. Explicit always wins; an
 * UNRECOGNISED explicit value is not a choice and falls through to the
 * master posture.
 */

// `HEAVY_ISLANDS` is imported, never restated. A hand-copied array could name
// an island that does not exist, whose absence is vacuously true; reading the
// exported constant makes the assertion track what the middleware downshifts.
import { HEAVY_ISLANDS } from '@/infrastructure/server/middleware/low-data-mode'
import { test, expect } from '@/specs/fixtures'
import { weighPageLoad } from './_page-weight'

test.use({ serverMode: 'inprocess' })

const TEST_PATH = '/'

/**
 * Ceiling for the low-data render of this file's seed app, in decoded bytes.
 *
 * Compiled fresh, the render weighs **297,381 B** over 4 responses: the document, the
 * stylesheet at 261,166, the body face (`geist-<hash>.woff2`) and
 * `scroll-animation.js`. Zero images and zero island chunks. The body face is the
 * text face, not a decorative one, so it is not what ADMIN-ECO-LOW-DATA-MODE-003
 * drops. The full variant of the same seed weighs about 9 KB more. The ceiling sits
 * ~2% above.
 */
const LOW_DATA_BUDGET_BYTES = 303_300

/**
 * Compile fresh: the fixture hands every server the suite's generic
 * pre-compiled stylesheet through `SOVRIUM_CSS_FILE`, the whole corpus by
 * contract. Emptying the variable (spread last) measures the stylesheet a
 * deployment of this seed actually compiles — the same boot the sibling byte
 * budgets in `default-render-page-weight.spec.ts` use. `SOVRIUM_TAILWIND_CACHE`
 * off makes it a compile in fact, not a read of the run-shared compile cache,
 * whose entry for this seed may have been written by any earlier boot.
 */
const FRESH_CSS = { env: { SOVRIUM_CSS_FILE: '', SOVRIUM_TAILWIND_CACHE: 'off' } } as const

test.describe('US-ECOCONCEPTION-LOW-DATA-MODE: operator-controlled low-data variant for end-users', () => {
  test(
    'ADMIN-ECO-LOW-DATA-MODE-001: ECO_LOW_DATA_DEFAULT=on serves low-data variant unconditionally (no opt-out cookie)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: server booted with ECO_LOW_DATA_DEFAULT=on. The render
      // pipeline replaces every chart-island with its table fallback
      // regardless of which page is rendered.
      await startServerWithSchema({ name: 'test-app' }, { env: { ECO_LOW_DATA_DEFAULT: 'on' } })

      // WHEN: a fresh client (no cookies) requests the page.
      await page.goto(TEST_PATH)

      // THEN: the chart island marker is absent and the table
      // fallback marker is rendered in its place.
      await expect(page.locator('[data-island="chart"]')).toHaveCount(0)
      await expect(page.locator('[data-fallback="data-table"]').first()).toBeVisible()
    }
  )

  test(
    'ADMIN-ECO-LOW-DATA-MODE-002: ECO_LOW_DATA_DEFAULT=respect-client serves low-data ONLY when Save-Data, prefers-reduced-data, or sovrium_low_data=on cookie is present',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: server booted with respect-client. The four request shapes
      // below cover every signal combination the resolver accepts, plus
      // the negative case where no signal is present.
      await startServerWithSchema(
        { name: 'test-app' },
        { env: { ECO_LOW_DATA_DEFAULT: 'respect-client' } }
      )

      // WHEN: requests with each signal combination are issued.
      const saveDataResp = await request.get(TEST_PATH, { headers: { 'Save-Data': 'on' } })
      const clientHintResp = await request.get(TEST_PATH, {
        headers: { 'Sec-CH-Prefers-Reduced-Data': 'reduce' },
      })
      const cookieResp = await request.get(TEST_PATH, {
        headers: { Cookie: 'sovrium_low_data=on' },
      })
      const noSignalResp = await request.get(TEST_PATH)

      const saveDataHtml = await saveDataResp.text()
      const clientHintHtml = await clientHintResp.text()
      const cookieHtml = await cookieResp.text()
      const noSignalHtml = await noSignalResp.text()

      // THEN: the three positive signals all yield low-data (table
      // fallback marker present, chart island marker absent); the negative
      // case yields the full variant.
      for (const html of [saveDataHtml, clientHintHtml, cookieHtml]) {
        expect(html).toContain('data-fallback="data-table"')
        expect(html).not.toContain('data-island="chart"')
      }
      expect(noSignalHtml).toContain('data-island="chart"')
      expect(noSignalHtml).not.toContain('data-fallback="data-table"')
    }
  )

  test(
    'ADMIN-ECO-LOW-DATA-MODE-003: low-data render skips non-critical islands, serves images as image/webp at q=50, and omits decorative fonts',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: server booted in low-data mode.
      await startServerWithSchema({ name: 'test-app' }, { env: { ECO_LOW_DATA_DEFAULT: 'on' } })

      // WHEN: a low-data render is fetched.
      await page.goto(TEST_PATH)
      const html = await page.content()

      // THEN: every heavy island marker is absent (replaced by its
      // fallback); every image URL carries `?q=50` and resolves with
      // `Content-Type: image/webp`; no decorative-font stylesheet is
      // linked (icon fonts and brand display fonts are dropped).
      //
      // WebP, not AVIF: `Bun.Image`'s `bun` backend, the one that runs on Linux and
      // so in production, carries no AV1 encoder.
      for (const islandType of HEAVY_ISLANDS) {
        expect(html).not.toContain(`data-island="${islandType}"`)
      }
      const imageSources = await page
        .locator('img')
        .evaluateAll((imgs) => imgs.map((img) => (img as HTMLImageElement).src))
      for (const src of imageSources) {
        expect(src).toMatch(/[?&]q=50(?:&|$)/)
        const imgResp = await request.get(src)
        expect(imgResp.headers()['content-type']).toBe('image/webp')
      }
      expect(html).not.toMatch(/<link[^>]+rel=["']stylesheet["'][^>]+(?:icon|display)/i)
    }
  )

  test(
    'ADMIN-ECO-LOW-DATA-MODE-004: footer badge "Show full version" sets sovrium_low_data=off cookie and reloads in full variant',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: low-data render of any page.
      await startServerWithSchema({ name: 'test-app' }, { env: { ECO_LOW_DATA_DEFAULT: 'on' } })

      // WHEN: end-user navigates to the page and clicks the footer badge.
      await page.goto(TEST_PATH)
      await expect(page.getByText('Low-data mode active')).toBeVisible()
      await page.getByRole('link', { name: /Show full version/i }).click()

      // THEN: the cookie is set with the documented attributes; the page
      // reloads in the full variant (chart islands now appear, table
      // fallbacks are gone).
      const cookies = await page.context().cookies()
      const optOut = cookies.find((c) => c.name === 'sovrium_low_data')
      expect(optOut?.value).toBe('off')
      expect(optOut?.path).toBe('/')
      expect(optOut?.sameSite).toBe('Lax')
      await expect(page.locator('[data-island="chart"]').first()).toBeVisible()
      await expect(page.locator('[data-fallback="data-table"]')).toHaveCount(0)
    }
  )

  test(
    `ADMIN-ECO-LOW-DATA-MODE-005: the low-data render stays under ${LOW_DATA_BUDGET_BYTES} decoded bytes to load, and weighs strictly less than the full variant of the same app`,
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the seed app booted with the low-data posture forced on. The page
      // under test is the `DefaultHomePage` fallback of a config with no `pages` —
      // not a `/products` listing, which this seed does not have.
      await startServerWithSchema(
        { name: 'test-app' },
        { env: { ECO_LOW_DATA_DEFAULT: 'on', ...FRESH_CSS.env } }
      )

      // WHEN: a fresh client loads the page and every response up to `load` is
      // weighed by DECODED body length (see ./_page-weight.ts for why decoded).
      const lowData = await weighPageLoad(page, TEST_PATH)

      // THEN: what was weighed is the LOW-DATA variant. Without this the
      // ceiling below would be held just as well by the full render, and the
      // criterion would be a page-weight budget wearing a low-data title.
      await expect(page.getByText('Low-data mode active')).toBeVisible()

      // THEN: the measurement is real. `toBeLessThan` is satisfied by zero, so
      // a listener that never attached, an unreadable body or a 404 would all
      // pass the ceiling silently. These three controls fail instead.
      expect(lowData.responseCount).toBeGreaterThanOrEqual(2)
      expect(lowData.documentBytes).toBeGreaterThan(500)
      expect(lowData.stylesheetCount).toBeGreaterThanOrEqual(1)

      // THEN: the empirical ceiling holds.
      expect(lowData.totalBytes).toBeLessThan(LOW_DATA_BUDGET_BYTES)

      // GIVEN: the SAME app rebooted with no `ECO_*` override at all, i.e. the
      // shipped default posture (`ECO_LOW_DATA_DEFAULT=off`, ADR 023). No
      // opt-out cookie has been set — the badge above was never clicked — so
      // the env value is the only input deciding the variant. The empty value
      // clears the one the first boot wrote: an in-process boot keeps every key
      // it does not name, and an empty `ECO_LOW_DATA_DEFAULT` reads as unset.
      await startServerWithSchema(
        { name: 'test-app' },
        { env: { ...FRESH_CSS.env, ECO_LOW_DATA_DEFAULT: '' } }
      )

      // WHEN: the same page is weighed again.
      const full = await weighPageLoad(page, TEST_PATH)

      // THEN: this second render really is the full variant, so the comparison
      // below is between two different renders rather than one repeated.
      await expect(page.getByText('Low-data mode active')).toHaveCount(0)
      expect(full.responseCount).toBeGreaterThanOrEqual(2)
      expect(full.documentBytes).toBeGreaterThan(500)

      // THEN: low-data is lighter. Relative, with no floor on the delta: most of
      // both totals is one stylesheet neither posture touches, so an absolute delta
      // floor would encode one HTML size as a requirement, and low-data saving MORE
      // must never fail this test.
      expect(lowData.totalBytes).toBeLessThan(full.totalBytes)
    }
  )

  test(
    'ADMIN-ECO-LOW-DATA-MODE-006: when ECO_INDEX_HEADER=on, the low-data variant grades at least one letter better than the full variant',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: server booted with both ECO_INDEX_HEADER=on and
      // ECO_LOW_DATA_DEFAULT=respect-client so that the same URL can be
      // fetched twice with and without low-data signals to compare grades.
      await startServerWithSchema(
        { name: 'test-app' },
        {
          env: {
            ECO_INDEX_HEADER: 'on',
            ECO_LOW_DATA_DEFAULT: 'respect-client',
          },
        }
      )

      // WHEN: fetch the same URL twice, once with Save-Data: on, once
      // without any signal.
      const fullResp = await request.get(TEST_PATH)
      const lowDataResp = await request.get(TEST_PATH, { headers: { 'Save-Data': 'on' } })

      const fullGrade = fullResp.headers()['x-eco-index']
      const lowDataGrade = lowDataResp.headers()['x-eco-index']

      // THEN: both responses carry an A–G grade, and the low-data grade
      // is at least one letter better (lower in the alphabet).
      expect(fullGrade).toMatch(/^[A-G]$/)
      expect(lowDataGrade).toMatch(/^[A-G]$/)
      expect(lowDataGrade!.charCodeAt(0)).toBeLessThan(fullGrade!.charCodeAt(0))
    }
  )

  test(
    'ADMIN-ECO-LOW-DATA-MODE-007: ECO_MODE=strict serves the low-data variant when ECO_LOW_DATA_DEFAULT is unset; an explicit value wins and an unrecognised one refuses the boot by name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: an operator sets an explicit ECO_LOW_DATA_DEFAULT=off on top of
      // ECO_MODE=strict. Precedence rung 1 — the explicit value wins whatever the
      // master posture says. This branch is the harness control: it holds whatever
      // the posture, so a failure below cannot be blamed on the boot, the route, or
      // the page.
      await startServerWithSchema(
        { name: 'test-app' },
        { env: { ECO_MODE: 'strict', ECO_LOW_DATA_DEFAULT: 'off' } }
      )

      // WHEN: a fresh client (no cookies) requests the page.
      const explicitOffResp = await request.get(TEST_PATH)
      const explicitOffHtml = await explicitOffResp.text()

      // THEN: the full variant is served — no low-data badge, no fallback
      // marker. The page renders (200), so the absence is a posture decision
      // and not an error page.
      expect(explicitOffResp.status()).toBe(200)
      expect(explicitOffHtml).not.toContain('data-fallback="data-table"')
      expect(explicitOffHtml).not.toContain('Low-data mode active')

      // GIVEN: ECO_MODE=strict with NO ECO_LOW_DATA_DEFAULT at all. The
      // fixture's parent-env allowlist excludes `ECO_*`, so the var is
      // genuinely absent from the server's environment — `strict` is the only
      // input left that can decide the posture. Precedence rung 2. In-process,
      // the boot above's `off` would survive a boot that does not name it, so
      // the empty value (read as unset) clears it.
      await startServerWithSchema(
        { name: 'test-app' },
        { env: { ECO_MODE: 'strict', ECO_LOW_DATA_DEFAULT: '' } }
      )

      // WHEN: the same fresh request is issued.
      const strictResp = await request.get(TEST_PATH)
      const strictHtml = await strictResp.text()

      // THEN: the end-user is actually served the low-data variant. `strict` must
      // change what an end-user is served, not only what the dashboard reports.
      expect(strictResp.status()).toBe(200)
      expect(strictHtml).toContain('data-fallback="data-table"')
      expect(strictHtml).not.toContain('data-island="chart"')

      // GIVEN/WHEN: the same ECO_MODE=strict boot as rung 2 above, but
      // ECO_LOW_DATA_DEFAULT now carries a value the parser does not
      // recognise. Rung 1 must NOT claim it — a typo is not an operator
      // choice — and neither may the request path proceed around it.
      //
      // THEN: the server refuses to boot rather than serving anything at all
      // (DEC-077). No third response is fetched below because there is no
      // server left to fetch it from: the startup rejection IS the assertion.
      //
      // This is NOT a restatement of `eco-low-data-default.test.ts`. That unit test
      // proves the PARSER throws; this proves the SERVER never reaches a request
      // with a typo in force, and the two are different claims because
      // `resolveEffectiveLowDataDefault` — the resolver the request path actually
      // calls — still falls an unrecognised value through to rung 2 and returns `on`
      // WITHOUT throwing. Only `validateEcoEnv`, wired into the boot sequence in
      // `src/infrastructure/server/server.ts`, stands between the two. Drop it and
      // every unit test stays green; this assertion is the one that would notice.
      const refusal = await startServerWithSchema(
        { name: 'test-app' },
        { env: { ECO_MODE: 'strict', ECO_LOW_DATA_DEFAULT: 'aggressive' } }
      ).then(
        () => 'the server BOOTED with an unrecognised ECO_LOW_DATA_DEFAULT',
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )

      // AND: the refusal names the variable, quotes back the value the operator
      // actually wrote, and lists `respect-client` — the one value worth naming,
      // because it is the misspelling-prone spelling.
      //
      // Asserted as ONE spanning sentence, printed exactly once, its quotes
      // unescaped: the refusal reaches the terminal as prose.
      expect(refusal).toContain(
        'Invalid ECO_LOW_DATA_DEFAULT: expected "on", "off" or "respect-client", got "aggressive"'
      )
      expect(refusal.split('Invalid ECO_LOW_DATA_DEFAULT').length - 1).toBe(1)
      expect(refusal).not.toContain('\\"')
    }
  )

  test(
    'ADMIN-ECO-LOW-DATA-MODE-REGRESSION: respect-client + EcoIndex full operator + end-user journey, opt-out drops grade by ≥1 letter',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // Consolidated workflow: boot with respect-client + eco-index header,
      // fetch the page with Save-Data: on (low-data render + low-data
      // grade), click "Show full version", assert the cookie is set and
      // the full variant is now served with a worse EcoIndex grade.
      //
      // Coverage map:
      //   ADMIN-ECO-LOW-DATA-MODE-001 (env=on unconditional) — its own step, LAST
      //   ADMIN-ECO-LOW-DATA-MODE-002 (respect-client signals) — covered by the Save-Data: on fetch step
      //   ADMIN-ECO-LOW-DATA-MODE-003 (island skip + WebP + no fonts) — its own step, LAST
      //   ADMIN-ECO-LOW-DATA-MODE-004 (footer toggle + cookie) — covered by the click + cookie inspection step
      //   ADMIN-ECO-LOW-DATA-MODE-005 (decoded-byte ceiling) — covered by the weigh step
      //   ADMIN-ECO-LOW-DATA-MODE-006 (EcoIndex delta) — covered by the grade comparison step
      //   ADMIN-ECO-LOW-DATA-MODE-007 (ECO_MODE=strict fallback) — covered by the first step's strict-mode boot

      // Runs FIRST, before any cookie exists in the browser context: the
      // opt-out cookie set later in this journey would override the env
      // posture and make the strict-mode assertion unfalsifiable.
      await test.step('ADMIN-ECO-LOW-DATA-MODE-007: ECO_MODE=strict alone (no ECO_LOW_DATA_DEFAULT) serves the low-data variant', async () => {
        await startServerWithSchema({ name: 'test-app' }, { env: { ECO_MODE: 'strict' } })
        const strictResp = await request.get(TEST_PATH)
        expect(strictResp.status()).toBe(200)
        expect(await strictResp.text()).toContain('data-fallback="data-table"')
      })

      await test.step('GIVEN: server reboots with ECO_LOW_DATA_DEFAULT=respect-client + ECO_INDEX_HEADER=on', async () => {
        await startServerWithSchema(
          { name: 'test-app' },
          {
            env: {
              ECO_LOW_DATA_DEFAULT: 'respect-client',
              ECO_INDEX_HEADER: 'on',
              ...FRESH_CSS.env,
            },
          }
        )
      })

      let lowDataGrade = ''

      await test.step('WHEN: fetch the page with Save-Data: on (ADMIN-ECO-LOW-DATA-MODE-002)', async () => {
        const lowDataResp = await request.get(TEST_PATH, { headers: { 'Save-Data': 'on' } })
        lowDataGrade = lowDataResp.headers()['x-eco-index'] ?? ''
        expect(lowDataGrade).toMatch(/^[A-G]$/)
        expect(await lowDataResp.text()).toContain('data-fallback="data-table"')
      })

      await test.step('AND: navigate via the browser to materialize the low-data variant + weigh it (ADMIN-ECO-LOW-DATA-MODE-005)', async () => {
        await page.context().setExtraHTTPHeaders({ 'Save-Data': 'on' })
        const lowData = await weighPageLoad(page, TEST_PATH)

        // Same shape as the @spec: prove the variant, floor the measurement,
        // then hold the ceiling. A ceiling asserted over a collapsed
        // measurement is the failure mode this journey is most exposed to,
        // since it re-boots the server four times.
        await expect(page.getByText('Low-data mode active')).toBeVisible()
        expect(lowData.responseCount).toBeGreaterThanOrEqual(2)
        expect(lowData.documentBytes).toBeGreaterThan(500)
        expect(lowData.stylesheetCount).toBeGreaterThanOrEqual(1)
        expect(lowData.totalBytes).toBeLessThan(LOW_DATA_BUDGET_BYTES)
      })

      await test.step('THEN: click "Show full version" sets sovrium_low_data=off cookie and reloads in full variant (ADMIN-ECO-LOW-DATA-MODE-004)', async () => {
        await page.context().setExtraHTTPHeaders({})
        await page.getByRole('link', { name: /Show full version/i }).click()
        const cookies = await page.context().cookies()
        const optOut = cookies.find((c) => c.name === 'sovrium_low_data')
        expect(optOut?.value).toBe('off')
        await expect(page.locator('[data-island="chart"]').first()).toBeVisible()
      })

      await test.step('AND: refetching the page with the opt-out cookie returns full variant with worse EcoIndex grade (ADMIN-ECO-LOW-DATA-MODE-006)', async () => {
        const fullResp = await request.get(TEST_PATH, {
          headers: { Cookie: 'sovrium_low_data=off' },
        })
        const fullGrade = fullResp.headers()['x-eco-index']
        expect(fullGrade).toMatch(/^[A-G]$/)
        expect(fullGrade!.charCodeAt(0)).toBeGreaterThan(lowDataGrade.charCodeAt(0))
      })

      // LAST: the two criteria below re-boot with `ECO_LOW_DATA_DEFAULT=on` and
      // CLEAR the browser cookies. Both are load-bearing: the `off` opt-out cookie
      // the journey above set would override the env posture and make the
      // "unconditional" claim unfalsifiable.
      await test.step('ADMIN-ECO-LOW-DATA-MODE-001: ECO_LOW_DATA_DEFAULT=on serves the low-data variant unconditionally', async () => {
        await startServerWithSchema({ name: 'test-app' }, { env: { ECO_LOW_DATA_DEFAULT: 'on' } })
        await page.context().clearCookies()
        await page.context().setExtraHTTPHeaders({})

        // A fresh client sending NO low-data signal at all still gets the
        // low-data render -- that is what "unconditional" means here.
        await page.goto(TEST_PATH)
        await expect(page.locator('[data-island="chart"]')).toHaveCount(0)
        await expect(page.locator('[data-fallback="data-table"]').first()).toBeVisible()
      })

      await test.step('ADMIN-ECO-LOW-DATA-MODE-003: the low-data render skips heavy islands, serves image/webp at q=50, and omits decorative fonts', async () => {
        const html = await page.content()

        // `HEAVY_ISLANDS` is imported from the middleware, never restated: a
        // hand-copied list would silently stop covering a newly-added island.
        for (const islandType of HEAVY_ISLANDS) {
          expect(html).not.toContain(`data-island="${islandType}"`)
        }

        // WebP, not AVIF: `Bun.Image`'s `bun` backend, the one that runs on Linux and
        // so in production, carries no AV1 encoder.
        const imageSources = await page
          .locator('img')
          .evaluateAll((imgs) => imgs.map((img) => (img as HTMLImageElement).src))
        for (const src of imageSources) {
          expect(src).toMatch(/[?&]q=50(?:&|$)/)
          const imgResp = await request.get(src)
          expect(imgResp.headers()['content-type']).toBe('image/webp')
        }

        expect(html).not.toMatch(/<link[^>]+rel=["']stylesheet["'][^>]+(?:icon|display)/i)
      })
    }
  )
})
