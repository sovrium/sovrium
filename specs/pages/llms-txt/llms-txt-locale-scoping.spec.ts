/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for per-locale scoping of /llms.txt + /llms-full.txt
 *
 * User Story: US-PAGES-LLMS-TXT-LOCALE-SCOPING-001
 * Source: src/application/use-cases/server/static-content-generators.ts
 *
 * A bilingual site serves one document per language, never one file carrying both.
 *
 * The contract these tests lock: the ROOT routes serve the DEFAULT language
 * only, each declared language code additionally answers at
 * `/{lang}/llms.txt` + `/{lang}/llms-full.txt`, and a page that carries no
 * declared `/{lang}/` prefix is locale-neutral — it belongs to every locale
 * route, which is what leaves a single-language app's documents as they are.
 *
 * APP-PAGES-LLMS-016 is the guard for a single-language app: keeping only pages whose path carries
 * a `/{lang}/` prefix would empty the root document of every unprefixed app.
 */

/** Marker sentences, one per fixture body, so every assertion discriminates. */
const EN_OVERVIEW = '# Locale Overview EN'
const EN_INSTALL = '# Locale Install EN'
const FR_OVERVIEW = '# Aperçu Localisé FR'
const FR_INSTALL = '# Installation Localisée FR'
const SHARED_NOTE = 'SHARED-NOTE-BODY-MARKER'

const LANGUAGES = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
  ],
} as const

const docsPage = (id: string, lang: 'en' | 'fr') =>
  ({
    id,
    name: `docs-${lang}`,
    path: `/${lang}/docs/:slug`,
    components: [],
    contentDir: {
      directory: `specs/fixtures/content/docs-i18n/${lang}`,
      slugFrom: 'filename' as const,
      nav: { enabled: true, groupBy: 'category' },
    },
    markdown: { layout: 'docs' as const },
  }) as const

/**
 * A collection declared once per locale over ONE shared source directory — the
 * shape a public website gives its changelog, whose English body is authored once
 * and rendered under both `/en/changelog` and `/fr/changelog`.
 */
const notesPage = (id: string, lang: 'en' | 'fr') =>
  ({
    id,
    name: `notes-${lang}`,
    path: `/${lang}/notes/:slug`,
    components: [],
    contentDir: {
      directory: 'specs/fixtures/content/notes-shared',
      slugFrom: 'filename' as const,
      nav: { enabled: true, groupBy: 'category' },
    },
    markdown: { layout: 'docs' as const },
  }) as const

/** The bilingual app under test: two locales + one shared-source collection. */
const BILINGUAL_LLMS_APP = {
  name: 'llms-locale-scoping-app',
  languages: LANGUAGES,
  pages: [docsPage('1', 'en'), docsPage('2', 'fr'), notesPage('3', 'en'), notesPage('4', 'fr')],
} as const

/**
 * The SAME app with the French half removed and no `languages` block: the
 * oracle for "what the default-locale-only concatenation weighs". Booting it
 * and measuring its body is what makes the byte-equality criterion a real
 * comparison instead of a restatement of the implementation.
 */
const DEFAULT_LOCALE_ONLY_APP = {
  name: 'llms-locale-scoping-oracle',
  pages: [docsPage('1', 'en'), notesPage('3', 'en')],
} as const

/**
 * A single-language app that declares NO `languages` block and whose pages
 * carry no `/{lang}/` prefix.
 */
const UNPREFIXED_LLMS_APP = {
  name: 'llms-locale-scoping-unprefixed',
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:slug',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs-i18n/en',
        slugFrom: 'filename' as const,
        nav: { enabled: true, groupBy: 'category' },
      },
      markdown: { layout: 'docs' as const },
    },
  ],
} as const

interface SpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
}

/** Fetch a text route and return `{ status, body }`. */
const fetchText = async (page: Page, path: string): Promise<{ status: number; body: string }> => {
  const response = await page.goto(path)
  return { status: response?.status() ?? 0, body: (await response?.text()) ?? '' }
}

/** UTF-8 byte length, which is what the served document actually weighs. */
const byteLength = (body: string): number => new TextEncoder().encode(body).length

/**
 * Bodies hoisted to module scope so the @regression runs the SAME assertions as
 * each @spec instead of a paraphrase. Each boots its own schema, which is what
 * a regression step is allowed to do.
 */

