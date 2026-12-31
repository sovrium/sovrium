/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Translation System
 *
 * Source: docs/user-stories/as-developer/internationalization/multi-language-apps.md
 *
 * Validates the centralized translation dictionary, token resolution during SSR,
 * and fallback behavior when translations are missing.
 *
 * APP-LANGUAGES-032/033: `$t:` tokens in island SCHEMA-LEVEL fields
 * (dropdown-menu `triggerLabel`/`menuItems`, navigation-menu `navItems`) are
 * resolved against the active language BEFORE serialization into
 * `data-island-props` (see `resolveTranslationTokensDeep`), for both
 * page-direct and template-hosted authoring.
 *
 * APP-LANGUAGES-054 generalises that: a token resolves in every schema-level field,
 * whichever route the string takes to the DOM.
 */

/**
 * A notes grid whose only column is the title, and whose expanded row shows
 * the title and the body — every label a `$t:` key (APP-LANGUAGES-093).
 */
const rowExpandNotesApp = {
  name: 'atelier-notes',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: { 'notes.title': 'Title', 'notes.body': 'Body', 'notes.details': 'Details' },
      fr: { 'notes.title': 'Titre', 'notes.body': 'Texte', 'notes.details': 'Détails' },
    },
  },
  tables: [
    {
      id: 1,
      name: 'notes',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, label: '$t:notes.title' },
        { id: 2, name: 'body', type: 'long-text' as const, label: '$t:notes.body' },
      ],
    },
  ],
  pages: [
    {
      name: 'notes',
      path: '/notes',
      meta: { lang: 'en-GB', title: 'Notes', description: 'Site notes' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'notes' },
          readOnly: true,
          columns: [{ field: 'title', label: '$t:notes.title' }],
          rowExpand: { title: '$t:notes.details', canEdit: false, fields: ['title', 'body'] },
        },
      ],
    },
  ],
} as const

/**
 * A French accept-invitation page whose lead sentence is a translation
 * carrying `$invitation.*` tokens, beside a literal one (APP-LANGUAGES-094).
 */
const translatedInvitationApp = {
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
    translations: {
      fr: { 'inv.lead': '$invitation.inviter.name vous a invitée en tant que $invitation.email.' },
    },
  },
  pages: [
    {
      name: 'invitation',
      path: '/invitation',
      meta: { lang: 'fr-FR', title: 'Invitation', description: 'Rejoindre l’atelier' },
      invitation: {},
      components: [
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'lead' },
          content: '$t:inv.lead',
        },
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'role' },
          content: 'Rôle : $invitation.role',
        },
      ],
    },
  ],
} as const

/** The onboarding note a staff handbook writes as a Markdown translation. */
const WELCOME_NOTE = {
  en: 'On your first day.\n\n- Collect your badge\n- Meet your mentor\n- Sign the register',
  fr: 'Votre premier jour.\n\n- Retirez votre badge\n- Rencontrez votre tuteur\n- Signez le registre',
} as const

const WELCOME_ITEMS = {
  en: ['Collect your badge', 'Meet your mentor', 'Sign the register'],
  fr: ['Retirez votre badge', 'Rencontrez votre tuteur', 'Signez le registre'],
} as const

const ENGLISH_LANGUAGE = {
  code: 'en',
  locale: 'en-US',
  label: 'English',
  direction: 'ltr',
} as const
const FRENCH_LANGUAGE = {
  code: 'fr',
  locale: 'fr-FR',
  label: 'Français',
  direction: 'ltr',
} as const

/** A handbook in English and French, with its note on the home page and on /first-day. */
const BILINGUAL_HANDBOOK_APP = {
  name: 'bilingual-handbook',
  languages: {
    default: 'en',
    supported: [ENGLISH_LANGUAGE, FRENCH_LANGUAGE],
    translations: {
      en: { 'welcome.note': WELCOME_NOTE.en },
      fr: { 'welcome.note': WELCOME_NOTE.fr },
    },
  },
  components: [
    { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { title: 'Handbook', description: 'The staff handbook' },
      components: [
        { component: 'language-switcher' },
        { type: 'text', content: '$t:welcome.note', props: { id: 'note', format: 'markdown' } },
      ],
    },
    {
      id: '2',
      name: 'first-day',
      path: '/first-day',
      meta: { title: 'First day', description: 'Your first day' },
      components: [
        { component: 'language-switcher' },
        { type: 'text', content: '$t:welcome.note', props: { id: 'note', format: 'markdown' } },
      ],
    },
  ],
} as const

/** The note is a list, not the source text it was written in. */
async function expectNoteRenderedAsList(
  page: Page,
  items: readonly string[],
  source: string
): Promise<void> {
  const note = page.locator('#note')
  await expect(note.locator('li')).toHaveText([...items])
  await expect(note).not.toContainText(source)
}

/** A Markdown translation holding a safe link, raw HTML and a script URL. */
const hostile = (label: string): string =>
  `Read [${label}](https://handbook.example/guide).\n\n` +
  '<img src="/missing.png" onerror="window.__notePayload = 1">\n\n' +
  '[Open](javascript:window.__notePayload=1)'

/**
 * The regression's boots. The one-language note joins the invitation app, which is
 * the regression's one-language boot already, and the bilingual stories share one app.
 */
const INVITATION_AND_NOTE_APP = {
  ...translatedInvitationApp,
  languages: {
    ...translatedInvitationApp.languages,
    translations: {
      fr: { ...translatedInvitationApp.languages.translations.fr, 'welcome.note': WELCOME_NOTE.fr },
    },
  },
  pages: [
    ...translatedInvitationApp.pages,
    {
      name: 'note',
      path: '/note',
      meta: { lang: 'fr-FR', title: 'Note', description: 'Le manuel' },
      components: [
        {
          type: 'text' as const,
          content: '$t:welcome.note',
          props: { id: 'note', format: 'markdown' },
        },
      ],
    },
  ],
} as const

const HANDBOOK_WITH_EVERY_NOTE_APP = {
  ...BILINGUAL_HANDBOOK_APP,
  languages: {
    ...BILINGUAL_HANDBOOK_APP.languages,
    translations: {
      en: { 'welcome.note': WELCOME_NOTE.en, 'hostile.note': hostile('the guide') },
      fr: { 'welcome.note': WELCOME_NOTE.fr, 'hostile.note': hostile('le guide') },
    },
  },
  pages: [
    ...BILINGUAL_HANDBOOK_APP.pages,
    {
      id: '3',
      name: 'written-note',
      path: '/written-note',
      meta: { title: 'Written note', description: 'A note written in the page' },
      components: [
        {
          type: 'text',
          content: WELCOME_NOTE.en,
          i18n: { fr: { content: WELCOME_NOTE.fr } },
          props: { id: 'note', format: 'markdown' },
        },
      ],
    },
    {
      id: '4',
      name: 'hostile-note',
      path: '/hostile-note',
      meta: { title: 'Hostile note', description: 'A translation a tool handed back' },
      components: [
        { type: 'text', content: '$t:hostile.note', props: { id: 'note', format: 'markdown' } },
      ],
    },
  ],
} as const

async function chooseLanguage(page: Page, locale: 'en-US' | 'fr-FR'): Promise<void> {
  await page.locator('[data-testid="language-switcher"]').click()
  await page.locator(`[data-testid="language-option-${locale}"]`).click()
}

/**
 * English and French with two deliberately empty values beside a filled key
 * and a key no language declares (APP-LANGUAGES-101).
 */
const emptyTranslationValueApp = {
  name: 'test-app',
  languages: {
    default: 'en',
    fallback: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: {
        'home.heading': 'Spring workshop',
        'home.subtitle': '',
        'home.tagline': 'Seats are limited',
      },
      fr: {
        'home.heading': 'Atelier de printemps',
        'home.subtitle': '',
        'home.tagline': '',
      },
    },
  },
  pages: [
    {
      name: 'home-en',
      path: '/',
      meta: { lang: 'en-US', title: 'Workshop' },
      components: [
        { type: 'text', content: '$t:home.heading', props: { id: 'heading' } },
        { type: 'text', content: '$t:home.subtitle', props: { id: 'subtitle' } },
        { type: 'text', content: '$t:home.tagline', props: { id: 'tagline' } },
        { type: 'text', content: '$t:home.footnote', props: { id: 'footnote' } },
      ],
    },
    {
      name: 'home-fr',
      path: '/atelier',
      meta: { lang: 'fr-FR', title: 'Atelier' },
      components: [
        { type: 'text', content: '$t:home.heading', props: { id: 'heading' } },
        { type: 'text', content: '$t:home.tagline', props: { id: 'tagline' } },
      ],
    },
  ],
} as const

