/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/computer-desktop'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the platform-wide security response headers.
 *
 * Source: src/infrastructure/server/server.ts — the Hono app applies
 * `secureHeaders` as the FIRST middleware on `*`, so every HTTP response
 * (page, API, asset, 404) carries the hardened header set.
 *
 * These specs lock the guarantee in, so a future edit to `server.ts` that drops or weakens a header
 * fails CI loudly instead of shipping silently.
 *
 * Header contract:
 *  - Strict-Transport-Security: max-age=31536000; includeSubDomains
 *  - X-Content-Type-Options: nosniff
 *  - X-Frame-Options: DENY (explicit — aligned with frame-ancestors 'none')
 *  - Referrer-Policy: strict-origin-when-cross-origin
 *  - Cross-Origin-Opener-Policy / Cross-Origin-Resource-Policy: same-origin
 *  - Permissions-Policy: camera/microphone/geolocation/payment/usb/etc denied
 *  - Content-Security-Policy: ENFORCED, structural directives only —
 *    frame-ancestors 'none', object-src 'none', base-uri 'self',
 *    form-action 'self'. It carries NO default-src/script-src/style-src, so
 *    inline SSR <script>/<style> keep working. There is NO
 *    Content-Security-Policy-Report-Only header
 *    (a report-only policy with no reporting sink collects nothing).
 *
 * Note on HSTS over plain HTTP: browsers ignore `Strict-Transport-Security`
 * received over an `http://` connection, but the SERVER still emits the
 * header unconditionally. The E2E harness serves over `http://localhost`,
 * so these specs assert the header VALUE the server produces — exactly
 * what a TLS-terminating proxy forwards to a real browser in production.
 */

/**
 * Asserts the full hardened security-header set on a single response's headers.
 * Module-scoped so it is shared by the regression test's 200 and 404 checks.
 */
const assertHardenedHeaders = (headers: Readonly<Record<string, string>>): void => {
  // API-SECURITY-HEADERS-001 — HSTS
  expect(headers['strict-transport-security']).toContain('max-age=31536000')
  expect(headers['strict-transport-security']).toContain('includeSubDomains')
  // API-SECURITY-HEADERS-002 — nosniff
  expect(headers['x-content-type-options']).toBe('nosniff')
  // API-SECURITY-HEADERS-003 — anti-clickjacking (explicit DENY)
  expect(headers['x-frame-options']).toBe('DENY')
  // API-SECURITY-HEADERS-004 — Referrer-Policy
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
  // API-SECURITY-HEADERS-005 — cross-origin isolation
  expect(headers['cross-origin-opener-policy']).toBe('same-origin')
  expect(headers['cross-origin-resource-policy']).toBe('same-origin')
  // API-SECURITY-HEADERS-006 — Permissions-Policy
  expect(headers['permissions-policy']).toContain('camera=()')
  expect(headers['permissions-policy']).toContain('microphone=()')
  expect(headers['permissions-policy']).toContain('geolocation=()')
  // API-SECURITY-HEADERS-007 — enforced structural CSP; NO report-only header
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(headers['content-security-policy']).toContain("object-src 'none'")
  expect(headers['content-security-policy']).toContain("base-uri 'self'")
  expect(headers['content-security-policy']).toContain("form-action 'self'")
  expect(headers['content-security-policy']).not.toContain('script-src')
  expect(headers['content-security-policy-report-only']).toBeUndefined()
}

/**
 * The one feature a response may re-open. A page that draws a recorder must
 * grant the microphone to its OWN origin, or `getUserMedia` rejects before the
 * browser even asks the visitor; every other page keeps it denied.
 */
const MICROPHONE_GRANTED = 'microphone=(self)'
const MICROPHONE_DENIED = 'microphone=()'