const expectLlms010 = async ({ startServerWithSchema, page }: SpecContext): Promise<void> => {
  // GIVEN: a bilingual app whose `en` and `fr` docs collections hold different bodies
  await startServerWithSchema(BILINGUAL_LLMS_APP)

  // WHEN: the ROOT /llms-full.txt is requested
  const { status, body } = await fetchText(page, '/llms-full.txt')

  // THEN: it carries the default language's bodies …
  expect(status).toBe(200)
  expect(body).toContain(EN_OVERVIEW)
  expect(body).toContain(EN_INSTALL)

  // … and NONE of the non-default language's. (The positive assertions above
  // are the control: a 404 or an empty body cannot satisfy them, so these
  // absences mean "excluded" rather than "nothing was served".)
  expect(body).not.toContain(FR_OVERVIEW)
  expect(body).not.toContain(FR_INSTALL)
}

const expectLlms011 = async ({ startServerWithSchema, page }: SpecContext): Promise<void> => {
  // GIVEN: the bilingual app, and the same app with its French half removed
  await startServerWithSchema(BILINGUAL_LLMS_APP)
  const bilingual = await fetchText(page, '/llms-full.txt')
  expect(bilingual.status).toBe(200)
  expect(bilingual.body).toContain(EN_OVERVIEW)

  await startServerWithSchema(DEFAULT_LOCALE_ONLY_APP)
  const oracle = await fetchText(page, '/llms-full.txt')
  expect(oracle.status).toBe(200)
  expect(oracle.body).toContain(EN_OVERVIEW)

  // WHEN: the two documents are weighed
  // THEN: the bilingual app's ROOT document weighs exactly what the
  // default-locale-only app serves — nothing of the other locale rides along
  expect(byteLength(bilingual.body)).toBe(byteLength(oracle.body))
}

const expectLlms012 = async ({ startServerWithSchema, page }: SpecContext): Promise<void> => {
  // GIVEN: a bilingual app whose articles exist at one URL per locale
  await startServerWithSchema(BILINGUAL_LLMS_APP)

  // WHEN: the ROOT /llms.txt index is requested
  const { status, body } = await fetchText(page, '/llms.txt')

  // THEN: every bullet addresses the default locale …
  expect(status).toBe(200)
  expect(body).toContain('](/en/docs/overview)')
  expect(body).toContain('](/en/docs/install)')

  // … and no bullet addresses another locale, so each article is listed once
  expect(body).not.toContain('](/fr/')
  expect(body.split('\n').filter((line) => line.startsWith('- ['))).toHaveLength(3)
}

const expectLlms013 = async ({ startServerWithSchema, page }: SpecContext): Promise<void> => {
  // GIVEN: a bilingual app declaring `en` (default) and `fr`
  await startServerWithSchema(BILINGUAL_LLMS_APP)

  // WHEN: the per-language index is requested for each declared code
  const en = await fetchText(page, '/en/llms.txt')
  const fr = await fetchText(page, '/fr/llms.txt')

  // THEN: every declared code answers — the default included, so an agent can
  // build the address from a language code without special-casing the default
  expect(en.status).toBe(200)
  expect(fr.status).toBe(200)

  // AND: each index lists only its own locale's URLs
  expect(en.body).toContain('](/en/docs/overview)')
  expect(en.body).not.toContain('](/fr/')
  expect(fr.body).toContain('](/fr/docs/overview)')
  expect(fr.body).not.toContain('](/en/')
}

const expectLlms014 = async ({ startServerWithSchema, page }: SpecContext): Promise<void> => {
  // GIVEN: a bilingual app whose two collections hold different bodies
  await startServerWithSchema(BILINGUAL_LLMS_APP)

  // WHEN: the per-language full document is requested for each declared code
  const en = await fetchText(page, '/en/llms-full.txt')
  const fr = await fetchText(page, '/fr/llms-full.txt')

  // THEN: each serves its own locale's bodies and excludes every other's
  expect(en.status).toBe(200)
  expect(en.body).toContain(EN_OVERVIEW)
  expect(en.body).not.toContain(FR_OVERVIEW)

  expect(fr.status).toBe(200)
  expect(fr.body).toContain(FR_OVERVIEW)
  expect(fr.body).toContain(FR_INSTALL)
  expect(fr.body).not.toContain(EN_OVERVIEW)
  expect(fr.body).not.toContain(EN_INSTALL)
}