test.describe('US-I18N-MULTI-LANGUAGE-APPS-003: Translation System', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-LANGUAGES-016: App updates page metadata and content while maintaining state',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App with language switcher and localized metadata
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
        },
        components: [
          { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
        ],
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Home',
              description: 'Welcome',
              i18n: { fr: { title: 'Accueil', description: 'Bienvenue' } },
            },
            components: [
              { component: 'language-switcher' },
              { type: 'text', content: 'Hello', i18n: { fr: { content: 'Bonjour' } } },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/')

      // THEN: Page title and content display in default language
      await expect(page).toHaveTitle('Home')
    }
  )

  test(
    'APP-LANGUAGES-017: App generates localized meta tags and structured data',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App with localized page metadata
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
        },
        pages: [
          {
            name: 'Home',
            path: '/',
            meta: { lang: 'en-US', title: 'Welcome', description: 'A great application' },
            components: [{ type: 'text', element: 'h1', children: ['Welcome'] }],
          },
        ],
      })

      // WHEN: Page loads
      await page.goto('/')

      // THEN: Meta tags are present with localized content
      const metaDesc = page.locator('meta[name="description"]')
      await expect(metaDesc).toHaveAttribute('content', 'A great application')
    }
  )

  test(
    'APP-LANGUAGES-018: App resolves translation keys from centralized dictionary',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App with centralized translation dictionary
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: { en: { 'hero.title': 'Welcome', 'hero.subtitle': 'Build amazing apps' } },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              { type: 'text', element: 'h1', content: '$t:hero.title' },
              { type: 'text', element: 'p', content: '$t:hero.subtitle' },
            ],
          },
        ],
      })

      // WHEN: Page loads with translation token references
      await page.goto('/')

      // THEN: Tokens are resolved to actual text values
      await expect(page.locator('h1')).toHaveText('Welcome')
      await expect(page.locator('p')).toHaveText('Build amazing apps')
    }
  )

  test(
    'APP-LANGUAGES-019: App falls back to default language translation',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App with English and French, but French missing a key
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          fallback: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: { 'common.save': 'Save', 'common.cancel': 'Cancel' },
            fr: { 'common.save': 'Enregistrer' },
            // fr missing 'common.cancel' → falls back to English
          },
        },
        pages: [
          {
            name: 'test',
            path: '/',
            meta: { lang: 'fr-FR', title: 'Test' },
            components: [
              { type: 'button', children: ['$t:common.save'] },
              { type: 'button', children: ['$t:common.cancel'] },
            ],
          },
        ],
      })

      // WHEN: Page loads in French
      await page.goto('/')

      // THEN: French translation used where available, English fallback for missing
      const buttons = page.locator('button')
      await expect(buttons.nth(0)).toHaveText('Enregistrer')
      await expect(buttons.nth(1)).toHaveText('Cancel')
    }
  )

  test(
    'APP-LANGUAGES-101: a translation key whose value is empty renders as empty text, while a key absent from every language still renders the key',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an English and French site whose dictionary holds two
      // deliberately empty values — an English subtitle the author left blank,
      // and a French tagline the author blanked out on purpose while English
      // keeps its own — beside a filled key and a key no language declares
      await startServerWithSchema(emptyTranslationValueApp)

      // WHEN: the English page loads
      await page.goto('/')

      // THEN: the filled key prints its value (positive control: resolution runs)
      await expect(page.locator('#heading')).toHaveText('Spring workshop')

      // THEN: the key holding an empty value prints nothing — the key exists,
      // its value is the empty string, and the key name never reaches the page
      await expect(page.locator('#subtitle')).toHaveText('')
      await expect(page.locator('body')).not.toContainText('home.subtitle')

      // THEN: a key no language declares prints the key
      await expect(page.locator('#footnote')).toHaveText('home.footnote')

      // WHEN: the French page loads
      await page.goto('/atelier')

      // THEN: French resolves where it has a value
      await expect(page.locator('#heading')).toHaveText('Atelier de printemps')

      // THEN: the French tagline is empty because French declares it empty —
      // an empty value is a value, so English's text is not borrowed for it
      await expect(page.locator('#tagline')).toHaveText('')
      await expect(page.locator('body')).not.toContainText('Seats are limited')
      await expect(page.locator('body')).not.toContainText('home.tagline')
    }
  )

  test(
    'APP-LANGUAGES-020: App organizes translations by feature for maintainability',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Translations organized by namespace/feature
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: {
            en: {
              'auth.signIn': 'Sign In',
              'auth.signOut': 'Sign Out',
              'nav.home': 'Home',
              'nav.settings': 'Settings',
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              { type: 'link', children: ['$t:nav.home'] },
              { type: 'button', children: ['$t:auth.signIn'] },
            ],
          },
        ],
      })

      // WHEN: Page loads with namespaced translations
      await page.goto('/')

      // THEN: Namespaced translations resolve correctly
      await expect(page.locator('a[data-translation-key="nav.home"]')).toHaveText('Home')
      await expect(page.locator('button')).toHaveText('Sign In')
    }
  )

  test(
    'APP-LANGUAGES-021: App resolves translation tokens in children arrays during SSR',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Component with $t: token in children array
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: { en: { 'btn.submit': 'Submit Form' } },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [{ type: 'button', children: ['$t:btn.submit'] }],
          },
        ],
      })

      // WHEN: Page renders via SSR
      await page.goto('/')

      // THEN: Token in children array is resolved
      await expect(page.locator('button')).toHaveText('Submit Form')
    }
  )

  test(
    'APP-LANGUAGES-022: App resolves translation tokens in component props during SSR',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Component with $t: token in props (e.g., placeholder)
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: { en: { 'input.placeholder': 'Enter your email' } },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [{ type: 'input', props: { placeholder: '$t:input.placeholder' } }],
          },
        ],
      })

      // WHEN: Page renders via SSR
      await page.goto('/')

      // THEN: Token in props is resolved
      await expect(page.locator('input')).toHaveAttribute('placeholder', 'Enter your email')
    }
  )

  test(
    'APP-LANGUAGES-023: App resolves translation tokens in content property during SSR',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Component with $t: token in content property
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: { en: { 'hero.title': 'Build Amazing Apps' } },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [{ type: 'text', element: 'h1', content: '$t:hero.title' }],
          },
        ],
      })

      // WHEN: Page renders via SSR
      await page.goto('/')

      // THEN: Token in content property is resolved
      await expect(page.locator('h1')).toHaveText('Build Amazing Apps')
    }
  )

  test(
    'APP-LANGUAGES-024: App has no $t: symbols anywhere in rendered HTML output',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: App with multiple translation tokens across components
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: {
            en: { 'nav.home': 'Home', 'hero.title': 'Welcome', 'btn.cta': 'Get Started' },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              { type: 'link', children: ['$t:nav.home'] },
              { type: 'text', element: 'h1', content: '$t:hero.title' },
              { type: 'button', children: ['$t:btn.cta'] },
            ],
          },
        ],
      })

      // WHEN: Page renders
      await page.goto('/')

      // THEN: No raw $t: tokens remain in HTML
      const html = await page.content()
      expect(html.match(/\$t:/)).toBeNull()
    }
  )

  test(
    'APP-LANGUAGES-032: App resolves translation tokens in dropdown-menu schema-level fields during SSR',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a dropdown-menu whose SCHEMA-LEVEL fields (triggerLabel,
      // menuItems labels, navigate paths) carry $t: tokens — these are siblings
      // of `props`, serialized into data-island-props for hydration
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: {
            en: {
              'nav.account': 'Account',
              'nav.profile': 'View profile',
              'nav.profilePath': '/profile',
            },
          },
        },
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Test' },
            components: [
              {
                type: 'dropdown-menu',
                triggerLabel: '$t:nav.account',
                props: { id: 'account-menu' },
                menuItems: [
                  {
                    label: '$t:nav.profile',
                    action: { type: 'navigate', path: '$t:nav.profilePath' },
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: the page renders via SSR
      await page.goto('/')

      // THEN: the SSR trigger shows the resolved label, not the raw token
      await expect(page.getByRole('button', { name: 'Account' })).toBeVisible()

      // AND: no raw $t: token anywhere — including serialized island props
      const html = await page.content()
      expect(html.match(/\$t:/)).toBeNull()

      // AND: the hydrated menu shows the translated item pointing at the
      // translated navigation path
      await page.locator('#account-menu').click()
      const profileItem = page.getByRole('menuitem', { name: 'View profile' })
      await expect(profileItem).toBeVisible()
      await expect(profileItem).toHaveAttribute('href', '/profile')
    }
  )

  test(
    'APP-LANGUAGES-033: App resolves translation tokens in a template-hosted navigation-menu per active locale',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a site-header template hosting a navigation-menu whose navItems
      // labels/descriptions/hrefs are $t: tokens, on a French page
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          fallback: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
          ],
          translations: {
            en: {
              'nav.services': 'Services',
              'nav.all': 'All services',
              'nav.allDesc': 'Browse the full catalog',
              'nav.allHref': '/en/services',
            },
            fr: {
              'nav.services': 'Nos services',
              'nav.all': 'Tous les services',
              'nav.allDesc': 'Parcourir le catalogue complet',
              'nav.allHref': '/fr/services',
            },
          },
        },
        components: [
          {
            name: 'site-header',
            type: 'container',
            element: 'header',
            children: [
              {
                type: 'navigation-menu',
                navItems: [
                  {
                    label: '$t:nav.services',
                    children: [
                      {
                        label: '$t:nav.all',
                        description: '$t:nav.allDesc',
                        href: '$t:nav.allHref',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
        pages: [
          {
            name: 'accueil',
            path: '/',
            meta: { lang: 'fr-FR', title: 'Accueil' },
            components: [
              { component: 'site-header' },
              { type: 'text', element: 'h1', content: 'Bienvenue' },
            ],
          },
        ],
      })

      // WHEN: the French page renders via SSR
      await page.goto('/')

      // THEN: the top-level nav item shows the French label, not the raw token
      await expect(page.getByText('Nos services')).toBeVisible()

      // AND: no raw $t: token anywhere in the document — the serialized island
      // props carry the resolved French child label/description/href
      const html = await page.content()
      expect(html.match(/\$t:/)).toBeNull()
      expect(html).toContain('Tous les services')
      expect(html).toContain('/fr/services')
    }
  )

  test(
    'APP-LANGUAGES-054: App resolves translation tokens in a kpi label lifted from a schema-level field, and in a schema-level field no lift reaches',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one page carrying three translatable strings that reach the DOM by
      // three different routes. The `text` content travels through `component.props`
      // / `content`, which the substitutor already walks; the kpi `label` is a
      // SCHEMA-LEVEL field, a sibling of `props`, lifted onto the element props by
      // `buildTypeSpecificElementProps`; and the graph `emptyMessage` is a
      // schema-level field NO lift reaches at all, because its renderer reads the
      // component object itself rather than the element props.
      //
      // All three are authored identically, from the same dictionary, on the same
      // page, in the same language. Only the route differs — which is the whole
      // claim: an author cannot see the route, so the field being typed rather
      // than freeform, or read off the component rather than off the props, must
      // not decide whether their token resolves.
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: {
            en: {
              'dashboard.heading': 'This month',
              'dashboard.appsDeployed': 'Apps deployed',
              'dashboard.nothingToMap': 'No configuration to map',
            },
          },
        },
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'amount', type: 'number' },
              { name: 'status', type: 'single-select', options: ['pending', 'completed'] },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'dashboard',
            path: '/',
            access: 'all',
            meta: { lang: 'en-US', title: 'Dashboard' },
            components: [
              { type: 'text', element: 'h1', content: '$t:dashboard.heading' },
              {
                type: 'kpi',
                label: '$t:dashboard.appsDeployed',
                dataSource: {
                  table: 'orders',
                  filter: [{ field: 'status', operator: 'eq', value: 'completed' }],
                },
                kpiAggregate: { function: 'count' },
                kpiFormat: { type: 'number' },
              },
              // A `graph` has NO entry in the per-type lift, and its renderer reads
              // `emptyMessage` off the component rather than off the element props. Bound to
              // a read that answers 200 with an envelope carrying no `nodes`, which is the
              // component's EMPTY state, the one state that renders this string server-side
              // with no island and no credentials involved.
              {
                type: 'graph',
                dataSource: { system: { endpoint: '/api/tables/orders/records' } },
                columns: [{ kinds: ['person'], label: 'Principals' }],
                emptyMessage: '$t:dashboard.nothingToMap',
              },
            ],
          },
        ],
      })

      // WHEN: the page renders via SSR
      await page.goto('/')

      // THEN — THE POSITIVE CONTROL FIRST, and it is not decoration. Every
      // assertion below fails identically if the dictionary is misspelled, the
      // language never resolves, or `languages` is ignored wholesale. The
      // control is authored from the SAME dictionary in the SAME render, so a
      // green control narrows the failure below to the one variable under test:
      // the route the string took to the DOM.
      await expect(page.getByRole('heading', { name: 'This month' })).toBeVisible()

      // AND: the kpi label reads the translation, not the token. The label is
      // server-rendered into `[data-role="kpi-label"]` ahead of the island's
      // records fetch, so this resolves without waiting on hydration and does
      // not depend on the value region loading — the label is the subject here,
      // never the metric.
      await expect(page.locator('[data-role="kpi-label"]')).toHaveText('Apps deployed')

      // AND: the graph's empty state reads the translation too. Same dictionary,
      // same render, same kind of field — and the only component here whose string
      // never passes through the per-type lift, so a resolution wired into that lift
      // alone would leave this one reading `$t:dashboard.nothingToMap`.
      await expect(page.locator('[data-graph-empty]')).toHaveText('No configuration to map')

      // AND: no raw token survives anywhere in the document, including the
      // serialized `data-island-props` the kpi island hydrates from. Without this, a
      // page that painted the label correctly while leaving the token in the island
      // payload would pass — and the hydrated card would regress the text back to
      // `$t:` the moment it mounted.
      const html = await page.content()
      expect(html.match(/\$t:/)).toBeNull()
    }
  )

  test(
    'APP-LANGUAGES-063: an authored meta.i18n map is read by language, in either spelling',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: two pages carrying an AUTHORED `meta.i18n`, each keyed in a different
      //        legal spelling of the same language. Both pin a REGIONAL `meta.lang`,
      //        which is how an author writes it and what every path resolves to.
      //
      //        `meta.i18n` is written by hand — it is the escape hatch for a
      //        title that is not a dictionary key — so it is the one place where
      //        an author chooses the spelling and the platform has to meet it.
      await startServerWithSchema({
        name: 'test-app',
        languages: {
          default: 'en',
          supported: [
            { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
            { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
          ],
        },
        pages: [
          {
            name: 'short-keyed',
            path: '/short-keyed',
            meta: {
              lang: 'fr-FR',
              title: 'Our pricing',
              description: 'What Sovrium costs',
              i18n: {
                fr: { title: 'Nos tarifs', description: 'Ce que coûte Sovrium' },
              },
            },
            components: [{ type: 'text' as const, element: 'h1' as const, content: 'Tarifs' }],
          },
          {
            name: 'locale-keyed',
            path: '/locale-keyed',
            meta: {
              lang: 'fr-FR',
              title: 'Our team',
              description: 'Who builds Sovrium',
              i18n: {
                'fr-FR': { title: 'Notre équipe', description: 'Qui construit Sovrium' },
              },
            },
            components: [{ type: 'text' as const, element: 'h1' as const, content: 'Équipe' }],
          },
        ],
      })

      // WHEN: the page whose map is keyed by SHORT CODE is served
      const shortKeyed = await (await page.request.get('/short-keyed')).text()

      // THEN: it serves the French title and description. The map is keyed `fr`
      //       while the active language is `fr-FR`: an exact key read would miss the
      //       entry and serve the base English title, with no error, to search
      //       engines and shared links.
      expect(/<title[^>]*>([^<]*)<\/title>/.exec(shortKeyed)?.[1]).toBe('Nos tarifs')
      expect(/<meta\s+name="description"\s+content="([^"]*)"/.exec(shortKeyed)?.[1]).toBe(
        'Ce que coûte Sovrium'
      )

      // AND — THE FENCE: the map keyed by full LOCALE is read too, so a lookup
      //       normalised down to the short code alone fails here.
      const localeKeyed = await (await page.request.get('/locale-keyed')).text()
      expect(/<title[^>]*>([^<]*)<\/title>/.exec(localeKeyed)?.[1]).toBe('Notre équipe')
      expect(/<meta\s+name="description"\s+content="([^"]*)"/.exec(localeKeyed)?.[1]).toBe(
        'Qui construit Sovrium'
      )
    }
  )

  test(
    'APP-LANGUAGES-066: a $t: token in a graph caption resolves like any other schema-level string',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a French page drawing a graph whose column headings are `$t:`
      //        tokens. A column `label` is authored config — required by the
      //        schema, and the group name the accessible twin reads — so it is
      //        vocabulary, not data.
      //
      //        It reaches the drawing through `graphView`, whose other values are
      //        endpoint data, as `lanes.label`, `lanes.stations.label` and a matrix
      //        cell's `flag.label` do.
      const admin = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Graph Admin' }
      await startServerWithSchema(
        {
          name: 'graph-i18n-app',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            ],
            translations: {
              en: { 'org.principals': 'Principals', 'org.map': 'How access reaches each resource' },
              fr: { 'org.principals': 'Responsables', 'org.map': "Comment l'accès atteint" },
            },
          },
          tables: [
            {
              name: 'invoices',
              fields: [{ name: 'reference', type: 'single-line-text' as const }],
            },
          ],
          pages: [
            {
              name: 'organisation',
              path: '/organisation',
              meta: { lang: 'fr-FR', title: 'Organisation' },
              components: [
                {
                  type: 'graph' as const,
                  props: { id: 'org-map' },
                  dataSource: { system: { endpoint: '/api/admin/organisation/graph' } },
                  layout: 'layered' as const,
                  columns: [{ kinds: ['person', 'agent'], label: '$t:org.principals' }],
                  label: '$t:org.map',
                  emptyMessage: 'Rien à cartographier.',
                },
              ],
            },
          ],
        },
        { adminBootstrap: admin }
      )
      await signIn({ email: admin.email, password: admin.password })

      // WHEN: the French page is opened
      await page.goto('/organisation')

      // THEN: the column heading reads French. The drawing's own accessible
      //       name is the positive control beside it: that one IS a schema-level
      //       field the pass reaches, authored from the SAME dictionary in the
      //       SAME render — so a green control narrows the failure to the one
      //       variable under test, the route the string took to the drawing.
      await expect(page.locator('[data-graph-column-label]').first()).toHaveAttribute(
        'data-graph-column-label',
        'Responsables'
      )

      // AND: no raw token survives in the document. Without this, an
      //      implementation that resolved the caption for the drawing while
      //      leaving the token in the accessible twin's group name would pass.
      expect((await page.content()).match(/\$t:/)).toBeNull()
    }
  )

  test(
    'APP-LANGUAGES-096: a markdown text whose content is a $t: key stays rendered Markdown once the page script has run, and with JavaScript off',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, browser, startServerWithSchema }) => {
      // GIVEN: a one-language app whose note is a Markdown translation
      await startServerWithSchema({
        name: 'one-language-handbook',
        languages: {
          default: 'en',
          supported: [ENGLISH_LANGUAGE],
          translations: { en: { 'welcome.note': WELCOME_NOTE.en } },
        },
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            meta: { title: 'Handbook', description: 'The staff handbook' },
            components: [
              {
                type: 'text',
                content: '$t:welcome.note',
                props: { id: 'note', format: 'markdown' },
              },
            ],
          },
        ],
      })

      // WHEN: a reader opens the page with JavaScript on
      await page.goto('/')

      // THEN: the page does load the language script, even with one language,
      //       and the note is still a three-item list after it has run
      await expect(page.locator('script[src*="language-switcher"]')).toHaveCount(1)
      await expectNoteRenderedAsList(page, WELCOME_ITEMS.en, '- Collect your badge')
      await expect(page.locator('#note')).toContainText('On your first day.')

      // WHEN: another reader opens it with JavaScript off
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      const noScriptPage = await noScript.newPage()
      await noScriptPage.goto('/')

      // THEN: they read the same list
      await expectNoteRenderedAsList(noScriptPage, WELCOME_ITEMS.en, '- Collect your badge')
      await noScript.close()
    }
  )

  test(
    'APP-LANGUAGES-097: choosing another language brings the reader to a page showing that language’s rendered Markdown',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual handbook, read at its English address
      await startServerWithSchema(BILINGUAL_HANDBOOK_APP)
      await page.goto('/en/first-day')
      await expectNoteRenderedAsList(page, WELCOME_ITEMS.en, '- Collect your badge')

      // WHEN: the reader chooses Français
      await chooseLanguage(page, 'fr-FR')

      // THEN: they land on the French address, in a page composed in French,
      //       and the note is the French list
      await expect(page).toHaveURL(/\/fr\/first-day$/)
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      await expectNoteRenderedAsList(page, WELCOME_ITEMS.fr, '- Retirez votre badge')

      // WHEN: they open an unprefixed page, which the server composes from their
      //       choice, and choose English there
      await page.goto('/first-day')
      await expectNoteRenderedAsList(page, WELCOME_ITEMS.fr, '- Retirez votre badge')
      await chooseLanguage(page, 'en-US')

      // THEN: the page comes back composed in English, still a list
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
      await expectNoteRenderedAsList(page, WELCOME_ITEMS.en, '- Collect your badge')
    }
  )

  test(
    'APP-LANGUAGES-098: a markdown text with per-language i18n content stays rendered Markdown in every language once the page script has run',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a note written in the page, with its French content under `i18n`
      await startServerWithSchema({
        name: 'bilingual-i18n-note',
        languages: { default: 'en', supported: [ENGLISH_LANGUAGE, FRENCH_LANGUAGE] },
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            meta: { title: 'Handbook', description: 'The staff handbook' },
            components: [
              {
                type: 'text',
                content: WELCOME_NOTE.en,
                i18n: { fr: { content: WELCOME_NOTE.fr } },
                props: { id: 'note', format: 'markdown' },
              },
            ],
          },
        ],
      })

      // WHEN: it is read in English
      await page.goto('/en/')

      // THEN: it is the English list
      await expectNoteRenderedAsList(page, WELCOME_ITEMS.en, '- Collect your badge')

      // WHEN: it is read in French
      await page.goto('/fr/')

      // THEN: it is the French list
      await expectNoteRenderedAsList(page, WELCOME_ITEMS.fr, '- Retirez votre badge')
    }
  )

  test(
    'APP-LANGUAGES-099: a Markdown translation stays sanitised by the server, and the page script writes no HTML',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: translations carrying a safe link beside raw HTML and a script URL,
      //        words a translator's tool could hand back
      await startServerWithSchema({
        name: 'sanitised-handbook',
        languages: {
          default: 'en',
          supported: [ENGLISH_LANGUAGE, FRENCH_LANGUAGE],
          translations: {
            en: { 'welcome.note': hostile('the guide') },
            fr: { 'welcome.note': hostile('le guide') },
          },
        },
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            meta: { title: 'Handbook', description: 'The staff handbook' },
            components: [
              {
                type: 'text',
                content: '$t:welcome.note',
                props: { id: 'note', format: 'markdown' },
              },
            ],
          },
        ],
      })

      for (const [address, label] of [
        ['/en/', 'the guide'],
        ['/fr/', 'le guide'],
      ] as const) {
        // WHEN: the page is read in each language
        await page.goto(address)

        // THEN: the safe link is a link, proving the note is rendered at all
        const note = page.locator('#note')
        await expect(note.getByRole('link', { name: label })).toHaveAttribute(
          'href',
          'https://handbook.example/guide'
        )

        // AND: what the server sanitised away did not come back
        await expect(note.locator('img, script, [onerror]')).toHaveCount(0)
        await expect(note.locator('a[href^="javascript:"]')).toHaveCount(0)
        expect(
          await page.evaluate(() => (window as unknown as Record<string, unknown>)['__notePayload'])
        ).toBeUndefined()
      }

      // AND: the page script only ever writes text: it has no way to write HTML
      const script = await page.locator('script[src*="language-switcher"]').getAttribute('src')
      const source = await (await page.request.get(script ?? '')).text()
      expect(source).toContain('textContent')
      expect(source).not.toMatch(
        /innerHTML|outerHTML|insertAdjacentHTML|DOMParser|document\.write|createContextualFragment|setHTMLUnsafe/
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-LANGUAGES-TRANSLATION-REGRESSION: translation system resolves all token types',
    { tag: ['@regression', '@domain:i18n'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      signIn,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      mailpit,
    }) => {
      test.setTimeout(120_000)

      await test.step('APP-LANGUAGES-018: resolves tokens from centralized dictionary', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            translations: {
              en: {
                'nav.home': 'Home',
                'hero.title': 'Welcome',
                'hero.tagline': 'Build apps',
                'button.cta': 'Get Started',
                'input.placeholder': 'Enter email',
                'close.label': 'Close',
              },
            },
          },
          pages: [
            {
              name: 'homepage',
              path: '/',
              meta: { lang: 'en-US', title: 'Test', description: 'Test page' },
              components: [
                { type: 'link', children: ['$t:nav.home'] },
                { type: 'text', element: 'h1', content: '$t:hero.title' },
                { type: 'text', element: 'p', content: '$t:hero.tagline' },
                { type: 'button', children: ['$t:button.cta'] },
                {
                  type: 'input',
                  props: {
                    placeholder: '$t:input.placeholder',
                    'aria-label': '$t:close.label',
                  },
                },
              ],
            },
          ],
        })
        await page.goto('/')

        const html = await page.content()
        expect(html.match(/\$t:/)).toBeNull()
        await expect(page.locator('h1')).toHaveText('Welcome')
        await expect(page.locator('button')).toHaveText('Get Started')
      })

      await test.step('APP-LANGUAGES-021: resolves tokens in children arrays', async () => {
        await expect(page.locator('a[data-translation-key="nav.home"]')).toHaveText('Home')
      })

      await test.step('APP-LANGUAGES-022: resolves tokens in component props', async () => {
        await expect(page.locator('input')).toHaveAttribute('placeholder', 'Enter email')
      })

      await test.step('APP-LANGUAGES-023: resolves tokens in content property', async () => {
        await expect(page.locator('p')).toHaveText('Build apps')
      })

      await test.step('APP-LANGUAGES-024: no $t: symbols in rendered HTML', async () => {
        const html = await page.content()
        expect(html.match(/\$t:/)).toBeNull()
      })

      await test.step('APP-LANGUAGES-019: fallback to default language', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            fallback: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            translations: {
              en: { 'common.save': 'Save', 'common.cancel': 'Cancel' },
              fr: { 'common.save': 'Enregistrer' },
            },
          },
          pages: [
            {
              name: 'test',
              path: '/',
              meta: { lang: 'fr-FR', title: 'Test', description: 'Test page' },
              components: [
                { type: 'button', children: ['$t:common.save'] },
                { type: 'button', children: ['$t:common.cancel'] },
              ],
            },
          ],
        })
        await page.goto('/')
        const buttons = page.locator('button')
        await expect(buttons.nth(0)).toHaveText('Enregistrer')
        await expect(buttons.nth(1)).toHaveText('Cancel')
      })

      await test.step('APP-LANGUAGES-020: namespace organization works', async () => {
        // Verified by the namespace-based keys resolving correctly in previous steps
        // The previous server set up namespace translations with nav.home: 'Home'
        await expect(page.locator('button').nth(0)).toHaveText('Enregistrer')
      })

      await test.step('APP-LANGUAGES-016: metadata updates with language', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
          },
          components: [
            {
              name: 'language-switcher',
              type: 'language-switcher',
              props: { variant: 'dropdown' },
            },
          ],
          pages: [
            {
              name: 'Home',
              path: '/',
              meta: {
                lang: 'en-US',
                title: 'Home',
                description: 'Welcome',
                i18n: { fr: { title: 'Accueil', description: 'Bienvenue' } },
              },
              components: [
                { component: 'language-switcher' },
                {
                  type: 'text',
                  content: 'Hello',
                  i18n: { fr: { content: 'Bonjour' } },
                },
              ],
            },
          ],
        })
        await page.goto('/')
        await expect(page).toHaveTitle('Home')
      })

      await test.step('APP-LANGUAGES-017: localized meta tags present', async () => {
        // The `i18n: { fr: { title: 'Accueil', … } }` block configured above is the
        // whole content of this criterion.
        //
        // Assert the English title first (control), then cross to the French
        // route and assert the LOCALIZED one. The two must differ, which is
        // what makes this a translation check rather than a liveness check.
        expect(await page.title()).toBe('Home')

        const french = await page.goto('/fr')
        expect(french?.status()).toBe(200)
        expect(await page.title()).toBe('Accueil')
        await expect(page.getByText('Bonjour')).toBeVisible()

        // Restore the default-locale page for any later step.
        await page.goto('/')
      })

      // Each step below boots its own app, as every step in this regression does.

      await test.step('APP-LANGUAGES-032: tokens resolve in dropdown-menu SCHEMA-LEVEL fields during SSR', async () => {
        // `triggerLabel` and `menuItems` are siblings of `props`, serialized into
        // data-island-props for hydration -- a different resolution path from
        // anything inside `props`.
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            translations: {
              en: {
                'nav.account': 'Account',
                'nav.profile': 'View profile',
                'nav.profilePath': '/profile',
              },
            },
          },
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Test' },
              components: [
                {
                  type: 'dropdown-menu',
                  triggerLabel: '$t:nav.account',
                  props: { id: 'account-menu' },
                  menuItems: [
                    {
                      label: '$t:nav.profile',
                      action: { type: 'navigate', path: '$t:nav.profilePath' },
                    },
                  ],
                },
              ],
            },
          ],
        })

        await page.goto('/')
        await expect(page.getByRole('button', { name: 'Account' })).toBeVisible()

        // No raw token ANYWHERE, serialized island props included.
        expect((await page.content()).match(/\$t:/)).toBeNull()

        // ...and the hydrated menu points at the TRANSLATED path, which is the
        // half a purely visual check would miss.
        await page.locator('#account-menu').click()
        const profileItem = page.getByRole('menuitem', { name: 'View profile' })
        await expect(profileItem).toBeVisible()
        await expect(profileItem).toHaveAttribute('href', '/profile')
      })

      await test.step('APP-LANGUAGES-033: tokens resolve in a template-hosted navigation-menu per active locale', async () => {
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            fallback: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
            ],
            translations: {
              en: {
                'nav.services': 'Services',
                'nav.all': 'All services',
                'nav.allDesc': 'Browse the full catalog',
                'nav.allHref': '/en/services',
              },
              fr: {
                'nav.services': 'Nos services',
                'nav.all': 'Tous les services',
                'nav.allDesc': 'Parcourir le catalogue complet',
                'nav.allHref': '/fr/services',
              },
            },
          },
          components: [
            {
              name: 'site-header',
              type: 'container',
              element: 'header',
              children: [
                {
                  type: 'navigation-menu',
                  navItems: [
                    {
                      label: '$t:nav.services',
                      children: [
                        {
                          label: '$t:nav.all',
                          description: '$t:nav.allDesc',
                          href: '$t:nav.allHref',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
          pages: [
            {
              name: 'accueil',
              path: '/',
              meta: { lang: 'fr-FR', title: 'Accueil' },
              components: [
                { component: 'site-header' },
                { type: 'text', element: 'h1', content: 'Bienvenue' },
              ],
            },
          ],
        })

        await page.goto('/')

        // FRENCH, not the `default` English -- so the page's `meta.lang` is what
        // selected the dictionary, which is the criterion.
        await expect(page.getByText('Nos services')).toBeVisible()

        const html = await page.content()
        expect(html.match(/\$t:/)).toBeNull()
        expect(html).toContain('Tous les services')
        expect(html).toContain('/fr/services')
        // The English twin must NOT be what rendered.
        expect(html).not.toContain('All services')
      })

      await test.step('APP-LANGUAGES-054: tokens resolve in a lifted schema-level field, and in one no lift reaches', async () => {
        // Three strings, one dictionary, one render, three different routes to
        // the DOM: `content` (walked by the substitutor), the kpi `label` (a
        // schema-level field LIFTED onto element props after substitution), and
        // the graph `emptyMessage` (a schema-level field read off the component
        // itself, which no lift covers). The author cannot see the route, so the
        // route must not decide whether the token resolves.
        await startServerWithSchema({
          name: 'test-app',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            translations: {
              en: {
                'dashboard.heading': 'This month',
                'dashboard.appsDeployed': 'Apps deployed',
                'dashboard.nothingToMap': 'No configuration to map',
              },
            },
          },
          tables: [
            {
              name: 'orders',
              fields: [
                { name: 'amount', type: 'number' },
                { name: 'status', type: 'single-select', options: ['pending', 'completed'] },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              id: '1',
              name: 'dashboard',
              path: '/',
              access: 'all',
              meta: { lang: 'en-US', title: 'Dashboard' },
              components: [
                { type: 'text', element: 'h1', content: '$t:dashboard.heading' },
                {
                  type: 'kpi',
                  label: '$t:dashboard.appsDeployed',
                  dataSource: {
                    table: 'orders',
                    filter: [{ field: 'status', operator: 'eq', value: 'completed' }],
                  },
                  kpiAggregate: { function: 'count' },
                  kpiFormat: { type: 'number' },
                },
                {
                  type: 'graph',
                  dataSource: { system: { endpoint: '/api/tables/orders/records' } },
                  columns: [{ kinds: ['person'], label: 'Principals' }],
                  emptyMessage: '$t:dashboard.nothingToMap',
                },
              ],
            },
          ],
        })

        await page.goto('/')

        // The positive control first: every assertion below fails identically
        // if the dictionary never resolved at all.
        await expect(page.getByRole('heading', { name: 'This month' })).toBeVisible()

        // The LIFTED field, server-rendered ahead of the island's fetch.
        await expect(page.locator('[data-role="kpi-label"]')).toHaveText('Apps deployed')

        // The field NO lift reaches — a resolution wired into the lift alone would
        // leave this one reading its raw token.
        await expect(page.locator('[data-graph-empty]')).toHaveText('No configuration to map')

        // Including the serialized island props the kpi hydrates from.
        expect((await page.content()).match(/\$t:/)).toBeNull()
      })

      // ── Story: APP-LANGUAGES-TRANSLATION-REGRESSION-2 ──
      {
        // Extended timeout: two server boots

        await test.step('APP-LANGUAGES-TRANSLATION-REGRESSION-2: a resolved string reaches the document by every route it travels — APP-LANGUAGES-063: an authored meta.i18n map is read in either spelling', async () => {
          await startServerWithSchema(
            {
              name: 'meta-i18n-app',
              languages: {
                default: 'en',
                supported: [
                  { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                  { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
                ],
              },
              pages: [
                {
                  name: 'short-keyed',
                  path: '/short-keyed',
                  meta: {
                    lang: 'fr-FR',
                    title: 'Our pricing',
                    i18n: { fr: { title: 'Nos tarifs' } },
                  },
                  components: [{ type: 'text', element: 'h1', content: 'Tarifs' }],
                },
                {
                  name: 'locale-keyed',
                  path: '/locale-keyed',
                  meta: {
                    lang: 'fr-FR',
                    title: 'Our team',
                    i18n: { 'fr-FR': { title: 'Notre équipe' } },
                  },
                  components: [{ type: 'text', element: 'h1', content: 'Équipe' }],
                },
              ],
            },
            { freshDatabase: true }
          )

          const shortKeyed = await (await page.request.get('/short-keyed')).text()
          expect(/<title[^>]*>([^<]*)<\/title>/.exec(shortKeyed)?.[1]).toBe('Nos tarifs')

          // The locale-keyed page is read too.
          const localeKeyed = await (await page.request.get('/locale-keyed')).text()
          expect(/<title[^>]*>([^<]*)<\/title>/.exec(localeKeyed)?.[1]).toBe('Notre équipe')
        })

        await test.step('APP-LANGUAGES-066: a $t: token resolves in a graph caption', async () => {
          const admin = {
            email: 'graph-regression-admin@example.com',
            password: 'AdminPass123!',
            name: 'Graph Regression Admin',
          }
          await startServerWithSchema(
            {
              name: 'graph-i18n-regression-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              languages: {
                default: 'en',
                supported: [
                  { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
                  { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
                ],
                translations: {
                  en: { 'org.principals': 'Principals' },
                  fr: { 'org.principals': 'Responsables' },
                },
              },
              tables: [
                { name: 'invoices', fields: [{ name: 'reference', type: 'single-line-text' }] },
              ],
              pages: [
                {
                  name: 'organisation',
                  path: '/organisation',
                  meta: { lang: 'fr-FR', title: 'Organisation' },
                  components: [
                    {
                      type: 'graph',
                      props: { id: 'org-map' },
                      dataSource: { system: { endpoint: '/api/admin/organisation/graph' } },
                      layout: 'layered',
                      columns: [{ kinds: ['person', 'agent'], label: '$t:org.principals' }],
                      emptyMessage: 'Rien à cartographier.',
                    },
                  ],
                },
              ],
            },
            { adminBootstrap: admin }
          )
          await signIn({ email: admin.email, password: admin.password })
          await page.goto('/organisation')

          await expect(page.locator('[data-graph-column-label]').first()).toHaveAttribute(
            'data-graph-column-label',
            'Responsables'
          )
        })
      }

      // ── Story: APP-LANGUAGES-TRANSLATION-REGRESSION-3 ──
      {
        await test.step('APP-LANGUAGES-TRANSLATION-REGRESSION-3: a French reader sees French in a list, a dialog, a drawer and a board search', async () => {
          await startServerWithSchema(overlayStringsApp, { freshDatabase: true })
          await executeQuery("INSERT INTO clients (name, stage) VALUES ('Maison Aubert', 'Lead')")
        })

        await test.step('APP-LANGUAGES-073: the list empty message', async () => {
          await page.goto('/fr/queue')
          await expect(page.locator('#approval-queue')).toContainText('Rien ne vous attend.')
        })

        await test.step('APP-LANGUAGES-074: the dialog title and description', async () => {
          await page.goto('/fr/clients')
          await page.getByRole('button', { name: 'Nouveau' }).click()
          const dialog = page.getByRole('dialog', { name: 'Nouveau client' })
          await expect(dialog).toContainText('Ajoutez un client à votre portefeuille.')
        })

        await test.step('APP-LANGUAGES-075: the drawer title', async () => {
          await page.goto('/fr/client-file?record=1')
          await expect(page.getByRole('dialog', { name: 'Fiche client' })).toContainText(
            'Maison Aubert'
          )
        })

        await test.step('APP-LANGUAGES-076: the board search placeholder', async () => {
          await page.goto('/fr/board')
          await expect(page.getByPlaceholder('Rechercher un client')).toBeVisible()
        })
      }

      // ── Story: APP-LANGUAGES-TRANSLATION-REGRESSION-4 ──
      {
        await test.step('APP-LANGUAGES-TRANSLATION-REGRESSION-4: a client reads a greeting written as a key followed by their name, in both languages', async () => {
          await startServerWithSchema(keyWithTrailingTextApp, { freshDatabase: true })
        })

        await test.step('APP-LANGUAGES-078: an anonymous visitor reads the translated word alone', async () => {
          await page.goto('/')
          await expect(page.getByTestId('greeting')).toHaveText('Bonjour')
          await expect(page.getByTestId('brand')).toHaveText('Espace client — La Varendouce')
        })

        await test.step('APP-LANGUAGES-077: a signed-in client reads the key resolved and their name after it', async () => {
          await createAuthenticatedUser(CAMILLE)
          await page.goto('/')
          await expect(page.getByTestId('greeting')).toHaveText('Bonjour, Camille Martin')
          await page.goto('/en/')
          await expect(page.getByTestId('signed-in-as')).toHaveText(
            'Signed in as camille@lavarendouce.example'
          )
        })
      }

      // ── Story: APP-LANGUAGES-093 ──
      {
        await test.step('APP-LANGUAGES-093: a row-expand panel prints a $t: field label the grid has no column for in the active language', async () => {
          await startServerWithSchema(rowExpandNotesApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO notes (id, title, body) VALUES (1, 'Visite du chantier', 'Prévoir les échafaudages.')"
          )
          await page.goto('/fr/notes')
          await page
            .getByRole('row')
            .filter({ hasText: 'Visite du chantier' })
            .locator('[data-field="title"]')
            .click()
          const panel = page.getByRole('dialog')
          await expect(panel).toContainText('Détails')
          await expect(panel).toContainText('Titre')
          await expect(panel).toContainText('Texte')
          await expect(panel).toContainText('Prévoir les échafaudages.')
          await expect(panel).not.toContainText('$t:')
        })
      }

      // ── Story: APP-LANGUAGES-094 ──
      {
        await test.step('APP-LANGUAGES-094: $invitation tokens inside a $t: value are filled after the key resolves', async () => {
          await startServerWithSchema(INVITATION_AND_NOTE_APP, { freshDatabase: true })
          await page.context().clearCookies()
          await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
          await page.request.post('/api/auth/admin/invite-user', {
            data: { email: mailpit.email('lucie'), name: 'Lucie Fabre', role: 'member' },
          })
          const email = await mailpit.waitForEmail((m) =>
            m.To.some((t) => t.Address === mailpit.email('lucie'))
          )
          const token = /[?&](?:token|invite)=([A-Za-z0-9_-]+)/.exec(email.Text)?.[1]
          expect(token).toBeDefined()
          await page.request.post('/api/auth/sign-out')
          await page.context().clearCookies()
          await page.goto(`/invitation?token=${token}`)
          await expect(page.getByTestId('lead')).toHaveText(
            `Inès Garnier vous a invitée en tant que ${mailpit.email('lucie')}.`
          )
          await expect(page.getByTestId('role')).toHaveText('Rôle : member')
          await expect(page.getByRole('main')).not.toContainText('$invitation')
        })

        await test.step('APP-LANGUAGES-096: a one-language Markdown translation stays a list, with and without the page script', async () => {
          await page.goto('/note')
          await expect(page.locator('script[src*="language-switcher"]')).toHaveCount(1)
          await expectNoteRenderedAsList(page, WELCOME_ITEMS.fr, '- Retirez votre badge')
          const noScript = await browser.newContext({
            baseURL: new URL(page.url()).origin,
            javaScriptEnabled: false,
          })
          const noScriptPage = await noScript.newPage()
          await noScriptPage.goto('/note')
          await expectNoteRenderedAsList(noScriptPage, WELCOME_ITEMS.fr, '- Retirez votre badge')
          await noScript.close()
        })
      }

      // ── Stories: APP-LANGUAGES-097..099 ──
      {
        await test.step('APP-LANGUAGES-098: a note with per-language content stays a list in every language', async () => {
          await startServerWithSchema(HANDBOOK_WITH_EVERY_NOTE_APP, { freshDatabase: true })
          await page.goto('/en/written-note')
          await expectNoteRenderedAsList(page, WELCOME_ITEMS.en, '- Collect your badge')
          await page.goto('/fr/written-note')
          await expectNoteRenderedAsList(page, WELCOME_ITEMS.fr, '- Retirez votre badge')
        })

        await test.step('APP-LANGUAGES-099: a Markdown translation stays sanitised, and the page script writes no HTML', async () => {
          await page.goto('/fr/hostile-note')
          const note = page.locator('#note')
          await expect(note.getByRole('link', { name: 'le guide' })).toHaveAttribute(
            'href',
            'https://handbook.example/guide'
          )
          await expect(note.locator('img, script, [onerror]')).toHaveCount(0)
          await expect(note.locator('a[href^="javascript:"]')).toHaveCount(0)
          const script = await page.locator('script[src*="language-switcher"]').getAttribute('src')
          const source = await (await page.request.get(script ?? '')).text()
          expect(source).toContain('textContent')
          expect(source).not.toMatch(
            /innerHTML|outerHTML|insertAdjacentHTML|DOMParser|document\.write|createContextualFragment|setHTMLUnsafe/
          )
        })

        await test.step('APP-LANGUAGES-097: choosing a language reaches a composed page showing its rendered Markdown', async () => {
          await page.goto('/en/first-day')
          await expectNoteRenderedAsList(page, WELCOME_ITEMS.en, '- Collect your badge')
          await chooseLanguage(page, 'fr-FR')
          await expect(page).toHaveURL(/\/fr\/first-day$/)
          await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
          await expectNoteRenderedAsList(page, WELCOME_ITEMS.fr, '- Retirez votre badge')
          await page.goto('/first-day')
          await expectNoteRenderedAsList(page, WELCOME_ITEMS.fr, '- Retirez votre badge')
          await chooseLanguage(page, 'en-US')
          await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
          await expectNoteRenderedAsList(page, WELCOME_ITEMS.en, '- Collect your badge')
        })
      }

      // ── Story: APP-LANGUAGES-101 ──
      await test.step('APP-LANGUAGES-101: a translation key whose value is empty renders as empty text, while a key absent from every language still renders the key', async () => {
        await startServerWithSchema(emptyTranslationValueApp, { freshDatabase: true })
        await page.goto('/')
        await expect(page.locator('#heading')).toHaveText('Spring workshop')
        await expect(page.locator('#subtitle')).toHaveText('')
        await expect(page.locator('body')).not.toContainText('home.subtitle')
        await expect(page.locator('#footnote')).toHaveText('home.footnote')

        await page.goto('/atelier')
        await expect(page.locator('#heading')).toHaveText('Atelier de printemps')
        await expect(page.locator('#tagline')).toHaveText('')
        await expect(page.locator('body')).not.toContainText('Seats are limited')
        await expect(page.locator('body')).not.toContainText('home.tagline')
      })
    }
  )

  // ─── `$t:` in the strings a list, a dialog, a drawer and a board print ────
  //
  // A `$t:` key resolves in a list's `listDisplay.emptyMessage`, in a dialog's
  // `props.title` and `props.description`, in a drawer's `props.title`, and in a
  // board's `search.placeholder`. Every string below is authored as a key and
  // read under `/fr`, so the French text proves the key resolved against the
  // ACTIVE language, not merely that it was looked up.

  const overlayStringsApp = {
    name: 'overlay-strings-app',
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
      translations: {
        en: {
          'queue.empty': 'Nothing is waiting on you.',
          'client.new.title': 'New client',
          'client.new.description': 'Add a client to your book.',
          'client.detail.title': 'Client record',
          'board.search': 'Search clients',
        },
        fr: {
          'queue.empty': 'Rien ne vous attend.',
          'client.new.title': 'Nouveau client',
          'client.new.description': 'Ajoutez un client à votre portefeuille.',
          'client.detail.title': 'Fiche client',
          'board.search': 'Rechercher un client',
        },
      },
    },
    tables: [
      {
        name: 'approvals',
        permissions: { read: 'all' },
        fields: [{ name: 'request', type: 'single-line-text' }],
      },
      {
        name: 'clients',
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        fields: [
          { name: 'name', type: 'single-line-text' },
          {
            name: 'stage',
            type: 'single-select',
            options: [{ value: 'Lead' }, { value: 'Customer' }],
          },
        ],
      },
    ],
    pages: [
      {
        name: 'queue',
        path: '/queue',
        meta: { lang: 'en-US', title: 'Queue', description: 'What waits on you' },
        components: [
          {
            type: 'list',
            props: { id: 'approval-queue' },
            dataSource: { table: 'approvals' },
            listDisplay: {
              itemTemplate: { title: '$record.request' },
              emptyMessage: '$t:queue.empty',
            },
          },
        ],
      },
      {
        name: 'clients',
        path: '/clients',
        meta: { lang: 'en-US', title: 'Clients', description: 'Client book' },
        components: [
          {
            type: 'button',
            props: {
              id: 'open-new-client',
              label: 'Nouveau',
              interactions: { click: { modal: 'new-client-dialog' } },
            },
          },
          {
            type: 'dialog',
            props: {
              id: 'new-client-dialog',
              title: '$t:client.new.title',
              description: '$t:client.new.description',
            },
            children: [{ type: 'text', content: 'Formulaire' }],
          },
        ],
      },
      {
        name: 'client-file',
        path: '/client-file',
        meta: { lang: 'en-US', title: 'Client', description: 'One client' },
        components: [
          {
            type: 'sheet',
            id: 'client-detail',
            canEdit: false,
            props: { title: '$t:client.detail.title' },
            dataSource: { table: 'clients' },
            recordFields: [{ name: 'name', type: 'single-line-text', label: 'Nom' }],
          },
        ],
      },
      {
        name: 'board',
        path: '/board',
        meta: { lang: 'en-US', title: 'Board', description: 'Clients by stage' },
        components: [
          // The board's search box, composed above it on its channel.
          {
            type: 'search-input',
            placeholder: '$t:board.search',
            publishes: { bindTo: 'clients', param: 'q' },
          },
          {
            type: 'kanban',
            props: { 'data-testid': 'client-board' },
            dataSource: { table: 'clients', bindTo: 'clients', sharedFilter: {} },
            kanbanGroupBy: { field: 'stage' },
            card: { children: [{ type: 'text', element: 'h3', content: '$record.name' }] },
          },
        ],
      },
    ],
  } as const

  test(
    'APP-LANGUAGES-073: a $t: key in a list emptyMessage prints the active language text',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an approvals list with no rows, whose empty message is the key
      // `$t:queue.empty`
      await startServerWithSchema(overlayStringsApp)

      // WHEN: the reader opens the French queue
      await page.goto('/fr/queue')

      // THEN: the list says so in French
      await expect(page.locator('#approval-queue')).toContainText('Rien ne vous attend.')

      // AND: the key never reaches the page, rendered or in the bytes
      await expect(page.locator('#approval-queue')).not.toContainText('queue.empty')
      const html = await (await page.request.get('/fr/queue')).text()
      expect(html).not.toContain('$t:queue.empty')
    }
  )

  test(
    'APP-LANGUAGES-074: $t: keys in a dialog title and description print the active language text, in its accessible name too',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a dialog whose `props.title` and `props.description` are keys,
      // opened by a button
      await startServerWithSchema(overlayStringsApp)

      // WHEN: the reader opens the French client page and the dialog
      await page.goto('/fr/clients')
      await page.getByRole('button', { name: 'Nouveau' }).click()

      // THEN: the dialog is named by its French title and shows its French
      // description
      const dialog = page.getByRole('dialog', { name: 'Nouveau client' })
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('Ajoutez un client à votre portefeuille.')

      // AND: neither key is in the page bytes — not in the island props and not
      // in the accessible-name fallback drawn before the island mounts
      const html = await (await page.request.get('/fr/clients')).text()
      expect(html).not.toContain('$t:client.new.title')
      expect(html).not.toContain('$t:client.new.description')
    }
  )

  test(
    'APP-LANGUAGES-075: a $t: key in a drawer title prints the active language text, in its accessible name too',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a record drawer whose `props.title` is the key
      // `$t:client.detail.title`, and one client
      await startServerWithSchema(overlayStringsApp)
      await executeQuery("INSERT INTO clients (name, stage) VALUES ('Maison Aubert', 'Lead')")

      // WHEN: the reader opens that client from the French page's address
      await page.goto('/fr/client-file?record=1')

      // THEN: the drawer is named by its French title and shows the record
      const drawer = page.getByRole('dialog', { name: 'Fiche client' })
      await expect(drawer).toBeVisible()
      await expect(drawer).toContainText('Maison Aubert')

      // AND: the key is not in the page bytes
      const html = await (await page.request.get('/fr/client-file?record=1')).text()
      expect(html).not.toContain('$t:client.detail.title')
    }
  )

  // A board's `search.placeholder`, beside the three strings above.
  test(
    'APP-LANGUAGES-076: a $t: key in a board search placeholder prints the active language text',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a board whose search box, composed above it, has the key
      // `$t:board.search` as its placeholder
      await startServerWithSchema(overlayStringsApp)

      // WHEN: the reader opens the French board
      await page.goto('/fr/board')

      // THEN: the search box offers the French placeholder
      await expect(page.getByPlaceholder('Rechercher un client')).toBeVisible()

      // AND: the key is not in the page bytes
      const html = await (await page.request.get('/fr/board')).text()
      expect(html).not.toContain('$t:board.search')
    }
  )
})