/**
 * A field-service app with every way a page can come to record, plus a page
 * that never does (API-SECURITY-HEADERS-008):
 *   - `/assistant`       an `ai-chat` with `voiceInput` (push-to-talk)
 *   - `/compte-rendu`    a page embedding, through `formRef`, a form whose
 *                        `enregistrement` field declares `recordAudio`
 *   - `/forms/comptes-rendus`  that same form on its standalone route
 *   - `/accueil`         a plain page — the negative control on the SAME app,
 *                        so a grant applied app-wide cannot pass as per-page
 */
const recordingApp = {
  name: 'interventions-terrain',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'enregistrements' }],
  tables: [
    {
      id: 1,
      name: 'comptes_rendus',
      fields: [
        { id: 1, name: 'titre', type: 'single-line-text', required: true },
        { id: 2, name: 'enregistrement', type: 'single-attachment', bucket: 'enregistrements' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'comptes-rendus',
      title: "Compte rendu d'intervention",
      submitTo: { table: 'comptes_rendus' },
      fields: [
        { kind: 'table-field', column: 'titre', required: true },
        { kind: 'table-field', column: 'enregistrement', accept: 'audio/*', recordAudio: {} },
      ],
    },
  ],
  pages: [
    {
      name: 'assistant',
      path: '/assistant',
      meta: { lang: 'fr-FR', title: 'Assistant', description: 'Dictée' },
      components: [{ type: 'ai-chat', voiceInput: { mode: 'draft', language: 'fr' } }],
    },
    {
      name: 'compte-rendu',
      path: '/compte-rendu',
      meta: { lang: 'fr-FR', title: 'Compte rendu', description: 'Formulaire intégré' },
      components: [{ type: 'form', formRef: 'comptes-rendus' }],
    },
    {
      name: 'accueil',
      path: '/accueil',
      meta: { lang: 'fr-FR', title: 'Accueil', description: 'Page sans enregistreur' },
      components: [{ type: 'container', content: 'Interventions du jour' }],
    },
  ],
} as AppEncoded

/**
 * A technician's note whose TEXT spells a recorder's own markup attribute
 * (API-SECURITY-HEADERS-009). Record data reaches the rendered HTML; the header is decided from the
 * page's config.
 */
const MARKER_LITERAL = 'data-captures-microphone'
const NOTE_WITH_MARKER = `Relevé du compteur : ${MARKER_LITERAL}="true" noté par erreur dans le rapport.`

/** Intervention notes, each rendered on its own page at `/notes/:slug`. */
const notesTable = {
  name: 'notes',
  fields: [
    { id: 1, name: 'slug', type: 'single-line-text', required: true },
    { id: 2, name: 'texte', type: 'long-text' },
  ],
}

const notePage = {
  name: 'note',
  path: '/notes/:slug',
  collection: { table: 'notes', slugField: 'slug' },
  components: [
    { type: 'container', props: { 'data-testid': 'note-texte' }, content: '$record.texte' },
  ],
}

/** The notes page alone: no recorder anywhere in the app. */
const notesApp = {
  name: 'notes-interventions',
  tables: [
    {
      id: 1,
      ...notesTable,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [notePage],
} as AppEncoded

/**
 * The regression's single boot: the field-service app with the notes page
 * added, so both criteria run against one server.
 */
const recordingAndNotesApp = {
  ...recordingApp,
  // A signed-out visitor reads a note's page: in an app with auth, a table
  // opens to her on a page only when its `read` is `all`.
  tables: [...(recordingApp.tables ?? []), { id: 2, ...notesTable, permissions: { read: 'all' } }],
  pages: [...(recordingApp.pages ?? []), notePage],
} as AppEncoded

test.describe('US-SECURITY-RESPONSE-HEADERS: hardened HTTP security headers', () => {
  // ============================================================================
  // @spec tests — EXHAUSTIVE coverage (one per header guarantee)
  // ============================================================================

  test(
    'API-SECURITY-HEADERS-001: Strict-Transport-Security pins a one-year max-age with includeSubDomains',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A running Sovrium app (no special config needed — headers are
      // applied platform-wide by the first middleware).
      await startServerWithSchema({ name: 'test-app' })

      // WHEN: Any HTTP response is fetched
      const response = await request.get('/api/health')

      // THEN: HSTS pins a 1-year (31536000s) policy that also covers subdomains.
      const hsts = response.headers()['strict-transport-security']
      expect(hsts).toBeDefined()
      expect(hsts).toContain('max-age=31536000')
      expect(hsts).toContain('includeSubDomains')
    }
  )

  test(
    'API-SECURITY-HEADERS-002: X-Content-Type-Options disables MIME sniffing',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A running Sovrium app
      await startServerWithSchema({ name: 'test-app' })

      // WHEN: An HTTP response is fetched
      const response = await request.get('/api/health')

      // THEN: nosniff prevents browsers from MIME-sniffing the body.
      expect(response.headers()['x-content-type-options']).toBe('nosniff')
    }
  )

  test(
    'API-SECURITY-HEADERS-003: X-Frame-Options is DENY (anti-clickjacking)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A running Sovrium app
      await startServerWithSchema({ name: 'test-app' })

      // WHEN: An HTTP response is fetched
      const response = await request.get('/api/health')

      // THEN: X-Frame-Options is DENY — set explicitly (not Hono's weaker
      // SAMEORIGIN default) to align the legacy anti-framing header with the
      // enforced CSP `frame-ancestors 'none'`.
      expect(response.headers()['x-frame-options']).toBe('DENY')
    }
  )

  test(
    'API-SECURITY-HEADERS-004: Referrer-Policy is strict-origin-when-cross-origin',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A running Sovrium app
      await startServerWithSchema({ name: 'test-app' })

      // WHEN: An HTTP response is fetched
      const response = await request.get('/api/health')

      // THEN: Referrer leakage is constrained to the origin on cross-site nav.
      expect(response.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin')
    }
  )

  test(
    'API-SECURITY-HEADERS-005: Cross-Origin isolation headers (COOP / CORP) are same-origin',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A running Sovrium app
      await startServerWithSchema({ name: 'test-app' })

      // WHEN: An HTTP response is fetched
      const response = await request.get('/api/health')

      // THEN: COOP severs the opener relationship for cross-origin windows,
      // and CORP blocks cross-origin resource embedding — both same-origin.
      expect(response.headers()['cross-origin-opener-policy']).toBe('same-origin')
      expect(response.headers()['cross-origin-resource-policy']).toBe('same-origin')
    }
  )

  test(
    'API-SECURITY-HEADERS-006: Permissions-Policy denies camera, microphone and geolocation',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A running Sovrium app
      await startServerWithSchema({ name: 'test-app' })

      // WHEN: An HTTP response is fetched
      const response = await request.get('/api/health')

      // THEN: Permissions-Policy is present and disables powerful features the
      // platform does not use. An empty allowlist serialises as `feature=()`,
      // which denies the feature for EVERY origin (including self).
      const permissionsPolicy = response.headers()['permissions-policy']
      expect(permissionsPolicy).toBeDefined()
      expect(permissionsPolicy).toContain('camera=()')
      expect(permissionsPolicy).toContain('microphone=()')
      expect(permissionsPolicy).toContain('geolocation=()')
      expect(permissionsPolicy).toContain('payment=()')
      expect(permissionsPolicy).toContain('usb=()')
    }
  )

  test(
    'API-SECURITY-HEADERS-007: Content-Security-Policy is ENFORCED with structural directives only (no report-only)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A running Sovrium app
      await startServerWithSchema({ name: 'test-app' })

      // WHEN: An HTTP response is fetched
      const response = await request.get('/api/health')

      // THEN: An ENFORCED Content-Security-Policy carries only the structural
      // directives that do not touch inline content:
      //  - frame-ancestors 'none'  → real clickjacking protection (ignored in a
      //                               report-only policy, so only bites enforced)
      //  - object-src 'none'       → kills <embed>/<object> injection
      //  - base-uri 'self'         → blocks <base>-tag hijacking
      //  - form-action 'self'      → constrains form POST targets
      const csp = response.headers()['content-security-policy']
      expect(csp).toBeDefined()
      expect(csp).toContain("frame-ancestors 'none'")
      expect(csp).toContain("object-src 'none'")
      expect(csp).toContain("base-uri 'self'")
      expect(csp).toContain("form-action 'self'")

      // AND: it OMITS default-src/script-src/style-src, so the SSR layer's
      // inline <script>/<style> blocks keep working. A premature flip that adds
      // script-src/style-src to the enforced policy (which would break inline
      // SSR scripts) is caught here.
      expect(csp).not.toContain('default-src')
      expect(csp).not.toContain('script-src')
      expect(csp).not.toContain('style-src')

      // AND: there is NO report-only header — a report-only policy with no
      // reporting sink collects nothing and only emits console warnings.
      expect(response.headers()['content-security-policy-report-only']).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-HEADERS-008: a page or form that draws a recorder grants microphone=(self) while camera and geolocation stay denied; a plain page on the same app keeps microphone=()',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: The field-service app: a push-to-talk chat, a page embedding a
      // recording form, that form's own route, and a plain page
      await startServerWithSchema(recordingApp)

      // WHEN / THEN: each page that draws a recorder grants the microphone to
      // its own origin — and ONLY the microphone: the rest of the structural
      // policy stands on the same response
      for (const path of ['/assistant', '/compte-rendu', '/forms/comptes-rendus']) {
        const response = await request.get(path)
        expect(response.status(), path).toBe(200)
        const policy = response.headers()['permissions-policy']
        expect(policy, path).toContain(MICROPHONE_GRANTED)
        expect(policy, path).not.toContain(MICROPHONE_DENIED)
        expect(policy, path).toContain('camera=()')
        expect(policy, path).toContain('geolocation=()')
      }

      // THEN: the plain page of the SAME app keeps the microphone denied — the
      // grant follows the page that records, not the app that has a recorder
      const plain = await request.get('/accueil')
      expect(plain.status()).toBe(200)
      expect(plain.headers()['permissions-policy']).toContain(MICROPHONE_DENIED)
      expect(plain.headers()['permissions-policy']).not.toContain(MICROPHONE_GRANTED)
    }
  )

  test(
    'API-SECURITY-HEADERS-009: record data that spells a marker attribute does not grant the microphone: the page keeps microphone=()',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A notes page with no recorder, and one note whose text spells
      // a recorder's own markup attribute
      await startServerWithSchema(notesApp)
      await executeQuery(
        `INSERT INTO notes (slug, texte) VALUES ('releve-compteur', '${NOTE_WITH_MARKER}')`
      )

      // WHEN: Anyone opens that note
      const response = await request.get('/notes/releve-compteur')

      // THEN (POSITIVE CONTROL): the page rendered this record and the literal
      // really is in the body. Without it, the header assertion below would
      // also pass on a 404 or on a page that dropped the field.
      expect(response.status()).toBe(200)
      expect(await response.text()).toContain(MARKER_LITERAL)

      // THEN: the microphone stays denied — the grant is decided from the
      // page's CONFIG, and a value a visitor or an import can write into a
      // record never unlocks it
      const policy = response.headers()['permissions-policy']
      expect(policy).toContain(MICROPHONE_DENIED)
      expect(policy).not.toContain(MICROPHONE_GRANTED)
    }
  )

  // ── Operator-named framing origins (SOVRIUM_FRAME_ANCESTORS). The variable
  // is read once at start, so each test boots its own spawned server.

  test(
    'API-SECURITY-HEADERS-010: With two framing origins named, a page, an API answer and a static file each carry frame-ancestors with both origins, the other directives unchanged, and no X-Frame-Options',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: An app with a page and a public file, started with two framing origins
      await startServerWithSchema(
        {
          name: 'atelier-preview',
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'Atelier' }],
            },
          ],
        },
        {
          mode: 'spawn',
          env: {
            SOVRIUM_FRAME_ANCESTORS: 'https://editor.example.com https://other.example:8443',
          },
        }
      )

      // WHEN: A page, an API answer and a static file are requested
      const answers = [
        await request.get('/'),
        await request.get('/api/health'),
        await request.get('/robots.txt'),
      ]

      // THEN: Each names both origins in frame-ancestors, keeps the three other
      // structural directives, and drops X-Frame-Options (it cannot name a list)
      for (const answer of answers) {
        const csp = answer.headers()['content-security-policy'] ?? ''
        expect(csp).toContain(
          'frame-ancestors https://editor.example.com https://other.example:8443'
        )
        expect(csp).not.toContain("frame-ancestors 'none'")
        expect(csp).toContain("object-src 'none'")
        expect(csp).toContain("base-uri 'self'")
        expect(csp).toContain("form-action 'self'")
        expect(answer.headers()['x-frame-options']).toBeUndefined()
      }
    }
  )

  test(
    "API-SECURITY-HEADERS-011: With framing origins named, an address a page frames answers frame-ancestors 'self' plus the list, and a signed bucket download keeps default-src 'none'",
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An app whose deliveries page frames its own booking page, with
      // auth for the bucket upload, started with one framing origin
      await startServerWithSchema(
        {
          name: 'atelier-preview',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'deliveries',
              path: '/deliveries',
              components: [
                {
                  type: 'iframe',
                  props: { src: '/embeds/booking', title: 'Book a delivery slot' },
                },
              ],
            },
            {
              name: 'booking',
              path: '/embeds/booking',
              components: [{ type: 'text', element: 'p', content: 'Pick a slot' }],
            },
          ],
        },
        { mode: 'spawn', env: { SOVRIUM_FRAME_ANCESTORS: 'https://editor.example.com' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The framed booking page is requested
      const framed = await request.get('/embeds/booking')

      // THEN: It answers 'self' followed by the operator's list
      expect(framed.headers()['content-security-policy']).toContain(
        "frame-ancestors 'self' https://editor.example.com"
      )

      // WHEN: A file is uploaded, signed and downloaded through its signed URL
      const upload = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'menu.txt', mimeType: 'text/plain', buffer: Buffer.from('Soupe du jour') },
        },
      })
      const { key } = await upload.json()
      const { signedUrl } = await (
        await request.post('/api/buckets/system/sign', { data: { path: key } })
      ).json()
      const download = await request.get(signedUrl)

      // THEN: The download keeps its stricter policy, untouched by the list
      expect(download.status()).toBe(200)
      const csp = download.headers()['content-security-policy'] ?? ''
      expect(csp).toContain("default-src 'none'")
      expect(csp).not.toContain('https://editor.example.com')
    }
  )

  test(
    'API-SECURITY-HEADERS-012: A framing value with a path, a wildcard host, a star, a keyword, an http origin other than localhost, or nothing at all refuses to start, naming the variable and the entry',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Six values the origin grammar refuses, each with the sentence it must print
      const refused: ReadonlyArray<readonly [string, string]> = [
        [
          'https://editor.example.com/app',
          '"https://editor.example.com/app" is not an origin (no path allowed)',
        ],
        ['https://*.example.com', '"https://*.example.com" is not allowed (no wildcard host)'],
        ['*', '"*" is not allowed (name each origin)'],
        ["'self'", `"'self'" is not allowed (name each origin)`],
        [
          'http://editor.example.com',
          '"http://editor.example.com" is not allowed (use https, or http only for localhost)',
        ],
        ['   ', 'SOVRIUM_FRAME_ANCESTORS is set but names no origin'],
      ]

      // WHEN: The app is started with each
      // THEN: Each start is refused with its sentence, naming the variable
      for (const [value, sentence] of refused) {
        await expect(
          startServerWithSchema(
            { name: 'atelier-preview' },
            { mode: 'spawn', env: { SOVRIUM_FRAME_ANCESTORS: value } }
          )
        ).rejects.toThrow(sentence)
      }

      // AND: a well-formed localhost origin starts (the control)
      await startServerWithSchema(
        { name: 'atelier-preview' },
        { mode: 'spawn', env: { SOVRIUM_FRAME_ANCESTORS: 'http://localhost:5173' } }
      )
    }
  )

  test(
    "API-SECURITY-HEADERS-013: Inside the desktop app, a page frames itself, the video players the engine draws and the sites the app's own frames name, and nothing else",
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: a pottery studio whose welcome page plays its film from YouTube and from
      // Vimeo and frames its map from OpenStreetMap, opened in the desktop app
      const desktop = await startDesktopEngine({
        name: 'atelier-terre',
        pages: [
          {
            name: 'welcome',
            path: '/',
            components: [
              {
                type: 'video',
                props: { src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'The kiln' },
              },
              {
                type: 'video',
                props: { src: 'https://vimeo.com/76979871', title: 'Throwing a bowl' },
              },
              {
                type: 'iframe',
                props: {
                  src: 'https://www.openstreetmap.org/export/embed.html?bbox=2.33,48.85,2.36,48.87',
                  title: 'Find the studio',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the desktop window opens the welcome page
      const response = await fetch(`${desktop.url}/`)
      expect(response.status).toBe(200)
      const csp = response.headers.get('content-security-policy') ?? ''
      const frameSrc = (/frame-src ([^;]*)/.exec(csp)?.[1] ?? '').split(/\s+/)

      // THEN: the page may frame itself, both players and the map's site
      expect(frameSrc).toEqual(
        expect.arrayContaining([
          "'self'",
          'https://www.youtube.com',
          'https://player.vimeo.com',
          'https://www.openstreetmap.org',
        ])
      )
      // AND: no other site, no wildcard and no other address on this computer
      expect(frameSrc.some((source) => source === '*' || source.includes('127.0.0.1'))).toBe(false)
      expect(frameSrc).not.toContain('https://example.com')
    }
  )

  // ============================================================================
  // @regression test — ONE optimized integration test.
  //
  // Verifies the FULL hardened header set in a single pass, and additionally
  // proves the headers are applied PLATFORM-WIDE (not just on /api/health) by
  // re-checking on an API 404 — the security middleware is the first `use('*')`
  // so it runs before route matching and covers error responses too.
  // ============================================================================

  test(
    'API-SECURITY-HEADERS-REGRESSION: every response carries the full hardened security header set',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      startDesktopEngine,
    }) => {
      await startServerWithSchema({ name: 'test-app' })

      // Fetch a single 200 API response once; each @spec step below asserts its
      // own header guarantee against it (real per-criterion coverage, not a
      // single bundled assertion).
      const response = await request.get('/api/health')
      expect(response.status()).toBe(200)
      const headers = response.headers()

      await test.step('API-SECURITY-HEADERS-001: HSTS pins a 1-year max-age with includeSubDomains', async () => {
        expect(headers['strict-transport-security']).toContain('max-age=31536000')
        expect(headers['strict-transport-security']).toContain('includeSubDomains')
      })

      await test.step('API-SECURITY-HEADERS-002: X-Content-Type-Options disables MIME sniffing', async () => {
        expect(headers['x-content-type-options']).toBe('nosniff')
      })

      await test.step('API-SECURITY-HEADERS-003: X-Frame-Options is DENY (anti-clickjacking)', async () => {
        expect(headers['x-frame-options']).toBe('DENY')
      })

      await test.step('API-SECURITY-HEADERS-004: Referrer-Policy is strict-origin-when-cross-origin', async () => {
        expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
      })

      await test.step('API-SECURITY-HEADERS-005: COOP and CORP are both same-origin', async () => {
        expect(headers['cross-origin-opener-policy']).toBe('same-origin')
        expect(headers['cross-origin-resource-policy']).toBe('same-origin')
      })

      await test.step('API-SECURITY-HEADERS-006: Permissions-Policy denies camera, microphone and geolocation', async () => {
        expect(headers['permissions-policy']).toContain('camera=()')
        expect(headers['permissions-policy']).toContain('microphone=()')
        expect(headers['permissions-policy']).toContain('geolocation=()')
      })

      await test.step('API-SECURITY-HEADERS-007: CSP enforced (structural only), no report-only header', async () => {
        expect(headers['content-security-policy']).toContain("frame-ancestors 'none'")
        expect(headers['content-security-policy']).toContain("object-src 'none'")
        expect(headers['content-security-policy']).toContain("base-uri 'self'")
        expect(headers['content-security-policy']).toContain("form-action 'self'")
        expect(headers['content-security-policy']).not.toContain('script-src')
        expect(headers['content-security-policy-report-only']).toBeUndefined()
      })

      await test.step('API-SECURITY-HEADERS-008: a recording page grants microphone=(self), a plain page does not', async () => {
        await startServerWithSchema(recordingAndNotesApp)
        for (const path of ['/assistant', '/compte-rendu', '/forms/comptes-rendus']) {
          const recorder = await request.get(path)
          expect(recorder.headers()['permissions-policy'], path).toContain(MICROPHONE_GRANTED)
          expect(recorder.headers()['permissions-policy'], path).toContain('camera=()')
        }
        const plain = await request.get('/accueil')
        expect(plain.headers()['permissions-policy']).toContain(MICROPHONE_DENIED)
      })

      await test.step('API-SECURITY-HEADERS-009: record text spelling the marker does not grant the microphone', async () => {
        await executeQuery(
          `INSERT INTO notes (slug, texte) VALUES ('releve-compteur', '${NOTE_WITH_MARKER}')`
        )
        const note = await request.get('/notes/releve-compteur')
        expect(await note.text()).toContain(MARKER_LITERAL)
        expect(note.headers()['permissions-policy']).toContain(MICROPHONE_DENIED)
      })

      await test.step('API-SECURITY-HEADERS: static assets carry a correct, non-octet-stream Content-Type under nosniff', async () => {
        // With X-Content-Type-Options: nosniff a browser refuses a <script> served as
        // application/octet-stream. Assert a served asset carries its real type (CSS here) rather
        // than the octet-stream fallback, alongside nosniff.
        const css = await request.get('/assets/output.css')
        expect(css.status()).toBe(200)
        const contentType = css.headers()['content-type'] ?? ''
        expect(contentType).toContain('text/css')
        expect(contentType).not.toContain('application/octet-stream')
        expect(css.headers()['x-content-type-options']).toBe('nosniff')
      })

      await test.step('API-SECURITY-HEADERS-001..007: hardened headers also cover non-200 (404) responses', async () => {
        // The security middleware is the first `use('*')` — it runs before
        // route matching, so even an unmatched path carries the full set.
        const notFound = await request.get('/api/this-route-does-not-exist')
        expect(notFound.status()).toBe(404)
        assertHardenedHeaders(notFound.headers())
      })

      // The framing list is read once at start: each step below boots a spawned server.
      await test.step('API-SECURITY-HEADERS-010: named framing origins replace frame-ancestors and drop X-Frame-Options', async () => {
        await startServerWithSchema(
          {
            name: 'atelier-preview',
            pages: [
              {
                name: 'home',
                path: '/',
                components: [{ type: 'text', element: 'h1', content: 'Atelier' }],
              },
            ],
          },
          {
            mode: 'spawn',
            freshDatabase: true,
            env: {
              SOVRIUM_FRAME_ANCESTORS: 'https://editor.example.com https://other.example:8443',
            },
          }
        )
        for (const path of ['/', '/api/health', '/robots.txt']) {
          const answer = await request.get(path)
          const csp = answer.headers()['content-security-policy'] ?? ''
          expect(csp, path).toContain(
            'frame-ancestors https://editor.example.com https://other.example:8443'
          )
          expect(csp, path).toContain("object-src 'none'")
          expect(answer.headers()['x-frame-options'], path).toBeUndefined()
        }
      })

      await test.step("API-SECURITY-HEADERS-011: a self-framed address answers 'self' plus the list, a signed download keeps default-src 'none'", async () => {
        await startServerWithSchema(
          {
            name: 'atelier-preview',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            pages: [
              {
                name: 'deliveries',
                path: '/deliveries',
                components: [
                  {
                    type: 'iframe',
                    props: { src: '/embeds/booking', title: 'Book a delivery slot' },
                  },
                ],
              },
              {
                name: 'booking',
                path: '/embeds/booking',
                components: [{ type: 'text', element: 'p', content: 'Pick a slot' }],
              },
            ],
          },
          {
            mode: 'spawn',
            freshDatabase: true,
            env: { SOVRIUM_FRAME_ANCESTORS: 'https://editor.example.com' },
          }
        )
        await createAuthenticatedAdmin()
        expect(
          (await request.get('/embeds/booking')).headers()['content-security-policy']
        ).toContain("frame-ancestors 'self' https://editor.example.com")
        const upload = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'menu.txt', mimeType: 'text/plain', buffer: Buffer.from('Soupe') },
          },
        })
        const { key } = await upload.json()
        const { signedUrl } = await (
          await request.post('/api/buckets/system/sign', { data: { path: key } })
        ).json()
        const download = await request.get(signedUrl)
        expect(download.status()).toBe(200)
        expect(download.headers()['content-security-policy']).toContain("default-src 'none'")
      })

      await test.step('API-SECURITY-HEADERS-012: a malformed framing value refuses to start, naming the entry', async () => {
        await expect(
          startServerWithSchema(
            { name: 'atelier-preview' },
            {
              mode: 'spawn',
              freshDatabase: true,
              env: { SOVRIUM_FRAME_ANCESTORS: 'https://editor.example.com/app' },
            }
          )
        ).rejects.toThrow('"https://editor.example.com/app" is not an origin (no path allowed)')
        await expect(
          startServerWithSchema(
            { name: 'atelier-preview' },
            { mode: 'spawn', freshDatabase: true, env: { SOVRIUM_FRAME_ANCESTORS: '   ' } }
          )
        ).rejects.toThrow('SOVRIUM_FRAME_ANCESTORS is set but names no origin')
      })

      // Re-boot: the same studio opened in the desktop app is what -013 tests
      await test.step("API-SECURITY-HEADERS-013: inside the desktop app, a page frames itself, the engine's players and the sites its frames name", async () => {
        const desktop = await startDesktopEngine({
          name: 'atelier-terre',
          pages: [
            {
              name: 'welcome',
              path: '/',
              components: [
                {
                  type: 'video',
                  props: { src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'The kiln' },
                },
                {
                  type: 'video',
                  props: { src: 'https://vimeo.com/76979871', title: 'Throwing a bowl' },
                },
                {
                  type: 'iframe',
                  props: {
                    src: 'https://www.openstreetmap.org/export/embed.html?bbox=2.33,48.85,2.36,48.87',
                    title: 'Find the studio',
                  },
                },
              ],
            },
          ],
        })
        const response = await fetch(`${desktop.url}/`)
        expect(response.status).toBe(200)
        const csp = response.headers.get('content-security-policy') ?? ''
        const frameSrc = (/frame-src ([^;]*)/.exec(csp)?.[1] ?? '').split(/\s+/)
        expect(frameSrc).toEqual(
          expect.arrayContaining([
            "'self'",
            'https://www.youtube.com',
            'https://player.vimeo.com',
            'https://www.openstreetmap.org',
          ])
        )
        expect(frameSrc.some((source) => source === '*' || source.includes('127.0.0.1'))).toBe(
          false
        )
        expect(frameSrc).not.toContain('https://example.com')
      })
    }
  )
})