const expectLlms015 = async ({ startServerWithSchema, page }: SpecContext): Promise<void> => {
  // GIVEN: one shared source directory declared as a collection once per locale
  // (the changelog shape: an English body rendered under both `/en` and `/fr`)
  await startServerWithSchema(BILINGUAL_LLMS_APP)

  // WHEN: each locale's full document is requested
  const root = await fetchText(page, '/llms-full.txt')
  const fr = await fetchText(page, '/fr/llms-full.txt')

  // THEN: the shared body appears exactly ONCE in each
  expect(root.status).toBe(200)
  expect(root.body.split(SHARED_NOTE)).toHaveLength(2)
  expect(fr.status).toBe(200)
  expect(fr.body.split(SHARED_NOTE)).toHaveLength(2)
}

const expectLlms016 = async ({ startServerWithSchema, page }: SpecContext): Promise<void> => {
  // GIVEN: an app declaring no `languages` and a page with no `/{lang}/` prefix
  await startServerWithSchema(UNPREFIXED_LLMS_APP)

  // WHEN: the root routes are requested
  const full = await fetchText(page, '/llms-full.txt')
  const index = await fetchText(page, '/llms.txt')

  // THEN: the root still serves every content-directory page, unchanged
  expect(full.status).toBe(200)
  expect(full.body).toContain(EN_OVERVIEW)
  expect(full.body).toContain(EN_INSTALL)
  expect(index.body).toContain('](/docs/overview)')

  // AND: no per-language route is registered for an app that declares none
  const unlisted = await fetchText(page, '/en/llms.txt')
  expect(unlisted.status).toBe(404)
}

/**
 * The bilingual app whose `llms` header is written as translation keys, and
 * whose two docs collections name their sections in their own language
 * (APP-PAGES-LLMS-020, -022).
 */
const TRANSLATED_LLMS_APP = {
  name: 'acme-handbook',
  languages: {
    ...LANGUAGES,
    translations: {
      en: {
        'llms.title': 'Acme Handbook',
        'llms.desc': 'Everything the Acme team needs to know, in English.',
      },
      fr: {
        'llms.title': 'Manuel Acme',
        'llms.desc': "Tout ce que l'équipe Acme doit savoir, en français.",
      },
    },
  },
  llms: { title: '$t:llms.title', description: '$t:llms.desc' },
  pages: [
    {
      ...docsPage('1', 'en'),
      contentDir: {
        ...docsPage('1', 'en').contentDir,
        nav: {
          enabled: true,
          groupBy: 'category',
          groupLabels: { Intro: 'Start here', Guides: 'How-to guides' },
        },
      },
    },
    {
      ...docsPage('2', 'fr'),
      contentDir: {
        ...docsPage('2', 'fr').contentDir,
        nav: {
          enabled: true,
          groupBy: 'category',
          groupLabels: { Intro: 'Pour commencer', Guides: 'Guides pratiques' },
        },
      },
    },
  ],
} as const

const expectLlms020 = async ({ startServerWithSchema, page }: SpecContext): Promise<void> => {
  // GIVEN: a bilingual app whose llms title and description are `$t:` keys
  // translated in both languages
  await startServerWithSchema(TRANSLATED_LLMS_APP)

  // WHEN: the root, the English and the French indexes are requested
  const root = await fetchText(page, '/llms.txt')
  const english = await fetchText(page, '/en/llms.txt')
  const french = await fetchText(page, '/fr/llms.txt')

  // THEN: the root and /en/ open with the English header…
  expect(root.status).toBe(200)
  expect(root.body).toMatch(
    /^# Acme Handbook\n\n> Everything the Acme team needs to know, in English\.\n/
  )
  expect(english.body).toMatch(
    /^# Acme Handbook\n\n> Everything the Acme team needs to know, in English\.\n/
  )
  // …the French index opens with the French one…
  expect(french.status).toBe(200)
  expect(french.body).toMatch(
    /^# Manuel Acme\n\n> Tout ce que l'équipe Acme doit savoir, en français\.\n/
  )
  // …and no index shows an agent the raw key
  for (const { body } of [root, english, french]) {
    expect(body).not.toContain('$t:')
  }
}