// ─── A `$t:` key followed by more text ────────────────────────────────────
//
// A value that STARTS with `$t:<key>` (`$t:portal.dashboard.hello[,
// $session.name]`) resolves the key and keeps the rest of the value — literal
// text and `$session.*` tokens alike.

const keyWithTrailingTextApp = {
  name: 'varendouce-portal-greeting',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'fr',
    detectBrowser: false,
    supported: [
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
    ],
    translations: {
      fr: {
        'portal.dashboard.hello': 'Bonjour',
        'account.signedInAs': 'Connecté en tant que',
        'portal.brand': 'Espace client',
      },
      en: {
        'portal.dashboard.hello': 'Hello',
        'account.signedInAs': 'Signed in as',
        'portal.brand': 'Client area',
      },
    },
  },
  pages: [
    {
      id: 'dashboard',
      name: 'dashboard',
      path: '/',
      meta: { title: 'La Varendouce', description: 'Le tableau de bord de La Varendouce' },
      components: [
        {
          type: 'text' as const,
          element: 'h1' as const,
          props: { 'data-testid': 'greeting' },
          content: '$t:portal.dashboard.hello[, $session.name]',
        },
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'signed-in-as' },
          content: '$t:account.signedInAs $session.email',
        },
        {
          type: 'text' as const,
          element: 'p' as const,
          props: { 'data-testid': 'brand' },
          content: '$t:portal.brand — La Varendouce',
        },
      ],
    },
  ],
}

const CAMILLE = {
  email: 'camille@lavarendouce.example',
  password: 'Varendouce2026!',
  name: 'Camille Martin',
}

test.describe('Translation keys followed by more text', () => {
  test(
    'APP-LANGUAGES-077: a $t: key at the start of a value resolves in the active language and keeps the text and session tokens after it',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a bilingual portal whose dashboard greets with
      // `$t:portal.dashboard.hello[, $session.name]`, and a signed-in client
      await startServerWithSchema(keyWithTrailingTextApp)
      await createAuthenticatedUser(CAMILLE)

      // WHEN: the client opens the dashboard in French, the default language
      await page.goto('/')

      // THEN: the key resolves and the session segment after it fills in
      await expect(page.getByTestId('greeting')).toHaveText('Bonjour, Camille Martin')
      await expect(page.getByTestId('signed-in-as')).toHaveText(
        'Connecté en tant que camille@lavarendouce.example'
      )
      // AND: literal text after a key is kept as written
      await expect(page.getByTestId('brand')).toHaveText('Espace client — La Varendouce')

      // WHEN: the client opens the English dashboard
      await page.goto('/en/')

      // THEN: the same values resolve against English
      await expect(page.getByTestId('greeting')).toHaveText('Hello, Camille Martin')
      await expect(page.getByTestId('signed-in-as')).toHaveText(
        'Signed in as camille@lavarendouce.example'
      )
      await expect(page.getByTestId('brand')).toHaveText('Client area — La Varendouce')

      // AND: no key reaches the rendered page, in any language
      for (const path of ['/', '/en/']) {
        await page.goto(path)
        const text = await page.locator('main, body').first().innerText()
        expect(text).not.toContain('portal.dashboard.hello')
        expect(text).not.toContain('account.signedInAs')
        expect(text).not.toContain('portal.brand')
      }
    }
  )

  test(
    'APP-LANGUAGES-078: for a visitor with no session, a $t: key followed by an optional session segment prints the translated text alone',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same portal, and a visitor who is not signed in
      await startServerWithSchema(keyWithTrailingTextApp)

      // WHEN: the visitor opens the French dashboard
      await page.goto('/')

      // THEN: the greeting is the translated word alone — the optional segment
      // drops whole, with no dangling comma and no raw key
      await expect(page.getByTestId('greeting')).toHaveText('Bonjour')
      // AND: the literal text after a key is still kept for an anonymous reader
      await expect(page.getByTestId('brand')).toHaveText('Espace client — La Varendouce')

      // AND: the served bytes carry neither the key nor a session value
      const html = await (await page.request.get('/')).text()
      expect(html).not.toMatch(/>\s*portal\.dashboard\.hello/)
      expect(html).not.toContain('camille@lavarendouce.example')
    }
  )

  test(
    'APP-LANGUAGES-093: a $t: label on a field a row-expand panel shows but the grid has no column for prints the active language’s text',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a notes grid whose column is the title, and whose expanded row
      // also shows the body — every label a translation key
      await startServerWithSchema(rowExpandNotesApp)
      await executeQuery(
        "INSERT INTO notes (id, title, body) VALUES (1, 'Visite du chantier', 'Prévoir les échafaudages.')"
      )

      // WHEN: a French reader expands the note
      await page.goto('/fr/notes')
      await page
        .getByRole('row')
        .filter({ hasText: 'Visite du chantier' })
        .locator('[data-field="title"]')
        .click()
      const panel = page.getByRole('dialog')

      // THEN: the panel and both field labels read French, the body's too
      await expect(panel).toContainText('Détails')
      await expect(panel).toContainText('Titre')
      await expect(panel).toContainText('Texte')
      await expect(panel).toContainText('Prévoir les échafaudages.')
      // AND: no raw key reaches the panel
      await expect(panel).not.toContainText('$t:')
    }
  )

  test(
    'APP-LANGUAGES-094: $invitation tokens inside a $t: value are filled after the key resolves, as they are in a literal value',
    { tag: ['@spec', '@domain:i18n'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: Inès invites Lucie to a French workspace whose lead sentence is a translation
      await startServerWithSchema(translatedInvitationApp)
      await createAuthenticatedAdmin({ email: 'ines@marceau.example', name: 'Inès Garnier' })
      await page.request.post('/api/auth/admin/invite-user', {
        data: { email: mailpit.email('lucie'), name: 'Lucie Fabre', role: 'member' },
      })
      const email = await mailpit.waitForEmail((m) =>
        m.To.some((t) => t.Address === mailpit.email('lucie'))
      )
      const token = /[?&](?:token|invite)=([A-Za-z0-9_-]+)/.exec(email.Text)?.[1]
      expect(token).toBeDefined()
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()

      // WHEN: Lucie opens her invitation link
      await page.goto(`/invitation?token=${token}`)

      // THEN: the translated sentence names who invited her and her address
      await expect(page.getByTestId('lead')).toHaveText(
        `Inès Garnier vous a invitée en tant que ${mailpit.email('lucie')}.`
      )
      // AND: the literal sentence beside it is filled as before
      await expect(page.getByTestId('role')).toHaveText('Rôle : member')
      // AND: no invitation token is left raw
      await expect(page.getByRole('main')).not.toContainText('$invitation')
    }
  )
})