const expectLlms022 = async ({ startServerWithSchema, page }: SpecContext): Promise<void> => {
  // GIVEN: a bilingual app whose English and French docs collections each label
  // the same section keys in their own language
  await startServerWithSchema(TRANSLATED_LLMS_APP)

  // WHEN: the root and the French indexes are requested
  const root = await fetchText(page, '/llms.txt')
  const french = await fetchText(page, '/fr/llms.txt')

  // THEN: each index heads its sections with the labels its own collection declares…
  expect(root.body).toMatch(/^## Start here$/m)
  expect(root.body).toMatch(/^## How-to guides$/m)
  expect(french.body).toMatch(/^## Pour commencer$/m)
  expect(french.body).toMatch(/^## Guides pratiques$/m)
  // …and never the other language's labels, nor the raw keys
  expect(root.body).not.toContain('## Pour commencer')
  expect(french.body).not.toContain('## Start here')
  expect(french.body).not.toMatch(/^## (Intro|Guides)$/m)
}

test.describe('US-PAGES-LLMS-TXT-LOCALE-SCOPING-001: llms txt locale scoping', () => {
  test(
    'APP-PAGES-LLMS-010: the root /llms-full.txt concatenates only the default language pages',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual app whose `en` and `fr` docs collections hold different bodies
      // WHEN: the ROOT /llms-full.txt is requested
      // THEN: it carries the default language's bodies and none of the other's
      await expectLlms010({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-LLMS-011: the root /llms-full.txt byte size equals the default-locale-only concatenation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the bilingual app, and the same app with its French half removed
      // WHEN: both root /llms-full.txt documents are fetched and weighed
      // THEN: the bilingual root weighs exactly the default-locale-only document
      await expectLlms011({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-LLMS-012: the root /llms.txt lists each article once, at its default-locale URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual app whose articles exist at one URL per locale
      // WHEN: the ROOT /llms.txt index is requested
      // THEN: every bullet is a default-locale URL, so each article is listed once
      await expectLlms012({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-LLMS-013: /{lang}/llms.txt serves that language index for every declared code',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual app declaring `en` (default) and `fr`
      // WHEN: /en/llms.txt and /fr/llms.txt are requested
      // THEN: both answer 200 and each lists only its own locale's URLs
      await expectLlms013({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-LLMS-014: /{lang}/llms-full.txt serves that language bodies and excludes every other',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual app whose two collections hold different bodies
      // WHEN: /en/llms-full.txt and /fr/llms-full.txt are requested
      // THEN: each serves its own locale's bodies and excludes every other's
      await expectLlms014({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-LLMS-015: a collection declared once per locale over one directory contributes its body once per locale route',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: one shared source directory declared as a collection once per locale
      // WHEN: the root and the /fr full documents are requested
      // THEN: the shared body appears exactly once in each, never twice in one
      await expectLlms015({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-LLMS-016: an app declaring no languages keeps the root serving every content page and registers no /{lang}/ route',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app declaring no `languages` and a page with no `/{lang}/` prefix
      // WHEN: the root llms routes and a /{lang}/ address are requested
      // THEN: the root still serves every content page and /en/llms.txt 404s
      await expectLlms016({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-LLMS-020: a $t: key in llms.title or llms.description resolves in the language of each llms route',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bilingual app whose llms title and description are `$t:` keys
      // WHEN: /llms.txt, /en/llms.txt and /fr/llms.txt are requested
      // THEN: each opens with the header in its own language, and none shows the key
      await expectLlms020({ startServerWithSchema, page })
    }
  )

  test(
    'APP-PAGES-LLMS-022: each language route heads its sections with the group labels its own collection declares',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: English and French docs collections labelling the same section keys
      // WHEN: the root and the French indexes are requested
      // THEN: each index uses its own collection's labels and never the other's
      await expectLlms022({ startServerWithSchema, page })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-LLMS-LOCALE-SCOPING-REGRESSION: a bilingual docs site serves one locale per llms route',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await test.step('APP-PAGES-LLMS-010: the root full document carries the default language only', async () => {
        await expectLlms010({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-LLMS-011: the root full document weighs the default-locale-only concatenation', async () => {
        await expectLlms011({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-LLMS-012: the root index lists each article once', async () => {
        await expectLlms012({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-LLMS-013: every declared language code answers at /{lang}/llms.txt', async () => {
        await expectLlms013({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-LLMS-014: every declared language code answers at /{lang}/llms-full.txt', async () => {
        await expectLlms014({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-LLMS-015: a shared-source collection contributes its body once per locale route', async () => {
        await expectLlms015({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-LLMS-016: an app declaring no languages is unchanged', async () => {
        await expectLlms016({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-LLMS-020: a $t: llms header resolves in each route language', async () => {
        await expectLlms020({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-LLMS-022: each language route uses its own collection group labels', async () => {
        await expectLlms022({ startServerWithSchema, page })
      })
    }
  )
})
